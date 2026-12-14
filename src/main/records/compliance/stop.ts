/**
 * Stopping a client's deadlines from a date, and undoing it (07 §36.5,
 * C15.22). Owned by the compliance domain. Managers and partners.
 *
 *   previewStop  takes the fact recorded (the business ceased; trading
 *                stopped; or both, each with its date) and shows what the
 *                stop would do, without writing anything: the untouched
 *                open generated rows opening after the day the business
 *                ceased that go, the touched (or overdue) ones kept as not
 *                needed, the final cycle that stays with its note, the
 *                imported and manual rows a person keeps or marks not
 *                needed, and the rows a trading stop offers to stop. It
 *                runs the stop itself and rolls it back, so the preview is
 *                what the stop does. Its breaker count is 0 until Part C's
 *                circuit breaker counts a person's previewed stop (§36.8).
 *                For a company or LLP it also gives Companies House's
 *                cessation date (`date_of_cessation`, while its data is
 *                fresh) as the suggested `ceased_on`, for a person to
 *                confirm: it is never applied by itself (OD-27 (a)).
 *                For a trading stop it proposes the final Corporation Tax
 *                period (below), and gives the plan problem
 *                `ct_period_ends_on_stop` when none would be recorded.
 *   stop         in one transaction: the final Corporation Tax period
 *                recorded unless declined (below), the dates through the
 *                clients domain's setStopDates() (validated, audited,
 *                announced, so the rules work the deadlines out again: an
 *                untouched row opening after the day the business ceased is
 *                deleted, a touched one retired), the retired rows' reason "No longer
 *                applies: deadlines stopped from {date}", the chosen
 *                imported and manual rows marked not needed, the others
 *                kept with the basis note "Kept after the stop on {date} by
 *                {name}" (each audited), and optionally the status Ceased
 *                or Dissolved (only when the date is today or earlier)
 *                through setClientStatus(). One audit entry,
 *                `deadlines.stop`, records the status and the dates before
 *                the stop and what it did; the undo reads it back.
 *   undoStop     the latest stop not yet undone: the status the stop set
 *                is put back through setClientStatus() (refused if it has
 *                changed since: "{client} is now {status}; change the
 *                status first or keep the stop"), the dates go back to what
 *                they were, and the rules work the deadlines out again:
 *                retired rows come back on the same key and id, deleted
 *                untouched rows are made again, the kept rows lose the
 *                stop's note, and the rows the stop marked not needed are
 *                offered for reopening (the result lists them). The stop's
 *                final Corporation Tax period is removed first, unless a
 *                filed CT600 or a paid CT payment of it depends on it.
 *
 * The final Corporation Tax period (07 §36.5, C15.31; OD-54 row 14). A
 * Corporation Tax period ends when trading stops (CTA 2009 s10(1)(c)), or the
 * day before winding up begins (s12), never on a strike-off or dissolution
 * date. So when `trading_ceased_on` is given, for a company or charity whose
 * Corporation Tax the practice works out, the stop proposes by default a
 * Corporation Tax period (an accounting_periods row of scope `ct`, change
 * `final`, origin `stop`) from the start of the Corporation Tax period the day
 * falls in to that day: never to the day the business ceased. Recorded, it
 * moves the open CT600 and CT payment rows onto it in place (same id; the
 * planner's move), its CT600 date comes from FA 1998 Sch 18 para 14(1)
 * (07 §36.7) and its payment is 9 months and 1 day after it ends (TMA 1970
 * s59D), and nothing is worked out after it. A person may decline it with a
 * reason; left to the default, it is recorded only when checkAccountingPeriod()
 * finds nothing wrong with it (an explicit 'record' is refused with what it
 * finds). When it is declined, or a trading stop exists without one, the plan
 * problem `ct_period_ends_on_stop` shows the earlier payment date and the
 * period that puts it right (ctPeriodEndsOnStop()). The channels that call
 * these are declared by P7.43, whose contract types are a subset of these.
 */
import type { StopDatesInput } from '@shared/contracts/clients'
import { PERIOD_LIMITS, type DeadlineStatus, type MovedDeadline, type StopRow } from '@shared/contracts/compliance'
import { checkAccountingPeriod, corporationTaxPeriods, ct600DueFor, type PeriodInputs } from '@shared/domain/accounting-periods'
import { CLIENT_STATUS_LABELS, type ClientStatus } from '@shared/domain/client-status'
import { addMonths, compareDates, formatCivilDate, parseCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { RETIRED_RULE_PREFIX, deadlineKey } from '@shared/domain/deadline-plan'
import {
  DEADLINE_KIND_INFO,
  TRADING_STOP_KINDS,
  ctPaymentDue,
  deadlineOccurrences,
  deadlinePeriod,
  stoppedNote,
  taxYearStart,
  tradingStopOffers,
  yearEndInUse,
  type DeadlineFacts,
  type DeadlineKind
} from '@shared/domain/deadlines'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess, requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { DeadlinesRow } from '../../db/schema.generated'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalOneOf, optionalText, record, requiredDate, requiredId } from '../../ipc/input'
import { setClientStatus, setStopDates } from '../clients'
import { markNotNeeded } from './deadlines'
import { clientFactsRow, deadlineFacts, loadFacts, type SuppliedDeadlineFacts } from './facts'

/** The fact a stop records (07 §36.5): the business ceased, trading stopped, or both, each with its own date. */
export const STOP_FACTS = ['ceased', 'trading', 'both'] as const
export type StopFact = (typeof STOP_FACTS)[number]

