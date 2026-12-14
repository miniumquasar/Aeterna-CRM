/**
 * Calendar: state and actions for CalendarScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the insights domain.
 *
 * The channel:
 *  - `calendar.range`: the open deadlines and tasks due in the days the view
 *    draws (the month's weeks, leading and trailing days included, or the
 *    week), the last range kept as a placeholder while the next is read, so
 *    the days are drawn loading, not empty, until it is (GAP-AF-11).
 *
 * Also here: a link that opens a month or a day ({ month, day, view }, read
 * once and then taken off the route); the view, the day with focus and the
 * day chosen, kept in calendarState.ts while the person moves around the
 * app; moving between days by keyboard (the arrows, Home and End, Page Up
 * and Page Down) and with Previous, Today and Next; the title, the summary
 * line and the grid's caption; what each day cell shows; the chosen day's
 * list; and which record's dialog is open.
 *
 *   const s = useCalendarScreen(params)
 *   <CalendarScreenView {...s} />
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { DeadlineRow } from '@shared/contracts/compliance'
import type { TaskRow } from '@shared/contracts/work'
import { addDays, addMonths, dayOfWeek, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import type { DeadlineDialogMode } from '@renderer/screens/compliance/useDeadlineDialog'
import { stateFromParams, useCalendarState } from './calendarState'
import { byDay, dayLabel, longDay, monthName, monthOf, monthWeeks, rangeFor, weekDays, type DayItems, type View } from './kit'

/** How many lines a day cell has room for: three in the month view, eight in the week view. */
const PER_CELL: Record<View, number> = { month: 3, week: 8 }

/** The keys that move between days, by how many days (Home and End are worked out from the day's weekday). */
const DAY_STEPS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

/** One line in a day cell: a deadline (the client and its kind) or a task (its title). */
export interface CalendarCellLine {
  key: string
  text: string
  /** It is overdue. */
  late: boolean
  kind: 'deadline' | 'task'
}

/** A day of the grid, as its cell draws it. */
export interface CalendarDay {
  date: CivilDate
  /** The day of the month, in the cell's corner. */
  number: number
  /** The cell's name: the day, and what falls due on it once the range is read. */
  label: string
  /** The lines the cell has room for. */
  lines: CalendarCellLine[]
  /** How many more fall due than the cell has room for. */
  more: number
  /** Something due on this day is overdue. */
  late: boolean
  /** Something falls due on this day. */
  busy: boolean
  today: boolean
  chosen: boolean
  /** The day Tab reaches in the grid (the one with focus). */
  focused: boolean
}

/** The day chosen, listed below the grid. */
export interface ChosenDay {
  date: CivilDate
  /** 'Tuesday 27 October 2026'. */
  title: string
  /** What falls due on it, once the range is read (empty when nothing does). */
  deadlines: DeadlineRow[]
  tasks: TaskRow[]
}

/** The record whose dialog is open: a deadline (its details or Mark filed) or a task. */
export type OpenCalendarItem = { kind: 'deadline'; row: DeadlineRow; mode: DeadlineDialogMode } | { kind: 'task'; row: TaskRow }

export interface CalendarScreenState {
  view: View
  /** Month or Week; the week view chooses the day with focus. */
  changeView: (view: View) => void
  /** 'October 2026', or 'Week of Monday 26 October 2026'. */
  title: string
  /** The line under the title: reading, nothing due, or the counts with how many are overdue. */
  summary: string
  /** The grid's caption, which names it. */
  caption: string
  /** The range is still being read (the first read, or another month's or week's): the days are drawn loading. */
  reading: boolean
  /** The range couldn't be read and nothing is shown yet. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The grid's rows, a week each, Monday first; null outside the month. */
  weeks: Array<Array<CalendarDay | null>>
  /** The names of Previous and Next ('Previous month', 'Next week'). */
  previousLabel: string
  nextLabel: string
  /** A month (or a week) back or on, keeping the day of the month where it can. */
  previous: () => void
  next: () => void
  /** Today: chosen and given focus. */
  goToday: () => void
  /** A day cell's element, so moving by keyboard can give it focus. */
  cellRef: (date: CivilDate) => (el: HTMLButtonElement | null) => void
  /** A day clicked (or Enter or Space on it): given focus and chosen. */
  chooseDay: (date: CivilDate) => void
  /** A key pressed on a day cell: the arrows, Home and End, Page Up and Page Down. */
  keyDown: (e: KeyboardEvent<HTMLButtonElement>, date: CivilDate) => void
  /** The day chosen, or null when none is. */
  chosen: ChosenDay | null
  /** The record whose dialog is open, or null. */
  open: OpenCalendarItem | null
  openDeadline: (row: DeadlineRow, mode: DeadlineDialogMode) => void
  openTask: (row: TaskRow) => void
  close: () => void
}

const isLate = {
  deadline: (d: DeadlineRow): boolean => d.daysLeft < 0,
  task: (t: TaskRow): boolean => (t.daysLeft ?? 0) < 0
}

/** The lines a day cell shows, deadlines first. */
function cellLines(day: DayItems | undefined): CalendarCellLine[] {
  return [
    ...(day?.deadlines ?? []).map((d) => ({ key: `d${d.id}`, text: `${d.client.name}: ${d.kindLabel}`, late: isLate.deadline(d), kind: 'deadline' as const })),
    ...(day?.tasks ?? []).map((t) => ({ key: `t${t.id}`, text: t.title, late: isLate.task(t), kind: 'task' as const }))
  ]
}

