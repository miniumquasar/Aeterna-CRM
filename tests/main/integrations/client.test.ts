/**
 * The Companies House REST client (companies-house/client.ts): profiles,
 * officers, PSCs, filings and searches read from fixtures written by hand
 * from the public API's documented shapes; every failure in words a person
 * can act on; the pace kept inside Companies House's limit; and the way
 * out, through Chromium's network stack and so the PC's proxy (OD-16,
 * 04_TRD.md §10.6). No network: Electron's net.fetch is a stand-in here.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { companyNumber, natureOfControlLabel, officerRoleLabel, companyTypeLabel } from '@shared/contracts/integrations'
import { CompaniesHouseClient, CompaniesHouseError, RateLimiter, addressLine, filingDescription, parseProfile, personName, requireCompanyNumber } from '@main/integrations/companies-house/client'
import { fetchHttpGet, HttpUnreachable, type NetFetch } from '@main/integrations/companies-house/http'
import { alphaRoutes, fakeCompaniesHouse, filingsFixture, json, profileFixture, searchFixture } from './helpers'

/** Electron's net.fetch, played here: every call it gets, and how it answers. */
const net = vi.hoisted(() => ({
  calls: [] as Array<{ url: string; init: RequestInit }>,
  answer: null as null | ((url: string, init: RequestInit) => Promise<{ status: number; text(): Promise<string> }>)
}))
vi.mock('electron', () => ({
  net: {
    fetch: (url: string, init: RequestInit) => {
      net.calls.push({ url, init })
      if (!net.answer) throw new Error('No answer set for net.fetch in this test.')
      return net.answer(url, init)
    }
  }
}))
afterEach(() => {
  net.calls = []
  net.answer = null
})

describe('company numbers and names', () => {
  it('writes numbers as Companies House does', () => {
    expect(companyNumber('1234567')).toBe('01234567')
    expect(companyNumber(' sc 12345 ')).toBe('SC012345')
    expect(companyNumber('OC301234')).toBe('OC301234')
    expect(companyNumber(1234)).toBe('00001234')
    expect(companyNumber('X123')).toBeNull()
    expect(companyNumber('')).toBeNull()
    expect(companyNumber(null)).toBeNull()
    expect(() => requireCompanyNumber('junk!')).toThrow(/8 characters/)
  })

  it('writes officers’ names the usual way round, and the register’s words in plain English', () => {
    expect(personName('SMITH, John Paul')).toBe('John Paul Smith')
    expect(personName("O'BRIEN, mary-jane")).toBe("Mary-Jane O'Brien")
    expect(personName(null)).toBe('Someone')
    expect(officerRoleLabel('llp-designated-member')).toBe('Designated LLP member')
    expect(officerRoleLabel('something-new')).toBe('Something new')
    expect(companyTypeLabel('private-limited-guarant-nsc')).toBe('Private company limited by guarantee, no share capital')
    expect(natureOfControlLabel('ownership-of-shares-75-to-100-percent')).toBe('Owns 75% to 100% of the shares')
    expect(natureOfControlLabel('right-to-appoint-and-remove-directors-as-trust')).toBe('Can appoint or remove directors (as a trust)')
    expect(natureOfControlLabel('significant-influence-or-control-as-firm')).toBe('Significant influence or control (as a firm)')
    expect(addressLine({ premises: '1', address_line_1: 'High Street', locality: 'Leeds', postal_code: 'LS1 1AA' })).toBe('1 High Street, Leeds, LS1 1AA')
    expect(addressLine(undefined)).toBeNull()
  })
})

