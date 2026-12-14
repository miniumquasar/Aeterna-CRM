/**
 * Vocabulary for the practice's master client workbook (v2). Every
 * drop-down value on its Lists sheet maps to a value this schema holds;
 * anything unrecognised becomes a finding rather than a guess.
 */
import type { ContactRole, DeclarationStatus, FilingRoute, IncomeSourceKind, PayrollFrequency, PayrollStatus, RtiStatus, SaStatus, ClientType } from '@shared/contracts/clients'
import type { ClientStatus } from '@shared/domain/client-status'
import type { DeadlineKind } from '@shared/domain/deadlines'
import type { ImportIssueSeverity } from '@shared/contracts/import'
import type { IssueStatus } from '@shared/contracts/aml'
import { nameKey } from '../../records/clients'
import type { PeriodStatus } from '../core/canonical'

export const SOURCE_SYSTEM = 'master-workbook'

/** Words any practice uses for itself as the filing agent; its own name comes from Firm details (`filingRouteFor`). */
export const OWN_PRACTICE_WORDS = ['own agent', 'our agent', 'us', 'the practice', 'practice']

export const CLIENT_TYPE: Record<string, ClientType> = {
  'limited company': 'company',
  company: 'company',
  ltd: 'company',
  'individual (sa only)': 'individual',
  individual: 'individual',
  'sole trader / other': 'sole_trader',
  'sole trader': 'sole_trader',
  partnership: 'partnership',
  llp: 'llp',
  'charity / cic': 'charity',
  charity: 'charity',
  trust: 'trust'
}

/** The workbook's company-status words → how Companies House reports it (null: not a company, or not known). */
export const COMPANY_STATUS: Record<string, string | null> = {
  active: 'active',
  dissolved: 'dissolved',
  'strike-off action': 'strike-off',
  'in liquidation': 'liquidation',
  'in administration': 'administration',
  'not applicable (individual)': null,
  'not applicable': null,
  unknown: null,
  // "Former client" appears in this column but is an engagement status, not a register status.
  'former client': null
}

export const CLIENT_STATUS: Record<string, ClientStatus> = {
  active: 'active',
  prospect: 'prospect',
  onboarding: 'onboarding',
  dormant: 'dormant',
  'former client': 'former_client',
  former: 'former_client',
  ceased: 'ceased',
  dissolved: 'dissolved',
  'review required': 'review_required'
}

export const CONTACT_TYPE: Record<string, ContactRole> = {
  primary: 'contact',
  contact: 'contact',
  director: 'director',
  secretary: 'secretary',
  psc: 'psc',
  shareholder: 'shareholder',
  partner: 'partner',
  member: 'member',
  trustee: 'trustee',
  payroll: 'payroll',
  bookkeeper: 'bookkeeper',
  accountant: 'other',
  other: 'other'
}

/** The registers' status words → whether the period is open, filed, or not needed. */
export const FILING_STATUS: Record<string, PeriodStatus> = {
  'not started': 'open',
  'information requested': 'open',
  'records received': 'open',
  'in progress': 'open',
  'awaiting approval': 'open',
  filed: 'filed',
  submitted: 'filed',
  'not applicable': 'not_needed',
  'dormant accounts': 'open'
}

export const SA_RETURN_STATUS: Record<string, PeriodStatus | 'unknown'> = {
  submitted: 'filed',
  filed: 'filed',
  'not submitted': 'open',
  'not applicable': 'not_needed',
  unknown: 'unknown',
  'in progress': 'open',
  'records awaited': 'open'
}

export const OBLIGATION: Record<string, DeadlineKind> = {
  'confirmation statement': 'confirmation_statement',
  'annual accounts': 'accounts',
  accounts: 'accounts',
  'corporation tax (ct600)': 'ct600',
  ct600: 'ct600',
  'corporation tax payment': 'ct_payment',
  'vat return': 'vat_return',
  vat: 'vat_return',
  'self assessment': 'self_assessment',
  p11d: 'p11d',
  'ae re-declaration': 'pension_redeclaration',
  're-declaration': 'pension_redeclaration',
  'payroll year end': 'payroll_year_end',
  'partnership return': 'partnership_return',
  'trust return': 'trust_return',
  'cis return': 'cis_return',
  other: 'other'
}

export const SEVERITY: Record<string, ImportIssueSeverity> = { high: 'error', medium: 'warning', low: 'info', error: 'error', warning: 'warning', info: 'info' }

