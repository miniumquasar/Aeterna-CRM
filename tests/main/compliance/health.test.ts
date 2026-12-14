/**
 * The deadline health check (07 §23.4, C6.18): each check counted on a
 * practice seeded with made-up clients, live and no longer, on a fixed day
 * (Tuesday 27 October 2026); London's day, not UTC's; counts only, never a
 * name; and nothing written. Coverage (07 §29.7, C6.20): each live client's
 * latest and next period of every kind it gives, labelled, with the plan
 * problems' reason when one is missing, and its counts in the health check.
 * The background check's last run (C6.18d): returned, and late when more
 * than 7 hours old while the check runs; a fresh and a stale value.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@main/db/connection'
import { clearDeadlineFactSources, registerDeadlineFactSource, type SuppliedDeadlineFacts } from '@main/records/compliance'
import { setSetting } from '@main/db/settings'
import {
  DEADLINE_CHECK_LAST_RUN,
  DEADLINE_CHECK_LATE_AFTER_MS,
  DEADLINE_HEALTH_CHECKS,
  DEADLINE_HEALTH_SECTION_LABELS,
  deadlineCoverage,
  deadlineHealth,
  type CoverageOrigin,
  type CoveragePeriod,
  type DeadlineHealthCheck,
  type DeadlineHealthCheckId
} from '@main/records/compliance/health'
import { listPeriods } from '@main/records/compliance/periods'
import { createTestDb } from '../../helpers/db'
import { NOW, TODAY, partner } from './helpers'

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

interface DeadlineOptions {
  origin?: 'generated' | 'manual' | 'imported'
  status?: 'open' | 'filed' | 'not_needed'
  source?: string
  rule?: string
  /** Kept as history (open, with no known outcome). */
  historic?: boolean
}

