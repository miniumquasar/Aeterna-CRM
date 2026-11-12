/**
 * OD-9, GAP-SC-06: an instant (`*_at`) is stored as ISO 8601 UTC with
 * milliseconds, '2026-10-20T15:36:18.992Z', but no table checked its shape, so
 * a civil date, a time without its 'Z' or plain text could be saved and then
 * sort or compare wrongly as text. This migration gives every table of the
 * range 0001–0399 (core, auth, licence and backup) the two triggers
 * instantTriggers() writes: a new row, or a changed instant, must be NULL or a
 * real instant of that shape.
 *
 * It lives in the backup folder because it runs after the last table of the
 * range is made (0301_backups); auth's folder would run before licence_state,
 * licence_keys and the backup tables exist on a new database.
 * `schema_migrations` is the migration runner's own record (migrate.ts), not a
 * table of the range, and is left out.
 *
 * Rows already there are left exactly as they are: nothing is rebuilt, and
 * an update checks only an instant whose value it changes. The log says how
 * many rows hold an instant of another shape: a warning when there are any.
 */
import type { Migration } from '../../migrate'
import { instantCondition, instantTriggers } from '../../sql'

/** Every `*_at` column of the range's tables, as 0001 to 0301 made them. */
export const RANGE_0001_0399_INSTANTS: Readonly<Record<string, readonly string[]>> = {
  app_meta: ['created_at', 'updated_at'],
  users: ['locked_at', 'last_sign_in_at', 'password_changed_at', 'created_at', 'updated_at'],
  sessions: ['started_at', 'last_seen_at', 'ended_at', 'created_at', 'second_factor_at'],
  invites: ['expires_at', 'accepted_at', 'cancelled_at', 'created_at', 'updated_at'],
  sign_in_events: ['created_at'],
  firm: ['created_at', 'updated_at'],
  settings: ['created_at', 'updated_at'],
  clients: ['created_at', 'updated_at'],
  client_services: ['created_at', 'updated_at'],
  client_contacts: ['created_at', 'updated_at'],
  audit_log: ['created_at'],
  data_issues: ['first_seen_at', 'last_seen_at', 'resolved_at', 'created_at', 'updated_at'],
  notifications: ['read_at', 'done_at', 'created_at', 'updated_at'],
  user_totp: ['confirmed_at', 'created_at', 'updated_at'],
  licence_state: ['created_at', 'updated_at'],
  licence_keys: ['entered_at', 'created_at'],
  backups: ['tested_at', 'created_at', 'updated_at'],
  backup_document_hashes: ['created_at'],
  recovery_sheets: ['created_at']
}

export const migration0302InstantShape: Migration = {
  id: '0302_instant_shape',
  up(db, log) {
    let odd = 0
    for (const [table, columns] of Object.entries(RANGE_0001_0399_INSTANTS)) {
      const bad = columns.map((c) => `${instantCondition(c)} IS NOT 1`).join(' OR ')
      odd += db.prepare(`SELECT count(*) FROM ${table} WHERE ${bad}`).pluck().get() as number
      db.exec(instantTriggers(table, columns))
    }
    const line = `Migration 0302_instant_shape: ${odd} existing row(s) in core, auth, licence and backup hold a time of another shape, left as they are; new times are checked.`
    if (odd > 0) log.warn(line)
    else log.info(line)
  }
}
