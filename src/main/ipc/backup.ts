/**
 * IPC handlers for backups, restore, the recovery sheet and the unlock
 * channels. The rules are in ../backup/.
 *
 *   partners and managers   see backups, back up now, test, change the schedule
 *                           and the folder, open the folder
 *   partners                restore, or put the client folders back (with
 *                           their password confirmed), delete, cancel a
 *                           restore, save or print the recovery sheet (with
 *                           their password confirmed)
 *   nobody signed in        only while nobody can sign in yet (a new PC):
 *                           choose a backup file and restore it with the key
 *                           typed from the recovery sheet, then restart
 *
 * Backups stay open while AETERNA CRM is read-only (the licence policy). A
 * file a person picks stays in this process: the screen gets a token. The
 * unlock channels are answered by the unlock window before the registry
 * exists (backup/unlock-window.ts); here they only say there is nothing to
 * unlock. Registering also adds the daily backup job, the recovery step's
 * probe for the setup wizard, and the checks that keep a person named by
 * these records from being removed.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { BackupMade, BackupOverview, ChosenBackupFile, ClientFoldersPutBack, RecoverySheetSaved, RestorePrepared } from '@shared/contracts/backup'
import type { Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../access/audit'
import { completeSubject, notify } from '../access/notify'
import { requirePartnerToDelete, requireRole } from '../access/policy'
import { dataPaths } from '../app/paths'
import { registerPersonLinkCheck, registerSetupProbe, requireRecentReauth } from '../auth'
import { hasUsers } from '../auth/service'
import { clientFoldersFor, putClientFoldersBack } from '../backup/client-folders'
import { BackupError } from '../backup/create'
import { backupEnvironment, type BackupEnvironment } from '../backup/environment'
import { backupPlatform, SheetDrawingError } from '../backup/platform'
import { printSheet, recoveryStatus, saveSheetPdf, sheetSavedFor } from '../backup/recovery'
import { cancelStagedRestore, inspectBackup, readPendingRestore, RestoreError, stageRestore, type RestoreProgress, type StagedRestore } from '../backup/restore'
import {
  adoptStrayBackups,
  backUp,
  backupOverview,
  backupPathFor,
  backupRecord,
  clearAutomaticWait,
  currentStore,
  deleteBackup,
  exclusive,
  listBackups,
  runAutomaticIfDue,
  saveBackupSettings,
  testListedBackup,
  unavailableOverview,
  useBackupFolder,
  type ProgressSink
} from '../backup/service'
import type { Db } from '../db/connection'
import type { Emit } from '../events'
import { intervalJob, registerJob, type JobContext } from '../jobs'
import { keyFromSheet } from '../security/recovery-sheet'
import type { HandlerContext } from './context'
import { UserFacingError } from './errors'
import { optionalText, record, requiredId } from './input'
import { handle } from './registry'

const SETUP_ACTOR: SystemActor = Object.freeze({ kind: 'system', name: 'Set-up on a new PC' })

function environment(db: Db): BackupEnvironment {
  const r = backupEnvironment(db)
  if (!r.ok) throw new UserFacingError('unavailable', r.reason)
  return r.env
}

const sinkFor =
  (emit: Emit): ProgressSink =>
  (activity) => {
    try {
      emit('backup.progressed', activity)
    } catch {
      // The window may be closing.
    }
  }

function changed(ctx: { emit: Emit; now(): Date }): void {
  const at = ctx.now().toISOString()
  ctx.emit('backup.changed', { at })
  ctx.emit('system.statusChanged', { at })
}

/** Runs a backup-domain call, turning its own errors into plain refusals (the cause goes to the log, never the screen). */
async function plainly<T>(ctx: HandlerContext, run: () => Promise<T> | T): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof BackupError || err instanceof RestoreError || err instanceof SheetDrawingError) {
      if (err.cause) ctx.log.warn(err.message, err.cause)
      throw new UserFacingError('unavailable', err.message)
    }
    throw err
  }
}

function hasDataFolder(): boolean {
  try {
    dataPaths()
    return true
  } catch {
    return false
  }
}

/** True while nobody can sign in yet: a new installation, where the setup wizard offers a restore. */
function setupMode(db: Db): boolean {
  return !hasUsers(db)
}

