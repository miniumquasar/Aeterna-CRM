/**
 * Deadlines: worked out for each current client from its services, dates
 * and registers, kept in step as those change, and worked through on the
 * Deadlines screen and the client file. Owned by the compliance domain.
 *
 *   working out  regenerateDeadlines(db, clientId, ctx) brings a client's
 *                deadlines in line with its facts. A deadline the rules give
 *                is added (once: its key is stored in no origin or status)
 *                when it is due no more than a month ago and (a) is due
 *                within a year, (b) its period has started (the year in
 *                progress: next year's accounts, CT and Self Assessment are
 *                stored from the day their period starts), or (c) it is the
 *                next of its kind after the latest one filed or not needed;
 *                VAT, CIS and MTD come only under (a). Each is added open,
 *                with the client's person and nothing else (no task,
 *                reminder or notification), and the audit entry names the
 *                rule. An imported row on the kind and period of a
 *                deadline the rules key to the client's one PAYE scheme or
 *                pension is taken as it (its source set to the register's),
 *                not added beside it (C6.6). Run straight after a person or
 *                HMRC closed a row (`closed`), the next one is added
 *                however long ago it was due, and put back on the worklist
 *                if it was kept as history. The rules are asked for periods ending from two
 *                years back to 42 months ahead, or wider to take in every
 *                open row, so none goes only because time passes. Open
 *                accounts, CT and confirmation statement rows move in place
 *                onto the period that replaces theirs; other open ones whose
 *                basis has gone are deleted, or retired (kept as not needed,
 *                and brought back on the same id if the rules give them
 *                again) when a person has worked on them, something links
 *                to them (an HMRC submission, or another domain's record
 *                through registerDeadlineLinkSource(): a task) or they are
 *                overdue; open ones whose due date or basis changed are
 *                updated; and filed or not-needed ones are never touched. A
 *                change of the rules' version alone is one line for the
 *                whole run, not a "moved" on every client. Former clients
 *                are left alone; a winding-down one (isDeadlineClient) is
 *                worked out still, but until the day it ceased is recorded
 *                nothing opening after today is added (07 §36.5). It runs on every
 *                change to a client (listeners.ts), and once every few hours
 *                for the whole practice. What changes is planned by
 *                planDeadlineChanges() (src/shared/domain/deadline-plan.ts);
 *                applyFacts here is the one writer, whatever runs it (the
 *                HMRC sync included), and only carries the plan out. For a
 *                client HMRC feeds, the breaker's per-client test runs for
 *                every trigger: the destructive steps it counts wait for a
 *                partner when it holds the client, the rest of the plan
 *                applies, and HMRC's flags are raised and resolved as data
 *                issues (`hmrc:<clientId>:`; 07 §27.1, §27.4).
 *   one list     openDeadlines(db, actor, { withinDays, assignee,
 *                includeOverdue }) is the one open-deadline list: Home,
 *                notifications, the forecast and reports all use it (or
 *                countOpenDeadlines / deadlineSummary, built on it), and the
 *                Deadlines worklist (listDeadlines) searches, counts and
 *                pages its condition (openWhere) in SQL, so every count
 *                agrees. Current and winding-down clients
 *                (deadlineClientsSql), never former ones, scoped to the
 *                person (staff: their own clients).
 *   closing      Mark filed (date, reference, optionally logging the HMRC
 *                submission), Not needed (with a reason) and Reopen, each
 *                audited with the values before and after, and each marking
 *                the deadline's notifications done. Accounts, CT600, VAT,
 *                SA100, SA800, SA900 and P11D can't be marked filed, or
 *                have a submission linked, on or before their period's end
 *                (refuseEarlyFiling, the filing guard). A confirmation
 *                statement marked filed takes the date it was made up to as
 *                its period end, in the same transaction (madeUpToOf,
 *                C15.5c), so the next review period runs from it. Each
 *                close (and the submission log's, hmrc.ts) runs
 *                afterDeadlineClosed() in its transaction: the rules again,
 *                with the row just closed, so the next one of its kind is on
 *                the list at once, and the result says which (or why none).
 *                Reopening keeps that successor; a generated row whose key
 *                the rules no longer give reopens as origin `manual`
 *                ("Reopened by {name}; the rules no longer give this
 *                period"), so their next run leaves it in place (DC-18).
 *   who          a deadline's assignee starts as the client's, and follows
 *                the client when it is given to someone else (a retired one
 *                too, so it comes back with the right person).
 */
import type { PersonRef } from '@shared/contracts/clients'
import { serviceLabel } from '@shared/domain/clients'
import type { HmrcAgentService } from '@shared/contracts/hmrc'
import {
  DEFAULT_DEADLINE_LIMIT,
  DUE_WINDOWS,
  DEFAULT_DUE_WINDOW,
  DUE_WINDOW_DAYS,
  LATER_AFTER_DAYS,
  MAX_DEADLINE_LIMIT,
  SUBMISSION_OUTCOMES,
  type AssignDeadlinesInput,
  CLIENT_DEADLINE_GROUPS,
  CLIENT_DEADLINE_GROUP_LABELS,
  type ClientDeadlineGroup,
  type ClientDeadlineGroupKey,
  type ClientDeadlines,
  type DeadlineAssigneeFilter,
  type DeadlineChangeResult,
  type DeadlineClient,
  type DeadlineFacets,
  type DeadlineList,
  type DeadlineListQuery,
  type DeadlinePlanNote,
  type DeadlineRow,
  type DeadlineStatus,
  type DeadlineSummary,
  type DueWindow,
  type MarkFiledInput,
  type MarkNotNeededInput,
  type RecheckDeadlinesResult
} from '@shared/contracts/compliance'
import { noLongerLabel, isNoLongerClient, type ClientStanding, type ClientStatus } from '@shared/domain/client-status'
import { MONTHS_SHORT, addDays, addMonths, compareDates, daysBetween, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import {
  CREATE_HORIZON_DAYS,
  OVERRIDE_RULE_PREFIX,
  RETIRED_RULE_PREFIX,
  WITHDRAWN_SUFFIX,
  deadlineKey,
  planDeadlineChanges,
  type DeadlinePlanCounts,
  type DeadlineStep,
  type HmrcFlag,
  type HmrcPlan,
  type JustClosed,
  type StoredDeadline
} from '@shared/domain/deadline-plan'
import {
  DEADLINE_KINDS,
  DEADLINE_KIND_INFO,
  DEADLINE_RULES_VERSION,
  deadlineOccurrences,
  deadlinePeriod,
  deadlinePlanProblems,
  deadlineUrgency,
  doneWord,
  earlyFiling,
  type DeadlineFacts,
  type DeadlineKind
} from '@shared/domain/deadlines'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../../access/audit'
import { raiseIssue, resolveIssue, resolveIssuesNotIn } from '../../access/issues'
import { completeSubject } from '../../access/notify'
import { assertClientAccess, clientScopeSql, requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { DeadlinesRow } from '../../db/schema.generated'
import { wordsMatchSql } from '../../db/sql'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalBoolean, optionalDate, optionalInteger, optionalOneOf, optionalPence, optionalText, record, requiredDate, requiredId, requiredText } from '../../ipc/input'
import { CLIENT_FACT_COLUMNS, CLIENT_FACT_FROM, checkTriggerFor, clientFactsRow, deadlineFacts, loadFacts, type ClientFacts, type ClientFactsRow } from './facts'

/** New deadlines are added when due no more than CREATE_LOOKBACK_DAYS ago; under rule (a), when due within CREATE_HORIZON_DAYS ahead (the plan's rules). */
export { CREATE_HORIZON_DAYS, CREATE_LOOKBACK_DAYS } from '@shared/domain/deadline-plan'

export const LIMITS = { reference: 100, note: 2000, reason: 500 } as const

/** The subject a deadline's notifications name, so they are marked done when it is dealt with. */
export const deadlineSubjectKey = (id: number): string => `deadline:${id}`

type ChangeActor = Actor | SystemActor | null

/**
 * What made the rules run (07 §27.1): the HMRC sync, or one of the other
 * triggers the breaker's per-client test also runs for. Their names are the
 * ledger's (`hmrc_sync_runs.trigger_kind`), so a held plan is recorded with
 * the trigger that ran it.
 */
export type DeadlineTrigger = 'sync' | 'six_hourly_check' | 'client_change' | 'import' | 'feed_setting' | 'environment_switch' | 'parser_upgrade' | 'rules_bump'

/**
 * The runs that fill the gap since the workbook as history (C6.12, DC-5; 07 §24 item 11): the import commit (and its undo)
 * and the deadline check, whichever it runs as. A change to one client, a close and HMRC's runs leave it to the next check.
 */
const GAP_TRIGGERS: ReadonlySet<DeadlineTrigger> = new Set<DeadlineTrigger>(['import', 'six_hourly_check', 'rules_bump', 'parser_upgrade'])

export interface ChangeContext {
  actor: ChangeActor
  now: Date
  /** What made the rules run; left out, a change to one client (regenerateDeadlines) or the six-hourly check (regenerateAllDeadlines). */
  trigger?: DeadlineTrigger
  /**
   * A stop, an undo or an accounting-period change a person has previewed
   * (and a partner confirmed, when its count would hold the client), or a
   * held change a partner accepted: the plan applies whole, never split by
   * the breaker (07 §27.1, §36.8).
   */
  whole?: boolean
}

const isPerson = (a: ChangeActor): a is Actor => !!a && (a as SystemActor).kind !== 'system'
const actorId = (a: ChangeActor): number | null => (isPerson(a) ? a.id : null)

// ── Reading ─────────────────────────────────────────────────────────────────

/** A deadline as SELECT_DEADLINE reads it: its own columns (enums narrowed), its client's, the joined names and its submission. */
type DeadlineDbRow = Omit<DeadlinesRow, 'kind' | 'origin' | 'status' | 'historic'> & {
  kind: DeadlineKind
  origin: 'generated' | 'manual' | 'imported'
  status: DeadlineStatus
  /** 1: open with no known outcome, kept as history (0503_deadline_historic). */
  historic: 0 | 1
  client_code: string
  client_name: string
  client_trading_name: string | null
  client_type: DeadlineClient['type']
  client_status: ClientStatus
  client_company_status: string | null
  client_assigned_to: number | null
  assignee_name: string | null
  done_by_name: string | null
  submission_id: number | null
  submission_reference: string | null
  submission_on: string | null
}

const SELECT_DEADLINE = `
  SELECT d.*, c.code AS client_code, c.name AS client_name, c.trading_name AS client_trading_name, c.type AS client_type,
    c.status AS client_status, c.company_status AS client_company_status, c.assigned_to AS client_assigned_to,
    a.name AS assignee_name, b.name AS done_by_name,
    s.id AS submission_id, s.reference AS submission_reference, s.submitted_on AS submission_on
  FROM deadlines d
  JOIN clients c ON c.id = d.client_id
  LEFT JOIN users a ON a.id = d.assignee_id
  LEFT JOIN users b ON b.id = d.done_by
  LEFT JOIN hmrc_submission_log s ON s.deadline_id = d.id`

const person = (id: number | null, name: string | null): PersonRef | null => (id !== null && name !== null ? { id, name } : null)

export function deadlineClient(r: { client_id?: number; id?: number; client_code?: string; code?: string; client_name?: string; name?: string } & Record<string, unknown>): DeadlineClient {
  return {
    id: (r.client_id ?? r.id) as number,
    code: (r.client_code ?? r.code) as string,
    name: (r.client_name ?? r.name) as string,
    type: (r.client_type ?? r.type) as DeadlineClient['type'],
    noLonger: noLongerLabel({ status: (r.client_status ?? r.status) as string, companyStatus: (r.client_company_status ?? r.company_status) as string | null })
  }
}

/**
 * What 07 §36.6 lets this person do to the row by hand, by the same tests as
 * manual.ts, which still decides: edit a row added by hand; change the date
 * of a worked-out row or an override (managers); undo an override
 * (managers); remove a row added by hand with no HMRC submission (its
 * creator or a manager). None on a filed or not-needed row.
 */
function manualActions(r: DeadlineDbRow, actor: Actor): Required<Pick<DeadlineRow['can'], 'edit' | 'changeDate' | 'revert' | 'remove'>> {
  const open = r.status === 'open'
  const manager = roleAtLeast(actor.role, 'manager')
  const byHand = r.origin === 'manual' && r.rule === MANUAL_RULE
  const override = r.origin === 'manual' && r.rule.startsWith(OVERRIDE_RULE_PREFIX)
  return {
    edit: open && byHand,
    changeDate: open && manager && (r.origin !== 'manual' || override),
    revert: open && manager && override,
    remove: open && byHand && r.submission_id === null && (r.created_by === actor.id || manager)
  }
}

function toRow(r: DeadlineDbRow, actor: Actor, today: CivilDate): DeadlineRow {
  const info = DEADLINE_KIND_INFO[r.kind]
  const open = r.status === 'open'
  const historic = r.historic === 1
  return {
    id: r.id,
    client: deadlineClient(r as unknown as Record<string, unknown>),
    kind: r.kind,
    kindLabel: r.kind === 'other' && r.title ? r.title : info.label,
    period: deadlinePeriod({ kind: r.kind, periodEnd: r.period_end, periodStart: r.period_start, taxYear: r.tax_year, title: r.title }),
    periodEnd: r.period_end,
    periodStart: r.period_start,
    taxYear: r.tax_year,
    dueDate: r.due_date,
    daysLeft: daysBetween(today, r.due_date),
    // The period ends at the end of its last day, so on that day it is still under way.
    periodInProgress: compareDates(r.period_end, today) >= 0,
    status: r.status,
    historic,
    // A historic row has no known outcome and is in no open list: it is never overdue (07 §6).
    urgency: open && !historic ? deadlineUrgency(r.due_date, today) : null,
    basis: r.basis,
    origin: r.origin,
    assignee: person(r.assignee_id, r.assignee_name),
    doneOn: r.done_on,
    reference: r.reference,
    notNeededReason: r.not_needed_reason,
    doneBy: person(r.done_by, r.done_by_name),
    doneAt: r.done_at,
    note: r.note,
    submission: r.submission_id !== null ? { id: r.submission_id, reference: r.submission_reference, submittedOn: r.submission_on as string } : null,
    submissionKind: info.submission,
    can: { change: true, assign: open && roleAtLeast(actor.role, 'manager'), ...manualActions(r, actor) }
  }
}

function deadlineDbRow(db: Db, id: number): DeadlineDbRow | null {
  return (db.prepare(`${SELECT_DEADLINE} WHERE d.id = ?`).get(id) as DeadlineDbRow | undefined) ?? null
}

/** A deadline the person may work on, or a refusal. */
function deadlineFor(db: Db, actor: Actor, id: number): DeadlineDbRow {
  const row = deadlineDbRow(db, id)
  if (!row) throw notFound('That deadline is no longer on file: the client’s details may have changed. Refresh the list.')
  assertClientAccess(db, actor, row.client_id)
  return row
}

export function getDeadline(db: Db, actor: Actor, id: number, now: Date): DeadlineRow {
  return toRow(deadlineFor(db, actor, id), actor, todayInLondon(now))
}

// ── The one open-deadline list ──────────────────────────────────────────────

export interface OpenDeadlineOptions {
  /** Due on or before today plus this many days; left out (or null), any time ahead. */
  withinDays?: number | null
  /** 'me', 'unassigned' or a person's id; left out, everyone the person may see. */
  assignee?: DeadlineAssigneeFilter | null
  /** Include deadlines already past their due date. */
  includeOverdue: boolean
  clientId?: number | null
  kind?: DeadlineKind | null
  /** Defaults to now. */
  now?: Date
}

/** A WHERE condition on a deadline `d` and its client `c`, with the values for its `?` placeholders in order. */
interface Where {
  sql: string
  params: unknown[]
}

// ── Whose deadlines are worked out and listed (07 §36.5, C15.21) ────────────

/** The one status whose deadlines are hidden: the practice no longer acts for the client at all. */
const FORMER_CLIENT: ClientStatus = 'former_client'

/**
 * Whether a client's deadlines are worked out and on the lists: one the
 * practice acts for now, or one winding down (Ceased or Dissolved, or
 * dissolved at Companies House, whether or not the day it ceased is
 * recorded), whose final returns stay on every list and count until they
 * are closed. Only a former client is left out. The twin of
 * deadlineClientsSql().
 */
export function isDeadlineClient(c: ClientStanding): boolean {
  return (c.status ?? '').trim().toLowerCase() !== FORMER_CLIENT
}

/** Winding down: no longer a current client, but its deadlines are still worked out and listed. */
export const isWindingDown = (c: ClientStanding): boolean => isNoLongerClient(c) && isDeadlineClient(c)

/** isDeadlineClient() as a SQL condition; `alias` is the clients table's alias in the query. */
export function deadlineClientsSql(alias = 'c'): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error(`Unsafe table alias: ${alias}`)
  return `(lower(trim(coalesce(${alias}.status, ''))) <> '${FORMER_CLIENT}')`
}

