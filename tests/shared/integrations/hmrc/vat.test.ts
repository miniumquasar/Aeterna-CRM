/**
 * The pure VAT rules (P8.37; C9.7; 07 §26.1, §27.3, §30.3): the 9-digit
 * VRN the VAT (MTD) paths take, and the nine boxes' arithmetic in whole
 * pence. No network: nothing here reaches HMRC.
 */
import { describe, expect, it } from 'vitest'
import { isMtdVrn, vrnForMtd } from '@shared/domain/hmrc/identifiers'
import {
  VAT_BOXES,
  VAT_BOX_FIELDS,
  VAT_BOX_RANGES,
  box3For,
  box5For,
  checkVatBox,
  checkVatReturnBoxes,
  vatReturnAmounts,
  vatReturnBoxesOk,
  vatReturnDirection,
  withDerivedBoxes,
  type VatReturnBoxes
} from '@shared/domain/hmrc/vat-return'
import { isKnownHmrcErrorCode } from '@shared/domain/hmrc/errors'

/** A return that passes every rule: £1,000.00 + £50.00 due, £400.25 reclaimed. */
const GOOD: VatReturnBoxes = {
  box1: 100_000,
  box2: 5_000,
  box3: 105_000,
  box4: 40_025,
  box5: 64_975,
  box6: 500_000,
  box7: 200_000,
  box8: 0,
  box9: 0
}

describe('the VRN for VAT (MTD) paths', () => {
  it('strips GB, spaces and case and gives nine digits', () => {
    for (const raw of ['GB123456782', 'GB 123 4567 82', 'gb123456782', '123456782', ' 123-456-782 ']) {
      expect(vrnForMtd(raw)).toEqual({ ok: true, vrn: '123456782', checkDigitsOk: true })
    }
  })

  it('reports failing check digits without refusing the number', () => {
    expect(vrnForMtd('GB123456789')).toEqual({ ok: true, vrn: '123456789', checkDigitsOk: false })
  })

  it('does not send XI, 12-digit, GD or HA forms: invalid_identifier', () => {
    for (const raw of ['XI123456782', 'xi 123 4567 82', 'GB123456782001', '123456782001', 'GBGD001', 'GD001', 'GBHA500', 'HA599']) {
      const r = vrnForMtd(raw)
      expect(r.ok, raw).toBe(false)
      if (!r.ok) {
        expect(r.state).toBe('invalid_identifier')
        expect(r.reason).toMatch(/^[A-Z].*\.$/)
      }
    }
  })

  it('refuses anything else that is not nine digits: invalid_identifier', () => {
    for (const raw of ['12345678', '1234567890', 'GB12345678A', 'FR123456782', 'GB']) {
      const r = vrnForMtd(raw)
      expect(r.ok, raw).toBe(false)
    }
    const r = vrnForMtd('12345678')
    expect(!r.ok && r.state).toBe('invalid_identifier')
  })

  it('gives missing_identifier for a blank number', () => {
    for (const raw of [null, undefined, '', '   ', 'GB']) {
      const r = vrnForMtd(raw)
      expect(!r.ok && r.state, String(raw)).toBe('missing_identifier')
    }
  })

  it('never puts the number in a refusal reason', () => {
    const r = vrnForMtd('XI123456782')
    expect(!r.ok && r.reason).not.toContain('123456782')
  })

  it('knows the path form', () => {
    expect(isMtdVrn('123456782')).toBe(true)
    expect(isMtdVrn('GB123456782')).toBe(false)
    expect(isMtdVrn('12345678')).toBe(false)
  })
})

