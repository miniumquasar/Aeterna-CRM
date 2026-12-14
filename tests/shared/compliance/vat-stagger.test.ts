/**
 * parseVatStagger(): the one reader of a VAT periods text (C6.1). The
 * spelling table holds the cases 07 §23.2 found the importer's old pattern
 * list missed (DC-1: months in calendar order, a stagger's months starting
 * elsewhere) or read wrongly (DC-2: month numbers read as a stagger, "annual"
 * beating "Stagger 1"), and the fixture's own spellings, which must map as
 * before.
 */
import { describe, expect, it } from 'vitest'
import type { VatStagger } from '@shared/domain/clients'
import { parseVatStagger } from '@shared/domain/vat-stagger'

const stagger = (s: VatStagger) => ({ kind: 'stagger', stagger: s })
const ambiguous = (...candidates: VatStagger[]) => ({ kind: 'ambiguous', candidates })

describe('parseVatStagger', () => {
  it.each<[string, VatStagger]>([
    // The fixture's spellings, mapped as before.
    ['Stagger 1 (Mar/Jun/Sep/Dec)', '1'],
    ['Monthly', 'monthly'],
    // DC-1: months in any order.
    ['Jan/Apr/Jul/Oct', '2'],
    ['Feb/May/Aug/Nov', '3'],
    ['Jun/Sep/Dec/Mar', '1'],
    ['Mar/Jun/Sep/Dec', '1'],
    ['Apr/Jul/Oct/Jan', '2'],
    ['May/Aug/Nov/Feb', '3'],
    ['Oct, Jan, Apr, Jul', '2'],
    ['March, June, September, December', '1'],
    ['January April July October', '2'],
    ['Quarters ending Feb, May, Aug, Nov', '3'],
    ['Sept/Dec/Mar/Jun', '1'],
    ['Mar & Sep', '1'],
    ['31/03, 30/06, 30/09, 31/12', '1'],
    // DC-2: month numbers are months, never a stagger's number.
    ['3,6,9,12', '1'],
    ['1,4,7,10', '2'],
    ['2,5,8,11', '3'],
    ['12/3/6/9', '1'],
    ['Months 1, 4, 7 and 10', '2'],
    // DC-2: "Stagger N" wins over the word annual.
    ['Stagger 1 – annual review', '1'],
    ['Stagger 2', '2'],
    ['stagger3', '3'],
    ['STAGGER: 1', '1'],
    ['Stagger no. 2 (Apr/Jul/Oct/Jan)', '2'],
    ['Stagger 3 - 2,5,8,11', '3'],
    // A bare N, and the stored values.
    ['1', '1'],
    ['2', '2'],
    [' 3 ', '3'],
    ['(2)', '2'],
    ['monthly', 'monthly'],
    ['annual', 'annual'],
    ['Monthly returns', 'monthly'],
    ['Annual accounting', 'annual'],
    ['Files annually', 'annual'],
    ['Quarterly (Jan/Apr/Jul/Oct)', '2']
  ])('reads %j as stagger %s', (text, expected) => {
    expect(parseVatStagger(text)).toEqual(stagger(expected))
  })

  it.each<[string, VatStagger[]]>([
    // A single month: a quarter's end, or the month an annual return ends.
    ['Mar', ['1', 'annual']],
    ['March', ['1', 'annual']],
    ['Jun', ['1', 'annual']],
    ['April', ['2', 'annual']],
    ['Nov', ['3', 'annual']],
    ['6', ['1', 'annual']],
    ['Annual - Mar', ['1', 'annual']],
    // "Quarterly" with one month rules out annual, but which quarters it means is still the period ends' to settle.
    ['Quarterly - Mar', ['1']],
    // "Qn": a stagger's number, or a quarter of some year.
    ['Q1', ['1', '2', '3']],
    ['Q2', ['1', '2', '3']],
    ['q3', ['1', '2', '3']],
    ['Q4', ['1', '2', '3']],
    ['Quarterly', ['1', '2', '3']],
    ['3 monthly', ['1', '2', '3']],
    // Months of more than one stagger, and readings that disagree.
    ['Mar/Jun/Sep/Nov', ['1', '3']],
    ['Stagger 2 (Mar/Jun/Sep/Dec)', ['1', '2']],
    ['Stagger 2 - Mar', ['1', '2', 'annual']],
    ['Monthly or annual', ['monthly', 'annual']]
  ])('reads %j as ambiguous', (text, candidates) => {
    expect(parseVatStagger(text)).toEqual(ambiguous(...candidates))
  })

  it.each(['TBC', 'N/A', 'Not registered', 'Every 3 months', '13', 'Stagger 4', 'Year end 31/03'])('reads %j as unreadable', (text) => {
    expect(parseVatStagger(text)).toEqual({ kind: 'unreadable' })
  })

  it('reads monthly and annual only when no months are present', () => {
    expect(parseVatStagger('Monthly (Mar/Jun/Sep/Dec)')).toEqual(stagger('1'))
    expect(parseVatStagger('Annual (Jan/Apr/Jul/Oct)')).toEqual(stagger('2'))
  })

  it('gives null for a blank text', () => {
    expect(parseVatStagger(null)).toBeNull()
    expect(parseVatStagger(undefined)).toBeNull()
    expect(parseVatStagger('')).toBeNull()
    expect(parseVatStagger('   ')).toBeNull()
  })

  it('maps every month to the stagger whose quarters end in it (month mod 3: 0 → 1, 1 → 2, 2 → 3)', () => {
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    for (let m = 1; m <= 12; m += 1) {
      const expected = (['1', '2', '3'] as const)[m % 3]!
      const later = ((m + 2) % 12) + 1
      expect(parseVatStagger(`${names[m - 1]}/${names[later - 1]}`), names[m - 1]).toEqual(stagger(expected))
      expect(parseVatStagger(`${m}, ${later}`), String(m)).toEqual(stagger(expected))
    }
  })
})
