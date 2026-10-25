import { describe, expect, it } from 'vitest'
import { freshDb } from '../import/helpers'
import { catalogue, clientFile, readRegister } from '../../src/main/data/registers'
import type { Actor } from '../../src/main/references/service'
import { commitPreviewed, describeFile, previewImport } from '../../src/main/import/pipeline'
import { openDeadlines } from '../../src/main/records/deadlines'
import { localDate } from '../../src/main/records/common'
import { currentClientSql } from '../../src/main/records/current'

const partner: Actor = { id: 1, name: 'Partner P', role: 'partner' }
const staffA: Actor = { id: 3, name: 'Staff A', role: 'staff' }
const local = (offsetDays: number): string => {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function setup() {
  const db = freshDb()
  db.exec(`INSERT INTO clients (ref, client_name, client_category, status, assigned_to, nino, auth_code) VALUES
    ('C1', 'Alpha 100% Ltd', 'company', 'Active', 'Staff A', 'AB123456C', 'A1B2C3'),
    ('C2', 'Beta Ltd', 'company', 'Active', 'Staff B', NULL, NULL)`)
  const cp = db.prepare("INSERT INTO compliance_periods (client_ref, obligation, period_key, due_date, filed_date, status, archived) VALUES (?, ?, ?, ?, ?, ?, 0)")
  cp.run('C1', 'annual_accounts', '2025', local(-10), null, 'not_started')
  cp.run('C1', 'confirmation_statement', '2026', local(20), null, 'not_started')
  cp.run('C1', 'ct600', '2024', local(-400), local(-420), 'filed')
  cp.run('C2', 'vat_return', '2026Q2', local(5), null, 'not_started')
  db.exec(`INSERT INTO client_services (client_ref, service_type, active) VALUES ('C1', 'accounts', 1), ('C1', 'payroll', 0), ('C2', 'vat', 1)`)
  db.exec(`INSERT INTO client_contacts (client_ref, contact_type, name) VALUES ('C1', 'director', 'Director One'), ('C2', 'director', 'Director Two')`)
  db.exec(`INSERT INTO payroll_schemes (client_ref, paye_reference) VALUES ('C1', '123/A1'), ('C2', '123/B2')`)
  db.exec(`INSERT INTO payroll_scheme_years (scheme_id, tax_year, employees) VALUES (1, '2025-26', 3), (2, '2025-26', 9)`)
  const c1 = (db.prepare("SELECT id FROM clients WHERE ref = 'C1'").get() as { id: number }).id
  const c2 = (db.prepare("SELECT id FROM clients WHERE ref = 'C2'").get() as { id: number }).id
  db.prepare("INSERT INTO custom_field_values (entity_table, entity_id, field_key, value) VALUES ('clients', ?, 'source_systems', 'Sage'), ('clients', ?, 'source_systems', 'Xero')").run(c1, c2)
  db.exec(`INSERT INTO data_issues (issue_key, severity, issue_type, client_ref, related_client_ref, description, status) VALUES
    ('I-1', 'high', 'conflicting_value', 'C1', NULL, 'Two VAT numbers', 'open'),
    ('I-2', 'low', 'orphan_row', 'C1', 'C2', 'Linked to Beta', 'in_progress'),
    ('I-3', 'low', 'note', 'C2', NULL, 'Done', 'resolved')`)
  db.exec("INSERT INTO personal_info (client_ref, dob_encrypted, id_verified) VALUES ('C1', 'enc-dob', 1)")
  db.exec("UPDATE clients SET annual_fee_pence = 125000 WHERE ref = 'C1'")
  return db
}

describe('registers', () => {
  it('lists what each person may browse, with counts in their scope', () => {
    const db = setup()
    const tables = (actor: Actor) => Object.fromEntries(catalogue(db, actor).domains.flatMap((d) => d.tables.map((t) => [t.table, t.rows])))
    const p = tables(partner)
    const s = tables(staffA)
    expect(p.clients).toBe(2)
    expect(s.clients).toBe(1)
    expect(p.audit_log).toBeDefined()
    expect(s.audit_log).toBeUndefined()
    expect(s.personal_info).toBeUndefined()
    expect(p.credential_secrets).toBeUndefined()
    expect(p.dids).toBeUndefined()
    expect([p.payroll_scheme_years, s.payroll_scheme_years]).toEqual([2, 1])
    expect([p.custom_field_values, s.custom_field_values]).toEqual([2, 1])
    expect([p.data_issues, s.data_issues]).toEqual([3, 2])
    expect(s.lookup_values).toBeGreaterThan(0) // practice lists are for everyone
  })

  it('refuses what may not be seen, never returns hidden columns, masks what is masked', () => {
    const db = setup()
    for (const t of ['credential_secrets', 'vault_keys', 'dids', 'app_settings', 'no_such_table', 'clients; DROP TABLE clients']) {
      expect(() => readRegister(db, partner, { table: t })).toThrow(/isn’t available/)
    }
    expect(() => readRegister(db, staffA, { table: 'audit_log' })).toThrow(/isn’t available/)
    const info = readRegister(db, partner, { table: 'personal_info' })
    expect(info.columns.map((c) => c.name)).toEqual(['client_ref', 'id_verified', 'id_verified_date', 'id_verified_by', 'notes', 'updated_at'])
    expect(JSON.stringify(info.rows)).not.toContain('enc-')
    expect(readRegister(db, partner, { table: 'agent_authorisations' }).columns.map((c) => c.name)).not.toContain('code_ct')

    const clients = readRegister(db, partner, { table: 'clients', sort: { column: 'ref', direction: 'asc' } })
    const at = (name: string): number => clients.columns.findIndex((c) => c.name === name)
    expect(clients.rows[0][at('nino')]).toBe('•••••••6C')
    expect(clients.rows[0][at('auth_code')]).toBe('••••C3')
    expect(clients.columns[at('nino')].treatment).toBe('masked')
    expect(clients.columns[at('services')].supersededBy).toBe('client_services')
    expect(clients.clientColumn).toBe('ref')
    // money arrives in whole pence, marked as money, labelled without "pence"
    expect(clients.columns[at('annual_fee_pence')]).toMatchObject({ treatment: 'money', label: 'Annual fee' })
    expect(clients.rows[0][at('annual_fee_pence')]).toBe(125000)
  })

  it('searches literally, never through masked columns, and sorts only shown columns', () => {
    const db = setup()
    expect(readRegister(db, partner, { table: 'clients', search: '100%' }).total).toBe(1)
    expect(readRegister(db, partner, { table: 'clients', search: '%' }).total).toBe(1)
    expect(readRegister(db, partner, { table: 'clients', search: 'Beta' }).total).toBe(1)
    expect(readRegister(db, partner, { table: 'clients', search: 'AB123456C' }).total).toBe(0)
    expect(() => readRegister(db, partner, { table: 'clients', sort: { column: 'nino', direction: 'asc' } })).toThrow(/can’t be sorted/)
    expect(() => readRegister(db, partner, { table: 'clients', sort: { column: 'client_name; DROP', direction: 'asc' } })).toThrow(/can’t be sorted/)
    // money sorts, but free-text search never matches pence digits
    expect(readRegister(db, partner, { table: 'clients', sort: { column: 'annual_fee_pence', direction: 'desc' } }).rows[0][0]).toBeDefined()
    expect(readRegister(db, partner, { table: 'clients', search: '125000' }).total).toBe(0)
    const page = readRegister(db, partner, { table: 'compliance_periods', limit: 2, offset: 1, sort: { column: 'due_date', direction: 'desc' } })
    expect([page.total, page.rows.length, page.limit, page.offset]).toEqual([4, 2, 2, 1])
    expect(readRegister(db, partner, { table: 'clients', limit: 100000 }).limit).toBe(500)
    expect(() => readRegister(db, partner, { table: 'lookup_values', clientRef: 'C1' })).toThrow(/isn’t kept per client/)
  })

  it('keeps staff to their own clients, through parent tables and entity links too', () => {
    const db = setup()
    expect(readRegister(db, staffA, { table: 'clients' }).total).toBe(1)
    expect(readRegister(db, staffA, { table: 'payroll_scheme_years' }).rows.map((r) => r[1])).toEqual([1])
    expect(readRegister(db, staffA, { table: 'custom_field_values', search: 'Xero' }).total).toBe(0)
    expect(readRegister(db, staffA, { table: 'clients', clientRef: 'C2' }).total).toBe(0)
    expect(() => clientFile(db, staffA, 'C2')).toThrow(/assigned to you/)
  })

  it('builds the client file: overview, filled-in record, and every register with rows', () => {
    const db = setup()
    const file = clientFile(db, partner, 'C1')
    expect(file.overview).toMatchObject({
      ref: 'C1', activeServices: 1, contacts: 1, openDeadlines: 2, overdueDeadlines: 1, nextDueDate: local(20), openIssues: 2,
      activeAuthorisations: 0, storedLogins: 0, otherReferences: 0, assignedTo: 'Staff A'
    })
    expect(file.record.find((r) => r.column === 'nino')?.value).toBe('•••••••6C')
    expect(file.record.every((r) => r.value !== null && r.value !== '')).toBe(true)
    const tables = file.sections.flatMap((s) => s.pages.map((p) => p.table))
    expect(tables).toEqual(expect.arrayContaining(['client_services', 'client_contacts', 'compliance_periods', 'payroll_schemes', 'payroll_scheme_years', 'data_issues', 'custom_field_values', 'personal_info']))
    expect(tables).not.toContain('clients')
    expect(file.sections.find((s) => s.domain === 'compliance')?.pages[0].total).toBe(3)
    // staff see their client's file, without the managers-only registers
    expect(clientFile(db, staffA, 'C1').sections.flatMap((s) => s.pages.map((p) => p.table))).not.toContain('personal_info')
  })

  it('counts the client’s deadlines as the Deadlines panel lists them, the dates on the client record included', () => {
    const db = setup()
    // A VAT date only on the client record: on the Deadlines panel, so in the figures above it too.
    db.exec(`UPDATE clients SET vat_due = '${local(3)}' WHERE ref = 'C1'`)
    const o = clientFile(db, partner, 'C1').overview
    const listed = openDeadlines(db, partner, { clientRef: 'C1', withinDays: 3650 })
    expect([o.openDeadlines, o.overdueDeadlines, o.nextDueDate]).toEqual([listed.length, listed.filter((d) => d.days < 0).length, local(3)])
    expect(o.openDeadlines).toBe(3)
  })
})

const WORKBOOK = process.env.CRM_TEST_WORKBOOK

describe.skipIf(!WORKBOOK)('registers on the real master workbook', () => {
  it('counts every register and agrees with the deadline worklist', async () => {
    const db = freshDb()
    const file = await describeFile(WORKBOOK!)
    const p = await previewImport(db, file, { today: '2026-10-05' })
    await commitPreviewed(db, file, p.report.fingerprint, 'test', { today: '2026-10-05' })
    const cat = catalogue(db, partner)
    for (const t of cat.domains.flatMap((d) => d.tables)) {
      expect(t.rows, t.table).toBe((db.prepare(`SELECT COUNT(*) AS n FROM "${t.table}"`).get() as { n: number }).n)
    }
    const worklist = (db.prepare('SELECT COUNT(*) AS n FROM v_deadline_worklist').get() as { n: number }).n
    const fromOverview = (db.prepare(`SELECT SUM(open_deadlines) AS n FROM v_client_overview v WHERE ${currentClientSql('v')}`).get() as { n: number }).n
    expect(fromOverview).toBe(worklist)
    // Compliance → Deadlines and Home: every open register period once, and no client-record date that repeats one.
    const open = openDeadlines(db, partner, { withinDays: 3650 }, localDate())
    const fromRegister = open.filter((d) => d.source === 'register')
    expect(fromRegister).toHaveLength(worklist)
    expect(new Set(open.map((d) => d.key)).size).toBe(open.length)
    const periodDates = new Set((db.prepare('SELECT client_ref, obligation, substr(due_date, 1, 10) AS due FROM compliance_periods').all() as Array<{ client_ref: string; obligation: string; due: string }>)
      .map((r) => `${r.client_ref}|${r.obligation}|${r.due}`))
    for (const d of open.filter((x) => x.source === 'client')) expect(periodDates.has(`${d.client_ref}|${d.obligation}|${d.due_date}`), d.key).toBe(false)
    console.log('[real workbook deadlines]', JSON.stringify({ register: fromRegister.length, fromClientRecords: open.length - fromRegister.length, overdue: open.filter((d) => d.days < 0).length }))
    const refs = (db.prepare('SELECT ref FROM clients ORDER BY ref').all() as Array<{ ref: string }>).map((r) => r.ref)
    let sections = 0
    for (const ref of refs) sections += clientFile(db, partner, ref).sections.length
    const totals = db.prepare(`SELECT SUM(open_deadlines) AS open, SUM(overdue_deadlines) AS overdue, SUM(overdue_deadlines > 0) AS clientsOverdue,
      SUM(open_issues) AS issues, SUM(open_issues > 0) AS clientsWithIssues, SUM(assigned_to IS NULL OR assigned_to = '') AS unassigned FROM v_client_overview`).get()
    console.log('[real workbook registers]', JSON.stringify({ registers: cat.domains.flatMap((d) => d.tables).length, clients: refs.length, clientFileSections: sections, ...(totals as object) }))
  }, 240_000)
})
