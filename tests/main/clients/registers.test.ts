/**
 * The client file's contacts, services and registers through the real
 * registry: PAYE schemes and their years, workplace pensions, Self
 * Assessment and income sources, links read from both sides, other names,
 * and partners, members and trustees with sealed NI numbers. References
 * that fail are kept and flagged. Made-up data only.
 *
 * Taking a tax year off a PAYE scheme and a source of income off a file
 * (R-13): the line goes and only it, the audit entry names the client and
 * keeps the line as it was, no partner is needed (these are not records the
 * practice must keep), and a member of staff is refused on another's client.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { openMemoryDatabase } from '@main/db/connection'
import { compareMigrationIds, migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { clearClientChangeListeners, registerClientChangeListener, type ClientChange } from '@main/records/clients'
import { addClient, TEST_PASSWORD } from '../../helpers/db'
import { createTestIpc } from '../../helpers/ipc'
import { NOW, practice } from './helpers'

afterEach(() => clearClientChangeListeners())

async function oneClient(type: 'company' | 'individual' | 'llp' | 'partnership' | 'trust' = 'company', assignedToId: number | null = 3) {
  const p = practice()
  const { id } = await p.ok('partner', 'clients.quickAdd', { name: type === 'individual' ? 'Jo Bloggs' : 'Alder Ltd', type, assignedToId })
  return { ...p, id }
}

describe('contacts', () => {
  it('makes the first contact the primary one, and moves the mark when another is chosen', async () => {
    const p = await oneClient()
    const ann = await p.ok('staff', 'clients.saveContact', { clientId: p.id, values: { name: 'Ann Alder', role: 'director', email: 'ann@alder.example', chPersonalCode: 'abcd 1234 567' } })
    expect(ann).toMatchObject({ isPrimary: true, chPersonalCode: 'ABCD1234567', idvStatus: 'code_held', referenceNotes: {} })
    const bob = await p.ok('staff', 'clients.saveContact', { clientId: p.id, values: { name: 'Bob Payroll', role: 'payroll', chPersonalCode: 'ABC' } })
    expect(bob).toMatchObject({ isPrimary: false, referenceNotes: { chPersonalCode: { verdict: 'unusual' } } })
    await p.ok('staff', 'clients.saveContact', { clientId: p.id, id: bob.id, values: { isPrimary: true } })
    const list = await p.ok('staff', 'clients.contacts', { clientId: p.id })
    expect(list.map((c) => [c.name, c.isPrimary])).toEqual([
      ['Bob Payroll', true],
      ['Ann Alder', false]
    ])
    expect(p.audit('clients.saveContact').map((e) => e.summary)).toEqual(['Added contact Ann Alder', 'Added contact Bob Payroll', 'Ann Alder is no longer the primary contact', 'Changed contact Bob Payroll'])
    expect(await p.refused('staff', 'clients.saveContact', { clientId: p.id, values: { name: 'X', role: 'contact', email: 'nope' } })).toMatchObject({ field: 'email' })
    await p.ok('staff', 'clients.removeContact', { id: ann.id })
    expect(await p.ok('staff', 'clients.contacts', { clientId: p.id })).toHaveLength(1)
    expect(await p.refused('staff', 'clients.removeContact', { id: ann.id })).toMatchObject({ code: 'not_found' })
  })
})

describe('services', () => {
  it('keeps fees in pence, one running service of each kind, with the year’s total worked out', async () => {
    const p = await oneClient()
    const payroll = await p.ok('staff', 'clients.saveService', { clientId: p.id, values: { service: 'payroll', frequency: 'monthly', feePence: 9_500 } })
    expect(payroll).toMatchObject({ label: 'Payroll', feePence: 9_500, annualPence: 114_000, active: true })
    expect(await p.refused('staff', 'clients.saveService', { clientId: p.id, values: { service: 'payroll', frequency: 'weekly' } })).toMatchObject({
      code: 'conflict',
      message: 'This client already has Payroll running. Change that one instead.'
    })
    expect(await p.refused('staff', 'clients.saveService', { clientId: p.id, values: { service: 'juggling', frequency: 'annual' } })).toMatchObject({ field: 'service' })
    expect(await p.refused('staff', 'clients.saveService', { clientId: p.id, values: { service: 'vat', frequency: 'quarterly', feePence: 12.5 } })).toMatchObject({ field: 'feePence' })
    expect(await p.refused('staff', 'clients.saveService', { clientId: p.id, values: { service: 'vat', frequency: 'quarterly', startsOn: '2026-04-01', endsOn: '2026-03-01' } })).toMatchObject({ field: 'endsOn' })
    await p.ok('staff', 'clients.saveService', { clientId: p.id, id: payroll.id, values: { active: false, endsOn: '2026-09-30' } })
    await p.ok('staff', 'clients.saveService', { clientId: p.id, values: { service: 'payroll', frequency: 'weekly' } })
    const services = await p.ok('staff', 'clients.services', { clientId: p.id })
    expect(services.map((s) => [s.label, s.active])).toEqual([
      ['Payroll', true],
      ['Payroll', false]
    ])
    expect(p.audit('clients.saveService')[1]).toMatchObject({ before: { active: 1, ends_on: null }, after: { active: 0, ends_on: '2026-09-30' } })
    await p.ok('staff', 'clients.removeService', { id: payroll.id })
    expect(await p.ok('staff', 'clients.services', { clientId: p.id })).toHaveLength(1)
  })
})

describe('PAYE schemes', () => {
  it('keeps a line per tax year, fills the client record’s reference when it has none, and flags a reference that fails', async () => {
    const p = await oneClient()
    const contact = await p.ok('staff', 'clients.saveContact', { clientId: p.id, values: { name: 'Bob Payroll', role: 'payroll' } })
    const scheme = await p.ok('staff', 'clients.savePayrollScheme', {
      clientId: p.id,
      values: { payeReference: '123 / ab45678', accountsOfficeRef: '123PA00123456', frequency: 'monthly', payrollContactId: contact.id }
    })
    expect(scheme).toMatchObject({ payeReference: '123/AB45678', status: 'running', payrollContact: { id: contact.id, name: 'Bob Payroll' }, referenceNotes: {}, years: [] })
    expect(await p.ok('staff', 'clients.get', { id: p.id })).toMatchObject({ payeRef: '123/AB45678', accountsOfficeRef: '123PA00123456' })

    await p.ok('staff', 'clients.savePayrollYear', { schemeId: scheme.id, values: { taxYear: '2025/26', employees: 4, rtiStatus: 'submitting' } })
    const y2 = await p.ok('staff', 'clients.savePayrollYear', { schemeId: scheme.id, values: { taxYear: '2026-27', employees: 5 } })
    expect(y2.taxYear).toBe('2026-27')
    expect(await p.refused('staff', 'clients.savePayrollYear', { schemeId: scheme.id, values: { taxYear: '26/27' } })).toMatchObject({ code: 'conflict', message: 'This scheme already has a line for 2026-27.' })
    expect(await p.refused('staff', 'clients.savePayrollYear', { schemeId: scheme.id, values: { taxYear: 'next year' } })).toMatchObject({ field: 'taxYear' })
    const { payroll } = await p.ok('staff', 'clients.registers', { clientId: p.id })
    expect(payroll[0].years.map((y) => [y.taxYear, y.employees])).toEqual([
      ['2026-27', 5],
      ['2025-26', 4]
    ])

    const odd = await p.ok('staff', 'clients.savePayrollScheme', { clientId: p.id, values: { payeReference: 'AB45678' } })
    expect(odd.referenceNotes.payeReference).toMatchObject({ verdict: 'invalid' })
    expect(p.issues(p.id).map((i) => [i.title, i.status])).toEqual([['The PAYE reference of scheme AB45678 doesn’t pass its check', 'open']])
    expect(await p.refused('staff', 'clients.savePayrollScheme', { clientId: p.id, values: { payeReference: '123/ab45678' } })).toMatchObject({ code: 'conflict' })
    await p.ok('staff', 'clients.removePayrollScheme', { id: odd.id })
    expect(p.issues(p.id)[0].status).toBe('resolved')
    await p.ok('staff', 'clients.removePayrollScheme', { id: scheme.id })
    expect(p.db.prepare('SELECT count(*) AS n FROM payroll_scheme_years').get()).toEqual({ n: 0 })
    expect(p.audit('clients.removePayrollScheme').at(-1)?.before).toMatchObject({ paye_reference: '123/AB45678', tax_years: 2 })
  })
})

describe('workplace pensions', () => {
  it('keeps the duties start date, one letter code per employer, and tells compliance when it changes', async () => {
    const p = await oneClient()
    const events: ClientChange[] = []
    registerClientChangeListener({ id: 'test.compliance', onChange: (_db, change) => void events.push(change) })
    const pension = await p.ok('staff', 'clients.savePension', { clientId: p.id, values: { provider: 'NEST', letterCode: '12345 67890', dutiesStartDate: '2016-04-01' } })
    expect(pension).toMatchObject({ letterCode: '1234567890', dutiesStartDate: '2016-04-01', referenceNotes: {} })
    expect(events).toContainEqual({ kind: 'registers', clientId: p.id, register: 'pensions', id: pension.id })
    const other = await p.ok('partner', 'clients.quickAdd', { name: 'Birch Ltd', type: 'company' })
    expect(await p.refused('partner', 'clients.savePension', { clientId: other.id, values: { letterCode: '1234567890' } })).toMatchObject({
      code: 'conflict',
      message: 'That letter code is already recorded for Alder Ltd (CL0001). Each employer has its own letter code.'
    })
    expect(await p.refused('staff', 'clients.savePension', { clientId: p.id, values: { declarationDate: '2030-01-01' } })).toMatchObject({ field: 'declarationDate' })
    await p.ok('staff', 'clients.savePension', { clientId: p.id, id: pension.id, values: { letterCode: '123' } })
    expect(p.issues(p.id)).toEqual([expect.objectContaining({ title: 'The Pensions Regulator letter code doesn’t pass its check', status: 'open' })])
    events.length = 0
    await p.ok('staff', 'clients.removePension', { id: pension.id })
    expect(events).toEqual([{ kind: 'registers', clientId: p.id, register: 'pensions', id: pension.id, removed: true }])
    expect(p.issues(p.id)[0].status).toBe('resolved')
  })
})

describe('Self Assessment', () => {
  it('keeps one registration per client, notes a UTR different from the record, and the sources of income', async () => {
    const p = await oneClient('individual')
    await p.ok('staff', 'clients.update', { id: p.id, values: { utr: '1234567802' } })
    const sa = await p.ok('staff', 'clients.saveSaRegistration', {
      clientId: p.id,
      values: { utr: '2234567890', registeredOn: '2019-05-01', filingRoutes: ['client_account', 'own_agent', 'own_agent'], firstYearOnFile: '2019/20' }
    })
    expect(sa).toMatchObject({ utr: '2234567890', filingRoutes: ['own_agent', 'client_account'], firstYearOnFile: '2019-20', utrDiffersFromRecord: true, status: 'registered' })
    const again = await p.ok('staff', 'clients.saveSaRegistration', { clientId: p.id, values: { utr: '1234567802', lastYearOnFile: '2025-26' } })
    expect(again).toMatchObject({ id: sa.id, utrDiffersFromRecord: false, lastYearOnFile: '2025-26' })
    expect(await p.refused('staff', 'clients.saveSaRegistration', { clientId: p.id, values: { lastYearOnFile: '2018-19' } })).toMatchObject({ field: 'lastYearOnFile' })

    const rent = await p.ok('staff', 'clients.saveIncomeSource', { clientId: p.id, values: { kind: 'property', detail: '12 Park Row' } })
    expect(rent).toMatchObject({ kind: 'property', detail: '12 Park Row', active: true })
    expect(await p.refused('staff', 'clients.saveIncomeSource', { clientId: p.id, values: { kind: 'property', detail: '12 Park Row' } })).toMatchObject({ code: 'conflict' })
    await p.ok('staff', 'clients.saveIncomeSource', { clientId: p.id, id: rent.id, values: { active: false } })
    expect((await p.ok('staff', 'clients.registers', { clientId: p.id })).incomeSources[0].active).toBe(false)
    await p.ok('staff', 'clients.removeSaRegistration', { clientId: p.id })
    expect((await p.ok('staff', 'clients.registers', { clientId: p.id })).sa).toBeNull()
  })

  it('fills the record’s UTR from the registration when the record has none', async () => {
    const p = await oneClient('individual')
    await p.ok('staff', 'clients.saveSaRegistration', { clientId: p.id, values: { utr: '12345 67802' } })
    expect((await p.ok('staff', 'clients.get', { id: p.id })).utr).toBe('1234567802')
  })
})

describe('taking a line off a register', () => {
  const NOT_YOURS = { code: 'forbidden', message: 'That client isn’t assigned to you. Ask a manager or a partner if you need to work on it.' }

  /** Alder Ltd, Sam Staff's client, and Birch Ltd, nobody's; what the app tells its listeners is kept. */
  async function twoClients(type: 'company' | 'individual') {
    const p = await oneClient(type)
    const other = (await p.ok('partner', 'clients.quickAdd', { name: 'Birch Ltd', type })).id
    const events: ClientChange[] = []
    return { ...p, other, events, listen: () => registerClientChangeListener({ id: 'test.removals', onChange: (_db, change) => void events.push(change) }) }
  }

  it('removes a PAYE scheme’s tax year for anyone who may work on the client, and records it', async () => {
    const p = await twoClients('company')
    const years = (schemeId: number): string[] => p.db.prepare('SELECT tax_year FROM payroll_scheme_years WHERE scheme_id = ? ORDER BY tax_year').pluck().all(schemeId) as string[]
    const scheme = await p.ok('staff', 'clients.savePayrollScheme', { clientId: p.id, values: { payeReference: '123/AB45678' } })
    const first = await p.ok('staff', 'clients.savePayrollYear', { schemeId: scheme.id, values: { taxYear: '2025-26', employees: 4, rtiStatus: 'submitting' } })
    const second = await p.ok('staff', 'clients.savePayrollYear', { schemeId: scheme.id, values: { taxYear: '2026-27', employees: 5 } })
    const theirScheme = await p.ok('partner', 'clients.savePayrollScheme', { clientId: p.other, values: { payeReference: '456/CD45678' } })
    const theirs = await p.ok('partner', 'clients.savePayrollYear', { schemeId: theirScheme.id, values: { taxYear: '2025-26' } })
    p.listen()

    // Client access: a member of staff is refused on a client that isn't theirs, and nothing goes or is recorded.
    expect(await p.refused('staff', 'clients.removePayrollYear', { id: theirs.id })).toEqual(NOT_YOURS)
    expect(years(theirScheme.id)).toEqual(['2025-26'])
    expect(p.audit('clients.removePayrollYear')).toEqual([])
    expect(p.events).toEqual([])

    // No partner is needed: on their own client a member of staff takes the year off, and only that year.
    expect(await p.ok('staff', 'clients.removePayrollYear', { id: first.id })).toBeUndefined()
    expect(years(scheme.id)).toEqual(['2026-27'])
    expect(years(theirScheme.id)).toEqual(['2025-26'])
    expect((await p.ok('staff', 'clients.registers', { clientId: p.id })).payroll.map((s) => [s.payeReference, s.years.map((y) => y.taxYear)])).toEqual([['123/AB45678', ['2026-27']]])
    expect(p.audit('clients.removePayrollYear')).toEqual([
      {
        actor_name: 'Sam Staff',
        summary: 'Removed 2025-26 from PAYE scheme 123/AB45678',
        client_id: p.id,
        before: expect.objectContaining({ id: first.id, scheme_id: scheme.id, tax_year: '2025-26', employees: 4, rti_status: 'submitting' }),
        after: null
      }
    ])
    // The scheme itself stays, so the change isn't announced as a removal.
    expect(p.events).toEqual([{ kind: 'registers', clientId: p.id, register: 'payroll', id: scheme.id }])

    // Gone is gone, and a call must say which year.
    expect(await p.refused('staff', 'clients.removePayrollYear', { id: first.id })).toEqual({ code: 'not_found', message: 'That tax year is no longer on the scheme.' })
    expect(await p.refused('staff', 'clients.removePayrollYear', {} as never)).toEqual({ code: 'invalid', message: 'The tax year wasn’t given.', field: 'id' })

    // A manager and a partner work on every client's file.
    await p.ok('manager', 'clients.removePayrollYear', { id: theirs.id })
    await p.ok('partner', 'clients.removePayrollYear', { id: second.id })
    expect([years(scheme.id), years(theirScheme.id)]).toEqual([[], []])
    expect(p.audit('clients.removePayrollYear').map((e) => [e.actor_name, e.client_id, e.summary])).toEqual([
      ['Sam Staff', p.id, 'Removed 2025-26 from PAYE scheme 123/AB45678'],
      ['Morgan Manager', p.other, 'Removed 2025-26 from PAYE scheme 456/CD45678'],
      ['Pat Partner', p.id, 'Removed 2026-27 from PAYE scheme 123/AB45678']
    ])
    expect(p.db.prepare('SELECT count(*) AS n FROM payroll_schemes').get()).toEqual({ n: 2 })
    p.ipc.signOut()
    expect(await p.ipc.call('clients.removePayrollYear', { id: second.id })).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
  })

  it('removes a source of income for anyone who may work on the client, and records it', async () => {
    const p = await twoClients('individual')
    const sources = (clientId: number): string[] => p.db.prepare('SELECT detail FROM client_income_sources WHERE client_id = ? ORDER BY id').pluck().all(clientId) as string[]
    const rent = await p.ok('staff', 'clients.saveIncomeSource', { clientId: p.id, values: { kind: 'property', detail: '12 Park Row', notes: 'Let since 2019' } })
    const trade = await p.ok('staff', 'clients.saveIncomeSource', { clientId: p.id, values: { kind: 'self_employment', detail: 'Plumbing' } })
    const theirs = await p.ok('partner', 'clients.saveIncomeSource', { clientId: p.other, values: { kind: 'pension' } })
    p.listen()

    // Client access: a member of staff is refused on a client that isn't theirs, and nothing goes or is recorded.
    expect(await p.refused('staff', 'clients.removeIncomeSource', { id: theirs.id })).toEqual(NOT_YOURS)
    expect(sources(p.other)).toEqual([''])
    expect(p.audit('clients.removeIncomeSource')).toEqual([])
    expect(p.events).toEqual([])

    // No partner is needed: on their own client a member of staff removes the source, and only that one.
    expect(await p.ok('staff', 'clients.removeIncomeSource', { id: rent.id })).toBeUndefined()
    expect(sources(p.id)).toEqual(['Plumbing'])
    expect((await p.ok('staff', 'clients.registers', { clientId: p.id })).incomeSources.map((i) => [i.id, i.kind])).toEqual([[trade.id, 'self_employment']])
    expect(p.audit('clients.removeIncomeSource')).toEqual([
      {
        actor_name: 'Sam Staff',
        summary: 'Removed the source of income Property: 12 Park Row',
        client_id: p.id,
        before: expect.objectContaining({ id: rent.id, client_id: p.id, kind: 'property', detail: '12 Park Row', active: 1, notes: 'Let since 2019' }),
        after: null
      }
    ])
    expect(p.events).toEqual([{ kind: 'registers', clientId: p.id, register: 'incomeSources', id: rent.id, removed: true }])

    // Gone is gone, and a call must say which source.
    expect(await p.refused('staff', 'clients.removeIncomeSource', { id: rent.id })).toEqual({ code: 'not_found', message: 'That source of income is no longer on the client’s file.' })
    expect(await p.refused('staff', 'clients.removeIncomeSource', {} as never)).toEqual({ code: 'invalid', message: 'The source of income wasn’t given.', field: 'id' })

    // A manager and a partner work on every client's file; a source with no detail is named by its kind alone.
    await p.ok('manager', 'clients.removeIncomeSource', { id: theirs.id })
    await p.ok('partner', 'clients.removeIncomeSource', { id: trade.id })
    expect([sources(p.id), sources(p.other)]).toEqual([[], []])
    expect(p.audit('clients.removeIncomeSource').map((e) => [e.actor_name, e.client_id, e.summary])).toEqual([
      ['Sam Staff', p.id, 'Removed the source of income Property: 12 Park Row'],
      ['Morgan Manager', p.other, 'Removed the source of income Pension'],
      ['Pat Partner', p.id, 'Removed the source of income Self-employment: Plumbing']
    ])
    p.ipc.signOut()
    expect(await p.ipc.call('clients.removeIncomeSource', { id: trade.id })).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
  })
})

