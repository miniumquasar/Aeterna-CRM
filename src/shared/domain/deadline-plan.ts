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
 *
 * The decisions (moved here from applyFacts, P7.22; a touched row retired,
 * not deleted, and period rows moved in place, P7.23; the year in progress,
 * P7.28):
 *   - a client the practice no longer acts for: nothing changes;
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
 *   - straight after a person or HMRC closed a row (`closed`, the chain's
 *     latest closed row), its successor under (c) is added however long ago
 *     it was due, live, and if it is stored as history it is put back on the
 *     worklist ('reinstate');
 *   - filed and not-needed rows (other than retired ones brought back),
 *     imported and manual rows are never changed, but for a historic
 *     successor put back on the worklist.
 */
import type { DeadlineStatus } from '../contracts/compliance'
import { isNoLongerClient, type ClientStanding } from './client-status'
import { addDays, addMonths, addYears, compareDates, daysBetween, formatCivilDate, type CivilDate } from './dates'
import { DEADLINE_KIND_INFO, deadlineOccurrences, deadlinePeriod, doneWord, type DeadlineFacts, type DeadlineKind, type DeadlineOccurrence } from './deadlines'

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

/** Why a deadline was added, as the client's audit entry names it: (a) due within the year, (b) its period has started, (c) the next after the latest closed one. */
export type DeadlineInsertReason = 'due_within_year' | 'period_started' | 'next_after_closed'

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
  /** Kept as history: open with no known outcome, hidden from the open lists (0503_deadline_historic). Left out, a live row. */
  historic?: boolean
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
  /** A historic open row, the successor of the row just closed: no longer historic, so it is back on the worklist. */
  | { action: 'reinstate'; id: number }
  /** A deadline added, and the rule it was added under. */
  | ({ action: 'insert'; reason: DeadlineInsertReason } & NewDeadline)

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
function additions(input: DeadlinePlanInput, occurrences: readonly DeadlineOccurrence[], closing: ReadonlySet<number>): Additions {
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
    if (WITHIN_YEAR_ONLY.has(o.kind)) return null
    if (recent && compareDates(o.opensOn, today) <= 0) return 'period_started'
    if (successor && (recent || afterClose)) return 'next_after_closed'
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

/** 'filed on 31 Oct 2026', 'paid on 1 Jan 2027', 'marked not needed on 3 Nov 2026': how the row just closed was closed. */
const closedWords = (row: StoredDeadline, on: CivilDate): string => `${row.status === 'filed' ? doneWord(row.kind) : 'marked not needed'} on ${formatCivilDate(on)}`

/** The plan that brings one client's stored deadlines in line with its facts (see the top of this file). */
export function planDeadlineChanges(input: DeadlinePlanInput): DeadlinePlan {
  const steps: DeadlineStep[] = []
  const counts: DeadlinePlanCounts = { added: 0, revived: 0, reinstated: 0, removed: 0, retired: 0, updated: 0, moved: 0, reversioned: 0, closedByRegister: 0 }
  if (isNoLongerClient(input.client)) return { steps, counts, audit: null }
  const { today, stored } = input

  const openGenerated = stored.filter((s) => s.origin === 'generated' && s.status === 'open')
  const retired = stored.filter(isRetired)
  const justClosed = input.closed ? stored.find((s) => s.id === input.closed!.id && isClosed(s)) : undefined
  let from = addYears(today, -RANGE_LOOKBACK_YEARS)
  let to = addMonths(today, RANGE_AHEAD_MONTHS)
  for (const s of [...openGenerated, ...retired]) {
    if (compareDates(s.periodEnd, from) < 0) from = s.periodEnd
    if (compareDates(s.periodEnd, to) > 0) to = s.periodEnd
  }
  if (justClosed && compareDates(justClosed.periodEnd, from) < 0) from = justClosed.periodEnd
  const occurrences = deadlineOccurrences(input.facts, { from, to })
  const byKey = new Map<string, DeadlineOccurrence>(occurrences.map((o) => [deadlineKey(o), o]))
  const storedKeys = new Set(stored.map(deadlineKey))

  // What the rules would add, then which of the open rows they no longer give move onto it.
  const closing = new Set([...openGenerated, ...retired].filter((s) => byKey.get(deadlineKey(s))?.doneOn).map((s) => s.id))
  const { reasons, reinstate } = additions(input, occurrences, closing)
  const toAdd = occurrences.filter((o) => !storedKeys.has(deadlineKey(o)) && reasons.has(deadlineKey(o)))
  const gone = openGenerated.filter((s) => !byKey.has(deadlineKey(s)))
  const moves = matchMoves(gone, toAdd)
  const movedTo = new Map<number, DeadlineOccurrence>([...moves].map(([i, o]) => [gone[i].id, o]))
  const movedOnto = new Set([...moves.values()].map(deadlineKey))

  const added: DeadlinePlanAudit['added'] = []
  const removed: string[] = []
  const changed: DeadlinePlanAudit['changed'] = []
  const moved: NonNullable<DeadlinePlanAudit['moved']> = []
  const retiredNow: string[] = []
  const revived: string[] = []
  const reinstated: string[] = []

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

  for (const s of reinstate) {
    steps.push({ action: 'reinstate', id: s.id })
    reinstated.push(describe(s))
    counts.added += 1
    counts.reinstated += 1
  }

  for (const o of toAdd) {
    if (movedOnto.has(deadlineKey(o))) continue
    const reason = reasons.get(deadlineKey(o))!
    steps.push({
      action: 'insert',
      reason,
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
    added.push({ deadline: describe(o), reason })
    counts.added += 1
  }

  if (!(counts.added || counts.removed || counts.updated || counts.closedByRegister)) return { steps, counts, audit: null }
  const newlyAdded = counts.added - counts.revived - counts.reinstated
  const summary = [
    newlyAdded ? `added ${newlyAdded}` : null,
    counts.revived ? `brought back ${counts.revived} that apply again` : null,
    counts.reinstated && justClosed ? `brought ${counts.reinstated} back to the worklist: the previous period was ${closedWords(justClosed, input.closed!.on)}` : null,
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
      ...(revived.length ? { revived } : {}),
      ...(reinstated.length ? { reinstated } : {})
    }
  }
}
