/**
 * Invoices and credit notes. Owned by the work domain.
 *
 *   drafts     an invoice starts as a draft: lines, dates and the client can
 *              change (not the client once work in progress is billed on
 *              it), and anyone who may see the client can delete it
 *   issuing    gives the invoice its number (the practice's prefix and the
 *              next number, never reused) and its dates, and makes it open
 *   issued     only the due date, reference and notes change; the lines are
 *              fixed, so a mistake is put right with a credit note
 *   paid       an invoice marked paid is settled, whether or not receipts
 *              cover it; one fully covered by receipts reads as paid too
 *   cancelled  keeps its number and drops out of what is owed; work in
 *              progress billed on it is unbilled again; an invoice with an
 *              issued credit note against it is not cancelled (cancel the
 *              credit note first), and a credit note reopened is checked
 *              against its invoice again; one against a cancelled invoice
 *              counts for nothing (computeReceivables)
 *   owed       what is still owed on each invoice comes from receivables.ts,
 *              the one rule every screen uses
 *   kept       an issued invoice is a record the practice must keep: it
 *              stops the client being deleted, and only a partner deletes it,
 *              never while a credit note (of any status) is against it
 */
import { serviceLabel } from '@shared/contracts/clients'
import {
  BILLING_LIMITS,
  INVOICE_FILTERS,
  INVOICE_KINDS,
  INVOICE_STANDINGS,
  VAT_RATES,
  VAT_RATE_PERCENT,
  invoiceStanding,
  type BillWipInput,
  type FirmOnInvoice,
  type InvoiceDetail,
  type InvoiceFileResult,
  type InvoiceFilter,
  type InvoiceInput,
  type InvoiceKind,
  type InvoiceLine,
  type InvoiceLineInput,
  type InvoiceList,
  type InvoiceListQuery,
  type InvoiceRow,
  type InvoiceSaveResult,
  type InvoiceStanding,
  type InvoiceStatus,
  type IssueInvoiceInput,
  type SaveInvoiceInput,
  type VatRate
} from '@shared/contracts/work'
import { addDays, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { daysBetween } from '@shared/domain/dates'
import { dueDateProblem, lineAmountProblem, lineCountProblem, lineDescriptionProblem, type InvoiceProblem } from '@shared/domain/invoices'
import { formatPence, invoiceTotals, vatOn } from '@shared/domain/money'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess, clientScopeSql, requirePartnerToDelete } from '../../access/policy'
import { firmName, readFirm } from '../../auth'
import type { BackupPlatform } from '../../backup/platform'
import type { Db } from '../../db/connection'
import type { InvoiceLinesRow, InvoicesRow } from '../../db/schema.generated'
import { wordsMatchSql } from '../../db/sql'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalDate, optionalInteger, optionalOneOf, optionalPence, optionalText, record, requiredId, requiredText } from '../../ipc/input'
import { licenceHolder, licensedFileName } from '../../licence/gate'
import { writeFileAtomic } from '../../system/atomic-write'
import { CLIENT_COLUMNS, addressLines, changedWords, dateRange, has, idList, insertRow, limitOf, onlyChanged, person, searchOf, updateRow, workClient, type ClientRecord, type Row } from './common'
import { invoiceHtml } from './invoice-html'
import { invoiceOwed } from './receivables'
import { SELECT_RECEIPT, toReceiptRow, type ReceiptDbRow } from './receipts'
import { readBillingSettings, takeNextNumber } from './settings'
import { SELECT_WIP, toWipEntry, type WipDbRow } from './wip'

/** An invoice as SELECT_INVOICE reads it: its own columns (enums narrowed), its client's, and the joined names and credited number. */
type InvoiceDbRow = Omit<InvoicesRow, 'kind' | 'status'> &
  ClientRecord & {
    kind: InvoiceKind
    status: InvoiceStatus
    issued_by_name: string | null
    created_by_name: string | null
    credits_number: string | null
  }

/** A line as `SELECT * FROM invoice_lines` reads it, its VAT rate narrowed. */
type LineDbRow = Omit<InvoiceLinesRow, 'vat_rate'> & { vat_rate: VatRate }

/** An invoice with its client, who issued and who added it, and the invoice a credit note is against: `i`, `c`, `iss`, `cr` and `ci`. */
const FROM_INVOICE = `
  FROM invoices i
  JOIN clients c ON c.id = i.client_id
  LEFT JOIN users iss ON iss.id = i.issued_by
  LEFT JOIN users cr ON cr.id = i.created_by
  LEFT JOIN invoices ci ON ci.id = i.credits_invoice_id`

const INVOICE_COLUMNS = `i.*, ${CLIENT_COLUMNS}, c.address_line1 AS client_address_line1, c.address_line2 AS client_address_line2, c.town AS client_town,
    c.county AS client_county, c.postcode AS client_postcode, c.country AS client_country,
    iss.name AS issued_by_name, cr.name AS created_by_name, ci.number AS credits_number`

const SELECT_INVOICE = `
  SELECT ${INVOICE_COLUMNS}${FROM_INVOICE}`

const toLine = (l: LineDbRow): InvoiceLine => ({ id: l.id, position: l.position, description: l.description, service: l.service, netPence: l.net_pence, vatRate: l.vat_rate, vatPence: l.vat_pence, grossPence: l.net_pence + l.vat_pence })

