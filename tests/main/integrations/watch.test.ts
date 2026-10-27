/**
 * What Companies House says about the practice's clients (companies-house/
 * watch.ts): which companies are watched, comparing profiles, stream events,
 * saving each change once with red flags notified, keeping the client's
 * company status in step as the app, companies not found raised as issues,
 * and who sees which changes. No network: profiles and events are made up.
 */
import { describe, expect, it } from 'vitest'
import { parseProfile } from '@main/integrations/companies-house/client'
import type { ChStreamEvent } from '@main/integrations/companies-house/stream'
import { changesFromEvent, companiesDue, compareProfile, eventCompany, listChanges, readState, recordChanges, recordProblem, recordProfile, stateFromProfile, watchedCompanies } from '@main/integrations/companies-house/watch'
import { addClient } from '../../helpers/db'
import { NOW, partner, practice, profileFixture, staff, type Practice } from './helpers'

const profile = (over: Record<string, unknown> = {}) => parseProfile(profileFixture(over), '01234567')
const state = (over: Record<string, unknown> = {}, at = '2026-10-27T09:00:00.000Z') => stateFromProfile(profile(over), at)

async function withCompanies(): Promise<Practice & { alpha: number; beta: number }> {
  const p = practice()
  const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '1234567', assignedToId: staff.id })
  const beta = await p.client('Beta Ltd', { companyNumber: 'sc 12345' })
  addClient(p.db, { name: 'Gone Ltd', status: 'former_client', code: 'GONE' })
  p.db.prepare("UPDATE clients SET company_number = '07654321' WHERE code = 'GONE'").run()
  addClient(p.db, { name: 'Odd Ltd', code: 'ODD' })
  p.db.prepare("UPDATE clients SET company_number = 'X123' WHERE code = 'ODD'").run()
  return { ...p, alpha, beta }
}

describe('watched companies', () => {
  it('watches live clients with a number Companies House would recognise, once per company', async () => {
    const p = await withCompanies()
    const watched = watchedCompanies(p.db)
    expect([...watched.keys()].sort()).toEqual(['01234567', 'SC012345'])
    expect(watched.get('01234567')).toMatchObject({ clientId: p.alpha, clientName: 'Alpha Trading Ltd', assignedTo: staff.id })
    expect(companiesDue(p.db, NOW).map((c) => c.companyNumber)).toEqual(['01234567', 'SC012345'])
  })
})

describe('comparing profiles', () => {
  it('reports only red flags at the first check', () => {
    expect(compareProfile(null, state())).toEqual([])
    const troubled = state({ company_status_detail: 'active-proposal-to-strike-off', accounts: { next_due: '2026-06-30', overdue: true } })
    expect(compareProfile(null, troubled).map((c) => [c.category, c.redFlag])).toEqual([
      ['strike_off', true],
      ['accounts_overdue', true]
    ])
    expect(compareProfile(null, troubled)[1].summary).toBe('Accounts overdue at Companies House: due 30 June 2026 (found at the first check)')
  })

  it('reports what changed since the last check, marking red flags', () => {
    const before = state({}, '2026-10-26T09:00:00.000Z')
    const after = state({
      company_name: 'ALPHA TRADING (UK) LTD',
      company_status: 'liquidation',
      accounts: { next_due: '2027-12-31', overdue: false, last_accounts: { made_up_to: '2026-09-30' } },
      confirmation_statement: { next_due: '2027-03-26', overdue: true, last_made_up_to: '2026-03-12' },
      registered_office_address: { address_line_1: '2 Low Road', locality: 'York', postal_code: 'YO1 1AA' },
      has_insolvency_history: true,
      has_charges: true
    })
    expect(compareProfile(before, after).map((c) => [c.category, c.redFlag, c.summary])).toEqual([
      ['status', true, 'Status changed to in liquidation (was active)'],
      ['confirmation_overdue', true, 'Confirmation statement overdue at Companies House: due 26 March 2027'],
      ['accounts', false, 'Accounts filed, made up to 30 September 2026'],
      ['address', false, 'Registered office changed to 2 Low Road, York, YO1 1AA'],
      ['name', false, 'Name changed from ALPHA TRADING LTD to ALPHA TRADING (UK) LTD'],
      ['insolvency', true, 'Insolvency history now shown at Companies House'],
      ['charges', false, 'A charge is now registered against the company']
    ])
    // The same address written differently is no change.
    const same = state({ registered_office_address: { premises: '1', address_line_1: 'high  street', locality: 'LEEDS', region: 'west yorkshire', postal_code: 'ls1 1aa', country: 'england' } })
    expect(compareProfile(before, same)).toEqual([])
    // A strike-off proposal that ends is good news, not a red flag.
    expect(compareProfile(state({ company_status_detail: 'active-proposal-to-strike-off' }), state())).toMatchObject([{ category: 'strike_off', redFlag: false }])
  })
})

