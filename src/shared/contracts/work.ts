/**
 * Tasks, work in progress, invoices and receipts. Owned by the work domain.
 *
 * Tasks are the practice's to-do list: each with a person, a due date, a
 * priority and a status (cancelled is never open), linked to a client and,
 * when it is about one, a deadline. Work in progress is time and fixed fees
 * recorded per client, valued in pence, billable or not, and billed onto a
 * draft invoice. Invoices are numbered automatically when issued (a
 * configurable prefix and next number; a number is never reused), carry
 * lines with VAT, and are open, paid or cancelled; credit notes reduce what
 * is owed; receipts record money received, optionally for a particular
 * invoice. What is owed is worked out one way everywhere
 * (computeReceivables in src/shared/domain/money.ts): paid counts as settled.
 *
 * Staff see and change only their own clients' records (and tasks given to
 * them); managers and partners see everyone's. Only partners delete an
 * issued invoice, a receipt or work in progress (records the practice must
 * keep); a draft invoice, or a task, can be deleted by anyone who may see it.
 */
import type { CivilDate } from '../domain/dates'
import { daysBetween } from '../domain/dates'
import type { AgedBuckets, ClientReceivables } from '../domain/money'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { PersonRef } from './clients'
import type { DeadlineStatus } from './compliance'

export { AGED_BUCKETS, AGED_BUCKET_LABELS, computeReceivables, invoiceTotals, timeValue, type AgedBucket, type AgedBuckets, type ClientReceivables } from '../domain/money'

/** A client as work records name them. */
export interface WorkClient {
  id: number
  code: string
  name: string
  /** 'Former client', 'Ceased', 'Dissolved', or null for a current client. */
  noLonger: string | null
}

// ── Tasks ───────────────────────────────────────────────────────────────────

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

export interface TaskDeadline {
  id: number
  kindLabel: string
  period: string
  dueDate: CivilDate
  status: DeadlineStatus
}

export interface TaskRow {
  id: number
  title: string
  notes: string | null
  client: WorkClient | null
  deadline: TaskDeadline | null
  assignee: PersonRef | null
  dueDate: CivilDate | null
  /** Days from today to the due date (below zero: overdue); null without a date. */
  daysLeft: number | null
  group: TaskGroup
  priority: TaskPriority
  status: TaskStatus
  doneAt: string | null
  doneBy: PersonRef | null
  createdBy: PersonRef | null
  createdAt: string
  updatedAt: string
  can: { change: boolean; delete: boolean }
}

export type TaskAssigneeFilter = 'me' | 'unassigned' | number

export interface TaskListQuery {
  /** 'open' (default), or 'done' (done and cancelled, newest first). */
  view?: 'open' | 'done'
  assignee?: TaskAssigneeFilter | null
  clientId?: number | null
  priority?: TaskPriority | null
  /** The title, notes, the client's name or code, or the deadline's name. */
  search?: string
  /** Default 500, at most 2,000. */
  limit?: number
  /** The tasks to skip before the page starts, for a later page; default 0. */
  offset?: number
}

export const DEFAULT_WORK_LIMIT = 500
export const MAX_WORK_LIMIT = 2000

export interface TaskFacets {
  /** Open tasks in each group, with the search, client, priority and assignee filters applied; all 0 in the done view. */
  groups: Record<TaskGroup, number>
  /** Tasks given to the person. This, `unassigned` and `people` have the search, client and priority applied, the assignee filter left out. */
  mine: number
  unassigned: number
  people: Array<PersonRef & { count: number }>
}

export interface TaskList {
  rows: TaskRow[]
  /** Every task the view, filters and search find, not only the page in `rows`. */
  total: number
  facets: TaskFacets
  today: CivilDate
  /** Partners and managers give tasks to anyone; staff to themselves and to people who look after the client. */
  canAssign: boolean
}

export interface TaskInput {
  title: string
  notes?: string | null
  clientId?: number | null
  /** One of the client's deadlines; its client becomes the task's when no client is given. */
  deadlineId?: number | null
  /** Default: the person adding it (staff), or nobody (managers and partners). */
  assigneeId?: number | null
  dueDate?: CivilDate | null
  priority?: TaskPriority
  status?: TaskStatus
}

export type SaveTaskInput = { id?: undefined; values: TaskInput } | { id: number; values: Partial<TaskInput> }

