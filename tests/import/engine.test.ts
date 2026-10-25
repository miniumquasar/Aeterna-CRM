import { describe, expect, it } from 'vitest'
import { commitImport, FingerprintMismatchError, planImport, rollbackImport, RollbackBlockedError } from '../../src/main/import/core/engine'
import type { RowIntent } from '../../src/main/import/core/project'
import { changes, freshDb, SRC } from './helpers'

const SYS = 'test-source'
const META = { adapter: { id: 't', version: '1' }, file: { name: 't.xlsx', sha256: 'x', size: 1 }, options: {}, committedBy: 'tester' }

const intents = (status: string, vatActive = 1, utr: string | null = null): RowIntent[] => [
  {
    table: 'clients', key: 'C1', source: SRC, match: [], policy: 'sync',
    values: { ref: 'TST-0001', client_name: 'ACME LTD', client_category: 'company', reg_no: '01234567', status, utr }
  },
  {
    table: 'client_services', key: 'C1:vat', source: SRC, match: ['client_ref', 'service_type'], policy: 'sync',
    values: { client_ref: { $client: 'C1' }, service_type: 'vat_returns', active: vatActive }
  }
]
const commit = (db: ReturnType<typeof freshDb>, i: RowIntent[]) => commitImport(db, SYS, i, planImport(db, SYS, i).fingerprint, META)
const status = (db: ReturnType<typeof freshDb>) => (db.prepare("SELECT status FROM clients WHERE ref = 'TST-0001'").get() as { status: string }).status

describe('plan', () => {
  it('never writes', () => {
    const db = freshDb()
    const before = changes(db)
    planImport(db, SYS, intents('Active'))
    expect(changes(db)).toBe(before)
  })

  it('is idempotent after commit', () => {
    const db = freshDb()
    commit(db, intents('Active'))
    const again = planImport(db, SYS, intents('Active'))
    expect(again.ops.every((o) => o.action === 'unchanged')).toBe(true)
  })
})

describe('three-way merge on re-import', () => {
  it('takes a source change when the CRM was not touched', () => {
    const db = freshDb()
    commit(db, intents('Active'))
    const op = planImport(db, SYS, intents('Dormant')).ops.find((o) => o.table === 'clients')!
    expect(op.action).toBe('update')
    expect(op.set).toEqual({ status: 'Dormant' })
  })

  it('keeps a CRM edit when the source did not change', () => {
    const db = freshDb()
    commit(db, intents('Active'))
    db.prepare("UPDATE clients SET status = 'Prospect' WHERE ref = 'TST-0001'").run()
    const op = planImport(db, SYS, intents('Active')).ops.find((o) => o.table === 'clients')!
    expect(op.action).toBe('unchanged')
    expect(op.conflicts).toEqual([])
  })

  it('reports a conflict and keeps the CRM value when both changed', () => {
    const db = freshDb()
    commit(db, intents('Active'))
    db.prepare("UPDATE clients SET status = 'Prospect' WHERE ref = 'TST-0001'").run()
    const op = planImport(db, SYS, intents('Dormant')).ops.find((o) => o.table === 'clients')!
    expect(op.set).toEqual({})
    expect(op.conflicts).toEqual([{ column: 'status', crm: 'Prospect', source: 'Dormant' }])
  })

  it('first match against a hand-entered client only fills blanks', () => {
    const db = freshDb()
    db.prepare("INSERT INTO clients (ref, client_name, reg_no, status) VALUES ('TEST-A1', 'Acme Limited', '1234567', 'Active')").run()
    const plan = planImport(db, SYS, intents('Review required', 1, '9234567891'))
    const op = plan.ops.find((o) => o.table === 'clients')!
    expect(op.matchedBy).toBe('crn') // '1234567' and '01234567' are the same company
    expect(op.set).toMatchObject({ utr: '9234567891' })
    expect(op.set).not.toHaveProperty('status')
    expect(op.conflicts.map((c) => c.column)).toEqual(expect.arrayContaining(['client_name', 'status']))
    commitImport(db, SYS, intents('Review required', 1, '9234567891'), plan.fingerprint, META)
    expect(db.prepare("SELECT client_name, status, ref FROM clients").get()).toEqual({ client_name: 'Acme Limited', status: 'Active', ref: 'TEST-A1' })
    expect((db.prepare("SELECT client_ref FROM client_services").get() as { client_ref: string }).client_ref).toBe('TEST-A1')
  })
})

