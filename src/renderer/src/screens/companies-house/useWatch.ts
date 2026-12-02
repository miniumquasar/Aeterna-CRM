/**
 * The Companies House watch screen's state and actions (07 §16.2): how the
 * watch stands (`companiesHouse.status`: the status line, the four tiles,
 * the last check), the companies with a red flag as last seen
 * (`companiesHouse.flagged`), Check every client company now (the same
 * `companiesHouse.checkNow` as Settings → Companies House), the clients
 * whose record differs from the register as last seen
 * (`companiesHouse.differing`; OD-27 (a): the check brings in only the
 * company status), and the row actions: open the client's Companies House
 * tab, update the client from Companies House (the existing dialog), open
 * Risk; and the Changes tab (`companiesHouse.changes`, read only while the
 * tab is open, red flags first and then newest first, filtered by period,
 * red flags only, kind of change and client); and the Not found tab
 * (`companiesHouse.notFoundList`, read while the tab is open), each with
 * Open client on the Registers tab and Search the register. Every call is here;
 * WatchScreen.tsx only draws what this returns. Managers and partners see
 * every client, staff their own: main scopes the rows. The screen opens on
 * the tab its route names (`params.tab`: `flags`, `changes` or `notFound`;
 * anything else is Red flags), a later visit naming another tab switches to
 * it, and the tab a person then picks is theirs.
 *
 *   const w = useWatch(params.tab)
 *   if (w.state === 'ready' && w.flagged.length) w.openClient(w.flagged[0].client.id)
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { roleAtLeast } from '@shared/domain/roles'
import type { ChChange, ChChangeCategory, ChDifferingClient, ChFlaggedCompany, ChNotFoundCompany, ChWatchStatus } from '@shared/contracts/integrations'
import { CH_CHANGE_CATEGORIES, CH_CHANGE_CATEGORY_LABELS } from '@shared/domain/companies-house'
import { toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'

/** The screen's tabs. */
export type WatchTab = 'flags' | 'changes' | 'notFound'

/** The tab a route's `tab` parameter names, or Red flags for a missing or unknown one. */
export function watchTab(value: unknown): WatchTab {
  return value === 'changes' || value === 'notFound' ? value : 'flags'
}

/** The public register's company search, opened outside the app. */
const REGISTER_SEARCH = 'https://find-and-update.company-information.service.gov.uk/search/companies?q='

/** The companies the check couldn't find: read only while the Not found tab is open. */
export type WatchNotFound = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | { state: 'ready'; rows: ChNotFoundCompany[] }

/** How far back the Changes tab looks, in days (07 §16.2). "Today" is the last day, as on Activity → Today. */
export const CHANGE_PERIODS = [
  { value: '1', label: 'Today' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '365 days' }
] as const
export type ChangePeriod = (typeof CHANGE_PERIODS)[number]['value']

/** Every kind of change, for the Changes tab's filter. */
export const CHANGE_CATEGORY_OPTIONS: readonly { value: ChChangeCategory; label: string }[] = CH_CHANGE_CATEGORIES.map((c) => ({ value: c, label: CH_CHANGE_CATEGORY_LABELS[c] }))

/** The client a change belongs to, as the client filter offers it. */
export interface WatchChangeClient {
  id: number
  code: string
  name: string
}

export interface WatchChangeFilters {
  period: ChangePeriod
  redFlagsOnly: boolean
  category: ChChangeCategory | null
  client: WatchChangeClient | null
}

const CHANGE_FILTERS: WatchChangeFilters = { period: '30', redFlagsOnly: false, category: null, client: null }

/** The changes in the chosen period: read only while the Changes tab is open. */
export type WatchChangeRows = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | { state: 'ready'; rows: ChChange[]; refreshing: boolean }

export interface WatchChanges {
  filters: WatchChangeFilters
  setFilters: (patch: Partial<WatchChangeFilters>) => void
  /** A filter other than the period is set. */
  filtered: boolean
  clearFilters: () => void
  /** The clients with a change in the period (and kind, and red flags only), by name, for the client filter. */
  clients: WatchChangeClient[]
  list: WatchChangeRows
}

/** The client whose record is being brought in line with the register, for the Update dialog. */
export interface WatchUpdating {
  clientId: number
  clientName: string
}

/** The clients that differ from the register: read on its own, so a failure doesn't hide the rest of the screen. */
export type WatchDiffering = { state: 'loading' } | { state: 'error'; retry: () => void; retrying: boolean } | { state: 'ready'; rows: ChDifferingClient[] }

export interface WatchReady {
  state: 'ready'
  tab: WatchTab
  setTab: (tab: WatchTab) => void
  status: ChWatchStatus
  /** Every watched company with a red flag as last seen, in client order. */
  flagged: ChFlaggedCompany[]
  /** A manager or partner: may start a check and update a client from the register. */
  canChange: boolean
  /** Why Check now can't be pressed, or null. */
  checkBlocked: string | null
  checking: boolean
  checkNow: () => void
  refreshing: boolean
  refresh: () => void
  /** The client's Companies House tab. */
  openClient: (clientId: number) => void
  openRisk: () => void
  differing: WatchDiffering
  /** The differing clients are listed under their count. */
  differingShown: boolean
  toggleDiffering: () => void
  updating: WatchUpdating | null
  startUpdate: (client: { id: number; name: string }) => void
  closeUpdate: () => void
  changes: WatchChanges
  notFound: WatchNotFound
  /** The client's Registers tab, where the company number is corrected. */
  openRegisters: (clientId: number) => void
  /** The public Companies House search for the client's name, to find the right number. */
  registerSearchUrl: (clientName: string) => string
}

