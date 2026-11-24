import { describe, expect, it } from 'vitest'
import {
  CH_DUE_DIFFERS,
  CH_NOTES_FRESH_DAYS,
  CH_PERIOD_DIFFERS,
  PERIOD_CHANGE_ASSUMED,
  accountsDueFor,
  checkAccountingPeriod,
  corporationTaxPeriods,
  crossCheckCompaniesHouse,
  ct600DueFor,
  onYearEnd,
  periodsOfAccount,
  type CompaniesHouseAccountsFacts,
  type CtPeriod,
  type PeriodCheckFacts,
  type PeriodInputs,
  type PeriodOfAccount,
  type RecordedPeriod
} from '@shared/domain/accounting-periods'
import { addDays, addMonths } from '@shared/domain/dates'
import { COMPANIES_HOUSE_FRESH_DAYS, DEADLINE_RULES_VERSION, dayInYear, deadlineOccurrences, type DeadlineFacts, type DeadlineOccurrence } from '@shared/domain/deadlines'

/**
 * The period generator (07 §36.7, *The generator*; C15.6a), and from C15.26
 * the due dates of recorded periods, the Corporation Tax periods and
 * checkAccountingPeriod() (07 §36.7, *Due dates* and *Validation*, as signed
 * off under OD-54). Periods are written [start, end, source, problem], with
 * `first` checked where it matters.
 */
const brief = (list: PeriodOfAccount[]): Array<[string, string, string, string | null]> => list.map((p) => [p.start, p.end, p.source, p.problem])

const MARCH = { month: 3, day: 31 }
const JUNE = { month: 6, day: 30 }
const RANGE = { from: '2024-01-01', to: '2028-12-31' }

/** Today's rule, the year end alone: every year end, each period from the day after the one before, the first from incorporation. */
function yearEndStepping(inputs: PeriodInputs, range: { from: string; to: string }): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const inc = inputs.incorporated
  const sixMonths = inc ? addMonths(inc, 6) : null
  for (let y = Number(range.from.slice(0, 4)) - 1; y <= Number(range.to.slice(0, 4)) + 1; y += 1) {
    const end = dayInYear(y, inputs.yearEnd.month, inputs.yearEnd.day)
    if (end < range.from || end > range.to || (sixMonths && end <= sixMonths)) continue
    const before = dayInYear(y - 1, inputs.yearEnd.month, inputs.yearEnd.day)
    out.push([inc && sixMonths && before <= sixMonths ? inc : addDays(before, 1), end])
  }
  return out
}

describe('periods of account from the year end alone', () => {
  it('runs a year at a time on the year end, worked out, with no problem', () => {
    expect(brief(periodsOfAccount({ yearEnd: MARCH, incorporated: '2014-06-02' }, { from: '2025-01-01', to: '2027-12-31' }))).toEqual([
      ['2024-04-01', '2025-03-31', 'worked_out', null],
      ['2025-04-01', '2026-03-31', 'worked_out', null],
      ['2026-04-01', '2027-03-31', 'worked_out', null]
    ])
  })

  it('starts the first from incorporation, to the first year end more than six months after it, and gives nothing before', () => {
    const list = periodsOfAccount({ yearEnd: MARCH, incorporated: '2025-06-02' }, RANGE)
    expect(list.map((p) => [p.start, p.end, p.first])).toEqual([
      ['2025-06-02', '2026-03-31', true],
      ['2026-04-01', '2027-03-31', false],
      ['2027-04-01', '2028-03-31', false]
    ])
    // Within six months: the first period runs on to the next year end, over twelve months.
    expect(periodsOfAccount({ yearEnd: MARCH, incorporated: '2025-11-15' }, RANGE)[0]).toMatchObject({ start: '2025-11-15', end: '2027-03-31', first: true, problem: null })
  })

  it.each([
    [{ yearEnd: MARCH, incorporated: '2014-06-02' }],
    [{ yearEnd: JUNE, incorporated: '2025-06-02' }],
    [{ yearEnd: { month: 2, day: 29 }, incorporated: '2019-09-30' }],
    [{ yearEnd: { month: 12, day: 31 }, incorporated: '2025-07-01' }]
  ])('gives the same periods as the year-end stepping, with anchors on the year end or none (%o)', (inputs) => {
    const plain = periodsOfAccount(inputs, RANGE)
    expect(plain.map((p) => [p.start, p.end])).toEqual(yearEndStepping(inputs, RANGE))
    const anchors = plain.filter((p) => p.end < '2026-10-27').map((p) => p.end)
    const anchored = periodsOfAccount({ ...inputs, anchors }, RANGE)
    expect(anchored.map((p) => [p.start, p.end, p.first, p.problem])).toEqual(plain.map((p) => [p.start, p.end, p.first, p.problem]))
    expect(anchored.filter((p) => anchors.includes(p.end)).every((p) => p.source === 'filing')).toBe(true)
  })

  it('reads 28 and 29 February both as a February year end', () => {
    expect(onYearEnd('2025-02-28', { month: 2, day: 29 })).toBe(true)
    expect(onYearEnd('2024-02-29', { month: 2, day: 28 })).toBe(true)
    expect(onYearEnd('2024-02-28', { month: 2, day: 29 })).toBe(false)
    expect(onYearEnd('2026-03-30', MARCH)).toBe(false)
    expect(periodsOfAccount({ yearEnd: { month: 2, day: 29 }, incorporated: null, anchors: ['2025-02-28'] }, RANGE).every((p) => p.problem === null)).toBe(true)
  })
})

