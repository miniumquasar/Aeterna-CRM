/**
 * The client list, "tick every match", the filter choices and Go to…:
 * views, search across every name and reference, filters, sorting and
 * pages, all within what the person may see. Made-up data only.
 */
import { describe, expect, it } from 'vitest'
import { MAX_PAGE_SIZE } from '@shared/contracts/clients'
import { practice, type Practice } from './helpers'

async function withClients(): Promise<Practice & { ids: Record<string, number> }> {
  const p = practice()
  const ids: Record<string, number> = {}
  const add = async (name: string, type: 'company' | 'individual' | 'llp' | 'trust', values: Record<string, unknown> = {}, assignedToId: number | null = null): Promise<void> => {
    const { id } = await p.ok('partner', 'clients.quickAdd', { name, type, assignedToId })
    if (Object.keys(values).length) await p.ok('partner', 'clients.update', { id, values })
    ids[name] = id
  }
  await add('Alder Bakeries Ltd', 'company', { tradingName: 'The Bread Shed', companyNumber: '01234567', yearEnd: { month: 3, day: 31 } }, 3)
  await add('Birch & Sons Ltd', 'company', { utr: '1234567802', yearEnd: { month: 12, day: 31 } }, 3)
  await add('Cedar Holdings LLP', 'llp', { vatNumber: 'GB999999973' }, 2)
  await add('Jo Damson', 'individual', { status: 'former_client' })
  await add('Elm Family Trust', 'trust', { status: 'dormant' })
  await add('Fir Old Co Ltd', 'company', { companyNumber: 'SC123456' })
  p.db.prepare("UPDATE clients SET company_status = 'dissolved' WHERE id = ?").run(ids['Fir Old Co Ltd'])
  await p.ok('partner', 'clients.saveOtherName', { clientId: ids['Birch & Sons Ltd'], values: { name: 'Birch Joinery', kind: 'former_name' } })
  await p.ok('partner', 'clients.saveContact', { clientId: ids['Cedar Holdings LLP'], values: { name: 'Priya Cedar', role: 'director' } })
  await p.ok('partner', 'clients.saveService', { clientId: ids['Alder Bakeries Ltd'], values: { service: 'vat', frequency: 'quarterly' } })
  return { ...p, ids }
}

const names = (rows: Array<{ name: string }>): string[] => rows.map((r) => r.name)

