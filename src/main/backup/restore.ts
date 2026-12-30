/**
 * Looking inside a backup, testing it, and restoring it.
 *
 *   inspect   what a backup is, from its header alone (no key needed)
 *   test      a full trial restore that changes nothing: the database is copied
 *             out to a working folder, opened read-only with the key and
 *             integrity-checked, its counts and its audit chain head compared
 *             with the header (the head the header anchors, OD-12), and every
 *             stored document, and every client-folder file, decrypted and
 *             checked against its fingerprint
 *   stage     the same work, keeping the results in restore-staging/ inside the
 *             data folder: the database (brought up to this version's schema
 *             there and then, so a backup this version can't take is refused
 *             with nothing changed) and the documents that are missing or
 *             different here; a database whose audit chain head isn't the one
 *             the header anchors is refused before anything is recorded in it
 *   apply     at the next start, before the key is read: the staged database
 *             takes the live one's place (the live one, with its -wal and -shm,
 *             is kept as a safety copy); when the backup came with a key typed
 *             from the recovery sheet, the key file is set aside and the new key
 *             written (never over a key file; the request carries the key
 *             sealed by the key store, and on Windows and a Mac a restore whose
 *             key can't be sealed or opened waits for a later start, P1.20d);
 *             the database must open with the key — or everything is put
 *             back — and only then is the list of backups carried over from
 *             the safety copy (carryBackupList) and do the staged documents
 *             move in. A document already there with
 *             different content is kept aside, never overwritten. A restore
 *             that changed the key brought in another installation's database,
 *             whose audit log this PC's audit key never keyed: once it opens,
 *             audit-key.json is set aside beside the safety copy and a marker
 *             left, so the next start keys a new stretch of the log (07 §44.2;
 *             src/main/access/audit-key.ts).
 *             With no request waiting, a database left in restore-staging/ by
 *             a restore cut off before its request was written (at quit, or by
 *             a crash) is removed; documents kept there are left.
 *
 * A test cut off part-way leaves its database copy in the working folder; the
 * next test or backup clears it first (create.ts, removeWorkLeftovers).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { PendingRestore } from '@shared/contracts/backup'
import { formatInstant } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../access/audit'
import { AUDIT_KEY_FILE, setAuditKeyAsideAfterRestore } from '../access/audit-key'
import { nullLogger } from '../app/logger'
import type { Db } from '../db/connection'
import { isDatabaseKey, keyProtectionProblem, KeyNotProtectedError, readDatabaseKey, sealDatabaseKey, unsealDatabaseKey, writeDatabaseKey } from '../db/key-file'
import { migrate } from '../db/migrate'
import { MIGRATIONS } from '../db/migrations'
import { keyFingerprint } from '../security/recovery-sheet'
import { removeWithRetry, renameWithRetry, writeFileAtomic } from '../system/atomic-write'
import { removeWorkLeftovers } from './create'
import { checkFolderEntries, folderFileProblems, folderFilesWords, type FolderFilesChecked } from './client-folders'
import { backupKeys, decryptFile, hashFile, type BackupKeys } from './crypto'
import { countsIn, migrationsIn, openCopy, opensWithKey, schemaProblem } from './database-copy'
import { anchoredHeadProblem, auditHeadIn, BackupFileError, extractDatabase, headerIsGenuine, readBackupHeader, readIndex, safeParts, type BackupHeader, type BackupIndex } from './file'
import { blobPath, blobsIn, filesUnder } from './store'

export class RestoreError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'RestoreError'
  }
}

/** True when `p` is inside `root` (not `root` itself). */
export function isInside(root: string, p: string): boolean {
  const r = relative(resolve(root), resolve(p))
  return !!r && !r.startsWith('..') && !isAbsolute(r)
}

export interface InspectedBackup {
  path: string
  fileName: string
  header: BackupHeader
  /** Stored documents in the folder beside the backup file. */
  documentsInFolder: number
  bytes: number
}

async function headerOf(path: string): Promise<{ header: BackupHeader; dataStart: number; fileSize: number }> {
  try {
    return await readBackupHeader(path)
  } catch (err) {
    if (err instanceof BackupFileError) throw new RestoreError(err.message)
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new RestoreError('That backup file isn’t there any more.')
    throw new RestoreError('That backup file couldn’t be read.', { cause: err })
  }
}

export async function inspectBackup(path: string): Promise<InspectedBackup> {
  if (!existsSync(path)) throw new RestoreError('That backup file isn’t there any more.')
  const { header, fileSize } = await headerOf(path)
  return { path, fileName: basename(path), header, documentsInFolder: blobsIn(dirname(path)).length, bytes: fileSize }
}

