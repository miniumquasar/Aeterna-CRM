/**
 * HMRC's VAT (MTD) API, **version 1.0** (pinned in config.ts:
 * `Accept: application/vnd.hmrc.1.0+json`), for Release 1 (07 §25.1; C9.8,
 * P8.38). A hand-written client of the eight endpoints the CRM uses, which
 * are also the ones HMRC's approval tests (C13.7):
 *
 *   GET  /organisations/vat/{vrn}/obligations                       obligations (open and fulfilled)
 *   POST /organisations/vat/{vrn}/returns                           submit a return (201, the receipt)
 *   GET  /organisations/vat/{vrn}/returns/{periodKey}               view a filed return
 *   GET  /organisations/vat/{vrn}/liabilities                       liabilities
 *   GET  /organisations/vat/{vrn}/payments                          payments
 *   GET  /organisations/vat/{vrn}/penalties                         penalty points and late-payment penalties
 *   GET  /organisations/vat/{vrn}/financial-details/{chargeRef}     one penalty charge's financial details
 *   GET  /organisations/vat/{vrn}/information                       customer information
 *
 * Every endpoint is user-restricted: it goes with the token of the
 * connection (the practice's agent services account) the caller names, and
 * through HmrcClient (P8.11), which adds the fraud-prevention headers and
 * writes the API log with the path template only. The VRN, the period key
 * and the charge reference are path values: percent-encoded by the
 * pipeline (a period key's `#` goes as `%23`, 07 §27.3) and never logged.
 * Period keys are handed to the caller to store; they are never for a
 * person's eyes (07 §25.3).
 *
 * The date limits of §25.1 are checked before anything is sent:
 * obligations at most 366 days from `from` to `to`; liabilities and
 * payments at most 365 days (the OpenAPI file; the guide says 366), `from`
 * no earlier than 2017-12-01 and `to` no later than today in London. A
 * liabilities or payments read whose `to` is today, refused with
 * `DATE_TO_INVALID` (HMRC's clock is behind ours near midnight, §28), is
 * tried once more with yesterday.
 *
 * HMRC documents two spellings for most VAT refusals (the older
 * `VRN_INVALID`, `INVALID_DATE_FROM`… and the newer `INVALID_VRN`,
 * `DATE_FROM_INVALID`…). Both map to one meaning here, so a caller never
 * tests for the spelling: a VatApiError carries HMRC's code and what it
 * means. Anything else (401, 403 `CLIENT_OR_AGENT_NOT_AUTHORISED`,
 * throttling, 5xx, an unknown outcome of a submission) is the pipeline's
 * HmrcCallError. Only the submission is a write, and nothing here retries
 * it (§26.3).
 */
