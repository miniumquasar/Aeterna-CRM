/**
 * The client file's Work tab: the balance (owed, overdue, held), open
 * tasks, unbilled work in progress with Bill, the invoices and recent
 * receipts, each with a way to add one. Owned by the work domain.
 */
import { useState } from 'react'
import { BadgePoundSterling, Check, Hourglass, ListChecks, ListPlus, Plus, Receipt, Wallet } from 'lucide-react'
import type { ClientWork, InvoiceRow, ReceiptRow, TaskRow, WipEntry } from '@shared/contracts/work'
import { formatMinutes } from '@shared/domain/work'
import { Amount, GlassButton, GlassCard, GlassTable, Loading, StatTile, toast, useConfirm, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatAmountText, formatDate, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem, PersonChip, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { InvoiceDialog } from './InvoiceDialog'
import { ReceiptDialog } from './ReceiptDialog'
import { TaskDialog } from './TaskDialog'
import { TaskTable } from './TaskTable'
import { WipDialog } from './WipDialog'
import { StandingBadge, Sub, WORK_QUERIES } from './kit'

type Open = { kind: 'task'; task: TaskRow | null } | { kind: 'wip'; entry: WipEntry | null } | { kind: 'invoice'; id: number | null } | { kind: 'receipt'; receipt: ReceiptRow | null; invoiceId?: number | null }

export default function ClientWorkTab({ clientId }: ClientFileTabProps): JSX.Element {
  const q = useApiQuery('work.forClient', { clientId })
  const [open, setOpen] = useState<Open | null>(null)
  if (q.isError) return <ClientProblem error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} what="The work" />
  if (!q.data) return <Loading label="Loading the work…" />
  const d = q.data
  const close = (): void => setOpen(null)
  const dialog =
    open?.kind === 'task' ? (
      <TaskDialog task={open.task} prefill={{ clientId }} onClose={close} />
    ) : open?.kind === 'wip' ? (
      <WipDialog entry={open.entry} prefill={{ clientId }} onClose={close} onOpenInvoice={(id) => setOpen({ kind: 'invoice', id })} />
    ) : open?.kind === 'invoice' ? (
      <InvoiceDialog invoiceId={open.id} prefill={{ clientId }} onClose={close} />
    ) : open?.kind === 'receipt' ? (
      <ReceiptDialog receipt={open.receipt} prefill={{ clientId, invoiceId: open.invoiceId ?? null }} onClose={close} />
    ) : null
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <Balance work={d} />
      <div className="grid grid-cols-1 gap-[var(--gap-section)] xl:grid-cols-2">
        <TasksCard work={d} clientId={clientId} onOpen={(task) => setOpen({ kind: 'task', task })} />
        <WipCard work={d} clientId={clientId} onOpen={(entry) => setOpen({ kind: 'wip', entry })} onInvoice={(id) => setOpen({ kind: 'invoice', id })} />
      </div>
      <InvoicesCard work={d} onOpen={(id) => setOpen({ kind: 'invoice', id })} onReceipt={(invoiceId) => setOpen({ kind: 'receipt', receipt: null, invoiceId })} />
      <ReceiptsCard work={d} onOpen={(receipt) => setOpen({ kind: 'receipt', receipt })} />
      {dialog}
    </div>
  )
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

