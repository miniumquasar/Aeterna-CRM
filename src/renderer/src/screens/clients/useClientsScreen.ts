/**
 * Clients: state and actions for ClientsScreenView.tsx, which draws what this
 * returns (03_UI_Spec §7.1, OD-2 strict). Owned by the clients domain.
 *
 * The channels:
 *  - `clients.list`: the page of clients in the chosen view, search, filters,
 *    sort and page size, with the counts for the view switch; read a second
 *    time for everyone (`view: 'all'`, one row), for the header's line and
 *    to know whether there are no clients at all;
 *  - `clients.filterOptions`: who may be chosen to look after a client, the
 *    services clients have, and whether the person may assign or paste a list;
 *  - `clients.assign` and `clients.setStatus`: the ticked clients given to
 *    someone or marked with a status, each after asking first, invalidating
 *    through CLIENT_QUERIES;
 *  - `clients.matchingIds`: every client matching the search and filters,
 *    for Tick all.
 *
 * Also here: a link that opens the list filtered ({ assignee, status, type,
 * service, view, search }, read once and then taken off the route), the `/`
 * and N shortcuts, ↓ from the search box to the first row, the order the main
 * process sorted the rows in, the pages, whether Quick add or Paste a list is
 * open, and where the buttons go. The view, search, filters, sort, page and
 * ticks themselves live in listState.ts, so coming back from a client file
 * finds the list as it was.
 *
 *   const s = useClientsScreen(params)
 *   <ClientsScreenView {...s} dialogs={…QuickAddDialog and PasteImportDialog while open…} />
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { ClientListItem, ClientListQuery, ClientSortKey, PersonRef } from '@shared/contracts/clients'
import { CLIENT_STATUS_LABELS, isClientStatus, isNoLongerStatus, type ClientStatus, type ClientView } from '@shared/domain/client-status'
import { isClientType } from '@shared/domain/clients'
import { roleAtLeast } from '@shared/domain/roles'
import { dialogOpen, type RowKey, type SortState } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { call, errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced, useHotkey } from '@renderer/lib/hooks'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { CLIENT_QUERIES } from './kit/ui'
import { NO_FILTERS, filtersActive, useClientList, type ListFilters, type ListState } from './listState'

/** The table's column ids are the list's sort keys. */
const SORTABLE: readonly ClientSortKey[] = ['name', 'code', 'type', 'status', 'assignee', 'yearEnd']

type ListPatch = Partial<Omit<ListState, 'set' | 'reset'>>

/** Which rows the page shows, and where it is among the pages. */
export interface ClientsPagination {
  /** The first and last row shown, counting from 1. */
  from: number
  to: number
  page: number
  pages: number
}

export interface ClientsScreenState {
  view: ClientView
  /** The search as typed. */
  search: string
  /** The search as sent, trimmed and settled. */
  query: string
  filters: ListFilters
  pageSize: number
  /** The view switch's choice; a change of view unticks everything. */
  setView: (view: ClientView) => void
  setSearch: (search: string) => void
  setFilter: <K extends keyof ListFilters>(key: K, value: ListFilters[K]) => void
  /** Clears the search and every filter (the view stays). */
  clear: () => void
  /** Switches to everyone, current and no longer. */
  showEveryone: () => void
  setPageSize: (pageSize: number) => void
  /** The search box, which `/` focuses. */
  searchBox: RefObject<HTMLInputElement>
  /** Round the table, so ↓ from the search box finds its first row. */
  tableArea: RefObject<HTMLDivElement>
  /** On the search box's wrapper: ↓ goes to the first row. */
  fromSearch: (e: KeyboardEvent<HTMLDivElement>) => void
  /** The header's line under the title. */
  subtitle: string
  /** How many match in each view, for the view switch, once the list has come. */
  counts: Record<ClientView, number> | undefined
  /** A search is set. */
  searching: boolean
  /** A filter is set. */
  filtered: boolean
  /** Managers and partners: My clients, Unassigned, Looked after by and Assign to. */
  canAssign: boolean
  /** Managers and partners: Paste a list. */
  canImport: boolean
  /** Who may be chosen to look after a client. */
  people: PersonRef[]
  /** The services clients have, with how many clients each. */
  services: Array<{ key: string; label: string; clients: number }>
  /** The list couldn't be loaded and nothing is shown yet. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** There are no clients at all, with no search or filter set: the screen's own empty state. */
  nobodyYet: boolean
  /** Partners: Import the workbook, while there are no clients. */
  partner: boolean
  /** Members of staff (below manager): their own empty state, as clients are given to them. */
  staff: boolean
  /** The page's rows, in the order the main process sorted them. */
  rows: ClientListItem[]
  /** Clients matching the search and filters in this view. */
  total: number
  /** The list is on its way for the first time. */
  loading: boolean
  /** Null while the list hasn't come or nothing matches. */
  pagination: ClientsPagination | null
  previousPage: () => void
  nextPage: () => void
  /** The table's sort: the one chosen, else by name, or none while searching (relevance). */
  tableSort: SortState | null
  onSort: (next: SortState | null) => void
  /** Every column sorts by the row's place in the order the main process gave. */
  orderValue: (row: ClientListItem) => number
  openClient: (row: ClientListItem) => void
  ticked: ReadonlySet<number>
  setTicked: (keys: ReadonlySet<RowKey>) => void
  untickAll: () => void
  /** Ticks every client matching the search and filters, on every page. */
  tickAll: () => Promise<void>
  /** Asks first, then gives the ticked clients to a person's id, or to nobody ('none'). */
  bulkAssign: (value: string) => Promise<void>
  assigning: boolean
  /** Asks first, then marks the ticked clients with the status. */
  bulkStatus: (status: ClientStatus) => Promise<void>
  changingStatus: boolean
  /** The licence is read-only: nothing can be assigned or changed. */
  readOnly: boolean
  /** Quick add is open. */
  adding: boolean
  startAdding: () => void
  closeAdding: () => void
  /** Paste a list is open. */
  pasting: boolean
  startPasting: () => void
  closePasting: () => void
  openOnboardingGaps: () => void
  openImport: () => void
}