describe('reading a profile', () => {
  it('keeps what the app needs, with the dates, the year end and the red flags', () => {
    const p = parseProfile(profileFixture(), '01234567')
    expect(p).toMatchObject({
      companyNumber: '01234567',
      name: 'ALPHA TRADING LTD',
      status: 'active',
      statusLabel: 'Active',
      typeLabel: 'Private limited company',
      incorporatedOn: '2015-03-12',
      registeredOffice: '1 High Street, Leeds, West Yorkshire, LS1 1AA, England',
      registeredOfficeParts: { line1: '1 High Street', line2: null, town: 'Leeds', county: 'West Yorkshire', postcode: 'LS1 1AA', country: 'England' },
      sicCodes: ['62020'],
      accounts: { nextDue: '2027-12-31', overdue: false, lastMadeUpTo: '2026-03-31', lastType: 'micro-entity', referenceDate: { day: 31, month: 3 } },
      confirmationStatement: { nextDue: '2027-03-26', overdue: false, lastMadeUpTo: '2026-03-12' },
      redFlags: []
    })
    const troubled = parseProfile(profileFixture({ company_status: 'liquidation', company_status_detail: 'active-proposal-to-strike-off', accounts: { next_due: '2026-01-31', overdue: true }, has_insolvency_history: true }), '01234567')
    expect(troubled.redFlags).toEqual(['Proposal to strike off', 'In liquidation', 'Accounts overdue at Companies House', 'Insolvency history'])
    expect(troubled.accounts.referenceDate).toBeNull()
  })

  it('reads a date only when it is a real calendar day, as the columns made by 1.0.0 don’t refuse a month or day out of range (P1.40e)', () => {
    const impossible = parseProfile(
      profileFixture({
        date_of_creation: '2026-13-01',
        accounts: { next_due: '2026-00-10', overdue: true, last_accounts: { made_up_to: '2026-01-32' } },
        confirmation_statement: { next_due: '2026-02-30', overdue: false, last_made_up_to: '2025-02-29' }
      }),
      '01234567'
    )
    expect(impossible.incorporatedOn).toBeNull()
    expect(impossible.accounts).toMatchObject({ nextDue: null, lastMadeUpTo: null, overdue: true })
    expect(impossible.confirmationStatement).toMatchObject({ nextDue: null, lastMadeUpTo: null })
    expect(impossible.redFlags).toEqual(['Accounts overdue at Companies House'])
    const real = parseProfile(profileFixture({ date_of_creation: '2024-02-29', confirmation_statement: { next_due: '2027-03-26T00:00:00', last_made_up_to: '2026-03-12' } }), '01234567')
    expect(real.incorporatedOn).toBe('2024-02-29')
    expect(real.confirmationStatement).toMatchObject({ nextDue: '2027-03-26', lastMadeUpTo: '2026-03-12' })
  })

  it('describes filings in words', () => {
    const [accounts, cs, tm, inc] = filingsFixture.items.map((f) => filingDescription(f as Record<string, unknown>))
    expect(accounts).toBe('Accounts for a micro-entity, made up to 31 March 2026')
    expect(cs).toBe('Confirmation statement with no updates, made up to 12 March 2026')
    expect(tm).toBe("Mary-Jane O'Brien’s appointment ended")
    expect(inc).toBe('Incorporation')
    expect(filingDescription({ description: 'some-new-thing-with-extras', type: 'ZZ99' })).toBe('Some new thing')
  })
})

