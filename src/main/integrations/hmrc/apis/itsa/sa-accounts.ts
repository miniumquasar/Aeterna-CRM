/**
 * HMRC's Self Assessment Accounts API, **version 4.0** (pinned in config.ts:
 * `Accept: application/vnd.hmrc.4.0+json`), **reads only**, for Release 2,
 * Income Tax read-only (07 §25.1; C11.9, P8.79). A hand-written client of
 * the read endpoints the CRM uses (creating, amending and deleting the
 * coding-out amounts are writes, and later):
 *
 *   GET /accounts/self-assessment/{nino}/balance-and-transactions                         the balance and the charges behind it
 *   GET /accounts/self-assessment/{nino}/payments-and-allocations                         payments and how HMRC used them
 *   GET /accounts/self-assessment/{nino}/charges/transactionId/{transactionId}            one charge's history
 *   GET /accounts/self-assessment/{nino}/charges/chargeReference/{chargeReference}        the same, by charge reference
 *   GET /accounts/self-assessment/{nino}/penalties                                        Income Tax penalties under MTD
 *   GET /accounts/self-assessment/{nino}/{taxYear}/collected-tax                          coding out
 *
 * `getBalanceAndTransactions` and `getPaymentsAndAllocations` return the two
 * parts `sa_account_snapshots` (1228) stores: a `summary` (the balance:
 * overdue, payable now and pending, each with its due date, the total, the
 * amount coded out and the next payments on account; or the payments'
 * totals) and the `details` behind it, amounts in whole pence and dates as
 * civil dates, never a NINO or HMRC's whole answer. `getPenalties` returns
 * what `sa_penalties` (1229) stores. `getChargeHistory` and `getCodingOut`
 * are read when a person opens them; nothing stores them yet.
 *
 * HMRC holds data only since the client's MTD sign-up. A 404 is "nothing
 * held": an empty balance, no payments, no history, no penalties, no
 * coding out. `CLIENT_NOT_MTD_ENROLLED` is `{ kind: 'not-enrolled' }`, as in
 * individual-details.ts. Everything else is the pipeline's HmrcCallError.
 *
 * **Main agent only** (07 §27.3): the gate is the Income Tax sync's (P8.81),
 * read from `hmrc_relationships.agent_type` at the time of the call; HMRC
 * refuses a supporting agent itself, and that refusal is the pipeline's
 * HmrcCallError. The NINO and the identifiers are path values,
 * percent-encoded by the pipeline and never logged; dates go in the query,
 * which is sent and never logged. Release 2's production gate is
 * `incomeTaxAvailableIn` (OD-31). Nothing here ever changes a deadline.
 *
 * The penalties endpoint's document is read with the keys of HMRC's VAT
 * penalties document (`totalisations`, `lateSubmissionPenalty.summary`,
 * `latePaymentPenalty.details`), which `sa_penalties` mirrors; recording
 * the fixtures from the sandbox (P8.65c) checks the path and the keys
 * against HMRC's own answer.
 */
