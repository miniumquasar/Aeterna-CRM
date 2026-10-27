/**
 * Money in whole pence. Every amount is stored and passed as an integer number
 * of pence (`fee_pence`), so adding never drifts; pounds appear only at the
 * edges, when a person types an amount or reads one.
 *
 * The work domain extends this file (invoice totals, aged receivables).
 */
import { daysBetween, type CivilDate } from './dates'

/** £1,000,000,000.00: the largest amount the app accepts. */
export const MAX_PENCE = 100_000_000_000

export type ParsedPounds = { ok: true; pence: number | null } | { ok: false; error: string }

export interface ParseOptions {
  /** Accept amounts below zero ('-12.50', '(12.50)'). Off unless asked. */
  allowNegative?: boolean
  /** How the amount is named in an error, e.g. 'The fee'. Defaults to 'The amount'. */
  label?: string
}

/** Digits with optional thousands separators (comma or space) in the right places, or plain digits. */
const BODY = /^(?:(\d{1,3}(?:([, ])\d{3})*)|(\d+))?(?:\.(\d*))?$/

/**
 * Reads an amount the way people type it: '1,234.56', '£1234.5', '.5', '5.',
 * '1 234.00', 'GBP 12' or a number. Empty input is null (no amount). It
 * refuses rather than guesses: three decimal places, misplaced separators,
 * words and exponents are errors, each a sentence a person can act on.
 */
export function parsePounds(input: string | number | null | undefined, options: ParseOptions = {}): ParsedPounds {
  const label = options.label ?? 'The amount'
  const allowNegative = options.allowNegative ?? false
  const tooBig = `${label} can’t be more than £1,000,000,000.`
  const belowZero = `${label} can’t be below zero.`

  if (input === null || input === undefined) return { ok: true, pence: null }

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return { ok: false, error: `${label} must be a number of pounds and pence, like 1,250.00.` }
    const scaled = input * 100
    const pence = Math.round(scaled)
    if (Math.abs(scaled - pence) > 1e-6) return { ok: false, error: `${label} can’t have more than two decimal places.` }
    return finish(pence)
  }

  let text = input.trim()
  if (text === '') return { ok: true, pence: null }

  let negative = false
  const bracketed = /^\((.*)\)$/.exec(text)
  if (bracketed) {
    negative = true
    text = bracketed[1].trim()
  }
  text = text.replace(/^gbp\s*/i, '')
  if (text.startsWith('-')) {
    negative = !negative
    text = text.slice(1).trim()
  }
  if (text.startsWith('£')) text = text.slice(1).trim()
  if (text.startsWith('-')) {
    negative = !negative
    text = text.slice(1).trim()
  }

  const m = BODY.exec(text)
  const whole = m ? (m[1] ?? m[3] ?? '') : ''
  const fraction = m?.[4] ?? ''
  if (!m || (whole === '' && fraction === '')) {
    return { ok: false, error: `${label} must be a number of pounds and pence, like 1,250.00.` }
  }
  if (m[1] && m[2] && m[1].includes(m[2] === ',' ? ' ' : ',')) {
    return { ok: false, error: `${label} must be a number of pounds and pence, like 1,250.00.` }
  }
  if (fraction.length > 2) return { ok: false, error: `${label} can’t have more than two decimal places.` }

  const pounds = whole.replace(/[, ]/g, '') || '0'
  if (pounds.length > 13) return { ok: false, error: tooBig }
  const pence = Number(pounds) * 100 + Number(fraction.padEnd(2, '0') || '0')
  return finish(negative ? -pence : pence)

  function finish(pence: number): ParsedPounds {
    const value = pence === 0 ? 0 : pence // never -0
    if (value < 0 && !allowNegative) return { ok: false, error: belowZero }
    if (Math.abs(value) > MAX_PENCE) return { ok: false, error: tooBig }
    return { ok: true, pence: value }
  }
}

/** True for a whole number of pence within range (and not below zero unless allowed). */
export function isPence(value: unknown, allowNegative = false): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    Math.abs(value) <= MAX_PENCE &&
    (allowNegative || value >= 0)
  )
}

