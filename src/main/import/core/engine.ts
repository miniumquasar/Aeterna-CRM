/**
 * The import engine: plan, commit, undo. Source-format-agnostic.
 *
 * PLAN (read-only). For every row intent:
 *   1. find the row already here: the link an earlier import made → for
 *      clients, the workbook id kept on the record, the client code, the
 *      company number, the UTR, then an exact unique name; for everything
 *      else, the natural key;
 *   2. three-way merge each column against the values this source gave
 *      last time: CRM untouched → take the source; source unchanged → keep
 *      the CRM; both changed → keep the CRM and report a conflict. A row
 *      matched for the first time (no link yet) only has its blanks filled:
 *      an import never overwrites what someone typed in;
 *   3. fingerprint the whole plan (SHA-256 over every operation, then over
 *      what the run leaves out on purpose, when it leaves anything out).
 *
 * COMMIT re-plans inside one transaction and refuses unless the fingerprint
 * equals the one the person reviewed: what was previewed is exactly what is
 * written. Every write is journalled in import_changes, every reference is
 * flagged as the clients domain would, and every client written gets an
 * audit entry. What the run left out on purpose is recorded on the batch
 * (stats_json.omitted) and in the import.commit audit entry.
 *
 * UNDO replays the journal backwards for the most recent import only, and
 * refuses, naming them, if anything it would undo was edited after the
 * import; a deadline row HMRC's record now holds is named as HMRC's change.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { ImportClientMatching, ImportLeftOut, ImportOmission, ImportTableStats } from '@shared/contracts/import'
import { tableWords } from '@shared/contracts/import-dictionary'
import { codeProblem } from '@shared/contracts/clients'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { completeSubject } from '../../access/notify'
import type { Db } from '../../db/connection'
import { UserFacingError } from '../../ipc/errors'
import { nameKey } from '../../records/clients'
import { peekNextCode } from '../../records/clients/codes'
import { settleReference, settleRemovedRecord, type ReferenceEntity } from '../../records/clients/reference-issues'
import { decryptField, encryptField } from '../../security/field-crypto'
import type { SourceRef } from './canonical'
import { TABLE_ORDER, type CellIn, type ClientToken, type EntityTable, type ParentToken, type RowIntent, type Scalar, type SealedToken } from './project'

type Row = Record<string, Scalar>
export type MatchedBy = 'link' | 'legacy_ref' | 'code' | 'company_number' | 'utr' | 'name' | 'natural_key'

export interface PlannedOp {
  table: EntityTable
  key: string
  source: SourceRef
  action: 'insert' | 'update' | 'unchanged'
  entityId: number | null
  /** The link that existed before this import, if any (restored on undo). */
  prevLink: { entity_id: number; snapshot: Record<string, Scalar> } | null
  /** Columns to write: all of them for inserts, only the changed ones for updates. */
  set: Record<string, CellIn>
  /** Source-side values, stored as the merge base for the next import (sealed values as a fingerprint). */
  snapshot: Record<string, CellIn>
  conflicts: Array<{ column: string; crm: Scalar; source: Scalar }>
  matchedBy: MatchedBy | null
  /** The client the row belongs to (its key), for audit entries and reference flags. */
  clientKey: string | null
  references: RowIntent['references']
}

export interface Plan {
  sourceSystem: string
  ops: PlannedOp[]
  skipped: Array<{ table: EntityTable; key: string; reason: string }>
  clientMatching: ImportClientMatching
  warnings: string[]
  fingerprint: string
}

export class FingerprintMismatchError extends UserFacingError {
  constructor() {
    super('conflict', 'The workbook or the database changed after the preview. Preview it again and check the report before importing.')
    this.name = 'FingerprintMismatchError'
  }
}

export class UndoBlockedError extends UserFacingError {
  readonly problems: readonly string[]
  constructor(problems: readonly string[]) {
    super('conflict', undoRefusal(problems))
    this.name = 'UndoBlockedError'
    this.problems = problems
  }
}

/** Why an import can't be undone, in a few lines. */
export function undoRefusal(problems: readonly string[]): string {
  const shown = problems.slice(0, 5).map((p) => `• ${p.charAt(0).toUpperCase()}${p.slice(1)}`)
  const more = problems.length > 5 ? [`…and ${problems.length - 5} more.`] : []
  return ['This import can’t be undone: work was added or changed after it, and undoing would lose that work too. Nothing was changed.', ...shown, ...more].join('\n')
}

// ── Small helpers ────────────────────────────────────────────────────────────

const isParent = (v: CellIn): v is ParentToken => typeof v === 'object' && v !== null && '$parent' in v
const isClient = (v: CellIn): v is ClientToken => typeof v === 'object' && v !== null && '$client' in v
const isSealed = (v: CellIn): v is SealedToken => typeof v === 'object' && v !== null && '$sealed' in v
const blank = (v: Scalar | undefined): boolean => v === null || v === undefined || v === ''
const same = (a: Scalar | undefined, b: Scalar | undefined): boolean => (blank(a) && blank(b) ? true : blank(a) || blank(b) ? false : String(a) === String(b))

const IDENT = /^[a-z_][a-z0-9_]*$/
function q(name: string): string {
  if (!IDENT.test(name)) throw new Error(`Unsafe SQL identifier: ${name}`)
  return `"${name}"`
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v ?? null)
}

