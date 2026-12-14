/**
 * IPC handlers for the work domain: tasks, work in progress, invoices,
 * receipts and billing. The rules live in src/main/records/work/; every
 * handler names the person signed in, and every write is audited there in
 * the same transaction.
 *
 * Registering also: listens to clients (open tasks follow a reassigned
 * client); tells auth which records name a person (tasks given to them or
 * closed by them, work they did, invoices they issued, receipts they
 * recorded), so that person can't be removed while they do; and tells
 * clients that invoices, receipts and work in progress are records the
 * practice must keep; tells compliance which deadlines a task links to
 * (`tasks.deadline_id`), so a linked deadline the rules stop giving is
 * retired, never deleted, and its task keeps the link (07 §36.1 DC-18,
 * C15.3b); and starts the daily check that raises a data issue for each
 * credit note whose invoice an older version deleted (R-16).
 */
import { registerPersonLinkCheck } from '../auth'
import { backupPlatform } from '../backup/platform'
import type { Db } from '../db/connection'
import { intervalJob, registerJob } from '../jobs'
import { registerClientDeleteCheck } from '../records/clients'
import { registerDeadlineLinkSource } from '../records/compliance'
import { clientWork } from '../records/work/client-work'
import { checkCreditNotes } from '../records/work/credit-note-check'
import { billWip, cancelInvoice, deleteInvoice, getInvoice, issueInvoice, listInvoices, markInvoicePaid, printInvoice, reopenInvoice, saveInvoice, saveInvoicePdf } from '../records/work/invoices'
import { listenToClients } from '../records/work/listeners'
import { allClientReceivables, receivablesSummary, unbilledWip } from '../records/work/receivables'
import { deleteReceipt, getReceipt, listReceipts, saveReceipt } from '../records/work/receipts'
import { billingSettings, saveBillingSettings } from '../records/work/settings'
import { assignTasks, clientTasks, completeTasks, deleteTask, getTask, listTasks, saveTask, setTaskStatus, taskSummary } from '../records/work/tasks'
import { deleteWip, getWip, listWip, saveWip, setWipBillable } from '../records/work/wip'
import { record, requiredId } from './input'
import { handle } from './registry'

const count = (db: Db, sql: string, id: number): number => (db.prepare(sql).get(id) as { n: number }).n
const many = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)
const idOf = (req: unknown, label: string): number => requiredId(record(req).id, 'id', label)
const clientIdOf = (req: unknown): number => requiredId(record(req).clientId, 'clientId', 'The client')

/** How many tasks, open or done, link to each of these deadlines (by deadline id; one no task links to is left out). */
function tasksLinkedTo(db: Db, deadlineIds: readonly number[]): Map<number, number> {
  const rows = db
    .prepare('SELECT deadline_id AS id, count(*) AS n FROM tasks WHERE deadline_id IN (SELECT value FROM json_each(?)) GROUP BY deadline_id')
    .all(JSON.stringify(deadlineIds)) as Array<{ id: number; n: number }>
  return new Map(rows.map((r) => [r.id, r.n]))
}

/** The daily look for credit notes against nothing (R-16): soon after start, then once a day. */
export const CREDIT_NOTE_CHECK = { name: 'work.creditNotes', firstRunAfterMs: 150_000, everyMs: 24 * 60 * 60_000 } as const

