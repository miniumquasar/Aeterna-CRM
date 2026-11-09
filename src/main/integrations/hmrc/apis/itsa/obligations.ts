/**
 * HMRC's Obligations API, **version 3.0** (pinned in config.ts:
 * `Accept: application/vnd.hmrc.3.0+json`), for Release 2, Income Tax
 * read-only (07 §25.1, §25.2; C11.8, P8.78). A hand-written client of the
 * two endpoints the CRM uses:
 *
 *   GET /obligations/details/{nino}/income-and-expenditure    each business's quarterly updates
 *   GET /obligations/details/{nino}/final-declaration         the year's tax return
 *
 * `getYearObligations` reads both for one tax year: the quarterly updates of
 * every business HMRC has for the client (a range of the tax year itself, 6
 * April to 5 April, as HMRC's examples ask) and the tax return obligation.
 * Each comes back as `itsa_obligations` (1226) stores it: the kind, the tax
 * year, HMRC's businessId and type of business (quarterly only), HMRC's
 * start, end and due dates as given, open or fulfilled, and the date HMRC
 * received it. HMRC's `dueDate` is the authority (the 7th from 2026-27) and
 * is never derived from the period end (07 §27.3).
 *
 * A range is at most 366 days (`OBLIGATIONS_MAX_DAYS`), refused before
 * anything is sent. HMRC's 404 `NO_OBLIGATIONS_FOUND` (every business
 * reporting annually, or nothing for that year) is the typed result
 * `{ kind: 'no-obligations' }`, which the sync stores as the feed
 * `no_obligations` for the year (07 §27.3, P8.81); a 404 MATCHING_RESOURCE_
 * NOT_FOUND is the same. `CLIENT_NOT_MTD_ENROLLED` is `{ kind:
 * 'not-enrolled' }`, as in individual-details.ts. Everything else is the
 * pipeline's HmrcCallError, unchanged.
 *
 * Supporting agents may read obligations (07 §27.3). The NINO is a path
 * value only, percent-encoded by the pipeline and never logged or returned;
 * the business id and dates go in the query, which is sent and never
 * logged. Release 2's production gate is `incomeTaxAvailableIn` (OD-31).
 * *final-declaration* is HMRC's endpoint name only; the screens say "tax
 * return" (07 §25.3).
 */