export interface TaskSummary {
  open: number
  overdue: number
  dueToday: number
  /** Due in the next 7 days (not counting overdue). */
  dueThisWeek: number
  mine: { open: number; overdue: number; dueToday: number; dueThisWeek: number }
  today: CivilDate
}

export interface ClientTasks {
  open: TaskRow[]
  /** Done and cancelled, newest first (the latest 50). */
  done: TaskRow[]
  today: CivilDate
}

// ── Work in progress ────────────────────────────────────────────────────────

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

export interface WipInvoiceRef {
  id: number
  number: string | null
  status: InvoiceStatus
}

export interface WipEntry {
  id: number
  client: WorkClient
  entryDate: CivilDate
  kind: WipKind
  description: string
  service: string | null
  serviceLabel: string | null
  minutes: number | null
  /** Per hour, for time. */
  ratePence: number | null
  valuePence: number
  billable: boolean
  person: PersonRef | null
  /** The invoice it was billed on, or null while unbilled. */
  invoice: WipInvoiceRef | null
  createdAt: string
  updatedAt: string
  can: { change: boolean; delete: boolean }
}

export const WIP_VIEWS = ['unbilled', 'billed', 'not_billable', 'all'] as const
export type WipView = (typeof WIP_VIEWS)[number]

export const WIP_VIEW_LABELS: Record<WipView, string> = { unbilled: 'Unbilled', billed: 'Billed', not_billable: 'Not billable', all: 'All' }

export interface WipListQuery {
  clientId?: number | null
  /** 'unbilled' (default): billable and not yet on an invoice. */
  show?: WipView
  personId?: number | null
  search?: string
  from?: CivilDate | null
  to?: CivilDate | null
  /** Default 500, at most 2,000. */
  limit?: number
  /** The entries to skip before the page starts, for a later page; default 0. */
  offset?: number
}

export interface WipClientTotal {
  client: WorkClient
  unbilledPence: number
  unbilledMinutes: number
  entries: number
  oldest: CivilDate
}

export interface WipTotals {
  unbilledPence: number
  unbilledMinutes: number
  unbilledEntries: number
  /** Not billable (written off, or covered by a fixed fee). */
  notBillablePence: number
  billedPence: number
}

export interface WipList {
  rows: WipEntry[]
  /** Every entry the view, filters and search find, not only the page in `rows`. */
  total: number
  /** Across everything the person may see (the filters left out). */
  totals: WipTotals
  /** Clients with unbilled work, most first. */
  byClient: WipClientTotal[]
  people: PersonRef[]
  today: CivilDate
  canDelete: boolean
}

export interface WipInput {
  clientId: number
  entryDate: CivilDate
  kind: WipKind
  description: string
  service?: string | null
  /** For time. */
  minutes?: number | null
  ratePence?: number | null
  /** For a fixed fee (time is valued from its minutes and rate). */
  valuePence?: number | null
  billable?: boolean
  /** Who did the work (default: the person recording it). */
  personId?: number | null
}

export type SaveWipInput = { id?: undefined; values: WipInput } | { id: number; values: Partial<WipInput> }

export interface WipSummary {
  unbilledPence: number
  unbilledEntries: number
  clients: number
  oldestUnbilled: CivilDate | null
}

/**
 * The entries to bill: the ones chosen (`entryIds`), or with `allUnbilled` every unbilled,
 * billable entry the client has, chosen in the same transaction that bills them (R-05).
 */
export type BillWipInput = {
  clientId: number
  /** One line per entry (default), or one line per service with the entries added up. */
  groupBy?: 'entry' | 'service'
} & ({ entryIds: number[]; allUnbilled?: undefined } | { allUnbilled: true; entryIds?: undefined })

// ── Invoices ────────────────────────────────────────────────────────────────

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

export interface InvoiceLine {
  id: number
  position: number
  description: string
  service: string | null
  netPence: number
  vatRate: VatRate
  vatPence: number
  grossPence: number
}

export interface InvoiceLineInput {
  description: string
  service?: string | null
  netPence: number
  vatRate: VatRate
}

