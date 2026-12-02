/**
 * Settings → Companies House: state and actions for
 * CompaniesHouseSectionView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the integrations domain.
 *
 * The channels:
 *  - `companiesHouse.settings`: the saved keys (hints only), the regular
 *    check and the stream's settings, and whether this person may change them;
 *  - `companiesHouse.status`: how the watch stands, polled every two seconds
 *    while a check runs, and read again on `companiesHouse.changed`;
 *  - `companiesHouse.checkProgressed`: when a check seen running finishes,
 *    a toast with the status line's counts (C2.7), or a warning with why it
 *    stopped (07 §16.3 item 2);
 *  - `companiesHouse.checkNow`, `companiesHouse.testKey` and
 *    `companiesHouse.saveSettings` (once for the API key and the regular
 *    check, once for the stream, each with its own toast and busy state).
 *
 * Every save and the check invalidate through COMPANIES_HOUSE_QUERIES.
 *
 *   const ch = useCompaniesHouseSection()
 *   if (ch.state === 'ready') <CompaniesHouseSectionView {...ch} />
 */
import { useRef, useState } from 'react'
import type { ChSettings, ChStreamEndpoint, ChWatchStatus } from '@shared/contracts/integrations'
import { CH_STREAM_ENDPOINTS, CH_STREAM_LABELS } from '@shared/domain/companies-house'
import { roleAtLeast } from '@shared/domain/roles'
import { toast } from '@renderer/components/ui'
import { COMPANIES_HOUSE_QUERIES } from '@renderer/screens/companies-house/kit'
import { useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'

/** One stream to follow, as its checkbox shows it. */
export interface ChStreamRow {
  endpoint: ChStreamEndpoint
  label: string
  checked: boolean
  /** How the stream is doing ('Connected · 3 events'), while the stream is on and it has started. */
  description: string | undefined
}

export interface CompaniesHouseSectionReady {
  state: 'ready'
  settings: ChSettings
  status: ChWatchStatus
  /** Opens the watch screen on Red flags; undefined for anyone below manager (routes.ts). */
  openWatch: (() => void) | undefined
  /** Opens the watch screen on its Not found tab (C2.6); undefined for anyone below manager. */
  openNotFound: (() => void) | undefined
  checkNow: () => void
  checking: boolean
  /** The REST API key typed, not yet saved. */
  apiKey: string
  setApiKey: (key: string) => void
  /** Whether a key is typed (spaces aside). */
  keyTyped: boolean
  /** What the last test of a key said. */
  tested: { ok: boolean; message: string } | null
  /** Tests the key typed, or the saved key when none is typed. */
  testKey: () => void
  testing: boolean
  saveKey: () => void
  removeKey: () => void
  setDailyCheck: (on: boolean) => void
  savingKey: boolean
  /** The streaming key typed, not yet saved. */
  streamKey: string
  setStreamKey: (key: string) => void
  /** Whether a streaming key is typed (spaces aside). */
  streamKeyTyped: boolean
  saveStreamKey: () => void
  removeStreamKey: () => void
  setStreaming: (on: boolean) => void
  /** Every stream that can be followed, in CH_STREAM_ENDPOINTS order. */
  streams: ChStreamRow[]
  toggleStream: (endpoint: ChStreamEndpoint, on: boolean) => void
  savingStream: boolean
}

export type CompaniesHouseSectionState =
  | { state: 'loading' }
  | { state: 'error'; title: string; error: ApiCallError; retry: () => void; retrying: boolean }
  | CompaniesHouseSectionReady

/** How one stream is doing, for its checkbox; nothing while the stream is off or the stream hasn't started. */
function streamDescription(enabled: boolean, st: ChWatchStatus['stream']['streams'][number] | undefined): string | undefined {
  if (!enabled || !st || st.status === 'idle') return undefined
  const word = st.status === 'connected' ? 'Connected' : st.status === 'error' ? 'Error' : st.status.charAt(0).toUpperCase() + st.status.slice(1)
  return `${word}${st.events ? ` · ${plural(st.events, 'event')}` : ''}`
}

export function useCompaniesHouseSection(): CompaniesHouseSectionState {
  const settings = useApiQuery('companiesHouse.settings', undefined)
  const status = useApiQuery('companiesHouse.status', undefined, { refetchInterval: (q) => (q.state.data?.running ? 2_000 : false) })
  useApiEvent('companiesHouse.changed', () => void status.refetch())
  // When the check goes from running to finished, say so with the status line's counts (C2.7); never for a check that wasn't seen running.
  const wasRunning = useRef(false)
  useApiEvent('companiesHouse.checkProgressed', (progress) => {
    const finished = progress === null && (wasRunning.current || !!status.data?.running)
    wasRunning.current = progress !== null
    // A run that stopped (read-only, the lease lost, an error) warns with why, never cheers (07 §16.3 item 2).
    void status.refetch().then((r) => {
      if (!finished || !r.data) return
      const stopped = r.data.lastRun?.stoppedBecause
      if (stopped) toast.warning('The check stopped', { description: stopped })
      else toast.success('The check finished', { description: r.data.text })
    })
  })

  const check = useApiMutation('companiesHouse.checkNow', {
    invalidates: COMPANIES_HOUSE_QUERIES,
    onSuccess: (r) => (r.started ? toast.info(`Checking ${plural(r.total, 'client company', 'client companies')}`, { description: 'Changes appear on each client’s Companies House tab and as notifications.' }) : toast.warning('The check didn’t start', { description: r.reason ?? undefined })),
    onError: (e) => toast.error('The check couldn’t start', { description: e.message })
  })

  const [apiKey, setApiKey] = useState('')
  const [tested, setTested] = useState<{ ok: boolean; message: string } | null>(null)
  const test = useApiMutation('companiesHouse.testKey', { onSuccess: setTested, onError: (e) => setTested({ ok: false, message: e.message }) })
  const saveKey = useApiMutation('companiesHouse.saveSettings', {
    invalidates: COMPANIES_HOUSE_QUERIES,
    onSuccess: () => {
      setApiKey('')
      setTested(null)
      toast.success('Companies House settings saved')
    },
    onError: (e) => toast.error('The settings couldn’t be saved', { description: e.message })
  })

  const [streamKey, setStreamKey] = useState('')
  const saveStream = useApiMutation('companiesHouse.saveSettings', {
    invalidates: COMPANIES_HOUSE_QUERIES,
    onSuccess: () => {
      setStreamKey('')
      toast.success('Streaming settings saved')
    },
    onError: (e) => toast.error('The settings couldn’t be saved', { description: e.message })
  })

  // The watch screen is for managers and partners (routes.ts), so only they get the way there.
  const actor = useActor()

  if (settings.isPending || status.isPending) return { state: 'loading' }
  if (settings.isError) return { state: 'error', title: 'The Companies House settings couldn’t be read', error: settings.error, retry: () => void settings.refetch(), retrying: settings.isFetching }
  if (status.isError) return { state: 'error', title: 'The Companies House watch couldn’t be read', error: status.error, retry: () => void status.refetch(), retrying: status.isFetching }

  const s = settings.data
  const st = status.data
  const canOpen = roleAtLeast(actor?.role, 'manager')
  const typedKey = apiKey.trim()
  const typedStreamKey = streamKey.trim()

  return {
    state: 'ready',
    settings: s,
    status: st,
    openWatch: canOpen ? (): void => navigate('companiesHouseWatch') : undefined,
    openNotFound: canOpen ? (): void => navigate('companiesHouseWatch', { tab: 'notFound' }) : undefined,
    checkNow: () => check.mutate(undefined),
    checking: check.isPending,
    apiKey,
    setApiKey,
    keyTyped: typedKey !== '',
    tested,
    testKey: () => test.mutate(typedKey ? { apiKey: typedKey } : {}),
    testing: test.isPending,
    saveKey: () => saveKey.mutate({ apiKey: typedKey }),
    removeKey: () => saveKey.mutate({ apiKey: null }),
    setDailyCheck: (on) => saveKey.mutate({ dailyCheck: on }),
    savingKey: saveKey.isPending,
    streamKey,
    setStreamKey,
    streamKeyTyped: typedStreamKey !== '',
    saveStreamKey: () => saveStream.mutate({ streamKey: typedStreamKey }),
    removeStreamKey: () => saveStream.mutate({ streamKey: null }),
    setStreaming: (on) => saveStream.mutate({ streamingEnabled: on }),
    streams: CH_STREAM_ENDPOINTS.map((endpoint) => ({
      endpoint,
      label: CH_STREAM_LABELS[endpoint],
      checked: s.streaming.streams.includes(endpoint),
      description: streamDescription(s.streaming.enabled, st.stream.streams.find((x) => x.endpoint === endpoint))
    })),
    toggleStream: (endpoint, on) => saveStream.mutate({ streams: on ? [...new Set([...s.streaming.streams, endpoint])] : s.streaming.streams.filter((x) => x !== endpoint) }),
    savingStream: saveStream.isPending
  }
}