function TasksCard({ work: d, clientId, onOpen }: { work: ClientWork; clientId: number; onOpen: (task: TaskRow | null) => void }): JSX.Element {
  return (
    <GlassCard
      title="Tasks"
      subtitle={d.tasks.open.length ? `${plural(d.tasks.open.length, 'open task')}${d.tasks.done ? ` · ${d.tasks.done} done` : ''}` : d.tasks.done ? `${d.tasks.done} done` : undefined}
      padding="sm"
      actions={
        <>
          <GlassButton size="sm" variant="ghost" icon={ListChecks} onClick={() => navigate('tasks', { clientId })}>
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

function WipCard({ work: d, clientId, onOpen, onInvoice }: { work: ClientWork; clientId: number; onOpen: (entry: WipEntry | null) => void; onInvoice: (id: number) => void }): JSX.Element {
  const confirm = useConfirm()
  const bill = useApiMutation('wip.bill', { invalidates: WORK_QUERIES })
  const entries = d.wip.unbilled
  const billAll = async (): Promise<void> => {
    const ok = await confirm({ title: `Bill ${plural(entries.length, 'entry', 'entries')} for ${d.client.name}?`, body: `A draft invoice for ${formatAmountText(d.wip.unbilledPence)} is made, with a line for each entry. You can change the lines before issuing it.`, confirmLabel: 'Make the draft invoice' })
    if (!ok) return
    bill.mutate(
      { clientId, entryIds: entries.map((e) => e.id) },
      {
        onSuccess: (r) => {
          toast.success('Draft invoice made', { description: r.note ?? undefined })
          onInvoice(r.invoice.id)
        },
        onError: (e) => toast.error('The draft invoice couldn’t be made', { description: e.message })
      }
    )
  }
  const columns: Array<Column<WipEntry>> = [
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
  return (
    <GlassCard
      title="Work in progress"
      subtitle={entries.length ? `${formatAmountText(d.wip.unbilledPence)} unbilled${d.wip.billedPence ? ` · ${formatAmountText(d.wip.billedPence)} billed` : ''}` : d.wip.billedPence ? `${formatAmountText(d.wip.billedPence)} billed` : undefined}
      padding="sm"
      actions={
        <>
          {entries.length > 0 && (
            <WriteButton size="sm" variant="primary" icon={Receipt} loading={bill.isPending} onClick={() => void billAll()} data-testid="client-bill">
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
          <GlassButton size="sm" variant="ghost" onClick={() => navigate('wip', { clientId })}>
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
        <GlassTable caption="Unbilled work in progress" columns={columns} rows={entries} rowKey={(e) => e.id} onRowClick={onOpen} rowLabel={(e) => `Open the entry “${e.description}”, ${formatAmountText(e.valuePence)}`} initialSort={null} dense />
      )}
    </GlassCard>
  )
}

function InvoicesCard({ work: d, onOpen, onReceipt }: { work: ClientWork; onOpen: (id: number | null) => void; onReceipt: (invoiceId: number) => void }): JSX.Element {
  const columns: Array<Column<InvoiceRow>> = [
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
        <GlassTable caption="Invoices" columns={columns} rows={d.invoices} rowKey={(r) => r.id} onRowClick={(r) => onOpen(r.id)} rowLabel={(r) => `Open ${r.number ?? 'the draft'}`} initialSort={null} dense />
      )}
    </GlassCard>
  )
}

function ReceiptsCard({ work: d, onOpen }: { work: ClientWork; onOpen: (receipt: ReceiptRow | null) => void }): JSX.Element {
  const columns: Array<Column<ReceiptRow>> = [
    { id: 'date', header: 'Received', width: '7.5rem', cell: (r) => <span className="tabular text-fg">{formatDate(r.receivedOn)}</span> },
    { id: 'for', header: 'For', cell: (r) => (r.invoice ? <span className="ref-figures text-fg">{r.invoice.number ?? 'Draft'}</span> : <span className="text-fg-muted">On account</span>) },
    { id: 'how', header: 'How', width: '9rem', hideBelow: 'md', cell: (r) => <span className="text-fg-muted">{[r.method ? r.method.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : null, r.reference].filter(Boolean).join(' · ') || '—'}</span> },
    { id: 'by', header: 'By', width: '10rem', hideBelow: 'lg', cell: (r) => <PersonChip person={r.recordedBy} fallback="—" /> },
    { id: 'amount', header: 'Amount', width: '7.5rem', align: 'end', cell: (r) => <Amount pence={r.amountPence} className={r.amountPence < 0 ? 'text-danger' : 'text-fg'} /> }
  ]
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
        <GlassTable caption="Receipts" columns={columns} rows={d.receipts} rowKey={(r) => r.id} onRowClick={onOpen} rowLabel={(r) => `Open the receipt of ${formatAmountText(r.amountPence)} on ${formatDate(r.receivedOn)}`} initialSort={null} dense />
      )}
    </GlassCard>
  )
}