describe('periods of account from anchors (DC-17)', () => {
  it('keeps the ended period when the year end changes, and takes the new one as shortened', () => {
    // The accounts to 31 Mar 2026 are on file; the year end is then changed to 30 June.
    const list = periodsOfAccount({ yearEnd: JUNE, incorporated: '2014-06-02', anchors: ['2025-03-31', '2026-03-31'] }, RANGE)
    expect(brief(list)).toEqual([
      ['2023-04-01', '2024-03-31', 'worked_out', null],
      ['2024-04-01', '2025-03-31', 'filing', null],
      ['2025-04-01', '2026-03-31', 'filing', null],
      ['2026-04-01', '2026-06-30', 'worked_out', PERIOD_CHANGE_ASSUMED],
      ['2026-07-01', '2027-06-30', 'worked_out', null],
      ['2027-07-01', '2028-06-30', 'worked_out', null]
    ])
  })

  it('never invents a period overlapping the one on file, and none overdue before it', () => {
    const list = periodsOfAccount({ yearEnd: JUNE, incorporated: '2014-06-02', anchors: ['2026-03-31'] }, RANGE)
    for (let i = 1; i < list.length; i += 1) expect(addDays(list[i - 1]!.end, 1)).toBe(list[i]!.start)
    expect(list.some((p) => p.end === '2025-06-30' || (p.end === '2026-06-30' && p.start !== '2026-04-01'))).toBe(false)
  })

  it('fills a gap between two anchors back from the later, the earliest taking what is left', () => {
    expect(brief(periodsOfAccount({ yearEnd: MARCH, incorporated: null, anchors: ['2023-12-31', '2026-03-31'] }, { from: '2024-01-01', to: '2026-12-31' }))).toEqual([
      ['2024-01-01', '2024-03-31', 'worked_out', PERIOD_CHANGE_ASSUMED],
      ['2024-04-01', '2025-03-31', 'worked_out', null],
      ['2025-04-01', '2026-03-31', 'filing', null]
    ])
  })

  it('works out the same period for a range of one day as for a long one', () => {
    const inputs = { yearEnd: JUNE, incorporated: '2014-06-02', anchors: ['2026-03-31'] }
    expect(periodsOfAccount(inputs, { from: '2026-06-30', to: '2026-06-30' })).toEqual(periodsOfAccount(inputs, RANGE).filter((p) => p.end === '2026-06-30'))
    expect(periodsOfAccount(inputs, { from: '2026-03-31', to: '2026-03-31' })).toEqual(periodsOfAccount(inputs, RANGE).filter((p) => p.end === '2026-03-31'))
  })

  it('ignores an anchor too soon after incorporation to end a period', () => {
    expect(periodsOfAccount({ yearEnd: MARCH, incorporated: '2025-11-15', anchors: ['2026-03-31'] }, RANGE)[0]).toMatchObject({ start: '2025-11-15', end: '2027-03-31', first: true })
  })
})

describe('recorded periods', () => {
  it('keeps a recorded period exactly, and works out the rest around it without overlap', () => {
    const list = periodsOfAccount({ yearEnd: JUNE, incorporated: '2014-06-02', recorded: [{ startsOn: '2026-04-01', endsOn: '2027-06-30', change: 'extended' }], anchors: ['2026-03-31', '2026-12-31'] }, RANGE)
    expect(brief(list)).toEqual([
      ['2023-04-01', '2024-03-31', 'worked_out', null],
      ['2024-04-01', '2025-03-31', 'worked_out', null],
      ['2025-04-01', '2026-03-31', 'filing', null],
      ['2026-04-01', '2027-06-30', 'recorded', null],
      ['2027-07-01', '2028-06-30', 'worked_out', null]
    ])
    expect(list.find((p) => p.source === 'recorded')?.change).toBe('extended')
  })

  it('works out a period ending the day before a recorded one, and steps back from it', () => {
    expect(brief(periodsOfAccount({ yearEnd: MARCH, incorporated: null, recorded: [{ startsOn: '2026-01-01', endsOn: '2026-12-31', change: 'one_off' }] }, { from: '2025-01-01', to: '2027-12-31' }))).toEqual([
      ['2025-01-01', '2025-12-31', 'worked_out', null],
      ['2026-01-01', '2026-12-31', 'recorded', null],
      ['2027-01-01', '2027-03-31', 'worked_out', PERIOD_CHANGE_ASSUMED]
    ])
  })
})

describe('recorded periods and their scope', () => {
  it('leaves a Corporation Tax period out of the periods of account', () => {
    const ct: RecordedPeriod = { scope: 'ct', startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'final', origin: 'stop' }
    expect(periodsOfAccount({ yearEnd: MARCH, incorporated: '2014-06-02', recorded: [ct] }, RANGE)).toEqual(periodsOfAccount({ yearEnd: MARCH, incorporated: '2014-06-02' }, RANGE))
  })

  it('carries a recorded period’s reference date and notice, and gives a worked-out one neither', () => {
    const list = periodsOfAccount({ yearEnd: MARCH, incorporated: '2014-06-02', recorded: [{ startsOn: '2026-04-01', endsOn: '2027-04-04', change: 'one_off', referenceDate: '2027-03-31' }] }, RANGE)
    expect(list.find((p) => p.source === 'recorded')).toMatchObject({ start: '2026-04-01', end: '2027-04-04', referenceDate: '2027-03-31', noticeOn: null })
    expect(list.filter((p) => p.source !== 'recorded').every((p) => p.referenceDate === null && p.noticeOn === null)).toBe(true)
  })
})

/** The recorded period of account ending on `end`. */
const periodEnding = (inputs: PeriodInputs, end: string): PeriodOfAccount => periodsOfAccount(inputs, { from: end, to: end })[0]!

const EXTENDED: PeriodInputs = { yearEnd: JUNE, incorporated: '2014-06-02', recorded: [{ startsOn: '2026-04-01', endsOn: '2027-06-30', change: 'extended', noticeOn: '2026-12-01' }] }
const THIRTY_MONTHS: PeriodInputs = {
  yearEnd: { month: 9, day: 30 },
  incorporated: '2014-06-02',
  recorded: [{ startsOn: '2026-04-01', endsOn: '2028-09-30', change: 'extended', noticeOn: '2026-12-01', limitException: 'administration' }]
}

