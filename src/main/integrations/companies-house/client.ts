/**
 * The Companies House public data API, read with the firm's own key:
 * search, a company's profile, its officers, its people with significant
 * control and its filing history. Documented at
 * developer.company-information.service.gov.uk.
 *
 * Every call goes through `HttpGet` (http.ts): Chromium's network stack,
 * and with it the PC's proxy settings, in the app; fixtures in tests.
 * Requests are paced inside Companies House's limit of 600 in five
 * minutes, and each failure becomes a CompaniesHouseError whose message a
 * person can act on and whose status says what happened (401 the key was
 * refused, 404 not found, 429 too many requests).
 */
import { companyNumber as normaliseNumber, companyTypeLabel, humanise, isRedStatus, natureOfControlLabel, officerRoleLabel, pscKindLabel, STRIKE_OFF_DETAIL } from '@shared/contracts/integrations'
import type { CompanyAccounts, CompanyAddressParts, CompanyConfirmationStatement, CompanyFiling, CompanyOfficer, CompanyProfile, CompanyPsc, CompanySearchResult, CompanySection } from '@shared/contracts/integrations'
import { companyStatusLabel } from '@shared/domain/client-status'
import { isCivilDate } from '@shared/domain/dates'
import { HttpUnreachable, netHttpGet, type HttpGet } from './http'

export const CH_API_BASE = 'https://api.company-information.service.gov.uk'

/** An error that keeps Companies House's HTTP status (404 not found, 401 key refused, 429 too many requests); null when it couldn't be reached. */
export class CompaniesHouseError extends Error {
  constructor(
    message: string,
    readonly status: number | null
  ) {
    super(message)
    this.name = 'CompaniesHouseError'
  }
}

export const NO_KEY_MESSAGE = 'Add the practice’s Companies House API key in Settings → Companies House first.'

/** 600 requests in five minutes, as Companies House allows. */
export class RateLimiter {
  private tokens: number
  private lastRefill: number

  constructor(
    private readonly max = 600,
    private readonly windowMs = 5 * 60_000,
    private readonly clock: () => number = Date.now
  ) {
    this.tokens = max
    this.lastRefill = clock()
  }

  take(): boolean {
    const now = this.clock()
    if (now - this.lastRefill >= this.windowMs) {
      this.tokens = this.max
      this.lastRefill = now
    }
    if (this.tokens <= 0) return false
    this.tokens -= 1
    return true
  }

  get remaining(): number {
    return this.tokens
  }
}

export interface ClientOptions {
  http?: HttpGet
  base?: string
  limiter?: RateLimiter
  timeoutMs?: number
}

type Json = Record<string, unknown>

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
/**
 * A date Companies House gives (`2026-03-31`, or a date-time), as its first
 * ten characters when they are a real calendar day, else null: what is read
 * here is stored unread in columns whose CHECK, made by 1.0.0's migrations,
 * passes a month or day out of range such as `2026-13-01` (GAP-SC-17, P1.40e).
 */
const date = (v: unknown): string | null => {
  const d = typeof v === 'string' ? v.slice(0, 10) : null
  return d !== null && isCivilDate(d) ? d : null
}
const flag = (v: unknown): boolean => v === true
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object') : [])
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null)

/** "Suite 2, 1 High Street, Leeds, LS1 1AA" from the address parts Companies House gives. */
export function addressLine(address: unknown): string | null {
  const a = obj(address)
  const parts = ['care_of', 'po_box', 'premises', 'address_line_1', 'address_line_2', 'locality', 'region', 'postal_code', 'country'].map((k) => text(a[k])).filter((v): v is string => !!v)
  // Premises and the first line usually read as one: "1 High Street", not "1, High Street".
  if (text(a.premises) && text(a.address_line_1) && !text(a.care_of) && !text(a.po_box)) parts.splice(0, 2, `${text(a.premises)} ${text(a.address_line_1)}`)
  return parts.length ? parts.join(', ') : null
}

