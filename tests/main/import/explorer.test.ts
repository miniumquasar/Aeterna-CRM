/**
 * The data dictionary and the data explorer: every table in the database
 * is described (a table with no description fails), only existing columns
 * are named, secrets are never browsable; the catalogue and pages respect
 * who may see what, mask and seal what they must, search and sort.
 */
import { describe, expect, it } from 'vitest'
import { DICTIONARY_DOMAINS, DICTIONARY_TABLES, columnLabel, columnTreatment, maskValue, tableWords } from '@shared/contracts/import-dictionary'
import { catalogue, readRegister } from '@main/import/explorer'
import { addClient, createTestDb } from '../../helpers/db'
import { manager, partner, staff } from './helpers'

describe('the data dictionary', () => {
  it('describes every table in the database, and nothing that is not there', () => {
    const { db } = createTestDb()
    const actual = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((r) => r.name).sort()
    const described = DICTIONARY_TABLES.map((t) => t.table).sort()
    expect(actual.filter((t) => !described.includes(t)), 'tables with no description').toEqual([])
    expect(described.filter((t) => !actual.includes(t)), 'descriptions of tables that do not exist').toEqual([])
    for (const t of DICTIONARY_TABLES) {
      expect(t.description.length, t.table).toBeGreaterThan(20)
      expect(t.grain.length, t.table).toBeGreaterThan(2)
    }
  })

  it('names only columns that exist, and domains that are defined', () => {
    const { db } = createTestDb()
    const cols = (t: string): Set<string> => new Set((db.prepare(`PRAGMA table_info("${t}")`).all() as Array<{ name: string }>).map((c) => c.name))
    const domains = new Set(DICTIONARY_DOMAINS.map((d) => d.key))
    for (const t of DICTIONARY_TABLES) {
      const have = cols(t.table)
      expect(domains.has(t.domain), t.table).toBe(true)
      for (const c of [...(t.hidden ?? []), ...(t.masked ?? []), ...(t.money ?? []), ...(t.bools ?? []), ...Object.keys(t.labels ?? {})]) expect(have.has(c), `${t.table}.${c}`).toBe(true)
      if (t.orderBy) expect(have.has(t.orderBy), `${t.table} orderBy`).toBe(true)
      if (t.alsoClient) expect(have.has(t.alsoClient), `${t.table} alsoClient`).toBe(true)
      const link = t.client
      if (link?.kind === 'column') expect(have.has(link.column), `${t.table} client`).toBe(true)
      if (link?.kind === 'via') {
        expect(have.has(link.column)).toBe(true)
        expect(cols(link.table).has(link.key) && cols(link.table).has(link.clientColumn)).toBe(true)
      }
    }
    for (const d of DICTIONARY_DOMAINS) expect(DICTIONARY_TABLES.some((t) => t.domain === d.key), d.key).toBe(true)
  })

  it('never lets secrets or internals be browsed', () => {
    const never = DICTIONARY_TABLES.filter((t) => t.browse === 'never').map((t) => t.table).sort()
    expect(never).toEqual(['app_meta', 'assistant_conversations', 'assistant_messages', 'backup_document_hashes', 'credential_secrets', 'hmrc_snapshots', 'invites', 'licence_state', 'notification_seen', 'schema_migrations', 'sessions', 'settings', 'vault_keys'])
    expect(columnTreatment('users', 'password_hash')).toBe('hidden')
    expect(columnTreatment('clients', 'nino_enc')).toBe('sealed')
    expect(columnTreatment('agent_authorisations', 'code_enc')).toBe('hidden')
    expect(columnTreatment('audit_log', 'hash')).toBe('hidden')
    expect(columnTreatment('ch_company_state', 'profile_json')).toBe('hidden')
  })

  it('labels columns in plain English and treats money, dates and yes/no', () => {
    expect(columnLabel('payroll_schemes', 'accounts_office_ref')).toBe('Accounts Office reference')
    expect(columnLabel('clients', 'ct_utr')).toBe('Corporation Tax UTR')
    expect(columnLabel('clients', 'vat_number')).toBe('VAT number')
    expect(columnLabel('clients', 'vat_registered_on')).toBe('VAT registration date')
    expect(columnTreatment('clients', 'vat_registered_on')).toBe('date')
    expect(columnLabel('clients', 'ceased_on')).toBe('Business ceased on')
    expect(columnTreatment('clients', 'ceased_on')).toBe('date')
    expect(columnLabel('clients', 'trading_ceased_on')).toBe('Trading stopped on')
    expect(columnTreatment('clients', 'trading_ceased_on')).toBe('date')
    expect(columnLabel('deadlines', 'client_id')).toBe('Client')
    expect(columnLabel('invoices', 'gross_pence')).toBe('Total')
    expect(columnLabel('tasks', 'due_date')).toBe('Due date')
    expect(columnTreatment('invoices', 'net_pence')).toBe('money')
    expect(columnTreatment('deadlines', 'due_date')).toBe('date')
    expect(columnTreatment('deadlines', 'created_at')).toBe('instant')
    expect(columnTreatment('clients', 'mtd_vat')).toBe('bool')
    expect(columnLabel('deadlines', 'historic')).toBe('Historic (no known outcome)')
    expect(columnTreatment('deadlines', 'historic')).toBe('bool')
    expect(maskValue('AB123456C')).toBe('•••••••6C')
    expect(maskValue('A1')).toBe('••')
    expect(maskValue(null)).toBeNull()
    expect(tableWords('client_contacts')).toBe('contacts and directors')
  })
})

