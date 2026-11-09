/**
 * The HMRC API clients built on HmrcClient: Hello World's three endpoints
 * for *Test connection* (P8.12) and the Test Fraud Prevention Headers API,
 * sandbox only (P8.12a); Check a UK VAT number 2.0 and Initiate payment
 * 1.0 (P8.39). A fake HTTP layer replays HMRC's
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
import { LOOKUP_PATH, NOT_REGISTERED_SENTENCE, VERIFIED_LOOKUP_PATH, VatCheckError, checkableVrn, lookupVatNumber } from '../../../../src/main/integrations/hmrc/apis/vat-check'
import { VatAnswerError } from '../../../../src/main/integrations/hmrc/apis/vat'
import {
  PAY_PATH,
  STATUS_PATH,
  PaymentAnswerError,
  getPaymentStatus,
  payBody,
  paymentReference,
  startPayment,
  startVatPayment
} from '../../../../src/main/integrations/hmrc/apis/payments'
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

/** HMRC's Check a UK VAT number 2.0 answers (its OpenAPI file's examples). */
const CHECK = {
  found: {
    status: 200,
    body: {
      target: { name: 'Credite Sberger Donal Inc.', vatNumber: '553557881', address: { line1: '131B Barton Hamlet', postcode: 'SW97 5CK', countryCode: 'GB' } },
      processingDate: '2019-01-31T12:43:17+00:00'
    }
  },
  verified: {
    status: 200,
    body: {
      target: { name: 'Credite Sberger Donal Inc.', vatNumber: '553557881', address: { line1: '131B Barton Hamlet', line2: 'Ashford', postcode: 'SW97 5CK', countryCode: 'GB' } },
      requester: '146295999727',
      consultationNumber: 'ypAeKRPlW',
      processingDate: '2019-01-31T12:53:05+00:00'
    }
  },
  notFound: { status: 404, body: { code: 'NOT_FOUND', message: 'targetVrn does not match a registered company' } },
  badTarget: { status: 400, body: { code: 'INVALID_REQUEST', message: 'Invalid targetVrn - Vrn parameters should be 9 or 12 digits' } },
  badRequester: { status: 400, body: { code: 'INVALID_REQUEST', message: 'Invalid requesterVrn - Vrn parameters should be 9 or 12 digits' } },
  requesterUnknown: { status: 403, body: { code: 'INVALID_REQUEST', message: 'requesterVrn does not match a registered company' } }
} as const

