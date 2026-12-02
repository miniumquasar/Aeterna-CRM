import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '@main/auth/service'
import { bindSession } from '@main/ipc/context'
import { clearDeadlineFactSources, regenerateAllDeadlines, regenerateDeadlines, registerDeadlineFactSource, type SuppliedDeadlineFacts } from '@main/records/compliance'
import { clientFactsRow, deadlineFacts, loadFacts, type ClientFactsRow } from '@main/records/compliance/facts'
import { VAT_EVIDENCE_WITHOUT_SERVICE, confirmationMadeUpTo, type DeadlineFacts } from '@shared/domain/deadlines'
import { NOW, TODAY, partner, practice, type Practice } from './helpers'

const ALDER = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567' }

/** The facts the client's own records give, and nothing else. */
const RECORD_KEYS = ['companyNumber', 'incorporationDate', 'payrollSchemes', 'pensions', 'sa', 'services', 'type', 'vatStagger', 'yearEnd']

/** The same, for a client with accounts on file: an ended accounts row the rules made (P7.26). */
const WITH_ACCOUNTS_ON_FILE = [...RECORD_KEYS, 'accountsOnFile'].sort()

interface Call {
  clientIds: readonly number[]
  today: string
}

/** A source that supplies `facts` for the clients named, and records each call. */
function source(id: string, facts: Record<number, SuppliedDeadlineFacts>, calls: Call[] = []): Call[] {
  registerDeadlineFactSource({
    id,
    supply(_db, clientIds, today) {
      calls.push({ clientIds: [...clientIds], today })
      return new Map(Object.entries(facts).map(([clientId, f]) => [Number(clientId), f]))
    }
  })
  return calls
}