/** Conditions joined with AND, their values kept in order. */
const allOf = (...parts: Where[]): Where => ({ sql: parts.map((p) => p.sql).join(' AND '), params: parts.flatMap((p) => p.params) })

function openWhere(actor: Actor, o: OpenDeadlineOptions, today: CivilDate): Where {
  const scope = clientScopeSql(actor, 'c')
  // A historic row (open, outcome unknown, kept as history) is in no open list or count (07 §6).
  const parts = [`d.status = 'open'`, 'd.historic = 0', deadlineClientsSql('c'), scope.sql]
  const params: unknown[] = [...scope.params]
  if (!o.includeOverdue) {
    parts.push('d.due_date >= ?')
    params.push(today)
  }
  if (o.withinDays !== undefined && o.withinDays !== null) {
    parts.push('d.due_date <= ?')
    params.push(addDays(today, Math.max(0, Math.floor(o.withinDays))))
  }
  if (o.assignee === 'me') {
    parts.push('d.assignee_id = ?')
    params.push(actor.id)
  } else if (o.assignee === 'unassigned') {
    parts.push('d.assignee_id IS NULL')
  } else if (typeof o.assignee === 'number') {
    parts.push('d.assignee_id = ?')
    params.push(o.assignee)
  }
  if (o.clientId) {
    parts.push('d.client_id = ?')
    params.push(o.clientId)
  }
  if (o.kind) {
    parts.push('d.kind = ?')
    params.push(o.kind)
  }
  return { sql: parts.join(' AND '), params }
}

/** Open deadlines' order, the list's and the worklist's: soonest (most overdue) first. */
const OPEN_ORDER = 'd.due_date, c.name COLLATE NOCASE, d.kind, d.id'

/**
 * Every open deadline the person may see, for current clients, soonest
 * (most overdue) first. The one list every screen and count uses.
 */
export function openDeadlines(db: Db, actor: Actor, options: OpenDeadlineOptions): DeadlineRow[] {
  const today = todayInLondon(options.now ?? new Date())
  const w = openWhere(actor, options, today)
  const rows = db.prepare(`${SELECT_DEADLINE} WHERE ${w.sql} ORDER BY ${OPEN_ORDER}`).all(...w.params) as DeadlineDbRow[]
  return rows.map((r) => toRow(r, actor, today))
}

/** How many deadlines openDeadlines() would give, without reading them. */
export function countOpenDeadlines(db: Db, actor: Actor, options: OpenDeadlineOptions): number {
  const today = todayInLondon(options.now ?? new Date())
  const w = openWhere(actor, options, today)
  return (db.prepare(`SELECT count(*) AS n FROM deadlines d JOIN clients c ON c.id = d.client_id WHERE ${w.sql}`).get(...w.params) as { n: number }).n
}

/** Home's figures: overdue, due today, this week and in 30 days, everyone's and the person's own. */
export function deadlineSummary(db: Db, actor: Actor, now: Date): DeadlineSummary {
  const today = todayInLondon(now)
  const rows = openDeadlines(db, actor, { includeOverdue: true, now })
  const count = (list: DeadlineRow[], test: (r: DeadlineRow) => boolean): number => list.reduce((n, r) => n + (test(r) ? 1 : 0), 0)
  const mine = rows.filter((r) => r.assignee?.id === actor.id)
  const overdue = (r: DeadlineRow): boolean => r.daysLeft < 0
  const week = (r: DeadlineRow): boolean => r.daysLeft >= 0 && r.daysLeft <= 7
  const month = (r: DeadlineRow): boolean => r.daysLeft >= 0 && r.daysLeft <= 30
  return {
    overdue: count(rows, overdue),
    dueToday: count(rows, (r) => r.daysLeft === 0),
    dueThisWeek: count(rows, week),
    dueIn30Days: count(rows, month),
    mine: { overdue: count(mine, overdue), dueThisWeek: count(mine, week), dueIn30Days: count(mine, month) },
    next: rows.find((r) => r.daysLeft >= 0) ?? null,
    today
  }
}

// ── The Deadlines worklist ──────────────────────────────────────────────────

/** A string literal in SQL, for text written in the code (the kinds' names, the months), never for what a person typed. */
const sqlText = (text: string): string => `'${text.replace(/'/g, "''")}'`

/** formatCivilDate() in SQL: '31 Mar 2026' for a real calendar date in `column`, and '—' for anything else. */
function civilDateSql(column: string): string {
  const months = MONTHS_SHORT.map((m, i) => `WHEN ${sqlText(String(i + 1).padStart(2, '0'))} THEN ${sqlText(m)}`).join(' ')
  return `(CASE WHEN ${column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(${column}) = ${column} AND substr(${column}, 1, 4) <> '0000'
    THEN CAST(substr(${column}, 9, 2) AS INTEGER) || ' ' || CASE substr(${column}, 6, 2) ${months} END || ' ' || CAST(substr(${column}, 1, 4) AS INTEGER)
    ELSE '—' END)`
}

/** The characters JavaScript's trim() takes off (white space and line ends), for SQL's trim(text, characters). */
const JS_TRIMMED_SQL = `char(${[9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279].join(', ')})`

/** The deadline's name as toRow() gives it (`kindLabel`): an 'other' deadline's own title when it has one, otherwise its kind's label. */
const KIND_LABEL_SQL = `CASE WHEN d.kind = 'other' AND d.title <> '' THEN d.title
  ${DEADLINE_KINDS.map((k) => `WHEN d.kind = ${sqlText(k)} THEN ${sqlText(DEADLINE_KIND_INFO[k].label)}`).join('\n  ')}
  END`

/** The kind's short name (`DEADLINE_KIND_INFO[kind].short`). */
const KIND_SHORT_SQL = `CASE d.kind ${DEADLINE_KINDS.map((k) => `WHEN ${sqlText(k)} THEN ${sqlText(DEADLINE_KIND_INFO[k].short)}`).join(' ')} END`

/**
 * deadlinePeriod() in SQL, so the search reads the period the screen shows
 * ('Year ending 31 Mar 2026', 'Tax year 2025-26', 'Due 30 Nov 2026'). The
 * tests hold the search in SQL equal to the JavaScript filter it replaced
 * (P2.18, P2.19) for every kind.
 */
const PERIOD_SQL = (() => {
  const end = civilDateSql('d.period_end')
  const span = `CASE WHEN coalesce(d.period_start, '') <> '' THEN ${civilDateSql('d.period_start')} || ' to ' || ${end}`
  const title = `trim(d.title, ${JS_TRIMMED_SQL})`
  return `CASE
    WHEN d.kind IN ('accounts', 'ct600', 'ct_payment') THEN ${span} ELSE 'Year ending ' || ${end} END
    WHEN d.kind = 'confirmation_statement' THEN 'Made up to ' || ${end}
    WHEN d.kind = 'vat_return' THEN 'Period ending ' || ${end}
    WHEN d.kind IN ('self_assessment', 'partnership_return', 'trust_return', 'payroll_year_end', 'p11d') THEN
      CASE WHEN coalesce(d.tax_year, '') <> '' THEN 'Tax year ' || d.tax_year ELSE 'Tax year to ' || ${end} END
    WHEN d.kind = 'cis_return' THEN 'Tax month to ' || ${end}
    WHEN d.kind = 'mtd_update' THEN ${span} ELSE 'Quarter to ' || ${end} END
    WHEN d.kind = 'pension_redeclaration' THEN 'Re-enrolment ' || ${end}
    WHEN d.kind = 'other' THEN CASE WHEN ${title} <> '' THEN ${title} ELSE 'Due ' || ${end} END
  END`
})()

/**
 * What the worklist's search reads, in this order: the client's name,
 * trading name and code, the deadline's name and short name, its period and
 * the filing's reference.
 */
const SEARCHED = ['c.name', 'c.trading_name', 'c.code', KIND_LABEL_SQL, KIND_SHORT_SQL, PERIOD_SQL, 'd.reference']

