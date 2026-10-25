/**
 * Changing records after they are made (Level 4, bundle 4C): what each kind
 * checks and fills in, so every edit screen gets the same answers.
 */
import { describe, expect, it } from 'vitest'
import { createWork, nextInvoiceNumber, updateWork, upsertAml, WORK } from '../../src/main/records/work'
import { listMembers, saveMembers, upsertService } from '../../src/main/records/clients'
import { addReceipt, clientReceivables } from '../../src/main/records/receivables'
import { auditOf, local, manager, partner, practice, staffA } from './helpers'

const row = (db: ReturnType<typeof practice>, table: string, id: number): Record<string, unknown> =>
  db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown>

describe('invoices', () => {
  it('numbers a new invoice after the latest one, keeping its prefix and width', () => {
    const db = practice()
    expect(nextInvoiceNumber(db)).toBe('INV-0001')
    const first = createWork(db, staffA, WORK.payments, { client_ref: 'C1', amount_pence: 10000 })
    expect(row(db, 'payments', first.id)).toMatchObject({ invoice_no: 'INV-0001', status: 'pending', invoice_date: local() })
    createWork(db, partner, WORK.payments, { client_ref: 'C2', invoice_no: 'DA/2026/099', amount_pence: 5000 })
    const next = createWork(db, partner, WORK.payments, { client_ref: 'C2', amount_pence: 5000 })
    expect(row(db, 'payments', next.id).invoice_no).toBe('DA/2026/100')
  })

  it('uses each invoice number once, ignoring case and spaces, but lets older duplicates be edited', () => {
    const db = practice()
    const a = createWork(db, partner, WORK.payments, { client_ref: 'C1', invoice_no: 'INV-7', amount_pence: 100 })
    expect(() => createWork(db, partner, WORK.payments, { client_ref: 'C2', invoice_no: ' inv-7 ', amount_pence: 100 })).toThrow(/INV-7 is already used/i)
    const b = createWork(db, partner, WORK.payments, { client_ref: 'C2', invoice_no: 'INV-8', amount_pence: 100 })
    expect(() => updateWork(db, partner, WORK.payments, b.id, { invoice_no: 'INV-7' })).toThrow(/already used/)
    // Two imported invoices sharing a number can still have their other details changed.
    db.prepare("UPDATE payments SET invoice_no = 'INV-7' WHERE id = ?").run(b.id)
    updateWork(db, partner, WORK.payments, b.id, { invoice_no: 'INV-7', notes: 'Chased by phone' })
    expect(row(db, 'payments', b.id).notes).toBe('Chased by phone')
    updateWork(db, partner, WORK.payments, a.id, { invoice_no: 'inv-7' }) // the same number, written differently
  })

  it('refuses a due date before the invoice date, a date that isn’t one, and a missing amount', () => {
    const db = practice()
    expect(() => createWork(db, staffA, WORK.payments, { client_ref: 'C1', amount_pence: 100, invoice_date: '2026-05-10', due_date: '2026-05-01' })).toThrow(/due date is before the invoice date/)
    expect(() => createWork(db, staffA, WORK.payments, { client_ref: 'C1', amount_pence: 100, invoice_date: '10/05/2026' })).toThrow(/invoice date isn’t a valid date/)
    expect(() => createWork(db, staffA, WORK.payments, { client_ref: 'C1' })).toThrow(/Enter the invoice amount/)
    const { id } = createWork(db, staffA, WORK.payments, { client_ref: 'C1', amount_pence: 100, invoice_date: '2026-05-10', due_date: '2026-06-09' })
    expect(() => updateWork(db, staffA, WORK.payments, id, { due_date: '2026-05-09' })).toThrow(/before the invoice date/)
    expect(() => updateWork(db, staffA, WORK.payments, id, { amount_pence: null })).toThrow(/Enter the invoice amount/)
    expect(() => updateWork(db, staffA, WORK.payments, id, { status: 'lost' })).toThrow(/open, paid or cancelled/)
  })

  it('records the day an invoice is marked paid, and forgets it when it is opened again', () => {
    const db = practice()
    const { id } = createWork(db, staffA, WORK.payments, { client_ref: 'C1', amount_pence: 100 })
    updateWork(db, staffA, WORK.payments, id, { status: 'paid' })
    expect(row(db, 'payments', id)).toMatchObject({ status: 'paid', paid_date: local() })
    updateWork(db, staffA, WORK.payments, id, { status: 'pending' })
    expect(row(db, 'payments', id)).toMatchObject({ status: 'pending', paid_date: null })
    updateWork(db, staffA, WORK.payments, id, { status: 'paid', paid_date: local(-3) })
    expect(row(db, 'payments', id).paid_date).toBe(local(-3))
    expect(() => updateWork(db, staffA, WORK.payments, id, { paid_date: local(2) })).toThrow(/date paid is in the future/)
    updateWork(db, staffA, WORK.payments, id, { status: 'cancelled' })
    expect(row(db, 'payments', id)).toMatchObject({ status: 'cancelled', paid_date: null })
    expect(auditOf(db, 'Updated invoice').map((e) => (e.new as { status?: string }).status)).toEqual(['paid', 'pending', 'paid', 'cancelled'])
  })

  it('keeps an invoice with money received against it with its client', () => {
    const db = practice()
    const { id } = createWork(db, partner, WORK.payments, { client_ref: 'C1', amount_pence: 10000 })
    const other = createWork(db, partner, WORK.payments, { client_ref: 'C1', amount_pence: 10000 })
    addReceipt(db, partner, { client_ref: 'C1', amount_pence: 5000, payment_id: id })
    expect(() => updateWork(db, partner, WORK.payments, id, { client_ref: 'C2' })).toThrow(/stays with its client/)
    updateWork(db, partner, WORK.payments, other.id, { client_ref: 'C2' }) // nothing received against this one
    expect(row(db, 'payments', other.id)).toMatchObject({ client_ref: 'C2', client_name: 'Beta Ltd' })
  })

  it('lets money received against a cancelled invoice pay the client’s other invoices, then stand as a credit', () => {
    const db = practice()
    const cancelled = createWork(db, partner, WORK.payments, { client_ref: 'C1', amount_pence: 10000, invoice_date: local(-40), due_date: local(-10) })
    createWork(db, partner, WORK.payments, { client_ref: 'C1', amount_pence: 3000, invoice_date: local(-5), due_date: local(9) })
    addReceipt(db, partner, { client_ref: 'C1', amount_pence: 8000, payment_id: cancelled.id })
    expect(clientReceivables(db, partner, 'C1')).toMatchObject({ outstanding_pence: 5000, credit_pence: 0 })
    updateWork(db, partner, WORK.payments, cancelled.id, { status: 'cancelled' })
    expect(clientReceivables(db, partner, 'C1')).toMatchObject({ outstanding_pence: 0, credit_pence: 5000 })
  })
})

