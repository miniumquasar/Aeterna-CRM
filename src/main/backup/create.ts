/**
 * Making a backup.
 *
 *   1. Everything written so far goes into the database file (a WAL
 *      checkpoint), which is then copied in the same step: nothing can be
 *      written between the two, so the copy is complete and consistent.
 *   2. The copy is opened with the key, switched to a self-contained journal
 *      (so it opens read-only anywhere) and checked before anything else. Its
 *      audit chain head is read there, so the header anchors the head of the
 *      database the backup holds (OD-12).
 *   3. Each file in the documents folder is encrypted into the backup folder,
 *      only if that folder doesn't already hold it, so an unchanged document
 *      is kept once however many backups there are. Each one written is read
 *      back and checked.
 *   4. The backup file (header, database, list of documents) is written
 *      beside them under a temporary name, read back and checked, and only
 *      then given its real name and recorded, with an audit entry.
 *
 * A backup that stops part-way leaves only ".partial" files, removed next
 * time. A backup or a test cut off at quit or by a crash can also leave its
 * database copy in the working folder (quit doesn't wait for it): the next
 * backup and the next test clear those first (removeWorkLeftovers). A document
 * still being written into the documents folder (its ".partial" working file)
 * is left out of the list. Only the database and the documents folder are
 * read: never the key file, never Electron's own data.
 *
 * On a Mac the log gets how long the two heavy steps took, the documents loop
 * and the copy's quick_check (P9.75, M-074): measured first, so a step over
 * 2 s can be moved off the main thread as a task of its own. Nothing else
 * changes, and no other system writes the lines. A Mac is also kept from
 * idle sleep while a backup runs (P9.75d, system/keep-awake.ts).
 *
 * On a Mac, /Volumes/ holds cards, external drives, disk images and network
 * shares, and an alias of the Mac's own disk. A backup folder there that is
 * not on the Mac's own disk counts as a card or drive (P9.75f, M-105; P9.75o):
 * a full one, one pulled out or gone quiet, and a read-only one get words of
 * their own, worded to fit a network folder too, since a share can't be told
 * from a drive without a macOS tool; a finished backup there carries a
 * reminder to eject a card or drive before unplugging it. Every other
 * system, and every other folder on a Mac, keeps today's words.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, type Dirent } from 'node:fs'
import { open } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { BackupKind } from '@shared/contracts/backup'
import type { Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../access/audit'
import { log, type Logger } from '../app/logger'
import type { Db } from '../db/connection'
import { keyFingerprint } from '../security/recovery-sheet'
import { renameWithRetry } from '../system/atomic-write'
import { whileAwake } from '../system/keep-awake'
import { backupKeys, blobName, decryptFile, encryptFile, hashFile, type BackupKeys } from './crypto'
import { countsIn, DatabaseCopyError, migrationsIn, openCopy, snapshotDatabase } from './database-copy'
import { auditHeadIn, headerIsGenuine, readBackupHeader, sealIndex, writeBackupFile, type BackupHeader, type BackupIndex, type IndexEntry } from './file'
import { blobPath, ensureStore, filesUnder, newBackupName, removeLeftovers } from './store'

export class BackupError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'BackupError'
  }
}

export interface BackupSource {
  /** The live practice database, and its file. */
  db: Db
  dbPath: string
  /** The app's documents folder. */
  docsDir: string
  /** A working folder on the same disk as the database, for the moment's copy. */
  workDir: string
  /** The key the database is open with (64 hex). */
  databaseKey: string
  appVersion: string
  /** Names the file: licensedFileName(title, ext, firmName, now). */
  fileName: (title: string, ext: string, now: Date) => string
  now: () => Date
}

export type BackupStage = 'database' | 'documents' | 'writing' | 'checking'
export interface BackupProgress {
  stage: BackupStage
  done: number
  total: number
}

export interface BackupMadeFile {
  id: number
  fileName: string
  path: string
  store: string
  header: BackupHeader
  /** Documents put in the backup folder for the first time by this backup. */
  newDocuments: number
  bytes: number
  /** On a Mac, for a backup on a card or drive (P9.75f): 'Eject the drive in Finder before you unplug it.' Absent everywhere else. */
  ejectReminder?: string
}