export interface InvoiceRow {
  id: number
  /** Given when issued; null while a draft. */
  number: string | null
  kind: InvoiceKind
  status: InvoiceStatus
  standing: InvoiceStanding
  client: WorkClient
  invoiceDate: CivilDate | null
  dueDate: CivilDate | null
  /** Days past the due date for an open invoice (below zero: not yet due); null without one. */
  daysOverdue: number | null
  netPence: number
  vatPence: number
  grossPence: number
  /** Still owed, after receipts and credit notes (0 for drafts, credit notes, paid and cancelled). */
  owedPence: number
  reference: string | null
  /** For a credit note: the invoice it is against. */
  creditsInvoice: { id: number; number: string | null } | null
  paidOn: CivilDate | null
  issuedAt: string | null
  updatedAt: string
  can: {
    /** Lines and the client: drafts only. Dates, reference and notes: until paid or cancelled. */
    editLines: boolean
    editDetails: boolean
    issue: boolean
    markPaid: boolean
    reopen: boolean
    cancel: boolean
    delete: boolean
    creditNote: boolean
  }
}

export interface FirmOnInvoice {
  name: string
  addressLines: string[]
  email: string | null
  phone: string | null
  website: string | null
  vatNumber: string | null
  companyNumber: string | null
}

export interface InvoiceDetail extends InvoiceRow {
  lines: InvoiceLine[]
  notes: string | null
  cancelledReason: string | null
  cancelledAt: string | null
  issuedBy: PersonRef | null
  createdBy: PersonRef | null
  createdAt: string
  clientAddressLines: string[]
  /** Receipts recorded against this invoice. */
  receipts: ReceiptRow[]
  /** Credit notes raised against it. */
  creditNotes: InvoiceRow[]
  /**
   * What those credit notes take off this invoice, in pence: the gross of
   * every one issued and not cancelled (a draft or a cancelled credit note
   * credits nothing). Optional until P2.22a gives the screens' fixtures it.
   */
  creditedPence?: number
  /** Work in progress billed on it. */
  wipEntries: number
  /** For the printed invoice. */
  firm: FirmOnInvoice | null
  licenceHolder: string | null
}

export interface InvoiceListQuery {
  filter?: InvoiceFilter
  kind?: InvoiceKind | null
  clientId?: number | null
  /** The number ('draft' until issued), the client's name or code, a reference, or the invoice a credit note is against. */
  search?: string
  from?: CivilDate | null
  to?: CivilDate | null
  /** Default 500, at most 2,000. */
  limit?: number
  /** The invoices to skip before the page starts, for a later page; default 0. */
  offset?: number
}

export interface InvoiceList {
  rows: InvoiceRow[]
  /** Every invoice the chip, filters and search find, not only the page in `rows`. */
  total: number
  /** How many match the search and client in each chip. */
  counts: Record<InvoiceFilter, number>
  today: CivilDate
  canDelete: boolean
}

export interface InvoiceInput {
  clientId: number
  kind?: InvoiceKind
  /** For a credit note: the issued invoice it is against (one of the same client's). */
  creditsInvoiceId?: number | null
  invoiceDate?: CivilDate | null
  dueDate?: CivilDate | null
  /** The client's own reference or purchase order. */
  reference?: string | null
  /** Shown on the invoice. */
  notes?: string | null
  lines?: InvoiceLineInput[]
}

export type SaveInvoiceInput = { id?: undefined; values: InvoiceInput } | { id: number; values: Partial<InvoiceInput> }

export interface IssueInvoiceInput {
  id: number
  /** Default today. */
  invoiceDate?: CivilDate | null
  /** Default the invoice date plus the practice's usual days. */
  dueDate?: CivilDate | null
}

export interface InvoiceSaveResult {
  invoice: InvoiceDetail
  /** A sentence for the message after saving, when there is more to say. */
  note: string | null
}

export interface InvoiceFileResult {
  /** False when the person cancelled the dialog. */
  saved: boolean
  path: string | null
}

// ── Receipts ────────────────────────────────────────────────────────────────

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

export interface ReceiptRow {
  id: number
  client: WorkClient
  invoice: { id: number; number: string | null } | null
  receivedOn: CivilDate
  /** Below zero for a refund. */
  amountPence: number
  method: ReceiptMethod | null
  reference: string | null
  notes: string | null
  recordedBy: PersonRef | null
  createdAt: string
  updatedAt: string
  can: { edit: boolean; delete: boolean }
}

