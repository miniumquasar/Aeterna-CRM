/**
 * Keeping one file in a backup folder: a stored document, or a file of the
 * client folders. It is encrypted into the folder only if the folder doesn't
 * already hold that content, so an unchanged file is kept once however many
 * backups there are, and what is written is read back and checked. A file
 * whose size and times are those of the last backup is not read again: its
 * fingerprint is remembered in the database (backup_document_hashes).
 *
 * A file that can't be read is listed as missing and the backup goes on; a
 * backup folder that can't take it stops the backup, in words
 * (plainBackupError()).
 */
import { existsSync, mkdirSync, rmSync, type Stats } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Db } from '../db/connection'
import { renameWithRetry } from '../system/atomic-write'
import { blobName, decryptFile, encryptFile, hashFile, type BackupKeys } from './crypto'
import { DatabaseCopyError } from './database-copy'
import type { IndexEntry } from './file'
import { blobPath } from './store'

export class BackupError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'BackupError'
  }
}

/** A file's fingerprint, with the size and times it had when it was read. */
export interface Fingerprint {
  size: number
  mtime_ms: number
  ctime_ms: number
  sha256: string
}

/** The fingerprints remembered from earlier backups, and those read during this one. */
export interface Fingerprints {
  known: ReadonlyMap<string, Fingerprint>
  fresh: Map<string, Fingerprint>
}

/** A file to keep. */
export interface FileToKeep {
  path: string
  /** Its place, as the backup's list names it. */
  rel: string
  /** What its fingerprint is remembered by: a document's place, as it always was. */
  remembered: string
}

/** The fingerprints of files already read, so an unchanged one isn't read again. */
export function readFingerprints(db: Db): Fingerprints {
  const known = new Map<string, Fingerprint>()
  for (const r of db.prepare('SELECT rel, size, mtime_ms, ctime_ms, sha256 FROM backup_document_hashes').all() as Array<Fingerprint & { rel: string }>) known.set(r.rel, r)
  return { known, fresh: new Map() }
}

/** Remembers those read during this backup, once it has been made. */
export function rememberFingerprints(db: Db, { fresh }: Fingerprints): void {
  const put = db.prepare('INSERT OR REPLACE INTO backup_document_hashes (rel, size, mtime_ms, ctime_ms, sha256) VALUES (?, ?, ?, ?, ?)')
  for (const [rel, h] of fresh) put.run(rel, h.size, h.mtime_ms, h.ctime_ms, h.sha256)
}

/** Why a backup failed, in words for the screen and the notification. */
export function plainBackupError(err: unknown): BackupError {
  if (err instanceof BackupError) return err
  const cause = { cause: err }
  if (err instanceof DatabaseCopyError) return new BackupError(err.message, cause)
  const code = (err as NodeJS.ErrnoException)?.code
  if (code === 'ENOSPC') return new BackupError('The backup folder’s drive is full, so no backup was made. Free some space or choose another folder.', cause)
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return new BackupError('The backup folder can’t be written to, so no backup was made. Check files can be saved there, or choose another folder.', cause)
  }
  if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EIO') return new BackupError('The backup folder isn’t available (the drive may have been unplugged), so no backup was made.', cause)
  return new BackupError('No backup was made because something unexpected went wrong. The details are in the app’s log.', cause)
}

/** Puts one file into the backup folder (unless it is there already) and says how the backup's list describes it. */
export async function keepFile(keys: BackupKeys, store: string, { path, rel, remembered }: FileToKeep, prints: Fingerprints): Promise<{ entry: IndexEntry; added: boolean }> {
  let st: Stats
  try {
    st = await stat(path)
    if (!st.isFile()) return { entry: { rel, missing: 'unreadable' }, added: false }
  } catch {
    return { entry: { rel, missing: 'unreadable' }, added: false }
  }

  let sha: string
  const known = prints.known.get(remembered)
  try {
    if (known && known.size === st.size && known.mtime_ms === st.mtimeMs && known.ctime_ms === st.ctimeMs) sha = known.sha256
    else {
      sha = (await hashFile(path)).sha256
      prints.fresh.set(remembered, { size: st.size, mtime_ms: st.mtimeMs, ctime_ms: st.ctimeMs, sha256: sha })
    }
  } catch {
    return { entry: { rel, missing: 'unreadable' }, added: false }
  }

  let name = blobName(keys, sha)
  if (existsSync(blobPath(store, name))) return { entry: { rel, size: st.size, sha256: sha, blob: name }, added: false }

  const partial = `${blobPath(store, name)}.partial`
  mkdirSync(dirname(partial), { recursive: true, mode: 0o700 })
  rmSync(partial, { force: true })
  let written: { sha256: string; bytes: number }
  try {
    written = await encryptFile(keys, 'document', path, partial)
  } catch (err) {
    rmSync(partial, { force: true })
    // The file itself can't be read (locked, removed this moment): listed, and the backup goes on.
    const readable = await hashFile(path).then(
      () => true,
      () => false
    )
    if (!readable) return { entry: { rel, missing: 'unreadable' }, added: false }
    // Otherwise the backup folder is the problem (full, read-only, unplugged): no backup is better than a partial one.
    throw plainBackupError(err)
  }
  if (written.sha256 !== sha) {
    // The file changed between being fingerprinted and being copied: what was copied is what counts.
    sha = written.sha256
    name = blobName(keys, sha)
    prints.fresh.delete(remembered)
    if (existsSync(blobPath(store, name))) {
      rmSync(partial, { force: true })
      return { entry: { rel, size: written.bytes, sha256: sha, blob: name }, added: false }
    }
  }
  // Read back what was written: a failing drive is found now, not on the day of a restore.
  const check = await decryptFile(keys, 'document', partial, null).catch(() => null)
  if (!check || check.sha256 !== sha) {
    rmSync(partial, { force: true })
    throw new BackupError('A document didn’t read back correctly from the backup folder, so no backup was made. The drive may be failing; try another folder.')
  }
  const target = blobPath(store, name)
  renameWithRetry(partial, target)
  return { entry: { rel, size: written.bytes, sha256: sha, blob: name }, added: true }
}

