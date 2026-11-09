/**
 * The Making Tax Digital for Income Tax status HMRC gives each client per tax
 * year (07 §27.2 row 1224, §25.1 Self Assessment Individual Details 2.0, R2,
 * §27.3 "Income Tax status per year", C11.1):
 *
 *  - itsa_status: one row per client, tax year and environment, holding what
 *    HMRC's Individual Details API last returned for that year, which the
 *    sync replaces: the status (MTD Mandated, MTD Voluntary, Annual, MTD
 *    Exempt, Digitally Exempt, Dormant, No Status; stored as the keys
 *    `src/main/integrations/hmrc/preview.ts` uses), HMRC's reason as HMRC
 *    words it ('Sign up - return available'), when HMRC says the status was
 *    submitted (an instant, as given), and the qualifying income, HMRC's
 *    business income two years prior, in whole pence (HMRC gives pounds and
 *    pence; null when it gives none). The tax year is '2026-27'.
 *
 * The current year is always asked for; next year's row is written only when
 * HMRC has set a status for it (`futureYears=true`; HMRC says availability
 * after the current year varies), so a missing row means HMRC has said
 * nothing, never "No Status". MTD Mandated or MTD Voluntary means quarterly
 * updates are expected that year; the others mean none. The status only ever
 * reaches the client record as a previewed suggestion for the
 * `mtd_income_tax` service that a person applies (OD-40). The table never
 * references `deadlines`. A client deleted takes its rows with it (§26.6:
 * HMRC data is deleted with the client). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const STATUSES = ['mtd_mandated', 'mtd_voluntary', 'annual', 'mtd_exempt', 'digitally_exempt', 'dormant', 'no_status'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1224ItsaStatus: Migration = {
  id: '1224_itsa_status',
  up(db) {
    db.exec(`
CREATE TABLE itsa_status (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- The tax year, '2026-27': the second year is the first plus one.
  tax_year TEXT NOT NULL CHECK (
    tax_year GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
    AND CAST(substr(tax_year, 6, 2) AS INTEGER) = (CAST(substr(tax_year, 1, 4) AS INTEGER) + 1) % 100
  ),
  status TEXT NOT NULL CHECK (status IN (${list(STATUSES)})),
  -- HMRC's statusReason, as HMRC words it; null when HMRC gives none.
  status_reason TEXT CHECK (status_reason IS NULL OR length(trim(status_reason)) BETWEEN 1 AND 200),
  -- HMRC's submittedOn: when the status was set (an instant, ISO 8601, as given).
  submitted_on TEXT CHECK (submitted_on IS NULL OR submitted_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'),
  -- HMRC's businessIncome2YearsPrior, the qualifying income, in whole pence; null when HMRC gives none.
  qualifying_income_pence INTEGER CHECK (qualifying_income_pence IS NULL OR qualifying_income_pence >= 0),
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK (last_seen_at >= first_seen_at),
  -- One status per client, tax year and environment, which the sync replaces; also the index a client delete walks.
  UNIQUE (client_id, environment, tax_year)
) STRICT;
`)
  }
}
