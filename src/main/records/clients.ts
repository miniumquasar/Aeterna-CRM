/**
 * Clients, their services, and partners and trustees — the rules, as plain
 * functions over the database and the acting person.
 *
 *   seeing      staff see the clients assigned to them; partners and managers see all
 *   changing    the same; changing a client's code, or who it is assigned to, is for
 *               partners and managers
 *   creating    a client a member of staff adds is assigned to them, so they can see it;
 *               a client added without a code gets one (CL0042), since every record
 *               held for a client hangs off its code
 *   deleting    partners and managers only, and never a client with records the
 *               practice must keep (set their status to Former client instead)
 *   services    one row per client and kind of service; who does the work is set by
 *               partners and managers, and is someone with an account
 *   references  the client's UTR, VAT number, company number and the rest are tidied
 *               (spaces out, a company number padded to 8 digits); one that fails
 *               its check is kept as entered and flagged under Issues, never
 *               refused, and the flag closes when it is corrected (reference-flags.ts)
 *   people      partners and trustees: their UTRs and National Insurance numbers are
 *               kept and flagged the same way; a share is 0 to 100%, and the current
 *               partners' (or beneficiaries') shares can't come to more than 100%
 *   money       whole pence
 *   audit       every change, with the previous values of what changed
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { Client, ClientService, PartnershipMember, TrustMember } from '../../shared/types'
import { checkNino, checkUtr, keepReference } from '../../shared/references'
import { auditChanges, auditRow, writeAudit, type Row } from '../access/audit'
import { canManage, clientById, clientForActor, RETAINED_TABLES, refArg, requireManager, UserFacingError, where, type Actor } from '../access/policy'
import { assigneeName, moveClient } from './assignment'
import { checkMoney, columnsOf, dateOrNull, friendly, localDate, pickColumns, SYSTEM_COLUMNS, textOrNull } from './common'
import { nameKey } from '../import/core/normalise'
import { CLIENT_REFERENCE_COLUMNS, closeImportFlags, closeOtherFlags, flagKey, settleReferenceFlag } from './reference-flags'

const MAX_IMPORT = 5000

/** The person's clients, by name, each with its other names (trading, former, also known as) so searches find them. */
export function listClients(db: Database, actor: Actor): Client[] {
  const scope = where(actor.role === 'staff' ? { sql: 'c.assigned_to = ?', params: [actor.name] } : { sql: '', params: [] })
  return db.prepare(`SELECT c.*, (SELECT group_concat(a.alias, ' | ') FROM client_aliases a WHERE a.client_ref = c.ref) AS other_names
      FROM clients c${scope.sql} ORDER BY c.client_name COLLATE NOCASE ASC`).all(...scope.params) as Client[]
}

/** A free client code for a new client with none: CL plus its id (CL0042), with a suffix if that is taken. */
function newClientCode(db: Database, id: number): string {
  const base = `CL${String(id).padStart(4, '0')}`
  const taken = db.prepare('SELECT 1 FROM clients WHERE ref = ?')
  if (!taken.get(base)) return base
  for (let n = 2; ; n += 1) if (!taken.get(`${base}-${n}`)) return `${base}-${n}`
}

/** By id (number) or client code (string). Null when there is no such client. */
export function getClient(db: Database, actor: Actor, idOrRef: unknown): Client | null {
  if (typeof idOrRef === 'string') {
    const row = db.prepare('SELECT * FROM clients WHERE ref = ?').get(refArg(idOrRef)) as Client | undefined
    if (!row) return null
    clientForActor(db, idOrRef, actor)
    return row
  }
  const found = clientById(db, idOrRef, actor)
  return found ? (db.prepare('SELECT * FROM clients WHERE id = ?').get(found.id) as Client) : null
}

