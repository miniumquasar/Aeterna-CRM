/**
 * The whole pipeline on the fabricated master workbook: the adapter reads
 * every sheet into this schema's registers, the dry run writes nothing and
 * reports what it would do (counts, matches, issues, exclusions), the
 * commit writes exactly that and has the deadlines worked out, a re-import
 * changes nothing and keeps CRM edits, the undo leaves a clean database,
 * and the passwords reach the vault only through the references domain.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setSetting } from '@main/db/settings'
import { FACT_KEYS, confirmHmrcIdentity, registerHmrcDeadlineFacts, vatFingerprint } from '@main/integrations/hmrc'
import { OBLIGATIONS_PATH } from '@main/integrations/hmrc/apis/vat'
import { forgetWorkbook, masterWorkbook, type ExtractOptions } from '@main/import/adapters/master-workbook'
import { commitPreviewed, describeFile, previewImport, undoImport, workbookLogins } from '@main/import/pipeline'
import { attributeHeld, discardHeld } from '@main/import/held'
import { HISTORY_AFTER_DAYS, TABLE_ORDER, project } from '@main/import/core/project'
import { readSheet, readWorkbook, WorkbookChangedError, workbookTimingLine } from '@main/import/core/xlsx'
import { isoDate } from '@main/import/core/normalise'
import type { SourceFile } from '@main/import/core/canonical'
import { electronImportPlatform, LOCK_FILE_REFUSED, MAC_WORKBOOK_MESSAGE, macWorkbookRefusal, NUMBERS_FILE_REFUSED, workbookDialogOptions } from '@main/import/platform'
import { UserFacingError } from '@main/ipc/errors'
import { createMemoryLogger } from '@main/app/logger'
import { addDays } from '@shared/domain/dates'
import { SEALED } from '@main/records/clients'
import { clearDeadlineFactSources, clearHeldPlanRecorders, openDeadlines, regenerateAllDeadlines } from '@main/records/compliance'
import { clientDeadlines } from '@main/records/compliance/deadlines'
import { addDeadline, editDeadline } from '@main/records/compliance/manual'
import { recordConsents, setUpVault, setGovernmentSignIn } from '@main/references/vault'
import { loadWorkbookLogins, previewWorkbookLogins } from '@main/references/workbook'
import { decryptField } from '@main/security/field-crypto'
import { STALE_TODAY, UTR_ALDER, UTR_ANN, VAT_ALDER, VAT_LARCH, fixtureSheets, makeUtr, makeVat, staleFixtureSheets, withRows, writeFixtureWorkbook, type Sheet } from '../../fixtures/workbook'
import { changes, clientByLegacy, count, fixtureFile, freshDb, manager, NOW, partner, staff, tempDir, TODAY } from './helpers'
import { feedBasis as savedFeedBasis } from '@main/integrations/hmrc/sync/facts'
import { currentEnvironment as savedFeedEnvironment } from '@main/integrations/hmrc/settings'

describe('the adapter', () => {
  it('recognises the master workbook by its sheets, and reads every data sheet', async () => {
    const file = await fixtureFile()
    expect(await masterWorkbook.detect(file)).toBe(1)
    const bundle = await masterWorkbook.extract(file, { today: TODAY })
    expect(bundle.clients.map((c) => c.key)).toEqual(['C0001', 'C0002', 'C0003', 'C0004', 'C0005', 'C0006', 'C0007'])
    const alder = bundle.clients.find((c) => c.key === 'C0001')!
    expect(alder).toMatchObject({ type: 'company', status: 'active', companyNumber: '01234567', yearEnd: '2026-03-31', ctUtr: UTR_ALDER, vatNumber: `GB${VAT_ALDER}`, mtdVat: true, payeRef: '123/AB45678', accountsOfficeRef: '123PA00123456', authCode: 'A1B2C3', otherNames: ['Alder Bakery', 'The Bakery'] })
    // P11D and CIS from the workbook's evidence (C6.3b): the calendar's P11D row, and CIS subcontractors on the running scheme.
    expect(alder.services.map((s) => `${s.service}:${s.active ? 1 : 0}`)).toEqual(['accounts:1', 'ct600:1', 'confirmation_statement:1', 'vat:1', 'payroll:1', 'pension:1', 'p11d:1', 'cis:1'])
    const ann = bundle.clients.find((c) => c.key === 'C0002')!
    expect(ann).toMatchObject({ type: 'individual', utr: UTR_ANN, nino: 'AB123456C', otherNames: ['A. Alder'] })
    expect(ann.services).toEqual([{ service: 'self_assessment', active: true }, { service: 'vat', active: false }])
    const cedar = bundle.clients.find((c) => c.key === 'C0003')!
    expect(cedar).toMatchObject({ type: 'llp', companyNumber: 'OC123456', incorporated: '2017-01-04', yearEnd: '2025-12-31' })
    expect(bundle.clients.find((c) => c.key === 'C0005')).toMatchObject({ status: 'former_client', companyStatus: 'dissolved', ctUtr: '1234567890' })
    expect(bundle.unmappedColumns).toEqual([])
    expect(bundle.excluded.find((e) => e.what === 'Passwords')?.count).toBe(4)
    expect(bundle.excluded.find((e) => e.what === 'Unattributed email addresses')?.count).toBe(2)
    // Passwords are carried only for the vault's loader, never on the client record.
    expect(bundle.logins.map((l) => [l.credId, l.clientRef, l.loginId, l.password !== null])).toEqual([
      ['CRED-0001', 'C0001', '998877665544', true],
      ['CRED-0002', 'C0001', 'tom@alderbakeries.example', true],
      ['CRED-0003', 'C0002', '112233445566', false],
      ['CRED-0004', 'C0003', null, true]
    ])
  })

  it('holds the unattributed email addresses and the orphan login for triage, never a password (07 §7.2)', async () => {
    const bundle = await masterWorkbook.extract(await fixtureFile(), { today: TODAY })
    // The counts and words the report shows are unchanged.
    expect(bundle.excluded.map((e) => [e.what, e.count])).toEqual([
      ['Passwords', 4],
      ['Login IDs', 4],
      ['Unattributed email addresses', 2]
    ])
    expect(bundle.heldEmails).toEqual([
      { key: 'email:EM-0003', source: { sheet: 'Email_Directory', row: expect.any(Number), id: 'EM-0003' }, clientRef: null, matchWords: 'Unmatched', payload: { address: 'someone@nowhere.example', nameOnRecord: 'Unknown person', matchedTo: null, action: 'Review', source: 'Outlook', notes: null } },
      { key: 'email:EM-0004', source: { sheet: 'Email_Directory', row: expect.any(Number), id: 'EM-0004' }, clientRef: null, matchWords: 'Unmatched', payload: { address: 'another@nowhere.example', nameOnRecord: null, matchedTo: null, action: 'Review', source: 'Outlook', notes: null } }
    ])
    // A held address is never also a contact.
    expect(bundle.contacts.map((c) => c.email)).not.toContain('someone@nowhere.example')
    expect(bundle.heldLogins).toEqual([
      { key: 'login:CRED-0005', source: { sheet: 'Credentials', row: expect.any(Number), id: 'CRED-0005' }, clientRef: 'C0099', payload: { platform: 'HMRC Government Gateway', loginId: 'orphan', lastVerified: null, notes: 'Orphan row' } }
    ])
    // The orphan row still raises its finding, and is not in the vault loader's rows.
    expect(bundle.findings.some((f) => f.kind === 'orphan_row' && f.source.id === 'CRED-0005')).toBe(true)
    expect(bundle.logins.map((l) => l.credId)).not.toContain('CRED-0005')
    // No password from the fixture's Credentials sheet reaches a held login.
    const held = JSON.stringify(bundle.heldLogins)
    for (const password of ['made-up-gateway-password', 'made-up-webfiling-password', 'made-up-password-no-user', 'made-up-orphan-password']) expect(held).not.toContain(password)
    expect(held).not.toContain('made-up-')
  })

  it('contacts: the phone’s leading zero restored, one primary kept, a director from the confirmation statement register with its personal code', async () => {
    const bundle = await masterWorkbook.extract(await fixtureFile(), { today: TODAY })
    const tom = bundle.contacts.find((c) => c.key === 'CT-0001')!
    expect(tom).toMatchObject({ name: 'Tom Alder', role: 'contact', phone: '07700900123', isPrimary: true, personalCode: 'Q7RK2LM9XZ4', notes: 'Title: Mr' })
    const ann = bundle.contacts.find((c) => c.key === 'CT-0002')!
    expect(ann).toMatchObject({ isPrimary: false, phone: '02079460000', notes: 'Title: Mrs · Second primary on purpose · Other phone: 07700900124' })
    // A status word where the personal code belongs, with no director named: nothing to hold, and a finding.
    expect(bundle.contacts.find((c) => c.key === 'CS-0002:director')).toBeUndefined()
    expect(bundle.findings.find((f) => f.kind === 'status_in_code_column')).toMatchObject({ clientKey: 'C0003', field: 'PERSONAL_CODE' })
    expect(bundle.contacts.find((c) => c.key === 'EM-0001')).toMatchObject({ clientKey: 'C0003', email: 'accounts@cedar.example', role: 'contact' })
    expect(bundle.contacts.find((c) => c.key === 'CT-0006')).toMatchObject({ name: 'Contact (name not recorded)', phone: null, email: null })
    expect(bundle.warnings.some((w) => /leading 0/.test(w))).toBe(true)
  })

  it('periods: the calendar drives what is live, history is archived, the payment and re-declaration rows are left to the rules', async () => {
    const bundle = await masterWorkbook.extract(await fixtureFile(), { today: TODAY })
    const by = (key: string) => bundle.periods.find((p) => p.key === key)!
    expect(by('CS-0001')).toMatchObject({ kind: 'confirmation_statement', periodEnd: '2026-11-05', sourceDueDate: '2026-11-19', status: 'open', assignedTo: 'Pat Partner', archived: false, notes: 'Chase Tom for the register' })
    expect(by('AC-0001')).toMatchObject({ kind: 'accounts', periodEnd: '2026-03-31', status: 'open', assignedTo: 'Sam Staff', archived: false })
    expect(by('AC-0004')).toMatchObject({ status: 'filed', filedDate: '2025-11-20', archived: true })
    expect(by('CS-0004')).toMatchObject({ status: 'open', archived: true })
    expect(by('CT-0001')).toMatchObject({ kind: 'ct600', periodEnd: '2026-03-31', periodStart: '2025-04-01', status: 'open', archived: false })
    expect(by('VAT-0003')).toMatchObject({ kind: 'vat_return', periodEnd: '2026-09-30', sourceDueDate: '2026-11-07' })
    expect(by('DL-0007')).toMatchObject({ kind: 'p11d', status: 'filed', filedDate: '2026-07-01', taxYear: '2025-26' })
    expect(by('DL-0009')).toMatchObject({ kind: 'self_assessment', periodEnd: '2026-04-05', taxYear: '2025-26', assignedTo: 'Morgan Manager' })
    expect(by('RET-0002')).toMatchObject({ kind: 'self_assessment', taxYear: '2024-25', status: 'filed', filedDate: '2026-01-20', archived: false })
    expect(by('RET-0003')).toMatchObject({ taxYear: '2023-24', status: 'open', archived: true })
    expect(bundle.periods.some((p) => p.kind === 'ct_payment')).toBe(false)
    expect(bundle.warnings.some((w) => /left to the app’s own rules/.test(w))).toBe(true)
    expect(bundle.findings.map((f) => f.kind)).toEqual(expect.arrayContaining(['duplicate_id', 'orphan_row', 'invalid_date', 'invalid_identifier', 'invalid_contact', 'multiple_primary', 'missing_name', 'status_in_code_column', 'scheme_without_employees', 'missing_input', 'invalid_value']))
  })

  it('payroll, pensions and Self Assessment into this schema’s registers', async () => {
    const bundle = await masterWorkbook.extract(await fixtureFile(), { today: TODAY, firmName: 'Test Practice LLP' })
    expect(bundle.payrollSchemes).toHaveLength(2)
    const alder = bundle.payrollSchemes[0]
    expect(alder).toMatchObject({ clientKey: 'C0001', payeRef: '123/AB45678', accountsOfficeRef: '123PA00123456', frequency: 'monthly', status: 'running', payrollContactKey: 'CT-0003' })
    expect(alder.years.map((y) => [y.taxYear, y.employees, y.cisSubcontractors, y.rtiStatus])).toEqual([
      ['2025-26', 12, 0, 'submitting'],
      ['2026-27', 14, 2, 'submitting']
    ])
    expect(bundle.clients.find((c) => c.key === 'C0004')?.notes).toContain('PAYE registration: NOT REG')
    expect(bundle.pensionSchemes.map((p) => [p.clientKey, p.letterCode, p.dutiesStart, p.provider, p.declarationStatus])).toEqual([
      ['C0001', '1234567890', '2017-04-01', 'NEST', 'made'],
      ['C0003', '2345678901', null, null, null]
    ])
    const ann = bundle.saRegistrations.find((r) => r.clientKey === 'C0002')!
    expect(ann).toMatchObject({ utr: UTR_ANN, status: 'registered', filingRoutes: ['own_agent', 'software'], firstYearOnFile: '2019-20', lastYearOnFile: '2025-26' })
    expect(ann.incomeSources).toEqual([
      { kind: 'property', detail: '' },
      { kind: 'company_director', detail: '' }
    ])
    expect(bundle.saRegistrations.find((r) => r.clientKey === 'C0006')?.incomeSources).toEqual([
      { kind: 'self_employment', detail: '' },
      { kind: 'employment', detail: '' },
      { kind: 'self_employment', detail: 'Minicab' }
    ])
    expect(bundle.links).toEqual([expect.objectContaining({ fromClientKey: 'C0002', toClientKey: 'C0001', kind: 'director_of', basis: 'Director of' })])
    expect(bundle.issues.map((i) => [i.key, i.severity, i.status, i.clientKey])).toEqual([
      ['workbook:ISS-0001', 'error', 'open', 'C0006'],
      ['workbook:ISS-0002', 'info', 'waived', 'C0001'],
      ['workbook:ISS-0003', 'warning', 'resolved', null]
    ])
  })
})

/**
 * P3.94l: the workbook parsed is always the one whose bytes give the hash it
 * is cached and checked under. A file saved between its description and its
 * read is the existing conflict, never its new content under the old hash and
 * never an unrecognised file.
 */
describe('a workbook saved between its hash and its read', () => {
  const CHANGED = 'The workbook has changed since it was previewed. Preview it again.'
  const withoutC0007 = () => withRows('Clients', (rows) => rows.filter((r) => r[0] !== 'C0007'))

  it('is refused as changed, and its new content is found only under its own hash', async () => {
    const before = await fixtureFile()
    await writeFixtureWorkbook(before.path, { sheets: withoutC0007() })
    await expect(masterWorkbook.detect(before)).rejects.toThrow(CHANGED)
    await expect(masterWorkbook.sheets(before)).rejects.toThrow(CHANGED)
    await expect(masterWorkbook.extract(before, { today: TODAY })).rejects.toThrow(CHANGED)
    const { db } = freshDb()
    await expect(previewImport(db, before, { today: TODAY }, NOW)).rejects.toThrow(CHANGED)

    const after = await describeFile(before.path)
    expect(after.sha256).not.toBe(before.sha256)
    expect((await masterWorkbook.extract(after, { today: TODAY })).clients.map((c) => c.key)).not.toContain('C0007')
    // The new content is now cached, under its own hash only.
    await expect(masterWorkbook.extract(before, { today: TODAY })).rejects.toThrow(CHANGED)
  })

  it('saved back before the read, is the previewed workbook again', async () => {
    const before = await fixtureFile()
    const bytes = readFileSync(before.path)
    await writeFixtureWorkbook(before.path, { sheets: withoutC0007() })
    await expect(masterWorkbook.extract(before, { today: TODAY })).rejects.toThrow(CHANGED)
    writeFileSync(before.path, bytes)
    expect((await masterWorkbook.extract(before, { today: TODAY })).clients.map((c) => c.key)).toContain('C0007')
  })

  it('refuses a commit whose read finds bytes other than the previewed ones', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    forgetWorkbook()
    await writeFixtureWorkbook(file.path, { sheets: withoutC0007() })
    await expect(commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)).rejects.toThrow(CHANGED)
    expect(count(db, 'clients')).toBe(0)
    expect(count(db, 'import_batches')).toBe(0)
  })
})

/**
 * P7.11 (C6.11; 07 §24 item 3, DC-16): a PAYE scheme with employees in its
 * latest year counts as running whatever its RTI status; one with none and a
 * blank status stays unknown.
 */
