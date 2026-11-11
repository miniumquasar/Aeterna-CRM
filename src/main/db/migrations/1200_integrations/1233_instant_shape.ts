/**
 * OD-9, GAP-SC-06: an instant (`*_at`) is stored as ISO 8601 UTC with
 * milliseconds, '2026-10-20T15:36:18.992Z', but no table checked its shape, so
 * a civil date, a time without its 'Z' or plain text could be saved and then
 * sort or compare wrongly as text. This migration gives every table of the
 * range 1200–1299 (Companies House, the assistant and HMRC) the two triggers
 * instantTriggers() writes: a new row, or a changed instant, must be NULL or a
 * real instant of that shape. 0302, 0504, 0703, 0902 and 1103 did the same for
 * 0001–1199, so with this one every range is covered.
 *
 * It runs after the range's last migration (1232_itsa_biss). No migration of
 * the range adds an instant to a lower range's table, so no earlier pair is
 * remade.
 *
 * Three instants are not ours and are left out: Companies House's
 * `ch_changes.published_at`, HMRC's `vat_returns.processed_at` (its
 * processingDate) and HMRC's `itsa_calculations.calculated_at` (its
 * calculationTimestamp). Each is stored as the service gave it, which need not
 * have milliseconds or a 'Z'; refusing one would lose an accepted VAT return's
 * receipt or a sync's answer. OD-9 checks the instants the app writes itself
 * with nowIso() or NOW; these keep the CHECKs their own migrations gave them.
 *
 * Rows already there are left exactly as they are: nothing is rebuilt, and
 * an update checks only an instant whose value it changes. The log says how
 * many rows hold an instant of another shape: a warning when there are any.
 */
import type { Migration } from '../../migrate'
import { instantCondition, instantTriggers } from '../../sql'

/** Every `*_at` column of the range's own tables that the app writes, as 1201 to 1232 made them. */
export const RANGE_1200_1299_INSTANTS: Readonly<Record<string, readonly string[]>> = {
  ch_company_state: ['checked_at', 'created_at', 'updated_at'],
  ch_changes: ['found_at', 'created_at'],
  assistant_conversations: ['created_at', 'updated_at'],
  assistant_messages: ['created_at'],
  hmrc_connections: ['granted_at', 'grant_expires_at', 'last_refreshed_at', 'refresh_lease_started_at', 'created_at', 'updated_at'],
  hmrc_api_log: ['requested_at', 'created_at'],
  hmrc_relationships: ['last_attempt_at', 'last_good_at', 'identity_confirmed_at', 'created_at', 'updated_at'],
  hmrc_invitations: ['created_at', 'updated_at'],
  vat_obligations: ['first_seen_at', 'last_seen_at'],
  vat_liabilities: ['first_seen_at', 'last_seen_at'],
  vat_payments: ['first_seen_at', 'last_seen_at'],
  vat_penalties: ['first_seen_at', 'last_seen_at'],
  vat_customer_info: ['first_seen_at', 'last_seen_at'],
  vat_returns: ['confirmed_at', 'created_at', 'updated_at'],
  hmrc_payment_journeys: ['started_at', 'status_checked_at', 'updated_at'],
  hmrc_sync_runs: ['started_at', 'heartbeat_at', 'finished_at'],
  hmrc_snapshots: ['fetched_at', 'decided_at'],
  itsa_status: ['first_seen_at', 'last_seen_at'],
  itsa_businesses: ['first_seen_at', 'last_seen_at'],
  itsa_obligations: ['first_seen_at', 'last_seen_at'],
  itsa_calculations: ['retrieved_at', 'first_seen_at', 'last_seen_at'],
  sa_account_snapshots: ['retrieved_at', 'changed_at'],
  sa_penalties: ['first_seen_at', 'last_seen_at'],
  vat_return_drafts: ['created_at', 'updated_at'],
  itsa_biss: ['first_seen_at', 'last_seen_at']
}

/** The instants the range stores as Companies House or HMRC gave them, by table: not checked. */
export const RANGE_1200_1299_GIVEN_INSTANTS: Readonly<Record<string, readonly string[]>> = {
  ch_changes: ['published_at'],
  vat_returns: ['processed_at'],
  itsa_calculations: ['calculated_at']
}

const oddRows = (db: Parameters<Migration['up']>[0], table: string, columns: readonly string[]): number => {
  const bad = columns.map((c) => `${instantCondition(c)} IS NOT 1`).join(' OR ')
  return db.prepare(`SELECT count(*) FROM ${table} WHERE ${bad}`).pluck().get() as number
}

export const migration1233InstantShape: Migration = {
  id: '1233_instant_shape',
  up(db, log) {
    let odd = 0
    for (const [table, columns] of Object.entries(RANGE_1200_1299_INSTANTS)) {
      odd += oddRows(db, table, columns)
      db.exec(instantTriggers(table, columns))
    }
    const line = `Migration 1233_instant_shape: ${odd} existing row(s) in integrations hold a time of another shape, left as they are; new times are checked.`
    if (odd > 0) log.warn(line)
    else log.info(line)
  }
}
