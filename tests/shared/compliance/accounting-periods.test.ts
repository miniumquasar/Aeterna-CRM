import { describe, expect, it } from 'vitest'
import { PERIOD_CHANGE_ASSUMED, onYearEnd, periodsOfAccount, type PeriodInputs, type PeriodOfAccount } from '@shared/domain/accounting-periods'
import { addDays, addMonths } from '@shared/domain/dates'
import { dayInYear } from '@shared/domain/deadlines'

/**
 * The period generator (07 §36.7, *The generator*; C15.6a). Periods are
 * written [start, end, source, problem], with `first` checked where it
 * matters.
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
