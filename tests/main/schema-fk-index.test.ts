/**
 * Every foreign key has an index led by its own columns, or a recorded reason
 * why not (P1.36; GAP-SC-04, GAP-SC-03; docs/05_Schema.md §6).
 *
 * When a parent row is deleted, SQLite looks for the child rows that name it,
 * to cascade, clear or refuse. Without an index led by the child's key
 * columns, that look-up scans the whole child table on every delete (R-11;
 * P1.33–P1.35 indexed the three that a client or contact delete walks). An
 * index counts when its first columns are the key's columns, in any order. A
 * partial index counts only when the planner can search it on those columns
 * alone (`WHERE c IS NOT NULL` follows from `c = ?`). A key on a table's
 * INTEGER PRIMARY KEY is a rowid look-up, which needs no index.
 *
 * NOT_INDEXED lists each key left without such an index on purpose, with the
 * reason. A new foreign key with no index fails here: index it in a new
 * migration in the owning domain's range (CLAUDE.md, *Schema changes only
 * through migrations*), or, if a scan is acceptable, add it to the list with
 * the reason and note it in docs/05_Schema.md (GAP-SC-03). An entry whose key
 * has since been indexed, or is gone, fails too, so the list only shrinks
 * (docs/06_Plan.md, rule 8).
 */
import { describe, expect, it } from 'vitest'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'

/**
 * SQLite walks a key to `users` only when a person is removed (removePerson in
 * src/main/auth/people.ts). That is rare, and runs only once the person-link
 * checks have found nothing under them (docs/05_Schema.md §7.5).
 */
const PERSON_REMOVAL_ONLY = 'person removal only: walked only when a person is removed, which is rare'

/** The 70 keys to `users` with no index: 68 `*_by` columns, plus invites.accepted_user_id and recovery_sheets.user_id. */
const PERSON_KEYS = [
  'agent_authorisations.created_by',
  'agent_authorisations.updated_by',
  'aml_checks.created_by',
  'aml_checks.updated_by',
  'backups.made_by',
  'backups.tested_by',
  'client_contacts.created_by',
  'client_contacts.updated_by',
  'client_identifiers.created_by',
  'client_identifiers.updated_by',
  'client_income_sources.created_by',
  'client_income_sources.updated_by',
  'client_links.created_by',
  'client_links.updated_by',
  'client_members.created_by',
  'client_members.updated_by',
  'client_other_names.created_by',
  'client_other_names.updated_by',
  'client_services.created_by',
  'client_services.updated_by',
  'clients.created_by',
  'clients.updated_by',
  'communications.created_by',
  'communications.follow_up_done_by',
  'communications.updated_by',
  'credential_consents.recorded_by',
  'credential_consents.withdrawn_by',
  'credential_secrets.last_revealed_by',
  'credential_vault.created_by',
  'credential_vault.updated_by',
  'data_issues.resolved_by',
  'data_issues.status_by',
  'deadlines.created_by',
  'deadlines.updated_by',
  'documents.created_by',
  'documents.updated_by',
  'email_templates.created_by',
  'email_templates.updated_by',
  'firm.updated_by',
  'hmrc_submission_log.created_by',
  'hmrc_submission_log.updated_by',
  'invites.accepted_user_id',
  'invites.cancelled_by',
  'invites.invited_by',
  'invoices.created_by',
  'invoices.updated_by',
  'licence_keys.entered_by',
  'onboarding_marks.marked_by',
  'payroll_scheme_years.created_by',
  'payroll_scheme_years.updated_by',
  'payroll_schemes.created_by',
  'payroll_schemes.updated_by',
  'pension_schemes.created_by',
  'pension_schemes.updated_by',
  'practice_identifiers.created_by',
  'practice_identifiers.updated_by',
  'receipts.created_by',
  'receipts.updated_by',
  'recovery_sheets.user_id',
  'sa_registrations.created_by',
  'sa_registrations.updated_by',
  'settings.updated_by',
  'tasks.created_by',
  'tasks.done_by',
  'tasks.updated_by',
  'users.created_by',
  'users.updated_by',
  'vault_keys.created_by',
  'wip_entries.created_by',
  'wip_entries.updated_by'
]