/** The key's backup keys, after checking the header was made with this key. */
function genuineHeader(header: BackupHeader, databaseKey: string): BackupKeys {
  const keys = backupKeys(databaseKey)
  if (!headerIsGenuine(keys, header)) {
    const given = keyFingerprint(databaseKey)
    throw new RestoreError(
      given === header.keyFingerprint
        ? 'The backup file’s header has been changed or damaged, so it isn’t trusted.'
        : `This backup needs the key with fingerprint ${header.keyFingerprint}; the key given has fingerprint ${given}.`
    )
  }
  return keys
}

const sameCounts = (a: BackupHeader['counts'], b: BackupHeader['counts']): boolean => a.clients === b.clients && a.users === b.users

export interface BackupTest {
  ok: boolean
  testedAt: string
  /** One sentence for the screen. */
  summary: string
  problems: string[]
  counts: BackupHeader['counts'] | null
  documents: { expected: number; checked: number; notInFolder: number; damaged: number; bytes: number }
  /** The files in the client folders that the backup holds, read back like the documents (client-folders.ts). */
  clientFiles: FolderFilesChecked
}

export type RestoreProgress = { stage: 'database' | 'documents' | 'clientFolders'; done: number; total: number }

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/** A trial restore that changes nothing. Never throws: what went wrong is in the result. */
export async function testBackup(
  path: string,
  databaseKey: string,
  opts: { workDir: string; now: Date; onProgress?: (p: RestoreProgress) => void }
): Promise<BackupTest> {
  const testedAt = opts.now.toISOString()
  const docs = { expected: 0, checked: 0, notInFolder: 0, damaged: 0, bytes: 0 }
  let clientFiles: FolderFilesChecked = { expected: 0, checked: 0, notInFolder: 0, damaged: 0 }
  const problems: string[] = []
  let counts: BackupHeader['counts'] | null = null
  mkdirSync(opts.workDir, { recursive: true, mode: 0o700 })
  removeWorkLeftovers(opts.workDir)
  const temp = join(opts.workDir, `test-${process.pid}-${Date.now()}.db`)
  const done = (summary: string): BackupTest => ({ ok: problems.length === 0, testedAt, summary, problems, counts, documents: docs, clientFiles })
  try {
    if (!existsSync(path)) {
      problems.push('The backup file isn’t there any more.')
      return done('The backup file is missing: its drive may be unplugged.')
    }
    const { header, dataStart } = await headerOf(path)
    const keys = genuineHeader(header, databaseKey)
    opts.onProgress?.({ stage: 'database', done: 0, total: 1 })
    await extractDatabase(path, header, dataStart, temp)
    let db
    try {
      db = openCopy(temp, databaseKey, { readonly: true })
    } catch {
      throw new RestoreError('The database in this backup can’t be opened with the key.')
    }
    try {
      const check = String(db.pragma('integrity_check', { simple: true }))
      if (check !== 'ok') throw new RestoreError('The database in this backup failed its integrity check.')
      counts = countsIn(db)
      const anchor = anchoredHeadProblem(header, auditHeadIn(db))
      if (anchor) problems.push(anchor)
      const schema = schemaProblem(migrationsIn(db), header.appVersion)
      if (schema) problems.push(schema)
    } finally {
      db.close()
    }
    if (!sameCounts(counts, header.counts)) problems.push('The database’s counts don’t match what the backup recorded when it was made.')
    opts.onProgress?.({ stage: 'database', done: 1, total: 1 })

    const index = await readIndex(path, keys, header, dataStart)
    const stored = index.entries.filter((e) => e.blob && e.sha256)
    docs.expected = stored.length
    const store = dirname(path)
    for (let i = 0; i < stored.length; i++) {
      opts.onProgress?.({ stage: 'documents', done: i, total: stored.length })
      const e = stored[i]
      const blob = blobPath(store, e.blob as string)
      if (!existsSync(blob)) {
        docs.notInFolder++
        continue
      }
      const r = await decryptFile(keys, 'document', blob, null).catch(() => null)
      if (!r || r.sha256 !== e.sha256) docs.damaged++
      else {
        docs.checked++
        docs.bytes += r.bytes
      }
    }
    opts.onProgress?.({ stage: 'documents', done: stored.length, total: stored.length })
    if (docs.notInFolder) problems.push(`${plural(docs.notInFolder, 'stored document')} ${docs.notInFolder === 1 ? 'is' : 'are'} missing from the documents folder beside the backup.`)
    if (docs.damaged) problems.push(`${plural(docs.damaged, 'stored document')} ${docs.damaged === 1 ? 'is' : 'are'} damaged.`)
    clientFiles = await checkFolderEntries(keys, store, index.folders, (n, total) => opts.onProgress?.({ stage: 'clientFolders', done: n, total }))
    problems.push(...folderFileProblems(clientFiles))
    const clients = plural(counts.clients, 'client')
    const documents = docs.checked === 1 ? 'the 1 stored document was' : `all ${plural(docs.checked, 'stored document')} were`
    return done(
      problems.length
        ? `The database restores (${clients}), but: ${problems.join(' ')}`
        : `Everything restores: the database opened with the key and passed its integrity check (${clients}), and ${documents} read back and match.${folderFilesWords(clientFiles)}`
    )
  } catch (err) {
    problems.push(err instanceof RestoreError ? err.message : 'The test stopped because the backup couldn’t be read.')
    return done(problems[problems.length - 1])
  } finally {
    for (const s of ['', '-wal', '-shm', '-journal']) rmSync(temp + s, { force: true })
  }
}

