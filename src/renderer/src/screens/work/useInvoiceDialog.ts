/**
 * One invoice or credit note, opened: state and actions for
 * InvoiceDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the work domain.
 *
 * The channels:
 *  - `invoices.get`: the invoice, once it has an id (a new one is written in
 *    InvoiceEditor first, and opened here once it is saved);
 *  - `invoices.reopen` and `invoices.delete`, each after asking;
 *    `invoices.print` and `invoices.savePdf`;
 *  - `invoices.markPaid`, `invoices.cancel` and `invoices.save` (the due
 *    date, reference and notes of an issued invoice), from the three forms.
 *
 * Every change invalidates through WORK_QUERIES. Each form starts afresh
 * whenever it is opened, as it did when it was its own component. Record a
 * receipt, a receipt opened from the list and Credit note open dialogs of
 * their own (ReceiptDialog, and InvoiceDialog for the new credit note),
 * which the container draws over the details; so does InvoiceEditor, for a
 * new invoice and for a draft.
 *
 *   const s = useInvoiceDialog(invoiceId, onClose)
 *   if (s.status === 'ready') <InvoiceDialogView {...s} showClientLink={showClientLink} />
 */
import { useState } from 'react'
import type { InvoiceDetail, ReceiptRow } from '@shared/contracts/work'
import { INVOICE_KIND_LABELS } from '@shared/domain/work'
import type { CivilDate } from '@shared/domain/dates'
import { roleAtLeast } from '@shared/domain/roles'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { WORK_QUERIES, useToday } from './kit'

/** What is drawn over the details: a form, Record a receipt or a new credit note; null for none. */
export type InvoiceSub = 'receipt' | 'credit' | 'paid' | 'cancel' | 'details' | null

export interface MarkPaidState {
  paidOn: CivilDate | null
  /** Change the date, clearing its refusal. */
  setPaidOn: (v: CivilDate | null) => void
  /** A refusal on the date. */
  error: string | null
  /** A refusal that belongs to no field. */
  problem: string | null
  saving: boolean
  save: () => void
}

export interface CancelState {
  reason: string
  /** Change the reason, clearing its refusal. */
  setReason: (v: string) => void
  error: string | null
  problem: string | null
  saving: boolean
  save: () => void
}

export interface EditDetailsState {
  dueDate: CivilDate | null
  setDueDate: (v: CivilDate | null) => void
  reference: string
  setReference: (v: string) => void
  notes: string
  setNotes: (v: string) => void
  /** A refusal on one field (`dueDate`, `reference` or `notes`), by field name. */
  errors: Record<string, string>
  problem: string | null
  saving: boolean
  save: () => void
}

/** A new invoice: InvoiceEditor writes it, and `saved` opens it here once it has an id. */
export interface InvoiceNew {
  status: 'new'
  saved: (invoiceId: number) => void
}

export interface InvoiceOpening {
  status: 'opening'
  onClose: () => void
}