describe('accounts due dates of recorded periods (CA 2006 s442, s390(3); 07 §36.7)', () => {
  const due = (inputs: PeriodInputs, end: string): [string, string] => {
    const p = periodEnding(inputs, end)
    const r = accountsDueFor(p, inputs.incorporated)
    return [r.dueDate, r.limb]
  }

  it('gives an extended period that is not the first 9 months after its end (s442(2))', () => {
    expect(due(EXTENDED, '2027-06-30')).toEqual(['2028-03-31', 's442(2)'])
    expect(due(THIRTY_MONTHS, '2028-09-30')).toEqual(['2029-06-30', 's442(2)'])
  })

  it('gives an extended first period the later of 9 months from the first anniversary and 3 months after its end (s442(3))', () => {
    const first: PeriodInputs = { yearEnd: JUNE, incorporated: '2026-01-01', recorded: [{ startsOn: '2026-01-01', endsOn: '2027-06-30', change: 'extended', noticeOn: '2026-09-01' }] }
    expect(periodEnding(first, '2027-06-30').first).toBe(true)
    expect(due(first, '2027-06-30')).toEqual(['2027-10-01', 's442(3)'])
  })

  it('gives a shortened period the later of its base date and 3 months from the notice (s442(4))', () => {
    // A first period (incorporated 15 Apr 2026, reference date 30 Apr 2027) shortened to 31 Mar 2027: not over 12 months, so 9 months after its end.
    const shortenedFirst = (noticeOn: string): PeriodInputs => ({ yearEnd: MARCH, incorporated: '2026-04-15', recorded: [{ startsOn: '2026-04-15', endsOn: '2027-03-31', change: 'shortened', noticeOn }] })
    expect(due(shortenedFirst('2027-09-01'), '2027-03-31')).toEqual(['2027-12-31', 's442(2)'])
    expect(due(shortenedFirst('2027-12-01'), '2027-03-31')).toEqual(['2028-03-01', 's442(4)'])
    const shortened: PeriodInputs = { yearEnd: { month: 12, day: 31 }, incorporated: '2014-06-02', recorded: [{ startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'shortened', noticeOn: '2026-10-15' }] }
    expect(due(shortened, '2026-12-31')).toEqual(['2027-09-30', 's442(2)'])
  })

  it('works from the reference date when the accounts are made up within 7 days of it (s390(3))', () => {
    const p = periodEnding({ yearEnd: MARCH, incorporated: '2014-06-02', recorded: [{ startsOn: '2026-04-01', endsOn: '2027-04-04', change: 'one_off', referenceDate: '2027-03-31' }] }, '2027-04-04')
    expect(accountsDueFor(p, '2014-06-02')).toMatchObject({ dueDate: '2027-12-31', from: '2027-03-31', limb: 's442(2)' })
    expect(accountsDueFor({ ...p, referenceDate: null }, '2014-06-02').dueDate).toBe('2028-01-04')
  })
})

describe('Corporation Tax periods and their CT600 dates (CTA 2009 s10(1)(a); FA 1998 Sch 18 para 14(1))', () => {
  const brief30 = (list: CtPeriod[]): Array<[string, string, string, string, string]> =>
    list.map((p) => {
      const r = ct600DueFor(p, p.account)
      return [p.start, p.end, p.part, r.dueDate, r.limb]
    })
  const ofRecorded = (inputs: PeriodInputs, range: { from: string; to: string }): CtPeriod[] => corporationTaxPeriods(inputs, range).filter((p) => p.account?.source === 'recorded')

  it('splits a 30-month period into three, each CT600 on the latest limb (OD-54, row 12 as corrected)', () => {
    expect(brief30(ofRecorded(THIRTY_MONTHS, { from: '2026-01-01', to: '2030-12-31' }))).toEqual([
      ['2026-04-01', '2027-03-31', 'first', '2028-09-30', 'c'],
      ['2027-04-01', '2028-03-31', 'next', '2029-03-31', 'a'],
      ['2028-04-01', '2028-09-30', 'rest', '2029-09-30', 'a']
    ])
  })

  it('gives both CT periods of a 15-month period their CT600 12 months after the period of account ends', () => {
    expect(brief30(ofRecorded(EXTENDED, { from: '2026-01-01', to: '2028-12-31' }))).toEqual([
      ['2026-04-01', '2027-03-31', 'first', '2028-06-30', 'b'],
      ['2027-04-01', '2027-06-30', 'rest', '2028-06-30', 'a']
    ])
  })

  it('moves the first CT600 of a 13-month first period to 12 months after the period of account (07 §36.1)', () => {
    expect(brief30(corporationTaxPeriods({ yearEnd: JUNE, incorporated: '2025-06-02' }, { from: '2025-01-01', to: '2027-12-31' }))).toEqual([
      ['2025-06-02', '2026-06-01', 'first', '2027-06-30', 'b'],
      ['2026-06-02', '2026-06-30', 'rest', '2027-06-30', 'a'],
      ['2026-07-01', '2027-06-30', 'whole', '2028-06-30', 'a']
    ])
  })

  it('puts a recorded final CT period in place of the ones it covers, with nothing worked out after it (07 §36.5)', () => {
    const stopped: PeriodInputs = { yearEnd: MARCH, incorporated: '2014-06-02', recorded: [{ scope: 'ct', startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'final', origin: 'stop' }] }
    expect(brief30(corporationTaxPeriods(stopped, { from: '2026-01-01', to: '2028-12-31' }))).toEqual([
      ['2025-04-01', '2026-03-31', 'whole', '2027-03-31', 'a'],
      ['2026-04-01', '2026-12-31', 'recorded', '2028-03-31', 'b']
    ])
    const dissolved: PeriodInputs = { yearEnd: { month: 12, day: 31 }, incorporated: '2014-06-02', recorded: [{ scope: 'ct', startsOn: '2026-01-01', endsOn: '2026-06-30', change: 'final', origin: 'stop' }] }
    expect(brief30(corporationTaxPeriods(dissolved, { from: '2026-01-01', to: '2027-12-31' }))).toEqual([['2026-01-01', '2026-06-30', 'recorded', '2027-12-31', 'b']])
  })

  it('keeps what a recorded CT period leaves of the one it covers as a CT period of its own', () => {
    const oneOff: PeriodInputs = { yearEnd: MARCH, incorporated: '2014-06-02', recorded: [{ scope: 'ct', startsOn: '2026-04-01', endsOn: '2026-09-30', change: 'one_off' }] }
    expect(corporationTaxPeriods(oneOff, { from: '2026-06-01', to: '2027-12-31' }).map((p) => [p.start, p.end, p.part, p.account?.end])).toEqual([
      ['2026-04-01', '2026-09-30', 'recorded', '2027-03-31'],
      ['2026-10-01', '2027-03-31', 'beside', '2027-03-31']
    ])
  })
})