// ── Preparing a restore ─────────────────────────────────────────────────────

export const STAGING = 'restore-staging'
export const restoreMarkerPath = (dataDir: string): string => join(dataDir, 'restore-pending.json')

interface RestoreMarker {
  version: 3
  /** The prepared database, relative to the data folder. */
  database: string
  /** Prepared documents (paths below it mirror the documents folder), relative to the data folder. */
  documentsDir: string | null
  /**
   * The key to put in the key file with the database, when it differs from
   * this PC's, sealed by the key store (sealDatabaseKey(), P1.20d): never in
   * the clear where there is a key store, and never on Windows or a Mac.
   */
  wrappedKey?: string
  /** The same key in the clear: written by an earlier build, or where a plain key file is still allowed (no key store, not Windows or a Mac). */
  key?: string
  fileName: string
  backupMadeAt: string | null
  requestedBy: string | null
  requestedAt: string
  clients: number
  documentCount: number
  /** Set while the swap is happening, so an interrupted start can finish it or put things back. */
  safety?: string
  keyAside?: string
  /** Set with `safety` when the swap changes the key: once the database opens, the audit key is set aside (07 §44.2). */
  auditKeyAfresh?: boolean
}

export interface StagedRestore {
  pending: PendingRestore
  documents: { toRestore: number; unchanged: number; notInFolder: number; damaged: number; outside: number }
  warnings: string[]
}

function writeMarker(dataDir: string, marker: RestoreMarker): void {
  writeFileAtomic(restoreMarkerPath(dataDir), JSON.stringify(marker), { mode: 0o600 })
}

/**
 * The key as a request carries it (P1.20d, OD-141): sealed where there is a
 * key store, plain only where a plain key file is still allowed. On Windows
 * and a Mac with no key store, or one that won't seal, it throws a
 * KeyNotProtectedError.
 */
function carriedKey(key: string): Pick<RestoreMarker, 'key' | 'wrappedKey'> {
  const wrappedKey = sealDatabaseKey(key)
  return wrappedKey === null ? { key } : { wrappedKey }
}

/** The key a request carries, or null: none, or a sealed one this account's key store can't open just now. */
function keyOfRequest(m: RestoreMarker): string | null {
  if (typeof m.wrappedKey === 'string') return unsealDatabaseKey(m.wrappedKey)
  return typeof m.key === 'string' && isDatabaseKey(m.key) ? m.key : null
}

function pendingOf(m: RestoreMarker): PendingRestore {
  return {
    fileName: m.fileName,
    backupMadeAt: m.backupMadeAt,
    requestedBy: m.requestedBy,
    requestedAt: m.requestedAt,
    clients: m.clients,
    documents: m.documentCount,
    changesKey: typeof m.key === 'string' || typeof m.wrappedKey === 'string'
  }
}

/** The restore waiting for the next start, or null. */
export function readPendingRestore(dataDir: string): PendingRestore | null {
  try {
    const m = JSON.parse(readFileSync(restoreMarkerPath(dataDir), 'utf8')) as RestoreMarker
    return m?.version === 3 && typeof m.database === 'string' ? pendingOf(m) : null
  } catch {
    return null
  }
}

/** Cancels a restore that was prepared but not yet applied. */
export function cancelStagedRestore(dataDir: string): void {
  rmSync(restoreMarkerPath(dataDir), { force: true })
  removeWithRetry(join(dataDir, STAGING))
}

