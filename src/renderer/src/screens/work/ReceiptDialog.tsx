/**
 * One receipt: money received from a client, for one of their open
 * invoices or on account, with the date, how it was paid and a reference;
 * below zero for a refund. Owned by the work domain.
 */
import { useState } from 'react'
import type { ReceiptInput, ReceiptMethod, ReceiptRow } from '@shared/contracts/work'
import { RECEIPT_METHODS, RECEIPT_METHOD_LABELS } from '@shared/domain/work'
import { DateInput, Field, MoneyInput, Select, TextArea, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatAmountText, formatDate } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { Pair, WORK_QUERIES, WorkFormDialog, useToday } from './kit'

export interface ReceiptDialogProps {
  receipt: ReceiptRow | null
  prefill?: { clientId?: number | null; invoiceId?: number | null }
  onClose: () => void
}

type ClientRef = { id: number; name: string; code: string } | null

const METHOD_OPTIONS = [{ value: 'none', label: 'Not recorded' }, ...RECEIPT_METHODS.map((m) => ({ value: m, label: RECEIPT_METHOD_LABELS[m] }))]

export function ReceiptDialog({ receipt, prefill, onClose }: ReceiptDialogProps): JSX.Element {
  const prefillClient = useApiQuery('clients.get', { id: prefill?.clientId ?? 0 }, { enabled: !receipt && !!prefill?.clientId })
  // A receipt for a particular invoice starts with what is still owed on it.
  const prefillInvoice = useApiQuery('invoices.get', { id: prefill?.invoiceId ?? 0 }, { enabled: !receipt && !!prefill?.invoiceId })
  const waitingForInvoice = !receipt && !!prefill?.invoiceId && !prefillInvoice.data && !prefillInvoice.isError
  if ((!receipt && prefill?.clientId && !prefillClient.data && !prefillClient.isError) || waitingForInvoice) {
    return (
      <WorkFormDialog open onClose={onClose} title="Record a receipt" saveLabel="Record" saving={false} onSave={() => undefined} what="record receipts">
        <p className="text-sm text-fg-muted">Opening…</p>
      </WorkFormDialog>
    )
  }
  const startClient: ClientRef = receipt ? { id: receipt.client.id, name: receipt.client.name, code: receipt.client.code } : prefillClient.data ? { id: prefillClient.data.id, name: prefillClient.data.name, code: prefillClient.data.code } : null
  const owed = prefillInvoice.data && prefillInvoice.data.owedPence > 0 ? prefillInvoice.data.owedPence : null
  return <ReceiptForm receipt={receipt} startClient={startClient} startInvoiceId={receipt ? (receipt.invoice?.id ?? null) : (prefill?.invoiceId ?? null)} startAmount={receipt ? receipt.amountPence : owed} onClose={onClose} />
}

