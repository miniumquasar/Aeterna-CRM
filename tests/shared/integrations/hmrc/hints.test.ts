/**
 * VAT penalties and HMRC's prompts as pure rules (P8.44; C9.14; 07 §26.1,
 * §30.2, KB §E6): the points line ("2 of 4 points; a £200 penalty at 4"),
 * the penalties summary, a return due with points at stake, and a payment
 * 3, 15 and 30 days late. Fixtures only: nothing reaches HMRC.
 */
import { describe, expect, it } from 'vitest'
import {
  LATE_SUBMISSION_PENALTY_PENCE,
  isPenaltyOrInterestCharge,
  latePaymentPrompt,
  penaltyPointsLine,
  pointsAtStake,
  returnDuePrompt,
  vatPenaltiesSummary,
  vatPrompts,
  type VatPenaltiesInput,
  type VatPromptLiability,
  type VatPromptObligation
} from '@shared/domain/hmrc/hints'

const PENALTIES: VatPenaltiesInput = { activePoints: 2, inactivePoints: 0, threshold: 4, chargesPence: 0, lppPostedPence: 0, lppEstimatedPence: 0 }

/** The quarter to 31 Mar 2026, due 7 May 2026. */
const OPEN: VatPromptObligation = { id: 12, periodStart: '2026-01-01', periodEnd: '2026-03-31', dueDate: '2026-05-07', status: 'open', goneSince: null }

/** £1,250.00 owed for that quarter, due 7 May 2026. */
const OWED: VatPromptLiability = { id: 7, periodStart: '2026-01-01', periodEnd: '2026-03-31', chargeType: 'VAT Return Debit Charge', outstandingPence: 125_000, dueDate: '2026-05-07' }

describe('penaltyPointsLine', () => {
  it('reads "2 of 4 points; a £200 penalty at 4"', () => {
    expect(penaltyPointsLine({ activePoints: 2, threshold: 4 })).toBe('2 of 4 points; a £200 penalty at 4')
    expect(LATE_SUBMISSION_PENALTY_PENCE).toBe(20_000)
  })

  it('says each late return costs £200 at the threshold', () => {
    expect(penaltyPointsLine({ activePoints: 4, threshold: 4 })).toBe('4 of 4 points; a £200 penalty for each late return')
  })

  it('counts points alone when HMRC gave no threshold', () => {
    expect(penaltyPointsLine({ activePoints: 1, threshold: null })).toBe('1 penalty point')
    expect(penaltyPointsLine({ activePoints: 0, threshold: null })).toBe('0 penalty points')
  })
})

describe('pointsAtStake', () => {
  it('names the next point, reaching the threshold, and being at it', () => {
    expect(pointsAtStake({ activePoints: 1, threshold: 4 })).toBe('Sent late, it adds a point: 2 of 4; a £200 penalty at 4.')
    expect(pointsAtStake({ activePoints: 3, threshold: 4 })).toBe('Sent late, it brings the client to 4 of 4 points and a £200 penalty.')
    expect(pointsAtStake({ activePoints: 4, threshold: 4 })).toBe('The client is at 4 of 4 points: sent late, it costs a £200 penalty.')
    expect(pointsAtStake(null)).toBe('Sent late, it earns a late-submission penalty point.')
  })
})

describe('vatPenaltiesSummary', () => {
  it('is null when HMRC has returned no penalties', () => {
    expect(vatPenaltiesSummary(null)).toBeNull()
  })

  it('flags points near and at the threshold', () => {
    expect(vatPenaltiesSummary(PENALTIES)).toMatchObject({ pointsLine: '2 of 4 points; a £200 penalty at 4', atOrNearThreshold: false, atThreshold: false, latePaymentLine: null, latePaymentAccruing: false })
    expect(vatPenaltiesSummary({ ...PENALTIES, activePoints: 3 })).toMatchObject({ atOrNearThreshold: true, atThreshold: false })
    expect(vatPenaltiesSummary({ ...PENALTIES, activePoints: 4, chargesPence: 20_000 })).toMatchObject({ atOrNearThreshold: true, atThreshold: true, lateSubmissionChargesPence: 20_000 })
  })

  it('words the late-payment penalties charged and building up', () => {
    expect(vatPenaltiesSummary({ ...PENALTIES, lppPostedPence: 1_234, lppEstimatedPence: 567 })?.latePaymentLine).toBe('£12.34 of late-payment penalties charged; £5.67 more building up')
    expect(vatPenaltiesSummary({ ...PENALTIES, lppEstimatedPence: 567 })).toMatchObject({ latePaymentLine: '£5.67 of late-payment penalties building up', latePaymentAccruing: true })
    expect(vatPenaltiesSummary({ ...PENALTIES, lppPostedPence: 1_234 })).toMatchObject({ latePaymentLine: '£12.34 of late-payment penalties charged', latePaymentAccruing: false })
  })
})

