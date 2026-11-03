/**
 * 0410_client_registers checks a tax year's shape only, 'YYYY-YY', so
 * '2026-99' passes though no tax year runs from 2026 to 2099 (GAP-SC-06).
 * A CHECK can't be added to a table that exists without rebuilding it, so
 * triggers apply the whole rule to new writes instead, on every column 0410
 * built with its TAX_YEAR() helper: payroll_scheme_years.tax_year and
 * sa_registrations.first_year_on_file and last_year_on_file. A tax year
 * written, or changed, must be 'YYYY-YY' with its last two digits the first
 * year plus one (mod 100, so 2099-00 runs on), or the write is refused.
 *
 * Each column has its own two triggers, and an update is checked only on
 * the columns it writes, so a change to a registration's notes never trips
 * over an unchecked year already on it.
 *
 * Rows already there are left exactly as they are: nothing is rebuilt, so
 * no user data is at risk. The log says how many tax years fail the rule: a
 * warning when there are any. The app's own writes (the client file's
 * registers and the import) already go through normaliseTaxYear()
 * (src/shared/contracts/clients.ts), which applies the same rule, so these
 * triggers hold it for writes from anywhere else.
 *
 * A NULL tax year passes the triggers: the first and last years on file may
 * be blank, and a payroll year's NOT NULL refuses a missing one.
 */
import type { Migration } from '../../migrate'

/** Every column 0410 built with TAX_YEAR(), as [table, column]. Written out so this migration never changes once released. */
const COLUMNS = [
  ['payroll_scheme_years', 'tax_year'],
  ['sa_registrations', 'first_year_on_file'],
  ['sa_registrations', 'last_year_on_file']
] as const

/** 1 when `expr` is NULL or a tax year that runs on ('2025-26'), else 0. */
const runsOn = (expr: string): string =>
  `(${expr} IS NULL OR (${expr} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND CAST(substr(${expr}, 6, 2) AS INTEGER) = (CAST(substr(${expr}, 1, 4) AS INTEGER) + 1) % 100))`

const REFUSED = 'A tax year must run from one year to the next, written YYYY-YY, like 2025-26.'

export const migration0412TaxYearRule: Migration = {
  id: '0412_tax_year_rule',
  up(db, log) {
    const counts = COLUMNS.map(([table, column]) => {
      const failing = db.prepare(`SELECT count(*) FROM ${table} WHERE ${runsOn(column)} IS NOT 1`).pluck().get() as number
      return { table, column, failing }
    })
    db.exec(
      COLUMNS.map(
        ([table, column]) => `
CREATE TRIGGER ${table}_${column}_insert BEFORE INSERT ON ${table}
WHEN ${runsOn(`NEW.${column}`)} IS NOT 1
BEGIN SELECT RAISE(ABORT, '${REFUSED}'); END;
CREATE TRIGGER ${table}_${column}_update BEFORE UPDATE OF ${column} ON ${table}
WHEN ${runsOn(`NEW.${column}`)} IS NOT 1
BEGIN SELECT RAISE(ABORT, '${REFUSED}'); END;`
      ).join('\n')
    )
    const total = counts.reduce((n, c) => n + c.failing, 0)
    const each = counts.map((c) => `${c.table}.${c.column} ${c.failing}`).join(', ')
    const line = `Migration 0412_tax_year_rule: ${total} existing tax year(s) whose second year doesn’t follow the first (${each}), left as they are; new tax years are checked.`
    if (total > 0) log.warn(line)
    else log.info(line)
  }
}
