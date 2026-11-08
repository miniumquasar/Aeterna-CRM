/**
 * Settings → HMRC → Diagnostics and API log: state and actions (07 §30.1,
 * §26.4, §26.7). Diagnostics reads today's figures and HMRC's deprecation
 * notices (`hmrcConnection.diagnostics`) and runs the two checks a person
 * starts: *Test connection* (the three Hello World calls) and *Check the
 * fraud-prevention headers* (the local collector check, and HMRC's Test API in
 * the sandbox). The API log reads a page at a time (`hmrcApiLog.list`) under
 * the filters chosen here and saves every matching entry as CSV
 * (`hmrcApiLog.export`, open while read-only). DiagnosticsView.tsx and
 * ApiLogView.tsx draw what these return.
 *
 *   const d = useHmrcDiagnostics()
 *   if (d.state === 'ready') d.testConnection()
 *   const log = useHmrcApiLog()
 *   log.setFilters({ ...log.filters, api: 'vat' })
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { HmrcApiLogEntryInfo, HmrcApiLogPage, HmrcApiLogQuery, HmrcConnectionTest, HmrcDiagnostics, HmrcEnvironmentName, HmrcHeadersTest } from '@shared/contracts/hmrc'
import { toast } from '@renderer/components/ui'
import { call, errorMessage, useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'

/** A page of the API log. */
export const HMRC_API_LOG_PAGE = 100

/**
 * HMRC's Developer Hub, where the production application's *Fraud prevention*
 * page is (07 §26.4, C13.8): the person picks the application there. A gov.uk
 * host, so the link opens in the system browser (src/main/app/external-links.ts).
 */
export const HMRC_DEVELOPER_HUB_URL = 'https://developer.service.hmrc.gov.uk/developer/applications'

/** A check a person starts, and how it went: never run, running, its result, or why it failed. */
export interface HmrcCheckState<T> {
  result: T | null
  running: boolean
  error: string | null
  run: () => void
}

export interface HmrcDiagnosticsReady {
  state: 'ready'
  diagnostics: HmrcDiagnostics
  environment: HmrcEnvironmentName
  /** Re-reading the figures (after a check, or on Refresh). */
  refreshing: boolean
  refresh: () => void
  connection: HmrcCheckState<HmrcConnectionTest>
  headers: HmrcCheckState<HmrcHeadersTest>
  /** In production: the Developer Hub link in place of HMRC's Test API (the sandbox only). */
  developerHubUrl: string | null
}

export type HmrcDiagnosticsState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | HmrcDiagnosticsReady

/** The queries a check refreshes: the calls it made are counted and logged. */
const AFTER_A_CHECK = ['hmrcConnection.diagnostics', 'hmrcApiLog.list'] as const

export function useHmrcDiagnostics(): HmrcDiagnosticsState {
  const diagnostics = useApiQuery('hmrcConnection.diagnostics', undefined)
  const testConnection = useApiMutation('hmrcConnection.testConnection', { invalidates: AFTER_A_CHECK })
  const testHeaders = useApiMutation('hmrcConnection.testHeaders', { invalidates: AFTER_A_CHECK })
  // A switch of environment or a new connection makes the last checks stale.
  useApiEvent('hmrcConnection.changed', () => {
    testConnection.reset()
    testHeaders.reset()
  })

  if (diagnostics.isPending) return { state: 'loading' }
  if (diagnostics.isError) return { state: 'error', error: diagnostics.error, retry: () => void diagnostics.refetch(), retrying: diagnostics.isFetching }

  const environment = diagnostics.data.environment
  // A result from the other environment (before a switch) is not shown as this one's.
  const connectionResult = testConnection.data?.environment === environment ? testConnection.data : null
  const headersResult = testHeaders.data?.environment === environment ? testHeaders.data : null

  return {
    state: 'ready',
    diagnostics: diagnostics.data,
    environment,
    refreshing: diagnostics.isFetching,
    refresh: () => void diagnostics.refetch(),
    connection: {
      result: connectionResult,
      running: testConnection.isPending,
      error: testConnection.isError ? errorMessage(testConnection.error) : null,
      run: () => testConnection.mutate(undefined)
    },
    headers: {
      result: headersResult,
      running: testHeaders.isPending,
      error: testHeaders.isError ? errorMessage(testHeaders.error) : null,
      run: () => testHeaders.mutate(undefined)
    },
    developerHubUrl: environment === 'production' ? HMRC_DEVELOPER_HUB_URL : null
  }
}

