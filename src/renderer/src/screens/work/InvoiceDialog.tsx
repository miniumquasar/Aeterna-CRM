/**
 * One invoice or credit note: a draft opens its editor; an issued one shows
 * its lines, what has been received and what is still owed, the credit
 * notes against it and its history, with Record a receipt, Mark paid,
 * Credit note, Cancel, Reopen, Edit details, Print and Save as PDF (and
 * Delete for partners). Owned by the work domain.
 */
import { useState, type ReactNode } from 'react'
import { Ban, Check, FileDown, FileMinus, FolderOpen, Pencil, Printer, RotateCcw, Trash2, Wallet } from 'lucide-react'
import { INVOICE_KIND_LABELS, RECEIPT_METHOD_LABELS, vatRateShort, type InvoiceDetail, type ReceiptRow } from '@shared/contracts/work'
import { roleAtLeast } from '@shared/domain/roles'
import { Amount, DateInput, Field, GlassButton, GlassModal, GlassTable, LoadProblem, Loading, Reference, TextArea, TextInput, toast, useConfirm, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDate, formatDateTime, formatMoney, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { InvoiceEditor, type InvoicePrefill } from './InvoiceEditor'
import { ReceiptDialog } from './ReceiptDialog'
import { Pair, StandingBadge, WORK_QUERIES, WorkFormDialog, useToday } from './kit'

export interface InvoiceDialogProps {
  /** The invoice to show, or null for a new one. */
  invoiceId: number | null
  prefill?: InvoicePrefill
  onClose: () => void
  /** Offer a way to the client's file (not on the client file itself). */
  showClientLink?: boolean
}

export function InvoiceDialog({ invoiceId, prefill, onClose, showClientLink = false }: InvoiceDialogProps): JSX.Element {
  const [id, setId] = useState<number | null>(invoiceId)
  if (id === null) return <InvoiceEditor invoice={null} prefill={prefill} onClose={onClose} onSaved={setId} />
  return <LoadedInvoice id={id} onClose={onClose} showClientLink={showClientLink} />
}

function LoadedInvoice({ id, onClose, showClientLink }: { id: number; onClose: () => void; showClientLink: boolean }): JSX.Element {
  const q = useApiQuery('invoices.get', { id })
  if (q.isError) {
    return (
      <GlassModal open onClose={onClose} title="Invoice">
        <LoadProblem size="sm" title="The invoice couldn’t be opened" error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
      </GlassModal>
    )
  }
  if (!q.data) {
    return (
      <GlassModal open onClose={onClose} title="Invoice">
        <Loading label="Opening the invoice…" />
      </GlassModal>
    )
  }
  const d = q.data
  if (d.status === 'draft') return <InvoiceEditor invoice={d} onClose={onClose} onSaved={() => undefined} />
  return <Details invoice={d} onClose={onClose} showClientLink={showClientLink} />
}

function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }): JSX.Element {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 text-sm leading-6 text-fg">{children}</dd>
    </div>
  )
}

type Sub = 'receipt' | 'credit' | 'paid' | 'cancel' | 'details' | null

