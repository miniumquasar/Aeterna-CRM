/**
 * The HMRC API clients built on HmrcClient (P8.12): Hello World's three
 * endpoints for *Test connection*. A fake HTTP layer replays HMRC's
 * answers (the fixtures below, in HMRC's documented shapes), the fraud
 * headers come from a fake header set and the tokens from fakes. Nothing
 * reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import { HELLO_ENDPOINTS, HELLO_ORDER, hello, helloApplication, helloUser, helloWorld, testConnection } from '../../../../src/main/integrations/hmrc/apis/hello'
import { saveConnection, getConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HmrcEnvironment } from '../../../../src/main/integrations/hmrc/config'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcClient, type HmrcClientOptions } from '../../../../src/main/integrations/hmrc/http/client'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcRequestInit, HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import { createTestDb } from '../../../helpers/db'

/** HMRC's Hello World answers (Hello World API 1.0). */
const FIXTURES = {
  world: { status: 200, body: { message: 'Hello World' } },
  application: { status: 200, body: { message: 'Hello Application' } },
  user: { status: 200, body: { message: 'Hello User' } },
  invalidCredentials: { status: 401, body: { code: 'INVALID_CREDENTIALS', message: 'Invalid Authentication information provided' } },
  invalidScope: { status: 403, body: { code: 'INVALID_SCOPE', message: 'Cannot access the required resource. Ensure this token has all the required scopes.' } }
} as const

interface Sent {
  url: string
  init: HmrcRequestInit
}
type Reply = { status: number; body?: unknown; headers?: Record<string, string> }

let db: Db
let clock: number
let connectionId: number
let sent: Sent[]
let replies: Reply[]
let userTokenCalls: number
let appTokenCalls: number

const now = (): Date => new Date(clock)

const request: HmrcRequest = async (url, init) => {
  sent.push({ url, init })
  clock += 50
  const r = replies.shift() ?? { status: 500 }
  const text = r.body === undefined ? '' : JSON.stringify(r.body)
  const res: HmrcResponse = { status: r.status, headers: new Headers({ 'X-CorrelationId': `corr-${sent.length}`, ...r.headers }), text: async () => text }
  return res
}

const headerSet = async (i: HeaderSetInput): Promise<HeaderSet> => ({
  method: i.method,
  environment: i.environment,
  headers: { 'Gov-Client-Connection-Method': i.method },
  omissions: [],
  blocked: false,
  blockedBy: []
})

function client(environment: HmrcEnvironment = 'sandbox', over: Partial<HmrcClientOptions> = {}): HmrcClient {
  return new HmrcClient({
    db,
    environment,
    userTokens: {
      accessToken: async () => `user-${++userTokenCalls}`,
      forget: () => undefined
    },
    applicationTokens: { get: async () => ({ accessToken: `app-${++appTokenCalls}` }), forget: () => undefined },
    limiter: { acquire: async () => undefined, pauseFor: () => undefined },
    headerSet,
    request,
    now,
    sleep: async (ms) => void (clock += ms),
    random: () => 0,
    deprecationNotice: () => undefined,
    ...over
  })
}

const logRows = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM hmrc_api_log ORDER BY id').all() as Array<Record<string, unknown>>

