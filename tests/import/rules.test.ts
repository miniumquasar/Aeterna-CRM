import { describe, expect, it } from 'vitest'
import {
  accountsDue, addMonths, addMonthsCorresponding, aeRedeclaration, confirmationStatementDue, ct600Due, ctPaymentDue,
  p11dDue, selfAssessmentDue, taxYearEnd, vatReturnDue
} from '../../src/main/import/core/rules'

describe('civil dates', () => {
  it('clamps month arithmetic', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29')
    expect(addMonths('2026-03-15', -3)).toBe('2025-12-15')
  })
  it('maps month-end to month-end for corresponding dates', () => {
    expect(addMonthsCorresponding('2026-02-28', 9)).toBe('2026-11-30')
    expect(addMonthsCorresponding('2026-04-30', 1)).toBe('2026-05-31')
  })
})

describe('statutory rules', () => {
  it('accounts: 9 months after the ARD, corresponding date', () => {
    expect(accountsDue('2026-02-28')).toBe('2026-11-30') // the workbook's own example
    expect(accountsDue('2025-03-31')).toBe('2025-12-31')
  })
  it('first accounts over 12 months: later of inc + 21 months and ARD + 3 months', () => {
    expect(accountsDue('2020-02-29', { firstAccounts: true, incorporated: '2019-02-14' })).toBe('2020-11-14')
    // first period of 12 months or less falls back to ARD + 9 months
    expect(accountsDue('2019-12-31', { firstAccounts: true, incorporated: '2019-02-14' })).toBe('2020-09-30')
  })
  it('confirmation statement: 14 days after the confirmation date', () => {
    expect(confirmationStatementDue('2026-02-10')).toBe('2026-02-24')
  })
  it('CT600 12 months; CT payment 9 months and a day', () => {
    expect(ct600Due('2025-03-31')).toBe('2026-03-31')
    expect(ctPaymentDue('2025-03-31')).toBe('2026-01-01')
    expect(ctPaymentDue('2025-12-31')).toBe('2026-10-01')
  })
  it('VAT: month-end periods run to the 7th of the second month', () => {
    expect(vatReturnDue('2025-12-31')).toBe('2026-02-07') // workbook example
    expect(vatReturnDue('2026-04-30')).toBe('2026-06-07') // a naive "+1 month +7 days" gives 6 June
    expect(vatReturnDue('2026-03-15')).toBe('2026-04-22') // non-standard period
  })
  it('SA and P11D from the tax year', () => {
    expect(taxYearEnd('2016-17')).toBe('2017-04-05')
    expect(selfAssessmentDue('2016-17')).toBe('2018-01-31')
    expect(p11dDue('2025-26')).toBe('2026-07-06')
    expect(selfAssessmentDue('2016-18')).toBeNull()
  })
  it('AE re-declaration matches TPR\u2019s worked examples and rolls every 3 years', () => {
    // TPR: duties start 1 June 2020 → anniversary 1 June 2023 → deadline 31 October 2023
    expect(aeRedeclaration('2020-06-01', '2023-01-01').current).toEqual({ cycle: 1, anniversary: '2023-06-01', deadline: '2023-10-31' })
    // TPR: re-enrolment 1 Nov 2021 → anniversary 1 Nov 2024 → deadline 31 March 2025
    expect(aeRedeclaration('2018-11-01', '2024-12-01').current.deadline).toBe('2025-03-31')
    const r = aeRedeclaration('2017-07-01', '2026-10-02')
    expect(r.current.anniversary).toBe('2026-07-01')
    expect(r.current.deadline).toBe('2026-11-30')
    expect(aeRedeclaration('2017-04-01', '2026-10-02').recentlyPassed?.deadline).toBe('2026-08-31')
  })
})
