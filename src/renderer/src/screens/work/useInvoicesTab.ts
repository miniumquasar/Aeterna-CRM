/**
 * Billing's invoices: state and actions for InvoicesTabView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the work domain.
 *
 * The channel, read once: `invoices.list` with the chip and the search
 * (trimmed, once typing pauses), keeping the rows last read on screen while
 * the next answer comes. The tab saves nothing itself: a row, a draft's
 * Issue…, an open invoice's Receipt and New invoice call back to
 * BillingScreen, whose invoice and receipt dialogs save, invalidating through
 * WORK_QUERIES, so nothing invalidates here.
 *
 * Also here: the chip (Open unless the container asks for another), the
 * search as typed and as sent, clearing the search and Show all; whether more
 * invoices match than the list shows; the problem with Try again when nothing
 * could be read; and whether no invoice is raised at all, with no search.
 *
 *   const s = useInvoicesTab(initialFilter)
 *   <InvoicesTabView {...s} onOpen={onOpen} onNew={onNew} onReceipt={onReceipt} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { InvoiceList } from '@shared/contracts/work'
import type { InvoiceFilter } from '@shared/domain/work'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'

/** The invoices couldn't be read and nothing is shown yet, with the error and a way to ask again. */
export interface InvoicesTabProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

export interface InvoicesTabState {
  /** The chip chosen: which invoices the list shows. */
  filter: InvoiceFilter
  setFilter: (filter: InvoiceFilter) => void
  /** The search as typed. */
  search: string
  setSearch: (search: string) => void
  /** The search as sent: trimmed, once typing pauses; '' when there is none. */
  query: string
  /** Clear the search. */
  clearSearch: () => void
  /** Show all: the All chip. */
  showAll: () => void
  /** The invoices as last read, with each chip's count, kept while the next answer comes; undefined before the first. */
  list: InvoiceList | undefined
  /** The first answer hasn't come yet. */
  loading: boolean
  /** More invoices match than the list shows. */
  capped: boolean
  /** The invoices couldn't be read and nothing is shown yet. */
  problem: InvoicesTabProblem | null
  /** No invoice is raised at all, with no search: the tab's own empty state. */
  nothingRaised: boolean
}

export function useInvoicesTab(initialFilter: InvoiceFilter): InvoicesTabState {
  const [filter, setFilter] = useState<InvoiceFilter>(initialFilter)
  const [search, setSearch] = useState('')
  const query = useDebounced(search.trim(), 150)
  const list = useApiQuery('invoices.list', { filter, search: query }, { placeholderData: keepPreviousData })
  const data = list.data

  return {
    filter,
    setFilter,
    search,
    setSearch,
    query,
    clearSearch: () => setSearch(''),
    showAll: () => setFilter('all'),
    list: data,
    loading: list.isPending,
    capped: data !== undefined && data.total > data.rows.length,
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    nothingRaised: data !== undefined && data.counts.all === 0 && query === ''
  }
}