import { addDays, compareDates, daysBetween, isCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { vrnForMtd } from '@shared/domain/hmrc/identifiers'
import { VAT_BOXES, VAT_BOX_FIELDS, vatReturnAmounts, type VatReturnBoxes } from '@shared/domain/hmrc/vat-return'
import { HmrcCallError, type HmrcClient } from '../http/client'
import type { HmrcCallKind } from '../http/limiter'

export const OBLIGATIONS_PATH = '/organisations/vat/{vrn}/obligations'
export const RETURNS_PATH = '/organisations/vat/{vrn}/returns'
export const RETURN_PATH = '/organisations/vat/{vrn}/returns/{periodKey}'
export const LIABILITIES_PATH = '/organisations/vat/{vrn}/liabilities'
export const PAYMENTS_PATH = '/organisations/vat/{vrn}/payments'
export const PENALTIES_PATH = '/organisations/vat/{vrn}/penalties'
export const FINANCIAL_DETAILS_PATH = '/organisations/vat/{vrn}/financial-details/{chargeReference}'
export const INFORMATION_PATH = '/organisations/vat/{vrn}/information'

/** Obligations: at most this many days from `from` to `to`. */
export const OBLIGATIONS_MAX_DAYS = 366
/** Liabilities and payments: at most this many days from `from` to `to` (the OpenAPI file). */
export const LEDGER_MAX_DAYS = 365
/** Liabilities and payments: HMRC holds nothing before MTD for VAT. */
export const LEDGER_EARLIEST_FROM = '2017-12-01'

/** HMRC's period key: four letters, digits or `#` (for example `18A1`, `#001`). */
export const PERIOD_KEY = /^[A-Za-z0-9#]{4}$/
const CHARGE_REFERENCE = /^[A-Za-z0-9]{1,30}$/

/** What a VAT refusal is about, whichever of HMRC's two spellings it came in. */
export type VatErrorMeaning =
  | 'vrn'
  | 'date-from'
  | 'date-to'
  | 'date-range'
  | 'range-too-large'
  | 'status'
  | 'period-key'
  | 'period-not-ended'
  | 'duplicate-submission'
  | 'not-finalised'
  | 'amount'
  | 'box-3'
  | 'box-5'
  | 'submission'
  | 'insolvent'

/** HMRC's named VAT (MTD) refusals, both error-name sets, and what each means. */
export const VAT_API_ERRORS = {
  // The VRN.
  VRN_INVALID: 'vrn',
  INVALID_VRN: 'vrn',
  // The dates asked for.
  INVALID_DATE_FROM: 'date-from',
  DATE_FROM_INVALID: 'date-from',
  INVALID_DATE_TO: 'date-to',
  DATE_TO_INVALID: 'date-to',
  INVALID_DATE_RANGE: 'date-range',
  DATE_RANGE_INVALID: 'date-range',
  DATE_RANGE_TOO_LARGE: 'range-too-large',
  INVALID_STATUS: 'status',
  // The period.
  PERIOD_KEY_INVALID: 'period-key',
  INVALID_PERIODKEY: 'period-key',
  TAX_PERIOD_NOT_ENDED: 'period-not-ended',
  DUPLICATE_SUBMISSION: 'duplicate-submission',
  // The return itself.
  NOT_FINALISED: 'not-finalised',
  INVALID_MONETARY_AMOUNT: 'amount',
  INVALID_NUMERIC_VALUE: 'amount',
  VAT_TOTAL_VALUE: 'box-3',
  VAT_NET_VALUE: 'box-5',
  INVALID_SUBMISSION: 'submission',
  // The trader.
  INSOLVENT_TRADER: 'insolvent',
  RULE_INSOLVENT_TRADER: 'insolvent'
} as const satisfies Readonly<Record<string, VatErrorMeaning>>

export type VatApiErrorCode = keyof typeof VAT_API_ERRORS

const isVatCode = (code: string): code is VatApiErrorCode => Object.prototype.hasOwnProperty.call(VAT_API_ERRORS, code)

/** One of HMRC's named VAT refusals. Its message is the pipeline's plain sentence; the HmrcCallError is its cause. */
export class VatApiError extends Error {
  /** HMRC's code as it came (either spelling). */
  readonly code: VatApiErrorCode
  /** What it means, the same for both spellings. */
  readonly meaning: VatErrorMeaning
  readonly status: number | null

  constructor(code: VatApiErrorCode, cause: HmrcCallError) {
    super(cause.message)
    this.name = 'VatApiError'
    this.code = code
    this.meaning = VAT_API_ERRORS[code]
    this.status = cause.hmrc?.status ?? null
    this.cause = cause
  }
}

/** HMRC answered in a shape this client cannot read. */
export class VatAnswerError extends Error {
  constructor(what: string) {
    super(`HMRC's VAT answer could not be read: ${what}.`)
    this.name = 'VatAnswerError'
  }
}

/** The part of HmrcClient this module uses. */
export type VatApiClient = Pick<HmrcClient, 'call'>

/** Who a call is for: the connection whose token is used, and the client's VAT number (any form `vrnForMtd` takes). */
export interface VatTarget {
  connectionId: number
  vrn: string
}

export interface VatOptions {
  /** `interactive` when a person pressed the button (the default), `batch` for the background sync. */
  kind?: HmrcCallKind
  userId?: number | null
  clientId?: number | null
  runId?: number | null
  /** Gov-Test-Scenario; the sandbox only. */
  testScenario?: string
  signal?: AbortSignal
  /** The clock, for "today in London"; new Date() by default. */
  now?: () => Date
}

export type ObligationStatus = 'open' | 'fulfilled'

/** Which obligations to read: a range, a status, or both (HMRC needs the range unless the status is open). */
export interface ObligationsQuery {
  from?: CivilDate
  to?: CivilDate
  status?: ObligationStatus
}

/** One obligation as HMRC gave it. The period key is for storing, never for showing. */
export interface VatObligation {
  periodKey: string
  start: CivilDate
  end: CivilDate
  due: CivilDate
  status: ObligationStatus
  /** HMRC's received date, for a fulfilled obligation. */
  received: CivilDate | null
}

export interface DateRange {
  from: CivilDate
  /** Today in London when left out. */
  to?: CivilDate
}

export interface VatLiability {
  periodStart: CivilDate | null
  periodEnd: CivilDate | null
  /** HMRC's `type`, as HMRC words it. */
  chargeType: string
  originalPence: number
  outstandingPence: number | null
  due: CivilDate | null
}

export interface VatPayment {
  amountPence: number
  received: CivilDate | null
}

/** A filed return as HMRC holds it, the nine boxes in whole pence. */
export interface VatReturnView {
  periodKey: string
  boxes: VatReturnBoxes
}

/** What a person has confirmed before a return is sent. */
export interface VatSubmission {
  periodKey: string
  boxes: VatReturnBoxes
  /** True only once the declaration has been confirmed (07 §25.4); HMRC refuses anything else with NOT_FINALISED. */
  finalised: true
}

/** HMRC's receipt for a return. */
export interface VatReceipt {
  processingDate: string
  formBundleNumber: string
  paymentIndicator: string | null
  chargeRefNumber: string | null
}

export interface VatPenalties {
  activePoints: number
  inactivePoints: number
  /** The points at which a penalty is charged; null when HMRC gave no late-submission summary. */
  threshold: number | null
  chargesPence: number
  lppPostedPence: number
  lppEstimatedPence: number
  /** HMRC's late-submission and late-payment details, as it gave them (objects only). */
  details: { lateSubmission: Record<string, unknown>[]; latePayment: Record<string, unknown>[] }
}

export interface VatCustomerInfo {
  effectiveRegistrationDate: CivilDate | null
  frsCategory: string | null
  frsStartDate: CivilDate | null
  /**
   * Always null: HMRC's customer information has no name (OD-78). The field
   * stays only because the sync's upsert of `vat_customer_info` still names it.
   */
  businessName: null
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const objects = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)) : [])
const dateOr = (v: unknown): CivilDate | null => (isCivilDate(v) ? v : null)