/** Signed in as a partner, or (with nobody signed in) only during setup on a new PC. */
function restoreActor(ctx: HandlerContext, action: string): Actor | null {
  if (ctx.actor) return requireRole(ctx.actor, 'partner', action)
  if (setupMode(ctx.db)) return null
  throw new UserFacingError('unauthenticated', 'Sign in to carry on.')
}

// Files picked in a dialog, by token; a token lasts half an hour.
const picked = new Map<string, { path: string; until: number }>()

function pickedFile(token: unknown): string {
  const entry = typeof token === 'string' ? picked.get(token) : undefined
  if (!entry || entry.until < Date.now()) throw new UserFacingError('invalid', 'Choose the backup file again.', 'token')
  return entry.path
}

function overviewFor(ctx: HandlerContext, actor: Actor): BackupOverview {
  const r = backupEnvironment(ctx.db)
  return r.ok ? backupOverview(ctx.db, actor, r.env, ctx.now()) : unavailableOverview(ctx.db, actor, r.reason)
}

function prepared(staged: StagedRestore, restarting: boolean): RestorePrepared {
  return { pending: staged.pending, documentsToRestore: staged.documents.toRestore, warnings: staged.warnings, restarting }
}

function restartSoon(): void {
  setTimeout(() => backupPlatform().relaunch(), 1200)
}

/**
 * The daily job: backups found in the folder are listed, and the automatic
 * backup made when it's due. Nothing is done while nobody can sign in (a new
 * PC, or a damaged database set aside and an empty one started): there is
 * nothing of the practice's to back up yet, and the backups already in the
 * folder must stay for the restore the setup wizard offers, not be tidied
 * away to make room for copies of an empty database. Exported for tests
 * (jobs never run there).
 */
export async function dailyTick(ctx: JobContext): Promise<void> {
  if (setupMode(ctx.db)) return
  const r = backupEnvironment(ctx.db)
  if (!r.ok) return
  try {
    const found = await adoptStrayBackups(ctx.db, r.env, ctx.now())
    if (found) ctx.emit('backup.changed', { at: ctx.now().toISOString() })
  } catch (err) {
    ctx.log.warn('The backup folder couldn’t be read for backups missing from the list.', err)
  }
  const run = await runAutomaticIfDue(ctx.db, r.env, ctx.now, sinkFor(ctx.emit), ctx.log)
  if (!run.ran) return
  changed(ctx)
  const platform = backupPlatform()
  if (run.error) {
    platform.notify('The automatic backup didn’t work', run.error)
    notify(
      ctx.db,
      {
        audience: 'managers',
        kind: 'backup.failed',
        severity: 'danger',
        title: 'The automatic backup didn’t work',
        body: `${run.error} It is tried again in an hour.`,
        subjectKey: 'backup:automatic',
        route: 'settings',
        routeParams: { section: 'backups' }
      },
      ctx.now()
    )
  } else {
    completeSubject(ctx.db, 'backup:automatic', ctx.now())
    if (run.made?.fellBack) platform.notify('Backup saved in AETERNA CRM’s own folder', run.made.fellBack)
    ctx.log.info(`The automatic backup was made: ${run.made?.made.fileName ?? ''}`)
  }
}

