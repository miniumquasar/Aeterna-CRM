/**
 * Billing's receipts, drawn: money received, newest first, with the search
 * and the date range; a row opens the receipt; Record a receipt; how many
 * are shown and their total under the table; or the problem with Try again
 * when the receipts can't be read, and the empty state before any is
 * recorded. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows comes from useReceiptsTab(), and a row and Record a
 * receipt call back to BillingScreen, which opens the receipt dialog. Owned
 * by the work domain.
 */
import { Plus, SearchX, Wallet, X } from 'lucide-react'
import type { ReceiptRow } from '@shared/contracts/work'
import { RECEIPT_METHOD_LABELS } from '@shared/domain/work'
import { Amount, DateInput, EmptyState, GlassButton, GlassTable, LoadProblem, Reference, SearchInput, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { ClientCell } from './kit'
import type { ReceiptsTabState } from './useReceiptsTab'

const COLUMNS: Array<Column<ReceiptRow>> = [
  { id: 'date', header: 'Received', width: '8rem', sortValue: (r) => r.receivedOn, cell: (r) => <span className="tabular text-fg">{formatDate(r.receivedOn)}</span> },
  { id: 'client', header: 'Client', sortValue: (r) => r.client.name, cell: (r) => <ClientCell client={r.client} /> },
  { id: 'for', header: 'For', width: '9rem', sortValue: (r) => r.invoice?.number ?? '', cell: (r) => (r.invoice ? <Reference>{r.invoice.number ?? 'Draft'}</Reference> : <span className="text-fg-muted">On account</span>) },
  { id: 'amount', header: 'Amount', width: '8rem', align: 'end', sortValue: (r) => r.amountPence, cell: (r) => <Amount pence={r.amountPence} className={r.amountPence < 0 ? 'text-danger' : 'text-fg'} /> },
  { id: 'method', header: 'How', width: '8.5rem', hideBelow: 'lg', sortValue: (r) => r.method ?? '', cell: (r) => (r.method ? RECEIPT_METHOD_LABELS[r.method] : <span className="text-fg-subtle">—</span>) },
  { id: 'reference', header: 'Reference', width: '10rem', hideBelow: 'xl', cell: (r) => (r.reference ? <Reference>{r.reference}</Reference> : <span className="text-fg-subtle">—</span>) },
  { id: 'by', header: 'Recorded by', width: '11rem', hideBelow: 'xl', sortValue: (r) => r.recordedBy?.name ?? null, cell: (r) => <PersonChip person={r.recordedBy} fallback="—" /> }
]

export interface ReceiptsTabViewProps extends ReceiptsTabState {
  /** Opens a receipt: BillingScreen's receipt dialog on it. */
  onOpen: (receipt: ReceiptRow) => void
  /** Record a receipt: BillingScreen's receipt dialog with none. */
  onNew: () => void
}

export function ReceiptsTabView(s: ReceiptsTabViewProps): JSX.Element {
  const newButton = (
    <WriteButton variant="primary" icon={Plus} onClick={s.onNew} data-testid="receipt-new">
      Record a receipt
    </WriteButton>
  )

  if (s.problem) return <LoadProblem title="The receipts couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />

  if (s.nothingRecorded) {
    return <EmptyState icon={Wallet} title="No receipts yet" body="Record money as it arrives: for a particular invoice, or on account to pay the oldest open invoices first. Refunds are receipts below zero." action={newButton} />
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3" data-print="hide">
        <div className="min-w-[14rem] flex-1">
          <SearchInput value={s.search} onChange={s.setSearch} label="Search receipts" placeholder="A client, a reference, an invoice number" />
        </div>
        <span className="flex items-center gap-2 text-[13px] text-fg-muted">
          <span>From</span>
          <DateInput aria-label="Received from" value={s.from} onChange={s.setFrom} className="w-40" />
          <span>to</span>
          <DateInput aria-label="Received to" value={s.to} onChange={s.setTo} className="w-40" />
        </span>
        {s.filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
            Clear
          </GlassButton>
        )}
        {newButton}
      </div>
      <GlassTable
        caption="Receipts"
        columns={COLUMNS}
        rows={s.list?.rows ?? []}
        rowKey={(r) => r.id}
        onRowClick={s.onOpen}
        rowLabel={(r) => `Open the receipt of ${r.amountPence < 0 ? 'a refund' : 'money'} from ${r.client.name}, ${formatDate(r.receivedOn)}`}
        initialSort={null}
        loading={s.loading}
        empty={<EmptyState size="sm" icon={SearchX} title="Nothing matches" body="No receipt matches the search and dates." action={<GlassButton onClick={s.clear}>Clear the search and dates</GlassButton>} />}
      />
      {s.list && s.list.rows.length > 0 && (
        <p className="flex items-baseline justify-between text-[13px] text-fg-muted">
          <span>{s.capped ? `Showing the first ${formatCount(s.list.rows.length)} of ${plural(s.list.total, 'receipt')}.` : plural(s.list.total, 'receipt')}</span>
          <span>
            Total <Amount pence={s.list.totalPence} className="font-medium text-fg" />
          </span>
        </p>
      )}
    </div>
  )
}
