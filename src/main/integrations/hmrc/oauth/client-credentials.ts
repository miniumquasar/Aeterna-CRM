/**
 * The client-credentials token for HMRC's application-restricted calls
 * (07 §26.2 item 5; C7.4): Check a UK VAT number, Initiate payment, Create
 * Test User, Test Fraud Prevention Headers and Hello World
 * `/hello/application`.
 *
 * HMRC gives it for the client id and secret alone, for 4 hours, with no
 * refresh token. It is kept in memory only, for its life less a minute (so
 * a call isn't sent with a token about to lapse), then asked for again.
 * Callers at the same moment share one request. Nothing is written to the
 * database: a restart simply asks again.
 */
import { profileFor, type HmrcEnvironment, type HmrcProfile } from '../config'
import { hmrcPlatform } from '../platform'
import { HmrcTokenError, postToTokenEndpoint, type HmrcRequest } from './authorize'

/** How long before its expiry a held token stops being handed out. */
export const EXPIRY_MARGIN_MS = 60_000

export interface ApplicationToken {
  accessToken: string
  expiresAt: Date
  scopes: string[]
}

export interface ApplicationCredentials {
  clientId: string
  clientSecret: string
}

export interface ClientCredentialsInput extends ApplicationCredentials {
  profile: HmrcProfile
  /** Scopes to ask for; HMRC's application-restricted endpoints need none, so by default none is sent. */
  scopes?: readonly string[]
  request?: HmrcRequest
  now?: () => Date
}

/** One client-credentials grant. HMRC's reply carries no refresh token, and any it did carry is dropped. */
export async function requestApplicationToken(i: ClientCredentialsInput): Promise<ApplicationToken> {
  if (!i.clientId || !i.clientSecret) throw new HmrcTokenError('Enter the HMRC client ID and secret in Settings → HMRC first.', 'not-configured')
  const form: Record<string, string> = { grant_type: 'client_credentials', client_id: i.clientId, client_secret: i.clientSecret }
  if (i.scopes?.length) form.scope = i.scopes.join(' ')
  const reply = await postToTokenEndpoint(i.request ?? ((url, init) => hmrcPlatform().request(url, init)), i.profile.tokenUrl, form, { now: i.now, asked: i.scopes ?? [] })
  return { accessToken: reply.accessToken, expiresAt: reply.expiresAt, scopes: reply.scopes }
}

export interface ApplicationTokensOptions {
  /** The environment's client id and secret now (settings.ts), or null when either isn't saved. */
  credentials: (environment: HmrcEnvironment) => ApplicationCredentials | null
  request?: HmrcRequest
  now?: () => Date
  profile?: (environment: HmrcEnvironment) => HmrcProfile
}

interface Held {
  clientId: string
  token: ApplicationToken | null
  pending: Promise<ApplicationToken> | null
}

/**
 * The in-memory holder of the application tokens, one per environment and
 * scope set. A token is reused until a minute before it expires; a changed
 * client id drops it; `forget()` drops it (a 401 on an application call).
 */
export class HmrcApplicationTokens {
  private readonly held = new Map<string, Held>()
  private readonly now: () => Date

  constructor(private readonly o: ApplicationTokensOptions) {
    this.now = o.now ?? (() => new Date())
  }

  /** A token good for at least another minute, asking HMRC only when none is held. */
  async get(environment: HmrcEnvironment, scopes: readonly string[] = []): Promise<ApplicationToken> {
    const creds = this.o.credentials(environment)
    if (!creds || !creds.clientId || !creds.clientSecret) throw new HmrcTokenError('Enter the HMRC client ID and secret in Settings → HMRC first.', 'not-configured')
    const key = `${environment} ${[...scopes].sort().join(' ')}`
    let slot = this.held.get(key)
    if (!slot || slot.clientId !== creds.clientId) {
      slot = { clientId: creds.clientId, token: null, pending: null }
      this.held.set(key, slot)
    }
    if (slot.token && slot.token.expiresAt.getTime() - EXPIRY_MARGIN_MS > this.now().getTime()) return slot.token
    if (slot.pending) return slot.pending
    const current = slot
    const pending = requestApplicationToken({
      ...creds,
      profile: (this.o.profile ?? profileFor)(environment),
      scopes,
      request: this.o.request,
      now: this.now
    })
    current.token = null
    current.pending = pending
    try {
      const token = await pending
      if (this.held.get(key) === current) current.token = token
      return token
    } finally {
      current.pending = null
    }
  }

  /** Drops the held tokens: one environment's, or all. */
  forget(environment?: HmrcEnvironment): void {
    for (const k of [...this.held.keys()]) if (!environment || k.startsWith(`${environment} `)) this.held.delete(k)
  }
}