describe('HMRC submissions, calls, work in progress and tasks', () => {
  it('dates a new submission today, by the person logging it, and never in the future', () => {
    const db = practice()
    const { id } = createWork(db, staffA, WORK.hmrc, { client_ref: 'C1', submission_type: 'VAT', reference_no: ' ABC123 ' })
    expect(row(db, 'hmrc_submissions', id)).toMatchObject({ date_submitted: local(), submitted_by: 'Staff A', reference_no: 'ABC123' })
    expect(() => createWork(db, staffA, WORK.hmrc, { client_ref: 'C1', submission_type: 'VAT', date_submitted: local(1) })).toThrow(/in the future/)
    expect(() => updateWork(db, staffA, WORK.hmrc, id, { submission_type: '' })).toThrow(/Choose what was submitted/)
    updateWork(db, staffA, WORK.hmrc, id, { outcome: 'Accepted', acknowledgement: 'IRmark 1234' })
    expect(auditOf(db, 'Updated HMRC submission')[0]).toMatchObject({ new: { outcome: 'Accepted', acknowledgement: 'IRmark 1234' } })
  })

  it('dates a new call note today, by the person logging it, and clears a follow-up that is taken away', () => {
    const db = practice()
    const { id } = createWork(db, staffA, WORK.interactions, { client_ref: 'C1', summary: 'Asked for bank statements', followup_date: local(7) })
    expect(row(db, 'interactions', id)).toMatchObject({ date: local(), staff_member: 'Staff A', followup_done: 0 })
    updateWork(db, staffA, WORK.interactions, id, { followup_done: true })
    expect(row(db, 'interactions', id).followup_done).toBe(1)
    updateWork(db, staffA, WORK.interactions, id, { followup_date: null })
    expect(row(db, 'interactions', id)).toMatchObject({ followup_date: null, followup_done: 0 })
    expect(() => updateWork(db, staffA, WORK.interactions, id, { summary: '   ' })).toThrow(/Write what was said/)
    expect(() => updateWork(db, staffA, WORK.interactions, id, { date: '' })).toThrow(/Choose the date/)
    expect(() => updateWork(db, staffA, WORK.interactions, id, { followup_done: 'maybe' })).toThrow(/yes or no/)
  })

  it('assigns work in progress and tasks only to people with an account, but keeps older names', () => {
    const db = practice()
    const { id } = createWork(db, staffA, WORK.wip, { client_ref: 'C1', type: 'Accounts', assigned_to: 'staff a' })
    expect(row(db, 'wip_items', id)).toMatchObject({ assigned_to: 'Staff A', status: 'Not Started' })
    expect(() => updateWork(db, staffA, WORK.wip, id, { assigned_to: 'Somebody Else' })).toThrow(/no active account/)
    db.prepare("UPDATE wip_items SET assigned_to = 'Former Colleague' WHERE id = ?").run(id)
    updateWork(db, staffA, WORK.wip, id, { assigned_to: 'Former Colleague', status: 'In Progress', deadline: '2026-12-31' })
    expect(row(db, 'wip_items', id)).toMatchObject({ assigned_to: 'Former Colleague', status: 'In Progress', deadline: '2026-12-31' })
    expect(() => updateWork(db, staffA, WORK.wip, id, { deadline: 'soon' })).toThrow(/deadline isn’t a valid date/)

    const task = createWork(db, manager, WORK.tasks, { client_ref: 'C1', description: 'Chase records', due_date: local(3), priority: 'high' })
    expect(() => updateWork(db, manager, WORK.tasks, task.id, { priority: 'critical' })).toThrow(/priority/)
    expect(() => updateWork(db, manager, WORK.tasks, task.id, { status: 'done' })).toThrow(/status/)
    expect(() => updateWork(db, manager, WORK.tasks, task.id, { due_date: '' })).toThrow(/Choose the date/)
    updateWork(db, manager, WORK.tasks, task.id, { status: 'completed', assigned_to: 'Staff A' })
    expect(row(db, 'tasks', task.id)).toMatchObject({ status: 'completed', assigned_to: 'Staff A' })
  })
})

