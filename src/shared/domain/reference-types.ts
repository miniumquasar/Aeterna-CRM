/**
 * The references domain's vocabulary, shared by both processes: the extra
 * reference types it adds to the clients domain's catalogue (and how each
 * is checked), renewal countdowns for the firm's own identifiers, agent
 * authorisations (services, methods, statuses, the posted code), the
 * client's permission record for government sign-ins, and the vault's
 * words (what a stored login holds, its flags, the passphrase rule).
 *
 * The catalogue itself (REFERENCE_KINDS, checkReference) lives in
 * src/shared/domain/references.ts and is the clients domain's; this file
 * only adds to it through `ALL_REFERENCE_TYPES` and `checkReferenceType`.
 * Pure TypeScript: no Node or browser APIs.
 */
import type { ClientType } from '../contracts/clients'
import { daysBetween, type CivilDate } from './dates'
import {
  REFERENCE_KINDS,
  checkReference,
  compactReference,
  keptAsEntered,
  type ReferenceKind,
  type ReferenceResult,
  type ReferenceScope
} from './references'

export type { ReferenceKind, ReferenceScope, ReferenceCategory, ReferenceCheckKind } from './references'

// ── Reference types beyond the catalogue ────────────────────────────────────

/** Types this domain adds: environmental taxes and levies HMRC registers separately. Each is checked below. */
export const EXTRA_REFERENCE_KINDS: readonly ReferenceKind[] = [
  {
    key: 'plastic_packaging_tax',
    label: 'Plastic Packaging Tax registration number',
    scope: 'client',
    category: 'hmrc',
    issuer: 'HMRC',
    format: 'XMPPT followed by 10 digits',
    example: 'XMPPT0001234567',
    check: 'advisory',
    repeatable: false
  },
  {
    key: 'economic_crime_levy',
    label: 'Economic Crime Levy registration number',
    scope: 'client',
    category: 'hmrc',
    issuer: 'HMRC',
    format: 'XMECL followed by 10 digits',
    example: 'XMECL0001234567',
    check: 'advisory',
    repeatable: false
  },
  {
    key: 'soft_drinks_levy',
    label: 'Soft Drinks Industry Levy registration number',
    scope: 'client',
    category: 'hmrc',
    issuer: 'HMRC',
    format: 'XZSDIL followed by 10 digits',
    example: 'XZSDIL0001234567',
    check: 'advisory',
    repeatable: false
  },
  {
    key: 'hmrc_agent_dedicated_line_pin',
    label: 'Agent Dedicated Line reference',
    scope: 'practice',
    category: 'agent',
    issuer: 'HMRC',
    format: 'As given when the practice registered for the Agent Dedicated Line',
    check: 'none',
    repeatable: false,
    note: 'The reference only; the agent code and PIN HMRC ask for on the phone stay with the person who calls.'
  }
]

/** The whole catalogue: the clients domain's kinds and this domain's. */
export const ALL_REFERENCE_TYPES: readonly ReferenceKind[] = [...REFERENCE_KINDS, ...EXTRA_REFERENCE_KINDS]

const TYPES_BY_KEY = new Map(ALL_REFERENCE_TYPES.map((k) => [k.key, k]))

export const referenceTypeOf = (key: string): ReferenceKind | undefined => TYPES_BY_KEY.get(key)

export const isReferenceTypeKey = (key: unknown): key is string => typeof key === 'string' && TYPES_BY_KEY.has(key)

/**
 * The firm's own references that the firm record already holds (Settings →
 * Firm details): the Practice screen reads them from there, and they can't
 * be added as identifiers a second time.
 */
export const FIRM_RECORD_KINDS = {
  firm_company_number: 'companyNumber',
  firm_vat_number: 'vatNumber',
  firm_ct_utr: 'utr',
  firm_paye_reference: 'payeRef'
} as const

export const isFirmRecordKind = (key: string): key is keyof typeof FIRM_RECORD_KINDS => Object.prototype.hasOwnProperty.call(FIRM_RECORD_KINDS, key)

