/**
 * The self-employment and property businesses HMRC holds for each client
 * under Making Tax Digital for Income Tax (07 §27.2 row 1225, §25.1 Business
 * Details 2.0 reads, R2, C11.2):
 *
 *  - itsa_businesses: one row per client, HMRC business and environment,
 *    holding what HMRC's Business Details API last returned for it, which
 *    the sync replaces: HMRC's `businessId` ('XAIS12345678901'), the type of
 *    business (self-employment, UK property, foreign property, or property
 *    HMRC has not yet said which; stored as snake_case keys), the trading
 *    name (self-employment only; HMRC gives none for property), the start
 *    and end dates HMRC holds (`commencementDate`, `cessationDate`), cash or
 *    accruals when HMRC gives it, the quarterly period type the client chose
 *    (standard quarters ending on the 5th, or calendar quarters ending on
 *    the last day of the month) with the tax year it was chosen for, and the
 *    latency HMRC gives a new business: the date it ends and, for each of the
 *    two tax years it covers, whether the business reports annually or
 *    quarterly. The screen says "reporting annually until …", never the word
 *    *latent*.
 *
 * The latency details come as a whole or not at all. A business that
 * disappears from HMRC's answer keeps its row until the next answer the sync
 * accepts, which replaces the client's set. The table never references
 * `deadlines`: the quarterly slots come from `itsa_obligations` (1226). A
 * client deleted takes its rows with it (§26.6: HMRC data is deleted with the
 * client). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const TYPES = ['self_employment', 'uk_property', 'foreign_property', 'property_unspecified'] as const
const ACCOUNTING_TYPES = ['cash', 'accruals'] as const
const QUARTERLY_PERIOD_TYPES = ['standard', 'calendar'] as const
const LATENCY_INDICATORS = ['annual', 'quarterly'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** A CHECK that `column` is null or a tax year, '2026-27', whose second year is the first plus one. */
const taxYearCheck = (column: string): string => `CHECK (${column} IS NULL OR (
    ${column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
    AND CAST(substr(${column}, 6, 2) AS INTEGER) = (CAST(substr(${column}, 1, 4) AS INTEGER) + 1) % 100
  ))`

export const migration1225ItsaBusinesses: Migration = {
  id: '1225_itsa_businesses',
  up(db) {
    db.exec(`
CREATE TABLE itsa_businesses (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- HMRC's businessId: X, a letter or digit, IS, then 11 digits ('XAIS12345678901').
  business_id TEXT NOT NULL CHECK (business_id GLOB 'X[A-Z0-9]IS[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  -- HMRC's typeOfBusiness, as a key ('self-employment' is stored 'self_employment').
  type_of_business TEXT NOT NULL CHECK (type_of_business IN (${list(TYPES)})),
  -- HMRC's tradingName, as HMRC holds it; null when HMRC gives none (property businesses).
  trading_name TEXT CHECK (trading_name IS NULL OR length(trim(trading_name)) BETWEEN 1 AND 105),
  -- HMRC's commencementDate and cessationDate: when the business started and stopped.
  commencement_date TEXT ${dateCheck('commencement_date')},
  cessation_date TEXT ${dateCheck('cessation_date')},
  -- Cash or accruals, when HMRC gives it.
  accounting_type TEXT CHECK (accounting_type IS NULL OR accounting_type IN (${list(ACCOUNTING_TYPES)})),
  -- HMRC's quarterlyTypeChoice: standard (quarters to the 5th) or calendar (to the month end), and the tax year chosen for.
  quarterly_period_type TEXT CHECK (quarterly_period_type IS NULL OR quarterly_period_type IN (${list(QUARTERLY_PERIOD_TYPES)})),
  quarterly_type_tax_year TEXT ${taxYearCheck('quarterly_type_tax_year')},
  -- HMRC's latencyDetails: when latency ends, and annual or quarterly reporting in each of the two years it covers.
  latency_end_date TEXT ${dateCheck('latency_end_date')},
  latency_tax_year_1 TEXT ${taxYearCheck('latency_tax_year_1')},
  latency_indicator_1 TEXT CHECK (latency_indicator_1 IS NULL OR latency_indicator_1 IN (${list(LATENCY_INDICATORS)})),
  latency_tax_year_2 TEXT ${taxYearCheck('latency_tax_year_2')},
  latency_indicator_2 TEXT CHECK (latency_indicator_2 IS NULL OR latency_indicator_2 IN (${list(LATENCY_INDICATORS)})),
  -- When the CRM first and last saw HMRC return it (instants, ISO 8601 UTC).
  first_seen_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK (cessation_date IS NULL OR commencement_date IS NULL OR cessation_date >= commencement_date),
  CHECK (quarterly_type_tax_year IS NULL OR quarterly_period_type IS NOT NULL),
  -- The latency details come whole or not at all, the second year following the first.
  CHECK (
    (latency_end_date IS NULL AND latency_tax_year_1 IS NULL AND latency_indicator_1 IS NULL AND latency_tax_year_2 IS NULL AND latency_indicator_2 IS NULL)
    OR (latency_end_date IS NOT NULL AND latency_tax_year_1 IS NOT NULL AND latency_indicator_1 IS NOT NULL AND latency_tax_year_2 IS NOT NULL AND latency_indicator_2 IS NOT NULL
      AND CAST(substr(latency_tax_year_2, 1, 4) AS INTEGER) = CAST(substr(latency_tax_year_1, 1, 4) AS INTEGER) + 1)
  ),
  CHECK (last_seen_at >= first_seen_at),
  -- One row per client, HMRC business and environment, which the sync replaces; also the index a client delete walks.
  UNIQUE (client_id, environment, business_id)
) STRICT;
`)
  }
}