describe('a PAYE scheme with employees counts as running', () => {
  const payRow = (id: string, client: string, year: string, ref: string, employees: number | null, rti: string | null): Array<string | number | null> => [id, client, year, ref, null, employees, 0, null, null, 'Monthly', rti, 'HMRC', null]
  const schemesOf = async (rows: Array<Array<string | number | null>>) => {
    const sheets = withRows('Payroll_PAYE', (all) => [...all, ...rows])
    const bundle = await masterWorkbook.extract(await fixtureFile('master.xlsx', sheets), { today: TODAY })
    return bundle
  }

  it('a blank RTI status with employees in the latest year gives running, with an info finding', async () => {
    const bundle = await schemesOf([payRow('PAY-0100', 'C0005', '2025-26', '120/BL00001', null, null), payRow('PAY-0101', 'C0005', '2026-27', '120/BL00001', 3, null)])
    expect(bundle.payrollSchemes.find((s) => s.payeRef === '120/BL00001')?.status).toBe('running')
    expect(bundle.findings).toContainEqual(expect.objectContaining({ kind: 'scheme_running_from_employees', severity: 'info', clientKey: 'C0005' }))
  })

  it('a stated non-running status gives way to employees in the latest year', async () => {
    const bundle = await schemesOf([payRow('PAY-0100', 'C0005', '2026-27', '120/BL00002', 4, 'Dormant')])
    expect(bundle.payrollSchemes.find((s) => s.payeRef === '120/BL00002')?.status).toBe('running')
  })

  it('only the latest year counts: employees in an earlier year alone leave a blank status unknown', async () => {
    const bundle = await schemesOf([payRow('PAY-0100', 'C0005', '2025-26', '120/BL00003', 5, null), payRow('PAY-0101', 'C0005', '2026-27', '120/BL00003', 0, null)])
    expect(bundle.payrollSchemes.find((s) => s.payeRef === '120/BL00003')?.status).toBe('unknown')
  })

  it('a scheme with no employees and a blank status stays unknown, with no finding', async () => {
    const bundle = await schemesOf([payRow('PAY-0100', 'C0005', '2026-27', '120/BL00004', null, null)])
    expect(bundle.payrollSchemes.find((s) => s.payeRef === '120/BL00004')?.status).toBe('unknown')
    expect(bundle.findings.some((f) => f.kind === 'scheme_running_from_employees')).toBe(false)
  })
})

/**
 * P7.5 (C6.5; 07 §24 item 5, DC-11): an open Corporation Tax payment or
 * re-declaration row on the calendar is left to the app's rules only when
 * they make the same key (the service running, the year end or duties start
 * date there, the same period end, and added now); otherwise it is imported
 * with a finding naming what to add.
 */
describe('calendar payment and re-declaration rows the rules can’t make', () => {
  const day = (iso: string | null): Date | null => (iso ? new Date(`${iso}T00:00:00.000Z`) : null)
  it('imports the rows the rules can’t make, with a finding, and still leaves to them the one they make', async () => {
    const sheets = withRows('Deadline_Calendar', (rows) => [
      ...rows,
      // Birch & Willow (a charity) has no Corporation Tax service.
      ['DL-0200', 'C0004', 'Corporation tax payment', day('2026-03-31'), day('2027-01-01'), 'Sam Staff', null, 'HMRC', null],
      // Rowan Fields is a sole trader, with no year end.
      ['DL-0201', 'C0006', 'Corporation tax payment', null, day('2027-01-01'), null, null, 'HMRC', null],
      // Cedar's pension has no duties start date; the period is worked back from the due date.
      ['DL-0202', 'C0003', 'AE re-declaration', null, day('2026-12-31'), null, null, 'TPR', null],
      // Alder's re-declaration for the re-enrolment date 1 Apr 2026 was due on 31 Aug 2026, before the rules add deadlines.
      ['DL-0203', 'C0001', 'AE re-declaration', day('2026-04-01'), day('2026-08-31'), null, null, 'TPR', null]
    ])
    const bundle = await masterWorkbook.extract(await fixtureFile('calendar-rows.xlsx', sheets), { today: TODAY })
    const kept = (key: string) => bundle.periods.find((p) => p.key === key)
    expect(kept('DL-0200')).toMatchObject({ kind: 'ct_payment', clientKey: 'C0004', periodEnd: '2026-03-31', sourceDueDate: '2027-01-01', status: 'open', assignedTo: 'Sam Staff' })
    expect(kept('DL-0201')).toMatchObject({ kind: 'ct_payment', clientKey: 'C0006', periodEnd: '2026-03-31' })
    expect(kept('DL-0202')).toMatchObject({ kind: 'pension_redeclaration', clientKey: 'C0003', periodEnd: '2026-08-01' })
    expect(kept('DL-0203')).toMatchObject({ kind: 'pension_redeclaration', clientKey: 'C0001', periodEnd: '2026-04-01' })
    // Alder's CT payment (DL-0008) is one the rules make: still left to them, and the report says so of it alone.
    expect(kept('DL-0008')).toBeUndefined()
    expect(bundle.warnings).toContain('1 open Corporation Tax payment and re-declaration deadline on the calendar is left to the app’s own rules, which make the same deadline from the registers')
    const found = (id: string) => bundle.findings.find((f) => f.source.id === id && f.kind === 'missing_input' && f.field === 'OBLIGATION')
    expect(found('DL-0200')).toMatchObject({ severity: 'warning', clientKey: 'C0004', title: expect.stringContaining('Corporation Tax payment for the period ending'), detail: expect.stringContaining('Turn on the Corporation Tax service') })
    expect(found('DL-0201')?.detail).toContain('Check the type of client')
    expect(found('DL-0202')?.detail).toContain('Add the workplace pension, with its duties start date')
    expect(found('DL-0203')?.detail).toContain('longer ago than the app adds deadlines for')
    expect(found('DL-0008')).toBeUndefined()
  })
})

/**
 * P7.2 (C6.2; 07 §24 item 2; DC-1, DC-4): the stagger is settled by the
 * client's own VAT period ends, then by the STAGGER text; a text that can't
 * be read raises vat_stagger_unreadable, and one the period ends contradict
 * raises vat_stagger_conflict, with the period ends taken.
 */
describe('the VAT stagger, settled by the client’s own VAT period ends', () => {
  type VatRow = [stagger: string | null, periodEnd: string | null, dueDate: string | null]
  const day = (iso: string | null): Date | null => (iso ? new Date(`${iso}T00:00:00.000Z`) : null)
  const vatRow = (clientKey: string, i: number, [stagger, end, due]: VatRow) => [`VAT-${clientKey}-${i}`, clientKey, null, 'Standard', stagger, 'N', day(end), day(due), null, 'HMRC', null]
  /** The fixture with Rowan Fields' (C0006) VAT rows replaced by these, read by the adapter. */
  async function rowan(rows: VatRow[]) {
    const sheets = withRows('VAT', (all) => [...all.filter((r) => r[1] !== 'C0006'), ...rows.map((row, i) => vatRow('C0006', i, row))])
    const bundle = await masterWorkbook.extract(await fixtureFile(`stagger-${rows.flat().join('-').replace(/[^A-Za-z0-9-]/g, '')}.xlsx`, sheets), { today: TODAY })
    return { client: bundle.clients.find((c) => c.key === 'C0006')!, findings: bundle.findings.filter((f) => f.kind.startsWith('vat_stagger_')) }
  }

  it('a blank stagger with period ends 31 Mar and 30 Jun gives stagger 1', async () => {
    const { client, findings } = await rowan([
      [null, '2026-03-31', '2026-05-07'],
      [null, '2026-06-30', '2026-08-07']
    ])
    expect(client.vatStagger).toBe('1')
    expect(findings).toEqual([])
  })

  it('an unreadable text with no period ends raises vat_stagger_unreadable on STAGGER, and sets no stagger', async () => {
    // The due date's period end is worked back, not stated, so it is no evidence.
    const { client, findings } = await rowan([['TBC', null, '2026-11-07']])
    expect(client.vatStagger).toBeNull()
    expect(client.notes).toContain('VAT periods in the workbook: TBC')
    expect(findings).toEqual([
      expect.objectContaining({ kind: 'vat_stagger_unreadable', severity: 'warning', clientKey: 'C0006', entity: 'client', field: 'STAGGER', source: expect.objectContaining({ sheet: 'VAT', id: 'VAT-C0006-0' }), title: 'The VAT periods “TBC” can’t be read as a stagger, so no stagger was set' })
    ])
  })

  it('a text the period ends contradict raises vat_stagger_conflict, and the period ends win', async () => {
    const { client, findings } = await rowan([
      ['Jan/Apr/Jul/Oct', '2026-06-30', null],
      ['Jan/Apr/Jul/Oct', '2026-09-30', null]
    ])
    expect(client.vatStagger).toBe('1')
    expect(findings).toEqual([
      expect.objectContaining({
        kind: 'vat_stagger_conflict',
        severity: 'warning',
        entity: 'client',
        field: 'STAGGER',
        title: 'The VAT periods “Jan/Apr/Jul/Oct” read as stagger 2 (Apr, Jul, Oct, Jan), but the VAT period ends (30 Jun 2026, 30 Sep 2026) show stagger 1 (Mar, Jun, Sep, Dec); the period ends were used'
      })
    ])
  })

  it('consecutive months give monthly, period ends 12 months apart give annual, and the latest periods decide', async () => {
    expect((await rowan([[null, '2026-08-31', null], [null, '2026-09-30', null]])).client.vatStagger).toBe('monthly')
    expect((await rowan([[null, '2024-12-31', null], [null, '2025-12-31', null]])).client.vatStagger).toBe('annual')
    // Stagger 2 until 2025, stagger 1 since: the latest run gives it.
    expect((await rowan([[null, '2025-01-31', null], [null, '2025-04-30', null], [null, '2025-12-31', null], [null, '2026-03-31', null]])).client.vatStagger).toBe('1')
  })

  it('an ambiguous text is settled by the period ends that agree with it, and named when they don’t', async () => {
    const q3 = await rowan([['Q3', '2026-09-30', null]])
    expect(q3.client.vatStagger).toBe('1')
    expect(q3.findings).toEqual([])
    // "Mar" with one period end in March: stagger 1 or an annual return ending in March.
    const mar = await rowan([['Mar', '2026-03-31', null]])
    expect(mar.client.vatStagger).toBeNull()
    expect(mar.findings).toEqual([expect.objectContaining({ kind: 'vat_stagger_unreadable', title: 'The VAT periods “Mar” could mean stagger 1 (Mar, Jun, Sep, Dec) or annual, and the VAT period end (31 Mar 2026) doesn’t settle it, so no stagger was set' })])
    // A stagger the one period end can't be: no stagger, and the conflict named.
    const two = await rowan([['Stagger 2', '2026-03-31', null]])
    expect(two.client.vatStagger).toBeNull()
    expect(two.findings).toEqual([expect.objectContaining({ kind: 'vat_stagger_conflict', title: 'The VAT periods “Stagger 2” read as stagger 2 (Apr, Jul, Oct, Jan), but the VAT period end (31 Mar 2026) doesn’t fit it, so no stagger was set' })])
  })

  it('a "TBC" on the first row no longer wins over a readable text below it', async () => {
    const { client, findings } = await rowan([
      ['TBC', null, null],
      ['Monthly', null, null]
    ])
    expect(client.vatStagger).toBe('monthly')
    expect(findings).toEqual([])
  })

  it('takes the calendar’s VAT periods as evidence too, and raises nothing for a client no longer acted for', async () => {
    const sheets = withRows('Deadline_Calendar', (rows) => [...rows, ['DL-0100', 'C0006', 'VAT return', day('2026-05-31'), day('2026-07-07'), null, null, 'HMRC', null], ['DL-0101', 'C0006', 'VAT return', day('2026-08-31'), day('2026-10-07'), null, null, 'HMRC', null]]).map((s) =>
      s.name === 'VAT' ? { ...s, rows: [...s.rows, vatRow('C0005', 0, ['TBC', null, null])] } : s
    )
    const bundle = await masterWorkbook.extract(await fixtureFile('stagger-calendar.xlsx', sheets), { today: TODAY })
    // Rowan's "Monthly" text is contradicted by the calendar's May and August period ends (stagger 3).
    expect(bundle.clients.find((c) => c.key === 'C0006')?.vatStagger).toBe('3')
    expect(bundle.findings.filter((f) => f.kind.startsWith('vat_stagger_')).map((f) => [f.kind, f.clientKey])).toEqual([['vat_stagger_conflict', 'C0006']])
    // Old Oak (C0005) is a former client: its unreadable text is noted, not raised.
    expect(bundle.clients.find((c) => c.key === 'C0005')?.notes).toContain('VAT periods in the workbook: TBC')
  })
})

/**
 * P7.9 (C6.9; 07 §24 item 9; DC-14): a period end worked back from a due date
 * snaps to the client's stagger (VAT) or year end (accounts), so a due date
 * after the 7th no longer gives a period a month late; with no stagger, or
 * none of its period ends fitting, the row is raised and nothing is guessed.
 */
describe('period ends worked back from a due date', () => {
  const day = (iso: string | null): Date | null => (iso ? new Date(`${iso}T00:00:00.000Z`) : null)
  let files = 0
  interface Setup {
    /** Rowan Fields' (C0006) VAT rows, replacing the fixture's: STAGGER, PERIOD_END and DUE_DATE. */
    rowanVat?: Array<[stagger: string | null, periodEnd: string | null, dueDate: string]>
    /** Rowan Fields' YEAR_END on the Clients sheet. */
    rowanYearEnd?: string
    /** Hazel & Sons' (C0007) YEAR_END on the Clients sheet. */
    hazelYearEnd?: string
    /** Calendar rows with no PERIOD: client, obligation and due date. */
    calendar?: Array<[clientKey: string, obligation: string, due: string]>
  }
  async function extract(e: Setup) {
    const sheets = fixtureSheets().map((s) => {
      if (s.name === 'Clients') return { ...s, rows: s.rows.map((r) => (r[0] === 'C0006' && e.rowanYearEnd ? r.map((c, i) => (i === 6 ? (e.rowanYearEnd ?? c) : c)) : r[0] === 'C0007' && e.hazelYearEnd ? r.map((c, i) => (i === 6 ? (e.hazelYearEnd ?? c) : c)) : r)) }
      if (s.name === 'VAT' && e.rowanVat) return { ...s, rows: [...s.rows.filter((r) => r[1] !== 'C0006'), ...e.rowanVat.map(([stagger, end, due], i) => [`VAT-R${i}`, 'C0006', null, 'Standard', stagger, 'N', day(end), day(due), null, 'HMRC', null])] }
      if (s.name === 'Deadline_Calendar') return { ...s, rows: [...s.rows, ...(e.calendar ?? []).map(([client, obligation, due], i) => [`DL-W${i}`, client, obligation, null, day(due), null, null, 'HMRC', null])] }
      return s
    })
    files += 1
    const bundle = await masterWorkbook.extract(await fixtureFile(`worked-back-${files}.xlsx`, sheets), { today: TODAY })
    return { bundle, period: (key: string) => bundle.periods.find((p) => p.key === key), finding: (id: string) => bundle.findings.find((f) => f.source.id === id && f.kind === 'missing_input') }
  }

  it('snaps a VAT period end to the stagger: stagger 1, due 10 Nov, gives 30 Sep, not 31 Oct', async () => {
    const { period, finding } = await extract({ rowanVat: [['Stagger 1', null, '2026-11-10']] })
    expect(period('VAT-R0')).toMatchObject({ kind: 'vat_return', clientKey: 'C0006', periodEnd: '2026-09-30', sourceDueDate: '2026-11-10', notes: 'Period end worked back from the due date 2026-11-10 (stagger 1 (Mar, Jun, Sep, Dec))' })
    expect(finding('VAT-R0')).toBeUndefined()
    // A due date on or before the 7th still gives the quarter before it.
    expect((await extract({ rowanVat: [['Stagger 1', null, '2026-11-03']] })).period('VAT-R0')?.periodEnd).toBe('2026-09-30')
    // Stagger 2's quarter ending 31 Oct is the nearest that fits a due date of 10 Nov.
    expect((await extract({ rowanVat: [['Stagger 2', null, '2026-11-10']] })).period('VAT-R0')?.periodEnd).toBe('2026-10-31')
  })

  it('snaps a monthly period end to the month whose return the due date is for', async () => {
    expect((await extract({ rowanVat: [['Monthly', null, '2026-11-10']] })).period('VAT-R0')?.periodEnd).toBe('2026-09-30')
    expect((await extract({ rowanVat: [['Monthly', null, '2026-12-07']] })).period('VAT-R0')?.periodEnd).toBe('2026-10-31')
  })

  it('snaps an annual period end to the year end’s month', async () => {
    const { period } = await extract({ rowanVat: [['Annual', null, '2026-06-03']], rowanYearEnd: '31/03/2026' })
    expect(period('VAT-R0')?.periodEnd).toBe('2026-03-31')
  })

  it('with no stagger, or none of its period ends fitting, raises a finding and imports nothing', async () => {
    const none = await extract({ rowanVat: [['TBC', null, '2026-11-10']] })
    expect(none.period('VAT-R0')).toBeUndefined()
    expect(none.finding('VAT-R0')).toMatchObject({ severity: 'warning', clientKey: 'C0006', field: 'PERIOD_END', title: 'VAT row with a due date (10 Nov 2026) but no period end, and no VAT stagger to work it out from, so it was not imported' })
    const misfit = await extract({ rowanVat: [['Stagger 3', null, '2026-11-10']] })
    expect(misfit.period('VAT-R0')).toBeUndefined()
    expect(misfit.finding('VAT-R0')?.title).toBe('VAT row with a due date (10 Nov 2026) but no period end, and no stagger 3 (May, Aug, Nov, Feb) period end fits it, so it was not imported')
    const annual = await extract({ rowanVat: [['Annual', null, '2026-06-03']] })
    expect(annual.period('VAT-R0')).toBeUndefined()
    expect(annual.finding('VAT-R0')?.title).toContain('and no year end for its annual VAT period')
  })

  it('snaps a calendar VAT return with no period to the stagger, and raises one with no stagger', async () => {
    // Alder (C0001) is on stagger 1; Rowan's (C0006) "TBC" gives none.
    const { period, finding } = await extract({ rowanVat: [['TBC', null, '2026-11-10']], calendar: [['C0001', 'VAT return', '2027-02-10'], ['C0006', 'VAT return', '2027-02-10']] })
    expect(period('DL-W0')).toMatchObject({ kind: 'vat_return', clientKey: 'C0001', periodEnd: '2026-12-31', sourceDueDate: '2027-02-10' })
    expect(period('DL-W1')).toBeUndefined()
    expect(finding('DL-W1')).toMatchObject({ field: 'PERIOD', title: 'Calendar VAT return due 10 Feb 2027 with no period, and no VAT stagger to work it out from, so it was not imported' })
  })

  it('works an accounts period end back keeping the month end, and snaps it to the year end', async () => {
    // Hazel & Sons (C0007) has no year end: due 30 Sep gives 31 Dec, not 30 Dec.
    expect((await extract({ calendar: [['C0007', 'Annual accounts', '2026-09-30']] })).period('DL-W0')).toMatchObject({ kind: 'accounts', periodEnd: '2025-12-31' })
    // With a year end of 31 Dec, a due date a day out still gives the year end.
    expect((await extract({ hazelYearEnd: '31/12/2025', calendar: [['C0007', 'Annual accounts', '2026-10-01']] })).period('DL-W0')?.periodEnd).toBe('2025-12-31')
    // A 28 Feb year end lands on 29 Feb in a leap year.
    expect((await extract({ hazelYearEnd: '28/02/2025', calendar: [['C0007', 'Annual accounts', '2028-11-28']] })).period('DL-W0')?.periodEnd).toBe('2028-02-29')
  })
})

