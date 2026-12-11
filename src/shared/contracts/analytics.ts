/**
 * Risk, forecast, reports and the security overview.
 * Owned by the analytics domain (docs/DOMAINS.md).
 *
 *   risk.report        every live client the person may see, scored out of
 *                      100 from reasons that can each be checked and opened
 *   risk.exportCsv     the same list as a CSV file (an export: allowed read-only)
 *   forecast.get       the months ahead: deadlines, tasks, work in progress,
 *                      billing expected and money received and falling due
 *   reports.practice   the practice report's figures
 *   reports.exportPdf  the practice report as a PDF naming the licensed firm
 *   security.overview  what protects the data, what needs a look first
 *   security.signIns   the sign-in history
 */
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { CivilDate } from '../domain/dates'
import type { Role } from '../domain/roles'
import type { AuditChainReport } from './aml'
import type { ClientType, PersonRef } from './clients'
import type { DeadlineKind } from './compliance'

// ── Risk ────────────────────────────────────────────────────────────────────

export const RISK_BANDS = ['high', 'medium', 'low', 'clear'] as const
export type RiskBand = (typeof RISK_BANDS)[number]

export const RISK_BAND_LABELS: Record<RiskBand, string> = { high: 'High', medium: 'Medium', low: 'Low', clear: 'Nothing found' }
export const RISK_BAND_TONES: Record<RiskBand, 'danger' | 'warning' | 'info' | 'success'> = { high: 'danger', medium: 'warning', low: 'info', clear: 'success' }

// The thresholds and the band a score falls in (RISK_THRESHOLDS, riskBandFor)
// are in src/shared/domain/risk.ts.

/**
 * The points each reason carries: the only set. The built-in sources use
 * them, and so does every source another domain registers (Companies House,
 * authorisations), so a client's score reads the same whoever found the
 * reason.
 */
export const RISK_POINTS = {
  overdueFirst: 15,
  overdueMore: 5,
  overdueCap: 35,
  overdueLong: 10,
  strikeOff: 35,
  companyStatus: 30,
  chAccountsOverdue: 15,
  chConfirmationOverdue: 10,
  chInsolvency: 10,
  chNotFound: 5,
  feesOverdue: 10,
  feesLong: 6,
  amlMissing: 8,
  amlIncomplete: 6,
  amlReview: 6,
  highRisk: 8,
  engagementLetter: 5,
  noAuthorisation: 3,
  authorisationExpired: 6,
  authorisationExpiring: 3,
  issueError: 3,
  issueWarning: 1,
  issuesCap: 8
} as const

/** Where a reason is dealt with: a route and its parameters, as the renderer's navigate() takes them. */
export interface RiskTarget {
  route: string
  params?: Record<string, string | number>
  /** What the button says: 'Open the client file'. */
  label: string
}

export interface RiskReason {
  /** Stable across sources ('deadlines', 'aml_missing', 'ch_strike_off'): the filter and the practice-wide gaps key on it. */
  code: string
  points: number
  /** The reason in a sentence: '2 deadlines overdue, the oldest by 120 days'. */
  label: string
  target: RiskTarget | null
  /** Which source found it ('deadlines', 'companiesHouse'). */
  source: string
}

export interface RiskClient {
  id: number
  code: string
  name: string
  type: ClientType
}

export interface ClientRisk {
  client: RiskClient
  assignee: PersonRef | null
  /** 0 to 100. */
  score: number
  band: RiskBand
  /** Highest points first. */
  reasons: RiskReason[]
}

export interface RiskReasonCount {
  code: string
  /** What the reason is called in the filter: 'Overdue deadlines'. */
  label: string
  clients: number
}

/** A reason that applies to nearly every client, best put right once. */
export interface RiskPracticeGap {
  code: string
  clients: number
  /** 'No AML check recorded for 11 of 12 clients.' */
  text: string
  target: RiskTarget
}

export interface RiskReport {
  /** Highest score first, then by name. */
  rows: ClientRisk[]
  counts: Record<RiskBand, number>
  reasons: RiskReasonCount[]
  practiceGaps: RiskPracticeGap[]
  /** People looking after the listed clients, for the filter. */
  people: PersonRef[]
  /** The reason sources that took part ('deadlines', 'fees', …), so the screen can say what is and isn't checked yet. */
  sources: string[]
  scope: 'practice' | 'own'
  today: CivilDate
}

