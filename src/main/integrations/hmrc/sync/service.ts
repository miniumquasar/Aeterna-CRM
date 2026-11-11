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
 *               synced kinds, holds the run; so does the per-client breaker
 *               holding more than 20% of the staged clients, and at least 5
 *               (a mass change of few rows a client, such as 30 of 40
 *               obligations lists emptied, P8.65q). A held run's snapshots
 *               become `held` and nothing changes for anyone.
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
 *   refusals    HMRC refusing a VAT client's obligations as an insolvent
 *               trader (403 `RULE_INSOLVENT_TRADER`), or knowing nothing of
 *               its VAT number (every obligations answer of the look a 404,
 *               *nothing held*), writes nothing to its deadlines but raises
 *               one data issue on the client (`hmrc-sync:<clientId>:
 *               hmrc_insolvent` or `…:hmrc_not_found`; 07 §27.4, §29.9,
 *               P8.65e), kept open however many looks see it, and resolved
 *               by the next look whose obligations answer says otherwise.
 *               The same transaction keeps the refusal as the state of
 *               the client's `MTD-VAT` relationship (`insolvent` or
 *               `not_found`, `state_since` only when it changes; P8.65m),
 *               so the fact source gives the planner that feed state, and
 *               sets it back to `ok` when a later obligations answer is
 *               neither. An insolvent client is due again only 30 days
 *               after HMRC last refused it (`INSOLVENT_RECHECK_DAYS`;
 *               P8.65r); a `not_found` one at each look, as an `ok` one
 *               is; a person's *Refresh from HMRC* takes either at once.
 *               Turning `insolvent` also tells managers (`hmrc.insolvent`,
 *               once per state change; P8.65n); a failed notice is logged
 *               and undoes nothing. A `not_found` tells nobody.
 *   not authorised  a 403 `CLIENT_OR_AGENT_NOT_AUTHORISED` or `FORBIDDEN`
 *               on the obligations is tried again under the client's next
 *               connected connection, in the same look; the refusing
 *               connection's relationship becomes `not_authorised`. When
 *               every connection refuses, every one of the client's
 *               `MTD-VAT` relationships does (`state_since` only on a
 *               change), so the fact source freezes the feed; such a client
 *               is due again 7 days after that state's start
 *               (`NOT_AUTHORISED_RECHECK_DAYS`; 07 §27.4, §29.9; P8.65t).
 *               Outside the `hmrc:<clientId>:` prefix the deadline plan
 *               resolves as its own, as the unreadable answer's issue is.
 *   a restore   once a database has been restored from a backup (the
 *               latest `backup.restore` audit entry's `backup_made`), phase
 *               2 of each VAT client whose obligations it accepted lists
 *               the fulfilled obligations HMRC received on or after the day
 *               the backup was made that have no accepted `vat_returns` row,
 *               and raises one data issue for each (`hmrc-sync:<clientId>:
 *               hmrc_receipt_missing:<period end>`, 07 §28 *A backup is
 *               restored*; P8.65h), resolved by the look that finds an
 *               accepted return for the period. Outside the `hmrc:<clientId>:`
 *               prefix, as the refusal issues are. A database never
 *               restored raises nothing.
 *   the person  every batch call, VAT and Income Tax, names the person who
 *               connected its account (`connected_by`, read with the due
 *               list) in `Gov-Client-User-IDs`; the API log still names no
 *               one. A connection whose person has been removed sends
 *               nothing: its clients are put off with CONNECTOR_GONE
 *               in the ledger (07 §26.4, §32 A4 (c); P8.65g).
 *   a shared    due VAT clients that hold one VAT number (by its keyed
 *   number      fingerprint) on one connection are read once (07 §28 *One
 *               VRN on two live clients*; P8.65i): each call is made
 *               through one client's relationship (the filing client when
 *               one is named, otherwise the lowest id), at the place in the
 *               order of the group's first client, and its answer is staged
 *               for every client of the group as that client's own
 *               snapshot. The client read counts the calls in its result
 *               and in its 8 a day; the others count 0. Whether any of them
 *               is fed is the fact source's: none until a filer is named,
 *               then only the filer.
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
 *               changes are shadow.ts's. *
 *   income tax  with an Income Tax fetch (`itsaFetch`) and Release 2 open
 *               in the environment (incomeTaxAvailableIn, OD-31), a client
 *               with an `MTD-IT` relationship (state ok, not enrolled or
 *               no obligations) on a connected account is due by the same
 *               four-hour rule, its last good Income Tax sync counted on its
 *               own, and goes through the same phases, breaker and limits
 *               as a unit of its own (07 §27.3, §27.5; P8.81). What is read
 *               (plannedItsaCalls): this tax year's quarterly updates daily;
 *               the tax return obligation weekly and daily through January
 *               (last year's too until HMRC has it); the status for this
 *               year and the years HMRC has set after it weekly, and daily
 *               from 6 to 30 April; the businesses weekly, each listed one
 *               read in full after the list. Only a main agent reads
 *               Calculations and the Self Assessment account (the balance,
 *               the payments, the penalties) weekly, the penalties daily
 *               while points are above 0 or a late-payment penalty is
 *               accruing; a supporting agent, or an agent type not yet
 *               known, never calls them. `CLIENT_NOT_MTD_ENROLLED` sets the
 *               relationship to `not_enrolled` and ends the client's calls;
 *               404 `NO_OBLIGATIONS_FOUND` on the year's quarterly updates
 *               sets it to `no_obligations` (every business reporting
 *               annually), and an answer with obligations back to `ok`. The
 *               breaker counts the Income Tax kinds (`mtd_update`,
 *               `self_assessment`); Income Tax's filing grace, the end of the
 *               next working day, is the planner's (decideHmrc, P8.80) and the
 *               after-filing checks schedule.ts's. A second look with the
 *               same answers changes nothing.
 *   year to     while the relationship is `ok`, main or supporting agent
 *   date        alike, each stored business's Business Income Source Summary
 *               for this tax year is read once a London day, after every
 *               other call of the client (itsaSummaryCalls; 07 §25.1,
 *               OD-73 (a), P8.83g), through the same fetch, pacing, limits
 *               and snapshot store, into `itsa_biss`. It feeds no deadline,
 *               so the breaker never counts it, and it cannot fail the
 *               client: an answer HMRC refuses for one business is left
 *               out, `CLIENT_NOT_MTD_ENROLLED` from a summary ends the
 *               summaries without touching the relationship's state (that
 *               is the obligations' to say), and the rest of the look
 *               stands; only what stops a
 *               look anyway (throttling, a server error, a reconnection)
 *               still does.
 */
import type { SystemActor } from '../../../access/audit'
import { raiseIssue, resolveIssue, resolveIssuesNotIn, type IssueSeverity } from '../../../access/issues'
import { notify } from '../../../access/notify'
import { isBusyError, type Db } from '../../../db/connection'
import { appliedMigrations } from '../../../db/migrate'
import { MIGRATIONS } from '../../../db/migrations'
import { addDays, compareDates, daysBetween, formatCivilDate, instantToLondonDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { vrnForMtd } from '@shared/domain/hmrc/identifiers'
import { readLease, LEASE_REFRESH_MS, type DataLease, type LeaseHolder } from '../../../app/lease'
import { getSetting } from '../../../db/settings'
import { regenerateDeadlines } from '../../../records/compliance'
import { INFORMATION_PATH, LIABILITIES_PATH, OBLIGATIONS_PATH, PAYMENTS_PATH, PENALTIES_PATH, type VatApiClient } from '../apis/vat'
import { BISS_PATH } from '../apis/itsa/biss'
import { BUSINESS_LIST_PATH, BUSINESS_PATH } from '../apis/itsa/business-details'
import { CALCULATIONS_PATH, assertVersion8 } from '../apis/itsa/calculations'
import { ITSA_STATUS_PATH, incomeTaxAvailableIn, isNotEnrolled, ninoOf, type ItsaApiClient } from '../apis/itsa/individual-details'
import { QUARTERLY_OBLIGATIONS_PATH, TAX_RETURN_OBLIGATIONS_PATH, isNoObligations } from '../apis/itsa/obligations'
import { BALANCE_PATH, PAYMENTS_PATH as SA_PAYMENTS_PATH, PENALTIES_PATH as SA_PENALTIES_PATH } from '../apis/itsa/sa-accounts'
import type { HmrcApi, HmrcEnvironment } from '../config'
import { HmrcCallError } from '../http/client'
import { decryptField } from '../../../security/field-crypto'
import { SEALED } from '../../../records/clients'
import { MTD_INCOME_TAX_START, taxYearEnd, taxYearOf, taxYearStart } from '@shared/domain/deadlines'
import { historicOpenDeadlines, notifyInsolvent, notifyStillOpen, notifyVatPrompts, RUN_HELD_CLIENTS_CODE, RUN_HELD_STEPS_CODE } from '../notices'
import { log } from '../../../app/logger'
import { GROUP } from '../settings'
import { FACT_KEYS, feedModeFor, feedsDeadlines, hmrcDeadlineFacts, vatFingerprint } from './facts'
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
import {
  BISS_TYPES,
  acceptClientSnapshots,
  businessKey,
  discardUnfinished,
  holdSnapshots,
  parseBody,
  requestKey,
  stageResponse,
  type HmrcService,
  type ItsaEndpoint,
  type StageResult,
  type SnapshotEndpoint,
  type VatEndpoint
} from './store'
import { CONNECTOR_GONE } from './report'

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
/** …or more than this share of the open rows of the synced kinds; or the per-client breaker holds more than this share of the staged clients… */
export const RUN_MAX_SHARE = 0.2
/** …and at least this many, so one held client of a small look is still held on its own (P8.65q). */
export const RUN_MIN_HELD_CLIENTS = 5
/** A due date moved later by more than this many days is destructive. */
export const LATER_DAYS = 7
/** Liabilities and payments are read daily while an obligation fell due within this many days. */
export const RECENT_DUE_DAYS = 45
/** An insolvent trader is read again this many days after HMRC last refused it (07 §27.4, P8.65r). */
export const INSOLVENT_RECHECK_DAYS = 30
/** A client every connection refused as not authorised is read again this many days after (07 §27.4, P8.65t). */
export const NOT_AUTHORISED_RECHECK_DAYS = 7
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
/** Why a client of a connection whose person has gone is put off (P8.65g): its result stores the code, the report shows the sentence (P8.65u). */
export { CONNECTOR_GONE, CONNECTOR_GONE_MESSAGE } from './report'

// ── Fetching ────────────────────────────────────────────────────────────────

/** One GET the sync makes. */
export interface SyncRequest {
  environment: HmrcEnvironment
  connectionId: number
  vrn: string
  clientId: number
  runId: number
  endpoint: VatEndpoint
  /** The query as sent. */
  query: Record<string, string | undefined>
  /**
   * The person who connected the account (`hmrc_connections.connected_by`),
   * named in `Gov-Client-User-IDs` (07 §26.4, §32 A4 (c)); a batch call's API
   * log row still names no one. A look always sends it.
   */
  userId?: number | null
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
      userId: r.userId ?? null,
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

/** The `MTD-VAT` relationship states the sync reads: authorised, and the two refusals it keeps as the state (P8.65m). */
const READ_STATES = ['ok', 'insolvent', 'not_found'] as const
const READ_STATES_SQL = READ_STATES.map((s) => `'${s}'`).join(', ')
/** …and the state every connection's refusal leaves, read again after a wait (P8.65t). */
const DUE_STATES_SQL = `${READ_STATES_SQL}, 'not_authorised'`

export interface DueClient {
  clientId: number
  connectionId: number
  /** Who connected the account (`connected_by`); null once that person has been removed. */
  connectedBy: number | null
  /** The client's other connected connections, tried in turn when HMRC answers *not authorised* (P8.65t). */
  alternates: ReadonlyArray<{ connectionId: number; connectedBy: number | null }>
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
      `SELECT r.client_id AS clientId, r.connection_id AS connectionId, k.connected_by AS connectedBy, c.vat_number AS vatNumber, r.state, r.state_since AS stateSince
       FROM hmrc_relationships r JOIN hmrc_connections k ON k.id = r.connection_id JOIN clients c ON c.id = r.client_id
       WHERE r.environment = ? AND r.service = 'MTD-VAT' AND r.state IN (${DUE_STATES_SQL}) AND k.status = 'connected' AND k.environment = r.environment
       ORDER BY r.client_id, r.state <> 'ok', r.state = 'not_authorised', r.id`
    )
    .all(environment) as Array<{
    clientId: number
    connectionId: number
    connectedBy: number | null
    vatNumber: string | null
    state: string
    stateSince: string
  }>
  // Every connection of a client, in the order tried (P8.65t).
  const byClient = new Map<number, typeof rows>()
  for (const r of rows) {
    const list = byClient.get(r.clientId)
    if (list) list.push(r)
    else byClient.set(r.clientId, [r])
  }
  const unauthorisedRecheck = now.getTime() - NOT_AUTHORISED_RECHECK_DAYS * 86_400_000
  // An insolvent trader (with no authorised row beside it) waits from the later of its state's start and the last look HMRC refused it in.
  const insolvent = new Map(
    (
      db
        .prepare(
          `SELECT r.client_id AS clientId, max(max(r.state_since), coalesce((SELECT max(s.started_at) FROM hmrc_sync_client_results x JOIN hmrc_sync_runs s ON s.id = x.run_id
             WHERE x.environment = r.environment AND x.client_id = r.client_id AND x.service = 'MTD-VAT' AND x.outcome = 'failed' AND x.error_code IN (${INSOLVENT_CODES_SQL})), '')) AS since
           FROM hmrc_relationships r
           WHERE r.environment = ? AND r.service = 'MTD-VAT' AND r.state = 'insolvent'
             AND NOT EXISTS (SELECT 1 FROM hmrc_relationships o WHERE o.environment = r.environment AND o.client_id = r.client_id AND o.service = 'MTD-VAT' AND o.state = 'ok')
           GROUP BY r.client_id`
        )
        .all(environment) as Array<{ clientId: number; since: string }>
    ).map((r) => [r.clientId, r.since])
  )
  const recheck = now.getTime() - INSOLVENT_RECHECK_DAYS * 86_400_000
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
    const all = byClient.get(r.clientId) ?? [r]
    const since = insolvent.get(r.clientId)
    // Every connection refused as not authorised: due again a week after the last of them turned (07 §27.4; P8.65t).
    const refusedSince = r.state === 'not_authorised' ? all.map((x) => x.stateSince).reduce((a, b) => (a > b ? a : b)) : undefined
    const waited =
      refusedSince !== undefined
        ? Date.parse(refusedSince) <= unauthorisedRecheck
        : since === undefined
          ? lastGood === null || Date.parse(lastGood) <= threshold
          : Date.parse(since) <= recheck
    const due = forced.has(r.clientId) || (only?.has(r.clientId) ?? false) || waited
    if (!due) continue
    const rank = soon.has(r.clientId) ? 0 : waiting.has(r.clientId) ? 1 : lastGood === null ? 2 : 3
    out.push({
      clientId: r.clientId,
      connectionId: r.connectionId,
      connectedBy: r.connectedBy,
      alternates: all.slice(1).map((x) => ({ connectionId: x.connectionId, connectedBy: x.connectedBy })),
      vrn: vrn.vrn,
      lastGood,
      rank
    })
  }
  return out.sort((a, b) => a.rank - b.rank || (a.lastGood ?? '').localeCompare(b.lastGood ?? '') || a.clientId - b.clientId)
}

// ── What is read for a client (§27.5 "calls per client") ────────────────────

export interface PlannedCall {
  endpoint: VatEndpoint
  /** The query sent to HMRC. */
  send: Record<string, string | undefined>
  /** The query the snapshot is stored under (the dates are its window), so a day's move keeps one key. */
  key: Record<string, string | undefined>
  window: { from: CivilDate; to: CivilDate } | null
}

/** When the endpoint last answered for the client: its newest snapshot, or its newest answered call in the API log. */
function lastAnswered(db: Db, environment: HmrcEnvironment, clientId: number, endpoint: SnapshotEndpoint): number | null {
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

/**
 * The calls one look makes for one VAT client, in priority order: the
 * obligations pair first, at every look (OD-66); the liabilities and payments
 * daily while a period fell due lately or a liability is outstanding, the
 * penalties daily while points are above 0 or a late-payment penalty accrues,
 * otherwise weekly. A daily read is made once a London day (P8.58c).
 */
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
  const weekly = (endpoint: SnapshotEndpoint): boolean => {
    const at = lastAnswered(db, environment, clientId, endpoint)
    return at === null || now.getTime() - at >= WEEK_MS
  }
  // A daily read is made once a London day: again only when its last answer came before today (§27.5, P8.58c),
  // so the day's later looks keep their room under the 8 calls for the obligations pair (OD-66).
  const daily = (endpoint: SnapshotEndpoint): boolean => {
    const at = lastAnswered(db, environment, clientId, endpoint)
    return at === null || compareDates(instantToLondonDate(at), today) < 0
  }
  const recentDue = db
    .prepare(`SELECT 1 FROM vat_obligations WHERE client_id = ? AND environment = ? AND due_date BETWEEN ? AND ?`)
    .get(clientId, environment, addDays(today, -RECENT_DUE_DAYS), today)
  const outstanding = db.prepare(`SELECT 1 FROM vat_liabilities WHERE client_id = ? AND environment = ? AND outstanding_pence > 0`).get(clientId, environment)
  const ledgerDaily = recentDue !== undefined || outstanding !== undefined
  for (const endpoint of [LIABILITIES_PATH, PAYMENTS_PATH] as const) {
    if (ledgerDaily ? daily(endpoint) : weekly(endpoint)) calls.push({ endpoint, send: { from, to: today }, key: {}, window })
  }
  const pen = db
    .prepare(`SELECT active_points AS points, lpp_estimated_pence AS accruing FROM vat_penalties WHERE client_id = ? AND environment = ?`)
    .get(clientId, environment) as { points: number; accruing: number } | undefined
  const penaltiesDaily = pen !== undefined && (pen.points > 0 || pen.accruing > 0)
  if (penaltiesDaily ? daily(PENALTIES_PATH) : weekly(PENALTIES_PATH)) calls.push({ endpoint: PENALTIES_PATH, send: {}, key: {}, window: null })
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

// ── Income Tax (07 §27.3, §27.5; P8.81) ─────────────────────────────────────

/** The kinds of deadline the Income Tax feed syncs (the breaker's "synced kinds" for an Income Tax client). */
export const ITSA_SYNCED_KINDS: ReadonlySet<string> = new Set(['mtd_update', 'self_assessment'])

/** The relationship states an Income Tax client is still read in: not signed up, or reporting annually, is checked again. */
export const ITSA_READ_STATES = ['ok', 'not_enrolled', 'no_obligations'] as const
export type ItsaReadState = (typeof ITSA_READ_STATES)[number]

/** HMRC's refusals of one business's year-to-date summary that leave it out of the look without failing the client (P8.83g). */
const SUMMARY_SKIPS: ReadonlySet<string> = new Set(['failed', 'not-authorised', 'client-not-reachable'])

/** One Income Tax GET the sync makes. The NINO and `params` are path values only: never stored, never logged. */
export interface ItsaSyncRequest {
  environment: HmrcEnvironment
  connectionId: number
  nino: string
  clientId: number
  runId: number
  endpoint: ItsaEndpoint
  /** The path's other placeholders (`taxYear`, `businessId`). */
  params: Record<string, string>
  /** The query as sent. */
  query: Record<string, string | undefined>
  /** The person who connected the account, as for a VAT call (SyncRequest.userId). */
  userId?: number | null
  signal: AbortSignal
}

/**
 * HMRC's answer to an Income Tax call: the body as text (`null` for
 * "nothing held"), with `not_enrolled` for `CLIENT_NOT_MTD_ENROLLED` and
 * `no_obligations` for 404 `NO_OBLIGATIONS_FOUND` (its body `null`).
 */
export interface ItsaSyncResponse extends SyncResponse {
  outcome?: 'not_enrolled' | 'no_obligations' | null
}

export type ItsaSyncFetch = (r: ItsaSyncRequest) => Promise<ItsaSyncResponse>

/** The API each Income Tax endpoint belongs to. */
const ITSA_APIS: Readonly<Record<ItsaEndpoint, HmrcApi>> = {
  [QUARTERLY_OBLIGATIONS_PATH]: 'obligations',
  [TAX_RETURN_OBLIGATIONS_PATH]: 'obligations',
  [ITSA_STATUS_PATH]: 'self-assessment-individual-details',
  [BUSINESS_LIST_PATH]: 'business-details',
  [BUSINESS_PATH]: 'business-details',
  [CALCULATIONS_PATH]: 'individual-calculations',
  [BALANCE_PATH]: 'self-assessment-accounts',
  [SA_PAYMENTS_PATH]: 'self-assessment-accounts',
  [SA_PENALTIES_PATH]: 'self-assessment-accounts',
  [BISS_PATH]: 'business-income-source-summary'
}

/** The Income Tax sync's fetch through the HTTP client (a batch call, logged with the path template only); not signed up and no obligations are answers, not failures. */
export function hmrcItsaSyncFetch(client: ItsaApiClient): ItsaSyncFetch {
  return async (r) => {
    if (r.endpoint === CALCULATIONS_PATH) assertVersion8()
    try {
      const res = await client.call({
        api: ITSA_APIS[r.endpoint],
        method: 'GET',
        path: r.endpoint,
        params: { nino: r.nino, ...r.params },
        query: r.query,
        connectionId: r.connectionId,
        kind: 'batch',
        userId: r.userId ?? null,
        clientId: r.clientId,
        runId: r.runId,
        signal: r.signal
      })
      return { body: res.nothingHeld || res.body === null ? 'null' : JSON.stringify(res.body), date: res.date ?? null }
    } catch (err) {
      if (isNotEnrolled(err)) return { body: 'null', outcome: 'not_enrolled' }
      if (isNoObligations(err)) return { body: 'null', outcome: 'no_obligations' }
      throw err
    }
  }
}

export interface DueItsaClient {
  clientId: number
  connectionId: number
  /** Who connected the account (`connected_by`); null once that person has been removed. */
  connectedBy: number | null
  /** The `MTD-IT` relationship whose state the look keeps. */
  relationshipId: number
  /** The NINO, opened for the request path only; never stored or logged. */
  nino: string
  /** Main or supporting; null until HMRC has confirmed it, which reads as supporting (nothing main-only is called). */
  agentType: 'main' | 'supporting' | null
  state: ItsaReadState
  lastGood: string | null
  /** 0: an Income Tax obligation due within 14 days or past due at HMRC; 2: never synced; 3: the rest. */
  rank: 0 | 2 | 3
}

/** The Income Tax clients due in this look, in the order they are taken; none while Release 2 is shut in the environment (OD-31). */
export function dueItsaClients(db: Db, environment: HmrcEnvironment, now: Date, o: DueOptions & { productionSubscribed?: boolean } = {}): DueItsaClient[] {
  if (!incomeTaxAvailableIn(environment, o.productionSubscribed)) return []
  const rows = db
    .prepare(
      `SELECT r.id AS relationshipId, r.client_id AS clientId, r.connection_id AS connectionId, k.connected_by AS connectedBy, r.agent_type AS agentType, r.state, c.nino_enc AS ninoEnc
       FROM hmrc_relationships r JOIN hmrc_connections k ON k.id = r.connection_id JOIN clients c ON c.id = r.client_id
       WHERE r.environment = ? AND r.service = 'MTD-IT' AND r.state IN (${ITSA_READ_STATES.map((x) => `'${x}'`).join(', ')}) AND k.status = 'connected' AND k.environment = r.environment
       ORDER BY r.client_id, r.id`
    )
    .all(environment) as Array<{ relationshipId: number; clientId: number; connectionId: number; connectedBy: number | null; agentType: 'main' | 'supporting' | null; state: ItsaReadState; ninoEnc: string | null }>
  const today = todayInLondon(now)
  const soon = new Set(
    (
      db
        .prepare(`SELECT DISTINCT client_id AS id FROM itsa_obligations WHERE environment = ? AND status = 'open' AND gone_since IS NULL AND due_date <= ?`)
        .all(environment, addDays(today, SOON_DAYS)) as Array<{ id: number }>
    ).map((r) => r.id)
  )
  const good = lastGoodSyncs(db, environment, 'MTD-IT')
  const forced = new Set(o.due ?? [])
  const only = o.only ? new Set(o.only) : null
  const threshold = now.getTime() - (o.firstLook ? DUE_AFTER_START_MS : DUE_AFTER_MS)
  const seen = new Set<number>()
  const out: DueItsaClient[] = []
  for (const r of rows) {
    if (seen.has(r.clientId)) continue
    seen.add(r.clientId)
    if (only && !only.has(r.clientId)) continue
    let nino: string
    try {
      nino = ninoOf({ connectionId: r.connectionId, nino: decryptField(r.ninoEnc, SEALED.clientNino) ?? '' })
    } catch {
      continue
    }
    const lastGood = good.get(r.clientId) ?? null
    const due = forced.has(r.clientId) || (only?.has(r.clientId) ?? false) || lastGood === null || Date.parse(lastGood) <= threshold
    if (!due) continue
    out.push({
      clientId: r.clientId,
      connectionId: r.connectionId,
      connectedBy: r.connectedBy,
      relationshipId: r.relationshipId,
      nino,
      agentType: r.agentType,
      state: r.state,
      lastGood,
      rank: soon.has(r.clientId) ? 0 : lastGood === null ? 2 : 3
    })
  }
  return out.sort((a, b) => a.rank - b.rank || (a.lastGood ?? '').localeCompare(b.lastGood ?? '') || a.clientId - b.clientId)
}

/** One Income Tax call a look makes. */
export interface ItsaPlannedCall {
  endpoint: ItsaEndpoint
  /** The path's placeholders other than the NINO. */
  params: Record<string, string>
  /** The query sent to HMRC. */
  send: Record<string, string | undefined>
  /** The query the snapshot is stored under; `taxYear` names the year an answer is read for. */
  key: Record<string, string | undefined>
  window: { from: CivilDate; to: CivilDate } | null
}

/**
 * The calls one look makes for one Income Tax client, in priority order
 * (§27.5): this tax year's quarterly updates (daily; the year is a window
 * fetched in full), the tax return obligation (weekly, daily through
 * January; last year's too while it is an MTD year HMRC has not received),
 * the status (weekly, daily from 6 to 30 April), the businesses list
 * (weekly; each business's own read follows it, itsaBusinessCalls), then,
 * for a main agent only, the penalties (weekly, daily while points are above
 * 0 or a late-payment penalty is accruing), the balance and the payments
 * (weekly) and the calculations (weekly). A supporting agent, or one whose
 * type HMRC has not confirmed, reads none of the main-only four.
 */
export function plannedItsaCalls(db: Db, environment: HmrcEnvironment, clientId: number, agentType: 'main' | 'supporting' | null, now: Date): ItsaPlannedCall[] {
  const today = todayInLondon(now)
  const year = taxYearOf(today)
  const from = taxYearStart(year)!
  const to = taxYearEnd(year)!
  const month = Number(today.slice(5, 7))
  const day = Number(today.slice(8, 10))
  const weekly = (endpoint: SnapshotEndpoint): boolean => {
    const at = lastAnswered(db, environment, clientId, endpoint)
    return at === null || now.getTime() - at >= WEEK_MS
  }
  const calls: ItsaPlannedCall[] = [{ endpoint: QUARTERLY_OBLIGATIONS_PATH, params: {}, send: { fromDate: from, toDate: to }, key: { taxYear: year }, window: { from, to } }]
  if (month === 1 || weekly(TAX_RETURN_OBLIGATIONS_PATH)) {
    const last = taxYearOf(addDays(from, -1))
    const received = db
      .prepare(`SELECT 1 FROM itsa_obligations WHERE client_id = ? AND environment = ? AND kind = 'tax_return' AND tax_year = ? AND status = 'fulfilled' AND gone_since IS NULL`)
      .get(clientId, environment, last)
    if (compareDates(taxYearEnd(last)!, MTD_INCOME_TAX_START) >= 0 && received === undefined) {
      calls.push({ endpoint: TAX_RETURN_OBLIGATIONS_PATH, params: {}, send: { taxYear: last }, key: { taxYear: last }, window: null })
    }
    calls.push({ endpoint: TAX_RETURN_OBLIGATIONS_PATH, params: {}, send: { taxYear: year }, key: { taxYear: year }, window: null })
  }
  if ((month === 4 && day >= 6) || weekly(ITSA_STATUS_PATH)) {
    calls.push({ endpoint: ITSA_STATUS_PATH, params: { taxYear: year }, send: { futureYears: 'true', history: 'false' }, key: { taxYear: year }, window: null })
  }
  if (weekly(BUSINESS_LIST_PATH)) calls.push({ endpoint: BUSINESS_LIST_PATH, params: {}, send: {}, key: {}, window: null })
  if (agentType === 'main') {
    const pen = db
      .prepare('SELECT active_points AS points, lpp_estimated_pence AS accruing FROM sa_penalties WHERE client_id = ? AND environment = ?')
      .get(clientId, environment) as { points: number; accruing: number } | undefined
    if ((pen !== undefined && (pen.points > 0 || pen.accruing > 0)) || weekly(SA_PENALTIES_PATH)) calls.push({ endpoint: SA_PENALTIES_PATH, params: {}, send: {}, key: {}, window: null })
    if (weekly(BALANCE_PATH)) calls.push({ endpoint: BALANCE_PATH, params: {}, send: { onlyOpenItems: 'true', calculateAccruedInterest: 'true' }, key: {}, window: null })
    if (weekly(SA_PAYMENTS_PATH)) calls.push({ endpoint: SA_PAYMENTS_PATH, params: {}, send: {}, key: {}, window: null })
    if (weekly(CALCULATIONS_PATH)) calls.push({ endpoint: CALCULATIONS_PATH, params: { taxYear: year }, send: {}, key: { taxYear: year }, window: null })
  }
  calls.push(...itsaSummaryCalls(db, environment, clientId, now))
  return calls
}

/**
 * The year-to-date summary of each business stored for the client, for this
 * tax year (07 §25.1; OD-73 (a), P8.83g): read once a London day (P8.58c's
 * rule), while the `MTD-IT` relationship is `ok`, for main and supporting
 * agents alike. A business that ceased before the year, or whose type HMRC
 * cannot be asked for (`property_unspecified`), is not read. The businesses
 * never read come first, then the longest unread, so a day's call limit
 * never leaves the same one out. Stored under the business's digest, never
 * its id.
 */
export function itsaSummaryCalls(db: Db, environment: HmrcEnvironment, clientId: number, now: Date): ItsaPlannedCall[] {
  const today = todayInLondon(now)
  const at = lastAnswered(db, environment, clientId, BISS_PATH)
  if (at !== null && compareDates(instantToLondonDate(at), today) >= 0) return []
  const ok = db.prepare(`SELECT 1 FROM hmrc_relationships WHERE client_id = ? AND environment = ? AND service = 'MTD-IT' AND state = 'ok'`).get(clientId, environment)
  if (ok === undefined) return []
  const year = taxYearOf(today)
  const businesses = db
    .prepare(
      `SELECT business_id AS businessId, type_of_business AS type FROM itsa_businesses
       WHERE client_id = ? AND environment = ? AND (cessation_date IS NULL OR cessation_date >= ?) ORDER BY id`
    )
    .all(clientId, environment, taxYearStart(year)!) as Array<{ businessId: string; type: string }>
  const read = db.prepare(
    `SELECT max(fetched_at) AS at FROM hmrc_snapshots WHERE client_id = ? AND environment = ? AND endpoint = ? AND request_key = ? AND state <> 'pending'`
  )
  const calls: Array<{ call: ItsaPlannedCall; last: string }> = []
  for (const b of businesses) {
    const type = BISS_TYPES.find((t) => t === b.type)
    if (type === undefined) continue
    const key = { business: businessKey(b.businessId), taxYear: year, type }
    const last = (read.get(clientId, environment, BISS_PATH, requestKey(key)) as { at: string | null }).at ?? ''
    // HMRC's word for the type in the path: 'self-employment', 'uk-property', 'foreign-property'.
    calls.push({ call: { endpoint: BISS_PATH, params: { typeOfBusiness: type.replaceAll('_', '-'), taxYear: year, businessId: b.businessId }, send: {}, key, window: null }, last })
  }
  // A stable sort: businesses read equally long ago keep HMRC's order.
  return calls.sort((a, b) => a.last.localeCompare(b.last)).map((c) => c.call)
}

/** Each business a list answer names, read in full: stored under its digest, never its id (store.ts businessKey). */
export function itsaBusinessCalls(listBody: string): ItsaPlannedCall[] {
  try {
    const p = parseBody(BUSINESS_LIST_PATH, listBody)
    if (p.endpoint !== BUSINESS_LIST_PATH) return []
    return p.businesses.map((b) => ({ endpoint: BUSINESS_PATH, params: { businessId: b.businessId }, send: {}, key: { business: businessKey(b.businessId) }, window: null }))
  } catch {
    // A list the parser refuses is stored rejected; nothing is read from it.
    return []
  }
}

/** Keeps the relationship's state as this look found it; true when it changed. Inside the caller's transaction. */
function keepItsaState(db: Db, relationshipId: number, state: ItsaReadState | null, now: Date): boolean {
  if (state === null) return false
  const at = now.toISOString()
  return db.prepare('UPDATE hmrc_relationships SET state = ?, state_since = ?, updated_at = ? WHERE id = ? AND state <> ?').run(state, at, at, relationshipId, state).changes > 0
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

function compare(before: Captured, after: Captured, kinds: ReadonlySet<string> = SYNCED_KINDS): Measure {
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
    const synced = kinds.has(b.kind)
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

/** How one client's plan is applied or measured: VAT's kinds and notices by default; an Income Tax unit names its kinds and the relationship state the look found. */
export interface ApplyOptions {
  kinds?: ReadonlySet<string>
  itsa?: { relationshipId: number; state: ItsaReadState | null } | null
}

/** Accepts one client's snapshots and works its deadlines out again; inside the caller's transaction. */
function applyClient(
  db: Db,
  environment: HmrcEnvironment,
  clientId: number,
  results: readonly StageResult[],
  now: Date,
  notices: boolean,
  o: ApplyOptions = {}
): Measure & { stateChanged: boolean } {
  const before = capture(db, clientId)
  const vat = !o.itsa
  // The rows still historic before the plan: one it brings back from history tells the assignee (hmrc.stillOpen, P8.61a).
  const historic = notices && vat ? historicOpenDeadlines(db, clientId) : new Set<number>()
  const stateChanged = o.itsa ? keepItsaState(db, o.itsa.relationshipId, o.itsa.state, now) : false
  acceptClientSnapshots(db, { environment, clientId, results, now })
  regenerateDeadlines(db, clientId, {
    actor: HMRC_ACTOR,
    now,
    trigger: 'sync'
  })
  if (notices && vat) {
    notifyVatPrompts(db, environment, clientId, now)
    notifyStillOpen(db, environment, clientId, historic, now)
  }
  return { ...compare(before, capture(db, clientId), o.kinds ?? SYNCED_KINDS), stateChanged }
}

const ROLLBACK = new Error('dry run')

/** The client's plan worked out and measured in a transaction that is rolled back: nothing is written. */
export function dryRun(db: Db, environment: HmrcEnvironment, clientId: number, results: readonly StageResult[], now: Date, o: ApplyOptions = {}): Measure {
  let out: Measure | null = null
  try {
    db.transaction(() => {
      out = applyClient(db, environment, clientId, results, now, false, o)
      throw ROLLBACK
    })()
  } catch (err) {
    if (err !== ROLLBACK) throw err
  }
  return out!
}

/**
 * Shadow mode (07 §29.4, P8.63): the client's deadlines worked out again as
 * if HMRC fed it (worked out under `all` by feedModeFor(), the setting
 * never written; the plan applied whole, the breaker
 * not splitting it), measured against the deadlines as they stand (the plan
 * without HMRC), in a savepoint that is rolled back: nothing is written. The
 * difference, one entry per step HMRC would take; null when HMRC would not
 * feed the client even at `all`, or would feed it only frozen.
 */
export function shadowPlan(db: Db, environment: HmrcEnvironment, clientId: number, now: Date): DiffEntry[] | null {
  let out: DiffEntry[] | null = null
  try {
    db.transaction(() => {
      const feed = hmrcDeadlineFacts(db, [clientId], todayInLondon(now), { mode: 'all' }).get(clientId)?.hmrc?.vat
      if (feed === undefined || feed === null || feed.state === 'stopped') throw ROLLBACK
      const before = capture(db, clientId)
      feedModeFor(db, 'all', () => regenerateDeadlines(db, clientId, { actor: HMRC_ACTOR, now, trigger: 'sync', whole: true }))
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
  measure?: (db: Db, environment: HmrcEnvironment, clientId: number, results: readonly StageResult[], now: Date, o?: ApplyOptions) => Pick<Measure, 'destructive' | 'openSynced'> & Partial<Measure>
  /**
   * The Income Tax fetch (hmrcItsaSyncFetch); left out, the look reads VAT
   * only. Income Tax is read only where Release 2 is open (OD-31).
   */
  itsaFetch?: ItsaSyncFetch
  /** For tests: whether the production application is subscribed to Income Tax (config.ts by default). */
  productionSubscribed?: boolean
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

/** One client and service a look reads: a VAT client, or an Income Tax one (P8.81). */
type Unit = ({ service: 'MTD-VAT' } & DueClient) | ({ service: 'MTD-IT' } & DueItsaClient)

/** One call of a unit, whatever its service: what is stored, and how it is fetched. */
interface Step {
  endpoint: SnapshotEndpoint
  key: Record<string, string | undefined>
  window: { from: CivilDate; to: CivilDate } | null
  /** For an Income Tax call, the call itself (its business reads follow a list). */
  itsa: ItsaPlannedCall | null
  /** For a VAT call, the query sent. */
  send: Record<string, string | undefined>
}

interface Staged {
  unit: Unit
  results: StageResult[]
  calls: number
  obligationsSeen: number
  /** The Income Tax relationship state the answers gave; null when none said (or a VAT unit). */
  itsaState: ItsaReadState | null
}

const unitOptions = (u: Unit, state: ItsaReadState | null): ApplyOptions =>
  u.service === 'MTD-IT' ? { kinds: ITSA_SYNCED_KINDS, itsa: { relationshipId: u.relationshipId, state } } : {}

const vatStep = (c: PlannedCall): Step => ({ endpoint: c.endpoint, key: c.key, window: c.window, itsa: null, send: c.send })
const itsaStep = (c: ItsaPlannedCall): Step => ({ endpoint: c.endpoint, key: c.key, window: c.window, itsa: c, send: c.send })

/**
 * The units a look calls for, in order, and for each the clients its answers
 * are staged for (P8.65i): due VAT clients sharing a VAT fingerprint on one
 * connection become one read, through the filing client when one is named
 * and in the group, otherwise the lowest id, placed where the group's first
 * client was. Every other unit is read for itself alone.
 */
function sharedReads(db: Db, units: readonly Unit[]): { reads: Unit[]; members: Map<Unit, Unit[]> } {
  const groups = new Map<string, Unit[]>()
  const keyOf = new Map<Unit, string>()
  for (const u of units) {
    if (u.service !== 'MTD-VAT') continue
    const fp = vatFingerprint(u.vrn)
    if (fp === null) continue
    const key = `${u.connectionId}|${fp}`
    keyOf.set(u, key)
    const list = groups.get(key)
    if (list) list.push(u)
    else groups.set(key, [u])
  }
  const filers = getSetting<Record<string, number>>(db, GROUP, FACT_KEYS.vatFilers) ?? {}
  const reads: Unit[] = []
  const members = new Map<Unit, Unit[]>()
  const placed = new Set<string>()
  for (const u of units) {
    const key = keyOf.get(u)
    const group = key === undefined ? undefined : groups.get(key)
    if (key === undefined || group === undefined || group.length < 2) {
      reads.push(u)
      members.set(u, [u])
      continue
    }
    if (placed.has(key)) continue
    placed.add(key)
    const byId = [...group].sort((a, b) => a.clientId - b.clientId)
    const filer = filers[key.slice(key.indexOf('|') + 1)]
    const reader = byId.find((m) => m.clientId === filer) ?? byId[0]
    reads.push(reader)
    members.set(reader, byId)
  }
  return { reads, members }
}

const interval = (fn: () => void, ms: number): { stop: () => void } => {
  const timer = setInterval(fn, ms)
  timer.unref?.()
  return { stop: () => clearInterval(timer) }
}

const add = (t: StepCounts, c: StepCounts): void => {
  for (const k of Object.keys(c) as Array<keyof StepCounts>) t[k] += c[k]
}

function obligationsSeen(bodies: ReadonlyArray<{ endpoint: SnapshotEndpoint; body: string; key?: string }>): number {
  const keys = new Set<string>()
  for (const b of bodies) {
    if (b.endpoint !== OBLIGATIONS_PATH && b.endpoint !== QUARTERLY_OBLIGATIONS_PATH && b.endpoint !== TAX_RETURN_OBLIGATIONS_PATH) continue
    try {
      const p = parseBody(b.endpoint, b.body, b.key ?? '')
      if (p.endpoint === OBLIGATIONS_PATH) for (const o of p.obligations) keys.add(o.periodKey)
      if (p.endpoint === QUARTERLY_OBLIGATIONS_PATH || p.endpoint === TAX_RETURN_OBLIGATIONS_PATH) for (const o of p.obligations) keys.add(`itsa|${o.kind}|${o.businessId ?? o.taxYear}|${o.periodEnd}`)
    } catch {
      // A body the parser refuses is stored rejected; it sees nothing.
    }
  }
  return keys.size
}

/** The kind of the data issue an unreadable answer raises (07 §28, P8.58b). */
export const REJECTED_KIND = 'hmrc_response_rejected'

/** What each stored endpoint is called, in a key and to a person. Never an identifier. */
const ENDPOINT_NAMES: Record<SnapshotEndpoint, { key: string; label: string }> = {
  [OBLIGATIONS_PATH]: { key: 'obligations', label: 'VAT obligations' },
  [LIABILITIES_PATH]: { key: 'liabilities', label: 'liabilities' },
  [PAYMENTS_PATH]: { key: 'payments', label: 'payments' },
  [PENALTIES_PATH]: { key: 'penalties', label: 'penalties' },
  [INFORMATION_PATH]: { key: 'information', label: 'customer information' },
  [QUARTERLY_OBLIGATIONS_PATH]: { key: 'itsa-quarterly', label: 'Income Tax quarterly updates' },
  [TAX_RETURN_OBLIGATIONS_PATH]: { key: 'itsa-tax-return', label: 'Income Tax tax return obligation' },
  [ITSA_STATUS_PATH]: { key: 'itsa-status', label: 'Making Tax Digital for Income Tax status' },
  [BUSINESS_LIST_PATH]: { key: 'itsa-businesses', label: 'Income Tax businesses' },
  [BUSINESS_PATH]: { key: 'itsa-business', label: 'Income Tax business details' },
  [CALCULATIONS_PATH]: { key: 'itsa-calculations', label: 'Income Tax calculations' },
  [BALANCE_PATH]: { key: 'sa-balance', label: 'Self Assessment balance' },
  [SA_PAYMENTS_PATH]: { key: 'sa-payments', label: 'Self Assessment payments' },
  [SA_PENALTIES_PATH]: { key: 'sa-penalties', label: 'Income Tax penalties' },
  [BISS_PATH]: { key: 'itsa-biss', label: 'Income Tax year-to-date summary' }
}

/** The dedupe key of a client's unreadable-answer issue for one endpoint; outside the `hmrc:<clientId>:` prefix applyFacts resolves. */
export const rejectedIssueKey = (clientId: number, endpoint: SnapshotEndpoint): string => `hmrc-sync:${clientId}:rejected:${ENDPOINT_NAMES[endpoint].key}`

/** The issue's title: no VRN, period key, amount or body (07 §29.9). */
export const rejectedIssueTitle = (endpoint: SnapshotEndpoint): string =>
  `HMRC’s ${ENDPOINT_NAMES[endpoint].label} for this client couldn’t be read, so the last good answer is still used. It is tried again at the next look.`

/** Raises one issue per endpoint whose answer this look stored rejected; inside the caller's transaction. */
function raiseRejected(db: Db, clientId: number, results: readonly StageResult[], now: Date): void {
  const seen = new Set<SnapshotEndpoint>()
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
  const done = new Set<SnapshotEndpoint>()
  for (const r of results) {
    if (r.outcome === 'rejected' || rejected.has(r.endpoint) || done.has(r.endpoint)) continue
    if ((state.get(r.snapshotId) as { state: string } | undefined)?.state !== 'accepted') continue
    done.add(r.endpoint)
    resolveIssue(db, rejectedIssueKey(clientId, r.endpoint), null, now)
  }
}

/** HMRC's refusals of a VAT client's obligations that raise a data issue (07 §27.4, §29.9; P8.65e). */
export type VatRefusal = 'insolvent' | 'not_found'

/** HMRC's codes for an insolvent trader, on the VAT obligations (apis/vat.ts maps both to `insolvent`). */
const INSOLVENT_CODES: ReadonlySet<string> = new Set(['RULE_INSOLVENT_TRADER', 'INSOLVENT_TRADER'])
const INSOLVENT_CODES_SQL = [...INSOLVENT_CODES].map((c) => `'${c}'`).join(', ')

/** Each refusal's issue: its kind, how bad, and what a person reads (07 §27.4); no VRN, period key or body. */
export const REFUSAL_ISSUES: Readonly<Record<VatRefusal, { kind: string; severity: IssueSeverity; title: string; detail: string }>> = {
  insolvent: {
    kind: 'hmrc_insolvent',
    severity: 'error',
    title: 'HMRC: insolvent trader. Deadlines stay; an insolvency practitioner may now file.',
    detail: 'HMRC refused this client’s VAT obligations because the trader is insolvent. The last obligations HMRC gave are still used, and nothing is removed.'
  },
  not_found: {
    kind: 'hmrc_not_found',
    severity: 'warning',
    title: 'HMRC has no VAT record for this VAT number. Deregistered, or a wrong number?',
    detail: 'HMRC answered that it holds no VAT obligations for this client’s VAT number. Nothing is removed from the client’s deadlines.'
  }
}

/** The dedupe key of a client's refusal issue; outside the `hmrc:<clientId>:` prefix applyFacts resolves. */
export const refusalIssueKey = (clientId: number, refusal: VatRefusal): string => `hmrc-sync:${clientId}:${REFUSAL_ISSUES[refusal].kind}`

/**
 * Raises the refusal this look's obligations answer gave and resolves the other (both when it gave none), and keeps it as
 * the state of the client's `MTD-VAT` relationships the sync reads: the refusal, or `ok` again when there is none
 * (`state_since` only when the state changes, as keepItsaState() does); inside the caller's transaction.
 */
function keepRefusal(db: Db, environment: HmrcEnvironment, clientId: number, refusal: VatRefusal | null, now: Date, answeredBy: number | null = null, refusedBy: readonly number[] = []): void {
  const at = now.toISOString()
  const state = refusal ?? 'ok'
  // The connections HMRC answered *not authorised* keep that state; the one that answered takes the answer, whatever it was (P8.65t).
  markNotAuthorised(db, environment, clientId, refusedBy, now)
  db.prepare(
    `UPDATE hmrc_relationships SET state = ?, state_since = ?, updated_at = ?
     WHERE environment = ? AND client_id = ? AND service = 'MTD-VAT' AND state <> ?
       AND (state IN (${READ_STATES_SQL}) OR (state = 'not_authorised' AND connection_id IS ?))
       AND connection_id NOT IN (SELECT value FROM json_each(?))`
  ).run(state, at, at, environment, clientId, state, answeredBy, JSON.stringify(refusedBy))
  for (const r of Object.keys(REFUSAL_ISSUES) as VatRefusal[]) {
    const key = refusalIssueKey(clientId, r)
    if (r !== refusal) {
      resolveIssue(db, key, null, now)
      continue
    }
    const issue = REFUSAL_ISSUES[r]
    raiseIssue(db, { dedupeKey: key, source: 'hmrc', kind: issue.kind, severity: issue.severity, title: issue.title, detail: issue.detail, clientId, entity: 'client', entityId: clientId }, now)
  }
  if (refusal !== 'insolvent') return
  // Managers are told once per state change (P8.65n); the notice is not part of the look, so its failure is undone alone and logged.
  try {
    db.transaction(() => notifyInsolvent(db, environment, clientId, now))()
  } catch (err) {
    log().warn('The notice of an insolvent trader couldn’t be sent; the client’s data issue and HMRC state are kept.', err)
  }
}

/**
 * Makes the client's `MTD-VAT` relationships under these connections (all of them when `every`) `not_authorised`,
 * `state_since` only on a change, as keepRefusal() does; inside the caller's transaction (07 §27.4; P8.65t).
 */
function markNotAuthorised(db: Db, environment: HmrcEnvironment, clientId: number, connections: readonly number[], now: Date, every = false): void {
  if (!every && connections.length === 0) return
  const at = now.toISOString()
  db.prepare(
    `UPDATE hmrc_relationships SET state = 'not_authorised', state_since = ?, updated_at = ?
     WHERE environment = ? AND client_id = ? AND service = 'MTD-VAT' AND state IN (${DUE_STATES_SQL}) AND state <> 'not_authorised'
       AND (? = 1 OR connection_id IN (SELECT value FROM json_each(?)))`
  ).run(at, at, environment, clientId, every ? 1 : 0, JSON.stringify(connections))
}

/** What a VAT client's obligations answers say of its VAT number: unknown when every one was a 404 (*nothing held*); undefined when the look read none. */
function obligationsRefusal(bodies: ReadonlyArray<{ step: Step; body: string }>): VatRefusal | null | undefined {
  const read = bodies.filter((b) => b.step.endpoint === OBLIGATIONS_PATH)
  if (read.length === 0) return undefined
  return read.every((b) => b.body === 'null') ? 'not_found' : null
}

/** The kind of the data issue a return HMRC received after the restored backup was made, with no receipt here, raises (07 §28, P8.65h). */
export const RECEIPT_MISSING_KIND = 'hmrc_receipt_missing'

const receiptMissingPrefix = (clientId: number): string => `hmrc-sync:${clientId}:${RECEIPT_MISSING_KIND}:`

/** The dedupe key of one period's missing receipt; outside the `hmrc:<clientId>:` prefix applyFacts resolves. Never a period key. */
export const receiptMissingIssueKey = (clientId: number, periodEnd: CivilDate): string => `${receiptMissingPrefix(clientId)}${periodEnd}`

/** 07 §28's sentence: the period in words and HMRC's received date; no VRN, period key or amount. */
export const receiptMissingTitle = (periodEnd: CivilDate, received: CivilDate): string =>
  `A return for the VAT period ending ${formatCivilDate(periodEnd, 'long')} was received by HMRC on ${formatCivilDate(received, 'long')} but its receipt is not in this database.`

/** The London day the backup the database was last restored from was made (the latest `backup.restore` audit entry); null when it never was, or the entry has no date. */
export function restoredBackupDay(db: Db): CivilDate | null {
  const row = db.prepare("SELECT json_extract(after_json, '$.backup_made') AS made FROM audit_log WHERE action = 'backup.restore' ORDER BY id DESC LIMIT 1").get() as
    | { made: unknown }
    | undefined
  if (row === undefined || typeof row.made !== 'string' || !Number.isFinite(Date.parse(row.made))) return null
  return instantToLondonDate(row.made)
}

/**
 * After a restore: raises one issue per fulfilled obligation HMRC received on
 * or after the day the backup was made with no accepted return here, and
 * resolves the ones that now have one (or no longer qualify); inside the
 * caller's transaction, once the client's obligations are accepted.
 */
function keepReceipts(db: Db, environment: HmrcEnvironment, clientId: number, now: Date): void {
  const since = restoredBackupDay(db)
  const missing = new Set<string>()
  if (since !== null) {
    const rows = db
      .prepare(
        `SELECT o.period_end AS periodEnd, o.received_on AS received FROM vat_obligations o
          WHERE o.client_id = ? AND o.environment = ? AND o.status = 'fulfilled' AND o.gone_since IS NULL AND o.received_on IS NOT NULL AND o.received_on >= ?
            AND NOT EXISTS (SELECT 1 FROM vat_returns r WHERE r.obligation_id = o.id AND r.state = 'accepted')
          ORDER BY o.period_end`
      )
      .all(clientId, environment, since) as Array<{ periodEnd: CivilDate; received: CivilDate }>
    for (const r of rows) {
      const key = receiptMissingIssueKey(clientId, r.periodEnd)
      missing.add(key)
      raiseIssue(
        db,
        {
          dedupeKey: key,
          source: 'hmrc',
          kind: RECEIPT_MISSING_KIND,
          severity: 'warning',
          title: receiptMissingTitle(r.periodEnd, r.received),
          detail: `This database was restored from a backup made on ${formatCivilDate(since, 'long')}, so a return filed after that has no receipt here. The receipt may be kept as a document on the client file.`,
          clientId,
          entity: 'client',
          entityId: clientId
        },
        now
      )
    }
  }
  resolveIssuesNotIn(db, receiptMissingPrefix(clientId), missing, now)
}

/** Whether this look's obligations answers for the client were accepted (or found unchanged from the accepted one), none rejected. */
function obligationsAccepted(db: Db, results: readonly StageResult[]): boolean {
  const read = results.filter((r) => r.endpoint === OBLIGATIONS_PATH)
  if (read.length === 0 || read.some((r) => r.outcome === 'rejected')) return false
  const state = db.prepare('SELECT state FROM hmrc_snapshots WHERE id = ?')
  return read.every((r) => (state.get(r.snapshotId) as { state: string } | undefined)?.state === 'accepted')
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
    const at0 = now()
    const units: Unit[] = dueClients(db, environment, at0, input).map((c) => ({ service: 'MTD-VAT' as const, ...c }))
    // Income Tax (P8.81): its own units, after VAT's of the same rank; never in the first connection's history look.
    if (deps.itsaFetch && input.trigger !== 'backfill') {
      const itsa = dueItsaClients(db, environment, at0, { ...input, productionSubscribed: deps.productionSubscribed })
      for (const c of itsa) units.push({ service: 'MTD-IT', ...c })
      units.sort((a, b) => a.rank - b.rank || (a.lastGood ?? '').localeCompare(b.lastGood ?? '') || a.clientId - b.clientId || (a.service === b.service ? 0 : a.service === 'MTD-VAT' ? -1 : 1))
    }
    // A VAT number several due clients share on one connection is read once (P8.65i).
    const { reads: due, members } = sharedReads(db, units)
    const groupOf = (u: Unit): Unit[] => members.get(u) ?? [u]
    totals.clientsDue = units.length
    progressed()
    const putOffOnce = (id: number): void => {
      if (!putOff.includes(id)) putOff.push(id)
    }
    const putOffGroup = (u: Unit): void => {
      for (const m of groupOf(u)) putOffOnce(m.clientId)
    }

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
      const group = groupOf(c)
      if (halted() || current() !== null) break
      if (readOnly()) {
        stopWith('read_only', READ_ONLY_MESSAGE)
        break
      }
      if (now().getTime() - startedAt >= LOOK_MAX_MS) {
        stopWith('time_limit')
        break
      }
      let steps: Step[] =
        c.service === 'MTD-IT'
          ? plannedItsaCalls(db, environment, c.clientId, c.agentType, now()).map(itsaStep)
          : (input.trigger === 'backfill' ? historyCalls(now()) : plannedCalls(db, environment, c.clientId, now())).map(vatStep)
      const room = input.trigger === 'backfill' ? Infinity : CLIENT_DAY_CALLS - (spent.get(c.clientId) ?? 0)
      if (input.trigger !== 'backfill') steps = room >= (c.service === 'MTD-VAT' ? 2 : 1) ? steps.slice(0, room) : []
      if (steps.length === 0) {
        putOffGroup(c)
        continue
      }
      // The batch's Gov-Client-User-IDs names the person who connected; with them gone, nothing is sent (P8.65g).
      if (c.connectedBy === null) {
        for (const m of group)
          writeClientResult(db, {
            runId,
            environment,
            clientId: m.clientId,
            service: m.service,
            outcome: 'stopped',
            errorCode: CONNECTOR_GONE,
            calls: 0,
            obligationsSeen: 0
          })
        putOffGroup(c)
        continue
      }
      let userId = c.connectedBy
      let connectionId = c.connectionId
      // The client's next connections, tried when HMRC answers its obligations *not authorised* (P8.65t).
      const alternates = c.service === 'MTD-VAT' ? c.alternates.filter((a) => a.connectedBy !== null) : []
      const refusedBy: number[] = []
      if (totals.calls + steps.length > LOOK_MAX_CALLS) {
        stopWith('call_limit')
        break
      }
      const bodies: Array<{ step: Step; body: string }> = []
      let made = 0
      let failure: { code: string; serverError: boolean } | null = null
      let refused: VatRefusal | null = null
      let itsaState: ItsaReadState | null = null
      let notEnrolled = false
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i]
        if (halted() || !leaseHeld()) break
        const wait = lastCall + PACE_MS - now().getTime()
        if (wait > 0) await sleep(wait)
        if (halted() || !leaseHeld()) break
        let res: ItsaSyncResponse
        lastCall = now().getTime()
        try {
          if (c.service === 'MTD-IT') {
            const call = step.itsa!
            res = await deps.itsaFetch!({
              environment,
              connectionId,
              nino: c.nino,
              clientId: c.clientId,
              runId,
              endpoint: call.endpoint,
              params: call.params,
              query: call.send,
              userId,
              signal: abort.signal
            })
          } else {
            res = await deps.fetch({
              environment,
              connectionId,
              vrn: c.vrn,
              clientId: c.clientId,
              runId,
              endpoint: step.endpoint as VatEndpoint,
              query: step.send,
              userId,
              signal: abort.signal
            })
          }
        } catch (err) {
          made++
          if (halted()) break
          // A year-to-date summary HMRC refuses for one business is left out; the client's other answers stand (P8.83g).
          if (step.endpoint === BISS_PATH && err instanceof HmrcCallError && SUMMARY_SKIPS.has(err.outcome) && !err.stopsRun) {
            steps.splice(i--, 1)
            continue
          }
          if (err instanceof HmrcCallError) {
            failure = {
              code: errorCodeOf(err),
              serverError: err.outcome === 'server-error'
            }
            if (c.service === 'MTD-VAT' && step.endpoint === OBLIGATIONS_PATH && INSOLVENT_CODES.has(err.hmrc?.code ?? '')) refused = 'insolvent'
            if (c.service === 'MTD-VAT' && step.endpoint === OBLIGATIONS_PATH && err.outcome === 'not-authorised') {
              refusedBy.push(connectionId)
              const next = alternates.shift()
              if (next !== undefined && next.connectedBy !== null && totals.calls + made + (steps.length - i) <= LOOK_MAX_CALLS) {
                // Asked again under the next connection; the answer before counts as a call made.
                connectionId = next.connectionId
                userId = next.connectedBy
                failure = null
                i--
                continue
              }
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
        if (step.endpoint === BISS_PATH && res.outcome === 'not_enrolled') {
          // Said by a summary alone it stores nothing, asks for no more summaries and leaves the relationship,
          // and so the deadlines, to the obligations' own answer (P8.83g).
          steps = steps.filter((x, k) => k < i || x.endpoint !== BISS_PATH)
          i--
          continue
        }
        if (c.service === 'MTD-IT') {
          // Not signed up: the relationship says so, and nothing more is read for the client (§27.3).
          if (res.outcome === 'not_enrolled') {
            itsaState = 'not_enrolled'
            notEnrolled = true
            break
          }
          if (step.endpoint === QUARTERLY_OBLIGATIONS_PATH) itsaState = res.outcome === 'no_obligations' ? 'no_obligations' : 'ok'
          if (step.endpoint === BUSINESS_LIST_PATH) {
            const reads = itsaBusinessCalls(res.body).map(itsaStep)
            steps.splice(i + 1, 0, ...reads)
            if (steps.length > room) steps = steps.slice(0, room)
            if (totals.calls + steps.length > LOOK_MAX_CALLS) steps = steps.slice(0, Math.max(i + 1, LOOK_MAX_CALLS - totals.calls))
          }
        }
        bodies.push({ step, body: res.body })
      }
      totals.calls += made
      spent.set(c.clientId, (spent.get(c.clientId) ?? 0) + made)
      if (halted()) break
      if (current()?.reason === 'read_only' || clock) {
        if (made > 0)
          writeClientResult(db, {
            runId,
            environment,
            clientId: c.clientId,
            service: c.service,
            outcome: 'stopped',
            calls: made,
            obligationsSeen: 0
          })
        break
      }
      if (failure !== null || (!notEnrolled && bodies.length < steps.length)) {
        if (refused !== null) {
          const at = now()
          db.transaction(() => {
            for (const m of group) keepRefusal(db, environment, m.clientId, refused, at, connectionId, refusedBy)
          })()
        } else if (refusedBy.length > 0) {
          // The connections that refused the obligations as not authorised; all of them, when none is left to try, so the feed stops (07 §27.4; P8.65t).
          const at = now()
          const everyOne = failure !== null && refusedBy[refusedBy.length - 1] === connectionId && alternates.length === 0
          db.transaction(() => {
            for (const m of group) markNotAuthorised(db, environment, m.clientId, refusedBy, at, everyOne)
          })()
        }
        for (const m of group) {
          writeClientResult(db, {
            runId,
            environment,
            clientId: m.clientId,
            service: m.service,
            outcome: 'failed',
            errorCode: failure?.code ?? 'STOPPED',
            calls: m === c ? made : 0,
            obligationsSeen: 0
          })
          totals.clientsDone++
          progressed()
        }
        if (failure?.serverError && ++errorClients >= ERROR_CLIENTS_STOP) stopWith('error', 'HMRC answered with server errors for five clients; the rest stay due.')
        continue
      }
      try {
        const at = now()
        const service: HmrcService = c.service
        // Each client of a shared number gets the answers as its own snapshots (P8.65i).
        const refusal = c.service === 'MTD-VAT' ? obligationsRefusal(bodies) : undefined
        const results = db.transaction(() =>
          group.map((m) => {
            const stored = bodies.map((b) =>
              stageResponse(
                db,
                {
                  environment,
                  clientId: m.clientId,
                  service,
                  runId,
                  endpoint: b.step.endpoint,
                  query: b.step.key,
                  window: b.step.window,
                  body: b.body
                },
                at
              )
            )
            raiseRejected(db, m.clientId, stored, at)
            if (refusal !== undefined) keepRefusal(db, environment, m.clientId, refusal, at, connectionId, refusedBy)
            return stored
          })
        )()
        const seen = obligationsSeen(bodies.map((b) => ({ endpoint: b.step.endpoint, body: b.body, key: requestKey(b.step.key) })))
        group.forEach((m, k) =>
          staged.push({
            unit: m,
            results: results[k],
            calls: m === c ? made : 0,
            obligationsSeen: seen,
            itsaState
          })
        )
      } catch (err) {
        if (!isBusyError(err)) throw err
        putOffGroup(c)
      }
    }
    for (; next < due.length; next++) putOffGroup(due[next])

    if (halted() || current()?.reason === 'read_only' || clock) {
      for (const s of staged) putOffOnce(s.unit.clientId)
      return
    }

    // ── The breaker: the look's destructive steps, before anything applies ──
    const measure = deps.measure ?? dryRun
    const measured = new Map<Staged, ReturnType<NonNullable<SyncDeps['measure']>>>()
    let destructive = 0
    let open = 0
    // Clients the per-client breaker would hold: a mass change of few rows a client (P8.65q).
    let heldClients = 0
    for (const s of [...staged]) {
      try {
        const m = measure(db, environment, s.unit.clientId, s.results, now(), unitOptions(s.unit, s.itsaState))
        measured.set(s, m)
        destructive += m.destructive
        open += m.openSynced
        if ((m.counts?.held ?? 0) > 0) heldClients++
      } catch (err) {
        if (!isBusyError(err)) throw err
        staged.splice(staged.indexOf(s), 1)
        putOffOnce(s.unit.clientId)
      }
    }
    const heldBySteps = destructive > RUN_MAX_STEPS || (destructive > 0 && destructive > RUN_MAX_SHARE * open)
    runHeld = heldBySteps || (heldClients >= RUN_MIN_HELD_CLIENTS && heldClients > RUN_MAX_SHARE * staged.length)
    if (runHeld) {
      // Why the look was held, on each held result, for the held-run notice (P8.65w).
      const heldCode = heldBySteps ? RUN_HELD_STEPS_CODE : RUN_HELD_CLIENTS_CODE
      for (const s of staged) {
        const m = measured.get(s)!
        const ids = s.results.filter((r) => r.outcome === 'pending').map((r) => r.snapshotId)
        db.transaction(() => {
          holdSnapshots(db, ids, now())
          const counts = { ...(m.counts ?? noSteps()), held: m.destructive }
          writeClientResult(db, {
            runId,
            environment,
            clientId: s.unit.clientId,
            service: s.unit.service,
            outcome: 'held',
            errorCode: heldCode,
            calls: s.calls,
            obligationsSeen: s.obligationsSeen,
            counts,
            diff: m.diff
          })
        })()
        totals.held += m.destructive
        totals.clientsDone++
        progressed()
        if (!held.includes(s.unit.clientId)) held.push(s.unit.clientId)
      }
      return
    }

    // ── Phase 2: per client, one short transaction ──
    // Shadow mode (§29.4): HMRC's plan is measured, never applied, while the setting is off.
    const shadow = input.trigger !== 'backfill' && feedsDeadlines(db) === 'off'
    for (let i = 0; i < staged.length; i++) {
      const s = staged[i]
      if (halted()) {
        for (const r of staged.slice(i)) putOffOnce(r.unit.clientId)
        break
      }
      if (readOnly()) {
        stopWith('read_only', READ_ONLY_MESSAGE)
        for (const r of staged.slice(i)) putOffOnce(r.unit.clientId)
        break
      }
      if (!leaseHeld()) {
        for (const r of staged.slice(i)) putOffOnce(r.unit.clientId)
        break
      }
      const id = s.unit.clientId
      try {
        const m = db.transaction(() => {
          const m = applyClient(db, environment, id, s.results, now(), true, unitOptions(s.unit, s.itsaState))
          resolveReadable(db, id, s.results, now())
          if (s.unit.service === 'MTD-VAT' && obligationsAccepted(db, s.results)) keepReceipts(db, environment, id, now())
          const unchanged = !m.stateChanged && s.results.every((r) => r.outcome === 'unchanged') && m.diff.length === 0 && Object.values(m.counts).every((n) => n === 0)
          const differences = shadow && s.unit.service === 'MTD-VAT' ? shadowPlan(db, environment, id, now()) : null
          writeClientResult(db, {
            runId,
            environment,
            clientId: id,
            service: s.unit.service,
            // A client the per-client breaker held is `held` (05_Schema §6.9.10, P8.65v).
            outcome: differences !== null ? 'shadow' : m.counts.held > 0 ? 'held' : unchanged ? 'unchanged' : 'applied',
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
        if (!applied.includes(id)) applied.push(id)
      } catch (err) {
        if (!isBusyError(err)) throw err
        putOffOnce(id)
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
