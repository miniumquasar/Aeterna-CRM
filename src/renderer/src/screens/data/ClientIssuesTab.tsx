/**
 * The client file's Issues tab: the data issues about this client, open
 * ones first, worked through one at a time (the dialog moves down the list,
 * P5.36) or many with the tick boxes. Owned by the aml domain.
 */
import { useState } from 'react'
import { CircleCheck } from 'lucide-react'
import { ISSUE_VIEWS, ISSUE_VIEW_LABELS, type DataIssue, type IssueView } from '@shared/contracts/aml'
import { GlassCard, Loading, Segmented, type RowKey } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { IssueDialog } from '@renderer/screens/aml/IssueDialog'
import { BulkBar, IssuesTable, useIssueActions } from '@renderer/screens/aml/IssuesTable'

const VIEW_OPTIONS = ISSUE_VIEWS.map((v) => ({ value: v, label: ISSUE_VIEW_LABELS[v] }))

export default function ClientIssuesTab({ clientId }: ClientFileTabProps): JSX.Element {
  const [view, setView] = useState<IssueView>('open')
  const [selected, setSelected] = useState<Set<RowKey>>(new Set())
  const [open, setOpen] = useState<DataIssue | null>(null)
  const q = useApiQuery('issues.list', { clientId, view })
  const actions = useIssueActions()

  if (q.isError) return <ClientProblem error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} what="The issues" />
  if (!q.data) return <Loading label="Loading the issues…" />
  const d = q.data
  const openCount = d.facets.status.open + d.facets.status.in_progress
  const anyAtAll = Object.values(d.facets.status).some((n) => n > 0)

  if (!anyAtAll) {
    return (
      <GlassCard title="Data issues">
        <QuietEmpty icon={CircleCheck} title="No data issues for this client" body="References that fail their check and anything else that needs a look appear here, with where to put it right." />
      </GlassCard>
    )
  }

  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <GlassCard
        title="Data issues"
        subtitle={openCount === 0 ? 'Nothing open' : `${plural(openCount, 'issue')} open`}
        actions={
          <Segmented
            label="Which issues"
            value={view}
            onChange={(v) => {
              setView(v)
              setSelected(new Set())
            }}
            options={VIEW_OPTIONS}
            size="sm"
          />
        }
        padding="sm"
      >
        <div className="flex flex-col gap-3">
          <BulkBar selected={selected} onClear={() => setSelected(new Set())} actions={actions} />
          <IssuesTable
            caption="This client’s data issues"
            rows={d.rows}
            loading={false}
            selected={selected}
            onSelectionChange={setSelected}
            onOpen={setOpen}
            showClient={false}
            empty={view === 'open' ? { title: 'Nothing open', body: 'Every issue about this client is resolved or waived.', allDone: true } : { title: `Nothing ${ISSUE_VIEW_LABELS[view].toLowerCase()}`, body: 'No issue about this client is in this view.' }}
          />
        </div>
      </GlassCard>
      {open && <IssueDialog issue={open} issues={d.rows} onClose={() => setOpen(null)} />}
    </div>
  )
}
