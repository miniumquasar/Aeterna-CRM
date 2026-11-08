/**
 * HMRC connections and the locked token refresh (P8.6; 07 §25.3, §26.2
 * item 4, §26.3, §28). A fake token endpoint plays HMRC: every refresh
 * spends the token it was given and issues the next one, so a token spent
 * twice gets `invalid_grant`, as HMRC's does. Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { profileFor } from '../../../../src/main/integrations/hmrc/config'
import {
  GRANT_MONTHS,
  SEALED_REFRESH_TOKEN,
  addMonths,
  disconnectConnection,
  getConnection,
  grantDaysLeft,
  listConnections,
  readRefreshState,
  saveConnection,
  storeRotatedToken,
  takeRefreshLease,
  releaseRefreshLease
} from '../../../../src/main/integrations/hmrc/connections'
import type { HmrcRequest, HmrcTokenError } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import {
  HmrcConnectionTokens,
  IN_PROGRESS_WAIT_MS,
  REFRESH_MARGIN_MS,
  needsReconnect,
  refreshUserToken
} from '../../../../src/main/integrations/hmrc/oauth/refresh'
import type { Db } from '../../../../src/main/db/connection'
import type { HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import { createTestDb } from '../../../helpers/db'

const GRANTED = new Date('2026-11-02T09:00:00.000Z')
const CREDS = { clientId: 'client-abc', clientSecret: 'secret-xyz' }
const ARN = 'AARN1234567'

interface FakeHmrc {
  request: HmrcRequest
  /** Requests made, in order, with the form each sent. */
  calls: URLSearchParams[]
  /** The refresh token HMRC would accept now. */
  live: () => string
  /** Answer the next request(s) with these replies first. */
  queue: Array<{ status: number; body: unknown }>
}

/** HMRC's token endpoint: refresh tokens are single use and rotate on every refresh. */
function fakeHmrc(first = 'rt-0'): FakeHmrc {
  let live = first
  let n = 0
  const calls: URLSearchParams[] = []
  const queue: FakeHmrc['queue'] = []
  const reply = (status: number, body: unknown): HmrcResponse => ({ status, text: async () => JSON.stringify(body), headers: new Headers() })
  const request: HmrcRequest = async (_url, init) => {
    const form = new URLSearchParams(String(init.body))
    calls.push(form)
    await Promise.resolve()
    const queued = queue.shift()
    if (queued) return reply(queued.status, queued.body)
    if (form.get('grant_type') !== 'refresh_token' || form.get('refresh_token') !== live) return reply(400, { error: 'invalid_grant', error_description: 'refresh token is invalid' })
    n += 1
    live = `rt-${n}`
    return reply(200, { access_token: `at-${n}`, refresh_token: live, expires_in: 14400, scope: 'read:vat write:vat hello', token_type: 'bearer' })
  }
  return { request, calls, live: () => live, queue }
}

let db: Db
let clock: Date
const now = (): Date => clock

function connect(refreshToken = 'rt-0'): number {
  return saveConnection(db, { environment: 'sandbox', arn: ARN, scopes: ['read:vat', 'write:vat', 'hello'], refreshToken, grantedAt: GRANTED, connectedBy: 1 }).id
}

function tokens(hmrc: FakeHmrc, over: Partial<ConstructorParameters<typeof HmrcConnectionTokens>[0]> = {}): HmrcConnectionTokens {
  return new HmrcConnectionTokens({ db, credentials: () => CREDS, request: hmrc.request, now, sleep: async () => {}, leaseOwner: 'pc-1:100', ...over })
}

const stored = (id: number): string | null => readRefreshState(db, id)?.refreshToken ?? null

beforeEach(() => {
  db = createTestDb().db
  clock = new Date(GRANTED.getTime() + 60_000)
})

