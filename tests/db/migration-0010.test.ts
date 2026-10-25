import type { Database } from 'better-sqlite3-multiple-ciphers'
import { describe, expect, it } from 'vitest'
import { applyMigrations } from '../../src/main/db/migrate'
import { MIGRATIONS } from '../../src/main/db/migrations'
import { withForeignKey } from '../../src/main/db/migrations/0010_client_foreign_keys'
import { baseDb } from '../import/helpers'

const LINKED = ['payments', 'payment_receipts', 'hmrc_submissions', 'aml_records', 'documents', 'wip_items', 'client_services',
  'interactions', 'tasks', 'ai_conversations', 'communication_log', 'personal_info', 'addresses', 'logins', 'gdpr_consent',
  'partnership_members', 'trust_members', 'onboarding_observations', 'email_templates']

/** Inserts a row, filling any other required column with a harmless value. */
function insert(db: Database, table: string, values: Record<string, unknown>): void {
  const row = { ...values }
  for (const c of db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>) {
    if (c.name in row || !c.notnull || c.dflt_value !== null || c.pk) continue
    row[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : `${c.name}-x`
  }
  const cols = Object.keys(row)
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((k) => row[k]))
}
const ref = (db: Database, sql: string): unknown => (db.prepare(sql).get() as { client_ref?: unknown } | undefined)?.client_ref

function seeded(): Database {
  const db = baseDb()
  applyMigrations(db, MIGRATIONS.filter((m) => m.id < '0010'))
  db.exec("INSERT INTO clients (ref, client_name) VALUES ('C1', 'Alpha Ltd'), ('C2', 'Beta Ltd')")
  insert(db, 'tasks', { client_ref: 'c1 ', description: 'near-miss ref' })
  insert(db, 'payments', { client_ref: 'GONE-9' })
  insert(db, 'payments', { client_ref: 'C1' })
  insert(db, 'interactions', { client_ref: '', summary: 'blank, nullable' })
  insert(db, 'communication_log', { client_ref: '', channel: 'email' })
  db.exec('ALTER TABLE documents ADD COLUMN legacy_note TEXT') // a column only an older app version added
  insert(db, 'documents', { client_ref: 'C1', legacy_note: 'keep me' })
  for (let i = 0; i < 3; i += 1) insert(db, 'tasks', { client_ref: 'C2', description: `task ${i}` })
  db.exec("DELETE FROM tasks WHERE description = 'task 2'") // highest id deleted: AUTOINCREMENT must not reuse it
  insert(db, 'email_templates', { template_key: 'welcome', client_ref: '', label: 'Welcome', subject: 's', body: 'b' })
  return db
}

/** Up to the last migration before 0015, which moved `logins` into stored logins. */
const UP_TO_0014 = MIGRATIONS.filter((m) => m.id < '0015')

