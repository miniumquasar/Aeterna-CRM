/**
 * The HMRC sync's store (07 §27.1 phase 1 and phase 2, §27.2 rows 1214 to
 * 1218 and 1223, §27.3, §28 "partial or malformed data" and "rules or parser
 * version changes"; OD-44; C10.7, P8.57).
 *
 *   phase 1     stageResponse() keeps one response exactly as HMRC sent it
 *               in `hmrc_snapshots`, `pending`, with its SHA-256 and the
 *               parser version that read it. A response with the content
 *               hash of the accepted snapshot for the same client, endpoint
 *               and request writes nothing (`unchanged`). The endpoint's
 *               hand-written parser reads it at once: a body it refuses
 *               (one obligation with no `due`, a list that is not a list,
 *               not JSON) is stored `rejected` with why, and the accepted
 *               snapshot before it is kept and stays the record.
 *   phase 2     acceptClientSnapshots() takes one client's results of one
 *               look, in one transaction: each pending (or held) snapshot
 *               becomes `accepted` and the accepted one before it
 *               `superseded`; the normalised rows are upserted with first
 *               seen and last seen (`vat_obligations`, `vat_liabilities`,
 *               `vat_payments`, `vat_penalties`, `vat_customer_info`). Each
 *               endpoint stands alone, so a liabilities failure never
 *               blocks obligations.
 *   removals    rows are never deleted. Obligations are read as a pair: the
 *               open ones (no window) and a window fetched in full. Only
 *               when both halves came back readable in the same look is the
 *               window *complete*, and then an obligation HMRC no longer
 *               lists, whose whole period lies inside that window, gets
 *               `gone_since`; one that comes back has it cleared. A missing
 *               or rejected half means no removals.
 *   the key     HMRC's period key goes to `vat_obligations.period_key` and
 *               nowhere else the store writes: nothing returned from here
 *               carries it. A `0000` obligation (transactions outside a
 *               period) is stored like any other; matching it to a deadline
 *               is the fact source's to refuse (§27.1 slots).
 *   upgrade     reparseStored() reads the stored accepted and held bodies
 *               again with the current parser, without calling HMRC, and
 *               upserts what they say.
 *   the start   discardUnfinished() drops the `pending` snapshots of looks
 *               that did not finish (no run, or a run no longer running);
 *               the sync service marks a stale run `interrupted` first.
 *   retention   per client, endpoint and request, the latest accepted, the
 *               latest held and the two before them are kept; older ones
 *               are deleted (OD-44). Pending snapshots are left to the start.
 *
 * Nothing here calls HMRC: the sync service (P8.58) makes the calls and
 * hands the bodies in. Only VAT (MTD) endpoints are read so far; Income Tax
 * joins with its own tables (1224 onwards).
 */
import { createHash } from 'node:crypto'
import { isCivilDate, type CivilDate } from '@shared/domain/dates'
import type { Db } from '../../../db/connection'
import type { HmrcEnvironment } from '../config'
import {
  INFORMATION_PATH,
  LIABILITIES_PATH,
  OBLIGATIONS_PATH,
  PAYMENTS_PATH,
  PENALTIES_PATH,
  readCustomerInfo,
  readLiability,
  readObligation,
  readPayment,
  readPenalties,
  VatAnswerError,
  type VatCustomerInfo,
  type VatLiability,
  type VatObligation,
  type VatPayment,
  type VatPenalties
} from '../apis/vat'

/** The version of the parsers below; a change to what any of them reads gets a new one, and the stored bodies are read again. */
export const PARSER_VERSION = 'vat-1.0/1'

/** The endpoints the store can read, by HMRC's path template. */
export const STORED_ENDPOINTS = [OBLIGATIONS_PATH, LIABILITIES_PATH, PAYMENTS_PATH, PENALTIES_PATH, INFORMATION_PATH] as const
export type StoredEndpoint = (typeof STORED_ENDPOINTS)[number]

export type HmrcService = 'MTD-VAT' | 'MTD-IT'

