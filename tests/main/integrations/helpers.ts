/**
 * Shared set-up for the integrations domain's tests: a practice called
 * through the real registry on a fixed day, a stand-in Companies House that
 * answers from fixtures written by hand from the public API's documented
 * shapes, and made-up clients. Nothing here reaches the network.
 */
import type { Role } from '@shared/domain/roles'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import type { HttpGet, HttpResponse } from '@main/integrations/companies-house/http'
import { configureCompaniesHouseWatch } from '@main/ipc/integrations'
import { actorFor, createTestDb, type TestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

export const NOW = new Date('2026-10-27T10:00:00Z')
export const TODAY = '2026-10-27'

/** A company profile as GET /company/{number} returns it. */
export function profileFixture(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    company_name: 'ALPHA TRADING LTD',
    company_number: '01234567',
    company_status: 'active',
    type: 'ltd',
    jurisdiction: 'england-wales',
    date_of_creation: '2015-03-12',
    registered_office_address: { premises: '1', address_line_1: 'High Street', locality: 'Leeds', region: 'West Yorkshire', postal_code: 'LS1 1AA', country: 'England' },
    sic_codes: ['62020'],
    accounts: {
      accounting_reference_date: { day: '31', month: '03' },
      next_due: '2027-12-31',
      overdue: false,
      next_made_up_to: '2027-03-31',
      last_accounts: { made_up_to: '2026-03-31', type: 'micro-entity', period_start_on: '2025-04-01', period_end_on: '2026-03-31' }
    },
    confirmation_statement: { next_due: '2027-03-26', overdue: false, next_made_up_to: '2027-03-12', last_made_up_to: '2026-03-12' },
    has_charges: false,
    has_insolvency_history: false,
    can_file: true,
    links: { self: '/company/01234567', filing_history: '/company/01234567/filing-history', officers: '/company/01234567/officers', persons_with_significant_control: '/company/01234567/persons-with-significant-control' },
    ...over
  }
}

export const officersFixture = {
  active_count: 2,
  resigned_count: 1,
  total_results: 3,
  items: [
    { name: 'SMITH, Jane Mary', officer_role: 'director', appointed_on: '2015-03-12', nationality: 'British', occupation: 'Company Director', country_of_residence: 'England', date_of_birth: { month: 6, year: 1978 }, address: { premises: '1', address_line_1: 'High Street', locality: 'Leeds', postal_code: 'LS1 1AA' }, links: { officer: { appointments: '/officers/abc/appointments' } } },
    { name: 'ALPHA SECRETARIES LIMITED', officer_role: 'corporate-secretary', appointed_on: '2015-03-12', address: { address_line_1: '2 Low Road', locality: 'York' } },
    { name: "O'BRIEN, mary-jane", officer_role: 'director', appointed_on: '2016-01-01', resigned_on: '2020-06-30', nationality: 'Irish' }
  ]
}

export const pscsFixture = {
  active_count: 1,
  ceased_count: 1,
  total_results: 2,
  items: [
    { name: 'Mrs Jane Mary Smith', kind: 'individual-person-with-significant-control', natures_of_control: ['ownership-of-shares-75-to-100-percent', 'voting-rights-75-to-100-percent', 'right-to-appoint-and-remove-directors'], notified_on: '2016-04-06', nationality: 'British', country_of_residence: 'England', date_of_birth: { month: 6, year: 1978 } },
    { name: 'Beta Holdings Ltd', kind: 'corporate-entity-person-with-significant-control', natures_of_control: ['ownership-of-shares-25-to-50-percent-as-trust'], notified_on: '2016-04-06', ceased_on: '2019-01-31', ceased: true }
  ]
}

export const filingsFixture = {
  total_count: 4,
  filing_history_status: 'filing-history-available',
  items: [
    { transaction_id: 'MzAw', date: '2026-06-02', type: 'AA', category: 'accounts', description: 'accounts-with-accounts-type-micro-entity', description_values: { made_up_date: '2026-03-31' }, pages: 4, barcode: 'X1' },
    { transaction_id: 'MzAx', date: '2026-03-20', type: 'CS01', category: 'confirmation-statement', description: 'confirmation-statement-with-no-updates', description_values: { made_up_date: '2026-03-12' }, pages: 3 },
    { transaction_id: 'MzAy', date: '2020-07-02', type: 'TM01', category: 'officers', description: 'termination-director-company-with-name-termination-date', description_values: { officer_name: "O'BRIEN, Mary-Jane", termination_date: '2020-06-30' }, pages: 1 },
    { transaction_id: 'MzAz', date: '2015-03-12', type: 'NEWINC', category: 'incorporation', description: 'incorporation-company', pages: 20 }
  ]
}

export const searchFixture = {
  total_results: 2,
  items: [
    { company_number: '01234567', title: 'ALPHA TRADING LTD', company_status: 'active', company_type: 'ltd', date_of_creation: '2015-03-12', address_snippet: '1 High Street, Leeds, LS1 1AA', kind: 'searchresults#company' },
    { company_number: 'SC012345', title: 'BETA LTD', company_status: 'dissolved', company_type: 'ltd', date_of_creation: '2010-01-01', address: { address_line_1: '2 Low Road', locality: 'Glasgow' } }
  ]
}

