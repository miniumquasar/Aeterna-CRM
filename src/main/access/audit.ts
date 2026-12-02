/**
 * The audit log: every change, who made it, and what it was before and
 * after. Call recordChange() in the same transaction as every write.
 *
 * Entries are hash-chained: each entry's `hash` is SHA-256 over the previous
 * entry's hash and this entry's canonical content, so an entry changed,
 * removed or inserted outside the app (the table's triggers stop it from
 * inside) breaks the chain from that point, and verifyAuditChain() names it.
 * The newest entry's id and hash are also kept in app_meta ('audit_head'),
 * in the same transaction, and the next entry chains from there: so entries
 * removed from the end, or added after it, outside the app are noticed too,
 * and stay noticed after the app writes again.
 *
 * The chain is keyed (OD-12, GAP-SC-10): once the app holds the audit MAC
 * key (useAuditKey(); a random key kept in the OS key store, never in the
 * database file), it records one switch-over entry ('audit.keyed'), and
 * from that entry on each `hash` is HMAC-SHA256 under that key over the same
 * text, instead of plain SHA-256. Entries before it stay as they were and
 * are checked as before. Someone holding only the database key can still
 * recompute the unkeyed prefix, but not a keyed entry: rewriting one, or
 * removing the switch-over and recomputing what follows as unkeyed, fails
 * verifyAuditChain().
 *
 * The keyed part can come in stretches, each keyed on the PC that wrote it
 * (07 §44.2, OD-86). After a restore from another PC, whose audit key isn't
 * here, start-up starts this PC's own stretch (startNewKeyedStretch()) and
 * passes the flag "the entries before my switch-over were keyed elsewhere"
 * to useAuditKey(). The check then verifies every link, the content of every
 * entry written before any key and of every entry in this PC's stretch, and
 * reports the entries between as keyed elsewhere instead of calling them
 * changed: their content was checked against the backup's audit head when
 * the backup was restored, and can't be checked again here.
 *
 * On a shared network folder several PCs write in turn, so their stretches
 * alternate (07 §58.3, §44.3, OD-108). There useAuditKey() is given the list
 * of this PC's own stretches (the ids of the switch-overs it recorded). Each
 * switch-over then starts a stretch, which runs to the entry before the next
 * one; the check verifies every link, the content of every entry written
 * before any key and of every entry in this PC's stretches, and reports each
 * other stretch with the PC its switch-over names ("written on PC-NAME;
 * checked there"). Limit: someone holding the database key can make an entry
 * of this PC's stretch read as another PC's switch-over, and the rest of that
 * stretch is then reported as written elsewhere rather than checked; that
 * shows, but is weaker than "changed" (as 07 §44.2 accepts for a restore).
 *
 * Values in fields named like secrets (password, passphrase, secret, token,
 * NI number, authentication code, recovery words, backup codes) are never
 * written; sealed `*_enc` values are recorded only as a short fingerprint,
 * so a change still shows without the value.
 */
import { createHash, createHmac } from 'node:crypto'
import type { AuditChainReason } from '@shared/contracts/aml'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'

export interface SystemActor {
  kind: 'system'
  /** Who to show: 'AETERNA CRM', 'Companies House check'. */
  name: string
}

export const SYSTEM_ACTOR: SystemActor = Object.freeze({ kind: 'system', name: 'AETERNA CRM' })

export interface ChangeRecord {
  /** What happened, as '<area>.<verb>': 'clients.update'. */
  action: string
  /** The kind of record: 'client', 'invoice'. */
  entity: string
  entityId?: string | number | null
  /** The client the record belongs to, so the client's history shows it. */
  clientId?: number | null
  /** A short sentence for the log: 'Changed the year end'. */
  summary?: string | null
  before?: unknown
  after?: unknown
}

/** The chain's starting value. */
export const GENESIS_HASH = createHash('sha256').update('aeterna-crm audit log v1').digest('hex')

interface AuditRow {
  id: number
  actor_kind: string
  actor_id: number | null
  actor_name: string
  action: string
  entity: string
  entity_id: string | null
  client_id: number | null
  summary: string | null
  before_json: string | null
  after_json: string | null
  prev_hash: string
  hash: string
  created_at: string
}