export interface StageOptions {
  dataDir: string
  docsDir: string
  /** Write this key into the key file with the database (the backup's key differs from this PC's). */
  writeKey: boolean
  actor: Actor | SystemActor
  now: Date
  onProgress?: (p: RestoreProgress) => void
}

/**
 * Prepares a restore in the data folder. Nothing live changes until the next
 * start applies it. Throws a RestoreError with a plain message if the backup
 * can't be restored with this key.
 */
export async function stageRestore(path: string, databaseKey: string, o: StageOptions): Promise<StagedRestore> {
  if (!existsSync(path)) throw new RestoreError('That backup file isn’t there any more.')
  const { header, dataStart } = await headerOf(path)
  const keys = genuineHeader(header, databaseKey)
  // A key the request carries is sealed first (P1.20d, OD-141): on Windows and a Mac, without the key store or with one
  // that won't seal, nothing is staged or changed.
  let carried: Pick<RestoreMarker, 'key' | 'wrappedKey'> = {}
  if (o.writeKey) {
    try {
      carried = carriedKey(databaseKey)
    } catch (err) {
      const why = err instanceof KeyNotProtectedError ? err.message : 'The key couldn’t be protected by this computer’s key store.'
      throw new RestoreError(`The restore wasn’t prepared, and nothing was changed. ${why}`, { cause: err })
    }
  }
  const staging = join(o.dataDir, STAGING)
  cancelStagedRestore(o.dataDir)
  mkdirSync(staging, { recursive: true, mode: 0o700 })
  const stagedDb = join(staging, 'aeterna.db')
  const stagedDocs = join(staging, 'documents')
  const docs = { toRestore: 0, unchanged: 0, notInFolder: 0, damaged: 0, outside: 0 }
  try {
    o.onProgress?.({ stage: 'database', done: 0, total: 1 })
    await extractDatabase(path, header, dataStart, stagedDb)
    const index: BackupIndex = await readIndex(path, keys, header, dataStart)

    const store = dirname(path)
    const stored = index.entries.filter((e) => e.blob && e.sha256)
    for (let i = 0; i < stored.length; i++) {
      o.onProgress?.({ stage: 'documents', done: i, total: stored.length })
      const e = stored[i]
      const parts = safeParts(e.rel)
      const target = parts ? join(o.docsDir, ...parts) : null
      if (!parts || !target || !isInside(o.docsDir, target)) {
        docs.outside++
        continue
      }
      if (existsSync(target) && statSync(target).size === e.size && (await hashFile(target).catch(() => null))?.sha256 === e.sha256) {
        docs.unchanged++
        continue
      }
      const blob = blobPath(store, e.blob as string)
      if (!existsSync(blob)) {
        docs.notInFolder++
        continue
      }
      const out = join(stagedDocs, ...parts)
      mkdirSync(dirname(out), { recursive: true, mode: 0o700 })
      const fh = await open(out, 'w', 0o600)
      let r: { sha256: string } | null = null
      // A drive that refuses the write (a full one) stops the restore, which says so: only what the backup gives is damaged.
      let refused: { by: unknown } | null = null
      try {
        const write = (plain: Buffer): Promise<void> =>
          fh.write(plain).then(
            () => undefined,
            (err: unknown) => {
              refused = { by: err }
              throw err
            }
          )
        r = await decryptFile(keys, 'document', blob, write).catch(() => null)
        if (refused) throw (refused as { by: unknown }).by
        await fh.sync()
      } finally {
        await fh.close()
      }
      if (!r || r.sha256 !== e.sha256) {
        rmSync(out, { force: true })
        docs.damaged++
      } else docs.toRestore++
    }
    o.onProgress?.({ stage: 'documents', done: stored.length, total: stored.length })

    let db
    try {
      db = openCopy(stagedDb, databaseKey)
    } catch {
      throw new RestoreError('The database in this backup can’t be opened with this key.')
    }
    let counts: BackupHeader['counts']
    try {
      const check = String(db.pragma('integrity_check', { simple: true }))
      if (check !== 'ok') throw new RestoreError('The database in this backup failed its integrity check, so it wasn’t restored. Try an earlier backup.')
      counts = countsIn(db)
      if (!sameCounts(counts, header.counts)) throw new RestoreError('The database’s counts don’t match what the backup recorded when it was made, so it isn’t trusted.')
      // The audit log must end where the header anchored it, checked before migrating or recording anything (OD-12).
      const anchor = anchoredHeadProblem(header, auditHeadIn(db))
      if (anchor) throw new RestoreError(anchor)
      const schema = schemaProblem(migrationsIn(db), header.appVersion)
      if (schema) throw new RestoreError(schema)
      // A backup from an earlier version is brought up to date now, so a failure here changes nothing live.
      db.pragma('foreign_keys = ON')
      try {
        migrate(db, MIGRATIONS, nullLogger)
      } catch (err) {
        throw new RestoreError('This backup couldn’t be brought up to this version’s format, so it wasn’t restored.', { cause: err })
      }
      const made = header.createdAt ? formatInstant(header.createdAt) : 'an earlier date'
      recordChange(
        db,
        o.actor,
        {
          action: 'backup.restore',
          entity: 'backup',
          summary: `Restored the backup made ${made}`,
          after: {
            file: basename(path),
            backup_made: header.createdAt,
            documents_put_back: docs.toRestore,
            documents_unchanged: docs.unchanged,
            documents_not_in_folder: docs.notInFolder,
            documents_damaged: docs.damaged,
            key_changed: o.writeKey
          }
        },
        o.now
      )
      db.pragma('journal_mode = DELETE')
    } finally {
      db.close()
    }
    for (const s of ['-wal', '-shm', '-journal']) rmSync(stagedDb + s, { force: true })

    const marker: RestoreMarker = {
      version: 3,
      database: relative(o.dataDir, stagedDb),
      documentsDir: docs.toRestore ? relative(o.dataDir, stagedDocs) : null,
      ...carried,
      fileName: basename(path),
      backupMadeAt: header.createdAt ?? null,
      requestedBy: 'kind' in o.actor ? null : o.actor.name,
      requestedAt: o.now.toISOString(),
      clients: counts.clients,
      documentCount: docs.toRestore
    }
    writeMarker(o.dataDir, marker)
    const warnings: string[] = []
    if (docs.notInFolder) warnings.push(`${plural(docs.notInFolder, 'stored document')} ${docs.notInFolder === 1 ? 'isn’t' : 'aren’t'} in the documents folder beside the backup, so ${docs.notInFolder === 1 ? 'it' : 'they'} can’t be put back.`)
    if (docs.damaged) warnings.push(`${plural(docs.damaged, 'stored document')} ${docs.damaged === 1 ? 'is' : 'are'} damaged and can’t be put back.`)
    if (docs.outside) warnings.push(`${plural(docs.outside, 'document')} with an unsafe name ${docs.outside === 1 ? 'was' : 'were'} left out.`)
    return { pending: pendingOf(marker), documents: docs, warnings }
  } catch (err) {
    cancelStagedRestore(o.dataDir)
    if (err instanceof RestoreError) throw err
    if (err instanceof BackupFileError) throw new RestoreError(err.message)
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'ENOSPC') throw new RestoreError('There isn’t enough space on this PC’s drive to prepare the restore. Free some space and try again.', { cause: err })
    throw new RestoreError('The backup couldn’t be prepared for restoring. Nothing was changed.', { cause: err })
  }
}

