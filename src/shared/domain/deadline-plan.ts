/**
 * Planning a client's deadline changes: from what its facts give and what is
 * stored, the steps that bring the stored deadlines in line, with the counts
 * and the audit entry they make. Pure, so the same facts and rows always give
 * the same plan. The main process's applyFacts
 * (src/main/records/compliance/deadlines.ts) is the one writer of generated
 * deadlines and only executes the plan this returns. Owned by the compliance
 * domain.
 *
 *   planDeadlineChanges({ client, facts, stored, today })   the steps, in the order they run
 *
 * The decisions (moved here from applyFacts, P7.22; a touched row retired,
 * not deleted, and period rows moved in place, P7.23):
 *   - a client the practice no longer acts for: nothing changes;
 *   - the rules are asked for every period ending from two years ago (or
 *     the oldest open or retired generated row's period end, if that is
 *     earlier) to a year ahead, so an open row is never removed only
 *     because time passed;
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
 *     origin or status, and that no row moved onto, is added when it is due
 *     from 31 days ago to a year ahead, as filed when a register shows it
 *     done;
 *   - filed and not-needed rows (other than retired ones brought back),
 *     imported and manual rows are never changed.
 */
import type { DeadlineStatus } from '../contracts/compliance'
import { isNoLongerClient, type ClientStanding } from './client-status'
import { addDays, addYears, compareDates, daysBetween, formatCivilDate, type CivilDate } from './dates'
import { DEADLINE_KIND_INFO, deadlineOccurrences, deadlinePeriod, type DeadlineFacts, type DeadlineKind, type DeadlineOccurrence } from './deadlines'

/** New deadlines are added when due from this many days ago… */
export const CREATE_LOOKBACK_DAYS = 31
/** …to this many days ahead. */
export const CREATE_HORIZON_DAYS = 365
/** The rules are asked for periods ending from this many years ago, or from the oldest open or retired generated row's period end if that is earlier. */
const RANGE_LOOKBACK_YEARS = 2

/** The note on a deadline a register shows as done. */
export const REGISTER_DONE_NOTE = 'Recorded on the workplace pension register.'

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
}