describe('the client', () => {
  it('reads a company, its officers, PSCs, filings and a search, sending the key as Companies House wants it', async () => {
    const ch = fakeCompaniesHouse(alphaRoutes())
    const client = new CompaniesHouseClient('my-key', { http: ch.http })
    const profile = await client.profile('1234567')
    expect(profile.name).toBe('ALPHA TRADING LTD')
    expect(ch.requests).toEqual(['/company/01234567'])
    expect(ch.keys).toEqual(['my-key'])

    const officers = await client.officers('01234567')
    expect(officers.total).toBe(3)
    // Current appointments first (a corporate officer keeps its registered name), resignations after.
    expect(officers.items.map((o) => [o.name, o.roleLabel, o.active])).toEqual([
      ['ALPHA SECRETARIES LIMITED', 'Corporate secretary', true],
      ['Jane Mary Smith', 'Director', true],
      ["Mary-Jane O'Brien", 'Director', false]
    ])
    expect(officers.items[1].dateOfBirth).toEqual({ month: 6, year: 1978 })

    const pscs = await client.pscs('01234567')
    expect(pscs.items.map((x) => [x.name, x.kindLabel, x.active])).toEqual([
      ['Mrs Jane Mary Smith', 'Individual', true],
      ['Beta Holdings Ltd', 'Corporate entity', false]
    ])
    expect(pscs.items[0].naturesOfControl).toEqual(['Owns 75% to 100% of the shares', 'Holds 75% to 100% of the voting rights', 'Can appoint or remove directors'])
    expect(pscs.items[1].naturesOfControl).toEqual(['Owns 25% to 50% of the shares (as a trust)'])

    const filings = await client.filings('01234567')
    expect(filings.total).toBe(4)
    expect(filings.items[0]).toMatchObject({ transactionId: 'MzAw', date: '2026-06-02', type: 'AA', pages: 4 })

    const found = await client.search('alpha')
    expect(found.map((r) => [r.companyNumber, r.title, r.statusLabel, r.address])).toEqual([
      ['01234567', 'ALPHA TRADING LTD', 'Active', '1 High Street, Leeds, LS1 1AA'],
      ['SC012345', 'BETA LTD', 'Dissolved', '2 Low Road, Glasgow']
    ])
    expect(ch.requests.at(-1)).toBe('/search/companies?q=alpha&items_per_page=20')
    expect(await client.search('   ')).toEqual([])
    expect(await client.test()).toEqual({ ok: true, message: 'The key works: Companies House answered.' })
  })

  it('turns each failure into a sentence a person can act on, keeping the status', async () => {
    const ch = fakeCompaniesHouse({
      '/company/00000401': json({}, 401),
      '/company/00000403': json({}, 403),
      '/company/00000429': json({}, 429),
      '/company/00000500': json({}, 502),
      '/company/00000200': { status: 200, body: 'not json' },
      '/company/00000000': json({ foo: 1 }),
      '/company/00000777': () => {
        throw new HttpUnreachable('ECONNRESET')
      },
      '/company/00000778': () => {
        throw new HttpUnreachable('timeout')
      }
    })
    const client = new CompaniesHouseClient('k', { http: ch.http })
    const failure = async (n: string): Promise<[number | null, string]> => {
      try {
        await client.profile(n)
        return [0, 'no error']
      } catch (err) {
        expect(err).toBeInstanceOf(CompaniesHouseError)
        return [(err as CompaniesHouseError).status, (err as Error).message]
      }
    }
    expect(await failure('00000401')).toEqual([401, 'Companies House refused the API key. Check it in Settings → Companies House.'])
    expect((await failure('00000403'))[0]).toBe(403)
    expect(await failure('00000404')).toEqual([404, 'Not found at Companies House.'])
    expect(await failure('00000429')).toEqual([429, 'Companies House asked the app to slow down. Try again in five minutes.'])
    expect((await failure('00000500'))[1]).toMatch(/having trouble \(it answered 502\)/)
    expect((await failure('00000200'))[1]).toMatch(/couldn’t read/)
    expect((await failure('00000000'))[1]).toMatch(/no status or name/)
    expect((await failure('00000777'))[1]).toBe('Companies House couldn’t be reached (ECONNRESET). Check the internet connection and try again.')
    expect((await failure('00000778'))[1]).toMatch(/didn’t answer in time/)
    expect(await client.test()).toMatchObject({ ok: false })
  })

  it('stays inside 600 requests in five minutes', async () => {
    let now = 0
    const limiter = new RateLimiter(3, 1000, () => now)
    const ch = fakeCompaniesHouse(alphaRoutes())
    const client = new CompaniesHouseClient('k', { http: ch.http, limiter })
    await client.profile('01234567')
    await client.profile('01234567')
    await client.profile('01234567')
    await expect(client.profile('01234567')).rejects.toMatchObject({ status: 429, message: 'Too many requests to Companies House just now. Try again in a few minutes.' })
    expect(ch.requests).toHaveLength(3)
    now = 1000
    await client.profile('01234567')
    expect(client.remainingRequests).toBe(2)
  })
})

