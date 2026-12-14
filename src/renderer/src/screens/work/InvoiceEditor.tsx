/**
 * A draft invoice or credit note: the client, dates, reference, the lines
 * with VAT each (totals to the penny as you type) and notes; Save draft, or
 * Save and issue, which gives it its number. Owned by the work domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useInvoiceEditor() holds
 * the queries, the form and Save draft, Save and issue and Delete draft;
 * InvoiceEditorView draws what it returns.
 */
import type { InvoiceDetail } from '@shared/contracts/work'
import { InvoiceEditorView } from './InvoiceEditorView'
import { useInvoiceEditor, type InvoicePrefill } from './useInvoiceEditor'

export type { InvoicePrefill } from './useInvoiceEditor'

export interface InvoiceEditorProps {
  /** The draft to change, or null for a new one. */
  invoice: InvoiceDetail | null
  prefill?: InvoicePrefill
  onClose: () => void
  /** After saving (and issuing): the invoice's id, so the caller can show it. */
  onSaved: (invoiceId: number) => void
}

export function InvoiceEditor({ invoice, prefill, onClose, onSaved }: InvoiceEditorProps): JSX.Element {
  return <InvoiceEditorView {...useInvoiceEditor(invoice, prefill, onClose, onSaved)} />
}