describe('saving a checked profile', () => {
  it('saves each change once, tells the right people about red flags, and brings the client’s status up to date as the app', async () => {
    const p = await withCompanies()
    const alpha = watchedCompanies(p.db).get('01234567')!
    const first = recordProfile(p.db, alpha, profile(), NOW)
    expect(first).toMatchObject({ firstCheck: true, changeIds: [], clientUpdated: true })
    expect(p.db.prepare('SELECT company_status FROM clients WHERE id = ?').get(p.alpha)).toEqual({ company_status: 'active' })
    // Recorded by the app, with what it was before.
    expect(p.audit('clients.update').at(-1)).toMatchObject({ actor_name: 'Companies House check', client_id: p.alpha, before: { company_status: null }, after: { company_status: 'active' } })

    const later = new Date('2026-10-28T09:00:00Z')
    const struck = profile({ company_status_detail: 'active-proposal-to-strike-off', confirmation_statement: { overdue: true } })
    const second = recordProfile(p.db, alpha, struck, later)
    expect(second.changeIds).toHaveLength(2)
    expect(recordProfile(p.db, alpha, struck, later).changeIds).toEqual([]) // nothing new the second time
    expect(readState(p.db, '01234567')).toMatchObject({ status_detail: 'active-proposal-to-strike-off', cs_overdue: 1, problem: null })
    // The client record shows the strike-off, so the client file warns.
    expect(p.db.prepare('SELECT company_status FROM clients WHERE id = ?').get(p.alpha)).toEqual({ company_status: 'active-proposal-to-strike-off' })
    // Red flags reach the managers and the person who looks after the client, each once.
    const raised = p.notifications().filter((n) => n.kind === 'companiesHouse.redFlag')
    expect(raised.map((n) => [n.audience ?? `user:${n.recipient_id}`, n.title])).toEqual([
      ['managers', 'Alpha Trading Ltd: Proposal to strike off the company'],
      [`user:${staff.id}`, 'Alpha Trading Ltd: Proposal to strike off the company'],
      ['managers', 'Alpha Trading Ltd: Confirmation statement overdue at Companies House'],
      [`user:${staff.id}`, 'Alpha Trading Ltd: Confirmation statement overdue at Companies House']
    ])
    expect(raised[0].subject_key).toBe(`ch:change:${second.changeIds[0]}`)
  })

  it('makes a dissolved company a no-longer client, so its deadlines stop', async () => {
    const p = await withCompanies()
    await p.ok('partner', 'clients.update', { id: p.alpha, values: { yearEnd: { month: 3, day: 31 } } })
    const alpha = watchedCompanies(p.db).get('01234567')!
    recordProfile(p.db, alpha, profile({ company_status: 'dissolved', date_of_cessation: '2026-10-01' }), NOW)
    expect(p.db.prepare('SELECT company_status FROM clients WHERE id = ?').get(p.alpha)).toEqual({ company_status: 'dissolved' })
    expect(watchedCompanies(p.db).has('01234567')).toBe(false)
    expect(await p.ok('partner', 'deadlines.forClient', { clientId: p.alpha })).toMatchObject({ open: [] })
  })

  it('notes a company that couldn’t be checked, raising “not found” as an issue the next good check resolves, and checks the oldest first', async () => {
    const p = await withCompanies()
    const beta = watchedCompanies(p.db).get('SC012345')!
    recordProblem(p.db, beta, 'Not found at Companies House', new Date('2026-10-26T08:00:00Z'), true)
    expect(readState(p.db, 'SC012345')).toMatchObject({ problem: 'Not found at Companies House', status: null })
    expect(p.issues()).toMatchObject([{ dedupe_key: `ch:not-found:${p.beta}`, status: 'open', client_id: p.beta, title: 'Company number SC012345 isn’t at Companies House' }])
    recordProfile(p.db, watchedCompanies(p.db).get('01234567')!, profile(), new Date('2026-10-27T08:00:00Z'))
    expect(companiesDue(p.db, NOW).map((c) => c.companyNumber)).toEqual(['SC012345']) // checked 26 hours ago: due again; Alpha two hours ago: not yet
    expect(companiesDue(p.db, new Date('2026-10-28T09:00:00Z')).map((c) => c.companyNumber)).toEqual(['SC012345', '01234567'])
    // A profile after a "not found" is a first check: only red flags, and the issue is resolved.
    expect(recordProfile(p.db, beta, parseProfile(profileFixture({ company_number: 'SC012345' }), 'SC012345'), NOW).firstCheck).toBe(true)
    expect(p.issues()[0].status).toBe('resolved')
  })

  it('refuses a profile with no status rather than recording blanks', async () => {
    const p = await withCompanies()
    const alpha = watchedCompanies(p.db).get('01234567')!
    expect(() => recordProfile(p.db, alpha, { ...profile(), status: null }, NOW)).toThrow(/without a status/)
    expect(readState(p.db, '01234567')).toBeNull()
  })
})

