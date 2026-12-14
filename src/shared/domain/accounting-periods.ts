/**
 * Periods of account worked out from anchors, not from the year end alone
 * (07 §36.7, *The generator*; C15.6, DC-17). Pure, so the deadline rules,
 * the health check and, later, the accounting periods card and its preview
 * all read the same periods from the same facts. Owned by the compliance
 * domain.
 *
 *   periodsOfAccount(inputs, range)        every period of account ending in the range, with its start, where it
 *                                          came from, and whether it is the company's first
 *   onYearEnd(date, yearEnd)               whether a date falls on the year end (29 February and 28 February both
 *                                          end a February year end)
 *   accountsDueFor(period, incorporated)   a period of account's accounts due date, in the order of 07 §36.7:
 *                                          s442(3) or s442(2) from the period end, or the reference date (s390(3));
 *                                          then a shortened period's notice (s442(4)); an extended one keeps it
 *   corporationTaxPeriods(inputs, range)   every Corporation Tax period ending in the range: each period of account
 *                                          in periods of at most 12 months from its start (CTA 2009 s10(1)(a)),
 *                                          with the recorded Corporation Tax periods in place of the ones they cover
 *   ct600DueFor(period, account)           a CT period's CT600 date: the latest of the limbs of FA 1998 Sch 18
 *                                          para 14(1)(a) to (c), and (d) when HMRC's notice to file is recorded
 *   checkAccountingPeriod(period, facts)   the errors and warnings of 07 §36.7 for a period about to be recorded
 *   crossCheckCompaniesHouse(inputs, ch, today, accountsRows)
 *                                          the periods and the accounts due date as they stand, compared with
 *                                          Companies House's: the notes `ch_period_differs` and `ch_due_differs`,
 *                                          only while its data is under 30 days old, and never applied (OD-27 (a))
 *
 * What it is given:
 *   - the recorded periods (`recorded`, the accounting_periods table,
 *     compliance migration 0505), kept exactly: the periods of account
 *     (scope `accounts`) here, the Corporation Tax periods (scope `ct`) in
 *     corporationTaxPeriods();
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
 *
 * The statutory readings the due dates and the checks use are the ones the
 * owner signed off (OD-54, docs/OD-54_SIGN-OFF.md), and each is named where
 * it is used. FA 1998 Sch 18 para 14(1)(d), HMRC's notice to file, is read
 * from the day it was served, when that is recorded on the period
 * (`ctNoticeServedOn`, accounting_periods.ct_notice_served_on, P7.46b): a
 * notice recorded on a period of account covers every Corporation Tax
 * period in it, one recorded on a Corporation Tax period that period
 * (P7.46c).
 */
import type { AccountingPeriodChange, AccountingPeriodLimitException, AccountingPeriodOrigin, AccountingPeriodScope, DeadlineStatus } from '../contracts/compliance'
import { addDays, addMonths, addYears, compareDates, daysBetween, formatCivilDate, isLastDayOfMonth, isLeapYear, parseCivilDate, type CivilDate } from './dates'

/** How a recorded period came to differ from the year end (07 §36.7, *The model*). */
export type PeriodChange = AccountingPeriodChange

/**
 * A period a person, Companies House or a stop recorded (an
 * accounting_periods row): kept exactly. Only the period and its change are
 * needed to work out the periods; the rest is read by the due dates and by
 * checkAccountingPeriod(), and left out it is a person's period of account
 * with no reference date, no notice and no exception.
 */
export interface RecordedPeriod {
  /** The accounting_periods row, when it is one. */
  id?: number | null
  /** A period of account (`accounts`, the default) or a Corporation Tax period only (`ct`). */
  scope?: AccountingPeriodScope
  startsOn: CivilDate
  endsOn: CivilDate
  change: PeriodChange
  /** Who fixed it: a person (the default), Companies House's period recorded as it is, or a stop. */
  origin?: AccountingPeriodOrigin
  /** The accounting reference date, when the accounts are made up to a date within 7 days of it (CA 2006 s390(3)). */
  referenceDate?: CivilDate | null
  /** The day the AA01 notice was given to Companies House (CA 2006 s392; s442(4) for a shortened period). */
  noticeOn?: CivilDate | null
  /**
   * The day HMRC's notice to deliver a company tax return (CT603) was served
   * for the period (accounting_periods.ct_notice_served_on, P7.46b): its
   * CT600s are never due before 3 months after it (FA 1998 Sch 18 para
   * 14(1)(d)). Left out, that limb is ignored, as it can only make a date later.
   */
  ctNoticeServedOn?: CivilDate | null
  /** A partner's exception to a limit of CA 2006 s392. */
  limitException?: AccountingPeriodLimitException | null
  /** The evidence for the change, and for an exception. */
  evidence?: string | null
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

/**
 * What the Change dialog and the save say when a reason is left empty
 * (07 §36.7): one sentence each, written here once so the screen and the
 * main process can't drift (P2.25).
 */
export const PERIOD_REASON_MISSING = 'Enter the reason for the change.'
export const PERIOD_EXCEPTION_REASON_MISSING = 'Enter why the exception applies.'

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
  /** A recorded period's accounting reference date (CA 2006 s390(3)), or null. */
  referenceDate: CivilDate | null
  /** A recorded period's AA01 notice date, or null. */
  noticeOn: CivilDate | null
  /** The day HMRC's notice to file was served on a recorded period (FA 1998 Sch 18 para 14(1)(d)), or null. */
  ctNoticeServedOn: CivilDate | null
}

