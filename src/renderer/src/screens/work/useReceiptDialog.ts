/**
 * One receipt, opened or new: state and actions for ReceiptDialogView.tsx,
 * which draws what these return (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * work domain.
 *
 * useReceiptDialog(receipt, prefill, onClose) holds the opening:
 *  - `clients.get`: the client a new receipt was opened for (a client file's
 *    Record a receipt, an invoice's);
 *  - `invoices.get`: the invoice a new receipt was opened for, so it starts
 *    with what is still owed on it;
 *  - it says the dialog is opening until they have come (or failed), then
 *    what the form starts from.
 *
 * useReceiptForm(start, onClose) holds the form:
 *  - the client, the invoice it is for (or on account), the date received,
 *    the amount (below zero for a refund), how it was paid, the reference
 *    and the notes, as typed; choosing a client clears the invoice, and
 *    choosing an invoice fills an empty amount with what is still owed on it;
 *  - `invoices.list`: the chosen client's invoices, for For (the open ones,
 *    and the one the receipt is for already);
 *  - the dialog's own checks (a client, the date received, an amount that is
 *    not zero, and the amount box's typing mistake), and main's refusal put
 *    by the field it names, or above the form;
 *  - `receipts.save` (Record, or Save) and `receipts.delete` (Delete, after
 *    asking), each with its toast and closing the dialog, both invalidating
 *    through WORK_QUERIES.
 *
 * The form is drawn only once the opening is done, so what was typed starts
 * afresh each time the dialog opens.
 *
 *   const s = useReceiptDialog(receipt, prefill, onClose)
 *   if (s.status === 'opening') <ReceiptOpeningView onClose={s.onClose} />
 *   const f = useReceiptForm(s.start, onClose)
 *   <ReceiptDialogView {...f} />
 */
import { useState } from 'react'
import type { ReceiptInput, ReceiptMethod, ReceiptRow } from '@shared/contracts/work'
import type { CivilDate } from '@shared/domain/dates'
import type { SelectOption } from '@renderer/components/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatAmountText, formatDate } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { WORK_QUERIES, useToday } from './kit'

/** The fields main may name in a refusal; any other refusal goes above the form. */
const RECEIPT_FIELDS: readonly string[] = ['clientId', 'invoiceId', 'receivedOn', 'amountPence', 'method', 'reference', 'notes']

/** What a new receipt starts with (a client file, an invoice's Record a receipt). */
export interface ReceiptPrefill {
  clientId?: number | null
  invoiceId?: number | null
}

/** The client chosen, as ClientPicker shows it; null for none yet. */
export type ReceiptClient = { id: number; name: string; code: string } | null

/** What the form starts from, once the opening is done. */
export interface ReceiptStart {
  /** The receipt opened, or null for a new one. */
  receipt: ReceiptRow | null
  client: ReceiptClient
  /** The invoice it is for; null for on account. */
  invoiceId: number | null
  /** The receipt's amount, or what is still owed on the invoice it was opened for; null for none. */
  amountPence: number | null
}

/** Until the client and the invoice a new receipt was opened for have come. */
export interface ReceiptOpening {
  status: 'opening'
  onClose: () => void
}

export interface ReceiptReady {
  status: 'ready'
  start: ReceiptStart
}

export type ReceiptDialogState = ReceiptOpening | ReceiptReady

export function useReceiptDialog(receipt: ReceiptRow | null, prefill: ReceiptPrefill | undefined, onClose: () => void): ReceiptDialogState {
  const prefillClient = useApiQuery('clients.get', { id: prefill?.clientId ?? 0 }, { enabled: !receipt && !!prefill?.clientId })
  // A receipt for a particular invoice starts with what is still owed on it.
  const prefillInvoice = useApiQuery('invoices.get', { id: prefill?.invoiceId ?? 0 }, { enabled: !receipt && !!prefill?.invoiceId })
  const waitingForClient = !receipt && !!prefill?.clientId && !prefillClient.data && !prefillClient.isError
  const waitingForInvoice = !receipt && !!prefill?.invoiceId && !prefillInvoice.data && !prefillInvoice.isError
  if (waitingForClient || waitingForInvoice) return { status: 'opening', onClose }
  const client: ReceiptClient = receipt ? { id: receipt.client.id, name: receipt.client.name, code: receipt.client.code } : prefillClient.data ? { id: prefillClient.data.id, name: prefillClient.data.name, code: prefillClient.data.code } : null
  const owed = prefillInvoice.data && prefillInvoice.data.owedPence > 0 ? prefillInvoice.data.owedPence : null
  return {
    status: 'ready',
    start: {
      receipt,
      client,
      invoiceId: receipt ? (receipt.invoice?.id ?? null) : (prefill?.invoiceId ?? null),
      amountPence: receipt ? receipt.amountPence : owed
    }
  }
}

