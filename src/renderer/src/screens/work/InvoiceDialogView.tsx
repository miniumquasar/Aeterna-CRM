/**
 * One invoice or credit note, drawn: an issued one shows its lines, what
 * has been received and what is still owed, the credit notes against it
 * and its history, with Record a receipt, Mark paid, Credit note, Cancel,
 * Reopen, Edit details, Print and Save as PDF (and Delete for partners);
 * Mark paid, Cancel and Edit details are drawn here as forms over it. While
 * it opens, or if it can't be opened, a small dialog says so.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useInvoiceDialog(). The editor of a new invoice
 * or a draft, Record a receipt, a receipt opened from the list and a new
 * credit note are dialogs of their own, which InvoiceDialog.tsx draws.
 * Owned by the work domain.
 */
import type { ReactNode } from 'react'
import { Ban, Check, FileDown, FileMinus, FolderOpen, Pencil, Printer, RotateCcw, Trash2, Wallet } from 'lucide-react'
import type { InvoiceDetail } from '@shared/contracts/work'
import { RECEIPT_METHOD_LABELS, vatRateShort } from '@shared/domain/work'
import { Amount, DateInput, Field, GlassButton, GlassModal, GlassTable, LoadProblem, Loading, Reference, TextArea, TextInput, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatAmountText, formatDate, formatDateTime, plural } from '@renderer/lib/format'
import { Pair, StandingBadge, WorkFormDialog } from './kit'
import type { InvoiceDetailsState, InvoiceLoadFailed, InvoiceOpening } from './useInvoiceDialog'

export type InvoiceDialogViewProps =
  | InvoiceOpening
  | InvoiceLoadFailed
  | (InvoiceDetailsState & {
      /** Offer a way to the client's file (not on the client file itself). */
      showClientLink: boolean
    })

type ReadyProps = Extract<InvoiceDialogViewProps, { status: 'ready' }>

export function InvoiceDialogView(props: InvoiceDialogViewProps): JSX.Element {
  if (props.status === 'problem') {
    return (
      <GlassModal open onClose={props.onClose} title="Invoice">
        <LoadProblem size="sm" title="The invoice couldn’t be opened" error={props.error} onRetry={props.retry} retrying={props.retrying} />
      </GlassModal>
    )
  }
  if (props.status === 'opening') {
    return (
      <GlassModal open onClose={props.onClose} title="Invoice">
        <Loading label="Opening the invoice…" />
      </GlassModal>
    )
  }
  return (
    <>
      <DetailsView {...props} />
      {props.sub === 'paid' && <MarkPaidForm {...props} />}
      {props.sub === 'cancel' && <CancelForm {...props} />}
      {props.sub === 'details' && <EditDetailsForm {...props} />}
    </>
  )
}

// ── The details ─────────────────────────────────────────────────────────────

function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }): JSX.Element {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 text-sm leading-6 text-fg">{children}</dd>
    </div>
  )
}

const LINE_COLUMNS: Array<Column<InvoiceDetail['lines'][number]>> = [
  { id: 'description', header: 'Description', cell: (l) => <span className="text-fg">{l.description}</span> },
  { id: 'net', header: 'Net', width: '7rem', align: 'end', cell: (l) => <Amount pence={l.netPence} /> },
  { id: 'rate', header: 'VAT', width: '5.5rem', align: 'end', cell: (l) => <span className="tabular text-fg-muted">{vatRateShort(l.vatRate)}</span> },
  { id: 'vat', header: 'VAT amount', width: '7rem', align: 'end', hideBelow: 'md', cell: (l) => <Amount pence={l.vatPence} /> },
  { id: 'total', header: 'Total', width: '7.5rem', align: 'end', cell: (l) => <Amount pence={l.grossPence} className="font-medium text-fg" /> }
]

