/**
 * The clients being onboarded, drawn: a switch for those with something
 * stalled, to look at, or ready; and the list, each with how far it has come
 * and what is open. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useOnboardingTab(). Owned by
 * the intake domain.
 */
import { ClipboardCheck } from 'lucide-react'
import type { OnboardingRow } from '@shared/contracts/onboarding'
import { EmptyState, GlassBadge, GlassTable, LoadProblem, Segmented, type Column } from '@renderer/components/ui'
import { formatCount, formatDate } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { ONBOARDING_VIEWS, type OnboardingTabState, type OnboardingView } from './useOnboardingTab'

const VIEW_LABELS: Record<OnboardingView, string> = { all: 'Everyone', stalled: 'Stalled', toVerify: 'To look at', ready: 'Ready' }

const COLUMNS: ReadonlyArray<Column<OnboardingRow>> = [
  { id: 'client', header: 'Client', width: '16rem', sortValue: (r) => r.client.name, cell: (r) => <span className="block truncate font-medium text-fg">{r.client.name}</span> },
  {
    id: 'settled', header: 'Settled', width: '7rem', sortValue: (r) => r.settled / Math.max(1, r.steps),
    cell: (r) => (
      <span className="tabular text-fg-muted">
        {r.settled} of {r.steps}
      </span>
    )
  },
  {
    id: 'open', header: 'Open now', sortValue: (r) => r.open.length,
    cell: (r) => (
      <span className="flex flex-col items-start gap-1">
        <span className="flex flex-wrap gap-1">
          {r.stalled.length > 0 && (
            <GlassBadge tone="danger" dot size="sm">
              Stalled
            </GlassBadge>
          )}
          {r.toVerify > 0 && (
            <GlassBadge tone="info" dot size="sm">
              {r.toVerify === 1 ? '1 to look at' : `${r.toVerify} to look at`}
            </GlassBadge>
          )}
          {r.ready && (
            <GlassBadge tone="success" dot size="sm">
              Ready
            </GlassBadge>
          )}
        </span>
        {r.open.length > 0 && <span className="text-xs leading-5 text-fg-muted">{r.open.join(', ')}</span>}
      </span>
    )
  },
  { id: 'assignee', header: 'Looked after by', width: '12rem', hideBelow: 'xl', sortValue: (r) => r.client.assignedTo?.name, cell: (r) => <PersonChip person={r.client.assignedTo} fallback="Unassigned" /> },
  { id: 'started', header: 'Started', width: '8rem', sortValue: (r) => r.startedOn, cell: (r) => <span className="tabular text-fg-muted">{formatDate(r.startedOn)}</span> }
]

export function OnboardingTabView({ rows, total, view, setView, counts, problem, openClient }: OnboardingTabState): JSX.Element {
  if (problem) return <LoadProblem title="The clients being onboarded couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
  if (rows && total === 0) {
    const body = 'A client whose status is Onboarding has a checklist here until they are made active. Add one with that status, or turn an enquiry into a client.'
    return <EmptyState icon={ClipboardCheck} title="Nobody is being onboarded" body={body} />
  }
  return (
    <div className="flex flex-col gap-4">
      <div data-print="hide">
        <Segmented label="Which clients" value={view} onChange={setView} options={ONBOARDING_VIEWS.map((v) => ({ value: v, label: `${VIEW_LABELS[v]} · ${formatCount(counts[v])}` }))} />
      </div>
      <GlassTable
        caption="Clients being onboarded"
        columns={COLUMNS}
        rows={rows ?? []}
        rowKey={(r) => r.client.id}
        onRowClick={openClient}
        rowLabel={(r) => `Open the onboarding of ${r.client.name}`}
        initialSort={{ columnId: 'started', direction: 'asc' }}
        loading={rows === undefined}
        empty={<EmptyState size="sm" icon={ClipboardCheck} title="None of them" body="Choose Everyone to see all who are being onboarded." />}
      />
    </div>
  )
}
