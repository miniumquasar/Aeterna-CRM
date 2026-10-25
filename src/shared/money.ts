/**
 * Money is held in whole pence — integers — in the database, across IPC and
 * on every screen. Pounds exist only as text: typed in by a person, or shown
 * to one. Adding, comparing and ageing pence is exact; adding pounds held as
 * floating-point numbers is not (0.1 + 0.2 is not 0.3).
 *
 * Pure TypeScript: used by the main process, the screens and the tests.
 */

/** Largest amount accepted on one record: £1,000,000,000.00. Far inside the exact integer range even when summed. */
export const MAX_PENCE = 100_000_000_000

export type MoneyParse = { ok: true; pence: number | null } | { ok: false; error: string }

export interface ParseOptions {
  /** Allow amounts below zero (a partner's capital account can be overdrawn). Default false. */
  allowNegative?: boolean
  /** What the amount is, for messages: "The fee", "The amount". Default "The amount". */
  label?: string
}

const tooBig = (label: string): string => `${label} is more than £1,000,000,000.`

/** True for a whole number of pence within the accepted range. */
export const isPence = (value: unknown, allowNegative = false): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= MAX_PENCE && (allowNegative || value >= 0)

/**
 * Reads an amount in pounds as a person types it — "1,234.56", "£1234.5", "  95 ",
 * "-12.50", "(12.50)" — and returns whole pence. Empty input is `null`. More
 * than two decimal places is refused rather than rounded: "12.345" is a typo,
 * not an amount.
 */
export function parsePounds(input: string | number | null | undefined, options: ParseOptions = {}): MoneyParse {
  const label = options.label ?? 'The amount'
  if (input === null || input === undefined) return { ok: true, pence: null }
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return { ok: false, error: `${label} isn’t a number.` }
    const scaled = input * 100
    const pence = Math.round(scaled)
    if (Math.abs(scaled - pence) > 1e-6) return { ok: false, error: `${label} has more than two decimal places.` }
    return checked(pence, label, options)
  }
  let text = String(input).trim()
  if (text === '') return { ok: true, pence: null }
  let negative = false
  if (/^\(.*\)$/.test(text)) {
    negative = true
    text = text.slice(1, -1).trim()
  }
  if (text.startsWith('-') || text.startsWith('−')) {
    negative = !negative
    text = text.slice(1).trim()
  }
  text = text.replace(/^£\s*/, '').replace(/^GBP\s*/i, '')
  if (text.startsWith('-') || text.startsWith('−')) {
    negative = !negative
    text = text.slice(1).trim()
  }
  // Thousands separators: commas, or spaces between digit groups ("1 234.56").
  if (!/^\d{1,3}([, ]\d{3})*(\.\d*)?$/.test(text) && !/^\d*(\.\d*)?$/.test(text)) {
    return { ok: false, error: `${label} isn’t an amount of money. Use digits, like 1,250.00.` }
  }
  text = text.replace(/[, ]/g, '')
  const m = /^(\d*)(?:\.(\d*))?$/.exec(text)
  if (!m || (m[1] === '' && (m[2] ?? '') === '')) return { ok: false, error: `${label} isn’t an amount of money. Use digits, like 1,250.00.` }
  const fraction = m[2] ?? ''
  if (fraction.length > 2) return { ok: false, error: `${label} has more than two decimal places.` }
  const whole = m[1] === '' ? 0 : Number(m[1])
  if (!Number.isSafeInteger(whole) || whole > MAX_PENCE / 100) return { ok: false, error: tooBig(label) }
  const pence = whole * 100 + Number(fraction.padEnd(2, '0'))
  return checked(negative ? -pence : pence, label, options)
}

function checked(pence: number, label: string, options: ParseOptions): MoneyParse {
  const value = pence === 0 ? 0 : pence // never -0
  if (Math.abs(value) > MAX_PENCE) return { ok: false, error: tooBig(label) }
  if (value < 0 && !options.allowNegative) return { ok: false, error: `${label} can’t be below zero.` }
  return { ok: true, pence: value }
}

const GBP = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const GBP_WHOLE = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 0, maximumFractionDigits: 0 })

/** 123456 → "£1,234.56"; null → the fallback (default "—"). `whole` rounds to pounds for compact displays. */
export function formatPence(pence: number | null | undefined, options: { fallback?: string; whole?: boolean } = {}): string {
  if (pence === null || pence === undefined || !Number.isFinite(pence)) return options.fallback ?? '—'
  return (options.whole ? GBP_WHOLE : GBP).format(pence / 100)
}

/** 123456 → "1234.56", for an input box or a spreadsheet cell; null → "". */
export function penceToPounds(pence: number | null | undefined): string {
  if (pence === null || pence === undefined || !Number.isFinite(pence)) return ''
  const sign = pence < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(pence))
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** 123456 → "1,234.56" — for text that already has its own £ sign, such as a letter template. */
export function formatPenceNoSymbol(pence: number | null | undefined): string {
  if (pence === null || pence === undefined || !Number.isFinite(pence)) return ''
  return (pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** Sum of whole pence; null and undefined count as nothing. */
export const sumPence = (values: ReadonlyArray<number | null | undefined>): number =>
  values.reduce<number>((total, v) => total + (typeof v === 'number' && Number.isFinite(v) ? v : 0), 0)

/** VAT on a net amount at a percentage rate, to the nearest penny (half a penny rounds up). */
export function vatOn(netPence: number, ratePercent: number): number {
  if (!Number.isFinite(netPence) || !Number.isFinite(ratePercent)) return 0
  // Integer arithmetic in basis points avoids 0.2 * x float error: 20% = 2000 bp.
  const bp = Math.round(ratePercent * 100)
  const raw = netPence * bp
  const sign = raw < 0 ? -1 : 1
  return sign * Math.floor((Math.abs(raw) + 5_000) / 10_000)
}