function cleanClientValues(db: Database, input: unknown): Record<string, unknown> {
  const values = pickColumns(db, 'clients', input)
  checkMoney('clients', values, ['annual_fee_pence'])
  if ('client_name' in values) {
    const name = textOrNull(values.client_name, 'The client name', 300)
    if (!name) throw new UserFacingError('Enter the client’s name.')
    values.client_name = name
  }
  if ('ref' in values) {
    const ref = textOrNull(values.ref, 'The client code', 64)
    values.ref = ref
  }
  return values
}

/**
 * Tidies the references being set on the record (those that differ from
 * `before`, when there is one). One that fails its check is kept as entered.
 * Returns why each fails: null when it passes or was cleared.
 */
function keepClientReferences(values: Record<string, unknown>, before: Row | null): Map<string, string | null> {
  const problems = new Map<string, string | null>()
  for (const ref of CLIENT_REFERENCE_COLUMNS) {
    if (!(ref.column in values)) continue
    if (before && (values[ref.column] ?? null) === (before[ref.column] ?? null)) continue
    const raw = textOrNull(values[ref.column], ref.name, 40)
    if (!raw) {
      values[ref.column] = null
      problems.set(ref.column, null)
      continue
    }
    const kept = keepReference(raw, ref.check)
    values[ref.column] = kept.value
    problems.set(ref.column, kept.problem)
  }
  return problems
}

/** Raises or closes the flags on the record's references just saved, and the import's issues a correction answers. */
function flagClientReferences(db: Database, actor: Actor, clientId: number, clientRef: string, problems: ReadonlyMap<string, string | null>, saved: Row): void {
  for (const ref of CLIENT_REFERENCE_COLUMNS) {
    if (!problems.has(ref.column)) continue
    const problem = problems.get(ref.column) ?? null
    settleReferenceFlag(db, actor, { table: 'clients', key: clientId, field: ref.column, clientRef, label: ref.label, issuer: ref.issuer }, problem)
    if (!problem && ref.kind && saved[ref.column]) closeImportFlags(db, actor, clientRef, ref.kind)
  }
}

