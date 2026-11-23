/**
 * Companies House's dates as facts for the deadline rules (companies-house/
 * facts.ts, 07 §24 items 7 and 8): what a saved profile gives (the last
 * made-up-to date, the accounts next due date, the accounting reference
 * date), only while it is fresh, nothing for a company not on the register
 * or never checked, registered with compliance by integrations so the
 * confirmation statement follows the register, and compliance never reading
 * ch_company_state itself. Also, for the accounting periods' cross-check and
 * the stop preview (C15.32a), the next made-up-to date, the last accounting
 * period and the cessation date. Profiles are the hand-written fixture, a
 * response as Companies House records it; no network.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseAccountsPeriods, parseProfile } from '@main/integrations/companies-house/client'
import { companiesHouseDeadlineFacts, COMPANIES_HOUSE_FACT_SOURCE } from '@main/integrations/companies-house/facts'
import { recordProblem, recordProfile, watchedCompanies } from '@main/integrations/companies-house/watch'
import { regenerateDeadlines } from '@main/records/compliance'
import { clientFactsRow, deadlineFacts, loadFacts } from '@main/records/compliance/facts'
import { NOW, TODAY, partner, practice, profileFixture, type Practice } from './helpers'

/** Made up to 20 January 2026, early: the anniversary of incorporation is 12 March. */
const EARLY_STATEMENT = { next_due: '2027-02-03', overdue: false, next_made_up_to: '2027-01-20', last_made_up_to: '2026-01-20' }

/** What the fixture's profile, made up early, gives. */
const ALPHA_FACTS = {
  csMadeUpTo: '2026-01-20',
  chAccountsNextDue: '2027-12-31',
  chAccountingReferenceDate: { month: 3, day: 31 },
  chAccountsNextMadeUpTo: '2027-03-31',
  chLastAccountsPeriod: { startsOn: '2025-04-01', endsOn: '2026-03-31' }
}

/** Dissolved on 14 October 2026, its last accounts a shortened period to 31 December 2025, as Companies House records such a profile. */
const DISSOLVED = {
  company_status: 'dissolved',
  date_of_cessation: '2026-10-14',
  confirmation_statement: EARLY_STATEMENT,
  accounts: {
    accounting_reference_date: { day: '31', month: '12' },
    next_due: '2026-09-30',
    overdue: false,
    next_accounts: { due_on: '2026-09-30', overdue: false, period_start_on: '2026-01-01', period_end_on: '2026-12-31' },
    last_accounts: { made_up_to: '2025-12-31', type: 'dormant', period_start_on: '2025-04-01', period_end_on: '2025-12-31' }
  }
}

const days = (n: number): number => n * 86_400_000

async function withCompanies(): Promise<Practice & { alpha: number; beta: number; plain: number }> {
  const p = practice()
  const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '1234567', incorporationDate: '2015-03-12', yearEnd: { month: 3, day: 31 } })
  for (const service of ['accounts', 'confirmation_statement']) await p.ok('partner', 'clients.saveService', { clientId: alpha, values: { service, frequency: 'annual' } })
  const beta = await p.client('Beta Ltd', { companyNumber: '07654321' })
  const plain = await p.client('Plain Person', {}, 'individual')
  return { ...p, alpha, beta, plain }
}

/** Saves Alpha's profile as the daily check does, with what Companies House sent, at `at`. */
function check(p: Practice, at: Date, over: Record<string, unknown> = { confirmation_statement: EARLY_STATEMENT }): void {
  const raw = profileFixture(over)
  recordProfile(p.db, watchedCompanies(p.db).get('01234567')!, parseProfile(raw, '01234567'), at, { raw })
}