function toRow(r: InvoiceDbRow, actor: Actor, today: CivilDate, owed: Map<number, number>): InvoiceRow {
  const owedPence = r.status === 'open' && r.kind === 'invoice' ? (owed.get(r.id) ?? r.gross_pence) : 0
  const standing = invoiceStanding({ kind: r.kind, status: r.status, dueDate: r.due_date, grossPence: r.gross_pence, owedPence }, today)
  const partner = roleAtLeast(actor.role, 'partner')
  return {
    id: r.id,
    number: r.number,
    kind: r.kind,
    status: r.status,
    standing,
    client: workClient(r),
    invoiceDate: r.invoice_date,
    dueDate: r.due_date,
    daysOverdue: r.status === 'open' && r.kind === 'invoice' && r.due_date ? daysBetween(r.due_date, today) : null,
    netPence: r.net_pence,
    vatPence: r.vat_pence,
    grossPence: r.gross_pence,
    owedPence,
    reference: r.reference,
    creditsInvoice: r.credits_invoice_id !== null ? { id: r.credits_invoice_id, number: r.credits_number } : null,
    paidOn: r.paid_on,
    issuedAt: r.issued_at,
    updatedAt: r.updated_at,
    can: {
      editLines: r.status === 'draft',
      editDetails: r.status === 'draft' || r.status === 'open',
      issue: r.status === 'draft',
      markPaid: r.status === 'open' && r.kind === 'invoice',
      reopen: r.status === 'paid' || r.status === 'cancelled',
      cancel: r.status === 'open',
      delete: r.status === 'draft' || partner,
      creditNote: r.kind === 'invoice' && (r.status === 'open' || r.status === 'paid')
    }
  }
}

