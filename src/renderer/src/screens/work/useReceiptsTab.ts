/**
 * Billing's receipts: state and actions for ReceiptsTabView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the work domain.
 *
 * The channel, read once: `receipts.list` with the search (once typing
 * pauses) and the date range, keeping the rows last read on screen while the
 * next answer comes. The tab saves nothing itself: a row and Record a receipt
 * call back to BillingScreen, whose receipt dialog records, edits and deletes,
 * invalidating through WORK_QUERIES, so nothing invalidates here.
 *
 * Also here: the search and the two dates, whether any is set and the way to
 * clear them all; whether more receipts match than the list shows; and
 * whether nothing is recorded at all with nothing set.
 *
 *   const s = useReceiptsTab()
 *   <ReceiptsTabView {...s} onOpen={onOpen} onNew={onNew} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { ReceiptList } from '@shared/contracts/work'
import type { CivilDate } from '@shared/domain/dates'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'

/** The receipts couldn't be read and nothing is shown yet, with the error and a way to ask again. */
export interface ReceiptsTabProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

export interface ReceiptsTabState {
  /** The search as typed. */
  search: string
  setSearch: (search: string) => void
  /** Received on or after, and on or before. */
  from: CivilDate | null
  setFrom: (from: CivilDate | null) => void
  to: CivilDate | null
  setTo: (to: CivilDate | null) => void
  /** A search (once typing pauses) or a date is set. */
  filtered: boolean
  /** Clears the search and both dates. */
  clear: () => void
  /** The receipts as last read, kept while the next answer comes; undefined before the first. */
  list: ReceiptList | undefined
  /** The first answer hasn't come yet. */
  loading: boolean
  /** More receipts match than the list shows. */
  capped: boolean
  /** The receipts couldn't be read and nothing is shown yet. */
  problem: ReceiptsTabProblem | null
  /** No receipt is recorded at all, with no search or date set: the tab's own empty state. */
  nothingRecorded: boolean
}

export function useReceiptsTab(): ReceiptsTabState {
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState<CivilDate | null>(null)
  const [to, setTo] = useState<CivilDate | null>(null)
  const query = useDebounced(search.trim(), 150)
  const list = useApiQuery('receipts.list', { search: query, from, to }, { placeholderData: keepPreviousData })
  const data = list.data
  const filtered = query !== '' || from !== null || to !== null

  return {
    search,
    setSearch,
    from,
    setFrom,
    to,
    setTo,
    filtered,
    clear: () => {
      setSearch('')
      setFrom(null)
      setTo(null)
    },
    list: data,
    loading: list.isPending,
    capped: data !== undefined && data.total > data.rows.length,
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    nothingRecorded: data !== undefined && data.total === 0 && !filtered
  }
}
