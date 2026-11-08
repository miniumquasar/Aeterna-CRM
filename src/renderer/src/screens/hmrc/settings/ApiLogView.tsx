/**
 * Settings → HMRC → API log, drawn (07 §30.1, §26.3): every call made to
 * HMRC, newest first, a hundred at a time — when, the API and its version,
 * the path with its identifiers left out, the status and HMRC's error code,
 * how long it took, the client and who started it — narrowed by days, API,
 * status, error code and client, and saved as CSV (allowed while read-only).
 * Visual only (CLAUDE.md, State Separation): everything it shows and does
 * comes from useHmrcApiLog().
 */
import { FileDown, ScrollText, SearchX, X } from 'lucide-react'
import type { HmrcApiLogEntryInfo } from '@shared/contracts/hmrc'
import { DateInput, EmptyState, GlassBadge, GlassButton, GlassPanel, Loading, LoadProblem, Select, type Tone } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatDateTime, plural } from '@renderer/lib/format'
import { HMRC_API_LOG_PAGE, type HmrcApiLogState } from './useHmrcDiagnostics'

function statusTone(status: number | null): Tone {
  if (status === null) return 'danger'
  if (status === 429) return 'warning'
  if (status >= 200 && status < 300) return 'success'
  return status >= 500 ? 'danger' : 'warning'
}

function statusLabel(status: number | null): string {
  return status === null ? 'No answer' : String(status)
}

