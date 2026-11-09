/**
 * The Income Tax penalties HMRC holds for each client (07 §27.2 row 1229,
 * §25.1 Self Assessment Accounts, R2: Income Tax penalties, main agent only;
 * C11.6):
 *
 *  - sa_penalties: one row per client and environment, holding what HMRC
 *    last returned about the client's Income Tax penalties under Making Tax
 *    Digital. HMRC answers with one document per client, so the row is that
 *    document's latest state, replaced by each read: the late-submission
 *    penalty points that are active and inactive, HMRC's threshold (the
 *    points at which a penalty is charged; null when HMRC returns no
 *    late-submission summary), the late-submission penalty charges, the
 *    late-payment penalties posted and estimated (all money in whole pence;
 *    HMRC gives pounds and pence), and the details: HMRC's lists of
 *    late-submission and late-payment penalties, as the sync parsed them,
 *    held as JSON.
 *
 * Main agent only: Self Assessment Accounts is never called for a client
 * whose agent type is supporting (07 §27.3, `hmrc_relationships.agent_type`),
 * so the sync writes rows only for main agents; the gate is in the sync
 * (P8.81), since a key to the relationship would not survive its
 * replacement. HMRC holds data only since the client's MTD sign-up. The
 * balance and payments are `sa_account_snapshots` (1228); VAT's penalties are
 * `vat_penalties` (1217). The raw response, with its content hash, is
 * `hmrc_snapshots` (1223); this row is the parsed view, and never holds a
 * NINO, a token or HMRC's whole response body.
 *
 * Like a liability, a penalty never changes a deadline's status (§27.3): the
 * table never references `deadlines`. A client deleted takes its row with it
 * (§26.6: HMRC data is deleted with the client). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1229SaPenalties: Migration = {
  id: '1229_sa_penalties',
  up(db) {
    db.exec(`
CREATE TABLE sa_penalties (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's active and inactive late-submission penalty points; 0 when HMRC returns none.
  active_points INTEGER NOT NULL DEFAULT 0 CHECK (active_points >= 0),
  inactive_points INTEGER NOT NULL DEFAULT 0 CHECK (inactive_points >= 0),
  -- HMRC's threshold: the points at which a penalty is charged; null when HMRC returns no late-submission summary.
  threshold INTEGER CHECK (threshold IS NULL OR threshold > 0),
  -- HMRC's late-submission penalty charges, in whole pence.
  charges_pence INTEGER NOT NULL DEFAULT 0 CHECK (charges_pence >= 0),
  -- HMRC's late-payment penalties charged and still accruing, in whole pence.
  lpp_posted_pence INTEGER NOT NULL DEFAULT 0 CHECK (lpp_posted_pence >= 0),
  lpp_estimated_pence INTEGER NOT NULL DEFAULT 0 CHECK (lpp_estimated_pence >= 0),
  -- HMRC's late-submission and late-payment penalty details, as parsed, as a JSON object.
  details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details) AND json_type(details) = 'object'),
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK (last_seen_at >= first_seen_at),
  -- One document per client and environment, which the sync replaces; also the index a client delete walks.
  UNIQUE (client_id, environment)
) STRICT;
-- The clients with points or late-payment penalties accruing, across clients: the points at stake and the risk reasons.
CREATE INDEX sa_penalties_at_stake ON sa_penalties(environment, client_id) WHERE active_points > 0 OR lpp_estimated_pence > 0;
`)
  }
}
