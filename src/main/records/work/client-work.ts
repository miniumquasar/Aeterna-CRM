/**
 * The client file's Work tab in one read: open tasks, unbilled work in
 * progress, invoices, recent receipts and the balance. Owned by the work
 * domain.
 */
import type { ClientWork } from '@shared/contracts/work'
import { todayInLondon } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../../db/connection'
import { clientFor, workClient } from './common'
import { invoicesFor } from './invoices'
import { clientReceivables } from './receivables'
import { SELECT_RECEIPT, toReceiptRow, type ReceiptDbRow } from './receipts'
import { clientTasks } from './tasks'
import { unbilledFor } from './wip'

export function clientWork(db: Db, actor: Actor, clientId: number, now: Date): ClientWork {
  const client = clientFor(db, actor, clientId)
  const tasks = clientTasks(db, actor, clientId, now)
  const done = (db.prepare("SELECT count(*) AS n FROM tasks WHERE client_id = ? AND status IN ('done', 'cancelled')").get(clientId) as { n: number }).n
  const unbilled = unbilledFor(db, clientId, actor)
  const wip = db
    .prepare(
      `SELECT coalesce(sum(CASE WHEN invoice_id IS NOT NULL THEN value_pence END), 0) AS billed,
         coalesce(sum(CASE WHEN invoice_id IS NULL AND billable = 0 THEN value_pence END), 0) AS not_billable
       FROM wip_entries WHERE client_id = ?`
    )
    .get(clientId) as { billed: number; not_billable: number }
  const receipts = (db.prepare(`${SELECT_RECEIPT} WHERE r.client_id = ? ORDER BY r.received_on DESC, r.id DESC LIMIT 50`).all(clientId) as ReceiptDbRow[]).map((r) => toReceiptRow(r, actor))
  return {
    client: workClient(client),
    tasks: { open: tasks.open, done },
    wip: {
      unbilled,
      unbilledPence: unbilled.reduce((s, e) => s + e.valuePence, 0),
      unbilledMinutes: unbilled.reduce((s, e) => s + (e.minutes ?? 0), 0),
      billedPence: wip.billed,
      notBillablePence: wip.not_billable
    },
    invoices: invoicesFor(db, actor, clientId, now),
    receipts,
    balance: clientReceivables(db, actor, clientId, now),
    today: todayInLondon(now)
  }
}
