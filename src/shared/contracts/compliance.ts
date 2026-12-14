/**
 * Deadlines, HMRC submissions and onboarding gaps. Owned by the compliance
 * domain.
 *
 * Deadlines are worked out for each current client from its services, year
 * end, VAT periods, incorporation date and registers (PAYE schemes,
 * workplace pensions, the Self Assessment registration), each with the
 * sentence that explains it (src/shared/domain/deadlines.ts), and kept in
 * step whenever those facts change. One open-deadline list serves the whole
 * app, so Home, Deadlines, notifications, the forecast and reports agree.
 *
 * The deadline health check counts, without a name, whether those
 * deadlines are complete and right and, where they aren't, which known
 * cause is behind it (07 §23.4), and whether every client has its latest
 * and next period of each kind, or a stated reason (coverage, 07 §29.7);
 * managers and partners only.
 *
 * Deadlines can also be added, changed and removed by hand (07 §36.6):
 * see AddDeadlineInput and EditDeadlineInput; a client's deadlines can be
 * stopped from a date and the stop undone (07 §36.5): see StopInput; and a
 * client's accounting period can be changed, its deadlines moving with it
 * (07 §36.7): see PeriodPreviewInput.
 *
 * Staff see only their own clients' deadlines, submissions and gaps;
 * managers and partners see everyone's. Only partners delete an HMRC
 * submission (a record the practice must keep).
 */
import type { ClientStatus, ClientType, PersonRef } from './clients'
import type { ChDueDiffers, ChPeriodDiffers, CompaniesHouseNote, PeriodCheck } from '../domain/accounting-periods'
import type { YearEnd } from '../domain/clients'
import type { CivilDate } from '../domain/dates'
import type { DeadlineKind, DeadlineUrgency, HmrcSubmissionKind, PlanFix } from '../domain/deadlines'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

export type { DeadlineKind, DeadlineUrgency, HmrcSubmissionKind, PlanFix } from '../domain/deadlines'

// ── Deadlines ───────────────────────────────────────────────────────────────

export const DEADLINE_STATUSES = ['open', 'filed', 'not_needed'] as const
export type DeadlineStatus = (typeof DEADLINE_STATUSES)[number]

// ── Accounting periods (OD-46 part 5; 07 §36.7; table accounting_periods, 0505) ──

/** A period of account, or a Corporation Tax period only. */
export const ACCOUNTING_PERIOD_SCOPES = ['accounts', 'ct'] as const
export type AccountingPeriodScope = (typeof ACCOUNTING_PERIOD_SCOPES)[number]

/** How a recorded period came about: a s392 notice shortening or extending it, a one-off, the first or final period, or a correction. */
export const ACCOUNTING_PERIOD_CHANGES = ['shortened', 'extended', 'one_off', 'first', 'final', 'correction'] as const
export type AccountingPeriodChange = (typeof ACCOUNTING_PERIOD_CHANGES)[number]

/** Who fixed it: a person, Companies House's period recorded as it is, or a stop (§36.5). */
export const ACCOUNTING_PERIOD_ORIGINS = ['person', 'companies_house', 'stop'] as const
export type AccountingPeriodOrigin = (typeof ACCOUNTING_PERIOD_ORIGINS)[number]

/** A partner's exception to a limit of CA 2006 s392 (more than 18 months; an extension within 5 years). */
export const ACCOUNTING_PERIOD_LIMIT_EXCEPTIONS = ['over_18_months', 'align_group', 'administration', 'secretary_of_state'] as const
export type AccountingPeriodLimitException = (typeof ACCOUNTING_PERIOD_LIMIT_EXCEPTIONS)[number]

/*
 * Changing a client's accounting period (07 §36.7, C15.29; who may, OD-53
 * and §30.7): the Accounting periods card's list, and the Change dialog's
 * preview, save and remove. Listing is for everyone who may see the client;
 * the preview, the save and the remove are for managers and partners, and a
 * period over 18 months or a second extension within 5 years (CA 2006
 * s392(5), s392(3)) only for a partner recording the exception, with its
 * reason. The preview runs the save and rolls it back, so it shows what the
 * save does and writes nothing; the save and the remove are writes, refused
 * while read-only. Each carries the day HMRC's notice to file was served
 * (`ctNoticeServedOn`, FA 1998 Sch 18 para 14(1)(d), P7.46b). The service is
 * src/main/records/compliance/periods.ts.
 */

/** Where a listed period came from, as the Accounting periods card names it (07 §36.7, *The screens*). */
export const LISTED_PERIOD_SOURCES = ['recorded', 'filing', 'worked_out', 'assumed_shortened'] as const
export type ListedPeriodSource = (typeof LISTED_PERIOD_SOURCES)[number]

export const LISTED_PERIOD_SOURCE_LABELS: Record<ListedPeriodSource, string> = {
  recorded: 'Recorded',
  filing: 'From a filing',
  worked_out: 'Worked out',
  assumed_shortened: 'Assumed shortened'
}

/** Who a person can record a period as fixed by: their own change, or Companies House's period as it is. A stop records its own (07 §36.5). */
export const PERIOD_INPUT_ORIGINS = ['person', 'companies_house'] as const satisfies readonly AccountingPeriodOrigin[]
export type PeriodInputOrigin = (typeof PERIOD_INPUT_ORIGINS)[number]

/** The longest each text may be. */
export const PERIOD_LIMITS = { reason: 500, evidence: 2000, exceptionReason: 500 } as const

/** A period as the card lists it. */
export interface ListedPeriod {
  /** The accounting_periods row, for a recorded period; null for one the generator gives. */
  id: number | null
  /** A period of account, or a Corporation Tax period only. */
  scope: AccountingPeriodScope
  startsOn: CivilDate
  endsOn: CivilDate
  source: ListedPeriodSource
  /** 'Recorded', 'From a filing', 'Worked out' or 'Assumed shortened'. */
  sourceLabel: string
  /** The company's first period, from incorporation. */
  first: boolean
  /** A recorded period's values; null for the others. */
  change: AccountingPeriodChange | null
  origin: AccountingPeriodOrigin | null
  referenceDate: CivilDate | null
  noticeOn: CivilDate | null
  /** The day HMRC's notice to file was served (P7.46b). */
  ctNoticeServedOn: CivilDate | null
  reason: string | null
  evidence: string | null
  limitException: AccountingPeriodLimitException | null
  limitExceptionReason: string | null
}

