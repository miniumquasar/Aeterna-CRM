/**
 * The HMRC sandbox tool clients built on HmrcClient: Create Test User 1.0
 * (P8.18) and Agent Authorisation Test Support 1.0 (P8.18e). A fake HTTP
 * layer replays HMRC's answers (the fixtures below, in the shapes of
 * HMRC's response schemas for the two APIs, with made-up values), the fraud headers come from a fake header set and the
 * tokens from fakes. Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import { INVITATION_PATH, acceptInvitation, answerInvitation, rejectInvitation } from '../../../../src/main/integrations/hmrc/apis/agent-test-support'
import {
  DEFAULT_SERVICES,
  SERVICES_PATH,
  TEST_USER_PATHS,
  TEST_USER_SERVICES,
  TestUserAnswerError,
  createTestAgent,
  createTestIndividual,
  createTestOrganisation,
  createTestUser,
  listTestUserServices,
  readTestUser
} from '../../../../src/main/integrations/hmrc/apis/test-user'
import type { HmrcEnvironment } from '../../../../src/main/integrations/hmrc/config'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcClient, type HmrcClientOptions } from '../../../../src/main/integrations/hmrc/http/client'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcRequestInit, HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import { createTestDb } from '../../../helpers/db'

/** HMRC's Create Test User answers (Create Test User 1.0), every value made up. */
const TEST_USER = {
  agent: {
    status: 201,
    body: { userId: '945350439195', password: 'sandbox-pass-agent', userFullName: 'Ida Newton', emailAddress: 'ida.newton@example.com', agentServicesAccountNumber: 'NARN0396245' }
  },
  organisation: {
    status: 201,
    body: {
      userId: '085603622877',
      password: 'sandbox-pass-org',
      userFullName: 'Ronald Thompson',
      emailAddress: 'ronald.thompson@example.com',
      organisationDetails: { name: 'Company ABF Acme', address: { line1: '1 Abbey Road', line2: 'Aberdeen', postcode: 'TS1 1PA' } },
      vrn: '666119668',
      vatRegistrationDate: '2018-04-01'
    }
  },
  individual: {
    status: 201,
    body: {
      userId: '677063230773',
      password: 'sandbox-pass-ind',
      userFullName: 'Ida Newton',
      emailAddress: 'ida.newton@example.com',
      individualDetails: { firstName: 'Ida', lastName: 'Newton', dateOfBirth: '1960-06-01', address: { line1: '45 Springfield Rise', line2: 'Glasgow', postcode: 'TS1 1PA' } },
      saUtr: '1000057161',
      nino: 'PE938082C',
      mtdItId: 'XJIT00000328268'
    }
  },
  services: {
    status: 200,
    body: [
      { key: 'agent-services', name: 'Agent Services', allowedUserTypes: ['AGENT'] },
      { key: 'mtd-vat', name: 'MTD VAT', allowedUserTypes: ['INDIVIDUAL', 'ORGANISATION'] },
      { key: 'mtd-income-tax', name: 'MTD Income Tax', allowedUserTypes: ['INDIVIDUAL', 'ORGANISATION'] },
      { name: 'No key', allowedUserTypes: ['INDIVIDUAL'] },
      { key: 'lisa', allowedUserTypes: 'ORGANISATION' }
    ]
  },
  notSubscribed: { status: 403, body: { code: 'RESOURCE_FORBIDDEN', message: 'The application is not subscribed to this API' } },
  invalidCredentials: { status: 401, body: { code: 'INVALID_CREDENTIALS', message: 'Invalid Authentication information provided' } },
  badRequest: { status: 400, body: { code: 'INVALID_REQUEST', message: 'Service name not recognised' } }
} as const

interface Sent {
  url: string
  init: HmrcRequestInit
}
type Reply = { status: number; body?: unknown; headers?: Record<string, string> }

let db: Db
let clock: number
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
    userTokens: { accessToken: async () => `user-${++userTokenCalls}`, forget: () => undefined },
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
const bodyOf = (s: Sent): unknown => JSON.parse(s.init.body ?? 'null')

beforeEach(() => {
  db = createTestDb().db
  clock = Date.parse('2026-11-08T10:00:00.000Z')
  sent = []
  replies = []
  userTokenCalls = 0
  appTokenCalls = 0
})

