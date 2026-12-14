/**
 * The Companies House Streaming API: each stream is a long-running GET that
 * answers newline-delimited JSON, one event a line, with a heartbeat line
 * when nothing is happening. The app keeps every stream's last timepoint,
 * so a connection that drops (the computer sleeps, the network goes) or an
 * app that was closed picks up from where it got to — as far back as
 * Companies House keeps (a 416 means further back than that: it starts
 * again from now).
 *
 * The connection itself is behind `connect`, so tests can play Companies
 * House; the real one goes through Chromium's network stack (Electron's
 * `net.fetch`), and so the way this PC's proxy settings say, as every
 * outbound call does (04_TRD.md §10.6, OD-16).
 */
import type { ChStreamEndpoint, ChStreamState, ChStreamStatus } from '@shared/contracts/integrations'
import { CH_STREAM_LABELS } from '@shared/domain/companies-house'

export const CH_STREAM_BASE = 'https://stream.companieshouse.gov.uk'

/** No data at all (not even the heartbeat) for this long means the connection has died, as it does after sleep. */
export const SILENT_MS = 120_000

export interface ChStreamEvent {
  endpoint: ChStreamEndpoint
  resourceKind: string
  resourceId: string
  resourceUri: string
  data: Record<string, unknown>
  publishedAt: string | null
  timepoint: number | null
  type: 'changed' | 'deleted'
  /** The fields this event changed, when Companies House says ("appointed_on"). */
  fieldsChanged: string[] | null
}

/** One line of a stream as an event, or null for the heartbeat and anything unreadable. */
export function parseStreamLine(line: string, endpoint: ChStreamEndpoint): ChStreamEvent | null {
  const trimmed = line.trim()
  if (!trimmed || trimmed === 'heartbeat') return null
  let raw: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    raw = parsed as Record<string, unknown>
  } catch {
    return null
  }
  const event = raw.event && typeof raw.event === 'object' ? (raw.event as Record<string, unknown>) : {}
  const timepoint = typeof event.timepoint === 'number' && Number.isFinite(event.timepoint) ? event.timepoint : null
  return {
    endpoint,
    resourceKind: typeof raw.resource_kind === 'string' ? raw.resource_kind : endpoint.slice(1),
    resourceId: typeof raw.resource_id === 'string' ? raw.resource_id : '',
    resourceUri: typeof raw.resource_uri === 'string' ? raw.resource_uri : '',
    data: raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data) ? (raw.data as Record<string, unknown>) : {},
    publishedAt: typeof event.published_at === 'string' ? event.published_at : null,
    timepoint,
    type: event.type === 'deleted' ? 'deleted' : 'changed',
    fieldsChanged: Array.isArray(event.fields_changed) ? event.fields_changed.map(String) : null
  }
}

/** A live connection, as the streamer drives it. */
export interface StreamConnection {
  /** Stops it; no more callbacks after this. */
  close(): void
}

export interface ConnectHandlers {
  onStatus(status: number): void
  onLine(line: string): void
  onEnd(): void
  onError(message: string): void
}

/** Opens a stream; `handlers` hear what happens. */
export type Connect = (url: string, headers: Record<string, string>, handlers: ConnectHandlers) => StreamConnection

/** The part of a fetch a stream needs: the status, and the body as it arrives. */
export type StreamFetch = (url: string, init: RequestInit) => Promise<Pick<Response, 'status' | 'body'>>

/** Electron's net.fetch, loaded when a stream opens, so this module still loads under plain Node. */
const electronFetch: StreamFetch = async (url, init) => {
  const { net } = await import('electron')
  return net.fetch(url, init)
}

const SILENT_MESSAGE = 'No data from Companies House for two minutes'

/**
 * Opens streams through `fetch`. Each reads its body as it arrives and hands
 * on whole lines, a name split across two pieces read whole. Nothing is
 * kept in Chromium's HTTP cache, and a redirect is refused rather than
 * followed (it would go somewhere the egress register doesn't list, the key
 * with it). A connection gone quiet for SILENT_MS (sleep, a dropped network)
 * is given up, which reconnects it from the last event; after `close()`
 * nothing more is heard.
 */
export function fetchConnect(fetch: StreamFetch = electronFetch): Connect {
  return (url, headers, handlers) => {
    const controller = new AbortController()
    let closed = false
    let silent = false
    let quiet: ReturnType<typeof setTimeout> | null = null
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
    const hush = (): void => {
      if (quiet) clearTimeout(quiet)
      quiet = null
    }
    const stopListening = (): void => {
      hush()
      controller.abort()
      void reader?.cancel().catch(() => undefined)
    }
    // Every piece of data, the heartbeat included, starts the two minutes again.
    const heard = (): void => {
      hush()
      quiet = setTimeout(() => {
        silent = true
        stopListening()
      }, SILENT_MS)
      quiet.unref?.()
    }
    const listen = async (): Promise<void> => {
      heard()
      const res = await fetch(url, { method: 'GET', headers, cache: 'no-store', redirect: 'error', signal: controller.signal })
      if (!closed) handlers.onStatus(res.status)
      if (closed || res.status !== 200 || !res.body) {
        hush()
        await res.body?.cancel().catch(() => undefined)
        if (!closed && res.status === 200) handlers.onEnd()
        return
      }
      reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (closed) return
        if (silent) throw new Error(SILENT_MESSAGE)
        if (done) break
        heard()
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          handlers.onLine(line)
          if (closed) return
        }
      }
      hush()
      handlers.onEnd()
    }
    listen().catch((err: unknown) => {
      hush()
      if (!closed) handlers.onError(silent ? SILENT_MESSAGE : err instanceof Error && err.message ? err.message : String(err))
    })
    return {
      close() {
        closed = true
        stopListening()
      }
    }
  }
}

