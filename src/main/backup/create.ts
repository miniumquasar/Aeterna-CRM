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
 *   4. The client folders' files, when the practice keeps client folders
 *      (block 11B), are kept in the same way (client-folders.ts). Nothing
 *      about them stops the backup: it says what it holds of them.
 *   5. The backup file (header, database, list of documents) is written
 *      beside them under a temporary name, read back and checked, and only
 *      then given its real name and recorded, with an audit entry.
 *
 * A backup that stops part-way leaves only ".partial" files, removed next
 * time. A backup or a test cut off at quit or by a crash can also leave its
 * database copy in the working folder (quit doesn't wait for it): the next
 * backup and the next test clear those first (removeWorkLeftovers). A document
 * still being written into the documents folder (its ".partial" working file)
 * is left out of the list. Only the database, the documents folder and the
 * client folders are read: never the key file, never Electron's own data.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync, type Dirent } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import type { BackupKind } from '@shared/contracts/backup'
import type { Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../access/audit'
import type { Db } from '../db/connection'
import { keyFingerprint } from '../security/recovery-sheet'
import { renameWithRetry } from '../system/atomic-write'
import { forgetGoneFiles, HELD_IN_WORDS, heldColumns, keepClientFolders, type ClientFoldersSource } from './client-folders'
import { backupKeys, type BackupKeys } from './crypto'
import { countsIn, migrationsIn, openCopy, snapshotDatabase } from './database-copy'
import { auditHeadIn, headerIsGenuine, readBackupHeader, sealIndex, writeBackupFile, type BackupHeader, type BackupIndex, type IndexEntry } from './file'
import { BackupError, keepFile, plainBackupError, readFingerprints, rememberFingerprints } from './keep'
import { ensureStore, filesUnder, newBackupName, removeLeftovers } from './store'

export { BackupError, plainBackupError } from './keep'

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
  /** Where the client folders are, asked as the backup is made; not given while client folders are switched off, and the backup then says nothing of them. */
  clientFolders?: () => Promise<ClientFoldersSource>
}

export type BackupStage = 'database' | 'documents' | 'clientFolders' | 'writing' | 'checking'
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
}

export async function makeBackup(src: BackupSource, store: string, opts: MakeBackupOptions): Promise<BackupMadeFile> {
  const now = src.now()
  const progress = (stage: BackupStage, done: number, total: number): void => opts.onProgress?.({ stage, done, total })
  const keys = backupKeys(src.databaseKey)
  const fingerprint = keyFingerprint(src.databaseKey)
  const snapshot = join(src.workDir, `snapshot-${process.pid}-${now.getTime()}.db`)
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
      const check = String(copy.pragma('quick_check', { simple: true }))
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
    const prints = readFingerprints(src.db)
    const entries: IndexEntry[] = []
    let newDocuments = 0
    for (let i = 0; i < files.length; i++) {
      progress('documents', i, files.length)
      const { entry, added } = await keepFile(keys, store, { path: join(src.docsDir, ...files[i].split('/')), rel: files[i], remembered: files[i] }, prints)
      entries.push(entry)
      if (added) newDocuments++
    }
    progress('documents', files.length, files.length)
    const stored = entries.filter((e) => e.blob)

    const folders = src.clientFolders ? await keepClientFolders(keys, store, await src.clientFolders(), prints, { onProgress: (done, total) => progress('clientFolders', done, total) }) : null
    const index: BackupIndex = { version: 1, entries, ...(folders?.held.state === 'included' ? { folders: folders.entries } : {}) }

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
        auditHead,
        ...(folders ? { clientFolders: folders.held } : {})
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
      rememberFingerprints(src.db, prints)
      if (folders) forgetGoneFiles(src.db, folders, prints)
      const user = 'kind' in opts.actor ? null : opts.actor
      const rowId = Number(
        src.db
          .prepare(
            `INSERT INTO backups (file_name, file_path, folder, kind, bytes, key_fingerprint, app_version, schema_version,
               clients, documents, documents_bytes, documents_missing, new_documents, client_folders, client_files, client_files_bytes, client_files_missing,
               note, made_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
            ...heldColumns(header.clientFolders),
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
            ...(folders ? { client_folders: HELD_IN_WORDS[folders.held.state], client_files: folders.held.stored, client_files_not_readable: folders.held.missing } : {}),
            note: opts.note ?? undefined
          }
        },
        now
      )
      return rowId
    })()
    return { id, fileName, path, store, header, newDocuments, bytes }
  } catch (err) {
    throw plainBackupError(err)
  } finally {
    if (partial) rmSync(partial, { force: true })
    for (const s of ['', '-wal', '-shm', '-journal']) rmSync(snapshot + s, { force: true })
  }
}
