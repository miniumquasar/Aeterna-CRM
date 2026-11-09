/**
 * HMRC's Initiate payment API, **version 1.0** (pinned in config.ts:
 * `Accept: application/vnd.hmrc.1.0+json`), for Release 1 subject to SDST's
 * answer on agent use (07 §25.1, A4 e; OD-31, OD-38; C9.9, P8.39). Two
 * endpoints, under HMRC's `/payments/make-payment` context:
 *
 *   POST /payments/make-payment/pay      start a payment journey: HMRC answers 201 with
 *                                        the page to send the payer to and the journey's id
 *   GET  /payments/make-payment/status   the journey's status: InProgress, Completed or Failed
 *
 * Both are application-restricted (07 §26.2 item 5): the client-credentials
 * token, never a connection's. Every call goes through HmrcClient (P8.11),
 * which adds the fraud-prevention headers and logs the path template only;
 * the reference, the amount and the journey id are sent, never logged.
 *
 * **No money is handled, and no card or bank data is sent or kept.** The
 * request carries only what HMRC needs to place the payment (the regime,
 * the reference, the amount in pence and, optionally, where to come back
 * to); the payer enters their bank details on HMRC's own page, in their
 * browser. What is read back is the journey id, the regime, the amount and
 * HMRC's status, and nothing else of HMRC's answer is kept.
 *
 * The VAT reference is the 9-digit VRN (`GB` is dropped, as for VAT (MTD));
 * a Self Assessment reference is the 10-digit UTR. Starting a journey is a
 * write, so it is never retried (§26.3): a start with no readable answer is
 * `outcome-unknown`, and nothing has been paid, so the person may simply
 * start again. Opening HMRC's page in the browser and polling the status are
 * the Pay now flow's (C9.17), which checks the page against the browser
 * allow-list (platform.ts's mayOpenInBrowser).
 */
import { vrnForMtd } from '@shared/domain/hmrc/identifiers'
import { compactReference } from '@shared/domain/references'
import { HmrcCallError, type HmrcClient } from '../http/client'
import type { HmrcCallKind } from '../http/limiter'

export const PAY_PATH = '/payments/make-payment/pay'
export const STATUS_PATH = '/payments/make-payment/status'

/** HMRC's tax regimes for a payment journey. */
export const PAYMENT_REGIMES = ['Vat', 'SelfAssessment'] as const
export type PaymentRegime = (typeof PAYMENT_REGIMES)[number]

/** HMRC's statuses of a payment journey, as HMRC spells them. */
export const PAYMENT_STATUSES = ['InProgress', 'Completed', 'Failed'] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

/** HMRC's journey id: a version 4 UUID. */
export const JOURNEY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const UTR = /^\d{10}$/

/** The part of HmrcClient this module uses. */
export type PaymentsClient = Pick<HmrcClient, 'call'>

export interface PaymentOptions {
  /** `interactive` when a person pressed *Pay now* (the default), `batch` for a background status check. */
  kind?: HmrcCallKind
  userId?: number | null
  clientId?: number | null
  /** Gov-Test-Scenario (`COMPLETED`, `FAILED`, `IN_PROGRESS` on the start); the sandbox only. */
  testScenario?: string
  signal?: AbortSignal
}

/** What a journey is started with. Nothing else is sent: no card or bank data. */
export interface PaymentRequest {
  regime: PaymentRegime
  /** The VAT number (sent as the 9-digit VRN) or the 10-digit UTR. */
  reference: string
  /** Whole pence, 0 or more; 0 lets the payer enter the amount on HMRC's page. */
  amountPence: number
  /** Where HMRC's page offers to send the payer back to, if anywhere. */
  backUrl?: string
  /** The name HMRC's page shows on that link ("return to …"). */
  friendlyName?: string
}

/** A journey HMRC started. */
export interface PaymentJourney {
  /** HMRC's `clientJourneyId`, for the status. */
  journeyId: string
  /** HMRC's page to open in the payer's browser. */
  redirectUrl: string
}

/** A journey's status as HMRC holds it. */
export interface PaymentJourneyStatus {
  journeyId: string
  regime: PaymentRegime
  /** The amount actually paid, in pence. */
  amountPence: number
  status: PaymentStatus
}

