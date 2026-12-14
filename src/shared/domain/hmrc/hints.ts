/**
 * VAT penalties and HMRC's prompts, as pure rules (07 §26.1 pure rules,
 * §30.2 penalty points and late-payment penalties, KB §E6; C9.14). The
 * client file's HMRC tab shows them (PenaltiesView.tsx), and the
 * `hmrc.vatPrompt` notice (C9.14a) sends the same prompts to the client's
 * assignee, deduped by each prompt's `key`.
 *
 * The prompts are KB §E6's:
 *
 *  - **a return due with points at stake**: an open period that has ended
 *    and is not yet past its due date. A return sent late earns a
 *    late-submission point; at HMRC's threshold (4 for quarterly returns)
 *    HMRC charges a £200 penalty, and another £200 for each late return
 *    while the points stay at the threshold;
 *  - **a payment 3, 15 and 30 days late**: VAT still owed after its due
 *    date. Paid (or a Time to Pay arrangement agreed) by day 15, HMRC
 *    charges no late-payment penalty; from day 16 a first penalty is worked
 *    out on what was unpaid on day 15; from day 31 the first penalty grows
 *    by a second part, worked out on what was unpaid on day 30, and a second
 *    penalty builds up daily until the VAT is paid. Day 1 is the day after
 *    the due date. No rate is quoted here: HMRC sets the rates and has
 *    changed them; the amounts shown are HMRC's own (`lpp_posted_pence`,
 *    `lpp_estimated_pence`, 05 §6.3.8).
 *
 * A charge that is itself a penalty or interest earns no late-payment
 * penalty, so it gets no payment prompt. A penalty never changes a
 * deadline's status (07 §27.3); nothing here touches a deadline.
 *
 * Pure: no Node or browser APIs, no network. A period is named by its dates,
 * never its period key.
 */
import { addDays, compareDates, daysBetween, formatCivilDate, type CivilDate } from '../dates'
import { formatPence } from '../money'

/** HMRC's late-submission penalty for VAT, charged at the threshold: £200. */
export const LATE_SUBMISSION_PENALTY_PENCE = 20_000

/** The days late at which a payment prompt starts (KB §E6). */
export const PAYMENT_PROMPT_DAYS = [3, 15, 30] as const

/** The last day late on which paying in full still avoids a late-payment penalty. */
export const PENALTY_FREE_DAYS = 15
/** The last day late before the first penalty's second part and the daily second penalty. */
export const SECOND_PENALTY_DAYS = 30

export type VatPromptCase = 'return_due_points_at_stake' | 'payment_3_days_late' | 'payment_15_days_late' | 'payment_30_days_late'

export type VatPromptTone = 'warning' | 'danger'

/** The late-submission points, as HMRC last gave them. */
export interface VatPointsInput {
  activePoints: number
  /** The points at which a penalty is charged; null when HMRC gave no late-submission summary. */
  threshold: number | null
}

/** The penalties summary, as HMRC last gave it (HmrcVatPenaltiesInfo). */
export interface VatPenaltiesInput extends VatPointsInput {
  inactivePoints: number
  chargesPence: number
  lppPostedPence: number
  lppEstimatedPence: number
}

/** An obligation, as the record holds it (HmrcVatObligationInfo). */
export interface VatPromptObligation {
  id: number
  periodStart: CivilDate
  periodEnd: CivilDate
  dueDate: CivilDate
  status: 'open' | 'fulfilled'
  /** Since when HMRC has stopped returning it; null while HMRC returns it. */
  goneSince: string | null
}

/** A liability, as the record holds it (HmrcVatLiabilityInfo). */
export interface VatPromptLiability {
  id: number
  periodStart: CivilDate | null
  periodEnd: CivilDate | null
  chargeType: string
  outstandingPence: number | null
  dueDate: CivilDate | null
}

export interface VatPromptInput {
  obligations: readonly VatPromptObligation[]
  liabilities: readonly VatPromptLiability[]
  penalties: VatPenaltiesInput | null
  today: CivilDate
}

/** One of HMRC's prompts, ready to show or to send. */
export interface VatPrompt {
  case: VatPromptCase
  /** Stable per subject and case (`return-due:obligation:12`, `payment-15:liability:7`): the notice's dedupe key. */
  key: string
  subject: { kind: 'obligation' | 'liability'; id: number }
  tone: VatPromptTone
  title: string
  body: string
  /** The return's or the payment's due date. */
  dueDate: CivilDate
  /** Days past the due date: 0 for a return not yet due. */
  daysLate: number
}