export interface ReceiptFormState {
  /** The receipt opened, or null for a new one. */
  receipt: ReceiptRow | null
  /** The latest date received allowed. */
  today: CivilDate
  onClose: () => void
  client: ReceiptClient
  /** Choose the client, clearing the invoice chosen and the client's refusal. */
  chooseClient: (client: ReceiptClient) => void
  /** For's value: an invoice's id, or `none` for on account. */
  invoiceChoice: string
  /** Choose the invoice (or `none`), filling an empty amount with what is still owed on it. */
  chooseInvoice: (value: string) => void
  /** On account, then the client's open invoices (and the one the receipt is for already). */
  invoiceOptions: SelectOption<string>[]
  /** The client's invoices are being read. */
  invoicesLoading: boolean
  /** The open invoice chosen, for what is still owed on it; null for none. */
  chosen: { number: string | null; owedPence: number } | null
  receivedOn: CivilDate | null
  /** Change the date received, clearing its refusal. */
  setReceivedOn: (v: CivilDate | null) => void
  /** Below zero for a refund; null while the box is empty. */
  amount: number | null
  /** Change the amount, clearing its refusal. */
  setAmount: (v: number | null) => void
  /** The amount box's typing mistake, or null once it reads as an amount again. */
  setAmountProblem: (message: string | null) => void
  /** A receipt method's key, or `none` for not recorded. */
  method: string
  setMethod: (v: string) => void
  reference: string
  setReference: (v: string) => void
  notes: string
  setNotes: (v: string) => void
  /** A check or refusal by field (`clientId`, `invoiceId`, `receivedOn`, `amountPence`, `method`, `reference`, `notes`). */
  errors: Record<string, string>
  /** A refusal that belongs to no field, shown above the form. */
  problem: string | null
  saving: boolean
  /** Record (or Save), once the dialog's own checks pass; closes the dialog once saved. */
  save: () => void
  /** Delete is offered: the receipt allows it. */
  canDelete: boolean
  /** Delete, after asking; closes the dialog once deleted. */
  remove: () => void
  removing: boolean
}

export function useReceiptForm(start: ReceiptStart, onClose: () => void): ReceiptFormState {
  const { receipt } = start
  const today = useToday()
  const confirm = useConfirm()
  const [client, setClient] = useState<ReceiptClient>(start.client)
  const [invoiceId, setInvoiceId] = useState<number | null>(start.invoiceId)
  const [receivedOn, setReceivedOn] = useState<CivilDate | null>(receipt?.receivedOn ?? today)
  const [amount, setAmount] = useState<number | null>(start.amountPence)
  const [method, setMethod] = useState<string>(receipt?.method ?? 'none')
  const [reference, setReference] = useState(receipt?.reference ?? '')
  const [notes, setNotes] = useState(receipt?.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const invoices = useApiQuery('invoices.list', { clientId: client?.id ?? 0, filter: 'all', kind: 'invoice', limit: 200 }, { enabled: client !== null })
  const saveCall = useApiMutation('receipts.save', { invalidates: WORK_QUERIES })
  const removeCall = useApiMutation('receipts.delete', { invalidates: WORK_QUERIES })
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))

  const open = (invoices.data?.rows ?? []).filter((i) => i.status === 'open' || i.id === invoiceId)
  const invoiceOptions: SelectOption<string>[] = [{ value: 'none', label: 'On account (no particular invoice)' }, ...open.map((i) => ({ value: String(i.id), label: `${i.number} · ${i.owedPence > 0 ? `${formatAmountText(i.owedPence)} owed` : 'settled'}${i.dueDate ? ` · due ${formatDate(i.dueDate)}` : ''}` }))]
  if (receipt?.invoice && !invoiceOptions.some((o) => o.value === String(receipt.invoice?.id))) invoiceOptions.push({ value: String(receipt.invoice.id), label: receipt.invoice.number ?? 'Invoice' })
  const chosen = open.find((i) => i.id === invoiceId)

  const save = (): void => {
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
    saveCall.mutate(receipt ? { id: receipt.id, values } : { values }, {
      onSuccess: (r) => {
        toast.success(receipt ? 'Receipt saved' : r.amountPence < 0 ? `Refund of ${formatAmountText(-r.amountPence)} recorded` : `${formatAmountText(r.amountPence)} recorded`, { description: `${r.client.name}${r.invoice ? ` · ${r.invoice.number}` : ' · on account'}` })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        if (f.field && RECEIPT_FIELDS.includes(f.field)) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const remove = async (): Promise<void> => {
    if (!receipt) return
    if (!(await confirm({ title: 'Delete this receipt?', body: `${formatAmountText(receipt.amountPence)} from ${receipt.client.name}, received ${formatDate(receipt.receivedOn)}, goes from the record. Receipts are records the practice must keep; this can’t be undone.`, confirmLabel: 'Delete receipt', tone: 'danger' }))) return
    removeCall.mutate(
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

  return {
    receipt,
    today,
    onClose,
    client,
    chooseClient: (c) => {
      setClient(c)
      setInvoiceId(null)
      clear('clientId')
    },
    invoiceChoice: invoiceId === null ? 'none' : String(invoiceId),
    chooseInvoice: (v) => {
      const id = v === 'none' ? null : Number(v)
      setInvoiceId(id)
      const inv = open.find((i) => i.id === id)
      if (inv && amount === null && inv.owedPence > 0) setAmount(inv.owedPence)
      clear('invoiceId')
    },
    invoiceOptions,
    invoicesLoading: invoices.isPending,
    chosen: chosen ? { number: chosen.number, owedPence: chosen.owedPence } : null,
    receivedOn,
    setReceivedOn: (v) => {
      setReceivedOn(v)
      clear('receivedOn')
    },
    amount,
    setAmount: (v) => {
      setAmount(v)
      clear('amountPence')
    },
    setAmountProblem: (message) => (message ? setErrors((e) => ({ ...e, amountPence: message })) : clear('amountPence')),
    method,
    setMethod,
    reference,
    setReference,
    notes,
    setNotes,
    errors,
    problem,
    saving: saveCall.isPending,
    save,
    canDelete: receipt?.can.delete ?? false,
    remove: () => {
      void remove()
    },
    removing: removeCall.isPending
  }
}
