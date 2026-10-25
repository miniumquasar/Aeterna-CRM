/**
 * Companies House Streaming API service
 * Docs: https://developer.company-information.service.gov.uk/api/docs/streaming/
 *
 * Available streams:
 *   /companies                              — basic company info changes
 *   /filings                                — filing history events
 *   /insolvency-cases                       — insolvency events
 *   /charges                                — charges events
 *   /officers                               — officer appointment/resignation
 *   /persons-with-significant-control       — PSC changes
 *   /disqualified-officers                  — disqualification events
 *   /company-exemptions                     — exemption changes
 *   /persons-with-significant-control-statements — PSC statements
 *
 * Each stream is a long-running HTTP GET that returns newline-delimited JSON.
 * Auth: Basic, username = API key, password = "" (empty string)
 * Resuming: append ?timepoint=<sequenceId> to resume from a specific event
 */

import * as http from 'http'
import * as https from 'https'
import { EventEmitter } from 'events'
import type { CHStreamEvent, CHStreamStatus } from '@shared/types'

let streamBase: { protocol: string; hostname: string; port: number | undefined } = { protocol: 'https:', hostname: 'stream.companieshouse.gov.uk', port: undefined }

/**
 * Points the streams at another address — only for checking the app against a
 * stand-in Companies House on this computer; index.ts allows it in development
 * builds alone.
 */
export function setStreamBase(url: string): void {
  const u = new URL(url)
  streamBase = { protocol: u.protocol, hostname: u.hostname, port: u.port ? Number(u.port) : undefined }
}

// All available CH streaming endpoints
export type CHStreamEndpoint =
  | '/companies'
  | '/filings'
  | '/insolvency-cases'
  | '/charges'
  | '/officers'
  | '/persons-with-significant-control'
  | '/disqualified-officers'
  | '/company-exemptions'
  | '/persons-with-significant-control-statements'

export const CH_STREAM_ENDPOINTS: Record<CHStreamEndpoint, string> = {
  '/companies': 'Company Information',
  '/filings': 'Filing History',
  '/insolvency-cases': 'Insolvency Cases',
  '/charges': 'Charges',
  '/officers': 'Officers',
  '/persons-with-significant-control': 'Persons with Significant Control',
  '/disqualified-officers': 'Disqualified Officers',
  '/company-exemptions': 'Company Exemptions',
  '/persons-with-significant-control-statements': 'PSC Statements',
}

// All streams are relevant for an accounting firm — subscribe to everything by default
export const DEFAULT_STREAMS: CHStreamEndpoint[] = [
  '/filings',
  '/companies',
  '/officers',
  '/persons-with-significant-control',
  '/charges',
  '/insolvency-cases',
  '/disqualified-officers',
  '/company-exemptions',
  '/persons-with-significant-control-statements',
]

export const streamEmitter = new EventEmitter()
streamEmitter.setMaxListeners(30)
// An 'error' event with no listener would throw: the stream's problems are shown, never fatal.
streamEmitter.on('error', () => undefined)

/**
 * No data at all (not even Companies House's heartbeat) for this long means the
 * connection has died — as it does when the computer sleeps — so connect again.
 */
const SILENT_MS = 120_000

interface StreamState {
  active: boolean
  req: ReturnType<typeof https.request> | null
  reconnectTimer: ReturnType<typeof setTimeout> | null
  lastTimepoint: number | null
  eventCount: number
  status: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'stopped' | 'error'
  errorMessage?: string
}

const streams = new Map<CHStreamEndpoint, StreamState>()
let globalApiKey: string | null = null

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Connects to each stream. `from` gives the last timepoint seen per stream (saved
 * at the previous run), so nothing published while the app was closed is missed —
 * as far back as Companies House keeps.
 */
export function startStreaming(apiKey: string, endpoints: CHStreamEndpoint[] = DEFAULT_STREAMS, from: Partial<Record<CHStreamEndpoint, number>> = {}): void {
  globalApiKey = apiKey
  for (const ep of endpoints) {
    if (!streams.has(ep) || !streams.get(ep)!.active) {
      startStream(apiKey, ep, from[ep])
    }
  }
}

/** The last timepoint seen on each stream, to save and resume from. */
export function getTimepoints(): Partial<Record<CHStreamEndpoint, number>> {
  const out: Partial<Record<CHStreamEndpoint, number>> = {}
  for (const [ep, s] of streams.entries()) if (s.lastTimepoint != null) out[ep] = s.lastTimepoint
  return out
}

export function stopStreaming(): void {
  globalApiKey = null
  for (const [ep, state] of streams.entries()) {
    stopStream(ep, state)
  }
  streams.clear()
}

export function stopStream(ep: CHStreamEndpoint, state?: StreamState): void {
  const s = state ?? streams.get(ep)
  if (!s) return
  s.active = false
  s.status = 'stopped'
  if (s.req) { s.req.destroy(); s.req = null }
  if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null }
}

export function getStreamStatus(): Record<CHStreamEndpoint, { status: string; eventCount: number; error?: string }> {
  const result: Record<string, { status: string; eventCount: number; error?: string }> = {}
  for (const [ep, s] of streams.entries()) {
    result[ep] = { status: s.status, eventCount: s.eventCount, error: s.errorMessage }
  }
  return result
}

/** Every stream's state, for Settings and Activity. */
export function streamStatusList(): CHStreamStatus[] {
  return (Object.keys(CH_STREAM_ENDPOINTS) as CHStreamEndpoint[]).map((ep) => {
    const s = streams.get(ep)
    return { endpoint: ep, label: CH_STREAM_ENDPOINTS[ep], status: s?.status ?? 'idle', eventCount: s?.eventCount ?? 0, error: s?.errorMessage }
  })
}

