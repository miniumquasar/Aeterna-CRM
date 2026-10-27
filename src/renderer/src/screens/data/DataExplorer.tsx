/**
 * The Data explorer: every register in the database, organised by what it
 * is for, searchable and sortable, read-only. Column names come from the
 * database itself; what each column is and how it is shown comes from the
 * data dictionary, which the main process enforces (hidden columns never
 * arrive, sealed values only as held). Opens on { table, clientId }. Owned
 * by the import domain.
 */
import { useEffect, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Copy, Database, Search, X } from 'lucide-react'
import { REGISTER_PAGE_SIZE, type RegisterCatalogue, type RegisterColumn, type RegisterPage, type RegisterValue } from '@shared/contracts/import'
import { Amount, GlassBadge, GlassButton, GlassCard, GlassTable, Loading, LoadProblem, PageHeader, SearchInput, type Column, type SortState } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatDate, formatDateTime, plural } from '@renderer/lib/format'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { copyText, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { n } from '@renderer/screens/import/kit'

interface Row {
  i: number
  cells: RegisterValue[]
}

function Cell({ value, column, onOpenClient }: { value: RegisterValue; column: RegisterColumn; onOpenClient?: (id: number) => void }): JSX.Element {
  if (value === null) return <span className="text-fg-subtle">—</span>
  if (onOpenClient && typeof value === 'number') {
    return (
      <button type="button" className="ref-figures rounded text-accent-text underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" onClick={() => onOpenClient(value)}>
        {value}
      </button>
    )
  }
  switch (column.treatment) {
    case 'money':
      return typeof value === 'number' ? <Amount pence={value} /> : <>{String(value)}</>
    case 'date':
      return <span className="tabular">{typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDate(value) : String(value)}</span>
    case 'instant':
      return <span className="tabular">{typeof value === 'string' ? formatDateTime(value) : String(value)}</span>
    case 'bool':
      return <span className={value ? 'text-fg' : 'text-fg-muted'}>{value ? 'Yes' : 'No'}</span>
    case 'sealed':
      return (
        <GlassBadge tone="info" size="sm">
          Held, sealed
        </GlassBadge>
      )
    case 'masked':
      return <span className="ref-figures">{String(value)}</span>
    default:
      return <span className="block max-w-[24rem] truncate" title={String(value)}>{typeof value === 'number' ? value.toLocaleString('en-GB') : String(value)}</span>
  }
}

/** Tab-separated copy of a page, with the column labels as the first line; money in pounds. */
export function pageAsTsv(page: RegisterPage): string {
  const cell = (v: RegisterValue, c: RegisterColumn): string => (v === null ? '' : c.treatment === 'money' && typeof v === 'number' ? (v / 100).toFixed(2) : String(v).replace(/[\t\r\n]+/g, ' '))
  return [page.columns.map((c) => c.label), ...page.rows.map((r) => r.map((v, j) => cell(v, page.columns[j])))].map((line) => line.join('\t')).join('\n')
}

export default function DataExplorer({ params }: ScreenProps): JSX.Element {
  const catalogue = useApiQuery('data.catalogue', undefined)
  const wanted = typeof params.table === 'string' ? params.table : null
  const paramClient = typeof params.clientId === 'number' ? params.clientId : null
  const [chosen, setChosen] = useState<string | null>(wanted)
  const [clientId, setClientId] = useState<number | null>(paramClient)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortState | null>(null)
  const [offset, setOffset] = useState(0)

  useEffect(() => {
    const t = window.setTimeout(() => setQuery(search.trim()), 250)
    return () => window.clearTimeout(t)
  }, [search])

  const first = catalogue.data?.domains[0]?.tables[0]?.table ?? null
  const table = chosen ?? first
  const page = useApiQuery('data.rows', { table: table ?? '', clientId, search: query || null, sort: sort ? { column: sort.columnId, direction: sort.direction } : null, offset, limit: REGISTER_PAGE_SIZE }, { enabled: table !== null, placeholderData: keepPreviousData })

  const choose = (next: string): void => {
    setChosen(next)
    setSort(null)
    setOffset(0)
    setSearch('')
    setQuery('')
  }

  return (
    <>
      <PageHeader title="Data explorer" subtitle="Every register, searchable and sortable" icon={Database} />
      {catalogue.isError ? (
        <LoadProblem title="The list of registers couldn’t be read" error={catalogue.error} onRetry={() => void catalogue.refetch()} retrying={catalogue.isFetching} />
      ) : !catalogue.data ? (
        <Loading label="Reading the registers…" />
      ) : catalogue.data.domains.length === 0 ? (
        <QuietEmpty icon={Database} title="No registers to show" body="Nothing here can be browsed with your access." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <Registers catalogue={catalogue.data} current={table} onChoose={choose} />
          <div className="min-w-0">
            {page.isError ? (
              <LoadProblem title="The register couldn’t be read" error={page.error} onRetry={() => void page.refetch()} retrying={page.isFetching} />
            ) : !page.data ? (
              <Loading label="Reading the register…" />
            ) : (
              <Register
                page={page.data}
                fetching={page.isFetching}
                search={search}
                onSearch={(v) => {
                  setSearch(v)
                  setOffset(0)
                }}
                sort={sort}
                onSort={(s) => {
                  setSort(s)
                  setOffset(0)
                }}
                offset={offset}
                onOffset={setOffset}
                clientId={clientId}
                onClearClient={() => {
                  setClientId(null)
                  setOffset(0)
                }}
              />
            )}
          </div>
        </div>
      )}
    </>
  )
}

function Registers({ catalogue, current, onChoose }: { catalogue: RegisterCatalogue; current: string | null; onChoose: (table: string) => void }): JSX.Element {
  return (
    <nav aria-label="Registers" className="flex flex-col gap-5 lg:sticky lg:top-0 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto lg:pr-1" data-print="hide">
      {catalogue.domains.map((d) => (
        <div key={d.key}>
          <h2 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted" title={d.description}>
            {d.label}
          </h2>
          <ul className="flex flex-col gap-0.5">
            {d.tables.map((t) => (
              <li key={t.table}>
                <button
                  type="button"
                  onClick={() => onChoose(t.table)}
                  aria-current={t.table === current ? 'page' : undefined}
                  title={t.description}
                  className={cx(
                    'flex w-full items-baseline justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                    t.table === current ? 'bg-accent-soft font-medium text-fg' : 'text-fg-muted hover:bg-surface-raised/60 hover:text-fg'
                  )}
                >
                  <span className="truncate">{t.label}</span>
                  <span className={cx('tabular text-xs', t.rows ? 'text-fg-muted' : 'text-fg-subtle')}>{n(t.rows)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-[11px] leading-4 text-fg-subtle">{plural(catalogue.described, 'register')} described; the ones you may browse are listed.</p>
    </nav>
  )
}

function Register({ page, fetching, search, onSearch, sort, onSort, offset, onOffset, clientId, onClearClient }: { page: RegisterPage; fetching: boolean; search: string; onSearch: (v: string) => void; sort: SortState | null; onSort: (s: SortState | null) => void; offset: number; onOffset: (o: number) => void; clientId: number | null; onClearClient: () => void }): JSX.Element {
  const openClient = (id: number): void => navigate('clientFile', { clientId: id })
  const columns: Array<Column<Row>> = page.columns.map((c, j) => ({
    id: c.name,
    header: c.label,
    align: c.treatment === 'money' ? 'end' : 'start',
    cell: (r) => <Cell value={r.cells[j]} column={c} onOpenClient={c.name === page.clientColumn ? openClient : undefined} />,
    ...(c.sortable ? { sortValue: () => null } : {})
  }))
  const rows: Row[] = page.rows.map((cells, i) => ({ i: offset + i, cells }))
  const from = page.total === 0 ? 0 : page.offset + 1
  const to = page.offset + page.rows.length
  const copy = (): Promise<boolean> => copyText(pageAsTsv(page), `This page (${plural(page.rows.length, 'row')} with headings, for a spreadsheet)`)
  return (
    <GlassCard
      title={page.label}
      subtitle={`${page.description} One row per ${page.grain}.`}
      padding="sm"
      actions={
        <GlassButton size="sm" icon={Copy} onClick={() => void copy()} disabled={page.rows.length === 0} data-print="hide">
          Copy this page
        </GlassButton>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3 px-2" data-print="hide">
        <SearchInput value={search} onChange={onSearch} label={`Search ${page.label.toLowerCase()}`} placeholder="Search this register" size="sm" className="w-full max-w-sm" />
        {clientId !== null && (
          <span className="hairline flex items-center gap-2 rounded-full border px-3 py-1 text-xs text-fg">
            {page.client ? `${page.client.name} (${page.client.code})` : `Client ${clientId}`}
            <button type="button" className="rounded-full text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" onClick={onClearClient} aria-label="Show every client’s rows">
              <X size={13} aria-hidden />
            </button>
          </span>
        )}
        <span className="tabular ml-auto text-xs text-fg-muted" aria-live="polite">
          {fetching ? 'Reading…' : page.total === 0 ? 'No rows' : `Rows ${n(from)}–${n(to)} of ${n(page.total)}`}
        </span>
      </div>
      <GlassTable
        caption={page.label}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.i}
        sort={sort}
        onSortChange={onSort}
        maxHeight="32rem"
        dense
        empty={<QuietEmpty icon={Search} title={search ? 'Nothing matches that search' : 'No rows yet'} body={search ? 'Try fewer words, or a code or reference.' : `Rows appear here as ${page.label.toLowerCase()} are added on the screens that own them.`} />}
      />
      {page.total > page.limit && (
        <div className="mt-3 flex items-center justify-end gap-2 px-2" data-print="hide">
          <GlassButton size="sm" variant="ghost" icon={ChevronLeft} disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - page.limit))}>
            Previous
          </GlassButton>
          <GlassButton size="sm" variant="ghost" icon={ChevronRight} iconPosition="end" disabled={offset + page.limit >= page.total} onClick={() => onOffset(offset + page.limit)}>
            Next
          </GlassButton>
        </div>
      )}
    </GlassCard>
  )
}
