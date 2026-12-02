/**
 * Risk, drawn: the header with its line and Save as CSV…, the four band
 * tiles (each narrowing the list to its band), the practice-wide gaps, the
 * search with Whose clients, Reason, the clients with nothing found and
 * Clear, the list (each row's score, band, client, top reasons and who looks
 * after them, opened to every reason with where each is dealt with), Show
 * all, and How the score works; or the screen's load problem, or the empty
 * state when there are no clients to score. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useRiskScreen(). Owned by the analytics domain.
 */
import { ChevronDown, ChevronRight, CircleCheck, FileDown, Info, SearchX, ShieldAlert, ShieldCheck, ShieldQuestion, TriangleAlert, X } from 'lucide-react'
import { RISK_BAND_LABELS, RISK_BAND_TONES, RISK_BANDS, RISK_POINTS, type ClientRisk, type RiskBand, type RiskTarget } from '@shared/contracts/analytics'
import { RISK_THRESHOLDS } from '@shared/domain/risk'
import { Checkbox, EmptyState, GlassBadge, GlassButton, GlassCard, GlassPanel, LoadProblem, PageHeader, Reference, SearchInput, Select, StatTile } from '@renderer/components/ui'
import { Banner } from '@renderer/components/system/Banner'
import { cx } from '@renderer/lib/cx'
import { formatCount } from '@renderer/lib/format'
import type { RiskScreenState } from './useRiskScreen'

const BAND_ICONS = { high: ShieldAlert, medium: TriangleAlert, low: ShieldQuestion, clear: ShieldCheck } as const
const BAR_TONE: Record<RiskBand, string> = { high: 'bg-danger', medium: 'bg-warning', low: 'bg-info', clear: 'bg-success' }

function BandBadge({ band }: { band: RiskBand }): JSX.Element {
  return (
    <GlassBadge tone={RISK_BAND_TONES[band]} size="sm" dot>
      {RISK_BAND_LABELS[band]}
    </GlassBadge>
  )
}

interface RiskRowProps {
  r: ClientRisk
  expanded: boolean
  onToggle: () => void
  open: (target: RiskTarget) => void
  openClient: (clientId: number) => void
}

function RiskRow({ r, expanded, onToggle, open, openClient }: RiskRowProps): JSX.Element {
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
          className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:text-fg', r.reasons.length === 0 && 'invisible')}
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
        <button type="button" className="min-w-0 w-64 shrink-0 truncate rounded text-left text-sm font-medium text-fg hover:underline" onClick={() => openClient(r.client.id)} title={`${r.client.name} (${r.client.code})`}>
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

export type RiskScreenViewProps = RiskScreenState

export function RiskScreenView(s: RiskScreenViewProps): JSX.Element {
  const { data, band, filtered, staff } = s

  const header = (
    <PageHeader
      title="Risk"
      icon={ShieldAlert}
      subtitle={s.subtitle}
      actions={
        <GlassButton variant="secondary" icon={FileDown} loading={s.saving} disabled={!data || data.rows.length === 0} onClick={s.save} data-print="hide">
          Save as CSV…
        </GlassButton>
      }
    />
  )

  if (s.problem) {
    return (
      <>
        {header}
        <LoadProblem title="The risk list couldn’t be worked out" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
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
          onClick={() => s.chooseBand(b)}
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
        <EmptyState icon={ShieldCheck} tone="success" title={staff ? 'No clients are assigned to you yet' : 'No clients yet'} body={staff ? 'Risk scores the clients you look after. A manager or a partner assigns them in Clients.' : 'Risk scores every current client from overdue deadlines, fees, AML, the engagement letter, agent authorisations, data issues and Companies House. Add clients and their scores appear here.'} action={<GlassButton variant="primary" onClick={s.openClients}>Open Clients</GlassButton>} />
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
                    <GlassButton size="sm" variant="ghost" onClick={() => s.open(g.target)}>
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
            <SearchInput value={s.search} onChange={s.setSearch} label="Search clients" placeholder="A client’s name or code" />
          </div>
          <Select size="sm" aria-label="Whose clients" value={s.whose} onChange={s.setWhose} options={s.whoseOptions} className="w-52" />
          <Select size="sm" aria-label="Reason" value={s.reason} onChange={s.setReason} options={s.reasonOptions} className="w-72" />
          {band === 'all' && <Checkbox checked={s.showClear} onChange={s.setShowClear} label={`Show clients with nothing found (${formatCount(data?.counts.clear ?? 0)})`} />}
          {filtered && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
              Clear
            </GlassButton>
          )}
        </div>

        <GlassPanel padding="sm" className="px-5" data-testid="risk-list">
          {!data ? (
            <ul className="hairline divide-y" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <li key={i} className="h-12 animate-pulse" />
              ))}
            </ul>
          ) : s.matching === 0 ? (
            <EmptyState size="sm" icon={filtered ? SearchX : CircleCheck} tone={filtered ? 'accent' : 'success'} title={filtered ? 'Nothing matches' : 'Nothing found for any client'} body={filtered ? 'No client matches the search and filters.' : 'No reason applies to any client just now.'} action={filtered ? <GlassButton onClick={s.clear}>Clear the search and filters</GlassButton> : <GlassButton onClick={() => s.setShowClear(true)}>Show every client</GlassButton>} />
          ) : (
            <>
              <ul className="hairline divide-y">
                {s.rows.map((r) => (
                  <RiskRow key={r.client.id} r={r} expanded={s.expanded.has(r.client.id)} onToggle={() => s.toggle(r.client.id)} open={s.open} openClient={s.openClient} />
                ))}
              </ul>
              {s.more && (
                <div className="py-3">
                  <GlassButton size="sm" onClick={s.showAll}>
                    Show all {formatCount(s.matching)}
                  </GlassButton>
                </div>
              )}
            </>
          )}
        </GlassPanel>

        {/* Collapsed, the card's header drops its bottom margin, which only spaces it from a body. */}
        <GlassCard as="section" padding="sm" className={cx(!s.howOpen && '[&>header]:mb-0')} title="How the score works" headingLevel={2} actions={<GlassButton size="sm" variant="ghost" aria-expanded={s.howOpen} aria-controls="risk-how" onClick={s.toggleHow}>{s.howOpen ? 'Hide' : 'Show'}</GlassButton>}>
          <div id="risk-how" hidden={!s.howOpen} className="max-w-3xl space-y-2 text-sm text-fg-muted">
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
            {data && s.notChecked.length > 0 && <p>Not checked yet on this copy: {s.notChecked.join('; ')}. The scores fill in as those parts of the app are set up.</p>}
          </div>
        </GlassCard>
      </div>
    </>
  )
}