/** An import batch is never deleted (an undone one stays, as the journal of what it did), so nothing walks these. */
const NO_BATCH_DELETE = 'small table or bulk path: walked only if an import batch were deleted, and the app never deletes one'

/** Older passphrase versions are deleted once, after a passphrase change has resealed every item under the new one (src/main/references/vault.ts). */
const PASSPHRASE_CHANGE = 'small table or bulk path: walked only when a passphrase change deletes the older vault_keys rows, after resealing'

/** Each foreign key left without an index led by its columns, as `table.column`, with the reason (GAP-SC-03). */
const NOT_INDEXED_ENTRIES: ReadonlyArray<readonly [string, string]> = [
  ...PERSON_KEYS.map((key) => [key, PERSON_REMOVAL_ONLY] as const),
  ['import_links.first_batch_id', NO_BATCH_DELETE],
  ['import_links.last_batch_id', NO_BATCH_DELETE],
  ['credential_secrets.key_version', PASSPHRASE_CHANGE],
  ['agent_authorisations.code_key_version', PASSPHRASE_CHANGE]
]
const NOT_INDEXED: ReadonlyMap<string, string> = new Map(NOT_INDEXED_ENTRIES)

interface ForeignKey {
  /** `table.column`, or `table.(a, b)` for a key of several columns. */
  name: string
  table: string
  columns: string[]
  references: string
}

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`

/** Every foreign key in the database, one entry per key (a composite key's columns together, in key order). */
function foreignKeysOf(db: Db): ForeignKey[] {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND substr(name, 1, 7) <> 'sqlite_' ORDER BY name").pluck().all() as string[]
  const keys: ForeignKey[] = []
  for (const table of tables) {
    const rows = db.prepare('SELECT id, "table" AS parent, "from" AS col FROM pragma_foreign_key_list(?) ORDER BY id, seq').all(table) as Array<{
      id: number
      parent: string
      col: string
    }>
    const byId = new Map<number, { columns: string[]; references: string }>()
    for (const r of rows) {
      const key = byId.get(r.id) ?? { columns: [], references: r.parent }
      key.columns.push(r.col)
      byId.set(r.id, key)
    }
    for (const { columns, references } of byId.values()) {
      const name = columns.length === 1 ? `${table}.${columns[0]}` : `${table}.(${columns.join(', ')})`
      keys.push({ name, table, columns, references })
    }
  }
  return keys
}

/** Whether the planner can search `index` for `WHERE c1 = ? AND …` on the key's columns; a partial index it cannot use is refused outright. */
function searchable(db: Db, table: string, index: string, columns: readonly string[]): boolean {
  const where = columns.map((c) => `${quote(c)} = ?`).join(' AND ')
  try {
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM ${quote(table)} INDEXED BY ${quote(index)} WHERE ${where}`).all(...columns.map(() => null)) as Array<{
      detail: string
    }>
    return plan.some((step) => step.detail.startsWith('SEARCH '))
  } catch {
    return false // "no query solution": the index's WHERE does not follow from the key's equalities
  }
}