describe('migration 0010 — client foreign keys', () => {
  it('adds the constraint to every linked table and leaves no broken reference', () => {
    const db = seeded()
    expect(applyMigrations(db, UP_TO_0014)).toEqual(['0010_client_foreign_keys', '0011_reference_registers', '0012_organise', '0013_users', '0014_drop_experimental'])
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
    for (const t of LINKED) {
      const fk = (db.prepare(`PRAGMA foreign_key_list(${t})`).all() as Array<{ from: string; table: string }>).some((f) => f.from === 'client_ref' && f.table === 'clients')
      expect([t, fk]).toEqual([t, true])
    }
    expect(applyMigrations(db, UP_TO_0014)).toEqual([])
    expect(applyMigrations(db)).toEqual(['0015_access_integrity', '0016_email_backups', '0017_setup', '0018_people', '0019_activity', '0020_audit_seals', '0021_no_longer_clients'])
    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('repairs or keeps every orphaned record, and logs each one', () => {
    const db = seeded()
    applyMigrations(db)
    expect(ref(db, "SELECT client_ref FROM tasks WHERE description = 'near-miss ref'")).toBe('C1')
    expect(db.prepare("SELECT client_name, status FROM clients WHERE ref = 'GONE-9'").get()).toEqual({ client_name: 'Unknown client GONE-9', status: 'Former client' })
    expect(ref(db, "SELECT client_ref FROM interactions WHERE summary = 'blank, nullable'")).toBeNull()
    expect(ref(db, 'SELECT client_ref FROM communication_log')).toBe('ORPHANED-BLANK-REF')
    const issues = db.prepare("SELECT issue_key, severity FROM data_issues WHERE source = 'migration 0010' ORDER BY issue_key").all()
    expect(issues).toEqual([
      { issue_key: 'MIG0010:placeholder:communication_log:ORPHANED-BLANK-REF', severity: 'medium' },
      { issue_key: 'MIG0010:placeholder:payments:GONE-9', severity: 'medium' },
      { issue_key: 'MIG0010:repaired:tasks:c1 ', severity: 'low' }
    ])
  })

  it('keeps columns added by older versions, and never reuses ids', () => {
    const db = seeded()
    const maxId = (db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'tasks'").get() as { seq: number }).seq
    applyMigrations(db)
    expect(db.prepare('SELECT legacy_note FROM documents').get()).toEqual({ legacy_note: 'keep me' })
    insert(db, 'tasks', { client_ref: 'C2', description: 'new' })
    expect((db.prepare("SELECT id FROM tasks WHERE description = 'new'").get() as { id: number }).id).toBeGreaterThan(maxId)
  })

  it('cascades ref changes, refuses deleting clients with retained records, cascades owned ones', () => {
    const db = seeded()
    applyMigrations(db)
    db.exec("UPDATE clients SET ref = 'C1-NEW' WHERE ref = 'C1'")
    expect(ref(db, "SELECT client_ref FROM payments WHERE client_ref LIKE 'C1%'")).toBe('C1-NEW')
    expect(ref(db, "SELECT client_ref FROM documents")).toBe('C1-NEW')
    expect(() => db.exec("DELETE FROM clients WHERE ref = 'C1-NEW'")).toThrow(/FOREIGN KEY/)
    db.exec("DELETE FROM clients WHERE ref = 'C2'")
    expect(db.prepare("SELECT count(*) AS n FROM tasks WHERE client_ref = 'C2'").get()).toEqual({ n: 0 })
  })

  it('makes the email template code work as written: global = NULL, one per key', () => {
    const db = seeded()
    const seed = (d: Database): number => d.prepare(
      "INSERT OR IGNORE INTO email_templates (template_key, client_ref, label, subject, body) VALUES ('reminder', NULL, 'R', 's', 'b')").run().changes
    expect(seed(db)).toBe(0) // before 0010: silently skipped (NOT NULL)
    applyMigrations(db)
    expect(seed(db)).toBe(1)
    expect(seed(db)).toBe(0) // the expression index keeps one global per key
    expect(ref(db, "SELECT client_ref FROM email_templates WHERE template_key = 'welcome'")).toBeNull()
    insert(db, 'email_templates', { template_key: 'reminder', client_ref: 'C2', label: 'R', subject: 's', body: 'b' })
    expect(db.prepare("SELECT count(*) AS n FROM email_templates WHERE template_key = 'reminder'").get()).toEqual({ n: 2 })
  })

  it('a migration that would break a reference rolls back and restores enforcement', () => {
    const db = seeded()
    applyMigrations(db)
    const bad = { id: '0099_bad', description: 'test', foreignKeysOff: true, up: "INSERT INTO payments (client_ref) VALUES ('NOPE')" }
    expect(() => applyMigrations(db, [...MIGRATIONS, bad])).toThrow(/broken foreign-key/)
    expect(db.prepare("SELECT count(*) AS n FROM payments WHERE client_ref = 'NOPE'").get()).toEqual({ n: 0 })
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('adds the constraint to the client_ref column definition only', () => {
    const sql = "CREATE TABLE x (\n  id INTEGER PRIMARY KEY, -- note, with (parens)\n  client_ref TEXT NOT NULL DEFAULT (lower('a,b')),\n  y TEXT, UNIQUE(client_ref, y)\n)"
    expect(withForeignKey(sql, 'x2', 'CASCADE')).toBe(
      "CREATE TABLE \"x2\" (\n  id INTEGER PRIMARY KEY, -- note, with (parens)\n  client_ref TEXT NOT NULL DEFAULT (lower('a,b')) REFERENCES clients(ref) ON UPDATE CASCADE ON DELETE CASCADE,\n  y TEXT, UNIQUE(client_ref, y)\n)")
  })
})