/*
 * Companies House's notes on a client's periods (07 §36.7, *Companies House
 * cross-check*; C15.32b), as crossCheckCompaniesHouse() gives them, each
 * with the action that puts it right prefilled. Only while Companies
 * House's data is under 30 days old, and never applied: a person acts on a
 * note (OD-27 (a)).
 */

/** The action each note offers. */
export const CH_NOTE_ACTION_LABELS = {
  ch_period_differs: 'Record Companies House’s period',
  ch_due_differs: 'Use Companies House’s date'
} as const satisfies Record<CompaniesHouseNote['code'], string>

/** A period of account Companies House holds otherwise, with *Record Companies House's period*. */
export interface PeriodChPeriodNote extends ChPeriodDiffers {
  /**
   * What the Change dialog opens with for it, for a person to preview and
   * save: Companies House's period of account, origin `companies_house`,
   * the change it is to the period on file, a reason saying what Companies
   * House has, the recorded period it changes (`id`, null for a new one)
   * and, for the next period when it ends on Companies House's accounting
   * reference date and the record's year end is another, that year end from
   * now on (`yearEnd`, null otherwise).
   */
  record: PeriodPreviewInput & { scope: 'accounts'; origin: 'companies_house'; reason: string }
}

/** An accounts due date Companies House gives otherwise, with *Use Companies House's date*. */
export interface PeriodChDueNote extends ChDueDiffers {
  /**
   * `deadlines.edit`'s input that makes Companies House's date an override
   * of the period's open accounts row, with why (managers and partners);
   * null when no open accounts row of the period is on file.
   */
  use: { id: number; dueDate: CivilDate; why: string } | null
}

export type PeriodChNote = PeriodChPeriodNote | PeriodChDueNote

export interface PeriodList {
  clientId: number
  client: string
  /** The year end the periods follow after the last recorded one: the record's, or Companies House's accounting reference date; null for neither. */
  yearEnd: YearEnd | null
  /** By end, periods of account before Corporation Tax periods ending the same day. */
  periods: ListedPeriod[]
  /**
   * Companies House's notes on the periods and the accounts due date, each
   * with its action prefilled; empty while they agree, or while Companies
   * House supplies nothing under 30 days old. The main process always sends
   * it; optional so the renderer's fixtures stand until P7.52d shows them.
   */
  companiesHouse?: PeriodChNote[]
}

export interface PeriodPreviewInput {
  clientId: number
  /** The recorded period to change; left out, a new one is recorded. */
  id?: number | null
  /** Left out, a period of account. */
  scope?: AccountingPeriodScope
  startsOn: CivilDate
  endsOn: CivilDate
  change: AccountingPeriodChange
  /** Left out, a person's change. */
  origin?: PeriodInputOrigin
  /** The accounting reference date, when the period is made up to a date within 7 days of it (CA 2006 s390(3)). */
  referenceDate?: CivilDate | null
  /** The day the AA01 notice was given: required for a person's shortened or extended change. */
  noticeOn?: CivilDate | null
  /** The day HMRC's notice to file was served (FA 1998 Sch 18 para 14(1)(d), P7.46b). */
  ctNoticeServedOn?: CivilDate | null
  /** Required to save; a preview can be asked without it. */
  reason?: string | null
  evidence?: string | null
  /** A partner's exception to a limit of CA 2006 s392, with why. */
  limitException?: AccountingPeriodLimitException | null
  limitExceptionReason?: string | null
  /**
   * A change of the accounting reference date (change the year end from now
   * on): the client's year end becomes it, and the period recorded is the
   * transitional one, ending on it. Left out, or the same as the year end
   * now, the year end stays.
   */
  yearEnd?: YearEnd | null
}

export interface PeriodSaveInput extends PeriodPreviewInput {
  reason: string
}

/** The period as the change records it. */
export interface PeriodValues {
  /** The recorded period changed, or null for a new one (the save's result gives its id). */
  id: number | null
  scope: AccountingPeriodScope
  startsOn: CivilDate
  endsOn: CivilDate
  change: AccountingPeriodChange
  origin: AccountingPeriodOrigin
  referenceDate: CivilDate | null
  noticeOn: CivilDate | null
  /** The day HMRC's notice to file was served (P7.46b). */
  ctNoticeServedOn: CivilDate | null
  reason: string | null
  evidence: string | null
  limitException: AccountingPeriodLimitException | null
  limitExceptionReason: string | null
}

/** A deadline as the preview and the results list it: the stop's shape (`StopRow`). */
export type PeriodDeadline = StopRow

/** An open generated row moved in place onto another period, keeping its id: as it is after, and where it was. */
export interface MovedDeadline extends PeriodDeadline {
  fromPeriodEnd: CivilDate
  fromDueDate: CivilDate
  /** What it was for before: 'Annual accounts · Year ending 31 Mar 2027'. */
  fromLabel: string
}

/** An open generated row on the same period with another due date. */
export interface RedatedDeadline extends PeriodDeadline {
  fromDueDate: CivilDate
}

/** An open imported or manual row of a period the change touches, which the rules never change: the plan's note on it. */
export interface NotedDeadline extends PeriodDeadline {
  note: string
}

/** What a change did, or would do, to the client's deadlines. */
export interface PeriodEffect {
  moved: MovedDeadline[]
  redated: RedatedDeadline[]
  /** Rows the rules added. */
  added: PeriodDeadline[]
  /** Retired rows back on the list, on the same id. */
  revived: PeriodDeadline[]
  /** Touched or overdue rows of periods that are gone: kept as not needed. */
  retired: PeriodDeadline[]
  /** Untouched rows of periods that are gone: deleted. */
  removed: PeriodDeadline[]
  noted: NotedDeadline[]
}

