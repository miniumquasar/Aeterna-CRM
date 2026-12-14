/**
 * The Agent Authorisation 2.0 client (P8.24) on HmrcClient. A fake HTTP
 * layer replays HMRC's answers: the fixtures below follow the examples in
 * HMRC's OpenAPI file for agent-authorisation-api 2.0 (codes and shapes as
 * HMRC gives them, every identifier made up). The fraud headers come from a
 * fake header set and the tokens from fakes. Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import {
  AGENT_AUTHORISATION_ERRORS,
  AgentAuthorisationAnswerError,
  AgentAuthorisationError,
  DEAUTHORISE_PATH,
  INVITATIONS_PATH,
  INVITATION_PATH,
  RELATIONSHIPS_PATH,
  cancelInvitation,
  checkRelationship,
  createInvitation,
  deauthoriseClient,
  getInvitation,
  invitationIdFrom,
  listInvitations,
  normalisePostcode,
  readInvitation,
  type AgentAccount,
  type AgentClient
} from '../../../../src/main/integrations/hmrc/apis/agent-authorisation'
import type { HmrcEnvironment } from '../../../../src/main/integrations/hmrc/config'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcCallError, HmrcClient, type HmrcClientOptions } from '../../../../src/main/integrations/hmrc/http/client'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcRequestInit, HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import { createTestDb } from '../../../helpers/db'

const ARN = 'AARN9999999'
const ID = 'CS5AK7O8FPC43'
const VRN = '101747696'
const VAT_DATE = '2007-05-18'
const NINO = 'PE938082C'
const POSTCODE = 'TS1 1PA'
const LINK = 'https://www.tax.service.gov.uk/agent-client-relationships/appoint-someone-to-deal-with-HMRC-for-you/12345678/agent-1/income-tax'

const VAT_CLIENT: AgentClient = { service: 'MTD-VAT', vrn: VRN, vatRegistrationDate: VAT_DATE }
const IT_CLIENT: AgentClient = { service: 'MTD-IT', nino: NINO, postcode: POSTCODE, agentType: 'main' }

const err = (status: number, code: string, message = 'HMRC says no', headers?: Record<string, string>): Reply => ({ status, body: { code, message }, headers })

/** HMRC's answers, after its OpenAPI file's examples. */
const FIX = {
  created: { status: 204, headers: { Location: `/agents/${ARN}/invitations/${ID}` } },
  noContent: { status: 204 },
  pending: {
    status: 200,
    body: { _links: { self: { href: `/agents/${ARN}/invitations/${ID}` } }, created: '2019-01-21T14:27:44.620', expiresOn: '2019-02-11T00:00:00.00', arn: ARN, service: ['MTD-IT'], status: 'Pending', clientActionUrl: LINK, agentType: 'main' }
  },
  list: {
    status: 200,
    body: [
      { _links: { self: { href: `/agents/${ARN}/invitations/${ID}` } }, created: '2019-01-21T14:27:44.620', arn: ARN, service: ['MTD-IT'], status: 'Pending', expiresOn: '2019-02-11T00:00:00:000', clientActionUrl: LINK, agentType: 'main' },
      { _links: { self: { href: `/agents/${ARN}/invitations/B9SCS2T4NZBAX` } }, created: '2019-01-21T14:27:44.620', arn: ARN, service: ['MTD-IT'], status: 'Accepted', updated: '2019-01-21T14:27:44.620', agentType: 'supporting' },
      { _links: { self: { href: `/agents/${ARN}/invitations/AB1234567890` } }, arn: ARN, service: ['MTD-VAT'], status: 'Deauthorised' },
      { _links: { self: { href: '/somewhere/else' } }, service: ['MTD-VAT'], status: 'Pending' },
      { _links: { self: { href: `/agents/${ARN}/invitations/ZZ999` } }, service: ['MTD-CGT'], status: 'Pending' },
      { _links: { self: { href: `/agents/${ARN}/invitations/YY999` } }, service: ['MTD-VAT'], status: 'Lost' }
    ]
  },
  clientRegNotFound: err(403, 'CLIENT_REGISTRATION_NOT_FOUND', "The details provided for this client do not match HMRC's records."),
  postcodeNoMatch: err(403, 'POSTCODE_DOES_NOT_MATCH', "The postcode provided does not match HMRC's record for the client."),
  vatRegDateNoMatch: err(403, 'VAT_REG_DATE_DOES_NOT_MATCH', "The VAT registration date provided does not match HMRC's record for the client."),
  clientIdFormatInvalid: err(400, 'CLIENT_ID_FORMAT_INVALID', 'Client identifier must be in the correct format.'),
  duplicate: err(403, 'DUPLICATE_AUTHORISATION_REQUEST', 'An authorisation request for this service has already been created.', { Location: `/agents/${ARN}/invitations/${ID}` }),
  alreadyAuthorised: err(403, 'ALREADY_AUTHORISED', 'The client has already authorised the agent for this service.'),
  notAnAgent: err(403, 'NOT_AN_AGENT', 'This user does not have a Government Gateway agent account.'),
  invitationNotFound: err(404, 'INVITATION_NOT_FOUND', 'The authorisation request cannot be found.'),
  invalidStatus: err(403, 'INVALID_INVITATION_STATUS', 'This authorisation request cannot be cancelled.'),
  relationshipNotFound: err(404, 'RELATIONSHIP_NOT_FOUND', 'Relationship is inactive. Agent is not authorised to act for this client.'),
  noRelationship: err(403, 'NO_RELATIONSHIP', 'The specified relationship does not exist.'),
  notAuthorised: err(403, 'CLIENT_OR_AGENT_NOT_AUTHORISED', 'The client or agent is not authorised.'),
  invalidCredentials: err(401, 'INVALID_CREDENTIALS', 'Invalid Authentication information provided')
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
let account: AgentAccount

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
  headers: { 'Gov-Client-Connection-Method': i.method, 'Gov-Vendor-Version': 'aeterna-crm=1.0.0' },
  omissions: [],
  blocked: false,
  blockedBy: []
})

