/**
 * Clients: every client the person may see, a page at a time. Current
 * clients by default, or no-longer clients, or everyone; a search across
 * names, trading and other names, codes, company numbers and references;
 * filters by type, status, who looks after them and service; sortable
 * columns; tick boxes with assign and change status; Quick add and a pasted
 * list. ↑ ↓ move through the rows, Enter opens a client file, / searches,
 * N adds a client.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, ClipboardList, ClipboardPaste, FileSpreadsheet, SearchX, UserPlus, Users, X } from 'lucide-react'
import type { ClientListItem, ClientListQuery, ClientSortKey } from '@shared/contracts/clients'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, formatYearEnd } from '@shared/domain/clients'
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS, CLIENT_VIEW_LABELS, NO_LONGER_STATUSES, isClientStatus, type ClientStatus, type ClientView } from '@shared/domain/client-status'
import { roleAtLeast } from '@shared/domain/roles'
import {
  EmptyState,
  GlassBadge,
  GlassButton,
  GlassTable,
  Kbd,
  LoadProblem,
  PageHeader,
  Reference,
  SearchInput,
  Segmented,
  Select,
  dialogOpen,
  toast,
  useConfirm,
  type Column,
  type RowKey,
  type SortState
} from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { call, errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced, useHotkey } from '@renderer/lib/hooks'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { CLIENT_QUERIES, PersonChip, StatusBadge } from './kit/ui'
import { NO_FILTERS, filtersActive, useClientList, type ListFilters, type ListState } from './listState'
import { PasteImportDialog } from './PasteImportDialog'
import { QuickAddDialog } from './QuickAddDialog'

const PAGE_SIZES = [25, 50, 100, 200].map((n) => ({ value: String(n), label: `${n} a page` }))
const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
const STATUS_OPTIONS = CLIENT_STATUSES.map((s) => ({ value: s, label: CLIENT_STATUS_LABELS[s] }))

/** The table's column ids are the list's sort keys. */
const SORTABLE: readonly ClientSortKey[] = ['name', 'code', 'type', 'status', 'assignee', 'yearEnd']

type ListPatch = Partial<Omit<ListState, 'set' | 'reset'>>

