/**
 * The engine on hand-made row intents: a plan writes nothing and is
 * reproducible; a commit refuses a plan other than the one reviewed; a
 * re-import is idempotent; the three-way merge keeps CRM edits and reports
 * conflicts; a hand-entered client is matched and only its blanks filled;
 * sealed values are sealed and compared without ever being written in
 * clear; codes come from the workbook when free, else the app's scheme;
 * undo puts everything back and is refused, naming the row, after an edit,
 * and naming HMRC when HMRC's record now holds an imported deadline; held
 * rows are written sealed, triage on them never blocks an undo, and a
 * re-import never adds or changes one already here (07 §7.2); what a run
 * leaves out on purpose is part of the fingerprint, so a commit must name
 * the set that was reviewed, and the batch, the audit entry and the result
 * carry it (07 §5).
 */
import { describe, expect, it } from 'vitest'
import { commitImport, defaultValue, FingerprintMismatchError, planImport, UndoBlockedError, undoImport } from '@main/import/core/engine'
import type { CanonicalBundle } from '@main/import/core/canonical'
import { HELD_PAYLOAD_CONTEXT, HELD_RETENTION_DAYS, project, type RowIntent } from '@main/import/core/project'
import type { ImportOmission } from '@shared/contracts/import'
import { addDays } from '@shared/domain/dates'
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

/**
 * 07 §5 (OD-22), P5.9: what a run leaves out on purpose can't be read from
 * the ops (a row left out and a row that would have been skipped anyway plan
 * alike), so the set itself is hashed into the fingerprint. The same intents
 * with another set are another plan, and a commit must name the very set
 * that was reviewed.
 */
