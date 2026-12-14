/**
 * The VAT penalties HMRC returns for each client (07 §27.2 row 1217, §30.2,
 * §25.1 VAT (MTD), C9.4):
 *
 *  - vat_penalties: one row per client and environment, holding what HMRC's
 *    VAT (MTD) penalties endpoint last returned for the client. HMRC answers
 *    with one document per VAT number, so the row is that document's latest
 *    state, replaced by each sync: the late-submission penalty points that are
 *    active and inactive, HMRC's threshold (the points at which a penalty is
 *    charged; null when HMRC returns no late-submission summary), the
 *    late-submission penalty charges, the late-payment penalties posted and
 *    estimated (all money in whole pence; HMRC gives pounds and pence), and
 *    the details: HMRC's lists of late-submission and late-payment penalties,
 *    as the sync parsed them, held as JSON. HMRC's penalty details carry no
 *    period key, and the sync never adds one.
 *
 * The table feeds the points at stake on open VAT rows ("2 of 4 points; a
 * £200 penalty at 4", §30.2), HMRC's prompts (KB §E6) and the risk reasons
 * (points at or near the threshold, late-payment penalties accruing). Like a
 * liability, a penalty never changes a deadline's status (§27.3): the table
 * never references `deadlines`. A client deleted takes its row with it
 * (§26.6: HMRC data is deleted with the client). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1217VatPenalties: Migration = {
  id: '1217_vat_penalties',
  up(db) {
    db.exec(`
CREATE TABLE vat_penalties (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's activePenaltyPoints and inactivePenaltyPoints (late submission); 0 when HMRC returns none.
  active_points INTEGER NOT NULL DEFAULT 0 CHECK (active_points >= 0),
  inactive_points INTEGER NOT NULL DEFAULT 0 CHECK (inactive_points >= 0),
  -- HMRC's regimeThreshold: the points at which a penalty is charged; null when HMRC returns no late-submission summary.
  threshold INTEGER CHECK (threshold IS NULL OR threshold > 0),
  -- HMRC's late-submission penaltyChargeAmount, in whole pence.
  charges_pence INTEGER NOT NULL DEFAULT 0 CHECK (charges_pence >= 0),
  -- HMRC's LPPPostedTotal and LPPEstimatedTotal: late-payment penalties charged and still accruing, in whole pence.
  lpp_posted_pence INTEGER NOT NULL DEFAULT 0 CHECK (lpp_posted_pence >= 0),
  lpp_estimated_pence INTEGER NOT NULL DEFAULT 0 CHECK (lpp_estimated_pence >= 0),
  -- HMRC's late-submission and late-payment penalty details, as parsed, as JSON. Never a period key.
  details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)),
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK (last_seen_at >= first_seen_at),
  -- One document per client and environment, which the sync replaces; also the index a client delete walks.
  UNIQUE (client_id, environment)
) STRICT;
-- The clients with points or late-payment penalties, across clients: the points at stake and the risk reasons.
CREATE INDEX vat_penalties_at_stake ON vat_penalties(environment, client_id) WHERE active_points > 0 OR lpp_estimated_pence > 0;
`)
  }
}
