/**
 * The Enquiries list: state and actions for EnquiriesTabView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the intake
 * domain.
 *
 * The channels:
 *  - `enquiries.list`: one page of fifty of the enquiries the person may see
 *    that match the search and the filters, in the order asked for, with how
 *    many there are of each status. The search is sent 300 milliseconds after
 *    the last key; everything else at once. The page shown stays while the
 *    next is read, and is read again when any enquiry changes;
 *  - `clients.filterOptions`: the people an enquiry can belong to, for the
 *    owner filter, read only for a manager or a partner (a member of staff
 *    sees only their own).
 *
 * The view, the search, the filters, the order and the page live in a store
 * here, so coming back from an enquiry finds the list as it was.
 *
 *   const t = useEnquiriesTab()
 *   <EnquiriesTabView {...t} dialog={…Add an enquiry while open…} />
 */
import { useEffect, useMemo, useState } from 'react'
import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import type { PersonRef } from '@shared/contracts/clients'
import { ENQUIRY_SORT_KEYS, type EnquiryListItem, type EnquiryListQuery, type EnquirySort, type EnquirySortKey } from '@shared/contracts/intake'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { OPEN_ENQUIRY_STATUSES, type EnquirySource, type OpenEnquiryStatus } from '@shared/domain/intake'
import { roleAtLeast } from '@shared/domain/roles'
import type { SortState } from '@renderer/components/ui'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'

/** How long after the last key the search is sent (milliseconds). */
export const SEARCH_AFTER_MS = 300

/** What the view switch offers: those still being worked on, the two ends, and all of them. */
export const ENQUIRY_VIEWS = ['open', 'won', 'lost', 'all'] as const
export type EnquiryView = (typeof ENQUIRY_VIEWS)[number]

/** Where the list was left. */
interface EnquiriesListState {
  view: EnquiryView
  /** One step of the open ones. */
  step: OpenEnquiryStatus | null
  search: string
  source: EnquirySource | null
  /** A person's id, or `none` for those that are nobody's yet. */
  owner: number | 'none' | null
  /** Null: by when anything last happened, the newest first. */
  sort: EnquirySort | null
  page: number
  set(patch: Partial<Omit<EnquiriesListState, 'set' | 'reset'>>): void
  reset(): void
}

const START = { view: 'open' as EnquiryView, step: null, search: '', source: null, owner: null, sort: null, page: 1 }

/** The list as it was left, kept while the app is open (tests put it back with `reset()`). */
export const useEnquiriesList = create<EnquiriesListState>((set) => ({ ...START, set: (patch) => set(patch), reset: () => set({ ...START }) }))

export interface EnquiriesTabState {
  view: EnquiryView
  setView: (view: EnquiryView) => void
  /** How many there are in each view, once the list has come. */
  counts: Record<EnquiryView, number> | undefined
  step: OpenEnquiryStatus | null
  setStep: (step: OpenEnquiryStatus | null) => void
  search: string
  setSearch: (text: string) => void
  /** What was searched for, as it was sent. */
  query: string
  source: EnquirySource | null
  setSource: (source: EnquirySource | null) => void
  /** Managers and partners: whose they are is shown, and can be filtered by. */
  manager: boolean
  owner: number | 'none' | null
  setOwner: (owner: number | 'none' | null) => void
  people: PersonRef[]
  /** True while a search or a filter narrows the view. */
  narrowed: boolean
  clear: () => void
  showAll: () => void

  rows: EnquiryListItem[]
  total: number
  /** There are none at all, and nothing is searched for. */
  noneYet: boolean
  today: CivilDate
  loading: boolean
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  pagination: { from: number; to: number; page: number; pages: number } | null
  previousPage: () => void
  nextPage: () => void
  tableSort: SortState
  onSort: (next: SortState | null) => void
  /** A row's place in the order the main process made, so the table keeps it. */
  orderValue: (row: EnquiryListItem) => number
  openEnquiry: (row: EnquiryListItem) => void

  adding: boolean
  add: () => void
  closeAdding: () => void
}