export function addressParts(address: unknown): CompanyAddressParts {
  const a = obj(address)
  const premises = text(a.premises)
  const line1 = text(a.address_line_1)
  return {
    line1: premises && line1 ? `${premises} ${line1}` : (line1 ?? premises),
    line2: text(a.address_line_2),
    town: text(a.locality),
    county: text(a.region),
    postcode: text(a.postal_code),
    country: text(a.country)
  }
}

/** The things on a profile that need a look, in words. */
export function profileRedFlags(p: { status: string | null; statusDetail: string | null; accountsOverdue: boolean | null; csOverdue: boolean | null; hasInsolvencyHistory: boolean | null }): string[] {
  const out: string[] = []
  if (p.statusDetail === STRIKE_OFF_DETAIL) out.push('Proposal to strike off')
  if (p.status && isRedStatus(p.status)) out.push(companyStatusLabel(p.status) ?? humanise(p.status))
  if (p.accountsOverdue) out.push('Accounts overdue at Companies House')
  if (p.csOverdue) out.push('Confirmation statement overdue at Companies House')
  if (p.hasInsolvencyHistory) out.push('Insolvency history')
  return out
}

/** The raw profile as the API returns it; only the parts the app reads. */
export function parseProfile(raw: unknown, fallbackNumber: string): CompanyProfile {
  const r = obj(raw)
  const accountsRaw = obj(r.accounts)
  const ard = obj(accountsRaw.accounting_reference_date)
  const lastAccounts = obj(accountsRaw.last_accounts)
  const csRaw = obj(r.confirmation_statement)
  const day = Number(ard.day)
  const month = Number(ard.month)
  const accounts: CompanyAccounts = {
    nextDue: date(accountsRaw.next_due),
    overdue: flag(accountsRaw.overdue),
    nextMadeUpTo: date(accountsRaw.next_made_up_to),
    lastMadeUpTo: date(lastAccounts.made_up_to),
    lastType: text(lastAccounts.type),
    referenceDate: Number.isInteger(day) && Number.isInteger(month) && day >= 1 && day <= 31 && month >= 1 && month <= 12 ? { day, month } : null
  }
  const confirmationStatement: CompanyConfirmationStatement = {
    nextDue: date(csRaw.next_due),
    overdue: flag(csRaw.overdue),
    nextMadeUpTo: date(csRaw.next_made_up_to),
    lastMadeUpTo: date(csRaw.last_made_up_to)
  }
  const status = text(r.company_status)?.toLowerCase() ?? null
  const statusDetail = text(r.company_status_detail)?.toLowerCase() ?? null
  const type = text(r.type)?.toLowerCase() ?? null
  const hasInsolvencyHistory = flag(r.has_insolvency_history)
  return {
    companyNumber: normaliseNumber(r.company_number) ?? fallbackNumber,
    name: text(r.company_name) ?? 'Unnamed company',
    status,
    statusLabel: companyStatusLabel(status),
    statusDetail,
    type,
    typeLabel: companyTypeLabel(type),
    jurisdiction: text(r.jurisdiction),
    incorporatedOn: date(r.date_of_creation),
    ceasedOn: date(r.date_of_cessation),
    registeredOffice: addressLine(r.registered_office_address),
    registeredOfficeParts: addressParts(r.registered_office_address),
    sicCodes: Array.isArray(r.sic_codes) ? r.sic_codes.map(String).filter(Boolean) : [],
    accounts,
    confirmationStatement,
    hasCharges: flag(r.has_charges),
    hasInsolvencyHistory,
    redFlags: profileRedFlags({ status, statusDetail, accountsOverdue: accounts.overdue, csOverdue: confirmationStatement.overdue, hasInsolvencyHistory })
  }
}

/** A period of account as Companies House holds it: the day it starts and the day it ends, both real dates. */
export interface CompanyAccountsPeriod {
  startsOn: string
  endsOn: string
}

/**
 * The accounting periods and the cessation date a raw profile gives, for
 * the cross-checks of 07 §36.7 and §36.5 (CompanyAccounts keeps only the
 * made-up-to dates):
 *   nextMadeUpTo  the date the next accounts are to be made up to
 *                 (`accounts.next_made_up_to`, else `accounts.next_accounts.period_end_on`)
 *   lastPeriod    the period the last accounts filed cover
 *                 (`accounts.last_accounts.period_start_on` to `period_end_on`, else `made_up_to`),
 *                 null unless both ends are real dates and it doesn't end before it starts
 *   ceasedOn      `date_of_cessation`, the day a dissolved company ceased
 * Each null when Companies House doesn't give it.
 */