function DetailsView(s: ReadyProps): JSX.Element {
  const d = s.invoice
  const credited = d.creditedPence
  return (
    <GlassModal
      open
      onClose={s.onClose}
      title={`${s.kindLabel} ${d.number}`}
      description={`${d.client.name} (${d.client.code})${d.creditsInvoice?.number ? ` · against ${d.creditsInvoice.number}` : ''}`}
      size="lg"
      footer={
        <>
          <GlassButton variant="ghost" icon={Printer} className="mr-1" loading={s.printing} onClick={s.print}>
            Print
          </GlassButton>
          <GlassButton variant="ghost" icon={FileDown} loading={s.savingPdf} onClick={s.savePdf}>
            Save as PDF
          </GlassButton>
          {s.canDelete && (
            <WriteButton variant="ghost" icon={Trash2} className="text-danger" loading={s.deleting} onClick={s.remove}>
              Delete
            </WriteButton>
          )}
          <span className="flex-1" />
          {s.showClientLink && (
            <GlassButton variant="ghost" icon={FolderOpen} onClick={s.openClientFile}>
              Client file
            </GlassButton>
          )}
          {d.can.editDetails && (
            <WriteButton icon={Pencil} onClick={() => s.show('details')}>
              Edit details
            </WriteButton>
          )}
          {d.can.reopen && (
            <WriteButton icon={RotateCcw} loading={s.reopening} onClick={s.reopen}>
              Reopen
            </WriteButton>
          )}
          {d.can.cancel && (
            <WriteButton icon={Ban} onClick={() => s.show('cancel')}>
              Cancel…
            </WriteButton>
          )}
          {d.can.creditNote && (
            <WriteButton icon={FileMinus} onClick={() => s.show('credit')}>
              Credit note…
            </WriteButton>
          )}
          {d.can.markPaid && (
            <WriteButton icon={Check} onClick={() => s.show('paid')} data-testid="invoice-mark-paid">
              Mark paid…
            </WriteButton>
          )}
          {d.can.markPaid && (
            <WriteButton variant="primary" icon={Wallet} onClick={() => s.show('receipt')} data-testid="invoice-receipt">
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
        <GlassTable caption="Lines" columns={LINE_COLUMNS} rows={d.lines} rowKey={(l) => l.id} initialSort={null} dense />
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
                  <Amount pence={-s.receivedPence} />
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
            <ul className="hairline divide-y rounded-xl bg-fg/[0.03] px-3">
              {d.receipts.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => s.editReceipt(r)} className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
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
            <ul className="hairline divide-y rounded-xl bg-fg/[0.03] px-3">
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
  )
}

// ── The forms over it ───────────────────────────────────────────────────────

function MarkPaidForm({ invoice: d, today, markPaid: f, closeSub }: ReadyProps): JSX.Element {
  return (
    <WorkFormDialog
      open
      onClose={closeSub}
      title={`Mark ${d.number} paid`}
      description={`${d.client.name} · ${formatAmountText(d.owedPence)} still owed`}
      size="sm"
      saveLabel="Mark paid"
      saving={f.saving}
      problem={f.problem}
      what="mark invoices paid"
      onSave={f.save}
    >
      <Field label="Paid on" required hint="It counts as settled from then on, whatever the receipts say. Recording a receipt instead keeps the money in the figures." error={f.error}>
        <DateInput value={f.paidOn} onChange={f.setPaidOn} max={today} data-autofocus />
      </Field>
    </WorkFormDialog>
  )
}

function CancelForm({ invoice: d, kindLabel, cancel: f, closeSub }: ReadyProps): JSX.Element {
  return (
    <WorkFormDialog
      open
      onClose={closeSub}
      title={`Cancel ${d.number}`}
      description={`${d.client.name} · ${formatAmountText(d.grossPence)}`}
      size="sm"
      saveLabel={`Cancel the ${kindLabel.toLowerCase()}`}
      saving={f.saving}
      problem={f.problem}
      what="cancel invoices"
      onSave={f.save}
    >
      <Field label="Why it is cancelled" required hint="It keeps its number and drops out of what is owed. Work in progress billed on it is unbilled again." error={f.error}>
        <TextArea value={f.reason} onChange={(e) => f.setReason(e.target.value)} rows={3} maxLength={500} data-autofocus />
      </Field>
    </WorkFormDialog>
  )
}

function EditDetailsForm({ invoice: d, details: f, closeSub }: ReadyProps): JSX.Element {
  return (
    <WorkFormDialog
      open
      onClose={closeSub}
      title={`Edit ${d.number}`}
      description="The lines and the date of an issued invoice are fixed; the due date, reference and notes can change."
      saveLabel="Save"
      saving={f.saving}
      problem={f.problem}
      what="change invoices"
      onSave={f.save}
    >
      <Pair>
        {d.kind === 'invoice' && (
          <Field label="Due" error={f.errors.dueDate ?? null}>
            <DateInput value={f.dueDate} onChange={f.setDueDate} min={d.invoiceDate ?? undefined} data-autofocus />
          </Field>
        )}
        <Field label="Client’s reference" optional error={f.errors.reference ?? null}>
          <TextInput value={f.reference} onChange={(e) => f.setReference(e.target.value)} maxLength={100} autoComplete="off" />
        </Field>
      </Pair>
      <Field label="Notes on the invoice" optional error={f.errors.notes ?? null}>
        <TextArea value={f.notes} onChange={(e) => f.setNotes(e.target.value)} rows={3} maxLength={2000} />
      </Field>
    </WorkFormDialog>
  )
}