/** The statuses a stop may set, only when its date is today or earlier. */
export const STOP_STATUSES = ['ceased', 'dissolved'] as const satisfies readonly ClientStatus[]
export type StopStatus = (typeof STOP_STATUSES)[number]

/** What a person does with the final Corporation Tax period a trading stop proposes (07 §36.5): record it, the default, or decline it with a reason. */
export const FINAL_CT_CHOICES = ['record', 'decline'] as const
export type FinalCtChoice = (typeof FINAL_CT_CHOICES)[number]

/** The plan problem of a trading stop with no final Corporation Tax period recorded (07 §36.5). */
export const CT_PERIOD_ENDS_ON_STOP = 'ct_period_ends_on_stop'

export interface StopPreviewInput {
  clientId: number
  fact: StopFact
  /** Required for 'ceased' and 'both'. */
  ceasedOn?: CivilDate | null
  /** Required for 'trading' and 'both'. */
  tradingCeasedOn?: CivilDate | null
  /**
   * For a trading stop, the final Corporation Tax period it proposes:
   * 'record' it or 'decline' it. Left out, it is recorded when its check
   * finds nothing wrong; an explicit 'record' is refused with what it finds.
   */
  finalCtPeriod?: FinalCtChoice | null
}

export interface StopInput extends StopPreviewInput {
  /** Of the preview's `choose` rows, the ones to mark not needed; the others are kept. */
  notNeeded?: number[]
  /** Ceased or Dissolved, only when the date is today or earlier; left out, the status stays. */
  status?: StopStatus | null
  /** Why a person declines the final Corporation Tax period: required to decline one the stop proposes. */
  finalCtDeclinedReason?: string | null
}

/** A deadline as the stop's preview and result list it: the shape the channel contract gives. */
export type { StopRow }

/**
 * A Corporation Tax row the final period moved in place: the same id, with
 * the period end and due date it had. Typed from the channel contract's
 * moved deadline, as `StopRow` is, without the label it had (P1.29).
 */
export type MovedStopRow = Omit<MovedDeadline, 'fromLabel'>

/** The final Corporation Tax period a trading stop proposes (07 §36.5; CTA 2009 s10(1)(c) and s12; OD-54). */
export interface FinalCtPeriod {
  /** The start of the Corporation Tax period the day trading stopped falls in. */
  startsOn: CivilDate
  /** The day trading stopped: never the day the business ceased (a strike-off or dissolution). */
  endsOn: CivilDate
  /** Its Corporation Tax payment: 9 months and 1 day after it ends (TMA 1970 s59D). */
  paymentDue: CivilDate
  /** Its CT600, by FA 1998 Sch 18 para 14(1) (07 §36.7), not a flat 12 months. */
  ct600Due: CivilDate
  /** Whether the stop records it: unless a person declines it, or its check finds something wrong. */
  recorded: boolean
  /** A person declined it. */
  declined: boolean
  /** The reason they gave (the stop's; the preview takes none); null otherwise. */
  declinedReason: string | null
  /** Why it can't be recorded as things stand (checkAccountingPeriod()'s errors); empty when it can. */
  errors: string[]
  /** The open CT600 and CT payment rows moved onto it in place, on the same id. */
  moved: MovedStopRow[]
  /** The accounting_periods row the stop recorded; null in the preview, and when it isn't recorded. */
  id: number | null
}

/**
 * The plan problem `ct_period_ends_on_stop` (07 §36.5): trading stopped,
 * the client pays Corporation Tax that the practice works out, and no final
 * Corporation Tax period is recorded, because a person declined it or none
 * was. It gives the period that puts it right and its earlier payment date.
 */
export interface CtPeriodEndsOnStop {
  code: typeof CT_PERIOD_ENDS_ON_STOP
  tradingStoppedOn: CivilDate
  /** The final Corporation Tax period that puts it right. */
  startsOn: CivilDate
  endsOn: CivilDate
  /** Its payment date: earlier than `paymentDueNow`, unless trading stopped on the last day of a Corporation Tax period. */
  paymentDue: CivilDate
  ct600Due: CivilDate
  /** The Corporation Tax period trading stopped in, as the deadlines work it out now, and its payment date. */
  runningEndsOn: CivilDate
  paymentDueNow: CivilDate
  /** The reason a person gave when they declined it at the latest stop; null when it wasn't declined. */
  declinedReason: string | null
  message: string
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
  /** Open imported and manual rows opening after `from` (for a trading stop alone, of the kinds it stops): a person keeps or marks each not needed. */
  choose: StopRow[]
  /** Open generated VAT, PAYE, CIS and MTD rows opening after the day trading stopped, which a trading stop offers to stop (§36.5). */
  offered: StopRow[]
  /** Whether the status may change to Ceased or Dissolved: the date is today or earlier. */
  statusOffered: boolean
  /** The steps Part C's circuit breaker would count (§36.8): 0 until it counts a previewed stop. */
  breakerCount: number
  /**
   * For a company or LLP, the day Companies House says it ceased
   * (`date_of_cessation`, while its data is fresh): the date suggested as
   * `ceasedOn`, for a person to confirm, never applied by itself (07 §36.5,
   * OD-27 (a)); null when Companies House gives none.
   */
  suggestedCeasedOn: CivilDate | null
  /** For a trading stop, the final Corporation Tax period it proposes; null when there is none to propose (see the top of this file). */
  finalCtPeriod: FinalCtPeriod | null
  /** The plan problem `ct_period_ends_on_stop` once the stop is made, or null. */
  ctPeriodEndsOnStop: CtPeriodEndsOnStop | null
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
  /** The final Corporation Tax period the stop recorded: removed, or kept because a filed row depends on it; null when it recorded none. */
  finalCtPeriod: { id: number; startsOn: CivilDate; endsOn: CivilDate; removed: boolean; keptBecause: string | null } | null
}

