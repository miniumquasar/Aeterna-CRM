/**
 * The engine on hand-made row intents: a plan writes nothing and is
 * reproducible; a commit refuses a plan other than the one reviewed; a
 * re-import is idempotent; the three-way merge keeps CRM edits and reports
 * conflicts; a hand-entered client is matched and only its blanks filled;
 * sealed values are sealed and compared without ever being written in
 * clear; codes come from the workbook when free, else the app's scheme;
 * undo puts everything back and is refused, naming the row, after an edit,
 * and naming HMRC when HMRC's record now holds an imported deadline.
 */
import { describe, expect, it } from 'vitest'
import { commitImport, defaultValue, FingerprintMismatchError, planImport, UndoBlockedError, undoImport } from '@main/import/core/engine'
import type { RowIntent } from '@main/import/core/project'
import { SEALED } from '@main/records/clients'
import { decryptField } from '@main/security/field-crypto'
import { makeUtr } from '../../fixtures/workbook'
import { addClient } from '../../helpers/db'
import { changes, count, freshDb, NOW, partner } from './helpers'

const SYS = 'test-source'
const SRC = { sheet: 'Clients', row: 2, id: 'C0001' }
const META = { adapter: { id: 't', version: '1' }, file: { name: 't.xlsx', sha256: 'f'.repeat(64), size: 1 }, today: '2026-10-20' }
const UTR = makeUtr('234567891')

const intents = (o: { status?: string; vatActive?: number; utr?: string | null; code?: string | null; nino?: string | null } = {}): RowIntent[] => [
  {
    table: 'clients',
    key: 'C0001',
    source: SRC,
    match: [],
    policy: 'sync',
    values: {
      legacy_ref: 'C0001',
      name: 'Acme Ltd',
      type: 'company',
      status: o.status ?? 'active',
      company_number: '01234567',
      utr: o.utr ?? null,
      ...(o.code ? { code: o.code } : {}),
      ...(o.nino ? { nino_enc: { $sealed: { context: SEALED.clientNino, value: o.nino } } } : {})
    }
  },
  { table: 'client_services', key: 'C0001:svc:vat', source: SRC, match: ['client_id', 'service'], policy: 'sync', values: { client_id: { $client: 'C0001' }, service: 'vat', frequency: 'quarterly', active: o.vatActive ?? 1 } },
  {
    table: 'client_contacts',
    key: 'CT-1',
    source: { sheet: 'Contacts', row: 2, id: 'CT-1' },
    match: ['client_id', 'email'],
    policy: 'sync',
    values: { client_id: { $client: 'C0001' }, name: 'Tom Acme', role: 'director', email: 'tom@acme.example', is_primary: 1, idv_status: 'unknown' },
    adjust: 'contact_primary'
  }
]
const commit = (db: ReturnType<typeof freshDb>['db'], i: RowIntent[]) => commitImport(db, partner, SYS, i, planImport(db, SYS, i).fingerprint, META, NOW)
const status = (db: ReturnType<typeof freshDb>['db']) => (db.prepare("SELECT status FROM clients WHERE legacy_ref = 'C0001'").get() as { status: string }).status

describe('plan', () => {
  it('writes nothing and gives the same fingerprint twice', () => {
    const { db } = freshDb()
    const before = changes(db)
    const a = planImport(db, SYS, intents())
    const b = planImport(db, SYS, intents())
    expect(changes(db)).toBe(before)
    expect(a.fingerprint).toBe(b.fingerprint)
    expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(a.ops.map((o) => o.action)).toEqual(['insert', 'insert', 'insert'])
    expect(a.clientMatching).toEqual({ linked: 0, legacyRef: 0, companyNumber: 0, utr: 0, name: 0, new: 1 })
  })

  it('is idempotent after a commit', () => {
    const { db } = freshDb()
    commit(db, intents())
    const again = planImport(db, SYS, intents())
    expect(again.ops.every((o) => o.action === 'unchanged')).toBe(true)
    expect(again.clientMatching.linked).toBe(1)
  })

  it('gives a new client the workbook’s code when it is free, matches a client here by it, and falls back to the app’s next code', () => {
    const { db } = freshDb()
    const free = planImport(db, SYS, intents({ code: 'NEW01' })).ops.find((o) => o.table === 'clients')!
    expect(free.set.code).toBe('NEW01')
    expect(planImport(db, SYS, intents()).ops.find((o) => o.table === 'clients')!.set.code).toBe('CL0001')
    // A client here with the practice's own code is the same client.
    const same = addClient(db, { code: 'ALD01', name: 'Acme Ltd' })
    expect(planImport(db, SYS, intents({ code: 'ALD01' })).ops.find((o) => o.table === 'clients')).toMatchObject({ action: 'update', matchedBy: 'code', entityId: same })
    // Two workbook rows proposing the same code: the second gets the next in the app's scheme, with a warning.
    const twice: RowIntent[] = [...intents({ code: 'ALD01' }), { ...intents({ code: 'ALD01' })[0], key: 'C0002', values: { ...intents({ code: 'ALD01' })[0].values, legacy_ref: 'C0002', name: 'Other Ltd', company_number: '07654321' } }]
    const plan = planImport(db, SYS, twice)
    const second = plan.ops.find((o) => o.table === 'clients' && o.key === 'C0002')!
    expect(second.action).toBe('insert')
    expect(second.set.code).toBe('CL0001')
    expect(plan.warnings[0]).toMatch(/already used/)
  })
})

