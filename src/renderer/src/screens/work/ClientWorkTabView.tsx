/**
 * The client file's Work tab, drawn: the balance (owed, overdue, held on
 * account and the unbilled work), the open tasks with All tasks and New
 * task, the unbilled work in progress with Bill unbilled, Record work and All
 * work in progress for this client, the invoices and credit notes with New
 * invoice and a Receipt on each one still owed, the receipts with Record a
 * receipt, and the dialog open over them. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useClientWorkTab(). Owned by the work domain.
 */
import { BadgePoundSterling, Check, Hourglass, ListChecks, ListPlus, Plus, Receipt, Wallet } from 'lucide-react'
import type { ClientWork, InvoiceRow, ReceiptRow, TaskRow, WipEntry } from '@shared/contracts/work'
import { RECEIPT_METHOD_LABELS, formatMinutes } from '@shared/domain/work'
import { Amount, GlassButton, GlassCard, GlassTable, StatTile, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatAmountText, formatDate, plural } from '@renderer/lib/format'
import { PersonChip, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { InvoiceDialog } from './InvoiceDialog'
import { ReceiptDialog } from './ReceiptDialog'
import { TaskDialog } from './TaskDialog'
import { TaskTable } from './TaskTable'
import { WipDialog } from './WipDialog'
import { StandingBadge, Sub } from './kit'
import type { ClientWorkDialog, ClientWorkTabReady } from './useClientWorkTab'

const WIP_COLUMNS: Array<Column<WipEntry>> = [
  { id: 'date', header: 'Date', width: '7rem', cell: (e) => <span className="tabular text-fg">{formatDate(e.entryDate)}</span> },
  {
    id: 'work',
    header: 'Work',
    cell: (e) => (
      <span className="block min-w-0">
        <span className="block truncate text-fg">{e.description}</span>
        <Sub>{[e.serviceLabel, e.kind === 'time' ? `${formatMinutes(e.minutes)} at ${formatAmountText(e.ratePence)} an hour` : 'Fixed fee', e.person?.name].filter(Boolean).join(' · ')}</Sub>
      </span>
    )
  },
  { id: 'value', header: 'Value', width: '7rem', align: 'end', cell: (e) => <Amount pence={e.valuePence} /> }
]

/** The invoices' columns; an invoice still owed that may be marked paid gets a Receipt. */
function invoiceColumns(onReceipt: (invoiceId: number) => void): Array<Column<InvoiceRow>> {
  return [
    { id: 'number', header: 'Number', width: '8.5rem', cell: (r) => <span className="ref-figures font-medium text-fg">{r.number ?? 'Draft'}</span> },
    { id: 'date', header: 'Date', width: '7rem', hideBelow: 'md', cell: (r) => <span className="tabular text-fg">{r.invoiceDate ? formatDate(r.invoiceDate) : '—'}</span> },
    {
      id: 'what',
      header: 'What',
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate text-fg">{r.kind === 'credit_note' ? `Credit note${r.creditsInvoice?.number ? ` against ${r.creditsInvoice.number}` : ''}` : r.reference ? `Ref ${r.reference}` : 'Invoice'}</span>
          {r.kind === 'invoice' && r.dueDate && r.status === 'open' && <Sub>{r.daysOverdue !== null && r.daysOverdue > 0 ? `${plural(r.daysOverdue, 'day')} overdue` : `Due ${formatDate(r.dueDate)}`}</Sub>}
        </span>
      )
    },
    { id: 'total', header: 'Total', width: '7.5rem', align: 'end', cell: (r) => <Amount pence={r.kind === 'credit_note' ? -r.grossPence : r.grossPence} /> },
    { id: 'owed', header: 'Owed', width: '7.5rem', align: 'end', hideBelow: 'md', cell: (r) => (r.kind === 'invoice' && r.status === 'open' ? <Amount pence={r.owedPence} className={r.owedPence > 0 ? 'font-medium text-fg' : 'text-fg-muted'} /> : <span className="text-fg-subtle">—</span>) },
    { id: 'status', header: 'Status', width: '8rem', cell: (r) => <StandingBadge standing={r.standing} /> },
    {
      id: 'action',
      header: '',
      width: '7rem',
      align: 'end',
      cell: (r) =>
        r.can.markPaid && r.owedPence > 0 ? (
          <WriteButton
            size="sm"
            icon={Wallet}
            data-print="hide"
            aria-label={`Record a receipt for ${r.number}`}
            onClick={(e) => {
              e.stopPropagation()
              onReceipt(r.id)
            }}
          >
            Receipt
          </WriteButton>
        ) : null
    }
  ]
}

