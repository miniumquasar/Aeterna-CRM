import { describe, expect, it } from 'vitest'
import type { RecordedPeriod } from '@shared/domain/accounting-periods'
import { filingGraceEnds, planDeadlineChanges, type StoredDeadline } from '@shared/domain/deadline-plan'
import {
  COMPANIES_HOUSE_FRESH_DAYS,
  DEADLINE_KINDS,
  DEADLINE_RULES_VERSION,
  FILED_AFTER_PERIOD_END,
  accountsDue,
  charityAccountsDue,
  cisReturnDue,
  companiesHouseFresh,
  confirmationMadeUpTo,
  confirmationStatementDue,
  ct600Due,
  ctPaymentDue,
  deadlineOccurrences,
  deadlinePeriod,
  deadlinePlanProblems,
  deadlineUrgency,
  dueInWords,
  earlyFiling,
  filingOpensOn,
  isFirstPeriod,
  mtdUpdateDue,
  nextConfirmationDate,
  p11dDue,
  payrollYearEndDue,
  redeclarationCycle,
  selfAssessmentDue,
  taxYearEnd,
  taxYearOf,
  taxYearStart,
  vatAnnualReturnDue,
  vatReturnDue,
  yearEndInUse,
  HMRC_FEED_STATES,
  VAT_EVIDENCE_WITHOUT_SERVICE,
  inferVatCadence,
  itsaQuarterSlots,
  stoppedNote,
  tradingStopOffers,
  tradingStoppedNote,
  type DeadlineFacts,
  type DeadlineKind,
  type DeadlineOccurrence,
  type HmrcFeed,
  type HmrcItsaFeed,
  type HmrcItsaObligation,
  type HmrcObligation
} from '@shared/domain/deadlines'

describe('statutory rules', () => {
  it.each([
    ['2026-03-31', '2026-12-31'],
    ['2026-06-30', '2027-03-31'],
    ['2026-02-28', '2026-11-30'],
    ['2028-02-29', '2028-11-30'],
    ['2026-09-30', '2027-06-30'],
    ['2026-03-15', '2026-12-15'],
    ['2026-05-31', '2027-02-28']
  ])('private company accounts for %s are due on %s (9 months, to the corresponding date)', (end, due) => {
    expect(accountsDue(end)).toBe(due)
  })

  it('gives a long first period the later of 9 months from the first anniversary of incorporation and 3 months after the period end (CA 2006 s442(3))', () => {
    // Incorporated 2 Jun 2025, first year end 30 Jun 2026 (13 months): 9 months from 2 Jun 2026.
    expect(isFirstPeriod('2026-06-30', '2025-06-02')).toBe(true)
    expect(accountsDue('2026-06-30', { incorporated: '2025-06-02' })).toBe('2027-03-02')
    // A short first period (2 Jun 2025 to 31 Mar 2026) is 9 months after its end.
    expect(accountsDue('2026-03-31', { incorporated: '2025-06-02' })).toBe('2026-12-31')
    // An 18-month first period (1 Jul 2025 to 31 Dec 2026): 9 months from the first anniversary, 1 Apr 2027, is a day later
    // than 3 months after the end, 31 Mar 2027.
    expect(accountsDue('2026-12-31', { incorporated: '2025-07-01' })).toBe('2027-04-01')
    // Extended to 18 months from a month-end incorporation (31 Jan 2025 to 31 Jul 2026): 3 months after the end, 31 Oct 2026,
    // is the same day as 9 months from the first anniversary, 31 Jan 2026.
    expect(accountsDue('2026-07-31', { incorporated: '2025-01-31' })).toBe('2026-10-31')
    // Not the first period: plain 9 months.
    expect(accountsDue('2027-06-30', { incorporated: '2025-06-02' })).toBe('2028-03-31')
  })

  it('runs the 9 months from the first anniversary itself, so only an incorporation on 28 February differs from 21 months after incorporation (s442(3), s443)', () => {
    // Incorporated 28 Feb 2024 (not a month end, 2024 being a leap year), first period to 28 Feb 2025 (s391(4)): the
    // anniversary, 28 Feb 2025, is a month end, so 9 months from it end on 30 Nov 2025. 21 months from incorporation gave 28 Nov.
    expect(accountsDue('2025-02-28', { incorporated: '2024-02-28' })).toBe('2025-11-30')
    // Incorporated 28 Feb 2023 (a month end), first period to 29 Feb 2024: the anniversary, 28 Feb 2024, is not a month end,
    // so 28 Nov 2024. 21 months from incorporation gave 30 Nov.
    expect(accountsDue('2024-02-29', { incorporated: '2023-02-28' })).toBe('2024-11-28')
    // Incorporated 29 Feb 2024, first period to 31 Mar 2025: the anniversary is 28 Feb 2025, a month end as 29 Feb is, so
    // 30 Nov 2025, the same as before.
    expect(accountsDue('2025-03-31', { incorporated: '2024-02-29' })).toBe('2025-11-30')
    // Any other day gives what 21 months after incorporation gave: a month end (30 Apr), the 30th of a month whose
    // ninth month on is February (30 May, s443(4)), and the 1st.
    expect(accountsDue('2026-04-30', { incorporated: '2025-04-30' })).toBe('2027-01-31')
    expect(accountsDue('2026-05-31', { incorporated: '2025-05-30' })).toBe('2027-02-28')
    expect(accountsDue('2026-03-31', { incorporated: '2025-03-01' })).toBe('2026-12-01')
  })

  it('gives a charity’s annual return 10 months', () => {
    expect(charityAccountsDue('2026-03-31')).toBe('2027-01-31')
  })

  it.each([
    ['2026-03-31', '2027-03-31', '2027-01-01'],
    ['2026-06-30', '2027-06-30', '2027-04-01'],
    ['2026-09-30', '2027-09-30', '2027-07-01'],
    ['2026-12-31', '2027-12-31', '2027-10-01'],
    ['2026-02-28', '2027-02-28', '2026-12-01'],
    ['2026-03-15', '2027-03-15', '2026-12-16']
  ])('Corporation Tax for the period ending %s: return by %s, payment by %s', (end, ret, pay) => {
    expect(ct600Due(end)).toBe(ret)
    expect(ctPaymentDue(end)).toBe(pay)
  })

  it.each([
    ['2026-03-31', '2026-05-07'],
    ['2026-04-30', '2026-06-07'],
    ['2026-06-30', '2026-08-07'],
    ['2026-01-31', '2026-03-07'],
    ['2026-12-31', '2027-02-07']
  ])('a VAT return for %s is due %s (1 month and 7 days)', (end, due) => {
    expect(vatReturnDue(end)).toBe(due)
  })

  it('works out the other dates', () => {
    expect(vatAnnualReturnDue('2026-03-31')).toBe('2026-05-31')
    expect(confirmationStatementDue('2026-06-02')).toBe('2026-06-16')
    expect(selfAssessmentDue('2025-26')).toBe('2027-01-31')
    expect(p11dDue('2025-26')).toBe('2026-07-06')
    expect(payrollYearEndDue('2025-26')).toBe('2026-04-19')
    expect(cisReturnDue('2026-11-05')).toBe('2026-11-19')
    expect(mtdUpdateDue('2026-07-05')).toBe('2026-08-07')
    expect(mtdUpdateDue('2027-01-05')).toBe('2027-02-07')
    expect(mtdUpdateDue('2027-04-05')).toBe('2027-05-07')
    expect(selfAssessmentDue('2025-27')).toBeNull()
    expect(taxYearEnd('2025-26')).toBe('2026-04-05')
    expect(taxYearStart('2025-26')).toBe('2025-04-06')
    expect(taxYearStart('2025-27')).toBeNull()
    expect(taxYearOf('2026-04-05')).toBe('2025-26')
    expect(taxYearOf('2026-04-06')).toBe('2026-27')
  })

  it('works out re-declaration within 5 months of every third anniversary', () => {
    expect(redeclarationCycle('2016-04-01', 1)).toEqual({ cycle: 1, anniversary: '2019-04-01', deadline: '2019-08-31' })
    expect(redeclarationCycle('2016-04-01', 4)).toEqual({ cycle: 4, anniversary: '2028-04-01', deadline: '2028-08-31' })
    expect(redeclarationCycle('2017-10-31', 3).deadline).toBe('2027-03-30')
  })

  it('says how pressing a deadline is', () => {
    expect(deadlineUrgency('2026-10-26', '2026-10-27')).toBe('overdue')
    expect(deadlineUrgency('2026-10-27', '2026-10-27')).toBe('today')
    expect(deadlineUrgency('2026-11-10', '2026-10-27')).toBe('soon')
    expect(deadlineUrgency('2026-11-11', '2026-10-27')).toBe('upcoming')
    expect(dueInWords('2026-10-15', '2026-10-27')).toBe('12 days overdue')
    expect(dueInWords('2026-10-26', '2026-10-27')).toBe('1 day overdue')
    expect(dueInWords('2026-10-27', '2026-10-27')).toBe('Due today')
    expect(dueInWords('2026-10-28', '2026-10-27')).toBe('Tomorrow')
    expect(dueInWords('2026-11-07', '2026-10-27')).toBe('In 11 days')
    expect(dueInWords('2027-03-31', '2026-10-27')).toBe('In 5 months')
  })

  it('counts in months up to 23 months, then in years', () => {
    expect(dueInWords('2027-10-27', '2026-10-27')).toBe('In 12 months')
    // The CT600 of a 31 March company's year in progress.
    expect(dueInWords('2028-03-31', '2026-10-27')).toBe('In 17 months')
    expect(dueInWords('2028-04-27', '2026-10-27')).toBe('In 18 months')
    expect(dueInWords('2028-10-10', '2026-10-27')).toBe('In 23 months')
    expect(dueInWords('2028-10-27', '2026-10-27')).toBe('In 2 years')
  })
})

const facts = (over: Partial<DeadlineFacts>): DeadlineFacts => ({
  type: 'company',
  yearEnd: null,
  incorporationDate: null,
  companyNumber: null,
  vatStagger: null,
  services: [],
  payrollSchemes: [],
  pensions: [],
  sa: null,
  ...over
})
const service = (key: string, startsOn: string | null = null, endsOn: string | null = null): DeadlineFacts['services'][number] => ({ service: key, startsOn, endsOn })
const RANGE = { from: '2026-01-01', to: '2027-12-31' }
const pick = (list: DeadlineOccurrence[], kind: string): DeadlineOccurrence[] => list.filter((o) => o.kind === kind)

