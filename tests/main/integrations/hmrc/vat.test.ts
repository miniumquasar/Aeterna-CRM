/**
 * The VAT (MTD) 1.0 client (P8.38) on HmrcClient. A fake HTTP layer
 * replays HMRC's answers: the fixtures follow the examples in HMRC's
 * vat-api 1.0 documentation (codes and shapes as HMRC gives them, every
 * identifier made up). The fraud headers come from a fake header set and
 * the tokens from fakes. Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import {
  FINANCIAL_DETAILS_PATH,
  INFORMATION_PATH,
  LIABILITIES_PATH,
  OBLIGATIONS_PATH,
  PAYMENTS_PATH,
  PENALTIES_PATH,
  RETURNS_PATH,
  RETURN_PATH,
  VAT_API_ERRORS,
  VatAnswerError,
  VatApiError,
  getCustomerInfo,
  getFinancialDetails,
  getLiabilities,
  getObligations,
  getPayments,
  getPenalties,
  getReturn,
  ledgerRange,
  obligationsQuery,
  penceOf,
  readCustomerInfo,
  submitReturn,
  type VatTarget
} from '../../../../src/main/integrations/hmrc/apis/vat'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcCallError, HmrcClient } from '../../../../src/main/integrations/hmrc/http/client'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcRequestInit, HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import type { VatReturnBoxes } from '../../../../src/shared/domain/hmrc/vat-return'
import { createTestDb } from '../../../helpers/db'

const VRN = '101747696'
const BASE = 'https://test-api.service.hmrc.gov.uk'

interface Sent {
  url: string
  init: HmrcRequestInit
}
type Reply = { status: number; body?: unknown; headers?: Record<string, string> }

const err = (status: number, code: string, message = 'HMRC says no', errors?: Array<{ code: string; message: string; path?: string }>): Reply => ({ status, body: { code, message, ...(errors ? { errors } : {}) } })

const BOXES: VatReturnBoxes = { box1: 10_550, box2: 0, box3: 10_550, box4: 2_525, box5: 8_025, box6: 50_000, box7: 10_000, box8: 0, box9: 0 }

const FIX = {
  obligations: {
    status: 200,
    body: {
      obligations: [
        { periodKey: '18A1', start: '2017-01-01', end: '2017-03-31', due: '2017-05-07', status: 'F', received: '2017-05-06' },
        { periodKey: '#001', start: '2017-04-01', end: '2017-06-30', due: '2017-08-07', status: 'O' }
      ]
    }
  },
  receipt: { status: 201, body: { processingDate: '2018-01-16T08:20:27.895Z', paymentIndicator: 'BANK', formBundleNumber: '256660290587', chargeRefNumber: 'aCxFaNx0FZsCvyWF' } },
  viewReturn: {
    status: 200,
    body: { periodKey: '#001', vatDueSales: 105.5, vatDueAcquisitions: 0, totalVatDue: 105.5, vatReclaimedCurrPeriod: 25.25, netVatDue: 80.25, totalValueSalesExVAT: 500, totalValuePurchasesExVAT: 100, totalValueGoodsSuppliedExVAT: 0, totalAcquisitionsExVAT: 0 }
  },
  liabilities: {
    status: 200,
    body: {
      liabilities: [
        { taxPeriod: { from: '2026-01-01', to: '2026-03-31' }, type: 'VAT Return Debit Charge', originalAmount: 463872.01, outstandingAmount: 463872.01, due: '2026-05-07' },
        { type: 'VAT Officer Assessment Charge', originalAmount: 15.1 }
      ]
    }
  },
  payments: { status: 200, body: { payments: [{ amount: 1534.65, received: '2026-02-11' }, { amount: -10 }] } },
  penalties: {
    status: 200,
    body: {
      totalisations: { LSPTotalValue: 200, penalisedPrincipalTotal: 2000, LPPPostedTotal: 165.25, LPPEstimatedTotal: 15.26 },
      lateSubmissionPenalty: {
        summary: { activePenaltyPoints: 2, inactivePenaltyPoints: 1, regimeThreshold: 4, penaltyChargeAmount: 200 },
        details: [{ penaltyNumber: '12345678901234', penaltyOrder: '01', penaltyCategory: 'P', penaltyStatus: 'ACTIVE' }, 'junk']
      },
      latePaymentPenalty: { details: [{ penaltyCategory: 'LPP1', penaltyStatus: 'P', penaltyAmountPaid: 0 }] }
    }
  },
  financial: { status: 200, body: { documentDetails: [{ chargeReference: 'XM002610011594', documentTotalAmount: 45.34 }] } },
  information: {
    status: 200,
    body: {
      approvedInformation: {
        customerDetails: { effectiveRegistrationDate: '2017-01-02' },
        flatRateScheme: { frsCategory: '001', frsPercentage: 12.5, startDate: '2017-01-02', limitedCostTrader: true }
      }
    }
  },
  notFound: err(404, 'NOT_FOUND', 'The remote endpoint has indicated that no data can be found'),
  notAuthorised: err(403, 'CLIENT_OR_AGENT_NOT_AUTHORISED', 'The client or agent is not authorised')
} as const

let db: Db
let clock: number
let sent: Sent[]
let replies: Reply[]
let target: VatTarget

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
const opts = () => ({ now })

beforeEach(() => {
  db = createTestDb().db
  clock = Date.parse('2026-11-09T10:00:00.000Z')
  sent = []
  replies = []
  target = { connectionId: saveConnection(db, { environment: 'sandbox', arn: 'AARN9999999', scopes: ['read:vat', 'write:vat'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id, vrn: 'GB 101 7476 96' }
})

describe('every endpoint', () => {
  it('goes with version 1.0 pinned, the connection’s token and the fraud headers, and logs the path template only', async () => {
    replies.push(FIX.obligations, FIX.receipt, FIX.viewReturn, FIX.liabilities, FIX.payments, FIX.penalties, FIX.financial, FIX.information)
    const c = client()
    await getObligations(c, target, { status: 'open' })
    await submitReturn(c, target, { periodKey: '#001', boxes: BOXES, finalised: true })
    await getReturn(c, target, '#001')
    await getLiabilities(c, target, { from: '2026-01-01' }, opts())
    await getPayments(c, target, { from: '2026-01-01' }, opts())
    await getPenalties(c, target)
    await getFinancialDetails(c, target, 'XM002610011594')
    await getCustomerInfo(c, target)
    expect(sent).toHaveLength(8)
    for (const s of sent) {
      expect(s.init.headers).toMatchObject({ Accept: 'application/vnd.hmrc.1.0+json', Authorization: 'Bearer user-token', 'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT' })
      expect(s.url.startsWith(`${BASE}/organisations/vat/${VRN}/`)).toBe(true)
    }
    expect(logRows().map((r) => [r.api, r.api_version, r.method, r.path_template])).toEqual([
      ['vat', '1.0', 'GET', OBLIGATIONS_PATH],
      ['vat', '1.0', 'POST', RETURNS_PATH],
      ['vat', '1.0', 'GET', RETURN_PATH],
      ['vat', '1.0', 'GET', LIABILITIES_PATH],
      ['vat', '1.0', 'GET', PAYMENTS_PATH],
      ['vat', '1.0', 'GET', PENALTIES_PATH],
      ['vat', '1.0', 'GET', FINANCIAL_DETAILS_PATH],
      ['vat', '1.0', 'GET', INFORMATION_PATH]
    ])
    const log = JSON.stringify(logRows())
    for (const secret of [VRN, '#001', '%23001', 'XM002610011594']) expect(log).not.toContain(secret)
  })

  it('refuses a VAT number HMRC’s MTD paths do not take, before anything is sent', async () => {
    await expect(getObligations(client(), { ...target, vrn: 'XI123456789' }, { status: 'open' })).rejects.toThrow(/Northern Ireland/)
    await expect(getPenalties(client(), { ...target, vrn: '' })).rejects.toThrow(/no VAT number/)
    expect(sent).toHaveLength(0)
  })
})

describe('obligations', () => {
  it('reads open and fulfilled obligations, the received date only on a fulfilled one', async () => {
    replies.push(FIX.obligations)
    const list = await getObligations(client(), target, { from: '2017-01-01', to: '2017-12-31', status: 'fulfilled' })
    expect(Object.fromEntries(urlOf(sent[0]).searchParams)).toEqual({ from: '2017-01-01', to: '2017-12-31', status: 'F' })
    expect(list).toEqual([
      { periodKey: '18A1', start: '2017-01-01', end: '2017-03-31', due: '2017-05-07', status: 'fulfilled', received: '2017-05-06' },
      { periodKey: '#001', start: '2017-04-01', end: '2017-06-30', due: '2017-08-07', status: 'open', received: null }
    ])
  })

  it('asks for the open ones with the status alone', async () => {
    replies.push(FIX.obligations)
    await getObligations(client(), target, { status: 'open' })
    expect(Object.fromEntries(urlOf(sent[0]).searchParams)).toEqual({ status: 'O' })
  })

  it('takes a range of 366 days and refuses 367, one date without the other, a reversed range and no range for fulfilled', () => {
    expect(obligationsQuery({ from: '2024-01-01', to: '2025-01-01' })).toEqual({ from: '2024-01-01', to: '2025-01-01', status: undefined })
    expect(() => obligationsQuery({ from: '2024-01-01', to: '2025-01-02' })).toThrow(/366 days/)
    expect(() => obligationsQuery({ from: '2024-01-01' })).toThrow(/both dates/)
    expect(() => obligationsQuery({ from: '2024-02-01', to: '2024-01-01' })).toThrow(/after/)
    expect(() => obligationsQuery({ status: 'fulfilled' })).toThrow(/date range/)
    expect(() => obligationsQuery({ from: '2024-02-30', to: '2024-03-01' })).toThrow(/real date/)
  })

  it('HMRC’s 404 is no obligations, not an error', async () => {
    replies.push(FIX.notFound)
    expect(await getObligations(client(), target, { status: 'open' })).toEqual([])
  })

  it('an obligation it cannot read stops the read rather than dropping it', async () => {
    replies.push({ status: 200, body: { obligations: [{ periodKey: '18A1', start: '2017-01-01', end: '2017-03-31', status: 'O' }] } })
    await expect(getObligations(client(), target, { status: 'open' })).rejects.toBeInstanceOf(VatAnswerError)
  })
})

describe('returns', () => {
  it('submits the nine boxes in pounds under HMRC’s names with the period key and finalised, and reads the receipt', async () => {
    replies.push(FIX.receipt)
    const r = await submitReturn(client(), target, { periodKey: '#001', boxes: BOXES, finalised: true })
    expect(r).toEqual({ processingDate: '2018-01-16T08:20:27.895Z', formBundleNumber: '256660290587', paymentIndicator: 'BANK', chargeRefNumber: 'aCxFaNx0FZsCvyWF' })
    expect(sent[0].init.method).toBe('POST')
    expect(JSON.parse(sent[0].init.body ?? 'null')).toEqual({
      periodKey: '#001',
      vatDueSales: 105.5,
      vatDueAcquisitions: 0,
      totalVatDue: 105.5,
      vatReclaimedCurrPeriod: 25.25,
      netVatDue: 80.25,
      totalValueSalesExVAT: 500,
      totalValuePurchasesExVAT: 100,
      totalValueGoodsSuppliedExVAT: 0,
      totalAcquisitionsExVAT: 0,
      finalised: true
    })
  })

  it('refuses boxes that break the rules, a bad period key and an unconfirmed declaration before anything is sent', async () => {
    await expect(submitReturn(client(), target, { periodKey: '#001', boxes: { ...BOXES, box3: 1 }, finalised: true })).rejects.toThrow(/box rules/)
    await expect(submitReturn(client(), target, { periodKey: '#0011', boxes: BOXES, finalised: true })).rejects.toThrow(/period key/)
    await expect(submitReturn(client(), target, { periodKey: '#001', boxes: BOXES, finalised: false as unknown as true })).rejects.toThrow(/declaration/)
    expect(sent).toHaveLength(0)
  })

  it('a 201 with no receipt is outcome-unknown, and a 500 is never retried', async () => {
    replies.push({ status: 201, body: {} })
    await expect(submitReturn(client(), target, { periodKey: '#001', boxes: BOXES, finalised: true })).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'outcome-unknown' })
    replies.push({ status: 500 })
    await expect(submitReturn(client(), target, { periodKey: '#001', boxes: BOXES, finalised: true })).rejects.toMatchObject({ outcome: 'outcome-unknown' })
    expect(sent).toHaveLength(2)
  })

  it('views a return by its period key, the # sent as %23, the boxes in pence; none held is null', async () => {
    replies.push(FIX.viewReturn, FIX.notFound)
    expect(await getReturn(client(), target, '#001')).toEqual({ periodKey: '#001', boxes: BOXES })
    expect(sent[0].url).toBe(`${BASE}/organisations/vat/${VRN}/returns/%23001`)
    expect(await getReturn(client(), target, '18A1')).toBeNull()
  })
})

describe('liabilities and payments', () => {
  it('reads liabilities in pence, with the period only when HMRC gives both ends, to today in London by default', async () => {
    replies.push(FIX.liabilities)
    const list = await getLiabilities(client(), target, { from: '2026-01-01' }, opts())
    expect(Object.fromEntries(urlOf(sent[0]).searchParams)).toEqual({ from: '2026-01-01', to: '2026-11-09' })
    expect(list).toEqual([
      { periodStart: '2026-01-01', periodEnd: '2026-03-31', chargeType: 'VAT Return Debit Charge', originalPence: 46_387_201, outstandingPence: 46_387_201, due: '2026-05-07' },
      { periodStart: null, periodEnd: null, chargeType: 'VAT Officer Assessment Charge', originalPence: 1_510, outstandingPence: null, due: null }
    ])
  })

  it('reads payments in pence as HMRC reports them', async () => {
    replies.push(FIX.payments)
    expect(await getPayments(client(), target, { from: '2026-01-01', to: '2026-06-30' }, opts())).toEqual([
      { amountPence: 153_465, received: '2026-02-11' },
      { amountPence: -1_000, received: null }
    ])
  })

  it('takes today in London, not UTC: 23:30 UTC on 30 June is 1 July', async () => {
    clock = Date.parse('2026-06-30T23:30:00.000Z')
    replies.push(FIX.payments)
    await getPayments(client(), target, { from: '2026-01-01' }, opts())
    expect(urlOf(sent[0]).searchParams.get('to')).toBe('2026-07-01')
  })

  it('refuses a from before 2017-12-01, a to after today, a reversed range and more than 365 days', () => {
    const today = '2026-11-09'
    expect(ledgerRange({ from: '2017-12-01', to: '2018-12-01' }, today)).toEqual({ from: '2017-12-01', to: '2018-12-01' })
    expect(() => ledgerRange({ from: '2017-11-30', to: '2018-01-01' }, today)).toThrow(/1 December 2017/)
    expect(() => ledgerRange({ from: '2026-11-01', to: '2026-11-10' }, today)).toThrow(/later than today/)
    expect(() => ledgerRange({ from: '2026-11-09', to: '2026-11-01' }, today)).toThrow(/after/)
    expect(() => ledgerRange({ from: '2017-12-01', to: '2018-12-02' }, today)).toThrow(/365 days/)
  })

  it.each(['DATE_TO_INVALID', 'INVALID_DATE_TO'])('a to of today refused with %s is tried once more with yesterday', async (code) => {
    replies.push(err(400, code), FIX.liabilities)
    const list = await getLiabilities(client(), target, { from: '2026-01-01' }, opts())
    expect(list).toHaveLength(2)
    expect(sent.map((s) => urlOf(s).searchParams.get('to'))).toEqual(['2026-11-09', '2026-11-08'])
  })

  it('a second refusal, or one for a to earlier than today, is not retried', async () => {
    replies.push(err(400, 'DATE_TO_INVALID'), err(400, 'DATE_TO_INVALID'))
    await expect(getPayments(client(), target, { from: '2026-01-01' }, opts())).rejects.toMatchObject({ name: 'VatApiError', code: 'DATE_TO_INVALID', meaning: 'date-to' })
    expect(sent).toHaveLength(2)
    sent = []
    replies.push(err(400, 'DATE_TO_INVALID'))
    await expect(getPayments(client(), target, { from: '2026-01-01', to: '2026-10-31' }, opts())).rejects.toBeInstanceOf(VatApiError)
    expect(sent).toHaveLength(1)
  })
})

describe('penalties, financial details and customer information', () => {
  it('reads the points, the threshold and the totals in pence, keeping only object details', async () => {
    replies.push(FIX.penalties)
    const p = await getPenalties(client(), target)
    expect(p).toMatchObject({ activePoints: 2, inactivePoints: 1, threshold: 4, chargesPence: 20_000, lppPostedPence: 16_525, lppEstimatedPence: 1_526 })
    expect(p.details.lateSubmission).toHaveLength(1)
    expect(p.details.latePayment).toEqual([{ penaltyCategory: 'LPP1', penaltyStatus: 'P', penaltyAmountPaid: 0 }])
  })

  it('no penalties held is all zeros and no threshold', async () => {
    replies.push(FIX.notFound)
    expect(await getPenalties(client(), target)).toEqual({ activePoints: 0, inactivePoints: 0, threshold: null, chargesPence: 0, lppPostedPence: 0, lppEstimatedPence: 0, details: { lateSubmission: [], latePayment: [] } })
  })

  it('reads one charge’s financial details as HMRC gave them, and refuses a bad reference', async () => {
    replies.push(FIX.financial, FIX.notFound)
    expect(await getFinancialDetails(client(), target, 'XM002610011594')).toEqual(FIX.financial.body)
    expect(await getFinancialDetails(client(), target, 'XM002610011594')).toBeNull()
    await expect(getFinancialDetails(client(), target, 'XM/../x')).rejects.toThrow(/letters and digits/)
  })

  it('reads the registration date and the Flat Rate Scheme from a body shaped like HMRC’s, and no name (OD-78, P8.62i)', async () => {
    /** HMRC's published Information schema has only customerDetails.effectiveRegistrationDate and flatRateScheme. */
    replies.push(FIX.information, { status: 200, body: { approvedInformation: { customerDetails: {} } } })
    expect(await getCustomerInfo(client(), target)).toEqual({ effectiveRegistrationDate: '2017-01-02', frsCategory: '001', frsStartDate: '2017-01-02', businessName: null })
    expect(await getCustomerInfo(client(), target)).toEqual({ effectiveRegistrationDate: null, frsCategory: null, frsStartDate: null, businessName: null })
  })

  it('reads no name even from a body that carries one, since HMRC’s schema has none (OD-78, P8.62i)', () => {
    const named = { organisationName: 'Ancient Ltd', tradingName: 'Ancient Trading', firstName: 'Ada', lastName: 'Lovelace', effectiveRegistrationDate: '2017-01-02' }
    expect(readCustomerInfo({ approvedInformation: { customerDetails: named } })).toEqual({ effectiveRegistrationDate: '2017-01-02', frsCategory: null, frsStartDate: null, businessName: null })
    expect(readCustomerInfo({ customerDetails: named }).businessName).toBeNull()
  })

  it('reads the Flat Rate Scheme from a document shaped like HMRC’s published example, and the old capitalised key only as a fallback (P8.38a)', () => {
    /** Built from the example in HMRC's OpenAPI file for the VAT API (schema FlatRateScheme), with made-up names. */
    const documented = {
      approvedInformation: {
        customerDetails: { title: '0001', firstName: 'Ronald', middleName: 'Alan', lastName: 'Doe', organisationName: 'Doe Ltd', tradingName: 'Doe Trading', effectiveRegistrationDate: '2017-01-02', isInsolvent: false },
        PPOB: { address: { line1: 'VAT ADDR 1', postCode: 'SW1A 2BQ', countryCode: 'GB' } },
        flatRateScheme: { frsCategory: '003', frsPercentage: 59.99, startDate: '2001-01-01', limitedCostTrader: true }
      }
    }
    expect(readCustomerInfo(documented)).toMatchObject({ effectiveRegistrationDate: '2017-01-02', frsCategory: '003', frsStartDate: '2001-01-01' })
    expect(readCustomerInfo({ approvedInformation: { flatRateScheme: { FRSCategory: '010', startDate: '2019-04-01' } } })).toMatchObject({ frsCategory: '010', frsStartDate: '2019-04-01' })
    expect(readCustomerInfo({ approvedInformation: { flatRateScheme: { frsCategory: '003', FRSCategory: '010' } } }).frsCategory).toBe('003')
    expect(readCustomerInfo({ approvedInformation: { flatRateScheme: { frsPercentage: 12.5, startDate: '2019-04-01' } } })).toMatchObject({ frsCategory: null, frsStartDate: null })
  })
})

