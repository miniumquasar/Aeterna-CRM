/**
 * The work domain's vocabularies and the small rules that go with them, for
 * both processes: task statuses, priorities and groups with the words for
 * when a task is due, the list limits, work-in-progress kinds and views with
 * how time is read and written, invoice kinds, statuses, VAT rates, how an
 * invoice stands and the list's filters, receipt methods, and the billing
 * limits with how an invoice number reads and the prefix rule. Pure, with no
 * channels: the request and response shapes and the channels stay in the
 * contract (src/shared/contracts/work.ts), which re-exports everything here.
 */
import type { CivilDate } from './dates'
import { daysBetween } from './dates'

// ── Tasks ─────────────────────────────────────────────────────────────────

export const TASK_STATUSES = ['open', 'in_progress', 'done', 'cancelled'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  open: 'To do',
  in_progress: 'In progress',
  done: 'Done',
  cancelled: 'Cancelled'
}

/** Open means still to be done: 'done' and 'cancelled' are both closed. */
export const isOpenTaskStatus = (status: TaskStatus): boolean => status === 'open' || status === 'in_progress'

export const TASK_PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const
export type TaskPriority = (typeof TASK_PRIORITIES)[number]

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  urgent: 'Urgent',
  high: 'High',
  normal: 'Normal',
  low: 'Low'
}

/** Where an open task sits on the list, soonest first. */
export const TASK_GROUPS = ['overdue', 'today', 'week', 'later', 'none'] as const
export type TaskGroup = (typeof TASK_GROUPS)[number]

export const TASK_GROUP_LABELS: Record<TaskGroup, string> = {
  overdue: 'Overdue',
  today: 'Due today',
  week: 'Next 7 days',
  later: 'Later',
  none: 'No date'
}

export function taskGroup(dueDate: CivilDate | null, today: CivilDate): TaskGroup {
  if (!dueDate) return 'none'
  const d = daysBetween(today, dueDate)
  return d < 0 ? 'overdue' : d === 0 ? 'today' : d <= 7 ? 'week' : 'later'
}

/** '3 days overdue', 'Due today', 'Due tomorrow', 'In 4 days', 'No date'. */
export function taskDueWords(dueDate: CivilDate | null, today: CivilDate): string {
  if (!dueDate) return 'No date'
  const d = daysBetween(today, dueDate)
  if (d < 0) return d === -1 ? '1 day overdue' : `${-d} days overdue`
  if (d === 0) return 'Due today'
  if (d === 1) return 'Due tomorrow'
  return `In ${d} days`
}

export const DEFAULT_WORK_LIMIT = 500
export const MAX_WORK_LIMIT = 2000

// ── Work in progress ──────────────────────────────────────────────────────

export const WIP_KINDS = ['time', 'fee'] as const
export type WipKind = (typeof WIP_KINDS)[number]

export const WIP_KIND_LABELS: Record<WipKind, string> = { time: 'Time', fee: 'Fixed fee' }

/**
 * Reads time as people type it: '1:30', '1h 30m', '1.5', '1.5h', '90m', '45'
 * (a plain number is minutes from 10 up, hours below that, so '45' is 45
 * minutes and '1.5' an hour and a half). Null when it isn't time.
 */
export function parseMinutes(text: string | null | undefined): number | null {
  const t = (text ?? '').trim().toLowerCase().replace(/\s+/g, '')
  if (!t) return null
  let m = /^(\d{1,3}):([0-5]\d)$/.exec(t)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  m = /^(?:(\d{1,3}(?:\.\d+)?)h(?:ours?|rs?)?)?(?:(\d{1,3})m(?:ins?|inutes?)?)?$/.exec(t)
  if (m && (m[1] || m[2])) return Math.round(Number(m[1] ?? 0) * 60) + Number(m[2] ?? 0)
  m = /^(\d{1,4})(?:\.(\d+))?$/.exec(t)
  if (!m) return null
  const whole = Number(m[1])
  if (m[2] !== undefined) return Math.round(Number(`${m[1]}.${m[2]}`) * 60)
  return whole < 10 ? whole * 60 : whole
}

