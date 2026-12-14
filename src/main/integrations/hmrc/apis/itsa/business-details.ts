/**
 * HMRC's Business Details API, **version 2.0** (pinned in config.ts:
 * `Accept: application/vnd.hmrc.2.0+json`), reads only, for Release 2,
 * Income Tax read-only (07 §25.1; C11.7, P8.77). A hand-written client of
 * the two read endpoints the CRM uses (the writes, the quarterly period type
 * and the accounting type, are later):
 *
 *   GET /individuals/business/details/{nino}/list             the client's businesses
 *   GET /individuals/business/details/{nino}/{businessId}     one business in full
 *
 * `getBusinesses` lists the client's self-employment and property
 * businesses, then reads each in full (one call per business, paced by the
 * pipeline's limiter), and returns for each what `itsa_businesses` (1225)
 * stores: HMRC's `businessId`, the type of business, the trading name, the
 * start and end dates, cash or accruals, the quarterly period type the
 * client chose (standard or calendar) and the latency HMRC gives a new
 * business ("reporting annually until …"; the word *latent* is never shown,
 * 07 §25.3).
 *
 * `CLIENT_NOT_MTD_ENROLLED` is a typed result, `{ kind: 'not-enrolled' }`;
 * HMRC's 404 (MATCHING_RESOURCE_NOT_FOUND) on the list is no businesses, and
 * on one business's read means it has gone since the list, so it is left
 * out. Everything else is the pipeline's HmrcCallError, unchanged. The NINO
 * and the business id are path values, percent-encoded by the pipeline and
 * never logged; the NINO is never returned. Release 2's production gate is
 * individual-details.ts's `incomeTaxAvailableIn` (OD-31).
 */
import type { CivilDate } from '@shared/domain/dates'
import {
  ItsaAnswerError,
  common,
  dateOr,
  gate,
  isNotEnrolled,
  ninoOf,
  obj,
  str,
  taxYearOr,
  type ItsaApiClient,
  type ItsaOptions,
  type ItsaTarget
} from './individual-details'

export const BUSINESS_LIST_PATH = '/individuals/business/details/{nino}/list'
export const BUSINESS_PATH = '/individuals/business/details/{nino}/{businessId}'

/** HMRC's businessId: X, a letter or digit, IS, then 11 digits ('XAIS12345678901'). */
export const BUSINESS_ID = /^X[A-Z0-9]IS\d{11}$/

export type ItsaBusinessType = 'self_employment' | 'uk_property' | 'foreign_property' | 'property_unspecified'
export type ItsaAccountingType = 'cash' | 'accruals'
export type ItsaQuarterlyPeriodType = 'standard' | 'calendar'
export type ItsaLatencyIndicator = 'annual' | 'quarterly'

const TYPES: Readonly<Record<string, ItsaBusinessType>> = {
  'self-employment': 'self_employment',
  'uk-property': 'uk_property',
  'foreign-property': 'foreign_property',
  'property-unspecified': 'property_unspecified'
}
const ACCOUNTING: Readonly<Record<string, ItsaAccountingType>> = { CASH: 'cash', ACCRUALS: 'accruals' }
const PERIOD_TYPES: Readonly<Record<string, ItsaQuarterlyPeriodType>> = { standard: 'standard', calendar: 'calendar' }
const LATENCY: Readonly<Record<string, ItsaLatencyIndicator>> = { A: 'annual', Q: 'quarterly' }

/** A business as the list gives it. */
export interface ItsaBusinessSummary {
  businessId: string
  typeOfBusiness: ItsaBusinessType
  tradingName: string | null
}

/** The latency HMRC gives a new business: when it ends, and annual or quarterly in each of the two years it covers. */
export interface ItsaLatency {
  endDate: CivilDate
  taxYear1: string
  indicator1: ItsaLatencyIndicator
  taxYear2: string
  indicator2: ItsaLatencyIndicator
}

/** One business in full, as `itsa_businesses` stores it. */
export interface ItsaBusiness extends ItsaBusinessSummary {
  commencementDate: CivilDate | null
  cessationDate: CivilDate | null
  accountingType: ItsaAccountingType | null
  /** The quarterly period type the client chose, and the tax year chosen for; null when HMRC gives none. */
  quarterlyPeriodType: ItsaQuarterlyPeriodType | null
  quarterlyTypeTaxYear: string | null
  /** Null when the business is not in latency (or HMRC gives the details only in part). */
  latency: ItsaLatency | null
}

export type ItsaBusinessesResult = { kind: 'businesses'; businesses: ItsaBusiness[] } | { kind: 'not-enrolled' }

const API = 'Business Details'

function businessIdOf(v: string): string {
  const id = v.trim().toUpperCase()
  if (!BUSINESS_ID.test(id)) throw new Error('An HMRC business id is X, a letter or digit, IS and 11 digits.')
  return id
}

const nameOf = (v: unknown): string | null => {
  const s = str(v)
  return s === null ? null : s.slice(0, 105)
}

/** One entry of the list, or an ItsaAnswerError: a business half read would drop its quarterly updates. */
export function readSummary(raw: unknown): ItsaBusinessSummary {
  const b = obj(raw)
  const businessId = str(b.businessId)
  const type = str(b.typeOfBusiness)
  const typeOfBusiness = type === null ? undefined : TYPES[type]
  if (businessId === null || !BUSINESS_ID.test(businessId) || typeOfBusiness === undefined) throw new ItsaAnswerError(API, 'a business has no id or type')
  return { businessId, typeOfBusiness, tradingName: nameOf(b.tradingName) }
}

