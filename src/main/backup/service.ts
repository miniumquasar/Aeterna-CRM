/**
 * Backups for the running app: where they go, when they're made, which are
 * kept, testing, deleting and preparing restores. No Electron here: the
 * dialogs, Explorer and notifications come through platform.ts.
 *
 * One backup job runs at a time (making, testing, preparing a restore or
 * tidying); another asked for meanwhile is refused with a plain sentence.
 * Every change is in the audit log: backups made by a person or by the
 * daily job, tests, deletions, settings, restores prepared and cancelled.
 *
 * With the sync-folder guard on (`SEVERAL_PCS.syncFolderGuard`, off until
 * P9.10), the tidy leaves every stored document in a backup folder a sync
 * program keeps (07 §40.6): see tidyStoredDocuments.
 */
import { existsSync, rmSync, statSync } from 'node:fs'
import { basename, join, parse, resolve } from 'node:path'
import {
  DEFAULT_BACKUP_TIME,
  KEEP_AUTOMATIC_BACKUPS,
  type BackupActivity,
  type BackupActivityKind,
  type BackupClientFolders,
  type BackupFolderView,
  type BackupKind,
  type BackupOverview,
  type BackupRecord,
  type BackupSettings,
  type BackupTestResult
} from '@shared/contracts/backup'
import { parseBackupTime } from '@shared/domain/recovery'
import { formatInstant } from '@shared/domain/dates'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { recordChange, type SystemActor } from '../access/audit'
import { firmName } from '../auth'
import type { Logger } from '../app/logger'
import { syncFolderOf, type SyncProbe } from '../app/sync-folders'
import type { Db } from '../db/connection'
import { getSetting, setSetting } from '../db/settings'
import { UserFacingError } from '../ipc/errors'
import { licensedFileName } from '../licence/gate'
import { clientFoldersFor, clientFoldersProblem, heldColumns } from './client-folders'
import { makeBackup, type BackupMadeFile, type BackupProgress } from './create'
import { backupKeys, type BackupKeys } from './crypto'
import type { BackupEnvironment } from './environment'
import { headerIsGenuine, readBackupHeader } from './file'
import { cleanUpStore, type CleanUp } from './maintain'
import { isInside, readPendingRestore, testBackup, type RestoreProgress } from './restore'
import { automaticToRemove, isDue, nextDue } from './schedule'
import { backupFilesIn, documentsBytes, folderWritable, storeFolderIn } from './store'

export const AUTOMATIC_ACTOR: SystemActor = Object.freeze({ kind: 'system', name: 'Automatic backup' })

const GROUP = 'backup'
/** After an automatic backup fails, wait this long before trying again. */
const RETRY_AFTER_MS = 60 * 60_000

// ── Settings ────────────────────────────────────────────────────────────────

export function readBackupSettings(db: Db): BackupSettings {
  const automatic = getSetting<unknown>(db, GROUP, 'automatic')
  const time = getSetting<unknown>(db, GROUP, 'time')
  const folder = getSetting<unknown>(db, GROUP, 'folder')
  return {
    automatic: automatic !== false,
    time: typeof time === 'string' && parseBackupTime(time) ? time : DEFAULT_BACKUP_TIME,
    folder: typeof folder === 'string' && folder ? folder : null
  }
}

function writeSettings(db: Db, actor: Actor, before: BackupSettings, next: BackupSettings, now: Date): void {
  db.transaction(() => {
    setSetting(db, GROUP, 'automatic', next.automatic, actor.id)
    setSetting(db, GROUP, 'time', next.time, actor.id)
    setSetting(db, GROUP, 'folder', next.folder, actor.id)
    recordChange(db, actor, { action: 'backup.settings', entity: 'settings', entityId: 'backup', summary: 'Changed the backup settings', before, after: next }, now)
  })()
  writableCache.clear()
}

export function saveBackupSettings(db: Db, actor: Actor, input: { automatic?: unknown; time?: unknown; folder?: unknown }, now: Date): void {
  const before = readBackupSettings(db)
  const next: BackupSettings = { ...before }
  if (input.automatic !== undefined) {
    if (typeof input.automatic !== 'boolean') throw new UserFacingError('invalid', 'Say whether automatic backups are on or off.', 'automatic')
    next.automatic = input.automatic
  }
  if (input.time !== undefined) {
    if (typeof input.time !== 'string' || !parseBackupTime(input.time)) throw new UserFacingError('invalid', 'Give the time as hours and minutes, for example 12:30.', 'time')
    next.time = input.time
  }
  if (input.folder !== undefined) {
    if (input.folder !== null) throw new UserFacingError('invalid', 'Choose the backup folder with Choose a folder.', 'folder')
    next.folder = null
  }
  if (JSON.stringify(before) === JSON.stringify(next)) return
  writeSettings(db, actor, before, next, now)
}

