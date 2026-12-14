/**
 * Small helpers the comms domain's services share: how a client and a
 * person are named on a record, reading what a screen sent, writing rows
 * with who and when, and the audit entry for a change. Owned by the comms
 * domain.
 */
import type { PersonRef } from '@shared/contracts/clients'
import type { CommsClient } from '@shared/contracts/comms'
import { noLongerLabel } from '@shared/domain/client-status'
import type { Actor } from '@shared/domain/roles'
import { changedFields, recordChange, type SystemActor } from '../../access/audit'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import { invalid } from '../../ipc/errors'

export type Row = Record<string, unknown>

export const person = (id: number | null | undefined, name: string | null | undefined): PersonRef | null => (id !== null && id !== undefined && name ? { id, name } : null)

/** The client columns every comms query selects, so commsClient() can read them. */
export const CLIENT_COLUMNS = `c.id AS client_id, c.code AS client_code, c.name AS client_name, c.status AS client_status, c.company_status AS client_company_status, c.assigned_to AS client_assigned_to`

export interface ClientColumns {
  client_id: number
  client_code: string
  client_name: string
  client_status: string
  client_company_status: string | null
  client_assigned_to: number | null
}

export function commsClient(r: ClientColumns): CommsClient {
  return { id: r.client_id, code: r.client_code, name: r.client_name, noLonger: noLongerLabel({ status: r.client_status, companyStatus: r.client_company_status }) }
}

export interface ClientRecord extends ClientColumns {
  client_type: string
  client_email: string | null
  client_phone: string | null
  client_engagement_letter_on: string | null
}

/** A client the person may work on, or a refusal ('not_found' or 'forbidden'). */
export function clientFor(db: Db, actor: Actor, clientId: number): ClientRecord {
  assertClientAccess(db, actor, clientId)
  return db
    .prepare(`SELECT ${CLIENT_COLUMNS}, c.type AS client_type, c.email AS client_email, c.phone AS client_phone, c.engagement_letter_on AS client_engagement_letter_on FROM clients c WHERE c.id = ?`)
    .get(clientId) as ClientRecord
}

export const many = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)

export function has(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined
}

/** The first part of a message, for lists. */
export const previewOf = (body: string): string => body.replace(/\s+/g, ' ').trim().slice(0, 240)

/** An instant a screen sent ('2026-10-27T10:00:00.000Z'), or null; never in the future. */
export function optionalInstant(value: unknown, field: string, label: string, now: Date): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string') throw invalid(`${label} isn’t a real date and time.`, field)
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) throw invalid(`${label} isn’t a real date and time.`, field)
  if (at.getTime() > now.getTime() + 5 * 60_000) throw invalid(`${label} can’t be in the future.`, field)
  return at.toISOString()
}

/** The columns that changed between a row and new values (booleans as 0/1). */
export function onlyChanged(before: Row, values: Row): Row {
  const out: Row = {}
  for (const [k, v] of Object.entries(values)) {
    const was = before[k] ?? null
    const next = typeof v === 'boolean' ? (v ? 1 : 0) : (v ?? null)
    if (JSON.stringify(was) !== JSON.stringify(next)) out[k] = next
  }
  return out
}

/** Writes the columns that changed on a row, with who and when. */
export function updateRow(db: Db, table: string, id: number, values: Row, actor: Actor, now: Date): void {
  const cols = Object.keys(values)
  if (cols.length === 0) return
  db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = @${c}`).join(', ')}, updated_at = @__at, updated_by = @__by WHERE id = @__id`).run({ ...values, __at: now.toISOString(), __by: actor.id, __id: id })
}

/** Inserts a row with the timestamps and who made it; returns its id. */
export function insertRow(db: Db, table: string, values: Row, actor: Actor | SystemActor, now: Date): number {
  const by = 'id' in actor ? actor.id : null
  const all: Row = { ...values, created_at: now.toISOString(), updated_at: now.toISOString(), created_by: by, updated_by: by }
  for (const [k, v] of Object.entries(all)) if (typeof v === 'boolean') all[k] = v ? 1 : 0
  const cols = Object.keys(all)
  return Number(db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(all).lastInsertRowid)
}

const BOOKKEEPING = new Set(['created_at', 'updated_at', 'created_by', 'updated_by'])

/** The values that differ between two rows (bookkeeping columns left out), for the audit log. */
export function diffForAudit(before: Row | null, after: Row | null): { before: Row | undefined; after: Row | undefined } {
  const strip = (r: Row | null): Row | null => {
    if (!r) return null
    const out: Row = {}
    for (const [k, v] of Object.entries(r)) if (!BOOKKEEPING.has(k)) out[k] = v
    return out
  }
  if (before && after) {
    const diff = changedFields(strip(before), strip(after))
    return { before: Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.before])), after: Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.after])) }
  }
  return { before: strip(before) ?? undefined, after: strip(after) ?? undefined }
}

/** Records a change, with the values before and after of what changed. */
export function auditChange(
  db: Db,
  actor: Actor | SystemActor,
  change: { action: string; entity: string; entityId: number | string | null; clientId: number | null; summary: string; before?: Row | null; after?: Row | null },
  now: Date
): void {
  const { before, after } = diffForAudit(change.before ?? null, change.after ?? null)
  recordChange(db, actor, { action: change.action, entity: change.entity, entityId: change.entityId, clientId: change.clientId, summary: change.summary, before, after }, now)
}

/** 'a', 'a and b', 'a, b and c'. */
export function listInWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

export const words = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}@.]+/gu, ' ').trim()

/** True when every word of `query` (already normalised) is in `hay`. */
export function matches(hay: string, query: string): boolean {
  if (!query) return true
  const h = words(hay)
  return query.split(' ').every((q) => h.includes(q))
}