describe('links between clients', () => {
  it('reads a link from both sides, and refuses the same link twice', async () => {
    const p = await oneClient('company', null)
    const jo = await p.ok('partner', 'clients.quickAdd', { name: 'Jo Bloggs', type: 'individual' })
    const sam = await p.ok('partner', 'clients.quickAdd', { name: 'Sam Bloggs', type: 'individual' })
    const link = await p.ok('partner', 'clients.saveLink', { clientId: jo.id, values: { otherClientId: p.id, kind: 'director_of', basis: 'Companies House appointment' } })
    expect(link).toMatchObject({ direction: 'outgoing', sentence: 'Director of Alder Ltd', other: { id: p.id, name: 'Alder Ltd' } })
    const fromCompany = (await p.ok('partner', 'clients.registers', { clientId: p.id })).links
    expect(fromCompany).toEqual([expect.objectContaining({ direction: 'incoming', sentence: 'Jo Bloggs is a director of this client', basis: 'Companies House appointment' })])
    await p.ok('partner', 'clients.saveLink', { clientId: jo.id, values: { otherClientId: sam.id, kind: 'spouse_or_partner' } })
    expect(await p.refused('partner', 'clients.saveLink', { clientId: sam.id, values: { otherClientId: jo.id, kind: 'spouse_or_partner' } })).toMatchObject({
      code: 'conflict',
      message: 'These two clients are already linked that way.'
    })
    expect(await p.refused('partner', 'clients.saveLink', { clientId: jo.id, values: { otherClientId: jo.id, kind: 'connected_to' } })).toMatchObject({ field: 'otherClientId' })
    expect((await p.ok('partner', 'clients.registers', { clientId: sam.id })).links[0].sentence).toBe('Spouse or civil partner of Jo Bloggs')
    await p.ok('partner', 'clients.removeLink', { clientId: p.id, id: link.id })
    expect((await p.ok('partner', 'clients.registers', { clientId: jo.id })).links).toHaveLength(1)
  })

  it('needs both clients to be ones a member of staff may work on, and hides the other’s name otherwise', async () => {
    const p = await oneClient('company', 3)
    const theirs = await p.ok('partner', 'clients.quickAdd', { name: 'Hidden Holdings Ltd', type: 'company' })
    expect(await p.refused('staff', 'clients.saveLink', { clientId: p.id, values: { otherClientId: theirs.id, kind: 'parent_company_of' } })).toMatchObject({ code: 'forbidden' })
    await p.ok('partner', 'clients.saveLink', { clientId: theirs.id, values: { otherClientId: p.id, kind: 'parent_company_of' } })
    const [link] = (await p.ok('staff', 'clients.registers', { clientId: p.id })).links
    expect(link).toMatchObject({ other: { name: null, code: 'CL0002' }, sentence: 'another client (CL0002) is the parent company of this client' })
  })
})

