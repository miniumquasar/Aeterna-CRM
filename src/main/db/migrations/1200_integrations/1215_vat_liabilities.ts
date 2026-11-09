/**
 * The VAT liabilities HMRC returns for each client (07 §27.2 row 1215, §27.3,
 * §25.1 VAT (MTD), C9.2):
 *
 *  - vat_liabilities: one row per liability HMRC's VAT (MTD) API has returned
 *    for a client, in one environment. It keeps HMRC's tax period (`from` and
 *    `to`, civil dates as given; HMRC omits the period for some charges), the
 *    charge type as HMRC words it ('VAT Return Debit Charge'), the original
 *    and the outstanding amounts in whole pence (HMRC gives pounds and pence;
 *    it omits the outstanding amount when nothing is outstanding), HMRC's due
 *    date (also optional), and when the CRM first and last saw it.
 *
 * A liability never changes a deadline's status (§27.3): a return is filed or
 * not whatever is owed. The table feeds the KB §E6 prompts, the risk reasons
 * and the *payment outstanding* badge only, and never references `deadlines`.
 * HMRC gives a liability no id, so the VAT sync matches rows itself; the
 * schema has no unique key that a second charge of the same type and period
 * could break. A client deleted takes its rows with it (§26.6: HMRC data is
 * deleted with the client). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1215VatLiabilities: Migration = {
  id: '1215_vat_liabilities',
  up(db) {
    db.exec(`
CREATE TABLE vat_liabilities (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's taxPeriod from and to, civil dates as given (never through Date); both or neither.
  period_start TEXT ${dateCheck('period_start')},
  period_end TEXT ${dateCheck('period_end')},
  -- HMRC's type, as HMRC words it.
  charge_type TEXT NOT NULL CHECK (length(trim(charge_type)) > 0),
  -- HMRC's originalAmount and outstandingAmount, in whole pence; outstanding is null when HMRC omits it.
  original_pence INTEGER NOT NULL CHECK (original_pence >= 0),
  outstanding_pence INTEGER CHECK (outstanding_pence IS NULL OR outstanding_pence >= 0),
  -- HMRC's due date, when it gives one.
  due_date TEXT ${dateCheck('due_date')},
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK ((period_start IS NULL) = (period_end IS NULL)),
  CHECK (period_end IS NULL OR period_end >= period_start),
  CHECK (last_seen_at >= first_seen_at)
) STRICT;
-- The client's liabilities by period end, for the HMRC tab and the sync's matching; also walked when a client is deleted.
CREATE INDEX vat_liabilities_client ON vat_liabilities(client_id, environment, period_end);
-- What is still owed, by due date, across clients: the payment outstanding badge and the risk reasons.
CREATE INDEX vat_liabilities_outstanding ON vat_liabilities(environment, due_date) WHERE outstanding_pence > 0;
`)
  }
}
