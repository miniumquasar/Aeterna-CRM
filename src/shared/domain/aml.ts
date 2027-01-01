/**
 * The aml domain's vocabularies and the small rules that go with them, for
 * both processes: AML check kinds, risk levels and review dates, ID evidence,
 * screening and due-diligence outcomes, retention, a client's AML standing,
 * the data issue register's statuses, severities and sources, and the words
 * the audit log reads in. Pure, with no channels: the request and response
 * shapes and the channels stay in the contract (src/shared/contracts/aml.ts),
 * which re-exports everything here.
 */
import type { CivilDate } from './dates'
import { addMonths, addYears, compareDates, daysBetween } from './dates'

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

/**
 * What kind of problem an issue is, in words, for the register and the
 * import report alike: 'invalid_identifier' → 'A reference that doesn’t
 * pass its check'. The kinds made from a pattern are read by
 * issueKindLabel(), and anything else reads as its key in words.
 */
export const ISSUE_KIND_LABELS: Record<string, string> = {
  invalid_identifier: 'A reference that doesn’t pass its check',
  invalid_date: 'A date that can’t be read',
  invalid_contact: 'A phone number or email address that can’t be right',
  invalid_value: 'A value that can’t be read',
  unknown_value: 'A value the app doesn’t recognise',
  orphan_row: 'A row that doesn’t join to a client',
  orphan_link: 'A link to a client that isn’t in the workbook',
  duplicate_id: 'The same id on more than one row',
  duplicate_period: 'The same period twice',
  duplicate_identifier: 'The same reference on two rows',
  conflicting_value: 'Two different values for one field',
  multiple_primary: 'More than one primary contact',
  missing_name: 'A contact with no name',
  missing_input: 'Something the rules need is missing',
  code_without_director: 'A personal code with no director named',
  status_in_code_column: 'A status written where a code belongs',
  scheme_without_employees: 'A PAYE scheme open with no employees',
  due_date_differs_from_rule: 'A due date that differs from the statutory rule',
  vat_stagger_unreadable: 'A VAT periods text that gives no stagger',
  vat_stagger_conflict: 'A VAT periods text the VAT period ends contradict',
  service_from_evidence: 'A service switched on from the workbook’s evidence',
  vat_number_historic: 'A VAT number for a VAT service recorded as no longer running',
  reference_value_check: 'An identifier that doesn’t pass its check'
}

/**
 * An issue's kind in words. Besides the kinds listed, three are made from a
 * pattern: the workbook's own issue log ('workbook_<table>',
 * src/main/import/adapters/master-workbook.ts), the firm's references
 * ('firm_<field>_check', src/main/auth/firm.ts) and a client's
 * ('<field>_check', src/main/records/clients/reference-issues.ts).
 */
export function issueKindLabel(kind: string): string {
  if (Object.hasOwn(ISSUE_KIND_LABELS, kind)) return ISSUE_KIND_LABELS[kind]
  if (kind.startsWith('workbook_')) return `From the workbook’s own issue log (${kind.slice('workbook_'.length).replace(/_/g, ' ')})`
  const firm = /^firm_(.+)_check$/.exec(kind)
  if (firm) return `One of the firm’s references that doesn’t pass its check (${wordsFromKey(firm[1])})`
  const field = /^(.+)_check$/.exec(kind)
  if (field) return `A reference that doesn’t pass its check (${wordsFromKey(field[1])})`
  return wordsFromKey(kind, true)
}

/** The views the Data issues screen offers. */
export const ISSUE_VIEWS = ['open', 'all', 'resolved', 'waived'] as const
export type IssueView = (typeof ISSUE_VIEWS)[number]

export const ISSUE_VIEW_LABELS: Record<IssueView, string> = { open: 'Open', all: 'Everything', resolved: 'Resolved', waived: 'Waived' }

/** The order issues sort in by severity: what needs fixing first. */
export const ISSUE_SEVERITY_RANK: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 }

/**
 * The record an issue concerns, as the issues table shows it: the field
 * (first letter capitalised) over the record it belongs to, or the record
 * alone; null when neither is known.
 */
