/**
 * Planning a client's deadline changes: from what its facts give and what is
 * stored, the steps that bring the stored deadlines in line, with the counts
 * and the audit entry they make. Pure, so the same facts and rows always give
 * the same plan. The main process's applyFacts
 * (src/main/records/compliance/deadlines.ts) is the one writer of generated
 * deadlines and only executes the plan this returns. Owned by the compliance
 * domain.
 *
 *   planDeadlineChanges({ client, facts, stored, today, closed })   the steps, in the order they run
 *   manualRowNotes(stored, facts)                                  the notes on manual rows the rules disagree with
 *
 * The decisions (moved here from applyFacts, P7.22; a touched row retired,
 * not deleted, and period rows moved in place, P7.23; the year in progress,
 * P7.28):
 *   - a client the practice no longer acts for: nothing changes;
 *   - one row per obligation (C6.6, DC-12): an imported row with no register
 *     (source '') on the kind and period end of a deadline the rules key to
 *     a register (`payroll:<scheme>`, `pension:<pension>`) is taken as that
 *     deadline when the rules key its kind to that one register alone and
 *     nothing is stored on the register's key: its source becomes the
 *     register's ('claim'), in any status, so the rules add no second row
 *     beside it and every decision below reads it as the register's; with
 *     two registers giving the kind, it could be either's and stays as it
 *     is;
 *   - the rules are asked for every period ending from two years ago (or
 *     the oldest open or retired generated row's period end, or the period
 *     end of a row just closed, if that is earlier) to 42 months ahead (or
 *     the latest open or retired generated row's period end, if that is
 *     later), so an open row is never removed only because time passed;
 *   - each open generated row, matched to the rules on its key (kind,
 *     period end and source): updated when its due date, basis, rule,
 *     period start or tax year changed (a change of rule alone is counted
 *     as reversioned, not as moved, and is left out of the client's audit
 *     entry); closed as filed when a register shows it done;
 *   - an open generated accounts, CT600, CT payment or confirmation
 *     statement row whose key the rules no longer give moves in place onto
 *     a deadline of the same kind and source that the rules give and would
 *     add (on a key nothing is stored on), one to one by the largest overlap
 *     of their periods, keeping its id, assignee, note and links;
 *   - any other open generated row whose key the rules no longer give is
 *     retired when it is touched (it has a note, it was given to someone by
 *     hand, something links to it, or it is overdue): marked not needed,
 *     with its rule kept as 'retired:{old rule}' and the reason; an untouched
 *     one is deleted;
 *   - a retired row on a key the rules give again is brought back, open, as
 *     an update of the same row, whatever its due date;
 *   - each deadline the rules give on a key nothing is stored on, in any
 *     origin or status, and that no row moved onto, is added (as filed when
 *     a register shows it done, and with the client's person) when its
 *     period opens on or before the day the business ceased (when that is
 *     recorded), it is due no more than 31 days ago, and one of these holds,
 *     named in the audit entry: (a) it is due within a year
 *     (due_within_year); (b) its period has started (period_started); (c) it
 *     is the first of its chain (kind and source) after the chain's latest
 *     closed row, filed or not needed, retired rows not counting
 *     (next_after_closed). VAT returns, CIS returns and MTD updates are
 *     added under (a) alone;
 *   - the gap since the workbook (C6.12, DC-5): each deadline the rules give,
 *     on a key nothing is stored on, whose period ends after the latest
 *     imported row of its kind and that is due more than 31 days ago (so no
 *     rule above adds it) is added as history: open, `historic`, with the
 *     basis NOT_IN_WORKBOOK_BASIS, which the row keeps while the rules give
 *     it (not_in_workbook; filed instead when a register shows it done). The
 *     rules are asked from the earliest such row's period end. Only when the
 *     input asks for it (`fillGap`: the import and the deadline check). A kind HMRC
 *     feeds is left out, as its obligations fill the gap. A second run adds
 *     nothing more, and such a row is never a move's target;
 *   - straight after a person or HMRC closed a row (`closed`, the chain's
 *     latest closed row), its successor under (c) is added however long ago
 *     it was due, live, and if it is stored as history it is put back on the
 *     worklist ('reinstate');
 *   - filed and not-needed rows (other than retired ones brought back),
 *     imported and manual rows are never changed, but for a historic
 *     successor put back on the worklist;
 *   - the rules never insert beside, update or remove a manual row (07
 *     §36.6): its key is a stored key like any other, and only open
 *     generated and retired rows are matched to them. The plan notes the
 *     open manual statutory rows (every kind but *other*) the rules
 *     disagree with instead (`manualNotes`, manualRowNotes()):
 *     manual_off_rules, a row whose key the rules no longer give, and
 *     override_stale, a row whose key the rules give with another due date,
 *     overrides included. The rules are asked about each such row's own
 *     period end, wherever it falls.
 *
 * With HMRC (07 §27.1, §27.4, §36.8; P8.55), for a client whose facts carry
 * an HMRC feed (a connected client; its feed's kinds are the synced kinds:
 * `vat_return` from the VAT feed, `mtd_update` and `self_assessment` from
 * the Income Tax feed, P8.80), each kind decided on its own:
 *   - HMRC's periods (rule `*.hmrc@…`) are matched to the stored rows by
 *     slot (matchSlots): the same kind with the nearest period end within
 *     ±10 days, the exact key first, one to one; for Self Assessment the
 *     slot is the tax year; manual and retired rows only on the exact key;
 *     a `0000` obligation is never a period, so never matched;
 *   - each period then gives one of §27.4's outcomes: insert (open whatever
 *     its due date; filed back to 24 months), adopt (the row on its key takes
 *     HMRC's values, history cleared), rekey (a generated row in its slot
 *     moves onto HMRC's period end), supersede (an imported row in its slot
 *     is closed as not needed and HMRC's row is added), file (an open row in
 *     the slot of a received return is closed as filed on HMRC's received
 *     date), refile (a row Part A's sweep marked filed on its due date takes
 *     HMRC's received date instead, P8.56d), or a flag (hmrc_manual_slot,
 *     hmrc_still_open, raised after the filing grace: two working days for
 *     VAT, one for Income Tax; hmrc_open_not_needed, hmrc_received_not_needed);
 *   - an open row of a synced kind that no HMRC period takes, up to HMRC's
 *     horizon (or any row whose rule is `*.hmrc@…`), is removed or flagged
 *     for lack of an obligation only when its whole period lies inside the
 *     window fetched in full: a rule-made row is removed (retired when
 *     touched), an HMRC row is flagged hmrc_obligation_withdrawn and kept,
 *     an imported or manual row is flagged hmrc_no_obligation (an imported
 *     VAT period end snaps to the stagger since C6.9, so a due date after the
 *     7th is no sign of a month-late period, DC-14); outside the window it
 *     is left as it is;
 *   - a `stopped` (or not authorised) feed is frozen: no insert, update,
 *     close or removal of HMRC rows or of any row up to the horizon is
 *     planned, each open HMRC row is flagged hmrc_feed_stopped, and the
 *     existing `hmrc:` flags of its kinds are kept (`hmrc.frozenKinds`; the
 *     other feed's are raised and resolved as usual);
 *   - the breaker counts the destructive steps on the synced kinds and on
 *     HMRC rows (close, file, supersede, remove, retire, rekey or move, and
 *     a due date moved later by more than 7 days, and each open HMRC row it
 *     would flag withdrawn) and marks the client held over 2 of them, when
 *     every open row of a synced kind would be removed or superseded, or
 *     when every open HMRC row of a synced kind would be flagged withdrawn
 *     (an empty obligations list, 07 §28); for a held client each withdrawn
 *     row is left as it is and not flagged: its flag waits in
 *     `hmrc.heldFlags` behind a held step that, once a partner accepts,
 *     keeps the row open and ends its basis with WITHDRAWN_SUFFIX (OD-80).
 *     A row whose basis says so is flagged on every later run and is not
 *     counted again, until HMRC lists the period again and its own basis
 *     comes back; applyFacts holds only the counted steps;
 *   - a change of rule alone is counted as reversioned, as for the rules.
 * A client with no HMRC feed is planned exactly as before (`hmrc` null).
 */
import type { DeadlineStatus } from '../contracts/compliance'
import { isEnglandWalesBankHoliday } from './bank-holidays'
import { isNoLongerClient, type ClientStanding } from './client-status'
import { addDays, addMonths, addYears, compareDates, dayOfWeek, daysBetween, formatCivilDate, isCivilDate, type CivilDate } from './dates'
import {
  DEADLINE_KIND_INFO,
  deadlineOccurrences,
  deadlinePeriod,
  doneWord,
  hmrcOutsideService,
  inferVatCadence,
  itsaFeedObligations,
  type DeadlineFacts,
  type DeadlineKind,
  type DeadlineOccurrence,
  type HmrcFeed,
  type HmrcFeedState,
  type HmrcObligation
} from './deadlines'

/** New deadlines are added when due no more than this many days ago (but a closed row's successor, straight after the close)… */
export const CREATE_LOOKBACK_DAYS = 31
/** …and, under rule (a), due within this many days ahead. */
export const CREATE_HORIZON_DAYS = 365
/** The rules are asked for periods ending from this many years ago, or from the oldest open or retired generated row's (or a row just closed's) period end if that is earlier… */
const RANGE_LOOKBACK_YEARS = 2
/** …to this many months ahead, or to the latest open or retired generated row's period end if that is later (an 18-month period's deadlines, and the successors of a CT payment and a re-declaration, are always in range). */
const RANGE_AHEAD_MONTHS = 42

/** The kinds added only when due within the year (rule (a)): each is due within a year of the one before anyway, and HMRC is their source. */
export const WITHIN_YEAR_ONLY: ReadonlySet<DeadlineKind> = new Set<DeadlineKind>(['vat_return', 'cis_return', 'mtd_update'])

