/**
 * Small helpers the work domain's services share: how a client and a
 * person are named on a record, the search normaliser, list limits, and
 * reading what a screen sent field by field. Owned by the work domain.
 */
import type { PersonRef } from '@shared/contracts/clients'
import type { WorkClient } from '@shared/contracts/work'
import { DEFAULT_WORK_LIMIT, MAX_WORK_LIMIT } from '@shared/domain/work'
import { noLongerLabel } from '@shared/domain/client-status'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import { invalid } from '../../ipc/errors'
import { optionalDate, optionalInteger, optionalText, requiredId } from '../../ipc/input'

export type Row = Record<string, unknown>

export const person = (id: number | null | undefined, name: string | null | undefined): PersonRef | null => (id !== null && id !== undefined && name ? { id, name } : null)

/** The client columns every work query selects, so workClient() can read them. */
export const CLIENT_COLUMNS = `c.id AS client_id, c.code AS client_code, c.name AS client_name, c.status AS client_status, c.company_status AS client_company_status, c.assigned_to AS client_assigned_to`

export interface ClientColumns {
  client_id: number
  client_code: string
  client_name: string
  client_status: string
  client_company_status: string | null
  client_assigned_to: number | null
}

export function workClient(r: ClientColumns): WorkClient {
  return { id: r.client_id, code: r.client_code, name: r.client_name, noLonger: noLongerLabel({ status: r.client_status, companyStatus: r.client_company_status }) }
}

export interface ClientRecord extends ClientColumns {
  client_address_line1: string | null
  client_address_line2: string | null
  client_town: string | null
  client_county: string | null
  client_postcode: string | null
  client_country: string | null
}

/** A client the person may work on, or a refusal ('not_found' or 'forbidden'). */
export function clientFor(db: Db, actor: Actor, clientId: number): ClientRecord {
  assertClientAccess(db, actor, clientId)
  return db
    .prepare(
      `SELECT ${CLIENT_COLUMNS}, c.address_line1 AS client_address_line1, c.address_line2 AS client_address_line2, c.town AS client_town,
         c.county AS client_county, c.postcode AS client_postcode, c.country AS client_country
       FROM clients c WHERE c.id = ?`
    )
    .get(clientId) as ClientRecord
}

/** The client's address as lines, empty ones left out (the country only when it isn't the UK). */
export function addressLines(r: { client_address_line1: string | null; client_address_line2: string | null; client_town: string | null; client_county: string | null; client_postcode: string | null; client_country: string | null }): string[] {
  const country = (r.client_country ?? '').trim()
  return [r.client_address_line1, r.client_address_line2, r.client_town, r.client_county, r.client_postcode, /^(united kingdom|uk|great britain|gb|england|scotland|wales|northern ireland)$/i.test(country) ? null : country]
    .map((v) => (v ?? '').trim())
    .filter(Boolean)
}

/** An active person who can be given work, or a refusal. */
export function activePerson(db: Db, id: number, field: string): { id: number; name: string; role: 'partner' | 'manager' | 'staff' } {
  const row = db.prepare('SELECT id, name, role, active, password_hash FROM users WHERE id = ?').get(id) as { id: number; name: string; role: 'partner' | 'manager' | 'staff'; active: number; password_hash: string | null } | undefined
  if (!row || !row.active || !row.password_hash) throw invalid('That person can’t be given work: their access is off, or they have left.', field)
  return { id: row.id, name: row.name, role: row.role }
}

export const words = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** True when every word of `query` (already normalised) is in `hay`. */
export function matches(hay: string, query: string): boolean {
  if (!query) return true
  const h = words(hay)
  return query.split(' ').every((q) => h.includes(q))
}

export const many = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)

export function has(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined
}

export function limitOf(body: Record<string, unknown>): number {
  return body.limit === undefined || body.limit === null ? DEFAULT_WORK_LIMIT : Math.min(MAX_WORK_LIMIT, requiredId(body.limit, 'limit', 'The number of rows'))
}

/** Ids from a bulk request: whole numbers from 1, each once. */
export function idList(value: unknown, what: string, max = 5000): number[] {
  if (!Array.isArray(value) || value.length === 0) throw invalid(`Choose the ${what} first.`, 'ids')
  const ids = [...new Set(value)]
  if (ids.length > max) throw invalid(`Choose at most ${max.toLocaleString('en-GB')} ${what} at a time.`, 'ids')
  for (const id of ids) if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) throw invalid(`Those ${what} couldn’t be read.`, 'ids')
  return ids as number[]
}

/** The search text, normalised, from a request. */
export function searchOf(body: Record<string, unknown>): string {
  return words(optionalText(body.search, 'search', 'The search', { max: 200 }) ?? '')
}

/** A from–to pair of dates for a list, the first not after the last. */
export function dateRange(body: Record<string, unknown>): { from: CivilDate | null; to: CivilDate | null } {
  const from = optionalDate(body.from, 'from', 'The first date')
  const to = optionalDate(body.to, 'to', 'The last date')
  if (from && to && from > to) throw invalid('The first date is after the last.', 'to')
  return { from, to }
}

/** A date that has happened: today or before (UK time). */
export function pastOrToday(value: unknown, field: string, label: string, now: Date): CivilDate | null {
  const d = optionalDate(value, field, label)
  if (d && d > todayInLondon(now)) throw invalid(`${label} can’t be in the future.`, field)
  return d
}

export function optionalWholeNumber(value: unknown, field: string, label: string, max: number): number | null {
  return optionalInteger(value, field, label, { min: 0, max })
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
export function insertRow(db: Db, table: string, values: Row, actor: Actor, now: Date): number {
  const all: Row = { ...values, created_at: now.toISOString(), updated_at: now.toISOString(), created_by: actor.id, updated_by: actor.id }
  for (const [k, v] of Object.entries(all)) if (typeof v === 'boolean') all[k] = v ? 1 : 0
  const cols = Object.keys(all)
  return Number(db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(all).lastInsertRowid)
}

/** 'a', 'a and b', 'a, b and c'. */
export function listInWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** The changed columns in words, for an audit summary ('due date, priority'). */
export function changedWords(changes: Row, names: Record<string, string>): string {
  return Object.keys(changes)
    .map((k) => names[k] ?? k.replace(/_/g, ' '))
    .join(', ')
}