/** Pounds as HMRC gives them, in whole pence; null for anything that is not a finite number. */
export function penceOf(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  const p = Math.round(v * 100)
  return p === 0 ? 0 : p // never -0
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)

/** The VRN for the path, or an Error with the reason (the record's number is not one HMRC's MTD paths take). */
function vrnOf(target: VatTarget): string {
  const r = vrnForMtd(target.vrn)
  if (!r.ok) throw new Error(r.reason)
  return r.vrn
}

/** A period key as HMRC gave it, checked: four letters, digits or `#`. */
export function periodKeyOf(v: string): string {
  if (!PERIOD_KEY.test(v)) throw new Error('An HMRC VAT period key is four letters, digits or #.')
  return v
}

function dateArg(v: string, what: string): CivilDate {
  if (!isCivilDate(v)) throw new Error(`The ${what} date is a real date, YYYY-MM-DD.`)
  return v
}

/** Obligations' query, checked: a range in order and at most 366 days, or the open status alone. */
export function obligationsQuery(q: ObligationsQuery): Record<string, string | undefined> {
  const status = q.status === undefined ? undefined : q.status === 'open' ? 'O' : q.status === 'fulfilled' ? 'F' : null
  if (status === null) throw new Error('An obligation status is open or fulfilled.')
  if ((q.from === undefined) !== (q.to === undefined)) throw new Error('Obligations are read with both dates or neither.')
  if (q.from === undefined || q.to === undefined) {
    if (status !== 'O') throw new Error('HMRC needs a date range unless only open obligations are read.')
    return { status }
  }
  const from = dateArg(q.from, 'from')
  const to = dateArg(q.to, 'to')
  if (compareDates(from, to) > 0) throw new Error('The from date is after the to date.')
  if (daysBetween(from, to) > OBLIGATIONS_MAX_DAYS) throw new Error(`HMRC gives obligations for at most ${OBLIGATIONS_MAX_DAYS} days at once.`)
  return { from, to, status }
}

