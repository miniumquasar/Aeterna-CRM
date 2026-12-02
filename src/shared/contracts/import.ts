/**
 * Workbook import and the data explorer. Owned by the import domain
 * (docs/DOMAINS.md).
 *
 *   Import      the practice's master workbook (14 sheets keyed by CLIENT_ID)
 *               read into every register through a dry run first: nothing is
 *               written until a partner has seen the report and pressed
 *               Import, and then exactly the plan that was previewed (its
 *               fingerprint) goes in, all or none. A re-import changes
 *               nothing and keeps CRM edits; the latest import can be undone
 *               unless a row it wrote has been edited since.
 *   Passwords   the workbook's Credentials sheet is loaded into the vault
 *               through the references domain's loader, after the clients'
 *               permission; passwords go nowhere else and are never shown.
 *   Data        every register, by domain, searchable and sortable, driven
 *               by the data dictionary (import-dictionary.ts).
 *
 * The dictionary (every table, its domain and how each column is shown) is
 * in import-dictionary.ts; the request and response shapes and the channels
 * are here.
 */
import type { CivilDate } from '../domain/dates'
import type { DeadlineKind } from '../domain/deadlines'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { PersonRef } from './clients'
import type { VaultStatus, WorkbookLoginLoadResult, WorkbookLoginPreview } from './references'

export type { RegisterTreatment, DictionaryDomainKey } from './import-dictionary'

// ── The file ────────────────────────────────────────────────────────────────

/**
 * A file chosen through the main process. The renderer never sees a path:
 * it holds a token that expires after IMPORT_TOKEN_MINUTES.
 */
export interface ImportFileToken {
  token: string
  fileName: string
  size: number
  /** The adapter that recognised the file, or null when none does. */
  adapter: { id: string; label: string } | null
  /** The sheets found in the workbook, for the message when it isn't recognised. */
  sheets: string[]
}

export const IMPORT_TOKEN_MINUTES = 30

// ── The dry run's report ────────────────────────────────────────────────────

export interface ImportTableStats {
  /** Rows that would be added. */
  insert: number
  /** Rows already here (from an earlier import) whose source values changed. */
  update: number
  /** Rows already here and the same. */
  unchanged: number
  /** Rows already here (typed in by hand) matched for the first time: only their blank fields are filled. */
  link: number
  /** Values that differ between here and the workbook, where the value here is kept. */
  conflicts: number
}

export type ImportIssueSeverity = 'error' | 'warning' | 'info'

export const IMPORT_SEVERITY_LABELS: Record<ImportIssueSeverity, string> = { error: 'Needs fixing', warning: 'Worth a look', info: 'For information' }

export interface ImportIssueGroup {
  /** The kind, as stored on the data issue ('invalid_identifier'). */
  kind: string
  label: string
  severity: ImportIssueSeverity
  count: number
  /** Up to three, each 'CLIENT_ID: what'. */
  examples: string[]
}

export interface ImportConflict {
  table: string
  tableLabel: string
  /** The source's own key for the row (its CLIENT_ID, CONTACT_ID…). */
  key: string
  column: string
  columnLabel: string
  /** The value here, or null when blank; '(sealed)' for a sealed value. */
  crm: string | null
  source: string | null
}

export interface ImportDueDateStat {
  kind: DeadlineKind
  label: string
  /** Due dates the workbook left blank, worked out from the statutory rule. */
  rule: number
  sourceMatchesRule: number
  sourceDiffersFromRule: number
  /** The workbook gave a date and no rule applies (no period end to work from). */
  sourceOnly: number
  none: number
}

export interface ImportExclusion {
  what: string
  count: number
  reason: string
  /** Where and how the data comes in later, when it does (P3.111a); absent for data left out for good. */
  later?: string
}

export interface ImportInsight {
  title: string
  count: number
  detail: string
}

export interface ImportClientMatching {
  /** Matched to the row an earlier import wrote. */
  linked: number
  /** Matched by the workbook id kept on the client record. */
  legacyRef: number
  companyNumber: number
  utr: number
  name: number
  new: number
}