/**
 * P7.3 (C6.3; 07 §24 item 3, §23.2 DC-3, §23.4 H2 and H2b): the VAT service is
 * switched on from the workbook's evidence (a VAT number, a VAT period ending
 * in the last 15 months, an open VAT return on the calendar) unless SVC_VAT
 * says N, HISTORIC_MODULES lists VAT or the client is no longer a client; a
 * VAT number with VAT listed as historic is raised instead; an SVC_* value the
 * vocabulary doesn't know is an unknown_value finding.
 */
describe('the VAT service, switched on from the workbook’s evidence', () => {
  const day = (iso: string | null): Date | null => (iso ? new Date(`${iso}T00:00:00.000Z`) : null)
  const HAZEL_VAT = makeVat('7654321')
  interface Evidence {
    /** Hazel & Sons' (C0007) SVC_VAT cell: blank unless given ('N' in the fixture). */
    svcVat?: string
    historic?: string
    status?: string
    /** VAT sheet rows: VAT_REG_NO and PERIOD_END. */
    vat?: Array<[vatRegNo: string | null, periodEnd: string | null]>
    /** VAT returns on the calendar: PERIOD and COMPLETED_DATE. */
    calendar?: Array<[period: string, completed: string | null]>
  }
  const KINDS = ['service_from_evidence', 'vat_number_historic', 'unknown_value']
  let files = 0
  /** The fixture with Hazel & Sons (C0007) given this evidence, read by the adapter. */
  async function hazel(e: Evidence) {
    const sheets = fixtureSheets().map((s) => {
      if (s.name === 'Clients') return { ...s, rows: s.rows.map((r) => (r[0] === 'C0007' ? r.map((cell, i) => (i === 12 ? (e.svcVat ?? null) : i === 19 ? (e.historic ?? '') : i === 8 && e.status ? e.status : cell)) : r)) }
      if (s.name === 'VAT') return { ...s, rows: [...s.rows, ...(e.vat ?? []).map(([no, end], i) => [`VAT-H${i}`, 'C0007', no, 'Standard', null, 'N', day(end), null, null, 'HMRC', null])] }
      if (s.name === 'Deadline_Calendar') return { ...s, rows: [...s.rows, ...(e.calendar ?? []).map(([per, done], i) => [`DL-H${i}`, 'C0007', 'VAT return', day(per), null, null, day(done), 'HMRC', null])] }
      return s
    })
    files += 1
    const bundle = await masterWorkbook.extract(await fixtureFile(`evidence-${files}.xlsx`, sheets), { today: TODAY })
    const client = bundle.clients.find((c) => c.key === 'C0007')!
    return { bundle, vat: client.services.find((s) => s.service === 'vat') ?? null, findings: bundle.findings.filter((f) => f.clientKey === 'C0007' && KINDS.includes(f.kind)) }
  }
  const all: Evidence = { vat: [[HAZEL_VAT, '2026-06-30']], calendar: [['2026-09-30', null]] }

  it('a VAT number on the VAT sheet switches the VAT service on, with an info finding on SVC_VAT; a word in its place doesn’t', async () => {
    const { vat, findings } = await hazel({ vat: [[HAZEL_VAT, null]] })
    expect(vat).toEqual({ service: 'vat', active: true })
    expect(findings).toEqual([
      expect.objectContaining({ kind: 'service_from_evidence', severity: 'info', entity: 'client', field: 'SVC_VAT', source: expect.objectContaining({ sheet: 'Clients', id: 'C0007' }), title: 'The VAT service was switched on from a VAT number on the VAT sheet' })
    ])
    expect((await hazel({ vat: [['Not registered', null]] })).vat).toBeNull()
    expect((await hazel(all)).findings.map((f) => f.title)).toEqual(['The VAT service was switched on from a VAT number on the VAT sheet, a VAT period ending 30 Jun 2026 and an open VAT return on the calendar'])
  })

  it('a VAT period ending in the last 15 months switches it on; an older one doesn’t', async () => {
    const recent = await hazel({ vat: [[null, '2025-09-30']] })
    expect(recent.vat).toEqual({ service: 'vat', active: true })
    expect(recent.findings.map((f) => f.title)).toEqual(['The VAT service was switched on from a VAT period ending 30 Sep 2025'])
    // 15 months before 20 Oct 2026 is 20 Jul 2025.
    const old = await hazel({ vat: [[null, '2025-06-30']] })
    expect(old.vat).toBeNull()
    expect(old.findings).toEqual([])
  })

  it('an open VAT return on the calendar switches it on, however old; a completed one doesn’t', async () => {
    const open = await hazel({ calendar: [['2024-03-31', null]] })
    expect(open.vat).toEqual({ service: 'vat', active: true })
    expect(open.findings.map((f) => f.title)).toEqual(['The VAT service was switched on from an open VAT return on the calendar'])
    const done = await hazel({ calendar: [['2024-03-31', '2024-05-01']] })
    expect(done.vat).toBeNull()
    expect(done.findings).toEqual([])
  })

  it('SVC_VAT N, a client no longer acted for and VAT in HISTORIC_MODULES keep it off', async () => {
    for (const e of [{ ...all, svcVat: 'N' }, { ...all, svcVat: 'n/a' }, { ...all, status: 'Former client' }]) {
      const { vat, findings } = await hazel(e)
      expect(vat, JSON.stringify(e)).toBeNull()
      expect(findings, JSON.stringify(e)).toEqual([])
    }
    // VAT listed as historic, with a period end but no VAT number: left off, and nothing to raise.
    const historic = await hazel({ historic: 'VAT', vat: [[null, '2026-06-30']], calendar: [['2026-09-30', null]] })
    expect(historic.vat).toEqual({ service: 'vat', active: false })
    expect(historic.findings).toEqual([])
  })

  it('a VAT number with VAT in HISTORIC_MODULES is raised as a warning instead (H2b), and the service stays off', async () => {
    const { vat, findings } = await hazel({ historic: 'VAT', vat: [[HAZEL_VAT, '2026-06-30']] })
    expect(vat).toEqual({ service: 'vat', active: false })
    expect(findings).toEqual([
      expect.objectContaining({ kind: 'vat_number_historic', severity: 'warning', entity: 'client', field: 'HISTORIC_MODULES', title: 'The VAT sheet has a VAT number, but HISTORIC_MODULES lists VAT as no longer running, so the VAT service was left off' })
    ])
  })

  it('an SVC_* value the vocabulary doesn’t know becomes an unknown_value finding; the words it knows are read', async () => {
    const maybe = await hazel({ svcVat: 'Maybe' })
    expect(maybe.vat).toBeNull()
    expect(maybe.findings).toEqual([expect.objectContaining({ kind: 'unknown_value', severity: 'warning', entity: 'client', field: 'SVC_VAT', title: 'Unrecognised SVC_VAT value “Maybe”, so the service wasn’t set from it' })])
    // Not an N, so the evidence still switches the service on.
    const withNumber = await hazel({ svcVat: 'Maybe', vat: [[HAZEL_VAT, null]] })
    expect(withNumber.vat).toEqual({ service: 'vat', active: true })
    expect(withNumber.findings.map((f) => f.kind)).toEqual(['unknown_value', 'service_from_evidence'])
    for (const word of ['Yes - MTD', 'Yes (MTD)', '✓', 'Active']) {
      const { vat, findings } = await hazel({ svcVat: word })
      expect(vat, word).toEqual({ service: 'vat', active: true })
      expect(findings, word).toEqual([])
    }
  })

  it('never derives MTD for Income Tax', async () => {
    const { bundle } = await hazel(all)
    expect(bundle.clients.flatMap((c) => c.services.map((s) => s.service))).not.toContain('mtd_income_tax')
  })
})

describe('Self Assessment: the practice’s own name and recent returns (C6.10a)', () => {
  const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`)
  interface Sa {
    /** Rowan Fields' (C0006) SVC_SELF_ASSESSMENT cell: 'Y' in the fixture, blank unless given. */
    svcSa?: string | null
    historic?: string
    /** Rowan Fields' FILING_ROUTE on the Self_Assessment sheet. */
    route?: string
    /** Extra SA_Returns rows for Rowan Fields: TAX_YEAR. */
    years?: string[]
    firmName?: string | null
  }
  let files = 0
  /** The fixture with Rowan Fields (C0006, a sole trader) given these cells, read by the adapter. */
  async function rowan(e: Sa) {
    const sheets = fixtureSheets().map((s) => {
      if (s.name === 'Clients') return { ...s, rows: s.rows.map((r) => (r[0] === 'C0006' ? r.map((cell, i) => (i === 15 ? (e.svcSa ?? null) : i === 19 ? (e.historic ?? '') : cell)) : r)) }
      if (s.name === 'Self_Assessment' && e.route !== undefined) return { ...s, rows: s.rows.map((r) => (r[1] === 'C0006' ? r.map((cell, i) => (i === 6 ? e.route! : cell)) : r)) }
      if (s.name === 'SA_Returns') return { ...s, rows: [...s.rows, ...(e.years ?? []).map((y, i) => [`RET-R${i}`, 'C0006', y, day('2027-01-31'), 'Y', 'Not submitted', null, null, null, null, null, null])] }
      return s
    })
    files += 1
    const bundle = await masterWorkbook.extract(await fixtureFile(`sa-evidence-${files}.xlsx`, sheets), { today: TODAY, firmName: e.firmName ?? null })
    const client = bundle.clients.find((c) => c.key === 'C0006')!
    return {
      sa: client.services.find((s) => s.service === 'self_assessment') ?? null,
      routes: bundle.saRegistrations.find((r) => r.clientKey === 'C0006')!.filingRoutes,
      findings: bundle.findings.filter((f) => f.clientKey === 'C0006' && f.kind === 'service_from_evidence')
    }
  }

  it('an agent field matching the firm’s name by name key is "own agent"; another name is "other agent"', async () => {
    const firmName = 'Smith and Company Limited'
    expect((await rowan({ firmName, route: 'Smith & Co Ltd' })).routes).toEqual(['own_agent'])
    expect((await rowan({ firmName, route: 'SMITH AND COMPANY LIMITED; Software filing' })).routes).toEqual(['own_agent', 'software'])
    expect((await rowan({ firmName, route: 'Jones & Co Ltd' })).routes).toEqual(['other_agent'])
    // With no firm name on record, a name is someone else's, as before; the practice's own words still say "own agent".
    expect((await rowan({ route: 'Smith & Co Ltd' })).routes).toEqual(['other_agent'])
    expect((await rowan({ route: 'Own agent' })).routes).toEqual(['own_agent'])
  })

  it('an SA_Returns row in the last two tax years switches the Self Assessment service on, with an info finding on SVC_SELF_ASSESSMENT', async () => {
    // 20 Oct 2026 is in 2026-27, so 2024-25 and 2025-26 are the last two tax years.
    for (const year of ['2024-25', '2025-26', '2026-27']) {
      const { sa, findings } = await rowan({ years: [year] })
      expect(sa, year).toEqual({ service: 'self_assessment', active: true })
      expect(findings, year).toEqual([
        expect.objectContaining({ severity: 'info', entity: 'client', field: 'SVC_SELF_ASSESSMENT', source: expect.objectContaining({ sheet: 'Clients', id: 'C0006' }), title: `The Self Assessment service was switched on from a Self Assessment return for ${year} on the SA_Returns sheet` })
      ])
    }
  })

  it('an SA row older than two tax years is not evidence', async () => {
    // The fixture already has a 2023-24 return for Rowan Fields.
    for (const years of [[], ['2023-24'], ['2019-20']]) {
      const { sa, findings } = await rowan({ years })
      expect(sa, years.join()).toBeNull()
      expect(findings, years.join()).toEqual([])
    }
  })

  it('SVC_SELF_ASSESSMENT N and SA in HISTORIC_MODULES keep it off; a Y needs no finding', async () => {
    const no = await rowan({ svcSa: 'N', years: ['2025-26'] })
    expect(no.sa).toBeNull()
    expect(no.findings).toEqual([])
    const historic = await rowan({ historic: 'SA', years: ['2025-26'] })
    expect(historic.sa).toEqual({ service: 'self_assessment', active: false })
    expect(historic.findings).toEqual([])
    const ticked = await rowan({ svcSa: 'Y', years: ['2025-26'] })
    expect(ticked.sa).toEqual({ service: 'self_assessment', active: true })
    expect(ticked.findings).toEqual([])
  })
})

describe('P11D, partnership and trust returns, and CIS from the workbook’s evidence (C6.3b)', () => {
  const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`)
  interface Recurring {
    /** Hazel & Sons' (C0007) CLIENT_TYPE: 'Partnership' in the fixture. */
    type?: string
    status?: string
    historic?: string
    /** Calendar rows for Hazel & Sons: OBLIGATION, PERIOD, COMPLETED_DATE. */
    calendar?: Array<[obligation: string, period: string, completed: string | null]>
    /** SA_Returns rows for Hazel & Sons: TAX_YEAR. */
    returns?: string[]
    /** A PAYE scheme for Hazel & Sons: TAX_YEAR, EMPLOYEES, CIS_SUBCONTRACTORS, RTI_STATUS. */
    paye?: Array<[taxYear: string, employees: number | null, cis: number | null, rti: string | null]>
  }
  const SERVICES = ['p11d', 'partnership_return', 'trust_return', 'cis']
  let files = 0
  /** The fixture with Hazel & Sons (C0007) given this evidence, read by the adapter. */
  async function hazel(e: Recurring) {
    const sheets = fixtureSheets().map((s) => {
      if (s.name === 'Clients') return { ...s, rows: s.rows.map((r) => (r[0] === 'C0007' ? r.map((cell, i) => (i === 3 && e.type ? e.type : i === 8 && e.status ? e.status : i === 19 ? (e.historic ?? '') : cell)) : r)) }
      if (s.name === 'Deadline_Calendar') return { ...s, rows: [...s.rows, ...(e.calendar ?? []).map(([ob, per, done], i) => [`DL-R${i}`, 'C0007', ob, day(per), null, null, done ? day(done) : null, 'HMRC', null])] }
      if (s.name === 'SA_Returns') return { ...s, rows: [...s.rows, ...(e.returns ?? []).map((y, i) => [`RET-H${i}`, 'C0007', y, day('2027-01-31'), 'Y', 'Not submitted', null, null, null, null, null, null])] }
      if (s.name === 'Payroll_PAYE') return { ...s, rows: [...s.rows, ...(e.paye ?? []).map(([ty, emp, cis, rti], i) => [`PAY-H${i}`, 'C0007', ty, '321/HZ00001', null, emp, cis, null, null, 'Monthly', rti, 'HMRC', null])] }
      return s
    })
    files += 1
    const bundle = await masterWorkbook.extract(await fixtureFile(`recurring-${files}.xlsx`, sheets), { today: TODAY })
    const client = bundle.clients.find((c) => c.key === 'C0007')!
    return {
      services: client.services.filter((s) => SERVICES.includes(s.service)),
      findings: bundle.findings.filter((f) => f.clientKey === 'C0007' && f.kind === 'service_from_evidence')
    }
  }

  it('the fixture’s imported P11D 2025-26 client gains p11d, with an info finding on its calendar row', async () => {
    const bundle = await masterWorkbook.extract(await fixtureFile(), { today: TODAY })
    expect(bundle.periods.find((p) => p.key === 'DL-0007')).toMatchObject({ clientKey: 'C0001', kind: 'p11d', taxYear: '2025-26' })
    expect(bundle.clients.find((c) => c.key === 'C0001')!.services).toContainEqual({ service: 'p11d', active: true })
    expect(bundle.findings.filter((f) => f.clientKey === 'C0001' && f.kind === 'service_from_evidence' && f.field === 'OBLIGATION')).toEqual([
      expect.objectContaining({ severity: 'info', entity: 'client', source: expect.objectContaining({ sheet: 'Deadline_Calendar', id: 'DL-0007' }), title: 'The P11D service was switched on from a P11D row on the calendar' })
    ])
    // No other client has the evidence.
    expect(bundle.clients.filter((c) => c.services.some((s) => s.service === 'p11d')).map((c) => c.key)).toEqual(['C0001'])
  })

  it('a partnership or LLP with SA or partnership-return rows gains partnership_return; without them, or another type, it doesn’t', async () => {
    const own = await hazel({ calendar: [['Partnership return', '2026-04-05', null]] })
    expect(own.services).toEqual([{ service: 'partnership_return', active: true }])
    expect(own.findings).toEqual([
      expect.objectContaining({ severity: 'info', entity: 'client', field: 'OBLIGATION', source: expect.objectContaining({ sheet: 'Deadline_Calendar', id: 'DL-R0' }), title: 'The partnership return service was switched on from a partnership return on the calendar' })
    ])
    const llp = await hazel({ type: 'LLP', returns: ['2025-26'] })
    expect(llp.services).toEqual([{ service: 'partnership_return', active: true }])
    expect(llp.findings.map((f) => [f.source.sheet, f.field, f.title])).toEqual([['SA_Returns', 'TAX_YEAR', 'The partnership return service was switched on from a return for 2025-26 on the SA_Returns sheet']])
    expect((await hazel({ calendar: [['Self assessment', '2026-04-05', null]] })).services).toEqual([{ service: 'partnership_return', active: true }])
    // Nothing to go on, an SA return older than two tax years, or a company with the same rows.
    for (const e of [{}, { returns: ['2022-23'] }, { type: 'Limited company', calendar: [['Partnership return', '2026-04-05', null]] as Recurring['calendar'] }]) {
      const { services, findings } = await hazel(e)
      expect(services, JSON.stringify(e)).toEqual([])
      expect(findings, JSON.stringify(e)).toEqual([])
    }
  })

  it('a trust with SA or trust-return rows gains trust_return', async () => {
    const own = await hazel({ type: 'Trust', calendar: [['Trust return', '2026-04-05', '2027-01-10']] })
    expect(own.services).toEqual([{ service: 'trust_return', active: true }])
    expect(own.findings.map((f) => f.title)).toEqual(['The trust return service was switched on from a trust return on the calendar'])
    const sa = await hazel({ type: 'Trust', returns: ['2024-25'] })
    expect(sa.services).toEqual([{ service: 'trust_return', active: true }])
    expect((await hazel({ type: 'Trust' })).services).toEqual([])
  })

  it('a running PAYE scheme with CIS subcontractors in its latest year gains cis; a scheme not running, or none in the latest year, doesn’t', async () => {
    const running = await hazel({ paye: [['2026-27', 3, 4, 'Active']] })
    expect(running.services).toEqual([{ service: 'cis', active: true }])
    expect(running.findings).toEqual([
      expect.objectContaining({ severity: 'info', entity: 'client', field: 'CIS_SUBCONTRACTORS', source: expect.objectContaining({ sheet: 'Payroll_PAYE', id: 'PAY-H0' }), title: 'The CIS service was switched on from PAYE scheme 321/HZ00001, running with 4 CIS subcontractors in 2026-27' })
    ])
    // Running from its employees (C6.11), with a blank RTI status.
    expect((await hazel({ paye: [['2026-27', 2, 1, null]] })).services).toEqual([{ service: 'cis', active: true }])
    for (const paye of [[['2026-27', 0, 3, 'Ceased']], [['2025-26', 2, 3, 'Active'], ['2026-27', 2, 0, 'Active']]] as Array<Recurring['paye']>) {
      const { services, findings } = await hazel({ paye })
      expect(services, JSON.stringify(paye)).toEqual([])
      expect(findings, JSON.stringify(paye)).toEqual([])
    }
  })

  it('a client no longer acted for, or a service HISTORIC_MODULES lists as stopped, gains nothing', async () => {
    const evidence: Recurring = { calendar: [['P11D', '2026-04-05', null], ['Partnership return', '2026-04-05', null]], paye: [['2026-27', 3, 4, 'Active']] }
    expect((await hazel(evidence)).services.map((s) => s.service)).toEqual(['p11d', 'partnership_return', 'cis'])
    const former = await hazel({ ...evidence, status: 'Former client' })
    expect(former.services).toEqual([])
    expect(former.findings).toEqual([])
    const historic = await hazel({ ...evidence, historic: 'P11D; CIS; PARTNERSHIP' })
    expect(historic.services).toEqual([{ service: 'p11d', active: false }, { service: 'cis', active: false }, { service: 'partnership_return', active: false }])
    expect(historic.findings).toEqual([])
  })
})

