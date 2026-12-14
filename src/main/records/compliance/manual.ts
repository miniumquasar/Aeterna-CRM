/**
 * Deadlines added or changed by hand (07 §36.6; OD-46 part 4; who may, OD-53
 * and §30.7). Owned by the compliance domain. Every write is client-scoped,
 * runs in one transaction and is audited with the values before and after.
 *
 *   add          kind, title (required for *other*, at most 120
 *                characters), period end or tax year, period start, due
 *                date, why and assignee. Anyone who may work on the client
 *                may add; choosing someone other than the client's person
 *                needs a manager. The exact key (kind, period end, source)
 *                already stored in any status is refused; a near duplicate
 *                (same kind, period end within 10 days: nearDuplicate())
 *                needs `confirmNearDuplicate`. The due date is at most five
 *                years ahead; a past one is allowed, and the result says it
 *                is overdue. When the rules give the exact key, the row is
 *                theirs: with their due date it is stored as origin
 *                `generated` with their basis and rule; with another date it
 *                is an override, a manager's with a reason; anyone else is
 *                refused. Otherwise it is origin `manual`, rule `manual`,
 *                basis "Added by {name} on {date}: {why}"; an *other* row
 *                gets source `manual:{n}`.
 *   edit         a manual row: title, due date, period (only onto a free
 *                key) and why. An open generated or imported row: only the
 *                due date, by a manager, with a reason. It becomes an
 *                override: origin `manual`, rule
 *                `manual:override:{origin}:{old rule}`, its basis states the
 *                date worked out before, and its id, assignee, note, task
 *                link and notices stay. The rules never touch a manual row
 *                (deadline-plan.ts), so the date holds through every check.
 *   revert       "Undo the override" (managers): a generated override goes
 *                back to origin `generated` with the rules' date, basis and
 *                rule when they still give its key (otherwise refused); an
 *                imported one to origin `imported`, rule `workbook`, with
 *                the date and basis the audit kept from before the override.
 *   remove       only an open manual row with rule `manual` and no HMRC
 *                submission, by the person who added it or a manager.
 *
 * The channels that call these are declared by P7.35; the inputs are typed
 * here until then.
 */