/** Liabilities' and payments' range, checked against today in London: from 2017-12-01, to today at most, 365 days at most. */
export function ledgerRange(r: DateRange, today: CivilDate): { from: CivilDate; to: CivilDate } {
  const from = dateArg(r.from, 'from')
  const to = r.to === undefined ? today : dateArg(r.to, 'to')
  if (compareDates(from, LEDGER_EARLIEST_FROM) < 0) throw new Error('HMRC holds VAT liabilities and payments from 1 December 2017 only.')
  if (compareDates(to, today) > 0) throw new Error('The to date is later than today.')
  if (compareDates(from, to) > 0) throw new Error('The from date is after the to date.')
  if (daysBetween(from, to) > LEDGER_MAX_DAYS) throw new Error(`HMRC gives liabilities and payments for at most ${LEDGER_MAX_DAYS} days at once.`)
  return { from, to }
}

/** One obligation, or a VatAnswerError: an obligation half read would let the sync think a period had gone. */
export function readObligation(raw: unknown): VatObligation {
  const b = obj(raw)
  const periodKey = str(b.periodKey)
  const start = dateOr(b.start)
  const end = dateOr(b.end)
  const due = dateOr(b.due)
  const status = b.status === 'O' ? 'open' : b.status === 'F' ? 'fulfilled' : null
  if (periodKey === null || !PERIOD_KEY.test(periodKey) || start === null || end === null || due === null || status === null) throw new VatAnswerError('an obligation has no period key, dates or status')
  return { periodKey, start, end, due, status, received: status === 'fulfilled' ? dateOr(b.received) : null }
}

export function readLiability(raw: unknown): VatLiability {
  const b = obj(raw)
  const period = obj(b.taxPeriod)
  const periodStart = dateOr(period.from)
  const periodEnd = dateOr(period.to)
  const chargeType = str(b.type)
  const originalPence = penceOf(b.originalAmount)
  if (chargeType === null || originalPence === null) throw new VatAnswerError('a liability has no type or amount')
  const both = periodStart !== null && periodEnd !== null
  return {
    periodStart: both ? periodStart : null,
    periodEnd: both ? periodEnd : null,
    chargeType,
    originalPence,
    outstandingPence: penceOf(b.outstandingAmount),
    due: dateOr(b.due)
  }
}

export function readPayment(raw: unknown): VatPayment {
  const b = obj(raw)
  const amountPence = penceOf(b.amount)
  if (amountPence === null) throw new VatAnswerError('a payment has no amount')
  return { amountPence, received: dateOr(b.received) }
}

export function readReturn(raw: unknown): VatReturnView {
  const b = obj(raw)
  const periodKey = str(b.periodKey)
  if (periodKey === null || !PERIOD_KEY.test(periodKey)) throw new VatAnswerError('the return has no period key')
  const boxes = {} as VatReturnBoxes
  for (const box of VAT_BOXES) {
    const p = penceOf(b[VAT_BOX_FIELDS[box]])
    if (p === null) throw new VatAnswerError(`the return has no ${box}`)
    boxes[box] = p
  }
  return { periodKey, boxes }
}

export function readReceipt(raw: unknown): VatReceipt | null {
  const b = obj(raw)
  const processingDate = str(b.processingDate)
  const formBundleNumber = str(b.formBundleNumber)
  if (processingDate === null || formBundleNumber === null) return null
  return { processingDate, formBundleNumber, paymentIndicator: str(b.paymentIndicator), chargeRefNumber: str(b.chargeRefNumber) }
}

