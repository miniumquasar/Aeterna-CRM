/**
 * Working on the registers from the Client file (Level 4, bundle 4C): contacts,
 * deadlines and the issues found in the data — and closing a deadline from
 * Compliance → Deadlines, whichever list it came from.
 */
import { describe, expect, it } from 'vitest'
import {
  completeDeadline, deleteContact, listContacts, listIssues, listPeriods, lookups, saveContact, savePeriod, setIssueStatus
} from '../../src/main/records/registers'
import { openDeadlines } from '../../src/main/records/deadlines'
import { auditOf, local, manager, partner, practice, staffA, staffB } from './helpers'

describe('contacts', () => {
  it('adds and changes contacts, with one primary contact per client', () => {
    const db = practice()
    const first = saveContact(db, staffA, { client_ref: 'C1', name: 'Jo Bloggs', contact_type: 'director', email: 'jo@alpha.example', is_primary: true })
    const second = saveContact(db, staffA, { client_ref: 'C1', name: 'Sam Books', contact_type: 'bookkeeper', phone: '+44 (0)20 7946 0000' })
    expect(listContacts(db, staffA, 'C1').map((c) => [c.name, c.is_primary])).toEqual([['Jo Bloggs', 1], ['Sam Books', 0]])
    saveContact(db, staffA, { id: second.id, is_primary: true })
    expect(listContacts(db, staffA, 'C1').map((c) => [c.name, c.is_primary])).toEqual([['Sam Books', 1], ['Jo Bloggs', 0]])
    expect(auditOf(db, 'Updated contact').map((e) => e.new)).toEqual([
      { client_ref: 'C1', name: 'Jo Bloggs', is_primary: 0 },
      { client_ref: 'C1', name: 'Sam Books', is_primary: 1 }
    ])
    expect(first.contact_type).toBe('director')
  })

  it('needs a name or an email address that looks right, and checks a value only when it changes', () => {
    const db = practice()
    expect(() => saveContact(db, staffA, { client_ref: 'C1', role: 'Finance' })).toThrow(/name or an email address/)
    expect(() => saveContact(db, staffA, { client_ref: 'C1', name: 'A', email: 'not-an-email' })).toThrow(/email address doesn’t look right/)
    expect(() => saveContact(db, staffA, { client_ref: 'C1', name: 'A', phone: 'call reception' })).toThrow(/phone number/)
    db.exec("INSERT INTO client_contacts (client_ref, name, email) VALUES ('C1', 'Imported', 'imported@')")
    const imported = listContacts(db, staffA, 'C1')[0]
    saveContact(db, staffA, { ...imported, role: 'Director' }) // the odd email came with the import and isn't changed
    expect(listContacts(db, staffA, 'C1')[0]).toMatchObject({ role: 'Director', email: 'imported@' })
  })

  it('dates identity verification, and keeps contacts to the people who may see the client', () => {
    const db = practice()
    const c = saveContact(db, staffA, { client_ref: 'C1', name: 'Jo', idv_status: 'verified', ch_personal_code: 'ab12 cd34 ef5' })
    expect(c).toMatchObject({ idv_status: 'verified', idv_verified_on: local(), ch_personal_code: 'AB12CD34EF5' })
    expect(saveContact(db, staffA, { id: c.id, idv_status: 'code_held' })).toMatchObject({ idv_verified_on: null })
    expect(() => saveContact(db, staffA, { id: c.id, idv_status: 'probably' })).toThrow(/identity verification/)
    expect(() => saveContact(db, staffB, { id: c.id, name: 'Changed' })).toThrow(/assigned to you/)
    expect(() => saveContact(db, staffA, { client_ref: 'C2', name: 'X' })).toThrow(/assigned to you/)
    expect(() => listContacts(db, staffB, 'C1')).toThrow(/assigned to you/)
  })

  it('removes a contact with its own extra fields, and records what it was', () => {
    const db = practice()
    const c = saveContact(db, staffA, { client_ref: 'C1', name: 'Leaving Soon' })
    db.prepare("INSERT INTO custom_field_values (entity_table, entity_id, field_key, value) VALUES ('client_contacts', ?, 'shoe_size', '9')").run(c.id)
    expect(() => deleteContact(db, staffB, c.id)).toThrow(/assigned to you/)
    deleteContact(db, staffA, c.id)
    expect(listContacts(db, staffA, 'C1')).toEqual([])
    expect(db.prepare("SELECT COUNT(*) AS n FROM custom_field_values WHERE entity_table = 'client_contacts'").get()).toEqual({ n: 0 })
    expect(auditOf(db, 'Removed contact')[0].old).toMatchObject({ client_ref: 'C1', name: 'Leaving Soon' })
    expect(lookups(db, 'contact_type').map((l) => l.value_key)).toContain('bookkeeper')
  })
})