export interface PeriodPreview extends PeriodEffect {
  clientId: number
  client: string
  period: PeriodValues
  /** The year end on the client's record, and the one the change sets (null: it stays). */
  yearEnd: { before: YearEnd | null; after: YearEnd | null }
  /** checkAccountingPeriod()'s errors and warnings; with an error, nothing is run and the lists are empty. */
  check: PeriodCheck
  /** The steps Part C's circuit breaker would count (§36.8): 0 until it counts a previewed change. */
  breakerCount: number
  /**
   * Companies House's notes as the periods would stand after the change
   * (as they stand, when the check has an error and nothing is run), each
   * with its action prefilled; a preview's actions name only what outlasts
   * it (the dialog's own period by its id, null for a new one, and the
   * deadlines there before). The main process always sends it; optional as
   * on PeriodList.
   */
  companiesHouse?: PeriodChNote[]
}

export interface PeriodSaveResult extends PeriodPreview {
  /** The accounting_periods row recorded or changed. */
  periodId: number
}

export interface PeriodRemoveResult extends PeriodEffect {
  clientId: number
  client: string
  /** The accounting_periods row removed, as it was. */
  periodId: number
  period: PeriodValues
  /** The year end before, and the one put back (null: it stays). */
  yearEnd: { before: YearEnd | null; after: YearEnd | null }
}

/**
 * Which open deadlines to show by due date, in the order of the worklist's
 * chips. 'overdue' is those past their due date; 'week', 'month' and
 * 'quarter' are those due from today to that many days ahead, never the
 * overdue ones (C6.14); 'later' is those due after 'quarter' ends, more than
 * LATER_AFTER_DAYS ahead (07 §36.3); 'all' is every open deadline.
 */
export const DUE_WINDOWS = ['overdue', 'week', 'month', 'quarter', 'later', 'all'] as const
export type DueWindow = (typeof DUE_WINDOWS)[number]

/** The window the Deadlines worklist opens on: the next 90 days (C6.14). */
export const DEFAULT_DUE_WINDOW: DueWindow = 'quarter'

/** 'later' is due more than this many days ahead: it starts where 'quarter', the widest window ahead, ends (07 §36.3). */
export const LATER_AFTER_DAYS = 90

/**
 * How many days ahead each window reaches (null: no limit; overdue: none
 * ahead). 'later' has no limit either, and starts after LATER_AFTER_DAYS.
 */
export const DUE_WINDOW_DAYS: Record<DueWindow, number | null> = { overdue: -1, week: 7, month: 30, quarter: LATER_AFTER_DAYS, later: null, all: null }

export const DUE_WINDOW_LABELS: Record<DueWindow, string> = {
  overdue: 'Overdue',
  week: 'Next 7 days',
  month: 'Next 30 days',
  quarter: 'Next 90 days',
  later: 'Later',
  all: 'All open'
}

export function isDueWindow(value: unknown): value is DueWindow {
  return typeof value === 'string' && (DUE_WINDOWS as readonly string[]).includes(value)
}

/** 'me' and 'unassigned', or a person's id. */
export type DeadlineAssigneeFilter = 'me' | 'unassigned' | number

export interface DeadlineClient {
  id: number
  code: string
  name: string
  type: ClientType
  /** 'Former client', 'Ceased', 'Dissolved', or null for a current client. */
  noLonger: string | null
}

export interface DeadlineRow {
  id: number
  client: DeadlineClient
  kind: DeadlineKind
  /** 'Annual accounts'. */
  kindLabel: string
  /** What it is for: 'Year ending 31 Mar 2026'. */
  period: string
  periodEnd: CivilDate
  periodStart: CivilDate | null
  taxYear: string | null
  dueDate: CivilDate
  /** Days from today to the due date: below zero when overdue. */
  daysLeft: number
  /**
   * Its period has not ended (the period end is today or later): the year in
   * progress the rules store early (07 §36.2 (b)), shown with the badge
   * "Period in progress". Never a warning: overdue is still only daysLeft < 0.
   */
  periodInProgress: boolean
  status: DeadlineStatus
  /** Open with no known outcome, kept as history: in no open list, and with no urgency (07 §6). */
  historic: boolean
  /** For an open deadline that is not historic; null once filed or not needed, and for a historic one. */
  urgency: DeadlineUrgency | null
  /** Why it is due then: 'Accounts for the year ending 31 Mar 2026: 9 months after the year end…'. */
  basis: string
  origin: 'generated' | 'manual' | 'imported'
  assignee: PersonRef | null
  /** Filed (or paid) on. */
  doneOn: CivilDate | null
  /** The filing's reference (an HMRC receipt, a Companies House barcode). */
  reference: string | null
  notNeededReason: string | null
  /** Who marked it filed or not needed, and when. */
  doneBy: PersonRef | null
  doneAt: string | null
  note: string | null
  /** The HMRC submission logged with it. */
  submission: { id: number; reference: string | null; submittedOn: CivilDate } | null
  /** What filing it would log in the HMRC submissions log, or null (not an HMRC return). */
  submissionKind: HmrcSubmissionKind | null
  can: {
    /** Mark filed or not needed, reopen. */
    change: boolean
    /** Give it to someone else (managers and partners). */
    assign: boolean
    /*
     * What 07 §36.6 lets the person asking do by hand, as manual.ts decides
     * it; each is false on a filed or not-needed deadline, and left out
     * means false (rows made before these were added, and test fixtures).
     */
    /** Change it: an open deadline added by hand (its title, due date, period and why). */
    edit?: boolean
    /** Change only its due date, with a reason: an open deadline the rules or the workbook worked out, or an override of one (managers and partners). */
    changeDate?: boolean
    /** Undo the override: an open deadline whose worked-out date was changed by hand (managers and partners). */
    revert?: boolean
    /** Remove it: an open deadline added by hand with no HMRC submission, by the person who added it, a manager or a partner. */
    remove?: boolean
  }
}

