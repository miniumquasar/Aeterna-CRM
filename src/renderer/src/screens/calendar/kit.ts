/**
 * The calendar's arithmetic: the weeks of a month (Monday first, as the UK
 * reads a calendar), the week around a day, labels, and what a day holds.
 */
import type { CalendarRange } from '@shared/contracts/insights'
import type { DeadlineRow } from '@shared/contracts/compliance'
import type { TaskRow } from '@shared/contracts/work'
import { MONTHS_LONG, addDays, civilDate, dayOfWeek, daysInMonth, parseCivilDate, type CivilDate } from '@shared/domain/dates'

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

export type View = 'month' | 'week'

/** 'YYYY-MM' of a date. */
export const monthOf = (date: CivilDate): string => date.slice(0, 7)

export function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
}

/** 'October 2026'. */
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${MONTHS_LONG[m - 1]} ${y}`
}

/** 'Tuesday 27 October 2026'. */
export function longDay(date: CivilDate): string {
  const p = parseCivilDate(date)
  if (!p) return date
  return `${WEEKDAYS_LONG[dayOfWeek(date)]} ${p.day} ${MONTHS_LONG[p.month - 1]} ${p.year}`
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number)
  const index = y * 12 + (m - 1) + by
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

export function firstOfMonth(month: string): CivilDate {
  const [y, m] = month.split('-').map(Number)
  return civilDate(y, m, 1)
}

export function lastOfMonth(month: string): CivilDate {
  const [y, m] = month.split('-').map(Number)
  return civilDate(y, m, daysInMonth(y, m))
}

/** The Monday on or before a date. */
export function startOfWeek(date: CivilDate): CivilDate {
  return addDays(date, -((dayOfWeek(date) + 6) % 7))
}

/** The weeks of a month, Monday first: each a row of seven dates, null outside the month. */
export function monthWeeks(month: string): Array<Array<CivilDate | null>> {
  const [y, m] = month.split('-').map(Number)
  const first = civilDate(y, m, 1)
  const lead = (dayOfWeek(first) + 6) % 7
  const cells: Array<CivilDate | null> = [...Array.from({ length: lead }, () => null), ...Array.from({ length: daysInMonth(y, m) }, (_, i) => civilDate(y, m, i + 1))]
  while (cells.length % 7) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7))
}

/** The seven days of the week a date is in. */
export function weekDays(date: CivilDate): CivilDate[] {
  const start = startOfWeek(date)
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

/** The range a view needs: the month's weeks (leading and trailing days included), or the week. */
export function rangeFor(view: View, focus: CivilDate): { from: CivilDate; to: CivilDate } {
  if (view === 'week') {
    const days = weekDays(focus)
    return { from: days[0], to: days[6] }
  }
  const month = monthOf(focus)
  return { from: startOfWeek(firstOfMonth(month)), to: addDays(startOfWeek(lastOfMonth(month)), 6) }
}

export interface DayItems {
  deadlines: DeadlineRow[]
  tasks: TaskRow[]
}

/** What falls due on each day of the range. */
export function byDay(data: Pick<CalendarRange, 'deadlines' | 'tasks'> | undefined): Map<CivilDate, DayItems> {
  const map = new Map<CivilDate, DayItems>()
  const at = (d: CivilDate): DayItems => {
    let e = map.get(d)
    if (!e) {
      e = { deadlines: [], tasks: [] }
      map.set(d, e)
    }
    return e
  }
  for (const d of data?.deadlines ?? []) at(d.dueDate).deadlines.push(d)
  for (const t of data?.tasks ?? []) if (t.dueDate) at(t.dueDate).tasks.push(t)
  return map
}

/** 'Tuesday 27 October 2026: 3 deadlines and 1 task, 1 overdue' — a day cell's name. */
export function dayLabel(date: CivilDate, items: DayItems | undefined): string {
  const n = (items?.deadlines.length ?? 0) + (items?.tasks.length ?? 0)
  if (!n) return longDay(date)
  const parts = [items?.deadlines.length ? `${items.deadlines.length} deadline${items.deadlines.length === 1 ? '' : 's'}` : '', items?.tasks.length ? `${items.tasks.length} task${items.tasks.length === 1 ? '' : 's'}` : ''].filter(Boolean)
  const late = (items?.deadlines.filter((d) => d.daysLeft < 0).length ?? 0) + (items?.tasks.filter((t) => (t.daysLeft ?? 0) < 0).length ?? 0)
  return `${longDay(date)}: ${parts.join(' and ')}${late ? `, ${late} overdue` : ''}`
}
