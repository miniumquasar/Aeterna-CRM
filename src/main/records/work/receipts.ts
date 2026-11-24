/**
 * Receipts: money received from a client, optionally for one invoice;
 * below zero for a refund. How a receipt pays invoices is worked out in
 * receivables.ts (one way everywhere). A record the practice must keep: it
 * stops the client being deleted, and only a partner deletes one. Staff
 * see and change only their own clients' receipts. Owned by the work domain.
 */
import type { PersonRef } from '@shared/contracts/clients'
import type { ReceiptInput, ReceiptList, ReceiptListQuery, ReceiptMethod, ReceiptRow, SaveReceiptInput } from '@shared/contracts/work'
import { BILLING_LIMITS, RECEIPT_METHODS } from '@shared/domain/work'
import { todayInLondon } from '@shared/domain/dates'
import { formatPence } from '@shared/domain/money'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess, clientScopeSql, requirePartnerToDelete } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { ReceiptsRow } from '../../db/schema.generated'
import { wordsMatchSql } from '../../db/sql'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { optionalInteger, optionalOneOf, optionalPence, optionalText, record, requiredDate, requiredId } from '../../ipc/input'
import { CLIENT_COLUMNS, changedWords, dateRange, has, insertRow, limitOf, onlyChanged, person, searchOf, updateRow, workClient, type ClientColumns, type Row } from './common'

/** A receipt as SELECT_RECEIPT reads it: its own columns, its client's, who recorded it and its invoice's number. */
export type ReceiptDbRow = Pick<
  ReceiptsRow,
  'id' | 'client_id' | 'invoice_id' | 'received_on' | 'amount_pence' | 'reference' | 'notes' | 'recorded_by' | 'created_at' | 'updated_at'
> &
  ClientColumns & {
    method: ReceiptMethod | null
    recorded_by_name: string | null
    invoice_number: string | null
  }

/** A receipt with its client, who recorded it and the invoice it is for: `r`, `c`, `u` and `i`. */
const FROM_RECEIPT = `
  FROM receipts r
  JOIN clients c ON c.id = r.client_id
  LEFT JOIN users u ON u.id = r.recorded_by
  LEFT JOIN invoices i ON i.id = r.invoice_id`

export const SELECT_RECEIPT = `
  SELECT r.*, ${CLIENT_COLUMNS}, u.name AS recorded_by_name, i.number AS invoice_number${FROM_RECEIPT}`

export function toReceiptRow(r: ReceiptDbRow, actor: Actor): ReceiptRow {
  return {
    id: r.id,
    client: workClient(r),
    invoice: r.invoice_id !== null ? { id: r.invoice_id, number: r.invoice_number } : null,
    receivedOn: r.received_on,
    amountPence: r.amount_pence,
    method: r.method,
    reference: r.reference,
    notes: r.notes,
    recordedBy: person(r.recorded_by, r.recorded_by_name) as PersonRef | null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    can: { edit: true, delete: roleAtLeast(actor.role, 'partner') }
  }
}

function receiptDbRow(db: Db, id: number): ReceiptDbRow | null {
  return (db.prepare(`${SELECT_RECEIPT} WHERE r.id = ?`).get(id) as ReceiptDbRow | undefined) ?? null
}

function receiptFor(db: Db, actor: Actor, id: number): ReceiptDbRow {
  const row = receiptDbRow(db, id)
  if (!row) throw notFound('That receipt is no longer on file.')
  assertClientAccess(db, actor, row.client_id)
  return row
}

export function getReceipt(db: Db, actor: Actor, id: number): ReceiptRow {
  return toReceiptRow(receiptFor(db, actor, id), actor)
}

/** What the search reads, in the order the old JavaScript filter joined it: the client's name and code, the reference, the invoice's number and the notes. */
const SEARCHED = ['c.name', 'c.code', 'r.reference', 'i.number', 'r.notes']