/** What an endpoint's parser makes of a body. */
export type Parsed =
  | { endpoint: typeof OBLIGATIONS_PATH; obligations: VatObligation[] }
  | { endpoint: typeof LIABILITIES_PATH; liabilities: VatLiability[] }
  | { endpoint: typeof PAYMENTS_PATH; payments: VatPayment[] }
  | { endpoint: typeof PENALTIES_PATH; penalties: VatPenalties }
  | { endpoint: typeof INFORMATION_PATH; info: VatCustomerInfo | null }

/** One response as the sync received it. */
export interface FetchedResponse {
  environment: HmrcEnvironment
  clientId: number
  service: HmrcService
  runId: number | null
  endpoint: StoredEndpoint
  /** The query as sent, without identifiers; undefined values are left out. */
  query?: Record<string, string | undefined>
  /** The date range asked for, when there is one. */
  window?: { from: CivilDate; to: CivilDate } | null
  /** The body exactly as HMRC sent it; `null` (the text) for HMRC's "nothing held". */
  body: string
}

/** What phase 1 made of one response. Never a period key. */
export type StageResult =
  | { outcome: 'pending'; snapshotId: number; endpoint: StoredEndpoint }
  | { outcome: 'unchanged'; snapshotId: number; endpoint: StoredEndpoint }
  | { outcome: 'rejected'; snapshotId: number; endpoint: StoredEndpoint; reason: string }

/** What phase 2 did for one client. Counts only: never a period key. */
export interface AcceptResult {
  accepted: number
  superseded: number
  obligations: { added: number; updated: number; gone: number; back: number }
  liabilities: { added: number; updated: number }
  payments: { added: number; updated: number }
  penalties: boolean
  info: boolean
  /** The obligations window fetched in full in this look, or null when the pair was not complete (nothing removed). */
  complete: { from: CivilDate; to: CivilDate } | null
}

export interface StoreOptions {
  /** The parser version to record; PARSER_VERSION unless a test plays an older one. */
  parserVersion?: string
}

interface SnapshotRow {
  id: number
  environment: HmrcEnvironment
  client_id: number
  service: HmrcService
  run_id: number | null
  endpoint: string
  request_key: string
  window_from: string | null
  window_to: string | null
  body: string
  content_hash: string
  parser_version: string
  state: 'pending' | 'accepted' | 'held' | 'rejected' | 'superseded'
  fetched_at: string
}

const isStored = (endpoint: string): endpoint is StoredEndpoint => (STORED_ENDPOINTS as readonly string[]).includes(endpoint)

/** The query as stored: keys in order, `k=v` joined by `&`, undefined left out; '' when there is none. */
export function requestKey(query: Record<string, string | undefined> = {}): string {
  return Object.keys(query)
    .filter((k) => query[k] !== undefined)
    .sort()
    .map((k) => `${k}=${query[k] as string}`)
    .join('&')
}

export const contentHash = (body: string): string => createHash('sha256').update(body, 'utf8').digest('hex')

const listIn = (doc: unknown, key: string): unknown[] => {
  if (doc === null) return []
  if (typeof doc !== 'object' || Array.isArray(doc)) throw new VatAnswerError('the answer is not an object')
  const v = (doc as Record<string, unknown>)[key]
  if (v === undefined) return []
  if (!Array.isArray(v)) throw new VatAnswerError(`the ${key} are not a list`)
  return v
}

/**
 * The hand-written parser for one endpoint. Throws (a VatAnswerError, or
 * "not JSON") on anything it cannot read in full: half an obligation list
 * would let the sync think a period had gone.
 */
export function parseBody(endpoint: StoredEndpoint, body: string): Parsed {
  let doc: unknown
  try {
    doc = JSON.parse(body)
  } catch {
    throw new VatAnswerError('the answer is not JSON')
  }
  switch (endpoint) {
    case OBLIGATIONS_PATH:
      return { endpoint, obligations: listIn(doc, 'obligations').map(readObligation) }
    case LIABILITIES_PATH:
      return { endpoint, liabilities: listIn(doc, 'liabilities').map(readLiability) }
    case PAYMENTS_PATH:
      return { endpoint, payments: listIn(doc, 'payments').map(readPayment) }
    case PENALTIES_PATH:
      if (doc !== null && (typeof doc !== 'object' || Array.isArray(doc))) throw new VatAnswerError('the penalties are not an object')
      return { endpoint, penalties: readPenalties(doc ?? {}) }
    case INFORMATION_PATH:
      if (doc !== null && (typeof doc !== 'object' || Array.isArray(doc))) throw new VatAnswerError('the customer information is not an object')
      return { endpoint, info: doc === null ? null : readCustomerInfo(doc) }
  }
}