describe('stream events', () => {
  const event = (endpoint: ChStreamEvent['endpoint'], data: Record<string, unknown>, over: Partial<ChStreamEvent> = {}): ChStreamEvent => ({
    endpoint,
    resourceKind: 'x',
    resourceId: 'abc',
    resourceUri: '/company/01234567/filing-history/MzAw',
    data,
    publishedAt: '2026-10-19T08:00:00',
    timepoint: 42,
    type: 'changed',
    fieldsChanged: null,
    ...over
  })

  it('finds the company an event is about', () => {
    expect(eventCompany(event('/filings', {}))).toBe('01234567')
    expect(eventCompany(event('/companies', { company_number: '7654321' }, { resourceUri: '' }))).toBe('07654321')
    expect(eventCompany(event('/disqualified-officers', {}, { resourceUri: '/disqualified-officers/natural/xyz' }))).toBeNull()
  })

  it('reads filings, marking strike-off and insolvency', () => {
    const s = (data: Record<string, unknown>, over: Partial<ChStreamEvent> = {}) => changesFromEvent(event('/filings', data, over)).map((c) => [c.category, c.redFlag, c.summary])
    expect(s({ type: 'GAZ1', category: 'gazette', transaction_id: 'T1' })).toEqual([['strike_off', true, 'First Gazette notice for strike-off']])
    expect(s({ type: 'AA', category: 'accounts', description_values: { made_up_date: '2026-03-31' } })).toEqual([['accounts', false, 'Accounts filed, made up to 31 March 2026']])
    expect(s({ type: 'AP01', category: 'officers', description_values: { officer_name: 'SMITH, Jane' } })).toEqual([['officers', false, 'Jane Smith appointed']])
    expect(s({ type: 'LIQ02', category: 'insolvency', description: 'liquidation-voluntary-statement-of-affairs' })).toEqual([['insolvency', true, 'Insolvency filing: Liquidation voluntary statement of affairs']])
    expect(s({ type: 'XYZ9', category: 'miscellaneous', description: 'some-new-document' })).toEqual([['filing', false, 'Filed: Some new document (XYZ9)']])
    expect(s({ type: 'AA' }, { type: 'deleted' })).toEqual([])
    // The same filing twice has the same key, so it is saved once.
    expect(changesFromEvent(event('/filings', { type: 'CS01', transaction_id: 'T9' }))[0].key).toBe('stream:filing:T9')
  })

  it('reads officers, people with significant control, charges and insolvency cases', () => {
    const s = (endpoint: ChStreamEvent['endpoint'], data: Record<string, unknown>, over: Partial<ChStreamEvent> = {}) => changesFromEvent(event(endpoint, data, over)).map((c) => c.summary)
    expect(s('/officers', { name: 'BLOGGS, Joe', officer_role: 'director', appointed_on: '2026-10-01' })).toEqual(['Joe Bloggs appointed director on 1 October 2026'])
    expect(s('/officers', { name: 'BLOGGS, Joe', officer_role: 'director', resigned_on: '2026-10-15' })).toEqual(['Joe Bloggs stopped being director on 15 October 2026'])
    expect(s('/officers', { name: 'BLOGGS, Joe' }, { fieldsChanged: ['address.locality'] })).toEqual(['Joe Bloggs’s details changed (address.locality)'])
    expect(s('/persons-with-significant-control', { name: 'Mrs Ann Lee', ceased_on: '2026-09-30' })).toEqual(['Mrs Ann Lee stopped being a person with significant control on 30 September 2026'])
    expect(s('/charges', { status: 'fully-satisfied', classification: { description: 'A registered charge' } })).toEqual(['Charge satisfied: A registered charge'])
    expect(changesFromEvent(event('/insolvency-cases', { cases: [{ type: 'creditors-voluntary-liquidation' }] }))).toMatchObject([{ category: 'insolvency', redFlag: true, summary: 'Insolvency: Creditors voluntary liquidation' }])
    expect(s('/disqualified-officers', { name: 'X' })).toEqual([])
  })
})

