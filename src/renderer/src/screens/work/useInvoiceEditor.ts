/**
 * A draft invoice or credit note, being written: state and actions for
 * InvoiceEditorView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the work domain.
 *
 * The channels:
 *  - `clients.get`: the client a new one was opened for (a client file's
 *    New invoice, a credit note against an invoice);
 *  - `billing.settings`: the practice's default VAT rate, for a new line;
 *  - `invoices.list`: the client's invoices, for a credit note's Against
 *    invoice;
 *  - `invoices.save` (Save draft, and the first step of Save and issue),
 *    `invoices.issue` (its second step) and `invoices.delete` (Delete draft,
 *    after asking), each with its toast and invalidating through
 *    WORK_QUERIES.
 *
 * It says the editor is opening until the client and the settings have
 * come, then starts the form from them once (the client chosen, and the
 * draft's lines or one empty line at the default VAT rate), as it did when
 * the form was drawn only once they had. Also here: the lines as typed, with
 * each one's VAT and total and the totals to the penny (invoiceTotals and
 * vatOn, @shared/domain/money); the rules main keeps (validateInvoiceInput),
 * numbered as the lines are shown, an empty extra line left out; main's
 * refusals put by the field or line they name; and the draft a retry saves
 * to, so a refused issue never makes a second draft or switches its kind.
 *
 *   const s = useInvoiceEditor(invoice, prefill, onClose, onSaved)
 *   <InvoiceEditorView {...s} />
 */
import { useState } from 'react'
import type { InvoiceDetail, InvoiceInput, InvoiceKind, InvoiceLineInput, VatRate } from '@shared/contracts/work'
import { INVOICE_KIND_LABELS, VAT_RATE_PERCENT } from '@shared/domain/work'
import type { CivilDate } from '@shared/domain/dates'
import { validateInvoiceInput } from '@shared/domain/invoices'
import { invoiceTotals, vatOn } from '@shared/domain/money'
import type { SelectOption } from '@renderer/components/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatAmountText, formatDate } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { WORK_QUERIES, useToday } from './kit'

/** What a new invoice or credit note starts with (a client file, a credit note against an invoice). */
export interface InvoicePrefill {
  clientId?: number | null
  kind?: InvoiceKind
  creditsInvoiceId?: number | null
}

/** The client chosen, as ClientPicker shows it; null for none yet. */
export type InvoiceClient = { id: number; name: string; code: string } | null

/** One line, as typed, with what it comes to. */
export interface InvoiceLineState {
  /** Stays with the line while it is typed in, moved or another is removed. */
  key: number
  description: string
  /** A service kind's key, or `none`. */
  service: string
  /** Before VAT; null while the box is empty. */
  netPence: number | null
  vatRate: VatRate
  /** The VAT on it at its rate, to the penny as typed. */
  vatPence: number
  /** Its net and VAT together. */
  grossPence: number
  /** The line was refused (by the rules main keeps, or by main). */
  refused: boolean
  /** The amount box's typing mistake, else the line's refusal; null for none. */
  error: string | null
}

/** Until the client and the practice's settings have come. */
export interface InvoiceEditorOpening {
  status: 'opening'
  /** A draft is opening, not a new invoice. */
  draft: boolean
  onClose: () => void
}

export interface InvoiceEditorReady {
  status: 'ready'
  /** The draft being changed; null for a new one. */
  invoice: InvoiceDetail | null
  today: CivilDate
  kind: InvoiceKind
  setKind: (kind: InvoiceKind) => void
  /**
   * The Kind switch is offered: nothing is saved yet and no kind was asked
   * for. Once a draft exists its kind is fixed (invoices.save keeps the
   * stored kind), so a retry can't confirm one kind and issue another.
   */
  canChooseKind: boolean
  client: InvoiceClient
  /** Choose the client, clearing the invoice credited and the client's refusal. */
  chooseClient: (client: InvoiceClient) => void
  /** For a credit note: the invoice it is against; null for none in particular. */
  creditsInvoiceId: number | null
  setCreditsInvoiceId: (id: number | null) => void
  /** The client's open and paid invoices a credit note can be against (and the one it is against already). */
  creditTargets: SelectOption<string>[]
  /** The client's invoices are being read. */
  creditTargetsLoading: boolean
  invoiceDate: CivilDate | null
  /** Change the invoice date, clearing its refusal. */
  setInvoiceDate: (v: CivilDate | null) => void
  dueDate: CivilDate | null
  /** Change the due date, clearing its refusal. */
  setDueDate: (v: CivilDate | null) => void
  reference: string
  setReference: (v: string) => void
  notes: string
  setNotes: (v: string) => void
  lines: InvoiceLineState[]
  /** Change a line's description, clearing the line's refusal. */
  setLineDescription: (key: number, description: string) => void
  setLineService: (key: number, service: string) => void
  /** Change a line's amount before VAT, clearing the line's refusal. */
  setLineNet: (key: number, netPence: number | null) => void
  setLineVatRate: (key: number, vatRate: VatRate) => void
  /** The amount box's typing mistake, or null once it reads as an amount again. */
  setLineAmountProblem: (key: number, message: string | null) => void
  /** Add an empty line at the practice's default VAT rate. */
  addLine: () => void
  removeLine: (key: number) => void
  totals: { netPence: number; vatPence: number; grossPence: number }
  /** A refusal on one field (`clientId`, `creditsInvoiceId`, `invoiceDate`, `dueDate`, `reference`, `notes` or `lines`), by field name. */
  errors: Record<string, string>
  /** A refusal that belongs to no field. */
  problem: string | null
  /** The draft is being saved (Save draft, or Save and issue's first step). */
  saving: boolean
  /** Save and issue is under way. */
  issuing: boolean
  /** Saving or issuing: the form is held. */
  busy: boolean
  saveDraft: () => void
  /** Save and issue, after asking. */
  saveAndIssue: () => void
  /** Delete draft, after asking; closes the editor once deleted. Offered for a draft that exists. */
  remove: () => void
  removing: boolean
  onClose: () => void
}

