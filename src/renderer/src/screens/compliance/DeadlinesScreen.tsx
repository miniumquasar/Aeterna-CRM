/**
 * Deadlines: every open statutory deadline the person may see, the overdue
 * ones in their own section above the list (C6.14b), then those due in the
 * chosen window, which opens on the next 90 days; chips for the due window,
 * the kind of work and whose (Mine, Unassigned, a person); a search;
 * sortable columns; Mark
 * filed (date, reference, optionally logging the HMRC submission) and Not
 * needed (reason) with Undo; and the filed and not-needed ones, which can
 * be reopened. / searches, ↑ ↓ move, Enter opens. Owned by the compliance
 * domain.
 *
 * Links can open it filtered: { due, kind, assignee: 'me' | 'unassigned' | id, search, view: 'done' }.
 * Managers and partners also get *Health check* in the header (C6.18b), the
 * read-only counts of deadlines.health, each linking to the list filtered.
 */
import { useEffect, useRef, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { CalendarCheck2, CalendarClock, Landmark, SearchX, Stethoscope, Users, X } from 'lucide-react'
import { DEFAULT_DUE_WINDOW, DUE_WINDOWS, DUE_WINDOW_LABELS, type DeadlineRow, type DueWindow } from '@shared/contracts/compliance'
import { roleAtLeast } from '@shared/domain/roles'
import { EmptyState, GlassButton, GlassCard, Kbd, LoadProblem, PageHeader, SearchInput, Segmented, Select, dialogOpen } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced, useHotkey } from '@renderer/lib/hooks'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { DeadlineDialog, type DeadlineDialogMode } from './DeadlineDialog'
import { DeadlineTable } from './DeadlineTable'
import { stateFromParams, useDeadlinesState } from './deadlinesState'
import { Chip } from './kit'
import { DeadlineHealthView } from './health/DeadlineHealthView'
import { useDeadlineHealth } from './health/useDeadlineHealth'

/** Where an empty window's button goes: a wider window, and from Overdue the default one, the next 90 days. */
const NEXT_WINDOW: Record<DueWindow, DueWindow> = { overdue: DEFAULT_DUE_WINDOW, week: 'month', month: 'quarter', quarter: 'all', all: 'all' }

/** The windows that leave the overdue rows out, so the screen shows them in their own section above the list (C6.14). */
const OVERDUE_ABOVE: ReadonlySet<DueWindow> = new Set(['week', 'month', 'quarter'])

