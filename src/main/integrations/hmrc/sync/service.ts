/**
 * The HMRC sync service: one look (07 §27.1 the two phases and the circuit
 * breaker, §27.5 when it runs and how fast, §28 network loss, the app
 * quitting, clock skew, two PCs, a busy database, the licence turning
 * read-only, a mass change; §29.1 the health gate; OD-42, OD-43, OD-44,
 * OD-66; C10.8, P8.58).
 *
 *   refused     nothing starts while the licence is read-only, without the
 *               lease on a shared folder, while the HMRC connection needs
 *               reconnecting, when another look of the environment is
 *               running, or when the database health gate fails ("The
 *               database check failed: …", partners told).
 *   due         a client with an authorised VAT relationship on a connected
 *               account is due when its last good sync is over four hours
 *               old (over an hour at the first look after start; OD-66), or
 *               never happened, or a trigger names it. Order: an open VAT
 *               return due within 14 days, or an obligation past due at
 *               HMRC; then a return filed here that HMRC still shows open;
 *               then never synced; then the oldest last good sync.
 *   limits      a look stops at 600 calls or 60 minutes and the rest stays
 *               due; at most 8 calls per client per London day, the first
 *               connection's history (`backfill`) apart. Background calls
 *               are paced one every 1.1 s, on top of the shared bucket
 *               (http/limiter.ts), which keeps a token for a person.
 *   phase 1     per due client, all its calls, then one short transaction
 *               that stores its responses as pending snapshots (store.ts).
 *               Nothing else is written but the data issue of an
 *               answer that can't be read, and nothing is applied.
 *   breaker     every staged client's plan is worked out in a transaction
 *               that is rolled back (dryRun): the destructive steps (close,
 *               supersede, remove, rekey, a due date moved later by more
 *               than 7 days, and steps the per-client breaker held) are
 *               totalled. Over 100, or over 20% of the open rows of the
 *               synced kinds, holds the run: the snapshots become `held`
 *               and nothing changes for anyone.
 *   phase 2     per client not held, one short transaction: accept its
 *               snapshots, upsert the normalised rows,
 *               regenerateDeadlines(db, clientId, { actor: HMRC_ACTOR, now,
 *               trigger: 'sync' }), notifyVatPrompts(), notifyStillOpen()
 *               (the rows HMRC still shows open, P8.61a), write its result
 *               row. No transaction is held across an `await`.
 *   ledger      the run row is written at the start, its heartbeat every
 *               30 s, and it is finished in `finally`; a stale run is marked
 *               interrupted at the next start, and pending snapshots of
 *               unfinished looks are discarded (ledger.ts, store.ts).
 *   stops       the lease (a shared folder) is re-read before every call
 *               (so before every token refresh) and every phase 2
 *               transaction; a mismatch, or Electron's powerMonitor
 *               *resume*, drops the in-memory token, cancels the call in
 *               flight and stops the look as `interrupted`, writing nothing
 *               more. The licence turning read-only lets the call in flight
 *               finish (its rotated token and API-log row are the HTTP
 *               client's) and stops the look as *stopped (read-only)*, with
 *               no snapshot or deadline changed. A network loss stops phase
 *               1; the clients already fetched are still applied, and the
 *               rest stay due, so the next look resumes where this one
 *               stopped. `SQLITE_BUSY` puts the client off to the next look.
 *   the clock   HMRC's `Date` more than 5 minutes from this computer's
 *               warns; more than 24 hours refuses, and nothing is applied.
 *   unreadable  an answer the parser refuses is stored `rejected` and the
 *               last good one is still used; in the transaction that stores
 *               it, the client gets one data issue per endpoint
 *               (`hmrc-sync:<clientId>:rejected:<endpoint>`, §28 *Partial or
 *               malformed data*; P8.58b), resolved in phase 2 when an answer
 *               for that endpoint is accepted again.
 *
 * The schedule (the hourly job, after-filing checks, the catch-up at
 * start, which clients get their history) is schedule.ts's (P8.60, P8.60b);
 * a `backfill` look reads only the first connection's history windows
 * (historyCalls), outside the 8 calls a client a day; the fact source that hands accepted
 * obligations to the deadline rules is facts.ts's (P8.59).
 *
 *   shadow      while `hmrc.feedsDeadlines` is `off` (07 §29.4, OD-42,
 *               P8.63), phase 2 still accepts the snapshots and works the
 *               deadlines out without HMRC (what applies), then, in a
 *               savepoint rolled back, works them out again as if HMRC fed
 *               the client (shadowPlan()) and stores the difference as the
 *               client's result, outcome `shadow`: every insert, close,
 *               supersede, remove, rekey and due-date move HMRC would make.
 *               The counts are what applied, so the run's totals still add
 *               up; the run itself ends `completed`, since the look did
 *               everything it set out to. A client HMRC would not feed even
 *               at `all` (its identity unconfirmed, a shared VRN, a refused
 *               relationship) is recorded as before. The first connection's
 *               history (`backfill`) is not a shadow look: the next look
 *               plans from every accepted obligation, history included. The
 *               ledger, the *explained* marks, the sign-off and the held
 *               changes are shadow.ts's.
 */