const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' })
const currencyWhole = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0, minimumFractionDigits: 0 })
const plain = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export interface FormatPenceOptions {
  /** Round to whole pounds: '£1,235'. */
  whole?: boolean
  /** What to show for no amount. Defaults to '—'. */
  fallback?: string
}

/** '£1,234.56', '-£12.50'; `fallback` for null or undefined. */
export function formatPence(pence: number | null | undefined, options: FormatPenceOptions = {}): string {
  if (pence === null || pence === undefined || !Number.isFinite(pence)) return options.fallback ?? '—'
  return (options.whole ? currencyWhole : currency).format(pence / 100)
}

/** '1,234.56', for tables with the £ in the column heading. */
export function formatPenceNoSymbol(pence: number | null | undefined, fallback = '—'): string {
  if (pence === null || pence === undefined || !Number.isFinite(pence)) return fallback
  return plain.format(pence / 100)
}

/** '1234.56': pounds for an edit box, which parsePounds reads back exactly. */
export function penceToPounds(pence: number | null | undefined): string {
  if (pence === null || pence === undefined || !Number.isFinite(pence)) return ''
  const sign = pence < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(pence))
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** Adds amounts exactly; null and undefined count as nothing. */
export function sumPence(values: Iterable<number | null | undefined>): number {
  let total = 0
  for (const v of values) if (typeof v === 'number') total += v
  return total
}

/** VAT at `ratePercent` on a net amount, to the nearest penny (halves away from zero). */
export function vatOn(netPence: number, ratePercent: number): number {
  const exact = (netPence * ratePercent) / 100
  const rounded = Math.sign(exact) * Math.round(Math.abs(exact) + 1e-9)
  return rounded === 0 ? 0 : rounded
}

// ── Invoice totals and what clients owe (the work domain) ───────────────────


/** The totals of an invoice's lines, each already carrying its VAT. */
export function invoiceTotals(lines: Iterable<{ netPence: number; vatPence: number }>): { netPence: number; vatPence: number; grossPence: number } {
  let net = 0
  let vat = 0
  for (const l of lines) {
    net += l.netPence
    vat += l.vatPence
  }
  return { netPence: net, vatPence: vat, grossPence: net + vat }
}

/** Time at an hourly rate, to the nearest penny: 90 minutes at £120.00 is £180.00. */
export function timeValue(minutes: number, ratePencePerHour: number): number {
  const exact = (minutes * ratePencePerHour) / 60
  return Math.round(exact + 1e-9)
}

export interface ReceivableInvoice {
  id: number
  clientId: number
  /** 'invoice', or 'credit_note' (which reduces what the client owes). */
  kind: 'invoice' | 'credit_note'
  /** Drafts and cancelled ones don't count; paid ones are settled. */
  status: 'draft' | 'open' | 'paid' | 'cancelled'
  invoiceDate: CivilDate | null
  dueDate: CivilDate | null
  grossPence: number
  /** For a credit note: the invoice it is against, if any. */
  creditsInvoiceId: number | null
}

export interface ReceivableReceipt {
  id: number
  clientId: number
  /** The invoice it pays, or null for money on account. */
  invoiceId: number | null
  receivedOn: CivilDate
  /** Below zero for a refund. */
  amountPence: number
}

/** What is still owed, by how long overdue (from the due date; no due date counts as current). */
export interface AgedBuckets {
  current: number
  days1to30: number
  days31to60: number
  days61to90: number
  over90: number
}

export const AGED_BUCKETS = ['current', 'days1to30', 'days31to60', 'days61to90', 'over90'] as const
export type AgedBucket = (typeof AGED_BUCKETS)[number]

export const AGED_BUCKET_LABELS: Record<AgedBucket, string> = {
  current: 'Not yet due',
  days1to30: '1 to 30 days',
  days31to60: '31 to 60 days',
  days61to90: '61 to 90 days',
  over90: 'Over 90 days'
}

export const emptyAged = (): AgedBuckets => ({ current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 })

/** Which bucket a sum `daysLate` late belongs in (0 or less: current). */
export function agedBucketFor(daysLate: number): AgedBucket {
  if (daysLate <= 0) return 'current'
  if (daysLate <= 30) return 'days1to30'
  if (daysLate <= 60) return 'days31to60'
  if (daysLate <= 90) return 'days61to90'
  return 'over90'
}