/** What a retired row's reason says after a stop. */
export const stoppedReason = (from: CivilDate): string => `No longer applies: deadlines stopped from ${formatCivilDate(from, 'long')}`

/** What a kept imported or manual row's basis gains. */
export const keptNote = (from: CivilDate, name: string): string => `Kept after the stop on ${formatCivilDate(from, 'long')} by ${name}`

type StoredRow = Pick<DeadlinesRow, 'id' | 'period_start' | 'tax_year' | 'source' | 'basis' | 'rule' | 'origin' | 'status' | 'title'> & {
  kind: DeadlineKind
  period_end: CivilDate
  due_date: CivilDate
}

const rowsOf = (db: Db, clientId: number): StoredRow[] =>
  db
    .prepare('SELECT id, kind, period_end, period_start, tax_year, source, due_date, basis, rule, origin, status, title FROM deadlines WHERE client_id = ? ORDER BY due_date, kind, id')
    .all(clientId) as StoredRow[]

function stopRow(r: StoredRow, today: CivilDate): StopRow {
  const what = r.kind === 'other' && r.title ? r.title : DEADLINE_KIND_INFO[r.kind].label
  const period = deadlinePeriod({ kind: r.kind, periodEnd: r.period_end, periodStart: r.period_start, taxYear: r.tax_year, title: r.title })
  return {
    id: r.id,
    kind: r.kind,
    label: `${what} · ${period}`,
    periodEnd: r.period_end,
    dueDate: r.due_date,
    origin: r.origin,
    status: r.status,
    overdue: r.status === 'open' && compareDates(r.due_date, today) < 0
  }
}

interface ClientBits {
  id: number
  name: string
  status: ClientStatus
  ceased_on: CivilDate | null
  trading_ceased_on: CivilDate | null
}

function clientOf(db: Db, id: number): ClientBits {
  const c = db.prepare('SELECT id, name, status, ceased_on, trading_ceased_on FROM clients WHERE id = ?').get(id) as ClientBits | undefined
  if (!c) throw notFound('That client no longer exists. Refresh the list and try again.')
  return c
}

interface Parsed {
  clientId: number
  fact: StopFact
  dates: StopDatesInput
  ceasedOn: CivilDate | null
  tradingCeasedOn: CivilDate | null
  from: CivilDate
  /** What to do with the final Corporation Tax period proposed; null: the default. */
  finalCt: FinalCtChoice | null
}

function parseStop(req: unknown): Parsed {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const fact = oneOf(body.fact, STOP_FACTS, 'fact', 'What is recorded')
  const ceasedOn = fact === 'trading' ? null : requiredDate(body.ceasedOn, 'ceasedOn', 'The date the business ceased')
  const tradingCeasedOn = fact === 'ceased' ? null : requiredDate(body.tradingCeasedOn, 'tradingCeasedOn', 'The date trading stopped')
  const finalCt = optionalOneOf(body.finalCtPeriod, FINAL_CT_CHOICES, 'finalCtPeriod', 'What to do with the final Corporation Tax period')
  const dates: StopDatesInput = { clientId, ...(ceasedOn ? { ceasedOn } : {}), ...(tradingCeasedOn ? { tradingCeasedOn } : {}) }
  return { clientId, fact, dates, ceasedOn, tradingCeasedOn, from: (ceasedOn ?? tradingCeasedOn)!, finalCt }
}

/** The client's facts as they are now in the transaction. */
function factsOf(db: Db, clientId: number, now: Date): DeadlineFacts | null {
  const row = clientFactsRow(db, clientId)
  const f = row ? loadFacts(db, [row], now).get(clientId) : undefined
  return f ? deadlineFacts(f) : null
}

/**
 * A stored row's opening day, which is never stored (as the health check's
 * H9 reads it): the day the rules give its key, asked as if nothing had
 * stopped; failing that its period start, the start of its tax year, or its
 * period end.
 */
function openingDays(facts: DeadlineFacts | null, rows: readonly StoredRow[]): (r: StoredRow) => CivilDate {
  const ends = rows.map((r) => r.period_end).sort(compareDates)
  const given = new Map<string, CivilDate>(
    facts && ends.length ? deadlineOccurrences({ ...facts, stopsOn: null }, { from: ends[0], to: ends[ends.length - 1] }).map((o) => [deadlineKey(o), o.opensOn]) : []
  )
  return (r) => given.get(deadlineKey({ kind: r.kind, periodEnd: r.period_end, source: r.source })) ?? r.period_start ?? (r.tax_year ? taxYearStart(r.tax_year) : null) ?? r.period_end
}

/**
 * Companies House's cessation date for a company or LLP, as its fact source
 * supplies it (`chCeasedOn`, only while the data is under 30 days old), or
 * null: the stop's suggested `ceased_on`, which nothing here applies.
 */
function companiesHouseCeasedOn(db: Db, clientId: number, now: Date): CivilDate | null {
  const row = clientFactsRow(db, clientId)
  if (!row || (row.type !== 'company' && row.type !== 'llp')) return null
  const supplied = loadFacts(db, [row], now).get(clientId)?.supplied as (SuppliedDeadlineFacts & { chCeasedOn?: unknown }) | undefined
  const on = supplied?.chCeasedOn
  return typeof on === 'string' && parseCivilDate(on) ? on : null
}

// ── The final Corporation Tax period (07 §36.5) ─────────────────────────────

