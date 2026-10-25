import { describe, expect, it } from 'vitest'
import { applyMigrations, applyMigrationsSafely, type Migration } from '../../src/main/db/migrate'
import { MIGRATIONS } from '../../src/main/db/migrations'
import { baseDb } from './helpers'

const quiet = { info: () => undefined, error: () => undefined }

describe('versioned migrations', () => {
  it('applies 0007 on the live v5 schema, then is a no-op', () => {
    const db = baseDb()
    expect(applyMigrations(db)).toEqual(['0007_practice_registers', '0008_data_integrity', '0009_licence_markers', '0010_client_foreign_keys', '0011_reference_registers', '0012_organise', '0013_users', '0014_drop_experimental', '0015_access_integrity', '0016_email_backups', '0017_setup', '0018_people', '0019_activity', '0020_audit_seals', '0021_no_longer_clients'])
    expect(applyMigrations(db)).toEqual([])
    expect(db.pragma('foreign_key_check')).toEqual([])
    const cols = (db.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['legacy_ref', 'company_status', 'accounting_ref_date', 'vat_stagger']))
  })

  it('0008 adds the columns the app writes, backfills updated_at, indexes client_ref and carries ref renames', () => {
    const db = baseDb()
    db.prepare("INSERT INTO clients (ref, client_name) VALUES ('R1', 'Test Ltd')").run()
    db.prepare("INSERT INTO tasks (client_ref, description, due_date, status, created_at) VALUES ('R1', 'x', '2026-11-01', 'pending', '2026-01-01 09:00:00')").run()
    applyMigrations(db, MIGRATIONS.filter((m) => m.id < '0015')) // 0015 then moves `logins` into stored logins
    expect(db.prepare('SELECT updated_at FROM tasks').get()).toEqual({ updated_at: '2026-01-01 09:00:00' })
    db.prepare("INSERT INTO interactions (client_ref, date, type, summary, staff_member, contact_method) VALUES ('R1', '2026-10-01', 'call', 'ok', 'Staff A', 'phone')").run()
    db.prepare("UPDATE clients SET ref = 'R2' WHERE ref = 'R1'").run()
    expect(db.prepare('SELECT client_ref FROM tasks').get()).toEqual({ client_ref: 'R2' })
    expect(db.prepare('SELECT client_ref FROM interactions').get()).toEqual({ client_ref: 'R2' })
    const names = ['addresses', 'ai_conversations', 'communication_log', 'documents', 'email_templates', 'hmrc_submissions',
      'interactions', 'logins', 'payment_receipts', 'tasks', 'wip_items'].map((t) => `idx_${t}_client_ref`)
    const found = db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name IN (${names.map(() => '?').join(',')})`).get(...names)
    expect(found).toEqual({ n: 11 })
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'licence_markers'").get()).toEqual({ name: 'licence_markers' })
  })

  it('refuses an applied migration that was edited afterwards', () => {
    const db = baseDb()
    applyMigrations(db)
    const edited: Migration[] = [{ ...MIGRATIONS[0], up: `${MIGRATIONS[0].up}\n-- edited` }]
    expect(() => applyMigrations(db, edited)).toThrow(/immutable/)
    const status = applyMigrationsSafely(db, edited, quiet)
    expect(status.ok).toBe(false)
    expect(status.error).toMatch(/checksum/)
  })

  it('rolls a failing migration back completely and never throws at startup', () => {
    const db = baseDb()
    const broken: Migration = {
      id: '0099_broken', description: 'test', addColumns: [{ table: 'clients', column: 'zz_tmp', definition: 'TEXT' }],
      up: 'CREATE TABLE ok_table (id INTEGER); THIS IS NOT SQL;'
    }
    const status = applyMigrationsSafely(db, [broken], quiet)
    expect(status).toMatchObject({ ok: false, pending: ['0099_broken'] })
    const cols = (db.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(cols).not.toContain('zz_tmp')
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'ok_table'").get()).toBeUndefined()
  })

  it('keeps the import journal append-only', () => {
    const db = baseDb()
    applyMigrations(db)
    db.prepare(`INSERT INTO import_batches (batch_uid, adapter_id, adapter_version, source_system, file_name, file_sha256,
      file_size, plan_fingerprint, status) VALUES ('u','a','1','s','f','h',1,'fp','committed')`).run()
    db.prepare(`INSERT INTO import_changes (batch_id, entity_table, entity_id, external_key, action) VALUES (1,'clients',1,'k','link')`).run()
    expect(() => db.prepare('DELETE FROM import_changes').run()).toThrow(/append-only/)
    expect(() => db.prepare("UPDATE import_changes SET action = 'insert'").run()).toThrow(/append-only/)
  })
})