export function parseAccountsPeriods(raw: unknown): { nextMadeUpTo: string | null; lastPeriod: CompanyAccountsPeriod | null; ceasedOn: string | null } {
  const r = obj(raw)
  const accounts = obj(r.accounts)
  const last = obj(accounts.last_accounts)
  const startsOn = date(last.period_start_on)
  const endsOn = date(last.period_end_on) ?? date(last.made_up_to)
  return {
    nextMadeUpTo: date(accounts.next_made_up_to) ?? date(obj(accounts.next_accounts).period_end_on),
    // ISO dates compare as strings.
    lastPeriod: startsOn && endsOn && startsOn <= endsOn ? { startsOn, endsOn } : null,
    ceasedOn: date(r.date_of_cessation)
  }
}

/** "SMITH, John Paul" → "John Paul Smith"; other names in title case. */
export function personName(raw: unknown): string {
  const s = text(raw)
  if (!s) return 'Someone'
  const titled = (w: string): string => w.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase())
  const comma = /^([^,]+),\s*(.+)$/.exec(s)
  return comma ? `${titled(comma[2])} ${titled(comma[1])}` : titled(s)
}

const monthYear = (v: unknown): { month: number; year: number } | null => {
  const d = obj(v)
  const month = Number(d.month)
  const year = Number(d.year)
  return Number.isInteger(month) && Number.isInteger(year) && month >= 1 && month <= 12 && year > 1800 ? { month, year } : null
}

export function parseOfficer(raw: Json): CompanyOfficer {
  const role = text(raw.officer_role)?.toLowerCase() ?? 'officer'
  const resignedOn = date(raw.resigned_on)
  return {
    name: /^corporate-|^person-authorised|^manager-of/.test(role) ? (text(raw.name) ?? 'Unnamed') : personName(raw.name),
    role,
    roleLabel: officerRoleLabel(role),
    appointedOn: date(raw.appointed_on),
    resignedOn,
    nationality: text(raw.nationality),
    occupation: text(raw.occupation),
    countryOfResidence: text(raw.country_of_residence),
    dateOfBirth: monthYear(raw.date_of_birth),
    address: addressLine(raw.address),
    active: resignedOn === null
  }
}

export function parsePsc(raw: Json): CompanyPsc {
  const kind = text(raw.kind)?.toLowerCase() ?? 'individual-person-with-significant-control'
  const ceasedOn = date(raw.ceased_on)
  const natures = Array.isArray(raw.natures_of_control) ? raw.natures_of_control.map(String).filter(Boolean).map(natureOfControlLabel) : []
  return {
    name: kind.startsWith('individual') ? personName(raw.name) : (text(raw.name) ?? (kind.startsWith('super-secure') ? 'Details protected' : 'Unnamed')),
    kind,
    kindLabel: pscKindLabel(kind),
    naturesOfControl: natures,
    notifiedOn: date(raw.notified_on),
    ceasedOn,
    nationality: text(raw.nationality),
    countryOfResidence: text(raw.country_of_residence),
    dateOfBirth: monthYear(raw.date_of_birth),
    address: addressLine(raw.address),
    active: ceasedOn === null && raw.ceased !== true
  }
}

