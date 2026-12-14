/**
 * The Companies House vocabularies and the small rules that go with them, for
 * both processes: the streams Companies House offers and their labels, the
 * kinds of change the watch notices, how a company number is written, which
 * statuses are red flags, the words for company types, officer roles, kinds
 * of person with significant control and natures of control, and the fields
 * an update from the register can change. Pure, with no channels: the request
 * and response shapes and the channels stay in the contract
 * (src/shared/contracts/integrations.ts), which re-exports everything here.
 */
// ── Companies House: vocabulary ─────────────────────────────────────────────

/** The streams Companies House offers (its Streaming API). */
export const CH_STREAM_ENDPOINTS = [
  '/companies',
  '/filings',
  '/officers',
  '/persons-with-significant-control',
  '/charges',
  '/insolvency-cases',
  '/disqualified-officers',
  '/company-exemptions',
  '/persons-with-significant-control-statements'
] as const
export type ChStreamEndpoint = (typeof CH_STREAM_ENDPOINTS)[number]

export const CH_STREAM_LABELS: Record<ChStreamEndpoint, string> = {
  '/companies': 'Company information',
  '/filings': 'Filing history',
  '/officers': 'Officers',
  '/persons-with-significant-control': 'People with significant control',
  '/charges': 'Charges',
  '/insolvency-cases': 'Insolvency cases',
  '/disqualified-officers': 'Disqualified officers',
  '/company-exemptions': 'Company exemptions',
  '/persons-with-significant-control-statements': 'PSC statements'
}

/** The streams followed unless the practice chooses otherwise: everything an accountant hears about. */
export const DEFAULT_STREAMS: readonly ChStreamEndpoint[] = ['/companies', '/filings', '/officers', '/persons-with-significant-control', '/charges', '/insolvency-cases']

export const isStreamEndpoint = (v: unknown): v is ChStreamEndpoint => typeof v === 'string' && (CH_STREAM_ENDPOINTS as readonly string[]).includes(v)

/** What kind of change was noticed. */
export const CH_CHANGE_CATEGORIES = ['status', 'strike_off', 'accounts_overdue', 'confirmation_overdue', 'accounts', 'confirmation', 'officers', 'psc', 'charges', 'insolvency', 'address', 'name', 'filing', 'other'] as const
export type ChChangeCategory = (typeof CH_CHANGE_CATEGORIES)[number]

export const CH_CHANGE_CATEGORY_LABELS: Record<ChChangeCategory, string> = {
  status: 'Status',
  strike_off: 'Strike-off',
  accounts_overdue: 'Accounts overdue',
  confirmation_overdue: 'Confirmation statement overdue',
  accounts: 'Accounts',
  confirmation: 'Confirmation statement',
  officers: 'Officers',
  psc: 'People with significant control',
  charges: 'Charges',
  insolvency: 'Insolvency',
  address: 'Registered office',
  name: 'Name',
  filing: 'Filing',
  other: 'Other'
}

export const isChChangeCategory = (v: unknown): v is ChChangeCategory => typeof v === 'string' && (CH_CHANGE_CATEGORIES as readonly string[]).includes(v)

/** A company number as Companies House writes it: 8 characters, upper case ("1234567" → "01234567", "sc 12345" → "SC012345"); null when it can't be one. */
export function companyNumber(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const raw = String(value).toUpperCase().replace(/[\s.-]/g, '')
  if (!raw) return null
  if (/^\d{1,8}$/.test(raw)) return raw.padStart(8, '0')
  const prefixed = /^([A-Z]{2})(\d{1,6})$/.exec(raw)
  if (prefixed) return prefixed[1] + prefixed[2].padStart(6, '0')
  return /^[A-Z0-9]{8}$/.test(raw) ? raw : null
}

/** Statuses that need no attention; every other status is a red flag. */
const ORDINARY_STATUS = new Set(['active', 'registered', 'open'])
export const isRedStatus = (status: string | null | undefined): boolean => !!status && !ORDINARY_STATUS.has(status.toLowerCase())

export const STRIKE_OFF_DETAIL = 'active-proposal-to-strike-off'

const COMPANY_TYPE_LABELS: Record<string, string> = {
  ltd: 'Private limited company',
  plc: 'Public limited company',
  llp: 'Limited liability partnership',
  'private-limited-guarant-nsc': 'Private company limited by guarantee, no share capital',
  'private-limited-guarant-nsc-limited-exemption': 'Private company limited by guarantee, exempt from using "Limited"',
  'private-limited-shares-section-30-exemption': 'Private limited company, exempt from using "Limited"',
  'private-unlimited': 'Private unlimited company',
  'private-unlimited-nsc': 'Private unlimited company, no share capital',
  'limited-partnership': 'Limited partnership',
  'charitable-incorporated-organisation': 'Charitable incorporated organisation',
  'scottish-charitable-incorporated-organisation': 'Scottish charitable incorporated organisation',
  'industrial-and-provident-society': 'Industrial and provident society',
  'registered-society-non-jurisdictional': 'Registered society',
  'community-interest-company': 'Community interest company',
  'oversea-company': 'Overseas company',
  'uk-establishment': 'UK establishment of an overseas company',
  'royal-charter': 'Royal charter company',
  'old-public-company': 'Old public company',
  'european-public-limited-liability-company-se': 'European public limited-liability company',
  'registered-overseas-entity': 'Registered overseas entity',
  'unregistered-company': 'Unregistered company'
}

