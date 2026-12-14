/**
 * HMRC's Individual Calculations API, **version 8.0** (pinned in config.ts:
 * `Accept: application/vnd.hmrc.8.0+json`), read and in-year, for Release
 * 2, Income Tax read-only (07 §25.1; C11.8, P8.78). A hand-written client of
 * the two read endpoints the CRM uses:
 *
 *   GET /individuals/calculations/{nino}/self-assessment/{taxYear}                    the year's calculations
 *   GET /individuals/calculations/{nino}/self-assessment/{taxYear}/{calculationId}    one calculation
 *
 * **Never 9.0.** HMRC's corrections and revenue amendments arrive only in
 * 9.0, which is "[test only]", breaking and sandbox-only; 9.0 is also the
 * tax return and amendments, which the CRM does not file (07 §25.1, "Later").
 * Every function here refuses before anything is sent unless the pinned
 * version is 8.0 (`CALCULATIONS_VERSION`). Nothing here triggers a
 * calculation: Release 2 asks only for `read:self-assessment`.
 *
 * `listCalculations` returns, for each calculation, what `itsa_calculations`
 * (1227) stores: HMRC's calculation id, its type (snake_case keys of HMRC's
 * names), the tax year, who HMRC says asked for it, when HMRC calculated it
 * and its outcome. `getCalculation` reads one in full and returns the
 * summary the calculation viewer shows, amounts in whole pence (never a
 * NINO or HMRC's whole answer). `getLatestInYearCalculation` is the in-year
 * estimate, shown only with HMRC's disclaimer (07 §25.4), whose date is the
 * day HMRC calculated it.
 *
 * **Main agent only** (07 §27.3): the gate is the Income Tax sync's (P8.81),
 * read from `hmrc_relationships.agent_type` at the time of the call; HMRC
 * refuses a supporting agent itself, and that refusal is the pipeline's
 * HmrcCallError. `CLIENT_NOT_MTD_ENROLLED` is `{ kind: 'not-enrolled' }`;
 * HMRC's 404 is no calculations (or, for one, null). The NINO and the
 * calculation id are path values, percent-encoded by the pipeline and never
 * logged. Release 2's production gate is `incomeTaxAvailableIn` (OD-31).
 */
import { instantToLondonDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { taxYearOf } from '@shared/domain/deadlines'
import { HMRC_APIS } from '../../config'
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

export const CALCULATIONS_PATH = '/individuals/calculations/{nino}/self-assessment/{taxYear}'
export const CALCULATION_PATH = '/individuals/calculations/{nino}/self-assessment/{taxYear}/{calculationId}'

/** The one version used. 9.0 is never called (07 §25.1). */
export const CALCULATIONS_VERSION = '8.0'

/** HMRC's calculationId: a UUID, or 8 digits for an older calculation (as 1227 checks it). */
export const CALCULATION_ID = /^(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|\d{8})$/
const INSTANT = /^\d{4}-\d{2}-\d{2}T/

export type ItsaCalculationType = 'in_year' | 'intent_to_finalise' | 'intent_to_amend' | 'final_declaration' | 'confirm_amendment'
export type ItsaCalculationRequester = 'customer' | 'hmrc' | 'agent'
export type ItsaCalculationOutcome = 'processed' | 'error'

const TYPES: Readonly<Record<string, ItsaCalculationType>> = {
  'in-year': 'in_year',
  'intent-to-finalise': 'intent_to_finalise',
  'intent-to-amend': 'intent_to_amend',
  'final-declaration': 'final_declaration',
  'confirm-amendment': 'confirm_amendment'
}
const TYPE_WORDS = Object.fromEntries(Object.entries(TYPES).map(([w, k]) => [k, w])) as Readonly<Record<ItsaCalculationType, string>>
const REQUESTERS: Readonly<Record<string, ItsaCalculationRequester>> = { customer: 'customer', hmrc: 'hmrc', agent: 'agent' }
const OUTCOMES: Readonly<Record<string, ItsaCalculationOutcome>> = { processed: 'processed', error: 'error' }

/** A calculation as the list gives it, as `itsa_calculations` stores it. */
export interface ItsaCalculationListed {
  calculationId: string
  calculationType: ItsaCalculationType
  taxYear: string
  requestedBy: ItsaCalculationRequester
  /** HMRC's calculationTimestamp, as given. */
  calculatedAt: string
  /** Null until HMRC gives one. */
  outcome: ItsaCalculationOutcome | null
}

/** The figures the calculation viewer shows, in whole pence; null where HMRC gives none. */
export interface ItsaCalculationSummary {
  /** The day HMRC calculated it, in London: the in-year disclaimer's date. */
  calculatedOn: CivilDate
  periodFrom: CivilDate | null
  periodTo: CivilDate | null
  totalIncomeReceivedPence: number | null
  totalTaxableIncomePence: number | null
  incomeTaxChargedPence: number | null
  class2NicsPence: number | null
  class4NicsPence: number | null
  totalNicsPence: number | null
  totalIncomeTaxAndNicsDuePence: number | null
  totalTaxDeductedPence: number | null
  /** How many errors and warnings HMRC's messages carry (the words are HMRC's, shown by the viewer later). */
  errorCount: number
  warningCount: number
}

/** One calculation in full. */
export interface ItsaCalculation extends ItsaCalculationListed {
  summary: ItsaCalculationSummary
}

export type ItsaCalculationsResult = { kind: 'calculations'; calculations: ItsaCalculationListed[] } | { kind: 'not-enrolled' }

export interface CalculationsQuery {
  /** '2026-27'; this tax year in London by default. */
  taxYear?: string
  /** One type only. */
  calculationType?: ItsaCalculationType
}

const API = 'Individual Calculations'

/** Refuses unless Individual Calculations is pinned to 8.0: 9.0 is never called. */
export function assertVersion8(version = HMRC_APIS['individual-calculations'].version): void {
  if (version !== CALCULATIONS_VERSION) throw new Error(`HMRC’s Individual Calculations is used at version ${CALCULATIONS_VERSION} only, never ${version}.`)
}

function calculationIdOf(v: string): string {
  const id = v.trim()
  if (!CALCULATION_ID.test(id)) throw new Error('An HMRC calculation id is a UUID or 8 digits.')
  return id
}

function yearOf(q: { taxYear?: string }, o: ItsaOptions): string {
  return taxYearArg(q.taxYear ?? taxYearOf(todayInLondon((o.now ?? (() => new Date()))())))
}

/** One calculation's metadata (the list's entry, or a full answer's `metadata`), or an ItsaAnswerError. */
export function readListed(raw: unknown, taxYear: string): ItsaCalculationListed {
  const c = obj(raw)
  const calculationId = str(c.calculationId)
  const t = str(c.calculationType)
  const calculationType = t === null ? undefined : TYPES[t.toLowerCase()]
  const r = str(c.requestedBy)
  const requestedBy = r === null ? undefined : REQUESTERS[r.toLowerCase()]
  const calculatedAt = str(c.calculationTimestamp)
  if (calculationId === null || !CALCULATION_ID.test(calculationId)) throw new ItsaAnswerError(API, 'a calculation has no id')
  if (calculationType === undefined) throw new ItsaAnswerError(API, 'a calculation’s type is not one HMRC documents for 8.0')
  if (requestedBy === undefined) throw new ItsaAnswerError(API, 'a calculation does not say who asked for it')
  if (calculatedAt === null || !INSTANT.test(calculatedAt) || Number.isNaN(Date.parse(calculatedAt))) throw new ItsaAnswerError(API, 'a calculation has no time')
  const out = str(c.calculationOutcome)
  return {
    calculationId,
    calculationType,
    taxYear: taxYearOr(c.taxYear) ?? taxYear,
    requestedBy,
    calculatedAt,
    outcome: out === null ? null : (OUTCOMES[out.toLowerCase()] ?? null)
  }
}

/** HMRC's list, in HMRC's order. */
export function readCalculations(body: unknown, taxYear: string): ItsaCalculationListed[] {
  if (body === null) return []
  const v = obj(body).calculations
  if (v === undefined) return []
  if (!Array.isArray(v)) throw new ItsaAnswerError(API, 'the calculations are not a list')
  return v.map((c) => readListed(c, taxYear))
}

const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0)