const reasonOf = (err: unknown): string => {
  const m = err instanceof Error && err.message.trim() ? err.message.trim() : 'HMRC’s answer could not be read.'
  return m.length > 500 ? `${m.slice(0, 499)}…` : m
}

const accepted = (db: Db, r: { environment: string; clientId: number; endpoint: string; requestKey: string }): SnapshotRow | undefined =>
  db
    .prepare(`SELECT * FROM hmrc_snapshots WHERE client_id = ? AND environment = ? AND endpoint = ? AND request_key = ? AND state = 'accepted'`)
    .get(r.clientId, r.environment, r.endpoint, r.requestKey) as SnapshotRow | undefined

/**
 * Phase 1: keeps one response. Unchanged (the accepted snapshot's content
 * hash) writes nothing; one the parser refuses is kept `rejected`; anything
 * else is `pending` until phase 2.
 */
export function stageResponse(db: Db, r: FetchedResponse, now: Date, o: StoreOptions = {}): StageResult {
  if (!isStored(r.endpoint)) throw new Error('The HMRC sync store does not read this endpoint.')
  const window = r.window ?? null
  if (window !== null && (!isCivilDate(window.from) || !isCivilDate(window.to) || window.from > window.to)) throw new Error('A window is two real dates in order.')
  const key = requestKey(r.query)
  const hash = contentHash(r.body)
  const parserVersion = o.parserVersion ?? PARSER_VERSION
  const at = now.toISOString()

  const before = accepted(db, { environment: r.environment, clientId: r.clientId, endpoint: r.endpoint, requestKey: key })
  if (before !== undefined && before.content_hash === hash && before.window_from === (window?.from ?? null) && before.window_to === (window?.to ?? null)) {
    return { outcome: 'unchanged', snapshotId: before.id, endpoint: r.endpoint }
  }

  let reason: string | null = null
  try {
    parseBody(r.endpoint, r.body)
  } catch (err) {
    reason = reasonOf(err)
  }
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO hmrc_snapshots (environment, client_id, service, run_id, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, reject_reason, fetched_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      r.environment,
      r.clientId,
      r.service,
      r.runId,
      r.endpoint,
      key,
      window?.from ?? null,
      window?.to ?? null,
      r.body,
      hash,
      parserVersion,
      reason === null ? 'pending' : 'rejected',
      reason,
      at,
      reason === null ? null : at
    )
  const snapshotId = Number(lastInsertRowid)
  if (reason !== null) {
    prune(db, { environment: r.environment, clientId: r.clientId, endpoint: r.endpoint, requestKey: key })
    return { outcome: 'rejected', snapshotId, endpoint: r.endpoint, reason }
  }
  return { outcome: 'pending', snapshotId, endpoint: r.endpoint }
}

/** Phase 2 for a client the breaker holds: its pending snapshots wait, `held`, for a partner. */
export function holdSnapshots(db: Db, snapshotIds: readonly number[], now: Date): number {
  const hold = db.prepare(`UPDATE hmrc_snapshots SET state = 'held', decided_at = ? WHERE id = ? AND state = 'pending'`)
  let n = 0
  db.transaction(() => {
    for (const id of snapshotIds) n += hold.run(now.toISOString(), id).changes
  })()
  return n
}

const snapshot = (db: Db, id: number): SnapshotRow | undefined => db.prepare('SELECT * FROM hmrc_snapshots WHERE id = ?').get(id) as SnapshotRow | undefined

interface Readable {
  row: SnapshotRow
  parsed: Parsed
}