import { compareDates, isCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { taxYearOf } from '@shared/domain/deadlines'
import {
  ItsaAnswerError,
  common,
  dateOr,
  gate,
  isNotEnrolled,
  ninoOf,
  obj,
  penceOf,
  str,
  taxYearArg,
  taxYearOr,
  type ItsaApiClient,
  type ItsaOptions,
  type ItsaTarget
} from './individual-details'

export const BALANCE_PATH = '/accounts/self-assessment/{nino}/balance-and-transactions'
export const PAYMENTS_PATH = '/accounts/self-assessment/{nino}/payments-and-allocations'
export const CHARGE_BY_TRANSACTION_PATH = '/accounts/self-assessment/{nino}/charges/transactionId/{transactionId}'
export const CHARGE_BY_REFERENCE_PATH = '/accounts/self-assessment/{nino}/charges/chargeReference/{chargeReference}'
export const PENALTIES_PATH = '/accounts/self-assessment/{nino}/penalties'
export const CODING_OUT_PATH = '/accounts/self-assessment/{nino}/{taxYear}/collected-tax'

/** The one version used, for reads only. */
export const SA_ACCOUNTS_VERSION = '4.0'

/** HMRC's transactionId: letters and digits, at most 12. */
export const TRANSACTION_ID = /^[0-9A-Za-z]{1,12}$/
/** HMRC's charge reference: two letters and 12 digits ('XD000024425799'). */
export const CHARGE_REFERENCE = /^[A-Za-z]{2}\d{12}$/
const PAYMENT_LOT = /^[0-9A-Za-z]{1,12}$/
const PAYMENT_LOT_ITEM = /^[0-9A-Za-z]{1,6}$/

const API = 'Self Assessment Accounts'

/** One charge or credit behind the balance, as the `details` of the balance part. */
export interface SaTransaction {
  taxYear: string | null
  /** HMRC's documentId (the transaction id the charge history is read by). */
  transactionId: string
  /** HMRC's words, as given ('ITSA- POA 1'). */
  description: string | null
  documentDate: CivilDate | null
  dueOn: CivilDate | null
  originalPence: number | null
  outstandingPence: number | null
  /** Late-payment interest still accruing on it; null when HMRC gives none. */
  accruingInterestPence: number | null
  /** True when HMRC's description names a payment on account. */
  paymentOnAccount: boolean
}

/** The balance, as the `summary` of the balance part; amounts in whole pence, null where HMRC gives none. */
export interface SaBalance {
  overduePence: number | null
  /** The earliest due date among the overdue amounts. */
  overdueSince: CivilDate | null
  payableNowPence: number | null
  payableDueOn: CivilDate | null
  /** Pending: what falls due next (the next payment on account), with its due date. */
  pendingPence: number | null
  pendingDueOn: CivilDate | null
  totalBalancePence: number | null
  /** The amount HMRC collects through the client's tax code. */
  codedOutPence: number | null
  /** Credit on the account the client may use. */
  availableCreditPence: number | null
  /** The payments on account not yet paid, earliest due first. */
  nextPaymentsOnAccount: Array<{ taxYear: string | null; description: string | null; dueOn: CivilDate; outstandingPence: number }>
}

export type SaBalanceResult = { kind: 'balance'; summary: SaBalance; details: SaTransaction[] } | { kind: 'not-enrolled' }

/** One allocation of a payment: the charge it paid. */
export interface SaAllocation {
  chargeReference: string | null
  /** HMRC's words for the period or charge. */
  description: string | null
  periodFrom: CivilDate | null
  periodTo: CivilDate | null
  dueOn: CivilDate | null
  amountPence: number | null
  clearedPence: number | null
}

/** One payment and how HMRC used it, as the `details` of the payments part. */
export interface SaPayment {
  paymentReference: string | null
  /** HMRC's payment lot and item, the pair one payment is read by. */
  paymentLot: string | null
  paymentLotItem: string | null
  /** HMRC's paymentMethod, as given. */
  method: string | null
  receivedOn: CivilDate | null
  amountPence: number | null
  allocations: SaAllocation[]
}

/** The payments' totals, as the `summary` of the payments part. */
export interface SaPaymentsSummary {
  count: number
  totalPaidPence: number
  allocatedPence: number
  /** Paid but not yet used against a charge (never below 0). */
  unallocatedPence: number
}

export type SaPaymentsResult = { kind: 'payments'; summary: SaPaymentsSummary; details: SaPayment[] } | { kind: 'not-enrolled' }

/** One change to a charge. */
export interface SaChargeChange {
  taxYear: string | null
  transactionId: string | null
  transactionDate: CivilDate | null
  description: string | null
  totalPence: number | null
  changedOn: CivilDate | null
  changeReason: string | null
  /** HMRC's code for why a payment on account was reduced; null otherwise. */
  poaAdjustmentReason: string | null
}

export type SaChargeHistoryResult = { kind: 'history'; changes: SaChargeChange[] } | { kind: 'not-enrolled' }

/** The penalties document, as `sa_penalties` stores it. */
export interface SaPenalties {
  activePoints: number
  inactivePoints: number
  /** The points at which a penalty is charged; null when HMRC gives no late-submission summary. */
  threshold: number | null
  chargesPence: number
  lppPostedPence: number
  lppEstimatedPence: number
  details: { lateSubmission: Array<Record<string, unknown>>; latePayment: Array<Record<string, unknown>> }
}

export type SaPenaltiesResult = { kind: 'penalties'; penalties: SaPenalties } | { kind: 'not-enrolled' }

export type SaCodingOutKind = 'paye_underpayment' | 'self_assessment_underpayment' | 'debt' | 'in_year_adjustment'
export type SaCodingOutSource = 'hmrc_held' | 'customer'

/** One amount HMRC collects, or was asked to collect, through the tax code. */
export interface SaCodingOutComponent {
  kind: SaCodingOutKind
  source: SaCodingOutSource
  /** HMRC's componentIdentifier; null when HMRC gives none. */
  id: string | null
  amountPence: number
  relatedTaxYear: string | null
  submittedOn: string | null
}

/**
 * Coding out for a tax year: `hmrc_held` when HMRC holds amounts to
 * collect through the tax code, `customer_submitted` when only the
 * client's (or agent's) submission is there, unmatched, and `none`.
 */
export type SaCodingOutStatus = 'hmrc_held' | 'customer_submitted' | 'none'

export type SaCodingOutResult =
  | { kind: 'coding-out'; taxYear: string; status: SaCodingOutStatus; heldPence: number; submittedPence: number; components: SaCodingOutComponent[] }
  | { kind: 'not-enrolled' }

export interface SaWindow {
  /** Both dates or neither. */
  from?: string
  to?: string
}

export interface PaymentsQuery extends SaWindow {
  /** One payment: its lot and item together. */
  paymentLot?: string
  paymentLotItem?: string
}

export type ChargeHistoryQuery = { transactionId: string } | { chargeReference: string }

const nonNegative = (v: unknown): number => Math.max(0, penceOf(v) ?? 0)
const objects = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [])
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0)
const POA = /\bPOA\b|payment on account/i

