/**
 * The HMRC API clients built on HmrcClient: Hello World's three endpoints
 * for *Test connection* (P8.12) and the Test Fraud Prevention Headers API,
 * sandbox only (P8.12a). A fake HTTP layer replays HMRC's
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
import {
  FEEDBACK_APIS,
  FEEDBACK_PATH,
  VALIDATE_PATH,
  allValidationFeedback,
  headerResults,
  validateHeaders,
  validationFeedback
} from '../../../../src/main/integrations/hmrc/apis/test-fph'
import { HEADERS_BY_METHOD } from '../../../../src/main/integrations/hmrc/fph/headers'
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

/** HMRC's Test Fraud Prevention Headers answers (Test Fraud Prevention Headers API 1.0). */
const FPH = {
  valid: { status: 200, body: { specVersion: '3.1', code: 'VALID_HEADERS', message: 'All headers appear to be valid' } },
  potentiallyInvalid: {
    status: 200,
    body: {
      specVersion: '3.1',
      code: 'POTENTIALLY_INVALID_HEADERS',
      message: 'At least 1 header is potentially invalid',
      errors: [{ code: 'MISSING_HEADER', message: 'Header required', headers: ['gov-client-multi-factor'] }],
      warnings: [
        { code: 'POTENTIALLY_INVALID_HEADER', message: 'Value looks like a placeholder', headers: ['gov-client-mac-addresses', 'gov-client-multi-factor'] },
        { code: 'UNEXPECTED_HEADER', message: 'Header not expected for this connection method', headers: ['gov-client-public-ip'] }
      ]
    }
  },
  feedback: {
    status: 200,
    body: {
      specVersion: '3.1',
      requests: [
        { path: '/organisations/vat/{vrn}/obligations', method: 'GET', requestTimestamp: '2026-11-08T09:58:00.000Z', code: 'VALID_HEADERS' },
        {
          path: '/organisations/vat/{vrn}/liabilities',
          method: 'GET',
          requestTimestamp: '2026-11-08T09:59:00.000Z',
          code: 'INVALID_HEADERS',
          errors: [{ code: 'INVALID_HEADER', message: 'Timezone is not in the expected format', headers: ['gov-client-timezone'] }]
        }
      ]
    }
  },
  noFeedback: { status: 404, body: { code: 'MATCHING_RESOURCE_NOT_FOUND', message: 'No requests found' } }
} as const