describe('hmrc_connections', () => {
  it('seals the refresh token, keeps no access token, and starts the 18-month grant', () => {
    const id = connect('rt-secret-0')
    const row = db.prepare('SELECT * FROM hmrc_connections WHERE id = ?').get(id) as Record<string, unknown>
    expect(String(row.refresh_token_enc)).toMatch(/^v1:/)
    expect(JSON.stringify(row)).not.toContain('rt-secret-0')
    expect(stored(id)).toBe('rt-secret-0')
    const c = getConnection(db, id)!
    expect(c).toMatchObject({ environment: 'sandbox', arn: ARN, status: 'connected', hasRefreshToken: true, scopes: ['read:vat', 'write:vat', 'hello'] })
    expect(c.grantExpiresAt).toBe('2028-05-02T09:00:00.000Z')
    expect(GRANT_MONTHS).toBe(18)
    expect(SEALED_REFRESH_TOKEN).toBe('hmrc_connections.refresh_token')
  })

  it('a reconnect replaces the grant of the same account; another account gets its own row', () => {
    const id = connect()
    const again = saveConnection(db, { environment: 'sandbox', arn: ARN, scopes: ['hello'], refreshToken: 'rt-new', grantedAt: new Date('2027-01-01T00:00:00Z'), connectedBy: 2 })
    expect(again.id).toBe(id)
    expect(again.grantExpiresAt).toBe('2028-07-01T00:00:00.000Z')
    saveConnection(db, { environment: 'sandbox', arn: 'BARN7654321', scopes: ['hello'], refreshToken: 'rt-b', grantedAt: GRANTED, connectedBy: 1 })
    expect(listConnections(db, 'sandbox').map((c) => c.arn)).toEqual([ARN, 'BARN7654321'])
    expect(listConnections(db, 'production')).toEqual([])
  })

  it('a disconnect drops the refresh token and hides the row', () => {
    const id = connect()
    disconnectConnection(db, id, clock)
    expect(getConnection(db, id)).toMatchObject({ status: 'disconnected', hasRefreshToken: false })
    expect(listConnections(db, 'sandbox')).toEqual([])
    expect(listConnections(db, 'sandbox', { includeDisconnected: true })).toHaveLength(1)
  })

  it('adds months by the calendar, clamping to the month’s end', () => {
    expect(addMonths(new Date('2026-08-31T12:00:00Z'), 18).toISOString()).toBe('2028-02-29T12:00:00.000Z')
    expect(addMonths(new Date('2026-01-31T00:00:00Z'), 1).toISOString()).toBe('2026-02-28T00:00:00.000Z')
  })

  it('a lease held by another process blocks a refresh until it is stale', () => {
    const id = connect()
    expect(takeRefreshLease(db, id, 'pc-2:200', clock)).toBe(true)
    expect(takeRefreshLease(db, id, 'pc-1:100', clock)).toBe(false)
    expect(takeRefreshLease(db, id, 'pc-1:100', new Date(clock.getTime() + 3 * 60_000))).toBe(true)
    releaseRefreshLease(db, id, 'pc-2:200')
    expect(readRefreshState(db, id)?.lease?.owner).toBe('pc-1:100')
  })
})

describe('refreshUserToken', () => {
  it('spends the refresh token with the client secret and returns the new pair', async () => {
    const hmrc = fakeHmrc()
    const t = await refreshUserToken({ ...CREDS, profile: profileFor('sandbox'), refreshToken: 'rt-0', request: hmrc.request, now })
    expect(t).toMatchObject({ accessToken: 'at-1', refreshToken: 'rt-1', scopes: ['read:vat', 'write:vat', 'hello'] })
    expect(t.expiresAt.getTime()).toBe(clock.getTime() + 14_400_000)
    const form = hmrc.calls[0]!
    expect(Object.fromEntries(form)).toEqual({ grant_type: 'refresh_token', refresh_token: 'rt-0', client_id: 'client-abc', client_secret: 'secret-xyz' })
  })
})

