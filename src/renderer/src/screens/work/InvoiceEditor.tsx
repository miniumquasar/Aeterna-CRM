/**
 * A draft invoice or credit note: the client, dates, reference, the lines
 * with VAT each (totals to the penny as you type) and notes; Save draft, or
 * Save and issue, which gives it its number. Owned by the work domain.
 */
import { useState } from 'react'
import { Plus, Send, X } from 'lucide-react'
import { SERVICE_KINDS } from '@shared/domain/clients'
import type { InvoiceDetail, InvoiceInput, InvoiceKind, InvoiceLineInput, VatRate } from '@shared/contracts/work'
import { INVOICE_KINDS, INVOICE_KIND_LABELS, VAT_RATES, VAT_RATE_LABELS, VAT_RATE_PERCENT } from '@shared/domain/work'
import { validateInvoiceInput } from '@shared/domain/invoices'
import { vatOn, invoiceTotals } from '@shared/domain/money'
import { Amount, DateInput, Field, GlassButton, MoneyInput, Segmented, Select, TextArea, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatAmountText, formatDate } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { WORK_QUERIES, WorkFormDialog, useToday } from './kit'

export interface InvoicePrefill {
  clientId?: number | null
  kind?: InvoiceKind
  creditsInvoiceId?: number | null
}

export interface InvoiceEditorProps {
  /** The draft to change, or null for a new one. */
  invoice: InvoiceDetail | null
  prefill?: InvoicePrefill
  onClose: () => void
  /** After saving (and issuing): the invoice's id, so the caller can show it. */
  onSaved: (invoiceId: number) => void
}

type ClientRef = { id: number; name: string; code: string } | null

interface LineDraft {
  key: number
  description: string
  service: string;
  netPence: number | null
  vatRate: VatRate
}

let nextKey = 1
const emptyLine = (vatRate: VatRate): LineDraft => ({ key: nextKey++, description: '', service: 'none', netPence: null, vatRate })

const SERVICE_OPTIONS = [{ value: 'none', label: 'No service' }, ...SERVICE_KINDS.map((s) => ({ value: s.key, label: s.label }))]
const VAT_OPTIONS = VAT_RATES.map((r) => ({ value: r, label: VAT_RATE_LABELS[r] }))

export function InvoiceEditor({ invoice, prefill, onClose, onSaved }: InvoiceEditorProps): JSX.Element {
  const prefillClient = useApiQuery('clients.get', { id: prefill?.clientId ?? 0 }, { enabled: !invoice && !!prefill?.clientId })
  const settings = useApiQuery('billing.settings', undefined)
  const waiting = (!invoice && !!prefill?.clientId && !prefillClient.data && !prefillClient.isError) || (!settings.data && !settings.isError)
  if (waiting) {
    return (
      <WorkFormDialog open onClose={onClose} title={invoice ? 'Draft' : 'New invoice'} saveLabel="Save draft" saving={false} onSave={() => undefined} what="change invoices">
        <p className="text-sm text-fg-muted">Opening…</p>
      </WorkFormDialog>
    )
  }
  const startClient: ClientRef = invoice ? { id: invoice.client.id, name: invoice.client.name, code: invoice.client.code } : prefillClient.data ? { id: prefillClient.data.id, name: prefillClient.data.name, code: prefillClient.data.code } : null
  return <EditorForm invoice={invoice} prefill={prefill} startClient={startClient} defaultVatRate={settings.data?.defaultVatRate ?? 'standard'} onClose={onClose} onSaved={onSaved} />
}