export function useClientsScreen(params: RouteParams): ClientsScreenState {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const state = useClientList()
  const { view, search, filters, sort, page, pageSize, ticked } = state
  const query = useDebounced(search.trim(), 150)
  const searchBox = useRef<HTMLInputElement>(null)
  const tableArea = useRef<HTMLDivElement>(null)
  const [adding, setAdding] = useState(false)
  const [pasting, setPasting] = useState(false)
  const confirm = useConfirm()
  const { readOnly } = useReadOnly()

  // A link may open the list filtered (Home's "my clients", a status, a view).
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const p = JSON.parse(paramsKey) as Record<string, string | number>
    if (Object.keys(p).length === 0) return
    const next: ListFilters = { ...NO_FILTERS }
    if (p.assignee === 'me' || p.assignee === 'unassigned') next.assignee = p.assignee
    else if (typeof p.assignee === 'number') next.assignee = p.assignee
    if (isClientStatus(p.status)) next.status = p.status
    if (isClientType(p.type)) next.type = p.type
    if (typeof p.service === 'string') next.service = p.service
    const v: ClientView = p.view === 'no_longer' || p.view === 'all' ? p.view : 'current'
    useClientList.getState().set({ filters: next, view: v, search: typeof p.search === 'string' ? p.search : '', page: 1, sort: null, ticked: new Set() })
    navigate('clients', {}, { replace: true })
  }, [paramsKey])

  const request: ClientListQuery = { view, search: query, ...filters, sort, page, pageSize }
  const list = useApiQuery('clients.list', request, { placeholderData: keepPreviousData })
  const totals = useApiQuery('clients.list', { view: 'all', pageSize: 1 })
  const options = useApiQuery('clients.filterOptions', undefined)
  const assign = useApiMutation('clients.assign', { invalidates: CLIENT_QUERIES })
  const setStatus = useApiMutation('clients.setStatus', { invalidates: CLIENT_QUERIES })

  const patch = (p: ListPatch): void => state.set({ page: 1, ...p })

  useHotkey('/', (e) => {
    if (dialogOpen()) return
    e.preventDefault()
    searchBox.current?.focus()
  })
  useHotkey('n', (e) => {
    if (dialogOpen() || readOnly) return
    e.preventDefault()
    setAdding(true)
  })

  const data = list.data
  const rows = useMemo(() => data?.rows ?? [], [data])
  const searching = query !== ''
  const filtered = filtersActive(filters) > 0
  const everyone = totals.data?.counts

  // The table keeps the order the main process sorted the rows in.
  const position = useMemo(() => new Map(rows.map((r, i) => [r.id, i])), [rows])
  const tableSort: SortState | null = sort ? { columnId: sort.by, direction: sort.direction } : searching ? null : { columnId: 'name', direction: 'asc' }
  const descending = tableSort?.direction === 'desc'
  const orderValue = (r: ClientListItem): number => {
    const i = position.get(r.id) ?? 0
    return descending ? -i : i
  }

  const onSort = (next: SortState | null): void => {
    if (!next || !SORTABLE.includes(next.columnId as ClientSortKey)) patch({ sort: null })
    else patch({ sort: { by: next.columnId as ClientSortKey, direction: next.direction } })
  }

  const tickedCount = ticked.size
  const total = data?.total ?? 0

  const tickAll = async (): Promise<void> => {
    try {
      const { ids } = await call('clients.matchingIds', { view, search: query, ...filters })
      state.set({ ticked: new Set(ids) })
    } catch (e) {
      toast.error('The matching clients couldn’t be ticked', { description: errorMessage(e) })
    }
  }

  const bulkAssign = async (value: string): Promise<void> => {
    const userId = value === 'none' ? null : Number(value)
    const who = userId === null ? null : (options.data?.people.find((p) => p.id === userId)?.name ?? 'them')
    const ok = await confirm({
      title: who ? `Give ${plural(tickedCount, 'client')} to ${who}?` : `Leave ${plural(tickedCount, 'client')} with nobody?`,
      body: who ? `${who} will look after ${tickedCount === 1 ? 'it' : 'them'} and see ${tickedCount === 1 ? 'it' : 'them'} in their own list.` : 'Members of staff won’t see them until someone is chosen.',
      confirmLabel: who ? `Give to ${who}` : 'Leave with nobody'
    })
    if (!ok) return
    assign.mutate(
      { ids: [...ticked], userId },
      {
        onSuccess: (r) => {
          toast.success(r.changed ? `${plural(r.changed, 'client')} ${who ? `given to ${who}` : 'now with nobody'}` : 'Nothing needed changing', {
            description: r.unchanged && r.changed ? `${plural(r.unchanged, 'client')} already ${who ? `with ${who}` : 'with nobody'}.` : undefined
          })
          state.set({ ticked: new Set() })
        },
        onError: (e) => toast.error('Nothing was assigned', { description: e.message })
      }
    )
  }

  const bulkStatus = async (status: ClientStatus): Promise<void> => {
    const leaving = isNoLongerStatus(status)
    const word = CLIENT_STATUS_LABELS[status].toLowerCase()
    const ok = await confirm({
      title: `Mark ${plural(tickedCount, 'client')} as ${word}?`,
      body: leaving ? 'Everything about them is kept, and everyday work leaves them out: no deadlines, reminders or risk scores. The day the relationship ended is noted.' : undefined,
      confirmLabel: `Mark as ${word}`
    })
    if (!ok) return
    setStatus.mutate(
      { ids: [...ticked], status },
      {
        onSuccess: (r) => {
          toast.success(r.changed ? `${plural(r.changed, 'client')} marked ${word}` : 'Nothing needed changing')
          state.set({ ticked: new Set() })
        },
        onError: (e) => toast.error('No status was changed', { description: e.message })
      }
    )
  }

  /** ↓ from the search box goes to the first row. */
  const fromSearch = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowDown') return
    const first = tableArea.current?.querySelector<HTMLTableRowElement>('tr[data-row]')
    if (!first) return
    e.preventDefault()
    first.focus()
  }

  const subtitle = everyone
    ? everyone.all === 0
      ? 'No clients yet'
      : `${plural(everyone.current, 'current client')}${everyone.no_longer ? ` · ${formatCount(everyone.no_longer)} no longer clients` : ''}`
    : 'Every client, searchable and filterable'

  const pagination: ClientsPagination | null =
    data && total > 0 ? { from: (data.page - 1) * data.pageSize + 1, to: Math.min(total, data.page * data.pageSize), page: data.page, pages: data.pages } : null

  return {
    view,
    search,
    query,
    filters,
    pageSize,
    setView: (v) => patch({ view: v, ticked: new Set() }),
    setSearch: (v) => patch({ search: v }),
    setFilter: (key, value) => patch({ filters: { ...filters, [key]: value } }),
    clear: () => patch({ filters: NO_FILTERS, search: '' }),
    showEveryone: () => patch({ view: 'all' }),
    setPageSize: (n) => patch({ pageSize: n }),
    searchBox,
    tableArea,
    fromSearch,
    subtitle,
    counts: data?.counts,
    searching,
    filtered,
    canAssign: !!options.data?.canAssign,
    canImport: !!options.data?.canImport,
    people: options.data?.people ?? [],
    services: options.data?.services ?? [],
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    nobodyYet: everyone?.all === 0 && !searching && !filtered,
    partner: roleAtLeast(actor?.role, 'partner'),
    staff: !!actor && !manager,
    rows,
    total,
    loading: list.isPending,
    pagination,
    previousPage: () => {
      if (data) state.set({ page: data.page - 1 })
    },
    nextPage: () => {
      if (data) state.set({ page: data.page + 1 })
    },
    tableSort,
    onSort,
    orderValue,
    openClient: (r) => navigate('clientFile', { clientId: r.id }),
    ticked,
    setTicked: (keys) => state.set({ ticked: new Set([...keys].map(Number)) }),
    untickAll: () => state.set({ ticked: new Set() }),
    tickAll,
    bulkAssign,
    assigning: assign.isPending,
    bulkStatus,
    changingStatus: setStatus.isPending,
    readOnly,
    adding,
    startAdding: () => setAdding(true),
    closeAdding: () => setAdding(false),
    pasting,
    startPasting: () => setPasting(true),
    closePasting: () => setPasting(false),
    openOnboardingGaps: () => navigate('onboardingGaps'),
    openImport: () => navigate('import')
  }
}