describe('Create Test User', () => {
  it('has one endpoint per user type and a services endpoint', () => {
    expect(TEST_USER_PATHS).toEqual({ agent: '/create-test-user/agents', organisation: '/create-test-user/organisations', individual: '/create-test-user/individuals' })
    expect(SERVICES_PATH).toBe('/create-test-user/services')
    for (const type of ['agent', 'organisation', 'individual'] as const) {
      expect(DEFAULT_SERVICES[type].every((s) => (TEST_USER_SERVICES[type] as readonly string[]).includes(s))).toBe(true)
    }
  })

  it('creates an agent with agent-services: the application token, a JSON body, version 1.0 pinned', async () => {
    replies.push(TEST_USER.agent)
    const user = await createTestAgent(client(), { userId: 1 })
    const [s] = sent
    expect(s.url).toBe('https://test-api.service.hmrc.gov.uk/create-test-user/agents')
    expect(s.init.method).toBe('POST')
    expect(s.init.headers).toMatchObject({
      Authorization: 'Bearer app-1',
      Accept: 'application/vnd.hmrc.1.0+json',
      'Content-Type': 'application/json',
      'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT'
    })
    expect(bodyOf(s)).toEqual({ serviceNames: ['agent-services'] })
    expect(userTokenCalls).toBe(0)
    expect(user).toEqual({
      type: 'agent',
      services: ['agent-services'],
      userId: '945350439195',
      password: 'sandbox-pass-agent',
      userFullName: 'Ida Newton',
      emailAddress: 'ida.newton@example.com',
      name: null,
      identifiers: { arn: 'NARN0396245', vrn: null, vatRegistrationDate: null, nino: null, mtdItId: null, saUtr: null, ctUtr: null, crn: null, empRef: null }
    })
  })

  it('logs the path template and status only: never the body, the user ID or the password', async () => {
    replies.push(TEST_USER.agent)
    await createTestAgent(client(), { userId: 1 })
    expect(logRows()).toHaveLength(1)
    expect(logRows()[0]).toMatchObject({ api: 'create-test-user', api_version: '1.0', method: 'POST', path_template: '/create-test-user/agents', status: 201, connection_id: null, user_id: 1 })
    const log = JSON.stringify(logRows())
    for (const secret of ['945350439195', 'sandbox-pass-agent', 'NARN0396245', 'agent-services']) expect(log).not.toContain(secret)
  })

  it('creates an organisation with mtd-vat by default, with its VRN and name', async () => {
    replies.push(TEST_USER.organisation)
    const user = await createTestOrganisation(client())
    expect(sent[0].url).toBe('https://test-api.service.hmrc.gov.uk/create-test-user/organisations')
    expect(bodyOf(sent[0])).toEqual({ serviceNames: ['mtd-vat'] })
    expect(user).toMatchObject({ type: 'organisation', name: 'Company ABF Acme', identifiers: { vrn: '666119668', vatRegistrationDate: '2018-04-01', arn: null } })
  })

  it('creates an individual with the services asked for, each named once', async () => {
    replies.push(TEST_USER.individual)
    const user = await createTestIndividual(client(), ['mtd-income-tax', 'self-assessment', 'mtd-income-tax'])
    expect(bodyOf(sent[0])).toEqual({ serviceNames: ['mtd-income-tax', 'self-assessment'] })
    expect(user).toMatchObject({ type: 'individual', name: 'Ida Newton', services: ['mtd-income-tax', 'self-assessment'], identifiers: { nino: 'PE938082C', mtdItId: 'XJIT00000328268', saUtr: '1000057161' } })
  })

  it('a batch call goes as BATCH_PROCESS_DIRECT, with no user logged', async () => {
    replies.push(TEST_USER.organisation)
    await createTestUser(client(), 'organisation', ['mtd-vat'], { kind: 'batch', userId: 7 })
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Client-Connection-Method': 'BATCH_PROCESS_DIRECT' })
    expect(logRows()[0]).toMatchObject({ connection_method: 'BATCH_PROCESS_DIRECT', user_id: null })
  })

  it('refuses a service the user type cannot take, before anything is sent', async () => {
    // @ts-expect-error an agent is enrolled for agent-services only
    await expect(createTestUser(client(), 'agent', ['mtd-vat'])).rejects.toThrow('cannot be enrolled for mtd-vat')
    // @ts-expect-error a service the product never calls
    await expect(createTestOrganisation(client(), ['lisa'])).rejects.toThrow('cannot be enrolled for lisa')
    expect(sent).toHaveLength(0)
    expect(logRows()).toHaveLength(0)
  })

  it('lists the services HMRC offers, leaving out any it named without a key', async () => {
    replies.push(TEST_USER.services)
    const services = await listTestUserServices(client())
    expect(sent[0].url).toBe('https://test-api.service.hmrc.gov.uk/create-test-user/services')
    expect(sent[0].init).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer app-1', Accept: 'application/vnd.hmrc.1.0+json' } })
    expect(sent[0].init.body).toBeUndefined()
    expect(services).toEqual([
      { key: 'agent-services', name: 'Agent Services', allowedUserTypes: ['AGENT'] },
      { key: 'mtd-vat', name: 'MTD VAT', allowedUserTypes: ['INDIVIDUAL', 'ORGANISATION'] },
      { key: 'mtd-income-tax', name: 'MTD Income Tax', allowedUserTypes: ['INDIVIDUAL', 'ORGANISATION'] },
      { key: 'lisa', name: null, allowedUserTypes: [] }
    ])
  })

  it('a services answer that is not a list gives no services', async () => {
    replies.push({ status: 200, body: { services: [] } })
    expect(await listTestUserServices(client())).toEqual([])
  })

  it('is the sandbox only: in production nothing is sent', async () => {
    await expect(createTestAgent(client('production'))).rejects.toThrow('sandbox only')
    await expect(listTestUserServices(client('production'))).rejects.toThrow('sandbox only')
    expect(sent).toHaveLength(0)
    expect(logRows()).toHaveLength(0)
  })

  it('an application not subscribed to the API is a configuration problem', async () => {
    replies.push(TEST_USER.notSubscribed)
    await expect(createTestAgent(client())).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'configuration' })
  })

  it('a POST is never retried: a 401 drops the application token and fails once', async () => {
    let forgotten = 0
    replies.push(TEST_USER.invalidCredentials)
    const c = client('sandbox', { applicationTokens: { get: async () => ({ accessToken: `app-${++appTokenCalls}` }), forget: () => void forgotten++ } })
    await expect(createTestOrganisation(c)).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'failed' })
    expect(sent).toHaveLength(1)
    expect(forgotten).toBe(1)
  })

  it('a 5xx on a POST is outcome-unknown and not retried', async () => {
    replies.push({ status: 500, body: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' } })
    await expect(createTestIndividual(client())).rejects.toMatchObject({ outcome: 'outcome-unknown' })
    expect(sent).toHaveLength(1)
  })

  it("HMRC's 400 is passed on as a failure with its code", async () => {
    replies.push(TEST_USER.badRequest)
    await expect(createTestIndividual(client())).rejects.toMatchObject({ outcome: 'failed', hmrc: { code: 'INVALID_REQUEST' } })
  })

  it('an answer without a user ID and password is refused', async () => {
    replies.push({ status: 201, body: { userFullName: 'Ida Newton' } })
    await expect(createTestAgent(client())).rejects.toBeInstanceOf(TestUserAnswerError)
    expect(() => readTestUser('individual', [], null)).toThrow('named no user ID and password')
    expect(() => readTestUser('individual', [], { userId: '1', password: '' })).toThrow(TestUserAnswerError)
  })

  it('an individual named by first name only, and an organisation with no details, still read', () => {
    expect(readTestUser('individual', ['mtd-income-tax'], { userId: '1', password: 'p', individualDetails: { firstName: 'Ida' } }).name).toBe('Ida')
    expect(readTestUser('organisation', ['mtd-vat'], { userId: '1', password: 'p', organisationDetails: [] })).toMatchObject({ name: null, userFullName: null, emailAddress: null })
  })
})