/**
 * A due window as a WHERE condition on `d`, worked out with date()
 * arithmetic against today in the UK (todayInLondon(now), passed in):
 * 'overdue' (-1) is due before today; 'week', 'month' and 'quarter' are due
 * from today to today plus the window's days (DUE_WINDOW_DAYS), so the
 * overdue ones are in their own window and no other (C6.14); 'later' is due
 * after today plus LATER_AFTER_DAYS, where 'quarter' ends, with no limit
 * ahead (07 §36.3); 'all' is every one. Due dates are checked YYYY-MM-DD
 * dates (0501_compliance.ts), so a window ahead is
 * 0 <= daysBetween(today, due) <= days and 'later' is
 * daysBetween(today, due) > LATER_AFTER_DAYS, as the rows' `daysLeft` counts:
 * every open deadline is in exactly one of 'overdue', 'quarter' and 'later'.
 */
function dueWindowSql(window: DueWindow, today: CivilDate): Where {
  if (window === 'later') return { sql: 'd.due_date > date(?, ?)', params: [today, `+${LATER_AFTER_DAYS} days`] }
  const days = DUE_WINDOW_DAYS[window]
  if (days === null) return { sql: '1', params: [] }
  if (days < 0) return { sql: 'd.due_date <= date(?, ?)', params: [today, `${days} days`] }
  return { sql: 'd.due_date >= ? AND d.due_date <= date(?, ?)', params: [today, today, `+${days} days`] }
}

/** The kind chosen, as a WHERE condition on `d`. */
const kindSql = (kind: DeadlineKind | null): Where => (kind ? { sql: 'd.kind = ?', params: [kind] } : { sql: '1', params: [] })

/** The assignee chosen ('me', 'unassigned' or a person's id), as a WHERE condition on `d`. */
function assigneeSql(actor: Actor, a: DeadlineAssigneeFilter | null): Where {
  if (a === null) return { sql: '1', params: [] }
  if (a === 'unassigned') return { sql: 'd.assignee_id IS NULL', params: [] }
  return { sql: 'd.assignee_id = ?', params: [a === 'me' ? actor.id : a] }
}

function assigneeFilter(value: unknown): DeadlineAssigneeFilter | null {
  if (value === null || value === undefined || value === '') return null
  if (value === 'me' || value === 'unassigned') return value
  return requiredId(value, 'assignee', 'The person')
}

type Chips = Omit<DeadlineFacets, 'due'>

/**
 * The kind and person chips from their counts: kinds in DEADLINE_KINDS'
 * order, people by name (then id), and a deadline with no one on it counted
 * as unassigned.
 */
function chips(actor: Actor, kinds: Array<{ kind: DeadlineKind; n: number }>, people: Array<{ id: number | null; name: string | null; n: number }>): Chips {
  const facets: Chips = { kinds: [], people: [], mine: 0, unassigned: 0 }
  facets.kinds = kinds
    .filter((k) => k.n > 0)
    .map((k) => ({ kind: k.kind, label: DEADLINE_KIND_INFO[k.kind].label, count: k.n }))
    .sort((a, b) => DEADLINE_KINDS.indexOf(a.kind) - DEADLINE_KINDS.indexOf(b.kind))
  for (const c of people) {
    const who = person(c.id, c.name)
    if (!who) {
      facets.unassigned += c.n
      continue
    }
    facets.people.push({ ...who, count: c.n })
    if (who.id === actor.id) facets.mine += c.n
  }
  facets.people.sort((a, b) => a.name.localeCompare(b.name, 'en-GB') || a.id - b.id)
  return facets
}

/** A deadline with its client and assignee, for the chips' counts: `d`, `c` and `a`. */
const FROM_COUNTED = `
  FROM deadlines d
  JOIN clients c ON c.id = d.client_id
  LEFT JOIN users a ON a.id = d.assignee_id`

interface Page {
  kind: Where
  assignee: Where
  limit: number
  offset: number
}

/**
 * A view of the worklist, scoped, searched, counted and paged in SQL: `view`
 * is every deadline in it before the kind and assignee filters (for the open
 * view, those in the due window), `order` its order. One GROUP BY over
 * `view`, by kind and person, gives the chips and the total: the kind chips
 * count with the assignee filter applied and the kind filter left out, the
 * person chips the other way round, and the total with both.
 */