describe('HmrcConnectionTokens', () => {
  it('20 concurrent calls with an expired token make exactly one token request; the stored token is the last issued', async () => {
    const id = connect()
    const hmrc = fakeHmrc()
    const holder = tokens(hmrc)
    holder.remember(id, { accessToken: 'at-old', expiresAt: new Date(clock.getTime() - 1000) })
    const got = await Promise.all(Array.from({ length: 20 }, () => holder.accessToken(id)))
    expect(new Set(got)).toEqual(new Set(['at-1']))
    expect(hmrc.calls).toHaveLength(1)
    expect(stored(id)).toBe(hmrc.live())
    expect(stored(id)).toBe('rt-1')
    expect(getConnection(db, id)?.lastRefreshedAt).toBe(clock.toISOString())
    expect(readRefreshState(db, id)?.lease).toBeNull()
  })

  it('keeps the access token in memory only', async () => {
    const id = connect()
    const holder = tokens(fakeHmrc())
    const at = await holder.accessToken(id)
    expect(at).toBe('at-1')
    const everything = JSON.stringify(db.prepare('SELECT * FROM hmrc_connections').all()) + JSON.stringify(db.prepare('SELECT * FROM settings').all())
    expect(everything).not.toContain('at-1')
    expect(everything).not.toContain('rt-1')
  })

  it('refreshes 5 minutes before the access token ends, not sooner', async () => {
    const id = connect()
    const hmrc = fakeHmrc()
    const holder = tokens(hmrc)
    holder.remember(id, { accessToken: 'at-signin', expiresAt: new Date(clock.getTime() + REFRESH_MARGIN_MS + 60_000) })
    expect(await holder.accessToken(id)).toBe('at-signin')
    expect(hmrc.calls).toHaveLength(0)
    clock = new Date(clock.getTime() + 61_000)
    expect(await holder.accessToken(id)).toBe('at-1')
    expect(hmrc.calls).toHaveLength(1)
  })

  it('“Refresh operation is already in progress” waits 2 s and reads the row again', async () => {
    const id = connect()
    const hmrc = fakeHmrc()
    hmrc.queue.push({ status: 400, body: { error: 'invalid_request', error_description: 'Refresh operation is already in progress' } })
    const waits: number[] = []
    const holder = tokens(hmrc, {
      sleep: async (ms) => {
        waits.push(ms)
        // Meanwhile the other refresh finished and stored its token.
        storeRotatedToken(db, id, 'rt-0', clock)
      }
    })
    expect(await holder.accessToken(id)).toBe('at-1')
    expect(waits).toEqual([IN_PROGRESS_WAIT_MS])
    expect(hmrc.calls).toHaveLength(2)
    expect(stored(id)).toBe('rt-1')
  })

  it('waits for another process’s lease, then spends the token it stored', async () => {
    const id = connect('rt-0')
    const hmrc = fakeHmrc('rt-other')
    takeRefreshLease(db, id, 'pc-2:200', clock)
    const holder = tokens(hmrc, {
      sleep: async () => {
        storeRotatedToken(db, id, 'rt-other', clock)
      }
    })
    expect(await holder.accessToken(id)).toBe('at-1')
    expect(hmrc.calls.map((f) => f.get('refresh_token'))).toEqual(['rt-other'])
  })

  it('invalid_grant sets needs_reconnect and asks HMRC nothing more', async () => {
    const id = connect('rt-revoked')
    const hmrc = fakeHmrc('rt-live')
    const holder = tokens(hmrc)
    const err = await holder.accessToken(id).catch((e: unknown) => e)
    expect(needsReconnect(err)).toBe(true)
    expect((err as HmrcTokenError).code).toBe('invalid_grant')
    expect(getConnection(db, id)?.status).toBe('needs_reconnect')
    await expect(holder.accessToken(id)).rejects.toSatisfy(needsReconnect)
    expect(hmrc.calls).toHaveLength(1)
  })

  it('a save that throws after rotation leaves needs reconnect at the next start, with no error dialog', async () => {
    const id = connect()
    const hmrc = fakeHmrc()
    const first = tokens(hmrc, {
      store: () => {
        throw new Error('disk I/O error')
      }
    })
    const err = await first.accessToken(id).catch((e: unknown) => e)
    // The access token HMRC issued is not used; the plain reconnect state, not a fault.
    expect(needsReconnect(err)).toBe(true)
    expect((err as HmrcTokenError).message).toMatch(/connect again/)
    expect(hmrc.live()).toBe('rt-1')
    expect(stored(id)).toBe('rt-0')

    // The next start: a new holder over the same database.
    const next = tokens(hmrc)
    expect(getConnection(db, id)?.status).toBe('needs_reconnect')
    await expect(next.accessToken(id)).rejects.toSatisfy(needsReconnect)
    expect(hmrc.calls).toHaveLength(1)
  })

  it('a crash before even the reconnect mark: the next start’s invalid_grant marks it', async () => {
    const id = connect()
    const hmrc = fakeHmrc()
    // HMRC rotated rt-0 to rt-1, and the process died before writing it.
    await refreshUserToken({ ...CREDS, profile: profileFor('sandbox'), refreshToken: 'rt-0', request: hmrc.request, now })
    expect(stored(id)).toBe('rt-0')
    const next = tokens(hmrc)
    await expect(next.accessToken(id)).rejects.toSatisfy(needsReconnect)
    expect(getConnection(db, id)?.status).toBe('needs_reconnect')
  })

  it('an injected clock at +17 months still refreshes; at +18 months the grant has ended', async () => {
    const id = connect()
    const hmrc = fakeHmrc()
    const holder = tokens(hmrc)
    clock = addMonths(GRANTED, 17)
    expect(grantDaysLeft(getConnection(db, id)!, clock)).toBeGreaterThan(28)
    expect(await holder.accessToken(id)).toBe('at-1')
    expect(getConnection(db, id)?.status).toBe('connected')

    clock = addMonths(GRANTED, 18)
    holder.forget(id)
    const err = await holder.accessToken(id).catch((e: unknown) => e)
    expect(needsReconnect(err)).toBe(true)
    expect((err as HmrcTokenError).code).toBe('grant_expired')
    expect(getConnection(db, id)?.status).toBe('needs_reconnect')
    expect(hmrc.calls).toHaveLength(1)
  })

  it('without the client id and secret, asks HMRC nothing and leaves the connection as it is', async () => {
    const id = connect()
    const hmrc = fakeHmrc()
    const holder = tokens(hmrc, { credentials: () => null })
    await expect(holder.accessToken(id)).rejects.toMatchObject({ kind: 'not-configured' })
    expect(hmrc.calls).toHaveLength(0)
    expect(getConnection(db, id)?.status).toBe('connected')
  })
})
