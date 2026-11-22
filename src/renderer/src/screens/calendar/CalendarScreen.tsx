/**
 * Calendar: open deadlines and tasks by the day they fall due, by month or
 * by week, from the same lists as Deadlines and Tasks. Overdue ones stay on
 * the day they were due, marked. Arrow keys move between days, Page Up and
 * Page Down between months (weeks, in the week view), Home and End to the
 * ends of the week, Enter shows a day's items below, each opening its
 * record. Owned by the insights domain.
 *
 * Links can open a month or a day: { month: 'YYYY-MM', day: 'YYYY-MM-DD', view: 'week' }.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, ListChecks, TriangleAlert } from 'lucide-react'
import type { DeadlineRow } from '@shared/contracts/compliance'
import type { TaskRow } from '@shared/contracts/work'
import { addDays, daysInMonth, parseCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { EmptyState, GlassBadge, GlassButton, GlassPanel, Kbd, LoadProblem, Loading, PageHeader, Segmented, Skeleton } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatCount, plural } from '@renderer/lib/format'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { DeadlineDialog, type DeadlineDialogMode } from '@renderer/screens/compliance/DeadlineDialog'
import { DeadlineStatusBadge } from '@renderer/screens/compliance/kit'
import { TaskDialog } from '@renderer/screens/work/TaskDialog'
import { TaskStatusBadge } from '@renderer/screens/work/kit'
import { stateFromParams, useCalendarState } from './calendarState'
import { WEEKDAYS, byDay, dayLabel, longDay, monthName, monthOf, monthWeeks, rangeFor, shiftMonth, weekDays, type View } from './kit'

const PER_CELL = 3

export default function CalendarScreen({ params }: ScreenProps): JSX.Element {
  const today = todayInLondon()
  const { view, focused, chosen, set } = useCalendarState()
  const setView = (v: View): void => set({ view: v })
  const setFocused = (d: CivilDate): void => set({ focused: d })
  const setChosen = (d: CivilDate | null): void => set({ chosen: d })
  const [open, setOpen] = useState<{ kind: 'deadline'; row: DeadlineRow; mode: DeadlineDialogMode } | { kind: 'task'; row: TaskRow } | null>(null)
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
  const weeks = useMemo(() => (view === 'month' ? monthWeeks(month) : [weekDays(focused)]), [view, month, focused])

  const inView = (d: CivilDate): boolean => (view === 'month' ? monthOf(d) === month : d >= range.from && d <= range.to)
  const shown = [...items.entries()].filter(([d]) => inView(d))
  const deadlineCount = shown.reduce((n, [, i]) => n + i.deadlines.length, 0)
  const taskCount = shown.reduce((n, [, i]) => n + i.tasks.length, 0)
  const lateCount = shown.reduce((n, [, i]) => n + i.deadlines.filter((d) => d.daysLeft < 0).length + i.tasks.filter((t) => (t.daysLeft ?? 0) < 0).length, 0)

  const moveFocus = (date: CivilDate): void => {
    setFocused(date)
    // A day already drawn takes focus at once, so keys pressed in quick succession each start from the right day; another month's days exist once it has drawn.
    const cell = cells.current.get(date)
    if (cell) cell.focus()
    else requestAnimationFrame(() => cells.current.get(date)?.focus())
  }
  const step = (by: number): void => {
    if (view === 'week') moveFocus(addDays(focused, 7 * by))
    else {
      const next = shiftMonth(month, by)
      const p = parseCivilDate(focused)!
      const [y, m] = next.split('-').map(Number)
      moveFocus(`${next}-${String(Math.min(p.day, daysInMonth(y, m))).padStart(2, '0')}`)
    }
  }
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, date: CivilDate): void => {
    const weekday = parseCivilDate(date) ? (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7 : 0
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday }
    if (e.key in steps) {
      e.preventDefault()
      moveFocus(addDays(date, steps[e.key]))
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault()
      step(e.key === 'PageUp' ? -1 : 1)
    }
  }
  const goToday = (): void => {
    setChosen(today)
    moveFocus(today)
  }

  const title = view === 'month' ? monthName(month) : `Week of ${longDay(range.from)}`
  const summary = reading
    ? 'Reading the deadlines and tasks…'
    : deadlineCount + taskCount === 0
      ? `Nothing open falls due this ${view}.`
      : `${[deadlineCount ? plural(deadlineCount, 'deadline') : '', taskCount ? plural(taskCount, 'task') : ''].filter(Boolean).join(' and ')} this ${view}${lateCount ? `, ${formatCount(lateCount)} overdue` : ''}.`
  const chosenItems = chosen ? items.get(chosen) : undefined

  return (
    <>
      <PageHeader
        title="Calendar"
        subtitle="Open deadlines and tasks by the day they fall due, from the same lists as Deadlines and Tasks"
        icon={CalendarDays}
        actions={
          <Segmented
            label="View"
            value={view}
            onChange={(v) => {
              setView(v)
              setChosen(v === 'week' ? focused : chosen)
            }}
            options={[
              { value: 'month', label: 'Month' },
              { value: 'week', label: 'Week' }
            ]}
          />
        }
      />
      {data.isError && !data.data ? (
        <LoadProblem title="The calendar couldn’t be read" error={data.error} onRetry={() => void data.refetch()} retrying={data.isFetching} />
      ) : (
        <div className="flex flex-col gap-[var(--gap-section)]">
          <GlassPanel as="section" aria-labelledby="calendar-title">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 id="calendar-title" className="font-display text-lg font-semibold text-fg">
                  {title}
                </h2>
                <p className="text-[13px] text-fg-muted" aria-live="polite">
                  {summary}
                </p>
              </div>
              <div className="flex items-center gap-1.5" data-print="hide">
                <GlassButton size="sm" iconOnly icon={ChevronLeft} aria-label={view === 'month' ? 'Previous month' : 'Previous week'} onClick={() => step(-1)} data-testid="calendar-previous" />
                <GlassButton size="sm" onClick={goToday}>
                  Today
                </GlassButton>
                <GlassButton size="sm" iconOnly icon={ChevronRight} aria-label={view === 'month' ? 'Next month' : 'Next week'} onClick={() => step(1)} data-testid="calendar-next" />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[46rem] table-fixed border-separate border-spacing-1" aria-label={`${view === 'month' ? 'Deadlines and tasks in' : 'Deadlines and tasks for the'} ${title}`} aria-busy={reading}>
                <thead>
                  <tr>
                    {WEEKDAYS.map((d) => (
                      <th key={d} scope="col" className="pb-1 text-left text-xs font-medium text-fg-muted">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {weeks.map((week, w) => (
                    <tr key={w}>
                      {week.map((date, i) => {
                        if (!date) return <td key={i} className={cx('rounded-xl bg-fg/[0.02]', view === 'week' ? 'h-64' : 'h-28')} />
                        const day = reading ? undefined : items.get(date)
                        const list: Array<{ key: string; text: string; late: boolean; kind: 'deadline' | 'task' }> = [
                          ...(day?.deadlines ?? []).map((d) => ({ key: `d${d.id}`, text: `${d.client.name}: ${d.kindLabel}`, late: d.daysLeft < 0, kind: 'deadline' as const })),
                          ...(day?.tasks ?? []).map((t) => ({ key: `t${t.id}`, text: t.title, late: (t.daysLeft ?? 0) < 0, kind: 'task' as const }))
                        ]
                        const perCell = view === 'week' ? 8 : PER_CELL
                        const late = list.some((x) => x.late)
                        const isToday = date === today
                        const isChosen = date === chosen
                        return (
                          <td key={date} className={cx('align-top', view === 'week' ? 'h-64' : 'h-28')}>
                            <button
                              type="button"
                              ref={(el) => {
                                if (el) cells.current.set(date, el)
                                else cells.current.delete(date)
                              }}
                              tabIndex={date === focused ? 0 : -1}
                              aria-label={dayLabel(date, day)}
                              aria-pressed={isChosen}
                              onClick={() => {
                                setFocused(date)
                                setChosen(date)
                              }}
                              onKeyDown={(e) => onKey(e, date)}
                              className={cx(
                                'flex h-full w-full flex-col items-stretch gap-1 rounded-xl border p-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus',
                                isChosen ? 'border-accent/45 bg-accent-soft' : reading ? 'border-line/10 bg-fg/[0.015]' : list.length ? 'border-line/25 bg-fg/[0.03] hover:border-line/50' : 'border-line/10 bg-fg/[0.015] hover:border-line/30'
                              )}
                              data-testid={`calendar-day-${date}`}
                              data-loading={reading || undefined}
                            >
                              <span className="flex items-center justify-between">
                                <span className={cx('flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums', isToday ? 'bg-accent font-semibold text-accent-fg' : 'text-fg-muted')}>{Number(date.slice(8, 10))}</span>
                                {late && <TriangleAlert size={12} className="text-danger" aria-hidden />}
                              </span>
                              {reading && <Skeleton lines={2} width="55%" height={8} className="mt-1" />}
                              {list.slice(0, perCell).map((x) => (
                                <span key={x.key} className={cx('flex items-center gap-1 truncate text-[11px] leading-snug', x.late ? 'text-danger' : 'text-fg')} aria-hidden>
                                  {x.kind === 'task' ? <ListChecks size={10} className="shrink-0 text-fg-subtle" /> : <CalendarClock size={10} className="shrink-0 text-fg-subtle" />}
                                  <span className="truncate">{x.text}</span>
                                </span>
                              ))}
                              {list.length > perCell && (
                                <span className="text-[11px] text-fg-muted" aria-hidden>
                                  {list.length - perCell} more
                                </span>
                              )}
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted" data-print="hide">
              <span>
                <Kbd keys={['←', '→', '↑', '↓']} /> move between days
              </span>
              <span>
                <Kbd keys={['PgUp', 'PgDn']} /> change the {view}
              </span>
              <span>
                <Kbd keys={['Enter']} /> shows the day below
              </span>
            </p>
          </GlassPanel>

          {chosen && (
            <GlassPanel as="section" aria-labelledby="calendar-day">
              <h2 id="calendar-day" className="font-display text-[15px] font-semibold text-fg">
                {longDay(chosen)}
              </h2>
              {reading ? (
                <Loading size="sm" label="Reading this day’s deadlines and tasks…" className="py-6" />
              ) : !chosenItems || chosenItems.deadlines.length + chosenItems.tasks.length === 0 ? (
                <EmptyState size="sm" icon={CalendarDays} title="Nothing falls due on this day" body="Open deadlines and tasks due on this day would be listed here." />
              ) : (
                <ul className="hairline mt-3 divide-y rounded-xl border" data-testid="calendar-day-list" aria-live="polite">
                  {chosenItems.deadlines.map((d) => (
                    <li key={`d${d.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm">
                      <span className="flex min-w-0 flex-wrap items-center gap-2">
                        <CalendarClock size={14} className="shrink-0 text-fg-subtle" aria-hidden />
                        <span className="font-medium text-fg">{d.client.name}</span>
                        <span className="text-fg-muted">
                          {d.kindLabel} · {d.period}
                        </span>
                        <DeadlineStatusBadge deadline={d} />
                        <span className="text-xs text-fg-muted">{d.assignee?.name ?? 'Nobody yet'}</span>
                      </span>
                      <span className="flex items-center gap-1">
                        <GlassButton size="sm" variant="ghost" onClick={() => setOpen({ kind: 'deadline', row: d, mode: 'details' })} aria-label={`Open the ${d.kindLabel} for ${d.client.name}`}>
                          Open
                        </GlassButton>
                        {d.can.change && (
                          <GlassButton size="sm" onClick={() => setOpen({ kind: 'deadline', row: d, mode: 'file' })} aria-label={`Mark the ${d.kindLabel} for ${d.client.name} filed`}>
                            Mark filed
                          </GlassButton>
                        )}
                      </span>
                    </li>
                  ))}
                  {chosenItems.tasks.map((t) => (
                    <li key={`t${t.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm">
                      <span className="flex min-w-0 flex-wrap items-center gap-2">
                        <ListChecks size={14} className="shrink-0 text-fg-subtle" aria-hidden />
                        <span className="font-medium text-fg">{t.title}</span>
                        {t.client && <span className="text-fg-muted">{t.client.name}</span>}
                        <TaskStatusBadge status={t.status} />
                        {(t.daysLeft ?? 0) < 0 && (
                          <GlassBadge tone="danger" size="sm" dot>
                            Overdue
                          </GlassBadge>
                        )}
                        <span className="text-xs text-fg-muted">{t.assignee?.name ?? 'Nobody yet'}</span>
                      </span>
                      <GlassButton size="sm" variant="ghost" onClick={() => setOpen({ kind: 'task', row: t })} aria-label={`Open the task “${t.title}”`}>
                        Open
                      </GlassButton>
                    </li>
                  ))}
                </ul>
              )}
            </GlassPanel>
          )}
        </div>
      )}
      {open?.kind === 'deadline' && <DeadlineDialog deadline={open.row} mode={open.mode} onClose={() => setOpen(null)} showClientLink />}
      {open?.kind === 'task' && <TaskDialog task={open.row} onClose={() => setOpen(null)} showClientLink />}
    </>
  )
}