describe('Companies House facts for the deadline rules', () => {
  it('gives a checked company’s client its made-up-to date, accounts next due date and accounting reference date', async () => {
    const p = await withCompanies()
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha, p.beta, p.plain], TODAY).size).toBe(0)
    check(p, NOW)
    // Beta's company hasn't been checked and Plain Person has no company number: neither is given anything.
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha, p.beta, p.plain], TODAY)).toEqual(new Map([[p.alpha, ALPHA_FACTS]]))
    expect(companiesHouseDeadlineFacts(p.db, [], TODAY).size).toBe(0)
    expect(COMPANIES_HOUSE_FACT_SOURCE.id).toBe('integrations.companiesHouse')
  })

  it('is registered with compliance, so the confirmation statement follows the register’s made-up-to date', async () => {
    const p = await withCompanies()
    const statements = (): Array<[string, string]> =>
      (p.db.prepare("SELECT period_end, due_date FROM deadlines WHERE client_id = ? AND kind = 'confirmation_statement' AND status = 'open' ORDER BY due_date").all(p.alpha) as Array<{ period_end: string; due_date: string }>).map((r) => [
        r.period_end,
        r.due_date
      ])
    const facts = (id: number) => deadlineFacts(loadFacts(p.db, [clientFactsRow(p.db, id)!], NOW).get(id)!)
    // Before the check, the anniversary of incorporation.
    expect(statements()).toEqual([['2027-03-12', '2027-03-26']])
    check(p, NOW)
    expect(facts(p.alpha)).toMatchObject({ type: 'company', yearEnd: { month: 3, day: 31 }, ...ALPHA_FACTS })
    expect(facts(p.beta)).not.toHaveProperty('csMadeUpTo')
    regenerateDeadlines(p.db, p.alpha, { actor: partner, now: NOW })
    // Twelve months on from 20 January 2026, due 14 days later.
    expect(statements()).toEqual([['2027-01-20', '2027-02-03']])
  })

  it('gives them only while the data is fresh: checked, as a London day, fewer than 30 days before', async () => {
    const p = await withCompanies()
    check(p, NOW)
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], '2026-11-25').get(p.alpha)).toEqual(ALPHA_FACTS)
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], '2026-11-26').size).toBe(0)
    // 23:30 UTC on 30 June is 1 July in London, so 30 July is 29 days on, not 30.
    check(p, new Date('2026-06-30T23:30:00Z'))
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], '2026-07-30').get(p.alpha)).toEqual(ALPHA_FACTS)
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], '2026-07-31').size).toBe(0)
  })

  it('gives nothing once the company isn’t found; a check that couldn’t reach Companies House keeps what was read', async () => {
    const p = await withCompanies()
    check(p, NOW)
    const company = watchedCompanies(p.db).get('01234567')!
    const later = new Date(NOW.getTime() + days(40))
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], '2026-12-06').size).toBe(0)
    recordProblem(p.db, company, 'Companies House couldn’t be reached.', later)
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], '2026-12-06').get(p.alpha)).toEqual(ALPHA_FACTS)
    recordProblem(p.db, company, 'Not found at Companies House', later, true)
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], '2026-12-06').size).toBe(0)
  })

  it('leaves out what isn’t a usable date: a reference date the month hasn’t, no profile kept, a made-up-to date after the day', async () => {
    const p = await withCompanies()
    check(p, NOW, { confirmation_statement: EARLY_STATEMENT, accounts: { accounting_reference_date: { day: '30', month: '02' }, next_due: '2027-12-31' } })
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], TODAY).get(p.alpha)).toEqual({ csMadeUpTo: '2026-01-20', chAccountsNextDue: '2027-12-31' })
    // A check whose profile wasn't kept still gives the stored dates.
    p.db.prepare("UPDATE ch_company_state SET profile_json = NULL WHERE company_number = '01234567'").run()
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], TODAY).get(p.alpha)).toEqual({ csMadeUpTo: '2026-01-20', chAccountsNextDue: '2027-12-31' })
    // On a day before the statement was made up to, it can't be the last one.
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], '2026-01-19').get(p.alpha)).toEqual({ chAccountsNextDue: '2027-12-31' })
  })

  it('gives the next made-up-to date, the last accounting period and the cessation date', async () => {
    const p = await withCompanies()
    check(p, NOW, DISSOLVED)
    // With no next_made_up_to, the next accounts' period end is the date they are made up to.
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], TODAY).get(p.alpha)).toEqual({
      csMadeUpTo: '2026-01-20',
      chAccountsNextDue: '2026-09-30',
      chAccountingReferenceDate: { month: 12, day: 31 },
      chAccountsNextMadeUpTo: '2026-12-31',
      chLastAccountsPeriod: { startsOn: '2025-04-01', endsOn: '2025-12-31' },
      chCeasedOn: '2026-10-14'
    })
    // Compliance passes them on with the rest of what the source supplies, and applies none of them.
    const facts = loadFacts(p.db, [clientFactsRow(p.db, p.alpha)!], NOW).get(p.alpha)!
    expect(facts.supplied).toMatchObject({ chAccountsNextMadeUpTo: '2026-12-31', chLastAccountsPeriod: { startsOn: '2025-04-01', endsOn: '2025-12-31' }, chCeasedOn: '2026-10-14' })
    expect(deadlineFacts(facts).stopsOn ?? null).toBeNull()
    // Like the rest, only while fresh.
    expect(companiesHouseDeadlineFacts(p.db, [p.alpha], '2026-11-26').size).toBe(0)
  })

  it('leaves out a period or date Companies House doesn’t give whole', () => {
    // A last period with no start, only made up to a date, isn't a period.
    expect(parseAccountsPeriods({ accounts: { last_accounts: { made_up_to: '2026-03-31' } } })).toEqual({ nextMadeUpTo: null, lastPeriod: null, ceasedOn: null })
    // Made up to a date when period_end_on is missing; a period ending before it starts, or on an impossible day, is left out.
    expect(parseAccountsPeriods({ accounts: { last_accounts: { made_up_to: '2026-03-31', period_start_on: '2025-04-01' } } }).lastPeriod).toEqual({ startsOn: '2025-04-01', endsOn: '2026-03-31' })
    expect(parseAccountsPeriods({ accounts: { last_accounts: { period_start_on: '2026-04-01', period_end_on: '2026-03-31' } } }).lastPeriod).toBeNull()
    expect(parseAccountsPeriods({ date_of_cessation: '2026-02-30', accounts: { next_made_up_to: '2026-13-01', last_accounts: { period_start_on: '2025-04-01', period_end_on: '2026-02-30' } } })).toEqual({
      nextMadeUpTo: null,
      lastPeriod: null,
      ceasedOn: null
    })
    expect(parseAccountsPeriods(null)).toEqual({ nextMadeUpTo: null, lastPeriod: null, ceasedOn: null })
  })

  it('is the only way compliance learns them: compliance never reads ch_company_state', () => {
    const dir = fileURLToPath(new URL('../../../src/main/records/compliance/', import.meta.url))
    const readers = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => /\b(?:FROM|JOIN)\s+ch_company_state\b/i.test(readFileSync(join(dir, f), 'utf8')))
    expect(readers).toEqual([])
  })
})
