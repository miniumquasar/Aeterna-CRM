/**
 * Periods of account worked out from anchors, not from the year end alone
 * (07 §36.7, *The generator*; C15.6, DC-17). Pure, so the deadline rules,
 * the health check and, later, the accounting periods card and its preview
 * all read the same periods from the same facts. Owned by the compliance
 * domain.
 *
 *   periodsOfAccount(inputs, range)   every period of account ending in the range, with its start, where it
 *                                     came from, and whether it is the company's first
 *   onYearEnd(date, yearEnd)          whether a date falls on the year end (29 February and 28 February both
 *                                     end a February year end)
 *
 * What it is given:
 *   - the recorded periods (`recorded`, the accounting_periods table of
 *     C15.18; none until it lands), kept exactly;
 *   - the anchors (`anchors`): the period ends of the client's accounts
 *     rows that have ended and are filed, or were made by the rules and not
 *     retired (facts.ts reads them as `accountsOnFile`). A period of account
 *     ends on each, so a filed or worked-on period is never moved;
 *   - the year end, the pattern after the last of them, and incorporation.
 *
 * How the periods run:
 *   - before the earliest recorded period or anchor, back 12 months at a
 *     time from it;
 *   - between two of them, back 12 months at a time from the later, the
 *     earliest taking what is left after the earlier;
 *   - after the latest, to the next year end, then a year at a time;
 *   - with none, a year at a time on the year end (today's rule);
 *   - a derived period never overlaps a recorded one, and an anchor inside
 *     a recorded period is ignored;
 *   - a company's first period runs from incorporation, to the first end
 *     more than six months after it (CA 2006 s391(5)); an end on or before
 *     that is no period at all.
 *
 * A derived period shorter than 12 months that isn't the first is the mark
 * of a year end changed with no period recorded: a bare year-end edit after
 * an anchor. It is taken as shortened, so no overdue phantom period is
 * invented and no ended period's Corporation Tax rows are lost, and it
 * carries the plan problem `period_change_assumed` (a note only, until
 * C15.30 offers *Confirm as shortened* and *It was extended*).
 */
import { addDays, addMonths, compareDates, isLastDayOfMonth, isLeapYear, parseCivilDate, type CivilDate } from './dates'

/** How a recorded period came to differ from the year end (07 §36.7, *The model*). */
export type PeriodChange = 'shortened' | 'extended' | 'one_off' | 'first' | 'final' | 'correction'

/** A period of account a person, Companies House or a stop recorded: kept exactly. */
export interface RecordedPeriod {
  startsOn: CivilDate
  endsOn: CivilDate
  change: PeriodChange
}

export interface PeriodInputs {
  yearEnd: { month: number; day: number }
  incorporated: CivilDate | null
  recorded?: readonly RecordedPeriod[]
  /** The ends of ended accounts rows that are filed, or generated and not retired. */
  anchors?: readonly CivilDate[]
}

/** Where a period came from: recorded, ending on an accounts row on file, or worked out. */
export type PeriodSource = 'recorded' | 'filing' | 'worked_out'

/** The plan problem of a period taken as shortened after a bare year-end edit. */
export const PERIOD_CHANGE_ASSUMED = 'period_change_assumed'

export interface PeriodOfAccount {
  start: CivilDate
  end: CivilDate
  /** The company's first period, from incorporation. */
  first: boolean
  source: PeriodSource
  /** A recorded period's change, or null. */
  change: PeriodChange | null
  /** `period_change_assumed` for a worked-out period shorter than 12 months that isn't the first; otherwise null. */
  problem: typeof PERIOD_CHANGE_ASSUMED | null
}

const yearOf = (date: CivilDate): number => Number(date.slice(0, 4))
const monthOf = (date: CivilDate): number => Number(date.slice(5, 7))
const dayOf = (date: CivilDate): number => Number(date.slice(8, 10))

const pad = (n: number): string => String(n).padStart(2, '0')

