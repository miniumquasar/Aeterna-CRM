/**
 * The deadline health check (07 §23.4, C6.18): each check counted on a
 * practice seeded with made-up clients, live and no longer, on a fixed day
 * (Tuesday 27 October 2026); London's day, not UTC's; counts only, never a
 * name; and nothing written.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@main/db/connection'
import { clearDeadlineFactSources, registerDeadlineFactSource, type SuppliedDeadlineFacts } from '@main/records/compliance'
import { DEADLINE_HEALTH_CHECKS, deadlineHealth, type DeadlineHealthCheck, type DeadlineHealthCheckId } from '@main/records/compliance/health'
import { createTestDb } from '../../helpers/db'
import { NOW, TODAY } from './helpers'

let db: Db
let made = 0

type Value = string | number | null

/** A made-up client; live (active) unless `status` or `company_status` says otherwise. */
function client(values: Record<string, Value> = {}): number {
  made += 1
  const row: Record<string, Value> = { code: `HC${String(made).padStart(4, '0')}`, name: `Hazel Example ${made} Ltd`, type: 'company', status: 'active', ...values }
  const columns = Object.keys(row)
  const r = db.prepare(`INSERT INTO clients (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row))
  return Number(r.lastInsertRowid)
}

const formerClient = (values: Record<string, Value> = {}): number => client({ ...values, status: 'former_client' })
const dissolvedCompany = (values: Record<string, Value> = {}): number => client({ ...values, company_status: ' Dissolved ' })

function service(clientId: number, name: string, active = 1): void {
  db.prepare('INSERT INTO client_services (client_id, service, active) VALUES (?, ?, ?)').run(clientId, name, active)
}

function deadline(clientId: number, kind: string, periodEnd: string, dueDate: string, o: { origin?: 'generated' | 'manual' | 'imported'; status?: 'open' | 'filed'; source?: string } = {}): void {
  const filed = o.status === 'filed'
  db.prepare(
    `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, status, done_on, done_at, source)
     VALUES (?, ?, ?, ?, 'Made up for the test', ?, ?, ?, ?, ?)`
  ).run(clientId, kind, periodEnd, dueDate, o.origin ?? 'imported', filed ? 'filed' : 'open', filed ? dueDate : null, filed ? `${dueDate}T12:00:00.000Z` : null, o.source ?? '')
}

function scheme(clientId: number, reference: string, status: string, cisContractor = 0): void {
  db.prepare('INSERT INTO payroll_schemes (client_id, paye_reference, status, cis_contractor) VALUES (?, ?, ?, ?)').run(clientId, reference, status, cisContractor)
}

function saRegistration(clientId: number, status: string, routes: string[]): void {
  db.prepare('INSERT INTO sa_registrations (client_id, status, filing_routes) VALUES (?, ?, ?)').run(clientId, status, JSON.stringify(routes))
}

const check = (id: DeadlineHealthCheckId, now: Date = NOW): DeadlineHealthCheck => deadlineHealth(db, now).checks.find((c) => c.id === id)!

/** Every table's rows, to show nothing changed. */
function everything(): string {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>
  return JSON.stringify(tables.map((t) => [t.name, db.prepare(`SELECT * FROM "${t.name}"`).all()]))
}

beforeEach(() => {
  ;({ db } = createTestDb())
  clearDeadlineFactSources()
})
afterEach(() => clearDeadlineFactSources())

describe('the deadline health check', () => {
  it('gives every check, in order, at zero on a practice with no clients, for London’s today', () => {
    const health = deadlineHealth(db, NOW)
    expect(health.today).toBe(TODAY)
    expect(health.checks.map((c) => c.id)).toEqual([...DEADLINE_HEALTH_CHECKS])
    expect(health.checks.every((c) => c.count === 0 && c.parts.length === 0 && c.title.length > 0 && c.causes.length > 0)).toBe(true)
  })

  it('H1: live clients whose workbook VAT periods text could not be read, with the texts', () => {
    client({ notes: 'VAT periods in the workbook: Jan/Apr/Jul/Oct' })
    client({ notes: 'Pays by direct debit · VAT periods in the workbook: Jan/Apr/Jul/Oct · VAT scheme in the workbook: Flat rate' })
    client({ notes: 'VAT periods in the workbook: Q1' })
    client({ vat_stagger: '2', notes: 'Earlier note' })
    client({ notes: 'No VAT' })
    formerClient({ notes: 'VAT periods in the workbook: Mar' })
    dissolvedCompany({ notes: 'VAT periods in the workbook: Mar' })
    expect(check('H1')).toMatchObject({
      unit: 'clients',
      count: 3,
      parts: [
        { text: 'Jan/Apr/Jul/Oct', count: 2 },
        { text: 'Q1', count: 1 }
      ]
    })
  })

  it('H2 and H2b: VAT evidence with no VAT service, and with the service recorded as not running', () => {
    client({ vat_number: '123456789' })
    service(client({ vat_stagger: '1' }), 'accounts')
    deadline(client(), 'vat_return', '2025-06-30', '2025-08-07')
    service(client({ vat_number: '223456789' }), 'vat')
    service(client({ vat_number: '323456789' }), 'vat', 0)
    const both = client({ vat_number: '423456789' })
    service(both, 'vat', 0)
    service(both, 'vat', 1)
    deadline(client(), 'vat_return', '2026-09-30', '2026-11-07', { origin: 'generated' })
    formerClient({ vat_number: '523456789' })
    service(dissolvedCompany({ vat_number: '623456789' }), 'vat', 0)
    expect(check('H2').count).toBe(3)
    expect(check('H2b').count).toBe(1)
  })

  it('H3: no VAT periods, though two or more period ends in one quarter cycle settle them', () => {
    const settled = client()
    deadline(settled, 'vat_return', '2025-03-31', '2025-05-07')
    deadline(settled, 'vat_return', '2025-06-30', '2025-08-07')
    deadline(client(), 'vat_return', '2025-03-31', '2025-05-07')
    const mixed = client()
    deadline(mixed, 'vat_return', '2025-03-31', '2025-05-07')
    deadline(mixed, 'vat_return', '2025-04-30', '2025-06-07')
    const known = client({ vat_stagger: '1' })
    deadline(known, 'vat_return', '2025-03-31', '2025-05-07')
    deadline(known, 'vat_return', '2025-06-30', '2025-08-07')
    const former = formerClient()
    deadline(former, 'vat_return', '2025-03-31', '2025-05-07')
    deadline(former, 'vat_return', '2025-06-30', '2025-08-07')
    expect(check('H3').count).toBe(1)
  })

  it('H4: a quarterly stagger that contradicts the months of an imported VAT return, once a client', () => {
    const wrong = client({ vat_stagger: '2' })
    deadline(wrong, 'vat_return', '2025-03-31', '2025-05-07')
    deadline(wrong, 'vat_return', '2025-06-30', '2025-08-07')
    deadline(client({ vat_stagger: '1' }), 'vat_return', '2025-06-30', '2025-08-07')
    deadline(client({ vat_stagger: '3' }), 'vat_return', '2025-03-31', '2025-05-07', { origin: 'generated' })
    deadline(client({ vat_stagger: 'monthly' }), 'vat_return', '2025-04-30', '2025-06-07')
    deadline(formerClient({ vat_stagger: '2' }), 'vat_return', '2025-03-31', '2025-05-07')
    expect(check('H4').count).toBe(1)
  })

  it('H5: open deadlines by kind, origin and due bucket, from London’s today', () => {
    const c = client()
    deadline(c, 'vat_return', '2026-08-31', '2026-10-26')
    deadline(c, 'vat_return', '2026-09-30', TODAY, { origin: 'generated' })
    deadline(c, 'vat_return', '2026-10-01', '2026-11-26', { origin: 'generated' })
    deadline(c, 'accounts', '2026-03-31', '2026-12-31', { origin: 'generated' })
    deadline(c, 'accounts', '2026-06-30', '2027-01-25', { origin: 'generated' })
    deadline(c, 'accounts', '2026-06-29', '2027-01-26')
    deadline(c, 'vat_return', '2026-06-30', '2026-08-07', { status: 'filed' })
    deadline(formerClient(), 'vat_return', '2026-08-31', '2026-10-26')
    expect(check('H5')).toMatchObject({
      unit: 'deadlines',
      count: 6,
      parts: [
        { kind: 'accounts', origin: 'generated', bucket: 'next_90_days', count: 2 },
        { kind: 'accounts', origin: 'imported', bucket: 'later', count: 1 },
        { kind: 'vat_return', origin: 'generated', bucket: 'next_30_days', count: 2 },
        { kind: 'vat_return', origin: 'imported', bucket: 'overdue', count: 1 }
      ]
    })
  })

  it('H5 takes the day in London: late on 31 July (UTC) is already 1 August there', () => {
    deadline(client(), 'vat_return', '2026-05-31', '2026-07-31')
    const lateEvening = new Date('2026-07-31T23:30:00Z')
    expect(deadlineHealth(db, lateEvening).today).toBe('2026-08-01')
    expect(check('H5', lateEvening).parts).toEqual([{ kind: 'vat_return', origin: 'imported', bucket: 'overdue', count: 1 }])
    expect(check('H5', new Date('2026-07-31T22:30:00Z')).parts).toEqual([{ kind: 'vat_return', origin: 'imported', bucket: 'next_30_days', count: 1 }])
  })

  it('H6: a gap between the last imported and the first worked-out period, by kind, and the clients with one', () => {
    const both = client({ vat_stagger: '1' })
    deadline(both, 'vat_return', '2025-06-30', '2025-08-07', { status: 'filed' })
    deadline(both, 'vat_return', '2026-09-30', '2026-11-07', { origin: 'generated' })
    deadline(both, 'accounts', '2024-03-31', '2024-12-31', { status: 'filed' })
    deadline(both, 'accounts', '2026-03-31', '2026-12-31', { origin: 'generated' })
    const monthly = client({ vat_stagger: 'monthly' })
    deadline(monthly, 'vat_return', '2026-07-31', '2026-09-07', { status: 'filed' })
    deadline(monthly, 'vat_return', '2026-09-30', '2026-11-07', { origin: 'generated' })
    const noGap = client({ vat_stagger: '1' })
    deadline(noGap, 'vat_return', '2026-06-30', '2026-08-07', { status: 'filed' })
    deadline(noGap, 'vat_return', '2026-09-30', '2026-11-07', { origin: 'generated' })
    const former = formerClient({ vat_stagger: '1' })
    deadline(former, 'vat_return', '2025-06-30', '2025-08-07', { status: 'filed' })
    deadline(former, 'vat_return', '2026-09-30', '2026-11-07', { origin: 'generated' })
    expect(check('H6')).toMatchObject({
      count: 2,
      parts: [
        { kind: 'accounts', count: 1 },
        { kind: 'vat_return', count: 2 }
      ]
    })
  })

  it('H7: imported kinds whose service is not running, so they will not recur', () => {
    deadline(client(), 'p11d', '2026-04-05', '2026-07-06', { status: 'filed' })
    const cis = client()
    service(cis, 'cis')
    deadline(cis, 'cis_return', '2026-09-05', '2026-09-19')
    const mtd = client({ type: 'sole_trader' })
    service(mtd, 'mtd_income_tax', 0)
    deadline(mtd, 'mtd_update', '2026-07-05', '2026-08-07')
    const trust = client({ type: 'trust' })
    deadline(trust, 'trust_return', '2025-04-05', '2026-01-31')
    deadline(trust, 'p11d', '2026-04-05', '2026-07-06')
    deadline(trust, 'p11d', '2025-04-05', '2025-07-06')
    deadline(client(), 'p11d', '2026-04-05', '2026-07-06', { origin: 'generated' })
    deadline(formerClient(), 'p11d', '2026-04-05', '2026-07-06')
    expect(check('H7')).toMatchObject({
      count: 3,
      parts: [
        { kind: 'trust_return', count: 1 },
        { kind: 'p11d', count: 2 },
        { kind: 'mtd_update', count: 1 }
      ]
    })
  })

  it('H8: two open rows for one obligation, but not two schemes on one date', () => {
    const keyed = client()
    deadline(keyed, 'payroll_year_end', '2026-04-05', '2026-04-19', { origin: 'generated', source: 'payroll:1' })
    deadline(keyed, 'payroll_year_end', '2026-04-05', '2026-04-19')
    const twoSchemes = client()
    deadline(twoSchemes, 'payroll_year_end', '2026-04-05', '2026-04-19', { origin: 'generated', source: 'payroll:2' })
    deadline(twoSchemes, 'payroll_year_end', '2026-04-05', '2026-04-19', { origin: 'generated', source: 'payroll:3' })
    const nearMiss = client()
    deadline(nearMiss, 'accounts', '2025-12-30', '2026-09-30')
    deadline(nearMiss, 'accounts', '2025-12-31', '2026-09-30', { origin: 'generated' })
    const oneFiled = client()
    deadline(oneFiled, 'accounts', '2025-12-30', '2026-09-30', { status: 'filed' })
    deadline(oneFiled, 'accounts', '2025-12-31', '2026-09-30', { origin: 'generated' })
    const monthApart = client()
    deadline(monthApart, 'vat_return', '2025-09-30', '2025-11-07')
    deadline(monthApart, 'vat_return', '2025-10-31', '2025-11-10')
    const former = formerClient()
    deadline(former, 'accounts', '2025-12-30', '2026-09-30')
    deadline(former, 'accounts', '2025-12-31', '2026-09-30', { origin: 'generated' })
    expect(check('H8')).toMatchObject({
      unit: 'pairs',
      count: 2,
      parts: [
        { kind: 'accounts', count: 1 },
        { kind: 'payroll_year_end', count: 1 }
      ]
    })
  })

  it('year end missing: a running service that needs one, by the kind it blocks', () => {
    service(client(), 'accounts')
    service(client({ type: 'charity' }), 'ct600')
    service(client({ type: 'sole_trader', vat_stagger: 'annual' }), 'vat')
    const both = client()
    service(both, 'accounts')
    service(both, 'ct600')
    service(client({ type: 'sole_trader' }), 'accounts')
    service(client({ type: 'sole_trader', vat_stagger: '1' }), 'vat')
    service(client({ year_end_month: 3, year_end_day: 31 }), 'accounts')
    service(client({ type: 'llp' }), 'ct600')
    service(client(), 'accounts', 0)
    service(formerClient(), 'accounts')
    expect(check('year_end_missing')).toMatchObject({
      count: 4,
      parts: [
        { kind: 'accounts', count: 2 },
        { kind: 'ct600', count: 2 },
        { kind: 'vat_return', count: 1 }
      ]
    })
  })

  it('confirmation statements off the Companies House cycle, only where Companies House’s data says so', () => {
    const company = (values: Record<string, Value> = {}): number => client({ incorporation_date: '2014-06-02', ...values })
    const anniversary = company()
    deadline(anniversary, 'confirmation_statement', '2027-06-02', '2027-06-16')
    const onCycle = company()
    deadline(onCycle, 'confirmation_statement', '2027-08-01', '2027-08-15', { origin: 'generated' })
    deadline(onCycle, 'confirmation_statement', '2028-08-01', '2028-08-15', { origin: 'generated' })
    const lastOneOpen = company()
    deadline(lastOneOpen, 'confirmation_statement', '2026-08-01', '2026-08-15')
    const filedOff = company()
    deadline(filedOff, 'confirmation_statement', '2027-06-02', '2027-06-16', { status: 'filed' })
    const unknown = company()
    deadline(unknown, 'confirmation_statement', '2027-06-02', '2027-06-16')
    const beforeIncorporation = company({ incorporation_date: '2026-09-01' })
    deadline(beforeIncorporation, 'confirmation_statement', '2027-09-01', '2027-09-15')
    const former = company({ status: 'former_client' })
    deadline(former, 'confirmation_statement', '2027-06-02', '2027-06-16')

    const supplied = new Map<number, SuppliedDeadlineFacts>([anniversary, onCycle, lastOneOpen, filedOff, former].map((id) => [id, { csMadeUpTo: '2026-08-01' }]))
    supplied.set(beforeIncorporation, { csMadeUpTo: '2026-08-01' })
    registerDeadlineFactSource({ id: 'integrations.test', supply: (_db, clientIds) => new Map(clientIds.filter((id) => supplied.has(id)).map((id) => [id, supplied.get(id)!])) })
    expect(check('cs_off_cycle').count).toBe(1)

    clearDeadlineFactSources()
    expect(check('cs_off_cycle').count).toBe(0)
  })

  it('Self Assessment registrations with no service and no own-agent route', () => {
    saRegistration(client({ type: 'individual' }), 'registered', ['other_agent'])
    saRegistration(client({ type: 'sole_trader' }), 'registered', [])
    saRegistration(client({ type: 'individual' }), 'registered', ['software', 'own_agent'])
    const withService = client({ type: 'individual' })
    saRegistration(withService, 'registered', ['other_agent'])
    service(withService, 'self_assessment')
    saRegistration(client({ type: 'individual' }), 'to_register', [])
    saRegistration(client(), 'registered', [])
    saRegistration(formerClient({ type: 'individual' }), 'registered', [])
    expect(check('sa_no_route').count).toBe(2)
  })

  it('PAYE schemes of unknown status that give no payroll year end', () => {
    scheme(client(), '123/A1', 'unknown')
    const twoUnknown = client()
    scheme(twoUnknown, '123/B1', 'unknown')
    scheme(twoUnknown, '123/B2', 'unknown', 1)
    const besideRunning = client()
    scheme(besideRunning, '123/C1', 'unknown')
    scheme(besideRunning, '123/C2', 'running')
    const withPayroll = client()
    scheme(withPayroll, '123/D1', 'unknown')
    service(withPayroll, 'payroll')
    scheme(client(), '123/E1', 'dormant')
    scheme(formerClient(), '123/F1', 'unknown')
    expect(check('paye_gives_nothing')).toMatchObject({ unit: 'schemes', count: 3 })
  })

  it('Corporation Tax evidence with no Corporation Tax service', () => {
    client({ ct_utr: '1234567890' })
    deadline(client(), 'ct_payment', '2025-03-31', '2026-01-01', { status: 'filed' })
    service(client({ ct_utr: '2234567890' }), 'ct600')
    service(client({ ct_utr: '3234567890' }), 'ct600', 0)
    client({ ct_utr: '   ' })
    deadline(client(), 'ct600', '2026-03-31', '2027-03-31', { origin: 'generated' })
    formerClient({ ct_utr: '4234567890' })
    expect(check('ct_without_service').count).toBe(2)
  })

  it('imported VAT returns a month out, their period end worked back from a due date after the 7th', () => {
    const c = client({ vat_stagger: '1' })
    deadline(c, 'vat_return', '2026-10-31', '2026-11-10')
    deadline(c, 'vat_return', '2026-06-30', '2026-08-07')
    deadline(c, 'vat_return', '2026-03-31', '2026-05-12', { status: 'filed' })
    deadline(client(), 'vat_return', '2026-11-30', '2026-12-31')
    deadline(client(), 'vat_return', '2025-07-31', '2025-08-11', { status: 'filed' })
    deadline(client(), 'vat_return', '2026-10-31', '2026-11-10', { origin: 'generated' })
    deadline(client({ vat_stagger: 'annual' }), 'vat_return', '2026-03-31', '2026-05-31')
    deadline(formerClient(), 'vat_return', '2026-10-31', '2026-11-10')
    expect(check('vat_period_month_out')).toMatchObject({ unit: 'deadlines', count: 3 })
  })

  it('writes nothing, and gives counts and the workbook’s VAT periods texts, never a name or a code', () => {
    const names: string[] = []
    const named = (values: Record<string, Value>): number => {
      const id = client(values)
      const r = db.prepare('SELECT name, code FROM clients WHERE id = ?').get(id) as { name: string; code: string }
      names.push(r.name, r.code)
      return id
    }
    const a = named({ notes: 'VAT periods in the workbook: Quarterly - Mar', vat_number: '123456789', ct_utr: '1234567890' })
    deadline(a, 'vat_return', '2026-10-31', '2026-11-10')
    deadline(a, 'vat_return', '2026-09-30', '2026-11-07', { origin: 'generated' })
    const b = named({ type: 'individual' })
    saRegistration(b, 'registered', ['other_agent'])
    scheme(b, '123/A1', 'unknown')
    service(named({}), 'accounts')

    const before = everything()
    const changes = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    const health = deadlineHealth(db, NOW)
    deadlineHealth(db, NOW)
    expect(everything()).toBe(before)
    expect((db.prepare('SELECT total_changes() AS n').get() as { n: number }).n).toBe(changes)

    expect(health.checks.filter((c) => c.count > 0).map((c) => c.id)).toEqual(['H1', 'H2', 'H5', 'year_end_missing', 'sa_no_route', 'paye_gives_nothing', 'ct_without_service', 'vat_period_month_out'])
    expect(check('H1').parts).toEqual([{ text: 'Quarterly - Mar', count: 1 }])
    const text = JSON.stringify(health)
    for (const name of names) expect(text).not.toContain(name)
    expect(text).not.toMatch(/"(id|client_id|clientId|name|code)":\s*\d/)
  })
})