import type { DeadlineChangeResult, DeadlineStatus } from '@shared/contracts/compliance'
import { addYears, compareDates, daysBetween, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { OVERRIDE_RULE_PREFIX, deadlineKey } from '@shared/domain/deadline-plan'
import {
  DEADLINE_KINDS,
  DEADLINE_KIND_INFO,
  deadlineOccurrences,
  deadlinePeriod,
  doneWord,
  DUE_DATE_WHY_MISSING,
  nearDuplicate,
  taxYearEnd,
  taxYearOf,
  type DeadlineKind,
  type DeadlineOccurrence
} from '@shared/domain/deadlines'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { completeSubject } from '../../access/notify'
import { assertClientAccess, requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { DeadlinesRow } from '../../db/schema.generated'
import { conflict, forbidden, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalBoolean, optionalDate, optionalText, record, requiredDate, requiredId, requiredText } from '../../ipc/input'
import { deadlineSubjectKey, getDeadline } from './deadlines'
import { clientFactsRow, deadlineFacts, loadFacts } from './facts'

export const MANUAL_LIMITS = { title: 120, why: 500 } as const

/** A due date added or changed by hand is at most this many years ahead. */
export const MAX_YEARS_AHEAD = 5

/** The rule of a row added by hand. */
export const MANUAL_RULE = 'manual'

/** The rule of an override starts with this, then `{origin}:{old rule}`; the planner reads it too, for its notes on manual rows. */
export { OVERRIDE_RULE_PREFIX }

/** The source of an *other* row added by hand: `manual:{n}`. */
const OTHER_SOURCE_PREFIX = 'manual:'

/** The kinds whose period is a tax year (its end, 5 April, is the period end). */
const TAX_YEAR_KINDS: ReadonlySet<DeadlineKind> = new Set<DeadlineKind>(['self_assessment', 'partnership_return', 'trust_return', 'payroll_year_end', 'p11d'])

export interface AddDeadlineInput {
  clientId: number
  kind: DeadlineKind
  /** Required for *other*: what it is. */
  title?: string | null
  /** The period end, or the tax year for a kind that has one. */
  periodEnd?: CivilDate | null
  taxYear?: string | null
  periodStart?: CivilDate | null
  dueDate: CivilDate
  /** Why it is added (or, for an override, why its date differs). */
  why?: string | null
  /** Left out: the client's person. */
  assigneeId?: number | null
  /** Add it although another of its kind ends within 10 days. */
  confirmNearDuplicate?: boolean
}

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

type Origin = 'generated' | 'manual' | 'imported'

type Row = Omit<DeadlinesRow, 'kind' | 'origin' | 'status'> & {
  kind: DeadlineKind
  origin: Origin
  status: DeadlineStatus
  client_name: string
  client_assigned_to: number | null
  submission_id: number | null
}

function rowOf(db: Db, id: number): Row | null {
  return (
    (db
      .prepare(
        `SELECT d.*, c.name AS client_name, c.assigned_to AS client_assigned_to, s.id AS submission_id
         FROM deadlines d JOIN clients c ON c.id = d.client_id LEFT JOIN hmrc_submission_log s ON s.deadline_id = d.id
         WHERE d.id = ?`
      )
      .get(id) as Row | undefined) ?? null
  )
}

function rowFor(db: Db, actor: Actor, id: number): Row {
  const row = rowOf(db, id)
  if (!row) throw notFound('That deadline is no longer on file: the client’s details may have changed. Refresh the list.')
  assertClientAccess(db, actor, row.client_id)
  return row
}

/** What the audit keeps of a deadline added or changed by hand. */
function audited(r: Row): Record<string, unknown> {
  return {
    kind: r.kind,
    period_end: r.period_end,
    period_start: r.period_start,
    tax_year: r.tax_year,
    source: r.source,
    title: r.title,
    due_date: r.due_date,
    basis: r.basis,
    rule: r.rule,
    origin: r.origin,
    status: r.status,
    assignee_id: r.assignee_id,
    note: r.note
  }
}

const lowerFirst = (text: string): string => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text)

const periodWords = (r: { kind: DeadlineKind; periodEnd: CivilDate; periodStart: CivilDate | null; taxYear: string | null; title: string | null }): string => lowerFirst(deadlinePeriod(r))

/** 'VAT return for period ending 30 Sep 2026', for sentences. */
const what = (r: { kind: DeadlineKind; periodEnd: CivilDate; periodStart: CivilDate | null; taxYear: string | null; title: string | null }): string =>
  r.kind === 'other' && r.title ? r.title : `${DEADLINE_KIND_INFO[r.kind].label} for ${periodWords(r)}`

const parts = (r: Row): { kind: DeadlineKind; periodEnd: CivilDate; periodStart: CivilDate | null; taxYear: string | null; title: string | null } => ({
  kind: r.kind,
  periodEnd: r.period_end,
  periodStart: r.period_start,
  taxYear: r.tax_year,
  title: r.title
})

const statusWord = (kind: DeadlineKind, status: DeadlineStatus): string => (status === 'open' ? 'open' : status === 'filed' ? doneWord(kind) : 'not needed')

/** The occurrence the rules give on this exact key from the client's facts as they stand, or null. */
function ruleOccurrence(db: Db, clientId: number, key: { kind: DeadlineKind; periodEnd: CivilDate; source: string }, now: Date): DeadlineOccurrence | null {
  const row = clientFactsRow(db, clientId)
  if (!row) return null
  const facts = deadlineFacts(loadFacts(db, [row], now).get(clientId)!)
  const wanted = deadlineKey(key)
  return deadlineOccurrences(facts, { from: key.periodEnd, to: key.periodEnd }).find((o) => deadlineKey(o) === wanted) ?? null
}

/** Refuses a key another deadline of the client's already has, in any status. */
function refuseUsedKey(db: Db, clientId: number, key: { kind: DeadlineKind; periodEnd: CivilDate; source: string }, exceptId: number | null, field: string): void {
  const used = db
    .prepare('SELECT status, period_start, tax_year, title FROM deadlines WHERE client_id = ? AND kind = ? AND period_end = ? AND source = ? AND id IS NOT ?')
    .get(clientId, key.kind, key.periodEnd, key.source, exceptId) as { status: DeadlineStatus; period_start: string | null; tax_year: string | null; title: string | null } | undefined
  if (!used) return
  const period = periodWords({ kind: key.kind, periodEnd: key.periodEnd, periodStart: used.period_start, taxYear: used.tax_year, title: used.title })
  throw conflict(`There is already a ${DEADLINE_KIND_INFO[key.kind].label} for ${period} (${statusWord(key.kind, used.status)}). Open it instead.`, field)
}

/** A due date at most five years ahead; a past one is allowed, with the sentence that says so. */
function checkDueDate(dueDate: CivilDate, today: CivilDate): string | null {
  if (compareDates(dueDate, addYears(today, MAX_YEARS_AHEAD)) > 0) throw invalid(`The due date can be at most ${MAX_YEARS_AHEAD} years ahead.`, 'dueDate')
  const days = daysBetween(dueDate, today)
  return days > 0 ? `It was due on ${formatCivilDate(dueDate)}, so it is already overdue.` : null
}

/** The period of a deadline added or changed by hand: its end (from the tax year for a kind that has one), start and tax year. */
function periodOf(kind: DeadlineKind, body: Record<string, unknown>, fallbackEnd: CivilDate | null): { periodEnd: CivilDate; periodStart: CivilDate | null; taxYear: string | null } {
  const taxYearText = optionalText(body.taxYear, 'taxYear', 'The tax year', { max: 7 })
  let periodEnd = optionalDate(body.periodEnd, 'periodEnd', 'The period end')
  let taxYear: string | null = null
  if (taxYearText !== null) {
    if (!TAX_YEAR_KINDS.has(kind)) throw invalid(`${DEADLINE_KIND_INFO[kind].label} has no tax year: give its period end instead.`, 'taxYear')
    const end = taxYearEnd(taxYearText)
    if (!end) throw invalid('Enter the tax year as, for example, 2025-26.', 'taxYear')
    if (periodEnd !== null && periodEnd !== end) throw invalid(`The tax year ${taxYearText} ends on ${formatCivilDate(end)}, not ${formatCivilDate(periodEnd)}.`, 'periodEnd')
    periodEnd = end
    taxYear = taxYearText
  } else if (periodEnd !== null && TAX_YEAR_KINDS.has(kind) && taxYearEnd(taxYearOf(periodEnd)) === periodEnd) {
    taxYear = taxYearOf(periodEnd)
  }
  periodEnd ??= fallbackEnd
  if (periodEnd === null) throw invalid(TAX_YEAR_KINDS.has(kind) ? 'Enter the tax year or the period end.' : 'Enter the period end.', 'periodEnd')
  const periodStart = optionalDate(body.periodStart, 'periodStart', 'The period start')
  if (periodStart !== null && compareDates(periodStart, periodEnd) > 0) throw invalid('The period can’t start after it ends.', 'periodStart')
  return { periodEnd, periodStart, taxYear }
}

/** The basis of an override: who changed the date, why, and the date worked out before. */
const overrideBasis = (name: string, today: CivilDate, why: string, workedOut: CivilDate, from: 'rules' | 'workbook'): string =>
  `Due date changed by ${name} on ${formatCivilDate(today)}: ${why}. The ${from === 'rules' ? 'rules give' : 'workbook gave'} ${formatCivilDate(workedOut)}.`

const isOverride = (r: Pick<Row, 'origin' | 'rule'>): boolean => r.origin === 'manual' && r.rule.startsWith(OVERRIDE_RULE_PREFIX)

/** The origin and rule an override was made from: `manual:override:{origin}:{old rule}`. */
function overrideOf(rule: string): { origin: 'generated' | 'imported'; rule: string } | null {
  const m = /^manual:override:(generated|imported):(.*)$/.exec(rule)
  return m ? { origin: m[1] as 'generated' | 'imported', rule: m[2] } : null
}

function refuseUnlessOpen(r: Row, doing: string): void {
  if (r.status !== 'open') throw conflict(`This deadline is marked ${statusWord(r.kind, r.status)}. Reopen it first to ${doing}.`)
}

function insert(
  db: Db,
  actor: Actor,
  v: {
    clientId: number
    kind: DeadlineKind
    periodEnd: CivilDate
    periodStart: CivilDate | null
    taxYear: string | null
    source: string
    title: string | null
    dueDate: CivilDate
    basis: string
    rule: string
    origin: Origin
    assigneeId: number | null
  },
  now: Date
): number {
  const at = now.toISOString()
  return Number(
    db
      .prepare(
        `INSERT INTO deadlines (client_id, kind, period_end, period_start, tax_year, source, title, due_date, basis, rule, origin, status, assignee_id,
           created_at, updated_at, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`
      )
      .run(v.clientId, v.kind, v.periodEnd, v.periodStart, v.taxYear, v.source, v.title, v.dueDate, v.basis, v.rule, v.origin, v.assigneeId, at, at, actor.id, actor.id).lastInsertRowid
  )
}

/** The person a new deadline goes to: the client's, or someone a manager chooses who could see it. */
function assigneeFor(db: Db, actor: Actor, body: Record<string, unknown>, client: { name: string; assigned_to: number | null }): number | null {
  if (body.assigneeId === undefined) return client.assigned_to
  const chosen = body.assigneeId === null ? null : requiredId(body.assigneeId, 'assigneeId', 'The person')
  if (chosen === client.assigned_to) return chosen
  if (!roleAtLeast(actor.role, 'manager')) throw forbidden('Only a manager or a partner can give a deadline to someone other than the client’s person.')
  if (chosen === null) return null
  const to = db.prepare('SELECT name, role, active FROM users WHERE id = ?').get(chosen) as { name: string; role: string; active: number } | undefined
  if (!to || !to.active) throw invalid('That person can’t be given deadlines: their access is off, or they have left.', 'assigneeId')
  if (to.role === 'staff' && client.assigned_to !== chosen) {
    throw invalid(`${to.name} doesn’t look after ${client.name}, so they couldn’t see this deadline. Give them the client first, or choose someone else.`, 'assigneeId')
  }
  return chosen
}

/** The next `manual:{n}` source for an *other* row added by hand. */
function nextOtherSource(db: Db, clientId: number): string {
  const rows = db.prepare("SELECT source FROM deadlines WHERE client_id = ? AND kind = 'other' AND source LIKE 'manual:%'").all(clientId) as Array<{ source: string }>
  const n = rows.reduce((max, r) => Math.max(max, Number(/^manual:(\d+)$/.exec(r.source)?.[1] ?? 0)), 0)
  return `${OTHER_SOURCE_PREFIX}${n + 1}`
}

/** Adds a deadline by hand (07 §36.6). */
export function addDeadline(db: Db, actor: Actor, req: AddDeadlineInput | undefined, now: Date): DeadlineChangeResult {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const kind = oneOf(body.kind, DEADLINE_KINDS, 'kind', 'The kind of deadline')
  const title = kind === 'other' ? requiredText(body.title, 'title', 'The title', { max: MANUAL_LIMITS.title }) : null
  const today = todayInLondon(now)
  const dueDate = requiredDate(body.dueDate, 'dueDate', 'The due date')
  const late = checkDueDate(dueDate, today)
  const { periodEnd, periodStart, taxYear } = periodOf(kind, body, kind === 'other' ? dueDate : null)
  const why = optionalText(body.why, 'why', 'Why', { max: MANUAL_LIMITS.why })
  const confirmed = optionalBoolean(body.confirmNearDuplicate, 'confirmNearDuplicate', 'Add it anyway') === true
  return db.transaction((): DeadlineChangeResult => {
    assertClientAccess(db, actor, clientId)
    const client = db.prepare('SELECT name, assigned_to FROM clients WHERE id = ?').get(clientId) as { name: string; assigned_to: number | null }
    const assigneeId = assigneeFor(db, actor, body, client)
    const source = kind === 'other' ? nextOtherSource(db, clientId) : ''
    const key = { kind, periodEnd, source }
    refuseUsedKey(db, clientId, key, null, 'periodEnd')
    const period = { kind, periodEnd, periodStart, taxYear, title }
    const occurrence = kind === 'other' ? null : ruleOccurrence(db, clientId, key, now)
    let values: { basis: string; rule: string; origin: Origin; periodStart: CivilDate | null; taxYear: string | null }
    let said: string | null = null
    if (occurrence && occurrence.dueDate === dueDate) {
      values = { basis: occurrence.basis, rule: occurrence.rule, origin: 'generated', periodStart: occurrence.periodStart, taxYear: occurrence.taxYear }
      said = 'The rules give this deadline with this date, so it is kept as one of theirs.'
    } else if (occurrence) {
      const rulesSay = `The rules give this ${DEADLINE_KIND_INFO[kind].label} for ${periodWords({ ...period, periodStart: occurrence.periodStart, taxYear: occurrence.taxYear })}, due ${formatCivilDate(occurrence.dueDate)}.`
      if (!roleAtLeast(actor.role, 'manager')) throw forbidden(`${rulesSay} A manager can change its date with a reason.`)
      if (why === null) throw invalid(`${rulesSay} Say why its date is different.`, 'why')
      values = {
        basis: overrideBasis(actor.name, today, why, occurrence.dueDate, 'rules'),
        rule: `${OVERRIDE_RULE_PREFIX}generated:${occurrence.rule}`,
        origin: 'manual',
        periodStart: occurrence.periodStart,
        taxYear: occurrence.taxYear
      }
      said = `${rulesSay} This date is kept instead until the override is undone.`
    } else {
      if (why === null) throw invalid('Say why this deadline is added.', 'why')
      values = { basis: `Added by ${actor.name} on ${formatCivilDate(today)}: ${why}`, rule: MANUAL_RULE, origin: 'manual', periodStart, taxYear }
    }
    if (!confirmed) {
      const stored = (
        db.prepare('SELECT kind, period_end, source, status, period_start, tax_year, title FROM deadlines WHERE client_id = ? AND kind = ?').all(clientId, kind) as Array<{
          kind: DeadlineKind
          period_end: string
          source: string
          status: DeadlineStatus
          period_start: string | null
          tax_year: string | null
          title: string | null
        }>
      ).map((r) => ({ ...r, periodEnd: r.period_end }))
      const near = kind === 'other' ? null : nearDuplicate(key, stored)
      if (near) {
        const nearPeriod = periodWords({ kind, periodEnd: near.period_end, periodStart: near.period_start, taxYear: near.tax_year, title: near.title })
        throw conflict(
          `There is already a ${DEADLINE_KIND_INFO[kind].label} for ${nearPeriod} (${statusWord(kind, near.status)}), ${Math.abs(daysBetween(near.period_end, periodEnd))} days from this one. Confirm to add this one as well.`,
          'confirmNearDuplicate'
        )
      }
    }
    const id = insert(db, actor, { clientId, kind, periodEnd, source, title, dueDate, assigneeId, ...values }, now)
    const after = rowOf(db, id)!
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.add',
        entity: 'deadline',
        entityId: id,
        clientId,
        summary: `Added the ${what(parts(after))} for ${client.name} by hand, due ${formatCivilDate(dueDate)}${values.origin === 'generated' ? ' (as the rules give it)' : isOverride(after) ? ' (the rules give another date)' : ''}`,
        before: null,
        after: audited(after)
      },
      now
    )
    return { deadline: getDeadline(db, actor, id, now), note: [said, late].filter(Boolean).join(' ') || null }
  })()
}

