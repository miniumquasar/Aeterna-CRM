/**
 * Data issues: everything in the data that needs a person's look, raised by
 * the reference checks, imports and the other parts of the app; the most
 * serious first; narrowed by view (open, everything, resolved, waived),
 * severity, source and words; worked through one at a time, or many with
 * the tick boxes. The route accepts { view, severity, source, search,
 * clientId }. Owned by the aml domain.
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { CircleCheck, CircleHelp, ShieldX, Timer, TriangleAlert, X } from 'lucide-react'
import {
  ISSUE_SEVERITIES,
  ISSUE_SEVERITY_LABELS,
  ISSUE_VIEWS,
  ISSUE_VIEW_LABELS,
  type DataIssue,
  type IssueSeverity,
  type IssueView
} from '@shared/contracts/aml'
import { EmptyState, GlassButton, GlassCard, LoadProblem, PageHeader, SearchInput, Segmented, Select, StatTile, type RowKey } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { IssueDialog } from '@renderer/screens/aml/IssueDialog'
import { BulkBar, IssuesTable, useIssueActions } from '@renderer/screens/aml/IssuesTable'

const VIEW_OPTIONS = ISSUE_VIEWS.map((v) => ({ value: v, label: ISSUE_VIEW_LABELS[v] }))
const SEVERITY_OPTIONS = ISSUE_SEVERITIES.map((s) => ({ value: s, label: ISSUE_SEVERITY_LABELS[s] }))
const isView = (v: unknown): v is IssueView => typeof v === 'string' && (ISSUE_VIEWS as readonly string[]).includes(v)
const isSeverity = (v: unknown): v is IssueSeverity => typeof v === 'string' && (ISSUE_SEVERITIES as readonly string[]).includes(v)

export default function IssuesScreen({ params }: ScreenProps): JSX.Element {
  const [view, setView] = useState<IssueView>(isView(params.view) ? params.view : 'open')
  const [severity, setSeverity] = useState<IssueSeverity | ''>(isSeverity(params.severity) ? params.severity : '')
  const [source, setSource] = useState(typeof params.source === 'string' ? params.source : '')
  const [search, setSearch] = useState(typeof params.search === 'string' ? params.search : '')
  const clientId = typeof params.clientId === 'number' && params.clientId > 0 ? params.clientId : null
  const [selected, setSelected] = useState<Set<RowKey>>(new Set())
  const [open, setOpen] = useState<DataIssue | null>(null)
  const query = useDebounced(search.trim(), 150)
  const list = useApiQuery('issues.list', { view, severity: severity || null, source: source || null, search: query, clientId }, { placeholderData: keepPreviousData })
  const summary = useApiQuery('issues.summary', undefined)
  const actions = useIssueActions()
  const data = list.data
  const filtered = view !== 'open' || severity !== '' || source !== '' || query !== '' || clientId !== null
  const clear = (): void => {
    setView('open')
    setSeverity('')
    setSource('')
    setSearch('')
    setSelected(new Set())
    if (clientId !== null) navigate('issues', {}, { replace: true })
  }
  const s = summary.data
  const subtitle = s ? `${s.open + s.inProgress === 0 ? 'Nothing open' : `${plural(s.open + s.inProgress, 'issue')} open`}${s.needFixing ? ` · ${formatCount(s.needFixing)} need${s.needFixing === 1 ? 's' : ''} fixing` : ''}` : 'Things in the data that need a look'
  const shownClient = clientId !== null ? data?.rows[0]?.client?.name : null

  const dialog = open && <IssueDialog issue={open} onClose={() => setOpen(null)} />

  if (list.isError && !data) {
    return (
      <>
        <PageHeader title="Data issues" subtitle={subtitle} icon={TriangleAlert} />
        <LoadProblem title="The issues couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
      </>
    )
  }

  const nothingAtAll = data && data.total === 0 && !filtered && Object.values(data.facets.status).every((n) => n === 0)
  if (nothingAtAll) {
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
      <PageHeader title="Data issues" subtitle={subtitle} icon={TriangleAlert}>
        {summary.isError && !s ? (
          <GlassCard data-print="hide">
            <LoadProblem size="sm" title="The totals couldn’t be worked out" error={summary.error} onRetry={() => void summary.refetch()} retrying={summary.isFetching} />
          </GlassCard>
        ) : (
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-print="hide">
            <StatTile label="Open" value={formatCount(s?.open, '0')} hint="Not yet picked up" icon={CircleHelp} tone={(s?.open ?? 0) > 0 ? 'warning' : 'neutral'} loading={!s} onClick={() => setView('open')} />
            <StatTile label="In progress" value={formatCount(s?.inProgress, '0')} hint="Someone is on it" icon={Timer} tone={(s?.inProgress ?? 0) > 0 ? 'info' : 'neutral'} loading={!s} onClick={() => setView('open')} />
            <StatTile
              label="Need fixing"
              value={formatCount(s?.needFixing, '0')}
              hint="Open, marked as errors"
              icon={ShieldX}
              tone={(s?.needFixing ?? 0) > 0 ? 'danger' : 'neutral'}
              loading={!s}
              onClick={() => {
                setView('open')
                setSeverity('error')
              }}
            />
            <StatTile label="Resolved this month" value={formatCount(s?.resolvedRecently, '0')} hint={`${formatCount(s?.waived, '0')} waived in all`} icon={CircleCheck} tone={(s?.resolvedRecently ?? 0) > 0 ? 'success' : 'neutral'} loading={!s} onClick={() => setView('resolved')} />
          </div>
        )}
      </PageHeader>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3" data-print="hide">
          <div className="min-w-[16rem] flex-1">
            <SearchInput value={search} onChange={setSearch} label="Search issues" placeholder="Words, a client, a field" />
          </div>
          <Segmented label="Which issues" value={view} onChange={(v) => {
            setView(v)
            setSelected(new Set())
          }} options={VIEW_OPTIONS} size="sm" />
        </div>
        <div className="flex flex-wrap items-center gap-2" data-print="hide">
          <Select size="sm" aria-label="Severity" value={severity} placeholder="Any severity" options={SEVERITY_OPTIONS} onChange={setSeverity} className="w-44" />
          {(data?.facets.sources.length ?? 0) > 0 && (
            <Select size="sm" aria-label="Source" value={source} placeholder="Any source" options={(data?.facets.sources ?? []).map((x) => ({ value: x.source, label: `${x.label} (${formatCount(x.count)})` }))} onChange={setSource} className="w-56" />
          )}
          {shownClient && <span className="text-[13px] text-fg-muted">Issues for {shownClient}</span>}
          {filtered && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
              Clear
            </GlassButton>
          )}
        </div>
        <BulkBar selected={selected} onClear={() => setSelected(new Set())} actions={actions} />
        <IssuesTable
          caption="Data issues"
          rows={data?.rows ?? []}
          loading={list.isPending}
          selected={selected}
          onSelectionChange={setSelected}
          onOpen={setOpen}
          empty={
            filtered
              ? { title: 'Nothing matches', body: 'No issue matches the view, search and filters.', action: <GlassButton onClick={clear}>Clear the search and filters</GlassButton> }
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
