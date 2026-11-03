import { describe, expect, it } from 'vitest'
import { planDeadlineChanges } from '@shared/domain/deadline-plan'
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
  type DeadlineFacts,
  type DeadlineKind,
  type DeadlineOccurrence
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

  it('gives a long first period the later of 21 months from incorporation and 3 months from the period end', () => {
    // Incorporated 2 Jun 2025, first year end 30 Jun 2026 (13 months).
    expect(isFirstPeriod('2026-06-30', '2025-06-02')).toBe(true)
    expect(accountsDue('2026-06-30', { incorporated: '2025-06-02' })).toBe('2027-03-02')
    // A short first period (2 Jun 2025 to 31 Mar 2026) is 9 months after its end.
    expect(accountsDue('2026-03-31', { incorporated: '2025-06-02' })).toBe('2026-12-31')
    // An 18-month first period: 3 months after the end is later.
    expect(accountsDue('2026-12-31', { incorporated: '2025-07-01' })).toBe('2027-04-01')
    // Not the first period: plain 9 months.
    expect(accountsDue('2027-06-30', { incorporated: '2025-06-02' })).toBe('2028-03-31')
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
    expect(pick(list, 'accounts')[0].basis).toContain('First accounts, for 2 Jun 2025 to 30 Jun 2026: the later of 21 months after incorporation')
    expect(pick(list, 'ct600').map((o) => [o.periodStart, o.periodEnd, o.dueDate])).toEqual([
      ['2025-06-02', '2026-06-01', '2027-06-01'],
      ['2026-06-02', '2026-06-30', '2027-06-30'],
      [null, '2027-06-30', '2028-06-30']
    ])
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
    // Written out, so a bump is a change this file sees: 2026.11 for the made-up-to cycle and the accounts' cross-check (P7.7, P7.7c).
    expect(DEADLINE_RULES_VERSION).toBe('2026.11')
    expect(everything.every((o) => o.rule.endsWith('@2026.11'))).toBe(true)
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

  it('says what a deadline is for', () => {
    expect(deadlinePeriod({ kind: 'accounts', periodEnd: '2026-03-31' })).toBe('Year ending 31 Mar 2026')
    expect(deadlinePeriod({ kind: 'self_assessment', periodEnd: '2026-04-05', taxYear: '2025-26' })).toBe('Tax year 2025-26')
    expect(deadlinePeriod({ kind: 'vat_return', periodEnd: '2026-09-30' })).toBe('Period ending 30 Sep 2026')
    expect(deadlinePeriod({ kind: 'confirmation_statement', periodEnd: '2026-06-02' })).toBe('Made up to 2 Jun 2026')
    expect(deadlinePeriod({ kind: 'other', periodEnd: '2026-06-02', title: 'CGT on 4 Mill Lane' })).toBe('CGT on 4 Mill Lane')
  })
})

// The two lists of 07 §36.4 (*Filing guard*, DC-19), written out here rather than read from the rules, so moving a kind is a change this file sees.
const FILED_AFTER_THE_PERIOD: DeadlineKind[] = ['accounts', 'ct600', 'vat_return', 'self_assessment', 'partnership_return', 'trust_return', 'p11d']
const FILED_AT_ANY_TIME: DeadlineKind[] = ['ct_payment', 'payroll_year_end', 'confirmation_statement', 'cis_return', 'mtd_update', 'pension_redeclaration', 'other']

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