export interface DeadlineListQuery {
  /** 'open' (default), or 'done' (filed and not needed, newest first). */
  view?: 'open' | 'done'
  /** For open deadlines: which by due date (default DEFAULT_DUE_WINDOW, 'quarter': due today to 90 days ahead). */
  due?: DueWindow
  kind?: DeadlineKind | null
  assignee?: DeadlineAssigneeFilter | null
  /** A client's name, trading name or code, the kind of deadline, its period or the filing's reference. */
  search?: string
  /** Default 500, at most 2,000. */
  limit?: number
  /** The deadlines to skip before the page starts, for a later page; default 0. */
  offset?: number
}

export const DEFAULT_DEADLINE_LIMIT = 500
export const MAX_DEADLINE_LIMIT = 2000

export interface DeadlineFacets {
  /** Open deadlines in each due window, with the search, kind and assignee applied. */
  due: Record<DueWindow, number>
  /** Kinds of deadline in the view, with how many, for the chips (the kind filter itself left out). */
  kinds: Array<{ kind: DeadlineKind; label: string; count: number }>
  /** People with deadlines in the view (the assignee filter left out). */
  people: Array<PersonRef & { count: number }>
  mine: number
  unassigned: number
}

export interface DeadlineList {
  rows: DeadlineRow[]
  /** Every deadline the view, filters and search find, not only the page in `rows`. */
  total: number
  facets: DeadlineFacets
  /** Today in the UK, as the list was worked out. */
  today: CivilDate
  /** The person can reassign deadlines (manager or partner). */
  canAssign: boolean
}

export interface DeadlineSummary {
  overdue: number
  dueToday: number
  /** Due in the next 7 days (not counting overdue). */
  dueThisWeek: number
  /** Due in the next 30 days (not counting overdue). */
  dueIn30Days: number
  /** The same, for the signed-in person's own deadlines. */
  mine: { overdue: number; dueThisWeek: number; dueIn30Days: number }
  /** The next open deadline, if any. */
  next: DeadlineRow | null
  today: CivilDate
}

/** What's missing before a service's deadlines can be worked out. */
export interface DeadlinePlanNote {
  service: string
  serviceLabel: string
  kind: DeadlineKind
  need: string
  /** Where to put it right: the client's record (Edit), Registers, or the services. */
  fix: PlanFix
}

/** The client file's two groups of open deadlines, by due date (07 §36.3). */
export type ClientDeadlineGroupKey = 'within12Months' | 'later'

export const CLIENT_DEADLINE_GROUPS: readonly ClientDeadlineGroupKey[] = ['within12Months', 'later']

export const CLIENT_DEADLINE_GROUP_LABELS: Record<ClientDeadlineGroupKey, string> = {
  within12Months: 'Due within 12 months',
  later: 'Later: periods under way'
}

export interface ClientDeadlineGroup {
  key: ClientDeadlineGroupKey
  /** 'Due within 12 months', 'Later: periods under way'. */
  label: string
  count: number
  /** In due-date order, as in `open`. */
  rows: DeadlineRow[]
}

export interface ClientDeadlines {
  client: DeadlineClient
  /** Every open deadline that is not historic, soonest due first. */
  open: DeadlineRow[]
  /**
   * The same rows in two groups, both always given, in this order: due
   * within 12 months (overdue included), and due later (the periods under
   * way). The client file leaves an empty group out.
   */
  openGroups: ClientDeadlineGroup[]
  /** Filed and not needed, newest first. */
  done: DeadlineRow[]
  /** Open with no known outcome, kept as history (07 §6): oldest first, in no open list. */
  historic: DeadlineRow[]
  /** Services whose deadlines can't be worked out yet. */
  cannotWorkOut: DeadlinePlanNote[]
  /** The practice no longer acts for the client: no deadlines are worked out. */
  noLonger: boolean
  /**
   * The day the business ceased (`ceased_on`, 07 §36.5): nothing whose period
   * opens after it is worked out, and the client file says "Deadlines stopped
   * from {date}". Null when no stop is recorded.
   */
  stoppedOn: CivilDate | null
  /** The day trading stopped (`trading_ceased_on`); the company may still be on the register. Null when not recorded. */
  tradingStoppedOn: CivilDate | null
  /**
   * A former client's open deadlines (not historic) hidden from every list,
   * for "{n} open deadlines are hidden because {client} is a former client";
   * 0 for any other client, whose open rows are all in `open`.
   */
  hiddenOpen: number
  /** The client has services that give deadlines (or registers that do). */
  hasDeadlineServices: boolean
  today: CivilDate
}

/** Logging the filing in the HMRC submissions log at the same time. */
export interface SubmissionWithFiling {
  outcome?: SubmissionOutcome
  /** Tax due on the return, in pence (below zero for a repayment). */
  amountPence?: number | null
  notes?: string | null
}

export interface MarkFiledInput {
  id: number
  /** Filed (or paid) on: today or before. */
  doneOn: CivilDate
  reference?: string | null
  note?: string | null
  /** Log an HMRC submission too (an HMRC return only). */
  submission?: SubmissionWithFiling | null
  /**
   * A confirmation statement only: the date it was made up to (its
   * confirmation date), which becomes its period end, so the next review
   * period runs from it (CA 2006 s853A). Left out, the earlier of its period
   * end and the day it was filed; it must be after the date the one before
   * it was made up to, and not after the day it was filed.
   */
  madeUpTo?: CivilDate | null
}

export interface MarkNotNeededInput {
  id: number
  reason: string
}

export interface DeadlineChangeResult {
  deadline: DeadlineRow
  /** A sentence for the message after saving, when there is more to say. */
  note: string | null
}

/**
 * A deadline added by hand (07 §36.6; who may, OD-53 and §30.7): anyone who
 * may work on the client may add one; giving it to someone other than the
 * client's person, or a date other than the one the rules give for the
 * same key, needs a manager or a partner.
 */
export interface AddDeadlineInput {
  clientId: number
  kind: DeadlineKind
  /** Required for *other*: what it is (at most 120 characters). */
  title?: string | null
  /** The period end, or the tax year for a kind that has one (left out for *other*: the due date). */
  periodEnd?: CivilDate | null
  taxYear?: string | null
  periodStart?: CivilDate | null
  /** At most five years ahead; a past date is allowed and said to be overdue. */
  dueDate: CivilDate
  /** Why it is added (or, for an override, why its date differs). */
  why?: string | null
  /** Left out: the client's person. */
  assigneeId?: number | null
  /** Add it although another of its kind ends within 10 days. */
  confirmNearDuplicate?: boolean
}