export interface InvoiceLoadFailed {
  status: 'problem'
  onClose: () => void
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

/** A draft: InvoiceEditor changes it. */
export interface InvoiceDraft {
  status: 'draft'
  invoice: InvoiceDetail
}

/** An issued (open, paid or cancelled) invoice or credit note. */
export interface InvoiceDetailsState {
  status: 'ready'
  invoice: InvoiceDetail
  today: CivilDate
  /** "Invoice" or "Credit note". */
  kindLabel: string
  /**
   * What has been received against an invoice: its total less what is
   * still owed and what its credit notes take off (main's credited total,
   * P3.23). Drawn only for an invoice that is not cancelled.
   */
  receivedPence: number
  /** Delete is offered: the invoice allows it and the person is a partner. */
  canDelete: boolean
  onClose: () => void
  printing: boolean
  print: () => void
  savingPdf: boolean
  savePdf: () => void
  deleting: boolean
  /** Delete, after asking; closes the dialog once deleted. */
  remove: () => void
  reopening: boolean
  /** Reopen, after asking. */
  reopen: () => void
  /** Close the dialog and go to the client's work. */
  openClientFile: () => void
  sub: InvoiceSub
  /** Open a form (starting afresh), Record a receipt or a new credit note. */
  show: (sub: Exclude<InvoiceSub, null>) => void
  closeSub: () => void
  /** A receipt opened from the list, to change; null for none. */
  editingReceipt: ReceiptRow | null
  editReceipt: (receipt: ReceiptRow) => void
  closeEditReceipt: () => void
  markPaid: MarkPaidState
  cancel: CancelState
  details: EditDetailsState
}

export type InvoiceDialogState = InvoiceNew | InvoiceOpening | InvoiceLoadFailed | InvoiceDraft | InvoiceDetailsState

export function useInvoiceDialog(invoiceId: number | null, onClose: () => void): InvoiceDialogState {
  const [id, setId] = useState<number | null>(invoiceId)
  const q = useApiQuery('invoices.get', { id: id ?? 0 }, { enabled: id !== null })
  const actor = useActor()
  const today = useToday()
  const confirm = useConfirm()
  const [sub, setSub] = useState<InvoiceSub>(null)
  const [editingReceipt, setEditingReceipt] = useState<ReceiptRow | null>(null)
  const reopenSave = useApiMutation('invoices.reopen', { invalidates: WORK_QUERIES })
  const removeSave = useApiMutation('invoices.delete', { invalidates: WORK_QUERIES })
  const printCall = useApiMutation('invoices.print')
  const pdfCall = useApiMutation('invoices.savePdf')

  // ── Mark paid ──
  const [paidOn, setPaidOnRaw] = useState<CivilDate | null>(today)
  const [paidError, setPaidError] = useState<string | null>(null)
  const [paidProblem, setPaidProblem] = useState<string | null>(null)
  const markPaidSave = useApiMutation('invoices.markPaid', { invalidates: WORK_QUERIES })

  // ── Cancel ──
  const [reason, setReasonRaw] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [cancelProblem, setCancelProblem] = useState<string | null>(null)
  const cancelSave = useApiMutation('invoices.cancel', { invalidates: WORK_QUERIES })

  // ── Edit details ──
  const [dueDate, setDueDate] = useState<CivilDate | null>(null)
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({})
  const [detailProblem, setDetailProblem] = useState<string | null>(null)
  const detailsSave = useApiMutation('invoices.save', { invalidates: WORK_QUERIES })

  if (id === null) return { status: 'new', saved: setId }
  if (q.isError) return { status: 'problem', onClose, error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
  if (!q.data) return { status: 'opening', onClose }
  const d = q.data
  if (d.status === 'draft') return { status: 'draft', invoice: d }

  const kindLabel = INVOICE_KIND_LABELS[d.kind]
  const closeSub = (): void => setSub(null)

  const reopen = async (): Promise<void> => {
    const ok = await confirm({ title: `Reopen ${d.number}?`, body: d.status === 'paid' ? 'It goes back to open and counts as owed again.' : 'It goes back to open and counts as owed again. Work in progress that was on it stays unbilled.', confirmLabel: 'Reopen' })
    if (!ok) return
    reopenSave.mutate({ id: d.id }, { onSuccess: (r) => toast.success(`${d.number} reopened`, { description: r.note ?? undefined }), onError: (e) => toast.error('It couldn’t be reopened', { description: e.message }) })
  }

  const remove = async (): Promise<void> => {
    const ok = await confirm({ title: `Delete ${d.number}?`, body: `Its number is never given again, so the sequence will have a gap. Invoices are records the practice must keep; cancelling it instead keeps the record. This can’t be undone.`, confirmLabel: `Delete ${kindLabel.toLowerCase()}`, tone: 'danger' })
    if (!ok) return
    removeSave.mutate(
      { id: d.id },
      {
        onSuccess: () => {
          toast.success(`${d.number} deleted`)
          onClose()
        },
        onError: (e) => toast.error('It couldn’t be deleted', { description: e.message })
      }
    )
  }

  const print = (): void => printCall.mutate({ id: d.id }, { onSuccess: (r) => (r.printed ? toast.success(`${d.number} sent to the printer`) : toast.info('Printing cancelled')), onError: (e) => toast.error('It couldn’t be printed', { description: e.message }) })
  const savePdf = (): void => pdfCall.mutate({ id: d.id }, { onSuccess: (r) => (r.saved ? toast.success(`${d.number} saved as a PDF`, { description: r.path ?? undefined, durationMs: 9000 }) : toast.info('Nothing saved')), onError: (e) => toast.error('The PDF couldn’t be saved', { description: e.message }) })

  const show = (next: Exclude<InvoiceSub, null>): void => {
    if (next === 'paid') {
      setPaidOnRaw(today)
      setPaidError(null)
      setPaidProblem(null)
    } else if (next === 'cancel') {
      setReasonRaw('')
      setReasonError(null)
      setCancelProblem(null)
    } else if (next === 'details') {
      setDueDate(d.dueDate)
      setReference(d.reference ?? '')
      setNotes(d.notes ?? '')
      setDetailErrors({})
      setDetailProblem(null)
    }
    setSub(next)
  }

  const savePaid = (): void => {
    if (!paidOn) {
      setPaidError('Enter the date it was paid.')
      return
    }
    markPaidSave.mutate(
      { id: d.id, paidOn },
      {
        onSuccess: () => {
          toast.success(`${d.number} marked paid`)
          closeSub()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field === 'paidOn') setPaidError(f.message)
          else setPaidProblem(f.message)
        }
      }
    )
  }

  const saveCancel = (): void => {
    if (!reason.trim()) {
      setReasonError('Say why it is cancelled, so the rest of the practice knows.')
      return
    }
    cancelSave.mutate(
      { id: d.id, reason: reason.trim() },
      {
        onSuccess: (r) => {
          toast.success(`${d.number} cancelled`, { description: r.note ?? undefined })
          closeSub()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field === 'reason') setReasonError(f.message)
          else setCancelProblem(f.message)
        }
      }
    )
  }