/** Whether a recorded period is a period of account (scope `accounts`, the default). */
const ofAccount = (r: RecordedPeriod): boolean => (r.scope ?? 'accounts') === 'accounts'

/** A recorded period whose dates are real and in order. */
const wellFormed = (r: RecordedPeriod): boolean => !!parseCivilDate(r.startsOn) && !!parseCivilDate(r.endsOn) && compareDates(r.startsOn, r.endsOn) <= 0

/** A date, or null for anything else. */
const dateOrNull = (value: CivilDate | null | undefined): CivilDate | null => (value && parseCivilDate(value) ? value : null)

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
  const recorded = [...(inputs.recorded ?? [])].filter((r) => ofAccount(r) && wellFormed(r)).sort((a, b) => compareDates(a.endsOn, b.endsOn))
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
        problem: null,
        referenceDate: dateOrNull(r.referenceDate),
        noticeOn: dateOrNull(r.noticeOn),
        ctNoticeServedOn: dateOrNull(r.ctNoticeServedOn)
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
      problem: short ? PERIOD_CHANGE_ASSUMED : null,
      referenceDate: null,
      noticeOn: null,
      ctNoticeServedOn: null
    })
  })
  return out
}

// ── Due dates (07 §36.7, *Due dates*; OD-54) ────────────────────────────────

/** Calendar months on, with a month end landing on a month end (the Companies Act "corresponding date", s443). */
const monthsOn = (date: CivilDate, months: number): CivilDate => addMonths(date, months, { monthEnd: 'keep' })

const later = (a: CivilDate, b: CivilDate): CivilDate => (compareDates(a, b) >= 0 ? a : b)

/** The limb of CA 2006 s442 that decides an accounts due date. */
export type AccountsLimb = 's442(2)' | 's442(3)' | 's442(4)'

export interface AccountsDue {
  dueDate: CivilDate
  limb: AccountsLimb
  /** The day the months run from: the period end, or the accounting reference date the accounts were made up within 7 days of (s390(3)). */
  from: CivilDate
  /** A first period of more than 12 months (s442(3)). */
  longFirst: boolean
  /** The base date, before any notice: s442(3) for a long first period, s442(2) otherwise. */
  base: CivilDate
  /** For a period shortened by a notice: 3 months from the notice (s442(4)); otherwise null. */
  afterNotice: CivilDate | null
}

/**
 * A period of account's accounts due date (CA 2006 s442), worked out in the
 * order of 07 §36.7. (1) The base date, from the period end, or from the
 * accounting reference date when the accounts are made up to a date within
 * 7 days of it (s390(3)): for the company's first period, when it is longer
 * than 12 months, whether set at incorporation, extended or shortened, the
 * later of 9 months from the first anniversary of incorporation and 3 months
 * after the period end (s442(3)); otherwise 9 months after it (s442(2)).
 * (2) Shortened by a notice under s392: the later of the base date and 3
 * months from the notice (s442(4)). (3) Extended: the base date.
 */
export function accountsDueFor(p: Pick<PeriodOfAccount, 'start' | 'end' | 'first' | 'change' | 'referenceDate' | 'noticeOn'>, incorporated: CivilDate | null): AccountsDue {
  const ref = dateOrNull(p.referenceDate)
  const from = ref && Math.abs(daysBetween(ref, p.end)) <= 7 ? ref : p.end
  const since = incorporated ?? p.start
  const longFirst = p.first && compareDates(from, addMonths(since, 12)) >= 0
  // The 9 months run from the anniversary itself; a 29 February incorporation's is 28 February.
  const base = longFirst ? later(monthsOn(addMonths(since, 12), 9), monthsOn(from, 3)) : monthsOn(from, 9)
  const notice = p.change === 'shortened' ? dateOrNull(p.noticeOn) : null
  const afterNotice = notice ? monthsOn(notice, 3) : null
  if (afterNotice && compareDates(afterNotice, base) > 0) return { dueDate: afterNotice, limb: 's442(4)', from, longFirst, base, afterNotice }
  return { dueDate: base, limb: longFirst ? 's442(3)' : 's442(2)', from, longFirst, base, afterNotice }
}

/** The limb of FA 1998 Sch 18 para 14(1) that decides a CT600 date. */
export type Ct600Limb = 'a' | 'b' | 'c' | 'd'