const fieldsOf = (r: Row): { title: string | null; period_end: string; period_start: string | null; tax_year: string | null } => ({
  title: r.title,
  period_end: r.period_end,
  period_start: r.period_start,
  tax_year: r.tax_year
})

/** Changes a deadline by hand (07 §36.6): a manual row's fields, or an open generated or imported row's due date as an override. */
export function editDeadline(db: Db, actor: Actor, req: EditDeadlineInput | undefined, now: Date): DeadlineChangeResult {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The deadline')
  const today = todayInLondon(now)
  return db.transaction((): DeadlineChangeResult => {
    const before = rowFor(db, actor, id)
    refuseUnlessOpen(before, 'change it')
    const why = optionalText(body.why, 'why', 'Why', { max: MANUAL_LIMITS.why })
    const dueDate = body.dueDate === undefined || body.dueDate === null ? before.due_date : requiredDate(body.dueDate, 'dueDate', 'The due date')
    const late = dueDate !== before.due_date ? checkDueDate(dueDate, today) : null
    const others = (['title', 'periodEnd', 'periodStart', 'taxYear'] as const).filter((f) => body[f] !== undefined)
    let set: { due_date: string; basis: string; rule: string; origin: Origin; title: string | null; period_end: string; period_start: string | null; tax_year: string | null }
    let said: string | null = null
    if (before.origin === 'manual' && !isOverride(before)) {
      // A row kept by hand: its title, due date, period and why.
      const title = before.kind === 'other' ? (body.title === undefined ? before.title : requiredText(body.title, 'title', 'The title', { max: MANUAL_LIMITS.title })) : before.title
      if (before.kind !== 'other' && body.title !== undefined && body.title !== null) throw invalid(`${DEADLINE_KIND_INFO[before.kind].label} has no title.`, 'title')
      const touchesPeriod = body.periodEnd !== undefined || body.taxYear !== undefined || body.periodStart !== undefined
      const period = touchesPeriod
        ? periodOf(before.kind, { periodEnd: body.periodEnd ?? (body.taxYear !== undefined ? undefined : before.period_end), taxYear: body.taxYear, periodStart: body.periodStart === undefined ? before.period_start : body.periodStart }, before.period_end)
        : { periodEnd: before.period_end, periodStart: before.period_start, taxYear: before.tax_year }
      if (period.periodEnd !== before.period_end) refuseUsedKey(db, before.client_id, { kind: before.kind, periodEnd: period.periodEnd, source: before.source }, id, 'periodEnd')
      const basis = why === null ? before.basis : /^Added by .+? on \d{1,2} \w{3} \d{4}: /.test(before.basis) ? before.basis.replace(/^(Added by .+? on \d{1,2} \w{3} \d{4}): [\s\S]*$/, `$1: ${why}`) : `Kept by hand; changed by ${actor.name} on ${formatCivilDate(today)}: ${why}`
      set = { due_date: dueDate, basis, rule: before.rule, origin: 'manual', title, period_end: period.periodEnd, period_start: period.periodStart, tax_year: period.taxYear }
    } else {
      // A date the rules or the workbook worked out, or an override of one: only the due date, by a manager, with a reason.
      requireRole(actor, 'manager', 'change a due date the rules or the workbook worked out')
      if (others.some((f) => body[f] !== null)) throw invalid('Only the due date of a deadline the rules or the workbook worked out can be changed.', others[0])
      if (why === null) throw invalid(DUE_DATE_WHY_MISSING, 'why')
      if (dueDate === before.due_date && !isOverride(before)) throw invalid('Choose the new due date.', 'dueDate')
      if (isOverride(before)) {
        const tail = / The (?:rules give|workbook gave) \d{1,2} \w{3} \d{4}\.$/.exec(before.basis)?.[0] ?? ''
        set = { ...fieldsOf(before), due_date: dueDate, basis: `Due date changed by ${actor.name} on ${formatCivilDate(today)}: ${why}.${tail}`, rule: before.rule, origin: 'manual' }
      } else {
        set = {
          ...fieldsOf(before),
          due_date: dueDate,
          basis: overrideBasis(actor.name, today, why, before.due_date, before.origin === 'generated' ? 'rules' : 'workbook'),
          rule: `${OVERRIDE_RULE_PREFIX}${before.origin}:${before.rule}`,
          origin: 'manual'
        }
        said = 'The rules leave this date alone until the override is undone.'
      }
    }
    db.prepare(
      'UPDATE deadlines SET due_date = ?, basis = ?, rule = ?, origin = ?, title = ?, period_end = ?, period_start = ?, tax_year = ?, updated_at = ?, updated_by = ? WHERE id = ?'
    ).run(set.due_date, set.basis, set.rule, set.origin, set.title, set.period_end, set.period_start, set.tax_year, now.toISOString(), actor.id, id)
    const after = rowOf(db, id)!
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.edit',
        entity: 'deadline',
        entityId: id,
        clientId: before.client_id,
        summary:
          before.origin !== 'manual'
            ? `Changed the due date of the ${what(parts(before))} for ${before.client_name} by hand from ${formatCivilDate(before.due_date)} to ${formatCivilDate(dueDate)}: ${why}`
            : `Changed the ${what(parts(before))} for ${before.client_name} by hand`,
        before: audited(before),
        after: audited(after)
      },
      now
    )
    return { deadline: getDeadline(db, actor, id, now), note: [said, late].filter(Boolean).join(' ') || null }
  })()
}