export default function DeadlinesScreen({ params }: ScreenProps): JSX.Element {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const state = useDeadlinesState()
  const { view, due, kind, assignee, search } = state
  const query = useDebounced(search.trim(), 150)
  const searchBox = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState<{ deadline: DeadlineRow; mode: DeadlineDialogMode } | null>(null)
  const health = useDeadlineHealth()

  // A link may open the list filtered (Home's "overdue", a notification, "my deadlines").
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const next = stateFromParams(JSON.parse(paramsKey) as Record<string, string | number>)
    if (!next) return
    useDeadlinesState.getState().set(next)
    navigate('deadlines', {}, { replace: true })
  }, [paramsKey])

  useHotkey('/', (e) => {
    if (dialogOpen()) return
    e.preventDefault()
    searchBox.current?.focus()
  })

  const list = useApiQuery('deadlines.list', { view, due, kind, assignee, search: query }, { placeholderData: keepPreviousData })
  const overdueAbove = view === 'open' && OVERDUE_ABOVE.has(due)
  const overdue = useApiQuery('deadlines.list', { view: 'open', due: 'overdue', kind, assignee, search: query }, { enabled: overdueAbove, placeholderData: keepPreviousData })
  const overdueRows = overdueAbove ? (overdue.data?.rows ?? []) : []
  const summary = useApiQuery('deadlines.summary', undefined)
  const data = list.data
  const facets = data?.facets
  const filtered = kind !== null || assignee !== null || query !== ''
  const clear = (): void => state.set({ kind: null, assignee: null, search: '' })

  const s = summary.data
  const nothingOpen = !!s && s.overdue === 0 && !s.next
  const subtitle = s
    ? nothingOpen
      ? manager
        ? 'Worked out from each client’s services, dates and registers'
        : 'Your clients’ deadlines, worked out from their services and dates'
      : facets
        ? [facets.due.overdue ? `${formatCount(facets.due.overdue)} overdue` : 'Nothing overdue', `${formatCount(facets.due[DEFAULT_DUE_WINDOW])} due in the ${DUE_WINDOW_LABELS[DEFAULT_DUE_WINDOW].toLowerCase()}`].join(' · ')
        : 'Every open statutory deadline, overdue first'
    : 'Every open statutory deadline, overdue first'

  const header = (
    <PageHeader
      title="Deadlines"
      icon={CalendarClock}
      subtitle={subtitle}
      actions={
        <>
          {health.available && (
            <GlassButton variant="ghost" icon={Stethoscope} onClick={health.show}>
              Health check
            </GlassButton>
          )}
          <GlassButton variant="ghost" icon={Landmark} onClick={() => navigate('hmrc')}>
            HMRC submissions
          </GlassButton>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-print="hide">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Which deadlines"
            value={view}
            onChange={(v) => state.set({ view: v })}
            options={[
              { value: 'open', label: 'Open' },
              { value: 'done', label: 'Filed and not needed' }
            ]}
          />
          <div className="min-w-[16rem] flex-1">
            <SearchInput ref={searchBox} value={search} onChange={(v) => state.set({ search: v })} label="Search deadlines" placeholder="A client’s name or code, or a kind of return" shortcut="/" />
          </div>
        </div>
        {view === 'open' && (
          <div className="max-w-full overflow-x-auto">
            <Segmented
              label="Due"
              value={due}
              onChange={(v) => state.set({ due: v })}
              options={DUE_WINDOWS.map((w) => ({ value: w, label: facets ? `${DUE_WINDOW_LABELS[w]} · ${formatCount(facets.due[w])}` : DUE_WINDOW_LABELS[w] }))}
            />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Kind of work">
          <Chip label="Every kind" on={kind === null} onToggle={() => state.set({ kind: null })} />
          {(facets?.kinds ?? []).map((k) => (
            <Chip key={k.kind} label={k.label} count={k.count} on={kind === k.kind} onToggle={() => state.set({ kind: kind === k.kind ? null : k.kind })} />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Whose">
          <Chip label="Mine" count={facets?.mine} on={assignee === 'me'} onToggle={() => state.set({ assignee: assignee === 'me' ? null : 'me' })} />
          {manager && <Chip label="Unassigned" count={facets?.unassigned} on={assignee === 'unassigned'} onToggle={() => state.set({ assignee: assignee === 'unassigned' ? null : 'unassigned' })} />}
          {manager && (facets?.people.length ?? 0) > 0 && (
            <Select
              size="sm"
              aria-label="Looked after by"
              value={typeof assignee === 'number' ? String(assignee) : ''}
              placeholder="Anyone looking after"
              options={(facets?.people ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${formatCount(p.count)})` }))}
              onChange={(v) => state.set({ assignee: v ? Number(v) : null })}
              className="w-56"
            />
          )}
          {filtered && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
              Clear the search and filters
            </GlassButton>
          )}
        </div>
      </div>
    </PageHeader>
  )

  const dialog = (
    <>
      {open && <DeadlineDialog deadline={open.deadline} mode={open.mode} onClose={() => setOpen(null)} showClientLink />}
      {health.available && <DeadlineHealthView open={health.open} close={health.close} panel={health.panel} follow={health.follow} />}
    </>
  )

  if (list.isError && !data) {
    return (
      <>
        {header}
        <LoadProblem title="The deadlines couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
        {dialog}
      </>
    )
  }

  if (data && view === 'open' && nothingOpen && !filtered) {
    return (
      <>
        {header}
        <EmptyState
          icon={CalendarCheck2}
          title="No open deadlines"
          body="Deadlines are worked out from each client’s services, year end, VAT periods and registers. Add services on a client’s file and their deadlines appear here, with the reason for each date."
          action={
            <>
              <GlassButton variant="primary" icon={Users} onClick={() => navigate('clients')}>
                Open the client list
              </GlassButton>
              <GlassButton onClick={() => state.set({ view: 'done' })}>See filed and not needed</GlassButton>
            </>
          }
        />
        {dialog}
      </>
    )
  }

  const empty =
    view === 'done' ? (
      <EmptyState
        size="sm"
        icon={filtered ? SearchX : CalendarCheck2}
        title={filtered ? 'Nothing matches' : 'Nothing closed yet'}
        body={filtered ? 'No filed or not-needed deadline matches the search and filters.' : 'Deadlines marked filed or not needed show here, newest first, and can be reopened.'}
        action={filtered ? <GlassButton onClick={clear}>Clear the search and filters</GlassButton> : undefined}
      />
    ) : filtered ? (
      <EmptyState
        size="sm"
        icon={SearchX}
        title="Nothing matches"
        body={`No open deadline ${due === 'all' ? '' : `in “${DUE_WINDOW_LABELS[due]}” `}matches${query ? ` “${query}”` : ''}${kind !== null || assignee !== null ? (query ? ' with these filters' : ' these filters') : ''}.`}
        action={
          <>
            <GlassButton onClick={clear}>Clear the search and filters</GlassButton>
            {due !== 'all' && (
              <GlassButton variant="ghost" onClick={() => state.set({ due: 'all' })}>
                Show all open
              </GlassButton>
            )}
          </>
        }
      />
    ) : (
      <EmptyState
        size="sm"
        tone="success"
        icon={CalendarCheck2}
        title={due === 'overdue' ? 'Nothing overdue' : `Nothing due in the ${DUE_WINDOW_LABELS[due].toLowerCase()}`}
        body={due === 'overdue' ? 'Every deadline is on time.' : overdueRows.length > 0 ? 'Nothing falls due in this window. The overdue ones are above.' : 'Nothing is overdue, and nothing falls due in this window.'}
        action={<GlassButton onClick={() => state.set({ due: NEXT_WINDOW[due] })}>Show {DUE_WINDOW_LABELS[NEXT_WINDOW[due]].toLowerCase()}</GlassButton>}
      />
    )

  return (
    <>
      {header}
      {overdueRows.length > 0 && (
        <GlassCard
          title="Overdue"
          headingLevel={2}
          subtitle={`${plural(overdue.data?.total ?? overdueRows.length, 'deadline')} past the due date, most overdue first`}
          padding="sm"
          className="mb-4"
        >
          <DeadlineTable caption="Overdue deadlines" rows={overdueRows} today={overdue.data?.today ?? data?.today ?? s?.today ?? ''} onOpen={(deadline, mode) => setOpen({ deadline, mode })} />
          {overdue.data && overdue.data.total > overdueRows.length && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-fg-muted">
              <span>
                Showing the first {formatCount(overdueRows.length)} of {plural(overdue.data.total, 'overdue deadline')}.
              </span>
              <GlassButton size="sm" variant="ghost" onClick={() => state.set({ due: 'overdue' })}>
                Show them all
              </GlassButton>
            </div>
          )}
        </GlassCard>
      )}
      <DeadlineTable
        caption={view === 'open' ? (overdueRows.length > 0 ? `Due in the ${DUE_WINDOW_LABELS[due].toLowerCase()}` : 'Open deadlines') : 'Filed and not needed'}
        rows={data?.rows ?? []}
        today={data?.today ?? s?.today ?? ''}
        onOpen={(deadline, mode) => setOpen({ deadline, mode })}
        loading={list.isPending}
        empty={empty}
        keepOrder={view === 'done'}
      />
      {data && data.total > data.rows.length && (
        <p className="mt-3 text-[13px] text-fg-muted">
          Showing the first {formatCount(data.rows.length)} of {plural(data.total, 'deadline')}. Narrow the list with the search or the chips.
        </p>
      )}
      {data && data.rows.length > 0 && (
        <p className="mt-4 hidden flex-wrap items-center gap-2 text-xs text-fg-muted lg:flex" data-print="hide">
          <Kbd>/</Kbd> search · <Kbd keys={['↑', '↓']} /> move · <Kbd>Enter</Kbd> open a deadline
        </p>
      )}
      {dialog}
    </>
  )
}