/**
 * A deadline changed by hand: a manual row's title, due date, period and
 * why; an open generated or imported row's due date only, by a manager or a
 * partner with a reason (it becomes an override).
 */
export interface EditDeadlineInput {
  id: number
  title?: string | null
  dueDate?: CivilDate | null
  periodEnd?: CivilDate | null
  periodStart?: CivilDate | null
  taxYear?: string | null
  /** For a manual row, its why; for an override, the reason, which is required. */
  why?: string | null
}

/**
 * Stopping a client's deadlines from a date, and undoing it (07 §36.5;
 * managers and partners, OD-53 and §30.7). The fact recorded is the
 * business ceased, trading stopped, or both, each with its own date. The
 * preview runs the stop and rolls it back, so it shows what the stop does
 * and writes nothing; the stop and its undo are writes, refused while
 * read-only. The service is src/main/records/compliance/stop.ts.
 */
export const STOP_FACTS = ['ceased', 'trading', 'both'] as const
export type StopFact = (typeof STOP_FACTS)[number]

/** The statuses a stop may set, only when its date is today or earlier. */
export const STOP_STATUSES = ['ceased', 'dissolved'] as const satisfies readonly ClientStatus[]
export type StopStatus = (typeof STOP_STATUSES)[number]

export interface StopPreviewInput {
  clientId: number
  fact: StopFact
  /** Required for 'ceased' and 'both'. */
  ceasedOn?: CivilDate | null
  /** Required for 'trading' and 'both'. */
  tradingCeasedOn?: CivilDate | null
}

export interface StopInput extends StopPreviewInput {
  /** Of the preview's `choose` rows, the ones to mark not needed; the others are kept. */
  notNeeded?: number[]
  /** Ceased or Dissolved, only when the date is today or earlier; left out, the status stays. */
  status?: StopStatus | null
}

/** A deadline as the stop's preview and result list it. */
export interface StopRow {
  id: number
  kind: DeadlineKind
  /** 'VAT return · Period ending 31 Mar 2027'. */
  label: string
  periodEnd: CivilDate
  dueDate: CivilDate
  /** 'generated', 'manual' or 'imported'. */
  origin: string
  /** 'open', 'filed' or 'not_needed'. */
  status: string
  overdue: boolean
}

export interface StopPreview {
  clientId: number
  client: string
  fact: StopFact
  ceasedOn: CivilDate | null
  tradingCeasedOn: CivilDate | null
  /** The day the stop runs from: the day the business ceased, or failing that the day trading stopped. */
  from: CivilDate
  /** Untouched open generated rows opening after the day the business ceased: deleted. */
  removed: StopRow[]
  /** Touched or overdue ones: kept as not needed, and brought back by the undo. */
  retired: StopRow[]
  /** The cycle containing the day the business ceased: kept, with "check whether this final one is needed". */
  finalCycle: StopRow[]
  /** Open imported and manual rows opening after `from`: a person keeps or marks each not needed. */
  choose: StopRow[]
  /** Open generated VAT, PAYE, CIS and MTD rows opening after the day trading stopped, which a trading stop offers to stop. */
  offered: StopRow[]
  /** Whether the status may change to Ceased or Dissolved: the date is today or earlier. */
  statusOffered: boolean
  /** The steps Part C's circuit breaker would count (§36.8): 0 until it counts a previewed stop. */
  breakerCount: number
  /**
   * For a company or LLP, Companies House's cessation date (while its data
   * is fresh): the date suggested as `ceasedOn`, for a person to confirm,
   * never applied by itself (07 §36.5, OD-27 (a)); null when it gives none.
   * The main process always sends it.
   */
  suggestedCeasedOn?: CivilDate | null
}

export interface StopResult extends StopPreview {
  /** The `deadlines.stop` audit entry, which the undo reads back. */
  stopId: number
  notNeeded: StopRow[]
  kept: StopRow[]
  /** The status set, or null when it stayed. */
  status: StopStatus | null
}

export interface UndoStopResult {
  clientId: number
  /** The stop undone (its audit entry). */
  stopId: number
  /** The retired rows back on the list, on the same id. */
  revived: StopRow[]
  /** How many deleted rows the rules made again. */
  remade: number
  /** The rows the stop marked not needed, still not needed: offered for reopening. */
  reopen: StopRow[]
  /** The status put back, or null when the stop set none. */
  status: ClientStatus | null
}

export interface AssignDeadlinesInput {
  ids: number[]
  /** null: nobody. */
  userId: number | null
}

/**
 * The sweep of old open imported periods (07 §6.4, partners): every open,
 * non-historic row of one kind that came from the workbook and fell due more
 * than `olderThanDays` before today, on a live client, is marked filed on
 * its due date or treated as history; marking filed also takes the open
 * historic rows of the kind, imported or generated (C6.12a). VAT returns and MTD updates of a
 * client with a VAT number are never marked filed by a sweep (OD-52: HMRC
 * closes them with the real received date), so only *Treat as history*
 * changes them.
 */
export const SWEEP_ACTIONS = ['file_on_due_date', 'historic'] as const
export type SweepAction = (typeof SWEEP_ACTIONS)[number]

/** The most rows one sweep changes; a bigger pile takes more than one. */
export const SWEEP_LIMIT = 5000

export interface SweepDeadlinesInput {
  kind: DeadlineKind
  /** Days before today the due date must be more than; 0 sweeps every row already past due. */
  olderThanDays: number
  action: SweepAction
  /** Only count: nothing is written. */
  preview?: true
}

export interface SweepDeadlinesResult {
  /** The rows the sweep's filters select, before the cap and OD-52's rule. */
  matched: number
  /** The rows it changed (in a preview, would change): at most SWEEP_LIMIT; matched less changed are left open. */
  changed: number
}