interface CachedHash {
  size: number
  mtime_ms: number
  ctime_ms: number
  sha256: string
}

/** The database copies a backup (snapshot-…) and a test (test-…) make in the working folder, with the files SQLite keeps beside one. */
const WORK_COPY = /^(?:snapshot|test)-\d+-\d+\.db(?:-wal|-shm|-journal)?$/

/** A document's working file while it is written into the documents folder: `.<name>.<12 lowercase hex>.partial` (records/comms/documents.ts, workingName). */
const DOCUMENT_WORKING_FILE = /^\..+\.[0-9a-f]{12}\.partial$/

/**
 * Removes the database copies a backup or a test cut off part-way (at quit, or
 * by a crash) left in the working folder, and says how many. Only files with
 * the names those two give; everything else is left. Never throws: a missing
 * folder, or a file that can't be removed (still locked on Windows), is left
 * for next time. Called only inside the backup domain's one-job-at-a-time
 * lock (service.ts, exclusive()), so no running job's copy is touched.
 */
export function removeWorkLeftovers(workDir: string): number {
  let entries: Dirent[]
  try {
    entries = readdirSync(workDir, { withFileTypes: true })
  } catch {
    return 0
  }
  let removed = 0
  for (const e of entries) {
    if (!e.isFile() || !WORK_COPY.test(e.name)) continue
    try {
      rmSync(join(workDir, e.name))
      removed++
    } catch {
      // Still locked, or gone already: left for next time.
    }
  }
  return removed
}

/** True for a document's working file, which no backup lists. */
const isDocumentWorkingFile = (rel: string): boolean => DOCUMENT_WORKING_FILE.test(rel.slice(rel.lastIndexOf('/') + 1))

/** The fingerprints of documents already read, so an unchanged document isn't read again. */
function hashCache(db: Db): Map<string, CachedHash> {
  const cache = new Map<string, CachedHash>()
  for (const r of db.prepare('SELECT rel, size, mtime_ms, ctime_ms, sha256 FROM backup_document_hashes').all() as Array<CachedHash & { rel: string }>) cache.set(r.rel, r)
  return cache
}

/** Where a Mac mounts cards, external drives, disk images and network shares, and keeps an alias of its own disk (P9.75f, P9.75o). */
export const MAC_DRIVES = '/Volumes'

/** What a finished backup on a Mac's card, drive or network folder adds (P9.75f, P9.75o). */
export const EJECT_REMINDER = 'Before you unplug a card or drive, eject it in Finder.'

/** The device a folder is on, or null when it can't be read (P9.75o). */
export type DeviceOf = (path: string) => number | null

/** The folder's device number, through any alias; null when it can't be read. */
function deviceOf(path: string): number | null {
  try {
    return statSync(path).dev
  } catch {
    return null
  }
}