/** The penalties summary as the tab shows it. */
export interface VatPenaltiesSummary {
  /** "2 of 4 points; a £200 penalty at 4". */
  pointsLine: string
  activePoints: number
  inactivePoints: number
  threshold: number | null
  /** One more late return reaches the threshold, or the points are already there. */
  atOrNearThreshold: boolean
  /** The points are at the threshold: each late return costs £200. */
  atThreshold: boolean
  /** Late-submission penalties charged, in pence. */
  lateSubmissionChargesPence: number
  /** Late-payment penalties charged, in pence. */
  latePaymentPostedPence: number
  /** Late-payment penalties still building up, in pence. */
  latePaymentEstimatedPence: number
  /** Late-payment penalties are still building up. */
  latePaymentAccruing: boolean
  /** "£12.34 of late-payment penalties charged; £5.67 more building up", or null with none. */
  latePaymentLine: string | null
}

const PENALTY_TEXT = formatPence(LATE_SUBMISSION_PENALTY_PENCE, { whole: true })

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const date = (d: CivilDate): string => formatCivilDate(d, 'long')

/** "2 of 4 points; a £200 penalty at 4" (07 §30.2). */
export function penaltyPointsLine(p: VatPointsInput): string {
  const active = Math.max(0, p.activePoints)
  if (p.threshold === null) return plural(active, 'penalty point', 'penalty points')
  if (active >= p.threshold) return `${active} of ${p.threshold} points; a ${PENALTY_TEXT} penalty for each late return`
  return `${active} of ${p.threshold} points; a ${PENALTY_TEXT} penalty at ${p.threshold}`
}

/** What one more late return does to the points. */
export function pointsAtStake(p: VatPointsInput | null): string {
  if (p === null || p.threshold === null) return 'Sent late, it earns a late-submission penalty point.'
  const active = Math.max(0, p.activePoints)
  if (active >= p.threshold) return `The client is at ${active} of ${p.threshold} points: sent late, it costs a ${PENALTY_TEXT} penalty.`
  if (active + 1 >= p.threshold) return `Sent late, it brings the client to ${p.threshold} of ${p.threshold} points and a ${PENALTY_TEXT} penalty.`
  return `Sent late, it adds a point: ${active + 1} of ${p.threshold}; a ${PENALTY_TEXT} penalty at ${p.threshold}.`
}

/** The penalties summary the tab shows; null when HMRC has returned none. */
export function vatPenaltiesSummary(p: VatPenaltiesInput | null): VatPenaltiesSummary | null {
  if (p === null) return null
  const active = Math.max(0, p.activePoints)
  const atThreshold = p.threshold !== null && active >= p.threshold
  const posted = Math.max(0, p.lppPostedPence)
  const estimated = Math.max(0, p.lppEstimatedPence)
  const parts: string[] = []
  if (posted > 0) parts.push(`${formatPence(posted)} of late-payment penalties charged`)
  if (estimated > 0) parts.push(posted > 0 ? `${formatPence(estimated)} more building up` : `${formatPence(estimated)} of late-payment penalties building up`)
  return {
    pointsLine: penaltyPointsLine(p),
    activePoints: active,
    inactivePoints: Math.max(0, p.inactivePoints),
    threshold: p.threshold,
    atOrNearThreshold: p.threshold !== null && active + 1 >= p.threshold,
    atThreshold,
    lateSubmissionChargesPence: Math.max(0, p.chargesPence),
    latePaymentPostedPence: posted,
    latePaymentEstimatedPence: estimated,
    latePaymentAccruing: estimated > 0,
    latePaymentLine: parts.length > 0 ? parts.join('; ') : null
  }
}

/** A charge that is itself a penalty or interest: it earns no late-payment penalty. */
export function isPenaltyOrInterestCharge(chargeType: string): boolean {
  return /penalt|\bpen\b|interest|\blpp\d?\b|\blsp\b/i.test(chargeType)
}

/** "1 January to 31 March 2026", or what is known of the period. */
function periodText(start: CivilDate | null, end: CivilDate | null): string {
  if (start && end) return `${date(start)} to ${date(end)}`
  if (end) return `the period ending ${date(end)}`
  return 'a period HMRC didn’t name'
}

