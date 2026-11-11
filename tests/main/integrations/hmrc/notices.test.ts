/**
 * `hmrc.deprecation` (P8.11a; 07 §28, §30.6): a captured `Deprecation` or
 * `Sunset` header tells partners once per API version. `hmrc.authorisationChanged`
 * (P8.26a; §30.6): the client's assignee is told when a request is accepted,
 * rejected or runs out, and when an authorisation is lost. `hmrc.vatPrompt`
 * (P8.44a; §30.6, KB §E6): the assignee is told of a return due with points
 * at stake and of a payment 3, 15 and 30 days late, once per obligation (or
 * liability) and case, from rows the test writes. The sync's own (P8.61;
 * §30.6, §29.8, §27.4): `hmrc.reconnect`, `hmrc.syncFinished`,
 * `hmrc.changesHeld`, `hmrc.stale` and `hmrc.stillOpen`, each with its
 * recipients, its dedupe and how it completes itself, from ledger rows,
 * connections, deadlines and data issues the test writes. A fake HTTP layer
 * plays HMRC's API host and the fraud headers come from a fake header set;
 * nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { raiseIssue, resolveIssue } from '../../../../src/main/access/issues'
import { completeSubject } from '../../../../src/main/access/notify'
import type { Db } from '../../../../src/main/db/connection'
import { HMRC_APIS } from '../../../../src/main/integrations/hmrc/config'
import { markNeedsReconnect, saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcCallError, HmrcClient, type HmrcClientOptions } from '../../../../src/main/integrations/hmrc/http/client'
import { HmrcError } from '../../../../src/main/integrations/hmrc/http/errors'
import { INFORMATION_PATH, LIABILITIES_PATH, OBLIGATIONS_PATH, PAYMENTS_PATH, PENALTIES_PATH } from '../../../../src/main/integrations/hmrc/apis/vat'
import { runLook, type SyncDeps, type SyncRequest, type SyncResponse } from '../../../../src/main/integrations/hmrc/sync/service'
import type { AgentClient } from '../../../../src/main/integrations/hmrc/apis/agent-authorisation'
import {
  AUTHORISATION_CHANGED_KIND,
  CHANGES_HELD_KIND,
  DEPRECATION_KIND,
  INSOLVENT_KIND,
  RECONNECT_KIND,
  STALE_KIND,
  STILL_OPEN_KIND,
  SYNC_FINISHED_KIND,
  VAT_PROMPT_KIND,
  HMRC_API_NAMES,
  deprecationKey,
  deprecationWords,
  grantWarning,
  headerDate,
  historicOpenDeadlines,
  insolventSubject,
  insolventWords,
  notifyAuthorisationChanged,
  notifyDeprecation,
  notifyInsolvent,
  notifyLookEnded,
  notifyReconnect,
  notifyStale,
  notifyStillOpen,
  notifySyncRun,
  notifyVatPrompts,
  relationshipChange,
  requestChange,
  RUN_HELD_CLIENTS_CODE,
  RUN_HELD_STEPS_CODE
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
import { closeRun, noTotals, openRun, writeClientResult, type ClientOutcome, type RunOutcome, type RunTotals, type StopReason } from '../../../../src/main/integrations/hmrc/sync/ledger'
import type { Staleness } from '../../../../src/main/integrations/hmrc/sync/schedule'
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

// ── The sync's notices (P8.61) ──────────────────────────────────────────────

const rowsOf = (kind: string): Array<Record<string, unknown>> =>
  db
    .prepare('SELECT audience, recipient_id, severity, title, body, subject_key, dedupe_key, client_id, route, route_params, done_reason FROM notifications WHERE kind = ? ORDER BY id')
    .all(kind) as Array<Record<string, unknown>>
const openKeys = (kind: string): unknown[] => rowsOf(kind).filter((n) => n.done_reason === null).map((n) => n.dedupe_key)

describe('hmrc.reconnect', () => {
  const GRANTED = '2026-11-08T10:00:00.000Z'

  it('a connection needing reconnecting tells partners and managers once per grant; the next good look after a reconnect completes it', () => {
    markNeedsReconnect(db, connectionId, now())
    expect(notifyReconnect(db, 'sandbox', now())).toEqual({ raised: 1, closed: 0 })
    expect(rowsOf(RECONNECT_KIND)).toEqual([
      {
        audience: 'managers',
        recipient_id: null,
        severity: 'danger',
        title: 'Reconnect to HMRC',
        body: expect.stringContaining('agent services account AARN1234567 (in the sandbox): its authority ended or was withdrawn.'),
        subject_key: `hmrc.reconnect:sandbox:${connectionId}`,
        dedupe_key: `hmrc.reconnect:sandbox:${connectionId}:needs:${GRANTED}`,
        client_id: null,
        route: 'settings',
        route_params: JSON.stringify({ section: 'hmrc' }),
        done_reason: null
      }
    ])
    // Again, and after a manager dealt with it: still once for this grant.
    expect(notifyReconnect(db, 'sandbox', now())).toEqual({ raised: 0, closed: 0 })
    completeSubject(db, `hmrc.reconnect:sandbox:${connectionId}`, now())
    expect(notifyReconnect(db, 'sandbox', now())).toEqual({ raised: 0, closed: 0 })
    expect(rowsOf(RECONNECT_KIND)).toHaveLength(1)

    // Reconnected: the notice waits for a good look, then completes.
    db.prepare("UPDATE notifications SET done_at = NULL, done_reason = NULL WHERE kind = ?").run(RECONNECT_KIND)
    const later = new Date('2026-11-09T10:00:00.000Z')
    saveConnection(db, { environment: 'sandbox', arn: 'AARN1234567', scopes: ['read:vat'], refreshToken: 'rt-1', grantedAt: later, connectedBy: 1 })
    expect(notifyReconnect(db, 'sandbox', later)).toEqual({ raised: 0, closed: 0 })
    expect(notifyReconnect(db, 'sandbox', later, { goodLook: true })).toEqual({ raised: 0, closed: 1 })
    expect(openKeys(RECONNECT_KIND)).toEqual([])
    // The new grant refused in its turn: a new notice.
    markNeedsReconnect(db, connectionId, later)
    expect(notifyReconnect(db, 'sandbox', later)).toEqual({ raised: 1, closed: 0 })
    expect(openKeys(RECONNECT_KIND)).toEqual([`hmrc.reconnect:sandbox:${connectionId}:needs:2026-11-09T10:00:00.000Z`])
  })

  it('warns at 60, 30 and 7 days before the 18-month grant ends, each once, the later replacing the earlier, and stops when it is renewed', () => {
    expect([90, 61, 60, 31, 30, 8, 7, 1, 0, -3].map(grantWarning)).toEqual([null, null, 60, 60, 30, 30, 7, 7, null, null])
    const subject = `hmrc.reconnect:sandbox:${connectionId}:grant`
    const key = (d: number): string => `${subject}:2028-05-08T10:00:00.000Z:${d}`
    expect(notifyReconnect(db, 'sandbox', new Date('2028-03-01T10:00:00.000Z'))).toEqual({ raised: 0, closed: 0 })
    expect(notifyReconnect(db, 'sandbox', new Date('2028-03-20T10:00:00.000Z'))).toEqual({ raised: 1, closed: 0 })
    expect(rowsOf(RECONNECT_KIND)[0]).toMatchObject({
      audience: 'managers',
      severity: 'warning',
      title: 'HMRC authority ends on 8 May 2028',
      body: expect.stringContaining('ends on 8 May 2028, in 49 days. A partner should reconnect in Settings → HMRC before then'),
      subject_key: subject,
      dedupe_key: key(60)
    })
    expect(notifyReconnect(db, 'sandbox', new Date('2028-03-21T10:00:00.000Z'))).toEqual({ raised: 0, closed: 0 })
    expect(notifyReconnect(db, 'sandbox', new Date('2028-04-10T10:00:00.000Z'))).toEqual({ raised: 1, closed: 1 })
    expect(notifyReconnect(db, 'sandbox', new Date('2028-05-03T10:00:00.000Z'))).toEqual({ raised: 1, closed: 1 })
    expect(rowsOf(RECONNECT_KIND).map((n) => [n.dedupe_key, n.severity, n.done_reason])).toEqual([
      [key(60), 'warning', 'expired'],
      [key(30), 'warning', 'expired'],
      [key(7), 'danger', null]
    ])
    // A good look does not end a grant warning; a new grant does.
    expect(notifyReconnect(db, 'sandbox', new Date('2028-05-04T10:00:00.000Z'), { goodLook: true })).toEqual({ raised: 0, closed: 0 })
    const renewed = new Date('2028-05-04T11:00:00.000Z')
    saveConnection(db, { environment: 'sandbox', arn: 'AARN1234567', scopes: ['read:vat'], refreshToken: 'rt-2', grantedAt: renewed, connectedBy: 1 })
    expect(notifyReconnect(db, 'sandbox', renewed)).toEqual({ raised: 0, closed: 1 })
    expect(openKeys(RECONNECT_KIND)).toEqual([])
  })
})

describe('hmrc.syncFinished and hmrc.changesHeld', () => {
  let clients: number[]
  let clock: number

  /** A look the ledger finished: its outcome, totals and per-client results. */
  function look(outcome: RunOutcome, totals: Partial<RunTotals> = {}, results: Array<{ clientId: number; outcome: ClientOutcome; held?: number; errorCode?: string }> = [], stopReason: StopReason | null = null): number {
    clock += 3_600_000
    const opened = openRun(db, { environment: 'sandbox', trigger: 'daily', pcName: 'PC-1', appVersion: '1.0.0', now: new Date(clock) })!
    for (const r of results) {
      writeClientResult(db, {
        runId: opened.runId,
        environment: 'sandbox',
        clientId: r.clientId,
        service: 'MTD-VAT',
        outcome: r.outcome,
        errorCode: r.errorCode ?? null,
        calls: 3,
        obligationsSeen: 2,
        counts: { added: 0, closed: 0, moved: 0, reversioned: 0, superseded: 0, removed: 0, flagged: 0, held: r.held ?? 0 }
      })
    }
    closeRun(db, opened.runId, { outcome, stopReason, totals: { ...noTotals(), clientsDue: 2, clientsDone: 2, ...totals } }, new Date(clock + 60_000))
    return opened.runId
  }
  const at = (): Date => new Date(clock + 120_000)
  const finishedAt = (): string => new Date(clock + 60_000).toISOString()

  beforeEach(() => {
    clock = Date.parse('2026-11-09T08:00:00.000Z')
    clients = [addClient(db, { name: 'Acme Trading Ltd' }), addClient(db, { name: 'Beta Builders Ltd' })]
  })

  it('tells managers of each finished look once, on its finish time: info when nothing changed, the newer replacing the older', () => {
    const run = look('completed', {}, [
      { clientId: clients[0], outcome: 'unchanged' },
      { clientId: clients[1], outcome: 'unchanged' }
    ])
    expect(notifySyncRun(db, run, at())).toEqual({ finished: true, held: 0, closed: 0 })
    expect(rowsOf(SYNC_FINISHED_KIND)).toEqual([
      {
        audience: 'managers',
        recipient_id: null,
        severity: 'info',
        title: 'HMRC sync done: 2 clients, 0 changes',
        body: 'Synced 2 of 2 clients (in the sandbox); nothing changed.',
        subject_key: 'hmrc.syncFinished:sandbox',
        dedupe_key: `hmrc.syncFinished:sandbox:${finishedAt()}`,
        client_id: null,
        route: 'settings',
        route_params: JSON.stringify({ section: 'hmrc' }),
        done_reason: null
      }
    ])
    expect(notifySyncRun(db, run, at())).toEqual({ finished: false, held: 0, closed: 0 })

    // Changes and flags: a warning, and the earlier notice is replaced.
    const next = look('completed', { added: 3, closed: 2, moved: 1, flagged: 1 })
    expect(notifySyncRun(db, next, at())).toEqual({ finished: true, held: 0, closed: 1 })
    const rows = rowsOf(SYNC_FINISHED_KIND)
    expect(rows.map((n) => n.done_reason)).toEqual(['expired', null])
    expect(rows[1]).toMatchObject({
      severity: 'warning',
      title: 'HMRC sync done: 2 clients, 6 changes, 1 to look at',
      body: 'Synced 2 of 2 clients (in the sandbox); 3 added, 2 closed as received, 1 moved, 1 need a look.'
    })
    // Changes without flags are info; a client HMRC's answer failed for is a warning.
    expect(notifySyncRun(db, look('completed', { added: 1 }), at())).toMatchObject({ finished: true })
    expect(rowsOf(SYNC_FINISHED_KIND)[2].severity).toBe('info')
    expect(notifySyncRun(db, look('completed', {}, [{ clientId: clients[0], outcome: 'failed' }]), at())).toMatchObject({ finished: true })
    expect(rowsOf(SYNC_FINISHED_KIND)[3]).toMatchObject({ severity: 'warning', body: 'Synced 2 of 2 clients (in the sandbox); 1 client not read.' })
  })

  it('says nothing for a completed look with no client due, or a look still running', () => {
    expect(notifySyncRun(db, look('completed', { clientsDue: 0, clientsDone: 0 }), at())).toEqual({ finished: false, held: 0, closed: 0 })
    const running = openRun(db, { environment: 'sandbox', trigger: 'daily', pcName: 'PC-1', appVersion: '1.0.0', now: new Date(clock + 7_200_000) })!
    expect(notifySyncRun(db, running.runId, at())).toEqual({ finished: false, held: 0, closed: 0 })
    expect(notifySyncRun(db, 9999, at())).toEqual({ finished: false, held: 0, closed: 0 })
    expect(rowsOf(SYNC_FINISHED_KIND)).toEqual([])
  })

  it('a look that stopped is danger, with why', () => {
    notifySyncRun(db, look('stopped', { clientsDone: 1 }, [], 'call_limit'), at())
    expect(rowsOf(SYNC_FINISHED_KIND)[0]).toMatchObject({
      severity: 'danger',
      title: 'The HMRC sync stopped',
      body: 'The look at HMRC stopped because it reached its 600 calls. Synced 1 of 2 clients (in the sandbox); nothing changed. The clients not reached stay due for the next look.'
    })
  })

  it('a held look tells partners and managers; the next good look completes the held notice', () => {
    const held = look('held', { held: 130 }, [
      { clientId: clients[0], outcome: 'held', held: 70, errorCode: RUN_HELD_STEPS_CODE },
      { clientId: clients[1], outcome: 'held', held: 60, errorCode: RUN_HELD_STEPS_CODE }
    ])
    expect(notifySyncRun(db, held, at())).toEqual({ finished: true, held: 1, closed: 0 })
    expect(rowsOf(SYNC_FINISHED_KIND)[0]).toMatchObject({ severity: 'danger', title: 'The HMRC sync held changes for a partner' })
    expect(rowsOf(CHANGES_HELD_KIND)).toEqual([
      {
        audience: 'partners',
        recipient_id: null,
        severity: 'danger',
        title: 'The HMRC sync held its changes for a partner',
        body: expect.stringContaining('more deadlines than the breaker allows (over 100, or over a fifth of the open VAT returns) for 2 clients, so nothing changed for anyone.'),
        subject_key: `hmrc.changesHeld:sandbox:run:${held}`,
        dedupe_key: `hmrc.changesHeld:sandbox:run:${held}`,
        client_id: null,
        route: 'settings',
        route_params: JSON.stringify({ section: 'hmrc' }),
        done_reason: null
      }
    ])
    expect(notifySyncRun(db, held, at())).toEqual({ finished: false, held: 0, closed: 0 })
    // A stopped look is not a good one; a completed look is.
    notifySyncRun(db, look('stopped', {}, [], 'time_limit'), at())
    expect(openKeys(CHANGES_HELD_KIND)).toHaveLength(1)
    expect(notifySyncRun(db, look('completed'), at()).closed).toBe(2)
    expect(openKeys(CHANGES_HELD_KIND)).toEqual([])
  })

  it('a look held by the clients’ share names the clients’ share, not the deadlines (P8.65w)', () => {
    const held = look('held', { held: 2 }, [
      { clientId: clients[0], outcome: 'held', held: 1, errorCode: RUN_HELD_CLIENTS_CODE },
      { clientId: clients[1], outcome: 'held', held: 1, errorCode: RUN_HELD_CLIENTS_CODE }
    ])
    expect(notifySyncRun(db, held, at())).toEqual({ finished: true, held: 1, closed: 0 })
    const [notice] = rowsOf(CHANGES_HELD_KIND)
    expect(notice.body).toContain('would have held changes for more clients than the breaker allows (over a fifth of the clients looked at, and at least 5) for 2 clients, so nothing changed for anyone.')
    expect(notice.body).not.toContain('more deadlines')
  })

  it('a client the breaker held tells partners once per look, until nothing of it is held', () => {
    const issue = `hmrc:${clients[0]}:held:41`
    raiseIssue(db, { dedupeKey: issue, source: 'hmrc', kind: 'hmrc_change_held', severity: 'warning', title: 'Held.', clientId: clients[0], entity: 'deadline', entityId: 41 }, at())
    const run = look('completed', { held: 2 }, [
      { clientId: clients[0], outcome: 'applied', held: 2 },
      { clientId: clients[1], outcome: 'applied' }
    ])
    expect(notifySyncRun(db, run, at())).toEqual({ finished: true, held: 1, closed: 0 })
    expect(rowsOf(SYNC_FINISHED_KIND)[0].severity).toBe('danger')
    expect(rowsOf(CHANGES_HELD_KIND)).toEqual([
      {
        audience: 'partners',
        recipient_id: null,
        severity: 'warning',
        title: 'Acme Trading Ltd: HMRC changes held for a partner',
        body: 'HMRC’s answers (in the sandbox) would make 2 changes to Acme Trading Ltd’s deadlines that the breaker holds for a partner. Accept or reject them on the client’s deadlines; nothing else of the client’s waits.',
        subject_key: `hmrc.changesHeld:sandbox:client:${clients[0]}`,
        dedupe_key: `hmrc.changesHeld:sandbox:client:${clients[0]}:run:${run}`,
        client_id: clients[0],
        route: 'clientFile',
        route_params: JSON.stringify({ clientId: clients[0], tab: 'deadlines' }),
        done_reason: null
      }
    ])
    // Still held at the next look: the notice stays.
    expect(notifySyncRun(db, look('completed'), at()).closed).toBe(1) // only the run-finished notice it replaces
    expect(openKeys(CHANGES_HELD_KIND)).toHaveLength(1)
    // A partner accepted it: the next look completes the notice.
    resolveIssue(db, issue, 1, at())
    notifySyncRun(db, look('completed'), at())
    expect(openKeys(CHANGES_HELD_KIND)).toEqual([])
  })
})

