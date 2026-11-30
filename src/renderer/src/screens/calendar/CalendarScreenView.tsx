/**
 * Calendar, drawn: the header with Month and Week; the grid of days with its
 * title, summary line, Previous, Today and Next, and the keys that move
 * through it; the chosen day's deadlines and tasks below, each opening its
 * record; a problem with Try again; and the deadline and task dialogs.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useCalendarScreen(). Owned by the insights
 * domain.
 *
 * The grid is a raw `<table>` (a week to a row, each day a button that takes
 * focus, not a sortable list of records) that meets GlassTable's checklist
 * (GAP-UI-07): a caption names it, its headings are `scope="col"`, its
 * figures are `tabular`, and its day cells follow Settings → Appearance →
 * Density (their padding from `--pad-sm`, 8px Comfortable as before, a
 * third less in Compact).
 */
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, ListChecks, TriangleAlert } from 'lucide-react'
import { EmptyState, GlassBadge, GlassButton, GlassPanel, Kbd, LoadProblem, Loading, PageHeader, Segmented, Skeleton } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { DeadlineDialog } from '@renderer/screens/compliance/DeadlineDialog'
import { DeadlineStatusBadge } from '@renderer/screens/compliance/kit'
import { TaskDialog } from '@renderer/screens/work/TaskDialog'
import { TaskStatusBadge } from '@renderer/screens/work/kit'
import { WEEKDAYS } from './kit'
import type { CalendarDay, CalendarScreenState, ChosenDay } from './useCalendarScreen'

export type CalendarScreenViewProps = CalendarScreenState

/** A day cell's padding: it follows the density (8px Comfortable, a third less in Compact). */
const CELL_PAD = 'p-[calc(var(--pad-sm)*2/3)]'

function DayCell({ day, tall, reading, cellRef, chooseDay, keyDown }: { day: CalendarDay; tall: boolean } & Pick<CalendarScreenState, 'reading' | 'cellRef' | 'chooseDay' | 'keyDown'>): JSX.Element {
  return (
    <td className={cx('align-top', tall ? 'h-64' : 'h-28')}>
      <button
        type="button"
        ref={cellRef(day.date)}
        tabIndex={day.focused ? 0 : -1}
        aria-label={day.label}
        aria-pressed={day.chosen}
        onClick={() => chooseDay(day.date)}
        onKeyDown={(e) => keyDown(e, day.date)}
        className={cx(
          'flex h-full w-full flex-col items-stretch gap-1 rounded-xl border text-left transition-colors',
          CELL_PAD,
          day.chosen ? 'border-accent/45 bg-accent-soft' : reading ? 'border-line/10 bg-fg/[0.015]' : day.busy ? 'border-line/25 bg-fg/[0.03] hover:border-line/50' : 'border-line/10 bg-fg/[0.015] hover:border-line/30'
        )}
        data-testid={`calendar-day-${day.date}`}
        data-loading={reading || undefined}
      >
        <span className="flex items-center justify-between">
          <span className={cx('flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums', day.today ? 'bg-accent font-semibold text-accent-fg' : 'text-fg-muted')}>{day.number}</span>
          {day.late && <TriangleAlert size={12} className="text-danger" aria-hidden />}
        </span>
        {reading && <Skeleton lines={2} width="55%" height={8} className="mt-1" />}
        {day.lines.map((x) => (
          <span key={x.key} className={cx('flex items-center gap-1 truncate text-[11px] leading-snug', x.late ? 'text-danger' : 'text-fg')} aria-hidden>
            {x.kind === 'task' ? <ListChecks size={10} className="shrink-0 text-fg-subtle" /> : <CalendarClock size={10} className="shrink-0 text-fg-subtle" />}
            <span className="truncate">{x.text}</span>
          </span>
        ))}
        {day.more > 0 && (
          <span className="text-[11px] text-fg-muted" aria-hidden>
            {day.more} more
          </span>
        )}
      </button>
    </td>
  )
}

