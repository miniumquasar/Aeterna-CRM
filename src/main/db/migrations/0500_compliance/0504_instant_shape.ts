/**
 * OD-9, GAP-SC-06: an instant (`*_at`) is stored as ISO 8601 UTC with
 * milliseconds, '2026-10-20T15:36:18.992Z', but no table checked its shape, so
 * a civil date, a time without its 'Z' or plain text could be saved and then
 * sort or compare wrongly as text. This migration gives every table of the
 * range 0400–0599 (clients and compliance) the two triggers instantTriggers()
 * writes: a new row, or a changed instant, must be NULL or a real instant of
 * that shape. 0302_instant_shape did the same for 0001–0399.
 *
 * It lives in the compliance folder because it runs after the last table of
 * the range is made (0501_compliance); the clients folder would run before
 * deadlines, hmrc_submission_log and onboarding_marks exist on a new database.
 * The range adds no `*_at` column to a table of a lower range (0410 and 0414
 * add civil dates to clients), so no earlier pair of triggers is remade here.
 *
 * Rows already there are left exactly as they are: nothing is rebuilt, and
 * an update checks only an instant whose value it changes. The log says how
 * many rows hold an instant of another shape: a warning when there are any.
 */
import type { Migration } from '../../migrate'
import { instantCondition, instantTriggers } from '../../sql'

/** Every `*_at` column of the range's tables, as 0410 to 0503 made them. */
export const RANGE_0400_0599_INSTANTS: Readonly<Record<string, readonly string[]>> = {
  client_other_names: ['created_at', 'updated_at'],
  client_links: ['created_at', 'updated_at'],
  payroll_schemes: ['created_at', 'updated_at'],
  payroll_scheme_years: ['created_at', 'updated_at'],
  pension_schemes: ['created_at', 'updated_at'],
  sa_registrations: ['created_at', 'updated_at'],
  client_income_sources: ['created_at', 'updated_at'],
  client_members: ['created_at', 'updated_at'],
  deadlines: ['done_at', 'created_at', 'updated_at'],
  hmrc_submission_log: ['created_at', 'updated_at'],
  onboarding_marks: ['created_at', 'updated_at']
}

export const migration0504InstantShape: Migration = {
  id: '0504_instant_shape',
  up(db, log) {
    let odd = 0
    for (const [table, columns] of Object.entries(RANGE_0400_0599_INSTANTS)) {
      const bad = columns.map((c) => `${instantCondition(c)} IS NOT 1`).join(' OR ')
      odd += db.prepare(`SELECT count(*) FROM ${table} WHERE ${bad}`).pluck().get() as number
      db.exec(instantTriggers(table, columns))
    }
    const line = `Migration 0504_instant_shape: ${odd} existing row(s) in clients and compliance hold a time of another shape, left as they are; new times are checked.`
    if (odd > 0) log.warn(line)
    else log.info(line)
  }
}