/**
 * Why a deadline was added, as the client's audit entry names it: (a) due within the year, (b) its period has started, (c) the next after the latest closed one;
 * or, as history, a period between the last imported row of its kind and today − 31 days that the workbook does not have (not_in_workbook, C6.12).
 */
export type DeadlineInsertReason = 'due_within_year' | 'period_started' | 'next_after_closed' | 'not_in_workbook' | 'hmrc_outstanding' | 'hmrc_received'

/** The basis of a period the workbook skipped, added as history (C6.12, DC-5): whether it was filed is unknown. Kept while the row keeps it. */
export const NOT_IN_WORKBOOK_BASIS = 'Not in the workbook; outcome unknown'

/** The note on a deadline a register shows as done. */
export const REGISTER_DONE_NOTE = 'Recorded on the workplace pension register.'

/** The note on a row whose sweep-made filing date HMRC's received date replaced (07 §27.4). */
export const HMRC_FILING_DATE_NOTE = 'Filing date from HMRC'

/** The start of a retired row's rule: 'retired:vat.1m7d@2026.10'. */
export const RETIRED_RULE_PREFIX = 'retired:'

/** Whether a stored row is one the rules retired (and may bring back). */
export const isRetired = (s: { origin: string; status: string; rule: string }): boolean => s.origin === 'generated' && s.status === 'not_needed' && s.rule.startsWith(RETIRED_RULE_PREFIX)

/** The kinds whose open rows move in place onto the period that replaces theirs. */
const MOVES_IN_PLACE: ReadonlySet<DeadlineKind> = new Set(['accounts', 'ct600', 'ct_payment', 'confirmation_statement'])

/** A stored deadline, as much of it as the plan reads. */
export interface StoredDeadline {
  id: number
  kind: DeadlineKind
  periodEnd: CivilDate
  periodStart: CivilDate | null
  taxYear: string | null
  source: string
  dueDate: CivilDate
  basis: string
  rule: string
  origin: 'generated' | 'manual' | 'imported'
  status: DeadlineStatus
  assigneeId: number | null
  note: string | null
  /** What else links to it, in words ('an HMRC submission'); empty when nothing does. */
  linkedBy: readonly string[]
  /** Kept as history: open with no known outcome, hidden from the open lists (0503_deadline_historic). Left out, a live row. */
  historic?: boolean
  /** The day it was filed, when it is; read for HMRC's filing grace (hmrc_still_open). Left out, the due date stands in. */
  doneOn?: CivilDate | null
  /**
   * Filed by Part A's sweep (*Mark filed on the due date*, P5.15) and not
   * changed since: filed, `done_on` equal to its due date, and a
   * `deadlines.sweep` audit entry on it. HMRC's received date replaces its
   * filing date (07 §27.4). Left out, false.
   */
  sweptFiled?: boolean
}

/** A row a person or HMRC has just closed (filed, paid or marked not needed), and the day it was. */
export interface JustClosed {
  id: number
  on: CivilDate
}

export interface DeadlinePlanInput {
  /**
   * Whether the practice still acts for the client, who looks after it (a
   * new deadline's assignee; a row given to anyone else was given away by
   * hand), and the day the business ceased to exist (clients.ceased_on, when
   * it is recorded): nothing whose period opens after it is added.
   */
  client: ClientStanding & { assignedTo: number | null; ceasedOn?: CivilDate | null }
  facts: DeadlineFacts
  /** Every deadline stored for the client, in any origin or status, in the order they were read. */
  stored: readonly StoredDeadline[]
  today: CivilDate
  /**
   * The row a person or HMRC has just closed, when the rules run straight
   * after it: if it is the latest closed row of its chain, the successor is
   * added whatever its due date, and put back on the worklist if it is
   * stored as history. Left out (the background check, the import, a change
   * to the client), every new row is due no more than 31 days ago.
   */
  closed?: JustClosed | null
  /**
   * Fill the gap since the workbook as history (C6.12): the main process's
   * applyFacts asks for it at the import commit and from the deadline
   * check. Left out, no period is added as history.
   */
  fillGap?: boolean
}

/** A deadline the plan adds. */
export interface NewDeadline {
  kind: DeadlineKind
  periodEnd: CivilDate
  periodStart: CivilDate | null
  taxYear: string | null
  source: string
  dueDate: CivilDate
  basis: string
  rule: string
  status: 'open' | 'filed'
  assigneeId: number | null
  doneOn: CivilDate | null
  note: string | null
  /** Added as history (open, no known outcome, in no open list): a period the workbook skipped (C6.12). Left out, a live row. */
  historic?: boolean
}

/** The values the rules give a row they keep: written by an update, a move and a revival. */
interface RuleValues {
  dueDate: CivilDate
  basis: string
  rule: string
  periodStart: CivilDate | null
  taxYear: string | null
}

/** One change to the stored deadlines. Steps run in the order given. */
export type DeadlineStep =
  /** An untouched open generated row the rules no longer give: deleted, and its notifications marked done. */
  | { action: 'remove'; id: number }
  /** A touched open generated row the rules no longer give: marked not needed with this rule and reason, and its notifications marked done. */
  | { action: 'retire'; id: number; rule: string; reason: string }
  /** An open generated row whose due date, basis, rule, period start or tax year changed: these five values are written. */
  | ({ action: 'update'; id: number } & RuleValues)
  /** An open generated row moved in place onto the period that replaces its own: its period end and these five values are written. */
  | ({ action: 'move'; id: number; periodEnd: CivilDate } & RuleValues)
  /** A retired row on a key the rules give again: open again, with these five values. */
  | ({ action: 'revive'; id: number } & RuleValues)
  /** An open generated row a register shows as done: filed on that date, with the note unless it has one, and its notifications marked done. */
  | { action: 'close'; id: number; doneOn: CivilDate; note: string }
  /** A historic open row, the successor of the row just closed: no longer historic, so it is back on the worklist. */
  | { action: 'reinstate'; id: number }
  /** A deadline added, and the rule it was added under. */
  | ({ action: 'insert'; reason: DeadlineInsertReason } & NewDeadline)
  /** An open row on the key of an open HMRC period: HMRC's five values are written, and it is no longer historic when `clearHistoric`. Origin, assignee and note are kept. */
  | ({ action: 'adopt'; id: number; clearHistoric: boolean } & RuleValues)
  /** An open generated row in the slot of an open HMRC period with another end: moved onto HMRC's period end with HMRC's five values, keeping its id and assignee, and no longer historic. */
  | ({ action: 'rekey'; id: number; periodEnd: CivilDate; clearHistoric: boolean } & RuleValues)
  /** An open imported row in the slot of an open HMRC period with another end: closed as not needed with this reason (HMRC's row is added beside it). */
  | { action: 'supersede'; id: number; reason: string }
  /** An open row in the slot of a return HMRC received: filed on the received date, by nobody, with this note, no longer historic, and its notifications marked done. */
  | { action: 'file'; id: number; doneOn: CivilDate; note: string; clearHistoric: boolean }
  /** A row Part A's sweep marked filed on its due date, in the slot of a return HMRC received on another day: its filing date becomes HMRC's, with this note; status, who filed it, assignee and reminders are kept. */
  | { action: 'refile'; id: number; doneOn: CivilDate; note: string }
  /** An imported row with no register, on the key of the one register the rules key its kind to (C6.6, DC-12): its source becomes the register's, so it is that deadline, not one beside it. Nothing else changes. */
  | { action: 'claim'; id: number; source: string }

export interface DeadlinePlanCounts {
  /** Deadlines put on the open list: added, or brought back. */
  added: number
  /** Of those added, retired rows brought back. */
  revived: number
  /** Of those added, historic rows put back on the worklist because the row before them was just closed. */
  reinstated: number
  /** Open deadlines taken off the open list because the rules no longer give them: deleted, or retired. */
  removed: number
  /** Of those removed, the touched ones kept as not needed. */
  retired: number
  /** Open deadlines changed in place: a new due date or basis, or a new period. */
  updated: number
  /** Of those updated, the ones moved onto a new period. */
  moved: number
  /** Open deadlines whose rule's version alone changed (not counted as updated). */
  reversioned: number
  /** Open deadlines a register showed were already done (a re-declaration made). */
  closedByRegister: number
}

/** A deadline's audit before and after, as the log records it. */
interface AuditedDue {
  due_date: CivilDate
  basis: string
}

export interface DeadlinePlanAudit {
  /** What changed, for the summary after the client's name: 'added 3, removed 1 that no longer applied'. */
  summary: string
  /** Rows added, each with the rule it was added under. */
  added: Array<{ deadline: string; reason: DeadlineInsertReason }>
  removed: string[]
  changed: Array<{ deadline: string; before: AuditedDue; after: AuditedDue }>
  /** Rows moved onto a new period; left out when there are none. */
  moved?: Array<{ deadline: string; before: AuditedDue & { period_end: CivilDate }; after: AuditedDue & { period_end: CivilDate } }>
  /** Rows kept as not needed; left out when there are none. */
  retired?: string[]
  /** Retired rows brought back; left out when there are none. */
  revived?: string[]
  /** Historic rows put back on the worklist; left out when there are none. */
  reinstated?: string[]
  /** Imported rows replaced by HMRC's record of the period; left out when there are none. */
  superseded?: string[]
  /** Open rows closed as filed because HMRC received the return; left out when there are none. */
  filed?: string[]
  /** Rows the sweep marked filed on their due date, given HMRC's received date instead; left out when there are none. */
  refiled?: string[]
  /** Imported rows taken as the deadline of their PAYE scheme or pension (C6.6); left out when there are none. */
  linked?: string[]
}

/** A data issue the plan asks applyFacts to raise (prefix `hmrc:<clientId>:`), from 07 §27.4. */
export type HmrcFlagCode =
  | 'hmrc_manual_slot'
  | 'hmrc_still_open'
  | 'hmrc_open_not_needed'
  | 'hmrc_received_not_needed'
  | 'hmrc_no_obligation'
  | 'hmrc_obligation_withdrawn'
  | 'hmrc_feed_stopped'
  | 'hmrc_before_service'
  | 'hmrc_after_service'
  | 'hmrc_after_stop'