export function useCalendarScreen(params: RouteParams): CalendarScreenState {
  const today = todayInLondon()
  const { view, focused, chosen, set } = useCalendarState()
  const [open, setOpen] = useState<OpenCalendarItem | null>(null)
  const cells = useRef(new Map<CivilDate, HTMLButtonElement>())

  // A link's month or day is read once; the address then stays plain.
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const next = stateFromParams(JSON.parse(paramsKey) as Record<string, string | number>)
    if (!next) return
    useCalendarState.getState().set(next)
    navigate('calendar', {}, { replace: true })
  }, [paramsKey])

  const month = monthOf(focused)
  const range = rangeFor(view, focused)
  const data = useApiQuery('calendar.range', range, { placeholderData: keepPreviousData, staleTime: 30_000 })
  const items = useMemo(() => byDay(data.data), [data.data])
  // Until this range has been read (the first read, or another month's or week's while the last one's stays as a placeholder), the days are drawn loading, not empty.
  const reading = !data.data || data.isPlaceholderData
  const dates = useMemo(() => (view === 'month' ? monthWeeks(month) : [weekDays(focused)]), [view, month, focused])

  const inView = (d: CivilDate): boolean => (view === 'month' ? monthOf(d) === month : d >= range.from && d <= range.to)
  const shown = [...items.entries()].filter(([d]) => inView(d))
  const deadlineCount = shown.reduce((n, [, i]) => n + i.deadlines.length, 0)
  const taskCount = shown.reduce((n, [, i]) => n + i.tasks.length, 0)
  const lateCount = shown.reduce((n, [, i]) => n + i.deadlines.filter(isLate.deadline).length + i.tasks.filter(isLate.task).length, 0)

  const moveFocus = (date: CivilDate): void => {
    set({ focused: date })
    // A day already drawn takes focus at once, so keys pressed in quick succession each start from the right day; another month's days exist once it has drawn.
    const cell = cells.current.get(date)
    if (cell) cell.focus()
    else requestAnimationFrame(() => cells.current.get(date)?.focus())
  }
  const step = (by: number): void => moveFocus(view === 'week' ? addDays(focused, 7 * by) : addMonths(focused, by))
  const keyDown = (e: KeyboardEvent<HTMLButtonElement>, date: CivilDate): void => {
    const weekday = (dayOfWeek(date) + 6) % 7
    const steps: Record<string, number> = { ...DAY_STEPS, Home: -weekday, End: 6 - weekday }
    if (e.key in steps) {
      e.preventDefault()
      moveFocus(addDays(date, steps[e.key]))
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault()
      step(e.key === 'PageUp' ? -1 : 1)
    }
  }

  const title = view === 'month' ? monthName(month) : `Week of ${longDay(range.from)}`
  const summary = reading
    ? 'Reading the deadlines and tasks…'
    : deadlineCount + taskCount === 0
      ? `Nothing open falls due this ${view}.`
      : `${[deadlineCount ? plural(deadlineCount, 'deadline') : '', taskCount ? plural(taskCount, 'task') : ''].filter(Boolean).join(' and ')} this ${view}${lateCount ? `, ${formatCount(lateCount)} overdue` : ''}.`

  const perCell = PER_CELL[view]
  const weeks = dates.map((week) =>
    week.map((date): CalendarDay | null => {
      if (!date) return null
      const day = reading ? undefined : items.get(date)
      const lines = cellLines(day)
      return {
        date,
        number: Number(date.slice(8, 10)),
        label: dayLabel(date, day),
        lines: lines.slice(0, perCell),
        more: Math.max(0, lines.length - perCell),
        late: lines.some((x) => x.late),
        busy: lines.length > 0,
        today: date === today,
        chosen: date === chosen,
        focused: date === focused
      }
    })
  )

  const chosenItems = chosen ? items.get(chosen) : undefined

  return {
    view,
    changeView: (v) => set({ view: v, chosen: v === 'week' ? focused : chosen }),
    title,
    summary,
    caption: `${view === 'month' ? 'Deadlines and tasks in' : 'Deadlines and tasks for the'} ${title}`,
    reading,
    problem: data.isError && !data.data ? { error: data.error, retry: () => void data.refetch(), retrying: data.isFetching } : null,
    weeks,
    previousLabel: view === 'month' ? 'Previous month' : 'Previous week',
    nextLabel: view === 'month' ? 'Next month' : 'Next week',
    previous: () => step(-1),
    next: () => step(1),
    goToday: () => {
      set({ chosen: today })
      moveFocus(today)
    },
    cellRef: (date) => (el) => {
      if (el) cells.current.set(date, el)
      else cells.current.delete(date)
    },
    chooseDay: (date) => set({ focused: date, chosen: date }),
    keyDown,
    chosen: chosen ? { date: chosen, title: longDay(chosen), deadlines: chosenItems?.deadlines ?? [], tasks: chosenItems?.tasks ?? [] } : null,
    open,
    openDeadline: (row, mode) => setOpen({ kind: 'deadline', row, mode }),
    openTask: (row) => setOpen({ kind: 'task', row }),
    close: () => setOpen(null)
  }
}
