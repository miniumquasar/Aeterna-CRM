/**
 * The History tab of Import corrections (07 §4.2, §6): state and actions for
 * HistoryTab.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the import domain. Partners only (OD-19 (a)): the route
 * asks for a partner.
 *
 * A historic period is open with no known outcome, kept on its client's
 * file as history and off the worklist (07 §6). No channel lists them
 * across the practice, so the tab finds them by client, with a search:
 *  - `import.heldSummary`: how many there are and on how many clients (the
 *    tiles' own read, so no second call), for the line above the groups and
 *    the tab's empty state;
 *  - `clients.search { query, limit: HISTORY_SEARCH_LIMIT }`: the clients
 *    the search finds, former clients included (a historic period stays on
 *    a former client's file), current ones first;
 *  - `deadlines.forClient`: each found client's historic periods, oldest
 *    first, under the same query key as the client file's Deadlines tab; a
 *    client with none makes no group, only the count of such clients.
 *
 * A row opens DeadlineDialog, which offers Mark filed, Not needed and Treat
 * as live work on a historic period (P5.13b) and refreshes the deadlines
 * through COMPLIANCE_QUERIES; the dialog stays on the row as it was when
 * opened while the group refreshes behind it, and closing it reads the
 * summary again, so the tile, the badge and the line here follow.
 * **Sweep…** (07 §6.4) is held here as open or not; the dialog it opens is
 * the sweep's own (P5.28). Nothing is read for the groups until something
 * is typed, and nothing opens at load.
 *
 *   const h = useHistoryTab()
 *   if (h.state === 'ready') h.setSearch('Alder')
 */
import { useState } from 'react'
import { keepPreviousData, useQueries, useQueryClient } from '@tanstack/react-query'
import type { DeadlineClient, DeadlineRow } from '@shared/contracts/compliance'
import type { HeldHistoric } from '@shared/contracts/import'
import type { CivilDate } from '@shared/domain/dates'
import { apiQueryKey, call, useApiQuery } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import type { DeadlineDialogMode } from '@renderer/screens/compliance/DeadlineDialog'
import { navigate } from '@renderer/stores/router'

/** The most clients one search reads the deadlines of; a longer name narrows it. */
export const HISTORY_SEARCH_LIMIT = 12

/** One client the search found with historic periods: the tab draws it as a group. */
export interface HistoryGroup {
  client: DeadlineClient
  /** The client's historic periods, oldest first, as main gives them. */
  rows: readonly DeadlineRow[]
  /** Today in the UK, as the client's deadlines were worked out. */
  today: CivilDate
}

/** The period the deadline dialog is open on, and which of its forms. */
export interface OpenHistoric {
  deadline: DeadlineRow
  mode: DeadlineDialogMode
}

export interface HistoryTabReady {
  state: 'ready'
  /** Open periods kept as history across the practice, and on how many clients. */
  historic: HeldHistoric
  /** What is typed in the search box. */
  search: string
  setSearch: (value: string) => void
  /** The search as sent, trimmed: empty while nothing is typed, and then nothing is read. */
  query: string
  /** The search, or a found client's deadlines, is still being read. */
  finding: boolean
  /** The search, or a found client's deadlines, couldn't be read. */
  problem: { error: unknown; retry: () => void; retrying: boolean } | null
  /** Clients the search found, with historic periods or not. */
  found: number
  /** The found clients with historic periods, in the search's order. */
  groups: readonly HistoryGroup[]
  /** Found clients whose deadlines have come with no historic period. */
  withoutHistory: number
  /** The search found as many clients as it reads: there may be more. */
  more: boolean
  /** The period the dialog is open on, as it was when opened, or null. */
  open: OpenHistoric | null
  openDeadline: (deadline: DeadlineRow, mode: DeadlineDialogMode) => void
  closeDeadline: () => void
  /** Goes to the client's file, on its Deadlines tab. */
  openClient: (clientId: number) => void
  /** Sweep… is open. */
  sweeping: boolean
  openSweep: () => void
  closeSweep: () => void
}

export type HistoryTabState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | HistoryTabReady

export function useHistoryTab(): HistoryTabState {
  const [search, setSearch] = useState('')
  const query = useDebounced(search.trim(), 200)
  const summary = useApiQuery('import.heldSummary', undefined)
  const searched = useApiQuery('clients.search', { query, limit: HISTORY_SEARCH_LIMIT }, { enabled: query !== '', placeholderData: keepPreviousData })
  const clients = query !== '' ? (searched.data ?? []) : []
  const deadlines = useQueries({
    queries: clients.map((c) => ({
      queryKey: apiQueryKey('deadlines.forClient', { clientId: c.id }),
      queryFn: () => call('deadlines.forClient', { clientId: c.id })
    }))
  })
  const [open, setOpen] = useState<OpenHistoric | null>(null)
  const [sweeping, setSweeping] = useState(false)
  const queryClient = useQueryClient()

  if (summary.isPending) return { state: 'loading' }
  if (summary.isError) return { state: 'error', error: summary.error, retry: () => void summary.refetch(), retrying: summary.isFetching }

  const groups: HistoryGroup[] = []
  let withoutHistory = 0
  for (const q of deadlines) {
    if (!q.data) continue
    if (q.data.historic.length > 0) groups.push({ client: q.data.client, rows: q.data.historic, today: q.data.today })
    else withoutHistory++
  }
  const failed = deadlines.filter((q) => q.isError)
  const problem =
    query !== '' && searched.isError
      ? { error: searched.error, retry: () => void searched.refetch(), retrying: searched.isFetching }
      : failed.length > 0
        ? { error: failed[0].error, retry: () => failed.forEach((q) => void q.refetch()), retrying: failed.some((q) => q.isFetching) }
        : null

  return {
    state: 'ready',
    historic: summary.data.historic,
    search,
    setSearch,
    query,
    finding: query !== '' && (searched.isPending || searched.isPlaceholderData || deadlines.some((q) => q.isPending)),
    problem,
    found: clients.length,
    groups,
    withoutHistory,
    more: clients.length >= HISTORY_SEARCH_LIMIT,
    open,
    openDeadline: (deadline, mode) => setOpen({ deadline, mode }),
    closeDeadline: () => {
      setOpen(null)
      // Mark filed, Not needed and Treat as live work each take a period out of the history: the tiles' count follows.
      void queryClient.invalidateQueries({ queryKey: ['import.heldSummary'] })
    },
    openClient: (clientId) => navigate('clientFile', { clientId, tab: 'deadlines' }),
    sweeping,
    openSweep: () => setSweeping(true),
    closeSweep: () => setSweeping(false)
  }
}
