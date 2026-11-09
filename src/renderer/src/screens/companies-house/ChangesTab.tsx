/**
 * The Companies House watch screen's Changes tab (07 §16.2): what the daily
 * check and the stream noticed, red flags first and then newest first, with
 * the period (today, 7, 30, 90 or 365 days), red flags only, the kind of
 * change and the client to narrow it, and Open client on each row. Visual
 * only: the rows, the filters and their setters come from useWatch.ts.
 * Owned by the integrations domain.
 */
import { AlertTriangle, History, X } from 'lucide-react'
import type { ChChange, ChChangeCategory } from '@shared/contracts/integrations'
import { Checkbox, EmptyState, GlassBadge, GlassButton, GlassTable, Loading, LoadProblem, Reference, Segmented, Select, type Column } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'
import { CHANGE_CATEGORY_OPTIONS, CHANGE_PERIODS, type WatchChanges } from './useWatch'

export function ChangesTab({ changes, openClient }: { changes: WatchChanges; openClient: (clientId: number) => void }): JSX.Element {
  const { filters, setFilters, list } = changes
  const columns: Column<ChChange>[] = [
    { id: 'found', header: 'Found', width: '7rem', sortValue: (r) => r.foundAt, cell: (r) => <span className="text-fg">{formatDate(r.foundAt.slice(0, 10))}</span> },
    {
      id: 'client',
      header: 'Client',
      sortValue: (r) => r.client?.name ?? null,
      cell: (r) =>
        r.client ? (
          <span className="flex flex-col">
            <span className="font-medium text-fg">{r.client.name}</span>
            <Reference className="text-xs text-fg-muted">
              {r.client.code} · {r.companyNumber}
            </Reference>
          </span>
        ) : (
          <Reference className="text-fg-muted">{r.companyNumber}</Reference>
        )
    },
    {
      id: 'change',
      header: 'Change',
      cell: (r) => (
        <span className="flex flex-col gap-1">
          <span className="text-fg">{r.summary}</span>
          <span className="flex flex-wrap items-center gap-1.5">
            {r.redFlag && (
              <GlassBadge tone="danger" size="sm" icon={AlertTriangle}>
                Red flag
              </GlassBadge>
            )}
            <span className="text-xs text-fg-muted">{r.categoryLabel}</span>
          </span>
        </span>
      )
    },
    { id: 'source', header: 'Noticed by', width: '9rem', hideBelow: 'lg', sortValue: (r) => r.source, cell: (r) => <span className="text-fg-muted">{r.source === 'stream' ? 'The stream' : 'The daily check'}</span> },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (r) =>
        r.client ? (
          <span className="flex justify-end" data-print="hide">
            <GlassButton size="sm" variant="ghost" onClick={() => r.client && openClient(r.client.id)} aria-label={`Open ${r.client.name}`}>
              Open client
            </GlassButton>
          </span>
        ) : null
    }
  ]
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" data-print="hide">
        <Segmented size="sm" label="How far back" value={filters.period} onChange={(period) => setFilters({ period })} options={CHANGE_PERIODS} />
        <Select<ChChangeCategory>
          size="sm"
          aria-label="Kind of change"
          value={filters.category ?? ''}
          placeholder="Every kind of change"
          options={CHANGE_CATEGORY_OPTIONS}
          onChange={(v) => setFilters({ category: v || null })}
          className="w-56"
        />
        <Select
          size="sm"
          aria-label="Client"
          value={filters.client ? String(filters.client.id) : ''}
          placeholder="Every client"
          options={changes.clients.map((c) => ({ value: String(c.id), label: `${c.name} (${c.code})` }))}
          onChange={(v) => setFilters({ client: changes.clients.find((c) => String(c.id) === v) ?? null })}
          className="w-64"
        />
        <Checkbox checked={filters.redFlagsOnly} onChange={(redFlagsOnly) => setFilters({ redFlagsOnly })} label="Red flags only" />
        {changes.filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={changes.clearFilters}>
            Clear the filters
          </GlassButton>
        )}
      </div>
      {list.state === 'loading' ? (
        <Loading label="Reading the changes…" />
      ) : list.state === 'error' ? (
        <LoadProblem title="The changes couldn’t be read" error={list.error} onRetry={list.retry} retrying={list.retrying} />
      ) : (
        <GlassTable
          caption="Changes noticed at Companies House, red flags first, then newest first"
          columns={columns}
          rows={list.rows}
          rowKey={(r) => r.id}
          initialSort={null}
          empty={<EmptyState size="sm" icon={History} title="No changes in this period" body={changes.filtered ? 'Nothing matches the filters. Clear them, or look further back.' : 'Nothing was noticed at Companies House for a client company. Look further back to see older changes.'} />}
        />
      )}
    </div>
  )
}
