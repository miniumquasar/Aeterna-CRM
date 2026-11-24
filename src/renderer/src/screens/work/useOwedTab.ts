/**
 * Billing's "Owed by client": state and actions for OwedTabView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the work
 * domain.
 *
 * The channel, read once: `billing.owedByClient`, every client with
 * invoices or receipts, aged from each invoice's due date. The tab saves
 * nothing itself: invoices and receipts are recorded in BillingScreen's
 * dialogs, which invalidate through WORK_QUERIES (it names
 * `billing.owedByClient`), so nothing invalidates here.
 *
 * Also here: the way a row opens the client's Work tab.
 *
 *   const s = useOwedTab()
 *   <OwedTabView {...s} />
 */
import type { ClientBalance } from '@shared/contracts/work'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

/** What is owed couldn't be worked out, with the error and a way to ask again. */
export interface OwedTabProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

export interface OwedTabState {
  /** Every client with invoices or receipts, most owed first; empty before the first answer. */
  rows: ClientBalance[]
  /** The first answer hasn't come yet. */
  loading: boolean
  /** What is owed couldn't be worked out: the tab shows the problem instead of the table. */
  problem: OwedTabProblem | null
  /** Opens the client's Work tab. */
  open: (row: ClientBalance) => void
}

export function useOwedTab(): OwedTabState {
  const q = useApiQuery('billing.owedByClient', undefined)

  return {
    rows: q.data ?? [],
    loading: q.isPending,
    problem: q.isError ? { error: q.error, retry: () => void q.refetch(), retrying: q.isFetching } : null,
    open: (row) => navigate('clientFile', { clientId: row.client.id, tab: 'work' })
  }
}