export interface RecheckDeadlinesResult {
  clients: number
  added: number
  removed: number
  updated: number
}

// ── The deadline health check ───────────────────────────────────────────────

/** The checks, in the order returned; ids are stable, and later checks are added to the end of their section, HMRC's data readiness last (src/main/records/compliance/health.ts). */
export const DEADLINE_HEALTH_CHECKS = [
  'H1',
  'H2',
  'H2b',
  'H3',
  'H4',
  'H5',
  'H6',
  'H7',
  'H8',
  'year_end_missing',
  'cs_off_cycle',
  'sa_no_route',
  'paye_gives_nothing',
  'ct_without_service',
  'vat_period_month_out',
  'H14',
  'H16',
  'H17',
  'H18',
  'H12',
  'H13',
  'H9',
  'H9a',
  'H9b',
  'H10',
  'H11',
  'H15',
  'deadline_check_late',
  'vat_no_valid_vrn',
  'vat_number_shared',
  'mtd_no_nino',
  'vat_no_registration_date',
  'mtd_no_postcode'
] as const
export type DeadlineHealthCheckId = (typeof DEADLINE_HEALTH_CHECKS)[number]

/**
 * Where a check belongs: the deadlines as they are (07 §23.4), or the data
 * HMRC's requests need, counted before `hmrc.feedsDeadlines` leaves `off`
 * (07 §29.3). The health check panel lists each section under its label.
 */
export const DEADLINE_HEALTH_SECTIONS = ['deadlines', 'hmrc_readiness'] as const
export type DeadlineHealthSection = (typeof DEADLINE_HEALTH_SECTIONS)[number]

export const DEADLINE_HEALTH_SECTION_LABELS: Record<DeadlineHealthSection, string> = {
  deadlines: 'Deadlines',
  hmrc_readiness: 'Before HMRC feeds deadlines'
}

/** What a check counts. */
export type DeadlineHealthUnit = 'clients' | 'deadlines' | 'pairs' | 'schemes' | 'vat_numbers' | 'periods' | 'hours'

/**
 * The six-hourly background deadline check (07 §29.2, C6.18d): when it last
 * finished, and whether that is late. The audit log can't show it is alive,
 * because nothing is written when nothing changed.
 */
export interface DeadlineCheckRun {
  /** When the check last finished (ISO), or null if it never has. */
  lastRunAt: string | null
  /** More than 7 hours since it last finished, or since it started running if later, while the app has been open. */
  late: boolean
}

/** When an open deadline is due, from London's today (H5). */
export const DUE_BUCKETS = ['overdue', 'next_30_days', 'next_90_days', 'later'] as const
export type DueBucket = (typeof DUE_BUCKETS)[number]

/** One line of a check's breakdown: what it is about, and how many. */
export interface DeadlineHealthPart {
  kind?: DeadlineKind
  origin?: DeadlineRow['origin']
  bucket?: DueBucket
  /** H1 only: the VAT periods as the workbook wrote them. */
  text?: string
  count: number
}

export interface DeadlineHealthCheck {
  id: DeadlineHealthCheckId
  /** The section the panel lists it under. */
  section: DeadlineHealthSection
  /** The causes of 07 §23.2 it measures; for HMRC's data readiness, the section of 07 that asks for it. */
  causes: string[]
  /** What it counts, in a line. */
  title: string
  unit: DeadlineHealthUnit
  count: number
  /** How the count breaks down, where it does; empty otherwise. */
  parts: DeadlineHealthPart[]
}

/** Counts only: never a client's name, code or id. */
export interface DeadlineHealth {
  /** The London day the counts are for. */
  today: CivilDate
  checks: DeadlineHealthCheck[]
  /** Each live client's latest and next period of every kind it gives, counted (deadlineCoverage(), 07 §29.7). */
  coverage: DeadlineCoverageCounts
  /** The background deadline check's last run (C6.18d); when late, the check `deadline_check_late` counts the hours. */
  backgroundCheck: DeadlineCheckRun
}

// ── Coverage: each client's latest and next period ──────────────────────────

/** Where a client's latest or next period comes from (07 §29.7): HMRC's record, the rules, the workbook import, or a person. */
export const COVERAGE_ORIGINS = ['hmrc', 'rule', 'import', 'manual'] as const
export type CoverageOrigin = (typeof COVERAGE_ORIGINS)[number]

export const COVERAGE_ORIGIN_LABELS: Record<CoverageOrigin, string> = { hmrc: 'HMRC', rule: 'Rule', import: 'Import', manual: 'Manual' }

/** A stored deadline as coverage names it. */
export interface CoveragePeriod {
  deadlineId: number
  periodEnd: CivilDate
  dueDate: CivilDate
  status: DeadlineStatus
  from: CoverageOrigin
}

/** One live client's latest and next period of one kind its services and registers give. */
export interface CoverageLine {
  clientId: number
  kind: DeadlineKind
  /** The most recent period ending on or before today, in any status; rows kept as history, and rows the rules retired, left out. */
  latest: CoveragePeriod | null
  /** The first open period ending after today, as stored; rows kept as history left out. */
  next: CoveragePeriod | null
  /** Why one of them is missing, from the plan problems (what to put right); null when both are there, or nothing explains it. */
  reason: string | null
}

/** Every live client's coverage, by client and then kind (main only: it names clients, so the health check carries its counts). */
export interface DeadlineCoverage {
  /** The London day it is for. */
  today: CivilDate
  /** Live clients whose services or registers give at least one kind of deadline. */
  clients: number
  lines: CoverageLine[]
}

/** How many lines of a kind have their latest (or next) period from each origin, and how many have none. */
export type CoverageOriginCounts = Record<CoverageOrigin | 'none', number>

export interface DeadlineCoverageKind {
  kind: DeadlineKind
  /** Live clients whose services or registers give this kind. */
  clients: number
  latest: CoverageOriginCounts
  next: CoverageOriginCounts
  /** Of those with neither a latest nor a next period: with a stated reason, and without one. */
  neither: { explained: number; unexplained: number }
}