const RECEIPT_COLUMNS: Array<Column<ReceiptRow>> = [
  { id: 'date', header: 'Received', width: '7.5rem', cell: (r) => <span className="tabular text-fg">{formatDate(r.receivedOn)}</span> },
  { id: 'for', header: 'For', cell: (r) => (r.invoice ? <span className="ref-figures text-fg">{r.invoice.number ?? 'Draft'}</span> : <span className="text-fg-muted">On account</span>) },
  { id: 'how', header: 'How', width: '9rem', hideBelow: 'md', cell: (r) => <span className="text-fg-muted">{[r.method ? RECEIPT_METHOD_LABELS[r.method] : null, r.reference].filter(Boolean).join(' · ') || '—'}</span> },
  { id: 'by', header: 'By', width: '10rem', hideBelow: 'lg', cell: (r) => <PersonChip person={r.recordedBy} fallback="—" /> },
  { id: 'amount', header: 'Amount', width: '7.5rem', align: 'end', cell: (r) => <Amount pence={r.amountPence} className={r.amountPence < 0 ? 'text-danger' : 'text-fg'} /> }
]

export function ClientWorkTabView(t: ClientWorkTabReady): JSX.Element {
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <Balance work={t.work} />
      <div className="grid grid-cols-1 gap-[var(--gap-section)] xl:grid-cols-2">
        <TasksCard work={t.work} onOpen={t.openTask} onAll={t.allTasks} />
        <WipCard work={t.work} onOpen={t.openWip} onBill={() => void t.billUnbilled()} billing={t.billing} onAll={t.allWip} />
      </div>
      <InvoicesCard work={t.work} onOpen={t.openInvoice} onReceipt={t.receiptFor} />
      <ReceiptsCard work={t.work} onOpen={t.openReceipt} />
      <DialogView dialog={t.dialog} clientId={t.clientId} onClose={t.closeDialog} onOpenInvoice={t.openInvoice} />
    </div>
  )
}

function DialogView({ dialog, clientId, onClose, onOpenInvoice }: { dialog: ClientWorkDialog | null; clientId: number; onClose: () => void; onOpenInvoice: (id: number) => void }): JSX.Element | null {
  if (dialog?.kind === 'task') return <TaskDialog task={dialog.task} prefill={{ clientId }} onClose={onClose} />
  if (dialog?.kind === 'wip') return <WipDialog entry={dialog.entry} prefill={{ clientId }} onClose={onClose} onOpenInvoice={onOpenInvoice} />
  if (dialog?.kind === 'invoice') return <InvoiceDialog invoiceId={dialog.id} prefill={{ clientId }} onClose={onClose} />
  if (dialog?.kind === 'receipt') return <ReceiptDialog receipt={dialog.receipt} prefill={{ clientId, invoiceId: dialog.invoiceId ?? null }} onClose={onClose} />
  return null
}

function Balance({ work: d }: { work: ClientWork }): JSX.Element {
  const b = d.balance
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <StatTile label="Owed" value={<Amount pence={b.owedPence} />} icon={BadgePoundSterling} tone={b.owedPence > 0 ? 'accent' : 'neutral'} hint={b.openInvoices ? plural(b.openInvoices, 'open invoice') : 'Every invoice is settled'} />
      <StatTile label="Overdue" value={<Amount pence={b.overduePence} />} icon={Receipt} tone={b.overduePence > 0 ? 'danger' : 'success'} hint={b.overdueInvoices ? plural(b.overdueInvoices, 'invoice past its due date', 'invoices past their due date') : 'Nothing past its due date'} />
      <StatTile label="Held on account" value={<Amount pence={b.creditPence} />} icon={Wallet} tone={b.creditPence > 0 ? 'info' : 'neutral'} hint={`${formatAmountText(b.receivedPence)} received in all`} />
      <StatTile label="Unbilled work" value={<Amount pence={d.wip.unbilledPence} />} icon={Hourglass} tone={d.wip.unbilledPence > 0 ? 'warning' : 'neutral'} hint={d.wip.unbilledMinutes ? `${formatMinutes(d.wip.unbilledMinutes)} of time` : plural(d.wip.unbilled.length, 'entry', 'entries')} />
    </div>
  )
}

function TasksCard({ work: d, onOpen, onAll }: { work: ClientWork; onOpen: (task: TaskRow | null) => void; onAll: () => void }): JSX.Element {
  return (
    <GlassCard
      title="Tasks"
      subtitle={d.tasks.open.length ? `${plural(d.tasks.open.length, 'open task')}${d.tasks.done ? ` · ${d.tasks.done} done` : ''}` : d.tasks.done ? `${d.tasks.done} done` : undefined}
      padding="sm"
      actions={
        <>
          <GlassButton size="sm" variant="ghost" icon={ListChecks} onClick={onAll}>
            All tasks
          </GlassButton>
          <WriteButton size="sm" icon={ListPlus} onClick={() => onOpen(null)} data-testid="client-task-new">
            New task
          </WriteButton>
        </>
      }
    >
      {d.tasks.open.length === 0 ? (
        <div className="px-2 py-2">
          <QuietEmpty icon={Check} title="Nothing to do" body="Tasks for this client show here, soonest first, with the person doing them." />
        </div>
      ) : (
        <TaskTable caption="Open tasks" rows={d.tasks.open} today={d.today} showClient={false} onOpen={onOpen} dense />
      )}
    </GlassCard>
  )
}