describe('deadlines from a client’s facts', () => {
  it('gives a company its accounts, CT600 and CT payment from the year end, each with its basis', () => {
    const list = deadlineOccurrences(facts({ yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', services: [service('accounts'), service('ct600')] }), RANGE)
    const accounts = pick(list, 'accounts')
    expect(accounts.map((o) => [o.periodEnd, o.dueDate])).toEqual([
      ['2026-03-31', '2026-12-31'],
      ['2027-03-31', '2027-12-31']
    ])
    expect(accounts[0].basis).toBe('Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)')
    expect(pick(list, 'ct600').map((o) => o.dueDate)).toEqual(['2027-03-31', '2028-03-31'])
    expect(pick(list, 'ct_payment').map((o) => o.dueDate)).toEqual(['2027-01-01', '2028-01-01'])
    expect(pick(list, 'ct_payment')[0].basis).toContain('9 months and 1 day after the period end')
    expect(accounts[0].rule).toMatch(/^accounts\.private\.9m@/)
  })

  it('splits a long first period in two for Corporation Tax, and leaves out year ends before the first period', () => {
    const list = deadlineOccurrences(facts({ yearEnd: { month: 6, day: 30 }, incorporationDate: '2025-06-02', services: [service('accounts'), service('ct600')] }), { from: '2025-01-01', to: '2027-12-31' })
    expect(pick(list, 'accounts').map((o) => [o.periodEnd, o.dueDate])).toEqual([
      ['2026-06-30', '2027-03-02'],
      ['2027-06-30', '2028-03-31']
    ])
    expect(pick(list, 'accounts')[0].basis).toContain('First accounts, for 2 Jun 2025 to 30 Jun 2026: the later of 9 months from the first anniversary of incorporation and 3 months after the period end')
    // Both CT600s of the 13-month first period are due 12 months after it ends: the latest limb of FA 1998 Sch 18
    // para 14(1) is (b) for its first twelve months (07 §36.1: 1 Jun 2027 became 30 Jun 2027 in 2026.15, P7.46).
    expect(pick(list, 'ct600').map((o) => [o.periodStart, o.periodEnd, o.dueDate])).toEqual([
      ['2025-06-02', '2026-06-01', '2027-06-30'],
      ['2026-06-02', '2026-06-30', '2027-06-30'],
      [null, '2027-06-30', '2028-06-30']
    ])
    expect(pick(list, 'ct600')[0].basis).toContain('12 months after the period of accounts ends on 30 Jun 2026 (FA 1998 Sch 18 para 14(1)(b))')
  })

  it('gives a confirmation statement on each anniversary of incorporation', () => {
    const list = deadlineOccurrences(facts({ incorporationDate: '2014-06-02', services: [service('confirmation_statement')] }), RANGE)
    expect(list.map((o) => [o.periodEnd, o.dueDate])).toEqual([
      ['2026-06-02', '2026-06-16'],
      ['2027-06-02', '2027-06-16']
    ])
  })

  it.each([
    ['2026-11-01', '2027-11-01'],
    ['2025-06-02', '2026-06-02'],
    ['2026-12-31', '2027-12-31'],
    ['2023-02-27', '2024-02-27'],
    ['2027-02-28', '2028-02-29'],
    ['2028-02-29', '2029-02-28'],
    ['2028-02-28', '2029-02-28']
  ])('makes the statement after one made up to %s up to %s, the end of the next review period (s853A)', (last, next) => {
    expect(nextConfirmationDate(last)).toBe(next)
  })

  it('gives a company whose made-up-to date moved its statement on the new cycle, not the anniversary', () => {
    // Incorporated 15 Mar 2014; the last statement was made up early, to 1 Nov 2025.
    const moved = facts({ incorporationDate: '2014-03-15', csMadeUpTo: '2025-11-01', services: [service('confirmation_statement')] })
    const list = deadlineOccurrences(moved, RANGE)
    expect(list.map((o) => [o.periodEnd, o.opensOn, o.dueDate])).toEqual([
      ['2026-11-01', '2025-11-02', '2026-11-15'],
      ['2027-11-01', '2026-11-02', '2027-11-15']
    ])
    expect(list.some((o) => o.periodEnd.endsWith('-03-15'))).toBe(false)
    expect(list[0].basis).toBe('Confirmation statement made up to 1 Nov 2026, a year after the last one, made up to 1 Nov 2025: within 14 days (Companies House)')
    expect(list[1].basis).toBe('Confirmation statement made up to 1 Nov 2027, a year after the one before (the last one was made up to 1 Nov 2025): within 14 days (Companies House)')
    expect(list.every((o) => o.rule === `confirmation_statement.made_up_to.14d@${DEADLINE_RULES_VERSION}`)).toBe(true)

    // 07 §36.4's example: anniversary 15 Mar, made up to 1 Nov 2026. The statement made up to that day is not given again.
    const early = deadlineOccurrences(facts({ incorporationDate: '2014-03-15', csMadeUpTo: '2026-11-01', services: [service('company_secretarial')] }), RANGE)
    expect(early.map((o) => [o.periodEnd, o.dueDate])).toEqual([['2027-11-01', '2027-11-15']])

    // A cycle kept up from an old date carries on from it, and the leap day comes back in a leap year.
    const old = deadlineOccurrences(facts({ incorporationDate: '2010-02-01', csMadeUpTo: '2019-02-28', services: [service('confirmation_statement')] }), { from: '2027-01-01', to: '2029-12-31' })
    expect(old.map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2027-02-28', '2026-03-01'],
      ['2028-02-29', '2027-03-01'],
      ['2029-02-28', '2028-03-01']
    ])
  })

  it('uses the anniversary of incorporation as today when there is no usable made-up-to date', () => {
    const anniversary = deadlineOccurrences(facts({ incorporationDate: '2014-06-02', services: [service('confirmation_statement')] }), RANGE)
    expect(deadlineOccurrences(facts({ incorporationDate: '2014-06-02', csMadeUpTo: null, services: [service('confirmation_statement')] }), RANGE)).toEqual(anniversary)
    // Before incorporation, or not a date: it can't be right, so the anniversaries stand.
    expect(deadlineOccurrences(facts({ incorporationDate: '2014-06-02', csMadeUpTo: '2013-01-31', services: [service('confirmation_statement')] }), RANGE)).toEqual(anniversary)
    expect(deadlineOccurrences(facts({ incorporationDate: '2014-06-02', csMadeUpTo: '2025-02-30', services: [service('confirmation_statement')] }), RANGE)).toEqual(anniversary)
    expect(anniversary.every((o) => o.rule === `confirmation_statement.14d@${DEADLINE_RULES_VERSION}`)).toBe(true)
    // Only companies and LLPs file them, whatever the date.
    expect(deadlineOccurrences(facts({ type: 'sole_trader', csMadeUpTo: '2025-11-01', services: [service('confirmation_statement')] }), RANGE)).toEqual([])
  })

  it('works confirmation statements out from the made-up-to date alone, and asks for the incorporation date only without one', () => {
    const noInc = facts({ csMadeUpTo: '2025-11-01', services: [service('confirmation_statement')] })
    expect(deadlineOccurrences(noInc, RANGE).map((o) => o.periodEnd)).toEqual(['2026-11-01', '2027-11-01'])
    expect(deadlinePlanProblems(noInc)).toEqual([])
    expect(deadlinePlanProblems(facts({ services: [service('confirmation_statement')] })).map((p) => p.need)).toEqual([
      'Add the incorporation date to the client’s record to work out the confirmation statement deadline.'
    ])
  })

  it('moves an open statement on the old anniversary onto the new cycle, keeping the row', () => {
    // Anniversary 15 Mar; the last statement was made up early, to 1 Dec 2025, so the one the rules made for 15 Mar 2027 is on the wrong date.
    const plan = planDeadlineChanges({
      client: { status: 'current', companyStatus: 'active', assignedTo: null },
      facts: facts({ incorporationDate: '2014-03-15', csMadeUpTo: '2025-12-01', services: [service('confirmation_statement')] }),
      stored: [
        {
          id: 7,
          kind: 'confirmation_statement',
          periodEnd: '2027-03-15',
          periodStart: null,
          taxYear: null,
          source: '',
          dueDate: '2027-03-29',
          basis: 'Confirmation statement made up to 15 Mar 2027, the anniversary of incorporation: within 14 days (Companies House)',
          rule: `confirmation_statement.14d@${DEADLINE_RULES_VERSION}`,
          origin: 'generated',
          status: 'open',
          assigneeId: null,
          note: null,
          linkedBy: []
        }
      ],
      today: '2026-11-03'
    })
    expect(plan.steps).toEqual([
      {
        action: 'move',
        id: 7,
        periodEnd: '2026-12-01',
        dueDate: '2026-12-15',
        basis: 'Confirmation statement made up to 1 Dec 2026, a year after the last one, made up to 1 Dec 2025: within 14 days (Companies House)',
        rule: `confirmation_statement.made_up_to.14d@${DEADLINE_RULES_VERSION}`,
        periodStart: null,
        taxYear: null
      }
    ])
    expect(plan.counts).toMatchObject({ added: 0, removed: 0, moved: 1 })
  })

  it('fills the made-up-to date from Companies House while fresh, then the workbook, then nothing (the anniversary)', () => {
    const today = '2026-11-03'
    const ch = (madeUpTo: string | null, checkedOn: string): { madeUpTo: string | null; checkedOn: string } => ({ madeUpTo, checkedOn })
    expect(confirmationMadeUpTo({ companiesHouse: ch('2026-08-01', '2026-11-03'), workbook: '2025-08-01' }, today)).toBe('2026-08-01')
    // Companies House wins while fresh, even over a later workbook date.
    expect(confirmationMadeUpTo({ companiesHouse: ch('2025-08-01', '2026-10-20'), workbook: '2026-08-01' }, today)).toBe('2025-08-01')
    // Checked 30 days ago or more: stale, so the workbook's date is used.
    expect(confirmationMadeUpTo({ companiesHouse: ch('2026-08-01', '2026-10-04'), workbook: '2025-08-01' }, today)).toBe('2025-08-01')
    expect(confirmationMadeUpTo({ companiesHouse: ch(null, '2026-11-03'), workbook: '2025-08-01' }, today)).toBe('2025-08-01')
    expect(confirmationMadeUpTo({ workbook: '2025-08-01' }, today)).toBe('2025-08-01')
    expect(confirmationMadeUpTo({ companiesHouse: ch('2026-08-01', '2026-09-01') }, today)).toBeNull()
    expect(confirmationMadeUpTo({}, today)).toBeNull()
    // A date after today, or one that isn't a date, can't be the last one.
    expect(confirmationMadeUpTo({ companiesHouse: ch('2026-12-01', '2026-11-03'), workbook: '2027-01-01' }, today)).toBeNull()
    expect(confirmationMadeUpTo({ companiesHouse: ch('2026-02-30', '2026-11-03'), workbook: 'last year' }, today)).toBeNull()
    expect(confirmationMadeUpTo({ companiesHouse: ch('2026-08-01', 'yesterday'), workbook: '2025-08-01' }, today)).toBe('2025-08-01')

    expect(COMPANIES_HOUSE_FRESH_DAYS).toBe(30)
    expect(companiesHouseFresh('2026-10-05', today)).toBe(true)
    expect(companiesHouseFresh('2026-10-04', today)).toBe(false)
  })

  it('cross-checks the accounts against Companies House’s next due date, and keeps the rules’ date', () => {
    const company = (chAccountsNextDue: string | null): DeadlineFacts => facts({ yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', chAccountsNextDue, services: [service('accounts')] })
    const plain = deadlineOccurrences(company(null), RANGE)
    // Companies House agrees: nothing changes.
    expect(deadlineOccurrences(company('2026-12-31'), RANGE)).toEqual(plain)
    // Companies House has the accounts a month later (its year end is 30 Apr): the accounts it is about say so; their date stands.
    const differs = deadlineOccurrences(company('2027-01-31'), RANGE)
    expect(differs.map((o) => [o.periodEnd, o.dueDate])).toEqual(plain.map((o) => [o.periodEnd, o.dueDate]))
    expect(differs[0].basis).toBe('Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House); Companies House has them due on 31 Jan 2027: check the year end on the record')
    expect(differs[1].basis).toBe(plain[1].basis)
    // The same period reads the same whatever range is asked for.
    expect(deadlineOccurrences(company('2027-01-31'), { from: '2026-03-01', to: '2026-04-30' })).toEqual([differs[0]])
    // A charity outside Companies House files with the Charity Commission: nothing to check.
    const charity = facts({ type: 'charity', yearEnd: { month: 3, day: 31 }, chAccountsNextDue: '2027-03-31', services: [service('accounts')] })
    expect(deadlineOccurrences(charity, RANGE).every((o) => !o.basis.includes('Companies House has them'))).toBe(true)
    // Corporation Tax is not checked against it.
    const ct = deadlineOccurrences(facts({ yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', chAccountsNextDue: '2027-01-31', services: [service('ct600')] }), RANGE)
    expect(ct.every((o) => !o.basis.includes('Companies House has them'))).toBe(true)
  })

  it('uses Companies House’s accounting reference date when a company has no year end, and a recorded year end always wins (C6.8a)', () => {
    const ard = { month: 3, day: 31 }
    const services = [service('accounts'), service('ct600'), service('vat')]
    const fallback = facts({ incorporationDate: '2014-06-02', vatStagger: 'annual', chAccountingReferenceDate: ard, services })
    const list = deadlineOccurrences(fallback, RANGE)
    // Accounts and Corporation Tax as if the record said 31 March, each saying where the year end came from.
    const recorded = deadlineOccurrences({ ...fallback, yearEnd: ard }, RANGE)
    expect(list.map((o) => [o.kind, o.periodEnd, o.dueDate, o.rule])).toEqual(recorded.map((o) => [o.kind, o.periodEnd, o.dueDate, o.rule]))
    expect(pick(list, 'accounts').map((o) => [o.periodEnd, o.dueDate])).toEqual([
      ['2026-03-31', '2026-12-31'],
      ['2027-03-31', '2027-12-31']
    ])
    expect(pick(list, 'ct600').map((o) => o.dueDate)).toEqual(['2027-03-31', '2028-03-31'])
    expect(pick(list, 'ct_payment').map((o) => o.dueDate)).toEqual(['2027-01-01', '2028-01-01'])
    const note = '; the year end is Companies House’s accounting reference date (31 March), as the client’s record has none: add the year end to the record'
    expect(pick(list, 'accounts')[0].basis).toBe(`Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)${note}`)
    expect(list.every((o) => o.basis.endsWith(note))).toBe(true)
    expect(recorded.every((o) => !o.basis.includes('accounting reference date'))).toBe(true)
    // No "cannot work out" note, and the finding names the services it unblocks.
    expect(deadlinePlanProblems(fallback)).toEqual([])
    expect(yearEndInUse(fallback)).toEqual({ yearEnd: ard, from: 'companies_house', unblocks: ['accounts', 'ct600', 'vat'] })
    // A recorded year end always wins over the accounting reference date.
    const both = facts({ yearEnd: { month: 12, day: 31 }, chAccountingReferenceDate: ard, services: [service('accounts')] })
    expect(pick(deadlineOccurrences(both, RANGE), 'accounts').map((o) => o.periodEnd)).toEqual(['2026-12-31', '2027-12-31'])
    expect(yearEndInUse(both)).toEqual({ yearEnd: { month: 12, day: 31 }, from: 'record', unblocks: ['accounts'] })
    // Neither: nothing is made, and the "cannot work out" notes stand.
    const neither = facts({ incorporationDate: '2014-06-02', services: [service('accounts'), service('ct600')] })
    expect(deadlineOccurrences(neither, RANGE)).toEqual([])
    expect(yearEndInUse(neither)).toBeNull()
    expect(deadlinePlanProblems(neither).map((p) => [p.service, p.need])).toEqual([
      ['accounts', 'Add the year end to the client’s record to work out the accounts deadline.'],
      ['ct600', 'Add the year end to the client’s record to work out the Corporation Tax deadlines.']
    ])
    // Only a client on the register takes it, and only a day the month has.
    const person = facts({ type: 'sole_trader', chAccountingReferenceDate: ard, services: [service('accounts')] })
    expect(yearEndInUse(person)).toBeNull()
    expect(yearEndInUse(facts({ chAccountingReferenceDate: { month: 4, day: 31 }, services: [service('accounts')] }))).toBeNull()
    expect(deadlinePlanProblems(facts({ chAccountingReferenceDate: { month: 4, day: 31 }, services: [service('accounts')] })).map((p) => p.service)).toEqual(['accounts'])
  })

  it('gives VAT returns by stagger, monthly and annual', () => {
    const q = deadlineOccurrences(facts({ vatStagger: '2', services: [service('vat')] }), { from: '2026-06-01', to: '2026-12-31' })
    expect(q.map((o) => [o.periodEnd, o.dueDate])).toEqual([
      ['2026-07-31', '2026-09-07'],
      ['2026-10-31', '2026-12-07']
    ])
    expect(q[0].basis).toBe('VAT return for the quarter ending 31 Jul 2026: 1 month and 7 days after the quarter end (quarters ending Apr, Jul, Oct, Jan)')
    const m = deadlineOccurrences(facts({ vatStagger: 'monthly', services: [service('vat')] }), { from: '2026-09-01', to: '2026-11-30' })
    expect(m.map((o) => o.dueDate)).toEqual(['2026-11-07', '2026-12-07', '2027-01-07'])
    const a = deadlineOccurrences(facts({ vatStagger: 'annual', yearEnd: { month: 12, day: 31 }, services: [service('vat')] }), RANGE)
    expect(a.map((o) => o.dueDate)).toEqual(['2027-02-28', '2028-02-29'])
  })

  it('respects when a service started and ended', () => {
    const list = deadlineOccurrences(facts({ vatStagger: '1', services: [service('vat', '2026-06-01', '2026-12-31')] }), RANGE)
    // The quarter to 31 Mar is due 7 May, before the service started; quarters after 31 Dec aren't ours.
    expect(list.map((o) => o.periodEnd)).toEqual(['2026-06-30', '2026-09-30', '2026-12-31'])
  })

  it('gives people Self Assessment, from the service or from a registration filed through our agent account', () => {
    const bySerivce = deadlineOccurrences(facts({ type: 'individual', services: [service('self_assessment')] }), RANGE)
    expect(bySerivce.map((o) => [o.taxYear, o.dueDate])).toEqual([
      ['2025-26', '2027-01-31'],
      ['2026-27', '2028-01-31']
    ])
    const byRegister = deadlineOccurrences(facts({ type: 'sole_trader', sa: { status: 'registered', filingRoutes: ['own_agent'] } }), RANGE)
    expect(byRegister).toHaveLength(2)
    expect(byRegister[0].basis).toContain('filed through our agent account')
    expect(deadlineOccurrences(facts({ type: 'sole_trader', sa: { status: 'registered', filingRoutes: ['client_account'] } }), RANGE)).toEqual([])
    // A company is never given a Self Assessment return.
    expect(deadlineOccurrences(facts({ type: 'company', services: [service('self_assessment')] }), RANGE)).toEqual([])
  })

  it('gives partnership and trust returns only to partnerships and trusts', () => {
    expect(pick(deadlineOccurrences(facts({ type: 'partnership', services: [service('partnership_return')] }), RANGE), 'partnership_return')).toHaveLength(2)
    expect(deadlineOccurrences(facts({ type: 'company', services: [service('partnership_return')] }), RANGE)).toEqual([])
    expect(pick(deadlineOccurrences(facts({ type: 'trust', services: [service('trust_return')] }), RANGE), 'trust_return')[0].basis).toContain('SA900')
  })

  it('gives a payroll year end per running PAYE scheme, and P11Ds', () => {
    const list = deadlineOccurrences(
      facts({
        services: [service('payroll'), service('p11d')],
        payrollSchemes: [
          { id: 4, payeReference: '123/AB45678', status: 'running', cisContractor: false },
          { id: 5, payeReference: '123/CD99999', status: 'closed', cisContractor: false }
        ]
      }),
      RANGE
    )
    const ye = pick(list, 'payroll_year_end')
    expect(ye.map((o) => [o.taxYear, o.source, o.dueDate])).toEqual([
      ['2025-26', 'payroll:4', '2026-04-19'],
      ['2026-27', 'payroll:4', '2027-04-19']
    ])
    expect(ye[0].basis).toContain('PAYE 123/AB45678')
    expect(pick(list, 'p11d').map((o) => o.dueDate)).toEqual(['2026-07-06', '2027-07-06'])
  })

  it('gives CIS returns monthly and MTD updates quarterly from April 2026', () => {
    const cis = deadlineOccurrences(facts({ services: [service('cis')] }), { from: '2026-10-01', to: '2026-12-31' })
    expect(cis.map((o) => [o.periodEnd, o.dueDate])).toEqual([
      ['2026-10-05', '2026-10-19'],
      ['2026-11-05', '2026-11-19'],
      ['2026-12-05', '2026-12-19']
    ])
    const mtd = deadlineOccurrences(facts({ type: 'sole_trader', services: [service('mtd_income_tax')] }), { from: '2026-01-01', to: '2027-04-30' })
    expect(mtd.map((o) => [o.periodStart, o.periodEnd, o.dueDate])).toEqual([
      ['2026-04-06', '2026-07-05', '2026-08-07'],
      ['2026-07-06', '2026-10-05', '2026-11-07'],
      ['2026-10-06', '2027-01-05', '2027-02-07'],
      ['2027-01-06', '2027-04-05', '2027-05-07']
    ])
  })

  it('gives a re-declaration for each pension, already done when the register shows it made', () => {
    const list = deadlineOccurrences(
      facts({ pensions: [{ id: 9, provider: 'NEST', letterCode: '1234567890', dutiesStartDate: '2016-04-01', declarationDate: '2025-05-12' }] }),
      { from: '2020-01-01', to: '2028-12-31' }
    )
    expect(list.map((o) => [o.periodEnd, o.dueDate, o.source, o.doneOn ?? null])).toEqual([
      ['2022-04-01', '2022-08-31', 'pension:9', null],
      ['2025-04-01', '2025-08-31', 'pension:9', '2025-05-12'],
      ['2028-04-01', '2028-08-31', 'pension:9', null]
    ])
    expect(list[1].basis).toContain('NEST, letter code 1234567890')
    expect(list[1].basis).toContain('the 9th anniversary of the duties start date 1 Apr 2016')
  })

  it('gives accounts, CT600 and CT payment the start of their period of account as the day they open', () => {
    const facts31Mar = facts({ yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', services: [service('accounts'), service('ct600')] })
    const list = deadlineOccurrences(facts31Mar, RANGE)
    for (const kind of ['accounts', 'ct600', 'ct_payment']) {
      expect(pick(list, kind).map((o) => [o.periodEnd, o.opensOn])).toEqual([
        ['2026-03-31', '2025-04-01'],
        ['2027-03-31', '2026-04-01']
      ])
    }
    // On 27 Oct 2026 the year to 31 Mar 2027 has opened, though its returns are due more than a year ahead.
    const yearInProgress = list.filter((o) => o.periodEnd === '2027-03-31')
    expect(yearInProgress.map((o) => [o.kind, o.dueDate])).toEqual([
      ['accounts', '2027-12-31'],
      ['ct_payment', '2028-01-01'],
      ['ct600', '2028-03-31']
    ])
    expect(yearInProgress.every((o) => o.opensOn <= '2026-10-27')).toBe(true)

    // A first period opens on incorporation; both Corporation Tax periods of a long first period use it.
    const long = deadlineOccurrences(facts({ yearEnd: { month: 6, day: 30 }, incorporationDate: '2025-06-02', services: [service('accounts'), service('ct600')] }), { from: '2025-01-01', to: '2027-12-31' })
    expect(pick(long, 'accounts').map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2026-06-30', '2025-06-02'],
      ['2027-06-30', '2026-07-01']
    ])
    for (const kind of ['ct600', 'ct_payment']) {
      expect(pick(long, kind).map((o) => [o.periodStart, o.periodEnd, o.opensOn])).toEqual([
        ['2025-06-02', '2026-06-01', '2025-06-02'],
        ['2026-06-02', '2026-06-30', '2025-06-02'],
        [null, '2027-06-30', '2026-07-01']
      ])
    }
    const short = deadlineOccurrences(facts({ yearEnd: { month: 3, day: 31 }, incorporationDate: '2025-06-02', services: [service('accounts'), service('ct600')] }), RANGE)
    expect(short.filter((o) => o.periodEnd === '2026-03-31').map((o) => [o.kind, o.opensOn])).toEqual([
      ['accounts', '2025-06-02'],
      ['ct_payment', '2025-06-02'],
      ['ct600', '2025-06-02']
    ])

    // A charity that isn't a company; and February year ends, with 29 February kept to the 28th in other years.
    const charity = deadlineOccurrences(facts({ type: 'charity', yearEnd: { month: 12, day: 31 }, services: [service('accounts')] }), RANGE)
    expect(charity.map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2026-12-31', '2026-01-01'],
      ['2027-12-31', '2027-01-01']
    ])
    const leap = deadlineOccurrences(facts({ yearEnd: { month: 2, day: 29 }, services: [service('accounts')] }), { from: '2027-01-01', to: '2029-12-31' })
    expect(leap.map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2027-02-28', '2026-03-01'],
      ['2028-02-29', '2027-03-01'],
      ['2029-02-28', '2028-03-01']
    ])
    const feb28 = deadlineOccurrences(facts({ yearEnd: { month: 2, day: 28 }, services: [service('accounts')] }), { from: '2029-01-01', to: '2029-12-31' })
    expect(feb28.map((o) => [o.periodEnd, o.opensOn])).toEqual([['2029-02-28', '2028-02-29']])
  })

  it('opens a confirmation statement the day after the previous made-up-to date, the first on incorporation', () => {
    const later = deadlineOccurrences(facts({ incorporationDate: '2014-06-02', services: [service('confirmation_statement')] }), RANGE)
    expect(later.map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2026-06-02', '2025-06-03'],
      ['2027-06-02', '2026-06-03']
    ])
    const first = deadlineOccurrences(facts({ incorporationDate: '2025-06-02', services: [service('company_secretarial')] }), RANGE)
    expect(first.map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2026-06-02', '2025-06-02'],
      ['2027-06-02', '2026-06-03']
    ])
  })

  it('opens Self Assessment, the partnership and trust returns, P11D and the payroll year end on 6 April', () => {
    const tax = (type: DeadlineFacts['type'], key: string): DeadlineOccurrence[] => deadlineOccurrences(facts({ type, services: [service(key)] }), RANGE)
    const lists = [tax('individual', 'self_assessment'), tax('partnership', 'partnership_return'), tax('trust', 'trust_return'), tax('company', 'p11d'), tax('company', 'payroll')]
    for (const list of lists) {
      expect(list.map((o) => [o.taxYear, o.opensOn])).toEqual([
        ['2025-26', '2025-04-06'],
        ['2026-27', '2026-04-06']
      ])
    }
    expect(lists.map((list) => list[0].kind)).toEqual(['self_assessment', 'partnership_return', 'trust_return', 'p11d', 'payroll_year_end'])
    // SA 2026-27, due 31 Jan 2028, has opened by 27 Oct 2026.
    expect(lists[0][1]).toMatchObject({ dueDate: '2028-01-31', opensOn: '2026-04-06', periodStart: null })
  })

  it('opens VAT, CIS and MTD on their period start, and a re-declaration on its re-enrolment date', () => {
    const q = deadlineOccurrences(facts({ vatStagger: '2', services: [service('vat')] }), { from: '2026-06-01', to: '2027-01-31' })
    expect(q.map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2026-07-31', '2026-05-01'],
      ['2026-10-31', '2026-08-01'],
      ['2027-01-31', '2026-11-01']
    ])
    const feb = deadlineOccurrences(facts({ vatStagger: '3', services: [service('vat')] }), { from: '2027-02-01', to: '2027-02-28' })
    expect(feb.map((o) => [o.periodEnd, o.opensOn])).toEqual([['2027-02-28', '2026-12-01']])
    const m = deadlineOccurrences(facts({ vatStagger: 'monthly', services: [service('vat')] }), { from: '2026-09-01', to: '2026-10-31' })
    expect(m.map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2026-09-30', '2026-09-01'],
      ['2026-10-31', '2026-10-01']
    ])
    const a = deadlineOccurrences(facts({ vatStagger: 'annual', yearEnd: { month: 12, day: 31 }, services: [service('vat')] }), RANGE)
    expect(a.map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2026-12-31', '2026-01-01'],
      ['2027-12-31', '2027-01-01']
    ])
    // The VAT period's start is worked out, not stored: the stored period start is unchanged.
    expect([...q, ...m, ...a].every((o) => o.periodStart === null)).toBe(true)

    const cis = deadlineOccurrences(facts({ services: [service('cis')] }), { from: '2026-10-01', to: '2026-11-30' })
    expect(cis.map((o) => [o.periodEnd, o.opensOn])).toEqual([
      ['2026-10-05', '2026-09-06'],
      ['2026-11-05', '2026-10-06']
    ])
    const mtd = deadlineOccurrences(facts({ type: 'sole_trader', services: [service('mtd_income_tax')] }), { from: '2026-01-01', to: '2027-04-30' })
    expect(mtd.every((o) => o.opensOn === o.periodStart)).toBe(true)
    expect(mtd[0].opensOn).toBe('2026-04-06')
    const pension = deadlineOccurrences(facts({ pensions: [{ id: 9, provider: 'NEST', letterCode: null, dutiesStartDate: '2016-04-01', declarationDate: null }] }), { from: '2020-01-01', to: '2028-12-31' })
    expect(pension.map((o) => [o.periodEnd, o.opensOn, o.dueDate])).toEqual([
      ['2022-04-01', '2022-04-01', '2022-08-31'],
      ['2025-04-01', '2025-04-01', '2025-08-31'],
      ['2028-04-01', '2028-04-01', '2028-08-31']
    ])
  })

  it('gives every occurrence of every kind an opening day on or before its period end, under the rules’ current version', () => {
    const everything = deadlineOccurrences(
      facts({
        yearEnd: { month: 3, day: 31 },
        incorporationDate: '2014-06-02',
        vatStagger: '1',
        services: ['accounts', 'ct600', 'confirmation_statement', 'vat', 'payroll', 'p11d', 'cis'].map((k) => service(k)),
        payrollSchemes: [{ id: 4, payeReference: '123/AB45678', status: 'running', cisContractor: false }],
        pensions: [{ id: 9, provider: 'NEST', letterCode: null, dutiesStartDate: '2017-04-01', declarationDate: null }]
      }),
      RANGE
    )
    expect(new Set(everything.map((o) => o.kind))).toEqual(new Set(['accounts', 'ct600', 'ct_payment', 'confirmation_statement', 'vat_return', 'payroll_year_end', 'p11d', 'cis_return', 'pension_redeclaration']))
    for (const o of everything) {
      expect(o.opensOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(o.opensOn <= o.periodEnd).toBe(true)
    }
    // Written out, so a bump is a change this file sees: 2026.11 for the made-up-to cycle and the accounts' cross-check (P7.7, P7.7c);
    // 2026.12 for HMRC's VAT periods and the projection beyond them (P8.54); 2026.13 for periods of account from anchors (P7.26);
    // 2026.14 for first accounts over 12 months from the first anniversary of incorporation (s442(3), P7.27);
    // 2026.15 for deadlines from the recorded accounting periods and every CT600 on the latest limb of FA 1998 Sch 18 para 14(1) (P7.46);
    // 2026.16 for a CT600 never before 3 months after HMRC's notice to file, when its served day is recorded (para 14(1)(d), P7.46c).
    expect(DEADLINE_RULES_VERSION).toBe('2026.16')
    expect(everything.every((o) => o.rule.endsWith('@2026.16'))).toBe(true)
  })

  it('gives the same deadlines, field by field, when the accounts on file follow the year end (P7.26, the metamorphic check)', () => {
    const cases: Array<Partial<DeadlineFacts>> = [
      { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02' },
      { yearEnd: { month: 3, day: 31 }, incorporationDate: '2025-06-02' },
      { yearEnd: { month: 12, day: 31 }, incorporationDate: '2024-07-01' },
      { yearEnd: { month: 2, day: 29 }, incorporationDate: '2019-09-30' },
      { type: 'charity', yearEnd: { month: 8, day: 31 }, incorporationDate: null }
    ]
    const range = { from: '2024-10-27', to: '2030-04-27' }
    for (const c of cases) {
      const plain = facts({ ...c, vatStagger: 'annual', services: ['accounts', 'ct600', 'vat'].map((k) => service(k)) })
      const before = deadlineOccurrences(plain, range)
      const onFile = pick(before, 'accounts')
        .map((o) => o.periodEnd)
        .filter((end) => end < '2026-10-27')
      expect(onFile.length).toBeGreaterThan(0)
      expect(deadlineOccurrences({ ...plain, accountsOnFile: ['2015-03-31', ...onFile] }, range)).toEqual(before)
    }
  })

  it('keeps the ended period after a bare year-end edit, and takes the new one as shortened (DC-17)', () => {
    // The accounts to 31 Mar 2026 are on file; the year end is then changed to 30 June.
    const list = deadlineOccurrences(
      facts({ yearEnd: { month: 6, day: 30 }, incorporationDate: '2014-06-02', accountsOnFile: ['2025-03-31', '2026-03-31'], services: [service('accounts'), service('ct600')] }),
      RANGE
    )
    expect(pick(list, 'accounts').map((o) => [o.periodStart, o.periodEnd, o.dueDate, o.opensOn])).toEqual([
      [null, '2026-03-31', '2026-12-31', '2025-04-01'],
      ['2026-04-01', '2026-06-30', '2027-03-31', '2026-04-01'],
      [null, '2027-06-30', '2028-03-31', '2026-07-01']
    ])
    expect(pick(list, 'accounts')[1].basis).toBe(
      'Accounts for the period 1 Apr 2026 to 30 Jun 2026: 9 months after the period end (private company, Companies House); the period after the accounts to 31 Mar 2026 runs to the year end on the record, so it is taken as shortened: check the accounting period with Companies House'
    )
    // No phantom year to 30 Jun 2026 overlapping the accounts on file, and the ended period's Corporation Tax stays.
    expect(pick(list, 'ct600').map((o) => [o.periodStart, o.periodEnd, o.dueDate])).toEqual([
      [null, '2026-03-31', '2027-03-31'],
      ['2026-04-01', '2026-06-30', '2027-06-30'],
      [null, '2027-06-30', '2028-06-30']
    ])
    expect(pick(list, 'ct_payment').map((o) => [o.periodEnd, o.dueDate])).toEqual([
      ['2026-03-31', '2027-01-01'],
      ['2026-06-30', '2027-04-01'],
      ['2027-06-30', '2028-04-01']
    ])
    expect(pick(list, 'ct600')[1].basis).toBe('Corporation Tax return for 1 Apr 2026 to 30 Jun 2026 (a period of account taken as shortened, as the year end changed): 12 months after the period end')
  })

  it('says what’s missing before deadlines can be worked out', () => {
    const problems = deadlinePlanProblems(facts({ services: [service('accounts'), service('vat'), service('confirmation_statement'), service('pension'), service('self_assessment')] }))
    expect(problems.map((p) => [p.service, p.fix])).toEqual([
      ['accounts', 'record'],
      ['confirmation_statement', 'record'],
      ['vat', 'record'],
      ['self_assessment', 'services'],
      ['pension', 'registers']
    ])
    expect(deadlinePlanProblems(facts({ type: 'individual', services: [service('ct600')] }))[0].need).toContain('Corporation Tax returns are for companies')
    expect(deadlinePlanProblems(facts({ yearEnd: { month: 3, day: 31 }, services: [service('accounts')] }))).toEqual([])
  })

  it('says when a VAT number or VAT history is on file but no VAT service is running (C6.4, DC-3)', () => {
    const note = { service: 'vat', kind: 'vat_return', need: VAT_EVIDENCE_WITHOUT_SERVICE, fix: 'services' }
    expect(VAT_EVIDENCE_WITHOUT_SERVICE.startsWith('VAT number or VAT history on file but no VAT service')).toBe(true)
    // Either fact, or both, with no VAT service: the note, once, whatever the type of client.
    expect(deadlinePlanProblems(facts({ vatNumber: 'GB123456789' }))).toEqual([note])
    expect(deadlinePlanProblems(facts({ hasVatHistory: true }))).toEqual([note])
    expect(deadlinePlanProblems(facts({ type: 'sole_trader', vatNumber: 'GB123456789', hasVatHistory: true, vatStagger: '2' }))).toEqual([note])
    // Beside the other services' problems, not instead of them; and never a deadline of its own.
    expect(deadlinePlanProblems(facts({ vatNumber: 'GB123456789', services: [service('accounts')] }))).toEqual([expect.objectContaining({ service: 'accounts' }), note])
    expect(deadlineOccurrences(facts({ vatNumber: 'GB123456789', hasVatHistory: true, vatStagger: '1' }), RANGE)).toEqual([])

    // With the VAT service running, no such note: a stagger leaves nothing to say, and a missing one gets its own note only.
    const running = { vatNumber: 'GB123456789', hasVatHistory: true, services: [service('vat')] }
    expect(deadlinePlanProblems(facts({ ...running, vatStagger: '1' }))).toEqual([])
    expect(deadlinePlanProblems(facts(running)).map((p) => p.need)).toEqual(['Add the VAT periods (the stagger) to the client’s record to work out the VAT return deadlines.'])
    // A service with an end date is still the client's VAT service.
    expect(deadlinePlanProblems(facts({ ...running, vatStagger: '1', services: [service('vat', '2020-04-01', '2025-12-31')] }))).toEqual([])

    // Neither fact: no note, whether left out, empty or blank; a stagger alone is neither.
    expect(deadlinePlanProblems(facts({}))).toEqual([])
    expect(deadlinePlanProblems(facts({ vatNumber: null, hasVatHistory: false }))).toEqual([])
    expect(deadlinePlanProblems(facts({ vatNumber: '   ' }))).toEqual([])
    expect(deadlinePlanProblems(facts({ vatStagger: '1' }))).toEqual([])
  })

  it('says what a deadline is for', () => {
    expect(deadlinePeriod({ kind: 'accounts', periodEnd: '2026-03-31' })).toBe('Year ending 31 Mar 2026')
    expect(deadlinePeriod({ kind: 'self_assessment', periodEnd: '2026-04-05', taxYear: '2025-26' })).toBe('Tax year 2025-26')
    expect(deadlinePeriod({ kind: 'vat_return', periodEnd: '2026-09-30' })).toBe('Period ending 30 Sep 2026')
    expect(deadlinePeriod({ kind: 'confirmation_statement', periodEnd: '2026-06-02' })).toBe('Made up to 2 Jun 2026')
    expect(deadlinePeriod({ kind: 'other', periodEnd: '2026-06-02', title: 'CGT on 4 Mill Lane' })).toBe('CGT on 4 Mill Lane')
  })
})

// The examples of 07 §36.7 (*Due dates*), as the owner signed them off (OD-54, docs/OD-54_SIGN-OFF.md, with row 12's
// correction), worked through deadlineOccurrences() from a period recorded on the client's file (C15.26a, P7.46a).
describe('due dates of recorded accounting periods (07 §36.7; OD-54)', () => {
  const WIDE = { from: '2025-01-01', to: '2030-12-31' }
  type Row = [string | null, string, string, string]

  /** A company's accounts, CT600 and CT payment rows whose period ends inside the one recorded period of account, in period order. */
  const recordedDue = (period: RecordedPeriod, over: Partial<DeadlineFacts>): Record<'accounts' | 'ct600' | 'ct_payment', DeadlineOccurrence[]> => {
    const list = deadlineOccurrences(facts({ incorporationDate: '2014-06-02', services: [service('accounts'), service('ct600')], accountingPeriods: [period], ...over }), WIDE)
    const of = (kind: DeadlineKind): DeadlineOccurrence[] =>
      pick(list, kind)
        .filter((o) => o.periodEnd >= period.startsOn && o.periodEnd <= period.endsOn)
        .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd))
    return { accounts: of('accounts'), ct600: of('ct600'), ct_payment: of('ct_payment') }
  }
  /** [period start, period end, due date, rule without its version]. */
  const brief = (list: DeadlineOccurrence[]): Row[] => list.map((o) => [o.periodStart, o.periodEnd, o.dueDate, o.rule.split('@')[0]!])

  it('gives an extended period that is not the first its accounts 9 months after its end, both CT600s 30 Jun 2028 and a payment for each CT period', () => {
    const due = recordedDue({ startsOn: '2026-04-01', endsOn: '2027-06-30', change: 'extended', noticeOn: '2026-12-01' }, { yearEnd: { month: 6, day: 30 } })
    expect(brief(due.accounts)).toEqual([['2026-04-01', '2027-06-30', '2028-03-31', 'accounts.private.9m']])
    // 15 months, so not over 18: the first CT period's return is due 12 months after the period of account ends (para 14(1)(b)).
    expect(brief(due.ct600)).toEqual([
      ['2026-04-01', '2027-03-31', '2028-06-30', 'ct600.account.12m'],
      ['2027-04-01', '2027-06-30', '2028-06-30', 'ct600.12m']
    ])
    expect(brief(due.ct_payment)).toEqual([
      ['2026-04-01', '2027-03-31', '2028-01-01', 'ct_payment.9m1d'],
      ['2027-04-01', '2027-06-30', '2028-04-01', 'ct_payment.9m1d']
    ])
  })

  it('gives an extended first period the later of 9 months from the first anniversary of incorporation and 3 months after its end (CA 2006 s442(3))', () => {
    const due = recordedDue({ startsOn: '2026-01-01', endsOn: '2027-06-30', change: 'extended', noticeOn: '2026-09-01' }, { yearEnd: { month: 6, day: 30 }, incorporationDate: '2026-01-01' })
    expect(brief(due.accounts)).toEqual([['2026-01-01', '2027-06-30', '2027-10-01', 'accounts.first.21m3m']])
  })

  it('gives a shortened first period the later of 9 months after its end and 3 months from the notice (CA 2006 s442(4))', () => {
    // Incorporated 15 Apr 2026 (reference date 30 Apr 2027, s391(4)) and shortened to 31 Mar 2027: not over 12 months, so
    // its base date is 9 months after its end. Both notices come before the unshortened period's deadline, 15 Jan 2028 (s392(4)).
    const shortened = (noticeOn: string): Record<'accounts' | 'ct600' | 'ct_payment', DeadlineOccurrence[]> =>
      recordedDue({ startsOn: '2026-04-15', endsOn: '2027-03-31', change: 'shortened', noticeOn }, { yearEnd: { month: 3, day: 31 }, incorporationDate: '2026-04-15' })
    expect(brief(shortened('2027-09-01').accounts)).toEqual([['2026-04-15', '2027-03-31', '2027-12-31', 'accounts.private.9m']])
    const late = shortened('2027-12-01').accounts
    expect(brief(late)).toEqual([['2026-04-15', '2027-03-31', '2028-03-01', 'accounts.notice.3m']])
    expect(late[0]!.basis).toBe(
      'First accounts, for 15 Apr 2026 to 31 Mar 2027 (shortened): 3 months from the notice of 1 Dec 2027, as that is later than 9 months after the period end (CA 2006 s442(2), s442(4); private company, Companies House)'
    )
  })

  it('gives a shortened period that is not the first 9 months after its end when that is later than 3 months from the notice', () => {
    const due = recordedDue({ startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'shortened', noticeOn: '2026-10-15' }, { yearEnd: { month: 12, day: 31 } })
    expect(brief(due.accounts)).toEqual([['2026-04-01', '2026-12-31', '2027-09-30', 'accounts.private.9m']])
  })

  it('splits the 30-month administration-extended period into three CT periods, each CT600 on the latest limb of para 14(1) (OD-54, row 12 as corrected)', () => {
    const due = recordedDue(
      { startsOn: '2026-04-01', endsOn: '2028-09-30', change: 'extended', noticeOn: '2026-12-01', limitException: 'administration' },
      { yearEnd: { month: 9, day: 30 } }
    )
    expect(brief(due.accounts)).toEqual([['2026-04-01', '2028-09-30', '2029-06-30', 'accounts.private.9m']])
    // Over 18 months: the first return is due 30 months from the start (para 14(1)(c)); the second and third 12 months after
    // their own ends (para 14(1)(a)). The second is 31 Mar 2029, not 30 Sep 2028 (the owner's correction to row 12).
    expect(brief(due.ct600)).toEqual([
      ['2026-04-01', '2027-03-31', '2028-09-30', 'ct600.account.30m'],
      ['2027-04-01', '2028-03-31', '2029-03-31', 'ct600.12m'],
      ['2028-04-01', '2028-09-30', '2029-09-30', 'ct600.12m']
    ])
    expect(due.ct600[0]!.basis).toBe(
      'Corporation Tax return for 1 Apr 2026 to 31 Mar 2027 (the first twelve months of a longer period of accounts: CTA 2009 s10(1)(a)): 30 months from the start of the period of accounts on 1 Apr 2026, as it is longer than 18 months (FA 1998 Sch 18 para 14(1)(c))'
    )
    expect(brief(due.ct_payment)).toEqual([
      ['2026-04-01', '2027-03-31', '2028-01-01', 'ct_payment.9m1d'],
      ['2027-04-01', '2028-03-31', '2029-01-01', 'ct_payment.9m1d'],
      ['2028-04-01', '2028-09-30', '2029-07-01', 'ct_payment.9m1d']
    ])
  })
})

// The two lists of 07 §36.4 (*Filing guard*, DC-19), written out here rather than read from the rules, so moving a kind is a change this file sees.
const FILED_AFTER_THE_PERIOD: DeadlineKind[] = ['accounts', 'ct600', 'vat_return', 'self_assessment', 'partnership_return', 'trust_return', 'p11d']
const FILED_AT_ANY_TIME: DeadlineKind[] = ['ct_payment', 'payroll_year_end', 'confirmation_statement', 'cis_return', 'mtd_update', 'pension_redeclaration', 'other']

// ── HMRC's facts (P8.54; 07 §27.1, §27.3, §27.4) ─────────────────────────────

/** A quarter or month as HMRC returns it: open unless `received` is given. */
const ob = (start: string, end: string, due: string, received: string | null = null, marker: HmrcObligation['marker'] = null): HmrcObligation => ({
  start,
  end,
  due,
  status: received ? 'fulfilled' : 'open',
  received,
  marker
})
const feed = (obligations: HmrcObligation[], over: Partial<HmrcFeed> = {}): HmrcFeed => ({ state: 'ok', complete: { from: '2025-11-09', to: '2026-11-09' }, obligations, ...over })
/** Stagger 1 (Mar, Jun, Sep, Dec) as HMRC lists it on 9 Nov 2026: three received, the Sep quarter open. */
const STAGGER_1 = [
  ob('2025-10-01', '2025-12-31', '2026-02-07', '2026-02-02'),
  ob('2026-01-01', '2026-03-31', '2026-05-07', '2026-05-01'),
  ob('2026-04-01', '2026-06-30', '2026-08-07', '2026-08-05'),
  ob('2026-07-01', '2026-09-30', '2026-11-07')
]
const vatClient = (over: Partial<DeadlineFacts>): DeadlineFacts => facts({ services: [service('vat')], ...over })
const vatOnly = (list: DeadlineOccurrence[]): Array<[string, string, string]> => pick(list, 'vat_return').map((o) => [o.periodEnd, o.dueDate, o.rule.split('@')[0]!])

describe('deadlines from HMRC’s facts', () => {
  it('takes the feed states of 07 §27.1, and the facts carry no timestamp or period key', () => {
    expect([...HMRC_FEED_STATES]).toEqual(['ok', 'stale', 'stopped', 'not_authorised', 'insolvent', 'not_found', 'not_enrolled', 'no_obligations'])
    expect(Object.keys(ob('2026-07-01', '2026-09-30', '2026-11-07')).sort()).toEqual(['due', 'end', 'marker', 'received', 'start', 'status'])
    expect(Object.keys(feed([])).sort()).toEqual(['complete', 'obligations', 'state'])
  })

  it('gives HMRC’s periods up to its horizon, with HMRC’s due date and a basis built only from its fields, and the rules beyond it', () => {
    const list = deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(STAGGER_1) } }), RANGE)
    expect(vatOnly(list)).toEqual([
      ['2026-03-31', '2026-05-07', 'vat.hmrc'],
      ['2026-06-30', '2026-08-07', 'vat.hmrc'],
      ['2026-09-30', '2026-11-07', 'vat.hmrc'],
      ['2026-12-31', '2027-02-07', 'vat.1m7d'],
      ['2027-03-31', '2027-05-07', 'vat.1m7d'],
      ['2027-06-30', '2027-08-07', 'vat.1m7d'],
      ['2027-09-30', '2027-11-07', 'vat.1m7d'],
      ['2027-12-31', '2028-02-07', 'vat.1m7d']
    ])
    const sep = pick(list, 'vat_return').find((o) => o.periodEnd === '2026-09-30')!
    expect(sep).toEqual({
      kind: 'vat_return',
      periodEnd: '2026-09-30',
      periodStart: '2026-07-01',
      taxYear: null,
      source: '',
      dueDate: '2026-11-07',
      opensOn: '2026-07-01',
      basis: 'VAT return for 1 Jul 2026 to 30 Sep 2026: due 7 Nov 2026 (HMRC’s record)',
      rule: `vat.hmrc@${DEADLINE_RULES_VERSION}`
    })
    // A fulfilled obligation carries HMRC's received date.
    expect(pick(list, 'vat_return').find((o) => o.periodEnd === '2026-06-30')!.doneOn).toBe('2026-08-05')
    // The projection keeps the rules' basis while the record agrees with HMRC.
    expect(pick(list, 'vat_return').find((o) => o.periodEnd === '2026-12-31')!.basis).toBe(
      'VAT return for the quarter ending 31 Dec 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec)'
    )
  })

  it('wins on the due date, and says what the usual rule would give when it differs', () => {
    const late = [...STAGGER_1.slice(0, 3), ob('2026-07-01', '2026-09-30', '2026-11-09')]
    const sep = pick(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(late) } }), RANGE), 'vat_return').find((o) => o.periodEnd === '2026-09-30')!
    expect(sep.dueDate).toBe('2026-11-09')
    expect(sep.basis).toBe('VAT return for 1 Jul 2026 to 30 Sep 2026: due 9 Nov 2026 (HMRC’s record); the usual 1 month and 7 days gives 7 Nov 2026')
  })

  it('projects at the stagger HMRC’s periods show when the record is blank, and when it contradicts them', () => {
    const blank = deadlineOccurrences(vatClient({ vatStagger: null, hmrc: { vat: feed(STAGGER_1) } }), RANGE)
    const wrong = deadlineOccurrences(vatClient({ vatStagger: '2', hmrc: { vat: feed(STAGGER_1) } }), RANGE)
    for (const list of [blank, wrong]) {
      expect(vatOnly(list).filter(([, , r]) => r === 'vat.1m7d').map(([end]) => end)).toEqual(['2026-12-31', '2027-03-31', '2027-06-30', '2027-09-30', '2027-12-31'])
      expect(pick(list, 'vat_return').find((o) => o.periodEnd === '2026-12-31')!.basis).toBe(
        'VAT return for the quarter ending 31 Dec 2026: 1 month and 7 days after the quarter end (quarters ending Mar, Jun, Sep, Dec, as HMRC’s periods show)'
      )
    }
    // HMRC's periods stand in for the blank stagger, so nothing is missing.
    expect(deadlinePlanProblems(vatClient({ vatStagger: null, hmrc: { vat: feed(STAGGER_1) } }))).toEqual([])
    expect(deadlinePlanProblems(vatClient({ vatStagger: null })).map((p) => p.service)).toEqual(['vat'])
    // Monthly periods project monthly.
    const months = [ob('2026-08-01', '2026-08-31', '2026-10-07', '2026-10-01'), ob('2026-09-01', '2026-09-30', '2026-11-07')]
    expect(vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(months) } }), { from: '2026-08-01', to: '2026-12-31' }))).toEqual([
      ['2026-08-31', '2026-10-07', 'vat.hmrc'],
      ['2026-09-30', '2026-11-07', 'vat.hmrc'],
      ['2026-10-31', '2026-12-07', 'vat.1m7d'],
      ['2026-11-30', '2027-01-07', 'vat.1m7d'],
      ['2026-12-31', '2027-02-07', 'vat.1m7d']
    ])
  })

  it('reads the cadence from the latest periods back', () => {
    expect(inferVatCadence(STAGGER_1)).toBe('1')
    expect(inferVatCadence([ob('2026-05-01', '2026-07-31', '2026-09-07'), ob('2026-08-01', '2026-10-31', '2026-12-07')])).toBe('2')
    expect(inferVatCadence([ob('2026-06-01', '2026-08-31', '2026-10-07'), ob('2026-09-01', '2026-11-30', '2027-01-07')])).toBe('3')
    expect(inferVatCadence([ob('2025-04-01', '2026-03-31', '2026-05-31')])).toBe('annual')
    // A short first period after registration is passed over once two standard quarters follow it.
    expect(inferVatCadence([ob('2026-01-15', '2026-03-31', '2026-05-07'), ...STAGGER_1.slice(2)])).toBe('1')
    // One quarter can't tell; none can't either.
    expect(inferVatCadence([STAGGER_1[3]!])).toBeNull()
    expect(inferVatCadence([])).toBeNull()
    // 4-4-5 periods (not month ends) are irregular, and so is a stagger that changed at the latest period.
    expect(inferVatCadence([ob('2026-04-05', '2026-07-04', '2026-08-11'), ob('2026-07-05', '2026-10-03', '2026-11-10')])).toBe('irregular')
    expect(inferVatCadence([...STAGGER_1.slice(0, 3), ob('2026-07-01', '2026-10-31', '2026-12-07')])).toBe('irregular')
    // 0000 is never a period.
    expect(inferVatCadence([...STAGGER_1, ob('2026-01-01', '2026-12-31', '2027-01-31', null, 'outside')])).toBe('1')
  })

  it('gives no projection for irregular periods, for annual accounting, or when a single period can’t confirm the record', () => {
    const fourFourFive = [ob('2026-04-05', '2026-07-04', '2026-08-11', '2026-08-01'), ob('2026-07-05', '2026-10-03', '2026-11-10')]
    expect(vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(fourFourFive) } }), RANGE))).toEqual([
      ['2026-07-04', '2026-08-11', 'vat.hmrc'],
      ['2026-10-03', '2026-11-10', 'vat.hmrc']
    ])
    const annual = [ob('2025-04-01', '2026-03-31', '2026-05-31')]
    const yearly = pick(deadlineOccurrences(vatClient({ vatStagger: 'annual', yearEnd: { month: 3, day: 31 }, hmrc: { vat: feed(annual) } }), RANGE), 'vat_return')
    expect(yearly.map((o) => [o.periodEnd, o.rule.split('@')[0]])).toEqual([['2026-03-31', 'vat.hmrc']])
    expect(yearly[0]!.basis).toBe('Annual VAT return for 1 Apr 2025 to 31 Mar 2026: due 31 May 2026 (HMRC’s record)')
    // One quarter of the record's shape lets the record project beyond it (the quarters before it lie inside the window fetched in
    // full, where HMRC listed none); one of another shape, or a blank record, doesn't.
    const one = { vat: feed([STAGGER_1[3]!]) }
    expect(vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: one }), RANGE)).map(([end, , r]) => `${end} ${r}`)).toEqual([
      '2026-09-30 vat.hmrc',
      '2026-12-31 vat.1m7d',
      '2027-03-31 vat.1m7d',
      '2027-06-30 vat.1m7d',
      '2027-09-30 vat.1m7d',
      '2027-12-31 vat.1m7d'
    ])
    expect(vatOnly(deadlineOccurrences(vatClient({ vatStagger: '2', hmrc: one }), RANGE))).toEqual([['2026-09-30', '2026-11-07', 'vat.hmrc']])
    expect(vatOnly(deadlineOccurrences(vatClient({ vatStagger: null, hmrc: one }), RANGE))).toEqual([['2026-09-30', '2026-11-07', 'vat.hmrc']])
  })

  it('ends the projection at a 9999 final return, and never makes a deadline of a 0000 obligation', () => {
    const final = [...STAGGER_1.slice(0, 3), ob('2026-07-01', '2026-09-30', '2026-11-07', null, 'final')]
    const list = pick(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(final) } }), RANGE), 'vat_return')
    expect(list.map((o) => o.periodEnd)).toEqual(['2026-03-31', '2026-06-30', '2026-09-30'])
    expect(list[2]!.basis).toBe('Final VAT return (ceasing to trade) for 1 Jul 2026 to 30 Sep 2026: due 7 Nov 2026 (HMRC’s record)')
    const outside = [...STAGGER_1, ob('2026-01-01', '2026-12-31', '2027-01-31', null, 'outside')]
    const withOutside = pick(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(outside) } }), RANGE), 'vat_return')
    expect(withOutside.filter((o) => o.periodEnd === '2026-12-31').map((o) => o.rule.split('@')[0])).toEqual(['vat.1m7d'])
    expect(withOutside).toEqual(pick(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(STAGGER_1) } }), RANGE), 'vat_return'))
    // A feed with only a 0000 obligation is no HMRC data: the rules stand.
    const onlyOutside = { vat: feed([ob('2026-01-01', '2026-12-31', '2027-01-31', null, 'outside')]) }
    expect(vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: onlyOutside }), RANGE)).every(([, , r]) => r === 'vat.1m7d')).toBe(true)
  })

  it('raises a plan problem for a 9999 final return while the VAT service runs past it, and none once it ends there (P8.65l)', () => {
    const final = [...STAGGER_1.slice(0, 3), ob('2026-07-01', '2026-09-30', '2026-11-07', null, 'final')]
    const need = 'HMRC shows a final VAT return for the period ending 30 Sep 2026: end the VAT service there, or check the client’s VAT registration.'
    const running = vatClient({ vatStagger: '1', hmrc: { vat: feed(final) } })
    expect(deadlinePlanProblems(running)).toEqual([{ service: 'vat', kind: 'vat_return', need, fix: 'services' }])
    expect(deadlinePlanProblems(vatClient({ vatStagger: '1', services: [service('vat', null, '2027-03-31')], hmrc: { vat: feed(final) } })).map((p) => p.need)).toEqual([need])
    // The service ends on or before the final return's end: nothing.
    for (const ends of ['2026-09-30', '2026-06-30']) expect(deadlinePlanProblems(vatClient({ vatStagger: '1', services: [service('vat', null, ends)], hmrc: { vat: feed(final) } }))).toEqual([])
    // No final return, or only a 0000 obligation: nothing.
    expect(deadlinePlanProblems(vatClient({ vatStagger: '1', hmrc: { vat: feed(STAGGER_1) } }))).toEqual([])
    expect(deadlinePlanProblems(vatClient({ vatStagger: '1', hmrc: { vat: feed([...STAGGER_1, ob('2026-01-01', '2026-12-31', '2027-01-31', null, 'outside')]) } }))).toEqual([])
    // The occurrences are what they were without the problem.
    expect(pick(deadlineOccurrences(running, RANGE), 'vat_return').map((o) => o.periodEnd)).toEqual(['2026-03-31', '2026-06-30', '2026-09-30'])
  })

  it('keeps the rules’ periods outside HMRC’s knowledge while the feed is live, and only beyond the last HMRC period end once it has stopped', () => {
    // The window fetched in full starts 9 Nov 2025: the rules' quarter to 31 Dec 2025 (opening 1 Oct 2025) lies partly before it, and HMRC
    // listed none near it in this feed, so the rules keep it; the quarter to 31 Mar 2026 is HMRC's.
    const recent = STAGGER_1.slice(1)
    const live = vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(recent) } }), { from: '2025-10-01', to: '2026-12-31' }))
    expect(live).toEqual([
      ['2025-12-31', '2026-02-07', 'vat.1m7d'],
      ['2026-03-31', '2026-05-07', 'vat.hmrc'],
      ['2026-06-30', '2026-08-07', 'vat.hmrc'],
      ['2026-09-30', '2026-11-07', 'vat.hmrc'],
      ['2026-12-31', '2027-02-07', 'vat.1m7d']
    ])
    // Inside the window fetched in full and up to the horizon, a period HMRC doesn't list isn't the rules' to give.
    const gap = [STAGGER_1[1]!, STAGGER_1[3]!]
    expect(vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(gap, { complete: { from: '2026-01-01', to: '2026-11-09' } }) } }), { from: '2026-01-01', to: '2026-12-31' }))).toEqual([
      ['2026-03-31', '2026-05-07', 'vat.hmrc'],
      ['2026-09-30', '2026-11-07', 'vat.hmrc'],
      ['2026-12-31', '2027-02-07', 'vat.1m7d']
    ])
    // Without a window fetched in full, the rules' period stays beside HMRC's.
    expect(vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(gap, { complete: null }) } }), { from: '2026-01-01', to: '2026-12-31' })).map(([end, , r]) => `${end} ${r}`)).toEqual([
      '2026-03-31 vat.hmrc',
      '2026-06-30 vat.1m7d',
      '2026-09-30 vat.hmrc',
      '2026-12-31 vat.1m7d'
    ])
    // Stopped: HMRC's last periods are kept, frozen, and the rules give only what ends after them.
    const stopped = vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(recent, { state: 'stopped', complete: null }) } }), { from: '2025-10-01', to: '2026-12-31' }))
    expect(stopped).toEqual([
      ['2026-03-31', '2026-05-07', 'vat.hmrc'],
      ['2026-06-30', '2026-08-07', 'vat.hmrc'],
      ['2026-09-30', '2026-11-07', 'vat.hmrc'],
      ['2026-12-31', '2027-02-07', 'vat.1m7d']
    ])
  })

  it('passes HMRC’s periods through the service dates like the rules’, and gives none without the VAT service', () => {
    // The service started on 1 Jun 2026: periods due before then are left out (OD-50 flags them in the planner).
    const started = vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', services: [service('vat', '2026-06-01')], hmrc: { vat: feed(STAGGER_1) } }), RANGE))
    expect(started.slice(0, 2)).toEqual([
      ['2026-06-30', '2026-08-07', 'vat.hmrc'],
      ['2026-09-30', '2026-11-07', 'vat.hmrc']
    ])
    // The service ended on 31 Jul 2026: nothing for periods ending after it.
    expect(vatOnly(deadlineOccurrences(vatClient({ vatStagger: '1', services: [service('vat', null, '2026-07-31')], hmrc: { vat: feed(STAGGER_1) } }), RANGE))).toEqual([
      ['2026-03-31', '2026-05-07', 'vat.hmrc'],
      ['2026-06-30', '2026-08-07', 'vat.hmrc']
    ])
    expect(pick(deadlineOccurrences(facts({ vatStagger: '1', hmrc: { vat: feed(STAGGER_1) } }), RANGE), 'vat_return')).toEqual([])
  })

  it('uses the rules alone when HMRC has nothing, whatever the feed’s state', () => {
    const rules = deadlineOccurrences(vatClient({ vatStagger: '1' }), RANGE)
    for (const state of HMRC_FEED_STATES) {
      expect(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed([], { state }) } }), RANGE)).toEqual(rules)
    }
    expect(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: null }), RANGE)).toEqual(rules)
    expect(deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: null } }), RANGE)).toEqual(rules)
  })

  it('gives the same occurrences for the same facts, whatever order HMRC listed them in, and no new origin', () => {
    const facts1 = vatClient({ vatStagger: null, hmrc: { vat: feed(STAGGER_1) } })
    const first = deadlineOccurrences(facts1, RANGE)
    expect(deadlineOccurrences(facts1, RANGE)).toEqual(first)
    expect(deadlineOccurrences(vatClient({ vatStagger: null, hmrc: { vat: feed([...STAGGER_1].reverse()) } }), RANGE)).toEqual(first)
    // One occurrence per period end, even when HMRC lists one twice.
    expect(deadlineOccurrences(vatClient({ vatStagger: null, hmrc: { vat: feed([...STAGGER_1, STAGGER_1[3]!]) } }), RANGE)).toEqual(first)
    for (const o of first) expect(Object.keys(o)).not.toContain('origin')
  })
})