function linesOf(db: Db, invoiceId: number): InvoiceLine[] {
  return (db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY position').all(invoiceId) as LineDbRow[]).map(toLine)
}

function firmOnInvoice(db: Db): FirmOnInvoice | null {
  const f = readFirm(db)
  if (!f) return null
  const country = (f.country ?? '').trim()
  const lines = [f.addressLine1, f.addressLine2, f.town, f.county, f.postcode, /^(united kingdom|uk|great britain|gb|england|scotland|wales|northern ireland)$/i.test(country) ? null : country]
    .map((v) => (v ?? '').trim())
    .filter(Boolean)
  return { name: f.tradingName?.trim() || f.name, addressLines: lines, email: f.email, phone: f.phone, website: f.website, vatNumber: f.vatNumber, companyNumber: f.companyNumber }
}

function toDetail(db: Db, r: InvoiceDbRow, actor: Actor, today: CivilDate, owed: Map<number, number>): InvoiceDetail {
  const row = toRow(r, actor, today, owed)
  const receipts = (db.prepare(`${SELECT_RECEIPT} WHERE r.invoice_id = ? ORDER BY r.received_on, r.id`).all(r.id) as ReceiptDbRow[]).map((x) => toReceiptRow(x, actor))
  const creditNotes = (db.prepare(`${SELECT_INVOICE} WHERE i.credits_invoice_id = ? ORDER BY i.id`).all(r.id) as InvoiceDbRow[]).map((x) => toRow(x, actor, today, owed))
  const wip = (db.prepare('SELECT count(*) AS n FROM wip_entries WHERE invoice_id = ?').get(r.id) as { n: number }).n
  return {
    ...row,
    lines: linesOf(db, r.id),
    notes: r.notes,
    cancelledReason: r.cancelled_reason,
    cancelledAt: r.cancelled_at,
    issuedBy: person(r.issued_by, r.issued_by_name),
    createdBy: person(r.created_by, r.created_by_name),
    createdAt: r.created_at,
    clientAddressLines: addressLines(r),
    receipts,
    creditNotes,
    creditedPence: creditNotes.filter((c) => c.status !== 'cancelled' && c.status !== 'draft').reduce((s, c) => s + c.grossPence, 0),
    wipEntries: wip,
    firm: firmOnInvoice(db),
    licenceHolder: licenceHolder()
  }
}

function invoiceDbRow(db: Db, id: number): InvoiceDbRow | null {
  return (db.prepare(`${SELECT_INVOICE} WHERE i.id = ?`).get(id) as InvoiceDbRow | undefined) ?? null
}

function invoiceFor(db: Db, actor: Actor, id: number): InvoiceDbRow {
  const row = invoiceDbRow(db, id)
  if (!row) throw notFound('That invoice is no longer on file.')
  assertClientAccess(db, actor, row.client_id)
  return row
}

const nameOf = (r: InvoiceDbRow): string => r.number ?? (r.kind === 'credit_note' ? 'the draft credit note' : 'the draft invoice')
const kindWord = (kind: InvoiceKind): string => (kind === 'credit_note' ? 'credit note' : 'invoice')

export function getInvoice(db: Db, actor: Actor, id: number, now: Date): InvoiceDetail {
  const row = invoiceFor(db, actor, id)
  return toDetail(db, row, actor, todayInLondon(now), invoiceOwed(db, actor, row.client_id, now))
}

const detailResult = (db: Db, actor: Actor, id: number, now: Date, note: string | null = null): InvoiceSaveResult => ({ invoice: getInvoice(db, actor, id, now), note })

// ── Lists ───────────────────────────────────────────────────────────────────

/** The standings each chip shows. */
const FILTER_STANDINGS: Record<InvoiceFilter, readonly InvoiceStanding[]> = {
  open: ['open', 'part_paid', 'overdue', 'credit'],
  overdue: ['overdue'],
  draft: ['draft'],
  paid: ['paid'],
  cancelled: ['cancelled'],
  all: INVOICE_STANDINGS
}

/** The date an invoice is listed under: its invoice date, or the day a draft without one was started. */
const LISTED_ON = 'coalesce(i.invoice_date, substr(i.created_at, 1, 10))'

/** Newest first; invoices of the same day by number, newest first, then the order they were added. */
const LIST_ORDER = `${LISTED_ON} DESC, i.sequence DESC, i.id DESC`

/**
 * What is still owed on each invoice, as receivables.ts works it out (the one
 * rule every screen uses), handed to SQL as JSON (`{ "<id>": pence }`, the
 * `?`) and read as the table `owed(id, pence)`. MATERIALIZED, so SQLite reads
 * the JSON once, not once for each invoice.
 */
const WITH_OWED = 'WITH owed(id, pence) AS MATERIALIZED (SELECT CAST(key AS INTEGER), value FROM json_each(?))'

/**
 * toRow()'s owedPence in SQL: what is owed on an open invoice (all of it when
 * receivables.ts has no figure), and 0 for anything else. A subquery, not a
 * join: SQLite plans it on its own and indexes `owed` for it, where as a
 * sixth table in the join it read `owed` whole for every invoice (12 s for
 * 20,050 invoices in the tests).
 */
const OWED_SQL = "(CASE WHEN i.status = 'open' AND i.kind = 'invoice' THEN coalesce((SELECT o.pence FROM owed o WHERE o.id = i.id), i.gross_pence) ELSE 0 END)"

/** invoiceStanding() in SQL, on `today` (its one `?`), so the chips filter and count where the rows are. */
const STANDING_SQL = `(CASE
    WHEN i.status = 'draft' THEN 'draft'
    WHEN i.status = 'cancelled' THEN 'cancelled'
    WHEN i.kind = 'credit_note' THEN 'credit'
    WHEN i.status = 'paid' OR ${OWED_SQL} <= 0 THEN 'paid'
    WHEN i.due_date < ? THEN 'overdue'
    WHEN ${OWED_SQL} < i.gross_pence THEN 'part_paid'
    ELSE 'open'
  END)`

/** What the search reads, in the order the old JavaScript filter joined it: the number ('draft' until issued), the client's name and code, the reference, and the invoice a credit note is against. */
const SEARCHED = ["coalesce(i.number, 'draft')", 'c.name', 'c.code', 'i.reference', 'ci.number']

/**
 * The Billing screen's invoices: the chip's invoices (open by default),
 * newest first, with every chip's count. The filters, search, standing,
 * counts and page are worked out in SQL; what is owed on each invoice comes
 * from receivables.ts.
 */
export function listInvoices(db: Db, actor: Actor, req: InvoiceListQuery | undefined, now: Date): InvoiceList {
  const body = req ? record(req) : {}
  const filter: InvoiceFilter = body.filter === undefined || body.filter === null ? 'open' : oneOf(body.filter, INVOICE_FILTERS, 'filter', 'Which invoices')
  const kind = optionalOneOf(body.kind, INVOICE_KINDS, 'kind', 'The kind')
  const clientId = body.clientId === undefined || body.clientId === null ? null : requiredId(body.clientId, 'clientId', 'The client')
  if (clientId !== null) assertClientAccess(db, actor, clientId)
  const { from, to } = dateRange(body)
  const query = searchOf(body)
  const limit = limitOf(body)
  const offset = optionalInteger(body.offset, 'offset', 'Where the page starts', { min: 0 }) ?? 0
  const today = todayInLondon(now)
  const scope = clientScopeSql(actor, 'c')
  const parts = [scope.sql]
  const params: unknown[] = [...scope.params]
  if (clientId !== null) {
    parts.push('i.client_id = ?')
    params.push(clientId)
  }
  if (kind) {
    parts.push('i.kind = ?')
    params.push(kind)
  }
  if (from) {
    parts.push(`${LISTED_ON} >= ?`)
    params.push(from)
  }
  if (to) {
    parts.push(`${LISTED_ON} <= ?`)
    params.push(to)
  }
  const search = wordsMatchSql(SEARCHED, query)
  parts.push(search.sql)
  params.push(...search.params)
  const where = parts.join(' AND ')

  const owed = invoiceOwed(db, actor, clientId, now)
  const owedJson = JSON.stringify(Object.fromEntries(owed))
  // Every chip's count from one GROUP BY over every match: each standing once, added up for the chips that show it.
  const byStanding = new Map(
    (db.prepare(`${WITH_OWED} SELECT ${STANDING_SQL} AS standing, count(*) AS n ${FROM_INVOICE} WHERE ${where} GROUP BY standing`).all(owedJson, today, ...params) as Array<{ standing: InvoiceStanding; n: number }>).map(
      (r) => [r.standing, r.n]
    )
  )
  const counts = Object.fromEntries(INVOICE_FILTERS.map((f) => [f, FILTER_STANDINGS[f].reduce((n, s) => n + (byStanding.get(s) ?? 0), 0)])) as Record<InvoiceFilter, number>

  const shown = filter === 'all' ? { sql: '', params: [] } : { sql: ` AND ${STANDING_SQL} IN (${FILTER_STANDINGS[filter].map(() => '?').join(', ')})`, params: [today, ...FILTER_STANDINGS[filter]] }
  const rows = (
    db.prepare(`${WITH_OWED} SELECT ${INVOICE_COLUMNS}${FROM_INVOICE} WHERE ${where}${shown.sql} ORDER BY ${LIST_ORDER} LIMIT ? OFFSET ?`).all(owedJson, ...params, ...shown.params, limit, offset) as InvoiceDbRow[]
  ).map((r) => toRow(r, actor, today, owed))
  return { rows, total: counts[filter], counts, today, canDelete: roleAtLeast(actor.role, 'partner') }
}

// ── Lines ───────────────────────────────────────────────────────────────────

interface CleanLine {
  description: string
  service: string | null
  net_pence: number
  vat_rate: VatRate
  vat_pence: number
}

/** Refuses the values with the shared rule's problem, when there is one. */
function refuse(problem: InvoiceProblem | null): void {
  if (problem) throw invalid(problem.message, problem.field)
}

function cleanLines(value: unknown): CleanLine[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw invalid('The lines couldn’t be read.', 'lines')
  refuse(lineCountProblem(value.length))
  return value.map((raw, i) => {
    const l = record(raw) as Partial<InvoiceLineInput> & Record<string, unknown>
    const field = `lines.${i}`
    // Whether what was sent is text, and an amount, is main's to check; what a line must say is the shared rule.
    const description = optionalText(l.description, `${field}.description`, `Line ${i + 1}’s description`, { max: BILLING_LIMITS.description }) ?? ''
    refuse(lineDescriptionProblem(i, description))
    const net = optionalPence(l.netPence, `${field}.netPence`, `Line ${i + 1}’s amount`)
    refuse(lineAmountProblem(i, net))
    const amount = net as number // a missing amount was refused just above
    const rate = l.vatRate === undefined || l.vatRate === null ? 'standard' : oneOf(l.vatRate, VAT_RATES, `${field}.vatRate`, `Line ${i + 1}’s VAT rate`)
    return { description, service: optionalText(l.service, `${field}.service`, 'The service', { max: 60 }), net_pence: amount, vat_rate: rate, vat_pence: vatOn(amount, VAT_RATE_PERCENT[rate]) }
  })
}

function writeLines(db: Db, invoiceId: number, lines: CleanLine[]): { net_pence: number; vat_pence: number; gross_pence: number } {
  db.prepare('DELETE FROM invoice_lines WHERE invoice_id = ?').run(invoiceId)
  const insert = db.prepare('INSERT INTO invoice_lines (invoice_id, position, description, service, net_pence, vat_rate, vat_pence) VALUES (?, ?, ?, ?, ?, ?, ?)')
  lines.forEach((l, i) => insert.run(invoiceId, i + 1, l.description, l.service, l.net_pence, l.vat_rate, l.vat_pence))
  const t = invoiceTotals(lines.map((l) => ({ netPence: l.net_pence, vatPence: l.vat_pence })))
  return { net_pence: t.netPence, vat_pence: t.vatPence, gross_pence: t.grossPence }
}

// ── Saving ──────────────────────────────────────────────────────────────────

const FIELD_WORDS: Record<string, string> = {
  client_id: 'client',
  kind: 'kind',
  credits_invoice_id: 'the invoice it is against',
  invoice_date: 'date',
  due_date: 'due date',
  reference: 'reference',
  notes: 'notes',
  lines: 'lines'
}

const auditable = (r: InvoiceDbRow | null): Row | null =>
  r && {
    client_id: r.client_id,
    kind: r.kind,
    status: r.status,
    number: r.number,
    credits_invoice_id: r.credits_invoice_id,
    invoice_date: r.invoice_date,
    due_date: r.due_date,
    reference: r.reference,
    notes: r.notes,
    net_pence: r.net_pence,
    vat_pence: r.vat_pence,
    gross_pence: r.gross_pence,
    paid_on: r.paid_on,
    cancelled_reason: r.cancelled_reason
  }

interface CreditTarget {
  id: number
  client_id: number
  kind: InvoiceKind
  status: InvoiceStatus
  number: string | null
  gross_pence: number
}

/** The issued invoice a credit note is against: the same client's, and not a draft, cancelled or itself a credit note. */
function creditTarget(db: Db, id: number, clientId: number): CreditTarget {
  const t = db.prepare('SELECT id, client_id, kind, status, number, gross_pence FROM invoices WHERE id = ?').get(id) as CreditTarget | undefined
  if (!t || t.client_id !== clientId) throw invalid('That invoice isn’t one of this client’s.', 'creditsInvoiceId')
  if (t.kind === 'credit_note') throw invalid('A credit note can’t be against another credit note.', 'creditsInvoiceId')
  if (t.status === 'draft') throw conflict('That invoice is still a draft: change its lines instead of crediting it.', 'creditsInvoiceId')
  if (t.status === 'cancelled') throw conflict(`${t.number} is cancelled, so there is nothing to credit.`, 'creditsInvoiceId')
  return t
}

/** Refuses a credit note (with others already against the invoice) for more than the invoice. */
function checkCreditTotal(db: Db, target: CreditTarget, exceptId: number | null, grossPence: number): void {
  const others = (db.prepare("SELECT coalesce(sum(gross_pence), 0) AS n FROM invoices WHERE credits_invoice_id = ? AND status <> 'cancelled' AND id IS NOT ?").get(target.id, exceptId) as { n: number }).n
  if (others + grossPence > target.gross_pence) {
    throw invalid(`Credit notes against ${target.number} would come to ${formatPence(others + grossPence)}, more than the invoice (${formatPence(target.gross_pence)}).`, 'lines')
  }
}

/** A new draft, or changes to one; on an issued invoice only the due date, reference and notes change. */
export function saveInvoice(db: Db, actor: Actor, req: SaveInvoiceInput | undefined, now: Date): InvoiceSaveResult {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The invoice')
  const v = record(body.values) as Partial<InvoiceInput> & Record<string, unknown>
  return db.transaction((): InvoiceSaveResult => {
    const before = id === null ? null : invoiceFor(db, actor, id)
    const draft = !before || before.status === 'draft'
    if (before && before.status !== 'draft' && before.status !== 'open') {
      throw conflict(`${nameOf(before)} is ${before.status}, so it can’t be changed. Reopen it first.`)
    }
    if (!draft && (has(v, 'lines') || has(v, 'clientId') || has(v, 'kind') || has(v, 'creditsInvoiceId') || has(v, 'invoiceDate'))) {
      throw conflict(`${nameOf(before as InvoiceDbRow)} has been issued, so its lines, client and date are fixed. Raise a credit note to put a mistake right.`)
    }
    const values: Row = {}
    const clientId = before && !has(v, 'clientId') ? before.client_id : requiredId(v.clientId, 'clientId', 'The client')
    assertClientAccess(db, actor, clientId)
    if (before && clientId !== before.client_id) {
      // Billed work stays with its own client: its lines describe that client's work.
      const billed = (db.prepare('SELECT count(*) AS n FROM wip_entries WHERE invoice_id = ?').get(before.id) as { n: number }).n
      if (billed > 0) {
        throw conflict(`This draft has ${before.client_name}’s work in progress on it, so its client can’t change. Delete the draft to put that work back as unbilled, then start a new invoice for the other client.`, 'clientId')
      }
    }
    values.client_id = clientId
    const kind: InvoiceKind = before ? before.kind : v.kind === undefined || v.kind === null ? 'invoice' : oneOf(v.kind, INVOICE_KINDS, 'kind', 'The kind')
    values.kind = kind
    let target: CreditTarget | null = null
    if (draft && (!before || has(v, 'creditsInvoiceId') || clientId !== before.client_id)) {
      const wanted = has(v, 'creditsInvoiceId') ? (v.creditsInvoiceId as number | null) : before && clientId === before.client_id ? before.credits_invoice_id : null
      if (wanted !== null && wanted !== undefined) {
        if (kind !== 'credit_note') throw invalid('Only a credit note is against an invoice.', 'creditsInvoiceId')
        target = creditTarget(db, requiredId(wanted, 'creditsInvoiceId', 'The invoice'), clientId)
      }
      values.credits_invoice_id = target?.id ?? null
    } else if (before?.credits_invoice_id) {
      target = creditTarget(db, before.credits_invoice_id, clientId)
    }
    if (draft && (!before || has(v, 'invoiceDate'))) values.invoice_date = optionalDate(v.invoiceDate, 'invoiceDate', 'The invoice date')
    if (!before || has(v, 'dueDate')) values.due_date = optionalDate(v.dueDate, 'dueDate', 'The due date')
    const invoiceDate = (has(values, 'invoice_date') ? values.invoice_date : before?.invoice_date) as string | null
    const dueDate = (has(values, 'due_date') ? values.due_date : before?.due_date) as string | null
    refuse(dueDateProblem(invoiceDate, dueDate))
    if (!before || has(v, 'reference')) values.reference = optionalText(v.reference, 'reference', 'The reference', { max: BILLING_LIMITS.reference })
    if (!before || has(v, 'notes')) values.notes = optionalText(v.notes, 'notes', 'The notes', { max: BILLING_LIMITS.notes })
    const lines = draft && (!before || has(v, 'lines')) ? cleanLines(v.lines) : null
    if (lines && target) checkCreditTotal(db, target, before?.id ?? null, invoiceTotals(lines.map((l) => ({ netPence: l.net_pence, vatPence: l.vat_pence }))).grossPence)
    else if (target && before) checkCreditTotal(db, target, before.id, before.gross_pence)

    if (before) {
      const changes = onlyChanged(before as unknown as Row, values)
      let changedLines = false
      if (lines) {
        const current = linesOf(db, before.id)
        changedLines = JSON.stringify(current.map((l) => [l.description, l.service, l.netPence, l.vatRate])) !== JSON.stringify(lines.map((l) => [l.description, l.service, l.net_pence, l.vat_rate]))
        if (changedLines) Object.assign(changes, writeLines(db, before.id, lines))
      }
      if (Object.keys(changes).length === 0) return detailResult(db, actor, before.id, now)
      updateRow(db, 'invoices', before.id, changes, actor, now)
      const after = invoiceDbRow(db, before.id) as InvoiceDbRow
      const named = Object.keys(changes).filter((k) => !['net_pence', 'vat_pence', 'gross_pence'].includes(k))
      if (changedLines) named.push('lines')
      recordChange(
        db,
        actor,
        {
          action: 'invoices.update',
          entity: 'invoice',
          entityId: before.id,
          clientId: after.client_id,
          summary: `Changed ${nameOf(after)} for ${after.client_name} (${changedWords(Object.fromEntries(named.map((k) => [k, true])), FIELD_WORDS)})`,
          before: auditable(before),
          after: auditable(after)
        },
        now
      )
      return detailResult(db, actor, before.id, now)
    }
    values.status = 'draft'
    const rowId = insertRow(db, 'invoices', values, actor, now)
    updateRow(db, 'invoices', rowId, writeLines(db, rowId, lines ?? []), actor, now)
    const after = invoiceDbRow(db, rowId) as InvoiceDbRow
    recordChange(
      db,
      actor,
      {
        action: 'invoices.create',
        entity: 'invoice',
        entityId: rowId,
        clientId: after.client_id,
        summary: `Added a draft ${kindWord(kind)} for ${after.client_name} (${formatPence(after.gross_pence)})${target ? ` against ${target.number}` : ''}`,
        after: auditable(after)
      },
      now
    )
    return detailResult(db, actor, rowId, now)
  })()
}

/** Gives a draft its number and dates, and makes it open. */
export function issueInvoice(db: Db, actor: Actor, req: IssueInvoiceInput | undefined, now: Date): InvoiceSaveResult {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The invoice')
  const today = todayInLondon(now)
  return db.transaction((): InvoiceSaveResult => {
    const before = invoiceFor(db, actor, id)
    if (before.status !== 'draft') throw conflict(`${nameOf(before)} has already been issued.`)
    const lines = linesOf(db, before.id)
    if (lines.length === 0) throw invalid(`Add at least one line before issuing the ${kindWord(before.kind)}.`, 'lines')
    const settings = readBillingSettings(db)
    const invoiceDate = optionalDate(body.invoiceDate, 'invoiceDate', 'The invoice date') ?? before.invoice_date ?? today
    const dueDate = optionalDate(body.dueDate, 'dueDate', 'The due date') ?? (before.kind === 'credit_note' ? invoiceDate : (before.due_date ?? addDays(invoiceDate, settings.defaultDueDays)))
    refuse(dueDateProblem(invoiceDate, dueDate))
    if (before.credits_invoice_id !== null) checkCreditTotal(db, creditTarget(db, before.credits_invoice_id, before.client_id), before.id, before.gross_pence)
    const n = takeNextNumber(db, before.kind, actor.id)
    updateRow(db, 'invoices', before.id, { status: 'open', number: n.number, prefix: n.prefix, sequence: n.sequence, invoice_date: invoiceDate, due_date: dueDate, issued_at: now.toISOString(), issued_by: actor.id }, actor, now)
    const after = invoiceDbRow(db, before.id) as InvoiceDbRow
    recordChange(
      db,
      actor,
      {
        action: 'invoices.issue',
        entity: 'invoice',
        entityId: before.id,
        clientId: before.client_id,
        summary:
          before.kind === 'credit_note'
            ? `Issued credit note ${n.number} to ${before.client_name} for ${formatPence(after.gross_pence)}${after.credits_number ? ` against ${after.credits_number}` : ''}`
            : `Issued invoice ${n.number} to ${before.client_name} for ${formatPence(after.gross_pence)}, due ${formatCivilDate(dueDate)}`,
        before: { status: 'draft', number: null },
        after: { status: 'open', number: n.number, invoice_date: invoiceDate, due_date: dueDate, gross_pence: after.gross_pence }
      },
      now
    )
    return detailResult(db, actor, before.id, now, before.kind === 'credit_note' ? `Credit note ${n.number} is issued.` : `Invoice ${n.number} is issued, due ${formatCivilDate(dueDate)}.`)
  })()
}

export function markInvoicePaid(db: Db, actor: Actor, req: { id: number; paidOn?: CivilDate | null } | undefined, now: Date): InvoiceSaveResult {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The invoice')
  const today = todayInLondon(now)
  return db.transaction((): InvoiceSaveResult => {
    const before = invoiceFor(db, actor, id)
    if (before.kind === 'credit_note') throw conflict('A credit note isn’t paid: it reduces what the client owes.')
    if (before.status !== 'open') throw conflict(before.status === 'paid' ? `${nameOf(before)} is already marked paid.` : `${nameOf(before)} is ${before.status}, so it can’t be marked paid.`)
    const paidOn = optionalDate(body.paidOn, 'paidOn', 'The date it was paid') ?? today
    if (paidOn > today) throw invalid('The date it was paid can’t be in the future.', 'paidOn')
    updateRow(db, 'invoices', id, { status: 'paid', paid_on: paidOn }, actor, now)
    recordChange(
      db,
      actor,
      { action: 'invoices.markPaid', entity: 'invoice', entityId: id, clientId: before.client_id, summary: `Marked ${before.number} for ${before.client_name} paid on ${formatCivilDate(paidOn)}`, before: { status: 'open', paid_on: null }, after: { status: 'paid', paid_on: paidOn } },
      now
    )
    return detailResult(db, actor, id, now)
  })()
}

/** A paid or cancelled invoice back to open. */
export function reopenInvoice(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): InvoiceSaveResult {
  const id = requiredId(record(req).id, 'id', 'The invoice')
  return db.transaction((): InvoiceSaveResult => {
    const before = invoiceFor(db, actor, id)
    if (before.status === 'open') throw conflict(`${nameOf(before)} is already open.`)
    if (before.status === 'draft') throw conflict(`${nameOf(before)} is a draft: issue it instead.`)
    // A credit note back in play is checked as when it was issued: against an invoice still open, and not more than it.
    if (before.kind === 'credit_note' && before.credits_invoice_id !== null) checkCreditTotal(db, creditTarget(db, before.credits_invoice_id, before.client_id), before.id, before.gross_pence)
    updateRow(db, 'invoices', id, { status: 'open', paid_on: null, cancelled_reason: null, cancelled_at: null }, actor, now)
    recordChange(
      db,
      actor,
      { action: 'invoices.reopen', entity: 'invoice', entityId: id, clientId: before.client_id, summary: `Reopened ${before.number} for ${before.client_name} (was ${before.status})`, before: auditable(before), after: auditable(invoiceDbRow(db, id)) },
      now
    )
    return detailResult(db, actor, id, now, before.status === 'cancelled' && before.kind === 'invoice' ? 'Work in progress that was on it stays unbilled.' : null)
  })()
}

/** An open invoice is cancelled with a reason; it keeps its number, and work billed on it is unbilled again. */
export function cancelInvoice(db: Db, actor: Actor, req: { id: number; reason: string } | undefined, now: Date): InvoiceSaveResult {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The invoice')
  const reason = requiredText(body.reason, 'reason', 'Why it is cancelled', { max: 500 })
  return db.transaction((): InvoiceSaveResult => {
    const before = invoiceFor(db, actor, id)
    if (before.status === 'draft') throw conflict('A draft isn’t cancelled: delete it instead.')
    if (before.status !== 'open') throw conflict(`${nameOf(before)} is already ${before.status}.`)
    // A credit note must stay against a live invoice: once the invoice is cancelled, the credit counts for nothing, and the two records would no longer agree.
    const credits = (db.prepare("SELECT number FROM invoices WHERE credits_invoice_id = ? AND status IN ('open', 'paid') ORDER BY sequence, id").all(id) as Array<{ number: string }>).map((c) => c.number)
    if (credits.length > 0) {
      const list = credits.length === 1 ? credits[0] : `${credits.slice(0, -1).join(', ')} and ${credits[credits.length - 1]}`
      throw conflict(
        credits.length === 1
          ? `Credit note ${list} is against ${before.number}. Cancel ${list} first, or leave the invoice as it is: it is already credited.`
          : `Credit notes ${list} are against ${before.number}. Cancel them first, or leave the invoice as it is: it is already credited.`
      )
    }
    updateRow(db, 'invoices', id, { status: 'cancelled', cancelled_reason: reason, cancelled_at: now.toISOString() }, actor, now)
    const released = db.prepare('UPDATE wip_entries SET invoice_id = NULL, updated_at = ?, updated_by = ? WHERE invoice_id = ?').run(now.toISOString(), actor.id, id).changes
    recordChange(
      db,
      actor,
      {
        action: 'invoices.cancel',
        entity: 'invoice',
        entityId: id,
        clientId: before.client_id,
        summary: `Cancelled ${before.number} for ${before.client_name}: ${reason}${released ? ` (${released} work in progress ${released === 1 ? 'entry is' : 'entries are'} unbilled again)` : ''}`,
        before: { status: 'open' },
        after: { status: 'cancelled', cancelled_reason: reason, wip_released: released }
      },
      now
    )
    return detailResult(db, actor, id, now, released ? `${released === 1 ? '1 work in progress entry is' : `${released} work in progress entries are`} unbilled again.` : null)
  })()
}

/** A draft goes for anyone who may see the client; an issued invoice only for a partner. */
export function deleteInvoice(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): void {
  const id = requiredId(record(req).id, 'id', 'The invoice')
  db.transaction(() => {
    const before = invoiceFor(db, actor, id)
    if (before.status !== 'draft') requirePartnerToDelete(actor, `an issued ${kindWord(before.kind)}`)
    // Deleting the invoice would leave its credit notes against nothing (the link is cleared), and an issued
    // or reopened one would then count as money on account and reduce the client's other invoices.
    const credits = db.prepare('SELECT number FROM invoices WHERE credits_invoice_id = ? ORDER BY number IS NULL, sequence, id').all(id) as Array<{ number: string | null }>
    if (credits.length > 0) {
      const name = nameOf(before)
      const one = credits.length === 1 ? credits[0].number : null
      const names = credits.map((c) => c.number ?? 'a draft credit note')
      const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
      const what = credits.length > 1 ? `Credit notes ${list} are` : one ? `Credit note ${one} is` : 'A draft credit note is'
      throw conflict(`${what} against ${name}, so ${name} can’t be deleted: the credit would be left against nothing and count as money on account. Delete ${credits.length > 1 ? 'them' : (one ?? 'it')} first, or keep the invoice.`)
    }
    const released = (db.prepare('SELECT count(*) AS n FROM wip_entries WHERE invoice_id = ?').get(id) as { n: number }).n
    db.prepare('DELETE FROM invoices WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      {
        action: 'invoices.delete',
        entity: 'invoice',
        entityId: id,
        clientId: before.client_id,
        summary: `Deleted ${nameOf(before)} for ${before.client_name} (${formatPence(before.gross_pence)})${released ? `; ${released} work in progress ${released === 1 ? 'entry is' : 'entries are'} unbilled again` : ''}`,
        before: auditable(before)
      },
      now
    )
  })()
}