/** An omission with each list sorted and without repeats, so one set always hashes, and is recorded, the same. */
function normalOmission(o: ImportOmission | undefined): ImportOmission {
  return { clientKeys: [...new Set(o?.clientKeys ?? [])].sort(), sheets: [...new Set(o?.sheets ?? [])].sort() }
}

/** What a run leaves out on purpose, counted: '2 clients and 1 sheet', with 'no' where there are none. */
export function omissionWords(o: ImportOmission): string {
  const some = (count: number, one: string): string => `${count ? count.toLocaleString('en-GB') : 'no'} ${one}${count === 1 ? '' : 's'}`
  return `${some(o.clientKeys.length, 'client')} and ${some(o.sheets.length, 'sheet')}`
}

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex')

/** A sealed value as the plan, the snapshot and the fingerprint see it: never the value itself. */
const sealedMark = (v: SealedToken): string => `sealed:${hashOf(v.$sealed.value).slice(0, 32)}`

/** The plan's view of a cell, with a sealed value as its mark. */
function planValue(v: CellIn): CellIn {
  return isSealed(v) ? sealedMark(v) : v
}

function columnsOf(db: Db, table: string): Set<string> {
  return new Set((db.prepare(`PRAGMA table_info(${q(table)})`).all() as Array<{ name: string }>).map((r) => r.name))
}

/**
 * A schema default as a value: a number or a quoted string. NULL, no default
 * and an expression (CURRENT_TIMESTAMP, datetime('now')) give null, which
 * leaves the column on the merge's rule for a column the base lacks (fill
 * a blank, else keep what is here).
 */
export function defaultValue(sql: string | null): Scalar {
  if (sql === null) return null
  const t = sql.trim()
  if (/^[-+]?\d+(\.\d+)?$/.test(t)) return Number(t)
  const m = /^'((?:[^']|'')*)'$/.exec(t)
  return m ? (m[1] ?? '').replace(/''/g, "'") : null
}

function defaultsOf(db: Db, table: string): Map<string, Scalar> {
  const out = new Map<string, Scalar>()
  for (const r of db.prepare(`PRAGMA table_info(${q(table)})`).all() as Array<{ name: string; dflt_value: string | null }>) {
    const d = defaultValue(r.dflt_value)
    if (!blank(d)) out.set(r.name, d) // a blank default leaves the column on the blank-filling rule
  }
  return out
}

/** Columns the app writes for itself on every save; they never count as a person's change. */
const BOOKKEEPING = new Set(['created_at', 'created_by', 'updated_at', 'updated_by', 'last_seen_at'])

/** The row's stored value as the merge sees it: a sealed column opens to the mark of its value. */
function rowValueFor(row: Row, col: string, context: string | null): Scalar {
  const ours = row[col]
  if (!context || blank(ours)) return ours ?? null
  try {
    const plain = decryptField(String(ours), context)
    return plain ? `sealed:${hashOf(plain).slice(0, 32)}` : null
  } catch {
    return 'sealed:unreadable'
  }
}

const digits10 = (v: Scalar): string | null => {
  const d = String(v ?? '').replace(/\D/g, '')
  return d.length === 10 ? d : null
}
const crnKey = (v: Scalar): string | null => {
  const s = String(v ?? '')
    .toUpperCase()
    .replace(/[\s.-]/g, '')
  if (!s) return null
  return /^\d{1,8}$/.test(s) ? s.padStart(8, '0') : s
}

// ── PLAN ─────────────────────────────────────────────────────────────────────

export interface PlanOptions {
  /**
   * The clients and sheets the run leaves out on purpose (07 §5). The ops
   * cannot show it (a row left out and a row that would have been skipped
   * anyway plan alike), so it is bound into the fingerprint: a commit must
   * name the very set that was previewed.
   */
  omitted?: ImportOmission
}