describe('AML checks', () => {
  it('reads the risk in any case, and needs enhanced due diligence for a high-risk client', () => {
    const db = practice()
    upsertAml(db, staffA, { client_ref: 'C1', risk_level: 'Medium' })
    expect(db.prepare("SELECT risk_level FROM aml_records WHERE client_ref = 'C1'").get()).toEqual({ risk_level: 'medium' })
    expect(() => upsertAml(db, staffA, { client_ref: 'C1', risk_level: 'severe' })).toThrow(/low, medium or high/)
    expect(() => upsertAml(db, staffA, { client_ref: 'C1', risk_level: 'high' })).toThrow(/enhanced due diligence/)
    upsertAml(db, staffA, { client_ref: 'C1', risk_level: 'high', edd_required: true })
    expect(() => upsertAml(db, staffA, { client_ref: 'C1', edd_required: false })).toThrow(/enhanced due diligence/)
    // An imported high-risk check without it can still have its review date moved; changing the risk is what asks.
    db.exec("UPDATE aml_records SET edd_required = 0 WHERE client_ref = 'C1'")
    upsertAml(db, staffA, { client_ref: 'C1', review_due_date: '2027-06-30' })
  })

  it('needs the date due diligence was completed, when it is first marked complete', () => {
    const db = practice()
    expect(() => upsertAml(db, staffA, { client_ref: 'C1', cdd_completed: true })).toThrow(/date customer due diligence was completed/)
    expect(() => upsertAml(db, staffA, { client_ref: 'C1', cdd_completed: true, cdd_date: local(5) })).toThrow(/in the future/)
    upsertAml(db, staffA, { client_ref: 'C1', cdd_completed: true, cdd_date: local(-1), pep_check: 1, sanctions_check: true, id_type_1: 'Passport' })
    expect(db.prepare("SELECT cdd_completed, cdd_date, pep_check, sanctions_check FROM aml_records WHERE client_ref = 'C1'").get())
      .toEqual({ cdd_completed: 1, cdd_date: local(-1), pep_check: 1, sanctions_check: 1 })
    expect(() => upsertAml(db, staffA, { client_ref: 'C1', pep_check: 'yes' })).toThrow(/yes or no/)
  })
})

