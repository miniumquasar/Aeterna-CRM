/**
 * The backup domain's tables.
 *
 *   backups                 every backup made on this PC (or found in its backup
 *                           folder): the file, what it holds, the key it needs,
 *                           and the result of its latest test
 *   backup_document_hashes  the fingerprint of each document already read, by its
 *                           place in the documents folder, so a backup reads only
 *                           documents that changed
 *   recovery_sheets         each time the database key's recovery sheet was saved
 *                           or printed, and by whom; the key itself is never stored
 *                           here (only its fingerprint, which is printed on the sheet)
 */
import type { Migration } from '../../migrate'
import { NOW, TIMESTAMPS } from '../../sql'

export const migration0301Backups: Migration = {
  id: '0301_backups',
  up(db) {
    db.exec(`
CREATE TABLE backups (
  id INTEGER PRIMARY KEY,
  file_name TEXT NOT NULL CHECK (length(file_name) > 0),
  file_path TEXT NOT NULL UNIQUE CHECK (length(file_path) > 0),
  folder TEXT NOT NULL CHECK (length(folder) > 0),
  kind TEXT NOT NULL CHECK (kind IN ('automatic', 'manual')),
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  key_fingerprint TEXT NOT NULL CHECK (key_fingerprint GLOB '[0-9A-F][0-9A-F][0-9A-F][0-9A-F]-[0-9A-F][0-9A-F][0-9A-F][0-9A-F]'),
  app_version TEXT NOT NULL,
  -- The newest schema change in the backed-up database.
  schema_version TEXT,
  clients INTEGER NOT NULL DEFAULT 0 CHECK (clients >= 0),
  documents INTEGER NOT NULL DEFAULT 0 CHECK (documents >= 0),
  documents_bytes INTEGER NOT NULL DEFAULT 0 CHECK (documents_bytes >= 0),
  documents_missing INTEGER NOT NULL DEFAULT 0 CHECK (documents_missing >= 0),
  new_documents INTEGER NOT NULL DEFAULT 0 CHECK (new_documents >= 0),
  note TEXT,
  -- Who pressed Back up now; null for an automatic backup or one found in the folder.
  made_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  tested_at TEXT,
  test_ok INTEGER CHECK (test_ok IS NULL OR test_ok IN (0, 1)),
  test_summary TEXT,
  test_problems TEXT CHECK (test_problems IS NULL OR json_valid(test_problems)),
  tested_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  CHECK ((tested_at IS NULL) = (test_ok IS NULL))
) STRICT;
CREATE INDEX backups_created ON backups(created_at);
CREATE INDEX backups_kind ON backups(kind, created_at);

CREATE TABLE backup_document_hashes (
  -- The document's place in the documents folder, with forward slashes.
  rel TEXT PRIMARY KEY CHECK (length(rel) > 0),
  size INTEGER NOT NULL CHECK (size >= 0),
  mtime_ms REAL NOT NULL,
  ctime_ms REAL NOT NULL,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;

CREATE TABLE recovery_sheets (
  id INTEGER PRIMARY KEY,
  key_fingerprint TEXT NOT NULL CHECK (key_fingerprint GLOB '[0-9A-F][0-9A-F][0-9A-F][0-9A-F]-[0-9A-F][0-9A-F][0-9A-F][0-9A-F]'),
  method TEXT NOT NULL CHECK (method IN ('pdf', 'print')),
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- Kept as it was, so the record still names a person whose account has since gone.
  user_name TEXT NOT NULL CHECK (length(trim(user_name)) > 0),
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE INDEX recovery_sheets_key ON recovery_sheets(key_fingerprint, created_at);
`)
  }
}
