/**
 * HMRC's Hello World API (1.0, pinned in config.ts), the *Test connection*
 * check of Settings → HMRC → Diagnostics (07 §26.2 item 5, §30.1; C7.12,
 * P8.12). It is in production as well as the sandbox.
 *
 *   /hello/world        open: no token. HMRC's API host answers at all.
 *   /hello/application  application-restricted: the client-credentials
 *                       token, so the client id and secret are good.
 *   /hello/user         user-restricted, scope `hello`: the connection's
 *                       token, so the agent services account's grant works.
 *                       It names no client, which is why HmrcClient's
 *                       second-401 probe uses it too (§26.3).
 *
 * Every call goes through HmrcClient (P8.11): the limiter, the fraud
 * headers, the timeout, the retry policy and the API log are the client's.
 * Nothing here retries.
 */
import { HmrcCallError, type HmrcCall, type HmrcCallOutcome, type HmrcClient } from '../http/client'
import type { HmrcCallKind } from '../http/limiter'

export type HelloEndpoint = 'world' | 'application' | 'user'

/** The three endpoints, in the order *Test connection* calls them, with how each is authorised. */
export const HELLO_ENDPOINTS: Readonly<Record<HelloEndpoint, { path: string; access: NonNullable<HmrcCall['access']> }>> = {
  world: { path: '/hello/world', access: 'open' },
  application: { path: '/hello/application', access: 'application' },
  user: { path: '/hello/user', access: 'user' }
}

export const HELLO_ORDER: readonly HelloEndpoint[] = ['world', 'application', 'user']

/** The part of HmrcClient this module uses. */
export type HelloClient = Pick<HmrcClient, 'call'>

export interface HelloOptions {
  /** `interactive` when a person pressed *Test connection* (the default), `batch` otherwise. */
  kind?: HmrcCallKind
  userId?: number | null
  signal?: AbortSignal
}

/** One endpoint's answer. */
export interface HelloCheck {
  endpoint: HelloEndpoint
  path: string
  /** `passed`: HMRC answered 2xx; `failed`: it did not; `not-run`: there was no connection to try `/hello/user` with. */
  result: 'passed' | 'failed' | 'not-run'
  /** HMRC's `message` ("Hello World", "Hello Application", "Hello User"), when it sent one. */
  message: string | null
  /** For a failure: what it means (§26.3's outcomes). */
  outcome: HmrcCallOutcome | null
  /** HMRC's error code, when it answered with one. */
  errorCode: string | null
  /** A plain sentence for the person, for a failure. */
  detail: string | null
}

function messageOf(body: unknown): string | null {
  if (body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string') return (body as { message: string }).message
  return null
}

const NOT_RUN_DETAIL = 'There is no HMRC connection to test the sign-in with.'

/** Calls one Hello World endpoint. A failure HMRC or the pipeline reports is returned as a failed check; anything else (an abort, a bug) is thrown. */
export async function hello(client: HelloClient, endpoint: HelloEndpoint, o: HelloOptions & { connectionId?: number } = {}): Promise<HelloCheck> {
  const { path, access } = HELLO_ENDPOINTS[endpoint]
  if (access === 'user' && o.connectionId === undefined) return { endpoint, path, result: 'not-run', message: null, outcome: null, errorCode: null, detail: NOT_RUN_DETAIL }
  const call: HmrcCall = {
    api: 'hello',
    method: 'GET',
    path,
    access,
    kind: o.kind ?? 'interactive',
    userId: o.userId ?? null,
    signal: o.signal,
    ...(access === 'user' ? { connectionId: o.connectionId } : {})
  }
  try {
    const r = await client.call(call)
    return { endpoint, path, result: 'passed', message: messageOf(r.body), outcome: null, errorCode: null, detail: null }
  } catch (err) {
    if (!(err instanceof HmrcCallError)) throw err
    return { endpoint, path, result: 'failed', message: null, outcome: err.outcome, errorCode: err.hmrc?.code ?? null, detail: err.message }
  }
}

export const helloWorld = (client: HelloClient, o: HelloOptions = {}): Promise<HelloCheck> => hello(client, 'world', o)
export const helloApplication = (client: HelloClient, o: HelloOptions = {}): Promise<HelloCheck> => hello(client, 'application', o)
export const helloUser = (client: HelloClient, connectionId: number, o: HelloOptions = {}): Promise<HelloCheck> => hello(client, 'user', { ...o, connectionId })

/** *Test connection*: the three endpoints in order, each reported on its own, so a bad secret does not hide a working host. */
export async function testConnection(client: HelloClient, o: HelloOptions & { connectionId?: number } = {}): Promise<HelloCheck[]> {
  const checks: HelloCheck[] = []
  for (const endpoint of HELLO_ORDER) checks.push(await hello(client, endpoint, o))
  return checks
}

