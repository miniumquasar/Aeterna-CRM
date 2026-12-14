/**
 * The clients domain's vocabularies and the small rules that go with them,
 * for both processes: client types, contacts, services and fees, VAT, the
 * register choices, tax years and year ends, the checks on a client's own
 * fields, and the headings a pasted list is read by. Pure, with no channels:
 * the request and response shapes and the channels stay in the contract
 * (src/shared/contracts/clients.ts), which re-exports everything here.
 */
import type { CivilDate } from './dates'

// ── Client types ────────────────────────────────────────────────────────────

export const CLIENT_TYPES = ['company', 'llp', 'partnership', 'sole_trader', 'individual', 'trust', 'charity'] as const
export type ClientType = (typeof CLIENT_TYPES)[number]

export const CLIENT_TYPE_LABELS: Record<ClientType, string> = {
  company: 'Limited company',
  llp: 'LLP',
  partnership: 'Partnership',
  sole_trader: 'Sole trader',
  individual: 'Individual',
  trust: 'Trust',
  charity: 'Charity'
}

export function isClientType(value: unknown): value is ClientType {
  return typeof value === 'string' && (CLIENT_TYPES as readonly string[]).includes(value)
}

/** Registered at Companies House: a company number, incorporation date, authentication code. */
export const hasCompanyRecord = (type: ClientType): boolean => type === 'company' || type === 'llp' || type === 'charity'

/** A person: a date of birth and a National Insurance number. */
export const isPerson = (type: ClientType): boolean => type === 'individual' || type === 'sole_trader'

/** The type a client's name gives away ('Alder Ltd' is a company, 'Birch LLP' an LLP), or null when it doesn't say. */
export function typeFromName(name: string | null | undefined): ClientType | null {
  const t = ` ${(name ?? '').toLowerCase().replace(/[^a-z0-9&]+/g, ' ')} `
  if (/ (llp|limited liability partnership) /.test(t)) return 'llp'
  if (/ (ltd|limited|plc|cic) /.test(t)) return 'company'
  if (/ (cio|charity|charitable) /.test(t)) return 'charity'
  if (/ (trust|trustees|settlement|estate of|executors of) /.test(t)) return 'trust'
  if (/ (partnership|partners|& co|and co) /.test(t)) return 'partnership'
  return null
}

/** Reads a type as people write it in a spreadsheet: 'Ltd', 'Limited company', 'Sole trader', 'LLP'… */
export function parseClientType(text: string | null | undefined): ClientType | null {
  const t = (text ?? '').trim().toLowerCase().replace(/[^a-z]+/g, ' ').trim()
  if (!t) return null
  if (/\bllp\b|limited liability partnership/.test(t)) return 'llp'
  if (/^(ltd|limited|company|plc|co|limited company|ltd company|private limited company)$/.test(t) || t.includes('limited company')) return 'company'
  if (/partnership|^partners?$/.test(t)) return 'partnership'
  if (/sole|self employed|freelance/.test(t)) return 'sole_trader'
  if (/individual|person|private|personal|landlord/.test(t)) return 'individual'
  if (/trust|estate|executor/.test(t)) return 'trust'
  if (/charity|\bcio\b|charitable/.test(t)) return 'charity'
  return null
}

// ── Contacts ────────────────────────────────────────────────────────────────

export const CONTACT_ROLES = ['contact', 'director', 'psc', 'secretary', 'shareholder', 'partner', 'member', 'trustee', 'beneficiary', 'payroll', 'bookkeeper', 'other'] as const
export type ContactRole = (typeof CONTACT_ROLES)[number]

export const CONTACT_ROLE_LABELS: Record<ContactRole, string> = {
  contact: 'Contact',
  director: 'Director',
  psc: 'Person with significant control',
  secretary: 'Company secretary',
  shareholder: 'Shareholder',
  partner: 'Partner',
  member: 'LLP member',
  trustee: 'Trustee',
  beneficiary: 'Beneficiary',
  payroll: 'Payroll contact',
  bookkeeper: 'Bookkeeper',
  other: 'Other'
}

/** Identity verification at Companies House, for directors and people with significant control. */
export const IDV_STATUSES = ['unknown', 'code_held', 'verified', 'not_required'] as const
export type IdvStatus = (typeof IDV_STATUSES)[number]