/** The types a screen offers for a scope, leaving out those the firm record holds. */
export function referenceTypesFor(scope: ReferenceScope): ReferenceKind[] {
  return ALL_REFERENCE_TYPES.filter((k) => k.scope === scope && !isFirmRecordKind(k.key))
}

const looksLike = (raw: string, pattern: RegExp, description: string): ReferenceResult => {
  const v = compactReference(raw)
  return pattern.test(v) ? { value: v, verdict: 'valid', note: null } : { value: keptAsEntered(raw), verdict: 'unusual', note: `It doesn’t look like the usual shape (${description}). Worth a second look.` }
}

/** Checks and tidies a reference of any type in the whole catalogue (this domain's extras included). */
export function checkReferenceType(key: string, raw: string): ReferenceResult {
  const text = keptAsEntered(raw ?? '')
  switch (key) {
    case 'plastic_packaging_tax':
      return looksLike(text, /^XMPPT\d{10}$/, 'XMPPT then 10 digits')
    case 'economic_crime_levy':
      return looksLike(text, /^XMECL\d{10}$/, 'XMECL then 10 digits')
    case 'soft_drinks_levy':
      return looksLike(text, /^XZSDIL\d{10}$/, 'XZSDIL then 10 digits')
    default:
      return checkReference(key, text)
  }
}

/** The one date a type asks for, in words for its box. */
export function dateLabelFor(kind: ReferenceKind): string | null {
  if (kind.dates === 'renewal') return 'Renewal due'
  if (kind.dates === 'issued') return 'Issued on'
  if (kind.dates === 'validity') return 'Valid until'
  return null
}

// ── Renewals ────────────────────────────────────────────────────────────────

/** A renewal falling due within this many days is "due soon". */
export const RENEWAL_SOON_DAYS = 60

export type RenewalState = 'none' | 'overdue' | 'due_soon' | 'in_date'

export const RENEWAL_STATE_LABELS: Record<RenewalState, string> = {
  none: 'No renewal date',
  overdue: 'Renewal overdue',
  due_soon: 'Renewal due soon',
  in_date: 'In date'
}

export const RENEWAL_STATE_TONES: Record<RenewalState, 'neutral' | 'success' | 'warning' | 'danger'> = {
  none: 'neutral',
  overdue: 'danger',
  due_soon: 'warning',
  in_date: 'success'
}

export interface Renewal {
  state: RenewalState
  /** Days until the renewal (negative once past), or null without a date. */
  days: number | null
  /** 'Due in 12 days', 'Overdue by 3 days', 'Due today'. */
  words: string | null
}

/** Where a renewal stands on `today`. */
export function renewalFor(renewalDue: CivilDate | null, today: CivilDate): Renewal {
  if (!renewalDue) return { state: 'none', days: null, words: null }
  const days = daysBetween(today, renewalDue)
  let words: string
  if (days === 0) words = 'Due today'
  else if (days === -1) words = 'Overdue by 1 day'
  else if (days < 0) words = `Overdue by ${(-days).toLocaleString('en-GB')} days`
  else if (days === 1) words = 'Due tomorrow'
  else if (days <= 90) words = `Due in ${days} days`
  else {
    const months = Math.round(days / 30.4)
    words = `Due in ${months === 1 ? '1 month' : `${months} months`}`
  }
  return { state: days < 0 ? 'overdue' : days <= RENEWAL_SOON_DAYS ? 'due_soon' : 'in_date', days, words }
}

// ── Agent authorisations ────────────────────────────────────────────────────

export const AUTHORISATION_STATUSES = ['not_requested', 'requested', 'code_posted', 'active', 'expired', 'removed'] as const
export type AuthorisationStatus = (typeof AUTHORISATION_STATUSES)[number]

export const AUTHORISATION_STATUS_LABELS: Record<AuthorisationStatus, string> = {
  not_requested: 'Not requested',
  requested: 'Requested',
  code_posted: 'Code posted',
  active: 'Authorised',
  expired: 'Expired',
  removed: 'Removed'
}

