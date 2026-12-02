/**
 * Data issues, drawn: the header with its line and four totals (each a link
 * to the list narrowed), the search, the view, severity, source and kind
 * filters, the bulk bar, the list with its empty states, and the issue
 * dialog, given the list's rows to work down (P5.36); or the screen's load
 * problem, or the welcome when nothing has ever been raised.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useIssuesScreen(). Owned by the aml domain.
 */
import { CircleCheck, CircleHelp, ShieldX, Timer, TriangleAlert, X } from 'lucide-react'
import { ISSUE_SEVERITIES, ISSUE_SEVERITY_LABELS, ISSUE_VIEWS, ISSUE_VIEW_LABELS } from '@shared/domain/aml'
import { EmptyState, GlassButton, GlassCard, LoadProblem, PageHeader, SearchInput, Segmented, Select, StatTile } from '@renderer/components/ui'
import { formatCount, plural } from '@renderer/lib/format'
import { IssueDialog } from '@renderer/screens/aml/IssueDialog'
import { BulkBar, IssuesTable } from '@renderer/screens/aml/IssuesTable'
import type { IssuesScreenState } from './useIssuesScreen'

const VIEW_OPTIONS = ISSUE_VIEWS.map((v) => ({ value: v, label: ISSUE_VIEW_LABELS[v] }))
const SEVERITY_OPTIONS = ISSUE_SEVERITIES.map((s) => ({ value: s, label: ISSUE_SEVERITY_LABELS[s] }))

export function IssuesScreenView(s: IssuesScreenState): JSX.Element {
  const { data, summary: t, filtered } = s
  const dialog = s.openIssue && <IssueDialog issue={s.openIssue} issues={data?.rows} onClose={() => s.setOpenIssue(null)} />

  if (s.problem) {
    return (
      <>
        <PageHeader title="Data issues" subtitle={s.subtitle} icon={TriangleAlert} />
        <LoadProblem title="The issues couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
      </>
    )
  }

  if (s.nothingAtAll) {
    return (
      <>
        <PageHeader title="Data issues" subtitle="Nothing needs a look" icon={TriangleAlert} />
        <EmptyState
          icon={CircleCheck}
          tone="success"
          title="No data issues"
          body="References that fail their check, import findings and anything else that needs a person’s look will appear here, with the record each concerns and where to put it right."
        />
      </>
    )
  }

  return (
    <>
      <PageHeader title="Data issues" subtitle={s.subtitle} icon={TriangleAlert}>
        {s.summaryProblem ? (
          <GlassCard data-print="hide">
            <LoadProblem size="sm" title="The totals couldn’t be worked out" error={s.summaryProblem.error} onRetry={s.summaryProblem.retry} retrying={s.summaryProblem.retrying} />
          </GlassCard>
        ) : (
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-print="hide">
            <StatTile label="Open" value={formatCount(t?.open, '0')} hint="Not yet picked up" icon={CircleHelp} tone={(t?.open ?? 0) > 0 ? 'warning' : 'neutral'} loading={!t} onClick={s.showOpen} />
            <StatTile label="In progress" value={formatCount(t?.inProgress, '0')} hint="Someone is on it" icon={Timer} tone={(t?.inProgress ?? 0) > 0 ? 'info' : 'neutral'} loading={!t} onClick={s.showOpen} />
            <StatTile label="Need fixing" value={formatCount(t?.needFixing, '0')} hint="Open, marked as errors" icon={ShieldX} tone={(t?.needFixing ?? 0) > 0 ? 'danger' : 'neutral'} loading={!t} onClick={s.showNeedFixing} />
            <StatTile label="Resolved this month" value={formatCount(t?.resolvedRecently, '0')} hint={`${formatCount(t?.waived, '0')} waived in all`} icon={CircleCheck} tone={(t?.resolvedRecently ?? 0) > 0 ? 'success' : 'neutral'} loading={!t} onClick={s.showResolved} />
          </div>
        )}
      </PageHeader>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3" data-print="hide">
          <div className="min-w-[16rem] flex-1">
            <SearchInput value={s.search} onChange={s.setSearch} label="Search issues" placeholder="Words, a client, a field" />
          </div>
          <Segmented label="Which issues" value={s.view} onChange={s.chooseView} options={VIEW_OPTIONS} size="sm" />
        </div>
        <div className="flex flex-wrap items-center gap-2" data-print="hide">
          <Select size="sm" aria-label="Severity" value={s.severity} placeholder="Any severity" options={SEVERITY_OPTIONS} onChange={s.setSeverity} className="w-44" />
          {s.sourceOptions.length > 0 && <Select size="sm" aria-label="Source" value={s.source} placeholder="Any source" options={s.sourceOptions} onChange={s.setSource} className="w-56" />}
          {s.kindOptions.length > 0 && <Select size="sm" aria-label="Kind" value={s.kind} placeholder="Any kind" options={s.kindOptions} onChange={s.setKind} className="w-72 max-w-full" />}
          {s.shownClient && <span className="text-[13px] text-fg-muted">Issues for {s.shownClient}</span>}
          {filtered && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
              Clear
            </GlassButton>
          )}
        </div>
        <BulkBar selected={s.selected} onClear={s.clearSelection} actions={s.actions} />
        <IssuesTable
          caption="Data issues"
          rows={data?.rows ?? []}
          loading={s.loading}
          selected={s.selected}
          onSelectionChange={s.setSelected}
          onOpen={s.setOpenIssue}
          empty={
            filtered
              ? { title: 'Nothing matches', body: 'No issue matches the view, search and filters.', action: <GlassButton onClick={s.clear}>Clear the search and filters</GlassButton> }
              : { title: 'Nothing open', body: 'Every issue is resolved or waived. Resolved and waived ones are under their own views.', allDone: true }
          }
        />
        {data && data.total > data.rows.length && (
          <p className="text-[13px] text-fg-muted">
            Showing the first {formatCount(data.rows.length)} of {plural(data.total, 'issue')}. Narrow the list with the search or the filters.
          </p>
        )}
      </div>
      {dialog}
    </>
  )
}