describe('facts other domains supply to the deadline rules', () => {
  let p: Practice
  let alder: number
  let birch: number
  const rows = (...ids: number[]): ClientFactsRow[] => ids.map((id) => clientFactsRow(p.db, id)!)
  const factsOf = (id: number) => deadlineFacts(loadFacts(p.db, rows(id), NOW).get(id)!)

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', ALDER, ['accounts', 'confirmation_statement'])
    birch = await p.client('Birch Joinery Ltd', { ...ALDER, companyNumber: '07654321' }, ['confirmation_statement'])
  })
  afterEach(() => clearDeadlineFactSources())

  it('gives the facts as before while no source is registered', () => {
    const facts = loadFacts(p.db, rows(alder), NOW).get(alder)!
    expect(facts.supplied).toEqual({})
    expect(Object.keys(deadlineFacts(facts)).sort()).toEqual(WITH_ACCOUNTS_ON_FILE)
    expect(deadlineFacts(facts).accountsOnFile).toEqual(['2026-03-31'])
  })

  it('passes what a registered source supplies on to deadlineFacts(), for its own client only', () => {
    source('integrations.test', { [alder]: { csMadeUpTo: '2026-08-01', chAccountsNextDue: '2026-12-31' } })
    expect(factsOf(alder)).toMatchObject({ type: 'company', incorporationDate: '2014-06-02', csMadeUpTo: '2026-08-01', chAccountsNextDue: '2026-12-31' })
    expect(Object.keys(factsOf(birch)).sort()).toEqual(RECORD_KEYS)
  })

  it('reads each source once for every client loaded, with the London day the facts are for', () => {
    const one = source('integrations.one', { [alder]: { csMadeUpTo: '2026-08-01' } })
    const two = source('integrations.two', { [birch]: { csMadeUpTo: '2026-02-01' } })
    const facts = loadFacts(p.db, rows(alder, birch), NOW)
    expect(one).toEqual([{ clientIds: [alder, birch], today: TODAY }])
    expect(two).toEqual([{ clientIds: [alder, birch], today: TODAY }])
    expect(deadlineFacts(facts.get(alder)!).csMadeUpTo).toBe('2026-08-01')
    expect(deadlineFacts(facts.get(birch)!).csMadeUpTo).toBe('2026-02-01')
    // 23:30 UTC in summer is half past midnight in London: the next day.
    loadFacts(p.db, rows(alder), new Date('2026-06-30T23:30:00Z'))
    expect(one.at(-1)!.today).toBe('2026-07-01')

    // The whole practice's recheck reads them once too, not once a client.
    one.length = 0
    two.length = 0
    regenerateAllDeadlines(p.db, { actor: partner, now: NOW })
    expect(one.map((c) => c.clientIds)).toEqual([[alder, birch]])
    expect(two.map((c) => c.clientIds)).toEqual([[alder, birch]])
    // Nobody to read for, no call.
    expect(loadFacts(p.db, [], NOW).size).toBe(0)
    expect(one).toHaveLength(1)
  })

  it('gives every source the London day of the check, not the clock’s, however the check is run', async () => {
    // Years from any day the tests run on, so the clock's day can't pass for it.
    const far = new Date('2031-02-14T12:00:00Z')
    const calls = source('integrations.test', { [alder]: { csMadeUpTo: '2030-08-01' } })
    regenerateDeadlines(p.db, alder, { actor: partner, now: far })
    expect(calls).toEqual([{ clientIds: [alder], today: '2031-02-14' }])
    regenerateAllDeadlines(p.db, { actor: partner, now: far })
    expect(calls.at(-1)).toEqual({ clientIds: [alder, birch], today: '2031-02-14' })
    // The client file's deadlines, through the channel, on the day the app says it is (signed in that day, so the session is current).
    p.setNow(far)
    bindSession(p.ipc.senderId, createSession(p.db, partner.id, far))
    await p.ipc.ok('deadlines.forClient', { clientId: alder })
    expect(calls.at(-1)).toEqual({ clientIds: [alder], today: '2031-02-14' })
    expect(calls).toHaveLength(3)
  })

  it('reads a source’s fresh-only fact as fresh or not on the check’s day', () => {
    // Like Companies House's: checked on 1 February 2031, made up to 1 August 2030, used only while fresh and not after the day.
    const calls: Call[] = []
    registerDeadlineFactSource({
      id: 'integrations.fresh',
      supply(_db, clientIds, today) {
        calls.push({ clientIds: [...clientIds], today })
        return new Map([[alder, { csMadeUpTo: confirmationMadeUpTo({ companiesHouse: { madeUpTo: '2030-08-01', checkedOn: '2031-02-01' } }, today) }]])
      }
    })
    const statements = (): Array<[string, string]> =>
      p
        .deadlines(alder)
        .filter((r) => r.kind === 'confirmation_statement' && r.status === 'open')
        .map((r) => [r.period_end, r.due_date])
    // Thirteen days after the check, the made-up-to date holds, so the next statement follows it, not the anniversary of incorporation.
    regenerateDeadlines(p.db, alder, { actor: partner, now: new Date('2031-02-14T12:00:00Z') })
    expect(calls.at(-1)!.today).toBe('2031-02-14')
    expect(statements()).toContainEqual(['2031-08-01', '2031-08-15'])
    expect(statements()).not.toContainEqual(['2031-06-02', '2031-06-16'])
    // Forty-two days after it, the data is stale and left out, so the anniversary is back.
    regenerateDeadlines(p.db, alder, { actor: partner, now: new Date('2031-03-15T12:00:00Z') })
    expect(calls.at(-1)!.today).toBe('2031-03-15')
    expect(statements()).toContainEqual(['2031-06-02', '2031-06-16'])
    expect(statements()).not.toContainEqual(['2031-08-01', '2031-08-15'])
  })

  it('takes each fact from the first source that knows it, never a fact the client’s records give', () => {
    source('integrations.first', { [alder]: { csMadeUpTo: null, chAccountsNextDue: '2026-12-31' } })
    source('integrations.second', {
      [alder]: { csMadeUpTo: '2026-08-01', chAccountsNextDue: '2027-01-31', type: 'charity', incorporationDate: '2001-01-01' } as SuppliedDeadlineFacts,
      // A client it wasn't asked about is passed over.
      999: { csMadeUpTo: '2026-08-01' }
    })
    const facts = factsOf(alder)
    expect(facts).toMatchObject({ csMadeUpTo: '2026-08-01', chAccountsNextDue: '2026-12-31', type: 'company', incorporationDate: '2014-06-02' })
    expect(loadFacts(p.db, rows(alder), NOW).has(999)).toBe(false)
  })

  it('replaces a source registered again under the same id', () => {
    source('integrations.test', { [alder]: { csMadeUpTo: '2025-08-01' } })
    const calls = source('integrations.test', { [alder]: { csMadeUpTo: '2026-08-01' } })
    expect(factsOf(alder).csMadeUpTo).toBe('2026-08-01')
    expect(calls).toHaveLength(1)
    clearDeadlineFactSources()
    expect(factsOf(alder).csMadeUpTo).toBeUndefined()
  })

  it('reaches the rules: the confirmation statement moves to the made-up-to cycle', () => {
    const statement = (): Array<[string, string]> =>
      p
        .deadlines(alder)
        .filter((r) => r.kind === 'confirmation_statement' && r.status === 'open')
        .map((r) => [r.period_end, r.due_date])
    // The anniversary of incorporation while nothing says otherwise.
    expect(statement()).toEqual([['2027-06-02', '2027-06-16']])
    source('integrations.test', { [alder]: { csMadeUpTo: '2026-08-01' } })
    regenerateDeadlines(p.db, alder, { actor: partner, now: NOW })
    expect(statement()).toEqual([['2027-08-01', '2027-08-15']])
    // Birch, which no source knows about, keeps its anniversary.
    expect(p.deadlines(birch).filter((r) => r.kind === 'confirmation_statement').map((r) => r.period_end)).toEqual(['2027-06-02'])
  })
})

