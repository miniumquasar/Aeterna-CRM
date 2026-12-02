/**
 * The Data explorer, drawn: the header, the registers by domain down the
 * side (each with its count of rows, the open one marked), and the open
 * register as a card with its search, the client it is narrowed to (with a
 * way to show every client's rows), the count of rows shown, Copy this page,
 * the table (sealed values only as held, a client's id opening their file)
 * and Previous and Next; or the load problems, the loading states and the
 * empty states. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useDataExplorer(). Owned by the
 * import domain.
 */
import { ChevronLeft, ChevronRight, Copy, Database, Search, X } from 'lucide-react'
import type { RegisterCatalogue, RegisterColumn, RegisterValue } from '@shared/contracts/import'
import { Amount, GlassBadge, GlassButton, GlassCard, GlassTable, Loading, LoadProblem, PageHeader, SearchInput, type Column } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatDate, formatDateTime, plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { n } from '@renderer/screens/import/kit'
import type { DataExplorerState, ExplorerRegister, ExplorerRow } from './useDataExplorer'

function Cell({ value, column, onOpenClient }: { value: RegisterValue; column: RegisterColumn; onOpenClient?: (id: number) => void }): JSX.Element {
  if (value === null) return <span className="text-fg-subtle">—</span>
  if (onOpenClient && typeof value === 'number') {
    return (
      <button type="button" className="ref-figures rounded text-accent-text underline-offset-2 hover:underline" onClick={() => onOpenClient(value)}>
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

export function DataExplorerView(s: DataExplorerState): JSX.Element {
  const { catalogue, catalogueProblem, register, registerProblem } = s
  return (
    <>
      <PageHeader title="Data explorer" subtitle="Every register, searchable and sortable" icon={Database} />
      {catalogueProblem ? (
        <LoadProblem title="The list of registers couldn’t be read" error={catalogueProblem.error} onRetry={catalogueProblem.retry} retrying={catalogueProblem.retrying} />
      ) : !catalogue ? (
        <Loading label="Reading the registers…" />
      ) : catalogue.domains.length === 0 ? (
        <QuietEmpty icon={Database} title="No registers to show" body="Nothing here can be browsed with your access." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <Registers catalogue={catalogue} current={s.table} onChoose={s.choose} />
          <div className="min-w-0">
            {registerProblem ? (
              <LoadProblem title="The register couldn’t be read" error={registerProblem.error} onRetry={registerProblem.retry} retrying={registerProblem.retrying} />
            ) : !register ? (
              <Loading label="Reading the register…" />
            ) : (
              <Register register={register} s={s} />
            )}
          </div>
        </div>
      )}
    </>
  )
}

function Registers({ catalogue, current, onChoose }: { catalogue: RegisterCatalogue; current: string | null; onChoose: (table: string) => void }): JSX.Element {
  return (
    <nav aria-label="Registers" className="flex flex-col gap-5 lg:sticky lg:top-0 lg:max-h-[calc(100vh-8rem)] lg:-m-1 lg:overflow-y-auto lg:p-1" data-print="hide">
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
                    'flex w-full items-baseline justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm',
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

function Register({ register, s }: { register: ExplorerRegister; s: DataExplorerState }): JSX.Element {
  const { page, rows, from, to } = register
  const { search, offset, clientId } = s
  const columns: Array<Column<ExplorerRow>> = page.columns.map((c, j) => ({
    id: c.name,
    header: c.label,
    align: c.treatment === 'money' ? 'end' : 'start',
    cell: (r) => <Cell value={r.cells[j]} column={c} onOpenClient={c.name === page.clientColumn ? s.openClient : undefined} />,
    ...(c.sortable ? { sortValue: () => null } : {})
  }))
  return (
    <GlassCard
      title={page.label}
      subtitle={`${page.description} One row per ${page.grain}.`}
      padding="sm"
      actions={
        <GlassButton size="sm" icon={Copy} onClick={s.copyPage} disabled={page.rows.length === 0} data-print="hide">
          Copy this page
        </GlassButton>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3 px-2" data-print="hide">
        <SearchInput value={search} onChange={s.setSearch} label={`Search ${page.label.toLowerCase()}`} placeholder="Search this register" size="sm" className="w-full max-w-sm" />
        {clientId !== null && (
          <span className="hairline flex items-center gap-2 rounded-full border px-3 py-1 text-xs text-fg">
            {page.client ? `${page.client.name} (${page.client.code})` : `Client ${clientId}`}
            <button type="button" className="rounded-full text-fg-muted hover:text-fg" onClick={s.clearClient} aria-label="Show every client’s rows">
              <X size={13} aria-hidden />
            </button>
          </span>
        )}
        <span className="tabular ml-auto text-xs text-fg-muted" aria-live="polite">
          {s.fetching ? 'Reading…' : page.total === 0 ? 'No rows' : `Rows ${n(from)}–${n(to)} of ${n(page.total)}`}
        </span>
      </div>
      <GlassTable
        caption={page.label}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.i}
        sort={s.sort}
        onSortChange={s.setSort}
        maxHeight="32rem"
        dense
        empty={<QuietEmpty icon={Search} title={search ? 'Nothing matches that search' : 'No rows yet'} body={search ? 'Try fewer words, or a code or reference.' : `Rows appear here as ${page.label.toLowerCase()} are added on the screens that own them.`} />}
      />
      {page.total > page.limit && (
        <div className="mt-3 flex items-center justify-end gap-2 px-2" data-print="hide">
          <GlassButton size="sm" variant="ghost" icon={ChevronLeft} disabled={offset === 0} onClick={() => s.setOffset(Math.max(0, offset - page.limit))}>
            Previous
          </GlassButton>
          <GlassButton size="sm" variant="ghost" icon={ChevronRight} iconPosition="end" disabled={offset + page.limit >= page.total} onClick={() => s.setOffset(offset + page.limit)}>
            Next
          </GlassButton>
        </div>
      )}
    </GlassCard>
  )
}
