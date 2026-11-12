/**
 * OD-9, GAP-SC-06: an instant (`*_at`) is stored as ISO 8601 UTC with
 * milliseconds, '2026-10-20T15:36:18.992Z', but no table checked its shape, so
 * a civil date, a time without its 'Z' or plain text could be saved and then
 * sort or compare wrongly as text. This migration gives every table of the
 * range 0600–0799 (work and AML) the two triggers instantTriggers() writes: a
 * new row, or a changed instant, must be NULL or a real instant of that shape.
 * 0302_instant_shape and 0504_instant_shape did the same for 0001–0599.
 *
 * It lives in the AML folder because it runs after the range's last
 * migration (0702_issue_notes); the work folder would run before aml_checks
 * exists on a new database and before data_issues gains status_at.
 *
 * The range adds one instant to a table of a lower range: 0702 gives the core
 * table data_issues `status_at`. 0302 made data_issues' pair for its first five
 * instants, and the trigger names are per table, so that pair is dropped and
 * made again here with all six columns.
 *
 * Rows already there are left exactly as they are: nothing is rebuilt, and
 * an update checks only an instant whose value it changes. The log says how
 * many rows hold an instant of another shape: a warning when there are any.
 */
import type { Migration } from '../../migrate'
import { instantCondition, instantTriggers } from '../../sql'

/** Every `*_at` column of the range's own tables, as 0601 and 0701 made them. */
export const RANGE_0600_0799_INSTANTS: Readonly<Record<string, readonly string[]>> = {
  tasks: ['done_at', 'created_at', 'updated_at'],
  invoices: ['cancelled_at', 'issued_at', 'created_at', 'updated_at'],
  invoice_lines: ['created_at'],
  receipts: ['created_at', 'updated_at'],
  wip_entries: ['created_at', 'updated_at'],
  aml_checks: ['created_at', 'updated_at']
}

/** data_issues' instants once 0702 has added `status_at`: 0302's five, then the new one. */
export const DATA_ISSUES_INSTANTS: readonly string[] = ['first_seen_at', 'last_seen_at', 'resolved_at', 'created_at', 'updated_at', 'status_at']

/** The column 0702 added; 0302 counted the others when it ran. */
const DATA_ISSUES_ADDED = ['status_at'] as const

const oddRows = (db: Parameters<Migration['up']>[0], table: string, columns: readonly string[]): number => {
  const bad = columns.map((c) => `${instantCondition(c)} IS NOT 1`).join(' OR ')
  return db.prepare(`SELECT count(*) FROM ${table} WHERE ${bad}`).pluck().get() as number
}

export const migration0703InstantShape: Migration = {
  id: '0703_instant_shape',
  up(db, log) {
    let odd = 0
    for (const [table, columns] of Object.entries(RANGE_0600_0799_INSTANTS)) {
      odd += oddRows(db, table, columns)
      db.exec(instantTriggers(table, columns))
    }
    odd += oddRows(db, 'data_issues', DATA_ISSUES_ADDED)
    db.exec(`
DROP TRIGGER data_issues_instant_insert;
DROP TRIGGER data_issues_instant_update;
${instantTriggers('data_issues', DATA_ISSUES_INSTANTS)}`)
    const line = `Migration 0703_instant_shape: ${odd} existing row(s) in work and AML hold a time of another shape, left as they are; new times are checked.`
    if (odd > 0) log.warn(line)
    else log.info(line)
  }
}
