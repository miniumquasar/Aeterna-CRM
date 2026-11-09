/**
 * The Obligations 3.0 and Individual Calculations 8.0 clients (P8.78) on
 * HmrcClient. A fake HTTP layer replays HMRC's answers: the fixtures follow
 * the examples in HMRC's documentation for both APIs (codes and shapes as
 * HMRC gives them, every identifier made up). The fraud headers come from a
 * fake header set and the tokens from fakes. Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import {
  CALCULATIONS_PATH,
  CALCULATION_PATH,
  assertVersion8,
  getCalculation,
  getLatestInYearCalculation,
  listCalculations
} from '../../../../src/main/integrations/hmrc/apis/itsa/calculations'
import { ItsaAnswerError, type ItsaTarget } from '../../../../src/main/integrations/hmrc/apis/itsa/individual-details'
import {
  OBLIGATIONS_MAX_DAYS,
  QUARTERLY_OBLIGATIONS_PATH,
  TAX_RETURN_OBLIGATIONS_PATH,
  getQuarterlyObligations,
  getTaxReturnObligation,
  getYearObligations
} from '../../../../src/main/integrations/hmrc/apis/itsa/obligations'
import { HMRC_APIS, acceptHeader } from '../../../../src/main/integrations/hmrc/config'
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
const CALC_1 = 'f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c'
const CALC_2 = '717f3a7a-db8e-11e9-8a34-2a2ae2dbcce4'

interface Sent {
  url: string
  init: HmrcRequestInit
}
type Reply = { status: number; body?: unknown; headers?: Record<string, string> }

const err = (status: number, code: string, message = 'HMRC says no'): Reply => ({ status, body: { code, message } })

const calcEntry = (calculationId: string, calculationType: string, calculationTimestamp: string, extra: Record<string, unknown> = {}) => ({
  calculationId,
  calculationTimestamp,
  calculationType,
  requestedBy: 'customer',
  calculationOutcome: 'PROCESSED',
  ...extra
})

const FIX = {
  quarterly: {
    status: 200,
    body: {
      obligations: [
        {
          typeOfBusiness: 'self-employment',
          businessId: SE,
          obligationDetails: [
            { periodStartDate: '2026-04-06', periodEndDate: '2026-07-05', dueDate: '2026-08-07', receivedDate: '2026-08-01', status: 'fulfilled' },
            { periodStartDate: '2026-07-06', periodEndDate: '2026-10-05', dueDate: '2026-11-07', status: 'open' }
          ]
        },
        {
          typeOfBusiness: 'uk-property',
          businessId: UKP,
          obligationDetails: [{ periodStartDate: '2026-04-01', periodEndDate: '2026-06-30', dueDate: '2026-08-07', status: 'Open' }]
        }
      ]
    }
  },
  taxReturn: {
    status: 200,
    body: { obligations: [{ periodStartDate: '2026-04-06', periodEndDate: '2027-04-05', dueDate: '2028-01-31', status: 'open' }] }
  },
  taxReturnFiled: {
    status: 200,
    body: { obligations: [{ periodStartDate: '2025-04-06', periodEndDate: '2026-04-05', dueDate: '2027-01-31', status: 'fulfilled', receivedDate: '2026-12-20' }] }
  },
  list: {
    status: 200,
    body: {
      calculations: [
        calcEntry(CALC_1, 'in-year', '2026-10-20T09:15:00.000Z'),
        calcEntry(CALC_2, 'in-year', '2026-11-08T23:30:00.000Z', { requestedBy: 'agent' }),
        calcEntry('12345678', 'intent-to-finalise', '2026-09-01T12:00:00.000Z', { requestedBy: 'hmrc', calculationOutcome: 'ERROR' })
      ]
    }
  },
  calc2: {
    status: 200,
    body: {
      metadata: {
        calculationId: CALC_2,
        taxYear: '2026-27',
        requestedBy: 'agent',
        calculationReason: 'customer-request',
        calculationTimestamp: '2026-11-08T23:30:00.000Z',
        calculationType: 'in-year',
        intentToSubmitFinalDeclaration: false,
        finalDeclaration: false,
        periodFrom: '2026-04-06',
        periodTo: '2026-10-05',
        calculationOutcome: 'PROCESSED'
      },
      inputs: { personalInformation: { identifier: NINO, taxRegime: 'UK' } },
      calculation: {
        taxCalculation: {
          incomeTax: { totalIncomeReceivedFromAllSources: 32000, totalAllowancesAndDeductions: 12570, totalTaxableIncome: 19430, incomeTaxCharged: 3886.0 },
          nics: { class2Nics: { amount: 0 }, class4Nics: { totalAmount: 1194.3 }, totalNic: 1194.3 },
          totalIncomeTaxNicsCharged: 5080.3,
          totalTaxDeducted: 100.25,
          totalIncomeTaxAndNicsDue: 4980.05
        }
      },
      messages: { info: [{ id: 'C22201', text: 'info' }], warnings: [{ id: 'C22202', text: 'warn' }], errors: [] }
    }
  },
  notEnrolled: err(403, 'CLIENT_NOT_MTD_ENROLLED', 'The client is not enrolled for MTD ITSA'),
  noObligations: err(404, 'NO_OBLIGATIONS_FOUND', 'The remote endpoint has indicated that no obligations have been found'),
  notFound: err(404, 'MATCHING_RESOURCE_NOT_FOUND', 'Matching resource not found'),
  notAuthorised: err(403, 'CLIENT_OR_AGENT_NOT_AUTHORISED', 'The client or agent is not authorised'),
  rangeTooBig: err(400, 'RULE_DATE_RANGE_INVALID', 'The specified date range is invalid')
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
const queryOf = (s: Sent): Record<string, string> => Object.fromEntries(urlOf(s).searchParams)

beforeEach(() => {
  db = createTestDb().db
  clock = Date.parse('2026-11-09T10:00:00.000Z')
  sent = []
  replies = []
  target = { connectionId: saveConnection(db, { environment: 'sandbox', arn: 'AARN9999999', scopes: ['read:self-assessment'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id, nino: 'tc 66 37 95 b' }
})

describe('every endpoint', () => {
  it('Obligations goes at 3.0 and Calculations at 8.0, with the connection’s token and the fraud headers; the NINO is in the path only and never logged', async () => {
    replies.push(FIX.quarterly, FIX.taxReturn, FIX.list, FIX.calc2)
    const c = client()
    await getYearObligations(c, target, undefined, { now })
    await listCalculations(c, target, {}, { now })
    await getCalculation(c, target, '2026-27', CALC_2)
    expect(sent).toHaveLength(4)
    expect(sent.map((s) => (s.init.headers as Record<string, string>).Accept)).toEqual([
      'application/vnd.hmrc.3.0+json',
      'application/vnd.hmrc.3.0+json',
      'application/vnd.hmrc.8.0+json',
      'application/vnd.hmrc.8.0+json'
    ])
    for (const s of sent) {
      expect(s.init.headers).toMatchObject({ Authorization: 'Bearer user-token', 'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT' })
      expect(s.init.method).toBe('GET')
      expect(s.init.body ?? null).toBeNull()
      expect(urlOf(s).pathname).toContain(`/${NINO}`)
      expect(urlOf(s).search).not.toContain(NINO)
      expect(s.url.startsWith(BASE)).toBe(true)
    }
    expect(sent.map((s) => urlOf(s).pathname)).toEqual([
      `/obligations/details/${NINO}/income-and-expenditure`,
      `/obligations/details/${NINO}/final-declaration`,
      `/individuals/calculations/${NINO}/self-assessment/2026-27`,
      `/individuals/calculations/${NINO}/self-assessment/2026-27/${CALC_2}`
    ])
    expect(logRows().map((r) => [r.api, r.api_version, r.method, r.path_template])).toEqual([
      ['obligations', '3.0', 'GET', QUARTERLY_OBLIGATIONS_PATH],
      ['obligations', '3.0', 'GET', TAX_RETURN_OBLIGATIONS_PATH],
      ['individual-calculations', '8.0', 'GET', CALCULATIONS_PATH],
      ['individual-calculations', '8.0', 'GET', CALCULATION_PATH]
    ])
    const log = JSON.stringify(logRows())
    for (const secret of [NINO, SE, CALC_2]) expect(log).not.toContain(secret)
  })

  it('is used in production only once access is confirmed (OD-31)', async () => {
    const shut = { environment: 'production' as const, productionSubscribed: false }
    await expect(getYearObligations(client(), target, '2026-27', shut)).rejects.toThrow(/only after HMRC confirms access/)
    await expect(listCalculations(client(), target, {}, shut)).rejects.toThrow(/only after HMRC confirms access/)
    await expect(getCalculation(client(), target, '2026-27', CALC_1, shut)).rejects.toThrow(/only after HMRC confirms access/)
    expect(sent).toHaveLength(0)
  })
})

describe('Obligations 3.0', () => {
  it('reads the year’s quarterly updates per business and the tax return, with HMRC’s due and received dates as given', async () => {
    replies.push(FIX.quarterly, FIX.taxReturn)
    const r = await getYearObligations(client(), target, '2026-27', { kind: 'batch' })
    expect(queryOf(sent[0])).toEqual({ fromDate: '2026-04-06', toDate: '2027-04-05' })
    expect(queryOf(sent[1])).toEqual({ taxYear: '2026-27' })
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Client-Connection-Method': 'BATCH_PROCESS_DIRECT' })
    expect(r).toEqual({
      kind: 'year',
      taxYear: '2026-27',
      quarterly: {
        kind: 'obligations',
        obligations: [
          { kind: 'quarterly', taxYear: '2026-27', businessId: SE, typeOfBusiness: 'self_employment', periodStart: '2026-04-06', periodEnd: '2026-07-05', dueDate: '2026-08-07', status: 'fulfilled', receivedOn: '2026-08-01' },
          { kind: 'quarterly', taxYear: '2026-27', businessId: SE, typeOfBusiness: 'self_employment', periodStart: '2026-07-06', periodEnd: '2026-10-05', dueDate: '2026-11-07', status: 'open', receivedOn: null },
          // A calendar quarter from 1 April: the year it ends in; due the 7th as HMRC says, never derived.
          { kind: 'quarterly', taxYear: '2026-27', businessId: UKP, typeOfBusiness: 'uk_property', periodStart: '2026-04-01', periodEnd: '2026-06-30', dueDate: '2026-08-07', status: 'open', receivedOn: null }
        ]
      },
      taxReturn: {
        kind: 'obligations',
        obligations: [{ kind: 'tax_return', taxYear: '2026-27', businessId: null, typeOfBusiness: null, periodStart: '2026-04-06', periodEnd: '2027-04-05', dueDate: '2028-01-31', status: 'open', receivedOn: null }]
      }
    })
    expect(JSON.stringify(r)).not.toContain(NINO)
  })

  it('this year is the tax year in London by default; a filed tax return has its received date', async () => {
    clock = Date.parse('2026-04-05T22:30:00.000Z') // 23:30 on 5 April in London: still 2025-26
    replies.push(FIX.taxReturnFiled)
    const r = await getTaxReturnObligation(client(), target, {}, { now })
    expect(queryOf(sent[0])).toEqual({ taxYear: '2025-26' })
    expect(r).toEqual({ kind: 'obligations', obligations: [expect.objectContaining({ kind: 'tax_return', taxYear: '2025-26', status: 'fulfilled', receivedOn: '2026-12-20' })] })
  })

  it('a range is at most 366 days, in order, with both dates or neither (and neither only for open ones), refused before anything is sent', async () => {
    const c = client()
    expect(OBLIGATIONS_MAX_DAYS).toBe(366)
    await expect(getQuarterlyObligations(c, target, { from: '2026-04-06', to: '2027-04-08' })).rejects.toThrow(/at most 366 days/)
    await expect(getQuarterlyObligations(c, target, { from: '2026-04-06', to: '2026-04-05' })).rejects.toThrow(/after the to date/)
    await expect(getQuarterlyObligations(c, target, { from: '2026-04-06' })).rejects.toThrow(/both dates or neither/)
    await expect(getQuarterlyObligations(c, target, {})).rejects.toThrow(/date range unless only open/)
    await expect(getQuarterlyObligations(c, target, { from: '2026-02-30', to: '2026-04-05' })).rejects.toThrow(/real date/)
    await expect(getQuarterlyObligations(c, target, { from: '2026-04-06', to: '2027-04-05', businessId: SE })).rejects.toThrow(/id and its type/)
    await expect(getQuarterlyObligations(c, target, { from: '2026-04-06', to: '2027-04-05', businessId: '../x', typeOfBusiness: 'self_employment' })).rejects.toThrow(/business id/)
    await expect(getYearObligations(c, target, '2026-28')).rejects.toThrow(/2026-27/)
    await expect(getYearObligations(c, { ...target, nino: '' }, '2026-27')).rejects.toThrow(/no National Insurance number/)
    expect(sent).toHaveLength(0)
    // 366 days exactly is allowed; so are open ones with no range, and one business.
    replies.push(FIX.quarterly, FIX.quarterly)
    await getQuarterlyObligations(c, target, { from: '2027-04-06', to: '2028-04-06', status: 'fulfilled' })
    await getQuarterlyObligations(c, target, { status: 'open', businessId: SE, typeOfBusiness: 'self_employment' })
    expect(queryOf(sent[0])).toEqual({ fromDate: '2027-04-06', toDate: '2028-04-06', status: 'fulfilled' })
    expect(queryOf(sent[1])).toEqual({ typeOfBusiness: 'self-employment', businessId: SE, status: 'open' })
  })

  it('404 NO_OBLIGATIONS_FOUND is a typed result for either part; the tax return is still read', async () => {
    replies.push(FIX.noObligations, FIX.taxReturn)
    const r = await getYearObligations(client(), target, '2026-27')
    expect(r).toMatchObject({ kind: 'year', quarterly: { kind: 'no-obligations' }, taxReturn: { kind: 'obligations' } })
    replies.push(FIX.noObligations, FIX.notFound)
    await expect(getQuarterlyObligations(client(), target, { from: '2026-04-06', to: '2027-04-05' })).resolves.toEqual({ kind: 'no-obligations' })
    await expect(getTaxReturnObligation(client(), target, { taxYear: '2026-27' })).resolves.toEqual({ kind: 'no-obligations' })
  })

  it('CLIENT_NOT_MTD_ENROLLED is a typed result and stops the year’s reads', async () => {
    replies.push(FIX.notEnrolled)
    await expect(getYearObligations(client(), target, '2026-27')).resolves.toEqual({ kind: 'not-enrolled' })
    expect(sent).toHaveLength(1)
    replies.push(FIX.quarterly, FIX.notEnrolled)
    await expect(getYearObligations(client(), target, '2026-27')).resolves.toEqual({ kind: 'not-enrolled' })
  })

  it('other refusals are the pipeline’s errors, unchanged', async () => {
    replies.push(FIX.notAuthorised, FIX.rangeTooBig)
    await expect(getYearObligations(client(), target, '2026-27')).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'not-authorised' })
    await expect(getTaxReturnObligation(client(), target, { taxYear: '2026-27' })).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'failed' })
  })

  it('an obligation with no dates or status, an unknown business type, or an end before its start, is an answer error', async () => {
    const bad = (details: unknown, type = 'self-employment'): Reply => ({ status: 200, body: { obligations: [{ typeOfBusiness: type, businessId: SE, obligationDetails: [details] }] } })
    const q = { from: '2026-04-06', to: '2027-04-05' }
    replies.push(bad({ periodStartDate: '2026-04-06', periodEndDate: '2026-07-05', status: 'open' }))
    await expect(getQuarterlyObligations(client(), target, q)).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push(bad({ periodStartDate: '2026-04-06', periodEndDate: '2026-07-05', dueDate: '2026-08-07', status: 'late' }))
    await expect(getQuarterlyObligations(client(), target, q)).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push(bad({ periodStartDate: '2026-04-06', periodEndDate: '2026-07-05', dueDate: '2026-08-07', status: 'open' }, 'partnership'))
    await expect(getQuarterlyObligations(client(), target, q)).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push(bad({ periodStartDate: '2026-07-06', periodEndDate: '2026-07-05', dueDate: '2026-08-07', status: 'open' }))
    await expect(getQuarterlyObligations(client(), target, q)).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push({ status: 200, body: { obligations: 'none' } })
    await expect(getTaxReturnObligation(client(), target, { taxYear: '2026-27' })).rejects.toBeInstanceOf(ItsaAnswerError)
  })

  it('a received date on an open obligation is not kept', async () => {
    replies.push({ status: 200, body: { obligations: [{ periodStartDate: '2026-04-06', periodEndDate: '2027-04-05', dueDate: '2028-01-31', status: 'open', receivedDate: '2027-05-01' }] } })
    const r = await getTaxReturnObligation(client(), target, { taxYear: '2026-27' })
    expect(r.kind === 'obligations' && r.obligations[0].receivedOn).toBeNull()
  })
})

describe('Individual Calculations 8.0', () => {
  it('is pinned to 8.0 and refuses any other version, 9.0 above all, before anything is sent', () => {
    expect(HMRC_APIS['individual-calculations'].version).toBe('8.0')
    expect(acceptHeader('individual-calculations')).toBe('application/vnd.hmrc.8.0+json')
    expect(acceptHeader('obligations')).toBe('application/vnd.hmrc.3.0+json')
    expect(() => assertVersion8()).not.toThrow()
    expect(() => assertVersion8('9.0')).toThrow(/8\.0 only, never 9\.0/)
  })

  it('lists the year’s calculations as itsa_calculations stores them', async () => {
    replies.push(FIX.list)
    const r = await listCalculations(client(), target, { taxYear: '2026-27' })
    expect(queryOf(sent[0])).toEqual({})
    expect(r).toEqual({
      kind: 'calculations',
      calculations: [
        { calculationId: CALC_1, calculationType: 'in_year', taxYear: '2026-27', requestedBy: 'customer', calculatedAt: '2026-10-20T09:15:00.000Z', outcome: 'processed' },
        { calculationId: CALC_2, calculationType: 'in_year', taxYear: '2026-27', requestedBy: 'agent', calculatedAt: '2026-11-08T23:30:00.000Z', outcome: 'processed' },
        { calculationId: '12345678', calculationType: 'intent_to_finalise', taxYear: '2026-27', requestedBy: 'hmrc', calculatedAt: '2026-09-01T12:00:00.000Z', outcome: 'error' }
      ]
    })
  })

  it('reads one calculation in full: the viewer’s figures in whole pence, never the NINO or HMRC’s whole answer', async () => {
    replies.push(FIX.calc2)
    const r = await getCalculation(client(), target, '2026-27', CALC_2)
    expect(r).toEqual({
      calculationId: CALC_2,
      calculationType: 'in_year',
      taxYear: '2026-27',
      requestedBy: 'agent',
      calculatedAt: '2026-11-08T23:30:00.000Z',
      outcome: 'processed',
      summary: {
        calculatedOn: '2026-11-08',
        periodFrom: '2026-04-06',
        periodTo: '2026-10-05',
        totalIncomeReceivedPence: 3_200_000,
        totalTaxableIncomePence: 1_943_000,
        incomeTaxChargedPence: 388_600,
        class2NicsPence: 0,
        class4NicsPence: 119_430,
        totalNicsPence: 119_430,
        totalIncomeTaxAndNicsDuePence: 498_005,
        totalTaxDeductedPence: 10_025,
        errorCount: 0,
        warningCount: 1
      }
    })
    expect(JSON.stringify(r)).not.toContain(NINO)
  })

  it('the latest in-year estimate is the newest in-year calculation, read in full; dated in London for the disclaimer', async () => {
    replies.push(FIX.list, { status: 200, body: { ...FIX.calc2.body, metadata: { ...FIX.calc2.body.metadata, calculationTimestamp: '2026-07-31T23:30:00.000Z' } } })
    const r = await getLatestInYearCalculation(client(), target, {}, { now })
    expect(queryOf(sent[0])).toEqual({ calculationType: 'in-year' })
    expect(urlOf(sent[1]).pathname.endsWith(`/${CALC_2}`)).toBe(true)
    expect(r).toMatchObject({ calculationId: CALC_2, summary: { calculatedOn: '2026-08-01' } })
    replies.push({ status: 200, body: { calculations: [] } })
    await expect(getLatestInYearCalculation(client(), target, { taxYear: '2026-27' })).resolves.toBeNull()
  })

  it('CLIENT_NOT_MTD_ENROLLED is a typed result; HMRC’s 404 is no calculations, or null for one', async () => {
    replies.push(FIX.notEnrolled, FIX.notFound, FIX.notEnrolled, FIX.notFound)
    await expect(listCalculations(client(), target, { taxYear: '2026-27' })).resolves.toEqual({ kind: 'not-enrolled' })
    await expect(listCalculations(client(), target, { taxYear: '2026-27' })).resolves.toEqual({ kind: 'calculations', calculations: [] })
    await expect(getCalculation(client(), target, '2026-27', CALC_1)).resolves.toEqual({ kind: 'not-enrolled' })
    await expect(getCalculation(client(), target, '2026-27', CALC_1)).resolves.toBeNull()
  })

  it('a supporting agent’s refusal is the pipeline’s error, unchanged', async () => {
    replies.push(FIX.notAuthorised)
    await expect(listCalculations(client(), target, { taxYear: '2026-27' })).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'not-authorised' })
  })

  it('refuses a bad calculation id or tax year before anything is sent', async () => {
    await expect(getCalculation(client(), target, '2026-27', '../x')).rejects.toThrow(/UUID or 8 digits/)
    await expect(getCalculation(client(), target, '2026-28', CALC_1)).rejects.toThrow(/2026-27/)
    await expect(listCalculations(client(), { ...target, nino: 'QQ123456Z' })).rejects.toThrow(/two letters, six digits/)
    expect(sent).toHaveLength(0)
  })

  it('an unknown type, no id, no time, or the wrong calculation, is an answer error', async () => {
    replies.push({ status: 200, body: { calculations: [calcEntry(CALC_1, 'customer-correction', '2026-10-20T09:15:00.000Z')] } })
    await expect(listCalculations(client(), target, { taxYear: '2026-27' })).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push({ status: 200, body: { calculations: [calcEntry('nope', 'in-year', '2026-10-20T09:15:00.000Z')] } })
    await expect(listCalculations(client(), target, { taxYear: '2026-27' })).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push({ status: 200, body: { calculations: [calcEntry(CALC_1, 'in-year', 'yesterday')] } })
    await expect(listCalculations(client(), target, { taxYear: '2026-27' })).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push(FIX.calc2)
    await expect(getCalculation(client(), target, '2026-27', CALC_1)).rejects.toBeInstanceOf(ItsaAnswerError)
    replies.push(FIX.calc2)
    await expect(getCalculation(client(), target, '2025-26', CALC_2)).rejects.toBeInstanceOf(ItsaAnswerError)
  })
})