/** Saves a folder the person chose, after checking it can take backups. */
export function useBackupFolder(db: Db, env: BackupEnvironment, actor: Actor, chosen: string, now: Date): void {
  const folder = resolve(chosen)
  if (folder === resolve(env.dataDir) || isInside(env.dataDir, folder)) {
    throw new UserFacingError('invalid', 'Choose a folder outside AETERNA CRM’s own data folder — on another drive, a NAS or a USB drive — so a backup survives this computer.', 'folder')
  }
  if (!folderWritable(folder)) throw new UserFacingError('invalid', 'That folder can’t be written to. Check the drive is connected and files can be saved there.', 'folder')
  const before = readBackupSettings(db)
  if (before.folder === folder) return
  writeSettings(db, actor, before, { ...before, folder }, now)
}

// ── Where backups go ────────────────────────────────────────────────────────

const writableCache = new Map<string, { at: number; value: boolean }>()

/** Whether a folder can be written to, remembered for a minute (screens ask often; a NAS answers slowly). */
function writable(folder: string, fresh: boolean): boolean {
  const hit = writableCache.get(folder)
  if (!fresh && hit && Date.now() - hit.at < 60_000) return hit.value
  const value = folderWritable(folder)
  writableCache.set(folder, { at: Date.now(), value })
  return value
}

function sameDrive(a: string, b: string): boolean {
  try {
    return statSync(a).dev === statSync(b).dev
  } catch {
    return parse(resolve(a)).root.toLowerCase() === parse(resolve(b)).root.toLowerCase()
  }
}

export interface Store extends BackupFolderView {
  store: string
}

/** Where the next backup goes: the chosen folder if it can be written to now, otherwise the app's own. */
export function currentStore(db: Db, env: BackupEnvironment, fresh = false): Store {
  const { folder } = readBackupSettings(db)
  const own: Store = { store: env.defaultStore, path: env.defaultStore, isDefault: true, chosen: folder, problem: null, sameDriveAsData: true }
  if (!folder) return own
  if (!writable(folder, fresh)) {
    return { ...own, problem: `The backup folder ${folder} isn’t available just now (is the drive connected?), so backups go to AETERNA CRM’s own folder until it is.` }
  }
  const store = storeFolderIn(folder, env.fingerprint)
  return { store, path: store, isDefault: false, chosen: folder, problem: null, sameDriveAsData: sameDrive(folder, env.dataDir) }
}

// ── The list ────────────────────────────────────────────────────────────────

interface BackupRow {
  id: number
  file_name: string
  file_path: string
  folder: string
  kind: BackupKind
  bytes: number
  key_fingerprint: string
  app_version: string
  clients: number
  documents: number
  documents_bytes: number
  documents_missing: number
  client_folders: BackupClientFolders
  client_files: number
  client_files_missing: number
  note: string | null
  made_by_name: string | null
  created_at: string
  tested_at: string | null
  test_ok: number | null
  test_summary: string | null
  test_problems: string | null
  tested_by_name: string | null
}

const SELECT_ROWS = `SELECT b.*, mu.name AS made_by_name, tu.name AS tested_by_name
  FROM backups b LEFT JOIN users mu ON mu.id = b.made_by LEFT JOIN users tu ON tu.id = b.tested_by`

function testOf(r: BackupRow): BackupTestResult | null {
  if (!r.tested_at) return null
  let problems: string[] = []
  try {
    const parsed = JSON.parse(r.test_problems ?? '[]') as unknown
    if (Array.isArray(parsed)) problems = parsed.filter((p): p is string => typeof p === 'string')
  } catch {
    problems = []
  }
  return { at: r.tested_at, ok: r.test_ok === 1, summary: r.test_summary ?? '', problems, testedBy: r.tested_by_name }
}

