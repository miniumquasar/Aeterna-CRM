/**
 * HMRC's first table (07 §27.2 row 1210, §26.2 item 4, §26.5):
 *
 *  - hmrc_connections: one row per agent services account the practice has
 *    connected, in one environment (`sandbox` or `production`; the two never
 *    mix). It keeps the agent reference number (ARN), the scopes HMRC
 *    granted (the `scope` string as HMRC sent it), the refresh token sealed
 *    with field-crypto (context 'hmrc_connections.refresh_token'), when the
 *    grant began and when its 18 months run out, when it was last refreshed,
 *    its status, who connected it, and the refresh lease (which PC or
 *    process is refreshing, and since when), so two refreshes never spend
 *    the same single-use token. Several accounts are allowed, one row each.
 *
 * The access token is never stored: it lives in memory only. A connection
 * that is disconnected may drop its refresh token; a connected one always
 * has it. Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, encryptedCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const STATUSES = ['connected', 'needs_reconnect', 'disconnected'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1210HmrcConnections: Migration = {
  id: '1210_hmrc_connections',
  up(db) {
    db.exec(`
CREATE TABLE hmrc_connections (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  -- The agent services account: a letter, 'ARN' and seven digits ('AARN1234567').
  arn TEXT NOT NULL CHECK (arn GLOB '[A-Z]ARN[0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  -- The granted scopes, space-separated, as HMRC returned them.
  scopes TEXT NOT NULL CHECK (length(trim(scopes)) > 0),
  -- Sealed with field-crypto, context 'hmrc_connections.refresh_token'. Single use: replaced at every refresh.
  refresh_token_enc TEXT ${encryptedCheck('refresh_token_enc')},
  granted_at TEXT NOT NULL,
  -- The grant's end, 18 months after granted_at; a person must connect again by then.
  grant_expires_at TEXT NOT NULL CHECK (grant_expires_at > granted_at),
  last_refreshed_at TEXT,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN (${list(STATUSES)})),
  connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- The refresh lease: who is refreshing (PC and process) and since when; both or neither.
  refresh_lease_owner TEXT CHECK (refresh_lease_owner IS NULL OR length(trim(refresh_lease_owner)) > 0),
  refresh_lease_started_at TEXT,
  ${TIMESTAMPS},
  CHECK ((refresh_lease_owner IS NULL) = (refresh_lease_started_at IS NULL)),
  CHECK (status <> 'connected' OR refresh_token_enc IS NOT NULL),
  UNIQUE (environment, arn)
) STRICT;
CREATE INDEX hmrc_connections_status ON hmrc_connections(environment, status);
-- Removing a person clears connected_by without scanning the table.
CREATE INDEX hmrc_connections_connected_by ON hmrc_connections(connected_by);
`)
  }
}