export function isStreaming(): boolean {
  for (const s of streams.values()) {
    if (s.active && s.status === 'connected') return true
  }
  return false
}

export function getActiveEndpoints(): CHStreamEndpoint[] {
  return [...streams.entries()].filter(([, s]) => s.active).map(([ep]) => ep)
}

// ─── Internal ────────────────────────────────────────────────────────────────

function startStream(apiKey: string, ep: CHStreamEndpoint, from?: number): void {
  const existing = streams.get(ep)
  if (existing?.active) return

  const state: StreamState = {
    active: true,
    req: null,
    reconnectTimer: null,
    lastTimepoint: existing?.lastTimepoint ?? (typeof from === 'number' && Number.isFinite(from) ? from : null),
    eventCount: existing?.eventCount ?? 0,
    status: 'connecting'
  }
  streams.set(ep, state)
  connect(apiKey, ep, state, 5000)
}

function connect(apiKey: string, ep: CHStreamEndpoint, state: StreamState, retryDelay: number): void {
  if (!state.active) return

  state.status = 'connecting'
  streamEmitter.emit('status', ep, state.status)

  const credentials = Buffer.from(`${apiKey}:`).toString('base64')

  // Build path — append timepoint if we have one (resume from last seen event)
  const path = state.lastTimepoint != null
    ? `${ep}?timepoint=${state.lastTimepoint}`
    : ep

  const options: https.RequestOptions = {
    hostname: streamBase.hostname,
    port: streamBase.port,
    path,
    method: 'GET',
    headers: {
      Authorization: `Basic ${credentials}`,
      Accept: 'application/json'
    }
  }

  const req = (streamBase.protocol === 'http:' ? http : https).request(options, (res) => {
    if (res.statusCode === 401) {
      res.resume()
      setError(state, ep, 'Companies House refused the streaming key. The stream needs its own key (not the REST API key): check Settings → Companies House.')
      stopStream(ep, state)
      state.status = 'error'
      return
    }
    if (res.statusCode === 403) {
      res.resume()
      setError(state, ep, `This streaming key can't use ${CH_STREAM_ENDPOINTS[ep]}. Check the key's streams at developer.company-information.service.gov.uk.`)
      stopStream(ep, state)
      state.status = 'error'
      return
    }
    if (res.statusCode === 416) {
      // The saved timepoint is older than Companies House keeps: start again from now.
      res.resume()
      state.lastTimepoint = null
      scheduleReconnect(apiKey, ep, state, 1000)
      return
    }
    if (res.statusCode === 429) {
      // Rate limited — back off longer
      res.resume()
      scheduleReconnect(apiKey, ep, state, Math.min(retryDelay * 4, 120_000))
      return
    }
    if (res.statusCode !== 200) {
      res.resume()
      scheduleReconnect(apiKey, ep, state, Math.min(retryDelay * 2, 60_000))
      return
    }

    state.status = 'connected'
    streamEmitter.emit('status', ep, state.status)

    let buffer = ''
    // Whole characters only: a name split across two chunks still reads correctly.
    res.setEncoding('utf8')

    res.on('data', (chunk: string) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || trimmed === 'heartbeat') continue
        try {
          const raw = JSON.parse(trimmed)
          // Extract timepoint from event for resumption
          if (raw.event?.timepoint != null) {
            state.lastTimepoint = raw.event.timepoint as number
          }
          const event: CHStreamEvent = {
            resource_kind: raw.resource_kind ?? ep.replace('/', ''),
            resource_id: raw.resource_id ?? '',
            resource_uri: raw.resource_uri ?? '',
            data: raw.data ?? {},
            published_at: raw.event?.published_at ?? new Date().toISOString(),
            endpoint: ep,
            timepoint: raw.event?.timepoint,
            event_type: raw.event?.type === 'deleted' ? 'deleted' : 'changed',
            fields_changed: Array.isArray(raw.event?.fields_changed) ? raw.event.fields_changed.map(String) : undefined
          }
          state.eventCount++
          streamEmitter.emit('event', event)
          streamEmitter.emit(`event:${ep}`, event)
        } catch {
          // ignore malformed lines
        }
      }
    })

    res.on('end', () => {
      if (state.active) {
        state.status = 'reconnecting'
        scheduleReconnect(apiKey, ep, state, Math.min(retryDelay * 2, 60_000))
      }
    })

    res.on('error', () => {
      if (state.active) {
        state.status = 'reconnecting'
        scheduleReconnect(apiKey, ep, state, retryDelay)
      }
    })
  })

  req.on('error', (err) => {
    if (state.active) {
      state.status = 'reconnecting'
      streamEmitter.emit('connectionError', ep, err.message)
      scheduleReconnect(apiKey, ep, state, retryDelay)
    }
  })
  // A connection gone quiet (sleep, a dropped network) is closed, which reconnects it from the last event.
  req.setTimeout(SILENT_MS, () => req.destroy(new Error('No data from Companies House for two minutes')))

  req.end()
  state.req = req
}

function scheduleReconnect(apiKey: string, ep: CHStreamEndpoint, state: StreamState, delay: number): void {
  if (state.reconnectTimer) clearTimeout(state.reconnectTimer)
  if (state.active) {
    state.status = 'reconnecting'
    streamEmitter.emit('status', ep, state.status)
  }
  state.reconnectTimer = setTimeout(() => {
    if (state.active) connect(apiKey, ep, state, Math.min(delay * 1.5, 60_000))
  }, delay)
}

function setError(state: StreamState, ep: CHStreamEndpoint, message: string): void {
  state.status = 'error'
  state.errorMessage = message
  streamEmitter.emit('error', ep, message)
}