beforeEach(() => {
  db = createTestDb().db
  clock = Date.parse('2026-11-08T10:00:00.000Z')
  connectionId = saveConnection(db, { environment: 'sandbox', arn: 'AARN1234567', scopes: ['read:vat', 'hello'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id
  sent = []
  replies = []
  userTokenCalls = 0
  appTokenCalls = 0
})

describe('Hello World', () => {
  it('has the three endpoints, each with its own access, in the order Test connection calls them', () => {
    expect(HELLO_ORDER).toEqual(['world', 'application', 'user'])
    expect(HELLO_ENDPOINTS).toEqual({
      world: { path: '/hello/world', access: 'open' },
      application: { path: '/hello/application', access: 'application' },
      user: { path: '/hello/user', access: 'user' }
    })
  })

  it('/hello/world is open: no token, version 1.0 pinned in Accept', async () => {
    replies.push(FIXTURES.world)
    const check = await helloWorld(client())
    expect(check).toEqual({ endpoint: 'world', path: '/hello/world', result: 'passed', message: 'Hello World', outcome: null, errorCode: null, detail: null })
    const [{ url, init }] = sent
    expect(url).toBe('https://test-api.service.hmrc.gov.uk/hello/world')
    expect(init.method).toBe('GET')
    expect(init.headers).toMatchObject({ Accept: 'application/vnd.hmrc.1.0+json', 'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT' })
    expect(init.headers).not.toHaveProperty('Authorization')
    expect(userTokenCalls + appTokenCalls).toBe(0)
  })

  it('/hello/application uses the client-credentials token, never the connection', async () => {
    replies.push(FIXTURES.application)
    const check = await helloApplication(client())
    expect(check).toMatchObject({ result: 'passed', message: 'Hello Application' })
    expect(sent[0].url).toBe('https://test-api.service.hmrc.gov.uk/hello/application')
    expect(sent[0].init.headers).toMatchObject({ Authorization: 'Bearer app-1', Accept: 'application/vnd.hmrc.1.0+json' })
    expect(userTokenCalls).toBe(0)
    expect(logRows()[0]).toMatchObject({ api: 'hello', api_version: '1.0', path_template: '/hello/application', status: 200, connection_id: null })
  })

  it("/hello/user uses the connection's token and logs the connection", async () => {
    replies.push(FIXTURES.user)
    const check = await helloUser(client(), connectionId, { userId: 1 })
    expect(check).toMatchObject({ endpoint: 'user', result: 'passed', message: 'Hello User' })
    expect(sent[0].init.headers).toMatchObject({ Authorization: 'Bearer user-1' })
    expect(appTokenCalls).toBe(0)
    expect(logRows()[0]).toMatchObject({ path_template: '/hello/user', connection_id: connectionId, user_id: 1, connection_method: 'DESKTOP_APP_DIRECT' })
  })

  it('works in production too, against the production host', async () => {
    replies.push(FIXTURES.world)
    expect(await helloWorld(client('production'))).toMatchObject({ result: 'passed' })
    expect(sent[0].url).toBe('https://api.service.hmrc.gov.uk/hello/world')
  })

  it('a batch call goes as BATCH_PROCESS_DIRECT', async () => {
    replies.push(FIXTURES.world)
    await helloWorld(client(), { kind: 'batch' })
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Client-Connection-Method': 'BATCH_PROCESS_DIRECT' })
  })

  it('/hello/user without a connection is not run and sends nothing', async () => {
    expect(await hello(client(), 'user')).toEqual({ endpoint: 'user', path: '/hello/user', result: 'not-run', message: null, outcome: null, errorCode: null, detail: 'There is no HMRC connection to test the sign-in with.' })
    expect(sent).toHaveLength(0)
  })

  it('reports a failure as a failed check with its outcome and HMRC code', async () => {
    replies.push(FIXTURES.invalidScope)
    const check = await helloUser(client(), connectionId)
    expect(check).toMatchObject({ result: 'failed', outcome: 'configuration', errorCode: 'INVALID_SCOPE', message: null })
    expect(check.detail).toBeTruthy()
  })

  it('a /hello/user 401 is refreshed once, then the connection is marked needs reconnect', async () => {
    replies.push(FIXTURES.invalidCredentials, FIXTURES.invalidCredentials, FIXTURES.invalidCredentials)
    const check = await helloUser(client(), connectionId)
    expect(check).toMatchObject({ result: 'failed', outcome: 'needs-reconnect', errorCode: 'INVALID_CREDENTIALS' })
    expect(sent.map((s) => new URL(s.url).pathname)).toEqual(['/hello/user', '/hello/user', '/hello/user'])
    expect(getConnection(db, connectionId)?.status).toBe('needs_reconnect')
  })

  it('a /hello/application 401 is retried once with a new application token, and never marks a connection', async () => {
    replies.push(FIXTURES.invalidCredentials, FIXTURES.invalidCredentials)
    const check = await helloApplication(client())
    expect(check).toMatchObject({ result: 'failed', outcome: 'failed', errorCode: 'INVALID_CREDENTIALS' })
    expect(sent).toHaveLength(2)
    expect(sent.map((s) => s.init.headers?.Authorization)).toEqual(['Bearer app-1', 'Bearer app-2'])
    expect(getConnection(db, connectionId)?.status).toBe('connected')
  })

  it('Test connection calls the three in order and reports each on its own', async () => {
    replies.push(FIXTURES.world, FIXTURES.invalidScope, FIXTURES.user)
    const checks = await testConnection(client(), { connectionId })
    expect(checks.map((c) => [c.endpoint, c.result])).toEqual([
      ['world', 'passed'],
      ['application', 'failed'],
      ['user', 'passed']
    ])
    expect(sent.map((s) => new URL(s.url).pathname)).toEqual(['/hello/world', '/hello/application', '/hello/user'])
  })

  it('Test connection without a connection runs the first two and marks the third not run', async () => {
    replies.push(FIXTURES.world, FIXTURES.application)
    const checks = await testConnection(client())
    expect(checks.map((c) => c.result)).toEqual(['passed', 'passed', 'not-run'])
    expect(sent).toHaveLength(2)
  })

  it('an abort is thrown, not reported as a check', async () => {
    const ac = new AbortController()
    ac.abort(new Error('stopped'))
    await expect(helloWorld(client('sandbox', { limiter: { acquire: async () => { throw ac.signal.reason }, pauseFor: () => undefined } }), { signal: ac.signal })).rejects.toThrow('stopped')
  })
})