/**
 * What a partner chose to leave out of an import (07 §5, OD-22): clients by
 * the workbook's CLIENT_ID, and optional sheets by name (never one the
 * workbook must have). Each list is sorted and without repeats.
 */
export interface ImportOmission {
  clientKeys: string[]
  sheets: string[]
}

/** The omission as a request names it: either list may be left off. */
export interface ImportOmissionRequest {
  clientKeys?: string[]
  sheets?: string[]
}

/** What the import leaves out on purpose, and what leaving those clients out also leaves out, per table. */
export interface ImportLeftOut extends ImportOmission {
  cascade: Array<{ table: string; label: string; count: number }>
}

export interface ImportReport {
  adapter: { id: string; label: string; version: string }
  sourceSystem: string
  file: { name: string; sha256: string; size: number }
  generatedAt: string
  /** The practice's calendar day the plan was made for. */
  today: CivilDate
  rulesVersion: string
  /** SHA-256 over every planned operation: the commit must give it back. */
  fingerprint: string
  totals: ImportTableStats & { issues: number }
  tables: Array<{ table: string; label: string; stats: ImportTableStats }>
  clientMatching: ImportClientMatching
  issues: { bySeverity: Record<ImportIssueSeverity, number>; byKind: ImportIssueGroup[] }
  dueDates: ImportDueDateStat[]
  /** The first 200. */
  conflicts: ImportConflict[]
  excluded: ImportExclusion[]
  insights: ImportInsight[]
  warnings: string[]
  /** Names in the workbook's ASSIGNED_TO column: matched to people who can sign in, or not. */
  people: { matched: string[]; unknown: string[] }
  /** The clients and sheets left out on purpose (empty lists when nothing is). */
  leftOut: ImportLeftOut
}

/** A client the preview offers to leave out (07 §5): one with an issue that needs fixing, or one it already leaves out. */
export interface ImportLeaveOutClient {
  /** The workbook's CLIENT_ID. */
  key: string
  /** As the workbook names the client; null when it has no client by that CLIENT_ID. */
  name: string | null
  /** Its open or in-progress issues that need fixing (severity `error`). */
  needsFixing: number
}

/**
 * What a preview offers to leave out (07 §5, OD-22): the optional sheets the
 * workbook has, in its order, and the clients with an issue that needs
 * fixing, by CLIENT_ID. What the preview already leaves out stays listed, so
 * it can be brought back in.
 */
export interface ImportLeaveOutChoices {
  sheets: string[]
  clients: ImportLeaveOutClient[]
}

export interface ImportPreview {
  token: string
  fingerprint: string
  report: ImportReport
  /** The report as Markdown, for saving and passing on. */
  markdown: string
  /** What may be left out of the import, for the Import screen's Leave out… panel; not part of the report. */
  canLeaveOut: ImportLeaveOutChoices
}

// ── Imports made ────────────────────────────────────────────────────────────

export type ImportBatchStatus = 'committed' | 'undone'

// ── Held rows (07 §7) ───────────────────────────────────────────────────────

/** What an `import_held_rows` row holds back: an unmatched email address, or a login whose client is unknown (never its password). */
export type HeldRowKind = 'email' | 'login'

/** A held row's state: the sealed value exists only while it is `held`. */
export type HeldRowStatus = 'held' | 'attributed' | 'discarded' | 'expired'

/** The kinds and states, in the order the screen shows them. */
export const HELD_ROW_KINDS = ['email', 'login'] as const satisfies readonly HeldRowKind[]
export const HELD_ROW_STATUSES = ['held', 'attributed', 'discarded', 'expired'] as const satisfies readonly HeldRowStatus[]

/**
 * How many days after the import a held email address or login is kept for
 * a partner to attach or discard (OD-20: 90, then automatic deletion, no
 * per-row extension; 07 §7.4). The one number the projector dates a held row
 * with and the screen states; the `import.heldExpiry` job deletes the value
 * of a row still held once that date has passed.
 */
export const HELD_RETENTION_DAYS = 90

/** The logins the last passwords preview waits on (07 §4.2's *Logins waiting* tile), never a value. */
export interface HeldLoginsWaiting {
  /** Rows waiting for their client's permission to be recorded. */
  needsPermission: number
  /** Rows whose CLIENT_ID names no client the import knows. */
  noClient: number
  /** Rows waiting because storing government sign-ins is switched off. */
  switchOff: number
}