describe('the VAT box rules, in whole pence', () => {
  it('passes a return that follows every rule', () => {
    expect(checkVatReturnBoxes(GOOD)).toEqual([])
    expect(vatReturnBoxesOk(GOOD)).toBe(true)
  })

  it('works out box 3 = box 1 + box 2 and box 5 = |box 3 − box 4|', () => {
    expect(box3For(100_000, 5_000)).toBe(105_000)
    expect(box3For(-1_000, 250)).toBe(-750)
    expect(box5For(105_000, 40_025)).toBe(64_975)
    expect(box5For(40_025, 105_000)).toBe(64_975)
    expect(Object.is(box5For(500, 500), 0)).toBe(true)
    expect(vatReturnDirection(105_000, 40_025)).toBe('pay')
    expect(vatReturnDirection(10, 40_025)).toBe('reclaim')
    expect(vatReturnDirection(10, 10)).toBe('nil')
    const { box3, box5, ...rest } = GOOD
    expect(withDerivedBoxes(rest)).toEqual(GOOD)
    expect([box3, box5]).toEqual([105_000, 64_975])
  })

  it('adds without drifting where pounds as floats would', () => {
    // 0.1 + 0.2 in pounds is 0.30000000000000004; in pence it is exact.
    expect(box3For(10, 20)).toBe(30)
    expect(checkVatReturnBoxes({ ...GOOD, box1: 10, box2: 20, box3: 30, box4: 0, box5: 30 })).toEqual([])
  })

  it('refuses box 3 that is not box 1 + box 2 (VAT_TOTAL_VALUE)', () => {
    const problems = checkVatReturnBoxes({ ...GOOD, box3: 105_001, box5: 64_976 })
    expect(problems.map((p) => [p.box, p.kind, p.hmrcCode])).toEqual([['box3', 'box3_total', 'VAT_TOTAL_VALUE']])
    expect(problems[0].message).toBe('Box 3 must be the total of boxes 1 and 2: £1,050.00.')
  })

  it('refuses box 5 that is not |box 3 − box 4| (VAT_NET_VALUE), including a signed difference', () => {
    const problems = checkVatReturnBoxes({ ...GOOD, box5: 64_974 })
    expect(problems.map((p) => [p.box, p.kind, p.hmrcCode])).toEqual([['box5', 'box5_net', 'VAT_NET_VALUE']])
    expect(problems[0].message).toBe('Box 5 must be the difference between boxes 3 and 4: £649.75.')
    // A repayment: box 4 above box 3, so box 5 is still positive.
    const repay = { ...GOOD, box4: 205_000, box5: 100_000 }
    expect(checkVatReturnBoxes(repay)).toEqual([])
    expect(checkVatBox('box5', -100_000)?.kind).toBe('out_of_range')
  })

  it('holds HMRC’s ranges for each box', () => {
    expect(VAT_BOX_RANGES.box1).toEqual({ minPence: -999_999_999_999_999, maxPence: 999_999_999_999_999, wholePounds: false })
    expect(VAT_BOX_RANGES.box5).toEqual({ minPence: 0, maxPence: 9_999_999_999_999, wholePounds: false })
    expect(VAT_BOX_RANGES.box6).toEqual({ minPence: -999_999_999_999_900, maxPence: 999_999_999_999_900, wholePounds: true })
    for (const box of VAT_BOXES) {
      const r = VAT_BOX_RANGES[box]
      expect(Number.isSafeInteger(r.minPence) && Number.isSafeInteger(r.maxPence)).toBe(true)
      expect(checkVatBox(box, r.minPence), box).toBeNull()
      expect(checkVatBox(box, r.maxPence), box).toBeNull()
      const step = r.wholePounds ? 100 : 1
      expect(checkVatBox(box, r.maxPence + step)?.kind, box).toBe('out_of_range')
      expect(checkVatBox(box, r.minPence - step)?.kind, box).toBe('out_of_range')
    }
    expect(checkVatBox('box1', 1_000_000_000_000_000)?.message).toBe('Box 1 must be between −£9,999,999,999,999.99 and £9,999,999,999,999.99.')
    expect(checkVatBox('box6', 1_000_000_000_000_000)?.message).toBe('Box 6 must be between −£9,999,999,999,999 and £9,999,999,999,999.')
    expect(checkVatBox('box5', -1)?.message).toBe('Box 5 must be between £0.00 and £99,999,999,999.99.')
  })

  it('allows negative amounts in boxes 1 to 4 and 6 to 9', () => {
    expect(checkVatReturnBoxes({ ...GOOD, box1: -100_000, box3: -95_000, box5: 135_025, box6: -500_000 })).toEqual([])
  })

  it('wants whole pounds in boxes 6 to 9, and pence anywhere in 1 to 5', () => {
    for (const box of ['box6', 'box7', 'box8', 'box9'] as const) {
      const p = checkVatBox(box, 500_050)
      expect(p?.kind, box).toBe('not_whole_pounds')
      expect(p?.hmrcCode).toBe('INVALID_MONETARY_AMOUNT')
      expect(checkVatBox(box, -50)?.kind, box).toBe('not_whole_pounds')
    }
    for (const box of ['box1', 'box2', 'box3', 'box4', 'box5'] as const) expect(checkVatBox(box, 12_345), box).toBeNull()
  })

  it('refuses a missing box and an amount that is not whole pence', () => {
    expect(checkVatBox('box2', null)?.kind).toBe('missing')
    expect(checkVatBox('box2', undefined)?.message).toBe('Enter box 2; use 0 if there is nothing to declare.')
    expect(checkVatBox('box1', 12.5)?.kind).toBe('not_pence')
    expect(checkVatBox('box1', Number.NaN)?.kind).toBe('not_pence')
    expect(checkVatBox('box1', Number.POSITIVE_INFINITY)?.kind).toBe('not_pence')
  })

  it('checks the totals only when the boxes they use are fine, and lists problems in box order', () => {
    const problems = checkVatReturnBoxes({ ...GOOD, box1: null, box9: 1, box5: 1 })
    expect(problems.map((p) => [p.box, p.kind])).toEqual([
      ['box1', 'missing'],
      ['box5', 'box5_net'],
      ['box9', 'not_whole_pounds']
    ])
    expect(checkVatReturnBoxes({})).toHaveLength(9)
  })

  it('names only codes HMRC documents, each a plain sentence', () => {
    const problems = [
      ...checkVatReturnBoxes({ ...GOOD, box3: 1, box6: 1 }),
      checkVatBox('box1', 0.5),
      checkVatBox('box1', 1e18)
    ].filter((p) => p !== null)
    for (const p of problems) {
      if (p.hmrcCode) expect(isKnownHmrcErrorCode(p.hmrcCode), p.hmrcCode).toBe(true)
      expect(p.message).toMatch(/^[A-Z].*\.$/)
    }
  })
})