export const IDV_STATUS_LABELS: Record<IdvStatus, string> = {
  unknown: 'Not known',
  code_held: 'Personal code held',
  verified: 'Identity verified',
  not_required: 'Not needed'
}

/** The person to speak to first: the contact marked primary, or else the first listed; null when there are none. */
export function primaryContact<C extends { isPrimary: boolean }>(contacts: readonly C[]): C | null {
  return contacts.find((c) => c.isPrimary) ?? contacts[0] ?? null
}

/** The roles whose holder verifies their identity at Companies House. */
const IDV_ROLES: ReadonlySet<ContactRole> = new Set<ContactRole>(['director', 'psc', 'secretary', 'member', 'partner'])

/**
 * Whether a contact's Companies House personal code and identity
 * verification apply: their role verifies its identity there, or a code is
 * already on record.
 */
export function identityVerificationApplies(role: ContactRole, personalCode: string | null | undefined): boolean {
  return IDV_ROLES.has(role) || Boolean(personalCode)
}

// ── Services and fees ───────────────────────────────────────────────────────

export const SERVICE_FREQUENCIES = ['one_off', 'weekly', 'monthly', 'quarterly', 'annual'] as const
export type ServiceFrequency = (typeof SERVICE_FREQUENCIES)[number]

export const SERVICE_FREQUENCY_LABELS: Record<ServiceFrequency, string> = {
  one_off: 'One-off',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Yearly'
}

/** How the fee reads beside its amount: '£120.00 a month'. */
export const SERVICE_FEE_PER: Record<ServiceFrequency, string> = {
  one_off: 'once',
  weekly: 'a week',
  monthly: 'a month',
  quarterly: 'a quarter',
  annual: 'a year'
}

export interface ServiceKind {
  key: string
  label: string
  /** The frequency a new service of this kind starts with. */
  frequency: ServiceFrequency
}

/** The services a practice provides. Deadlines come from these keys (compliance), so they never change. */
export const SERVICE_KINDS: readonly ServiceKind[] = [
  { key: 'accounts', label: 'Annual accounts', frequency: 'annual' },
  { key: 'ct600', label: 'Corporation Tax return', frequency: 'annual' },
  { key: 'confirmation_statement', label: 'Confirmation statement', frequency: 'annual' },
  { key: 'vat', label: 'VAT returns', frequency: 'quarterly' },
  { key: 'payroll', label: 'Payroll', frequency: 'monthly' },
  { key: 'pension', label: 'Auto-enrolment', frequency: 'monthly' },
  { key: 'p11d', label: 'P11D', frequency: 'annual' },
  { key: 'cis', label: 'CIS returns', frequency: 'monthly' },
  { key: 'self_assessment', label: 'Self Assessment', frequency: 'annual' },
  { key: 'partnership_return', label: 'Partnership return', frequency: 'annual' },
  { key: 'trust_return', label: 'Trust return', frequency: 'annual' },
  { key: 'mtd_income_tax', label: 'Making Tax Digital for Income Tax', frequency: 'quarterly' },
  { key: 'bookkeeping', label: 'Bookkeeping', frequency: 'monthly' },
  { key: 'management_accounts', label: 'Management accounts', frequency: 'quarterly' },
  { key: 'company_secretarial', label: 'Company secretarial', frequency: 'annual' },
  { key: 'registered_office', label: 'Registered office', frequency: 'annual' },
  { key: 'tax_advice', label: 'Tax advice', frequency: 'one_off' },
  { key: 'other', label: 'Other work', frequency: 'annual' }
]

const SERVICE_BY_KEY = new Map(SERVICE_KINDS.map((s) => [s.key, s]))

export const isServiceKey = (key: unknown): key is string => typeof key === 'string' && SERVICE_BY_KEY.has(key)