function toRecord(r: BackupRow, fingerprint: string, folderThere: (folder: string) => boolean): BackupRecord {
  return {
    id: r.id,
    fileName: r.file_name,
    folder: r.folder,
    kind: r.kind,
    createdAt: r.created_at,
    madeBy: r.made_by_name,
    note: r.note,
    bytes: r.bytes,
    clients: r.clients,
    documents: r.documents,
    documentsBytes: r.documents_bytes,
    documentsMissing: r.documents_missing,
    clientFolders: { state: r.client_folders, files: r.client_files, missing: r.client_files_missing },
    appVersion: r.app_version,
    keyFingerprint: r.key_fingerprint,
    otherKey: r.key_fingerprint !== fingerprint,
    present: folderThere(r.folder) && existsSync(r.file_path),
    test: testOf(r)
  }
}

/** A folder on a NAS that has gone answers slowly: each folder is looked at once per list. */
function folderCheck(): (folder: string) => boolean {
  const seen = new Map<string, boolean>()
  return (folder) => {
    let v = seen.get(folder)
    if (v === undefined) {
      v = existsSync(folder)
      seen.set(folder, v)
    }
    return v
  }
}

export function listBackups(db: Db, env: BackupEnvironment): BackupRecord[] {
  const rows = db.prepare(`${SELECT_ROWS} ORDER BY b.created_at DESC, b.id DESC`).all() as BackupRow[]
  const there = folderCheck()
  return rows.map((r) => toRecord(r, env.fingerprint, there))
}

function rowById(db: Db, id: number): BackupRow {
  const row = db.prepare(`${SELECT_ROWS} WHERE b.id = ?`).get(id) as BackupRow | undefined
  if (!row) throw new UserFacingError('not_found', 'That backup is no longer in the list.')
  return row
}

export function backupRecord(db: Db, env: BackupEnvironment, id: number): BackupRecord {
  return toRecord(rowById(db, id), env.fingerprint, folderCheck())
}

/** The backup file at `path`, if the list has it. */
export function backupPathFor(db: Db, id: number): { path: string; fingerprint: string; fileName: string } {
  const row = rowById(db, id)
  return { path: row.file_path, fingerprint: row.key_fingerprint, fileName: row.file_name }
}

function lastOf(db: Db, kind: BackupKind | null): BackupRow | null {
  const sql = kind ? `${SELECT_ROWS} WHERE b.kind = ? ORDER BY b.created_at DESC, b.id DESC LIMIT 1` : `${SELECT_ROWS} ORDER BY b.created_at DESC, b.id DESC LIMIT 1`
  return ((kind ? db.prepare(sql).get(kind) : db.prepare(sql).get()) as BackupRow | undefined) ?? null
}

function lastError(db: Db): { at: string; message: string } | null {
  const v = getSetting<{ at?: unknown; message?: unknown } | null>(db, GROUP, 'lastError')
  return v && typeof v.at === 'string' && typeof v.message === 'string' ? { at: v.at, message: v.message } : null
}

const sizeCache = new Map<string, { at: number; value: number }>()

/** The stored documents' size in a folder, remembered for five minutes (it means a look at every file). */
function storedDocumentsBytes(store: string): number {
  const hit = sizeCache.get(store)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.value
  const value = documentsBytes(store)
  sizeCache.set(store, { at: Date.now(), value })
  return value
}

/** When the next automatic backup is due, and when the last one was made. */
export interface AutomaticBackupDue {
  /** When the next automatic backup is due (possibly already), or null while automatic backups are off: the time the overview shows. */
  due: Date | null
  /** When the last automatic backup was made (ISO 8601 UTC), or null before the first. */
  lastAutomaticAt: string | null
}

/**
 * The automatic backup's due time, as the overview shows it, and the last
 * automatic backup's time. Read on the open database just before it closes
 * after the last sign-out (07 §53.6 step 1), for the backup check and the
 * sign-in screen's line (§53.9, §53.10).
 */
export function automaticBackupDue(db: Db, now: Date): AutomaticBackupDue {
  const lastAutomatic = lastOf(db, 'automatic')
  return {
    due: nextDue(readBackupSettings(db), lastAutomatic ? new Date(lastAutomatic.created_at) : null, now),
    lastAutomaticAt: lastAutomatic?.created_at ?? null
  }
}

