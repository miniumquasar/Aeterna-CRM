/**
 * The Self Assessment Individual Details 2.0 and Business Details 2.0
 * clients (P8.77) on HmrcClient. A fake HTTP layer replays HMRC's answers:
 * the fixtures follow the examples in HMRC's documentation for both APIs
 * (codes and shapes as HMRC gives them, every identifier made up). The
 * fraud headers come from a fake header set and the tokens from fakes.
 * Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import {
  BUSINESS_LIST_PATH,
  BUSINESS_PATH,
  getBusiness,
  getBusinesses,
  listBusinesses,
  readBusiness,
  readLatency
} from '../../../../src/main/integrations/hmrc/apis/itsa/business-details'
import {
  ITSA_STATUS_PATH,
  ItsaAnswerError,
  getItsaStatus,
  incomeTaxAvailableIn,
  type ItsaTarget
} from '../../../../src/main/integrations/hmrc/apis/itsa/individual-details'
import { PRODUCTION_SUBSCRIBED_TO_INCOME_TAX } from '../../../../src/main/integrations/hmrc/config'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcClient } from '../../../../src/main/integrations/hmrc/http/client'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcRequestInit, HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import { createTestDb } from '../../../helpers/db'

const NINO = 'TC663795B'
const BASE = 'https://test-api.service.hmrc.gov.uk'
const SE = 'XAIS12345678910'
const UKP = 'XPIS12345678911'

interface Sent {
  url: string
  init: HmrcRequestInit
}
type Reply = { status: number; body?: unknown; headers?: Record<string, string> }

const err = (status: number, code: string, message = 'HMRC says no', errors?: Array<{ code: string; message: string; path?: string }>): Reply => ({ status, body: { code, message, ...(errors ? { errors } : {}) } })

const FIX = {
  status: {
    status: 200,
    body: {
      itsaStatuses: [
        {
          taxYear: '2026-27',
          itsaStatusDetails: [{ submittedOn: '2026-05-01T10:19:00.303Z', status: 'MTD Mandated', statusReason: 'Sign up - return available', businessIncome2YearsPrior: 60123.45 }]
        },
        { taxYear: '2027-28', itsaStatusDetails: [{ submittedOn: '2026-10-01T09:00:00.000Z', status: 'MTD Voluntary', statusReason: 'Sign up - no return available' }] },
        { taxYear: '2028-29', itsaStatusDetails: [] }
      ]
    }
  },
  list: {
    status: 200,
    body: {
      listOfBusinesses: [
        { typeOfBusiness: 'self-employment', businessId: SE, tradingName: 'RCDTS', links: [{ href: `/individuals/business/details/${NINO}/${SE}`, method: 'GET', rel: 'retrieve-business-details' }] },
        { typeOfBusiness: 'uk-property', businessId: UKP }
      ]
    }
  },
  se: {
    status: 200,
    body: {
      businessId: SE,
      typeOfBusiness: 'self-employment',
      tradingName: 'RCDTS',
      accountingPeriods: [{ start: '2026-04-06', end: '2027-04-05' }],
      accountingType: 'ACCRUALS',
      commencementDate: '2026-04-06',
      latencyDetails: { latencyEndDate: '2028-04-05', taxYear1: '2026-27', latencyIndicator1: 'A', taxYear2: '2027-28', latencyIndicator2: 'Q' },
      yearOfMigration: '2026',
      quarterlyTypeChoice: { quarterlyPeriodType: 'calendar', taxYearOfChoice: '2026-27' }
    }
  },
  ukp: {
    status: 200,
    body: { businessId: UKP, typeOfBusiness: 'uk-property', accountingType: 'CASH', commencementDate: '2019-01-01', cessationDate: '2026-12-31' }
  },
  notEnrolled: err(403, 'CLIENT_NOT_MTD_ENROLLED', 'The client is not enrolled for MTD ITSA'),
  notFound: err(404, 'MATCHING_RESOURCE_NOT_FOUND', 'Matching resource not found'),
  notAuthorised: err(403, 'CLIENT_OR_AGENT_NOT_AUTHORISED', 'The client or agent is not authorised'),
  badNino: err(400, 'FORMAT_NINO', 'The provided NINO is invalid')
} as const

let db: Db
let clock: number
let sent: Sent[]
let replies: Reply[]
let target: ItsaTarget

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

function client(): HmrcClient {
  return new HmrcClient({
    db,
    environment: 'sandbox',
    userTokens: { accessToken: async () => 'user-token', forget: () => undefined },
    applicationTokens: { get: async () => ({ accessToken: 'app' }), forget: () => undefined },
    limiter: { acquire: async () => undefined, pauseFor: () => undefined },
    headerSet,
    request,
    now,
    sleep: async (ms) => void (clock += ms),
    random: () => 0,
    deprecationNotice: () => undefined
  })
}

const logRows = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM hmrc_api_log ORDER BY id').all() as Array<Record<string, unknown>>
const urlOf = (s: Sent): URL => new URL(s.url)

beforeEach(() => {
  db = createTestDb().db
  clock = Date.parse('2026-11-09T10:00:00.000Z')
  sent = []
  replies = []
  target = { connectionId: saveConnection(db, { environment: 'sandbox', arn: 'AARN9999999', scopes: ['read:self-assessment'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id, nino: 'tc 66 37 95 b' }
})

describe('every endpoint', () => {
  it('goes with version 2.0 pinned, the connection’s token and the fraud headers; the NINO is in the path only and never logged', async () => {
    replies.push(FIX.status, FIX.list, FIX.se)
    const c = client()
    await getItsaStatus(c, target, {}, { now })
    await listBusinesses(c, target)
    await getBusiness(c, target, SE)
    expect(sent).toHaveLength(3)
    for (const s of sent) {
      expect(s.init.headers).toMatchObject({ Accept: 'application/vnd.hmrc.2.0+json', Authorization: 'Bearer user-token', 'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT' })
      expect(s.init.method).toBe('GET')
      expect(s.init.body ?? null).toBeNull()
      expect(urlOf(s).pathname).toContain(`/${NINO}`)
      expect(urlOf(s).search).not.toContain(NINO)
    }
    expect(urlOf(sent[0]).pathname).toBe(`/individuals/person/itsa-status/${NINO}/2026-27`)
    expect(urlOf(sent[1]).pathname).toBe(`/individuals/business/details/${NINO}/list`)
    expect(urlOf(sent[2]).pathname).toBe(`/individuals/business/details/${NINO}/${SE}`)
    expect(sent.every((s) => s.url.startsWith(BASE))).toBe(true)
    expect(logRows().map((r) => [r.api, r.api_version, r.method, r.path_template])).toEqual([
      ['self-assessment-individual-details', '2.0', 'GET', ITSA_STATUS_PATH],
      ['business-details', '2.0', 'GET', BUSINESS_LIST_PATH],
      ['business-details', '2.0', 'GET', BUSINESS_PATH]
    ])
    const log = JSON.stringify(logRows())
    for (const secret of [NINO, SE]) expect(log).not.toContain(secret)
  })

  it('refuses a missing or malformed NINO, a bad tax year or a bad business id before anything is sent', async () => {
    await expect(getItsaStatus(client(), { ...target, nino: '' })).rejects.toThrow(/no National Insurance number/)
    await expect(listBusinesses(client(), { ...target, nino: 'QQ123456Z' })).rejects.toThrow(/two letters, six digits/)
    await expect(getItsaStatus(client(), target, { taxYear: '2026-28' })).rejects.toThrow(/2026-27/)
    await expect(getBusiness(client(), target, '../list')).rejects.toThrow(/business id/)
    expect(sent).toHaveLength(0)
  })

  it('is used in production only once access is confirmed (OD-31)', async () => {
    expect(incomeTaxAvailableIn('sandbox')).toBe(true)
    expect(incomeTaxAvailableIn('production')).toBe(PRODUCTION_SUBSCRIBED_TO_INCOME_TAX)
    expect(incomeTaxAvailableIn('production', false)).toBe(false)
    expect(incomeTaxAvailableIn('production', true)).toBe(true)
    await expect(getItsaStatus(client(), target, {}, { environment: 'production', productionSubscribed: false })).rejects.toThrow(/only after HMRC confirms access/)
    await expect(getBusinesses(client(), target, { environment: 'production', productionSubscribed: false })).rejects.toThrow(/only after HMRC confirms access/)
    expect(sent).toHaveLength(0)
    replies.push(FIX.status)
    await expect(getItsaStatus(client(), target, {}, { environment: 'sandbox', now })).resolves.toMatchObject({ kind: 'statuses' })
  })
})

describe('Individual Details: the Income Tax status', () => {
  it('reads this year and, with futureYears, the later years HMRC has set; a year with no details is left out', async () => {
    replies.push(FIX.status)
    const r = await getItsaStatus(client(), target, {}, { now })
    expect(Object.fromEntries(urlOf(sent[0]).searchParams)).toEqual({ futureYears: 'true', history: 'false' })
    expect(r).toEqual({
      kind: 'statuses',
      years: [
        { taxYear: '2026-27', status: 'mtd_mandated', statusReason: 'Sign up - return available', submittedOn: '2026-05-01T10:19:00.303Z', qualifyingIncomePence: 6_012_345 },
        { taxYear: '2027-28', status: 'mtd_voluntary', statusReason: 'Sign up - no return available', submittedOn: '2026-10-01T09:00:00.000Z', qualifyingIncomePence: null }
      ]
    })
  })

  it('this year is the tax year in London: on 5 April it is still the year before', async () => {
    clock = Date.parse('2027-04-05T22:30:00.000Z') // 23:30 in London, 5 April
    replies.push({ status: 200, body: { itsaStatuses: [] } })
    await getItsaStatus(client(), target, { futureYears: false }, { now })
    expect(urlOf(sent[0]).pathname.endsWith('/2026-27')).toBe(true)
    expect(urlOf(sent[0]).searchParams.get('futureYears')).toBe('false')
  })

  it('maps every documented status word, keeps the latest of several details, and drops years before the one asked for', async () => {
    const words = ['MTD Mandated', 'MTD Voluntary', 'Annual', 'MTD Exempt', 'Digitally Exempt', 'Dormant', 'No Status']
    const keys = ['mtd_mandated', 'mtd_voluntary', 'annual', 'mtd_exempt', 'digitally_exempt', 'dormant', 'no_status']
    const itsaStatuses = words.map((status, i) => ({ taxYear: `${2026 + i}-${String((27 + i) % 100).padStart(2, '0')}`, itsaStatusDetails: [{ submittedOn: '2026-05-01T00:00:00Z', status }] }))
    itsaStatuses.push({ taxYear: '2025-26', itsaStatusDetails: [{ submittedOn: '2025-05-01T00:00:00Z', status: 'Annual' }] })
    itsaStatuses[0].itsaStatusDetails.push({ submittedOn: '2026-06-01T00:00:00Z', status: 'Annual' })
    replies.push({ status: 200, body: { itsaStatuses } })
    const r = await getItsaStatus(client(), target, { taxYear: '2026-27' })
    expect(r.kind === 'statuses' && r.years.map((y) => y.status)).toEqual(['annual', ...keys.slice(1)])
  })

  it('CLIENT_NOT_MTD_ENROLLED comes back as a typed result, and HMRC’s 404 as no statuses', async () => {
    replies.push(FIX.notEnrolled, FIX.notFound)
    await expect(getItsaStatus(client(), target, {}, { now })).resolves.toEqual({ kind: 'not-enrolled' })
    await expect(getItsaStatus(client(), target, {}, { now })).resolves.toEqual({ kind: 'statuses', years: [] })
  })

  it('other refusals are the pipeline’s errors, unchanged', async () => {
    replies.push(FIX.notAuthorised, FIX.badNino)
    await expect(getItsaStatus(client(), target, {}, { now })).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'not-authorised' })
    await expect(getItsaStatus(client(), target, {}, { now })).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'failed' })
  })

  it('a status HMRC does not document, or a year with no tax year, is an answer error', async () => {
    replies.push({ status: 200, body: { itsaStatuses: [{ taxYear: '2026-27', itsaStatusDetails: [{ status: 'Latent' }] }] } }, { status: 200, body: { itsaStatuses: [{ itsaStatusDetails: [{ status: 'Annual' }] }] } })
    await expect(getItsaStatus(client(), target, {}, { now })).rejects.toBeInstanceOf(ItsaAnswerError)
    await expect(getItsaStatus(client(), target, {}, { now })).rejects.toBeInstanceOf(ItsaAnswerError)
  })

  it('sends a test scenario to the sandbox', async () => {
    replies.push(FIX.status)
    await getItsaStatus(client(), target, {}, { now, testScenario: 'STATEFUL' })
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Test-Scenario': 'STATEFUL' })
  })
})

describe('Business Details: the businesses', () => {
  it('lists the businesses, then reads each: id, trading name, start and end, quarterly type, latency, cash or accruals', async () => {
    replies.push(FIX.list, FIX.se, FIX.ukp)
    const r = await getBusinesses(client(), target, { kind: 'batch', runId: 7 })
    expect(sent.map((s) => urlOf(s).pathname)).toEqual([`/individuals/business/details/${NINO}/list`, `/individuals/business/details/${NINO}/${SE}`, `/individuals/business/details/${NINO}/${UKP}`])
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Client-Connection-Method': 'BATCH_PROCESS_DIRECT' })
    expect(r).toEqual({
      kind: 'businesses',
      businesses: [
        {
          businessId: SE,
          typeOfBusiness: 'self_employment',
          tradingName: 'RCDTS',
          commencementDate: '2026-04-06',
          cessationDate: null,
          accountingType: 'accruals',
          quarterlyPeriodType: 'calendar',
          quarterlyTypeTaxYear: '2026-27',
          latency: { endDate: '2028-04-05', taxYear1: '2026-27', indicator1: 'annual', taxYear2: '2027-28', indicator2: 'quarterly' }
        },
        {
          businessId: UKP,
          typeOfBusiness: 'uk_property',
          tradingName: null,
          commencementDate: '2019-01-01',
          cessationDate: '2026-12-31',
          accountingType: 'cash',
          quarterlyPeriodType: null,
          quarterlyTypeTaxYear: null,
          latency: null
        }
      ]
    })
    expect(JSON.stringify(r)).not.toContain(NINO)
  })

  it('CLIENT_NOT_MTD_ENROLLED is a typed result on the list and on a business’s read', async () => {
    replies.push(FIX.notEnrolled)
    await expect(getBusinesses(client(), target)).resolves.toEqual({ kind: 'not-enrolled' })
    replies.push(FIX.list, FIX.notEnrolled)
    await expect(getBusinesses(client(), target)).resolves.toEqual({ kind: 'not-enrolled' })
  })

  it('a 404 on the list is no businesses; a business gone since the list is left out', async () => {
    replies.push(FIX.notFound)
    await expect(getBusinesses(client(), target)).resolves.toEqual({ kind: 'businesses', businesses: [] })
    replies.push(FIX.list, FIX.notFound, FIX.ukp)
    const r = await getBusinesses(client(), target)
    expect(r.kind === 'businesses' && r.businesses.map((b) => b.businessId)).toEqual([UKP])
  })

  it('other refusals are the pipeline’s errors, unchanged', async () => {
    replies.push(FIX.notAuthorised)
    await expect(getBusinesses(client(), target)).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'not-authorised' })
  })

  it('a business with no id or an unknown type, or the wrong business, is an answer error', async () => {
    replies.push({ status: 200, body: { listOfBusinesses: [{ typeOfBusiness: 'partnership', businessId: SE }] } })
    await expect(listBusinesses(client(), target)).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push({ status: 200, body: { ...FIX.ukp.body } })
    await expect(getBusiness(client(), target, SE)).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push({ status: 200, body: { listOfBusinesses: 'none' } })
    await expect(listBusinesses(client(), target)).rejects.toBeInstanceOf(ItsaAnswerError)
  })

  it('reads latency whole or not at all, and fills the type from the list when the read leaves it out', () => {
    expect(readLatency({ latencyEndDate: '2028-04-05', taxYear1: '2026-27', latencyIndicator1: 'A', taxYear2: '2027-28' })).toBeNull()
    expect(readLatency({ latencyEndDate: '2028-04-05', taxYear1: '2026-27', latencyIndicator1: 'X', taxYear2: '2027-28', latencyIndicator2: 'Q' })).toBeNull()
    const b = readBusiness({ businessId: UKP, quarterlyTypeChoice: { quarterlyPeriodType: 'standard', taxYearOfChoice: '2026-27' } }, { businessId: UKP, typeOfBusiness: 'uk_property', tradingName: null })
    expect(b).toMatchObject({ typeOfBusiness: 'uk_property', quarterlyPeriodType: 'standard', quarterlyTypeTaxYear: '2026-27', accountingType: null })
    expect(() => readBusiness({ businessId: SE, typeOfBusiness: 'self-employment', commencementDate: '2026-04-06', cessationDate: '2026-01-01' })).toThrow(ItsaAnswerError)
  })
})
