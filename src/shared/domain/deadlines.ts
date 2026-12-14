/**
 * UK statutory deadlines, worked out from a client's period ends: pure
 * functions both processes use (the main process stores the deadlines; the
 * screens explain them). Owned by the compliance domain.
 *
 * Dates are civil dates ('YYYY-MM-DD') throughout, never Date objects, so
 * no time zone or clock change can move a deadline by a day. Every rule is
 * unit-tested (tests/shared/compliance/deadlines.test.ts), and every
 * deadline carries the sentence that explains it (its basis) and the rule
 * that made it, so a change in the law is a change here and a recheck,
 * never a hunt through the data.
 *
 *   periodsOfAccount(inputs, range)            (accounting-periods.ts) the periods of account, from the recorded periods
 *                                               (accountingPeriods), the accounts on file (accountsOnFile), the year end
 *                                               and incorporation; a recorded period's accounts by accountsDueFor(), its
 *                                               CT periods by corporationTaxPeriods() and their CT600s by ct600DueFor()
 *   accountsDue(periodEnd, { incorporated })   9 months (corresponding date); first accounts longer than 12 months: the later of
 *                                               9 months from the first anniversary of incorporation and 3 months (s442(3))
 *   ct600Due(periodEnd)                         12 months (a CT period that is a whole period of account of 12 months or
 *                                               less; a longer one's, or one with HMRC's notice to file recorded, by FA
 *                                               1998 Sch 18 para 14(1), ct600DueFor())
 *   ctPaymentDue(periodEnd)                     9 months and 1 day
 *   vatReturnDue(periodEnd)                     1 month and 7 days
 *   confirmationStatementDue(confirmationDate)  14 days
 *   nextConfirmationDate(lastMadeUpTo)          the end of the 12 months starting the day after it (CA 2006 s853A)
 *   confirmationMadeUpTo(sources, today)        the last made-up-to date (csMadeUpTo): the later of Companies House's while fresh and
 *                                               the latest filed statement's, then the workbook's
 *   selfAssessmentDue(taxYear)                  31 January after the tax year
 *   p11dDue(taxYear)                            6 July after the tax year
 *   payrollYearEndDue(taxYear)                  19 April after the tax year
 *   redeclarationCycles(dutiesStart, …)         within 5 months of each third anniversary
 *
 *   deadlineOccurrences(facts, range)           every deadline a client's services and registers give, with its basis
 *                                               and the day its period opens (opensOn, worked out, never stored);
 *                                               VAT from HMRC's periods up to HMRC's horizon, the rules beyond it;
 *                                               Income Tax's quarterly updates from HMRC's quarter slots up to its
 *                                               horizon, and the MTD tax return from HMRC for MTD years; nothing
 *                                               opening after the business stopped (stopsOn, 07 §36.5)
 *   tradingStopOffers(facts, occurrences)       the VAT, PAYE, CIS and MTD occurrences a trading stop offers to stop
 *   itsaQuarterSlots(obligations)               HMRC's Income Tax quarterly obligations, one slot per quarter combining
 *                                               the client's businesses
 *   hmrcOutsideService(facts)                   HMRC's VAT periods the VAT service's dates refuse, each marked before or after it
 *   inferVatCadence(obligations)                the VAT periods HMRC's obligations show: a stagger, monthly, annual,
 *                                               irregular, or null when they can't tell
 *   yearEndInUse(facts)                         the year end the rules use: the record's, or for a client on the Companies House
 *                                               register with none, the accounting reference date; with the services it unblocks
 *   deadlinePlanProblems(facts)                 what's missing before a service's deadlines can be worked out, and VAT
 *                                               evidence (a VAT number or VAT history) with no VAT service
 *   filingOpensOn(kind, periodEnd)              the first day it can be filed: the day after the period ends for accounts,
 *                                               CT600, VAT, SA100, SA800, SA900 and P11D; null for kinds that can be done early
 *   earlyFiling(kind, periodEnd, filedOn, today) why it can't be filed on that day yet, or null (the filing guard)
 *   nearDuplicate(candidate, stored)            the stored deadline of the same kind a new one added by hand nearly repeats
 *                                               (period end within 10 days), which needs a confirmation (07 §36.6)
 */
import type { ClientType, FilingRoute, PayrollStatus, SaStatus, VatStagger } from '../contracts/clients'
import { accountsDueFor, corporationTaxPeriods, ct600DueFor, periodsOfAccount, type AccountsDue, type Ct600Due, type CtPeriod, type PeriodInputs, type PeriodOfAccount, type RecordedPeriod } from './accounting-periods'
import { addDays, addMonths, civilDate, compareDates, daysBetween, daysInMonth, endOfMonth, formatCivilDate, isLeapYear, MONTHS_LONG, parseCivilDate, startOfMonth, type CivilDate } from './dates'

/**
 * Bumped whenever a rule changes, and stored with each deadline it made.
 * 2026.11: confirmation statements from the last made-up-to date, and the
 * accounts' cross-check against Companies House (P7.7).
 * 2026.12: HMRC's VAT periods (`vat.hmrc`) up to HMRC's horizon, and the
 * rules' projection beyond it (07 §27.1, P8.54). Income Tax's quarter slots
 * (`mtd.hmrc`) and MTD tax return (`sa.hmrc`) joined it (P8.80); they change
 * no rule-made row of a client HMRC doesn't feed for Income Tax. Companies
 * House's accounting reference date as the year end of a client on the
 * register with none on its record (C6.8a) changes no row a recorded year
 * end made, so it needs no bump.
 * 2026.13: periods of account from anchors, not the year end alone
 * (07 §36.7, C15.6, DC-17): a period ends on each accounts row on file
 * (`accountsOnFile`); after the last, the period runs to the next year end,
 * taken as shortened (`period_change_assumed`) when the year end changed;
 * Corporation Tax splits any period of account over 12 months.
 * 2026.14: first accounts over 12 months are due 9 months from the first
 * anniversary of incorporation, not 21 months from incorporation, when that
 * is later than 3 months after the period end (CA 2006 s442(3), OD-54,
 * C15.7). It differs only for an incorporation on 28 February, where the
 * anniversary is a month end and the incorporation is not, or the reverse.
 * 2026.15: deadlines from the recorded accounting periods (07 §36.7, C15.26,
 * OD-54): a recorded period of account is kept exactly, its accounts due in
 * the order s442(3) or s442(2), from the reference date within 7 days
 * (s390(3)), then a shortened period's notice (s442(4)); a recorded
 * Corporation Tax period replaces the ones it covers; and every CT600 is
 * due on the latest of the limbs of FA 1998 Sch 18 para 14(1)(a) to (c), so
 * the first CT600 of a period of account over 12 months is due 12 months
 * after the period of account ends (a 13-month first period's moves from
 * 12 months after its first twelve months, 1 Jun 2027, to 30 Jun 2027).
 * With no recorded period, only those CT600s change.
 * 2026.16: a CT600 is never due before 3 months after the day HMRC's notice
 * to file was served, when that day is recorded on the accounting period
 * (FA 1998 Sch 18 para 14(1)(d); OD-54, row 12 as corrected; P7.46c). With
 * no notice recorded, no date changes.
 */
export const DEADLINE_RULES_VERSION = '2026.16'

// ── Kinds of deadline ───────────────────────────────────────────────────────

export const DEADLINE_KINDS = [
  'accounts',
  'ct600',
  'ct_payment',
  'confirmation_statement',
  'vat_return',
  'self_assessment',
  'partnership_return',
  'trust_return',
  'payroll_year_end',
  'p11d',
  'cis_return',
  'mtd_update',
  'pension_redeclaration',
  'other'
] as const
export type DeadlineKind = (typeof DEADLINE_KINDS)[number]

export type DeadlineAuthority = 'Companies House' | 'HMRC' | 'The Pensions Regulator' | 'Charity Commission' | 'Other'

/** Returns HMRC receives, for the submissions log. */
export const HMRC_SUBMISSION_KINDS = ['ct600', 'vat_return', 'self_assessment', 'partnership_return', 'trust_return', 'payroll_year_end', 'p11d', 'cis_return', 'mtd_update', 'other'] as const
export type HmrcSubmissionKind = (typeof HMRC_SUBMISSION_KINDS)[number]

export const HMRC_SUBMISSION_LABELS: Record<HmrcSubmissionKind, string> = {
  ct600: 'Corporation Tax return (CT600)',
  vat_return: 'VAT return',
  self_assessment: 'Self Assessment return (SA100)',
  partnership_return: 'Partnership return (SA800)',
  trust_return: 'Trust and estate return (SA900)',
  payroll_year_end: 'Payroll year end (final FPS or EPS)',
  p11d: 'P11D and P11D(b)',
  cis_return: 'CIS monthly return (CIS300)',
  mtd_update: 'MTD quarterly update',
  other: 'Another return'
}

/** Whether a kind of submission is for a tax year ('2025-26') rather than a period ending on a date. */
export const SUBMISSION_BY_TAX_YEAR: ReadonlySet<HmrcSubmissionKind> = new Set<HmrcSubmissionKind>(['self_assessment', 'partnership_return', 'trust_return', 'payroll_year_end', 'p11d'])

export interface DeadlineKindInfo {
  /** 'Annual accounts'. */
  label: string
  /** For a chip: 'Accounts'. */
  short: string
  authority: DeadlineAuthority
  /** A payment, not a return: it is marked paid rather than filed. */
  payment: boolean
  /** The submission logged in the HMRC log when it is filed, or null (not an HMRC return). */
  submission: HmrcSubmissionKind | null
}

/** The refusal when a deadline's due date is moved without a reason: main and the editor share it (P2.25). */
export const DUE_DATE_WHY_MISSING = 'Say why the due date is different.'

export const DEADLINE_KIND_INFO: Record<DeadlineKind, DeadlineKindInfo> = {
  accounts: { label: 'Annual accounts', short: 'Accounts', authority: 'Companies House', payment: false, submission: null },
  ct600: { label: 'Corporation Tax return', short: 'CT600', authority: 'HMRC', payment: false, submission: 'ct600' },
  ct_payment: { label: 'Corporation Tax payment', short: 'CT payment', authority: 'HMRC', payment: true, submission: null },
  confirmation_statement: { label: 'Confirmation statement', short: 'Confirmation statement', authority: 'Companies House', payment: false, submission: null },
  vat_return: { label: 'VAT return', short: 'VAT', authority: 'HMRC', payment: false, submission: 'vat_return' },
  self_assessment: { label: 'Self Assessment return', short: 'Self Assessment', authority: 'HMRC', payment: false, submission: 'self_assessment' },
  partnership_return: { label: 'Partnership return', short: 'Partnership return', authority: 'HMRC', payment: false, submission: 'partnership_return' },
  trust_return: { label: 'Trust and estate return', short: 'Trust return', authority: 'HMRC', payment: false, submission: 'trust_return' },
  payroll_year_end: { label: 'Payroll year end', short: 'Payroll year end', authority: 'HMRC', payment: false, submission: 'payroll_year_end' },
  p11d: { label: 'P11D and P11D(b)', short: 'P11D', authority: 'HMRC', payment: false, submission: 'p11d' },
  cis_return: { label: 'CIS monthly return', short: 'CIS', authority: 'HMRC', payment: false, submission: 'cis_return' },
  mtd_update: { label: 'MTD quarterly update', short: 'MTD update', authority: 'HMRC', payment: false, submission: 'mtd_update' },
  pension_redeclaration: { label: 'Auto-enrolment re-declaration', short: 'Re-declaration', authority: 'The Pensions Regulator', payment: false, submission: null },
  other: { label: 'Other deadline', short: 'Other', authority: 'Other', payment: false, submission: null }
}

export function isDeadlineKind(value: unknown): value is DeadlineKind {
  return typeof value === 'string' && (DEADLINE_KINDS as readonly string[]).includes(value)
}

export const deadlineKindLabel = (kind: DeadlineKind): string => DEADLINE_KIND_INFO[kind].label

/** 'filed', or 'paid' for a payment. */
export const doneWord = (kind: DeadlineKind): 'filed' | 'paid' => (DEADLINE_KIND_INFO[kind].payment ? 'paid' : 'filed')

// ── Small date rules ────────────────────────────────────────────────────────

const d = (date: CivilDate): string => formatCivilDate(date)

