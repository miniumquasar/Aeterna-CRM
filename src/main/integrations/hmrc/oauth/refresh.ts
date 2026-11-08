/**
 * The user token for each HMRC connection, refreshed under a lock (07
 * §25.3, §26.2 item 4, §26.3, §28; C7.6).
 *
 * HMRC's refresh token is single use: spending it issues a new one and
 * kills the old access token, and two refreshes at once make the second
 * fail. So:
 *
 *   lock       one refresh at a time per connection: every caller in this
 *              process shares one refresh promise, and the row's refresh
 *              lease (connections.ts) keeps another process off it.
 *   early      a held access token is refreshed 5 minutes before it ends.
 *   rotation   the new refresh token is sealed and written synchronously
 *              the moment it arrives, before the new access token is handed
 *              out. If the write fails, the token HMRC issued is lost, so
 *              the connection is marked *needs reconnect* and the access
 *              token is not used.
 *   memory     the access token lives only in this object, never on disk.
 *   in progress  HMRC's 400 "Refresh operation is already in progress", or
 *              a lease another process holds: wait 2 s, read the row again
 *              (it may hold a newer token), and try again, three times.
 *   reconnect  `invalid_grant`, or the 18-month grant run out, sets the
 *              connection to `needs_reconnect`. That is an expected state,
 *              not a fault: the error has kind 'invalid-grant' and the
 *              screens show *Reconnect to HMRC*, never an error dialog.
 */
import { hostname } from 'node:os'
import type { Db } from '../../../db/connection'
import { profileFor, type HmrcEnvironment, type HmrcProfile } from '../config'
import { grantExpired, markNeedsReconnect, readRefreshState, releaseRefreshLease, storeRotatedToken, takeRefreshLease } from '../connections'
import { hmrcPlatform } from '../platform'
import { HmrcTokenError, postToTokenEndpoint, type HmrcRequest, type HmrcUserTokens } from './authorize'
import type { ApplicationCredentials } from './client-credentials'

/** A held access token is refreshed this long before it ends. */
export const REFRESH_MARGIN_MS = 5 * 60_000

/** How long to wait when another refresh of the same connection is in progress. */
export const IN_PROGRESS_WAIT_MS = 2_000

/** How many times a refresh is tried while another one is in progress. */
export const IN_PROGRESS_TRIES = 3

/** HMRC's `error_description` when the refresh token is being spent by another call. */
const IN_PROGRESS = /refresh operation is already in progress/i

export const RECONNECT_MESSAGE = 'HMRC needs you to connect again (Settings → HMRC → Connect to HMRC).'

const reconnect = (code: string, cause?: unknown): HmrcTokenError => {
  const e = new HmrcTokenError(RECONNECT_MESSAGE, 'invalid-grant', code)
  if (cause !== undefined) e.cause = cause
  return e
}

/** True when the error means a partner must connect again: an expected state, shown as *Reconnect*, not as an error dialog. */
export const needsReconnect = (err: unknown): err is HmrcTokenError => err instanceof HmrcTokenError && err.kind === 'invalid-grant'

/** True for HMRC's 400 "Refresh operation is already in progress". */
export const refreshInProgress = (err: unknown): boolean => err instanceof HmrcTokenError && IN_PROGRESS.test(err.description)

export interface RefreshInput extends ApplicationCredentials {
  profile: HmrcProfile
  refreshToken: string
  request?: HmrcRequest
  now?: () => Date
}

/** One refresh-token grant: spends `refreshToken` and returns the new pair. HMRC must send a new refresh token. */
export async function refreshUserToken(i: RefreshInput): Promise<HmrcUserTokens> {
  if (!i.clientId || !i.clientSecret) throw new HmrcTokenError('Enter the HMRC client ID and secret in Settings → HMRC first.', 'not-configured')
  const reply = await postToTokenEndpoint(
    i.request ?? ((url, init) => hmrcPlatform().request(url, init)),
    i.profile.tokenUrl,
    { grant_type: 'refresh_token', refresh_token: i.refreshToken, client_id: i.clientId, client_secret: i.clientSecret },
    { now: i.now }
  )
  if (!reply.refreshToken) throw new HmrcTokenError('HMRC sent no new refresh token, so the connection couldn’t be kept. Connect again.', 'invalid-grant', 'no_refresh_token')
  return { accessToken: reply.accessToken, refreshToken: reply.refreshToken, expiresAt: reply.expiresAt, scopes: reply.scopes }
}

export interface ConnectionTokensOptions {
  db: Db
  /** The environment's client id and secret now (settings.ts), or null when either isn't saved. */
  credentials: (environment: HmrcEnvironment) => ApplicationCredentials | null
  request?: HmrcRequest
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  profile?: (environment: HmrcEnvironment) => HmrcProfile
  /** Who holds the refresh lease: this PC and process by default. */
  leaseOwner?: string
  /** Writes the rotated token; storeRotatedToken unless a test makes it fail. */
  store?: typeof storeRotatedToken
}

