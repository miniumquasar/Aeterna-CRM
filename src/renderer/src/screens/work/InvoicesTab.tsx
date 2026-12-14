/**
 * Billing's invoices: open ones first (overdue marked), with chips for
 * drafts, paid and cancelled, a search, and a row's Issue or Record a
 * receipt. Owned by the work domain.
 *
 * The container (03_UI_Spec §7.1): useInvoicesTab() holds the read, the chip
 * and the search; InvoicesTabView draws what it returns, and a row, Issue…,
 * Receipt and New invoice call back to BillingScreen, which opens the invoice
 * or receipt dialog.
 */
import type { InvoiceFilter, InvoiceRow } from '@shared/contracts/work'
import { InvoicesTabView } from './InvoicesTabView'
import { useInvoicesTab } from './useInvoicesTab'

export interface InvoicesTabProps {
  onOpen: (invoiceId: number) => void
  onNew: () => void
  onReceipt: (invoice: InvoiceRow) => void
  /** Starts on this chip ('open' by default). */
  initialFilter?: InvoiceFilter
}

export function InvoicesTab({ onOpen, onNew, onReceipt, initialFilter = 'open' }: InvoicesTabProps): JSX.Element {
  return <InvoicesTabView {...useInvoicesTab(initialFilter)} onOpen={onOpen} onNew={onNew} onReceipt={onReceipt} />
}