describe('the pipeline', () => {
  it('shows the stagger findings in the preview and the data-issues register, and stores the settled stagger', async () => {
    const { db } = freshDb()
    const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`)
    // Rowan Fields (C0006): "Stagger 2" against period ends in June and September; Birch & Willow (C0004): "TBC" and no period ends.
    const sheets = withRows('VAT', (rows) => [
      ...rows.filter((r) => r[1] !== 'C0006'),
      ['VAT-0101', 'C0006', null, 'Flat rate', 'Stagger 2', 'N', day('2026-06-30'), day('2026-08-07'), day('2026-08-01'), 'HMRC', null],
      ['VAT-0102', 'C0006', null, 'Flat rate', 'Stagger 2', 'N', day('2026-09-30'), day('2026-11-07'), null, 'HMRC', null],
      ['VAT-0103', 'C0004', null, 'Standard', 'TBC', 'N', null, null, null, 'HMRC', null]
    ])
    const file = await fixtureFile('stagger-pipeline.xlsx', sheets)
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    expect(preview.report.issues.byKind).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'vat_stagger_conflict', label: 'A VAT periods text the VAT period ends contradict', severity: 'warning', count: 1, examples: [expect.stringMatching(/^C0006: The VAT periods “Stagger 2” read as stagger 2/)] }),
        expect.objectContaining({ kind: 'vat_stagger_unreadable', label: 'A VAT periods text that gives no stagger', severity: 'warning', count: 1, examples: ['C0004: The VAT periods “TBC” can’t be read as a stagger, so no stagger was set'] })
      ])
    )
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)
    const rowanFields = clientByLegacy(db, 'C0006')
    expect(rowanFields.vat_stagger).toBe('1')
    expect(clientByLegacy(db, 'C0004')).toMatchObject({ vat_stagger: null, notes: expect.stringContaining('VAT periods in the workbook: TBC') })
    const issues = db.prepare("SELECT kind, severity, status, entity, field, client_id FROM data_issues WHERE kind LIKE 'vat_stagger_%' ORDER BY kind").all()
    expect(issues).toEqual([
      { kind: 'vat_stagger_conflict', severity: 'warning', status: 'open', entity: 'client', field: 'STAGGER', client_id: rowanFields.id },
      { kind: 'vat_stagger_unreadable', severity: 'warning', status: 'open', entity: 'client', field: 'STAGGER', client_id: clientByLegacy(db, 'C0004').id }
    ])
  }, 60_000)

  it('shows a service switched on from evidence, and a VAT number for a historic VAT service, in the preview, and stores them', async () => {
    const { db } = freshDb()
    // Hazel & Sons (C0007): SVC_VAT blank and a VAT number on the VAT sheet. Ann Alder (C0002): VAT historic, and a VAT number.
    const sheets = fixtureSheets().map((s) =>
      s.name === 'Clients'
        ? { ...s, rows: s.rows.map((r) => (r[0] === 'C0007' ? r.map((cell, i) => (i === 12 ? null : cell)) : r)) }
        : s.name === 'VAT'
          ? { ...s, rows: [...s.rows, ['VAT-0201', 'C0007', makeVat('7654321'), 'Standard', null, 'N', null, null, null, 'HMRC', null], ['VAT-0202', 'C0002', makeVat('2345678'), 'Standard', null, 'N', null, null, null, 'HMRC', null]] }
          : s
    )
    const file = await fixtureFile('evidence-pipeline.xlsx', sheets)
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    expect(preview.report.issues.byKind).toEqual(
      expect.arrayContaining([
        // Alder Bakeries' (C0001) P11D and CIS come from the fixture's own evidence (C6.3b).
        expect.objectContaining({
          kind: 'service_from_evidence',
          label: 'A service switched on from the workbook’s evidence',
          severity: 'info',
          count: 3,
          examples: [
            'C0007: The VAT service was switched on from a VAT number on the VAT sheet',
            'C0001: The P11D service was switched on from a P11D row on the calendar',
            'C0001: The CIS service was switched on from PAYE scheme 123/AB45678, running with 2 CIS subcontractors in 2026-27'
          ]
        }),
        expect.objectContaining({ kind: 'vat_number_historic', label: 'A VAT number for a VAT service recorded as no longer running', severity: 'warning', count: 1, examples: ['C0002: The VAT sheet has a VAT number, but HISTORIC_MODULES lists VAT as no longer running, so the VAT service was left off'] })
      ])
    )
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)
    const vatService = (legacy: string): unknown => db.prepare("SELECT active FROM client_services WHERE client_id = ? AND service = 'vat'").get(clientByLegacy(db, legacy).id)
    expect(vatService('C0007')).toEqual({ active: 1 })
    expect(vatService('C0002')).toEqual({ active: 0 })
    expect(db.prepare("SELECT kind, severity, status, entity, field FROM data_issues WHERE kind IN ('service_from_evidence', 'vat_number_historic') ORDER BY kind, field").all()).toEqual([
      { kind: 'service_from_evidence', severity: 'info', status: 'open', entity: 'client', field: 'CIS_SUBCONTRACTORS' },
      { kind: 'service_from_evidence', severity: 'info', status: 'open', entity: 'client', field: 'OBLIGATION' },
      { kind: 'service_from_evidence', severity: 'info', status: 'open', entity: 'client', field: 'SVC_VAT' },
      { kind: 'vat_number_historic', severity: 'warning', status: 'open', entity: 'client', field: 'HISTORIC_MODULES' }
    ])
  }, 60_000)

  it('previews read-only, commits exactly the preview, works out deadlines, re-imports idempotently and undoes cleanly', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()

    const before = changes(db)
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    expect(changes(db)).toBe(before)
    const r = preview.report
    expect(r.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(r.tables.find((t) => t.table === 'clients')?.stats.insert).toBe(7)
    expect(r.clientMatching).toEqual({ linked: 0, legacyRef: 0, companyNumber: 0, utr: 0, name: 0, new: 7 })
    expect(r.totals.update + r.totals.conflicts).toBe(0)
    expect(r.issues.bySeverity.error).toBeGreaterThan(0)
    expect(r.excluded.map((e) => e.what)).toEqual(['Passwords', 'Login IDs', 'Unattributed email addresses', 'Historic periods'])
    expect(r.people).toEqual({ matched: ['Morgan Manager', 'Pat Partner', 'Sam Staff'], unknown: ['Nobody Here'] })
    expect(r.warnings.some((w) => w.includes('Nobody Here'))).toBe(true)
    expect(r.dueDates.find((d) => d.kind === 'accounts')).toMatchObject({ sourceMatchesRule: 3, sourceDiffersFromRule: 1 })
    expect(preview.markdown).toContain('# Import preview')
    expect(preview.markdown).not.toContain('made-up-gateway-password')
    // No password reaches a row, by construction.
    expect(preview.projection.intents.every((i) => !Object.keys(i.values).some((k) => /pass/i.test(k)))).toBe(true)
    expect(JSON.stringify(preview.projection.intents)).not.toContain('made-up-')

    const done = await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)
    expect(done.totals.insert).toBe(r.totals.insert)
    expect(done.deadlines.clients).toBeGreaterThan(0)
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')

    const alder = clientByLegacy(db, 'C0001')
    expect(alder).toMatchObject({ code: 'ALD01', name: 'Alder Bakeries Ltd', type: 'company', status: 'active', company_number: '01234567', year_end_month: 3, year_end_day: 31, ct_utr: UTR_ALDER, vat_number: `GB${VAT_ALDER}`, vat_stagger: '1', vat_scheme: 'standard', mtd_vat: 1, paye_ref: '123/AB45678' })
    expect(decryptField(alder.ch_auth_code_enc as string, SEALED.clientAuthCode)).toBe('A1B2C3')
    const ann = clientByLegacy(db, 'C0002')
    expect(decryptField(ann.nino_enc as string, SEALED.clientNino)).toBe('AB123456C')
    expect(ann.code).toBe('ANN01')
    expect(clientByLegacy(db, 'C0004').code).toBe('CL0001')
    expect(clientByLegacy(db, 'C0006').code).toBe('CL0002')
    expect(clientByLegacy(db, 'C0005')).toMatchObject({ status: 'former_client', company_status: 'dissolved', relationship_ended_on: null })

    expect(count(db, 'client_contacts', 'client_id = ? AND is_primary = 1', alder.id)).toBe(1)
    expect(count(db, 'client_other_names', 'client_id = ?', alder.id)).toBe(2)
    expect(count(db, 'client_links')).toBe(1)
    expect(count(db, 'payroll_schemes')).toBe(2)
    expect(count(db, 'payroll_scheme_years')).toBe(3)
    expect(count(db, 'pension_schemes')).toBe(2)
    expect(count(db, 'sa_registrations')).toBe(2)
    expect(count(db, 'client_income_sources')).toBe(5)
    expect((db.prepare('SELECT payroll_contact_id FROM payroll_schemes WHERE client_id = ?').get(alder.id) as { payroll_contact_id: number }).payroll_contact_id).toBe((db.prepare("SELECT id FROM client_contacts WHERE email = 'payroll@alderbakeries.example'").get() as { id: number }).id)

    // Deadlines: the workbook's rows, plus those compliance worked out from the registers (no duplicates).
    const imported = db.prepare("SELECT kind, period_end, due_date, status, assignee_id, done_on FROM deadlines WHERE origin = 'imported' AND client_id = ? ORDER BY kind, period_end").all(alder.id) as Array<Record<string, unknown>>
    expect(imported).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'confirmation_statement', period_end: '2026-11-05', due_date: '2026-11-19', status: 'open', assignee_id: 1 }),
        expect.objectContaining({ kind: 'accounts', period_end: '2026-03-31', due_date: '2026-12-31', status: 'open', assignee_id: 3 }),
        expect.objectContaining({ kind: 'accounts', period_end: '2025-03-31', status: 'filed', done_on: '2025-11-20' }),
        expect.objectContaining({ kind: 'p11d', period_end: '2026-04-05', status: 'filed', done_on: '2026-07-01' }),
        expect.objectContaining({ kind: 'vat_return', period_end: '2026-09-30', status: 'open', assignee_id: null })
      ])
    )
    // The CT payment for the year to 31 Mar 2026, and for the year in progress, to 31 Mar 2027 (P7.28).
    expect(count(db, 'deadlines', "client_id = ? AND kind = 'ct_payment' AND origin = 'generated'", alder.id)).toBe(2)
    expect(count(db, 'deadlines', "kind = 'vat_return' AND period_end = '2026-09-30' AND client_id = ?", alder.id)).toBe(1)
    const open = openDeadlines(db, partner, { includeOverdue: true, now: NOW })
    expect(open.some((d) => d.client.id === alder.id && d.kind === 'confirmation_statement')).toBe(true)
    expect(open.some((d) => d.client.code === 'OLD01')).toBe(false)

    // Issues: the workbook's own, the findings, and the references that fail their check (flagged the clients domain's way).
    expect(count(db, 'data_issues', "source = 'import'")).toBe(r.totals.issues)
    expect(count(db, 'data_issues', "source = 'reference_check' AND status = 'open'")).toBeGreaterThanOrEqual(2)
    expect(db.prepare("SELECT status, waived_reason FROM data_issues WHERE dedupe_key = 'import:workbook:ISS-0002'").get()).toEqual({ status: 'waived', waived_reason: 'Accepted as a risk in the master workbook' })
    expect(db.prepare("SELECT status, client_id FROM data_issues WHERE dedupe_key = 'import:workbook:ISS-0003'").get()).toEqual({ status: 'resolved', client_id: null })
    expect(count(db, 'data_issues', "dedupe_key = ? AND status = 'open'", `reference:client:${clientByLegacy(db, 'C0005').id}:ct_utr`)).toBe(1)

    // Re-import: nothing to do, and an edit made here is kept.
    db.prepare("UPDATE clients SET notes = 'Edited here', email = 'office@alderbakeries.example' WHERE id = ?").run(alder.id)
    const again = await previewImport(db, file, { today: TODAY }, NOW)
    expect(again.report.totals.insert + again.report.totals.update).toBe(0)
    // The workbook didn't change, so the edit here isn't even a conflict: it is simply kept.
    expect(again.report.totals.conflicts).toBe(0)
    expect(again.report.clientMatching.linked).toBe(7)
    await commitPreviewed(db, partner, file, again.report.fingerprint, { today: TODAY }, NOW)
    expect(clientByLegacy(db, 'C0001').notes).toBe('Edited here')
    expect(count(db, 'import_batches', "status = 'committed'")).toBe(2)

    // Undo: the second import first (it linked only), then the first, which removes everything it added.
    expect(() => undoImport(db, partner, done.batchId, NOW)).toThrow(/most recent/)
    undoImport(db, partner, done.batchId + 1, NOW)
    expect(() => undoImport(db, partner, done.batchId, NOW)).toThrow(/changed after the import \(email, notes\)/)
    db.prepare('UPDATE clients SET notes = ?, email = NULL WHERE id = ?').run(alder.notes, alder.id)
    const undone = undoImport(db, partner, done.batchId, NOW)
    expect(undone.reverted).toBeGreaterThan(50)
    for (const table of ['clients', 'client_contacts', 'client_services', 'client_other_names', 'client_links', 'deadlines', 'payroll_schemes', 'payroll_scheme_years', 'pension_schemes', 'sa_registrations', 'client_income_sources', 'data_issues', 'import_links']) {
      expect(count(db, table), table).toBe(0)
    }
    expect(db.pragma('foreign_key_check')).toEqual([])
  }, 60_000)

  it('a workbook change comes through on re-import; a filed deadline is recorded against a generated one', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const first = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, first.report.fingerprint, { today: TODAY }, NOW)
    const alder = clientByLegacy(db, 'C0001')
    // The workbook now says the VAT return was submitted, and the client's status changed.
    const changed = await fixtureFile('master-2.xlsx', withRows('VAT', (rows) => rows.map((r) => (r[0] === 'VAT-0001' ? [...r.slice(0, 8), new Date('2026-11-01T00:00:00.000Z'), ...r.slice(9)] : r))).map((s) => (s.name === 'Clients' ? { ...s, rows: s.rows.map((r) => (r[0] === 'C0001' && r[2] === 'Alder Bakeries Ltd' ? r.map((c, i) => (i === 8 ? 'Dormant' : c)) : r)) } : s)))
    // Meanwhile the status was changed here too: both changed, so the value here is kept and the clash reported.
    db.prepare("UPDATE clients SET status = 'review_required' WHERE id = ?").run(alder.id)
    const second = await previewImport(db, changed, { today: TODAY }, NOW)
    expect(second.report.totals.update).toBeGreaterThanOrEqual(1)
    expect(second.report.totals.conflicts).toBe(1)
    expect(second.report.conflicts[0]).toMatchObject({ table: 'clients', key: 'C0001', column: 'status', columnLabel: 'Status', crm: 'review_required', source: 'dormant' })
    await commitPreviewed(db, partner, changed, second.report.fingerprint, { today: TODAY }, NOW)
    expect(clientByLegacy(db, 'C0001').status).toBe('review_required')
    expect(db.prepare("SELECT status, done_on FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end = '2026-09-30'").get(alder.id)).toEqual({ status: 'filed', done_on: '2026-11-01' })
  }, 60_000)

  it('refuses a commit after the workbook changed, and a stale fingerprint', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    const other = await fixtureFile('master-3.xlsx', withRows('Clients', (rows) => rows.filter((r) => r[0] !== 'C0007')))
    await expect(commitPreviewed(db, partner, { ...other, path: other.path }, preview.report.fingerprint, { today: TODAY }, NOW)).rejects.toThrow(/changed after the preview/)
    expect(count(db, 'clients')).toBe(0)
    expect(count(db, 'import_batches')).toBe(0)
  })

  it('the Credentials sheet reaches the vault only through the references domain, after permission, and never shows a password', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)
    const { rows, unmatched } = await workbookLogins(db, file, { today: TODAY }, NOW)
    expect(unmatched).toEqual([])
    expect(rows.map((r) => [r.credId, r.clientId !== null])).toEqual([
      ['CRED-0001', true],
      ['CRED-0002', true],
      ['CRED-0003', true],
      ['CRED-0004', true]
    ])
    // Two set-ups made at once: the first to finish wins and the other is refused, so there is one key row.
    const setUps = await Promise.allSettled([
      setUpVault(db, partner, { passphrase: 'a made-up vault passphrase', confirm: 'a made-up vault passphrase' }, NOW),
      setUpVault(db, partner, { passphrase: 'another made-up passphrase', confirm: 'another made-up passphrase' }, NOW)
    ])
    expect(setUps.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(((setUps.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason as Error).message).toBe('The vault was set up while this was being saved. Unlock it with the passphrase chosen then.')
    expect(count(db, 'vault_keys')).toBe(1)
    setGovernmentSignIn(db, partner, { allowed: true }, NOW)
    const before = previewWorkbookLogins(db, manager, { sha256: file.sha256, rows }, NOW)
    expect(before.passwordRows).toBe(3)
    expect(before.counts.needs_permission).toBe(2)
    expect(JSON.stringify(before)).not.toContain('made-up-')
    recordConsents(db, partner, { clientIds: before.clientsNeedingPermission.map((c) => c.id), givenOn: TODAY, method: 'signed_agreement' }, NOW)
    const ready = previewWorkbookLogins(db, manager, { sha256: file.sha256, rows }, NOW)
    expect(ready.counts.load).toBe(4)
    const loaded = loadWorkbookLogins(db, manager, { sha256: file.sha256, rows }, ready.fingerprint, NOW)
    expect(loaded).toMatchObject({ loaded: 4, withPassword: 3 })
    expect(count(db, 'credential_vault')).toBe(4)
    expect(count(db, 'credential_secrets')).toBe(3)
    expect(JSON.stringify(db.prepare('SELECT * FROM credential_secrets').all())).not.toContain('made-up-')
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_log').all())).not.toContain('made-up-')
  }, 60_000)

  it('scopes nothing by role at the pipeline level: that is the handlers’ job', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    expect(preview.report.totals.insert).toBeGreaterThan(0)
    void staff
  })
})

/**
 * 07 §5 (OD-22), P5.8: a client left out on purpose is in none of the plan's
 * rows and none of the report's figures, the report and the Markdown say what
 * leaving it out also leaves out, the batch and the audit log record it, and
 * importing again without the omission adds that client's rows and changes
 * nothing else. Cedar Holdings LLP (C0003) is left out: it has contacts,
 * services, deadlines, a PAYE scheme with one year, a pension scheme and data
 * issues of its own, and no link to another client.
 */
describe('a client left out on purpose (P5.8, 07 §5)', () => {
  const opKey = (o: { table: string; key: string }): string => `${o.table}:${o.key}`

  it('is reported and recorded, and importing again without the omission adds exactly that client’s rows', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const omit = { clientKeys: ['C0003'], sheets: [] }
    const whole = await previewImport(db, file, { today: TODAY }, NOW)
    const preview = await previewImport(db, file, { today: TODAY, omit }, NOW)
    const r = preview.report

    // The plan: everything the whole workbook gives but Cedar Holdings' rows, under another fingerprint.
    expect(r.fingerprint).not.toBe(whole.report.fingerprint)
    const planned = new Set(preview.plan.ops.map(opKey))
    const leftOutOps = whole.plan.ops.filter((o) => !planned.has(opKey(o)))
    expect(leftOutOps.length).toBeGreaterThan(0)
    // A payroll year names only its scheme, so it goes with the scheme (the cascade through a parent).
    expect(leftOutOps.every((o) => o.table === 'payroll_scheme_years' || (o.table === 'clients' ? o.key : o.clientKey) === 'C0003')).toBe(true)
    expect(preview.plan.ops.some((o) => (o.table === 'clients' ? o.key : o.clientKey) === 'C0003')).toBe(false)
    expect(r.tables.find((t) => t.table === 'clients')?.stats.insert).toBe(6)
    expect(r.clientMatching.new).toBe(6)
    expect(r.totals.insert).toBe(whole.report.totals.insert - leftOutOps.length)

    // The report: who is left out, and what that also leaves out, counted per table by the projector.
    expect(whole.report.leftOut).toEqual({ clientKeys: [], sheets: [], cascade: [] })
    expect(r.leftOut.clientKeys).toEqual(['C0003'])
    expect(r.leftOut.sheets).toEqual([])
    const keptIntents = new Set(preview.projection.intents.map(opKey))
    const droppedPerTable: Record<string, number> = {}
    for (const i of whole.projection.intents) if (!keptIntents.has(opKey(i))) droppedPerTable[i.table] = (droppedPerTable[i.table] ?? 0) + 1
    expect(Object.fromEntries(r.leftOut.cascade.map((c) => [c.table, c.count]))).toEqual(droppedPerTable)
    expect(r.leftOut.cascade[0]).toEqual({ table: 'clients', label: 'Clients', count: 1 })
    expect(r.leftOut.cascade).toEqual(
      expect.arrayContaining([
        { table: 'payroll_schemes', label: 'PAYE schemes', count: 1 },
        { table: 'payroll_scheme_years', label: 'Payroll years', count: 1 },
        { table: 'pension_schemes', label: 'Workplace pensions', count: 1 }
      ])
    )
    expect(r.leftOut.cascade.map((c) => c.table)).toEqual(expect.arrayContaining(['client_services', 'client_contacts', 'deadlines', 'data_issues']))
    // Its issues and its pension scheme are in none of the report's figures.
    expect(r.totals.issues).toBe(whole.report.totals.issues - (droppedPerTable.data_issues ?? 0))
    expect(whole.report.insights.find((i) => i.title === 'Workplace pensions')?.count).toBe(2)
    expect(r.insights.find((i) => i.title === 'Workplace pensions')?.count).toBe(1)

    // The Markdown says the same, and how to bring the client in later.
    expect(whole.markdown).not.toContain('Left out on purpose')
    expect(preview.markdown).toContain('## Left out on purpose')
    expect(preview.markdown).toMatch(/^1 client and no sheets; this also leaves out \d+ rows that belong to that client: /m)
    expect(preview.markdown).toContain('PAYE schemes 1 · Payroll years 1 · Workplace pensions 1')
    expect(preview.markdown).toContain('- Clients: C0003')
    expect(preview.markdown).toContain('Run the import again without them to bring them in: only what is missing is added.')

    // The commit must name the omission that was previewed; then it writes everything but Cedar Holdings.
    await expect(commitPreviewed(db, partner, file, r.fingerprint, { today: TODAY }, NOW)).rejects.toThrow(/changed after the preview/)
    expect(count(db, 'import_batches')).toBe(0)
    const done = await commitPreviewed(db, partner, file, r.fingerprint, { today: TODAY, omit }, NOW)
    expect(done.totals.insert).toBe(r.totals.insert)
    expect(count(db, 'clients')).toBe(6)
    expect(count(db, 'clients', "legacy_ref = 'C0003'")).toBe(0)
    expect(count(db, 'payroll_schemes')).toBe(1)
    expect(count(db, 'payroll_scheme_years')).toBe(2)
    expect(count(db, 'pension_schemes')).toBe(1)
    expect(count(db, 'data_issues', "source = 'import'")).toBe(r.totals.issues)
    expect(db.pragma('foreign_key_check')).toEqual([])

    // Recorded on the batch and in the audit log.
    const statsOf = (batchId: number): string => (db.prepare('SELECT stats_json FROM import_batches WHERE id = ?').get(batchId) as { stats_json: string }).stats_json
    const auditOf = (batchId: number): { summary: string; after_json: string } => db.prepare("SELECT summary, after_json FROM audit_log WHERE action = 'import.commit' AND entity_id = ?").get(String(batchId)) as { summary: string; after_json: string }
    expect(JSON.parse(statsOf(done.batchId))).toMatchObject({ omitted: { clientKeys: ['C0003'], sheets: [] } })
    expect(JSON.parse(auditOf(done.batchId).after_json)).toMatchObject({ fingerprint: r.fingerprint, omitted: { clientKeys: ['C0003'], sheets: [] } })
    expect(auditOf(done.batchId).summary).toMatch(/; 1 client and no sheets left out on purpose$/)

    // Importing again without the omission: only what is missing is added.
    const rowsNow = (): Map<string, string> => {
      const rows = new Map<string, string>()
      for (const table of TABLE_ORDER) for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Array<{ id: number }>) rows.set(`${table}:${row.id}`, JSON.stringify(row))
      return rows
    }
    const before = rowsNow()
    const again = await previewImport(db, file, { today: TODAY }, NOW)
    expect(again.report.leftOut).toEqual({ clientKeys: [], sheets: [], cascade: [] })
    expect(again.markdown).not.toContain('Left out on purpose')
    expect(again.report.clientMatching).toEqual({ linked: 6, legacyRef: 0, companyNumber: 0, utr: 0, name: 0, new: 1 })
    expect(
      again.plan.ops
        .filter((o) => o.action === 'insert')
        .map(opKey)
        .sort()
    ).toEqual(leftOutOps.map(opKey).sort())
    expect(again.report.totals.update + again.report.totals.conflicts).toBe(0)
    const second = await commitPreviewed(db, partner, file, again.report.fingerprint, { today: TODAY }, NOW)
    expect(second.totals).toMatchObject({ insert: leftOutOps.length, update: 0 })
    // Every row that was here before is as it was, to the letter.
    const after = rowsNow()
    for (const [key, row] of before) expect(after.get(key), key).toBe(row)
    // And the database now holds what the whole workbook gives.
    expect(clientByLegacy(db, 'C0003')).toMatchObject({ code: 'CED01', name: 'Cedar Holdings LLP' })
    expect(count(db, 'clients')).toBe(7)
    expect(count(db, 'payroll_schemes')).toBe(2)
    expect(count(db, 'payroll_scheme_years')).toBe(3)
    expect(count(db, 'pension_schemes')).toBe(2)
    expect(count(db, 'data_issues', "source = 'import'")).toBe(whole.report.totals.issues)
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(JSON.parse(statsOf(second.batchId))).toMatchObject({ omitted: { clientKeys: [], sheets: [], cascade: [] } })
    expect(auditOf(second.batchId).summary).not.toContain('left out on purpose')
  }, 60_000)
})

/**
 * 07 §27.1 ("A plan held there is recorded in the ledger with its trigger"),
 * P8.61f: a re-import whose deadline plan the circuit breaker holds for a
 * client fed by HMRC is recorded in the ledger under `import`, not under the
 * six-hourly check. HMRC's answers are written by the test; nothing reaches HMRC.
 */
describe('archived open periods come in as history (P5.5, OD-21 (b))', () => {
  afterEach(() => {
    clearDeadlineFactSources()
    clearHeldPlanRecorders()
  })

  it('are imported as open historic deadlines, held for later in the report and kept off the overdue insight', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    const archivedOpen = preview.bundle.periods.filter((p) => p.archived && p.status === 'open').map((p) => p.key).sort()
    expect(archivedOpen).toEqual(expect.arrayContaining(['CS-0004', 'RET-0003']))

    // The ordinary deadlines intent, flagged historic; every other deadline intent says 0.
    const intents = preview.projection.intents.filter((i) => i.table === 'deadlines')
    for (const key of archivedOpen) {
      expect(intents.find((i) => i.key === key)?.values).toMatchObject({ historic: 1, origin: 'imported', rule: 'workbook', status: 'open', done_at: null })
    }
    expect(intents.filter((i) => i.values.historic === 1).map((i) => i.key).sort()).toEqual(archivedOpen)

    // Held for later, not left out; and no rule finding for them.
    const line = preview.report.excluded.find((e) => e.what === 'Historic periods')!
    expect(line).toMatchObject({ count: archivedOpen.length })
    expect(line.reason).toContain('Imported as history on each client’s file, hidden from the worklist')
    expect(line.later).toBeTruthy()
    const held = preview.markdown.split('### Held for later')[1]?.split('### Left out')[0] ?? ''
    expect(held).toContain('**Historic periods**')
    const ruleFindings = preview.projection.findings.filter((f) => f.kind === 'due_date_differs_from_rule').map((f) => f.key)
    for (const key of archivedOpen) expect(ruleFindings).not.toContain(`due_rule:${key}`)

    // The overdue insight counts only live open periods, never the historic ones.
    const overdueWanted = preview.projection.periods.filter((p) => p.status === 'open' && !p.archived && p.dueDate < TODAY && preview.bundle.clients.some((c) => c.key === p.clientKey && !['former_client', 'ceased', 'dissolved'].includes(c.status) && c.companyStatus !== 'dissolved')).length
    const historicPast = preview.projection.periods.filter((p) => p.archived && p.status === 'open' && p.dueDate < TODAY).length
    expect(historicPast).toBeGreaterThan(0)
    expect(preview.report.insights.find((i) => i.title === 'Open deadlines already past their due date')?.count).toBe(overdueWanted)

    // Committed: in deadlines, open, historic, with no outcome.
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)
    const stored = db.prepare("SELECT d.status, d.origin, d.rule, d.done_at, d.historic FROM deadlines d JOIN clients c ON c.id = d.client_id WHERE d.historic = 1 ORDER BY d.id").all()
    expect(stored).toHaveLength(archivedOpen.length)
    for (const r of stored) expect(r).toEqual({ status: 'open', origin: 'imported', rule: 'workbook', done_at: null, historic: 1 })
    const ret = clientByLegacy(db, 'C0006')
    expect(count(db, 'deadlines', "client_id = ? AND kind = 'self_assessment' AND tax_year = '2023-24' AND historic = 1 AND origin = 'imported'", ret.id)).toBe(1)
    expect(count(db, 'data_issues', "kind = 'due_date_differs_from_rule' AND title LIKE '%2023%' AND client_id = ?", ret.id)).toBe(0)
  }, 60_000)
})

/**
 * 07 §24 item 12, C6.13 (DC-6), OD-41: an open imported row due more than
 * HISTORY_AFTER_DAYS (90) before the import day comes in as history; one due
 * within 90 days comes in open as today.
 */
describe('old open rows come in as history (P7.13, OD-41)', () => {
  it('imports an open row due more than 90 days before the import day as history, and one due within 90 days as live work', async () => {
    expect(HISTORY_AFTER_DAYS).toBe(90)
    const bundle = await masterWorkbook.extract(await fixtureFile(), { today: TODAY })
    const live = project(bundle, { today: TODAY, people: [] }).periods.find((p) => p.status === 'open' && !p.archived)!
    expect(live).toBeTruthy()
    const intentOn = (today: string) => {
      const projection = project(bundle, { today, people: [] })
      return { projection, intent: projection.intents.find((i) => i.table === 'deadlines' && i.key === live.key)! }
    }
    // Due exactly 90 days before the import day: open, live work, as today.
    const within = intentOn(addDays(live.dueDate, 90))
    expect(within.intent.values).toMatchObject({ status: 'open', historic: 0, origin: 'imported', done_at: null })
    expect(within.projection.periods.find((p) => p.key === live.key)?.archived).toBe(false)
    // Due 91 days before: history, still open with no outcome, counted under Historic periods.
    const past = intentOn(addDays(live.dueDate, 91))
    expect(past.intent.values).toMatchObject({ status: 'open', historic: 1, origin: 'imported', done_at: null })
    expect(past.projection.periods.find((p) => p.key === live.key)?.archived).toBe(true)
    expect(past.projection.excluded.find((e) => e.what === 'Historic periods')!.count).toBe((within.projection.excluded.find((e) => e.what === 'Historic periods')?.count ?? 0) + 1)
    // A filed or not-needed row is never made history by its age.
    const closed = project(bundle, { today: '2030-01-01', people: [] }).intents.filter((i) => i.table === 'deadlines' && i.values.status !== 'open')
    expect(closed.length).toBeGreaterThan(0)
    for (const i of closed) expect(i.values.historic).toBe(0)
  })

  it('commits an old open row as history and leaves a recent one on the worklist', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)
    const stored = db.prepare("SELECT due_date, historic FROM deadlines WHERE origin = 'imported' AND status = 'open'").all() as Array<{ due_date: string; historic: number }>
    const cutoff = addDays(TODAY, -HISTORY_AFTER_DAYS)
    const old = preview.projection.periods.filter((p) => p.status === 'open' && p.dueDate < cutoff)
    expect(old.length).toBeGreaterThan(0)
    for (const r of stored) if (r.due_date < cutoff) expect(r.historic, r.due_date).toBe(1)
    expect(stored.some((r) => r.due_date >= cutoff && r.historic === 0)).toBe(true)
  }, 60_000)
})

/**
 * C15.33 (P7.53), 07 §36.6: the engine matches a deadline by its natural key
 * whatever the row's origin, so a re-import whose workbook now gives the key
 * of a deadline added here by hand must leave that row as it was: no column
 * filled, no import link to it, and the workbook's row not imported beside it.
 */
describe('a re-import never merges into a manual deadline (P7.53)', () => {
  it('leaves a row added by hand on a key the workbook now gives as it is', async () => {
    const { db } = freshDb()
    const without = await fixtureFile('master-no-ac4.xlsx', withRows('Accounts', (rows) => rows.filter((r) => r[0] !== 'AC-0004')))
    const first = await previewImport(db, without, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, without, first.report.fingerprint, { today: TODAY }, NOW)
    const alder = Number(clientByLegacy(db, 'C0001').id)
    const onKey = "client_id = ? AND kind = 'accounts' AND period_end = '2025-03-31' AND source = ''"
    expect(count(db, 'deadlines', onKey, alder)).toBe(0)

    // Added here by hand, on the key the workbook's AC-0004 gives.
    const added = addDeadline(db, partner, { clientId: alder, kind: 'accounts', periodEnd: '2025-03-31', dueDate: '2026-01-30', why: 'Agreed with Companies House' }, NOW)
    const id = added.deadline.id
    const stored = () => db.prepare('SELECT * FROM deadlines WHERE id = ?').get(id) as Record<string, unknown>
    const before = stored()
    expect(before).toMatchObject({ origin: 'manual', due_date: '2026-01-30', status: 'open', done_on: null })
    // And an imported row overridden here (AC-0001), which keeps its import link.
    const imported = db.prepare("SELECT id FROM deadlines WHERE client_id = ? AND kind = 'accounts' AND period_end = '2026-03-31' AND origin = 'imported'").get(alder) as { id: number }
    editDeadline(db, partner, { id: imported.id, dueDate: '2027-01-29', why: 'Extension agreed with Companies House' }, NOW)
    const overrideOf = () => db.prepare('SELECT origin, rule, due_date, basis FROM deadlines WHERE id = ?').get(imported.id) as Record<string, unknown>
    const overridden = overrideOf()
    expect(overridden).toMatchObject({ origin: 'manual', due_date: '2027-01-29' })

    // The full workbook gives the key again: filed on 20 Nov 2025, due 31 Dec 2025.
    const full = await fixtureFile('master-full.xlsx')
    const again = await previewImport(db, full, { today: TODAY }, NOW)
    expect(again.report.conflicts.filter((c) => c.table === 'deadlines')).toEqual([])
    expect(again.report.warnings.filter((w) => /by hand/.test(w))).toEqual(['Skipped 1 × Deadlines: a deadline added or changed here by hand already holds its period, so it is kept as it is'])
    await commitPreviewed(db, partner, full, again.report.fingerprint, { today: TODAY }, NOW)

    const after = stored()
    expect({ origin: after.origin, rule: after.rule, due_date: after.due_date, basis: after.basis }).toEqual({ origin: before.origin, rule: before.rule, due_date: before.due_date, basis: before.basis })
    expect(after).toEqual(before)
    expect(count(db, 'import_links', "entity_table = 'deadlines' AND entity_id = ?", id)).toBe(0)
    expect(count(db, 'deadlines', onKey, alder)).toBe(1)
    expect(overrideOf()).toEqual(overridden)
  }, 60_000)
})

/**
 * C6.13 (P7.13a), 07 §24 item 12: rows imported before `historic` existed have
 * link snapshots without it. A re-import of the same workbook turns an old,
 * untouched open row into history; a row someone changed since keeps
 * historic = 0, and the workbook's 1 is listed under Kept as is.
 */
describe('a re-import fills a column the last import did not have (P7.13a)', () => {
  it('makes an untouched old open row history, and keeps a row changed here as it is', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const first = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, first.report.fingerprint, { today: TODAY }, NOW)
    const cutoff = addDays(TODAY, -HISTORY_AFTER_DAYS)
    const old = db
      .prepare(
        `SELECT d.id, l.external_key FROM deadlines d JOIN import_links l ON l.entity_table = 'deadlines' AND l.entity_id = d.id
         WHERE d.origin = 'imported' AND d.status = 'open' AND d.historic = 1 AND d.due_date < ? ORDER BY d.due_date, d.id`
      )
      .all(cutoff) as Array<{ id: number; external_key: string }>
    expect(old.length).toBeGreaterThan(1)
    // As the rows stood when imported before the column existed: historic at its default, and no historic in the snapshot.
    for (const r of old) {
      db.prepare('UPDATE deadlines SET historic = 0 WHERE id = ?').run(r.id)
      const link = db.prepare("SELECT snapshot_json FROM import_links WHERE entity_table = 'deadlines' AND external_key = ?").get(r.external_key) as { snapshot_json: string }
      const snap = JSON.parse(link.snapshot_json) as Record<string, unknown>
      delete snap.historic
      db.prepare("UPDATE import_links SET snapshot_json = ? WHERE entity_table = 'deadlines' AND external_key = ?").run(JSON.stringify(snap), r.external_key)
    }
    // A person changed one of them since its import.
    const [edited, ...untouched] = old
    db.prepare("UPDATE deadlines SET reference = 'Changed here', updated_at = ? WHERE id = ?").run(NOW.toISOString(), edited!.id)

    const again = await previewImport(db, file, { today: TODAY }, NOW)
    const kept = again.report.conflicts.filter((c) => c.table === 'deadlines' && c.column === 'historic')
    expect(kept.map((c) => [c.key, c.crm, c.source])).toEqual([[edited!.external_key, '0', '1']])
    await commitPreviewed(db, partner, file, again.report.fingerprint, { today: TODAY }, NOW)
    const historic = (id: number) => (db.prepare('SELECT historic FROM deadlines WHERE id = ?').get(id) as { historic: number }).historic
    for (const r of untouched) expect(historic(r.id), r.external_key).toBe(1)
    expect(historic(edited!.id)).toBe(0)
  }, 60_000)
})

describe('a plan held after an import', () => {
  afterEach(() => {
    clearDeadlineFactSources()
    clearHeldPlanRecorders()
  })

  it('is recorded in the ledger under the import trigger', async () => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const first = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, first.report.fingerprint, { today: TODAY }, NOW)
    const alder = Number(clientByLegacy(db, 'C0001').id)

    // HMRC's 2026 for Alder (stagger 1): its VAT ends with the quarter to 30 Sep 2026, so the later rows would go.
    registerHmrcDeadlineFacts({ packaged: true, pcName: () => 'OFFICE-PC', appVersion: () => '4.5.6' })
    setSetting(db, 'hmrc', 'environment', 'production')
    setSetting(db, 'hmrc', FACT_KEYS.feedsDeadlines, 'all')
    setSetting(db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(db, savedFeedEnvironment(db)))
    const at = NOW.toISOString()
    db.prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at)
       VALUES ('production', ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?, ?)`
    ).run(alder, vatFingerprint(VAT_ALDER), at, at, at)
    const obligation = db.prepare(
      `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES ('production', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    obligation.run(alder, '2026-04-01', '2026-06-30', '2026-08-07', 'fulfilled', '2026-08-01', '26A2', at, at)
    obligation.run(alder, '2026-07-01', '2026-09-30', '2026-11-07', 'open', null, '9999', at, at)
    const snap = db.prepare(
      `INSERT INTO hmrc_snapshots (environment, client_id, service, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, fetched_at, decided_at)
       VALUES ('production', ?, 'MTD-VAT', ?, ?, ?, ?, '{}', ?, 'vat-1.0/1', 'accepted', ?, ?)`
    )
    snap.run(alder, OBLIGATIONS_PATH, 'status=O', null, null, 'a'.repeat(64), at, at)
    snap.run(alder, OBLIGATIONS_PATH, 'from=2026-01-01&status=F&to=2026-12-31', '2026-01-01', '2026-12-31', 'b'.repeat(64), at, at)
    confirmHmrcIdentity(db, partner, { environment: 'production', clientId: alder, now: NOW })

    // The workbook changes Alder's record, so the re-import works its deadlines out again.
    const changed = await fixtureFile('master-held.xlsx', withRows('Clients', (rows) => rows.map((r) => (r[0] === 'C0001' && r[2] === 'Alder Bakeries Ltd' ? r.map((c, i) => (i === 8 ? 'Dormant' : c)) : r))))
    const second = await previewImport(db, changed, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, changed, second.report.fingerprint, { today: TODAY }, NOW)

    const runs = db.prepare('SELECT trigger_kind, outcome, held FROM hmrc_sync_runs ORDER BY id').all() as Array<{ trigger_kind: string; outcome: string; held: number }>
    expect(runs.length).toBe(1)
    expect(runs[0]).toMatchObject({ trigger_kind: 'import', outcome: 'held' })
    expect(runs[0]!.held).toBeGreaterThan(0)
    expect(db.prepare('SELECT client_id, outcome FROM hmrc_sync_client_results').all()).toEqual([{ client_id: alder, outcome: 'held' }])
  }, 60_000)
})

/**
 * P5.21 (07 §7.2, last bullet): an email address the first import held back
 * that the workbook has matched to a client since becomes, at the next
 * import, the contact the import makes of it; the held row is settled in the
 * same commit, its value deleted, and recorded once as the workbook's doing,
 * never with the address. A row a partner discarded first stays discarded.
 */
describe('a held email address a later import matches (P5.21)', () => {
  interface HeldEmail {
    id: number
    status: string
    payload_enc: string | null
    client_id: number | null
    contact_id: number | null
    resolved_at: string | null
    resolved_by: number | null
  }
  interface Attribution {
    actor_id: number | null
    entity: string
    entity_id: string | null
    client_id: number | null
    summary: string | null
    after_json: string | null
  }
  const MATCHED: Record<string, Array<string | null>> = {
    'EM-0003': ['EM-0003', 'someone@nowhere.example', 'Unknown person', 'Matched', 'C0001', 'Alder Bakeries Ltd', 'N', 'Add', 'Outlook', null],
    'EM-0004': ['EM-0004', 'another@nowhere.example', null, 'Matched', 'C0001', 'Alder Bakeries Ltd', 'N', 'Add', 'Outlook', null]
  }

  it('settles the held row with the contact the import made of it, in the same commit, recorded once by the workbook', async () => {
    const { db } = freshDb()
    const heldEmail = (emailId: string): HeldEmail =>
      db.prepare("SELECT id, status, payload_enc, client_id, contact_id, resolved_at, resolved_by FROM import_held_rows WHERE kind = 'email' AND source_id = ?").get(emailId) as HeldEmail
    const attributions = (): Attribution[] => db.prepare("SELECT actor_id, entity, entity_id, client_id, summary, after_json FROM audit_log WHERE action = 'import.attributeHeld' ORDER BY id").all() as Attribution[]
    const first = await fixtureFile()
    const preview = await previewImport(db, first, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, first, preview.report.fingerprint, { today: TODAY }, NOW)
    expect(heldEmail('EM-0003')).toMatchObject({ status: 'held', client_id: null, contact_id: null, resolved_at: null })
    expect(heldEmail('EM-0003').payload_enc).not.toBeNull()
    // A partner discards EM-0004 before the workbook matches it.
    discardHeld(db, partner, { ids: [heldEmail('EM-0004').id] }, NOW)
    expect(attributions()).toEqual([])

    // The workbook has since matched both addresses to Alder Bakeries Ltd.
    const later = new Date(NOW.getTime() + 60 * 60 * 1000)
    const matched = await fixtureFile('master-matched.xlsx', withRows('Email_Directory', (rows) => rows.map((r) => MATCHED[String(r[0])] ?? r)))
    const again = await previewImport(db, matched, { today: TODAY }, later)
    await commitPreviewed(db, partner, matched, again.report.fingerprint, { today: TODAY }, later)
    const alder = Number(clientByLegacy(db, 'C0001').id)
    const contactOf = (emailId: string): { id: number; client_id: number; email: string | null } =>
      db.prepare("SELECT c.id, c.client_id, c.email FROM import_links l JOIN client_contacts c ON c.id = l.entity_id WHERE l.entity_table = 'client_contacts' AND l.external_key = ?").get(emailId) as never
    const contact = contactOf('EM-0003')
    expect(contact).toEqual({ id: contact.id, client_id: alder, email: 'someone@nowhere.example' })
    const settled = heldEmail('EM-0003')
    expect(settled).toEqual({ id: settled.id, status: 'attributed', payload_enc: null, client_id: alder, contact_id: contact.id, resolved_at: later.toISOString(), resolved_by: partner.id })
    // The discarded row stays as the partner left it, though the import made a contact of its address too.
    expect(contactOf('EM-0004')).toMatchObject({ client_id: alder, email: 'another@nowhere.example' })
    expect(heldEmail('EM-0004')).toMatchObject({ status: 'discarded', payload_enc: null, client_id: null, contact_id: null, resolved_at: NOW.toISOString() })
    // The orphan login is not an email: nothing matched it, so it is still held.
    expect(count(db, 'import_held_rows', "kind = 'login' AND status = 'held'")).toBe(1)

    const [entry, ...more] = attributions()
    expect(more).toEqual([])
    expect(entry).toEqual({
      actor_id: partner.id,
      entity: 'import_held_row',
      entity_id: String(settled.id),
      client_id: alder,
      summary: expect.stringMatching(/^Attached the held email address from Email_Directory row \d+ \(EM-0003\) to Alder Bakeries Ltd\b.*, as the workbook now matches it$/),
      after_json: JSON.stringify({ status: 'attributed', client_id: alder, contact_id: contact.id, by: 'workbook' })
    })
    for (const text of [entry.summary, entry.after_json]) {
      expect(text ?? '').not.toContain('someone@nowhere.example')
      expect(text ?? '').not.toContain('Unknown person')
    }

    // A third import of the same workbook finds nothing more to settle.
    const third = await previewImport(db, matched, { today: TODAY }, later)
    await commitPreviewed(db, partner, matched, third.report.fingerprint, { today: TODAY }, later)
    expect(attributions()).toHaveLength(1)
    expect(heldEmail('EM-0003')).toEqual(settled)
  }, 60_000)
})

/**
 * P5.22 (07 §8 (2)): the fixture's orphan Credentials row (CRED-0005, whose
 * CLIENT_ID C0099 joins no client) is held as a login with no password, and
 * the passwords loader leaves it out. Once a partner attaches it to a client,
 * the loader matches its CRED_ID to that client: it is not unmatched, the
 * vault's preview gives it an outcome like any other row, and its password is
 * the workbook's, read when the loader reads the sheet, never one the
 * database kept.
 */
describe('an orphan login attached to a client (P5.22)', () => {
  const imported = async (): Promise<{ db: ReturnType<typeof freshDb>['db']; file: Awaited<ReturnType<typeof fixtureFile>>; heldId: number }> => {
    const { db } = freshDb()
    const file = await fixtureFile()
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)
    const held = db.prepare("SELECT id FROM import_held_rows WHERE kind = 'login' AND source_id = 'CRED-0005'").get() as { id: number }
    return { db, file, heldId: held.id }
  }

  it('is matched to that client by its CRED_ID the next time the passwords are read, with the workbook’s password', async () => {
    const { db, file, heldId } = await imported()
    // Held, not attached: the loader's rows are the four that join a client, and nothing is unmatched.
    const before = await workbookLogins(db, file, { today: TODAY }, NOW)
    expect(before.rows.map((r) => r.credId)).toEqual(['CRED-0001', 'CRED-0002', 'CRED-0003', 'CRED-0004'])
    expect(before.unmatched).toEqual([])

    const ann = Number(clientByLegacy(db, 'C0002').id)
    attributeHeld(db, partner, { id: heldId, clientId: ann }, NOW)
    // The database never had the password: the held row kept none, and attaching it deleted the rest of its value.
    expect(db.prepare('SELECT status, client_id, payload_enc FROM import_held_rows WHERE id = ?').get(heldId)).toEqual({ status: 'attributed', client_id: ann, payload_enc: null })
    expect(JSON.stringify(db.prepare('SELECT * FROM import_held_rows').all())).not.toContain('made-up-')

    const after = await workbookLogins(db, file, { today: TODAY }, NOW)
    expect(after.unmatched).toEqual([])
    expect(after.rows.map((r) => [r.credId, r.clientId !== null])).toEqual([
      ['CRED-0001', true],
      ['CRED-0002', true],
      ['CRED-0003', true],
      ['CRED-0004', true],
      ['CRED-0005', true]
    ])
    // The workbook's row as the loader reads it now: its CLIENT_ID as written, matched by its CRED_ID.
    expect(after.rows.find((r) => r.credId === 'CRED-0005')).toEqual({
      credId: 'CRED-0005',
      clientId: ann,
      clientRef: 'C0099',
      platform: 'HMRC Government Gateway',
      loginId: 'orphan',
      password: 'made-up-orphan-password',
      lastVerified: null,
      notes: 'Orphan row'
    })

    // The vault's preview gives it an outcome like any other row: waiting for the client's permission, not "No client matched".
    await setUpVault(db, partner, { passphrase: 'a made-up vault passphrase', confirm: 'a made-up vault passphrase' }, NOW)
    setGovernmentSignIn(db, partner, { allowed: true }, NOW)
    const waiting = previewWorkbookLogins(db, manager, { sha256: file.sha256, rows: after.rows }, NOW)
    expect(waiting.rows.find((r) => r.credId === 'CRED-0005')).toMatchObject({ client: { id: ann }, clientRef: 'C0099', outcome: 'needs_permission' })
    expect(waiting.counts.unknown_client).toBe(0)
    expect(JSON.stringify(waiting)).not.toContain('made-up-')
    recordConsents(db, partner, { clientIds: [ann], givenOn: TODAY, method: 'signed_agreement' }, NOW)
    const ready = previewWorkbookLogins(db, manager, { sha256: file.sha256, rows: after.rows }, NOW)
    expect(ready.rows.find((r) => r.credId === 'CRED-0005')?.outcome).toBe('load')
    loadWorkbookLogins(db, manager, { sha256: file.sha256, rows: after.rows }, ready.fingerprint, NOW)
    expect(db.prepare("SELECT client_id, platform, login_id FROM credential_vault WHERE login_id = 'orphan'").all()).toEqual([{ client_id: ann, platform: 'HMRC Government Gateway', login_id: 'orphan' }])
    expect(JSON.stringify(db.prepare('SELECT * FROM credential_secrets').all())).not.toContain('made-up-')
  }, 60_000)

  it('stays out of the loader once discarded: the row is still in the workbook, but the practice decided against it', async () => {
    const { db, file, heldId } = await imported()
    discardHeld(db, partner, { ids: [heldId] }, NOW)
    const { rows, unmatched } = await workbookLogins(db, file, { today: TODAY }, NOW)
    expect(rows.map((r) => r.credId)).toEqual(['CRED-0001', 'CRED-0002', 'CRED-0003', 'CRED-0004'])
    expect(unmatched).toEqual([])
  }, 60_000)

  it('the loader’s read of the sheet changes nothing an import sees', async () => {
    const file = await fixtureFile()
    const imports = await masterWorkbook.extract(file, { today: TODAY })
    const loaderRead: ExtractOptions = { today: TODAY, withOrphanLogins: true }
    const loader = await masterWorkbook.extract(file, loaderRead)
    expect(loader.excluded).toEqual(imports.excluded)
    expect(loader.heldLogins).toEqual(imports.heldLogins)
    expect(loader.findings).toEqual(imports.findings)
    // Only the loader's rows gain the orphan, password and all, in sheet order (CRED-0005 is the last row).
    expect(imports.logins.map((l) => l.credId)).not.toContain('CRED-0005')
    expect(loader.logins.slice(0, imports.logins.length)).toEqual(imports.logins)
    expect(loader.logins.slice(imports.logins.length)).toMatchObject([{ credId: 'CRED-0005', clientId: null, clientRef: 'C0099', password: 'made-up-orphan-password' }])
  })
})

/**
 * P7.19 (C6.19; 07 §23.2, §24, §34 Stage 2; DC-1 to DC-5; GAP-19): a workbook
 * last kept up in June 2025, imported on 10 Dec 2026. None of its VAT period
 * ends is within the last 15 months, so only the corrections of P7.1–P7.5
 * give each VAT client its stagger and the service, and the rules then make
 * the current and next VAT periods the workbook never had.
 */
describe('a stale workbook imported at a later today', () => {
  const STALE_NOW = new Date(`${STALE_TODAY}T10:00:00.000Z`)

  it('gives each VAT client a stagger and the service, and the rules its current and next periods', async () => {
    const { db } = freshDb()
    const file = await fixtureFile('stale.xlsx', staleFixtureSheets())
    const preview = await previewImport(db, file, { today: STALE_TODAY }, STALE_NOW)
    expect(preview.report.issues.byKind).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'service_from_evidence', count: 2, examples: ['S0002: The VAT service was switched on from a VAT number on the VAT sheet', 'S0003: The VAT service was switched on from an open VAT return on the calendar'] }),
        expect.objectContaining({ kind: 'vat_stagger_unreadable', count: 1, examples: [expect.stringMatching(/^S0003: The VAT periods “TBC” can’t be read as a stagger; the VAT period ends \(28 Feb 2025, 31 May 2025\) show stagger 3/)] })
      ])
    )
    expect(preview.report.issues.byKind.some((k) => k.kind === 'vat_stagger_conflict')).toBe(false)
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: STALE_TODAY }, STALE_NOW)

    // Spruce from its period ends (P7.2), Larch from its calendar-order text (P7.1), Willow from a filed and an open period (P7.2).
    const expected: Array<[legacy: string, stagger: string, current: [end: string, due: string], next: [end: string, due: string]]> = [
      ['S0001', '1', ['2026-12-31', '2027-02-07'], ['2027-03-31', '2027-05-07']],
      ['S0002', '2', ['2027-01-31', '2027-03-07'], ['2027-04-30', '2027-06-07']],
      ['S0003', '3', ['2027-02-28', '2027-04-07'], ['2027-05-31', '2027-07-07']]
    ]
    for (const [legacy, stagger, current, next] of expected) {
      const client = clientByLegacy(db, legacy)
      expect(client.vat_stagger, legacy).toBe(stagger)
      // The service: ticked for Spruce, from a VAT number for Larch, from an open calendar return for Willow (P7.3).
      expect(db.prepare("SELECT active FROM client_services WHERE client_id = ? AND service = 'vat'").get(client.id), legacy).toEqual({ active: 1 })
      const vat = db.prepare("SELECT period_end, due_date, status, origin FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end").all(client.id) as Array<{ period_end: string; due_date: string; status: string; origin: string }>
      for (const [end, due] of [current, next]) {
        expect(vat.filter((row) => row.period_end === end), `${legacy} ${end}`).toEqual([{ period_end: end, due_date: due, status: 'open', origin: 'generated' }])
      }
      // Nothing the rules made duplicates a period the workbook had.
      expect(new Set(vat.map((row) => row.period_end)).size, legacy).toBe(vat.length)
    }
    expect(clientByLegacy(db, 'S0002').vat_number).toBe(`GB${VAT_LARCH}`)
    // The workbook's own periods are kept: Willow's open return from May 2025 stays open, as history since it was due
    // more than 90 days before the import (P7.13); the quarters after it are kept as history (P7.12).
    expect(db.prepare("SELECT period_end, status, origin FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end < '2026-01-01' AND origin = 'imported' ORDER BY period_end").all(clientByLegacy(db, 'S0003').id)).toEqual([
      { period_end: '2025-02-28', status: 'filed', origin: 'imported' },
      { period_end: '2025-05-31', status: 'open', origin: 'imported' }
    ])
    // Each VAT client's current period shows in the practice's open deadlines.
    const open = openDeadlines(db, partner, { includeOverdue: true, now: STALE_NOW })
    for (const [legacy, , current] of expected) {
      expect(open.some((row) => row.client.id === clientByLegacy(db, legacy).id && row.kind === 'vat_return' && row.periodEnd === current[0]), legacy).toBe(true)
    }
  }, 60_000)

  it('fills the gap since the workbook as history at the import commit: a workbook to 30 Jun 2025 imported on 31 Oct 2026 (P7.12, C6.12, DC-5)', async () => {
    const { db } = freshDb()
    const today = '2026-10-31'
    const now = new Date(`${today}T10:00:00.000Z`)
    const file = await fixtureFile('stale.xlsx', staleFixtureSheets())
    const preview = await previewImport(db, file, { today }, now)
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today }, now)
    const vat = (legacy: string): Array<[end: string, due: string, status: string, historic: number, origin: string]> =>
      (
        db.prepare("SELECT period_end, due_date, status, historic, origin FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end < '2026-10-01' ORDER BY period_end").all(clientByLegacy(db, legacy).id) as Array<{
          period_end: string
          due_date: string
          status: string
          historic: number
          origin: string
        }>
      ).map((r) => [r.period_end, r.due_date, r.status, r.historic, r.origin])
    // Spruce's last quarter in the workbook ends 30 Jun 2025: the quarters from Sep 2025 to Jun 2026, due before the 31-day
    // window, are kept as history; the quarter to 30 Sep 2026, due 7 Nov 2026, is live work.
    expect(vat('S0001')).toEqual([
      ['2025-03-31', '2025-05-07', 'filed', 0, 'imported'],
      ['2025-06-30', '2025-08-07', 'filed', 0, 'imported'],
      ['2025-09-30', '2025-11-07', 'open', 1, 'generated'],
      ['2025-12-31', '2026-02-07', 'open', 1, 'generated'],
      ['2026-03-31', '2026-05-07', 'open', 1, 'generated'],
      ['2026-06-30', '2026-08-07', 'open', 1, 'generated'],
      ['2026-09-30', '2026-11-07', 'open', 0, 'generated']
    ])
    // Willow's open return to 31 May 2025, due more than 90 days before the import day, comes in as history (P7.13, OD-41);
    // after it, Aug 2025 to May 2026 are history, Aug 2026 (due 7 Oct) live.
    expect(vat('S0003').map(([end, , status, historic, origin]) => [end, status, historic, origin])).toEqual([
      ['2025-02-28', 'filed', 0, 'imported'],
      ['2025-05-31', 'open', 1, 'imported'],
      ['2025-08-31', 'open', 1, 'generated'],
      ['2025-11-30', 'open', 1, 'generated'],
      ['2026-02-28', 'open', 1, 'generated'],
      ['2026-05-31', 'open', 1, 'generated'],
      ['2026-08-31', 'open', 0, 'generated']
    ])
    // Larch has no VAT period in the workbook, so nothing to fill.
    expect(vat('S0002').some(([, , , historic]) => historic === 1)).toBe(false)
    const spruce = Number(clientByLegacy(db, 'S0001').id)
    const history = db.prepare('SELECT id, basis FROM deadlines WHERE client_id = ? AND historic = 1 ORDER BY period_end').all(spruce) as Array<{ id: number; basis: string }>
    expect(new Set(history.map((r) => r.basis))).toEqual(new Set(['Not in the workbook; outcome unknown']))
    // Visible on the client file, and in no open list.
    expect(clientDeadlines(db, partner, spruce, now).historic.map((r) => r.id)).toEqual(history.map((r) => r.id))
    const ids = new Set(history.map((r) => r.id))
    expect(openDeadlines(db, partner, { includeOverdue: true, now }).some((r) => ids.has(r.id))).toBe(false)
    // A second run, the deadline check's or a re-import's, creates nothing more.
    const rows = (): number => count(db, 'deadlines')
    const before = rows()
    expect(regenerateAllDeadlines(db, { actor: partner, now, trigger: 'six_hourly_check' })).toMatchObject({ added: 0, removed: 0, updated: 0 })
    const again = await previewImport(db, file, { today }, now)
    await commitPreviewed(db, partner, file, again.report.fingerprint, { today }, now)
    expect(rows()).toBe(before)
  }, 60_000)

  it('fills the gap from the deadline check when the import left it: an imported quarter with no history after it', async () => {
    const { db } = freshDb()
    const today = '2026-10-31'
    const now = new Date(`${today}T10:00:00.000Z`)
    const file = await fixtureFile('stale.xlsx', staleFixtureSheets())
    const preview = await previewImport(db, file, { today }, now)
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today }, now)
    const spruce = Number(clientByLegacy(db, 'S0001').id)
    // Take the history away, as a database from before P7.12 has none, and let the deadline check run.
    db.prepare('DELETE FROM deadlines WHERE client_id = ? AND historic = 1').run(spruce)
    regenerateAllDeadlines(db, { actor: null, now })
    expect(db.prepare("SELECT period_end FROM deadlines WHERE client_id = ? AND historic = 1 ORDER BY period_end").all(spruce)).toEqual([
      { period_end: '2025-09-30' },
      { period_end: '2025-12-31' },
      { period_end: '2026-03-31' },
      { period_end: '2026-06-30' }
    ])
  }, 60_000)
})

/**
 * 07 §9 row 5 (P5.37a): a choose-a-value finding carries its two values in
 * data_issues.params_json, so the register can apply the other in one step.
 */
describe('a choose-a-value finding carries both values (P5.37a)', () => {
  afterEach(() => {
    clearDeadlineFactSources()
    clearHeldPlanRecorders()
  })

  it('a due date the rule disagrees with: the workbook’s date and the rule’s, read back from the register', async () => {
    const { db } = freshDb()
    const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`)
    // Rowan Fields (C0006): the calendar's 2025-26 return due 15 Jan 2027, where the statutory rule gives 31 Jan 2027.
    const sheets = withRows('Deadline_Calendar', (rows) => rows.map((r) => (r[0] === 'DL-0009' ? [...r.slice(0, 4), day('2027-01-15'), ...r.slice(5)] : r)))
    const file = await fixtureFile('due-rule-params.xlsx', sheets)
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)
    const row = db.prepare("SELECT kind, client_id, params_json FROM data_issues WHERE dedupe_key = 'import:due_rule:DL-0009'").get() as { kind: string; client_id: number; params_json: string | null }
    expect(row).toMatchObject({ kind: 'due_date_differs_from_rule', client_id: clientByLegacy(db, 'C0006').id })
    expect(JSON.parse(row.params_json!)).toEqual({ workbook: '2027-01-15', rule: '2027-01-31' })
    // No other kind of issue carries any.
    expect(count(db, 'data_issues', "params_json IS NOT NULL AND kind NOT IN ('due_date_differs_from_rule', 'conflicting_value')")).toBe(0)
  }, 60_000)

  it('two values for one field: the table and column, and the value kept and the other as the column holds them; none for a sealed value', async () => {
    const bundle = await masterWorkbook.extract(await fixtureFile(), { today: TODAY })
    const otherUtr = makeUtr('111222333')
    const base = { severity: 'warning' as const, kind: 'conflicting_value', title: 'Two different values for one field', detail: 'Confirm which is right.', status: 'open' as const, resolvedAt: null, waivedReason: null }
    bundle.findings.push(
      { ...base, key: 'choice:ct_utr', source: { sheet: 'Corporation_Tax', row: 3, id: 'CT-0002' }, clientKey: 'C0001', entity: 'deadline', field: 'CT_UTR', choice: { of: 'value', record: 'client', field: 'ctUtr', kept: UTR_ALDER, other: `${otherUtr.slice(0, 5)} ${otherUtr.slice(5)}` } },
      { ...base, key: 'choice:ao', source: { sheet: 'Payroll_PAYE', row: 3, id: 'PAY-0002' }, clientKey: 'C0001', entity: 'payroll_scheme', field: 'ACCOUNTS_OFFICE_REF', choice: { of: 'value', record: 'payroll_scheme', field: 'accountsOfficeRef', kept: '123PA00123456', other: '123pa 0065 4321' } },
      { ...base, key: 'choice:code', source: { sheet: 'Confirmation_Statement', row: 2, id: 'CS-0001' }, clientKey: 'C0001', entity: 'client_contact', field: 'PERSONAL_CODE', choice: { of: 'value', record: 'contact', field: 'personalCode', kept: 'Q7R-K2LM-9XZ4', other: 'Q7R-K2LM-0000' } },
      { ...base, key: 'choice:nino', source: { sheet: 'Self_Assessment', row: 2, id: 'SA-0001' }, clientKey: 'C0002', entity: 'client', field: 'NINO', choice: { of: 'value', record: 'client', field: 'nino', kept: 'AB123456C', other: 'AB654321C' } }
    )
    const intents = project(bundle, { today: TODAY, people: [] }).intents
    const params = (key: string): unknown => {
      const raw = intents.find((i) => i.table === 'data_issues' && i.key === key)?.values.params_json
      return typeof raw === 'string' ? JSON.parse(raw) : raw
    }
    expect(params('choice:ct_utr')).toEqual({ table: 'clients', column: 'ct_utr', kept: UTR_ALDER, other: otherUtr })
    expect(params('choice:ao')).toEqual({ table: 'payroll_schemes', column: 'accounts_office_ref', kept: '123PA00123456', other: '123PA00654321' })
    expect(params('choice:code')).toEqual({ table: 'client_contacts', column: 'ch_personal_code', kept: 'Q7R-K2LM-9XZ4', other: 'Q7R-K2LM-0000' })
    // A sealed value is never written in clear: the issue offers no one-click fix.
    expect(params('choice:nino')).toBeNull()
    // Every data issue intent names the column, so the engine's schema-drift guard checks it.
    expect(intents.filter((i) => i.table === 'data_issues').every((i) => 'params_json' in i.values)).toBe(true)
  })
})