export type WatchState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | WatchReady

export function useWatch(initialTab?: unknown): WatchState {
  const actor = useActor()
  const canChange = roleAtLeast(actor?.role, 'manager')
  const status = useApiQuery('companiesHouse.status', undefined, { refetchInterval: (q) => (q.state.data?.running ? 2_000 : false) })
  const flagged = useApiQuery('companiesHouse.flagged', {})
  const differing = useApiQuery('companiesHouse.differing', undefined)
  const [updating, setUpdating] = useState<WatchUpdating | null>(null)
  const [differingShown, setDifferingShown] = useState(false)
  const [tab, setTab] = useState<WatchTab>(() => watchTab(initialTab))
  // A later visit to the screen naming another tab (the route's parameter changed) switches to it.
  const [askedTab, setAskedTab] = useState(initialTab)
  if (initialTab !== askedTab) {
    setAskedTab(initialTab)
    setTab(watchTab(initialTab))
  }
  const [filters, setFilterState] = useState<WatchChangeFilters>(CHANGE_FILTERS)
  const changes = useApiQuery(
    'companiesHouse.changes',
    { days: Number(filters.period), redFlagsOnly: filters.redFlagsOnly || undefined, category: filters.category, limit: 1000 },
    { enabled: tab === 'changes', placeholderData: keepPreviousData }
  )
  const notFound = useApiQuery('companiesHouse.notFoundList', undefined, { enabled: tab === 'notFound' })
  const refresh = (): void => {
    void status.refetch()
    void flagged.refetch()
    void differing.refetch()
    if (tab === 'changes') void changes.refetch()
    if (tab === 'notFound') void notFound.refetch()
  }
  useApiEvent('companiesHouse.changed', refresh)
  useApiEvent('companiesHouse.checkProgressed', () => void status.refetch())
  const check = useApiMutation('companiesHouse.checkNow', {
    invalidates: ['companiesHouse.status'],
    onSuccess: (r) => (r.started ? toast.info(`Checking ${plural(r.total, 'client company', 'client companies')}`, { description: 'Red flags found appear here and as notifications.' }) : toast.warning('The check didn’t start', { description: r.reason ?? undefined })),
    onError: (e) => toast.error('The check couldn’t start', { description: e.message })
  })

  if (status.isPending || flagged.isPending) return { state: 'loading' }
  if (status.isError || flagged.isError) {
    const failed = status.isError ? status : flagged
    return { state: 'error', error: failed.error, retry: refresh, retrying: status.isFetching || flagged.isFetching }
  }
  const s = status.data
  return {
    state: 'ready',
    status: s,
    flagged: flagged.data,
    canChange,
    checkBlocked: !s.apiKey ? 'Add the practice’s API key in Settings → Companies House first.' : s.running ? 'A check is running.' : null,
    checking: check.isPending,
    checkNow: () => check.mutate(undefined),
    refreshing: status.isFetching || flagged.isFetching,
    refresh,
    openClient: (clientId) => navigate('clientFile', { clientId, tab: 'companiesHouse' }),
    openRisk: () => navigate('risk'),
    differing: differing.isPending ? { state: 'loading' } : differing.isError ? { state: 'error', retry: () => void differing.refetch(), retrying: differing.isFetching } : { state: 'ready', rows: differing.data },
    differingShown,
    toggleDiffering: () => setDifferingShown((v) => !v),
    updating,
    startUpdate: (client) => setUpdating({ clientId: client.id, clientName: client.name }),
    closeUpdate: () => {
      setUpdating(null)
      void flagged.refetch()
      void differing.refetch()
    },
    tab,
    setTab,
    changes: {
      filters,
      setFilters: (patch) => setFilterState((f) => ({ ...f, ...patch })),
      filtered: filters.redFlagsOnly || filters.category !== null || filters.client !== null,
      clearFilters: () => setFilterState((f) => ({ ...CHANGE_FILTERS, period: f.period })),
      clients: changeClients(changes.data ?? [], filters.client),
      list: changes.isPending
        ? { state: 'loading' }
        : changes.isError && !changes.data
          ? { state: 'error', error: changes.error, retry: () => void changes.refetch(), retrying: changes.isFetching }
          : { state: 'ready', rows: changeRows(changes.data ?? [], filters.client), refreshing: changes.isFetching }
    },
    notFound: notFound.isPending ? { state: 'loading' } : notFound.isError ? { state: 'error', error: notFound.error, retry: () => void notFound.refetch(), retrying: notFound.isFetching } : { state: 'ready', rows: notFound.data },
    openRegisters: (clientId) => navigate('clientFile', { clientId, tab: 'registers' }),
    registerSearchUrl: (clientName) => `${REGISTER_SEARCH}${encodeURIComponent(clientName)}`
  }
}

/** The changes for the chosen client (or every client), red flags first, then newest first as main returns them. */
function changeRows(rows: readonly ChChange[], client: WatchChangeClient | null): ChChange[] {
  const mine = client ? rows.filter((r) => r.client?.id === client.id) : [...rows]
  return mine.sort((a, b) => Number(b.redFlag) - Number(a.redFlag))
}

/** The clients with a change in the rows, by name; the chosen client stays on the list when it has none. */
function changeClients(rows: readonly ChChange[], chosen: WatchChangeClient | null): WatchChangeClient[] {
  const byId = new Map<number, WatchChangeClient>()
  for (const r of rows) if (r.client) byId.set(r.client.id, { id: r.client.id, code: r.client.code, name: r.client.name })
  if (chosen) byId.set(chosen.id, chosen)
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'))
}