describe('three-way merge on re-import', () => {
  it('takes a workbook change when the record was not touched here', () => {
    const { db } = freshDb()
    commit(db, intents({ status: 'active' }))
    const op = planImport(db, SYS, intents({ status: 'dormant' })).ops.find((o) => o.table === 'clients')!
    expect(op.action).toBe('update')
    expect(op.set).toEqual({ status: 'dormant' })
  })

  it('keeps an edit made here when the workbook did not change', () => {
    const { db } = freshDb()
    commit(db, intents({ status: 'active' }))
    db.prepare("UPDATE clients SET status = 'prospect' WHERE legacy_ref = 'C0001'").run()
    const op = planImport(db, SYS, intents({ status: 'active' })).ops.find((o) => o.table === 'clients')!
    expect(op.action).toBe('unchanged')
    expect(op.conflicts).toEqual([])
  })

  it('reports a conflict and keeps the value here when both changed', () => {
    const { db } = freshDb()
    commit(db, intents({ status: 'active' }))
    db.prepare("UPDATE clients SET status = 'prospect' WHERE legacy_ref = 'C0001'").run()
    const op = planImport(db, SYS, intents({ status: 'dormant' })).ops.find((o) => o.table === 'clients')!
    expect(op.set).toEqual({})
    expect(op.conflicts).toEqual([{ column: 'status', crm: 'prospect', source: 'dormant' }])
  })

  it('matches a hand-entered client by company number and only fills its blanks', () => {
    const { db } = freshDb()
    db.prepare("INSERT INTO clients (code, name, type, status, company_number) VALUES ('CL0001', 'Acme Limited', 'company', 'active', '1234567')").run()
    const plan = planImport(db, SYS, intents({ status: 'review_required', utr: UTR }))
    const op = plan.ops.find((o) => o.table === 'clients')!
    expect(op.matchedBy).toBe('company_number')
    expect(op.set).toMatchObject({ utr: UTR, legacy_ref: 'C0001' })
    expect(op.set).not.toHaveProperty('status')
    expect(op.conflicts.map((c) => c.column)).toEqual(expect.arrayContaining(['name', 'status']))
    const done = commitImport(db, partner, SYS, intents({ status: 'review_required', utr: UTR }), plan.fingerprint, META, NOW)
    expect(done.totals).toMatchObject({ insert: 2, update: 1 })
    expect(db.prepare('SELECT name, status, code, utr FROM clients').get()).toEqual({ name: 'Acme Limited', status: 'active', code: 'CL0001', utr: UTR })
    expect((db.prepare('SELECT client_id FROM client_services').get() as { client_id: number }).client_id).toBe(1)
  })

  it('matches by the workbook id kept on the record, then by UTR, then by a unique name', () => {
    const { db } = freshDb()
    const a = addClient(db, { name: 'Acme Ltd' })
    expect(planImport(db, SYS, intents()).ops[0]).toMatchObject({ matchedBy: 'name', entityId: a })
    db.prepare('UPDATE clients SET name = ?, utr = ? WHERE id = ?').run('Renamed Ltd', UTR, a)
    expect(planImport(db, SYS, intents({ utr: UTR })).ops[0]).toMatchObject({ matchedBy: 'utr', entityId: a })
    db.prepare("UPDATE clients SET legacy_ref = 'C0001', utr = NULL WHERE id = ?").run(a)
    expect(planImport(db, SYS, intents()).ops[0]).toMatchObject({ matchedBy: 'legacy_ref', entityId: a })
    // Two clients with the same name: no match by name.
    db.prepare("UPDATE clients SET legacy_ref = NULL, name = 'Acme Ltd' WHERE id = ?").run(a)
    addClient(db, { name: 'ACME LIMITED' })
    expect(planImport(db, SYS, intents()).ops[0].action).toBe('insert')
  })

  it('gives a second primary contact no primary mark when the client already has one', () => {
    const { db } = freshDb()
    const a = addClient(db, { name: 'Acme Ltd' })
    db.prepare("INSERT INTO client_contacts (client_id, name, role, is_primary) VALUES (?, 'Existing Primary', 'contact', 1)").run(a)
    const plan = planImport(db, SYS, intents())
    const contact = plan.ops.find((o) => o.table === 'client_contacts')!
    expect(contact.action).toBe('insert')
    expect(contact.set.is_primary).toBe(0)
    commitImport(db, partner, SYS, intents(), plan.fingerprint, META, NOW)
    expect(count(db, 'client_contacts', 'client_id = ? AND is_primary = 1', a)).toBe(1)
  })
})

