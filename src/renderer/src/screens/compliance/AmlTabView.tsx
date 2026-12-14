/**
 * The AML screen's list, drawn: tiles for what needs doing (each narrowing
 * the list like its chip), the search, which clients and Record a check;
 * the chips with their counts, the risk level, who looks after them and
 * Clear; every client with its AML standing, a row opening the client's AML
 * tab, with the no-match state; how many are shown; the problem with Try
 * again, and the state that says what to do when there are no clients yet.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useAmlTab(), and the container fills the slot
 * for Record a check's dialog. Owned by the aml domain.
 */
import type { ReactNode } from 'react'
import { CalendarClock, Plus, SearchX, ShieldAlert, ShieldCheck, ShieldQuestion, TriangleAlert, Users, X } from 'lucide-react'
import type { AmlClientRow } from '@shared/contracts/aml'
import type { AmlListFilter } from '@shared/domain/aml'
import { EmptyState, GlassBadge, GlassButton, GlassTable, LoadProblem, Reference, SearchInput, Segmented, Select, StatTile, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { AmlStateBadge, ReviewCell, RiskBadge, ScreeningBadge } from '@renderer/screens/aml/kit'
import { Chip } from './kit'
import type { AmlTabState } from './useAmlTab'

export interface AmlTabViewProps extends AmlTabState {
  /** Record a check's dialog while it is open, filled by the container. */
  dialog: ReactNode
}

export function AmlTabView({ dialog, ...s }: AmlTabViewProps): JSX.Element {
  const { data, filter } = s

  const columns: Array<Column<AmlClientRow>> = [
    {
      id: 'client',
      header: 'Client',
      sortValue: (r) => r.client.name,
      cell: (r) => (
        <span className="block min-w-0 max-w-[18rem]">
          <span className="block truncate font-medium text-fg">{r.client.name}</span>
          <span className="block truncate text-xs text-fg-muted">
            <Reference>{r.client.code}</Reference>
            {r.client.noLonger ? ` · ${r.client.noLonger}` : r.assignee ? ` · ${r.assignee.name}` : ' · Nobody looks after them yet'}
          </span>
        </span>
      )
    },
    {
      id: 'standing',
      header: 'Standing',
      width: '10rem',
      sortValue: (r) => r.standing.label,
      cell: (r) => (
        <span className="block min-w-0">
          <AmlStateBadge state={r.standing.state} />
          {r.latest?.idExpired && r.standing.state !== 'retained' && <span className="mt-1 block text-xs font-medium text-danger">ID evidence expired {formatDate(r.latest.idExpiresOn)}</span>}
        </span>
      )
    },
    { id: 'risk', header: 'Risk', width: '7.5rem', sortValue: (r) => r.standing.riskLevel ?? null, cell: (r) => <RiskBadge risk={r.standing.riskLevel} /> },
    {
      id: 'last',
      header: 'Last check',
      width: '10rem',
      hideBelow: 'lg',
      sortValue: (r) => r.latest?.checkedOn ?? null,
      cell: (r) =>
        r.latest ? (
          <span className="block min-w-0 max-w-[10rem]">
            <span className="tabular block text-fg">{formatDate(r.latest.checkedOn)}</span>
            <span className="block truncate text-xs text-fg-muted">
              {r.latest.kindLabel}
              {r.latest.checkedBy ? ` · ${r.latest.checkedBy.name}` : ''}
            </span>
          </span>
        ) : (
          <span className="text-fg-subtle">None yet</span>
        )
    },
    {
      id: 'review',
      header: 'Review due',
      width: '11rem',
      sortValue: (r) => r.standing.reviewDueOn ?? null,
      cell: (r) => <ReviewCell reviewDueOn={r.standing.reviewDueOn} today={data?.today ?? ''} muted={r.standing.state === 'retained'} />
    },
    {
      id: 'screening',
      header: 'Screening',
      width: '9rem',
      hideBelow: 'lg',
      cell: (r) => (r.latest ? <ScreeningBadge pep={r.latest.pepOutcome} sanctions={r.latest.sanctionsOutcome} /> : <span className="text-fg-subtle">—</span>)
    }
  ]

  const recordButton = (
    <WriteButton variant="primary" icon={Plus} onClick={s.openRecord} data-testid="aml-record">
      Record a check
    </WriteButton>
  )

  if (s.problem) {
    return (
      <>
        <LoadProblem title="The AML list couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
        {dialog}
      </>
    )
  }

  if (s.noClients) {
    return (
      <>
        <EmptyState
          icon={ShieldCheck}
          title="No clients to check yet"
          body="Once clients are added, each one appears here with its AML standing: customer due diligence, the risk level and when the next review falls due."
          action={
            <GlassButton icon={Users} onClick={s.openClients}>
              Open Clients
            </GlassButton>
          }
        />
        {dialog}
      </>
    )
  }

  const f = data?.facets.filters
  const tile = (key: AmlListFilter, label: string, icon: typeof ShieldAlert, tone: 'danger' | 'warning' | 'neutral' | 'success', hint: string): JSX.Element => (
    <StatTile
      label={label}
      value={formatCount(f?.[key] ?? 0, '0')}
      hint={hint}
      icon={icon}
      tone={(f?.[key] ?? 0) > 0 ? tone : 'neutral'}
      loading={!data}
      onClick={() => s.toggleFilter(key)}
      className={filter === key ? 'ring-1 ring-accent/45' : undefined}
    />
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-print="hide">
        {tile('overdue', 'Reviews overdue', ShieldAlert, 'danger', 'Past the review date')}
        {tile('due', 'Reviews due', CalendarClock, 'warning', 'Overdue or within 30 days')}
        {tile('none', 'No check yet', ShieldQuestion, 'warning', 'Customer due diligence to do')}
        {tile('high', 'High risk', TriangleAlert, 'danger', 'Reviewed every 12 months')}
      </div>
      <div className="flex flex-wrap items-center gap-3" data-print="hide">
        <div className="min-w-[16rem] flex-1">
          <SearchInput value={s.search} onChange={s.setSearch} label="Search clients" placeholder="A client’s name or code" />
        </div>
        <Segmented label="Which clients" value={s.view} onChange={s.setView} options={s.viewOptions} size="sm" />
        {recordButton}
      </div>
      <div className="flex flex-wrap items-center gap-2" data-print="hide">
        {s.chips.map((c) => (
          <Chip key={c.filter} label={c.label} count={f?.[c.filter]} on={filter === c.filter} onToggle={() => s.toggleFilter(c.filter)} />
        ))}
        <Select size="sm" aria-label="Risk level" value={s.risk} placeholder="Any risk" options={s.riskOptions} onChange={s.setRisk} className="w-40" />
        <Select size="sm" aria-label="Looked after by" value={s.person} placeholder="Anyone" options={s.personOptions} onChange={s.setPerson} className="w-52" />
        {s.filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
            Clear
          </GlassButton>
        )}
      </div>
      <GlassTable
        caption="Clients and their AML standing"
        columns={columns}
        rows={data?.rows ?? []}
        rowKey={(r) => r.client.id}
        onRowClick={(r) => s.openClient(r.client.id)}
        rowLabel={(r) => `Open the AML tab of ${r.client.name}: ${r.standing.label.toLowerCase()}`}
        initialSort={null}
        loading={s.loading}
        empty={<EmptyState size="sm" icon={SearchX} title="Nothing matches" body="No client matches the search and filters." action={<GlassButton onClick={s.clear}>Clear the search and filters</GlassButton>} />}
      />
      {data && data.total > data.rows.length && (
        <p className="text-[13px] text-fg-muted">
          Showing the first {formatCount(data.rows.length)} of {plural(data.total, 'client')}. Narrow the list with the search or the filters.
        </p>
      )}
      {data && data.total > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-fg-muted">
          <GlassBadge tone="neutral" size="sm">
            {plural(data.total, 'client')}
          </GlassBadge>
          AML records are kept for five years after a relationship ends; clients the practice no longer acts for are under “No longer clients”.
        </p>
      )}
      {dialog}
    </div>
  )
}