describe('commit and rollback', () => {
  it('refuses a commit whose plan differs from the reviewed one, writing nothing', () => {
    const db = freshDb()
    const reviewed = planImport(db, SYS, intents('Active')).fingerprint
    const before = changes(db)
    expect(() => commitImport(db, SYS, intents('Dormant'), reviewed, META)).toThrow(FingerprintMismatchError)
    expect(changes(db)).toBe(before)
    expect(db.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 0 })
  })

  it('rolls back in stack order and restores updated values', () => {
    const db = freshDb()
    const first = commit(db, intents('Active'))
    const second = commit(db, intents('Dormant', 0))
    expect(status(db)).toBe('Dormant')
    expect(() => rollbackImport(db, first.batchId, 'tester')).toThrow(/most recent/)
    rollbackImport(db, second.batchId, 'tester')
    expect(status(db)).toBe('Active')
    expect((db.prepare('SELECT active FROM client_services').get() as { active: number }).active).toBe(1)
    rollbackImport(db, first.batchId, 'tester')
    expect(db.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM external_ids').get()).toEqual({ n: 0 })
  })

  it('refuses to roll back over edits made after the import', () => {
    const db = freshDb()
    const b = commit(db, intents('Active'))
    db.prepare("INSERT INTO tasks (client_ref, description, due_date) VALUES ('TST-0001', 'Call client', '2026-10-10')").run()
    expect(() => rollbackImport(db, b.batchId, 'tester')).toThrow(RollbackBlockedError)
    expect(db.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 1 })
  })

  it('undoes an import over onboarding gaps the app found by itself, but not over ones someone acted on', () => {
    const db = freshDb()
    const b = commit(db, intents('Active'))
    // What the onboarding check writes by itself: gaps, and requirements it found met.
    const found = db.prepare("INSERT INTO onboarding_observations (client_ref, field_name, label, status) VALUES ('TST-0001', ?, ?, ?)")
    found.run('engagement_letter', 'Engagement letter', 'missing')
    found.run('crn', 'Company number', 'provided')
    found.run('id_verified', 'ID checked', 'missing')
    // A person marks one as provided: their work, so the undo stops.
    db.prepare("UPDATE onboarding_observations SET status = 'provided', resolved_at = datetime('now') WHERE field_name = 'id_verified'").run()
    expect(() => rollbackImport(db, b.batchId, 'tester')).toThrow(/TST-0001 has 1 record in onboarding gaps added after the import/)
    db.prepare("UPDATE onboarding_observations SET status = 'missing', resolved_at = NULL WHERE field_name = 'id_verified'").run()
    rollbackImport(db, b.batchId, 'tester')
    expect(db.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM onboarding_observations').get()).toEqual({ n: 0 })
  })

  it('imports logins into stored logins, and will not roll back over a password saved since', () => {
    const db = freshDb()
    const withLogin: RowIntent[] = [
      ...intents('Active'),
      {
        table: 'credential_vault', key: 'CRED-1', source: SRC, match: ['client_ref', 'platform', 'login_id'], policy: 'sync',
        values: { owner: 'client', client_ref: { $client: 'C1' }, kind: 'government_sign_in', platform: 'HMRC online', login_id: 'GW-TEST', notes: 'n' }
      }
    ]
    const b = commit(db, withLogin)
    const login = db.prepare("SELECT id, login_id FROM credential_vault WHERE client_ref = 'TST-0001'").get() as { id: number; login_id: string }
    expect(login.login_id).toBe('GW-TEST')
    expect(planImport(db, SYS, withLogin).ops.every((o) => o.action === 'unchanged')).toBe(true)
    db.prepare("INSERT INTO vault_keys (version, kdf, salt, n, r, p, verifier) VALUES (1, 'scrypt', 's', 1024, 8, 1, 'v')").run()
    db.prepare("INSERT INTO credential_secrets (credential_id, field, secret_ct, secret_iv, secret_tag, key_version) VALUES (?, 'password', 'c', 'i', 't', 1)").run(login.id)
    expect(() => rollbackImport(db, b.batchId, 'tester')).toThrow(/secret\(s\) saved after the import/)
    db.prepare('DELETE FROM credential_secrets').run()
    rollbackImport(db, b.batchId, 'tester')
    expect(db.prepare('SELECT count(*) AS n FROM credential_vault').get()).toEqual({ n: 0 })
  })

  it('rolls back an older import that wrote to a table since retired, leaving those rows as they are', () => {
    const db = freshDb()
    const b = commit(db, intents('Active'))
    // An import from before migration 0015 also inserted into the old `logins` table.
    db.prepare(`INSERT INTO import_changes (batch_id, entity_table, entity_id, external_key, action, after_json)
      VALUES (?, 'logins', 7, 'CRED-OLD', 'insert', '{}')`).run(b.batchId)
    expect(rollbackImport(db, b.batchId, 'tester').reverted).toBe(2)
    const entry = db.prepare("SELECT new_value FROM audit_log WHERE action = 'Import rolled back'").get() as { new_value: string }
    expect(JSON.parse(entry.new_value)).toMatchObject({ reverted: 2, left_as_is: 1 })
    expect(db.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 0 })
  })
})