export default function ClientsScreen({ params }: ScreenProps): JSX.Element {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const state = useClientList()
  const { view, search, filters, sort, page, pageSize, ticked } = state
  const query = useDebounced(search.trim(), 150)
  const searchBox = useRef<HTMLInputElement>(null)
  const tableArea = useRef<HTMLDivElement>(null)
  const [adding, setAdding] = useState(false)
  const [pasting, setPasting] = useState(false)
  const confirm = useConfirm()
  const { readOnly } = useReadOnly()

  // A link may open the list filtered (Home's "my clients", a status, a view).
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const p = JSON.parse(paramsKey) as Record<string, string | number>
    if (Object.keys(p).length === 0) return
    const next: ListFilters = { ...NO_FILTERS }
    if (p.assignee === 'me' || p.assignee === 'unassigned') next.assignee = p.assignee
    else if (typeof p.assignee === 'number') next.assignee = p.assignee
    if (isClientStatus(p.status)) next.status = p.status
    if (typeof p.type === 'string' && (CLIENT_TYPES as readonly string[]).includes(p.type)) next.type = p.type as ListFilters['type']
    if (typeof p.service === 'string') next.service = p.service
    const v: ClientView = p.view === 'no_longer' || p.view === 'all' ? p.view : 'current'
    useClientList.getState().set({ filters: next, view: v, search: typeof p.search === 'string' ? p.search : '', page: 1, sort: null, ticked: new Set() })
    navigate('clients', {}, { replace: true })
  }, [paramsKey])

  const request: ClientListQuery = { view, search: query, ...filters, sort, page, pageSize }
  const list = useApiQuery('clients.list', request, { placeholderData: keepPreviousData })
  const totals = useApiQuery('clients.list', { view: 'all', pageSize: 1 })
  const options = useApiQuery('clients.filterOptions', undefined)
  const assign = useApiMutation('clients.assign', { invalidates: CLIENT_QUERIES })
  const setStatus = useApiMutation('clients.setStatus', { invalidates: CLIENT_QUERIES })

  const patch = (p: ListPatch): void => state.set({ page: 1, ...p })
  const setFilter = <K extends keyof ListFilters>(key: K, value: ListFilters[K]): void => patch({ filters: { ...filters, [key]: value } })

  useHotkey('/', (e) => {
    if (dialogOpen()) return
    e.preventDefault()
    searchBox.current?.focus()
  })
  useHotkey('n', (e) => {
    if (dialogOpen() || readOnly) return
    e.preventDefault()
    setAdding(true)
  })

  const data = list.data
  const rows = useMemo(() => data?.rows ?? [], [data])
  const searching = query !== ''
  const filtered = filtersActive(filters) > 0
  const everyone = totals.data?.counts

  // The table keeps the order the main process sorted the rows in.
  const position = useMemo(() => new Map(rows.map((r, i) => [r.id, i])), [rows])
  const tableSort: SortState | null = sort ? { columnId: sort.by, direction: sort.direction } : searching ? null : { columnId: 'name', direction: 'asc' }
  const descending = tableSort?.direction === 'desc'
  const orderValue = (r: ClientListItem): number => {
    const i = position.get(r.id) ?? 0
    return descending ? -i : i
  }

  const columns: Array<Column<ClientListItem>> = [
    {
      id: 'name',
      header: 'Client',
      sortValue: orderValue,
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">{r.name}</span>
          {(r.matchedOn || r.tradingName) && <span className="block truncate text-xs text-fg-muted">{r.matchedOn ?? `Trading as ${r.tradingName}`}</span>}
        </span>
      )
    },
    { id: 'code', header: 'Code', width: '7.5rem', sortValue: orderValue, cell: (r) => <Reference className="text-[13px] text-fg-muted">{r.code}</Reference> },
    { id: 'type', header: 'Type', width: '10rem', hideBelow: 'lg', sortValue: orderValue, cell: (r) => <span className="text-fg-muted">{CLIENT_TYPE_LABELS[r.type]}</span> },
    {
      id: 'status',
      header: 'Status',
      width: '11rem',
      sortValue: orderValue,
      cell: (r) =>
        r.noLonger && !(NO_LONGER_STATUSES as readonly string[]).includes(r.status) ? (
          <span className="flex flex-wrap gap-1">
            <StatusBadge status={r.status} size="sm" />
            <GlassBadge size="sm">{r.noLonger}</GlassBadge>
          </span>
        ) : (
          <StatusBadge status={r.status} size="sm" />
        )
    },
    { id: 'assignee', header: 'Looked after by', width: '12rem', hideBelow: 'md', sortValue: orderValue, cell: (r) => <PersonChip person={r.assignedTo} fallback="Unassigned" /> },
    { id: 'yearEnd', header: 'Year end', width: '7rem', hideBelow: 'xl', sortValue: orderValue, cell: (r) => <span className="tabular text-fg-muted">{formatYearEnd(r.yearEnd)}</span> }
  ]

  const onSort = (next: SortState | null): void => {
    if (!next || !SORTABLE.includes(next.columnId as ClientSortKey)) patch({ sort: null })
    else patch({ sort: { by: next.columnId as ClientSortKey, direction: next.direction } })
  }

  const tickedCount = ticked.size
  const total = data?.total ?? 0

  const tickAll = async (): Promise<void> => {
    try {
      const { ids } = await call('clients.matchingIds', { view, search: query, ...filters })
      state.set({ ticked: new Set(ids) })
    } catch (e) {
      toast.error('The matching clients couldn’t be ticked', { description: errorMessage(e) })
    }
  }

  const bulkAssign = async (value: string): Promise<void> => {
    const userId = value === 'none' ? null : Number(value)
    const who = userId === null ? null : (options.data?.people.find((p) => p.id === userId)?.name ?? 'them')
    const ok = await confirm({
      title: who ? `Give ${plural(tickedCount, 'client')} to ${who}?` : `Leave ${plural(tickedCount, 'client')} with nobody?`,
      body: who ? `${who} will look after ${tickedCount === 1 ? 'it' : 'them'} and see ${tickedCount === 1 ? 'it' : 'them'} in their own list.` : 'Members of staff won’t see them until someone is chosen.',
      confirmLabel: who ? `Give to ${who}` : 'Leave with nobody'
    })
    if (!ok) return
    assign.mutate(
      { ids: [...ticked], userId },
      {
        onSuccess: (r) => {
          toast.success(r.changed ? `${plural(r.changed, 'client')} ${who ? `given to ${who}` : 'now with nobody'}` : 'Nothing needed changing', {
            description: r.unchanged && r.changed ? `${plural(r.unchanged, 'client')} already ${who ? `with ${who}` : 'with nobody'}.` : undefined
          })
          state.set({ ticked: new Set() })
        },
        onError: (e) => toast.error('Nothing was assigned', { description: e.message })
      }
    )
  }

  const bulkStatus = async (status: ClientStatus): Promise<void> => {
    const leaving = (NO_LONGER_STATUSES as readonly string[]).includes(status)
    const word = CLIENT_STATUS_LABELS[status].toLowerCase()
    const ok = await confirm({
      title: `Mark ${plural(tickedCount, 'client')} as ${word}?`,
      body: leaving ? 'Everything about them is kept, and everyday work leaves them out: no deadlines, reminders or risk scores. The day the relationship ended is noted.' : undefined,
      confirmLabel: `Mark as ${word}`
    })
    if (!ok) return
    setStatus.mutate(
      { ids: [...ticked], status },
      {
        onSuccess: (r) => {
          toast.success(r.changed ? `${plural(r.changed, 'client')} marked ${word}` : 'Nothing needed changing')
          state.set({ ticked: new Set() })
        },
        onError: (e) => toast.error('No status was changed', { description: e.message })
      }
    )
  }

  /** ↓ from the search box goes to the first row. */
  const fromSearch = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowDown') return
    const first = tableArea.current?.querySelector<HTMLTableRowElement>('tr[data-row]')
    if (!first) return
    e.preventDefault()
    first.focus()
  }

  const nobodyYet = everyone?.all === 0 && !searching && !filtered

  const segments = (['current', 'no_longer', 'all'] as const).map((v) => ({
    value: v,
    label: data ? `${CLIENT_VIEW_LABELS[v]} · ${formatCount(data.counts[v])}` : CLIENT_VIEW_LABELS[v]
  }))

  const header = (
    <PageHeader
      title="Clients"
      icon={Users}
      subtitle={
        everyone
          ? everyone.all === 0
            ? 'No clients yet'
            : `${plural(everyone.current, 'current client')}${everyone.no_longer ? ` · ${formatCount(everyone.no_longer)} no longer clients` : ''}`
          : 'Every client, searchable and filterable'
      }
      actions={
        <>
          <GlassButton variant="ghost" icon={ClipboardList} onClick={() => navigate('onboardingGaps')}>
            Onboarding gaps
          </GlassButton>
          {options.data?.canImport && (
            <WriteButton icon={ClipboardPaste} onClick={() => setPasting(true)}>
              Paste a list
            </WriteButton>
          )}
          <WriteButton variant="primary" icon={UserPlus} onClick={() => setAdding(true)} data-testid="clients-add">
            Add a client
          </WriteButton>
        </>
      }
    >
      {!nobodyYet && (
        <div className="flex flex-col gap-3" data-print="hide">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="Which clients" value={view} onChange={(v) => patch({ view: v, ticked: new Set() })} options={segments} />
            <div className="min-w-[16rem] flex-1" onKeyDown={fromSearch}>
              <SearchInput ref={searchBox} value={search} onChange={(v) => patch({ search: v })} label="Search clients" placeholder="Name, other name, code, company number or reference" shortcut="/" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {options.data?.canAssign && (
              <>
                <FilterChip label="My clients" on={filters.assignee === 'me'} onToggle={(on) => setFilter('assignee', on ? 'me' : null)} />
                <FilterChip label="Unassigned" on={filters.assignee === 'unassigned'} onToggle={(on) => setFilter('assignee', on ? 'unassigned' : null)} />
              </>
            )}
            <Select size="sm" aria-label="Type of client" value={filters.type ?? ''} placeholder="Any type" options={TYPE_OPTIONS} onChange={(v) => setFilter('type', v || null)} className="w-40" />
            <Select size="sm" aria-label="Status" value={filters.status ?? ''} placeholder="Any status" options={STATUS_OPTIONS} onChange={(v) => setFilter('status', v || null)} className="w-40" />
            {options.data?.canAssign && (
              <Select
                size="sm"
                aria-label="Looked after by"
                value={typeof filters.assignee === 'number' ? String(filters.assignee) : ''}
                placeholder="Anyone looking after"
                options={(options.data?.people ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
                onChange={(v) => setFilter('assignee', v ? Number(v) : null)}
                className="w-48"
              />
            )}
            {(options.data?.services.length ?? 0) > 0 && (
              <Select
                size="sm"
                aria-label="Service"
                value={filters.service ?? ''}
                placeholder="Any service"
                options={(options.data?.services ?? []).map((s) => ({ value: s.key, label: `${s.label} (${formatCount(s.clients)})` }))}
                onChange={(v) => setFilter('service', v || null)}
                className="w-56"
              />
            )}
            {(filtered || searching) && (
              <GlassButton size="sm" variant="ghost" icon={X} onClick={() => patch({ filters: NO_FILTERS, search: '' })}>
                Clear the search and filters
              </GlassButton>
            )}
          </div>
          {view === 'current' && searching && data && data.counts.no_longer > 0 && (
            <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-fg-muted">
              {plural(data.counts.no_longer, 'match', 'matches')} among no-longer clients.
              <GlassButton size="sm" variant="ghost" onClick={() => patch({ view: 'all' })}>
                Show everyone
              </GlassButton>
            </p>
          )}
        </div>
      )}
    </PageHeader>
  )

  const dialogs = (
    <>
      {adding && <QuickAddDialog onClose={() => setAdding(false)} />}
      {pasting && <PasteImportDialog onClose={() => setPasting(false)} />}
    </>
  )

  if (list.isError && !data) {
    return (
      <>
        {header}
        <LoadProblem title="The client list couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
        {dialogs}
      </>
    )
  }

  if (nobodyYet) {
    return (
      <>
        {header}
        <NoClientsYet canImport={!!options.data?.canImport} partner={roleAtLeast(actor?.role, 'partner')} staff={!!actor && !manager} onAdd={() => setAdding(true)} onPaste={() => setPasting(true)} />
        {dialogs}
      </>
    )
  }

  const where = view === 'all' ? 'the whole list' : `${CLIENT_VIEW_LABELS[view].toLowerCase()}`
  const empty = (
    <EmptyState
      size="sm"
      icon={SearchX}
      title={searching || filtered ? 'No clients match' : view === 'no_longer' ? 'No former clients' : 'No current clients'}
      body={
        searching || filtered
          ? `Nothing in ${where} matches${searching ? ` “${query}”` : ''}${filtered ? ' with these filters' : ''}.`
          : view === 'no_longer'
            ? 'Clients marked Former client, Ceased or Dissolved show here, with everything about them kept.'
            : 'Every client on file is a no-longer client.'
      }
      action={
        searching || filtered ? (
          <GlassButton onClick={() => patch({ filters: NO_FILTERS, search: '' })}>Clear the search and filters</GlassButton>
        ) : view !== 'all' ? (
          <GlassButton onClick={() => patch({ view: 'all' })}>Show everyone</GlassButton>
        ) : undefined
      }
    />
  )

  const from = data && total > 0 ? (data.page - 1) * data.pageSize + 1 : 0
  const to = data ? Math.min(total, data.page * data.pageSize) : 0
  return (
    <>
      {header}
      <div ref={tableArea}>
        <GlassTable
          caption="Clients"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate('clientFile', { clientId: r.id })}
          rowLabel={(r) => `Open ${r.name}`}
          sort={tableSort}
          onSortChange={onSort}
          selectedKeys={ticked as ReadonlySet<RowKey>}
          onSelectionChange={(keys) => state.set({ ticked: new Set([...keys].map(Number)) })}
          loading={list.isPending}
          empty={empty}
        />
      </div>

      {data && total > 0 && (
        <nav aria-label="Pages of clients" className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[13px] text-fg-muted" data-print="hide">
          <span className="tabular">
            {formatCount(from)}–{formatCount(to)} of {plural(total, 'client')}
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <Select size="sm" aria-label="Clients a page" value={String(pageSize)} options={PAGE_SIZES} onChange={(v) => patch({ pageSize: Number(v) })} className="w-32" />
            <GlassButton size="sm" variant="ghost" icon={ChevronLeft} disabled={data.page <= 1} onClick={() => state.set({ page: data.page - 1 })}>
              Previous
            </GlassButton>
            <span className="tabular">
              Page {formatCount(data.page)} of {formatCount(data.pages)}
            </span>
            <GlassButton size="sm" variant="ghost" icon={ChevronRight} iconPosition="end" disabled={data.page >= data.pages} onClick={() => state.set({ page: data.page + 1 })}>
              Next
            </GlassButton>
          </span>
        </nav>
      )}

      {tickedCount > 0 && (
        <div
          role="region"
          aria-label="Ticked clients"
          className="sticky bottom-4 z-20 mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line/20 bg-surface-raised px-4 py-3 shadow-raised"
          data-print="hide"
        >
          <span className="text-sm font-medium text-fg">{plural(tickedCount, 'client')} ticked</span>
          {tickedCount < total && (
            <GlassButton size="sm" variant="ghost" onClick={() => void tickAll()}>
              Tick all {formatCount(total)} matching
            </GlassButton>
          )}
          <span className="mx-1 hidden h-5 w-px bg-[color:var(--hairline)] sm:block" aria-hidden />
          {readOnly ? (
            <ReadOnlyNote what="assign clients or change their status" className="min-w-0 flex-1 py-2" />
          ) : (
            <>
              {options.data?.canAssign && (
                <Select
                  size="sm"
                  aria-label="Give the ticked clients to"
                  value=""
                  placeholder="Assign to…"
                  options={[...(options.data?.people ?? []).map((p) => ({ value: String(p.id), label: p.name })), { value: 'none', label: 'Nobody' }]}
                  onChange={(v) => void bulkAssign(v)}
                  className="w-44"
                  disabled={assign.isPending}
                />
              )}
              <Select
                size="sm"
                aria-label="Change the ticked clients’ status"
                value=""
                placeholder="Change status…"
                options={STATUS_OPTIONS}
                onChange={(v) => void bulkStatus(v)}
                className="w-44"
                disabled={setStatus.isPending}
              />
            </>
          )}
          <GlassButton size="sm" variant="ghost" icon={X} className="ml-auto" onClick={() => state.set({ ticked: new Set() })}>
            Untick all
          </GlassButton>
        </div>
      )}

      {total > 0 && (
        <p className="mt-4 hidden flex-wrap items-center gap-2 text-xs text-fg-muted lg:flex" data-print="hide">
          <Kbd>/</Kbd> search · <Kbd keys={['↑', '↓']} /> move · <Kbd>Enter</Kbd> open · <Kbd>Space</Kbd> tick · <Kbd>N</Kbd> add a client
        </p>
      )}
      {dialogs}
    </>
  )
}