export interface HmrcFlag {
  code: HmrcFlagCode
  severity: 'info' | 'warning' | 'error'
  /** The stored row it is about; null for a period this plan inserts or one with no stored row, which `kind` and `periodEnd` name. */
  deadlineId: number | null
  kind: DeadlineKind
  periodEnd: CivilDate
  /** What the person sees, from 07 §27.4. */
  message: string
}

/** The circuit breaker's count for one client (07 §27.1). */
export interface DeadlineBreaker {
  /** Destructive steps on the synced kinds and on HMRC rows, and the open HMRC rows HMRC no longer lists that no partner has accepted yet (P8.65k, OD-80). */
  destructive: number
  /** The indexes (in `steps`) of the steps it counts: the ones a held plan holds. */
  counted: number[]
  /** Whether the client is held: more than 2 destructive steps, every open row of a synced kind removed or superseded, or every open HMRC row of a synced kind no longer listed. */
  held: boolean
  /** Why it is held, in words; null when it is not. */
  why: string | null
}

/** What HMRC's feed made of the plan, for a connected client. */
export interface HmrcPlan {
  /** The kinds HMRC feeds for the client. */
  synced: DeadlineKind[]
  /** Some feed is stopped (or not authorised): `frozenKinds` says which kinds it freezes. */
  frozen: boolean
  /**
   * The synced kinds whose feed is frozen (07 §27.1, *When the feed stops*):
   * their HMRC rows are kept as they are, and their existing `hmrc:` flags
   * are neither raised again nor resolved, while the other feed's flags are
   * raised and resolved as usual. Empty while every feed is live.
   */
  frozenKinds: DeadlineKind[]
  flags: HmrcFlag[]
  /**
   * The `hmrc_obligation_withdrawn` flags of a held client's rows (OD-80):
   * not raised while the client is held; each belongs to the held step on
   * its deadline and is raised when that step applies (a partner accepted).
   * Empty when the client is not held.
   */
  heldFlags: HmrcFlag[]
  breaker: DeadlineBreaker
  /** Open rows closed as filed on HMRC's received date. */
  filed: number
  /** Imported rows replaced by HMRC's record. */
  superseded: number
  /** Rows the sweep marked filed whose filing date became HMRC's received date. */
  refiled: number
}

/** What the plan notes about an open manual statutory row the rules disagree with (07 §36.6). */
export type ManualRowNoteCode = 'manual_off_rules' | 'override_stale'

/** The start of an override's rule: 'manual:override:{origin}:{old rule}' (src/main/records/compliance/manual.ts). */
export const OVERRIDE_RULE_PREFIX = 'manual:override:'

export interface ManualRowNote {
  code: ManualRowNoteCode
  /** The manual row it is about. */
  deadlineId: number
  kind: DeadlineKind
  periodEnd: CivilDate
  /** The row's own due date. */
  dueDate: CivilDate
  /** override_stale: the due date the rules give its key; null for manual_off_rules. */
  rulesDueDate: CivilDate | null
  /** Whether the row is an override of a generated or imported row (its rule starts with OVERRIDE_RULE_PREFIX). */
  override: boolean
  /** What the person sees. */
  message: string
}

export interface DeadlinePlan {
  steps: DeadlineStep[]
  counts: DeadlinePlanCounts
  /** The audit entry's content; null when nothing changes but rules' versions, and then nothing is written for the client. */
  audit: DeadlinePlanAudit | null
  /** HMRC's part, for a client whose facts carry an HMRC feed; null for any other client, which never passes through the breaker. */
  hmrc: HmrcPlan | null
  /** The open manual statutory rows the rules disagree with, in the order stored (manualRowNotes()); nothing is changed for them. Empty for a client the practice no longer acts for. */
  manualNotes: ManualRowNote[]
}

/** The key a stored row and a rule's deadline are matched on. */
export const deadlineKey = (d: { kind: string; periodEnd: CivilDate; source: string }): string => `${d.kind}|${d.periodEnd}|${d.source}`

/** 'VAT return · Period ending 30 Sep 2026 · due 7 Nov 2026', for the audit log. */
const describe = (d: { kind: DeadlineKind; periodEnd: CivilDate; periodStart?: CivilDate | null; taxYear?: string | null; dueDate: CivilDate }): string =>
  `${DEADLINE_KIND_INFO[d.kind].label} · ${deadlinePeriod(d)} · due ${formatCivilDate(d.dueDate)}`

/** 'a, b and c'. */
const listWords = (items: readonly string[]): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

/**
 * Why a row the rules no longer give is kept rather than deleted, in words
 * ('has a note and is overdue'); null when it is untouched. A row given to
 * someone other than the client's person was given away by hand: a
 * deadline starts with the client's person and follows the client
 * (followAssignment).
 */
export function touchedBecause(s: StoredDeadline, client: { assignedTo: number | null }, today: CivilDate): string | null {
  const why: string[] = []
  if (s.note !== null && s.note.trim() !== '') why.push('has a note')
  if (s.assigneeId !== null && s.assigneeId !== client.assignedTo) why.push('was given to someone by hand')
  for (const link of s.linkedBy) why.push(`has ${link} linked to it`)
  if (compareDates(s.dueDate, today) < 0) why.push('is overdue')
  return why.length ? listWords(why) : null
}

/** The not-needed reason a retired row is given. */
export const retiredReason = (because: string): string => `No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it ${because}.`

/** A period as first and last day; a stored row with no period start is taken as the year to its period end. */
const storedPeriod = (s: StoredDeadline): { start: CivilDate; end: CivilDate } => ({ start: s.periodStart ?? addDays(addYears(s.periodEnd, -1), 1), end: s.periodEnd })
const occurrencePeriod = (o: DeadlineOccurrence): { start: CivilDate; end: CivilDate } => ({ start: o.periodStart ?? o.opensOn, end: o.periodEnd })

/** Days two periods share (0 when they don't meet). */
function overlapDays(a: { start: CivilDate; end: CivilDate }, b: { start: CivilDate; end: CivilDate }): number {
  const start = compareDates(a.start, b.start) > 0 ? a.start : b.start
  const end = compareDates(a.end, b.end) < 0 ? a.end : b.end
  return compareDates(start, end) > 0 ? 0 : daysBetween(start, end) + 1
}

const ruleValues = (o: DeadlineOccurrence): RuleValues => ({ dueDate: o.dueDate, basis: o.basis, rule: o.rule, periodStart: o.periodStart ?? null, taxYear: o.taxYear ?? null })

/**
 * Which open rows the rules no longer give move onto which deadlines the
 * plan would add: same kind and source, one to one, the pairs with the
 * largest overlap first (then the row read first, then the rules' order).
 * Gives the occurrence each moved row's index (in `rows`) takes.
 */
function matchMoves(rows: readonly StoredDeadline[], candidates: readonly DeadlineOccurrence[]): Map<number, DeadlineOccurrence> {
  const pairs: Array<{ row: number; occurrence: number; days: number }> = []
  rows.forEach((s, row) => {
    if (!MOVES_IN_PLACE.has(s.kind)) return
    candidates.forEach((o, occurrence) => {
      if (o.kind !== s.kind || o.source !== s.source) return
      const days = overlapDays(storedPeriod(s), occurrencePeriod(o))
      if (days > 0) pairs.push({ row, occurrence, days })
    })
  })
  pairs.sort((a, b) => b.days - a.days || a.row - b.row || a.occurrence - b.occurrence)
  const moves = new Map<number, DeadlineOccurrence>()
  const taken = new Set<number>()
  for (const p of pairs) {
    if (moves.has(p.row) || taken.has(p.occurrence)) continue
    moves.set(p.row, candidates[p.occurrence])
    taken.add(p.occurrence)
  }
  return moves
}

/** A source the rules key a register's deadlines on: a PAYE scheme's payroll year end ('payroll:2'), a pension's re-declaration ('pension:3'). */
const REGISTER_SOURCE = /^(payroll|pension):/

/** What a register-keyed deadline belongs to, in words. */
const registerNoun = (kind: DeadlineKind): string => (kind === 'pension_redeclaration' ? 'pension' : 'PAYE scheme')

/**
 * One row per obligation (C6.6, DC-12): which imported rows with no register
 * (source '', as the workbook brings them) are the deadline the rules key
 * to a register, by the row's id. A row is claimed for a deadline the rules
 * give of its kind and period end on a register's key nothing is stored on,
 * when the rules key that kind to one register alone; with two (two PAYE
 * schemes, two pensions), the row could be either's and none is claimed.
 * The unique key (client, kind, period end, source) allows one such row a
 * period, so each is claimed once.
 */
function registerClaims(stored: readonly StoredDeadline[], occurrences: readonly DeadlineOccurrence[]): Map<number, DeadlineOccurrence> {
  const registers = new Map<DeadlineKind, Set<string>>()
  for (const o of occurrences) if (REGISTER_SOURCE.test(o.source)) registers.set(o.kind, (registers.get(o.kind) ?? new Set<string>()).add(o.source))
  const claims = new Map<number, DeadlineOccurrence>()
  if (registers.size === 0) return claims
  const storedKeys = new Set(stored.map(deadlineKey))
  const loose = new Map(stored.filter((s) => s.origin === 'imported' && s.source === '').map((s) => [`${s.kind}|${s.periodEnd}`, s]))
  for (const o of occurrences) {
    if (!REGISTER_SOURCE.test(o.source) || registers.get(o.kind)!.size !== 1 || storedKeys.has(deadlineKey(o))) continue
    const s = loose.get(`${o.kind}|${o.periodEnd}`)
    if (s && !claims.has(s.id)) claims.set(s.id, o)
  }
  return claims
}