/** 'ct600' → 'Corporation Tax return'; a key from an older import reads in words. */
export function serviceLabel(key: string): string {
  const known = SERVICE_BY_KEY.get(key)
  if (known) return known.label
  const words = key.replace(/[_-]+/g, ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Service'
}

/** What a fee comes to in a year, in pence (a one-off fee counts once). */
export function annualPence(feePence: number | null | undefined, frequency: ServiceFrequency): number | null {
  if (feePence === null || feePence === undefined) return null
  const times: Record<ServiceFrequency, number> = { one_off: 1, weekly: 52, monthly: 12, quarterly: 4, annual: 1 }
  return feePence * times[frequency]
}

/** A client's services as its file lists them, running first and then ended, with what the running ones come to. */
export interface ServiceFees<S> {
  running: S[]
  ended: S[]
  /** The running services' fees over a year, in pence; a service without a fee adds nothing. */
  yearlyPence: number
  /** How many running services have no fee yet. */
  unpriced: number
}

/** Sorts a client's services into running and ended, and adds up the running ones' fees over a year. */
export function serviceFees<S extends { active: boolean; feePence: number | null; annualPence: number | null }>(services: readonly S[]): ServiceFees<S> {
  const running = services.filter((s) => s.active)
  return {
    running,
    ended: services.filter((s) => !s.active),
    yearlyPence: running.reduce((sum, s) => sum + (s.annualPence ?? 0), 0),
    unpriced: running.filter((s) => s.feePence === null).length
  }
}

// ── VAT ─────────────────────────────────────────────────────────────────────

export const VAT_STAGGERS = ['1', '2', '3', 'monthly', 'annual'] as const
export type VatStagger = (typeof VAT_STAGGERS)[number]

export const VAT_STAGGER_LABELS: Record<VatStagger, string> = {
  '1': 'Quarters ending Mar, Jun, Sep, Dec',
  '2': 'Quarters ending Apr, Jul, Oct, Jan',
  '3': 'Quarters ending May, Aug, Nov, Feb',
  monthly: 'Monthly returns',
  annual: 'Annual return'
}

export const VAT_SCHEMES = ['standard', 'flat_rate', 'cash_accounting', 'annual_accounting'] as const
export type VatScheme = (typeof VAT_SCHEMES)[number]

export const VAT_SCHEME_LABELS: Record<VatScheme, string> = {
  standard: 'Standard',
  flat_rate: 'Flat Rate Scheme',
  cash_accounting: 'Cash Accounting',
  annual_accounting: 'Annual Accounting'
}

// ── Registers: links, other names, payroll, pensions, Self Assessment, members ──

export const LINK_KINDS = [
  'director_of',
  'shareholder_of',
  'psc_of',
  'partner_in',
  'member_of',
  'trustee_of',
  'beneficiary_of',
  'parent_company_of',
  'spouse_or_partner',
  'group_member',
  'connected_to'
] as const
export type LinkKind = (typeof LINK_KINDS)[number]

export const LINK_KIND_LABELS: Record<LinkKind, string> = {
  director_of: 'Director of',
  shareholder_of: 'Shareholder of',
  psc_of: 'Person with significant control of',
  partner_in: 'Partner in',
  member_of: 'Member of',
  trustee_of: 'Trustee of',
  beneficiary_of: 'Beneficiary of',
  parent_company_of: 'Parent company of',
  spouse_or_partner: 'Spouse or civil partner',
  group_member: 'In the same group',
  connected_to: 'Connected to'
}

/** Links that read the same either way round. */
export const SYMMETRIC_LINKS: ReadonlySet<LinkKind> = new Set<LinkKind>(['spouse_or_partner', 'group_member', 'connected_to'])

/** The noun after 'is …' for each one-way link. */
const LINK_NOUNS: Partial<Record<LinkKind, string>> = {
  director_of: 'a director of',
  shareholder_of: 'a shareholder of',
  psc_of: 'a person with significant control of',
  partner_in: 'a partner in',
  member_of: 'a member of',
  trustee_of: 'a trustee of',
  beneficiary_of: 'a beneficiary of',
  parent_company_of: 'the parent company of'
}

/**
 * A link as a sentence from this client's side: 'Director of Alpha Ltd',
 * 'Jo Bloggs is a director of this client', 'Spouse or civil partner of Sam Smith'.
 */
export function linkSentence(kind: LinkKind, direction: 'outgoing' | 'incoming', other: string): string {
  switch (kind) {
    case 'spouse_or_partner':
      return `Spouse or civil partner of ${other}`
    case 'group_member':
      return `In the same group as ${other}`
    case 'connected_to':
      return `Connected to ${other}`
    default:
      return direction === 'outgoing' ? `${LINK_KIND_LABELS[kind]} ${other}` : `${other} is ${LINK_NOUNS[kind] ?? LINK_KIND_LABELS[kind].toLowerCase()} this client`
  }
}

/** One way round of a link, for choosing which: 'Jo Bloggs is a director of Alpha Ltd'. */
export function linkStatement(kind: LinkKind, subject: string, object: string): string {
  if (kind === 'spouse_or_partner') return `${subject} and ${object} are spouses or civil partners`
  if (kind === 'group_member') return `${subject} and ${object} are in the same group`
  if (kind === 'connected_to') return `${subject} and ${object} are connected`
  return `${subject} is ${LINK_NOUNS[kind] ?? LINK_KIND_LABELS[kind].toLowerCase()} ${object}`
}

export const OTHER_NAME_KINDS = ['trading_as', 'former_name', 'also_known_as'] as const
export type OtherNameKind = (typeof OTHER_NAME_KINDS)[number]

export const OTHER_NAME_KIND_LABELS: Record<OtherNameKind, string> = {
  trading_as: 'Trading as',
  former_name: 'Former name',
  also_known_as: 'Also known as'
}

export const PAYROLL_FREQUENCIES = ['weekly', 'fortnightly', 'four_weekly', 'monthly', 'quarterly', 'annually'] as const
export type PayrollFrequency = (typeof PAYROLL_FREQUENCIES)[number]

export const PAYROLL_FREQUENCY_LABELS: Record<PayrollFrequency, string> = {
  weekly: 'Weekly',
  fortnightly: 'Fortnightly',
  four_weekly: 'Four-weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annually: 'Once a year'
}

export const PAYROLL_STATUSES = ['running', 'not_started', 'dormant', 'closed', 'unknown'] as const
export type PayrollStatus = (typeof PAYROLL_STATUSES)[number]

export const PAYROLL_STATUS_LABELS: Record<PayrollStatus, string> = {
  running: 'Running',
  not_started: 'Not started yet',
  dormant: 'Dormant',
  closed: 'Closed',
  unknown: 'Not known'
}

export const RTI_STATUSES = ['submitting', 'nil_eps', 'not_started', 'dormant', 'ceased'] as const
export type RtiStatus = (typeof RTI_STATUSES)[number]

export const RTI_STATUS_LABELS: Record<RtiStatus, string> = {
  submitting: 'Submitting each pay day',
  nil_eps: 'Nil payment returns (EPS)',
  not_started: 'Not started',
  dormant: 'Dormant',
  ceased: 'Ceased'
}

export const DECLARATION_STATUSES = ['not_yet_due', 'due', 'made'] as const
export type DeclarationStatus = (typeof DECLARATION_STATUSES)[number]

export const DECLARATION_STATUS_LABELS: Record<DeclarationStatus, string> = {
  not_yet_due: 'Not yet due',
  due: 'Due',
  made: 'Made'
}

export const PENSION_PROVIDERS = ['NEST', 'The People’s Pension', 'Smart Pension', 'NOW: Pensions', 'Aviva', 'Royal London', 'Scottish Widows', 'Legal & General'] as const

export const SA_STATUSES = ['registered', 'to_register', 'dormant', 'ceased'] as const
export type SaStatus = (typeof SA_STATUSES)[number]

export const SA_STATUS_LABELS: Record<SaStatus, string> = {
  registered: 'Registered',
  to_register: 'To register',
  dormant: 'Dormant',
  ceased: 'Ceased'
}

export const FILING_ROUTES = ['own_agent', 'other_agent', 'client_account', 'software', 'unknown'] as const
export type FilingRoute = (typeof FILING_ROUTES)[number]

export const FILING_ROUTE_LABELS: Record<FilingRoute, string> = {
  own_agent: 'Through our agent account',
  other_agent: 'Through another agent',
  client_account: 'The client files it themselves',
  software: 'Through filing software',
  unknown: 'Not known'
}

export const INCOME_SOURCE_KINDS = [
  'self_employment',
  'property',
  'partnership',
  'employment',
  'company_director',
  'cis_subcontractor',
  'pension',
  'savings_investments',
  'foreign',
  'capital_gains',
  'other'
] as const
export type IncomeSourceKind = (typeof INCOME_SOURCE_KINDS)[number]

export const INCOME_SOURCE_LABELS: Record<IncomeSourceKind, string> = {
  self_employment: 'Self-employment',
  property: 'Property',
  partnership: 'Partnership',
  employment: 'Employment',
  company_director: 'Company director',
  cis_subcontractor: 'CIS subcontractor',
  pension: 'Pension',
  savings_investments: 'Savings and investments',
  foreign: 'Foreign income',
  capital_gains: 'Capital gains',
  other: 'Other'
}

export const MEMBER_KINDS = ['partner', 'general_partner', 'limited_partner', 'designated_member', 'member', 'trustee', 'settlor', 'beneficiary', 'protector'] as const
export type MemberKind = (typeof MEMBER_KINDS)[number]

export const MEMBER_KIND_LABELS: Record<MemberKind, string> = {
  partner: 'Partner',
  general_partner: 'General partner',
  limited_partner: 'Limited partner',
  designated_member: 'Designated member',
  member: 'Member',
  trustee: 'Trustee',
  settlor: 'Settlor',
  beneficiary: 'Beneficiary',
  protector: 'Protector'
}

/** The people a client of each type has on its register (none for the rest). */
export function memberKindsFor(type: ClientType): readonly MemberKind[] {
  switch (type) {
    case 'partnership':
      return ['partner', 'general_partner', 'limited_partner']
    case 'llp':
      return ['designated_member', 'member']
    case 'trust':
      return ['trustee', 'settlor', 'beneficiary', 'protector']
    case 'charity':
      return ['trustee']
    default:
      return []
  }
}

/** The heading over a client's people: 'Partners', 'Members', 'Trustees, settlors and beneficiaries'. */
export function membersHeading(type: ClientType): string {
  switch (type) {
    case 'partnership':
      return 'Partners'
    case 'llp':
      return 'Members'
    case 'trust':
      return 'Trustees, settlors and beneficiaries'
    case 'charity':
      return 'Trustees'
    default:
      return 'Partners, members and trustees'
  }
}

// ── Tax years and year ends ─────────────────────────────────────────────────

/** '2025/26', '2025-2026', '25-26' → '2025-26'; null when it can't be one tax year. */
export function normaliseTaxYear(text: string | null | undefined): string | null {
  const t = (text ?? '').trim()
  if (!t) return null
  const m = /^(\d{2}|\d{4})\s*[-/–]\s*(\d{2}|\d{4})$/.exec(t)
  if (!m) return null
  const start = m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1])
  const end = m[2].length === 4 ? Number(m[2]) : Math.floor((start + 1) / 100) * 100 + Number(m[2])
  if (end !== start + 1 || start < 1990 || start > 2100) return null
  return `${start}-${String(end % 100).padStart(2, '0')}`
}