/**
 * 07 §9 row 5 (P5.37aa): the master workbook's conflicting-value findings
 * name the value kept and the one set aside, and a commit writes them to the
 * issue's params_json (none for a sealed value).
 */
describe('the workbook’s conflicting-value findings name both values (P5.37aa)', () => {
  afterEach(() => {
    clearDeadlineFactSources()
    clearHeldPlanRecorders()
  })

  const otherUtr = makeUtr('111222333')
  /** The fixture with several sheets' rows changed. */
  const changed = (edits: Record<string, (rows: Sheet['rows']) => Sheet['rows']>): Sheet[] => fixtureSheets().map((s) => (edits[s.name] ? { ...s, rows: edits[s.name](s.rows) } : s))
  /** Alder Bakery (C0001): CT-0002 gives a second, valid Corporation Tax UTR. */
  const secondCtUtr = (rows: Sheet['rows']): Sheet['rows'] => rows.map((r) => (r[0] === 'CT-0002' ? [r[0], r[1], otherUtr, ...r.slice(3)] : r))

  it('a client reference read twice, a director’s personal code and a PAYE scheme’s Accounts Office reference carry the value kept and the one set aside', async () => {
    const sheets = changed({
      Corporation_Tax: secondCtUtr,
      // Tom Alder's second personal code, on a row of its own.
      Confirmation_Statement: (rows) => [...rows, ['CS-0005', 'C0001', null, null, null, 'Not started', 'Q7R-K2LM-0000', 'Tom Alder', 'CH', null]],
      // The 2026/27 row gives Alder's scheme a second Accounts Office reference.
      Payroll_PAYE: (rows) => rows.map((r) => (r[0] === 'PAY-0002' ? [...r.slice(0, 4), '123pa 0065 4321', ...r.slice(5)] : r))
    })
    const bundle = await masterWorkbook.extract(await fixtureFile('conflicting-values.xlsx', sheets), { today: TODAY })
    const choice = (key: string): unknown => bundle.findings.find((f) => f.key === key)?.choice
    expect(choice('conflicting_value:Corporation_Tax:CT-0002:CT_UTR')).toEqual({ of: 'value', record: 'client', field: 'ctUtr', kept: UTR_ALDER, other: otherUtr })
    expect(choice('conflicting_value:Confirmation_Statement:CS-0005:PERSONAL_CODE')).toEqual({ of: 'value', record: 'contact', field: 'personalCode', kept: 'Q7RK2LM9XZ4', other: 'Q7RK2LM0000' })
    expect(choice('conflicting_value:Payroll_PAYE:PAY-0002:ACCOUNTS_OFFICE_REF')).toEqual({ of: 'value', record: 'payroll_scheme', field: 'accountsOfficeRef', kept: '123PA00123456', other: '123PA00654321' })
    // `kept` is the value the bundle carries.
    expect(bundle.clients.find((c) => c.key === 'C0001')?.ctUtr).toBe(UTR_ALDER)
    expect(bundle.contacts.find((c) => c.clientKey === 'C0001' && c.name === 'Tom Alder')?.personalCode).toBe('Q7RK2LM9XZ4')
    expect(bundle.payrollSchemes.find((s) => s.clientKey === 'C0001')?.accountsOfficeRef).toBe('123PA00123456')
    // No other finding offers a value to choose.
    expect(bundle.findings.filter((f) => f.choice && f.kind !== 'conflicting_value')).toEqual([])
  })

  it('after a commit, two Corporation Tax UTRs leave the issue both values, and two NINOs leave none in clear', async () => {
    const { db } = freshDb()
    const sheets = changed({
      Corporation_Tax: secondCtUtr,
      // A second Self Assessment row for Ann Alder (C0002) with another NINO.
      Self_Assessment: (rows) => [...rows, ['SA-0003', 'C0002', UTR_ANN, 'AB654321C', null, null, null, null, null, 'Registered', null, null, null, 'HMRC', null]]
    })
    const file = await fixtureFile('conflicting-values-commit.xlsx', sheets)
    const preview = await previewImport(db, file, { today: TODAY }, NOW)
    await commitPreviewed(db, partner, file, preview.report.fingerprint, { today: TODAY }, NOW)
    const issue = (key: string): Record<string, unknown> => db.prepare('SELECT * FROM data_issues WHERE dedupe_key = ?').get(`import:${key}`) as Record<string, unknown>
    const ct = issue('conflicting_value:Corporation_Tax:CT-0002:CT_UTR')
    expect(ct).toMatchObject({ kind: 'conflicting_value', client_id: clientByLegacy(db, 'C0001').id, field: 'CT_UTR' })
    expect(JSON.parse(ct.params_json as string)).toEqual({ table: 'clients', column: 'ct_utr', kept: UTR_ALDER, other: otherUtr })
    // The value kept is the one on the client.
    expect(clientByLegacy(db, 'C0001').ct_utr).toBe(UTR_ALDER)
    // A sealed value is never written in clear: the issue offers no one-click fix.
    const ni = issue('conflicting_value:Self_Assessment:SA-0003:NINO')
    expect(ni).toMatchObject({ kind: 'conflicting_value', client_id: clientByLegacy(db, 'C0002').id, field: 'NINO', params_json: null })
    expect(JSON.stringify(ni)).not.toContain('AB654321C')
    expect(JSON.stringify(ni)).not.toContain('AB123456C')
  }, 60_000)
})