/** A day and month in a given year; 29 February is the 28th in other years. */
export function dayInYear(year: number, month: number, day: number): CivilDate {
  const clamped = month === 2 && day === 29 && !isLeapYear(year) ? 28 : Math.min(day, daysInMonth(year, month))
  return civilDate(year, month, clamped)
}

/** Calendar months on, with a month end landing on a month end (the Companies Act "corresponding date"). */
const monthsOn = (date: CivilDate, months: number): CivilDate => addMonths(date, months, { monthEnd: 'keep' })

const later = (a: CivilDate, b: CivilDate): CivilDate => (compareDates(a, b) >= 0 ? a : b)

const TAX_YEAR = /^(\d{4})-(\d{2})$/

/** '2025-26' → 2026 (the year the tax year ends in), or null for anything else. */
export function taxYearEndYear(taxYear: string | null | undefined): number | null {
  const m = TAX_YEAR.exec(taxYear ?? '')
  if (!m) return null
  const start = Number(m[1])
  return (start + 1) % 100 === Number(m[2]) ? start + 1 : null
}

/** '2025-26' → '2026-04-05'. */
export function taxYearEnd(taxYear: string): CivilDate | null {
  const y = taxYearEndYear(taxYear)
  return y === null ? null : civilDate(y, 4, 5)
}

/** '2025-26' → '2025-04-06'. */
export function taxYearStart(taxYear: string): CivilDate | null {
  const y = taxYearEndYear(taxYear)
  return y === null ? null : civilDate(y - 1, 4, 6)
}

/** The tax year that ends in `year`: 2026 → '2025-26'. */
export function taxYearEndingIn(year: number): string {
  return `${year - 1}-${String(year % 100).padStart(2, '0')}`
}

/** The tax year a date falls in (from 6 April): '2026-10-20' → '2026-27'. */
export function taxYearOf(date: CivilDate): string {
  const p = parseCivilDate(date)
  if (!p) throw new RangeError(`“${date}” isn’t a date.`)
  const start = p.month > 4 || (p.month === 4 && p.day >= 6) ? p.year : p.year - 1
  return taxYearEndingIn(start + 1)
}

// ── Statutory rules ─────────────────────────────────────────────────────────

/**
 * Private company and LLP accounts to Companies House (Companies Act 2006
 * s442(2)): 9 months after the accounting reference date, to the
 * corresponding date (s443). First accounts covering more than 12 months,
 * whether set at incorporation, extended or shortened (s442(3)): the later
 * of 9 months from the first anniversary of incorporation and 3 months
 * after the period end. The 9 months run from the anniversary itself, so an
 * anniversary on a month end ends on a month end: incorporated 28 Feb 2024,
 * the anniversary 28 Feb 2025 gives 30 Nov 2025; incorporated 28 Feb 2023,
 * the anniversary 28 Feb 2024 gives 28 Nov 2024. A 29 February
 * incorporation's anniversary is 28 February.
 */
export function accountsDue(periodEnd: CivilDate, options: { incorporated?: CivilDate | null } = {}): CivilDate {
  const inc = options.incorporated ?? null
  if (inc && isLongFirstPeriod(periodEnd, inc)) return later(monthsOn(firstAnniversary(inc), 9), monthsOn(periodEnd, 3))
  return monthsOn(periodEnd, 9)
}

/** The first anniversary of incorporation: the same day a year on, 29 February falling on the 28th. */
function firstAnniversary(incorporated: CivilDate): CivilDate {
  return addMonths(incorporated, 12)
}

/** A charity's annual return and accounts to the Charity Commission: 10 months after the year end. */
export function charityAccountsDue(periodEnd: CivilDate): CivilDate {
  return monthsOn(periodEnd, 10)
}

/**
 * True when the period ending on `periodEnd` is a company's first: a first
 * accounting reference period runs from incorporation for more than six
 * months, so it ends on the first year end more than six months after it.
 */
export function isFirstPeriod(periodEnd: CivilDate, incorporated: CivilDate): boolean {
  const sixMonths = addMonths(incorporated, 6)
  return compareDates(periodEnd, sixMonths) > 0 && compareDates(addMonths(periodEnd, -12), sixMonths) <= 0
}

/** A first period of more than twelve months (filed later, and split in two for Corporation Tax). */
export function isLongFirstPeriod(periodEnd: CivilDate, incorporated: CivilDate): boolean {
  return isFirstPeriod(periodEnd, incorporated) && compareDates(periodEnd, addMonths(incorporated, 12)) >= 0
}

/** A year end too soon after incorporation to end an accounting period (within six months of it, or before it). */
export function beforeFirstPeriod(periodEnd: CivilDate, incorporated: CivilDate | null): boolean {
  return !!incorporated && compareDates(periodEnd, addMonths(incorporated, 6)) <= 0
}

/** CT600: 12 months after the end of the accounting period. */
export function ct600Due(periodEnd: CivilDate): CivilDate {
  return monthsOn(periodEnd, 12)
}

/**
 * Corporation Tax for a company not paying by quarterly instalments: 9
 * months and 1 day after the period end (30 June → 1 April, 31 March → 1 January).
 */
export function ctPaymentDue(periodEnd: CivilDate): CivilDate {
  return addDays(monthsOn(periodEnd, 9), 1)
}

/**
 * VAT return and payment: 1 calendar month and 7 days after the period end;
 * a month-end period runs to the 7th of the second month after (30 April → 7 June).
 */
export function vatReturnDue(periodEnd: CivilDate): CivilDate {
  return addDays(monthsOn(periodEnd, 1), 7)
}

/** VAT annual accounting: the return 2 months after the end of the VAT year. */
export function vatAnnualReturnDue(periodEnd: CivilDate): CivilDate {
  return monthsOn(periodEnd, 2)
}

/** Confirmation statement: within 14 days after the confirmation date. */
export function confirmationStatementDue(confirmationDate: CivilDate): CivilDate {
  return addDays(confirmationDate, 14)
}

/**
 * The confirmation date that follows a statement made up to `lastMadeUpTo`:
 * the last day of the review period, the 12 months beginning with the day
 * after it (CA 2006 s853A(3)(b)). 1 Nov 2026 gives 1 Nov 2027; 28 Feb 2027
 * gives 29 Feb 2028; 28 Feb 2028 gives 28 Feb 2029.
 */
export function nextConfirmationDate(lastMadeUpTo: CivilDate): CivilDate {
  const start = parseCivilDate(addDays(lastMadeUpTo, 1))!
  // Twelve months beginning with `start` end the day before the same day a year on, or on that month's last day when it has no such day.
  return start.day > daysInMonth(start.year + 1, start.month) ? civilDate(start.year + 1, start.month, daysInMonth(start.year + 1, start.month)) : addDays(civilDate(start.year + 1, start.month, start.day), -1)
}

/**
 * Companies House's data is used by the rules while it was checked fewer
 * than this many days ago (07 §36.7: its notes show "only when the data is
 * under 30 days old"); older, it is left out, as if there were none.
 */
export const COMPANIES_HOUSE_FRESH_DAYS = 30

/** Whether Companies House's data, checked on `checkedOn` (a London day), is fresh enough for the rules on `today`. */
export function companiesHouseFresh(checkedOn: CivilDate, today: CivilDate): boolean {
  return daysBetween(checkedOn, today) < COMPANIES_HOUSE_FRESH_DAYS
}

/** Where the last made-up-to date of a confirmation statement can come from. */
export interface MadeUpToSources {
  /** Companies House's `cs_last_made_up_to`, with the day the daily check last read it (`checked_at`, in London). */
  companiesHouse?: { madeUpTo: CivilDate | null; checkedOn: CivilDate } | null
  /**
   * The period end of the client's latest confirmation statement marked
   * filed: the date it was made up to, recorded when it was marked filed
   * (C15.5c), so a statement filed early moves the cycle before Companies
   * House's data shows it.
   */
  filed?: CivilDate | null
  /** The workbook's `LAST_STATEMENT_DATE`. */
  workbook?: CivilDate | null
}

/**
 * The date the last confirmation statement was made up to, which the rules
 * take as `DeadlineFacts.csMadeUpTo`, in the order of 07 §24 item 7: the
 * later of Companies House's `cs_last_made_up_to`, while its data is fresh,
 * and the latest filed statement's period end; then the workbook's
 * `LAST_STATEMENT_DATE`; then none, so that the rules use the anniversary
 * of incorporation. A date that isn't a date, or is after `today`, can't be
 * the last one and is passed over.
 */
export function confirmationMadeUpTo(sources: MadeUpToSources, today: CivilDate): CivilDate | null {
  const usable = (date: CivilDate | null | undefined): date is CivilDate => !!date && parseCivilDate(date) !== null && compareDates(date, today) <= 0
  const ch = sources.companiesHouse
  const register = ch && usable(ch.madeUpTo) && parseCivilDate(ch.checkedOn) && companiesHouseFresh(ch.checkedOn, today) ? ch.madeUpTo : null
  const filed = usable(sources.filed) ? sources.filed : null
  if (register !== null && filed !== null) return compareDates(register, filed) >= 0 ? register : filed
  if (register !== null || filed !== null) return register ?? filed
  if (usable(sources.workbook)) return sources.workbook
  return null
}

/** Self Assessment (and the partnership and trust returns) online: 31 January after the tax year. */
export function selfAssessmentDue(taxYear: string): CivilDate | null {
  const y = taxYearEndYear(taxYear)
  return y === null ? null : civilDate(y + 1, 1, 31)
}

/** P11D and P11D(b): 6 July after the tax year. */
export function p11dDue(taxYear: string): CivilDate | null {
  const y = taxYearEndYear(taxYear)
  return y === null ? null : civilDate(y, 7, 6)
}

/** The payroll year end: a final FPS, or an EPS, by 19 April after the tax year. */
export function payrollYearEndDue(taxYear: string): CivilDate | null {
  const y = taxYearEndYear(taxYear)
  return y === null ? null : civilDate(y, 4, 19)
}

/** CIS monthly return: by the 19th, for the tax month ending on the 5th. */
export function cisReturnDue(taxMonthEnd: CivilDate): CivilDate {
  return addDays(taxMonthEnd, 14)
}

/**
 * MTD for Income Tax quarterly update: by the 7th of the month after the
 * quarter's last full month (5 July → 7 August). Only for the standard
 * quarters ending on the 5th: never given a calendar-quarter end, for which
 * it would give 7 July for 30 June while HMRC keeps 7 August (KB §F3); a
 * calendar quarter's due date is always HMRC's (itsaQuarterSlots()).
 */
export function mtdUpdateDue(quarterEnd: CivilDate): CivilDate {
  const p = parseCivilDate(quarterEnd)
  if (!p) throw new RangeError(`“${quarterEnd}” isn’t a date.`)
  return addDays(endOfMonth(civilDate(p.year, p.month, 1)), 7)
}

export interface RedeclarationCycle {
  /** 1 for the third anniversary, 2 for the sixth… */
  cycle: number
  /** The re-enrolment date: every third anniversary of the duties start date. */
  anniversary: CivilDate
  /** The last day of the five months starting with the anniversary. */
  deadline: CivilDate
}

/**
 * Auto-enrolment re-declaration (The Pensions Regulator): within five
 * months starting with the third anniversary of the duties start date,
 * then every three years. Assumes each re-enrolment used the anniversary,
 * as the Regulator recommends; the basis says so.
 */
export function redeclarationCycle(dutiesStart: CivilDate, cycle: number): RedeclarationCycle {
  const anniversary = addMonths(dutiesStart, 36 * cycle)
  return { cycle, anniversary, deadline: addDays(addMonths(anniversary, 5), -1) }
}

// ── What a client's facts give ──────────────────────────────────────────────