export function readPenalties(raw: unknown): VatPenalties {
  const b = obj(raw)
  const totals = obj(b.totalisations)
  const lsp = obj(b.lateSubmissionPenalty)
  const summary = lsp.summary === undefined ? null : obj(lsp.summary)
  const threshold = summary !== null && typeof summary.regimeThreshold === 'number' && Number.isInteger(summary.regimeThreshold) && summary.regimeThreshold > 0 ? summary.regimeThreshold : null
  const nonNegative = (v: unknown): number => Math.max(0, penceOf(v) ?? 0)
  return {
    activePoints: count(summary?.activePenaltyPoints),
    inactivePoints: count(summary?.inactivePenaltyPoints),
    threshold,
    chargesPence: nonNegative(summary?.penaltyChargeAmount),
    lppPostedPence: nonNegative(totals.LPPPostedTotal),
    lppEstimatedPence: nonNegative(totals.LPPEstimatedTotal),
    details: { lateSubmission: objects(lsp.details), latePayment: objects(obj(b.latePaymentPenalty).details) }
  }
}

/**
 * The customer information, read from HMRC's `approvedInformation` (or the
 * document's top level). HMRC's published OpenAPI file (the `Information`
 * schema) has only `customerDetails.effectiveRegistrationDate` and
 * `flatRateScheme`, so nothing else is read: there is no organisation, trading
 * or personal name, and a name field in a body is ignored (OD-78). The file
 * names the Flat Rate Scheme's category `frsCategory`, beside `startDate`;
 * `FRSCategory` is read only when that is absent.
 */
export function readCustomerInfo(raw: unknown): VatCustomerInfo {
  const top = obj(raw)
  const b = top.approvedInformation === undefined ? top : obj(top.approvedInformation)
  const customer = obj(b.customerDetails)
  const frs = obj(b.flatRateScheme)
  const frsCategory = str(frs.frsCategory) ?? str(frs.FRSCategory)
  return {
    effectiveRegistrationDate: dateOr(customer.effectiveRegistrationDate),
    frsCategory,
    frsStartDate: frsCategory === null ? null : dateOr(frs.startDate),
    businessName: null
  }
}

/** The VAT code an HmrcCallError carries (outer, then inner), if any. */
function vatCodeOf(err: unknown): VatApiErrorCode | null {
  if (!(err instanceof HmrcCallError) || err.outcome !== 'failed' || !err.hmrc) return null
  return err.hmrc.codes.find(isVatCode) ?? null
}

/** Runs one call; HMRC's named VAT refusals become VatApiError, everything else is thrown as it came. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    const code = vatCodeOf(err)
    if (code !== null) throw new VatApiError(code, err as HmrcCallError)
    throw err
  }
}

function common(target: VatTarget, o: VatOptions) {
  return {
    api: 'vat' as const,
    connectionId: target.connectionId,
    kind: o.kind ?? 'interactive',
    userId: o.userId ?? null,
    clientId: o.clientId ?? null,
    runId: o.runId ?? null,
    testScenario: o.testScenario,
    signal: o.signal
  }
}

const listOf = (body: unknown, key: string): unknown[] => {
  if (body === null) return []
  const v = obj(body)[key]
  if (v === undefined) return []
  if (!Array.isArray(v)) throw new VatAnswerError(`the ${key} are not a list`)
  return v
}

/** The client's obligations for a range (at most 366 days) or, with no range, the open ones. HMRC's 404 is none. */
export async function getObligations(client: VatApiClient, target: VatTarget, q: ObligationsQuery, o: VatOptions = {}): Promise<VatObligation[]> {
  const vrn = vrnOf(target)
  const query = obligationsQuery(q)
  const r = await run(() => client.call({ ...common(target, o), method: 'GET', path: OBLIGATIONS_PATH, params: { vrn }, query }))
  return listOf(r.body, 'obligations').map(readObligation)
}

/**
 * Submits a return. The boxes are checked by the shared rules before
 * anything is sent; `finalised` must be true (the declaration confirmed).
 * Never retried: a submission with no readable answer is `outcome-unknown`
 * until obligations are read again (§28).
 */
export async function submitReturn(client: VatApiClient, target: VatTarget, s: VatSubmission, o: VatOptions = {}): Promise<VatReceipt> {
  const vrn = vrnOf(target)
  const periodKey = periodKeyOf(s.periodKey)
  if (s.finalised !== true) throw new Error('A VAT return is sent only once the declaration has been confirmed.')
  const body = { periodKey, ...vatReturnAmounts(s.boxes), finalised: true }
  const r = await run(() => client.call({ ...common(target, o), method: 'POST', path: RETURNS_PATH, params: { vrn }, body }))
  const receipt = readReceipt(r.body)
  if (receipt === null) throw new HmrcCallError('outcome-unknown', 'HMRC answered the VAT return without a receipt. Read the client’s VAT periods again before doing anything else.')
  return receipt
}