export function ApiLogView(props: HmrcApiLogState): JSX.Element {
  const { filters, setFilters, page } = props
  return (
    <section aria-labelledby="hmrc-api-log-heading" className="flex flex-col gap-4" data-testid="hmrc-api-log">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="hmrc-api-log-heading" className="font-display text-[15px] font-semibold text-fg">
            API log
          </h3>
          <p className="mt-0.5 max-w-prose text-[13px] text-fg-muted">Every call made to HMRC, newest first: never a token, a body, a VAT number or a National Insurance number. Kept for 24 months.</p>
        </div>
        <GlassButton size="sm" variant="secondary" icon={FileDown} loading={props.exporting} disabled={!page || page.total === 0} onClick={props.exportCsv} data-print="hide" data-testid="hmrc-api-log-export">
          {props.filtered ? 'Save these as CSV…' : 'Save as CSV…'}
        </GlassButton>
      </div>

      <div className="flex flex-wrap items-end gap-2" data-print="hide">
        <span className="flex items-center gap-2 text-[13px] text-fg-muted">
          <span>From</span>
          <DateInput aria-label="From day" value={filters.from} onChange={(from) => setFilters({ ...filters, from })} max={filters.to ?? undefined} className="w-40" />
          <span>to</span>
          <DateInput aria-label="To day" value={filters.to} onChange={(to) => setFilters({ ...filters, to })} min={filters.from ?? undefined} className="w-40" />
        </span>
        <Select size="sm" aria-label="API" value={filters.api} placeholder="Every API" options={(page?.apis ?? []).map((a) => ({ value: a.api, label: `${a.api} (${formatCount(a.count)})` }))} onChange={(api) => setFilters({ ...filters, api })} className="w-52" />
        <Select
          size="sm"
          aria-label="Status"
          value={filters.status}
          placeholder="Every status"
          options={(page?.statuses ?? []).map((s) => ({ value: s.status === null ? 'none' : String(s.status), label: `${statusLabel(s.status)} (${formatCount(s.count)})` }))}
          onChange={(status) => setFilters({ ...filters, status })}
          className="w-40"
        />
        <Select size="sm" aria-label="Error code" value={filters.errorCode} placeholder="Every error code" options={(page?.errorCodes ?? []).map((e) => ({ value: e.errorCode, label: `${e.errorCode} (${formatCount(e.count)})` }))} onChange={(errorCode) => setFilters({ ...filters, errorCode })} className="w-60" />
        <Select size="sm" aria-label="Client" value={filters.clientId} placeholder="Every client" options={(page?.clients ?? []).map((c) => ({ value: String(c.id), label: `${c.name} (${c.code}, ${formatCount(c.count)})` }))} onChange={(clientId) => setFilters({ ...filters, clientId })} className="w-64" />
        {props.filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={props.clear}>
            Clear
          </GlassButton>
        )}
      </div>

      {props.error !== null && !page ? (
        <LoadProblem size="sm" title="The HMRC API log couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.refreshing} />
      ) : !page ? (
        <Loading label="Reading the HMRC API log…" />
      ) : props.entries.length === 0 ? (
        <EmptyState
          size="sm"
          icon={props.filtered ? SearchX : ScrollText}
          title={props.filtered ? 'No calls match' : 'No calls to HMRC yet'}
          body={props.filtered ? 'No call matches the days, API, status, error code and client chosen.' : 'Every call AETERNA CRM makes to HMRC will be listed here.'}
          action={props.filtered ? <GlassButton onClick={props.clear}>Clear the choices</GlassButton> : undefined}
        />
      ) : (
        <GlassPanel padding="none" className={cx('px-5 transition-opacity', props.refreshing && 'opacity-70')} aria-busy={props.refreshing}>
          <div className="hidden gap-4 border-b border-line/60 py-2 text-xs text-fg-muted md:flex" aria-hidden>
            <span className="w-36">Sent</span>
            <span className="flex-1">Call</span>
            <span className="w-28">Status</span>
            <span className="w-48">Client and person</span>
          </div>
          <ul className="divide-y divide-line/60" aria-label="HMRC API calls" data-testid="hmrc-api-log-entries">
            {props.entries.map((e) => (
              <EntryRow key={e.id} e={e} />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/60 py-3 text-[13px] text-fg-muted">
            <span>
              Showing {formatCount(props.entries.length)} of {plural(page.total, 'call')}.
            </span>
            {props.moreError && (
              <span role="alert" className="text-danger">
                {props.moreError}
              </span>
            )}
            {props.hasMore && (
              <GlassButton size="sm" variant="secondary" loading={props.loadingMore} onClick={props.loadMore} data-testid="hmrc-api-log-more">
                Show the next {HMRC_API_LOG_PAGE}
              </GlassButton>
            )}
          </div>
        </GlassPanel>
      )}
    </section>
  )
}

function EntryRow({ e }: { e: HmrcApiLogEntryInfo }): JSX.Element {
  const details = [
    e.attempt > 1 ? `try ${e.attempt}` : null,
    `${formatCount(e.durationMs)} ms`,
    e.connectionMethod,
    e.connection ? e.connection.arn : null,
    e.testScenario ? `scenario ${e.testScenario}` : null,
    e.omittedHeaders.length ? `left out: ${e.omittedHeaders.join(', ')}` : null,
    e.deprecation || e.sunset ? 'deprecation notice' : null
  ].filter((d): d is string => d !== null)
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2.5 text-sm">
      <span className="tabular w-36 shrink-0 text-fg-muted">{formatDateTime(e.requestedAt)}</span>
      <span className="min-w-[14rem] flex-1">
        <span className="block text-fg">
          <span className="font-medium">{e.method}</span> <span className="font-mono text-[12px]">{e.pathTemplate}</span>
        </span>
        <span className="mt-0.5 block text-xs text-fg-muted">
          {e.api} {e.apiVersion} · {details.join(' · ')}
          {e.correlationId && <span className="ml-1 font-mono">({e.correlationId})</span>}
        </span>
      </span>
      <span className="flex w-28 shrink-0 flex-col items-start gap-1">
        <GlassBadge tone={statusTone(e.status)} size="sm">
          {statusLabel(e.status)}
        </GlassBadge>
        {e.errorCode && <span className="break-all font-mono text-[11px] text-fg-muted">{e.errorCode}</span>}
      </span>
      <span className="flex w-48 shrink-0 flex-col truncate text-[13px]">
        <span className="truncate text-fg" title={e.client ? `${e.client.name} (${e.client.code})` : undefined}>
          {e.client ? e.client.name : 'No client'}
        </span>
        <span className="truncate text-fg-muted">{e.person ? e.person.name : 'The app itself'}</span>
      </span>
    </li>
  )
}
