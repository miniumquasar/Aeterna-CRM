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
 */
import { createHash } from 'node:crypto'
import { RENDERER_ERRORS_A_MINUTE, RENDERER_ERROR_KINDS, RENDERER_ERROR_MAX_BYTES, type DatabaseHealth, type DatabaseStatus, type RendererErrorReport, type StatusNotice } from '@shared/contracts/system'
import { roleAtLeast } from '@shared/domain/roles'
import { PRODUCT_NAME } from '@shared/product'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { requireRole } from '../access/policy'
import { thisComputer } from '../app/lease'
import { chooseNetworkFolder } from '../app/network-folder'
import { startupNotices } from '../app/notices'
import { dataPaths, type DataPaths } from '../app/paths'
import { runtimeInfo } from '../app/runtime'
import { firmName, hasUsers } from '../auth/service'
import { backupEnvironment } from '../backup/environment'
import { backupPlatform } from '../backup/platform'
import { backupProblem } from '../backup/service'
import type { Db } from '../db/connection'
import { intervalJob, registerJob } from '../jobs'
import { licenceHolder } from '../licence/gate'
import { crashReportsFolder, listCrashReports, writeCrashReport } from '../system/crash-reports'
import { databaseHealth } from '../system/health'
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

  handle('system.reportRendererError', (req, ctx) => {
    const result = reportRendererError(req, ctx.now())
    if (result.saved) ctx.log.error('The window’s page reported an error; it is saved as a crash report.')
    return result
  })
}