describe('hmrc.stale', () => {
  const fresh: Staleness = { lastCompletedAt: '2026-11-05T09:00:00.000Z', runWorkingDays: 0, runStale: false, fed: 20, amber: [], manyAmber: false, needsReconnect: false, stale: false }
  const behind: Staleness = { ...fresh, runWorkingDays: 2, runStale: true, amber: [1, 2, 3], manyAmber: true, stale: true }
  const day = (d: string): Date => new Date(`${d}T12:00:00.000Z`)

  it('tells managers at the §29.8 thresholds once a day; it completes itself after the next good look or when no longer stale', () => {
    expect(notifyStale(db, 'production', fresh, day('2026-11-09'))).toBe(false)
    expect(notifyStale(db, 'production', behind, day('2026-11-09'))).toBe(true)
    expect(rowsOf(STALE_KIND)).toEqual([
      {
        audience: 'managers',
        recipient_id: null,
        severity: 'warning',
        title: 'HMRC’s figures are out of date',
        body: 'The HMRC sync is behind: the last completed look was 2 working days ago (at 09:00 on 5 Nov 2026); 3 of 20 VAT clients have not been synced for more than 2 working days. Deadlines from HMRC may be out of date until a look completes; Settings → HMRC shows why.',
        subject_key: 'hmrc.stale:production',
        dedupe_key: 'hmrc.stale:production:2026-11-09',
        client_id: null,
        route: 'settings',
        route_params: JSON.stringify({ section: 'hmrc' }),
        done_reason: null
      }
    ])
    // The same day: nothing more, even after a good look completed the alarm.
    expect(notifyStale(db, 'production', behind, day('2026-11-09'))).toBe(false)
    expect(notifyStale(db, 'production', behind, day('2026-11-09'), { goodLook: true })).toBe(false)
    expect(openKeys(STALE_KIND)).toEqual([])
    // Still behind the next day: raised again.
    expect(notifyStale(db, 'production', behind, day('2026-11-10'))).toBe(true)
    expect(notifyStale(db, 'production', behind, day('2026-11-11'))).toBe(true)
    expect(rowsOf(STALE_KIND).map((n) => n.done_reason)).toEqual(['dealt_with', 'expired', null])
    // No longer stale: done.
    expect(notifyStale(db, 'production', fresh, day('2026-11-11'))).toBe(false)
    expect(openKeys(STALE_KIND)).toEqual([])
  })

  it('names a connection needing reconnecting, and a sync that never completed', () => {
    notifyStale(db, 'sandbox', { ...fresh, lastCompletedAt: null, runWorkingDays: 3, runStale: true, needsReconnect: true, stale: true }, day('2026-11-09'))
    expect(rowsOf(STALE_KIND)[0].body).toBe(
      'The HMRC sync is behind (in the sandbox): no look has completed in 3 working days; the HMRC connection needs reconnecting. Deadlines from HMRC may be out of date until a look completes; Settings → HMRC shows why.'
    )
  })
})

