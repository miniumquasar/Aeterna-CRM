/**
 * System handlers: the health check, facts about this copy, the database
 * status banner (locked, not saving, start-up notices, backups that need a
 * look), the crash reports kept on this PC, and opening the data folder.
 * Owned by the backup domain. A background job looks at the database's health
 * every minute and tells the banner when it changes.
 */
import { createHash } from 'node:crypto'
import type { DatabaseHealth, DatabaseStatus, StatusNotice } from '@shared/contracts/system'
import { roleAtLeast } from '@shared/domain/roles'
import { PRODUCT_NAME } from '@shared/product'
import { requireRole } from '../access/policy'
import { startupNotices } from '../app/notices'
import { dataPaths } from '../app/paths'
import { runtimeInfo } from '../app/runtime'
import { backupEnvironment } from '../backup/environment'
import { backupPlatform } from '../backup/platform'
import { backupProblem } from '../backup/service'
import type { Db } from '../db/connection'
import { intervalJob, registerJob } from '../jobs'
import { licenceHolder } from '../licence/gate'
import { listCrashReports } from '../system/crash-reports'
import { databaseHealth } from '../system/health'
import { UserFacingError } from './errors'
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

  handle('system.crashReports', (_req, ctx) => {
    requireRole(ctx.actor, 'manager', 'see the crash reports')
    return listCrashReports()
  })
}
