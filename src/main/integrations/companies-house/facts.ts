/**
 * What the register tells the deadline rules about the practice's client
 * companies, as the daily check or the stream last saw them
 * (ch_company_state), for compliance's facts (07 §24 items 7 and 8).
 * Integrations registers it with compliance (registerDeadlineFactSource,
 * from registerIntegrationsHandlers), so compliance never reads
 * ch_company_state itself.
 *
 *   companiesHouseDeadlineFacts(db, clientIds, today)
 *       By client id, for each client whose company has been checked:
 *         csMadeUpTo                 the date the last confirmation statement was made up to
 *                                    (cs_last_made_up_to), when it isn't after `today`
 *         chAccountsNextDue          the next accounts due date (accounts_next_due), the accounts' cross-check
 *         chAccountingReferenceDate  the accounting reference date, from the profile kept: the year end
 *                                    Companies House holds, which the rules use for a company with none
 *                                    on its record (yearEndInUse(), C6.8a)
 *         chAccountsNextMadeUpTo     the date the next accounts are to be made up to, from the profile kept
 *         chLastAccountsPeriod       the period the last accounts filed cover ({ startsOn, endsOn }), from the profile
 *         chCeasedOn                 the company's `date_of_cessation`, from the profile: the date the stop
 *                                    preview suggests as `ceased_on` (07 §36.5), never applied by itself
 *       The last three are for the accounting periods' cross-check and the stop preview (07 §36.7,
 *       C15.32a); the rules themselves don't read them, and compliance passes them on as supplied.
 *       Each only while the data is fresh on `today` (companiesHouseFresh(): checked, as a London
 *       day, fewer than 30 days before it), as the rules ask; a client with nothing fresh is left out.
 *
 *   COMPANIES_HOUSE_FACT_SOURCE
 *       The source registered with compliance ('integrations.companiesHouse').
 *
 * A check that didn't find the company on the register gives nothing: the
 * dates kept from before are no longer the client's company's. A check
 * that couldn't reach Companies House keeps what was read before
 * (recordProblem) and is dated like any other, so a passing failure doesn't
 * send a confirmation statement back to the anniversary of incorporation
 * until the next check; with the daily check off or its key refused,
 * nothing is checked, and the data goes stale after 30 days.
 */
import { maxYearEndDay } from '@shared/contracts/clients'
import { companyNumber } from '@shared/contracts/integrations'
import { instantToLondonDate, parseCivilDate, type CivilDate } from '@shared/domain/dates'
import { companiesHouseFresh, confirmationMadeUpTo } from '@shared/domain/deadlines'
import type { Db } from '../../db/connection'
import type { DeadlineFactSource, SuppliedDeadlineFacts } from '../../records/compliance'
import { parseAccountsPeriods, parseProfile, type CompanyAccountsPeriod } from './client'

/**
 * What Companies House supplies for a client: `csMadeUpTo`,
 * `chAccountsNextDue` and `chAccountingReferenceDate` (a day and month as a
 * year end is held, 31 March: `{ month: 3, day: 31 }`), all facts the rules
 * take (DeadlineFacts); and, for the cross-checks of 07 §36.7 and §36.5,
 * the next made-up-to date, the last accounting period and the cessation
 * date (CompaniesHousePeriodFacts).
 */
export type CompaniesHouseDeadlineFacts = Pick<SuppliedDeadlineFacts, 'csMadeUpTo' | 'chAccountsNextDue' | 'chAccountingReferenceDate'> & CompaniesHousePeriodFacts

/** The periods and the cessation date Companies House holds, each left out when it gives none. */
export interface CompaniesHousePeriodFacts {
  /** The date the next accounts are to be made up to (`accounts.next_made_up_to`). */
  chAccountsNextMadeUpTo?: CivilDate
  /** The period the last accounts filed cover (`accounts.last_accounts`). */
  chLastAccountsPeriod?: CompanyAccountsPeriod
  /** The day the company ceased (`date_of_cessation`), once dissolved. */
  chCeasedOn?: CivilDate
}

/** The parts of a ch_company_state row the facts come from. */
interface StateRow {
  company_number: string
  accounts_next_due: string | null
  cs_last_made_up_to: string | null
  profile_json: string | null
  checked_at: string
  problem: string | null
}