function pageOf(db: Db, actor: Actor, view: Where, order: string, q: Page, today: CivilDate): { rows: DeadlineRow[]; total: number; chips: Chips } {
  const groups = db
    .prepare(
      `SELECT d.kind AS kind, d.assignee_id AS id, a.name AS name, coalesce(${q.kind.sql}, 0) AS ofKind, coalesce(${q.assignee.sql}, 0) AS ofAssignee, count(*) AS n
       ${FROM_COUNTED} WHERE ${view.sql} GROUP BY d.kind, d.assignee_id, a.name`
    )
    .all(...q.kind.params, ...q.assignee.params, ...view.params) as Array<{ kind: DeadlineKind; id: number | null; name: string | null; ofKind: number; ofAssignee: number; n: number }>
  const kinds = new Map<DeadlineKind, number>()
  const people = new Map<number | null, { id: number | null; name: string | null; n: number }>()
  let total = 0
  for (const g of groups) {
    if (g.ofAssignee) kinds.set(g.kind, (kinds.get(g.kind) ?? 0) + g.n)
    if (!g.ofKind) continue
    const p = people.get(g.id) ?? { id: g.id, name: g.name, n: 0 }
    p.n += g.n
    people.set(g.id, p)
    if (g.ofAssignee) total += g.n
  }

  const where = allOf(view, q.kind, q.assignee)
  const rows = (db.prepare(`${SELECT_DEADLINE} WHERE ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...where.params, q.limit, q.offset) as DeadlineDbRow[]).map((r) => toRow(r, actor, today))
  return { rows, total, chips: chips(actor, [...kinds].map(([k, n]) => ({ kind: k, n })), [...people.values()]) }
}

/**
 * Open deadlines in each due window, with the search, kind and assignee
 * applied (`open` holds them): one row of counts, each window a
 * dueWindowSql() condition.
 */
function dueCounts(db: Db, open: Where, today: CivilDate): Record<DueWindow, number> {
  const windows = DUE_WINDOWS.map((window) => ({ window, ...dueWindowSql(window, today) }))
  const counts = db
    .prepare(`SELECT ${windows.map((w) => `count(CASE WHEN ${w.sql} THEN 1 END) AS "${w.window}"`).join(', ')} FROM deadlines d JOIN clients c ON c.id = d.client_id WHERE ${open.sql}`)
    .get(...windows.flatMap((w) => w.params), ...open.params) as Record<DueWindow, number>
  return Object.fromEntries(DUE_WINDOWS.map((window) => [window, counts[window]])) as Record<DueWindow, number>
}

/**
 * The Deadlines screen: open deadlines by due window (soonest first), or
 * done ones (filed and not needed, newest first), with every chip's count,
 * all worked out in SQL: nothing reads more than the page's rows. The
 * due-window counts, which both views show, count the open deadlines the
 * search, kind and assignee find; the open view is current clients only, as
 * openDeadlines() is, and the done view every client in the person's scope.
 */
export function listDeadlines(db: Db, actor: Actor, req: DeadlineListQuery | undefined, now: Date): DeadlineList {
  const body = req ? record(req) : {}
  const view = body.view === 'done' ? 'done' : 'open'
  const due: DueWindow = body.due === undefined || body.due === null ? DEFAULT_DUE_WINDOW : oneOf(body.due, DUE_WINDOWS, 'due', 'The due window')
  const kind = optionalOneOf(body.kind, DEADLINE_KINDS, 'kind', 'The kind of deadline')
  const assignee = assigneeFilter(body.assignee)
  const search = wordsMatchSql(SEARCHED, optionalText(body.search, 'search', 'The search', { max: 200 }) ?? '')
  const limit = body.limit === undefined || body.limit === null ? DEFAULT_DEADLINE_LIMIT : Math.min(MAX_DEADLINE_LIMIT, requiredId(body.limit, 'limit', 'The number of deadlines'))
  const offset = optionalInteger(body.offset, 'offset', 'Where the page starts', { min: 0 }) ?? 0
  const today = todayInLondon(now)
  const canAssign = roleAtLeast(actor.role, 'manager')
  const page: Page = { kind: kindSql(kind), assignee: assigneeSql(actor, assignee), limit, offset }

  const open = allOf(openWhere(actor, { includeOverdue: true }, today), search)
  const dueFacet = dueCounts(db, allOf(open, page.kind, page.assignee), today)
  const shown =
    view === 'done'
      ? pageOf(db, actor, allOf({ sql: "d.status <> 'open'", params: [] }, clientScopeSql(actor, 'c'), search), 'd.done_at DESC, d.id DESC', page, today)
      : pageOf(db, actor, allOf(open, dueWindowSql(due, today)), OPEN_ORDER, page, today)
  return { rows: shown.rows, total: shown.total, facets: { due: dueFacet, ...shown.chips }, today, canAssign }
}

// ── One client ──────────────────────────────────────────────────────────────

/** Services (and registers) that give deadlines. */
/**
 * The client file's open card in two groups (07 §36.3): due within 12 months
 * (the rules' own horizon, CREATE_HORIZON_DAYS, overdue included), and due
 * later, the periods under way. Both are given, in order, even when empty.
 */
export function clientDeadlineGroups(open: DeadlineRow[]): ClientDeadlineGroup[] {
  const groupOf = (r: DeadlineRow): ClientDeadlineGroupKey => (r.daysLeft <= CREATE_HORIZON_DAYS ? 'within12Months' : 'later')
  return CLIENT_DEADLINE_GROUPS.map((key) => {
    const rows = open.filter((r) => groupOf(r) === key)
    return { key, label: CLIENT_DEADLINE_GROUP_LABELS[key], count: rows.length, rows }
  })
}

const DEADLINE_SERVICES = new Set(['accounts', 'ct600', 'confirmation_statement', 'company_secretarial', 'vat', 'payroll', 'pension', 'p11d', 'cis', 'self_assessment', 'partnership_return', 'trust_return', 'mtd_income_tax'])

export function clientDeadlines(db: Db, actor: Actor, clientId: number, now: Date): ClientDeadlines {
  assertClientAccess(db, actor, clientId)
  const row = clientFactsRow(db, clientId)
  if (!row) throw notFound('That client no longer exists.')
  const today = todayInLondon(now)
  // Only a former client's are hidden: a winding-down client's open rows stay until they are closed (C15.21).
  const noLonger = !isDeadlineClient({ status: row.status, companyStatus: row.company_status })
  const facts = loadFacts(db, [row], now).get(clientId)!
  const open = noLonger
    ? []
    : (db.prepare(`${SELECT_DEADLINE} WHERE d.client_id = ? AND d.status = 'open' AND d.historic = 0 ORDER BY d.due_date, d.kind, d.id`).all(clientId) as DeadlineDbRow[]).map((r) =>
        toRow(r, actor, today)
      )
  // Kept as history (07 §6): the client's own, oldest first, shown whether or not the practice still acts for them.
  const historic = (
    db.prepare(`${SELECT_DEADLINE} WHERE d.client_id = ? AND d.status = 'open' AND d.historic = 1 ORDER BY d.period_end, d.due_date, d.kind, d.id`).all(clientId) as DeadlineDbRow[]
  ).map((r) => toRow(r, actor, today))
  const done = (db.prepare(`${SELECT_DEADLINE} WHERE d.client_id = ? AND d.status <> 'open' ORDER BY d.done_at DESC, d.id DESC LIMIT 500`).all(clientId) as DeadlineDbRow[]).map((r) =>
    toRow(r, actor, today)
  )
  const cannotWorkOut: DeadlinePlanNote[] = noLonger
    ? []
    : deadlinePlanProblems(deadlineFacts(facts)).map((p) => ({ service: p.service, serviceLabel: serviceLabel(p.service), kind: p.kind, need: p.need, fix: p.fix }))
  // A former client's open rows are hidden, but counted for the client file (07 §36.5).
  const hiddenOpen = noLonger ? (db.prepare(`SELECT count(*) AS n FROM deadlines d WHERE d.client_id = ? AND d.status = 'open' AND d.historic = 0`).get(clientId) as { n: number }).n : 0
  const hasDeadlineServices =
    facts.services.some((s) => DEADLINE_SERVICES.has(s.service)) || facts.pensions.some((p) => p.dutiesStartDate) || facts.payrollSchemes.some((s) => s.status === 'running')
  return {
    client: deadlineClient(row as unknown as Record<string, unknown>),
    open,
    openGroups: clientDeadlineGroups(open),
    done,
    historic,
    cannotWorkOut,
    noLonger,
    stoppedOn: (row.ceased_on as CivilDate | null) ?? null,
    tradingStoppedOn: (row.trading_ceased_on as CivilDate | null) ?? null,
    hiddenOpen,
    hasDeadlineServices,
    today
  }
}

// ── Working deadlines out ───────────────────────────────────────────────────

/**
 * What a client's deadlines worked out again changed: added (of which
 * revived and reinstated), removed (of which retired), updated (of which
 * moved), reversioned and closed by a register (see DeadlinePlanCounts).
 */
export type RegenerateResult = DeadlinePlanCounts

const NOTHING: RegenerateResult = { added: 0, revived: 0, reinstated: 0, removed: 0, retired: 0, updated: 0, moved: 0, reversioned: 0, closedByRegister: 0 }

// ── HMRC's flags and the breaker (07 §27.1, §27.4) ──────────────────────────

/** Every data issue HMRC's feed raises for a client starts with this ('hmrc:12:'), so a recheck resolves the ones no longer true. */
export const hmrcIssuePrefix = (clientId: number): string => `hmrc:${clientId}:`

/** The data issue that holds one deadline's change for a partner: open while it is held. */
export const heldIssueKey = (clientId: number, deadlineId: number): string => `${hmrcIssuePrefix(clientId)}held:${deadlineId}`

/**
 * The data issue of one HMRC flag: on its stored row (`hmrc:12:hmrc_still_open:345`),
 * or, for a period with no stored row, on the period (`hmrc:12:hmrc_after_service:vat_return:2026-12-31`).
 */
const flagIssueKey = (clientId: number, flag: Pick<HmrcFlag, 'code' | 'deadlineId' | 'kind' | 'periodEnd'>): string =>
  flag.deadlineId === null ? `${hmrcIssuePrefix(clientId)}${flag.code}:${flag.kind}:${flag.periodEnd}` : `${hmrcIssuePrefix(clientId)}${flag.code}:${flag.deadlineId}`

/** The HMRC service a held step belongs to: Income Tax's kinds under MTD-IT, the VAT return (and anything else) under MTD-VAT. */
export const heldStepService = (kind: DeadlineKind): HmrcAgentService => (kind === 'mtd_update' || kind === 'self_assessment' ? 'MTD-IT' : 'MTD-VAT')

/** The steps a plan held under one HMRC service, in words. */
export interface HeldServiceSteps {
  service: HmrcAgentService
  steps: string[]
}

/**
 * What a plan the breaker held tells the ledger: the client, the trigger, how many steps it held now, why, each step in
 * words, and the same steps by the service they belong to (07 §27.2 row 1222: results per client and service; P8.80b).
 */
export interface HeldDeadlinePlan {
  clientId: number
  trigger: Exclude<DeadlineTrigger, 'sync'>
  held: number
  why: string
  steps: string[]
  services: HeldServiceSteps[]
}

export type HeldPlanRecorder = (db: Db, plan: HeldDeadlinePlan, now: Date) => void

const heldRecorders = new Map<string, HeldPlanRecorder>()

/**
 * Lets another domain record a plan the breaker held for a trigger that is
 * not the sync (07 §27.1: "recorded in the ledger with its trigger"): the
 * ledger, `hmrc_sync_runs`, is integrations', and compliance never imports
 * integrations, so integrations registers its writer here. Called inside
 * the transaction that applied the rest of the plan. Registering the same
 * id again replaces it.
 */
export function registerHeldPlanRecorder(id: string, record: HeldPlanRecorder): void {
  heldRecorders.set(id, record)
}

/** Forgets every held-plan recorder (tests). */
export function clearHeldPlanRecorders(): void {
  heldRecorders.clear()
}

/** The ids of the client's deadlines whose change is held for a partner (an open `held` issue). */
function heldDeadlineIds(db: Db, clientId: number): Set<number> {
  const prefix = `${hmrcIssuePrefix(clientId)}held:`
  const rows = db
    .prepare("SELECT dedupe_key FROM data_issues WHERE substr(dedupe_key, 1, ?) = ? AND status IN ('open', 'in_progress')")
    .all(prefix.length, prefix) as Array<{ dedupe_key: string }>
  return new Set(rows.map((r) => Number(r.dedupe_key.slice(prefix.length))).filter((id) => Number.isInteger(id) && id > 0))
}

/**
 * What a held step would do, as a rejection remembers it (OD-71): its action, the period end it leaves the deadline on
 * and the date it sets (the due date, or the day it closes the deadline as done).
 */
function stepContent(step: DeadlineStep, before: StoredDeadline | undefined): string {
  const periodEnd = 'periodEnd' in step ? step.periodEnd : (before?.periodEnd ?? '')
  const date = 'dueDate' in step ? step.dueDate : 'doneOn' in step ? (step.doneOn ?? '') : ''
  return `${step.action}:${periodEnd}:${date}`
}

/**
 * The key of a deadline change a partner rejected (OD-71): the held issue, resolved, renamed by integrations'
 * rejectHeld() from `hmrc:<clientId>:held:<deadlineId>` to `hmrc:<clientId>:rejected:<deadlineId>:<content>`, the
 * content being what the issue kept in `field` when it was raised. While that row stands, the same step is neither
 * applied nor held again; applyFacts renames it `hmrc:<clientId>:lapsed:<issue id>` once the plan no longer has the step.
 */
const rejectedIssueKey = (clientId: number, deadlineId: number, content: string): string => `${hmrcIssuePrefix(clientId)}rejected:${deadlineId}:${content}`

/** The deadline changes a partner rejected for the client that still stand: each row's key, with its deadline's id. */
function rejectedSteps(db: Db, clientId: number): Map<string, number> {
  const prefix = `${hmrcIssuePrefix(clientId)}rejected:`
  const rows = db.prepare("SELECT dedupe_key FROM data_issues WHERE substr(dedupe_key, 1, ?) = ? AND status = 'resolved'").all(prefix.length, prefix) as Array<{ dedupe_key: string }>
  return new Map(rows.map((r) => [r.dedupe_key, Number(r.dedupe_key.slice(prefix.length).split(':')[0])]))
}

const deadlineWords = (s: Pick<StoredDeadline, 'kind' | 'periodEnd'>): string => `${DEADLINE_KIND_INFO[s.kind].label} for the period ending ${formatCivilDate(s.periodEnd)}`

/** What a held step would do, in words, after the deadline's own name. */
function stepWords(step: DeadlineStep): string {
  switch (step.action) {
    case 'remove':
      return 'remove it'
    case 'retire':
      return 'keep it as not needed'
    case 'supersede':
      return 'replace it with HMRC’s record of the period'
    case 'close':
    case 'file':
      return `close it as done on ${formatCivilDate(step.doneOn)}`
    case 'refile':
      return `take HMRC’s filing date, ${formatCivilDate(step.doneOn)}`
    case 'move':
    case 'rekey':
      return `move it onto the period ending ${formatCivilDate(step.periodEnd)}, due ${formatCivilDate(step.dueDate)}`
    case 'adopt':
      // A row HMRC stopped listing, on a held client: accepting keeps it open and raises its flag (OD-80).
      if (step.basis.endsWith(WITHDRAWN_SUFFIX)) return 'keep it open and flag it to be checked: HMRC no longer lists this period'
      return `move its due date to ${formatCivilDate(step.dueDate)}`
    case 'update':
    case 'revive':
      return `move its due date to ${formatCivilDate(step.dueDate)}`
    case 'reinstate':
      return 'put it back on the worklist'
    case 'claim':
      return step.source.startsWith('pension:') ? 'link it to its pension' : 'link it to its PAYE scheme'
    case 'insert':
      return 'add it'
  }
}

/** Takes a step the breaker held out of the counts it was planned under (see planDeadlineChanges). */
function uncount(counts: RegenerateResult, step: DeadlineStep, before: StoredDeadline | undefined): void {
  switch (step.action) {
    case 'remove':
      counts.removed -= 1
      break
    case 'retire':
      counts.removed -= 1
      counts.retired -= 1
      break
    case 'move':
    case 'rekey':
      counts.updated -= 1
      counts.moved -= 1
      break
    case 'update':
    case 'adopt':
      if (before && step.dueDate === before.dueDate && step.basis === before.basis && step.periodStart === before.periodStart && step.taxYear === before.taxYear) counts.reversioned -= 1
      else counts.updated -= 1
      if (step.action === 'adopt' && step.clearHistoric) {
        counts.added -= 1
        counts.reinstated -= 1
      }
      break
    case 'revive':
      counts.added -= 1
      counts.revived -= 1
      break
    case 'reinstate':
      counts.added -= 1
      counts.reinstated -= 1
      break
    case 'close':
      counts.closedByRegister -= 1
      break
    case 'file':
    case 'refile':
    case 'supersede':
    case 'claim':
    case 'insert':
      break
  }
}

/**
 * The open `hmrc:<clientId>:` issues of a frozen feed's kinds, which a
 * recheck keeps as they are (07 §27.1, when the feed stops). An issue's kind
 * is its key's period part (`hmrc:12:hmrc_after_service:vat_return:2026-12-31`)
 * or, for one on a stored row (a flag or a held change), that row's kind.
 * One query for the client.
 */
function frozenIssueKeys(db: Db, clientId: number, frozen: ReadonlySet<DeadlineKind>): string[] {
  const prefix = hmrcIssuePrefix(clientId)
  const open = db
    .prepare(
      `SELECT i.dedupe_key AS key, d.kind AS kind FROM data_issues i
       LEFT JOIN deadlines d ON i.entity = 'deadline' AND d.id = CAST(i.entity_id AS INTEGER) AND d.client_id = ?
       WHERE i.dedupe_key LIKE ? ESCAPE '\\' AND i.status IN ('open', 'in_progress')`
    )
    .all(clientId, `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`) as Array<{ key: string; kind: DeadlineKind | null }>
  return open
    .filter(({ key, kind }) => {
      const parts = key.slice(prefix.length).split(':')
      const of = parts.length === 3 ? (parts[1] as DeadlineKind) : kind
      return of !== null && frozen.has(of)
    })
    .map(({ key }) => key)
}

/**
 * Raises the plan's HMRC flags and resolves the ones no longer true, all
 * with the prefix `hmrc:<clientId>:`; a held change's issue stays open until
 * a partner accepts or rejects it. Each feed is frozen on its own
 * (`hmrc.frozenKinds`): for a frozen feed's kinds only `hmrc_feed_stopped`
 * is raised, and every existing flag of those kinds is kept as it is, while
 * the live feed's flags are raised and resolved as usual; with every feed
 * frozen nothing is resolved at all (07 §27.1, when the feed stops). A flag
 * on a period this plan inserted (`inserted`, the new rows' ids by kind and
 * period end) is raised on the new row, as the next run raises it; one on a
 * period with no row is keyed by the period, with no entity id.
 */
function syncHmrcIssues(db: Db, clientId: number, hmrc: HmrcPlan, held: ReadonlySet<number>, inserted: ReadonlyMap<string, number>, now: Date): void {
  const frozen = new Set<DeadlineKind>(hmrc.frozenKinds)
  const raised = new Set<string>()
  for (const planned of hmrc.flags) {
    if (frozen.has(planned.kind) && planned.code !== 'hmrc_feed_stopped') continue
    const flag = planned.deadlineId === null ? { ...planned, deadlineId: inserted.get(`${planned.kind}|${planned.periodEnd}`) ?? null } : planned
    const dedupeKey = flagIssueKey(clientId, flag)
    raised.add(dedupeKey)
    raiseIssue(
      db,
      {
        dedupeKey,
        source: 'hmrc',
        kind: flag.code,
        severity: flag.severity,
        title: flag.message,
        detail: deadlineWords(flag),
        clientId,
        entity: 'deadline',
        entityId: flag.deadlineId
      },
      now
    )
  }
  if (hmrc.synced.every((kind) => frozen.has(kind))) return
  for (const id of held) raised.add(heldIssueKey(clientId, id))
  if (frozen.size) for (const key of frozenIssueKeys(db, clientId, frozen)) raised.add(key)
  resolveIssuesNotIn(db, hmrcIssuePrefix(clientId), raised, now)
}

// ── Links from other domains ────────────────────────────────────────────────

/**
 * Records in another domain that link to deadlines: work's tasks
 * (`tasks.deadline_id`). Their link column is ON DELETE SET NULL, so a
 * deleted row would cut the link without a word (07 §36.1, DC-18); a row any
 * source links to counts as touched instead, and the rules retire it rather
 * than delete it when they stop giving it (§36.5).
 */
export interface DeadlineLinkSource {
  /** Unique: '<domain>.<what>'. Registering the same id again replaces it. */
  id: string
  /** Of these deadlines (one client's, read in one go), how many of its records link to each, by deadline id; one nothing links to is left out. */
  count: (db: Db, deadlineIds: readonly number[]) => ReadonlyMap<number, number>
  /** That many links in words, as a retired row's reason gives them ('a task', '2 tasks'): "… because it has a task linked to it". */
  describe: (n: number) => string
}

const linkSources = new Map<string, DeadlineLinkSource>()

/**
 * Lets another domain say which deadlines its records link to, so a linked
 * row is retired, never deleted, and the link survives (C15.3b): work
 * registers its tasks. Compliance never reads the other domain's tables.
 */
export function registerDeadlineLinkSource(source: DeadlineLinkSource): void {
  linkSources.set(source.id, source)
}

/** Forgets every deadline link source (tests). */
export function clearDeadlineLinkSources(): void {
  linkSources.clear()
}

/** What the registered sources link to each of these deadlines, in words, by deadline id. */
function linksFrom(db: Db, deadlineIds: readonly number[]): Map<number, string[]> {
  const out = new Map<number, string[]>()
  if (deadlineIds.length === 0) return out
  for (const source of linkSources.values()) {
    for (const [id, n] of source.count(db, deadlineIds)) {
      if (n < 1) continue
      const words = out.get(id) ?? []
      words.push(source.describe(n))
      out.set(id, words)
    }
  }
  return out
}

/** The SQL condition for a row the rules retired: kept as not needed, and brought back if they give it again. */
const RETIRED_SQL =`status = 'not_needed' AND origin = 'generated' AND substr(rule, 1, ${RETIRED_RULE_PREFIX.length}) = '${RETIRED_RULE_PREFIX}'`

/**
 * Brings one client's deadlines in line with its facts (already read, for
 * `ctx.now`'s London day, the day it plans to: loadFacts(db, rows, ctx.now)).
 * Runs inside the caller's transaction. Every decision is
 * planDeadlineChanges()'s (src/shared/domain/deadline-plan.ts); this only
 * carries out the plan's steps, in order, and records its audit entry.
 * `closed` is the row a person or HMRC has just closed, when this runs
 * straight after it.
 *
 * For a client HMRC feeds (the plan's `hmrc` part; 07 §27.1), whatever
 * the trigger: the steps the breaker counts are held when it holds the
 * client, each as an open data issue `hmrc:<clientId>:held:<deadlineId>`,
 * and every other step, every insert included, applies here; a step on a
 * deadline whose change is already held is not carried out again until a
 * partner accepts (a run with `ctx.whole`) or rejects it. A step a partner
 * rejected is neither applied nor held again, whatever the trigger, until
 * the plan no longer has it (HMRC's answer or the record changed; OD-71).
 * A plan a person has previewed (`ctx.whole`) applies whole. A held plan from a trigger
 * that is not the sync goes to the registered recorders (the ledger). The
 * plan's flags are raised and resolved with the prefix `hmrc:<clientId>:`
 * (a held withdrawn row's flag, `hmrc.heldFlags`, in the run that applies its step),
 * and kept as they are while the feed is frozen. Clients HMRC does not feed
 * never pass through the breaker.
 */
function applyFacts(db: Db, facts: ClientFacts, ctx: ChangeContext, closed: JustClosed | null = null): RegenerateResult {
  const client = facts.client
  const clientStanding = { status: client.status, companyStatus: client.company_status }
  if (!isDeadlineClient(clientStanding)) return { ...NOTHING }
  const windingDown = isWindingDown(clientStanding)
  const today = todayInLondon(ctx.now)
  const rows = (
    db
      .prepare(
        `SELECT d.id, d.kind, d.period_end AS periodEnd, d.period_start AS periodStart, d.tax_year AS taxYear, d.source, d.due_date AS dueDate, d.basis, d.rule,
           d.origin, d.status, d.assignee_id AS assigneeId, d.note, d.historic, d.done_on AS doneOn,
           EXISTS (SELECT 1 FROM hmrc_submission_log s WHERE s.deadline_id = d.id) AS hmrc,
           (d.status = 'filed' AND d.done_on = d.due_date
             AND EXISTS (SELECT 1 FROM audit_log a WHERE a.entity = 'deadline' AND a.entity_id = CAST(d.id AS TEXT) AND a.action = 'deadlines.sweep')) AS swept
         FROM deadlines d WHERE d.client_id = ?`
      )
      .all(client.id) as Array<Omit<StoredDeadline, 'linkedBy' | 'historic' | 'sweptFiled'> & { historic: 0 | 1; hmrc: number; swept: 0 | 1 }>
  )
  // What links to each row, in words: an HMRC submission (compliance's own log), then each registered source's records (a task).
  const links = linksFrom(db, rows.map((r) => r.id))
  const stored = rows.map(
    ({ hmrc, historic, swept, ...s }): StoredDeadline => ({
      ...s,
      historic: historic === 1,
      sweptFiled: swept === 1,
      linkedBy: [...(hmrc ? ['an HMRC submission'] : []), ...(links.get(s.id) ?? [])]
    })
  )
  const plan = planDeadlineChanges({
    // The planner leaves a no-longer client alone; a winding-down one is planned for here (C15.21), so its standing goes as
    // a current client's. Nothing opening after the day it ceased is added, and without that day, nothing opening after today.
    client: {
      status: windingDown ? null : client.status,
      companyStatus: windingDown ? null : client.company_status,
      assignedTo: client.assigned_to,
      ceasedOn: (client.ceased_on as CivilDate | null) ?? (windingDown ? today : null)
    },
    facts: deadlineFacts(facts),
    stored,
    today,
    closed,
    fillGap: GAP_TRIGGERS.has(ctx.trigger ?? 'client_change')
  })
  // What applied: the plan's counts less the steps the breaker held (which the audit entry and the ledger report).
  const result: RegenerateResult = { ...plan.counts }
  const hmrc = plan.hmrc

  // The breaker (07 §27.1): which steps wait for a partner.
  const byId = new Map(stored.map((s) => [s.id, s]))
  const heldBefore = hmrc ? heldDeadlineIds(db, client.id) : new Set<number>()
  const holdNow = new Set<number>()
  if (hmrc && hmrc.breaker.held && !ctx.whole) for (const i of hmrc.breaker.counted) holdNow.add(i)
  const stillHeld = (step: DeadlineStep): boolean => !ctx.whole && step.action !== 'insert' && heldBefore.has(step.id)
  // A step a partner rejected is not carried out or asked again while the plan still has it (OD-71).
  const rejected = hmrc ? rejectedSteps(db, client.id) : new Map<string, number>()
  const rejectedNow = new Set<number>()
  const standing = new Set<string>()
  if (rejected.size && !ctx.whole) {
    plan.steps.forEach((step, i) => {
      if (step.action === 'insert') return
      const key = rejectedIssueKey(client.id, step.id, stepContent(step, byId.get(step.id)))
      if (!rejected.has(key)) return
      rejectedNow.add(i)
      standing.add(key)
    })
  }
  const skipped = new Set<number>()
  plan.steps.forEach((step, i) => {
    if (!holdNow.has(i) && !stillHeld(step) && !rejectedNow.has(i)) return
    skipped.add(i)
    uncount(result, step, step.action === 'insert' ? undefined : byId.get(step.id))
  })
  const newlyHeld = [...holdNow].filter((i) => {
    const step = plan.steps[i]
    return step.action !== 'insert' && !heldBefore.has(step.id) && !rejectedNow.has(i)
  })

  const at = ctx.now.toISOString()
  const by = actorId(ctx.actor)
  const remove = db.prepare('DELETE FROM deadlines WHERE id = ?')
  const retire = db.prepare(
    "UPDATE deadlines SET status = 'not_needed', rule = ?, not_needed_reason = ?, done_on = NULL, done_by = NULL, done_at = ?, updated_at = ?, updated_by = ? WHERE id = ? AND status = 'open'"
  )
  const update = db.prepare('UPDATE deadlines SET due_date = ?, basis = ?, rule = ?, period_start = ?, tax_year = ?, updated_at = ?, updated_by = ? WHERE id = ?')
  const move = db.prepare('UPDATE deadlines SET period_end = ?, due_date = ?, basis = ?, rule = ?, period_start = ?, tax_year = ?, updated_at = ?, updated_by = ? WHERE id = ?')
  const revive = db.prepare(
    `UPDATE deadlines SET status = 'open', not_needed_reason = NULL, done_on = NULL, done_by = NULL, done_at = NULL,
       due_date = ?, basis = ?, rule = ?, period_start = ?, tax_year = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ${RETIRED_SQL}`
  )
  const close = db.prepare("UPDATE deadlines SET status = 'filed', done_on = ?, done_at = ?, done_by = NULL, note = coalesce(note, ?), updated_at = ?, updated_by = ? WHERE id = ? AND status = 'open'")
  const reinstate = db.prepare("UPDATE deadlines SET historic = 0, updated_at = ?, updated_by = ? WHERE id = ? AND historic = 1 AND status = 'open'")
  const adopt = db.prepare(
    "UPDATE deadlines SET due_date = ?, basis = ?, rule = ?, period_start = ?, tax_year = ?, historic = CASE WHEN ? THEN 0 ELSE historic END, updated_at = ?, updated_by = ? WHERE id = ? AND status = 'open'"
  )
  const rekey = db.prepare(
    "UPDATE deadlines SET period_end = ?, due_date = ?, basis = ?, rule = ?, period_start = ?, tax_year = ?, historic = CASE WHEN ? THEN 0 ELSE historic END, updated_at = ?, updated_by = ? WHERE id = ? AND status = 'open'"
  )
  const supersede = db.prepare(
    "UPDATE deadlines SET status = 'not_needed', not_needed_reason = ?, done_on = NULL, done_by = NULL, done_at = ?, updated_at = ?, updated_by = ? WHERE id = ? AND status = 'open'"
  )
  const file = db.prepare(
    `UPDATE deadlines SET status = 'filed', done_on = ?, done_at = ?, done_by = NULL, note = coalesce(note, ?), historic = CASE WHEN ? THEN 0 ELSE historic END,
       updated_at = ?, updated_by = ? WHERE id = ? AND status = 'open'`
  )
  // HMRC's received date over the sweep's: status, who filed it, assignee and reminders kept; the note added to any already there.
  const refile = db.prepare(
    `UPDATE deadlines SET done_on = ?, note = CASE WHEN note IS NULL OR trim(note) = '' THEN ? ELSE note || char(10) || ? END, updated_at = ?, updated_by = ?
     WHERE id = ? AND status = 'filed'`
  )
  // C6.6: only an imported row with no register is taken as its register's deadline; nothing else on it changes.
  const claim = db.prepare("UPDATE deadlines SET source = ?, updated_at = ?, updated_by = ? WHERE id = ? AND origin = 'imported' AND source = ''")
  const insert = db.prepare(
    `INSERT INTO deadlines (client_id, kind, period_end, period_start, tax_year, source, due_date, basis, rule, origin, status, assignee_id,
       done_on, done_at, note, historic, created_at, updated_at, created_by, updated_by)
     VALUES (@client_id, @kind, @period_end, @period_start, @tax_year, @source, @due_date, @basis, @rule, 'generated', @status, @assignee_id,
       @done_on, @done_at, @note, @historic, @at, @at, @by, @by)`
  )
  const applied = new Set<number>()
  /** The rows this plan inserted, by kind and period end: an HMRC flag on the period is raised on the new row. */
  const inserted = new Map<string, number>()
  plan.steps.forEach((step, i) => {
    if (skipped.has(i)) return
    switch (step.action) {
      case 'remove':
        remove.run(step.id)
        completeSubject(db, deadlineSubjectKey(step.id), ctx.now)
        break
      case 'retire':
        retire.run(step.rule, step.reason, at, at, by, step.id)
        completeSubject(db, deadlineSubjectKey(step.id), ctx.now)
        break
      case 'update':
        update.run(step.dueDate, step.basis, step.rule, step.periodStart, step.taxYear, at, by, step.id)
        break
      case 'move':
        move.run(step.periodEnd, step.dueDate, step.basis, step.rule, step.periodStart, step.taxYear, at, by, step.id)
        break
      case 'revive':
        revive.run(step.dueDate, step.basis, step.rule, step.periodStart, step.taxYear, at, by, step.id)
        break
      case 'close':
        close.run(step.doneOn, at, step.note, at, by, step.id)
        completeSubject(db, deadlineSubjectKey(step.id), ctx.now)
        break
      case 'reinstate':
        reinstate.run(at, by, step.id)
        break
      case 'adopt':
        adopt.run(step.dueDate, step.basis, step.rule, step.periodStart, step.taxYear, step.clearHistoric ? 1 : 0, at, by, step.id)
        break
      case 'rekey':
        rekey.run(step.periodEnd, step.dueDate, step.basis, step.rule, step.periodStart, step.taxYear, step.clearHistoric ? 1 : 0, at, by, step.id)
        break
      case 'claim':
        claim.run(step.source, at, by, step.id)
        break
      case 'supersede':
        supersede.run(step.reason, at, at, by, step.id)
        completeSubject(db, deadlineSubjectKey(step.id), ctx.now)
        break
      case 'file':
        file.run(step.doneOn, at, step.note, step.clearHistoric ? 1 : 0, at, by, step.id)
        completeSubject(db, deadlineSubjectKey(step.id), ctx.now)
        break
      case 'refile': {
        const before = byId.get(step.id)
        refile.run(step.doneOn, step.note, step.note, at, by, step.id)
        recordChange(
          db,
          ctx.actor,
          {
            action: 'deadlines.hmrcFilingDate',
            entity: 'deadline',
            entityId: step.id,
            clientId: client.id,
            summary: `Filing date from HMRC: ${formatCivilDate(step.doneOn)}; it was ${before?.doneOn ? formatCivilDate(before.doneOn) : 'not recorded'}`,
            before: { done_on: before?.doneOn ?? null },
            after: { done_on: step.doneOn }
          },
          ctx.now
        )
        break
      }
      case 'insert': {
        const r = insert.run({
          client_id: client.id,
          kind: step.kind,
          period_end: step.periodEnd,
          period_start: step.periodStart,
          tax_year: step.taxYear,
          source: step.source,
          due_date: step.dueDate,
          basis: step.basis,
          rule: step.rule,
          status: step.status,
          assignee_id: step.assigneeId,
          done_on: step.doneOn,
          done_at: step.doneOn ? at : null,
          note: step.note,
          // A period the workbook skipped is added as history (C6.12): open, in no open list, shown on the client file.
          historic: step.historic ? 1 : 0,
          at,
          by
        })
        inserted.set(`${step.kind}|${step.periodEnd}`, Number(r.lastInsertRowid))
        return
      }
    }
    applied.add(step.id)
  })

  if (hmrc) {
    // A held change a partner accepted (the whole plan applied) is no longer held.
    for (const id of heldBefore) if (ctx.whole && applied.has(id)) resolveIssue(db, heldIssueKey(client.id, id), null, ctx.now)
    const why = hmrc.breaker.why ?? 'held for a partner'
    const heldSteps: string[] = []
    const heldByService = new Map<HmrcAgentService, string[]>()
    for (const i of newlyHeld) {
      const step = plan.steps[i]
      if (step.action === 'insert') continue
      const before = byId.get(step.id)
      const words = before ? `${deadlineWords(before)}: ${stepWords(step)}` : stepWords(step)
      heldSteps.push(words)
      const service = before ? heldStepService(before.kind) : 'MTD-VAT'
      heldByService.set(service, [...(heldByService.get(service) ?? []), words])
      raiseIssue(
        db,
        {
          dedupeKey: heldIssueKey(client.id, step.id),
          source: 'hmrc',
          kind: 'hmrc_change_held',
          severity: 'warning',
          title: 'A change to this deadline is held for a partner to accept or reject.',
          detail: `${words}. Held because ${why}.`,
          clientId: client.id,
          entity: 'deadline',
          entityId: step.id,
          // What a rejection remembers the step by (OD-71), not a field of the client's record.
          field: stepContent(step, before)
        },
        ctx.now
      )
    }
    // A rejection lapses once the plan no longer has its step (HMRC's answer or the record changed), or the plan applied
    // whole; one on a frozen feed's deadline is kept as it is, like the feed's flags.
    const frozen = new Set<DeadlineKind>(hmrc.frozenKinds)
    const lapse = db.prepare("UPDATE data_issues SET dedupe_key = ? || id, updated_at = ? WHERE dedupe_key = ? AND status = 'resolved'")
    for (const [key, deadlineId] of rejected) {
      const row = byId.get(deadlineId)
      if (standing.has(key) || (row && frozen.has(row.kind))) continue
      lapse.run(`${hmrcIssuePrefix(client.id)}lapsed:`, at, key)
    }
    const stillOpen = new Set([...heldBefore].filter((id) => !(ctx.whole && applied.has(id))))
    for (const i of newlyHeld) {
      const step = plan.steps[i]
      if (step.action !== 'insert') stillOpen.add(step.id)
    }
    // A held row HMRC stopped listing is flagged in the run a partner accepts it in, as an unheld plan flags one (OD-80).
    const accepted = ctx.whole ? hmrc.heldFlags.filter((f) => f.deadlineId !== null && applied.has(f.deadlineId)) : []
    syncHmrcIssues(db, client.id, accepted.length ? { ...hmrc, flags: [...hmrc.flags, ...accepted] } : hmrc, stillOpen, inserted, ctx.now)
    const trigger = ctx.trigger ?? 'client_change'
    if (heldSteps.length && trigger !== 'sync') {
      const services = [...heldByService].map(([service, steps]) => ({ service, steps }))
      for (const recordHeld of heldRecorders.values()) recordHeld(db, { clientId: client.id, trigger, held: heldSteps.length, why, steps: heldSteps, services }, ctx.now)
    }
  }

  // Nothing written: no audit entry (a change held at an earlier run is not planned again).
  if (applied.size === 0 && !plan.steps.some((s, i) => s.action === 'insert' && !skipped.has(i)) && newlyHeld.length === 0) return result
  if (plan.audit) {
    const { summary, ...after } = plan.audit
    const waiting = skipped.size - newlyHeld.length - rejectedNow.size
    const heldWords = [
      newlyHeld.length ? `; held ${newlyHeld.length} of these changes for a partner to accept or reject (${hmrc?.breaker.why ?? 'the breaker'})` : '',
      waiting > 0 ? `; ${waiting} of these changes still held for a partner from an earlier check` : '',
      rejectedNow.size ? `; ${rejectedNow.size} of these changes left out because a partner rejected them` : ''
    ].join('')
    recordChange(
      db,
      ctx.actor,
      {
        action: 'deadlines.regenerate',
        entity: 'client',
        entityId: client.id,
        clientId: client.id,
        summary: `Worked out ${client.name}’s deadlines again: ${summary}${heldWords}`,
        after: {
          ...after,
          ...(skipped.size > rejectedNow.size ? { held: skipped.size - rejectedNow.size } : {}),
          ...(rejectedNow.size ? { rejected: rejectedNow.size } : {})
        }
      },
      ctx.now
    )
  }
  return result
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/**
 * Open deadlines whose rule's version alone changed (a new version of the
 * rules, with the same dates and reasons) are one line for the whole run,
 * on no client's history, so a version bump never reads as a "moved" on
 * every client.
 */
function recordReversioned(db: Db, ctx: ChangeContext, rows: number, clients: number): void {
  if (rows === 0) return
  recordChange(
    db,
    ctx.actor,
    {
      action: 'deadlines.reversion',
      entity: 'deadline',
      summary: `Brought ${count(rows, 'open deadline', 'open deadlines')} for ${count(clients, 'client', 'clients')} up to the deadline rules ${DEADLINE_RULES_VERSION}: only the rule’s version changed, not a date or reason`,
      after: { reversioned: rows, clients, version: DEADLINE_RULES_VERSION }
    },
    ctx.now
  )
}

/**
 * Brings a client's deadlines in line with its services, dates and
 * registers (see the top of this file). Safe to call at any time and as
 * often as wanted: with nothing changed, it changes nothing. Given the row
 * a person or HMRC has just closed (`closed`, in the same transaction as
 * the close), the next one of its kind is added whatever its due date.
 */
export function regenerateDeadlines(db: Db, clientId: number, ctx: ChangeContext, closed: JustClosed | null = null): RegenerateResult {
  const run = (): RegenerateResult => {
    const row = clientFactsRow(db, clientId)
    if (!row) return { ...NOTHING }
    const r = applyFacts(db, loadFacts(db, [row], ctx.now).get(clientId)!, ctx, closed)
    recordReversioned(db, ctx, r.reversioned, 1)
    return r
  }
  return db.inTransaction ? run() : db.transaction(run)()
}

// ── After a close: the next one on the list ─────────────────────────────────

/** A change that has just closed a deadline (filed, paid or not needed), and the day it was closed. */
export interface ClosedContext extends ChangeContext {
  closed: JustClosed
}

export interface AfterClosed {
  /** What working the client's deadlines out again changed. */
  counts: RegenerateResult
  /**
   * What happens next, for the message after saving: "Next: {kind} for
   * {period}, due {date}, is on the list.", the same "was due on {date};
   * it is now on the list as overdue.", or "No next {kind}: {why}." Null
   * when there is nothing true to say: the practice no longer acts for the
   * client, or a later one of the chain is closed or kept as history already.
   */
  next: string | null
}

/** How far after the closed row's period end the rules are asked for its successor (a re-declaration's is three years on). */
const SUCCESSOR_MONTHS = 48

/** The columns of a deadline the chain reads, its enums narrowed. */
type ChainRow = Pick<DeadlinesRow, 'period_end' | 'period_start' | 'tax_year' | 'source' | 'title' | 'due_date'> & {
  kind: DeadlineKind
  status: DeadlineStatus
  historic: 0 | 1
}

/**
 * Why the rules give the closed row no successor: a service whose end date
 * cuts it off ("the service ended on 30 Jun 2026"), or none at all ("it
 * does not recur"); null when they do give one (it simply isn't stored).
 * The other reasons 07 §36.4 names come with what they read: "deadlines
 * stopped from {date}" with the stop (§36.5), and the partner's held
 * changes with HMRC's breaker (§27.1).
 */
function noSuccessorBecause(f: DeadlineFacts, closed: ChainRow): string | null {
  if (closed.kind === 'other') return 'it does not recur'
  const range = { from: addDays(closed.period_end, 1), to: addMonths(closed.period_end, SUCCESSOR_MONTHS) }
  const gives = (facts: DeadlineFacts): boolean => deadlineOccurrences(facts, range).some((o) => o.kind === closed.kind && o.source === closed.source)
  if (gives(f)) return null
  for (const s of f.services) {
    if (s.endsOn && gives({ ...f, services: f.services.map((x) => (x === s ? { ...x, endsOn: null } : x)) })) return `the service ended on ${formatCivilDate(s.endsOn)}`
  }
  return 'it does not recur'
}

/** The sentence afterDeadlineClosed() returns (see AfterClosed.next), read from what is stored once the rules have run. */
function nextAfterClosed(db: Db, clientId: number, ctx: ClosedContext): string | null {
  const facts = clientFactsRow(db, clientId)
  if (!facts || !isDeadlineClient({ status: facts.status, companyStatus: facts.company_status })) return null
  const columns = 'kind, period_end, period_start, tax_year, source, title, due_date, status, historic'
  const closed = db.prepare(`SELECT ${columns} FROM deadlines WHERE id = ? AND client_id = ?`).get(ctx.closed.id, clientId) as ChainRow | undefined
  if (!closed) return null
  const name = closed.kind === 'other' && closed.title ? closed.title : DEADLINE_KIND_INFO[closed.kind].label
  const later = db
    .prepare(`SELECT ${columns} FROM deadlines WHERE client_id = ? AND kind = ? AND source = ? AND period_end > ? ORDER BY period_end, id`)
    .all(clientId, closed.kind, closed.source, closed.period_end) as ChainRow[]
  const next = later.find((r) => r.status === 'open' && r.historic === 0)
  if (next) {
    const period = lowerFirst(deadlinePeriod({ kind: next.kind, periodEnd: next.period_end, periodStart: next.period_start, taxYear: next.tax_year, title: next.title }))
    const due = formatCivilDate(next.due_date)
    // 'Confirmation statement made up to 1 Oct 2027', not 'for made up to'.
    const which = `${name} ${period.startsWith('made up to ') ? period : `for ${period}`}`
    return compareDates(next.due_date, todayInLondon(ctx.now)) < 0 ? `Next: ${which} was due on ${due}; it is now on the list as overdue.` : `Next: ${which}, due ${due}, is on the list.`
  }
  if (later.length) return null
  const why = noSuccessorBecause(deadlineFacts(loadFacts(db, [facts], ctx.now).get(clientId)!), closed)
  return why ? `No next ${lowerFirst(name)}: ${why}.` : null
}

// ── Telling other domains a deadline was closed (07 §26.1, C10.10a) ─────────

/** A deadline that has just been closed (filed, paid or not needed), as a listener is told of it. */
export interface ClosedDeadline {
  id: number
  clientId: number
  kind: DeadlineKind
  periodEnd: CivilDate
  periodStart: CivilDate | null
  taxYear: string | null
  source: string
  status: Exclude<DeadlineStatus, 'open'>
  /** The day it was filed or paid; null when it was marked not needed. */
  doneOn: CivilDate | null
  reference: string | null
  /** The day the close took effect (ClosedContext.closed.on). */
  closedOn: CivilDate
}

export type DeadlineFiledListener = (db: Db, closed: ClosedDeadline, now: Date) => void

const filedListeners = new Map<string, DeadlineFiledListener>()

/**
 * Lets another domain hear that a deadline was closed: integrations, so the
 * HMRC sync checks again after a filing (07 §27.5) without compliance
 * importing integrations (07 §26.1). Called once per close from
 * afterDeadlineClosed(), so marking filed, marking not needed and a return
 * HMRC accepted through its API (recordApiSubmission) all reach it, inside
 * the transaction of the close. Registering the same id again replaces it.
 */
export function registerDeadlineFiledListener(id: string, listener: DeadlineFiledListener): void {
  filedListeners.set(id, listener)
}

/** Forgets every deadline-filed listener (tests). */
export function clearDeadlineFiledListeners(): void {
  filedListeners.clear()
}

/** Tells each registered listener about the row ctx.closed names, once, if it is closed. */
function tellFiledListeners(db: Db, clientId: number, ctx: ClosedContext): void {
  if (!filedListeners.size) return
  const r = db
    .prepare('SELECT id, client_id, kind, period_end, period_start, tax_year, source, status, done_on, reference FROM deadlines WHERE id = ? AND client_id = ?')
    .get(ctx.closed.id, clientId) as
    | Pick<DeadlineDbRow, 'id' | 'client_id' | 'kind' | 'period_end' | 'period_start' | 'tax_year' | 'source' | 'status' | 'done_on' | 'reference'>
    | undefined
  if (!r || r.status === 'open') return
  const closed: ClosedDeadline = {
    id: r.id,
    clientId: r.client_id,
    kind: r.kind,
    periodEnd: r.period_end,
    periodStart: r.period_start,
    taxYear: r.tax_year,
    source: r.source,
    status: r.status,
    doneOn: r.done_on,
    reference: r.reference,
    closedOn: ctx.closed.on
  }
  for (const listener of filedListeners.values()) listener(db, closed, ctx.now)
}

/**
 * Straight after a person or HMRC closed one of the client's deadlines
 * (`ctx.closed`), inside the same transaction: the client's rules run again
 * with it, so rule (c) puts its successor on the list whatever its due date
 * (live, and back from history if it was kept as history), and the result
 * says what is next (07 §36.4). Roll-forward needs only what working
 * deadlines out needs: a client the practice acts for (Dormant, prospects,
 * onboarding and Companies House's insolvency or strike-off statuses
 * included), a service, register or scheme that gives the kind, the
 * service's dates and, once recorded, the day the business ceased.
 */
export function afterDeadlineClosed(db: Db, clientId: number, ctx: ClosedContext): AfterClosed {
  const run = (): AfterClosed => {
    const counts = regenerateDeadlines(db, clientId, ctx, ctx.closed)
    const next = nextAfterClosed(db, clientId, ctx)
    tellFiledListeners(db, clientId, ctx)
    return { counts, next }
  }
  return db.inTransaction ? run() : db.transaction(run)()
}

/** Every current or winding-down client's deadlines worked out again (the background check, and Recheck). */
export function regenerateAllDeadlines(db: Db, ctx: ChangeContext, onlyFor?: (row: ClientFactsRow) => boolean): RecheckDeadlinesResult {
  return db.transaction((): RecheckDeadlinesResult => {
    const rows = (db.prepare(`SELECT ${CLIENT_FACT_COLUMNS} ${CLIENT_FACT_FROM} WHERE ${deadlineClientsSql('c')} ORDER BY c.id`).all() as ClientFactsRow[]).filter((r) => !onlyFor || onlyFor(r))
    // The check itself (no trigger given) runs as a rules bump or a parser upgrade when either changed since the last one (07 §27.1).
    const trigger: DeadlineTrigger = ctx.trigger ?? (onlyFor ? null : checkTriggerFor(db)) ?? 'six_hourly_check'
    const facts = loadFacts(db, rows, ctx.now)
    const total: RecheckDeadlinesResult = { clients: rows.length, added: 0, removed: 0, updated: 0 }
    const reversioned = { rows: 0, clients: 0 }
    for (const row of rows) {
      const r = applyFacts(db, facts.get(row.id)!, { ...ctx, trigger })
      total.added += r.added
      total.removed += r.removed
      total.updated += r.updated + r.closedByRegister
      reversioned.rows += r.reversioned
      if (r.reversioned) reversioned.clients += 1
    }
    recordReversioned(db, ctx, reversioned.rows, reversioned.clients)
    return total
  })()
}

/** Recheck from the screens: one client (anyone who may see it), or every client (managers and partners). */
export function recheckDeadlines(db: Db, actor: Actor, req: { clientId?: number | null } | undefined, now: Date): RecheckDeadlinesResult {
  const body = req ? record(req) : {}
  if (body.clientId !== undefined && body.clientId !== null) {
    const clientId = requiredId(body.clientId, 'clientId', 'The client')
    assertClientAccess(db, actor, clientId)
    const r = regenerateDeadlines(db, clientId, { actor, now })
    return { clients: 1, added: r.added, removed: r.removed, updated: r.updated + r.closedByRegister }
  }
  requireRole(actor, 'manager', 'work out every client’s deadlines again')
  // A person's recheck runs as the check does, but leaves noticing a rules bump or parser upgrade to the background check itself.
  return regenerateAllDeadlines(db, { actor, now, trigger: 'six_hourly_check' })
}

/**
 * A client was given to someone else: its open deadlines that were with
 * the previous person (or nobody) follow it, and so do its retired ones,
 * so one brought back is with the right person. One given to someone else
 * by hand stays with them.
 */
export function followAssignment(db: Db, clientId: number, from: number | null, to: number | null, ctx: ChangeContext): number {
  const at = ctx.now.toISOString()
  const follow = (which: string): number =>
    db
      .prepare(
        `UPDATE deadlines SET assignee_id = ?, updated_at = ?, updated_by = ?
         WHERE client_id = ? AND ${which} AND (assignee_id IS NULL OR assignee_id IS ?) AND assignee_id IS NOT ?`
      )
      .run(to, at, actorId(ctx.actor), clientId, from, to).changes
  const moved = follow("status = 'open'")
  const retired = follow(RETIRED_SQL)
  if (moved > 0 || retired > 0) {
    const name = to === null ? null : ((db.prepare('SELECT name FROM users WHERE id = ?').get(to) as { name: string } | undefined)?.name ?? null)
    const which = [moved ? count(moved, 'open deadline', 'open deadlines') : null, retired ? count(retired, 'deadline kept as not needed', 'deadlines kept as not needed') : null].filter(Boolean).join(' and ')
    recordChange(
      db,
      ctx.actor,
      {
        action: 'deadlines.followAssignment',
        entity: 'client',
        entityId: clientId,
        clientId,
        summary: `${which} went with the client to ${name ?? 'nobody'}`,
        before: { assignee_id: from },
        after: retired ? { assignee_id: to, moved, retired } : { assignee_id: to, moved }
      },
      ctx.now
    )
  }
  return moved
}

// ── Closing and reopening ───────────────────────────────────────────────────

function auditable(r: DeadlineDbRow): Record<string, unknown> {
  return {
    kind: r.kind,
    period_end: r.period_end,
    due_date: r.due_date,
    status: r.status,
    done_on: r.done_on,
    reference: r.reference,
    not_needed_reason: r.not_needed_reason,
    assignee_id: r.assignee_id,
    note: r.note
  }
}

const lowerFirst = (text: string): string => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text)

/** 'VAT return (period ending 30 Sep 2026)', for sentences. */
const what = (r: { kind: DeadlineKind; period_end: string; period_start: string | null; tax_year: string | null; title: string | null }): string =>
  r.kind === 'other' && r.title
    ? r.title
    : `${DEADLINE_KIND_INFO[r.kind].label} (${lowerFirst(deadlinePeriod({ kind: r.kind, periodEnd: r.period_end, periodStart: r.period_start, taxYear: r.tax_year, title: r.title }))})`

function refuseUnlessOpen(r: DeadlineDbRow): void {
  if (r.status === 'open') return
  const when = r.done_at ? ` on ${formatCivilDate(todayInLondon(new Date(r.done_at)))}` : ''
  const who = r.done_by_name ? ` by ${r.done_by_name}` : ''
  throw conflict(
    r.status === 'filed'
      ? `This deadline was already marked ${doneWord(r.kind)}${when}${who}. Reopen it first to change it.`
      : `This deadline was already marked not needed${when}${who}. Reopen it first to change it.`
  )
}

function noFuture(date: CivilDate, today: CivilDate, field: string, label: string): void {
  if (compareDates(date, today) > 0) throw invalid(`${label} can’t be in the future.`, field)
}

/**
 * The filing guard (DC-19): accounts, CT600, VAT, SA100, SA800, SA900 and
 * P11D can't be filed on or before their period's last day. A period still
 * running is refused outright (the deadline is the problem, so no field; the
 * submission log names its deadline field); one that has ended but is given
 * a filing date on or before its end names the date's field.
 */
export function refuseEarlyFiling(kind: DeadlineKind, periodEnd: CivilDate, filedOn: CivilDate, today: CivilDate, dateField: string, deadlineField?: string): void {
  const early = earlyFiling(kind, periodEnd, filedOn, today)
  if (early) throw early.running ? conflict(early.message, deadlineField) : invalid(early.message, dateField)
}

/**
 * The date a confirmation statement marked filed was made up to, its
 * confirmation date (C15.5c; CA 2006 s853A: the next review period runs from
 * the date actually used): the date given, or the earlier of its period end
 * and the day it was filed. It must be after the date the one before it was
 * made up to (the latest confirmation statement already marked filed whose
 * period ends before this one's), and not after the day it was filed; and
 * no other deadline of the client's may already be on that key. Null for
 * any other kind, which has no such date.
 */
function madeUpToOf(db: Db, r: DeadlineDbRow, value: unknown, doneOn: CivilDate): CivilDate | null {
  const label = 'The date it was made up to'
  if (r.kind !== 'confirmation_statement') {
    if (value !== undefined && value !== null && value !== '') throw invalid(`${DEADLINE_KIND_INFO[r.kind].label} isn’t a confirmation statement, so it has no made-up-to date.`, 'madeUpTo')
    return null
  }
  const madeUpTo = optionalDate(value, 'madeUpTo', label) ?? (compareDates(r.period_end, doneOn) < 0 ? r.period_end : doneOn)
  if (compareDates(madeUpTo, doneOn) > 0) throw invalid(`${label} can’t be after the day it was filed, ${formatCivilDate(doneOn)}.`, 'madeUpTo')
  const previous = (
    db
      .prepare("SELECT max(period_end) AS at FROM deadlines WHERE client_id = ? AND kind = 'confirmation_statement' AND status = 'filed' AND id <> ? AND period_end < ?")
      .get(r.client_id, r.id, r.period_end) as { at: string | null }
  ).at
  if (previous !== null && compareDates(madeUpTo, previous) <= 0) {
    throw invalid(`${label} must be after ${formatCivilDate(previous)}, the date the one before it was made up to.`, 'madeUpTo')
  }
  if (madeUpTo !== r.period_end) {
    const used = db.prepare('SELECT status FROM deadlines WHERE client_id = ? AND kind = ? AND period_end = ? AND source = ? AND id <> ?').get(r.client_id, r.kind, madeUpTo, r.source, r.id) as
      | { status: DeadlineStatus }
      | undefined
    if (used) {
      const status = used.status === 'open' ? 'open' : used.status === 'filed' ? doneWord(r.kind) : 'not needed'
      throw conflict(`There’s already a confirmation statement made up to ${formatCivilDate(madeUpTo)} for ${r.client_name} (${status}), so this one can’t be made up to that date too.`, 'madeUpTo')
    }
  }
  return madeUpTo
}

export function markFiled(db: Db, actor: Actor, req: MarkFiledInput | undefined, now: Date): DeadlineChangeResult {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The deadline')
  const today = todayInLondon(now)
  return db.transaction((): DeadlineChangeResult => {
    const before = deadlineFor(db, actor, id)
    refuseUnlessOpen(before)
    const info = DEADLINE_KIND_INFO[before.kind]
    const word = doneWord(before.kind)
    const doneOn = requiredDate(body.doneOn, 'doneOn', `The date it was ${word}`)
    noFuture(doneOn, today, 'doneOn', `The date it was ${word}`)
    refuseEarlyFiling(before.kind, before.period_end, doneOn, today, 'doneOn')
    const madeUpTo = madeUpToOf(db, before, body.madeUpTo, doneOn)
    const moved = madeUpTo !== null && madeUpTo !== before.period_end
    const reference = optionalText(body.reference, 'reference', 'The reference', { max: LIMITS.reference })
    const note = optionalText(body.note, 'note', 'The note', { max: LIMITS.note })
    const at = now.toISOString()
    // A filed row has a known outcome, so it is no longer history (07 §6): the flag is cleared in the same update.
    // A confirmation statement's period end becomes the date it was made up to, before anything works the client's deadlines out again.
    db.prepare(
      "UPDATE deadlines SET status = 'filed', historic = 0, period_end = ?, done_on = ?, reference = ?, note = ?, not_needed_reason = NULL, done_by = ?, done_at = ?, updated_at = ?, updated_by = ? WHERE id = ?"
    ).run(madeUpTo ?? before.period_end, doneOn, reference, note ?? before.note, actor.id, at, at, actor.id, id)
    let logged: number | null = null
    if (body.submission !== undefined && body.submission !== null) {
      if (!info.submission) throw invalid(`${info.label} isn’t an HMRC return, so it can’t go in the HMRC submissions log.`, 'submission')
      const s = record(body.submission)
      const outcome = s.outcome === undefined || s.outcome === null ? 'accepted' : oneOf(s.outcome, SUBMISSION_OUTCOMES, 'outcome', 'What HMRC said')
      const amount = optionalPence(s.amountPence, 'amountPence', 'The amount', true)
      const notes = optionalText(s.notes, 'submissionNotes', 'The notes', { max: LIMITS.note })
      const byTaxYear = before.tax_year !== null && ['self_assessment', 'partnership_return', 'trust_return', 'payroll_year_end', 'p11d'].includes(info.submission)
      const r = db
        .prepare(
          `INSERT INTO hmrc_submission_log (client_id, kind, period_end, tax_year, submitted_on, reference, outcome, amount_pence, notes, deadline_id, submitted_by,
             created_at, updated_at, created_by, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(before.client_id, info.submission, byTaxYear ? null : before.period_end, before.tax_year, doneOn, reference, outcome, amount, notes, id, actor.id, at, at, actor.id, actor.id)
      logged = Number(r.lastInsertRowid)
      recordChange(
        db,
        actor,
        {
          action: 'hmrc.create',
          entity: 'hmrc_submission',
          entityId: logged,
          clientId: before.client_id,
          summary: `Logged the HMRC submission of the ${what(before)} for ${before.client_name}`,
          after: { kind: info.submission, period_end: byTaxYear ? null : before.period_end, tax_year: before.tax_year, submitted_on: doneOn, reference, outcome, amount_pence: amount, deadline_id: id }
        },
        now
      )
    }
    const after = deadlineDbRow(db, id)!
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.markFiled',
        entity: 'deadline',
        entityId: id,
        clientId: before.client_id,
        summary: `Marked the ${what(before)} for ${before.client_name} ${word} on ${formatCivilDate(doneOn)}${moved ? `: made up to ${formatCivilDate(madeUpTo)}, not ${formatCivilDate(before.period_end)}` : ''}`,
        before: auditable(before),
        after: auditable(after)
      },
      now
    )
    completeSubject(db, deadlineSubjectKey(id), now)
    const { next } = afterDeadlineClosed(db, before.client_id, { actor, now, closed: { id, on: doneOn } })
    const said = logged ? 'It’s in the HMRC submissions log too.' : moved ? `It was made up to ${formatCivilDate(madeUpTo)}, so the next review period starts the day after.` : null
    return { deadline: toRow(deadlineDbRow(db, id)!, actor, today), note: [said, next].filter(Boolean).join(' ') || null }
  })()
}

