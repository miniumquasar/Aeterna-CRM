/**
 * The Self Assessment Accounts 4.0 and Business Income Source Summary 3.0
 * clients (P8.79) on HmrcClient. A fake HTTP layer replays HMRC's answers:
 * the fixtures follow the examples in HMRC's documentation for both APIs
 * (codes and shapes as HMRC gives them, every identifier made up). The
 * fraud headers come from a fake header set and the tokens from fakes.
 * Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import { BISS_PATH, BISS_VERSION, getBusinessSummary, getYearToDateSummaries } from '../../../../src/main/integrations/hmrc/apis/itsa/biss'
import { ItsaAnswerError, type ItsaTarget } from '../../../../src/main/integrations/hmrc/apis/itsa/individual-details'
import {
  BALANCE_PATH,
  CHARGE_BY_REFERENCE_PATH,
  CHARGE_BY_TRANSACTION_PATH,
  CODING_OUT_PATH,
  PAYMENTS_PATH,
  PENALTIES_PATH,
  SA_ACCOUNTS_VERSION,
  getBalanceAndTransactions,
  getChargeHistory,
  getCodingOut,
  getPaymentsAndAllocations,
  getPenalties
} from '../../../../src/main/integrations/hmrc/apis/itsa/sa-accounts'
import { HMRC_APIS } from '../../../../src/main/integrations/hmrc/config'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcCallError, HmrcClient } from '../../../../src/main/integrations/hmrc/http/client'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcRequestInit, HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import { createTestDb } from '../../../helpers/db'

const NINO = 'TC663795B'
const BASE = 'https://test-api.service.hmrc.gov.uk'
const SE = 'XAIS12345678910'
const UKP = 'XPIS12345678911'
const CHARGE_REF = 'XD000024425799'
const TXN = 'X123456790A'

interface Sent {
  url: string
  init: HmrcRequestInit
}
type Reply = { status: number; body?: unknown; headers?: Record<string, string> }

const err = (status: number, code: string, message = 'HMRC says no'): Reply => ({ status, body: { code, message } })

const FIX = {
  balance: {
    status: 200,
    body: {
      balanceDetails: {
        payableAmount: 1234.56,
        payableDueDate: '2027-01-31',
        pendingChargeDueAmount: 1500.0,
        pendingChargeDueDate: '2027-07-31',
        overdueAmount: 300.1,
        earliestPaymentDateOverDue: '2026-07-31',
        totalBalance: 3034.66,
        amountCodedOut: 250.0,
        availableCredit: 0
      },
      codingDetails: [{ returnTaxYear: '2025-26', totalLiabilityAmount: 250.0, taxYearCoding: '2026-27' }],
      documentDetails: [
        {
          taxYear: '2025-26',
          documentId: '1455',
          documentDescription: 'ITSA- POA 2',
          documentDate: '2026-01-31',
          documentDueDate: '2026-07-31',
          originalAmount: 300.1,
          outstandingAmount: 300.1,
          interestOutstandingAmount: 4.27
        },
        { taxYear: '2026-27', documentId: '1456', documentDescription: 'ITSA- POA 2', documentDate: '2027-01-31', documentDueDate: '2027-07-31', originalAmount: 1500, outstandingAmount: 1500 },
        { taxYear: '2026-27', documentId: '1457', documentDescription: 'ITSA- POA 1', documentDate: '2026-12-01', documentDueDate: '2027-01-31', originalAmount: 1500, outstandingAmount: 1234.56 },
        { taxYear: '2025-26', documentId: '1458', documentDescription: 'TRM New Charge', documentDate: '2026-12-01', documentDueDate: '2027-01-31', originalAmount: 50, outstandingAmount: 0 }
      ],
      financialDetails: [{ taxYear: '2025-26', documentId: '1455', chargeType: 'ITSA POA 2' }]
    }
  },
  payments: {
    status: 200,
    body: {
      payments: [
        {
          paymentLot: '081203010024',
          paymentLotItem: '000001',
          paymentReference: 'GF874HJ',
          paymentAmount: 2000.0,
          paymentMethod: 'BCC',
          transactionDate: '2026-01-29',
          allocations: [
            { chargeReference: CHARGE_REF, periodKeyDescription: '2025-26 balancing payment', startDate: '2025-04-06', endDate: '2026-04-05', dueDate: '2026-01-31', amount: 1500.0, clearedAmount: 1500.0 },
            { chargeReference: 'XD000024425800', chargeDetail: { chargeTypeDescription: 'ITSA POA 1' }, dueDate: '2026-01-31', amount: 400.0 }
          ]
        },
        { paymentLot: '081203010025', paymentLotItem: '000001', paymentAmount: 99.99, paymentMethod: 'DIRECT DEBIT', transactionDate: '2026-02-03' }
      ]
    }
  },
  history: {
    status: 200,
    body: {
      chargeHistoryDetails: [
        {
          taxYear: '2025-26',
          transactionId: TXN,
          transactionDate: '2026-06-01',
          description: 'Balancing Charge Debit',
          totalAmount: 600.01,
          changeDate: '2026-06-05',
          changeReason: 'Customer Request',
          poaAdjustmentReason: '001'
        }
      ]
    }
  },
  penalties: {
    status: 200,
    body: {
      totalisations: { LSPTotalValue: 200, penalisedPrincipalTotal: 2000, LPPPostedTotal: 165.25, LPPEstimatedTotal: 15.26 },
      lateSubmissionPenalty: {
        summary: { activePenaltyPoints: 2, inactivePenaltyPoints: 1, regimeThreshold: 4, penaltyChargeAmount: 0, PoCAchievementDate: '2027-04-05' },
        details: [{ penaltyNumber: '12345678901234', penaltyOrder: '01', penaltyCategory: 'P', penaltyStatus: 'ACTIVE' }]
      },
      latePaymentPenalty: { details: [{ penaltyCategory: 'LPP1', penaltyChargeReference: 'XJ002616013599', penaltyStatus: 'P', penaltyAmountPosted: 165.25 }] }
    }
  },
  codingOut: {
    status: 200,
    body: {
      processingDate: '2026-11-01T10:00:00.000Z',
      taxCodeComponents: {
        payeUnderpayment: [{ componentIdentifier: '12345678910', amount: 125.5, relatedTaxYear: '2025-26', submittedOn: '2026-10-01T09:00:00.000Z', source: 'HMRC HELD' }],
        debt: [{ componentIdentifier: 12345678911, amount: 99.5, relatedTaxYear: '2025-26', submittedOn: '2026-10-01T09:00:00.000Z', source: 'HMRC HELD' }],
        inYearAdjustment: { componentIdentifier: '12345678912', amount: 25, relatedTaxYear: '2026-27', source: 'HMRC HELD' }
      },
      unmatchedCustomerSubmissions: {
        selfAssessmentUnderpayment: [{ componentIdentifier: '12345678913', amount: 10, relatedTaxYear: '2025-26', submittedOn: '2026-09-01T09:00:00.000Z' }]
      }
    }
  },
  codingOutSubmittedOnly: {
    status: 200,
    body: { unmatchedCustomerSubmissions: { payeUnderpayment: [{ componentIdentifier: '1', amount: 40, relatedTaxYear: '2025-26' }] } }
  },
  bissSe: {
    status: 200,
    body: { total: { income: 32000.0, expenses: 11000.5, additions: 500.0, deductions: 250.0 }, profit: { net: 21250.5, taxable: 21250.5 }, loss: { net: 0, taxable: 0 } }
  },
  bissUkpLoss: {
    status: 200,
    body: { total: { income: 4000.0, expenses: 5200.0 }, profit: { net: 0, taxable: 0 }, loss: { net: 1200.0, taxable: 1200.0 } }
  },
  notEnrolled: err(403, 'CLIENT_NOT_MTD_ENROLLED', 'The client is not enrolled for MTD ITSA'),
  notFound: err(404, 'MATCHING_RESOURCE_NOT_FOUND', 'Matching resource not found'),
  notAuthorised: err(403, 'CLIENT_OR_AGENT_NOT_AUTHORISED', 'The client or agent is not authorised')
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
  it('Self Assessment Accounts goes at 4.0 and BISS at 3.0, with the connection’s token and the fraud headers; the NINO is in the path only and never logged', async () => {
    expect(HMRC_APIS['self-assessment-accounts'].version).toBe(SA_ACCOUNTS_VERSION)
    expect(HMRC_APIS['business-income-source-summary'].version).toBe(BISS_VERSION)
    replies.push(FIX.balance, FIX.payments, FIX.history, FIX.history, FIX.penalties, FIX.codingOut, FIX.bissSe)
    const c = client()
    await getBalanceAndTransactions(c, target)
    await getPaymentsAndAllocations(c, target)
    await getChargeHistory(c, target, { transactionId: TXN })
    await getChargeHistory(c, target, { chargeReference: CHARGE_REF.toLowerCase() })
    await getPenalties(c, target)
    await getCodingOut(c, target, {}, { now })
    await getBusinessSummary(c, target, { businessId: SE, typeOfBusiness: 'self_employment' }, undefined, { now })
    expect(sent).toHaveLength(7)
    expect(sent.map((s) => (s.init.headers as Record<string, string>).Accept)).toEqual([...Array(6).fill('application/vnd.hmrc.4.0+json'), 'application/vnd.hmrc.3.0+json'])
    for (const s of sent) {
      expect(s.init.headers).toMatchObject({ Authorization: 'Bearer user-token', 'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT' })
      expect(s.init.method).toBe('GET')
      expect(s.init.body ?? null).toBeNull()
      expect(urlOf(s).pathname).toContain(`/${NINO}`)
      expect(urlOf(s).search).not.toContain(NINO)
      expect(s.url.startsWith(BASE)).toBe(true)
    }
    expect(sent.map((s) => urlOf(s).pathname)).toEqual([
      `/accounts/self-assessment/${NINO}/balance-and-transactions`,
      `/accounts/self-assessment/${NINO}/payments-and-allocations`,
      `/accounts/self-assessment/${NINO}/charges/transactionId/${TXN}`,
      `/accounts/self-assessment/${NINO}/charges/chargeReference/${CHARGE_REF}`,
      `/accounts/self-assessment/${NINO}/penalties`,
      `/accounts/self-assessment/${NINO}/2026-27/collected-tax`,
      `/individuals/self-assessment/income-summary/${NINO}/self-employment/2026-27/${SE}`
    ])
    expect(logRows().map((r) => [r.api, r.api_version, r.method, r.path_template])).toEqual([
      ['self-assessment-accounts', '4.0', 'GET', BALANCE_PATH],
      ['self-assessment-accounts', '4.0', 'GET', PAYMENTS_PATH],
      ['self-assessment-accounts', '4.0', 'GET', CHARGE_BY_TRANSACTION_PATH],
      ['self-assessment-accounts', '4.0', 'GET', CHARGE_BY_REFERENCE_PATH],
      ['self-assessment-accounts', '4.0', 'GET', PENALTIES_PATH],
      ['self-assessment-accounts', '4.0', 'GET', CODING_OUT_PATH],
      ['business-income-source-summary', '3.0', 'GET', BISS_PATH]
    ])
    const log = JSON.stringify(logRows())
    for (const secret of [NINO, SE, TXN, CHARGE_REF]) expect(log).not.toContain(secret)
  })

  it('is used in production only once access is confirmed (OD-31)', async () => {
    const shut = { environment: 'production' as const, productionSubscribed: false }
    await expect(getBalanceAndTransactions(client(), target, {}, shut)).rejects.toThrow(/only after HMRC confirms access/)
    await expect(getPaymentsAndAllocations(client(), target, {}, shut)).rejects.toThrow(/only after HMRC confirms access/)
    await expect(getChargeHistory(client(), target, { transactionId: TXN }, shut)).rejects.toThrow(/only after HMRC confirms access/)
    await expect(getPenalties(client(), target, shut)).rejects.toThrow(/only after HMRC confirms access/)
    await expect(getCodingOut(client(), target, {}, shut)).rejects.toThrow(/only after HMRC confirms access/)
    await expect(getBusinessSummary(client(), target, { businessId: SE, typeOfBusiness: 'self_employment' }, '2026-27', shut)).rejects.toThrow(/only after HMRC confirms access/)
    await expect(getYearToDateSummaries(client(), target, [{ businessId: SE, typeOfBusiness: 'self_employment' }], '2026-27', shut)).rejects.toThrow(/only after HMRC confirms access/)
    expect(sent).toHaveLength(0)
  })

  it('a client not signed up is a typed result; HMRC’s other refusals are the pipeline’s errors, unchanged', async () => {
    replies.push(FIX.notEnrolled, FIX.notEnrolled, FIX.notEnrolled, FIX.notEnrolled, FIX.notEnrolled, FIX.notEnrolled)
    const c = client()
    expect(await getBalanceAndTransactions(c, target)).toEqual({ kind: 'not-enrolled' })
    expect(await getPaymentsAndAllocations(c, target)).toEqual({ kind: 'not-enrolled' })
    expect(await getChargeHistory(c, target, { transactionId: TXN })).toEqual({ kind: 'not-enrolled' })
    expect(await getPenalties(c, target)).toEqual({ kind: 'not-enrolled' })
    expect(await getCodingOut(c, target, { taxYear: '2026-27' })).toEqual({ kind: 'not-enrolled' })
    expect(await getBusinessSummary(c, target, { businessId: SE, typeOfBusiness: 'self_employment' }, '2026-27')).toEqual({ kind: 'not-enrolled' })
    replies.push(FIX.notAuthorised, FIX.notAuthorised)
    await expect(getBalanceAndTransactions(c, target)).rejects.toBeInstanceOf(HmrcCallError)
    await expect(getBusinessSummary(c, target, { businessId: SE, typeOfBusiness: 'self_employment' }, '2026-27')).rejects.toMatchObject({ outcome: 'not-authorised' })
  })
})

describe('Self Assessment Accounts 4.0', () => {
  it('reads the balance: overdue, payable now and pending with due dates, the total, coded out, and the next payments on account, in whole pence', async () => {
    replies.push(FIX.balance)
    const r = await getBalanceAndTransactions(client(), target, {}, { kind: 'batch' })
    expect(queryOf(sent[0])).toEqual({ onlyOpenItems: 'true', calculateAccruedInterest: 'true' })
    expect(sent[0].init.headers).toMatchObject({ 'Gov-Client-Connection-Method': 'BATCH_PROCESS_DIRECT' })
    if (r.kind !== 'balance') throw new Error('expected a balance')
    expect(r.summary).toEqual({
      overduePence: 30010,
      overdueSince: '2026-07-31',
      payableNowPence: 123456,
      payableDueOn: '2027-01-31',
      pendingPence: 150000,
      pendingDueOn: '2027-07-31',
      totalBalancePence: 303466,
      codedOutPence: 25000,
      availableCreditPence: 0,
      nextPaymentsOnAccount: [
        { taxYear: '2025-26', description: 'ITSA- POA 2', dueOn: '2026-07-31', outstandingPence: 30010 },
        { taxYear: '2026-27', description: 'ITSA- POA 1', dueOn: '2027-01-31', outstandingPence: 123456 },
        { taxYear: '2026-27', description: 'ITSA- POA 2', dueOn: '2027-07-31', outstandingPence: 150000 }
      ]
    })
    expect(r.details).toHaveLength(4)
    expect(r.details[0]).toEqual({
      taxYear: '2025-26',
      transactionId: '1455',
      description: 'ITSA- POA 2',
      documentDate: '2026-01-31',
      dueOn: '2026-07-31',
      originalPence: 30010,
      outstandingPence: 30010,
      accruingInterestPence: 427,
      paymentOnAccount: true
    })
    expect(r.details[3]).toMatchObject({ transactionId: '1458', paymentOnAccount: false, outstandingPence: 0 })
    expect(JSON.stringify(r)).not.toContain(NINO)
  })

  it('reads a window with both dates, refusing half a window or one out of order before anything is sent', async () => {
    replies.push(FIX.balance)
    await getBalanceAndTransactions(client(), target, { from: '2025-04-06', to: '2026-04-05' })
    expect(queryOf(sent[0])).toEqual({ fromDate: '2025-04-06', toDate: '2026-04-05', calculateAccruedInterest: 'true' })
    await expect(getBalanceAndTransactions(client(), target, { from: '2025-04-06' })).rejects.toThrow(/both dates or neither/)
    await expect(getBalanceAndTransactions(client(), target, { from: '2026-04-06', to: '2026-04-05' })).rejects.toThrow(/after the to date/)
    await expect(getPaymentsAndAllocations(client(), target, { from: '2026-02-30', to: '2026-04-05' })).rejects.toThrow(/real dates/)
    expect(sent).toHaveLength(1)
  })

  it('HMRC’s 404 is an empty balance, no payments, no history, no penalties and no coding out', async () => {
    replies.push(FIX.notFound, FIX.notFound, FIX.notFound, FIX.notFound, FIX.notFound)
    const c = client()
    const balance = await getBalanceAndTransactions(c, target)
    expect(balance).toMatchObject({ kind: 'balance', details: [], summary: { overduePence: null, payableNowPence: null, pendingPence: null, totalBalancePence: null, nextPaymentsOnAccount: [] } })
    expect(await getPaymentsAndAllocations(c, target)).toEqual({ kind: 'payments', summary: { count: 0, totalPaidPence: 0, allocatedPence: 0, unallocatedPence: 0 }, details: [] })
    expect(await getChargeHistory(c, target, { chargeReference: CHARGE_REF })).toEqual({ kind: 'history', changes: [] })
    expect(await getPenalties(c, target)).toEqual({
      kind: 'penalties',
      penalties: { activePoints: 0, inactivePoints: 0, threshold: null, chargesPence: 0, lppPostedPence: 0, lppEstimatedPence: 0, details: { lateSubmission: [], latePayment: [] } }
    })
    expect(await getCodingOut(c, target, { taxYear: '2026-27' })).toEqual({ kind: 'coding-out', taxYear: '2026-27', status: 'none', heldPence: 0, submittedPence: 0, components: [] })
  })

  it('reads payments and how HMRC used them, with their totals', async () => {
    replies.push(FIX.payments)
    const r = await getPaymentsAndAllocations(client(), target, { from: '2026-01-01', to: '2026-03-31' })
    expect(queryOf(sent[0])).toEqual({ fromDate: '2026-01-01', toDate: '2026-03-31' })
    if (r.kind !== 'payments') throw new Error('expected payments')
    expect(r.summary).toEqual({ count: 2, totalPaidPence: 209999, allocatedPence: 190000, unallocatedPence: 19999 })
    expect(r.details[0]).toEqual({
      paymentReference: 'GF874HJ',
      paymentLot: '081203010024',
      paymentLotItem: '000001',
      method: 'BCC',
      receivedOn: '2026-01-29',
      amountPence: 200000,
      allocations: [
        { chargeReference: CHARGE_REF, description: '2025-26 balancing payment', periodFrom: '2025-04-06', periodTo: '2026-04-05', dueOn: '2026-01-31', amountPence: 150000, clearedPence: 150000 },
        { chargeReference: 'XD000024425800', description: 'ITSA POA 1', periodFrom: null, periodTo: null, dueOn: '2026-01-31', amountPence: 40000, clearedPence: null }
      ]
    })
    expect(r.details[1]).toMatchObject({ paymentReference: null, method: 'DIRECT DEBIT', amountPence: 9999, allocations: [] })
  })

  it('reads one payment by its lot and item, both or neither', async () => {
    replies.push(FIX.payments)
    await getPaymentsAndAllocations(client(), target, { paymentLot: '081203010024', paymentLotItem: '000001' })
    expect(queryOf(sent[0])).toEqual({ paymentLot: '081203010024', paymentLotItem: '000001' })
    await expect(getPaymentsAndAllocations(client(), target, { paymentLot: '081203010024' })).rejects.toThrow(/both its lot and its item/)
    await expect(getPaymentsAndAllocations(client(), target, { paymentLot: 'bad lot!', paymentLotItem: '1' })).rejects.toThrow(/letters and digits/)
    expect(sent).toHaveLength(1)
  })

  it('reads a charge’s history by transaction id or charge reference, refusing a malformed one before sending', async () => {
    replies.push(FIX.history)
    expect(await getChargeHistory(client(), target, { transactionId: TXN })).toEqual({
      kind: 'history',
      changes: [
        {
          taxYear: '2025-26',
          transactionId: TXN,
          transactionDate: '2026-06-01',
          description: 'Balancing Charge Debit',
          totalPence: 60001,
          changedOn: '2026-06-05',
          changeReason: 'Customer Request',
          poaAdjustmentReason: '001'
        }
      ]
    })
    await expect(getChargeHistory(client(), target, { transactionId: 'X1234567890AB' })).rejects.toThrow(/transaction id/)
    await expect(getChargeHistory(client(), target, { chargeReference: 'XD0000244257' })).rejects.toThrow(/charge reference/)
    expect(sent).toHaveLength(1)
  })

  it('reads the Income Tax penalties as sa_penalties stores them', async () => {
    replies.push(FIX.penalties)
    const r = await getPenalties(client(), target)
    expect(r).toEqual({
      kind: 'penalties',
      penalties: {
        activePoints: 2,
        inactivePoints: 1,
        threshold: 4,
        chargesPence: 0,
        lppPostedPence: 16525,
        lppEstimatedPence: 1526,
        details: {
          lateSubmission: [{ penaltyNumber: '12345678901234', penaltyOrder: '01', penaltyCategory: 'P', penaltyStatus: 'ACTIVE' }],
          latePayment: [{ penaltyCategory: 'LPP1', penaltyChargeReference: 'XJ002616013599', penaltyStatus: 'P', penaltyAmountPosted: 165.25 }]
        }
      }
    })
  })

  it('reads coding out: what HMRC holds to collect through the tax code, and what was submitted and is unmatched', async () => {
    replies.push(FIX.codingOut, FIX.codingOutSubmittedOnly)
    const c = client()
    const r = await getCodingOut(c, target, { taxYear: '2025-26' })
    expect(urlOf(sent[0]).pathname).toBe(`/accounts/self-assessment/${NINO}/2025-26/collected-tax`)
    expect(r).toEqual({
      kind: 'coding-out',
      taxYear: '2025-26',
      status: 'hmrc_held',
      heldPence: 25000,
      submittedPence: 1000,
      components: [
        { kind: 'paye_underpayment', source: 'hmrc_held', id: '12345678910', amountPence: 12550, relatedTaxYear: '2025-26', submittedOn: '2026-10-01T09:00:00.000Z' },
        { kind: 'debt', source: 'hmrc_held', id: '12345678911', amountPence: 9950, relatedTaxYear: '2025-26', submittedOn: '2026-10-01T09:00:00.000Z' },
        { kind: 'in_year_adjustment', source: 'hmrc_held', id: '12345678912', amountPence: 2500, relatedTaxYear: '2026-27', submittedOn: null },
        { kind: 'self_assessment_underpayment', source: 'customer', id: '12345678913', amountPence: 1000, relatedTaxYear: '2025-26', submittedOn: '2026-09-01T09:00:00.000Z' }
      ]
    })
    expect(await getCodingOut(c, target, { taxYear: '2025-26' })).toMatchObject({ status: 'customer_submitted', heldPence: 0, submittedPence: 4000 })
    await expect(getCodingOut(c, target, { taxYear: '2025-2026' })).rejects.toThrow(/tax year/)
  })

  it('refuses an answer it cannot read rather than half reading it', async () => {
    replies.push({ status: 200, body: { documentDetails: [{ documentDescription: 'ITSA- POA 1', outstandingAmount: 10 }] } }, { status: 200, body: { payments: 'none' } })
    const c = client()
    await expect(getBalanceAndTransactions(c, target)).rejects.toBeInstanceOf(ItsaAnswerError)
    await expect(getPaymentsAndAllocations(c, target)).rejects.toBeInstanceOf(ItsaAnswerError)
  })

  it('refuses a malformed NINO before anything is sent', async () => {
    await expect(getPenalties(client(), { ...target, nino: 'QQ123456Z' })).rejects.toThrow(/National Insurance number/)
    expect(sent).toHaveLength(0)
  })
})

describe('Business Income Source Summary 3.0', () => {
  it('returns one business’s year-to-date totals and its profit, in whole pence', async () => {
    replies.push(FIX.bissSe)
    const r = await getBusinessSummary(client(), target, { businessId: SE.toLowerCase(), typeOfBusiness: 'self_employment' }, '2026-27')
    expect(r).toEqual({
      kind: 'summary',
      summary: {
        businessId: SE,
        typeOfBusiness: 'self_employment',
        taxYear: '2026-27',
        incomePence: 3200000,
        expensesPence: 1100050,
        additionsPence: 50000,
        deductionsPence: 25000,
        netProfitPence: 2125050,
        taxableProfitPence: 2125050,
        netLossPence: 0,
        taxableLossPence: 0,
        profitOrLossPence: 2125050
      }
    })
    expect(JSON.stringify(r)).not.toContain(NINO)
  })

  it('reads every business for the year: a loss is negative, nothing yet is listed, and an unspecified property business is not asked for', async () => {
    replies.push(FIX.bissSe, FIX.bissUkpLoss, FIX.notFound)
    const r = await getYearToDateSummaries(
      client(),
      target,
      [
        { businessId: SE, typeOfBusiness: 'self_employment' },
        { businessId: UKP, typeOfBusiness: 'uk_property' },
        { businessId: 'XFIS12345678912', typeOfBusiness: 'foreign_property' },
        { businessId: 'XPIS12345678913', typeOfBusiness: 'property_unspecified' }
      ],
      undefined,
      { now, kind: 'batch' }
    )
    expect(sent.map((s) => urlOf(s).pathname)).toEqual([
      `/individuals/self-assessment/income-summary/${NINO}/self-employment/2026-27/${SE}`,
      `/individuals/self-assessment/income-summary/${NINO}/uk-property/2026-27/${UKP}`,
      `/individuals/self-assessment/income-summary/${NINO}/foreign-property/2026-27/XFIS12345678912`
    ])
    if (r.kind !== 'summaries') throw new Error('expected summaries')
    expect(r.taxYear).toBe('2026-27')
    expect(r.summaries.map((s) => [s.businessId, s.profitOrLossPence])).toEqual([
      [SE, 2125050],
      [UKP, -120000]
    ])
    expect(r.summaries[1]).toMatchObject({ additionsPence: null, deductionsPence: null, netLossPence: 120000, taxableLossPence: 120000 })
    expect(r.noFigures).toEqual(['XFIS12345678912'])
    expect(r.notAsked).toEqual(['XPIS12345678913'])
  })

  it('stops at not signed up, and refuses a bad business before sending', async () => {
    replies.push(FIX.notEnrolled)
    expect(await getYearToDateSummaries(client(), target, [{ businessId: SE, typeOfBusiness: 'self_employment' }, { businessId: UKP, typeOfBusiness: 'uk_property' }], '2026-27')).toEqual({ kind: 'not-enrolled' })
    expect(sent).toHaveLength(1)
    await expect(getBusinessSummary(client(), target, { businessId: 'XAIS1234', typeOfBusiness: 'self_employment' }, '2026-27')).rejects.toThrow(/business id/)
    await expect(getBusinessSummary(client(), target, { businessId: UKP, typeOfBusiness: 'property_unspecified' }, '2026-27')).rejects.toThrow(/self-employment, UK property or foreign property/)
    expect(sent).toHaveLength(1)
  })

  it('refuses an answer with no profit or loss', async () => {
    replies.push({ status: 200, body: { total: { income: 1 } } })
    await expect(getBusinessSummary(client(), target, { businessId: SE, typeOfBusiness: 'self_employment' }, '2026-27')).rejects.toBeInstanceOf(ItsaAnswerError)
  })
})