/** Filing descriptions Companies House writes as keys, in plain words; anything else humanised with its values. */
const FILING_WORDS: Record<string, string> = {
  'incorporation-company': 'Incorporation',
  'confirmation-statement-with-no-updates': 'Confirmation statement with no updates',
  'confirmation-statement-with-updates': 'Confirmation statement with updates',
  'confirmation-statement': 'Confirmation statement',
  'annual-return': 'Annual return',
  'change-registered-office-address-company-with-date-old-address-new-address': 'Registered office address changed',
  'change-registered-office-address-company-with-date-old-address': 'Registered office address changed',
  'change-registered-office-address-company': 'Registered office address changed',
  'appoint-person-director-company-with-name-date': 'Director appointed',
  'appoint-person-director-company-with-name': 'Director appointed',
  'appoint-person-secretary-company-with-name-date': 'Secretary appointed',
  'termination-director-company-with-name-termination-date': 'Director’s appointment ended',
  'termination-director-company-with-name': 'Director’s appointment ended',
  'termination-secretary-company-with-name-termination-date': 'Secretary’s appointment ended',
  'change-person-director-company-with-change-date': 'Director’s details changed',
  'change-person-secretary-company-with-change-date': 'Secretary’s details changed',
  'change-account-reference-date-company-current-extended': 'Accounting reference date extended',
  'change-account-reference-date-company-current-shortened': 'Accounting reference date shortened',
  'change-account-reference-date-company-previous-extended': 'Accounting reference date extended',
  'change-account-reference-date-company-previous-shortened': 'Accounting reference date shortened',
  'capital-allotment-shares': 'Shares allotted',
  'statement-of-capital': 'Statement of capital',
  'mortgage-create-with-deed': 'Charge registered',
  'mortgage-create-with-deed-with-charge-number-charge-creation-date': 'Charge registered',
  'mortgage-satisfy-charge-full': 'Charge satisfied in full',
  'mortgage-satisfy-charge-part': 'Charge satisfied in part',
  'gazette-notice-compulsory': 'First Gazette notice for compulsory strike-off',
  'gazette-notice-voluntary': 'First Gazette notice for voluntary strike-off',
  'gazette-filings-brought-up-to-date': 'Compulsory strike-off action discontinued',
  'gazette-dissolved-compulsory': 'Final Gazette notice: dissolved by compulsory strike-off',
  'gazette-dissolved-voluntary': 'Final Gazette notice: dissolved by voluntary strike-off',
  'dissolution-application-strike-off-company': 'Application to strike off the company',
  'dissolution-withdrawal-application-strike-off-company': 'Strike-off application withdrawn',
  'change-of-name-certificate': 'Change of name',
  'resolution-change-of-name': 'Resolution to change the name',
  'legacy': 'Document',
  'psc-notification-of-individual-person-with-significant-control': 'Notification of a person with significant control',
  'psc-change-of-details-person-with-significant-control': 'Person with significant control: details changed',
  'psc-cessation-of-individual-person-with-significant-control': 'Person with significant control ceased',
  'psc-notification-of-relevant-legal-entity-with-significant-control': 'Notification of a legal entity with significant control',
  'psc-cessation-of-relevant-legal-entity-with-significant-control': 'Legal entity with significant control ceased'
}

const longDate = (iso: string | null): string => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '')

/** A filing's description in words: 'Accounts for a micro company, made up to 31 March 2026'. */
export function filingDescription(raw: Json): string {
  const key = text(raw.description)?.toLowerCase() ?? ''
  const values = obj(raw.description_values)
  const madeUp = date(values.made_up_date)
  const officer = text(values.officer_name) ? personName(values.officer_name) : null
  let words: string
  if (key.startsWith('accounts-with-accounts-type-')) {
    const kind = key.slice('accounts-with-accounts-type-'.length).replace(/-/g, ' ')
    words = kind === 'micro entity' ? 'Accounts for a micro-entity' : kind === 'dormant' ? 'Dormant company accounts' : kind.startsWith('small') ? 'Accounts for a small company' : kind.startsWith('full') ? 'Full accounts' : kind.startsWith('group') ? 'Group accounts' : `Accounts (${kind})`
  } else if (key.startsWith('accounts-with-made-up-date')) {
    words = 'Accounts'
  } else if (FILING_WORDS[key]) {
    words = FILING_WORDS[key]
  } else if (key) {
    words = humanise(key.replace(/-with-.*$/, ''))
  } else {
    words = text(values.description) ?? text(raw.type) ?? 'Document'
  }
  const extras: string[] = []
  if (madeUp) extras.push(`made up to ${longDate(madeUp)}`)
  if (officer && key.startsWith('appoint-person-')) words = `${officer} appointed${key.includes('secretary') ? ' as secretary' : ' as director'}`
  else if (officer && key.startsWith('termination-')) words = `${officer}’s appointment ended`
  else if (officer && key.startsWith('change-person-')) words = `${officer}’s details changed`
  else if (officer) extras.push(officer)
  const newName = text(values.new_name)
  if (newName && key.includes('name')) extras.push(`to ${newName}`)
  const newAddress = text(values.new_address)
  if (newAddress && key.includes('office-address')) extras.push(`to ${newAddress}`)
  return extras.length ? `${words}, ${extras.join(', ')}` : words
}

