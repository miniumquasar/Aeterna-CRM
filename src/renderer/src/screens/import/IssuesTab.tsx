/**
 * Import corrections, the Data issues tab (07 §4.2, §9): the open data
 * issues the import raised, counted by kind in words, most first. Each kind
 * has **Open the register**, which opens Data issues filtered to the import
 * and that kind (`issues { source: 'import', kind }`); the card's own opens
 * it on every kind the import raised. Issues are put right or waived in the
 * register, not here. Open issues from other checks are counted under the
 * table, or, when the import raised none, in the empty state with a way to
 * the whole register. Visual only: the read and the ways out are in
 * useCorrections.ts (`useIssuesTab`). Owned by the import domain.
 */
import { ArrowRight, TriangleAlert } from 'lucide-react'
import type { IssueKindCount } from '@shared/contracts/aml'
import { EmptyState, GlassButton, GlassCard, GlassTable, Loading, LoadProblem, VisuallyHidden, type Column } from '@renderer/components/ui'
import { formatCount, plural } from '@renderer/lib/format'
import { useIssuesTab, type IssuesTabReady } from './useCorrections'

export default function IssuesTab(): JSX.Element {
  const i = useIssuesTab()
  if (i.state === 'loading') return <Loading label="Reading the data issues…" />
  if (i.state === 'error') return <LoadProblem title="The data issues couldn’t be read" error={i.error} onRetry={i.retry} retrying={i.retrying} />
  if (i.fromImport === 0 && i.elsewhere === 0) return <EmptyState size="sm" icon={TriangleAlert} tone="success" title="No data issues are open" />
  if (i.fromImport === 0)
    return (
      <EmptyState
        size="sm"
        icon={TriangleAlert}
        tone="success"
        title="None of the open data issues came from the import"
        body={`${plural(i.elsewhere, 'data issue')} from other checks ${i.elsewhere === 1 ? 'is' : 'are'} open; the register lists ${i.elsewhere === 1 ? 'it' : 'them'}.`}
        action={
          <GlassButton size="sm" variant="secondary" icon={ArrowRight} iconPosition="end" onClick={i.openAll} data-testid="corrections-issues-open-all">
            Open the register
          </GlassButton>
        }
      />
    )
  return (
    <GlassCard
      title="Data issues from the import"
      subtitle={`${plural(i.fromImport, 'open issue')} of ${plural(i.kinds.length, 'kind')}. Each is put right, or waived with a reason, in the register.`}
      actions={
        <GlassButton size="sm" variant="secondary" icon={ArrowRight} iconPosition="end" onClick={() => i.openRegister()} data-print="hide" data-testid="corrections-issues-open-import">
          Open the register
        </GlassButton>
      }
      data-testid="corrections-issues"
    >
      <GlassTable caption="Open data issues from the import, by kind" columns={columnsOf(i)} rows={i.kinds} rowKey={(k) => k.kind} dense />
      {i.elsewhere > 0 && (
        <p className="mt-3 text-[13px] leading-5 text-fg-muted">
          {`${plural(i.elsewhere, 'more open issue')} came from other checks; the register lists ${i.elsewhere === 1 ? 'it' : 'them'} too.`}
        </p>
      )}
    </GlassCard>
  )
}

function columnsOf(i: IssuesTabReady): Column<IssueKindCount>[] {
  return [
    { id: 'kind', header: 'Kind', sortValue: (k) => k.label, cell: (k) => <span className="text-fg">{k.label}</span> },
    { id: 'count', header: 'Open', width: '6rem', align: 'end', sortValue: (k) => k.count, cell: (k) => <span className="tabular">{formatCount(k.count)}</span> },
    {
      id: 'open',
      header: <VisuallyHidden>Actions</VisuallyHidden>,
      width: '12rem',
      align: 'end',
      cell: (k) => (
        <GlassButton size="sm" variant="ghost" icon={ArrowRight} iconPosition="end" onClick={() => i.openRegister(k.kind)} aria-label={`Open the register: ${k.label}`} data-print="hide" data-testid={`corrections-issues-kind-${k.kind}`}>
          Open the register
        </GlassButton>
      )
    }
  ]
}
