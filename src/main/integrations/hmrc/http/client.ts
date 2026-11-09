/**
 * `HmrcClient`: every call to HMRC's APIs, in one pipeline, with the one
 * retry policy (07 §26.3, §28; C7.11, P8.11).
 *
 *   limiter → token → fraud headers for the call's connection method →
 *   `Accept` for the API → 30 s `AbortSignal` timeout → the OD-16 transport
 *   (HmrcPlatform.request, P2.8) → map the result.
 *
 * §26.3's table is the retry policy, and nothing else in the module retries
 * an API call:
 *
 *   2xx           parsed; `Deprecation`, `Sunset`, `Link` and `Date` captured.
 *   401           the token is dropped, refreshed once under the lock and the
 *                 call retried once. A second 401 probes the same token with
 *                 Hello World `/hello/user`, which names no client: a 401
 *                 there makes the connection *needs reconnect*; a success
 *                 means the problem is this client only (`client-not-reachable`),
 *                 and the connection is left as it is.
 *   invalid_grant on the refresh: `needs-reconnect` (refresh.ts has marked
 *                 the connection), and the run stops.
 *   403           CLIENT_OR_AGENT_NOT_AUTHORISED / FORBIDDEN: `not-authorised`
 *                 (skip the client); RESOURCE_FORBIDDEN / INVALID_SCOPE:
 *                 `configuration` (stop the run).
 *   404           NOT_FOUND / MATCHING_RESOURCE_NOT_FOUND: no error, the
 *                 result says `nothingHeld`.
 *   429           expected: full-jitter back-off, base 2 s, cap 120 s, up to
 *                 5 tries; then `throttled` (the client stays due).
 *   500/502/504, network error, timeout: a read is retried twice with the
 *                 same back-off, then `server-error`.
 *   503           `maintenance`: stop the run, try again in 60 minutes.
 *   a write       (POST, PUT, DELETE: every method but GET) never retried.
 *                 A write that got no answer, or a 5xx, is `outcome-unknown`
 *                 until obligations are read again (§28). A PUT with no body
 *                 is sent with an empty one, so HMRC gets `Content-Length: 0`.
 *
 * An answer carrying `Deprecation` or `Sunset` tells partners, once per API
 * version (notices.ts, P8.11a); a notice that cannot be raised never fails
 * the call.
 *
 * Every HTTP attempt writes an `hmrc_api_log` row (api-log.ts), which never
 * holds a token, a body, a VRN or a NINO: the log gets the path template,
 * never the filled-in path. What a run does with an outcome (counting
 * throttles, five errors in a row, trying a client's other connections) is
 * the sync service's; this client reports the outcome and whether it stops
 * the run.
 */
import type { Logger } from '../../../app/logger'
import type { Db } from '../../../db/connection'
import { writeApiLog } from '../api-log'
import { acceptHeader, apiAvailableIn, HMRC_APIS, profileFor, type HmrcApi, type HmrcApiSpec, type HmrcEnvironment, type HmrcProfile } from '../config'
import { markNeedsReconnect } from '../connections'
import type { ConnectionMethod } from '../fph/collect'
import { buildHeaderSet, HEADERS_BLOCKED_MESSAGE, type HeaderSet, type HeaderSetInput } from '../fph/headers'
import { HmrcTokenError, type HmrcRequest } from '../oauth/authorize'
import { needsReconnect } from '../oauth/refresh'
import { notifyDeprecation, type DeprecationSeen } from '../notices'
import { hmrcPlatform, type HmrcMethod, type HmrcResponse } from '../platform'
import { CORRELATION_HEADER, HmrcError, hmrcErrorFromFailure, hmrcErrorFromResponse, hmrcUnexpectedResponse } from './errors'
import { hmrcLimiter, type HmrcCallKind, type HmrcRateLimiter } from './limiter'

/** Every call is given up after this long (§26.3). */
export const CALL_TIMEOUT_MS = 30_000
/** The back-off's base and cap (§26.3). */
export const BACKOFF_BASE_MS = 2_000
export const BACKOFF_CAP_MS = 120_000
/** A throttled call is tried at most this many times in all. */
export const THROTTLE_TRIES = 5
/** A read that met a server or network error is retried this many times. */
export const SERVER_RETRIES = 2
/** After a 503, the run is tried again this much later. */
export const MAINTENANCE_RETRY_MS = 60 * 60_000

