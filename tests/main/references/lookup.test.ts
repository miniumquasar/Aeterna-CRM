import { beforeEach, describe, expect, it } from 'vitest'
import { manager, practice, staff, type Practice } from './helpers'

describe('whose reference is this?', () => {
  let p: Practice
  let alder: number
  let ann: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, companyNumber: '01234567', vatNumber: 'GB999999973', ctUtr: '1234567802', payeRef: '123/AB45678' })
    ann = await p.client('Ann Alder', { assignedToId: manager.id, utr: '1234567802' }, 'individual')
    await p.ok('partner', 'clients.savePayrollScheme', { clientId: alder, values: { payeReference: '475/ZZ12345', accountsOfficeRef: '475PA00123456' } })
    await p.ok('manager', 'references.saveIdentifier', { values: { clientId: ann, kind: 'cgt_property_account', value: 'XYCGTP001234567' } })
    await p.ok('partner', 'practice.saveIdentifier', { values: { kind: 'agent_reference_number', value: 'XARN1234567' } })
    await p.ok('partner', 'firm.update', { name: 'Test Practice LLP', vatNumber: 'GB111111112' } as never)
  })

  it('finds the client a reference belongs to, however it is typed', async () => {
    const utr = await p.ok('manager', 'references.lookup', { query: '12345 67802' })
    expect(utr.map((m) => [m.owner.kind === 'client' ? m.owner.name : 'practice', m.kindLabel, m.display, m.where])).toEqual([
      ['Alder Bakeries Ltd', 'Corporation Tax UTR', '12345 67802', 'Client record'],
      ['Ann Alder', 'Self Assessment UTR', '12345 67802', 'Client record']
    ])
    expect((await p.ok('manager', 'references.lookup', { query: 'gb 999 9999 73' }))[0]).toMatchObject({ kindLabel: 'VAT number', display: 'GB 999 9999 73' })
    expect((await p.ok('manager', 'references.lookup', { query: '999999973' }))[0].kindLabel).toBe('VAT number')
    expect((await p.ok('manager', 'references.lookup', { query: '123/ab45678' }))[0]).toMatchObject({ kindLabel: 'Employer PAYE reference', where: 'Client record' })
    expect((await p.ok('manager', 'references.lookup', { query: '475 ZZ12345' }))[0]).toMatchObject({ kindLabel: 'Employer PAYE reference', where: 'Payroll register' })
    // The payroll scheme's Accounts Office reference is copied onto the client record by the clients domain, so it is found there first.
    expect((await p.ok('manager', 'references.lookup', { query: '475PA 0012 3456' }))[0]).toMatchObject({ kindLabel: 'Accounts Office reference', display: '475PA 0012 3456', where: 'Client record' })
    expect((await p.ok('manager', 'references.lookup', { query: '1234567' }))[0]).toMatchObject({ kindLabel: 'Company number', value: '01234567' })
    expect((await p.ok('manager', 'references.lookup', { query: 'xycgtp001234567' }))[0]).toMatchObject({ kindLabel: 'CGT on UK property account reference', where: 'Further references' })
    expect((await p.ok('staff', 'references.lookup', { query: 'XARN1234567' }))[0]).toMatchObject({ owner: { kind: 'practice' }, kindLabel: 'Agent reference number (ARN)', where: 'Practice details' })
    expect((await p.ok('staff', 'references.lookup', { query: 'GB111111112' }))[0]).toMatchObject({ owner: { kind: 'practice' }, kindLabel: 'The firm’s VAT number', where: 'Firm details' })
    expect(await p.ok('manager', 'references.lookup', { query: '123' })).toEqual([])
    expect(await p.ok('manager', 'references.lookup', { query: 'nothing like this' })).toEqual([])
  })

  it('shows staff only their own clients’ references', async () => {
    expect((await p.ok('staff', 'references.lookup', { query: '1234567802' })).map((m) => (m.owner.kind === 'client' ? m.owner.name : ''))).toEqual(['Alder Bakeries Ltd'])
    expect(await p.ok('staff', 'references.lookup', { query: 'XYCGTP001234567' })).toEqual([])
  })

  it('puts a client’s references on one sheet, by type of client', async () => {
    const company = await p.ok('staff', 'references.forClient', { clientId: alder })
    expect(company.client).toMatchObject({ name: 'Alder Bakeries Ltd', type: 'company', noLonger: null })
    expect(company.core.map((c) => [c.key, c.value ?? (c.sealed ? `sealed:${c.sealed.set}` : null), c.source])).toEqual([
      ['companyNumber', '01234567', 'Client record'],
      ['ctUtr', '1234567802', 'Client record'],
      ['vatNumber', 'GB999999973', 'Client record'],
      ['payeRef', '123/AB45678', 'Client record'],
      ['accountsOfficeRef', '475PA00123456', 'Client record'],
      ['chAuthCode', 'sealed:false', 'Client record'],
      ['payroll:1:paye', '475/ZZ12345', 'Payroll register'],
      ['personalCodes', null, 'Contacts']
    ])
    await p.ok('partner', 'clients.saveContact', { clientId: alder, values: { name: 'Dee Director', role: 'director', chPersonalCode: 'ABC12345678' } } as never)
    await p.ok('partner', 'clients.saveContact', { clientId: alder, values: { name: 'Pat PSC', role: 'psc' } } as never)
    expect((await p.ok('staff', 'references.forClient', { clientId: alder })).core.find((c) => c.key === 'personalCodes')?.value).toBe('1 of 2 people')
    expect(company.derived).toEqual([])
    expect(company.can).toEqual({ edit: true, manage: false })

    const person = await p.ok('manager', 'references.forClient', { clientId: ann })
    expect(person.core.map((c) => c.key)).toEqual(['utr', 'nino', 'vatNumber', 'payeRef', 'accountsOfficeRef'])
    expect(person.core[0]).toMatchObject({ label: 'Self Assessment UTR', display: '12345 67802', note: null })
    expect(person.core[1].sealed).toEqual({ kind: 'client', id: ann, field: 'nino', set: false })
    expect(person.derived).toEqual([expect.objectContaining({ label: 'Self Assessment payment reference', value: '1234567802K' })])
    expect(person.identifiers).toHaveLength(1)
    expect(person.consent).toEqual({ active: null, history: [] })
    expect(person.logins).toEqual([])
    expect(person.vault.setUp).toBe(false)
    expect(person.can).toEqual({ edit: true, manage: true })
    // A failing reference on the record carries its note onto the sheet.
    await p.ok('partner', 'clients.update', { id: ann, values: { utr: '1234567890' } })
    expect((await p.ok('manager', 'references.forClient', { clientId: ann })).core[0].note?.verdict).toBe('invalid')
  })
})
