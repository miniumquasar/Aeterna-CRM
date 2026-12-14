/**
 * Billing's "Owed by client": every client with invoices or receipts, most
 * owed first, aged from each invoice's due date, with money held on
 * account. A row opens the client's Work tab. Owned by the work domain.
 *
 * The container (03_UI_Spec §7.1): useOwedTab() holds the read and the way
 * a row opens the client's Work tab; OwedTabView draws what it returns.
 */
import { OwedTabView } from './OwedTabView'
import { useOwedTab } from './useOwedTab'

export function OwedTab(): JSX.Element {
  return <OwedTabView {...useOwedTab()} />
}
