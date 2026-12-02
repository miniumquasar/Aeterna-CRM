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
 * The vocabularies both processes share (check kinds, risk levels,
 * outcomes, standings, issue statuses) and the small rules that go with
 * them, with the words the audit log reads in, live in
 * src/shared/domain/aml.ts, and importers take them from there; this file
 * passes on their types and holds the request and response shapes and the
 * channels.
 */
import type { CivilDate } from '../domain/dates'
import type {
  AmlCheckKind,
  AmlListFilter,
  AmlState,
  CddOutcome,
  IdEvidenceType,
  IssueSeverity,
  IssueStatus,
  IssueView,
  PepOutcome,
  RiskLevel,
  SanctionsOutcome,
  VerificationMethod
} from '../domain/aml'
import type { ClientType, PersonRef } from './clients'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

export type * from '../domain/aml'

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

/** Where to put an issue right: a route and its parameters, with the button's words. */
export interface IssueTarget {
  route: string
  /**
   * The route's parameters. On the client file ('clientFile'): `clientId`,
   * `tab` (the tab the record lives on) and, for a finding the import raised
   * whose workbook row is traced through import_links to a CRM row still on
   * that client, `recordId`: that row's id in its own table (the deadline,
   * the contact, the PAYE scheme, the pension scheme, the Self Assessment
   * registration or the client), for the tab to open the record. A finding
   * that can't be traced gives the tab alone.
   */
  params: Record<string, string | number>
  label: string
}

export interface DataIssue {
  id: number
  status: IssueStatus
  severity: IssueSeverity
  source: string
  sourceLabel: string
  /** What kind of problem, as stored ('conflicting_value', 'utr_check') and in words (issueKindLabel). */
  kind: string
  kindLabel: string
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
  /**
   * A choose-a-value issue's two values (07 §9 row 5), for the dialog to show
   * and to offer the other in one step (`issues.applyValue`); null (or
   * absent) on every other issue, and on one about a sealed value (the NI
   * number, the authentication code), which is put right on the client file.
   */
  values?: IssueValues | null
}

/**
 * The two values of a choose-a-value issue, from `data_issues.params_json`:
 * for `conflicting_value` (`choice: 'other'`), the value kept and the one
 * the source gave that was set aside, each as the field holds it; for
 * `due_date_differs_from_rule` (`choice: 'rule'`), the workbook's due date,
 * which was kept, and the statutory rule's.
 */
export type IssueValues = { choice: 'other'; kept: string; other: string } | { choice: 'rule'; workbook: CivilDate; rule: CivilDate }

export interface IssueListQuery {
  /** 'open' (default: open and in progress), 'all', 'resolved' or 'waived'. */
  view?: IssueView
  status?: IssueStatus | null
  severity?: IssueSeverity | null
  source?: string | null
  /** One kind of problem, as stored ('conflicting_value', 'workbook_clients'). */
  kind?: string | null
  clientId?: number | null
  /** Words in the title, detail, note, client or field. */
  search?: string
  /** Default 500, at most 2,000. */
  limit?: number
}

/** A kind of problem, in words, with how many issues are of that kind. */
export interface IssueKindCount {
  kind: string
  label: string
  count: number
}

export interface IssueFacets {
  /** Issues in each status (with the search, severity, source, kind and client applied). */
  status: Record<IssueStatus, number>
  /** Open and in-progress issues by severity. */
  severity: Record<IssueSeverity, number>
  sources: Array<{ source: string; label: string; count: number }>
  /**
   * The kinds among the issues the view (or status) shows, most first, with
   * the search, severity, source and client applied and the kind filter
   * itself left out, so that another kind can be chosen. The chosen kind is
   * always listed, at 0 when the view shows none of it.
   */
  kinds: IssueKindCount[]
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
  /** Open and in-progress issues by where they came from and their kind, most first. */
  byKind: Array<IssueKindCount & { source: string }>
}

/**
 * Which issues a status change is for: the ticked ones by id (at most
 * 1,000), or every issue the register's filters match (at most 5,000; the
 * query's limit is not used), each still checked against what the person
 * may see.
 */
export type IssueSelection = { ids: number[]; query?: undefined } | { query: IssueListQuery; ids?: undefined }

export type IssueStatusInput = IssueSelection & {
  status: IssueStatus
  /** Why it isn't a problem (required when waiving, except for a preview). */
  reason?: string | null
  /** Count the issues only: nothing is changed or recorded. */
  preview?: true
}

export interface IssueStatusResult {
  /** How many issues the selection holds: the ids given, or the issues the filters match. */
  matched: number
  /** How many changed status (with preview, how many would). */
  changed: number
  /** The issues as they stand now, for a selection by id; none for a query or a preview (the list is read again). */
  issues: DataIssue[]
}

export interface IssueNoteInput {
  id: number
  note: string | null
}

/**
 * The value a choose-a-value issue applies in one step (07 §9 row 5):
 * `other`, for a `conflicting_value` issue, writes the value the source gave
 * that was set aside in place of the one kept; `rule`, for a
 * `due_date_differs_from_rule` issue, makes the deadline due on the
 * statutory rule's date instead of the workbook's.
 */
export const ISSUE_VALUE_CHOICES = ['other', 'rule'] as const
export type IssueValueChoice = (typeof ISSUE_VALUE_CHOICES)[number]

/**
 * Applies the other value of a choose-a-value issue and resolves it. Only an
 * issue whose two values are on file can (`data_issues.params_json`): one
 * about a sealed value (the NI number, the authentication code) is put right
 * on the client file. The change is written by the domain that owns the
 * record (clients, or compliance for a due date) and audited there too.
 */
export interface IssueApplyValueInput {
  id: number
  choice: IssueValueChoice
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

export type AuditChainReason = 'changed' | 'missing_before' | 'reordered' | 'missing_at_end' | 'added_outside' | 'unkeyed' | 'key_unavailable'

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
  /** Open, in progress, resolved or waived (with a reason): the ticked issues, or every issue matching the filters, counted first with preview. */
  'issues.setStatus': ChannelSpec<IssueStatusInput, IssueStatusResult>
  'issues.setNote': ChannelSpec<IssueNoteInput, DataIssue>
  /**
   * Puts a choose-a-value issue right in one step and resolves it: `other`
   * writes the value set aside (a conflicting value), `rule` makes the
   * deadline due on the statutory rule's date (a manager's change). Refused
   * conflict when the issue doesn't hold its two values.
   */
  'issues.applyValue': ChannelSpec<IssueApplyValueInput, DataIssue>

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
  'issues.applyValue': { kind: 'write' },

  'audit.list': { kind: 'read' },
  'audit.check': { kind: 'read' },
  'audit.exportCsv': { kind: 'write', allowWhenReadOnly: true }
} as const satisfies ChannelTable<AmlContract>