/** A final Corporation Tax period worked out for a trading stop, with what the deadlines give without it. */
interface FinalCtProposal {
  startsOn: CivilDate
  endsOn: CivilDate
  paymentDue: CivilDate
  ct600Due: CivilDate
  /** The Corporation Tax period the day falls in, as worked out now, and its payment date. */
  runningEndsOn: CivilDate
  paymentDueNow: CivilDate
  /** What the period generator was given, for the check. */
  inputs: PeriodInputs
}

/** A company or charity whose Corporation Tax the practice works out (the CT600 service is running). */
const worksOutCorporationTax = (f: DeadlineFacts): boolean => (f.type === 'company' || f.type === 'charity') && f.services.some((s) => s.service === 'ct600')

/**
 * The final Corporation Tax period for a trading stop on `on`: from the
 * start of the Corporation Tax period the day falls in (corporationTaxPeriods(),
 * from the recorded periods, the anchors and the year end) to that day. Null
 * when there is no trading stop, the client pays no Corporation Tax that the
 * practice works out, there is no year end to work its periods out from, a
 * final Corporation Tax period is recorded already, or no period holds the day.
 */
function finalCtFor(f: DeadlineFacts | null, on: CivilDate | null): FinalCtProposal | null {
  if (!f || !on || !worksOutCorporationTax(f)) return null
  const recorded = f.accountingPeriods ?? []
  if (recorded.some((r) => r.scope === 'ct' && r.change === 'final')) return null
  const inUse = yearEndInUse(f)
  if (!inUse) return null
  const inputs: PeriodInputs = { yearEnd: inUse.yearEnd, incorporated: f.incorporationDate, recorded, anchors: f.accountsOnFile ?? [] }
  // A Corporation Tax period that holds the day ends on it, or at most 12 months after it.
  const running = corporationTaxPeriods(inputs, { from: on, to: addMonths(on, 13) }).find((c) => compareDates(c.start, on) <= 0 && compareDates(c.end, on) >= 0)
  if (!running) return null
  const account = running.account
  return {
    startsOn: running.start,
    endsOn: on,
    paymentDue: ctPaymentDue(on),
    // As the generator gives a recorded Corporation Tax period's: from its period of account, with the notice to file recorded on that.
    ct600Due: ct600DueFor({ end: on, ctNoticeServedOn: account?.ctNoticeServedOn ?? null }, account).dueDate,
    runningEndsOn: running.end,
    paymentDueNow: ctPaymentDue(running.end),
    inputs
  }
}

/** What checkAccountingPeriod() finds wrong with recording the period now (07 §36.7): an overlap with a recorded Corporation Tax period, or a filed CT600 or paid CT payment it touches. */
function finalCtErrors(db: Db, clientId: number, x: FinalCtProposal): string[] {
  const rows = db
    .prepare("SELECT id, kind, period_end AS periodEnd, status FROM deadlines WHERE client_id = ? AND kind IN ('accounts', 'ct600', 'ct_payment')")
    .all(clientId) as Array<{ id: number; kind: string; periodEnd: CivilDate; status: DeadlineStatus }>
  const check = checkAccountingPeriod(
    { scope: 'ct', startsOn: x.startsOn, endsOn: x.endsOn, change: 'final', origin: 'stop' },
    { yearEnd: x.inputs.yearEnd, incorporated: x.inputs.incorporated, recorded: x.inputs.recorded, anchors: x.inputs.anchors, rows }
  )
  return check.errors.map((e) => e.message)
}

/** The reason the stop's final Corporation Tax period is recorded with. */
export const finalCtReason = (on: CivilDate): string =>
  `Trading stopped on ${formatCivilDate(on, 'long')}, so the Corporation Tax period ends then (CTA 2009 s10(1)(c)); recorded by Stop deadlines`

function recordFinalCt(db: Db, actor: Actor, clientId: number, x: FinalCtProposal, now: Date): number {
  const at = now.toISOString()
  const r = db
    .prepare(
      `INSERT INTO accounting_periods (client_id, scope, starts_on, ends_on, change, reason, origin, created_at, updated_at, created_by, updated_by)
       VALUES (?, 'ct', ?, ?, 'final', ?, 'stop', ?, ?, ?, ?)`
    )
    .run(clientId, x.startsOn, x.endsOn, finalCtReason(x.endsOn), at, at, actor.id, actor.id)
  return Number(r.lastInsertRowid)
}

/** The final Corporation Tax period proposed, and what the stop did with it. */
interface FinalCtStep {
  proposal: FinalCtProposal | null
  errors: string[]
  recorded: boolean
  declined: boolean
  declinedReason: string | null
  /** The accounting_periods row recorded, or null. */
  id: number | null
}

const NO_FINAL_CT: FinalCtStep = { proposal: null, errors: [], recorded: false, declined: false, declinedReason: null, id: null }

/**
 * Proposes the final Corporation Tax period for the stop's trading date,
 * from the facts before the stop, and records it unless it is declined or
 * its check finds something wrong: before the dates are set, so the rules'
 * recheck already sees it. For the stop itself (`forStop`), declining needs
 * a reason and an explicit 'record' is refused with what the check finds;
 * the preview shows both instead.
 */
function finalCtStep(db: Db, actor: Actor, p: Parsed, declinedReason: string | null, forStop: boolean, now: Date): FinalCtStep {
  const proposal = p.tradingCeasedOn ? finalCtFor(factsOf(db, p.clientId, now), p.tradingCeasedOn) : null
  if (!proposal) return NO_FINAL_CT
  const errors = finalCtErrors(db, p.clientId, proposal)
  const declined = p.finalCt === 'decline'
  if (forStop && declined && !declinedReason) throw invalid('Enter why the final Corporation Tax period is declined.', 'finalCtDeclinedReason')
  if (forStop && p.finalCt === 'record' && errors.length) throw invalid(`${errors.join(' ')} Or decline the final Corporation Tax period, with a reason.`, 'finalCtPeriod')
  const recorded = !declined && errors.length === 0
  return { proposal, errors, recorded, declined, declinedReason: declined ? declinedReason : null, id: recorded ? recordFinalCt(db, actor, p.clientId, proposal, now) : null }
}