describe('the last made-up-to date: the later of Companies House’s and the latest statement filed (C15.5c)', () => {
  let p: Practice
  afterEach(() => clearDeadlineFactSources())
  beforeEach(() => {
    p = practice()
  })

  const statements = (clientId: number): Array<[number, string, string, string]> =>
    p
      .deadlines(clientId)
      .filter((r) => r.kind === 'confirmation_statement')
      .map((r) => [r.id, r.period_end, r.due_date, r.status])

  it('orders the sources: the later of Companies House’s while fresh and the filed one, then the workbook’s, then none', () => {
    const fresh = { madeUpTo: '2026-08-01', checkedOn: TODAY }
    expect(confirmationMadeUpTo({ companiesHouse: fresh, filed: '2026-10-01', workbook: '2026-09-01' }, TODAY)).toBe('2026-10-01')
    expect(confirmationMadeUpTo({ companiesHouse: fresh, filed: '2026-07-01', workbook: '2026-09-01' }, TODAY)).toBe('2026-08-01')
    expect(confirmationMadeUpTo({ filed: '2026-07-01', workbook: '2026-09-01' }, TODAY)).toBe('2026-07-01')
    // Companies House's data checked 56 days ago is stale: the filed one alone.
    expect(confirmationMadeUpTo({ companiesHouse: { madeUpTo: '2026-08-01', checkedOn: '2026-09-01' }, filed: '2026-07-01' }, TODAY)).toBe('2026-07-01')
    // A filed date after today, or one that isn't a date, can't be the last one.
    expect(confirmationMadeUpTo({ companiesHouse: fresh, filed: '2026-11-01' }, TODAY)).toBe('2026-08-01')
    expect(confirmationMadeUpTo({ filed: '2026-02-30', workbook: '2026-09-01' }, TODAY)).toBe('2026-09-01')
    expect(confirmationMadeUpTo({ filed: null }, TODAY)).toBeNull()
  })

  it('gives the rules the later of what a source supplies and the statement last marked filed, and keeps the source’s own', async () => {
    const alder = await p.client('Alder Bakeries Ltd', ALDER, ['confirmation_statement'])
    const factsOf = (): { rules: string | null | undefined; supplied: string | null | undefined } => {
      const f = loadFacts(p.db, [clientFactsRow(p.db, alder)!], NOW).get(alder)!
      return { rules: deadlineFacts(f).csMadeUpTo, supplied: f.supplied.csMadeUpTo }
    }
    expect(factsOf()).toEqual({ rules: undefined, supplied: undefined })
    const [[id]] = statements(alder)
    await p.ok('partner', 'deadlines.markFiled', { id, doneOn: TODAY, madeUpTo: '2026-10-01' })
    expect(factsOf()).toEqual({ rules: '2026-10-01', supplied: undefined })
    // Companies House hasn't caught up: the filing's date is the later.
    source('integrations.test', { [alder]: { csMadeUpTo: '2025-06-02' } })
    expect(factsOf()).toEqual({ rules: '2026-10-01', supplied: '2025-06-02' })
    // Companies House holds a later one than the practice recorded: Companies House's.
    clearDeadlineFactSources()
    source('integrations.test', { [alder]: { csMadeUpTo: '2026-10-20' } })
    expect(factsOf()).toEqual({ rules: '2026-10-20', supplied: '2026-10-20' })
  })

  it('puts the next statement a year after one filed early, not on the anniversary (anniversary 15 Mar, made up to 1 Nov 2026)', async () => {
    const birch = await p.client('Birch Joinery Ltd', { incorporationDate: '2014-03-15', companyNumber: '07654321' }, ['confirmation_statement'])
    const [[id, periodEnd, dueDate]] = statements(birch)
    expect([periodEnd, dueDate]).toEqual(['2027-03-15', '2027-03-29'])
    // Filed early on 1 November 2026, made up to that day, with no Companies House data.
    p.setNow(new Date('2026-11-01T10:00:00Z'))
    await p.ok('partner', 'deadlines.markFiled', { id, doneOn: '2026-11-01' })
    regenerateDeadlines(p.db, birch, { actor: partner, now: new Date('2026-11-01T10:00:00Z') })
    // No second statement for the year on the old anniversary, and the next one is on the list at once, though due more than a year ahead (P7.28's rule (c)): made up to 1 Nov 2027, due 15 Nov 2027.
    const [filed, next] = statements(birch)
    expect(filed).toEqual([id, '2026-11-01', '2027-03-29', 'filed'])
    expect(next.slice(1)).toEqual(['2027-11-01', '2027-11-15', 'open'])
    expect(p.db.prepare('SELECT basis FROM deadlines WHERE id = ?').get(next[0])).toEqual({
      basis: 'Confirmation statement made up to 1 Nov 2027, a year after the last one, made up to 1 Nov 2026: within 14 days (Companies House)'
    })
    // A fortnight later, the practice's check has nothing to add.
    regenerateAllDeadlines(p.db, { actor: partner, now: new Date('2026-11-15T10:00:00Z') })
    expect(statements(birch)).toEqual([filed, next])
  })

  it('moves an open statement already on the old anniversary onto the new cycle, on the same row, never a second one', async () => {
    // Incorporated on 1 October 2014: the statement made up to 1 Oct 2026 is overdue, and the one to 1 Oct 2027 is due within the year.
    const cedar = await p.client('Cedar Joinery Ltd', { incorporationDate: '2014-10-01', companyNumber: '07111111' }, ['confirmation_statement'])
    const [[overdue, first], [successor, second, secondDue]] = statements(cedar)
    expect([first, second, secondDue]).toEqual(['2026-10-01', '2027-10-01', '2027-10-15'])
    // It was in fact filed on 20 September, early, made up to that day: recorded now.
    const r = await p.ok('partner', 'deadlines.markFiled', { id: overdue, doneOn: '2026-09-20' })
    expect(r.deadline.periodEnd).toBe('2026-09-20')
    regenerateDeadlines(p.db, cedar, { actor: partner, now: NOW })
    expect(statements(cedar)).toEqual([
      [overdue, '2026-09-20', '2026-10-15', 'filed'],
      [successor, '2027-09-20', '2027-10-04', 'open']
    ])
    expect(p.audit('deadlines.regenerate').at(-1)!.summary).toBe('Worked out Cedar Joinery Ltd’s deadlines again: moved 1')
    // Again, nothing to do.
    const regenerated = p.audit('deadlines.regenerate').length
    regenerateAllDeadlines(p.db, { actor: partner, now: NOW })
    expect(p.audit('deadlines.regenerate')).toHaveLength(regenerated)
    expect(statements(cedar)).toHaveLength(2)
  })
})