describe('reading changes', () => {
  it('shows staff the changes for their own clients, newest first', async () => {
    const p = await withCompanies()
    const alpha = watchedCompanies(p.db).get('01234567')!
    const beta = watchedCompanies(p.db).get('SC012345')!
    recordChanges(p.db, alpha, 'stream', [{ category: 'accounts', redFlag: false, summary: 'Accounts filed', key: 'k1' }], new Date('2026-10-26T09:00:00Z'))
    recordChanges(p.db, beta, 'check', [{ category: 'strike_off', redFlag: true, summary: 'Proposal to strike off the company', key: 'k2' }], NOW)
    expect(recordChanges(p.db, beta, 'check', [{ category: 'strike_off', redFlag: true, summary: 'Again', key: 'k2' }], NOW)).toEqual([])
    expect(listChanges(p.db, partner, {}, NOW).map((c) => [c.client?.name, c.redFlag, c.categoryLabel])).toEqual([
      ['Beta Ltd', true, 'Strike-off'],
      ['Alpha Trading Ltd', false, 'Accounts']
    ])
    expect(listChanges(p.db, staff, {}, NOW).map((c) => c.client?.id)).toEqual([p.alpha])
    expect(listChanges(p.db, partner, { redFlagsOnly: true }, NOW).map((c) => c.client?.id)).toEqual([p.beta])
    expect(listChanges(p.db, partner, { clientId: p.alpha }, NOW)).toHaveLength(1)
    expect(() => listChanges(p.db, partner, { days: 0 }, NOW)).toThrow(/1 to 400/)
    expect(() => listChanges(p.db, partner, { category: 'nonsense' as never }, NOW)).toThrow(/kind of change/)
  })
})