/** The open CT600 and CT payment rows the final period moved in place: the same id on another period end. */
function movedCtRows(before: readonly StoredRow[], after: readonly StoredRow[], today: CivilDate): MovedStopRow[] {
  const afterById = new Map(after.map((r) => [r.id, r]))
  const out: MovedStopRow[] = []
  for (const b of before) {
    if (b.origin !== 'generated' || b.status !== 'open' || (b.kind !== 'ct600' && b.kind !== 'ct_payment')) continue
    const a = afterById.get(b.id)
    if (a && a.status === 'open' && a.period_end !== b.period_end) out.push({ ...stopRow(a, today), fromPeriodEnd: b.period_end, fromDueDate: b.due_date })
  }
  return out
}

function finalCtView(step: FinalCtStep, before: readonly StoredRow[], after: readonly StoredRow[], today: CivilDate, withId: boolean): FinalCtPeriod | null {
  const x = step.proposal
  if (!x) return null
  return {
    startsOn: x.startsOn,
    endsOn: x.endsOn,
    paymentDue: x.paymentDue,
    ct600Due: x.ct600Due,
    recorded: step.recorded,
    declined: step.declined,
    declinedReason: step.declinedReason,
    errors: step.errors,
    moved: step.recorded ? movedCtRows(before, after, today) : [],
    id: withId ? step.id : null
  }
}

/** The plan problem `ct_period_ends_on_stop` for these facts (see CtPeriodEndsOnStop), or null. */
function problemOf(f: DeadlineFacts | null, declinedReason: string | null): CtPeriodEndsOnStop | null {
  const on = f?.tradingStoppedOn ?? null
  const x = finalCtFor(f, on)
  if (!x || !on) return null
  const d = (date: CivilDate): string => formatCivilDate(date, 'long')
  const instead = x.paymentDue === x.paymentDueNow ? '' : `, not ${d(x.paymentDueNow)} as the deadlines have it now`
  return {
    code: CT_PERIOD_ENDS_ON_STOP,
    tradingStoppedOn: on,
    startsOn: x.startsOn,
    endsOn: x.endsOn,
    paymentDue: x.paymentDue,
    ct600Due: x.ct600Due,
    runningEndsOn: x.runningEndsOn,
    paymentDueNow: x.paymentDueNow,
    declinedReason,
    message: `Trading stopped on ${d(on)}, so the Corporation Tax period ends then (CTA 2009 s10(1)(c)) and its payment is due ${d(x.paymentDue)}${instead}. Record the final Corporation Tax period, ${d(x.startsOn)} to ${d(x.endsOn)}.`
  }
}

/** The plan problem once the stop's writes are made: with this stop's reason when it declined its proposal, otherwise the reason of the latest stop that proposed one. */
function problemAfter(db: Db, p: Parsed, step: FinalCtStep, now: Date): CtPeriodEndsOnStop | null {
  const declined = step.proposal ? step.declinedReason : (lastStop(db, p.clientId, true)?.record.finalCtDeclined ?? null)
  return problemOf(factsOf(db, p.clientId, now), declined)
}

/**
 * The plan problem `ct_period_ends_on_stop` for a client as things stand
 * (07 §36.5): a trading stop is recorded and no final Corporation Tax period
 * is, with the period that puts it right; null otherwise. Everyone who can
 * see the client.
 */
export function ctPeriodEndsOnStop(db: Db, actor: Actor, req: { clientId: number } | undefined, now: Date): CtPeriodEndsOnStop | null {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  clientOf(db, clientId)
  return problemOf(factsOf(db, clientId, now), lastStop(db, clientId, true)?.record.finalCtDeclined ?? null)
}

interface Effect {
  removed: StoredRow[]
  retired: StoredRow[]
  finalCycle: StoredRow[]
  choose: StoredRow[]
  offered: StoredRow[]
}

/** What the dates just set did to the rows that were there before (`before`), read in the same transaction. */
function effectOf(db: Db, p: Parsed, before: readonly StoredRow[], now: Date): Effect {
  const after = rowsOf(db, p.clientId)
  const afterById = new Map(after.map((r) => [r.id, r]))
  const wasOpen = before.filter((r) => r.status === 'open')
  const removed = wasOpen.filter((r) => r.origin === 'generated' && !afterById.has(r.id))
  const retired = wasOpen.filter((r) => {
    const a = afterById.get(r.id)
    return r.origin === 'generated' && a?.status === 'not_needed' && a.rule.startsWith(RETIRED_RULE_PREFIX)
  })
  const open = after.filter((r) => r.status === 'open')
  const note = p.ceasedOn ? stoppedNote(p.ceasedOn) : null
  const finalCycle = note ? open.filter((r) => r.origin === 'generated' && r.basis.includes(note)) : []
  const facts = factsOf(db, p.clientId, now)
  const opensOn = openingDays(facts, after)
  const choose = open.filter(
    (r) => (r.origin === 'imported' || r.origin === 'manual') && (p.ceasedOn || TRADING_STOP_KINDS.has(r.kind)) && compareDates(opensOn(r), p.from) > 0
  )
  let offered: StoredRow[] = []
  if (p.tradingCeasedOn && facts && open.length) {
    const ends = open.map((r) => r.period_end).sort(compareDates)
    const offers = new Set(tradingStopOffers(facts, deadlineOccurrences(facts, { from: ends[0], to: ends[ends.length - 1] })).map(deadlineKey))
    offered = open.filter((r) => r.origin === 'generated' && offers.has(deadlineKey({ kind: r.kind, periodEnd: r.period_end, source: r.source })))
  }
  return { removed, retired, finalCycle, choose, offered }
}