export function planImport(db: Db, sourceSystem: string, intents: RowIntent[], opts: PlanOptions = {}): Plan {
  const cols = new Map<string, Set<string>>()
  const colsOf = (t: string): Set<string> => {
    let c = cols.get(t)
    if (!c) {
      c = columnsOf(db, t)
      cols.set(t, c)
    }
    return c
  }
  for (const i of intents) {
    for (const c of Object.keys(i.values)) if (!colsOf(i.table).has(c)) throw new Error(`Schema drift: column ${i.table}.${c} does not exist`)
  }

  const links = new Map<string, { entity_id: number; snapshot: Record<string, Scalar> }>()
  for (const r of db.prepare('SELECT entity_table, external_key, entity_id, snapshot_json FROM import_links WHERE source_system = ?').all(sourceSystem) as Array<{ entity_table: string; external_key: string; entity_id: number; snapshot_json: string }>) {
    links.set(`${r.entity_table}:${r.external_key}`, { entity_id: r.entity_id, snapshot: JSON.parse(r.snapshot_json) as Record<string, Scalar> })
  }
  const rowById = (table: string, id: number): Row | undefined => db.prepare(`SELECT * FROM ${q(table)} WHERE id = ?`).get(id) as Row | undefined
  const defaults = new Map<string, Map<string, Scalar>>()
  const defaultsFor = (t: string): Map<string, Scalar> => {
    let d = defaults.get(t)
    if (!d) {
      d = defaultsOf(db, t)
      defaults.set(t, d)
    }
    return d
  }

  const ops: PlannedOp[] = []
  const skipped: Plan['skipped'] = []
  const warnings: string[] = []
  const clientMatching: ImportClientMatching = { linked: 0, legacyRef: 0, companyNumber: 0, utr: 0, name: 0, new: 0 }
  /** `${table}:${key}` → the existing row's id, or 'pending' for rows this plan inserts. */
  const known = new Map<string, number | 'pending'>()
  const clientKeyOf = new Map<string, string | null>()
  let recreated = 0

  const merge = (i: RowIntent, row: Row, values: Record<string, CellIn>, matchedBy: MatchedBy, clientKey: string | null): PlannedOp => {
    const prev = links.get(`${i.table}:${i.key}`) ?? null
    const base = prev && prev.entity_id === row.id ? prev.snapshot : null
    const set: Record<string, CellIn> = {}
    const conflicts: PlannedOp['conflicts'] = []
    const take = new Set(base ? [] : (i.takeOnFirstMatch?.(row) ?? []))
    /** Whether a column the last import wrote no longer holds that import's value: someone changed the row since (C6.13). */
    let touched: boolean | undefined
    const changedSinceImport = (): boolean => {
      touched ??= Object.entries(base ?? {}).some(([col, was]) => {
        if (BOOKKEEPING.has(col) || !(col in row)) return false
        const now = values[col]
        return !same(rowValueFor(row, col, now !== undefined && isSealed(now) ? now.$sealed.context : null), was)
      })
      return touched
    }
    if (i.policy === 'sync') {
      for (const [col, theirsIn] of Object.entries(values)) {
        if (isParent(theirsIn)) {
          set[col] = theirsIn // a parent inserted by this plan: its id is known only at commit
          continue
        }
        const context = isSealed(theirsIn) ? theirsIn.$sealed.context : null
        const theirs = planValue(theirsIn) as Scalar
        const ours = rowValueFor(row, col, context)
        if (same(theirs, ours)) continue
        if (take.has(col)) set[col] = theirsIn
        else if (base && col in base) {
          if (same(ours, base[col])) set[col] = theirsIn
          else if (!same(theirs, base[col])) conflicts.push({ column: col, crm: context ? '(sealed)' : ours, source: context ? '(sealed)' : theirs })
        } else if (base && defaultsFor(i.table).has(col)) {
          // A column the last import did not have (added to the schema since): its default stands in for the base (C6.13).
          const was = defaultsFor(i.table).get(col)
          if (same(ours, was)) {
            if (changedSinceImport()) conflicts.push({ column: col, crm: context ? '(sealed)' : ours, source: context ? '(sealed)' : theirs })
            else set[col] = theirsIn
          } else if (!same(theirs, was)) conflicts.push({ column: col, crm: context ? '(sealed)' : ours, source: context ? '(sealed)' : theirs })
        } else if (blank(ours)) set[col] = theirsIn
        else if (!blank(theirs)) conflicts.push({ column: col, crm: context ? '(sealed)' : ours, source: context ? '(sealed)' : theirs })
      }
    }
    return { table: i.table, key: i.key, source: i.source, action: Object.keys(set).length ? 'update' : 'unchanged', entityId: row.id as number, prevLink: prev, set, snapshot: values, conflicts, matchedBy, clientKey, references: i.references }
  }
  const insert = (i: RowIntent, values: Record<string, CellIn>, clientKey: string | null): PlannedOp => {
    const prev = links.get(`${i.table}:${i.key}`) ?? null
    if (prev) recreated += 1
    return { table: i.table, key: i.key, source: i.source, action: 'insert', entityId: null, prevLink: prev, set: values, snapshot: values, conflicts: [], matchedBy: null, clientKey, references: i.references }
  }

  // ── Clients: resolved first so every child can refer to them ──────────
  const existing = db.prepare('SELECT id, code, name, legacy_ref, company_number, utr, ct_utr FROM clients').all() as Row[]
  const index = (f: (r: Row) => string | null): Map<string, number[]> => {
    const m = new Map<string, number[]>()
    for (const r of existing) {
      const k = f(r)
      if (k) m.set(k, [...(m.get(k) ?? []), r.id as number])
    }
    return m
  }
  const byLegacy = index((r) => (typeof r.legacy_ref === 'string' && r.legacy_ref ? r.legacy_ref : null))
  const byCode = index((r) => String(r.code).toUpperCase())
  const byCrn = index((r) => crnKey(r.company_number))
  const byUtr = index((r) => digits10(r.utr) ?? digits10(r.ct_utr))
  const byName = index((r) => nameKey(r.name as string) || null)
  const takenCodes = new Set(existing.map((r) => String(r.code).toUpperCase()))
  const claimed = new Set<number>()
  const clientIntents = intents.filter((i) => i.table === 'clients')
  const sourceNames = new Map<string, number>()
  for (const i of clientIntents) {
    const k = nameKey(i.values.name as string)
    if (k) sourceNames.set(k, (sourceNames.get(k) ?? 0) + 1)
  }
  const pickFree = (ids: number[] | undefined): number | undefined => {
    const free = (ids ?? []).filter((id) => !claimed.has(id))
    return free.length === 1 ? free[0] : undefined
  }
  // Codes for new clients: the workbook's own when it is free, otherwise the next in the app's scheme (as takeNextCode will give it).
  let nextNumber = Number(/^CL(\d+)$/.exec(peekNextCode(db))?.[1] ?? 1)
  const nextCode = (): string => {
    let code = `CL${String(nextNumber).padStart(4, '0')}`
    while (takenCodes.has(code)) {
      nextNumber += 1
      code = `CL${String(nextNumber).padStart(4, '0')}`
    }
    nextNumber += 1
    return code
  }

  for (const i of clientIntents) {
    const values = { ...i.values }
    const proposed = typeof values.code === 'string' ? values.code.trim().toUpperCase() : null
    delete values.code
    let row: Row | undefined
    let matchedBy: MatchedBy | null = null
    const e = links.get(`clients:${i.key}`)
    if (e && !claimed.has(e.entity_id)) {
      row = rowById('clients', e.entity_id)
      if (row) matchedBy = 'link'
    }
    const tryMatch = (how: MatchedBy, id: number | undefined): void => {
      if (row || id === undefined) return
      row = rowById('clients', id)
      if (row) matchedBy = how
    }
    tryMatch('legacy_ref', pickFree(byLegacy.get(i.key)))
    if (proposed) tryMatch('code', pickFree(byCode.get(proposed)))
    tryMatch('company_number', pickFree(byCrn.get(crnKey(values.company_number as Scalar) ?? '')))
    tryMatch('utr', pickFree(byUtr.get(digits10(values.utr as Scalar) ?? digits10(values.ct_utr as Scalar) ?? '')))
    const nk = nameKey(values.name as string)
    if (nk && sourceNames.get(nk) === 1) tryMatch('name', pickFree(byName.get(nk)))

    if (row && matchedBy) {
      claimed.add(row.id as number)
      known.set(`clients:${i.key}`, row.id as number)
      clientKeyOf.set(i.key, i.key)
      ops.push(merge(i, row, values, matchedBy, i.key))
      clientMatching[matchedBy === 'link' ? 'linked' : matchedBy === 'legacy_ref' || matchedBy === 'code' ? 'legacyRef' : matchedBy === 'company_number' ? 'companyNumber' : matchedBy === 'utr' ? 'utr' : 'name'] += 1
    } else {
      let code = proposed && !codeProblem(proposed) && proposed.length <= 20 && !takenCodes.has(proposed) ? proposed : null
      if (proposed && !code) {
        warnings.push(takenCodes.has(proposed) ? `The workbook’s code ${proposed} is already used by another client here, so ${String(values.name)} gets the next code in the app’s scheme` : `The workbook’s code “${proposed}” for ${String(values.name)} isn’t one the app can use, so it gets the next code in the app’s scheme`)
      }
      code ??= nextCode()
      takenCodes.add(code)
      known.set(`clients:${i.key}`, 'pending')
      ops.push(insert(i, { code, ...values }, i.key))
      clientMatching.new += 1
    }
  }

  // ── Everything else, parents before children ──────────────────────────
  const naturalSeen = new Set<string>()
  /** Clients (by workbook key) that have a primary contact already, here or earlier in this plan. */
  const primaryHeld = new Set<string>()
  const clientKeyById = new Map<number, string>()
  for (const [k, id] of known) if (k.startsWith('clients:') && typeof id === 'number') clientKeyById.set(id, k.slice(8))
  for (const r of db.prepare('SELECT client_id FROM client_contacts WHERE is_primary = 1').all() as Array<{ client_id: number }>) {
    const key = clientKeyById.get(r.client_id)
    if (key) primaryHeld.add(`client:${key}`)
  }
  for (const table of TABLE_ORDER) {
    if (table === 'clients') continue
    for (const i of intents) {
      if (i.table !== table) continue
      const values: Record<string, CellIn> = {}
      let skip: string | null = null
      let clientKey: string | null = null
      for (const [col, v] of Object.entries(i.values)) {
        if (isClient(v)) {
          const id = known.get(`clients:${v.$client}`)
          if (id === undefined) skip = `unknown client ${v.$client}`
          clientKey ??= v.$client
          values[col] = id === 'pending' ? { $parent: { table: 'clients', key: v.$client } } : (id ?? null)
        } else if (isParent(v)) {
          const id = known.get(`${v.$parent.table}:${v.$parent.key}`)
          if (id === undefined) skip = `missing parent ${tableWords(v.$parent.table)} ${v.$parent.key}`
          values[col] = id === 'pending' ? v : (id ?? null)
        } else values[col] = v
      }
      if (skip) {
        skipped.push({ table, key: i.key, reason: skip })
        continue
      }
      const resolvable = i.match.length > 0 && i.match.every((c) => !isParent(values[c]))
      if (resolvable) {
        const nk = `${table}|${stable(i.match.map((c) => values[c]))}`
        if (naturalSeen.has(nk)) {
          skipped.push({ table, key: i.key, reason: 'the same row again' })
          continue
        }
        naturalSeen.add(nk)
      }
      let row: Row | undefined
      let matchedBy: MatchedBy | null = null
      const e = links.get(`${table}:${i.key}`)
      if (e) {
        row = rowById(table, e.entity_id)
        if (row) matchedBy = 'link'
      }
      if (!row && resolvable) {
        row = db.prepare(`SELECT * FROM ${q(table)} WHERE ${i.match.map((c) => `${q(c)} IS ?`).join(' AND ')} ORDER BY id LIMIT 1`).get(...i.match.map((c) => values[c] as Scalar)) as Row | undefined
        if (row) matchedBy = 'natural_key'
      }
      const refused = row && matchedBy === 'natural_key' ? (i.refuseNaturalMatch?.(row) ?? null) : null
      if (refused) {
        skipped.push({ table, key: i.key, reason: refused })
        continue
      }
      if (i.adjust === 'contact_primary') {
        // One primary contact per client: the row that already holds the mark keeps it; another row can't take it.
        const owner = `client:${clientKey ?? String(values.client_id)}`
        if (row?.is_primary === 1) primaryHeld.add(owner)
        else if (values.is_primary === 1) {
          if (primaryHeld.has(owner)) values.is_primary = 0
          else primaryHeld.add(owner)
        }
      }
      if (row && matchedBy) {
        known.set(`${table}:${i.key}`, row.id as number)
        ops.push(merge(i, row, values, matchedBy, clientKey))
      } else {
        known.set(`${table}:${i.key}`, 'pending')
        ops.push(insert(i, values, clientKey))
      }
    }
  }
  if (recreated) warnings.push(`${recreated} row${recreated === 1 ? '' : 's'} imported before ${recreated === 1 ? 'was' : 'were'} deleted here since and will be added again`)

  const fp = createHash('sha256').update(sourceSystem)
  for (const o of ops) {
    const set = Object.fromEntries(Object.entries(o.set).map(([k, v]) => [k, planValue(v)]))
    fp.update(stable([o.table, o.key, o.action, o.entityId, set, o.conflicts.map((c) => c.column)]))
  }
  // The omission, each list sorted and without repeats so one set always hashes the same.
  // Nothing left out adds nothing, so such a plan keeps the fingerprint of its ops alone.
  const omitted = normalOmission(opts.omitted)
  if (omitted.clientKeys.length || omitted.sheets.length) fp.update(stable(omitted))
  return { sourceSystem, ops, skipped, clientMatching, warnings, fingerprint: fp.digest('hex') }
}

