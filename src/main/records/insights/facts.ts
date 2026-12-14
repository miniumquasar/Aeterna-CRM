/**
 * The practice's own state as Home and Activity show it — the licence, the
 * backups, this PC's database health and start-up notices — read from the
 * domains that own them. Each read is guarded: a moment when one can't be
 * read never stops Home drawing. Tests pass their own facts instead.
 */
import type { LicenceStatus } from '@shared/contracts/licence'
import type { DatabaseHealth, StatusNotice } from '@shared/contracts/system'
import type { Actor } from '@shared/domain/roles'
import { dataPaths } from '../../app/paths'
import { backupEnvironment } from '../../backup/environment'
import { backupOverview, backupProblem, readBackupSettings } from '../../backup/service'
import type { Db } from '../../db/connection'
import { statusNotices } from '../../ipc/system'
import { licenceService } from '../../licence/runtime'
import { databaseHealth } from '../../system/health'
import type { BackupFacts, HealthDeps } from './activity'

export function readLicence(now: Date): LicenceStatus | null {
  try {
    return licenceService()?.status(now) ?? null
  } catch {
    return null
  }
}

export function readBackup(db: Db, actor: Actor, now: Date): BackupFacts | null {
  try {
    const r = backupEnvironment(db)
    if (!r.ok) return { available: false, unavailableReason: r.reason, lastBackup: null, nextDue: null, lastError: null, automatic: readBackupSettings(db).automatic, problem: null }
    const o = backupOverview(db, actor, r.env, now)
    return { available: o.available, unavailableReason: o.unavailableReason, lastBackup: o.lastBackup, nextDue: o.nextDue, lastError: o.lastError, automatic: o.settings.automatic, problem: backupProblem(db, r.env, now) }
  } catch {
    return null
  }
}

export function readHealth(db: Db): { health: DatabaseHealth; message: string | null; freeBytes: number | null } {
  let folder: string | null = null
  try {
    folder = dataPaths().root
  } catch {
    folder = null
  }
  try {
    const h = databaseHealth(db, folder)
    return { health: h.health, message: h.message, freeBytes: h.freeBytes }
  } catch {
    return { health: 'ok', message: null, freeBytes: null }
  }
}

export function readNotices(): StatusNotice[] {
  try {
    return statusNotices()
  } catch {
    return []
  }
}

export const liveFacts: HealthDeps = { database: readHealth, licence: readLicence, backup: readBackup, notices: readNotices }