export function backupOverview(db: Db, actor: Actor, env: BackupEnvironment, now: Date): BackupOverview {
  const settings = readBackupSettings(db)
  const where = currentStore(db, env)
  const last = lastOf(db, null)
  const { due } = automaticBackupDue(db, now)
  const tested = db.prepare(`${SELECT_ROWS} WHERE b.tested_at IS NOT NULL ORDER BY b.tested_at DESC LIMIT 1`).get() as BackupRow | undefined
  const testResult = tested ? testOf(tested) : null
  const totals = db.prepare('SELECT count(*) AS n, coalesce(sum(bytes), 0) AS bytes FROM backups').get() as { n: number; bytes: number }
  const { store: _store, ...folder } = where
  return {
    available: true,
    unavailableReason: null,
    settings,
    folder,
    lastBackup: last ? { at: last.created_at, kind: last.kind, fileName: last.file_name } : null,
    nextDue: due ? due.toISOString() : null,
    lastError: lastError(db),
    lastTest: tested && testResult ? { ...testResult, fileName: tested.file_name } : null,
    running,
    count: totals.n,
    totalBytes: totals.bytes + (existsSync(where.store) ? storedDocumentsBytes(where.store) : 0),
    keep: KEEP_AUTOMATIC_BACKUPS,
    keyFingerprint: env.fingerprint,
    pendingRestore: readPendingRestore(env.dataDir),
    canRestore: roleAtLeast(actor.role, 'partner')
  }
}

/** What the overview says when backups can't be made here. */
export function unavailableOverview(db: Db, actor: Actor, reason: string): BackupOverview {
  return {
    available: false,
    unavailableReason: reason,
    settings: readBackupSettings(db),
    folder: { path: '', isDefault: true, chosen: null, problem: null, sameDriveAsData: true },
    lastBackup: null,
    nextDue: null,
    lastError: null,
    lastTest: null,
    running,
    count: 0,
    totalBytes: 0,
    keep: KEEP_AUTOMATIC_BACKUPS,
    keyFingerprint: null,
    pendingRestore: null,
    canRestore: roleAtLeast(actor.role, 'partner')
  }
}

// ── One job at a time ───────────────────────────────────────────────────────

let running: BackupActivity | null = null
let lastAutomaticFailure = 0

export type ProgressSink = (activity: BackupActivity | null) => void

const BUSY: Record<BackupActivityKind, string> = {
  backup: 'A backup is being made',
  test: 'A backup is being tested',
  restore: 'A restore is being prepared',
  putBack: 'The client folders are being put back',
  tidy: 'Old backups are being tidied away'
}

export function backupRunning(): BackupActivity | null {
  return running
}

export async function exclusive<T>(activity: BackupActivityKind, sink: ProgressSink, job: (step: (stage: string, done: number, total: number) => void) => Promise<T>): Promise<T> {
  if (running) throw new UserFacingError('conflict', `${BUSY[running.activity]} right now. Try again when it has finished.`)
  running = { activity, stage: 'starting', done: 0, total: 0 }
  sink(running)
  let lastSent = 0
  const step = (stage: string, done: number, total: number): void => {
    running = { activity, stage, done, total }
    // At most ten updates a second reach the screen.
    const t = Date.now()
    if (t - lastSent >= 100 || done === total) {
      lastSent = t
      sink(running)
    }
  }
  try {
    return await job(step)
  } finally {
    running = null
    sizeCache.clear()
    sink(null)
  }
}

/** Forgets the running job and the caches (tests). */
export function resetBackupState(): void {
  running = null
  lastAutomaticFailure = 0
  writableCache.clear()
  sizeCache.clear()
}

// ── Making backups ──────────────────────────────────────────────────────────

export interface MadeBackup {
  made: BackupMadeFile
  fellBack: string | null
  tidied: number
}

export async function backUp(
  db: Db,
  env: BackupEnvironment,
  o: { kind: BackupKind; actor: Actor | SystemActor; note: string | null; now: () => Date; sink: ProgressSink }
): Promise<MadeBackup> {
  return exclusive('backup', o.sink, async (step) => {
    // Looked at afresh: a drive plugged in a moment ago counts.
    const where = currentStore(db, env, true)
    const made = await makeBackup(
      {
        db,
        dbPath: env.dbPath,
        docsDir: env.docsDir,
        workDir: env.workDir,
        databaseKey: env.key,
        appVersion: env.appVersion,
        fileName: (title, ext, at) => licensedFileName(title, ext, firmName(db), at),
        now: o.now,
        clientFolders: clientFoldersFor(db)
      },
      where.store,
      { kind: o.kind, actor: o.actor, note: o.note, onProgress: (p: BackupProgress) => step(p.stage, p.done, p.total) }
    )
    if (lastError(db)) setSetting(db, GROUP, 'lastError', null)
    let tidied = 0
    if (o.kind === 'automatic') {
      step('tidying', 0, 1)
      tidied = await tidyAutomatic(db, env, o.now())
    }
    return { made, fellBack: where.problem, tidied }
  })
}

