/**
 * The authorisation requests the practice sends through HMRC (07 §27.2 row
 * 1213, §25.1 Agent Authorisation 2.0, §30.4 the Request authorisation
 * dialog, C8.2):
 *
 *  - hmrc_invitations: one row per request HMRC created, in one
 *    environment. It keeps HMRC's id for the request (letters and digits,
 *    unique per environment), the client, the service (`MTD-VAT`,
 *    `MTD-IT`), the agent type asked for (`main`, or `supporting` for
 *    Income Tax only), the agent services account it was sent from
 *    (`hmrc_connections`), its status as HMRC last gave it, the client's
 *    link (HMRC's `clientActionUrl`, the page the client opens to accept),
 *    the civil date it expires on (21 days after it was made), and when
 *    the row was created and last updated.
 *
 * HMRC lists requests for 30 days only; the CRM keeps every row, so the
 * tracker has the whole history. A client deleted takes its rows with it
 * (§26.6: HMRC data is deleted with the client). A connection removed leaves
 * the rows, unlinked (SET NULL). No known fact (VRN, registration date,
 * NINO, postcode) is stored here. Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const SERVICES = ['MTD-VAT', 'MTD-IT'] as const
const AGENT_TYPES = ['main', 'supporting'] as const
// HMRC's statuses, lower-cased: Pending, Accepted, Rejected, Expired, Cancelled, Deauthorised, Partialauth.
const STATUSES = ['pending', 'accepted', 'rejected', 'expired', 'cancelled', 'deauthorised', 'partialauth'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1213HmrcInvitations: Migration = {
  id: '1213_hmrc_invitations',
  up(db) {
    db.exec(`
CREATE TABLE hmrc_invitations (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  -- HMRC's id for the request, letters and digits.
  invitation_id TEXT NOT NULL CHECK (length(invitation_id) BETWEEN 1 AND 64 AND invitation_id NOT GLOB '*[^0-9A-Za-z]*'),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  service TEXT NOT NULL CHECK (service IN (${list(SERVICES)})),
  -- The agent type asked for; a supporting agent exists for Income Tax only.
  agent_type TEXT NOT NULL DEFAULT 'main' CHECK (agent_type IN (${list(AGENT_TYPES)})),
  -- The agent services account the request was sent from; cleared when that connection is removed.
  connection_id INTEGER REFERENCES hmrc_connections(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (${list(STATUSES)})),
  -- The client's link (HMRC's clientActionUrl): the page the client opens to accept.
  client_link TEXT CHECK (client_link IS NULL OR (client_link GLOB 'https://*' AND length(client_link) > 8)),
  -- The civil date the request expires on (21 days after it was made).
  expires_on TEXT NOT NULL ${dateCheck('expires_on')},
  ${TIMESTAMPS},
  CHECK (service = 'MTD-IT' OR agent_type = 'main'),
  UNIQUE (environment, invitation_id)
) STRICT;
-- The client's requests, newest first.
CREATE INDEX hmrc_invitations_client ON hmrc_invitations(client_id, created_at);
-- The requests still open, to look at again and to count down.
CREATE INDEX hmrc_invitations_status ON hmrc_invitations(environment, status, expires_on);
-- Removing a connection clears the link without scanning the table.
CREATE INDEX hmrc_invitations_connection ON hmrc_invitations(connection_id);
`)
  }
}