describe('deadlines', () => {
  it('adds a deadline by hand, once per period, with the tax year written the usual way', () => {
    const db = practice()
    const p = savePeriod(db, staffA, { client_ref: 'C1', obligation: 'self_assessment', tax_year: '2025/2026', due_date: '2027-01-31' })
    expect(p).toMatchObject({ period_key: '2025-26', tax_year: '2025-26', status: 'not_started', due_date_basis: 'manual' })
    expect(() => savePeriod(db, staffA, { client_ref: 'C1', obligation: 'self_assessment', tax_year: '2025-26', due_date: '2027-01-31' })).toThrow(/already has a self assessment deadline/)
    expect(() => savePeriod(db, staffA, { client_ref: 'C1', obligation: 'self_assessment', tax_year: '2025-27', due_date: '2027-01-31' })).toThrow(/one year into the next/)
    expect(() => savePeriod(db, staffA, { client_ref: 'C1', obligation: 'tea_break', due_date: '2027-01-31' })).toThrow(/kind of deadline/)
    expect(() => savePeriod(db, staffA, { client_ref: 'C1', obligation: 'vat_return', period_end: '2026-09-30' })).toThrow(/Choose the due date/)
    const vat = savePeriod(db, staffA, { client_ref: 'C1', obligation: 'vat_return', period_end: '2026-09-30', due_date: '2026-11-07' })
    expect(vat.period_key).toBe('2026-09-30')
    expect(auditOf(db, 'Added deadline')).toHaveLength(2)
  })

  it('closes a deadline filed today unless told otherwise, and clears the date when it is opened again', () => {
    const db = practice()
    const p = savePeriod(db, staffA, { client_ref: 'C1', obligation: 'vat_return', period_end: '2026-06-30', due_date: local(-3) })
    expect(savePeriod(db, staffA, { id: p.id, status: 'filed' })).toMatchObject({ status: 'filed', filed_date: local() })
    expect(savePeriod(db, staffA, { id: p.id, status: 'in_progress' })).toMatchObject({ status: 'in_progress', filed_date: null })
    expect(savePeriod(db, staffA, { id: p.id, filed_date: local(-1), reference: 'VAT-ACK-1' })).toMatchObject({ status: 'filed', filed_date: local(-1), reference: 'VAT-ACK-1' })
    expect(() => savePeriod(db, staffA, { id: p.id, filed_date: local(1) })).toThrow(/in the future/)
    expect(savePeriod(db, staffA, { id: p.id, status: 'not_applicable' })).toMatchObject({ status: 'not_applicable', filed_date: null })
    expect(auditOf(db, 'Marked deadline filed')).toHaveLength(2)
    expect(auditOf(db, 'Opened deadline again')).toHaveLength(1)
  })

  it('lets partners and managers say who a deadline is with', () => {
    const db = practice()
    const p = savePeriod(db, manager, { client_ref: 'C1', obligation: 'ct600', period_end: '2026-03-31', due_date: '2027-03-31', assigned_to: 'staff b' })
    expect(p.assigned_to).toBe('Staff B')
    expect(() => savePeriod(db, staffA, { id: p.id, assigned_to: 'Staff A' })).toThrow(/Only partners and managers/)
    savePeriod(db, staffA, { id: p.id, assigned_to: 'Staff B', notes: 'Waiting for the trial balance' }) // unchanged: fine
    expect(listPeriods(db, staffA, 'C1')[0]).toMatchObject({ assigned_to: 'Staff B', notes: 'Waiting for the trial balance' })
  })

  it('closes a deadline from the list: a register period, or a due date on the client record', () => {
    const db = practice()
    db.exec(`UPDATE clients SET vat_due = '${local(4)}', accounts_due = '${local(20)}' WHERE ref = 'C1'`)
    const p = savePeriod(db, partner, { client_ref: 'C1', obligation: 'confirmation_statement', period_end: local(-10), due_date: local(4) })
    const keys = (): string[] => openDeadlines(db, staffA, { withinDays: 30 }).map((d) => d.key)
    const clientId = (db.prepare("SELECT id FROM clients WHERE ref = 'C1'").get() as { id: number }).id
    expect(keys()).toEqual(expect.arrayContaining([`p${p.id}`, `c${clientId}-vat_return`, `c${clientId}-annual_accounts`]))

    completeDeadline(db, staffA, { key: `p${p.id}`, outcome: 'filed', reference: 'CS01 accepted' })
    completeDeadline(db, staffA, { key: `c${clientId}-vat_return`, outcome: 'filed', filedDate: local(-1) })
    completeDeadline(db, staffA, { key: `c${clientId}-annual_accounts`, outcome: 'not_applicable' })
    expect(keys()).toEqual([])
    expect(listPeriods(db, staffA, 'C1').map((x) => [x.obligation, x.status, x.filed_date, x.period_key])).toEqual(expect.arrayContaining([
      ['confirmation_statement', 'filed', local(), local(-10)],
      ['vat_return', 'filed', local(-1), `due:${local(4)}`],
      ['annual_accounts', 'not_applicable', null, `due:${local(20)}`]
    ]))
    // The client record's own dates are left as they were.
    expect(db.prepare("SELECT vat_due FROM clients WHERE ref = 'C1'").get()).toEqual({ vat_due: local(4) })
    expect(() => completeDeadline(db, staffA, { key: `p${p.id}`, outcome: 'filed' })).toThrow(/already closed/)
    expect(() => completeDeadline(db, staffB, { key: `c${clientId}-vat_return`, outcome: 'filed' })).toThrow(/assigned to you/)
    expect(() => completeDeadline(db, staffA, { key: 'x1', outcome: 'filed' })).toThrow(/isn’t a deadline from the list/)
    expect(() => completeDeadline(db, staffA, { key: `p${p.id}`, outcome: 'done' })).toThrow(/filed or isn’t needed/)
    expect(auditOf(db, 'Marked deadline filed').map((e) => e.user_name)).toEqual(['Staff A', 'Staff A'])
  })
})

