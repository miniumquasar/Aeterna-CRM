/**
 * import_batches.plan_date is the practice's calendar day an import's plan
 * was made for, but 1001_import gave it no date check (GAP-SC-06). A CHECK
 * can't be added to a table that exists without rebuilding it, so two
 * triggers apply dateCheck()'s rule (src/main/db/sql.ts) to new writes
 * instead: an import written, or a plan date changed, must be a real
 * calendar day, 'YYYY-MM-DD', or the write is refused.
 *
 * Rows already there are left exactly as they are: nothing is rebuilt, so no
 * user data is at risk, and an import with an unreadable plan date can still
 * be undone (undo changes its status, not its plan date). The log says how
 * many there are: a warning when there are any.
 *
 * The triggers refuse a value unless dateCheck()'s condition is true. A
 * CHECK passes a NULL result, and SQLite's date() is NULL for a month or day
 * out of range, so a dateCheck() CHECK made before the helper compared with
 * IS (GAP-SC-17) lets '2026-13-01' through; these triggers refuse it, with
 * either form of the condition. A NULL plan date passes them and is refused
 * by the column's NOT NULL.
 */
import type { Migration } from '../../migrate'
import { dateCheck } from '../../sql'

/** dateCheck()'s condition on `expr`, without the CHECK keyword: 1 for a real calendar day or NULL, else 0 or NULL. */
const civilDate = (expr: string): string => dateCheck(expr).replace(/^CHECK /, '')

const REFUSED = 'An import’s plan date must be a real calendar day, written YYYY-MM-DD.'

export const migration1002PlanDateCheck: Migration = {
  id: '1002_plan_date_check',
  up(db, log) {
    const failing = db.prepare(`SELECT count(*) FROM import_batches WHERE ${civilDate('plan_date')} IS NOT 1`).pluck().get() as number
    db.exec(`
CREATE TRIGGER import_batches_plan_date_insert BEFORE INSERT ON import_batches
WHEN ${civilDate('NEW.plan_date')} IS NOT 1
BEGIN SELECT RAISE(ABORT, '${REFUSED}'); END;
CREATE TRIGGER import_batches_plan_date_update BEFORE UPDATE OF plan_date ON import_batches
WHEN ${civilDate('NEW.plan_date')} IS NOT 1
BEGIN SELECT RAISE(ABORT, '${REFUSED}'); END;
`)
    const line = `Migration 1002_plan_date_check: ${failing} existing import(s) with a plan date that isn’t a real calendar day, left as they are; new plan dates are checked.`
    if (failing > 0) log.warn(line)
    else log.info(line)
  }
}