/** "Undo the override" (managers): back to the rules' date, or to the workbook's from the audit's before values (07 §36.6). */
export function revertToRules(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): DeadlineChangeResult {
  requireRole(actor, 'manager', 'undo a change to a due date')
  const id = requiredId(record(req).id, 'id', 'The deadline')
  return db.transaction((): DeadlineChangeResult => {
    const before = rowFor(db, actor, id)
    const was = isOverride(before) ? overrideOf(before.rule) : null
    if (!was) throw conflict('This deadline’s due date wasn’t changed by hand, so there is no override to undo.')
    refuseUnlessOpen(before, 'undo the override')
    let set: { due_date: string; basis: string; rule: string; origin: Origin }
    if (was.origin === 'generated') {
      const o = ruleOccurrence(db, before.client_id, { kind: before.kind, periodEnd: before.period_end, source: before.source }, now)
      if (!o) throw conflict(`The rules no longer give this ${DEADLINE_KIND_INFO[before.kind].label} for ${periodWords(parts(before))}, so it stays as a deadline kept by hand.`)
      set = { due_date: o.dueDate, basis: o.basis, rule: o.rule, origin: 'generated' }
    } else {
      const kept = db
        .prepare(
          `SELECT before_json FROM audit_log WHERE entity = 'deadline' AND entity_id = ? AND action IN ('deadlines.edit') AND json_extract(before_json, '$.origin') = 'imported'
           ORDER BY id DESC LIMIT 1`
        )
        .get(String(id)) as { before_json: string } | undefined
      const values = kept ? (JSON.parse(kept.before_json) as { due_date?: string; basis?: string }) : null
      if (!values?.due_date || !values.basis) throw conflict('The workbook’s date for this deadline isn’t in the audit log, so the override can’t be undone. Change the due date instead.')
      set = { due_date: values.due_date, basis: values.basis, rule: 'workbook', origin: 'imported' }
    }
    db.prepare('UPDATE deadlines SET due_date = ?, basis = ?, rule = ?, origin = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(set.due_date, set.basis, set.rule, set.origin, now.toISOString(), actor.id, id)
    const after = rowOf(db, id)!
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.revertToRules',
        entity: 'deadline',
        entityId: id,
        clientId: before.client_id,
        summary: `Undid the override of the ${what(parts(before))} for ${before.client_name}: due ${formatCivilDate(set.due_date)} again, as the ${was.origin === 'generated' ? 'rules give' : 'workbook gave'}`,
        before: audited(before),
        after: audited(after)
      },
      now
    )
    return { deadline: getDeadline(db, actor, id, now), note: was.origin === 'generated' ? 'The rules keep its date from now on.' : null }
  })()
}