function client(environment: HmrcEnvironment = 'sandbox', over: Partial<HmrcClientOptions> = {}): HmrcClient {
  return new HmrcClient({
    db,
    environment,
    userTokens: { accessToken: async () => `user-${++userTokenCalls}`, forget: () => undefined },
    applicationTokens: { get: async () => ({ accessToken: 'app' }), forget: () => undefined },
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
  clock = Date.parse('2026-11-09T10:00:00.000Z')
  sent = []
  replies = []
  userTokenCalls = 0
  account = { connectionId: saveConnection(db, { environment: 'sandbox', arn: ARN, scopes: ['read:sent-invitations'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id, arn: ARN }
})

describe('creating a request', () => {
  it("posts a VAT request with the connection's token, version 2.0 pinned and the fraud headers, and reads its id from Location", async () => {
    replies.push(FIX.created)
    expect(await createInvitation(client(), account, { ...VAT_CLIENT, vrn: 'GB 101 7476 96' }, { userId: 1 })).toEqual({ invitationId: ID })
    const [s] = sent
    expect(s.url).toBe(`https://test-api.service.hmrc.gov.uk/agents/${ARN}/invitations`)
    expect(s.init.method).toBe('POST')
    expect(s.init.headers).toMatchObject({
      Accept: 'application/vnd.hmrc.2.0+json',
      Authorization: 'Bearer user-1',
      'Content-Type': 'application/json',
      'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT',
      'Gov-Vendor-Version': 'aeterna-crm=1.0.0'
    })
    expect(s.init.headers).not.toMatchObject({ Accept: 'application/vnd.hmrc.1.0+json' })
    expect(bodyOf(s)).toEqual({ service: ['MTD-VAT'], clientType: 'business', clientIdType: 'vrn', clientId: VRN, knownFact: VAT_DATE })
  })

  it('posts an Income Tax request with the NINO and postcode in HMRC’s form and the agent type', async () => {
    replies.push(FIX.created)
    await createInvitation(client(), account, { service: 'MTD-IT', nino: 'pe 93 80 82 c', postcode: 'ts11pa', agentType: 'supporting' })
    expect(bodyOf(sent[0])).toEqual({ service: ['MTD-IT'], clientType: 'personal', clientIdType: 'ni', clientId: NINO, knownFact: POSTCODE, agentType: 'supporting' })
  })

  it('logs the path template only: never the ARN, the VRN, the NINO, the postcode or the date', async () => {
    replies.push(FIX.created, FIX.created)
    await createInvitation(client(), account, VAT_CLIENT, { userId: 1 })
    await createInvitation(client(), account, IT_CLIENT, { userId: 1 })
    expect(logRows().map((r) => [r.api, r.api_version, r.method, r.path_template, r.status, r.connection_id])).toEqual([
      ['agent-authorisation', '2.0', 'POST', INVITATIONS_PATH, 204, account.connectionId],
      ['agent-authorisation', '2.0', 'POST', INVITATIONS_PATH, 204, account.connectionId]
    ])
    const log = JSON.stringify(logRows())
    for (const secret of [ARN, VRN, VAT_DATE, NINO, POSTCODE, ID]) expect(log).not.toContain(secret)
  })

  it('a 204 that names no request is outcome-unknown, not a request made', async () => {
    replies.push(FIX.noContent)
    await expect(createInvitation(client(), account, VAT_CLIENT)).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'outcome-unknown' })
  })

  it.each([
    ['a wrong VRN', FIX.clientRegNotFound, VAT_CLIENT, 'CLIENT_REGISTRATION_NOT_FOUND', 'client-id', 403],
    ['a wrong VAT registration date', FIX.vatRegDateNoMatch, VAT_CLIENT, 'VAT_REG_DATE_DOES_NOT_MATCH', 'known-fact', 403],
    ['a NINO HMRC will not read', FIX.clientIdFormatInvalid, IT_CLIENT, 'CLIENT_ID_FORMAT_INVALID', 'client-id', 400],
    ['a wrong postcode', FIX.postcodeNoMatch, IT_CLIENT, 'POSTCODE_DOES_NOT_MATCH', 'known-fact', 403],
    ['already authorised', FIX.alreadyAuthorised, VAT_CLIENT, 'ALREADY_AUTHORISED', 'state', 403],
    ['not an agent', FIX.notAnAgent, VAT_CLIENT, 'NOT_AN_AGENT', 'agent', 403]
  ] as const)('%s comes back as a typed refusal with a plain sentence', async (_what, reply, c, code, concerns, status) => {
    replies.push(reply)
    const e = await createInvitation(client(), account, c).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(AgentAuthorisationError)
    expect(e).toMatchObject({ code, concerns, status, invitationId: null })
    expect((e as Error).message).not.toContain('HMRC says no')
    expect((e as Error).cause).toBeInstanceOf(HmrcCallError)
    expect(sent).toHaveLength(1)
  })

  it('a request already waiting carries the waiting request’s id from Location', async () => {
    replies.push(FIX.duplicate)
    await expect(createInvitation(client(), account, VAT_CLIENT)).rejects.toMatchObject({ name: 'AgentAuthorisationError', code: 'DUPLICATE_AUTHORISATION_REQUEST', concerns: 'state', invitationId: ID })
  })

  it('a 5xx on the POST is outcome-unknown and not retried', async () => {
    replies.push({ status: 500 })
    await expect(createInvitation(client(), account, VAT_CLIENT)).rejects.toMatchObject({ outcome: 'outcome-unknown' })
    expect(sent).toHaveLength(1)
  })

  it('refuses facts in the wrong form before anything is sent', async () => {
    const bad: AgentClient[] = [
      { ...VAT_CLIENT, vrn: '12345' },
      { ...VAT_CLIENT, vatRegistrationDate: '2007-02-30' },
      { ...VAT_CLIENT, vatRegistrationDate: '18/05/2007' },
      { ...IT_CLIENT, nino: 'QQ123456Z' },
      { ...IT_CLIENT, postcode: 'NOT A CODE' },
      { ...IT_CLIENT, agentType: 'other' as 'main' }
    ]
    for (const c of bad) await expect(createInvitation(client(), account, c)).rejects.toThrow()
    await expect(createInvitation(client(), { ...account, arn: 'ARN12' }, VAT_CLIENT)).rejects.toThrow('agent services account reference')
    expect(sent).toHaveLength(0)
  })
})

describe('listing and reading requests', () => {
  it('lists the last 30 days, leaving out entries with no id, an unknown service or an unknown status', async () => {
    replies.push(FIX.list)
    const list = await listInvitations(client(), account)
    expect(sent[0].url).toBe(`https://test-api.service.hmrc.gov.uk/agents/${ARN}/invitations`)
    expect(sent[0].init.method).toBe('GET')
    expect(sent[0].init.body).toBeUndefined()
    expect(list).toEqual([
      { invitationId: ID, service: 'MTD-IT', status: 'pending', agentType: 'main', clientActionUrl: LINK, created: '2019-01-21T14:27:44.620', updated: null, expiresOn: '2019-02-11' },
      { invitationId: 'B9SCS2T4NZBAX', service: 'MTD-IT', status: 'accepted', agentType: 'supporting', clientActionUrl: null, created: '2019-01-21T14:27:44.620', updated: '2019-01-21T14:27:44.620', expiresOn: null },
      { invitationId: 'AB1234567890', service: 'MTD-VAT', status: 'deauthorised', agentType: 'main', clientActionUrl: null, created: null, updated: null, expiresOn: null }
    ])
  })

  it('a 204 means no requests in the last 30 days', async () => {
    replies.push(FIX.noContent)
    expect(await listInvitations(client(), account)).toEqual([])
  })

  it('a list answer that is not a list is refused', async () => {
    replies.push({ status: 200, body: { invitations: [] } })
    await expect(listInvitations(client(), account)).rejects.toBeInstanceOf(AgentAuthorisationAnswerError)
  })

  it('gets one request by id, with the id in the path and only the template logged', async () => {
    replies.push(FIX.pending)
    expect(await getInvitation(client(), account, ` ${ID} `)).toMatchObject({ invitationId: ID, status: 'pending', clientActionUrl: LINK, expiresOn: '2019-02-11' })
    expect(sent[0].url).toBe(`https://test-api.service.hmrc.gov.uk/agents/${ARN}/invitations/${ID}`)
    expect(logRows()[0].path_template).toBe(INVITATION_PATH)
  })

  it('a request HMRC no longer holds is INVITATION_NOT_FOUND, whether HMRC names it or answers a plain NOT_FOUND', async () => {
    replies.push(FIX.invitationNotFound, err(404, 'NOT_FOUND'))
    await expect(getInvitation(client(), account, ID)).rejects.toMatchObject({ name: 'AgentAuthorisationError', code: 'INVITATION_NOT_FOUND', status: 404 })
    await expect(getInvitation(client(), account, ID)).rejects.toMatchObject({ name: 'AgentAuthorisationError', code: 'INVITATION_NOT_FOUND' })
  })

  it('a read is retried after a 401 with a fresh token', async () => {
    replies.push(FIX.invalidCredentials, FIX.pending)
    expect((await getInvitation(client(), account, ID)).invitationId).toBe(ID)
    expect(sent.map((s) => s.init.headers.Authorization)).toEqual(['Bearer user-1', 'Bearer user-2'])
  })

  it('refuses an id that is not letters and digits before anything is sent', async () => {
    for (const bad of ['', 'CS5/../x', 'a b']) await expect(getInvitation(client(), account, bad)).rejects.toThrow('letters and digits only')
    expect(sent).toHaveLength(0)
  })
})

describe('cancelling a request', () => {
  it('cancels with a DELETE and no body', async () => {
    replies.push(FIX.noContent)
    await expect(cancelInvitation(client(), account, ID)).resolves.toBeUndefined()
    expect(sent[0].init.method).toBe('DELETE')
    expect(sent[0].init.body).toBeUndefined()
    expect(sent[0].url).toBe(`https://test-api.service.hmrc.gov.uk/agents/${ARN}/invitations/${ID}`)
  })

  it('a request already answered or expired is INVALID_INVITATION_STATUS, sent once', async () => {
    replies.push(FIX.invalidStatus)
    await expect(cancelInvitation(client(), account, ID)).rejects.toMatchObject({ code: 'INVALID_INVITATION_STATUS', concerns: 'state' })
    expect(sent).toHaveLength(1)
  })
})

describe('checking a relationship', () => {
  it('a 204 with no body is authorised; VAT sends no agent type and no client type', async () => {
    replies.push(FIX.noContent)
    expect(await checkRelationship(client(), account, VAT_CLIENT)).toBe(true)
    expect(sent[0].url).toBe(`https://test-api.service.hmrc.gov.uk/agents/${ARN}/relationships`)
    expect(sent[0].init.method).toBe('POST')
    expect(bodyOf(sent[0])).toEqual({ service: ['MTD-VAT'], clientIdType: 'vrn', clientId: VRN, knownFact: VAT_DATE })
    expect(logRows()[0].path_template).toBe(RELATIONSHIPS_PATH)
  })

  it('names the agent type for Income Tax: main, then supporting', async () => {
    replies.push(FIX.relationshipNotFound, FIX.noContent)
    expect(await checkRelationship(client(), account, { ...IT_CLIENT, agentType: 'main' })).toBe(false)
    expect(await checkRelationship(client(), account, { ...IT_CLIENT, agentType: 'supporting' })).toBe(true)
    expect(sent.map((s) => (bodyOf(s) as { agentType: string }).agentType)).toEqual(['main', 'supporting'])
    expect(bodyOf(sent[0])).toEqual({ service: ['MTD-IT'], clientIdType: 'ni', clientId: NINO, knownFact: POSTCODE, agentType: 'main' })
  })

  it('a wrong known fact is a typed refusal, not "not authorised"', async () => {
    replies.push(FIX.vatRegDateNoMatch)
    await expect(checkRelationship(client(), account, VAT_CLIENT)).rejects.toMatchObject({ code: 'VAT_REG_DATE_DOES_NOT_MATCH', concerns: 'known-fact' })
  })

  it("HMRC's 403 CLIENT_OR_AGENT_NOT_AUTHORISED is the pipeline's not-authorised, for P8.25 to try the other connections", async () => {
    replies.push(FIX.notAuthorised)
    await expect(checkRelationship(client(), account, VAT_CLIENT)).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'not-authorised' })
  })
})