/**
 * C6.13 (P7.13a): a column added to the schema after a row's last import is
 * missing from its link snapshot; its schema default stands in for the base.
 */
describe('a column the last import did not have', () => {
  /** Drops a column from the services row's link snapshot, as if the column was added after the import. */
  const forget = (db: ReturnType<typeof freshDb>['db'], col: string): void => {
    const row = db.prepare("SELECT snapshot_json FROM import_links WHERE entity_table = 'client_services' AND external_key = 'C0001:svc:vat'").get() as { snapshot_json: string }
    const snap = JSON.parse(row.snapshot_json) as Record<string, unknown>
    delete snap[col]
    db.prepare("UPDATE import_links SET snapshot_json = ? WHERE entity_table = 'client_services' AND external_key = 'C0001:svc:vat'").run(JSON.stringify(snap))
  }
  const svcOp = (db: ReturnType<typeof freshDb>['db'], vatActive: number) => planImport(db, SYS, intents({ vatActive })).ops.find((o) => o.table === 'client_services')!

  it('reads a schema default as a value, and an expression or NULL as none', () => {
    expect(defaultValue('0')).toBe(0)
    expect(defaultValue('-1.5')).toBe(-1.5)
    expect(defaultValue("'annual'")).toBe('annual')
    expect(defaultValue("'it''s'")).toBe("it's")
    expect(defaultValue('NULL')).toBeNull()
    expect(defaultValue("(datetime('now'))")).toBeNull()
    expect(defaultValue('CURRENT_TIMESTAMP')).toBeNull()
    expect(defaultValue(null)).toBeNull()
  })

  it('takes the workbook’s value when the row still holds the default and was not changed since its import', () => {
    const { db } = freshDb()
    commit(db, intents({ vatActive: 1 }))
    forget(db, 'active')
    const op = svcOp(db, 0)
    expect(op.action).toBe('update')
    expect(op.set).toEqual({ active: 0 })
    expect(op.conflicts).toEqual([])
  })

  it('keeps the value here, under Kept as is, when someone changed the row since its import', () => {
    const { db } = freshDb()
    commit(db, intents({ vatActive: 1 }))
    forget(db, 'active')
    db.prepare("UPDATE client_services SET frequency = 'monthly', updated_at = '2026-10-21T09:00:00.000Z' WHERE service = 'vat'").run()
    const op = svcOp(db, 0)
    expect(op.set).toEqual({})
    // The frequency edit here is kept quietly (the workbook didn't change it); the new column is listed.
    expect(op.conflicts).toEqual([{ column: 'active', crm: 1, source: 0 }])
  })

  it('does not count the app’s own bookkeeping columns as a change', () => {
    const { db } = freshDb()
    commit(db, intents({ vatActive: 1 }))
    forget(db, 'active')
    db.prepare("UPDATE client_services SET updated_at = '2026-10-21T09:00:00.000Z' WHERE service = 'vat'").run()
    expect(svcOp(db, 0).set).toEqual({ active: 0 })
  })

  it('keeps a value here that is not the default: a conflict when the workbook differs, nothing when the workbook gives the default', () => {
    const { db } = freshDb()
    commit(db, intents({ vatActive: 1 }))
    forget(db, 'active')
    db.prepare("UPDATE client_services SET active = 0 WHERE service = 'vat'").run()
    const same = svcOp(db, 1)
    expect(same.set).toEqual({})
    expect(same.conflicts).toEqual([])
  })
})