/** A chain of deadlines: one kind from one source ('ct_payment|', 'pension_redeclaration|pension:3'). */
const chainOf = (d: { kind: string; source: string }): string => `${d.kind}|${d.source}`

/** A stored row that counts as closed for rule (c): filed or not needed, by anyone, but not retired by the rules. */
const isClosed = (s: StoredDeadline): boolean => s.status !== 'open' && !isRetired(s)

interface Additions {
  /** The deadlines to add (or move a row onto), by key, with the rule each comes under. */
  reasons: Map<string, DeadlineInsertReason>
  /** Historic rows to put back on the worklist: the stored successor of the row just closed. */
  reinstate: StoredDeadline[]
}

/**
 * Which of the rules' deadlines are added, and under which rule (see the top
 * of this file). `closing` is the open or retired rows a register closes in
 * this plan, which count as closed already. Each chain is read in period
 * order, so a deadline added already done (a re-declaration the register
 * shows as made) is closed too, and the next one is its successor: the plan
 * a second run makes with the same facts is empty.
 */
function additions(input: DeadlinePlanInput, occurrences: readonly DeadlineOccurrence[], closing: ReadonlySet<number>, gapAfter: ReadonlyMap<DeadlineKind, CivilDate>): Additions {
  const { today, stored } = input
  const earliest = addDays(today, -CREATE_LOOKBACK_DAYS)
  const withinYear = addDays(today, CREATE_HORIZON_DAYS)
  const ceasedOn = input.client.ceasedOn ?? null
  const storedByKey = new Map<string, StoredDeadline>(stored.map((s) => [deadlineKey(s), s]))

  // The latest closed row of each chain, by period end.
  const latest = new Map<string, { periodEnd: CivilDate; id: number | null }>()
  for (const s of stored) {
    if (!isClosed(s) && !closing.has(s.id)) continue
    const last = latest.get(chainOf(s))
    if (!last || compareDates(s.periodEnd, last.periodEnd) > 0) latest.set(chainOf(s), { periodEnd: s.periodEnd, id: s.id })
  }

  const reasonFor = (o: DeadlineOccurrence, successor: boolean, afterClose: boolean): DeadlineInsertReason | null => {
    if (ceasedOn && compareDates(o.opensOn, ceasedOn) > 0) return null
    const recent = compareDates(o.dueDate, earliest) >= 0
    if (recent && compareDates(o.dueDate, withinYear) <= 0) return 'due_within_year'
    if (!WITHIN_YEAR_ONLY.has(o.kind)) {
      if (recent && compareDates(o.opensOn, today) <= 0) return 'period_started'
      if (successor && (recent || afterClose)) return 'next_after_closed'
    }
    // The gap since the workbook (C6.12, DC-5): a period after the last imported row of its kind, due before the window, is kept as history.
    const lastImported = gapAfter.get(o.kind)
    if (!recent && lastImported && compareDates(o.periodEnd, lastImported) > 0) return 'not_in_workbook'
    return null
  }

  const chains = new Map<string, DeadlineOccurrence[]>()
  for (const o of occurrences) {
    const list = chains.get(chainOf(o))
    if (list) list.push(o)
    else chains.set(chainOf(o), [o])
  }
  const reasons = new Map<string, DeadlineInsertReason>()
  const reinstate: StoredDeadline[] = []
  for (const [chain, list] of chains) {
    let last = latest.get(chain) ?? null
    // Straight after a close, the successor of the row closed (the chain's latest) is added whatever its due date.
    let afterClose = !!input.closed && last !== null && last.id === input.closed.id && !WITHIN_YEAR_ONLY.has(list[0].kind)
    let looking = last !== null
    for (const o of [...list].sort((a, b) => compareDates(a.periodEnd, b.periodEnd))) {
      const successor = looking && compareDates(o.periodEnd, last!.periodEnd) > 0
      if (successor) looking = false
      const key = deadlineKey(o)
      const kept = storedByKey.get(key)
      if (kept) {
        if (successor && afterClose && kept.status === 'open' && kept.historic) reinstate.push(kept)
        continue
      }
      const reason = reasonFor(o, successor, successor && afterClose)
      if (!reason) continue
      reasons.set(key, reason)
      // Added already done, it is the chain's latest closed row, and the next one is its successor.
      if (o.doneOn && (last === null || compareDates(o.periodEnd, last.periodEnd) > 0)) {
        last = { periodEnd: o.periodEnd, id: null }
        looking = true
        afterClose = false
      }
    }
  }
  return { reasons, reinstate }
}

// ── HMRC (07 §27.1, §27.4; P8.55) ───────────────────────────────────────────

/** A slot reaches this many days either side of HMRC's period end: VAT quarter ends are at least 89 days apart and month ends 28, so a match never jumps to the neighbouring period. */
export const SLOT_DAYS = 10
/** HMRC's received returns are added as filed for periods ending up to this many months ago (the history start, OD-40). */
export const HMRC_HISTORY_MONTHS = 24
/** A due date moved later by more than this many days is a destructive step for the breaker. */
export const BREAKER_LATER_DAYS = 7
/** A client is held when its plan has more than this many destructive steps. */
export const BREAKER_MAX_STEPS = 2

/** The kinds whose slot is the tax year, not the nearest period end. */
const TAX_YEAR_SLOTS: ReadonlySet<DeadlineKind> = new Set<DeadlineKind>(['self_assessment'])
/** Feeds that are frozen: nothing HMRC confirmed changes, and nothing is removed. */
const FROZEN_STATES: ReadonlySet<HmrcFeedState> = new Set<HmrcFeedState>(['stopped', 'not_authorised'])
/** Feeds whose obligations are still used, but under which nothing is removed or flagged for lack of an obligation. */
const NO_REMOVAL_STATES: ReadonlySet<HmrcFeedState> = new Set<HmrcFeedState>(['insolvent', 'not_found'])

/** Whether a rule is one of HMRC's ('vat.hmrc@2026.12'); a retired one ('retired:vat.hmrc@…') is not. */
export const isHmrcRule = (rule: string): boolean => /^[a-z0-9_.]*\.hmrc@/.test(rule)

/**
 * Which stored row each of HMRC's periods takes (07 §27.1, *Slots*): the
 * same kind and source, the exact key first, then the nearest period end
 * within ±10 days (for Self Assessment, the same tax year), one to one, the
 * closest pairs first (then the row read first, then HMRC's order). Manual
 * and retired rows are matched only on the exact key. Gives each matched
 * period's index its row's index.
 */
export function matchSlots(periods: readonly Pick<DeadlineOccurrence, 'kind' | 'periodEnd' | 'source' | 'taxYear'>[], rows: readonly StoredDeadline[]): Map<number, number> {
  const pairs: Array<{ period: number; row: number; rank: number; days: number }> = []
  periods.forEach((o, period) => {
    rows.forEach((s, row) => {
      if (s.kind !== o.kind || s.source !== o.source) return
      if (deadlineKey(s) === deadlineKey(o)) return void pairs.push({ period, row, rank: 0, days: 0 })
      if (s.origin === 'manual' || isRetired(s)) return
      if (TAX_YEAR_SLOTS.has(o.kind)) {
        if (o.taxYear && s.taxYear === o.taxYear) pairs.push({ period, row, rank: 1, days: 0 })
        return
      }
      const days = Math.abs(daysBetween(s.periodEnd, o.periodEnd))
      if (days <= SLOT_DAYS) pairs.push({ period, row, rank: 1, days })
    })
  })
  pairs.sort((a, b) => a.rank - b.rank || a.days - b.days || a.row - b.row || a.period - b.period)
  const out = new Map<number, number>()
  const taken = new Set<number>()
  for (const p of pairs) {
    if (out.has(p.period) || taken.has(p.row)) continue
    out.set(p.period, p.row)
    taken.add(p.row)
  }
  return out
}

/** The months one period of the feed lasts, for a row with no start: HMRC's cadence, else the record's stagger, else a year (the longest, so the safest). */
function periodMonths(feed: HmrcFeed, facts: DeadlineFacts): number {
  const cadence = inferVatCadence(feed.obligations) ?? facts.vatStagger
  if (cadence === 'monthly') return 1
  if (cadence === '1' || cadence === '2' || cadence === '3') return 3
  return 12
}

/**
 * Whether a stored row's whole period lies inside the window fetched in
 * full (07 §27.1): its start on or after `from` (for a row with no start,
 * its end at least one period length after `from`), and its end on or
 * before `to`. Safe whether HMRC filters on a period's start, end or
 * overlap (A4 h).
 */
export function insideWindow(s: Pick<StoredDeadline, 'periodStart' | 'periodEnd'>, window: { from: CivilDate; to: CivilDate } | null, months: number): boolean {
  if (!window || compareDates(s.periodEnd, window.to) > 0) return false
  if (s.periodStart) return compareDates(s.periodStart, window.from) >= 0
  return compareDates(s.periodEnd, addMonths(window.from, months)) >= 0
}

/** HMRC's filing grace in working days: VAT's two, Income Tax's one (07 §27.4). */
export const VAT_GRACE_WORKING_DAYS = 2
export const INCOME_TAX_GRACE_WORKING_DAYS = 1

/**
 * The last day of HMRC's filing grace for a return filed on `filedOn`: the
 * end of the `workingDays`th working day after it (weekends and England and
 * Wales bank holidays skipped; 07 §27.4). VAT's is the second, Income Tax's
 * the next.
 */
export function filingGraceEnds(filedOn: CivilDate, workingDays: number = VAT_GRACE_WORKING_DAYS): CivilDate {
  let day = filedOn
  for (let working = 0; working < workingDays; ) {
    day = addDays(day, 1)
    const weekday = dayOfWeek(day)
    if (weekday !== 0 && weekday !== 6 && !isEnglandWalesBankHoliday(day)) working += 1
  }
  return day
}