/** The viewer's figures from a full answer (`calculation.taxCalculation`), in whole pence. */
export function readSummary(body: unknown, listed: ItsaCalculationListed): ItsaCalculationSummary {
  const b = obj(body)
  const meta = obj(b.metadata)
  const tax = obj(obj(b.calculation).taxCalculation)
  const incomeTax = obj(tax.incomeTax)
  const nics = obj(tax.nics)
  const messages = obj(b.messages)
  return {
    calculatedOn: instantToLondonDate(listed.calculatedAt),
    periodFrom: dateOr(meta.periodFrom),
    periodTo: dateOr(meta.periodTo),
    totalIncomeReceivedPence: penceOf(incomeTax.totalIncomeReceivedFromAllSources),
    totalTaxableIncomePence: penceOf(incomeTax.totalTaxableIncome),
    incomeTaxChargedPence: penceOf(incomeTax.incomeTaxCharged),
    class2NicsPence: penceOf(obj(nics.class2Nics).amount),
    class4NicsPence: penceOf(obj(nics.class4Nics).totalAmount),
    totalNicsPence: penceOf(nics.totalNic),
    totalIncomeTaxAndNicsDuePence: penceOf(tax.totalIncomeTaxAndNicsDue),
    totalTaxDeductedPence: penceOf(tax.totalTaxDeducted),
    errorCount: count(messages.errors),
    warningCount: count(messages.warnings)
  }
}

/** The client's calculations for the tax year (this year by default), optionally of one type. Not signed up is `{ kind: 'not-enrolled' }`. */
export async function listCalculations(client: ItsaApiClient, target: ItsaTarget, q: CalculationsQuery = {}, o: ItsaOptions = {}): Promise<ItsaCalculationsResult> {
  assertVersion8()
  gate(o)
  const nino = ninoOf(target)
  const taxYear = yearOf(q, o)
  if (q.calculationType !== undefined && TYPE_WORDS[q.calculationType] === undefined) throw new Error('A calculation type is in-year, intent to finalise, intent to amend, final declaration or confirm amendment.')
  const query = { calculationType: q.calculationType === undefined ? undefined : TYPE_WORDS[q.calculationType] }
  try {
    const r = await client.call({ ...common('individual-calculations', target, o), method: 'GET', path: CALCULATIONS_PATH, params: { nino, taxYear }, query })
    return { kind: 'calculations', calculations: r.nothingHeld ? [] : readCalculations(r.body, taxYear) }
  } catch (err) {
    if (isNotEnrolled(err)) return { kind: 'not-enrolled' }
    throw err
  }
}

/** One calculation in full, or null when HMRC holds none by that id. Not signed up is `{ kind: 'not-enrolled' }`. */
export async function getCalculation(client: ItsaApiClient, target: ItsaTarget, taxYear: string, calculationId: string, o: ItsaOptions = {}): Promise<ItsaCalculation | null | { kind: 'not-enrolled' }> {
  assertVersion8()
  gate(o)
  const nino = ninoOf(target)
  const year = taxYearArg(taxYear)
  const id = calculationIdOf(calculationId)
  try {
    const r = await client.call({ ...common('individual-calculations', target, o), method: 'GET', path: CALCULATION_PATH, params: { nino, taxYear: year, calculationId: id } })
    if (r.nothingHeld || r.body === null) return null
    const listed = readListed(obj(r.body).metadata, year)
    if (listed.calculationId.toLowerCase() !== id.toLowerCase()) throw new ItsaAnswerError(API, 'the calculation read is not the one asked for')
    if (listed.taxYear !== year) throw new ItsaAnswerError(API, 'the calculation read is for another tax year')
    return { ...listed, summary: readSummary(r.body, listed) }
  } catch (err) {
    if (isNotEnrolled(err)) return { kind: 'not-enrolled' }
    throw err
  }
}

/**
 * The latest in-year estimate for the tax year (this year by default), read
 * in full; null when HMRC lists none. Shown only with HMRC's disclaimer,
 * dated `summary.calculatedOn` (07 §25.4).
 */
export async function getLatestInYearCalculation(client: ItsaApiClient, target: ItsaTarget, q: { taxYear?: string } = {}, o: ItsaOptions = {}): Promise<ItsaCalculation | null | { kind: 'not-enrolled' }> {
  const taxYear = yearOf(q, o)
  const list = await listCalculations(client, target, { taxYear, calculationType: 'in_year' }, o)
  if (list.kind === 'not-enrolled') return list
  const inYear = list.calculations.filter((c) => c.calculationType === 'in_year')
  if (inYear.length === 0) return null
  const latest = inYear.reduce((a, c) => (Date.parse(c.calculatedAt) > Date.parse(a.calculatedAt) ? c : a))
  return getCalculation(client, target, taxYear, latest.calculationId, o)
}