/** The open periods kept as history (07 §4.2's *Historic periods* tile): how many, on how many clients. */
export interface HeldHistoric {
  periods: number
  clients: number
}

/** What the import holds back, in counts (07 §7.3, `import.heldSummary`). */
export interface HeldSummary {
  /** How many rows of each kind are in each state. */
  counts: Record<HeldRowKind, Record<HeldRowStatus, number>>
  /** The soonest day a held row's value is deleted (07 §7.4), or null when nothing is held. */
  nextExpiry: CivilDate | null
  /** From the last passwords preview, while a chosen file holds one; null otherwise. */
  loginsWaiting: HeldLoginsWaiting | null
  /** The periods the workbook listed with no outcome, kept as history on each client's file (07 §6), and how many clients they belong to. */
  historic: HeldHistoric
}

/** Which held rows to list: one kind, optionally one state, optionally a search. */
export interface HeldListQuery {
  kind: HeldRowKind
  status?: HeldRowStatus | null
  /** Matches where the row came from, the workbook's CLIENT_ID and an email address's domain; nothing else. */
  search?: string | null
}

/** One held row as the screen lists it: never the value, only its masked form. */
export interface HeldRow {
  id: number
  kind: HeldRowKind
  /** Where in the workbook: "Email_Directory row 212 (EM-0457)". */
  sourceRef: string
  /** The workbook's CLIENT_ID as written; not a key. */
  clientRef: string | null
  /** MATCH_STATUS as written. */
  matchWords: string | null
  status: HeldRowStatus
  /** The day the value is deleted while the row is held. */
  expiresOn: CivilDate
  resolvedAt: string | null
  resolvedBy: PersonRef | null
  /** Masked in the main process ('j•••@example.org'; 'ab•••' for a user ID); null when the row no longer holds a value or it can't be opened. */
  masked: string | null
}

/**
 * What the password dialog asks to do before a held value is shown, by the
 * row's kind (07 §4.4): named both by `import.revealHeld`'s refusal and by the
 * screen that asks, so the two can't drift (as REAUTH_ACTIONS, P2.25).
 */
export const HELD_REVEAL_ACTIONS = { email: 'show a held email address', login: 'show a held user ID' } as const satisfies Record<HeldRowKind, string>

/** Which held row to show in clear (`import.revealHeld`, 07 §4.4). */
export interface HeldRevealInput {
  id: number
}

/** A held email row in clear: the address, the name on record and the workbook's other words for that row. */
export interface HeldEmailValue {
  kind: 'email'
  address: string | null
  nameOnRecord: string | null
  /** MATCHED_TO, ACTION and SOURCE as written. */
  matchedTo: string | null
  action: string | null
  source: string | null
  notes: string | null
}

/** A held login row in clear: the user ID and what the workbook says beside it, never a password (none is held). */
export interface HeldLoginValue {
  kind: 'login'
  platform: string | null
  loginId: string | null
  lastVerified: CivilDate | null
  notes: string | null
}

export type HeldValue = HeldEmailValue | HeldLoginValue

/** One held row shown in clear to a partner, the look recorded in the audit log without the value (07 §4.4, §7.5). */
export interface HeldReveal {
  id: number
  /** "Email_Directory row 212 (EM-0457)". */
  sourceRef: string
  value: HeldValue
}

/** Which held row to attach to which client (`import.attributeHeld`, 07 §7.3); for an email address, the contact's name when it isn't the name on record. */
export interface HeldAttributeInput {
  id: number
  clientId: number
  /** The new contact's name instead of the name on record. An email row only; a login ignores it. */
  name?: string | null
}

/** What an attribution did: the row is attached to the client, its value deleted. */
export interface HeldAttribution {
  id: number
  /** "Email_Directory row 212 (EM-0457)". */
  sourceRef: string
  clientId: number
  /** The contact that holds the address now; null for a login. */
  contactId: number | null
  /** True when the client already had a contact with the address, so none was added. */
  contactReused: boolean
}

/** The most held rows one discard takes (`import.discardHeld`, 07 §7.3). */
export const HELD_DISCARD_MAX = 5_000