describe('the Mac’s timing line for the workbook read (P9.75a)', () => {
  /** A logged line without its time: 'INFO [scope] message'. */
  const untimed = (lines: string[]): string[] => lines.map((l) => l.slice(l.indexOf(' ') + 1))

  it('on a Mac, logs how many sheets were read and how long it took, and reads the same workbook', async () => {
    const file = await fixtureFile()
    const log = createMemoryLogger()
    const mac = await readWorkbook(file, { log, platform: 'darwin' })
    const sheets = fixtureSheets().length
    expect(mac.worksheets).toHaveLength(sheets)
    expect(untimed(log.lines)).toHaveLength(1)
    expect(untimed(log.lines)[0]).toMatch(new RegExp(`^INFO timing: workbook read ${sheets} sheets in \\d+\\.\\d s$`))
    const windows = await readWorkbook(file, { log: createMemoryLogger(), platform: 'win32' })
    expect(windows.worksheets.map((s) => [s.name, s.rowCount])).toEqual(mac.worksheets.map((s) => [s.name, s.rowCount]))
  })

  it('on Windows (and Linux) writes no line, and a changed file is refused with no line on a Mac either', async () => {
    const file = await fixtureFile()
    for (const platform of ['win32', 'linux'] as const) {
      const log = createMemoryLogger()
      await readWorkbook(file, { log, platform })
      expect(log.lines).toEqual([])
    }
    const mac = createMemoryLogger()
    await expect(readWorkbook({ ...file, sha256: '0'.repeat(64) }, { log: mac, platform: 'darwin' })).rejects.toBeInstanceOf(WorkbookChangedError)
    expect(mac.lines).toEqual([])
  })

  it('words the line with thousands marked, one decimal place, and one sheet as one', () => {
    expect(workbookTimingLine(16, '1.3')).toBe('timing: workbook read 16 sheets in 1.3 s')
    expect(workbookTimingLine(1, '0.0')).toBe('timing: workbook read 1 sheet in 0.0 s')
    expect(workbookTimingLine(1234, '4.2')).toBe('timing: workbook read 1,234 sheets in 4.2 s')
  })
})