/** The probe a second 401 makes: Hello World's user endpoint, tied to no client. */
export const PROBE = { api: 'hello', path: '/hello/user' } as const satisfies { api: HmrcApi; path: string }

/** The connection method each kind of call goes as (§26.4, OD-39). */
export const METHOD_FOR_KIND: Readonly<Record<HmrcCallKind, ConnectionMethod>> = {
  interactive: 'DESKTOP_APP_DIRECT',
  batch: 'BATCH_PROCESS_DIRECT'
}

/** One call to an HMRC API. */
export interface HmrcCall {
  api: HmrcApi
  /** GET reads; every other method is a write, which §26.3 never retries. */
  method: HmrcMethod
  /** The path template, identifiers as `{name}`: `/organisations/vat/{vrn}/obligations`. Logged as it is. */
  path: string
  /** The values for the template's placeholders; each is percent-encoded into the URL and never logged. */
  params?: Readonly<Record<string, string>>
  /** Query parameters; sent, never logged. An undefined value is left out. */
  query?: Readonly<Record<string, string | undefined>>
  /** A JSON body, for a write; sent, never logged. */
  body?: unknown
  /**
   * How this endpoint is authorised, when it differs from the API's own
   * (HMRC_APIS): Hello World has an open `/hello/world`, an
   * application-restricted `/hello/application` and a user-restricted
   * `/hello/user` (07 §26.2 item 5).
   */
  access?: HmrcApiSpec['access']
  /** The connection whose token a user-restricted API is called with. */
  connectionId?: number
  /** `interactive` for a person's own action, `batch` for the background sync. */
  kind: HmrcCallKind
  /** The CRM user the call is for (the person, or the batch's user); logged only for an interactive call. */
  userId?: number | null
  clientId?: number | null
  runId?: number | null
  /** Gov-Test-Scenario; the sandbox only. */
  testScenario?: string
  signal?: AbortSignal
}

/** What a call that HMRC answered comes back as. */
export interface HmrcResult<T = unknown> {
  status: number
  /** The parsed JSON body, or null for an empty one (and for nothing held). */
  body: T | null
  /** True for a 404 NOT_FOUND / MATCHING_RESOURCE_NOT_FOUND: HMRC holds nothing, which is not an error. */
  nothingHeld: boolean
  correlationId: string | null
  deprecation: string | null
  sunset: string | null
  link: string | null
  /** HMRC's `Location` header: where a request it created lives (Agent Authorisation's 204), or null. */
  location: string | null
  /** HMRC's `Date` header as sent, or null when absent: the sync reads clock skew from it (07 §28). */
  date?: string | null
}

/** What a failed call means for the client and the run (§26.3's right-hand column). */
export type HmrcCallOutcome =
  | 'needs-reconnect'
  | 'client-not-reachable'
  | 'not-authorised'
  | 'configuration'
  | 'throttled'
  | 'server-error'
  | 'maintenance'
  | 'outcome-unknown'
  | 'headers-blocked'
  | 'failed'

/** The outcomes that stop a sync run (§26.3). */
const STOPS_RUN: ReadonlySet<HmrcCallOutcome> = new Set<HmrcCallOutcome>(['needs-reconnect', 'configuration', 'maintenance'])

/** A call that did not succeed: the outcome, HMRC's error when it answered, and whether the run stops. */
export class HmrcCallError extends Error {
  readonly outcome: HmrcCallOutcome
  /** HMRC's answer (or the app's TIMEOUT / NETWORK_ERROR), when the call got that far. */
  readonly hmrc: HmrcError | null
  readonly stopsRun: boolean
  /** When the run should be tried again, for a 503. */
  readonly retryInMs: number | null
  /** HMRC's `Location` header on a refusal that names an existing resource (Agent Authorisation's DUPLICATE_AUTHORISATION_REQUEST), or null. */
  readonly location: string | null

