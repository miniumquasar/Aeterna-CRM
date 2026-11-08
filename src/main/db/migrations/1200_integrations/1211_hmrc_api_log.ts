/**
 * HMRC's API log (07 §27.2 row 1211, §26.3, OD-44):
 *
 *  - hmrc_api_log: one row per HTTP attempt to HMRC, written by HmrcClient
 *    (P8.11) whatever the outcome. It keeps when the attempt was made, the
 *    environment, the sync run (when a run made it), the connection, the
 *    person (null for a batch call), the client, the API and its pinned
 *    version, the method, the path **template** (`/organisations/vat/{vrn}/
 *    obligations`, never the filled-in path), the HTTP status (null when no
 *    response came: a network error or the 30 s timeout), HMRC's error
 *    code, its correlation id, the duration, the attempt number within the
 *    call, the fraud-prevention connection method, the headers omitted, the
 *    `Deprecation` and `Sunset` headers HMRC sent, and the sandbox test
 *    scenario.
 *
 * It never keeps a token, a body, a period key, a VRN or a NINO: there is no
 * column for any of them, and the path template refuses a run of six or
 * more digits, so a filled-in VRN or NINO cannot slip in through it. Rows
 * are never changed; they are kept 24 months (OD-44) and pruned by age.
 *
 * `run_id` has no foreign key yet: `hmrc_sync_runs` comes later (1221).
 * A person, connection or client removed leaves the row, unlinked (SET
 * NULL), like the audit log. Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const METHODS = ['GET', 'POST', 'PUT', 'DELETE'] as const
const CONNECTION_METHODS = ['DESKTOP_APP_DIRECT', 'BATCH_PROCESS_DIRECT'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1211HmrcApiLog: Migration = {
  id: '1211_hmrc_api_log',
  up(db) {
    db.exec(`
CREATE TABLE hmrc_api_log (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  -- When the attempt was sent (instant, ISO 8601 UTC).
  requested_at TEXT NOT NULL,
  -- The sync run that made it, if any (hmrc_sync_runs, 1221, has no table yet).
  run_id INTEGER,
  connection_id INTEGER REFERENCES hmrc_connections(id) ON DELETE SET NULL,
  -- Who started it; null for a batch call.
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  api TEXT NOT NULL CHECK (length(trim(api)) > 0),
  api_version TEXT NOT NULL CHECK (length(trim(api_version)) > 0),
  method TEXT NOT NULL CHECK (method IN (${list(METHODS)})),
  -- The path with its identifiers as placeholders; six digits in a row (a VRN, a NINO) are refused.
  path_template TEXT NOT NULL CHECK (path_template GLOB '/*' AND path_template NOT GLOB '*[0-9][0-9][0-9][0-9][0-9][0-9]*'),
  -- Null when no response came (network error or timeout).
  status INTEGER CHECK (status IS NULL OR status BETWEEN 100 AND 599),
  error_code TEXT CHECK (error_code IS NULL OR length(trim(error_code)) > 0),
  correlation_id TEXT CHECK (correlation_id IS NULL OR length(trim(correlation_id)) > 0),
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  -- 1 for the first try, then 2, 3, … for each retry of the same call.
  attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  connection_method TEXT NOT NULL CHECK (connection_method IN (${list(CONNECTION_METHODS)})),
  -- The fraud-prevention headers left out, as a JSON array of header names.
  omitted_headers TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(omitted_headers) AND json_type(omitted_headers) = 'array'),
  -- HMRC's Deprecation and Sunset headers, as sent.
  deprecation TEXT,
  sunset TEXT,
  -- Gov-Test-Scenario, sandbox only.
  test_scenario TEXT CHECK (test_scenario IS NULL OR length(trim(test_scenario)) > 0),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK (test_scenario IS NULL OR environment = 'sandbox'),
  CHECK (connection_method <> 'BATCH_PROCESS_DIRECT' OR user_id IS NULL)
) STRICT;
-- Diagnostics and the 24-month pruning read by environment and time.
CREATE INDEX hmrc_api_log_requested ON hmrc_api_log(environment, requested_at);
CREATE INDEX hmrc_api_log_run ON hmrc_api_log(run_id) WHERE run_id IS NOT NULL;
-- Removing a connection, person or client clears the link without scanning the table.
CREATE INDEX hmrc_api_log_connection ON hmrc_api_log(connection_id);
CREATE INDEX hmrc_api_log_user ON hmrc_api_log(user_id);
CREATE INDEX hmrc_api_log_client ON hmrc_api_log(client_id);
`)
  }
}
