/**
 * The VAT customer information HMRC returns for each client (07 §27.2 row
 * 1218, §27.3 `/information` rows, §27.1 identity confirmation, C9.5):
 *
 *  - vat_customer_info: one row per client and environment, holding what
 *    HMRC's VAT customer information endpoint last returned for the client,
 *    which the sync replaces: the effective registration date, the Flat Rate
 *    Scheme category and start date (both null when the client is not on the
 *    scheme), and the business name HMRC holds, with when the CRM first and
 *    last saw it. Dates are civil dates, stored as given (never through Date).
 *
 * Nothing here is written to the client record. The registration date and the
 * Flat Rate Scheme reach `clients` only as previewed suggestions a person
 * applies (`vat_registered_on` if 0414, `vat_scheme = 'flat_rate'`; §27.3); a
 * mismatch with a stored date is a warning. The business name is only shown,
 * for the identity confirmation (§27.1), and never written to the record. The
 * table never references `deadlines`. A client deleted takes its row with it
 * (§26.6: HMRC data is deleted with the client). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1218VatCustomerInfo: Migration = {
  id: '1218_vat_customer_info',
  up(db) {
    db.exec(`
CREATE TABLE vat_customer_info (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's effective registration date; a suggestion for clients.vat_registered_on, never written to it.
  effective_registration_date TEXT ${dateCheck('effective_registration_date')},
  -- HMRC's Flat Rate Scheme category and start date, as given; both null when the client is not on the scheme.
  frs_category TEXT CHECK (frs_category IS NULL OR length(trim(frs_category)) > 0),
  frs_start_date TEXT ${dateCheck('frs_start_date')},
  -- The business name HMRC holds: shown for the identity confirmation, never written to the record.
  business_name TEXT CHECK (business_name IS NULL OR length(trim(business_name)) > 0),
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK (frs_start_date IS NULL OR frs_category IS NOT NULL),
  CHECK (last_seen_at >= first_seen_at),
  -- One document per client and environment, which the sync replaces; also the index a client delete walks.
  UNIQUE (client_id, environment)
) STRICT;
`)
  }
}
