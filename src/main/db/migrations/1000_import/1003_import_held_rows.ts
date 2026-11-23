/**
 * Held rows (docs/07_Onboarding_Corrections.md §3.2 (c), §7.1; PRD GAP-15;
 * OD-20): the import table `import_held_rows`, one row per workbook row the
 * import held back instead of dropping it: an `Email_Directory` address the
 * workbook never matched to a client (kind `email`), or a `Credentials` login
 * whose client is unknown (kind `login`, never with its password).
 *
 * Each row keeps where it came from (source system, the import link key
 * `email:<EMAIL_ID>` or `login:<CRED_ID>`, the sheet, row and source id), the
 * workbook's `CLIENT_ID` and `MATCH_STATUS` as written (neither a key, neither
 * personal data), the value itself sealed with field-crypto (context
 * 'import_held_rows.payload'), its state (`held`, `attributed`, `discarded`,
 * `expired`), the day it is deleted (the plan date plus the retention days,
 * OD-20), the client and contact it was attributed to, who resolved it and
 * when, and the usual timestamps and who.
 *
 * The value exists only while the row is held: the two table CHECKs refuse a
 * held row without it, a resolved row with it, a held row with a resolution
 * time and a resolved row without one. UNIQUE (source_system, external_key)
 * makes a re-import find the row it held before rather than hold it twice.
 * The rows go with their client; a contact or a person removed only clears
 * the link. Every key has an index, so a delete never scans the table.
 *
 * 1103_instant_shape ran its fixed list before this table existed, so the
 * table makes its own pair of instant triggers (instantTriggers(), OD-9), as
 * 0505_accounting_periods does. Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck, encryptedCheck, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const KINDS = ['email', 'login'] as const
const STATUSES = ['held', 'attributed', 'discarded', 'expired'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** The table's instants, for its own pair of triggers. */
export const IMPORT_HELD_ROWS_INSTANTS = ['resolved_at', 'created_at', 'updated_at'] as const

export const migration1003ImportHeldRows: Migration = {
  id: '1003_import_held_rows',
  up(db) {
    db.exec(`
CREATE TABLE import_held_rows (
  id INTEGER PRIMARY KEY,
  -- As import_links.source_system.
  source_system TEXT NOT NULL,
  -- The import link key: 'email:<EMAIL_ID>' or 'login:<CRED_ID>'.
  external_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN (${list(KINDS)})),
  -- Where in the workbook: shown as "Email_Directory row 212 (EM-0457)".
  source_sheet TEXT NOT NULL,
  source_row INTEGER NOT NULL,
  source_id TEXT NOT NULL,
  -- The workbook's CLIENT_ID and MATCH_STATUS as written; neither is a key.
  client_ref TEXT,
  match_words TEXT,
  -- Sealed JSON, context 'import_held_rows.payload'. Never a password. Only while held.
  payload_enc TEXT ${encryptedCheck('payload_enc')},
  status TEXT NOT NULL DEFAULT 'held' CHECK (status IN (${list(STATUSES)})),
  -- The plan date plus the retention days (OD-20): the day a held row is deleted.
  expires_on TEXT NOT NULL ${dateCheck('expires_on')},
  -- Set by attribution.
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  -- The contact an attributed email address became.
  contact_id INTEGER REFERENCES client_contacts(id) ON DELETE SET NULL,
  resolved_at TEXT,
  resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (source_system, external_key),
  CHECK ((status = 'held') = (payload_enc IS NOT NULL)),
  CHECK ((status = 'held') = (resolved_at IS NULL))
) STRICT;
CREATE INDEX import_held_rows_expiry ON import_held_rows(status, expires_on);
CREATE INDEX import_held_rows_client ON import_held_rows(client_id) WHERE client_id IS NOT NULL;
CREATE INDEX import_held_rows_contact ON import_held_rows(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX import_held_rows_resolved_by ON import_held_rows(resolved_by) WHERE resolved_by IS NOT NULL;
CREATE INDEX import_held_rows_created_by ON import_held_rows(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX import_held_rows_updated_by ON import_held_rows(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('import_held_rows', IMPORT_HELD_ROWS_INSTANTS)}`)
  }
}