/**
 * Removes automatic backups beyond the newest 14, then stored documents no
 * backup lists. Returns how many went. While the newest backup holds no
 * clients (an empty database started in place of the practice's), an older
 * one that holds clients is kept: it may be the only way back.
 */
async function tidyAutomatic(db: Db, env: BackupEnvironment, now: Date): Promise<number> {
  const rows = db.prepare("SELECT id, created_at, file_path, file_name, folder, clients FROM backups WHERE kind = 'automatic'").all() as Array<{
    id: number
    created_at: string
    file_path: string
    file_name: string
    folder: string
    clients: number
  }>
  const byAge = rows.map((r) => ({ id: r.id, createdAt: new Date(r.created_at) }))
  const remove = new Set(automaticToRemove(byAge))
  const newestId = automaticToRemove(byAge, 0)[0]
  const newestEmpty = rows.find((r) => r.id === newestId)?.clients === 0
  const folders = new Set<string>()
  const gone: Array<{ id: number; file: string }> = []
  for (const r of rows) {
    if (!remove.has(r.id)) continue
    if (newestEmpty && r.clients > 0) continue
    // A folder that isn't there now (a drive unplugged) keeps its backups until it is.
    if (!existsSync(r.folder)) continue
    if (existsSync(r.file_path)) {
      if (!(await isBackupFile(r.file_path))) continue
      rmSync(r.file_path, { force: true })
    }
    folders.add(r.folder)
    gone.push({ id: r.id, file: r.file_name })
  }
  if (gone.length) {
    db.transaction(() => {
      const del = db.prepare('DELETE FROM backups WHERE id = ?')
      for (const g of gone) del.run(g.id)
      recordChange(
        db,
        AUTOMATIC_ACTOR,
        { action: 'backup.tidy', entity: 'backup', summary: `Removed ${gone.length === 1 ? 'an older automatic backup' : `${gone.length} older automatic backups`}`, before: { files: gone.map((g) => g.file) } },
        now
      )
    })()
  }
  const keys = backupKeys(env.key)
  for (const folder of folders) await tidyStoredDocuments(folder, keys, env.fingerprint, now.getTime(), syncGuardFor(env, folder))
  return gone.length
}

// ── Backup folders a sync program keeps ─────────────────────────────────────

/** Whether the tidy first asks if a sync program keeps the backup folder (07 §40.6). */
export interface SyncedFolderGuard {
  /** The switch (`SEVERAL_PCS.syncFolderGuard`). Off, no folder is looked at and the tidy is as before. */
  enabled: boolean
  /** How a folder is judged: this PC's own when not given (tests pass a fake). */
  probe?: SyncProbe
  /**
   * Also read the sync roots OneDrive registers, which is how a SharePoint or
   * Teams library synced outside the OneDrive folder is found: for a folder
   * the person chose, never the app's own (07 §40.1).
   */
  deep?: boolean
}

/**
 * Removes the stored documents no backup in `store` lists (cleanUpStore),
 * except, with the switch on, in a folder a sync program keeps. There another
 * PC's backup may not have arrived yet, and the documents it lists would go
 * before it does, so the tidy removes nothing and its result names the
 * program; the folder grows a little. A folder that can't be judged keeps
 * everything too, as one with a backup that can't be read does.
 */
export async function tidyStoredDocuments(store: string, keys: BackupKeys, fingerprint: string, now: number, guard: SyncedFolderGuard): Promise<CleanUp> {
  if (guard.enabled) {
    const found = syncFolderOf(store, guard.probe, { deep: guard.deep === true })
    if (found.recognised) {
      return {
        removed: 0,
        kept: 0,
        skipped: `The backup folder is kept by ${found.program} (${found.root}), so no stored documents were removed: a backup another PC made there may not have arrived yet, and may need them.`
      }
    }
    if (found.error) {
      return { removed: 0, kept: 0, skipped: `Whether a sync program keeps the backup folder couldn’t be checked (${found.error.message}), so no stored documents were removed.` }
    }
  }
  return cleanUpStore(store, keys, fingerprint, now)
}