export function createClient(db: Database, actor: Actor, input: unknown): { id: number; ref: string | null } {
  const values = cleanClientValues(db, input)
  if (!values.client_name) throw new UserFacingError('Enter the client’s name.')
  const problems = keepClientReferences(values, null)
  // A member of staff's new client is theirs; otherwise it must be someone with an account, or nobody.
  values.assigned_to = canManage(actor) ? assigneeName(db, values.assigned_to) : actor.name
  const cols = Object.keys(values)
  return db.transaction(() => {
    let id: number
    try {
      id = Number(db.prepare(`INSERT INTO clients (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => values[c])).lastInsertRowid)
    } catch (err) {
      friendly(err, 'clients')
    }
    if (!values.ref) db.prepare('UPDATE clients SET ref = ? WHERE id = ?').run(newClientCode(db, id), id)
    const row = db.prepare('SELECT * FROM clients WHERE id = ?').get(id) as Row
    writeAudit(db, actor, 'Created client', 'clients', id, null, auditRow('clients', row))
    flagClientReferences(db, actor, id, row.ref as string, problems, row)
    return { id, ref: (row.ref as string | null) ?? null }
  })()
}

export function updateClient(db: Database, actor: Actor, id: unknown, input: unknown): void {
  const found = clientById(db, id, actor)
  if (!found) throw new UserFacingError('That client no longer exists.')
  const values = cleanClientValues(db, input)
  const before = db.prepare('SELECT * FROM clients WHERE id = ?').get(found.id) as Row
  const problems = keepClientReferences(values, before)
  if ('ref' in values && (values.ref ?? null) !== (before.ref ?? null)) {
    requireManager(actor, 'change a client’s code')
    // Invoices, documents and history are kept under the code; clearing it would leave them with no client.
    if (values.ref === null) throw new UserFacingError('A client’s code can be changed, but not removed: their records are kept under it.')
  }
  let assignTo: string | null | undefined
  if ('assigned_to' in values) {
    const typed = values.assigned_to
    delete values.assigned_to
    const unchanged = (typed ?? '') === (before.assigned_to ?? '') || (typeof typed === 'string' && typed.trim() === (before.assigned_to ?? ''))
    if (!unchanged) {
      requireManager(actor, 'assign clients')
      assignTo = assigneeName(db, typed)
    }
  }
  db.transaction(() => {
    const cols = Object.keys(values).filter((c) => (values[c] ?? null) !== (before[c] ?? null))
    if (cols.length) {
      try {
        db.prepare(`UPDATE clients SET ${cols.map((c) => `"${c}" = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
          .run(...cols.map((c) => values[c]), found.id)
      } catch (err) {
        friendly(err, 'clients')
      }
      const after = db.prepare('SELECT * FROM clients WHERE id = ?').get(found.id) as Row
      const diff = auditChanges('clients', before, after, ['ref', 'client_name'])
      if (diff) writeAudit(db, actor, 'Updated client', 'clients', found.id, diff.before, diff.after)
      flagClientReferences(db, actor, found.id, after.ref as string, problems, after)
    }
    if (assignTo !== undefined) {
      const now = db.prepare('SELECT id, ref, client_name, assigned_to FROM clients WHERE id = ?').get(found.id) as {
        id: number; ref: string | null; client_name: string; assigned_to: string | null
      }
      moveClient(db, actor, now, assignTo)
    }
  })()
}

interface Dependant {
  table: string
  from: string
  to: string
  onDelete: string
}
const dependantsCache = new WeakMap<Database, Map<string, Dependant[]>>()

/** Tables whose rows point at `parent` through a foreign key, read from the schema. */
function dependantsOf(db: Database, parent: string): Dependant[] {
  let byParent = dependantsCache.get(db)
  if (!byParent) {
    byParent = new Map()
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>
    for (const { name } of tables) {
      const fks = db.prepare(`PRAGMA foreign_key_list("${name.replace(/"/g, '""')}")`).all() as Array<{ table: string; from: string; to: string | null; on_delete: string }>
      for (const fk of fks) {
        const list = byParent.get(fk.table) ?? []
        list.push({ table: name, from: fk.from, to: fk.to ?? 'rowid', onDelete: fk.on_delete.toUpperCase() })
        byParent.set(fk.table, list)
      }
    }
    dependantsCache.set(db, byParent)
  }
  return byParent.get(parent) ?? []
}

/**
 * How many rows deleting these `parent` rows would remove (ON DELETE CASCADE, at
 * every level) or unlink (SET NULL), by table — for the audit entry.
 */
function deletionReach(db: Database, parent: string, where: string, params: unknown[], removed: Record<string, number>, unlinked: Record<string, number>, depth = 0): void {
  if (depth > 5) return
  for (const d of dependantsOf(db, parent)) {
    if (d.onDelete !== 'CASCADE' && d.onDelete !== 'SET NULL') continue
    const sub = `"${d.from}" IN (SELECT "${d.to}" FROM "${parent}" WHERE ${where})`
    const { n } = db.prepare(`SELECT COUNT(*) AS n FROM "${d.table}" WHERE ${sub}`).get(...params) as { n: number }
    if (!n) continue
    if (d.onDelete === 'SET NULL') {
      unlinked[d.table] = (unlinked[d.table] ?? 0) + n
      continue
    }
    removed[d.table] = (removed[d.table] ?? 0) + n
    deletionReach(db, d.table, sub, params, removed, unlinked, depth + 1)
  }
}

export function deleteClient(db: Database, actor: Actor, id: unknown): void {
  requireManager(actor, 'delete clients')
  const found = clientById(db, id, actor)
  if (!found) throw new UserFacingError('That client no longer exists.')
  if (found.ref) {
    const held = RETAINED_TABLES
      .map((t) => ({ t, n: (db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE client_ref = ?`).get(found.ref) as { n: number }).n }))
      .filter((x) => x.n > 0)
    if (held.length) {
      throw new UserFacingError(
        `This client has records the practice must keep (${held.map((x) => `${x.n} ${x.t.replace(/_/g, ' ')}`).join(', ')}). Set their status to Former client instead of deleting them.`
      )
    }
  }
  db.transaction(() => {
    const before = db.prepare('SELECT * FROM clients WHERE id = ?').get(found.id) as Row
    // Everything else that belongs to the client goes with it, through its foreign keys (migration 0010);
    // the audit entry says how much went, and what was only unlinked.
    const removed: Record<string, number> = {}
    const unlinked: Record<string, number> = {}
    deletionReach(db, 'clients', 'id = ?', [found.id], removed, unlinked)
    db.prepare('DELETE FROM clients WHERE id = ?').run(found.id)
    writeAudit(db, actor, 'Deleted client', 'clients', found.id, auditRow('clients', before), {
      records_removed: removed, ...(Object.keys(unlinked).length ? { records_unlinked: unlinked } : {})
    })
  })()
}

/**
 * Adds many clients pasted from a spreadsheet. Partners and managers. A client
 * code already in use is skipped; an "assigned to" name with no account here is
 * left unassigned (and counted), since nobody could see the client otherwise.
 */
export function importClients(db: Database, actor: Actor, rows: unknown): { count: number; skipped: number; unassigned: number } {
  requireManager(actor, 'import clients')
  if (!Array.isArray(rows)) throw new UserFacingError('Nothing to import.')
  if (rows.length > MAX_IMPORT) throw new UserFacingError(`Import at most ${MAX_IMPORT} clients at a time.`)
  return db.transaction(() => {
    let count = 0
    let skipped = 0
    let unassigned = 0
    for (const [i, raw] of rows.entries()) {
      let values: Record<string, unknown>
      let problems: Map<string, string | null>
      try {
        values = cleanClientValues(db, raw)
        if (!values.client_name) throw new UserFacingError('Enter the client’s name.')
        problems = keepClientReferences(values, null)
      } catch (err) {
        if (err instanceof UserFacingError) throw new UserFacingError(`Row ${i + 1}: ${err.message} Nothing was imported.`)
        throw err
      }
      try {
        values.assigned_to = assigneeName(db, values.assigned_to)
      } catch (err) {
        if (!(err instanceof UserFacingError)) throw err
        values.assigned_to = null
        unassigned += 1
      }
      const cols = Object.keys(values)
      const res = db.prepare(`INSERT OR IGNORE INTO clients (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => values[c]))
      if (res.changes) {
        count += 1
        const id = Number(res.lastInsertRowid)
        if (!values.ref) db.prepare('UPDATE clients SET ref = ? WHERE id = ?').run(newClientCode(db, id), id)
        const row = db.prepare('SELECT * FROM clients WHERE id = ?').get(id) as Row
        flagClientReferences(db, actor, id, row.ref as string, problems, row)
      } else skipped += 1
    }
    writeAudit(db, actor, 'Imported clients from a spreadsheet', 'clients', null, null, { added: count, skipped_existing: skipped, left_unassigned: unassigned })
    return { count, skipped, unassigned }
  })()
}

// ── Services ─────────────────────────────────────────────────────────────────

export function listServices(db: Database, actor: Actor, clientRef: unknown): ClientService[] {
  const client = clientForActor(db, refArg(clientRef), actor)
  return db.prepare('SELECT * FROM client_services WHERE client_ref = ? ORDER BY service_type ASC').all(client.ref) as ClientService[]
}

/** A yes/no value as stored: 1 or 0. */
function flag(value: unknown, label: string): number {
  if (value === null || value === undefined || value === '' || value === 0 || value === '0') return 0
  if (value === 1 || value === '1') return 1
  throw new UserFacingError(`${label} is either yes or no.`)
}

/** Adds a service to a client, or changes it (one row per client and service type). */
export function upsertService(db: Database, actor: Actor, input: unknown): { id: number } {
  const values = pickColumns(db, 'client_services', input)
  const client = clientForActor(db, refArg(values.client_ref), actor)
  const type = textOrNull(values.service_type, 'The service', 80)
  if (!type) throw new UserFacingError('Choose the service.')
  values.client_ref = client.ref
  values.service_type = type
  checkMoney('client_services', values, ['fee_pence'])
  if ('active' in values) values.active = flag(values.active, 'Whether the service is active')
  if ('frequency' in values) values.frequency = textOrNull(values.frequency, 'How often', 40)
  if ('last_completed' in values) values.last_completed = dateOrNull(values.last_completed, 'The date last done')
  if ('next_due' in values) values.next_due = dateOrNull(values.next_due, 'The next due date')
  if ('notes' in values) values.notes = textOrNull(values.notes, 'The notes', 2000)
  return db.transaction(() => {
    const before = db.prepare('SELECT * FROM client_services WHERE client_ref = ? AND service_type = ?').get(client.ref, type) as Row | undefined
    // Who does the work is set by partners and managers, and is someone with an account
    // (checked when it changes, so a name from an older import can stay).
    if ('assigned_to' in values) {
      const unchanged = before !== undefined && String(values.assigned_to ?? '').trim() === String(before.assigned_to ?? '').trim()
      if (unchanged || !canManage(actor)) delete values.assigned_to
      else values.assigned_to = assigneeName(db, values.assigned_to)
    }
    const cols = Object.keys(values)
    try {
      if (before) {
        const set = cols.filter((c) => c !== 'client_ref' && c !== 'service_type')
        if (set.length) {
          db.prepare(`UPDATE client_services SET ${set.map((c) => `"${c}" = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
            .run(...set.map((c) => values[c]), before.id)
        }
      } else {
        db.prepare(`INSERT INTO client_services (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
          .run(...cols.map((c) => values[c]))
      }
    } catch (err) {
      friendly(err, 'client_services')
    }
    const after = db.prepare('SELECT * FROM client_services WHERE client_ref = ? AND service_type = ?').get(client.ref, type) as Row
    if (!before) writeAudit(db, actor, 'Added client service', 'client_services', after.id as number, null, auditRow('client_services', after))
    else {
      const diff = auditChanges('client_services', before, after, ['client_ref', 'service_type'])
      if (diff) writeAudit(db, actor, 'Updated client service', 'client_services', after.id as number, diff.before, diff.after)
    }
    return { id: after.id as number }
  })()
}

export function deleteService(db: Database, actor: Actor, id: unknown): void {
  if (typeof id !== 'number' || !Number.isInteger(id)) throw new UserFacingError('That isn’t a service.')
  const before = db.prepare('SELECT * FROM client_services WHERE id = ?').get(id) as Row | undefined
  if (!before) throw new UserFacingError('That service no longer exists.')
  clientForActor(db, before.client_ref as string, actor)
  db.transaction(() => {
    db.prepare('DELETE FROM client_services WHERE id = ?').run(id)
    writeAudit(db, actor, 'Removed client service', 'client_services', id, auditRow('client_services', before), null)
  })()
}

// ── Partners and trustees ────────────────────────────────────────────────────

type MemberTable = 'partnership_members' | 'trust_members'

/** The roles a person can have, the first being the usual one. */
export const MEMBER_TYPES: Readonly<Record<MemberTable, readonly string[]>> = {
  partnership_members: ['partner', 'designated_member', 'general_partner', 'limited_partner'],
  trust_members: ['trustee', 'beneficiary', 'settlor', 'protector']
}

export function listMembers(db: Database, actor: Actor, table: MemberTable, clientRef: unknown): Array<PartnershipMember | TrustMember> {
  const client = clientForActor(db, refArg(clientRef), actor)
  const order = table === 'trust_members' ? 'member_type, id' : 'id'
  return db.prepare(`SELECT * FROM ${table} WHERE client_ref = ? ORDER BY ${order} ASC`).all(client.ref) as Array<PartnershipMember | TrustMember>
}

/** A share as a percentage: 0 to 100, at most two decimal places; null when empty. */
function shareOrNull(value: unknown, who: string): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(String(value).trim().replace(/%$/, ''))
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new UserFacingError(`${who}: a share is a percentage from 0 to 100.`)
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-9) throw new UserFacingError(`${who}: a share has at most two decimal places.`)
  return n
}

/**
 * Checks one person on the list. Values are checked when they differ from what is
 * saved for that person, so a value from an older import doesn't stop other changes.
 * A UTR or National Insurance number that fails its check is kept as entered (and
 * flagged by saveMembers). Returns the references this save changes.
 */
function checkMember(table: MemberTable, values: Row, saved: Row | undefined, today: string): Set<'utr' | 'nino'> {
  const name = textOrNull(values.name, 'The name', 200)
  if (!name) throw new UserFacingError('Every person needs a name.')
  values.name = name
  const who = name
  const changed = (col: string): boolean => col in values && (saved === undefined || (values[col] ?? null) !== (saved[col] ?? null))

  if (changed('member_type')) {
    const type = values.member_type === null || values.member_type === '' ? MEMBER_TYPES[table][0] : String(values.member_type)
    if (!MEMBER_TYPES[table].includes(type)) throw new UserFacingError(`${who}: choose their role from the list.`)
    values.member_type = type
  }
  const references = new Set<'utr' | 'nino'>()
  for (const [col, check, label] of [['utr', checkUtr, 'the UTR'], ['nino', checkNino, 'the National Insurance number']] as const) {
    if (!changed(col)) continue
    references.add(col)
    const raw = textOrNull(values[col], `${who}: ${label}`, 40)
    values[col] = raw ? keepReference(raw, check).value : null
  }
  const dates: ReadonlyArray<[string, string]> = [['appointed_on', 'the date they joined'], ['resigned_on', 'the date they left'], ['dob', 'the date of birth']]
  for (const [col, label] of dates) {
    if (changed(col)) values[col] = dateOrNull(values[col], `${who}: ${label}`)
  }
  if (changed('dob') && typeof values.dob === 'string' && values.dob > today) throw new UserFacingError(`${who}: the date of birth is in the future.`)
  if (changed('appointed_on') || changed('resigned_on')) {
    const from = 'appointed_on' in values ? values.appointed_on : saved?.appointed_on
    const to = 'resigned_on' in values ? values.resigned_on : saved?.resigned_on
    if (typeof from === 'string' && typeof to === 'string' && to < from) throw new UserFacingError(`${who}: the date they left is before the date they joined.`)
  }
  if (changed('share_pct')) values.share_pct = shareOrNull(values.share_pct, who)
  if (changed('notes')) values.notes = textOrNull(values.notes, `${who}: the notes`, 2000)
  return references
}

const MEMBER_REFERENCES = [['utr', checkUtr, 'UTR'], ['nino', checkNino, 'National Insurance number']] as const

/**
 * Flags each person's UTR or National Insurance number that fails its check,
 * and closes the client's other flags on the list: corrected, cleared, or the
 * person is no longer on it. A person is known by their name, since the list is
 * saved as a whole.
 */
function flagMemberReferences(db: Database, actor: Actor, table: MemberTable, clientRef: string, people: readonly Row[], changed: ReadonlyArray<ReadonlySet<string>>): void {
  const flagged = new Set<string>()
  people.forEach((p, i) => {
    const name = String(p.name)
    const role = String(p.member_type ?? MEMBER_TYPES[table][0]).replace(/_/g, ' ')
    for (const [col, check, label] of MEMBER_REFERENCES) {
      const value = p[col]
      if (typeof value !== 'string' || !value.trim()) continue
      const r = check(value)
      if (r.ok) continue
      const place = { table, key: `${clientRef}/${nameKey(name) ?? name}`, field: col, clientRef, label: `${label} of ${name} (${role})` }
      flagged.add(flagKey(place))
      settleReferenceFlag(db, actor, place, r.error, changed[i]?.has(col) ?? true)
    }
  })
  closeOtherFlags(db, actor, table, clientRef, flagged, 'Corrected or cleared, or the person is no longer on the list.')
}

/** The shares that must not come to more than 100%: current partners, or current beneficiaries. */
function sharedOut(table: MemberTable, people: readonly Row[], today: string): number {
  const counted = people.filter((p) => {
    const left = typeof p.resigned_on === 'string' && p.resigned_on !== '' && p.resigned_on <= today
    const kind = String(p.member_type ?? MEMBER_TYPES[table][0])
    return !left && (table === 'trust_members' ? kind === 'beneficiary' : true)
  })
  return Math.round(counted.reduce((sum, p) => sum + (typeof p.share_pct === 'number' ? p.share_pct : 0), 0) * 100) / 100
}

/** Replaces the client's whole list, recording the list before and after. */
export function saveMembers(db: Database, actor: Actor, table: MemberTable, clientRef: unknown, members: unknown): { count: number } {
  const client = clientForActor(db, refArg(clientRef), actor)
  if (!Array.isArray(members)) throw new UserFacingError('Nothing to save.')
  if (members.length > 500) throw new UserFacingError('That is more people than one client can have.')
  const today = localDate()
  const known = columnsOf(db, table)
  return db.transaction(() => {
    const before = db.prepare(`SELECT * FROM ${table} WHERE client_ref = ? ORDER BY id`).all(client.ref) as Row[]
    const savedById = new Map(before.map((r) => [r.id as number, r]))
    const changedReferences: Array<Set<'utr' | 'nino'>> = []
    const rows = members.map((m) => {
      const id = m && typeof m === 'object' ? (m as { id?: unknown }).id : undefined
      const values = pickColumns(db, table, m, [...SYSTEM_COLUMNS, 'client_ref'])
      if (table === 'partnership_members') checkMoney(table, values, ['capital_pence'], ['capital_pence'])
      changedReferences.push(checkMember(table, values, typeof id === 'number' ? savedById.get(id) : undefined, today))
      return values
    })
    const total = sharedOut(table, rows, today)
    if (total > 100 && total > sharedOut(table, before, today)) {
      throw new UserFacingError(
        `The ${table === 'trust_members' ? 'current beneficiaries’' : 'current partners’'} shares come to ${total}%. They can’t come to more than 100%.`
      )
    }
    db.prepare(`DELETE FROM ${table} WHERE client_ref = ?`).run(client.ref)
    for (const values of rows) {
      const cols = ['client_ref', ...Object.keys(values).filter((c) => known.has(c))]
      const all: Row = { ...values, client_ref: client.ref }
      try {
        db.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => all[c]))
      } catch (err) {
        friendly(err, table)
      }
    }
    const after = db.prepare(`SELECT * FROM ${table} WHERE client_ref = ? ORDER BY id`).all(client.ref) as Row[]
    const strip = (r: Row): Row => {
      const out = auditRow(table, r) as Row
      delete out.id
      return out
    }
    const b = before.map(strip)
    const a = after.map(strip)
    if (JSON.stringify(b) !== JSON.stringify(a)) {
      writeAudit(db, actor, table === 'trust_members' ? 'Updated trustees and beneficiaries' : 'Updated partners', table, client.ref,
        { client_ref: client.ref, people: b }, { client_ref: client.ref, people: a })
    }
    // Rows go back in the order sent, so after[i] is rows[i].
    flagMemberReferences(db, actor, table, client.ref, after, changedReferences)
    return { count: after.length }
  })()
}
