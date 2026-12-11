/**
 * When the HMRC sync looks (07 §27.5 the triggers, §26.7 one schedule,
 * §27.4 the filing grace, §28 "HMRC is slow to show a filing", §29.8 the
 * staleness alarms; OD-66; C10.10, P8.60). One look is service.ts's
 * runLook(); this file only decides when, and for whom.
 *
 *   hourly      the job `integrations.hmrcSync` (registered from
 *               registerHmrcHandlers(), src/main/ipc/hmrc.ts) looks once an
 *               hour and takes the clients due (service.ts: over four hours
 *               since their last good sync). Looks never overlap: a tick
 *               while one runs is skipped, and the ledger refuses a second
 *               look on the same database (ledger.ts).
 *   first look  waits 2 minutes plus 0–10 minutes taken from a stable hash
 *               of the device id (firstLookDelayMs), so practices that open
 *               at 9:00 do not all call at once (OD-66).
 *   catch-up    at start, when the last completed look is over an hour old,
 *               or the latest look was interrupted (or left running by an
 *               app that stopped), the first look takes everything over an
 *               hour old (catchUpAtStart; dueClients' `firstLook`).
 *   refresh     *Refresh from HMRC* on a client file: that client now, at
 *               most once every 5 minutes per client (refreshClient; the
 *               channel is P8.63b's). Read from the ledger, so a second PC
 *               or a restart keeps the limit.
 *   after       a filed VAT row of a connected client is checked again at
 *   filing      07:30 on the next working day after its filing date, an
 *               Income Tax row (MTD update, Self Assessment) 65 minutes after
 *               it was marked filed; then daily until HMRC shows it
 *               received. Past the filing grace (VAT: the end of the second
 *               working day after the local filing date; Income Tax: the end
 *               of the next working day; weekends and England and Wales bank
 *               holidays skipped, shared/domain/bank-holidays.ts) the
 *               deadline planner raises `hmrc_still_open` when the look
 *               works the client's deadlines out (deadline-plan.ts), and the
 *               checks carry on daily for 5 more working days, then stop.
 *               Worked out from the deadlines table (`done_on`, `done_at`),
 *               so nothing is lost at a restart; compliance's filed listener
 *               (registerDeadlineFiledListener, P8.60a) only wakes the
 *               schedule for the first check (noteFiled).
 *   staleness   measured in working days over time the app was open, so a
 *               weekend or a holiday with the PCs off counts for nothing:
 *               the schedule notes the minutes the app is open each London
 *               day in `app_meta` (`hmrc_open_minutes`, the last 60 days).
 *               A fed client is amber when its last good sync is more than 2
 *               such working days old; the run is stale when the last
 *               completed look is more than 1 working day old, today counted
 *               only once the app has been open 2 hours; and more than 10%
 *               of fed clients amber, or a connection needing reconnecting,
 *               is stale too (§29.8).
 *   notices     after every look it starts, a refused one included, the
 *               schedule hands the result and the staleness to
 *               notices.ts's notifyLookEnded() (P8.61, P8.61a): the
 *               run-finished, held, reconnect and stale notifications.
 *
 *   history     the first connection's history (P8.60b): an hourly look
 *               with no client due, and not the first after start, reads
 *               instead the four 366-day fulfilled windows of the VAT
 *               clients not yet given them (service.ts historyCalls), the
 *               lowest priority, at most 50 clients a London day
 *               (historyDue). A client whose history look ended applied,
 *               unchanged or held is not read again.
 *
 *   pay now     after each scheduled look, the Pay now journeys still in
 *               progress (a tab closed before HMRC's ledger caught up) are
 *               read once each as batch calls under the person who
 *               connected (payments-flow.ts checkInProgressJourneys, §26.4;
 *               P8.60c), when the `payments` deps are given.
 *
 *   held        a scheduled look (the first, an hourly one, an after-filing
 *               wake-up) first asks `mayRunNow`; a no holds it, with one line
 *               in the log, and the next hourly look tries again, taking
 *               what the held one would have (the first look stays to come;
 *               the after-filing checks due ride on the hourly look). A look
 *               someone asked for (*Sync every client now*, *Refresh from
 *               HMRC*) never asks. On a Mac ipc/hmrc.ts holds them while the
 *               Mac is offline (P9.75h, M-068); without `mayRunNow` every
 *               look runs, as before.
 */
