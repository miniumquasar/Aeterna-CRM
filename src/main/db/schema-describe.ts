/**
 * The schema, described from a migrated database (P1.28; GAP-SC-01, D-10).
 *
 * `describeSchema(db)` reads every table SQLite holds (its own `sqlite_`
 * tables left out) through its pragmas: the columns in the order they were
 * declared (name, declared type, NOT NULL, default, place in the primary
 * key), the foreign keys and the indexes. Tables and indexes are sorted by
 * name and foreign keys by their first column's place, so the same schema
 * always gives the same description, whatever order the migrations made it in.
 *
 * `renderSchemaModule()` writes a description out as the TypeScript module
 * `schema.generated.ts`: the description itself (`SCHEMA`), one `<Table>Row`
 * interface per table, which is what `SELECT *` gives back through
 * better-sqlite3, and the `Tables` map from each table's name to its row type.
 * A row type follows the schema: TEXT is a string, INTEGER and REAL are
 * numbers, and a column may be null unless it is NOT NULL or the table's
 * rowid (a lone INTEGER PRIMARY KEY).
 *
 * The generated file is never edited by hand. After a migration, regenerate it:
 *
 *   UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts
 *
 * Without that variable the test fails while the checked-in file is stale.
 */
import type { Db } from './connection'

export interface ColumnDescription {
  name: string
  /** As declared: TEXT, INTEGER, REAL, BLOB or ANY in a STRICT table. */
  type: string
  /** Declared NOT NULL, or implied by a STRICT table's primary key. */
  notNull: boolean
  /** The DEFAULT as SQL text ("'draft'", '0', "strftime(…)"); null when there is none. */
  default: string | null
  /** 0 when the column isn't part of the primary key, else its place in it, from 1. */
  primaryKey: number
  /** Present only on a generated column (GENERATED ALWAYS AS …). */
  generated?: 'virtual' | 'stored'
}

export interface ForeignKeyDescription {
  /** This table's columns, in the key's order. */
  columns: readonly string[]
  /** The table they point at. */
  table: string
  /** Its columns, in the same order; null where the key names none (that table's primary key). */
  references: readonly (string | null)[]
  /** CASCADE, SET NULL, SET DEFAULT, RESTRICT or NO ACTION. */
  onUpdate: string
  onDelete: string
}

export interface IndexDescription {
  name: string
  unique: boolean
  /** How it was made: by CREATE INDEX, or by SQLite for a UNIQUE constraint or the primary key. */
  origin: 'index' | 'unique' | 'primary key'
  /** Its key columns in order; null for an expression (the SQL says which). */
  columns: readonly (string | null)[]
  /** True when it covers only the rows its WHERE clause picks. */
  partial: boolean
  /** The CREATE INDEX statement as written; null for one SQLite made itself. */
  sql: string | null
}

export interface TableDescription {
  name: string
  strict: boolean
  withoutRowid: boolean
  columns: readonly ColumnDescription[]
  foreignKeys: readonly ForeignKeyDescription[]
  indexes: readonly IndexDescription[]
}

/** Strings compared by code unit, never by locale, so the order is the same on every machine. */
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

interface TableListRow {
  name: string
  type: string
  wr: number
  strict: number
}

interface ColumnInfoRow {
  cid: number
  name: string
  type: string
  notnull: number
  dflt_value: string | null
  pk: number
  /** 0 an ordinary column, 1 hidden (a virtual table's), 2 generated virtual, 3 generated stored. */
  hidden: number
}

interface ForeignKeyListRow {
  id: number
  seq: number
  table: string
  from: string
  to: string | null
  on_update: string
  on_delete: string
}

interface IndexListRow {
  name: string
  unique: number
  origin: 'c' | 'u' | 'pk'
  partial: number
}

interface IndexColumnRow {
  seqno: number
  name: string | null
  key: number
}

const ORIGINS: Record<IndexListRow['origin'], IndexDescription['origin']> = { c: 'index', u: 'unique', pk: 'primary key' }