/** A made-up deadline (imported and open unless the options say otherwise), and its id. */
function deadline(clientId: number, kind: string, periodEnd: string, dueDate: string, o: DeadlineOptions = {}): number {
  const status = o.status ?? 'open'
  const r = db
    .prepare(
      `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, status, done_on, done_at, not_needed_reason, source, rule, historic)
       VALUES (?, ?, ?, ?, 'Made up for the test', ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      clientId,
      kind,
      periodEnd,
      dueDate,
      o.origin ?? 'imported',
      status,
      status === 'filed' ? dueDate : null,
      status === 'open' ? null : `${dueDate}T12:00:00.000Z`,
      status === 'not_needed' ? 'Made up for the test' : null,
      o.source ?? '',
      o.rule ?? '',
      o.historic ? 1 : 0
    )
  return Number(r.lastInsertRowid)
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
    expect(health.coverage).toEqual({ clients: 0, unexplained: 0, kinds: [], reasons: [] })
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

  it('H14: a period of account taken as shortened by a bare year-end edit after accounts on file', () => {
    const marchYearEnd = { year_end_month: 3, year_end_day: 31, incorporation_date: '2015-06-01' }
    /** A company with its accounts to 31 March 2026 filed, and the service given (running unless `active` is 0). */
    const filed = (values: Record<string, Value>, serviceName = 'accounts', active = 1): number => {
      const id = client({ ...marchYearEnd, ...values })
      service(id, serviceName, active)
      deadline(id, 'accounts', '2026-03-31', '2026-12-31', { status: 'filed' })
      return id
    }
    const accounts = filed({})
    const ct = filed({}, 'ct600')
    const stopped = filed({}, 'accounts', 0)
    const former = filed({ status: 'former_client' })
    expect(check('H14')).toMatchObject({ unit: 'periods', count: 0, parts: [] })

    // The year end changed to 31 December with no period recorded: the period after the accounts on file runs to it.
    const toDecember = db.prepare('UPDATE clients SET year_end_month = 12, year_end_day = 31 WHERE id = ?')
    toDecember.run(accounts)
    expect(check('H14')).toMatchObject({ unit: 'periods', count: 1 })
    for (const id of [stopped, former]) toDecember.run(id)
    expect(check('H14').count).toBe(1)
    toDecember.run(ct)
    expect(check('H14').count).toBe(2)
  })

  describe('H16 to H18: the year in progress and roll-forward (07 §36.9, C15.9b)', () => {
    const marchYearEnd = { year_end_month: 3, year_end_day: 31, incorporation_date: '2015-06-01' }
    /** A company with a March year end and the services given, running. */
    const company = (services: string[], values: Record<string, Value> = {}): number => {
      const id = client({ ...marchYearEnd, ...values })
      for (const s of services) service(id, s)
      return id
    }

    it('H16: an annual chain with no row for its period under way fails; one with the row, in any status or origin, passes', () => {
      // The year to 31 March 2027 is under way on 27 October 2026.
      deadline(company(['accounts']), 'accounts', '2027-03-31', '2027-12-31', { origin: 'generated' })
      deadline(company(['accounts']), 'accounts', '2027-03-31', '2027-12-31', { status: 'filed' })
      service(company([]), 'accounts', 0)
      service(formerClient(marchYearEnd), 'accounts')
      company(['vat'], { vat_stagger: '1' })
      expect(check('H16')).toMatchObject({ unit: 'clients', count: 0, parts: [] })

      company(['accounts'])
      // The year ended 31 March 2026 is stored, but not the year under way.
      const lastYearOnly = company(['accounts', 'ct600'])
      deadline(lastYearOnly, 'accounts', '2026-03-31', '2026-12-31', { origin: 'generated' })
      deadline(lastYearOnly, 'ct600', '2026-03-31', '2027-03-31', { origin: 'generated' })
      const person = client({ type: 'individual' })
      service(person, 'self_assessment')
      expect(check('H16')).toMatchObject({
        unit: 'clients',
        count: 3,
        parts: [
          { kind: 'accounts', count: 2 },
          { kind: 'ct600', count: 1 },
          { kind: 'ct_payment', count: 1 },
          { kind: 'self_assessment', count: 1 }
        ]
      })

      // Stored, the period under way passes.
      deadline(person, 'self_assessment', '2027-04-05', '2028-01-31', { origin: 'generated' })
      expect(check('H16')).toMatchObject({ count: 2 })
      expect(check('H16').parts.some((p) => p.kind === 'self_assessment')).toBe(false)
    })

    it('H17: a chain whose latest closed row has no live successor while the rules give one fails; a live one or a stated reason passes', () => {
      const rolled = company(['accounts'])
      deadline(rolled, 'accounts', '2026-03-31', '2026-12-31', { status: 'filed' })
      deadline(rolled, 'accounts', '2027-03-31', '2027-12-31', { origin: 'generated' })
      // The service is no longer running: the rules give no next one, which is the reason.
      const ended = company([])
      service(ended, 'accounts', 0)
      deadline(ended, 'accounts', '2026-03-31', '2026-12-31', { status: 'filed' })
      // Other deadlines and VAT returns are not chains that roll forward after a close.
      const other = company(['vat'], { vat_stagger: '1' })
      deadline(other, 'other', '2026-03-31', '2026-04-30', { status: 'filed' })
      deadline(other, 'vat_return', '2026-06-30', '2026-08-07', { status: 'filed' })
      const former = formerClient(marchYearEnd)
      service(former, 'accounts')
      deadline(former, 'accounts', '2026-03-31', '2026-12-31', { status: 'filed' })
      expect(check('H17')).toMatchObject({ unit: 'clients', count: 0, parts: [] })

      // Filed, then marked not needed, and nothing after it.
      const nothingNext = company(['accounts'])
      deadline(nothingNext, 'accounts', '2025-03-31', '2025-12-31', { status: 'filed' })
      deadline(nothingNext, 'accounts', '2026-03-31', '2026-12-31', { status: 'not_needed' })
      // The successor is kept as history, not live.
      const inHistory = company(['accounts', 'ct600'])
      deadline(inHistory, 'accounts', '2024-03-31', '2024-12-31', { status: 'filed' })
      deadline(inHistory, 'accounts', '2025-03-31', '2025-12-31', { origin: 'generated', historic: true })
      // A later row the rules retired is no close, and no successor either.
      deadline(inHistory, 'ct600', '2025-03-31', '2026-03-31', { status: 'filed' })
      deadline(inHistory, 'ct600', '2026-03-31', '2027-03-31', { origin: 'generated', status: 'not_needed', rule: 'retired:ct600.12m@1' })
      expect(check('H17')).toMatchObject({
        unit: 'clients',
        count: 2,
        parts: [
          { kind: 'accounts', count: 2 },
          { kind: 'ct600', count: 1 }
        ]
      })

      // The next one stored live puts it right.
      deadline(nothingNext, 'accounts', '2027-03-31', '2027-12-31', { origin: 'generated' })
      expect(check('H17')).toMatchObject({
        count: 1,
        parts: [
          { kind: 'accounts', count: 1 },
          { kind: 'ct600', count: 1 }
        ]
      })
    })

    it('H18: filed confirmation statements filed more than 14 days before their made-up-to date', () => {
      const id = client()
      // Made up to 1 June: filed on that day, 14 days before it, and after it; none early.
      deadline(id, 'confirmation_statement', '2026-06-01', '2026-06-01', { status: 'filed' })
      deadline(id, 'confirmation_statement', '2025-06-01', '2025-05-18', { status: 'filed' })
      deadline(client(), 'confirmation_statement', '2026-06-01', '2026-06-10', { status: 'filed' })
      // Open, or a former client's: not counted.
      deadline(client(), 'confirmation_statement', '2027-06-01', '2026-03-01')
      deadline(formerClient(), 'confirmation_statement', '2026-06-01', '2026-03-01', { status: 'filed' })
      expect(check('H18')).toMatchObject({ unit: 'deadlines', count: 0, parts: [] })

      // Filed on 1 March, or 15 days before, for a period ending 1 June: made up early, with no date recorded.
      deadline(id, 'confirmation_statement', '2024-06-01', '2024-03-01', { status: 'filed' })
      deadline(client(), 'confirmation_statement', '2026-06-01', '2026-05-17', { status: 'filed' })
      expect(check('H18')).toMatchObject({ unit: 'deadlines', count: 2 })
    })
  })

  describe('H12 and H13: deadlines kept by hand that the rules disagree with (07 §36.6, §36.9, C15.17)', () => {
    const marchYearEnd = { year_end_month: 3, year_end_day: 31, incorporation_date: '2015-06-01' }
    /** A company with a March year end and the services given (running unless `active` is 0). */
    const company = (services: string[], values: Record<string, Value> = {}, active = 1): number => {
      const id = client({ ...marchYearEnd, ...values })
      for (const s of services) service(id, s, active)
      return id
    }
    const OVERRIDE = { origin: 'manual', rule: 'manual:override:generated:accounts.private.9m@2026.13' } as const
    const BY_HAND = { origin: 'manual', rule: 'manual' } as const

    it('counts manual statutory rows off the rules (H12) and those the rules give another due date (H13), overrides included, by kind', () => {
      // The rules give accounts to 31 March 2026 due 31 December 2026: kept by hand with that date, nothing to say.
      deadline(company(['accounts']), 'accounts', '2026-03-31', '2026-12-31', OVERRIDE)
      // An *other* row, a filed row and a former client's row are never counted.
      const quiet = company(['accounts'])
      deadline(quiet, 'other', '2026-12-31', '2027-01-15', { ...BY_HAND, source: 'manual:1' })
      deadline(quiet, 'self_assessment', '2025-04-05', '2026-01-31', { ...BY_HAND, status: 'filed' })
      deadline(company(['accounts'], { status: 'former_client' }), 'accounts', '2026-03-31', '2027-01-31', OVERRIDE)
      // Generated and imported rows are the plan's own business, not these checks'.
      deadline(company(['accounts']), 'accounts', '2026-03-31', '2027-01-31', { origin: 'generated', rule: 'accounts.private.9m@2026.13' })
      expect(check('H12')).toMatchObject({ unit: 'deadlines', count: 0, parts: [] })
      expect(check('H13')).toMatchObject({ unit: 'deadlines', count: 0, parts: [] })

      // A month's extension by hand: the rules still give 31 December.
      deadline(company(['accounts']), 'accounts', '2026-03-31', '2027-01-31', OVERRIDE)
      // A VAT return added by hand years ahead, a few days off the rules' date: the rules are asked about its own period end.
      deadline(company(['vat'], { vat_stagger: '1' }), 'vat_return', '2031-03-31', '2031-05-10', BY_HAND)
      // A Self Assessment return added by hand for a company: the rules give none.
      deadline(company(['accounts']), 'self_assessment', '2026-04-05', '2027-01-31', BY_HAND)
      // An override whose service has stopped: the rules no longer give its key.
      deadline(company(['accounts'], {}, 0), 'accounts', '2026-03-31', '2027-01-31', OVERRIDE)
      expect(check('H12')).toMatchObject({
        unit: 'deadlines',
        count: 2,
        parts: [
          { kind: 'accounts', count: 1 },
          { kind: 'self_assessment', count: 1 }
        ]
      })
      expect(check('H13')).toMatchObject({
        unit: 'deadlines',
        count: 2,
        parts: [
          { kind: 'accounts', count: 1 },
          { kind: 'vat_return', count: 1 }
        ]
      })
    })

    it('counts exactly what the plan notes: the row put back on the rules’ date, or marked not needed, passes', () => {
      const id = deadline(company(['accounts']), 'accounts', '2026-03-31', '2027-01-31', OVERRIDE)
      const off = deadline(company(['accounts']), 'self_assessment', '2026-04-05', '2027-01-31', BY_HAND)
      expect([check('H12').count, check('H13').count]).toEqual([1, 1])
      db.prepare("UPDATE deadlines SET due_date = '2026-12-31' WHERE id = ?").run(id)
      db.prepare("UPDATE deadlines SET status = 'not_needed', not_needed_reason = 'Not needed', done_at = '2026-10-27T12:00:00.000Z' WHERE id = ?").run(off)
      expect([check('H12').count, check('H13').count]).toEqual([0, 0])
    })
  })

  describe('H9 to H11: stopped, winding-down and former clients (07 §36.5, §36.9, C15.21a)', () => {
    const marchYearEnd = { year_end_month: 3, year_end_day: 31, incorporation_date: '2015-06-01' }
    /** A company with a March year end, quarterly VAT to March, June, September and December, and accounts and VAT running. */
    const company = (values: Record<string, Value> = {}): number => {
      const id = client({ ...marchYearEnd, vat_stagger: '1', ...values })
      service(id, 'accounts')
      service(id, 'vat')
      return id
    }
    /** The open hmrc_after_stop issue (or another flag, or a resolved one) the plan raises on an HMRC row. */
    function flag(clientId: number, deadlineId: number, kind = 'hmrc_after_stop', status = 'open'): void {
      db.prepare(
        `INSERT INTO data_issues (dedupe_key, source, kind, severity, status, title, client_id, entity, entity_id)
         VALUES (?, 'hmrc', ?, 'warning', ?, 'Made up for the test', ?, 'deadline', ?)`
      ).run(`hmrc:${clientId}:${kind}:${deadlineId}`, kind, status, clientId, String(deadlineId))
    }
    const HMRC = { origin: 'generated', rule: 'vat.hmrc@2026.12' } as const
    const RULES = { origin: 'generated', rule: 'vat.quarterly@1' } as const

    it('H9, H9a and H9b: open rows whose period opens after the day the business ceased, by where they came from', () => {
      const ceased = company({ status: 'ceased', ceased_on: '2026-06-30' })
      // Periods opening on or before 30 June 2026 are kept: the final VAT quarter, and the accounts under way.
      deadline(ceased, 'vat_return', '2026-06-30', '2026-08-07', RULES)
      deadline(ceased, 'accounts', '2027-03-31', '2027-12-31', { origin: 'generated', rule: 'accounts.private.9m@2026.13' })
      const started = deadline(ceased, 'other', '2026-08-31', '2026-09-30', { origin: 'manual', rule: 'manual', source: 'manual:1' })
      db.prepare("UPDATE deadlines SET period_start = '2026-06-01' WHERE id = ?").run(started)
      // Closed rows, and rows of a client with no ceased_on, are never counted.
      deadline(ceased, 'vat_return', '2028-06-30', '2028-08-07', { ...RULES, status: 'not_needed' })
      const undated = company({ status: 'ceased' })
      deadline(undated, 'vat_return', '2026-12-31', '2027-02-07', RULES)
      // An HMRC row with no flag, or with its flag resolved, or another flag, is HMRC's to say.
      flag(ceased, deadline(ceased, 'vat_return', '2027-06-30', '2027-08-07', HMRC), 'hmrc_after_stop', 'resolved')
      flag(ceased, deadline(ceased, 'vat_return', '2027-09-30', '2027-11-07', HMRC), 'hmrc_still_open')
      deadline(ceased, 'vat_return', '2027-12-31', '2028-02-07', HMRC)
      // A former client's rows are hidden, so they are H11's.
      deadline(company({ status: 'former_client', ceased_on: '2026-06-30' }), 'vat_return', '2026-12-31', '2027-02-07', RULES)
      for (const id of ['H9', 'H9a', 'H9b'] as const) expect(check(id)).toMatchObject({ unit: 'deadlines', count: 0, parts: [] })

      // Worked out by the rules after the stop: a VAT quarter, and the next year's accounts.
      deadline(ceased, 'vat_return', '2026-09-30', '2026-11-07', RULES)
      deadline(ceased, 'accounts', '2028-03-31', '2028-12-31', { origin: 'generated', rule: 'accounts.private.9m@2026.13' })
      // HMRC still lists a quarter after the stop, and the plan flagged it.
      const hmrcRow = deadline(ceased, 'vat_return', '2026-12-31', '2027-02-07', HMRC)
      flag(ceased, hmrcRow)
      // Kept from the workbook, and added by hand later.
      deadline(ceased, 'vat_return', '2027-03-31', '2027-05-07')
      deadline(ceased, 'other', '2027-01-31', '2027-02-28', { origin: 'manual', rule: 'manual', source: 'manual:2' })
      // A live client with the date recorded is checked the same way.
      deadline(company({ ceased_on: '2026-09-30' }), 'vat_return', '2026-12-31', '2027-02-07', RULES)

      expect(check('H9')).toMatchObject({
        unit: 'deadlines',
        count: 3,
        parts: [
          { kind: 'accounts', count: 1 },
          { kind: 'vat_return', count: 2 }
        ]
      })
      expect(check('H9a')).toMatchObject({ unit: 'deadlines', count: 1, parts: [{ kind: 'vat_return', count: 1 }] })
      expect(check('H9b')).toMatchObject({
        unit: 'deadlines',
        count: 2,
        parts: [
          { kind: 'vat_return', count: 1 },
          { kind: 'other', count: 1 }
        ]
      })

      // Filed (HMRC received the final return), the flagged row is no longer open, and passes.
      db.prepare("UPDATE deadlines SET status = 'filed', done_on = '2027-01-15', done_at = '2027-01-15T12:00:00.000Z' WHERE id = ?").run(hmrcRow)
      expect(check('H9a').count).toBe(0)
    })

    it('H10: ceased, dissolved and Companies House-dissolved clients with no date the business ceased', () => {
      client({ status: 'ceased', ceased_on: '2026-06-30' })
      client({ status: 'dissolved', ceased_on: '2026-06-30' })
      formerClient()
      client({ status: 'dormant' })
      client()
      expect(check('H10')).toMatchObject({ unit: 'clients', count: 0, parts: [] })

      client({ status: 'ceased' })
      client({ status: 'dissolved', trading_ceased_on: '2026-03-31' })
      dissolvedCompany()
      expect(check('H10')).toMatchObject({ unit: 'clients', count: 3, parts: [] })
    })

    it('H11: former clients with open deadlines hidden from every list, by kind', () => {
      const quiet = formerClient()
      deadline(quiet, 'accounts', '2026-03-31', '2026-12-31', { status: 'filed' })
      deadline(quiet, 'accounts', '2025-03-31', '2025-12-31', { historic: true })
      // A winding-down or live client's open rows are on the lists.
      deadline(client({ status: 'ceased' }), 'accounts', '2026-03-31', '2026-12-31')
      deadline(dissolvedCompany(), 'accounts', '2026-03-31', '2026-12-31')
      deadline(client(), 'accounts', '2026-03-31', '2026-12-31')
      expect(check('H11')).toMatchObject({ unit: 'clients', count: 0, parts: [] })

      const former = formerClient()
      deadline(former, 'accounts', '2026-03-31', '2026-12-31')
      deadline(former, 'vat_return', '2026-09-30', '2026-11-07', { origin: 'generated' })
      deadline(former, 'vat_return', '2026-12-31', '2027-02-07', { origin: 'generated' })
      deadline(formerClient({ ceased_on: '2026-06-30' }), 'accounts', '2027-03-31', '2027-12-31', { origin: 'generated' })
      expect(check('H11')).toMatchObject({
        unit: 'clients',
        count: 2,
        parts: [
          { kind: 'accounts', count: 2 },
          { kind: 'vat_return', count: 2 }
        ]
      })
    })
  })

  describe('H15: periods and due dates differing from Companies House (07 §36.7, §36.9, C15.32e)', () => {
    const marchYearEnd = { year_end_month: 3, year_end_day: 31, incorporation_date: '2015-06-01' }
    /** What Companies House's fact source supplies for a company, the periods' facts among it (C15.32a). */
    type ChFacts = SuppliedDeadlineFacts & { chAccountsNextMadeUpTo?: string; chLastAccountsPeriod?: { startsOn: string; endsOn: string } }
    /** What the fake Companies House source supplies, by client id, as its fact source does while its data is under 30 days old. */
    const supplied = new Map<number, ChFacts>()
    /** The last accounts filed, as Companies House has them: the year to 31 Mar 2025, as on the clients' files. */
    const LAST = { startsOn: '2024-04-01', endsOn: '2025-03-31' }
    /** Companies House agrees with a 31 March year end: the year to 31 Mar 2026 next, due 31 Dec 2026. */
    const AGREES = { chLastAccountsPeriod: LAST, chAccountsNextMadeUpTo: '2026-03-31', chAccountsNextDue: '2026-12-31' }
    /** A company with a March year end, its accounts running, and what Companies House supplies for it. */
    const company = (facts: ChFacts, values: Record<string, Value> = {}): number => {
      const id = client({ ...marchYearEnd, ...values })
      service(id, 'accounts')
      supplied.set(id, facts)
      return id
    }
    /** The notes the Accounting periods card lists for each live client, counted. */
    const cardNotes = (ids: readonly number[]): number => ids.reduce((n, id) => n + (listPeriods(db, partner, { clientId: id }, NOW).companiesHouse ?? []).length, 0)

    beforeEach(() => {
      supplied.clear()
      registerDeadlineFactSource({
        id: 'integrations.companiesHouse.test',
        supply: (_db, clientIds) => new Map(clientIds.filter((id) => supplied.has(id)).map((id) => [id, supplied.get(id)!]))
      })
    })

    it('counts each period or accounts due date Companies House gives otherwise, as the Accounting periods card notes them', () => {
      const agrees = company(AGREES)
      // No year end on the file: there are no periods to compare.
      const noYearEnd = company({ ...AGREES, chAccountsNextDue: '2026-11-30' }, { year_end_month: null, year_end_day: null })
      // A former client's differences are not counted.
      company({ ...AGREES, chAccountsNextMadeUpTo: '2026-06-30', chAccountsNextDue: '2027-03-31' }, { status: 'former_client' })
      expect(check('H15')).toMatchObject({ unit: 'periods', count: 0, parts: [] })

      // The next period extended to 30 June 2026 at Companies House: ch_period_differs (next).
      const extended = company({ ...AGREES, chAccountsNextMadeUpTo: '2026-06-30', chAccountsNextDue: '2027-03-31' })
      // The accounts for the year to 31 Mar 2026 due a month earlier at Companies House: ch_due_differs.
      const dueEarlier = company({ ...AGREES, chAccountsNextDue: '2026-11-30' })
      // The last accounts filed made up to 31 Dec 2024: ch_period_differs (last).
      const lastShortened = company({ chLastAccountsPeriod: { startsOn: '2024-04-01', endsOn: '2024-12-31' } })
      const live = [agrees, noYearEnd, extended, dueEarlier, lastShortened]
      expect(check('H15')).toMatchObject({ unit: 'periods', count: 3, parts: [] })
      expect(cardNotes(live)).toBe(3)

      // Companies House's date used as an override of the open accounts row ends the due note.
      deadline(dueEarlier, 'accounts', '2026-03-31', '2026-11-30', { origin: 'manual', rule: 'manual:override:generated:accounts.private.9m@2026.13' })
      expect(check('H15').count).toBe(2)
      expect(cardNotes(live)).toBe(2)
    })

    it('counts only what Companies House’s fact source supplies, and nothing once it supplies nothing', () => {
      company({ ...AGREES, chAccountsNextMadeUpTo: '2026-06-30', chAccountsNextDue: '2027-03-31' })
      expect(check('H15').count).toBe(1)
      clearDeadlineFactSources()
      expect(check('H15').count).toBe(0)
    })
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
    deadlineCoverage(db, NOW)
    expect(everything()).toBe(before)
    expect((db.prepare('SELECT total_changes() AS n').get() as { n: number }).n).toBe(changes)

    expect(health.checks.filter((c) => c.count > 0).map((c) => c.id)).toEqual(['H1', 'H2', 'H5', 'year_end_missing', 'sa_no_route', 'paye_gives_nothing', 'ct_without_service', 'vat_period_month_out'])
    expect(check('H1').parts).toEqual([{ text: 'Quarterly - Mar', count: 1 }])
    const text = JSON.stringify(health)
    for (const name of names) expect(text).not.toContain(name)
    expect(text).not.toMatch(/"(id|client_id|clientId|name|code)":\s*\d/)
  })
})

describe('HMRC’s data readiness (07 §29.3): before HMRC feeds deadlines', () => {
  const READINESS: DeadlineHealthCheckId[] = ['vat_no_valid_vrn', 'vat_number_shared', 'mtd_no_nino', 'vat_no_registration_date', 'mtd_no_postcode']
  /** A sealed value's shape (the column only checks it); the count never opens it. */
  const SEALED_NINO = 'v1:made-up-for-the-test'

  it('comes last, in its own section, which the panel lists as Before HMRC feeds deadlines', () => {
    const checks = deadlineHealth(db, NOW).checks
    expect(checks.slice(-READINESS.length).map((c) => c.id)).toEqual(READINESS)
    expect(checks.filter((c) => c.section === 'hmrc_readiness').map((c) => c.id)).toEqual(READINESS)
    expect(checks.filter((c) => !READINESS.includes(c.id)).every((c) => c.section === 'deadlines')).toBe(true)
    expect(DEADLINE_HEALTH_SECTION_LABELS.hmrc_readiness).toBe('Before HMRC feeds deadlines')
  })

  it('a running VAT service and no valid VAT number', () => {
    service(client({ vat_number: null }), 'vat')
    service(client({ vat_number: '   ' }), 'vat')
    service(client({ vat_number: '123456788' }), 'vat') // fails the check digits
    service(client({ vat_number: '12345' }), 'vat')
    service(client({ vat_number: 'GB 123 4567 82' }), 'vat')
    service(client({ vat_number: '987654321' }), 'vat', 0)
    service(client(), 'accounts')
    service(formerClient(), 'vat')
    service(dissolvedCompany({ vat_number: '12345' }), 'vat')
    expect(check('vat_no_valid_vrn')).toMatchObject({ section: 'hmrc_readiness', unit: 'clients', count: 4, parts: [] })
  })

  it('VAT numbers on more than one live client, matched in their tidy form', () => {
    client({ vat_number: 'GB123456782' })
    client({ vat_number: '123 4567 82' })
    client({ vat_number: 'gb123456782' })
    client({ vat_number: '222222227' })
    formerClient({ vat_number: '222222227' })
    client({ vat_number: '333333389' })
    dissolvedCompany({ vat_number: '333333389' })
    client({ vat_number: '12345' })
    client({ vat_number: '12345' })
    client({ vat_number: '111111162' })
    client({ vat_number: 'GB111111162' })
    const shared = check('vat_number_shared')
    expect(shared).toMatchObject({ section: 'hmrc_readiness', unit: 'vat_numbers', parts: [] })
    // 123456782 on three and 111111162 on two (both pass the check digits); a number also on a former client or a dissolved company is held by one live client; 12345 is not a VAT number.
    expect(shared.count).toBe(2)
  })

  it('Making Tax Digital for Income Tax with no NINO, and with no postcode', () => {
    service(client({ type: 'sole_trader', nino_enc: SEALED_NINO, postcode: 'ZZ1 1ZZ' }), 'mtd_income_tax')
    service(client({ type: 'sole_trader' }), 'mtd_income_tax')
    service(client({ type: 'individual', nino_enc: SEALED_NINO, postcode: '  ' }), 'mtd_income_tax')
    service(client({ type: 'individual' }), 'mtd_income_tax', 0)
    service(client({ type: 'individual' }), 'self_assessment')
    service(formerClient({ type: 'individual' }), 'mtd_income_tax')
    expect(check('mtd_no_nino')).toMatchObject({ section: 'hmrc_readiness', unit: 'clients', count: 1 })
    expect(check('mtd_no_postcode')).toMatchObject({ section: 'hmrc_readiness', unit: 'clients', count: 2 })
  })

  it('a running VAT service and no VAT registration date', () => {
    service(client({ vat_number: '123456782' }), 'vat')
    service(client({ vat_number: '223456789', vat_registered_on: '2019-04-01' }), 'vat')
    service(client(), 'vat', 0)
    service(formerClient(), 'vat')
    expect(check('vat_no_registration_date')).toMatchObject({ section: 'hmrc_readiness', unit: 'clients', count: 1 })
  })

  it('writes nothing, and gives counts only', () => {
    const vat = client({ vat_number: '123456788' })
    service(vat, 'vat')
    client({ vat_number: '123456782' })
    client({ vat_number: '123456782' })
    service(client({ type: 'sole_trader' }), 'mtd_income_tax')

    const before = everything()
    const changes = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    const health = deadlineHealth(db, NOW)
    expect(everything()).toBe(before)
    expect((db.prepare('SELECT total_changes() AS n').get() as { n: number }).n).toBe(changes)

    expect(health.checks.filter((c) => c.section === 'hmrc_readiness').map((c) => [c.id, c.count])).toEqual([
      ['vat_no_valid_vrn', 1],
      ['vat_number_shared', 1],
      ['mtd_no_nino', 1],
      ['vat_no_registration_date', 1],
      ['mtd_no_postcode', 1]
    ])
    const text = JSON.stringify(health)
    for (const number of ['123456788', '123456782']) expect(text).not.toContain(number)
  })
})

describe('coverage: each live client’s latest and next period of every kind it gives', () => {
  const company = { year_end_month: 3, year_end_day: 31, incorporation_date: '2014-06-02' }
  const VAT_REASON = 'Add the VAT periods (the stagger) to the client’s record to work out the VAT return deadlines.'
  const CT_REASON = 'Corporation Tax returns are for companies: check the type of client, or the Corporation Tax service.'
  const period = (deadlineId: number, periodEnd: string, dueDate: string, status: CoveragePeriod['status'], from: CoverageOrigin): CoveragePeriod => ({ deadlineId, periodEnd, dueDate, status, from })
  const origins = (counts: Partial<Record<CoverageOrigin | 'none', number>>): Record<CoverageOrigin | 'none', number> => ({ hmrc: 0, rule: 0, import: 0, manual: 0, none: 0, ...counts })

  it('a client with both, each labelled; ones with a stated reason; none with neither and no reason; counted in the health check', () => {
    const both = client({ ...company, vat_stagger: '1' })
    service(both, 'accounts')
    service(both, 'vat')
    deadline(both, 'accounts', '2025-03-31', '2025-12-31', { status: 'filed' })
    const accountsLatest = deadline(both, 'accounts', '2026-03-31', '2026-12-31', { status: 'filed' })
    const accountsNext = deadline(both, 'accounts', '2027-03-31', '2027-12-31', { origin: 'generated' })
    deadline(both, 'vat_return', '2026-06-30', '2026-08-07', { status: 'filed' })
    const vatLatest = deadline(both, 'vat_return', '2026-09-30', '2026-11-07', { origin: 'generated', rule: 'vat.hmrc@2026.12' })
    deadline(both, 'vat_return', '2027-03-31', '2027-05-07', { origin: 'generated' })
    const vatNext = deadline(both, 'vat_return', '2026-12-31', '2027-02-07', { origin: 'manual' })

    // The VAT service with no VAT periods: nothing stored, and the plan problem says why.
    const stated = client()
    service(stated, 'vat')
    // The same, with the workbook's last return: the latest is there, the next is missing, with the reason.
    const halfStated = client()
    service(halfStated, 'vat')
    const imported = deadline(halfStated, 'vat_return', '2026-06-30', '2026-08-07', { status: 'filed' })
    // Corporation Tax for a person: the return and the payment both carry the reason.
    const wrongType = client({ type: 'individual' })
    service(wrongType, 'ct600')

    // History and retired rows are left out; a register gives the payroll year end; a row filed early is no next.
    const history = client(company)
    service(history, 'accounts')
    scheme(history, '123/H1', 'running')
    const accountsFiled = deadline(history, 'accounts', '2025-03-31', '2025-12-31', { origin: 'generated', status: 'filed' })
    deadline(history, 'accounts', '2026-03-31', '2026-12-31', { historic: true })
    const accountsOpen = deadline(history, 'accounts', '2027-03-31', '2027-12-31', { origin: 'generated' })
    const payrollFiled = deadline(history, 'payroll_year_end', '2025-04-05', '2025-04-19', { origin: 'generated', status: 'filed' })
    deadline(history, 'payroll_year_end', '2026-04-05', '2026-04-19', { origin: 'generated', status: 'not_needed', rule: 'retired:payroll_year_end.19apr@2026.11' })
    deadline(history, 'payroll_year_end', '2027-04-05', '2027-04-19', { origin: 'generated', status: 'filed' })

    // Not looked at: no deadline services, no longer a client, dissolved.
    service(client(), 'bookkeeping')
    service(formerClient({ vat_stagger: '1' }), 'vat')
    service(dissolvedCompany({ vat_stagger: '1' }), 'vat')

    expect(deadlineCoverage(db, NOW)).toEqual({
      today: TODAY,
      clients: 5,
      lines: [
        { clientId: both, kind: 'accounts', latest: period(accountsLatest, '2026-03-31', '2026-12-31', 'filed', 'import'), next: period(accountsNext, '2027-03-31', '2027-12-31', 'open', 'rule'), reason: null },
        { clientId: both, kind: 'vat_return', latest: period(vatLatest, '2026-09-30', '2026-11-07', 'open', 'hmrc'), next: period(vatNext, '2026-12-31', '2027-02-07', 'open', 'manual'), reason: null },
        { clientId: stated, kind: 'vat_return', latest: null, next: null, reason: VAT_REASON },
        { clientId: halfStated, kind: 'vat_return', latest: period(imported, '2026-06-30', '2026-08-07', 'filed', 'import'), next: null, reason: VAT_REASON },
        { clientId: wrongType, kind: 'ct600', latest: null, next: null, reason: CT_REASON },
        { clientId: wrongType, kind: 'ct_payment', latest: null, next: null, reason: CT_REASON },
        { clientId: history, kind: 'accounts', latest: period(accountsFiled, '2025-03-31', '2025-12-31', 'filed', 'rule'), next: period(accountsOpen, '2027-03-31', '2027-12-31', 'open', 'rule'), reason: null },
        { clientId: history, kind: 'payroll_year_end', latest: period(payrollFiled, '2025-04-05', '2025-04-19', 'filed', 'rule'), next: null, reason: null }
      ]
    })

    const neither = { explained: 0, unexplained: 0 }
    expect(deadlineHealth(db, NOW).coverage).toEqual({
      clients: 5,
      unexplained: 0,
      kinds: [
        { kind: 'accounts', clients: 2, latest: origins({ import: 1, rule: 1 }), next: origins({ rule: 2 }), neither },
        { kind: 'ct600', clients: 1, latest: origins({ none: 1 }), next: origins({ none: 1 }), neither: { explained: 1, unexplained: 0 } },
        { kind: 'ct_payment', clients: 1, latest: origins({ none: 1 }), next: origins({ none: 1 }), neither: { explained: 1, unexplained: 0 } },
        { kind: 'vat_return', clients: 3, latest: origins({ hmrc: 1, import: 1, none: 1 }), next: origins({ manual: 1, none: 2 }), neither: { explained: 1, unexplained: 0 } },
        { kind: 'payroll_year_end', clients: 1, latest: origins({ rule: 1 }), next: origins({ none: 1 }), neither }
      ],
      reasons: [
        { text: VAT_REASON, count: 2 },
        { text: CT_REASON, count: 1 }
      ]
    })
  })

  it('a client with neither a latest nor a next period, and no stated reason, fails the pass', () => {
    const fine = client({ ...company, vat_stagger: '1' })
    service(fine, 'vat')
    deadline(fine, 'vat_return', '2026-09-30', '2026-11-07', { origin: 'generated' })
    const nothingStored = client({ vat_stagger: '1' })
    service(nothingStored, 'vat')
    service(nothingStored, 'accounts')
    const onlyHistory = client({ vat_stagger: 'monthly' })
    service(onlyHistory, 'vat')
    deadline(onlyHistory, 'vat_return', '2026-09-30', '2026-11-07', { historic: true })

    expect(deadlineCoverage(db, NOW).lines.filter((l) => !l.latest && !l.next)).toEqual([
      { clientId: nothingStored, kind: 'accounts', latest: null, next: null, reason: 'Add the year end to the client’s record to work out the accounts deadline.' },
      { clientId: nothingStored, kind: 'vat_return', latest: null, next: null, reason: null },
      { clientId: onlyHistory, kind: 'vat_return', latest: null, next: null, reason: null }
    ])
    expect(deadlineHealth(db, NOW).coverage).toMatchObject({
      clients: 3,
      unexplained: 2,
      kinds: [
        { kind: 'accounts', clients: 1, neither: { explained: 1, unexplained: 0 } },
        { kind: 'vat_return', clients: 3, latest: origins({ rule: 1, none: 2 }), neither: { explained: 0, unexplained: 2 } }
      ]
    })
  })

  it('takes the day in London: a statement made up to 1 August is the latest late on 31 July (UTC), and the next an hour before', () => {
    const c = client({ incorporation_date: '2014-08-01' })
    service(c, 'confirmation_statement')
    const id = deadline(c, 'confirmation_statement', '2026-08-01', '2026-08-15', { origin: 'generated' })
    const lateEvening = new Date('2026-07-31T23:30:00Z')
    expect(deadlineCoverage(db, lateEvening)).toMatchObject({ today: '2026-08-01', lines: [{ kind: 'confirmation_statement', latest: { deadlineId: id }, next: null }] })
    expect(deadlineCoverage(db, new Date('2026-07-31T22:30:00Z'))).toMatchObject({ today: '2026-07-31', lines: [{ kind: 'confirmation_statement', latest: null, next: { deadlineId: id } }] })
  })
})

describe('the background deadline check is alive (07 §29.2, C6.18d)', () => {
  const HOUR = 60 * 60_000
  const ago = (hours: number): Date => new Date(NOW.getTime() - hours * HOUR)
  const finished = (at: Date | string): void => setSetting(db, DEADLINE_CHECK_LAST_RUN.group, DEADLINE_CHECK_LAST_RUN.key, at instanceof Date ? at.toISOString() : at)
  const late = (options: Parameters<typeof deadlineHealth>[2]): DeadlineHealthCheck => deadlineHealth(db, NOW, options).checks.find((c) => c.id === 'deadline_check_late')!

  it('is the last check of the deadlines section, counted in hours, and reads the settings value compliance.deadlineCheck.lastRunAt', () => {
    expect(DEADLINE_CHECK_LAST_RUN).toEqual({ group: 'compliance', key: 'deadlineCheck.lastRunAt' })
    const deadlines = deadlineHealth(db, NOW).checks.filter((c) => c.section === 'deadlines')
    expect(deadlines.at(-1)).toMatchObject({ id: 'deadline_check_late', unit: 'hours', count: 0, parts: [] })
    expect(deadlineHealth(db, NOW).backgroundCheck).toEqual({ lastRunAt: null, late: false })
  })

  it('a fresh value: finished an hour ago, while running for a day, passes and is returned', () => {
    finished(ago(1))
    const health = deadlineHealth(db, NOW, { checkRunningSince: ago(24) })
    expect(health.backgroundCheck).toEqual({ lastRunAt: ago(1).toISOString(), late: false })
    expect(late({ checkRunningSince: ago(24) }).count).toBe(0)
    // Six hours and fifty-nine minutes is still within the seven.
    finished(new Date(NOW.getTime() - 7 * HOUR + 60_000))
    expect(late({ checkRunningSince: ago(24) }).count).toBe(0)
  })

  it('a stale value: last finished more than 7 hours ago while the app has been open fails, with the whole hours', () => {
    finished(ago(9.5))
    const health = deadlineHealth(db, NOW, { checkRunningSince: ago(24) })
    expect(health.backgroundCheck).toEqual({ lastRunAt: ago(9.5).toISOString(), late: true })
    expect(late({ checkRunningSince: ago(24) }).count).toBe(9)
    // Just over seven hours is late.
    finished(new Date(NOW.getTime() - DEADLINE_CHECK_LATE_AFTER_MS - 1))
    expect(late({ checkRunningSince: ago(24) }).count).toBe(7)
  })

  it('never finished while running for more than 7 hours fails; counted from when it started running', () => {
    expect(late({ checkRunningSince: ago(8) }).count).toBe(8)
    expect(deadlineHealth(db, NOW, { checkRunningSince: ago(8) }).backgroundCheck).toEqual({ lastRunAt: null, late: true })
    expect(late({ checkRunningSince: ago(2) }).count).toBe(0)
  })

  it('an old value is not late when the app opened less than 7 hours ago, nor while the check is not running (the app closed)', () => {
    finished(ago(72))
    expect(late({ checkRunningSince: ago(3) }).count).toBe(0)
    expect(deadlineHealth(db, NOW, { checkRunningSince: ago(3) }).backgroundCheck).toEqual({ lastRunAt: ago(72).toISOString(), late: false })
    expect(late({}).count).toBe(0)
    expect(late({ checkRunningSince: null }).count).toBe(0)
    expect(deadlineHealth(db, NOW).backgroundCheck).toEqual({ lastRunAt: ago(72).toISOString(), late: false })
  })

  it('a value that is not a time is taken as never finished', () => {
    finished('not a time')
    expect(deadlineHealth(db, NOW, { checkRunningSince: ago(8) }).backgroundCheck).toEqual({ lastRunAt: null, late: true })
    setSetting(db, DEADLINE_CHECK_LAST_RUN.group, DEADLINE_CHECK_LAST_RUN.key, 42)
    expect(deadlineHealth(db, NOW, { checkRunningSince: ago(2) }).backgroundCheck).toEqual({ lastRunAt: null, late: false })
  })

  it('reads the value and writes nothing', () => {
    finished(ago(9))
    const changes = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    deadlineHealth(db, NOW, { checkRunningSince: ago(24) })
    expect((db.prepare('SELECT total_changes() AS n').get() as { n: number }).n).toBe(changes)
  })
})
