/**
 * What Companies House says about the practice's clients (companies-house/
 * watch.ts): which companies are watched, comparing profiles, stream events,
 * saving each change once with red flags notified, keeping the client's
 * company status in step as the app, companies not found raised as issues,
 * who sees which changes, and the watch screen's lists of red flags,
 * companies not found and clients whose record differs from the register,
 * and how often the check looks again (OD-66). No network: profiles and events are made up.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { parseProfile } from '@main/integrations/companies-house/client'
import { CompaniesHouseWatch, LOOK_EVERY_MS, PACE_MS } from '@main/integrations/companies-house/service'
import { saveSettings } from '@main/integrations/companies-house/settings'
import { createMemoryLogger } from '@main/app/logger'
import { listDiffering } from '@main/integrations/companies-house/preview'
import type { ChStreamEvent } from '@main/integrations/companies-house/stream'
import { changesFromEvent, companiesDue, compareProfile, DUE_AT_START_HOURS, DUE_HOURS, eventCompany, listChanges, listFlagged, listNotFound, readState, recordChanges, recordProblem, recordProfile, stateFromProfile, watchedCompanies } from '@main/integrations/companies-house/watch'
import { addClient } from '../../helpers/db'
import { manager, NOW, partner, practice, profileFixture, staff, type Practice } from './helpers'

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

describe('how often the check looks (OD-66)', () => {
  const at = (minutes: number): Date => new Date(NOW.getTime() + minutes * 60_000)
  let watches: CompaniesHouseWatch[] = []
  afterEach(() => {
    for (const w of watches) w.stop()
    watches = []
  })

  /** Alpha, last checked at NOW; each `open` is the app starting again with its own clock. */
  async function checkedAtNow(): Promise<{ p: Practice; open: () => { watch: CompaniesHouseWatch; clock: { now: Date } }; fetched: () => number }> {
    const p = practice()
    await p.client('Alpha Trading Ltd', { companyNumber: '01234567' })
    saveSettings(p.db, manager, { apiKey: 'a-made-up-rest-key-0123456789' }, NOW)
    recordProfile(p.db, watchedCompanies(p.db).get('01234567')!, profile(), NOW)
    const open = (): { watch: CompaniesHouseWatch; clock: { now: Date } } => {
      const clock = { now: NOW }
      const watch = new CompaniesHouseWatch({ db: () => p.db, now: () => clock.now, writeRefusal: () => null, emit: () => undefined, log: createMemoryLogger(), http: { http: p.ch.http }, paceMs: 0, backOffMs: 0 })
      watches.push(watch)
      return { watch, clock }
    }
    return { p, open, fetched: () => p.ch.requests.filter((r) => r === '/company/01234567').length }
  }

  it('at the first look after a start, takes a company last checked over an hour ago', async () => {
    const r = await checkedAtNow()
    const soon = r.open()
    soon.clock.now = at(30)
    await soon.watch.look()
    expect(r.fetched()).toBe(0) // a restart 30 minutes after the check: still fresh

    const later = r.open()
    later.clock.now = at(90)
    await later.watch.look()
    expect(r.fetched()).toBe(1) // a restart 90 minutes after: fetched again
    expect(readState(r.p.db, '01234567')?.checked_at).toBe(at(90).toISOString())
  })

  it('after the first look, takes a company once its last check is over four hours old', async () => {
    const r = await checkedAtNow()
    const app = r.open()
    app.clock.now = at(90)
    await app.watch.look() // the start look fetches it
    expect(r.fetched()).toBe(1)
    app.clock.now = at(90 + 3 * 60)
    await app.watch.look()
    expect(r.fetched()).toBe(1) // three hours after the start look: not yet
    app.clock.now = at(90 + 5 * 60)
    await app.watch.look()
    expect(r.fetched()).toBe(2) // five hours after: fetched again
  })

  it('keeps one look an hour and paces 2,000 companies within Companies House’s limit', () => {
    expect([DUE_AT_START_HOURS, DUE_HOURS, LOOK_EVERY_MS]).toEqual([1, 4, 60 * 60_000])
    // Companies House allows 600 requests in five minutes; a run of 2,000 finishes inside the hour between looks.
    expect((5 * 60_000) / PACE_MS).toBeLessThan(600)
    expect(2_000 * PACE_MS).toBeLessThan(LOOK_EVERY_MS)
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

describe('the watch screen’s lists', () => {
  const at = (iso: string): Date => new Date(iso)

  /** Alpha (staff’s) struck off and overdue, Beta in liquidation, a former client’s company flagged, and Delta not found. */
  async function flaggedPractice(): Promise<Practice & { alpha: number; beta: number; delta: number }> {
    const p = await withCompanies()
    const delta = await p.client('Delta Ltd')
    p.db.prepare("UPDATE clients SET company_number = '9876543' WHERE id = ?").run(delta) // as an import could leave it
    const watched = watchedCompanies(p.db)
    recordProfile(p.db, watched.get('01234567')!, profile(), at('2026-10-20T09:00:00Z'))
    recordProfile(p.db, watched.get('01234567')!, profile({ company_status_detail: 'active-proposal-to-strike-off', confirmation_statement: { next_due: '2026-09-26', overdue: true } }), at('2026-10-25T09:00:00Z'))
    recordProfile(p.db, watched.get('SC012345')!, parseProfile(profileFixture({ company_number: 'SC012345', company_name: 'BETA LTD', company_status: 'liquidation' }), 'SC012345'), at('2026-10-26T09:00:00Z'), { updateClient: false })
    // A former client’s company, flagged as last seen, is no longer watched.
    const gone = p.db.prepare("SELECT id FROM clients WHERE code = 'GONE'").get() as { id: number }
    recordProfile(p.db, { companyNumber: '07654321', clientId: gone.id, clientName: 'Gone Ltd', assignedTo: null }, parseProfile(profileFixture({ company_number: '07654321', company_status: 'liquidation' }), '07654321'), NOW, { updateClient: false })
    recordProblem(p.db, watchedCompanies(p.db).get('09876543')!, 'Not found at Companies House', NOW, true)
    return { ...p, delta }
  }

  it('lists every watched company with a red flag as last seen, with its flags in words, since when and the client’s status', async () => {
    const p = await flaggedPractice()
    const flagged = listFlagged(p.db, partner, {})
    expect(flagged.map((f) => f.client.name)).toEqual(['Alpha Trading Ltd', 'Beta Ltd'])
    expect(flagged[0]).toEqual({
      client: { id: p.alpha, code: expect.any(String), name: 'Alpha Trading Ltd' },
      clientStatus: 'active',
      clientStatusLabel: 'Active',
      clientCompanyStatus: 'active-proposal-to-strike-off',
      clientCompanyStatusLabel: 'Active proposal to strike off',
      companyNumber: '01234567',
      companyName: 'ALPHA TRADING LTD',
      redFlags: ['Proposal to strike off', 'Confirmation statement overdue at Companies House'],
      since: '2026-10-25T09:00:00.000Z',
      checkedAt: '2026-10-25T09:00:00.000Z'
    })
    // Found at the first check: since then; the client record not brought in line holds no company status.
    expect(flagged[1]).toMatchObject({ client: { id: p.beta }, companyNumber: 'SC012345', redFlags: ['In liquidation'], since: '2026-10-26T09:00:00.000Z', clientCompanyStatus: null })
    expect(listFlagged(p.db, manager)).toHaveLength(2)
    expect(listFlagged(p.db, partner, { limit: 1 })).toHaveLength(1)
    expect(() => listFlagged(p.db, partner, { limit: 0 })).toThrow(/1 to 1,000/)
  })

  it('takes a flag that cleared and came back from when it came back', async () => {
    const p = await flaggedPractice()
    const alpha = watchedCompanies(p.db).get('01234567')!
    recordProfile(p.db, alpha, profile({ confirmation_statement: { next_due: '2027-09-26', overdue: false } }), at('2026-10-26T09:00:00Z'))
    expect(listFlagged(p.db, partner).find((f) => f.client.id === p.alpha)).toBeUndefined()
    recordProfile(p.db, alpha, profile({ confirmation_statement: { next_due: '2027-09-26', overdue: true } }), at('2026-10-27T09:00:00Z'))
    expect(listFlagged(p.db, partner).find((f) => f.client.id === p.alpha)).toMatchObject({ redFlags: ['Confirmation statement overdue at Companies House'], since: '2026-10-27T09:00:00.000Z' })
  })

  it('lists the companies the check couldn’t find, with the number as the client record holds it', async () => {
    const p = await flaggedPractice()
    expect(listNotFound(p.db, partner)).toEqual([
      { client: { id: p.delta, code: expect.any(String), name: 'Delta Ltd' }, numberAsHeld: '9876543', companyNumber: '09876543', problem: 'Not found at Companies House', checkedAt: NOW.toISOString() }
    ])
  })

  it('shows staff only their own clients’ companies', async () => {
    const p = await flaggedPractice()
    expect(listFlagged(p.db, staff).map((f) => f.client.id)).toEqual([p.alpha])
    expect(listNotFound(p.db, staff)).toEqual([])
    p.db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(staff.id, p.delta)
    expect(listNotFound(p.db, staff).map((f) => f.client.id)).toEqual([p.delta])
  })
})

describe('clients that differ from the register (OD-27 (a))', () => {
  /** The client record set to what the register holds for the fixture company, so only what a test changes differs. */
  function matchRegister(p: Practice, clientId: number, over: Record<string, unknown> = {}): void {
    const a = parseProfile(profileFixture(), '01234567').registeredOfficeParts
    const values = { company_status: 'active', incorporation_date: '2015-03-12', year_end_month: 3, year_end_day: 31, address_line1: a.line1, address_line2: a.line2, town: a.town, county: a.county, postcode: a.postcode, country: a.country, ...over }
    p.db.prepare(`UPDATE clients SET ${Object.keys(values).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...values, id: clientId })
  }

  /** The company as the check last saw it, with its profile stored as the check stores it. */
  function seen(p: Practice, clientId: number, number: string, over: Record<string, unknown> = {}, raw = true): void {
    const fixture = profileFixture({ company_number: number, ...over })
    recordProfile(p.db, { companyNumber: number, clientId, clientName: 'x', assignedTo: null }, parseProfile(fixture, number), NOW, { updateClient: false, raw: raw ? fixture : null })
  }

  async function differingPractice(): Promise<Practice & { alpha: number; beta: number; delta: number }> {
    const p = await withCompanies()
    // Alpha: only the name differs ('Alpha Trading Ltd' against 'ALPHA TRADING LTD' is the same; this spelling isn't).
    matchRegister(p, p.alpha, { name: 'Alpha Trading Company' })
    seen(p, p.alpha, '01234567')
    // Beta: the register moved the year end and the office.
    matchRegister(p, p.beta)
    seen(p, p.beta, 'SC012345', { accounts: { accounting_reference_date: { day: '30', month: '06' } }, registered_office_address: { address_line_1: '2 Low Road', locality: 'Glasgow', postal_code: 'G1 1AA' } })
    // Gone: a former client, different in every way, is left out.
    const gone = (p.db.prepare("SELECT id FROM clients WHERE code = 'GONE'").get() as { id: number }).id
    seen(p, gone, '07654321', { date_of_creation: '1999-01-01' })
    // Delta: differs, but its profile was never stored, so there is nothing to compare.
    const delta = await p.client('Delta Ltd', { companyNumber: '9876543' })
    seen(p, delta, '09876543', {}, false)
    return { ...p, alpha: p.alpha, beta: p.beta, delta }
  }

  it('lists the live clients whose record differs from the stored profile, field by field, leaving out the name', async () => {
    const p = await differingPractice()
    const rows = listDiffering(p.db, partner)
    expect(rows).toEqual([
      {
        client: { id: p.beta, code: expect.any(String), name: 'Beta Ltd' },
        companyNumber: 'SC012345',
        companyName: 'ALPHA TRADING LTD',
        fields: [
          { field: 'yearEnd', label: 'Year end', from: '31 March', to: '30 June', changes: true },
          { field: 'address', label: 'Address', from: expect.stringContaining('High Street'), to: '2 Low Road, Glasgow, G1 1AA', changes: true }
        ],
        checkedAt: NOW.toISOString()
      }
    ])
    expect(listDiffering(p.db, manager).map((r) => r.client.id)).toEqual([p.beta])
  })

  it('has no row for a client that matches, or once the record is brought in line', async () => {
    const p = await differingPractice()
    matchRegister(p, p.beta, { year_end_month: 6, year_end_day: 30, address_line1: '2 Low Road', address_line2: null, town: 'Glasgow', county: null, postcode: 'G1 1AA', country: null })
    expect(listDiffering(p.db, partner)).toEqual([])
  })

  it('shows staff only their own clients', async () => {
    const p = await differingPractice()
    expect(listDiffering(p.db, staff)).toEqual([])
    matchRegister(p, p.alpha, { year_end_month: 12 })
    expect(listDiffering(p.db, staff).map((r) => [r.client.id, r.fields.map((f) => f.field)])).toEqual([[p.alpha, ['yearEnd']]])
    expect(listDiffering(p.db, partner).map((r) => r.client.id)).toEqual([p.alpha, p.beta])
  })
})