// ── API log ──────────────────────────────────────────────────────────────────

/** The API log's filters as the screen holds them: '' is not filtered on. */
export interface HmrcApiLogFilters {
  from: string | null
  to: string | null
  api: string
  /** An HTTP status, 'none' for no answer, or ''. */
  status: string
  errorCode: string
  /** A client's id, as a string, or ''. */
  clientId: string
}

export const EMPTY_API_LOG_FILTERS: HmrcApiLogFilters = { from: null, to: null, api: '', status: '', errorCode: '', clientId: '' }

/** The filters as the channel takes them. */
export function apiLogQuery(f: HmrcApiLogFilters): HmrcApiLogQuery {
  return {
    from: f.from,
    to: f.to,
    api: f.api || null,
    status: f.status === '' ? null : f.status === 'none' ? 'none' : Number(f.status),
    errorCode: f.errorCode || null,
    clientId: f.clientId === '' ? null : Number(f.clientId)
  }
}

export interface HmrcApiLogState {
  filters: HmrcApiLogFilters
  setFilters: (f: HmrcApiLogFilters) => void
  /** Some filter is chosen. */
  filtered: boolean
  clear: () => void
  /** The first page (with the filters' choices), once read; kept while new filters are read. */
  page: HmrcApiLogPage | null
  /** The first page and every page shown after it. */
  entries: HmrcApiLogEntryInfo[]
  loading: boolean
  refreshing: boolean
  error: unknown
  retry: () => void
  hasMore: boolean
  loadMore: () => void
  loadingMore: boolean
  moreError: string | null
  exportCsv: () => void
  exporting: boolean
}

interface MorePages {
  key: string
  entries: HmrcApiLogEntryInfo[]
  nextBeforeId: number | null
  loading: boolean
  error: string | null
}

export function useHmrcApiLog(): HmrcApiLogState {
  const [filters, setFilters] = useState<HmrcApiLogFilters>(EMPTY_API_LOG_FILTERS)
  const query = apiLogQuery(filters)
  const key = JSON.stringify(query)
  const first = useApiQuery('hmrcApiLog.list', { ...query, limit: HMRC_API_LOG_PAGE }, { placeholderData: keepPreviousData })
  const exportMutation = useApiMutation('hmrcApiLog.export')
  const [more, setMore] = useState<MorePages>({ key, entries: [], nextBeforeId: null, loading: false, error: null })
  const extra: MorePages = more.key === key ? more : { key, entries: [], nextBeforeId: null, loading: false, error: null }

  const page = first.data ?? null
  const entries = page ? [...page.entries, ...extra.entries] : []
  const nextBeforeId = extra.entries.length ? extra.nextBeforeId : (page?.nextBeforeId ?? null)
  const filtered = JSON.stringify(filters) !== JSON.stringify(EMPTY_API_LOG_FILTERS)

  const loadMore = async (): Promise<void> => {
    if (nextBeforeId === null) return
    setMore((m) => ({ key, entries: m.key === key ? m.entries : [], nextBeforeId: m.key === key ? m.nextBeforeId : null, loading: true, error: null }))
    try {
      const next = await call('hmrcApiLog.list', { ...query, limit: HMRC_API_LOG_PAGE, beforeId: nextBeforeId })
      setMore((m) => (m.key === key ? { key, entries: [...m.entries, ...next.entries], nextBeforeId: next.nextBeforeId, loading: false, error: null } : m))
    } catch (err) {
      setMore((m) => (m.key === key ? { ...m, loading: false, error: errorMessage(err) } : m))
    }
  }

  const exportCsv = (): void =>
    exportMutation.mutate(query, {
      onSuccess: (r) => {
        if (r.saved) toast.success(`Saved ${plural(r.entries, 'entry', 'entries')} of the HMRC API log as CSV`, { description: r.path ?? undefined, durationMs: 9000 })
      },
      onError: (e) => toast.error('The HMRC API log couldn’t be saved', { description: errorMessage(e) })
    })

  return {
    filters,
    setFilters,
    filtered,
    clear: () => setFilters(EMPTY_API_LOG_FILTERS),
    page,
    entries,
    loading: first.isPending,
    refreshing: first.isFetching,
    error: first.isError ? first.error : null,
    retry: () => void first.refetch(),
    hasMore: nextBeforeId !== null,
    loadMore: () => void loadMore(),
    loadingMore: extra.loading,
    moreError: extra.error,
    exportCsv,
    exporting: exportMutation.isPending
  }
}
