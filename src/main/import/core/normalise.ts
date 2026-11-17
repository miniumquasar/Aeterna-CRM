/**
 * Normalisers for cell values. Each returns `{ value, problem }`:
 *   value    the canonical form, or null
 *   problem  set when a value WAS there but could not be used (it becomes a
 *            finding; a blank cell is never a problem)
 *
 * References use the shared checks (src/shared/domain/references.ts), so a
 * UTR, VAT number or company number is judged the same way the screens
 * judge it. A failing reference keeps its value (as entered) and carries the
 * check's note: the projection stores it and flags it, never refusing it,
 * which is the practice's rule everywhere.
 */
import { civilDate, daysInMonth, isCivilDate, type CivilDate } from '@shared/domain/dates'
import { checkAccountsOfficeReference, checkCompanyNumber, checkLetterCode, checkNino, checkPayeReference, checkPersonalCode, checkUtr, checkVatNumber, keptAsEntered, type ReferenceResult } from '@shared/domain/references'
import { emailProblem, normaliseTaxYear } from '@shared/contracts/clients'

export type CellValue = string | number | boolean | Date | null

export interface Normalised<T> {
  value: T | null
  problem: string | null
}

const ok = <T>(value: T): Normalised<T> => ({ value, problem: null })
/** A blank input: nothing to store, nothing wrong. */
const NONE: Normalised<never> = { value: null, problem: null }
const bad = <T>(problem: string): Normalised<T> => ({ value: null, problem })

export function text(raw: CellValue): string | null {
  if (raw === null || raw === undefined) return null
  if (raw instanceof Date) return null
  if (typeof raw === 'boolean') return raw ? 'Y' : 'N'
  const s = String(raw).replace(/\s+/g, ' ').trim()
  return s === '' ? null : s
}

/** Excel serial day 0 = 1899-12-30 (Lotus leap-year bug included). */
function fromExcelSerial(n: number): CivilDate | null {
  if (!Number.isFinite(n) || n < 1 || n > 2_958_465) return null
  const t = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86_400_000)
  return civilDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}

const realDate = (y: number, m: number, d: number): CivilDate | null => (m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m) ? civilDate(y, m, d) : null)

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 }

/** A date in any of the shapes a spreadsheet holds: a date cell, an Excel serial, dd/mm/yyyy (UK), yyyy-mm-dd, or '30 Sep 2026'. */
export function isoDate(raw: CellValue): Normalised<CivilDate> {
  if (raw === null || raw === undefined || raw === '') return NONE
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return bad('unreadable date')
    // ExcelJS gives date cells at UTC midnight.
    return ok(civilDate(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate()))
  }
  if (typeof raw === 'number') {
    const d = fromExcelSerial(raw)
    return d ? ok(d) : bad(`not a date: ${raw}`)
  }
  if (typeof raw === 'boolean') return bad('not a date')
  const s = String(raw).trim()
  if (s === '') return NONE
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\s.*)?$/.exec(s)
  if (m) {
    const d = realDate(Number(m[3]), Number(m[2]), Number(m[1]))
    return d ? ok(d) : bad(`impossible date: ${s}`)
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (m) {
    const d = realDate(Number(m[1]), Number(m[2]), Number(m[3]))
    return d ? ok(d) : bad(`impossible date: ${s}`)
  }
  m = /^(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})$/.exec(s)
  if (m) {
    const month = MONTHS[m[2].slice(0, 3).toLowerCase()]
    const d = month ? realDate(Number(m[3]), month, Number(m[1])) : null
    return d ? ok(d) : bad(`impossible date: ${s}`)
  }
  return bad(`not a date: ${s}`)
}

/**
 * A year end (DC-13, C6.8). A full date is read as `isoDate` reads it. A day
 * and month alone ("31 March", "31 Mar", "31/03") is a year end too: only its
 * day and month are kept by the projection, so it is given the latest year in
 * which that day falls on or before `today` (a leap year for 29 February), the
 * client's current accounting reference date. An impossible day ("31/04",
 * "30 February") is a problem, not a guess.
 */
export function yearEnd(raw: CellValue, today: CivilDate): Normalised<CivilDate> {
  if (typeof raw !== 'string') return isoDate(raw)
  const s = raw.trim()
  let day: number | null = null
  let month: number | null = null
  let m = /^(\d{1,2})[/.-](\d{1,2})$/.exec(s)
  if (m) {
    day = Number(m[1])
    month = Number(m[2])
  } else if ((m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?$/.exec(s))) {
    day = Number(m[1])
    month = MONTHS[m[2].slice(0, 3).toLowerCase()] ?? null
    if (month === null) return bad(`not a year end: ${s}`)
  }
  if (day === null || month === null) return isoDate(raw)
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(2000, month)) return bad(`impossible year end: ${s}`)
  const [ty, tm, td] = today.split('-').map(Number)
  let year = month > tm || (month === tm && day > td) ? ty - 1 : ty
  while (day > daysInMonth(year, month)) year -= 1
  return ok(civilDate(year, month, day))
}

export function int(raw: CellValue): number | null {
  if (raw === null || raw === '' || raw instanceof Date || typeof raw === 'boolean') return null
  const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,\s]/g, ''))
  return Number.isFinite(n) ? Math.trunc(n) : null
}