describe('hmrc.stillOpen', () => {
  const STAFF = 3
  let clientId: number
  const at = new Date('2026-11-09T09:05:00.000Z')

  function deadline(d: { periodEnd: string; status?: 'open' | 'filed'; historic?: boolean; doneOn?: string }): number {
    return Number(
      db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, status, historic, done_on, done_at, assignee_id, created_at, updated_at)
           VALUES (?, 'vat_return', ?, '2026-12-07', 'HMRC', ?, ?, ?, ?, ?, '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')`
        )
        .run(clientId, d.periodEnd, d.status ?? 'open', d.historic ? 1 : 0, d.doneOn ?? null, d.status === 'filed' ? '2026-11-02T10:00:00.000Z' : null, STAFF).lastInsertRowid
    )
  }
  const flag = (id: number): string => {
    const key = `hmrc:${clientId}:hmrc_still_open:${id}`
    raiseIssue(db, { dedupeKey: key, source: 'hmrc', kind: 'hmrc_still_open', severity: 'warning', title: 'Still open.', clientId, entity: 'deadline', entityId: id }, at)
    return key
  }

  beforeEach(() => {
    clientId = addClient(db, { name: 'Acme Trading Ltd', assignedTo: STAFF })
  })

  it('a row filed here that HMRC still shows open after the grace tells the assignee once; it completes when the flag resolves', () => {
    const id = deadline({ periodEnd: '2026-08-31', status: 'filed', doneOn: '2026-10-02' })
    expect(notifyStillOpen(db, 'production', clientId, new Set(), at)).toEqual({ raised: 0, closed: 0 })
    const key = flag(id)
    expect(notifyStillOpen(db, 'production', clientId, new Set(), at)).toEqual({ raised: 1, closed: 0 })
    expect(rowsOf(STILL_OPEN_KIND)).toEqual([
      {
        audience: null,
        recipient_id: STAFF,
        severity: 'warning',
        title: 'Acme Trading Ltd: HMRC still shows a return outstanding',
        body: 'The VAT return for the period ending 31 Aug 2026 is marked filed here on 2 Oct 2026, but HMRC still shows it outstanding (as at 09:05 on 9 Nov 2026). Check the submission.',
        subject_key: `hmrc.stillOpen:production:${clientId}:${id}`,
        dedupe_key: `hmrc.stillOpen:production:${clientId}:${id}:filed`,
        client_id: clientId,
        route: 'clientFile',
        route_params: JSON.stringify({ clientId, tab: 'deadlines' }),
        done_reason: null
      }
    ])
    // Once per deadline: again, and after it was dealt with, nothing new.
    expect(notifyStillOpen(db, 'production', clientId, new Set(), at)).toEqual({ raised: 0, closed: 0 })
    completeSubject(db, `hmrc.stillOpen:production:${clientId}:${id}`, at)
    expect(notifyStillOpen(db, 'production', clientId, new Set(), at)).toEqual({ raised: 0, closed: 0 })
    db.prepare('UPDATE notifications SET done_at = NULL, done_reason = NULL WHERE kind = ?').run(STILL_OPEN_KIND)
    // HMRC shows it received: the flag resolves, and the notice completes.
    resolveIssue(db, key, null, at)
    expect(notifyStillOpen(db, 'production', clientId, new Set(), at)).toEqual({ raised: 0, closed: 1 })
    expect(openKeys(STILL_OPEN_KIND)).toEqual([])
  })

  it('a row an adopt or rekey brought back from history tells the assignee once; it completes when the row is no longer open', () => {
    const back = deadline({ periodEnd: '2026-07-31', historic: true })
    const still = deadline({ periodEnd: '2026-04-30', historic: true })
    deadline({ periodEnd: '2026-10-31' })
    const before = historicOpenDeadlines(db, clientId)
    expect([...before].sort()).toEqual([back, still].sort())
    // The plan cleared one row's historic flag.
    db.prepare('UPDATE deadlines SET historic = 0 WHERE id = ?').run(back)
    expect(notifyStillOpen(db, 'production', clientId, before, at)).toEqual({ raised: 1, closed: 0 })
    expect(rowsOf(STILL_OPEN_KIND)).toEqual([
      expect.objectContaining({
        recipient_id: STAFF,
        title: 'Acme Trading Ltd: a return is back on the worklist',
        body: 'HMRC shows the VAT return for the period ending 31 Jul 2026 outstanding (as at 09:05 on 9 Nov 2026), so it is back on the worklist from history.',
        dedupe_key: `hmrc.stillOpen:production:${clientId}:${back}:back`
      })
    ])
    expect(notifyStillOpen(db, 'production', clientId, before, at)).toEqual({ raised: 0, closed: 0 })
    // Filed: the notice is done.
    db.prepare("UPDATE deadlines SET status = 'filed', done_on = '2026-11-09', done_at = ? WHERE id = ?").run(at.toISOString(), back)
    expect(notifyStillOpen(db, 'production', clientId, new Set(), at)).toEqual({ raised: 0, closed: 1 })
  })

  it('goes to managers when nobody looks after the client', () => {
    db.prepare('UPDATE clients SET assigned_to = NULL WHERE id = ?').run(clientId)
    flag(deadline({ periodEnd: '2026-08-31', status: 'filed', doneOn: '2026-10-02' }))
    notifyStillOpen(db, 'sandbox', clientId, new Set(), at)
    expect(rowsOf(STILL_OPEN_KIND)[0]).toMatchObject({ audience: 'managers', recipient_id: null, body: expect.stringContaining('(as at 09:05 on 9 Nov 2026, in the sandbox)') })
  })
})

describe('notifyLookEnded', () => {
  const stale: Staleness = { lastCompletedAt: null, runWorkingDays: 2, runStale: false, fed: 0, amber: [], manyAmber: false, needsReconnect: true, stale: true }

  it('after a refused look tells of the reconnect and the staleness; a completed look then completes both and reports itself', () => {
    markNeedsReconnect(db, connectionId, now())
    notifyLookEnded(db, 'sandbox', null, stale, now())
    expect(openKeys(RECONNECT_KIND)).toHaveLength(1)
    expect(openKeys(STALE_KIND)).toHaveLength(1)
    expect(rowsOf(SYNC_FINISHED_KIND)).toEqual([])

    const later = new Date('2026-11-08T12:00:00.000Z')
    saveConnection(db, { environment: 'sandbox', arn: 'AARN1234567', scopes: ['read:vat'], refreshToken: 'rt-1', grantedAt: later, connectedBy: 1 })
    const run = openRun(db, { environment: 'sandbox', trigger: 'reconnect', pcName: 'PC-1', appVersion: '1.0.0', now: later })!.runId
    closeRun(db, run, { outcome: 'completed', totals: { ...noTotals(), clientsDue: 4, clientsDone: 4 } }, later)
    notifyLookEnded(db, 'sandbox', run, { ...stale, lastCompletedAt: later.toISOString(), runWorkingDays: 0, needsReconnect: false, stale: false }, later)
    expect(openKeys(RECONNECT_KIND)).toEqual([])
    expect(openKeys(STALE_KIND)).toEqual([])
    expect(rowsOf(SYNC_FINISHED_KIND)).toEqual([expect.objectContaining({ title: 'HMRC sync done: 4 clients, 0 changes', severity: 'info' })])
  })
})

describe('hmrc.insolvent (P8.65n; 07 §27.4)', () => {
  const DAY = 86_400_000
  let clock: number
  const at = (): Date => new Date(clock)
  const insolventError = new HmrcCallError('failed', 'HMRC refused the request.', { hmrc: new HmrcError({ status: 403, code: 'RULE_INSOLVENT_TRADER' }) })

  /** HMRC as a fake fetch: the obligations answered, refused as an insolvent trader, or held for no VAT record (a 404, *nothing held*). */
  const hmrc =
    (obligations: 'ok' | 'insolvent' | 'not_found') =>
    async (r: SyncRequest): Promise<SyncResponse> => {
      clock += 200
      switch (r.endpoint) {
        case OBLIGATIONS_PATH:
          if (obligations === 'insolvent') throw insolventError
          if (obligations === 'not_found') return { body: 'null' }
          return { body: JSON.stringify({ obligations: [{ periodKey: '26A4', start: '2026-08-01', end: '2026-10-31', due: '2026-12-07', status: 'O' }] }) }
        case LIABILITIES_PATH:
          return { body: JSON.stringify({ liabilities: [] }) }
        case PAYMENTS_PATH:
          return { body: JSON.stringify({ payments: [] }) }
        case PENALTIES_PATH:
          return { body: '{}' }
        case INFORMATION_PATH:
          return { body: 'null' }
      }
    }
  const look = (obligations: 'ok' | 'insolvent' | 'not_found', trigger: 'startup' | 'daily' = 'daily'): Promise<unknown> =>
    runLook(
      { db, environment: 'sandbox', fetch: hmrc(obligations), now: at, sleep: async (ms) => void (clock += ms), every: () => ({ stop: () => undefined }), pcName: 'PC-1', appVersion: '1.0.0' } satisfies SyncDeps,
      { trigger }
    )
  const told = (): Array<Record<string, unknown>> =>
    db.prepare('SELECT audience, recipient_id, kind, severity, title, body, subject_key, client_id, route, route_params FROM notifications WHERE kind = ? ORDER BY id').all(INSOLVENT_KIND) as Array<
      Record<string, unknown>
    >
  const state = (id: number): string => (db.prepare("SELECT state FROM hmrc_relationships WHERE client_id = ? AND service = 'MTD-VAT'").get(id) as { state: string }).state

  let a: number
  beforeEach(() => {
    clock = Date.parse('2026-11-09T10:00:00Z')
    a = addClient(db, { code: 'V001', name: 'Insolvent Trading Ltd' })
    db.prepare("UPDATE clients SET vat_number = 'GB100000001', assigned_to = NULL WHERE id = ?").run(a)
    db.prepare(
      "INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?)"
    ).run(a, connectionId, 'a'.repeat(64), at().toISOString())
  })

  it('an insolvent refusal tells managers once, with the client’s route and 07 §27.4’s words; a second look and the 30-day recheck tell nobody again', async () => {
    await look('insolvent', 'startup')
    expect(state(a)).toBe('insolvent')
    expect(told()).toEqual([
      {
        audience: 'managers',
        recipient_id: null,
        kind: INSOLVENT_KIND,
        severity: 'danger',
        title: 'HMRC: insolvent trader',
        body: "Insolvent Trading Ltd: HMRC refused this client's VAT obligations as an insolvent trader. Deadlines stay; an insolvency practitioner may now file. (Seen in the sandbox.)",
        subject_key: insolventSubject('sandbox', a),
        client_id: a,
        route: 'clientFile',
        route_params: JSON.stringify({ clientId: a, tab: 'hmrc' })
      }
    ])
    // No VRN, period key or body.
    expect(JSON.stringify(told())).not.toMatch(/GB100000001|100000001|26A4|RULE_INSOLVENT_TRADER/)

    // A person's refresh the next day, still refused: nobody is told again.
    clock += DAY
    await runLook(
      { db, environment: 'sandbox', fetch: hmrc('insolvent'), now: at, sleep: async (ms) => void (clock += ms), every: () => ({ stop: () => undefined }), pcName: 'PC-1', appVersion: '1.0.0' },
      { trigger: 'manual_client', only: [a] }
    )
    expect(told()).toHaveLength(1)

    // The 30-day recheck, still refused: nobody is told again.
    clock += 31 * DAY
    await look('insolvent')
    expect(state(a)).toBe('insolvent')
    expect(told()).toHaveLength(1)
  })

  it('ok, then insolvent again, tells managers again', async () => {
    await look('insolvent', 'startup')
    clock += 31 * DAY
    await look('ok')
    expect(state(a)).toBe('ok')
    expect(told()).toHaveLength(1)
    clock += DAY
    await look('insolvent')
    expect(state(a)).toBe('insolvent')
    expect(told()).toHaveLength(2)
    expect(new Set(db.prepare('SELECT dedupe_key FROM notifications WHERE kind = ?').all(INSOLVENT_KIND).map((r) => (r as { dedupe_key: string }).dedupe_key)).size).toBe(2)
  })

  it('a 404 (no VAT record) tells nobody', async () => {
    await look('not_found', 'startup')
    expect(state(a)).toBe('not_found')
    expect(told()).toEqual([])
  })

  it('notifyInsolvent tells nobody of a client that is not insolvent, or does not exist', () => {
    expect(notifyInsolvent(db, 'sandbox', a, at())).toBe(false)
    expect(notifyInsolvent(db, 'sandbox', a + 999, at())).toBe(false)
    db.prepare("UPDATE hmrc_relationships SET state = 'insolvent', state_since = ? WHERE client_id = ?").run(at().toISOString(), a)
    expect(notifyInsolvent(db, 'production', a, at())).toBe(false)
    expect(notifyInsolvent(db, 'sandbox', a, at())).toBe(true)
    expect(notifyInsolvent(db, 'sandbox', a, at())).toBe(false)
    expect(insolventWords('X Ltd', 'production').body).toBe(
      "X Ltd: HMRC refused this client's VAT obligations as an insolvent trader. Deadlines stay; an insolvency practitioner may now file."
    )
  })
})
