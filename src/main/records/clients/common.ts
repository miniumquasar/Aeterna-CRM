/**
 * Small helpers the clients domain's services share: reading what a screen
 * sent, field by field (a field left out keeps its value), checking people
 * and dates, and writing the audit entry for a change.
 */
import type { Actor } from '@shared/domain/roles'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { changedFields, recordChange } from '../../access/audit'
import type { Db } from '../../db/connection'
import { invalid, notFound } from '../../ipc/errors'
import { optionalBoolean, optionalDate, optionalInteger, optionalOneOf, optionalPence, optionalText, record, requiredId } from '../../ipc/input'

export { record, requiredId }

export type Row = Record<string, unknown>

/** Whether the request names the field at all (left out means "keep it"). */
export function has(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined
}

/** Optional text, or undefined when the field was left out. */
export function textIf(body: Record<string, unknown>, key: string, label: string, max = 200): string | null | undefined {
  return has(body, key) ? optionalText(body[key], key, label, { max }) : undefined
}

export function dateIf(body: Record<string, unknown>, key: string, label: string): CivilDate | null | undefined {
  return has(body, key) ? optionalDate(body[key], key, label) : undefined
}

/** A date that has happened: today or before (UK time). */
export function pastDateIf(body: Record<string, unknown>, key: string, label: string, now: Date): CivilDate | null | undefined {
  const d = dateIf(body, key, label)
  if (d && d > todayInLondon(now)) throw invalid(`${label} can’t be in the future.`, key)
  return d
}

export function boolIf(body: Record<string, unknown>, key: string, label: string): boolean | undefined {
  if (!has(body, key)) return undefined
  return optionalBoolean(body[key], key, label) ?? false
}

export function oneOfIf<T extends string>(body: Record<string, unknown>, key: string, allowed: readonly T[], label: string): T | null | undefined {
  return has(body, key) ? optionalOneOf(body[key], allowed, key, label) : undefined
}

export function penceIf(body: Record<string, unknown>, key: string, label: string, allowNegative = false): number | null | undefined {
  return has(body, key) ? optionalPence(body[key] === '' ? null : body[key], key, label, allowNegative) : undefined
}

export function countIf(body: Record<string, unknown>, key: string, label: string, max = 100_000): number | null | undefined {
  return has(body, key) ? optionalInteger(body[key], key, label, { min: 0, max }) : undefined
}

/** Ids from a bulk request: whole numbers from 1, each once. */
export function idList(value: unknown, max: number, what = 'clients'): number[] {
  if (!Array.isArray(value) || value.length === 0) throw invalid(`Choose the ${what} first.`, 'ids')
  const ids = [...new Set(value)]
  if (ids.length > max) throw invalid(`Choose at most ${max.toLocaleString('en-GB')} ${what} at a time.`, 'ids')
  for (const id of ids) if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) throw invalid(`Those ${what} couldn’t be read.`, 'ids')
  return ids as number[]
}

/** An active person who can be given clients, or a refusal. */
export function activePerson(db: Db, id: number, field: string): { id: number; name: string; role: string } {
  const row = db.prepare('SELECT id, name, role, active FROM users WHERE id = ?').get(id) as { id: number; name: string; role: string; active: number } | undefined
  if (!row) throw invalid('That person isn’t in the practice any more.', field)
  if (!row.active) throw invalid(`${row.name}’s access is turned off, so they couldn’t see the client.`, field)
  return row
}

/** The changes between two rows, ignoring bookkeeping columns. */
export function diffRows(before: Row | null, after: Row): Record<string, { before: unknown; after: unknown }> {
  const strip = (r: Row | null): Row | null => {
    if (!r) return null
    const out: Row = {}
    for (const [k, v] of Object.entries(r)) if (!['created_at', 'updated_at', 'created_by', 'updated_by'].includes(k)) out[k] = v
    return out
  }
  return changedFields(strip(before), strip(after) as Row)
}

/** Records a change with the values before and after of what changed. */
export function auditChange(
  db: Db,
  actor: Actor,
  change: { action: string; entity: string; entityId: number | string | null; clientId: number | null; summary: string; before?: Row | null; after?: Row | null },
  now: Date
): void {
  let before: Row | undefined
  let after: Row | undefined
  if (change.before && change.after) {
    const diff = diffRows(change.before, change.after)
    before = Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.before]))
    after = Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.after]))
  } else {
    before = change.before ? withoutBookkeeping(change.before) : undefined
    after = change.after ? withoutBookkeeping(change.after) : undefined
  }
  recordChange(db, actor, { action: change.action, entity: change.entity, entityId: change.entityId, clientId: change.clientId, summary: change.summary, before, after }, now)
}

function withoutBookkeeping(r: Row): Row {
  const out: Row = {}
  for (const [k, v] of Object.entries(r)) if (!['created_at', 'updated_at', 'created_by', 'updated_by'].includes(k)) out[k] = v
  return out
}

/** Writes the columns that changed on a row (with updated_at and updated_by). */
export function updateRow(db: Db, table: string, id: number, values: Row, actor: Actor, now: Date): void {
  const cols = Object.keys(values)
  if (cols.length === 0) return
  db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = @${c}`).join(', ')}, updated_at = @__at, updated_by = @__by WHERE id = @__id`).run({
    ...toSql(values),
    __at: now.toISOString(),
    __by: actor.id,
    __id: id
  })
}

/** Inserts a row (with the timestamps and who made it); returns its id. */
export function insertRow(db: Db, table: string, values: Row, actor: Actor, now: Date): number {
  const all = { ...toSql(values), created_at: now.toISOString(), updated_at: now.toISOString(), created_by: actor.id, updated_by: actor.id }
  const cols = Object.keys(all)
  const r = db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(all)
  return Number(r.lastInsertRowid)
}

/** Booleans become 0/1 for SQLite. */
function toSql(values: Row): Row {
  const out: Row = {}
  for (const [k, v] of Object.entries(values)) out[k] = typeof v === 'boolean' ? (v ? 1 : 0) : v
  return out
}

/** The row, or a plain 'not found'. */
export function rowOrNotFound(db: Db, sql: string, id: number, message: string): Row {
  const row = db.prepare(sql).get(id) as Row | undefined
  if (!row) throw notFound(message)
  return row
}

/** Only the keys of `values` whose value differs from the row's. */
export function onlyChanged(before: Row | null, values: Row): Row {
  if (!before) return values
  const out: Row = {}
  for (const [k, v] of Object.entries(values)) {
    const was = before[k] ?? null
    const now = typeof v === 'boolean' ? (v ? 1 : 0) : (v ?? null)
    if (JSON.stringify(was) !== JSON.stringify(now)) out[k] = v
  }
  return out
}

/** 'a', 'a and b', 'a, b and c'. */
export function listInWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** The SQLite error for a broken foreign key, unique or check constraint, if that is what this is. */
export function constraintKind(err: unknown): 'foreign_key' | 'unique' | 'check' | null {
  const code = (err as { code?: string } | null)?.code ?? ''
  if (code === 'SQLITE_CONSTRAINT_FOREIGNKEY') return 'foreign_key'
  if (code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT_PRIMARYKEY') return 'unique'
  if (code === 'SQLITE_CONSTRAINT_CHECK') return 'check'
  return null
}
