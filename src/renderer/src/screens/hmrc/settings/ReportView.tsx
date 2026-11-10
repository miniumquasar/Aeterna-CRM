/**
 * Settings → HMRC → Sync's reconciliation report and the coverage tile, drawn
 * (07 §29.5, §29.7, §29.8, §30.1): the status line of the latest finished
 * look, its counts, whether the client rows add up and the VAT invariant
 * holds; and the coverage tile, with every client missing a latest or next
 * period as a link to its deadlines, and the fed VAT clients HMRC doesn't
 * confirm. Every HMRC-sourced figure says "as at" when. Visual only
 * (CLAUDE.md, State Separation): everything it shows and does comes from
 * useHmrcReport().
 */
import { CircleCheck, RefreshCw, RefreshCcw, TriangleAlert } from 'lucide-react'
import type { HmrcInvariantFindingInfo, HmrcSyncReportInfo } from '@shared/contracts/hmrc'
import { COVERAGE_ORIGIN_LABELS } from '@shared/contracts/compliance'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem } from '@renderer/components/ui'
import { formatCount, formatDate, formatDateTime, plural } from '@renderer/lib/format'
import { HMRC_COUNT_LABELS, type HmrcMissingClient, type HmrcReportReady, type HmrcReportState } from './useHmrcReport'

const PROBLEM_WORDS: Record<HmrcInvariantFindingInfo['problem'], string> = {
  missing: 'No deadline in its slot',
  duplicate: 'More than one deadline in its slot',
  status: 'The deadline’s status disagrees with HMRC',
  historic: 'HMRC has it open, but the deadline is kept as history'
}

const BECAUSE_WORDS: Record<'filing_grace' | 'data_issue' | 'plan_problem', string> = {
  filing_grace: 'filed here, inside the filing grace',
  data_issue: 'an open data issue explains it',
  plan_problem: 'a plan problem explains it'
}

export function ReportView(props: HmrcReportState): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading HMRC’s report and coverage…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="HMRC’s report and coverage couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  return (
    <section aria-labelledby="hmrc-report-heading" className="flex flex-col gap-4" data-testid="hmrc-report">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 id="hmrc-report-heading" className="font-display text-[15px] font-semibold text-fg">
          Reconciliation and coverage
        </h3>
        <GlassButton size="sm" variant="ghost" icon={RefreshCw} onClick={props.refresh} loading={props.refreshing} data-print="hide">
          Refresh
        </GlassButton>
      </div>
      <Report r={props} />
      <Coverage r={props} />
    </section>
  )
}

function Finding({ f, because }: { f: HmrcInvariantFindingInfo; because?: string }): JSX.Element {
  return (
    <li className="text-[13px]">
      <span className="text-fg">{f.client.name}</span> <span className="font-mono text-[12px] text-fg-muted">{f.client.code}</span>
      <span className="text-fg-muted">
        {' '}
        — period {formatDate(f.periodStart)} to {formatDate(f.periodEnd)}, {f.hmrcStatus === 'open' ? 'open' : 'fulfilled'} at HMRC: {because ?? PROBLEM_WORDS[f.problem]}
      </span>
    </li>
  )
}

function Checks({ report }: { report: HmrcSyncReportInfo }): JSX.Element {
  const inv = report.invariant
  return (
    <div className="flex flex-col gap-2" data-testid="hmrc-report-checks">
      <ul className="flex flex-col gap-1 text-[13px] text-fg-muted">
        <li>
          {report.clientsAddUp
            ? `The client rows add up to the run’s totals; ${formatCount(report.clientsDone)} done and ${formatCount(report.stillDue)} still due of ${plural(report.clientsDue, 'client')} due.`
            : `The client rows don’t add up${report.mismatched.length > 0 ? ` (${report.mismatched.join(', ')})` : ''}; ${formatCount(report.clientsDone)} done and ${formatCount(report.stillDue)} still due of ${plural(report.clientsDue, 'client')} due.`}
        </li>
        <li>
          VAT check over {plural(inv.clientsChecked, 'client')} and {plural(inv.obligationsChecked, 'period')} from {formatDate(inv.historyStart)}: {inv.violations.length === 0 ? 'every period agrees with HMRC.' : `${plural(inv.violations.length, 'period')} disagree${inv.violations.length === 1 ? 's' : ''}.`}
        </li>
      </ul>
      {inv.violations.length > 0 && (
        <ul className="flex flex-col gap-1 pl-4" aria-label="Periods that disagree with HMRC" data-testid="hmrc-report-violations">
          {inv.violations.map((f, i) => (
            <Finding key={i} f={f} />
          ))}
        </ul>
      )}
      {inv.explained.length > 0 && (
        <ul className="flex flex-col gap-1 pl-4" aria-label="Differences with a reason" data-testid="hmrc-report-explained">
          {inv.explained.map((f, i) => (
            <Finding key={i} f={f} because={BECAUSE_WORDS[f.because]} />
          ))}
        </ul>
      )}
    </div>
  )
}

function SyncNow({ r }: { r: HmrcReportReady }): JSX.Element | null {
  const s = r.syncNow
  if (s === null) return null
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="hmrc-sync-now">
      <WriteButton size="sm" variant="secondary" icon={RefreshCcw} onClick={s.run} disabled={s.running} loading={s.running}>
        Sync every client now
      </WriteButton>
      {s.running && (
        <span className="text-[13px] text-fg-muted" role="status" data-testid="hmrc-sync-now-progress">
          {s.progress ? `Asking HMRC: ${formatCount(s.progress.done)} of ${plural(s.progress.total, 'client')}…` : 'Asking HMRC…'}
        </span>
      )}
    </div>
  )
}