export function issueRecordLines(fieldLabel: string | null, entityLabel: string | null): { main: string; sub: string | null } | null {
  if (fieldLabel) return { main: fieldLabel.charAt(0).toUpperCase() + fieldLabel.slice(1), sub: entityLabel || null }
  if (entityLabel) return { main: entityLabel, sub: null }
  return null
}

/** What the app says once `changed` issues were set to `status` (0: they already were). */
export function issueStatusChangedMessage(status: IssueStatus, changed: number): string {
  if (changed === 0) return 'Nothing to change: they were already so'
  const word = status === 'open' ? 'reopened' : status === 'waived' ? 'waived' : `marked ${ISSUE_STATUS_LABELS[status].toLowerCase()}`
  return `${changed === 1 ? '1 issue' : `${changed} issues`} ${word}`
}

/**
 * The label of the fact that says who last changed an issue's status and
 * when, as the issue dialog shows it: Resolved, Waived, Picked up (in
 * progress) or Reopened.
 */
export function issueStatusChangeLabel(status: IssueStatus): string {
  if (status === 'resolved') return 'Resolved'
  if (status === 'waived') return 'Waived'
  if (status === 'in_progress') return 'Picked up'
  return 'Reopened'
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
  failed_sign_ins: 'failed sign-ins',
  client_file: 'client file',
  file_folder: 'client folder',
  file_location: 'client folders’ place',
  file_tag: 'tag for client files',
  sub_folder: 'folder',
  size_bytes: 'size in bytes',
  already_held_folders: 'already held folders',
  pc: 'PC'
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
  createfirstpartner: 'first partner created',
  generate: 'made by the app',
  restoreclientfolders: 'client folders put back',
  // Client folders and files (block 11B): what follows the area may name what was changed as well.
  'location.choose': 'place chosen',
  'location.connect': 'PC connected',
  'location.adopt': 'place confirmed',
  'location.startagain': 'started again in a new place',
  'folder.record': 'folder named',
  'folder.make': 'folder made',
  'folder.adopt': 'folder taken as found',
  'folder.handover': 'folder taken over from the enquiry',
  'folder.follow': 'folder renamed outside the app',
  'folder.find': 'folder found again',
  'folders.make': 'folders made',
  'tag.save': 'tag saved',
  'tag.remove': 'tag removed',
  'tags.set': 'tags changed',
  move: 'moved',
  seal: 'sealed',
  unseal: 'unsealed',
  forget: 'record removed',
  // Enquiries and the review list (block 11C).
  log: 'logged on',
  changeentry: 'entry changed',
  removeentry: 'entry removed',
  convert: 'made a client',
  erase: 'erased',
  remember: 'sender remembered',
  block: 'sender blocked',
  dismiss: 'dismissed',
  forgetsender: 'sender forgotten',
  deleteoverdue: 'deleted when their time was up',
  filetoclient: 'attached to a client',
  filetoenquiry: 'attached to an enquiry',
  // Group reminders (block 11E).
  start: 'started',
  pause: 'paused',
  resume: 'gone on with',
  stop: 'stopped',
  done: 'done with',
  tryagain: 'tried again',
  savepace: 'pace changed',
  settakes: 'changed for a client',
  // Onboarding a client (block 11G).
  setstep: 'step settled or opened again',
  addfiles: 'files put on a step',
  removefile: 'file taken off a step',
  asked: 'client asked',
  end: 'ended',
  savesettings: 'settings changed',
  // Proposals and letters (block 11H).
  write: 'written',
  change: 'changed',
  make: 'made',
  // Mailboxes at Microsoft 365 (block 11I).
  signinagain: 'signed in to again'
}

/** The areas the actions start with, in words. */
const AREA_WORDS: Record<string, string> = {
  clients: 'Clients',
  client_services: 'Services',
  client_contacts: 'Contacts',
  deadlines: 'Deadlines',
  hmrc: 'HMRC submissions',
  onboarding: 'Onboarding gaps',
  clientOnboarding: 'Onboarding',
  letters: 'Proposals and letters',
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
  files: 'Client files',
  enquiries: 'Enquiries',
  intake: 'Enquiries and messages',
  messages: 'Review list',
  groupMessages: 'Group reminders',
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
