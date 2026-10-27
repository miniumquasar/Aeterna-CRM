/**
 * Billing's receipts: money received, newest first, with a search and a
 * date range; a row opens the receipt. Owned by the work domain.
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { Plus, SearchX, Wallet, X } from 'lucide-react'
import { RECEIPT_METHOD_LABELS, type ReceiptRow } from '@shared/contracts/work'
import { Amount, DateInput, EmptyState, GlassButton, GlassTable, LoadProblem, Reference, SearchInput, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { ClientCell } from './kit'

export interface ReceiptsTabProps {
  onOpen: (receipt: ReceiptRow) => void
  onNew: () => void
}

export function ReceiptsTab({ onOpen, onNew }: ReceiptsTabProps): JSX.Element {
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState<string | null>(null)
  const [to, setTo] = useState<string | null>(null)
  const query = useDebounced(search.trim(), 150)
  const list = useApiQuery('receipts.list', { search: query, from, to }, { placeholderData: keepPreviousData })
  const data = list.data
  const filtered = query !== '' || from !== null || to !== null
  const clear = (): void => {
    setSearch('')
    setFrom(null)
    setTo(null)
  }

  const columns: Array<Column<ReceiptRow>> = [
    { id: 'date', header: 'Received', width: '8rem', sortValue: (r) => r.receivedOn, cell: (r) => <span className="tabular text-fg">{formatDate(r.receivedOn)}</span> },
    { id: 'client', header: 'Client', sortValue: (r) => r.client.name, cell: (r) => <ClientCell client={r.client} /> },
    { id: 'for', header: 'For', width: '9rem', sortValue: (r) => r.invoice?.number ?? '', cell: (r) => (r.invoice ? <Reference>{r.invoice.number ?? 'Draft'}</Reference> : <span className="text-fg-muted">On account</span>) },
    { id: 'amount', header: 'Amount', width: '8rem', align: 'end', sortValue: (r) => r.amountPence, cell: (r) => <Amount pence={r.amountPence} className={r.amountPence < 0 ? 'text-danger' : 'text-fg'} /> },
    { id: 'method', header: 'How', width: '8.5rem', hideBelow: 'lg', sortValue: (r) => r.method ?? '', cell: (r) => (r.method ? RECEIPT_METHOD_LABELS[r.method] : <span className="text-fg-subtle">—</span>) },
    { id: 'reference', header: 'Reference', width: '10rem', hideBelow: 'xl', cell: (r) => (r.reference ? <Reference>{r.reference}</Reference> : <span className="text-fg-subtle">—</span>) },
    { id: 'by', header: 'Recorded by', width: '11rem', hideBelow: 'xl', sortValue: (r) => r.recordedBy?.name ?? null, cell: (r) => <PersonChip person={r.recordedBy} fallback="—" /> }
  ]

  const newButton = (
    <WriteButton variant="primary" icon={Plus} onClick={onNew} data-testid="receipt-new">
      Record a receipt
    </WriteButton>
  )

  if (list.isError && !data) return <LoadProblem title="The receipts couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />

  if (data && data.total === 0 && !filtered) {
    return <EmptyState icon={Wallet} title="No receipts yet" body="Record money as it arrives: for a particular invoice, or on account to pay the oldest open invoices first. Refunds are receipts below zero." action={newButton} />
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3" data-print="hide">
        <div className="min-w-[14rem] flex-1">
          <SearchInput value={search} onChange={setSearch} label="Search receipts" placeholder="A client, a reference, an invoice number" />
        </div>
        <span className="flex items-center gap-2 text-[13px] text-fg-muted">
          <span>From</span>
          <DateInput aria-label="Received from" value={from} onChange={setFrom} className="w-40" />
          <span>to</span>
          <DateInput aria-label="Received to" value={to} onChange={setTo} className="w-40" />
        </span>
        {filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
            Clear
          </GlassButton>
        )}
        {newButton}
      </div>
      <GlassTable
        caption="Receipts"
        columns={columns}
        rows={data?.rows ?? []}
        rowKey={(r) => r.id}
        onRowClick={onOpen}
        rowLabel={(r) => `Open the receipt of ${r.amountPence < 0 ? 'a refund' : 'money'} from ${r.client.name}, ${formatDate(r.receivedOn)}`}
        initialSort={null}
        loading={list.isPending}
        empty={<EmptyState size="sm" icon={SearchX} title="Nothing matches" body="No receipt matches the search and dates." action={<GlassButton onClick={clear}>Clear the search and dates</GlassButton>} />}
      />
      {data && data.rows.length > 0 && (
        <p className="flex items-baseline justify-between text-[13px] text-fg-muted">
          <span>{data.total > data.rows.length ? `Showing the first ${formatCount(data.rows.length)} of ${plural(data.total, 'receipt')}.` : plural(data.total, 'receipt')}</span>
          <span>
            Total <Amount pence={data.totalPence} className="font-medium text-fg" />
          </span>
        </p>
      )}
    </div>
  )
}
