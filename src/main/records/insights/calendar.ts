/**
 * The calendar: open deadlines and tasks falling due in a range of days,
 * from the same lists Home, Deadlines and Tasks show.
 */
import type { CalendarRange } from '@shared/contracts/insights'
import { daysBetween, isCivilDate, todayInLondon } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../../db/connection'
import { UserFacingError } from '../../ipc/errors'
import { record } from '../../ipc/input'
import { openDeadlines } from '../compliance'
import { openTasks } from '../work'

/** A month view with its leading and trailing days is at most six weeks. */
export const MAX_RANGE_DAYS = 62

export function calendarRange(db: Db, actor: Actor, req: unknown, now: Date): CalendarRange {
  const r = record(req)
  if (!isCivilDate(r.from)) throw new UserFacingError('invalid', 'The first day isn’t a real date.', 'from')
  if (!isCivilDate(r.to)) throw new UserFacingError('invalid', 'The last day isn’t a real date.', 'to')
  const span = daysBetween(r.from, r.to)
  if (span < 0) throw new UserFacingError('invalid', 'The last day must be on or after the first.', 'to')
  if (span > MAX_RANGE_DAYS) throw new UserFacingError('invalid', `Show at most ${MAX_RANGE_DAYS} days at a time.`, 'to')
  const from = r.from
  const to = r.to
  const inRange = (date: string | null): boolean => date !== null && date >= from && date <= to
  return {
    from,
    to,
    today: todayInLondon(now),
    deadlines: openDeadlines(db, actor, { includeOverdue: true, now }).filter((d) => inRange(d.dueDate)),
    tasks: openTasks(db, actor, { now }).filter((t) => inRange(t.dueDate))
  }
}