describe('deadlines from a recorded period (07 §36.7)', () => {
  const company = (over: Partial<DeadlineFacts>): DeadlineFacts => ({
    type: 'company',
    yearEnd: JUNE,
    incorporationDate: '2014-06-02',
    companyNumber: '01234567',
    vatStagger: null,
    services: [
      { service: 'accounts', startsOn: null, endsOn: null },
      { service: 'ct600', startsOn: null, endsOn: null }
    ],
    payrollSchemes: [],
    pensions: [],
    sa: null,
    ...over
  })

  it('keeps the period exactly, and each basis names its section', () => {
    const list = deadlineOccurrences(company({ accountsOnFile: ['2026-03-31'], accountingPeriods: EXTENDED.recorded }), { from: '2027-01-01', to: '2027-12-31' })
    const pick = (kind: string): typeof list => list.filter((o) => o.kind === kind)
    expect(pick('accounts').map((o) => [o.periodStart, o.periodEnd, o.dueDate, o.rule])).toEqual([['2026-04-01', '2027-06-30', '2028-03-31', `accounts.private.9m@${DEADLINE_RULES_VERSION}`]])
    expect(pick('accounts')[0]!.basis).toBe('Accounts for the period 1 Apr 2026 to 30 Jun 2027 (extended): 9 months after the period end (CA 2006 s442(2); private company, Companies House)')
    expect(pick('ct600').map((o) => [o.periodStart, o.periodEnd, o.dueDate, o.rule])).toEqual([
      ['2026-04-01', '2027-03-31', '2028-06-30', `ct600.account.12m@${DEADLINE_RULES_VERSION}`],
      ['2027-04-01', '2027-06-30', '2028-06-30', `ct600.12m@${DEADLINE_RULES_VERSION}`]
    ])
    expect(pick('ct600')[0]!.basis).toBe(
      'Corporation Tax return for 1 Apr 2026 to 31 Mar 2027 (the first twelve months of a longer period of accounts: CTA 2009 s10(1)(a)): 12 months after the period of accounts ends on 30 Jun 2027 (FA 1998 Sch 18 para 14(1)(b))'
    )
    expect(pick('ct600')[1]!.basis).toContain('12 months after the period end (FA 1998 Sch 18 para 14(1)(a))')
    expect(pick('ct_payment').map((o) => [o.periodEnd, o.dueDate])).toEqual([
      ['2027-03-31', '2028-01-01'],
      ['2027-06-30', '2028-04-01']
    ])
    expect(pick('ct_payment').every((o) => o.basis.includes('TMA 1970 s59D') && o.opensOn === '2026-04-01')).toBe(true)
  })
})