export interface Ct600Due {
  dueDate: CivilDate
  limb: Ct600Limb
  /** The latest of limbs (a) to (c), before any notice to file. */
  base: CivilDate
  /** The limb of (a) to (c) that gives the base date. */
  baseLimb: Exclude<Ct600Limb, 'd'>
  /** 3 months after HMRC's notice to file was served (para 14(1)(d)), when that day is recorded; otherwise null. */
  afterNotice: CivilDate | null
}

/** A period of account longer than 18 months (FA 1998 Sch 18 para 14(1)(c)). */
const overEighteenMonths = (account: { start: CivilDate; end: CivilDate }): boolean => compareDates(account.end, addMonths(account.start, 18)) >= 0

/**
 * A Corporation Tax period's CT600 date (FA 1998 Sch 18 para 14(1)): the
 * latest of (a) 12 months after the CT period ends; (b) 12 months after its
 * period of account ends, if that is 18 months or less; (c) 30 months from
 * the start of the period of account, if it is longer; and (d) 3 months
 * after the day HMRC's notice to deliver the return was served, when that
 * day is recorded (`ctNoticeServedOn`; OD-54, row 12 as corrected). 30
 * months from 1 Apr 2026 is 30 Sep 2028, the last day of the 30 months that
 * begin on it. The notice's 3 months are the signed-off reading, "3 months
 * after" the day it was served, in calendar months: the same day of the
 * month, or the last day of a shorter one (a notice served 15 Feb 2028 gives
 * 15 May 2028). With no period of account known, (b) and (c) are left out;
 * with no notice recorded, (d) is, as it can only make the date later. A
 * tie goes to the earlier limb.
 */
export function ct600DueFor(period: { end: CivilDate; ctNoticeServedOn?: CivilDate | null }, account: { start: CivilDate; end: CivilDate } | null): Ct600Due {
  const a = monthsOn(period.end, 12)
  const long = !!account && overEighteenMonths(account)
  const other = !account ? null : long ? addDays(addMonths(account.start, 30), -1) : monthsOn(account.end, 12)
  const baseLimb: Ct600Due['baseLimb'] = other && compareDates(other, a) > 0 ? (long ? 'c' : 'b') : 'a'
  const base = baseLimb === 'a' ? a : other!
  const served = dateOrNull(period.ctNoticeServedOn)
  const afterNotice = served ? addMonths(served, 3) : null
  if (afterNotice && compareDates(afterNotice, base) > 0) return { dueDate: afterNotice, limb: 'd', base, baseLimb, afterNotice }
  return { dueDate: base, limb: baseLimb, base, baseLimb, afterNotice }
}

// ── Corporation Tax periods (07 §36.7; CTA 2009 s10) ────────────────────────

/**
 * How a Corporation Tax period sits in its period of account: the whole of
 * it; the first, a next, or the rest of the twelve-month periods a longer one
 * splits into (CTA 2009 s10(1)(a)); a part left beside a recorded CT period;
 * or a recorded CT period itself.
 */
export type CtPart = 'whole' | 'first' | 'next' | 'rest' | 'beside' | 'recorded'

export interface CtPeriod {
  start: CivilDate
  end: CivilDate
  /** The period of account it falls in (FA 1998 Sch 18 para 14(1)(b), (c)), or null when none is known. */
  account: PeriodOfAccount | null
  /** The recorded Corporation Tax period it is, or null when worked out from its period of account. */
  recorded: RecordedPeriod | null
  part: CtPart
  /**
   * The day HMRC's notice to file that covers it was served (FA 1998 Sch 18
   * para 14(1)(d)): a recorded CT period's own, otherwise its recorded period
   * of account's; or null when none is recorded.
   */
  ctNoticeServedOn: CivilDate | null
}

/** A period of account in Corporation Tax periods of 12 months from its start, the last taking the rest (CTA 2009 s10(1)(a)). */
function twelveMonthPeriods(a: PeriodOfAccount): Array<{ start: CivilDate; end: CivilDate; part: CtPart }> {
  if (compareDates(a.end, addMonths(a.start, 12)) < 0) return [{ start: a.start, end: a.end, part: 'whole' }]
  const out: Array<{ start: CivilDate; end: CivilDate; part: CtPart }> = []
  let start = a.start
  for (let n = 0; n < 100 && compareDates(a.end, addMonths(start, 12)) >= 0; n += 1) {
    const end = addDays(addMonths(start, 12), -1)
    out.push({ start, end, part: n === 0 ? 'first' : 'next' })
    start = addDays(end, 1)
  }
  out.push({ start, end: a.end, part: 'rest' })
  return out
}

const overlaps = (a: { start: CivilDate; end: CivilDate }, b: { start: CivilDate; end: CivilDate }): boolean => compareDates(a.start, b.end) <= 0 && compareDates(a.end, b.start) >= 0

const span = (r: RecordedPeriod): { start: CivilDate; end: CivilDate } => ({ start: r.startsOn, end: r.endsOn })