describe('the client list', () => {
  it('shows current clients by default, with the counts for each view', async () => {
    const p = await withClients()
    const page = await p.ok('partner', 'clients.list', {})
    expect(names(page.rows)).toEqual(['Alder Bakeries Ltd', 'Birch & Sons Ltd', 'Cedar Holdings LLP', 'Elm Family Trust'])
    expect(page.counts).toEqual({ current: 4, no_longer: 2, all: 6 })
    expect(page.sort).toEqual({ by: 'name', direction: 'asc' })
    const gone = await p.ok('partner', 'clients.list', { view: 'no_longer' })
    expect(gone.rows.map((r) => [r.name, r.noLonger])).toEqual([
      ['Fir Old Co Ltd', 'Dissolved'],
      ['Jo Damson', 'Former client']
    ])
    expect((await p.ok('partner', 'clients.list', { view: 'all' })).total).toBe(6)
  })

  it('finds clients by name, trading name, other name, code, company number, reference and the people at them', async () => {
    const p = await withClients()
    const find = async (search: string, view: 'current' | 'all' = 'all') => (await p.ok('partner', 'clients.list', { search, view })).rows.map((r) => [r.name, r.matchedOn])
    expect(await find('alder')).toEqual([['Alder Bakeries Ltd', null]])
    expect(await find('bread shed')).toEqual([['Alder Bakeries Ltd', 'Trading as The Bread Shed']])
    expect(await find('joinery')).toEqual([['Birch & Sons Ltd', 'Former name Birch Joinery']])
    expect(await find('cl0003')).toEqual([['Cedar Holdings LLP', null]])
    expect(await find('01234567')).toEqual([['Alder Bakeries Ltd', 'Company number 01234567']])
    expect(await find('12345 67802')).toEqual([['Birch & Sons Ltd', 'UTR 12345 67802']])
    expect(await find('gb 999 9999 73')).toEqual([['Cedar Holdings LLP', 'VAT number GB 999 9999 73']])
    expect(await find('priya')).toEqual([['Cedar Holdings LLP', 'Director: Priya Cedar']])
    expect(await find('birch and sons')).toEqual([['Birch & Sons Ltd', null]])
    expect(await find('nothing like it')).toEqual([])
  })

  it('says how many matches are among no-longer clients while showing current ones', async () => {
    const p = await withClients()
    const page = await p.ok('partner', 'clients.list', { search: 'ltd' })
    expect(names(page.rows)).toEqual(['Alder Bakeries Ltd', 'Birch & Sons Ltd'])
    expect(page.counts).toEqual({ current: 2, no_longer: 1, all: 3 })
    expect(page.sort.by).toBe('relevance')
  })

  it('filters by type, status, who looks after the client (mine, nobody, a person) and a running service', async () => {
    const p = await withClients()
    const list = async (q: Record<string, unknown>, role: 'partner' | 'staff' = 'partner') => names((await p.ok(role, 'clients.list', { view: 'all', ...q })).rows)
    expect(await list({ type: 'company' })).toEqual(['Alder Bakeries Ltd', 'Birch & Sons Ltd', 'Fir Old Co Ltd'])
    expect(await list({ status: 'dormant' })).toEqual(['Elm Family Trust'])
    expect(await list({ assignee: 'unassigned' })).toEqual(['Elm Family Trust', 'Fir Old Co Ltd', 'Jo Damson'])
    expect(await list({ assignee: 2 })).toEqual(['Cedar Holdings LLP'])
    expect(await list({ assignee: 'me' }, 'staff')).toEqual(['Alder Bakeries Ltd', 'Birch & Sons Ltd'])
    expect(await list({}, 'staff')).toEqual(['Alder Bakeries Ltd', 'Birch & Sons Ltd'])
    expect(await list({ service: 'vat' })).toEqual(['Alder Bakeries Ltd'])
    expect(await p.refused('partner', 'clients.list', { type: 'shop' as never })).toMatchObject({ code: 'invalid', field: 'type' })
  })

  it('sorts by each column either way, keeping clients with nothing in the column at the end', async () => {
    const p = await withClients()
    const sorted = async (by: string, direction: 'asc' | 'desc') => names((await p.ok('partner', 'clients.list', { view: 'all', sort: { by: by as never, direction } })).rows)
    expect(await sorted('name', 'desc')).toEqual(['Jo Damson', 'Fir Old Co Ltd', 'Elm Family Trust', 'Cedar Holdings LLP', 'Birch & Sons Ltd', 'Alder Bakeries Ltd'])
    expect(await sorted('code', 'asc')).toEqual(['Alder Bakeries Ltd', 'Birch & Sons Ltd', 'Cedar Holdings LLP', 'Jo Damson', 'Elm Family Trust', 'Fir Old Co Ltd'])
    expect((await sorted('yearEnd', 'asc')).slice(0, 2)).toEqual(['Alder Bakeries Ltd', 'Birch & Sons Ltd'])
    expect((await sorted('yearEnd', 'desc')).slice(0, 2)).toEqual(['Birch & Sons Ltd', 'Alder Bakeries Ltd'])
    expect((await sorted('assignee', 'desc')).slice(0, 3)).toEqual(['Alder Bakeries Ltd', 'Birch & Sons Ltd', 'Cedar Holdings LLP'])
    expect((await sorted('status', 'asc'))[0]).toBe('Alder Bakeries Ltd')
  })

  it('pages through the list, keeping the page in range', async () => {
    const p = await withClients()
    const first = await p.ok('partner', 'clients.list', { view: 'all', pageSize: 4 })
    expect([first.page, first.pages, first.total, first.rows.length]).toEqual([1, 2, 6, 4])
    const second = await p.ok('partner', 'clients.list', { view: 'all', pageSize: 4, page: 2 })
    expect(names(second.rows)).toEqual(['Fir Old Co Ltd', 'Jo Damson'])
    expect((await p.ok('partner', 'clients.list', { view: 'all', pageSize: 4, page: 9 })).page).toBe(2)
    expect(await p.refused('partner', 'clients.list', { pageSize: MAX_PAGE_SIZE + 1 })).toMatchObject({ field: 'pageSize' })
  })

  it('stays quick with thousands of clients', async () => {
    const p = practice()
    const insert = p.db.prepare("INSERT INTO clients (code, name, type, status) VALUES (?, ?, 'company', 'active')")
    p.db.transaction(() => {
      for (let i = 1; i <= 5000; i++) insert.run(`CL${String(i).padStart(4, '0')}`, `Made Up Client ${i} Ltd`)
    })()
    const started = performance.now()
    const page = await p.ok('partner', 'clients.list', { search: 'client 4999' })
    expect(page.rows[0].name).toBe('Made Up Client 4999 Ltd')
    expect(performance.now() - started).toBeLessThan(1500)
  })
})