/** Which held rows to discard (`import.discardHeld`, 07 §7.3): 1 to HELD_DISCARD_MAX ids, each counted once. */
export interface HeldDiscardInput {
  ids: number[]
}

/** What a discard did: the rows still held are discarded and their values deleted; the others are left as they were. */
export interface HeldDiscardResult {
  /** Rows that were held and are now discarded, their values deleted. */
  discarded: number
  /** Ids skipped: rows already attached, discarded or expired, or no longer there. */
  skipped: number
}

export interface ImportBatch {
  id: number
  fileName: string
  fileSha256: string
  fileSize: number
  adapterLabel: string
  status: ImportBatchStatus
  committedAt: string
  committedBy: PersonRef | null
  undoneAt: string | null
  undoneBy: PersonRef | null
  totals: ImportTableStats
  clientMatching: ImportClientMatching | null
  /** What the import left out on purpose, as its batch recorded it (07 §5): empty lists when nothing was, or for an import made before that was recorded. */
  omitted: ImportLeftOut
  /** The most recent import still in place, which a partner can undo. */
  canUndo: boolean
}

export interface ImportCommitResult {
  batchId: number
  totals: ImportTableStats
  clientMatching: ImportClientMatching
  /** Deadlines worked out by compliance for the clients written. */
  deadlines: { clients: number; added: number }
  /** What the import left out on purpose, as its batch recorded it (07 §5): empty lists when nothing was. */
  omitted: ImportLeftOut
}

export interface ImportUndoResult {
  batchId: number
  /** Rows put back as they were (added rows removed, changed values restored). */
  reverted: number
}

export interface ImportStatus {
  /** Any import still in place. */
  imported: boolean
  latest: ImportBatch | null
  batches: ImportBatch[]
  /** Clients on file now, and how many of them came from an import. */
  clients: { total: number; imported: number }
  can: {
    /** Choose a file and see the report (partners; the main process refuses everyone else, OD-4 (b)). */
    preview: boolean
    /** Press Import and Undo (partners). */
    commit: boolean
  }
}

export interface ImportSaveReportResult {
  /** False when the person cancelled the save dialog. */
  saved: boolean
  path: string | null
}

// ── The workbook's passwords ────────────────────────────────────────────────

export interface ImportPasswordsPreview {
  token: string
  /** The Credentials sheet's rows as the references domain plans them (never a password). */
  preview: WorkbookLoginPreview
  vault: VaultStatus
  /** Rows the sheet holds that name no client the import knows (not matched by CLIENT_ID). */
  unmatchedClientIds: string[]
}

// ── The data explorer ───────────────────────────────────────────────────────

export type RegisterValue = string | number | null

export interface RegisterColumn {
  name: string
  label: string
  /** How to show it: as is, masked to its last two characters, money in pence, a date, an instant, yes/no, or 'sealed' (held, never shown). */
  treatment: 'shown' | 'masked' | 'money' | 'date' | 'instant' | 'bool' | 'sealed'
  /** True when the column can be sorted and searched. */
  sortable: boolean
}

export interface RegisterCatalogueTable {
  table: string
  label: string
  grain: string
  description: string
  /** Rows the person may see. */
  rows: number
  clientLinked: boolean
}

export interface RegisterCatalogueDomain {
  key: string
  label: string
  description: string
  tables: RegisterCatalogueTable[]
}

export interface RegisterCatalogue {
  domains: RegisterCatalogueDomain[]
  /** Every described table, including those the person may not browse, for the dictionary view. */
  described: number
}

export interface RegisterQuery {
  table: string
  clientId?: number | null
  search?: string | null
  sort?: { column: string; direction: 'asc' | 'desc' } | null
  offset?: number
  limit?: number
}

export const REGISTER_PAGE_SIZE = 100
export const REGISTER_MAX_PAGE_SIZE = 500

export interface RegisterPage {
  table: string
  label: string
  grain: string
  description: string
  columns: RegisterColumn[]
  rows: RegisterValue[][]
  total: number
  offset: number
  limit: number
  /** The column that names the client (its id), when the table is kept per client, so a cell can open the client. */
  clientColumn: string | null
  /** The client the page is filtered to, when it is. */
  client: { id: number; code: string; name: string } | null
}

