/**
 * The nine boxes of a VAT return and their rules, in whole pence (07 §26.1
 * pure rules, §30.3 "Enter"; C9.7). The VAT return dialog runs these checks
 * live as the boxes are typed, and the submit flow runs them again before
 * anything is sent, so a return HMRC would refuse (`VAT_TOTAL_VALUE`,
 * `VAT_NET_VALUE`, `INVALID_MONETARY_AMOUNT`) is caught first.
 *
 * - box 3 = box 1 + box 2
 * - box 5 = |box 3 − box 4|
 * - HMRC's ranges (VAT (MTD) 1.0, submit return): boxes 1 to 4 from
 *   −£9,999,999,999,999.99 to £9,999,999,999,999.99; box 5 from £0 to
 *   £99,999,999,999.99; boxes 6 to 9 from −£9,999,999,999,999 to
 *   £9,999,999,999,999 in whole pounds
 *
 * Every amount is an integer number of pence (`vat_returns.box1_pence` …,
 * 05 §6.3.10); pounds appear only in the body sent to HMRC. The largest
 * amount, 999,999,999,999,999 pence, is below 2^53, so the arithmetic is
 * exact.
 *
 * Pure: no Node or browser APIs, no network.
 */

export const VAT_BOXES = ['box1', 'box2', 'box3', 'box4', 'box5', 'box6', 'box7', 'box8', 'box9'] as const
export type VatBox = (typeof VAT_BOXES)[number]

/** A return's nine boxes, each in whole pence. */
export type VatReturnBoxes = Record<VatBox, number>

/** What each box holds, as the return form names it. */
export const VAT_BOX_LABELS: Readonly<Record<VatBox, string>> = {
  box1: 'VAT due on sales and other outputs',
  box2: 'VAT due on acquisitions from EU member states (Northern Ireland)',
  box3: 'Total VAT due (boxes 1 and 2)',
  box4: 'VAT reclaimed on purchases and other inputs',
  box5: 'Net VAT to pay to HMRC or reclaim (difference between boxes 3 and 4)',
  box6: 'Total value of sales and other outputs, excluding VAT',
  box7: 'Total value of purchases and other inputs, excluding VAT',
  box8: 'Total value of supplies of goods to EU member states (Northern Ireland), excluding VAT',
  box9: 'Total value of acquisitions of goods from EU member states (Northern Ireland), excluding VAT'
}

/** HMRC's field name for each box in the submit-return body. */
export const VAT_BOX_FIELDS: Readonly<Record<VatBox, string>> = {
  box1: 'vatDueSales',
  box2: 'vatDueAcquisitions',
  box3: 'totalVatDue',
  box4: 'vatReclaimedCurrPeriod',
  box5: 'netVatDue',
  box6: 'totalValueSalesExVAT',
  box7: 'totalValuePurchasesExVAT',
  box8: 'totalValueGoodsSuppliedExVAT',
  box9: 'totalAcquisitionsExVAT'
}

export interface VatBoxRange {
  /** Lowest amount, in pence. */
  minPence: number
  /** Highest amount, in pence. */
  maxPence: number
  /** Whole pounds only (boxes 6 to 9). */
  wholePounds: boolean
}

const MONEY: VatBoxRange = { minPence: -999_999_999_999_999, maxPence: 999_999_999_999_999, wholePounds: false }
const NET: VatBoxRange = { minPence: 0, maxPence: 9_999_999_999_999, wholePounds: false }
const VALUE: VatBoxRange = { minPence: -999_999_999_999_900, maxPence: 999_999_999_999_900, wholePounds: true }

/** HMRC's range for each box, in pence. */
export const VAT_BOX_RANGES: Readonly<Record<VatBox, VatBoxRange>> = {
  box1: MONEY,
  box2: MONEY,
  box3: MONEY,
  box4: MONEY,
  box5: NET,
  box6: VALUE,
  box7: VALUE,
  box8: VALUE,
  box9: VALUE
}

export type VatBoxProblemKind =
  /** Not filled in yet. */
  | 'missing'
  /** Not a whole number of pence. */
  | 'not_pence'
  /** Outside HMRC's range for the box. */
  | 'out_of_range'
  /** Boxes 6 to 9 with pence. */
  | 'not_whole_pounds'
  /** Box 3 is not box 1 + box 2. */
  | 'box3_total'
  /** Box 5 is not |box 3 − box 4|. */
  | 'box5_net'

export interface VatBoxProblem {
  box: VatBox
  kind: VatBoxProblemKind
  /** One plain sentence for under the box. */
  message: string
  /** HMRC's code for the same refusal, when it has one. */
  hmrcCode: string | null
}

/** Box 3 from boxes 1 and 2, in pence. */
export const box3For = (box1Pence: number, box2Pence: number): number => box1Pence + box2Pence

/** Box 5 from boxes 3 and 4, in pence: never below zero. */
export const box5For = (box3Pence: number, box4Pence: number): number => {
  const net = Math.abs(box3Pence - box4Pence)
  return net === 0 ? 0 : net // never -0
}

/** Whether box 5 is VAT to pay (box 3 above box 4), a repayment (below) or nothing. */
export function vatReturnDirection(box3Pence: number, box4Pence: number): 'pay' | 'reclaim' | 'nil' {
  if (box3Pence > box4Pence) return 'pay'
  if (box3Pence < box4Pence) return 'reclaim'
  return 'nil'
}

