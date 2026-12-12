/**
 * System handlers: the health check, facts about this copy, the database
 * status banner (locked, not saving, start-up notices, backups that need a
 * look), the crash reports kept on this PC (and the page's own errors, saved
 * as crash reports), and opening the data folder; where the data folder is
 * (`data.location`), and during setup making or opening the practice in a
 * shared network folder (`data.chooseNetworkFolder`, behind `networkFolders`;
 * the rules are in ../app/network-folder.ts).
 * Owned by the backup domain. A background job looks at the database's health
 * every minute and tells the banner when it changes.
 *
 * A Mac's three (block 9I, P9.73n): Secure Keyboard Entry while a marked field
 * has the cursor (`system.secureEntry`, public, and off again when the window
 * loses focus), the unsaved-changes dot in the close button
 * (`system.documentEdited`; main takes it away itself when the session ends
 * or the page goes, P9.73ab), and Remove AETERNA from this Mac
 * (`system.removeThisMac`, ../app/remove-data.ts). Off a Mac the first two
 * answer without calling Electron and the third refuses before anything is
 * looked at. The Mac's side is a seam (setSystemMacSeam), so tests stand in
 * for Electron, the file system, closing the database and quitting.
 */
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { RENDERER_ERRORS_A_MINUTE, RENDERER_ERROR_KINDS, RENDERER_ERROR_MAX_BYTES, type DatabaseHealth, type DatabaseStatus, type RendererErrorReport, type StatusNotice } from '@shared/contracts/system'
import { roleAtLeast } from '@shared/domain/roles'
import { PRODUCT_NAME } from '@shared/product'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import { readLease, thisComputer } from '../app/lease'
import { chooseNetworkFolder } from '../app/network-folder'
import { startupNotices } from '../app/notices'
import { dataPaths, type DataPaths } from '../app/paths'
import { nodeRemovalFs, removalPlan, removeThisMac, type RemovalFs, type RemovalInput } from '../app/remove-data'
import { runtimeInfo } from '../app/runtime'
import { requireRecentReauth } from '../auth/reauth'
import { firmName, hasUsers } from '../auth/service'
import { backupEnvironment } from '../backup/environment'
import { backupPlatform } from '../backup/platform'
import { backupProblem, readBackupSettings } from '../backup/service'
import { closeDb, type Db } from '../db/connection'
import { intervalJob, registerJob } from '../jobs'
import { licenceHolder } from '../licence/gate'
import { crashReportsFolder, listCrashReports, writeCrashReport } from '../system/crash-reports'
import { databaseHealth } from '../system/health'
import { onSessionEnd } from './context'
import { UserFacingError, invalid } from './errors'
import { record } from './input'
import { handle } from './registry'

function dataFolder(): string | null {
  try {
    return dataPaths().root
  } catch {
    return null
  }
}

/** Start-up's notices, each with an id that stays the same for this run (so a dismissed one stays dismissed). */
export function statusNotices(): StatusNotice[] {
  return startupNotices().map((n) => ({
    id: createHash('sha256').update(`${n.at}\n${n.message}`).digest('hex').slice(0, 16),
    level: n.level,
    message: n.message,
    at: n.at
  }))
}

export function databaseStatus(db: Db, manager: boolean, now: Date): DatabaseStatus {
  const health = databaseHealth(db, dataFolder())
  let backup: DatabaseStatus['backup'] = null
  if (manager) {
    const r = backupEnvironment(db)
    const problem = r.ok ? backupProblem(db, r.env, now) : null
    backup = problem ? { problem } : null
  }
  return { health: health.health, healthMessage: health.message, freeBytes: health.freeBytes, notices: statusNotices(), backup, checkedAt: now.toISOString() }
}

const RENDERER_ERROR_FIELDS: readonly string[] = ['kind', 'message', 'stack', 'route']