function listOf(v: unknown, what: string): unknown[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) throw new ItsaAnswerError(API, `the ${what} are not a list`)
  return v
}

/** The window as HMRC takes it: both real dates in order, or neither. */
export function windowQuery(w: SaWindow): { fromDate?: string; toDate?: string } {
  if ((w.from === undefined) !== (w.to === undefined)) throw new Error('A Self Assessment account is read with both dates or neither.')
  if (w.from === undefined || w.to === undefined) return {}
  if (!isCivilDate(w.from) || !isCivilDate(w.to)) throw new Error('The dates are real dates, YYYY-MM-DD.')
  if (compareDates(w.from, w.to) > 0) throw new Error('The from date is after the to date.')
  return { fromDate: w.from, toDate: w.to }
}

/** One charge or credit of `documentDetails`, or an ItsaAnswerError: a charge with no id cannot be traced. */
export function readTransaction(raw: unknown): SaTransaction {
  const d = obj(raw)
  const id = str(d.documentId) ?? str(d.transactionId)
  if (id === null) throw new ItsaAnswerError(API, 'a charge has no id')
  const description = str(d.documentDescription) ?? str(d.documentText)
  return {
    taxYear: taxYearOr(d.taxYear),
    transactionId: id,
    description,
    documentDate: dateOr(d.documentDate),
    dueOn: dateOr(d.documentDueDate),
    originalPence: penceOf(d.originalAmount),
    outstandingPence: penceOf(d.outstandingAmount),
    accruingInterestPence: penceOf(d.interestOutstandingAmount) ?? penceOf(d.latePaymentInterestAmount),
    paymentOnAccount: description !== null && POA.test(description)
  }
}

