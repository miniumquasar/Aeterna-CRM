/**
 * Data issues: state and actions for IssuesScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the aml domain.
 *
 * The channels:
 *  - `issues.list`: the issues in the chosen view, severity, source, kind
 *    and words (and for one client, when the route names one), with the
 *    counts for the filters; the previous page stays while the next loads;
 *  - `issues.summary`: the header's line and its four totals.
 *
 * Also here: the filters, read once from the route ({ view, severity,
 * source, kind, search, clientId }); the tick boxes; the issue the dialog is
 * open on; Clear, which also takes a client off the route; and the bulk
 * actions from useIssueActions(), whose changes invalidate through
 * ISSUE_QUERIES, given the list's filters and total so that the bulk bar
 * offers All N matching… with nothing ticked (`issues.setStatus` with the
 * query, counted first with `preview: true`).
 *
 *   const s = useIssuesScreen(params)
 *   <IssuesScreenView {...s} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { DataIssue, IssueList, IssueListQuery, IssueSeverity, IssueSummary, IssueView } from '@shared/contracts/aml'
import { ISSUE_SEVERITIES, ISSUE_VIEWS } from '@shared/domain/aml'
import type { RowKey } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useIssueActions, type IssueActions } from '@renderer/screens/aml/IssuesTable'

const isView = (v: unknown): v is IssueView => typeof v === 'string' && (ISSUE_VIEWS as readonly string[]).includes(v)
const isSeverity = (v: unknown): v is IssueSeverity => typeof v === 'string' && (ISSUE_SEVERITIES as readonly string[]).includes(v)

/** A read that failed, with its error and a way to ask again. */
export interface IssuesProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

export interface IssuesScreenState {
  view: IssueView
  /** Changes the view and clears the tick boxes. */
  chooseView: (v: IssueView) => void
  severity: IssueSeverity | ''
  setSeverity: (s: IssueSeverity | '') => void
  source: string
  setSource: (s: string) => void
  /** One kind of problem, as stored ('conflicting_value'), or '' for any. */
  kind: string
  setKind: (k: string) => void
  /** The search as typed. */
  search: string
  setSearch: (s: string) => void
  /** The list as last read, if any. */
  data: IssueList | undefined
  /** The first read of the list is still on its way. */
  loading: boolean
  /** The list couldn't be read and there is nothing to show. */
  problem: IssuesProblem | null
  /** The totals as last read, if any. */
  summary: IssueSummary | undefined
  /** The totals couldn't be worked out and there is nothing to show. */
  summaryProblem: IssuesProblem | null
  /** The header's line. */
  subtitle: string
  /** Nothing at all has ever been raised: no issue in any state, and no filter on. */
  nothingAtAll: boolean
  /** A view, filter, search or client narrows the list. */
  filtered: boolean
  /** The client the list is narrowed to, by name, when the route names one. */
  shownClient: string | null
  /** The source filter's options, with their counts. */
  sourceOptions: { value: string; label: string }[]
  /** The kind filter's options, in words, with their counts (the chosen kind always among them). */
  kindOptions: { value: string; label: string }[]
  /** Puts the view back to Open, takes every filter off and clears the tick boxes. */
  clear: () => void
  /** The totals' links: open ones, the open errors, and the resolved ones. */
  showOpen: () => void
  showNeedFixing: () => void
  showResolved: () => void
  selected: Set<RowKey>
  setSelected: (s: Set<RowKey>) => void
  clearSelection: () => void
  actions: IssueActions
  /** The issue the dialog is open on. */
  openIssue: DataIssue | null
  setOpenIssue: (i: DataIssue | null) => void
}

export function useIssuesScreen(params: RouteParams): IssuesScreenState {
  const [view, setView] = useState<IssueView>(isView(params.view) ? params.view : 'open')
  const [severity, setSeverity] = useState<IssueSeverity | ''>(isSeverity(params.severity) ? params.severity : '')
  const [source, setSource] = useState(typeof params.source === 'string' ? params.source : '')
  const [kind, setKind] = useState(typeof params.kind === 'string' ? params.kind : '')
  const [search, setSearch] = useState(typeof params.search === 'string' ? params.search : '')
  const clientId = typeof params.clientId === 'number' && params.clientId > 0 ? params.clientId : null
  const [selected, setSelected] = useState<Set<RowKey>>(new Set())
  const [openIssue, setOpenIssue] = useState<DataIssue | null>(null)
  const query = useDebounced(search.trim(), 150)
  const listQuery: IssueListQuery = { view, severity: severity || null, source: source || null, kind: kind || null, search: query, clientId }
  const list = useApiQuery('issues.list', listQuery, { placeholderData: keepPreviousData })
  const summary = useApiQuery('issues.summary', undefined)
  const data = list.data
  // Every matching issue at once, once the list for these filters has come (not the previous one kept while it loads).
  const actions = useIssueActions(data && !list.isPlaceholderData ? { query: listQuery, total: data.total } : null)
  const s = summary.data
  const filtered = view !== 'open' || severity !== '' || source !== '' || kind !== '' || query !== '' || clientId !== null

  return {
    view,
    chooseView: (v) => {
      setView(v)
      setSelected(new Set())
    },
    severity,
    setSeverity,
    source,
    setSource,
    kind,
    setKind,
    search,
    setSearch,
    data,
    loading: list.isPending,
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    summary: s,
    summaryProblem: summary.isError && !s ? { error: summary.error, retry: () => void summary.refetch(), retrying: summary.isFetching } : null,
    subtitle: s
      ? `${s.open + s.inProgress === 0 ? 'Nothing open' : `${plural(s.open + s.inProgress, 'issue')} open`}${s.needFixing ? ` · ${formatCount(s.needFixing)} need${s.needFixing === 1 ? 's' : ''} fixing` : ''}`
      : 'Things in the data that need a look',
    nothingAtAll: !!data && data.total === 0 && !filtered && Object.values(data.facets.status).every((n) => n === 0),
    filtered,
    shownClient: clientId !== null ? (data?.rows[0]?.client?.name ?? null) : null,
    sourceOptions: (data?.facets.sources ?? []).map((x) => ({ value: x.source, label: `${x.label} (${formatCount(x.count)})` })),
    kindOptions: (data?.facets.kinds ?? []).map((x) => ({ value: x.kind, label: `${x.label} (${formatCount(x.count)})` })),
    clear: () => {
      setView('open')
      setSeverity('')
      setSource('')
      setKind('')
      setSearch('')
      setSelected(new Set())
      if (clientId !== null) navigate('issues', {}, { replace: true })
    },
    showOpen: () => setView('open'),
    showNeedFixing: () => {
      setView('open')
      setSeverity('error')
    },
    showResolved: () => setView('resolved'),
    selected,
    setSelected,
    clearSelection: () => setSelected(new Set()),
    actions,
    openIssue,
    setOpenIssue
  }
}