  const saveDetails = (): void =>
    detailsSave.mutate(
      { id: d.id, values: { dueDate, reference: reference.trim() || null, notes: notes.trim() || null } },
      {
        onSuccess: () => {
          toast.success(`${d.number} saved`)
          closeSub()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field && ['dueDate', 'reference', 'notes'].includes(f.field)) setDetailErrors({ [f.field]: f.message })
          else setDetailProblem(f.message)
        }
      }
    )

  return {
    status: 'ready',
    invoice: d,
    today,
    kindLabel,
    receivedPence: (d.kind === 'invoice' ? d.grossPence - d.owedPence : 0) - d.creditedPence,
    canDelete: d.can.delete && roleAtLeast(actor?.role, 'partner'),
    onClose,
    printing: printCall.isPending,
    print,
    savingPdf: pdfCall.isPending,
    savePdf,
    deleting: removeSave.isPending,
    remove: () => {
      void remove()
    },
    reopening: reopenSave.isPending,
    reopen: () => {
      void reopen()
    },
    openClientFile: () => {
      onClose()
      navigate('clientFile', { clientId: d.client.id, tab: 'work' })
    },
    sub,
    show,
    closeSub,
    editingReceipt,
    editReceipt: setEditingReceipt,
    closeEditReceipt: () => setEditingReceipt(null),
    markPaid: {
      paidOn,
      setPaidOn: (v) => {
        setPaidOnRaw(v)
        setPaidError(null)
      },
      error: paidError,
      problem: paidProblem,
      saving: markPaidSave.isPending,
      save: savePaid
    },
    cancel: {
      reason,
      setReason: (v) => {
        setReasonRaw(v)
        setReasonError(null)
      },
      error: reasonError,
      problem: cancelProblem,
      saving: cancelSave.isPending,
      save: saveCancel
    },
    details: {
      dueDate,
      setDueDate,
      reference,
      setReference,
      notes,
      setNotes,
      errors: detailErrors,
      problem: detailProblem,
      saving: detailsSave.isPending,
      save: saveDetails
    }
  }
}