/**
 * Every Corporation Tax period ending in the range (both days included), in
 * date order. Each period of account splits into periods of 12 months from
 * its start, the last taking the rest (CTA 2009 s10(1)(a)), so one over 24
 * months gives three or more. A recorded CT period (scope `ct`) is kept
 * exactly and replaces the worked-out ones it covers: what is left of them
 * beside it stays a CT period of its own, and nothing worked out starts
 * after a final CT period (trading stopped, CTA 2009 s10(1)(c)). Each knows
 * its period of account and the notice to file that covers it, for the
 * CT600 date (ct600DueFor()).
 */
export function corporationTaxPeriods(inputs: PeriodInputs, range: { from: CivilDate; to: CivilDate }): CtPeriod[] {
  const all = (inputs.recorded ?? []).filter(wellFormed)
  const fixed = all.filter((r) => !ofAccount(r)).sort((a, b) => compareDates(a.startsOn, b.startsOn))
  // A CT period ending in the range can be part of a period of account ending well after it.
  const reach = all.reduce((to, r) => later(to, r.endsOn), addMonths(range.to, 24))
  const accounts = periodsOfAccount(inputs, { from: range.from, to: reach })
  const finalEnd = fixed.filter((r) => r.change === 'final').reduce<CivilDate | null>((e, r) => (e && compareDates(e, r.endsOn) <= 0 ? e : r.endsOn), null)
  const inRange = (end: CivilDate): boolean => compareDates(end, range.from) >= 0 && compareDates(end, range.to) <= 0

  const out: CtPeriod[] = []
  for (const account of accounts) {
    for (const piece of twelveMonthPeriods(account)) {
      const over = fixed.filter((r) => overlaps(span(r), piece))
      const parts: Array<{ start: CivilDate; end: CivilDate; part: CtPart }> = []
      if (over.length === 0) parts.push(piece)
      else {
        // What the recorded CT periods leave of it, before, between and after them.
        let cursor = piece.start
        for (const r of over) {
          if (compareDates(r.startsOn, cursor) > 0) parts.push({ start: cursor, end: addDays(r.startsOn, -1), part: 'beside' })
          if (compareDates(addDays(r.endsOn, 1), cursor) > 0) cursor = addDays(r.endsOn, 1)
        }
        if (compareDates(cursor, piece.end) <= 0) parts.push({ start: cursor, end: piece.end, part: 'beside' })
      }
      for (const x of parts) {
        if (finalEnd && compareDates(x.start, finalEnd) > 0) continue
        if (inRange(x.end)) out.push({ start: x.start, end: x.end, account, recorded: null, part: x.part, ctNoticeServedOn: account.ctNoticeServedOn })
      }
    }
  }
  for (const r of fixed) {
    if (!inRange(r.endsOn)) continue
    const account = accounts.find((a) => compareDates(a.start, r.endsOn) <= 0 && compareDates(a.end, r.endsOn) >= 0) ?? null
    out.push({ start: r.startsOn, end: r.endsOn, account, recorded: r, part: 'recorded', ctNoticeServedOn: dateOrNull(r.ctNoticeServedOn) ?? account?.ctNoticeServedOn ?? null })
  }
  return out.sort((a, b) => compareDates(a.end, b.end) || compareDates(a.start, b.start))
}

// ── Checking a period before it is recorded (07 §36.7, *Validation*) ────────

/** Why a period can't be recorded (an error) or should be looked at again (a warning). */
export type PeriodIssueCode =
  | 'not_a_date'
  | 'end_not_after_start'
  | 'overlap'
  | 'reopen_first'
  | 'over_18_months'
  | 'extended_within_5_years'
  | 'notice_after_deadline'
  | 'notice_missing'
  | 'reference_date_too_far'
  | 'short_first'
  | 'annual_vat'
  | 'companies_house_differs'

export interface PeriodIssue {
  code: PeriodIssueCode
  /** What is wrong, and what to do, in a sentence or two. */
  message: string
  /** The deadline row "Reopen it first" names. */
  rowId?: number | null
  /** The recorded period it is about (an overlap, an earlier extension). */
  periodId?: number | null
}

export interface PeriodCheck {
  errors: PeriodIssue[]
  warnings: PeriodIssue[]
}

/** What checkAccountingPeriod() reads besides the period itself. */
export interface PeriodCheckFacts {
  yearEnd: PeriodInputs['yearEnd']
  incorporated: CivilDate | null
  /** The client's recorded periods as they stand; the one being changed (the period's id) is checked against the rest. */
  recorded?: readonly RecordedPeriod[]
  /** The anchors, as periodsOfAccount() takes them. */
  anchors?: readonly CivilDate[]
  /** The client's accounts, CT600 and CT payment rows (other kinds are ignored). */
  rows?: ReadonlyArray<{ id?: number | null; kind: string; periodEnd: CivilDate; status: DeadlineStatus }>
  /** The client is on annual VAT accounting (OD-56). */
  annualVat?: boolean
  /** Companies House's accounts dates, given only while its data is fresh (under 30 days old). */
  companiesHouse?: { lastMadeUpTo?: CivilDate | null; nextMadeUpTo?: CivilDate | null } | null
}

