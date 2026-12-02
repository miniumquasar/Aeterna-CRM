/**
 * One invoice or credit note: a draft opens its editor; an issued one shows
 * its lines, what has been received and what is still owed, the credit
 * notes against it and its history, with Record a receipt, Mark paid,
 * Credit note, Cancel, Reopen, Edit details, Print and Save as PDF (and
 * Delete for partners). Owned by the work domain.
 *
 * The container: useInvoiceDialog() holds the state and the calls, and
 * InvoiceDialogView draws them (03_UI_Spec §7.1, OD-2 strict). The editor,
 * Record a receipt, a receipt opened from the list and a new credit note
 * are dialogs of their own, drawn here.
 */
import { InvoiceEditor, type InvoicePrefill } from './InvoiceEditor'
import { InvoiceDialogView } from './InvoiceDialogView'
import { ReceiptDialog } from './ReceiptDialog'
import { useInvoiceDialog } from './useInvoiceDialog'

export interface InvoiceDialogProps {
  /** The invoice to show, or null for a new one. */
  invoiceId: number | null
  prefill?: InvoicePrefill
  onClose: () => void
  /** Offer a way to the client's file (not on the client file itself). */
  showClientLink?: boolean
}

export function InvoiceDialog({ invoiceId, prefill, onClose, showClientLink = false }: InvoiceDialogProps): JSX.Element {
  const s = useInvoiceDialog(invoiceId, onClose)
  if (s.status === 'new') return <InvoiceEditor invoice={null} prefill={prefill} onClose={onClose} onSaved={s.saved} />
  if (s.status === 'draft') return <InvoiceEditor invoice={s.invoice} onClose={onClose} onSaved={() => undefined} />
  if (s.status !== 'ready') return <InvoiceDialogView {...s} />
  const d = s.invoice
  return (
    <>
      <InvoiceDialogView {...s} showClientLink={showClientLink} />
      {s.sub === 'receipt' && <ReceiptDialog receipt={null} prefill={{ clientId: d.client.id, invoiceId: d.id }} onClose={s.closeSub} />}
      {s.editingReceipt && <ReceiptDialog receipt={s.editingReceipt} onClose={s.closeEditReceipt} />}
      {s.sub === 'credit' && <InvoiceDialog invoiceId={null} prefill={{ clientId: d.client.id, kind: 'credit_note', creditsInvoiceId: d.id }} onClose={s.closeSub} />}
    </>
  )
}
