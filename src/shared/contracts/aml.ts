/**
 * AML checks, the data issue register and the audit log. Owned by the aml
 * domain (docs/DOMAINS.md).
 *
 *   AML       Customer due diligence per client: who was checked, how, the
 *             risk level and why, enhanced due diligence for high risk, the
 *             ID evidence (its number sealed), PEP and sanctions screening,
 *             and when the next review falls due. Each check is kept; the
 *             latest one gives the client's standing. Records are kept
 *             five years after the relationship ends, and only a partner
 *             deletes one, after that.
 *   Issues    Everything in the data that needs a person's look, raised by
 *             the other domains (src/main/access/issues.ts) and worked
 *             through here: open, in progress, resolved or waived (with a
 *             reason), each with the record it concerns.
 *   Audit     The hash-chained log of every change (src/main/access/audit.ts),
 *             browsable and filterable, with the fields an entry changed in
 *             words, a CSV export, and the chain check that names entries
 *             changed outside the app.
 *
 * The vocabularies both processes share come first; the request and
 * response shapes and the channels follow.
 */
import type { CivilDate } from '../domain/dates'
import { addMonths, addYears, compareDates, daysBetween } from '../domain/dates'
import type { ClientType, PersonRef } from './clients'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

// ── AML vocabulary ──────────────────────────────────────────────────────────

export const AML_CHECK_KINDS = ['cdd', 'review', 'event'] as const
export type AmlCheckKind = (typeof AML_CHECK_KINDS)[number]

export const AML_CHECK_KIND_LABELS: Record<AmlCheckKind, string> = {
  cdd: 'Customer due diligence',
  review: 'Periodic review',
  event: 'Triggered review'
}

/** When each kind of check is made, for the form's hint. */
export const AML_CHECK_KIND_HINTS: Record<AmlCheckKind, string> = {
  cdd: 'Before work starts: identify and verify the client.',
  review: 'The review that falls due by the risk level.',
  event: 'After a change of ownership, control or activity, or anything unusual.'
}

export const RISK_LEVELS = ['low', 'medium', 'high'] as const
export type RiskLevel = (typeof RISK_LEVELS)[number]

export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = { low: 'Low', medium: 'Medium', high: 'High' }

export const RISK_LEVEL_TONES: Record<RiskLevel, 'success' | 'warning' | 'danger'> = { low: 'success', medium: 'warning', high: 'danger' }

/** How often a client is reviewed, by risk level (months after the check). */
export const REVIEW_MONTHS_BY_RISK: Record<RiskLevel, number> = { low: 36, medium: 24, high: 12 }

/** The review date a check gives: 12 months for high risk, 24 for medium, 36 for low. */
export function reviewDateFor(checkedOn: CivilDate, risk: RiskLevel): CivilDate {
  return addMonths(checkedOn, REVIEW_MONTHS_BY_RISK[risk])
}

export const ID_EVIDENCE_TYPES = ['passport', 'driving_licence', 'national_id', 'biometric_residence_permit', 'birth_certificate', 'company_documents', 'electronic', 'other'] as const
export type IdEvidenceType = (typeof ID_EVIDENCE_TYPES)[number]

export const ID_EVIDENCE_LABELS: Record<IdEvidenceType, string> = {
  passport: 'Passport',
  driving_licence: 'Driving licence',
  national_id: 'National identity card',
  biometric_residence_permit: 'Biometric residence permit',
  birth_certificate: 'Birth certificate',
  company_documents: 'Company documents',
  electronic: 'Electronic identity check',
  other: 'Other'
}

/** Evidence that carries an expiry date. */
export const ID_EVIDENCE_EXPIRES = new Set<IdEvidenceType>(['passport', 'driving_licence', 'national_id', 'biometric_residence_permit'])

export const VERIFICATION_METHODS = ['in_person', 'certified_copy', 'electronic', 'video_call', 'other'] as const
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number]

export const VERIFICATION_METHOD_LABELS: Record<VerificationMethod, string> = {
  in_person: 'Original seen in person',
  certified_copy: 'Certified copy',
  electronic: 'Electronic check',
  video_call: 'Video call',
  other: 'Other'
}