export function markNotNeeded(db: Db, actor: Actor, req: MarkNotNeededInput | undefined, now: Date): DeadlineChangeResult {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The deadline')
  const reason = requiredText(body.reason, 'reason', 'Why it isn’t needed', { max: LIMITS.reason })
  return db.transaction((): DeadlineChangeResult => {
    const before = deadlineFor(db, actor, id)
    refuseUnlessOpen(before)
    const at = now.toISOString()
    db.prepare("UPDATE deadlines SET status = 'not_needed', historic = 0, not_needed_reason = ?, done_on = NULL, done_by = ?, done_at = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(
      reason,
      actor.id,
      at,
      at,
      actor.id,
      id
    )
    const after = deadlineDbRow(db, id)!
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.markNotNeeded',
        entity: 'deadline',
        entityId: id,
        clientId: before.client_id,
        summary: `Marked the ${what(before)} for ${before.client_name} not needed: ${reason}`,
        before: auditable(before),
        after: auditable(after)
      },
      now
    )
    completeSubject(db, deadlineSubjectKey(id), now)
    const today = todayInLondon(now)
    const { next } = afterDeadlineClosed(db, before.client_id, { actor, now, closed: { id, on: today } })
    return { deadline: toRow(deadlineDbRow(db, id)!, actor, today), note: next }
  })()
}