function describeColumns(db: Db, table: string): ColumnDescription[] {
  const rows = db.prepare('SELECT cid, name, type, "notnull", dflt_value, pk, hidden FROM pragma_table_xinfo(?) ORDER BY cid').all(table) as ColumnInfoRow[]
  return rows
    .filter((c) => c.hidden !== 1)
    .map((c) => {
      const column: ColumnDescription = { name: c.name, type: c.type, notNull: c.notnull === 1, default: c.dflt_value, primaryKey: c.pk }
      if (c.hidden === 2) column.generated = 'virtual'
      if (c.hidden === 3) column.generated = 'stored'
      return column
    })
}

function describeForeignKeys(db: Db, table: string, columns: readonly ColumnDescription[]): ForeignKeyDescription[] {
  const rows = db.prepare('SELECT id, seq, "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?) ORDER BY id, seq').all(table) as ForeignKeyListRow[]
  const keys = new Map<number, { columns: string[]; table: string; references: (string | null)[]; onUpdate: string; onDelete: string }>()
  for (const r of rows) {
    const key = keys.get(r.id) ?? { columns: [], table: r.table, references: [], onUpdate: r.on_update, onDelete: r.on_delete }
    key.columns.push(r.from)
    key.references.push(r.to)
    keys.set(r.id, key)
  }
  const place = new Map(columns.map((c, i) => [c.name, i]))
  const at = (k: ForeignKeyDescription): number => place.get(k.columns[0] ?? '') ?? columns.length
  return [...keys.values()].sort((a, b) => at(a) - at(b) || byText(a.columns.join(','), b.columns.join(',')) || byText(a.table, b.table))
}

function describeIndexes(db: Db, table: string): IndexDescription[] {
  const list = db.prepare('SELECT name, "unique", origin, partial FROM pragma_index_list(?)').all(table) as IndexListRow[]
  const sqlOf = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'index' AND name = ?").pluck()
  const columnsOf = db.prepare('SELECT seqno, name, "key" FROM pragma_index_xinfo(?) ORDER BY seqno')
  return list
    .map((ix) => ({
      name: ix.name,
      unique: ix.unique === 1,
      origin: ORIGINS[ix.origin],
      columns: (columnsOf.all(ix.name) as IndexColumnRow[]).filter((c) => c.key === 1).map((c) => c.name),
      partial: ix.partial === 1,
      sql: (sqlOf.get(ix.name) as string | null | undefined) ?? null
    }))
    .sort((a, b) => byText(a.name, b.name))
}

/** Every ordinary table in the database's main schema, described; SQLite's own tables left out. */
export function describeSchema(db: Db): TableDescription[] {
  const tables = db
    .prepare("SELECT name, type, wr, strict FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND substr(name, 1, 7) <> 'sqlite_'")
    .all() as TableListRow[]
  return tables
    .sort((a, b) => byText(a.name, b.name))
    .map((t) => {
      const columns = describeColumns(db, t.name)
      return {
        name: t.name,
        strict: t.strict === 1,
        withoutRowid: t.wr === 1,
        columns,
        foreignKeys: describeForeignKeys(db, t.name, columns),
        indexes: describeIndexes(db, t.name)
      }
    })
}

// ── Writing the module ───────────────────────────────────────────────────────

/** `client_contacts` → `ClientContactsRow`. */
export function rowTypeName(table: string): string {
  const words = table.split(/[^A-Za-z0-9]+/).filter(Boolean)
  const name = words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join('')
  return `${/^[0-9]/.test(name) ? 'T' : ''}${name}Row`
}

/** The TypeScript type a column's values come back as, before null. */
function valueType(table: TableDescription, column: ColumnDescription): string {
  if (!table.strict) return 'unknown' // a table that isn't STRICT will store any value in any column
  switch (column.type.toUpperCase()) {
    case 'TEXT':
      return 'string'
    case 'INTEGER':
    case 'INT':
    case 'REAL':
      return 'number'
    case 'BLOB':
      return 'Buffer'
    default:
      return 'unknown'
  }
}

/** The table's rowid under another name: its one primary-key column, declared INTEGER. Never null. */
function isRowid(table: TableDescription, column: ColumnDescription): boolean {
  return !table.withoutRowid && column.primaryKey === 1 && column.type.toUpperCase() === 'INTEGER' && table.columns.filter((c) => c.primaryKey > 0).length === 1
}

const ESCAPES: Record<string, string> = { '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' }

/**
 * A TypeScript string literal: single-quoted, or double-quoted when that
 * saves escaping (SQL text such as "'draft'"); the quote mark, backslashes
 * and control characters escaped.
 */