/** True when `path` is `folder` or inside it. */
function isWithin(path: string, folder: string): boolean {
  const rel = relative(folder, resolve(path))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * Whether a backup folder is on a card, drive or network share a Mac mounted:
 * on darwin, a folder under /Volumes/ (P9.75f, M-105) that isn't on the Mac's
 * own disk (P9.75o); never on any other system. /Volumes/ also holds an alias
 * of the Mac's own disk, so the folder's mount point (its first folder there),
 * or the nearest folder of it that exists, on the same device as `/` is left
 * out. One whose device can't be read (a drive already pulled out) still
 * counts. `drives` is where the Mac mounts them and `device` reads a folder's
 * device (tests give their own).
 */
export function onMacDrive(store: string, platform: NodeJS.Platform, drives = MAC_DRIVES, device: DeviceOf = deviceOf): boolean {
  if (platform !== 'darwin' || resolve(store) === resolve(drives) || !isWithin(store, drives)) return false
  const own = device('/')
  if (own === null) return true
  const mount = join(resolve(drives), relative(resolve(drives), resolve(store)).split(sep)[0])
  for (let at = resolve(store); ; at = dirname(at)) {
    const here = device(at)
    if (here !== null) return here !== own
    if (at === mount) return true
  }
}

/** The Mac's words for a card, drive or network folder that failed (P9.75f, P9.75o), by the error's code; null keeps today's words. */
function driveProblem(code: string | undefined): string | null {
  if (code === 'ENOSPC') return 'The drive is full, so no backup was made. Free some space on it, or choose another folder.'
  if (code === 'ENOENT' || code === 'EIO') return 'The drive or network folder was removed or stopped answering, so no backup was made. Reconnect it and try again, or choose another folder.'
  if (code === 'EROFS') return 'The drive is read-only, so no backup was made. Choose a folder on a drive the Mac can write to.'
  return null
}

/**
 * Why a backup failed, in words for the screen and the notification. `drive`
 * is the backup folder when it is on a Mac's card or drive (onMacDrive): an
 * error that names no file, or one in that folder, gets the drive's own words
 * (P9.75f). Left out, as everywhere but a Mac, the words are today's.
 */
export function plainBackupError(err: unknown, drive: string | null = null): BackupError {
  if (err instanceof BackupError) return err
  const cause = { cause: err }
  if (err instanceof DatabaseCopyError) return new BackupError(err.message, cause)
  const code = (err as NodeJS.ErrnoException)?.code
  if (drive !== null) {
    const named = (err as NodeJS.ErrnoException)?.path
    const words = typeof named === 'string' && !isWithin(named, drive) ? null : driveProblem(code)
    if (words) return new BackupError(words, cause)
  }
  if (code === 'ENOSPC') return new BackupError('The backup folder’s drive is full, so no backup was made. Free some space or choose another folder.', cause)
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return new BackupError('The backup folder can’t be written to, so no backup was made. Check files can be saved there, or choose another folder.', cause)
  }
  if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EIO') return new BackupError('The backup folder isn’t available (the drive may have been unplugged), so no backup was made.', cause)
  return new BackupError('No backup was made because something unexpected went wrong. The details are in the app’s log.', cause)
}