/** The rule of a row a person keeps outside the rules: the rules never insert beside, update or remove a row of origin `manual` (07 §36.6). */
const MANUAL_RULE = 'manual'

/** The basis of a row reopened when the rules no longer give its period (07 §36.4, DC-18). */
const reopenedBasis = (name: string): string => `Reopened by ${name}; the rules no longer give this period`

/**
 * Whether the rules give a stored deadline's key (kind, period end and
 * source) from the client's facts as they stand now: what their next run
 * matches an open generated row on, and takes it away when they don't.
 * Asked for that one day, as the rules place every kind by its period end.
 */
function rulesGiveKey(db: Db, r: DeadlineDbRow, now: Date): boolean {
  const row = clientFactsRow(db, r.client_id)
  if (!row) return false
  const facts = deadlineFacts(loadFacts(db, [row], now).get(r.client_id)!)
  const key = deadlineKey({ kind: r.kind, periodEnd: r.period_end, source: r.source })
  return deadlineOccurrences(facts, { from: r.period_end, to: r.period_end }).some((o) => deadlineKey(o) === key)
}

/**
 * Reopens a filed or not-needed deadline (Reopen, and Undo after a close).
 * The successor its close put on the list stays. A generated row whose key
 * the rules no longer give (its service went, its dates changed) would be
 * taken away again by their next run, so it reopens as origin `manual`,
 * rule `manual`, with the basis "Reopened by {name}; the rules no longer
 * give this period", and the rules leave it in place from then on (07
 * §36.4, DC-18). Imported and manual rows, which the rules never change,
 * and generated rows the rules still give reopen as they were.
 */