// ── The list of backups through a restore ──────────────────────────────────

type BackupListRow = Record<string, unknown> & { id: number; file_path: string }

const columnsOf = (db: Db, table: string): string[] => (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)

/**
 * Carries the list of backups from the database a restore replaced (its safety
 * copy) into the restored one, and returns how many rows it carried (P4.22a).
 * The restored database is the snapshot a backup takes before its own row is
 * written, so on its own it lists only the backups made before that one. Each
 * row of the list as it was, the backup restored and any made after it among
 * them, is written over the restored database's row for the same file, or
 * added (keeping its id where that is free), with its note and latest test. A
 * person is kept as who made or tested a backup only when the restored
 * database has that same person (the same id, added at the same moment);
 * otherwise it is left empty. Rows only the restored database has are left as
 * they are. Throws when either database can't be opened or written.
 */
export function carryBackupList(replaced: { path: string; key: string }, restored: { path: string; key: string }): number {
  const from = openCopy(replaced.path, replaced.key, { readonly: true })
  let rows: BackupListRow[]
  let people: Map<number, string>
  try {
    if (!from.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'backups'").get()) return 0
    rows = from.prepare('SELECT * FROM backups ORDER BY id').all() as BackupListRow[]
    const users = from.prepare('SELECT id, created_at FROM users').all() as Array<{ id: number; created_at: string }>
    people = new Map(users.map((u) => [u.id, u.created_at]))
  } finally {
    from.close()
  }
  if (rows.length === 0) return 0
  const to = openCopy(restored.path, restored.key)
  try {
    const columns = columnsOf(to, 'backups').filter((c) => c !== 'id' && c in rows[0])
    const named = columns.map((c) => `"${c}"`)
    const samePerson = to.prepare('SELECT 1 FROM users WHERE id = ? AND created_at = ?')
    const person = (id: unknown): number | null => (typeof id === 'number' && people.has(id) && samePerson.get(id, people.get(id)) ? id : null)
    const byFile = to.prepare('SELECT id FROM backups WHERE file_path = ?')
    const idTaken = to.prepare('SELECT 1 FROM backups WHERE id = ?')
    const update = to.prepare(`UPDATE backups SET ${columns.map((c, i) => `${named[i]} = @${c}`).join(', ')} WHERE id = @id`)
    const insert = to.prepare(`INSERT INTO backups (id, ${named.join(', ')}) VALUES (@id, ${columns.map((c) => `@${c}`).join(', ')})`)
    to.transaction(() => {
      for (const row of rows) {
        const values: Record<string, unknown> = {}
        for (const c of columns) values[c] = c === 'made_by' || c === 'tested_by' ? person(row[c]) : row[c]
        const same = byFile.get(row.file_path) as { id: number } | undefined
        if (same) update.run({ ...values, id: same.id })
        else insert.run({ ...values, id: idTaken.get(row.id) ? null : row.id })
      }
    })()
  } finally {
    to.close()
  }
  return rows.length
}

// ── Applying it at the next start ───────────────────────────────────────────

export interface RestorePaths {
  root: string
  database: string
  keyFile: string
  documents: string
}

export interface RestoreOutcome {
  restored: boolean
  /** For the start-up notices, when there is something to say. */
  notice: string | null
  level: 'info' | 'warning'
}

const stampOf = (d: Date): string => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

function move(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true })
  try {
    renameWithRetry(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    copyFileSync(from, to)
    rmSync(from, { force: true })
  }
}

