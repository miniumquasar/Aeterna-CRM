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
 * The decisions (moved here from applyFacts unchanged, P7.22):
 *   - a client the practice no longer acts for: nothing changes;
 *   - the rules are asked for every period ending from two years ago (or
 *     the oldest open generated row's period end, if that is earlier) to a
 *     year ahead, so an open row is never removed only because time passed;
 *   - each open generated row, matched to the rules on its key (kind,
 *     period end and source): removed when the rules no longer give it;
 *     updated when its due date, basis, rule, period start or tax year
 *     changed; closed as filed when a register shows it done;
 *   - each deadline the rules give on a key nothing is stored on, in any
 *     origin or status, is added when it is due from 31 days ago to a year
 *     ahead, as filed when a register shows it done;
 *   - filed, not-needed, imported and manual rows are never changed.
 */
import type { DeadlineStatus } from '../contracts/compliance'
import { isNoLongerClient, type ClientStanding } from './client-status'
import { addDays, addYears, compareDates, formatCivilDate, type CivilDate } from './dates'
import { DEADLINE_KIND_INFO, deadlineOccurrences, deadlinePeriod, type DeadlineFacts, type DeadlineKind, type DeadlineOccurrence } from './deadlines'

/** New deadlines are added when due from this many days ago… */
export const CREATE_LOOKBACK_DAYS = 31
/** …to this many days ahead. */
export const CREATE_HORIZON_DAYS = 365
/** The rules are asked for periods ending from this many years ago, or from the oldest open generated row's period end if that is earlier. */
const RANGE_LOOKBACK_YEARS = 2

/** The note on a deadline a register shows as done. */
export const REGISTER_DONE_NOTE = 'Recorded on the workplace pension register.'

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
}

export interface DeadlinePlanInput {
  /** Whether the practice still acts for the client, and who looks after it (a new deadline's assignee). */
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

/** One change to the stored deadlines. Steps run in the order given. */
export type DeadlineStep =
  /** An open generated row the rules no longer give: deleted, and its notifications marked done. */
  | { action: 'remove'; id: number }
  /** An open generated row whose due date or basis changed: these five values are written. */
  | { action: 'update'; id: number; dueDate: CivilDate; basis: string; rule: string; periodStart: CivilDate | null; taxYear: string | null }
  /** An open generated row a register shows as done: filed on that date, with the note unless it has one, and its notifications marked done. */
  | { action: 'close'; id: number; doneOn: CivilDate; note: string }
  | ({ action: 'insert' } & NewDeadline)

export interface DeadlinePlanCounts {
  added: number
  removed: number
  updated: number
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
}

export interface DeadlinePlan {
  steps: DeadlineStep[]
  counts: DeadlinePlanCounts
  /** The audit entry's content; null when nothing changes, and then nothing is written. */
  audit: DeadlinePlanAudit | null
}

/** The key a stored row and a rule's deadline are matched on. */
export const deadlineKey = (d: { kind: string; periodEnd: CivilDate; source: string }): string => `${d.kind}|${d.periodEnd}|${d.source}`

/** 'VAT return · Period ending 30 Sep 2026 · due 7 Nov 2026', for the audit log. */
const describe = (d: { kind: DeadlineKind; periodEnd: CivilDate; periodStart?: CivilDate | null; taxYear?: string | null; dueDate: CivilDate }): string =>
  `${DEADLINE_KIND_INFO[d.kind].label} · ${deadlinePeriod(d)} · due ${formatCivilDate(d.dueDate)}`

/** The plan that brings one client's stored deadlines in line with its facts (see the top of this file). */
export function planDeadlineChanges(input: DeadlinePlanInput): DeadlinePlan {
  const steps: DeadlineStep[] = []
  const counts: DeadlinePlanCounts = { added: 0, removed: 0, updated: 0, closedByRegister: 0 }
  if (isNoLongerClient(input.client)) return { steps, counts, audit: null }
  const { today, stored } = input

  const openGenerated = stored.filter((s) => s.origin === 'generated' && s.status === 'open')
  let from = addYears(today, -RANGE_LOOKBACK_YEARS)
  for (const s of openGenerated) if (compareDates(s.periodEnd, from) < 0) from = s.periodEnd
  const occurrences = deadlineOccurrences(input.facts, { from, to: addDays(today, CREATE_HORIZON_DAYS) })
  const byKey = new Map<string, DeadlineOccurrence>(occurrences.map((o) => [deadlineKey(o), o]))
  const storedKeys = new Set(stored.map(deadlineKey))

  const added: string[] = []
  const removed: string[] = []
  const changed: DeadlinePlanAudit['changed'] = []

  for (const s of openGenerated) {
    const o = byKey.get(deadlineKey(s))
    if (!o) {
      steps.push({ action: 'remove', id: s.id })
      removed.push(describe(s))
      counts.removed += 1
      continue
    }
    const periodStart = o.periodStart ?? null
    const taxYear = o.taxYear ?? null
    if (o.dueDate !== s.dueDate || o.basis !== s.basis || o.rule !== s.rule || periodStart !== s.periodStart || taxYear !== s.taxYear) {
      steps.push({ action: 'update', id: s.id, dueDate: o.dueDate, basis: o.basis, rule: o.rule, periodStart, taxYear })
      changed.push({ deadline: describe(o), before: { due_date: s.dueDate, basis: s.basis }, after: { due_date: o.dueDate, basis: o.basis } })
      counts.updated += 1
    }
    if (o.doneOn) {
      steps.push({ action: 'close', id: s.id, doneOn: o.doneOn, note: REGISTER_DONE_NOTE })
      counts.closedByRegister += 1
    }
  }

  const earliest = addDays(today, -CREATE_LOOKBACK_DAYS)
  const latest = addDays(today, CREATE_HORIZON_DAYS)
  for (const o of occurrences) {
    if (storedKeys.has(deadlineKey(o))) continue
    if (compareDates(o.dueDate, earliest) < 0 || compareDates(o.dueDate, latest) > 0) continue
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
    counts.added ? `added ${counts.added}` : null,
    counts.removed ? `removed ${counts.removed} that no longer applied` : null,
    counts.updated ? `moved ${counts.updated}` : null,
    counts.closedByRegister ? `closed ${counts.closedByRegister} the pension register shows as done` : null
  ]
    .filter(Boolean)
    .join(', ')
  return { steps, counts, audit: { summary, added, removed, changed } }
}
