/**
 * England and Wales bank holidays, for counting working days (07 §27.4, the
 * filing grace: "the end of the second working day after the local filing
 * date (England and Wales bank holidays counted)"; C9.11, P8.41a). The list
 * is the practice's, not HMRC's: the after-filing checks and staleness
 * alarms (P8.60) count the same working days.
 *
 * Source: GOV.UK's bank holidays file, https://www.gov.uk/bank-holidays.json,
 * division `england-and-wales`, read on 9 November 2026 (Open Government
 * Licence v3.0). Every date is copied as GOV.UK gives it, substitute days
 * included (Boxing Day 2026 is kept on Monday 28 December). Scotland and
 * Northern Ireland are left out: 07 counts England and Wales.
 *
 * Kept current by hand, at each release (docs/RELEASING.md §1): the list is
 * refreshed from GOV.UK's file and must reach 31 December of the year after
 * the release. The app never fetches the file, so nothing here needs the
 * network.
 *
 * Past the list: for a date after BANK_HOLIDAYS_LISTED_UNTIL no day is a
 * bank holiday, so only weekends are skipped. A filing grace that then ends a
 * day early still never sends a return twice: HMRC refuses a duplicate and
 * the refusal is read as filed (`DUPLICATE_SUBMISSION`, P8.41).
 */
import type { CivilDate } from './dates'

/** The last 31 December the list covers in full. */
export const BANK_HOLIDAYS_LISTED_UNTIL: CivilDate = '2028-12-31'

/** Every England and Wales bank holiday in GOV.UK's file, oldest first. */
export const ENGLAND_WALES_BANK_HOLIDAYS: readonly CivilDate[] = Object.freeze([
  '2019-01-01', '2019-04-19', '2019-04-22', '2019-05-06', '2019-05-27', '2019-08-26', '2019-12-25', '2019-12-26',
  '2020-01-01', '2020-04-10', '2020-04-13', '2020-05-08', '2020-05-25', '2020-08-31', '2020-12-25', '2020-12-28',
  '2021-01-01', '2021-04-02', '2021-04-05', '2021-05-03', '2021-05-31', '2021-08-30', '2021-12-27', '2021-12-28',
  '2022-01-03', '2022-04-15', '2022-04-18', '2022-05-02', '2022-06-02', '2022-06-03', '2022-08-29', '2022-09-19', '2022-12-26', '2022-12-27',
  '2023-01-02', '2023-04-07', '2023-04-10', '2023-05-01', '2023-05-08', '2023-05-29', '2023-08-28', '2023-12-25', '2023-12-26',
  '2024-01-01', '2024-03-29', '2024-04-01', '2024-05-06', '2024-05-27', '2024-08-26', '2024-12-25', '2024-12-26',
  '2025-01-01', '2025-04-18', '2025-04-21', '2025-05-05', '2025-05-26', '2025-08-25', '2025-12-25', '2025-12-26',
  '2026-01-01', '2026-04-03', '2026-04-06', '2026-05-04', '2026-05-25', '2026-08-31', '2026-12-25', '2026-12-28',
  '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28',
  '2028-01-03', '2028-04-14', '2028-04-17', '2028-05-01', '2028-05-29', '2028-08-28', '2028-12-25', '2028-12-26',
])

const LISTED = new Set<CivilDate>(ENGLAND_WALES_BANK_HOLIDAYS)

/** Whether `date` ('YYYY-MM-DD') is an England and Wales bank holiday; false for any date the list doesn't reach. */
export function isEnglandWalesBankHoliday(date: CivilDate): boolean {
  return LISTED.has(date)
}