/** The exceptions that allow a period of more than 18 months (CA 2006 s392(5): administration). */
const OVER_18_EXCEPTIONS: ReadonlySet<AccountingPeriodLimitException> = new Set<AccountingPeriodLimitException>(['over_18_months', 'administration'])

/** The exceptions that allow a second extension within 5 years (CA 2006 s392(3)). */
const FIVE_YEAR_EXCEPTIONS: ReadonlySet<AccountingPeriodLimitException> = new Set<AccountingPeriodLimitException>(['align_group', 'administration', 'secretary_of_state'])

/** The rows a change of period can touch, the scopes that touch them, and how "Reopen it first" names them. */
const ROW_KINDS: Record<string, { scopes: readonly AccountingPeriodScope[]; done: (end: string) => string }> = {
  accounts: { scopes: ['accounts'], done: (end) => `the accounts for the period ending ${end} are filed` },
  ct600: { scopes: ['accounts', 'ct'], done: (end) => `the Corporation Tax return for the period ending ${end} is filed` },
  ct_payment: { scopes: ['accounts', 'ct'], done: (end) => `the Corporation Tax payment for the period ending ${end} is marked paid` }
}

const d = (date: CivilDate): string => formatCivilDate(date)

const filled = (text: string | null | undefined): boolean => !!text && text.trim().length > 0

/**
 * The errors and warnings for a period about to be recorded (07 §36.7,
 * *Validation*), used by the Change dialog and the handler alike. Pure.
 *
 * Errors: the end not after the start; an overlap with another recorded
 * period of the same scope; a filed accounts or CT600, or a paid CT payment,
 * for any period the change touches ("Reopen it first", naming the row); a
 * reference date more than 7 days from the end (s390(3)); a person's
 * shortened or extended change with no AA01 date; and, for a person's
 * shortened or extended period of account only (a `correction`, `first`,
 * `final`, and Companies House's and a stop's periods are exempt), more than
 * 18 months unless a partner records the administration exception
 * (s392(5)), an extension within 5 years of the end of an earlier extended
 * period unless a partner records an exception with its evidence (s392(3)),
 * and a notice given after the filing deadline of the period it changes
 * (s392(4), with no override).
 *
 * Warnings: a first period of 6 months or less recorded as `first`
 * (s391(5)); an annual VAT client (OD-56); a difference from Companies
 * House's dates.
 */
