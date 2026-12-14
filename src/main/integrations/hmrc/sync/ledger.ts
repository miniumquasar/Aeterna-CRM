/**
 * The HMRC sync's run ledger (07 §27.1, §27.2 rows 1221 and 1222, §27.5,
 * §28 "the app quits mid-run" and "two PCs sync one database"; OD-44;
 * C10.8, P8.58).
 *
 *   start       openRun() writes the look's `hmrc_sync_runs` row as
 *               `running` before the first call. In the same transaction it
 *               marks every run of the environment still `running` whose
 *               heartbeat is older than STALE_HEARTBEAT_MS `interrupted`
 *               (the app quit mid-run; not reported as a problem), and it
 *               refuses, writing nothing, while another run of the
 *               environment is `running` with a fresh heartbeat: a second
 *               instance on the same database never starts a second look.
 *   heartbeat   beat() moves the heartbeat on (every HEARTBEAT_MS while the
 *               look runs); it is one short statement, never a transaction
 *               held across an `await`.
 *   finish      closeRun() is called from the service's `finally`: the
 *               outcome (`completed`, `stopped` with why, `interrupted`,
 *               `held`), the totals and the finish time.
 *   per client  writeClientResult() writes one `hmrc_sync_client_results`
 *               row: the outcome, HMRC's error code, the calls, the
 *               obligations seen, the counts and the diff (kind, period
 *               end, change, due and status before and after; never a
 *               period key).
 *   held plan   recordHeldPlan() writes a plan the circuit breaker held for a
 *               trigger that is not the sync (§27.1: "recorded in the ledger
 *               with its trigger"; P8.61b): one run, already `held` and
 *               finished, and its one client result, the steps in words.
 *   reading     lastGoodSync() is a client's last look with a usable answer
 *               (applied, unchanged, held or shadow; a held plan of another
 *               trigger is not a look), callsToday() the batch
 *               calls made for a client today in London (the first
 *               connection's history, `backfill`, is not counted), and
 *               lastCompletedRun() the catch-up at start's question.
 *
 * Nothing here calls HMRC or touches deadlines.
 */
import { instantToLondonDate, todayInLondon } from '@shared/domain/dates'
import { DEADLINE_RULES_VERSION } from '@shared/domain/deadlines'
import type { Db } from '../../../db/connection'
import type { HmrcSyncRunsRow } from '../../../db/schema.generated'
import type { HeldDeadlinePlan } from '../../../records/compliance'
import type { HmrcEnvironment } from '../config'
import { PARSER_VERSION, type HmrcService } from './store'

/** How often a running look moves its heartbeat on. */
export const HEARTBEAT_MS = 30_000
/** A `running` look whose heartbeat is older than this was left by an app that stopped: it is marked interrupted. */
export const STALE_HEARTBEAT_MS = 3 * HEARTBEAT_MS

/** What started a look (the ledger's trigger_kind values for the sync). */
export type SyncTrigger = 'startup' | 'daily' | 'manual_all' | 'manual_client' | 'after_filing' | 'reconnect' | 'backfill'
/** Every trigger of the sync's own looks (the ledger's other triggers are held plans'). */
export const SYNC_TRIGGERS: readonly SyncTrigger[] = ['startup', 'daily', 'manual_all', 'manual_client', 'after_filing', 'reconnect', 'backfill']
/** What else ran the deadline rules when the breaker held a plan (§27.1); such a run is always `held`. */
export type HeldPlanTrigger = HeldDeadlinePlan['trigger']
const SYNC_TRIGGER_SQL = SYNC_TRIGGERS.map((t) => `'${t}'`).join(', ')
export type RunOutcome = 'completed' | 'stopped' | 'interrupted' | 'held' | 'shadow'
export type StopReason = 'read_only' | 'lease_lost' | 'resumed' | 'call_limit' | 'time_limit' | 'needs_reconnect' | 'health_gate' | 'error'
export type ClientOutcome = 'unchanged' | 'applied' | 'held' | 'shadow' | 'failed' | 'stopped'

/** What a plan did to deadlines, as the ledger counts it. */
export interface StepCounts {
  added: number
  closed: number
  moved: number
  reversioned: number
  superseded: number
  removed: number
  flagged: number
  held: number
}

export const noSteps = (): StepCounts => ({
  added: 0,
  closed: 0,
  moved: 0,
  reversioned: 0,
  superseded: 0,
  removed: 0,
  flagged: 0,
  held: 0
})

/** One planned step, named by kind and period end; never a period key. */
export interface DiffEntry {
  kind: string
  periodEnd: string
  change: 'added' | 'closed' | 'moved' | 'reversioned' | 'superseded' | 'removed' | 'held'
  dueBefore: string | null
  dueAfter: string | null
  statusBefore: string | null
  statusAfter: string | null
}

