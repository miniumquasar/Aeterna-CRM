import { describe, expect, it } from 'vitest'
import { freshDb } from '../import/helpers'
import {
  clientSheet,
  deleteClientIdentifier,
  deletePractice,
  findReferences,
  listPractice,
  saveAuthorisation,
  saveClientIdentifier,
  savePractice,
  waitingAuthorisations,
  type Actor
} from '../../src/main/references/service'

const partner: Actor = { id: 1, name: 'Partner P', role: 'partner' }
const staffA: Actor = { id: 3, name: 'Staff A', role: 'staff' }
const TODAY = '2026-10-05'

function setup() {
  const db = freshDb()
  db.exec(`INSERT INTO clients (ref, client_name, client_category, status, assigned_to, utr, vat_no, reg_no, ct_ref, auth_code, nino) VALUES
    ('C1', 'Alpha Trading Ltd', 'company', 'Active', 'Staff B', NULL, 'GB 123 4567 82', '01234567', '1234567802', 'A1B2C3', NULL),
    ('I1', 'Ms Example', 'individual', 'Active', 'Staff A', '9987654321', NULL, NULL, NULL, NULL, 'AB123456C')`)
  db.exec("INSERT INTO payroll_schemes (client_ref, paye_reference, accounts_office_ref) VALUES ('C1', '123/AB45678', '123PA00123456')")
  db.exec(`INSERT INTO client_contacts (client_ref, contact_type, name, ch_personal_code) VALUES
    ('C1', 'director', 'Director One', 'ABC12345678'), ('C1', 'director', 'Director Two', NULL)`)
  const log: Array<{ action: string; table: string; id: string | number; oldValue?: unknown; newValue?: unknown }> = []
  const audit = (action: string, table: string, id: string | number, oldValue?: unknown, newValue?: unknown): void => {
    log.push({ action, table, id, oldValue, newValue })
  }
  return { db, log, audit }
}

describe('practice references', () => {
  it('lets partners and managers change them, keeps single kinds single, and audits every change', () => {
    const { db, log, audit } = setup()
    expect(() => savePractice(db, { kind: 'agent_reference_number', value: 'XARN1234567' }, staffA, audit)).toThrow(/partners and managers/)
    const arn = savePractice(db, { kind: 'agent_reference_number', value: 'xarn 1234 567' }, partner, audit)
    expect(arn).toMatchObject({ value: 'XARN1234567', warning: null })
    expect(() => savePractice(db, { kind: 'agent_reference_number', value: 'XARN7654321' }, partner, audit)).toThrow(/Only one/)
    expect(() => savePractice(db, { kind: 'agent_reference_number', value: '  ' }, partner, audit)).toThrow(/Enter the reference/)
    expect(() => savePractice(db, { kind: 'eori_gb', value: 'GB123456782000' }, partner, audit)).toThrow(/isn’t a practice reference/)

    const code = savePractice(db, { kind: 'sa_agent_code', value: 'A123' }, partner, audit)
    expect(code.warning).toMatch(/usual shape/)
    // One that fails its check is kept as entered, with the reason; the practice's own aren't raised as client issues.
    const ico = savePractice(db, { kind: 'ico_registration', value: 'not an ico' }, partner, audit)
    expect(ico).toMatchObject({ value: 'not an ico', warning: expect.stringMatching(/^An ICO registration number is 8 characters.*Kept as entered\.$/) })
    expect(db.prepare('SELECT COUNT(*) AS n FROM data_issues').get()).toEqual({ n: 0 })
    deletePractice(db, ico.id, partner, audit)
    savePractice(db, { kind: 'practising_certificate', value: 'PC-1', issuer: 'ACCA', context: 'Partner P', renewalDue: '2026-12-31' }, partner, audit)
    savePractice(db, { kind: 'practising_certificate', value: 'PC-2', issuer: 'ACCA', context: 'Partner Q' }, partner, audit)
    expect(() => savePractice(db, { kind: 'practising_certificate', value: 'PC-2' }, partner, audit)).toThrow(/already recorded/)
    expect(() => savePractice(db, { kind: 'ico_registration', value: 'ZA123456', renewalDue: '2026-13-45' }, partner, audit)).toThrow(/valid date/)

    const updated = savePractice(db, { id: arn.id, kind: 'agent_reference_number', value: 'XARN7654321' }, partner, audit)
    expect(updated.value).toBe('XARN7654321')
    deletePractice(db, code.id, partner, audit)
    expect(listPractice(db, staffA)).toMatchObject({ canEdit: false })
    expect(listPractice(db, partner).items.map((i) => i.kind).sort()).toEqual(['agent_reference_number', 'practising_certificate', 'practising_certificate'])
    expect(log.map((l) => l.action)).toEqual([
      'Added practice reference', 'Added practice reference', 'Added practice reference', 'Deleted practice reference', 'Added practice reference',
      'Added practice reference', 'Updated practice reference', 'Deleted practice reference'
    ])
  })
})