describe('the client’s VAT evidence: its VAT number and the VAT returns on file (C6.4, DC-3)', () => {
  let p: Practice
  afterEach(() => clearDeadlineFactSources())
  beforeEach(() => {
    p = practice()
  })

  const factsOf = (clientId: number): DeadlineFacts => deadlineFacts(loadFacts(p.db, [clientFactsRow(p.db, clientId)!], NOW).get(clientId)!)
  /** A VAT return stored for the client as the import or a person would store it: open, or closed as `status` says. */
  const vatReturn = (clientId: number, origin: 'imported' | 'manual', periodEnd: string, status: 'open' | 'filed' | 'not_needed' = 'open'): number =>
    Number(
      p.db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, status, done_on, not_needed_reason, done_at, created_at, updated_at)
           VALUES (?, 'vat_return', ?, ?, 'From the workbook', ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          clientId,
          periodEnd,
          periodEnd.replace(/-\d\d$/, '-28'),
          origin,
          status,
          status === 'filed' ? periodEnd : null,
          status === 'not_needed' ? 'Not VAT registered then' : null,
          status === 'open' ? null : NOW.toISOString(),
          NOW.toISOString(),
          NOW.toISOString()
        ).lastInsertRowid
    )
  const cannotWorkOut = async (clientId: number): Promise<string[]> => (await p.ok('partner', 'deadlines.forClient', { clientId })).cannotWorkOut.map((n) => n.need)

  it('gives the rules the VAT number on the record, and neither fact for a client with none', async () => {
    const alder = await p.client('Alder Bakeries Ltd', ALDER, ['accounts'])
    expect(Object.keys(factsOf(alder)).sort()).toEqual(WITH_ACCOUNTS_ON_FILE)
    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: 'GB 999 9999 73' } })
    expect(factsOf(alder)).toMatchObject({ vatNumber: 'GB999999973' })
    expect(factsOf(alder).hasVatHistory).toBeUndefined()
    // Taken off the record again: gone from the facts too.
    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: null } })
    expect(Object.keys(factsOf(alder)).sort()).toEqual(WITH_ACCOUNTS_ON_FILE)
  })

  it('counts a VAT return on file as history, open or filed, imported or by hand, but not one marked not needed', async () => {
    const birch = await p.client('Birch Joinery Ltd', ALDER, ['accounts'])
    const notNeeded = vatReturn(birch, 'imported', '2025-03-31', 'not_needed')
    expect(factsOf(birch).hasVatHistory).toBeUndefined()
    const open = vatReturn(birch, 'imported', '2025-06-30')
    expect(factsOf(birch)).toMatchObject({ hasVatHistory: true })
    expect(factsOf(birch).vatNumber).toBeUndefined()
    p.db.prepare('DELETE FROM deadlines WHERE id IN (?, ?)').run(notNeeded, open)
    expect(factsOf(birch).hasVatHistory).toBeUndefined()
    vatReturn(birch, 'manual', '2025-09-30', 'filed')
    expect(factsOf(birch)).toMatchObject({ hasVatHistory: true })
    // Read for many clients at once, each its own.
    const cedar = await p.client('Cedar Joinery Ltd', { ...ALDER, companyNumber: '07111111' }, ['accounts'])
    const both = loadFacts(p.db, [clientFactsRow(p.db, birch)!, clientFactsRow(p.db, cedar)!], NOW)
    expect([both.get(birch)!.hasVatHistory, both.get(cedar)!.hasVatHistory]).toEqual([true, false])
  })

  it('counts the rules’ own VAT returns too, once the service has gone', async () => {
    const elm = await p.client('Elm Bakers Ltd', { ...ALDER, companyNumber: '07222222', vatStagger: '1' }, ['vat'])
    const [quarter] = p.deadlines(elm).filter((r) => r.kind === 'vat_return' && r.period_end === '2026-09-30')
    await p.ok('partner', 'deadlines.markFiled', { id: quarter.id, doneOn: '2026-10-20' })
    const { id } = p.db.prepare("SELECT id FROM client_services WHERE client_id = ? AND service = 'vat'").get(elm) as { id: number }
    await p.ok('partner', 'clients.removeService', { id })
    expect(p.deadlines(elm).filter((r) => r.kind === 'vat_return').map((r) => [r.period_end, r.status])).toContainEqual(['2026-09-30', 'filed'])
    expect(factsOf(elm)).toMatchObject({ hasVatHistory: true })
    expect(await cannotWorkOut(elm)).toEqual([VAT_EVIDENCE_WITHOUT_SERVICE])
  })

  it('never takes either fact from a source', async () => {
    const alder = await p.client('Alder Bakeries Ltd', ALDER, ['accounts'])
    source('integrations.test', { [alder]: { vatNumber: 'GB999999973', hasVatHistory: true, csMadeUpTo: '2026-08-01' } as SuppliedDeadlineFacts })
    expect(factsOf(alder)).toMatchObject({ csMadeUpTo: '2026-08-01' })
    expect([factsOf(alder).vatNumber, factsOf(alder).hasVatHistory]).toEqual([undefined, undefined])
    expect(await cannotWorkOut(alder)).toEqual([])
  })

  it('lists the note on the client file while no VAT service runs, and not once it is added', async () => {
    const alder = await p.client('Alder Bakeries Ltd', { ...ALDER, vatNumber: 'GB999999973', vatStagger: '1' }, ['accounts'])
    expect(await cannotWorkOut(alder)).toEqual([VAT_EVIDENCE_WITHOUT_SERVICE])
    const forClient = await p.ok('partner', 'deadlines.forClient', { clientId: alder })
    expect(forClient.cannotWorkOut).toEqual([{ service: 'vat', serviceLabel: expect.any(String), kind: 'vat_return', need: VAT_EVIDENCE_WITHOUT_SERVICE, fix: 'services' }])
    // Evidence alone makes no VAT return.
    expect(p.deadlines(alder).filter((r) => r.kind === 'vat_return')).toEqual([])
    await p.ok('partner', 'clients.saveService', { clientId: alder, values: { service: 'vat', frequency: 'quarterly' } })
    expect(await cannotWorkOut(alder)).toEqual([])
    expect(p.deadlines(alder).filter((r) => r.kind === 'vat_return').length).toBeGreaterThan(0)
    // A client with neither fact and no service has nothing to say about VAT.
    const birch = await p.client('Birch Joinery Ltd', { ...ALDER, companyNumber: '07654321', vatStagger: '1' }, ['accounts'])
    expect(await cannotWorkOut(birch)).toEqual([])
  })
})

