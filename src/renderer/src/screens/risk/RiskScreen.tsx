/**
 * Risk: every live client the person may see, ranked by what needs
 * attention — overdue deadlines, fees, AML, the engagement letter, the
 * 64-8, data issues and Companies House — scored out of 100. Every point
 * has a reason, and each reason opens where it is dealt with. Gaps across
 * the whole practice are shown once. Staff see their own clients. Owned by
 * the analytics domain.
 */
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, CircleCheck, FileDown, Info, SearchX, ShieldAlert, ShieldCheck, ShieldQuestion, TriangleAlert, X } from 'lucide-react'
import { RISK_BAND_LABELS, RISK_BAND_TONES, RISK_BANDS, RISK_POINTS, RISK_THRESHOLDS, type ClientRisk, type RiskBand, type RiskTarget } from '@shared/contracts/analytics'
import { Checkbox, EmptyState, GlassBadge, GlassButton, GlassCard, GlassPanel, LoadProblem, PageHeader, Reference, SearchInput, Select, StatTile, toast } from '@renderer/components/ui'
import { Banner } from '@renderer/components/system/Banner'
import { errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import type { RouteId } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { filterRisks, unchecked, type RiskWhose } from './words'

const FIRST_ROWS = 100
const BAND_ICONS = { high: ShieldAlert, medium: TriangleAlert, low: ShieldQuestion, clear: ShieldCheck } as const
const BAR_TONE: Record<RiskBand, string> = { high: 'bg-danger', medium: 'bg-warning', low: 'bg-info', clear: 'bg-success' }

const open = (t: RiskTarget): void => navigate(t.route as RouteId, t.params)

function BandBadge({ band }: { band: RiskBand }): JSX.Element {
  return (
    <GlassBadge tone={RISK_BAND_TONES[band]} size="sm" dot>
      {RISK_BAND_LABELS[band]}
    </GlassBadge>
  )
}

function RiskRow({ r, expanded, onToggle }: { r: ClientRisk; expanded: boolean; onToggle: () => void }): JSX.Element {
  const top = r.reasons.slice(0, 2)
  const detailId = `risk-reasons-${r.client.id}`
  return (
    <li className="py-3" data-testid="risk-row">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={detailId}
          aria-label={`${expanded ? 'Hide' : 'Show'} every reason for ${r.client.name}`}
          className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus', r.reasons.length === 0 && 'invisible')}
          disabled={r.reasons.length === 0}
        >
          {expanded ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
        </button>
        <div className="flex w-28 shrink-0 items-center gap-2" title={`Score ${r.score} of 100`}>
          <span className="w-7 text-right text-sm font-medium tabular text-fg">{r.score}</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-sunken" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.score} aria-label={`Risk score for ${r.client.name}`}>
            <span className={cx('block h-full rounded-full', BAR_TONE[r.band])} style={{ width: `${Math.max(r.score > 0 ? 4 : 0, r.score)}%` }} />
          </span>
        </div>
        <span className="w-28 shrink-0">
          <BandBadge band={r.band} />
        </span>
        <button type="button" className="min-w-0 w-64 shrink-0 truncate rounded text-left text-sm font-medium text-fg hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" onClick={() => navigate('clientFile', { clientId: r.client.id })} title={`${r.client.name} (${r.client.code})`}>
          {r.client.name} <Reference className="ml-1 text-xs font-normal text-fg-muted">{r.client.code}</Reference>
        </button>
        <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {top.map((f) => (
            <GlassBadge key={f.code} tone="neutral" size="sm" className="max-w-[20rem] truncate" title={f.label}>
              {f.label}
            </GlassBadge>
          ))}
          {r.reasons.length > top.length && <span className="self-center text-xs text-fg-muted">+{r.reasons.length - top.length} more</span>}
          {r.reasons.length === 0 && <span className="self-center text-xs text-fg-muted">Nothing found</span>}
        </span>
        <span className="w-32 truncate text-right text-xs text-fg-muted" title={r.assignee?.name ?? 'Nobody yet'}>
          {r.assignee?.name ?? 'Nobody yet'}
        </span>
      </div>
      <div id={detailId} hidden={!expanded}>
        {expanded && (
          <ul className="hairline ml-11 mt-3 space-y-1.5 border-l pl-4">
            {r.reasons.map((f) => (
              <li key={f.code} className="flex flex-wrap items-center gap-3 text-sm">
                <span className="w-9 text-right text-xs tabular text-fg-muted">+{f.points}</span>
                <span className="min-w-0 flex-1 text-fg">{f.label}</span>
                {f.target && (
                  <GlassButton size="sm" variant="ghost" onClick={() => open(f.target as RiskTarget)}>
                    {f.target.label}
                  </GlassButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  )
}

export default function RiskScreen(): JSX.Element {
  const actor = useActor()
  const report = useApiQuery('risk.report', undefined)
  const exportCsv = useApiMutation('risk.exportCsv')
  const [band, setBand] = useState<RiskBand | 'all'>('all')
  const [whose, setWhose] = useState<RiskWhose>('everyone')
  const [reason, setReason] = useState('all')
  const [search, setSearch] = useState('')
  const [showClear, setShowClear] = useState(false)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [all, setAll] = useState(false)
  const [howOpen, setHowOpen] = useState(false)
  const query = useDebounced(search.trim(), 150)
  const data = report.data
  const staff = actor?.role === 'staff'

  const shown = useMemo(() => (data ? filterRisks(data.rows, { band, whose, reason, search: query, me: actor?.id ?? null, showClear }) : []), [data, band, whose, reason, query, actor?.id, showClear])
  const filtered = band !== 'all' || whose !== 'everyone' || reason !== 'all' || query !== ''
  const clear = (): void => {
    setBand('all')
    setWhose('everyone')
    setReason('all')
    setSearch('')
  }
  const toggle = (id: number): void =>
    setExpanded((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const save = (): void =>
    exportCsv.mutate(undefined, {
      onSuccess: (r) => {
        if (r.saved) toast.success(`Saved ${plural(r.clients, 'client')} as CSV`, { description: r.path ?? undefined, durationMs: 9000 })
      },
      onError: (e) => toast.error('The risk list couldn’t be saved', { description: errorMessage(e) })
    })

  const subtitle = data ? (data.rows.length === 0 ? 'Every client scored from reasons that can each be checked and opened' : `${plural(data.rows.length, 'client')} scored · ${formatCount(data.counts.high)} high, ${formatCount(data.counts.medium)} medium`) : 'Clients ranked by risk, with the reasons'
  const header = (
    <PageHeader
      title="Risk"
      icon={ShieldAlert}
      subtitle={subtitle}
      actions={
        <GlassButton variant="secondary" icon={FileDown} loading={exportCsv.isPending} disabled={!data || data.rows.length === 0} onClick={save} data-print="hide">
          Save as CSV…
        </GlassButton>
      }
    />
  )

  if (report.isError && !data) {
    return (
      <>
        {header}
        <LoadProblem title="The risk list couldn’t be worked out" error={report.error} onRetry={() => void report.refetch()} retrying={report.isFetching} />
      </>
    )
  }

  const tiles = (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-print="hide">
      {RISK_BANDS.map((b) => (
        <StatTile
          key={b}
          label={b === 'clear' ? 'Nothing found' : `${RISK_BAND_LABELS[b]} risk`}
          value={formatCount(data?.counts[b] ?? 0, '0')}
          hint={b === 'high' ? `${RISK_THRESHOLDS.high} points and over` : b === 'medium' ? `${RISK_THRESHOLDS.medium} to ${RISK_THRESHOLDS.high - 1} points` : b === 'low' ? `Under ${RISK_THRESHOLDS.medium} points` : 'No reason applies'}
          icon={BAND_ICONS[b]}
          tone={(data?.counts[b] ?? 0) > 0 ? RISK_BAND_TONES[b] : 'neutral'}
          loading={!data}
          onClick={() => {
            setBand(band === b ? 'all' : b)
            if (b === 'clear') setShowClear(true)
          }}
          className={band === b ? 'ring-1 ring-accent/45' : undefined}
        />
      ))}
    </div>
  )

  if (data && data.rows.length === 0) {
    return (
      <>
        {header}
        {tiles}
        <EmptyState icon={ShieldCheck} tone="success" title={staff ? 'No clients are assigned to you yet' : 'No clients yet'} body={staff ? 'Risk scores the clients you look after. A manager or a partner assigns them in Clients.' : 'Risk scores every current client from overdue deadlines, fees, AML, the engagement letter, agent authorisations, data issues and Companies House. Add clients and their scores appear here.'} action={<GlassButton variant="primary" onClick={() => navigate('clients')}>Open Clients</GlassButton>} />
      </>
    )
  }

  return (
    <>
      {header}
      <div className="flex flex-col gap-[var(--gap-section)]">
        {tiles}

        {data && data.practiceGaps.length > 0 && (
          <Banner
            tone="warning"
            icon={Info}
            label="Practice-wide gaps"
            title="Not recorded for nearly every client"
            body={
              <ul className="mt-1 space-y-1">
                {data.practiceGaps.map((g) => (
                  <li key={g.code} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>{g.text}</span>
                    <GlassButton size="sm" variant="ghost" onClick={() => open(g.target)}>
                      {g.target.label}
                    </GlassButton>
                  </li>
                ))}
                <li className="text-xs text-fg-subtle">Each counts a few points towards every client’s score, so recording them brings every score down.</li>
              </ul>
            }
            testId="risk-practice-gaps"
          />
        )}

        <div className="flex flex-wrap items-center gap-3" data-print="hide">
          <div className="min-w-[16rem] flex-1">
            <SearchInput value={search} onChange={setSearch} label="Search clients" placeholder="A client’s name or code" />
          </div>
          <Select
            size="sm"
            aria-label="Whose clients"
            value={whose}
            onChange={setWhose}
            options={[
              { value: 'everyone' as RiskWhose, label: staff ? 'All my clients' : 'Everyone’s' },
              ...(staff ? [] : [{ value: 'mine' as RiskWhose, label: 'Mine' }, { value: 'unassigned' as RiskWhose, label: 'Nobody’s yet' }]),
              ...(data?.people ?? []).filter((p) => p.id !== actor?.id).map((p) => ({ value: `person:${p.id}` as RiskWhose, label: p.name }))
            ]}
            className="w-52"
          />
          <Select size="sm" aria-label="Reason" value={reason} onChange={setReason} options={[{ value: 'all', label: 'Any reason' }, ...(data?.reasons ?? []).map((r) => ({ value: r.code, label: `${r.label} (${formatCount(r.clients)})` }))]} className="w-72" />
          {band === 'all' && <Checkbox checked={showClear} onChange={setShowClear} label={`Show clients with nothing found (${formatCount(data?.counts.clear ?? 0)})`} />}
          {filtered && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
              Clear
            </GlassButton>
          )}
        </div>

        <GlassPanel padding="sm" className="px-5" data-testid="risk-list">
          {!data ? (
            <ul className="divide-y divide-line/60" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <li key={i} className="h-12 animate-pulse" />
              ))}
            </ul>
          ) : shown.length === 0 ? (
            <EmptyState size="sm" icon={filtered ? SearchX : CircleCheck} tone={filtered ? 'accent' : 'success'} title={filtered ? 'Nothing matches' : 'Nothing found for any client'} body={filtered ? 'No client matches the search and filters.' : 'No reason applies to any client just now.'} action={filtered ? <GlassButton onClick={clear}>Clear the search and filters</GlassButton> : <GlassButton onClick={() => setShowClear(true)}>Show every client</GlassButton>} />
          ) : (
            <>
              <ul className="divide-y divide-line/60">
                {(all ? shown : shown.slice(0, FIRST_ROWS)).map((r) => (
                  <RiskRow key={r.client.id} r={r} expanded={expanded.has(r.client.id)} onToggle={() => toggle(r.client.id)} />
                ))}
              </ul>
              {!all && shown.length > FIRST_ROWS && (
                <div className="py-3">
                  <GlassButton size="sm" onClick={() => setAll(true)}>
                    Show all {formatCount(shown.length)}
                  </GlassButton>
                </div>
              )}
            </>
          )}
        </GlassPanel>

        {/* The card's header centres its title on the Show button in both states, so nothing moves on a click; collapsed, it drops its bottom margin, which only spaces it from a body. */}
        <GlassCard as="section" padding="sm" className={cx('[&>header]:items-center', !howOpen && '[&>header]:mb-0')} title="How the score works" headingLevel={2} actions={<GlassButton size="sm" variant="ghost" aria-expanded={howOpen} aria-controls="risk-how" onClick={() => setHowOpen((v) => !v)}>{howOpen ? 'Hide' : 'Show'}</GlassButton>}>
          <div id="risk-how" hidden={!howOpen} className="max-w-3xl space-y-2 text-sm text-fg-muted">
            <p>
              Each reason adds points; the score is their total, up to 100. High is {RISK_THRESHOLDS.high} or more, medium {RISK_THRESHOLDS.medium} to {RISK_THRESHOLDS.high - 1}, low below {RISK_THRESHOLDS.medium}. Missing paperwork alone keeps a client low; overdue filings, Companies House red flags and unpaid fees move it up.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>
                Overdue deadlines: {RISK_POINTS.overdueFirst} for the first and {RISK_POINTS.overdueMore} for each more, up to {RISK_POINTS.overdueCap}; {RISK_POINTS.overdueLong} more when one is over 90 days late.
              </li>
              <li>
                Companies House: strike-off proposed {RISK_POINTS.strikeOff}; a status other than active (liquidation, administration and the like) {RISK_POINTS.companyStatus}; accounts overdue there {RISK_POINTS.chAccountsOverdue}; confirmation statement overdue {RISK_POINTS.chConfirmationOverdue}.
              </li>
              <li>
                Fees overdue {RISK_POINTS.feesOverdue}; {RISK_POINTS.feesLong} more when some are over 90 days.
              </li>
              <li>
                AML: no check {RISK_POINTS.amlMissing}; due diligence not complete {RISK_POINTS.amlIncomplete}; review overdue {RISK_POINTS.amlReview}; high risk {RISK_POINTS.highRisk}.
              </li>
              <li>No engagement letter recorded {RISK_POINTS.engagementLetter}.</li>
              <li>
                Agent authorisations: none recorded {RISK_POINTS.noAuthorisation}; one expired or a request lapsed {RISK_POINTS.authorisationExpired}; one expiring within 30 days {RISK_POINTS.authorisationExpiring}.
              </li>
              <li>
                Open data issues: {RISK_POINTS.issueError} for each marked error, {RISK_POINTS.issueWarning} for each warning, up to {RISK_POINTS.issuesCap}.
              </li>
            </ul>
            {data && unchecked(data.sources).length > 0 && <p>Not checked yet on this copy: {unchecked(data.sources).join('; ')}. The scores fill in as those parts of the app are set up.</p>}
          </div>
        </GlassCard>
      </div>
    </>
  )
}
