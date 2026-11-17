/**
 * Reading a VAT periods text, such as the master workbook's STAGGER cell,
 * as a stagger (07 §24 item 1, C6.1; DC-1, DC-2). Pure, so every reader of
 * such a text (the import today, the paste import's VAT periods column
 * later, C6.1a) gives the same answer for the same spelling. Owned by the
 * compliance domain.
 *
 *   parseVatStagger(text)   a stagger, ambiguous (with what it could be), unreadable, or null for a blank text
 *
 * How a text is read:
 *   - months, in any order: by name ("Jan", "April", "Sept") or, when no
 *     month is named, as a list of two or more numbers from 1 to 12
 *     ("3,6,9,12"). Two or more months that share one remainder mod 3 give
 *     that stagger: 0 → stagger 1 (Mar, Jun, Sep, Dec), 1 → stagger 2 (Apr,
 *     Jul, Oct, Jan), 2 → stagger 3 (May, Aug, Nov, Feb);
 *   - "stagger N" anywhere in the text, and a bare N (the whole text), for
 *     N from 1 to 3 (a bare 4 to 12 is a single month);
 *   - "monthly" and "annual" only when no month and no stagger number is in
 *     the text, so "Stagger 1 – annual review" is stagger 1 and "3 monthly"
 *     is quarterly, not monthly;
 *   - ambiguous, never guessed: a single month (a quarter's end, or the
 *     month an annual return ends), "Qn" (a stagger's number, or a quarter
 *     of some year), "quarterly" without months, months with more than one
 *     remainder, and readings that disagree ("Stagger 2 (Mar/Jun/Sep/Dec)").
 *     The reading lists the staggers the text could mean, and the client's
 *     own VAT period ends settle it (C6.2, P7.2);
 *   - unreadable: none of these ("TBC", "N/A").
 */
import { VAT_STAGGERS, type VatStagger } from './clients'

export type VatStaggerReading =
  | { kind: 'stagger'; stagger: VatStagger }
  /** The staggers the text could mean, in VAT_STAGGERS order. */
  | { kind: 'ambiguous'; candidates: readonly VatStagger[] }
  | { kind: 'unreadable' }

const QUARTERLY: readonly VatStagger[] = ['1', '2', '3']

const MONTH_NAME = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/g
const MONTH_NUMBER: Readonly<Record<string, number>> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
const STAGGER_NUMBER = /\bstagger\s*(?:no\.?|number)?\s*[:#.-]?\s*([1-3])\b/g
const QUARTER_NUMBER = /\bq\s*[1-4]\b/g
const THREE_MONTHLY = /\b(?:3|three)[\s-]*monthly\b/g
const NUMBER = /\b\d+\b/g
/** The whole text is one number, perhaps in brackets or with a full stop. */
const BARE_NUMBER = /^\(?\s*(\d{1,2})\s*\)?\.?$/
const QUARTERLY_WORD = /\b(?:quarterly|quarters?|qtrs?)\b/
const MONTHLY_WORD = /\bmonthly\b/
const ANNUAL_WORD = /\bannual(?:ly)?\b/

/** The stagger whose quarters end in this month (1 to 12). */
const staggerOfMonth = (month: number): VatStagger => QUARTERLY[month % 3]!

function ambiguous(candidates: readonly VatStagger[]): VatStaggerReading {
  return { kind: 'ambiguous', candidates: VAT_STAGGERS.filter((s) => candidates.includes(s)) }
}

/** The months a text names, or, when it names none, the numbers 1 to 12 it lists (two or more of them). */
function monthsIn(text: string): Set<number> {
  const named = [...text.matchAll(MONTH_NAME)].map((m) => MONTH_NUMBER[m[1]!.slice(0, 3)]!)
  if (named.length) return new Set(named)
  const numbers = [...text.matchAll(NUMBER)].map((m) => Number(m[0])).filter((n) => n >= 1 && n <= 12)
  return new Set(numbers.length >= 2 ? numbers : [])
}

/**
 * Reads a VAT periods text. Null for a blank text; otherwise the stagger it
 * names, the staggers it could mean when it doesn't settle one, or
 * unreadable. Never throws.
 */
export function parseVatStagger(text: string | null | undefined): VatStaggerReading | null {
  const t = (text ?? '').trim().toLowerCase()
  if (!t) return null

  const bare = BARE_NUMBER.exec(t)
  if (bare) {
    const n = Number(bare[1])
    if (n >= 1 && n <= 3) return { kind: 'stagger', stagger: String(n) as VatStagger }
    if (n >= 4 && n <= 12) return ambiguous([staggerOfMonth(n), 'annual'])
    return { kind: 'unreadable' }
  }

  // Clues that name one stagger, and clues that only narrow it down.
  const settle: VatStagger[] = [...t.matchAll(STAGGER_NUMBER)].map((m) => m[1] as VatStagger)
  const narrow: Array<readonly VatStagger[]> = []

  // "Qn" and "3 monthly" become the word "quarterly", so their digits are never read as months.
  const rest = t.replace(STAGGER_NUMBER, ' ').replace(QUARTER_NUMBER, ' quarterly ').replace(THREE_MONTHLY, ' quarterly ')
  const months = monthsIn(rest)
  if (months.size === 1) narrow.push([staggerOfMonth([...months][0]!), 'annual'])
  else if (months.size > 1) {
    const staggers = [...new Set([...months].map(staggerOfMonth))]
    if (staggers.length === 1) settle.push(staggers[0]!)
    else narrow.push(staggers)
  }

  if (QUARTERLY_WORD.test(rest)) narrow.push(QUARTERLY)
  if (!settle.length && !months.size) {
    if (MONTHLY_WORD.test(rest)) settle.push('monthly')
    if (ANNUAL_WORD.test(rest)) settle.push('annual')
  }

  if (settle.length) {
    const named = [...new Set(settle)]
    if (named.length === 1 && narrow.every((c) => c.includes(named[0]!))) return { kind: 'stagger', stagger: named[0]! }
    return ambiguous([...named, ...narrow.flat()])
  }
  if (narrow.length) {
    const common = VAT_STAGGERS.filter((s) => narrow.every((c) => c.includes(s)))
    return ambiguous(common.length ? common : narrow.flat())
  }
  return { kind: 'unreadable' }
}
