/**
 * HMRC's sign-in, from the authorise URL to the tokens (07 §25.3, §26.2
 * items 2, 3 and 5; C7.4).
 *
 *   authorise   `authorizeUrl()` carries the PKCE S256 challenge, a random
 *               `state`, every scope of the profile (§25.3: asked for up
 *               front) and the registered redirect URI. It never carries the
 *               client secret: the function isn't given one.
 *   exchange    `exchangeCode()` sends the code at once, with the verifier,
 *               the client id and the client secret, to HMRC's token
 *               endpoint, and returns the user tokens: the access token for
 *               4 hours and the single-use refresh token. Sealing the refresh
 *               token is connections.ts's (P8.6); nothing here keeps either.
 *   sign-in     `signInToHmrc()` puts the steps together: PKCE and `state`
 *               (pkce.ts), the loopback listener (loopback.ts), the system
 *               browser at HMRC (HmrcPlatform.openBrowser), then the exchange.
 *               Between the code and the exchange, on a Mac, the app comes
 *               back to the front from the browser (`returnedFor()`, P9.71h).
 *
 * `postToTokenEndpoint()` is the one way to HMRC's `/oauth/token`, shared
 * with the client-credentials token (client-credentials.ts) and the refresh
 * (refresh.ts, P8.6): a form POST through the HMRC transport, given up after
 * 30 seconds, with HMRC's OAuth errors turned into plain sentences.
 *
 * Nothing here talks to HMRC except through the `request` given, so the
 * whole flow is tested against a fake token endpoint.
 */
import { log } from '../../../app/logger'
import { profileFor, type HmrcEnvironment, type HmrcProfile } from '../config'
import { hmrcPlatform, type HmrcRequestInit, type HmrcResponse } from '../platform'
import { openHmrcLoopback, type HmrcLoopback, type OpenLoopbackOptions } from './loopback'
import { createPkce, createState, PKCE_METHOD } from './pkce'

/** One request to HMRC's API host: HmrcPlatform.request, or a fake in tests. */
export type HmrcRequest = (url: string, init: HmrcRequestInit) => Promise<HmrcResponse>

/** How long one call to the token endpoint may take (07 §26.3's 30 s). */
export const TOKEN_TIMEOUT_MS = 30_000

/** HMRC's access tokens last 4 hours (KB §B5); used only when a reply leaves `expires_in` out. */
export const ACCESS_TOKEN_SECONDS = 4 * 60 * 60

export type HmrcTokenFailure = 'invalid-grant' | 'invalid-client' | 'not-configured' | 'no-reply' | 'unavailable' | 'other'

export class HmrcTokenError extends Error {
  constructor(
    message: string,
    readonly kind: HmrcTokenFailure,
    /** HMRC's OAuth `error` code, or `http_<status>`; null when there was no reply. */
    readonly code: string | null = null,
    /** HMRC's `error_description`, first line only; for the caller's rules (P8.6's "already in progress"), never shown raw. */
    readonly description: string = ''
  ) {
    super(message)
    this.name = 'HmrcTokenError'
  }
}

/** What the token endpoint answered, checked. */
export interface TokenReply {
  accessToken: string
  /** Only an authorisation-code or refresh grant has one. */
  refreshToken: string | null
  expiresAt: Date
  /** The scopes granted, from HMRC's `scope`; the ones asked for when HMRC leaves it out. */
  scopes: string[]
}

interface RawTokenReply {
  access_token?: unknown
  refresh_token?: unknown
  expires_in?: unknown
  scope?: unknown
  token_type?: unknown
  error?: unknown
  error_description?: unknown
}

const firstLine = (v: unknown): string => (typeof v === 'string' ? (v.split(/\r?\n/)[0] ?? '').trim().slice(0, 300) : '')

/** Plain words for the token endpoint's answers people meet. */
export function explainTokenError(status: number, code: string, description: string): { message: string; kind: HmrcTokenFailure } {
  if (code === 'invalid_grant') return { message: 'HMRC needs you to connect again (Settings → HMRC → Connect to HMRC).', kind: 'invalid-grant' }
  if (code === 'invalid_client' || code === 'unauthorized_client' || status === 401)
    return { message: 'HMRC didn’t accept the client ID and secret in Settings → HMRC. Check both for this environment.', kind: 'invalid-client' }
  if (status === 429 || status >= 500) return { message: `HMRC’s sign-in service isn’t answering just now (HTTP ${status}). Try again in a few minutes.`, kind: 'unavailable' }
  return { message: description ? `HMRC refused the token request: ${description}` : `HMRC refused the token request (${code}).`, kind: 'other' }
}