export const PEP_OUTCOMES = ['not_checked', 'clear', 'pep', 'associate'] as const
export type PepOutcome = (typeof PEP_OUTCOMES)[number]

export const PEP_OUTCOME_LABELS: Record<PepOutcome, string> = {
  not_checked: 'Not screened',
  clear: 'Clear',
  pep: 'Politically exposed person',
  associate: 'Family member or close associate of a PEP'
}

export const SANCTIONS_OUTCOMES = ['not_checked', 'clear', 'potential_match', 'match'] as const
export type SanctionsOutcome = (typeof SANCTIONS_OUTCOMES)[number]

export const SANCTIONS_OUTCOME_LABELS: Record<SanctionsOutcome, string> = {
  not_checked: 'Not screened',
  clear: 'Clear',
  potential_match: 'Potential match, being looked into',
  match: 'Match'
}

/** A screening outcome that calls for enhanced due diligence. */
export const SCREENING_NEEDS_EDD = (pep: PepOutcome, sanctions: SanctionsOutcome): boolean => pep === 'pep' || pep === 'associate' || sanctions === 'match' || sanctions === 'potential_match'

export const CDD_OUTCOMES = ['verified', 'conditions', 'pending', 'not_verified'] as const
export type CddOutcome = (typeof CDD_OUTCOMES)[number]

export const CDD_OUTCOME_LABELS: Record<CddOutcome, string> = {
  verified: 'Verified',
  conditions: 'Verified with conditions',
  pending: 'Awaiting evidence',
  not_verified: 'Not verified'
}

export const CDD_OUTCOME_TONES: Record<CddOutcome, 'success' | 'warning' | 'info' | 'danger'> = {
  verified: 'success',
  conditions: 'warning',
  pending: 'info',
  not_verified: 'danger'
}

/** A check that counts as customer due diligence done (for onboarding gaps and the standing). */
export const CDD_SATISFIED = new Set<CddOutcome>(['verified', 'conditions'])

/** How long AML records are kept after the relationship ends. */
export const AML_RETENTION_YEARS = 5

/** The day the retention period ends, from the day the relationship ended. */
export function retentionEndsOn(relationshipEndedOn: CivilDate): CivilDate {
  return addYears(relationshipEndedOn, AML_RETENTION_YEARS)
}

/** A review falling due within this many days is "due soon". */
export const REVIEW_SOON_DAYS = 30

/** A client's AML standing, from its latest check. */
export const AML_STATES = ['overdue', 'due_soon', 'none', 'not_verified', 'pending', 'in_date', 'retained'] as const
export type AmlState = (typeof AML_STATES)[number]

export const AML_STATE_LABELS: Record<AmlState, string> = {
  none: 'No check yet',
  pending: 'Awaiting evidence',
  not_verified: 'Not verified',
  overdue: 'Review overdue',
  due_soon: 'Review due soon',
  in_date: 'In date',
  retained: 'Kept on file'
}

export const AML_STATE_TONES: Record<AmlState, 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'> = {
  none: 'warning',
  pending: 'info',
  not_verified: 'danger',
  overdue: 'danger',
  due_soon: 'warning',
  in_date: 'success',
  retained: 'neutral'
}

/**
 * The standing a latest check gives, on `today`. A client the practice no
 * longer acts for is "kept on file"; without a check, "no check yet".
 */
export function amlStateFor(latest: { outcome: CddOutcome; reviewDueOn: CivilDate } | null, today: CivilDate, noLonger = false): AmlState {
  if (noLonger) return 'retained'
  if (!latest) return 'none'
  if (latest.outcome === 'pending') return 'pending'
  if (latest.outcome === 'not_verified') return 'not_verified'
  const days = daysBetween(today, latest.reviewDueOn)
  if (days < 0) return 'overdue'
  if (days <= REVIEW_SOON_DAYS) return 'due_soon'
  return 'in_date'
}