/** The switch as it stands, for a folder of this PC's backups: the deep look only for one outside the data folder. */
function syncGuardFor(env: BackupEnvironment, folder: string): SyncedFolderGuard {
  return { enabled: SEVERAL_PCS.syncFolderGuard, deep: !isInside(env.dataDir, folder) }
}

/** Only a file this app wrote is ever deleted. */
async function isBackupFile(path: string): Promise<boolean> {
  if (!path.toLowerCase().endsWith('.aeterna')) return false
  try {
    await readBackupHeader(path)
    return true
  } catch {
    return false
  }
}

export interface AutomaticRun {
  ran: boolean
  made?: MadeBackup
  error?: string
}

/** Called every few minutes by the daily job: makes the automatic backup when it's due. */
export async function runAutomaticIfDue(db: Db, env: BackupEnvironment, now: () => Date, sink: ProgressSink, log?: Logger): Promise<AutomaticRun> {
  if (running) return { ran: false }
  const settings = readBackupSettings(db)
  const last = lastOf(db, 'automatic')
  const at = now()
  if (!isDue(settings, last ? new Date(last.created_at) : null, at)) return { ran: false }
  if (at.getTime() - lastAutomaticFailure < RETRY_AFTER_MS) return { ran: false }
  try {
    const made = await backUp(db, env, { kind: 'automatic', actor: AUTOMATIC_ACTOR, note: null, now, sink })
    lastAutomaticFailure = 0
    return { ran: true, made }
  } catch (err) {
    lastAutomaticFailure = at.getTime()
    const message = err instanceof Error ? err.message : 'The backup couldn’t be made.'
    log?.warn(`The automatic backup failed: ${message}`, err instanceof Error && err.cause ? err.cause : undefined)
    try {
      setSetting(db, GROUP, 'lastError', { at: at.toISOString(), message })
    } catch {
      // The database may be closing.
    }
    return { ran: true, error: message }
  }
}

/** Forgets the last failure's hour of waiting (after the settings change, a person may want it at once). */
export function clearAutomaticWait(): void {
  lastAutomaticFailure = 0
}

// ── Testing and deleting ────────────────────────────────────────────────────

export async function testListedBackup(db: Db, env: BackupEnvironment, id: number, actor: Actor, now: () => Date, sink: ProgressSink): Promise<BackupRecord> {
  const row = rowById(db, id)
  const result =
    row.key_fingerprint !== env.fingerprint
      ? {
          ok: false,
          testedAt: now().toISOString(),
          summary: `This backup was made with another key (fingerprint ${row.key_fingerprint}), so it can only be checked by restoring it with that key’s recovery sheet.`,
          problems: [`It needs the key with fingerprint ${row.key_fingerprint}.`]
        }
      : await exclusive('test', sink, (step) =>
          testBackup(row.file_path, env.key, { workDir: env.workDir, now: now(), onProgress: (p: RestoreProgress) => step(p.stage, p.done, p.total) })
        )
  db.transaction(() => {
    db.prepare('UPDATE backups SET tested_at = ?, test_ok = ?, test_summary = ?, test_problems = ?, tested_by = ?, updated_at = ? WHERE id = ?').run(
      result.testedAt,
      result.ok ? 1 : 0,
      result.summary,
      JSON.stringify(result.problems),
      actor.id,
      result.testedAt,
      row.id
    )
    recordChange(db, actor, { action: 'backup.test', entity: 'backup', entityId: row.id, summary: result.ok ? 'Tested a backup: everything restores' : 'Tested a backup: it has problems', after: { file: row.file_name, ok: result.ok, summary: result.summary } }, now())
  })()
  return backupRecord(db, env, row.id)
}

export async function deleteBackup(db: Db, env: BackupEnvironment, id: number, actor: Actor, now: Date): Promise<void> {
  const row = rowById(db, id)
  if (running) throw new UserFacingError('conflict', `${BUSY[running.activity]} right now. Try again when it has finished.`)
  if (existsSync(row.file_path)) {
    if (!(await isBackupFile(row.file_path))) throw new UserFacingError('conflict', 'The file in that backup’s place isn’t an AETERNA CRM backup, so it was left alone.')
    try {
      rmSync(row.file_path, { force: true })
    } catch {
      throw new UserFacingError('unavailable', 'The backup file couldn’t be deleted (another program may have it open). Nothing was changed.')
    }
  }
  db.transaction(() => {
    db.prepare('DELETE FROM backups WHERE id = ?').run(row.id)
    recordChange(
      db,
      actor,
      {
        action: 'backup.delete',
        entity: 'backup',
        entityId: row.id,
        summary: 'Deleted a backup',
        before: { file: row.file_name, folder: row.folder, made: row.created_at, kind: row.kind }
      },
      now
    )
  })()
  if (row.key_fingerprint === env.fingerprint && existsSync(row.folder)) {
    await exclusive('tidy', () => undefined, () => tidyStoredDocuments(row.folder, backupKeys(env.key), env.fingerprint, now.getTime(), syncGuardFor(env, row.folder))).catch(() => undefined)
  }
}