export interface RiskExportResult {
  /** False when the person cancelled the save dialog. */
  saved: boolean
  path: string | null
  clients: number
}

// ── Forecast ────────────────────────────────────────────────────────────────

export const FORECAST_MONTH_CHOICES = [3, 6, 12] as const
export type ForecastMonths = (typeof FORECAST_MONTH_CHOICES)[number]

/** Whose work: everyone the person may see, their own, nobody's yet, or one person by id ('person:4'). */
export type ForecastWhose = 'everyone' | 'mine' | 'unassigned' | `person:${number}`

export interface ForecastQuery {
  whose?: ForecastWhose
  months?: ForecastMonths
}

export interface ForecastMonth {
  /** '2026-10' */
  key: string
  /** 'Oct 2026' */
  label: string
}

export interface ForecastKindRow {
  kind: DeadlineKind
  label: string
  overdue: number
  byMonth: number[]
  total: number
}

export interface ForecastPersonRow {
  person: PersonRef | null
  overdue: number
  byMonth: number[]
  total: number
}

export interface ForecastWipPerson {
  person: PersonRef | null
  entries: number
  pence: number
  /** The oldest unbilled entry's date. */
  oldest: CivilDate | null
}

export type ForecastNoteCode = 'unassigned' | 'no_fees' | 'unscheduled_fees' | 'no_invoices'

export interface Forecast {
  today: CivilDate
  scope: 'practice' | 'own'
  whose: ForecastWhose
  months: ForecastMonth[]
  workload: {
    overdue: number
    oldestOverdueDays: number
    byMonth: number[]
    byKind: ForecastKindRow[]
    byPerson: ForecastPersonRow[]
    busiest: { key: string; label: string; count: number } | null
    tasks: { open: number; overdue: number; byMonth: number[]; undated: number }
    wip: { unbilledPence: number; entries: number; clients: number; oldest: CivilDate | null; byPerson: ForecastWipPerson[] }
  }
  fees: {
    /** What recurring fees come to in a year (one-off fees left out). */
    annualPence: number
    byMonth: number[]
    /** One-off fees falling in the months shown. */
    oneOffPence: number
    clientsWithFees: number
    clientsWithout: number
    /** Fees with no date to place them from, spread evenly over the year. */
    spreadEvenly: number
    /** One-off fees with no date, which can't be placed. */
    unscheduled: number
  }
  cash: {
    owedPence: number
    overduePence: number
    creditPence: number
    /** What open invoices still owe, by the month they fall due. */
    expectedByMonth: number[]
    /** Owed on invoices with no due date. */
    undatedPence: number
    /** Money received in each of the past months, oldest first, this month last. */
    received: Array<ForecastMonth & { pence: number }>
    invoices: number
  }
  /** Everyone work can be shown for (managers and partners). */
  people: PersonRef[]
  notes: Array<{ code: ForecastNoteCode; text: string }>
}

// ── The practice report ─────────────────────────────────────────────────────

export interface ReportCount {
  key: string
  label: string
  count: number
}

export interface PracticeReport {
  today: CivilDate
  scope: 'practice' | 'own'
  /** The practice's name (Settings → Firm), or the licence holder's. */
  practice: string
  /** The firm the licence names, or null on the trial. */
  licensedTo: string | null
  preparedFor: string
  clients: {
    /** Clients the practice acts for now. */
    live: number
    noLonger: number
    byStatus: ReportCount[]
    byType: ReportCount[]
  }
  deadlines: {
    overdue: number
    within30: number
    within90: number
    byKind: Array<{ kind: DeadlineKind; label: string; overdue: number; within30: number; within90: number }>
  }
  money: {
    invoicedPence: number
    receivedPence: number
    owedPence: number
    overduePence: number
    creditPence: number
    unbilledWipPence: number
    aged: Array<{ key: string; label: string; pence: number }>
    clientsOwing: number
    topOwing: Array<{ client: RiskClient; owedPence: number; overduePence: number }>
  }
  work: {
    openTasks: number
    overdueTasks: number
    unbilledEntries: number
  }
  compliance: {
    amlNoCheck: number
    amlReviewOverdue: number
    amlHighRisk: number
    openIssues: number
    issuesNeedFixing: number
    onboardingGaps: number
    clientsWithGaps: number
  }
}

export interface ReportExportResult {
  /** False when the person cancelled the save dialog. */
  saved: boolean
  path: string | null
}

// ── Security ────────────────────────────────────────────────────────────────