function Report({ r }: { r: HmrcReportReady }): JSX.Element {
  const report = r.report
  return (
    <GlassCard
      padding="sm"
      title="Last sync"
      subtitle={report && r.reportAsAt ? `HMRC as at ${formatDateTime(r.reportAsAt)}.` : undefined}
      actions={
        report ? (
          <GlassBadge tone={report.pass ? 'success' : 'warning'} size="sm" icon={report.pass ? CircleCheck : TriangleAlert}>
            {report.pass ? 'Reconciled' : 'Needs a look'}
          </GlassBadge>
        ) : undefined
      }
      data-testid="hmrc-report-run"
    >
      {report === null ? (
        <div className="flex flex-col gap-3">
          <EmptyState size="sm" title="No sync has finished yet" body="The report shows here once HMRC has been asked about every client due." />
          <SyncNow r={r} />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-fg" data-testid="hmrc-report-status-line">
              {report.statusLine}
            </p>
            <SyncNow r={r} />
          </div>
          {report.stopReason && <p className="text-[13px] text-warning">Stopped: {report.stopReason}</p>}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] sm:grid-cols-4" aria-label="What the sync did">
            {HMRC_COUNT_LABELS.map(({ key, label }) => (
              <div key={key} className="flex items-baseline justify-between gap-2" data-testid={`hmrc-report-count-${key}`}>
                <dt className="text-fg-muted">{label}</dt>
                <dd className="font-medium tabular-nums text-fg">{formatCount(report.counts[key])}</dd>
              </div>
            ))}
          </dl>
          <Checks report={report} />
        </div>
      )}
    </GlassCard>
  )
}

function MissingRow({ m, r }: { m: HmrcMissingClient; r: HmrcReportReady }): JSX.Element {
  return (
    <li className="flex flex-col gap-1 py-2 text-[13px]" data-testid={`hmrc-coverage-missing-${m.client.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <GlassButton size="sm" variant="ghost" onClick={() => r.openClient(m.client.id)} aria-label={`Open ${m.client.name}’s deadlines`}>
          {m.client.name}
        </GlassButton>
        <span className="font-mono text-[12px] text-fg-muted">{m.client.code}</span>
        {m.unexplained && (
          <GlassBadge tone="warning" size="sm">
            No reason given
          </GlassBadge>
        )}
      </div>
      <ul className="flex flex-col gap-0.5 pl-4 text-fg-muted">
        {m.kinds.map((k) => (
          <li key={k.kind}>
            {k.label}: {k.latest && k.next ? 'no latest or next period' : k.latest ? 'no latest period' : 'no next period'}
            {k.reason ? ` — ${k.reason}` : ''}
          </li>
        ))}
      </ul>
    </li>
  )
}

function Coverage({ r }: { r: HmrcReportReady }): JSX.Element {
  const cov = r.coverage
  const fedOk = cov.fedVat.length - r.fedVatProblems.length
  return (
    <GlassCard
      padding="sm"
      title="Coverage"
      subtitle={`Every client’s latest and next period, or the reason one is missing. As at ${formatDateTime(r.coverageAsAt)}.`}
      actions={
        <GlassBadge tone={cov.pass ? 'success' : 'warning'} size="sm" icon={cov.pass ? CircleCheck : TriangleAlert}>
          {cov.pass ? 'Covered' : 'Needs a look'}
        </GlassBadge>
      }
      data-testid="hmrc-coverage"
    >
      <div className="flex flex-col gap-3">
        <ul className="flex flex-col gap-1 text-[13px] text-fg-muted" data-testid="hmrc-coverage-summary">
          <li>
            {plural(cov.clients, 'client')} with deadlines; {plural(r.missing.length, 'client')} missing a latest or next period, {formatCount(cov.unexplained.length)} with no reason given.
          </li>
          <li>
            {cov.fedVat.length === 0 ? 'No client’s VAT is fed by HMRC yet.' : `${formatCount(fedOk)} of ${plural(cov.fedVat.length, 'fed VAT client')} confirmed by HMRC or projected beyond HMRC’s latest period.`}
          </li>
        </ul>
        {r.missing.length > 0 && (
          <ul className="flex flex-col divide-y divide-line/60" aria-label="Clients missing a latest or next period">
            {r.missing.map((m) => (
              <MissingRow key={m.client.id} m={m} r={r} />
            ))}
          </ul>
        )}
        {r.fedVatProblems.length > 0 && (
          <ul className="flex flex-col gap-1 text-[13px]" aria-label="Fed VAT clients HMRC doesn’t confirm" data-testid="hmrc-coverage-fed-vat">
            {r.fedVatProblems.map((f) => (
              <li key={f.client.id}>
                <GlassButton size="sm" variant="ghost" onClick={() => r.openClient(f.client.id)} aria-label={`Open ${f.client.name}’s deadlines`}>
                  {f.client.name}
                </GlassButton>{' '}
                <span className="text-fg-muted">
                  latest {f.latest ? COVERAGE_ORIGIN_LABELS[f.latest] : 'none'}, next {f.next === 'projected' ? 'projected' : f.next ? COVERAGE_ORIGIN_LABELS[f.next] : 'none'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </GlassCard>
  )
}