export function checkAccountingPeriod(period: RecordedPeriod, facts: PeriodCheckFacts): PeriodCheck {
  const errors: PeriodIssue[] = []
  const warnings: PeriodIssue[] = []
  const { startsOn: start, endsOn: end } = period
  if (!parseCivilDate(start) || !parseCivilDate(end)) return { errors: [{ code: 'not_a_date', message: 'Enter the first and last day of the period as dates.' }], warnings }
  if (compareDates(end, start) <= 0) return { errors: [{ code: 'end_not_after_start', message: 'The period must end after it starts.' }], warnings }

  const scope = period.scope ?? 'accounts'
  const origin = period.origin ?? 'person'
  const all = (facts.recorded ?? []).filter(wellFormed)
  const self = period.id != null ? all.find((r) => r.id === period.id) ?? null : null
  const others = self ? all.filter((r) => r !== self) : all
  const inputs: PeriodInputs = { yearEnd: facts.yearEnd, incorporated: facts.incorporated, anchors: facts.anchors ?? [], recorded: others }
  const proposed = { start, end }

  // An overlap within a scope.
  for (const r of others) {
    if ((r.scope ?? 'accounts') !== scope || !overlaps(span(r), proposed)) continue
    errors.push({
      code: 'overlap',
      message: `It overlaps the ${scope === 'ct' ? 'Corporation Tax period' : 'period'} recorded for ${d(r.startsOn)} to ${d(r.endsOn)}. Change or remove that one first.`,
      periodId: r.id ?? null
    })
  }

  // A filed or paid row for any period the change touches: the period itself, and the periods it replaces as they stand.
  const asTheyStand: PeriodInputs = { ...inputs, recorded: all }
  const window = { from: self && compareDates(self.startsOn, start) < 0 ? self.startsOn : start, to: addMonths(later(end, self?.endsOn ?? end), 36) }
  const current: Array<{ start: CivilDate; end: CivilDate }> =
    scope === 'accounts' ? periodsOfAccount(asTheyStand, window) : corporationTaxPeriods(asTheyStand, window)
  const touchedBy = [proposed, ...(self ? [span(self)] : [])]
  const touched = [...touchedBy, ...current.filter((p) => touchedBy.some((t) => overlaps(p, t)))]
  const from = touched.reduce((a, p) => (compareDates(p.start, a) < 0 ? p.start : a), start)
  const to = touched.reduce((a, p) => later(a, p.end), end)
  for (const row of facts.rows ?? []) {
    const kind = ROW_KINDS[row.kind]
    if (!kind || !kind.scopes.includes(scope) || row.status !== 'filed' || !parseCivilDate(row.periodEnd)) continue
    if (compareDates(row.periodEnd, from) < 0 || compareDates(row.periodEnd, to) > 0) continue
    errors.push({ code: 'reopen_first', message: `Reopen it first: ${kind.done(d(row.periodEnd))}, and this change touches that period.`, rowId: row.id ?? null })
  }

  // The 7-day rule (s390(3)).
  if (period.referenceDate) {
    const ref = dateOrNull(period.referenceDate)
    if (!ref || Math.abs(daysBetween(ref, end)) > 7) {
      errors.push({
        code: 'reference_date_too_far',
        message: `The accounting reference date${ref ? `, ${d(ref)},` : ''} must be within 7 days of the period end, ${d(end)}: accounts can only be made up to a date within 7 days of it (CA 2006 s390(3)).`
      })
    }
  }

  // A person's shortened or extended change: the AA01 date, and the limits of s392.
  const byNotice = origin === 'person' && (period.change === 'shortened' || period.change === 'extended')
  const notice = dateOrNull(period.noticeOn)
  if (byNotice && !notice) errors.push({ code: 'notice_missing', message: 'Enter the day the AA01 notice was given to Companies House: a shortened or extended period needs it.' })
  if (byNotice && scope === 'accounts') {
    const exception = period.limitException ?? null
    if (compareDates(end, addMonths(start, 18)) >= 0 && !(exception && OVER_18_EXCEPTIONS.has(exception))) {
      errors.push({
        code: 'over_18_months',
        message: 'A period can’t be extended beyond 18 months (CA 2006 s392(5)) unless the company is in administration: a partner can record that exception.'
      })
    }
    if (period.change === 'extended' && notice) {
      const earlier = others
        .filter((r) => ofAccount(r) && r.change === 'extended' && compareDates(r.endsOn, start) < 0 && compareDates(notice, addYears(r.endsOn, 5)) < 0)
        .sort((a, b) => compareDates(b.endsOn, a.endsOn))[0]
      if (earlier && !(exception && FIVE_YEAR_EXCEPTIONS.has(exception) && filled(period.evidence))) {
        errors.push({
          code: 'extended_within_5_years',
          message: `The period ${d(earlier.startsOn)} to ${d(earlier.endsOn)} was extended, and a period can’t be extended again within 5 years of the end of an extended one (CA 2006 s392(3)) unless a partner records an exception (aligning with a subsidiary or parent undertaking, administration, or the Secretary of State’s approval) with its evidence.`,
          periodId: earlier.id ?? null
        })
      }
    }
    if (notice) {
      // The period the notice changes, as it would be without this change.
      const changed = periodsOfAccount(inputs, { from: start, to: addMonths(start, 36) }).find((p) => compareDates(p.start, start) <= 0 && compareDates(p.end, start) >= 0)
      const deadline = changed ? accountsDueFor(changed, facts.incorporated).dueDate : null
      if (changed && deadline && compareDates(notice, deadline) > 0) {
        errors.push({
          code: 'notice_after_deadline',
          message: `The notice of ${d(notice)} came after the filing deadline of the period ${d(changed.start)} to ${d(changed.end)}, ${d(deadline)}, so it can’t change that period (CA 2006 s392(4)). If the year end was recorded wrongly, choose “The year end was recorded wrongly”; if Companies House accepted the change, use Record Companies House’s period.`
        })
      }
    }
  }

  // Warnings.
  if (period.change === 'first' && compareDates(end, addMonths(start, 6)) < 0) {
    warnings.push({
      code: 'short_first',
      message: 'A first period of 6 months or less isn’t the first period set at incorporation, which runs for more than 6 months (CA 2006 s391(5)). If it was shortened, record it as shortened with the AA01 date: a shortened period has no minimum length (s392(1)).'
    })
  }
  if (scope === 'accounts' && facts.annualVat) {
    warnings.push({
      code: 'annual_vat',
      message: 'The client is on annual VAT accounting. The VAT year stays as it is when the accounting period changes, so it may still follow the old year end: check the VAT year with HMRC.'
    })
  }
  const ch = facts.companiesHouse
  if (ch && scope === 'accounts') {
    const next = dateOrNull(ch.nextMadeUpTo)
    const last = dateOrNull(ch.lastMadeUpTo)
    const inside = (x: CivilDate | null): x is CivilDate => !!x && compareDates(x, start) >= 0 && compareDates(x, end) < 0
    if (inside(last)) {
      warnings.push({ code: 'companies_house_differs', message: `Companies House has accounts made up to ${d(last)}, inside this period. Check the period with Companies House.` })
    } else if (next && compareDates(next, end) !== 0 && (inside(next) || (last && compareDates(addDays(last, 1), start) === 0))) {
      warnings.push({
        code: 'companies_house_differs',
        message: `Companies House has the next accounts made up to ${d(next)}, not ${d(end)}. Check the period with Companies House, or use Record Companies House’s period.`
      })
    }
  }
  return { errors, warnings }
}

