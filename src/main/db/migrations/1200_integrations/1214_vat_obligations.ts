/**
 * The VAT obligations HMRC returns for each client (07 §27.2 row 1214, §27.3
 * `periodKey`, §25.1 VAT (MTD), §25.3, C9.1):
 *
 *  - vat_obligations: one row per obligation HMRC has returned for a client,
 *    in one environment. It keeps HMRC's start, end and due dates (civil
 *    dates, stored as given), whether it is open or fulfilled, the date HMRC
 *    received the return (fulfilled only), HMRC's period key, when the CRM
 *    first and last saw it, and since when HMRC has stopped returning it
 *    inside a window fetched in full (`gone_since`, null while it is there).
 *
 * The period key is the only place a period key is kept (§27.3). It is used
 * to submit or view a return and is never shown (§25.3): it is hidden in the
 * data explorer and is never in a DTO, a basis, an audit entry, a
 * notification or a log. It is stored as HMRC gives it (four characters,
 * letters, digits and `#`); a path percent-encodes `#` as `%23`. A `9999`
 * obligation (ceasing to trade) is a real final return. A `0000` obligation
 * (transactions outside a period) is stored like any other, and is never
 * matched to a deadline.
 *
 * Rows are never deleted: an obligation HMRC no longer returns is marked
 * `gone_since`, and cleared again if it comes back. The one exception is a
 * client deleted, which takes its rows with it (§26.6: HMRC data is deleted
 * with the client). The table never references `deadlines` (matching is by
 * slot, §27.1). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
// HMRC's status O and F.
const STATUSES = ['open', 'fulfilled'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1214VatObligations: Migration = {
  id: '1214_vat_obligations',
  up(db) {
    db.exec(`
CREATE TABLE vat_obligations (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's start, end and due dates, civil dates as given (never through Date).
  period_start TEXT NOT NULL ${dateCheck('period_start')},
  period_end TEXT NOT NULL ${dateCheck('period_end')},
  due_date TEXT NOT NULL ${dateCheck('due_date')},
  status TEXT NOT NULL CHECK (status IN (${list(STATUSES)})),
  -- The date HMRC received the return; only for a fulfilled obligation.
  received_on TEXT ${dateCheck('received_on')},
  -- HMRC's period key: hidden, never shown, never in a DTO, basis, audit entry, notification or log. '0000' and '9999' included.
  period_key TEXT NOT NULL CHECK (length(period_key) = 4 AND period_key NOT GLOB '*[^0-9A-Za-z#]*'),
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  -- Since when HMRC has stopped returning it inside a window fetched in full; null while HMRC returns it.
  gone_since TEXT,
  CHECK (period_end >= period_start),
  CHECK (status = 'fulfilled' OR received_on IS NULL),
  CHECK (last_seen_at >= first_seen_at),
  CHECK (gone_since IS NULL OR gone_since >= last_seen_at),
  UNIQUE (client_id, environment, period_key)
) STRICT;
-- The client's obligations by period end, for the timeline and the reconciliation; also walked when a client is deleted.
CREATE INDEX vat_obligations_client ON vat_obligations(client_id, environment, period_end);
-- The open obligations, by due date, across clients.
CREATE INDEX vat_obligations_open ON vat_obligations(environment, due_date) WHERE status = 'open';
`)
  }
}