export interface RunTotals extends StepCounts {
  clientsDue: number
  clientsDone: number
  calls: number
  throttled: number
  serverErrors: number
}

export const noTotals = (): RunTotals => ({
  ...noSteps(),
  clientsDue: 0,
  clientsDone: 0,
  calls: 0,
  throttled: 0,
  serverErrors: 0
})

export interface OpenRunInput {
  environment: HmrcEnvironment
  trigger: SyncTrigger
  pcName: string
  appVersion: string
  now: Date
}

/** Marks the environment's stale `running` looks interrupted; returns how many. */
export function markStaleRuns(db: Db, environment: HmrcEnvironment, now: Date): number {
  const cutoff = new Date(now.getTime() - STALE_HEARTBEAT_MS).toISOString()
  return db
    .prepare(`UPDATE hmrc_sync_runs SET outcome = 'interrupted', finished_at = heartbeat_at WHERE environment = ? AND outcome = 'running' AND heartbeat_at < ?`)
    .run(environment, cutoff).changes
}

/**
 * Starts a look: stale runs are marked interrupted, and the new run is
 * written `running`. Null, with nothing written, while another look of the
 * environment is running with a fresh heartbeat.
 */
export function openRun(db: Db, i: OpenRunInput): { runId: number; interrupted: number } | null {
  return db.transaction(() => {
    const interrupted = markStaleRuns(db, i.environment, i.now)
    const busy = db.prepare(`SELECT 1 FROM hmrc_sync_runs WHERE environment = ? AND outcome = 'running'`).get(i.environment)
    if (busy) return null
    const at = i.now.toISOString()
    const r = db
      .prepare(
        `INSERT INTO hmrc_sync_runs (environment, trigger_kind, pc_name, started_at, heartbeat_at, outcome, rules_version, parser_version, app_version)
         VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)`
      )
      .run(i.environment, i.trigger, i.pcName.slice(0, 255) || 'this PC', at, at, DEADLINE_RULES_VERSION, PARSER_VERSION, i.appVersion || '0.0.0')
    return { runId: Number(r.lastInsertRowid), interrupted }
  })()
}

/** Moves a running look's heartbeat on; false when the run is no longer running (another start marked it interrupted). */
export function beat(db: Db, runId: number, now: Date): boolean {
  return db.prepare(`UPDATE hmrc_sync_runs SET heartbeat_at = max(heartbeat_at, ?) WHERE id = ? AND outcome = 'running'`).run(now.toISOString(), runId).changes === 1
}

/** Finishes a look. A run another start has already marked interrupted keeps that outcome, with the totals. */
export function closeRun(db: Db, runId: number, f: { outcome: RunOutcome; stopReason?: StopReason | null; totals: RunTotals }, now: Date): void {
  const t = f.totals
  const at = now.toISOString()
  db.prepare(
    `UPDATE hmrc_sync_runs SET
       outcome = CASE WHEN outcome = 'running' THEN @outcome ELSE outcome END,
       stop_reason = CASE WHEN outcome = 'running' THEN @reason ELSE stop_reason END,
       finished_at = CASE WHEN outcome = 'running' THEN max(started_at, @at) ELSE finished_at END,
       heartbeat_at = CASE WHEN outcome = 'running' THEN max(heartbeat_at, @at) ELSE heartbeat_at END,
       clients_due = @due, clients_done = @done, calls = @calls, throttled = @throttled, server_errors = @serverErrors,
       added = @added, closed = @closed, moved = @moved, reversioned = @reversioned, superseded = @superseded, removed = @removed, flagged = @flagged, held = @held
     WHERE id = @id`
  ).run({
    id: runId,
    outcome: f.outcome,
    reason: f.outcome === 'stopped' ? (f.stopReason ?? 'error') : null,
    at,
    due: t.clientsDue,
    done: Math.min(t.clientsDone, t.clientsDue),
    calls: t.calls,
    throttled: t.throttled,
    serverErrors: t.serverErrors,
    added: t.added,
    closed: t.closed,
    moved: t.moved,
    reversioned: t.reversioned,
    superseded: t.superseded,
    removed: t.removed,
    flagged: t.flagged,
    held: t.held
  })
}

export interface ClientResultInput {
  runId: number
  environment: HmrcEnvironment
  clientId: number
  service: HmrcService
  outcome: ClientOutcome
  errorCode?: string | null
  calls: number
  obligationsSeen: number
  counts?: StepCounts
  /** The steps; a held plan of another trigger gives them in words (HeldStepEntry). */
  diff?: readonly (DiffEntry | HeldStepEntry)[]
}

