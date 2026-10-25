/**
 * Audit trail helpers. Every change records who made it, what it was before and
 * what it became — only the columns that changed, plus the client it belongs to.
 *
 *   - Values the data dictionary masks (NINO, authentication code, …) are
 *     recorded masked; hidden columns only as "[hidden]". The audit log is a
 *     record of who changed what, not a second copy of the secrets.
 *   - The row is written on the same connection, so inside a transaction the
 *     change and its audit entry commit or roll back together. A failed audit
 *     write is an error, never ignored: no change goes unrecorded.
 *   - The audit log itself is append-only (migration 0015).
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import { columnTreatment, maskValue } from '../../shared/data-model'
import type { Actor } from './policy'

export type Row = Record<string, unknown>

/** Never recorded as a change: bookkeeping columns. */
const NOT_A_CHANGE = new Set(['updated_at', 'created_at'])

/** A value as the audit log may hold it. */
export function auditValue(table: string, column: string, value: unknown): unknown {
  if (value === undefined || value === null) return null
  const treatment = columnTreatment(table, column)
  if (treatment === 'hidden') return '[hidden]'
  if (treatment === 'masked') return maskValue(value)
  return value
}

const same = (a: unknown, b: unknown): boolean => (a ?? null) === (b ?? null)

/** Every column of a row, made safe for the audit log. */
export function auditRow(table: string, row: Row | null | undefined): Row | null {
  if (!row) return null
  const out: Row = {}
  for (const [k, v] of Object.entries(row)) if (!NOT_A_CHANGE.has(k)) out[k] = auditValue(table, k, v)
  return out
}

/**
 * The columns that differ between two versions of a row, before and after;
 * null when nothing changed. `context` columns (the client) are always included
 * so each entry says whose record it was.
 */
export function auditChanges(table: string, before: Row, after: Row, context: readonly string[] = ['client_ref']): { before: Row; after: Row } | null {
  const changed = Object.keys({ ...before, ...after }).filter((k) => !NOT_A_CHANGE.has(k) && !same(before[k], after[k]))
  if (changed.length === 0) return null
  const b: Row = {}
  const a: Row = {}
  for (const k of context) {
    if (k in before || k in after) {
      b[k] = auditValue(table, k, before[k])
      a[k] = auditValue(table, k, after[k])
    }
  }
  for (const k of changed) {
    b[k] = auditValue(table, k, before[k])
    a[k] = auditValue(table, k, after[k])
  }
  return { before: b, after: a }
}

/** Writes one audit entry on this connection. Throws if it can't be written. */
export function writeAudit(
  db: Database,
  actor: Pick<Actor, 'id' | 'name'> | null,
  action: string,
  table: string | null,
  recordId: string | number | null,
  oldValue?: unknown,
  newValue?: unknown
): void {
  db.prepare(`INSERT INTO audit_log (user_id, user_name, action, table_name, record_id, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    actor?.id ?? null,
    actor?.name ?? 'system',
    action,
    table,
    recordId === null ? null : String(recordId),
    oldValue === undefined || oldValue === null ? null : JSON.stringify(oldValue),
    newValue === undefined || newValue === null ? null : JSON.stringify(newValue)
  )
}
