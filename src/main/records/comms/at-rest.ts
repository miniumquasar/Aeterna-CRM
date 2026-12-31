/**
 * Files stored encrypted in the data folder: the keys, writing one, and
 * opening a copy of one. The documents store (documents.ts) and the messages
 * domain's held files (src/main/messages/held-files.ts) keep theirs this way,
 * so both are opened by the same key, both are copied into a backup as they
 * are, and a held file becomes a stored document by being moved.
 *
 *   keys       derived from the database key (GAP-SC-15, OD-13), read from
 *              the key file and checked against the open database
 *   writing    AES-256-GCM in 1 MiB chunks (src/main/backup/crypto.ts), under
 *              a working name, then renamed into place, so a half-written file
 *              is never taken for a stored one
 *   opening    a read-only copy, marked as from the internet, in a private
 *              temporary folder that is removed half an hour later, at the
 *              next opening after that, or when the app closes
 *
 * Owned by the comms domain.
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import { decryptFile, documentKeys, encryptFile, isStoredDocument, type ContentKeys } from '../../backup/crypto'
import { backupEnvironment } from '../../backup/environment'
import type { Db } from '../../db/connection'
import { UserFacingError, conflict } from '../../ipc/errors'
import { removeWithRetry, renameWithRetry, withRetry } from '../../system/atomic-write'

/** The database key to use instead of the key file's (tests); null stores plain files; undefined reads the key file. */
let keyOverride: string | null | undefined

/** Sets the database key documents are encrypted with (tests); undefined goes back to the key file. */
export function setDocumentsKey(databaseKeyHex: string | null | undefined): void {
  keyOverride = databaseKeyHex
}

export const KEY_UNREADABLE = 'Documents can’t be stored or opened just now: the database key file can’t be read. Restart AETERNA CRM; if it says the key is missing, unlock it with the recovery sheet.'

/**
 * The keys stored documents are encrypted with: derived from the database
 * key, read from the key file and checked against the open database (once a
 * run). Null only for a database held in memory (tests), whose documents are
 * stored plain; an on-disk database whose key can't be read refuses.
 */
export function atRestKeys(db: Db): ContentKeys | null {
  if (keyOverride !== undefined) return keyOverride === null ? null : documentKeys(keyOverride)
  const env = backupEnvironment(db)
  if (env.ok) return documentKeys(env.env.key)
  if (!db.name || db.name === ':memory:') return null
  throw new UserFacingError('unavailable', KEY_UNREADABLE)
}

