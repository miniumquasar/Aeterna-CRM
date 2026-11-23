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
 *   stop         in one transaction: the dates through the clients domain's
 *                setStopDates() (validated, audited, announced, so the
 *                rules work the deadlines out again: an untouched row
 *                opening after the day the business ceased is deleted, a
 *                touched one retired), the retired rows' reason "No longer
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
 *                offered for reopening (the result lists them).
 *
 * §36.5 also has the stop record the final Corporation Tax period; that
 * needs `accounting_periods` (P7.45) and is P7.51's work. The channels that
 * call these are declared by P7.43; the inputs are typed here until then.
 */
import type { StopDatesInput } from '@shared/contracts/clients'
import type { StopRow } from '@shared/contracts/compliance'
import { CLIENT_STATUS_LABELS, type ClientStatus } from '@shared/domain/client-status'
import { compareDates, formatCivilDate, parseCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { RETIRED_RULE_PREFIX, deadlineKey } from '@shared/domain/deadline-plan'
import {
  DEADLINE_KIND_INFO,
  TRADING_STOP_KINDS,
  deadlineOccurrences,
  deadlinePeriod,
  stoppedNote,
  taxYearStart,
  tradingStopOffers,
  type DeadlineFacts,
  type DeadlineKind
} from '@shared/domain/deadlines'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess, requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { DeadlinesRow } from '../../db/schema.generated'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalOneOf, record, requiredDate, requiredId } from '../../ipc/input'
import { setClientStatus, setStopDates } from '../clients'
import { markNotNeeded } from './deadlines'
import { clientFactsRow, deadlineFacts, loadFacts, type SuppliedDeadlineFacts } from './facts'

/** The fact a stop records (07 §36.5): the business ceased, trading stopped, or both, each with its own date. */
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

/** A deadline as the stop's preview and result list it: the shape the channel contract gives. */
export type { StopRow }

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
}

function parseStop(req: unknown): Parsed {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const fact = oneOf(body.fact, STOP_FACTS, 'fact', 'What is recorded')
  const ceasedOn = fact === 'trading' ? null : requiredDate(body.ceasedOn, 'ceasedOn', 'The date the business ceased')
  const tradingCeasedOn = fact === 'ceased' ? null : requiredDate(body.tradingCeasedOn, 'tradingCeasedOn', 'The date trading stopped')
  const dates: StopDatesInput = { clientId, ...(ceasedOn ? { ceasedOn } : {}), ...(tradingCeasedOn ? { tradingCeasedOn } : {}) }
  return { clientId, fact, dates, ceasedOn, tradingCeasedOn, from: (ceasedOn ?? tradingCeasedOn)! }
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

function previewOf(client: ClientBits, p: Parsed, e: Effect, today: CivilDate, suggestedCeasedOn: CivilDate | null): StopPreview {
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
    suggestedCeasedOn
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
      setStopDates(db, actor, p.dates, now)
      preview = previewOf(client, p, effectOf(db, p, before, now), today, suggested)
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
      kept: kept.map((r) => ({ id: r.id, basis: r.basis, noted: noted.get(r.id)! }))
    }
    const done = [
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
    const rows = new Map(rowsOf(db, p.clientId).map((r) => [r.id, r]))
    const now_ = (list: readonly StoredRow[]): StopRow[] => list.map((r) => stopRow(rows.get(r.id) ?? r, today))
    return {
      ...previewOf(client, p, e, today, suggested),
      retired: now_(e.retired),
      stopId,
      notNeeded: now_(e.choose.filter((r) => marked.has(r.id))),
      kept: now_(kept),
      status: stopRecord.status
    }
  })()
}

/** The latest stop of this client's that no undo has undone, with its record. */
function lastStop(db: Db, clientId: number): { id: number; record: StopRecord } | null {
  const row = db
    .prepare(
      `SELECT id, after_json FROM audit_log
       WHERE action = 'deadlines.stop' AND client_id = ?
         AND id NOT IN (SELECT json_extract(after_json, '$.stopId') FROM audit_log WHERE action = 'deadlines.undoStop' AND client_id = ? AND after_json IS NOT NULL)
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
        }`,
        before: { status: client.status, ceased_on: client.ceased_on, trading_ceased_on: client.trading_ceased_on },
        after: { stopId: last.id, status: s.status ? s.statusBefore : client.status, revived: revived.map((r) => r.id), remade, offeredToReopen: reopen.map((r) => r.id) }
      },
      now
    )
    return {
      clientId,
      stopId: last.id,
      revived: revived.map((r) => stopRow(r, today)),
      remade,
      reopen: reopen.map((r) => stopRow(r, today)),
      status: s.status ? s.statusBefore : null
    }
  })()
}