function previewOf(
  client: ClientBits,
  p: Parsed,
  e: Effect,
  today: CivilDate,
  suggestedCeasedOn: CivilDate | null,
  finalCtPeriod: FinalCtPeriod | null,
  ctPeriodEndsOnStop: CtPeriodEndsOnStop | null
): StopPreview {
  const rows = (list: readonly StoredRow[]): StopRow[] => list.map((r) => stopRow(r, today))
  return {
    clientId: client.id,
    client: client.name,
    fact: p.fact,
    ceasedOn: p.ceasedOn,
    tradingCeasedOn: p.tradingCeasedOn,
    from: p.from,
    removed: rows(e.removed),
    retired: rows(e.retired),
    finalCycle: rows(e.finalCycle),
    choose: rows(e.choose),
    offered: rows(e.offered),
    statusOffered: compareDates(p.from, today) <= 0,
    breakerCount: 0,
    suggestedCeasedOn,
    finalCtPeriod,
    ctPeriodEndsOnStop
  }
}

/** Refuses a stop that records nothing new. */
function refuseUnchanged(client: ClientBits, p: Parsed): void {
  const same = (p.ceasedOn === null || p.ceasedOn === client.ceased_on) && (p.tradingCeasedOn === null || p.tradingCeasedOn === client.trading_ceased_on)
  if (same) throw conflict(`${client.name}’s deadlines are already stopped from ${formatCivilDate(p.from, 'long')}.`)
}

class RolledBack extends Error {}

/** What the stop would do, written and rolled back, so the preview is exactly the stop's. Managers and partners. */
export function previewStop(db: Db, actor: Actor, req: StopPreviewInput | undefined, now: Date): StopPreview {
  requireRole(actor, 'manager', 'stop a client’s deadlines')
  const p = parseStop(req)
  assertClientAccess(db, actor, p.clientId)
  const today = todayInLondon(now)
  let preview: StopPreview | null = null
  try {
    db.transaction(() => {
      const client = clientOf(db, p.clientId)
      refuseUnchanged(client, p)
      const before = rowsOf(db, p.clientId)
      const suggested = companiesHouseCeasedOn(db, p.clientId, now)
      const final = finalCtStep(db, actor, p, null, false, now)
      setStopDates(db, actor, p.dates, now)
      const e = effectOf(db, p, before, now)
      const finalView = finalCtView(final, before, rowsOf(db, p.clientId), today, false)
      preview = previewOf(client, p, e, today, suggested, finalView, problemAfter(db, p, final, now))
      throw new RolledBack()
    })()
  } catch (err) {
    if (!(err instanceof RolledBack)) throw err
  }
  return preview!
}

/** What the `deadlines.stop` audit entry keeps for the undo. */
interface StopRecord {
  fact: StopFact
  from: CivilDate
  datesBefore: { ceasedOn: CivilDate | null; tradingCeasedOn: CivilDate | null }
  datesAfter: { ceasedOn: CivilDate | null; tradingCeasedOn: CivilDate | null }
  statusBefore: ClientStatus
  status: StopStatus | null
  removed: Array<{ id: number; kind: DeadlineKind; periodEnd: CivilDate; source: string }>
  retired: number[]
  notNeeded: number[]
  /** The kept rows' basis before the stop and with its note, so the undo takes the note off only if nothing else changed it. */
  kept: Array<{ id: number; basis: string; noted: string }>
  /** Whether the stop proposed a final Corporation Tax period (left out by a stop recorded before P7.51: none). */
  finalCtProposed?: boolean
  /** The final Corporation Tax period it recorded (its accounting_periods row), which the undo removes; null for none. */
  finalCtPeriodId?: number | null
  /** The reason a person gave when declining it; null when it wasn't declined. */
  finalCtDeclined?: string | null
}