describe('other names', () => {
  it('keeps names the client goes by, found by search, never the client’s own or one twice', async () => {
    const p = await oneClient()
    await p.ok('staff', 'clients.saveOtherName', { clientId: p.id, values: { name: 'Alder Bakeries', kind: 'trading_as' } })
    expect(await p.refused('staff', 'clients.saveOtherName', { clientId: p.id, values: { name: 'ALDER LIMITED', kind: 'former_name' } })).toMatchObject({ message: 'That’s the client’s own name.' })
    expect(await p.refused('staff', 'clients.saveOtherName', { clientId: p.id, values: { name: 'alder bakeries', kind: 'also_known_as' } })).toMatchObject({ code: 'conflict' })
    expect((await p.ok('staff', 'clients.search', { query: 'bakeries' }))[0]).toMatchObject({ name: 'Alder Ltd', matchedOn: 'Trading as Alder Bakeries' })
    const [name] = (await p.ok('staff', 'clients.registers', { clientId: p.id })).otherNames
    await p.ok('staff', 'clients.removeOtherName', { id: name.id })
    expect(await p.ok('staff', 'clients.search', { query: 'bakeries' })).toEqual([])
  })
})

describe('partners, members and trustees', () => {
  it('checks UTRs and NI numbers, seals the NI number, and keeps shares and capital', async () => {
    const p = await oneClient('partnership')
    const jo = await p.ok('staff', 'clients.saveMember', {
      clientId: p.id,
      values: { kind: 'partner', name: 'Jo Bloggs', utr: '1234567802', nino: 'AB123456C', sharePercent: 33.33, capitalPence: 50_025, appointedOn: '2020-04-06' }
    })
    expect(jo).toMatchObject({ utr: '1234567802', nino: { set: true }, sharePercent: 33.33, capitalPence: 50_025, referenceNotes: {} })
    expect(JSON.stringify(jo)).not.toContain('AB123456C')
    // Showing it takes a manager or above who has just entered their password again (OD-7).
    const manager = p.as('manager')
    await manager.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await manager.ok('clients.reveal', { kind: 'member', id: jo.id, field: 'nino' })).toEqual({ value: 'AB123456C', display: 'AB 12 34 56 C' })
    expect(p.audit('clients.reveal')[0].summary).toBe('Looked at the National Insurance number of Jo Bloggs')

    const sam = await p.ok('staff', 'clients.saveMember', { clientId: p.id, values: { kind: 'partner', name: 'Sam Bloggs', utr: '2234567802', nino: 'QQ123456A' } })
    expect(sam.referenceNotes).toMatchObject({ utr: { verdict: 'invalid' }, nino: { verdict: 'invalid' } })
    expect(p.issues(p.id).map((i) => i.title)).toEqual(['The UTR of Sam Bloggs doesn’t pass its check', 'The NI number of Sam Bloggs doesn’t pass its check'])
    expect(JSON.stringify(p.issues(p.id))).not.toMatch(/QQ123456A|2234567802/)
    expect(await p.refused('staff', 'clients.saveMember', { clientId: p.id, values: { kind: 'partner', name: 'Max', sharePercent: 33.333 } })).toMatchObject({ field: 'sharePercent' })
    expect(await p.refused('staff', 'clients.saveMember', { clientId: p.id, id: jo.id, values: { resignedOn: '2019-01-01' } })).toMatchObject({ field: 'resignedOn' })
    await p.ok('staff', 'clients.saveMember', { clientId: p.id, id: sam.id, values: { utr: '2234567890', nino: 'AB654321D' } })
    expect(p.issues(p.id).map((i) => i.status)).toEqual(['resolved', 'resolved'])
    await p.ok('staff', 'clients.removeMember', { id: jo.id })
    expect((await p.ok('staff', 'clients.registers', { clientId: p.id })).members.map((m) => m.name)).toEqual(['Sam Bloggs'])
    // Members are found by search, as people at the client.
    expect((await p.ok('staff', 'clients.search', { query: 'sam bloggs' }))[0]).toMatchObject({ name: 'Alder Ltd', matchedOn: 'Partner: Sam Bloggs' })
  })

  it('refuses a new capital below zero, and keeps zero and a blank one', async () => {
    const p = await oneClient('partnership')
    const BELOW = { code: 'invalid', field: 'capitalPence', message: 'Their capital account can’t be below zero.' }
    expect(await p.refused('staff', 'clients.saveMember', { clientId: p.id, values: { kind: 'partner', name: 'Max Bloggs', capitalPence: -1 } })).toMatchObject(BELOW)
    expect((await p.ok('staff', 'clients.registers', { clientId: p.id })).members).toEqual([])
    const max = await p.ok('staff', 'clients.saveMember', { clientId: p.id, values: { kind: 'partner', name: 'Max Bloggs', capitalPence: 0 } })
    expect(max.capitalPence).toBe(0)
    expect(await p.refused('staff', 'clients.saveMember', { clientId: p.id, id: max.id, values: { capitalPence: -120_000 } })).toMatchObject(BELOW)
    expect((await p.ok('staff', 'clients.saveMember', { clientId: p.id, id: max.id, values: { capitalPence: null } })).capitalPence).toBeNull()
    expect(await p.refused('staff', 'clients.saveMember', { clientId: p.id, id: max.id, values: { capitalPence: -120_000 } })).toMatchObject(BELOW)
    expect(p.db.prepare('SELECT capital_pence FROM client_members WHERE id = ?').pluck().get(max.id)).toBeNull()
  })

  it('keeps a capital saved below zero before the rule, until it is changed', async () => {
    // A practice already using the app: a partner's capital saved below zero
    // when the client file still took one (every migration to 0412, the row,
    // then the rest), as OD-9 found it.
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0412_tax_year_rule') <= 0))
    db.prepare("INSERT INTO users (id, username, name, role) VALUES (1, 'pat.partner', 'Pat Partner', 'partner')").run()
    const clientId = addClient(db, { name: 'Birch & Sons', type: 'partnership' })
    const id = Number(db.prepare("INSERT INTO client_members (client_id, kind, name, capital_pence) VALUES (?, 'partner', 'Will Birch', -120000)").run(clientId).lastInsertRowid)
    migrate(db, MIGRATIONS)
    const ipc = createTestIpc(db, { now: () => NOW })
    ipc.signInAs('partner')

    // The dialog sends every value back, the capital unchanged with the rest.
    const will = await ipc.ok('clients.saveMember', { clientId, id, values: { kind: 'partner', name: 'Will Birch', capitalPence: -120_000, notes: 'Drawings over the year' } })
    expect(will).toMatchObject({ capitalPence: -120_000, notes: 'Drawings over the year' })
    const changed = await ipc.call('clients.saveMember', { clientId, id, values: { capitalPence: -150_000 } })
    expect(changed).toMatchObject({ ok: false, error: { code: 'invalid', field: 'capitalPence', message: 'Their capital account can’t be below zero.' } })
    expect(db.prepare('SELECT capital_pence, notes FROM client_members WHERE id = ?').get(id)).toEqual({ capital_pence: -120_000, notes: 'Drawings over the year' })
    // Putting it right is a change like any other.
    expect((await ipc.ok('clients.saveMember', { clientId, id, values: { capitalPence: 0 } })).capitalPence).toBe(0)
  })
})