const IDS = 'SELECT value FROM json_each(?)'

/** The London day an instant falls on, or null when it isn't one. */
function londonDayOf(instant: string): CivilDate | null {
  try {
    return instantToLondonDate(instant)
  } catch {
    return null
  }
}

/** The profile Companies House sent, as kept, or undefined for none (or one that isn't JSON). */
function keptProfile(state: StateRow): unknown {
  if (!state.profile_json) return undefined
  try {
    return JSON.parse(state.profile_json) as unknown
  } catch {
    return undefined
  }
}

/** The accounting reference date in the profile Companies House sent, when it is a day the month has. */
function referenceDate(raw: unknown, state: StateRow): { month: number; day: number } | null {
  if (raw === undefined) return null
  const ard = parseProfile(raw, state.company_number).accounts.referenceDate
  return ard && ard.day <= maxYearEndDay(ard.month) ? { month: ard.month, day: ard.day } : null
}

/** What one company's state gives on `today`, or null for nothing. */
function factsFrom(state: StateRow, today: CivilDate): CompaniesHouseDeadlineFacts | null {
  if (state.problem?.startsWith('Not found')) return null
  const checkedOn = londonDayOf(state.checked_at)
  if (!checkedOn || !companiesHouseFresh(checkedOn, today)) return null
  const facts: CompaniesHouseDeadlineFacts = {}
  const madeUpTo = confirmationMadeUpTo({ companiesHouse: { madeUpTo: state.cs_last_made_up_to, checkedOn } }, today)
  if (madeUpTo) facts.csMadeUpTo = madeUpTo
  if (state.accounts_next_due && parseCivilDate(state.accounts_next_due)) facts.chAccountsNextDue = state.accounts_next_due
  const raw = keptProfile(state)
  const ard = referenceDate(raw, state)
  if (ard) facts.chAccountingReferenceDate = ard
  if (raw !== undefined) {
    const periods = parseAccountsPeriods(raw)
    if (periods.nextMadeUpTo) facts.chAccountsNextMadeUpTo = periods.nextMadeUpTo
    if (periods.lastPeriod) facts.chLastAccountsPeriod = periods.lastPeriod
    if (periods.ceasedOn) facts.chCeasedOn = periods.ceasedOn
  }
  return Object.keys(facts).length ? facts : null
}

/**
 * What Companies House says, while fresh on `today`, about these clients'
 * companies, by client id: read in two queries however many clients there
 * are. A client with no company number, or whose company hasn't been
 * checked, is left out.
 */
export function companiesHouseDeadlineFacts(db: Db, clientIds: readonly number[], today: CivilDate): Map<number, CompaniesHouseDeadlineFacts> {
  const out = new Map<number, CompaniesHouseDeadlineFacts>()
  if (!clientIds.length) return out
  const numbers = new Map<number, string>()
  const clients = db.prepare(`SELECT id, company_number FROM clients WHERE company_number IS NOT NULL AND id IN (${IDS})`).all(JSON.stringify(clientIds)) as Array<{ id: number; company_number: string }>
  for (const c of clients) {
    const n = companyNumber(c.company_number)
    if (n) numbers.set(c.id, n)
  }
  if (!numbers.size) return out
  const states = new Map(
    (
      db
        .prepare(`SELECT company_number, accounts_next_due, cs_last_made_up_to, profile_json, checked_at, problem FROM ch_company_state WHERE company_number IN (${IDS})`)
        .all(JSON.stringify([...new Set(numbers.values())])) as StateRow[]
    ).map((s) => [s.company_number, s])
  )
  for (const [clientId, n] of numbers) {
    const state = states.get(n)
    const facts = state ? factsFrom(state, today) : null
    if (facts) out.set(clientId, facts)
  }
  return out
}

/** Companies House's dates, as a source of facts for compliance's deadline rules. */
export const COMPANIES_HOUSE_FACT_SOURCE: DeadlineFactSource = {
  id: 'integrations.companiesHouse',
  supply: (db, clientIds, today) => companiesHouseDeadlineFacts(db, clientIds, today)
}
