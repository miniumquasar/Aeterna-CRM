/**
 * The database's health, for the status banner: whether changes can be
 * saved right now. Three cheap looks, each answered in milliseconds:
 *
 *   locked      another program holds a write lock on the database (a copy
 *               of the data folder being synced, a second copy of the app on
 *               another PC pointing at the same folder): taking the write lock
 *               is tried without waiting, then let go at once
 *   not_saving  a file can't be created in the data folder, or its drive has
 *               almost no space left
 *   low_space   the drive has less than 500 MB free
 */
import { rmSync, statfsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseHealth } from '@shared/contracts/system'
import { BUSY_TIMEOUT_MS, isBusyError, type Db } from '../db/connection'

const MB = 1024 * 1024
export const FULL_BELOW = 50 * MB
export const LOW_BELOW = 500 * MB

export interface HealthCheck {
  health: DatabaseHealth
  message: string | null
  freeBytes: number | null
}

function freeSpace(dir: string): number | null {
  try {
    const s = statfsSync(dir)
    return Number(s.bavail) * Number(s.bsize)
  } catch {
    return null
  }
}

function canWrite(dir: string): boolean {
  const probe = join(dir, `.aeterna-health-${process.pid}`)
  try {
    writeFileSync(probe, 'ok')
    rmSync(probe, { force: true })
    return true
  } catch {
    return false
  }
}

/** True when another connection or program holds the write lock just now. */
function writeLocked(db: Db): boolean {
  if (db.inTransaction || db.readonly) return false
  try {
    db.pragma('busy_timeout = 0')
    db.exec('BEGIN IMMEDIATE')
    db.exec('ROLLBACK')
    return false
  } catch (err) {
    if (db.inTransaction) db.exec('ROLLBACK')
    return isBusyError(err)
  } finally {
    db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`)
  }
}

const gb = (bytes: number): string => (bytes >= 1024 * MB ? `${(bytes / (1024 * MB)).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / MB))} MB`)

export function databaseHealth(db: Db, dataDir: string | null): HealthCheck {
  const freeBytes = dataDir ? freeSpace(dataDir) : null
  if (writeLocked(db)) {
    return {
      health: 'locked',
      message: 'Another program is holding the practice database, so changes can’t be saved just now. Close any program that is copying or syncing the data folder; AETERNA CRM carries on when it lets go.',
      freeBytes
    }
  }
  if (dataDir && !canWrite(dataDir)) {
    return { health: 'not_saving', message: 'AETERNA CRM can’t save files in its data folder just now, so changes may not be kept. Check the drive is connected and not read-only.', freeBytes }
  }
  if (freeBytes !== null && freeBytes < FULL_BELOW) {
    return { health: 'not_saving', message: `The drive holding AETERNA CRM’s data is full (${gb(freeBytes)} free), so changes may not be saved. Free some space now.`, freeBytes }
  }
  if (freeBytes !== null && freeBytes < LOW_BELOW) {
    return { health: 'low_space', message: `The drive holding AETERNA CRM’s data has only ${gb(freeBytes)} free. Free some space soon, so changes and backups can still be saved.`, freeBytes }
  }
  return { health: 'ok', message: null, freeBytes }
}