  constructor(
    outcome: HmrcCallOutcome,
    message: string,
    o: { hmrc?: HmrcError | null; cause?: unknown; stopsRun?: boolean; retryInMs?: number | null; location?: string | null } = {}
  ) {
    super(message)
    this.name = 'HmrcCallError'
    this.outcome = outcome
    this.hmrc = o.hmrc ?? null
    this.stopsRun = o.stopsRun ?? STOPS_RUN.has(outcome)
    this.retryInMs = o.retryInMs ?? null
    this.location = o.location ?? null
    const cause = o.cause ?? o.hmrc
    if (cause) this.cause = cause
  }
}

/** The part of the user-token holder the client uses (refresh.ts's HmrcConnectionTokens). */
export interface UserTokenSource {
  accessToken(connectionId: number): Promise<string>
  forget(connectionId?: number): void
}

/** The part of the application-token holder the client uses (client-credentials.ts's HmrcApplicationTokens). */
export interface ApplicationTokenSource {
  get(environment: HmrcEnvironment): Promise<{ accessToken: string }>
  forget(environment?: HmrcEnvironment): void
}

export interface HmrcClientOptions {
  db: Db
  environment: HmrcEnvironment
  userTokens: UserTokenSource
  applicationTokens: ApplicationTokenSource
  limiter?: Pick<HmrcRateLimiter, 'acquire' | 'pauseFor'>
  /** The fraud-prevention header set for one call; headers.ts's buildHeaderSet. */
  headerSet?: (input: HeaderSetInput) => Promise<HeaderSet>
  /** The transport; HmrcPlatform.request (OD-16). */
  request?: HmrcRequest
  profile?: (environment: HmrcEnvironment) => HmrcProfile
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  /** A number in [0, 1) for the jitter; Math.random. */
  random?: () => number
  /** The timeout's signal; AbortSignal.timeout. */
  timeout?: (ms: number) => AbortSignal
  log?: Pick<Logger, 'warn'>
  /** Tells partners an API version is deprecated, once per version; notices.ts's notifyDeprecation. */
  deprecationNotice?: (seen: DeprecationSeen) => void
}

/** Full jitter: a wait drawn from [0, min(cap, base · 2^retry)), retry counted from 0. */
export function backoffMs(retry: number, random: () => number = Math.random): number {
  const ceiling = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, retry))
  return Math.floor(Math.min(0.999999, Math.max(0, random())) * ceiling)
}

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g

/** The template with its placeholders filled, each value percent-encoded; throws for a missing value. */
export function fillPath(template: string, params: Readonly<Record<string, string>> = {}): string {
  return template.replace(PLACEHOLDER, (_m, name: string) => {
    const v = params[name]
    if (typeof v !== 'string' || !v) throw new Error(`The HMRC path ${template} needs a value for {${name}}.`)
    return encodeURIComponent(v)
  })
}

const NOTHING_HELD = new Set(['NOT_FOUND', 'MATCHING_RESOURCE_NOT_FOUND'])
const NOT_AUTHORISED = ['CLIENT_OR_AGENT_NOT_AUTHORISED', 'FORBIDDEN']
const CONFIGURATION = ['RESOURCE_FORBIDDEN', 'INVALID_SCOPE']
const SERVER = new Set([500, 502, 504])

/** True for a write: every method but GET (§26.3 never retries one). */
export const isWrite = (c: Pick<HmrcCall, 'method'>): boolean => c.method !== 'GET'

/** The body sent: the JSON for a call that has one, an empty body for a PUT without (HMRC wants `Content-Length: 0`), else none. */
export const bodyFor = (c: Pick<HmrcCall, 'method' | 'body'>): string | undefined => (c.body !== undefined ? JSON.stringify(c.body) : c.method === 'PUT' ? '' : undefined)

/** How the call is authorised: the endpoint's own access, else the API's. */
const accessOf = (c: HmrcCall): HmrcApiSpec['access'] => c.access ?? HMRC_APIS[c.api].access

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** One attempt's answer, before the policy decides. */
type Attempt = ({ ok: true; res: HmrcResponse; text: string } | { ok: false; error: HmrcError; res: HmrcResponse | null }) & { token: string | null }