describe('ticking every match', () => {
  it('gives the ids of every client the list shows, in its view', async () => {
    const p = await withClients()
    const { ids } = await p.ok('partner', 'clients.matchingIds', { search: 'ltd' })
    expect(ids).toEqual([p.ids['Alder Bakeries Ltd'], p.ids['Birch & Sons Ltd']])
    expect((await p.ok('staff', 'clients.matchingIds', { view: 'all' })).ids).toHaveLength(2)
  })
})

describe('the filter choices', () => {
  it('lists people, partners and the services clients have, and what the person may do', async () => {
    const p = await withClients()
    const options = await p.ok('partner', 'clients.filterOptions', undefined)
    expect(options.people.map((x) => x.name)).toEqual(['Morgan Manager', 'Pat Partner', 'Sam Staff'])
    expect(options.partners).toEqual([{ id: 1, name: 'Pat Partner' }])
    expect(options.services).toEqual([{ key: 'vat', label: 'VAT returns', clients: 1 }])
    expect(options).toMatchObject({ canAssign: true, canImport: true })
    expect(await p.ok('staff', 'clients.filterOptions', undefined)).toMatchObject({ canAssign: false, canImport: false })
  })
})

describe('Go to… and the client pickers', () => {
  it('puts current clients first, says what matched and marks no-longer clients', async () => {
    const p = await withClients()
    const results = await p.ok('partner', 'clients.search', { query: 'ltd' })
    expect(results.map((r) => [r.name, r.noLonger])).toEqual([
      ['Alder Bakeries Ltd', null],
      ['Birch & Sons Ltd', null],
      ['Fir Old Co Ltd', 'Dissolved']
    ])
    expect((await p.ok('partner', 'clients.search', { query: 'ltd', currentOnly: true })).map((r) => r.name)).not.toContain('Fir Old Co Ltd')
    expect((await p.ok('partner', 'clients.search', { query: 'ltd', excludeId: p.ids['Alder Bakeries Ltd'], limit: 1 })).map((r) => r.name)).toEqual(['Birch & Sons Ltd'])
    expect(await p.ok('partner', 'clients.search', { query: '  ' })).toEqual([])
  })

  it('says when the query is a client’s own name, ignoring Ltd and punctuation', async () => {
    const p = await withClients()
    const [hit] = await p.ok('partner', 'clients.search', { query: 'ALDER BAKERIES LIMITED' })
    expect(hit).toMatchObject({ name: 'Alder Bakeries Ltd', sameName: true })
    const [other] = await p.ok('partner', 'clients.search', { query: 'Birch Joinery' })
    expect(other).toMatchObject({ name: 'Birch & Sons Ltd', sameName: true, matchedOn: 'Former name Birch Joinery' })
    const [part] = await p.ok('partner', 'clients.search', { query: 'Alder' })
    expect(part.sameName).toBe(false)
  })

  it('finds only clients the person may see', async () => {
    const p = await withClients()
    expect((await p.ok('staff', 'clients.search', { query: 'cedar' })).map((r) => r.name)).toEqual([])
    expect((await p.ok('manager', 'clients.search', { query: 'cedar' })).map((r) => r.name)).toEqual(['Cedar Holdings LLP'])
  })
})