export interface DeadlinePlanInput {
  /** Whether the practice still acts for the client, and who looks after it (a new deadline's assignee; a row given to anyone else was given away by hand). */
  client: ClientStanding & { assignedTo: number | null }
  facts: DeadlineFacts
  /** Every deadline stored for the client, in any origin or status, in the order they were read. */
  stored: readonly StoredDeadline[]
  today: CivilDate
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
  | ({ action: 'insert' } & NewDeadline)

export interface DeadlinePlanCounts {
  /** Deadlines put on the open list: added, or brought back. */
  added: number
  /** Of those added, retired rows brought back. */
  revived: number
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
  added: string[]
  removed: string[]
  changed: Array<{ deadline: string; before: AuditedDue; after: AuditedDue }>
  /** Rows moved onto a new period; left out when there are none. */
  moved?: Array<{ deadline: string; before: AuditedDue & { period_end: CivilDate }; after: AuditedDue & { period_end: CivilDate } }>
  /** Rows kept as not needed; left out when there are none. */
  retired?: string[]
  /** Retired rows brought back; left out when there are none. */
  revived?: string[]
}

export interface DeadlinePlan {
  steps: DeadlineStep[]
  counts: DeadlinePlanCounts
  /** The audit entry's content; null when nothing changes but rules' versions, and then nothing is written for the client. */
  audit: DeadlinePlanAudit | null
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

/** The plan that brings one client's stored deadlines in line with its facts (see the top of this file). */
export function planDeadlineChanges(input: DeadlinePlanInput): DeadlinePlan {
  const steps: DeadlineStep[] = []
  const counts: DeadlinePlanCounts = { added: 0, revived: 0, removed: 0, retired: 0, updated: 0, moved: 0, reversioned: 0, closedByRegister: 0 }
  if (isNoLongerClient(input.client)) return { steps, counts, audit: null }
  const { today, stored } = input

  const openGenerated = stored.filter((s) => s.origin === 'generated' && s.status === 'open')
  const retired = stored.filter(isRetired)
  let from = addYears(today, -RANGE_LOOKBACK_YEARS)
  for (const s of [...openGenerated, ...retired]) if (compareDates(s.periodEnd, from) < 0) from = s.periodEnd
  const occurrences = deadlineOccurrences(input.facts, { from, to: addDays(today, CREATE_HORIZON_DAYS) })
  const byKey = new Map<string, DeadlineOccurrence>(occurrences.map((o) => [deadlineKey(o), o]))
  const storedKeys = new Set(stored.map(deadlineKey))

  // What the rules would add, then which of the open rows they no longer give move onto it.
  const earliest = addDays(today, -CREATE_LOOKBACK_DAYS)
  const latest = addDays(today, CREATE_HORIZON_DAYS)
  const toAdd = occurrences.filter((o) => !storedKeys.has(deadlineKey(o)) && compareDates(o.dueDate, earliest) >= 0 && compareDates(o.dueDate, latest) <= 0)
  const gone = openGenerated.filter((s) => !byKey.has(deadlineKey(s)))
  const moves = matchMoves(gone, toAdd)
  const movedTo = new Map<number, DeadlineOccurrence>([...moves].map(([i, o]) => [gone[i].id, o]))
  const movedOnto = new Set([...moves.values()].map(deadlineKey))

  const added: string[] = []
  const removed: string[] = []
  const changed: DeadlinePlanAudit['changed'] = []
  const moved: NonNullable<DeadlinePlanAudit['moved']> = []
  const retiredNow: string[] = []
  const revived: string[] = []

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
    const v = ruleValues(o)
    const sameButRule = o.dueDate === s.dueDate && o.basis === s.basis && v.periodStart === s.periodStart && v.taxYear === s.taxYear
    if (!sameButRule || o.rule !== s.rule) {
      steps.push({ action: 'update', id: s.id, ...v })
      if (sameButRule) counts.reversioned += 1
      else {
        changed.push({ deadline: describe(o), before: { due_date: s.dueDate, basis: s.basis }, after: { due_date: o.dueDate, basis: o.basis } })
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

  for (const o of toAdd) {
    if (movedOnto.has(deadlineKey(o))) continue
    steps.push({
      action: 'insert',
      kind: o.kind,
      periodEnd: o.periodEnd,
      periodStart: o.periodStart ?? null,
      taxYear: o.taxYear ?? null,
      source: o.source,
      dueDate: o.dueDate,
      basis: o.basis,
      rule: o.rule,
      status: o.doneOn ? 'filed' : 'open',
      assigneeId: input.client.assignedTo,
      doneOn: o.doneOn ?? null,
      note: o.doneOn ? REGISTER_DONE_NOTE : null
    })
    added.push(describe(o))
    counts.added += 1
  }

  if (!(counts.added || counts.removed || counts.updated || counts.closedByRegister)) return { steps, counts, audit: null }
  const summary = [
    counts.added - counts.revived ? `added ${counts.added - counts.revived}` : null,
    counts.revived ? `brought back ${counts.revived} that apply again` : null,
    counts.removed - counts.retired ? `removed ${counts.removed - counts.retired} that no longer applied` : null,
    counts.retired ? `kept ${counts.retired} that no longer applied as not needed` : null,
    counts.updated ? `moved ${counts.updated}` : null,
    counts.closedByRegister ? `closed ${counts.closedByRegister} the pension register shows as done` : null
  ]
    .filter(Boolean)
    .join(', ')
  return {
    steps,
    counts,
    audit: {
      summary,
      added,
      removed,
      changed,
      ...(moved.length ? { moved } : {}),
      ...(retiredNow.length ? { retired: retiredNow } : {}),
      ...(revived.length ? { revived } : {})
    }
  }
}