/** The review date in words: 'Overdue by 12 days', 'Due in 5 days', 'Due today'. */
export function reviewDueWords(reviewDueOn: CivilDate, today: CivilDate): string {
  const days = daysBetween(today, reviewDueOn)
  if (days === 0) return 'Due today'
  if (days === -1) return 'Overdue by 1 day'
  if (days < 0) return `Overdue by ${(-days).toLocaleString('en-GB')} days`
  if (days === 1) return 'Due tomorrow'
  if (days <= 60) return `Due in ${days} days`
  const months = Math.round(days / 30.4)
  return `Due in ${months === 1 ? '1 month' : `${months} months`}`
}

/** True when the ID evidence has run out on `today`. */
export const idExpiredOn = (idExpiresOn: CivilDate | null, today: CivilDate): boolean => idExpiresOn !== null && compareDates(idExpiresOn, today) < 0

/** The filters the practice-wide AML list offers. */
export const AML_LIST_FILTERS = ['all', 'due', 'overdue', 'none', 'high', 'not_verified'] as const
export type AmlListFilter = (typeof AML_LIST_FILTERS)[number]

export const AML_LIST_FILTER_LABELS: Record<AmlListFilter, string> = {
  all: 'Everyone',
  due: 'Review due',
  overdue: 'Overdue',
  none: 'No check yet',
  high: 'High risk',
  not_verified: 'Not verified'
}

// ── AML shapes ──────────────────────────────────────────────────────────────

export interface AmlClient {
  id: number
  code: string
  name: string
  type: ClientType
  /** 'Former client', 'Ceased', 'Dissolved', or null for a current client. */
  noLonger: string | null
}

export interface AmlCheck {
  id: number
  client: AmlClient
  kind: AmlCheckKind
  kindLabel: string
  checkedOn: CivilDate
  riskLevel: RiskLevel
  /** Why that level. */
  riskReasons: string | null
  /** Enhanced due diligence done (required for high risk). */
  eddDone: boolean
  /** What the enhanced due diligence consisted of. */
  eddNotes: string | null
  sourceOfFunds: string | null
  sourceOfWealth: string | null
  idType: IdEvidenceType | null
  idTypeLabel: string | null
  /** The document number is held sealed; aml.reveal shows it (and records that). */
  idNumber: { set: boolean }
  idExpiresOn: CivilDate | null
  /** The evidence has run out. */
  idExpired: boolean
  verificationMethod: VerificationMethod | null
  /** The electronic check provider's reference. */
  electronicCheckRef: string | null
  pepOutcome: PepOutcome
  sanctionsOutcome: SanctionsOutcome
  outcome: CddOutcome
  outcomeLabel: string
  reviewDueOn: CivilDate
  notes: string | null
  /** Who carried out the check. */
  checkedBy: PersonRef | null
  /** This is the client's latest check (the one that gives its standing). */
  latest: boolean
  createdAt: string
  updatedAt: string
  updatedBy: string | null
  can: { edit: boolean; delete: boolean }
}

export interface AmlCheckInput {
  clientId: number
  kind: AmlCheckKind
  checkedOn: CivilDate
  riskLevel: RiskLevel
  riskReasons?: string | null
  eddDone?: boolean
  eddNotes?: string | null
  sourceOfFunds?: string | null
  sourceOfWealth?: string | null
  idType?: IdEvidenceType | null
  /** The document number: undefined keeps the one held, null removes it, text replaces it. */
  idNumber?: string | null
  idExpiresOn?: CivilDate | null
  verificationMethod?: VerificationMethod | null
  electronicCheckRef?: string | null
  pepOutcome?: PepOutcome
  sanctionsOutcome?: SanctionsOutcome
  outcome: CddOutcome
  /** Left out: worked out from the risk level. */
  reviewDueOn?: CivilDate | null
  notes?: string | null
  /** Who carried it out (default: the person saving). */
  checkedById?: number | null
}

export type SaveAmlCheckInput = { id?: undefined; values: AmlCheckInput } | { id: number; values: Partial<Omit<AmlCheckInput, 'clientId'>> }

export interface AmlSaveResult {
  check: AmlCheck
  /** Said after saving, when there is more to say. */
  note: string | null
}