export interface ReceiptListQuery {
  clientId?: number | null
  invoiceId?: number | null
  /** The client's name or code, a reference, the invoice's number, or the notes. */
  search?: string
  from?: CivilDate | null
  to?: CivilDate | null
  /** Default 500, at most 2,000. */
  limit?: number
  /** The receipts to skip before the page starts, for a later page; default 0. */
  offset?: number
}

export interface ReceiptList {
  rows: ReceiptRow[]
  /** Every receipt the filters and search find, not only the page in `rows`. */
  total: number
  /** The amounts of every receipt the filters and search find added up, not only the page's. */
  totalPence: number
  canDelete: boolean
}

export interface ReceiptInput {
  clientId: number
  /** One of the client's issued invoices, or null for money on account. */
  invoiceId?: number | null
  receivedOn: CivilDate
  amountPence: number
  method?: ReceiptMethod | null
  reference?: string | null
  notes?: string | null
}

export type SaveReceiptInput = { id?: undefined; values: ReceiptInput } | { id: number; values: Partial<ReceiptInput> }

// ── Billing: the summary, who owes what, and the numbering ──────────────────

export interface ReceivablesSummary {
  invoicedPence: number
  creditedPence: number
  receivedPence: number
  owedPence: number
  overduePence: number
  creditPence: number
  aged: AgedBuckets
  openInvoices: number
  overdueInvoices: number
  clientsOwing: number
  draftInvoices: number
  /** Billable work not yet on an invoice. */
  unbilledWipPence: number
  today: CivilDate
}

export interface ClientBalance extends ClientReceivables {
  client: WorkClient
  assignee: PersonRef | null
}

export interface BillingSettings {
  invoicePrefix: string
  nextInvoiceNumber: number
  creditNotePrefix: string
  nextCreditNoteNumber: number
  /** Days from the invoice date to the due date. */
  defaultDueDays: number
  defaultVatRate: VatRate
  /** The highest numbers already used (a next number must be above them). */
  highestInvoiceNumber: number
  highestCreditNoteNumber: number
  /** 'INV-0012': what the next invoice will be called. */
  nextInvoicePreview: string
  nextCreditNotePreview: string
  /** Managers and partners change the numbering. */
  canChange: boolean
}

export interface BillingSettingsInput {
  invoicePrefix?: string
  nextInvoiceNumber?: number
  creditNotePrefix?: string
  nextCreditNoteNumber?: number
  defaultDueDays?: number
  defaultVatRate?: VatRate
}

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

// ── The client file's Work tab ──────────────────────────────────────────────

export interface ClientWork {
  client: WorkClient
  tasks: { open: TaskRow[]; done: number }
  wip: { unbilled: WipEntry[]; unbilledPence: number; unbilledMinutes: number; billedPence: number; notBillablePence: number }
  /** Newest first. */
  invoices: InvoiceRow[]
  receipts: ReceiptRow[]
  balance: ClientReceivables
  today: CivilDate
}

// ── The channels ────────────────────────────────────────────────────────────

export interface WorkContract {
  /** The Tasks screen: open tasks by group (or done ones), with the chips' counts. */
  'tasks.list': ChannelSpec<TaskListQuery, TaskList>
  'tasks.get': ChannelSpec<{ id: number }, TaskRow>
  /** Home's figures. */
  'tasks.summary': ChannelSpec<void, TaskSummary>
  'tasks.forClient': ChannelSpec<{ clientId: number }, ClientTasks>
  'tasks.save': ChannelSpec<SaveTaskInput, TaskRow>
  'tasks.setStatus': ChannelSpec<{ id: number; status: TaskStatus }, TaskRow>
  /** Marks several done at once. */
  'tasks.complete': ChannelSpec<{ ids: number[] }, { changed: number }>
  'tasks.assign': ChannelSpec<{ ids: number[]; userId: number | null }, { changed: number }>
  'tasks.delete': ChannelSpec<{ id: number }, void>

  'wip.list': ChannelSpec<WipListQuery, WipList>
  'wip.get': ChannelSpec<{ id: number }, WipEntry>
  /** Home's figure. */
  'wip.summary': ChannelSpec<void, WipSummary>
  'wip.save': ChannelSpec<SaveWipInput, WipEntry>
  'wip.setBillable': ChannelSpec<{ ids: number[]; billable: boolean }, { changed: number }>
  /** Partners only. */
  'wip.delete': ChannelSpec<{ id: number }, void>
  /** Puts unbilled entries on a new draft invoice. */
  'wip.bill': ChannelSpec<BillWipInput, InvoiceSaveResult>

