/**
 * England and Wales bank holidays (P8.41a; 07 §27.4): the list's shape, the
 * years it must cover (moved on at each release, docs/RELEASING.md §1), and
 * the filing grace counted with it by default.
 */
import { describe, expect, it } from 'vitest'
import { BANK_HOLIDAYS_LISTED_UNTIL, ENGLAND_WALES_BANK_HOLIDAYS, isEnglandWalesBankHoliday } from '@shared/domain/bank-holidays'
import { dayOfWeek, isCivilDate } from '@shared/domain/dates'
import { filingGraceEnds } from '../../../../src/main/integrations/hmrc/vat-return'

/** The last year a release must see covered in full: the year after the release (moves with each release). */
const MUST_COVER_UNTIL = '2027-12-31'

describe('the England and Wales bank-holiday list', () => {
  it('is sorted, unique civil dates, every one a weekday', () => {
    for (const d of ENGLAND_WALES_BANK_HOLIDAYS) {
      expect(isCivilDate(d), d).toBe(true)
      expect([0, 6], d).not.toContain(dayOfWeek(d))
    }
    const sorted = [...ENGLAND_WALES_BANK_HOLIDAYS].sort()
    expect(ENGLAND_WALES_BANK_HOLIDAYS).toEqual(sorted)
    expect(new Set(ENGLAND_WALES_BANK_HOLIDAYS).size).toBe(ENGLAND_WALES_BANK_HOLIDAYS.length)
  })

  it('covers 2026 and 2027 in full, as GOV.UK gives them', () => {
    expect(BANK_HOLIDAYS_LISTED_UNTIL >= MUST_COVER_UNTIL).toBe(true)
    expect(BANK_HOLIDAYS_LISTED_UNTIL.endsWith('-12-31')).toBe(true)
    expect(ENGLAND_WALES_BANK_HOLIDAYS.at(-1)! <= BANK_HOLIDAYS_LISTED_UNTIL).toBe(true)
    expect(ENGLAND_WALES_BANK_HOLIDAYS.filter((d) => d.startsWith('2026-'))).toEqual(['2026-01-01', '2026-04-03', '2026-04-06', '2026-05-04', '2026-05-25', '2026-08-31', '2026-12-25', '2026-12-28'])
    expect(ENGLAND_WALES_BANK_HOLIDAYS.filter((d) => d.startsWith('2027-'))).toEqual(['2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28'])
    expect(isEnglandWalesBankHoliday('2026-08-31')).toBe(true)
    expect(isEnglandWalesBankHoliday('2026-12-25')).toBe(true)
    expect(isEnglandWalesBankHoliday('2026-12-26')).toBe(false) // a Saturday: Boxing Day moves to Monday
    expect(isEnglandWalesBankHoliday('2026-12-28')).toBe(true)
    expect(isEnglandWalesBankHoliday('2027-03-26')).toBe(true)
    expect(isEnglandWalesBankHoliday('2027-03-29')).toBe(true)
    expect(isEnglandWalesBankHoliday('2026-11-09')).toBe(false)
  })

  it('leaves out Scotland and Northern Ireland', () => {
    expect(isEnglandWalesBankHoliday('2026-01-02')).toBe(false) // Scotland's 2 January
    expect(isEnglandWalesBankHoliday('2026-03-17')).toBe(false) // St Patrick's Day
    expect(isEnglandWalesBankHoliday('2026-07-13')).toBe(false) // Battle of the Boyne (substitute)
  })
})

describe('the filing grace with the default list', () => {
  it('skips a bank holiday', () => {
    expect(filingGraceEnds('2026-08-28')).toBe('2026-09-02') // Fri; Mon 31 Aug is a bank holiday
    expect(filingGraceEnds('2026-12-24')).toBe('2026-12-30') // Thu; Fri 25 and Mon 28 Dec
  })

  it('counts an ordinary Friday to the Tuesday', () => {
    expect(filingGraceEnds('2026-11-06')).toBe('2026-11-10')
  })

  it('counts weekends only past the list', () => {
    const after = `${Number(BANK_HOLIDAYS_LISTED_UNTIL.slice(0, 4)) + 1}`
    for (const d of [`${after}-01-01`, `${after}-12-24`, `${after}-12-25`]) {
      expect(isEnglandWalesBankHoliday(d)).toBe(false)
      expect(filingGraceEnds(d)).toBe(filingGraceEnds(d, () => false))
    }
  })

  it('still takes a caller’s own list', () => {
    expect(filingGraceEnds('2026-08-28', () => false)).toBe('2026-09-01')
  })
})