export function parseFiling(raw: Json): CompanyFiling {
  return {
    transactionId: text(raw.transaction_id) ?? `${text(raw.type) ?? 'filing'}:${date(raw.date) ?? ''}:${text(raw.barcode) ?? ''}`,
    date: date(raw.date),
    type: text(raw.type),
    category: text(raw.category),
    description: filingDescription(raw),
    pages: int(raw.pages)
  }
}

export function parseSearchResult(raw: Json): CompanySearchResult | null {
  const number = normaliseNumber(raw.company_number)
  if (!number) return null
  const status = text(raw.company_status)?.toLowerCase() ?? null
  const type = text(raw.company_type)?.toLowerCase() ?? null
  return {
    companyNumber: number,
    title: text(raw.title) ?? 'Unnamed company',
    status,
    statusLabel: companyStatusLabel(status),
    type,
    typeLabel: companyTypeLabel(type),
    incorporatedOn: date(raw.date_of_creation),
    address: text(raw.address_snippet) ?? addressLine(raw.address),
    client: null
  }
}

/** Reads a company number for a request, refusing one Companies House couldn't take. */
export function requireCompanyNumber(value: unknown): string {
  const n = normaliseNumber(value)
  if (!n) throw new CompaniesHouseError('Enter a company number: 8 characters, such as 01234567 or SC123456.', null)
  return n
}

/**
 * The REST client. One per API key; `withKey()` makes another for testing a
 * key that hasn't been saved. Nothing is cached here: callers decide.
 */
export class CompaniesHouseClient {
  private readonly http: HttpGet
  private readonly base: string
  private readonly limiter: RateLimiter
  private readonly timeoutMs: number

  constructor(
    private readonly apiKey: string,
    options: ClientOptions = {}
  ) {
    this.http = options.http ?? netHttpGet
    this.base = (options.base ?? CH_API_BASE).replace(/\/+$/, '')
    this.limiter = options.limiter ?? new RateLimiter()
    this.timeoutMs = options.timeoutMs ?? 15_000
  }

  get remainingRequests(): number {
    return this.limiter.remaining
  }

  private async get(path: string, query: Record<string, string | number> = {}): Promise<unknown> {
    if (!this.limiter.take()) throw new CompaniesHouseError('Too many requests to Companies House just now. Try again in a few minutes.', 429)
    const q = new URLSearchParams(Object.entries(query).map(([k, v]): [string, string] => [k, String(v)])).toString()
    const url = `${this.base}${path}${q ? `?${q}` : ''}`
    const headers = { Authorization: `Basic ${Buffer.from(`${this.apiKey}:`).toString('base64')}`, Accept: 'application/json' }
    let res: { status: number; body: string }
    try {
      res = await this.http(url, headers, this.timeoutMs)
    } catch (err) {
      const why = err instanceof HttpUnreachable ? err.message : err instanceof Error ? err.message : String(err)
      throw new CompaniesHouseError(why === 'timeout' ? 'Companies House didn’t answer in time. Check the internet connection and try again.' : `Companies House couldn’t be reached (${why}). Check the internet connection and try again.`, null)
    }
    if (res.status === 401) throw new CompaniesHouseError('Companies House refused the API key. Check it in Settings → Companies House.', 401)
    if (res.status === 403) throw new CompaniesHouseError('Companies House refused this request with the API key. Check the key is a live REST API key at developer.company-information.service.gov.uk.', 403)
    if (res.status === 404) throw new CompaniesHouseError('Not found at Companies House.', 404)
    if (res.status === 429) throw new CompaniesHouseError('Companies House asked the app to slow down. Try again in five minutes.', 429)
    if (res.status >= 500) throw new CompaniesHouseError(`Companies House is having trouble (it answered ${res.status}). Try again later.`, res.status)
    if (res.status !== 200) throw new CompaniesHouseError(`Companies House answered ${res.status}.`, res.status)
    try {
      return JSON.parse(res.body) as unknown
    } catch {
      throw new CompaniesHouseError('Companies House sent an answer the app couldn’t read.', res.status)
    }
  }