/** 'Replaced by HMRC’s record of this period (1 Jan 2026–31 Mar 2026)'. */
const supersededReason = (o: DeadlineOccurrence): string => `Replaced by HMRC’s record of this period (${formatCivilDate(o.periodStart ?? o.opensOn)}–${formatCivilDate(o.periodEnd)})`
/** The note on a row HMRC shows as received. */
export const hmrcReceivedNote = (received: CivilDate): string => `HMRC shows this return received on ${formatCivilDate(received)}.`

/** A row closed as filed because HMRC received its return, in the audit and the counts. */
const filedBy =
  (d: { kind: DeadlineKind; periodEnd: CivilDate; periodStart?: CivilDate | null; taxYear?: string | null; dueDate: CivilDate }) =>
  (a: AuditLists, c: Tally): void => {
    a.filed.push(describe(d))
    c.filed += 1
  }

/** '1 Jul 2026 to 30 Sep 2026': an HMRC period in a flag's words. */
const periodWords = (o: DeadlineOccurrence): string => `${formatCivilDate(o.periodStart ?? o.opensOn)} to ${formatCivilDate(o.periodEnd)}`

/** What a frozen feed's open HMRC row adds to its basis (07 §27.1, *When the feed stops*). */
/** " (as at {day})" when the day of the last good sync is known, else nothing (07 §27.4, rows *hmrc_still_open* and *The feed stops*). */
const asAtNote = (asAt: CivilDate | null | undefined): string => (asAt ? ` (as at ${formatCivilDate(asAt)})` : '')
export const staleSuffix = (asAt: CivilDate | null): string => (asAt ? ` (HMRC’s record as at ${formatCivilDate(asAt)}; no longer updated)` : ' (HMRC’s record; no longer updated)')
/** A basis without the stale suffix it was given while the feed was stopped. */
const withoutStaleSuffix = (basis: string): string => basis.replace(/ \(HMRC’s record(?: as at [^;)]*)?; no longer updated\)$/, '')

/**
 * The day HMRC stopped listing a stored row's period (07 §27.4, *HMRC stops
 * listing an obligation*): the `goneSince` of the feed's gone obligation
 * ending nearest the row's period end, within a slot; the latest day when
 * several end there (one per business), since the period went only when
 * the last of them did. Null when none is known.
 */
const goneSinceOf = (s: StoredDeadline, gone: readonly HmrcObligation[] | undefined): CivilDate | null => {
  const off = (o: HmrcObligation): number => Math.abs(daysBetween(o.end, s.periodEnd))
  const dated = (gone ?? []).filter((o) => o.goneSince && isCivilDate(o.end) && off(o) <= SLOT_DAYS)
  if (!dated.length) return null
  const closest = Math.min(...dated.map(off))
  return dated
    .filter((o) => off(o) === closest)
    .map((o) => o.goneSince!)
    .reduce((a, b) => (compareDates(a, b) >= 0 ? a : b))
}
/** " (since {day})" when the day HMRC stopped listing the period is known, else nothing (07 §27.4). */
const sinceNote = (day: CivilDate | null): string => (day ? ` (since ${formatCivilDate(day)})` : '')

/** The values of a stored row the rules' values are compared with. */
const storedValues = (s: StoredDeadline): RuleValues => ({ dueDate: s.dueDate, basis: s.basis, rule: s.rule, periodStart: s.periodStart, taxYear: s.taxYear })

/**
 * One kind HMRC feeds, as decideHmrc() reads it: the feed's obligations of
 * that kind, the months one period lasts (for a row with no start), the
 * filing grace and what the client is identified by at HMRC.
 */
interface HmrcFeedView {
  kind: DeadlineKind
  feed: HmrcFeed
  months: number
  graceDays: number
  identifier: string
}

/** The kinds HMRC feeds for a client: VAT returns from the VAT feed; quarterly updates and the MTD tax return from the Income Tax feed. */
function hmrcFeedViews(facts: DeadlineFacts): HmrcFeedView[] {
  const out: HmrcFeedView[] = []
  const vat = facts.hmrc?.vat ?? null
  if (vat) out.push({ kind: 'vat_return', feed: vat, months: periodMonths(vat, facts), graceDays: VAT_GRACE_WORKING_DAYS, identifier: 'the VAT number' })
  const itsa = facts.hmrc?.itsa ?? null
  if (itsa) {
    const { statuses: _statuses, agentType: _agentType, ...rest } = itsa
    for (const [kind, months] of [
      ['mtd_update', 3],
      ['self_assessment', 12]
    ] as const) {
      const gone = rest.gone?.filter((o) => o.kind === (kind === 'mtd_update' ? 'quarterly' : 'tax_return'))
      out.push({ kind, feed: { ...rest, obligations: itsaFeedObligations(itsa, kind), gone }, months, graceDays: INCOME_TAX_GRACE_WORKING_DAYS, identifier: 'the National Insurance number' })
    }
  }
  return out
}

/** What HMRC's feed decides for a connected client, before the rules plan the rest. */
interface HmrcDecisions {
  /** Steps on rows and periods HMRC's feed decides, in the order they run. */
  steps: Array<{ step: DeadlineStep; record: (a: AuditLists, c: Tally) => void }>
  /** Stored rows the rules must leave alone: HMRC's feed decided them (or left them as they are). */
  handled: Set<number>
  /** HMRC's periods: left out of what the rules add, remove or move. */
  periods: Set<DeadlineOccurrence>
  flags: HmrcFlag[]
}

/** The audit lists, as planDeadlineChanges fills them. */
interface AuditLists {
  added: DeadlinePlanAudit['added']
  removed: string[]
  changed: DeadlinePlanAudit['changed']
  moved: NonNullable<DeadlinePlanAudit['moved']>
  retired: string[]
  reinstated: string[]
  revived: string[]
  superseded: string[]
  filed: string[]
  refiled: string[]
}

/** The counts, with HMRC's three of its own. */
/** The counts, with the HMRC outcomes and the skipped periods added as history (C6.12), which the plan's counts leave out. */
type Tally = DeadlinePlanCounts & { filed: number; superseded: number; refiled: number; history: number }