/** A filed return by its period key, or null when HMRC holds none for it. */
export async function getReturn(client: VatApiClient, target: VatTarget, periodKey: string, o: VatOptions = {}): Promise<VatReturnView | null> {
  const vrn = vrnOf(target)
  const key = periodKeyOf(periodKey)
  const r = await run(() => client.call({ ...common(target, o), method: 'GET', path: RETURN_PATH, params: { vrn, periodKey: key } }))
  if (r.nothingHeld || r.body === null) return null
  return readReturn(r.body)
}

/**
 * A liabilities or payments read, with §28's one retry: when `to` was today
 * in London and HMRC refuses it with DATE_TO_INVALID (either spelling),
 * the same range is asked for again ending yesterday.
 */
async function ledger<T>(client: VatApiClient, target: VatTarget, path: string, key: string, r: DateRange, o: VatOptions, read: (raw: unknown) => T): Promise<T[]> {
  const vrn = vrnOf(target)
  const today = todayInLondon((o.now ?? (() => new Date()))())
  const range = ledgerRange(r, today)
  const once = async (to: CivilDate): Promise<T[]> => {
    const res = await run(() => client.call({ ...common(target, o), method: 'GET', path, params: { vrn }, query: { from: range.from, to } }))
    return listOf(res.body, key).map(read)
  }
  try {
    return await once(range.to)
  } catch (err) {
    const yesterday = addDays(today, -1)
    if (err instanceof VatApiError && err.meaning === 'date-to' && range.to === today && compareDates(range.from, yesterday) <= 0) return once(yesterday)
    throw err
  }
}

/** The client's liabilities in the range (at most 365 days, from 2017-12-01, to today in London by default). */
export function getLiabilities(client: VatApiClient, target: VatTarget, r: DateRange, o: VatOptions = {}): Promise<VatLiability[]> {
  return ledger(client, target, LIABILITIES_PATH, 'liabilities', r, o, readLiability)
}

/** The client's payments in the range (the same limits as liabilities). HMRC does not say which liability each paid. */
export function getPayments(client: VatApiClient, target: VatTarget, r: DateRange, o: VatOptions = {}): Promise<VatPayment[]> {
  return ledger(client, target, PAYMENTS_PATH, 'payments', r, o, readPayment)
}

/** Penalty points and late-payment penalties. HMRC's 404 is no penalties at all. */
export async function getPenalties(client: VatApiClient, target: VatTarget, o: VatOptions = {}): Promise<VatPenalties> {
  const vrn = vrnOf(target)
  const r = await run(() => client.call({ ...common(target, o), method: 'GET', path: PENALTIES_PATH, params: { vrn } }))
  return readPenalties(r.nothingHeld ? {} : r.body)
}

/** The financial details of one penalty charge, as HMRC gave them; null when HMRC holds none. */
export async function getFinancialDetails(client: VatApiClient, target: VatTarget, chargeReference: string, o: VatOptions = {}): Promise<Record<string, unknown> | null> {
  const vrn = vrnOf(target)
  const ref = chargeReference.trim()
  if (!CHARGE_REFERENCE.test(ref)) throw new Error('A penalty charge reference is letters and digits only.')
  const r = await run(() => client.call({ ...common(target, o), method: 'GET', path: FINANCIAL_DETAILS_PATH, params: { vrn, chargeReference: ref } }))
  if (r.nothingHeld || r.body === null) return null
  return obj(r.body)
}

/** The customer information HMRC holds: registration date, Flat Rate Scheme, business name. Null when HMRC holds none. */
export async function getCustomerInfo(client: VatApiClient, target: VatTarget, o: VatOptions = {}): Promise<VatCustomerInfo | null> {
  const vrn = vrnOf(target)
  const r = await run(() => client.call({ ...common(target, o), method: 'GET', path: INFORMATION_PATH, params: { vrn } }))
  if (r.nothingHeld || r.body === null) return null
  return readCustomerInfo(r.body)
}