export type SecurityTone = 'ok' | 'attention' | 'problem' | 'off'

export const SECURITY_TONE_WORDS: Record<SecurityTone, string> = { ok: 'In order', attention: 'Needs a look', problem: 'Needs attention now', off: 'Not in use' }

export interface SecurityTile {
  tone: SecurityTone
  /** One or two sentences. */
  text: string
}

export interface SecurityVaultTile extends SecurityTile {
  /** False until the vault is set up on this copy. */
  setUp: boolean
  unlocked: boolean
  locksAt: string | null
  logins: number
  /** Logins to follow up: with no user ID, or no password stored. */
  noUserId: number
  noPassword: number
}

export interface SecurityPeople {
  total: number
  partners: number
  managers: number
  staff: number
  accessOff: number
  /** Paused after wrong passwords. */
  locked: number
  /** Still to choose their own password. */
  temporaryPasswords: number
  /** No password yet, so they can't sign in. */
  noPassword: number
  invites: number
  signedInNow: number
}

export interface SecurityOverview {
  /** What needs a look, in a sentence: 'One thing needs attention now: the recovery sheet.' */
  attention: string
  worst: SecurityTone
  database: SecurityTile & { freeBytes: number | null }
  /**
   * Whether FileVault is on (P9.76e, OD-142; M-026 with M-024's advice): on a
   * Mac only, so it is absent on Windows. Advice only; it never blocks.
   */
  disk?: SecurityTile
  licence: SecurityTile & { state: string | null; validUntil: CivilDate | null; licensedTo: string | null }
  /** Partners and managers. */
  backups: (SecurityTile & { lastBackupAt: string | null; nextDue: string | null; count: number }) | null
  recovery: (SecurityTile & { needed: boolean; fingerprint: string | null; canPrint: boolean }) | null
  vault: SecurityVaultTile | null
  audit: (SecurityTile & { report: AuditChainReport }) | null
  you: {
    /** Your last sign-in before this one. */
    lastSignIn: string | null
    failed30Days: number
    idleMinutes: number
  }
  signIns: { last30Days: number; failed30Days: number; lastFailedAt: string | null }
  people: SecurityPeople | null
  checkedAt: string
}

export const SIGN_IN_DAY_CHOICES = [7, 30, 90, 365] as const

export interface SignInQuery {
  /** 7, 30, 90 or 365. */
  days?: number
  failedOnly?: boolean
  /** A person's id (partners and managers); staff see their own. */
  userId?: number | null
  /** Default 300, at most 1,000. */
  limit?: number
}

export type SignInKind = 'signed_in' | 'wrong_password' | 'unknown_user' | 'locked' | 'access_off' | 'signed_out' | 'idle' | 'window_closed' | 'expired' | 'access_removed' | 'app_restarted'

export interface SignInHistoryEvent {
  /** 'event:12' or 'session:ab12…' */
  id: string
  at: string
  kind: SignInKind
  failed: boolean
  person: PersonRef | null
  /** The username typed, for an attempt that matched nobody. */
  attempted: string | null
  role: Role | null
  /** What happened, in a sentence. */
  text: string
}

export interface SignInHistory {
  events: SignInHistoryEvent[]
  /** People with sign-ins in the period, for the filter. */
  people: PersonRef[]
  /** More events exist than the limit allowed. */
  truncated: boolean
}

// ── The contract ────────────────────────────────────────────────────────────

export interface AnalyticsContract {
  'risk.report': ChannelSpec<void, RiskReport>
  'risk.exportCsv': ChannelSpec<void, RiskExportResult>
  'forecast.get': ChannelSpec<ForecastQuery, Forecast>
  'reports.practice': ChannelSpec<void, PracticeReport>
  'reports.exportPdf': ChannelSpec<void, ReportExportResult>
  'security.overview': ChannelSpec<void, SecurityOverview>
  'security.signIns': ChannelSpec<SignInQuery, SignInHistory>
}

export const analyticsChannels = {
  'risk.report': { kind: 'read' },
  'risk.exportCsv': { kind: 'write', allowWhenReadOnly: true },
  'forecast.get': { kind: 'read' },
  'reports.practice': { kind: 'read' },
  'reports.exportPdf': { kind: 'write', allowWhenReadOnly: true },
  'security.overview': { kind: 'read' },
  'security.signIns': { kind: 'read' }
} as const satisfies ChannelTable<AnalyticsContract>