/** A longer line for the status, for the form's hint. */
export const AUTHORISATION_STATUS_HINTS: Record<AuthorisationStatus, string> = {
  not_requested: 'Nothing has been asked for yet.',
  requested: 'Asked for; waiting for the client to approve it, or for HMRC.',
  code_posted: 'HMRC has posted a code to the client, who passes it to the practice.',
  active: 'HMRC deals with the practice for this service.',
  expired: 'The request or code ran out before it was used.',
  removed: 'The authorisation ended (the client or the practice removed it).'
}

export const AUTHORISATION_STATUS_TONES: Record<AuthorisationStatus, 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'> = {
  not_requested: 'neutral',
  requested: 'info',
  code_posted: 'warning',
  active: 'success',
  expired: 'danger',
  removed: 'neutral'
}

export const AUTHORISATION_METHODS = ['asa_request', 'online_code', 'form_64_8', 'auth_code', 'other'] as const
export type AuthorisationMethod = (typeof AUTHORISATION_METHODS)[number]

export const AUTHORISATION_METHOD_LABELS: Record<AuthorisationMethod, string> = {
  asa_request: 'Agent services account request (digital handshake)',
  online_code: 'Online authorisation (code posted to the client)',
  form_64_8: 'Paper form 64-8',
  auth_code: 'Authentication code held',
  other: 'Other'
}

export interface AuthorisationService {
  key: string
  label: string
  /** A shorter name for tables. */
  short: string
  methods: readonly AuthorisationMethod[]
  /** The types of client this normally applies to; empty means any. */
  appliesTo: readonly ClientType[]
}

export const AUTHORISATION_SERVICES: readonly AuthorisationService[] = [
  { key: 'self_assessment', label: 'Self Assessment', short: 'SA', methods: ['asa_request', 'online_code', 'form_64_8'], appliesTo: ['individual', 'sole_trader', 'partnership', 'trust'] },
  { key: 'mtd_income_tax_main', label: 'Making Tax Digital for Income Tax: main agent', short: 'MTD ITSA (main)', methods: ['asa_request'], appliesTo: ['individual', 'sole_trader'] },
  { key: 'mtd_income_tax_supporting', label: 'Making Tax Digital for Income Tax: supporting agent', short: 'MTD ITSA (supporting)', methods: ['asa_request'], appliesTo: ['individual', 'sole_trader'] },
  { key: 'corporation_tax', label: 'Corporation Tax', short: 'CT', methods: ['online_code', 'form_64_8', 'asa_request'], appliesTo: ['company', 'charity'] },
  { key: 'vat', label: 'VAT', short: 'VAT', methods: ['asa_request'], appliesTo: [] },
  { key: 'paye', label: 'PAYE for employers', short: 'PAYE', methods: ['online_code', 'form_64_8', 'asa_request'], appliesTo: [] },
  { key: 'cis', label: 'Construction Industry Scheme', short: 'CIS', methods: ['online_code', 'form_64_8', 'asa_request'], appliesTo: [] },
  { key: 'trusts', label: 'Trusts (Trust Registration Service)', short: 'TRS', methods: ['asa_request'], appliesTo: ['trust'] },
  { key: 'cgt_uk_property', label: 'Capital Gains Tax on UK property', short: 'CGT property', methods: ['asa_request'], appliesTo: ['individual', 'sole_trader', 'trust'] },
  { key: 'companies_house', label: 'Companies House filing', short: 'Companies House', methods: ['auth_code', 'other'], appliesTo: ['company', 'llp', 'charity'] },
  { key: 'other', label: 'Other', short: 'Other', methods: ['asa_request', 'online_code', 'form_64_8', 'other'], appliesTo: [] }
]

const SERVICES_BY_KEY = new Map(AUTHORISATION_SERVICES.map((s) => [s.key, s]))

export const authorisationService = (key: string): AuthorisationService | undefined => SERVICES_BY_KEY.get(key)

export const isAuthorisationServiceKey = (key: unknown): key is string => typeof key === 'string' && SERVICES_BY_KEY.has(key)

/** The services that usually apply to a type of client, first. */
export function authorisationServicesFor(type: ClientType): AuthorisationService[] {
  const usual = AUTHORISATION_SERVICES.filter((s) => s.appliesTo.length === 0 || s.appliesTo.includes(type))
  const rest = AUTHORISATION_SERVICES.filter((s) => !usual.includes(s))
  return [...usual, ...rest]
}