describe('HMRC’s notice to file (FA 1998 Sch 18 para 14(1)(d); OD-54, row 12 as corrected)', () => {
  /** A plain year recorded on the client's file, its CT600 normally due 31 Mar 2028. */
  const YEAR: RecordedPeriod = { startsOn: '2026-04-01', endsOn: '2027-03-31', change: 'one_off' }
  const ACCOUNT = { start: '2026-04-01', end: '2027-03-31' }
  const factsOf = (inputs: PeriodInputs): DeadlineFacts => ({
    type: 'company',
    yearEnd: inputs.yearEnd,
    incorporationDate: inputs.incorporated,
    companyNumber: '01234567',
    vatStagger: null,
    services: [
      { service: 'accounts', startsOn: null, endsOn: null },
      { service: 'ct600', startsOn: null, endsOn: null }
    ],
    payrollSchemes: [],
    pensions: [],
    sa: null,
    accountingPeriods: inputs.recorded
  })
  const WIDE = { from: '2026-01-01', to: '2029-12-31' }
  /** The occurrences of one kind for the periods ending inside the recorded period, in period order. */
  const within = (list: DeadlineOccurrence[], kind: string, r: RecordedPeriod): DeadlineOccurrence[] =>
    list.filter((o) => o.kind === kind && o.periodEnd >= r.startsOn && o.periodEnd <= r.endsOn).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd))

  it('moves the CT600 of the CT period ending 31 Mar 2027 from 31 Mar 2028 to 15 May 2028 for a notice served 15 Feb 2028, and cites (d)', () => {
    expect(ct600DueFor({ end: '2027-03-31' }, ACCOUNT)).toEqual({ dueDate: '2028-03-31', limb: 'a', base: '2028-03-31', baseLimb: 'a', afterNotice: null })
    expect(ct600DueFor({ end: '2027-03-31', ctNoticeServedOn: '2028-02-15' }, ACCOUNT)).toEqual({ dueDate: '2028-05-15', limb: 'd', base: '2028-03-31', baseLimb: 'a', afterNotice: '2028-05-15' })

    const noticed: RecordedPeriod = { ...YEAR, ctNoticeServedOn: '2028-02-15' }
    expect(periodEnding({ yearEnd: MARCH, incorporated: '2014-06-02', recorded: [noticed] }, '2027-03-31').ctNoticeServedOn).toBe('2028-02-15')
    const list = deadlineOccurrences(factsOf({ yearEnd: MARCH, incorporated: '2014-06-02', recorded: [noticed] }), WIDE)
    const ct600 = within(list, 'ct600', noticed)
    expect(ct600.map((o) => [o.periodStart, o.periodEnd, o.dueDate, o.rule])).toEqual([['2026-04-01', '2027-03-31', '2028-05-15', `ct600.notice.3m@${DEADLINE_RULES_VERSION}`]])
    expect(ct600[0]!.basis).toBe(
      'Corporation Tax return for 1 Apr 2026 to 31 Mar 2027 (a period of accounts, recorded on the client’s file): 3 months after HMRC’s notice to file was served on 15 Feb 2028 (FA 1998 Sch 18 para 14(1)(d)), as that is later than 12 months after the period end (FA 1998 Sch 18 para 14(1)(a))'
    )
    // The notice moves the return only: the payment and the accounts keep their dates.
    expect(within(list, 'ct_payment', noticed).map((o) => o.dueDate)).toEqual(['2028-01-01'])
    expect(within(list, 'accounts', noticed).map((o) => o.dueDate)).toEqual(['2027-12-31'])
  })

  it('covers every CT period of the period of account it is recorded on, moving only the CT600s it is later than', () => {
    const noticed: PeriodInputs = { ...THIRTY_MONTHS, recorded: [{ ...THIRTY_MONTHS.recorded![0]!, ctNoticeServedOn: '2029-01-15' }] }
    const list = corporationTaxPeriods(noticed, { from: '2026-01-01', to: '2030-12-31' })
    const recorded = list.filter((p) => p.account?.source === 'recorded')
    expect(
      recorded.map((p) => {
        const r = ct600DueFor(p, p.account)
        return [p.end, p.ctNoticeServedOn, r.base, r.dueDate, r.limb]
      })
    ).toEqual([
      ['2027-03-31', '2029-01-15', '2028-09-30', '2029-04-15', 'd'],
      ['2028-03-31', '2029-01-15', '2029-03-31', '2029-04-15', 'd'],
      ['2028-09-30', '2029-01-15', '2029-09-30', '2029-09-30', 'a']
    ])
    // The worked-out periods around it carry no notice.
    expect(list.filter((p) => p.account?.source !== 'recorded').every((p) => p.ctNoticeServedOn === null)).toBe(true)
  })

  it('takes a recorded Corporation Tax period’s own notice, otherwise its period of account’s', () => {
    const ct = (ctNoticeServedOn: string | null): RecordedPeriod => ({ scope: 'ct', startsOn: '2026-04-01', endsOn: '2026-09-30', change: 'one_off', ctNoticeServedOn })
    const brief = (recorded: RecordedPeriod[]): Array<[string, string, string | null, string]> =>
      corporationTaxPeriods({ yearEnd: MARCH, incorporated: '2014-06-02', recorded }, { from: '2026-06-01', to: '2027-06-30' }).map((p): [string, string, string | null, string] => [p.end, p.part, p.ctNoticeServedOn, ct600DueFor(p, p.account).dueDate])
    // On the CT period alone: its own return moves (12 months after the period of account, 31 Mar 2028, is earlier); the part beside it doesn't.
    expect(brief([ct('2028-02-01')])).toEqual([
      ['2026-09-30', 'recorded', '2028-02-01', '2028-05-01'],
      ['2027-03-31', 'beside', null, '2028-03-31']
    ])
    // On the period of account: both returns in it move, unless the CT period has a notice of its own.
    const account: RecordedPeriod = { ...YEAR, ctNoticeServedOn: '2028-02-15' }
    expect(brief([account, ct(null)])).toEqual([
      ['2026-09-30', 'recorded', '2028-02-15', '2028-05-15'],
      ['2027-03-31', 'beside', '2028-02-15', '2028-05-15']
    ])
    expect(brief([account, ct('2028-03-01')])).toEqual([
      ['2026-09-30', 'recorded', '2028-03-01', '2028-06-01'],
      ['2027-03-31', 'beside', '2028-02-15', '2028-05-15']
    ])
  })

  it('counts calendar months, ignores a notice that is not a date, and keeps the date a notice is too early to move', () => {
    // The same day of the month, or the last day of a shorter one; with no period of account, against (a) alone.
    expect(ct600DueFor({ end: '2027-03-31', ctNoticeServedOn: '2028-11-30' }, null)).toMatchObject({ dueDate: '2029-02-28', limb: 'd' })
    expect(ct600DueFor({ end: '2027-03-31', ctNoticeServedOn: '2028-02-30' }, ACCOUNT)).toEqual({ dueDate: '2028-03-31', limb: 'a', base: '2028-03-31', baseLimb: 'a', afterNotice: null })
    expect(ct600DueFor({ end: '2027-03-31', ctNoticeServedOn: '2027-06-01' }, ACCOUNT)).toEqual({ dueDate: '2028-03-31', limb: 'a', base: '2028-03-31', baseLimb: 'a', afterNotice: '2027-09-01' })
    // A tie goes to the earlier limb.
    expect(ct600DueFor({ end: '2027-03-31', ctNoticeServedOn: '2027-12-31' }, ACCOUNT)).toMatchObject({ dueDate: '2028-03-31', limb: 'a', afterNotice: '2028-03-31' })

    const early: RecordedPeriod = { ...YEAR, ctNoticeServedOn: '2027-06-01' }
    const ct600 = within(deadlineOccurrences(factsOf({ yearEnd: MARCH, incorporated: '2014-06-02', recorded: [early] }), WIDE), 'ct600', early)
    expect(ct600.map((o) => [o.dueDate, o.rule])).toEqual([['2028-03-31', `ct600.12m@${DEADLINE_RULES_VERSION}`]])
    expect(ct600[0]!.basis).toBe(
      'Corporation Tax return for 1 Apr 2026 to 31 Mar 2027 (a period of accounts, recorded on the client’s file): 12 months after the period end (FA 1998 Sch 18 para 14(1)(a)), as that is no earlier than 3 months after HMRC’s notice to file was served on 1 Jun 2027'
    )
  })

  it('leaves every 07 §36.7 example as it was when no notice is recorded', () => {
    const shortenedFirst = (noticeOn: string): PeriodInputs => ({ yearEnd: MARCH, incorporated: '2026-04-15', recorded: [{ startsOn: '2026-04-15', endsOn: '2027-03-31', change: 'shortened', noticeOn }] })
    // [the example, its accounts due date, its CT600 dates where 07 §36.7 gives them].
    const examples: Array<[PeriodInputs, string, string[] | null]> = [
      [EXTENDED, '2028-03-31', ['2028-06-30', '2028-06-30']],
      [{ yearEnd: JUNE, incorporated: '2026-01-01', recorded: [{ startsOn: '2026-01-01', endsOn: '2027-06-30', change: 'extended', noticeOn: '2026-09-01' }] }, '2027-10-01', null],
      [shortenedFirst('2027-09-01'), '2027-12-31', null],
      [shortenedFirst('2027-12-01'), '2028-03-01', null],
      [{ yearEnd: { month: 12, day: 31 }, incorporated: '2014-06-02', recorded: [{ startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'shortened', noticeOn: '2026-10-15' }] }, '2027-09-30', null],
      [THIRTY_MONTHS, '2029-06-30', ['2028-09-30', '2029-03-31', '2029-09-30']]
    ]
    for (const [inputs, accounts, ct600s] of examples) {
      const r = inputs.recorded![0]!
      const plain = deadlineOccurrences(factsOf(inputs), WIDE)
      expect(deadlineOccurrences(factsOf({ ...inputs, recorded: [{ ...r, ctNoticeServedOn: null }] }), WIDE)).toEqual(plain)
      expect(within(plain, 'accounts', r).map((o) => o.dueDate)).toEqual([accounts])
      if (ct600s) expect(within(plain, 'ct600', r).map((o) => o.dueDate)).toEqual(ct600s)
      expect(plain.some((o) => o.rule.startsWith('ct600.notice.') || o.basis.includes('notice to file'))).toBe(false)
    }
  })
})

