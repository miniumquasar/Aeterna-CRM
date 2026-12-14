/**
 * The canonical model: the contract between an import adapter and the engine.
 *
 *   source file ──► adapter.extract() ──► CanonicalBundle ──► project() ──► engine (plan → commit)
 *
 * An adapter knows one source format (the master workbook today). It emits
 * canonical records keyed by the source's own stable ids. The engine knows
 * nothing about formats: it matches, merges, validates, reports and writes.
 * Adding a data source means writing one adapter, never touching the engine
 * or the schema.
 *
 * Rules for adapters:
 *   - `key` must be stable across re-imports of the same source (it becomes
 *     import_links.external_key and makes re-runs idempotent);
 *   - never emit calculated values the app can work out (deadlines from the
 *     rules, ages, completeness): emit the inputs, the app computes;
 *   - never emit a password: passwords are counted in `excluded` and reach
 *     the vault only through the references domain's loader (logins.ts),
 *     and a held login (`heldLogins`) has no field for one;
 *   - a reference is emitted as it was read; the projection checks it with
 *     the shared rules and keeps a failing one as entered, flagged.
 */
import type { CivilDate } from '@shared/domain/dates'
import type { DeadlineKind } from '@shared/domain/deadlines'
import type { ContactRole, DeclarationStatus, FilingRoute, IncomeSourceKind, LinkKind, PayrollFrequency, PayrollStatus, RtiStatus, SaStatus, ClientType } from '@shared/contracts/clients'
import type { ClientStatus } from '@shared/domain/client-status'
import type { ImportExclusion, ImportIssueSeverity } from '@shared/contracts/import'
import type { IssueStatus } from '@shared/contracts/aml'
import type { WorkbookLoginRow } from '@shared/contracts/references'

/** Where a record came from, shown in reports and kept on data issues. */
export interface SourceRef {
  sheet: string
  row: number
  id: string
}

interface Keyed {
  key: string
  source: SourceRef
}

export interface CanonicalClient extends Keyed {
  name: string
  type: ClientType
  /** The practice's own code for the client (REF_CODE), used as the client code when free. */
  code: string | null
  companyNumber: string | null
  incorporated: CivilDate | null
  /** The current accounting reference date, as a full date. */
  yearEnd: CivilDate | null
  /** As Companies House reports it: 'active', 'dissolved', 'liquidation', … or null. */
  companyStatus: string | null
  status: ClientStatus
  utr: string | null
  nino: string | null
  /** Sealed on the client record. */
  authCode: string | null
  vatNumber: string | null
  vatScheme: string | null
  vatStagger: string | null
  mtdVat: boolean | null
  ctUtr: string | null
  payeRef: string | null
  accountsOfficeRef: string | null
  notes: string | null
  services: Array<{ service: string; active: boolean }>
  otherNames: string[]
}

export interface CanonicalContact extends Keyed {
  clientKey: string
  role: ContactRole
  name: string
  position: string | null
  phone: string | null
  email: string | null
  isPrimary: boolean
  /** The Companies House identity-verification personal code. */
  personalCode: string | null
  notes: string | null
}

/** The way a period's status reached the workbook. */
export type PeriodStatus = 'open' | 'filed' | 'not_needed'

export interface CanonicalPeriod extends Keyed {
  clientKey: string
  kind: DeadlineKind
  /** The period's end as the deadlines table keys it: a year end, quarter end, confirmation date or the tax year's end. */
  periodEnd: CivilDate
  periodStart: CivilDate | null
  taxYear: string | null
  /** The due date the workbook gives (may be absent or wrong). */
  sourceDueDate: CivilDate | null
  /** What the rules need beyond the period end. */
  ruleInputs: { incorporated?: CivilDate | null; lastMadeUpTo?: CivilDate | null }
  filedDate: CivilDate | null
  status: PeriodStatus
  /** The workbook's own status words, kept in the note when they don't map. */
  statusText: string | null
  assignedTo: string | null
  /** History the workbook's calendar no longer lists as live work. */
  archived: boolean
  reference: string | null
  notes: string | null
}

export interface CanonicalPayrollScheme extends Keyed {
  clientKey: string
  payeRef: string
  accountsOfficeRef: string | null
  frequency: PayrollFrequency | null
  frequencyText: string | null
  status: PayrollStatus
  payrollContactKey: string | null
  years: Array<{ key: string; taxYear: string; employees: number | null; cisSubcontractors: number | null; rtiStatus: RtiStatus | null; payrollFile: string | null }>
  notes: string | null
}

export interface CanonicalPensionScheme extends Keyed {
  clientKey: string
  letterCode: string | null
  dutiesStart: CivilDate | null
  provider: string | null
  declarationDate: CivilDate | null
  declarationStatus: DeclarationStatus | null
  lastPaymentDate: CivilDate | null
  notes: string | null
}

export interface CanonicalSaRegistration extends Keyed {
  clientKey: string
  utr: string | null
  status: SaStatus
  businessDescription: string | null
  filingRoutes: FilingRoute[]
  firstYearOnFile: string | null
  lastYearOnFile: string | null
  notes: string | null
  incomeSources: Array<{ kind: IncomeSourceKind; detail: string }>
}