/** HMRC's balance-and-transactions answer: the balance and the charges behind it, in HMRC's order. */
export function readBalance(body: unknown): { summary: SaBalance; details: SaTransaction[] } {
  const b = obj(body)
  const bal = obj(b.balanceDetails)
  const details = listOf(b.documentDetails, 'charges').map(readTransaction)
  const nextPaymentsOnAccount = details
    .filter((t): t is SaTransaction & { dueOn: CivilDate; outstandingPence: number } => t.paymentOnAccount && t.dueOn !== null && (t.outstandingPence ?? 0) > 0)
    .sort((a, c) => compareDates(a.dueOn, c.dueOn))
    .map((t) => ({ taxYear: t.taxYear, description: t.description, dueOn: t.dueOn, outstandingPence: t.outstandingPence }))
  return {
    summary: {
      overduePence: penceOf(bal.overdueAmount),
      overdueSince: dateOr(bal.earliestPaymentDateOverDue),
      payableNowPence: penceOf(bal.payableAmount),
      payableDueOn: dateOr(bal.payableDueDate),
      pendingPence: penceOf(bal.pendingChargeDueAmount),
      pendingDueOn: dateOr(bal.pendingChargeDueDate),
      totalBalancePence: penceOf(bal.totalBalance),
      codedOutPence: penceOf(bal.amountCodedOut),
      availableCreditPence: penceOf(bal.availableCredit) ?? penceOf(bal.totalCreditAvailable),
      nextPaymentsOnAccount
    },
    details
  }
}

function readAllocation(raw: unknown): SaAllocation {
  const a = obj(raw)
  const charge = obj(a.chargeDetail)
  return {
    chargeReference: str(a.chargeReference),
    description: str(a.periodKeyDescription) ?? str(charge.chargeTypeDescription) ?? str(charge.documentTypeDescription),
    periodFrom: dateOr(a.startDate),
    periodTo: dateOr(a.endDate),
    dueOn: dateOr(a.dueDate),
    amountPence: penceOf(a.amount),
    clearedPence: penceOf(a.clearedAmount)
  }
}

/** HMRC's payments-and-allocations answer: each payment with its allocations, in HMRC's order, and their totals. */
export function readPayments(body: unknown): { summary: SaPaymentsSummary; details: SaPayment[] } {
  const details = listOf(obj(body).payments, 'payments').map((raw): SaPayment => {
    const p = obj(raw)
    return {
      paymentReference: str(p.paymentReference),
      paymentLot: str(p.paymentLot),
      paymentLotItem: str(p.paymentLotItem),
      method: str(p.paymentMethod),
      receivedOn: dateOr(p.transactionDate) ?? dateOr(p.paymentDate),
      amountPence: penceOf(p.paymentAmount) ?? penceOf(p.amount),
      allocations: listOf(p.allocations, 'allocations').map(readAllocation)
    }
  })
  let totalPaidPence = 0
  let allocatedPence = 0
  let unallocatedPence = 0
  for (const p of details) {
    const paid = Math.abs(p.amountPence ?? 0)
    const used = p.allocations.reduce((s, a) => s + Math.abs(a.amountPence ?? 0), 0)
    totalPaidPence += paid
    allocatedPence += used
    unallocatedPence += Math.max(0, paid - used)
  }
  return { summary: { count: details.length, totalPaidPence, allocatedPence, unallocatedPence }, details }
}

/** HMRC's charge history answer, in HMRC's order. */
export function readChargeHistory(body: unknown): SaChargeChange[] {
  return listOf(obj(body).chargeHistoryDetails, 'changes').map((raw) => {
    const c = obj(raw)
    return {
      taxYear: taxYearOr(c.taxYear),
      transactionId: str(c.transactionId),
      transactionDate: dateOr(c.transactionDate),
      description: str(c.description),
      totalPence: penceOf(c.totalAmount),
      changedOn: dateOr(c.changeDate),
      changeReason: str(c.changeReason),
      poaAdjustmentReason: str(c.poaAdjustmentReason)
    }
  })
}