// ── COMMIT ───────────────────────────────────────────────────────────────────

export interface CommitMeta {
  adapter: { id: string; version: string }
  file: { name: string; sha256: string; size: number }
  today: string
  /**
   * What the previewed run left out on purpose: the commit's own plan is
   * fingerprinted with it, as the preview's was, and it is recorded on the
   * batch and in the audit entry.
   */
  omitted?: ImportOmission
  /**
   * What leaving those clients out also left out, per table, as the projector
   * counted it for this run. Recorded beside the omission; the rows are not in
   * the plan, so it is no part of the fingerprint.
   */
  cascade?: ImportLeftOut['cascade']
}

export interface CommitResult {
  batchId: number
  totals: ImportTableStats
  clientMatching: ImportClientMatching
  /** Every client written or linked (ids), for the deadlines to be worked out. */
  clientIds: number[]
  /** What the import left out on purpose, as recorded on the batch (empty lists when nothing was). */
  omitted: ImportLeftOut
}

const emptyTotals = (): ImportTableStats => ({ insert: 0, update: 0, unchanged: 0, link: 0, conflicts: 0 })

export function commitImport(db: Db, actor: Actor, sourceSystem: string, intents: RowIntent[], expectedFingerprint: string, meta: CommitMeta, now: Date): CommitResult {
  return db.transaction((): CommitResult => {
    const plan = planImport(db, sourceSystem, intents, { omitted: meta.omitted })
    if (plan.fingerprint !== expectedFingerprint) throw new FingerprintMismatchError()
    const omitted: ImportLeftOut = { ...normalOmission(meta.omitted), cascade: (meta.cascade ?? []).map((c) => ({ table: c.table, label: c.label, count: c.count })) }
    const at = now.toISOString()
    const batchUid = randomUUID()
    const batchId = Number(
      db
        .prepare(
          `INSERT INTO import_batches (batch_uid, adapter_id, adapter_version, source_system, file_name, file_sha256, file_size, plan_date, plan_fingerprint, status, committed_at, committed_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'committed', ?, ?, ?)`
        )
        .run(batchUid, meta.adapter.id, meta.adapter.version, sourceSystem, meta.file.name, meta.file.sha256, meta.file.size, meta.today, plan.fingerprint, at, actor.id, at).lastInsertRowid
    )

    const ids = new Map<string, number>()
    for (const o of plan.ops) if (o.entityId !== null) ids.set(`${o.table}:${o.key}`, o.entityId)
    const resolve = (v: CellIn): Scalar => {
      if (isSealed(v)) return encryptField(v.$sealed.value, v.$sealed.context)
      if (!isParent(v)) return v as Scalar
      const id = ids.get(`${v.$parent.table}:${v.$parent.key}`)
      if (id === undefined) throw new Error(`Internal: unresolved parent ${v.$parent.table} ${v.$parent.key}`)
      return id
    }
    const resolveAll = (rec: Record<string, CellIn>): Record<string, Scalar> => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, resolve(v)]))
    const snapshotOf = (rec: Record<string, CellIn>): string =>
      JSON.stringify(Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, isSealed(v) ? sealedMark(v) : isParent(v) ? (ids.get(`${v.$parent.table}:${v.$parent.key}`) ?? null) : v])))
    const rowById = (table: string, id: number): Row => db.prepare(`SELECT * FROM ${q(table)} WHERE id = ?`).get(id) as Row
    const columns = new Map<string, Set<string>>()
    const colsOf = (t: string): Set<string> => {
      let c = columns.get(t)
      if (!c) {
        c = columnsOf(db, t)
        columns.set(t, c)
      }
      return c
    }
    const journal = db.prepare(`INSERT INTO import_changes (batch_id, entity_table, entity_id, external_key, action, before_json, after_json, link_created, prev_link_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    const link = db.prepare(
      `INSERT INTO import_links (source_system, entity_table, external_key, entity_id, snapshot_json, first_batch_id, last_batch_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (source_system, entity_table, external_key) DO UPDATE SET entity_id = excluded.entity_id, snapshot_json = excluded.snapshot_json, last_batch_id = excluded.last_batch_id, updated_at = excluded.updated_at`
    )

    const totals = emptyTotals()
    const perTable: Record<string, ImportTableStats> = {}
    const clientIds = new Set<number>()
    const clientIdOf = (o: PlannedOp): number | null => {
      if (o.table === 'clients') return ids.get(`clients:${o.key}`) ?? null
      return o.clientKey ? (ids.get(`clients:${o.clientKey}`) ?? null) : null
    }
    /** A child row written (a service, a register row) puts its client among those whose deadlines are worked out again (C6.17). */
    const touchOwner = (o: PlannedOp, written: Row): void => {
      if (o.table === 'clients') return
      const id = clientIdOf(o) ?? (typeof written.client_id === 'number' ? written.client_id : null)
      if (id !== null) clientIds.add(id)
    }
    const flagReferences = (o: PlannedOp, id: number, written: ReadonlySet<string> | null): void => {
      const clientId = clientIdOf(o)
      if (!o.references?.length || clientId === null) return
      for (const r of o.references) {
        if (written && !written.has(r.column)) continue
        settleReference(db, { entity: r.entity as ReferenceEntity, entityId: id, field: r.column, clientId, what: r.what }, r.result, actor.id, now)
      }
    }
    const bookkeeping = (table: string, insert: boolean): Record<string, Scalar> => {
      const c = colsOf(table)
      const out: Record<string, Scalar> = {}
      if (insert && c.has('created_at')) out.created_at = at
      if (insert && c.has('created_by')) out.created_by = actor.id
      if (c.has('updated_at')) out.updated_at = at
      if (c.has('updated_by')) out.updated_by = actor.id
      return out
    }

    for (const o of plan.ops) {
      const t = (perTable[o.table] ??= emptyTotals())
      totals.conflicts += o.conflicts.length
      t.conflicts += o.conflicts.length
      const prev = o.prevLink ? JSON.stringify(o.prevLink) : null
      const created = o.prevLink ? 0 : 1
      if (o.action === 'insert') {
        const rec = { ...resolveAll(o.set), ...bookkeeping(o.table, true) }
        const c = Object.keys(rec)
        const id = Number(db.prepare(`INSERT INTO ${q(o.table)} (${c.map(q).join(', ')}) VALUES (${c.map(() => '?').join(', ')})`).run(...c.map((k) => rec[k])).lastInsertRowid)
        ids.set(`${o.table}:${o.key}`, id)
        const inserted = rowById(o.table, id)
        journal.run(batchId, o.table, id, o.key, 'insert', null, JSON.stringify(inserted), created, prev, at)
        touchOwner(o, inserted)
        link.run(sourceSystem, o.table, o.key, id, snapshotOf(o.snapshot), batchId, batchId, at, at)
        totals.insert += 1
        t.insert += 1
        flagReferences(o, id, null)
        if (o.table === 'clients') {
          const row = rowById('clients', id)
          clientIds.add(id)
          recordChange(db, actor, { action: 'import.clientAdded', entity: 'client', entityId: id, clientId: id, summary: `Added ${String(row.name)} (${String(row.code)}) from the master workbook`, after: { ...row, created_at: undefined, updated_at: undefined } }, now)
        }
      } else if (o.action === 'update') {
        const rec = { ...resolveAll(o.set), ...bookkeeping(o.table, false) }
        const c = Object.keys(rec)
        const before = rowById(o.table, o.entityId!)
        db.prepare(`UPDATE ${q(o.table)} SET ${c.map((k) => `${q(k)} = ?`).join(', ')} WHERE id = ?`).run(...c.map((k) => rec[k]), o.entityId)
        const after = rowById(o.table, o.entityId!)
        journal.run(batchId, o.table, o.entityId, o.key, 'update', JSON.stringify(before), JSON.stringify(after), created, prev, at)
        touchOwner(o, after)
        link.run(sourceSystem, o.table, o.key, o.entityId, snapshotOf(o.snapshot), batchId, batchId, at, at)
        totals.update += 1
        t.update += 1
        flagReferences(o, o.entityId!, new Set(Object.keys(o.set)))
        if (o.table === 'clients') {
          clientIds.add(o.entityId!)
          const changed = Object.keys(o.set)
          recordChange(db, actor, { action: 'import.clientChanged', entity: 'client', entityId: o.entityId, clientId: o.entityId, summary: `Brought ${String(after.name)} (${String(after.code)}) up to date from the master workbook: ${changed.map((k) => k.replace(/_enc$/, '').replace(/_/g, ' ')).join(', ')}`, before: Object.fromEntries(changed.map((k) => [k, before[k]])), after: Object.fromEntries(changed.map((k) => [k, after[k]])) }, now)
        }
      } else if (!o.prevLink || o.prevLink.entity_id !== o.entityId || stable(o.prevLink.snapshot) !== stable(JSON.parse(snapshotOf(o.snapshot)))) {
        journal.run(batchId, o.table, o.entityId, o.key, 'link', null, null, created, prev, at)
        link.run(sourceSystem, o.table, o.key, o.entityId, snapshotOf(o.snapshot), batchId, batchId, at, at)
        totals.link += 1
        t.link += 1
        if (o.table === 'clients') clientIds.add(o.entityId!)
      } else {
        totals.unchanged += 1
        t.unchanged += 1
      }
    }
    db.prepare('UPDATE import_batches SET stats_json = ? WHERE id = ?').run(JSON.stringify({ totals, tables: perTable, clientMatching: plan.clientMatching, omitted }), batchId)
    const leftOut = omitted.clientKeys.length || omitted.sheets.length ? `; ${omissionWords(omitted)} left out on purpose` : ''
    recordChange(
      db,
      actor,
      {
        action: 'import.commit',
        entity: 'import_batch',
        entityId: batchId,
        summary: `Imported ${meta.file.name}: ${totals.insert.toLocaleString('en-GB')} new, ${totals.update.toLocaleString('en-GB')} changed, ${totals.link.toLocaleString('en-GB')} linked, ${totals.unchanged.toLocaleString('en-GB')} already the same${leftOut}`,
        after: { file: meta.file.name, sha256: meta.file.sha256, fingerprint: plan.fingerprint, totals, clientMatching: plan.clientMatching, omitted }
      },
      now
    )
    return { batchId, totals, clientMatching: plan.clientMatching, clientIds: [...clientIds], omitted }
  })()
}

// ── UNDO ─────────────────────────────────────────────────────────────────────

/**
 * Rows the app writes by itself as long as nobody has acted on them: they
 * don't stop an import being undone, and they go with the client. A filed
 * deadline, a person's mark, a note or a waiver is their work, so it counts.
 */
const DERIVED_ROWS: Readonly<Record<string, string>> = {
  deadlines: "origin = 'generated' AND status = 'open'",
  data_issues: "source <> 'import' AND status = 'open' AND note IS NULL",
  notifications: '1 = 1',
  // Held rows go with their client whatever their state: attribution sets client_id (07 §7.1).
  import_held_rows: '1 = 1'
}

/**
 * Per table, columns a person's triage writes on a row the import inserted:
 * they never make the row count as changed after the import, so discarding
 * or attributing a held row doesn't stop the import being undone (07 §2 (5), §7.2).
 */
const TRIAGE_BOOKKEEPING: Readonly<Record<string, ReadonlySet<string>>> = {
  import_held_rows: new Set(['status', 'payload_enc', 'client_id', 'contact_id', 'resolved_at', 'resolved_by'])
}
/** Tables whose rows no reference issue is ever raised for, so removing one settles none. */
const NO_REFERENCE_ISSUES = new Set(['clients', 'data_issues', 'import_held_rows'])

interface ChangeRow {
  id: number
  entity_table: string
  entity_id: number
  external_key: string
  action: 'insert' | 'update' | 'link'
  before_json: string | null
  after_json: string | null
  link_created: number
  prev_link_json: string | null
}

/** Tables whose rows point at clients, from the schema itself. */
function clientDependants(db: Db): Array<{ table: string; column: string }> {
  const out: Array<{ table: string; column: string }> = []
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>
  for (const { name } of tables) {
    const fks = db.prepare('SELECT * FROM pragma_foreign_key_list(?)').all(name) as Array<{ table: string; from: string }>
    for (const fk of fks) if (fk.table === 'clients') out.push({ table: name, column: fk.from })
  }
  return out
}

/**
 * Whether HMRC's record now holds a deadline row: its rule is one of HMRC's
 * (`rule GLOB '*.hmrc@*'`, 'vat.hmrc@2026.12'). Read from the row itself, so
 * the import engine imports nothing from the integrations.
 */
const byHmrc = (table: string, row: Row): boolean => table === 'deadlines' && typeof row.rule === 'string' && row.rule.includes('.hmrc@')

/** The row's columns in words: 'status, done on'. */
const columnWords = (cols: string[]): string => cols.map((c) => c.replace(/_enc$/, '').replace(/_/g, ' ')).join(', ')

export interface UndoResult {
  batchId: number
  reverted: number
  /** Clients that still exist and were touched, so their deadlines can be worked out again. */
  clientIds: number[]
}

export function undoImport(db: Db, actor: Actor, batchId: number, now: Date): UndoResult {
  const batch = db.prepare('SELECT status, source_system, file_name FROM import_batches WHERE id = ?').get(batchId) as { status: string; source_system: string; file_name: string } | undefined
  if (!batch) throw new UserFacingError('not_found', 'That import is no longer on file.')
  if (batch.status !== 'committed') throw new UserFacingError('conflict', 'That import was already undone.')
  const latest = db.prepare("SELECT MAX(id) AS id FROM import_batches WHERE status = 'committed'").get() as { id: number }
  if (latest.id !== batchId) throw new UserFacingError('conflict', 'Only the most recent import can be undone. Undo the later ones first.')

  const tableNow = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((r) => r.name))
  const all = db.prepare('SELECT * FROM import_changes WHERE batch_id = ? ORDER BY id DESC').all(batchId) as ChangeRow[]
  const changes = all.filter((ch) => tableNow.has(ch.entity_table))
  const rowById = (table: string, id: number): Row | undefined => db.prepare(`SELECT * FROM ${q(table)} WHERE id = ?`).get(id) as Row | undefined
  const changed = (before: Row, after: Row): string[] => Object.keys(after).filter((k) => !BOOKKEEPING.has(k) && !same(before[k], after[k]))

  const insertedBy = new Map<string, Set<number>>()
  for (const ch of changes) if (ch.action === 'insert') insertedBy.set(ch.entity_table, (insertedBy.get(ch.entity_table) ?? new Set()).add(ch.entity_id))

  const problems: string[] = []
  const rowName = (table: string, row: Row, key: string): string => (table === 'clients' ? `client ${String(row.name)} (${String(row.code)})` : `${tableWords(table)} row ${key}`)
  for (const ch of changes) {
    if (ch.action === 'link') continue
    const current = rowById(ch.entity_table, ch.entity_id)
    const after = JSON.parse(ch.after_json ?? '{}') as Row
    if (!current) {
      if (ch.action === 'update') problems.push(`${rowName(ch.entity_table, after, ch.external_key)} was deleted after the import`)
      continue
    }
    const triage = TRIAGE_BOOKKEEPING[ch.entity_table]
    const watch = ch.action === 'insert' ? Object.keys(after).filter((k) => !BOOKKEEPING.has(k)) : changed(JSON.parse(ch.before_json ?? '{}') as Row, after)
    const edited = watch.filter((k) => !triage?.has(k) && !same(current[k], after[k]))
    if (edited.length) problems.push(`${rowName(ch.entity_table, current, ch.external_key)} was changed ${byHmrc(ch.entity_table, current) ? "by HMRC's record " : ''}after the import (${columnWords(edited)})`)
    if (ch.entity_table === 'clients' && ch.action === 'insert') {
      for (const d of clientDependants(db)) {
        const derived = DERIVED_ROWS[d.table]
        const rows = db.prepare(`SELECT id FROM ${q(d.table)} WHERE ${q(d.column)} = ?${derived ? ` AND NOT (${derived})` : ''}`).all(current.id) as Array<{ id: number }>
        const later = rows.filter((r) => !insertedBy.get(d.table)?.has(r.id)).length
        if (later) problems.push(`client ${String(current.name)} (${String(current.code)}) has ${later} ${later === 1 ? 'record' : 'records'} in ${tableWords(d.table)} added after the import`)
      }
    }
  }
  if (problems.length) throw new UndoBlockedError(problems)

  const clientIds = new Set<number>()
  return db.transaction((): UndoResult => {
    const at = now.toISOString()
    for (const ch of changes) {
      if (ch.action === 'insert') {
        const row = rowById(ch.entity_table, ch.entity_id)
        if (row) {
          if (ch.entity_table === 'deadlines') completeSubject(db, `deadline:${ch.entity_id}`, now)
          db.prepare(`DELETE FROM ${q(ch.entity_table)} WHERE id = ?`).run(ch.entity_id)
          if (!NO_REFERENCE_ISSUES.has(ch.entity_table)) settleRemovedRecord(db, ch.entity_table.replace(/s$/, '') as ReferenceEntity, ch.entity_id, now)
          if (ch.entity_table !== 'clients' && typeof row.client_id === 'number') clientIds.add(row.client_id)
        }
      } else if (ch.action === 'update') {
        const before = JSON.parse(ch.before_json ?? '{}') as Row
        const cols = changed(before, JSON.parse(ch.after_json ?? '{}') as Row)
        if (cols.length) {
          db.prepare(`UPDATE ${q(ch.entity_table)} SET ${cols.map((c) => `${q(c)} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...cols.map((c) => before[c] ?? null), at, ch.entity_id)
        }
        if (ch.entity_table === 'clients') clientIds.add(ch.entity_id)
        else if (typeof before.client_id === 'number') clientIds.add(before.client_id)
      } else if (ch.entity_table === 'clients') clientIds.add(ch.entity_id)
      if (ch.link_created) {
        db.prepare('DELETE FROM import_links WHERE source_system = ? AND entity_table = ? AND external_key = ?').run(batch.source_system, ch.entity_table, ch.external_key)
      } else if (ch.prev_link_json) {
        const prev = JSON.parse(ch.prev_link_json) as { entity_id: number; snapshot: Record<string, Scalar> }
        db.prepare('UPDATE import_links SET entity_id = ?, snapshot_json = ?, updated_at = ? WHERE source_system = ? AND entity_table = ? AND external_key = ?').run(prev.entity_id, JSON.stringify(prev.snapshot), at, batch.source_system, ch.entity_table, ch.external_key)
      }
    }
    db.prepare("UPDATE import_batches SET status = 'undone', undone_at = ?, undone_by = ? WHERE id = ?").run(at, actor.id, batchId)
    recordChange(db, actor, { action: 'import.undo', entity: 'import_batch', entityId: batchId, summary: `Undid the import of ${batch.file_name}: ${changes.length.toLocaleString('en-GB')} ${changes.length === 1 ? 'change' : 'changes'} put back`, after: { reverted: changes.length, leftAsIs: all.length - changes.length } }, now)
    const existing = clientIds.size ? (db.prepare(`SELECT id FROM clients WHERE id IN (${[...clientIds].map(() => '?').join(', ')})`).all(...clientIds) as Array<{ id: number }>).map((r) => r.id) : []
    return { batchId, reverted: changes.length, clientIds: existing }
  })()
}

/** Every import, newest first. */
export function listImportBatches(db: Db): Row[] {
  return db.prepare('SELECT b.*, u.name AS committed_by_name, v.name AS undone_by_name FROM import_batches b LEFT JOIN users u ON u.id = b.committed_by LEFT JOIN users v ON v.id = b.undone_by ORDER BY b.id DESC').all() as Row[]
}

