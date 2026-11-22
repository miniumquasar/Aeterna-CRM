/**
 * The migration rules of CLAUDE.md (*Schema changes only through migrations*)
 * and docs/05_Schema.md §4.3, held by tests (P1.26; GAP-SC-08):
 *
 *  - Rule 6, reference core tables and lower-numbered domains only. Migrations
 *    apply in id order and each domain's range lies above the one before it
 *    (migrate.test.ts), so the rule holds when every foreign key points at a
 *    table created by the same migration or an earlier one. The migrations
 *    are applied one at a time, so each key is traced to the migration that
 *    added it (a CREATE TABLE, or an ALTER TABLE … ADD COLUMN … REFERENCES).
 *  - Rules 3 and 4, a released migration is never edited or renamed, and the
 *    schema changes only by a new migration: tests/fixtures/released-migrations.json
 *    holds the SHA-256 of every migration file a release has shipped. A
 *    release adds the ones it ships for the first time (docs/06_Plan.md,
 *    *Build order* rule 5). The checksum covers the file's own text, not what
 *    it imports: 0801's seed is pinned by schema.test.ts (rule 7).
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { compareMigrationIds, ensureMigrationTable, migrate, type Migration } from '@main/db/migrate'
import { MIGRATIONS, MIGRATION_GROUPS } from '@main/db/migrations'

const domainOf = (id: string): string => {
  const n = Number(id.slice(0, 4))
  return MIGRATION_GROUPS.find((g) => n >= g.from && n <= g.to)?.domain ?? 'no domain'
}

/** The database's own tables, lower-cased as foreign keys are compared (SQLite's internal sqlite_ tables left out). */
function tablesOf(db: Db): string[] {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 7) <> 'sqlite_' ORDER BY name").all() as Array<{ name: string }>
  return rows.map((r) => r.name.toLowerCase())
}

interface KeyRow {
  id: number
  table: string
  from: string
  to: string | null
}

/** A table's foreign keys, one entry per key (a composite key's columns joined). */
function foreignKeysOf(db: Db, table: string): Array<{ columns: string; references: string }> {
  const rows = db.prepare('SELECT id, "table", "from", "to" FROM pragma_foreign_key_list(?) ORDER BY id, seq').all(table) as KeyRow[]
  const keys = new Map<number, { columns: string[]; references: string }>()
  for (const r of rows) {
    const key = keys.get(r.id) ?? { columns: [], references: r.table.toLowerCase() }
    key.columns.push(r.from)
    keys.set(r.id, key)
  }
  return [...keys.values()].map((k) => ({ columns: k.columns.join(', '), references: k.references }))
}

/**
 * Applies `migrations` to a fresh database one at a time and returns every
 * foreign key that points at a table created by a later migration, by no
 * migration, or by one whose table is gone by the end. Also returns how many
 * keys it traced, so a trace that finds none can't pass unnoticed.
 */
function foreignKeyProblems(migrations: readonly Migration[]): { traced: number; problems: string[] } {
  const db = openMemoryDatabase()
  ensureMigrationTable(db) // schema_migrations: made by migrate() itself, never by a migration
  const beforeAny = new Set(tablesOf(db))
  const ordered = [...migrations].sort((a, b) => compareMigrationIds(a.id, b.id))
  const createdBy = new Map<string, string>()
  const added: Array<{ migration: string; table: string; columns: string; references: string }> = []
  const seen = new Set<string>()

  ordered.forEach((m, i) => {
    migrate(db, ordered.slice(0, i + 1))
    for (const table of tablesOf(db)) {
      if (!beforeAny.has(table) && !createdBy.has(table)) createdBy.set(table, m.id)
    }
    for (const table of tablesOf(db)) {
      for (const key of foreignKeysOf(db, table)) {
        const name = `${table}(${key.columns}) → ${key.references}`
        if (seen.has(name)) continue
        seen.add(name)
        added.push({ migration: m.id, table, ...key })
      }
    }
  })

  const remaining = new Set(tablesOf(db))
  const problems: string[] = []
  for (const key of added) {
    const where = `${key.migration} (${domainOf(key.migration)}): ${key.table}(${key.columns}) → ${key.references}`
    const creator = createdBy.get(key.references)
    if (!creator) problems.push(`${where}, a table no migration creates`)
    else if (compareMigrationIds(creator, key.migration) > 0) problems.push(`${where}, created later, by ${creator} (${domainOf(creator)})`)
    else if (!remaining.has(key.references)) problems.push(`${where}, which a later migration removes`)
  }
  return { traced: added.length, problems }
}