/** Coverage counted for the health check: never a client's name, code or id. */
export interface DeadlineCoverageCounts {
  /** Live clients whose services or registers give at least one kind of deadline. */
  clients: number
  /** Of them, those with a kind that has neither a latest nor a next period, nor a stated reason: the pass is 0. */
  unexplained: number
  /** By kind, in DEADLINE_KINDS order. */
  kinds: DeadlineCoverageKind[]
  /** The stated reasons for a missing period, each with how many clients it is given for, most first. */
  reasons: Array<{ text: string; count: number }>
}

// ── HMRC submissions ────────────────────────────────────────────────────────

export const SUBMISSION_OUTCOMES = ['accepted', 'pending', 'rejected'] as const
export type SubmissionOutcome = (typeof SUBMISSION_OUTCOMES)[number]

export const SUBMISSION_OUTCOME_LABELS: Record<SubmissionOutcome, string> = {
  accepted: 'Accepted',
  pending: 'Awaiting HMRC',
  rejected: 'Rejected'
}

export interface HmrcSubmission {
  id: number
  client: DeadlineClient
  kind: HmrcSubmissionKind
  kindLabel: string
  /** For a return by period (CT600, VAT, CIS, MTD). */
  periodEnd: CivilDate | null
  /** For a return by tax year (Self Assessment, SA800, SA900, P11D, payroll year end): '2025-26'. */
  taxYear: string | null
  /** What it is for, in words: 'Period ending 30 Sep 2026', 'Tax year 2025-26'. */
  period: string | null
  submittedOn: CivilDate
  /** HMRC's submission receipt or reference. */
  reference: string | null
  outcome: SubmissionOutcome
  /** Tax due on the return, in pence (below zero for a repayment). */
  amountPence: number | null
  notes: string | null
  submittedBy: PersonRef | null
  /** The deadline it filed. */
  deadline: { id: number; kindLabel: string; period: string; dueDate: CivilDate; status: DeadlineStatus } | null
  createdAt: string
  updatedAt: string
  updatedBy: string | null
  can: { edit: boolean; delete: boolean }
}

export interface HmrcListQuery {
  /** A client's name or code, or a reference. */
  search?: string
  clientId?: number | null
  kind?: HmrcSubmissionKind | null
  outcome?: SubmissionOutcome | null
  submittedBy?: number | null
  /** Submitted on or after, and on or before. */
  from?: CivilDate | null
  to?: CivilDate | null
  /** Default 500, at most 2,000. */
  limit?: number
}

export interface HmrcList {
  rows: HmrcSubmission[]
  total: number
  /** People who have logged submissions, for the filter. */
  people: PersonRef[]
  /** The signed-in person may delete submissions (partners). */
  canDelete: boolean
}

export interface HmrcSubmissionInput {
  clientId: number
  kind: HmrcSubmissionKind
  periodEnd?: CivilDate | null
  taxYear?: string | null
  submittedOn: CivilDate
  reference?: string | null
  outcome?: SubmissionOutcome
  amountPence?: number | null
  notes?: string | null
  /** Who submitted it (default: the person logging it). */
  submittedById?: number | null
  /** The open deadline this files, which is then marked filed. */
  deadlineId?: number | null
}

export type SaveSubmissionInput = { id?: undefined; values: HmrcSubmissionInput } | { id: number; values: Partial<Omit<HmrcSubmissionInput, 'clientId'>> }

export interface SubmissionSaveResult {
  submission: HmrcSubmission
  /** Said after saving: 'The VAT return for the period ending 30 Sep 2026 is marked filed.' */
  note: string | null
}

// ── Onboarding gaps ─────────────────────────────────────────────────────────

export type GapStatus = 'missing' | 'provided' | 'waived'

/**
 * Where a requirement's answer comes from: the client's record (or its
 * contacts and registers), another part of the app (an AML check, an agent
 * authorisation), or a person marking it by hand.
 */
export type GapSource = 'record' | 'evidence' | 'mark'

export interface Requirement {
  key: string
  label: string
  /** Why it's needed, in a sentence. */
  reason: string
}

export interface ClientGapItem extends Requirement {
  status: GapStatus
  source: GapSource | null
  /** For a waived one: why it isn't needed. */
  markReason: string | null
  markedBy: string | null
  markedAt: string | null
}

export interface GapClientRow {
  client: DeadlineClient & { status: string }
  assignee: PersonRef | null
  /** What's still missing (only clients with at least one are listed). */
  gaps: Requirement[]
  /** How many requirements apply to this client. */
  applies: number
}

export interface GapsWorklist {
  rows: GapClientRow[]
  /** Every requirement anyone is missing, with how many clients. */
  requirements: Array<Requirement & { clients: number }>
  totals: { gaps: number; clientsWithGaps: number; clientsChecked: number }
  /** When every client was last rechecked (ISO instant), or null. */
  checkedAt: string | null
  /** People looking after the listed clients, for the filter. */
  people: PersonRef[]
}

export interface ClientGaps {
  client: DeadlineClient
  /** Every requirement that applies, missing ones first. */
  items: ClientGapItem[]
  /** The practice no longer acts for the client: nothing is asked of them. */
  noLonger: boolean
}

export interface MarkGapInput {
  clientId: number
  requirement: string
  status: 'provided' | 'waived'
  /** Why it isn't needed (required for waived). */
  reason?: string | null
}

export interface RecheckGapsResult {
  clientsChecked: number
  clientsWithGaps: number
  gaps: number
  /** Marks made by hand that the record now covers, so they were dropped (clearing it again will flag it). */
  marksSettled: number
  checkedAt: string
  ms: number
}

// ── The channels ────────────────────────────────────────────────────────────

