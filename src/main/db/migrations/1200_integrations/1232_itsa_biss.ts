/**
 * The year-to-date summary HMRC holds for each business of a client under
 * Making Tax Digital for Income Tax (OD-73 (a); 07 §27.2 row 1232, §25.1
 * Business Income Source Summary 3.0 reads, R2):
 *
 *  - itsa_biss: one row per client, HMRC business, tax year and environment,
 *    holding what HMRC's Business Income Source Summary last returned for it,
 *    which the sync replaces: HMRC's `businessId` ('XAIS12345678901'), the
 *    type of business HMRC was asked for (self-employment, UK property or
 *    foreign property, stored as snake_case keys; a property business HMRC
 *    has not yet said the kind of cannot be asked for, so it has no row),
 *    the tax year ('2026-27'), and the totals from the quarterly updates HMRC
 *    has received so far, in whole pence: income, expenses, additions and
 *    deductions (each null when HMRC gives none), and the net and taxable
 *    profit and the net and taxable loss (0 when HMRC gives none; never
 *    negative, a loss is its own figure).
 *
 * It is the only in-year profit figure a supporting agent may see, so the
 * sync reads it for main and supporting agents alike (07 §25.1, §27.3). The
 * figures are HMRC's, shown as HMRC's; nothing here files anything, and no
 * NINO, token or response body is kept. A business HMRC has nothing for yet
 * has no row. A client deleted takes its rows with it (§26.6: HMRC data is
 * deleted with the client). The table never references `deadlines` or
 * `itsa_businesses`, whose rows the sync replaces. Nothing existing is
 * changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
// HMRC's typeOfBusiness for this API: self-employment, uk-property, foreign-property.
const TYPES = ['self_employment', 'uk_property', 'foreign_property'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** A figure that is always there: whole pence, never negative. */
const amount = (column: string): string => `${column} INTEGER NOT NULL DEFAULT 0 CHECK (${column} >= 0)`

export const migration1232ItsaBiss: Migration = {
  id: '1232_itsa_biss',
  up(db) {
    db.exec(`
CREATE TABLE itsa_biss (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's businessId: X, a letter or digit, IS, then 11 digits ('XAIS12345678901').
  business_id TEXT NOT NULL CHECK (business_id GLOB 'X[A-Z0-9]IS[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  -- The type of business HMRC was asked for, as a key ('self-employment' is stored 'self_employment').
  type_of_business TEXT NOT NULL CHECK (type_of_business IN (${list(TYPES)})),
  -- The tax year, '2026-27': the second year is the first plus one.
  tax_year TEXT NOT NULL CHECK (
    tax_year GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
    AND CAST(substr(tax_year, 6, 2) AS INTEGER) = (CAST(substr(tax_year, 1, 4) AS INTEGER) + 1) % 100
  ),
  -- HMRC's totals for the year so far, in whole pence; null when HMRC gives none.
  income_pence INTEGER,
  expenses_pence INTEGER,
  additions_pence INTEGER,
  deductions_pence INTEGER,
  -- HMRC's profit and loss for the year so far, net and taxable, in whole pence; 0 when HMRC gives none.
  ${amount('net_profit_pence')},
  ${amount('taxable_profit_pence')},
  ${amount('net_loss_pence')},
  ${amount('taxable_loss_pence')},
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK (last_seen_at >= first_seen_at),
  -- One row per client, HMRC business, tax year and environment, which the sync replaces; also the index a client delete walks.
  UNIQUE (client_id, environment, business_id, tax_year)
) STRICT;
`)
  }
}