describe('Income Tax from HMRC’s facts', () => {
  const A = 'XAIS00000000001'
  const B = 'XBIS00000000002'
  const q = (business: string, start: string, end: string, due: string, received: string | null = null, taxYear = '2026-27'): HmrcItsaObligation => ({
    kind: 'quarterly',
    taxYear,
    business,
    start,
    end,
    due,
    status: received ? 'fulfilled' : 'open',
    received
  })
  const ret = (taxYear: string, due: string, received: string | null = null): HmrcItsaObligation => ({
    kind: 'tax_return',
    taxYear,
    business: null,
    start: taxYearStart(taxYear)!,
    end: taxYearEnd(taxYear)!,
    due,
    status: received ? 'fulfilled' : 'open',
    received
  })
  const itsaFeed = (obligations: HmrcItsaObligation[], over: Partial<HmrcItsaFeed> = {}): HmrcItsaFeed => ({
    state: 'ok',
    complete: { from: '2026-04-06', to: '2026-11-09' },
    obligations,
    statuses: [{ taxYear: '2026-27', status: 'mtd_mandated' }],
    agentType: 'main',
    ...over
  })
  const itsaClient = (f: HmrcItsaFeed | null, over: Partial<DeadlineFacts> = {}): DeadlineFacts =>
    facts({ type: 'sole_trader', services: [service('mtd_income_tax'), service('self_assessment')], hmrc: { itsa: f }, ...over })
  const YEAR = { from: '2026-04-01', to: '2027-04-30' }
  const updates = (list: DeadlineOccurrence[]): Array<[string | null, string, string, string]> => pick(list, 'mtd_update').map((o) => [o.periodStart, o.periodEnd, o.dueDate, o.rule.split('@')[0]!])

  it('gives one quarterly update per quarter slot, combining the client’s businesses, with a basis built only from HMRC’s fields', () => {
    const list = deadlineOccurrences(itsaClient(itsaFeed([q(A, '2026-04-06', '2026-07-05', '2026-08-07'), q(B, '2026-04-06', '2026-07-05', '2026-08-07', '2026-07-30')])), YEAR)
    const slot = pick(list, 'mtd_update').find((o) => o.periodEnd === '2026-07-05')!
    expect(slot).toEqual({
      kind: 'mtd_update',
      periodEnd: '2026-07-05',
      periodStart: '2026-04-06',
      taxYear: '2026-27',
      source: '',
      dueDate: '2026-08-07',
      opensOn: '2026-04-06',
      basis: 'MTD quarterly update for 6 Apr 2026 to 5 Jul 2026 (2026-27): due 7 Aug 2026 (HMRC’s record, 2 businesses, 1 received)',
      rule: `mtd.hmrc@${DEADLINE_RULES_VERSION}`
    })
    // Up to HMRC's horizon its slots; beyond it the rules, on the standard quarters.
    expect(updates(list)).toEqual([
      ['2026-04-06', '2026-07-05', '2026-08-07', 'mtd.hmrc'],
      ['2026-07-06', '2026-10-05', '2026-11-07', 'mtd.7th'],
      ['2026-10-06', '2027-01-05', '2027-02-07', 'mtd.7th'],
      ['2027-01-06', '2027-04-05', '2027-05-07', 'mtd.7th']
    ])
  })

  it('takes the earliest start, the latest end and the earliest open due, and fulfils a slot only when every business in it is', () => {
    // A calendar quarter (1 Apr to 30 Jun) and a standard one share the slot.
    const one = itsaQuarterSlots([q(A, '2026-04-01', '2026-06-30', '2026-08-07', '2026-07-20'), q(B, '2026-04-06', '2026-07-05', '2026-08-12')])
    expect(one).toEqual([{ start: '2026-04-01', end: '2026-07-05', due: '2026-08-12', taxYear: '2026-27', businesses: 2, received: 1, doneOn: null }])
    const both = itsaQuarterSlots([q(A, '2026-04-01', '2026-06-30', '2026-08-07', '2026-07-20'), q(B, '2026-04-06', '2026-07-05', '2026-08-12', '2026-08-02')])
    expect(both).toEqual([{ start: '2026-04-01', end: '2026-07-05', due: '2026-08-07', taxYear: '2026-27', businesses: 2, received: 2, doneOn: '2026-08-02' }])
    const done = pick(deadlineOccurrences(itsaClient(itsaFeed([q(A, '2026-04-01', '2026-06-30', '2026-08-07', '2026-07-20'), q(B, '2026-04-06', '2026-07-05', '2026-08-12', '2026-08-02')])), YEAR), 'mtd_update')[0]!
    expect(done.doneOn).toBe('2026-08-02')
    // The tax return is never a quarter; HMRC listing a quarter twice gives one.
    expect(itsaQuarterSlots([ret('2026-27', '2028-01-31'), q(A, '2026-04-06', '2026-07-05', '2026-08-07'), q(A, '2026-04-06', '2026-07-05', '2026-08-07')])).toHaveLength(1)
  })

  it('keeps HMRC’s due date for a calendar quarter, never mtdUpdateDue() of its end, and projects on the standard quarters', () => {
    // mtdUpdateDue() would give 7 Jul for 30 Jun; HMRC keeps 7 Aug (KB §F3).
    expect(mtdUpdateDue('2026-06-30')).toBe('2026-07-07')
    const list = deadlineOccurrences(itsaClient(itsaFeed([q(A, '2026-04-01', '2026-06-30', '2026-08-07'), q(A, '2026-07-01', '2026-09-30', '2026-11-07')])), YEAR)
    expect(updates(list)).toEqual([
      ['2026-04-01', '2026-06-30', '2026-08-07', 'mtd.hmrc'],
      ['2026-07-01', '2026-09-30', '2026-11-07', 'mtd.hmrc'],
      ['2026-10-06', '2027-01-05', '2027-02-07', 'mtd.7th'],
      ['2027-01-06', '2027-04-05', '2027-05-07', 'mtd.7th']
    ])
  })

  it('gives the MTD tax return as Self Assessment for 5 April, on the key of sa.31jan, only for MTD Mandated or MTD Voluntary years', () => {
    const wide = { from: '2026-01-01', to: '2028-04-30' }
    const obligations = [ret('2025-26', '2027-01-31'), ret('2026-27', '2028-01-31'), ret('2027-28', '2029-01-31')]
    const statuses: HmrcItsaFeed['statuses'] = [
      { taxYear: '2025-26', status: 'annual' },
      { taxYear: '2026-27', status: 'mtd_voluntary' },
      { taxYear: '2027-28', status: 'mtd_exempt' }
    ]
    const sa = pick(deadlineOccurrences(itsaClient(itsaFeed(obligations, { statuses })), wide), 'self_assessment')
    expect(sa.map((o) => [o.taxYear, o.periodEnd, o.dueDate, o.rule.split('@')[0]])).toEqual([
      ['2025-26', '2026-04-05', '2027-01-31', 'sa.31jan'],
      ['2026-27', '2027-04-05', '2028-01-31', 'sa.hmrc'],
      ['2027-28', '2028-04-05', '2029-01-31', 'sa.31jan']
    ])
    const hmrc = sa[1]!
    expect(hmrc).toMatchObject({ periodStart: null, source: '', opensOn: '2026-04-06', basis: 'Self Assessment return for 2026-27 (the Making Tax Digital tax return): due 31 Jan 2028 (HMRC’s record)' })
    // A received tax return carries HMRC's received date.
    const received = pick(deadlineOccurrences(itsaClient(itsaFeed([ret('2026-27', '2028-01-31', '2027-12-01')], { statuses })), wide), 'self_assessment')
    expect(received.find((o) => o.taxYear === '2026-27')!.doneOn).toBe('2027-12-01')
  })

  it('says a supporting agent’s Self Assessment row is filed by the client’s main agent', () => {
    const wide = { from: '2026-01-01', to: '2027-04-30' }
    const sa = pick(deadlineOccurrences(itsaClient(itsaFeed([ret('2026-27', '2028-01-31')], { agentType: 'supporting' })), wide), 'self_assessment')
    expect(sa.map((o) => o.basis)).toEqual([
      'Self Assessment return for 2025-26: online by 31 January after the tax year (filed by the client’s main agent)',
      'Self Assessment return for 2026-27 (the Making Tax Digital tax return): due 31 Jan 2028 (HMRC’s record; filed by the client’s main agent)'
    ])
  })

  it('keeps the projection with a plan problem when the service is on but HMRC says the client is not signed up', () => {
    const rules = updates(deadlineOccurrences(itsaClient(null), YEAR))
    const notEnrolled = itsaClient(itsaFeed([], { state: 'not_enrolled', complete: null, statuses: [], asAt: '2026-11-09' }))
    expect(updates(deadlineOccurrences(notEnrolled, YEAR))).toEqual(rules)
    expect(deadlinePlanProblems(notEnrolled)).toEqual([
      { service: 'mtd_income_tax', kind: 'mtd_update', need: 'Not signed up for Making Tax Digital for Income Tax (HMRC, as at 9 Nov 2026): check the client’s sign-up, or the service.', fix: 'services' }
    ])
    // The latest year's status gives no quarterly updates: the same.
    const annual = itsaClient(itsaFeed([], { statuses: [{ taxYear: '2026-27', status: 'annual' }] }))
    expect(deadlinePlanProblems(annual).map((p) => p.need)).toEqual(['Not signed up for Making Tax Digital for Income Tax (HMRC): check the client’s sign-up, or the service.'])
    expect(deadlinePlanProblems(itsaClient(itsaFeed([])))).toEqual([])
    expect(deadlinePlanProblems(itsaClient(null))).toEqual([])
  })

  it('suppresses the projection while every business reports annually', () => {
    expect(updates(deadlineOccurrences(itsaClient(itsaFeed([], { state: 'no_obligations' })), YEAR))).toEqual([])
  })

  it('gives Income Tax one working day’s filing grace, VAT two', () => {
    // Friday 7 Aug 2026: Income Tax's grace ends on Monday, VAT's on Tuesday.
    expect(filingGraceEnds('2026-08-07', 1)).toBe('2026-08-10')
    expect(filingGraceEnds('2026-08-07')).toBe('2026-08-11')
  })

  const row = (id: number, kind: DeadlineKind, periodEnd: string, dueDate: string, rule: string, basis: string, extra: Partial<StoredDeadline> = {}): StoredDeadline => ({
    id,
    kind,
    periodEnd,
    periodStart: null,
    taxYear: null,
    source: '',
    dueDate,
    basis,
    rule,
    origin: 'generated',
    status: 'open',
    assigneeId: null,
    note: null,
    linkedBy: [],
    ...extra
  })
  const plan = (f: DeadlineFacts, stored: StoredDeadline[], today: string) => planDeadlineChanges({ client: { status: 'current', companyStatus: null, assignedTo: null }, facts: f, stored, today })

  it('plans HMRC’s quarter slots and tax return against the stored rows, as for VAT', () => {
    const f = itsaClient(itsaFeed([q(A, '2026-04-01', '2026-06-30', '2026-08-07'), ret('2026-27', '2028-01-31')]))
    const july = deadlineOccurrences(itsaClient(null), YEAR).find((o) => o.kind === 'mtd_update' && o.periodEnd === '2026-07-05')!
    const sa = deadlineOccurrences(itsaClient(null), { from: '2027-04-05', to: '2027-04-05' }).find((o) => o.kind === 'self_assessment')!
    const stored = [
      row(1, 'mtd_update', '2026-07-05', july.dueDate, july.rule, july.basis, { periodStart: july.periodStart, taxYear: july.taxYear }),
      row(2, 'self_assessment', '2027-04-05', sa.dueDate, sa.rule, sa.basis, { taxYear: '2026-27' })
    ]
    const p = plan(f, stored, '2026-08-01')
    expect(p.hmrc?.synced).toEqual(['mtd_update', 'self_assessment'])
    // The rules' 5 Jul quarter moves onto HMRC's calendar quarter; the rules' tax return takes HMRC's values on its own key.
    expect(p.steps.filter((s) => s.action !== 'insert').map((s) => [s.action, 'id' in s ? s.id : null])).toEqual([
      ['rekey', 1],
      ['adopt', 2]
    ])
    const rekey = p.steps.find((s) => s.action === 'rekey')
    expect(rekey).toMatchObject({ periodEnd: '2026-06-30', dueDate: '2026-08-07', rule: `mtd.hmrc@${DEADLINE_RULES_VERSION}` })
    expect(p.steps.find((s) => s.action === 'adopt')).toMatchObject({ dueDate: '2028-01-31', rule: `sa.hmrc@${DEADLINE_RULES_VERSION}` })
  })

  it('raises hmrc_still_open on an Income Tax row after one working day’s grace, not VAT’s two', () => {
    const f = itsaClient(itsaFeed([q(A, '2026-04-06', '2026-07-05', '2026-08-07')]))
    const slot = deadlineOccurrences(f, YEAR).find((o) => o.kind === 'mtd_update' && o.periodEnd === '2026-07-05')!
    const filed = [row(1, 'mtd_update', '2026-07-05', slot.dueDate, slot.rule, slot.basis, { periodStart: slot.periodStart, taxYear: slot.taxYear, status: 'filed', doneOn: '2026-08-07' })]
    const codes = (today: string): string[] => (plan(f, filed, today).hmrc?.flags ?? []).map((x) => x.code)
    expect(codes('2026-08-10')).toEqual([])
    // Tuesday 11 Aug: past Income Tax's grace (Monday), though still inside VAT's.
    expect(codes('2026-08-11')).toEqual(['hmrc_still_open'])
  })
})