/** A name beside `target` for the file while it is written; renamed into place once complete. */
export const workingName = (target: string): string => join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.partial`)

/** True when the stored file is encrypted at rest (false for a plain file from an earlier version). */
export const isEncryptedAtRest = (path: string): Promise<boolean> => isStoredDocument(path)

/** How long a decrypted copy is kept for the app it was opened in. */
export const OPENED_COPY_LIFETIME_MS = 30 * 60_000
const OPENED_PREFIX = 'aeterna-opened-'
/** The copies' folders made this run, with when. */
const openedCopies = new Map<string, number>()
let removeOnExit = false

function removeCopyFolder(dir: string): boolean {
  try {
    for (const name of readdirSync(dir)) {
      try {
        chmodSync(join(dir, name), 0o600)
      } catch {
        /* removed below or not at all */
      }
    }
    rmSync(dir, { recursive: true, force: true })
    return !existsSync(dir)
  } catch {
    // Still open in its app (Windows keeps it locked): tried again later.
    return false
  }
}

/** Removes the decrypted copies (all of them, or those older than the lifetime); returns how many folders went. */
export function removeOpenedCopies(olderThanMs = 0, nowMs = Date.now()): number {
  let removed = 0
  for (const [dir, madeAt] of openedCopies) {
    if (nowMs - madeAt < olderThanMs) continue
    if (removeCopyFolder(dir)) {
      openedCopies.delete(dir)
      removed += 1
    }
  }
  // Copies an earlier run left behind (it stopped before tidying them).
  try {
    const root = tmpdir()
    for (const name of readdirSync(root)) {
      if (!name.startsWith(OPENED_PREFIX)) continue
      const dir = join(root, name)
      if (openedCopies.has(dir)) continue
      try {
        if (nowMs - statSync(dir).mtimeMs < Math.max(olderThanMs, OPENED_COPY_LIFETIME_MS)) continue
      } catch {
        continue
      }
      if (removeCopyFolder(dir)) removed += 1
    }
  } catch {
    /* the temporary folder can't be listed */
  }
  return removed
}

/** What Windows keeps in a file's Zone.Identifier stream for a file from the internet (zone 3). */
const INTERNET_ZONE = '[ZoneTransfer]\r\nZoneId=3\r\n'

/**
 * Marks a file as from the internet, as a browser marks a download: on
 * Windows its `Zone.Identifier` stream says zone 3, so Office opens it in
 * Protected View with its macros blocked, SmartScreen checks it if it is run,
 * and files taken out of it (a zip's) are marked too. The store doesn't
 * record where a document came from, so every opened copy is marked. Nothing
 * on any other platform (the Mac's quarantine flag waits for the Mac build,
 * OD-88). Throws if the mark can't be written.
 */
export function markFromInternet(path: string, platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'win32') return
  withRetry(() => writeFileSync(`${path}:Zone.Identifier`, INTERNET_ZONE))
}

/**
 * The file to hand to its app: a stored one decrypted into a private
 * temporary folder, marked as from the internet, read-only, under its own
 * name (so it opens in the right app); a plain file from an earlier version
 * is used where it is. `fileName` is one safe part of a path (safeFileName()).
 */
export async function readableCopy(db: Db, path: string, fileName: string): Promise<string> {
  const keys = atRestKeys(db)
  if (!(await isEncryptedAtRest(path))) return path
  if (!keys) throw new UserFacingError('unavailable', KEY_UNREADABLE)
  removeOpenedCopies(OPENED_COPY_LIFETIME_MS)
  const dir = mkdtempSync(join(tmpdir(), OPENED_PREFIX))
  const target = join(dir, fileName)
  let marking = false
  try {
    const out = await open(target, 'wx', 0o600)
    try {
      await decryptFile(keys, 'stored', path, async (plain) => {
        await out.write(plain)
      })
    } finally {
      await out.close()
    }
    // Marked while the copy can still be written: Windows won't write a stream of a read-only file.
    marking = true
    markFromInternet(target)
    marking = false
    chmodSync(target, 0o400)
  } catch {
    removeCopyFolder(dir)
    if (marking) throw new UserFacingError('unavailable', `“${fileName}” wasn’t opened: Windows couldn’t mark its copy as from the internet, which is what makes Office open it in Protected View. Try again in a moment.`)
    throw new UserFacingError('conflict', `“${fileName}” couldn’t be opened: the stored file has been changed or damaged outside the app.`)
  }
  openedCopies.set(dir, Date.now())
  setTimeout(() => {
    if (openedCopies.has(dir) && removeCopyFolder(dir)) openedCopies.delete(dir)
  }, OPENED_COPY_LIFETIME_MS).unref()
  if (!removeOnExit) {
    removeOnExit = true
    process.once('exit', () => removeOpenedCopies())
  }
  return target
}

// ── Writing ─────────────────────────────────────────────────────────────────

/** The encrypted copy of a file being sealed did not read back as what was read from the file. */
export const NOT_READ_BACK = 'The encrypted copy didn’t read back as the file, so it wasn’t kept. Try again.'

/** Makes a folder's own list of names durable, where the system lets a folder be synced. Windows doesn't, and keeps a journal of its own. Never fails. */
export async function syncFolder(dir: string): Promise<void> {
  try {
    const folder = await open(dir, 'r')
    try {
      await folder.sync()
    } finally {
      await folder.close()
    }
  } catch {
    /* not on this system */
  }
}

/**
 * Writes `source` into the store at `target`: encrypted at rest (plain for a
 * database held in memory), under a working name, then renamed into place.
 * Gives the size of what was read, and its fingerprint where it was
 * encrypted. A failure leaves nothing behind and is passed on.
 *
 * `readBack` is for a file whose original is about to go: before the
 * encrypted copy is given its place it is read back whole and must come to
 * what was read, and its place is then made durable.
 */
export async function writeStored(keys: ContentKeys | null, source: string | Buffer, target: string, readBack = false): Promise<{ bytes: number; sha256: string | null }> {
  const working = workingName(target)
  try {
    mkdirSync(dirname(target), { recursive: true })
    let written: { bytes: number; sha256: string | null }
    if (keys) {
      written = await encryptFile(keys, 'stored', source, working)
      if (written.bytes > MAX_DOCUMENT_BYTES) throw Object.assign(new Error('too large'), { code: 'EFBIG' })
      if (readBack) {
        const back = await decryptFile(keys, 'stored', working, null).catch(() => null)
        if (!back || back.sha256 !== written.sha256 || back.bytes !== written.bytes) throw conflict(NOT_READ_BACK)
      }
    } else {
      withRetry(() => (typeof source === 'string' ? copyFileSync(source, working) : writeFileSync(working, source, { mode: 0o600 })))
      written = { bytes: statSync(working).size, sha256: null }
    }
    if (existsSync(target)) throw Object.assign(new Error('taken'), { code: 'EEXIST' })
    renameWithRetry(working, target)
    if (readBack) await syncFolder(dirname(target))
    return written
  } catch (err) {
    try {
      removeWithRetry(working)
    } catch {
      /* never written */
    }
    throw err
  }
}
