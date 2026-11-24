/**
 * Billing's invoices: open ones first (overdue marked), with chips for
 * drafts, paid and cancelled, a search, and a row's Issue or Record a
 * receipt. Owned by the work domain.
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { Plus, Receipt, SearchX, Send, Wallet, X } from 'lucide-react'
import type { InvoiceFilter, InvoiceRow } from '@shared/contracts/work'
import { INVOICE_FILTERS, INVOICE_FILTER_LABELS, INVOICE_KIND_LABELS } from '@shared/domain/work'
import { Amount, EmptyState, GlassButton, GlassTable, LoadProblem, Reference, SearchInput, Segmented, VisuallyHidden, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { ClientCell, StandingBadge, Sub } from './kit'

export interface InvoicesTabProps {
  onOpen: (invoiceId: number) => void
  onNew: () => void
  onReceipt: (invoice: InvoiceRow) => void
  /** Starts on this chip ('open' by default). */
  initialFilter?: InvoiceFilter
}

export function InvoicesTab({ onOpen, onNew, onReceipt, initialFilter = 'open' }: InvoicesTabProps): JSX.Element {
  const [filter, setFilter] = useState<InvoiceFilter>(initialFilter)
  const [search, setSearch] = useState('')
  const query = useDebounced(search.trim(), 150)
  const list = useApiQuery('invoices.list', { filter, search: query }, { placeholderData: keepPreviousData })
  const data = list.data
  const counts = data?.counts

  const columns: Array<Column<InvoiceRow>> = [
    {
      id: 'number',
      header: 'Number',
      width: '9.5rem',
      sortValue: (r) => r.number ?? '',
      cell: (r) => (
        <span className="block min-w-0">
          <Reference className="block font-medium text-fg">{r.number ?? 'Draft'}</Reference>
          {(r.kind === 'credit_note' || r.creditsInvoice) && <Sub>{r.kind === 'credit_note' ? `${INVOICE_KIND_LABELS.credit_note}${r.creditsInvoice?.number ? ` · against ${r.creditsInvoice.number}` : ''}` : ''}</Sub>}
        </span>
      )
    },
    { id: 'date', header: 'Date', width: '7.5rem', hideBelow: 'md', sortValue: (r) => r.invoiceDate ?? '', cell: (r) => <span className="tabular text-fg">{r.invoiceDate ? formatDate(r.invoiceDate) : <span className="text-fg-subtle">—</span>}</span> },
    { id: 'client', header: 'Client', sortValue: (r) => r.client.name, cell: (r) => <ClientCell client={r.client} /> },
    {
      id: 'due',
      header: 'Due',
      width: '9rem',
      hideBelow: 'lg',
      sortValue: (r) => r.dueDate ?? '',
      cell: (r) =>
        r.kind === 'credit_note' || !r.dueDate ? (
          <span className="text-fg-subtle">—</span>
        ) : (
          <span className="block min-w-0">
            <span className="tabular block text-fg">{formatDate(r.dueDate)}</span>
            {r.status === 'open' && r.owedPence > 0 && r.daysOverdue !== null && (
              <span className={r.daysOverdue > 0 ? 'tabular block text-xs font-medium text-danger' : 'tabular block text-xs text-fg-muted'}>{r.daysOverdue > 0 ? `${plural(r.daysOverdue, 'day')} overdue` : r.daysOverdue === 0 ? 'Due today' : `In ${plural(-r.daysOverdue, 'day')}`}</span>
            )}
          </span>
        )
    },
    { id: 'total', header: 'Total', width: '8rem', align: 'end', sortValue: (r) => r.grossPence, cell: (r) => <Amount pence={r.kind === 'credit_note' ? -r.grossPence : r.grossPence} /> },
    { id: 'owed', header: 'Owed', width: '8rem', align: 'end', hideBelow: 'md', sortValue: (r) => r.owedPence, cell: (r) => (r.kind === 'invoice' && r.status === 'open' ? <Amount pence={r.owedPence} className={r.owedPence > 0 ? 'font-medium text-fg' : 'text-fg-muted'} /> : <span className="text-fg-subtle">—</span>) },
    { id: 'status', header: 'Status', width: '8rem', sortValue: (r) => r.standing, cell: (r) => <StandingBadge standing={r.standing} /> },
    {
      id: 'action',
      header: <VisuallyHidden>Actions</VisuallyHidden>,
      width: '9rem',
      align: 'end',
      cell: (r) =>
        r.status === 'draft' ? (
          <WriteButton
            size="sm"
            icon={Send}
            data-print="hide"
            aria-label={`Open the draft for ${r.client.name} to issue it`}
            onClick={(e) => {
              e.stopPropagation()
              onOpen(r.id)
            }}
          >
            Issue…
          </WriteButton>
        ) : r.can.markPaid && r.owedPence > 0 ? (
          <WriteButton
            size="sm"
            icon={Wallet}
            data-print="hide"
            aria-label={`Record a receipt for ${r.number}`}
            onClick={(e) => {
              e.stopPropagation()
              onReceipt(r)
            }}
          >
            Receipt
          </WriteButton>
        ) : null
    }
  ]

  const newButton = (
    <WriteButton variant="primary" icon={Plus} onClick={onNew} data-testid="invoice-new">
      New invoice
    </WriteButton>
  )

  if (list.isError && !data) return <LoadProblem title="The invoices couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />

  if (data && counts && counts.all === 0 && query === '') {
    return (
      <EmptyState
        icon={Receipt}
        title="No invoices yet"
        body="Raise an invoice from a client’s unbilled work in progress, or start one here with its lines. It stays a draft until you issue it, when it gets the next number."
        action={newButton}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3" data-print="hide">
        <Segmented label="Which invoices" value={filter} onChange={setFilter} options={INVOICE_FILTERS.map((f) => ({ value: f, label: counts ? `${INVOICE_FILTER_LABELS[f]} · ${formatCount(counts[f])}` : INVOICE_FILTER_LABELS[f] }))} />
        <div className="min-w-[14rem] flex-1">
          <SearchInput value={search} onChange={setSearch} label="Search invoices" placeholder="A number, a client, a reference" />
        </div>
        {newButton}
      </div>
      <GlassTable
        caption="Invoices"
        columns={columns}
        rows={data?.rows ?? []}
        rowKey={(r) => r.id}
        onRowClick={(r) => onOpen(r.id)}
        rowLabel={(r) => `Open ${r.number ?? `the draft ${INVOICE_KIND_LABELS[r.kind].toLowerCase()}`} for ${r.client.name}`}
        initialSort={null}
        loading={list.isPending}
        empty={
          query ? (
            <EmptyState size="sm" icon={SearchX} title="Nothing matches" body={`No invoice matches “${query}” among ${INVOICE_FILTER_LABELS[filter].toLowerCase()}.`} action={<GlassButton icon={X} onClick={() => setSearch('')}>Clear the search</GlassButton>} />
          ) : (
            <EmptyState size="sm" tone="success" icon={Receipt} title={filter === 'overdue' ? 'Nothing overdue' : filter === 'open' ? 'Nothing open' : `No ${INVOICE_FILTER_LABELS[filter].toLowerCase()} invoices`} body={filter === 'overdue' ? 'Every open invoice is within its terms.' : filter === 'open' ? 'Every invoice is settled.' : 'None of this kind yet.'} action={filter !== 'all' ? <GlassButton onClick={() => setFilter('all')}>Show all</GlassButton> : undefined} />
          )
        }
      />
      {data && data.total > data.rows.length && (
        <p className="text-[13px] text-fg-muted">
          Showing the first {formatCount(data.rows.length)} of {plural(data.total, 'invoice')}. Narrow the list with the search.
        </p>
      )}
    </div>
  )
}