export interface DeadlineFacts {
  type: ClientType
  yearEnd: { month: number; day: number } | null
  incorporationDate: CivilDate | null
  companyNumber: string | null
  vatStagger: VatStagger | null
  /** Running services (inactive ones left out). */
  services: ReadonlyArray<{ service: string; startsOn: CivilDate | null; endsOn: CivilDate | null }>
  payrollSchemes: ReadonlyArray<{ id: number; payeReference: string; status: PayrollStatus; cisContractor: boolean }>
  pensions: ReadonlyArray<{ id: number; provider: string | null; letterCode: string | null; dutiesStartDate: CivilDate | null; declarationDate: CivilDate | null }>
  sa: { status: SaStatus; filingRoutes: readonly FilingRoute[] } | null
  /**
   * The VAT number on the client's record, and whether a VAT return is on
   * file for it (open or filed, whoever made it; one marked not needed is
   * not history). Evidence of VAT work only, never a deadline: with no
   * running `vat` service they give the plan problem
   * VAT_EVIDENCE_WITHOUT_SERVICE (07 §24 item 4, DC-3). Left out, neither is
   * known.
   */
  vatNumber?: string | null
  hasVatHistory?: boolean
  /**
   * The date the last confirmation statement was made up to, filled in the
   * order of `confirmationMadeUpTo()`. When set, each statement is made up
   * to the end of the review period after the one before
   * (`nextConfirmationDate()`), starting from it; left out or null, they
   * fall on the anniversaries of incorporation.
   */
  csMadeUpTo?: CivilDate | null
  /**
   * The period ends of the client's accounts rows that have ended and are
   * filed, or were made by the rules and not retired: the anchors a period
   * of account ends on (periodsOfAccount(), 07 §36.7). Left out or empty,
   * the periods follow the year end alone.
   */
  accountsOnFile?: readonly CivilDate[]
  /**
   * The accounting periods recorded for the client (`accounting_periods`,
   * 07 §36.7): periods of account (scope `accounts`) and Corporation Tax
   * periods (scope `ct`) a person, Companies House or a stop fixed, each
   * kept exactly. The year end is the pattern after the last of them. Left
   * out or empty, the periods follow the anchors and the year end.
   */
  accountingPeriods?: readonly RecordedPeriod[]
  /**
   * Companies House's next accounts due date (`accounts_next_due`), given
   * only while its data is fresh (`companiesHouseFresh()`). A cross-check:
   * the accounts deadline it is about says so when the rules give another
   * date, and the rules' date stands (OD-27 (a)).
   */
  chAccountsNextDue?: CivilDate | null
  /**
   * Companies House's accounting reference date (a day and month, as a year
   * end is held), given only while its data is fresh. The year end for a
   * client on the register whose record has none (`yearEndInUse()`, 07 §24
   * item 8, C6.8a); a recorded year end always wins.
   */
  chAccountingReferenceDate?: { month: number; day: number } | null
  /**
   * What HMRC returned for the client, per service (07 §27.1, "What the
   * engine is given"): facts only, with no timestamps and no period keys, so
   * the same answer from HMRC always gives the same deadlines. Left out or
   * null, the rules alone are used.
   */
  hmrc?: HmrcDeadlineFacts | null
  /**
   * The day the business ceased to exist (`clients.ceased_on`, 07 §36.5):
   * struck off or dissolved, or an unincorporated business's final
   * cessation. Nothing whose period opens (`opensOn`) after it is made, for
   * any kind, and the cycle containing it carries STOPPED_NOTE; HMRC's own
   * periods (`*.hmrc`) follow HMRC (§36.8). Left out or null, nothing stops.
   */
  stopsOn?: CivilDate | null
  /**
   * The day trading stopped while the company is still on the register
   * (`clients.trading_ceased_on`, 07 §36.5). It stops nothing by itself:
   * tradingStopOffers() names the VAT, PAYE, CIS and MTD occurrences a
   * person is offered to stop; accounts, confirmation statements and Self
   * Assessment are never stopped by it, and the accounts and confirmation
   * statements carry tradingStoppedNote() until `stopsOn` is recorded.
   */
  tradingStoppedOn?: CivilDate | null
}

// ── HMRC's facts (07 §27.1, §27.3, §27.4) ───────────────────────────────────

/**
 * Where a feed from HMRC stands. `stopped` is a feed that is no longer
 * updated (the setting off, the environment switched, authorisation lost,
 * the VRN changed): its last accepted obligations are still given, frozen
 * (OD-48), and the rules project only beyond its last period end.
 */
export const HMRC_FEED_STATES = ['ok', 'stale', 'stopped', 'not_authorised', 'insolvent', 'not_found', 'not_enrolled', 'no_obligations'] as const
export type HmrcFeedState = (typeof HMRC_FEED_STATES)[number]

/**
 * One obligation as HMRC returned it, without its period key. `marker`
 * carries the two keys that mean something: `final` for `9999` (ceasing to
 * trade: a real final return, which ends the projection) and `outside` for
 * `0000` (transactions outside a period: stored by the sync, never a
 * deadline).
 */
export interface HmrcObligation {
  start: CivilDate
  end: CivilDate
  due: CivilDate
  status: 'open' | 'fulfilled'
  /** The day HMRC received the return, when fulfilled. */
  received: CivilDate | null
  marker?: 'final' | 'outside' | null
  /**
   * The London day HMRC stopped listing it inside a window fetched in full
   * (`gone_since`), or null while HMRC lists it. Only the feed's `gone`
   * list carries a day; `obligations` holds the ones HMRC lists (07 §27.4,
   * *HMRC stops listing an obligation*; P8.59d).
   */
  goneSince?: CivilDate | null
}

export interface HmrcFeed {
  state: HmrcFeedState
  /** The window fetched in full in one accepted run; null means never remove anything for lack of an obligation. */
  complete: DateRange | null
  obligations: readonly HmrcObligation[]
  /**
   * The obligations HMRC listed before and no longer lists, each with its
   * `goneSince`: never a deadline and never in `obligations`; only so a flag
   * can name the day (07 §27.4: "(since 8 Nov)"). Left out, none are known.
   */
  gone?: readonly HmrcObligation[]
  /**
   * The London day of the client's last good sync: a day, not a timestamp,
   * so the facts stay pure. A frozen feed's open rows name it in their basis
   * (07 §27.1, *When the feed stops*). Left out or null, they say only that
   * HMRC's record is no longer updated (P8.59b supplies it).
   */
  asAt?: CivilDate | null
}

/**
 * HMRC's Making Tax Digital for Income Tax status for a tax year (07 §27.3),
 * keyed as `itsa_status` keeps it. MTD Mandated and MTD Voluntary mean HMRC
 * expects quarterly updates and the MTD tax return that year; the rest mean
 * neither.
 */
export const ITSA_YEAR_STATUSES = ['mtd_mandated', 'mtd_voluntary', 'annual', 'mtd_exempt', 'digitally_exempt', 'dormant', 'no_status'] as const
export type ItsaYearStatus = (typeof ITSA_YEAR_STATUSES)[number]
/** The statuses under which HMRC expects quarterly updates and the MTD tax return. */
export const ITSA_MTD_STATUSES: ReadonlySet<ItsaYearStatus> = new Set<ItsaYearStatus>(['mtd_mandated', 'mtd_voluntary'])

/** One Income Tax obligation as HMRC returned it: a quarterly update for one business, or the year's tax return. */
export interface HmrcItsaObligation extends HmrcObligation {
  kind: 'quarterly' | 'tax_return'
  /** The tax year, '2026-27'. */
  taxYear: string
  /** HMRC's businessId for a quarterly update; null for the tax return. */
  business: string | null
}

/** HMRC's Income Tax feed for a client (07 §27.3, §27.4): the obligations, the status per tax year and the agent type. */
export interface HmrcItsaFeed extends Omit<HmrcFeed, 'obligations' | 'gone'> {
  obligations: readonly HmrcItsaObligation[]
  /** As HmrcFeed's: the Income Tax obligations HMRC no longer lists, each with its `goneSince`. */
  gone?: readonly HmrcItsaObligation[]
  /** HMRC's status for each tax year it gave one; a year left out is one HMRC has said nothing about. */
  statuses: ReadonlyArray<{ taxYear: string; status: ItsaYearStatus }>
  /** The practice's authorisation: a supporting agent's Self Assessment return is filed by the client's main agent. */
  agentType: 'main' | 'supporting'
}

/** HMRC's feeds by service. */
export interface HmrcDeadlineFacts {
  vat?: HmrcFeed | null
  itsa?: HmrcItsaFeed | null
}

export interface DeadlineOccurrence {
  kind: DeadlineKind
  /** The period it is for: a year end, quarter end, the tax year's end (5 April), a confirmation date, a re-enrolment date. */
  periodEnd: CivilDate
  periodStart: CivilDate | null
  taxYear: string | null
  /** The register row it comes from ('pension:3', 'payroll:2'), or ''. */
  source: string
  dueDate: CivilDate
  /**
   * The day its period opens: worked out from the facts, never stored.
   * Accounts, CT600 and CT payment: the start of the period of account
   * (incorporation for a first period; both Corporation Tax periods of a
   * long first period use it). Confirmation statement: the day after the
   * previous made-up-to date (incorporation for the first). SA100, SA800,
   * SA900, P11D and payroll year end: 6 April, the start of the tax year.
   * Re-declaration: the re-enrolment date. VAT, CIS and MTD: their period's
   * first day.
   */
  opensOn: CivilDate
  /** Why it is due then, in a sentence. */
  basis: string
  /** The rule that made it, with the rules' version. */
  rule: string
  /** Already done, as a register records (a re-declaration made). */
  doneOn?: CivilDate
}

export interface DateRange {
  from: CivilDate
  to: CivilDate
}

/** Where the missing fact is put right. */
export type PlanFix = 'record' | 'registers' | 'services'

export interface PlanProblem {
  /** The service, or the register, the deadlines would come from. */
  service: string
  kind: DeadlineKind
  /** What is missing, in a sentence a person can act on. */
  need: string
  fix: PlanFix
}

const inRange = (date: CivilDate, r: DateRange): boolean => compareDates(date, r.from) >= 0 && compareDates(date, r.to) <= 0

const yearOf = (date: CivilDate): number => Number(date.slice(0, 4))

const AT_COMPANIES_HOUSE = (f: DeadlineFacts): boolean => f.type === 'company' || f.type === 'llp' || (f.type === 'charity' && !!f.companyNumber)

const PAYS_CORPORATION_TAX = (f: DeadlineFacts): boolean => f.type === 'company' || f.type === 'charity'

/** The year end the rules use, where it came from, and the running services it lets them work out. */
export interface YearEndInUse {
  yearEnd: { month: number; day: number }
  from: 'record' | 'companies_house'
  /** The running services that need a year end: accounts, Corporation Tax, and VAT on the annual stagger. */
  unblocks: string[]
}

/** A day and month a year end can be (29 February allowed). */
const isYearEnd = (v: { month: number; day: number } | null | undefined): v is { month: number; day: number } =>
  !!v && Number.isInteger(v.month) && Number.isInteger(v.day) && v.month >= 1 && v.month <= 12 && v.day >= 1 && v.day <= (v.month === 2 ? 29 : daysInMonth(2001, v.month))

/**
 * The year end the rules use (07 §24 item 8, DC-13): the one on the client's
 * record, which always wins; otherwise, for a client on the Companies House
 * register (a company, an LLP or a charitable company), the accounting
 * reference date Companies House holds (C6.8a). Null when there is neither,
 * and the "cannot work out" notes stand. `unblocks` names the running
 * services that need it.
 */
export function yearEndInUse(f: DeadlineFacts): YearEndInUse | null {
  const ard = f.chAccountingReferenceDate
  const yearEnd = f.yearEnd ?? (AT_COMPANIES_HOUSE(f) && isYearEnd(ard) ? { month: ard.month, day: ard.day } : null)
  if (!yearEnd) return null
  const unblocks: string[] = []
  if (serviceOf(f, 'accounts') && (AT_COMPANIES_HOUSE(f) || f.type === 'charity')) unblocks.push('accounts')
  if (serviceOf(f, 'ct600') && PAYS_CORPORATION_TAX(f)) unblocks.push('ct600')
  if (serviceOf(f, 'vat') && f.vatStagger === 'annual') unblocks.push('vat')
  return { yearEnd, from: f.yearEnd ? 'record' : 'companies_house', unblocks }
}

/** The facts with the year end the rules use in place (yearEndInUse()). */
function withYearEndInUse(f: DeadlineFacts): DeadlineFacts {
  if (f.yearEnd) return f
  const inUse = yearEndInUse(f)
  return inUse ? { ...f, yearEnd: inUse.yearEnd } : f
}

/** What a deadline worked out from Companies House's accounting reference date says, after its basis. */
const fromReferenceDate = (y: { month: number; day: number }): string =>
  `; the year end is Companies House’s accounting reference date (${y.day} ${MONTHS_LONG[y.month - 1]}), as the client’s record has none: add the year end to the record`

/** The rules whose deadlines follow the year end. */
const FOLLOWS_YEAR_END = (o: DeadlineOccurrence): boolean => o.kind === 'accounts' || o.kind === 'ct600' || o.kind === 'ct_payment' || o.rule.startsWith('vat.annual.')