/** Removes a deadline added by hand (07 §36.6): open, rule `manual`, no HMRC submission; by the person who added it or a manager. */
export function removeDeadline(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): { removed: number } {
  const id = requiredId(record(req).id, 'id', 'The deadline')
  return db.transaction(() => {
    const before = rowFor(db, actor, id)
    if (before.status !== 'open') throw conflict(`This deadline is marked ${statusWord(before.kind, before.status)}, so it can’t be removed. Reopen or mark not needed.`)
    if (before.origin !== 'manual' || before.rule !== MANUAL_RULE) {
      throw conflict(isOverride(before) ? 'This deadline’s date was changed by hand: undo the override instead.' : 'Only a deadline added by hand can be removed. Mark it not needed instead.')
    }
    if (before.submission_id !== null) throw conflict('An HMRC submission is linked to this deadline, so it can’t be removed.')
    if (before.created_by !== actor.id && !roleAtLeast(actor.role, 'manager')) throw forbidden('Only the person who added this deadline, a manager or a partner can remove it.')
    db.prepare('DELETE FROM deadlines WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.remove',
        entity: 'deadline',
        entityId: id,
        clientId: before.client_id,
        summary: `Removed the ${what(parts(before))} for ${before.client_name}, added by hand`,
        before: audited(before),
        after: null
      },
      now
    )
    completeSubject(db, deadlineSubjectKey(id), now)
    return { removed: id }
  })()
}
