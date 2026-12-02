/**
 * The client file's Issues tab, drawn: the data issues about this client
 * with the count still open, the view (open, everything, resolved, waived),
 * the bulk bar for the ticked ones, the table with its empty states, and the
 * issue dialog, given the table's rows to work down (P5.36); or the quiet
 * empty state for a client with no issue at all.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useClientIssuesTab(). Owned by the aml domain.
 */
import { CircleCheck } from 'lucide-react'
import { ISSUE_VIEWS, ISSUE_VIEW_LABELS } from '@shared/domain/aml'
import { GlassCard, Segmented } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { IssueDialog } from '@renderer/screens/aml/IssueDialog'
import { BulkBar, IssuesTable } from '@renderer/screens/aml/IssuesTable'
import type { ClientIssuesTabReady } from './useClientIssuesTab'

const VIEW_OPTIONS = ISSUE_VIEWS.map((v) => ({ value: v, label: ISSUE_VIEW_LABELS[v] }))

export function ClientIssuesTabView(t: ClientIssuesTabReady): JSX.Element {
  if (t.nothingAtAll) {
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
        subtitle={t.openCount === 0 ? 'Nothing open' : `${plural(t.openCount, 'issue')} open`}
        actions={<Segmented label="Which issues" value={t.view} onChange={t.chooseView} options={VIEW_OPTIONS} size="sm" />}
        padding="sm"
      >
        <div className="flex flex-col gap-3">
          <BulkBar selected={t.selected} onClear={t.clearSelection} actions={t.actions} />
          <IssuesTable
            caption="This client’s data issues"
            rows={t.rows}
            loading={false}
            selected={t.selected}
            onSelectionChange={t.setSelected}
            onOpen={t.setOpenIssue}
            showClient={false}
            empty={
              t.view === 'open'
                ? { title: 'Nothing open', body: 'Every issue about this client is resolved or waived.', allDone: true }
                : { title: `Nothing ${ISSUE_VIEW_LABELS[t.view].toLowerCase()}`, body: 'No issue about this client is in this view.' }
            }
          />
        </div>
      </GlassCard>
      {t.openIssue && <IssueDialog issue={t.openIssue} issues={t.rows} onClose={() => t.setOpenIssue(null)} />}
    </div>
  )
}