describe('the filing guard', () => {
  it('puts every kind of deadline in exactly one of the two lists, as the rules do', () => {
    const both = [...FILED_AFTER_THE_PERIOD, ...FILED_AT_ANY_TIME]
    expect(new Set(both).size).toBe(both.length)
    expect([...both].sort()).toEqual([...DEADLINE_KINDS].sort())
    expect([...FILED_AFTER_PERIOD_END].sort()).toEqual([...FILED_AFTER_THE_PERIOD].sort())
  })

  it.each(FILED_AFTER_THE_PERIOD)('opens %s for filing on the day after its period ends', (kind) => {
    expect(filingOpensOn(kind, '2026-09-30')).toBe('2026-10-01')
    expect(filingOpensOn(kind, '2026-12-31')).toBe('2027-01-01')
    expect(filingOpensOn(kind, '2026-04-05')).toBe('2026-04-06')
    expect(filingOpensOn(kind, '2028-02-28')).toBe('2028-02-29')
    expect(filingOpensOn(kind, '2027-02-28')).toBe('2027-03-01')
  })

  it.each(FILED_AFTER_THE_PERIOD)('refuses %s while its period runs, then a filing dated on or before its last day', (kind) => {
    const running = { running: true, message: 'This period ends on 31 Dec 2026; it can’t be filed yet.' }
    const ended = { running: false, message: 'This period ended on 31 Dec 2026, so it can only have been filed after that.' }
    // Before the period starts, while it runs and on its last day: refused whatever date is given.
    expect(earlyFiling(kind, '2026-12-31', '2026-01-15', '2026-01-15')).toEqual(running)
    expect(earlyFiling(kind, '2026-12-31', '2026-10-27', '2026-10-27')).toEqual(running)
    expect(earlyFiling(kind, '2026-12-31', '2026-12-31', '2026-12-31')).toEqual(running)
    // Once it has ended, a filing dated on or before its last day is refused; from the next day it is taken.
    expect(earlyFiling(kind, '2026-12-31', '2026-12-31', '2027-01-01')).toEqual(ended)
    expect(earlyFiling(kind, '2026-12-31', '2026-11-30', '2027-02-01')).toEqual(ended)
    expect(earlyFiling(kind, '2026-12-31', '2027-01-01', '2027-01-01')).toBeNull()
    expect(earlyFiling(kind, '2026-12-31', '2027-01-20', '2027-02-01')).toBeNull()
  })

  it.each(FILED_AT_ANY_TIME)('lets %s be filed at any time, even before its period ends', (kind) => {
    expect(filingOpensOn(kind, '2026-12-31')).toBeNull()
    expect(filingOpensOn(kind, '2026-04-05')).toBeNull()
    expect(earlyFiling(kind, '2026-12-31', '2026-10-27', '2026-10-27')).toBeNull()
    expect(earlyFiling(kind, '2026-12-31', '2026-12-31', '2027-01-01')).toBeNull()
    expect(earlyFiling(kind, '2027-06-02', '2026-01-15', '2026-10-27')).toBeNull()
  })
})