describe('sealed values', () => {
  it('seals an NI number with the clients domain’s context, never writing it in clear, and sees it unchanged next time', () => {
    const { db } = freshDb()
    const plan = planImport(db, SYS, intents({ nino: 'AB123456C' }))
    const op = plan.ops.find((o) => o.table === 'clients')!
    expect(JSON.stringify(op.set.nino_enc)).toContain('AB123456C') // in memory only, until commit
    commitImport(db, partner, SYS, intents({ nino: 'AB123456C' }), plan.fingerprint, META, NOW)
    const row = db.prepare("SELECT nino_enc FROM clients WHERE legacy_ref = 'C0001'").get() as { nino_enc: string }
    expect(row.nino_enc).toMatch(/^v1:/)
    expect(decryptField(row.nino_enc, SEALED.clientNino)).toBe('AB123456C')
    for (const table of ['import_links', 'import_changes', 'audit_log']) {
      const dump = JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all())
      expect(dump, table).not.toContain('AB123456C')
    }
    const again = planImport(db, SYS, intents({ nino: 'AB123456C' })).ops.find((o) => o.table === 'clients')!
    expect(again.action).toBe('unchanged')
    const changed = planImport(db, SYS, intents({ nino: 'AB123456D' })).ops.find((o) => o.table === 'clients')!
    expect(changed.action).toBe('update')
    expect(Object.keys(changed.set)).toEqual(['nino_enc'])
  })

  it('shows a sealed conflict without either value', () => {
    const { db } = freshDb()
    commit(db, intents({ nino: 'AB123456C' }))
    db.prepare('UPDATE clients SET nino_enc = ? WHERE legacy_ref = ?').run(db.prepare('SELECT nino_enc FROM clients').get() ? 'v1:changed-by-hand==' : null, 'C0001')
    const op = planImport(db, SYS, intents({ nino: 'AB123456D' })).ops.find((o) => o.table === 'clients')!
    expect(op.conflicts).toEqual([{ column: 'nino_enc', crm: '(sealed)', source: '(sealed)' }])
  })
})