interface WipCardProps {
  work: ClientWork
  onOpen: (entry: WipEntry | null) => void
  onBill: () => void
  billing: boolean
  onAll: () => void
}

function WipCard({ work: d, onOpen, onBill, billing, onAll }: WipCardProps): JSX.Element {
  const entries = d.wip.unbilled
  return (
    <GlassCard
      title="Work in progress"
      subtitle={entries.length ? `${formatAmountText(d.wip.unbilledPence)} unbilled${d.wip.billedPence ? ` · ${formatAmountText(d.wip.billedPence)} billed` : ''}` : d.wip.billedPence ? `${formatAmountText(d.wip.billedPence)} billed` : undefined}
      padding="sm"
      actions={
        <>
          {entries.length > 0 && (
            <WriteButton size="sm" variant="primary" icon={Receipt} loading={billing} onClick={onBill} data-testid="client-bill">
              Bill unbilled
            </WriteButton>
          )}
          <WriteButton size="sm" icon={Plus} onClick={() => onOpen(null)} data-testid="client-wip-new">
            Record work
          </WriteButton>
        </>
      }
      footer={
        entries.length > 0 ? (
          <GlassButton size="sm" variant="ghost" onClick={onAll}>
            All work in progress for this client
          </GlassButton>
        ) : undefined
      }
    >
      {entries.length === 0 ? (
        <div className="px-2 py-2">
          <QuietEmpty icon={Hourglass} title="Nothing unbilled" body="Record time at an hourly rate, or a fixed fee, and bill it onto a draft invoice from here." />
        </div>
      ) : (
        <GlassTable caption="Unbilled work in progress" columns={WIP_COLUMNS} rows={entries} rowKey={(e) => e.id} onRowClick={onOpen} rowLabel={(e) => `Open the entry “${e.description}”, ${formatAmountText(e.valuePence)}`} initialSort={null} dense />
      )}
    </GlassCard>
  )
}

function InvoicesCard({ work: d, onOpen, onReceipt }: { work: ClientWork; onOpen: (id: number | null) => void; onReceipt: (invoiceId: number) => void }): JSX.Element {
  return (
    <GlassCard
      title="Invoices"
      subtitle={d.invoices.length ? plural(d.invoices.length, 'invoice or credit note', 'invoices and credit notes') : undefined}
      padding="sm"
      actions={
        <WriteButton size="sm" icon={Plus} onClick={() => onOpen(null)} data-testid="client-invoice-new">
          New invoice
        </WriteButton>
      }
    >
      {d.invoices.length === 0 ? (
        <div className="px-2 py-2">
          <QuietEmpty icon={Receipt} title="No invoices yet" body="Raise one from the unbilled work above, or start one with its lines. It stays a draft until you issue it." />
        </div>
      ) : (
        <GlassTable caption="Invoices" columns={invoiceColumns(onReceipt)} rows={d.invoices} rowKey={(r) => r.id} onRowClick={(r) => onOpen(r.id)} rowLabel={(r) => `Open ${r.number ?? 'the draft'}`} initialSort={null} dense />
      )}
    </GlassCard>
  )
}

function ReceiptsCard({ work: d, onOpen }: { work: ClientWork; onOpen: (receipt: ReceiptRow | null) => void }): JSX.Element {
  return (
    <GlassCard
      title="Receipts"
      subtitle={d.receipts.length ? `${formatAmountText(d.balance.receivedPence)} received in all` : undefined}
      padding="sm"
      actions={
        <WriteButton size="sm" icon={Wallet} onClick={() => onOpen(null)} data-testid="client-receipt-new">
          Record a receipt
        </WriteButton>
      }
    >
      {d.receipts.length === 0 ? (
        <div className="px-2 py-2">
          <QuietEmpty icon={Wallet} title="Nothing received yet" body="Money received shows here, newest first: for a particular invoice, or on account." />
        </div>
      ) : (
        <GlassTable caption="Receipts" columns={RECEIPT_COLUMNS} rows={d.receipts} rowKey={(r) => r.id} onRowClick={onOpen} rowLabel={(r) => `Open the receipt of ${formatAmountText(r.amountPence)} on ${formatDate(r.receivedOn)}`} initialSort={null} dense />
      )}
    </GlassCard>
  )
}