/** Typical validity, used only to suggest an expiry date the person can change. */
export const SUGGESTED_EXPIRY_DAYS: Partial<Record<AuthorisationStatus, number>> = { code_posted: 30, requested: 21 }

/** A request or posted code past its expiry date still waiting on the client. */
export const authorisationOverdue = (status: AuthorisationStatus, expiresOn: CivilDate | null, today: CivilDate): boolean =>
  (status === 'requested' || status === 'code_posted') && expiresOn !== null && daysBetween(today, expiresOn) < 0

/** The authorisation statuses that count as "waiting on the client". */
export const WAITING_STATUSES: ReadonlySet<AuthorisationStatus> = new Set<AuthorisationStatus>(['requested', 'code_posted'])

/** Where the code HMRC posted stands: nothing posted, waiting for it, received from the client, or run out unused. */
export type CodeStatus = 'none' | 'waiting' | 'received' | 'overdue'

export const CODE_STATUS_LABELS: Record<CodeStatus, string> = {
  none: 'No code posted',
  waiting: 'Waiting for the code',
  received: 'Code received',
  overdue: 'Code overdue'
}

export const CODE_STATUS_TONES: Record<CodeStatus, 'neutral' | 'success' | 'warning' | 'danger'> = {
  none: 'neutral',
  waiting: 'warning',
  received: 'success',
  overdue: 'danger'
}

export function codeStatusFor(a: { status: AuthorisationStatus; codePostedOn: CivilDate | null; codeReceivedOn: CivilDate | null; expiresOn: CivilDate | null }, today: CivilDate): CodeStatus {
  if (!a.codePostedOn) return 'none'
  if (a.codeReceivedOn || a.status === 'active') return 'received'
  if (a.status === 'code_posted' && a.expiresOn && daysBetween(today, a.expiresOn) < 0) return 'overdue'
  if (a.status === 'expired') return 'overdue'
  return 'waiting'
}

// ── The client's permission for government sign-ins ─────────────────────────

export const CONSENT_METHODS = ['signed_agreement', 'engagement_letter', 'email', 'in_person', 'other'] as const
export type ConsentMethod = (typeof CONSENT_METHODS)[number]

export const CONSENT_METHOD_LABELS: Record<ConsentMethod, string> = {
  signed_agreement: 'Signed agreement',
  engagement_letter: 'Clause in the engagement letter',
  email: 'By email',
  in_person: 'In person, noted at the time',
  other: 'Other'
}

export const PERMISSION_EXPLAINED =
  'HMRC’s Standard for Agents says a client’s Government Gateway or GOV.UK One Login details are the client’s own. The practice holds them only with the client’s written permission, shows them only while the client is present or has asked, and deletes them the moment permission is withdrawn.'

// ── The vault ───────────────────────────────────────────────────────────────

export const SECRET_FIELDS = ['password', 'recovery_word', 'backup_codes', 'memorable_info', 'pin', 'other'] as const
export type SecretField = (typeof SECRET_FIELDS)[number]

export const SECRET_FIELD_LABELS: Record<SecretField, string> = {
  password: 'Password',
  recovery_word: 'Recovery word',
  backup_codes: '2-step backup codes',
  memorable_info: 'Memorable information',
  pin: 'PIN',
  other: 'Other'
}

export const LOGIN_KINDS = ['government_sign_in', 'other'] as const
export type LoginKind = (typeof LOGIN_KINDS)[number]

export const LOGIN_KIND_LABELS: Record<LoginKind, string> = {
  government_sign_in: 'Government sign-in',
  other: 'Other login'
}

/**
 * A login to follow up: one with no user ID, or with no password stored.
 * Nothing is refused for either; they are only shown. The same password on
 * several logins is normal and is never flagged.
 */
export const LOGIN_FLAGS = ['no_user_id', 'no_password'] as const
export type LoginFlag = (typeof LOGIN_FLAGS)[number]

export const LOGIN_FLAG_LABELS: Record<LoginFlag, string> = { no_user_id: 'No user ID', no_password: 'No password' }