describe('the explorer', () => {
  it('lists the registers a person may browse, with counts in their scope', () => {
    const { db } = createTestDb()
    addClient(db, { name: 'Alder Ltd', assignedTo: 3 })
    addClient(db, { name: 'Birch Ltd', assignedTo: 2 })
    const all = catalogue(db, partner)
    expect(all.domains.map((d) => d.key)).toContain('imports')
    expect(all.domains.flatMap((d) => d.tables).find((t) => t.table === 'clients')?.rows).toBe(2)
    expect(all.domains.flatMap((d) => d.tables).some((t) => t.table === 'users')).toBe(true)
    expect(all.domains.flatMap((d) => d.tables).some((t) => t.table === 'credential_secrets')).toBe(false)
    const mine = catalogue(db, staff)
    expect(mine.domains.flatMap((d) => d.tables).find((t) => t.table === 'clients')?.rows).toBe(1)
    expect(mine.domains.flatMap((d) => d.tables).some((t) => t.table === 'users')).toBe(false)
    expect(mine.domains.flatMap((d) => d.tables).some((t) => t.table === 'firm')).toBe(false)
  })

  it('reads a page: columns from the database, sealed and hidden values kept back, search and sort', () => {
    const { db } = createTestDb()
    const a = addClient(db, { name: 'Alder Ltd', assignedTo: 3 })
    addClient(db, { name: 'Birch Ltd', assignedTo: 2 })
    db.prepare("UPDATE clients SET nino_enc = 'v1:sealed-value', utr = '1234567890' WHERE id = ?").run(a)
    const page = readRegister(db, manager, { table: 'clients' })
    expect(page.total).toBe(2)
    expect(page.columns.map((c) => c.name)).toContain('nino_enc')
    const ninoAt = page.columns.findIndex((c) => c.name === 'nino_enc')
    expect(page.rows.map((r) => r[ninoAt])).toEqual(['held', null])
    expect(JSON.stringify(page)).not.toContain('sealed-value')
    const users = readRegister(db, manager, { table: 'users' })
    expect(users.columns.map((c) => c.name)).not.toContain('password_hash')
    const found = readRegister(db, manager, { table: 'clients', search: 'birch' })
    expect(found.rows).toHaveLength(1)
    const sorted = readRegister(db, manager, { table: 'clients', sort: { column: 'name', direction: 'desc' } })
    expect(sorted.rows.map((r) => r[sorted.columns.findIndex((c) => c.name === 'name')])).toEqual(['Birch Ltd', 'Alder Ltd'])
    expect(() => readRegister(db, manager, { table: 'clients', sort: { column: 'nino_enc', direction: 'asc' } })).toThrow(/can’t be sorted/)
    const one = readRegister(db, manager, { table: 'clients', clientId: a })
    expect(one.total).toBe(1)
    expect(one.client).toMatchObject({ id: a, name: 'Alder Ltd' })
    expect(() => readRegister(db, manager, { table: 'email_templates', clientId: a })).toThrow(/per client/)
  })

  it('shows a deadline’s historic flag as a yes/no column', () => {
    const { db } = createTestDb()
    const a = addClient(db, { name: 'Alder Ltd', assignedTo: 3 })
    const add = db.prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, historic) VALUES (?, 'accounts', ?, ?, 'Nine months after the year end.', 'imported', ?)")
    add.run(a, '2019-03-31', '2019-12-31', 1)
    add.run(a, '2025-03-31', '2025-12-31', 0)
    const page = readRegister(db, manager, { table: 'deadlines', sort: { column: 'period_end', direction: 'asc' } })
    const at = page.columns.findIndex((c) => c.name === 'historic')
    expect(page.columns[at]).toMatchObject({ label: 'Historic (no known outcome)', treatment: 'bool', sortable: true })
    expect(page.rows.map((r) => r[at])).toEqual([1, 0])
  })

  it('lets a manager browse the rows the import held back, showing each held value as "held" and never the value', () => {
    const { db } = createTestDb()
    const add = db.prepare(
      "INSERT INTO import_held_rows (source_system, external_key, kind, source_sheet, source_row, source_id, client_ref, match_words, payload_enc, status, expires_on, resolved_at) VALUES ('master_workbook', ?, ?, ?, ?, ?, 'CL-0099', 'UNMATCHED', ?, ?, '2027-02-21', ?)"
    )
    add.run('email:EM-0457', 'email', 'Email_Directory', 212, 'EM-0457', 'v1:sealed-held-address', 'held', null)
    add.run('login:CR-0031', 'login', 'Credentials', 31, 'CR-0031', null, 'discarded', '2026-11-23T10:00:00.000Z')
    const page = readRegister(db, manager, { table: 'import_held_rows', sort: { column: 'source_row', direction: 'desc' } })
    expect(page.total).toBe(2)
    const at = page.columns.findIndex((c) => c.name === 'payload_enc')
    expect(page.columns[at]).toMatchObject({ label: 'Held value (sealed)', treatment: 'sealed', sortable: false })
    expect(page.rows.map((r) => r[at])).toEqual(['held', null])
    expect(JSON.stringify(page)).not.toContain('sealed-held-address')
    expect(page.columns.find((c) => c.name === 'external_key')?.label).toBe('Source row')
    expect(catalogue(db, manager).domains.flatMap((d) => d.tables).find((t) => t.table === 'import_held_rows')?.rows).toBe(2)
    expect(catalogue(db, staff).domains.flatMap((d) => d.tables).some((t) => t.table === 'import_held_rows')).toBe(false)
    expect(() => readRegister(db, staff, { table: 'import_held_rows' })).toThrow(/isn’t available/)
  })

  it('keeps staff to their own clients’ rows, including through a parent table, and refuses what they may not browse', () => {
    const { db } = createTestDb()
    const a = addClient(db, { name: 'Alder Ltd', assignedTo: 3 })
    const b = addClient(db, { name: 'Birch Ltd', assignedTo: 2 })
    const scheme = db.prepare("INSERT INTO payroll_schemes (client_id, paye_reference) VALUES (?, '123/AB45678')").run(a).lastInsertRowid
    db.prepare("INSERT INTO payroll_scheme_years (scheme_id, tax_year, employees) VALUES (?, '2026-27', 3)").run(scheme)
    const other = db.prepare("INSERT INTO payroll_schemes (client_id, paye_reference) VALUES (?, '475/ZZ12345')").run(b).lastInsertRowid
    db.prepare("INSERT INTO payroll_scheme_years (scheme_id, tax_year, employees) VALUES (?, '2026-27', 9)").run(other)
    expect(readRegister(db, staff, { table: 'payroll_scheme_years' }).total).toBe(1)
    expect(readRegister(db, partner, { table: 'payroll_scheme_years' }).total).toBe(2)
    expect(() => readRegister(db, staff, { table: 'users' })).toThrow(/isn’t available/)
    expect(() => readRegister(db, staff, { table: 'clients', clientId: b })).toThrow(/assigned to you/)
    expect(() => readRegister(db, partner, { table: 'credential_secrets' })).toThrow(/isn’t available/)
    expect(() => readRegister(db, partner, { table: 'sqlite_master' })).toThrow(/isn’t available/)
  })
})