import type { SystemActor } from '../../../access/audit'
import { raiseIssue, resolveIssue } from '../../../access/issues'
import { notify } from '../../../access/notify'
import { isBusyError, type Db } from '../../../db/connection'
import { appliedMigrations } from '../../../db/migrate'
import { MIGRATIONS } from '../../../db/migrations'
import { addDays, daysBetween, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { vrnForMtd } from '@shared/domain/hmrc/identifiers'
import { readLease, LEASE_REFRESH_MS, type DataLease, type LeaseHolder } from '../../../app/lease'
import { setSetting } from '../../../db/settings'
import { regenerateDeadlines } from '../../../records/compliance'
import { INFORMATION_PATH, LIABILITIES_PATH, OBLIGATIONS_PATH, PAYMENTS_PATH, PENALTIES_PATH, type VatApiClient } from '../apis/vat'
import type { HmrcEnvironment } from '../config'
import { HmrcCallError } from '../http/client'
import { historicOpenDeadlines, notifyStillOpen, notifyVatPrompts } from '../notices'
import { GROUP } from '../settings'
import { FACT_KEYS, feedsDeadlines, hmrcDeadlineFacts } from './facts'
import {
  HEARTBEAT_MS,
  beat,
  callsToday,
  closeRun,
  lastGoodSyncs,
  noSteps,
  noTotals,
  openRun,
  writeClientResult,
  type DiffEntry,
  type RunOutcome,
  type RunTotals,
  type StepCounts,
  type StopReason,
  type SyncTrigger
} from './ledger'
import { acceptClientSnapshots, discardUnfinished, holdSnapshots, parseBody, stageResponse, type StageResult, type StoredEndpoint } from './store'

/** Who the sync's changes are made by, in the audit log and on deadlines. */
export const HMRC_ACTOR: SystemActor = Object.freeze({
  kind: 'system',
  name: 'HMRC'
})

/** A client is due again when its last good sync is older than this (OD-66). */
export const DUE_AFTER_MS = 4 * 3_600_000
/** …or older than this at the first look after start (OD-66). */
export const DUE_AFTER_START_MS = 3_600_000
/** An open VAT return due within this many days puts the client first. */
export const SOON_DAYS = 14
/** A look stops at this many calls… */
export const LOOK_MAX_CALLS = 600
/** …or after this long; the rest stays due. */
export const LOOK_MAX_MS = 60 * 60_000
/** Calls per client per London day, the first connection's history apart. */
export const CLIENT_DAY_CALLS = 8
/** Background pacing: one request every 1.1 s. */
export const PACE_MS = 1_100
/** HMRC's clock this far from ours warns… */
export const SKEW_WARN_MS = 5 * 60_000
/** …and this far refuses. */
export const SKEW_REFUSE_MS = 24 * 3_600_000
/** More throttled calls than this in one look stop it (§28). */
export const THROTTLE_STOP = 20
/** This many clients failing with a server error stop phase 1 (§28). */
export const ERROR_CLIENTS_STOP = 5
/** The run breaker: more destructive steps than this hold the look… */
export const RUN_MAX_STEPS = 100
/** …or more than this share of the open rows of the synced kinds. */
export const RUN_MAX_SHARE = 0.2
/** A due date moved later by more than this many days is destructive. */
export const LATER_DAYS = 7
/** Liabilities and payments are read daily while an obligation fell due within this many days. */
export const RECENT_DUE_DAYS = 45
/** A weekly read is made again after this long. */
export const WEEK_MS = 7 * 86_400_000
/**
 * The lease's heartbeat must be younger than this. The lease is refreshed
 * every minute (lease.ts), so "under 60 seconds" (§27.5) is read as one
 * refresh period with one missed tick's grace.
 */
export const LEASE_CHECK_MS = 2 * LEASE_REFRESH_MS
/** The kinds of deadline the VAT feed syncs (the breaker's "synced kinds"). */
export const SYNCED_KINDS: ReadonlySet<string> = new Set(['vat_return'])

export const READ_ONLY_MESSAGE = 'The licence is read-only, so nothing is fetched from HMRC.'
export const LEASE_MESSAGE = 'This PC no longer holds the data folder’s lease, so it does not sync with HMRC.'
export const RECONNECT_MESSAGE = 'Reconnect to HMRC before syncing.'
export const NOT_CONNECTED_MESSAGE = 'No HMRC agent services account is connected.'
export const BUSY_MESSAGE = 'Another look at HMRC is already running for this database.'
export const CLOCK_MESSAGE = 'This computer’s clock is more than a day away from HMRC’s, so nothing was synced. Correct the clock and try again.'
export const CLOCK_WARNING = 'This computer’s clock is more than 5 minutes away from HMRC’s.'
export const HEALTH_KIND = 'hmrc.syncHealth'

// ── Fetching ────────────────────────────────────────────────────────────────

/** One GET the sync makes. */
export interface SyncRequest {
  environment: HmrcEnvironment
  connectionId: number
  vrn: string
  clientId: number
  runId: number
  endpoint: StoredEndpoint
  /** The query as sent. */
  query: Record<string, string | undefined>
  signal: AbortSignal
}

/** HMRC's answer: the body as text (`null` for "nothing held"), and its `Date` header when known. */
export interface SyncResponse {
  body: string
  date?: string | null
}

export type SyncFetch = (r: SyncRequest) => Promise<SyncResponse>

/** The sync's fetch through the HTTP client (a batch call, logged, paced by the shared bucket); HMRC's `Date` header is passed on for the look's clock check. */
export function hmrcSyncFetch(client: VatApiClient): SyncFetch {
  return async (r) => {
    const res = await client.call({
      api: 'vat',
      method: 'GET',
      path: r.endpoint,
      params: { vrn: r.vrn },
      query: r.query,
      connectionId: r.connectionId,
      kind: 'batch',
      userId: null,
      clientId: r.clientId,
      runId: r.runId,
      signal: r.signal
    })
    return {
      body: res.nothingHeld || res.body === null ? 'null' : JSON.stringify(res.body),
      date: res.date ?? null
    }
  }
}

// ── The health gate (§29.1) ─────────────────────────────────────────────────

/** Null when the database passes; otherwise what failed, in words. */
export function databaseHealth(db: Db, o: { journal?: 'wal' | 'delete'; migrations?: readonly string[] } = {}): string | null {
  const quick = String(db.pragma('quick_check', { simple: true }))
  if (quick !== 'ok') return `quick_check reported “${quick.slice(0, 200)}”.`
  const broken = db.pragma('foreign_key_check') as unknown[]
  if (broken.length > 0) return `foreign_key_check found ${broken.length} broken ${broken.length === 1 ? 'reference' : 'references'}.`
  const shipped = o.migrations ?? MIGRATIONS.map((m) => m.id)
  const applied = appliedMigrations(db)
  const unknown = applied.filter((id) => !shipped.includes(id))
  const missing = shipped.filter((id) => !applied.includes(id))
  if (unknown.length > 0) return `the database has migrations this app does not ship (${unknown.slice(0, 3).join(', ')}).`
  if (missing.length > 0) return `the database is missing migrations (${missing.slice(0, 3).join(', ')}).`
  if (o.journal) {
    const mode = String(db.pragma('journal_mode', { simple: true })).toLowerCase()
    if (mode !== o.journal) return `the journal mode is ${mode}, not ${o.journal}.`
  }
  return null
}

// ── The lease (§27.5, OD-43) ────────────────────────────────────────────────

/** A check that the data folder's lease is still this PC's, with a fresh heartbeat, as taken at start-up. */
export function leaseGuard(root: string, held: DataLease, self: LeaseHolder, now: () => Date = () => new Date()): () => boolean {
  return () => {
    try {
      const at = now()
      const r = readLease(root, self, at)
      return r.state === 'own' && r.lease !== null && r.lease.since === held.since && Math.abs(at.getTime() - Date.parse(r.lease.heartbeat)) < LEASE_CHECK_MS
    } catch {
      return false
    }
  }
}

// ── Who is due, and in what order ───────────────────────────────────────────

export interface DueClient {
  clientId: number
  connectionId: number
  vrn: string
  lastGood: string | null
  /** 0: due soon or past due at HMRC; 1: filed, waiting for HMRC; 2: never synced; 3: the rest. */
  rank: 0 | 1 | 2 | 3
}

export interface DueOptions {
  /** The first look after start: an hour, not four. */
  firstLook?: boolean
  /** Clients a trigger has made due, whatever their last sync. */
  due?: readonly number[]
  /** Only these clients (a person's *Refresh from HMRC*). */
  only?: readonly number[]
}

/** The clients due in this look, in the order they are taken. */
export function dueClients(db: Db, environment: HmrcEnvironment, now: Date, o: DueOptions = {}): DueClient[] {
  const rows = db
    .prepare(
      `SELECT r.client_id AS clientId, r.connection_id AS connectionId, c.vat_number AS vatNumber
       FROM hmrc_relationships r JOIN hmrc_connections k ON k.id = r.connection_id JOIN clients c ON c.id = r.client_id
       WHERE r.environment = ? AND r.service = 'MTD-VAT' AND r.state = 'ok' AND k.status = 'connected' AND k.environment = r.environment
       ORDER BY r.client_id, r.id`
    )
    .all(environment) as Array<{
    clientId: number
    connectionId: number
    vatNumber: string | null
  }>
  const today = todayInLondon(now)
  const soonest = addDays(today, SOON_DAYS)
  const soon = new Set(
    (
      db
        .prepare(
          `SELECT client_id AS id FROM deadlines WHERE kind = 'vat_return' AND status = 'open' AND due_date <= ?
           UNION SELECT client_id FROM vat_obligations WHERE environment = ? AND status = 'open' AND gone_since IS NULL AND due_date < ?`
        )
        .all(soonest, environment, today) as Array<{ id: number }>
    ).map((r) => r.id)
  )
  const waiting = new Set(
    (
      db
        .prepare(
          `SELECT DISTINCT d.client_id AS id FROM deadlines d JOIN vat_obligations o ON o.client_id = d.client_id AND o.period_end = d.period_end
           WHERE d.kind = 'vat_return' AND d.status = 'filed' AND o.environment = ? AND o.status = 'open' AND o.gone_since IS NULL`
        )
        .all(environment) as Array<{ id: number }>
    ).map((r) => r.id)
  )
  const good = lastGoodSyncs(db, environment, 'MTD-VAT')
  const forced = new Set(o.due ?? [])
  const only = o.only ? new Set(o.only) : null
  const threshold = now.getTime() - (o.firstLook ? DUE_AFTER_START_MS : DUE_AFTER_MS)
  const seen = new Set<number>()
  const out: DueClient[] = []
  for (const r of rows) {
    if (seen.has(r.clientId)) continue
    seen.add(r.clientId)
    if (only && !only.has(r.clientId)) continue
    const vrn = vrnForMtd(r.vatNumber)
    if (!vrn.ok) continue
    const lastGood = good.get(r.clientId) ?? null
    const due = forced.has(r.clientId) || (only?.has(r.clientId) ?? false) || lastGood === null || Date.parse(lastGood) <= threshold
    if (!due) continue
    const rank = soon.has(r.clientId) ? 0 : waiting.has(r.clientId) ? 1 : lastGood === null ? 2 : 3
    out.push({
      clientId: r.clientId,
      connectionId: r.connectionId,
      vrn: vrn.vrn,
      lastGood,
      rank
    })
  }
  return out.sort((a, b) => a.rank - b.rank || (a.lastGood ?? '').localeCompare(b.lastGood ?? '') || a.clientId - b.clientId)
}

// ── What is read for a client (§27.5 "calls per client") ────────────────────

export interface PlannedCall {
  endpoint: StoredEndpoint
  /** The query sent to HMRC. */
  send: Record<string, string | undefined>
  /** The query the snapshot is stored under (the dates are its window), so a day's move keeps one key. */
  key: Record<string, string | undefined>
  window: { from: CivilDate; to: CivilDate } | null
}

/** When the endpoint last answered for the client: its newest snapshot, or its newest answered call in the API log. */
function lastAnswered(db: Db, environment: HmrcEnvironment, clientId: number, endpoint: StoredEndpoint): number | null {
  const r = db
    .prepare(
      `SELECT max(at) AS at FROM (
         SELECT max(fetched_at) AS at FROM hmrc_snapshots WHERE client_id = ? AND environment = ? AND endpoint = ? AND state <> 'pending'
         UNION ALL
         SELECT max(requested_at) FROM hmrc_api_log WHERE client_id = ? AND environment = ? AND path_template = ? AND method = 'GET' AND (status BETWEEN 200 AND 299 OR status = 404))`
    )
    .get(clientId, environment, endpoint, clientId, environment, endpoint) as {
    at: string | null
  }
  return r.at === null ? null : Date.parse(r.at)
}

/** The calls one look makes for one VAT client, in priority order: the obligations pair first. */
export function plannedCalls(db: Db, environment: HmrcEnvironment, clientId: number, now: Date): PlannedCall[] {
  const today = todayInLondon(now)
  const from = addDays(today, -365)
  const window = { from, to: today }
  const calls: PlannedCall[] = [
    {
      endpoint: OBLIGATIONS_PATH,
      send: { status: 'O' },
      key: { status: 'O' },
      window: null
    },
    {
      endpoint: OBLIGATIONS_PATH,
      send: { from, to: today, status: 'F' },
      key: { status: 'F' },
      window
    }
  ]
  const weekly = (endpoint: StoredEndpoint): boolean => {
    const at = lastAnswered(db, environment, clientId, endpoint)
    return at === null || now.getTime() - at >= WEEK_MS
  }
  const recentDue = db
    .prepare(`SELECT 1 FROM vat_obligations WHERE client_id = ? AND environment = ? AND due_date BETWEEN ? AND ?`)
    .get(clientId, environment, addDays(today, -RECENT_DUE_DAYS), today)
  const outstanding = db.prepare(`SELECT 1 FROM vat_liabilities WHERE client_id = ? AND environment = ? AND outstanding_pence > 0`).get(clientId, environment)
  const ledgerDaily = recentDue !== undefined || outstanding !== undefined
  for (const endpoint of [LIABILITIES_PATH, PAYMENTS_PATH] as const) {
    if (ledgerDaily || weekly(endpoint)) calls.push({ endpoint, send: { from, to: today }, key: {}, window })
  }
  const pen = db
    .prepare(`SELECT active_points AS points, lpp_estimated_pence AS accruing FROM vat_penalties WHERE client_id = ? AND environment = ?`)
    .get(clientId, environment) as { points: number; accruing: number } | undefined
  if ((pen !== undefined && (pen.points > 0 || pen.accruing > 0)) || weekly(PENALTIES_PATH)) calls.push({ endpoint: PENALTIES_PATH, send: {}, key: {}, window: null })
  if (weekly(INFORMATION_PATH)) calls.push({ endpoint: INFORMATION_PATH, send: {}, key: {}, window: null })
  return calls
}

/** The first connection's history: this many fulfilled-obligation windows per VAT client (§27.5)… */
export const HISTORY_WINDOWS = 4
/** …each this many days long, ending the day before the one after it begins. */
export const HISTORY_WINDOW_DAYS = 366

/**
 * The first connection's history for one VAT client (§27.5, P8.60b): four
 * 366-day fulfilled-obligation windows, the 4 years before the daily window
 * (today − 365 to today), newest first. Each is stored under its own key
 * (`history=1` to `history=4`), so the daily window's snapshot is never
 * replaced, and as the daily window ends today and these before it, only the
 * daily window is read as fetched in full (facts.ts takes the latest; a
 * `backfill` look stages no open half, so store.ts removes nothing).
 */
export function historyCalls(now: Date): PlannedCall[] {
  const calls: PlannedCall[] = []
  let to = addDays(addDays(todayInLondon(now), -365), -1)
  for (let k = 1; k <= HISTORY_WINDOWS; k++) {
    const from = addDays(to, -(HISTORY_WINDOW_DAYS - 1))
    calls.push({ endpoint: OBLIGATIONS_PATH, send: { from, to, status: 'F' }, key: { status: 'F', history: String(k) }, window: { from, to } })
    to = addDays(from, -1)
  }
  return calls
}

// ── Measuring and applying a client's plan ──────────────────────────────────

interface Captured {
  rows: Map<
    number,
    {
      kind: string
      periodEnd: string
      due: string
      status: string
      rule: string
    }
  >
  issues: Set<string>
}

function capture(db: Db, clientId: number): Captured {
  const rows = db.prepare('SELECT id, kind, period_end AS periodEnd, due_date AS due, status, rule FROM deadlines WHERE client_id = ?').all(clientId) as Array<{
    id: number
    kind: string
    periodEnd: string
    due: string
    status: string
    rule: string
  }>
  const prefix = `hmrc:${clientId}:`
  const issues = db
    .prepare("SELECT dedupe_key AS k FROM data_issues WHERE substr(dedupe_key, 1, ?) = ? AND status IN ('open', 'in_progress')")
    .all(prefix.length, prefix) as Array<{ k: string }>
  return {
    rows: new Map(rows.map(({ id, ...r }) => [id, r])),
    issues: new Set(issues.map((i) => i.k))
  }
}

/** What a client's plan did, counted the breaker's way. */
export interface Measure {
  counts: StepCounts
  diff: DiffEntry[]
  /** Destructive steps on the synced kinds, those the per-client breaker held included. */
  destructive: number
  /** The client's open rows of the synced kinds before the plan. */
  openSynced: number
}

function compare(before: Captured, after: Captured): Measure {
  const counts = noSteps()
  const diff: DiffEntry[] = []
  let destructive = 0
  let openSynced = 0
  const entry = (b: { kind: string; periodEnd: string; due: string; status: string } | undefined, a: typeof b, change: DiffEntry['change']): void => {
    const r = (a ?? b)!
    diff.push({
      kind: r.kind,
      periodEnd: r.periodEnd,
      change,
      dueBefore: b?.due ?? null,
      dueAfter: a?.due ?? null,
      statusBefore: b?.status ?? null,
      statusAfter: a?.status ?? null
    })
  }
  for (const [id, b] of before.rows) {
    const synced = SYNCED_KINDS.has(b.kind)
    if (b.status === 'open' && synced) openSynced++
    const a = after.rows.get(id)
    if (a === undefined) {
      if (b.status !== 'open') continue
      counts.removed++
      entry(b, undefined, 'removed')
      if (synced) destructive++
    } else if (b.status === 'open' && a.status !== 'open') {
      if (a.status === 'filed') {
        counts.closed++
        entry(b, a, 'closed')
      } else {
        counts.superseded++
        entry(b, a, 'superseded')
      }
      if (synced) destructive++
    } else if (b.status !== 'open' && a.status === 'open') {
      counts.added++
      entry(b, a, 'added')
    } else if (b.status === 'open' && a.status === 'open') {
      if (b.periodEnd !== a.periodEnd || b.due !== a.due) {
        counts.moved++
        entry(b, a, 'moved')
        if (synced && (b.periodEnd !== a.periodEnd || daysBetween(b.due as CivilDate, a.due as CivilDate) > LATER_DAYS)) destructive++
      } else if (b.rule !== a.rule) {
        counts.reversioned++
      }
    }
  }
  for (const [id, a] of after.rows) {
    if (before.rows.has(id)) continue
    counts.added++
    entry(undefined, a, 'added')
  }
  for (const key of after.issues) {
    if (before.issues.has(key)) continue
    const held = /:held:(\d+)$/.exec(key)
    if (held === null) {
      counts.flagged++
      continue
    }
    counts.held++
    destructive++
    const b = before.rows.get(Number(held[1]))
    if (b !== undefined) entry(b, b, 'held')
  }
  return { counts, diff, destructive, openSynced }
}

/** Accepts one client's snapshots and works its deadlines out again; inside the caller's transaction. */
function applyClient(db: Db, environment: HmrcEnvironment, clientId: number, results: readonly StageResult[], now: Date, notices: boolean): Measure {
  const before = capture(db, clientId)
  // The rows still historic before the plan: one it brings back from history tells the assignee (hmrc.stillOpen, P8.61a).
  const historic = notices ? historicOpenDeadlines(db, clientId) : new Set<number>()
  acceptClientSnapshots(db, { environment, clientId, results, now })
  regenerateDeadlines(db, clientId, {
    actor: HMRC_ACTOR,
    now,
    trigger: 'sync'
  })
  if (notices) {
    notifyVatPrompts(db, environment, clientId, now)
    notifyStillOpen(db, environment, clientId, historic, now)
  }
  return compare(before, capture(db, clientId))
}

const ROLLBACK = new Error('dry run')

/** The client's plan worked out and measured in a transaction that is rolled back: nothing is written. */
export function dryRun(db: Db, environment: HmrcEnvironment, clientId: number, results: readonly StageResult[], now: Date): Measure {
  let out: Measure | null = null
  try {
    db.transaction(() => {
      out = applyClient(db, environment, clientId, results, now, false)
      throw ROLLBACK
    })()
  } catch (err) {
    if (err !== ROLLBACK) throw err
  }
  return out!
}

/**
 * Shadow mode (07 §29.4, P8.63): the client's deadlines worked out again as
 * if HMRC fed it (the setting at `all`, the plan applied whole, the breaker
 * not splitting it), measured against the deadlines as they stand (the plan
 * without HMRC), in a savepoint that is rolled back: nothing is written. The
 * difference, one entry per step HMRC would take; null when HMRC would not
 * feed the client even at `all`, or would feed it only frozen.
 */
export function shadowPlan(db: Db, environment: HmrcEnvironment, clientId: number, now: Date): DiffEntry[] | null {
  let out: DiffEntry[] | null = null
  try {
    db.transaction(() => {
      setSetting(db, GROUP, FACT_KEYS.feedsDeadlines, 'all')
      const feed = hmrcDeadlineFacts(db, [clientId], todayInLondon(now)).get(clientId)?.hmrc?.vat
      if (feed === undefined || feed === null || feed.state === 'stopped') throw ROLLBACK
      const before = capture(db, clientId)
      regenerateDeadlines(db, clientId, { actor: HMRC_ACTOR, now, trigger: 'sync', whole: true })
      out = compare(before, capture(db, clientId)).diff
      throw ROLLBACK
    })()
  } catch (err) {
    if (err !== ROLLBACK) throw err
  }
  return out
}

// ── One look ────────────────────────────────────────────────────────────────

export interface SyncDeps {
  db: Db
  environment: HmrcEnvironment
  fetch: SyncFetch
  /** The in-memory token holder; its token is dropped when the lease is lost or the PC resumes. */
  tokens?: { forget(connectionId?: number): void }
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  /** Runs fn every ms; setInterval, unref'd. */
  every?: (fn: () => void, ms: number) => { stop: () => void }
  /** The licence gate (licence/gate.ts isReadOnly). */
  readOnly?: () => boolean
  /** On a shared folder, whether this PC still holds the lease (leaseGuard); left out on a local folder. */
  lease?: () => boolean
  /** Subscribes to powerMonitor's resume for the look; returns the unsubscribe. */
  onResume?: (listener: () => void) => () => void
  /** The health gate; databaseHealth with the shipped migrations. */
  health?: (db: Db) => string | null
  /** The breaker's measure of one client's plan; dryRun. */
  measure?: (db: Db, environment: HmrcEnvironment, clientId: number, results: readonly StageResult[], now: Date) => Pick<Measure, 'destructive' | 'openSynced'> & Partial<Measure>
  pcName?: string
  appVersion?: string
  /**
   * The look's progress (07 §26.1 `hmrcSync.progressed`, §29.8): `{ done: 0, total }`
   * once the due clients are known, `{ done, total }` after each client's
   * result (a failed or held client counts as done), and `null` once when the
   * look ends, whatever its outcome. A look refused before it starts reports nothing.
   */
  progress?: (p: { done: number; total: number } | null) => void
}

export interface LookInput extends DueOptions {
  trigger: SyncTrigger
}

export interface LookResult {
  runId: number | null
  outcome: RunOutcome | 'refused'
  stopReason: StopReason | null
  /** Why it was refused or stopped, in words; null otherwise. */
  message: string | null
  /** The clock warning, when HMRC's clock is more than 5 minutes from ours. */
  warning: string | null
  totals: RunTotals
  applied: number[]
  held: number[]
  /** Clients due that this look did not finish: they stay due. */
  putOff: number[]
}

/** Why a look ended early: stopped (with why), or interrupted (the lease, a resume). */
interface Stop {
  outcome: 'stopped' | 'interrupted'
  reason: StopReason | null
  message: string | null
}

interface Staged {
  client: DueClient
  results: StageResult[]
  calls: number
  obligationsSeen: number
}

const interval = (fn: () => void, ms: number): { stop: () => void } => {
  const timer = setInterval(fn, ms)
  timer.unref?.()
  return { stop: () => clearInterval(timer) }
}

const add = (t: StepCounts, c: StepCounts): void => {
  for (const k of Object.keys(c) as Array<keyof StepCounts>) t[k] += c[k]
}

function obligationsSeen(bodies: ReadonlyArray<{ endpoint: StoredEndpoint; body: string }>): number {
  const keys = new Set<string>()
  for (const b of bodies) {
    if (b.endpoint !== OBLIGATIONS_PATH) continue
    try {
      const p = parseBody(OBLIGATIONS_PATH, b.body)
      if (p.endpoint === OBLIGATIONS_PATH) for (const o of p.obligations) keys.add(o.periodKey)
    } catch {
      // A body the parser refuses is stored rejected; it sees nothing.
    }
  }
  return keys.size
}

/** The kind of the data issue an unreadable answer raises (07 §28, P8.58b). */
export const REJECTED_KIND = 'hmrc_response_rejected'

/** What each stored endpoint is called, in a key and to a person. Never an identifier. */
const ENDPOINT_NAMES: Record<StoredEndpoint, { key: string; label: string }> = {
  [OBLIGATIONS_PATH]: { key: 'obligations', label: 'VAT obligations' },
  [LIABILITIES_PATH]: { key: 'liabilities', label: 'liabilities' },
  [PAYMENTS_PATH]: { key: 'payments', label: 'payments' },
  [PENALTIES_PATH]: { key: 'penalties', label: 'penalties' },
  [INFORMATION_PATH]: { key: 'information', label: 'customer information' }
}

/** The dedupe key of a client's unreadable-answer issue for one endpoint; outside the `hmrc:<clientId>:` prefix applyFacts resolves. */
export const rejectedIssueKey = (clientId: number, endpoint: StoredEndpoint): string => `hmrc-sync:${clientId}:rejected:${ENDPOINT_NAMES[endpoint].key}`

/** The issue's title: no VRN, period key, amount or body (07 §29.9). */
export const rejectedIssueTitle = (endpoint: StoredEndpoint): string =>
  `HMRC’s ${ENDPOINT_NAMES[endpoint].label} for this client couldn’t be read, so the last good answer is still used. It is tried again at the next look.`

/** Raises one issue per endpoint whose answer this look stored rejected; inside the caller's transaction. */
function raiseRejected(db: Db, clientId: number, results: readonly StageResult[], now: Date): void {
  const seen = new Set<StoredEndpoint>()
  for (const r of results) {
    if (r.outcome !== 'rejected' || seen.has(r.endpoint)) continue
    seen.add(r.endpoint)
    raiseIssue(
      db,
      {
        dedupeKey: rejectedIssueKey(clientId, r.endpoint),
        source: 'hmrc',
        kind: REJECTED_KIND,
        severity: 'warning',
        title: rejectedIssueTitle(r.endpoint),
        detail: r.reason,
        clientId,
        entity: 'client',
        entityId: clientId
      },
      now
    )
  }
}

/**
 * Resolves the issue of each endpoint whose answer phase 2 accepted (or found
 * unchanged from the accepted one) with none of its answers in this look
 * rejected; inside the caller's transaction.
 */
function resolveReadable(db: Db, clientId: number, results: readonly StageResult[], now: Date): void {
  const rejected = new Set(results.filter((r) => r.outcome === 'rejected').map((r) => r.endpoint))
  const state = db.prepare('SELECT state FROM hmrc_snapshots WHERE id = ?')
  const done = new Set<StoredEndpoint>()
  for (const r of results) {
    if (r.outcome === 'rejected' || rejected.has(r.endpoint) || done.has(r.endpoint)) continue
    if ((state.get(r.snapshotId) as { state: string } | undefined)?.state !== 'accepted') continue
    done.add(r.endpoint)
    resolveIssue(db, rejectedIssueKey(clientId, r.endpoint), null, now)
  }
}

const errorCodeOf = (err: HmrcCallError): string => (err.hmrc?.code ?? err.outcome.toUpperCase().replace(/-/g, '_')).slice(0, 100)

/** One look of the sync. Never throws for HMRC's or the network's sake: the result says what happened. */
export async function runLook(deps: SyncDeps, input: LookInput): Promise<LookResult> {
  const { db, environment } = deps
  const now = deps.now ?? (() => new Date())
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const readOnly = deps.readOnly ?? (() => false)
  const leaseOk = deps.lease ?? (() => true)
  const totals = noTotals()
  const result = (o: Partial<LookResult>): LookResult => ({
    runId: null,
    outcome: 'refused',
    stopReason: null,
    message: null,
    warning: null,
    totals,
    applied: [],
    held: [],
    putOff: [],
    ...o
  })

  // Nothing starts…
  if (readOnly()) return result({ message: READ_ONLY_MESSAGE })
  if (!leaseOk()) return result({ message: LEASE_MESSAGE })
  const connections = db.prepare('SELECT status, count(*) AS n FROM hmrc_connections WHERE environment = ? GROUP BY status').all(environment) as Array<{
    status: string
    n: number
  }>
  const connected = connections.some((c) => c.status === 'connected')
  if (!connected)
    return result({
      message: connections.some((c) => c.status === 'needs_reconnect') ? RECONNECT_MESSAGE : NOT_CONNECTED_MESSAGE
    })
  const problem = (deps.health ?? ((d: Db) => databaseHealth(d)))(db)
  if (problem !== null) {
    const message = `The database check failed: ${problem}`
    try {
      notify(
        db,
        {
          audience: 'partners',
          kind: HEALTH_KIND,
          severity: 'danger',
          title: 'The HMRC sync did not start',
          body: message,
          subjectKey: `${HEALTH_KIND}:${environment}`
        },
        now()
      )
    } catch {
      // A database that fails its check may refuse the notification too; the result still says why.
    }
    return result({ message })
  }
  const opened = openRun(db, {
    environment,
    trigger: input.trigger,
    pcName: deps.pcName ?? 'this PC',
    appVersion: deps.appVersion ?? '0.0.0',
    now: now()
  })
  if (opened === null) return result({ message: BUSY_MESSAGE })
  const runId = opened.runId
  discardUnfinished(db)

  // A box, so the closures below and the loop read the same value (and the compiler does not narrow it).
  const st: { stop: Stop | null } = { stop: null }
  let warning: string | null = null
  let runHeld = false
  const applied: number[] = []
  const held: number[] = []
  const putOff: number[] = []
  const abort = new AbortController()
  const halt = (): void => {
    if (st.stop?.outcome === 'interrupted') return
    st.stop = { outcome: 'interrupted', reason: null, message: null }
    deps.tokens?.forget()
    abort.abort(new Error('The look at HMRC was interrupted.'))
  }
  const halted = (): boolean => st.stop?.outcome === 'interrupted'
  /** Read through a call, so the compiler does not keep an earlier narrowing of the box. */
  const current = (): Stop | null => st.stop
  const stopWith = (reason: StopReason, message: string | null = null): void => {
    if (st.stop === null) st.stop = { outcome: 'stopped', reason, message }
  }
  const leaseHeld = (): boolean => {
    if (leaseOk()) return true
    halt()
    return false
  }
  const heart = (deps.every ?? interval)(() => {
    try {
      if (!beat(db, runId, now())) halt()
    } catch {
      // A busy moment; the next beat tries again.
    }
  }, HEARTBEAT_MS)
  const offResume = deps.onResume?.(() => halt())
  /** Reports progress; a listener that throws (the window closing) never stops the look. */
  const report = (p: { done: number; total: number } | null): void => {
    try {
      deps.progress?.(p)
    } catch {
      // Progress is for the screen only.
    }
  }
  const progressed = (): void => report({ done: totals.clientsDone, total: totals.clientsDue })

  const phases = async (): Promise<void> => {
    const due = dueClients(db, environment, now(), input)
    totals.clientsDue = due.length
    progressed()

    // ── Phase 1: every due client's calls; its responses stored pending ──
    const startedAt = now().getTime()
    const spent = callsToday(db, environment, now())
    const staged: Staged[] = []
    let lastCall = -Infinity
    let errorClients = 0
    let clock = false
    let next = 0
    for (; next < due.length; next++) {
      const c = due[next]
      if (halted() || current() !== null) break
      if (readOnly()) {
        stopWith('read_only', READ_ONLY_MESSAGE)
        break
      }
      if (now().getTime() - startedAt >= LOOK_MAX_MS) {
        stopWith('time_limit')
        break
      }
      let calls = input.trigger === 'backfill' ? historyCalls(now()) : plannedCalls(db, environment, c.clientId, now())
      if (input.trigger !== 'backfill') {
        const room = CLIENT_DAY_CALLS - (spent.get(c.clientId) ?? 0)
        calls = room >= 2 ? calls.slice(0, room) : []
      }
      if (calls.length === 0) {
        putOff.push(c.clientId)
        continue
      }
      if (totals.calls + calls.length > LOOK_MAX_CALLS) {
        stopWith('call_limit')
        break
      }
      const bodies: Array<{ call: PlannedCall; body: string }> = []
      let made = 0
      let failure: { code: string; serverError: boolean } | null = null
      for (const call of calls) {
        if (halted() || !leaseHeld()) break
        const wait = lastCall + PACE_MS - now().getTime()
        if (wait > 0) await sleep(wait)
        if (halted() || !leaseHeld()) break
        let res: SyncResponse
        lastCall = now().getTime()
        try {
          res = await deps.fetch({
            environment,
            connectionId: c.connectionId,
            vrn: c.vrn,
            clientId: c.clientId,
            runId,
            endpoint: call.endpoint,
            query: call.send,
            signal: abort.signal
          })
        } catch (err) {
          made++
          if (halted()) break
          if (err instanceof HmrcCallError) {
            failure = {
              code: errorCodeOf(err),
              serverError: err.outcome === 'server-error'
            }
            if (err.outcome === 'throttled') {
              totals.throttled++
              if (totals.throttled > THROTTLE_STOP) stopWith('error', 'HMRC is throttling the sync; it will try again at the next look.')
            }
            if (err.outcome === 'server-error') totals.serverErrors++
            if (err.outcome === 'needs-reconnect') stopWith('needs_reconnect', RECONNECT_MESSAGE)
            else if (err.stopsRun) stopWith('error', err.message)
          } else {
            failure = { code: 'NETWORK_ERROR', serverError: false }
            stopWith('error', 'HMRC could not be reached; the clients not yet synced stay due.')
          }
          break
        }
        made++
        if (readOnly()) {
          stopWith('read_only', READ_ONLY_MESSAGE)
          break
        }
        const hmrcAt = res.date ? Date.parse(res.date) : NaN
        if (Number.isFinite(hmrcAt)) {
          const skew = Math.abs(now().getTime() - hmrcAt)
          if (skew > SKEW_REFUSE_MS) {
            clock = true
            stopWith('error', CLOCK_MESSAGE)
            break
          }
          if (skew > SKEW_WARN_MS) warning = CLOCK_WARNING
        }
        bodies.push({ call, body: res.body })
      }
      totals.calls += made
      if (halted()) break
      if (current()?.reason === 'read_only' || clock) {
        if (made > 0)
          writeClientResult(db, {
            runId,
            environment,
            clientId: c.clientId,
            service: 'MTD-VAT',
            outcome: 'stopped',
            calls: made,
            obligationsSeen: 0
          })
        break
      }
      if (failure !== null || bodies.length < calls.length) {
        writeClientResult(db, {
          runId,
          environment,
          clientId: c.clientId,
          service: 'MTD-VAT',
          outcome: 'failed',
          errorCode: failure?.code ?? 'STOPPED',
          calls: made,
          obligationsSeen: 0
        })
        totals.clientsDone++
        progressed()
        if (failure?.serverError && ++errorClients >= ERROR_CLIENTS_STOP) stopWith('error', 'HMRC answered with server errors for five clients; the rest stay due.')
        continue
      }
      try {
        const at = now()
        const results = db.transaction(() => {
          const stored = bodies.map((b) =>
            stageResponse(
              db,
              {
                environment,
                clientId: c.clientId,
                service: 'MTD-VAT',
                runId,
                endpoint: b.call.endpoint,
                query: b.call.key,
                window: b.call.window,
                body: b.body
              },
              at
            )
          )
          raiseRejected(db, c.clientId, stored, at)
          return stored
        })()
        staged.push({
          client: c,
          results,
          calls: made,
          obligationsSeen: obligationsSeen(bodies.map((b) => ({ endpoint: b.call.endpoint, body: b.body })))
        })
      } catch (err) {
        if (!isBusyError(err)) throw err
        putOff.push(c.clientId)
      }
    }
    for (; next < due.length; next++) if (!putOff.includes(due[next].clientId)) putOff.push(due[next].clientId)

    if (halted() || current()?.reason === 'read_only' || clock) {
      for (const s of staged) putOff.push(s.client.clientId)
      return
    }

    // ── The breaker: the look's destructive steps, before anything applies ──
    const measure = deps.measure ?? dryRun
    const measured = new Map<number, ReturnType<NonNullable<SyncDeps['measure']>>>()
    let destructive = 0
    let open = 0
    for (const s of [...staged]) {
      try {
        const m = measure(db, environment, s.client.clientId, s.results, now())
        measured.set(s.client.clientId, m)
        destructive += m.destructive
        open += m.openSynced
      } catch (err) {
        if (!isBusyError(err)) throw err
        staged.splice(staged.indexOf(s), 1)
        putOff.push(s.client.clientId)
      }
    }
    runHeld = destructive > RUN_MAX_STEPS || (destructive > 0 && destructive > RUN_MAX_SHARE * open)
    if (runHeld) {
      for (const s of staged) {
        const m = measured.get(s.client.clientId)!
        const ids = s.results.filter((r) => r.outcome === 'pending').map((r) => r.snapshotId)
        db.transaction(() => {
          holdSnapshots(db, ids, now())
          const counts = { ...(m.counts ?? noSteps()), held: m.destructive }
          writeClientResult(db, {
            runId,
            environment,
            clientId: s.client.clientId,
            service: 'MTD-VAT',
            outcome: 'held',
            calls: s.calls,
            obligationsSeen: s.obligationsSeen,
            counts,
            diff: m.diff
          })
        })()
        totals.held += m.destructive
        totals.clientsDone++
        progressed()
        held.push(s.client.clientId)
      }
      return
    }

    // ── Phase 2: per client, one short transaction ──
    // Shadow mode (§29.4): HMRC's plan is measured, never applied, while the setting is off.
    const shadow = input.trigger !== 'backfill' && feedsDeadlines(db) === 'off'
    for (let i = 0; i < staged.length; i++) {
      const s = staged[i]
      if (halted()) {
        for (const r of staged.slice(i)) putOff.push(r.client.clientId)
        break
      }
      if (readOnly()) {
        stopWith('read_only', READ_ONLY_MESSAGE)
        for (const r of staged.slice(i)) putOff.push(r.client.clientId)
        break
      }
      if (!leaseHeld()) {
        for (const r of staged.slice(i)) putOff.push(r.client.clientId)
        break
      }
      const id = s.client.clientId
      try {
        const m = db.transaction(() => {
          const m = applyClient(db, environment, id, s.results, now(), true)
          resolveReadable(db, id, s.results, now())
          const unchanged = s.results.every((r) => r.outcome === 'unchanged') && m.diff.length === 0 && Object.values(m.counts).every((n) => n === 0)
          const differences = shadow ? shadowPlan(db, environment, id, now()) : null
          writeClientResult(db, {
            runId,
            environment,
            clientId: id,
            service: 'MTD-VAT',
            outcome: differences !== null ? 'shadow' : unchanged ? 'unchanged' : 'applied',
            calls: s.calls,
            obligationsSeen: s.obligationsSeen,
            counts: m.counts,
            diff: differences ?? m.diff
          })
          return m
        })()
        add(totals, m.counts)
        totals.clientsDone++
        progressed()
        applied.push(id)
      } catch (err) {
        if (!isBusyError(err)) throw err
        putOff.push(id)
      }
      // Between clients, so a resume or a lost lease is seen before the next transaction.
      await sleep(0)
    }
  }

  try {
    await phases()
  } catch (err) {
    stopWith('error', err instanceof Error ? err.message : String(err))
  } finally {
    heart.stop()
    offResume?.()
  }
  const s = st.stop
  const outcome: RunOutcome = s?.outcome ?? (runHeld ? 'held' : 'completed')
  try {
    closeRun(db, runId, { outcome, stopReason: s?.reason ?? null, totals }, now())
    discardUnfinished(db)
  } catch {
    // Left running, the next start marks it interrupted and discards its pending snapshots.
  }
  report(null)
  return result({
    runId,
    outcome,
    stopReason: s?.outcome === 'stopped' ? s.reason : null,
    message: s?.message ?? null,
    warning,
    applied,
    held,
    putOff
  })
}