function DayList({ chosen, reading, openDeadline, openTask }: { chosen: ChosenDay } & Pick<CalendarScreenState, 'reading' | 'openDeadline' | 'openTask'>): JSX.Element {
  return (
    <GlassPanel as="section" aria-labelledby="calendar-day">
      <h2 id="calendar-day" className="font-display text-[15px] font-semibold text-fg">
        {chosen.title}
      </h2>
      {reading ? (
        <Loading size="sm" label="Reading this day’s deadlines and tasks…" className="py-6" />
      ) : chosen.deadlines.length + chosen.tasks.length === 0 ? (
        <EmptyState size="sm" icon={CalendarDays} title="Nothing falls due on this day" body="Open deadlines and tasks due on this day would be listed here." />
      ) : (
        <ul className="hairline mt-3 divide-y rounded-xl border" data-testid="calendar-day-list" aria-live="polite">
          {chosen.deadlines.map((d) => (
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
                <GlassButton size="sm" variant="ghost" onClick={() => openDeadline(d, 'details')} aria-label={`Open the ${d.kindLabel} for ${d.client.name}`}>
                  Open
                </GlassButton>
                {d.can.change && (
                  <GlassButton size="sm" onClick={() => openDeadline(d, 'file')} aria-label={`Mark the ${d.kindLabel} for ${d.client.name} filed`}>
                    Mark filed
                  </GlassButton>
                )}
              </span>
            </li>
          ))}
          {chosen.tasks.map((t) => (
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
              <GlassButton size="sm" variant="ghost" onClick={() => openTask(t)} aria-label={`Open the task “${t.title}”`}>
                Open
              </GlassButton>
            </li>
          ))}
        </ul>
      )}
    </GlassPanel>
  )
}

export function CalendarScreenView(s: CalendarScreenViewProps): JSX.Element {
  const { view, reading, open } = s
  const tall = view === 'week'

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
            onChange={s.changeView}
            options={[
              { value: 'month', label: 'Month' },
              { value: 'week', label: 'Week' }
            ]}
          />
        }
      />
      {s.problem ? (
        <LoadProblem title="The calendar couldn’t be read" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
      ) : (
        <div className="flex flex-col gap-[var(--gap-section)]">
          <GlassPanel as="section" aria-labelledby="calendar-title">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 id="calendar-title" className="font-display text-lg font-semibold text-fg">
                  {s.title}
                </h2>
                <p className="text-[13px] text-fg-muted" aria-live="polite">
                  {s.summary}
                </p>
              </div>
              <div className="flex items-center gap-1.5" data-print="hide">
                <GlassButton size="sm" iconOnly icon={ChevronLeft} aria-label={s.previousLabel} onClick={s.previous} data-testid="calendar-previous" />
                <GlassButton size="sm" onClick={s.goToday}>
                  Today
                </GlassButton>
                <GlassButton size="sm" iconOnly icon={ChevronRight} aria-label={s.nextLabel} onClick={s.next} data-testid="calendar-next" />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="tabular w-full min-w-[46rem] table-fixed border-separate border-spacing-1" aria-busy={reading}>
                <caption className="sr-only">{s.caption}</caption>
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
                  {s.weeks.map((week, w) => (
                    <tr key={w}>
                      {week.map((day, i) =>
                        day ? (
                          <DayCell key={day.date} day={day} tall={tall} reading={reading} cellRef={s.cellRef} chooseDay={s.chooseDay} keyDown={s.keyDown} />
                        ) : (
                          <td key={i} className={cx('rounded-xl bg-fg/[0.02]', tall ? 'h-64' : 'h-28')} />
                        )
                      )}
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

          {s.chosen && <DayList chosen={s.chosen} reading={reading} openDeadline={s.openDeadline} openTask={s.openTask} />}
        </div>
      )}
      {open?.kind === 'deadline' && <DeadlineDialog deadline={open.row} mode={open.mode} onClose={s.close} showClientLink />}
      {open?.kind === 'task' && <TaskDialog task={open.row} onClose={s.close} showClientLink />}
    </>
  )
}