import { createHash } from 'node:crypto'
import { addDays, dayOfWeek, instantToLondonDate, londonDateTime, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { isEnglandWalesBankHoliday } from '@shared/domain/bank-holidays'
import { filingGraceEnds } from '@shared/domain/deadline-plan'
import type { DeadlineKind } from '@shared/domain/deadlines'
import { vrnForMtd } from '@shared/domain/hmrc/identifiers'
import type { Db } from '../../../db/connection'
import { hold } from '../../../db/gate'
import type { HmrcEnvironment } from '../config'
import { notifyLookEnded } from '../notices'
import { checkInProgressJourneys, type PaymentsFlowDeps } from '../payments-flow'
import { lastAcceptedSyncs, lastCompletedRun, lastGoodSyncs, SYNC_TRIGGERS } from './ledger'
import { dueClients, type LookInput, type LookResult } from './service'

/** The job's name in src/main/jobs.ts. */
export const HMRC_SYNC_JOB = 'integrations.hmrcSync'
/** The id the schedule's filed listener is registered under with compliance. */
export const HMRC_AFTER_FILING_LISTENER = 'integrations.hmrcAfterFiling'

/** The job looks this often. */
export const LOOK_EVERY_MS = 3_600_000
/** The first look after start waits this long… */
export const FIRST_LOOK_BASE_MS = 2 * 60_000
/** …plus up to this much, from the device id (OD-66). */
export const FIRST_LOOK_SPREAD_MS = 10 * 60_000
/** At start, a last completed look older than this makes the first look a catch-up (OD-66). */
export const CATCH_UP_AFTER_MS = 3_600_000
/** *Refresh from HMRC* for one client at most this often. */
export const REFRESH_EVERY_MS = 5 * 60_000
/** A filed VAT row is first checked at this London time on the next working day… */
export const VAT_CHECK_AT = { hour: 7, minute: 30 } as const
/** …an Income Tax row this long after it was marked filed. */
export const INCOME_TAX_CHECK_AFTER_MS = 65 * 60_000
/** The checks carry on daily for this many working days after the filing grace. */
export const AFTER_GRACE_WORKING_DAYS = 5
/** How often the minutes the app is open are noted. */
export const OPEN_NOTE_EVERY_MS = 5 * 60_000
/** The app_meta key holding the minutes open per London day. */
export const OPEN_MINUTES_KEY = 'hmrc_open_minutes'
/** Days of open minutes kept. */
export const OPEN_DAYS_KEPT = 60
/** A fed client is amber when its last good sync is more than this many working days old (§29.8). */
export const CLIENT_AMBER_WORKING_DAYS = 2
/** The run is stale when the last completed look is more than this many working days old… */
export const RUN_STALE_WORKING_DAYS = 1
/** …today counting only once the app has been open this long. */
export const RUN_STALE_OPEN_MINUTES = 120
/** More than this share of fed clients amber is stale too. */
export const AMBER_SHARE = 0.1
/** At most this many clients are given their history a London day (§27.5). */
export const HISTORY_CLIENTS_A_DAY = 50

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/** The kinds HMRC is asked about again after filing, with the service that feeds them. */
const AFTER_FILING: Partial<Record<DeadlineKind, { service: 'MTD-VAT' | 'MTD-IT'; tax: 'vat' | 'income_tax' }>> = {
  vat_return: { service: 'MTD-VAT', tax: 'vat' },
  mtd_update: { service: 'MTD-IT', tax: 'income_tax' },
  self_assessment: { service: 'MTD-IT', tax: 'income_tax' }
}

// ── Working days ────────────────────────────────────────────────────────────

/** Monday to Friday, England and Wales bank holidays left out. */
export function isWorkingDay(date: CivilDate): boolean {
  const d = dayOfWeek(date)
  return d !== 0 && d !== 6 && !isEnglandWalesBankHoliday(date)
}

/** The `n`th working day after `date` (n ≥ 1). */
export function addWorkingDays(date: CivilDate, n: number): CivilDate {
  let d = date
  for (let k = 0; k < n; ) {
    d = addDays(d, 1)
    if (isWorkingDay(d)) k += 1
  }
  return d
}

/** The instant a London wall-clock time falls on that day (London is UTC or UTC+1). */
export function londonInstant(date: CivilDate, hour: number, minute = 0): Date {
  const guess = Date.parse(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`)
  return new Date(londonDateTime(guess).hour === hour ? guess : guess - HOUR_MS)
}

/** The instant a London day ends (the next day's start). */
const londonDayEnd = (date: CivilDate): number => londonInstant(addDays(date, 1), 0).getTime()

// ── The first look ──────────────────────────────────────────────────────────

/** 2 minutes plus 0–10 minutes, the same every start on one device (OD-66). */
export function firstLookDelayMs(deviceId: string): number {
  const n = createHash('sha256').update(deviceId).digest().readUInt32BE(0)
  return FIRST_LOOK_BASE_MS + (n % (FIRST_LOOK_SPREAD_MS / 1000 + 1)) * 1000
}

/** Whether the first look after start takes everything over an hour old: the last completed look is over an hour old (or none), or the latest look was interrupted or left running. A plan held for another trigger is not a look (P8.61e). */
export function catchUpAtStart(db: Db, environment: HmrcEnvironment, now: Date): boolean {
  const latest = db
    .prepare(`SELECT outcome FROM hmrc_sync_runs WHERE environment = ? AND trigger_kind IN (${SYNC_TRIGGERS.map(() => '?').join(', ')}) ORDER BY started_at DESC, id DESC LIMIT 1`)
    .get(environment, ...SYNC_TRIGGERS) as { outcome: string } | undefined
  if (latest && (latest.outcome === 'interrupted' || latest.outcome === 'running')) return true
  const done = lastCompletedRun(db, environment)
  if (!done) return true
  return now.getTime() - Date.parse(done.finishedAt ?? done.startedAt) > CATCH_UP_AFTER_MS
}

// ── After filing ────────────────────────────────────────────────────────────

/** A filed row's checks: the first, then daily, until the end of the last day. */
export interface AfterFilingWindow {
  firstCheck: Date
  graceEnds: CivilDate
  /** The checks stop at the end of this London day. */
  lastDay: CivilDate
}

/** The checks for a row of `kind` filed on `filedOn` (the local filing date) and marked filed at `markedAt`; null for a kind HMRC is not asked about. */
export function afterFilingWindow(kind: DeadlineKind, filedOn: CivilDate, markedAt: Date): AfterFilingWindow | null {
  const what = AFTER_FILING[kind]
  if (!what) return null
  const graceEnds = what.tax === 'vat' ? filingGraceEnds(filedOn) : addWorkingDays(filedOn, 1)
  const firstCheck = what.tax === 'vat' ? londonInstant(addWorkingDays(filedOn, 1), VAT_CHECK_AT.hour, VAT_CHECK_AT.minute) : new Date(markedAt.getTime() + INCOME_TAX_CHECK_AFTER_MS)
  return { firstCheck, graceEnds, lastDay: addWorkingDays(graceEnds, AFTER_GRACE_WORKING_DAYS) }
}

/** The latest check of the window at or before `now`, or null before the first and after the last day. */
export function latestCheck(w: AfterFilingWindow, now: Date): Date | null {
  const t = now.getTime()
  const first = w.firstCheck.getTime()
  if (t < first || t >= londonDayEnd(w.lastDay)) return null
  return new Date(first + Math.floor((t - first) / DAY_MS) * DAY_MS)
}

/** Whether HMRC is past the filing grace for a row filed on `filedOn`: from the day after the grace ends. */
export function pastFilingGrace(kind: DeadlineKind, filedOn: CivilDate, today: CivilDate): boolean {
  const w = afterFilingWindow(kind, filedOn, new Date(Date.parse(`${filedOn}T12:00:00Z`)))
  return w !== null && today > w.graceEnds
}

/** How far a business's Income Tax quarter may end from an `mtd_update` row's period end and be in its slot (shared/domain/deadlines.ts, itsaQuarterSlots). */
const ITSA_SLOT_DAYS = 10

/** A quarterly obligation of the row's client, in the environment, still listed by HMRC, ending in the row's slot. */
const quarterInSlot = (q: string): string =>
  `${q}.environment = :env AND ${q}.client_id = d.client_id AND ${q}.kind = 'quarterly' AND ${q}.gone_since IS NULL
     AND abs(julianday(${q}.period_end) - julianday(d.period_end)) <= ${ITSA_SLOT_DAYS}`

/**
 * The clients an after-filing check makes due now: a row of a kind HMRC is
 * asked about, filed for a client authorised for its service in the
 * environment, that HMRC does not yet show received, whose latest check has
 * passed with no good sync of the client since. Received means, for VAT, a
 * fulfilled obligation ending on its period end; for an MTD update, every
 * business's quarter in its slot fulfilled (at least one listed); for Self
 * Assessment, the tax year's tax return obligation fulfilled (P8.81a).
 */
export function afterFilingDue(db: Db, environment: HmrcEnvironment, now: Date): number[] {
  const since = addDays(todayInLondon(now), -31)
  const rows = db
    .prepare(
      `SELECT d.client_id AS clientId, d.kind, d.period_end AS periodEnd, d.done_on AS doneOn, d.done_at AS doneAt,
         CASE d.kind
           WHEN 'vat_return' THEN EXISTS (SELECT 1 FROM vat_obligations o WHERE o.environment = :env AND o.client_id = d.client_id AND o.period_end = d.period_end AND o.status = 'fulfilled')
           -- An MTD update's slot: every business's quarter ending within ${ITSA_SLOT_DAYS} days of the row's end, at least one of them, each fulfilled.
           WHEN 'mtd_update' THEN EXISTS (SELECT 1 FROM itsa_obligations q WHERE ${quarterInSlot('q')})
             AND NOT EXISTS (SELECT 1 FROM itsa_obligations q WHERE ${quarterInSlot('q')} AND q.status <> 'fulfilled')
           -- The tax year's tax return.
           ELSE EXISTS (SELECT 1 FROM itsa_obligations t WHERE t.environment = :env AND t.client_id = d.client_id AND t.kind = 'tax_return' AND t.tax_year = d.tax_year
             AND t.gone_since IS NULL AND t.status = 'fulfilled')
         END AS received,
         (SELECT group_concat(r.service) FROM hmrc_relationships r WHERE r.environment = :env AND r.client_id = d.client_id AND r.state = 'ok') AS services
       FROM deadlines d
       WHERE d.status = 'filed' AND d.kind IN ('vat_return', 'mtd_update', 'self_assessment') AND d.done_on >= :since AND d.done_at IS NOT NULL
       ORDER BY d.client_id, d.id`
    )
    .all({ env: environment, since }) as Array<{
    clientId: number
    kind: DeadlineKind
    periodEnd: CivilDate
    doneOn: CivilDate
    doneAt: string
    received: number
    services: string | null
  }>
  if (rows.length === 0) return []
  const good = { 'MTD-VAT': lastGoodSyncs(db, environment, 'MTD-VAT'), 'MTD-IT': lastGoodSyncs(db, environment, 'MTD-IT') }
  const out = new Set<number>()
  for (const r of rows) {
    const what = AFTER_FILING[r.kind]
    if (!what || r.received || !(r.services ?? '').split(',').includes(what.service)) continue
    const w = afterFilingWindow(r.kind, r.doneOn, new Date(r.doneAt))
    const check = w && latestCheck(w, now)
    if (!check) continue
    const last = good[what.service].get(r.clientId)
    if (last === undefined || Date.parse(last) < check.getTime()) out.add(r.clientId)
  }
  return [...out]
}

/** When the next after-filing check of a row closed now falls due; null when it is not one HMRC is asked about. */
export function firstCheckFor(kind: DeadlineKind, doneOn: CivilDate | null, now: Date): Date | null {
  if (!doneOn) return null
  return afterFilingWindow(kind, doneOn, now)?.firstCheck ?? null
}

// ── The first connection's history (P8.60b) ─────────────────────────────────

/**
 * The VAT clients to be given their history in a look now, lowest priority:
 * authorised for VAT under a connected account, with a valid VAT number and
 * a good sync behind them, whose history look has not yet ended applied,
 * unchanged or held; in client order, at most 50 a London day (history
 * looks started today counted).
 */
export function historyDue(db: Db, environment: HmrcEnvironment, now: Date): number[] {
  const today = todayInLondon(now)
  const backfills = db
    .prepare(
      `SELECT r.client_id AS clientId, r.outcome, s.started_at AS at FROM hmrc_sync_client_results r JOIN hmrc_sync_runs s ON s.id = r.run_id
       WHERE r.environment = ? AND r.service = 'MTD-VAT' AND s.trigger_kind = 'backfill'`
    )
    .all(environment) as Array<{ clientId: number; outcome: string; at: string }>
  const done = new Set(backfills.filter((b) => b.outcome === 'applied' || b.outcome === 'unchanged' || b.outcome === 'held').map((b) => b.clientId))
  const room = HISTORY_CLIENTS_A_DAY - new Set(backfills.filter((b) => instantToLondonDate(b.at) === today).map((b) => b.clientId)).size
  if (room <= 0) return []
  const rows = db
    .prepare(
      `SELECT DISTINCT r.client_id AS clientId, c.vat_number AS vatNumber
       FROM hmrc_relationships r JOIN hmrc_connections k ON k.id = r.connection_id JOIN clients c ON c.id = r.client_id
       WHERE r.environment = ? AND r.service = 'MTD-VAT' AND r.state = 'ok' AND k.status = 'connected' AND k.environment = r.environment
       ORDER BY r.client_id`
    )
    .all(environment) as Array<{ clientId: number; vatNumber: string | null }>
  const good = lastGoodSyncs(db, environment, 'MTD-VAT')
  return rows
    .filter((r) => !done.has(r.clientId) && good.has(r.clientId) && vrnForMtd(r.vatNumber).ok)
    .slice(0, room)
    .map((r) => r.clientId)
}

// ── Time the app was open ───────────────────────────────────────────────────

/** The minutes the app was open on each London day kept. */
export function openMinutes(db: Db): Record<CivilDate, number> {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(OPEN_MINUTES_KEY) as { value: string } | undefined
  if (!row) return {}
  try {
    const v = JSON.parse(row.value) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: Record<CivilDate, number> = {}
    for (const [k, n] of Object.entries(v)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof n === 'number' && Number.isFinite(n) && n > 0) out[k] = n
    return out
  } catch {
    return {}
  }
}

/** Adds the time from `from` to `to` to the minutes open, split across London days; days over 60 old are dropped. */
export function noteOpen(db: Db, from: Date, to: Date): void {
  if (to.getTime() <= from.getTime()) return
  const days = openMinutes(db)
  let t = from.getTime()
  const end = to.getTime()
  while (t < end) {
    const day = instantToLondonDate(t)
    const stop = Math.min(end, londonDayEnd(day))
    days[day] = Math.min(24 * 60, (days[day] ?? 0) + (stop - t) / 60_000)
    t = stop
  }
  const oldest = addDays(todayInLondon(to), -OPEN_DAYS_KEPT)
  const kept = Object.fromEntries(
    Object.entries(days)
      .filter(([d]) => d >= oldest)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([d, n]) => [d, Math.round(n * 100) / 100])
  )
  const at = to.toISOString()
  db.prepare(
    `INSERT INTO app_meta (key, value, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(OPEN_MINUTES_KEY, JSON.stringify(kept), at, at)
}

/**
 * The working days after the London day of `since`, up to today, on which the
 * app was open; today counts once it has been open `todayMinutes` (any time
 * open when left out).
 */
export function openWorkingDaysSince(db: Db, since: Date | string, now: Date, o: { todayMinutes?: number } = {}): number {
  const days = openMinutes(db)
  const today = todayInLondon(now)
  let n = 0
  for (let d = addDays(instantToLondonDate(since), 1); d <= today; d = addDays(d, 1)) {
    if (!isWorkingDay(d)) continue
    const open = days[d] ?? 0
    if (d === today ? open > 0 && open >= (o.todayMinutes ?? 0) : open > 0) n += 1
  }
  return n
}

// ── Staleness (§29.8) ───────────────────────────────────────────────────────

export interface Staleness {
  /** When the last completed look started, or null when none has. */
  lastCompletedAt: string | null
  /** Working days the app was open since then (since the first connection when none has). */
  runWorkingDays: number
  runStale: boolean
  /** Clients authorised for VAT under a connected account, with a valid VAT number. */
  fed: number
  /** Of them, those whose last good sync is more than 2 such working days old. */
  amber: number[]
  manyAmber: boolean
  needsReconnect: boolean
  /** Any of the three: what `hmrc.stale` is sent for (P8.61). */
  stale: boolean
}

/** How stale the sync is, in working days over time the app was open (§29.8). */
export function staleness(db: Db, environment: HmrcEnvironment, now: Date): Staleness {
  const connections = db.prepare('SELECT status, granted_at AS grantedAt FROM hmrc_connections WHERE environment = ?').all(environment) as Array<{
    status: string
    grantedAt: string
  }>
  const needsReconnect = connections.some((c) => c.status === 'needs_reconnect')
  const connected = connections.filter((c) => c.status === 'connected')
  const done = lastCompletedRun(db, environment)
  const lastCompletedAt = done?.startedAt ?? null
  const from = lastCompletedAt ?? connected.map((c) => c.grantedAt).sort()[0] ?? null
  const runWorkingDays = from === null ? 0 : openWorkingDaysSince(db, from, now, { todayMinutes: RUN_STALE_OPEN_MINUTES })
  const runStale = connected.length > 0 && runWorkingDays > RUN_STALE_WORKING_DAYS
  const rows = db
    .prepare(
      `SELECT r.client_id AS clientId, c.vat_number AS vatNumber, min(r.state_since) AS since
       FROM hmrc_relationships r JOIN hmrc_connections k ON k.id = r.connection_id JOIN clients c ON c.id = r.client_id
       WHERE r.environment = ? AND r.service = 'MTD-VAT' AND r.state = 'ok' AND k.status = 'connected' AND k.environment = r.environment
       GROUP BY r.client_id ORDER BY r.client_id`
    )
    .all(environment) as Array<{ clientId: number; vatNumber: string | null; since: string }>
  // A held look accepted nothing, so a client's amber counts from its last accepted sync (P8.60d).
  const good = lastAcceptedSyncs(db, environment, 'MTD-VAT')
  const fed = rows.filter((r) => vrnForMtd(r.vatNumber).ok)
  const amber = fed.filter((r) => openWorkingDaysSince(db, good.get(r.clientId) ?? r.since, now) > CLIENT_AMBER_WORKING_DAYS).map((r) => r.clientId)
  const manyAmber = fed.length > 0 && amber.length > AMBER_SHARE * fed.length
  return {
    lastCompletedAt,
    runWorkingDays,
    runStale,
    fed: fed.length,
    amber,
    manyAmber,
    needsReconnect,
    stale: runStale || manyAmber || needsReconnect
  }
}

// ── The schedule ────────────────────────────────────────────────────────────

/** *Refresh from HMRC* asked for again within 5 minutes. */
export class HmrcRefreshTooSoon extends Error {
  readonly retryAt: Date
  constructor(retryAt: Date) {
    super(`This client was refreshed from HMRC less than 5 minutes ago. Try again after ${londonDateTime(retryAt).hour.toString().padStart(2, '0')}:${londonDateTime(retryAt).minute.toString().padStart(2, '0')}.`)
    this.name = 'HmrcRefreshTooSoon'
    this.retryAt = retryAt
  }
}

/** When *Refresh from HMRC* last ran for the client (a look started by it that reached the client), or null. */
export function lastRefresh(db: Db, environment: HmrcEnvironment, clientId: number): string | null {
  const r = db
    .prepare(
      `SELECT max(s.started_at) AS at FROM hmrc_sync_client_results r JOIN hmrc_sync_runs s ON s.id = r.run_id
       WHERE r.environment = ? AND r.client_id = ? AND s.trigger_kind = 'manual_client'`
    )
    .get(environment, clientId) as { at: string | null }
  return r.at
}

export interface Timer {
  stop(): void
}

export interface ScheduleDeps {
  /** The database the looks read and write. */
  db: () => Db
  /** The active HMRC environment (settings.ts currentEnvironment). */
  environment: (db: Db) => HmrcEnvironment
  /** One look (service.ts runLook with its deps). */
  look: (db: Db, environment: HmrcEnvironment, input: LookInput) => Promise<LookResult>
  /** The Pay now hand-off's deps (payments-flow.ts): each hourly look also reads the journeys left in progress (P8.60c). */
  payments?: (db: Db, environment: HmrcEnvironment) => PaymentsFlowDeps
  /** The device id the first look's wait is taken from (the platform's, as in the fraud headers). */
  deviceId: () => string
  /** The licence gate: while read-only nothing is noted or looked at. */
  readOnly?: () => boolean
  /**
   * Whether a scheduled look may run now (P9.75h): false holds it, logged,
   * until the next hourly look; a throw counts as yes. Never asked for a look
   * someone started. Left out, every look runs, as before.
   */
  mayRunNow?: () => boolean
  now?: () => Date
  /** setTimeout, unref'd. */
  after?: (fn: () => void, ms: number) => Timer
  /** setInterval, unref'd. */
  every?: (fn: () => void, ms: number) => Timer
  log?: { warn(message: string, detail?: unknown): void; error(message: string, detail?: unknown): void }
}

const timeout = (fn: () => void, ms: number): Timer => {
  const t = setTimeout(fn, Math.max(0, ms))
  t.unref?.()
  return { stop: () => clearTimeout(t) }
}

const interval = (fn: () => void, ms: number): Timer => {
  const t = setInterval(fn, ms)
  t.unref?.()
  return { stop: () => clearInterval(t) }
}

/** The HMRC sync's schedule: the hourly look, the first look and its catch-up, after-filing wake-ups, refreshes and the time open. */
export class HmrcSyncSchedule {
  private readonly now: () => Date
  private readonly after: (fn: () => void, ms: number) => Timer
  private readonly every: (fn: () => void, ms: number) => Timer
  private timers: Timer[] = []
  private wakes = new Map<number, Timer>()
  private busy = false
  private started = false
  private firstDone = false
  private catchUp = false
  private openSince: Date | null = null

  constructor(private readonly deps: ScheduleDeps) {
    this.now = deps.now ?? (() => new Date())
    this.after = deps.after ?? timeout
    this.every = deps.every ?? interval
  }

  /** Arms the first look and the hourly ones, and starts noting the time open. */
  start(): void {
    if (this.started) return
    this.started = true
    this.firstDone = false
    let wait = FIRST_LOOK_BASE_MS
    try {
      wait = firstLookDelayMs(this.deps.deviceId())
    } catch (err) {
      this.deps.log?.warn('The device id couldn’t be read; the first look at HMRC waits the base time.', err)
    }
    try {
      const db = this.deps.db()
      this.catchUp = catchUpAtStart(db, this.deps.environment(db), this.now())
    } catch (err) {
      this.catchUp = true
      this.deps.log?.warn('The HMRC sync ledger couldn’t be read at start; the first look catches up.', err)
    }
    this.openSince = this.now()
    this.timers.push(
      this.after(() => {
        void this.tick()
        this.timers.push(this.every(() => void this.tick(), LOOK_EVERY_MS))
      }, wait),
      this.every(() => this.noteOpenNow(), OPEN_NOTE_EVERY_MS)
    )
  }

  /** Stops every timer, noting the time open up to now. */
  stop(): void {
    this.noteOpenNow()
    for (const t of this.timers) t.stop()
    for (const t of this.wakes.values()) t.stop()
    this.timers = []
    this.wakes.clear()
    this.started = false
    this.openSince = null
  }

  /** Whether the first look after start is still to come. */
  get firstLookPending(): boolean {
    return !this.firstDone
  }

  /** Whether the first look after start is a catch-up (catchUpAtStart, read at start). */
  get catchingUp(): boolean {
    return this.catchUp
  }

  private noteOpenNow(): void {
    if (this.openSince === null || this.deps.readOnly?.()) return
    const at = this.now()
    try {
      noteOpen(this.deps.db(), this.openSince, at)
      this.openSince = at
    } catch (err) {
      this.deps.log?.warn('The time the app was open couldn’t be noted; it is tried again.', err)
    }
  }

  /**
   * Runs one look unless one is running; never throws. The look holds the
   * database (07 §53.11) from before its first read until after its notices,
   * a refused or failed look included, so a close never cuts a token refresh in half.
   */
  private async run(input: (db: Db, environment: HmrcEnvironment) => LookInput | null): Promise<LookResult | null> {
    if (this.busy) return null
    this.busy = true
    const release = hold(`${HMRC_SYNC_JOB}.look`)
    try {
      if (this.deps.readOnly?.()) return null
      const db = this.deps.db()
      const environment = this.deps.environment(db)
      const i = input(db, environment)
      if (i === null) return null
      const r = await this.deps.look(db, environment, i)
      this.tell(db, environment, r)
      return r
    } catch (err) {
      this.deps.log?.error('The look at HMRC failed; it runs again at its next time.', err)
      return null
    } finally {
      this.busy = false
      release()
    }
  }

  /** After a look, a refused one included: the sync's notices (notices.ts notifyLookEnded, P8.61a); a failure is logged, never the look's. */
  private tell(db: Db, environment: HmrcEnvironment, r: LookResult): void {
    if (this.deps.readOnly?.()) return
    try {
      const now = this.now()
      notifyLookEnded(db, environment, r.runId, staleness(db, environment, now), now)
    } catch (err) {
      this.deps.log?.warn('The HMRC sync’s notifications couldn’t be sent; they are tried again after the next look.', err)
    }
  }

  /**
   * Whether a scheduled look waits (P9.75h): `mayRunNow` said no. One line in
   * the log, nothing held or read; the next hourly look tries again. Without
   * `mayRunNow`, or when it throws, the look goes ahead.
   */
  private held(): boolean {
    let may = true
    try {
      may = this.deps.mayRunNow?.() ?? true
    } catch {
      may = true
    }
    if (may) return false
    this.deps.log?.warn('The scheduled look at HMRC is held while offline; the next one tries again.')
    return true
  }

  /** One scheduled look: the first after start (a catch-up when catchUpAtStart said so), or an hourly one, with the after-filing checks due; none while held (P9.75h). */
  async tick(): Promise<LookResult | null> {
    this.noteOpenNow()
    if (this.held()) return null
    const first = !this.firstDone
    const r = await this.run((db, environment) => {
      const now = this.now()
      const due = afterFilingDue(db, environment, now)
      if (first) return { trigger: 'startup', firstLook: this.catchUp, due }
      // Nothing else due: the lowest priority, the first connection's history (P8.60b).
      if (dueClients(db, environment, now, { due }).length === 0) {
        const history = historyDue(db, environment, now)
        if (history.length > 0) return { trigger: 'backfill', only: history }
      }
      return { trigger: 'daily', due }
    })
    if (first && r !== null) this.firstDone = true
    await this.lookAtJourneys()
    return r
  }

  /** Pay now journeys left in progress (a tab closed before HMRC's ledger caught up): read once each, under the person who connected, inside a hold of the database (07 §53.11); never throws. */
  private async lookAtJourneys(): Promise<void> {
    const payments = this.deps.payments
    if (!payments || this.busy || this.deps.readOnly?.()) return
    this.busy = true
    const release = hold(`${HMRC_SYNC_JOB}.journeys`)
    try {
      const db = this.deps.db()
      await checkInProgressJourneys(payments(db, this.deps.environment(db)))
    } catch (err) {
      this.deps.log?.warn('The Pay now journeys in progress couldn’t be read from HMRC; they are read again at the next look.', err)
    } finally {
      this.busy = false
      release()
    }
  }

  /** A look for the after-filing checks due now (a wake-up); nothing when none is, or while held (P9.75h: the next hourly look takes them). */
  async afterFiling(): Promise<LookResult | null> {
    if (this.held()) return null
    return this.run((db, environment) => {
      const due = afterFilingDue(db, environment, this.now())
      return due.length === 0 ? null : { trigger: 'after_filing', due, only: due }
    })
  }

  /** Compliance's filed listener: wakes the schedule for the row's first check, when HMRC is asked about it. */
  noteFiled(closed: { id: number; kind: DeadlineKind; status: string; doneOn: CivilDate | null }, now: Date): Date | null {
    if (closed.status !== 'filed') return null
    const at = firstCheckFor(closed.kind, closed.doneOn, now)
    if (at === null || !this.started) return at
    this.wakes.get(closed.id)?.stop()
    this.wakes.set(
      closed.id,
      this.after(
        () => {
          this.wakes.delete(closed.id)
          void this.afterFiling()
        },
        at.getTime() - this.now().getTime()
      )
    )
    return at
  }

  /** *Refresh from HMRC* for one client: now, at most once every 5 minutes (HmrcRefreshTooSoon otherwise); null when a look is already running. */
  async refreshClient(clientId: number): Promise<LookResult | null> {
    const db = this.deps.db()
    const environment = this.deps.environment(db)
    const last = lastRefresh(db, environment, clientId)
    const now = this.now().getTime()
    if (last !== null && now - Date.parse(last) < REFRESH_EVERY_MS) throw new HmrcRefreshTooSoon(new Date(Date.parse(last) + REFRESH_EVERY_MS))
    return this.run(() => ({ trigger: 'manual_client', only: [clientId] }))
  }

  /** *Sync every client now*: everything due, now; null when a look is already running. */
  async syncNow(): Promise<LookResult | null> {
    return this.run((db, environment) => ({ trigger: 'manual_all', due: afterFilingDue(db, environment, this.now()) }))
  }
}