export interface ClientReceivables {
  clientId: number
  /** Issued invoices (not drafts or cancelled), with VAT. */
  invoicedPence: number
  /** Issued credit notes (not one against an invoice that no longer counts). */
  creditedPence: number
  /** Money received, refunds taken off. */
  receivedPence: number
  /** Still owed, across every open invoice. */
  owedPence: number
  /** Owed and past its due date. */
  overduePence: number
  /** Money received beyond everything owed: held for the client. */
  creditPence: number
  aged: AgedBuckets
  openInvoices: number
  overdueInvoices: number
}

const emptyReceivables = (clientId: number): ClientReceivables => ({
  clientId,
  invoicedPence: 0,
  creditedPence: 0,
  receivedPence: 0,
  owedPence: 0,
  overduePence: 0,
  creditPence: 0,
  aged: emptyAged(),
  openInvoices: 0,
  overdueInvoices: 0
})

/**
 * What each client owes, worked out one way everywhere (Billing, the client
 * file, Home and the forecast), in whole pence:
 *
 *   1. Draft and cancelled invoices don't count.
 *   2. A credit note against an invoice reduces that invoice first; the rest,
 *      and a credit note against nothing, joins the money on account. One
 *      against an invoice that no longer counts (cancelled, a draft, gone or
 *      another client's) credits nothing: it put right a charge that has
 *      itself been withdrawn, so it neither reduces another invoice nor
 *      counts as money held, and it is left out of what was credited.
 *   3. A receipt against an invoice pays that invoice first; anything beyond
 *      its total joins the money on account.
 *   4. An invoice marked paid is settled, whether or not receipts cover it,
 *      and takes no share of the money on account.
 *   5. Money on account pays the open invoices oldest first (by due date,
 *      then invoice date), the way receipts are recorded in practice.
 *   6. A refund (a receipt below zero) beyond the money on account puts the
 *      amount back on the newest open invoices.
 *   7. What is left on each invoice is aged from its due date (no due date:
 *      not yet due).
 *   8. Money beyond everything owed is a credit: money held for the client.
 *
 * `owedOut`, when given, receives what is still owed on each invoice (0 for
 * one settled, paid, cancelled or a draft, and for credit notes).
 */