describe('foreign keys between migrations', () => {
  const WHY =
    'A table may reference core tables and lower-numbered domains only (docs/05_Schema.md §4.3 rule 6): ' +
    'each foreign key must point at a table created by the same migration or an earlier one.'

  it('point every key in a freshly migrated database at a table created by the same or an earlier migration', () => {
    const { traced, problems } = foreignKeyProblems(MIGRATIONS)
    expect(traced, `the trace found only ${traced} foreign keys; the schema had 131 when this test was written`).toBeGreaterThanOrEqual(131)
    expect(problems, WHY).toEqual([])
  })

  it('catch a key to a later migration’s table and one to a table no migration creates, and trace a key added by ALTER TABLE', () => {
    const { traced, problems } = foreignKeyProblems([
      { id: '0001_a', up: (db) => db.exec('CREATE TABLE a (id INTEGER PRIMARY KEY, b_id INTEGER REFERENCES b (id)) STRICT') },
      { id: '0401_b', up: (db) => db.exec('CREATE TABLE b (id INTEGER PRIMARY KEY, c_id INTEGER REFERENCES c (id)) STRICT') },
      { id: '0501_b_to_a', up: (db) => db.exec('ALTER TABLE b ADD COLUMN a_id INTEGER REFERENCES a (id)') }
    ])
    expect(traced).toBe(3)
    expect(problems).toEqual([
      '0001_a (core): a(b_id) → b, created later, by 0401_b (clients)',
      '0401_b (clients): b(c_id) → c, a table no migration creates'
    ])
  })
})

interface ReleasedMigration {
  id: string
  file: string
  sha256: string
}

interface ReleasedFixture {
  about: string[]
  releases: Array<{ version: string; migrations: ReleasedMigration[] }>
}

/** The SHA-256 of a migration file's text, CRLF read as LF so a Windows checkout hashes as the committed file does. */
const sha256 = (text: string): string => createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex')

/** Every released migration that has been edited, moved, renamed or dropped from MIGRATIONS. */
function releasedProblems(fixture: ReleasedFixture, read: (file: string) => string | null): string[] {
  const known = new Set(MIGRATIONS.map((m) => m.id))
  const problems: string[] = []
  for (const release of fixture.releases) {
    for (const m of release.migrations) {
      const where = `${m.id} (released in ${release.version}, ${m.file})`
      const text = read(m.file)
      if (!known.has(m.id)) problems.push(`${where} is no longer in MIGRATIONS: renamed or removed`)
      if (text === null) problems.push(`${where}: the file is gone`)
      else if (!text.includes(`id: '${m.id}'`)) problems.push(`${where}: the file no longer holds that migration`)
      else if (sha256(text) !== m.sha256) problems.push(`${where} has been edited`)
    }
  }
  return problems
}

describe('released migrations', () => {
  const FIXTURE = 'tests/fixtures/released-migrations.json'
  const WHY =
    'A released migration is never edited or renamed (CLAUDE.md, Schema changes only through migrations; docs/05_Schema.md §4.3 rules 3 and 4). ' +
    `Put the change back and write a new migration in the domain's range; ${FIXTURE} holds each one as it shipped.`
  const fixture = JSON.parse(readFileSync(resolve(process.cwd(), FIXTURE), 'utf8')) as ReleasedFixture
  const readFromDisk = (file: string): string | null => {
    const path = resolve(process.cwd(), file)
    return existsSync(path) ? readFileSync(path, 'utf8') : null
  }

  it('lists each migration once, with a checksum, starting from the first release', () => {
    const listed = fixture.releases.flatMap((r) => r.migrations)
    expect(fixture.releases[0]?.version).toBe('1.0.0')
    expect(listed.map((m) => m.id)).toContain('0001_core')
    expect(new Set(listed.map((m) => m.id)).size, `${FIXTURE} lists a migration twice`).toBe(listed.length)
    expect(new Set(fixture.releases.map((r) => r.version)).size, `${FIXTURE} lists a release twice`).toBe(fixture.releases.length)
    for (const m of listed) {
      expect(m.sha256, `${m.id}'s checksum`).toMatch(/^[0-9a-f]{64}$/)
      expect(m.file, `${m.id}'s file`).toMatch(new RegExp(`^src/main/db/migrations/(.+/)?${m.id}\\.ts$`))
    }
  })

  it('match, file by file, the SHA-256 they shipped with', () => {
    expect(releasedProblems(fixture, readFromDisk), WHY).toEqual([])
  })

  it('would fail on an edit or a rename, though not on Windows line endings', () => {
    // On the first released migration alone, so an edit elsewhere fails only the test above.
    const release = fixture.releases[0]!
    const first = release.migrations[0]!
    const one: ReleasedFixture = { ...fixture, releases: [{ ...release, migrations: [first] }] }
    const where = `${first.id} (released in ${release.version}, ${first.file})`
    // From an LF base, so the CRLF case below means the same whatever the checkout gives.
    const text = (readFromDisk(first.file) ?? '').replace(/\r\n/g, '\n')

    expect(releasedProblems(one, () => text.replace('\n', ' \n'))).toEqual([`${where} has been edited`])
    expect(releasedProblems(one, () => text.replace(`id: '${first.id}'`, `id: '${first.id}_renamed'`))).toEqual([
      `${where}: the file no longer holds that migration`
    ])
    expect(releasedProblems(one, () => null)).toEqual([`${where}: the file is gone`])
    expect(releasedProblems(one, () => text.replace(/\n/g, '\r\n'))).toEqual([])
  })
})
