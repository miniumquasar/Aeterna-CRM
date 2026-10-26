/**
 * The licence's two tables.
 *
 *   licence_state  one row: the sealed licence state (one of the copies kept
 *                  on this PC; see src/main/licence/store.ts). It is written
 *                  only by the licence service, never edited by hand: an
 *                  edited copy fails its seal and counts for nothing.
 *   licence_keys   each key entered on this PC, with who entered it and when,
 *                  for the key history on the Licence screen. The keys
 *                  themselves live in the sealed state; this is the record.
 */
import type { Migration } from '../../migrate'
import { NOW, boolCheck, dateCheck } from '../../sql'

export const migration0201Licence: Migration = {
  id: '0201_licence',
  up(db) {
    db.exec(`
CREATE TABLE licence_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sealed TEXT NOT NULL CHECK (json_valid(sealed)),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;

CREATE TABLE licence_keys (
  id INTEGER PRIMARY KEY,
  -- '<signing key id>:<serial>', as the key itself carries them.
  key_id TEXT NOT NULL UNIQUE CHECK (key_id GLOB '[0-9]*:[0-9]*'),
  serial TEXT NOT NULL CHECK (length(serial) > 0),
  kind TEXT NOT NULL CHECK (kind IN ('term', 'clock_reset')),
  firm TEXT NOT NULL,
  term TEXT NOT NULL,
  issued_on TEXT NOT NULL ${dateCheck('issued_on')},
  starts_on TEXT NOT NULL ${dateCheck('starts_on')},
  valid_until TEXT NOT NULL ${dateCheck('valid_until')},
  machine_bound INTEGER NOT NULL DEFAULT 0 ${boolCheck('machine_bound')},
  entered_at TEXT NOT NULL,
  entered_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- Kept as it was, so the history still names a person who has since been removed.
  entered_by_name TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE INDEX licence_keys_entered ON licence_keys(entered_at);
`)
  }
}
