/**
 * The Making Tax Digital for Income Tax obligations HMRC returns for each
 * client (07 §27.2 row 1226, §25.1 Obligations 3.0, R2, §25.2 "MTD Income Tax
 * quarterly updates and tax return", §27.3, C11.3):
 *
 *  - itsa_obligations: one row per obligation HMRC has returned for a client,
 *    in one environment. An obligation is either a quarterly update for one
 *    business (`kind = 'quarterly'`, with HMRC's `businessId` and the type of
 *    business, keys as in `itsa_businesses`) or the tax return for the year
 *    (`kind = 'tax_return'`, HMRC's final declaration, with no business). It
 *    keeps the tax year ('2026-27'), HMRC's start, end and due dates (civil
 *    dates, stored as given), whether it is open or fulfilled, the date HMRC
 *    received it (fulfilled only), when the CRM first and last saw it, and
 *    since when HMRC has stopped returning it inside a window fetched in full
 *    (`gone_since`, null while it is there).
 *
 * HMRC's `dueDate` is the authority (the 7th from 2026-27; HMRC's guide is
 * inconsistent), so it is stored as given and never derived from the period
 * end: a calendar quarter ending 30 June is due 7 August. A quarter starts on
 * 6 April or, for calendar quarters, 1 April, so the period is not checked
 * against the tax year's bounds. A business's quarter is keyed by its period
 * end; the year's tax return by the tax year.
 *
 * Rows are never deleted: an obligation HMRC no longer returns is marked
 * `gone_since`, and cleared again if it comes back (§27.1). The business is
 * held by HMRC's id, not a key to `itsa_businesses`, whose rows the sync
 * replaces. The one exception is a client deleted, which takes its rows with
 * it (§26.6: HMRC data is deleted with the client). The table never
 * references `deadlines`: the quarter slots are matched by slot (§27.1,
 * §27.3). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const KINDS = ['quarterly', 'tax_return'] as const
const TYPES = ['self_employment', 'uk_property', 'foreign_property', 'property_unspecified'] as const
// HMRC's status Open and Fulfilled.
const STATUSES = ['open', 'fulfilled'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1226ItsaObligations: Migration = {
  id: '1226_itsa_obligations',
  up(db) {
    db.exec(`
CREATE TABLE itsa_obligations (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- A quarterly update for one business, or the year's tax return (HMRC's final declaration).
  kind TEXT NOT NULL CHECK (kind IN (${list(KINDS)})),
  -- The tax year, '2026-27': the second year is the first plus one.
  tax_year TEXT NOT NULL CHECK (
    tax_year GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
    AND CAST(substr(tax_year, 6, 2) AS INTEGER) = (CAST(substr(tax_year, 1, 4) AS INTEGER) + 1) % 100
  ),
  -- HMRC's businessId ('XAIS12345678901') and typeOfBusiness as a key: a quarterly update only.
  business_id TEXT CHECK (business_id IS NULL OR business_id GLOB 'X[A-Z0-9]IS[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  type_of_business TEXT CHECK (type_of_business IS NULL OR type_of_business IN (${list(TYPES)})),
  -- HMRC's start, end and due dates, civil dates as given (never through Date; the due date never derived).
  period_start TEXT NOT NULL ${dateCheck('period_start')},
  period_end TEXT NOT NULL ${dateCheck('period_end')},
  due_date TEXT NOT NULL ${dateCheck('due_date')},
  status TEXT NOT NULL CHECK (status IN (${list(STATUSES)})),
  -- The date HMRC received it; only for a fulfilled obligation.
  received_on TEXT ${dateCheck('received_on')},
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  -- Since when HMRC has stopped returning it inside a window fetched in full; null while HMRC returns it.
  gone_since TEXT,
  CHECK (period_end >= period_start),
  -- A quarterly update names its business; the tax return names none.
  CHECK (
    (kind = 'quarterly' AND business_id IS NOT NULL AND type_of_business IS NOT NULL)
    OR (kind = 'tax_return' AND business_id IS NULL AND type_of_business IS NULL)
  ),
  CHECK (status = 'fulfilled' OR received_on IS NULL),
  CHECK (last_seen_at >= first_seen_at),
  CHECK (gone_since IS NULL OR gone_since >= last_seen_at)
) STRICT;
-- The client's obligations by period end, for the timeline and the reconciliation; also walked when a client is deleted.
CREATE INDEX itsa_obligations_client ON itsa_obligations(client_id, environment, period_end);
-- One quarterly update per client, environment, business and period end.
CREATE UNIQUE INDEX itsa_obligations_quarter ON itsa_obligations(client_id, environment, business_id, period_end) WHERE kind = 'quarterly';
-- One tax return per client, environment and tax year.
CREATE UNIQUE INDEX itsa_obligations_tax_return ON itsa_obligations(client_id, environment, tax_year) WHERE kind = 'tax_return';
-- The open obligations, by due date, across clients.
CREATE INDEX itsa_obligations_open ON itsa_obligations(environment, due_date) WHERE status = 'open';
`)
  }
}