const boxNumber = (box: VatBox): string => box.slice(3)

const pounds = (pence: number): string => {
  const sign = pence < 0 ? '−' : ''
  const abs = Math.abs(pence)
  const whole = Math.floor(abs / 100).toLocaleString('en-GB')
  const fraction = String(abs % 100).padStart(2, '0')
  return `${sign}£${whole}.${fraction}`
}

function rangeSentence(box: VatBox): string {
  const r = VAT_BOX_RANGES[box]
  const show = (p: number): string => (r.wholePounds ? pounds(p).replace(/\.00$/, '') : pounds(p))
  return `Box ${boxNumber(box)} must be between ${show(r.minPence)} and ${show(r.maxPence)}.`
}

/** The problems with one box's own value (its type, range and whole pounds), ignoring the other boxes. */
export function checkVatBox(box: VatBox, pence: number | null | undefined): VatBoxProblem | null {
  const n = boxNumber(box)
  if (pence === null || pence === undefined) return { box, kind: 'missing', message: `Enter box ${n}; use 0 if there is nothing to declare.`, hmrcCode: null }
  if (typeof pence !== 'number' || !Number.isSafeInteger(pence)) {
    return { box, kind: 'not_pence', message: `Box ${n} must be an amount in pounds and pence.`, hmrcCode: 'INVALID_NUMERIC_VALUE' }
  }
  const r = VAT_BOX_RANGES[box]
  if (pence < r.minPence || pence > r.maxPence) {
    return { box, kind: 'out_of_range', message: rangeSentence(box), hmrcCode: 'INVALID_MONETARY_AMOUNT' }
  }
  if (r.wholePounds && pence % 100 !== 0) {
    return { box, kind: 'not_whole_pounds', message: `Box ${n} is in whole pounds: leave out the pence.`, hmrcCode: 'INVALID_MONETARY_AMOUNT' }
  }
  return null
}

/**
 * Every problem with a return's boxes, in box order: each box's own value
 * first, then box 3 against boxes 1 and 2 and box 5 against boxes 3 and 4
 * (checked only when the boxes they use are themselves fine). An empty list
 * means HMRC's box rules all hold.
 */
export function checkVatReturnBoxes(boxes: Partial<Record<VatBox, number | null>>): VatBoxProblem[] {
  const problems: VatBoxProblem[] = []
  const fine = new Set<VatBox>()
  for (const box of VAT_BOXES) {
    const problem = checkVatBox(box, boxes[box])
    if (problem) problems.push(problem)
    else fine.add(box)
  }
  const v = (box: VatBox): number => boxes[box] as number
  if (fine.has('box1') && fine.has('box2') && fine.has('box3') && v('box3') !== box3For(v('box1'), v('box2'))) {
    problems.push({
      box: 'box3',
      kind: 'box3_total',
      message: `Box 3 must be the total of boxes 1 and 2: ${pounds(box3For(v('box1'), v('box2')))}.`,
      hmrcCode: 'VAT_TOTAL_VALUE'
    })
  }
  if (fine.has('box3') && fine.has('box4') && fine.has('box5') && v('box5') !== box5For(v('box3'), v('box4'))) {
    problems.push({
      box: 'box5',
      kind: 'box5_net',
      message: `Box 5 must be the difference between boxes 3 and 4: ${pounds(box5For(v('box3'), v('box4')))}.`,
      hmrcCode: 'VAT_NET_VALUE'
    })
  }
  const order = (p: VatBoxProblem): number => VAT_BOXES.indexOf(p.box)
  return problems.sort((a, b) => order(a) - order(b))
}

/** True when every box rule holds. */
export const vatReturnBoxesOk = (boxes: Partial<Record<VatBox, number | null>>): boolean => checkVatReturnBoxes(boxes).length === 0

/**
 * Boxes 3 and 5 worked out from boxes 1, 2 and 4, as the dialog fills them
 * in. The other boxes are returned as given.
 */
export function withDerivedBoxes<T extends Omit<VatReturnBoxes, 'box3' | 'box5'>>(boxes: T): T & Pick<VatReturnBoxes, 'box3' | 'box5'> {
  const box3 = box3For(boxes.box1, boxes.box2)
  return { ...boxes, box3, box5: box5For(box3, boxes.box4) }
}

/**
 * The nine amounts as HMRC's submit-return body takes them, under HMRC's
 * field names: pounds as JSON numbers, with two decimal places at most for
 * boxes 1 to 5 and whole pounds for boxes 6 to 9. Refuses boxes that break
 * a rule, so a bad return can't be turned into a body. The period key and
 * `finalised` are added by the submit flow.
 */
export function vatReturnAmounts(boxes: VatReturnBoxes): Record<string, number> {
  const problems = checkVatReturnBoxes(boxes)
  if (problems.length > 0) throw new Error(`The VAT return breaks HMRC’s box rules: ${problems.map((p) => p.message).join(' ')}`)
  const body: Record<string, number> = {}
  for (const box of VAT_BOXES) {
    // Whole pence over 100 gives the double nearest the two-place decimal
    // (15 significant digits at most), which JSON prints exactly; boxes 6
    // to 9 are whole pounds, so they come out as integers.
    const value = boxes[box] / 100
    body[VAT_BOX_FIELDS[box]] = value === 0 ? 0 : value // never -0
  }
  return body
}