import { compareDates, daysBetween, isCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { taxYearEnd, taxYearOf, taxYearStart } from '@shared/domain/deadlines'
import { HmrcCallError } from '../../http/client'
import { BUSINESS_ID, type ItsaBusinessType } from './business-details'
import {
  ItsaAnswerError,
  common,
  dateOr,
  gate,
  isNotEnrolled,
  ninoOf,
  obj,
  str,
  taxYearArg,
  type ItsaApiClient,
  type ItsaOptions,
  type ItsaTarget
} from './individual-details'

export const QUARTERLY_OBLIGATIONS_PATH = '/obligations/details/{nino}/income-and-expenditure'
export const TAX_RETURN_OBLIGATIONS_PATH = '/obligations/details/{nino}/final-declaration'

/** HMRC gives obligations for at most 366 days at once (07 §25.1). */
export const OBLIGATIONS_MAX_DAYS = 366

/** HMRC's code for a 404 with no obligations for the range or year. */
export const NO_OBLIGATIONS_CODE = 'NO_OBLIGATIONS_FOUND'

export type ItsaObligationKind = 'quarterly' | 'tax_return'
export type ItsaObligationStatus = 'open' | 'fulfilled'

const TYPES: Readonly<Record<string, ItsaBusinessType>> = {
  'self-employment': 'self_employment',
  'uk-property': 'uk_property',
  'foreign-property': 'foreign_property',
  'property-unspecified': 'property_unspecified'
}
const TYPE_WORDS: Readonly<Record<ItsaBusinessType, string>> = {
  self_employment: 'self-employment',
  uk_property: 'uk-property',
  foreign_property: 'foreign-property',
  property_unspecified: 'property-unspecified'
}

/** One obligation, as `itsa_obligations` stores it. */
export interface ItsaObligationRead {
  kind: ItsaObligationKind
  /** '2026-27': the tax year the period ends in (a calendar quarter from 1 April belongs to the year it ends in). */
  taxYear: string
  /** HMRC's businessId and type of business; set exactly for a quarterly update. */
  businessId: string | null
  typeOfBusiness: ItsaBusinessType | null
  periodStart: CivilDate
  periodEnd: CivilDate
  /** HMRC's dueDate, as given; never derived. */
  dueDate: CivilDate
  status: ItsaObligationStatus
  /** The date HMRC received it; only when fulfilled, and null when HMRC gives none. */
  receivedOn: CivilDate | null
}

/** What one endpoint comes back as. */
export type ItsaObligationsResult = { kind: 'obligations'; obligations: ItsaObligationRead[] } | { kind: 'no-obligations' } | { kind: 'not-enrolled' }

/** One tax year's obligations: the quarterly updates and the tax return, each read on its own. */
export type ItsaYearObligations =
  | {
      kind: 'year'
      taxYear: string
      quarterly: { kind: 'obligations'; obligations: ItsaObligationRead[] } | { kind: 'no-obligations' }
      taxReturn: { kind: 'obligations'; obligations: ItsaObligationRead[] } | { kind: 'no-obligations' }
    }
  | { kind: 'not-enrolled' }

export interface QuarterlyObligationsQuery {
  /** Both dates or neither; at most 366 days apart. Neither is allowed only for open obligations. */
  from?: string
  to?: string
  status?: ItsaObligationStatus
  /** One business only: its id, and its type (HMRC asks for both together). */
  businessId?: string
  typeOfBusiness?: ItsaBusinessType
}

export interface TaxReturnObligationQuery {
  /** '2026-27'; this tax year in London by default. */
  taxYear?: string
  status?: ItsaObligationStatus
}

const API = 'Obligations'

function dateArg(v: string, what: string): CivilDate {
  if (!isCivilDate(v)) throw new Error(`The ${what} date is a real date, YYYY-MM-DD.`)
  return v
}

/** The quarterly query, checked: a range in order and at most 366 days (or open alone), a business named with its type. */
export function quarterlyQuery(q: QuarterlyObligationsQuery): Record<string, string | undefined> {
  if (q.status !== undefined && q.status !== 'open' && q.status !== 'fulfilled') throw new Error('An obligation status is open or fulfilled.')
  if ((q.businessId === undefined) !== (q.typeOfBusiness === undefined)) throw new Error('A business is named with both its id and its type.')
  let businessId: string | undefined
  let typeOfBusiness: string | undefined
  if (q.businessId !== undefined && q.typeOfBusiness !== undefined) {
    businessId = q.businessId.trim().toUpperCase()
    if (!BUSINESS_ID.test(businessId)) throw new Error('An HMRC business id is X, a letter or digit, IS and 11 digits.')
    typeOfBusiness = TYPE_WORDS[q.typeOfBusiness]
    if (typeOfBusiness === undefined) throw new Error('A type of business is self-employment, UK property, foreign property or property.')
  }
  if ((q.from === undefined) !== (q.to === undefined)) throw new Error('Obligations are read with both dates or neither.')
  if (q.from === undefined || q.to === undefined) {
    if (q.status !== 'open') throw new Error('HMRC needs a date range unless only open obligations are read.')
    return { typeOfBusiness, businessId, status: q.status }
  }
  const fromDate = dateArg(q.from, 'from')
  const toDate = dateArg(q.to, 'to')
  if (compareDates(fromDate, toDate) > 0) throw new Error('The from date is after the to date.')
  if (daysBetween(fromDate, toDate) > OBLIGATIONS_MAX_DAYS) throw new Error(`HMRC gives obligations for at most ${OBLIGATIONS_MAX_DAYS} days at once.`)
  return { typeOfBusiness, businessId, fromDate, toDate, status: q.status }
}

/** One period of HMRC's answer, or an ItsaAnswerError: a period half read would let the sync think a quarter had gone. */
export function readPeriod(raw: unknown, kind: ItsaObligationKind, business: { businessId: string; typeOfBusiness: ItsaBusinessType } | null): ItsaObligationRead {
  const p = obj(raw)
  const periodStart = dateOr(p.periodStartDate)
  const periodEnd = dateOr(p.periodEndDate)
  const dueDate = dateOr(p.dueDate)
  const word = str(p.status)?.toLowerCase()
  const status: ItsaObligationStatus | null = word === 'open' || word === 'o' ? 'open' : word === 'fulfilled' || word === 'f' ? 'fulfilled' : null
  if (periodStart === null || periodEnd === null || dueDate === null || status === null) throw new ItsaAnswerError(API, 'an obligation has no dates or status')
  if (compareDates(periodEnd, periodStart) < 0) throw new ItsaAnswerError(API, 'an obligation ends before it starts')
  return {
    kind,
    taxYear: taxYearOf(periodEnd),
    businessId: business?.businessId ?? null,
    typeOfBusiness: business?.typeOfBusiness ?? null,
    periodStart,
    periodEnd,
    dueDate,
    status,
    receivedOn: status === 'fulfilled' ? dateOr(p.receivedDate) : null
  }
}

function listOf(v: unknown, what: string): unknown[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) throw new ItsaAnswerError(API, `the ${what} are not a list`)
  return v
}