function decideHmrc(input: DeadlinePlanInput, view: HmrcFeedView, occurrences: readonly DeadlineOccurrence[], rulesGive: ReadonlySet<string>): HmrcDecisions {
  const { today, stored, facts } = input
  const { kind, feed } = view
  const out: HmrcDecisions = { steps: [], handled: new Set(), periods: new Set(), flags: [] }
  const frozen = FROZEN_STATES.has(feed.state)
  const ends = feed.obligations.filter((o) => o.marker !== 'outside' && isCivilDate(o.end)).map((o) => o.end)
  const horizon = ends.length ? ends.reduce((a, b) => (compareDates(a, b) >= 0 ? a : b)) : null
  const periods = occurrences.filter((o) => o.kind === kind && isHmrcRule(o.rule))
  for (const o of periods) out.periods.add(o)
  const rows = stored.filter((s) => s.kind === kind)
  const flag = (s: StoredDeadline, code: HmrcFlagCode, severity: HmrcFlag['severity'], message: string): void => {
    out.flags.push({ code, severity, deadlineId: s.id, kind: s.kind, periodEnd: s.periodEnd, message })
  }
  /** A flag on HMRC's period: on the stored row in its slot, or on the period itself (no row yet, or one this plan inserts). */
  const flagPeriod = (o: DeadlineOccurrence, s: StoredDeadline | undefined, code: HmrcFlagCode, message: string): void => {
    if (s) flag(s, code, 'warning', message)
    else out.flags.push({ code, severity: 'warning', deadlineId: null, kind: o.kind, periodEnd: o.periodEnd, message })
  }
  const upToHorizon = (s: StoredDeadline): boolean => horizon !== null && compareDates(s.periodEnd, horizon) <= 0

  if (frozen) {
    // OD-48: HMRC rows, and every row up to the horizon, are kept as they are; an open HMRC row's basis says it is no longer updated.
    const suffix = staleSuffix(feed.asAt ?? null)
    for (const s of rows) {
      if (!isHmrcRule(s.rule) && !upToHorizon(s)) continue
      if (isRetired(s)) continue
      out.handled.add(s.id)
      if (s.status !== 'open' || !isHmrcRule(s.rule)) continue
      flag(s, 'hmrc_feed_stopped', 'warning', `HMRC is no longer updating this client${asAtNote(feed.asAt)}. Keep, file or mark each period not needed.`)
      if (s.basis.endsWith(suffix)) continue
      out.steps.push({
        step: { action: 'adopt', id: s.id, clearHistoric: false, ...storedValues(s), basis: `${withoutStaleSuffix(s.basis)}${suffix}` },
        record: (_a, c) => {
          c.reversioned += 1
        }
      })
    }
    return out
  }

  // HMRC's open periods outside the VAT service (OD-50): one due before it starts is planned like the rest and flagged; one ending after it ends is only flagged.
  const outside = kind === 'vat_return' ? hmrcOutsideService(facts).filter((o) => o.open) : []
  const before = new Set<DeadlineOccurrence>(outside.filter((o) => o.outside === 'before'))
  const after = outside.filter((o) => o.outside === 'after')
  for (const o of before) {
    periods.push(o)
    out.periods.add(o)
  }
  periods.sort((a, b) => compareDates(a.periodEnd, b.periodEnd))
  const ceasedOn = input.client.ceasedOn ?? null
  /** An open HMRC period that opens after the day the business stopped (§36.5): kept as it is, never removed, retired or superseded. */
  const afterStop = (o: DeadlineOccurrence): boolean => !o.doneOn && ceasedOn !== null && compareDates(o.opensOn, ceasedOn) > 0

  const historyStart = addMonths(today, -HMRC_HISTORY_MONTHS)
  const slots = matchSlots([...periods, ...after], rows)
  after.forEach((o, i) => {
    const index = slots.get(periods.length + i)
    const s = index === undefined ? undefined : rows[index]
    if (s) out.handled.add(s.id)
    flagPeriod(o, s, 'hmrc_after_service', `HMRC expects a return for ${periodWords(o)}, after the VAT service ended. Check the service dates.`)
  })
  const matchedRows = new Set<number>()
  const add = (o: DeadlineOccurrence): void => {
    const received = o.doneOn ?? null
    if (received && compareDates(o.periodEnd, historyStart) < 0) return
    const reason: DeadlineInsertReason = received ? 'hmrc_received' : 'hmrc_outstanding'
    out.steps.push({
      step: {
        action: 'insert',
        reason,
        kind: o.kind,
        periodEnd: o.periodEnd,
        periodStart: o.periodStart,
        taxYear: o.taxYear,
        source: o.source,
        dueDate: o.dueDate,
        basis: o.basis,
        rule: o.rule,
        status: received ? 'filed' : 'open',
        assigneeId: input.client.assignedTo,
        doneOn: received,
        note: received ? hmrcReceivedNote(received) : null
      },
      record: (a, c) => {
        a.added.push({ deadline: describe(o), reason })
        c.added += 1
      }
    })
  }

  const slotted = new Set([...slots.values()].map((index) => rows[index]!.id))
  /**
   * A manual row near HMRC's period that no period takes is never moved:
   * flagged, while HMRC's row is added beside it and on every later run once
   * it is there, so the flag stays the same while the rows do.
   */
  const flagManualBeside = (o: DeadlineOccurrence): void => {
    for (const m of rows) {
      if (m.origin !== 'manual' || m.status !== 'open' || slotted.has(m.id) || out.handled.has(m.id) || Math.abs(daysBetween(m.periodEnd, o.periodEnd)) > SLOT_DAYS) continue
      flag(m, 'hmrc_manual_slot', 'warning', `HMRC’s record of this period is ${formatCivilDate(o.periodStart ?? o.opensOn)}–${formatCivilDate(o.periodEnd)}; keep this row or mark it not needed.`)
      out.handled.add(m.id)
    }
  }

  periods.forEach((o, i) => {
    const index = slots.get(i)
    const s = index === undefined ? undefined : rows[index]
    flagManualBeside(o)
    if (before.has(o)) flagPeriod(o, s, 'hmrc_before_service', `HMRC expects a return for ${periodWords(o)}, due before the VAT service started. Check the service dates.`)
    const stopped = afterStop(o)
    if (stopped) flagPeriod(o, s, 'hmrc_after_stop', `HMRC still expects a return for ${periodWords(o)}, after the date this business stopped. Check it.`)
    if (!s) {
      add(o)
      return
    }
    matchedRows.add(s.id)
    out.handled.add(s.id)
    const received = o.doneOn ?? null
    const v = ruleValues(o)
    if (isRetired(s)) {
      out.steps.push({
        step: { action: 'revive', id: s.id, ...v },
        record: (a, c) => {
          a.revived.push(describe(o))
          c.added += 1
          c.revived += 1
        }
      })
      if (received) out.steps.push({ step: { action: 'file', id: s.id, doneOn: received, note: hmrcReceivedNote(received), clearHistoric: false }, record: filedBy(o) })
      return
    }
    if (s.status === 'filed') {
      if (received) {
        // A filing date the sweep guessed (the due date) gives way to HMRC's received date; one a person gave is kept.
        if (s.sweptFiled && s.doneOn !== received) {
          out.steps.push({
            step: { action: 'refile', id: s.id, doneOn: received, note: HMRC_FILING_DATE_NOTE },
            record: (a, c) => {
              a.refiled.push(describe(s))
              c.refiled += 1
            }
          })
        }
        return
      }
      const graceEnds = filingGraceEnds(s.doneOn ?? s.dueDate, view.graceDays)
      if (compareDates(today, o.dueDate) > 0 && compareDates(today, graceEnds) > 0) {
        flag(s, 'hmrc_still_open', 'warning', `Marked filed here on ${formatCivilDate(s.doneOn ?? s.dueDate)}, but HMRC still shows this return outstanding${asAtNote(feed.asAt)}. Check the submission.`)
      }
      return
    }
    if (s.status === 'not_needed') {
      if (received) flag(s, 'hmrc_received_not_needed', 'info', `HMRC received a return for this period on ${formatCivilDate(received)}.`)
      else flag(s, 'hmrc_open_not_needed', 'error', 'HMRC expects this return.')
      return
    }
    // An open row in HMRC's slot.
    if (received) {
      out.steps.push({ step: { action: 'file', id: s.id, doneOn: received, note: hmrcReceivedNote(received), clearHistoric: !!s.historic }, record: filedBy(s) })
      return
    }
    if (s.periodEnd === o.periodEnd) {
      const before = storedValues(s)
      const sameButRule = v.dueDate === before.dueDate && v.basis === before.basis && v.periodStart === before.periodStart && v.taxYear === before.taxYear
      if (sameButRule && v.rule === before.rule && !s.historic) return
      out.steps.push({
        step: { action: 'adopt', id: s.id, clearHistoric: !!s.historic, ...v },
        record: (a, c) => {
          if (sameButRule) c.reversioned += 1
          else {
            a.changed.push({ deadline: describe(o), before: { due_date: s.dueDate, basis: s.basis }, after: { due_date: o.dueDate, basis: o.basis } })
            c.updated += 1
          }
          if (s.historic) {
            a.reinstated.push(describe(o))
            c.added += 1
            c.reinstated += 1
          }
        }
      })
      return
    }
    // After the business stopped, a row on another end is left as it is: never moved or superseded.
    if (stopped) return
    if (s.origin === 'generated') {
      out.steps.push({
        step: { action: 'rekey', id: s.id, periodEnd: o.periodEnd, clearHistoric: !!s.historic, ...v },
        record: (a, c) => {
          a.moved.push({
            deadline: describe(o),
            before: { period_end: s.periodEnd, due_date: s.dueDate, basis: s.basis },
            after: { period_end: o.periodEnd, due_date: o.dueDate, basis: o.basis }
          })
          c.updated += 1
          c.moved += 1
        }
      })
      return
    }
    // An imported row on another end (a 4-4-5 period recorded at the month end): replaced, and HMRC's row added.
    out.steps.push({
      step: { action: 'supersede', id: s.id, reason: supersededReason(o) },
      record: (a, c) => {
        a.superseded.push(describe(s))
        c.superseded += 1
      }
    })
    add(o)
  })

  // Open rows no HMRC period takes: up to the horizon, or HMRC's own rows anywhere.
  const months = view.months
  const mayRemove = !NO_REMOVAL_STATES.has(feed.state)
  for (const s of rows) {
    if (s.status !== 'open' || matchedRows.has(s.id) || out.handled.has(s.id)) continue
    const hmrcRow = isHmrcRule(s.rule)
    if (!hmrcRow && (!upToHorizon(s) || rulesGive.has(deadlineKey(s)))) continue
    out.handled.add(s.id)
    if (!mayRemove || !insideWindow(s, feed.complete, months)) continue
    if (hmrcRow) {
      flag(s, 'hmrc_obligation_withdrawn', 'warning', `HMRC no longer lists this period${sinceNote(goneSinceOf(s, feed.gone))}. Check before filing.`)
    } else if (s.origin === 'generated') {
      const because = touchedBecause(s, input.client, today)
      if (because) {
        out.steps.push({
          step: { action: 'retire', id: s.id, rule: `${RETIRED_RULE_PREFIX}${s.rule}`, reason: retiredReason(because) },
          record: (a, c) => {
            a.retired.push(describe(s))
            c.removed += 1
            c.retired += 1
          }
        })
      } else {
        out.steps.push({
          step: { action: 'remove', id: s.id },
          record: (a, c) => {
            a.removed.push(describe(s))
            c.removed += 1
          }
        })
      }
    } else {
      flag(s, 'hmrc_no_obligation', 'warning', `HMRC has no return for this period: mark it not needed, or check ${view.identifier}.`)
    }
  }
  return out
}

/** The decisions of each kind HMRC feeds, one after the other. */
function mergeDecisions(all: readonly HmrcDecisions[]): HmrcDecisions {
  const out: HmrcDecisions = { steps: [], handled: new Set(), periods: new Set(), flags: [] }
  for (const d of all) {
    out.steps.push(...d.steps)
    for (const id of d.handled) out.handled.add(id)
    for (const o of d.periods) out.periods.add(o)
    out.flags.push(...d.flags)
  }
  return out
}

/**
 * What the basis of an open HMRC row ends with once a partner has accepted that HMRC no longer lists its period
 * (OD-80; 07 §27.4: the row is kept open and flagged, never deleted automatically). It is how a later plan knows
 * the row was accepted: it flags it and does not count or hold it again. HMRC listing the period again writes
 * HMRC's own basis back.
 */
export const WITHDRAWN_SUFFIX = ' (HMRC no longer lists this period; kept open to be checked)'
/** Whether a stored row's basis says a partner accepted that HMRC no longer lists its period. */
const isWithdrawnKept = (s: StoredDeadline): boolean => s.basis.includes(WITHDRAWN_SUFFIX)

/**
 * The breaker's count (07 §27.1): the destructive steps on the synced kinds
 * and on HMRC rows (close, file, supersede, remove, retire, rekey or move,
 * and a due date moved later by more than 7 days), and each open HMRC row
 * the plan would flag withdrawn that no partner has accepted yet
 * (`withdrawn`, P8.65k, OD-80), and whether the client is held: over 2 of
 * them, every open row of a synced kind removed or superseded, or every
 * such open HMRC row of a synced kind withdrawn (an empty obligations list,
 * 07 §28). `counted` holds the steps' indexes only; planDeadlineChanges
 * adds the withdrawn rows' steps to it when the client is held.
 */
