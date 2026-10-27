/**
 * What the work domain offers the other domains' main-process code.
 *
 *   receivablesSummary(db, actor, now)
 *       What is owed, overdue and held (with the aged buckets), how many
 *       invoices and clients, drafts, and unbilled work: Home's "owed" and
 *       "unbilled work" figures and the forecast's money in. The one rule
 *       (computeReceivables, src/shared/domain/money.ts): paid counts as
 *       settled.
 *
 *   invoiceOwed(db, actor, clientId?, now?)
 *       What is still owed on each invoice the person may see (id → pence).
 *
 *   clientReceivables(db, actor, clientId, now)   one client's figures
 *   allClientReceivables(db, actor, now)          every client with invoices or receipts, most owed first
 *   unbilledWip(db, actor)                        billable work not yet on an invoice
 *
 *   openTasks(db, actor, { assignee?, clientId?, withinDays?, includeOverdue?, now? })
 *       THE open-task list, soonest first (Home, the calendar, notifications).
 *   taskSummary(db, actor, now)                   open, overdue, due today and this week (everyone's and the person's own)
 *
 *   taskSubjectKey(id)                            'task:42', the subject a task's notifications name
 */
export { receivablesSummary, invoiceOwed, clientReceivables, allClientReceivables, unbilledWip } from './receivables'
export { openTasks, taskSummary, type OpenTaskOptions } from './tasks'

/** The subject a task's notifications name, so they are marked done when it is. */
export const taskSubjectKey = (id: number): string => `task:${id}`
