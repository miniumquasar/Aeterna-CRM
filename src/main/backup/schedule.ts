/**
 * When the automatic backup is due, and which automatic backups are kept.
 *
 *   schedule   one a day at a set time (this PC's local time), or off. A backup
 *              missed because the PC was off is made at the next start.
 *   keeping    the newest 14 automatic backups. Backups made with Back up now
 *              are kept until a partner deletes them.
 */
import { KEEP_AUTOMATIC_BACKUPS } from '@shared/contracts/backup'
import { parseBackupTime } from '@shared/domain/recovery'

export interface Schedule {
  automatic: boolean
  /** 'HH:MM' */
  time: string
}

/** The latest moment at or before `now` that the daily time names, in local time. */
function lastSlot(time: string, now: Date): Date {
  const t = parseBackupTime(time) ?? { hour: 12, minute: 30 }
  const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate(), t.hour, t.minute, 0, 0)
  if (slot > now) slot.setDate(slot.getDate() - 1)
  return slot
}

/** When the next automatic backup is due (possibly already), or null when they are off. */
export function nextDue(s: Schedule, last: Date | null, now: Date): Date | null {
  if (!s.automatic) return null
  const slot = lastSlot(s.time, now)
  if (!last || last < slot) return last ? slot : now
  const next = new Date(slot)
  next.setDate(next.getDate() + 1)
  return next
}

export function isDue(s: Schedule, last: Date | null, now: Date): boolean {
  const due = nextDue(s, last, now)
  return due !== null && due.getTime() <= now.getTime()
}

/** The automatic backups to remove: all but the newest `keep`. */
export function automaticToRemove(backups: ReadonlyArray<{ id: number; createdAt: Date }>, keep = KEEP_AUTOMATIC_BACKUPS): number[] {
  return [...backups]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)
    .slice(keep)
    .map((b) => b.id)
}