function countBreaker(
  steps: readonly DeadlineStep[],
  stored: readonly StoredDeadline[],
  synced: ReadonlySet<DeadlineKind>,
  withdrawn: readonly StoredDeadline[]
): DeadlineBreaker {
  const byId = new Map(stored.map((s) => [s.id, s]))
  const counted: number[] = []
  const gone = new Map<DeadlineKind, number>()
  steps.forEach((step, index) => {
    if (step.action === 'insert' || step.action === 'reinstate') return
    const s = byId.get(step.id)
    if (!s || !(synced.has(s.kind) || isHmrcRule(s.rule))) return
    let destructive: boolean
    switch (step.action) {
      case 'close':
      case 'file':
      case 'supersede':
      case 'remove':
      case 'retire':
      case 'rekey':
      case 'move':
        destructive = true
        break
      case 'refile':
      case 'claim':
        destructive = false
        break
      default:
        destructive = daysBetween(s.dueDate, step.dueDate) > BREAKER_LATER_DAYS
    }
    if (!destructive) return
    counted.push(index)
    if (step.action === 'remove' || step.action === 'retire' || step.action === 'supersede') gone.set(s.kind, (gone.get(s.kind) ?? 0) + 1)
  })
  const emptied = [...synced].filter((kind) => {
    const open = stored.filter((s) => s.kind === kind && s.status === 'open').length
    return open > 0 && (gone.get(kind) ?? 0) >= open
  })
  const withdrawnIds = new Set(withdrawn.map((s) => s.id))
  const unlisted = [...synced].filter((kind) => {
    const open = stored.filter((s) => s.kind === kind && s.status === 'open' && isHmrcRule(s.rule) && !isWithdrawnKept(s))
    return open.length > 0 && open.every((s) => withdrawnIds.has(s.id))
  })
  const destructive = counted.length + withdrawn.length
  const why =
    destructive > BREAKER_MAX_STEPS
      ? `${destructive} destructive changes to HMRC’s deadlines, more than ${BREAKER_MAX_STEPS}`
      : emptied.length
        ? `every open ${listWords(emptied.map((k) => DEADLINE_KIND_INFO[k].label))} would be removed or replaced`
        : unlisted.length
          ? `HMRC lists none of the client’s open ${listWords(unlisted.map((k) => DEADLINE_KIND_INFO[k].label))} periods`
          : null
  return { destructive, counted, held: why !== null, why }
}

/** 'filed on 31 Oct 2026', 'paid on 1 Jan 2027', 'marked not needed on 3 Nov 2026': how the row just closed was closed. */
const closedWords = (row: StoredDeadline, on: CivilDate): string => `${row.status === 'filed' ? doneWord(row.kind) : 'marked not needed'} on ${formatCivilDate(on)}`

/** The plan that brings one client's stored deadlines in line with its facts (see the top of this file). */
/** A manual row the plan notes: open, and of a statutory kind (every kind but *other*, whose rows the rules never give). */
const isNotedManual = (s: StoredDeadline): boolean => s.origin === 'manual' && s.status === 'open' && s.kind !== 'other'

/**
 * The plan's notes on the open manual statutory rows (07 §36.6): the rules
 * are asked about each such row's own period end, and a row whose key
 * (kind, period end, source) they don't give is `manual_off_rules`; one
 * whose key they give with another due date is `override_stale`, whether
 * it is an override or was added by hand. A row the rules give with the
 * same date is not noted. Pure: it changes nothing, and the deadline health
 * check (H12, H13) reads rows the same way.
 */
export function manualRowNotes(stored: readonly StoredDeadline[], facts: DeadlineFacts): ManualRowNote[] {
  const rows = stored.filter(isNotedManual)
  if (!rows.length) return []
  let from = rows[0].periodEnd
  let to = rows[0].periodEnd
  for (const s of rows) {
    if (compareDates(s.periodEnd, from) < 0) from = s.periodEnd
    if (compareDates(s.periodEnd, to) > 0) to = s.periodEnd
  }
  const given = new Map(deadlineOccurrences(facts, { from, to }).map((o) => [deadlineKey(o), o]))
  const notes: ManualRowNote[] = []
  for (const s of rows) {
    const o = given.get(deadlineKey(s))
    const override = s.rule.startsWith(OVERRIDE_RULE_PREFIX)
    const what = `${DEADLINE_KIND_INFO[s.kind].label} for ${deadlinePeriod(s)}`
    const base = { deadlineId: s.id, kind: s.kind, periodEnd: s.periodEnd, dueDate: s.dueDate, override }
    if (!o) {
      notes.push({
        ...base,
        code: 'manual_off_rules',
        rulesDueDate: null,
        message: `Kept by hand: the rules don’t give this ${what}. Check the client’s services and dates, or mark it not needed if it no longer applies.`
      })
    } else if (o.dueDate !== s.dueDate) {
      notes.push({
        ...base,
        code: 'override_stale',
        rulesDueDate: o.dueDate,
        message: `Kept by hand as due ${formatCivilDate(s.dueDate)}; the rules give this ${what} as due ${formatCivilDate(o.dueDate)}.${override ? ' Check the date, or undo the override.' : ' Check the date.'}`
      })
    }
  }
  return notes
}

