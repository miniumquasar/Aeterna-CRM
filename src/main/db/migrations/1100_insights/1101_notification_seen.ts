/**
 * What each person (or audience) has already been told, so a deadline or a
 * task is announced once as it comes near and once when it is overdue, and
 * never again after it is marked done. The notification itself is in the
 * core `notifications` table; this is the memory beside it.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

export const migration1101NotificationSeen: Migration = {
  id: '1101_notification_seen',
  up(db) {
    db.exec(`
-- recipient is 'user:<id>' or 'audience:<everyone|managers|partners>'; seen_key names
-- the thing announced and its state ('deadline:42:2026-11-30:soon').
CREATE TABLE notification_seen (
  recipient TEXT NOT NULL CHECK (length(recipient) > 0),
  seen_key TEXT NOT NULL CHECK (length(seen_key) > 0),
  seen_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (recipient, seen_key)
) STRICT;
CREATE INDEX notification_seen_time ON notification_seen(seen_at);

-- The bell lists a person's own notifications and those of their audiences.
CREATE INDEX notifications_audience ON notifications(audience, done_at) WHERE audience IS NOT NULL;
CREATE INDEX notifications_kind ON notifications(kind, done_at);
`)
  }
}
