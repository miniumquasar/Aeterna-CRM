/**
 * Clients, drawn: the header with its line, Onboarding gaps, Paste a list and
 * Add a client; the view switch, the search and the filters; the list, with
 * its empty states and its pages; the bar for the ticked clients (assign and
 * change status); the keys; and a slot for Quick add and Paste a list, which
 * the container fills while one is open. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useClientsScreen(). Owned by the clients domain.
 */
import { Fragment, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ClipboardList, ClipboardPaste, FileSpreadsheet, SearchX, UserPlus, Users, X } from 'lucide-react'
import type { ClientListItem } from '@shared/contracts/clients'
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS, CLIENT_VIEW_LABELS, isNoLongerStatus } from '@shared/domain/client-status'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, formatYearEnd } from '@shared/domain/clients'
import { EmptyState, GlassBadge, GlassButton, GlassTable, Kbd, LoadProblem, PageHeader, Reference, SearchInput, Segmented, Select, type Column } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { cx } from '@renderer/lib/cx'
import { formatCount, plural } from '@renderer/lib/format'
import { PersonChip, StatusBadge } from './kit/ui'
import type { ClientsScreenState } from './useClientsScreen'

const PAGE_SIZES = [25, 50, 100, 200].map((n) => ({ value: String(n), label: `${n} a page` }))
const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
const STATUS_OPTIONS = CLIENT_STATUSES.map((s) => ({ value: s, label: CLIENT_STATUS_LABELS[s] }))
const VIEWS = ['current', 'no_longer', 'all'] as const

export interface ClientsScreenViewProps extends ClientsScreenState {
  /** Quick add and Paste a list, while one is open; the container fills it. */
  dialogs?: ReactNode
  /**
   * With another list beside the client list (Enquiries with the `enquiries`
   * switch, Files with `clientFolders`; 02_AppFlow §11.4): `strip` draws the
   * screen's tabs under the title, round the panel it is given, and
   * everything below the title is the Clients tab's panel. `other` is the
   * other tab's own content while that tab is the one shown, and is drawn in
   * the panel instead. Without it, the screen is as it always was.
   */
  tabs?: { strip: (panel: ReactNode) => ReactNode; other: ReactNode | null }
}

