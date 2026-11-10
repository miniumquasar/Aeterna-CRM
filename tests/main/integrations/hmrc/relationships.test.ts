/**
 * Agent authorisation per connection, with the CRM's own history (P8.25).
 * A fake HTTP layer replays HMRC's Agent Authorisation 2.0 answers (codes
 * and shapes after HMRC's OpenAPI file, every identifier made up) through
 * the real HmrcClient. Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import type { HmrcEnvironment } from '../../../../src/main/integrations/hmrc/config'
import { AgentAuthorisationError, INVITATION_PATH, RELATIONSHIPS_PATH, type AgentClient } from '../../../../src/main/integrations/hmrc/apis/agent-authorisation'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcClient } from '../../../../src/main/integrations/hmrc/http/client'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcRequestInit, HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import {
  cancelAuthorisationRequest,
  checkAuthorisation,
  deauthorise,
  identifierFingerprint,
  knownFactsIssueKey,
  listClientInvitations,
  listClientRelationships,
  refreshInvitation,
  refreshInvitations,
  requestAuthorisation,
  type RelationshipDeps
} from '../../../../src/main/integrations/hmrc/relationships'
import { createFieldCrypto } from '../../../../src/main/security/field-crypto'
import { TEST_DB_KEY, addClient, createTestDb } from '../../../helpers/db'

const ARN_A = 'AARN9999999'
const ARN_B = 'BARN1234567'
const ID = 'CS5AK7O8FPC43'
const OTHER_ID = 'B9SCS2T4NZBAX'
const VRN = '101747696'
const VAT_DATE = '2007-05-18'
const NINO = 'PE938082C'
const POSTCODE = 'TS1 1PA'
const LINK = 'https://www.tax.service.gov.uk/agent-client-relationships/appoint-someone-to-deal-with-HMRC-for-you/12345678/agent-1/vat'

const VAT: AgentClient = { service: 'MTD-VAT', vrn: VRN, vatRegistrationDate: VAT_DATE }
const IT: AgentClient = { service: 'MTD-IT', nino: NINO, postcode: POSTCODE, agentType: 'main' }

type Reply = { status: number; body?: unknown; headers?: Record<string, string> }
interface Sent {
  url: string
  init: HmrcRequestInit
}

const err = (status: number, code: string, headers?: Record<string, string>): Reply => ({ status, body: { code, message: 'HMRC says no' }, headers })
const invitation = (id: string, status: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  _links: { self: { href: `/agents/${ARN_A}/invitations/${id}` } },
  created: '2026-11-09T10:00:00.000',
  arn: ARN_A,
  service: ['MTD-VAT'],
  status,
  agentType: 'main',
  ...extra
})

const FIX = {
  created: { status: 204, headers: { Location: `/agents/${ARN_A}/invitations/${ID}` } },
  noContent: { status: 204 },
  pending: { status: 200, body: invitation(ID, 'Pending', { clientActionUrl: LINK, expiresOn: '2026-11-30T00:00:00.00' }) },
  accepted: { status: 200, body: invitation(ID, 'Accepted', { updated: '2026-11-10T09:00:00.000' }) },
  duplicate: err(403, 'DUPLICATE_AUTHORISATION_REQUEST', { Location: `/agents/${ARN_A}/invitations/${ID}` }),
  duplicateNoLocation: err(403, 'DUPLICATE_AUTHORISATION_REQUEST'),
  invalidStatus: err(403, 'INVALID_INVITATION_STATUS'),
  invitationNotFound: err(404, 'INVITATION_NOT_FOUND'),
  relationshipNotFound: err(404, 'RELATIONSHIP_NOT_FOUND'),
  notAuthorised: err(403, 'CLIENT_OR_AGENT_NOT_AUTHORISED'),
  forbidden: err(403, 'FORBIDDEN'),
  vatRegDateNoMatch: err(403, 'VAT_REG_DATE_DOES_NOT_MATCH'),
  postcodeNoMatch: err(403, 'POSTCODE_DOES_NOT_MATCH'),
  clientRegNotFound: err(403, 'CLIENT_REGISTRATION_NOT_FOUND'),
  noRelationship: err(403, 'NO_RELATIONSHIP'),
  serverError: err(500, 'SERVER_ERROR')
} as const

let db: Db
let clock: number
let sent: Sent[]
let replies: Reply[]
let connA: number
let connB: number
let clientId: number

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

function deps(environment: HmrcEnvironment = 'sandbox'): RelationshipDeps {
  const hmrc = new HmrcClient({
    db,
    environment,
    userTokens: { accessToken: async (id) => `user-${id}`, forget: () => undefined },
    applicationTokens: { get: async () => ({ accessToken: 'app' }), forget: () => undefined },
    limiter: { acquire: async () => undefined, pauseFor: () => undefined },
    headerSet,
    request,
    now,
    sleep: async (ms) => void (clock += ms),
    random: () => 0,
    deprecationNotice: () => undefined
  })
  return { db, hmrc, environment, now }
}

const connect = (arn: string, environment: HmrcEnvironment = 'sandbox'): number => saveConnection(db, { environment, arn, scopes: ['read:sent-invitations'], refreshToken: `rt-${arn}`, grantedAt: now(), connectedBy: 1 }).id
const bodyOf = (s: Sent): Record<string, unknown> => JSON.parse(s.init.body ?? 'null') as Record<string, unknown>
const rawRelationships = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM hmrc_relationships ORDER BY connection_id').all() as Array<Record<string, unknown>>
const rawInvitations = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM hmrc_invitations ORDER BY id').all() as Array<Record<string, unknown>>

beforeEach(() => {
  db = createTestDb().db
  clock = Date.parse('2026-11-09T10:00:00.000Z')
  sent = []
  replies = []
  connA = connect(ARN_A)
  clientId = addClient(db)
})

describe('requesting authorisation', () => {
  it('sends the request under the chosen connection and stores it with the client’s link and HMRC’s expiry', async () => {
    replies.push(FIX.created, FIX.pending)
    const r = await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT }, { userId: 1 })
    expect(r.recovered).toBe(false)
    expect(r.invitation).toMatchObject({ invitationId: ID, clientId, service: 'MTD-VAT', agentType: 'main', connectionId: connA, status: 'pending', clientLink: LINK, expiresOn: '2026-11-30' })
    expect(sent.map((s) => s.init.method)).toEqual(['POST', 'GET'])
    expect(sent[0].init.headers).toMatchObject({ Authorization: `Bearer user-${connA}` })
    expect(listClientInvitations(db, 'sandbox', clientId)).toHaveLength(1)
  })

  it('keeps the request with an expiry 21 days on when HMRC’s copy cannot be read', async () => {
    replies.push(FIX.created, FIX.serverError, FIX.serverError, FIX.serverError)
    const r = await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: { ...IT, agentType: 'supporting' } })
    expect(r.invitation).toMatchObject({ invitationId: ID, service: 'MTD-IT', agentType: 'supporting', status: 'pending', clientLink: null, expiresOn: '2026-11-30' })
  })

  it('recovers the request already waiting when HMRC names it', async () => {
    replies.push(FIX.duplicate, FIX.pending)
    const r = await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT })
    expect(r.recovered).toBe(true)
    expect(r.invitation).toMatchObject({ invitationId: ID, status: 'pending', clientLink: LINK })
    expect(sent[1].url).toContain(`/invitations/${ID}`)
  })

  it('recovers the stored pending request when HMRC names none, and refuses when there is none', async () => {
    replies.push(FIX.duplicateNoLocation)
    await expect(requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT })).rejects.toMatchObject({ code: 'DUPLICATE_AUTHORISATION_REQUEST' })
    replies.push(FIX.created, FIX.pending, FIX.duplicateNoLocation)
    const first = await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT })
    const again = await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT })
    expect(again).toEqual({ invitation: first.invitation, recovered: true })
    expect(rawInvitations()).toHaveLength(1)
  })

  it('throws HMRC’s other refusals and stores nothing', async () => {
    replies.push(FIX.vatRegDateNoMatch)
    const e = await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(AgentAuthorisationError)
    expect(e).toMatchObject({ code: 'VAT_REG_DATE_DOES_NOT_MATCH', concerns: 'known-fact' })
    expect(rawInvitations()).toEqual([])
  })

  it('refuses a disconnected connection, one of another environment, and an unknown client, before calling HMRC', async () => {
    db.prepare("UPDATE hmrc_connections SET status = 'disconnected' WHERE id = ?").run(connA)
    await expect(requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT })).rejects.toThrow(/disconnected/)
    const prod = saveConnection(db, { environment: 'production', arn: ARN_B, scopes: ['read:sent-invitations'], refreshToken: 'rt', grantedAt: now(), connectedBy: 1 }).id
    await expect(requestAuthorisation(deps(), { connectionId: prod, clientId, facts: VAT })).rejects.toThrow(/environment/)
    await expect(requestAuthorisation(deps(), { connectionId: connA, clientId: 9999, facts: VAT })).rejects.toThrow(/client/)
    expect(sent).toEqual([])
  })
})

describe('a refusal on the client’s known facts', () => {
  let prod: number
  const issues = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM data_issues ORDER BY id').all() as Array<Record<string, unknown>>
  const refused = (facts: AgentClient, environment: HmrcEnvironment = 'production'): Promise<unknown> =>
    requestAuthorisation(deps(environment), { connectionId: environment === 'production' ? prod : connA, clientId, facts }).catch((x: unknown) => x)

  beforeEach(() => {
    prod = connect(ARN_B, 'production')
  })

  it.each([
    ['VAT registration date', VAT, FIX.vatRegDateNoMatch, 'VAT_REG_DATE_DOES_NOT_MATCH', 'hmrc_vat_registration_date_mismatch', 'vat_registered_on', /VAT registration date/],
    ['postcode', IT, FIX.postcodeNoMatch, 'POSTCODE_DOES_NOT_MATCH', 'hmrc_postcode_mismatch', 'postcode', /postcode/]
  ] as const)('a %s HMRC does not hold raises one data issue on the client, and the refusal still reaches the caller', async (_what, facts, reply, code, kind, field, says) => {
    replies.push(reply)
    expect(await refused(facts)).toMatchObject({ code, concerns: 'known-fact' })
    expect(issues()).toEqual([
      expect.objectContaining({
        dedupe_key: knownFactsIssueKey(clientId, facts.service),
        source: 'hmrc',
        kind,
        field,
        client_id: clientId,
        status: 'open'
      })
    ])
    expect(issues()[0].dedupe_key).toBe(`hmrc:${clientId}:known-facts:${facts.service}`)
    expect(issues()[0].title).toMatch(says)
  })

  it('a second refusal updates the issue rather than adding another, and a request HMRC accepts resolves it', async () => {
    replies.push(FIX.vatRegDateNoMatch)
    await refused(VAT)
    clock += 60_000
    replies.push(FIX.vatRegDateNoMatch)
    await refused(VAT)
    expect(issues()).toHaveLength(1)
    expect(issues()[0].last_seen_at).not.toBe(issues()[0].first_seen_at)
    // An accepted request for another service leaves it open.
    replies.push(FIX.created, FIX.pending)
    await requestAuthorisation(deps('production'), { connectionId: prod, clientId, facts: IT })
    expect(issues()[0].status).toBe('open')
    replies.push(FIX.created, FIX.pending)
    await requestAuthorisation(deps('production'), { connectionId: prod, clientId, facts: VAT })
    expect(issues()).toEqual([expect.objectContaining({ dedupe_key: knownFactsIssueKey(clientId, 'MTD-VAT'), status: 'resolved' })])
  })

  it('a refusal that is not a known-facts mismatch raises none, and leaves an open one as it is', async () => {
    replies.push(FIX.clientRegNotFound, FIX.serverError, FIX.serverError, FIX.serverError)
    expect(await refused(VAT)).toMatchObject({ code: 'CLIENT_REGISTRATION_NOT_FOUND' })
    expect(await refused(VAT)).toMatchObject({ name: 'HmrcCallError' })
    expect(issues()).toEqual([])
    replies = [FIX.vatRegDateNoMatch, FIX.notAuthorised]
    await refused(VAT)
    await refused(VAT)
    expect(issues()).toEqual([expect.objectContaining({ status: 'open' })])
  })

  it('in the sandbox the refusal is shown only: nothing is raised or resolved', async () => {
    replies.push(FIX.vatRegDateNoMatch, FIX.postcodeNoMatch)
    expect(await refused(VAT, 'sandbox')).toMatchObject({ code: 'VAT_REG_DATE_DOES_NOT_MATCH' })
    expect(await refused(IT, 'sandbox')).toMatchObject({ code: 'POSTCODE_DOES_NOT_MATCH' })
    expect(issues()).toEqual([])
    replies.push(FIX.vatRegDateNoMatch, FIX.created, FIX.pending)
    await refused(VAT)
    await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT })
    expect(issues()).toEqual([expect.objectContaining({ status: 'open' })])
  })

  it('no VRN, NINO, postcode or registration date is in the issue', async () => {
    replies.push(FIX.vatRegDateNoMatch, FIX.postcodeNoMatch)
    await refused(VAT)
    await refused(IT)
    expect(issues()).toHaveLength(2)
    const text = JSON.stringify(issues())
    for (const secret of [VRN, NINO, POSTCODE, VAT_DATE, '101 7476 96', 'TS11PA']) expect(text).not.toContain(secret)
  })
})

describe('tracking requests', () => {
  async function stored(): Promise<number> {
    replies.push(FIX.created, FIX.pending)
    return (await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT })).invitation.id
  }

  it('the list updates the rows HMRC names and leaves the rest, so the history outlives HMRC’s 30 days', async () => {
    const id = await stored()
    // An older request HMRC no longer lists, already answered, stays as it is.
    db.prepare(
      "INSERT INTO hmrc_invitations (environment, invitation_id, client_id, service, connection_id, status, expires_on, created_at, updated_at) VALUES ('sandbox', 'OLD1', ?, 'MTD-VAT', ?, 'accepted', '2026-01-01', '2025-12-11T10:00:00.000Z', '2025-12-12T10:00:00.000Z')"
    ).run(clientId, connA)
    replies.push({ status: 200, body: [invitation(ID, 'Accepted'), invitation(OTHER_ID, 'Pending')] })
    expect(await refreshInvitations(deps(), connA)).toEqual({ updated: 1, unknown: 1, expired: 0 })
    const rows = listClientInvitations(db, 'sandbox', clientId)
    expect(rows.map((r) => [r.invitationId, r.status])).toEqual([
      [ID, 'accepted'],
      ['OLD1', 'accepted']
    ])
    // The link and expiry HMRC no longer gives once answered are kept.
    expect(rows[0]).toMatchObject({ clientLink: LINK, expiresOn: '2026-11-30', id })
  })

  it('marks a pending request expired when it is past its expiry and HMRC no longer lists it', async () => {
    await stored()
    clock = Date.parse('2026-12-02T10:00:00.000Z')
    replies.push(FIX.noContent)
    expect(await refreshInvitations(deps(), connA)).toEqual({ updated: 0, unknown: 0, expired: 1 })
    expect(listClientInvitations(db, 'sandbox', clientId)[0].status).toBe('expired')
  })

  it('get updates the stored row', async () => {
    const id = await stored()
    replies.push(FIX.accepted)
    expect(await refreshInvitation(deps(), id)).toMatchObject({ id, status: 'accepted', clientLink: LINK })
    expect(sent.at(-1)?.init.method).toBe('GET')
  })

  it('get of a request HMRC no longer holds expires it when past its date, and throws otherwise', async () => {
    const id = await stored()
    replies.push(FIX.invitationNotFound)
    await expect(refreshInvitation(deps(), id)).rejects.toMatchObject({ code: 'INVITATION_NOT_FOUND' })
    clock = Date.parse('2026-12-02T10:00:00.000Z')
    replies.push(FIX.invitationNotFound)
    expect((await refreshInvitation(deps(), id)).status).toBe('expired')
  })

  it('cancel cancels it at HMRC and records it', async () => {
    const id = await stored()
    replies.push(FIX.noContent)
    expect((await cancelAuthorisationRequest(deps(), id)).status).toBe('cancelled')
    expect(sent.at(-1)?.init.method).toBe('DELETE')
  })

  it('a cancel HMRC refuses because the request was answered brings the row up to date and throws', async () => {
    const id = await stored()
    replies.push(FIX.invalidStatus, FIX.accepted)
    await expect(cancelAuthorisationRequest(deps(), id)).rejects.toMatchObject({ code: 'INVALID_INVITATION_STATUS' })
    expect(listClientInvitations(db, 'sandbox', clientId)[0].status).toBe('accepted')
  })
})

describe('checking the relationship', () => {
  it('finds the Income Tax agent type by trying main, then supporting, and writes the row', async () => {
    replies.push(FIX.relationshipNotFound, FIX.noContent)
    const r = await checkAuthorisation(deps(), { clientId, facts: IT }, { kind: 'batch' })
    expect(r).toMatchObject({ state: 'ok', connectionId: connA, agentType: 'supporting' })
    expect(sent.map((s) => [s.init.method, bodyOf(s).agentType])).toEqual([
      ['POST', 'main'],
      ['POST', 'supporting']
    ])
    expect(sent.every((s) => s.url.endsWith(RELATIONSHIPS_PATH.replace('{arn}', ARN_A)))).toBe(true)
    const [row] = rawRelationships()
    expect(row).toMatchObject({
      environment: 'sandbox',
      client_id: clientId,
      service: 'MTD-IT',
      connection_id: connA,
      agent_type: 'supporting',
      state: 'ok',
      last_attempt_at: '2026-11-09T10:00:00.100Z',
      last_good_at: '2026-11-09T10:00:00.100Z',
      failures_in_a_row: 0,
      last_error_code: null
    })
    expect(row.identifier_fp).toMatch(/^[0-9a-f]{64}$/)
    expect(row.identifier_fp).toBe(identifierFingerprint(IT))
  })

  it('the fingerprint is a keyed HMAC: another database key gives another, and it is never a plain hash', async () => {
    const { createHash } = await import('node:crypto')
    const fp = identifierFingerprint(VAT)
    expect(fp).toBe(identifierFingerprint({ service: 'MTD-VAT', vrn: 'GB 101 7476 96', vatRegistrationDate: VAT_DATE }))
    expect(fp).not.toBe(createHash('sha256').update(VRN).digest('hex'))
    expect(createFieldCrypto(TEST_DB_KEY).fingerprint(VRN, 'hmrc_relationships.vrn')).toBe(fp)
    expect(createFieldCrypto('f'.repeat(64)).fingerprint(VRN, 'hmrc_relationships.vrn')).not.toBe(fp)
    expect(createFieldCrypto(TEST_DB_KEY).fingerprint(VRN, 'hmrc_relationships.nino')).not.toBe(fp)
  })

  it('a VAT check asks once; a 404 is not_authorised, and the state’s since moves only when it changes', async () => {
    replies.push(FIX.noContent)
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    expect(bodyOf(sent[0])).not.toHaveProperty('agentType')
    const since = rawRelationships()[0].state_since
    clock += 60_000
    replies.push(FIX.noContent)
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    expect(rawRelationships()[0].state_since).toBe(since)
    clock += 60_000
    replies.push(FIX.relationshipNotFound)
    expect((await checkAuthorisation(deps(), { clientId, facts: VAT })).state).toBe('not_authorised')
    const [row] = rawRelationships()
    expect(row).toMatchObject({ state: 'not_authorised', agent_type: null, failures_in_a_row: 0 })
    expect(row.state_since).not.toBe(since)
    expect(sent).toHaveLength(3)
  })

  it('a 403 CLIENT_OR_AGENT_NOT_AUTHORISED under one connection does not make the client not authorised while another is', async () => {
    connB = connect(ARN_B)
    replies.push(FIX.notAuthorised, FIX.noContent)
    const r = await checkAuthorisation(deps(), { clientId, facts: VAT })
    expect(r).toMatchObject({ state: 'ok', connectionId: connB, agentType: 'main' })
    expect(r.answers.map((a) => a.answer)).toEqual(['forbidden', 'authorised'])
    expect(rawRelationships().map((x) => [x.connection_id, x.state, x.failures_in_a_row, x.last_error_code, x.last_good_at])).toEqual([
      [connA, 'unknown', 1, 'CLIENT_OR_AGENT_NOT_AUTHORISED', null],
      [connB, 'ok', 0, null, '2026-11-09T10:00:00.100Z']
    ])
  })

  it('a 403 FORBIDDEN makes the client not authorised when no connection is authorised', async () => {
    connB = connect(ARN_B)
    replies.push(FIX.forbidden, FIX.relationshipNotFound)
    expect((await checkAuthorisation(deps(), { clientId, facts: VAT })).state).toBe('not_authorised')
    expect(rawRelationships().map((x) => [x.connection_id, x.state, x.failures_in_a_row, x.last_error_code])).toEqual([
      [connA, 'not_authorised', 1, 'FORBIDDEN'],
      [connB, 'not_authorised', 0, null]
    ])
  })

  it.each([
    ['a VAT registration date HMRC does not hold', FIX.vatRegDateNoMatch, 'invalid_identifier', 'VAT_REG_DATE_DOES_NOT_MATCH'],
    ['a VRN HMRC does not know', FIX.clientRegNotFound, 'not_found', 'CLIENT_REGISTRATION_NOT_FOUND']
  ] as const)('%s is recorded as a definite answer', async (_what, reply, state, code) => {
    replies.push(reply)
    expect((await checkAuthorisation(deps(), { clientId, facts: VAT })).state).toBe(state)
    expect(rawRelationships()[0]).toMatchObject({ state, last_error_code: code, failures_in_a_row: 0 })
  })

  describe('an authorised VAT answer and the state the obligations look sets (P8.65s)', () => {
    const storeState = (state: string, since: string): void => {
      db.prepare('UPDATE hmrc_relationships SET state = ?, state_since = ?').run(state, since)
    }

    it.each(['insolvent', 'not_found'] as const)('a %s row stays so, with its since, while the rest of the row is updated', async (state) => {
      replies.push(FIX.noContent)
      await checkAuthorisation(deps(), { clientId, facts: VAT })
      storeState(state, '2026-10-01T09:00:00.000Z')
      db.prepare("UPDATE hmrc_relationships SET agent_type = NULL, failures_in_a_row = 3, last_error_code = 'SERVER_ERROR'").run()
      clock += 60_000
      replies.push(FIX.noContent)
      const r = await checkAuthorisation(deps(), { clientId, facts: VAT })
      expect(r).toMatchObject({ state: 'ok', connectionId: connA, agentType: 'main' })
      expect(r.relationships.map((x) => x.state)).toEqual([state])
      expect(rawRelationships()[0]).toMatchObject({
        state,
        state_since: '2026-10-01T09:00:00.000Z',
        agent_type: 'main',
        last_attempt_at: '2026-11-09T10:01:00.100Z',
        last_good_at: '2026-11-09T10:01:00.100Z',
        failures_in_a_row: 0,
        last_error_code: null
      })
    })

    it('an ok row stays ok, and a not_authorised one becomes ok', async () => {
      replies.push(FIX.noContent)
      await checkAuthorisation(deps(), { clientId, facts: VAT })
      const since = rawRelationships()[0].state_since
      clock += 60_000
      replies.push(FIX.noContent)
      await checkAuthorisation(deps(), { clientId, facts: VAT })
      expect(rawRelationships()[0]).toMatchObject({ state: 'ok', state_since: since })
      storeState('not_authorised', '2026-10-01T09:00:00.000Z')
      clock += 60_000
      replies.push(FIX.noContent)
      await checkAuthorisation(deps(), { clientId, facts: VAT })
      expect(rawRelationships()[0]).toMatchObject({ state: 'ok', state_since: '2026-11-09T10:02:00.150Z' })
    })

    it('an Income Tax row is set to ok whatever it held', async () => {
      replies.push(FIX.noContent)
      await checkAuthorisation(deps(), { clientId, facts: IT })
      storeState('not_found', '2026-10-01T09:00:00.000Z')
      replies.push(FIX.noContent)
      await checkAuthorisation(deps(), { clientId, facts: IT })
      expect(rawRelationships()[0]).toMatchObject({ state: 'ok', agent_type: 'main' })
      expect(rawRelationships()[0].state_since).not.toBe('2026-10-01T09:00:00.000Z')
    })

    it('a refusal still sets its state over an ok row', async () => {
      replies.push(FIX.noContent)
      await checkAuthorisation(deps(), { clientId, facts: VAT })
      replies.push(FIX.clientRegNotFound)
      expect((await checkAuthorisation(deps(), { clientId, facts: VAT })).state).toBe('not_found')
      replies.push(err(403, 'VAT_CLIENT_INSOLVENT'))
      expect((await checkAuthorisation(deps(), { clientId, facts: VAT })).state).toBe('insolvent')
      expect(rawRelationships()[0]).toMatchObject({ state: 'insolvent', last_error_code: 'VAT_CLIENT_INSOLVENT' })
    })
  })

  it('counts failures in a row and throws when no connection answered, keeping the state', async () => {
    replies.push(FIX.noContent)
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    replies.push(FIX.serverError)
    await expect(checkAuthorisation(deps(), { clientId, facts: VAT })).rejects.toMatchObject({ name: 'HmrcCallError' })
    replies.push(FIX.serverError)
    await expect(checkAuthorisation(deps(), { clientId, facts: VAT })).rejects.toMatchObject({ name: 'HmrcCallError' })
    const [row] = rawRelationships()
    expect(row).toMatchObject({ state: 'ok', failures_in_a_row: 2, last_good_at: '2026-11-09T10:00:00.050Z' })
    expect(row.last_error_code).toEqual(expect.any(String))
  })

  it('needs a connection in the environment', async () => {
    db.prepare("UPDATE hmrc_connections SET status = 'disconnected'").run()
    await expect(checkAuthorisation(deps(), { clientId, facts: VAT })).rejects.toThrow(/not connected/)
  })
})

describe('de-authorising', () => {
  it('ends the relationship and records it on the relationship and the accepted request', async () => {
    replies.push(FIX.created, FIX.accepted, FIX.noContent)
    await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT })
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    replies.push(FIX.noContent)
    expect(await deauthorise(deps(), { connectionId: connA, clientId, client: { service: 'MTD-VAT', vrn: VRN } })).toBe('deauthorised')
    expect(sent.at(-1)?.init.method).toBe('PUT')
    expect(listClientRelationships(db, 'sandbox', clientId)).toEqual([expect.objectContaining({ connectionId: connA, state: 'not_authorised', agentType: null })])
    expect(listClientInvitations(db, 'sandbox', clientId)[0].status).toBe('deauthorised')
  })

  it('records HMRC’s NO_RELATIONSHIP the same way', async () => {
    replies.push(FIX.noRelationship)
    expect(await deauthorise(deps(), { connectionId: connA, clientId, client: { service: 'MTD-IT', nino: NINO, agentType: 'main' } })).toBe('no-relationship')
    expect(rawRelationships()[0]).toMatchObject({ service: 'MTD-IT', state: 'not_authorised' })
  })
})

describe('identifiers', () => {
  it('a VRN or NINO goes only in the request to HMRC, never in a row or the log', async () => {
    replies.push(FIX.created, FIX.pending, FIX.relationshipNotFound, FIX.noContent, FIX.noContent, FIX.noContent)
    await requestAuthorisation(deps(), { connectionId: connA, clientId, facts: VAT }, { userId: 1 })
    await checkAuthorisation(deps(), { clientId, facts: IT })
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    await deauthorise(deps(), { connectionId: connA, clientId, client: { service: 'MTD-VAT', vrn: VRN } })
    expect(sent.some((s) => (s.init.body ?? '').includes(VRN))).toBe(true)
    expect(sent.some((s) => (s.init.body ?? '').includes(NINO))).toBe(true)
    expect(sent.every((s) => !s.url.includes(VRN) && !s.url.includes(NINO))).toBe(true)
    const stored = JSON.stringify({
      invitations: rawInvitations(),
      relationships: rawRelationships(),
      log: db.prepare('SELECT * FROM hmrc_api_log').all(),
      audit: db.prepare('SELECT * FROM audit_log').all()
    })
    for (const secret of [VRN, NINO, POSTCODE, VAT_DATE]) expect(stored).not.toContain(secret)
    expect(JSON.stringify(db.prepare('SELECT path_template FROM hmrc_api_log').all())).toContain(INVITATION_PATH)
  })
})