export interface AmlStanding {
  state: AmlState
  label: string
  riskLevel: RiskLevel | null
  reviewDueOn: CivilDate | null
  /** Days from today to the review date: below zero when overdue. */
  daysToReview: number | null
  /** Customer due diligence is satisfied (a verified check). */
  cddDone: boolean
  /** How many checks are on file. */
  checks: number
}

export interface AmlRetention {
  /** The practice no longer acts for the client. */
  noLonger: boolean
  relationshipEndedOn: CivilDate | null
  /** The day the records may be deleted (five years after the relationship ended), or null while the client is current. */
  keepUntil: CivilDate | null
  /** The retention period has passed: a partner may delete the checks. */
  deletable: boolean
}

export interface AmlLatestSummary {
  id: number
  kind: AmlCheckKind
  kindLabel: string
  checkedOn: CivilDate
  outcome: CddOutcome
  outcomeLabel: string
  riskLevel: RiskLevel
  pepOutcome: PepOutcome
  sanctionsOutcome: SanctionsOutcome
  idType: IdEvidenceType | null
  idExpiresOn: CivilDate | null
  idExpired: boolean
  checkedBy: PersonRef | null
}

export interface AmlClientRow {
  client: AmlClient
  assignee: PersonRef | null
  standing: AmlStanding
  latest: AmlLatestSummary | null
  retention: AmlRetention
}

export interface AmlListQuery {
  /** A client's name, trading name or code. */
  search?: string
  /** Default 'all'. */
  filter?: AmlListFilter | null
  risk?: RiskLevel | null
  /** 'me', 'unassigned', or a person's id. */
  assignee?: 'me' | 'unassigned' | number | null
  /** Current clients (default), no-longer clients (records kept on file), or everyone. */
  view?: 'current' | 'no_longer' | 'all'
  /** Default 500, at most 2,000. */
  limit?: number
}

export interface AmlListFacets {
  /** Clients in each state (with the search, risk and assignee applied). */
  states: Record<AmlState, number>
  risks: Record<RiskLevel, number>
  /** Counts for each filter chip (the filter itself left out). */
  filters: Record<AmlListFilter, number>
  people: Array<PersonRef & { count: number }>
  mine: number
  unassigned: number
}

export interface AmlList {
  /** Reviews overdue first, then due soon, then no check, then the rest by name. */
  rows: AmlClientRow[]
  total: number
  facets: AmlListFacets
  today: CivilDate
  canDelete: boolean
}

export interface AmlSummary {
  clients: number
  overdue: number
  dueSoon: number
  noCheck: number
  highRisk: number
  notVerified: number
  today: CivilDate
}

export interface ClientAml {
  client: AmlClient
  assignee: PersonRef | null
  standing: AmlStanding
  /** Newest first. */
  checks: AmlCheck[]
  retention: AmlRetention
  today: CivilDate
  canDelete: boolean
}

export interface AmlRevealResult {
  /** The document number as stored, or null when none is held. */
  value: string | null
}

// ── Data issues ─────────────────────────────────────────────────────────────

export const ISSUE_STATUSES = ['open', 'in_progress', 'resolved', 'waived'] as const
export type IssueStatus = (typeof ISSUE_STATUSES)[number]

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  waived: 'Waived'
}

export const ISSUE_STATUS_TONES: Record<IssueStatus, 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'> = {
  open: 'warning',
  in_progress: 'info',
  resolved: 'success',
  waived: 'neutral'
}

export const ISSUE_SEVERITIES = ['error', 'warning', 'info'] as const
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number]

export const ISSUE_SEVERITY_LABELS: Record<IssueSeverity, string> = { error: 'Needs fixing', warning: 'Needs a look', info: 'For information' }

export const ISSUE_SEVERITY_TONES: Record<IssueSeverity, 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'> = { error: 'danger', warning: 'warning', info: 'info' }

/** Where issues come from, in words. Anything else reads as its key with spaces. */
export const ISSUE_SOURCE_LABELS: Record<string, string> = {
  reference_check: 'Reference checks',
  import: 'Workbook import',
  migration: 'Database upgrade',
  onboarding: 'Onboarding',
  aml: 'AML',
  companies_house: 'Companies House'
}