describe('the way out (OD-16)', () => {
  /** A fetch that answers only when it's given up: the call's signal is its one way to end. */
  const hanging: NetFetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })))
    })

  it('goes through Electron’s net.fetch by default, so the PC’s proxy settings apply, keeping nothing in the HTTP cache and following no redirect', async () => {
    net.answer = async () => ({ status: 200, text: async () => JSON.stringify(searchFixture) })
    const client = new CompaniesHouseClient('my-key', { base: 'https://api.company-information.service.gov.uk' })
    const found = await client.search('alpha', 5)
    expect(found.map((r) => r.companyNumber)).toEqual(['01234567', 'SC012345'])
    expect(net.calls).toHaveLength(1)
    const [{ url, init }] = net.calls
    expect(url).toBe('https://api.company-information.service.gov.uk/search/companies?q=alpha&items_per_page=5')
    expect(init).toMatchObject({ method: 'GET', cache: 'no-store', redirect: 'error', headers: { Authorization: `Basic ${Buffer.from('my-key:').toString('base64')}`, Accept: 'application/json' } })
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.signal?.aborted).toBe(false)
  })

  it('gives a call up after its time, the reply’s body included, as “didn’t answer in time”', async () => {
    const get = fetchHttpGet(hanging)
    const err = await get('https://api.company-information.service.gov.uk/company/01234567', {}, 20).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(HttpUnreachable)
    expect((err as Error).message).toBe('timeout')
    expect((err as Error).cause).toMatchObject({ name: 'AbortError' })

    // Headers came back, then the body stopped half-way.
    const halfway = fetchHttpGet(async (_url, init) => ({ status: 200, text: () => hanging('', init).then(() => '') }))
    await expect(halfway('https://api.company-information.service.gov.uk/company/01234567', {}, 20)).rejects.toMatchObject({ message: 'timeout' })

    net.answer = (url, init) => hanging(url, init)
    const client = new CompaniesHouseClient('k', { timeoutMs: 20 })
    await expect(client.profile('01234567')).rejects.toMatchObject({ status: null, message: 'Companies House didn’t answer in time. Check the internet connection and try again.' })
  })

  it('turns a failure on the way (the proxy, the network) into “couldn’t be reached”, saying what Chromium said', async () => {
    const refused = new TypeError('net::ERR_PROXY_CONNECTION_FAILED')
    net.answer = async () => {
      throw refused
    }
    const get = fetchHttpGet()
    const err = await get('https://api.company-information.service.gov.uk/company/01234567', {}, 1000).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(HttpUnreachable)
    expect((err as Error).message).toBe('net::ERR_PROXY_CONNECTION_FAILED')
    expect((err as Error).cause).toBe(refused)

    const client = new CompaniesHouseClient('k')
    await expect(client.profile('01234567')).rejects.toMatchObject({
      status: null,
      message: 'Companies House couldn’t be reached (net::ERR_PROXY_CONNECTION_FAILED). Check the internet connection and try again.'
    })
  })

  it('opens no connection of its own beside Chromium’s, which would go round the proxy', () => {
    for (const file of ['src/main/integrations/companies-house/http.ts', 'src/main/integrations/companies-house/client.ts']) {
      const code = readFileSync(resolve(__dirname, '../../..', file), 'utf8')
      expect(code, file).not.toMatch(/from 'node:(https?|net|tls)'|require\('(node:)?(https?|net|tls)'\)/)
    }
  })
})