describe('Test Fraud Prevention Headers', () => {
  it('/validate is called with the application token and the DESKTOP_APP_DIRECT set, version 1.0 pinned', async () => {
    replies.push(FPH.valid)
    const v = await validateHeaders(client())
    expect(sent[0].url).toBe(`https://test-api.service.hmrc.gov.uk${VALIDATE_PATH}`)
    expect(sent[0].init.headers).toMatchObject({ Authorization: 'Bearer app-1', Accept: 'application/vnd.hmrc.1.0+json', 'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT' })
    expect(userTokenCalls).toBe(0)
    expect(v).toMatchObject({ code: 'VALID_HEADERS', specVersion: '3.1', connectionMethod: 'DESKTOP_APP_DIRECT' })
    expect(v.headers.map((h) => h.header)).toEqual([...HEADERS_BY_METHOD.DESKTOP_APP_DIRECT])
    expect(v.headers.every((h) => h.result === 'valid' && h.sent)).toBe(true)
    expect(logRows()[0]).toMatchObject({ api: 'test-fraud-prevention-headers', api_version: '1.0', path_template: VALIDATE_PATH, status: 200 })
  })

  it("returns each header's result: errors over warnings, and headers HMRC names that are not sent", async () => {
    replies.push(FPH.potentiallyInvalid)
    const v = await validateHeaders(client())
    expect(v.code).toBe('POTENTIALLY_INVALID_HEADERS')
    const by = Object.fromEntries(v.headers.map((h) => [h.header, h]))
    expect(by['Gov-Client-Multi-Factor']).toEqual({ header: 'Gov-Client-Multi-Factor', result: 'error', messages: ['Header required', 'Value looks like a placeholder'], sent: true })
    expect(by['Gov-Client-MAC-Addresses']).toMatchObject({ result: 'warning', sent: true })
    expect(by['gov-client-public-ip']).toEqual({ header: 'gov-client-public-ip', result: 'warning', messages: ['Header not expected for this connection method'], sent: false })
    expect(by['Gov-Client-Timezone']).toMatchObject({ result: 'valid', messages: [] })
  })

  it('a batch check sends the BATCH_PROCESS_DIRECT set and judges only its headers', async () => {
    replies.push(FPH.valid)
    const v = await validateHeaders(client(), { kind: 'batch' })
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Client-Connection-Method': 'BATCH_PROCESS_DIRECT' })
    expect(v.headers.map((h) => h.header)).toEqual([...HEADERS_BY_METHOD.BATCH_PROCESS_DIRECT])
    expect(v.headers.map((h) => h.header)).not.toContain('Gov-Client-Multi-Factor')
  })

  it('validation-feedback for vat-mtd: the path filled, the connection method asked, each request judged', async () => {
    replies.push(FPH.feedback)
    const f = await validationFeedback(client(), 'vat-mtd')
    expect(sent[0].url).toBe('https://test-api.service.hmrc.gov.uk/test/fraud-prevention-headers/vat-mtd/validation-feedback?connectionMethod=DESKTOP_APP_DIRECT')
    expect(f).toMatchObject({ api: 'vat-mtd', connectionMethod: 'DESKTOP_APP_DIRECT', nothingHeld: false })
    expect(f.requests.map((r) => [r.path, r.code, r.specVersion])).toEqual([
      ['/organisations/vat/{vrn}/obligations', 'VALID_HEADERS', '3.1'],
      ['/organisations/vat/{vrn}/liabilities', 'INVALID_HEADERS', '3.1']
    ])
    expect(f.requests[1].headers.find((h) => h.header === 'Gov-Client-Timezone')).toMatchObject({ result: 'error', messages: ['Timezone is not in the expected format'] })
    expect(logRows()[0]).toMatchObject({ path_template: FEEDBACK_PATH })
    expect(JSON.stringify(logRows())).not.toContain('vat-mtd/validation-feedback')
  })

  it('the feedback for the batch method can be asked for on its own', async () => {
    replies.push(FPH.feedback)
    await validationFeedback(client(), 'vat-mtd', { connectionMethod: 'BATCH_PROCESS_DIRECT' })
    expect(new URL(sent[0].url).searchParams.get('connectionMethod')).toBe('BATCH_PROCESS_DIRECT')
  })

  it("HMRC's 404 means no recent requests: no feedback, not an error", async () => {
    replies.push(FPH.noFeedback)
    expect(await validationFeedback(client(), 'obligations-api')).toEqual({ api: 'obligations-api', connectionMethod: 'DESKTOP_APP_DIRECT', nothingHeld: true, requests: [] })
  })

  it('reads the feedback for vat-mtd and each Income Tax API, in order', async () => {
    FEEDBACK_APIS.forEach(() => replies.push(FPH.feedback))
    const all = await allValidationFeedback(client())
    expect(FEEDBACK_APIS[0]).toBe('vat-mtd')
    expect(FEEDBACK_APIS).toContain('obligations-api')
    expect(all.map((f) => f.api)).toEqual([...FEEDBACK_APIS])
    expect(sent.map((s) => new URL(s.url).pathname)).toEqual(FEEDBACK_APIS.map((a) => `/test/fraud-prevention-headers/${a}/validation-feedback`))
  })

  it('is the sandbox only: in production nothing is sent', async () => {
    await expect(validateHeaders(client('production'))).rejects.toThrow('sandbox only')
    await expect(validationFeedback(client('production'), 'vat-mtd')).rejects.toThrow('sandbox only')
    expect(sent).toHaveLength(0)
    expect(logRows()).toHaveLength(0)
  })

  it('a failure is reported by the pipeline as its outcome', async () => {
    replies.push({ status: 403, body: { code: 'RESOURCE_FORBIDDEN', message: 'The application is not subscribed' } })
    await expect(validateHeaders(client())).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'configuration' })
  })

  it('a malformed answer gives no overall code, and malformed errors and warnings name no header', async () => {
    replies.push({ status: 200, body: { code: 'ALL_GOOD', errors: 'nope' } })
    expect((await validateHeaders(client())).code).toBeNull()
    expect(headerResults({ errors: 'nope', warnings: [null, { headers: [3] }] }, 'BATCH_PROCESS_DIRECT').every((h) => h.result === 'valid' && h.sent)).toBe(true)
  })
})