/** Field names whose values never go into the log (in any letter case, with or without underscores). */
const SECRET_KEY = /(password|passphrase|secret|token|nino|ni_?number|auth_?code|recovery_?words|backup_?codes)/i

function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || depth > 6) return value ?? null
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1))
  if (typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.endsWith('_enc') && typeof v === 'string' && v !== '') out[k] = `[sealed ${createHash('sha256').update(v).digest('hex').slice(0, 8)}]`
    else if (SECRET_KEY.test(k)) out[k] = v === null || v === undefined ? null : '[not recorded]'
    else out[k] = redact(v, depth + 1)
  }
  return out
}

/** Where the newest entry is kept, so the end of the chain can be checked too. */
export const AUDIT_HEAD_KEY = 'audit_head'

interface ChainHead {
  id: number
  hash: string
}

function readHead(db: Db): ChainHead | null {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(AUDIT_HEAD_KEY) as { value: string } | undefined
  if (!row) return null
  try {
    const v = JSON.parse(row.value) as Partial<ChainHead>
    return typeof v.id === 'number' && Number.isInteger(v.id) && typeof v.hash === 'string' && /^[0-9a-f]{64}$/.test(v.hash) ? { id: v.id, hash: v.hash } : null
  } catch {
    return null
  }
}

function writeHead(db: Db, head: ChainHead, at: string): void {
  writeMeta(db, AUDIT_HEAD_KEY, JSON.stringify(head), at)
}

function toJson(value: unknown): string | null {
  if (value === undefined) return null
  return JSON.stringify(redact(value))
}

/** The exact text the hash covers, in a fixed order. */
export function canonicalEntry(r: Omit<AuditRow, 'hash'>): string {
  return JSON.stringify([
    r.id,
    r.created_at,
    r.actor_kind,
    r.actor_id,
    r.actor_name,
    r.action,
    r.entity,
    r.entity_id,
    r.client_id,
    r.summary,
    r.before_json,
    r.after_json,
    r.prev_hash
  ])
}

export function entryHash(r: Omit<AuditRow, 'hash'>): string {
  return createHash('sha256').update(r.prev_hash).update('\n').update(canonicalEntry(r)).digest('hex')
}

/** A keyed entry's `hash`: HMAC-SHA256 under the audit key over the same text as entryHash(). */
export function entryMac(r: Omit<AuditRow, 'hash'>, key: Buffer): string {
  return createHmac('sha256', key).update(r.prev_hash).update('\n').update(canonicalEntry(r)).digest('hex')
}

/** The action of the entry from which the chain is keyed (it is the first keyed entry). */
export const AUDIT_KEYED_ACTION = 'audit.keyed'

/** Where the switch-over entry's id is kept, so a write needn't look for it. A cache only: the check never trusts it. */
export const AUDIT_KEYED_FROM_KEY = 'audit_keyed_from'

interface AuditKeyState {
  key: Buffer
  /** The switch-over entry's id as recorded outside the database, when known: a chain without it there was rewritten. */
  keyedFromId: number | null
  /** The keyed entries before this PC's switch-over were keyed on another PC (07 §44.2): only their links can be checked here. */
  keyedElsewhereBefore: boolean
  /** The switch-overs of this PC's own stretches, in order, when several PCs write the log in turn (07 §58.3); null: not so. */
  ownStretches: number[] | null
}

/** The PC a stretch's switch-over names in its `after` (P9.52a writes it): its identity id and computer name, as the lease names them. */
export interface StretchPc {
  pcId: string
  pc: string
}

/** A keyed stretch written on another PC, from its switch-over to the entry before the next; `pc` as its switch-over names it (null: none). */
export interface AuditStretch {
  from: number
  to: number
  pc: string | null
}

let auditKey: AuditKeyState | null = null

/**
 * Sets the audit MAC key that new entries are keyed with and the chain is
 * checked with (null: none on this PC). `keyedFromId` is the switch-over
 * entry's id when it was recorded outside the database (beside the sealed
 * key); with it, the switch-over is never recorded again elsewhere.
 *
 * `keyedElsewhereBefore` says the entries before this PC's switch-over were
 * keyed elsewhere: from the chain's first switch-over up to this PC's (the
 * one at `keyedFromId`, or without it the newest in the chain), entries are
 * checked by their links only. Unset, the chain is checked as one stretch.
 *
 * `ownStretches`, when given, is the list of this PC's own stretches (the
 * ids of the switch-overs it recorded) in a log several PCs write in turn
 * (07 §58.3): the check then takes each switch-over as the start of a
 * stretch, checks this PC's by their MAC and reports the others (see
 * verifyAuditChain()), and new entries go into the newest of this PC's
 * stretches; it takes the place of `keyedFromId` and the flag. Without it,
 * the check is as above.
 */
