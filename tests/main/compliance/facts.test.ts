import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSession } from '@main/auth/service'
import { bindSession } from '@main/ipc/context'
import { clearDeadlineFactSources, regenerateAllDeadlines, regenerateDeadlines, registerDeadlineFactSource, type SuppliedDeadlineFacts } from '@main/records/compliance'
import { clientFactsRow, deadlineFacts, loadFacts, type ClientFactsRow } from '@main/records/compliance/facts'
import { confirmationMadeUpTo } from '@shared/domain/deadlines'
import { NOW, TODAY, partner, practice, type Practice } from './helpers'

const ALDER = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567' }

/** The facts the client's own records give, and nothing else. */
const RECORD_KEYS = ['companyNumber', 'incorporationDate', 'payrollSchemes', 'pensions', 'sa', 'services', 'type', 'vatStagger', 'yearEnd']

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
    expect(Object.keys(deadlineFacts(facts)).sort()).toEqual(RECORD_KEYS)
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