describe('errors', () => {
  it.each([
    ['VRN_INVALID', 'INVALID_VRN', 'vrn'],
    ['INVALID_DATE_FROM', 'DATE_FROM_INVALID', 'date-from'],
    ['INVALID_DATE_TO', 'DATE_TO_INVALID', 'date-to'],
    ['INVALID_DATE_RANGE', 'DATE_RANGE_INVALID', 'date-range'],
    ['PERIOD_KEY_INVALID', 'INVALID_PERIODKEY', 'period-key'],
    ['INSOLVENT_TRADER', 'RULE_INSOLVENT_TRADER', 'insolvent']
  ] as const)('%s and %s mean the same: %s', async (older, newer, meaning) => {
    expect(VAT_API_ERRORS[older]).toBe(meaning)
    expect(VAT_API_ERRORS[newer]).toBe(meaning)
    for (const code of [older, newer]) {
      replies.push(err(400, code))
      const e = await getObligations(client(), target, { from: '2017-01-01', to: '2017-12-31' }).catch((x: unknown) => x)
      expect(e).toBeInstanceOf(VatApiError)
      expect(e).toMatchObject({ code, meaning, status: 400 })
      expect((e as Error).message).not.toContain('HMRC says no')
      expect((e as Error).cause).toBeInstanceOf(HmrcCallError)
    }
  })

  it('reads the specific code inside HMRC’s generic INVALID_REQUEST', async () => {
    replies.push(err(400, 'INVALID_REQUEST', 'Invalid request', [{ code: 'VAT_TOTAL_VALUE', message: 'totalVatDue should equal…', path: '/totalVatDue' }]))
    await expect(submitReturn(client(), target, { periodKey: '#001', boxes: BOXES, finalised: true })).rejects.toMatchObject({ name: 'VatApiError', code: 'VAT_TOTAL_VALUE', meaning: 'box-3' })
  })

  it.each([
    ['DUPLICATE_SUBMISSION', 'duplicate-submission'],
    ['TAX_PERIOD_NOT_ENDED', 'period-not-ended'],
    ['NOT_FINALISED', 'not-finalised']
  ] as const)('a submission refused with %s is a typed refusal', async (code, meaning) => {
    replies.push(err(403, code))
    await expect(submitReturn(client(), target, { periodKey: '#001', boxes: BOXES, finalised: true })).rejects.toMatchObject({ name: 'VatApiError', code, meaning })
  })

  it('anything else is the pipeline’s HmrcCallError', async () => {
    replies.push(FIX.notAuthorised)
    await expect(getPenalties(client(), target)).rejects.toMatchObject({ name: 'HmrcCallError', outcome: 'not-authorised' })
  })
})

describe('pence', () => {
  it('turns HMRC’s pounds into whole pence without float drift or -0', () => {
    expect(penceOf(0.1 + 0.2)).toBe(30)
    expect(penceOf(463872.01)).toBe(46_387_201)
    expect(penceOf(-0)).toBe(0)
    expect(penceOf('1.00')).toBeNull()
    expect(penceOf(Number.NaN)).toBeNull()
  })
})