function FilterChip({ label, on, onToggle }: { label: string; on: boolean; onToggle: (on: boolean) => void }): JSX.Element {
  return (
    <GlassButton size="sm" variant="secondary" aria-pressed={on} onClick={() => onToggle(!on)} className={cx(on && 'bg-accent-soft ring-1 ring-accent/45')}>
      {label}
    </GlassButton>
  )
}

function NoClientsYet({ canImport, partner, staff, onAdd, onPaste }: { canImport: boolean; partner: boolean; staff: boolean; onAdd: () => void; onPaste: () => void }): JSX.Element {
  if (staff) {
    return (
      <EmptyState
        icon={Users}
        title="No clients are yours yet"
        body="A manager or a partner chooses who looks after each client. Any client you add yourself is yours."
        action={
          <WriteButton variant="primary" icon={UserPlus} onClick={onAdd}>
            Add a client
          </WriteButton>
        }
      />
    )
  }
  return (
    <EmptyState
      icon={Users}
      title="No clients yet"
      body="Add your first client, paste a short list from a spreadsheet, or bring in the practice’s workbook."
      action={
        <>
          <WriteButton variant="primary" icon={UserPlus} onClick={onAdd}>
            Add a client
          </WriteButton>
          {canImport && (
            <WriteButton icon={ClipboardPaste} onClick={onPaste}>
              Paste a list
            </WriteButton>
          )}
          {partner && (
            <GlassButton variant="ghost" icon={FileSpreadsheet} onClick={() => navigate('import')}>
              Import the workbook
            </GlassButton>
          )}
        </>
      }
    />
  )
}