export function planDeadlineChanges(given: DeadlinePlanInput): DeadlinePlan {
  const steps: DeadlineStep[] = []
  const tally: Tally = { added: 0, revived: 0, reinstated: 0, removed: 0, retired: 0, updated: 0, moved: 0, reversioned: 0, closedByRegister: 0, filed: 0, superseded: 0, refiled: 0, history: 0 }
  const { filed: _filed, superseded: _superseded, refiled: _refiled, history: _history, ...noCounts } = tally
  if (isNoLongerClient(given.client)) return { steps, counts: noCounts, audit: null, hmrc: null, manualNotes: [] }
  const { today } = given
  const counts = tally
  const views = hmrcFeedViews(given.facts)

  // A claim changes only an imported row's source, so the generated rows and the row just closed set the range as stored.
  const allOpenGenerated = given.stored.filter((s) => s.origin === 'generated' && s.status === 'open')
  const allRetired = given.stored.filter(isRetired)
  const justClosed = given.closed ? given.stored.find((s) => s.id === given.closed!.id && isClosed(s)) : undefined
  let from = addYears(today, -RANGE_LOOKBACK_YEARS)
  let to = addMonths(today, RANGE_AHEAD_MONTHS)
  for (const s of [...allOpenGenerated, ...allRetired]) {
    if (compareDates(s.periodEnd, from) < 0) from = s.periodEnd
    if (compareDates(s.periodEnd, to) > 0) to = s.periodEnd
  }
  // The last imported period of each kind, from which the gap since the workbook is filled as history (C6.12). A kind
  // HMRC feeds is left out: its obligations fill the gap with known outcomes (07 §27.4).
  const synced = new Set<DeadlineKind>(views.map((v) => v.kind))
  const gapAfter = new Map<DeadlineKind, CivilDate>()
  for (const s of given.fillGap ? given.stored : []) {
    if (s.origin !== 'imported' || synced.has(s.kind)) continue
    const last = gapAfter.get(s.kind)
    if (!last || compareDates(s.periodEnd, last) > 0) gapAfter.set(s.kind, s.periodEnd)
  }
  for (const end of gapAfter.values()) if (compareDates(end, from) < 0) from = end
  if (justClosed && compareDates(justClosed.periodEnd, from) < 0) from = justClosed.periodEnd
  // An open HMRC obligation is planned however long ago it was due (07 §27.4).
  for (const { feed } of views) for (const o of feed.obligations) if (o.status === 'open' && isCivilDate(o.end) && compareDates(o.end, from) < 0) from = o.end
  const everything = deadlineOccurrences(given.facts, { from, to })

  // One row per obligation (C6.6): an imported row claimed for its register is planned as the register's from here on.
  const claims = registerClaims(given.stored, everything)
  const input: DeadlinePlanInput = claims.size ? { ...given, stored: given.stored.map((s) => (claims.has(s.id) ? { ...s, source: claims.get(s.id)!.source } : s)) } : given
  const { stored } = input

  // HMRC's feed decides its periods and the rows up to its horizon first; the rules plan the rest as before.
  const ruleKeys = new Set(everything.filter((o) => !isHmrcRule(o.rule)).map(deadlineKey))
  const hmrc = views.length ? mergeDecisions(views.map((view) => decideHmrc(input, view, everything, ruleKeys))) : null
  const occurrences = hmrc ? everything.filter((o) => !hmrc.periods.has(o)) : everything
  const openGenerated = hmrc ? allOpenGenerated.filter((s) => !hmrc.handled.has(s.id)) : allOpenGenerated
  const retired = hmrc ? allRetired.filter((s) => !hmrc.handled.has(s.id)) : allRetired
  const byKey = new Map<string, DeadlineOccurrence>(occurrences.map((o) => [deadlineKey(o), o]))
  const storedKeys = new Set([...stored.map(deadlineKey), ...[...(hmrc?.periods ?? [])].map(deadlineKey)])

  // What the rules would add, then which of the open rows they no longer give move onto it.
  const closing = new Set([...openGenerated, ...retired].filter((s) => byKey.get(deadlineKey(s))?.doneOn).map((s) => s.id))
  const { reasons, reinstate } = additions(input, occurrences, closing, gapAfter)
  const toAdd = occurrences.filter((o) => !storedKeys.has(deadlineKey(o)) && reasons.has(deadlineKey(o)))
  const gone = openGenerated.filter((s) => !byKey.has(deadlineKey(s)))
  // A row the rules no longer give moves onto live work, never onto a period kept as history.
  const moves = matchMoves(
    gone,
    toAdd.filter((o) => reasons.get(deadlineKey(o)) !== 'not_in_workbook')
  )
  const movedTo = new Map<number, DeadlineOccurrence>([...moves].map(([i, o]) => [gone[i].id, o]))
  const movedOnto = new Set([...moves.values()].map(deadlineKey))

  const added: DeadlinePlanAudit['added'] = []
  const removed: string[] = []
  const changed: DeadlinePlanAudit['changed'] = []
  const moved: NonNullable<DeadlinePlanAudit['moved']> = []
  const retiredNow: string[] = []
  const revived: string[] = []
  const reinstated: string[] = []
  const superseded: string[] = []
  const filedByHmrc: string[] = []
  const refiledByHmrc: string[] = []
  const lists: AuditLists = { added, removed, changed, moved, retired: retiredNow, reinstated, revived, superseded, filed: filedByHmrc, refiled: refiledByHmrc }
  const linked: string[] = []
  const linkedTo = new Set<string>()
  for (const s of given.stored) {
    const o = claims.get(s.id)
    if (!o) continue
    steps.push({ action: 'claim', id: s.id, source: o.source })
    linked.push(describe(s))
    linkedTo.add(registerNoun(s.kind))
  }
  for (const { step, record } of hmrc?.steps ?? []) {
    steps.push(step)
    record(lists, tally)
  }

  const closeIfDone = (id: number, o: DeadlineOccurrence): void => {
    if (!o.doneOn) return
    steps.push({ action: 'close', id, doneOn: o.doneOn, note: REGISTER_DONE_NOTE })
    counts.closedByRegister += 1
  }

  for (const s of openGenerated) {
    const o = byKey.get(deadlineKey(s))
    if (!o) {
      const target = movedTo.get(s.id)
      if (target) {
        steps.push({ action: 'move', id: s.id, periodEnd: target.periodEnd, ...ruleValues(target) })
        moved.push({
          deadline: describe(target),
          before: { period_end: s.periodEnd, due_date: s.dueDate, basis: s.basis },
          after: { period_end: target.periodEnd, due_date: target.dueDate, basis: target.basis }
        })
        counts.updated += 1
        counts.moved += 1
        closeIfDone(s.id, target)
        continue
      }
      const because = touchedBecause(s, input.client, today)
      if (because) {
        steps.push({ action: 'retire', id: s.id, rule: `${RETIRED_RULE_PREFIX}${s.rule}`, reason: retiredReason(because) })
        retiredNow.push(describe(s))
        counts.retired += 1
      } else {
        steps.push({ action: 'remove', id: s.id })
        removed.push(describe(s))
      }
      counts.removed += 1
      continue
    }
    // A period the workbook skipped keeps its basis: whether it was filed is still unknown (C6.12).
    const v = s.basis === NOT_IN_WORKBOOK_BASIS ? { ...ruleValues(o), basis: s.basis } : ruleValues(o)
    const sameButRule = o.dueDate === s.dueDate && v.basis === s.basis && v.periodStart === s.periodStart && v.taxYear === s.taxYear
    if (!sameButRule || o.rule !== s.rule) {
      steps.push({ action: 'update', id: s.id, ...v })
      if (sameButRule) counts.reversioned += 1
      else {
        changed.push({ deadline: describe(o), before: { due_date: s.dueDate, basis: s.basis }, after: { due_date: o.dueDate, basis: v.basis } })
        counts.updated += 1
      }
    }
    closeIfDone(s.id, o)
  }

  for (const s of retired) {
    const o = byKey.get(deadlineKey(s))
    if (!o) continue
    steps.push({ action: 'revive', id: s.id, ...ruleValues(o) })
    revived.push(describe(o))
    counts.added += 1
    counts.revived += 1
    closeIfDone(s.id, o)
  }

  for (const s of reinstate) {
    steps.push({ action: 'reinstate', id: s.id })
    reinstated.push(describe(s))
    counts.added += 1
    counts.reinstated += 1
  }

  for (const o of toAdd) {
    if (movedOnto.has(deadlineKey(o))) continue
    const reason = reasons.get(deadlineKey(o))!
    // A skipped period with no known outcome is history: open, in no open list, and not counted as added to it.
    const history = reason === 'not_in_workbook' && !o.doneOn
    steps.push({
      action: 'insert',
      reason,
      kind: o.kind,
      periodEnd: o.periodEnd,
      periodStart: o.periodStart ?? null,
      taxYear: o.taxYear ?? null,
      source: o.source,
      dueDate: o.dueDate,
      basis: history ? NOT_IN_WORKBOOK_BASIS : o.basis,
      rule: o.rule,
      status: o.doneOn ? 'filed' : 'open',
      assigneeId: input.client.assignedTo,
      doneOn: o.doneOn ?? null,
      note: o.doneOn ? REGISTER_DONE_NOTE : null,
      ...(history ? { historic: true } : {})
    })
    added.push({ deadline: describe(o), reason })
    if (history) tally.history += 1
    else counts.added += 1
  }

  // The breaker (07 §27.1), counting the open HMRC rows HMRC no longer lists (P8.65k). For a held client each is left as
  // it is, unflagged, behind a held step: accepting it keeps the row open, says so in its basis and raises its flag (OD-80).
  // A row a partner already accepted is flagged as an unheld plan flags one, and is not counted again.
  const syncedKinds = views.map((v) => v.kind)
  let hmrcFlags = hmrc?.flags ?? []
  let heldFlags: HmrcFlag[] = []
  let flaggedNow = 0
  let breaker: DeadlineBreaker | null = null
  if (hmrc) {
    const storedById = new Map(stored.map((s) => [s.id, s]))
    const withdrawn = hmrc.flags
      .filter((f) => f.code === 'hmrc_obligation_withdrawn' && f.deadlineId !== null)
      .map((f) => storedById.get(f.deadlineId!))
      .filter((s): s is StoredDeadline => s !== undefined && s.status === 'open' && !isWithdrawnKept(s))
    breaker = countBreaker(steps, stored, synced, withdrawn)
    if (breaker.held && withdrawn.length) {
      const ids = new Set(withdrawn.map((s) => s.id))
      for (const s of withdrawn) {
        const basis = `${withoutStaleSuffix(s.basis)}${WITHDRAWN_SUFFIX}`
        breaker.counted.push(steps.length)
        steps.push({ action: 'adopt', id: s.id, clearHistoric: false, ...storedValues(s), basis })
        changed.push({ deadline: describe(s), before: { due_date: s.dueDate, basis: s.basis }, after: { due_date: s.dueDate, basis } })
        counts.updated += 1
        flaggedNow += 1
      }
      const held = (f: HmrcFlag): boolean => f.code === 'hmrc_obligation_withdrawn' && f.deadlineId !== null && ids.has(f.deadlineId)
      heldFlags = hmrcFlags.filter(held)
      hmrcFlags = hmrcFlags.filter((f) => !held(f))
    }
  }

  const { filed, superseded: replaced, refiled, history, ...planCounts } = tally
  const hmrcPlan: HmrcPlan | null =
    hmrc && breaker
      ? {
          synced: syncedKinds,
          // Each frozen feed keeps its own kinds' `hmrc:` flags; the other feed's are raised and resolved as usual.
          frozen: views.some((v) => FROZEN_STATES.has(v.feed.state)),
          frozenKinds: views.filter((v) => FROZEN_STATES.has(v.feed.state)).map((v) => v.kind),
          flags: hmrcFlags,
          heldFlags,
          breaker,
          filed,
          superseded: replaced,
          refiled
        }
      : null
  // The manual rows are noted, never changed: their keys are stored keys, and only open generated and retired rows are matched above.
  const manualNotes = manualRowNotes(stored, given.facts)
  if (!(counts.added || counts.removed || counts.updated || counts.closedByRegister || filed || replaced || refiled || history || linked.length)) return { steps, counts: planCounts, audit: null, hmrc: hmrcPlan, manualNotes }
  const newlyAdded = counts.added - counts.revived - counts.reinstated
  const summary = [
    linked.length === 1 ? `linked 1 imported deadline to its ${[...linkedTo][0]}` : null,
    linked.length > 1 ? `linked ${linked.length} imported deadlines to their ${listWords([...linkedTo])}` : null,
    newlyAdded ? `added ${newlyAdded}` : null,
    history ? `kept ${history} ${history === 1 ? 'period' : 'periods'} missing from the workbook as history` : null,
    counts.revived ? `brought back ${counts.revived} that apply again` : null,
    counts.reinstated && justClosed ? `brought ${counts.reinstated} back to the worklist: the previous period was ${closedWords(justClosed, input.closed!.on)}` : null,
    counts.reinstated && !justClosed ? `brought ${counts.reinstated} back to the worklist by HMRC` : null,
    counts.removed - counts.retired ? `removed ${counts.removed - counts.retired} that no longer applied` : null,
    counts.retired ? `kept ${counts.retired} that no longer applied as not needed` : null,
    counts.updated - flaggedNow ? `moved ${counts.updated - flaggedNow}` : null,
    flaggedNow ? `flagged ${flaggedNow} ${flaggedNow === 1 ? 'period' : 'periods'} HMRC no longer lists, to be checked` : null,
    counts.closedByRegister ? `closed ${counts.closedByRegister} the pension register shows as done` : null,
    filed ? `closed ${filed} HMRC shows as received` : null,
    replaced ? `replaced ${replaced} with HMRC’s record of the period` : null,
    refiled ? `took HMRC’s filing date for ${refiled} marked filed on the due date` : null
  ]
    .filter(Boolean)
    .join(', ')
  return {
    steps,
    counts: planCounts,
    audit: {
      summary,
      added,
      removed,
      changed,
      ...(moved.length ? { moved } : {}),
      ...(retiredNow.length ? { retired: retiredNow } : {}),
      ...(revived.length ? { revived } : {}),
      ...(reinstated.length ? { reinstated } : {}),
      ...(superseded.length ? { superseded } : {}),
      ...(filedByHmrc.length ? { filed: filedByHmrc } : {}),
      ...(refiledByHmrc.length ? { refiled: refiledByHmrc } : {}),
      ...(linked.length ? { linked } : {})
    },
    hmrc: hmrcPlan,
    manualNotes
  }
}
