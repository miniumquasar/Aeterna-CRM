/**
 * The AML tab of HMRC & AML: every client with its AML standing, reviews
 * overdue first, then due soon, then those with no check yet; tiles for
 * what needs doing, chips with counts, filters by risk and person, and a
 * search; a row opens the client's AML tab; Record a check. Owned by the
 * aml domain.
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { CalendarClock, Plus, SearchX, ShieldAlert, ShieldCheck, ShieldQuestion, TriangleAlert, Users, X } from 'lucide-react'
import { AML_LIST_FILTERS, AML_LIST_FILTER_LABELS, ID_EVIDENCE_LABELS, RISK_LEVELS, RISK_LEVEL_LABELS, type AmlClientRow, type AmlListFilter, type RiskLevel } from '@shared/contracts/aml'
import { EmptyState, GlassBadge, GlassButton, GlassTable, LoadProblem, Reference, SearchInput, Segmented, Select, StatTile, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'
import { AmlCheckDialog } from '@renderer/screens/aml/AmlCheckDialog'
import { AmlStateBadge, ReviewCell, RiskBadge, ScreeningBadge } from '@renderer/screens/aml/kit'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { Chip } from './kit'

type View = 'current' | 'no_longer' | 'all'
const VIEW_OPTIONS = [
  { value: 'current' as View, label: 'Current clients' },
  { value: 'no_longer' as View, label: 'No longer clients' },
  { value: 'all' as View, label: 'Everyone' }
]
const RISK_OPTIONS = RISK_LEVELS.map((r) => ({ value: r, label: `${RISK_LEVEL_LABELS[r]} risk` }))

export default function AmlTab(): JSX.Element {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<AmlListFilter>('all')
  const [risk, setRisk] = useState<RiskLevel | ''>('')
  const [person, setPerson] = useState('')
  const [view, setView] = useState<View>('current')
  const [open, setOpen] = useState<{ client: { id: number; name: string; code: string } | null } | null>(null)
  const query = useDebounced(search.trim(), 150)
  const assignee = person === '' ? null : person === 'me' || person === 'unassigned' ? person : Number(person)
  const list = useApiQuery('aml.list', { search: query, filter, risk: risk || null, assignee, view }, { placeholderData: keepPreviousData })
  const data = list.data
  const filtered = query !== '' || filter !== 'all' || risk !== '' || person !== '' || view !== 'current'
  const clear = (): void => {
    setSearch('')
    setFilter('all')
    setRisk('')
    setPerson('')
    setView('current')
  }
  const toggle = (f: AmlListFilter): void => setFilter((current) => (current === f ? 'all' : f))

  const columns: Array<Column<AmlClientRow>> = [
    {
      id: 'client',
      header: 'Client',
      sortValue: (r) => r.client.name,
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">{r.client.name}</span>
          <span className="block truncate text-xs text-fg-muted">
            <Reference>{r.client.code}</Reference>
            {r.client.noLonger ? ` · ${r.client.noLonger}` : ''}
          </span>
        </span>
      )
    },
    { id: 'standing', header: 'Standing', width: '10rem', sortValue: (r) => r.standing.label, cell: (r) => <AmlStateBadge state={r.standing.state} /> },
    { id: 'risk', header: 'Risk', width: '8.5rem', sortValue: (r) => r.standing.riskLevel ?? null, cell: (r) => <RiskBadge risk={r.standing.riskLevel} /> },
    {
      id: 'last',
      header: 'Last check',
      width: '13rem',
      hideBelow: 'lg',
      sortValue: (r) => r.latest?.checkedOn ?? null,
      cell: (r) =>
        r.latest ? (
          <span className="block min-w-0">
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
      width: '10rem',
      sortValue: (r) => r.standing.reviewDueOn ?? null,
      cell: (r) => <ReviewCell reviewDueOn={r.standing.reviewDueOn} today={data?.today ?? ''} muted={r.standing.state === 'retained'} />
    },
    {
      id: 'screening',
      header: 'Screening',
      width: '10rem',
      hideBelow: 'xl',
      cell: (r) => (r.latest ? <ScreeningBadge pep={r.latest.pepOutcome} sanctions={r.latest.sanctionsOutcome} /> : <span className="text-fg-subtle">—</span>)
    },
    {
      id: 'evidence',
      header: 'ID evidence',
      width: '12rem',
      hideBelow: 'xl',
      cell: (r) =>
        r.latest?.idType ? (
          <span className="block min-w-0">
            <span className="block truncate text-fg">{ID_EVIDENCE_LABELS[r.latest.idType]}</span>
            {r.latest.idExpiresOn && (
              <span className={r.latest.idExpired ? 'block text-xs font-medium text-danger' : 'block text-xs text-fg-muted'}>
                {r.latest.idExpired ? 'Expired' : 'Expires'} {formatDate(r.latest.idExpiresOn)}
              </span>
            )}
          </span>
        ) : (
          <span className="text-fg-subtle">—</span>
        )
    },
    { id: 'assignee', header: 'Looked after by', width: '11rem', hideBelow: 'xl', sortValue: (r) => r.assignee?.name ?? null, cell: (r) => <PersonChip person={r.assignee} /> }
  ]

  const dialog = open && <AmlCheckDialog check={null} client={open.client} onClose={() => setOpen(null)} />
  const recordButton = (
    <WriteButton variant="primary" icon={Plus} onClick={() => setOpen({ client: null })} data-testid="aml-record">
      Record a check
    </WriteButton>
  )

  if (list.isError && !data) {
    return (
      <>
        <LoadProblem title="The AML list couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
        {dialog}
      </>
    )
  }

  if (data && data.total === 0 && !filtered) {
    return (
      <>
        <EmptyState
          icon={ShieldCheck}
          title="No clients to check yet"
          body="Once clients are added, each one appears here with its AML standing: customer due diligence, the risk level and when the next review falls due."
          action={
            <GlassButton icon={Users} onClick={() => navigate('clients')}>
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
      onClick={() => toggle(key)}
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
          <SearchInput value={search} onChange={setSearch} label="Search clients" placeholder="A client’s name or code" />
        </div>
        <Segmented label="Which clients" value={view} onChange={setView} options={VIEW_OPTIONS} size="sm" />
        {recordButton}
      </div>
      <div className="flex flex-wrap items-center gap-2" data-print="hide">
        {AML_LIST_FILTERS.filter((k) => k !== 'all').map((k) => (
          <Chip key={k} label={AML_LIST_FILTER_LABELS[k]} count={f?.[k]} on={filter === k} onToggle={() => toggle(k)} />
        ))}
        <Select size="sm" aria-label="Risk level" value={risk} placeholder="Any risk" options={RISK_OPTIONS} onChange={setRisk} className="w-40" />
        <Select
          size="sm"
          aria-label="Looked after by"
          value={person}
          placeholder="Anyone"
          options={[
            { value: 'me', label: `My clients${data ? ` (${formatCount(data.facets.mine)})` : ''}` },
            { value: 'unassigned', label: `Unassigned${data ? ` (${formatCount(data.facets.unassigned)})` : ''}` },
            ...(data?.facets.people ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${formatCount(p.count)})` }))
          ]}
          onChange={setPerson}
          className="w-52"
        />
        {filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
            Clear
          </GlassButton>
        )}
      </div>
      <GlassTable
        caption="Clients and their AML standing"
        columns={columns}
        rows={data?.rows ?? []}
        rowKey={(r) => r.client.id}
        onRowClick={(r) => navigate('clientFile', { clientId: r.client.id, tab: 'aml' })}
        rowLabel={(r) => `Open the AML tab of ${r.client.name}: ${r.standing.label.toLowerCase()}`}
        initialSort={null}
        loading={list.isPending}
        empty={<EmptyState size="sm" icon={SearchX} title="Nothing matches" body="No client matches the search and filters." action={<GlassButton onClick={clear}>Clear the search and filters</GlassButton>} />}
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