export const issueSourceLabel = (source: string): string => ISSUE_SOURCE_LABELS[source] ?? wordsFromKey(source, true)

/** The views the Data issues screen offers. */
export const ISSUE_VIEWS = ['open', 'all', 'resolved', 'waived'] as const
export type IssueView = (typeof ISSUE_VIEWS)[number]

export const ISSUE_VIEW_LABELS: Record<IssueView, string> = { open: 'Open', all: 'Everything', resolved: 'Resolved', waived: 'Waived' }

/** Where to put an issue right: a route and its parameters, with the button's words. */
export interface IssueTarget {
  route: string
  params: Record<string, string | number>
  label: string
}

export interface DataIssue {
  id: number
  status: IssueStatus
  severity: IssueSeverity
  source: string
  sourceLabel: string
  kind: string
  title: string
  detail: string | null
  client: { id: number; code: string; name: string } | null
  /** The record it concerns, as stored: 'client', 'payroll_scheme', 'firm'. */
  entity: string | null
  entityLabel: string | null
  entityId: string | null
  /** The field, as stored ('utr') and in words ('UTR'). */
  field: string | null
  fieldLabel: string | null
  note: string | null
  firstSeenAt: string
  lastSeenAt: string
  /** Who last changed its status, and when. */
  statusBy: PersonRef | null
  statusAt: string | null
  resolvedAt: string | null
  waivedReason: string | null
  target: IssueTarget | null
}

export interface IssueListQuery {
  /** 'open' (default: open and in progress), 'all', 'resolved' or 'waived'. */
  view?: IssueView
  status?: IssueStatus | null
  severity?: IssueSeverity | null
  source?: string | null
  clientId?: number | null
  /** Words in the title, detail, note, client or field. */
  search?: string
  /** Default 500, at most 2,000. */
  limit?: number
}

export interface IssueFacets {
  /** Issues in each status (with the search, severity, source and client applied). */
  status: Record<IssueStatus, number>
  /** Open and in-progress issues by severity. */
  severity: Record<IssueSeverity, number>
  sources: Array<{ source: string; label: string; count: number }>
}

export interface IssueList {
  /** Most serious first, then newest. */
  rows: DataIssue[]
  total: number
  facets: IssueFacets
}

export interface IssueSummary {
  open: number
  inProgress: number
  /** Open or in progress and marked error. */
  needFixing: number
  waived: number
  /** Resolved in the last 30 days. */
  resolvedRecently: number
}

export interface IssueStatusInput {
  ids: number[]
  status: IssueStatus
  /** Why it isn't a problem (required when waiving). */
  reason?: string | null
}

export interface IssueStatusResult {
  changed: number
  /** The issues as they stand now. */
  issues: DataIssue[]
}

export interface IssueNoteInput {
  id: number
  note: string | null
}

// ── The audit log ───────────────────────────────────────────────────────────

export interface AuditActor {
  kind: 'user' | 'system'
  id: number | null
  name: string
}

export interface AuditChangedField {
  field: string
  /** In words: 'VAT number', 'date the relationship ended'. */
  label: string
  before: unknown
  after: unknown
}

export interface AuditEntry {
  id: number
  at: string
  actor: AuditActor
  /** Who, in words: a name, 'AETERNA CRM', 'Companies House check'. */
  who: string
  action: string
  /** 'Clients · changed'. */
  actionLabel: string
  entity: string
  /** 'HMRC submission'. */
  entityLabel: string
  entityId: string | null
  client: { id: number; code: string; name: string } | null
  summary: string | null
  /** The fields whose value differs before and after (at most 40). */
  changed: AuditChangedField[]
  before: unknown
  after: unknown
  /** The values were shortened to fit on screen. */
  truncated: boolean
}

export interface AuditQuery {
  /** On or after this day, and on or before this day (UK dates). */
  from?: CivilDate | null
  to?: CivilDate | null
  /** A person's id, or 'system' for the app's own changes. */
  actor?: number | 'system' | null
  action?: string | null
  entity?: string | null
  clientId?: number | null
  /** Words in the summary, the record's id or the values. */
  search?: string
  /** Entries before this id (the page after the last). */
  beforeId?: number | null
  /** Default 100, at most 500. */
  limit?: number
}