describe('client references', () => {
  it('validates, keeps single kinds single, scopes staff to their own clients, and follows a renamed client', () => {
    const { db, log, audit } = setup()
    expect(() => saveClientIdentifier(db, { clientRef: 'C1', kind: 'eori_gb', value: 'GB123456782000' }, staffA, audit)).toThrow(/assigned to you/)
    const eori = saveClientIdentifier(db, { clientRef: 'C1', kind: 'eori_gb', value: 'gb 1234 5678 2000' }, partner, audit)
    expect(eori.value).toBe('GB123456782000')
    expect(() => saveClientIdentifier(db, { clientRef: 'C1', kind: 'eori_gb', value: 'GB999999999000' }, partner, audit)).toThrow(/already has a eori/i)
    // One that fails its check is kept as entered and flagged on the client file, until it is corrected or removed.
    const duty = saveClientIdentifier(db, { clientRef: 'C1', kind: 'duty_deferment_account', value: '123' }, partner, audit)
    expect(duty).toMatchObject({ value: '123', warning: expect.stringMatching(/^A duty deferment account number is 7 digits\. Kept as entered, and flagged under Issues/) })
    expect(db.prepare('SELECT issue_key, client_ref, status, description FROM data_issues').all()).toEqual([
      { issue_key: `entered:client_identifiers:${duty.id}:value`, client_ref: 'C1', status: 'open', description: 'Duty deferment account number: A duty deferment account number is 7 digits.' }
    ])
    saveClientIdentifier(db, { id: duty.id, clientRef: 'C1', kind: 'duty_deferment_account', value: '1234567' }, partner, audit)
    expect(db.prepare('SELECT status FROM data_issues').all()).toEqual([{ status: 'resolved' }])
    deleteClientIdentifier(db, duty.id, partner, audit)
    expect(() => saveClientIdentifier(db, { clientRef: 'C1', kind: 'agent_reference_number', value: 'XARN1234567' }, partner, audit)).toThrow(/isn’t a client reference/)

    saveClientIdentifier(db, { clientRef: 'C1', kind: 'penalty_payment_reference', value: 'X1234567890123', context: 'Late VAT return', issuedOn: '2026-09-01' }, partner, audit)
    saveClientIdentifier(db, { clientRef: 'C1', kind: 'penalty_payment_reference', value: 'X1234567890124', context: 'Late payment' }, partner, audit)
    expect(() => saveClientIdentifier(db, { clientRef: 'C1', kind: 'penalty_payment_reference', value: 'x1234567890124' }, partner, audit)).toThrow(/already has that reference/)
    const own = saveClientIdentifier(db, { clientRef: 'I1', kind: 'cgt_property_account', value: 'XYCGTP123456789' }, staffA, audit)
    expect(own.warning).toBeNull()

    db.exec("UPDATE clients SET ref = 'C1-NEW' WHERE ref = 'C1'")
    const rows = db.prepare('SELECT client_ref FROM client_identifiers ORDER BY id').all() as Array<{ client_ref: string }>
    expect(rows.map((r) => r.client_ref)).toEqual(['C1-NEW', 'C1-NEW', 'C1-NEW', 'I1'])

    expect(() => deleteClientIdentifier(db, eori.id, staffA, audit)).toThrow(/assigned to you/)
    deleteClientIdentifier(db, eori.id, partner, audit)
    expect(log.filter((l) => l.table === 'client_identifiers').map((l) => l.action)).toEqual([
      'Added client reference', 'Added client reference', 'Updated client reference', 'Deleted client reference',
      'Added client reference', 'Added client reference', 'Added client reference', 'Deleted client reference'
    ])
  })

  it('builds the sheet with core references for the client type, the derived SA payment reference and personal-code coverage', () => {
    const { db } = setup()
    const company = clientSheet(db, 'C1', partner)
    const coreKeys = company.core.map((c) => c.key)
    expect(coreKeys).toContain('auth_code')
    expect(coreKeys).not.toContain('nino')
    expect(company.core.find((c) => c.key === 'auth_code')).toMatchObject({ value: 'A1B2C3', secret: true })
    expect(company.core.find((c) => c.key === 'accounts_office_ref')?.value).toBe('123PA00123456')
    expect(company.core.find((c) => c.key === 'personal_codes')?.value).toBe('1 of 2 people')
    expect(company.derived).toEqual([])

    const person = clientSheet(db, 'I1', staffA)
    expect(person.core.map((c) => c.key)).toEqual(expect.arrayContaining(['utr', 'nino', 'vat_no']))
    expect(person.core.map((c) => c.key)).not.toContain('reg_no')
    expect(person.derived).toEqual([{ label: 'Self Assessment payment reference', value: '9987654321K', note: expect.any(String) }])
    expect(person.canReveal).toBe(false)
    expect(() => clientSheet(db, 'C1', staffA)).toThrow(/assigned to you/)
    expect(() => clientSheet(db, 'NOPE', partner)).toThrow(/no longer exists/)
  })
})