/** A day and month in a given year; 29 February is the 28th in other years. */
function dayIn(year: number, month: number, day: number): CivilDate {
  const last = month === 2 ? (isLeapYear(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(Math.min(day, last))}`
}

/** The year end in a given year. */
const anniversary = (year: number, yearEnd: PeriodInputs['yearEnd']): CivilDate => dayIn(year, yearEnd.month, yearEnd.day)

/** Whether a date falls on the year end (for a February year end, the 28th and the 29th both end it). */
export function onYearEnd(date: CivilDate, yearEnd: PeriodInputs['yearEnd']): boolean {
  if (date === anniversary(yearOf(date), yearEnd)) return true
  return yearEnd.month === 2 && yearEnd.day >= 28 && monthOf(date) === 2 && isLastDayOfMonth(date)
}

/** The end `years` years before `end`: on the year end when `end` is on it, otherwise the same day and month. */
function yearsBack(end: CivilDate, years: number, yearEnd: PeriodInputs['yearEnd']): CivilDate {
  return onYearEnd(end, yearEnd) ? anniversary(yearOf(end) - years, yearEnd) : dayIn(yearOf(end) - years, monthOf(end), dayOf(end))
}

/** The first year end after `date`. */
function nextYearEndAfter(date: CivilDate, yearEnd: PeriodInputs['yearEnd']): CivilDate {
  const same = anniversary(yearOf(date), yearEnd)
  return compareDates(same, date) > 0 ? same : anniversary(yearOf(date) + 1, yearEnd)
}

/** No loop runs further than this many years. */
const MAX_YEARS = 400

interface End {
  end: CivilDate
  source: PeriodSource
  recorded: RecordedPeriod | null
}

/**
 * Every period of account ending in the range (both days included), in
 * date order: recorded periods as recorded, the rest worked out from the
 * anchors and the year end (see the top of this file).
 */
export function periodsOfAccount(inputs: PeriodInputs, range: { from: CivilDate; to: CivilDate }): PeriodOfAccount[] {
  const { yearEnd, incorporated: inc } = inputs
  const firstEnd = inc ? addMonths(inc, 6) : null
  const recorded = [...(inputs.recorded ?? [])]
    .filter((r) => parseCivilDate(r.startsOn) && parseCivilDate(r.endsOn) && compareDates(r.startsOn, r.endsOn) <= 0)
    .sort((a, b) => compareDates(a.endsOn, b.endsOn))
  const inRecorded = (date: CivilDate): boolean => recorded.some((r) => compareDates(date, r.startsOn) >= 0 && compareDates(date, r.endsOn) <= 0)
  const anchors = [...new Set(inputs.anchors ?? [])].filter((a) => parseCivilDate(a) && !inRecorded(a) && !(firstEnd && compareDates(a, firstEnd) <= 0)).sort(compareDates)

  // The pins, in date order: each recorded period, and each anchor (a period ends on it).
  type Pin = { end: CivilDate; recorded: RecordedPeriod | null }
  const pins: Pin[] = [...recorded.map((r) => ({ end: r.endsOn, recorded: r })), ...anchors.map((a) => ({ end: a, recorded: null }))].sort((a, b) => compareDates(a.end, b.end))

  // Ends are worked out from a year and a month before the range, so the earliest in it knows where it starts.
  const lo = addMonths(range.from, -13)
  const ends: End[] = []
  if (pins.length === 0) {
    for (let y = yearOf(lo) - 1; y <= yearOf(range.to) + 1; y += 1) ends.push({ end: anniversary(y, yearEnd), source: 'worked_out', recorded: null })
  } else {
    let previous: CivilDate | null = null
    for (const pin of pins) {
      ends.push({ end: pin.end, source: pin.recorded ? 'recorded' : 'filing', recorded: pin.recorded })
      // The gap before it, back 12 months at a time from its top: an anchor
      // itself, or the day before a recorded period starts, where a worked-out
      // period ends.
      const top = pin.recorded ? addDays(pin.recorded.startsOn, -1) : pin.end
      if (pin.recorded && (previous === null || compareDates(top, previous) > 0)) ends.push({ end: top, source: 'worked_out', recorded: null })
      for (let k = 1; k <= MAX_YEARS; k += 1) {
        const e = yearsBack(top, k, yearEnd)
        if (previous !== null ? compareDates(e, previous) <= 0 : compareDates(e, lo) < 0) {
          // With nothing before, one more end below the range gives the earliest in it its start.
          if (previous === null) ends.push({ end: e, source: 'worked_out', recorded: null })
          break
        }
        ends.push({ end: e, source: 'worked_out', recorded: null })
      }
      previous = pin.end
    }
    // After the last: to the next year end, then a year at a time.
    let e = nextYearEndAfter(previous!, yearEnd)
    for (let k = 0; k <= MAX_YEARS && compareDates(e, range.to) <= 0; k += 1) {
      ends.push({ end: e, source: 'worked_out', recorded: null })
      e = anniversary(yearOf(e) + 1, yearEnd)
    }
  }

  // One end per day (a pin wins over a worked-out end on the same day), in date order.
  const byDay = new Map<CivilDate, End>()
  for (const x of ends) {
    const had = byDay.get(x.end)
    if (!had || (had.source === 'worked_out' && x.source !== 'worked_out')) byDay.set(x.end, x)
  }
  const sorted = [...byDay.values()].sort((a, b) => compareDates(a.end, b.end))

  const out: PeriodOfAccount[] = []
  sorted.forEach((x, i) => {
    if (compareDates(x.end, range.from) < 0 || compareDates(x.end, range.to) > 0) return
    if (x.recorded) {
      const r = x.recorded
      out.push({
        start: r.startsOn,
        end: r.endsOn,
        first: r.change === 'first' || (!!inc && compareDates(r.startsOn, inc) <= 0),
        source: 'recorded',
        change: r.change,
        problem: null
      })
      return
    }
    // Too soon after incorporation to end a period.
    if (firstEnd && compareDates(x.end, firstEnd) <= 0) return
    const before = i > 0 ? sorted[i - 1]!.end : yearsBack(x.end, 1, yearEnd)
    const first = !!inc && !!firstEnd && compareDates(before, firstEnd) <= 0
    const start = first ? inc! : addDays(before, 1)
    const short = !first && compareDates(start, addDays(yearsBack(x.end, 1, yearEnd), 1)) > 0
    out.push({
      start,
      end: x.end,
      first,
      source: x.source,
      change: null,
      problem: short ? PERIOD_CHANGE_ASSUMED : null
    })
  })
  return out
}
