/**
 * Deadlines: state and actions for DeadlinesScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the compliance domain.
 *
 * The channels:
 *  - `deadlines.list`: the deadlines in the chosen view, due window, kind,
 *    whose and search, with the counts for the chips; read a second time for
 *    the overdue ones while the window leaves them out, so they show in their
 *    own section above the list (C6.14b);
 *  - `deadlines.summary`: what the header's line says, and whether nothing is
 *    open at all.
 *
 * Also here: a link that opens the list filtered ({ due, kind, assignee,
 * search, view }, read once and then taken off the route), the `/` shortcut
 * to the search, the deadline dialog's open state, the Health check from
 * useDeadlineHealth() (C6.18b), and where the header's buttons go. The
 * filters themselves live in deadlinesState.ts, so coming back from a client
 * file finds the list as it was.
 *
 *   const s = useDeadlinesScreen(params)
 *   <DeadlinesScreenView {...s} />
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { DEFAULT_DUE_WINDOW, DUE_WINDOW_LABELS, type DeadlineAssigneeFilter, type DeadlineFacets, type DeadlineRow, type DueWindow } from '@shared/contracts/compliance'
import type { DeadlineKind } from '@shared/domain/deadlines'
import { roleAtLeast } from '@shared/domain/roles'
import { dialogOpen } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount } from '@renderer/lib/format'
import { useDebounced, useHotkey } from '@renderer/lib/hooks'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import type { DeadlineDialogMode } from './useDeadlineDialog'
import { stateFromParams, useDeadlinesState } from './deadlinesState'
import { useDeadlineHealth, type DeadlineHealthState } from './health/useDeadlineHealth'

/** Where an empty window's button goes: a wider window (from Later, every open one), and from Overdue the default one, the next 90 days. */
export const NEXT_WINDOW: Record<DueWindow, DueWindow> = { overdue: DEFAULT_DUE_WINDOW, week: 'month', month: 'quarter', quarter: 'all', later: 'all', all: 'all' }

/** The windows that leave the overdue rows out, so the screen shows them in their own section above the list (C6.14). */
const OVERDUE_ABOVE: ReadonlySet<DueWindow> = new Set(['week', 'month', 'quarter'])

/** The deadline the dialog is open on, and which of its forms. */
export interface OpenDeadline {
  deadline: DeadlineRow
  mode: DeadlineDialogMode
}

export interface DeadlinesScreenState {
  /** Managers and partners: the Unassigned chip and the Looked after by list. */
  manager: boolean
  view: 'open' | 'done'
  due: DueWindow
  kind: DeadlineKind | null
  assignee: DeadlineAssigneeFilter | null
  /** The search as typed. */
  search: string
  /** The search as sent, trimmed and settled. */
  query: string
  setView: (view: 'open' | 'done') => void
  setDue: (due: DueWindow) => void
  setKind: (kind: DeadlineKind | null) => void
  setAssignee: (assignee: DeadlineAssigneeFilter | null) => void
  setSearch: (search: string) => void
  /** Clears the search and the kind and whose filters (the view and window stay). */
  clear: () => void
  /** The search box, which `/` focuses. */
  searchBox: RefObject<HTMLInputElement>
  /** The header's line under the title. */
  subtitle: string
  /** The counts for the due window, kind and whose chips, once the list has come. */
  facets: DeadlineFacets | undefined
  /** A search, kind or whose filter is set. */
  filtered: boolean
  /** The list couldn't be loaded and nothing is shown yet. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** Nothing is open at all, with no filter set: the screen's own empty state. */
  nothingOpen: boolean
  /** The list's rows, how many it found in all, and whether it is still on its way. */
  rows: DeadlineRow[]
  total: number
  loading: boolean
  /** Today in the UK, as the list was worked out. */
  today: string
  /** The overdue rows shown above the list (empty unless the window leaves them out). */
  overdueRows: DeadlineRow[]
  overdueTotal: number
  overdueToday: string
  /** Where an empty window's button goes. */
  nextWindow: DueWindow
  /** The deadline the dialog is open on, or null. */
  open: OpenDeadline | null
  openDeadline: (deadline: DeadlineRow, mode: DeadlineDialogMode) => void
  closeDeadline: () => void
  /** The Health check (managers and partners). */
  health: DeadlineHealthState
  openClients: () => void
  openHmrc: () => void
}

export function useDeadlinesScreen(params: RouteParams): DeadlinesScreenState {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const state = useDeadlinesState()
  const { view, due, kind, assignee, search } = state
  const query = useDebounced(search.trim(), 150)
  const searchBox = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState<OpenDeadline | null>(null)
  const health = useDeadlineHealth()

  // A link may open the list filtered (Home's "overdue", a notification, "my deadlines").
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const next = stateFromParams(JSON.parse(paramsKey) as RouteParams)
    if (!next) return
    useDeadlinesState.getState().set(next)
    navigate('deadlines', {}, { replace: true })
  }, [paramsKey])

  useHotkey('/', (e) => {
    if (dialogOpen()) return
    e.preventDefault()
    searchBox.current?.focus()
  })

  const list = useApiQuery('deadlines.list', { view, due, kind, assignee, search: query }, { placeholderData: keepPreviousData })
  const overdueAbove = view === 'open' && OVERDUE_ABOVE.has(due)
  const overdue = useApiQuery('deadlines.list', { view: 'open', due: 'overdue', kind, assignee, search: query }, { enabled: overdueAbove, placeholderData: keepPreviousData })
  const overdueRows = overdueAbove ? (overdue.data?.rows ?? []) : []
  const summary = useApiQuery('deadlines.summary', undefined)
  const data = list.data
  const facets = data?.facets
  const filtered = kind !== null || assignee !== null || query !== ''

  const s = summary.data
  const nothingOpenAtAll = !!s && s.overdue === 0 && !s.next
  const subtitle = s
    ? nothingOpenAtAll
      ? manager
        ? 'Worked out from each client’s services, dates and registers'
        : 'Your clients’ deadlines, worked out from their services and dates'
      : facets
        ? [facets.due.overdue ? `${formatCount(facets.due.overdue)} overdue` : 'Nothing overdue', `${formatCount(facets.due[DEFAULT_DUE_WINDOW])} due in the ${DUE_WINDOW_LABELS[DEFAULT_DUE_WINDOW].toLowerCase()}`].join(' · ')
        : 'Every open statutory deadline, overdue first'
    : 'Every open statutory deadline, overdue first'

  return {
    manager,
    view,
    due,
    kind,
    assignee,
    search,
    query,
    setView: (v) => state.set({ view: v }),
    setDue: (d) => state.set({ due: d }),
    setKind: (k) => state.set({ kind: k }),
    setAssignee: (a) => state.set({ assignee: a }),
    setSearch: (v) => state.set({ search: v }),
    clear: () => state.set({ kind: null, assignee: null, search: '' }),
    searchBox,
    subtitle,
    facets,
    filtered,
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    nothingOpen: !!data && view === 'open' && nothingOpenAtAll && !filtered,
    rows: data?.rows ?? [],
    total: data?.total ?? 0,
    loading: list.isPending,
    today: data?.today ?? s?.today ?? '',
    overdueRows,
    overdueTotal: overdue.data?.total ?? overdueRows.length,
    overdueToday: overdue.data?.today ?? data?.today ?? s?.today ?? '',
    nextWindow: NEXT_WINDOW[due],
    open,
    openDeadline: (deadline, mode) => setOpen({ deadline, mode }),
    closeDeadline: () => setOpen(null),
    health,
    openClients: () => navigate('clients'),
    openHmrc: () => navigate('hmrc')
  }
}