describe('agent authorisations', () => {
  it('upserts one row per service, fills the obvious dates, refuses impossible combinations and lists what is waiting', () => {
    const { db, log, audit } = setup()
    const posted = saveAuthorisation(db, { clientRef: 'I1', service: 'self_assessment', method: 'online_code', status: 'code_posted', requestedOn: '2026-08-20', expiresOn: '2026-09-19' }, staffA, audit, TODAY)
    expect(posted.overdue).toBe(true)
    saveAuthorisation(db, { clientRef: 'C1', service: 'vat', method: 'asa_request', status: 'requested', requestedOn: '2026-10-01', expiresOn: '2026-10-22' }, partner, audit, TODAY)
    expect(() => saveAuthorisation(db, { clientRef: 'C1', service: 'vat', method: 'form_64_8', status: 'requested' }, partner, audit, TODAY)).toThrow(/isn’t used for VAT/)
    expect(() => saveAuthorisation(db, { clientRef: 'C1', service: 'paye', status: 'requested', requestedOn: '2026-10-01', expiresOn: '2026-09-01' }, partner, audit, TODAY)).toThrow(/before the request/)
    expect(() => saveAuthorisation(db, { clientRef: 'C1', service: 'nonsense', status: 'requested' }, partner, audit, TODAY)).toThrow(/Unknown service/)
    expect(() => saveAuthorisation(db, { clientRef: 'C1', service: 'vat', status: 'requested' }, staffA, audit, TODAY)).toThrow(/assigned to you/)

    expect(waitingAuthorisations(db, partner, TODAY).map((w) => [w.clientName, w.service, w.overdue])).toEqual([
      ['Ms Example', 'self_assessment', true],
      ['Alpha Trading Ltd', 'vat', false]
    ])
    expect(waitingAuthorisations(db, staffA, TODAY).map((w) => w.clientRef)).toEqual(['I1'])

    const active = saveAuthorisation(db, { clientRef: 'I1', service: 'self_assessment', method: 'online_code', status: 'active' }, staffA, audit, TODAY)
    expect(active).toMatchObject({ status: 'active', authorisedOn: TODAY, overdue: false, updatedBy: 'Staff A' })
    const removed = saveAuthorisation(db, { clientRef: 'I1', service: 'self_assessment', status: 'removed' }, partner, audit, TODAY)
    expect(removed.removedOn).toBe(TODAY)
    expect((db.prepare('SELECT COUNT(*) AS n FROM agent_authorisations').get() as { n: number }).n).toBe(2)
    expect(log.filter((l) => l.table === 'agent_authorisations').map((l) => l.action)).toEqual([
      'Added agent authorisation', 'Added agent authorisation', 'Updated agent authorisation', 'Updated agent authorisation'
    ])
  })
})

describe('reverse lookup', () => {
  it('finds the client whatever the spacing or prefix, across core columns and client references, within staff scope', () => {
    const { db, audit } = setup()
    saveClientIdentifier(db, { clientRef: 'C1', kind: 'eori_gb', value: 'GB123456782000' }, partner, audit)
    expect(findReferences(db, '123456782', partner)).toEqual([{ clientRef: 'C1', clientName: 'Alpha Trading Ltd', kind: 'VAT number', value: 'GB 123 4567 82' }])
    expect(findReferences(db, '1234567', partner).map((m) => m.kind)).toEqual(['Company number'])
    expect(findReferences(db, '99876 54321', partner).map((m) => [m.clientRef, m.kind])).toEqual([['I1', 'Self Assessment UTR']])
    expect(findReferences(db, 'gb 1234 5678 2000', partner).map((m) => m.kind)).toEqual(['EORI number (GB)'])
    expect(findReferences(db, 'ab 12 34 56 c', partner).map((m) => m.kind)).toEqual(['National Insurance number'])
    expect(findReferences(db, '123456782', staffA)).toEqual([])
    expect(findReferences(db, 'ab', partner)).toEqual([])
  })
})