export function registerWorkHandlers(): void {
  listenToClients()
  registerJob(
    intervalJob(CREDIT_NOTE_CHECK.name, CREDIT_NOTE_CHECK, (ctx) => {
      const r = checkCreditNotes(ctx.db, ctx.now())
      if (r.raised || r.resolved) ctx.log.info(`Credit notes against no invoice: ${r.found} found, ${r.raised} newly raised, ${r.resolved} resolved.`)
    })
  )

  registerPersonLinkCheck({
    id: 'work.tasks',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM tasks WHERE assignee_id = ? ', userId),
    describe: (n) => many(n, 'task given to them', 'tasks given to them')
  })
  registerPersonLinkCheck({
    id: 'work.tasksClosed',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM tasks WHERE done_by = ?', userId),
    describe: (n) => many(n, 'task they closed', 'tasks they closed')
  })
  registerPersonLinkCheck({
    id: 'work.wip',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM wip_entries WHERE person_id = ?', userId),
    describe: (n) => many(n, 'work in progress entry of theirs', 'work in progress entries of theirs')
  })
  registerPersonLinkCheck({
    id: 'work.invoices',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM invoices WHERE issued_by = ?', userId),
    describe: (n) => many(n, 'invoice they issued', 'invoices they issued')
  })
  registerPersonLinkCheck({
    id: 'work.receipts',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM receipts WHERE recorded_by = ?', userId),
    describe: (n) => many(n, 'receipt they recorded', 'receipts they recorded')
  })
  registerDeadlineLinkSource({ id: 'work.tasks', count: tasksLinkedTo, describe: (n) => (n === 1 ? 'a task' : many(n, 'task', 'tasks')) })
  registerClientDeleteCheck({
    id: 'work.invoices',
    count: (db, clientId) => count(db, 'SELECT count(*) AS n FROM invoices WHERE client_id = ?', clientId),
    describe: (n) => many(n, 'invoice', 'invoices'),
    tables: ['invoices', 'invoice_lines']
  })
  registerClientDeleteCheck({
    id: 'work.receipts',
    count: (db, clientId) => count(db, 'SELECT count(*) AS n FROM receipts WHERE client_id = ?', clientId),
    describe: (n) => many(n, 'receipt', 'receipts'),
    tables: ['receipts']
  })
  registerClientDeleteCheck({
    id: 'work.wip',
    count: (db, clientId) => count(db, 'SELECT count(*) AS n FROM wip_entries WHERE client_id = ?', clientId),
    describe: (n) => many(n, 'work in progress entry', 'work in progress entries'),
    tables: ['wip_entries']
  })

  // ── Tasks ─────────────────────────────────────────────────────────────────
  handle('tasks.list', (req, ctx) => listTasks(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('tasks.get', (req, ctx) => getTask(ctx.db, ctx.requireActor(), idOf(req, 'The task'), ctx.now()))
  handle('tasks.summary', (_req, ctx) => taskSummary(ctx.db, ctx.requireActor(), ctx.now()))
  handle('tasks.forClient', (req, ctx) => clientTasks(ctx.db, ctx.requireActor(), clientIdOf(req), ctx.now()))
  handle('tasks.save', (req, ctx) => saveTask(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('tasks.setStatus', (req, ctx) => setTaskStatus(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('tasks.complete', (req, ctx) => completeTasks(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('tasks.assign', (req, ctx) => assignTasks(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('tasks.delete', (req, ctx) => deleteTask(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── Work in progress ──────────────────────────────────────────────────────
  handle('wip.list', (req, ctx) => listWip(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('wip.get', (req, ctx) => getWip(ctx.db, ctx.requireActor(), idOf(req, 'The entry')))
  handle('wip.summary', (_req, ctx) => unbilledWip(ctx.db, ctx.requireActor()))
  handle('wip.save', (req, ctx) => saveWip(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('wip.setBillable', (req, ctx) => setWipBillable(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('wip.delete', (req, ctx) => deleteWip(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('wip.bill', (req, ctx) => billWip(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── Invoices ──────────────────────────────────────────────────────────────
  handle('invoices.list', (req, ctx) => listInvoices(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('invoices.get', (req, ctx) => getInvoice(ctx.db, ctx.requireActor(), idOf(req, 'The invoice'), ctx.now()))
  handle('invoices.save', (req, ctx) => saveInvoice(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('invoices.issue', (req, ctx) => issueInvoice(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('invoices.markPaid', (req, ctx) => markInvoicePaid(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('invoices.reopen', (req, ctx) => reopenInvoice(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('invoices.cancel', (req, ctx) => cancelInvoice(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('invoices.delete', (req, ctx) => deleteInvoice(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('invoices.savePdf', (req, ctx) => saveInvoicePdf(ctx.db, ctx.requireActor(), req, backupPlatform(), ctx.now()))
  handle('invoices.print', (req, ctx) => printInvoice(ctx.db, ctx.requireActor(), req, backupPlatform(), ctx.now()))

  // ── Receipts ──────────────────────────────────────────────────────────────
  handle('receipts.list', (req, ctx) => listReceipts(ctx.db, ctx.requireActor(), req))
  handle('receipts.get', (req, ctx) => getReceipt(ctx.db, ctx.requireActor(), idOf(req, 'The receipt')))
  handle('receipts.save', (req, ctx) => saveReceipt(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('receipts.delete', (req, ctx) => deleteReceipt(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── Billing ───────────────────────────────────────────────────────────────
  handle('billing.summary', (_req, ctx) => receivablesSummary(ctx.db, ctx.requireActor(), ctx.now()))
  handle('billing.owedByClient', (_req, ctx) => allClientReceivables(ctx.db, ctx.requireActor(), ctx.now()))
  handle('billing.settings', (_req, ctx) => billingSettings(ctx.db, ctx.requireActor()))
  handle('billing.saveSettings', (req, ctx) => saveBillingSettings(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── The client file ───────────────────────────────────────────────────────
  handle('work.forClient', (req, ctx) => clientWork(ctx.db, ctx.requireActor(), clientIdOf(req), ctx.now()))
}