// ── The Companies House cross-check (07 §36.7; OD-27 (a)) ──────────────────

/** The note of a period of account Companies House holds otherwise: *Record Companies House's period* puts it right. */
export const CH_PERIOD_DIFFERS = 'ch_period_differs'

/** The note of an accounts due date Companies House gives otherwise: *Use Companies House's date* (an override) puts it right. */
export const CH_DUE_DIFFERS = 'ch_due_differs'

/**
 * Companies House's notes show only while its data was checked fewer than
 * this many days before (07 §36.7: "only when the data is under 30 days
 * old"). The same 30 days as COMPANIES_HOUSE_FRESH_DAYS in deadlines.ts,
 * which imports this file and so can't be imported by it; a test holds the
 * two together.
 */
export const CH_NOTES_FRESH_DAYS = 30

/**
 * What Companies House holds about a company's accounts, named as its fact
 * source supplies them (CompaniesHouseDeadlineFacts,
 * src/main/integrations/companies-house/facts.ts, C15.32a), each left out
 * when it gives none.
 */
export interface CompaniesHouseAccountsFacts {
  /** The period the last accounts filed cover (`accounts.last_accounts`). */
  chLastAccountsPeriod?: { startsOn: CivilDate; endsOn: CivilDate } | null
  /** The date the next accounts are to be made up to (`accounts.next_made_up_to`). */
  chAccountsNextMadeUpTo?: CivilDate | null
  /** The next accounts due date (`accounts_next_due`). */
  chAccountsNextDue?: CivilDate | null
  /**
   * The London day Companies House was checked. Given, nothing is noted
   * unless it is fewer than 30 days before `today`; left out, the facts are
   * taken as fresh, as the fact source supplies them only while they are.
   */
  checkedOn?: CivilDate | null
}

/** A period of account Companies House holds otherwise than the client's file. */
export interface ChPeriodDiffers {
  code: typeof CH_PERIOD_DIFFERS
  /** Which of Companies House's periods: the one the last accounts filed cover, or the next to be made up. */
  which: 'last' | 'next'
  /** Companies House's period, as *Record Companies House's period* prefills it (origin `companies_house`). */
  companiesHouse: { startsOn: CivilDate; endsOn: CivilDate }
  /** The period of account on the client's file it differs from, or null when the file has none by then. */
  ours: { start: CivilDate; end: CivilDate } | null
  /** What differs, and what to do, in a sentence or two. */
  message: string
}

/** An accounts due date Companies House gives otherwise than the client's file. */
export interface ChDueDiffers {
  code: typeof CH_DUE_DIFFERS
  /** The period of account the date is for: its accounts deadline's period. */
  period: { start: CivilDate; end: CivilDate }
  /** The due date on the client's file: its accounts row's when one is given, otherwise the one worked out (accountsDueFor()). */
  ours: CivilDate
  /** Companies House's date, as *Use Companies House's date* sets it (an override). */
  companiesHouse: CivilDate
  /** What differs, and what to do, in a sentence or two. */
  message: string
}

export type CompaniesHouseNote = ChPeriodDiffers | ChDueDiffers

const earlier = (a: CivilDate, b: CivilDate): CivilDate => (compareDates(a, b) <= 0 ? a : b)

const spanOf = (p: PeriodOfAccount): { start: CivilDate; end: CivilDate } => ({ start: p.start, end: p.end })

/** Of the periods that start on or before `date`, the one whose end is nearest it (the earlier on a tie), or null. */
function nearestEnd(periods: readonly PeriodOfAccount[], date: CivilDate): PeriodOfAccount | null {
  let best: { p: PeriodOfAccount; gap: number } | null = null
  for (const p of periods) {
    if (compareDates(p.start, date) > 0) continue
    const gap = Math.abs(daysBetween(p.end, date))
    if (!best || gap < best.gap) best = { p, gap }
  }
  return best?.p ?? null
}

/**
 * The client's periods of account and accounts due date as they stand,
 * compared with Companies House's (07 §36.7, *Companies House cross-check*).
 * Pure, and it only notes: nothing is applied, as the daily check may change
 * only the company status on the record (OD-27 (a)); a person acts on a note
 * with its prefilled action. Nothing is noted unless Companies House's data
 * is under 30 days old (`checkedOn`).
 *
 *   `ch_period_differs`, *Record Companies House's period* (prefilled, origin
 *   `companies_house`):
 *     - the last accounts filed: no period of account on the file ends on
 *       the day they were made up to, or the one that does starts on
 *       another day;
 *     - the next to be made up: no period of account on the file ends on
 *       Companies House's next made-up-to date, nor was made up within 7
 *       days of it as its accounting reference date (CA 2006 s390(3)). The
 *       period runs from the day after the last accounts filed, or, with
 *       none given, from the start of the period on the file whose end is
 *       nearest it (shortened or extended to it).
 *   `ch_due_differs`, *Use Companies House's date* (an override): the
 *     accounts due date of the period Companies House's next due date is for
 *     differs from it. That period is the one ending on its next made-up-to
 *     date; when the file has none (the period differs, and recording it
 *     gives its date), there is no due note; with no made-up-to date given,
 *     it is the period, ending in the 3 years before, whose due date is
 *     nearest it. The date on the file is its accounts row's, when
 *     `accountsRows` gives one for the period end (an override among them,
 *     so using Companies House's date ends the note), otherwise the one
 *     accountsDueFor() works out.
 *
 * Notes come in that order: the last period, the next, the due date.
 */