export interface FakeCompaniesHouse {
  http: HttpGet
  /** Every request made, as its path with query. */
  requests: string[]
  /** Answers by path: a status and a body (JSON), or a function. */
  routes: Record<string, HttpResponse | ((url: URL, headers: Record<string, string>) => HttpResponse | Promise<HttpResponse>)>
  /** The key every request carried, or null. */
  keys: Array<string | null>
}

/** A stand-in Companies House: answers from `routes` by path ('/company/01234567'); anything else is 404. */
export function fakeCompaniesHouse(routes: FakeCompaniesHouse['routes'] = {}): FakeCompaniesHouse {
  const fake: FakeCompaniesHouse = {
    requests: [],
    keys: [],
    routes,
    http: async (url, headers) => {
      const u = new URL(url)
      fake.requests.push(`${u.pathname}${u.search}`)
      const auth = headers.Authorization ?? ''
      fake.keys.push(auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString('utf8').replace(/:$/, '') : null)
      const route = fake.routes[u.pathname]
      if (!route) return { status: 404, body: JSON.stringify({ errors: [{ error: 'company-profile-not-found', type: 'ch:service' }] }) }
      return typeof route === 'function' ? route(u, headers) : route
    }
  }
  return fake
}

export const json = (body: unknown, status = 200): HttpResponse => ({ status, body: JSON.stringify(body) })

/** The usual company, with its officers, PSCs and filings. */
export function alphaRoutes(over: Record<string, unknown> = {}): FakeCompaniesHouse['routes'] {
  return {
    '/company/01234567': json(profileFixture(over)),
    '/company/01234567/officers': json(officersFixture),
    '/company/01234567/persons-with-significant-control': json(pscsFixture),
    '/company/01234567/filing-history': json(filingsFixture),
    '/search/companies': json(searchFixture)
  }
}

export interface Practice extends TestDb {
  ipc: TestIpc
  ch: FakeCompaniesHouse
  as(role: Role): TestIpc
  ok<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<Res<C>>
  refused<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<{ code: string; message: string; field?: string }>
  /** A made-up client added through the clients domain's own channels (as a partner). */
  client(name: string, values?: Record<string, unknown>, type?: string): Promise<number>
  audit(action: string): Array<{ actor_name: string; summary: string | null; client_id: number | null; before: unknown; after: unknown }>
  notifications(): Array<{ kind: string; title: string; recipient_id: number | null; audience: string | null; subject_key: string | null; done_at: string | null }>
  issues(): Array<{ dedupe_key: string; status: string; title: string; client_id: number | null }>
  setNow(at: Date): void
}

export function practice(options: { readOnly?: boolean; routes?: FakeCompaniesHouse['routes'] } = {}): Practice {
  const base = createTestDb()
  const ch = fakeCompaniesHouse(options.routes ?? alphaRoutes())
  configureCompaniesHouseWatch({ http: { http: ch.http }, paceMs: 0, backOffMs: 0 })
  let now = NOW
  const ipc = createTestIpc(base.db, { now: () => now, readOnly: options.readOnly })
  const as = (role: Role): TestIpc => {
    ipc.signInAs(role)
    return ipc
  }
  const p: Practice = {
    ...base,
    ipc,
    ch,
    as,
    async ok(role, channel, req) {
      return as(role).ok(channel, req)
    },
    async refused(role, channel, req) {
      const r = await as(role).call(channel, req)
      if (r.ok) throw new Error(`${channel} was allowed for ${role}, but should have been refused.`)
      return r.error
    },
    async client(name, values = {}, type = 'company') {
      const { id } = await p.ok('partner', 'clients.quickAdd', { name, type: type as never, assignedToId: (values.assignedToId as number | undefined) ?? null })
      const rest = { ...values }
      delete rest.assignedToId
      if (Object.keys(rest).length) await p.ok('partner', 'clients.update', { id, values: rest })
      return id
    },
    audit(action) {
      return (base.db.prepare('SELECT actor_name, summary, client_id, before_json, after_json FROM audit_log WHERE action = ? ORDER BY id').all(action) as Array<{ actor_name: string; summary: string | null; client_id: number | null; before_json: string | null; after_json: string | null }>).map((r) => ({
        actor_name: r.actor_name,
        summary: r.summary,
        client_id: r.client_id,
        before: r.before_json ? JSON.parse(r.before_json) : null,
        after: r.after_json ? JSON.parse(r.after_json) : null
      }))
    },
    notifications() {
      return base.db.prepare('SELECT kind, title, recipient_id, audience, subject_key, done_at FROM notifications ORDER BY id').all() as ReturnType<Practice['notifications']>
    },
    issues() {
      return base.db.prepare('SELECT dedupe_key, status, title, client_id FROM data_issues ORDER BY id').all() as ReturnType<Practice['issues']>
    },
    setNow(at) {
      now = at
    }
  }
  return p
}

export const staff = actorFor('staff')
export const manager = actorFor('manager')
export const partner = actorFor('partner')

/** A saved, working key for the practice (the fake accepts any key). */
export async function withKey(p: Practice, key = 'a-made-up-rest-key-0123456789'): Promise<void> {
  await p.ok('manager', 'companiesHouse.saveSettings', { apiKey: key })
}