describe('Check a UK VAT number', () => {
  it('uses the client-credentials token, version 2.0 pinned, and returns the name and postcode', async () => {
    replies.push(CHECK.found)
    const check = await lookupVatNumber(client(), 'GB 553 5578 81', { userId: 1 })
    expect(sent[0].url).toBe('https://test-api.service.hmrc.gov.uk/organisations/vat/check-vat-number/lookup/553557881')
    expect(sent[0].init.method).toBe('GET')
    expect(sent[0].init.headers).toMatchObject({ Authorization: 'Bearer app-1', Accept: 'application/vnd.hmrc.2.0+json', 'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT' })
    expect(userTokenCalls).toBe(0)
    expect(check).toEqual({
      registered: true,
      vatNumber: '553557881',
      name: 'Credite Sberger Donal Inc.',
      address: { lines: ['131B Barton Hamlet'], postcode: 'SW97 5CK', countryCode: 'GB' },
      postcode: 'SW97 5CK',
      processingDate: '2019-01-31T12:43:17+00:00',
      consultationNumber: null,
      requester: null
    })
    expect(logRows()[0]).toMatchObject({ api: 'check-vat-number', api_version: '2.0', path_template: LOOKUP_PATH, status: 200, connection_id: null, user_id: 1 })
    expect(JSON.stringify(logRows())).not.toContain('553557881')
  })

  it("with the practice's own number as requester, returns the consultationNumber", async () => {
    replies.push(CHECK.verified)
    const check = await lookupVatNumber(client(), '553557881', { requesterVrn: 'GB146295999727' })
    expect(sent[0].url).toBe('https://test-api.service.hmrc.gov.uk/organisations/vat/check-vat-number/lookup/553557881/146295999727')
    expect(check).toMatchObject({ registered: true, consultationNumber: 'ypAeKRPlW', requester: '146295999727', address: { lines: ['131B Barton Hamlet', 'Ashford'] } })
    expect(logRows()[0]).toMatchObject({ path_template: VERIFIED_LOOKUP_PATH })
    expect(JSON.stringify(logRows())).not.toContain('146295999727')
  })

  it('accepts 9- or 12-digit numbers, GB optional, and refuses anything else before sending', async () => {
    expect(checkableVrn('553557881')).toBe('553557881')
    expect(checkableVrn('gb 1462 9599 9727')).toBe('146295999727')
    expect(checkableVrn('GB553.557.881')).toBe('553557881')
    for (const bad of ['', '55355788', '5535578811', 'XI553557881', 'GBGD001', 'GBHA500', '1234567890123']) expect(checkableVrn(bad)).toBeNull()
    await expect(lookupVatNumber(client(), 'XI553557881')).rejects.toMatchObject({ name: 'VatCheckError', meaning: 'target-number' })
    await expect(lookupVatNumber(client(), '553557881', { requesterVrn: '12' })).rejects.toMatchObject({ name: 'VatCheckError', meaning: 'requester-number' })
    expect(sent).toHaveLength(0)
  })

  it("reads HMRC's 404 NOT_FOUND as no registration for that number, with no cause stated", async () => {
    replies.push(CHECK.notFound)
    const check = await lookupVatNumber(client(), '123456789')
    expect(check).toEqual({ registered: false, detail: NOT_REGISTERED_SENTENCE })
    expect(NOT_REGISTERED_SENTENCE).toBe('HMRC has no registration for that number.')
    expect(NOT_REGISTERED_SENTENCE).not.toMatch(/deregist|wrong|mistyp|cancel/i)
    expect(logRows()[0]).toMatchObject({ status: 404, error_code: 'NOT_FOUND' })
  })

  it("HMRC's refusals of a number name which number, without HMRC's developer text", async () => {
    replies.push(CHECK.badTarget, CHECK.badRequester, CHECK.requesterUnknown)
    const target = await lookupVatNumber(client(), '553557881').catch((e: unknown) => e)
    expect(target).toBeInstanceOf(VatCheckError)
    expect(target).toMatchObject({ meaning: 'target-number', code: 'INVALID_REQUEST' })
    expect((target as Error).message).not.toContain('targetVrn')
    await expect(lookupVatNumber(client(), '553557881', { requesterVrn: '146295999727' })).rejects.toMatchObject({ meaning: 'requester-number' })
    await expect(lookupVatNumber(client(), '553557881', { requesterVrn: '146295999727' })).rejects.toMatchObject({ meaning: 'requester-not-registered' })
    expect(sent).toHaveLength(3)
  })

  it('an answer without a name, number or address is not read as a match', async () => {
    replies.push({ status: 200, body: { target: { vatNumber: '553557881' }, processingDate: 'x' } })
    await expect(lookupVatNumber(client(), '553557881')).rejects.toBeInstanceOf(VatAnswerError)
  })

  it('a 401 is retried once with a new application token and never marks a connection', async () => {
    replies.push(FIXTURES.invalidCredentials, CHECK.found)
    expect(await lookupVatNumber(client(), '553557881')).toMatchObject({ registered: true })
    expect(sent.map((s) => s.init.headers?.Authorization)).toEqual(['Bearer app-1', 'Bearer app-2'])
    expect(getConnection(db, connectionId)?.status).toBe('connected')
  })

  it('works in production against the production host', async () => {
    replies.push(CHECK.found)
    await lookupVatNumber(client('production'), '553557881')
    expect(sent[0].url).toBe('https://api.service.hmrc.gov.uk/organisations/vat/check-vat-number/lookup/553557881')
  })
})

const JOURNEY_ID = 'a218f71d-9bf2-438e-851c-71d50866c2e9'

/** HMRC's Initiate payment 1.0 answers (its OpenAPI file's examples). */
const PAY = {
  started: { status: 201, body: { redirectURL: 'https://tax.gov.uk/payments/start/jhdugiuygdwuygsxajvbh', clientJourneyId: JOURNEY_ID } },
  status: (paymentStatus: string) => ({
    status: 200,
    body: { clientJourneyId: JOURNEY_ID, taxRegime: 'Vat', amountInPence: 1453, paymentStatus, bankAccount: { sortCode: '000000', accountNumber: '00000000' } }
  }),
  badRequest: { status: 400, body: { errors: ['Mandatory reference field was omitted.'] } },
  gone: { status: 404 }
}