describe('one client’s open deadlines (the Client file)', () => {
  it('lists only that client’s, for someone who may see it', () => {
    const db = practice()
    db.exec(`UPDATE clients SET vat_due = '${local(5)}' WHERE ref IN ('C1', 'C2')`)
    expect(openDeadlines(db, partner, { clientRef: 'C1' }).map((d) => d.client_ref)).toEqual(['C1'])
    expect(openDeadlines(db, partner).map((d) => d.client_ref).sort()).toEqual(['C1', 'C2'])
    expect(() => openDeadlines(db, staffA, { clientRef: 'C2' })).toThrow(/assigned to you/)
    expect(() => openDeadlines(db, staffA, { clientRef: '' })).toThrow(/client reference/)
  })
})

describe('issues found in the data', () => {
  function withIssues() {
    const db = practice()
    db.exec(`INSERT INTO data_issues (issue_key, severity, client_ref, description, status) VALUES
      ('I-1', 'low', 'C1', 'Old note', 'open'),
      ('I-2', 'high', 'C1', 'Two VAT numbers', 'open'),
      ('I-3', 'medium', 'C1', 'Done already', 'resolved'),
      ('I-4', 'high', 'C2', 'Beta problem', 'open'),
      ('I-5', 'medium', NULL, 'Practice-wide problem', 'open')`)
    return db
  }
  const id = (db: ReturnType<typeof practice>, key: string): number => (db.prepare('SELECT id FROM data_issues WHERE issue_key = ?').get(key) as { id: number }).id

  it('lists open issues first, the most serious first, in each person’s scope', () => {
    const db = withIssues()
    expect(listIssues(db, staffA).map((i) => i.issue_key)).toEqual(['I-2', 'I-1', 'I-3'])
    expect(listIssues(db, partner, { status: 'unresolved' }).map((i) => i.issue_key)).toEqual(['I-4', 'I-2', 'I-5', 'I-1'])
    expect(listIssues(db, partner, { clientRef: 'C1', severity: 'high' }).map((i) => i.issue_key)).toEqual(['I-2'])
    expect(() => listIssues(db, staffA, { clientRef: 'C2' })).toThrow(/assigned to you/)
  })

  it('lets staff work through their own clients’ issues; accepting a risk is for partners and managers', () => {
    const db = withIssues()
    expect(setIssueStatus(db, staffA, id(db, 'I-2'), 'in_progress')).toMatchObject({ status: 'in_progress', resolved_by: null })
    expect(setIssueStatus(db, staffA, id(db, 'I-2'), 'resolved')).toMatchObject({ status: 'resolved', resolved_by: 'Staff A' })
    expect(setIssueStatus(db, staffA, id(db, 'I-2'), 'open')).toMatchObject({ status: 'open', resolved_by: null, resolved_at: null })
    expect(() => setIssueStatus(db, staffA, id(db, 'I-1'), 'accepted_risk')).toThrow(/accept a risk/)
    expect(() => setIssueStatus(db, staffA, id(db, 'I-4'), 'resolved')).toThrow(/assigned to you/)
    expect(() => setIssueStatus(db, staffA, id(db, 'I-5'), 'resolved')).toThrow(/aren’t about a client/)
    expect(setIssueStatus(db, manager, id(db, 'I-5'), 'accepted_risk')).toMatchObject({ status: 'accepted_risk', resolved_by: 'Manager M' })
    expect(() => setIssueStatus(db, manager, id(db, 'I-5'), 'gone')).toThrow(/from the list/)
    expect(auditOf(db, 'Updated data issue status')[0]).toMatchObject({ user_name: 'Staff A', old: { status: 'open' }, new: { status: 'in_progress' } })
  })
})