interface CallState {
  attempt: number
  refreshed: boolean
  throttled: number
  serverRetries: number
}

export class HmrcClient {
  private readonly limiter: Pick<HmrcRateLimiter, 'acquire' | 'pauseFor'>
  private readonly headerSet: (input: HeaderSetInput) => Promise<HeaderSet>
  private readonly request: HmrcRequest
  private readonly profile: HmrcProfile
  private readonly now: () => Date
  private readonly sleep: (ms: number) => Promise<void>
  private readonly random: () => number
  private readonly timeout: (ms: number) => AbortSignal
  private readonly deprecationNotice: (seen: DeprecationSeen) => void

  constructor(private readonly o: HmrcClientOptions) {
    this.limiter = o.limiter ?? hmrcLimiter()
    this.headerSet = o.headerSet ?? buildHeaderSet
    this.request = o.request ?? ((url, init) => hmrcPlatform().request(url, init))
    this.profile = (o.profile ?? profileFor)(o.environment)
    this.now = o.now ?? (() => new Date())
    this.sleep = o.sleep ?? wait
    this.random = o.random ?? Math.random
    this.timeout = o.timeout ?? ((ms) => AbortSignal.timeout(ms))
    this.deprecationNotice = o.deprecationNotice ?? ((seen) => void notifyDeprecation(o.db, seen, this.now()))
  }

  /** Makes the call under §26.3's policy. Resolves with HMRC's answer; rejects with an HmrcCallError (or the caller's abort reason). */
  async call<T = unknown>(c: HmrcCall): Promise<HmrcResult<T>> {
    this.check(c)
    const state: CallState = { attempt: 0, refreshed: false, throttled: 0, serverRetries: 0 }
    for (;;) {
      const a = await this.attempt(c, () => this.token(c), state)
      if (a.ok) return this.parse<T>(c, a.res, a.text)
      const { error } = a
      const status = error.status

      if (status === 401) {
        if (c.method === 'GET' && !state.refreshed) {
          state.refreshed = true
          this.forgetToken(c)
          continue
        }
        if (c.method === 'GET' && accessOf(c) === 'user' && c.connectionId !== undefined) return this.probe(c, a.token, error)
        this.forgetToken(c)
        throw new HmrcCallError('failed', error.message, { hmrc: error })
      }
      if (status === 404 && NOTHING_HELD.has(error.code)) return { ...this.captured(c, a.res, error.correlationId), status, body: null, nothingHeld: true }
      if (status === 403 && NOT_AUTHORISED.some((code) => error.has(code))) throw new HmrcCallError('not-authorised', error.message, { hmrc: error })
      if (status === 403 && CONFIGURATION.some((code) => error.has(code))) throw new HmrcCallError('configuration', error.message, { hmrc: error })
      if (status === 503) throw new HmrcCallError('maintenance', error.message, { hmrc: error, retryInMs: MAINTENANCE_RETRY_MS })
      if (status === 429) {
        state.throttled += 1
        if (isWrite(c) || state.throttled >= THROTTLE_TRIES) throw new HmrcCallError('throttled', error.message, { hmrc: error })
        const ms = backoffMs(state.throttled - 1, this.random)
        this.limiter.pauseFor(ms)
        await this.sleep(ms)
        continue
      }
      if (status === null || SERVER.has(status)) {
        if (isWrite(c)) throw new HmrcCallError('outcome-unknown', error.message, { hmrc: error })
        if (state.serverRetries >= SERVER_RETRIES) throw new HmrcCallError('server-error', error.message, { hmrc: error })
        state.serverRetries += 1
        await this.sleep(backoffMs(state.serverRetries - 1, this.random))
        continue
      }
      // A write HMRC answered with a 5xx, or accepted with a body the app couldn't read: what happened is known only after obligations are read again.
      if (isWrite(c) && (status >= 500 || status < 300)) throw new HmrcCallError('outcome-unknown', error.message, { hmrc: error })
      throw new HmrcCallError('failed', error.message, { hmrc: error, location: a.res?.headers.get('Location') ?? null })
    }
  }