export interface CanonicalLink extends Keyed {
  fromClientKey: string
  toClientKey: string
  kind: LinkKind
  basis: string | null
}

export interface CanonicalIssue extends Keyed {
  clientKey: string | null
  severity: ImportIssueSeverity
  /** 'invalid_identifier', 'orphan_row', or 'workbook:<table>' for the source's own log. */
  kind: string
  /** The record it concerns, in the issue register's words ('client', 'client_contact', 'deadline', 'import'). */
  entity: string
  field: string | null
  title: string
  detail: string | null
  status: IssueStatus
  resolvedAt: CivilDate | null
  waivedReason: string | null
  /** The two values a choose-a-value finding offers (07 §9 row 5); absent on every other finding. */
  choice?: CanonicalChoice
}

/**
 * The two values a choose-a-value finding offers, so the register can apply
 * the other in one step (07 §9 row 5). `value`: the source gave one field two
 * values; `kept` is the one the bundle carries (the first read) and `other`
 * the one set aside, each as read, and `record` and `field` name the field in
 * the bundle's own terms. The projection maps them to this schema's table and
 * column, and offers none for a value sealed on the record. `due_date`: the
 * source's due date for a period, which was kept, and the statutory rule's.
 */
export type CanonicalChoice =
  | { of: 'value'; record: 'client'; field: 'utr' | 'nino' | 'authCode' | 'vatNumber' | 'ctUtr' | 'payeRef' | 'accountsOfficeRef'; kept: string; other: string }
  | { of: 'value'; record: 'contact'; field: 'personalCode'; kept: string; other: string }
  | { of: 'value'; record: 'payroll_scheme'; field: 'accountsOfficeRef'; kept: string; other: string }
  | { of: 'due_date'; workbook: CivilDate; rule: CivilDate }

/**
 * An Email_Directory row the workbook did not attribute to a known client,
 * held for triage (07 §7.2) instead of only being counted. Everything personal
 * is in `payload`, which the projection seals (`import_held_rows.payload`).
 */
export interface CanonicalHeldEmail extends Keyed {
  /** `email:<EMAIL_ID>`, the held row's import link key. */
  key: string
  /** The workbook's CLIENT_ID as written; not a key. */
  clientRef: string | null
  /** MATCH_STATUS as written (no personal data). */
  matchWords: string | null
  payload: { address: string | null; nameOnRecord: string | null; matchedTo: string | null; action: string | null; source: string | null; notes: string | null }
}

/**
 * A Credentials row whose CLIENT_ID joins no client, held for triage (07 §7.2).
 * The password is never read into it: the type has no field for one.
 */
export interface CanonicalHeldLogin extends Keyed {
  /** `login:<CRED_ID>`, the held row's import link key. */
  key: string
  /** The workbook's CLIENT_ID as written; not a key. */
  clientRef: string | null
  payload: { platform: string | null; loginId: string | null; lastVerified: CivilDate | null; notes: string | null }
}

export interface CanonicalBundle {
  adapter: { id: string; label: string; version: string }
  /** import_links.source_system: one per logical source, stable across versions. */
  sourceSystem: string
  file: { name: string; sha256: string; size: number }
  clients: CanonicalClient[]
  contacts: CanonicalContact[]
  periods: CanonicalPeriod[]
  payrollSchemes: CanonicalPayrollScheme[]
  pensionSchemes: CanonicalPensionScheme[]
  saRegistrations: CanonicalSaRegistration[]
  links: CanonicalLink[]
  /** The Credentials sheet, for the vault's loader (with passwords, which never go anywhere else). */
  logins: WorkbookLoginRow[]
  /** Email addresses not attributed to a client, held for triage (never written as contacts). */
  heldEmails: CanonicalHeldEmail[]
  /** Logins whose client is unknown, held for triage, without their passwords. */
  heldLogins: CanonicalHeldLogin[]
  /** Issues carried over from the source's own issue log. */
  issues: CanonicalIssue[]
  /** Problems found while reading (bad dates, rows that don't join…). */
  findings: CanonicalIssue[]
  /** Data deliberately not imported, with counts, and where it comes in later if it does. */
  excluded: ImportExclusion[]
  /** Source columns the adapter did not map (should be empty). */
  unmappedColumns: Array<{ sheet: string; column: string }>
  warnings: string[]
}

export interface SourceFile {
  path: string
  name: string
  size: number
  sha256: string
}

export interface AdapterContext {
  /** The practice's calendar day; injected so plans are reproducible. */
  today: CivilDate
  /**
   * The practice's own name from Settings → Firm details, or null/absent when
   * none is recorded. An agent field that names it (by name key) means the
   * practice files for the client itself (07 §24 item 10, C6.10).
   */
  firmName?: string | null
  /**
   * The name the practice trades under (Settings → Firm details → Trading
   * name), or null/absent: an agent field that names it is the practice too
   * (P7.10f).
   */
  firmTradingName?: string | null
}

export interface ImportAdapter {
  id: string
  label: string
  version: string
  extensions: readonly string[]
  /** 0 = not mine, 1 = certain. */
  detect(file: SourceFile): Promise<number>
  /** The sheet names, for the message when the file isn't recognised. */
  sheets(file: SourceFile): Promise<string[]>
  extract(file: SourceFile, ctx: AdapterContext): Promise<CanonicalBundle>
}