export interface AuditPage {
  /** Newest first. */
  entries: AuditEntry[]
  /** Everything the filters match, before paging. */
  total: number
  /** Pass as beforeId for the next page, or null at the end. */
  nextBeforeId: number | null
  /** Everyone who appears in the log, with how often. */
  people: Array<PersonRef & { count: number }>
  /** The app's own entries. */
  systemEntries: number
  actions: Array<{ action: string; label: string; count: number }>
  entities: Array<{ entity: string; label: string; count: number }>
}

export type AuditChainReason = 'changed' | 'missing_before' | 'reordered' | 'missing_at_end' | 'added_outside'

export interface AuditChainReport {
  ok: boolean
  entries: number
  checkedAt: string
  /** The newest entry the app wrote, with a short fingerprint of the chain to write down elsewhere. */
  head: { id: number; at: string; fingerprint: string } | null
  problem: { firstBadId: number; reason: AuditChainReason; message: string } | null
  /** How long the check took. */
  ms: number
}

export interface AuditExportResult {
  /** False when the person cancelled the save dialog. */
  saved: boolean
  path: string | null
  entries: number
}

// ── Words ───────────────────────────────────────────────────────────────────

/** Abbreviations kept in capitals when a stored name is turned into words. */
const CAPITALS = new Set(['vat', 'utr', 'paye', 'ni', 'ct', 'aml', 'id', 'hmrc', 'ch', 'cis', 'edd', 'pep', 'mtd', 'sa', 'p11d', 'eori', 'ico', 'pi', 'llp', 'psc', 'uk', 'url', 'cdd', 'pdf', 'csv', 'ct600', 'sa800', 'sa900'])

/** Words whose stored name says something else. */
const FIELD_WORDS: Record<string, string> = {
  nino_enc: 'NI number',
  nino: 'NI number',
  ch_auth_code_enc: 'Companies House authentication code',
  ch_auth_code: 'Companies House authentication code',
  ch_personal_code: 'Companies House personal code',
  id_number_enc: 'ID document number',
  id_number: 'ID document number',
  id_type: 'ID evidence',
  id_expires_on: 'ID expiry date',
  edd_done: 'enhanced due diligence done',
  edd_notes: 'enhanced due diligence notes',
  accounts_office_ref: 'Accounts Office reference',
  paye_ref: 'PAYE reference',
  paye_reference: 'PAYE reference',
  ct_utr: 'Corporation Tax UTR',
  utr: 'UTR',
  vat_number: 'VAT number',
  vat_stagger: 'VAT periods',
  vat_scheme: 'VAT scheme',
  mtd_vat: 'MTD for VAT',
  year_end_month: 'year end month',
  year_end_day: 'year end day',
  assigned_to: 'looked after by',
  partner_id: 'partner',
  relationship_ended_on: 'date the relationship ended',
  engagement_letter_on: 'engagement letter date',
  fee_pence: 'fee',
  amount_pence: 'amount',
  submitted_by: 'submitted by',
  checked_by: 'checked by',
  done_by: 'closed by',
  assignee_id: 'assignee',
  client_id: 'client',
  deadline_id: 'deadline',
  review_due_on: 'review date',
  checked_on: 'date checked',
  risk_level: 'risk level',
  risk_reasons: 'risk reasons',
  pep_outcome: 'PEP screening',
  sanctions_outcome: 'sanctions screening',
  source_of_funds: 'source of funds',
  source_of_wealth: 'source of wealth',
  electronic_check_ref: 'electronic check reference',
  verification_method: 'how it was verified',
  waived_reason: 'reason waived',
  status_by: 'status changed by',
  dedupe_key: 'key',
  address_line1: 'address line 1',
  address_line2: 'address line 2',
  date_of_birth: 'date of birth',
  is_primary: 'primary contact',
  company_number: 'company number',
  company_status: 'Companies House status',
  incorporation_date: 'incorporation date',
  trading_name: 'trading name',
  legacy_ref: 'reference in the old system',
  must_change_password: 'must change password',
  failed_sign_ins: 'failed sign-ins'
}