describe('de-authorising', () => {
  it('ends the relationship with a PUT naming the client and no known fact', async () => {
    replies.push(FIX.noContent)
    expect(await deauthoriseClient(client(), account, { service: 'MTD-IT', nino: NINO, agentType: 'supporting' })).toBe('deauthorised')
    expect(sent[0].url).toBe(`https://test-api.service.hmrc.gov.uk/agents/${ARN}/deauthorise-client`)
    expect(sent[0].init.method).toBe('PUT')
    expect(bodyOf(sent[0])).toEqual({ service: ['MTD-IT'], clientType: 'personal', clientIdType: 'ni', clientId: NINO, agentType: 'supporting' })
    expect(logRows()[0].path_template).toBe(DEAUTHORISE_PATH)
  })

  it('a VAT client is named by its VRN; HMRC’s NO_RELATIONSHIP is no relationship to end', async () => {
    replies.push(FIX.noRelationship)
    expect(await deauthoriseClient(client(), account, { service: 'MTD-VAT', vrn: VRN, clientType: 'personal' })).toBe('no-relationship')
    expect(bodyOf(sent[0])).toEqual({ service: ['MTD-VAT'], clientType: 'personal', clientIdType: 'vrn', clientId: VRN })
  })
})

describe('the pipeline', () => {
  it('a batch call goes as BATCH_PROCESS_DIRECT with the fraud headers', async () => {
    replies.push(FIX.noContent)
    await checkRelationship(client(), account, VAT_CLIENT, { kind: 'batch' })
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Client-Connection-Method': 'BATCH_PROCESS_DIRECT', Accept: 'application/vnd.hmrc.2.0+json' })
  })

  it('is in production too, at the production base', async () => {
    replies.push(FIX.noContent)
    await listInvitations(client('production'), account)
    expect(sent[0].url).toBe(`https://api.service.hmrc.gov.uk/agents/${ARN}/invitations`)
  })

  it('every named refusal is one of HMRC’s documented codes, each with what it concerns', () => {
    expect(Object.keys(AGENT_AUTHORISATION_ERRORS)).toEqual(
      expect.arrayContaining(['CLIENT_REGISTRATION_NOT_FOUND', 'POSTCODE_DOES_NOT_MATCH', 'VAT_REG_DATE_DOES_NOT_MATCH', 'CLIENT_ID_FORMAT_INVALID', 'DUPLICATE_AUTHORISATION_REQUEST', 'ALREADY_AUTHORISED'])
    )
  })
})

describe('reading HMRC’s answers', () => {
  it('reads the id from a Location or self link, and nothing else', () => {
    expect(invitationIdFrom(`/agents/${ARN}/invitations/${ID}`)).toBe(ID)
    expect(invitationIdFrom(`https://api.service.hmrc.gov.uk/agents/${ARN}/invitations/${ID}/`)).toBe(ID)
    for (const bad of [null, undefined, '', `/agents/${ARN}/relationships`, `/agents/${ARN}/invitations/a-b`]) expect(invitationIdFrom(bad)).toBeNull()
  })

  it('keeps the client’s link only when it is https, and reads a service given as a string', () => {
    const inv = readInvitation({ ...FIX.pending.body, clientActionUrl: 'http://example.com/x', service: 'MTD-VAT' })
    expect(inv).toMatchObject({ service: 'MTD-VAT', clientActionUrl: null })
    expect(readInvitation('nothing')).toBeNull()
  })

  it('puts a postcode in HMRC’s form', () => {
    expect(normalisePostcode('sw1a1aa')).toBe('SW1A 1AA')
    expect(normalisePostcode(' bfpo 123 ')).toBe('BFPO123')
  })
})