/** The tax year running on a UK date: from 6 April. '2026-10-20' → '2026-27'. */
export function taxYearOn(date: CivilDate): string {
  const [y, m, d] = date.split('-').map(Number)
  const start = m > 4 || (m === 4 && d >= 6) ? y : y - 1
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`
}

export interface YearEnd {
  /** 1 to 12. */
  month: number
  /** 1 to 31. */
  day: number
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const

/** { month: 3, day: 31 } → '31 Mar' ('31 March' with `long`). */
export function formatYearEnd(yearEnd: YearEnd | null | undefined, long = false): string {
  if (!yearEnd) return '—'
  return `${yearEnd.day} ${(long ? MONTHS_LONG : MONTHS)[yearEnd.month - 1]}`
}

/** The longest a year end's day can be in each month (29 February is allowed: leap years). */
export function maxYearEndDay(month: number): number {
  return month === 2 ? 29 : [4, 6, 9, 11].includes(month) ? 30 : 31
}

/** The next year end on or after `today` ('YYYY-MM-DD'), keeping 29 February to the 28th in other years. */
export function nextYearEnd(yearEnd: YearEnd, today: CivilDate): CivilDate {
  const [y] = today.split('-').map(Number)
  const at = (year: number): CivilDate => {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
    const day = yearEnd.month === 2 && yearEnd.day === 29 && !leap ? 28 : yearEnd.day
    return `${year}-${String(yearEnd.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  return at(y) >= today ? at(y) : at(y + 1)
}

// ── Small rules for the client's own fields ─────────────────────────────────

/** Longest allowed lengths, after trimming. */
export const CLIENT_LIMITS = {
  name: 200,
  code: 20,
  text: 200,
  email: 200,
  phone: 40,
  postcode: 12,
  notes: 5000
} as const

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** A sentence when an email address can't be right, or null. */
export function emailProblem(value: string | null | undefined): string | null {
  const v = (value ?? '').trim()
  return v && !EMAIL.test(v) ? 'Enter an email address like name@example.co.uk.' : null
}

/** A sentence when a phone number can't be right, or null. */
export function phoneProblem(value: string | null | undefined): string | null {
  const v = (value ?? '').trim()
  return v && !/^[+\d(][\d\s()-]*$/.test(v) ? 'Use digits, spaces and + ( ) - in a phone number.' : null
}

const UK_POSTCODE = /^([A-Z]{1,2}\d[A-Z\d]?|GIR) ?(\d[A-Z]{2})$/

/** A UK postcode tidied ('ls14ap' → 'LS1 4AP'), and whether it looks right. */
export function tidyPostcode(value: string | null | undefined): { value: string | null; looksRight: boolean } {
  const v = (value ?? '').trim().toUpperCase().replace(/\s+/g, '')
  if (!v) return { value: null, looksRight: true }
  const m = UK_POSTCODE.exec(v)
  return m ? { value: `${m[1]} ${m[2]}`, looksRight: true } : { value: (value ?? '').trim().toUpperCase().replace(/\s+/g, ' '), looksRight: false }
}

/** A sentence when a client code can't be used, or null. Codes are letters and digits, with - / . inside; stored in capitals. */
export function codeProblem(value: string | null | undefined): string | null {
  const v = (value ?? '').trim()
  if (!v) return 'A client’s code can be changed, but not removed: their records are kept under it.'
  if (v.length > CLIENT_LIMITS.code) return `A client code can be at most ${CLIENT_LIMITS.code} characters.`
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9/._-]*[A-Za-z0-9])?$/.test(v)) return 'Use letters and digits in a client code (a - / or . can go between them).'
  return null
}

