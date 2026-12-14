/**
 * src/main/db/schema.generated.ts is the schema as the migrations leave it
 * (P1.28; GAP-SC-01, D-10): every table's columns, foreign keys and indexes,
 * one row type per table and the `Tables` map. This test migrates a fresh
 * database, describes it, writes the module again and fails while the
 * checked-in file differs. After a migration, regenerate the file with
 *
 *   UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts
 *
 * which writes it instead of failing. The describer itself is first shown a
 * small made-up schema whose description is written out here in full.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { describeSchema, renderSchemaModule, rowTypeName, type TableDescription } from '@main/db/schema-describe'
import type { Tables } from '@main/db/schema.generated'

const FILE = resolve(__dirname, '../../src/main/db/schema.generated.ts')
const REGENERATE = 'run UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts'

function migrated(): Db {
  const db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  return db
}

function describeFresh(): TableDescription[] {
  const db = migrated()
  try {
    return describeSchema(db)
  } finally {
    db.close()
  }
}

/** Where two texts first part, as "line N: expected … found …". */
function firstDifference(expected: string, found: string): string {
  const a = expected.split('\n')
  const b = found.split('\n')
  const i = a.findIndex((line, n) => line !== b[n])
  const at = i === -1 ? Math.min(a.length, b.length) : i
  return `line ${at + 1}: expected ${JSON.stringify(a[at] ?? '(end of file)')}, found ${JSON.stringify(b[at] ?? '(end of file)')}`
}