export function computeReceivables(
  invoices: readonly ReceivableInvoice[],
  receipts: readonly ReceivableReceipt[],
  today: CivilDate,
  owedOut?: Map<number, number>
): Map<number, ClientReceivables> {
  const byClient = new Map<number, { invoices: ReceivableInvoice[]; credits: ReceivableReceipt[]; receipts: ReceivableReceipt[] }>()
  const bucket = (clientId: number): { invoices: ReceivableInvoice[]; credits: ReceivableReceipt[]; receipts: ReceivableReceipt[] } => {
    let b = byClient.get(clientId)
    if (!b) {
      b = { invoices: [], credits: [], receipts: [] }
      byClient.set(clientId, b)
    }
    return b
  }
  // The invoices a credit note can be against: issued (open or paid) and the client's own.
  const creditable = new Map<number, number>()
  for (const i of invoices) if (i.kind === 'invoice' && (i.status === 'open' || i.status === 'paid')) creditable.set(i.id, i.clientId)
  for (const i of invoices) {
    if (i.status === 'draft' || i.status === 'cancelled') {
      owedOut?.set(i.id, 0)
      continue
    }
    if (i.kind === 'credit_note') {
      owedOut?.set(i.id, 0)
      // 2. Against an invoice that no longer counts: it credits nothing.
      if (i.creditsInvoiceId !== null && creditable.get(i.creditsInvoiceId) !== i.clientId) continue
      bucket(i.clientId).credits.push({ id: -i.id, clientId: i.clientId, invoiceId: i.creditsInvoiceId, receivedOn: i.invoiceDate ?? today, amountPence: i.grossPence })
      continue
    }
    bucket(i.clientId).invoices.push(i)
  }
  for (const r of receipts) bucket(r.clientId).receipts.push(r)

  const out = new Map<number, ClientReceivables>()
  for (const [clientId, { invoices: inv, credits, receipts: rec }] of byClient) {
    const ar = emptyReceivables(clientId)
    const order = [...inv].sort(
      (a, b) =>
        (a.dueDate ?? a.invoiceDate ?? '9999-12-31').localeCompare(b.dueDate ?? b.invoiceDate ?? '9999-12-31') ||
        (a.invoiceDate ?? '').localeCompare(b.invoiceDate ?? '') ||
        a.id - b.id
    )
    const gross = new Map<number, number>()
    const balance = new Map<number, number>()
    for (const i of order) {
      ar.invoicedPence += i.grossPence
      gross.set(i.id, i.grossPence)
      balance.set(i.id, i.grossPence)
    }
    const paid = new Set(order.filter((i) => i.status === 'paid').map((i) => i.id))
    for (const c of credits) ar.creditedPence += c.amountPence
    for (const r of rec) ar.receivedPence += r.amountPence

    // 2 and 3: credit notes, then payments, each against its own invoice first (payments before
    // refunds, so the order they were typed in doesn't change the answer).
    let pool = 0
    const applyPositive = (r: ReceivableReceipt): void => {
      const owed = r.invoiceId !== null ? balance.get(r.invoiceId) : undefined
      if (owed === undefined) {
        pool += r.amountPence
        return
      }
      const take = Math.min(owed, r.amountPence)
      balance.set(r.invoiceId as number, owed - take)
      pool += r.amountPence - take
    }
    for (const c of credits) applyPositive(c)
    for (const r of rec) if (r.amountPence > 0) applyPositive(r)
    for (const r of rec) {
      if (r.amountPence >= 0) continue
      const owed = r.invoiceId !== null ? balance.get(r.invoiceId) : undefined
      if (owed === undefined || paid.has(r.invoiceId as number)) {
        pool += r.amountPence
        continue
      }
      const back = Math.min((gross.get(r.invoiceId as number) ?? 0) - owed, -r.amountPence)
      balance.set(r.invoiceId as number, owed + back)
      pool += r.amountPence + back
    }
    // 4. Paid invoices are settled.
    for (const id of paid) balance.set(id, 0)
    const open = order.filter((i) => !paid.has(i.id))
    // 5. Money on account pays the open invoices, oldest first.
    for (const i of open) {
      if (pool <= 0) break
      const owed = balance.get(i.id) ?? 0
      if (owed <= 0) continue
      const take = Math.min(owed, pool)
      balance.set(i.id, owed - take)
      pool -= take
    }
    // 6. Refunds beyond the money on account go back on the newest open invoices.
    for (const i of [...open].reverse()) {
      if (pool >= 0) break
      const paidOff = (gross.get(i.id) ?? 0) - (balance.get(i.id) ?? 0)
      if (paidOff <= 0) continue
      const back = Math.min(paidOff, -pool)
      balance.set(i.id, (balance.get(i.id) ?? 0) + back)
      pool += back
    }
    ar.creditPence = Math.max(0, pool)
    for (const i of order) {
      const left = Math.max(0, balance.get(i.id) ?? 0)
      owedOut?.set(i.id, left)
      if (left <= 0) continue
      ar.owedPence += left
      ar.openInvoices += 1
      const late = i.dueDate ? daysBetween(i.dueDate, today) : 0
      const where = agedBucketFor(late)
      ar.aged[where] += left
      if (where !== 'current') {
        ar.overduePence += left
        ar.overdueInvoices += 1
      }
    }
    out.set(clientId, ar)
  }
  return out
}

/** Every client's figures added up. */
export function sumReceivables(all: Iterable<ClientReceivables>): Omit<ClientReceivables, 'clientId'> & { clientsOwing: number } {
  const s = { ...emptyReceivables(0), clientsOwing: 0 } as Omit<ClientReceivables, 'clientId'> & { clientsOwing: number; clientId?: number }
  delete s.clientId
  for (const ar of all) {
    s.invoicedPence += ar.invoicedPence
    s.creditedPence += ar.creditedPence
    s.receivedPence += ar.receivedPence
    s.owedPence += ar.owedPence
    s.overduePence += ar.overduePence
    s.creditPence += ar.creditPence
    s.openInvoices += ar.openInvoices
    s.overdueInvoices += ar.overdueInvoices
    for (const b of AGED_BUCKETS) s.aged[b] += ar.aged[b]
    if (ar.owedPence > 0) s.clientsOwing += 1
  }
  return s
}