type Service = DeadlineFacts['services'][number]

/** Running services by key; a service that can repeat ('other') isn't one deadlines come from. */
function serviceOf(f: DeadlineFacts, key: string): Service | null {
  return f.services.find((s) => s.service === key) ?? null
}

/** A period belongs to the service when it ends before the service did, and is due once it had started. */
function withinService(s: Service | null, periodEnd: CivilDate, dueDate: CivilDate): boolean {
  if (!s) return true
  if (s.endsOn && compareDates(periodEnd, s.endsOn) > 0) return false
  if (s.startsOn && compareDates(dueDate, s.startsOn) < 0) return false
  return true
}

/** The day after the year end a year before `end` (29 February kept to the 28th in other years). */
function dayAfterPreviousYearEnd(end: CivilDate, yearEnd: { month: number; day: number }): CivilDate {
  return addDays(dayInYear(yearOf(end) - 1, yearEnd.month, yearEnd.day), 1)
}

/**
 * What the period generator is given: the recorded periods
 * (`accountingPeriods`), the accounts on file (`accountsOnFile`) and the
 * year end in use, which the caller has checked is there.
 */
function periodInputs(f: DeadlineFacts): PeriodInputs {
  return { yearEnd: f.yearEnd!, incorporated: f.incorporationDate, recorded: f.accountingPeriods ?? [], anchors: f.accountsOnFile ?? [] }
}

/** The periods of account ending in the range (periodsOfAccount()). */
function periodsOf(f: DeadlineFacts, r: DateRange): PeriodOfAccount[] {
  return periodsOfAccount(periodInputs(f), r)
}

/** What a recorded period of account's change adds to its name. */
const changeTag = (p: PeriodOfAccount): string => (p.change === 'shortened' ? ' (shortened)' : p.change === 'extended' ? ' (extended)' : p.change === 'final' ? ' (the final period)' : '')

/**
 * The basis of a recorded period of account's accounts (accountsDueFor(),
 * 07 §36.7): the rule that decides the date, with its section, and the
 * reference date or the notice when they count.
 */
function recordedAccountsBasis(p: PeriodOfAccount, due: AccountsDue, who: string): string {
  const head = p.first ? `First accounts, for ${d(p.start)} to ${d(p.end)}${changeTag(p)}` : `Accounts for the period ${d(p.start)} to ${d(p.end)}${changeTag(p)}`
  const from = due.from === p.end ? 'the period end' : `the accounting reference date, ${d(due.from)}`
  const base = due.longFirst ? `the later of 9 months from the first anniversary of incorporation and 3 months after ${from}` : `9 months after ${from}`
  const notice = due.afterNotice && p.noticeOn ? `3 months from the notice of ${d(p.noticeOn)}` : null
  const words = !notice ? base : due.limb === 's442(4)' ? `${notice}, as that is later than ${base}` : `${base}, as that is no earlier than ${notice}`
  const sections = [due.longFirst ? 's442(3)' : 's442(2)', ...(notice ? ['s442(4)'] : []), ...(due.from === p.end ? [] : ['s390(3)'])]
  const madeUpTo = due.from === p.end ? '' : `; the accounts are made up to ${d(p.end)}, within 7 days of it`
  return `${head}: ${words} (CA 2006 ${sections.join(', ')}; ${who}, Companies House)${madeUpTo}`
}

/** What a recorded period of account is called in a Corporation Tax basis. */
const recordedAccountWords = (p: PeriodOfAccount): string =>
  p.change === 'shortened' ? 'a shortened period of accounts' : p.change === 'extended' ? 'an extended period of accounts' : p.first ? 'the first period of accounts' : p.change === 'final' ? 'the final period of accounts' : 'a period of accounts'

/** What a Corporation Tax deadline says about its period, after its dates (CTA 2009 s10). */
function ctNote(p: CtPeriod): string {
  const a = p.account
  switch (p.part) {
    case 'whole':
      return a?.problem ? CT_ASSUMED : a?.source === 'recorded' ? ` (${recordedAccountWords(a)}, recorded on the client’s file)` : ''
    case 'first':
      return a?.first ? ' (the first twelve months of the first, longer period of accounts: CTA 2009 s10(1)(a))' : ' (the first twelve months of a longer period of accounts: CTA 2009 s10(1)(a))'
    case 'next':
      return ' (the next twelve months of a longer period of accounts: CTA 2009 s10(1)(a))'
    case 'rest':
      return a?.first ? ' (the rest of the first period of accounts: CTA 2009 s10(1)(a))' : ' (the rest of a longer period of accounts: CTA 2009 s10(1)(a))'
    case 'beside':
      return a ? ` (the part of the period of accounts ${d(a.start)} to ${d(a.end)} outside the Corporation Tax period recorded on the client’s file)` : ''
    case 'recorded':
      if (p.recorded?.change !== 'final') return ' (a Corporation Tax period recorded on the client’s file)'
      return p.recorded.origin === 'stop' ? ' (the final Corporation Tax period, recorded when trading stopped: CTA 2009 s10(1)(c) and s12)' : ' (the final Corporation Tax period)'
  }
}

/** What an accounts deadline for a period taken as shortened (`period_change_assumed`) says, after its basis. */
const assumedNote = (p: PeriodOfAccount): string =>
  `; the period after the accounts to ${d(addDays(p.start, -1))} runs to the year end on the record, so it is taken as shortened: check the accounting period with Companies House`

/** What a Corporation Tax deadline for such a period says about it. */
const CT_ASSUMED = ' (a period of account taken as shortened, as the year end changed)'

/**
 * The accounts Companies House's next due date is about, when the rules give
 * them another date: of the year ends that could be due then, the one whose
 * due date under these rules is nearest it (the earlier on a tie). Null when
 * a year end's accounts are due on that very day, or there is nothing to
 * check. Worked out from the facts alone, never from the range asked for,
 * so the same period always reads the same.
 */
function accountsCrossCheck(f: DeadlineFacts): { periodEnd: CivilDate; companiesHouse: CivilDate } | null {
  const theirs = f.chAccountsNextDue
  if (!theirs || !parseCivilDate(theirs) || !f.yearEnd || !AT_COMPANIES_HOUSE(f)) return null
  let best: { periodEnd: CivilDate; gap: number } | null = null
  for (let y = yearOf(theirs) - 3; y <= yearOf(theirs); y += 1) {
    const end = dayInYear(y, f.yearEnd.month, f.yearEnd.day)
    if (beforeFirstPeriod(end, f.incorporationDate)) continue
    const gap = Math.abs(daysBetween(accountsDue(end, { incorporated: f.incorporationDate }), theirs))
    if (gap === 0) return null
    if (!best || gap < best.gap) best = { periodEnd: end, gap }
  }
  return best && { periodEnd: best.periodEnd, companiesHouse: theirs }
}

/** The last made-up-to date the rules can use: a date, and not before incorporation (that can't be right, so the anniversaries are used instead). */
function usableMadeUpTo(f: DeadlineFacts): CivilDate | null {
  const m = f.csMadeUpTo
  return m && parseCivilDate(m) && !(f.incorporationDate && compareDates(m, f.incorporationDate) < 0) ? m : null
}

/**
 * The confirmation dates in the range, each with the day its review period
 * opens and its place in the cycle (1 for the first after the anchor): from
 * the last made-up-to date when it is known, each the end of the review
 * period after the one before, and never that date itself or one before it
 * (those statements have been made); otherwise each anniversary of
 * incorporation.
 */
function confirmationDatesIn(f: DeadlineFacts, r: DateRange): Array<{ at: CivilDate; opensOn: CivilDate; nth: number; madeUpTo: CivilDate | null }> {
  const out: Array<{ at: CivilDate; opensOn: CivilDate; nth: number; madeUpTo: CivilDate | null }> = []
  const inc = f.incorporationDate
  const madeUpTo = usableMadeUpTo(f)
  if (madeUpTo) {
    let previous = madeUpTo
    for (let nth = 1; nth <= 400; nth += 1) {
      const at = nextConfirmationDate(previous)
      if (compareDates(at, r.to) > 0) break
      if (compareDates(at, r.from) >= 0) out.push({ at, opensOn: addDays(previous, 1), nth, madeUpTo })
      previous = at
    }
    return out
  }
  if (!inc) return out
  const p = parseCivilDate(inc)!
  for (let y = Math.max(p.year + 1, yearOf(r.from) - 1); y <= yearOf(r.to) + 1; y += 1) {
    const at = dayInYear(y, p.month, p.day)
    if (!inRange(at, r)) continue
    // The first review period starts on incorporation; each later one the day after the previous made-up-to date.
    out.push({ at, opensOn: y === p.year + 1 ? inc : addDays(dayInYear(y - 1, p.month, p.day), 1), nth: y - p.year, madeUpTo: null })
  }
  return out
}

/** Every year end from a year before the range to a year after it. */
function yearEndsIn(yearEnd: { month: number; day: number }, r: DateRange): CivilDate[] {
  const out: CivilDate[] = []
  for (let y = yearOf(r.from) - 1; y <= yearOf(r.to) + 1; y += 1) {
    const at = dayInYear(y, yearEnd.month, yearEnd.day)
    if (inRange(at, r)) out.push(at)
  }
  return out
}

/** 5 April of each tax year ending in the range, with the 6 April it started on. */
function taxYearEndsIn(r: DateRange): Array<{ taxYear: string; start: CivilDate; end: CivilDate }> {
  const out: Array<{ taxYear: string; start: CivilDate; end: CivilDate }> = []
  for (let y = yearOf(r.from) - 1; y <= yearOf(r.to) + 1; y += 1) {
    const end = civilDate(y, 4, 5)
    if (inRange(end, r)) out.push({ taxYear: taxYearEndingIn(y), start: civilDate(y - 1, 4, 6), end })
  }
  return out
}

/** Month ends in the range whose month is one of `months` (1–12). */
function monthEndsIn(months: readonly number[], r: DateRange): CivilDate[] {
  const out: CivilDate[] = []
  const start = parseCivilDate(r.from)!
  const end = parseCivilDate(r.to)!
  for (let i = start.year * 12 + start.month - 1; i <= end.year * 12 + end.month - 1; i += 1) {
    const year = Math.floor(i / 12)
    const month = (i % 12) + 1
    if (!months.includes(month)) continue
    const at = civilDate(year, month, daysInMonth(year, month))
    if (inRange(at, r)) out.push(at)
  }
  return out
}

/** The 5th of each month in the range (tax months end on the 5th). */
function fifthsIn(months: readonly number[] | null, r: DateRange): CivilDate[] {
  const out: CivilDate[] = []
  const start = parseCivilDate(r.from)!
  const end = parseCivilDate(r.to)!
  for (let i = start.year * 12 + start.month - 1; i <= end.year * 12 + end.month - 1; i += 1) {
    const year = Math.floor(i / 12)
    const month = (i % 12) + 1
    if (months && !months.includes(month)) continue
    const at = civilDate(year, month, 5)
    if (inRange(at, r)) out.push(at)
  }
  return out
}

const VAT_MONTHS: Record<'1' | '2' | '3', readonly number[]> = { '1': [3, 6, 9, 12], '2': [1, 4, 7, 10], '3': [2, 5, 8, 11] }

const VAT_STAGGER_WORDS: Record<'1' | '2' | '3', string> = {
  '1': 'quarters ending Mar, Jun, Sep, Dec',
  '2': 'quarters ending Apr, Jul, Oct, Jan',
  '3': 'quarters ending May, Aug, Nov, Feb'
}

/** MTD for Income Tax began on 6 April 2026; quarterly updates before then aren't due. */
export const MTD_INCOME_TAX_START: CivilDate = '2026-04-06'