export function useAuditKey(key: Buffer | null, keyedFromId: number | null = null, keyedElsewhereBefore = false, ownStretches: readonly number[] | null = null): void {
  if (key !== null && key.length < 32) throw new Error('The audit key must be at least 32 bytes.')
  if (ownStretches !== null && !ownStretches.every((id) => Number.isInteger(id) && id > 0)) throw new Error('The audit log’s stretches are named by the ids of their switch-over entries.')
  const stretches = ownStretches === null ? null : [...new Set(ownStretches)].sort((a, b) => a - b)
  auditKey = key === null ? null : { key: Buffer.from(key), keyedFromId, keyedElsewhereBefore, ownStretches: stretches }
}

function isSwitchOver(r: Pick<AuditRow, 'action' | 'entity'>): boolean {
  return r.action === AUDIT_KEYED_ACTION && r.entity === 'audit_log'
}

/**
 * In a log keyed elsewhere before this PC's stretch: where this PC's stretch
 * starts, as recorded beside the key, or else the newest switch-over (null:
 * none). With the list of this PC's stretches, the newest of them.
 */
function ownSwitchOver(db: Db, state: AuditKeyState): number | null {
  if (state.ownStretches !== null) return state.ownStretches[state.ownStretches.length - 1] ?? null
  if (state.keyedFromId !== null) return state.keyedFromId
  const row = db.prepare("SELECT id FROM audit_log WHERE action = ? AND entity = 'audit_log' ORDER BY id DESC LIMIT 1").get(AUDIT_KEYED_ACTION) as { id: number } | undefined
  return row?.id ?? null
}

function findSwitchOver(db: Db): { id: number; cached: boolean } | null {
  const cached = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(AUDIT_KEYED_FROM_KEY) as { value: string } | undefined
  const cachedId = cached ? Number(cached.value) : NaN
  if (Number.isInteger(cachedId)) {
    const row = db.prepare('SELECT action, entity FROM audit_log WHERE id = ?').get(cachedId) as Pick<AuditRow, 'action' | 'entity'> | undefined
    if (row && isSwitchOver(row)) return { id: cachedId, cached: true }
  }
  const row = db.prepare("SELECT id FROM audit_log WHERE action = ? AND entity = 'audit_log' ORDER BY id LIMIT 1").get(AUDIT_KEYED_ACTION) as { id: number } | undefined
  return row ? { id: row.id, cached: false } : null
}