export function reopenDeadline(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): DeadlineChangeResult {
  const id = requiredId(record(req).id, 'id', 'The deadline')
  return db.transaction((): DeadlineChangeResult => {
    const before = deadlineFor(db, actor, id)
    if (before.status === 'open') throw conflict('This deadline is already open.')
    const at = now.toISOString()
    db.prepare("UPDATE deadlines SET status = 'open', done_on = NULL, reference = NULL, not_needed_reason = NULL, done_by = NULL, done_at = NULL, updated_at = ?, updated_by = ? WHERE id = ?").run(
      at,
      actor.id,
      id
    )
    // Asked once the row is open, as the rules' next run would see it (a filed confirmation statement is one of their facts).
    const offRules = before.origin === 'generated' && !rulesGiveKey(db, before, now)
    if (offRules) db.prepare("UPDATE deadlines SET origin = 'manual', rule = ?, basis = ? WHERE id = ?").run(MANUAL_RULE, reopenedBasis(actor.name), id)
    const notes: string[] = offRules ? ['The rules no longer give this period, so it stays on the list as a deadline kept by hand; they won’t take it off again.'] : []
    if (before.submission_id !== null) {
      db.prepare('UPDATE hmrc_submission_log SET deadline_id = NULL, updated_at = ?, updated_by = ? WHERE id = ?').run(at, actor.id, before.submission_id)
      recordChange(
        db,
        actor,
        {
          action: 'hmrc.unlink',
          entity: 'hmrc_submission',
          entityId: before.submission_id,
          clientId: before.client_id,
          summary: `The HMRC submission no longer files the ${what(before)}: the deadline was reopened`,
          before: { deadline_id: id },
          after: { deadline_id: null }
        },
        now
      )
      notes.push('The HMRC submission logged with it stays in the HMRC log; a partner can delete it there if it was a mistake.')
    }
    const after = deadlineDbRow(db, id)!
    const kept = (r: DeadlineDbRow): Record<string, unknown> => ({ ...auditable(r), ...(offRules ? { origin: r.origin, rule: r.rule, basis: r.basis } : {}) })
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.reopen',
        entity: 'deadline',
        entityId: id,
        clientId: before.client_id,
        summary: `Reopened the ${what(before)} for ${before.client_name}${offRules ? ' as a deadline kept by hand: the rules no longer give this period' : ''}`,
        before: kept(before),
        after: kept(after)
      },
      now
    )
    return { deadline: toRow(after, actor, todayInLondon(now)), note: notes.join(' ') || null }
  })()
}