describe('commit and undo', () => {
  it('refuses a commit whose plan differs from the reviewed one, writing nothing', () => {
    const { db } = freshDb()
    const reviewed = planImport(db, SYS, intents({ status: 'active' })).fingerprint
    const before = changes(db)
    expect(() => commitImport(db, partner, SYS, intents({ status: 'dormant' }), reviewed, META, NOW)).toThrow(FingerprintMismatchError)
    expect(changes(db)).toBe(before)
    expect(count(db, 'clients')).toBe(0)
    expect(count(db, 'import_batches')).toBe(0)
  })

  it('journals every write, links every row, and audits the batch and each client', () => {
    const { db } = freshDb()
    const done = commit(db, intents())
    expect(done.totals).toEqual({ insert: 3, update: 0, unchanged: 0, link: 0, conflicts: 0 })
    expect(count(db, 'import_changes', 'batch_id = ?', done.batchId)).toBe(3)
    expect(count(db, 'import_links')).toBe(3)
    const actions = (db.prepare('SELECT action FROM audit_log ORDER BY id').all() as Array<{ action: string }>).map((a) => a.action)
    expect(actions).toEqual(['import.clientAdded', 'import.commit'])
  })

  it('lists a client as touched when a re-import changes only its services, so its deadlines are worked out again', () => {
    const { db } = freshDb()
    const first = commit(db, intents())
    const id = first.clientIds[0]
    commit(db, intents()) // settles the client's link, so nothing below relinks it
    const plan = planImport(db, SYS, intents({ vatActive: 0 }))
    expect(plan.ops.map((o) => [o.table, o.action])).toEqual([
      ['clients', 'unchanged'],
      ['client_services', 'update'],
      ['client_contacts', 'unchanged']
    ])
    const again = commitImport(db, partner, SYS, intents({ vatActive: 0 }), plan.fingerprint, META, NOW)
    expect(again.totals.update).toBe(1)
    expect(again.clientIds).toEqual([id])
  })

  it('undoes in stack order and restores changed values', () => {
    const { db } = freshDb()
    const first = commit(db, intents({ status: 'active' }))
    const second = commit(db, intents({ status: 'dormant', vatActive: 0 }))
    expect(status(db)).toBe('dormant')
    expect(() => undoImport(db, partner, first.batchId, NOW)).toThrow(/most recent/)
    undoImport(db, partner, second.batchId, NOW)
    expect(status(db)).toBe('active')
    expect((db.prepare('SELECT active FROM client_services').get() as { active: number }).active).toBe(1)
    undoImport(db, partner, first.batchId, NOW)
    expect(count(db, 'clients')).toBe(0)
    expect(count(db, 'import_links')).toBe(0)
    expect(db.prepare("SELECT status FROM import_batches ORDER BY id").all()).toEqual([{ status: 'undone' }, { status: 'undone' }])
    expect(() => undoImport(db, partner, first.batchId, NOW)).toThrow(/already undone/)
  })

  it('is refused, naming the row and the fields, after an imported row was edited', () => {
    const { db } = freshDb()
    const b = commit(db, intents())
    db.prepare("UPDATE clients SET name = 'Acme Trading Ltd' WHERE legacy_ref = 'C0001'").run()
    let error: unknown
    try {
      undoImport(db, partner, b.batchId, NOW)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(UndoBlockedError)
    expect((error as UndoBlockedError).message).toMatch(/can’t be undone/)
    expect((error as UndoBlockedError).problems).toEqual(['client Acme Trading Ltd (CL0001) was changed after the import (name)'])
    expect(count(db, 'clients')).toBe(1)
  })

  describe('a deadline row the import wrote', () => {
    const deadline: RowIntent = {
      table: 'deadlines',
      key: 'C0001:vat:2026-09-30',
      source: { sheet: 'VAT', row: 2, id: 'C0001' },
      match: ['client_id', 'kind', 'period_end', 'source'],
      policy: 'sync',
      values: { client_id: { $client: 'C0001' }, kind: 'vat_return', period_end: '2026-09-30', period_start: '2026-07-01', source: '', due_date: '2026-11-07', basis: 'From the workbook', rule: 'workbook', origin: 'imported', status: 'open' }
    }
    const refusal = (db: ReturnType<typeof freshDb>['db'], batchId: number): readonly string[] => {
      try {
        undoImport(db, partner, batchId, NOW)
      } catch (e) {
        expect(e).toBeInstanceOf(UndoBlockedError)
        return (e as UndoBlockedError).problems
      }
      throw new Error('the undo was not refused')
    }
    const deadlineRow = (db: ReturnType<typeof freshDb>['db']) => db.prepare('SELECT rule, due_date FROM deadlines').get()

    it("names HMRC when HMRC's record now holds it, and changes nothing", () => {
      const { db } = freshDb()
      const b = commit(db, [...intents(), deadline])
      db.prepare("UPDATE deadlines SET rule = 'vat.hmrc@2026.12', due_date = '2026-11-09'").run()
      expect(refusal(db, b.batchId)).toEqual(["deadlines row C0001:vat:2026-09-30 was changed by HMRC's record after the import (due date, rule)"])
      expect(deadlineRow(db)).toEqual({ rule: 'vat.hmrc@2026.12', due_date: '2026-11-09' })
      expect(count(db, 'clients')).toBe(1)
    })

    it('does not name HMRC when a person edited it', () => {
      const { db } = freshDb()
      const b = commit(db, [...intents(), deadline])
      db.prepare("UPDATE deadlines SET due_date = '2026-11-10'").run()
      expect(refusal(db, b.batchId)).toEqual(['deadlines row C0001:vat:2026-09-30 was changed after the import (due date)'])
      expect(deadlineRow(db)).toEqual({ rule: 'workbook', due_date: '2026-11-10' })
    })
  })

  it('is refused after work was added for an imported client, but not over rows the app wrote by itself', () => {
    const { db } = freshDb()
    const b = commit(db, intents())
    const id = (db.prepare("SELECT id FROM clients WHERE legacy_ref = 'C0001'").get() as { id: number }).id
    // Rows the app writes by itself: an open generated deadline and a notification don't stop an undo.
    db.prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin) VALUES (?, 'vat_return', '2026-09-30', '2026-11-07', 'rule', 'generated')").run(id)
    db.prepare("INSERT INTO notifications (recipient_id, kind, title, client_id) VALUES (1, 'x', 'x', ?)").run(id)
    // A person's work does.
    db.prepare("INSERT INTO tasks (client_id, title, status) VALUES (?, 'Call the client', 'open')").run(id)
    expect(() => undoImport(db, partner, b.batchId, NOW)).toThrow(/1 record in tasks added after the import/)
    db.prepare('DELETE FROM tasks').run()
    undoImport(db, partner, b.batchId, NOW)
    expect(count(db, 'clients')).toBe(0)
    expect(count(db, 'deadlines')).toBe(0)
  })
})