export interface ComplianceContract {
  /** The Deadlines worklist: open (by due window) or done, with the chips' counts. */
  'deadlines.list': ChannelSpec<DeadlineListQuery, DeadlineList>
  /** The figures for Home and the Deadlines screen's header, from the one open-deadline list. */
  'deadlines.summary': ChannelSpec<void, DeadlineSummary>
  /** One client's deadlines, for the client file. */
  'deadlines.forClient': ChannelSpec<{ clientId: number }, ClientDeadlines>
  'deadlines.get': ChannelSpec<{ id: number }, DeadlineRow>
  'deadlines.markFiled': ChannelSpec<MarkFiledInput, DeadlineChangeResult>
  'deadlines.markNotNeeded': ChannelSpec<MarkNotNeededInput, DeadlineChangeResult>
  /** Back to open (undo, or a filing that has to be redone). */
  'deadlines.reopen': ChannelSpec<{ id: number }, DeadlineChangeResult>
  /** An open period treated as history (off the worklist) or as live work again (managers and partners). */
  'deadlines.setHistoric': ChannelSpec<{ id: number; historic: boolean }, DeadlineRow>
  'deadlines.assign': ChannelSpec<AssignDeadlinesInput, { changed: number }>
  /** Works deadlines out again (they follow every change on their own; this is for after a rule changes). */
  'deadlines.recheck': ChannelSpec<{ clientId?: number | null }, RecheckDeadlinesResult>
  /** The deadline health check's counts (managers and partners); it reads and never writes. */
  'deadlines.health': ChannelSpec<void, DeadlineHealth>
  /** Sweeps the old open periods the workbook brought, one kind at a time (partners; 07 §6.4): counts only with `preview: true`. */
  'deadlines.sweep': ChannelSpec<SweepDeadlinesInput, SweepDeadlinesResult>
  /** Adds a deadline by hand (07 §36.6): staff for their own clients, managers and partners for any. */
  'deadlines.add': ChannelSpec<AddDeadlineInput, DeadlineChangeResult>
  /** Changes a deadline by hand; a generated or imported row's due date only by a manager or a partner, with a reason. */
  'deadlines.edit': ChannelSpec<EditDeadlineInput, DeadlineChangeResult>
  /** "Undo the override" (managers and partners): the rules' date again, or the workbook's. */
  'deadlines.revertToRules': ChannelSpec<{ id: number }, DeadlineChangeResult>
  /** Removes an open deadline added by hand, with no HMRC submission: the person who added it, a manager or a partner. */
  'deadlines.remove': ChannelSpec<{ id: number }, { removed: number }>
  /** What stopping a client's deadlines from a date would do (managers and partners): the stop run and rolled back, so nothing is written. */
  'deadlines.previewStop': ChannelSpec<StopPreviewInput, StopPreview>
  /** Stops a client's deadlines from a date, in one transaction (managers and partners). */
  'deadlines.stop': ChannelSpec<StopInput, StopResult>
  /** Undoes the client's latest stop (managers and partners). */
  'deadlines.undoStop': ChannelSpec<{ clientId: number }, UndoStopResult>

  /** The client's accounting periods with their sources, for the Accounting periods card (everyone who may see the client). */
  'accountingPeriods.list': ChannelSpec<{ clientId: number }, PeriodList>
  /** What recording or changing a period would do (managers and partners): the check, and the save run and rolled back, so nothing is written. */
  'accountingPeriods.preview': ChannelSpec<PeriodPreviewInput, PeriodPreview>
  /**
   * Records a period or changes a recorded one, and moves its deadlines, in
   * one transaction (managers and partners; over 18 months or a second
   * extension within 5 years, a partner recording the exception).
   */
  'accountingPeriods.save': ChannelSpec<PeriodSaveInput, PeriodSaveResult>
  /** Removes a recorded period and works its deadlines out again (managers and partners); refused while a filed row depends on it. */
  'accountingPeriods.remove': ChannelSpec<{ id: number }, PeriodRemoveResult>

  'hmrc.list': ChannelSpec<HmrcListQuery, HmrcList>
  'hmrc.get': ChannelSpec<{ id: number }, HmrcSubmission>
  'hmrc.save': ChannelSpec<SaveSubmissionInput, SubmissionSaveResult>
  'hmrc.delete': ChannelSpec<{ id: number }, void>

  'onboarding.gaps': ChannelSpec<void, GapsWorklist>
  'onboarding.forClient': ChannelSpec<{ clientId: number }, ClientGaps>
  'onboarding.mark': ChannelSpec<MarkGapInput, ClientGaps>
  /** Takes a hand-made mark away (undo). */
  'onboarding.unmark': ChannelSpec<{ clientId: number; requirement: string }, ClientGaps>
  'onboarding.recheck': ChannelSpec<void, RecheckGapsResult>
}

export const complianceChannels = {
  'deadlines.list': { kind: 'read' },
  'deadlines.summary': { kind: 'read' },
  'deadlines.forClient': { kind: 'read' },
  'deadlines.get': { kind: 'read' },
  'deadlines.markFiled': { kind: 'write' },
  'deadlines.markNotNeeded': { kind: 'write' },
  'deadlines.reopen': { kind: 'write' },
  'deadlines.setHistoric': { kind: 'write' },
  'deadlines.assign': { kind: 'write' },
  'deadlines.recheck': { kind: 'write' },
  'deadlines.health': { kind: 'read' },
  'deadlines.sweep': { kind: 'write' },
  'deadlines.add': { kind: 'write' },
  'deadlines.edit': { kind: 'write' },
  'deadlines.revertToRules': { kind: 'write' },
  'deadlines.remove': { kind: 'write' },
  'deadlines.previewStop': { kind: 'read' },
  'deadlines.stop': { kind: 'write' },
  'deadlines.undoStop': { kind: 'write' },

  'accountingPeriods.list': { kind: 'read' },
  'accountingPeriods.preview': { kind: 'read' },
  'accountingPeriods.save': { kind: 'write' },
  'accountingPeriods.remove': { kind: 'write' },

  'hmrc.list': { kind: 'read' },
  'hmrc.get': { kind: 'read' },
  'hmrc.save': { kind: 'write' },
  'hmrc.delete': { kind: 'write' },

  'onboarding.gaps': { kind: 'read' },
  'onboarding.forClient': { kind: 'read' },
  'onboarding.mark': { kind: 'write' },
  'onboarding.unmark': { kind: 'write' },
  'onboarding.recheck': { kind: 'write' }
} as const satisfies ChannelTable<ComplianceContract>