/**
 * Phase 2: accepts one client's results of one look, in one transaction,
 * and upserts the normalised rows. Results of other clients, rejected
 * results and snapshots no longer pending, held or accepted are passed over.
 */
export function acceptClientSnapshots(
  db: Db,
  input: { environment: HmrcEnvironment; clientId: number; results: readonly StageResult[]; now: Date }
): AcceptResult {
  const out: AcceptResult = {
    accepted: 0,
    superseded: 0,
    obligations: { added: 0, updated: 0, gone: 0, back: 0 },
    liabilities: { added: 0, updated: 0 },
    payments: { added: 0, updated: 0 },
    penalties: false,
    info: false,
    complete: null
  }
  const at = input.now.toISOString()
  db.transaction(() => {
    const fresh: Readable[] = []
    const current: Readable[] = []
    for (const res of input.results) {
      if (res.outcome === 'rejected') continue
      const row = snapshot(db, res.snapshotId)
      if (row === undefined || row.client_id !== input.clientId || row.environment !== input.environment || !isStored(row.endpoint)) continue
      const want = res.outcome === 'unchanged' ? ['accepted'] : ['pending', 'held']
      if (!want.includes(row.state)) continue
      let parsed: Parsed
      try {
        parsed = parseBody(row.endpoint, row.body)
      } catch (err) {
        if (row.state !== 'accepted') db.prepare(`UPDATE hmrc_snapshots SET state = 'rejected', reject_reason = ?, decided_at = ? WHERE id = ?`).run(reasonOf(err), at, row.id)
        continue
      }
      ;(row.state === 'accepted' ? current : fresh).push({ row, parsed })
    }
    if (fresh.length === 0) return

    const supersede = db.prepare(
      `UPDATE hmrc_snapshots SET state = 'superseded', decided_at = ? WHERE client_id = ? AND environment = ? AND endpoint = ? AND request_key = ? AND state = 'accepted' AND id <> ?`
    )
    const accept = db.prepare(`UPDATE hmrc_snapshots SET state = 'accepted', decided_at = ? WHERE id = ?`)
    for (const f of fresh) {
      out.superseded += supersede.run(at, f.row.client_id, f.row.environment, f.row.endpoint, f.row.request_key, f.row.id).changes
      accept.run(f.row.fetched_at > at ? f.row.fetched_at : at, f.row.id)
      out.accepted++
      upsert(db, f, out)
    }

    // Removals: only on the complete pair (open, and a window fetched in full) of this look.
    const halves = [...fresh, ...current].filter((x) => x.row.endpoint === OBLIGATIONS_PATH)
    const open = halves.find((x) => x.row.window_from === null)
    const windowed = halves.find((x) => x.row.window_from !== null)
    if (open !== undefined && windowed !== undefined && (fresh.includes(open) || fresh.includes(windowed))) {
      const from = windowed.row.window_from as CivilDate
      const to = windowed.row.window_to as CivilDate
      out.complete = { from, to }
      const listed = new Set<string>()
      for (const h of [open, windowed]) if (h.parsed.endpoint === OBLIGATIONS_PATH) for (const ob of h.parsed.obligations) listed.add(ob.periodKey)
      const inside = db
        .prepare(`SELECT id, period_key FROM vat_obligations WHERE client_id = ? AND environment = ? AND gone_since IS NULL AND period_start >= ? AND period_end <= ?`)
        .all(input.clientId, input.environment, from, to) as Array<{ id: number; period_key: string }>
      const gone = db.prepare('UPDATE vat_obligations SET gone_since = max(last_seen_at, ?) WHERE id = ?')
      for (const row of inside) if (!listed.has(row.period_key)) out.obligations.gone += gone.run(at, row.id).changes
    }

    for (const f of fresh) prune(db, { environment: f.row.environment, clientId: f.row.client_id, endpoint: f.row.endpoint, requestKey: f.row.request_key })
  })()
  return out
}

