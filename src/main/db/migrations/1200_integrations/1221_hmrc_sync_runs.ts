/**
 * The HMRC sync's run ledger (07 §27.2 row 1221, §27.1, §27.5, §28, OD-44,
 * C10.1):
 *
 *  - hmrc_sync_runs: one row per look of the sync (`integrations.hmrcSync`)
 *    in one environment, and one row per plan held by the circuit breaker
 *    for a trigger that is not the sync (§27.1: "a plan held there is
 *    recorded in the ledger with its trigger").
 *
 * A look is written at its start as `running`, its heartbeat is moved on
 * every 30 seconds, and it is finished in `finally` as `completed`,
 * `stopped` (with why: the licence turned read-only, the lease was lost, the
 * look's call or time limit, the connection needs reconnecting, the health
 * gate), `held` (the breaker held the run, or clients in it) or `shadow`
 * (shadow mode, §29.4: planned and reported, nothing applied). A row left
 * `running` with a stale heartbeat (the app quit mid-run, §28) is marked
 * `interrupted` at the next start, which is not reported as a problem. A
 * held plan from another trigger (the six-hourly check, a client change, an
 * import, the feed setting, an environment switch, a parser upgrade, a
 * rules bump) is written once, already `held` and finished.
 *
 * The row carries the PC that ran it, the clients due and done, the calls
 * made, how many were throttled (429) and how many met a server error (5xx),
 * the counts of what the plan did (added, closed, moved, reversioned,
 * superseded, removed, flagged) and held, and the rules, parser and app
 * versions it ran with. It holds no client, no identifier, no period key and
 * no token. Nothing references `deadlines` (the per-client detail is
 * `hmrc_sync_client_results`, 1222), and no compliance table references it.
 * `hmrc_api_log.run_id` points here by value (1211 was released without a
 * foreign key). Rows are kept 400 days (OD-44). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
/** What started a look of the sync. */
const SYNC_TRIGGERS = ['startup', 'daily', 'manual_all', 'manual_client', 'after_filing', 'reconnect', 'backfill'] as const
/** What else ran the rules when the breaker held a plan (§27.1); such a row is always `held`. */
const HELD_PLAN_TRIGGERS = ['six_hourly_check', 'client_change', 'import', 'feed_setting', 'environment_switch', 'parser_upgrade', 'rules_bump'] as const
const OUTCOMES = ['running', 'completed', 'stopped', 'interrupted', 'held', 'shadow'] as const
const STOP_REASONS = ['read_only', 'lease_lost', 'resumed', 'call_limit', 'time_limit', 'needs_reconnect', 'health_gate', 'error'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')
const count = (column: string): string => `${column} INTEGER NOT NULL DEFAULT 0 CHECK (${column} >= 0)`

export const migration1221HmrcSyncRuns: Migration = {
  id: '1221_hmrc_sync_runs',
  up(db) {
    db.exec(`
CREATE TABLE hmrc_sync_runs (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  -- What started it: a look of the sync, or the non-sync trigger of a held plan.
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN (${list([...SYNC_TRIGGERS, ...HELD_PLAN_TRIGGERS])})),
  -- The computer that ran it (its name, as the operating system gives it).
  pc_name TEXT NOT NULL CHECK (length(pc_name) BETWEEN 1 AND 255),
  -- Instants, ISO 8601 UTC. The heartbeat moves on every 30 seconds while the look runs.
  started_at TEXT NOT NULL DEFAULT ${NOW},
  heartbeat_at TEXT NOT NULL DEFAULT ${NOW},
  finished_at TEXT,
  outcome TEXT NOT NULL DEFAULT 'running' CHECK (outcome IN (${list(OUTCOMES)})),
  -- Why a stopped look stopped; null for every other outcome.
  stop_reason TEXT CHECK (stop_reason IN (${list(STOP_REASONS)})),
  ${count('clients_due')},
  ${count('clients_done')},
  ${count('calls')},
  -- Calls HMRC answered 429, and calls that met a server error (5xx).
  ${count('throttled')},
  ${count('server_errors')},
  -- What the plan did to deadlines, and how many steps the breaker held.
  ${count('added')},
  ${count('closed')},
  ${count('moved')},
  ${count('reversioned')},
  ${count('superseded')},
  ${count('removed')},
  ${count('flagged')},
  ${count('held')},
  -- The versions it ran with: the deadline rules, HMRC's response parser, the app.
  rules_version TEXT NOT NULL CHECK (length(rules_version) >= 1),
  parser_version TEXT NOT NULL CHECK (length(parser_version) >= 1),
  app_version TEXT NOT NULL CHECK (length(app_version) >= 1),
  CHECK ((outcome = 'running') = (finished_at IS NULL)),
  CHECK ((outcome = 'stopped') = (stop_reason IS NOT NULL)),
  CHECK (trigger_kind IN (${list(SYNC_TRIGGERS)}) OR outcome = 'held'),
  CHECK (clients_done <= clients_due),
  CHECK (heartbeat_at >= started_at),
  CHECK (finished_at IS NULL OR finished_at >= started_at)
) STRICT;
-- The latest runs first, for the sync status, the catch-up at start and the 400-day purge.
CREATE INDEX hmrc_sync_runs_started ON hmrc_sync_runs(environment, started_at);
-- The runs still marked running, checked for a stale heartbeat at the next start.
CREATE INDEX hmrc_sync_runs_running ON hmrc_sync_runs(environment, heartbeat_at) WHERE outcome = 'running';
`)
  }
}