/**
 * One form POST to HMRC's token endpoint, given up after 30 seconds. Returns
 * the checked reply, or throws an HmrcTokenError. The form (with the secret
 * in it) goes only in the body, never in the URL.
 */
export async function postToTokenEndpoint(request: HmrcRequest, tokenUrl: string, form: Record<string, string>, opts: { now?: () => Date; asked?: readonly string[] } = {}): Promise<TokenReply> {
  const now = opts.now ?? (() => new Date())
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS)
  let status: number
  let text: string
  try {
    const res = await request(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      signal: controller.signal
    })
    status = res.status
    text = await res.text()
  } catch (err) {
    const plain = new HmrcTokenError(
      controller.signal.aborted ? 'HMRC didn’t answer in time. Check the internet connection and try again.' : 'HMRC couldn’t be reached. Check this computer is online.',
      'no-reply'
    )
    plain.cause = err
    throw plain
  } finally {
    clearTimeout(timer)
  }
  let raw: RawTokenReply = {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object') raw = parsed as RawTokenReply
  } catch {
    // Not JSON: judged by the status alone.
  }
  const accessToken = typeof raw.access_token === 'string' ? raw.access_token : ''
  const bearer = raw.token_type === undefined || (typeof raw.token_type === 'string' && raw.token_type.toLowerCase() === 'bearer')
  if (status !== 200 || !accessToken || !bearer) {
    const code = typeof raw.error === 'string' && raw.error ? raw.error : `http_${status}`
    const description = firstLine(raw.error_description)
    const { message, kind } = status === 200 ? { message: 'HMRC’s token reply couldn’t be read. Try again.', kind: 'other' as const } : explainTokenError(status, code, description)
    throw new HmrcTokenError(message, kind, code, description)
  }
  const seconds = typeof raw.expires_in === 'number' && Number.isFinite(raw.expires_in) && raw.expires_in > 0 ? raw.expires_in : ACCESS_TOKEN_SECONDS
  const scopes = typeof raw.scope === 'string' && raw.scope.trim() ? raw.scope.trim().split(/\s+/) : [...(opts.asked ?? [])]
  return {
    accessToken,
    refreshToken: typeof raw.refresh_token === 'string' && raw.refresh_token ? raw.refresh_token : null,
    expiresAt: new Date(now().getTime() + seconds * 1000),
    scopes
  }
}

// ── The authorise URL ────────────────────────────────────────────────────────

export interface AuthorizeUrlInput {
  profile: HmrcProfile
  clientId: string
  /** One of the profile's redirect URIs: the one the loopback is serving. */
  redirectUri: string
  /** The PKCE S256 challenge (never the verifier). */
  challenge: string
  state: string
}

/**
 * HMRC's authorise URL for this sign-in. Takes no secret, so it can never
 * carry one (KB §B8); refuses a redirect URI the profile doesn't register.
 */
export function authorizeUrl(i: AuthorizeUrlInput): string {
  if (!i.clientId) throw new HmrcTokenError('Enter the HMRC client ID in Settings → HMRC first.', 'not-configured')
  if (!i.profile.redirectUris.includes(i.redirectUri)) throw new Error(`Not a registered redirect URI: ${i.redirectUri}`)
  if (!i.challenge || !i.state) throw new Error('A sign-in needs a PKCE challenge and a state')
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: i.clientId,
    scope: i.profile.scopes.join(' '),
    state: i.state,
    redirect_uri: i.redirectUri,
    code_challenge: i.challenge,
    code_challenge_method: PKCE_METHOD
  })
  return `${i.profile.authorizeUrl}?${q.toString()}`
}

// ── The code exchange ────────────────────────────────────────────────────────

/** The tokens one sign-in gives: the access token (memory only) and the single-use refresh token (sealed by P8.6). */
export interface HmrcUserTokens {
  accessToken: string
  refreshToken: string
  expiresAt: Date
  scopes: string[]
}

export interface ExchangeCodeInput {
  profile: HmrcProfile
  clientId: string
  clientSecret: string
  code: string
  verifier: string
  /** The redirect URI the authorise URL carried, exactly. */
  redirectUri: string
  request?: HmrcRequest
  now?: () => Date
}