export type InvoiceEditorState = InvoiceEditorOpening | InvoiceEditorReady

interface LineDraft {
  key: number
  description: string
  service: string
  netPence: number | null
  vatRate: VatRate
}

let nextKey = 1
const emptyLine = (vatRate: VatRate): LineDraft => ({ key: nextKey++, description: '', service: 'none', netPence: null, vatRate })

/** The lines a form starts with: the draft's, or one empty line at the default VAT rate. */
const startLines = (invoice: InvoiceDetail | null, vatRate: VatRate): LineDraft[] =>
  invoice && invoice.lines.length ? invoice.lines.map((l) => ({ key: nextKey++, description: l.description, service: l.service ?? 'none', netPence: l.netPence, vatRate: l.vatRate })) : [emptyLine(vatRate)]

/** The record without the line's entry (the same record when it has none). */
const withoutLine = (record: Record<number, string>, key: number): Record<number, string> => (key in record ? Object.fromEntries(Object.entries(record).filter(([k]) => Number(k) !== key)) : record)

export function useInvoiceEditor(invoice: InvoiceDetail | null, prefill: InvoicePrefill | undefined, onClose: () => void, onSaved: (invoiceId: number) => void): InvoiceEditorState {
  const prefillClient = useApiQuery('clients.get', { id: prefill?.clientId ?? 0 }, { enabled: !invoice && !!prefill?.clientId })
  const settings = useApiQuery('billing.settings', undefined)
  const today = useToday()
  const confirm = useConfirm()
  // Set once the client and the settings have come, when the form starts from them.
  const [started, setStarted] = useState(false)
  const [client, setClient] = useState<InvoiceClient>(null)
  const [kind, setKind] = useState<InvoiceKind>(invoice?.kind ?? prefill?.kind ?? 'invoice')
  const [creditsInvoiceId, setCreditsInvoiceId] = useState<number | null>(invoice?.creditsInvoice?.id ?? prefill?.creditsInvoiceId ?? null)
  const [invoiceDate, setInvoiceDate] = useState<CivilDate | null>(invoice?.invoiceDate ?? null)
  const [dueDate, setDueDate] = useState<CivilDate | null>(invoice?.dueDate ?? null)
  const [reference, setReference] = useState(invoice?.reference ?? '')
  const [notes, setNotes] = useState(invoice?.notes ?? '')
  const [lines, setLines] = useState<LineDraft[]>([])
  const [lineErrors, setLineErrors] = useState<Record<number, string>>({})
  // A typing mistake in a line's amount box, kept apart from lineErrors so editing the description can't hide it.
  const [amountErrors, setAmountErrors] = useState<Record<number, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [issuing, setIssuing] = useState(false)
  // The draft this editor saves to: set by the first save, so a retry after a refused issue changes that draft rather than making another.
  const [draftId, setDraftId] = useState<number | null>(invoice?.id ?? null)
  const targets = useApiQuery('invoices.list', { clientId: client?.id ?? 0, filter: 'all', kind: 'invoice', limit: 200 }, { enabled: client !== null && kind === 'credit_note' })
  const save = useApiMutation('invoices.save', { invalidates: WORK_QUERIES })
  const issue = useApiMutation('invoices.issue', { invalidates: WORK_QUERIES })
  const removeCall = useApiMutation('invoices.delete', { invalidates: WORK_QUERIES })

  const defaultVatRate: VatRate = settings.data?.defaultVatRate ?? 'standard'
  if (!started) {
    const waiting = (!invoice && !!prefill?.clientId && !prefillClient.data && !prefillClient.isError) || (!settings.data && !settings.isError)
    if (!waiting) {
      // The form starts from what has come, once: React draws this again straight away with it.
      setStarted(true)
      setClient(invoice ? { id: invoice.client.id, name: invoice.client.name, code: invoice.client.code } : prefillClient.data ? { id: prefillClient.data.id, name: prefillClient.data.name, code: prefillClient.data.code } : null)
      setLines(startLines(invoice, defaultVatRate))
    }
    return { status: 'opening', draft: invoice !== null, onClose }
  }

  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  const setLine = (key: number, patch: Partial<LineDraft>): void => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const shown: InvoiceLineState[] = lines.map((l) => {
    const vatPence = vatOn(l.netPence ?? 0, VAT_RATE_PERCENT[l.vatRate])
    return { ...l, vatPence, grossPence: (l.netPence ?? 0) + vatPence, refused: l.key in lineErrors, error: amountErrors[l.key] ?? lineErrors[l.key] ?? null }
  })
  const totals = invoiceTotals(shown.map((l) => ({ netPence: l.netPence ?? 0, vatPence: l.vatPence })))
  const creditTargets: SelectOption<string>[] = (targets.data?.rows ?? []).filter((i) => i.status === 'open' || i.status === 'paid').map((i) => ({ value: String(i.id), label: `${i.number} · ${formatAmountText(i.grossPence)}${i.invoiceDate ? ` · ${formatDate(i.invoiceDate)}` : ''}` }))
  if (invoice?.creditsInvoice && !creditTargets.some((o) => o.value === String(invoice.creditsInvoice?.id))) creditTargets.unshift({ value: String(invoice.creditsInvoice.id), label: invoice.creditsInvoice.number ?? 'Invoice' })

  const values = (): InvoiceInput | null => {
    const next: Record<string, string> = {}
    if (!client) next.clientId = kind === 'credit_note' ? 'Choose the client the credit note is for.' : 'Choose the client to invoice.'
    // An empty line is left out while there are others; the rest are checked by the rules main keeps, numbered as they are shown.
    const skipped = (l: LineDraft): boolean => lines.length > 1 && !l.description.trim() && l.netPence === null
    const lineProblems: Record<number, string> = {}
    for (const p of validateInvoiceInput({ invoiceDate, dueDate, lines })) {
      const m = /^lines\.(\d+)\./.exec(p.field)
      const line = m ? lines[Number(m[1])] : undefined
      if (line) {
        if (!skipped(line) && !(line.key in lineProblems)) lineProblems[line.key] = p.message
      } else if (!(p.field in next)) next[p.field] = p.message
    }
    const cleaned: InvoiceLineInput[] = lines.filter((l) => !skipped(l)).map((l) => ({ description: l.description.trim(), service: l.service === 'none' ? null : l.service, netPence: l.netPence ?? 0, vatRate: l.vatRate }))
    if (Object.keys(lineProblems).length) setLineErrors(lineProblems)
    const mistyped = lines.some((l) => l.key in amountErrors)
    if (Object.keys(next).length || Object.keys(lineProblems).length || mistyped || Object.values(errors).some(Boolean)) {
      setErrors((e) => ({ ...e, ...next }))
      return null
    }
    return { clientId: client!.id, kind, creditsInvoiceId: kind === 'credit_note' ? creditsInvoiceId : null, invoiceDate, dueDate, reference: reference.trim() || null, notes: notes.trim() || null, lines: cleaned }
  }

  const fail = (err: unknown): void => {
    const f = refusedField(err)
    const m = /^lines\.(\d+)\./.exec(f.field ?? '')
    if (m) {
      const key = lines[Number(m[1])]?.key
      if (key !== undefined) setLineErrors({ [key]: f.message })
      else setProblem(f.message)
    } else if (f.field && ['clientId', 'creditsInvoiceId', 'invoiceDate', 'dueDate', 'reference', 'notes', 'lines'].includes(f.field)) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }

  const busy = save.isPending || issuing
  const saveDraft = (): void => {
    if (busy) return
    setProblem(null)
    const v = values()
    if (!v) return
    save.mutate(draftId !== null ? { id: draftId, values: v } : { values: v }, {
      onSuccess: (r) => {
        setDraftId(r.invoice.id)
        toast.success(draftId !== null ? 'Draft saved' : `Draft ${INVOICE_KIND_LABELS[kind].toLowerCase()} made`, { description: `${r.invoice.client.name} · ${formatAmountText(r.invoice.grossPence)}` })
        onSaved(r.invoice.id)
      },
      onError: fail
    })
  }

  const saveAndIssue = async (): Promise<void> => {
    if (busy) return
    setProblem(null)
    const v = values()
    if (!v) return
    if (v.lines!.length === 0) {
      setErrors((e) => ({ ...e, lines: `Add at least one line before issuing the ${INVOICE_KIND_LABELS[kind].toLowerCase()}.` }))
      return
    }
    // Issuing dates an undated invoice today, and the due date can't be before that (as invoices.issue checks).
    if (!invoiceDate && dueDate && dueDate < today) {
      setErrors((e) => ({ ...e, dueDate: `The due date can’t be before today, the date the ${INVOICE_KIND_LABELS[kind].toLowerCase()} gets when it is issued.` }))
      return
    }
    const ok = await confirm({
      title: `Issue this ${INVOICE_KIND_LABELS[kind].toLowerCase()} for ${formatAmountText(totals.grossPence)}?`,
      body: `It gets the next number and its lines are fixed from then on. ${kind === 'invoice' ? 'A mistake is put right with a credit note.' : ''}`.trim(),
      confirmLabel: 'Issue'
    })
    if (!ok) return
    setIssuing(true)
    let madeDraft = false
    try {
      const saved = await save.mutateAsync(draftId !== null ? { id: draftId, values: v } : { values: v })
      madeDraft = draftId === null
      setDraftId(saved.invoice.id)
      const issued = await issue.mutateAsync({ id: saved.invoice.id, invoiceDate, dueDate })
      toast.success(`${INVOICE_KIND_LABELS[kind]} ${issued.invoice.number} issued`, { description: issued.note ?? undefined })
      onSaved(issued.invoice.id)
    } catch (err) {
      fail(err)
      if (madeDraft) toast.info(`Saved as a draft ${INVOICE_KIND_LABELS[kind].toLowerCase()}, not issued`, { description: 'Put right what’s shown, then issue it again.' })
    } finally {
      setIssuing(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (!invoice) return
    if (!(await confirm({ title: 'Delete this draft?', body: `The draft ${INVOICE_KIND_LABELS[invoice.kind].toLowerCase()} for ${invoice.client.name} goes.${invoice.wipEntries ? ` The ${invoice.wipEntries === 1 ? 'work in progress entry' : `${invoice.wipEntries} work in progress entries`} on it ${invoice.wipEntries === 1 ? 'is' : 'are'} unbilled again.` : ''}`, confirmLabel: 'Delete draft', tone: 'danger' }))) return
    removeCall.mutate(
      { id: invoice.id },
      {
        onSuccess: () => {
          toast.success('Draft deleted')
          onClose()
        },
        onError: (err) => setProblem(refusedField(err).message)
      }
    )
  }

  return {
    status: 'ready',
    invoice,
    today,
    kind,
    setKind,
    canChooseKind: draftId === null && !prefill?.kind,
    client,
    chooseClient: (c) => {
      setClient(c)
      setCreditsInvoiceId(null)
      clear('clientId')
    },
    creditsInvoiceId,
    setCreditsInvoiceId,
    creditTargets,
    creditTargetsLoading: targets.isPending,
    invoiceDate,
    setInvoiceDate: (v) => {
      setInvoiceDate(v)
      clear('invoiceDate')
    },
    dueDate,
    setDueDate: (v) => {
      setDueDate(v)
      clear('dueDate')
    },
    reference,
    setReference,
    notes,
    setNotes,
    lines: shown,
    setLineDescription: (key, description) => {
      setLine(key, { description })
      setLineErrors((le) => withoutLine(le, key))
    },
    setLineService: (key, service) => setLine(key, { service }),
    setLineNet: (key, netPence) => {
      setLine(key, { netPence })
      setLineErrors((le) => withoutLine(le, key))
    },
    setLineVatRate: (key, vatRate) => setLine(key, { vatRate }),
    setLineAmountProblem: (key, message) => setAmountErrors((ae) => (message ? { ...ae, [key]: message } : withoutLine(ae, key))),
    addLine: () => setLines((ls) => [...ls, emptyLine(defaultVatRate)]),
    removeLine: (key) => setLines((ls) => ls.filter((x) => x.key !== key)),
    totals,
    errors,
    problem,
    saving: save.isPending,
    issuing,
    busy,
    saveDraft,
    saveAndIssue: () => {
      void saveAndIssue()
    },
    remove: () => {
      void remove()
    },
    removing: removeCall.isPending,
    onClose
  }
}
