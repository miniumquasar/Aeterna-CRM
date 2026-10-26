/**
 * Where other domains plug into clients.
 *
 * Records the practice must keep. A client is never deleted while any are
 * held for it; the person is offered "Former client" instead. Each domain
 * whose table holds kept records (invoices, receipts, HMRC submissions, AML
 * checks, documents, work in progress) adds a check from its own
 * registerXxxHandlers(), so the refusal names them in words:
 *
 *   registerClientDeleteCheck({
 *     id: 'work.invoices',
 *     count: (db, clientId) => (db.prepare('SELECT count(*) AS n FROM invoices WHERE client_id = ?').get(clientId) as { n: number }).n,
 *     describe: (n) => (n === 1 ? '1 invoice' : `${n} invoices`)
 *   })
 *
 * Any table that refers to a client without ON DELETE CASCADE (or SET NULL)
 * also stops the deletion, found from the schema itself, so nothing is
 * missed even without a check (its rows are then named by the table).
 * Records that should go with a client deleted by mistake (deadlines,
 * tasks, notes) are best declared ON DELETE CASCADE.
 *
 * Changes to a client. A domain that keeps something in step with a client
 * (deadlines from the year end and services, re-declaration deadlines from
 * a pension's duties start date, open work following a reassignment)
 * listens with registerClientChangeListener(). Listeners run inside the
 * same transaction as the change, so a listener that throws undoes it.
 */
import type { ClientStatus } from '@shared/domain/client-status'
import type { DeleteBlocker } from '@shared/contracts/clients'
import type { Actor } from '@shared/domain/roles'
import type { SystemActor } from '../../access/audit'
import type { Db } from '../../db/connection'

// ── Kept records ────────────────────────────────────────────────────────────

export interface ClientDeleteCheck {
  /** Unique: '<domain>.<what>'. */
  id: string
  /** How many of these records are held for the client. */
  count: (db: Db, clientId: number) => number
  /** The records in words, with the count: '3 invoices'. */
  describe: (count: number) => string
  /**
   * The tables this check covers, so the schema-based check doesn't name
   * them a second time ('invoices').
   */
  tables?: readonly string[]
}

const keptChecks = new Map<string, ClientDeleteCheck>()

/** Adds (or, with the same id, replaces) a check that stops a client being deleted. */
export function registerClientDeleteCheck(check: ClientDeleteCheck): void {
  keptChecks.set(check.id, check)
}

/** Forgets every delete check (tests). */
export function clearClientDeleteChecks(): void {
  keptChecks.clear()
}

interface ForeignKeyRow {
  table: string
  from: string
  on_delete: string
}

/** Tables whose rows point at clients without going with them (no CASCADE or SET NULL). */
function blockingReferences(db: Db): Array<{ table: string; column: string }> {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>
  const out: Array<{ table: string; column: string }> = []
  for (const { name } of tables) {
    const fks = db.prepare(`SELECT * FROM pragma_foreign_key_list(?)`).all(name) as ForeignKeyRow[]
    for (const fk of fks) {
      const action = fk.on_delete.toUpperCase()
      if (fk.table === 'clients' && action !== 'CASCADE' && action !== 'SET NULL' && action !== 'SET DEFAULT') out.push({ table: name, column: fk.from })
    }
  }
  return out
}

const plainTable = (table: string, n: number): string => {
  const words = table.replace(/_/g, ' ')
  const one = words.endsWith('ies') ? `${words.slice(0, -3)}y` : words.endsWith('ses') ? words.slice(0, -2) : words.endsWith('s') ? words.slice(0, -1) : words
  return n === 1 ? `1 ${one} record` : `${n.toLocaleString('en-GB')} ${one} records`
}

/** Everything held for the client that the practice must keep. */
export function keptRecordBlockers(db: Db, clientId: number): DeleteBlocker[] {
  const blockers: DeleteBlocker[] = []
  const covered = new Set<string>()
  for (const check of keptChecks.values()) {
    for (const t of check.tables ?? []) covered.add(t)
    const n = check.count(db, clientId)
    if (n > 0) blockers.push({ label: check.describe(n), count: n })
  }
  for (const ref of blockingReferences(db)) {
    if (covered.has(ref.table)) continue
    const quoted = ref.table.replace(/"/g, '""')
    const column = ref.column.replace(/"/g, '""')
    const { n } = db.prepare(`SELECT count(*) AS n FROM "${quoted}" WHERE "${column}" = ?`).get(clientId) as { n: number }
    if (n > 0) blockers.push({ label: plainTable(ref.table, n), count: n })
  }
  return blockers
}

// ── Changes to clients ──────────────────────────────────────────────────────

export type ClientRegister = 'payroll' | 'pensions' | 'selfAssessment' | 'incomeSources' | 'links' | 'otherNames' | 'members'

export type ClientChange =
  | { kind: 'created'; clientId: number }
  /** `fields` are the contract's names for what changed ('yearEnd', 'vatStagger', 'type'). */
  | { kind: 'updated'; clientId: number; fields: string[] }
  | { kind: 'assigned'; clientId: number; from: number | null; to: number | null }
  | { kind: 'status'; clientId: number; from: ClientStatus; to: ClientStatus }
  | { kind: 'services'; clientId: number }
  | { kind: 'contacts'; clientId: number }
  /** `id` is the register row that changed (a pension, a PAYE scheme…); `removed` when it went. */
  | { kind: 'registers'; clientId: number; register: ClientRegister; id?: number; removed?: boolean }
  /** Just before the client is deleted (its rows are still there to read). */
  | { kind: 'deleting'; clientId: number }

export interface ClientChangeContext {
  actor: Actor | SystemActor | null
  now: Date
}

export interface ClientChangeListener {
  /** Unique: '<domain>.<what>'. Registering the same id again replaces it. */
  id: string
  onChange: (db: Db, change: ClientChange, ctx: ClientChangeContext) => void
}

const listeners = new Map<string, ClientChangeListener>()

export function registerClientChangeListener(listener: ClientChangeListener): void {
  listeners.set(listener.id, listener)
}

/** Forgets every listener (tests). */
export function clearClientChangeListeners(): void {
  listeners.clear()
}

/** Tells every listener; call inside the change's transaction. */
export function announceClientChange(db: Db, change: ClientChange, ctx: ClientChangeContext): void {
  for (const l of listeners.values()) l.onChange(db, change, ctx)
}