// ── Billing work in progress ────────────────────────────────────────────────

/** Puts a client's unbilled entries on a new draft invoice. */
export function billWip(db: Db, actor: Actor, req: BillWipInput | undefined, now: Date): InvoiceSaveResult {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  if (body.allUnbilled !== undefined && body.allUnbilled !== true) throw invalid('Choose the entries to bill, or bill everything unbilled.', 'allUnbilled')
  const allUnbilled = body.allUnbilled === true
  if (allUnbilled && body.entryIds !== undefined && body.entryIds !== null) throw invalid('Choose the entries to bill, or bill everything unbilled, not both.', 'entryIds')
  const chosen = allUnbilled ? null : idList(body.entryIds, 'entries', 500)
  const groupBy = body.groupBy === 'service' ? 'service' : 'entry'
  return db.transaction((): InvoiceSaveResult => {
    assertClientAccess(db, actor, clientId)
    // Every unbilled, billable entry is read inside the transaction that bills it, so none is left behind
    // and none billed twice, however many there are (R-05).
    const rows = chosen
      ? (db.prepare(`${SELECT_WIP} WHERE w.id IN (${chosen.map(() => '?').join(', ')}) ORDER BY w.entry_date, w.id`).all(...chosen) as WipDbRow[])
      : (db.prepare(`${SELECT_WIP} WHERE w.client_id = ? AND w.invoice_id IS NULL AND w.billable = 1 ORDER BY w.entry_date, w.id`).all(clientId) as WipDbRow[])
    const entries = rows.map((r) => toWipEntry(r, actor))
    if (chosen && entries.length !== chosen.length) throw notFound('Some of those entries are no longer on file. Refresh the list.')
    if (entries.length === 0) throw conflict('There is no unbilled work in progress for this client to bill.')
    const ids = entries.map((e) => e.id)
    for (const e of entries) {
      if (e.client.id !== clientId) throw invalid('Every entry on an invoice must be the same client’s.', 'entryIds')
      if (e.invoice) throw conflict(`The entry “${e.description}” is already on ${e.invoice.number ?? 'a draft invoice'}.`, 'entryIds')
      if (!e.billable) throw conflict(`The entry “${e.description}” is marked not billable. Mark it billable first.`, 'entryIds')
    }
    const settings = readBillingSettings(db)
    let lines: InvoiceLineInput[]
    if (groupBy === 'service') {
      const groups = new Map<string, { service: string | null; net: number }>()
      for (const e of entries) {
        const key = e.service ?? ''
        const g = groups.get(key) ?? { service: e.service, net: 0 }
        g.net += e.valuePence
        groups.set(key, g)
      }
      lines = [...groups.values()].map((g) => ({ description: g.service ? serviceLabel(g.service) : 'Professional services', service: g.service, netPence: g.net, vatRate: settings.defaultVatRate }))
    } else {
      lines = entries.map((e) => ({ description: `${formatCivilDate(e.entryDate)} · ${e.description}${e.kind === 'time' && e.minutes ? ` (${Math.floor(e.minutes / 60)}h ${e.minutes % 60}m)` : ''}`, service: e.service, netPence: e.valuePence, vatRate: settings.defaultVatRate }))
    }
    const created = saveInvoice(db, actor, { values: { clientId, kind: 'invoice', lines } }, now)
    const stamp = db.prepare('UPDATE wip_entries SET invoice_id = ?, updated_at = ?, updated_by = ? WHERE id = ?')
    for (const id of ids) stamp.run(created.invoice.id, now.toISOString(), actor.id, id)
    recordChange(
      db,
      actor,
      {
        action: 'wip.bill',
        entity: 'invoice',
        entityId: created.invoice.id,
        clientId,
        summary: `Billed ${entries.length === 1 ? '1 work in progress entry' : `${entries.length} work in progress entries`} (${formatPence(entries.reduce((s, e) => s + e.valuePence, 0))}) onto a draft invoice for ${created.invoice.client.name}`,
        after: { invoice_id: created.invoice.id, entry_ids: ids }
      },
      now
    )
    return detailResult(db, actor, created.invoice.id, now, `${entries.length === 1 ? '1 entry is' : `${entries.length} entries are`} on the draft. Check the lines, then issue it.`)
  })()
}