/**
 * Treats an open deadline as live work, or as history (07 §6, managers and
 * partners). Clearing the flag puts the row on the worklist and in every
 * open list and count at once (overdue if it is); setting it takes the row
 * off them and onto the client file's Historic periods card. Only an open
 * row can change: a filed or not-needed one has a known outcome.
 */
export function setHistoric(db: Db, actor: Actor, req: { id: number; historic: boolean } | undefined, now: Date): DeadlineRow {
  requireRole(actor, 'manager', 'treat a deadline as live work or as history')
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The deadline')
  const historic = optionalBoolean(body.historic, 'historic', 'Whether it is history')
  if (historic === null) throw invalid('Say whether to treat the deadline as history or as live work.', 'historic')
  return db.transaction((): DeadlineRow => {
    const before = deadlineFor(db, actor, id)
    refuseUnlessOpen(before)
    const today = todayInLondon(now)
    if ((before.historic === 1) === historic) return toRow(before, actor, today)
    const at = now.toISOString()
    db.prepare("UPDATE deadlines SET historic = ?, updated_at = ?, updated_by = ? WHERE id = ? AND status = 'open'").run(historic ? 1 : 0, at, actor.id, id)
    const after = deadlineDbRow(db, id)!
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.setHistoric',
        entity: 'deadline',
        entityId: id,
        clientId: before.client_id,
        summary: historic
          ? `Treated the ${what(before)} for ${before.client_name} as history: it is off the worklist`
          : `Treated the ${what(before)} for ${before.client_name} as live work: it is back on the worklist`,
        before: { historic: before.historic === 1 },
        after: { historic: after.historic === 1 }
      },
      now
    )
    return toRow(after, actor, today)
  })()
}

/** Gives open deadlines to someone (managers and partners). A member of staff only gets deadlines on clients they look after. */
export function assignDeadlines(db: Db, actor: Actor, req: AssignDeadlinesInput | undefined, now: Date): { changed: number } {
  requireRole(actor, 'manager', 'give deadlines to someone')
  const body = record(req)
  if (!Array.isArray(body.ids) || body.ids.length === 0) throw invalid('Choose the deadlines first.', 'ids')
  if (body.ids.length > 5000) throw invalid('Choose at most 5,000 deadlines at a time.', 'ids')
  const ids = [...new Set(body.ids.map((v) => requiredId(v, 'ids', 'The deadline')))]
  const userId = body.userId === null || body.userId === undefined ? null : requiredId(body.userId, 'userId', 'The person')
  const to = userId === null ? null : (db.prepare('SELECT id, name, role, active, password_hash FROM users WHERE id = ?').get(userId) as { id: number; name: string; role: string; active: number; password_hash: string | null } | undefined)
  if (userId !== null && (!to || !to.active)) throw invalid('That person can’t be given deadlines: their access is off, or they have left.', 'userId')
  return db.transaction(() => {
    let changed = 0
    for (const id of ids) {
      const before = deadlineFor(db, actor, id)
      if (before.status !== 'open') throw conflict(`The ${what(before)} for ${before.client_name} is no longer open, so nothing was changed.`)
      if (before.assignee_id === userId) continue
      if (to && to.role === 'staff' && before.client_assigned_to !== to.id) {
        throw invalid(`${to.name} doesn’t look after ${before.client_name}, so they couldn’t see this deadline. Give them the client first, or choose someone else.`, 'userId')
      }
      const at = now.toISOString()
      db.prepare('UPDATE deadlines SET assignee_id = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(userId, at, actor.id, id)
      recordChange(
        db,
        actor,
        {
          action: 'deadlines.assign',
          entity: 'deadline',
          entityId: id,
          clientId: before.client_id,
          summary: to ? `Gave the ${what(before)} for ${before.client_name} to ${to.name}` : `Left the ${what(before)} for ${before.client_name} with nobody`,
          before: { assignee_id: before.assignee_id, assignee_name: before.assignee_name },
          after: { assignee_id: userId, assignee_name: to?.name ?? null }
        },
        now
      )
      changed += 1
    }
    return { changed }
  })()
}