/** A database file and its -wal and -shm, moved as a set. */
function moveSet(from: string, to: string): void {
  if (existsSync(from)) renameWithRetry(from, to)
  for (const s of ['-wal', '-shm']) if (existsSync(from + s)) renameWithRetry(from + s, to + s)
}

function unused(base: string, ext: string): string {
  let p = `${base}${ext}`
  for (let i = 2; existsSync(p) || existsSync(`${p}-wal`); i++) p = `${base}-${i}${ext}`
  return p
}

/**
 * A restore cut off before its request was written (the request is written
 * last) leaves a whole database copy in the staging folder, which nothing
 * else would ever remove. Only that database and the files beside it go:
 * documents a restore couldn't place are kept there, as its notice said.
 * Never throws; a file that can't be removed now is left for next time.
 */
function removeUnrequestedStaging(root: string): void {
  const staged = join(root, STAGING, 'aeterna.db')
  for (const s of ['', '-wal', '-shm', '-journal']) {
    try {
      rmSync(staged + s, { force: true })
    } catch {
      // Still locked: left for next time.
    }
  }
}

function readKey(keyFile: string): string | null {
  try {
    return readDatabaseKey(keyFile)
  } catch {
    return null
  }
}

/**
 * Called at start-up before the key is read or the database opened. `opens`
 * tries a database file with a key (read-only); tests pass their own.
 */