const SORTABLE: readonly string[] = ENQUIRY_SORT_KEYS
const NEWEST: SortState = { columnId: 'updated', direction: 'desc' }

export function useEnquiriesTab(): EnquiriesTabState {
  const manager = roleAtLeast(useActor()?.role, 'manager')
  const list = useEnquiriesList()
  const { view, step, search, source, owner, sort, page } = list
  const patch = list.set
  const [adding, setAdding] = useState(false)
  const query = useDebounced(search.trim(), SEARCH_AFTER_MS)

  const request: EnquiryListQuery = {
    status: view === 'open' && step ? step : view,
    ...(query ? { text: query } : {}),
    ...(source ? { source } : {}),
    ...(manager && owner !== null ? { owner } : {}),
    ...(sort ? { sort } : {}),
    page
  }
  const found = useApiQuery('enquiries.list', request, { placeholderData: keepPreviousData })
  const options = useApiQuery('clients.filterOptions', undefined, { enabled: manager })
  const queryClient = useQueryClient()
  useApiEvent('enquiries.changed', () => void queryClient.invalidateQueries({ queryKey: ['enquiries.list'] }))

  const data = found.data
  const rows = useMemo(() => data?.rows ?? [], [data])
  // The main process answers the last page when asked for one past it: the page kept is then the page answered.
  const answeredPage = found.isPlaceholderData ? undefined : data?.page
  useEffect(() => {
    if (answeredPage !== undefined && answeredPage !== page) patch({ page: answeredPage })
  }, [answeredPage, page, patch])

  // The table keeps the order the main process sorted the rows in.
  const position = useMemo(() => new Map(rows.map((row, i) => [row.id, i])), [rows])
  const tableSort: SortState = sort ? { columnId: sort.by, direction: sort.dir } : NEWEST
  const descending = tableSort.direction === 'desc'

  const of = data?.counts
  const open = of ? OPEN_ENQUIRY_STATUSES.reduce((sum, status) => sum + of[status], 0) : 0
  const counts = of && { open, won: of.won, lost: of.lost, all: open + of.won + of.lost }
  const total = data?.total ?? 0
  const pages = data?.pages ?? 1
  const first = data ? (data.page - 1) * data.pageSize + 1 : 1
  const narrowed = query !== '' || step !== null || source !== null || (manager && owner !== null)

  /** A change to what is asked for starts again from the first page. */
  const narrow = (change: Partial<Omit<EnquiriesListState, 'set' | 'reset' | 'page'>>): void => patch({ ...change, page: 1 })

  return {
    view,
    // A step is one of the open ones, so another view lets it go.
    setView: (next) => narrow({ view: next, step: null }),
    counts,
    step,
    setStep: (next) => narrow({ step: next }),
    search,
    setSearch: (text) => narrow({ search: text }),
    query,
    source,
    setSource: (next) => narrow({ source: next }),
    manager,
    owner,
    setOwner: (next) => narrow({ owner: next }),
    people: options.data?.people ?? [],
    narrowed,
    clear: () => narrow({ search: '', step: null, source: null, owner: null }),
    showAll: () => narrow({ view: 'all', step: null }),

    rows,
    total,
    noneYet: counts?.all === 0 && !narrowed,
    today: todayInLondon(new Date()),
    loading: found.isLoading,
    problem: found.isError && !data ? { error: found.error, retry: () => void found.refetch(), retrying: found.isFetching } : null,
    pagination: data && total > 0 ? { from: first, to: first + rows.length - 1, page: data.page, pages } : null,
    previousPage: () => patch({ page: Math.max(1, page - 1) }),
    nextPage: () => patch({ page: Math.min(pages, page + 1) }),
    tableSort,
    onSort: (next) => narrow({ sort: next && SORTABLE.includes(next.columnId) ? { by: next.columnId as EnquirySortKey, dir: next.direction } : null }),
    orderValue: (row) => {
      const i = position.get(row.id) ?? 0
      return descending ? -i : i
    },
    openEnquiry: (row) => navigate('enquiry', { enquiryId: row.id }),

    adding,
    add: () => setAdding(true),
    closeAdding: () => setAdding(false)
  }
}