/** HMRC's quarterly answer: one entry per business, each with its periods, in HMRC's order. */
export function readQuarterly(body: unknown): ItsaObligationRead[] {
  if (body === null) return []
  const out: ItsaObligationRead[] = []
  for (const raw of listOf(obj(body).obligations, 'obligations')) {
    const b = obj(raw)
    const businessId = str(b.businessId)
    const t = str(b.typeOfBusiness)
    const typeOfBusiness = t === null ? undefined : TYPES[t]
    if (businessId === null || !BUSINESS_ID.test(businessId) || typeOfBusiness === undefined) throw new ItsaAnswerError(API, 'a business’s obligations have no business id or type')
    for (const p of listOf(b.obligationDetails, 'obligation details')) out.push(readPeriod(p, 'quarterly', { businessId, typeOfBusiness }))
  }
  return out
}

/** HMRC's tax return answer: the year's obligation (HMRC may list it under `obligations` or nest its details). */
export function readTaxReturn(body: unknown): ItsaObligationRead[] {
  if (body === null) return []
  const out: ItsaObligationRead[] = []
  for (const raw of listOf(obj(body).obligations, 'obligations')) {
    const o = obj(raw)
    const nested = o.obligationDetails
    if (Array.isArray(nested)) for (const p of nested) out.push(readPeriod(p, 'tax_return', null))
    else out.push(readPeriod(o, 'tax_return', null))
  }
  return out
}

/** True when the error is HMRC's 404 NO_OBLIGATIONS_FOUND. */
export function isNoObligations(err: unknown): boolean {
  return err instanceof HmrcCallError && err.hmrc !== null && err.hmrc.has(NO_OBLIGATIONS_CODE)
}

async function read(
  client: ItsaApiClient,
  target: ItsaTarget,
  path: string,
  query: Record<string, string | undefined>,
  o: ItsaOptions,
  reader: (body: unknown) => ItsaObligationRead[]
): Promise<ItsaObligationsResult> {
  const nino = ninoOf(target)
  try {
    const r = await client.call({ ...common('obligations', target, o), method: 'GET', path, params: { nino }, query })
    if (r.nothingHeld) return { kind: 'no-obligations' }
    return { kind: 'obligations', obligations: reader(r.body) }
  } catch (err) {
    if (isNotEnrolled(err)) return { kind: 'not-enrolled' }
    if (isNoObligations(err)) return { kind: 'no-obligations' }
    throw err
  }
}

/** The quarterly updates for a range (at most 366 days) or, with no range, the open ones; every business unless one is named. */
export async function getQuarterlyObligations(client: ItsaApiClient, target: ItsaTarget, q: QuarterlyObligationsQuery, o: ItsaOptions = {}): Promise<ItsaObligationsResult> {
  gate(o)
  const query = quarterlyQuery(q)
  return read(client, target, QUARTERLY_OBLIGATIONS_PATH, query, o, readQuarterly)
}

/** The tax return obligation for the tax year (this year in London by default). */
export async function getTaxReturnObligation(client: ItsaApiClient, target: ItsaTarget, q: TaxReturnObligationQuery = {}, o: ItsaOptions = {}): Promise<ItsaObligationsResult> {
  gate(o)
  if (q.status !== undefined && q.status !== 'open' && q.status !== 'fulfilled') throw new Error('An obligation status is open or fulfilled.')
  const taxYear = taxYearArg(q.taxYear ?? taxYearOf(todayInLondon((o.now ?? (() => new Date()))())))
  const r = await read(client, target, TAX_RETURN_OBLIGATIONS_PATH, { taxYear, status: q.status }, o, readTaxReturn)
  if (r.kind !== 'obligations') return r
  return { kind: 'obligations', obligations: r.obligations.map((x) => ({ ...x, taxYear })) }
}

/**
 * The whole tax year (this year in London by default): every business's
 * quarterly updates over 6 April to 5 April, then the tax return. Not signed
 * up is `{ kind: 'not-enrolled' }`; each part may be `no-obligations` on its
 * own (every business reporting annually still has a tax return).
 */
export async function getYearObligations(client: ItsaApiClient, target: ItsaTarget, taxYear?: string, o: ItsaOptions = {}): Promise<ItsaYearObligations> {
  gate(o)
  const year = taxYearArg(taxYear ?? taxYearOf(todayInLondon((o.now ?? (() => new Date()))())))
  const from = taxYearStart(year)
  const to = taxYearEnd(year)
  if (from === null || to === null) throw new Error('A tax year is written 2026-27, the second year following the first.')
  const quarterly = await getQuarterlyObligations(client, target, { from, to }, o)
  if (quarterly.kind === 'not-enrolled') return quarterly
  const taxReturn = await getTaxReturnObligation(client, target, { taxYear: year }, o)
  if (taxReturn.kind === 'not-enrolled') return taxReturn
  return { kind: 'year', taxYear: year, quarterly, taxReturn }
}