export function registerBackupHandlers(): void {
  registerPersonLinkCheck({
    id: 'backup.backups',
    count: (db, userId) => (db.prepare('SELECT count(*) AS n FROM backups WHERE made_by = ? OR tested_by = ?').get(userId, userId) as { n: number }).n,
    describe: (n) => (n === 1 ? '1 backup they made or tested' : `${n.toLocaleString('en-GB')} backups they made or tested`)
  })
  registerPersonLinkCheck({
    id: 'backup.recoverySheets',
    count: (db, userId) => (db.prepare('SELECT count(*) AS n FROM recovery_sheets WHERE user_id = ?').get(userId) as { n: number }).n,
    describe: (n) => (n === 1 ? '1 recovery sheet they saved or printed' : `${n.toLocaleString('en-GB')} recovery sheets they saved or printed`)
  })
  // Only once the data folder is set up (start-up step 2 comes first); tests without one leave the step to the wizard.
  if (hasDataFolder()) {
    registerSetupProbe('recovery', (db) => {
      const r = backupEnvironment(db)
      return r.ok ? sheetSavedFor(db, r.env.fingerprint) : false
    })
  }
  registerJob(intervalJob('backup.daily', { firstRunAfterMs: 60_000, everyMs: 5 * 60_000 }, dailyTick))

  // ── Backups ───────────────────────────────────────────────────────────────

  handle('backup.status', (_req, ctx) => overviewFor(ctx, requireRole(ctx.actor, 'manager', 'see the backups')))

  handle('backup.list', (_req, ctx) => {
    requireRole(ctx.actor, 'manager', 'see the backups')
    const r = backupEnvironment(ctx.db)
    return r.ok ? listBackups(ctx.db, r.env) : []
  })

  handle('backup.create', (req, ctx) =>
    plainly(ctx, async (): Promise<BackupMade> => {
      const actor = requireRole(ctx.actor, 'manager', 'make backups')
      const note = req && typeof req === 'object' ? optionalText((req as { note?: unknown }).note, 'note', 'The note', { max: 200 }) : null
      const env = environment(ctx.db)
      const made = await backUp(ctx.db, env, { kind: 'manual', actor, note, now: () => ctx.now(), sink: sinkFor(ctx.emit) })
      completeSubject(ctx.db, 'backup:automatic', ctx.now())
      changed(ctx)
      return { backup: backupRecord(ctx.db, env, made.made.id), newDocuments: made.made.newDocuments, fellBack: made.fellBack }
    })
  )

  handle('backup.test', (req, ctx) =>
    plainly(ctx, async () => {
      const actor = requireRole(ctx.actor, 'manager', 'test backups')
      const id = requiredId(record(req).id, 'id', 'The backup')
      const tested = await testListedBackup(ctx.db, environment(ctx.db), id, actor, () => ctx.now(), sinkFor(ctx.emit))
      changed(ctx)
      return tested
    })
  )

  handle('backup.delete', (req, ctx) =>
    plainly(ctx, async () => {
      const actor = requirePartnerToDelete(ctx.actor, 'a backup')
      const id = requiredId(record(req).id, 'id', 'The backup')
      await deleteBackup(ctx.db, environment(ctx.db), id, actor, ctx.now())
      changed(ctx)
      return overviewFor(ctx, actor)
    })
  )

  handle('backup.saveSettings', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'change the backup settings')
    const body = record(req)
    saveBackupSettings(ctx.db, actor, { automatic: body.automatic, time: body.time, folder: body.folder }, ctx.now())
    clearAutomaticWait()
    changed(ctx)
    return overviewFor(ctx, actor)
  })

  handle('backup.chooseFolder', (_req, ctx) =>
    plainly(ctx, async () => {
      const actor = requireRole(ctx.actor, 'manager', 'change the backup folder')
      const env = environment(ctx.db)
      const folder = await backupPlatform().chooseFolder('Choose a folder for backups, ideally on another drive')
      if (!folder) return null
      useBackupFolder(ctx.db, env, actor, folder, ctx.now())
      clearAutomaticWait()
      changed(ctx)
      return overviewFor(ctx, actor)
    })
  )

  handle('backup.openFolder', (_req, ctx) =>
    plainly(ctx, async () => {
      requireRole(ctx.actor, 'manager', 'open the backup folder')
      const env = environment(ctx.db)
      const { store } = currentStore(ctx.db, env)
      mkdirSync(store, { recursive: true })
      const problem = await backupPlatform().openPath(store)
      if (problem) throw new UserFacingError('unavailable', `The backup folder couldn’t be opened: ${problem}`)
      return { opened: true as const }
    })
  )

  handle('backup.restore', (req, ctx) =>
    plainly(ctx, async (): Promise<RestorePrepared> => {
      const actor = requireRole(ctx.actor, 'partner', 'restore a backup')
      requireRecentReauth(ctx, 'restore a backup')
      const id = requiredId(record(req).id, 'id', 'The backup')
      const env = environment(ctx.db)
      const listed = backupPathFor(ctx.db, id)
      if (listed.fingerprint !== env.fingerprint) {
        throw new UserFacingError('invalid', `This backup was made with another key (fingerprint ${listed.fingerprint}). Use Restore from a file and type that key from its recovery sheet.`)
      }
      const staged = await exclusive('restore', sinkFor(ctx.emit), (step) =>
        stageRestore(listed.path, env.key, {
          dataDir: env.dataDir,
          docsDir: env.docsDir,
          writeKey: false,
          actor,
          now: ctx.now(),
          onProgress: (p: RestoreProgress) => step(p.stage, p.done, p.total)
        })
      )
      recordChange(ctx.db, actor, { action: 'backup.restorePrepared', entity: 'backup', entityId: id, summary: 'Prepared a restore, swapped in at the next start', after: { file: listed.fileName } }, ctx.now())
      changed(ctx)
      return prepared(staged, false)
    })
  )

  handle('backup.chooseFile', (_req, ctx) =>
    plainly(ctx, async (): Promise<ChosenBackupFile | null> => {
      restoreActor(ctx, 'restore a backup')
      const path = await backupPlatform().chooseBackupFile()
      if (!path) return null
      const inspected = await inspectBackup(path)
      const r = backupEnvironment(ctx.db)
      const token = randomUUID()
      const now = Date.now()
      for (const [t, e] of picked) if (e.until < now) picked.delete(t)
      picked.set(token, { path, until: now + 30 * 60_000 })
      const h = inspected.header
      return {
        token,
        summary: {
          fileName: inspected.fileName,
          createdAt: h.createdAt ?? null,
          appVersion: h.appVersion ?? null,
          keyFingerprint: h.keyFingerprint,
          kind: h.kind,
          clients: h.counts.clients,
          documents: h.documents.stored,
          documentsInFolder: inspected.documentsInFolder,
          clientFiles: h.clientFolders?.stored ?? 0,
          bytes: inspected.bytes,
          ownKey: r.ok && r.env.fingerprint === h.keyFingerprint
        }
      }
    })
  )

  handle('backup.restoreFile', (req, ctx) =>
    plainly(ctx, async (): Promise<RestorePrepared> => {
      const actor = restoreActor(ctx, 'restore a backup')
      if (actor) requireRecentReauth(ctx, 'restore a backup')
      const body = record(req)
      const path = pickedFile(body.token)
      const inspected = await inspectBackup(path)
      const r = backupEnvironment(ctx.db)
      const own = r.ok ? r.env : null
      let key: string
      const typed = typeof body.recoveryKey === 'string' ? body.recoveryKey.trim() : ''
      if (typed) {
        const sheet = keyFromSheet(typed, inspected.header.keyFingerprint)
        if (!sheet.ok) throw new UserFacingError('invalid', sheet.message, sheet.group ? `group${sheet.group}` : 'recoveryKey')
        key = sheet.key
      } else if (own && own.fingerprint === inspected.header.keyFingerprint) key = own.key
      else throw new UserFacingError('invalid', `Type the key from the recovery sheet with the fingerprint ${inspected.header.keyFingerprint}.`, 'recoveryKey')
      let dataDir: string
      let docsDir: string
      if (own) {
        dataDir = own.dataDir
        docsDir = own.docsDir
      } else {
        const p = dataPaths()
        dataDir = p.root
        docsDir = p.documents
      }
      const staged = await exclusive('restore', sinkFor(ctx.emit), (step) =>
        stageRestore(path, key, {
          dataDir,
          docsDir,
          writeKey: !own || key !== own.key,
          actor: actor ?? SETUP_ACTOR,
          now: ctx.now(),
          onProgress: (p: RestoreProgress) => step(p.stage, p.done, p.total)
        })
      )
      recordChange(
        ctx.db,
        actor ?? SETUP_ACTOR,
        { action: 'backup.restorePrepared', entity: 'backup', summary: 'Prepared a restore from a backup file, swapped in at the next start', after: { file: inspected.fileName } },
        ctx.now()
      )
      picked.delete(String(body.token))
      // On a new PC there is nothing to lose: it restarts straight away.
      const restarting = !actor
      if (restarting) restartSoon()
      else changed(ctx)
      return prepared(staged, restarting)
    })
  )

  handle('backup.restoreClientFolders', (req, ctx) =>
    plainly(ctx, async (): Promise<ClientFoldersPutBack> => {
      const actor = requireRole(ctx.actor, 'partner', 'put client folders back')
      requireRecentReauth(ctx, 'put client folders back')
      const body = record(req)
      const env = environment(ctx.db)
      const id = body.token === undefined ? requiredId(body.id, 'id', 'The backup') : null
      const { fileName, header, path } = await inspectBackup(id === null ? pickedFile(body.token) : backupPathFor(ctx.db, id).path)
      if (header.keyFingerprint !== env.fingerprint) {
        throw new UserFacingError('invalid', `This backup was made with another key (fingerprint ${header.keyFingerprint}), so its client folders can’t be put back from this PC.`)
      }
      if (header.clientFolders?.state !== 'included') throw new UserFacingError('invalid', 'This backup doesn’t hold the client folders.')
      const place = await clientFoldersFor(ctx.db)?.()
      if (place?.state !== 'ready') throw new UserFacingError('conflict', 'Choose or connect the client folders’ place first (Settings → Client folders).')
      const result = await exclusive('putBack', sinkFor(ctx.emit), (step) => putClientFoldersBack(path, env.key, place, (done, total) => step('clientFolders', done, total)))
      const { putBack, numbered, alreadyThere, notInFolder, damaged, refused, stopped } = result
      recordChange(
        ctx.db,
        actor,
        {
          action: 'backup.restoreClientFolders',
          entity: 'backup',
          entityId: id ?? undefined,
          summary: 'Put the client folders back from a backup',
          after: { file: fileName, put_back: putBack, numbered, already_there: alreadyThere, not_in_folder: notInFolder, damaged, refused, stopped }
        },
        ctx.now()
      )
      changed(ctx)
      return result
    })
  )

  handle('backup.cancelRestore', (_req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'cancel a restore')
    const r = backupEnvironment(ctx.db)
    const dataDir = r.ok ? r.env.dataDir : dataPaths().root
    const pending = readPendingRestore(dataDir)
    if (pending) {
      cancelStagedRestore(dataDir)
      recordChange(ctx.db, actor, { action: 'backup.restoreCancelled', entity: 'backup', summary: 'Cancelled a restore that was waiting for the next start', before: { file: pending.fileName } }, ctx.now())
    }
    changed(ctx)
    return overviewFor(ctx, actor)
  })

  handle('backup.restartToRestore', (_req, ctx) => {
    restoreActor(ctx, 'restart to restore a backup')
    let root: string
    try {
      root = dataPaths().root
    } catch {
      throw new UserFacingError('unavailable', 'The data folder isn’t set up yet.')
    }
    if (!readPendingRestore(root)) throw new UserFacingError('conflict', 'No restore is waiting, so there is nothing to restart for.')
    restartSoon()
    return { restarting: true as const }
  })

  // ── The recovery sheet ────────────────────────────────────────────────────

  handle('recovery.status', (_req, ctx) => {
    const actor = ctx.requireActor()
    const r = backupEnvironment(ctx.db)
    return recoveryStatus(ctx.db, actor, r.ok ? r.env.fingerprint : null)
  })

  const sheet = (method: 'pdf' | 'print') => (_req: unknown, ctx: HandlerContext) =>
    plainly(ctx, async (): Promise<RecoverySheetSaved> => {
      const actor = requireRole(ctx.actor, 'partner', 'save or print the recovery sheet')
      requireRecentReauth(ctx, 'print the recovery sheet')
      const env = environment(ctx.db)
      const platform = backupPlatform()
      const done = method === 'pdf' ? await saveSheetPdf(ctx.db, actor, env, platform, ctx.now()) : await printSheet(ctx.db, actor, env, platform, ctx.now())
      if (done) ctx.emit('recovery.changed', { at: ctx.now().toISOString() })
      return { done, status: recoveryStatus(ctx.db, actor, env.fingerprint) }
    })
  handle('recovery.savePdf', sheet('pdf'))
  handle('recovery.print', sheet('print'))

  // ── Unlocking (answered by the unlock window before the registry exists) ──

  handle('unlock.status', () => ({ active: false, problem: null, dataFolder: null }))
  handle('unlock.submit', () => {
    throw new UserFacingError('conflict', 'The practice database is open already, so there is nothing to unlock.')
  })
  handle('unlock.quit', () => {
    throw new UserFacingError('conflict', 'The practice database is open already, so there is nothing to unlock.')
  })
}
