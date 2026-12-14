/**
 * Deadlines, drawn: the header with its line, Health check (managers and
 * partners, C6.18b) and HMRC submissions; the view, due window, kind and
 * whose chips and the search; the overdue ones in their own section above
 * the list (C6.14b); the list, with its empty states; under every window
 * that leaves out the rows due more than 90 days ahead, the footer "N more
 * due later. Show", which switches to Later (07 §36.3); and the deadline
 * dialog. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useDeadlinesScreen(). Owned by the
 * compliance domain.
 */
import { CalendarCheck2, CalendarClock, Landmark, SearchX, Stethoscope, Users, X } from 'lucide-react'
import { DUE_WINDOWS, DUE_WINDOW_LABELS, LATER_AFTER_DAYS } from '@shared/contracts/compliance'
import { EmptyState, GlassButton, GlassCard, Kbd, LoadProblem, PageHeader, SearchInput, Segmented, Select } from '@renderer/components/ui'
import { formatCount, plural } from '@renderer/lib/format'
import { DeadlineDialog } from './DeadlineDialog'
import { DeadlineTable } from './DeadlineTable'
import { Chip } from './kit'
import { DeadlineHealthView } from './health/DeadlineHealthView'
import type { DeadlinesScreenState } from './useDeadlinesScreen'