/** The latency details, whole or not at all (as `itsa_businesses` keeps them). */
export function readLatency(raw: unknown): ItsaLatency | null {
  const l = obj(raw)
  const endDate = dateOr(l.latencyEndDate)
  const taxYear1 = taxYearOr(l.taxYear1)
  const taxYear2 = taxYearOr(l.taxYear2)
  const i1 = str(l.latencyIndicator1)
  const i2 = str(l.latencyIndicator2)
  const indicator1 = i1 === null ? undefined : LATENCY[i1]
  const indicator2 = i2 === null ? undefined : LATENCY[i2]
  if (endDate === null || taxYear1 === null || taxYear2 === null || indicator1 === undefined || indicator2 === undefined) return null
  return { endDate, taxYear1, indicator1, taxYear2, indicator2 }
}

/** One business in full. The type comes from the summary when the read leaves it out. */
export function readBusiness(raw: unknown, summary?: ItsaBusinessSummary): ItsaBusiness {
  const b = obj(raw)
  const s = readSummary({ businessId: b.businessId ?? summary?.businessId, typeOfBusiness: b.typeOfBusiness ?? typeWord(summary), tradingName: b.tradingName ?? summary?.tradingName })
  const commencementDate = dateOr(b.commencementDate)
  const cessationDate = dateOr(b.cessationDate)
  if (commencementDate !== null && cessationDate !== null && cessationDate < commencementDate) throw new ItsaAnswerError(API, 'a business stopped before it started')
  const acc = str(b.accountingType)
  const choice = obj(b.quarterlyTypeChoice)
  const pt = str(choice.quarterlyPeriodType)
  const quarterlyPeriodType = pt === null ? null : (PERIOD_TYPES[pt.toLowerCase()] ?? null)
  return {
    ...s,
    commencementDate,
    cessationDate,
    accountingType: acc === null ? null : (ACCOUNTING[acc.toUpperCase()] ?? null),
    quarterlyPeriodType,
    quarterlyTypeTaxYear: quarterlyPeriodType === null ? null : taxYearOr(choice.taxYearOfChoice),
    latency: b.latencyDetails === undefined ? null : readLatency(b.latencyDetails)
  }
}

/** HMRC's word for a summary's type, to read a full answer that left it out. */
function typeWord(summary?: ItsaBusinessSummary): string | undefined {
  if (!summary) return undefined
  return Object.keys(TYPES).find((k) => TYPES[k] === summary.typeOfBusiness)
}

/** The list's entries, or an ItsaAnswerError when they are not a list. */
function listOf(body: unknown): unknown[] {
  if (body === null) return []
  const v = obj(body).listOfBusinesses
  if (v === undefined) return []
  if (!Array.isArray(v)) throw new ItsaAnswerError(API, 'the businesses are not a list')
  return v
}

/** The client's businesses as the list gives them (id, type, trading name). Not signed up is `{ kind: 'not-enrolled' }`. */
export async function listBusinesses(client: ItsaApiClient, target: ItsaTarget, o: ItsaOptions = {}): Promise<{ kind: 'businesses'; businesses: ItsaBusinessSummary[] } | { kind: 'not-enrolled' }> {
  gate(o)
  const nino = ninoOf(target)
  try {
    const r = await client.call({ ...common('business-details', target, o), method: 'GET', path: BUSINESS_LIST_PATH, params: { nino } })
    return { kind: 'businesses', businesses: r.nothingHeld ? [] : listOf(r.body).map(readSummary) }
  } catch (err) {
    if (isNotEnrolled(err)) return { kind: 'not-enrolled' }
    throw err
  }
}

/** One business in full, or null when HMRC holds none by that id. */
export async function getBusiness(client: ItsaApiClient, target: ItsaTarget, businessId: string, o: ItsaOptions = {}, summary?: ItsaBusinessSummary): Promise<ItsaBusiness | null> {
  gate(o)
  const nino = ninoOf(target)
  const id = businessIdOf(businessId)
  const r = await client.call({ ...common('business-details', target, o), method: 'GET', path: BUSINESS_PATH, params: { nino, businessId: id } })
  if (r.nothingHeld || r.body === null) return null
  const business = readBusiness(r.body, summary)
  if (business.businessId !== id) throw new ItsaAnswerError(API, 'the business read is not the one asked for')
  return business
}

/**
 * Every business the client has, each read in full, in the list's order.
 * Not signed up is `{ kind: 'not-enrolled' }`; a business that has gone
 * between the list and its read is left out.
 */
export async function getBusinesses(client: ItsaApiClient, target: ItsaTarget, o: ItsaOptions = {}): Promise<ItsaBusinessesResult> {
  const list = await listBusinesses(client, target, o)
  if (list.kind === 'not-enrolled') return list
  const businesses: ItsaBusiness[] = []
  for (const s of list.businesses) {
    try {
      const b = await getBusiness(client, target, s.businessId, o, s)
      if (b !== null) businesses.push(b)
    } catch (err) {
      if (isNotEnrolled(err)) return { kind: 'not-enrolled' }
      throw err
    }
  }
  return { kind: 'businesses', businesses }
}