  /** The checks made before anything is sent: an API this environment has, a safe template, a test scenario in the sandbox only. */
  private check(c: HmrcCall): void {
    if (!apiAvailableIn(c.api, this.o.environment)) throw new Error(`HMRC's ${c.api} API is called in the sandbox only.`)
    if (!c.path.startsWith('/') || c.path.includes('?') || /\d{6}/.test(c.path)) throw new Error('An HMRC path is a template starting with /, with its identifiers as {placeholders}.')
    fillPath(c.path, c.params)
    if (c.testScenario !== undefined && this.o.environment !== 'sandbox') throw new Error('A test scenario is sent to the sandbox only.')
    if (accessOf(c) === 'user' && c.connectionId === undefined) throw new Error(`HMRC's ${c.api} API needs a connection.`)
  }

  /** The bearer token for the call: the connection's, the application's, or none for an open API. */
  private async token(c: HmrcCall): Promise<string | null> {
    try {
      const access = accessOf(c)
      if (access === 'user') return await this.o.userTokens.accessToken(c.connectionId as number)
      if (access === 'application') return (await this.o.applicationTokens.get(this.o.environment)).accessToken
      return null
    } catch (err) {
      if (needsReconnect(err)) throw new HmrcCallError('needs-reconnect', err.message, { cause: err })
      if (err instanceof HmrcTokenError && (err.kind === 'not-configured' || err.kind === 'invalid-client')) throw new HmrcCallError('configuration', err.message, { cause: err })
      if (err instanceof HmrcTokenError) throw new HmrcCallError('server-error', err.message, { cause: err })
      throw err
    }
  }

  private forgetToken(c: HmrcCall): void {
    const access = accessOf(c)
    if (access === 'user' && c.connectionId !== undefined) this.o.userTokens.forget(c.connectionId)
    else if (access === 'application') this.o.applicationTokens.forget(this.o.environment)
  }

  /** A second 401: probe the same token with `/hello/user`. 401 there is the connection's fault; a success is this client's. */
  private async probe(c: HmrcCall, token: string | null, first: HmrcError): Promise<never> {
    const probe: HmrcCall = { api: PROBE.api, method: 'GET', path: PROBE.path, access: 'user', connectionId: c.connectionId, kind: c.kind, userId: c.userId, runId: c.runId, signal: c.signal }
    const a = await this.attempt(probe, async () => token, { attempt: 0, refreshed: true, throttled: 0, serverRetries: 0 })
    if (a.ok) throw new HmrcCallError('client-not-reachable', 'HMRC did not accept this connection for this client; the connection itself works.', { hmrc: first })
    const connectionId = c.connectionId as number
    if (a.error.status === 401) {
      markNeedsReconnect(this.o.db, connectionId, this.now())
      this.o.userTokens.forget(connectionId)
      throw new HmrcCallError('needs-reconnect', a.error.message, { hmrc: a.error })
    }
    throw new HmrcCallError('failed', first.message, { hmrc: first, cause: a.error })
  }