export function ClientsScreenView({ searchBox, tableArea, dialogs, tabs, ...s }: ClientsScreenViewProps): JSX.Element {
  const { view, search, query, filters, counts, searching, filtered, total, pagination } = s

  const columns: Array<Column<ClientListItem>> = [
    {
      id: 'name',
      header: 'Client',
      sortValue: s.orderValue,
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">{r.name}</span>
          {(r.matchedOn || r.tradingName) && <span className="block truncate text-xs text-fg-muted">{r.matchedOn ?? `Trading as ${r.tradingName}`}</span>}
        </span>
      )
    },
    { id: 'code', header: 'Code', width: '7.5rem', sortValue: s.orderValue, cell: (r) => <Reference className="text-[13px] text-fg-muted">{r.code}</Reference> },
    { id: 'type', header: 'Type', width: '10rem', hideBelow: 'lg', sortValue: s.orderValue, cell: (r) => <span className="text-fg-muted">{CLIENT_TYPE_LABELS[r.type]}</span> },
    {
      id: 'status',
      header: 'Status',
      width: '11rem',
      sortValue: s.orderValue,
      cell: (r) =>
        r.noLonger && !isNoLongerStatus(r.status) ? (
          <span className="flex flex-wrap gap-1">
            <StatusBadge status={r.status} size="sm" />
            <GlassBadge size="sm">{r.noLonger}</GlassBadge>
          </span>
        ) : (
          <StatusBadge status={r.status} size="sm" />
        )
    },
    { id: 'assignee', header: 'Looked after by', width: '12rem', hideBelow: 'md', sortValue: s.orderValue, cell: (r) => <PersonChip person={r.assignedTo} fallback="Unassigned" /> },
    { id: 'yearEnd', header: 'Year end', width: '7rem', hideBelow: 'xl', sortValue: s.orderValue, cell: (r) => <span className="tabular text-fg-muted">{formatYearEnd(r.yearEnd)}</span> }
  ]

  const tickedCount = s.ticked.size
  const segments = VIEWS.map((v) => ({ value: v, label: counts ? `${CLIENT_VIEW_LABELS[v]} · ${formatCount(counts[v])}` : CLIENT_VIEW_LABELS[v] }))

  /** The title, the header's line and its buttons, with whatever the header holds under them. */
  const title = (under?: ReactNode): JSX.Element => (
    <PageHeader
      title="Clients"
      icon={Users}
      subtitle={s.subtitle}
      actions={
        <>
          <GlassButton variant="ghost" icon={ClipboardList} onClick={s.openOnboardingGaps}>
            Onboarding gaps
          </GlassButton>
          {s.canImport && (
            <WriteButton icon={ClipboardPaste} onClick={s.startPasting}>
              Paste a list
            </WriteButton>
          )}
          <WriteButton variant="primary" icon={UserPlus} onClick={s.startAdding} data-testid="clients-add">
            Add a client
          </WriteButton>
        </>
      }
    >
      {under}
    </PageHeader>
  )
  /** The view switch, the search and the filters. */
  const controls = !s.nobodyYet && (
    <div className="flex flex-col gap-3" data-print="hide">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Which clients" value={view} onChange={s.setView} options={segments} />
        {/* Catches the keys the search box passes on (↓ into the list); the box itself is the control. */}
        <div className="min-w-[16rem] flex-1" role="presentation" onKeyDown={s.fromSearch}>
          <SearchInput ref={searchBox} value={search} onChange={s.setSearch} label="Search clients" placeholder="Name, other name, code, company number or reference" shortcut="/" />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {s.canAssign && (
          <>
            <FilterChip label="My clients" on={filters.assignee === 'me'} onToggle={(on) => s.setFilter('assignee', on ? 'me' : null)} />
            <FilterChip label="Unassigned" on={filters.assignee === 'unassigned'} onToggle={(on) => s.setFilter('assignee', on ? 'unassigned' : null)} />
          </>
        )}
        <Select size="sm" aria-label="Type of client" value={filters.type ?? ''} placeholder="Any type" options={TYPE_OPTIONS} onChange={(v) => s.setFilter('type', v || null)} className="w-40" />
        <Select size="sm" aria-label="Status" value={filters.status ?? ''} placeholder="Any status" options={STATUS_OPTIONS} onChange={(v) => s.setFilter('status', v || null)} className="w-40" />
        {s.canAssign && (
          <Select
            size="sm"
            aria-label="Looked after by"
            value={typeof filters.assignee === 'number' ? String(filters.assignee) : ''}
            placeholder="Anyone looking after"
            options={s.people.map((p) => ({ value: String(p.id), label: p.name }))}
            onChange={(v) => s.setFilter('assignee', v ? Number(v) : null)}
            className="w-48"
          />
        )}
        {s.services.length > 0 && (
          <Select
            size="sm"
            aria-label="Service"
            value={filters.service ?? ''}
            placeholder="Any service"
            options={s.services.map((sv) => ({ value: sv.key, label: `${sv.label} (${formatCount(sv.clients)})` }))}
            onChange={(v) => s.setFilter('service', v || null)}
            className="w-56"
          />
        )}
        {(filtered || searching) && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
            Clear the search and filters
          </GlassButton>
        )}
      </div>
      {view === 'current' && searching && counts && counts.no_longer > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-fg-muted">
          {plural(counts.no_longer, 'match', 'matches')} among no-longer clients.
          <GlassButton size="sm" variant="ghost" onClick={s.showEveryone}>
            Show everyone
          </GlassButton>
        </p>
      )}
    </div>
  )

  // Keyed, so the dialog open over the screen stays the same one when the screen changes shape under it: the first
  // client added turns the empty screen into the list before Add and open closes the dialog and opens their file, and a
  // dialog put back new there would lose what was typed and that last step (P4.19a).
  const dialogSlot = <Fragment key="dialogs">{dialogs}</Fragment>

  /** The screen round its content: as it always was, or, with tabs, the title, the strip, and the chosen tab's panel. */
  const page = (content: ReactNode): JSX.Element =>
    tabs ? (
      <>
        {title()}
        {tabs.strip(
          tabs.other ?? (
            <>
              {controls && <div className="mb-[var(--gap-section)]">{controls}</div>}
              {content}
            </>
          )
        )}
        {dialogSlot}
      </>
    ) : (
      <>
        {title(controls)}
        {content}
        {dialogSlot}
      </>
    )

  if (s.problem) {
    return page(<LoadProblem title="The client list couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />)
  }

  if (s.nobodyYet) {
    return page(<NoClientsYet canImport={s.canImport} partner={s.partner} staff={s.staff} onAdd={s.startAdding} onPaste={s.startPasting} onImport={s.openImport} />)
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
        searching || filtered ? <GlassButton onClick={s.clear}>Clear the search and filters</GlassButton> : view !== 'all' ? <GlassButton onClick={s.showEveryone}>Show everyone</GlassButton> : undefined
      }
    />
  )

  return page(
    <>
      <div ref={tableArea}>
        <GlassTable
          caption="Clients"
          columns={columns}
          rows={s.rows}
          rowKey={(r) => r.id}
          onRowClick={s.openClient}
          rowLabel={(r) => `Open ${r.name}`}
          sort={s.tableSort}
          onSortChange={s.onSort}
          selectedKeys={s.ticked}
          onSelectionChange={s.setTicked}
          loading={s.loading}
          empty={empty}
        />
      </div>

      {pagination && (
        <nav aria-label="Pages of clients" className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[13px] text-fg-muted" data-print="hide">
          <span className="tabular">
            {formatCount(pagination.from)}–{formatCount(pagination.to)} of {plural(total, 'client')}
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <Select size="sm" aria-label="Clients a page" value={String(s.pageSize)} options={PAGE_SIZES} onChange={(v) => s.setPageSize(Number(v))} className="w-32" />
            <GlassButton size="sm" variant="ghost" icon={ChevronLeft} disabled={pagination.page <= 1} onClick={s.previousPage}>
              Previous
            </GlassButton>
            <span className="tabular">
              Page {formatCount(pagination.page)} of {formatCount(pagination.pages)}
            </span>
            <GlassButton size="sm" variant="ghost" icon={ChevronRight} iconPosition="end" disabled={pagination.page >= pagination.pages} onClick={s.nextPage}>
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
            <GlassButton size="sm" variant="ghost" onClick={() => void s.tickAll()}>
              Tick all {formatCount(total)} matching
            </GlassButton>
          )}
          <span className="mx-1 hidden h-5 w-px bg-[color:var(--hairline)] sm:block" aria-hidden />
          {s.readOnly ? (
            <ReadOnlyNote what="assign clients or change their status" className="min-w-0 flex-1 py-2" />
          ) : (
            <>
              {s.canAssign && (
                <Select
                  size="sm"
                  aria-label="Give the ticked clients to"
                  value=""
                  placeholder="Assign to…"
                  options={[...s.people.map((p) => ({ value: String(p.id), label: p.name })), { value: 'none', label: 'Nobody' }]}
                  onChange={(v) => void s.bulkAssign(v)}
                  className="w-44"
                  disabled={s.assigning}
                />
              )}
              <Select
                size="sm"
                aria-label="Change the ticked clients’ status"
                value=""
                placeholder="Change status…"
                options={STATUS_OPTIONS}
                onChange={(v) => void s.bulkStatus(v)}
                className="w-44"
                disabled={s.changingStatus}
              />
            </>
          )}
          <GlassButton size="sm" variant="ghost" icon={X} className="ml-auto" onClick={s.untickAll}>
            Untick all
          </GlassButton>
        </div>
      )}

      {total > 0 && (
        <p className="mt-4 hidden flex-wrap items-center gap-2 text-xs text-fg-muted lg:flex" data-print="hide">
          <Kbd>/</Kbd> search · <Kbd keys={['↑', '↓']} /> move · <Kbd>Enter</Kbd> open · <Kbd>Space</Kbd> tick · <Kbd>N</Kbd> add a client
        </p>
      )}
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

function NoClientsYet({ canImport, partner, staff, onAdd, onPaste, onImport }: { canImport: boolean; partner: boolean; staff: boolean; onAdd: () => void; onPaste: () => void; onImport: () => void }): JSX.Element {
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
            <GlassButton variant="ghost" icon={FileSpreadsheet} onClick={onImport}>
              Import the workbook
            </GlassButton>
          )}
        </>
      }
    />
  )
}