/** HMRC answered in a shape this client cannot read. */
export class PaymentAnswerError extends Error {
  constructor(what: string) {
    super(`HMRC's payment answer could not be read: ${what}.`)
    this.name = 'PaymentAnswerError'
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const isRegime = (v: unknown): v is PaymentRegime => (PAYMENT_REGIMES as readonly unknown[]).includes(v)
const isStatus = (v: unknown): v is PaymentStatus => (PAYMENT_STATUSES as readonly unknown[]).includes(v)

/** The reference HMRC places the payment against: the 9-digit VRN, or the 10-digit UTR. Throws with the reason. */
export function paymentReference(regime: PaymentRegime, raw: string): string {
  if (regime === 'Vat') {
    const r = vrnForMtd(raw)
    if (!r.ok) throw new Error(r.reason)
    return r.vrn
  }
  if (regime === 'SelfAssessment') {
    const utr = compactReference(raw).replace(/K$/, '')
    if (!UTR.test(utr)) throw new Error('A Self Assessment UTR is 10 digits.')
    return utr
  }
  throw new Error('A payment is for VAT or Self Assessment.')
}

/** The body of the start: HMRC's four fields and the optional back link, nothing else. Optional fields are left out, never sent as null. */
export function payBody(p: PaymentRequest): Record<string, string | number> {
  if (!Number.isSafeInteger(p.amountPence) || p.amountPence < 0) throw new Error('A payment amount is whole pence, 0 or more.')
  const body: Record<string, string | number> = { taxRegime: p.regime, reference: paymentReference(p.regime, p.reference), amountInPence: p.amountPence }
  if (p.backUrl !== undefined) {
    let url: URL
    try {
      url = new URL(p.backUrl)
    } catch {
      throw new Error('The back link is a web address.')
    }
    if (url.protocol !== 'https:') throw new Error('The back link is an https address.')
    body.backURL = url.toString()
  }
  const friendlyName = p.friendlyName?.trim()
  if (friendlyName) body.friendlyName = friendlyName
  return body
}

/** HMRC's 201: the journey id and the page. */
export function readJourney(raw: unknown): PaymentJourney | null {
  const b = obj(raw)
  const journeyId = str(b.clientJourneyId)
  const redirectUrl = str(b.redirectURL)
  if (journeyId === null || !JOURNEY_ID.test(journeyId) || redirectUrl === null) return null
  try {
    if (new URL(redirectUrl).protocol !== 'https:') return null
  } catch {
    return null
  }
  return { journeyId, redirectUrl }
}

/** HMRC's status answer: the four fields, and only those. */
export function readJourneyStatus(raw: unknown): PaymentJourneyStatus {
  const b = obj(raw)
  const journeyId = str(b.clientJourneyId)
  const amount = b.amountInPence
  if (journeyId === null || !isRegime(b.taxRegime) || !isStatus(b.paymentStatus) || typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0) {
    throw new PaymentAnswerError('the journey has no id, regime, amount or status')
  }
  return { journeyId, regime: b.taxRegime, amountPence: amount, status: b.paymentStatus }
}

function common(o: PaymentOptions) {
  return {
    api: 'initiate-payment' as const,
    kind: o.kind ?? 'interactive',
    userId: o.userId ?? null,
    clientId: o.clientId ?? null,
    testScenario: o.testScenario,
    signal: o.signal
  }
}

/**
 * Starts a payment journey and returns HMRC's page and the journey id.
 * Never retried (a write, §26.3): no readable answer is `outcome-unknown`,
 * and as nothing has been paid the person may start again.
 */
export async function startPayment(client: PaymentsClient, p: PaymentRequest, o: PaymentOptions = {}): Promise<PaymentJourney> {
  const body = payBody(p)
  const r = await client.call({ ...common(o), method: 'POST', path: PAY_PATH, body })
  const journey = readJourney(r.body)
  if (journey === null) throw new HmrcCallError('outcome-unknown', 'HMRC answered without a payment page. Nothing has been paid; start the payment again.')
  return journey
}

/** *Pay now* on a VAT liability: the VAT reference is the client's 9-digit VRN. */
export function startVatPayment(client: PaymentsClient, p: Omit<PaymentRequest, 'regime' | 'reference'> & { vrn: string }, o: PaymentOptions = {}): Promise<PaymentJourney> {
  const { vrn, ...rest } = p
  return startPayment(client, { ...rest, regime: 'Vat', reference: vrn }, o)
}

/** The journey's status, or null when HMRC holds no record of it (it never existed, or HMRC no longer keeps it). */
export async function getPaymentStatus(client: PaymentsClient, journeyId: string, o: PaymentOptions = {}): Promise<PaymentJourneyStatus | null> {
  const id = journeyId.trim()
  if (!JOURNEY_ID.test(id)) throw new Error('A payment journey id is the UUID HMRC gave when the journey started.')
  try {
    const r = await client.call({ ...common(o), method: 'GET', path: STATUS_PATH, query: { clientJourneyId: id } })
    if (r.nothingHeld || r.body === null) return null
    return readJourneyStatus(r.body)
  } catch (err) {
    // HMRC's 404 here has no NOT_FOUND code: the journey is gone, which is not an error.
    if (err instanceof HmrcCallError && err.outcome === 'failed' && err.hmrc?.status === 404) return null
    throw err
  }
}