describe('the amounts HMRC’s submit-return body takes', () => {
  it('gives pounds under HMRC’s field names, exactly as two-place decimals', () => {
    const body = vatReturnAmounts({ ...GOOD, box1: 10, box2: 20, box3: 30, box4: 40_025, box5: 39_995 })
    expect(Object.keys(body)).toEqual(VAT_BOXES.map((b) => VAT_BOX_FIELDS[b]))
    expect(JSON.stringify(body)).toBe(
      '{"vatDueSales":0.1,"vatDueAcquisitions":0.2,"totalVatDue":0.3,"vatReclaimedCurrPeriod":400.25,"netVatDue":399.95,' +
        '"totalValueSalesExVAT":5000,"totalValuePurchasesExVAT":2000,"totalValueGoodsSuppliedExVAT":0,"totalAcquisitionsExVAT":0}'
    )
  })

  it('prints the largest amounts exactly', () => {
    const max = VAT_BOX_RANGES.box1.maxPence
    const body = vatReturnAmounts({ ...GOOD, box1: max, box2: 0, box3: max, box4: max, box5: 0, box6: VAT_BOX_RANGES.box6.maxPence })
    expect(JSON.stringify(body)).toContain('"vatDueSales":9999999999999.99')
    expect(JSON.stringify(body)).toContain('"totalValueSalesExVAT":9999999999999,')
  })

  it('refuses boxes that break a rule', () => {
    expect(() => vatReturnAmounts({ ...GOOD, box3: 1 })).toThrow(/Box 3 must be the total/)
    expect(() => vatReturnAmounts({ ...GOOD, box6: 1 })).toThrow(/whole pounds/)
  })

  it('never sends a negative zero', () => {
    expect(Object.is(vatReturnAmounts({ ...GOOD, box8: -0 }).totalValueGoodsSuppliedExVAT, 0)).toBe(true)
  })
})