describe('client services', () => {
  it('checks dates and yes/no values, and who does the work only when it changes', () => {
    const db = practice()
    upsertService(db, manager, { client_ref: 'C1', service_type: 'payroll', assigned_to: 'staff a', next_due: '2026-11-19', active: true })
    expect(db.prepare("SELECT assigned_to, next_due, active FROM client_services WHERE service_type = 'payroll'").get())
      .toEqual({ assigned_to: 'Staff A', next_due: '2026-11-19', active: 1 })
    expect(() => upsertService(db, manager, { client_ref: 'C1', service_type: 'payroll', next_due: '19/11/2026' })).toThrow(/next due date isn’t a valid date/)
    expect(() => upsertService(db, manager, { client_ref: 'C1', service_type: 'payroll', active: 'on' })).toThrow(/yes or no/)
    expect(() => upsertService(db, manager, { client_ref: 'C1', service_type: 'payroll', assigned_to: 'Nobody Here' })).toThrow(/no active account/)
    db.exec("UPDATE client_services SET assigned_to = 'Former Colleague' WHERE service_type = 'payroll'")
    upsertService(db, manager, { client_ref: 'C1', service_type: 'payroll', assigned_to: 'Former Colleague', fee_pence: 45000 })
    expect(db.prepare("SELECT assigned_to, fee_pence FROM client_services WHERE service_type = 'payroll'").get()).toEqual({ assigned_to: 'Former Colleague', fee_pence: 45000 })
  })
})