function quote(text: string): string {
  const mark = text.includes("'") && !text.includes('"') ? '"' : "'"
  let body = ''
  for (const c of text) {
    const code = c.codePointAt(0) ?? 0
    if (c === mark) body += `\\${c}`
    else body += ESCAPES[c] ?? (code < 0x20 || code === 0x2028 || code === 0x2029 ? `\\u${code.toString(16).padStart(4, '0')}` : c)
  }
  return `${mark}${body}${mark}`
}

const textOrNull = (text: string | null): string => (text === null ? 'null' : quote(text))
const list = (items: readonly (string | null)[]): string => `[${items.map(textOrNull).join(', ')}]`
const key = (name: string): string => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : quote(name))

function renderColumn(c: ColumnDescription): string {
  const generated = c.generated ? `, generated: ${quote(c.generated)}` : ''
  return `{ name: ${quote(c.name)}, type: ${quote(c.type)}, notNull: ${c.notNull}, default: ${textOrNull(c.default)}, primaryKey: ${c.primaryKey}${generated} }`
}

function renderForeignKey(k: ForeignKeyDescription): string {
  return `{ columns: ${list(k.columns)}, table: ${quote(k.table)}, references: ${list(k.references)}, onUpdate: ${quote(k.onUpdate)}, onDelete: ${quote(k.onDelete)} }`
}

function renderIndex(ix: IndexDescription): string {
  return `{ name: ${quote(ix.name)}, unique: ${ix.unique}, origin: ${quote(ix.origin)}, columns: ${list(ix.columns)}, partial: ${ix.partial}, sql: ${textOrNull(ix.sql)} }`
}

/** `[]`, or one entry a line at the given indent. */
function block(items: string[], indent: string): string {
  return items.length ? `[\n${items.map((i) => `${indent}  ${i}`).join(',\n')}\n${indent}]` : '[]'
}

function renderTable(t: TableDescription): string {
  return [
    '  {',
    `    name: ${quote(t.name)},`,
    `    strict: ${t.strict},`,
    `    withoutRowid: ${t.withoutRowid},`,
    `    columns: ${block(t.columns.map(renderColumn), '    ')},`,
    `    foreignKeys: ${block(t.foreignKeys.map(renderForeignKey), '    ')},`,
    `    indexes: ${block(t.indexes.map(renderIndex), '    ')}`,
    '  }'
  ].join('\n')
}

function renderRowType(t: TableDescription): string {
  const fields = t.columns.map((c) => {
    const type = valueType(t, c)
    const nullable = !c.notNull && !isRowid(t, c) && type !== 'unknown'
    return `  ${key(c.name)}: ${type}${nullable ? ' | null' : ''}`
  })
  return `/** A row of \`${t.name}\`. */\nexport interface ${rowTypeName(t.name)} {\n${fields.join('\n')}\n}`
}

/** The text of `schema.generated.ts` for a description. The same description always gives the same text. */
export function renderSchemaModule(tables: readonly TableDescription[]): string {
  const names = new Map<string, string>()
  for (const t of tables) {
    const name = rowTypeName(t.name)
    const other = names.get(name)
    if (other !== undefined) throw new Error(`Tables “${other}” and “${t.name}” would both have the row type ${name}.`)
    names.set(name, t.name)
  }
  return [
    '/**',
    ' * The schema as the migrations leave it, generated from a freshly migrated',
    ' * database by src/main/db/schema-describe.ts. Never edit it by hand: after a',
    ' * migration, regenerate it with',
    ' *',
    ' *   UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts',
    ' */',
    "import type { TableDescription } from './schema-describe'",
    '',
    '/** Every table, sorted by name: columns, foreign keys and indexes. */',
    `export const SCHEMA: readonly TableDescription[] = ${tables.length ? `[\n${tables.map(renderTable).join(',\n')}\n]` : '[]'}`,
    '',
    ...tables.map((t) => `${renderRowType(t)}\n`),
    '/** Each table’s row type, by the table’s name. */',
    `export interface Tables {\n${tables.map((t) => `  ${key(t.name)}: ${rowTypeName(t.name)}`).join('\n')}\n}`,
    '',
    'export type TableName = keyof Tables',
    ''
  ].join('\n')
}
