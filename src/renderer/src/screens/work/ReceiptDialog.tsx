/**
 * One receipt: money received from a client, for one of their open
 * invoices or on account, with the date, how it was paid and a reference;
 * below zero for a refund. Owned by the work domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useReceiptDialog() holds
 * the opening, useReceiptForm() the form and Record, Save and Delete, and
 * ReceiptDialogView draws what they return. The form is drawn only once the
 * opening is done, so what was typed starts afresh each time it opens.
 */
import type { ReceiptRow } from '@shared/contracts/work'
import { ReceiptDialogView, ReceiptOpeningView } from './ReceiptDialogView'
import { useReceiptDialog, useReceiptForm, type ReceiptPrefill, type ReceiptStart } from './useReceiptDialog'

export interface ReceiptDialogProps {
  receipt: ReceiptRow | null
  prefill?: ReceiptPrefill
  onClose: () => void
}

export function ReceiptDialog({ receipt, prefill, onClose }: ReceiptDialogProps): JSX.Element {
  const s = useReceiptDialog(receipt, prefill, onClose)
  if (s.status === 'opening') return <ReceiptOpeningView onClose={s.onClose} />
  return <ReceiptForm start={s.start} onClose={onClose} />
}

function ReceiptForm({ start, onClose }: { start: ReceiptStart; onClose: () => void }): JSX.Element {
  return <ReceiptDialogView {...useReceiptForm(start, onClose)} />
}