  /** One HTTP attempt, through the limiter, the headers, the timeout and the transport, written to the log. */
  private async attempt(c: HmrcCall, getToken: () => Promise<string | null>, state: CallState): Promise<Attempt> {
    await this.limiter.acquire({ kind: c.kind, signal: c.signal })
    const token = await getToken()
    const method = METHOD_FOR_KIND[c.kind]
    const set = await this.headerSet({ environment: this.o.environment, method, crmUserId: typeof c.userId === 'number' ? String(c.userId) : null, now: this.now })
    if (set.blocked) throw new HmrcCallError('headers-blocked', HEADERS_BLOCKED_MESSAGE, { stopsRun: c.method === 'GET' })

    const headers: Record<string, string> = { ...set.headers, Accept: acceptHeader(c.api) }
    if (token !== null) headers.Authorization = `Bearer ${token}`
    if (c.body !== undefined) headers['Content-Type'] = 'application/json'
    if (c.testScenario !== undefined) headers['Gov-Test-Scenario'] = c.testScenario

    const timeout = this.timeout(CALL_TIMEOUT_MS)
    const signal = c.signal ? AbortSignal.any([timeout, c.signal]) : timeout
    state.attempt += 1
    const started = this.now()
    let res: HmrcResponse | null = null
    let result: Attempt
    try {
      res = await this.request(this.url(c), { method: c.method, headers, body: bodyFor(c), signal })
      const text = await res.text()
      if (res.status >= 200 && res.status < 300) {
        result = { ok: true, res, text, token }
        if (text.trim()) {
          try {
            JSON.parse(text)
          } catch (err) {
            result = { ok: false, res, token, error: hmrcUnexpectedResponse(res.status, res.headers.get(CORRELATION_HEADER), err) }
          }
        }
      } else result = { ok: false, res, token, error: hmrcErrorFromResponse(res, text) }
    } catch (err) {
      result = { ok: false, res: null, token, error: c.signal?.aborted ? new HmrcError({ status: null, code: 'CANCELLED', cause: err }) : hmrcErrorFromFailure(err) }
    }

    this.record(c, set, state.attempt, started, res, result.ok ? null : result.error)
    if (!result.ok && c.signal?.aborted) throw c.signal.reason ?? result.error
    return result
  }

  private url(c: HmrcCall): string {
    const url = new URL(fillPath(c.path, c.params), this.profile.apiBase)
    for (const [k, v] of Object.entries(c.query ?? {})) if (v !== undefined) url.searchParams.append(k, v)
    return url.toString()
  }

  private record(c: HmrcCall, set: HeaderSet, attempt: number, started: Date, res: HmrcResponse | null, error: HmrcError | null): void {
    try {
      writeApiLog(this.o.db, {
        environment: this.o.environment,
        requestedAt: started,
        runId: c.runId,
        connectionId: accessOf(c) === 'user' ? c.connectionId : null,
        userId: c.kind === 'interactive' ? (c.userId ?? null) : null,
        clientId: c.clientId,
        api: c.api,
        apiVersion: HMRC_APIS[c.api].version,
        method: c.method,
        pathTemplate: c.path,
        status: res?.status ?? null,
        errorCode: error?.code ?? null,
        correlationId: res?.headers.get(CORRELATION_HEADER) ?? null,
        durationMs: this.now().getTime() - started.getTime(),
        attempt,
        connectionMethod: set.method,
        omittedHeaders: set.omissions.filter((m) => m.sent === 'omitted').map((m) => m.header),
        deprecation: res?.headers.get('Deprecation') ?? null,
        sunset: res?.headers.get('Sunset') ?? null,
        testScenario: c.testScenario ?? null
      })
    } catch (err) {
      // The call's outcome stands whatever the log does: a submission HMRC accepted must not read as failed.
      this.o.log?.warn('An HMRC API log row could not be written.', err)
    }
  }

  /** The headers a caller sees on an answer; a `Deprecation` or `Sunset` among them is passed on to partners. */
  private captured(c: HmrcCall, res: HmrcResponse | null, correlationId: string | null): Omit<HmrcResult, 'status' | 'body' | 'nothingHeld'> {
    const seen = {
      correlationId: res?.headers.get(CORRELATION_HEADER) ?? correlationId,
      deprecation: res?.headers.get('Deprecation') ?? null,
      sunset: res?.headers.get('Sunset') ?? null,
      link: res?.headers.get('Link') ?? null,
      location: res?.headers.get('Location') ?? null,
      date: res?.headers.get('Date') ?? null
    }
    if (seen.deprecation !== null || seen.sunset !== null) {
      try {
        this.deprecationNotice({ api: c.api, environment: this.o.environment, deprecation: seen.deprecation, sunset: seen.sunset, link: seen.link })
      } catch (err) {
        // The answer stands whatever the notice does.
        this.o.log?.warn('An HMRC deprecation notice could not be raised.', err)
      }
    }
    return seen
  }

  private parse<T>(c: HmrcCall, res: HmrcResponse, text: string): HmrcResult<T> {
    return { ...this.captured(c, res, null), status: res.status, body: text.trim() ? (JSON.parse(text) as T) : null, nothingHeld: false }
  }
}