export const LOGIN_FLAG_HINTS: Record<LoginFlag, string> = {
  no_user_id: 'No user ID is held for this login; add it when it is known.',
  no_password: 'No password is stored for this login.'
}

/** The flags a stored login carries, from what it holds. */
export function loginFlags(entry: { loginId: string | null; secrets: ReadonlyArray<{ field: SecretField }> }): LoginFlag[] {
  const flags: LoginFlag[] = []
  if (!entry.loginId) flags.push('no_user_id')
  if (!entry.secrets.some((s) => s.field === 'password')) flags.push('no_password')
  return flags
}

const GOV_SIGN_IN = [
  /\bhmrc\b/i,
  /\bgov(ernment)?\s*gateway\b/i,
  /\bGG\b/,
  /\bgov\.?\s*uk\b/i,
  /one\s*login/i,
  /\b(personal|business)\s+tax\s+account\b/i,
  /agent\s+services?\s+account/i,
  /online\s+services?\s+for\s+agents/i,
  // HMRC online services named after the tax: "VAT online", "PAYE online (legacy)", "Self Assessment online", "CT online"…
  /\b(vat|paye|cis|ct|sa|corporation\s+tax|self[-\s]?assessment|income\s+tax|employers?)\s+online\b/i
]

/** True when a platform name or address refers to HMRC or GOV.UK sign-in (Government Gateway, One Login, the tax accounts). */
export const isGovernmentSignIn = (text: string | null | undefined): boolean => !!text && GOV_SIGN_IN.some((re) => re.test(text))

export const GOVERNMENT_SIGN_IN_SWITCH_OFF = 'Storing HMRC and GOV.UK sign-in details is switched off for this practice. A partner can switch it on in Settings → Vault.'

export const GOVERNMENT_SIGN_IN_NEEDS_PERMISSION =
  'Record the client’s permission first (the client file’s References tab, under Permission to hold sign-in details). A client’s HMRC or GOV.UK sign-in is stored only while their permission is on record.'

/** Shown beside the switch so the decision is an informed one. */
export const GOVERNMENT_SIGN_IN_NOTICE =
  'HMRC’s Standard for Agents says agents must never ask clients to share their sign-in details, and HMRC may act against agents who hold or use them, whatever the client has agreed. Switching this on is the practice’s own decision. While it is on, client sign-ins can be stored only with the client’s permission on record, every reveal is logged with whether the client was present, and withdrawing permission deletes them.'

export const MIN_PASSPHRASE_LENGTH = 12
export const MAX_PASSPHRASE_LENGTH = 200

/** The vault locks itself after this long without use. */
export const VAULT_IDLE_MINUTES = 15

/** A copied secret is cleared from the clipboard after this long. */
export const CLIPBOARD_CLEAR_SECONDS = 30

/** How long the passphrase can still be printed after it was chosen. */
export const SHEET_WINDOW_MINUTES = 30

/** Why a passphrase can't be used, or null. */
export function passphraseProblem(value: string, against: { current?: string | null } = {}): string | null {
  const v = value.normalize('NFKC')
  if (v.trim().length === 0) return 'Enter a passphrase.'
  if (v.length < MIN_PASSPHRASE_LENGTH) return `Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters: a few words are easiest to remember and type.`
  if (v.length > MAX_PASSPHRASE_LENGTH) return `A passphrase can be at most ${MAX_PASSPHRASE_LENGTH} characters.`
  if (against.current && v === against.current.normalize('NFKC')) return 'Choose a passphrase different from the current one.'
  return null
}

/** Shown on the client file and the vault settings so nobody has to wonder where these went. */
export interface NotStoredItem {
  item: string
  reason: string
}

export const NOT_STORED: readonly NotStoredItem[] = [
  { item: 'HMRC postal authorisation codes', reason: 'Kept sealed in the vault beside the authorisation, with the date posted and the expiry, so the code goes straight into HMRC online services.' },
  { item: 'Self Assessment payment reference', reason: 'Always the UTR followed by K, so it is worked out from the UTR rather than stored.' },
  { item: 'Each person’s own agent sign-in password', reason: 'The agent services account gives every member of staff their own user; only the practice’s shared sign-in is held, and only when the switch is on.' }
]
