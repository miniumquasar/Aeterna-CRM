/**
 * OD-9, GAP-SC-06: an instant (`*_at`) is stored as ISO 8601 UTC with
 * milliseconds, '2026-10-20T15:36:18.992Z', but no table checked its shape, so
 * a civil date, a time without its 'Z' or plain text could be saved and then
 * sort or compare wrongly as text. This migration gives every table of the
 * range 0800–0999 (comms and references) the two triggers instantTriggers()
 * writes: a new row, or a changed instant, must be NULL or a real instant of
 * that shape. 0302, 0504 and 0703 did the same for 0001–0799.
 *
 * It lives in the references folder because it runs after the range's last
 * migration (0901_references); the comms folder would run before the
 * references tables exist on a new database. Neither domain adds an instant to
 * a lower range's table, so no earlier pair is remade.
 *
 * Rows already there are left exactly as they are: nothing is rebuilt, and
 * an update checks only an instant whose value it changes. The log says how
 * many rows hold an instant of another shape: a warning when there are any.
 */
import type { Migration } from '../../migrate'
import { instantCondition, instantTriggers } from '../../sql'

/** Every `*_at` column of the range's own tables, as 0801 and 0901 made them. */
export const RANGE_0800_0999_INSTANTS: Readonly<Record<string, readonly string[]>> = {
  communications: ['happened_at', 'follow_up_done_at', 'created_at', 'updated_at'],
  email_templates: ['created_at', 'updated_at'],
  documents: ['created_at', 'updated_at'],
  practice_identifiers: ['created_at', 'updated_at'],
  client_identifiers: ['created_at', 'updated_at'],
  agent_authorisations: ['created_at', 'updated_at'],
  vault_keys: ['created_at'],
  credential_consents: ['recorded_at', 'created_at'],
  credential_vault: ['created_at', 'updated_at'],
  credential_secrets: ['last_revealed_at', 'created_at', 'updated_at']
}

const oddRows = (db: Parameters<Migration['up']>[0], table: string, columns: readonly string[]): number => {
  const bad = columns.map((c) => `${instantCondition(c)} IS NOT 1`).join(' OR ')
  return db.prepare(`SELECT count(*) FROM ${table} WHERE ${bad}`).pluck().get() as number
}

export const migration0902InstantShape: Migration = {
  id: '0902_instant_shape',
  up(db, log) {
    let odd = 0
    for (const [table, columns] of Object.entries(RANGE_0800_0999_INSTANTS)) {
      odd += oddRows(db, table, columns)
      db.exec(instantTriggers(table, columns))
    }
    const line = `Migration 0902_instant_shape: ${odd} existing row(s) in comms and references hold a time of another shape, left as they are; new times are checked.`
    if (odd > 0) log.warn(line)
    else log.info(line)
  }
}