export function yesNo(raw: CellValue): boolean | null {
  if (typeof raw === 'boolean') return raw
  const s = text(raw)?.toUpperCase()
  if (!s) return null
  if (['Y', 'YES', 'TRUE', '1', 'X'].includes(s)) return true
  if (['N', 'NO', 'FALSE', '0'].includes(s)) return false
  return null
}

// ── References (the shared checks) ──────────────────────────────────────────

/** A reference as the shared checks judge it, or null for a blank cell. */
export type Checked = ReferenceResult | null

const checked = (raw: CellValue, check: (raw: string) => ReferenceResult): Checked => {
  const s = text(raw)
  return s ? check(keptAsEntered(s)) : null
}

export const companyNumber = (raw: CellValue): Checked => checked(raw, checkCompanyNumber)
export const utr = (raw: CellValue): Checked => checked(raw, (s) => checkUtr(s.replace(/\s/g, '')))
export const vatNumber = (raw: CellValue): Checked => checked(raw, checkVatNumber)
export const nino = (raw: CellValue): Checked => checked(raw, checkNino)
export const accountsOfficeRef = (raw: CellValue): Checked => checked(raw, checkAccountsOfficeReference)
export const letterCode = (raw: CellValue): Checked => checked(raw, (s) => checkLetterCode(s.replace(/\s/g, '')))

/**
 * A PAYE employer reference, or a status the practice wrote in its place
 * ('NOT REG', 'applied'), which is kept as a note rather than a reference.
 */
export function payeRef(raw: CellValue): { ref: Checked; placeholder: string | null } {
  const s = text(raw)
  if (!s) return { ref: null, placeholder: null }
  if (!/\d{3}/.test(s)) return { ref: null, placeholder: s }
  return { ref: checkPayeReference(keptAsEntered(s)), placeholder: null }
}

/**
 * A Companies House identity-verification personal code, or the status a
 * cell holds instead ('DISSOLVED', 'ACTIVE PROPOSAL TO STRIKE OFF').
 */
export function personalCode(raw: CellValue): { code: string | null; statusText: string | null } {
  const s = text(raw)
  if (!s) return { code: null, statusText: null }
  const compact = s.toUpperCase().replace(/[\s-]/g, '')
  if (/^[A-Z0-9]{11}$/.test(compact) && /\d/.test(compact)) return { code: checkPersonalCode(compact).value, statusText: null }
  return { code: null, statusText: s }
}

/** A Companies House authentication code: 6 letters or digits, kept upper case. */
export function authCode(raw: CellValue): Normalised<string> {
  const s = text(raw)?.toUpperCase().replace(/\s/g, '')
  if (!s) return NONE
  return /^[A-Z0-9]{6}$/.test(s) ? ok(s) : bad(`authentication code is not 6 characters: ${s.replace(/./g, '•')}`)
}

/** A tax year in any of the shapes seen ('2024-25', '2024/25', '2024/2025', '24/25'), as 'YYYY-YY'. */
export function taxYear(raw: CellValue): Normalised<string> {
  const s = text(raw)
  if (!s) return NONE
  const normalised = normaliseTaxYear(s.replace(/[–—]/g, '-'))
  return normalised ? ok(normalised) : bad(`not a tax year: ${s}`)
}

// ── Contact details ─────────────────────────────────────────────────────────

/**
 * A UK phone number. Restores the leading 0 that spreadsheets strip from
 * numeric cells (7596… → 07596…). A cell holding two numbers keeps the
 * first and returns the rest in `extra`.
 */
export function phoneUk(raw: CellValue): Normalised<string> & { extra: string[]; repaired: boolean } {
  const s = typeof raw === 'number' ? String(raw) : text(raw)
  if (!s) return { ...NONE, extra: [], repaired: false }
  const pieces = s.split(/\s*[/,;]\s*|\s+or\s+/i).filter(Boolean)
  const one = (p: string): { v: string | null; repaired: boolean } => {
    let d = p.replace(/[^\d+]/g, '')
    if (d.startsWith('+44')) d = '0' + d.slice(3)
    else if (d.startsWith('0044')) d = '0' + d.slice(4)
    let repaired = false
    if (/^[1-9]\d{9}$/.test(d)) {
      d = '0' + d
      repaired = true
    }
    return { v: /^0\d{9,10}$/.test(d) ? d : null, repaired }
  }
  const [first, ...rest] = pieces.map(one)
  if (!first?.v) return { ...bad<string>(`unrecognised phone number: ${s}`), extra: [], repaired: false }
  return { ...ok(first.v), extra: rest.map((r) => r.v).filter((v): v is string => v !== null), repaired: first.repaired }
}

export function email(raw: CellValue): Normalised<string> {
  const s = text(raw)?.toLowerCase().replace(/^mailto:/, '')
  if (!s) return NONE
  const problem = emailProblem(s)
  return problem ? bad(`invalid email address: ${s}`) : ok(s)
}

// ── Civil dates the rules need ──────────────────────────────────────────────

export const isDate = (v: unknown): v is CivilDate => isCivilDate(v)