/** Stops a client's deadlines from a date, in one transaction (see the top of this file). Managers and partners. */
export function stop(db: Db, actor: Actor, req: StopInput | undefined, now: Date): StopResult {
  requireRole(actor, 'manager', 'stop a client’s deadlines')
  const body = record(req)
  const p = parseStop(body)
  const status = optionalOneOf(body.status, STOP_STATUSES, 'status', 'The status')
  const chosen = body.notNeeded === undefined || body.notNeeded === null ? [] : body.notNeeded
  if (!Array.isArray(chosen)) throw invalid('Choose the deadlines to mark not needed from the list.', 'notNeeded')
  const notNeededIds = [...new Set(chosen.map((id) => requiredId(id, 'notNeeded', 'A deadline to mark not needed')))]
  const declinedReason = optionalText(body.finalCtDeclinedReason, 'finalCtDeclinedReason', 'Why the final Corporation Tax period is declined', { max: PERIOD_LIMITS.reason })
  assertClientAccess(db, actor, p.clientId)
  const today = todayInLondon(now)
  if (status && compareDates(p.from, today) > 0) {
    throw invalid(`The status can change to ${CLIENT_STATUS_LABELS[status]} only once the date has come: ${formatCivilDate(p.from, 'long')} is after today.`, 'status')
  }
  return db.transaction((): StopResult => {
    const client = clientOf(db, p.clientId)
    refuseUnchanged(client, p)
    const before = rowsOf(db, p.clientId)
    const suggested = companiesHouseCeasedOn(db, p.clientId, now)
    // The final Corporation Tax period first, so the recheck the dates announce already moves the Corporation Tax rows onto it.
    const final = finalCtStep(db, actor, p, declinedReason, true, now)
    setStopDates(db, actor, p.dates, now)
    if (status && client.status !== status) setClientStatus(db, actor, { ids: [p.clientId], status }, now)
    const e = effectOf(db, p, before, now)
    const at = now.toISOString()

    // The retired rows say why: the stop, not a change of services.
    const reason = stoppedReason(p.from)
    const why = db.prepare("UPDATE deadlines SET not_needed_reason = ?, updated_at = ?, updated_by = ? WHERE id = ? AND status = 'not_needed'")
    for (const r of e.retired) why.run(reason, at, actor.id, r.id)

    const choosable = new Set(e.choose.map((r) => r.id))
    const stray = notNeededIds.find((id) => !choosable.has(id))
    if (stray !== undefined) throw invalid('Only the deadlines from the workbook or added by hand that the stop lists can be marked not needed. Preview the stop again.', 'notNeeded')
    const marked = new Set(notNeededIds)
    for (const id of notNeededIds) markNotNeeded(db, actor, { id, reason }, now)

    const note = keptNote(p.from, actor.name)
    const keep = db.prepare('UPDATE deadlines SET basis = ?, updated_at = ?, updated_by = ? WHERE id = ?')
    const kept = e.choose.filter((r) => !marked.has(r.id))
    const noted = new Map<number, string>()
    for (const r of kept) {
      const basis = r.basis.trim() ? `${r.basis}. ${note}` : note
      noted.set(r.id, basis)
      keep.run(basis, at, actor.id, r.id)
      recordChange(
        db,
        actor,
        {
          action: 'deadlines.keptAfterStop',
          entity: 'deadline',
          entityId: r.id,
          clientId: p.clientId,
          summary: `${note}: ${stopRow(r, today).label}`,
          before: { basis: r.basis },
          after: { basis }
        },
        now
      )
    }

    const after = clientOf(db, p.clientId)
    const stopRecord: StopRecord = {
      fact: p.fact,
      from: p.from,
      datesBefore: { ceasedOn: client.ceased_on, tradingCeasedOn: client.trading_ceased_on },
      datesAfter: { ceasedOn: after.ceased_on, tradingCeasedOn: after.trading_ceased_on },
      statusBefore: client.status,
      status: status && client.status !== status ? status : null,
      removed: e.removed.map((r) => ({ id: r.id, kind: r.kind, periodEnd: r.period_end, source: r.source })),
      retired: e.retired.map((r) => r.id),
      notNeeded: notNeededIds,
      kept: kept.map((r) => ({ id: r.id, basis: r.basis, noted: noted.get(r.id)! })),
      finalCtProposed: final.proposal !== null,
      finalCtPeriodId: final.id,
      finalCtDeclined: final.declinedReason
    }
    const fp = final.proposal
    const done = [
      fp && final.recorded ? `recorded the final Corporation Tax period ${formatCivilDate(fp.startsOn)} to ${formatCivilDate(fp.endsOn)}` : null,
      fp && final.declined ? `declined the final Corporation Tax period (${final.declinedReason})` : null,
      e.removed.length ? `removed ${e.removed.length} untouched` : null,
      e.retired.length ? `kept ${e.retired.length} worked on as not needed` : null,
      notNeededIds.length ? `marked ${notNeededIds.length} from the workbook or added by hand not needed` : null,
      kept.length ? `kept ${kept.length} from the workbook or added by hand` : null,
      stopRecord.status ? `changed the status from ${CLIENT_STATUS_LABELS[client.status]} to ${CLIENT_STATUS_LABELS[stopRecord.status]}` : null
    ].filter(Boolean)
    const stopId = recordChange(
      db,
      actor,
      {
        action: 'deadlines.stop',
        entity: 'client',
        entityId: p.clientId,
        clientId: p.clientId,
        summary: `Stopped ${client.name}’s deadlines from ${formatCivilDate(p.from, 'long')}${done.length ? `: ${done.join(', ')}` : ''}`,
        before: { status: client.status, ceased_on: client.ceased_on, trading_ceased_on: client.trading_ceased_on },
        after: stopRecord as unknown as Record<string, unknown>
      },
      now
    )
    const afterRows = rowsOf(db, p.clientId)
    const rows = new Map(afterRows.map((r) => [r.id, r]))
    const now_ = (list: readonly StoredRow[]): StopRow[] => list.map((r) => stopRow(rows.get(r.id) ?? r, today))
    return {
      ...previewOf(client, p, e, today, suggested, finalCtView(final, before, afterRows, today, true), problemAfter(db, p, final, now)),
      retired: now_(e.retired),
      stopId,
      notNeeded: now_(e.choose.filter((r) => marked.has(r.id))),
      kept: now_(kept),
      status: stopRecord.status
    }
  })()
}

/** The latest stop of this client's that no undo has undone, with its record; with `proposedFinalCt`, the latest that proposed a final Corporation Tax period. */
function lastStop(db: Db, clientId: number, proposedFinalCt = false): { id: number; record: StopRecord } | null {
  const row = db
    .prepare(
      `SELECT id, after_json FROM audit_log
       WHERE action = 'deadlines.stop' AND client_id = ?
         AND id NOT IN (SELECT json_extract(after_json, '$.stopId') FROM audit_log WHERE action = 'deadlines.undoStop' AND client_id = ? AND after_json IS NOT NULL)
         ${proposedFinalCt ? "AND json_extract(after_json, '$.finalCtProposed') = 1" : ''}
       ORDER BY id DESC LIMIT 1`
    )
    .get(clientId, clientId) as { id: number; after_json: string | null } | undefined
  if (!row?.after_json) return null
  return { id: row.id, record: JSON.parse(row.after_json) as StopRecord }
}