describe('partners and trustees', () => {
  it('keeps UTRs and National Insurance numbers that fail their checks, flags them naming the person, and tidies the rest', () => {
    const db = practice()
    const flags = (): Array<{ field: string; status: string; description: string; entity_table: string }> =>
      db.prepare('SELECT field, status, description, entity_table FROM data_issues ORDER BY id').all() as never
    saveMembers(db, staffA, 'partnership_members', 'C1', [{ name: 'Ann Smith', utr: '1234567890' }])
    saveMembers(db, staffA, 'trust_members', 'C1', [{ name: 'Bob Jones', nino: 'QQ123' }])
    expect(listMembers(db, staffA, 'partnership_members', 'C1')[0]).toMatchObject({ name: 'Ann Smith', utr: '1234567890' })
    expect(listMembers(db, staffA, 'trust_members', 'C1')[0]).toMatchObject({ name: 'Bob Jones', nino: 'QQ123' })
    expect(flags()).toEqual([
      { field: 'utr', status: 'open', entity_table: 'partnership_members', description: expect.stringMatching(/^UTR of Ann Smith \(partner\): Those 10 digits/) },
      { field: 'nino', status: 'open', entity_table: 'trust_members', description: expect.stringMatching(/^National Insurance number of Bob Jones \(trustee\): A National Insurance number is/) }
    ])
    expect(JSON.stringify(flags())).not.toContain('QQ123')
    // Saving the list again doesn't add another; correcting closes it; so does taking the person off the list.
    saveMembers(db, staffA, 'trust_members', 'C1', listMembers(db, staffA, 'trust_members', 'C1'))
    expect(flags()).toHaveLength(2)
    saveMembers(db, staffA, 'partnership_members', 'C1', [{ name: ' Ann Smith ', utr: '11234 56789', nino: 'ab 12 34 56 c', member_type: 'designated_member' }])
    saveMembers(db, staffA, 'trust_members', 'C1', [])
    expect(flags().map((f) => f.status)).toEqual(['resolved', 'resolved'])
    expect(listMembers(db, staffA, 'partnership_members', 'C1')[0]).toMatchObject({ name: 'Ann Smith', utr: '1123456789', nino: 'AB123456C', member_type: 'designated_member' })
    expect(() => saveMembers(db, staffA, 'partnership_members', 'C1', [{ name: 'Ann Smith', member_type: 'trustee' }])).toThrow(/choose their role/)
  })

  it('keeps an older value that doesn’t pass a check, as long as it isn’t changed', () => {
    const db = practice()
    db.exec("INSERT INTO trust_members (client_ref, member_type, name, nino) VALUES ('C1', 'trustee', 'Old Trustee', 'NOT-A-NINO')")
    const [old] = listMembers(db, staffA, 'trust_members', 'C1')
    saveMembers(db, staffA, 'trust_members', 'C1', [{ ...old, notes: 'Retiring next year' }, { name: 'New Beneficiary', member_type: 'beneficiary', share_pct: 50 }])
    expect(listMembers(db, staffA, 'trust_members', 'C1').map((m) => [m.name, m.nino])).toEqual([['New Beneficiary', null], ['Old Trustee', 'NOT-A-NINO']])
  })

  it('refuses shares over 100% among the people who haven’t left, and dates that run backwards', () => {
    const db = practice()
    expect(() => saveMembers(db, staffA, 'partnership_members', 'C1', [{ name: 'A', share_pct: 60 }, { name: 'B', share_pct: 50 }])).toThrow(/come to 110%/)
    saveMembers(db, staffA, 'partnership_members', 'C1', [{ name: 'A', share_pct: 60 }, { name: 'B', share_pct: 40 }, { name: 'C', share_pct: 50, resigned_on: local(-30) }])
    expect(() => saveMembers(db, staffA, 'partnership_members', 'C1', [{ name: 'A', share_pct: 100.5 }])).toThrow(/0 to 100/)
    expect(() => saveMembers(db, staffA, 'partnership_members', 'C1', [{ name: 'A', share_pct: 33.333 }])).toThrow(/two decimal places/)
    expect(() => saveMembers(db, staffA, 'partnership_members', 'C1', [{ name: 'A', appointed_on: '2024-04-06', resigned_on: '2024-04-05' }])).toThrow(/left is before the date they joined/)
    expect(() => saveMembers(db, staffA, 'trust_members', 'C1', [{ name: 'Child', member_type: 'beneficiary', dob: local(1) }])).toThrow(/date of birth is in the future/)
    // Trustees' shares don't count towards the beneficiaries' 100%.
    saveMembers(db, staffA, 'trust_members', 'C1', [{ name: 'T', member_type: 'trustee', share_pct: 100 }, { name: 'B', member_type: 'beneficiary', share_pct: 100 }])
  })
})