describe('checkAccountingPeriod() (07 §36.7, *Validation*)', () => {
  const FACTS: PeriodCheckFacts = { yearEnd: MARCH, incorporated: '2014-06-02' }
  const EXTENSION: RecordedPeriod = { startsOn: '2026-04-01', endsOn: '2027-06-30', change: 'extended', noticeOn: '2026-12-01' }
  const codes = (period: RecordedPeriod, facts: PeriodCheckFacts = FACTS): string[] => checkAccountingPeriod(period, facts).errors.map((e) => e.code)
  const warned = (period: RecordedPeriod, facts: PeriodCheckFacts = FACTS): string[] => checkAccountingPeriod(period, facts).warnings.map((w) => w.code)

  it('refuses an end that is not after the start', () => {
    expect(codes({ startsOn: '2026-04-01', endsOn: '2026-04-01', change: 'one_off' })).toEqual(['end_not_after_start'])
    expect(codes({ startsOn: 'soon', endsOn: '2026-04-01', change: 'one_off' })).toEqual(['not_a_date'])
  })

  it('refuses an overlap within a scope, but not with the period being changed or with another scope', () => {
    const recorded: RecordedPeriod[] = [
      { id: 3, startsOn: '2026-04-01', endsOn: '2027-03-31', change: 'one_off' },
      { id: 4, scope: 'ct', startsOn: '2027-04-01', endsOn: '2027-09-30', change: 'one_off' }
    ]
    const result = checkAccountingPeriod({ startsOn: '2027-01-01', endsOn: '2027-12-31', change: 'one_off' }, { ...FACTS, recorded })
    expect(result.errors.map((e) => [e.code, e.periodId])).toEqual([['overlap', 3]])
    expect(codes({ id: 3, startsOn: '2026-04-01', endsOn: '2027-06-30', change: 'one_off' }, { ...FACTS, recorded })).toEqual([])
  })

  it('asks for a filed accounts or CT600, or a paid CT payment, of any period it touches to be reopened first, naming the row', () => {
    const rows: PeriodCheckFacts['rows'] = [
      { id: 7, kind: 'accounts', periodEnd: '2027-03-31', status: 'filed' },
      { id: 8, kind: 'ct_payment', periodEnd: '2027-03-31', status: 'filed' },
      { id: 9, kind: 'ct600', periodEnd: '2027-03-31', status: 'open' },
      { id: 10, kind: 'accounts', periodEnd: '2026-03-31', status: 'filed' }
    ]
    const result = checkAccountingPeriod(EXTENSION, { ...FACTS, rows })
    expect(result.errors.map((e) => [e.code, e.rowId])).toEqual([
      ['reopen_first', 7],
      ['reopen_first', 8]
    ])
    expect(result.errors[0]!.message).toBe('Reopen it first: the accounts for the period ending 31 Mar 2027 are filed, and this change touches that period.')
    expect(result.errors[1]!.message).toContain('the Corporation Tax payment for the period ending 31 Mar 2027 is marked paid')
    // A Corporation Tax period touches only the Corporation Tax rows.
    const final: RecordedPeriod = { scope: 'ct', startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'final', origin: 'stop' }
    expect(checkAccountingPeriod(final, { ...FACTS, rows }).errors.map((e) => e.rowId)).toEqual([8])
  })

  it('refuses a person’s period over 18 months without the administration exception (s392(5))', () => {
    const long: RecordedPeriod = { startsOn: '2026-04-01', endsOn: '2027-12-31', change: 'extended', noticeOn: '2026-06-01' }
    expect(codes(long)).toEqual(['over_18_months'])
    expect(codes({ ...long, limitException: 'administration' })).toEqual([])
    // The s392 errors are a person's shortened or extended change's only.
    expect(codes({ ...long, change: 'correction' })).toEqual([])
    expect(codes({ ...long, origin: 'companies_house', noticeOn: null })).toEqual([])
  })

  it('refuses a second extension within 5 years of an extended one, unless a partner records an exception with evidence (s392(3))', () => {
    const facts: PeriodCheckFacts = { yearEnd: JUNE, incorporated: '2014-06-02', recorded: [{ id: 2, startsOn: '2022-04-01', endsOn: '2023-06-30', change: 'extended', noticeOn: '2022-10-01' }] }
    const again: RecordedPeriod = { startsOn: '2025-07-01', endsOn: '2026-09-30', change: 'extended', noticeOn: '2026-01-15' }
    expect(checkAccountingPeriod(again, facts).errors.map((e) => [e.code, e.periodId])).toEqual([['extended_within_5_years', 2]])
    expect(codes({ ...again, limitException: 'align_group', evidence: 'Aligns with the parent company’s year end' }, facts)).toEqual([])
    expect(codes({ ...again, limitException: 'align_group' }, facts)).toEqual(['extended_within_5_years'])
  })

  it('refuses a notice for a previous period given after its filing deadline, with no override (s392(4))', () => {
    const late: RecordedPeriod = { startsOn: '2025-04-01', endsOn: '2025-12-31', change: 'shortened', noticeOn: '2027-01-15' }
    const result = checkAccountingPeriod(late, FACTS)
    expect(result.errors.map((e) => e.code)).toEqual(['notice_after_deadline'])
    expect(result.errors[0]!.message).toContain('the period 1 Apr 2025 to 31 Mar 2026, 31 Dec 2026')
    expect(result.errors[0]!.message).toContain('The year end was recorded wrongly')
    expect(codes({ ...late, noticeOn: '2026-12-01' })).toEqual([])
    expect(codes({ ...late, change: 'correction' })).toEqual([])
    expect(codes({ ...late, origin: 'companies_house' })).toEqual([])
  })

  it('needs the AA01 date for a person’s shortened or extended change, and a reference date within 7 days', () => {
    expect(codes({ startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'shortened' })).toEqual(['notice_missing'])
    expect(codes({ startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'shortened', origin: 'companies_house' })).toEqual([])
    expect(codes({ startsOn: '2026-04-01', endsOn: '2027-04-09', change: 'one_off', referenceDate: '2027-03-31' })).toEqual(['reference_date_too_far'])
    expect(codes({ startsOn: '2026-04-01', endsOn: '2027-04-04', change: 'one_off', referenceDate: '2027-03-31' })).toEqual([])
  })

  it('warns of a first period of 6 months or less, an annual VAT client and a difference from Companies House', () => {
    expect(warned({ startsOn: '2026-01-01', endsOn: '2026-06-30', change: 'first' }, { yearEnd: JUNE, incorporated: '2026-01-01' })).toEqual(['short_first'])
    expect(warned({ startsOn: '2026-01-01', endsOn: '2026-07-01', change: 'first' }, { yearEnd: JUNE, incorporated: '2026-01-01' })).toEqual([])
    expect(warned(EXTENSION, { ...FACTS, annualVat: true })).toEqual(['annual_vat'])
    const ch: PeriodCheckFacts = { ...FACTS, companiesHouse: { lastMadeUpTo: '2026-03-31', nextMadeUpTo: '2027-03-31' } }
    const differs = checkAccountingPeriod(EXTENSION, ch).warnings
    expect(differs.map((w) => w.code)).toEqual(['companies_house_differs'])
    expect(differs[0]!.message).toContain('made up to 31 Mar 2027, not 30 Jun 2027')
    expect(warned({ startsOn: '2026-04-01', endsOn: '2027-03-31', change: 'one_off' }, ch)).toEqual([])
    expect(warned({ startsOn: '2025-10-01', endsOn: '2026-09-30', change: 'one_off' }, ch)).toEqual(['companies_house_differs'])
  })
})