describe('returnDuePrompt: a return due with points at stake', () => {
  it('prompts for an open, ended period up to and on its due date', () => {
    const p = returnDuePrompt(OPEN, PENALTIES, '2026-04-20')
    expect(p).toMatchObject({ case: 'return_due_points_at_stake', key: 'return-due:obligation:12', subject: { kind: 'obligation', id: 12 }, tone: 'warning', daysLate: 0, dueDate: '2026-05-07' })
    expect(p?.title).toBe('VAT return due in 17 days')
    expect(p?.body).toBe('The return for 1 January 2026 to 31 March 2026 is due by 7 May 2026. Sent late, it adds a point: 3 of 4; a £200 penalty at 4.')
    expect(returnDuePrompt(OPEN, PENALTIES, '2026-05-06')?.title).toBe('VAT return due tomorrow')
    expect(returnDuePrompt(OPEN, PENALTIES, '2026-05-07')).toMatchObject({ title: 'VAT return due today', tone: 'danger' })
  })

  it('is pressing when one more point reaches the threshold', () => {
    expect(returnDuePrompt(OPEN, { activePoints: 3, threshold: 4 }, '2026-04-20')?.tone).toBe('danger')
  })

  it('stays quiet before the period ends, after the due date, once filed, or once HMRC stops returning it', () => {
    expect(returnDuePrompt(OPEN, PENALTIES, '2026-03-31')).toBeNull()
    expect(returnDuePrompt(OPEN, PENALTIES, '2026-05-08')).toBeNull()
    expect(returnDuePrompt({ ...OPEN, status: 'fulfilled' }, PENALTIES, '2026-04-20')).toBeNull()
    expect(returnDuePrompt({ ...OPEN, goneSince: '2026-04-10T08:00:00.000Z' }, PENALTIES, '2026-04-20')).toBeNull()
  })
})

describe('latePaymentPrompt: a payment 3, 15 and 30 days late', () => {
  it('says nothing for the first two days late', () => {
    expect(latePaymentPrompt(OWED, '2026-05-07')).toBeNull()
    expect(latePaymentPrompt(OWED, '2026-05-09')).toBeNull()
  })

  it('at 3 days late, gives the last penalty-free day', () => {
    const p = latePaymentPrompt(OWED, '2026-05-10')
    expect(p).toMatchObject({ case: 'payment_3_days_late', key: 'payment-3:liability:7', subject: { kind: 'liability', id: 7 }, tone: 'warning', daysLate: 3 })
    expect(p?.title).toBe('VAT payment 3 days late')
    expect(p?.body).toBe('£1,250.00 of VAT for 1 January 2026 to 31 March 2026 was due on 7 May 2026. Paid by 22 May 2026, or with a Time to Pay arrangement agreed by then, HMRC charges no late-payment penalty.')
    expect(latePaymentPrompt(OWED, '2026-05-21')?.case).toBe('payment_3_days_late')
  })

  it('at 15 days late, says today is the last penalty-free day, then that the first penalty is charged', () => {
    const on = latePaymentPrompt(OWED, '2026-05-22')
    expect(on).toMatchObject({ case: 'payment_15_days_late', key: 'payment-15:liability:7', tone: 'danger', daysLate: 15 })
    expect(on?.body).toContain('Today is the last day to pay, or agree a Time to Pay arrangement, without a late-payment penalty.')
    const after = latePaymentPrompt(OWED, '2026-05-23')
    expect(after?.case).toBe('payment_15_days_late')
    expect(after?.body).toContain('HMRC charges a first late-payment penalty on what was unpaid on 22 May 2026. Paid by 6 June 2026, it goes no further.')
  })

  it('at 30 days late, warns of the second part and the daily second penalty', () => {
    const on = latePaymentPrompt(OWED, '2026-06-06')
    expect(on).toMatchObject({ case: 'payment_30_days_late', key: 'payment-30:liability:7', tone: 'danger', daysLate: 30 })
    expect(on?.body).toContain('Today is the last day before HMRC adds a second part')
    const after = latePaymentPrompt(OWED, '2026-07-01')
    expect(after).toMatchObject({ case: 'payment_30_days_late', daysLate: 55, title: 'VAT payment 55 days late' })
    expect(after?.body).toContain('a second penalty builds up daily')
  })

  it('stays quiet when nothing is owed, no due date is given, or the charge is a penalty or interest', () => {
    expect(latePaymentPrompt({ ...OWED, outstandingPence: 0 }, '2026-06-06')).toBeNull()
    expect(latePaymentPrompt({ ...OWED, outstandingPence: null }, '2026-06-06')).toBeNull()
    expect(latePaymentPrompt({ ...OWED, dueDate: null }, '2026-06-06')).toBeNull()
    expect(latePaymentPrompt({ ...OWED, chargeType: 'VAT Late Payment Penalty' }, '2026-06-06')).toBeNull()
    expect(latePaymentPrompt({ ...OWED, chargeType: 'VAT Default Interest' }, '2026-06-06')).toBeNull()
  })

  it('names a period HMRC gave only an end for', () => {
    expect(latePaymentPrompt({ ...OWED, periodStart: null }, '2026-05-10')?.body).toContain('for the period ending 31 March 2026 was due')
  })
})

describe('isPenaltyOrInterestCharge', () => {
  it('tells penalty and interest charges from VAT charges', () => {
    for (const c of ['VAT Late Payment Penalty', 'VAT Late Submission Pen', 'VAT LPP1', 'VAT Default Interest']) expect(isPenaltyOrInterestCharge(c)).toBe(true)
    for (const c of ['VAT Return Debit Charge', 'VAT Central Assessment', "VAT Officer's Assessment"]) expect(isPenaltyOrInterestCharge(c)).toBe(false)
  })
})

describe('vatPrompts', () => {
  it('puts the most pressing first, with stable keys a second run repeats', () => {
    const input = {
      obligations: [OPEN, { ...OPEN, id: 13, periodStart: '2026-04-01', periodEnd: '2026-06-30', dueDate: '2026-08-07' }],
      liabilities: [OWED, { ...OWED, id: 8, outstandingPence: 0 }],
      penalties: PENALTIES,
      today: '2026-07-10'
    }
    const prompts = vatPrompts(input)
    expect(prompts.map((p) => p.key)).toEqual(['payment-30:liability:7', 'return-due:obligation:13'])
    expect(vatPrompts(input).map((p) => p.key)).toEqual(prompts.map((p) => p.key))
  })

  it('gives nothing when nothing is due or late', () => {
    expect(vatPrompts({ obligations: [], liabilities: [], penalties: null, today: '2026-07-10' })).toEqual([])
  })
})