/** HMRC's penalties document, as `sa_penalties` stores it: counts and amounts never below 0. */
export function readPenalties(body: unknown): SaPenalties {
  const b = obj(body)
  const totals = obj(b.totalisations)
  const lsp = obj(b.lateSubmissionPenalty)
  const summary = lsp.summary === undefined ? null : obj(lsp.summary)
  const t = summary?.regimeThreshold
  return {
    activePoints: count(summary?.activePenaltyPoints),
    inactivePoints: count(summary?.inactivePenaltyPoints),
    threshold: typeof t === 'number' && Number.isInteger(t) && t > 0 ? t : null,
    chargesPence: nonNegative(summary?.penaltyChargeAmount),
    lppPostedPence: nonNegative(totals.LPPPostedTotal),
    lppEstimatedPence: nonNegative(totals.LPPEstimatedTotal),
    details: { lateSubmission: objects(lsp.details), latePayment: objects(obj(b.latePaymentPenalty).details) }
  }
}

const CODING_KINDS: ReadonlyArray<[string, SaCodingOutKind]> = [
  ['payeUnderpayment', 'paye_underpayment'],
  ['selfAssessmentUnderpayment', 'self_assessment_underpayment'],
  ['debt', 'debt'],
  ['inYearAdjustment', 'in_year_adjustment']
]

function readComponents(group: unknown, fallback: SaCodingOutSource): SaCodingOutComponent[] {
  const g = obj(group)
  const out: SaCodingOutComponent[] = []
  for (const [key, kind] of CODING_KINDS) {
    const v = g[key]
    for (const raw of Array.isArray(v) ? v : v === undefined ? [] : [v]) {
      const c = obj(raw)
      const amountPence = penceOf(c.amount)
      if (amountPence === null) throw new ItsaAnswerError(API, 'a coding-out amount has no amount')
      const source = str(c.source)?.toUpperCase()
      out.push({
        kind,
        source: source === 'HMRC HELD' ? 'hmrc_held' : source === 'CUSTOMER' ? 'customer' : fallback,
        id: str(c.componentIdentifier) ?? (typeof c.componentIdentifier === 'number' ? String(c.componentIdentifier) : null),
        amountPence,
        relatedTaxYear: taxYearOr(c.relatedTaxYear),
        submittedOn: str(c.submittedOn)
      })
    }
  }
  return out
}

/** HMRC's collected-tax answer: what HMRC holds (`taxCodeComponents`) and what was submitted and is unmatched. */
export function readCodingOut(body: unknown, taxYear: string): Extract<SaCodingOutResult, { kind: 'coding-out' }> {
  const b = obj(body)
  const components = [...readComponents(b.taxCodeComponents, 'hmrc_held'), ...readComponents(b.unmatchedCustomerSubmissions, 'customer')]
  const sum = (s: SaCodingOutSource): number => components.filter((c) => c.source === s).reduce((t, c) => t + c.amountPence, 0)
  const heldPence = sum('hmrc_held')
  const submittedPence = sum('customer')
  const held = components.some((c) => c.source === 'hmrc_held')
  const submitted = components.some((c) => c.source === 'customer')
  return { kind: 'coding-out', taxYear, status: held ? 'hmrc_held' : submitted ? 'customer_submitted' : 'none', heldPence, submittedPence, components }
}

async function read<T>(client: ItsaApiClient, target: ItsaTarget, o: ItsaOptions, path: string, params: Record<string, string>, query: Record<string, string | undefined>, reader: (body: unknown) => T): Promise<T | { kind: 'not-enrolled' }> {
  gate(o)
  const nino = ninoOf(target)
  try {
    const r = await client.call({ ...common('self-assessment-accounts', target, o), method: 'GET', path, params: { nino, ...params }, query })
    return reader(r.nothingHeld ? null : r.body)
  } catch (err) {
    if (isNotEnrolled(err)) return { kind: 'not-enrolled' }
    throw err
  }
}