/** Puts one document into the folder (unless it is there already) and says how the backup's list describes it. */
async function storeDocument(
  keys: BackupKeys,
  store: string,
  docsDir: string,
  rel: string,
  cache: Map<string, CachedHash>,
  fresh: Map<string, CachedHash>
): Promise<{ entry: IndexEntry; added: boolean }> {
  const path = join(docsDir, ...rel.split('/'))
  let st: ReturnType<typeof statSync>
  try {
    st = statSync(path)
    if (!st.isFile()) return { entry: { rel, missing: 'unreadable' }, added: false }
  } catch {
    return { entry: { rel, missing: 'unreadable' }, added: false }
  }

  let sha: string
  const known = cache.get(rel)
  try {
    if (known && known.size === st.size && known.mtime_ms === st.mtimeMs && known.ctime_ms === st.ctimeMs) sha = known.sha256
    else {
      sha = (await hashFile(path)).sha256
      fresh.set(rel, { size: st.size, mtime_ms: st.mtimeMs, ctime_ms: st.ctimeMs, sha256: sha })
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
    // The document itself can't be read (locked, removed this moment): listed, and the backup goes on.
    const readable = await hashFile(path).then(
      () => true,
      () => false
    )
    if (!readable) return { entry: { rel, missing: 'unreadable' }, added: false }
    // Otherwise the backup folder is the problem (full, read-only, unplugged): no backup is better than a partial one.
    // The backup stops, and its error is put in words where it stops (plainBackupError, with the drive on a Mac).
    throw err
  }
  if (written.sha256 !== sha) {
    // The file changed between being fingerprinted and being copied: what was copied is what counts.
    sha = written.sha256
    name = blobName(keys, sha)
    fresh.delete(rel)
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

/** The seconds since `started` (a performance.now() reading), to a tenth: '4.2'. */
const secondsSince = (started: number): string => ((performance.now() - started) / 1000).toFixed(1)

/** The Mac's timing line for the documents loop (P9.75): 'timing: backup documents 1,234 files in 4.2 s'. */
export function documentsTimingLine(files: number, seconds: string): string {
  return `timing: backup documents ${files.toLocaleString('en-GB')} file${files === 1 ? '' : 's'} in ${seconds} s`
}

/** Re-reads a written backup file: header genuine, both parts' checksums right. */
export async function checkWrittenBackup(path: string, keys: BackupKeys): Promise<BackupHeader> {
  const { header, dataStart } = await readBackupHeader(path)
  if (!headerIsGenuine(keys, header)) throw new BackupError('The backup file didn’t read back correctly. The drive may be failing; try another folder.')
  const fh = await open(path, 'r')
  try {
    const parts: Array<[number, number, string]> = [
      [dataStart, header.database.bytes, header.database.sha256],
      [dataStart + header.database.bytes, header.index.bytes, header.index.sha256]
    ]
    for (const [start, length, expected] of parts) {
      const hash = createHash('sha256')
      for (let pos = start; pos < start + length; ) {
        const want = Math.min(1024 * 1024, start + length - pos)
        const { bytesRead, buffer } = await fh.read(Buffer.allocUnsafe(want), 0, want, pos)
        if (bytesRead === 0) break
        hash.update(buffer.subarray(0, bytesRead))
        pos += bytesRead
      }
      if (hash.digest('hex') !== expected) throw new BackupError('The backup file didn’t read back correctly. The drive may be failing; try another folder.')
    }
  } finally {
    await fh.close()
  }
  return header
}

export interface MakeBackupOptions {
  kind: BackupKind
  actor: Actor | SystemActor
  note: string | null
  onProgress?: (p: BackupProgress) => void
  /** Where a Mac's timing lines go (P9.75): the app's log when left out. */
  log?: Logger
  /** The system this runs on; only darwin writes the timing lines, keeps the Mac awake (P9.75d) and words a card or drive's problems (P9.75f). This one's when left out. */
  platform?: NodeJS.Platform
  /** Where a Mac mounts cards, drives and shares (P9.75f): /Volumes when left out; tests give a folder of their own. */
  macDrives?: string
  /** Reads a folder's device, to leave the Mac's own disk out (P9.75o): the file system's own when left out; tests give their own. */
  macDevice?: DeviceOf
}

/**
 * Makes a backup (the steps above). On a Mac the whole of it runs with the
 * Mac kept from idle sleep, let go once the backup is recorded or has failed
 * (P9.75d); elsewhere it runs as before.
 */
export async function makeBackup(src: BackupSource, store: string, opts: MakeBackupOptions): Promise<BackupMadeFile> {
  return whileAwake(() => backUpNow(src, store, opts), opts.platform ?? process.platform)
}

async function backUpNow(src: BackupSource, store: string, opts: MakeBackupOptions): Promise<BackupMadeFile> {
  const now = src.now()
  const progress = (stage: BackupStage, done: number, total: number): void => opts.onProgress?.({ stage, done, total })
  const keys = backupKeys(src.databaseKey)
  const fingerprint = keyFingerprint(src.databaseKey)
  const snapshot = join(src.workDir, `snapshot-${process.pid}-${now.getTime()}.db`)
  const platform = opts.platform ?? process.platform
  // On a Mac only (P9.75): Windows writes no timing line.
  const timing = platform === 'darwin' ? (opts.log ?? log().child('backup')) : null
  // A Mac's card, drive or network share, not its own disk (P9.75f, P9.75o): its own words for a failure, and a reminder to eject it. Never on Windows.
  const drive = onMacDrive(store, platform, opts.macDrives, opts.macDevice) ? store : null
  let partial: string | null = null
  try {
    ensureStore(store, fingerprint)
    removeLeftovers(store)
    mkdirSync(src.workDir, { recursive: true, mode: 0o700 })
    removeWorkLeftovers(src.workDir)
    progress('database', 0, 1)
    snapshotDatabase(src.db, src.dbPath, snapshot)
    let counts: BackupHeader['counts']
    let migration: string | null
    let auditHead: BackupHeader['auditHead']
    const copy = openCopy(snapshot, src.databaseKey)
    try {
      // A self-contained file: it opens read-only on any PC, with no log beside it.
      copy.pragma('journal_mode = DELETE')
      const checkStarted = performance.now()
      const check = String(copy.pragma('quick_check', { simple: true }))
      timing?.info(`timing: quick_check ${secondsSince(checkStarted)} s`)
      if (check !== 'ok') throw new BackupError('The database failed its check, so no backup was made. Restore the latest good backup, or contact support.')
      counts = countsIn(copy)
      migration = migrationsIn(copy).at(-1) ?? null
      auditHead = auditHeadIn(copy)
    } finally {
      copy.close()
    }
    for (const s of ['-wal', '-shm', '-journal']) rmSync(snapshot + s, { force: true })
    progress('database', 1, 1)

    const files = filesUnder(src.docsDir).filter((rel) => !isDocumentWorkingFile(rel))
    const cache = hashCache(src.db)
    const fresh = new Map<string, CachedHash>()
    const entries: IndexEntry[] = []
    let newDocuments = 0
    const documentsStarted = performance.now()
    for (let i = 0; i < files.length; i++) {
      progress('documents', i, files.length)
      const { entry, added } = await storeDocument(keys, store, src.docsDir, files[i], cache, fresh)
      entries.push(entry)
      if (added) newDocuments++
    }
    timing?.info(documentsTimingLine(files.length, secondsSince(documentsStarted)))
    progress('documents', files.length, files.length)
    const stored = entries.filter((e) => e.blob)
    const index: BackupIndex = { version: 1, entries }

    progress('writing', 0, 1)
    const fileName = newBackupName(store, now, src.fileName)
    partial = join(store, `${fileName}.partial`)
    await writeBackupFile(
      partial,
      keys,
      {
        createdAt: now.toISOString(),
        appVersion: src.appVersion,
        migration,
        keyFingerprint: fingerprint,
        kind: opts.kind,
        counts,
        documents: { listed: entries.length, stored: stored.length, bytes: stored.reduce((n, e) => n + (e.size ?? 0), 0), missing: entries.length - stored.length },
        auditHead
      },
      snapshot,
      sealIndex(keys, index)
    )
    progress('checking', 0, 1)
    const header = await checkWrittenBackup(partial, keys)
    const path = join(store, fileName)
    renameWithRetry(partial, path)
    partial = null
    const bytes = statSync(path).size

    const id = src.db.transaction(() => {
      if (fresh.size) {
        const put = src.db.prepare('INSERT OR REPLACE INTO backup_document_hashes (rel, size, mtime_ms, ctime_ms, sha256) VALUES (?, ?, ?, ?, ?)')
        for (const [rel, h] of fresh) put.run(rel, h.size, h.mtime_ms, h.ctime_ms, h.sha256)
      }
      const user = 'kind' in opts.actor ? null : opts.actor
      const rowId = Number(
        src.db
          .prepare(
            `INSERT INTO backups (file_name, file_path, folder, kind, bytes, key_fingerprint, app_version, schema_version,
               clients, documents, documents_bytes, documents_missing, new_documents, note, made_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            fileName,
            path,
            store,
            opts.kind,
            bytes,
            fingerprint,
            src.appVersion,
            migration,
            counts.clients,
            header.documents.stored,
            header.documents.bytes,
            header.documents.missing,
            newDocuments,
            opts.note,
            user?.id ?? null,
            now.toISOString(),
            now.toISOString()
          ).lastInsertRowid
      )
      recordChange(
        src.db,
        opts.actor,
        {
          action: 'backup.create',
          entity: 'backup',
          entityId: rowId,
          summary: opts.kind === 'automatic' ? 'Made the automatic backup' : 'Made a backup',
          after: {
            file: fileName,
            folder: store,
            clients: counts.clients,
            documents: header.documents.stored,
            documents_not_readable: header.documents.missing,
            new_documents: newDocuments,
            note: opts.note ?? undefined
          }
        },
        now
      )
      return rowId
    })()
    const made: BackupMadeFile = { id, fileName, path, store, header, newDocuments, bytes }
    if (drive !== null) made.ejectReminder = EJECT_REMINDER
    return made
  } catch (err) {
    throw plainBackupError(err, drive)
  } finally {
    if (partial) rmSync(partial, { force: true })
    for (const s of ['', '-wal', '-shm', '-journal']) rmSync(snapshot + s, { force: true })
  }
}