const ordinal = (n: number): string => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${n}${s}`
}

const rule = (name: string): string => `${name}@${DEADLINE_RULES_VERSION}`

/** What a VAT period's dates make it: a standard quarter of a stagger, a calendar month, a year, or none of these. */
export type VatCadence = '1' | '2' | '3' | 'monthly' | 'annual' | 'irregular'

/** The shape of one period, from its start and end alone. */
function vatPeriodShape(o: { start: CivilDate; end: CivilDate }): VatCadence {
  const end = parseCivilDate(o.end)
  if (!end || !parseCivilDate(o.start) || compareDates(o.start, o.end) > 0) return 'irregular'
  const monthEnd = o.end === endOfMonth(o.end)
  if (monthEnd && o.start === startOfMonth(o.end)) return 'monthly'
  if (monthEnd && o.start === startOfMonth(addMonths(o.end, -2))) return (['1', '2', '3'] as const)[end.month % 3]!
  const days = daysBetween(o.start, o.end)
  if (days >= 350 && days <= 380) return 'annual'
  return 'irregular'
}

/** A client's own obligations from HMRC, in period order: `0000` left out (never a deadline), one per period end. */
function hmrcPeriods(feed: HmrcFeed | null | undefined): HmrcObligation[] {
  if (!feed) return []
  const seen = new Set<CivilDate>()
  const out: HmrcObligation[] = []
  const usable = feed.obligations.filter((o) => o.marker !== 'outside' && parseCivilDate(o.start) && parseCivilDate(o.end) && parseCivilDate(o.due))
  for (const o of [...usable].sort((a, b) => compareDates(a.end, b.end) || compareDates(a.start, b.start) || compareDates(a.due, b.due))) {
    if (seen.has(o.end)) continue
    seen.add(o.end)
    out.push(o)
  }
  return out
}

/**
 * The VAT periods HMRC's obligations show (07 §27.3), read from the latest
 * period back: two or more standard quarters of one stagger give it, two or
 * more calendar months give monthly, a year gives annual, and periods of
 * any other shape (4-4-5 calendars, a short first period as the latest)
 * give irregular. Null when they can't tell: no periods, or a single
 * quarter or month. `0000` is left out; a `9999` period counts by its dates.
 */
export function inferVatCadence(obligations: readonly HmrcObligation[]): VatCadence | null {
  const periods = hmrcPeriods({ state: 'ok', complete: null, obligations })
  if (!periods.length) return null
  const latest = vatPeriodShape(periods[periods.length - 1]!)
  if (latest === 'irregular' || latest === 'annual') return latest
  let run = 0
  for (let i = periods.length - 1; i >= 0 && vatPeriodShape(periods[i]!) === latest; i -= 1) run += 1
  return run >= 2 ? latest : null
}

/**
 * The stagger the rules project VAT at beyond HMRC's horizon: the record's
 * while HMRC's periods agree with it (or there is no HMRC data), HMRC's
 * inferred cadence when the record is blank or contradicts it, and none for
 * irregular periods, for annual accounting while connected (07 §27.4), or
 * when a single HMRC period can't confirm the record.
 */
function vatProjectionStagger(f: DeadlineFacts, periods: readonly HmrcObligation[]): VatStagger | null {
  if (!periods.length) return f.vatStagger
  const cadence = inferVatCadence(periods)
  if (cadence === 'irregular' || cadence === 'annual') return null
  if (cadence) return cadence
  // One period: the record stands only when that period is of its shape.
  const only = vatPeriodShape(periods[periods.length - 1]!)
  return f.vatStagger && f.vatStagger === only ? f.vatStagger : null
}

/** 'VAT return for 1 Jul 2026 to 30 Sep 2026: due 7 Nov 2026 (HMRC's record)', built only from HMRC's fields. */
function hmrcVatBasis(o: HmrcObligation): string {
  const annual = vatPeriodShape(o) === 'annual'
  const usual = annual ? vatAnnualReturnDue(o.end) : vatReturnDue(o.end)
  const what = o.marker === 'final' ? 'Final VAT return (ceasing to trade)' : annual ? 'Annual VAT return' : 'VAT return'
  const differs = usual !== o.due ? `; the usual ${annual ? '2 months' : '1 month and 7 days'} gives ${d(usual)}` : ''
  return `${what} for ${d(o.start)} to ${d(o.end)}: due ${d(o.due)} (HMRC’s record)${differs}`
}

/** Which side of the VAT service an HMRC period falls: due before the service started, or ending after it ended. */
export type HmrcServiceSide = 'before' | 'after'

/** A VAT period HMRC's obligations give outside the VAT service: built as deadlineOccurrences() builds it, marked with its side, and whether HMRC still shows it open. */
export type HmrcOutsideService = DeadlineOccurrence & { outside: HmrcServiceSide; open: boolean }

/** The VAT occurrence HMRC's obligation gives (rule `vat.hmrc`, HMRC's basis; filed on the received date when fulfilled). */
function hmrcVatOccurrence(o: HmrcObligation): DeadlineOccurrence {
  return {
    kind: 'vat_return',
    periodEnd: o.end,
    periodStart: o.start,
    taxYear: null,
    source: '',
    dueDate: o.due,
    opensOn: o.start,
    basis: hmrcVatBasis(o),
    rule: rule('vat.hmrc'),
    ...(o.status === 'fulfilled' && o.received && parseCivilDate(o.received) ? { doneOn: o.received } : {})
  }
}

/**
 * The VAT periods HMRC's obligations give that the VAT service's dates
 * refuse (07 §27.4, OD-50), which deadlineOccurrences() leaves out: each
 * marked `after` when it ends after the service ended, otherwise `before`
 * (due before the service started). Empty without a VAT service or an HMRC
 * feed. The planner inserts an open one before the service with a flag, and
 * only flags one after it.
 */
export function hmrcOutsideService(f: DeadlineFacts): HmrcOutsideService[] {
  const vat = serviceOf(f, 'vat')
  if (!vat) return []
  const out: HmrcOutsideService[] = []
  for (const o of hmrcPeriods(f.hmrc?.vat)) {
    if (withinService(vat, o.end, o.due)) continue
    const outside: HmrcServiceSide = vat.endsOn && compareDates(o.end, vat.endsOn) > 0 ? 'after' : 'before'
    out.push({ ...hmrcVatOccurrence(o), outside, open: o.status === 'open' })
  }
  return out
}

// ── HMRC's Income Tax (07 §27.3, §27.4; P8.80) ──────────────────────────────

/** How far an Income Tax quarter's end may lie from a standard quarter end (5 Jul, 5 Oct, 5 Jan, 5 Apr) and still be its slot: calendar quarters end 5 or 6 days before. */
const ITSA_SLOT_DAYS = 10

/** The standard quarter end an Income Tax quarter ending on `end` belongs to: the nearest within 10 days, else its own end. */
function itsaSlotEnd(end: CivilDate): CivilDate {
  const p = parseCivilDate(end)!
  let best: { at: CivilDate; gap: number } | null = null
  for (let y = p.year - 1; y <= p.year + 1; y += 1) {
    for (const month of [1, 4, 7, 10]) {
      const at = civilDate(y, month, 5)
      const gap = Math.abs(daysBetween(at, end))
      if (gap <= ITSA_SLOT_DAYS && (!best || gap < best.gap)) best = { at, gap }
    }
  }
  return best?.at ?? end
}

/** One quarter slot of HMRC's Income Tax quarterly obligations, the client's businesses combined. */
export interface ItsaQuarterSlot {
  /** The earliest start of the businesses' quarters. */
  start: CivilDate
  /** The latest end: the slot's period end. */
  end: CivilDate
  /** The earliest due date of the quarters still open; the earliest of all once every one is received. */
  due: CivilDate
  taxYear: string
  /** The businesses in the slot, and how many of them HMRC has received. */
  businesses: number
  received: number
  /** The latest received date, once every business in the slot is received; null while one is open. */
  doneOn: CivilDate | null
}

/**
 * HMRC's Income Tax quarterly obligations as quarter slots (07 §27.3), in
 * period order: each business's quarter goes to the standard quarter end
 * nearest its end (calendar quarters included), and a slot runs from the
 * earliest start to the latest end, due on the earliest open due date. It is
 * fulfilled only when every business in it is, on the latest received date.
 * The tax return, and quarters with a date that isn't one, are left out.
 */
export function itsaQuarterSlots(obligations: readonly HmrcItsaObligation[]): ItsaQuarterSlot[] {
  const groups = new Map<CivilDate, HmrcItsaObligation[]>()
  const seen = new Set<string>()
  for (const o of obligations) {
    if (o.kind !== 'quarterly' || !parseCivilDate(o.start) || !parseCivilDate(o.end) || !parseCivilDate(o.due)) continue
    const one = `${o.business ?? ''}|${o.end}`
    if (seen.has(one)) continue
    seen.add(one)
    const at = itsaSlotEnd(o.end)
    const list = groups.get(at)
    if (list) list.push(o)
    else groups.set(at, [o])
  }
  const min = (dates: CivilDate[]): CivilDate => dates.reduce((a, b) => (compareDates(a, b) <= 0 ? a : b))
  const max = (dates: CivilDate[]): CivilDate => dates.reduce((a, b) => (compareDates(a, b) >= 0 ? a : b))
  const out: ItsaQuarterSlot[] = []
  for (const list of groups.values()) {
    const end = max(list.map((o) => o.end))
    const open = list.filter((o) => o.status !== 'fulfilled')
    const receivedOn = list.filter((o) => o.status === 'fulfilled' && o.received && parseCivilDate(o.received)).map((o) => o.received!)
    const latest = list.find((o) => o.end === end)!
    out.push({
      start: min(list.map((o) => o.start)),
      end,
      due: min((open.length ? open : list).map((o) => o.due)),
      taxYear: taxYearEndYear(latest.taxYear) !== null ? latest.taxYear : taxYearOf(end),
      businesses: new Set(list.map((o) => o.business ?? '')).size,
      received: list.length - open.length,
      doneOn: open.length === 0 && receivedOn.length === list.length ? max(receivedOn) : null
    })
  }
  return out.sort((a, b) => compareDates(a.end, b.end))
}

/** 'MTD quarterly update for 6 Apr 2026 to 5 Jul 2026 (2026-27): due 7 Aug 2026 (HMRC’s record, 2 businesses, 1 received)', built only from HMRC's fields. */
function itsaQuarterBasis(s: ItsaQuarterSlot): string {
  const counts = s.businesses > 1 ? `, ${s.businesses} businesses, ${s.received} received` : ''
  return `MTD quarterly update for ${d(s.start)} to ${d(s.end)} (${s.taxYear}): due ${d(s.due)} (HMRC’s record${counts})`
}

/** What a supporting agent's Self Assessment row adds to its basis (07 §27.3, *Agent type*). */
export const SUPPORTING_AGENT_SA = 'filed by the client’s main agent'

/** The MTD tax return HMRC's obligation gives: Self Assessment for the tax year, rule `sa.hmrc`, on the key the rule `sa.31jan` uses. */
function itsaTaxReturnOccurrence(o: HmrcItsaObligation, supporting: boolean): DeadlineOccurrence {
  const end = taxYearEnd(o.taxYear)!
  const usual = selfAssessmentDue(o.taxYear)!
  const differs = usual !== o.due ? `; the usual 31 January gives ${d(usual)}` : ''
  return {
    kind: 'self_assessment',
    periodEnd: end,
    periodStart: null,
    taxYear: o.taxYear,
    source: '',
    dueDate: o.due,
    opensOn: taxYearStart(o.taxYear)!,
    basis: `Self Assessment return for ${o.taxYear} (the Making Tax Digital tax return): due ${d(o.due)} (HMRC’s record${supporting ? `; ${SUPPORTING_AGENT_SA}` : ''})${differs}`,
    rule: rule('sa.hmrc'),
    ...(o.status === 'fulfilled' && o.received && parseCivilDate(o.received) ? { doneOn: o.received } : {})
  }
}

/** HMRC's tax returns for the tax years whose status is MTD Mandated or MTD Voluntary, by tax year (07 §27.3). */
function itsaTaxReturns(feed: HmrcItsaFeed | null | undefined): Map<string, HmrcItsaObligation> {
  const out = new Map<string, HmrcItsaObligation>()
  if (!feed) return out
  const mtdYears = new Set(feed.statuses.filter((s) => ITSA_MTD_STATUSES.has(s.status)).map((s) => s.taxYear))
  for (const o of feed.obligations) {
    if (o.kind !== 'tax_return' || !mtdYears.has(o.taxYear) || !taxYearEnd(o.taxYear) || !parseCivilDate(o.due) || out.has(o.taxYear)) continue
    out.set(o.taxYear, o)
  }
  return out
}

/**
 * HMRC's Income Tax obligations as the planner reads a feed, one view per
 * kind (07 §27.4): the quarter slots for `mtd_update`, and the MTD years'
 * tax returns, ending on 5 April, for `self_assessment`.
 */
export function itsaFeedObligations(feed: HmrcItsaFeed, kind: 'mtd_update' | 'self_assessment'): HmrcObligation[] {
  if (kind === 'mtd_update') return itsaQuarterSlots(feed.obligations).map((s) => ({ start: s.start, end: s.end, due: s.due, status: s.doneOn ? 'fulfilled' : 'open', received: s.doneOn }))
  return [...itsaTaxReturns(feed).values()].map((o) => ({ start: taxYearStart(o.taxYear)!, end: taxYearEnd(o.taxYear)!, due: o.due, status: o.status, received: o.received }))
}

/**
 * Every deadline a client's services and registers give, for periods ending
 * within `range`: the period, the day it opens, the due date and the
 * sentence that explains it. Pure: the same facts always give the same
 * deadlines.
 */
export function deadlineOccurrences(given: DeadlineFacts, range: DateRange): DeadlineOccurrence[] {
  const f = withYearEndInUse(given)
  const out: DeadlineOccurrence[] = []
  const push = (o: DeadlineOccurrence, service: Service | null): void => {
    if (withinService(service, o.periodEnd, o.dueDate)) out.push(o)
  }

  // Accounts, with the cross-check against Companies House's next due date.
  const accounts = serviceOf(f, 'accounts')
  if (accounts && f.yearEnd && (AT_COMPANIES_HOUSE(f) || f.type === 'charity')) {
    const check = accountsCrossCheck(f)
    const checked = (end: CivilDate, basis: string): string => (check && check.periodEnd === end ? `${basis}; Companies House has them due on ${d(check.companiesHouse)}: check the year end on the record` : basis)
    const inc = f.incorporationDate
    for (const p of periodsOf(f, range)) {
      const end = p.end
      const opensOn = p.start
      const assumed = p.problem ? assumedNote(p) : ''
      const recorded = p.source === 'recorded'
      if (f.type === 'charity' && !f.companyNumber) {
        push(
          {
            kind: 'accounts',
            periodEnd: end,
            periodStart: p.problem || recorded ? p.start : null,
            taxYear: null,
            source: '',
            dueDate: charityAccountsDue(end),
            opensOn,
            basis: `Annual return and accounts for the ${p.problem || recorded ? `period ${d(p.start)} to ${d(end)}` : `year ending ${d(end)}`}: 10 months after the year end (Charity Commission)${assumed}`,
            rule: rule('accounts.charity.10m')
          },
          accounts
        )
        continue
      }
      const who = f.type === 'llp' ? 'LLP' : 'private company'
      if (recorded) {
        // A recorded period of account: kept exactly, its date in the order of 07 §36.7.
        const due = accountsDueFor(p, inc)
        push(
          {
            kind: 'accounts',
            periodEnd: end,
            periodStart: p.start,
            taxYear: null,
            source: '',
            dueDate: due.dueDate,
            opensOn,
            basis: checked(end, recordedAccountsBasis(p, due, who)),
            rule: rule(due.limb === 's442(4)' ? 'accounts.notice.3m' : due.longFirst ? 'accounts.first.21m3m' : 'accounts.private.9m')
          },
          accounts
        )
        continue
      }
      const first = p.first && !!inc
      const long = first && isLongFirstPeriod(end, inc!)
      push(
        {
          kind: 'accounts',
          periodEnd: end,
          periodStart: first ? inc : p.problem ? p.start : null,
          taxYear: null,
          source: '',
          dueDate: accountsDue(end, { incorporated: first ? inc : null }),
          opensOn,
          basis: checked(
            end,
            long
              ? `First accounts, for ${d(inc!)} to ${d(end)}: the later of 9 months from the first anniversary of incorporation and 3 months after the period end (CA 2006 s442(3); Companies House)`
              : first
                ? `First accounts, for ${d(inc!)} to ${d(end)}: 9 months after the period end (${who}, Companies House)`
                : p.problem
                  ? `Accounts for the period ${d(p.start)} to ${d(end)}: 9 months after the period end (${who}, Companies House)${assumed}`
                  : `Accounts for the year ending ${d(end)}: 9 months after the year end (${who}, Companies House)`
          ),
          rule: rule(long ? 'accounts.first.21m3m' : 'accounts.private.9m')
        },
        accounts
      )
    }
  }

  // Corporation Tax: the return and the payment, for each Corporation Tax
  // period (corporationTaxPeriods()): a period of account longer than twelve
  // months splits into twelve-month periods from its start, the last taking
  // the rest (CTA 2009 s10(1)(a)), and a recorded CT period replaces the
  // ones it covers. Each opens with the period of account it is part of.
  const ct = serviceOf(f, 'ct600')
  if (ct && f.yearEnd && PAYS_CORPORATION_TAX(f)) {
    for (const p of corporationTaxPeriods(periodInputs(f), range)) {
      const a = p.account
      // A whole period of account of a plain year is named by its end alone, as it always was.
      const start = p.part !== 'whole' || a?.problem || a?.source === 'recorded' ? p.start : null
      const opensOn = a ? (compareDates(a.start, p.start) <= 0 ? a.start : p.start) : p.start
      const what = start ? `${d(start)} to ${d(p.end)}` : `the period ending ${d(p.end)}`
      const note = ctNote(p)
      // The sections are named for a split, recorded or replaced period; a worked-out whole one reads as it always did.
      const cite = p.part !== 'whole' || a?.source === 'recorded'
      const due = ct600DueFor(p, a)
      const limbWords = (limb: Ct600Due['baseLimb']): string =>
        limb === 'b'
          ? `12 months after the period of accounts ends on ${d(a!.end)} (FA 1998 Sch 18 para 14(1)(b))`
          : limb === 'c'
            ? `30 months from the start of the period of accounts on ${d(a!.start)}, as it is longer than 18 months (FA 1998 Sch 18 para 14(1)(c))`
            : cite
              ? '12 months after the period end (FA 1998 Sch 18 para 14(1)(a))'
              : '12 months after the period end'
      // HMRC's notice to file, when its served day is recorded: named when it decides the date, and when it doesn't.
      const notice = due.afterNotice && p.ctNoticeServedOn ? `3 months after HMRC’s notice to file was served on ${d(p.ctNoticeServedOn)}` : null
      const base = limbWords(due.baseLimb)
      const words = !notice ? base : due.limb === 'd' ? `${notice} (FA 1998 Sch 18 para 14(1)(d)), as that is later than ${base}` : `${base}, as that is no earlier than ${notice}`
      push(
        {
          kind: 'ct600',
          periodEnd: p.end,
          periodStart: start,
          taxYear: null,
          source: '',
          dueDate: due.dueDate,
          opensOn,
          basis: `Corporation Tax return for ${what}${note}: ${words}`,
          rule: rule(due.limb === 'd' ? 'ct600.notice.3m' : due.limb === 'b' ? 'ct600.account.12m' : due.limb === 'c' ? 'ct600.account.30m' : 'ct600.12m')
        },
        ct
      )
      push(
        {
          kind: 'ct_payment',
          periodEnd: p.end,
          periodStart: start,
          taxYear: null,
          source: '',
          dueDate: ctPaymentDue(p.end),
          opensOn,
          basis: `Corporation Tax for ${what}${note}: 9 months and 1 day after the period end (${cite ? 'TMA 1970 s59D, ' : ''}for a company that doesn’t pay by quarterly instalments)`,
          rule: rule('ct_payment.9m1d')
        },
        ct
      )
    }
  }

  // Confirmation statement: a review period after the last made-up-to date, or each anniversary of incorporation.
  const cs = serviceOf(f, 'confirmation_statement') ?? serviceOf(f, 'company_secretarial')
  if (cs && AT_COMPANIES_HOUSE(f)) {
    for (const { at, opensOn, nth, madeUpTo } of confirmationDatesIn(f, range)) {
      push(
        {
          kind: 'confirmation_statement',
          periodEnd: at,
          periodStart: null,
          taxYear: null,
          source: '',
          dueDate: confirmationStatementDue(at),
          opensOn,
          basis: !madeUpTo
            ? `Confirmation statement made up to ${d(at)}, the anniversary of incorporation: within 14 days (Companies House)`
            : nth === 1
              ? `Confirmation statement made up to ${d(at)}, a year after the last one, made up to ${d(madeUpTo)}: within 14 days (Companies House)`
              : `Confirmation statement made up to ${d(at)}, a year after the one before (the last one was made up to ${d(madeUpTo)}): within 14 days (Companies House)`,
          rule: rule(madeUpTo ? 'confirmation_statement.made_up_to.14d' : 'confirmation_statement.14d')
        },
        cs
      )
    }
  }

  // VAT: HMRC's periods up to its horizon (the latest period end it
  // returned), and the rules beyond it, at the stagger (07 §27.1).
  const vat = serviceOf(f, 'vat')
  const feed = f.hmrc?.vat ?? null
  const hmrc = vat ? hmrcPeriods(feed) : []
  const horizon = hmrc.length ? hmrc[hmrc.length - 1]!.end : null
  const finalEnd = hmrc.find((o) => o.marker === 'final')?.end ?? null
  for (const o of hmrc) {
    if (!inRange(o.end, range)) continue
    push(hmrcVatOccurrence(o), vat)
  }
  /**
   * Whether the rules may give the VAT period ending `end` (opening on
   * `opensOn`): never after a final return; beyond the horizon always; up
   * to it only for a live feed, and then only outside HMRC's knowledge (no
   * HMRC period within 10 days of it, and not inside the window fetched in
   * full). A stopped feed's rules project only beyond its last period end.
   */
  const ruleMay = (end: CivilDate, opensOn: CivilDate): boolean => {
    if (finalEnd && compareDates(end, finalEnd) > 0) return false
    if (!horizon || compareDates(end, horizon) > 0) return true
    if (feed?.state === 'stopped') return false
    if (hmrc.some((o) => Math.abs(daysBetween(o.end, end)) <= 10)) return false
    const w = feed?.complete
    return !(w && compareDates(opensOn, w.from) >= 0 && compareDates(end, w.to) <= 0)
  }
  const stagger = vat ? vatProjectionStagger(f, hmrc) : null
  if (vat && stagger) {
    if (stagger === 'annual') {
      if (f.yearEnd) {
        for (const end of yearEndsIn(f.yearEnd, range)) {
          const opensOn = dayAfterPreviousYearEnd(end, f.yearEnd)
          if (!ruleMay(end, opensOn)) continue
          push(
            {
              kind: 'vat_return',
              periodEnd: end,
              periodStart: null,
              taxYear: null,
              source: '',
              dueDate: vatAnnualReturnDue(end),
              opensOn,
              basis: `Annual VAT return for the year ending ${d(end)} (the VAT year taken as the client’s year end): 2 months after the year end`,
              rule: rule('vat.annual.2m')
            },
            vat
          )
        }
      }
    } else {
      const monthly = stagger === 'monthly'
      const months = stagger === 'monthly' ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : VAT_MONTHS[stagger]
      for (const end of monthEndsIn(months, range)) {
        const opensOn = startOfMonth(monthly ? end : addMonths(end, -2))
        if (!ruleMay(end, opensOn)) continue
        push(
          {
            kind: 'vat_return',
            periodEnd: end,
            periodStart: null,
            taxYear: null,
            source: '',
            dueDate: vatReturnDue(end),
            opensOn,
            basis: monthly
              ? `VAT return for the month ending ${d(end)}: 1 month and 7 days after the month end`
              : `VAT return for the quarter ending ${d(end)}: 1 month and 7 days after the quarter end (${VAT_STAGGER_WORDS[stagger as '1' | '2' | '3']}${stagger !== f.vatStagger ? ', as HMRC’s periods show' : ''})`,
            rule: rule('vat.1m7d')
          },
          vat
        )
      }
    }
  }

  // Self Assessment, and the partnership and trust returns.
  // HMRC's MTD tax return stands in for the rule's in each MTD year (07 §27.3); a supporting agent's says the main agent files it.
  const itsa = f.hmrc?.itsa ?? null
  const supporting = itsa?.agentType === 'supporting'
  const mtd = serviceOf(f, 'mtd_income_tax')
  const mtdApplies = !!mtd && f.type !== 'company' && f.type !== 'llp' && f.type !== 'charity'
  const saService = serviceOf(f, 'self_assessment')
  const saByRegister = !saService && f.sa?.status === 'registered' && f.sa.filingRoutes.includes('own_agent')
  const saApplies = (!!saService || saByRegister) && (f.type === 'individual' || f.type === 'sole_trader')
  const hmrcReturns = saApplies || mtdApplies ? itsaTaxReturns(itsa) : new Map<string, HmrcItsaObligation>()
  for (const o of hmrcReturns.values()) {
    const occurrence = itsaTaxReturnOccurrence(o, supporting)
    if (inRange(occurrence.periodEnd, range)) push(occurrence, saService ?? mtd)
  }
  if (saApplies) {
    for (const { taxYear, start, end } of taxYearEndsIn(range)) {
      if (hmrcReturns.has(taxYear)) continue
      push(
        {
          kind: 'self_assessment',
          periodEnd: end,
          periodStart: null,
          taxYear,
          source: '',
          dueDate: selfAssessmentDue(taxYear)!,
          opensOn: start,
          basis: `Self Assessment return for ${taxYear}: online by 31 January after the tax year${saByRegister ? ' (registered, filed through our agent account)' : ''}${supporting ? ` (${SUPPORTING_AGENT_SA})` : ''}`,
          rule: rule('sa.31jan')
        },
        saService
      )
    }
  }
  const partnership = serviceOf(f, 'partnership_return')
  if (partnership && (f.type === 'partnership' || f.type === 'llp')) {
    for (const { taxYear, start, end } of taxYearEndsIn(range)) {
      push(
        { kind: 'partnership_return', periodEnd: end, periodStart: null, taxYear, source: '', dueDate: selfAssessmentDue(taxYear)!, opensOn: start, basis: `Partnership return (SA800) for ${taxYear}: online by 31 January after the tax year`, rule: rule('sa800.31jan') },
        partnership
      )
    }
  }
  const trust = serviceOf(f, 'trust_return')
  if (trust && f.type === 'trust') {
    for (const { taxYear, start, end } of taxYearEndsIn(range)) {
      push(
        { kind: 'trust_return', periodEnd: end, periodStart: null, taxYear, source: '', dueDate: selfAssessmentDue(taxYear)!, opensOn: start, basis: `Trust and estate return (SA900) for ${taxYear}: online by 31 January after the tax year`, rule: rule('sa900.31jan') },
        trust
      )
    }
  }

  // Payroll year end: one for each PAYE scheme that runs, or one for the client.
  const payroll = serviceOf(f, 'payroll')
  const schemes = f.payrollSchemes.filter((s) => s.status === 'running' || s.status === 'not_started' || s.status === 'unknown')
  if (payroll || schemes.some((s) => s.status === 'running')) {
    const targets = schemes.length ? schemes.map((s) => ({ source: `payroll:${s.id}`, ref: s.payeReference })) : [{ source: '', ref: null as string | null }]
    for (const { taxYear, start, end } of taxYearEndsIn(range)) {
      for (const t of targets) {
        push(
          {
            kind: 'payroll_year_end',
            periodEnd: end,
            periodStart: null,
            taxYear,
            source: t.source,
            dueDate: payrollYearEndDue(taxYear)!,
            opensOn: start,
            basis: `Payroll year end for ${taxYear}${t.ref ? ` (PAYE ${t.ref})` : ''}: the final FPS, or an EPS, by 19 April; P60s to employees by 31 May`,
            rule: rule('payroll_year_end.19apr')
          },
          payroll
        )
      }
    }
  }

  // P11D.
  const p11d = serviceOf(f, 'p11d')
  if (p11d) {
    for (const { taxYear, start, end } of taxYearEndsIn(range)) {
      push({ kind: 'p11d', periodEnd: end, periodStart: null, taxYear, source: '', dueDate: p11dDue(taxYear)!, opensOn: start, basis: `P11D and P11D(b) for ${taxYear}: by 6 July after the tax year`, rule: rule('p11d.6jul') }, p11d)
    }
  }

  // CIS: a return each tax month, for a contractor.
  const cis = serviceOf(f, 'cis')
  if (cis || f.payrollSchemes.some((s) => s.cisContractor && s.status === 'running')) {
    for (const end of fifthsIn(null, range)) {
      const start = addDays(addMonths(end, -1), 1)
      push(
        {
          kind: 'cis_return',
          periodEnd: end,
          periodStart: start,
          taxYear: taxYearOf(end),
          source: '',
          dueDate: cisReturnDue(end),
          opensOn: start,
          basis: `CIS monthly return for the tax month to ${d(end)}: by the 19th (a nil return too, unless HMRC has been told no payments were made)`,
          rule: rule('cis.19th')
        },
        cis
      )
    }
  }

  // MTD for Income Tax: quarterly updates. HMRC's quarter slots up to its
  // horizon (the latest slot end), and the rules beyond it on the standard
  // quarters, as for VAT; none at all while every business reports annually.
  if (mtd && mtdApplies) {
    const slots = itsa ? itsaQuarterSlots(itsa.obligations) : []
    const horizon = slots.length ? slots[slots.length - 1]!.end : null
    for (const s of slots) {
      if (!inRange(s.end, range)) continue
      push(
        {
          kind: 'mtd_update',
          periodEnd: s.end,
          periodStart: s.start,
          taxYear: s.taxYear,
          source: '',
          dueDate: s.due,
          opensOn: s.start,
          basis: itsaQuarterBasis(s),
          rule: rule('mtd.hmrc'),
          ...(s.doneOn ? { doneOn: s.doneOn } : {})
        },
        mtd
      )
    }
    /**
     * Whether the rules may give the standard quarter ending `end` (opening
     * on `opensOn`), as ruleMay for VAT: never in an HMRC slot (a calendar
     * quarter ends before its standard quarter does, so even past the
     * horizon), beyond the horizon always, and none at all while every
     * business reports annually.
     */
    const mtdRuleMay = (end: CivilDate, opensOn: CivilDate): boolean => {
      if (itsa?.state === 'no_obligations') return false
      if (slots.some((s) => Math.abs(daysBetween(s.end, end)) <= ITSA_SLOT_DAYS)) return false
      if (!horizon || compareDates(end, horizon) > 0) return true
      if (itsa?.state === 'stopped') return false
      const w = itsa?.complete
      return !(w && compareDates(opensOn, w.from) >= 0 && compareDates(end, w.to) <= 0)
    }
    for (const end of fifthsIn([7, 10, 1, 4], range)) {
      const start = addDays(addMonths(end, -3), 1)
      if (compareDates(start, MTD_INCOME_TAX_START) < 0) continue
      if (!mtdRuleMay(end, start)) continue
      const due = mtdUpdateDue(end)
      push(
        {
          kind: 'mtd_update',
          periodEnd: end,
          periodStart: start,
          taxYear: taxYearOf(end),
          source: '',
          dueDate: due,
          opensOn: start,
          basis: `MTD for Income Tax quarterly update for ${d(start)} to ${d(end)} (${taxYearOf(end)}): by ${d(due)}`,
          rule: rule('mtd.7th')
        },
        mtd
      )
    }
  }

  // Auto-enrolment re-declaration: every pension with a duties start date.
  for (const p of f.pensions) {
    if (!p.dutiesStartDate) continue
    const name = [p.provider, p.letterCode ? `letter code ${p.letterCode}` : null].filter(Boolean).join(', ')
    for (let k = 1; k <= 60; k += 1) {
      const c = redeclarationCycle(p.dutiesStartDate, k)
      if (compareDates(c.anniversary, range.to) > 0) break
      if (compareDates(c.anniversary, range.from) < 0) continue
      const next = redeclarationCycle(p.dutiesStartDate, k + 1)
      const made = p.declarationDate && compareDates(p.declarationDate, c.anniversary) >= 0 && compareDates(p.declarationDate, next.anniversary) < 0 ? p.declarationDate : undefined
      out.push({
        kind: 'pension_redeclaration',
        periodEnd: c.anniversary,
        periodStart: null,
        taxYear: null,
        source: `pension:${p.id}`,
        dueDate: c.deadline,
        opensOn: c.anniversary,
        basis:
          `Re-declaration of compliance${name ? ` (${name})` : ''}: within 5 months of the re-enrolment date ${d(c.anniversary)}, ` +
          `the ${ordinal(3 * k)} anniversary of the duties start date ${d(p.dutiesStartDate)} (assuming each re-enrolment used the anniversary)`,
        rule: rule('pension.redeclaration.5m'),
        ...(made ? { doneOn: made } : {})
      })
    }
  }

  if (!given.yearEnd && f.yearEnd) {
    const note = fromReferenceDate(f.yearEnd)
    for (const o of out) if (FOLLOWS_YEAR_END(o)) o.basis += note
  }
  return withStops(f, out).sort((a, b) => compareDates(a.dueDate, b.dueDate) || a.kind.localeCompare(b.kind) || a.source.localeCompare(b.source))
}

// ── Stopping a business's deadlines (07 §36.5) ─────────────────────────────

/** HMRC's own periods ('vat.hmrc@…'): they follow HMRC, never the stop dates (07 §36.8). */
const FROM_HMRC = (o: DeadlineOccurrence): boolean => /^[a-z0-9_.]*\.hmrc@/.test(o.rule)

/** A stop date the rules can use: a real civil date, or null. */
const stopDate = (date: CivilDate | null | undefined): CivilDate | null => (date && parseCivilDate(date) ? date : null)

/** What the cycle containing `stopsOn` says, after its basis (07 §36.5). */
export const stoppedNote = (stopsOn: CivilDate): string => `; the business stopped on ${d(stopsOn)}: check whether this final one is needed`

/** What accounts and confirmation statements say after a trading stop, after their basis (07 §36.5). */
export const tradingStoppedNote = (tradingStoppedOn: CivilDate): string =>
  `. Trading stopped on ${d(tradingStoppedOn)}; dormant accounts and confirmation statements are still due until the company is dissolved`

/** The kinds a trading stop offers to stop: VAT, PAYE (payroll year end and P11D), CIS and MTD (07 §36.5). */
export const TRADING_STOP_KINDS: ReadonlySet<DeadlineKind> = new Set<DeadlineKind>(['vat_return', 'payroll_year_end', 'p11d', 'cis_return', 'mtd_update'])

/** The kinds that keep rolling forward after a trading stop, with tradingStoppedNote(). */
const DUE_AFTER_TRADING_STOP: ReadonlySet<DeadlineKind> = new Set<DeadlineKind>(['accounts', 'confirmation_statement'])

/**
 * The stop dates applied to the occurrences (07 §36.5): with `stopsOn`,
 * nothing whose period opens after it is kept, for any kind, and the cycle
 * containing it gets stoppedNote(); without it, a `tradingStoppedOn` notes
 * the accounts and confirmation statements for periods ending on or after
 * it. HMRC's own periods are left as HMRC gives them (§36.8).
 */
function withStops(f: DeadlineFacts, list: DeadlineOccurrence[]): DeadlineOccurrence[] {
  const stopsOn = stopDate(f.stopsOn)
  const tradingStoppedOn = stopDate(f.tradingStoppedOn)
  if (stopsOn) {
    const kept = list.filter((o) => FROM_HMRC(o) || compareDates(o.opensOn, stopsOn) <= 0)
    for (const o of kept) if (!FROM_HMRC(o) && compareDates(o.periodEnd, stopsOn) >= 0) o.basis += stoppedNote(stopsOn)
    return kept
  }
  if (tradingStoppedOn) {
    for (const o of list) if (DUE_AFTER_TRADING_STOP.has(o.kind) && compareDates(o.periodEnd, tradingStoppedOn) >= 0) o.basis += tradingStoppedNote(tradingStoppedOn)
  }
  return list
}

/**
 * Of these occurrences (deadlineOccurrences() for the same facts), the ones
 * a recorded trading stop offers to stop (07 §36.5): VAT, payroll year end,
 * P11D, CIS and MTD whose period opens after `tradingStoppedOn`. The period
 * containing the date is kept (the final VAT return; the payroll year end
 * and P11D of that tax year), and accounts, confirmation statements,
 * Corporation Tax and Self Assessment are never offered; nor are HMRC's own
 * periods (§36.8). Pure: it stops nothing, the stop's preview shows it.
 */
export function tradingStopOffers(f: DeadlineFacts, list: readonly DeadlineOccurrence[]): DeadlineOccurrence[] {
  const tradingStoppedOn = stopDate(f.tradingStoppedOn)
  if (!tradingStoppedOn) return []
  return list.filter((o) => TRADING_STOP_KINDS.has(o.kind) && !FROM_HMRC(o) && compareDates(o.opensOn, tradingStoppedOn) > 0)
}

/**
 * A VAT number or VAT history on file with no running VAT service (07 §24
 * item 4, DC-3): the plan problem's sentence, which the onboarding gaps
 * repeat word for word (C6.4a).
 */
export const VAT_EVIDENCE_WITHOUT_SERVICE = 'VAT number or VAT history on file but no VAT service: add the VAT service to work out the VAT return deadlines, or check the client’s VAT registration.'

/** A VAT number or a VAT return on file: evidence of VAT work, whether or not the service is running. */
const HAS_VAT_EVIDENCE = (f: DeadlineFacts): boolean => !!f.vatNumber?.trim() || f.hasVatHistory === true

/**
 * Services whose deadlines can't be worked out yet, and what's missing:
 * a year end, the VAT periods, an incorporation date, a pension's duties
 * start date, or a service that doesn't fit the type of client; and VAT
 * evidence with no VAT service, which gives no VAT return at all.
 */
export function deadlinePlanProblems(given: DeadlineFacts): PlanProblem[] {
  const f = withYearEndInUse(given)
  const out: PlanProblem[] = []
  const has = (key: string): boolean => serviceOf(f, key) !== null
  if (has('accounts')) {
    if (AT_COMPANIES_HOUSE(f) || f.type === 'charity') {
      if (!f.yearEnd) out.push({ service: 'accounts', kind: 'accounts', need: 'Add the year end to the client’s record to work out the accounts deadline.', fix: 'record' })
    }
  }
  if (has('ct600')) {
    if (!PAYS_CORPORATION_TAX(f)) out.push({ service: 'ct600', kind: 'ct600', need: 'Corporation Tax returns are for companies: check the type of client, or the Corporation Tax service.', fix: 'services' })
    else if (!f.yearEnd) out.push({ service: 'ct600', kind: 'ct600', need: 'Add the year end to the client’s record to work out the Corporation Tax deadlines.', fix: 'record' })
  }
  if (has('confirmation_statement') || has('company_secretarial')) {
    if (!AT_COMPANIES_HOUSE(f)) {
      if (has('confirmation_statement')) out.push({ service: 'confirmation_statement', kind: 'confirmation_statement', need: 'Confirmation statements are for companies and LLPs: check the type of client, or the service.', fix: 'services' })
    } else if (!f.incorporationDate && !usableMadeUpTo(f)) {
      out.push({ service: 'confirmation_statement', kind: 'confirmation_statement', need: 'Add the incorporation date to the client’s record to work out the confirmation statement deadline.', fix: 'record' })
    }
  }
  if (has('vat')) {
    // HMRC's periods stand in for a blank stagger (07 §27.4); offering to save it is the sync's.
    const fromHmrc = hmrcPeriods(f.hmrc?.vat).length > 0
    if (!f.vatStagger) {
      if (!fromHmrc) out.push({ service: 'vat', kind: 'vat_return', need: 'Add the VAT periods (the stagger) to the client’s record to work out the VAT return deadlines.', fix: 'record' })
    } else if (f.vatStagger === 'annual' && !f.yearEnd && !fromHmrc) out.push({ service: 'vat', kind: 'vat_return', need: 'Add the year end to the client’s record: an annual VAT return is taken to follow it.', fix: 'record' })
    // HMRC's final (9999) return with the service running past it: the service should end there (07 §27.4).
    const finalEnd = (f.hmrc?.vat?.obligations ?? []).filter((o) => o.marker === 'final' && parseCivilDate(o.end)).map((o) => o.end).sort(compareDates).pop()
    const vat = serviceOf(f, 'vat')
    if (finalEnd && !(vat?.endsOn && compareDates(vat.endsOn, finalEnd) <= 0)) {
      out.push({ service: 'vat', kind: 'vat_return', need: `HMRC shows a final VAT return for the period ending ${d(finalEnd)}: end the VAT service there, or check the client’s VAT registration.`, fix: 'services' })
    }
  } else if (HAS_VAT_EVIDENCE(f)) {
    out.push({ service: 'vat', kind: 'vat_return', need: VAT_EVIDENCE_WITHOUT_SERVICE, fix: 'services' })
  }
  if (has('self_assessment') && !(f.type === 'individual' || f.type === 'sole_trader')) {
    out.push({
      service: 'self_assessment',
      kind: 'self_assessment',
      need: f.type === 'partnership' ? 'A partnership files a Partnership return: use that service for the partnership, and Self Assessment on each partner’s own file.' : 'Self Assessment returns are for people: check the type of client, or use the Partnership return or Trust return service.',
      fix: 'services'
    })
  }
  if (has('partnership_return') && !(f.type === 'partnership' || f.type === 'llp')) {
    out.push({ service: 'partnership_return', kind: 'partnership_return', need: 'Partnership returns are for partnerships and LLPs: check the type of client, or the service.', fix: 'services' })
  }
  if (has('trust_return') && f.type !== 'trust') {
    out.push({ service: 'trust_return', kind: 'trust_return', need: 'Trust and estate returns are for trusts: check the type of client, or the service.', fix: 'services' })
  }
  if (has('mtd_income_tax') && (f.type === 'company' || f.type === 'llp' || f.type === 'charity')) {
    out.push({ service: 'mtd_income_tax', kind: 'mtd_update', need: 'Making Tax Digital for Income Tax is for sole traders, landlords and partners: check the type of client, or the service.', fix: 'services' })
  } else if (has('mtd_income_tax') && f.hmrc?.itsa) {
    // HMRC says the client is not signed up, or its latest year's status gives no quarterly updates: the projection stays (07 §27.4).
    const itsa = f.hmrc.itsa
    const latest = [...itsa.statuses].filter((s) => taxYearEndYear(s.taxYear) !== null).sort((a, b) => taxYearEndYear(b.taxYear)! - taxYearEndYear(a.taxYear)!)[0]
    if (itsa.state === 'not_enrolled' || (latest && !ITSA_MTD_STATUSES.has(latest.status))) {
      out.push({
        service: 'mtd_income_tax',
        kind: 'mtd_update',
        need: `Not signed up for Making Tax Digital for Income Tax (HMRC${itsa.asAt ? `, as at ${d(itsa.asAt)}` : ''}): check the client’s sign-up, or the service.`,
        fix: 'services'
      })
    }
  }
  if (has('pension') && !f.pensions.some((p) => p.dutiesStartDate)) {
    out.push({ service: 'pension', kind: 'pension_redeclaration', need: 'Add the workplace pension, with its duties start date, under Registers to work out the re-declaration deadlines.', fix: 'registers' })
  }
  return out
}

// ── When a deadline can be filed (the filing guard) ─────────────────────────

/**
 * Kinds whose return is about a period that must be over before it can be
 * made: accounts, CT600, VAT returns, SA100, SA800, SA900 and P11D. The
 * rest may be done early: a CT payment, the payroll year end (a final FPS
 * sent before 6 April), a confirmation statement (made up to an earlier
 * date), CIS, MTD updates, re-declarations and other deadlines.
 */
export const FILED_AFTER_PERIOD_END: ReadonlySet<DeadlineKind> = new Set<DeadlineKind>(['accounts', 'ct600', 'vat_return', 'self_assessment', 'partnership_return', 'trust_return', 'p11d'])

/**
 * The first day a deadline can be marked filed, or have an HMRC submission
 * linked to it: the day after its period ends for the kinds above, or null
 * for a kind that can be done at any time. Marking filed and the submission
 * log refuse a filing before it; the submission dialog shows a period still
 * running as an option it can't take.
 */
export function filingOpensOn(kind: DeadlineKind, periodEnd: CivilDate): CivilDate | null {
  return FILED_AFTER_PERIOD_END.has(kind) ? addDays(periodEnd, 1) : null
}

export interface EarlyFiling {
  /** True while the period is still running, so it can't be filed at all; false when it has ended, but the date given is on or before its last day. */
  running: boolean
  message: string
}

/**
 * Why a deadline can't be filed on `filedOn`, as things stand on `today`, or
 * null when it can: "This period ends on 31 Mar 2027; it can’t be filed
 * yet." while the period runs, and, once it has ended, a filing dated on or
 * before its last day.
 */
export function earlyFiling(kind: DeadlineKind, periodEnd: CivilDate, filedOn: CivilDate, today: CivilDate): EarlyFiling | null {
  const opens = filingOpensOn(kind, periodEnd)
  if (!opens) return null
  if (compareDates(today, opens) < 0) return { running: true, message: `This period ends on ${d(periodEnd)}; it can’t be filed yet.` }
  if (compareDates(filedOn, opens) < 0) return { running: false, message: `This period ended on ${d(periodEnd)}, so it can only have been filed after that.` }
  return null
}

// ── Deadlines added by hand ─────────────────────────────────────────────────

/** A deadline added by hand whose period ends within this many days of another of its kind needs a confirmation (07 §36.6, the §27.1 slot). */
export const NEAR_DUPLICATE_DAYS = 10

/**
 * The stored deadline a new one added by hand nearly repeats, or null: the
 * same kind, with a period ending within NEAR_DUPLICATE_DAYS of the new
 * one's (the nearest when there are several), in any status. The exact key
 * (kind, period end and source) is refused before this is asked, so a row
 * on it is not counted here.
 */
export function nearDuplicate<T extends { kind: DeadlineKind; periodEnd: CivilDate; source: string }>(candidate: { kind: DeadlineKind; periodEnd: CivilDate; source: string }, stored: readonly T[]): T | null {
  let best: { row: T; days: number } | null = null
  for (const row of stored) {
    if (row.kind !== candidate.kind) continue
    if (row.periodEnd === candidate.periodEnd && row.source === candidate.source) continue
    const days = Math.abs(daysBetween(row.periodEnd, candidate.periodEnd))
    if (days > NEAR_DUPLICATE_DAYS) continue
    if (!best || days < best.days) best = { row, days }
  }
  return best?.row ?? null
}

// ── How a deadline reads ────────────────────────────────────────────────────

export interface DeadlinePeriodParts {
  kind: DeadlineKind
  periodEnd: CivilDate
  periodStart?: CivilDate | null
  taxYear?: string | null
  title?: string | null
}

/** What the deadline is for, in a few words: 'Year ending 31 Mar 2026', 'Quarter ending 30 Sep 2026', '2025-26'. */
export function deadlinePeriod(p: DeadlinePeriodParts): string {
  switch (p.kind) {
    case 'accounts':
    case 'ct600':
    case 'ct_payment':
      return p.periodStart ? `${d(p.periodStart)} to ${d(p.periodEnd)}` : `Year ending ${d(p.periodEnd)}`
    case 'confirmation_statement':
      return `Made up to ${d(p.periodEnd)}`
    case 'vat_return':
      return `Period ending ${d(p.periodEnd)}`
    case 'self_assessment':
    case 'partnership_return':
    case 'trust_return':
    case 'payroll_year_end':
    case 'p11d':
      return p.taxYear ? `Tax year ${p.taxYear}` : `Tax year to ${d(p.periodEnd)}`
    case 'cis_return':
      return `Tax month to ${d(p.periodEnd)}`
    case 'mtd_update':
      return p.periodStart ? `${d(p.periodStart)} to ${d(p.periodEnd)}` : `Quarter to ${d(p.periodEnd)}`
    case 'pension_redeclaration':
      return `Re-enrolment ${d(p.periodEnd)}`
    case 'other':
      return p.title?.trim() || `Due ${d(p.periodEnd)}`
  }
}

export type DeadlineUrgency = 'overdue' | 'today' | 'soon' | 'upcoming'

/** Within this many days, an open deadline is "due soon". */
export const DUE_SOON_DAYS = 14

/** How pressing an open deadline is on `today`. */
export function deadlineUrgency(dueDate: CivilDate, today: CivilDate): DeadlineUrgency {
  const days = daysBetween(today, dueDate)
  if (days < 0) return 'overdue'
  if (days === 0) return 'today'
  return days <= DUE_SOON_DAYS ? 'soon' : 'upcoming'
}

/** '12 days overdue', 'Due today', 'Tomorrow', 'In 5 days', 'In 3 months', 'In 23 months', 'In 2 years'. */
export function dueInWords(dueDate: CivilDate, today: CivilDate): string {
  const days = daysBetween(today, dueDate)
  if (days === 0) return 'Due today'
  if (days === -1) return '1 day overdue'
  if (days < 0) return `${(-days).toLocaleString('en-GB')} days overdue`
  if (days === 1) return 'Tomorrow'
  if (days < 60) return `In ${days} days`
  const months = Math.round(days / 30.4)
  return months < 24 ? `In ${months} months` : `In ${Math.round(months / 12)} years`
}
