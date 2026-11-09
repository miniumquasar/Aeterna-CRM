/**
 * Settings → HMRC → Sync's reconciliation report and the coverage tile: state
 * and actions (07 §29.5, §29.7, §29.8, §30.1). It reads the latest finished
 * look's report (`hmrcSync.report`: the status line, the run's counts, the
 * client rows adding up, the VAT invariant) and the coverage tile
 * (`hmrcSync.coverage`: every live client's latest and next period of each
 * kind, or the reason one is missing, and every fed VAT client's check). Each
 * HMRC-sourced figure is shown "as at" a time: the report's at the time the
 * look finished, the coverage's at the time it was read. It works out which
 * clients miss a latest or next period, and opens a client's deadlines from
 * the link. Managers and partners; main enforces the roles. ReportView.tsx
 * draws what this returns.
 *
 *   const r = useHmrcReport()
 *   if (r.state === 'ready' && r.missing.length > 0) r.openClient(r.missing[0].client.id)
 */
import type { HmrcClientRef, HmrcCoverageLineInfo, HmrcSyncCounts, HmrcSyncCoverage, HmrcSyncReportInfo } from '@shared/contracts/hmrc'
import { DEADLINE_KIND_INFO, type DeadlineKind } from '@shared/domain/deadlines'
import { useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

/** The run's counts in the order the report names them (07 §29.5). */
export const HMRC_COUNT_LABELS: ReadonlyArray<{ key: keyof HmrcSyncCounts; label: string }> = [
  { key: 'added', label: 'Added' },
  { key: 'closed', label: 'Closed as received' },
  { key: 'moved', label: 'Moved' },
  { key: 'reversioned', label: 'Updated' },
  { key: 'superseded', label: 'Superseded' },
  { key: 'removed', label: 'Removed' },
  { key: 'flagged', label: 'Need a look' },
  { key: 'held', label: 'Held for a partner' }
]

/** One kind a client misses its latest or next period of, with the stated reason when there is one. */
export interface HmrcMissingKind {
  kind: string
  /** The kind as people name it ("VAT return"). */
  label: string
  latest: boolean
  next: boolean
  reason: string | null
}

/** A client missing a latest or next period of at least one kind. */
export interface HmrcMissingClient {
  client: HmrcClientRef
  kinds: HmrcMissingKind[]
  /** Neither a latest nor a next period of some kind, and no reason given: the tile fails on it. */
  unexplained: boolean
}

export interface HmrcReportReady {
  state: 'ready'
  /** The latest finished look's report; null before the first. */
  report: HmrcSyncReportInfo | null
  /** When the look finished (or started, while it hasn't), for "as at". */
  reportAsAt: string | null
  coverage: HmrcSyncCoverage
  /** When the coverage was read, for "as at". */
  coverageAsAt: string
  /** The clients missing a latest or next period, in the order coverage lists them. */
  missing: HmrcMissingClient[]
  /** Fed VAT clients whose latest or next isn't HMRC-confirmed or projected. */
  fedVatProblems: HmrcSyncCoverage['fedVat']
  refreshing: boolean
  refresh: () => void
  /** Opens the client's deadlines. */
  openClient: (clientId: number) => void
}

export type HmrcReportState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | HmrcReportReady

/** "VAT return", or the kind as stored when it has no label. */
export function kindLabel(kind: string): string {
  return DEADLINE_KIND_INFO[kind as DeadlineKind]?.label ?? kind
}

/** The clients missing a latest or next period, grouped by client in the order their lines come. */
export function coverageMissing(lines: readonly HmrcCoverageLineInfo[], unexplained: readonly HmrcClientRef[] = []): HmrcMissingClient[] {
  const failing = new Set(unexplained.map((c) => c.id))
  const out = new Map<number, HmrcMissingClient>()
  for (const line of lines) {
    if (line.latest !== null && line.next !== null) continue
    const c = out.get(line.client.id) ?? { client: line.client, kinds: [], unexplained: false }
    c.kinds.push({ kind: line.kind, label: kindLabel(line.kind), latest: line.latest === null, next: line.next === null, reason: line.reason })
    if (failing.has(line.client.id) || (line.latest === null && line.next === null && line.reason === null)) c.unexplained = true
    out.set(line.client.id, c)
  }
  return [...out.values()]
}

export function useHmrcReport(): HmrcReportState {
  const report = useApiQuery('hmrcSync.report', undefined)
  const coverage = useApiQuery('hmrcSync.coverage', undefined)
  const queries = [report, coverage]

  if (queries.some((q) => q.isPending)) return { state: 'loading' }
  const failed = queries.find((q) => q.isError)
  if (failed || !report.data || !coverage.data) {
    return {
      state: 'error',
      error: failed?.error ?? null,
      retry: () => {
        for (const q of queries) if (q.isError) void q.refetch()
      },
      retrying: queries.some((q) => q.isFetching)
    }
  }
  const r = report.data.report
  const cov = coverage.data
  return {
    state: 'ready',
    report: r,
    reportAsAt: r ? (r.finishedAt ?? r.startedAt) : null,
    coverage: cov,
    coverageAsAt: new Date(coverage.dataUpdatedAt).toISOString(),
    missing: coverageMissing(cov.lines, cov.unexplained),
    fedVatProblems: cov.fedVat.filter((f) => !f.ok),
    refreshing: queries.some((q) => q.isFetching),
    refresh: () => {
      for (const q of queries) void q.refetch()
    },
    openClient: (clientId) => navigate('clientFile', { clientId, tab: 'deadlines' })
  }
}