/** Undoes the client's latest stop (see the top of this file). Managers and partners. */
export function undoStop(db: Db, actor: Actor, req: { clientId: number } | undefined, now: Date): UndoStopResult {
  requireRole(actor, 'manager', 'undo a stop of a client’s deadlines')
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const today = todayInLondon(now)
  return db.transaction((): UndoStopResult => {
    const client = clientOf(db, clientId)
    const last = lastStop(db, clientId)
    if (!last) throw conflict(`${client.name}’s deadlines have no stop to undo.`)
    const s = last.record
    if (client.ceased_on !== s.datesAfter.ceasedOn || client.trading_ceased_on !== s.datesAfter.tradingCeasedOn) {
      throw conflict(`${client.name}’s stop dates have changed since the stop, so it can’t be undone.`)
    }
    if (s.status && client.status !== s.status) {
      throw conflict(`${client.name} is now ${CLIENT_STATUS_LABELS[client.status]}; change the status first or keep the stop.`)
    }
    // The stop's final Corporation Tax period goes first, unless a filed row depends on it, so the rechecks move its rows back.
    const finalCt = removeFinalCt(db, clientId, s.finalCtPeriodId ?? null)
    if (s.status) setClientStatus(db, actor, { ids: [clientId], status: s.statusBefore }, now)
    setStopDates(db, actor, { clientId, ceasedOn: s.datesBefore.ceasedOn, tradingCeasedOn: s.datesBefore.tradingCeasedOn }, now)

    // The kept rows lose the stop's note, when nothing else has changed their basis since.
    const at = now.toISOString()
    const unkeep = db.prepare('UPDATE deadlines SET basis = ?, updated_at = ?, updated_by = ? WHERE id = ? AND basis = ?')
    for (const k of s.kept) unkeep.run(k.basis, at, actor.id, k.id, k.noted)
    const fresh = rowsOf(db, clientId)
    const byId = new Map(fresh.map((r) => [r.id, r]))
    const revived = s.retired.map((id) => byId.get(id)).filter((r): r is StoredRow => !!r && r.status === 'open')
    const remade = s.removed.filter((g) => fresh.some((r) => r.kind === g.kind && r.period_end === g.periodEnd && r.source === g.source && r.status === 'open')).length
    const reopen = s.notNeeded.map((id) => byId.get(id)).filter((r): r is StoredRow => !!r && r.status === 'not_needed')
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.undoStop',
        entity: 'client',
        entityId: clientId,
        clientId,
        summary: `Undid the stop of ${client.name}’s deadlines from ${formatCivilDate(s.from, 'long')}${revived.length ? `: brought back ${revived.length} kept as not needed` : ''}${
          s.status ? `; the status is ${CLIENT_STATUS_LABELS[s.statusBefore]} again` : ''
        }${finalCt ? (finalCt.removed ? '; removed the final Corporation Tax period' : '; kept the final Corporation Tax period, as a filed row depends on it') : ''}`,
        before: { status: client.status, ceased_on: client.ceased_on, trading_ceased_on: client.trading_ceased_on },
        after: { stopId: last.id, status: s.status ? s.statusBefore : client.status, revived: revived.map((r) => r.id), remade, offeredToReopen: reopen.map((r) => r.id), finalCtPeriod: finalCt }
      },
      now
    )
    return {
      clientId,
      stopId: last.id,
      revived: revived.map((r) => stopRow(r, today)),
      remade,
      reopen: reopen.map((r) => stopRow(r, today)),
      status: s.status ? s.statusBefore : null,
      finalCtPeriod: finalCt
    }
  })()
}

/**
 * Removes the final Corporation Tax period a stop recorded, unless a filed
 * CT600 or a paid CT payment of it depends on it (07 §36.5): then it stays,
 * and the result says why. Null when the stop recorded none, or it is no
 * longer the stop's (removed, or changed by a person since).
 */
function removeFinalCt(db: Db, clientId: number, id: number | null): UndoStopResult['finalCtPeriod'] {
  if (id === null) return null
  const period = db.prepare("SELECT id, starts_on, ends_on FROM accounting_periods WHERE id = ? AND client_id = ? AND origin = 'stop'").get(id, clientId) as
    | { id: number; starts_on: CivilDate; ends_on: CivilDate }
    | undefined
  if (!period) return null
  const filed = db
    .prepare("SELECT kind FROM deadlines WHERE client_id = ? AND kind IN ('ct600', 'ct_payment') AND period_end = ? AND status = 'filed' ORDER BY kind LIMIT 1")
    .get(clientId, period.ends_on) as { kind: 'ct600' | 'ct_payment' } | undefined
  const end = formatCivilDate(period.ends_on, 'long')
  const keptBecause = !filed
    ? null
    : `${filed.kind === 'ct600' ? `The Corporation Tax return for the period ending ${end} is filed` : `The Corporation Tax payment for the period ending ${end} is marked paid`}, so the final Corporation Tax period stays: reopen it first to remove the period.`
  if (!filed) db.prepare('DELETE FROM accounting_periods WHERE id = ?').run(period.id)
  return { id: period.id, startsOn: period.starts_on, endsOn: period.ends_on, removed: !filed, keptBecause }
}