function ReceiptForm({ receipt, startClient, startInvoiceId, startAmount, onClose }: { receipt: ReceiptRow | null; startClient: ClientRef; startInvoiceId: number | null; startAmount: number | null; onClose: () => void }): JSX.Element {
  const today = useToday()
  const confirm = useConfirm()
  const [client, setClient] = useState<ClientRef>(startClient)
  const [invoiceId, setInvoiceId] = useState<number | null>(startInvoiceId)
  const [receivedOn, setReceivedOn] = useState<string | null>(receipt?.receivedOn ?? today)
  const [amount, setAmount] = useState<number | null>(startAmount)
  const [method, setMethod] = useState<string>(receipt?.method ?? 'none')
  const [reference, setReference] = useState(receipt?.reference ?? '')
  const [notes, setNotes] = useState(receipt?.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const invoices = useApiQuery('invoices.list', { clientId: client?.id ?? 0, filter: 'all', kind: 'invoice', limit: 200 }, { enabled: client !== null })
  const save = useApiMutation('receipts.save', { invalidates: WORK_QUERIES })
  const remove = useApiMutation('receipts.delete', { invalidates: WORK_QUERIES })
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))

  const open = (invoices.data?.rows ?? []).filter((i) => i.status === 'open' || i.id === invoiceId)
  const options = [{ value: 'none', label: 'On account (no particular invoice)' }, ...open.map((i) => ({ value: String(i.id), label: `${i.number} · ${i.owedPence > 0 ? `${formatAmountText(i.owedPence)} owed` : 'settled'}${i.dueDate ? ` · due ${formatDate(i.dueDate)}` : ''}` }))]
  if (receipt?.invoice && !options.some((o) => o.value === String(receipt.invoice?.id))) options.push({ value: String(receipt.invoice.id), label: receipt.invoice.number ?? 'Invoice' })
  const chosen = open.find((i) => i.id === invoiceId)

  const submit = (): void => {
    setProblem(null)
    const next: Record<string, string> = {}
    if (!client) next.clientId = 'Choose the client the money came from.'
    if (!receivedOn) next.receivedOn = 'Enter the date received.'
    if (amount === null || amount === 0) next.amountPence = 'Enter the amount received (below zero for a refund).'
    if (Object.keys(next).length || Object.values(errors).some(Boolean)) {
      setErrors((e) => ({ ...e, ...next }))
      return
    }
    const values: ReceiptInput = { clientId: client!.id, invoiceId, receivedOn: receivedOn!, amountPence: amount!, method: method === 'none' ? null : (method as ReceiptMethod), reference: reference.trim() || null, notes: notes.trim() || null }
    save.mutate(receipt ? { id: receipt.id, values } : { values }, {
      onSuccess: (r) => {
        toast.success(receipt ? 'Receipt saved' : r.amountPence < 0 ? `Refund of ${formatAmountText(-r.amountPence)} recorded` : `${formatAmountText(r.amountPence)} recorded`, { description: `${r.client.name}${r.invoice ? ` · ${r.invoice.number}` : ' · on account'}` })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        if (f.field && ['clientId', 'invoiceId', 'receivedOn', 'amountPence', 'method', 'reference', 'notes'].includes(f.field)) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const del = async (): Promise<void> => {
    if (!receipt) return
    if (!(await confirm({ title: 'Delete this receipt?', body: `${formatAmountText(receipt.amountPence)} from ${receipt.client.name}, received ${formatDate(receipt.receivedOn)}, goes from the record. Receipts are records the practice must keep; this can’t be undone.`, confirmLabel: 'Delete receipt', tone: 'danger' }))) return
    remove.mutate(
      { id: receipt.id },
      {
        onSuccess: () => {
          toast.success('Receipt deleted')
          onClose()
        },
        onError: (err) => setProblem(refusedField(err).message)
      }
    )
  }

  return (
    <WorkFormDialog
      open
      onClose={onClose}
      title={receipt ? 'Receipt' : 'Record a receipt'}
      description={receipt ? `${receipt.client.name} (${receipt.client.code})` : 'Money received from a client, for an invoice or on account'}
      saveLabel={receipt ? 'Save' : 'Record'}
      saving={save.isPending}
      onSave={submit}
      onRemove={receipt?.can.delete ? () => void del() : undefined}
      removing={remove.isPending}
      problem={problem}
      what="record receipts"
      testId="receipt-save"
    >
      <ClientPicker
        label="Client"
        value={client}
        onChange={(c) => {
          setClient(c)
          setInvoiceId(null)
          clear('clientId')
        }}
        error={errors.clientId ?? null}
      />
      {client && (
        <Field label="For" hint={chosen ? `${formatAmountText(chosen.owedPence)} still owed on ${chosen.number}` : 'Money not for a particular invoice pays the oldest open ones first.'} error={errors.invoiceId ?? null}>
          <Select
            value={invoiceId === null ? 'none' : String(invoiceId)}
            options={options}
            disabled={invoices.isPending}
            onChange={(v) => {
              const id = v === 'none' ? null : Number(v)
              setInvoiceId(id)
              const inv = open.find((i) => i.id === id)
              if (inv && amount === null && inv.owedPence > 0) setAmount(inv.owedPence)
              clear('invoiceId')
            }}
          />
        </Field>
      )}
      <Pair>
        <Field label="Received on" required error={errors.receivedOn ?? null}>
          <DateInput
            value={receivedOn}
            onChange={(v) => {
              setReceivedOn(v)
              clear('receivedOn')
            }}
            max={today}
          />
        </Field>
        <Field label="Amount" required hint={amount !== null && amount < 0 ? `A refund of ${formatAmountText(-amount)}` : 'Below zero for a refund'} error={errors.amountPence ?? null}>
          <MoneyInput
            value={amount}
            onChange={(p) => {
              setAmount(p)
              clear('amountPence')
            }}
            allowNegative
            label="The amount received"
            onValidityChange={(msg) => (msg ? setErrors((e) => ({ ...e, amountPence: msg })) : clear('amountPence'))}
            autoFocus={!!client}
            data-testid="receipt-amount"
          />
        </Field>
      </Pair>
      <Pair>
        <Field label="How it was paid" error={errors.method ?? null}>
          <Select value={method} onChange={setMethod} options={METHOD_OPTIONS} />
        </Field>
        <Field label="Reference" optional error={errors.reference ?? null}>
          <TextInput value={reference} onChange={(e) => setReference(e.target.value)} className="ref-figures" placeholder="Bank reference, cheque number" autoComplete="off" spellCheck={false} maxLength={100} />
        </Field>
      </Pair>
      <Field label="Notes" optional error={errors.notes ?? null}>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} />
      </Field>
    </WorkFormDialog>
  )
}