// ── The printed invoice ─────────────────────────────────────────────────────

export async function saveInvoicePdf(db: Db, actor: Actor, req: { id: number } | undefined, platform: BackupPlatform, now: Date): Promise<InvoiceFileResult> {
  const id = requiredId(record(req).id, 'id', 'The invoice')
  const detail = getInvoice(db, actor, id, now)
  const title = detail.number ? `${detail.kind === 'credit_note' ? 'Credit note' : 'Invoice'} ${detail.number} - ${detail.client.name}` : `Draft ${kindWord(detail.kind)} - ${detail.client.name}`
  const path = await platform.chooseSavePath({ title: `Save the ${kindWord(detail.kind)}`, defaultPath: licensedFileName(title, 'pdf', firmName(db), now), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (!path) return { saved: false, path: null }
  const pdf = await platform.renderPdf(invoiceHtml(detail, now))
  const saved = path.toLowerCase().endsWith('.pdf') ? path : `${path}.pdf`
  writeFileAtomic(saved, pdf, { mode: 0o600 })
  recordChange(db, actor, { action: 'invoices.savePdf', entity: 'invoice', entityId: id, clientId: detail.client.id, summary: `Saved ${detail.number ?? `the draft ${kindWord(detail.kind)}`} for ${detail.client.name} as a PDF`, after: { path: saved } }, now)
  return { saved: true, path: saved }
}

export async function printInvoice(db: Db, actor: Actor, req: { id: number } | undefined, platform: BackupPlatform, now: Date): Promise<{ printed: boolean }> {
  const id = requiredId(record(req).id, 'id', 'The invoice')
  const detail = getInvoice(db, actor, id, now)
  const printed = await platform.printHtml(invoiceHtml(detail, now))
  if (printed) recordChange(db, actor, { action: 'invoices.print', entity: 'invoice', entityId: id, clientId: detail.client.id, summary: `Printed ${detail.number ?? `the draft ${kindWord(detail.kind)}`} for ${detail.client.name}` }, now)
  return { printed }
}

/** A client's invoices, newest first (for the client file). */
export function invoicesFor(db: Db, actor: Actor, clientId: number, now: Date, limit = 200): InvoiceRow[] {
  const today = todayInLondon(now)
  const owed = invoiceOwed(db, actor, clientId, now)
  return (db.prepare(`${SELECT_INVOICE} WHERE i.client_id = ? ORDER BY coalesce(i.invoice_date, substr(i.created_at, 1, 10)) DESC, i.id DESC LIMIT ?`).all(clientId, limit) as InvoiceDbRow[]).map((r) => toRow(r, actor, today, owed))
}