export function DeadlinesScreenView({ searchBox, ...s }: DeadlinesScreenState): JSX.Element {
  const { view, due, kind, assignee, search, query, facets, filtered, manager, health } = s
  // The open rows due later than any window before Later reaches, from its facet count: the footer under the list offers them.
  const dueLater = view === 'open' && due !== 'later' && due !== 'all' ? (facets?.due.later ?? 0) : 0

  const header = (
    <PageHeader
      title="Deadlines"
      icon={CalendarClock}
      subtitle={s.subtitle}
      actions={
        <>
          {health.available && (
            <GlassButton variant="ghost" icon={Stethoscope} onClick={health.show}>
              Health check
            </GlassButton>
          )}
          <GlassButton variant="ghost" icon={Landmark} onClick={s.openHmrc}>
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
            onChange={s.setView}
            options={[
              { value: 'open', label: 'Open' },
              { value: 'done', label: 'Filed and not needed' }
            ]}
          />
          <div className="min-w-[16rem] flex-1">
            <SearchInput ref={searchBox} value={search} onChange={s.setSearch} label="Search deadlines" placeholder="A client’s name or code, or a kind of return" shortcut="/" />
          </div>
        </div>
        {view === 'open' && (
          <div className="max-w-full overflow-x-auto">
            <Segmented
              label="Due"
              value={due}
              onChange={s.setDue}
              options={DUE_WINDOWS.map((w) => ({ value: w, label: facets ? `${DUE_WINDOW_LABELS[w]} · ${formatCount(facets.due[w])}` : DUE_WINDOW_LABELS[w] }))}
            />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Kind of work">
          <Chip label="Every kind" on={kind === null} onToggle={() => s.setKind(null)} />
          {(facets?.kinds ?? []).map((k) => (
            <Chip key={k.kind} label={k.label} count={k.count} on={kind === k.kind} onToggle={() => s.setKind(kind === k.kind ? null : k.kind)} />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Whose">
          <Chip label="Mine" count={facets?.mine} on={assignee === 'me'} onToggle={() => s.setAssignee(assignee === 'me' ? null : 'me')} />
          {manager && <Chip label="Unassigned" count={facets?.unassigned} on={assignee === 'unassigned'} onToggle={() => s.setAssignee(assignee === 'unassigned' ? null : 'unassigned')} />}
          {manager && (facets?.people.length ?? 0) > 0 && (
            <Select
              size="sm"
              aria-label="Looked after by"
              value={typeof assignee === 'number' ? String(assignee) : ''}
              placeholder="Anyone looking after"
              options={(facets?.people ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${formatCount(p.count)})` }))}
              onChange={(v) => s.setAssignee(v ? Number(v) : null)}
              className="w-56"
            />
          )}
          {filtered && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
              Clear the search and filters
            </GlassButton>
          )}
        </div>
      </div>
    </PageHeader>
  )

  // Every return below draws the header, one body, then the dialog, so the dialog keeps its place when the screen
  // changes state under it: filing the last open deadline turns the list to "No open deadlines" while the save is
  // finishing, and a dialog drawn afresh there loses the save's message and close (seen on Windows, P3.113b).
  const dialog = (
    <>
      {s.open && <DeadlineDialog deadline={s.open.deadline} mode={s.open.mode} onClose={s.closeDeadline} showClientLink />}
      {health.available && <DeadlineHealthView open={health.open} close={health.close} panel={health.panel} follow={health.follow} />}
    </>
  )

  if (s.problem) {
    return (
      <>
        {header}
        <LoadProblem title="The deadlines couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
        {dialog}
      </>
    )
  }

  if (s.nothingOpen) {
    return (
      <>
        {header}
        <EmptyState
          icon={CalendarCheck2}
          title="No open deadlines"
          body="Deadlines are worked out from each client’s services, year end, VAT periods and registers. Add services on a client’s file and their deadlines appear here, with the reason for each date."
          action={
            <>
              <GlassButton variant="primary" icon={Users} onClick={s.openClients}>
                Open the client list
              </GlassButton>
              <GlassButton onClick={() => s.setView('done')}>See filed and not needed</GlassButton>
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
        action={filtered ? <GlassButton onClick={s.clear}>Clear the search and filters</GlassButton> : undefined}
      />
    ) : filtered ? (
      <EmptyState
        size="sm"
        icon={SearchX}
        title="Nothing matches"
        body={`No open deadline ${due === 'all' ? '' : `in “${DUE_WINDOW_LABELS[due]}” `}matches${query ? ` “${query}”` : ''}${kind !== null || assignee !== null ? (query ? ' with these filters' : ' these filters') : ''}.`}
        action={
          <>
            <GlassButton onClick={s.clear}>Clear the search and filters</GlassButton>
            {due !== 'all' && (
              <GlassButton variant="ghost" onClick={() => s.setDue('all')}>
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
        title={due === 'overdue' ? 'Nothing overdue' : due === 'later' ? 'Nothing due later' : `Nothing due in the ${DUE_WINDOW_LABELS[due].toLowerCase()}`}
        body={due === 'overdue' ? 'Every deadline is on time.' : due === 'later' ? `Nothing falls due more than ${LATER_AFTER_DAYS} days ahead.` : s.overdueRows.length > 0 ? 'Nothing falls due in this window. The overdue ones are above.' : 'Nothing is overdue, and nothing falls due in this window.'}
        action={<GlassButton onClick={() => s.setDue(s.nextWindow)}>Show {DUE_WINDOW_LABELS[s.nextWindow].toLowerCase()}</GlassButton>}
      />
    )

  return (
    <>
      {header}
      <>
        {s.overdueRows.length > 0 && (
          <GlassCard title="Overdue" headingLevel={2} subtitle={`${plural(s.overdueTotal, 'deadline')} past the due date, most overdue first`} padding="sm" className="mb-4">
            <DeadlineTable caption="Overdue deadlines" rows={s.overdueRows} today={s.overdueToday} onOpen={s.openDeadline} />
            {s.overdueTotal > s.overdueRows.length && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-fg-muted">
                <span>
                  Showing the first {formatCount(s.overdueRows.length)} of {plural(s.overdueTotal, 'overdue deadline')}.
                </span>
                <GlassButton size="sm" variant="ghost" onClick={() => s.setDue('overdue')}>
                  Show them all
                </GlassButton>
              </div>
            )}
          </GlassCard>
        )}
        <DeadlineTable
          caption={view === 'open' ? (s.overdueRows.length > 0 ? `Due in the ${DUE_WINDOW_LABELS[due].toLowerCase()}` : 'Open deadlines') : 'Filed and not needed'}
          rows={s.rows}
          today={s.today}
          onOpen={s.openDeadline}
          loading={s.loading}
          empty={empty}
          keepOrder={view === 'done'}
        />
        {s.total > s.rows.length && (
          <p className="mt-3 text-[13px] text-fg-muted">
            Showing the first {formatCount(s.rows.length)} of {plural(s.total, 'deadline')}. Narrow the list with the search or the chips.
          </p>
        )}
        {dueLater > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-fg-muted">
            <span>{formatCount(dueLater)} more due later.</span>
            <GlassButton size="sm" variant="ghost" aria-label={`Show the ${plural(dueLater, 'deadline')} due later`} onClick={() => s.setDue('later')}>
              Show
            </GlassButton>
          </div>
        )}
        {s.rows.length > 0 && (
          <p className="mt-4 hidden flex-wrap items-center gap-2 text-xs text-fg-muted lg:flex" data-print="hide">
            <Kbd>/</Kbd> search · <Kbd keys={['↑', '↓']} /> move · <Kbd>Enter</Kbd> open a deadline
          </p>
        )}
      </>
      {dialog}
    </>
  )
}