interface Held {
  accessToken: string
  expiresAt: Date
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The in-memory holder of each connection's access token, refreshing it
 * under the per-connection lock. One per process.
 */
export class HmrcConnectionTokens {
  private readonly held = new Map<number, Held>()
  private readonly pending = new Map<number, Promise<string>>()
  private readonly now: () => Date
  private readonly sleep: (ms: number) => Promise<void>
  private readonly owner: string

  constructor(private readonly o: ConnectionTokensOptions) {
    this.now = o.now ?? (() => new Date())
    this.sleep = o.sleep ?? wait
    this.owner = o.leaseOwner ?? `${hostname()}:${process.pid}`
  }

  /** Holds the access token a sign-in has just given (its refresh token is saveConnection's). */
  remember(connectionId: number, tokens: Pick<HmrcUserTokens, 'accessToken' | 'expiresAt'>): void {
    this.held.set(connectionId, { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt })
  }

  /**
   * An access token good for at least another 5 minutes. Refreshes when
   * none is held or it is about to end; callers at the same moment share one
   * refresh. Rejects with an HmrcTokenError; `needsReconnect(err)` when a
   * partner must connect again.
   */
  accessToken(connectionId: number): Promise<string> {
    const held = this.held.get(connectionId)
    if (held && held.expiresAt.getTime() - REFRESH_MARGIN_MS > this.now().getTime()) return Promise.resolve(held.accessToken)
    const inFlight = this.pending.get(connectionId)
    if (inFlight) return inFlight
    const p = this.refresh(connectionId).finally(() => this.pending.delete(connectionId))
    this.pending.set(connectionId, p)
    return p
  }

  /** Drops a held access token (a 401 on a user call, a disconnect): the next call refreshes. */
  forget(connectionId?: number): void {
    if (connectionId === undefined) this.held.clear()
    else this.held.delete(connectionId)
  }

  private async refresh(id: number): Promise<string> {
    const { db } = this.o
    this.held.delete(id)
    for (let attempt = 1; attempt <= IN_PROGRESS_TRIES; attempt++) {
      const before = readRefreshState(db, id)
      if (!before) throw reconnect('no_connection')
      const c = before.connection
      if (c.status !== 'connected' || !before.refreshToken) throw reconnect(c.status)
      if (grantExpired(c, this.now())) {
        markNeedsReconnect(db, id, this.now())
        throw reconnect('grant_expired')
      }
      const creds = this.o.credentials(c.environment)
      if (!creds || !creds.clientId || !creds.clientSecret) throw new HmrcTokenError('Enter the HMRC client ID and secret in Settings → HMRC first.', 'not-configured')

      if (!takeRefreshLease(db, id, this.owner, this.now())) {
        // Another process is spending the token: let it finish, then read the row again.
        if (attempt < IN_PROGRESS_TRIES) await this.sleep(IN_PROGRESS_WAIT_MS)
        continue
      }
      // Read under the lease: the token another process stored is the one to spend.
      const state = readRefreshState(db, id)
      if (!state?.refreshToken || state.connection.status !== 'connected') {
        releaseRefreshLease(db, id, this.owner)
        throw reconnect(state?.connection.status ?? 'no_connection')
      }

      let tokens: HmrcUserTokens
      try {
        tokens = await refreshUserToken({
          ...creds,
          profile: (this.o.profile ?? profileFor)(c.environment),
          refreshToken: state.refreshToken,
          request: this.o.request,
          now: this.now
        })
      } catch (err) {
        if (needsReconnect(err)) {
          markNeedsReconnect(db, id, this.now())
          throw err
        }
        releaseRefreshLease(db, id, this.owner)
        if (refreshInProgress(err)) {
          if (attempt < IN_PROGRESS_TRIES) await this.sleep(IN_PROGRESS_WAIT_MS)
          continue
        }
        throw err
      }

      // HMRC has rotated the token: write the new one before anything uses the access token.
      try {
        ;(this.o.store ?? storeRotatedToken)(db, id, tokens.refreshToken, this.now(), tokens.scopes)
      } catch (err) {
        try {
          markNeedsReconnect(db, id, this.now())
        } catch {
          // The database refused this write too: the next refresh's invalid_grant marks it.
        }
        throw reconnect('save_failed', err)
      }
      this.held.set(id, { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt })
      return tokens.accessToken
    }
    throw new HmrcTokenError('HMRC is still busy refreshing this connection. Try again in a minute.', 'unavailable', 'refresh_in_progress')
  }
}