// ── Backups found in the folder ─────────────────────────────────────────────

/**
 * Backup files in this PC's backup folders that the list doesn't have (made
 * after a backup that was then restored, or copied in by hand) are added to
 * it, when they were made with this key. Returns how many were added.
 */
export async function adoptStrayBackups(db: Db, env: BackupEnvironment, now: Date): Promise<number> {
  const folders = new Set<string>([env.defaultStore])
  const where = currentStore(db, env)
  if (!where.isDefault) folders.add(where.store)
  const known = new Set((db.prepare('SELECT file_path FROM backups').all() as Array<{ file_path: string }>).map((r) => resolve(r.file_path)))
  const keys = backupKeys(env.key)
  const found: Array<{ path: string; folder: string; name: string; header: Awaited<ReturnType<typeof readBackupHeader>>['header']; bytes: number }> = []
  for (const folder of folders) {
    if (!existsSync(folder)) continue
    for (const name of backupFilesIn(folder)) {
      const path = resolve(join(folder, name))
      if (known.has(path)) continue
      try {
        const { header, fileSize } = await readBackupHeader(path)
        if (header.keyFingerprint !== env.fingerprint || !headerIsGenuine(keys, header)) continue
        found.push({ path, folder, name, header, bytes: fileSize })
      } catch {
        // Not a backup this app can read: left alone.
      }
    }
  }
  if (!found.length) return 0
  db.transaction(() => {
    const put = db.prepare(
      `INSERT OR IGNORE INTO backups (file_name, file_path, folder, kind, bytes, key_fingerprint, app_version, schema_version,
         clients, documents, documents_bytes, documents_missing, client_folders, client_files, client_files_bytes, client_files_missing, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const f of found) {
      const h = f.header
      put.run(f.name, f.path, f.folder, h.kind, f.bytes, h.keyFingerprint, h.appVersion, h.migration, h.counts.clients, h.documents.stored, h.documents.bytes, h.documents.missing, ...heldColumns(h.clientFolders), null, h.createdAt, now.toISOString())
    }
    recordChange(
      db,
      AUTOMATIC_ACTOR,
      { action: 'backup.found', entity: 'backup', summary: found.length === 1 ? 'Added a backup found in the backup folder' : `Added ${found.length} backups found in the backup folder`, after: { files: found.map((f) => basename(f.path)) } },
      now
    )
  })()
  return found.length
}

// ── For the status banner ───────────────────────────────────────────────────

/** A sentence when the backups need a look, for partners and managers; null when all is well. */
export function backupProblem(db: Db, env: BackupEnvironment, now: Date): string | null {
  const error = lastError(db)
  if (error) return `The automatic backup on ${formatInstant(error.at)} didn’t work: ${error.message}`
  const where = currentStore(db, env)
  if (where.problem) return where.problem
  const last = lastOf(db, null)
  const settings = readBackupSettings(db)
  const days = last ? (now.getTime() - new Date(last.created_at).getTime()) / 86_400_000 : null
  if (days === null) {
    const created = db.prepare("SELECT value FROM app_meta WHERE key = 'created_at'").get() as { value: string } | undefined
    const age = created ? (now.getTime() - new Date(created.value).getTime()) / 86_400_000 : 0
    if (age < 1 && settings.automatic) return null
    return settings.automatic ? 'No backup has been made yet.' : 'Automatic backups are off, and no backup has been made yet.'
  }
  if (!settings.automatic && days >= 7) return `Automatic backups are off, and the last backup was made ${Math.floor(days)} days ago.`
  if (settings.automatic && days >= 3) return `The last backup was made ${Math.floor(days)} days ago.`
  return last ? clientFoldersProblem(last.client_folders) : null
}