// ── Pasting a list from a spreadsheet ───────────────────────────────────────

export const IMPORT_FIELDS = ['name', 'tradingName', 'type', 'status', 'code', 'email', 'phone', 'companyNumber', 'utr', 'vatNumber', 'vatStagger', 'postcode', 'notes'] as const
export type ImportField = (typeof IMPORT_FIELDS)[number]

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  name: 'Client name',
  tradingName: 'Trading name',
  type: 'Type of client',
  status: 'Status',
  code: 'Client code',
  email: 'Email',
  phone: 'Phone',
  companyNumber: 'Company number',
  utr: 'UTR',
  vatNumber: 'VAT number',
  vatStagger: 'VAT periods',
  postcode: 'Postcode',
  notes: 'Notes'
}

/** Headings a pasted column is recognised by. */
export const IMPORT_HEADINGS: Record<ImportField, readonly string[]> = {
  name: ['client name', 'name', 'client', 'company name', 'company', 'full name'],
  tradingName: ['trading name', 'trading as', 'business name', 't a'],
  type: ['type', 'client type', 'type of client', 'entity', 'entity type', 'category'],
  status: ['status', 'client status'],
  code: ['code', 'client code', 'ref', 'client ref', 'reference', 'client id', 'id'],
  email: ['email', 'e mail', 'email address'],
  phone: ['phone', 'telephone', 'tel', 'phone number', 'mobile'],
  companyNumber: ['company number', 'company no', 'crn', 'reg no', 'registration number', 'company reg'],
  utr: ['utr', 'sa utr', 'tax reference', 'unique taxpayer reference'],
  vatNumber: ['vat', 'vat number', 'vat no', 'vat reg', 'vat registration'],
  vatStagger: ['vat periods', 'vat period', 'vat period ends', 'vat stagger', 'stagger', 'vat quarters', 'vat quarter ends', 'vat return periods'],
  postcode: ['postcode', 'post code', 'zip'],
  notes: ['notes', 'note', 'comments', 'remarks']
}

/** Which field a pasted heading means, or null ('Company No.' → 'companyNumber'). */
export function importFieldFor(heading: string): ImportField | null {
  const h = heading.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  if (!h) return null
  for (const field of IMPORT_FIELDS) if (IMPORT_HEADINGS[field].includes(h)) return field
  return null
}