describe('the Companies House cross-check (07 §36.7; OD-27 (a))', () => {
  // Year end 31 March: periods 1 Apr 2025 – 31 Mar 2026, 1 Apr 2026 – 31 Mar 2027, 1 Apr 2027 – 31 Mar 2028; the 2027 accounts due 31 Dec 2027.
  const INPUTS: PeriodInputs = { yearEnd: MARCH, incorporated: '2014-06-02' }
  const TODAY = '2026-11-24'
  const AGREES: CompaniesHouseAccountsFacts = {
    chLastAccountsPeriod: { startsOn: '2025-04-01', endsOn: '2026-03-31' },
    chAccountsNextMadeUpTo: '2027-03-31',
    chAccountsNextDue: '2027-12-31',
    checkedOn: '2026-11-20'
  }
  const DUE_DIFFERS: CompaniesHouseAccountsFacts = { ...AGREES, chAccountsNextDue: '2027-12-30' }
  const notes = (ch: CompaniesHouseAccountsFacts | null, inputs: PeriodInputs = INPUTS, rows?: Array<{ periodEnd: string; dueDate: string }>) => crossCheckCompaniesHouse(inputs, ch, TODAY, rows)
  const codes = (ch: CompaniesHouseAccountsFacts | null, inputs: PeriodInputs = INPUTS): string[] => notes(ch, inputs).map((n) => n.code)

  it('notes nothing when Companies House agrees, or gives nothing', () => {
    expect(notes(AGREES)).toEqual([])
    expect(notes(null)).toEqual([])
    expect(notes({})).toEqual([])
    expect(notes({ chLastAccountsPeriod: { startsOn: 'soon', endsOn: '2026-03-31' }, chAccountsNextMadeUpTo: 'later' })).toEqual([])
  })

  it('notes an extended next period, prefilled from the day after the last accounts, with no due note, and nothing once it is recorded', () => {
    const ch: CompaniesHouseAccountsFacts = { ...AGREES, chAccountsNextMadeUpTo: '2027-06-30', chAccountsNextDue: '2028-03-31' }
    const before = structuredClone({ ch, INPUTS })
    expect(notes(ch)).toEqual([
      {
        code: CH_PERIOD_DIFFERS,
        which: 'next',
        companiesHouse: { startsOn: '2026-04-01', endsOn: '2027-06-30' },
        ours: { start: '2026-04-01', end: '2027-03-31' },
        message: 'Companies House has the next accounts made up to 30 Jun 2027, and the client’s file has the period 1 Apr 2026 to 31 Mar 2027. Check the period with Companies House, or use Record Companies House’s period.'
      }
    ])
    // Nothing is applied: the facts and the periods are as they were.
    expect({ ch, INPUTS }).toEqual(before)
    // Record Companies House's period (origin companies_house): the period and its due date, 31 Mar 2028, agree.
    const recorded: RecordedPeriod[] = [{ startsOn: '2026-04-01', endsOn: '2027-06-30', change: 'extended', origin: 'companies_house' }]
    expect(notes(ch, { ...INPUTS, recorded })).toEqual([])
  })

  it('takes a shortened next period from the period on the file whose end is nearest it when no last accounts are given', () => {
    expect(notes({ chAccountsNextMadeUpTo: '2026-12-31' })).toMatchObject([
      { code: CH_PERIOD_DIFFERS, which: 'next', companiesHouse: { startsOn: '2026-04-01', endsOn: '2026-12-31' }, ours: { start: '2026-04-01', end: '2027-03-31' } }
    ])
  })

  it('notes the last accounts filed for a period the file doesn’t have, or that starts on another day, before the next', () => {
    expect(notes({ chLastAccountsPeriod: { startsOn: '2024-04-01', endsOn: '2025-06-30' } })).toEqual([
      {
        code: CH_PERIOD_DIFFERS,
        which: 'last',
        companiesHouse: { startsOn: '2024-04-01', endsOn: '2025-06-30' },
        ours: { start: '2024-04-01', end: '2025-03-31' },
        message: 'Companies House has the last accounts filed for 1 Apr 2024 to 30 Jun 2025, and the client’s file has the period 1 Apr 2024 to 31 Mar 2025. Check the period with Companies House, or use Record Companies House’s period.'
      }
    ])
    expect(notes({ chLastAccountsPeriod: { startsOn: '2025-01-01', endsOn: '2026-03-31' } })).toMatchObject([{ which: 'last', ours: { start: '2025-04-01', end: '2026-03-31' } }])
    const both = notes({ chLastAccountsPeriod: { startsOn: '2024-04-01', endsOn: '2025-06-30' }, chAccountsNextMadeUpTo: '2026-06-30' })
    expect(both.map((n) => (n.code === CH_PERIOD_DIFFERS ? [n.which, n.companiesHouse] : null))).toEqual([
      ['last', { startsOn: '2024-04-01', endsOn: '2025-06-30' }],
      ['next', { startsOn: '2025-07-01', endsOn: '2026-06-30' }]
    ])
    // A next made-up-to date on or before the last accounts can't be the next.
    expect(notes({ ...AGREES, chAccountsNextMadeUpTo: '2026-03-31', chAccountsNextDue: null })).toEqual([])
  })

  it('notes a due date that differs for the period it is for, and takes the accounts row’s date, an override among them, as the file’s', () => {
    const expected = {
      code: CH_DUE_DIFFERS,
      period: { start: '2026-04-01', end: '2027-03-31' },
      ours: '2027-12-31',
      companiesHouse: '2027-12-30',
      message: 'Companies House has the accounts for the period ending 31 Mar 2027 due on 30 Dec 2027, and the client’s file has 31 Dec 2027. Check the date with Companies House, or choose Use Companies House’s date.'
    }
    expect(notes(DUE_DIFFERS)).toEqual([expected])
    // Use Companies House's date: the row's override ends the note.
    expect(notes(DUE_DIFFERS, INPUTS, [{ periodEnd: '2027-03-31', dueDate: '2027-12-30' }])).toEqual([])
    expect(notes(AGREES, INPUTS, [{ periodEnd: '2027-03-31', dueDate: '2028-01-15' }])).toMatchObject([{ code: CH_DUE_DIFFERS, ours: '2028-01-15', companiesHouse: '2027-12-31' }])
    // With no made-up-to date, the period whose due date is nearest Companies House's.
    expect(notes({ chAccountsNextDue: '2027-12-30' })).toEqual([expected])
    expect(notes({ chAccountsNextDue: '2027-12-31' })).toEqual([])
  })

  it('reads a period made up within 7 days of its reference date as ending on it (CA 2006 s390(3))', () => {
    const made: RecordedPeriod = { startsOn: '2026-04-01', endsOn: '2027-04-04', change: 'one_off', referenceDate: '2027-03-31' }
    expect(notes(AGREES, { ...INPUTS, recorded: [made] })).toEqual([])
    expect(notes(AGREES, { ...INPUTS, recorded: [{ ...made, referenceDate: null }] })).toMatchObject([
      { code: CH_PERIOD_DIFFERS, which: 'next', companiesHouse: { startsOn: '2026-04-01', endsOn: '2027-03-31' }, ours: { start: '2026-04-01', end: '2027-04-04' } }
    ])
  })

  it('notes only while Companies House’s data is under 30 days old', () => {
    expect(CH_NOTES_FRESH_DAYS).toBe(COMPANIES_HOUSE_FRESH_DAYS)
    expect(codes({ ...DUE_DIFFERS, checkedOn: '2026-10-26' })).toEqual([CH_DUE_DIFFERS])
    expect(codes({ ...DUE_DIFFERS, checkedOn: '2026-10-25' })).toEqual([])
    expect(codes({ ...DUE_DIFFERS, checkedOn: 'last month' })).toEqual([])
    // Left out, the facts are taken as fresh, as the fact source supplies them only while they are.
    expect(codes({ ...DUE_DIFFERS, checkedOn: undefined })).toEqual([CH_DUE_DIFFERS])
  })
})