function writeMeta(db: Db, key: string, value: string, at: string): void {
  db.prepare(
    `INSERT INTO app_meta (key, value, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, at, at)
}

function isSystem(actor: Actor | SystemActor | null): actor is SystemActor | null {
  return actor === null || (actor as SystemActor).kind === 'system'
}

/** Adds one entry to the log and returns its id. Runs inside the caller's transaction (or its own). */
export function recordChange(db: Db, actor: Actor | SystemActor | null, change: ChangeRecord, now: Date = new Date()): number {
  const write = (): number => {
    if (auditKey) ensureSwitchOver(db, auditKey, now)
    return appendEntry(db, actor, change, now)
  }
  return db.inTransaction ? write() : db.transaction(write)()
}

/** Records the switch-over entry when the chain isn't keyed yet, and returns its id (null: none, and it mustn't be recorded here). */
function ensureSwitchOver(db: Db, state: AuditKeyState, now: Date): number | null {
  if (state.keyedElsewhereBefore || state.ownStretches !== null) return ensureOwnSwitchOver(db, state, now)
  const found = findSwitchOver(db)
  if (found !== null) {
    if (!found.cached) writeMeta(db, AUDIT_KEYED_FROM_KEY, String(found.id), now.toISOString())
    return found.id
  }
  // Recorded outside the database but missing from it: the chain was rewritten, and a fresh switch-over would hide that.
  if (state.keyedFromId !== null) return null
  return recordSwitchOver(db, 'The audit log is keyed from this entry on', now)
}

/**
 * As ensureSwitchOver(), for a log keyed elsewhere before this PC's stretch:
 * this PC's switch-over is the one it starts at. With the list of this PC's
 * stretches and none in it, nothing is recorded here: a stretch is started
 * only by startNewKeyedStretch(), in a transaction of its own, which adds it
 * to the list.
 */
function ensureOwnSwitchOver(db: Db, state: AuditKeyState, now: Date): number | null {
  const own = ownSwitchOver(db, state)
  if (own === null) return state.ownStretches !== null ? null : recordSwitchOver(db, 'The audit log is keyed from this entry on', now)
  const row = db.prepare('SELECT action, entity FROM audit_log WHERE id = ?').get(own) as Pick<AuditRow, 'action' | 'entity'> | undefined
  // Recorded outside the database but missing from it: the chain was rewritten, and a fresh switch-over would hide that.
  if (!row || !isSwitchOver(row)) return null
  const cached = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(AUDIT_KEYED_FROM_KEY) as { value: string } | undefined
  if (cached?.value !== String(own)) writeMeta(db, AUDIT_KEYED_FROM_KEY, String(own), now.toISOString())
  return own
}

function recordSwitchOver(db: Db, summary: string, now: Date, pc: StretchPc | null = null): number {
  const id = appendEntry(db, SYSTEM_ACTOR, { action: AUDIT_KEYED_ACTION, entity: 'audit_log', summary, ...(pc ? { after: { pcId: pc.pcId, pc: pc.pc } } : {}) }, now)
  writeMeta(db, AUDIT_KEYED_FROM_KEY, String(id), now.toISOString())
  return id
}

/**
 * Keys the chain from now on, once the audit key is set (start-up calls this
 * straight after useAuditKey()): records the switch-over entry if there is
 * none and returns its id, or null when there is no key or it mustn't be
 * recorded (see useAuditKey()).
 */
export function startKeyedChain(db: Db, now: Date = new Date()): number | null {
  const state = auditKey
  if (!state) return null
  const run = (): number | null => ensureSwitchOver(db, state, now)
  return db.inTransaction ? run() : db.transaction(run)()
}

/**
 * Starts this PC's own stretch of the chain (07 §44.2), for a log whose keyed
 * entries so far were keyed with another key (a restore from another PC):
 * records a switch-over entry even when the chain already holds one, and
 * from then on checks the entries before it by their links only, as
 * useAuditKey() with the flag does. Returns its id, which start-up keeps
 * beside the key with the flag (null: no audit key). It runs in a transaction
 * of its own and refuses to run inside another, which could undo the entry
 * after the next write and check were set to start from it.
 *
 * With the list of this PC's stretches (useAuditKey()), the new one is added
 * to it. `pc`, when given, is named in the entry's `after`, so the check on
 * another PC can say where the stretch was written (07 §58.3).
 */
export function startNewKeyedStretch(db: Db, now: Date = new Date(), pc: StretchPc | null = null): number | null {
  const state = auditKey
  if (!state) return null
  if (db.inTransaction) throw new Error('A new keyed stretch of the audit log is started in a transaction of its own.')
  const id = db.transaction(() => recordSwitchOver(db, 'The audit log is keyed on this PC from this entry on', now, pc))()
  auditKey = { ...state, keyedFromId: id, keyedElsewhereBefore: true, ownStretches: state.ownStretches === null ? null : [...state.ownStretches, id] }
  return id
}

function appendEntry(db: Db, actor: Actor | SystemActor | null, change: ChangeRecord, now: Date): number {
  const last = db.prepare('SELECT id, hash FROM audit_log ORDER BY id DESC LIMIT 1').get() as ChainHead | undefined
  // Chain from the recorded head, so a tail removed (or rows added) outside the app stays visible; never reuse an id.
  const head = readHead(db) ?? last ?? null
  const system = isSystem(actor)
  const row: Omit<AuditRow, 'hash'> = {
    id: Math.max(head?.id ?? 0, last?.id ?? 0) + 1,
    actor_kind: system ? 'system' : 'user',
    actor_id: system ? null : actor.id,
    actor_name: system ? (actor?.name ?? SYSTEM_ACTOR.name) : actor.name,
    action: change.action,
    entity: change.entity,
    entity_id: change.entityId === null || change.entityId === undefined ? null : String(change.entityId),
    client_id: change.clientId ?? null,
    summary: change.summary ?? null,
    before_json: toJson(change.before),
    after_json: toJson(change.after),
    prev_hash: head?.hash ?? GENESIS_HASH,
    created_at: now.toISOString()
  }
  const hash = auditKey ? entryMac(row, auditKey.key) : entryHash(row)
  db.prepare(
    `INSERT INTO audit_log (id, actor_kind, actor_id, actor_name, action, entity, entity_id, client_id, summary,
       before_json, after_json, prev_hash, hash, created_at)
     VALUES (@id, @actor_kind, @actor_id, @actor_name, @action, @entity, @entity_id, @client_id, @summary,
       @before_json, @after_json, @prev_hash, @hash, @created_at)`
  ).run({ ...row, hash })
  writeHead(db, { id: row.id, hash }, row.created_at)
  return row.id
}

/** The fields whose values differ between two versions of a record, with both values. */
export function changedFields(before: Record<string, unknown> | null | undefined, after: Record<string, unknown> | null | undefined): Record<string, { before: unknown; after: unknown }> {
  const out: Record<string, { before: unknown; after: unknown }> = {}
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])
  for (const k of keys) {
    const b = before?.[k] ?? null
    const a = after?.[k] ?? null
    if (JSON.stringify(b) !== JSON.stringify(a)) out[k] = { before: b, after: a }
  }
  return out
}

export type ChainCheck =
  | {
      ok: true
      entries: number
      /**
       * Present only when the entries before this PC's stretch were keyed
       * elsewhere (useAuditKey()'s flag) and some were: the first and last of
       * them. Their links were checked here, not their content.
       */
      keyedElsewhere?: { fromId: number; toId: number }
      /**
       * Present only with the list of this PC's stretches (useAuditKey()) and
       * when the log holds others: each keyed stretch written on another PC,
       * in order. Their links were checked here, not their content.
       */
      otherStretches?: AuditStretch[]
    }
  | {
      ok: false
      entries: number
      /** The first entry that doesn't fit the chain (for entries removed from the end, the first one missing). */
      firstBadId: number
      /**
       * changed          an entry's content no longer matches its hash (or, from the switch-over on, its MAC)
       * missing_before   entries before this one are gone
       * reordered        this entry doesn't follow the one before it
       * missing_at_end   the newest entries are gone
       * added_outside    entries after the newest the app wrote
       * unkeyed          the app holds the audit key but the chain's keyed part (the switch-over on) is gone or was replaced
       * key_unavailable  the chain is keyed from this entry on, and the audit key isn't on this PC to check it
       */
      reason: AuditChainReason
      message: string
    }

/**
 * Runs the chain from the first entry and names the first that was changed,
 * removed or inserted outside the app. Entries before the switch-over are
 * checked by their SHA-256 as before; the switch-over and every entry after
 * it by their MAC under the audit key. In a log keyed elsewhere before this
 * PC's stretch (useAuditKey()'s flag), the entries from the first switch-over
 * up to this PC's are checked by their links only, and reported.
 *
 * With the list of this PC's stretches (useAuditKey()), every switch-over
 * starts a stretch that runs to the entry before the next: entries before
 * the first are checked by their SHA-256, this PC's stretches by their MAC,
 * and every other stretch by its links only, and reported with the PC its
 * switch-over names. A listed id that isn't a switch-over in the chain reads
 * `unkeyed` there.
 *
 * An entry before any switch-over that carries this PC's MAC, while a
 * switch-over this PC recorded (the one at `keyedFromId`, or one of its
 * listed stretches) isn't in the database as its own, was written by this PC
 * after that switch-over was gone: a write records no fresh one then
 * (ensureSwitchOver()). The check reads that as `unkeyed` at the first
 * switch-over that is gone, not as that entry `changed`. With nothing it
 * recorded missing (an empty list of stretches, say), such an entry still
 * reads `changed`.
 */
export function verifyAuditChain(db: Db): ChainCheck {
  let expectedPrev = GENESIS_HASH
  let expectedId = 1
  let entries = 0
  let keyedFrom: number | null = null
  const state = auditKey
  const head = readHead(db)
  // This PC's stretches, when several PCs write the log in turn; the stretch the walk is in (null: before any switch-over) and the other PCs' stretches passed.
  const ownStretches = state?.ownStretches ? new Set(state.ownStretches) : null
  let stretch: { own: true } | { own: false; from: number; pc: string | null } | null = null
  const others: AuditStretch[] = []
  // Where this PC's stretch starts, when the entries before it were keyed elsewhere, and the first of those (null: none so far).
  const own = !ownStretches && state?.keyedElsewhereBefore ? ownSwitchOver(db, state) : null
  let elsewhereFrom: number | null = null
  for (const r of db.prepare('SELECT * FROM audit_log ORDER BY id').iterate() as IterableIterator<AuditRow>) {
    if (head && r.id > head.id) {
      return { ok: false, entries: entries + 1, firstBadId: r.id, reason: 'added_outside', message: `Audit entry ${r.id} was added outside the app, after the newest entry the app wrote.` }
    }
    entries += 1
    if (r.id !== expectedId) {
      return { ok: false, entries, firstBadId: r.id, reason: 'missing_before', message: `Entries ${expectedId} to ${r.id - 1} are missing from the audit log.` }
    }
    if (r.prev_hash !== expectedPrev) {
      return { ok: false, entries, firstBadId: r.id, reason: 'reordered', message: `Audit entry ${r.id} doesn’t follow the entry before it.` }
    }
    if (state && ownStretches) {
      // Several PCs' stretches: each switch-over starts one; this PC's are checked by their MAC, the others by their links only.
      if (isSwitchOver(r)) {
        if (stretch && !stretch.own) others.push({ from: stretch.from, to: r.id - 1, pc: stretch.pc })
        stretch = ownStretches.has(r.id) ? { own: true } : { own: false, from: r.id, pc: stretchPc(r) }
      } else if (ownStretches.has(r.id)) {
        return unkeyed(entries, r.id)
      }
      if (!stretch || stretch.own) {
        const { hash, ...rest } = r
        if (stretch) {
          if (entryMac(rest, state.key) !== hash) return changed(entries, r.id)
        } else if (entryHash(rest) !== hash) {
          return changedBeforeAnyKey(db, state, r, entries)
        }
      }
      expectedPrev = r.hash
      expectedId += 1
      continue
    }
    if (own !== null && r.id < own) {
      // Before this PC's stretch: entries written before any key by their SHA-256; from the first switch-over on, keyed on another PC, by their links only.
      if (elsewhereFrom === null && isSwitchOver(r)) elsewhereFrom = r.id
      if (elsewhereFrom === null) {
        const { hash, ...rest } = r
        if (entryHash(rest) !== hash) return changedBeforeAnyKey(db, state, r, entries)
      }
      expectedPrev = r.hash
      expectedId += 1
      continue
    }
    if (keyedFrom === null) {
      // The switch-over must be where it was recorded outside the database, when that is known.
      const expectedSwitchOver = own ?? state?.keyedFromId ?? null
      if (expectedSwitchOver !== null && r.id >= expectedSwitchOver && !(r.id === expectedSwitchOver && isSwitchOver(r))) return unkeyed(entries, expectedSwitchOver)
      if (isSwitchOver(r)) keyedFrom = r.id
    }
    const { hash, ...rest } = r
    if (keyedFrom !== null && !state) {
      return {
        ok: false,
        entries,
        firstBadId: r.id,
        reason: 'key_unavailable',
        message: `The audit log is keyed from entry ${r.id} on, and its key isn’t on this PC, so entries ${r.id} on can’t be checked here. The entries before them are as the app wrote them.`
      }
    }
    if (keyedFrom !== null && state) {
      if (entryMac(rest, state.key) !== hash) return changed(entries, r.id)
    } else if (entryHash(rest) !== hash) {
      return changedBeforeAnyKey(db, state, r, entries)
    }
    expectedPrev = hash
    expectedId += 1
  }
  if (head) {
    const lastId = expectedId - 1
    if (head.id > lastId) {
      return {
        ok: false,
        entries,
        firstBadId: lastId + 1,
        reason: 'missing_at_end',
        message: lastId + 1 === head.id ? `Audit entry ${head.id}, the newest, is missing from the audit log.` : `Entries ${lastId + 1} to ${head.id}, the newest, are missing from the audit log.`
      }
    }
    if (head.hash !== expectedPrev) return changed(entries, lastId)
  }
  if (ownStretches) {
    // A stretch of this PC's that the chain no longer reaches: its keyed part was cut off and the head rewritten.
    const gone = [...ownStretches].filter((id) => id >= expectedId).sort((a, b) => a - b)[0]
    if (gone !== undefined) return unkeyed(entries, gone)
    if (stretch && !stretch.own) others.push({ from: stretch.from, to: expectedId - 1, pc: stretch.pc })
    return others.length > 0 ? { ok: true, entries, otherStretches: others } : { ok: true, entries }
  }
  // The app holds the key, so it recorded a switch-over; a chain without one had its keyed part replaced.
  if (state && keyedFrom === null && (entries > 0 || state.keyedFromId !== null)) return unkeyed(entries, state.keyedFromId ?? expectedId)
  if (own !== null && elsewhereFrom !== null) return { ok: true, entries, keyedElsewhere: { fromId: elsewhereFrom, toId: own - 1 } }
  return { ok: true, entries }
}

/** The computer name a stretch's switch-over names in its `after` (null: none). */
function stretchPc(r: Pick<AuditRow, 'after_json'>): string | null {
  if (r.after_json === null) return null
  try {
    const v = JSON.parse(r.after_json) as { pc?: unknown } | null
    return v !== null && typeof v === 'object' && typeof v.pc === 'string' && v.pc.trim() !== '' ? v.pc : null
  } catch {
    return null
  }
}

function changed(entries: number, firstBadId: number): ChainCheck {
  return { ok: false, entries, firstBadId, reason: 'changed', message: `Audit entry ${firstBadId} was changed outside the app.` }
}

/**
 * What the check answers for an entry before any switch-over whose SHA-256
 * doesn't match. Such an entry reads `changed`, with one exception: when it
 * carries this PC's MAC and a switch-over this PC recorded isn't in the
 * database as its own, this PC wrote it after the chain's keyed part was cut
 * off before it (a write keys what it writes and records no fresh
 * switch-over then, see ensureSwitchOver()). The entry is as the app wrote
 * it; what is gone is the keyed part, so the answer is `unkeyed` at the first
 * switch-over missing.
 */
function changedBeforeAnyKey(db: Db, state: AuditKeyState | null, r: AuditRow, entries: number): ChainCheck {
  if (state) {
    const { hash, ...rest } = r
    const lost = entryMac(rest, state.key) === hash ? lostSwitchOver(db, state) : null
    if (lost !== null) return unkeyed(entries, lost)
  }
  return changed(entries, r.id)
}

/**
 * The first switch-over this PC recorded (its listed stretches from the
 * lowest id up, or the one at `keyedFromId`) that isn't in the database as
 * its own (null: none). The row at a recorded id lies after the entry the
 * walk stopped at, so nothing has checked it: only a switch-over under this
 * PC's key counts, never a row that merely has a switch-over's action (one
 * planted there, or another key's switch-over that took the id once the rows
 * and the head were cut back).
 */
function lostSwitchOver(db: Db, state: AuditKeyState): number | null {
  const recorded = state.ownStretches ?? (state.keyedFromId !== null ? [state.keyedFromId] : [])
  const at = db.prepare('SELECT * FROM audit_log WHERE id = ?')
  // From the lowest id up, as the end of the walk names a stretch gone: startNewKeyedStretch() adds to the list unsorted.
  for (const id of [...recorded].sort((a, b) => a - b)) {
    const row = at.get(id) as AuditRow | undefined
    if (!row || !isSwitchOver(row)) return id
    const { hash, ...rest } = row
    if (entryMac(rest, state.key) !== hash) return id
  }
  return null
}

function unkeyed(entries: number, firstBadId: number): ChainCheck {
  return {
    ok: false,
    entries,
    firstBadId,
    reason: 'unkeyed',
    message: `The audit log’s keyed entries, from entry ${firstBadId} on, are missing or were replaced outside the app.`
  }
}