function EditorForm({ invoice, prefill, startClient, defaultVatRate, onClose, onSaved }: { invoice: InvoiceDetail | null; prefill?: InvoicePrefill; startClient: ClientRef; defaultVatRate: VatRate; onClose: () => void; onSaved: (id: number) => void }): JSX.Element {
  const today = useToday()
  const confirm = useConfirm()
  const [client, setClient] = useState<ClientRef>(startClient)
  const [kind, setKind] = useState<InvoiceKind>(invoice?.kind ?? prefill?.kind ?? 'invoice')
  const [creditsInvoiceId, setCreditsInvoiceId] = useState<number | null>(invoice?.creditsInvoice?.id ?? prefill?.creditsInvoiceId ?? null)
  const [invoiceDate, setInvoiceDate] = useState<string | null>(invoice?.invoiceDate ?? null)
  const [dueDate, setDueDate] = useState<string | null>(invoice?.dueDate ?? null)
  const [reference, setReference] = useState(invoice?.reference ?? '')
  const [notes, setNotes] = useState(invoice?.notes ?? '')
  const [lines, setLines] = useState<LineDraft[]>(() =>
    invoice && invoice.lines.length ? invoice.lines.map((l) => ({ key: nextKey++, description: l.description, service: l.service ?? 'none', netPence: l.netPence, vatRate: l.vatRate })) : [emptyLine(defaultVatRate)]
  )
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
  const remove = useApiMutation('invoices.delete', { invalidates: WORK_QUERIES })
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))

  const totals = invoiceTotals(lines.map((l) => ({ netPence: l.netPence ?? 0, vatPence: vatOn(l.netPence ?? 0, VAT_RATE_PERCENT[l.vatRate]) })))
  const targetOptions = (targets.data?.rows ?? []).filter((i) => i.status === 'open' || i.status === 'paid').map((i) => ({ value: String(i.id), label: `${i.number} · ${formatAmountText(i.grossPence)}${i.invoiceDate ? ` · ${formatDate(i.invoiceDate)}` : ''}` }))
  if (invoice?.creditsInvoice && !targetOptions.some((o) => o.value === String(invoice.creditsInvoice?.id))) targetOptions.unshift({ value: String(invoice.creditsInvoice.id), label: invoice.creditsInvoice.number ?? 'Invoice' })

  const setLine = (key: number, patch: Partial<LineDraft>): void => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))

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

  const del = async (): Promise<void> => {
    if (!invoice) return
    if (!(await confirm({ title: 'Delete this draft?', body: `The draft ${INVOICE_KIND_LABELS[invoice.kind].toLowerCase()} for ${invoice.client.name} goes.${invoice.wipEntries ? ` The ${invoice.wipEntries === 1 ? 'work in progress entry' : `${invoice.wipEntries} work in progress entries`} on it ${invoice.wipEntries === 1 ? 'is' : 'are'} unbilled again.` : ''}`, confirmLabel: 'Delete draft', tone: 'danger' }))) return
    remove.mutate(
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

  return (
    <WorkFormDialog
      open
      onClose={onClose}
      title={invoice ? `Draft ${INVOICE_KIND_LABELS[invoice.kind].toLowerCase()}` : kind === 'credit_note' ? 'New credit note' : 'New invoice'}
      description={invoice ? `${invoice.client.name} (${invoice.client.code})` : 'A draft until it is issued, when it gets its number'}
      size="xl"
      saveLabel="Save draft"
      saving={busy}
      onSave={saveDraft}
      onRemove={invoice ? () => void del() : undefined}
      removeLabel="Delete draft"
      removing={remove.isPending}
      problem={problem}
      what={kind === 'credit_note' ? 'raise credit notes' : 'raise invoices'}
      testId="invoice-save-draft"
      secondary={
        <WriteButton icon={Send} loading={issuing} disabled={save.isPending} onClick={() => void saveAndIssue()} data-testid="invoice-issue">
          Save and issue…
        </WriteButton>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto]">
        <ClientPicker
          label="Client"
          value={client}
          onChange={(c) => {
            setClient(c)
            setCreditsInvoiceId(null)
            clear('clientId')
          }}
          error={errors.clientId ?? null}
        />
        {/* Once a draft exists its kind is fixed (invoices.save keeps the stored kind), so the switch goes: a retry can't confirm one kind and issue another. */}
        {draftId === null && !prefill?.kind && (
          <Field label="Kind">
            <Segmented label="Kind" value={kind} onChange={setKind} options={INVOICE_KINDS.map((k) => ({ value: k, label: INVOICE_KIND_LABELS[k] }))} />
          </Field>
        )}
      </div>
      {kind === 'credit_note' && client && (
        <Field label="Against invoice" optional hint="The credit comes off that invoice first; without one, off the oldest open invoice." error={errors.creditsInvoiceId ?? null}>
          <Select value={creditsInvoiceId === null ? '' : String(creditsInvoiceId)} placeholder={targets.isPending ? 'Reading the invoices…' : 'No particular invoice'} options={targetOptions} disabled={targets.isPending} onChange={(v) => setCreditsInvoiceId(v ? Number(v) : null)} />
        </Field>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label={kind === 'credit_note' ? 'Date' : 'Invoice date'} optional hint="Left empty, the day it is issued." error={errors.invoiceDate ?? null}>
          <DateInput
            value={invoiceDate}
            onChange={(v) => {
              setInvoiceDate(v)
              clear('invoiceDate')
            }}
          />
        </Field>
        {kind === 'invoice' && (
          <Field label="Due" optional hint="Left empty, the practice’s usual days to pay." error={errors.dueDate ?? null}>
            <DateInput
              value={dueDate}
              onChange={(v) => {
                setDueDate(v)
                clear('dueDate')
              }}
              min={invoiceDate ?? undefined}
            />
          </Field>
        )}
        <Field label="Client’s reference" optional error={errors.reference ?? null}>
          <TextInput value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Purchase order, their reference" maxLength={100} autoComplete="off" />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-[13px] font-medium leading-5 text-fg">Lines</legend>
        <div className="hidden grid-cols-[1fr_10rem_8.5rem_11rem_6rem_2.25rem] gap-2 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted md:grid">
          <span>Description</span>
          <span>Service</span>
          <span className="text-right">Net</span>
          <span>VAT</span>
          <span className="text-right">Total</span>
          <span />
        </div>
        {lines.map((l, i) => {
          const vat = vatOn(l.netPence ?? 0, VAT_RATE_PERCENT[l.vatRate])
          return (
            <div key={l.key} className="rounded-xl bg-fg/[0.03] p-2">
              <div className="grid grid-cols-1 items-start gap-2 md:grid-cols-[1fr_10rem_8.5rem_11rem_6rem_2.25rem]">
                <TextInput
                  value={l.description}
                  onChange={(e) => {
                    setLine(l.key, { description: e.target.value })
                    setLineErrors((le) => (l.key in le ? Object.fromEntries(Object.entries(le).filter(([k]) => Number(k) !== l.key)) : le))
                  }}
                  aria-label={`Line ${i + 1}: description`}
                  placeholder="What the fee is for"
                  maxLength={500}
                  invalid={l.key in lineErrors || undefined}
                  autoFocus={!!client && i === 0 && !invoice}
                />
                <Select aria-label={`Line ${i + 1}: service`} value={l.service} options={SERVICE_OPTIONS} onChange={(v) => setLine(l.key, { service: v })} />
                <MoneyInput
                  aria-label={`Line ${i + 1}: amount before VAT`}
                  value={l.netPence}
                  onChange={(p) => {
                    setLine(l.key, { netPence: p })
                    setLineErrors((le) => (l.key in le ? Object.fromEntries(Object.entries(le).filter(([k]) => Number(k) !== l.key)) : le))
                  }}
                  label={`Line ${i + 1}’s amount`}
                  onValidityChange={(msg) => setAmountErrors((ae) => (msg ? { ...ae, [l.key]: msg } : l.key in ae ? Object.fromEntries(Object.entries(ae).filter(([k]) => Number(k) !== l.key)) : ae))}
                />
                <Select aria-label={`Line ${i + 1}: VAT rate`} value={l.vatRate} options={VAT_OPTIONS} onChange={(v) => setLine(l.key, { vatRate: v })} />
                <span className="flex h-9 flex-col items-end justify-center text-sm">
                  <Amount pence={(l.netPence ?? 0) + vat} className="text-fg" />
                  <span className="text-[11px] text-fg-muted">VAT {formatAmountText(vat)}</span>
                </span>
                <GlassButton
                  variant="ghost"
                  iconOnly
                  icon={X}
                  aria-label={`Remove line ${i + 1}`}
                  disabled={lines.length === 1}
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                />
              </div>
              {(amountErrors[l.key] ?? lineErrors[l.key]) && (
                <p role="alert" className="mt-1 px-1 text-[13px] text-danger">
                  {amountErrors[l.key] ?? lineErrors[l.key]}
                </p>
              )}
            </div>
          )
        })}
        {errors.lines && (
          <p role="alert" className="px-1 text-[13px] text-danger">
            {errors.lines}
          </p>
        )}
        <div className="flex items-center justify-between gap-4">
          <GlassButton size="sm" variant="ghost" icon={Plus} onClick={() => setLines((ls) => [...ls, emptyLine(defaultVatRate)])}>
            Add a line
          </GlassButton>
          <dl className="grid grid-cols-[auto_8rem] gap-x-4 gap-y-0.5 text-right text-sm">
            <dt className="text-fg-muted">Net</dt>
            <dd>
              <Amount pence={totals.netPence} />
            </dd>
            <dt className="text-fg-muted">VAT</dt>
            <dd>
              <Amount pence={totals.vatPence} />
            </dd>
            <dt className={cx('font-semibold text-fg')}>{kind === 'credit_note' ? 'Total credited' : 'Total'}</dt>
            <dd>
              <Amount pence={totals.grossPence} className="font-semibold text-fg" />
            </dd>
          </dl>
        </div>
      </fieldset>

      <Field label="Notes on the invoice" optional hint="Payment details, thanks, anything the client should read." error={errors.notes ?? null}>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} />
      </Field>
      {busy && <p className="sr-only" role="status">Saving…</p>}
      <p className="text-[13px] text-fg-muted">
        {kind === 'credit_note' ? 'Issued, the credit note reduces what the client owes.' : `Issued, the invoice gets the next number and falls due ${dueDate ? formatDate(dueDate) : 'after the practice’s usual days'}; today is ${formatDate(today)}.`}
      </p>
    </WorkFormDialog>
  )
}
