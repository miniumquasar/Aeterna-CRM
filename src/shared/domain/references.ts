/**
 * Every reference number the practice keeps, and how each is checked.
 *
 * One set of checks for both processes: the screens use them as a person
 * types (a gentle note under the field), and the main process uses them
 * again before saving. A check never refuses a reference. The practice may
 * hold the number HMRC actually uses, or need to keep a wrong one until the
 * right one arrives, so:
 *
 *   valid    it passes: it is saved in its tidy form (spaces and case
 *            sorted out, 'GB 123 4567 82' → 'GB123456782')
 *   unusual  its format isn't published or varies, and this one looks odd:
 *            saved as entered, with a note, and nothing flagged
 *   invalid  it fails its published format or check digit: saved as entered
 *            (trimmed, runs of spaces made single) with a note, and the main
 *            process raises a data issue that resolves itself once the
 *            reference is corrected or cleared
 *
 * Only an empty value (nothing to check) or one over MAX_REFERENCE_LENGTH is
 * ever turned away, and that is the caller's job (`referenceTooLong`).
 *
 * Pure TypeScript: no Node or browser APIs. Owned by the clients domain; the
 * references domain checks its own client and practice references with
 * `checkReference(kind, value)` from the catalogue at the end.
 */

export type ReferenceVerdict = 'valid' | 'unusual' | 'invalid'

export interface ReferenceResult {
  /** What to store: the tidy form when it passes, otherwise the value as entered (trimmed, single spaces). */
  value: string
  verdict: ReferenceVerdict
  /** A plain sentence to show beside the field: why it fails, or what looks unusual. Null when it passes. */
  note: string | null
}

/** References longer than this are refused outright (nothing real is anywhere near it). */
export const MAX_REFERENCE_LENGTH = 40

/** A sentence when a typed reference is too long to be one, or null. */
export function referenceTooLong(raw: string | null | undefined, label = 'A reference'): string | null {
  const text = keptAsEntered(raw ?? '')
  return text.length > MAX_REFERENCE_LENGTH ? `${label} can be at most ${MAX_REFERENCE_LENGTH} characters.` : null
}

/** The value as entered: trimmed, with runs of spaces made single. */
export function keptAsEntered(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ')
}

/** Letters and digits only, upper case: '12345 67890' → '1234567890', 'gb-123' → 'GB123'. */
export function compactReference(raw: string): string {
  return raw.replace(/[\s.-]+/g, '').toUpperCase()
}

const valid = (value: string): ReferenceResult => ({ value, verdict: 'valid', note: null })
const invalid = (raw: string, note: string): ReferenceResult => ({ value: keptAsEntered(raw), verdict: 'invalid', note })
const unusual = (value: string, note: string): ReferenceResult => ({ value, verdict: 'unusual', note })

/** True unless the reference fails its check (an unusual one passes). */
export const passesCheck = (r: ReferenceResult): boolean => r.verdict !== 'invalid'

// ── Check digits ────────────────────────────────────────────────────────────

/** HMRC UTR: 10 digits; the first is a check digit over the other nine. */
export function utrChecksumOk(utr: string): boolean {
  if (!/^\d{10}$/.test(utr)) return false
  const weights = [6, 7, 8, 9, 10, 5, 4, 3, 2]
  const sum = weights.reduce((acc, w, i) => acc + w * Number(utr[i + 1]), 0)
  return [2, 1, 9, 8, 7, 6, 5, 4, 3, 2, 1][sum % 11] === Number(utr[0])
}

/** UK VAT number: 9 digits, the mod-97 check in either the old or the post-2010 range. */
export function vatChecksumOk(digits: string): boolean {
  if (!/^\d{9}$/.test(digits)) return false
  const total = [8, 7, 6, 5, 4, 3, 2].reduce((acc, w, i) => acc + w * Number(digits[i]), 0) + Number(digits.slice(7))
  return total % 97 === 0 || (total + 55) % 97 === 0
}

// ── The client record's references ──────────────────────────────────────────

/** HMRC Unique Taxpayer Reference (Self Assessment, Corporation Tax, partnership, trust): 10 digits. */
export function checkUtr(raw: string): ReferenceResult {
  const v = compactReference(raw).replace(/K$/, '')
  if (!/^\d{10}$/.test(v)) return invalid(raw, 'A UTR is 10 digits, like 12345 67890.')
  if (!utrChecksumOk(v)) return invalid(raw, 'Those 10 digits don’t pass the UTR check. Look for a mistyped digit.')
  return valid(v)
}

