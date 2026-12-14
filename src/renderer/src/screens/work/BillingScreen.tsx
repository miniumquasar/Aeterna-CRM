/**
 * Billing: what is owed, overdue and held, aged from each invoice's due
 * date; then invoices, receipts and the balance by client, each a tab.
 * Owned by the work domain.
 *
 * Links can open it: { tab: 'invoices' | 'receipts' | 'owed', invoice: id }
 * opens an invoice; { new: 'invoice' | 'receipt', clientId } starts one.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useBillingScreen(params)
 * holds the totals, the tab, the link and which dialog is open; this draws
 * BillingScreenView with what it returns, filling the tab slot with
 * InvoicesTab, ReceiptsTab or OwedTab and the dialog slot with the
 * invoice, receipt or numbering dialog asked for.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { BillingScreenView } from './BillingScreenView'
import { BillingSettingsDialog } from './BillingSettingsDialog'
import { InvoiceDialog } from './InvoiceDialog'
import { InvoicesTab } from './InvoicesTab'
import { OwedTab } from './OwedTab'
import { ReceiptDialog } from './ReceiptDialog'
import { ReceiptsTab } from './ReceiptsTab'
import { useBillingScreen } from './useBillingScreen'

export default function BillingScreen({ params }: ScreenProps): JSX.Element {
  const s = useBillingScreen(params)
  const d = s.dialogRequest
  const close = s.closeDialog

  const panel =
    s.tab === 'invoices' ? (
      <InvoicesTab onOpen={s.openInvoice} onNew={s.newInvoice} onReceipt={s.receiptFor} />
    ) : s.tab === 'receipts' ? (
      <ReceiptsTab onOpen={s.openReceipt} onNew={s.recordReceipt} />
    ) : (
      <OwedTab />
    )

  const dialog =
    d?.kind === 'invoice' ? (
      <InvoiceDialog invoiceId={d.id} onClose={close} showClientLink />
    ) : d?.kind === 'newInvoice' ? (
      <InvoiceDialog invoiceId={null} prefill={d.prefill} onClose={close} showClientLink />
    ) : d?.kind === 'receipt' ? (
      <ReceiptDialog receipt={d.receipt} prefill={d.prefill} onClose={close} />
    ) : d?.kind === 'settings' ? (
      <BillingSettingsDialog onClose={close} />
    ) : null

  return <BillingScreenView {...s} panel={panel} dialog={dialog} />
}
