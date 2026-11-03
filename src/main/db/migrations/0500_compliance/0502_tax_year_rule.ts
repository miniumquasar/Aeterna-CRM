/**
 * 0501_compliance checks a tax year's shape only, 'YYYY-YY', so '2026-99'
 * passes though no tax year runs from 2026 to 2099 (GAP-SC-06). A CHECK
 * can't be added to a table that exists without rebuilding it, so triggers
 * apply the whole rule to new writes instead, on every column 0501 built
 * with its TAX_YEAR() helper: deadlines.tax_year and
 * hmrc_submission_log.tax_year. A tax year written, or changed, must be
 * 'YYYY-YY' with its last two digits the first year plus one (mod 100, so
 * 2099-00 runs on), or the write is refused. 0412_tax_year_rule does the same
 * for the clients columns, so with this one every TAX_YEAR() column checks
 * the rule on new writes.
 *
 * Each column has its own two triggers, and an update is checked only when
 * it writes the tax year, so closing a deadline, or changing a submission's
 * notes, never trips over an unchecked year already on the row.
 *
 * Rows already there are left exactly as they are: nothing is rebuilt, so no
 * user data is at risk. The log says how many tax years fail the rule: a
 * warning when there are any. The app's own writes already give a tax year
 * that runs on: the deadline rules work it out from a date (taxYearOf() and
 * taxYearEndingIn() in src/shared/domain/deadlines.ts), the import reads it
 * through normaliseTaxYear() or works it out from the period end, and the
 * HMRC submissions log reads it through normaliseTaxYear()
 * (src/shared/contracts/clients.ts). So these triggers hold the rule for
 * writes from anywhere else.
 *
 * A NULL tax year passes the triggers: neither column needs one.
 */
import type { Migration } from '../../migrate'

/** Every column 0501 built with TAX_YEAR(), as [table, column]. Written out so this migration never changes once released. */
const COLUMNS = [
  ['deadlines', 'tax_year'],
  ['hmrc_submission_log', 'tax_year']
] as const

/** 1 when `expr` is NULL or a tax year that runs on ('2025-26'), else 0. */
const runsOn = (expr: string): string =>
  `(${expr} IS NULL OR (${expr} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND CAST(substr(${expr}, 6, 2) AS INTEGER) = (CAST(substr(${expr}, 1, 4) AS INTEGER) + 1) % 100))`

const REFUSED = 'A tax year must run from one year to the next, written YYYY-YY, like 2025-26.'

export const migration0502TaxYearRule: Migration = {
  id: '0502_tax_year_rule',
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
    const line = `Migration 0502_tax_year_rule: ${total} existing tax year(s) whose second year doesn’t follow the first (${each}), left as they are; new tax years are checked.`
    if (total > 0) log.warn(line)
    else log.info(line)
  }
}