/** Two-letter Companies House prefixes seen on the register (England and Wales numbers are 8 digits). */
const CRN_PREFIXES = new Set([
  'SC', 'NI', 'OC', 'SO', 'NC', 'LP', 'SL', 'NL', 'R0', 'RC', 'SE', 'SR', 'ES', 'FC', 'SF', 'NF', 'GE', 'GS', 'GN',
  'IP', 'SP', 'NP', 'IC', 'SI', 'NA', 'NZ', 'RS', 'CE', 'CS', 'OE', 'BR', 'NR', 'SG', 'NO', 'AC', 'SA', 'SZ', 'ZC',
  'FE', 'FS', 'ZS', 'PC', 'NV', 'RO', 'IS', 'NE'
])

/** Companies House company number: 8 digits, or 2 letters and 6 digits (SC123456, OC123456). */
export function checkCompanyNumber(raw: string): ReferenceResult {
  const v = compactReference(raw)
  if (/^\d{1,8}$/.test(v)) return valid(v.padStart(8, '0'))
  const m = /^([A-Z][A-Z0-9])(\d{1,6})$/.exec(v)
  if (!m) return invalid(raw, 'A company number is 8 digits, or 2 letters and 6 digits (for example SC123456 or OC123456).')
  const value = m[1] + m[2].padStart(6, '0')
  return CRN_PREFIXES.has(m[1]) ? valid(value) : unusual(value, `${m[1]} isn’t a prefix this app recognises. Check it on the Companies House register.`)
}

/**
 * UK VAT registration number, stored as 'GB123456789': 9 digits (GB prefix
 * optional), or 12 for a branch of a VAT group; XI for Northern Ireland;
 * GD and HA for government departments and health authorities.
 */
export function checkVatNumber(raw: string): ReferenceResult {
  const v = compactReference(raw)
  const prefix = v.startsWith('XI') ? 'XI' : 'GB'
  const body = v.replace(/^(GB|XI)/, '')
  const special = /^(GD[0-4]\d{2}|HA[5-9]\d{2})$/.exec(body)
  if (special) return valid(`${prefix}${special[1]}`)
  const m = /^(\d{9})(\d{3})?$/.exec(body)
  if (!m) return invalid(raw, 'A UK VAT number is 9 digits; the GB prefix is optional.')
  if (!vatChecksumOk(m[1])) return invalid(raw, 'Those 9 digits don’t pass the VAT number check. Look for a mistyped digit.')
  return valid(`${prefix}${m[1]}${m[2] ?? ''}`)
}