export const ISSUE_STATUS: Record<string, IssueStatus> = {
  open: 'open',
  'in progress': 'in_progress',
  resolved: 'resolved',
  closed: 'resolved',
  'accepted risk': 'waived',
  waived: 'waived'
}

/** SVC_* Y/N columns on the Clients sheet → the service keys of this schema. */
export const SERVICE_COLUMNS: ReadonlyArray<[string, string]> = [
  ['SVC_ACCOUNTS', 'accounts'],
  ['SVC_CORP_TAX', 'ct600'],
  ['SVC_CONF_STMT', 'confirmation_statement'],
  ['SVC_VAT', 'vat'],
  ['SVC_PAYROLL', 'payroll'],
  ['SVC_PENSION', 'pension'],
  ['SVC_SELF_ASSESSMENT', 'self_assessment']
]

/**
 * SVC_* cells beyond the Y/N words every yes/no column takes (`yesNo`): a tick,
 * or the words a practice writes for a service that runs or has stopped
 * (07 §23.2 DC-3: "Yes - MTD", a tick and "Active" used to be dropped). Read
 * with punctuation folded to spaces, so "Yes (MTD)" and "Yes – MTD" are one.
 */
export const SERVICE_TICK: Record<string, boolean> = {
  '✓': true,
  '✔': true,
  '☑': true,
  tick: true,
  ticked: true,
  active: true,
  running: true,
  'yes mtd': true,
  '✗': false,
  '✘': false,
  'n/a': false,
  'not applicable': false,
  none: false,
  inactive: false,
  ceased: false,
  stopped: false
}

/** An SVC_* cell the Y/N words don't cover: running, stopped, or undefined when the vocabulary doesn't know it (an unknown_value finding). */
export function serviceTick(raw: string): boolean | undefined {
  return SERVICE_TICK[raw.toLowerCase().replace(/[\s\-–—(),.:;]+/g, ' ').trim()]
}

/** HISTORIC_MODULES tokens: services evidenced only in old sheets (recorded as no longer running). */
export const HISTORIC_MODULE: Record<string, string> = {
  ACCOUNTS: 'accounts',
  CORP_TAX: 'ct600',
  CT: 'ct600',
  CONF_STMT: 'confirmation_statement',
  CS: 'confirmation_statement',
  VAT: 'vat',
  PAYE: 'payroll',
  PAYROLL: 'payroll',
  PENSION: 'pension',
  SELF_ASSESSMENT: 'self_assessment',
  SA: 'self_assessment',
  // The services derived from evidence (C6.3b): listed here, they stay recorded as stopped.
  P11D: 'p11d',
  CIS: 'cis',
  PARTNERSHIP: 'partnership_return',
  PARTNERSHIP_RETURN: 'partnership_return',
  SA800: 'partnership_return',
  TRUST: 'trust_return',
  TRUST_RETURN: 'trust_return',
  SA900: 'trust_return'
}

/** The filing route an agent field names, for a practice with no firm name on record. */
export function filingRoute(token: string): FilingRoute {
  return filingRouteFor()(token)
}

/** A legal form at the end of a name key: `nameKey` has already made "Limited" "ltd" and "L.L.P." "llp". */
const LEGAL_FORM = /(?:^| )(?:ltd|llp|plc)$/

/** A firm's name key with its legal form left out: "Smith & Co", "SMITH AND COMPANY LIMITED" and "Smith and Co LLP" all give "smith and co". */
function firmKeyOf(name: string | null | undefined): string {
  return nameKey(name).replace(LEGAL_FORM, '')
}

/**
 * Reads agent fields for a practice known by `firmNames` (Settings → Firm
 * details: its Firm name and its Trading name): a field that matches one of
 * them by name key, with or without its legal form ("Smith & Co" or "Smith &
 * Co Ltd" for "Smith and Company Limited"), is the practice itself, so "own
 * agent". A blank name adds nothing; with none only `OWN_PRACTICE_WORDS` say
 * "own agent" (C6.10, P7.10b, P7.10f).
 */
export function filingRouteFor(...firmNames: Array<string | null | undefined>): (token: string) => FilingRoute {
  const firmKeys = firmNames.map(firmKeyOf).filter((k) => k !== '')
  return (token) => {
    const t = token.trim().toLowerCase()
    if (OWN_PRACTICE_WORDS.includes(t)) return 'own_agent'
    if (firmKeys.includes(firmKeyOf(token))) return 'own_agent'
    if (t === 'client own gateway' || t === 'client' || t === 'client account') return 'client_account'
    if (t === 'software filing' || t === 'software') return 'software'
    if (t === 'unknown' || t === '') return 'unknown'
    return 'other_agent'
  }
}