/**
 * Billing's receipts: newest first, filtered (client, invoice, dates),
 * searched, counted, added up and paged in SQL. `total` and `totalPence`
 * cover every match, not only the page in `rows`.
 */
export function listReceipts(db: Db, actor: Actor, req: ReceiptListQuery | undefined): ReceiptList {
  const body = req ? record(req) : {}
  const scope = clientScopeSql(actor, 'c')
  const parts = [scope.sql]
  const params: unknown[] = [...scope.params]
  if (body.clientId !== undefined && body.clientId !== null) {
    const clientId = requiredId(body.clientId, 'clientId', 'The client')
    assertClientAccess(db, actor, clientId)
    parts.push('r.client_id = ?')
    params.push(clientId)
  }
  if (body.invoiceId !== undefined && body.invoiceId !== null) {
    parts.push('r.invoice_id = ?')
    params.push(requiredId(body.invoiceId, 'invoiceId', 'The invoice'))
  }
  const { from, to } = dateRange(body)
  if (from) {
    parts.push('r.received_on >= ?')
    params.push(from)
  }
  if (to) {
    parts.push('r.received_on <= ?')
    params.push(to)
  }
  const search = wordsMatchSql(SEARCHED, searchOf(body))
  parts.push(search.sql)
  params.push(...search.params)
  const limit = limitOf(body)
  const offset = optionalInteger(body.offset, 'offset', 'Where the page starts', { min: 0 }) ?? 0
  const where = parts.join(' AND ')
  const sums = db.prepare(`SELECT count(*) AS n, coalesce(sum(r.amount_pence), 0) AS pence ${FROM_RECEIPT} WHERE ${where}`).get(...params) as { n: number; pence: number }
  const rows = (db.prepare(`${SELECT_RECEIPT} WHERE ${where} ORDER BY r.received_on DESC, r.id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset) as ReceiptDbRow[]).map((r) => toReceiptRow(r, actor))
  return { rows, total: sums.n, totalPence: sums.pence, canDelete: roleAtLeast(actor.role, 'partner') }
}

// ── Saving ──────────────────────────────────────────────────────────────────

const FIELD_WORDS: Record<string, string> = { client_id: 'client', invoice_id: 'invoice', received_on: 'date received', amount_pence: 'amount', method: 'how it was paid', reference: 'reference', notes: 'notes' }

const auditable = (r: ReceiptDbRow | null): Row | null =>
  r && { client_id: r.client_id, invoice_id: r.invoice_id, received_on: r.received_on, amount_pence: r.amount_pence, method: r.method, reference: r.reference, notes: r.notes, recorded_by: r.recorded_by }

interface InvoiceForReceipt {
  id: number
  client_id: number
  kind: 'invoice' | 'credit_note'
  status: 'draft' | 'open' | 'paid' | 'cancelled'
  number: string | null
}

/** An issued invoice of the client's that a receipt can be for. */
export function invoiceForReceipt(db: Db, invoiceId: number, clientId: number): InvoiceForReceipt {
  const inv = db.prepare('SELECT id, client_id, kind, status, number FROM invoices WHERE id = ?').get(invoiceId) as InvoiceForReceipt | undefined
  if (!inv || inv.client_id !== clientId) throw invalid('That invoice isn’t one of this client’s.', 'invoiceId')
  if (inv.kind === 'credit_note') throw invalid('A receipt can’t be for a credit note. Record it against the invoice, or as money on account.', 'invoiceId')
  if (inv.status === 'draft') throw conflict('That invoice is still a draft. Issue it first, or record the money on account.', 'invoiceId')
  if (inv.status === 'cancelled') throw conflict(`${inv.number} is cancelled. Record the money against another invoice, or on account.`, 'invoiceId')
  return inv
}

/** Records money received, or changes a receipt. The person signed in is recorded as who entered it. */
export function saveReceipt(db: Db, actor: Actor, req: SaveReceiptInput | undefined, now: Date): ReceiptRow {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The receipt')
  const v = record(body.values) as Partial<ReceiptInput> & Record<string, unknown>
  const today = todayInLondon(now)
  return db.transaction((): ReceiptRow => {
    const before = id === null ? null : receiptFor(db, actor, id)
    const values: Row = {}
    const clientId = before && !has(v, 'clientId') ? before.client_id : requiredId(v.clientId, 'clientId', 'The client')
    assertClientAccess(db, actor, clientId)
    values.client_id = clientId
    if (!before || has(v, 'receivedOn')) {
      const d = requiredDate(v.receivedOn, 'receivedOn', 'The date received')
      if (d > today) throw invalid('The date received can’t be in the future.', 'receivedOn')
      values.received_on = d
    }
    if (!before || has(v, 'amountPence')) {
      const amount = optionalPence(v.amountPence, 'amountPence', 'The amount received', true)
      if (amount === null || amount === 0) throw invalid('Enter the amount received, in pounds and pence (below zero for a refund).', 'amountPence')
      values.amount_pence = amount
    }
    if (!before || has(v, 'invoiceId') || clientId !== before.client_id) {
      const wanted = has(v, 'invoiceId') ? (v.invoiceId as number | null) : before && clientId === before.client_id ? before.invoice_id : null
      values.invoice_id = wanted === null || wanted === undefined ? null : invoiceForReceipt(db, requiredId(wanted, 'invoiceId', 'The invoice'), clientId).id
    }
    if (!before || has(v, 'method')) values.method = optionalOneOf(v.method, RECEIPT_METHODS, 'method', 'How it was paid')
    if (!before || has(v, 'reference')) values.reference = optionalText(v.reference, 'reference', 'The reference', { max: BILLING_LIMITS.reference })
    if (!before || has(v, 'notes')) values.notes = optionalText(v.notes, 'notes', 'The notes', { max: BILLING_LIMITS.notes })

    if (before) {
      const changes = onlyChanged(before as unknown as Row, values)
      if (Object.keys(changes).length === 0) return toReceiptRow(before, actor)
      updateRow(db, 'receipts', before.id, changes, actor, now)
      const after = receiptDbRow(db, before.id) as ReceiptDbRow
      recordChange(
        db,
        actor,
        {
          action: 'receipts.update',
          entity: 'receipt',
          entityId: before.id,
          clientId: after.client_id,
          summary: `Changed the receipt of ${formatPence(after.amount_pence)} from ${after.client_name} (${changedWords(changes, FIELD_WORDS)})`,
          before: auditable(before),
          after: auditable(after)
        },
        now
      )
      return toReceiptRow(after, actor)
    }
    values.recorded_by = actor.id
    const rowId = insertRow(db, 'receipts', values, actor, now)
    const after = receiptDbRow(db, rowId) as ReceiptDbRow
    recordChange(
      db,
      actor,
      {
        action: 'receipts.create',
        entity: 'receipt',
        entityId: rowId,
        clientId: after.client_id,
        summary: after.amount_pence < 0 ? `Recorded a refund of ${formatPence(-after.amount_pence)} to ${after.client_name}` : `Recorded ${formatPence(after.amount_pence)} received from ${after.client_name}${after.invoice_number ? ` for ${after.invoice_number}` : ''}`,
        after: auditable(after)
      },
      now
    )
    return toReceiptRow(after, actor)
  })()
}

/** Partners only: receipts are records the practice must keep. */
export function deleteReceipt(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): void {
  requirePartnerToDelete(actor, 'a receipt')
  const id = requiredId(record(req).id, 'id', 'The receipt')
  db.transaction(() => {
    const before = receiptFor(db, actor, id)
    db.prepare('DELETE FROM receipts WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      { action: 'receipts.delete', entity: 'receipt', entityId: id, clientId: before.client_id, summary: `Deleted the receipt of ${formatPence(before.amount_pence)} from ${before.client_name} (received ${before.received_on})`, before: auditable(before) },
      now
    )
  })()
}