describe('the accounts on file: the anchors periods of account end on (P7.26, 07 §36.7)', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(() => clearDeadlineFactSources())
  const factsOf = (id: number) => deadlineFacts(loadFacts(p.db, [clientFactsRow(p.db, id)!], NOW).get(id)!)

  /** An accounts row stored for the client with the origin, status and rule given. */
  const accountsRow = (clientId: number, origin: 'imported' | 'manual' | 'generated', periodEnd: string, status: 'open' | 'filed' | 'not_needed', rule = ''): void => {
    p.db
      .prepare(
        `INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, rule, status, done_on, not_needed_reason, done_at, created_at, updated_at)
         VALUES (?, 'accounts', ?, ?, 'Accounts', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        clientId,
        periodEnd,
        periodEnd.replace(/^(\d{4})/, (y) => String(Number(y) + 1)),
        origin,
        rule,
        status,
        status === 'filed' ? periodEnd : null,
        status === 'not_needed' ? 'Kept: a person worked on it' : null,
        status === 'open' ? null : NOW.toISOString(),
        NOW.toISOString(),
        NOW.toISOString()
      )
  }

  it('takes ended accounts rows that are filed, from any origin, or made by the rules and not retired; never one not yet ended, retired, or imported and open', async () => {
    // No accounts service, so the rules store none of their own here.
    const elm = await p.client('Elm Florists Ltd', ALDER, ['confirmation_statement'])
    expect(factsOf(elm).accountsOnFile).toBeUndefined()
    accountsRow(elm, 'imported', '2021-03-31', 'filed')
    accountsRow(elm, 'manual', '2022-03-31', 'filed')
    accountsRow(elm, 'generated', '2023-03-31', 'not_needed')
    accountsRow(elm, 'generated', '2024-03-31', 'open', 'accounts.private.9m@2026.13')
    accountsRow(elm, 'imported', '2025-03-31', 'open')
    accountsRow(elm, 'generated', '2025-06-30', 'not_needed', 'retired:accounts.private.9m@2026.13')
    accountsRow(elm, 'generated', '2026-10-27', 'open')
    accountsRow(elm, 'manual', '2027-03-31', 'filed')
    expect(factsOf(elm).accountsOnFile).toEqual(['2021-03-31', '2022-03-31', '2023-03-31', '2024-03-31'])
  })

  it('is never taken from a source', async () => {
    const elm = await p.client('Elm Florists Ltd', ALDER, ['confirmation_statement'])
    source('integrations.test', { [elm]: { accountsOnFile: ['2026-03-31'] } as SuppliedDeadlineFacts })
    expect(factsOf(elm).accountsOnFile).toBeUndefined()
  })
})

describe('the recorded accounting periods: every client’s in one query, on to the rules (P7.47, 07 §36.7)', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(() => clearDeadlineFactSources())

  const rowsOf = (...ids: number[]): ClientFactsRow[] => ids.map((id) => clientFactsRow(p.db, id)!)
  /** An accounting_periods row stored for the client: a person's year to 31 Mar 2027, with the values given over it. */
  const period = (clientId: number, values: Record<string, unknown> = {}): number => {
    const row: Record<string, unknown> = { client_id: clientId, scope: 'accounts', starts_on: '2026-04-01', ends_on: '2027-03-31', change: 'one_off', reason: 'Recorded for the test', ...values }
    const cols = Object.keys(row)
    return Number(
      p.db
        .prepare(`INSERT INTO accounting_periods (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => row[c])).lastInsertRowid
    )
  }
  /** What `run` gives, and the statements that read accounting_periods while it ran. */
  const reading = <T>(run: () => T): { result: T; reads: string[] } => {
    const prepare = vi.spyOn(p.db, 'prepare')
    try {
      const result = run()
      return { result, reads: prepare.mock.calls.map(([sql]) => String(sql)).filter((sql) => sql.includes('FROM accounting_periods')) }
    } finally {
      prepare.mockRestore()
    }
  }

  it('gives each client its own periods, read in one query for them all, with every value the rules use', async () => {
    const alder = await p.client('Alder Bakeries Ltd', ALDER, ['accounts', 'ct600'])
    const birch = await p.client('Birch Joinery Ltd', { ...ALDER, companyNumber: '07654321' }, ['accounts', 'ct600'])
    const cedar = await p.client('Cedar Joinery Ltd', { ...ALDER, companyNumber: '07111111' }, ['accounts', 'ct600'])
    const elm = await p.client('Elm Florists Ltd', { ...ALDER, companyNumber: '07222222' }, ['accounts', 'ct600'])
    // Alder: a Corporation Tax period of its own, and the period of account it is part of, extended by an AA01, with HMRC's notice to file.
    const ctOnly = period(alder, { scope: 'ct', ct_notice_served_on: '2028-02-15', reason: 'HMRC’s first Corporation Tax period' })
    const extended = period(alder, {
      ends_on: '2027-06-30',
      change: 'extended',
      notice_on: '2026-12-01',
      ct_notice_served_on: '2028-08-15',
      evidence: 'AA01 filed on 1 Dec 2026',
      reason: 'Extended to line up with the parent'
    })
    // Birch: Companies House's period, shortened, recorded as Companies House holds it.
    const shortened = period(birch, { ends_on: '2026-12-31', change: 'shortened', notice_on: '2026-10-15', origin: 'companies_house', reason: 'Companies House shows the period shortened' })
    // Elm: in administration, extended to 30 months with a partner's exception; and the year before, made up to Saturday 28 Mar 2026, within 7 days of its reference date (CA 2006 s390(3)).
    const administration = period(elm, {
      ends_on: '2028-09-30',
      change: 'extended',
      notice_on: '2026-09-01',
      limit_exception: 'administration',
      limit_exception_reason: 'The company is in administration',
      evidence: 'The administrator’s statement of proposals'
    })
    const madeUpEarly = period(elm, { starts_on: '2025-04-01', ends_on: '2026-03-28', reference_date: '2026-03-31', reason: 'Made up to the last Saturday of March' })

    const rows = rowsOf(alder, birch, cedar, elm)
    const { result: facts, reads } = reading(() => loadFacts(p.db, rows, NOW))
    expect(reads).toHaveLength(1)
    // Periods of account first, then Corporation Tax periods, each by its end.
    expect(facts.get(alder)!.accountingPeriods).toEqual([
      {
        id: extended,
        scope: 'accounts',
        startsOn: '2026-04-01',
        endsOn: '2027-06-30',
        change: 'extended',
        origin: 'person',
        referenceDate: null,
        noticeOn: '2026-12-01',
        ctNoticeServedOn: '2028-08-15',
        limitException: null,
        evidence: 'AA01 filed on 1 Dec 2026'
      },
      {
        id: ctOnly,
        scope: 'ct',
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        change: 'one_off',
        origin: 'person',
        referenceDate: null,
        noticeOn: null,
        ctNoticeServedOn: '2028-02-15',
        limitException: null,
        evidence: null
      }
    ])
    expect(facts.get(birch)!.accountingPeriods).toEqual([
      {
        id: shortened,
        scope: 'accounts',
        startsOn: '2026-04-01',
        endsOn: '2026-12-31',
        change: 'shortened',
        origin: 'companies_house',
        referenceDate: null,
        noticeOn: '2026-10-15',
        ctNoticeServedOn: null,
        limitException: null,
        evidence: null
      }
    ])
    expect(facts.get(cedar)!.accountingPeriods).toEqual([])
    expect(facts.get(elm)!.accountingPeriods).toEqual([
      {
        id: madeUpEarly,
        scope: 'accounts',
        startsOn: '2025-04-01',
        endsOn: '2026-03-28',
        change: 'one_off',
        origin: 'person',
        referenceDate: '2026-03-31',
        noticeOn: null,
        ctNoticeServedOn: null,
        limitException: null,
        evidence: null
      },
      {
        id: administration,
        scope: 'accounts',
        startsOn: '2026-04-01',
        endsOn: '2028-09-30',
        change: 'extended',
        origin: 'person',
        referenceDate: null,
        noticeOn: '2026-09-01',
        ctNoticeServedOn: null,
        limitException: 'administration',
        evidence: 'The administrator’s statement of proposals'
      }
    ])

    // On to the rules as they are; a client with none has no such fact, so its periods follow the anchors and the year end, as before.
    expect(deadlineFacts(facts.get(alder)!).accountingPeriods).toEqual(facts.get(alder)!.accountingPeriods)
    expect(deadlineFacts(facts.get(elm)!).accountingPeriods).toEqual(facts.get(elm)!.accountingPeriods)
    expect(Object.keys(deadlineFacts(facts.get(cedar)!)).sort()).toEqual(WITH_ACCOUNTS_ON_FILE)
    // One client loaded alone reads the same, in one query too.
    const alone = reading(() => loadFacts(p.db, rowsOf(birch), NOW))
    expect(alone.reads).toHaveLength(1)
    expect(alone.result.get(birch)!.accountingPeriods).toEqual(facts.get(birch)!.accountingPeriods)
  })

  it('is never taken from a source', async () => {
    const alder = await p.client('Alder Bakeries Ltd', ALDER, ['accounts', 'ct600'])
    source('integrations.test', {
      [alder]: { accountingPeriods: [{ startsOn: '2026-04-01', endsOn: '2027-06-30', change: 'extended' }], csMadeUpTo: '2026-08-01' } as SuppliedDeadlineFacts
    })
    const facts = deadlineFacts(loadFacts(p.db, rowsOf(alder), NOW).get(alder)!)
    expect(facts).toMatchObject({ csMadeUpTo: '2026-08-01' })
    expect(facts.accountingPeriods).toBeUndefined()
  })

  it('reaches the rules with each period’s notice to file: a CT600 is never due before 3 months after its own (FA 1998 Sch 18 para 14(1)(d))', async () => {
    const alder = await p.client('Alder Bakeries Ltd', ALDER, ['accounts', 'ct600'])
    const birch = await p.client('Birch Joinery Ltd', { ...ALDER, companyNumber: '07654321' }, ['accounts', 'ct600'])
    const cedar = await p.client('Cedar Joinery Ltd', { ...ALDER, companyNumber: '07111111' }, ['accounts', 'ct600'])
    const ct600 = (clientId: number): string | undefined => p.deadlines(clientId).find((r) => r.kind === 'ct600' && r.period_end === '2027-03-31')?.due_date
    // The year to 31 Mar 2027: each CT600 is due 12 months after it ends.
    expect([ct600(alder), ct600(birch), ct600(cedar)]).toEqual(['2028-03-31', '2028-03-31', '2028-03-31'])
    // HMRC's notices to file come late, served on 15 Feb 2028 for Alder's year and 20 Jan 2028 for Birch's, each recorded on its period; Cedar has none.
    period(alder, { ct_notice_served_on: '2028-02-15', reason: 'HMRC’s notice to file came late' })
    period(birch, { ct_notice_served_on: '2028-01-20', reason: 'HMRC’s notice to file came late' })
    // The practice's check on 1 Mar 2028 reads every client's periods in one query, and each CT600 moves to 3 months after its own notice.
    const { reads } = reading(() => regenerateAllDeadlines(p.db, { actor: partner, now: new Date('2028-03-01T12:00:00Z') }))
    expect(reads).toHaveLength(1)
    expect([ct600(alder), ct600(birch), ct600(cedar)]).toEqual(['2028-05-15', '2028-04-20', '2028-03-31'])
    expect(p.deadlines(alder).find((r) => r.kind === 'ct600' && r.period_end === '2027-03-31')!.basis).toContain(
      '3 months after HMRC’s notice to file was served on 15 Feb 2028 (FA 1998 Sch 18 para 14(1)(d))'
    )
  })
})