/** Writes (or replaces) one client's result row for a look. */
export function writeClientResult(db: Db, r: ClientResultInput): void {
  const c = r.outcome === 'unchanged' || r.outcome === 'failed' || r.outcome === 'stopped' ? noSteps() : (r.counts ?? noSteps())
  const diff = r.outcome === 'unchanged' ? [] : (r.diff ?? [])
  const code = r.errorCode ?? (r.outcome === 'failed' ? 'FAILED' : null)
  db.prepare(
    `INSERT INTO hmrc_sync_client_results (run_id, environment, client_id, service, outcome, error_code, calls, obligations_seen, added, closed, moved, reversioned, superseded, removed, flagged, held, diff)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (run_id, client_id, service) DO UPDATE SET outcome = excluded.outcome, error_code = excluded.error_code, calls = excluded.calls,
       obligations_seen = excluded.obligations_seen, added = excluded.added, closed = excluded.closed, moved = excluded.moved, reversioned = excluded.reversioned,
       superseded = excluded.superseded, removed = excluded.removed, flagged = excluded.flagged, held = excluded.held, diff = excluded.diff`
  ).run(
    r.runId,
    r.environment,
    r.clientId,
    r.service,
    r.outcome,
    code === null ? null : code.slice(0, 100),
    r.calls,
    r.obligationsSeen,
    c.added,
    c.closed,
    c.moved,
    c.reversioned,
    c.superseded,
    c.removed,
    c.flagged,
    c.held,
    JSON.stringify(diff)
  )
}

// ── A plan held by another trigger (§27.1) ──────────────────────────────────

/** One held step of a plan another trigger ran, in the words compliance gives it (never a period key). */
export interface HeldStepEntry {
  change: 'held'
  step: string
}

export interface HeldPlanInput {
  environment: HmrcEnvironment
  plan: HeldDeadlinePlan
  pcName: string
  appVersion: string
}

/**
 * Records a plan the circuit breaker held for a trigger that is not the
 * sync (07 §27.1, §27.2 row 1221; P8.61b): one `hmrc_sync_runs` row with the
 * plan's trigger, `held`, started and finished at `now`, one client due and
 * done, `held` the plan's count and every other count 0, with the current
 * rules, parser and app versions; and one `hmrc_sync_client_results` row per service whose steps it held
 * (P8.80b: `MTD-VAT` or `MTD-IT`, `held`, no calls, that service's steps in words as its diff and their count). Called inside
 * compliance's transaction; writes nothing else. Returns the run's id.
 */
export function recordHeldPlan(db: Db, i: HeldPlanInput, now: Date): number {
  const held = Math.max(0, Math.trunc(i.plan.held))
  const at = now.toISOString()
  return db.transaction(() => {
    const r = db
      .prepare(
        `INSERT INTO hmrc_sync_runs (environment, trigger_kind, pc_name, started_at, heartbeat_at, finished_at, outcome, clients_due, clients_done, held,
           rules_version, parser_version, app_version)
         VALUES (?, ?, ?, ?, ?, ?, 'held', 1, 1, ?, ?, ?, ?)`
      )
      .run(i.environment, i.plan.trigger, i.pcName.slice(0, 255) || 'this PC', at, at, at, held, DEADLINE_RULES_VERSION, PARSER_VERSION, i.appVersion || '0.0.0')
    const runId = Number(r.lastInsertRowid)
    // One result per service whose steps were held (07 §27.2 row 1222); a plan naming none is VAT's, as before P8.80b.
    const services = i.plan.services.filter((s) => s.steps.length)
    const groups = services.length ? services : [{ service: 'MTD-VAT' as const, steps: i.plan.steps }]
    for (const g of groups) {
      const diff: HeldStepEntry[] = g.steps.map((step) => ({ change: 'held', step }))
      writeClientResult(db, {
        runId,
        environment: i.environment,
        clientId: i.plan.clientId,
        service: g.service,
        outcome: 'held',
        calls: 0,
        obligationsSeen: 0,
        counts: { ...noSteps(), held: services.length ? g.steps.length : held },
        diff
      })
    }
    return runId
  })()
}

/** When each of these clients last had a look with a usable answer (applied, unchanged, held or shadow), or no entry when never. */
export function lastGoodSyncs(db: Db, environment: HmrcEnvironment, service: HmrcService): Map<number, string> {
  const rows = db
    .prepare(
      `SELECT r.client_id AS clientId, max(s.started_at) AS at FROM hmrc_sync_client_results r JOIN hmrc_sync_runs s ON s.id = r.run_id
       WHERE r.environment = ? AND r.service = ? AND r.outcome IN ('applied', 'unchanged', 'held', 'shadow') AND s.trigger_kind IN (${SYNC_TRIGGER_SQL}) GROUP BY r.client_id`
    )
    .all(environment, service) as Array<{ clientId: number; at: string }>
  return new Map(rows.map((r) => [r.clientId, r.at]))
}

