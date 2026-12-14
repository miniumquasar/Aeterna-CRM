/**
 * HMRC's Business Income Source Summary (BISS) API, **version 3.0** (pinned
 * in config.ts: `Accept: application/vnd.hmrc.3.0+json`), for Release 2,
 * Income Tax read-only (07 §25.1; C11.9, P8.79). A hand-written client of
 * the one endpoint:
 *
 *   GET /individuals/self-assessment/income-summary/{nino}/{typeOfBusiness}/{taxYear}/{businessId}
 *
 * It returns one business's year-to-date totals for the tax year from the
 * quarterly updates HMRC has received: income, expenses, additions and
 * deductions, and the net and taxable profit or loss, in whole pence. It is
 * the only in-year profit figure a supporting agent may see, so it is read
 * for main and supporting agents alike (07 §25.1, §27.3).
 *
 * HMRC's 404 (nothing submitted for that business and year yet) is null.
 * `CLIENT_NOT_MTD_ENROLLED` is `{ kind: 'not-enrolled' }`, as in
 * individual-details.ts. Everything else is the pipeline's HmrcCallError.
 * The NINO, the business id and the tax year are path values,
 * percent-encoded by the pipeline and never logged; the NINO is never
 * returned. HMRC's type of business is self-employment, UK property or
 * foreign property; Business Details' `property_unspecified` cannot be
 * asked for and is refused before anything is sent. Release 2's production
 * gate is `incomeTaxAvailableIn` (OD-31).
 */
import { todayInLondon } from '@shared/domain/dates'
import { taxYearOf } from '@shared/domain/deadlines'
import { BUSINESS_ID, type ItsaBusinessType } from './business-details'
import {
  ItsaAnswerError,
  common,
  gate,
  isNotEnrolled,
  ninoOf,
  obj,
  penceOf,
  taxYearArg,
  type ItsaApiClient,
  type ItsaOptions,
  type ItsaTarget
} from './individual-details'

export const BISS_PATH = '/individuals/self-assessment/income-summary/{nino}/{typeOfBusiness}/{taxYear}/{businessId}'

/** The one version used. */
export const BISS_VERSION = '3.0'

export type BissBusinessType = Exclude<ItsaBusinessType, 'property_unspecified'>

const TYPE_WORDS: Readonly<Record<BissBusinessType, string>> = {
  self_employment: 'self-employment',
  uk_property: 'uk-property',
  foreign_property: 'foreign-property'
}

const API = 'Business Income Source Summary'

/** One business's year-to-date totals, in whole pence; null where HMRC gives none. */
export interface BissSummary {
  businessId: string
  typeOfBusiness: BissBusinessType
  taxYear: string
  incomePence: number | null
  expensesPence: number | null
  additionsPence: number | null
  deductionsPence: number | null
  netProfitPence: number
  taxableProfitPence: number
  netLossPence: number
  taxableLossPence: number
  /** The year-to-date profit (positive) or loss (negative): net profit less net loss. */
  profitOrLossPence: number
}

/** A business to read, as Business Details gives it. */
export interface BissBusiness {
  businessId: string
  typeOfBusiness: ItsaBusinessType
}

export type BissResult = { kind: 'summary'; summary: BissSummary | null } | { kind: 'not-enrolled' }

export type BissYearResult =
  | {
      kind: 'summaries'
      taxYear: string
      /** One per business HMRC has figures for, in the order asked. */
      summaries: BissSummary[]
      /** Businesses HMRC has nothing for yet this year. */
      noFigures: string[]
      /** Businesses whose type HMRC cannot be asked for (`property_unspecified`). */
      notAsked: string[]
    }
  | { kind: 'not-enrolled' }

const amount = (v: unknown): number => {
  const p = penceOf(v)
  return p === null ? 0 : Math.abs(p)
}

/** HMRC's answer, or an ItsaAnswerError: a summary with no profit and no loss is not one. */
export function readSummary(body: unknown, business: { businessId: string; typeOfBusiness: BissBusinessType }, taxYear: string): BissSummary {
  const b = obj(body)
  const total = obj(b.total)
  if (b.profit === undefined && b.loss === undefined) throw new ItsaAnswerError(API, 'the summary has no profit or loss')
  const profit = obj(b.profit)
  const loss = obj(b.loss)
  const netProfitPence = amount(profit.net)
  const netLossPence = amount(loss.net)
  return {
    businessId: business.businessId,
    typeOfBusiness: business.typeOfBusiness,
    taxYear,
    incomePence: penceOf(total.income),
    expensesPence: penceOf(total.expenses),
    additionsPence: penceOf(total.additions),
    deductionsPence: penceOf(total.deductions),
    netProfitPence,
    taxableProfitPence: amount(profit.taxable),
    netLossPence,
    taxableLossPence: amount(loss.taxable),
    profitOrLossPence: netProfitPence - netLossPence
  }
}

function businessOf(b: BissBusiness): { businessId: string; typeOfBusiness: BissBusinessType; word: string } {
  const businessId = b.businessId.trim().toUpperCase()
  if (!BUSINESS_ID.test(businessId)) throw new Error('An HMRC business id is X, a letter or digit, IS and 11 digits.')
  if (b.typeOfBusiness === 'property_unspecified') throw new Error('HMRC gives a summary for a self-employment, UK property or foreign property business only.')
  const word = TYPE_WORDS[b.typeOfBusiness]
  if (word === undefined) throw new Error('A type of business is self-employment, UK property or foreign property.')
  return { businessId, typeOfBusiness: b.typeOfBusiness, word }
}

function yearOf(taxYear: string | undefined, o: ItsaOptions): string {
  return taxYearArg(taxYear ?? taxYearOf(todayInLondon((o.now ?? (() => new Date()))())))
}

/** One business's year-to-date summary for the tax year (this year by default); null when HMRC has nothing yet. */
export async function getBusinessSummary(client: ItsaApiClient, target: ItsaTarget, business: BissBusiness, taxYear?: string, o: ItsaOptions = {}): Promise<BissResult> {
  gate(o)
  const nino = ninoOf(target)
  const year = yearOf(taxYear, o)
  const b = businessOf(business)
  try {
    const r = await client.call({
      ...common('business-income-source-summary', target, o),
      method: 'GET',
      path: BISS_PATH,
      params: { nino, typeOfBusiness: b.word, taxYear: year, businessId: b.businessId }
    })
    if (r.nothingHeld || r.body === null) return { kind: 'summary', summary: null }
    return { kind: 'summary', summary: readSummary(r.body, b, year) }
  } catch (err) {
    if (isNotEnrolled(err)) return { kind: 'not-enrolled' }
    throw err
  }
}

/**
 * The year-to-date profit or loss of each business (one call each, paced by
 * the pipeline's limiter), for the tax year (this year by default).
 */
export async function getYearToDateSummaries(client: ItsaApiClient, target: ItsaTarget, businesses: readonly BissBusiness[], taxYear?: string, o: ItsaOptions = {}): Promise<BissYearResult> {
  gate(o)
  ninoOf(target)
  const year = yearOf(taxYear, o)
  const summaries: BissSummary[] = []
  const noFigures: string[] = []
  const notAsked: string[] = []
  for (const business of businesses) {
    if (business.typeOfBusiness === 'property_unspecified') {
      notAsked.push(business.businessId)
      continue
    }
    const r = await getBusinessSummary(client, target, business, year, o)
    if (r.kind === 'not-enrolled') return r
    if (r.summary === null) noFigures.push(business.businessId.trim().toUpperCase())
    else summaries.push(r.summary)
  }
  return { kind: 'summaries', taxYear: year, summaries, noFigures, notAsked }
}