export function applyPendingRestore(paths: RestorePaths, now: Date = new Date(), opens: (path: string, key: string) => boolean = opensWithKey): RestoreOutcome {
  const root = paths.root
  const markerPath = restoreMarkerPath(root)
  if (!existsSync(markerPath)) {
    removeUnrequestedStaging(root)
    return { restored: false, notice: null, level: 'info' }
  }
  let m: RestoreMarker
  try {
    m = JSON.parse(readFileSync(markerPath, 'utf8')) as RestoreMarker
    if (m?.version !== 3 || typeof m.database !== 'string') throw new Error('not a request')
  } catch {
    cancelStagedRestore(root)
    return { restored: false, level: 'warning', notice: 'A restore was requested, but the request couldn’t be read, so nothing was changed.' }
  }
  const staged = join(root, m.database)
  if (!isInside(root, staged)) {
    cancelStagedRestore(root)
    return { restored: false, level: 'warning', notice: 'A restore was requested, but the request couldn’t be read, so nothing was changed.' }
  }
  const dbPath = paths.database
  const keyFile = paths.keyFile
  const newKey = keyOfRequest(m)
  const stamp = stampOf(now)
  const inRoot = (rel: string | undefined): string | null => (rel && isInside(root, join(root, rel)) ? join(root, rel) : null)

  const putBack = (safety: string | null, keyAside: string | null): void => {
    if (existsSync(dbPath) || existsSync(`${dbPath}-wal`)) moveSet(dbPath, unused(join(dirname(dbPath), `aeterna.restore-failed-${stamp}`), '.db'))
    if (safety && existsSync(safety)) moveSet(safety, dbPath)
    if (keyAside && existsSync(keyAside)) {
      rmSync(keyFile, { force: true })
      renameWithRetry(keyAside, keyFile)
    }
  }
  const failed = (why: string): RestoreOutcome => {
    cancelStagedRestore(root)
    return { restored: false, level: 'warning', notice: `The restore of ${m.fileName} didn’t work (${why}), so the database is as it was before.` }
  }
  /** The staged restore is kept for the next start (P1.20c, P1.20d). */
  const waiting = (state: string, why: string): RestoreOutcome => ({
    restored: false,
    level: 'warning',
    notice: `The restore of ${m.fileName} is waiting, and ${state}. ${why} It is tried again at the next start.`
  })

  // An earlier start stopped part-way through the swap.
  const earlierSafety = inRoot(m.safety)
  const earlierKeyAside = inRoot(m.keyAside)
  let resumed = false
  if (earlierSafety && existsSync(earlierSafety)) {
    if (existsSync(staged)) {
      // It stopped before the restored database went in: put things back as they were, then start the swap again.
      if (!existsSync(dbPath)) moveSet(earlierSafety, dbPath)
      if (earlierKeyAside && existsSync(earlierKeyAside)) {
        rmSync(keyFile, { force: true })
        renameWithRetry(earlierKeyAside, keyFile)
      }
    } else resumed = true // It stopped after: the restored database is in place.
  }

  let safetyName: string | null = null
  let auditKeyAfresh = false
  /** The database replaced and the key it opens with, and the restored database's key, for carrying the list of backups over. */
  let carry: { safety: string; safetyKey: string | null; key: string } | null = null
  if (resumed && earlierSafety) {
    safetyName = basename(earlierSafety)
    auditKeyAfresh = m.auditKeyAfresh === true
    const key = readKey(keyFile)
    if (!key || !opens(dbPath, key)) {
      try {
        putBack(earlierSafety, earlierKeyAside)
      } catch {
        // What could be put back has been; the files are named for what they are.
      }
      return failed('the restored database wouldn’t open with its key')
    }
    carry = { safety: earlierSafety, safetyKey: earlierKeyAside ? readKey(earlierKeyAside) : key, key }
  } else {
    if (!existsSync(staged)) {
      cancelStagedRestore(root)
      return { restored: false, level: 'warning', notice: 'The backup prepared for restoring was missing, so nothing was changed.' }
    }
    const currentKey = readKey(keyFile)
    // A key the request carries sealed that this account's key store can't open just now: nothing moves, and the restore waits (P1.20d).
    if (typeof m.wrappedKey === 'string' && !newKey) {
      const why =
        keyProtectionProblem()?.message ??
        'The key that came with it couldn’t be opened by this computer’s key store just now. If the restore was prepared on another computer or in another account, cancel it in Settings, under Backups, and prepare it again here.'
      return waiting('nothing has been changed', why)
    }
    const changingKey = !!newKey && newKey !== currentKey
    // On Windows and a Mac a new key is written only protected (OD-141). It is sealed here, before anything moves, for the request written
    // again below: without the key store, or with one that won't seal, nothing moves and the restore waits. A request from an earlier
    // build with a plain key has it sealed now; one whose key isn't changing doesn't carry it on.
    let carried: Pick<RestoreMarker, 'key' | 'wrappedKey'> = typeof m.wrappedKey === 'string' ? { wrappedKey: m.wrappedKey } : {}
    if (changingKey && newKey) {
      try {
        carried = carriedKey(newKey)
      } catch (err) {
        if (err instanceof KeyNotProtectedError) return waiting('nothing has been changed', err.message)
        return failed('the key couldn’t be protected by this computer’s key store')
      }
    }
    const { key: _plain, wrappedKey: _sealed, ...request } = m
    const safety = unused(join(dirname(dbPath), `aeterna.before-restore-${stamp}`), '.db')
    const keyAside = changingKey && existsSync(keyFile) ? unused(`${keyFile}.before-restore-${stamp}`, '') : null
    const hadDb = existsSync(dbPath) || existsSync(`${dbPath}-wal`)
    try {
      writeMarker(root, { ...request, ...carried, safety: relative(root, safety), keyAside: keyAside ? relative(root, keyAside) : undefined, auditKeyAfresh: changingKey || undefined })
      if (hadDb) moveSet(dbPath, safety)
      if (changingKey) {
        if (keyAside) renameWithRetry(keyFile, keyAside)
        writeDatabaseKey(keyFile, newKey, now)
      }
      renameWithRetry(staged, dbPath)
      const key = changingKey ? newKey : currentKey
      if (!key || !opens(dbPath, key)) throw new Error('the restored database wouldn’t open with its key')
    } catch (err) {
      try {
        putBack(hadDb ? safety : null, keyAside)
      } catch {
        // What could be put back has been.
      }
      // A key store that sealed the key a moment ago and now won't: everything is back, and the staged restore is kept (P1.20d).
      if (err instanceof KeyNotProtectedError) return waiting('the database is as it was before', err.message)
      return failed(err instanceof Error && err.message.startsWith('the restored') ? err.message : 'a file couldn’t be moved')
    }
    safetyName = hadDb ? basename(safety) : null
    auditKeyAfresh = changingKey
    const key = changingKey ? newKey : currentKey
    if (hadDb && key) carry = { safety, safetyKey: currentKey, key }
  }

  // The list of backups as it was before the restore, carried into the restored database (P4.22a). Never a reason to undo the restore.
  let listKept = true
  if (carry) {
    try {
      if (!carry.safetyKey) throw new Error('the key of the database replaced isn’t known')
      carryBackupList({ path: carry.safety, key: carry.safetyKey }, { path: dbPath, key: carry.key })
    } catch {
      listKept = false
    }
  }

  // The database is in and opens. If it came under another key, this PC's audit key keyed none of its log (07 §44.2).
  let auditKeyStuck = false
  if (auditKeyAfresh) {
    const auditKeyFile = join(root, AUDIT_KEY_FILE)
    try {
      setAuditKeyAsideAfterRestore(auditKeyFile, unused(`${auditKeyFile}.before-restore-${stamp}`, ''), now)
    } catch {
      auditKeyStuck = true
    }
  }

  // Now the documents. One that can't be put in place is kept, never lost.
  let documents = 0
  let notPlaced = 0
  let keptAside: string | null = null
  let leftIn: string | null = null
  const stagedDocs = inRoot(m.documentsDir ?? undefined)
  if (stagedDocs && existsSync(stagedDocs)) {
    const keepDir = unused(join(root, `kept-before-restore-${stamp}`), '')
    for (const rel of filesUnder(stagedDocs)) {
      const parts = rel.split('/')
      const target = join(paths.documents, ...parts)
      if (!isInside(paths.documents, target)) continue
      try {
        if (existsSync(target)) {
          move(target, join(keepDir, ...parts))
          keptAside = keepDir
        }
        move(join(stagedDocs, ...parts), target)
        documents++
      } catch {
        notPlaced++
      }
    }
    if (notPlaced) {
      leftIn = unused(join(root, `restored-documents-not-placed-${stamp}`), '')
      try {
        renameWithRetry(stagedDocs, leftIn)
      } catch {
        leftIn = null
      }
    }
  }
  rmSync(markerPath, { force: true })
  if (notPlaced === 0 || leftIn) removeWithRetry(join(root, STAGING))
  const made = m.backupMadeAt ? formatInstant(m.backupMadeAt) : 'an earlier date'
  const parts = [`Restored the backup made ${made} (${m.fileName}).`]
  if (safetyName) parts.push(`The database as it was is kept in the data folder as ${safetyName}.`)
  if (documents) parts.push(`${plural(documents, 'document')} ${documents === 1 ? 'was' : 'were'} put back.`)
  if (keptAside) parts.push(`Documents that had changed since were kept in ${basename(keptAside)}.`)
  if (notPlaced) parts.push(`${plural(notPlaced, 'document')} couldn’t be put in place and ${notPlaced === 1 ? 'is' : 'are'} kept in ${leftIn ? basename(leftIn) : STAGING} in the data folder.`)
  if (newKey) parts.push('The key file now holds the key typed from the recovery sheet; the earlier key file was kept beside it.')
  if (auditKeyStuck) parts.push('This PC’s audit-log key couldn’t be set aside for the restored log, so the audit log may report entries from the other PC as changed.')
  if (!listKept) {
    parts.push('The list of backups couldn’t be carried over from the database as it was, so it shows only the backups made before this one; those in the backup folder made with this key are added back as they are found.')
  }
  return { restored: true, level: notPlaced || auditKeyStuck || !listKept ? 'warning' : 'info', notice: parts.join(' ') }
}
