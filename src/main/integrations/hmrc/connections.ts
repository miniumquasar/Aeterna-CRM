/**
 * The practice's HMRC connections, as stored (07 §26.2 items 4 and 6,
 * §25.3, §28; C7.6): one `hmrc_connections` row per agent services account
 * and environment (migration 1210).
 *
 *   stored     the ARN, the granted scopes, the grant's start and its end
 *              18 months later, the status, who connected it, and the
 *              single-use refresh token sealed with field-crypto (context
 *              `hmrc_connections.refresh_token`).
 *   never      the access token: it lives in memory only (refresh.ts).
 *   lease      `refresh_lease_owner` and `_started_at` say which PC and
 *              process is spending the refresh token, so two processes on
 *              one database never spend it twice. A lease older than
 *              LEASE_STALE_MS is a crashed refresh and may be taken over.
 *
 * Every write here is one synchronous statement (or transaction), so a
 * rotated refresh token is on disk before the new access token is used.
 * No read hands the sealed or opened token to anything but refresh.ts.
 */
import type { Db } from '../../db/connection'
import { decryptField, encryptField } from '../../security/field-crypto'
import { isHmrcEnvironment, type HmrcEnvironment } from './config'

/** The field-crypto context the refresh token is sealed with. */
export const SEALED_REFRESH_TOKEN = 'hmrc_connections.refresh_token'

/** HMRC's grant lasts 18 months from the sign-in (KB §B5). */
export const GRANT_MONTHS = 18

/** A refresh lease this old belongs to a refresh that crashed or hung. */
export const LEASE_STALE_MS = 2 * 60_000

export type HmrcConnectionStatus = 'connected' | 'needs_reconnect' | 'disconnected'

/** A connection as the rest of the app sees it: never the token. */
export interface HmrcConnection {
  id: number
  environment: HmrcEnvironment
  arn: string
  scopes: string[]
  grantedAt: string
  grantExpiresAt: string
  lastRefreshedAt: string | null
  status: HmrcConnectionStatus
  connectedBy: number | null
  hasRefreshToken: boolean
}

interface Row {
  id: number
  environment: string
  arn: string
  scopes: string
  refresh_token_enc: string | null
  granted_at: string
  grant_expires_at: string
  last_refreshed_at: string | null
  status: string
  connected_by: number | null
  refresh_lease_owner: string | null
  refresh_lease_started_at: string | null
}

const STATUSES: readonly HmrcConnectionStatus[] = ['connected', 'needs_reconnect', 'disconnected']
const isStatus = (v: string): v is HmrcConnectionStatus => (STATUSES as readonly string[]).includes(v)

function view(r: Row): HmrcConnection {
  if (!isHmrcEnvironment(r.environment) || !isStatus(r.status)) throw new Error(`hmrc_connections row ${r.id} has an unknown environment or status`)
  return {
    id: r.id,
    environment: r.environment,
    arn: r.arn,
    scopes: r.scopes.trim().split(/\s+/),
    grantedAt: r.granted_at,
    grantExpiresAt: r.grant_expires_at,
    lastRefreshedAt: r.last_refreshed_at,
    status: r.status,
    connectedBy: r.connected_by,
    hasRefreshToken: r.refresh_token_enc !== null
  }
}

const COLUMNS = 'id, environment, arn, scopes, refresh_token_enc, granted_at, grant_expires_at, last_refreshed_at, status, connected_by, refresh_lease_owner, refresh_lease_started_at'

const rowOf = (db: Db, id: number): Row | undefined => db.prepare(`SELECT ${COLUMNS} FROM hmrc_connections WHERE id = ?`).get(id) as Row | undefined

/** The grant's end: `months` calendar months after `start`, in UTC, the day clamped to the month's last. */
export function addMonths(start: Date, months: number): Date {
  const y = start.getUTCFullYear()
  const m = start.getUTCMonth() + months
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  const d = new Date(start.getTime())
  d.setUTCFullYear(y, m, Math.min(start.getUTCDate(), lastDay))
  return d
}

export const grantExpiry = (grantedAt: Date): Date => addMonths(grantedAt, GRANT_MONTHS)

/** True once the 18-month grant has run out: HMRC will answer the next refresh with `invalid_grant`. */
export const grantExpired = (c: Pick<HmrcConnection, 'grantExpiresAt'>, now: Date): boolean => now.getTime() >= Date.parse(c.grantExpiresAt)

/** Whole days until the grant ends (0 or less once it has); for the 60, 30 and 7-day warnings. */
export const grantDaysLeft = (c: Pick<HmrcConnection, 'grantExpiresAt'>, now: Date): number => Math.ceil((Date.parse(c.grantExpiresAt) - now.getTime()) / 86_400_000)

export interface SaveConnectionInput {
  environment: HmrcEnvironment
  arn: string
  scopes: readonly string[]
  refreshToken: string
  grantedAt: Date
  connectedBy: number | null
}

/**
 * Stores a new sign-in: inserts the account's row, or replaces the grant of
 * the one already held for that environment and ARN (a reconnect). The
 * refresh token is sealed; the grant's 18 months start again.
 */
