/**
 * The import domain's tables:
 *
 *  - import_batches: each run of the workbook import that was written: the
 *    file (name, SHA-256, size), the adapter that read it, the plan's
 *    fingerprint (what was previewed is what was written), who committed
 *    it, and whether it was undone since. A person named here can't be
 *    removed from the practice while it names them.
 *  - import_links: which source row each imported record came from
 *    (source system, table, the source's own key → the row's id), with the
 *    values the source gave last time as the base for the next import's
 *    three-way merge, so a re-import updates rather than duplicates and a
 *    CRM edit is kept.
 *  - import_changes: every insert, update and link an import made, in
 *    order, with the row before and after, so the latest import can be
 *    undone exactly. Append-only by use; nothing here cascades to clients,
 *    because the journal must outlive what it describes.
 *
 * Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW } from '../../sql'

export const migration1001Import: Migration = {
  id: '1001_import',
  up(db) {
    db.exec(`
CREATE TABLE import_batches (
  id INTEGER PRIMARY KEY,
  batch_uid TEXT NOT NULL UNIQUE,
  adapter_id TEXT NOT NULL CHECK (length(adapter_id) > 0),
  adapter_version TEXT NOT NULL,
  source_system TEXT NOT NULL CHECK (length(source_system) > 0),
  file_name TEXT NOT NULL,
  file_sha256 TEXT NOT NULL CHECK (length(file_sha256) = 64),
  file_size INTEGER NOT NULL CHECK (file_size >= 0),
  -- The practice's calendar day the plan was made for.
  plan_date TEXT NOT NULL,
  plan_fingerprint TEXT NOT NULL CHECK (length(plan_fingerprint) = 64),
  status TEXT NOT NULL CHECK (status IN ('committed', 'undone')),
  stats_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(stats_json)),
  committed_at TEXT NOT NULL DEFAULT ${NOW},
  committed_by INTEGER REFERENCES users(id),
  undone_at TEXT,
  undone_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  CHECK ((status = 'undone') = (undone_at IS NOT NULL))
) STRICT;
CREATE INDEX import_batches_status ON import_batches(status, id);
CREATE INDEX import_batches_committed_by ON import_batches(committed_by) WHERE committed_by IS NOT NULL;
CREATE INDEX import_batches_undone_by ON import_batches(undone_by) WHERE undone_by IS NOT NULL;

CREATE TABLE import_links (
  id INTEGER PRIMARY KEY,
  source_system TEXT NOT NULL,
  entity_table TEXT NOT NULL,
  external_key TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  -- The values the source gave last time (sealed values as a fingerprint), the merge base next time.
  snapshot_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(snapshot_json)),
  first_batch_id INTEGER REFERENCES import_batches(id),
  last_batch_id INTEGER REFERENCES import_batches(id),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (source_system, entity_table, external_key)
) STRICT;
CREATE INDEX import_links_entity ON import_links(entity_table, entity_id);

CREATE TABLE import_changes (
  id INTEGER PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES import_batches(id),
  entity_table TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  external_key TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('insert', 'update', 'link')),
  before_json TEXT CHECK (before_json IS NULL OR json_valid(before_json)),
  after_json TEXT CHECK (after_json IS NULL OR json_valid(after_json)),
  -- 1 when this change created the link row (undo removes it); otherwise the link before, to put back.
  link_created INTEGER NOT NULL DEFAULT 0 CHECK (link_created IN (0, 1)),
  prev_link_json TEXT CHECK (prev_link_json IS NULL OR json_valid(prev_link_json)),
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE INDEX import_changes_batch ON import_changes(batch_id, id);
CREATE INDEX import_changes_entity ON import_changes(entity_table, entity_id);
`)
  }
}