// ── Channels ────────────────────────────────────────────────────────────────

export interface ImportContract {
  'import.status': ChannelSpec<void, ImportStatus>
  /** Opens the file dialog in the main process; the renderer gets a token, never a path. Null when cancelled. */
  'import.chooseFile': ChannelSpec<void, ImportFileToken | null>
  /** `omit` leaves clients and optional sheets out; the commit replays the preview's set. */
  'import.preview': ChannelSpec<{ token: string; omit?: ImportOmissionRequest }, ImportPreview>
  /** An `omit` other than the preview's is refused `conflict`. */
  'import.commit': ChannelSpec<{ token: string; fingerprint: string; omit?: ImportOmissionRequest }, ImportCommitResult>
  'import.undo': ChannelSpec<{ batchId: number }, ImportUndoResult>
  'import.saveReport': ChannelSpec<{ token: string }, ImportSaveReportResult>
  'import.previewPasswords': ChannelSpec<{ token: string }, ImportPasswordsPreview>
  'import.loadPasswords': ChannelSpec<{ token: string; fingerprint: string }, WorkbookLoginLoadResult>
  /** Partners only (OD-19): what the import held back, in counts, with the last passwords preview's logins waiting (07 §7.3). */
  'import.heldSummary': ChannelSpec<void, HeldSummary>
  /** Partners only: the held rows of one kind, each value masked in the main process, never in clear. */
  'import.heldList': ChannelSpec<HeldListQuery, HeldRow[]>
  /**
   * Partners only, after a recent password (OD-23): one held row in clear, the
   * look recorded in the audit log without the value (07 §4.4, §7.5). Without
   * a proof it refuses `forbidden`, field `reauth`, before anything is opened.
   * Open while read-only, as a look (07 §10).
   */
  'import.revealHeld': ChannelSpec<HeldRevealInput, HeldReveal>
  /**
   * Partners only, on a client they may work on: one held row attached to that
   * client (07 §7.3). An email address becomes the client's contact (or the
   * contact that already holds it); a login takes only the client. The row
   * keeps no value, and the attachment is recorded without it (§7.5).
   */
  'import.attributeHeld': ChannelSpec<HeldAttributeInput, HeldAttribution>
  /**
   * Partners only: 1 to HELD_DISCARD_MAX held rows discarded, each value
   * deleted (07 §7.3); rows no longer held are skipped and counted. One audit
   * entry per row plus a summary with the counts, never a value (§7.5).
   * Open while read-only: deleting held personal data never waits for a licence (§10).
   */
  'import.discardHeld': ChannelSpec<HeldDiscardInput, HeldDiscardResult>

  'data.catalogue': ChannelSpec<void, RegisterCatalogue>
  'data.rows': ChannelSpec<RegisterQuery, RegisterPage>
}

export const importChannels = {
  'import.status': { kind: 'read' },
  // Choosing a file changes nothing stored.
  'import.chooseFile': { kind: 'read' },
  'import.preview': { kind: 'read' },
  'import.commit': { kind: 'write' },
  'import.undo': { kind: 'write' },
  // An export: saving the report works while the licence has run out.
  'import.saveReport': { kind: 'write', allowWhenReadOnly: true },
  'import.previewPasswords': { kind: 'read' },
  'import.loadPasswords': { kind: 'write' },
  'import.heldSummary': { kind: 'read' },
  'import.heldList': { kind: 'read' },
  // A look, audited, like clients.reveal: it works while the licence has run out (07 §10; 01_PRD.md §6.3).
  'import.revealHeld': { kind: 'write', allowWhenReadOnly: true },
  // Refused while read-only (07 §10): it adds a contact to a client.
  'import.attributeHeld': { kind: 'write' },
  // Deleting held personal data works with a lapsed licence, as vault.withdrawConsent does (07 §7.3, §10).
  'import.discardHeld': { kind: 'write', allowWhenReadOnly: true },

  'data.catalogue': { kind: 'read' },
  'data.rows': { kind: 'read' }
} as const satisfies ChannelTable<ImportContract>