/** Whether some index on the key's table, or the table's rowid, finds the key's rows without a scan. */
function hasLeadingIndex(db: Db, key: ForeignKey): boolean {
  const wanted = new Set(key.columns)
  const pk = db.prepare('SELECT name, type FROM pragma_table_info(?) WHERE pk > 0').all(key.table) as Array<{ name: string; type: string }>
  if (key.columns.length === 1 && pk.length === 1 && pk[0]!.name === key.columns[0] && pk[0]!.type.toUpperCase() === 'INTEGER') return true
  const indexes = db.prepare('SELECT name, partial FROM pragma_index_list(?)').all(key.table) as Array<{ name: string; partial: number }>
  return indexes.some((index) => {
    const leading = (db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno').pluck().all(index.name) as Array<string | null>).slice(0, wanted.size)
    if (leading.length < wanted.size || !leading.every((c) => c !== null && wanted.has(c))) return false
    return index.partial === 0 || searchable(db, key.table, index.name, key.columns)
  })
}

/** The keys with no index led by their columns, by name. */
function unindexedKeys(db: Db): { traced: number; unindexed: string[] } {
  const keys = foreignKeysOf(db)
  return { traced: keys.length, unindexed: keys.filter((key) => !hasLeadingIndex(db, key)).map((key) => key.name) }
}

describe('the foreign-key index check', () => {
  it('tells a key with a leading index from one without', () => {
    const db = openMemoryDatabase()
    db.exec(`
      CREATE TABLE parent (id INTEGER PRIMARY KEY, code TEXT NOT NULL, UNIQUE (id, code)) STRICT;
      CREATE TABLE child (
        id INTEGER PRIMARY KEY,
        flag INTEGER NOT NULL DEFAULT 0,
        bare INTEGER REFERENCES parent(id),
        indexed INTEGER REFERENCES parent(id),
        not_null_partial INTEGER REFERENCES parent(id),
        other_partial INTEGER REFERENCES parent(id),
        second INTEGER REFERENCES parent(id),
        first INTEGER REFERENCES parent(id),
        unique_one INTEGER UNIQUE REFERENCES parent(id),
        pair_id INTEGER,
        pair_code TEXT,
        FOREIGN KEY (pair_id, pair_code) REFERENCES parent(id, code)
      ) STRICT;
      CREATE INDEX child_indexed ON child(indexed);
      CREATE INDEX child_not_null_partial ON child(not_null_partial) WHERE not_null_partial IS NOT NULL;
      CREATE INDEX child_other_partial ON child(other_partial) WHERE flag = 1;
      CREATE INDEX child_first_second ON child(first, second);
      CREATE INDEX child_pair ON child(pair_code, pair_id);
      CREATE TABLE extra (id INTEGER PRIMARY KEY REFERENCES parent(id)) STRICT;
    `)
    const { traced, unindexed } = unindexedKeys(db)
    expect(traced).toBe(9)
    // `second` is the index's second column, so it can't be searched on its own.
    expect(unindexed.sort()).toEqual(['child.bare', 'child.other_partial', 'child.second'])
  })
})

describe('the indexes behind foreign keys', () => {
  const db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  const { traced, unindexed } = unindexedKeys(db)

  it('finds the foreign keys of a freshly migrated database', () => {
    expect(traced, 'no foreign keys found: the check reads nothing').toBeGreaterThan(0)
  })

  it('has an index led by every foreign key, or a recorded reason why not', () => {
    const unlisted = unindexed.filter((name) => !NOT_INDEXED.has(name))
    expect(
      unlisted,
      `Foreign keys with no index led by their columns: ${unlisted.join(', ')}. Deleting a parent row scans the whole child table for each (R-11). ` +
        'Index it in a new migration in the owning domain range (CLAUDE.md, *Schema changes only through migrations*; docs/05_Schema.md §4.3), ' +
        'or, if a scan is acceptable, add it to NOT_INDEXED in tests/main/schema-fk-index.test.ts with the reason and note it in docs/05_Schema.md (GAP-SC-03).'
    ).toEqual([])
  })

  it('lists only keys that are still there and still unindexed', () => {
    const stale = [...NOT_INDEXED.keys()].filter((name) => !unindexed.includes(name))
    expect(stale, `NOT_INDEXED names keys that now have an index or no longer exist: ${stale.join(', ')}. Take them off the list; it only shrinks.`).toEqual([])
  })

  it('names each key once, with a reason', () => {
    expect(NOT_INDEXED.size, 'a key is listed twice').toBe(NOT_INDEXED_ENTRIES.length)
    const bare = [...NOT_INDEXED].filter(([, reason]) => reason.trim() === '').map(([name]) => name)
    expect(bare, 'keys listed without a reason').toEqual([])
  })
})