/** Upserts the normalised rows one readable snapshot says, seen at its fetch time. */
function upsert(db: Db, s: Readable, out: AcceptResult): void {
  const { row, parsed } = s
  const seen = row.fetched_at
  const env = row.environment
  const client = row.client_id
  switch (parsed.endpoint) {
    case OBLIGATIONS_PATH: {
      const find = db.prepare('SELECT id, gone_since FROM vat_obligations WHERE client_id = ? AND environment = ? AND period_key = ?')
      const update = db.prepare(
        `UPDATE vat_obligations SET period_start = ?, period_end = ?, due_date = ?, status = ?, received_on = ?, last_seen_at = max(last_seen_at, ?), gone_since = NULL WHERE id = ?`
      )
      const insert = db.prepare(
        `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const ob of parsed.obligations) {
        const received = ob.status === 'fulfilled' ? ob.received : null
        const had = find.get(client, env, ob.periodKey) as { id: number; gone_since: string | null } | undefined
        if (had === undefined) {
          insert.run(env, client, ob.start, ob.end, ob.due, ob.status, received, ob.periodKey, seen, seen)
          out.obligations.added++
        } else {
          update.run(ob.start, ob.end, ob.due, ob.status, received, seen, had.id)
          out.obligations.updated++
          if (had.gone_since !== null) out.obligations.back++
        }
      }
      return
    }
    case LIABILITIES_PATH: {
      const existing = db
        .prepare('SELECT id, period_start, period_end, charge_type, due_date FROM vat_liabilities WHERE client_id = ? AND environment = ? ORDER BY id')
        .all(client, env) as Array<{ id: number; period_start: string | null; period_end: string | null; charge_type: string; due_date: string | null }>
      const used = new Set<number>()
      const update = db.prepare('UPDATE vat_liabilities SET original_pence = ?, outstanding_pence = ?, last_seen_at = max(last_seen_at, ?) WHERE id = ?')
      const insert = db.prepare(
        `INSERT INTO vat_liabilities (environment, client_id, period_start, period_end, charge_type, original_pence, outstanding_pence, due_date, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const l of parsed.liabilities) {
        const match = existing.find((e) => !used.has(e.id) && e.period_start === l.periodStart && e.period_end === l.periodEnd && e.charge_type === l.chargeType && e.due_date === l.due)
        if (match === undefined) {
          insert.run(env, client, l.periodStart, l.periodEnd, l.chargeType, l.originalPence, l.outstandingPence, l.due, seen, seen)
          out.liabilities.added++
        } else {
          used.add(match.id)
          update.run(l.originalPence, l.outstandingPence, seen, match.id)
          out.liabilities.updated++
        }
      }
      return
    }
    case PAYMENTS_PATH: {
      const existing = db.prepare('SELECT id, amount_pence, received_on FROM vat_payments WHERE client_id = ? AND environment = ? ORDER BY id').all(client, env) as Array<{
        id: number
        amount_pence: number
        received_on: string | null
      }>
      const used = new Set<number>()
      const update = db.prepare('UPDATE vat_payments SET last_seen_at = max(last_seen_at, ?) WHERE id = ?')
      const insert = db.prepare('INSERT INTO vat_payments (environment, client_id, amount_pence, received_on, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
      for (const p of parsed.payments) {
        const match = existing.find((e) => !used.has(e.id) && e.amount_pence === p.amountPence && e.received_on === p.received)
        if (match === undefined) {
          insert.run(env, client, p.amountPence, p.received, seen, seen)
          out.payments.added++
        } else {
          used.add(match.id)
          update.run(seen, match.id)
          out.payments.updated++
        }
      }
      return
    }
    case PENALTIES_PATH: {
      const p = parsed.penalties
      db.prepare(
        `INSERT INTO vat_penalties (environment, client_id, active_points, inactive_points, threshold, charges_pence, lpp_posted_pence, lpp_estimated_pence, details, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (client_id, environment) DO UPDATE SET active_points = excluded.active_points, inactive_points = excluded.inactive_points, threshold = excluded.threshold,
           charges_pence = excluded.charges_pence, lpp_posted_pence = excluded.lpp_posted_pence, lpp_estimated_pence = excluded.lpp_estimated_pence, details = excluded.details,
           last_seen_at = max(vat_penalties.last_seen_at, excluded.last_seen_at)`
      ).run(env, client, p.activePoints, p.inactivePoints, p.threshold, p.chargesPence, p.lppPostedPence, p.lppEstimatedPence, JSON.stringify(p.details), seen, seen)
      out.penalties = true
      return
    }
    case INFORMATION_PATH: {
      const i = parsed.info
      if (i === null) return
      db.prepare(
        `INSERT INTO vat_customer_info (environment, client_id, effective_registration_date, frs_category, frs_start_date, business_name, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (client_id, environment) DO UPDATE SET effective_registration_date = excluded.effective_registration_date, frs_category = excluded.frs_category,
           frs_start_date = excluded.frs_start_date, business_name = excluded.business_name, last_seen_at = max(vat_customer_info.last_seen_at, excluded.last_seen_at)`
      ).run(env, client, i.effectiveRegistrationDate, i.frsCategory, i.frsStartDate, i.businessName, seen, seen)
      out.info = true
      return
    }
  }
}

/**
 * After a parser upgrade: the accepted and held snapshots read by another
 * parser version are parsed again from their stored bodies, without calling
 * HMRC, and the accepted ones' rows upserted. A body the new parser refuses
 * keeps its old version and is reported, so the record it made stays.
 */
export function reparseStored(db: Db, environment: HmrcEnvironment, o: StoreOptions = {}): { reparsed: number; refused: number[] } {
  const version = o.parserVersion ?? PARSER_VERSION
  const result = { reparsed: 0, refused: [] as number[] }
  const scratch: AcceptResult = {
    accepted: 0,
    superseded: 0,
    obligations: { added: 0, updated: 0, gone: 0, back: 0 },
    liabilities: { added: 0, updated: 0 },
    payments: { added: 0, updated: 0 },
    penalties: false,
    info: false,
    complete: null
  }
  db.transaction(() => {
    const rows = db
      .prepare(`SELECT * FROM hmrc_snapshots WHERE environment = ? AND state IN ('accepted', 'held') AND parser_version <> ? ORDER BY id`)
      .all(environment, version) as SnapshotRow[]
    const mark = db.prepare('UPDATE hmrc_snapshots SET parser_version = ? WHERE id = ?')
    for (const row of rows) {
      if (!isStored(row.endpoint)) continue
      let parsed: Parsed
      try {
        parsed = parseBody(row.endpoint, row.body)
      } catch {
        result.refused.push(row.id)
        continue
      }
      if (row.state === 'accepted') upsert(db, { row, parsed }, scratch)
      mark.run(version, row.id)
      result.reparsed++
    }
  })()
  return result
}

/** At the start: the pending snapshots of looks that did not finish (no run, or a run that is no longer running) are discarded. */
export function discardUnfinished(db: Db): number {
  return db
    .prepare(
      `DELETE FROM hmrc_snapshots WHERE state = 'pending' AND (run_id IS NULL OR run_id NOT IN (SELECT id FROM hmrc_sync_runs WHERE outcome = 'running'))`
    )
    .run().changes
}

/** Retention (OD-44): per client, endpoint and request, the latest accepted, the latest held and the two before them; pending ones are left. */
export function prune(db: Db, k: { environment: string; clientId: number; endpoint: string; requestKey: string }): number {
  const rows = db
    .prepare(`SELECT id, state FROM hmrc_snapshots WHERE client_id = ? AND environment = ? AND endpoint = ? AND request_key = ? AND state <> 'pending' ORDER BY id DESC`)
    .all(k.clientId, k.environment, k.endpoint, k.requestKey) as Array<{ id: number; state: string }>
  const keep = new Set<number>()
  const latestAccepted = rows.find((r) => r.state === 'accepted')
  const latestHeld = rows.find((r) => r.state === 'held')
  if (latestAccepted) keep.add(latestAccepted.id)
  if (latestHeld) keep.add(latestHeld.id)
  for (const r of rows.filter((x) => !keep.has(x.id)).slice(0, 2)) keep.add(r.id)
  const del = db.prepare('DELETE FROM hmrc_snapshots WHERE id = ?')
  let n = 0
  for (const r of rows) if (!keep.has(r.id)) n += del.run(r.id).changes
  return n
}
