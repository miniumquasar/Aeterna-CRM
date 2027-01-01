/**
 * Every proposal and letter, drawn: a switch for those to send, waiting for an
 * answer or past their day; and the list, each with whom it is for, how far it
 * has got and what it comes to. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from useLettersTab().
 * Owned by the intake domain.
 */
import { FileText } from 'lucide-react'
import type { LetterRow } from '@shared/contracts/letters'
import { LETTER_KIND_LABELS } from '@shared/domain/letters'
import { Amount, EmptyState, GlassTable, LoadProblem, Segmented, type Column } from '@renderer/components/ui'
import { formatCount, formatDate } from '@renderer/lib/format'
import { LetterStateBadge } from './lettersKit'
import { LETTER_VIEWS, type LettersTabState, type LettersTabView as View } from './useLettersTab'

const VIEW_LABELS: Record<View, string> = { open: 'Open', toSend: 'To send', waiting: 'Waiting', past: 'Past their day', closed: 'Closed' }

const COLUMNS: ReadonlyArray<Column<LetterRow>> = [
  {
    id: 'who', header: 'For', width: '16rem', sortValue: (r) => r.party.name,
    cell: (r) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium text-fg">{r.party.name}</span>
        <span className="block text-xs text-fg-muted">{r.party.kind === 'enquiry' ? 'Enquiry' : r.party.code}</span>
      </span>
    )
  },
  { id: 'kind', header: 'What', sortValue: (r) => LETTER_KIND_LABELS[r.kind], cell: (r) => LETTER_KIND_LABELS[r.kind] },
  { id: 'state', header: 'Where it stands', width: '10rem', sortValue: (r) => r.state, cell: (r) => <LetterStateBadge letter={r} /> },
  { id: 'fees', header: 'In a year', width: '8rem', align: 'end', hideBelow: 'lg', sortValue: (r) => r.yearlyPence, cell: (r) => (r.yearlyPence === null ? <span className="text-fg-muted">—</span> : <Amount pence={r.yearlyPence} />) },
  { id: 'sent', header: 'Sent', width: '8rem', sortValue: (r) => r.sentOn, cell: (r) => <span className="tabular whitespace-nowrap text-fg-muted">{formatDate(r.sentOn)}</span> },
  { id: 'until', header: 'Open until', width: '8rem', hideBelow: 'xl', sortValue: (r) => r.validUntil, cell: (r) => <span className="tabular whitespace-nowrap text-fg-muted">{formatDate(r.validUntil)}</span> },
  { id: 'updated', header: 'Last changed', width: '8rem', hideBelow: 'xl', sortValue: (r) => r.updatedAt, cell: (r) => <span className="tabular whitespace-nowrap text-fg-muted">{formatDate(r.updatedAt.slice(0, 10))}</span> }
]

const NONE_YET = 'Write one on a client’s Letters tab, or a proposal on an enquiry. The wording and the fee table they start from are in Settings → Proposals and letters.'

export function LettersTabView({ rows, total, view, setView, counts, problem, open }: LettersTabState): JSX.Element {
  if (problem) return <LoadProblem title="The proposals and letters couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
  if (rows && total === 0) return <EmptyState icon={FileText} title="No proposals or letters yet" body={NONE_YET} />
  return (
    <div className="flex flex-col gap-4">
      <div data-print="hide">
        <Segmented label="Which letters" value={view} onChange={setView} options={LETTER_VIEWS.map((v) => ({ value: v, label: `${VIEW_LABELS[v]} · ${formatCount(counts[v])}` }))} />
      </div>
      <GlassTable
        caption="Proposals and letters"
        columns={COLUMNS}
        rows={rows ?? []}
        rowKey={(r) => r.id}
        onRowClick={open}
        rowLabel={(r) => `Open the ${LETTER_KIND_LABELS[r.kind].toLowerCase()} for ${r.party.name}`}
        initialSort={{ columnId: 'updated', direction: 'desc' }}
        loading={rows === undefined}
        empty={<EmptyState size="sm" icon={FileText} title="None of them" body="Choose another above to see the rest." />}
      />
    </div>
  )
}
