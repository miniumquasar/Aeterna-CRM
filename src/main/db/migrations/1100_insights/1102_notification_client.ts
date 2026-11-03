/**
 * Deleting a client removes its notifications (`client_id`, ON DELETE
 * CASCADE in 0001_core), and SQLite finds them by `client_id`: with no index
 * that scans the whole table on every client delete (GAP-SC-03, R-11). This
 * indexes the client link. Most notifications have no client (backups, the
 * licence, an audience), so the index leaves those out, as data_issues_client
 * does; an equality look-up on client_id still uses it.
 *
 * notifications is a core table already given indexes by 1101, so this one
 * is in insights' range too (05_Schema.md §4.3 rule 8). Nothing else changes.
 */
import type { Migration } from '../../migrate'

export const migration1102NotificationClient: Migration = {
  id: '1102_notification_client',
  up(db) {
    db.exec(`
CREATE INDEX notifications_client ON notifications(client_id) WHERE client_id IS NOT NULL;
`)
  }
}
