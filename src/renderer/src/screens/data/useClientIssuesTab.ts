/**
 * The client file's Issues tab: state and actions for ClientIssuesTabView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * aml domain.
 *
 * The tab's one query, `issues.list` for the client in the chosen view (open
 * ones first; everything, resolved or waived), with a problem and Try again
 * while it can't be read; each view is read afresh, so the tab is loading
 * again while the next one comes. The tab changes nothing itself: the bulk
 * actions come from useIssueActions() and the issue dialog saves its own
 * note, both invalidating through ISSUE_QUERIES, so nothing invalidates here.
 *
 * Also here: the view, whose change clears the tick boxes; the tick boxes;
 * the issue the dialog is open on; how many are still open (open and in
 * progress); and whether the client has any issue at all, in any state.
 *
 *   const t = useClientIssuesTab(clientId)
 *   if (t.state === 'ready') <ClientIssuesTabView {...t} />
 */
import { useState } from 'react'
import type { DataIssue, IssueView } from '@shared/contracts/aml'
import type { RowKey } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useIssueActions, type IssueActions } from '@renderer/screens/aml/IssuesTable'

/** What ClientIssuesTabView draws, and what it calls back, once the issues have come. */
export interface ClientIssuesTabReady {
  state: 'ready'
  view: IssueView
  /** Changes the view and clears the tick boxes. */
  chooseView: (v: IssueView) => void
  /** The client's issues in the view, most serious first, then newest. */
  rows: DataIssue[]
  /** How many of the client's issues are still open: open and in progress. */
  openCount: number
  /** The client has no issue in any state, so the tab shows the quiet empty state. */
  nothingAtAll: boolean
  selected: Set<RowKey>
  setSelected: (s: Set<RowKey>) => void
  clearSelection: () => void
  actions: IssueActions
  /** The issue the dialog is open on, or null when it is closed. */
  openIssue: DataIssue | null
  setOpenIssue: (i: DataIssue | null) => void
}

export type ClientIssuesTabState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | ClientIssuesTabReady

export function useClientIssuesTab(clientId: number): ClientIssuesTabState {
  const [view, setView] = useState<IssueView>('open')
  const [selected, setSelected] = useState<Set<RowKey>>(new Set())
  const [openIssue, setOpenIssue] = useState<DataIssue | null>(null)
  const q = useApiQuery('issues.list', { clientId, view })
  const actions = useIssueActions()

  if (q.isError) return { state: 'error', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
  if (!q.data) return { state: 'loading' }
  const { rows, facets } = q.data

  return {
    state: 'ready',
    view,
    chooseView: (v) => {
      setView(v)
      setSelected(new Set())
    },
    rows,
    openCount: facets.status.open + facets.status.in_progress,
    nothingAtAll: !Object.values(facets.status).some((n) => n > 0),
    selected,
    setSelected,
    clearSelection: () => setSelected(new Set()),
    actions,
    openIssue,
    setOpenIssue
  }
}