/** The longest start of `text` that fits in `bytes` of UTF-8, never ending inside a character. */
function cutToBytes(text: string, bytes: number): string {
  let out = text.length > bytes ? text.slice(0, bytes) : text
  while (Buffer.byteLength(out, 'utf8') > bytes) out = out.slice(0, -1)
  const last = out.charCodeAt(out.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? out.slice(0, -1) : out
}

/**
 * Checks what the page sent and lays it out as a crash report's text, at most
 * RENDERER_ERROR_MAX_BYTES long. Only kind, message, stack and route are
 * taken; a request carrying any other field is refused, so client data can't
 * ride along.
 */
export function rendererErrorText(req: unknown): string {
  const body = record(req)
  const extra = Object.keys(body).filter((k) => !RENDERER_ERROR_FIELDS.includes(k))
  if (extra.length) throw invalid('An error report takes only its kind, message, stack and route.', extra[0])
  const kind = RENDERER_ERROR_KINDS.find((k) => k === body.kind)
  if (!kind) throw invalid('The error report doesn’t say where the error was caught.', 'kind')
  if (typeof body.message !== 'string') throw invalid('The error report has no message.', 'message')
  for (const field of ['stack', 'route'] as const) {
    if (body[field] !== undefined && typeof body[field] !== 'string') throw invalid(`The error report’s ${field} must be text.`, field)
  }
  const { message, stack, route } = body as unknown as RendererErrorReport
  const lines = [`Page ${kind}: ${message.split('\n')[0].trim().slice(0, 250) || 'no message'}`]
  // The path only: a search typed into a screen sits after the ? or the #.
  const path = route?.split(/[?#]/)[0].trim().slice(0, 200)
  if (path) lines.push(`Screen: ${path}`)
  if (message.trim()) lines.push(message.trim())
  if (stack?.trim()) lines.push(stack.trim())
  return cutToBytes(lines.join('\n'), RENDERER_ERROR_MAX_BYTES)
}

/** When the reports saved in the last minute were saved. */
let rendererErrorTimes: number[] = []

/** Forgets the reports counted so far (for tests). */
export function resetRendererErrorLimit(): void {
  rendererErrorTimes = []
}

/**
 * Saves the page's error as a 'page' crash report. A page stuck in a loop of
 * errors can't fill the folder: after RENDERER_ERRORS_A_MINUTE in a minute the
 * rest are dropped. Refuses a malformed report before counting it.
 */
export function reportRendererError(req: unknown, now: Date, into: string | null = crashReportsFolder()): { saved: boolean } {
  const text = rendererErrorText(req)
  const at = now.getTime()
  rendererErrorTimes = rendererErrorTimes.filter((t) => at - t < 60_000 && t <= at)
  if (rendererErrorTimes.length >= RENDERER_ERRORS_A_MINUTE) return { saved: false }
  rendererErrorTimes.push(at)
  return { saved: writeCrashReport('page', text, now, into) !== null }
}

// ── A Mac's own (block 9I, P9.73n) ─────────────────────────────────────────

/** What a Mac-only channel says anywhere else. */
export const ONLY_ON_A_MAC = 'That works only in AETERNA CRM on a Mac.'

/** A backup this recent is asked for before the data is removed. */
export const REMOVAL_BACKUP_MS = 60 * 60_000

/** The Mac's side of the three channels: Electron, the file system, the database and quitting. */
export interface SystemMacSeam {
  platform: NodeJS.Platform
  /** app.setSecureKeyboardEntryEnabled(on); while on, the calling window's blur turns it off. */
  setSecureEntry(senderId: number, on: boolean): Promise<void>
  /** The calling window's setDocumentEdited(edited). */
  setDocumentEdited(senderId: number, edited: boolean): Promise<void>
  /** Runs `run` whenever the window's page goes (it crashed, or loaded again); asked more than once, it listens once. */
  whenPageGoes(senderId: number, run: () => void): Promise<void>
  /** The person's home folder and Electron's userData. */
  where(): Promise<{ home: string; userData: string }>
  fs: RemovalFs
  closeDatabase(): void
  quit(): void
  /** Runs the removal soon after the answer, so the window gets it first. */
  later(run: () => void): void
}

const electronMac: Omit<SystemMacSeam, 'platform'> = {
  async setSecureEntry(senderId, on) {
    const { app, BrowserWindow, webContents } = await import('electron')
    app.setSecureKeyboardEntryEnabled(on)
    const wc = webContents.fromId(senderId)
    const win = wc ? BrowserWindow.fromWebContents(wc) : null
    if (on && win) {
      win.removeListener('blur', secureEntryOff)
      win.once('blur', secureEntryOff)
    }
  },
  async setDocumentEdited(senderId, edited) {
    const { BrowserWindow, webContents } = await import('electron')
    const wc = webContents.fromId(senderId)
    const win = wc ? BrowserWindow.fromWebContents(wc) : null
    win?.setDocumentEdited(edited)
  },
  async whenPageGoes(senderId, run) {
    const { webContents } = await import('electron')
    const wc = webContents.fromId(senderId)
    if (!wc || pagesWatched.has(wc)) return
    pagesWatched.add(wc)
    // A crash, or a full load of the page (a reload); moving between screens is in-page and isn't one.
    wc.on('render-process-gone', run)
    wc.on('did-navigate', run)
  },
  async where() {
    const { app } = await import('electron')
    return { home: homedir(), userData: app.getPath('userData') }
  },
  fs: nodeRemovalFs,
  closeDatabase: () => closeDb(),
  quit: () => void import('electron').then(({ app }) => app.quit()),
  later: (run) => void setTimeout(run, 1200)
}

/** The windows whose page Electron's side already listens to (whenPageGoes). */
const pagesWatched = new WeakSet<object>()

/**
 * The windows showing the unsaved dot, each with the session that asked for it (P9.73ab). The page takes the dot
 * away when its screen goes, but a page that has just been signed out can't (the channel needs a session) and a page
 * that crashed or reloaded never runs its cleanup, so main takes it away itself when that session ends or the page
 * goes. Filled only on a Mac.
 */
const editedWindows = new Map<number, string | null>()

/** Takes the dot away from a window that has it; nothing for one that hasn't. */
function clearEdited(senderId: number): void {
  if (!editedWindows.delete(senderId)) return
  const m = mac()
  if (m.platform !== 'darwin') return
  m.setDocumentEdited(senderId, false).catch(() => undefined)
}

// Whatever ended the session (a sign-out, the idle sign-out, access turned off, a closed window).
onSessionEnd('system.documentEdited', (_db, ended) => {
  for (const [senderId, sessionId] of editedWindows) if (sessionId === ended.sessionId) clearEdited(senderId)
})

/** The window lost focus: secure typing goes off, whichever field had the cursor. */
function secureEntryOff(): void {
  void import('electron').then(({ app }) => app.setSecureKeyboardEntryEnabled(false))
}

let macSeam: Partial<SystemMacSeam> | null = null

/** Stands in for the Mac's side (tests); null puts Electron and this computer's platform back. */
export function setSystemMacSeam(next: Partial<SystemMacSeam> | null): void {
  macSeam = next
}

function mac(): SystemMacSeam {
  return { platform: process.platform, ...electronMac, ...macSeam }
}

/** True or false, refusing anything else. */
function flag(req: unknown, field: string): boolean {
  const value = record(req)[field]
  if (typeof value !== 'boolean') throw invalid(`Say ${field} as true or false.`, field)
  return value
}

/** Every backup folder the practice uses: the data folder's own, the one chosen, and any a recorded backup is in. */
function backupFolders(db: Db, paths: DataPaths): string[] {
  const chosen = readBackupSettings(db).folder
  const recorded = (db.prepare('SELECT DISTINCT folder FROM backups').all() as Array<{ folder: string }>).map((r) => r.folder)
  return [...new Set([paths.backups, ...(chosen ? [chosen] : []), ...recorded])]
}

let lastHealth: DatabaseHealth = 'ok'

export function registerSystemHandlers(): void {
  registerJob(
    intervalJob('system.health', { firstRunAfterMs: 30_000, everyMs: 60_000 }, (ctx) => {
      const now = databaseHealth(ctx.db, dataFolder()).health
      if (now !== lastHealth) {
        lastHealth = now
        ctx.emit('system.statusChanged', { at: ctx.now().toISOString() })
      }
    })
  )

  handle('system.ping', (_req, ctx) => ({ pong: true, at: ctx.now().toISOString() }))

  handle('system.info', () => {
    const r = runtimeInfo()
    return {
      productName: PRODUCT_NAME,
      version: r.version,
      electron: r.electron,
      chrome: r.chrome,
      node: r.node,
      platform: r.platform,
      arch: r.arch,
      packaged: r.packaged,
      dataFolder: r.dataFolder,
      licenceHolder: licenceHolder()
    }
  })

  handle('system.databaseStatus', (_req, ctx) => {
    const actor = ctx.requireActor()
    return databaseStatus(ctx.db, roleAtLeast(actor.role, 'manager'), ctx.now())
  })

  handle('system.openDataFolder', async (_req, ctx) => {
    requireRole(ctx.actor, 'manager', 'open the data folder')
    const folder = dataFolder()
    if (!folder) throw new UserFacingError('unavailable', 'The data folder isn’t set up yet.')
    const problem = await backupPlatform().openPath(folder)
    if (problem) throw new UserFacingError('unavailable', `The data folder couldn’t be opened: ${problem}`)
    return { opened: true as const }
  })

  handle('data.location', () => {
    let paths: DataPaths
    try {
      paths = dataPaths()
    } catch {
      throw new UserFacingError('unavailable', 'The data folder isn’t set up yet.')
    }
    return { root: paths.root, kind: paths.kind }
  })

  handle('data.chooseNetworkFolder', (req, ctx) =>
    chooseNetworkFolder(req, {
      networkFolders: SEVERAL_PCS.networkFolders,
      // Setup is needed while nobody can sign in and no firm has been saved (07 §41).
      setupNeeded: () => !hasUsers(ctx.db) && !firmName(ctx.db),
      chooseFolder: (title) => backupPlatform().chooseFolder(title),
      appData: async () => (await import('electron')).app.getPath('appData'),
      env: process.env,
      packaged: runtimeInfo().packaged,
      self: thisComputer(),
      now: () => ctx.now(),
      // As backup.restartToRestore restarts: soon after the answer, so the window gets it first.
      restart: () => void setTimeout(() => backupPlatform().relaunch(), 1200),
      log: (message) => ctx.log.info(message),
      warn: (message) => ctx.log.warn(message)
    })
  )

  handle('system.crashReports', (_req, ctx) => {
    requireRole(ctx.actor, 'manager', 'see the crash reports')
    return listCrashReports()
  })

  handle('system.secureEntry', async (req, ctx) => {
    const on = flag(req, 'on')
    const m = mac()
    if (m.platform !== 'darwin') return { on: false }
    await m.setSecureEntry(ctx.senderId, on)
    return { on }
  })

  handle('system.documentEdited', async (req, ctx) => {
    ctx.requireActor()
    const edited = flag(req, 'edited')
    const m = mac()
    if (m.platform !== 'darwin') return { edited: false }
    await m.setDocumentEdited(ctx.senderId, edited)
    if (!edited) editedWindows.delete(ctx.senderId)
    else {
      const sender = ctx.senderId
      const first = !editedWindows.has(sender)
      editedWindows.set(sender, ctx.session.id)
      if (first) await m.whenPageGoes(sender, () => clearEdited(sender))
    }
    return { edited }
  })

  handle('system.removeThisMac', async (_req, ctx) => {
    const m = mac()
    if (m.platform !== 'darwin') throw new UserFacingError('unavailable', ONLY_ON_A_MAC)
    const actor = requireRole(ctx.actor, 'partner', 'remove AETERNA from this Mac')
    requireRecentReauth(ctx, 'remove AETERNA from this Mac')
    const now = ctx.now()
    const last = (ctx.db.prepare('SELECT max(created_at) AS at FROM backups').get() as { at: string | null }).at
    if (!last || now.getTime() - Date.parse(last) > REMOVAL_BACKUP_MS) {
      throw new UserFacingError('conflict', 'Make a backup first (Settings → Backups → Back up now), and keep it somewhere safe: nothing is removed without one from the last hour.')
    }
    const paths = dataPaths()
    const where = await m.where()
    const input: RemovalInput = {
      platform: m.platform,
      home: where.home,
      dataRoot: paths.root,
      dataKind: paths.kind,
      logs: paths.logs,
      userData: where.userData,
      backups: backupFolders(ctx.db, paths),
      lease: readLease(paths.root, thisComputer(), now).state
    }
    const plan = removalPlan(input, m.fs)
    if (plan.state !== 'ready') throw new UserFacingError(plan.state === 'unavailable' ? 'unavailable' : 'conflict', plan.reason)
    recordChange(ctx.db, actor, { action: 'system.removeThisMac', entity: 'app', summary: 'Started removing AETERNA from this Mac', after: { items: plan.items.length, kept: plan.kept.length } }, now)
    const log = ctx.log
    m.later(() => {
      removeThisMac(input, { fs: m.fs, closeDatabase: m.closeDatabase, quit: m.quit }).then(
        (r) => {
          if ('failed' in r && r.failed.length) log.warn(`Removing AETERNA from this Mac left ${r.failed.length} item(s): ${r.failed.map((f) => f.path).join(', ')}`)
        },
        (err: unknown) => log.error('Removing AETERNA from this Mac failed', err)
      )
    })
    return { removing: plan.items.map((x) => x.path), kept: plan.kept, leftForYou: plan.leftForYou }
  })

  handle('system.reportRendererError', (req, ctx) => {
    const result = reportRendererError(req, ctx.now())
    if (result.saved) ctx.log.error('The window’s page reported an error; it is saved as a crash report.')
    return result
  })
}
