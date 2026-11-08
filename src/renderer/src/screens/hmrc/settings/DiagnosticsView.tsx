/**
 * Settings → HMRC → Diagnostics, drawn (07 §30.1, §26.4, §26.7): calls to
 * HMRC today and how many HMRC answered 429; *Test connection* (Hello World
 * `/hello/world`, `/hello/application` and `/hello/user`) in both
 * environments; *Check the fraud-prevention headers*: the local collector
 * check (each header collected, or its agreed omission) in both environments,
 * HMRC's Test API result in the sandbox only, and in production the link to
 * the Developer Hub's *Fraud prevention* page; and the deprecation notices
 * HMRC has sent, with their dates. Visual only (CLAUDE.md, State Separation):
 * everything it shows and does comes from useHmrcDiagnostics().
 */
import { Activity, CircleCheck, CircleDashed, CircleX, ExternalLink, Fingerprint, Gauge, PlugZap, RefreshCw, TriangleAlert } from 'lucide-react'
import type { HmrcConnectionTest, HmrcHeaderCheckInfo, HmrcHeaderResultInfo, HmrcHeadersTest, HmrcHeaderVerdictInfo, HmrcHelloCheckInfo } from '@shared/contracts/hmrc'
import { formatInstant } from '@shared/domain/dates'
import { Banner } from '@renderer/components/system/Banner'
import { EmptyState, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem, StatTile, type Tone } from '@renderer/components/ui'
import { formatCount, formatDateTime, plural } from '@renderer/lib/format'
import { HMRC_ENVIRONMENT_LABELS } from './useHmrcSettings'
import type { HmrcCheckState, HmrcDiagnosticsReady, HmrcDiagnosticsState } from './useHmrcDiagnostics'

const HELLO_LABEL: Record<HmrcHelloCheckInfo['endpoint'], string> = { world: 'HMRC answers', application: 'The application’s credentials', user: 'The agent services account’s connection' }
const HELLO_BADGE: Record<HmrcHelloCheckInfo['result'], { label: string; tone: Tone }> = {
  passed: { label: 'Passed', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  'not-run': { label: 'Not tried', tone: 'neutral' }
}
const VERDICT_BADGE: Record<HmrcHeaderResultInfo['result'], { label: string; tone: Tone }> = {
  valid: { label: 'Valid', tone: 'success' },
  warning: { label: 'Warning', tone: 'warning' },
  error: { label: 'Error', tone: 'danger' }
}

export function DiagnosticsView(props: HmrcDiagnosticsState): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading HMRC’s diagnostics…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="HMRC’s diagnostics couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  return (
    <section aria-labelledby="hmrc-diagnostics-heading" className="flex flex-col gap-4" data-testid="hmrc-diagnostics">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="hmrc-diagnostics-heading" className="font-display text-[15px] font-semibold text-fg">
            Diagnostics
          </h3>
          <p className="mt-0.5 text-[13px] text-fg-muted">
            HMRC’s {HMRC_ENVIRONMENT_LABELS[props.environment].toLowerCase()}, as at {formatDateTime(props.diagnostics.asAt)}.
          </p>
        </div>
        <GlassButton size="sm" variant="ghost" icon={RefreshCw} onClick={props.refresh} loading={props.refreshing} data-print="hide">
          Refresh
        </GlassButton>
      </div>
      <Today s={props} />
      <ConnectionCheck check={props.connection} />
      <HeadersCheck check={props.headers} developerHubUrl={props.developerHubUrl} />
      <Deprecations s={props} />
    </section>
  )
}

function Today({ s }: { s: HmrcDiagnosticsReady }): JSX.Element {
  const throttled = s.diagnostics.throttledToday
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="hmrc-today">
      <StatTile label="Calls to HMRC today" value={formatCount(s.diagnostics.requestsToday)} hint="Since midnight, UK time, from this PC." icon={Activity} countUp={false} />
      <StatTile
        label="Answered “too many requests” (429)"
        value={formatCount(throttled)}
        hint={throttled > 0 ? 'HMRC asked AETERNA CRM to slow down; the calls were tried again later.' : 'HMRC hasn’t asked AETERNA CRM to slow down today.'}
        icon={Gauge}
        tone={throttled > 0 ? 'warning' : 'neutral'}
        countUp={false}
      />
    </div>
  )
}

function CheckProblem({ error }: { error: string | null }): JSX.Element | null {
  if (!error) return null
  return (
    <p role="alert" className="text-[13px] text-danger">
      {error}
    </p>
  )
}