/** Exchanges HMRC's authorisation code for the user tokens, with the verifier and the client secret. */
export async function exchangeCode(i: ExchangeCodeInput): Promise<HmrcUserTokens> {
  if (!i.clientId || !i.clientSecret) throw new HmrcTokenError('Enter the HMRC client ID and secret in Settings → HMRC first.', 'not-configured')
  const reply = await postToTokenEndpoint(
    i.request ?? ((url, init) => hmrcPlatform().request(url, init)),
    i.profile.tokenUrl,
    {
      grant_type: 'authorization_code',
      code: i.code,
      redirect_uri: i.redirectUri,
      client_id: i.clientId,
      client_secret: i.clientSecret,
      code_verifier: i.verifier
    },
    { now: i.now, asked: i.profile.scopes }
  )
  if (!reply.refreshToken) throw new HmrcTokenError('HMRC sent no refresh token, so the connection couldn’t be kept. Connect again.', 'other', 'no_refresh_token')
  return { accessToken: reply.accessToken, refreshToken: reply.refreshToken, expiresAt: reply.expiresAt, scopes: reply.scopes }
}

// ── The whole sign-in ────────────────────────────────────────────────────────

export interface SignInInput {
  environment: HmrcEnvironment
  clientId: string
  clientSecret: string
  /** Defaults: the HMRC platform's request and browser, the real loopback, the profile for the environment. */
  request?: HmrcRequest
  openBrowser?: (url: string) => Promise<void>
  openLoopback?: (o: OpenLoopbackOptions) => Promise<HmrcLoopback>
  profile?: HmrcProfile
  timeoutMs?: number
  now?: () => Date
  /**
   * Called once, when the browser has handed the code back and before the exchange: a refused, timed-out or
   * mismatched callback rejects first, so it is never called then. Default: `returnedFor(platform)`.
   */
  onReturned?: () => void | Promise<void>
  /** Which platform the default `onReturned` is for; process.platform when not given. */
  platform?: NodeJS.Platform
}

/** Brings the main window to the front (app/front.ts, P9.71g), imported only when it is called. */
async function bringMainToFrontLazily(): Promise<void> {
  const { bringMainToFront } = await import('../../../app/front')
  await bringMainToFront()
}

/**
 * What the sign-in does when the browser hands the code back (P9.71h; OD-142, the catalogue's M-089): on a Mac it
 * brings the app back to the front from the browser, where the person has just approved the connection, so the app
 * shows "Connected" without a click; elsewhere nothing, and nothing is imported.
 */
export function returnedFor(platform: NodeJS.Platform = process.platform, bring: () => Promise<void> = bringMainToFrontLazily): () => Promise<void> {
  if (platform !== 'darwin') return () => Promise.resolve()
  return () => bring()
}

/**
 * Connects: makes the PKCE pair and `state`, starts the loopback on the
 * first free registered redirect URI, opens the system browser at HMRC's
 * authorise URL, waits for the code (10 minutes at most), calls `onReturned`
 * (on a Mac the app comes back to the front) and exchanges the code at once.
 * Rejects with the loopback's HmrcSignInError (cancelled, refused, port busy,
 * timed out) or an HmrcTokenError; the listener has stopped either way. Coming
 * back to the front is a courtesy: if it fails, the exchange goes ahead.
 */
export async function signInToHmrc(i: SignInInput): Promise<HmrcUserTokens> {
  const profile = i.profile ?? profileFor(i.environment)
  if (!i.clientId || !i.clientSecret) throw new HmrcTokenError('Enter the HMRC client ID and secret in Settings → HMRC first.', 'not-configured')
  const pkce = createPkce()
  const state = createState()
  const loopback = await (i.openLoopback ?? openHmrcLoopback)({ state, redirectUris: profile.redirectUris, timeoutMs: i.timeoutMs })
  let code: string
  try {
    await (i.openBrowser ?? ((url) => hmrcPlatform().openBrowser(url)))(authorizeUrl({ profile, clientId: i.clientId, redirectUri: loopback.redirectUri, challenge: pkce.challenge, state }))
    code = await loopback.code
  } finally {
    loopback.close()
  }
  try {
    await (i.onReturned ?? returnedFor(i.platform ?? process.platform))()
  } catch (err) {
    // The app stays where it is; the connection is made all the same.
    log().warn('The app couldn’t be brought to the front after the HMRC sign-in.', err)
  }
  return exchangeCode({ profile, clientId: i.clientId, clientSecret: i.clientSecret, code, verifier: pkce.verifier, redirectUri: loopback.redirectUri, request: i.request, now: i.now })
}