export function saveConnection(db: Db, i: SaveConnectionInput): HmrcConnection {
  if (!i.refreshToken) throw new Error('A connection needs a refresh token')
  const at = i.grantedAt.toISOString()
  db.prepare(
    `INSERT INTO hmrc_connections (environment, arn, scopes, refresh_token_enc, granted_at, grant_expires_at, last_refreshed_at, status, connected_by, created_at, updated_at)
     VALUES (@environment, @arn, @scopes, @token, @at, @ends, NULL, 'connected', @by, @at, @at)
     ON CONFLICT (environment, arn) DO UPDATE SET
       scopes = excluded.scopes, refresh_token_enc = excluded.refresh_token_enc, granted_at = excluded.granted_at,
       grant_expires_at = excluded.grant_expires_at, last_refreshed_at = NULL, status = 'connected',
       connected_by = excluded.connected_by, refresh_lease_owner = NULL, refresh_lease_started_at = NULL, updated_at = excluded.updated_at`
  ).run({
    environment: i.environment,
    arn: i.arn,
    scopes: i.scopes.join(' '),
    token: encryptField(i.refreshToken, SEALED_REFRESH_TOKEN),
    at,
    ends: grantExpiry(i.grantedAt).toISOString(),
    by: i.connectedBy
  })
  const r = db.prepare(`SELECT ${COLUMNS} FROM hmrc_connections WHERE environment = ? AND arn = ?`).get(i.environment, i.arn) as Row
  return view(r)
}

export function getConnection(db: Db, id: number): HmrcConnection | null {
  const r = rowOf(db, id)
  return r ? view(r) : null
}

/** The environment's connections, by ARN; disconnected ones only when asked for. */
export function listConnections(db: Db, environment: HmrcEnvironment, options: { includeDisconnected?: boolean } = {}): HmrcConnection[] {
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM hmrc_connections WHERE environment = ? ${options.includeDisconnected ? '' : "AND status <> 'disconnected'"} ORDER BY arn`)
    .all(environment) as Row[]
  return rows.map(view)
}

/** What refresh.ts needs to spend the refresh token: the row's state and the opened token. Never leaves the main process. */
export interface RefreshState {
  connection: HmrcConnection
  refreshToken: string | null
  lease: { owner: string; startedAt: string } | null
}

export function readRefreshState(db: Db, id: number): RefreshState | null {
  const r = rowOf(db, id)
  if (!r) return null
  return {
    connection: view(r),
    refreshToken: decryptField(r.refresh_token_enc, SEALED_REFRESH_TOKEN),
    lease: r.refresh_lease_owner && r.refresh_lease_started_at ? { owner: r.refresh_lease_owner, startedAt: r.refresh_lease_started_at } : null
  }
}

/**
 * Takes the refresh lease for `owner`, if no other owner holds a fresh one.
 * One statement, so two processes can't both take it. Returns whether it did.
 */
export function takeRefreshLease(db: Db, id: number, owner: string, now: Date): boolean {
  const staleBefore = new Date(now.getTime() - LEASE_STALE_MS).toISOString()
  const r = db
    .prepare(
      `UPDATE hmrc_connections SET refresh_lease_owner = @owner, refresh_lease_started_at = @at, updated_at = @at
       WHERE id = @id AND status = 'connected'
         AND (refresh_lease_owner IS NULL OR refresh_lease_owner = @owner OR refresh_lease_started_at < @staleBefore)`
    )
    .run({ id, owner, at: now.toISOString(), staleBefore })
  return r.changes === 1
}

/** Gives the lease back, only if `owner` still holds it. */
export function releaseRefreshLease(db: Db, id: number, owner: string): void {
  db.prepare('UPDATE hmrc_connections SET refresh_lease_owner = NULL, refresh_lease_started_at = NULL WHERE id = ? AND refresh_lease_owner = ?').run(id, owner)
}

/**
 * Writes the refresh token HMRC has just issued, sealed, in one synchronous
 * statement, and releases the lease. Called before the new access token is
 * handed to anyone. Throws if the row is gone (the connection was removed
 * while the refresh was in flight).
 */
export function storeRotatedToken(db: Db, id: number, refreshToken: string, now: Date, scopes?: readonly string[]): void {
  if (!refreshToken) throw new Error('HMRC sent no refresh token to store')
  const at = now.toISOString()
  const r = db
    .prepare(
      `UPDATE hmrc_connections SET refresh_token_enc = @token, last_refreshed_at = @at, status = 'connected',
         scopes = COALESCE(@scopes, scopes), refresh_lease_owner = NULL, refresh_lease_started_at = NULL, updated_at = @at
       WHERE id = @id AND status <> 'disconnected'`
    )
    .run({ id, token: encryptField(refreshToken, SEALED_REFRESH_TOKEN), at, scopes: scopes?.length ? scopes.join(' ') : null })
  if (r.changes !== 1) throw new Error(`HMRC connection ${id} is no longer held`)
}

/** HMRC refused the grant (`invalid_grant`, or the 18 months ran out): a partner must connect again. The token is kept, spent or not, until then. */
export function markNeedsReconnect(db: Db, id: number, now: Date): void {
  db.prepare(
    `UPDATE hmrc_connections SET status = 'needs_reconnect', refresh_lease_owner = NULL, refresh_lease_started_at = NULL, updated_at = ?
     WHERE id = ? AND status = 'connected'`
  ).run(now.toISOString(), id)
}

/** A partner disconnects the account: the refresh token is dropped; the row stays for the relationships that name it. */
export function disconnectConnection(db: Db, id: number, now: Date): void {
  db.prepare(
    `UPDATE hmrc_connections SET status = 'disconnected', refresh_token_enc = NULL, refresh_lease_owner = NULL, refresh_lease_started_at = NULL, updated_at = ?
     WHERE id = ?`
  ).run(now.toISOString(), id)
}
