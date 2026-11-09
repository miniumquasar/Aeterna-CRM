/**
 * What HMRC last said about each client (07 §27.2 row 1212, §26.2 item 6,
 * §27.1 identity and the pilot list, C8.1):
 *
 *  - hmrc_relationships: one row per client, service (`MTD-VAT`, `MTD-IT`)
 *    and connection (the agent services account, `hmrc_connections`), in one
 *    environment. It keeps the fingerprint of the identifier the check was
 *    made with (a keyed HMAC of the VRN or NINO, 64 hex digits; never the
 *    identifier itself and never a plain hash, which a 9-digit VRN would
 *    give up to brute force), the agent type HMRC confirmed (`main`,
 *    `supporting`), the state and since when, the last attempt, the last
 *    good answer, when to check next, the failures in a row and the last
 *    error code, the identity confirmation (who confirmed that the business
 *    HMRC returns is this client, and when), and `feeds_deadlines`, the
 *    partner-kept pilot list (OD-47).
 *
 * A client deleted takes its rows with it (§26.6: HMRC data is deleted with
 * the client). A connection removed leaves the rows, unlinked (SET NULL), so
 * what HMRC said stays until the client is checked again. A row feeds
 * deadlines only after its identity is confirmed. The table never references
 * `deadlines`. Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, boolCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const SERVICES = ['MTD-VAT', 'MTD-IT'] as const
const AGENT_TYPES = ['main', 'supporting'] as const
const STATES = ['unknown', 'ok', 'not_authorised', 'not_enrolled', 'insolvent', 'not_found', 'invalid_identifier', 'missing_identifier', 'no_obligations', 'shared_identifier'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1212HmrcRelationships: Migration = {
  id: '1212_hmrc_relationships',
  up(db) {
    db.exec(`
CREATE TABLE hmrc_relationships (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  service TEXT NOT NULL CHECK (service IN (${list(SERVICES)})),
  -- The agent services account the state was read through; cleared when that connection is removed.
  connection_id INTEGER REFERENCES hmrc_connections(id) ON DELETE SET NULL,
  -- A keyed HMAC of the VRN or NINO checked, 64 lower-case hex digits; never the identifier, never a plain hash.
  identifier_fp TEXT CHECK (identifier_fp IS NULL OR (length(identifier_fp) = 64 AND identifier_fp NOT GLOB '*[^0-9a-f]*')),
  -- The agent type HMRC confirmed (agentType=main, then supporting); null until known.
  agent_type TEXT CHECK (agent_type IS NULL OR agent_type IN (${list(AGENT_TYPES)})),
  state TEXT NOT NULL DEFAULT 'unknown' CHECK (state IN (${list(STATES)})),
  -- When the state took its current value (instant, ISO 8601 UTC).
  state_since TEXT NOT NULL,
  last_attempt_at TEXT,
  -- The last time HMRC gave a usable answer.
  last_good_at TEXT,
  -- Not checked again before this instant (backoff after failures, or the next look).
  next_check_after TEXT,
  failures_in_a_row INTEGER NOT NULL DEFAULT 0 CHECK (failures_in_a_row >= 0),
  last_error_code TEXT CHECK (last_error_code IS NULL OR length(trim(last_error_code)) > 0),
  -- The identity confirmation: a person confirmed the business HMRC returns is this client (§27.1, OD-49).
  identity_confirmed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  identity_confirmed_at TEXT,
  -- The pilot list (hmrc.feedsDeadlines = 'pilot', OD-47): 1 when this row may feed the client's deadlines.
  feeds_deadlines INTEGER NOT NULL DEFAULT 0 ${boolCheck('feeds_deadlines')},
  ${TIMESTAMPS},
  -- With no identifier there is nothing to check: the state is unknown or missing_identifier, and missing_identifier has none.
  CHECK (identifier_fp IS NOT NULL OR state IN ('unknown', 'missing_identifier')),
  CHECK (state <> 'missing_identifier' OR identifier_fp IS NULL),
  -- A confirmer implies a time; the time stays when the person is removed.
  CHECK (identity_confirmed_by IS NULL OR identity_confirmed_at IS NOT NULL),
  -- Nothing feeds deadlines before its identity is confirmed.
  CHECK (feeds_deadlines = 0 OR identity_confirmed_at IS NOT NULL),
  UNIQUE (client_id, service, connection_id)
) STRICT;
-- The clients due for a check, per environment and service.
CREATE INDEX hmrc_relationships_due ON hmrc_relationships(environment, service, next_check_after);
-- Removing a connection or a person clears the link without scanning the table.
CREATE INDEX hmrc_relationships_connection ON hmrc_relationships(connection_id);
CREATE INDEX hmrc_relationships_confirmed_by ON hmrc_relationships(identity_confirmed_by) WHERE identity_confirmed_by IS NOT NULL;
`)
  }
}
