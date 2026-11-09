/**
 * `hmrc.deprecation` (P8.11a; 07 §28, §30.6): a captured `Deprecation` or
 * `Sunset` header tells partners once per API version. `hmrc.authorisationChanged`
 * (P8.26a; §30.6): the client's assignee is told when a request is accepted,
 * rejected or runs out, and when an authorisation is lost. `hmrc.vatPrompt`
 * (P8.44a; §30.6, KB §E6): the assignee is told of a return due with points
 * at stake and of a payment 3, 15 and 30 days late, once per obligation (or
 * liability) and case, from rows the test writes. A fake HTTP layer
 * plays HMRC's API host and the fraud headers come from a fake header set;
 * nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { completeSubject } from '../../../../src/main/access/notify'
import type { Db } from '../../../../src/main/db/connection'
import { HMRC_APIS } from '../../../../src/main/integrations/hmrc/config'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcClient, type HmrcClientOptions } from '../../../../src/main/integrations/hmrc/http/client'
import type { AgentClient } from '../../../../src/main/integrations/hmrc/apis/agent-authorisation'
import {
  AUTHORISATION_CHANGED_KIND,
  DEPRECATION_KIND,
  VAT_PROMPT_KIND,
  HMRC_API_NAMES,
  deprecationKey,
  deprecationWords,
  headerDate,
  notifyAuthorisationChanged,
  notifyDeprecation,
  notifyVatPrompts,
  relationshipChange,
  requestChange
} from '../../../../src/main/integrations/hmrc/notices'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import {
  cancelAuthorisationRequest,
  checkAuthorisation,
  deauthorise,
  refreshInvitation,
  refreshInvitations,
  requestAuthorisation,
  type RelationshipDeps
} from '../../../../src/main/integrations/hmrc/relationships'
import { addClient, createTestDb } from '../../../helpers/db'

/** HMRC's answer to a read of a deprecated version: the fixture. */
const DEPRECATED = {
  Deprecation: '@1798761600',
  Sunset: 'Sat, 01 May 2027 00:00:00 GMT',
  Link: '<https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/vat-api/1.0>; rel="deprecation"'
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> }

let db: Db
let connectionId: number
let replies: Reply[]
const now = (): Date => new Date('2026-11-08T10:00:00.000Z')