/** '1h 30m', '45m', '2h'. */
export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m}m`
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

export const WIP_VIEWS = ['unbilled', 'billed', 'not_billable', 'all'] as const
export type WipView = (typeof WIP_VIEWS)[number]

export const WIP_VIEW_LABELS: Record<WipView, string> = { unbilled: 'Unbilled', billed: 'Billed', not_billable: 'Not billable', all: 'All' }

// ── Invoices ──────────────────────────────────────────────────────────────

export const INVOICE_KINDS = ['invoice', 'credit_note'] as const
export type InvoiceKind = (typeof INVOICE_KINDS)[number]

export const INVOICE_KIND_LABELS: Record<InvoiceKind, string> = { invoice: 'Invoice', credit_note: 'Credit note' }

export const INVOICE_STATUSES = ['draft', 'open', 'paid', 'cancelled'] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]

export const VAT_RATES = ['standard', 'reduced', 'zero', 'exempt'] as const
export type VatRate = (typeof VAT_RATES)[number]

export const VAT_RATE_PERCENT: Record<VatRate, number> = { standard: 20, reduced: 5, zero: 0, exempt: 0 }

export const VAT_RATE_LABELS: Record<VatRate, string> = {
  standard: 'Standard rate (20%)',
  reduced: 'Reduced rate (5%)',
  zero: 'Zero-rated',
  exempt: 'Exempt'
}

/** '20%', '0%', 'Exempt'. */
export const vatRateShort = (rate: VatRate): string => (rate === 'exempt' ? 'Exempt' : `${VAT_RATE_PERCENT[rate]}%`)

/**
 * How an invoice stands, from what is still owed on it after receipts and
 * credit notes (the same working as every balance): the pill on every list.
 */
export const INVOICE_STANDINGS = ['draft', 'open', 'part_paid', 'overdue', 'paid', 'cancelled', 'credit'] as const
export type InvoiceStanding = (typeof INVOICE_STANDINGS)[number]

export const INVOICE_STANDING_LABELS: Record<InvoiceStanding, string> = {
  draft: 'Draft',
  open: 'Open',
  part_paid: 'Part paid',
  overdue: 'Overdue',
  paid: 'Paid',
  cancelled: 'Cancelled',
  credit: 'Credit note'
}

export function invoiceStanding(i: { kind: InvoiceKind; status: InvoiceStatus; dueDate: CivilDate | null; grossPence: number; owedPence: number }, today: CivilDate): InvoiceStanding {
  if (i.status === 'draft') return 'draft'
  if (i.status === 'cancelled') return 'cancelled'
  if (i.kind === 'credit_note') return 'credit'
  if (i.status === 'paid' || i.owedPence <= 0) return 'paid'
  if (i.dueDate && daysBetween(i.dueDate, today) > 0) return 'overdue'
  return i.owedPence < i.grossPence ? 'part_paid' : 'open'
}

/** The list's status chips. */
export const INVOICE_FILTERS = ['open', 'overdue', 'draft', 'paid', 'cancelled', 'all'] as const
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number]

export const INVOICE_FILTER_LABELS: Record<InvoiceFilter, string> = {
  open: 'Open',
  overdue: 'Overdue',
  draft: 'Drafts',
  paid: 'Paid',
  cancelled: 'Cancelled',
  all: 'All'
}

// ── Receipts ──────────────────────────────────────────────────────────────

export const RECEIPT_METHODS = ['bank_transfer', 'card', 'direct_debit', 'cheque', 'cash', 'other'] as const
export type ReceiptMethod = (typeof RECEIPT_METHODS)[number]

export const RECEIPT_METHOD_LABELS: Record<ReceiptMethod, string> = {
  bank_transfer: 'Bank transfer',
  card: 'Card',
  direct_debit: 'Direct Debit',
  cheque: 'Cheque',
  cash: 'Cash',
  other: 'Other'
}

// ── Billing: the limits and the numbering ─────────────────────────────────

export const BILLING_LIMITS = { prefix: 12, dueDays: 365, number: 999_999_999, description: 500, reference: 100, notes: 2000, title: 300 } as const

/** How an invoice number reads: 'INV-0012' (at least four digits). */
export function invoiceNumber(prefix: string, sequence: number): string {
  return `${prefix}${String(sequence).padStart(4, '0')}`
}

/** A sentence when a prefix can't be used, or null. */
export function prefixProblem(value: string | null | undefined): string | null {
  const v = (value ?? '').trim()
  if (!v) return 'Enter a prefix, like INV-.'
  if (v.length > BILLING_LIMITS.prefix) return `A prefix can be at most ${BILLING_LIMITS.prefix} characters.`
  if (!/^[A-Za-z0-9][A-Za-z0-9/._-]*$/.test(v)) return 'Use letters and digits in a prefix (a - / . or _ can follow them).'
  return null
}