describe('stopping a business’s deadlines (07 §36.5, C15.20)', () => {
  const WIDE = { from: '2026-01-01', to: '2028-12-31' }
  const company = (over: Partial<DeadlineFacts> = {}): DeadlineFacts =>
    facts({
      yearEnd: { month: 3, day: 31 },
      incorporationDate: '2014-06-02',
      vatStagger: '1',
      services: [service('accounts'), service('ct600'), service('confirmation_statement'), service('vat'), service('payroll'), service('p11d'), service('cis')],
      pensions: [{ id: 3, provider: 'NEST', letterCode: null, dutiesStartDate: '2017-09-01', declarationDate: null }],
      ...over
    })
  const soleTrader = (over: Partial<DeadlineFacts> = {}): DeadlineFacts => facts({ type: 'sole_trader', services: [service('self_assessment'), service('mtd_income_tax')], ...over })
  const key = (o: DeadlineOccurrence): string => `${o.kind}|${o.periodEnd}|${o.source}`
  const STOP = '2026-08-15'

  it('makes nothing whose period opens after stopsOn, for any kind', () => {
    for (const f of [company(), soleTrader()]) {
      const before = deadlineOccurrences(f, WIDE)
      const after = deadlineOccurrences({ ...f, stopsOn: STOP }, WIDE)
      expect(after.map(key)).toEqual(before.filter((o) => o.opensOn <= STOP).map(key))
      expect(after.every((o) => o.opensOn <= STOP)).toBe(true)
      // Something of each kind was there to stop.
      expect(before.some((o) => o.opensOn > STOP)).toBe(true)
    }
    const kinds = (list: DeadlineOccurrence[]): string[] => [...new Set(list.filter((o) => o.opensOn > STOP).map((o) => o.kind))].sort()
    expect(kinds(deadlineOccurrences(company(), WIDE))).toEqual(['accounts', 'cis_return', 'confirmation_statement', 'ct600', 'ct_payment', 'p11d', 'payroll_year_end', 'pension_redeclaration', 'vat_return'])
    expect(kinds(deadlineOccurrences(soleTrader(), WIDE))).toEqual(['mtd_update', 'self_assessment'])
    expect(kinds(deadlineOccurrences(company({ stopsOn: STOP }), WIDE))).toEqual([])
    expect(kinds(deadlineOccurrences(soleTrader({ stopsOn: STOP }), WIDE))).toEqual([])
  })

  it('keeps the cycle containing stopsOn with the note, and leaves earlier periods as they were', () => {
    const before = deadlineOccurrences(company(), WIDE)
    const after = deadlineOccurrences(company({ stopsOn: STOP }), WIDE)
    const note = stoppedNote(STOP)
    expect(note).toBe('; the business stopped on 15 Aug 2026: check whether this final one is needed')
    const noted = after.filter((o) => o.basis.endsWith(note))
    expect(noted.map((o) => [o.kind, o.periodEnd])).toEqual(
      expect.arrayContaining([
        ['accounts', '2027-03-31'],
        ['ct600', '2027-03-31'],
        ['ct_payment', '2027-03-31'],
        ['confirmation_statement', '2027-06-02'],
        ['vat_return', '2026-09-30'],
        ['payroll_year_end', '2027-04-05'],
        ['p11d', '2027-04-05'],
        ['cis_return', '2026-09-05']
      ])
    )
    expect(noted).toHaveLength(8)
    for (const o of noted) expect(o.opensOn <= STOP && o.periodEnd >= STOP).toBe(true)
    // An ended period keeps its basis word for word.
    const byKey = new Map(before.map((o) => [key(o), o.basis]))
    for (const o of after.filter((x) => x.periodEnd < STOP)) expect(o.basis).toBe(byKey.get(key(o)))
    // An individual's last tax year and MTD quarter are the final ones.
    const sole = deadlineOccurrences(soleTrader({ stopsOn: STOP }), WIDE).filter((o) => o.basis.endsWith(note))
    expect(sole.map((o) => [o.kind, o.periodEnd])).toEqual([
      ['mtd_update', '2026-10-05'],
      ['self_assessment', '2027-04-05']
    ])
  })

  it('leaves HMRC’s own periods after stopsOn to HMRC, and stops the rules’ projection', () => {
    const list = deadlineOccurrences(vatClient({ vatStagger: '1', hmrc: { vat: feed(STAGGER_1) }, stopsOn: '2026-05-15' }), RANGE)
    expect(vatOnly(list)).toEqual([
      ['2026-03-31', '2026-05-07', 'vat.hmrc'],
      ['2026-06-30', '2026-08-07', 'vat.hmrc'],
      ['2026-09-30', '2026-11-07', 'vat.hmrc']
    ])
    expect(pick(list, 'vat_return').find((o) => o.periodEnd === '2026-09-30')!.basis).toBe('VAT return for 1 Jul 2026 to 30 Sep 2026: due 7 Nov 2026 (HMRC’s record)')
  })

  it('never stops anything on tradingStoppedOn, and notes accounts and confirmation statements until the business ceases', () => {
    const before = deadlineOccurrences(company(), WIDE)
    const after = deadlineOccurrences(company({ tradingStoppedOn: STOP }), WIDE)
    expect(after.map(key)).toEqual(before.map(key))
    const note = tradingStoppedNote(STOP)
    expect(note).toBe('. Trading stopped on 15 Aug 2026; dormant accounts and confirmation statements are still due until the company is dissolved')
    const noted = after.filter((o) => o.basis.endsWith(note))
    expect([...new Set(noted.map((o) => o.kind))].sort()).toEqual(['accounts', 'confirmation_statement'])
    expect(noted.map((o) => o.periodEnd)).toEqual(expect.arrayContaining(['2027-03-31', '2028-03-31', '2027-06-02', '2028-06-02']))
    expect(noted.every((o) => o.periodEnd >= STOP)).toBe(true)
    // Self Assessment and MTD for an individual stay, unnoted.
    const sole = soleTrader()
    expect(deadlineOccurrences({ ...sole, tradingStoppedOn: STOP }, WIDE)).toEqual(deadlineOccurrences(sole, WIDE))
    // Once the business has ceased, the stop note is the one given.
    const both = deadlineOccurrences(company({ tradingStoppedOn: STOP, stopsOn: '2026-12-31' }), WIDE)
    expect(both.some((o) => o.basis.includes('Trading stopped on'))).toBe(false)
  })

  it('offers to stop VAT, PAYE, CIS and MTD after the trading stop, keeping the period containing it, and never accounts, CT, confirmation statements or SA', () => {
    const f = company({ tradingStoppedOn: STOP })
    const list = deadlineOccurrences(f, WIDE)
    const offers = tradingStopOffers(f, list)
    expect([...new Set(offers.map((o) => o.kind))].sort()).toEqual(['cis_return', 'p11d', 'payroll_year_end', 'vat_return'])
    expect(offers.every((o) => o.opensOn > STOP)).toBe(true)
    const offered = new Set(offers.map(key))
    // The final VAT return, CIS month, and the payroll year end and P11D of 2026-27 are kept.
    for (const k of ['vat_return|2026-09-30|', 'cis_return|2026-09-05|', 'payroll_year_end|2027-04-05|', 'p11d|2027-04-05|']) {
      expect(list.map(key)).toContain(k)
      expect(offered.has(k)).toBe(false)
    }
    for (const k of ['vat_return|2026-12-31|', 'cis_return|2026-10-05|', 'payroll_year_end|2028-04-05|', 'p11d|2028-04-05|']) expect(offered.has(k)).toBe(true)
    const sole = soleTrader({ tradingStoppedOn: STOP })
    const soleOffers = tradingStopOffers(sole, deadlineOccurrences(sole, WIDE))
    expect([...new Set(soleOffers.map((o) => o.kind))]).toEqual(['mtd_update'])
    expect(soleOffers.map((o) => o.periodEnd)).not.toContain('2026-10-05')
    // HMRC's periods follow HMRC; no trading stop, or an unreadable date, offers nothing.
    const hmrc = vatClient({ vatStagger: '1', hmrc: { vat: feed(STAGGER_1) }, tradingStoppedOn: '2026-05-15' })
    expect(tradingStopOffers(hmrc, deadlineOccurrences(hmrc, RANGE)).every((o) => o.rule.startsWith('vat.1m7d@'))).toBe(true)
    expect(tradingStopOffers(company(), list)).toEqual([])
    expect(tradingStopOffers(company({ tradingStoppedOn: '2026-02-30' }), list)).toEqual([])
    expect(deadlineOccurrences(company({ stopsOn: 'not a date' }), WIDE)).toEqual(deadlineOccurrences(company(), WIDE))
  })
})