/**
 * When each of these clients last had a look whose answer was accepted: as lastGoodSyncs(), but a result in a run that
 * ended `held` is left out, because a run hold accepts nothing (07 §27.1, *When the feed stops*; P8.59f). Dates a frozen
 * row; the due rule keeps lastGoodSyncs(), so a held client is not fetched and held again at each look.
 */
export function lastAcceptedSyncs(db: Db, environment: HmrcEnvironment, service: HmrcService): Map<number, string> {
  const rows = db
    .prepare(
      `SELECT r.client_id AS clientId, max(s.started_at) AS at FROM hmrc_sync_client_results r JOIN hmrc_sync_runs s ON s.id = r.run_id
       WHERE r.environment = ? AND r.service = ? AND r.outcome IN ('applied', 'unchanged', 'held', 'shadow') AND s.outcome <> 'held'
         AND s.trigger_kind IN (${SYNC_TRIGGER_SQL}) GROUP BY r.client_id`
    )
    .all(environment, service) as Array<{ clientId: number; at: string }>
  return new Map(rows.map((r) => [r.clientId, r.at]))
}

/** One client's last good sync, or null when never. */
export function lastGoodSync(db: Db, environment: HmrcEnvironment, clientId: number, service: HmrcService = 'MTD-VAT'): string | null {
  const r = db
    .prepare(
      `SELECT max(s.started_at) AS at FROM hmrc_sync_client_results r JOIN hmrc_sync_runs s ON s.id = r.run_id
       WHERE r.environment = ? AND r.client_id = ? AND r.service = ? AND r.outcome IN ('applied', 'unchanged', 'held', 'shadow') AND s.trigger_kind IN (${SYNC_TRIGGER_SQL})`
    )
    .get(environment, clientId, service) as { at: string | null }
  return r.at
}

/** The batch calls made for each client today in London, the first connection's history left out (§27.5). */
export function callsToday(db: Db, environment: HmrcEnvironment, now: Date): Map<number, number> {
  const today = todayInLondon(now)
  const since = new Date(now.getTime() - 27 * 3_600_000).toISOString()
  const rows = db
    .prepare(
      `SELECT r.client_id AS clientId, r.calls, s.started_at AS at FROM hmrc_sync_client_results r JOIN hmrc_sync_runs s ON s.id = r.run_id
       WHERE r.environment = ? AND s.started_at >= ? AND s.trigger_kind <> 'backfill'`
    )
    .all(environment, since) as Array<{
    clientId: number
    calls: number
    at: string
  }>
  const out = new Map<number, number>()
  for (const r of rows) if (instantToLondonDate(r.at) === today) out.set(r.clientId, (out.get(r.clientId) ?? 0) + r.calls)
  return out
}

/** A run as RUN_COLUMNS reads it: its columns under their camelCase aliases, the outcome and stop reason narrowed to their values. */
export type RunRow = {
  id: HmrcSyncRunsRow['id']
  trigger: HmrcSyncRunsRow['trigger_kind']
  startedAt: HmrcSyncRunsRow['started_at']
  heartbeatAt: HmrcSyncRunsRow['heartbeat_at']
  finishedAt: HmrcSyncRunsRow['finished_at']
  outcome: HmrcSyncRunsRow['outcome'] & (RunOutcome | 'running')
  stopReason: (HmrcSyncRunsRow['stop_reason'] & StopReason) | null
}

const RUN_COLUMNS = 'id, trigger_kind AS trigger, started_at AS startedAt, heartbeat_at AS heartbeatAt, finished_at AS finishedAt, outcome, stop_reason AS stopReason'

/** The environment's latest completed look, or null. */
export function lastCompletedRun(db: Db, environment: HmrcEnvironment): RunRow | null {
  return (
    (db.prepare(`SELECT ${RUN_COLUMNS} FROM hmrc_sync_runs WHERE environment = ? AND outcome = 'completed' ORDER BY started_at DESC, id DESC LIMIT 1`).get(environment) as
      | RunRow
      | undefined) ?? null
  )
}

/** One run as the ledger holds it. */
export function getRun(db: Db, runId: number): (RunRow & RunTotals) | null {
  return (
    (db
      .prepare(
        `SELECT ${RUN_COLUMNS}, clients_due AS clientsDue, clients_done AS clientsDone, calls, throttled, server_errors AS serverErrors,
           added, closed, moved, reversioned, superseded, removed, flagged, held FROM hmrc_sync_runs WHERE id = ?`
      )
      .get(runId) as (RunRow & RunTotals) | undefined) ?? null
  )
}
