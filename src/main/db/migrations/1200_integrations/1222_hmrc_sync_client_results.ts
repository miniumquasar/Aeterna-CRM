/**
 * What each look of the HMRC sync did for each client (07 §27.2 row 1222,
 * §29.4, §29.5, §26.6, C10.2):
 *
 *  - hmrc_sync_client_results: one row per run (`hmrc_sync_runs`, 1221),
 *    client and service (`MTD-VAT`, `MTD-IT`), in one environment. It keeps
 *    the client's outcome in that run, HMRC's error code when it failed, the
 *    calls made for it, the obligations HMRC returned, the counts of what the
 *    plan did (added, closed, moved, reversioned, superseded, removed,
 *    flagged) and held, and the diff: a JSON array with one entry per planned
 *    step, `{ kind, periodEnd, change, dueBefore, dueAfter, statusBefore,
 *    statusAfter }` (the deadline kind, the period end, the change, and the
 *    due date and status before and after; null where a step has no before or
 *    no after).
 *
 * The per-client outcome is `unchanged` (HMRC's responses had the same
 * content hash, nothing planned; §29.6), `applied` (the plan was applied),
 * `held` (the circuit breaker held the client, or the run), `shadow` (shadow
 * mode, §29.4: planned and stored for *What HMRC would change*, nothing
 * applied), `failed` (HMRC or the store refused; the error code says why) or
 * `stopped` (the run stopped before the client finished). The reconciliation
 * report (§29.5) sums these rows and checks they equal the run's totals.
 *
 * It never holds a period key, a VRN, a NINO, a token or a raw body. The diff
 * names a period by its end date, so no column or diff entry carries the key.
 * It does not reference `deadlines` (a step is named by kind and period end,
 * so `applyFacts` deleting a row loses nothing here). A client deleted takes
 * its rows with it (§26.6), and a run purged after 400 days (OD-44) takes its
 * client rows with it. Nothing existing is changed.
 */
import type { Migration } from '../../migrate'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const SERVICES = ['MTD-VAT', 'MTD-IT'] as const
const OUTCOMES = ['unchanged', 'applied', 'held', 'shadow', 'failed', 'stopped'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')
const count = (column: string): string => `${column} INTEGER NOT NULL DEFAULT 0 CHECK (${column} >= 0)`

export const migration1222HmrcSyncClientResults: Migration = {
  id: '1222_hmrc_sync_client_results',
  up(db) {
    db.exec(`
CREATE TABLE hmrc_sync_client_results (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES hmrc_sync_runs(id) ON DELETE CASCADE,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  service TEXT NOT NULL CHECK (service IN (${list(SERVICES)})),
  outcome TEXT NOT NULL CHECK (outcome IN (${list(OUTCOMES)})),
  -- HMRC's error code (or the store's) when the client failed; never a body.
  error_code TEXT CHECK (error_code IS NULL OR length(error_code) BETWEEN 1 AND 100),
  ${count('calls')},
  ${count('obligations_seen')},
  -- What the plan did to this client's deadlines, and how many steps the breaker held.
  ${count('added')},
  ${count('closed')},
  ${count('moved')},
  ${count('reversioned')},
  ${count('superseded')},
  ${count('removed')},
  ${count('flagged')},
  ${count('held')},
  -- One entry per planned step: kind, periodEnd, change, dueBefore, dueAfter, statusBefore, statusAfter.
  diff TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(diff) AND json_type(diff) = 'array'),
  CHECK (outcome <> 'failed' OR error_code IS NOT NULL),
  CHECK (outcome <> 'unchanged' OR (added + closed + moved + reversioned + superseded + removed + flagged + held = 0 AND diff = '[]')),
  UNIQUE (run_id, client_id, service)
) STRICT;
-- A client's results, latest run last, for the client's sync history and the shadow ledger.
CREATE INDEX hmrc_sync_client_results_client ON hmrc_sync_client_results(client_id, environment, run_id);
`)
  }
}
