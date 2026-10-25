/**
 * Who may see and change what — the one set of rules every handler uses.
 *
 *   partner   everything, and the only role that deletes the records the practice
 *             must keep (invoices, receipts, HMRC submissions, AML checks,
 *             documents, work in progress)
 *   manager   everything else: every client, assigning clients, practice settings
 *   staff     the clients assigned to them — clients.assigned_to is their name —
 *             and everything held for those clients; tasks assigned to them
 *
 * The rules are plain functions over the database and the acting person, so
 * they are tested without Electron. The screens hide what someone can't do;
 * these functions are what actually refuses it.
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import { canManage, clientForActor, UserFacingError, type Actor } from '../references/service'

export { canManage, clientForActor, UserFacingError }
export type { Actor }

/**
 * Records the practice must keep after a client relationship ends (HMRC: 6 years;
 * Money Laundering Regulations 2017: 5 years). Only a partner deletes them, and a
 * client that still has any can't be deleted at all (the database refuses too).
 */
export const RETAINED_TABLES = ['payments', 'payment_receipts', 'hmrc_submissions', 'aml_records', 'documents', 'wip_items'] as const

export const isRetained = (table: string): boolean => (RETAINED_TABLES as readonly string[]).includes(table)

export const isPartner = (actor: Actor): boolean => actor.role === 'partner'

/** Refuses anyone but a partner. `what` completes "Only a partner can …". */
export function requirePartner(actor: Actor, what: string): void {
  if (actor.role !== 'partner') throw new UserFacingError(`Only a partner can ${what}.`)
}

/** Refuses staff. `what` completes "Only partners and managers can …". */
export function requireManager(actor: Actor, what: string): void {
  if (!canManage(actor)) throw new UserFacingError(`Only partners and managers can ${what}.`)
}

export interface SqlPart {
  sql: string
  params: unknown[]
}

/**
 * A WHERE condition limiting a client-reference column to the person's clients;
 * empty for partners and managers. `column` is a trusted SQL expression such as
 * `t.client_ref`, never input.
 */
export function staffClients(actor: Actor, column: string): SqlPart {
  if (actor.role !== 'staff') return { sql: '', params: [] }
  return { sql: `${column} IN (SELECT ref FROM clients WHERE assigned_to = ?)`, params: [actor.name] }
}

/** Joins conditions with AND, skipping empty ones; '' when there are none. */
export function where(...parts: SqlPart[]): SqlPart {
  const used = parts.filter((p) => p.sql)
  return used.length
    ? { sql: ` WHERE ${used.map((p) => `(${p.sql})`).join(' AND ')}`, params: used.flatMap((p) => p.params) }
    : { sql: '', params: [] }
}

/** The client with this id, if the person may work on it; null when there is no such client. */
export function clientById(db: Database, id: unknown, actor: Actor): { id: number; ref: string | null; client_name: string; assigned_to: string | null } | null {
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) throw new UserFacingError('That isn’t a client.')
  const row = db.prepare('SELECT id, ref, client_name, assigned_to FROM clients WHERE id = ?').get(id) as
    | { id: number; ref: string | null; client_name: string; assigned_to: string | null }
    | undefined
  if (!row) return null
  if (actor.role === 'staff' && row.assigned_to !== actor.name) throw new UserFacingError('You can only work on clients assigned to you.')
  return row
}

/** A client reference as sent by a screen: a short non-empty string. */
export function refArg(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > 64) throw new UserFacingError('That isn’t a client reference.')
  return value
}

/** A row id as sent by a screen. */
export function idArg(value: unknown, noun = 'record'): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new UserFacingError(`That isn’t a ${noun}.`)
  return value
}
