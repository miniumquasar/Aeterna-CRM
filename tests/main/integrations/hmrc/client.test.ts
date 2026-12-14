/**
 * HmrcClient: the one pipeline and the one retry policy (P8.11; 07 §26.3,
 * §28), and the API log writer. A fake HTTP layer plays HMRC's API host, a
 * fake clock and sleep stand in for time, and the fraud headers come from a
 * fake header set. Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import { HmrcLogRefused, isSafePathTemplate, pruneApiLog, writeApiLog } from '../../../../src/main/integrations/hmrc/api-log'
import { getConnection, saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import {
  BACKOFF_BASE_MS,
  BACKOFF_CAP_MS,
  CALL_TIMEOUT_MS,
  HmrcCallError,
  HmrcClient,
  MAINTENANCE_RETRY_MS,
  THROTTLE_TRIES,
  backoffMs,
  fillPath,
  type HmrcCall,
  type HmrcClientOptions
} from '../../../../src/main/integrations/hmrc/http/client'
import { HmrcTokenError, type HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcRequestInit, HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import { refreshNotifications } from '../../../../src/main/services/scheduler'
import { createTestDb } from '../../../helpers/db'

const VRN = '123456789'
const OBLIGATIONS = '/organisations/vat/{vrn}/obligations'

interface Sent {
  url: string
  init: HmrcRequestInit
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | { throws: Error }

let db: Db
let clock: number
let connectionId: number
let sent: Sent[]
let replies: Reply[]
let slept: number[]
let paused: number[]
let acquired: string[]
let forgotten: Array<number | undefined>
let tokenCalls: number
let tokenError: Error | null
let blocked: boolean
const order: string[] = []

const now = (): Date => new Date(clock)

const request: HmrcRequest = async (url, init) => {
  order.push('send')
  sent.push({ url, init })
  clock += 120
  const r = replies.shift() ?? { status: 200, body: {} }
  if ('throws' in r) throw r.throws
  const text = r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body)
  const res: HmrcResponse = { status: r.status, headers: new Headers({ 'X-CorrelationId': `corr-${sent.length}`, ...r.headers }), text: async () => text }
  return res
}

const headerSet = async (i: HeaderSetInput): Promise<HeaderSet> => {
  order.push('headers')
  return {
    method: i.method,
    environment: i.environment,
    headers: { 'Gov-Client-Connection-Method': i.method, 'Gov-Client-User-IDs': `os=me&aeterna-crm=${i.crmUserId ?? ''}` },
    omissions: [{ header: 'Gov-Client-MAC-Addresses', reason: 'none', sent: 'omitted', agreed: false }],
    blocked,
    blockedBy: blocked ? ['Gov-Client-MAC-Addresses'] : []
  }
}

function client(over: Partial<HmrcClientOptions> = {}): HmrcClient {
  return new HmrcClient({
    db,
    environment: 'sandbox',
    userTokens: {
      accessToken: async () => {
        order.push('token')
        if (tokenError) throw tokenError
        tokenCalls += 1
        return `at-${tokenCalls}`
      },
      forget: (id) => forgotten.push(id)
    },
    applicationTokens: { get: async () => ({ accessToken: 'app-token' }), forget: () => forgotten.push(-1) },
    limiter: {
      acquire: async (o) => {
        order.push('limiter')
        acquired.push(o?.kind ?? 'batch')
      },
      pauseFor: (ms) => paused.push(ms)
    },
    headerSet,
    request,
    now,
    sleep: async (ms) => {
      slept.push(ms)
      clock += ms
    },
    random: () => 0.5,
    ...over
  })
}

const read = (over: Partial<HmrcCall> = {}): HmrcCall => ({
  api: 'vat',
  method: 'GET',
  path: OBLIGATIONS,
  params: { vrn: VRN },
  query: { status: 'O' },
  connectionId,
  kind: 'batch',
  userId: 3,
  clientId: null,
  ...over
})

const logRows = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM hmrc_api_log ORDER BY id').all() as Array<Record<string, unknown>>

async function failure(p: Promise<unknown>): Promise<HmrcCallError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(HmrcCallError)
    return err as HmrcCallError
  }
  throw new Error('expected the call to fail')
}

beforeEach(() => {
  db = createTestDb().db
  clock = Date.parse('2026-11-08T10:00:00.000Z')
  connectionId = saveConnection(db, { environment: 'sandbox', arn: 'AARN1234567', scopes: ['read:vat', 'hello'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id
  sent = []
  replies = []
  slept = []
  paused = []
  acquired = []
  forgotten = []
  tokenCalls = 0
  tokenError = null
  blocked = false
  order.length = 0
})

describe('the pipeline', () => {
  it('runs limiter → token → headers → Accept → timeout → transport, and captures Deprecation, Sunset and Link', async () => {
    replies.push({ status: 200, body: { obligations: [] }, headers: { Deprecation: 'true', Sunset: 'Sat, 01 May 2027 00:00:00 GMT', Link: '<https://developer.service.hmrc.gov.uk>; rel="deprecation"' } })
    const signals: number[] = []
    const r = await client({ timeout: (ms) => (signals.push(ms), new AbortController().signal) }).call(read({ kind: 'interactive', testScenario: 'QUARTERLY_NONE_MET' }))

    expect(order).toEqual(['limiter', 'token', 'headers', 'send'])
    expect(signals).toEqual([CALL_TIMEOUT_MS])
    expect(r).toMatchObject({ status: 200, body: { obligations: [] }, nothingHeld: false, correlationId: 'corr-1', deprecation: 'true', sunset: 'Sat, 01 May 2027 00:00:00 GMT' })
    expect(r.link).toContain('rel="deprecation"')
    expect(acquired).toEqual(['interactive'])

    const [{ url, init }] = sent
    expect(url).toBe(`https://test-api.service.hmrc.gov.uk/organisations/vat/${VRN}/obligations?status=O`)
    expect(init.headers).toMatchObject({
      Accept: 'application/vnd.hmrc.1.0+json',
      Authorization: 'Bearer at-1',
      'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT',
      'Gov-Client-User-IDs': 'os=me&aeterna-crm=3',
      'Gov-Test-Scenario': 'QUARTERLY_NONE_MET'
    })
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('writes one log row per attempt, with the template and never a token, body or VRN', async () => {
    replies.push({ status: 200, body: { secret: VRN } })
    await client().call(read({ clientId: null, runId: 7 }))
    const rows = logRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      environment: 'sandbox',
      requested_at: '2026-11-08T10:00:00.000Z',
      run_id: 7,
      connection_id: connectionId,
      user_id: null,
      api: 'vat',
      api_version: '1.0',
      method: 'GET',
      path_template: OBLIGATIONS,
      status: 200,
      error_code: null,
      correlation_id: 'corr-1',
      duration_ms: 120,
      attempt: 1,
      connection_method: 'BATCH_PROCESS_DIRECT',
      omitted_headers: '["Gov-Client-MAC-Addresses"]'
    })
    const all = JSON.stringify(rows)
    expect(all).not.toContain(VRN)
    expect(all).not.toContain('at-1')
    expect(all).not.toContain('secret')
  })

  it('logs the person for an interactive call only', async () => {
    await client().call(read({ kind: 'interactive' }))
    await client().call(read({ kind: 'batch' }))
    expect(logRows().map((r) => r.user_id)).toEqual([3, null])
  })

  it('calls an application-restricted API with the application token, and an open one with none', async () => {
    await client().call({ api: 'check-vat-number', method: 'GET', path: '/organisations/vat/check-vat-number/lookup/{vrn}', params: { vrn: VRN }, kind: 'interactive' })
    await client().call({ api: 'agent-authorisation-test-support', method: 'GET', path: '/agent-authorisation-test-support/ping', kind: 'interactive' })
    expect(sent[0].init.headers.Authorization).toBe('Bearer app-token')
    expect(sent[1].init.headers.Authorization).toBeUndefined()
    expect(logRows().map((r) => r.connection_id)).toEqual([null, null])
  })

  it('refuses before sending: a filled-in path, a missing value, a production test scenario, a sandbox-only API in production', async () => {
    await expect(client().call(read({ path: `/organisations/vat/${VRN}/obligations` }))).rejects.toThrow(/template/)
    await expect(client().call(read({ params: {} }))).rejects.toThrow(/\{vrn\}/)
    await expect(client({ environment: 'production' }).call(read({ testScenario: 'X' }))).rejects.toThrow(/sandbox only/)
    await expect(client({ environment: 'production' }).call({ api: 'create-test-user', method: 'POST', path: '/create-test-user/agents', kind: 'interactive' })).rejects.toThrow(/sandbox only/)
    expect(sent).toHaveLength(0)
  })

  it('sends a POST body as JSON', async () => {
    replies.push({ status: 201, body: { processingDate: '2026-11-08' } })
    const r = await client().call(read({ method: 'POST', path: '/organisations/vat/{vrn}/returns', body: { periodKey: '18A1' }, kind: 'interactive' }))
    expect(r.status).toBe(201)
    expect(sent[0].init.body).toBe('{"periodKey":"18A1"}')
    expect(sent[0].init.headers['Content-Type']).toBe('application/json')
    expect(JSON.stringify(logRows())).not.toContain('18A1')
  })

  it('holds a call whose fraud headers are blocked, and sends nothing', async () => {
    blocked = true
    const read1 = await failure(client().call(read()))
    expect(read1.outcome).toBe('headers-blocked')
    expect(read1.stopsRun).toBe(true)
    const post = await failure(client().call(read({ method: 'POST', body: {} })))
    expect(post.stopsRun).toBe(false)
    expect(sent).toHaveLength(0)
  })
})

describe('the retry policy', () => {
  it('two 500s then a 200 succeeds, with the back-off between and three log rows', async () => {
    replies.push({ status: 500, body: { code: 'SERVER_ERROR', message: 'x' } }, { status: 500, body: { code: 'SERVER_ERROR', message: 'x' } }, { status: 200, body: { ok: 1 } })
    const r = await client().call(read())
    expect(r.body).toEqual({ ok: 1 })
    expect(slept).toEqual([BACKOFF_BASE_MS / 2, BACKOFF_BASE_MS])
    expect(logRows().map((x) => [x.attempt, x.status, x.error_code])).toEqual([
      [1, 500, 'SERVER_ERROR'],
      [2, 500, 'SERVER_ERROR'],
      [3, 200, null]
    ])
  })

  it('a third 500, 502 or 504 on a read is a server error that does not stop the run', async () => {
    replies.push({ status: 502 }, { status: 504 }, { status: 500 })
    const e = await failure(client().call(read()))
    expect(e).toMatchObject({ outcome: 'server-error', stopsRun: false })
    expect(sent).toHaveLength(3)
  })

  it('a network error or timeout on a read is retried as a 500', async () => {
    const timeout = new DOMException('timed out', 'TimeoutError')
    replies.push({ throws: new TypeError('fetch failed') }, { throws: timeout }, { status: 200, body: {} })
    await client().call(read())
    expect(logRows().map((x) => [x.status, x.error_code])).toEqual([
      [null, 'NETWORK_ERROR'],
      [null, 'TIMEOUT'],
      [200, null]
    ])
  })

  it('never retries a POST: a 500 or no answer leaves the outcome unknown', async () => {
    replies.push({ status: 500 })
    const e = await failure(client().call(read({ method: 'POST', body: {} })))
    expect(e.outcome).toBe('outcome-unknown')
    replies.push({ throws: new TypeError('fetch failed') })
    expect((await failure(client().call(read({ method: 'POST', body: {} })))).outcome).toBe('outcome-unknown')
    replies.push({ status: 401, body: { code: 'INVALID_CREDENTIALS', message: 'x' } })
    expect((await failure(client().call(read({ method: 'POST', body: {} })))).outcome).toBe('failed')
    expect(sent).toHaveLength(3)
    expect(slept).toEqual([])
  })

  it('401 refreshes once and retries once', async () => {
    replies.push({ status: 401, body: { code: 'INVALID_CREDENTIALS', message: 'x' } }, { status: 200, body: {} })
    await client().call(read())
    expect(forgotten).toEqual([connectionId])
    expect(sent.map((s) => s.init.headers.Authorization)).toEqual(['Bearer at-1', 'Bearer at-2'])
  })

  it('a second 401 with a successful probe is a problem with this client only; the connection stays connected', async () => {
    replies.push({ status: 401, body: { code: 'INVALID_CREDENTIALS', message: 'x' } }, { status: 401, body: { code: 'UNAUTHORIZED', message: 'x' } }, { status: 200, body: { message: 'Hello User' } })
    const e = await failure(client().call(read()))
    expect(e).toMatchObject({ outcome: 'client-not-reachable', stopsRun: false })
    expect(sent[2].url).toBe('https://test-api.service.hmrc.gov.uk/hello/user')
    expect(sent[2].init.headers.Authorization).toBe('Bearer at-2')
    expect(getConnection(db, connectionId)?.status).toBe('connected')
    expect(logRows().map((x) => [x.api, x.path_template, x.attempt])).toEqual([
      ['vat', OBLIGATIONS, 1],
      ['vat', OBLIGATIONS, 2],
      ['hello', '/hello/user', 1]
    ])
  })

  it('a second 401 with a failed probe makes the connection needs reconnect and stops the run', async () => {
    replies.push({ status: 401 }, { status: 401 }, { status: 401, body: { code: 'INVALID_CREDENTIALS', message: 'x' } })
    const e = await failure(client().call(read()))
    expect(e).toMatchObject({ outcome: 'needs-reconnect', stopsRun: true })
    expect(getConnection(db, connectionId)?.status).toBe('needs_reconnect')
  })

  it('invalid_grant on the refresh is needs reconnect, and nothing is sent', async () => {
    tokenError = new HmrcTokenError('reconnect', 'invalid-grant', 'invalid_grant')
    const e = await failure(client().call(read()))
    expect(e).toMatchObject({ outcome: 'needs-reconnect', stopsRun: true })
    expect(sent).toHaveLength(0)
  })

  it('429 backs off with full jitter up to 5 tries, pausing the limiter, then leaves the client due', async () => {
    for (let i = 0; i < THROTTLE_TRIES; i++) replies.push({ status: 429, body: { code: 'MESSAGE_THROTTLED_OUT', message: 'x' } })
    const e = await failure(client().call(read()))
    expect(e).toMatchObject({ outcome: 'throttled', stopsRun: false })
    expect(sent).toHaveLength(THROTTLE_TRIES)
    expect(slept).toEqual([1_000, 2_000, 4_000, 8_000])
    expect(paused).toEqual(slept)
    expect(logRows()).toHaveLength(THROTTLE_TRIES)
  })

  it('a 429 then a 200 succeeds', async () => {
    replies.push({ status: 429 }, { status: 200, body: { ok: true } })
    expect((await client().call(read())).body).toEqual({ ok: true })
  })

  it('503 stops the run and asks for another try in 60 minutes', async () => {
    replies.push({ status: 503, body: { code: 'SCHEDULED_MAINTENANCE', message: 'x' } })
    const e = await failure(client().call(read()))
    expect(e).toMatchObject({ outcome: 'maintenance', stopsRun: true, retryInMs: MAINTENANCE_RETRY_MS })
    expect(sent).toHaveLength(1)
  })

  it('403 not authorised skips the client; 403 RESOURCE_FORBIDDEN or INVALID_SCOPE stops the run', async () => {
    replies.push({ status: 403, body: { code: 'CLIENT_OR_AGENT_NOT_AUTHORISED', message: 'x' } })
    expect(await failure(client().call(read()))).toMatchObject({ outcome: 'not-authorised', stopsRun: false })
    replies.push({ status: 403, body: { code: 'RESOURCE_FORBIDDEN', message: 'x' } })
    expect(await failure(client().call(read()))).toMatchObject({ outcome: 'configuration', stopsRun: true })
    replies.push({ status: 403, body: { code: 'INVALID_SCOPE', message: 'x' } })
    expect(await failure(client().call(read()))).toMatchObject({ outcome: 'configuration', stopsRun: true })
  })

  it('404 NOT_FOUND is nothing held, not an error', async () => {
    replies.push({ status: 404, body: { code: 'NOT_FOUND', message: 'x' } })
    const r = await client().call(read())
    expect(r).toMatchObject({ status: 404, body: null, nothingHeld: true })
    expect(logRows()[0]).toMatchObject({ status: 404, error_code: 'NOT_FOUND' })
  })

  it('another 4xx is a failure, not retried', async () => {
    replies.push({ status: 400, body: { code: 'INVALID_DATE_RANGE', message: 'x' } })
    const e = await failure(client().call(read()))
    expect(e.outcome).toBe('failed')
    expect(e.hmrc?.code).toBe('INVALID_DATE_RANGE')
    expect(sent).toHaveLength(1)
  })

  it('a caller’s cancel is not retried', async () => {
    const ac = new AbortController()
    const cancelled = new Error('cancelled')
    const hmrc: HmrcRequest = async () => {
      ac.abort(cancelled)
      throw new DOMException('aborted', 'AbortError')
    }
    await expect(client({ request: hmrc }).call(read({ signal: ac.signal }))).rejects.toBe(cancelled)
    expect(logRows().map((r) => r.error_code)).toEqual(['CANCELLED'])
  })
})

describe('PUT and DELETE', () => {
  const INVITATION = '/agent-authorisation-test-support/invitations/{invitationId}'
  const open = (method: HmrcCall['method']): HmrcCall => ({ api: 'agent-authorisation-test-support', method, path: INVITATION, params: { invitationId: 'CS5AK7O8FPC43' }, kind: 'interactive', userId: 3 })

  it('a PUT with no body is sent with an empty one and no Content-Type; open, so no token', async () => {
    replies.push({ status: 204 })
    const r = await client().call(open('PUT'))
    expect(r).toMatchObject({ status: 204, body: null, nothingHeld: false })
    expect(sent[0].url).toBe('https://test-api.service.hmrc.gov.uk/agent-authorisation-test-support/invitations/CS5AK7O8FPC43')
    expect(sent[0].init.method).toBe('PUT')
    expect(sent[0].init.body).toBe('')
    expect(sent[0].init.headers).not.toHaveProperty('Content-Type')
    expect(sent[0].init.headers).not.toHaveProperty('Authorization')
    expect(sent[0].init.headers.Accept).toBe('application/vnd.hmrc.1.0+json')
    expect(tokenCalls).toBe(0)
    expect(logRows()[0]).toMatchObject({ method: 'PUT', path_template: INVITATION, status: 204, connection_id: null })
    expect(JSON.stringify(logRows())).not.toContain('CS5AK7O8FPC43')
  })

  it('a PUT with a body sends it as JSON', async () => {
    replies.push({ status: 200, body: {} })
    await client().call({ ...open('PUT'), body: { accept: true } })
    expect(sent[0].init.body).toBe('{"accept":true}')
    expect(sent[0].init.headers['Content-Type']).toBe('application/json')
  })

  it('a DELETE is sent with no body', async () => {
    replies.push({ status: 204 })
    await client().call(open('DELETE'))
    expect(sent[0].init).toMatchObject({ method: 'DELETE' })
    expect(sent[0].init.body).toBeUndefined()
    expect(logRows()[0]).toMatchObject({ method: 'DELETE', status: 204 })
  })

  it.each(['PUT', 'DELETE'] as const)('a %s is a write: never retried after a 500, no answer, a 429 or a 401', async (method) => {
    replies.push({ status: 500 })
    expect((await failure(client().call(open(method)))).outcome).toBe('outcome-unknown')
    replies.push({ throws: new TypeError('fetch failed') })
    expect((await failure(client().call(open(method)))).outcome).toBe('outcome-unknown')
    replies.push({ status: 429, body: { code: 'MESSAGE_THROTTLED_OUT', message: 'x' } })
    expect((await failure(client().call(open(method)))).outcome).toBe('throttled')
    replies.push({ status: 401, body: { code: 'INVALID_CREDENTIALS', message: 'x' } })
    expect((await failure(client().call(open(method)))).outcome).toBe('failed')
    expect(sent).toHaveLength(4)
    expect(slept).toEqual([])
  })

  it("HMRC's 404 with no error code, a 409 and a 403 are failures with their status", async () => {
    replies.push({ status: 404 }, { status: 409 }, { status: 403 })
    for (const status of [404, 409, 403]) {
      const e = await failure(client().call(open('PUT')))
      expect(e.outcome).toBe('failed')
      expect(e.hmrc?.status).toBe(status)
    }
  })

  it('a blocked header set holds a write without stopping the run', async () => {
    blocked = true
    expect(await failure(client().call(open('DELETE')))).toMatchObject({ outcome: 'headers-blocked', stopsRun: false })
    expect(sent).toHaveLength(0)
  })
})

describe('backoffMs and fillPath', () => {
  it('draws from [0, min(cap, base · 2^retry))', () => {
    expect(backoffMs(0, () => 0)).toBe(0)
    expect(backoffMs(0, () => 0.999)).toBeLessThan(BACKOFF_BASE_MS)
    expect(backoffMs(3, () => 0.5)).toBe(8_000)
    expect(backoffMs(20, () => 0.999999)).toBeLessThan(BACKOFF_CAP_MS)
  })

  it('percent-encodes each value', () => {
    expect(fillPath('/a/{x}/b', { x: 'A B/C' })).toBe('/a/A%20B%2FC/b')
  })
})

describe('the API log writer', () => {
  const entry = {
    environment: 'sandbox' as const,
    requestedAt: new Date('2026-11-08T10:00:00.000Z'),
    api: 'vat',
    apiVersion: '1.0',
    method: 'GET' as const,
    pathTemplate: OBLIGATIONS,
    status: 200,
    durationMs: 10,
    attempt: 1,
    connectionMethod: 'BATCH_PROCESS_DIRECT' as const
  }

  it('refuses a template with an identifier, a batch call with a person, and a test scenario outside the sandbox', () => {
    expect(isSafePathTemplate(OBLIGATIONS)).toBe(true)
    expect(isSafePathTemplate(`/organisations/vat/${VRN}/obligations`)).toBe(false)
    expect(() => writeApiLog(db, { ...entry, pathTemplate: '/individuals/AA123456A' })).toThrow(HmrcLogRefused)
    expect(() => writeApiLog(db, { ...entry, userId: 1 })).toThrow(HmrcLogRefused)
    expect(() => writeApiLog(db, { ...entry, environment: 'production', testScenario: 'X' })).toThrow(HmrcLogRefused)
    expect(logRows()).toHaveLength(0)
  })

  it('prunes rows older than 24 months', () => {
    writeApiLog(db, { ...entry, requestedAt: new Date('2024-11-01T00:00:00.000Z') })
    writeApiLog(db, { ...entry, requestedAt: new Date('2025-01-01T00:00:00.000Z') })
    expect(pruneApiLog(db, new Date('2026-11-08T00:00:00.000Z'))).toBe(1)
    expect(logRows()).toHaveLength(1)
  })

  it('is pruned by the scheduler’s housekeeping once a day, keeping 23 months and dropping 25', () => {
    const today = new Date('2026-11-08T09:00:00.000Z')
    const monthsBefore = (m: number): Date => {
      const d = new Date(today.getTime())
      d.setUTCMonth(d.getUTCMonth() - m)
      return d
    }
    writeApiLog(db, { ...entry, requestedAt: monthsBefore(25), api: 'old' })
    writeApiLog(db, { ...entry, requestedAt: monthsBefore(23), api: 'kept' })
    refreshNotifications(db, today)
    expect(logRows().map((r) => r.api)).toEqual(['kept'])

    // Once a day: a row past 24 months written later the same day waits for the next day's run.
    writeApiLog(db, { ...entry, requestedAt: monthsBefore(26), api: 'later' })
    refreshNotifications(db, new Date('2026-11-08T17:00:00.000Z'))
    expect(logRows().map((r) => r.api)).toEqual(['kept', 'later'])
    refreshNotifications(db, new Date('2026-11-09T09:00:00.000Z'))
    expect(logRows().map((r) => r.api)).toEqual(['kept'])
  })
})