/**
 * A stored name in words: 'vat_number' → 'VAT number', 'amount_pence' →
 * 'amount', 'reviewDueOn' → 'review date'. Lower case, to sit in a list,
 * unless it starts with an abbreviation; `sentence` capitalises the first
 * letter instead.
 */
export function wordsFromKey(key: string, sentence = false): string {
  const snake = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .toLowerCase()
  const known = FIELD_WORDS[snake]
  let words: string
  if (known) words = known
  else {
    const parts = snake.split('_').filter(Boolean)
    const trimmed = parts.length > 1 && (parts[parts.length - 1] === 'pence' || parts[parts.length - 1] === 'enc') ? parts.slice(0, -1) : parts
    words = trimmed.map((p) => (CAPITALS.has(p) ? p.toUpperCase() : p)).join(' ')
  }
  if (!words) return key
  if (sentence) return words.charAt(0).toUpperCase() + words.slice(1)
  return words
}

/** A field name as it reads in an audit entry's list of changes. */
export const fieldWords = (field: string): string => wordsFromKey(field)

/** A record kind in words: 'hmrc_submission' → 'HMRC submission', 'client_contact' → 'Client contact'. */
export const entityWords = (entity: string | null | undefined): string => (entity ? wordsFromKey(entity, true) : '')

/** Verbs the actions end with, in words. */
const VERB_WORDS: Record<string, string> = {
  create: 'added',
  add: 'added',
  quickadd: 'added',
  import: 'imported',
  paste: 'added',
  update: 'changed',
  save: 'saved',
  edit: 'changed',
  delete: 'deleted',
  remove: 'removed',
  reveal: 'looked at',
  assign: 'assigned',
  setstatus: 'status changed',
  setrole: 'role changed',
  setaccess: 'access changed',
  setnote: 'note changed',
  setcode: 'code changed',
  markfiled: 'marked filed',
  marknotneeded: 'marked not needed',
  reopen: 'reopened',
  recheck: 'rechecked',
  mark: 'marked',
  unmark: 'unmarked',
  invite: 'invited',
  renewinvite: 'invite renewed',
  cancelinvite: 'invite cancelled',
  acceptinvite: 'invite accepted',
  unlock: 'unlocked',
  resetpassword: 'password reset',
  changepassword: 'password changed',
  exportcsv: 'exported as CSV',
  export: 'exported',
  print: 'printed',
  savepdf: 'saved as PDF',
  restore: 'restored',
  enter: 'entered',
  finish: 'finished',
  verify: 'verified',
  createfirstpartner: 'first partner created'
}

/** The areas the actions start with, in words. */
const AREA_WORDS: Record<string, string> = {
  clients: 'Clients',
  client_services: 'Services',
  client_contacts: 'Contacts',
  deadlines: 'Deadlines',
  hmrc: 'HMRC submissions',
  onboarding: 'Onboarding gaps',
  aml: 'AML',
  issues: 'Data issues',
  audit: 'Audit log',
  people: 'People',
  auth: 'Sign-in',
  setup: 'Setup',
  firm: 'Firm',
  licence: 'Licence',
  backup: 'Backups',
  recovery: 'Recovery sheet',
  vault: 'Vault',
  settings: 'Settings',
  appearance: 'Appearance',
  tasks: 'Tasks',
  work: 'Work',
  wip: 'Work in progress',
  invoices: 'Invoices',
  receipts: 'Receipts',
  billing: 'Billing',
  comms: 'Communications',
  communications: 'Communications',
  documents: 'Documents',
  templates: 'Templates',
  email: 'Email',
  references: 'References',
  practice: 'Practice details',
  import: 'Import',
  insights: 'Insights',
  notifications: 'Notifications',
  risk: 'Risk',
  forecast: 'Forecast',
  reports: 'Reports',
  security: 'Security',
  ch: 'Companies House',
  companies_house: 'Companies House',
  ai: 'Assistant',
  assistant: 'Assistant',
  system: 'System'
}