  'invoices.list': ChannelSpec<InvoiceListQuery, InvoiceList>
  'invoices.get': ChannelSpec<{ id: number }, InvoiceDetail>
  /** A new draft, or changes to one (lines on drafts only). */
  'invoices.save': ChannelSpec<SaveInvoiceInput, InvoiceSaveResult>
  /** Gives a draft its number and makes it open. */
  'invoices.issue': ChannelSpec<IssueInvoiceInput, InvoiceSaveResult>
  'invoices.markPaid': ChannelSpec<{ id: number; paidOn?: CivilDate | null }, InvoiceSaveResult>
  /** A paid or cancelled invoice back to open. */
  'invoices.reopen': ChannelSpec<{ id: number }, InvoiceSaveResult>
  'invoices.cancel': ChannelSpec<{ id: number; reason: string }, InvoiceSaveResult>
  /** Drafts: anyone who may see the client; issued invoices: partners only. */
  'invoices.delete': ChannelSpec<{ id: number }, void>
  /** Saves the invoice as a PDF where the person chooses (allowed when read-only: an export). */
  'invoices.savePdf': ChannelSpec<{ id: number }, InvoiceFileResult>
  /** Prints the invoice through the system's print dialog. */
  'invoices.print': ChannelSpec<{ id: number }, { printed: boolean }>

  'receipts.list': ChannelSpec<ReceiptListQuery, ReceiptList>
  'receipts.get': ChannelSpec<{ id: number }, ReceiptRow>
  'receipts.save': ChannelSpec<SaveReceiptInput, ReceiptRow>
  /** Partners only. */
  'receipts.delete': ChannelSpec<{ id: number }, void>

  /** What is owed, overdue and held, aged, with unbilled work: Billing's tiles and Home's. */
  'billing.summary': ChannelSpec<void, ReceivablesSummary>
  /** Every client with invoices or receipts, most owed first. */
  'billing.owedByClient': ChannelSpec<void, ClientBalance[]>
  'billing.settings': ChannelSpec<void, BillingSettings>
  /** Managers and partners. */
  'billing.saveSettings': ChannelSpec<BillingSettingsInput, BillingSettings>

  /** The client file's Work tab in one read. */
  'work.forClient': ChannelSpec<{ clientId: number }, ClientWork>
}

export const workChannels = {
  'tasks.list': { kind: 'read' },
  'tasks.get': { kind: 'read' },
  'tasks.summary': { kind: 'read' },
  'tasks.forClient': { kind: 'read' },
  'tasks.save': { kind: 'write' },
  'tasks.setStatus': { kind: 'write' },
  'tasks.complete': { kind: 'write' },
  'tasks.assign': { kind: 'write' },
  'tasks.delete': { kind: 'write' },

  'wip.list': { kind: 'read' },
  'wip.get': { kind: 'read' },
  'wip.summary': { kind: 'read' },
  'wip.save': { kind: 'write' },
  'wip.setBillable': { kind: 'write' },
  'wip.delete': { kind: 'write' },
  'wip.bill': { kind: 'write' },

  'invoices.list': { kind: 'read' },
  'invoices.get': { kind: 'read' },
  'invoices.save': { kind: 'write' },
  'invoices.issue': { kind: 'write' },
  'invoices.markPaid': { kind: 'write' },
  'invoices.reopen': { kind: 'write' },
  'invoices.cancel': { kind: 'write' },
  'invoices.delete': { kind: 'write' },
  'invoices.savePdf': { kind: 'write', allowWhenReadOnly: true },
  'invoices.print': { kind: 'write', allowWhenReadOnly: true },

  'receipts.list': { kind: 'read' },
  'receipts.get': { kind: 'read' },
  'receipts.save': { kind: 'write' },
  'receipts.delete': { kind: 'write' },

  'billing.summary': { kind: 'read' },
  'billing.owedByClient': { kind: 'read' },
  'billing.settings': { kind: 'read' },
  'billing.saveSettings': { kind: 'write' },

  'work.forClient': { kind: 'read' }
} as const satisfies ChannelTable<WorkContract>