/** 'accounts-with-accounts-type-micro-entity' → 'Accounts with accounts type micro entity'. */
export function humanise(key: string | null | undefined): string {
  const s = (key ?? '').trim()
  if (!s) return ''
  const words = s.replace(/[-_]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** 'ltd' → 'Private limited company'; anything unknown in plain words. */
export const companyTypeLabel = (type: string | null | undefined): string | null => (type ? (COMPANY_TYPE_LABELS[type.toLowerCase()] ?? humanise(type)) : null)

const OFFICER_ROLE_LABELS: Record<string, string> = {
  director: 'Director',
  secretary: 'Secretary',
  'llp-member': 'LLP member',
  'llp-designated-member': 'Designated LLP member',
  'corporate-director': 'Corporate director',
  'corporate-secretary': 'Corporate secretary',
  'corporate-llp-member': 'Corporate LLP member',
  'corporate-llp-designated-member': 'Corporate designated LLP member',
  'nominee-director': 'Nominee director',
  'nominee-secretary': 'Nominee secretary',
  'corporate-nominee-director': 'Corporate nominee director',
  'corporate-nominee-secretary': 'Corporate nominee secretary',
  'judicial-factor': 'Judicial factor',
  'manager-of-an-eeig': 'Manager of an EEIG',
  'member-of-a-management-organ': 'Member of a management organ',
  'member-of-a-supervisory-organ': 'Member of a supervisory organ',
  'member-of-an-administrative-organ': 'Member of an administrative organ',
  'person-authorised-to-represent': 'Person authorised to represent',
  'person-authorised-to-represent-and-accept': 'Person authorised to represent and accept',
  receiver: 'Receiver',
  'receiver-and-manager': 'Receiver and manager',
  'cic-manager': 'CIC manager',
  'general-partner-in-a-limited-partnership': 'General partner',
  'limited-partner-in-a-limited-partnership': 'Limited partner'
}

export const officerRoleLabel = (role: string | null | undefined): string => (role ? (OFFICER_ROLE_LABELS[role.toLowerCase()] ?? humanise(role)) : 'Officer')

const PSC_KIND_LABELS: Record<string, string> = {
  'individual-person-with-significant-control': 'Individual',
  'corporate-entity-person-with-significant-control': 'Corporate entity',
  'legal-person-person-with-significant-control': 'Legal person',
  'super-secure-person-with-significant-control': 'Protected details',
  'individual-beneficial-owner': 'Individual beneficial owner',
  'corporate-entity-beneficial-owner': 'Corporate beneficial owner',
  'legal-person-beneficial-owner': 'Legal person beneficial owner'
}

export const pscKindLabel = (kind: string | null | undefined): string => (kind ? (PSC_KIND_LABELS[kind.toLowerCase()] ?? humanise(kind)) : 'Person with significant control')

/**
 * 'ownership-of-shares-75-to-100-percent' → 'Owns 75% to 100% of the shares';
 * 'right-to-appoint-and-remove-directors-as-trust' → 'Can appoint or remove directors (as a trust)'.
 */
export function natureOfControlLabel(key: string): string {
  const k = key.toLowerCase()
  const via = k.endsWith('-as-trust') ? ' (as a trust)' : k.endsWith('-as-firm') ? ' (as a firm)' : ''
  const base = k.replace(/-as-(trust|firm)$/, '')
  const range = /-(\d+)-to-(\d+)-percent$/.exec(base)
  const pct = range ? `${range[1]}% to ${range[2]}%` : null
  if (base.startsWith('ownership-of-shares-more-than-25-percent')) return `Owns more than 25% of the shares${via}`
  if (base.startsWith('ownership-of-shares') && pct) return `Owns ${pct} of the shares${via}`
  if (base.startsWith('voting-rights-more-than-25-percent')) return `Holds more than 25% of the voting rights${via}`
  if (base.startsWith('voting-rights') && pct) return `Holds ${pct} of the voting rights${via}`
  if (base.startsWith('right-to-appoint-and-remove-directors')) return `Can appoint or remove directors${via}`
  if (base.startsWith('right-to-appoint-and-remove-members')) return `Can appoint or remove members${via}`
  if (base.startsWith('right-to-appoint-and-remove-person')) return `Can appoint or remove the person in charge${via}`
  if (base.startsWith('significant-influence-or-control')) return `Significant influence or control${via}`
  if (base.startsWith('part-right-to-share-surplus-assets')) return `Part right to share in surplus assets${via}`
  if (base.startsWith('right-to-share-surplus-assets')) return `Right to share in surplus assets${pct ? ` (${pct})` : ''}${via}`
  return humanise(base) + via
}

// ── Companies House: updating a client from the register ────────────────────

export const CH_UPDATE_FIELDS = ['name', 'companyNumber', 'companyStatus', 'incorporationDate', 'yearEnd', 'address'] as const
export type ChUpdateFieldId = (typeof CH_UPDATE_FIELDS)[number]

export const CH_UPDATE_FIELD_LABELS: Record<ChUpdateFieldId, string> = {
  name: 'Name',
  companyNumber: 'Company number',
  companyStatus: 'Company status',
  incorporationDate: 'Incorporated',
  yearEnd: 'Year end',
  address: 'Address'
}

export const isUpdateField = (v: unknown): v is ChUpdateFieldId => typeof v === 'string' && (CH_UPDATE_FIELDS as readonly string[]).includes(v)
