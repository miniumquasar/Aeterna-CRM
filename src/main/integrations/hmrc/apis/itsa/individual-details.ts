/**
 * HMRC's Self Assessment Individual Details API, **version 2.0** (pinned in
 * config.ts: `Accept: application/vnd.hmrc.2.0+json`), for Release 2,
 * Income Tax read-only (07 §25.1; C11.7, P8.77). A hand-written client of
 * the one endpoint the CRM uses:
 *
 *   GET /individuals/person/itsa-status/{nino}/{taxYear}     the Making Tax Digital for Income Tax status
 *
 * It reads the status for the tax year asked for (this year by default) and,
 * with `futureYears=true` (the default), the years after it that HMRC has set
 * a status for. HMRC says availability after the current year varies, so a
 * year missing from the answer means HMRC has said nothing yet, never
 * *No Status* (05_Schema `itsa_status`). `history=false`: one status per
 * year, the latest HMRC holds.
 *
 * `CLIENT_NOT_MTD_ENROLLED` is not an error here but a typed result,
 * `{ kind: 'not-enrolled' }`: the client is not signed up, which the sync
 * stores as `hmrc_relationships.state = 'not_enrolled'` (07 §27.3). HMRC's
 * 404 (MATCHING_RESOURCE_NOT_FOUND) is `{ kind: 'statuses', years: [] }`.
 * Every other refusal is the pipeline's HmrcCallError, unchanged.
 *
 * Every call is user-restricted: it goes with the token of the connection
 * (the practice's agent services account) the caller names, through
 * HmrcClient (P8.11), which adds the fraud-prevention headers and writes
 * the API log with the path template only. The NINO is used only as a path
 * value: percent-encoded by the pipeline and never logged or returned.
 *
 * Release 2 is used in production only after HMRC's SDST confirms access
 * (§25.1, OD-31): `incomeTaxAvailableIn` is the one gate, false in
 * production until config.ts's PRODUCTION_SUBSCRIBED_TO_INCOME_TAX is
 * turned on, and every function here refuses before anything is sent when
 * it is told the environment and the gate is shut. (A production connection
 * also lacks the `read:self-assessment` scope until then, so HMRC would
 * refuse the call itself.)
 *
 * The shared pieces of the Income Tax clients (the target, the options, the
 * NINO and tax-year checks, the not-enrolled test) live here; Business
 * Details (business-details.ts) uses them.
 */
import { isCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { taxYearEndYear, taxYearOf } from '@shared/domain/deadlines'
import { PRODUCTION_SUBSCRIBED_TO_INCOME_TAX, type HmrcApi, type HmrcEnvironment } from '../../config'
import { HmrcCallError, type HmrcClient } from '../../http/client'
import type { HmrcCallKind } from '../../http/limiter'
import type { ItsaStatus } from '../../preview'

export const ITSA_STATUS_PATH = '/individuals/person/itsa-status/{nino}/{taxYear}'

/** HMRC's code for a client not signed up for Making Tax Digital for Income Tax. */
export const NOT_ENROLLED_CODE = 'CLIENT_NOT_MTD_ENROLLED'

// HMRC's NINO pattern, written out: two prefix letters, six digits, a suffix A–D.
const NINO = /^[ABCEGHJKLMNOPRSTWXYZ][ABCEGHJKLMNPRSTWXYZ]\d{6}[A-D]$/
const INSTANT = /^\d{4}-\d{2}-\d{2}T/

/** HMRC's status words (Individual Details 2.0), and the keys `itsa_status` stores them as. */
export const ITSA_STATUS_WORDS: Readonly<Record<string, ItsaStatus>> = {
  'MTD Mandated': 'mtd_mandated',
  'MTD Voluntary': 'mtd_voluntary',
  Annual: 'annual',
  'MTD Exempt': 'mtd_exempt',
  'Digitally Exempt': 'digitally_exempt',
  Dormant: 'dormant',
  'No Status': 'no_status'
}

/**
 * Whether the Income Tax APIs (Release 2) may be called in that
 * environment: always in the sandbox; in production only once SDST has
 * confirmed access and the application is subscribed (OD-31).
 */
export function incomeTaxAvailableIn(environment: HmrcEnvironment, productionSubscribed = PRODUCTION_SUBSCRIBED_TO_INCOME_TAX): boolean {
  return environment === 'sandbox' || productionSubscribed
}

/** HMRC answered in a shape this client cannot read. */
export class ItsaAnswerError extends Error {
  constructor(api: string, what: string) {
    super(`HMRC's ${api} answer could not be read: ${what}.`)
    this.name = 'ItsaAnswerError'
  }
}

/** The part of HmrcClient the Income Tax clients use. */
export type ItsaApiClient = Pick<HmrcClient, 'call'>

/** Who a call is for: the connection whose token is used, and the client's NINO (spaces and case are forgiven). */
export interface ItsaTarget {
  connectionId: number
  nino: string
}

export interface ItsaOptions {
  /** `interactive` when a person pressed the button (the default), `batch` for the background sync. */
  kind?: HmrcCallKind
  userId?: number | null
  clientId?: number | null
  runId?: number | null
  /** Gov-Test-Scenario; the sandbox only. */
  testScenario?: string
  signal?: AbortSignal
  /** The clock, for "this tax year in London"; new Date() by default. */
  now?: () => Date
  /**
   * The environment the client calls, when the caller knows it: in
   * production the call is refused before anything is sent until
   * `incomeTaxAvailableIn` says yes.
   */
  environment?: HmrcEnvironment
  /** For tests: whether the production application is subscribed (config.ts by default). */
  productionSubscribed?: boolean
}

/** A NINO as HMRC takes it in the path: upper case, no spaces; an Error otherwise. Never logged. */
export function ninoOf(target: ItsaTarget): string {
  const nino = (target.nino ?? '').replace(/\s+/g, '').toUpperCase()
  if (!nino) throw new Error('The client has no National Insurance number on the record.')
  if (!NINO.test(nino)) throw new Error('A National Insurance number is two letters, six digits and a letter A to D.')
  return nino
}

/** A tax year as HMRC takes it, '2026-27'; an Error otherwise. */
export function taxYearArg(v: string): string {
  if (taxYearEndYear(v) === null) throw new Error('A tax year is written 2026-27, the second year following the first.')
  return v
}

/** Refuses a production call while Release 2 is not cleared there (OD-31). */
export function gate(o: ItsaOptions): void {
  if (o.environment !== undefined && !incomeTaxAvailableIn(o.environment, o.productionSubscribed)) {
    throw new Error('HMRC’s Income Tax APIs are used in production only after HMRC confirms access.')
  }
}

/** True when the error is HMRC's CLIENT_NOT_MTD_ENROLLED (as the outer code or one of `errors[]`). */
export function isNotEnrolled(err: unknown): boolean {
  if (!(err instanceof HmrcCallError) || !err.hmrc) return false
  if (err.outcome !== 'failed' && err.outcome !== 'not-authorised') return false
  return err.hmrc.codes.includes(NOT_ENROLLED_CODE)
}

/** The fields every Income Tax call shares. */
export function common(api: HmrcApi, target: ItsaTarget, o: ItsaOptions) {
  return {
    api,
    connectionId: target.connectionId,
    kind: o.kind ?? 'interactive',
    userId: o.userId ?? null,
    clientId: o.clientId ?? null,
    runId: o.runId ?? null,
    testScenario: o.testScenario,
    signal: o.signal
  }
}

export const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const dateOr = (v: unknown): CivilDate | null => (isCivilDate(v) ? v : null)
export const taxYearOr = (v: unknown): string | null => (typeof v === 'string' && taxYearEndYear(v) !== null ? v : null)

/** Pounds as HMRC gives them, in whole pence; null for anything that is not a finite number. */
export function penceOf(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  const p = Math.round(v * 100)
  return p === 0 ? 0 : p // never -0
}

/** One tax year's status, as `itsa_status` stores it. */
export interface ItsaYearStatusRead {
  /** '2026-27'. */
  taxYear: string
  status: ItsaStatus
  /** HMRC's statusReason, as HMRC words it; null when HMRC gives none. */
  statusReason: string | null
  /** HMRC's submittedOn, as given; null when HMRC gives none. */
  submittedOn: string | null
  /** HMRC's businessIncome2YearsPrior, in whole pence; null when HMRC gives none. */
  qualifyingIncomePence: number | null
}

/** What the status read comes back as: the years HMRC has set, or the client not signed up. */
export type ItsaStatusResult = { kind: 'statuses'; years: ItsaYearStatusRead[] } | { kind: 'not-enrolled' }

export interface ItsaStatusQuery {
  /** The first tax year asked for, '2026-27'; this tax year in London by default. */
  taxYear?: string
  /** Also the years after it HMRC has set (true by default). */
  futureYears?: boolean
}

const API = 'Self Assessment Individual Details'

/** One year of HMRC's answer, or an ItsaAnswerError: a status half read would suggest the wrong service. */
export function readYearStatus(raw: unknown): ItsaYearStatusRead | null {
  const b = obj(raw)
  const taxYear = taxYearOr(b.taxYear)
  if (taxYear === null) throw new ItsaAnswerError(API, 'a year has no tax year')
  const details = Array.isArray(b.itsaStatusDetails) ? b.itsaStatusDetails.map(obj) : []
  if (details.length === 0) return null
  // history=false gives one; if HMRC gives several, the latest submitted wins.
  const latest = details.reduce((a, d) => ((str(d.submittedOn) ?? '') > (str(a.submittedOn) ?? '') ? d : a))
  const word = str(latest.status)
  const status = word === null ? undefined : ITSA_STATUS_WORDS[word]
  if (status === undefined) throw new ItsaAnswerError(API, `the status for ${taxYear} is not one HMRC documents`)
  const submittedOn = str(latest.submittedOn)
  const income = penceOf(latest.businessIncome2YearsPrior)
  const reason = str(latest.statusReason)
  return {
    taxYear,
    status,
    statusReason: reason === null ? null : reason.slice(0, 200),
    submittedOn: submittedOn !== null && INSTANT.test(submittedOn) ? submittedOn : null,
    qualifyingIncomePence: income === null || income < 0 ? null : income
  }
}

/** HMRC's whole answer: the years from `taxYear` on that carry a status, in order, one per year. */
export function readStatuses(body: unknown, taxYear: string): ItsaYearStatusRead[] {
  if (body === null) return []
  const list = obj(body).itsaStatuses
  if (list === undefined) return []
  if (!Array.isArray(list)) throw new ItsaAnswerError(API, 'the statuses are not a list')
  const byYear = new Map<string, ItsaYearStatusRead>()
  for (const raw of list) {
    const y = readYearStatus(raw)
    if (y === null || y.taxYear < taxYear) continue
    const seen = byYear.get(y.taxYear)
    if (!seen || (y.submittedOn ?? '') > (seen.submittedOn ?? '')) byYear.set(y.taxYear, y)
  }
  return [...byYear.values()].sort((a, b) => a.taxYear.localeCompare(b.taxYear))
}

/**
 * The client's Making Tax Digital for Income Tax status for the tax year
 * (this year by default) and, with `futureYears` (the default), the later
 * years HMRC has set. Not signed up is `{ kind: 'not-enrolled' }`.
 */
export async function getItsaStatus(client: ItsaApiClient, target: ItsaTarget, q: ItsaStatusQuery = {}, o: ItsaOptions = {}): Promise<ItsaStatusResult> {
  gate(o)
  const nino = ninoOf(target)
  const taxYear = taxYearArg(q.taxYear ?? taxYearOf(todayInLondon((o.now ?? (() => new Date()))())))
  const query = { futureYears: q.futureYears === false ? 'false' : 'true', history: 'false' }
  try {
    const r = await client.call({ ...common('self-assessment-individual-details', target, o), method: 'GET', path: ITSA_STATUS_PATH, params: { nino, taxYear }, query })
    return { kind: 'statuses', years: r.nothingHeld ? [] : readStatuses(r.body, taxYear) }
  } catch (err) {
    if (isNotEnrolled(err)) return { kind: 'not-enrolled' }
    throw err
  }
}