function ConnectionCheck({ check }: { check: HmrcCheckState<HmrcConnectionTest> }): JSX.Element {
  const r = check.result
  return (
    <GlassCard
      padding="sm"
      title="Test connection"
      subtitle="Calls HMRC’s Hello World service three times: once openly, once with the application’s credentials and once with the agent services account’s connection."
      actions={
        <GlassButton size="sm" variant="secondary" icon={PlugZap} onClick={check.run} loading={check.running} data-print="hide" data-testid="hmrc-test-connection">
          Test connection
        </GlassButton>
      }
      data-testid="hmrc-connection-test"
    >
      <CheckProblem error={check.error} />
      {r && (
        <div className="flex flex-col gap-2">
          <ul className="flex flex-col divide-y divide-line/60" aria-label="Hello World checks">
            {r.checks.map((c) => (
              <li key={c.endpoint} className="flex flex-col gap-1 py-2 text-[13px]" data-testid={`hmrc-hello-${c.endpoint}`}>
                <div className="flex flex-wrap items-center gap-2">
                  {c.result === 'passed' ? <CircleCheck size={14} aria-hidden className="text-success" /> : c.result === 'failed' ? <CircleX size={14} aria-hidden className="text-danger" /> : <CircleDashed size={14} aria-hidden className="text-fg-muted" />}
                  <span className="text-fg">{HELLO_LABEL[c.endpoint]}</span>
                  <span className="font-mono text-[12px] text-fg-muted">{c.path}</span>
                  <GlassBadge tone={HELLO_BADGE[c.result].tone} size="sm">
                    {HELLO_BADGE[c.result].label}
                  </GlassBadge>
                </div>
                {(c.outcome || c.message || c.errorCode || c.detail) && (
                  <p className="pl-6 text-fg-muted">
                    {[c.outcome, c.message, c.detail].filter(Boolean).join(' ')}
                    {c.errorCode && <span className="ml-1 font-mono text-[12px]">({c.errorCode})</span>}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <p className="text-[12px] text-fg-muted">Tested {formatDateTime(r.testedAt)}.</p>
        </div>
      )}
    </GlassCard>
  )
}

function HeadersCheck({ check, developerHubUrl }: { check: HmrcCheckState<HmrcHeadersTest>; developerHubUrl: string | null }): JSX.Element {
  const r = check.result
  return (
    <GlassCard
      padding="sm"
      title="Fraud-prevention headers"
      subtitle={
        developerHubUrl
          ? 'Checks that this PC can collect each header HMRC requires. HMRC’s own check of production requests is on the Developer Hub.'
          : 'Checks that this PC can collect each header HMRC requires, then asks HMRC’s sandbox test service to check them.'
      }
      actions={
        <GlassButton size="sm" variant="secondary" icon={Fingerprint} onClick={check.run} loading={check.running} data-print="hide" data-testid="hmrc-test-headers">
          Check the fraud-prevention headers
        </GlassButton>
      }
      data-testid="hmrc-headers-test"
    >
      <div className="flex flex-col gap-4">
        <CheckProblem error={check.error} />
        {r && <HeadersResult r={r} />}
        {developerHubUrl && (
          <p className="text-[13px] text-fg-muted" data-testid="hmrc-developer-hub">
            HMRC checks the production application’s headers each month. See the application’s{' '}
            <a href={developerHubUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
              Fraud prevention page on HMRC’s Developer Hub <ExternalLink size={12} aria-hidden />
            </a>
            .
          </p>
        )}
      </div>
    </GlassCard>
  )
}

function HeadersResult({ r }: { r: HmrcHeadersTest }): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      {r.local.blocked && (
        <Banner
          tone="danger"
          icon={TriangleAlert}
          label="Fraud-prevention headers"
          title="HMRC calls are held on this PC"
          body={`A security detail HMRC requires could not be read on this PC: ${r.local.blockedBy.join(', ')}.`}
        />
      )}
      <div className="flex flex-col gap-1">
        <h4 className="text-[13px] font-medium text-fg">On this PC</h4>
        <p className="text-[12px] text-fg-muted">
          Connection method <span className="font-mono">{r.connectionMethod}</span>. Checked {formatDateTime(r.testedAt)}.
        </p>
        <ul className="flex flex-col divide-y divide-line/60" aria-label="Headers collected on this PC" data-testid="hmrc-headers-local">
          {r.local.headers.map((h) => (
            <LocalHeader key={h.header} h={h} />
          ))}
        </ul>
      </div>
      {r.problem && (
        <p role="alert" className="text-[13px] text-danger">
          {r.problem}
        </p>
      )}
      {r.validation && (
        <div className="flex flex-col gap-1" data-testid="hmrc-headers-validation">
          <h4 className="text-[13px] font-medium text-fg">HMRC’s check of this request</h4>
          <Verdict v={r.validation} />
        </div>
      )}
      {r.feedback.map((f) => (
        <div key={f.api} className="flex flex-col gap-1" data-testid={`hmrc-headers-feedback-${f.api}`}>
          <h4 className="text-[13px] font-medium text-fg">
            HMRC’s feedback on recent <span className="font-mono">{f.api}</span> requests
          </h4>
          {f.nothingHeld || f.requests.length === 0 ? (
            <p className="text-[13px] text-fg-muted">HMRC holds no recent requests to this API from the application.</p>
          ) : (
            f.requests.map((q, i) => (
              <div key={`${q.requestTimestamp ?? ''}-${i}`} className="flex flex-col gap-1">
                <p className="text-[12px] text-fg-muted">
                  {q.method ?? ''} <span className="font-mono">{q.path ?? ''}</span>
                  {q.requestTimestamp ? `, ${formatDateTime(q.requestTimestamp)}` : ''}
                </p>
                <Verdict v={q} />
              </div>
            ))
          )}
        </div>
      ))}
    </div>
  )
}

function LocalHeader({ h }: { h: HmrcHeaderCheckInfo }): JSX.Element {
  const badge: { label: string; tone: Tone } = h.collected ? { label: 'Collected', tone: 'success' } : h.agreed ? { label: 'Left out, as agreed', tone: 'info' } : { label: 'Not collected', tone: 'danger' }
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-[13px]">
      <span className="font-mono text-[12px] text-fg">{h.header}</span>
      <GlassBadge tone={badge.tone} size="sm">
        {badge.label}
      </GlassBadge>
      {h.reason && <span className="basis-full text-fg-muted">{h.reason}</span>}
    </li>
  )
}

function Verdict({ v }: { v: HmrcHeaderVerdictInfo }): JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      {(v.code || v.message) && (
        <p className="text-[13px] text-fg">
          {v.message}
          {v.code && <span className="ml-1 font-mono text-[12px] text-fg-muted">({v.code})</span>}
          {v.specVersion && <span className="ml-1 text-[12px] text-fg-muted">Specification {v.specVersion}.</span>}
        </p>
      )}
      {v.headers.length > 0 && (
        <ul className="flex flex-col divide-y divide-line/60" aria-label="Each header’s result">
          {v.headers.map((h) => (
            <li key={h.header} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-[13px]">
              <span className="font-mono text-[12px] text-fg">{h.header}</span>
              <GlassBadge tone={VERDICT_BADGE[h.result].tone} size="sm">
                {VERDICT_BADGE[h.result].label}
              </GlassBadge>
              {!h.sent && <span className="text-fg-muted">Not sent</span>}
              {h.messages.length > 0 && <span className="basis-full text-fg-muted">{h.messages.join(' ')}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A Deprecation or Sunset header's value as a day: an HTTP date, `@` and seconds, or `true` (announced, no date). */
function noticeDate(value: string | null): string {
  if (value === null) return '—'
  if (value.trim() === 'true') return 'Announced'
  const seconds = /^@(\d+)$/.exec(value.trim())
  return formatInstant(seconds ? Number(seconds[1]) * 1000 : value, { time: false }, value)
}

function Deprecations({ s }: { s: HmrcDiagnosticsReady }): JSX.Element {
  const list = s.diagnostics.deprecations
  return (
    <GlassCard padding="sm" title="Deprecation notices" subtitle="When HMRC says an API version is being retired, its answers carry the dates; they are listed here." data-testid="hmrc-deprecations">
      {list.length === 0 ? (
        <EmptyState size="sm" tone="success" icon={CircleCheck} title="No deprecation notices" body="HMRC hasn’t announced the retirement of any API version AETERNA CRM uses." />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-fg-muted">{plural(list.length, 'API version')} with a notice.</p>
          <ul className="flex flex-col divide-y divide-line/60" aria-label="Deprecation notices">
            {list.map((d) => (
              <li key={`${d.api}-${d.version}`} className="grid grid-cols-1 gap-x-6 gap-y-1 py-2 text-[13px] sm:grid-cols-4">
                <span className="text-fg">
                  <span className="font-mono text-[12px]">{d.api}</span> {d.version}
                </span>
                <span className="text-fg-muted">Deprecated: {noticeDate(d.deprecation)}</span>
                <span className="text-fg-muted">Retired from: {noticeDate(d.sunset)}</span>
                <span className="text-fg-muted">Last seen {formatDateTime(d.lastSeenAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </GlassCard>
  )
}
