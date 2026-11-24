/**
 * One receipt, drawn: the client, the invoice it is for (or on account,
 * with what is still owed on the one chosen), the date received, the amount
 * (below zero for a refund), how it was paid, the reference and the notes;
 * Record for a new one, Save for one opened, and Delete when the receipt
 * allows it. While the client or the invoice a new receipt was opened for
 * is read, a small dialog says it is opening.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useReceiptDialog() and useReceiptForm(). Owned
 * by the work domain.
 */
import { RECEIPT_METHODS, RECEIPT_METHOD_LABELS } from '@shared/contracts/work'
import { DateInput, Field, MoneyInput, Select, TextArea, TextInput } from '@renderer/components/ui'
import { formatAmountText } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { Pair, WorkFormDialog } from './kit'
import type { ReceiptFormState } from './useReceiptDialog'

export type ReceiptDialogViewProps = ReceiptFormState

const METHOD_OPTIONS = [{ value: 'none', label: 'Not recorded' }, ...RECEIPT_METHODS.map((m) => ({ value: m, label: RECEIPT_METHOD_LABELS[m] }))]

/** The small dialog shown while the client or the invoice a new receipt was opened for is read. */
export function ReceiptOpeningView({ onClose }: { onClose: () => void }): JSX.Element {
  return (
    <WorkFormDialog open onClose={onClose} title="Record a receipt" saveLabel="Record" saving={false} onSave={() => undefined} what="record receipts">
      <p className="text-sm text-fg-muted">Opening…</p>
    </WorkFormDialog>
  )
}

export function ReceiptDialogView(props: ReceiptDialogViewProps): JSX.Element {
  const { receipt, client, chosen, amount, errors } = props
  return (
    <WorkFormDialog
      open
      onClose={props.onClose}
      title={receipt ? 'Receipt' : 'Record a receipt'}
      description={receipt ? `${receipt.client.name} (${receipt.client.code})` : 'Money received from a client, for an invoice or on account'}
      saveLabel={receipt ? 'Save' : 'Record'}
      saving={props.saving}
      onSave={props.save}
      onRemove={props.canDelete ? props.remove : undefined}
      removing={props.removing}
      problem={props.problem}
      what="record receipts"
      testId="receipt-save"
    >
      <ClientPicker label="Client" value={client} onChange={props.chooseClient} error={errors.clientId ?? null} />
      {client && (
        <Field label="For" hint={chosen ? `${formatAmountText(chosen.owedPence)} still owed on ${chosen.number}` : 'Money not for a particular invoice pays the oldest open ones first.'} error={errors.invoiceId ?? null}>
          <Select value={props.invoiceChoice} options={props.invoiceOptions} disabled={props.invoicesLoading} onChange={props.chooseInvoice} />
        </Field>
      )}
      <Pair>
        <Field label="Received on" required error={errors.receivedOn ?? null}>
          <DateInput value={props.receivedOn} onChange={props.setReceivedOn} max={props.today} />
        </Field>
        <Field label="Amount" required hint={amount !== null && amount < 0 ? `A refund of ${formatAmountText(-amount)}` : 'Below zero for a refund'} error={errors.amountPence ?? null}>
          <MoneyInput value={amount} onChange={props.setAmount} allowNegative label="The amount received" onValidityChange={props.setAmountProblem} autoFocus={!!client} data-testid="receipt-amount" />
        </Field>
      </Pair>
      <Pair>
        <Field label="How it was paid" error={errors.method ?? null}>
          <Select value={props.method} onChange={props.setMethod} options={METHOD_OPTIONS} />
        </Field>
        <Field label="Reference" optional error={errors.reference ?? null}>
          <TextInput value={props.reference} onChange={(e) => props.setReference(e.target.value)} className="ref-figures" placeholder="Bank reference, cheque number" autoComplete="off" spellCheck={false} maxLength={100} />
        </Field>
      </Pair>
      <Field label="Notes" optional error={errors.notes ?? null}>
        <TextArea value={props.notes} onChange={(e) => props.setNotes(e.target.value)} rows={2} maxLength={2000} />
      </Field>
    </WorkFormDialog>
  )
}