function Details({ invoice: d, onClose, showClientLink }: { invoice: InvoiceDetail; onClose: () => void; showClientLink: boolean }): JSX.Element {
  const actor = useActor()
  const today = useToday()
  const confirm = useConfirm()
  const [sub, setSub] = useState<Sub>(null)
  const [editReceipt, setEditReceipt] = useState<ReceiptRow | null>(null)
  const reopen = useApiMutation('invoices.reopen', { invalidates: WORK_QUERIES })
  const remove = useApiMutation('invoices.delete', { invalidates: WORK_QUERIES })
  const print = useApiMutation('invoices.print')
  const pdf = useApiMutation('invoices.savePdf')
  const kind = INVOICE_KIND_LABELS[d.kind]
  const received = d.kind === 'invoice' ? d.grossPence - d.owedPence : 0
  const credited = d.creditNotes.filter((c) => c.status !== 'cancelled' && c.status !== 'draft').reduce((s, c) => s + c.grossPence, 0)

  const lineColumns: Array<Column<InvoiceDetail['lines'][number]>> = [
    { id: 'description', header: 'Description', cell: (l) => <span className="text-fg">{l.description}</span> },
    { id: 'net', header: 'Net', width: '7rem', align: 'end', cell: (l) => <Amount pence={l.netPence} /> },
    { id: 'rate', header: 'VAT', width: '5.5rem', align: 'end', cell: (l) => <span className="tabular text-fg-muted">{vatRateShort(l.vatRate)}</span> },
    { id: 'vat', header: 'VAT amount', width: '7rem', align: 'end', hideBelow: 'md', cell: (l) => <Amount pence={l.vatPence} /> },
    { id: 'total', header: 'Total', width: '7.5rem', align: 'end', cell: (l) => <Amount pence={l.grossPence} className="font-medium text-fg" /> }
  ]

  const doReopen = async (): Promise<void> => {
    const ok = await confirm({ title: `Reopen ${d.number}?`, body: d.status === 'paid' ? 'It goes back to open and counts as owed again.' : 'It goes back to open and counts as owed again. Work in progress that was on it stays unbilled.', confirmLabel: 'Reopen' })
    if (!ok) return
    reopen.mutate({ id: d.id }, { onSuccess: (r) => toast.success(`${d.number} reopened`, { description: r.note ?? undefined }), onError: (e) => toast.error('It couldn’t be reopened', { description: e.message }) })
  }
  const doDelete = async (): Promise<void> => {
    const ok = await confirm({ title: `Delete ${d.number}?`, body: `Its number is never given again, so the sequence will have a gap. Invoices are records the practice must keep; cancelling it instead keeps the record. This can’t be undone.`, confirmLabel: `Delete ${kind.toLowerCase()}`, tone: 'danger' })
    if (!ok) return
    remove.mutate(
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
  const doPrint = (): void => print.mutate({ id: d.id }, { onSuccess: (r) => (r.printed ? toast.success(`${d.number} sent to the printer`) : toast.info('Printing cancelled')), onError: (e) => toast.error('It couldn’t be printed', { description: e.message }) })
  const doPdf = (): void => pdf.mutate({ id: d.id }, { onSuccess: (r) => (r.saved ? toast.success(`${d.number} saved as a PDF`, { description: r.path ?? undefined, durationMs: 9000 }) : toast.info('Nothing saved')), onError: (e) => toast.error('The PDF couldn’t be saved', { description: e.message }) })

  return (
    <>
      <GlassModal
        open
        onClose={onClose}
        title={`${kind} ${d.number}`}
        description={`${d.client.name} (${d.client.code})${d.creditsInvoice?.number ? ` · against ${d.creditsInvoice.number}` : ''}`}
        size="lg"
        footer={
          <>
            <GlassButton variant="ghost" icon={Printer} className="mr-1" loading={print.isPending} onClick={doPrint}>
              Print
            </GlassButton>
            <GlassButton variant="ghost" icon={FileDown} loading={pdf.isPending} onClick={doPdf}>
              Save as PDF
            </GlassButton>
            {d.can.delete && roleAtLeast(actor?.role, 'partner') && (
              <WriteButton variant="ghost" icon={Trash2} className="text-danger" loading={remove.isPending} onClick={() => void doDelete()}>
                Delete
              </WriteButton>
            )}
            <span className="flex-1" />
            {showClientLink && (
              <GlassButton
                variant="ghost"
                icon={FolderOpen}
                onClick={() => {
                  onClose()
                  navigate('clientFile', { clientId: d.client.id, tab: 'work' })
                }}
              >
                Client file
              </GlassButton>
            )}
            {d.can.editDetails && (
              <WriteButton icon={Pencil} onClick={() => setSub('details')}>
                Edit details
              </WriteButton>
            )}
            {d.can.reopen && (
              <WriteButton icon={RotateCcw} loading={reopen.isPending} onClick={() => void doReopen()}>
                Reopen
              </WriteButton>
            )}
            {d.can.cancel && (
              <WriteButton icon={Ban} onClick={() => setSub('cancel')}>
                Cancel…
              </WriteButton>
            )}
            {d.can.creditNote && (
              <WriteButton icon={FileMinus} onClick={() => setSub('credit')}>
                Credit note…
              </WriteButton>
            )}
            {d.can.markPaid && (
              <WriteButton icon={Check} onClick={() => setSub('paid')} data-testid="invoice-mark-paid">
                Mark paid…
              </WriteButton>
            )}
            {d.can.markPaid && (
              <WriteButton variant="primary" icon={Wallet} onClick={() => setSub('receipt')} data-testid="invoice-receipt">
                Record a receipt
              </WriteButton>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-3">
            <StandingBadge standing={d.standing} size="md" />
            {d.kind === 'invoice' && d.status === 'open' && d.dueDate && (
              <span className="tabular text-sm text-fg-muted">
                Due {formatDate(d.dueDate, 'weekday')}
                {d.daysOverdue !== null && d.daysOverdue > 0 ? ` · ${plural(d.daysOverdue, 'day')} overdue` : d.daysOverdue === 0 ? ' · today' : ''}
              </span>
            )}
            {d.status === 'paid' && <span className="text-sm text-fg-muted">Paid {formatDate(d.paidOn)}</span>}
            {d.status === 'cancelled' && <span className="text-sm text-fg-muted">Cancelled {formatDateTime(d.cancelledAt)}: {d.cancelledReason}</span>}
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            <Fact label={d.kind === 'credit_note' ? 'Date' : 'Invoice date'}>{formatDate(d.invoiceDate, 'long')}</Fact>
            {d.kind === 'invoice' && <Fact label="Due">{formatDate(d.dueDate, 'long')}</Fact>}
            <Fact label="Reference">{d.reference ? <Reference>{d.reference}</Reference> : <span className="text-fg-subtle">None</span>}</Fact>
            <Fact label="Issued by">{d.issuedBy ? `${d.issuedBy.name}, ${formatDateTime(d.issuedAt)}` : formatDateTime(d.issuedAt)}</Fact>
          </dl>
          <GlassTable caption="Lines" columns={lineColumns} rows={d.lines} rowKey={(l) => l.id} initialSort={null} dense />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="text-sm text-fg-muted">
              {d.wipEntries > 0 && <p>{plural(d.wipEntries, 'work in progress entry', 'work in progress entries')} billed on it.</p>}
              {d.notes && <p className="mt-1 whitespace-pre-line text-fg">{d.notes}</p>}
            </div>
            <dl className="grid grid-cols-[auto_9rem] gap-x-4 gap-y-1 self-start text-right text-sm">
              <dt className="text-fg-muted">Net</dt>
              <dd>
                <Amount pence={d.netPence} />
              </dd>
              <dt className="text-fg-muted">VAT</dt>
              <dd>
                <Amount pence={d.vatPence} />
              </dd>
              <dt className="font-semibold text-fg">{d.kind === 'credit_note' ? 'Total credited' : 'Total'}</dt>
              <dd>
                <Amount pence={d.grossPence} className="font-semibold text-fg" />
              </dd>
              {d.kind === 'invoice' && d.status !== 'cancelled' && (
                <>
                  {credited > 0 && (
                    <>
                      <dt className="text-fg-muted">Credited</dt>
                      <dd>
                        <Amount pence={-credited} />
                      </dd>
                    </>
                  )}
                  <dt className="text-fg-muted">Received</dt>
                  <dd>
                    <Amount pence={-(received - credited)} />
                  </dd>
                  <dt className={d.owedPence > 0 ? 'font-semibold text-danger' : 'font-semibold text-success'}>{d.owedPence > 0 ? 'Still owed' : 'Settled'}</dt>
                  <dd>
                    <Amount pence={d.owedPence} className={d.owedPence > 0 ? 'font-semibold text-danger' : 'font-semibold text-success'} />
                  </dd>
                </>
              )}
            </dl>
          </div>
          {d.receipts.length > 0 && (
            <section aria-labelledby={`inv-receipts-${d.id}`}>
              <h3 id={`inv-receipts-${d.id}`} className="mb-2 text-[13px] font-semibold text-fg">
                Receipts for this invoice
              </h3>
              <ul className="divide-y divide-line/10 rounded-xl bg-fg/[0.03] px-3">
                {d.receipts.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => setEditReceipt(r)} className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
                      <span className="text-fg-muted">
                        {formatDate(r.receivedOn)}
                        {r.method ? ` · ${RECEIPT_METHOD_LABELS[r.method]}` : ''}
                        {r.reference ? ` · ${r.reference}` : ''}
                      </span>
                      <Amount pence={r.amountPence} className="text-fg" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {d.creditNotes.length > 0 && (
            <section aria-labelledby={`inv-credits-${d.id}`}>
              <h3 id={`inv-credits-${d.id}`} className="mb-2 text-[13px] font-semibold text-fg">
                Credit notes against it
              </h3>
              <ul className="divide-y divide-line/10 rounded-xl bg-fg/[0.03] px-3">
                {d.creditNotes.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="flex items-center gap-2 text-fg-muted">
                      <Reference>{c.number ?? 'Draft'}</Reference>
                      <StandingBadge standing={c.standing} />
                      {c.invoiceDate ? formatDate(c.invoiceDate) : ''}
                    </span>
                    <Amount pence={-c.grossPence} className="text-fg" />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </GlassModal>
      {sub === 'receipt' && <ReceiptDialog receipt={null} prefill={{ clientId: d.client.id, invoiceId: d.id }} onClose={() => setSub(null)} />}
      {editReceipt && <ReceiptDialog receipt={editReceipt} onClose={() => setEditReceipt(null)} />}
      {sub === 'credit' && <InvoiceDialog invoiceId={null} prefill={{ clientId: d.client.id, kind: 'credit_note', creditsInvoiceId: d.id }} onClose={() => setSub(null)} />}
      {sub === 'paid' && <MarkPaidForm invoice={d} today={today} onClose={() => setSub(null)} />}
      {sub === 'cancel' && <CancelForm invoice={d} onClose={() => setSub(null)} />}
      {sub === 'details' && <DetailsForm invoice={d} onClose={() => setSub(null)} />}
    </>
  )
}

function MarkPaidForm({ invoice: d, today, onClose }: { invoice: InvoiceDetail; today: string; onClose: () => void }): JSX.Element {
  const [paidOn, setPaidOn] = useState<string | null>(today)
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const save = useApiMutation('invoices.markPaid', { invalidates: WORK_QUERIES })
  return (
    <WorkFormDialog
      open
      onClose={onClose}
      title={`Mark ${d.number} paid`}
      description={`${d.client.name} · ${formatMoney(d.owedPence)} still owed`}
      size="sm"
      saveLabel="Mark paid"
      saving={save.isPending}
      problem={problem}
      what="mark invoices paid"
      onSave={() => {
        if (!paidOn) {
          setError('Enter the date it was paid.')
          return
        }
        save.mutate(
          { id: d.id, paidOn },
          {
            onSuccess: () => {
              toast.success(`${d.number} marked paid`)
              onClose()
            },
            onError: (err) => {
              const f = refusedField(err)
              if (f.field === 'paidOn') setError(f.message)
              else setProblem(f.message)
            }
          }
        )
      }}
    >
      <Field label="Paid on" required hint="It counts as settled from then on, whatever the receipts say. Recording a receipt instead keeps the money in the figures." error={error}>
        <DateInput
          value={paidOn}
          onChange={(v) => {
            setPaidOn(v)
            setError(null)
          }}
          max={today}
          autoFocus
        />
      </Field>
    </WorkFormDialog>
  )
}

function CancelForm({ invoice: d, onClose }: { invoice: InvoiceDetail; onClose: () => void }): JSX.Element {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const save = useApiMutation('invoices.cancel', { invalidates: WORK_QUERIES })
  return (
    <WorkFormDialog
      open
      onClose={onClose}
      title={`Cancel ${d.number}`}
      description={`${d.client.name} · ${formatMoney(d.grossPence)}`}
      size="sm"
      saveLabel={`Cancel the ${INVOICE_KIND_LABELS[d.kind].toLowerCase()}`}
      saving={save.isPending}
      problem={problem}
      what="cancel invoices"
      onSave={() => {
        if (!reason.trim()) {
          setError('Say why it is cancelled, so the rest of the practice knows.')
          return
        }
        save.mutate(
          { id: d.id, reason: reason.trim() },
          {
            onSuccess: (r) => {
              toast.success(`${d.number} cancelled`, { description: r.note ?? undefined })
              onClose()
            },
            onError: (err) => {
              const f = refusedField(err)
              if (f.field === 'reason') setError(f.message)
              else setProblem(f.message)
            }
          }
        )
      }}
    >
      <Field label="Why it is cancelled" required hint="It keeps its number and drops out of what is owed. Work in progress billed on it is unbilled again." error={error}>
        <TextArea
          value={reason}
          onChange={(e) => {
            setReason(e.target.value)
            setError(null)
          }}
          rows={3}
          maxLength={500}
          autoFocus
        />
      </Field>
    </WorkFormDialog>
  )
}

function DetailsForm({ invoice: d, onClose }: { invoice: InvoiceDetail; onClose: () => void }): JSX.Element {
  const [dueDate, setDueDate] = useState<string | null>(d.dueDate)
  const [reference, setReference] = useState(d.reference ?? '')
  const [notes, setNotes] = useState(d.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const save = useApiMutation('invoices.save', { invalidates: WORK_QUERIES })
  return (
    <WorkFormDialog
      open
      onClose={onClose}
      title={`Edit ${d.number}`}
      description="The lines and the date of an issued invoice are fixed; the due date, reference and notes can change."
      saveLabel="Save"
      saving={save.isPending}
      problem={problem}
      what="change invoices"
      onSave={() =>
        save.mutate(
          { id: d.id, values: { dueDate, reference: reference.trim() || null, notes: notes.trim() || null } },
          {
            onSuccess: () => {
              toast.success(`${d.number} saved`)
              onClose()
            },
            onError: (err) => {
              const f = refusedField(err)
              if (f.field && ['dueDate', 'reference', 'notes'].includes(f.field)) setErrors({ [f.field]: f.message })
              else setProblem(f.message)
            }
          }
        )
      }
    >
      <Pair>
        {d.kind === 'invoice' && (
          <Field label="Due" error={errors.dueDate ?? null}>
            <DateInput value={dueDate} onChange={setDueDate} min={d.invoiceDate ?? undefined} autoFocus />
          </Field>
        )}
        <Field label="Client’s reference" optional error={errors.reference ?? null}>
          <TextInput value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} autoComplete="off" />
        </Field>
      </Pair>
      <Field label="Notes on the invoice" optional error={errors.notes ?? null}>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={2000} />
      </Field>
    </WorkFormDialog>
  )
}