describe('the pasted list', () => {
  it('previews row by row, then adds exactly the rows that are ready', async () => {
    const p = await oneClient()
    await p.ok('partner', 'clients.update', { id: p.id, values: { companyNumber: '01234567' } })
    const rows = [
      { name: 'Birch & Sons Ltd', email: 'office@birch.example', utr: '2234567802' },
      { name: 'Cedar Accountants LLP', type: 'Widget', companyNumber: 'OC123456' },
      { name: 'Jo Damson', type: 'Sole trader', status: 'Former', phone: 'call me' },
      { name: 'ALDER LIMITED' },
      { name: 'Elm Trading', companyNumber: '1234567' },
      { name: '' },
      { name: 'birch and sons limited' }
    ]
    expect(await p.refused('staff', 'clients.importPreview', { rows })).toMatchObject({ code: 'forbidden' })
    const preview = await p.ok('manager', 'clients.importPreview', { rows, defaultType: 'individual' })
    expect(preview.rows.map((r) => [r.name, r.type, r.typeFrom, r.status, r.ready, r.skipReason])).toEqual([
      ['Birch & Sons Ltd', 'company', 'name', 'active', true, null],
      ['Cedar Accountants LLP', 'llp', 'name', 'active', true, null],
      ['Jo Damson', 'sole_trader', 'column', 'former_client', true, null],
      ['ALDER LIMITED', 'company', 'name', 'active', false, 'Already a client: Alder Ltd (CL0001).'],
      ['Elm Trading', 'individual', 'default', 'active', false, 'A client with this company number already exists: Alder Ltd (CL0001).'],
      ['(no name)', 'individual', 'default', 'active', false, 'There’s no name in this row.'],
      ['birch and sons limited', 'company', 'name', 'active', false, 'The same name as row 1.']
    ])
    expect(preview.rows[0].notes).toEqual(['The UTR doesn’t pass its check, so it will be added as entered and flagged under Issues.'])
    expect(preview.rows[1].notes[0]).toMatch(/“Widget” isn’t a type this app knows/)
    expect(preview.rows[2].notes).toEqual(['“call me” doesn’t look like a phone number, so it was left out.'])
    expect({ ready: preview.ready, skipped: preview.skipped }).toEqual({ ready: 3, skipped: 4 })
    // The preview wrote nothing.
    expect(p.db.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 1 })

    const result = await p.ok('manager', 'clients.importRows', { rows, defaultType: 'individual', assignedToId: 3 })
    expect(result.added.map((a) => [a.name, a.code])).toEqual([
      ['Birch & Sons Ltd', 'CL0002'],
      ['Cedar Accountants LLP', 'CL0003'],
      ['Jo Damson', 'CL0004']
    ])
    expect(result.skipped).toHaveLength(4)
    expect((await p.ok('staff', 'clients.list', { view: 'all' })).total).toBe(4)
    const birch = await p.ok('manager', 'clients.get', { id: result.added[0].id })
    expect(birch).toMatchObject({ email: 'office@birch.example', utr: '2234567802', referenceNotes: { utr: { verdict: 'invalid' } } })
    expect(p.issues(birch.id)).toHaveLength(1)
    expect(await p.ok('manager', 'clients.get', { id: result.added[2].id })).toMatchObject({ status: 'former_client', relationshipEndedOn: '2026-10-20', phone: null })
    expect(p.audit('clients.import').map((e) => e.summary)).toEqual([
      'Added Birch & Sons Ltd (CL0002) from a pasted list',
      'Added Cedar Accountants LLP (CL0003) from a pasted list',
      'Added Jo Damson (CL0004) from a pasted list'
    ])
  })

  it('reads a VAT periods column with the stagger reader, and sets no stagger it cannot settle', async () => {
    const p = practice()
    const rows = [
      { name: 'Ash Ltd', vatStagger: 'Dec, Mar, Jun, Sep' },
      { name: 'Beech Ltd', vatStagger: 'Jul/Oct/Jan/Apr' },
      { name: 'Cherry Ltd', vatStagger: 'Monthly' },
      { name: 'Damson Ltd', vatStagger: 'Q2' },
      { name: 'Elder Ltd', vatStagger: 'TBC' },
      { name: 'Fig Ltd' }
    ]
    const preview = await p.ok('manager', 'clients.importPreview', { rows })
    expect(preview.rows.map((r) => r.ready)).toEqual([true, true, true, true, true, true])
    expect(preview.rows.slice(0, 3).map((r) => r.notes)).toEqual([[], [], []])
    expect(preview.rows[3].notes).toEqual([expect.stringMatching(/^“Q2” could mean .+, so the VAT periods were left for you to choose\.$/)])
    expect(preview.rows[4].notes).toEqual(['“TBC” doesn’t say which VAT periods, so they were left for you to choose.'])
    expect(preview.rows[5].notes).toEqual([])

    const result = await p.ok('manager', 'clients.importRows', { rows })
    const staggers = await Promise.all(result.added.map(async (a) => (await p.ok('manager', 'clients.get', { id: a.id })).vatStagger))
    expect(staggers).toEqual(['1', '2', 'monthly', null, null, null])
  })

  it('takes only a short list', async () => {
    const p = practice()
    const rows = Array.from({ length: 501 }, (_, i) => ({ name: `Client ${i}` }))
    expect(await p.refused('partner', 'clients.importPreview', { rows })).toMatchObject({ field: 'rows', message: expect.stringMatching(/at most 500/) })
    expect(await p.refused('partner', 'clients.importPreview', { rows: [] })).toMatchObject({ field: 'rows' })
  })
})
