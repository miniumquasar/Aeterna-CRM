/**
 * What clients owe the practice, worked out one way everywhere (the rules
 * are in computeReceivables, src/shared/domain/money.ts): Billing, the
 * client file, Home and the forecast all read from here. Staff see only
 * their own clients' figures; the practice summary for them is the summary
 * of their clients. Owned by the work domain.
 */
import type { PersonRef } from '@shared/contracts/clients'
import type { ClientBalance, ReceivablesSummary, WipSummary } from '@shared/contracts/work'
import { todayInLondon } from '@shared/domain/dates'
import { computeReceivables, sumReceivables, type ClientReceivables, type ReceivableInvoice, type ReceivableReceipt } from '@shared/domain/money'
import type { Actor } from '@shared/domain/roles'
import { assertClientAccess, clientScopeSql } from '../../access/policy'
import type { Db } from '../../db/connection'
import { CLIENT_COLUMNS, workClient, type ClientColumns } from './common'

interface InvoiceLine {
  id: number
  client_id: number
  kind: 'invoice' | 'credit_note'
  status: 'draft' | 'open' | 'paid' | 'cancelled'
  invoice_date: string | null
  due_date: string | null
  gross_pence: number
  credits_invoice_id: number | null
}

interface ReceiptLine {
  id: number
  client_id: number
  invoice_id: number | null
  received_on: string
  amount_pence: number
}

const emptyFor = (clientId: number): ClientReceivables => ({
  clientId,
  invoicedPence: 0,
  creditedPence: 0,
  receivedPence: 0,
  owedPence: 0,
  overduePence: 0,
  creditPence: 0,
  aged: { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 },
  openInvoices: 0,
  overdueInvoices: 0
})

function lines(db: Db, actor: Actor, clientId: number | null, now: Date, owedOut?: Map<number, number>): Map<number, ClientReceivables> {
  const scope = clientScopeSql(actor, 'c')
  const where = clientId === null ? scope.sql : `${scope.sql} AND c.id = ?`
  const params = clientId === null ? scope.params : [...scope.params, clientId]
  const invoices = (
    db.prepare(`SELECT i.id, i.client_id, i.kind, i.status, i.invoice_date, i.due_date, i.gross_pence, i.credits_invoice_id FROM invoices i JOIN clients c ON c.id = i.client_id WHERE ${where}`).all(...params) as InvoiceLine[]
  ).map(
    (i): ReceivableInvoice => ({ id: i.id, clientId: i.client_id, kind: i.kind, status: i.status, invoiceDate: i.invoice_date, dueDate: i.due_date, grossPence: i.gross_pence, creditsInvoiceId: i.credits_invoice_id })
  )
  const receipts = (
    db.prepare(`SELECT r.id, r.client_id, r.invoice_id, r.received_on, r.amount_pence FROM receipts r JOIN clients c ON c.id = r.client_id WHERE ${where} ORDER BY r.received_on, r.id`).all(...params) as ReceiptLine[]
  ).map((r): ReceivableReceipt => ({ id: r.id, clientId: r.client_id, invoiceId: r.invoice_id, receivedOn: r.received_on, amountPence: r.amount_pence }))
  return computeReceivables(invoices, receipts, todayInLondon(now), owedOut)
}

/** What is still owed on each invoice the person may see (invoice id → pence); 0 for one settled, cancelled, a draft or a credit note. */
export function invoiceOwed(db: Db, actor: Actor, clientId: number | null = null, now: Date = new Date()): Map<number, number> {
  const owed = new Map<number, number>()
  lines(db, actor, clientId, now, owed)
  return owed
}

/** One client's figures (the person must be able to see the client). */
export function clientReceivables(db: Db, actor: Actor, clientId: number, now: Date = new Date()): ClientReceivables {
  assertClientAccess(db, actor, clientId)
  return lines(db, actor, clientId, now).get(clientId) ?? emptyFor(clientId)
}

/** Every client (in the person's scope) with invoices or receipts, most owed first. */
export function allClientReceivables(db: Db, actor: Actor, now: Date = new Date()): ClientBalance[] {
  const figures = lines(db, actor, null, now)
  if (figures.size === 0) return []
  const ids = [...figures.keys()]
  const rows = db
    .prepare(`SELECT ${CLIENT_COLUMNS}, a.name AS assignee_name FROM clients c LEFT JOIN users a ON a.id = c.assigned_to WHERE c.id IN (${ids.map(() => '?').join(', ')})`)
    .all(...ids) as Array<ClientColumns & { assignee_name: string | null }>
  const out: ClientBalance[] = rows.map((r) => ({
    ...(figures.get(r.client_id) as ClientReceivables),
    client: workClient(r),
    assignee: r.client_assigned_to !== null && r.assignee_name ? ({ id: r.client_assigned_to, name: r.assignee_name } as PersonRef) : null
  }))
  return out.sort((a, b) => b.owedPence - a.owedPence || b.creditPence - a.creditPence || a.client.name.localeCompare(b.client.name, 'en-GB'))
}

/** Billable work not yet on an invoice, in the person's scope. */
export function unbilledWip(db: Db, actor: Actor): WipSummary {
  const scope = clientScopeSql(actor, 'c')
  const r = db
    .prepare(
      `SELECT coalesce(sum(w.value_pence), 0) AS pence, count(*) AS entries, count(DISTINCT w.client_id) AS clients, min(w.entry_date) AS oldest
       FROM wip_entries w JOIN clients c ON c.id = w.client_id WHERE w.invoice_id IS NULL AND w.billable = 1 AND ${scope.sql}`
    )
    .get(...scope.params) as { pence: number; entries: number; clients: number; oldest: string | null }
  return { unbilledPence: r.pence, unbilledEntries: r.entries, clients: r.clients, oldestUnbilled: r.oldest }
}

/** Billing's tiles and Home's: what is owed, overdue and held, aged, with drafts and unbilled work. */
export function receivablesSummary(db: Db, actor: Actor, now: Date = new Date()): ReceivablesSummary {
  const s = sumReceivables(lines(db, actor, null, now).values())
  const scope = clientScopeSql(actor, 'c')
  const drafts = (db.prepare(`SELECT count(*) AS n FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.status = 'draft' AND ${scope.sql}`).get(...scope.params) as { n: number }).n
  return {
    invoicedPence: s.invoicedPence,
    creditedPence: s.creditedPence,
    receivedPence: s.receivedPence,
    owedPence: s.owedPence,
    overduePence: s.overduePence,
    creditPence: s.creditPence,
    aged: s.aged,
    openInvoices: s.openInvoices,
    overdueInvoices: s.overdueInvoices,
    clientsOwing: s.clientsOwing,
    draftInvoices: drafts,
    unbilledWipPence: unbilledWip(db, actor).unbilledPence,
    today: todayInLondon(now)
  }
}