/** The streams' own connection: Chromium's network stack, and with it the OS proxy. */
export const netConnect: Connect = fetchConnect()

interface StreamState {
  active: boolean
  connection: StreamConnection | null
  reconnectTimer: ReturnType<typeof setTimeout> | null
  lastTimepoint: number | null
  events: number
  status: ChStreamState
  error: string | null
  retryDelay: number
}

export interface StreamerOptions {
  connect?: Connect
  base?: string
  onEvent: (event: ChStreamEvent) => void
  onStatus?: () => void
}

/**
 * Keeps the chosen streams connected with the streaming key, from the saved
 * timepoints, and hands every event to `onEvent`. `timepoints()` says where
 * each stream has got to, to save.
 */
export class Streamer {
  private readonly streams = new Map<ChStreamEndpoint, StreamState>()
  private readonly connect: Connect
  private readonly base: string
  private key: string | null = null

  constructor(private readonly options: StreamerOptions) {
    this.connect = options.connect ?? netConnect
    this.base = (options.base ?? CH_STREAM_BASE).replace(/\/+$/, '')
  }

  start(key: string, endpoints: readonly ChStreamEndpoint[], from: Partial<Record<ChStreamEndpoint, number>> = {}): void {
    this.stop()
    this.key = key
    for (const ep of endpoints) {
      const state: StreamState = { active: true, connection: null, reconnectTimer: null, lastTimepoint: from[ep] ?? null, events: 0, status: 'connecting', error: null, retryDelay: 5_000 }
      this.streams.set(ep, state)
      this.open(ep, state)
    }
    this.options.onStatus?.()
  }

  stop(): void {
    for (const state of this.streams.values()) {
      state.active = false
      state.status = 'stopped'
      if (state.reconnectTimer) clearTimeout(state.reconnectTimer)
      state.reconnectTimer = null
      state.connection?.close()
      state.connection = null
    }
    this.streams.clear()
    this.key = null
  }

  /** The last timepoint seen on each stream, to save and resume from. */
  timepoints(): Partial<Record<ChStreamEndpoint, number>> {
    const out: Partial<Record<ChStreamEndpoint, number>> = {}
    for (const [ep, s] of this.streams) if (s.lastTimepoint !== null) out[ep] = s.lastTimepoint
    return out
  }

  /** Every stream's state, for Settings and Activity (streams not followed show as idle). */
  status(): ChStreamStatus[] {
    return (Object.keys(CH_STREAM_LABELS) as ChStreamEndpoint[]).map((ep) => {
      const s = this.streams.get(ep)
      return { endpoint: ep, label: CH_STREAM_LABELS[ep], status: s?.status ?? 'idle', events: s?.events ?? 0, error: s?.error ?? null }
    })
  }

  get connected(): number {
    return [...this.streams.values()].filter((s) => s.status === 'connected').length
  }

  private open(ep: ChStreamEndpoint, state: StreamState): void {
    if (!state.active || !this.key) return
    state.status = 'connecting'
    const url = `${this.base}${ep}${state.lastTimepoint !== null ? `?timepoint=${state.lastTimepoint}` : ''}`
    const headers = { Authorization: `Basic ${Buffer.from(`${this.key}:`).toString('base64')}`, Accept: 'application/json' }
    let ended = false
    state.connection = this.connect(url, headers, {
      onStatus: (code) => {
        if (!state.active) return
        if (code === 200) {
          state.status = 'connected'
          state.error = null
          state.retryDelay = 5_000
          this.options.onStatus?.()
          return
        }
        ended = true
        if (code === 401) {
          this.fail(state, 'Companies House refused the streaming key. The stream needs its own key (not the REST API key): check Settings → Companies House.')
        } else if (code === 403) {
          this.fail(state, `This streaming key can’t use ${CH_STREAM_LABELS[ep]}. Check the key’s streams at developer.company-information.service.gov.uk.`)
        } else if (code === 416) {
          // The saved timepoint is older than Companies House keeps: start again from now.
          state.lastTimepoint = null
          this.reconnect(ep, state, 1_000)
        } else if (code === 429) {
          this.reconnect(ep, state, Math.min(state.retryDelay * 4, 120_000))
        } else {
          this.reconnect(ep, state, Math.min(state.retryDelay * 2, 60_000))
        }
      },
      onLine: (line) => {
        if (!state.active) return
        const event = parseStreamLine(line, ep)
        if (!event) return
        if (event.timepoint !== null) state.lastTimepoint = event.timepoint
        state.events += 1
        this.options.onEvent(event)
      },
      onEnd: () => {
        if (!state.active || ended) return
        ended = true
        this.reconnect(ep, state, Math.min(state.retryDelay * 2, 60_000))
      },
      onError: () => {
        if (!state.active || ended) return
        ended = true
        this.reconnect(ep, state, state.retryDelay)
      }
    })
  }

  private fail(state: StreamState, message: string): void {
    state.status = 'error'
    state.error = message
    state.active = false
    state.connection?.close()
    state.connection = null
    this.options.onStatus?.()
  }

  private reconnect(ep: ChStreamEndpoint, state: StreamState, delay: number): void {
    if (!state.active) return
    state.status = 'reconnecting'
    state.connection?.close()
    state.connection = null
    if (state.reconnectTimer) clearTimeout(state.reconnectTimer)
    this.options.onStatus?.()
    state.reconnectTimer = setTimeout(() => {
      state.reconnectTimer = null
      state.retryDelay = Math.min(delay * 1.5, 60_000)
      if (state.active) this.open(ep, state)
    }, delay)
    state.reconnectTimer.unref?.()
  }
}