describe('schema.generated.ts', () => {
  it('is what a freshly migrated database gives', () => {
    const expected = renderSchemaModule(describeFresh())
    const found = existsSync(FILE) ? readFileSync(FILE, 'utf8') : null
    if (process.env.UPDATE_SCHEMA === '1') {
      if (found !== expected) writeFileSync(FILE, expected, 'utf8')
      return
    }
    const why = found === null ? 'is missing' : `is stale (${firstDifference(expected, found)})`
    expect(found === expected, `src/main/db/schema.generated.ts ${why}: ${REGENERATE}`).toBe(true)
  })

  it('describes every table the migrations make, each column of each, and nothing else', () => {
    const db = migrated()
    const tables = describeSchema(db)
    const made = (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND substr(name, 1, 7) <> 'sqlite_' ORDER BY name").pluck().all() as string[]).sort()
    expect(tables.map((t) => t.name)).toEqual(made)
    expect(tables.length).toBeGreaterThan(50)
    for (const t of tables) {
      const columns = db.prepare('SELECT name FROM pragma_table_xinfo(?) ORDER BY cid').pluck().all(t.name) as string[]
      expect(t.columns.map((c) => c.name), t.name).toEqual(columns)
    }
    expect(tables.every((t) => t.strict), 'every table is STRICT (05_Schema.md §3.1)').toBe(true)
    db.close()
  })

  it('holds the same data as the checked-in module, escaping and all', async () => {
    const { SCHEMA } = await import('@main/db/schema.generated')
    expect(SCHEMA).toEqual(describeFresh())
  })

  it('gives the same text every time', () => {
    const one = renderSchemaModule(describeFresh())
    expect(renderSchemaModule(describeFresh())).toBe(one)
  })

  it('types rows as the schema stores them', () => {
    // Checked by the type check (npm run typecheck); at run time these are no-ops.
    expectTypeOf<Tables['clients']['id']>().toEqualTypeOf<number>()
    expectTypeOf<Tables['clients']['code']>().toEqualTypeOf<string>()
    expectTypeOf<Tables['clients']['fee_pence']>().toEqualTypeOf<number | null>()
    expectTypeOf<Tables['clients']['company_number']>().toEqualTypeOf<string | null>()
    expectTypeOf<Tables['settings']['group']>().toEqualTypeOf<string>()
    expectTypeOf<Tables['backup_document_hashes']['mtime_ms']>().toEqualTypeOf<number>()
    expect(rowTypeName('client_contacts')).toBe('ClientContactsRow')
    expect(rowTypeName('schema_migrations')).toBe('SchemaMigrationsRow')
  })
})

describe('describing a schema', () => {
  const MADE_UP = `
    CREATE TABLE parent (id INTEGER PRIMARY KEY, code TEXT NOT NULL COLLATE NOCASE UNIQUE, label TEXT DEFAULT 'say "hi" \\ there') STRICT;
    CREATE TABLE pair ("group" TEXT, key TEXT, value TEXT, PRIMARY KEY ("group", key)) STRICT;
    CREATE TABLE child (
      id INTEGER PRIMARY KEY,
      parent_id INTEGER NOT NULL REFERENCES parent(id) ON DELETE CASCADE,
      pair_group TEXT,
      pair_key TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      note TEXT DEFAULT 'it''s
two lines',
      amount_pence INTEGER DEFAULT 0,
      ratio REAL,
      FOREIGN KEY (pair_group, pair_key) REFERENCES pair("group", key) ON UPDATE CASCADE ON DELETE SET NULL
    ) STRICT;
    CREATE INDEX child_open ON child(parent_id) WHERE status = 'open';
    CREATE INDEX child_note ON child(lower(note), id);
  `

  function madeUp(order: 'as written' | 'reversed'): TableDescription[] {
    const db = openMemoryDatabase()
    const statements = MADE_UP.split(';').map((s) => s.trim()).filter(Boolean)
    const indexes = statements.filter((s) => s.startsWith('CREATE INDEX'))
    const creates = statements.filter((s) => !s.startsWith('CREATE INDEX'))
    // Tables keep their order (child refers to the others); the indexes are made in either order.
    for (const s of [...creates, ...(order === 'reversed' ? [...indexes].reverse() : indexes)]) db.exec(s)
    const tables = describeSchema(db)
    db.close()
    return tables
  }

  it('reads each column, foreign key and index', () => {
    const [child, pair, parent] = madeUp('as written')
    expect([child?.name, pair?.name, parent?.name]).toEqual(['child', 'pair', 'parent'])
    expect(child).toEqual({
      name: 'child',
      strict: true,
      withoutRowid: false,
      columns: [
        { name: 'id', type: 'INTEGER', notNull: false, default: null, primaryKey: 1 },
        { name: 'parent_id', type: 'INTEGER', notNull: true, default: null, primaryKey: 0 },
        { name: 'pair_group', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
        { name: 'pair_key', type: 'TEXT', notNull: false, default: null, primaryKey: 0 },
        { name: 'status', type: 'TEXT', notNull: true, default: "'open'", primaryKey: 0 },
        { name: 'note', type: 'TEXT', notNull: false, default: "'it''s\ntwo lines'", primaryKey: 0 },
        { name: 'amount_pence', type: 'INTEGER', notNull: false, default: '0', primaryKey: 0 },
        { name: 'ratio', type: 'REAL', notNull: false, default: null, primaryKey: 0 }
      ],
      foreignKeys: [
        { columns: ['parent_id'], table: 'parent', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' },
        { columns: ['pair_group', 'pair_key'], table: 'pair', references: ['group', 'key'], onUpdate: 'CASCADE', onDelete: 'SET NULL' }
      ],
      indexes: [
        { name: 'child_note', unique: false, origin: 'index', columns: [null, 'id'], partial: false, sql: 'CREATE INDEX child_note ON child(lower(note), id)' },
        { name: 'child_open', unique: false, origin: 'index', columns: ['parent_id'], partial: true, sql: "CREATE INDEX child_open ON child(parent_id) WHERE status = 'open'" }
      ]
    })
    expect(pair?.columns.map((c) => [c.name, c.notNull, c.primaryKey])).toEqual([
      ['group', true, 1],
      ['key', true, 2],
      ['value', false, 0]
    ])
    expect(pair?.indexes).toEqual([{ name: 'sqlite_autoindex_pair_1', unique: true, origin: 'primary key', columns: ['group', 'key'], partial: false, sql: null }])
    expect(parent?.indexes).toEqual([{ name: 'sqlite_autoindex_parent_1', unique: true, origin: 'unique', columns: ['code'], partial: false, sql: null }])
  })

  it('gives the same description whatever order the indexes were made in', () => {
    expect(madeUp('reversed')).toEqual(madeUp('as written'))
  })

  it('writes a row type per table, null only where the schema allows it, and the Tables map', () => {
    const text = renderSchemaModule(madeUp('as written'))
    expect(text).toContain(
      [
        'export interface ChildRow {',
        '  id: number',
        '  parent_id: number',
        '  pair_group: string | null',
        '  pair_key: string | null',
        '  status: string',
        '  note: string | null',
        '  amount_pence: number | null',
        '  ratio: number | null',
        '}'
      ].join('\n')
    )
    expect(text).toContain(['export interface PairRow {', '  group: string', '  key: string', '  value: string | null', '}'].join('\n'))
    expect(text).toContain(['export interface Tables {', '  child: ChildRow', '  pair: PairRow', '  parent: ParentRow', '}'].join('\n'))
    // SQL text with single quotes is written in double quotes; the newline is escaped.
    expect(text).toContain(`{ name: 'status', type: 'TEXT', notNull: true, default: "'open'", primaryKey: 0 }`)
    expect(text).toContain(`default: "'it''s\\ntwo lines'"`)
    // Both quote marks and a backslash: the literal still reads back as the SQL.
    const label = /\{ name: 'label', type: 'TEXT', notNull: false, default: (.*), primaryKey: 0 \}/.exec(text)?.[1] ?? 'null'
    expect(new Function(`return ${label}`)()).toBe(`'say "hi" \\ there'`)
    expect(text).toBe(renderSchemaModule(madeUp('reversed')))
  })

  it('refuses two tables that would share a row type', () => {
    const table = (name: string): TableDescription => ({ name, strict: true, withoutRowid: false, columns: [], foreignKeys: [], indexes: [] })
    expect(() => renderSchemaModule([table('client_notes'), table('client__notes')])).toThrow(/ClientNotesRow/)
  })
})