export const PAY_FREQUENCY: Record<string, PayrollFrequency> = {
  weekly: 'weekly',
  fortnightly: 'fortnightly',
  '2-weekly': 'fortnightly',
  'four-weekly': 'four_weekly',
  'four weekly': 'four_weekly',
  '4-weekly': 'four_weekly',
  monthly: 'monthly',
  quarterly: 'quarterly',
  annually: 'annually',
  annual: 'annually',
  yearly: 'annually'
}

/** RTI_STATUS words → the scheme's standing and the year's RTI position. */
export const RTI_STATUS: Record<string, { scheme: PayrollStatus; year: RtiStatus }> = {
  active: { scheme: 'running', year: 'submitting' },
  running: { scheme: 'running', year: 'submitting' },
  submitting: { scheme: 'running', year: 'submitting' },
  'nil eps': { scheme: 'running', year: 'nil_eps' },
  nil: { scheme: 'running', year: 'nil_eps' },
  'not started': { scheme: 'not_started', year: 'not_started' },
  dormant: { scheme: 'dormant', year: 'dormant' },
  ceased: { scheme: 'closed', year: 'ceased' },
  closed: { scheme: 'closed', year: 'ceased' }
}

export const DECLARATION_STATUS: Record<string, DeclarationStatus> = {
  made: 'made',
  done: 'made',
  complete: 'made',
  completed: 'made',
  submitted: 'made',
  due: 'due',
  'not yet due': 'not_yet_due',
  'not due': 'not_yet_due',
  'no need yet': 'not_yet_due'
}

export const SA_REGISTER_STATUS: Record<string, SaStatus> = {
  registered: 'registered',
  active: 'registered',
  'to register': 'to_register',
  'not registered': 'to_register',
  dormant: 'dormant',
  ceased: 'ceased',
  deregistered: 'ceased'
}

/** PROVIDER cells that hold a status rather than a pension provider's name. */
export const PROVIDER_STATUS_WORDS = new Set(['DONE', 'NO NEED YET', 'PAYE CEASED', 'N/A', 'NONE', 'TBC'])

/** Boilerplate notes a merge wrote on every row: not worth carrying. */
export const BOILERPLATE_NOTES = new Set(['ct600 and payment dates are calculated from period_end.', 'confirm period end before relying on this date.', '(not populated by the merge)'])

/**
 * SA_CLIENT_TYPE is a semicolon list of drop-down values that drifted into
 * free text ("Rental+Director", "Minicab/ Rental Income", "Self Employed+Paye").
 * Each fragment is classified by keyword; the raw text is kept in the notes.
 * Order matters: "self-employed" must win before "employed".
 */
const INCOME_RULES: ReadonlyArray<[RegExp, IncomeSourceKind, string]> = [
  [/minicab|taxi|private hire/i, 'self_employment', 'Minicab'],
  [/self[\s-]*employ|sole\s*trader/i, 'self_employment', ''],
  [/rent|property|landlord|room relief/i, 'property', ''],
  [/director/i, 'company_director', ''],
  [/partnership/i, 'partnership', ''],
  [/\bcis\b/i, 'cis_subcontractor', ''],
  [/\bpaye\b|employment|\bemployed\b/i, 'employment', ''],
  [/pension/i, 'pension', ''],
  [/dividend|interest|saving|investment/i, 'savings_investments', ''],
  [/foreign|overseas|abroad/i, 'foreign', ''],
  [/capital gain|cgt|disposal/i, 'capital_gains', '']
]

export function classifyIncome(raw: string): Array<{ kind: IncomeSourceKind; detail: string }> {
  const out = new Map<string, { kind: IncomeSourceKind; detail: string }>()
  for (const fragment of raw.split(/[;+/,]/).map((f) => f.trim()).filter(Boolean)) {
    const hit = INCOME_RULES.find(([re]) => re.test(fragment))
    const item = hit ? { kind: hit[1], detail: hit[2] } : { kind: 'other' as const, detail: /^self assessment \(other\)$/i.test(fragment) ? '' : fragment.slice(0, 60) }
    out.set(`${item.kind}|${item.detail}`, item)
  }
  return [...out.values()]
}