describe('Initiate payment', () => {
  it('starts a VAT journey with the client-credentials token: the 9-digit VRN as reference, the amount in pence, nothing else', async () => {
    replies.push(PAY.started)
    const journey = await startVatPayment(client(), { vrn: 'GB 123 4567 82', amountPence: 123456 }, { userId: 1 })
    expect(journey).toEqual({ journeyId: JOURNEY_ID, redirectUrl: 'https://tax.gov.uk/payments/start/jhdugiuygdwuygsxajvbh' })
    expect(sent[0].url).toBe('https://test-api.service.hmrc.gov.uk/payments/make-payment/pay')
    expect(sent[0].init.method).toBe('POST')
    expect(sent[0].init.headers).toMatchObject({ Authorization: 'Bearer app-1', Accept: 'application/vnd.hmrc.1.0+json', 'Content-Type': 'application/json' })
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ taxRegime: 'Vat', reference: '123456782', amountInPence: 123456 })
    expect(userTokenCalls).toBe(0)
    expect(logRows()[0]).toMatchObject({ api: 'initiate-payment', api_version: '1.0', method: 'POST', path_template: PAY_PATH, status: 201, connection_id: null })
    expect(JSON.stringify(logRows())).not.toContain('123456782')
  })

  it('sends the back link and name only when given, and never a null', () => {
    expect(payBody({ regime: 'Vat', reference: '123456782', amountPence: 0, backUrl: 'https://example.com/back', friendlyName: ' Aeterna ' })).toEqual({
      taxRegime: 'Vat',
      reference: '123456782',
      amountInPence: 0,
      backURL: 'https://example.com/back',
      friendlyName: 'Aeterna'
    })
    expect(Object.keys(payBody({ regime: 'Vat', reference: '123456782', amountPence: 1, friendlyName: '  ' }))).toEqual(['taxRegime', 'reference', 'amountInPence'])
    expect(() => payBody({ regime: 'Vat', reference: '123456782', amountPence: 1, backUrl: 'http://example.com' })).toThrow('https')
  })

  it('refuses a bad reference or amount before sending', async () => {
    expect(paymentReference('Vat', 'gb123456782')).toBe('123456782')
    expect(paymentReference('SelfAssessment', '12345 67890K')).toBe('1234567890')
    expect(() => paymentReference('Vat', '123456789012')).toThrow('12-digit')
    expect(() => paymentReference('SelfAssessment', '123')).toThrow('10 digits')
    for (const amountPence of [-1, 1.5, Number.NaN]) await expect(startVatPayment(client(), { vrn: '123456782', amountPence })).rejects.toThrow('whole pence')
    expect(sent).toHaveLength(0)
  })

  it('a Self Assessment journey takes the UTR', async () => {
    replies.push(PAY.started)
    await startPayment(client(), { regime: 'SelfAssessment', reference: '1234567890', amountPence: 500 })
    expect(JSON.parse(String(sent[0].init.body))).toMatchObject({ taxRegime: 'SelfAssessment', reference: '1234567890' })
  })

  it("returns HMRC's statuses InProgress, Completed and Failed, keeping only the journey, regime, amount and status", async () => {
    replies.push(PAY.status('InProgress'), PAY.status('Completed'), PAY.status('Failed'))
    const read = [await getPaymentStatus(client(), JOURNEY_ID), await getPaymentStatus(client(), JOURNEY_ID, { kind: 'batch' }), await getPaymentStatus(client(), JOURNEY_ID)]
    expect(read.map((r) => r?.status)).toEqual(['InProgress', 'Completed', 'Failed'])
    expect(read[0]).toEqual({ journeyId: JOURNEY_ID, regime: 'Vat', amountPence: 1453, status: 'InProgress' })
    for (const r of read) expect(Object.keys(r ?? {}).sort()).toEqual(['amountPence', 'journeyId', 'regime', 'status'])
    expect(JSON.stringify(read)).not.toMatch(/sortCode|accountNumber|bank/i)
    expect(new URL(sent[0].url).pathname).toBe(STATUS_PATH)
    expect(new URL(sent[0].url).searchParams.get('clientJourneyId')).toBe(JOURNEY_ID)
    expect(sent[0].init.headers).toMatchObject({ Authorization: 'Bearer app-1' })
    expect(sent[1].init.headers).toMatchObject({ 'Gov-Client-Connection-Method': 'BATCH_PROCESS_DIRECT' })
    expect(logRows()[0]).toMatchObject({ path_template: STATUS_PATH })
    expect(JSON.stringify(logRows())).not.toContain(JOURNEY_ID)
  })

  it("HMRC's 404 for a journey is null: it never existed or HMRC no longer holds it", async () => {
    replies.push(PAY.gone)
    expect(await getPaymentStatus(client(), JOURNEY_ID)).toBeNull()
  })

  it('a journey id that is not a UUID, or a status HMRC does not document, is refused', async () => {
    await expect(getPaymentStatus(client(), 'not-a-journey')).rejects.toThrow('UUID')
    expect(sent).toHaveLength(0)
    replies.push(PAY.status('Scheduled'))
    await expect(getPaymentStatus(client(), JOURNEY_ID)).rejects.toBeInstanceOf(PaymentAnswerError)
  })

  it('the start is a write: never retried; a 5xx or an answer without a page is outcome-unknown', async () => {
    replies.push({ status: 500, body: { errors: ['Error from upstream'] } })
    await expect(startVatPayment(client(), { vrn: '123456782', amountPence: 100 })).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'outcome-unknown' })
    expect(sent).toHaveLength(1)
    replies.push({ status: 201, body: { clientJourneyId: JOURNEY_ID } })
    await expect(startVatPayment(client(), { vrn: '123456782', amountPence: 100 })).rejects.toMatchObject({ outcome: 'outcome-unknown' })
    replies.push(PAY.badRequest)
    await expect(startVatPayment(client(), { vrn: '123456782', amountPence: 100 })).rejects.toMatchObject({ outcome: 'failed' })
    expect(sent).toHaveLength(3)
  })

  it('a sandbox test scenario goes on the start; in production none may be sent', async () => {
    replies.push(PAY.started)
    await startVatPayment(client(), { vrn: '123456782', amountPence: 100 }, { testScenario: 'COMPLETED' })
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Test-Scenario': 'COMPLETED' })
    await expect(startVatPayment(client('production'), { vrn: '123456782', amountPence: 100 }, { testScenario: 'COMPLETED' })).rejects.toThrow('sandbox only')
    expect(sent).toHaveLength(1)
  })
})