describe('what a run leaves out on purpose', () => {
  const print = (db: ReturnType<typeof freshDb>['db'], omitted?: ImportOmission): string => planImport(db, SYS, intents(), { omitted }).fingerprint
  const batchOf = (db: ReturnType<typeof freshDb>['db'], batchId: number) => db.prepare('SELECT plan_fingerprint, stats_json FROM import_batches WHERE id = ?').get(batchId) as { plan_fingerprint: string; stats_json: string }
  const auditOf = (db: ReturnType<typeof freshDb>['db']) => db.prepare("SELECT summary, after_json FROM audit_log WHERE action = 'import.commit'").get() as { summary: string; after_json: string }

  it('gives the same intents a different fingerprint for each different set', () => {
    const { db } = freshDb()
    const whole = planImport(db, SYS, intents())
    const without = planImport(db, SYS, intents(), { omitted: { clientKeys: ['C0003'], sheets: [] } })
    // Nothing in the plan's rows differs: only the fingerprint tells the two plans apart.
    expect(without.ops).toEqual(whole.ops)
    expect(without.skipped).toEqual(whole.skipped)
    expect(without.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(without.fingerprint).not.toBe(whole.fingerprint)
    const sets: ImportOmission[] = [
      { clientKeys: [], sheets: [] },
      { clientKeys: ['C0003'], sheets: [] },
      { clientKeys: ['C0004'], sheets: [] },
      { clientKeys: ['C0003', 'C0004'], sheets: [] },
      { clientKeys: [], sheets: ['VAT'] },
      // A client whose id reads like a sheet's name is not that sheet.
      { clientKeys: ['VAT'], sheets: [] },
      { clientKeys: [], sheets: ['Credentials', 'VAT'] },
      { clientKeys: ['C0003'], sheets: ['VAT'] }
    ]
    expect(new Set(sets.map((s) => print(db, s))).size).toBe(sets.length)
  })

  it('gives one set the same fingerprint however it is listed, and nothing left out the fingerprint of the rows alone', () => {
    const { db } = freshDb()
    expect(print(db, { clientKeys: ['C0004', 'C0003', 'C0004'], sheets: ['VAT', 'Credentials', 'VAT'] })).toBe(print(db, { clientKeys: ['C0003', 'C0004'], sheets: ['Credentials', 'VAT'] }))
    expect(print(db, { clientKeys: [], sheets: [] })).toBe(print(db))
    expect(print(db)).toBe(planImport(db, SYS, intents()).fingerprint)
  })

  it('holds a commit to the set that was reviewed, writing nothing otherwise, and records and returns it', () => {
    const { db } = freshDb()
    const omitted: ImportOmission = { clientKeys: ['C0004', 'C0003', 'C0004'], sheets: ['VAT'] }
    const cascade = [
      { table: 'clients', label: 'Clients', count: 2 },
      { table: 'client_contacts', label: 'Contacts', count: 3 }
    ]
    const reviewed = print(db, omitted)
    const before = changes(db)
    // No set, another set, or the whole plan's fingerprint: each is a plan other than the one reviewed.
    expect(() => commitImport(db, partner, SYS, intents(), reviewed, META, NOW)).toThrow(FingerprintMismatchError)
    expect(() => commitImport(db, partner, SYS, intents(), reviewed, { ...META, omitted: { clientKeys: ['C0003'], sheets: ['VAT'] } }, NOW)).toThrow(FingerprintMismatchError)
    expect(() => commitImport(db, partner, SYS, intents(), print(db), { ...META, omitted }, NOW)).toThrow(FingerprintMismatchError)
    expect(changes(db)).toBe(before)
    expect(count(db, 'import_batches')).toBe(0)
    expect(count(db, 'clients')).toBe(0)

    const done = commitImport(db, partner, SYS, intents(), reviewed, { ...META, omitted, cascade }, NOW)
    // Each list sorted and without repeats, with what leaving the clients out also left out beside it.
    const recorded = { clientKeys: ['C0003', 'C0004'], sheets: ['VAT'], cascade }
    expect(done.omitted).toEqual(recorded)
    expect(done.totals.insert).toBe(3)
    const batch = batchOf(db, done.batchId)
    expect(batch.plan_fingerprint).toBe(reviewed)
    expect((JSON.parse(batch.stats_json) as { omitted: unknown }).omitted).toEqual(recorded)
    const audit = auditOf(db)
    expect(JSON.parse(audit.after_json)).toMatchObject({ fingerprint: reviewed, omitted: recorded })
    expect(audit.summary).toMatch(/; 2 clients and 1 sheet left out on purpose$/)
  })

  it('records and returns empty lists when nothing was left out, and the audit summary says nothing of it', () => {
    const { db } = freshDb()
    const done = commit(db, intents())
    const nothing = { clientKeys: [], sheets: [], cascade: [] }
    expect(done.omitted).toEqual(nothing)
    expect((JSON.parse(batchOf(db, done.batchId).stats_json) as { omitted: unknown }).omitted).toEqual(nothing)
    const audit = auditOf(db)
    expect(JSON.parse(audit.after_json)).toMatchObject({ omitted: nothing })
    expect(audit.summary).not.toContain('left out')
  })
})

describe('held rows', () => {
  const ADDRESS = 'lost.person@nowhere.example'
  const LOGIN_ID = 'user-77-held'
  const bundle = (): CanonicalBundle => ({
    adapter: { id: 't', label: 'Test', version: '1' },
    sourceSystem: SYS,
    file: META.file,
    clients: [],
    contacts: [],
    periods: [],
    payrollSchemes: [],
    pensionSchemes: [],
    saRegistrations: [],
    links: [],
    logins: [],
    heldEmails: [
      { key: 'email:EM-0003', source: { sheet: 'Email_Directory', row: 4, id: 'EM-0003' }, clientRef: 'C9999', matchWords: 'Unmatched', payload: { address: ADDRESS, nameOnRecord: 'Lost Person', matchedTo: null, action: null, source: 'Inbox', notes: null } },
      { key: 'email:EM-0004', source: { sheet: 'Email_Directory', row: 5, id: 'EM-0004' }, clientRef: null, matchWords: 'Review', payload: { address: 'other@nowhere.example', nameOnRecord: null, matchedTo: null, action: null, source: null, notes: null } }
    ],
    heldLogins: [{ key: 'login:CRED-0005', source: { sheet: 'Credentials', row: 6, id: 'CRED-0005' }, clientRef: 'C8888', payload: { platform: 'HMRC', loginId: LOGIN_ID, lastVerified: null, notes: null } }],
    issues: [],
    findings: [],
    excluded: [],
    unmappedColumns: [],
    warnings: []
  })
  const heldIntents = (): RowIntent[] => project(bundle(), { today: META.today, people: [] }).intents
  const rows = (db: ReturnType<typeof freshDb>['db']) => db.prepare('SELECT * FROM import_held_rows ORDER BY external_key').all() as Array<Record<string, unknown>>

  it('projects one insert-only intent per held row, with the value sealed and the retention date set', () => {
    const held = heldIntents()
    expect(held.map((i) => [i.table, i.key, i.policy])).toEqual([
      ['import_held_rows', 'email:EM-0003', 'insert_only'],
      ['import_held_rows', 'email:EM-0004', 'insert_only'],
      ['import_held_rows', 'login:CRED-0005', 'insert_only']
    ])
    expect(held[0]).toMatchObject({ match: ['source_system', 'external_key'], values: { source_system: SYS, external_key: 'email:EM-0003', kind: 'email', source_sheet: 'Email_Directory', source_row: 4, source_id: 'EM-0003', client_ref: 'C9999', match_words: 'Unmatched', status: 'held', expires_on: addDays(META.today, HELD_RETENTION_DAYS) } })
    expect(held[0].values.payload_enc).toEqual({ $sealed: { context: HELD_PAYLOAD_CONTEXT, value: expect.stringContaining(ADDRESS) } })
    expect(held[2].values).toMatchObject({ kind: 'login', match_words: null })
  })

  it('writes the rows at commit, sealed, and keeps the values out of the plan, the fingerprint and the link snapshots', () => {
    const { db } = freshDb()
    const plan = planImport(db, SYS, heldIntents())
    expect(plan.ops.map((o) => o.action)).toEqual(['insert', 'insert', 'insert'])
    expect(JSON.stringify(plan.ops.map((o) => ({ set: Object.fromEntries(Object.entries(o.set).map(([k, v]) => [k, typeof v === 'object' && v && '$sealed' in v ? 'sealed' : v])) })))).not.toContain(ADDRESS)
    const done = commitImport(db, partner, SYS, heldIntents(), plan.fingerprint, META, NOW)
    expect(done.totals.insert).toBe(3)
    const written = rows(db)
    expect(written.map((r) => [r.kind, r.status, r.expires_on, r.client_id])).toEqual([
      ['email', 'held', '2027-01-18', null],
      ['email', 'held', '2027-01-18', null],
      ['login', 'held', '2027-01-18', null]
    ])
    expect(String(written[0].payload_enc)).toMatch(/^v\d+:/)
    expect(JSON.parse(decryptField(String(written[0].payload_enc), HELD_PAYLOAD_CONTEXT)!)).toMatchObject({ address: ADDRESS, nameOnRecord: 'Lost Person' })
    expect(JSON.parse(decryptField(String(written[2].payload_enc), HELD_PAYLOAD_CONTEXT)!)).toMatchObject({ loginId: LOGIN_ID })
    const stored = JSON.stringify(db.prepare("SELECT snapshot_json FROM import_links WHERE entity_table = 'import_held_rows'").all()) + JSON.stringify(db.prepare("SELECT after_json FROM import_changes WHERE entity_table = 'import_held_rows'").all())
    expect(stored).not.toContain(ADDRESS)
    expect(stored).not.toContain(LOGIN_ID)
  })

  it('undoes the import after a row was discarded and another attributed, and deletes them with the batch', () => {
    const { db } = freshDb()
    const b = commit(db, [...intents(), ...heldIntents()])
    const clientId = (db.prepare("SELECT id FROM clients WHERE legacy_ref = 'C0001'").get() as { id: number }).id
    const contactId = (db.prepare('SELECT id FROM client_contacts').get() as { id: number }).id
    db.prepare("UPDATE import_held_rows SET status = 'discarded', payload_enc = NULL, resolved_at = ?, resolved_by = 1 WHERE external_key = 'email:EM-0003'").run(NOW.toISOString())
    db.prepare("UPDATE import_held_rows SET status = 'attributed', payload_enc = NULL, client_id = ?, contact_id = ?, resolved_at = ?, resolved_by = 1 WHERE external_key = 'email:EM-0004'").run(clientId, contactId, NOW.toISOString())
    undoImport(db, partner, b.batchId, NOW)
    expect(count(db, 'import_held_rows')).toBe(0)
    expect(count(db, 'clients')).toBe(0)
    expect(count(db, 'import_links')).toBe(0)
  })

  it('still refuses the undo when something other than triage changed a held row', () => {
    const { db } = freshDb()
    const b = commit(db, heldIntents())
    db.prepare("UPDATE import_held_rows SET client_ref = 'C0002' WHERE external_key = 'login:CRED-0005'").run()
    expect(() => undoImport(db, partner, b.batchId, NOW)).toThrow(UndoBlockedError)
    expect(count(db, 'import_held_rows')).toBe(3)
  })

  it('inserts nothing on a re-import for a row already held, discarded or attributed, and changes none of them', () => {
    const { db } = freshDb()
    commit(db, [...intents(), ...heldIntents()])
    const clientId = (db.prepare("SELECT id FROM clients WHERE legacy_ref = 'C0001'").get() as { id: number }).id
    db.prepare("UPDATE import_held_rows SET status = 'discarded', payload_enc = NULL, resolved_at = ?, resolved_by = 1 WHERE external_key = 'email:EM-0003'").run(NOW.toISOString())
    db.prepare("UPDATE import_held_rows SET status = 'attributed', payload_enc = NULL, client_id = ?, resolved_at = ? WHERE external_key = 'login:CRED-0005'").run(clientId, NOW.toISOString())
    const before = rows(db)
    const later = { ...META, today: '2026-12-01' }
    const again = [...intents(), ...project(bundle(), { today: later.today, people: [] }).intents]
    const plan = planImport(db, SYS, again)
    expect(plan.ops.filter((o) => o.table === 'import_held_rows').map((o) => [o.action, o.set])).toEqual([
      ['unchanged', {}],
      ['unchanged', {}],
      ['unchanged', {}]
    ])
    const done = commitImport(db, partner, SYS, again, plan.fingerprint, later, NOW)
    expect(done.totals.insert).toBe(0)
    expect(rows(db)).toEqual(before)
    expect(count(db, 'import_held_rows')).toBe(3)
  })
})