export function crossCheckCompaniesHouse(
  inputs: PeriodInputs,
  ch: CompaniesHouseAccountsFacts | null | undefined,
  today: CivilDate,
  accountsRows: ReadonlyArray<{ periodEnd: CivilDate; dueDate: CivilDate }> = []
): CompaniesHouseNote[] {
  if (!ch) return []
  if (ch.checkedOn != null) {
    const checkedOn = dateOrNull(ch.checkedOn)
    if (!checkedOn || !parseCivilDate(today) || daysBetween(checkedOn, today) >= CH_NOTES_FRESH_DAYS) return []
  }
  const l = ch.chLastAccountsPeriod
  const last = l && dateOrNull(l.startsOn) && dateOrNull(l.endsOn) && compareDates(l.startsOn, l.endsOn) <= 0 ? { startsOn: l.startsOn, endsOn: l.endsOn } : null
  const nextGiven = dateOrNull(ch.chAccountsNextMadeUpTo)
  // A next made-up-to date on or before the last accounts filed can't be the next.
  const next = nextGiven && !(last && compareDates(nextGiven, last.endsOn) <= 0) ? nextGiven : null
  const due = dateOrNull(ch.chAccountsNextDue)
  const dates = [last?.startsOn, last?.endsOn, next, due].filter((x): x is CivilDate => !!x)
  if (!dates.length) return []
  const periods = periodsOfAccount(inputs, { from: addMonths(dates.reduce(earlier), -36), to: addMonths(dates.reduce(later), 24) })
  const between = (p: PeriodOfAccount): string => `${d(p.start)} to ${d(p.end)}`
  const notes: CompaniesHouseNote[] = []

  if (last) {
    const same = periods.find((p) => p.end === last.endsOn) ?? null
    if (!same || same.start !== last.startsOn) {
      const ours = same ?? nearestEnd(periods, last.endsOn)
      notes.push({
        code: CH_PERIOD_DIFFERS,
        which: 'last',
        companiesHouse: last,
        ours: ours && spanOf(ours),
        message: `Companies House has the last accounts filed for ${d(last.startsOn)} to ${d(last.endsOn)}${ours ? `, and the client’s file has the period ${between(ours)}` : ''}. Check the period with Companies House, or use Record Companies House’s period.`
      })
    }
  }

  const madeUpTo = next ? (periods.find((p) => p.end === next || p.referenceDate === next) ?? null) : null
  if (next && !madeUpTo) {
    const ours = nearestEnd(periods, next)
    const startsOn = last ? addDays(last.endsOn, 1) : (ours?.start ?? null)
    if (startsOn && compareDates(startsOn, next) < 0) {
      notes.push({
        code: CH_PERIOD_DIFFERS,
        which: 'next',
        companiesHouse: { startsOn, endsOn: next },
        ours: ours && spanOf(ours),
        message: `Companies House has the next accounts made up to ${d(next)}${ours ? `, and the client’s file has the period ${between(ours)}` : ''}. Check the period with Companies House, or use Record Companies House’s period.`
      })
    }
  }

  if (due) {
    const onFile = new Map<CivilDate, CivilDate>()
    for (const row of accountsRows) if (dateOrNull(row.periodEnd) && dateOrNull(row.dueDate) && !onFile.has(row.periodEnd)) onFile.set(row.periodEnd, row.dueDate)
    const dueOf = (p: PeriodOfAccount): CivilDate => onFile.get(p.end) ?? accountsDueFor(p, inputs.incorporated).dueDate
    let period: PeriodOfAccount | null = madeUpTo
    if (!next) {
      let best: { p: PeriodOfAccount; gap: number } | null = null
      for (const p of periods) {
        if (compareDates(p.end, due) >= 0 || compareDates(p.end, addMonths(due, -36)) < 0) continue
        const gap = Math.abs(daysBetween(dueOf(p), due))
        if (!best || gap < best.gap) best = { p, gap }
      }
      period = best?.p ?? null
    }
    const ours = period ? dueOf(period) : null
    if (period && ours && ours !== due) {
      notes.push({
        code: CH_DUE_DIFFERS,
        period: spanOf(period),
        ours,
        companiesHouse: due,
        message: `Companies House has the accounts for the period ending ${d(period.end)} due on ${d(due)}, and the client’s file has ${d(ours)}. Check the date with Companies House, or choose Use Companies House’s date.`
      })
    }
  }
  return notes
}