const request: HmrcRequest = async () => {
  const r = replies.shift() ?? { status: 200, body: {} }
  const text = r.body === undefined ? '' : JSON.stringify(r.body)
  const res: HmrcResponse = { status: r.status, headers: new Headers({ 'X-CorrelationId': 'corr-1', ...r.headers }), text: async () => text }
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

function client(over: Partial<HmrcClientOptions> = {}): HmrcClient {
  return new HmrcClient({
    db,
    environment: 'sandbox',
    userTokens: { accessToken: async () => 'at-1', forget: () => undefined },
    applicationTokens: { get: async () => ({ accessToken: 'app-token' }), forget: () => undefined },
    limiter: { acquire: async () => undefined, pauseFor: () => undefined },
    headerSet,
    request,
    now,
    sleep: async () => undefined,
    random: () => 0.5,
    ...over
  })
}

const readObligations = (c: HmrcClient): Promise<unknown> =>
  c.call({ api: 'vat', method: 'GET', path: '/organisations/vat/{vrn}/obligations', params: { vrn: '123456789' }, connectionId, kind: 'batch', userId: 3 })

const notices = (): Array<Record<string, unknown>> =>
  db.prepare('SELECT audience, recipient_id, kind, severity, title, body, subject_key, dedupe_key, route, route_params, done_at FROM notifications WHERE kind = ? ORDER BY id').all(DEPRECATION_KIND) as Array<Record<string, unknown>>

beforeEach(() => {
  db = createTestDb().db
  connectionId = saveConnection(db, { environment: 'sandbox', arn: 'AARN1234567', scopes: ['read:vat', 'hello'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id
  replies = []
})

describe('hmrc.deprecation through HmrcClient', () => {
  it('a fixture with the headers gives one notification for partners, and a second call gives none', async () => {
    replies.push({ status: 200, body: { obligations: [] }, headers: DEPRECATED }, { status: 200, body: { obligations: [] }, headers: DEPRECATED })
    const c = client()

    const first = await readObligations(c)
    expect(first).toMatchObject({ deprecation: DEPRECATED.Deprecation, sunset: DEPRECATED.Sunset, link: DEPRECATED.Link })
    expect(notices()).toEqual([
      {
        audience: 'partners',
        recipient_id: null,
        kind: 'hmrc.deprecation',
        severity: 'warning',
        title: 'HMRC retires VAT (MTD) API 1.0 on 1 May 2027',
        body: expect.stringContaining('version 1.0 of its VAT (MTD) API as deprecated from 1 Jan 2027; it stops working on 1 May 2027 (seen in the sandbox).'),
        subject_key: 'hmrc.deprecation:vat:1.0',
        dedupe_key: 'hmrc.deprecation:vat:1.0',
        route: 'settings',
        route_params: JSON.stringify({ section: 'hmrc' }),
        done_at: null
      }
    ])

    await readObligations(c)
    expect(notices()).toHaveLength(1)
    // A new client (a new run, a restart) does not announce the version again either.
    replies.push({ status: 200, body: {}, headers: DEPRECATED })
    await readObligations(client())
    expect(notices()).toHaveLength(1)
  })

  it('raises nothing for an answer without the headers', async () => {
    replies.push({ status: 200, body: { obligations: [] }, headers: { Link: DEPRECATED.Link } })
    await readObligations(client())
    expect(notices()).toEqual([])
  })

  it('announces a Sunset alone, and a nothing-held 404 that carries the headers', async () => {
    replies.push({ status: 404, body: { code: 'MATCHING_RESOURCE_NOT_FOUND', message: 'Not found' }, headers: { Sunset: DEPRECATED.Sunset } })
    const r = await readObligations(client())
    expect(r).toMatchObject({ nothingHeld: true, sunset: DEPRECATED.Sunset })
    expect(notices()).toHaveLength(1)
  })

  it('keeps the answer when the notice cannot be raised', async () => {
    const warned: string[] = []
    replies.push({ status: 200, body: { obligations: [] }, headers: DEPRECATED })
    const c = client({
      deprecationNotice: () => {
        throw new Error('disk full')
      },
      log: { warn: (m: string) => void warned.push(m) }
    })
    await expect(readObligations(c)).resolves.toMatchObject({ status: 200, body: { obligations: [] } })
    expect(warned).toEqual(['An HMRC deprecation notice could not be raised.'])
  })
})

describe('notifyDeprecation', () => {
  const seen = { api: 'vat' as const, environment: 'production' as const, deprecation: 'true', sunset: null, link: null }

  it('raises once per API version, even after the notification was dealt with', () => {
    expect(notifyDeprecation(db, seen, now())).toBe(true)
    expect(notifyDeprecation(db, { ...seen, sunset: DEPRECATED.Sunset }, now())).toBe(false)
    completeSubject(db, deprecationKey('vat'), now())
    expect(notifyDeprecation(db, seen, now())).toBe(false)
    expect(notices()).toHaveLength(1)
  })

  it('treats each API, and each pinned version, on its own', () => {
    expect(notifyDeprecation(db, seen, now())).toBe(true)
    expect(notifyDeprecation(db, { ...seen, api: 'agent-authorisation' }, now())).toBe(true)
    expect(notices().map((n) => n.dedupe_key)).toEqual(['hmrc.deprecation:vat:1.0', 'hmrc.deprecation:agent-authorisation:2.0'])
    expect(deprecationKey('vat', '2.0')).not.toBe(deprecationKey('vat'))
  })

  it('does nothing without a Deprecation or Sunset value', () => {
    expect(notifyDeprecation(db, { ...seen, deprecation: '  ' }, now())).toBe(false)
    expect(notices()).toEqual([])
  })

  it('words a bare Deprecation in production without dates', () => {
    expect(deprecationWords(seen)).toEqual({
      title: 'HMRC is retiring VAT (MTD) API 1.0',
      body: 'HMRC has marked version 1.0 of its VAT (MTD) API as deprecated. AETERNA CRM needs an update that moves to the new version before HMRC withdraws it: ask Bitopi for it. Settings → HMRC shows the details.'
    })
  })

  it('reads the header dates HMRC sends', () => {
    expect(headerDate('@1798761600')).toBe('2027-01-01')
    expect(headerDate('Sat, 01 May 2027 00:00:00 GMT')).toBe('2027-05-01')
    expect(headerDate('true')).toBeNull()
    expect(headerDate('soon')).toBeNull()
    expect(headerDate(null)).toBeNull()
  })

  it('names every API the product calls', () => {
    expect(Object.keys(HMRC_API_NAMES).sort()).toEqual(Object.keys(HMRC_APIS).sort())
  })
})

// ── hmrc.authorisationChanged ───────────────────────────────────────────────

describe('hmrc.authorisationChanged', () => {
  const ARN = 'AARN1234567'
  const INV = 'CS5AK7O8FPC43'
  const VRN = '101747696'
  const NINO = 'PE938082C'
  const POSTCODE = 'TS1 1PA'
  const VAT: AgentClient = { service: 'MTD-VAT', vrn: VRN, vatRegistrationDate: '2007-05-18' }
  const IT: AgentClient = { service: 'MTD-IT', nino: NINO, postcode: POSTCODE, agentType: 'main' }
  const LINK = 'https://www.tax.service.gov.uk/agent-client-relationships/appoint-someone-to-deal-with-HMRC-for-you/12345678/agent-1/vat'
  const STAFF = 3

  const invitation = (status: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    _links: { self: { href: `/agents/${ARN}/invitations/${INV}` } },
    created: '2026-11-08T10:00:00.000',
    arn: ARN,
    service: ['MTD-VAT'],
    status,
    agentType: 'main',
    ...extra
  })
  const FIX = {
    created: { status: 204, headers: { Location: `/agents/${ARN}/invitations/${INV}` } },
    pending: { status: 200, body: invitation('Pending', { clientActionUrl: LINK, expiresOn: '2026-11-29T00:00:00.00' }) },
    accepted: { status: 200, body: invitation('Accepted') },
    rejected: { status: 200, body: invitation('Rejected') },
    expired: { status: 200, body: invitation('Expired') },
    noContent: { status: 204 },
    relationshipNotFound: { status: 404, body: { code: 'RELATIONSHIP_NOT_FOUND', message: 'HMRC says no' } }
  } satisfies Record<string, Reply>

  let at: number
  let clientId: number
  const deps = (): RelationshipDeps => ({ db, hmrc: client(), environment: 'sandbox', now: () => new Date(at) })
  const changed = (): Array<Record<string, unknown>> =>
    db
      .prepare('SELECT audience, recipient_id, kind, severity, title, body, subject_key, client_id, route, route_params FROM notifications WHERE kind = ? ORDER BY id')
      .all(AUTHORISATION_CHANGED_KIND) as Array<Record<string, unknown>>
  const record = (service = 'vat'): string | undefined =>
    (db.prepare('SELECT status FROM agent_authorisations WHERE client_id = ? AND service = ?').get(clientId, service) as { status: string } | undefined)?.status
  async function stored(): Promise<number> {
    replies.push(FIX.created, FIX.pending)
    return (await requestAuthorisation(deps(), { connectionId, clientId, facts: VAT })).invitation.id
  }

  beforeEach(() => {
    at = Date.parse('2026-11-08T10:00:00.000Z')
    clientId = addClient(db, { name: 'Acme Trading Ltd', assignedTo: STAFF })
  })

  it('a new request, and a poll that finds it still pending, tell nobody', async () => {
    const id = await stored()
    expect(record()).toBe('requested')
    replies.push(FIX.pending)
    await refreshInvitation(deps(), id)
    replies.push({ status: 200, body: [invitation('Pending')] })
    await refreshInvitations(deps(), connectionId)
    expect(changed()).toEqual([])
  })

  it('an accepted request tells the assignee once, and records it on references', async () => {
    const id = await stored()
    replies.push(FIX.accepted)
    await refreshInvitation(deps(), id)
    expect(changed()).toEqual([
      {
        audience: null,
        recipient_id: STAFF,
        kind: 'hmrc.authorisationChanged',
        severity: 'success',
        title: 'Acme Trading Ltd: VAT authorisation accepted',
        body: expect.stringContaining("Acme Trading Ltd accepted the practice's VAT authorisation request (in the sandbox)"),
        subject_key: `hmrc.authorisationChanged:sandbox:${clientId}:MTD-VAT:main`,
        client_id: clientId,
        route: 'clientFile',
        route_params: JSON.stringify({ clientId, tab: 'references' })
      }
    ])
    expect(record()).toBe('active')
    // HMRC says the same again, by the list or by the request: nothing new.
    replies.push({ status: 200, body: [invitation('Accepted')] }, FIX.accepted)
    await refreshInvitations(deps(), connectionId)
    await refreshInvitation(deps(), id)
    expect(changed()).toHaveLength(1)
  })

  it('a rejected request found by the poll tells the assignee', async () => {
    await stored()
    replies.push({ status: 200, body: [invitation('Rejected')] })
    await refreshInvitations(deps(), connectionId)
    expect(changed().map((n) => [n.recipient_id, n.severity, n.title])).toEqual([[STAFF, 'warning', 'Acme Trading Ltd: VAT authorisation turned down']])
    expect(record()).toBe('not_requested')
  })

  it('a request HMRC says has expired, or that runs out unlisted, tells the assignee once each', async () => {
    const first = await stored()
    replies.push(FIX.expired)
    await refreshInvitation(deps(), first)
    expect(changed().map((n) => n.title)).toEqual(['Acme Trading Ltd: VAT authorisation request ran out'])
    expect(changed()[0].body).toContain('ran out on 29 Nov 2026 without an answer')
    expect(record()).toBe('expired')

    // A second request, past its expiry and no longer in HMRC's list.
    db.prepare("UPDATE hmrc_invitations SET invitation_id = 'OLD1' WHERE id = ?").run(first)
    await stored()
    at = Date.parse('2026-12-01T10:00:00.000Z')
    replies.push({ status: 200, body: [] })
    expect(await refreshInvitations(deps(), connectionId)).toMatchObject({ expired: 1 })
    replies.push({ status: 200, body: [] })
    await refreshInvitations(deps(), connectionId)
    expect(changed()).toHaveLength(2)
  })

  it('an authorisation lost tells the assignee once; an unchanged check tells nobody', async () => {
    replies.push(FIX.noContent, FIX.noContent)
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    expect(record()).toBe('active')
    expect(changed()).toEqual([])

    at += 60_000
    replies.push(FIX.relationshipNotFound, FIX.relationshipNotFound)
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    at += 60_000
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    expect(record()).toBe('removed')
    expect(changed().map((n) => [n.recipient_id, n.title])).toEqual([[STAFF, 'Acme Trading Ltd: VAT authorisation lost']])
  })

  it('an Income Tax authorisation lost names the agent type that was active', async () => {
    replies.push(FIX.relationshipNotFound, FIX.noContent)
    await checkAuthorisation(deps(), { clientId, facts: IT })
    expect(record('mtd_income_tax_supporting')).toBe('active')
    replies.push(FIX.relationshipNotFound, FIX.relationshipNotFound)
    await checkAuthorisation(deps(), { clientId, facts: IT })
    expect(changed().map((n) => n.title)).toEqual(['Acme Trading Ltd: Income Tax (supporting agent) authorisation lost'])
  })

  it('the practice’s own cancel and de-authorise tell nobody', async () => {
    const id = await stored()
    replies.push(FIX.noContent)
    await cancelAuthorisationRequest(deps(), id)
    replies.push(FIX.noContent, FIX.noContent)
    await checkAuthorisation(deps(), { clientId, facts: VAT })
    await deauthorise(deps(), { connectionId, clientId, client: { service: 'MTD-VAT', vrn: VRN } })
    expect(record()).toBe('removed')
    expect(changed()).toEqual([])
  })

  it('tells managers when nobody looks after the client', async () => {
    db.prepare('UPDATE clients SET assigned_to = NULL WHERE id = ?').run(clientId)
    const id = await stored()
    replies.push(FIX.rejected)
    await refreshInvitation(deps(), id)
    expect(changed().map((n) => [n.audience, n.recipient_id])).toEqual([['managers', null]])
  })

  it('holds no VRN, NINO, postcode or token', async () => {
    const id = await stored()
    replies.push(FIX.accepted, FIX.relationshipNotFound, FIX.noContent, FIX.relationshipNotFound, FIX.relationshipNotFound)
    await refreshInvitation(deps(), id)
    await checkAuthorisation(deps(), { clientId, facts: IT })
    await checkAuthorisation(deps(), { clientId, facts: IT })
    expect(changed().length).toBeGreaterThanOrEqual(2)
    const text = JSON.stringify(db.prepare('SELECT * FROM notifications WHERE kind = ?').all(AUTHORISATION_CHANGED_KIND))
    for (const secret of [VRN, NINO, POSTCODE, 'at-1', 'app-token', 'rt-0']) expect(text).not.toContain(secret)
  })

  it('finds the change from the status, and raises each event once', () => {
    expect(requestChange('pending', 'accepted')).toBe('accepted')
    expect(requestChange('pending', 'rejected')).toBe('rejected')
    expect(requestChange(null, 'expired')).toBe('expired')
    expect(requestChange('accepted', 'accepted')).toBeNull()
    expect(requestChange('pending', 'cancelled')).toBeNull()
    expect(requestChange('accepted', 'deauthorised')).toBeNull()
    expect(requestChange(null, 'pending')).toBeNull()
    expect(relationshipChange({ before: 'active', after: 'removed', changed: true })).toBe('lost')
    expect(relationshipChange({ before: 'requested', after: 'active', changed: true })).toBeNull()
    expect(relationshipChange({ before: 'active', after: 'active', changed: false })).toBeNull()
    const e = { environment: 'production' as const, clientId, service: 'MTD-VAT' as const, agentType: 'main' as const, change: 'lost' as const, eventKey: 'x' }
    expect(notifyAuthorisationChanged(db, e, now())).toBe(true)
    expect(notifyAuthorisationChanged(db, e, now())).toBe(false)
    expect(notifyAuthorisationChanged(db, { ...e, clientId: 9999 }, now())).toBe(false)
    expect(changed()).toHaveLength(1)
  })
})

// ── hmrc.vatPrompt ──────────────────────────────────────────────────────────

describe('hmrc.vatPrompt', () => {
  const STAFF = 3
  const PERIOD_KEY = '26C3'
  let clientId: number
  const at = (iso: string): Date => new Date(`${iso}T10:00:00.000Z`)
  const prompts = (): Array<Record<string, unknown>> =>
    db
      .prepare('SELECT audience, recipient_id, severity, title, body, subject_key, dedupe_key, client_id, route, route_params, done_reason FROM notifications WHERE kind = ? ORDER BY id')
      .all(VAT_PROMPT_KIND) as Array<Record<string, unknown>>
  const open = (): unknown[] => prompts().filter((n) => n.done_reason === null).map((n) => n.dedupe_key)

  function obligation(o: { start: string; end: string; due: string; status?: 'open' | 'fulfilled'; key?: string; environment?: string }): number {
    const received = o.status === 'fulfilled' ? o.due : null
    return Number(
      db
        .prepare(
          "INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')"
        )
        .run(o.environment ?? 'production', clientId, o.start, o.end, o.due, o.status ?? 'open', received, o.key ?? PERIOD_KEY).lastInsertRowid
    )
  }
  function liability(l: { due: string; outstanding: number; charge?: string }): number {
    return Number(
      db
        .prepare("INSERT INTO vat_liabilities (environment, client_id, period_start, period_end, charge_type, original_pence, outstanding_pence, due_date) VALUES ('production', ?, '2026-04-01', '2026-06-30', ?, ?, ?, ?)")
        .run(clientId, l.charge ?? 'VAT Return Debit Charge', l.outstanding, l.outstanding, l.due).lastInsertRowid
    )
  }
  const points = (active: number, threshold: number | null): void => {
    db.prepare("INSERT INTO vat_penalties (environment, client_id, active_points, threshold) VALUES ('production', ?, ?, ?)").run(clientId, active, threshold)
  }

  beforeEach(() => {
    clientId = addClient(db, { name: 'Acme Trading Ltd', assignedTo: STAFF })
  })

  it('a return due with points at stake tells the assignee once; a second run sends nothing', () => {
    const id = obligation({ start: '2026-07-01', end: '2026-09-30', due: '2026-11-10' })
    points(3, 4)
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-08'))).toEqual({ raised: 1, closed: 0 })
    expect(prompts()).toEqual([
      {
        audience: null,
        recipient_id: STAFF,
        severity: 'danger',
        title: 'Acme Trading Ltd: VAT return due in 2 days',
        body: expect.stringContaining('Sent late, it brings the client to 4 of 4 points and a £200 penalty.'),
        subject_key: `hmrc.vatPrompt:production:${clientId}:obligation:${id}`,
        dedupe_key: `hmrc.vatPrompt:production:${clientId}:obligation:${id}:return_due_points_at_stake`,
        client_id: clientId,
        route: 'clientFile',
        route_params: JSON.stringify({ clientId, tab: 'hmrc' }),
        done_reason: null
      }
    ])
    // The same obligation and case again, the next day too: nothing new, and the words are not rewritten.
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-08'))).toEqual({ raised: 0, closed: 0 })
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-09'))).toEqual({ raised: 0, closed: 0 })
    expect(prompts()).toHaveLength(1)
    expect(prompts()[0].title).toBe('Acme Trading Ltd: VAT return due in 2 days')
  })

  it('a prompt read and dealt with is not raised again for the same obligation and case', () => {
    const id = obligation({ start: '2026-07-01', end: '2026-09-30', due: '2026-11-10' })
    notifyVatPrompts(db, 'production', clientId, at('2026-11-08'))
    completeSubject(db, `hmrc.vatPrompt:production:${clientId}:obligation:${id}`, at('2026-11-08'))
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-09'))).toEqual({ raised: 0, closed: 0 })
    expect(prompts()).toHaveLength(1)
  })

  it('each obligation is told on its own', () => {
    obligation({ start: '2026-07-01', end: '2026-09-30', due: '2026-11-10', key: '26C3' })
    obligation({ start: '2026-08-01', end: '2026-08-31', due: '2026-11-12', key: '26AH' })
    // Not prompted: a period not yet ended, a return received, a period HMRC no longer returns.
    obligation({ start: '2026-10-01', end: '2026-12-31', due: '2027-02-07', key: '26C4' })
    obligation({ start: '2026-04-01', end: '2026-06-30', due: '2026-11-09', status: 'fulfilled', key: '26C2' })
    const gone = obligation({ start: '2026-06-01', end: '2026-06-30', due: '2026-11-09', key: '26AF' })
    db.prepare("UPDATE vat_obligations SET gone_since = '2026-11-02T00:00:00.000Z' WHERE id = ?").run(gone)
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-08'))).toEqual({ raised: 2, closed: 0 })
    expect(new Set(prompts().map((n) => n.subject_key)).size).toBe(2)
  })

  it('a payment 3, 15 and 30 days late is told once at each step, the later step replacing the earlier', () => {
    const id = liability({ due: '2026-10-07', outstanding: 125_000 })
    const subject = `hmrc.vatPrompt:production:${clientId}:liability:${id}`
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-10-09'))).toEqual({ raised: 0, closed: 0 })

    expect(notifyVatPrompts(db, 'production', clientId, at('2026-10-10'))).toEqual({ raised: 1, closed: 0 })
    expect(prompts()[0]).toMatchObject({ severity: 'warning', title: 'Acme Trading Ltd: VAT payment 3 days late', subject_key: subject })
    expect(prompts()[0].body).toContain('£1,250.00 of VAT for 1 April 2026 to 30 June 2026 was due on 7 October 2026')
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-10-14'))).toEqual({ raised: 0, closed: 0 })

    expect(notifyVatPrompts(db, 'production', clientId, at('2026-10-22'))).toEqual({ raised: 1, closed: 1 })
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-10-30'))).toEqual({ raised: 0, closed: 0 })
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-06'))).toEqual({ raised: 1, closed: 1 })
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-20'))).toEqual({ raised: 0, closed: 0 })

    expect(prompts().map((n) => [n.dedupe_key, n.severity, n.done_reason])).toEqual([
      [`${subject}:payment_3_days_late`, 'warning', 'expired'],
      [`${subject}:payment_15_days_late`, 'danger', 'expired'],
      [`${subject}:payment_30_days_late`, 'danger', null]
    ])
  })

  it('a run that starts late tells only the step reached, and paying closes the notice', () => {
    const id = liability({ due: '2026-10-07', outstanding: 50_000 })
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-10-25'))).toEqual({ raised: 1, closed: 0 })
    expect(open()).toEqual([`hmrc.vatPrompt:production:${clientId}:liability:${id}:payment_15_days_late`])
    db.prepare('UPDATE vat_liabilities SET outstanding_pence = 0 WHERE id = ?').run(id)
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-10-26'))).toEqual({ raised: 0, closed: 1 })
    expect(prompts().map((n) => n.done_reason)).toEqual(['dealt_with'])
    // Still paid at day 30: nothing.
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-06'))).toEqual({ raised: 0, closed: 0 })
  })

  it('a return received closes its notice', () => {
    const id = obligation({ start: '2026-07-01', end: '2026-09-30', due: '2026-11-10' })
    notifyVatPrompts(db, 'production', clientId, at('2026-11-08'))
    db.prepare("UPDATE vat_obligations SET status = 'fulfilled', received_on = '2026-11-08' WHERE id = ?").run(id)
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-08'))).toEqual({ raised: 0, closed: 1 })
    expect(open()).toEqual([])
  })

  it('a penalty or interest charge gets no payment prompt', () => {
    liability({ due: '2026-10-07', outstanding: 20_000, charge: 'VAT Late Payment Penalty' })
    liability({ due: '2026-10-07', outstanding: 1_500, charge: 'VAT Return Interest' })
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-10-25'))).toEqual({ raised: 0, closed: 0 })
  })

  it('tells managers when nobody looks after the client, and keeps each environment apart', () => {
    db.prepare('UPDATE clients SET assigned_to = NULL WHERE id = ?').run(clientId)
    obligation({ start: '2026-07-01', end: '2026-09-30', due: '2026-11-20', environment: 'sandbox' })
    expect(notifyVatPrompts(db, 'production', clientId, at('2026-11-08'))).toEqual({ raised: 0, closed: 0 })
    expect(notifyVatPrompts(db, 'sandbox', clientId, at('2026-11-08'))).toEqual({ raised: 1, closed: 0 })
    expect(prompts().map((n) => [n.audience, n.recipient_id, n.severity])).toEqual([['managers', null, 'warning']])
    expect(prompts()[0].body).toContain('(Seen in the sandbox.)')
    expect(prompts()[0].body).toContain('Sent late, it earns a late-submission penalty point.')
  })

  it('does nothing for a client that does not exist', () => {
    expect(notifyVatPrompts(db, 'production', 9999, at('2026-11-08'))).toEqual({ raised: 0, closed: 0 })
  })

  it('holds no VRN or period key', () => {
    db.prepare("UPDATE clients SET vat_number = 'GB123456789' WHERE id = ?").run(clientId)
    obligation({ start: '2026-07-01', end: '2026-09-30', due: '2026-11-10', key: '#001' })
    liability({ due: '2026-10-07', outstanding: 125_000 })
    notifyVatPrompts(db, 'production', clientId, at('2026-11-08'))
    expect(prompts()).toHaveLength(2)
    const text = JSON.stringify(db.prepare('SELECT * FROM notifications WHERE kind = ?').all(VAT_PROMPT_KIND))
    for (const secret of ['123456789', '#001']) expect(text).not.toContain(secret)
  })
})