/**
 * The balance and the charges behind it: with no window, only the open
 * items (what is still owed or in credit); with one, everything in it.
 * HMRC's 404 is an empty balance.
 */
export async function getBalanceAndTransactions(client: ItsaApiClient, target: ItsaTarget, w: SaWindow = {}, o: ItsaOptions = {}): Promise<SaBalanceResult> {
  const range = windowQuery(w)
  const query = range.fromDate === undefined ? { onlyOpenItems: 'true', calculateAccruedInterest: 'true' } : { ...range, calculateAccruedInterest: 'true' }
  return read(client, target, o, BALANCE_PATH, {}, query, (body): SaBalanceResult => ({ kind: 'balance', ...readBalance(body) }))
}

/** The payments and how HMRC used them, in a window or one payment by lot and item. HMRC's 404 is no payments. */
export async function getPaymentsAndAllocations(client: ItsaApiClient, target: ItsaTarget, q: PaymentsQuery = {}, o: ItsaOptions = {}): Promise<SaPaymentsResult> {
  const range = windowQuery(q)
  if ((q.paymentLot === undefined) !== (q.paymentLotItem === undefined)) throw new Error('One payment is read with both its lot and its item.')
  if (q.paymentLot !== undefined && (!PAYMENT_LOT.test(q.paymentLot) || !PAYMENT_LOT_ITEM.test(q.paymentLotItem ?? ''))) throw new Error('A payment lot and item are letters and digits only.')
  const query = { ...range, paymentLot: q.paymentLot, paymentLotItem: q.paymentLotItem }
  return read(client, target, o, PAYMENTS_PATH, {}, query, (body): SaPaymentsResult => ({ kind: 'payments', ...readPayments(body) }))
}

/** One charge's history, by HMRC's transaction id or by its charge reference. HMRC's 404 is no history. */
export async function getChargeHistory(client: ItsaApiClient, target: ItsaTarget, q: ChargeHistoryQuery, o: ItsaOptions = {}): Promise<SaChargeHistoryResult> {
  const reader = (body: unknown): SaChargeHistoryResult => ({ kind: 'history', changes: readChargeHistory(body) })
  if ('transactionId' in q) {
    const id = q.transactionId.trim()
    if (!TRANSACTION_ID.test(id)) throw new Error('An HMRC transaction id is up to 12 letters and digits.')
    return read(client, target, o, CHARGE_BY_TRANSACTION_PATH, { transactionId: id }, {}, reader)
  }
  const ref = q.chargeReference.trim().toUpperCase()
  if (!CHARGE_REFERENCE.test(ref)) throw new Error('An HMRC charge reference is two letters and 12 digits.')
  return read(client, target, o, CHARGE_BY_REFERENCE_PATH, { chargeReference: ref }, {}, reader)
}

/** The client's Income Tax penalties under MTD. HMRC's 404 is no penalties at all. */
export async function getPenalties(client: ItsaApiClient, target: ItsaTarget, o: ItsaOptions = {}): Promise<SaPenaltiesResult> {
  return read(client, target, o, PENALTIES_PATH, {}, {}, (body): SaPenaltiesResult => ({ kind: 'penalties', penalties: readPenalties(body) }))
}

/** Coding out for the tax year (this year in London by default). HMRC's 404 is status `none`. */
export async function getCodingOut(client: ItsaApiClient, target: ItsaTarget, q: { taxYear?: string } = {}, o: ItsaOptions = {}): Promise<SaCodingOutResult> {
  const taxYear = taxYearArg(q.taxYear ?? taxYearOf(todayInLondon((o.now ?? (() => new Date()))())))
  return read(client, target, o, CODING_OUT_PATH, { taxYear }, {}, (body) => readCodingOut(body, taxYear))
}