  /** Companies matching a name or number, as Companies House ranks them. */
  async search(query: string, limit = 20): Promise<CompanySearchResult[]> {
    const q = query.trim()
    if (!q) return []
    const data = obj(await this.get('/search/companies', { q, items_per_page: Math.max(1, Math.min(100, limit)) }))
    return list(data.items)
      .map(parseSearchResult)
      .filter((r): r is CompanySearchResult => r !== null)
  }

  /** One company's profile. */
  async profile(number: string): Promise<CompanyProfile> {
    const n = requireCompanyNumber(number)
    const raw = await this.get(`/company/${encodeURIComponent(n)}`)
    if (!text(obj(raw).company_status) && !text(obj(raw).company_name)) throw new CompaniesHouseError('Companies House sent a profile with no status or name.', null)
    return parseProfile(raw, n)
  }

  /** The profile as Companies House sent it (for keeping), with the parsed one. */
  async rawProfile(number: string): Promise<{ raw: Record<string, unknown>; profile: CompanyProfile }> {
    const n = requireCompanyNumber(number)
    const raw = obj(await this.get(`/company/${encodeURIComponent(n)}`))
    if (!text(raw.company_status) && !text(raw.company_name)) throw new CompaniesHouseError('Companies House sent a profile with no status or name.', null)
    return { raw, profile: parseProfile(raw, n) }
  }

  async officers(number: string, limit = 100): Promise<CompanySection<CompanyOfficer>> {
    const n = requireCompanyNumber(number)
    const data = obj(await this.get(`/company/${encodeURIComponent(n)}/officers`, { items_per_page: limit }))
    const items = list(data.items).map(parseOfficer)
    // Current appointments first, then the most recent resignations.
    items.sort((a, b) => Number(b.active) - Number(a.active) || (b.resignedOn ?? b.appointedOn ?? '').localeCompare(a.resignedOn ?? a.appointedOn ?? '') || a.name.localeCompare(b.name, 'en-GB'))
    return { items, total: int(data.total_results) ?? items.length, error: null }
  }

  async pscs(number: string, limit = 100): Promise<CompanySection<CompanyPsc>> {
    const n = requireCompanyNumber(number)
    const data = obj(await this.get(`/company/${encodeURIComponent(n)}/persons-with-significant-control`, { items_per_page: limit }))
    const items = list(data.items).map(parsePsc)
    items.sort((a, b) => Number(b.active) - Number(a.active) || (b.notifiedOn ?? '').localeCompare(a.notifiedOn ?? '') || a.name.localeCompare(b.name, 'en-GB'))
    return { items, total: int(data.total_results) ?? items.length, error: null }
  }

  async filings(number: string, limit = 50): Promise<CompanySection<CompanyFiling>> {
    const n = requireCompanyNumber(number)
    const data = obj(await this.get(`/company/${encodeURIComponent(n)}/filing-history`, { items_per_page: limit }))
    const items = list(data.items).map(parseFiling)
    items.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
    return { items, total: int(data.total_count) ?? items.length, error: null }
  }

  /** Whether the key works: one cheap search. */
  async test(): Promise<{ ok: boolean; message: string }> {
    try {
      await this.search('test', 1)
      return { ok: true, message: 'The key works: Companies House answered.' }
    } catch (err) {
      return { ok: false, message: err instanceof CompaniesHouseError ? err.message : 'The key couldn’t be tested.' }
    }
  }
}

/** A section that couldn't be read, with the reason, so the rest of a company can still show. */
export const emptySection = <T>(error: string): CompanySection<T> => ({ items: [], total: 0, error })