/** HMRC's Agent Authorisation Test Support answers (1.0): 204 with no body, and its 404, 409 and 403 with none either. */
const SUPPORT = {
  done: { status: 204 },
  notFound: { status: 404 },
  notFoundCoded: { status: 404, body: { code: 'NOT_FOUND', message: 'Invitation not found' } },
  conflict: { status: 409 },
  refused: { status: 403 },
  notSubscribed: { status: 403, body: { code: 'RESOURCE_FORBIDDEN', message: 'The application is not subscribed to this API' } },
  badAccept: { status: 406, body: { code: 'ACCEPT_HEADER_INVALID', message: 'The accept header is missing or invalid' } }
} as const

const ID = 'CS5AK7O8FPC43'

describe('Agent Authorisation Test Support', () => {
  it('accepts with an open PUT: no token, an empty body, version 1.0 pinned', async () => {
    replies.push(SUPPORT.done)
    const a = await acceptInvitation(client(), ID, { userId: 1 })
    expect(a).toEqual({ action: 'accept', invitationId: ID, result: 'done', detail: 'HMRC accepted the authorisation request in the sandbox.' })
    const [s] = sent
    expect(s.url).toBe(`https://test-api.service.hmrc.gov.uk/agent-authorisation-test-support/invitations/${ID}`)
    expect(s.init.method).toBe('PUT')
    expect(s.init.body).toBe('')
    expect(s.init.headers).toMatchObject({ Accept: 'application/vnd.hmrc.1.0+json', 'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT' })
    expect(s.init.headers).not.toHaveProperty('Authorization')
    expect(s.init.headers).not.toHaveProperty('Content-Type')
    expect(userTokenCalls + appTokenCalls).toBe(0)
  })

  it('rejects with an open DELETE and no body', async () => {
    replies.push(SUPPORT.done)
    const a = await rejectInvitation(client(), ID)
    expect(a).toMatchObject({ action: 'reject', result: 'done', detail: 'HMRC rejected the authorisation request in the sandbox.' })
    expect(sent[0].init.method).toBe('DELETE')
    expect(sent[0].init.body).toBeUndefined()
    expect(sent[0].init.headers).not.toHaveProperty('Authorization')
  })

  it("logs the path template, never the request's id", async () => {
    replies.push(SUPPORT.done, SUPPORT.done)
    await acceptInvitation(client(), ID, { userId: 1 })
    await rejectInvitation(client(), ID, { userId: 1 })
    expect(logRows().map((r) => [r.api, r.api_version, r.method, r.path_template, r.status, r.connection_id])).toEqual([
      ['agent-authorisation-test-support', '1.0', 'PUT', INVITATION_PATH, 204, null],
      ['agent-authorisation-test-support', '1.0', 'DELETE', INVITATION_PATH, 204, null]
    ])
    expect(JSON.stringify(logRows())).not.toContain(ID)
  })

  it("tells HMRC's 404, 409 and 403 apart, each with a sentence for the person", async () => {
    replies.push(SUPPORT.notFound, SUPPORT.notFoundCoded, SUPPORT.conflict, SUPPORT.refused, SUPPORT.conflict, SUPPORT.refused)
    expect(await acceptInvitation(client(), ID)).toMatchObject({ result: 'not-found', detail: 'HMRC has no authorisation request with that id.' })
    expect(await acceptInvitation(client(), ID)).toMatchObject({ result: 'not-found' })
    expect((await acceptInvitation(client(), ID)).result).toBe('conflict')
    expect((await acceptInvitation(client(), ID)).result).toBe('refused')
    expect(await rejectInvitation(client(), ID)).toMatchObject({ result: 'conflict', detail: expect.stringContaining('already accepted') })
    expect(await rejectInvitation(client(), ID)).toMatchObject({ result: 'refused', detail: 'HMRC would not reject the authorisation request in its current state.' })
    expect(sent).toHaveLength(6)
  })

  it('an application not subscribed to the API is thrown as a configuration problem, not read as the request refused', async () => {
    replies.push(SUPPORT.notSubscribed)
    await expect(acceptInvitation(client(), ID)).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'configuration' })
  })

  it('any other failure is thrown as the pipeline reports it, and a write is never retried', async () => {
    replies.push(SUPPORT.badAccept)
    await expect(acceptInvitation(client(), ID)).rejects.toMatchObject({ outcome: 'failed', hmrc: { code: 'ACCEPT_HEADER_INVALID' } })
    replies.push({ status: 500 })
    await expect(rejectInvitation(client(), ID)).rejects.toMatchObject({ outcome: 'outcome-unknown' })
    expect(sent).toHaveLength(2)
  })

  it('a batch call goes as BATCH_PROCESS_DIRECT', async () => {
    replies.push(SUPPORT.done)
    await answerInvitation(client(), 'accept', ID, { kind: 'batch' })
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Client-Connection-Method': 'BATCH_PROCESS_DIRECT' })
  })

  it('trims the id, and refuses one that is not letters and digits before anything is sent', async () => {
    replies.push(SUPPORT.done)
    expect((await acceptInvitation(client(), `  ${ID} `)).invitationId).toBe(ID)
    for (const bad of ['', '   ', 'CS5/../x', 'a b', 'x'.repeat(65)]) await expect(acceptInvitation(client(), bad)).rejects.toThrow('letters and digits only')
    expect(sent).toHaveLength(1)
  })

  it('is the sandbox only: in production nothing is sent', async () => {
    await expect(acceptInvitation(client('production'), ID)).rejects.toThrow('sandbox only')
    await expect(rejectInvitation(client('production'), ID)).rejects.toThrow('sandbox only')
    expect(sent).toHaveLength(0)
    expect(logRows()).toHaveLength(0)
  })
})
