/**
 * `hmrc.deprecation` (P8.11a; 07 §28, §30.6): a captured `Deprecation` or
 * `Sunset` header tells partners once per API version. A fake HTTP layer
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
import {
  DEPRECATION_KIND,
  HMRC_API_NAMES,
  deprecationKey,
  deprecationWords,
  headerDate,
  notifyDeprecation
} from '../../../../src/main/integrations/hmrc/notices'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import { createTestDb } from '../../../helpers/db'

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