const NINO = /^(?!BG|GB|KN|NK|NT|TN|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\d{6}[A-D]$/

/** National Insurance number: 2 letters, 6 digits and a letter A to D (AB 12 34 56 C). */
export function checkNino(raw: string): ReferenceResult {
  const v = compactReference(raw)
  return NINO.test(v) ? valid(v) : invalid(raw, 'A National Insurance number is 2 letters, 6 digits and a letter from A to D, like AB 12 34 56 C.')
}

/** Employer PAYE reference: a 3-digit tax office number, a slash, then letters and digits (123/AB45678). */
export function checkPayeReference(raw: string): ReferenceResult {
  const v = raw.replace(/\s+/g, '').toUpperCase()
  const m = /^(\d{3})\/?([A-Z0-9]{1,10})$/.exec(v)
  return m ? valid(`${m[1]}/${m[2]}`) : invalid(raw, 'An employer PAYE reference is a 3-digit office number, a slash, then letters and digits (for example 123/AB45678).')
}

/** Accounts Office reference: 13 characters, 3 digits, P, a letter, then 8 digits (the last can be X). */
export function checkAccountsOfficeReference(raw: string): ReferenceResult {
  const v = compactReference(raw)
  return /^\d{3}P[A-Z]\d{7}[\dX]$/.test(v)
    ? valid(v)
    : invalid(raw, 'An Accounts Office reference is 13 characters: 3 digits, P, a letter, then 8 digits (the last can be X), like 123PA00123456.')
}

/** Companies House authentication code: 6 letters and digits. */
export function checkAuthenticationCode(raw: string): ReferenceResult {
  const v = compactReference(raw)
  return /^[A-Z0-9]{6}$/.test(v) ? valid(v) : invalid(raw, 'A Companies House authentication code is 6 letters and digits.')
}

/** Companies House personal code (identity verification): 11 letters and digits, as Companies House issues it. */
export function checkPersonalCode(raw: string): ReferenceResult {
  const v = compactReference(raw)
  return /^[A-Z0-9]{11}$/.test(v) ? valid(v) : unusual(keptAsEntered(raw), 'A Companies House personal code is usually 11 letters and digits. Check it against the person’s letter or email.')
}

/**
 * Charity registration number: England and Wales, up to 7 digits (with a
 * -1 style suffix for a linked charity); Scotland, SC0 and 5 digits;
 * Northern Ireland, NIC and 6 digits.
 */
export function checkCharityNumber(raw: string): ReferenceResult {
  const text = raw.replace(/\s+/g, '').toUpperCase()
  if (/^\d{5,7}(-\d{1,3})?$/.test(text)) return valid(text)
  if (/^SC0\d{5}$/.test(text)) return valid(text)
  if (/^NIC\d{6}$/.test(text)) return valid(text)
  return unusual(keptAsEntered(raw), 'A charity number is up to 7 digits (England and Wales), SC0 and 5 digits (Scotland) or NIC and 6 digits (Northern Ireland). Worth a second look.')
}

/** The Pensions Regulator's letter code for an employer: 10 digits. */
export function checkLetterCode(raw: string): ReferenceResult {
  const v = compactReference(raw)
  return /^\d{10}$/.test(v) ? valid(v) : invalid(raw, 'A Pensions Regulator letter code is 10 digits.')
}

// ── Showing references ──────────────────────────────────────────────────────

/** '1234567890' → '12345 67890', as HMRC prints it. Anything else as it is. */
export function formatUtr(value: string | null | undefined): string {
  const v = value ?? ''
  return /^\d{10}$/.test(v) ? `${v.slice(0, 5)} ${v.slice(5)}` : v
}

/** 'AB123456C' → 'AB 12 34 56 C'. */
export function formatNino(value: string | null | undefined): string {
  const v = value ?? ''
  return /^[A-Z]{2}\d{6}[A-D]$/.test(v) ? `${v.slice(0, 2)} ${v.slice(2, 4)} ${v.slice(4, 6)} ${v.slice(6, 8)} ${v.slice(8)}` : v
}

/** 'GB123456782' → 'GB 123 4567 82'. */
export function formatVatNumber(value: string | null | undefined): string {
  const v = value ?? ''
  const m = /^(GB|XI)(\d{3})(\d{4})(\d{2})(\d{3})?$/.exec(v)
  return m ? `${m[1]} ${m[2]} ${m[3]} ${m[4]}${m[5] ? ` ${m[5]}` : ''}` : v
}

/** '123PA00123456' → '123PA 0012 3456'. */
export function formatAccountsOfficeReference(value: string | null | undefined): string {
  const v = value ?? ''
  return /^\d{3}P[A-Z]\d{7}[\dX]$/.test(v) ? `${v.slice(0, 5)} ${v.slice(5, 9)} ${v.slice(9)}` : v
}

/** Dots in place of a sensitive value, as long as a typical one, never hinting at it. */
export const MASKED = '••••••••'

/** Self Assessment payments of every kind use the UTR followed by K; worked out, never stored. */
export function selfAssessmentPaymentReference(utr: string | null | undefined): string | null {
  if (!utr) return null
  const checked = checkUtr(utr)
  return checked.verdict === 'valid' ? `${checked.value}K` : null
}

// ── The catalogue: every other reference the practice keeps ─────────────────

export type ReferenceScope = 'practice' | 'client'

export type ReferenceCategory =
  | 'agent'
  | 'companies_house'
  | 'regulation'
  | 'firm'
  | 'hmrc'
  | 'payroll_cis'
  | 'trade'
  | 'pensions'
  | 'charity'
  | 'penalties'
  | 'insolvency'
  | 'aml'
  | 'other'

/** 'strict': a published format (a value that fails is invalid); 'advisory': one that varies (unusual); 'none': free text. */
export type ReferenceCheckKind = 'strict' | 'advisory' | 'none'

export interface ReferenceKind {
  key: string
  label: string
  scope: ReferenceScope
  category: ReferenceCategory
  issuer: string
  /** Plain-English shape, shown as a hint under the box. */
  format: string
  /** A made-up example in the right shape. Never a real number. */
  example?: string
  check: ReferenceCheckKind
  /** More than one allowed per client (or per practice). */
  repeatable: boolean
  /** Label for the context box when the reference only means something alongside it. */
  context?: string
  /** Which date the screen asks for. */
  dates?: 'renewal' | 'issued' | 'validity'
  /** Ask who issued it (the supervisory body, the insurer). */
  askIssuer?: boolean
  note?: string
}

export const REFERENCE_CATEGORY_LABELS: Record<ReferenceCategory, string> = {
  agent: 'HMRC agent identity',
  companies_house: 'Companies House',
  regulation: 'Regulation and insurance',
  firm: 'Your firm’s own tax references',
  hmrc: 'HMRC',
  payroll_cis: 'Payroll and CIS',
  trade: 'Customs and trade',
  pensions: 'Pensions',
  charity: 'Charities',
  penalties: 'Penalties and HMRC debt',
  insolvency: 'Insolvency and redundancy',
  aml: 'Identity checks',
  other: 'Other'
}

export const REFERENCE_KINDS: readonly ReferenceKind[] = [
  // ── Practice: HMRC agent identity ─────────────────────────────────────────
  {
    key: 'agent_sign_in_id', label: 'Agent services account sign-in ID', scope: 'practice', category: 'agent', issuer: 'HMRC',
    format: '12-digit Government Gateway user ID, or the email address you use with GOV.UK One Login',
    example: '112233445566', check: 'advisory', repeatable: true,
    note: 'The sign-in ID only. Passwords are never kept here; give each person their own user in the agent services account.'
  },
  {
    key: 'legacy_agent_sign_in_id', label: 'HMRC online services for agents sign-in ID', scope: 'practice', category: 'agent', issuer: 'HMRC',
    format: '12-digit Government Gateway user ID (the older account, separate from the agent services account)',
    example: '665544332211', check: 'advisory', repeatable: true
  },
  {
    key: 'agent_reference_number', label: 'Agent reference number (ARN)', scope: 'practice', category: 'agent', issuer: 'HMRC',
    format: 'Four letters then seven digits, shown on the agent services account home page', example: 'XARN1234567', check: 'strict', repeatable: false
  },
  { key: 'sa_agent_code', label: 'Self Assessment agent code', scope: 'practice', category: 'agent', issuer: 'HMRC', format: 'Usually 6 letters and digits', example: 'A1234B', check: 'advisory', repeatable: false },
  { key: 'ct_agent_code', label: 'Corporation Tax agent code', scope: 'practice', category: 'agent', issuer: 'HMRC', format: 'Usually 6 letters and digits', example: 'C5678D', check: 'advisory', repeatable: false },
  { key: 'paye_agent_code', label: 'PAYE agent code', scope: 'practice', category: 'agent', issuer: 'HMRC', format: 'Usually 6 letters and digits', example: 'P9012Q', check: 'advisory', repeatable: false },
  {
    key: 'vat_agent_reference', label: 'VAT agent reference number', scope: 'practice', category: 'agent', issuer: 'HMRC',
    format: 'Issued only to agents that are not VAT registered', check: 'advisory', repeatable: false,
    note: 'A VAT-registered firm enrols with its own VAT number instead. VAT client authorisation itself is done in the agent services account.'
  },
  { key: 'charities_agent_reference', label: 'Charities agent reference', scope: 'practice', category: 'agent', issuer: 'HMRC', format: 'As issued by HMRC Charities', check: 'none', repeatable: false },
  { key: 'other_agent_reference', label: 'Other HMRC agent reference', scope: 'practice', category: 'agent', issuer: 'HMRC', format: 'For example Machine Games Duty', check: 'none', repeatable: true, context: 'Which service' },

  // ── Practice: Companies House ─────────────────────────────────────────────
  {
    key: 'acsp_number', label: 'Companies House authorised agent (ACSP) number', scope: 'practice', category: 'companies_house', issuer: 'Companies House',
    format: 'As shown in your authorised agent account', check: 'none', repeatable: false, dates: 'issued',
    note: 'Needed now to verify identities for clients; Companies House says filing for clients will need it from no earlier than November 2027.'
  },
  {
    key: 'ch_presenter_id', label: 'Companies House presenter ID', scope: 'practice', category: 'companies_house', issuer: 'Companies House',
    format: 'Used by filing software. Keep the presenter authentication code in the vault, not here.', check: 'none', repeatable: true
  },

  // ── Practice: regulation and insurance ────────────────────────────────────
  {
    key: 'aml_supervision_number', label: 'AML supervision number', scope: 'practice', category: 'regulation', issuer: 'Supervisory body',
    format: 'HMRC: XAML followed by 11 digits. Professional bodies use their own numbers.', example: 'XAML00000123456', check: 'advisory', repeatable: false,
    askIssuer: true, dates: 'renewal'
  },
  {
    key: 'professional_membership', label: 'Professional body membership or firm number', scope: 'practice', category: 'regulation', issuer: 'Professional body',
    format: 'As issued by your body', check: 'none', repeatable: true, askIssuer: true, context: 'Whose membership'
  },
  {
    key: 'practising_certificate', label: 'Practising certificate', scope: 'practice', category: 'regulation', issuer: 'Professional body', format: 'As issued by your body',
    check: 'none', repeatable: true, askIssuer: true, context: 'Holder', dates: 'renewal'
  },
  {
    key: 'ico_registration', label: 'ICO registration number', scope: 'practice', category: 'regulation', issuer: 'Information Commissioner’s Office',
    format: '8 characters starting with Z, such as Z1234567 or ZA123456', example: 'ZA123456', check: 'strict', repeatable: false, dates: 'renewal'
  },
  {
    key: 'pii_policy', label: 'Professional indemnity insurance policy', scope: 'practice', category: 'regulation', issuer: 'Insurer', format: 'Policy number from your schedule',
    check: 'none', repeatable: false, askIssuer: true, dates: 'renewal'
  },

  // ── Practice: the firm's own references ───────────────────────────────────
  { key: 'firm_company_number', label: 'Company number', scope: 'practice', category: 'firm', issuer: 'Companies House', format: '8 characters', example: '01234567', check: 'strict', repeatable: false },
  { key: 'firm_vat_number', label: 'VAT number', scope: 'practice', category: 'firm', issuer: 'HMRC', format: '9 digits, GB prefix optional', example: 'GB 123 4567 82', check: 'strict', repeatable: false, note: 'Printed on your invoices.' },
  { key: 'firm_ct_utr', label: 'Corporation Tax UTR', scope: 'practice', category: 'firm', issuer: 'HMRC', format: '10 digits', example: '1234567802', check: 'strict', repeatable: false },
  { key: 'firm_paye_reference', label: 'Employer PAYE reference', scope: 'practice', category: 'firm', issuer: 'HMRC', format: '3-digit office number / reference', example: '123/AB45678', check: 'strict', repeatable: false },
  { key: 'firm_accounts_office_reference', label: 'Accounts Office reference', scope: 'practice', category: 'firm', issuer: 'HMRC', format: '13 characters', example: '123PA00123456', check: 'strict', repeatable: false },

  // ── Client: Companies House (beyond the company number on the client record) ──
  { key: 'overseas_entity_id', label: 'Overseas entity ID', scope: 'client', category: 'companies_house', issuer: 'Companies House', format: 'OE followed by 6 digits', example: 'OE001234', check: 'strict', repeatable: false },
  { key: 'uk_establishment_number', label: 'UK establishment number', scope: 'client', category: 'companies_house', issuer: 'Companies House', format: 'BR followed by 6 digits', example: 'BR001234', check: 'strict', repeatable: true },

  // ── Client: HMRC ──────────────────────────────────────────────────────────
  {
    key: 'trs_reference', label: 'Trust Registration Service reference', scope: 'client', category: 'hmrc', issuer: 'HMRC', format: 'Unique reference number from the Trust Registration Service',
    check: 'advisory', repeatable: false, note: 'Trusts that have a UTR keep it on the client record; this is the TRS registration itself.'
  },
  { key: 'cgt_property_account', label: 'CGT on UK property account reference', scope: 'client', category: 'hmrc', issuer: 'HMRC', format: 'From the client’s Capital Gains Tax on UK property account (60-day returns)', check: 'advisory', repeatable: false },
  { key: 'sdlt_utrn', label: 'SDLT transaction reference (UTRN)', scope: 'client', category: 'hmrc', issuer: 'HMRC', format: 'One per purchase, from the SDLT return', check: 'advisory', repeatable: true, context: 'Property and completion date', dates: 'issued' },
  { key: 'ated_reference', label: 'ATED reference', scope: 'client', category: 'hmrc', issuer: 'HMRC', format: 'From the ATED registration', check: 'advisory', repeatable: false },
  { key: 'nrl_reference', label: 'Non-resident landlord approval reference', scope: 'client', category: 'hmrc', issuer: 'HMRC', format: 'From HMRC’s approval letter', check: 'advisory', repeatable: false },
  { key: 'child_benefit_reference', label: 'Child Benefit reference', scope: 'client', category: 'hmrc', issuer: 'HMRC', format: 'From Child Benefit letters (High Income Child Benefit Charge work)', check: 'none', repeatable: false },
  {
    key: 'ct_payment_reference', label: 'Corporation Tax payment reference', scope: 'client', category: 'hmrc', issuer: 'HMRC', format: '17 characters: the 10-digit UTR, A, then the accounting period code',
    example: '1234567802A00108A', check: 'advisory', repeatable: true, context: 'Accounting period end'
  },

  // ── Client: payroll and CIS ───────────────────────────────────────────────
  { key: 'cis_contractor_reference', label: 'CIS contractor reference', scope: 'client', category: 'payroll_cis', issuer: 'HMRC', format: 'Usually the employer PAYE reference', example: '123/AB45678', check: 'strict', repeatable: false },
  {
    key: 'cis_verification_number', label: 'CIS verification number', scope: 'client', category: 'payroll_cis', issuer: 'HMRC',
    format: 'V followed by 10 digits, with one or two letters at the end for the higher deduction rate', example: 'V0001234567', check: 'strict', repeatable: true,
    context: 'Contractor or subcontractor', dates: 'issued'
  },

  // ── Client: customs and trade ─────────────────────────────────────────────
  { key: 'eori_gb', label: 'EORI number (GB)', scope: 'client', category: 'trade', issuer: 'HMRC', format: 'GB followed by 12 digits', example: 'GB123456782000', check: 'strict', repeatable: false },
  { key: 'eori_xi', label: 'EORI number (XI, Northern Ireland)', scope: 'client', category: 'trade', issuer: 'HMRC', format: 'XI followed by 12 digits', example: 'XI123456782000', check: 'strict', repeatable: false },
  { key: 'duty_deferment_account', label: 'Duty deferment account number', scope: 'client', category: 'trade', issuer: 'HMRC', format: '7 digits', example: '1234567', check: 'strict', repeatable: false },

  // ── Client: pensions ──────────────────────────────────────────────────────
  { key: 'pension_employer_reference', label: 'Pension provider employer reference', scope: 'client', category: 'pensions', issuer: 'Pension provider', format: 'As shown in the provider’s employer portal', check: 'none', repeatable: true, askIssuer: true },
  { key: 'pension_scheme_registry', label: 'Pension Scheme Registry number', scope: 'client', category: 'pensions', issuer: 'The Pensions Regulator', format: '8 digits', example: '12345678', check: 'strict', repeatable: true },
  { key: 'pension_scheme_tax_reference', label: 'Pension scheme tax reference (PSTR)', scope: 'client', category: 'pensions', issuer: 'HMRC', format: '8 digits then 2 letters', example: '00123456RA', check: 'strict', repeatable: true },

  // ── Client: charities ─────────────────────────────────────────────────────
  { key: 'charity_number_scotland', label: 'Scottish charity number (OSCR)', scope: 'client', category: 'charity', issuer: 'OSCR', format: 'SC0 followed by 5 digits', example: 'SC012345', check: 'strict', repeatable: false },
  { key: 'charity_number_ni', label: 'Northern Ireland charity number', scope: 'client', category: 'charity', issuer: 'Charity Commission for Northern Ireland', format: 'NIC followed by 6 digits', example: 'NIC100002', check: 'advisory', repeatable: false },
  { key: 'hmrc_charity_reference', label: 'HMRC charity reference (Gift Aid)', scope: 'client', category: 'charity', issuer: 'HMRC', format: 'From HMRC Charities', check: 'advisory', repeatable: false },

  // ── Client: penalties and HMRC debt ───────────────────────────────────────
  {
    key: 'penalty_payment_reference', label: 'Penalty payment reference', scope: 'client', category: 'penalties', issuer: 'HMRC', format: '14 characters starting with X', example: 'X1234567890123',
    check: 'strict', repeatable: true, context: 'What the penalty is for', dates: 'issued'
  },
  { key: 'hmrc_charge_reference', label: 'HMRC charge or debt reference', scope: 'client', category: 'penalties', issuer: 'HMRC', format: 'As printed on the notice to pay', check: 'none', repeatable: true, context: 'Notice and amount', dates: 'issued' },
  {
    key: 'penalty_notice', label: 'Penalty point or warning letter', scope: 'client', category: 'penalties', issuer: 'HMRC', format: 'For example LSP1, LPP1, or a civil penalty warning letter reason code',
    check: 'none', repeatable: true, context: 'Return or period it relates to', dates: 'issued'
  },

  // ── Client: insolvency and redundancy ─────────────────────────────────────
  { key: 'insolvency_case_reference', label: 'Insolvency Service case reference', scope: 'client', category: 'insolvency', issuer: 'Insolvency Service', format: 'Usually LQD or BKT followed by 7 or 8 digits', example: 'LQD1234567', check: 'advisory', repeatable: true, dates: 'issued' },
  { key: 'insolvency_vat_reference', label: 'Insolvency VAT case reference', scope: 'client', category: 'insolvency', issuer: 'HMRC', format: 'Usually 10 digits then CVA, ADM or LIQ', example: '8801234567LIQ', check: 'advisory', repeatable: true },
  { key: 'insolvency_dividend_reference', label: 'Insolvency dividend reference', scope: 'client', category: 'insolvency', issuer: 'Insolvency Service', format: 'Usually 623, 075 or 880 followed by 7 digits', check: 'advisory', repeatable: true },
  { key: 'redundancy_case_number', label: 'Redundancy Payments case number (RP1)', scope: 'client', category: 'insolvency', issuer: 'Redundancy Payments Service', format: 'CN followed by 8 digits', example: 'CN12345678', check: 'advisory', repeatable: true, context: 'Employee' },
  { key: 'notice_pay_reference', label: 'Loss of notice pay reference (RP2)', scope: 'client', category: 'insolvency', issuer: 'Redundancy Payments Service', format: 'LN followed by 8 digits', example: 'LN12345678', check: 'advisory', repeatable: true, context: 'Employee' },

  // ── Client: identity checks (the evidence itself stays in AML records) ────
  {
    key: 'id_check_reference', label: 'Electronic ID check reference', scope: 'client', category: 'aml', issuer: 'ID check provider', format: 'The provider’s check or report ID', check: 'none', repeatable: true,
    askIssuer: true, context: 'Person checked', dates: 'validity'
  },

  // ── Anything else ─────────────────────────────────────────────────────────
  { key: 'other_reference', label: 'Other reference', scope: 'client', category: 'other', issuer: 'Other', format: 'Say what it is in the context box', check: 'none', repeatable: true, context: 'What it is' }
]

const KINDS_BY_KEY = new Map(REFERENCE_KINDS.map((k) => [k.key, k]))

export const referenceKind = (key: string): ReferenceKind | undefined => KINDS_BY_KEY.get(key)

export const referenceKindsFor = (scope: ReferenceScope): ReferenceKind[] => REFERENCE_KINDS.filter((k) => k.scope === scope)

const shape = (raw: string, pattern: RegExp, note: string): ReferenceResult => {
  const v = compactReference(raw)
  return pattern.test(v) ? valid(v) : invalid(raw, note)
}

const looksLike = (raw: string, pattern: RegExp, description: string): ReferenceResult => {
  const v = compactReference(raw)
  return pattern.test(v) ? valid(v) : unusual(keptAsEntered(raw), `It doesn’t look like the usual shape (${description}). Worth a second look.`)
}

/**
 * Checks and tidies a reference of a kind in the catalogue. An unknown kind,
 * or a kind with no published shape, keeps the value as entered.
 */
export function checkReference(kindKey: string, raw: string): ReferenceResult {
  const text = keptAsEntered(raw ?? '')
  const kind = referenceKind(kindKey)
  if (!kind || kind.check === 'none') return valid(text)
  const v = compactReference(text)
  switch (kind.key) {
    case 'agent_sign_in_id':
    case 'legacy_agent_sign_in_id':
      if (/^\d{12}$/.test(v)) return valid(v)
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return valid(text.toLowerCase())
      return unusual(text, 'It’s neither a 12-digit Government Gateway user ID nor an email address. Worth a second look.')
    case 'agent_reference_number':
      return shape(text, /^[A-Z]{4}\d{7}$/, 'An agent reference number is four letters then seven digits (for example XARN1234567).')
    case 'sa_agent_code':
    case 'ct_agent_code':
    case 'paye_agent_code':
      return looksLike(text, /^[A-Z0-9]{6}$/, '6 letters and digits')
    case 'vat_agent_reference':
      return looksLike(text, /^[A-Z0-9]{5,15}$/, 'letters and digits')
    case 'aml_supervision_number':
      if (v.startsWith('XAML')) return shape(text, /^XAML\d{11}$/, 'An HMRC AML registration number is XAML followed by 11 digits.')
      return valid(text)
    case 'ico_registration':
      return shape(text, /^Z[A-Z0-9]\d{6}$/, 'An ICO registration number is 8 characters starting with Z (for example Z1234567 or ZA123456).')
    case 'firm_company_number':
      return checkCompanyNumber(text)
    case 'firm_vat_number':
      return checkVatNumber(text)
    case 'firm_ct_utr':
      return checkUtr(text)
    case 'firm_paye_reference':
    case 'cis_contractor_reference':
      return checkPayeReference(text)
    case 'firm_accounts_office_reference':
      return checkAccountsOfficeReference(text)
    case 'overseas_entity_id':
      return shape(text, /^OE\d{6}$/, 'An overseas entity ID is OE followed by 6 digits.')
    case 'uk_establishment_number':
      return shape(text, /^BR\d{6}$/, 'A UK establishment number is BR followed by 6 digits.')
    case 'trs_reference':
      return looksLike(text, /^[A-Z0-9]{10,20}$/, 'letters and digits, usually starting with X')
    case 'cgt_property_account':
    case 'ated_reference':
    case 'nrl_reference':
    case 'hmrc_charity_reference':
      return looksLike(text, /^[A-Z0-9]{5,20}$/, 'letters and digits')
    case 'sdlt_utrn':
      return looksLike(text, /^[A-Z0-9]{9,14}$/, 'about 11 letters and digits')
    case 'ct_payment_reference': {
      const shaped = /^\d{10}A\d{5}[A-Z0-9]$/.test(v)
      if (shaped && !utrChecksumOk(v.slice(0, 10))) return invalid(text, 'The first 10 digits should be the company’s UTR, and they don’t pass the UTR check.')
      return looksLike(text, /^\d{10}A\d{5}[A-Z0-9]$/, 'the UTR, A, then the period code: 17 characters')
    }
    case 'cis_verification_number': {
      const c = v.replace(/\//g, '')
      return /^V\d{10}[A-Z]{0,2}$/.test(c) ? valid(c) : invalid(text, 'A CIS verification number is V followed by 10 digits, sometimes with one or two letters at the end.')
    }
    case 'eori_gb':
      return shape(text, /^GB\d{12}(\d{3})?$/, 'A GB EORI number is GB followed by 12 digits.')
    case 'eori_xi':
      return shape(text, /^XI\d{12}(\d{3})?$/, 'A Northern Ireland EORI number is XI followed by 12 digits.')
    case 'duty_deferment_account':
      return shape(text, /^\d{7}$/, 'A duty deferment account number is 7 digits.')
    case 'pension_scheme_registry':
      return shape(text, /^\d{8}$/, 'A Pension Scheme Registry number is 8 digits.')
    case 'pension_scheme_tax_reference':
      return shape(text, /^\d{8}[A-Z]{2}$/, 'A pension scheme tax reference is 8 digits then 2 letters.')
    case 'charity_number_scotland':
      return shape(text, /^SC0\d{5}$/, 'A Scottish charity number is SC0 followed by 5 digits.')
    case 'charity_number_ni':
      return looksLike(text, /^NIC\d{6}$/, 'NIC followed by 6 digits')
    case 'penalty_payment_reference':
      return shape(text, /^X[A-Z0-9]{13}$/, 'A penalty payment reference is 14 characters starting with X.')
    case 'insolvency_case_reference':
      return looksLike(text, /^(LQD|BKT)\d{7,8}$/, 'LQD or BKT followed by 7 or 8 digits')
    case 'insolvency_vat_reference':
      return looksLike(text, /^\d{10}(CVA|ADM|LIQ)$/, '10 digits then CVA, ADM or LIQ')
    case 'insolvency_dividend_reference':
      return looksLike(text, /^(623|075|880)\d{7}$/, '623, 075 or 880 followed by 7 digits')
    case 'redundancy_case_number':
      return looksLike(text, /^CN\d{8}$/, 'CN followed by 8 digits')
    case 'notice_pay_reference':
      return looksLike(text, /^LN\d{8}$/, 'LN followed by 8 digits')
    default:
      // A kind added to the catalogue without its own shape yet is kept as entered.
      return valid(text)
  }
}
