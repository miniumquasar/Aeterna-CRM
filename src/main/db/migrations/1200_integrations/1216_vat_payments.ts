/**
 * The VAT payments HMRC returns for each client (07 §27.2 row 1216, §27.3,
 * §25.1 VAT (MTD), C9.3):
 *
 *  - vat_payments: one row per payment HMRC's VAT (MTD) API has returned for a
 *    client, in one environment. It keeps the amount in whole pence (HMRC
 *    gives pounds and pence), the date HMRC received it (a civil date as
 *    given; HMRC omits it for some payments), and when the CRM first and last
 *    saw it.
 *
 * HMRC does not link payments to liabilities, so the table has no link to
 * `vat_liabilities`, and, like every liability, a payment never changes a
 * deadline's status (§27.3): it never references `deadlines`. HMRC gives a
 * payment no id, so the VAT sync matches rows itself; the schema has no
 * unique key that two payments of the same amount on the same day could
 * break. There is no sign check on the amount: what HMRC reports is kept as
 * it is. A client deleted takes its rows with it (§26.6: HMRC data is deleted
 * with the client). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1216VatPayments: Migration = {
  id: '1216_vat_payments',
  up(db) {
    db.exec(`
CREATE TABLE vat_payments (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's amount, in whole pence.
  amount_pence INTEGER NOT NULL,
  -- HMRC's received date, a civil date as given (never through Date); null when HMRC omits it.
  received_on TEXT ${dateCheck('received_on')},
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK (last_seen_at >= first_seen_at)
) STRICT;
-- The client's payments by date received, for the HMRC tab and the sync's matching; also walked when a client is deleted.
CREATE INDEX vat_payments_client ON vat_payments(client_id, environment, received_on);
`)
  }
}
