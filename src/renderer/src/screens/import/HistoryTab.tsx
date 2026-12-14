/**
 * Import corrections, the History tab (07 §4.2, §6): the periods the
 * workbook listed with no outcome, kept as history on each client's file and
 * off the worklist. They are found by client with a search; each client
 * found with any is a group, a DeadlineTable whose row opens DeadlineDialog
 * (Mark filed, Not needed, Treat as live work), with a way to the client's
 * file. **Sweep…** is for the old open periods from the workbook (07 §6.4):
 * it opens SweepDialog, whose sweep changes deadlines, which is refused
 * while read-only, so it is a WriteButton, as the table's and the dialogs'
 * own buttons are. Visual only:
 * every call and all state are in useHistoryTab.ts. Owned by the import
 * domain.
 */
import { FolderOpen, History, ListChecks, Search, SearchX } from 'lucide-react'
import { EmptyState, GlassButton, GlassCard, Loading, LoadProblem, SearchInput } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatCount, plural } from '@renderer/lib/format'
import { DeadlineDialog } from '@renderer/screens/compliance/DeadlineDialog'
import { DeadlineTable } from '@renderer/screens/compliance/DeadlineTable'
import { SweepDialog } from './SweepDialog'
import { HISTORY_SEARCH_LIMIT, useHistoryTab, type HistoryGroup, type HistoryTabReady } from './useHistoryTab'

export default function HistoryTab(): JSX.Element {
  const h = useHistoryTab()
  if (h.state === 'loading') return <Loading label="Reading the historic periods…" />
  if (h.state === 'error') return <LoadProblem title="The historic periods couldn’t be read" error={h.error} onRetry={h.retry} retrying={h.retrying} />
  const t = h.historic
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" role="region" aria-label="Actions on the historic periods" data-print="hide">
        {t.periods > 0 && <SearchInput value={h.search} onChange={h.setSearch} label="Find a client’s historic periods" placeholder="Client name or code" size="sm" className="w-full sm:w-72" />}
        <WriteButton size="sm" variant="secondary" icon={ListChecks} className="ml-auto" onClick={h.openSweep} data-testid="history-sweep">
          Sweep…
        </WriteButton>
      </div>
      {t.periods === 0 ? (
        <EmptyState size="sm" icon={History} tone="success" title="No historic periods" />
      ) : (
        <>
          <p className="max-w-3xl text-[13px] leading-5 text-fg-muted" data-testid="history-explained">
            {`${plural(t.periods, 'historic period')} on ${plural(t.clients, 'client')}. `}
            These were listed in the workbook with no outcome. They are on each client’s file as history and not on the worklist.
          </p>
          <Found h={h} />
        </>
      )}
      {h.open && <DeadlineDialog deadline={h.open.deadline} mode={h.open.mode} onClose={h.closeDeadline} showClientLink />}
      {h.sweeping && <SweepDialog onClose={h.closeSweep} />}
    </div>
  )
}

/** What the search found: a group for each client with historic periods, or why there is none. */
function Found({ h }: { h: HistoryTabReady }): JSX.Element {
  if (h.query === '')
    return <EmptyState size="sm" icon={Search} title="Find a client" body="Type a client’s name or code to see its historic periods. Each client’s file lists them too, on its Deadlines tab." />
  if (h.problem) return <LoadProblem size="sm" title="The clients’ historic periods couldn’t be read" error={h.problem.error} onRetry={h.problem.retry} retrying={h.problem.retrying} />
  if (h.groups.length === 0) {
    if (h.finding) return <Loading label="Finding the clients’ historic periods…" />
    return h.found === 0 ? (
      <EmptyState size="sm" icon={SearchX} title="No client matches the search" body="The search looks at names, trading and other names, codes and company numbers." />
    ) : (
      <EmptyState size="sm" icon={SearchX} title="None of the clients found has a historic period" body="Try another name or code." />
    )
  }
  return (
    <>
      {h.groups.map((g) => (
        <ClientGroup key={g.client.id} group={g} h={h} />
      ))}
      <p className="text-[13px] leading-5 text-fg-muted" aria-live="polite">
        {h.finding
          ? 'Finding the clients’ historic periods…'
          : [
              h.withoutHistory ? `${plural(h.withoutHistory, 'other client')} found ${h.withoutHistory === 1 ? 'has' : 'have'} none.` : null,
              h.more ? `The search shows the first ${formatCount(HISTORY_SEARCH_LIMIT)} clients it finds; type more of the name to narrow it.` : null
            ]
              .filter(Boolean)
              .join(' ')}
      </p>
    </>
  )
}

/** One client's historic periods, oldest first, with a way to its file. */
function ClientGroup({ group: g, h }: { group: HistoryGroup; h: HistoryTabReady }): JSX.Element {
  const c = g.client
  return (
    <GlassCard
      title={c.name}
      subtitle={[c.code, plural(g.rows.length, 'historic period'), c.noLonger].filter(Boolean).join(' · ')}
      actions={
        <GlassButton size="sm" variant="ghost" icon={FolderOpen} onClick={() => h.openClient(c.id)} aria-label={`Open the client file: ${c.name}`} data-print="hide">
          Open the client file
        </GlassButton>
      }
      padding="sm"
      data-testid={`history-client-${c.id}`}
    >
      <DeadlineTable caption={`Historic periods for ${c.name}`} rows={g.rows} today={g.today} showClient={false} onOpen={h.openDeadline} keepOrder />
    </GlassCard>
  )
}