describe('Mac workbooks: 1904 dates, Excel’s lock files and Numbers files (P9.75b)', () => {
  /** The fabricated workbook saved again in the 1904 date system, as Excel on a Mac can save one. */
  async function savedIn1904(file: SourceFile, name: string): Promise<SourceFile> {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(file.path)
    wb.properties.date1904 = true
    const path = join(tempDir(), name)
    await wb.xlsx.writeFile(path)
    return describeFile(path)
  }

  it('reads the same dates from a 1904 workbook’s date cells as from its 1900 twin, on every system', async () => {
    const twin = await fixtureFile('twin-1900.xlsx')
    const mac = await savedIn1904(twin, 'twin-1904.xlsx')
    expect((await readWorkbook(twin)).properties.date1904).toBeFalsy()
    expect((await readWorkbook(mac)).properties.date1904).toBe(true)
    forgetWorkbook()
    const from1900 = await masterWorkbook.extract(twin, { today: TODAY })
    forgetWorkbook()
    const from1904 = await masterWorkbook.extract(mac, { today: TODAY })
    forgetWorkbook()
    expect(from1900.clients.find((c) => c.key === 'C0001')?.yearEnd).toBe('2026-03-31')
    expect({ ...from1904, file: null }).toEqual({ ...from1900, file: null })
  })

  it('still reads a bare day number in a 1904 workbook in the 1900 system, as today: four years and a day early (OD-143)', async () => {
    const wb = new ExcelJS.Workbook()
    wb.properties.date1904 = true
    const ws = wb.addWorksheet('Dates')
    ws.addRow(['KEY', 'DATE_CELL', 'BARE_NUMBER'])
    // 44650 is 31 March 2026 in the 1904 system, and 30 March 2022 in the 1900 system.
    ws.addRow(['K1', new Date(Date.UTC(2026, 2, 31)), 44650]).getCell(2).numFmt = 'dd/mm/yyyy'
    const path = join(tempDir(), 'bare-day-number-1904.xlsx')
    await wb.xlsx.writeFile(path)
    const values = readSheet(await readWorkbook(await describeFile(path)), 'Dates', 'KEY')!.records[0].values
    expect(isoDate(values.DATE_CELL)).toEqual({ value: '2026-03-31', problem: null })
    expect(values.BARE_NUMBER).toBe(44650)
    expect(isoDate(values.BARE_NUMBER)).toEqual({ value: '2022-03-30', problem: null })
  })

  /** The open window's options before P9.75b, as Windows keeps them. */
  const TODAYS_OPTIONS = {
    title: 'Choose the master workbook to import into AETERNA CRM',
    buttonLabel: 'Choose workbook',
    properties: ['openFile'],
    filters: [
      { name: 'Excel workbooks', extensions: ['xlsx'] },
      { name: 'All files', extensions: ['*'] }
    ]
  }

  it('on a Mac refuses Excel’s lock file and a Numbers file in plain words, and the open window says what to choose', () => {
    expect(macWorkbookRefusal('/Users/made-up/Documents/~$master.xlsx', 'darwin')).toBe('That is Excel’s lock file; choose the workbook itself.')
    expect(macWorkbookRefusal('/Users/made-up/Documents/master.numbers', 'darwin')).toBe(NUMBERS_FILE_REFUSED)
    expect(macWorkbookRefusal('/Users/made-up/Documents/Master.NUMBERS', 'darwin')).toBe(NUMBERS_FILE_REFUSED)
    expect(NUMBERS_FILE_REFUSED).toContain('Export it from Numbers as an Excel workbook first')
    expect(LOCK_FILE_REFUSED).toBe('That is Excel’s lock file; choose the workbook itself.')
    for (const fine of ['/Users/made-up/Documents/master.xlsx', '/Users/made-up/Documents/a~$b.xlsx', '/Users/made-up/numbers/master.xlsx']) expect(macWorkbookRefusal(fine, 'darwin')).toBeNull()
    expect(workbookDialogOptions('darwin')).toEqual({ ...TODAYS_OPTIONS, message: MAC_WORKBOOK_MESSAGE })
  })

  it('on Windows (and Linux) the open window’s options are today’s, and no file is refused', () => {
    for (const platform of ['win32', 'linux'] as const) {
      expect(workbookDialogOptions(platform)).toEqual(TODAYS_OPTIONS)
      for (const path of ['C:\\Users\\made-up\\~$master.xlsx', '~$master.xlsx', 'C:\\Users\\made-up\\master.numbers', 'master.numbers']) expect(macWorkbookRefusal(path, platform)).toBeNull()
    }
  })

  describe('through Electron’s open window', () => {
    const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
    const scripted = process.env.AETERNA_IMPORT_WORKBOOK
    afterEach(() => {
      Object.defineProperty(process, 'platform', realPlatform)
      if (scripted === undefined) delete process.env.AETERNA_IMPORT_WORKBOOK
      else process.env.AETERNA_IMPORT_WORKBOOK = scripted
      vi.doUnmock('electron')
      vi.doUnmock('@main/app/window')
    })

    /** Runs chooseWorkbook on `platform` with the window choosing `path`; gives what it returned or threw, and the options it opened with. */
    async function choose(platform: NodeJS.Platform, path: string): Promise<{ result: string | null | Error; opened: unknown[] }> {
      delete process.env.AETERNA_IMPORT_WORKBOOK
      Object.defineProperty(process, 'platform', { ...realPlatform, value: platform })
      const opened: unknown[] = []
      vi.doMock('electron', () => ({
        app: {},
        dialog: { showOpenDialog: async (...args: unknown[]) => (opened.push(...args), { canceled: false, filePaths: [path] }) }
      }))
      vi.doMock('@main/app/window', () => ({ getMainWindow: () => null }))
      const result = await electronImportPlatform.chooseWorkbook().catch((err: Error) => err)
      return { result, opened }
    }

    it('on a Mac, refuses the lock file and the Numbers file as a person can fix, and passes a workbook through', async () => {
      const lock = await choose('darwin', '/Users/made-up/Documents/~$master.xlsx')
      expect(lock.result).toBeInstanceOf(UserFacingError)
      expect(lock.result).toMatchObject({ code: 'invalid', message: LOCK_FILE_REFUSED })
      expect(lock.opened).toEqual([{ ...TODAYS_OPTIONS, message: MAC_WORKBOOK_MESSAGE }])
      expect((await choose('darwin', '/Users/made-up/Documents/master.numbers')).result).toMatchObject({ code: 'invalid', message: NUMBERS_FILE_REFUSED })
      expect((await choose('darwin', '/Users/made-up/Documents/master.xlsx')).result).toBe('/Users/made-up/Documents/master.xlsx')
    })

    it('on Windows, opens with today’s options and gives back whatever was chosen, as today', async () => {
      const lock = await choose('win32', 'C:\\Users\\made-up\\~$master.xlsx')
      expect(lock).toEqual({ result: 'C:\\Users\\made-up\\~$master.xlsx', opened: [TODAYS_OPTIONS] })
      expect((await choose('win32', 'C:\\Users\\made-up\\master.numbers')).result).toBe('C:\\Users\\made-up\\master.numbers')
    })
  })
})