/** The return due prompt for an open, ended period not yet past its due date; null otherwise. */
export function returnDuePrompt(o: VatPromptObligation, penalties: VatPointsInput | null, today: CivilDate): VatPrompt | null {
  if (o.status !== 'open' || o.goneSince !== null) return null
  if (compareDates(o.periodEnd, today) >= 0) return null
  if (compareDates(o.dueDate, today) < 0) return null
  const daysLeft = daysBetween(today, o.dueDate)
  const when = daysLeft === 0 ? 'today' : daysLeft === 1 ? 'tomorrow' : `in ${daysLeft} days`
  const nearOrAt = penalties !== null && penalties.threshold !== null && Math.max(0, penalties.activePoints) + 1 >= penalties.threshold
  return {
    case: 'return_due_points_at_stake',
    key: `return-due:obligation:${o.id}`,
    subject: { kind: 'obligation', id: o.id },
    tone: nearOrAt || daysLeft <= 7 ? 'danger' : 'warning',
    title: `VAT return due ${when}`,
    body: `The return for ${periodText(o.periodStart, o.periodEnd)} is due by ${date(o.dueDate)}. ${pointsAtStake(penalties)}`,
    dueDate: o.dueDate,
    daysLate: 0
  }
}

/** The payment prompt for VAT still owed 3, 15 or 30 days or more after its due date; null otherwise. */
export function latePaymentPrompt(l: VatPromptLiability, today: CivilDate): VatPrompt | null {
  if (l.dueDate === null || (l.outstandingPence ?? 0) <= 0 || isPenaltyOrInterestCharge(l.chargeType)) return null
  const daysLate = daysBetween(l.dueDate, today)
  if (daysLate < PAYMENT_PROMPT_DAYS[0]) return null
  const owed = formatPence(l.outstandingPence)
  const what = `${owed} of VAT for ${periodText(l.periodStart, l.periodEnd)} was due on ${date(l.dueDate)}`
  const day15 = addDays(l.dueDate, PENALTY_FREE_DAYS)
  const day30 = addDays(l.dueDate, SECOND_PENALTY_DAYS)
  const late = plural(daysLate, 'day', 'days')
  if (daysLate >= SECOND_PENALTY_DAYS) {
    return {
      case: 'payment_30_days_late',
      key: `payment-30:liability:${l.id}`,
      subject: { kind: 'liability', id: l.id },
      tone: 'danger',
      title: `VAT payment ${late} late`,
      body:
        daysLate === SECOND_PENALTY_DAYS
          ? `${what}. Today is the last day before HMRC adds a second part to the first late-payment penalty and starts a second penalty that builds up daily.`
          : `${what}. HMRC’s first late-payment penalty now has its second part, and a second penalty builds up daily until the VAT is paid or a Time to Pay arrangement is agreed.`,
      dueDate: l.dueDate,
      daysLate
    }
  }
  if (daysLate >= PENALTY_FREE_DAYS) {
    return {
      case: 'payment_15_days_late',
      key: `payment-15:liability:${l.id}`,
      subject: { kind: 'liability', id: l.id },
      tone: 'danger',
      title: `VAT payment ${late} late`,
      body:
        daysLate === PENALTY_FREE_DAYS
          ? `${what}. Today is the last day to pay, or agree a Time to Pay arrangement, without a late-payment penalty.`
          : `${what}. HMRC charges a first late-payment penalty on what was unpaid on ${date(day15)}. Paid by ${date(day30)}, it goes no further.`,
      dueDate: l.dueDate,
      daysLate
    }
  }
  return {
    case: 'payment_3_days_late',
    key: `payment-3:liability:${l.id}`,
    subject: { kind: 'liability', id: l.id },
    tone: 'warning',
    title: `VAT payment ${late} late`,
    body: `${what}. Paid by ${date(day15)}, or with a Time to Pay arrangement agreed by then, HMRC charges no late-payment penalty.`,
    dueDate: l.dueDate,
    daysLate
  }
}

/** Every prompt for the client, the most pressing first: danger before warning, then the earliest due date. */
export function vatPrompts(input: VatPromptInput): VatPrompt[] {
  const prompts: VatPrompt[] = []
  for (const o of input.obligations) {
    const p = returnDuePrompt(o, input.penalties, input.today)
    if (p) prompts.push(p)
  }
  for (const l of input.liabilities) {
    const p = latePaymentPrompt(l, input.today)
    if (p) prompts.push(p)
  }
  const rank = (t: VatPromptTone): number => (t === 'danger' ? 0 : 1)
  return prompts.sort((a, b) => rank(a.tone) - rank(b.tone) || compareDates(a.dueDate, b.dueDate) || a.key.localeCompare(b.key))
}