/** An action in words: 'clients.update' → 'Clients · changed', 'deadlines.markFiled' → 'Deadlines · marked filed'. */
export function actionWords(action: string): string {
  const dot = action.indexOf('.')
  const area = dot === -1 ? action : action.slice(0, dot)
  const verb = dot === -1 ? '' : action.slice(dot + 1)
  const areaWords = AREA_WORDS[area] ?? wordsFromKey(area, true)
  if (!verb) return areaWords
  const verbWords = VERB_WORDS[verb.toLowerCase()] ?? wordsFromKey(verb)
  return `${areaWords} · ${verbWords}`
}

/**
 * Who an entry says did it, in words: a person's name, or the app itself
 * ('AETERNA CRM', 'Companies House check'); an entry with no name at all
 * was made before anyone signed in.
 */
export function auditWho(actor: { kind: 'user' | 'system'; name: string | null }): string {
  if (actor.kind === 'system') return actor.name && actor.name.trim() ? actor.name : 'The app'
  return actor.name && actor.name.trim() ? actor.name : 'Nobody signed in'
}

/** 'A1B2 C3D4 E5F6 A7B8': enough of the chain's value to write down and compare later. */
export const fingerprintOf = (hash: string): string =>
  hash
    .slice(0, 16)
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, '$1 ')

// ── The channels ────────────────────────────────────────────────────────────

export interface AmlContract {
  /** The practice-wide AML list: every client with its standing, reviews due first. */
  'aml.list': ChannelSpec<AmlListQuery, AmlList>
  /** Figures for Home and the tab's tiles. */
  'aml.summary': ChannelSpec<void, AmlSummary>
  /** One client's standing and every check on file. */
  'aml.forClient': ChannelSpec<{ clientId: number }, ClientAml>
  'aml.get': ChannelSpec<{ id: number }, AmlCheck>
  /** Records a check, or changes one. A high-risk check needs enhanced due diligence done, with what was done. */
  'aml.save': ChannelSpec<SaveAmlCheckInput, AmlSaveResult>
  /** Partners only, and only once the retention period has passed. */
  'aml.delete': ChannelSpec<{ id: number }, void>
  /** Shows the sealed ID document number; recorded in the audit log. */
  'aml.reveal': ChannelSpec<{ id: number }, AmlRevealResult>

  'issues.list': ChannelSpec<IssueListQuery, IssueList>
  'issues.summary': ChannelSpec<void, IssueSummary>
  'issues.get': ChannelSpec<{ id: number }, DataIssue>
  /** Open, in progress, resolved or waived (with a reason), one or many at once. */
  'issues.setStatus': ChannelSpec<IssueStatusInput, IssueStatusResult>
  'issues.setNote': ChannelSpec<IssueNoteInput, DataIssue>

  /** A page of the audit log, newest first, with the filters' choices. Managers and partners. */
  'audit.list': ChannelSpec<AuditQuery, AuditPage>
  /** Runs the hash chain from the first entry and names any entry changed, removed or added outside the app. */
  'audit.check': ChannelSpec<void, AuditChainReport>
  /** Saves every matching entry as a CSV file where the person chooses; the export itself is recorded. */
  'audit.exportCsv': ChannelSpec<AuditQuery, AuditExportResult>
}

export const amlChannels = {
  'aml.list': { kind: 'read' },
  'aml.summary': { kind: 'read' },
  'aml.forClient': { kind: 'read' },
  'aml.get': { kind: 'read' },
  'aml.save': { kind: 'write' },
  'aml.delete': { kind: 'write' },
  'aml.reveal': { kind: 'write', allowWhenReadOnly: true },

  'issues.list': { kind: 'read' },
  'issues.summary': { kind: 'read' },
  'issues.get': { kind: 'read' },
  'issues.setStatus': { kind: 'write' },
  'issues.setNote': { kind: 'write' },

  'audit.list': { kind: 'read' },
  'audit.check': { kind: 'read' },
  'audit.exportCsv': { kind: 'write', allowWhenReadOnly: true }
} as const satisfies ChannelTable<AmlContract>
