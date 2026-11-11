/**
 * Shadow mode, its sign-off and the held changes (07 §29.4, §27.1 the
 * circuit breaker, §29.11; OD-42, OD-47; C10.13, P8.63).
 *
 *   the ledger    while `hmrc.feedsDeadlines` is `off`, every look stores,
 *                 per client HMRC would feed, the difference between the plan
 *                 with HMRC's facts and the plan without them, outcome
 *                 `shadow` (service.ts, shadowPlan()). Every planned insert,
 *                 close, supersede, remove, rekey and due-date move is one
 *                 entry of the result's diff.
 *   shadowDiff()  *What HMRC would change*, client by client (managers and
 *                 partners): each shadow result with its entries, and
 *                 whether each is explained.
 *   markExplained()
 *                 a partner, with the password just entered, marks entries
 *                 *explained*, with an optional note; the mark is kept on the
 *                 entry itself (who, when, the note) and audited.
 *   shadowLedger()
 *                 per client: the shadow looks run with the rules and parser
 *                 in use now, the first of them, the differences and how many
 *                 are not yet explained, and whether it is ready.
 *   signOffShadow()
 *                 enforced here, in main: a partner, with the password just
 *                 entered, signs off the clients concerned (the chosen pilot
 *                 clients, or every client HMRC would feed for `all`) only
 *                 when the ledger shows, for each, at least SHADOW_MIN_DAYS
 *                 days and SHADOW_MIN_RUNS looks with every difference
 *                 explained. Recorded in the audit (who, when, the run ids)
 *                 and kept in the settings (signOffs()) for the feed setting
 *                 to check (P8.63a). It changes no setting itself.
 *   heldChanges() what the breaker holds for a partner (managers read only):
 *                 per client, the snapshots a held look left `held` with the
 *                 diff it planned, and the deadline changes the per-client
 *                 breaker held (open `hmrc_change_held` issues).
 *   acceptHeld()  a partner, with the password just entered: the client's
 *                 held snapshots are accepted and its deadlines worked out
 *                 again whole (the breaker does not split an accepted plan),
 *                 so the held changes apply; audited.
 *   rejectHeld()  a partner, with the password just entered: the client's
 *                 held snapshots are rejected and its held deadline changes
 *                 dropped; nothing changes in its deadlines. A rejected
 *                 answer is remembered by its content (OD-71, 07 §27.1):
 *                 the next look asks HMRC again, and the same answer is not
 *                 staged or held again until HMRC's answer or the client's
 *                 record changes (store.ts, rejectionReason()); audited.
 *   rejectedChanges()
 *                 the rejections still in force, for *Held changes* to show
 *                 as "rejected on {date}" (OD-71): per client and decision,
 *                 when, by whom, the note, how many of HMRC's answers and
 *                 which deadline changes. One is gone once HMRC's answer or
 *                 the client's record has changed.
 *
 * Nothing here calls HMRC. Entries name a period by its end date, never by a
 * period key.
 */
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { DEADLINE_RULES_VERSION } from '@shared/domain/deadlines'
import { recordChange } from '../../../access/audit'
import { resolveIssue } from '../../../access/issues'
import { requireRecentReauth, type ReauthContext } from '../../../auth/reauth'
import type { Db } from '../../../db/connection'
import type { HmrcSyncClientResultsRow, HmrcSyncRunsRow } from '../../../db/schema.generated'
import { getSetting, setSetting } from '../../../db/settings'
import { conflict, forbidden, invalid, notFound } from '../../../ipc/errors'
import { heldIssueKey, hmrcIssuePrefix, regenerateDeadlines } from '../../../records/compliance'
import type { HmrcEnvironment } from '../config'
import { currentEnvironment, GROUP } from '../settings'
import type { DiffEntry } from './ledger'
import { acceptClientSnapshots, PARSER_VERSION, partnerRejection, recordMark, REJECTED_BY, rejectionReason, type StageResult, type StoredEndpoint } from './store'

/** The sign-off needs at least this many days of shadow looks for each client concerned… */
export const SHADOW_MIN_DAYS = 14
/** …and at least this many shadow looks. */
export const SHADOW_MIN_RUNS = 10
/** The settings key, in the 'hmrc' group, the sign-offs are kept under (newest last). */
export const SIGN_OFF_KEY = 'shadow_sign_offs'
/** How many sign-offs the settings keep. */
export const SIGN_OFF_KEEP = 50
/** A note on an explanation or a rejection is at most this long. */
export const NOTE_MAX = 500

const DAY_MS = 86_400_000

/** Who marked a difference explained, when, and why. */
export interface Explained {
  by: number
  byName: string
  at: string
  note: string | null
}

/** A shadow difference as the ledger keeps it: the step, and its explanation once a partner has given one. */
export type ShadowDiffEntry = DiffEntry & { explained?: Explained }

/** One client's shadow result of one look. */
export interface ShadowResult {
  resultId: number
  runId: number
  clientId: number
  startedAt: string
  diff: ShadowDiffEntry[]
}

export interface ShadowLedgerLine {
  clientId: number
  /** The shadow looks run with the rules and parser in use now. */
  runIds: number[]
  /** When the first of them started, or null when there is none. */
  since: string | null
  /** Whole days from the first to now. */
  days: number
  differences: number
  unexplained: number
  ready: boolean
  /** Why it is not ready, in words; null when it is. */
  why: string | null
}

export type SignOffScope = 'pilot' | 'all'

/** One recorded sign-off. */
export interface ShadowSignOff {
  environment: HmrcEnvironment
  scope: SignOffScope
  clientIds: number[]
  runIds: number[]
  by: number
  byName: string
  at: string
  rulesVersion: string
  parserVersion: string
}

/** What a partner may accept or reject for one client. */
export interface HeldChange {
  clientId: number
  clientName: string
  /** Snapshots a held look left waiting. */
  snapshots: number
  /** The looks that held them. */
  runIds: number[]
  /** The steps the held look would have taken (its diff). */
  diff: DiffEntry[]
  /** Deadline changes the per-client breaker held, each in words. */
  steps: Array<{ deadlineId: number; detail: string | null }>
}

/** A rejection still in force for one client: one decision of a partner's (OD-71). */
export interface RejectedChange {
  clientId: number
  clientName: string
  /** When the partner rejected. */
  at: string
  byName: string
  note: string | null
  /** HMRC's answers the rejection keeps from being staged again. */
  snapshots: number
  /** The deadline changes it keeps from being held again, each in words. */
  steps: Array<{ deadlineId: number; detail: string | null }>
}

const assertManager = (actor: Actor, what: string): void => {
  if (!roleAtLeast(actor.role, 'manager')) throw forbidden(`Only a manager or a partner can ${what}.`)
}

const assertPartner = (actor: Actor, ctx: ReauthContext, what: string): void => {
  if (!roleAtLeast(actor.role, 'partner')) throw forbidden(`Only a partner can ${what}.`)
  requireRecentReauth(ctx, what)
}

const noteOf = (note: string | null | undefined): string | null => {
  if (note === null || note === undefined) return null
  const t = note.trim()
  if (t.length === 0) return null
  if (t.length > NOTE_MAX) throw invalid(`Keep the note to ${NOTE_MAX} characters.`, 'note')
  return t
}

function diffOf(text: string): ShadowDiffEntry[] {
  try {
    const v: unknown = JSON.parse(text)
    return Array.isArray(v) ? (v as ShadowDiffEntry[]) : []
  } catch {
    return []
  }
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

// ── The shadow ledger ───────────────────────────────────────────────────────

/** A shadow result as shadowRows reads it, with its run's start joined in. */
type ResultRow = Pick<HmrcSyncClientResultsRow, 'id' | 'run_id' | 'client_id' | 'diff'> & Pick<HmrcSyncRunsRow, 'started_at'>

/** The shadow results of these clients (all when null) in the environment, run with the rules and parser in use now, oldest first. */
function shadowRows(db: Db, environment: HmrcEnvironment, clientIds: readonly number[] | null): ResultRow[] {
  const only = clientIds === null ? '' : 'AND r.client_id IN (SELECT value FROM json_each(?))'
  const args: unknown[] = [environment, DEADLINE_RULES_VERSION, PARSER_VERSION]
  if (clientIds !== null) args.push(JSON.stringify(clientIds))
  return db
    .prepare(
      `SELECT r.id, r.run_id, r.client_id, s.started_at, r.diff FROM hmrc_sync_client_results r JOIN hmrc_sync_runs s ON s.id = r.run_id
       WHERE r.environment = ? AND r.service = 'MTD-VAT' AND r.outcome = 'shadow' AND s.rules_version = ? AND s.parser_version = ? ${only}
       ORDER BY s.started_at, r.run_id, r.client_id`
    )
    .all(...args) as ResultRow[]
}

/** *What HMRC would change*: the shadow results, client by client, newest look first (managers and partners). */
export function shadowDiff(db: Db, actor: Actor, i: { environment?: HmrcEnvironment; clientId?: number | null; unexplainedOnly?: boolean } = {}): ShadowResult[] {
  assertManager(actor, 'see what HMRC would change')
  const environment = i.environment ?? currentEnvironment(db)
  const rows = shadowRows(db, environment, i.clientId === undefined || i.clientId === null ? null : [i.clientId])
  const out = rows.map((r) => ({ resultId: r.id, runId: r.run_id, clientId: r.client_id, startedAt: r.started_at, diff: diffOf(r.diff) }))
  return (i.unexplainedOnly ? out.filter((r) => r.diff.some((e) => !e.explained)) : out).reverse()
}

/**
 * A partner marks differences of one shadow result explained (all of them,
 * or the entries given by their place in the diff), with an optional note.
 * Entries already explained keep their first explanation. Returns how many
 * were marked now.
 */
export function markExplained(
  db: Db,
  actor: Actor,
  ctx: ReauthContext,
  i: { resultId: number; entries?: readonly number[] | null; note?: string | null; now: Date }
): { explained: number } {
  assertPartner(actor, ctx, 'mark a difference explained')
  const note = noteOf(i.note)
  return db.transaction(() => {
    const row = db.prepare(`SELECT id, client_id, outcome, diff FROM hmrc_sync_client_results WHERE id = ?`).get(i.resultId) as
      | { id: number; client_id: number; outcome: string; diff: string }
      | undefined
    if (row === undefined || row.outcome !== 'shadow') throw notFound('That shadow result no longer exists.')
    const diff = diffOf(row.diff)
    const wanted = i.entries === undefined || i.entries === null ? diff.map((_, k) => k) : [...new Set(i.entries)]
    for (const k of wanted) if (!Number.isInteger(k) || k < 0 || k >= diff.length) throw invalid('That difference is not in this result.', 'entries')
    const mark: Explained = { by: actor.id, byName: actor.name, at: i.now.toISOString(), note }
    let explained = 0
    const steps: string[] = []
    for (const k of wanted) {
      if (diff[k].explained) continue
      diff[k] = { ...diff[k], explained: mark }
      explained++
      steps.push(`${diff[k].change} ${diff[k].kind} ${diff[k].periodEnd}`)
    }
    if (explained === 0) return { explained }
    db.prepare('UPDATE hmrc_sync_client_results SET diff = ? WHERE id = ?').run(JSON.stringify(diff), row.id)
    recordChange(
      db,
      actor,
      {
        action: 'hmrc.shadowExplained',
        entity: 'client',
        entityId: row.client_id,
        clientId: row.client_id,
        summary: `Marked ${plural(explained, 'difference', 'differences')} HMRC would make explained${note ? `: ${note}` : ''}`,
        after: { resultId: row.id, steps }
      },
      i.now
    )
    return { explained }
  })()
}

/** Per client, what the shadow ledger shows towards the sign-off (see the header). */
export function shadowLedger(db: Db, environment: HmrcEnvironment, clientIds: readonly number[], now: Date): ShadowLedgerLine[] {
  const rows = shadowRows(db, environment, clientIds)
  return [...new Set(clientIds)].map((clientId): ShadowLedgerLine => {
    const own = rows.filter((r) => r.client_id === clientId)
    const runIds = [...new Set(own.map((r) => r.run_id))]
    const since = own[0]?.started_at ?? null
    const days = since === null ? 0 : Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / DAY_MS))
    let differences = 0
    let unexplained = 0
    for (const r of own) {
      for (const e of diffOf(r.diff)) {
        differences++
        if (!e.explained) unexplained++
      }
    }
    const why: string[] = []
    if (runIds.length < SHADOW_MIN_RUNS) why.push(`${plural(runIds.length, 'shadow look', 'shadow looks')} of the ${SHADOW_MIN_RUNS} needed`)
    if (days < SHADOW_MIN_DAYS) why.push(`${plural(days, 'day', 'days')} of shadow looks of the ${SHADOW_MIN_DAYS} needed`)
    if (unexplained > 0) why.push(`${plural(unexplained, 'difference', 'differences')} not explained`)
    return { clientId, runIds, since, days, differences, unexplained, ready: why.length === 0, why: why.length ? why.join('; ') : null }
  })
}

/** The clients `all` concerns: every client with an authorised VAT relationship in the environment whose identity is confirmed. */
function everyFedClient(db: Db, environment: HmrcEnvironment): number[] {
  return (
    db
      .prepare(
        `SELECT DISTINCT r.client_id AS id FROM hmrc_relationships r JOIN clients c ON c.id = r.client_id
         WHERE r.environment = ? AND r.service = 'MTD-VAT' AND r.state = 'ok' AND r.identity_confirmed_at IS NOT NULL ORDER BY r.client_id`
      )
      .all(environment) as Array<{ id: number }>
  ).map((r) => r.id)
}

/** The sign-offs recorded so far, oldest first (P8.63a reads them before the feed moves on). */
export function signOffs(db: Db, environment?: HmrcEnvironment): ShadowSignOff[] {
  const v = getSetting<unknown>(db, GROUP, SIGN_OFF_KEY)
  const list = Array.isArray(v) ? (v as ShadowSignOff[]) : []
  return environment === undefined ? list : list.filter((s) => s.environment === environment)
}

/**
 * The sign-off of shadow mode for the clients concerned (see the header).
 * Refused, with the clients that fall short and why, unless every one of
 * them has at least SHADOW_MIN_DAYS days and SHADOW_MIN_RUNS shadow looks
 * with every difference explained.
 */
export function signOffShadow(
  db: Db,
  actor: Actor,
  ctx: ReauthContext,
  i: { environment?: HmrcEnvironment; scope: SignOffScope; clientIds?: readonly number[] | null; now: Date }
): ShadowSignOff {
  assertPartner(actor, ctx, 'sign off shadow mode')
  if (i.scope !== 'pilot' && i.scope !== 'all') throw invalid('Choose the pilot clients or every client.', 'scope')
  const environment = i.environment ?? currentEnvironment(db)
  return db.transaction(() => {
    const clientIds = i.scope === 'all' ? everyFedClient(db, environment) : [...new Set(i.clientIds ?? [])]
    if (clientIds.length === 0) throw invalid(i.scope === 'all' ? 'No client is ready for HMRC to feed its deadlines.' : 'Choose the pilot clients to sign off.', 'clientIds')
    const lines = shadowLedger(db, environment, clientIds, i.now)
    const short = lines.filter((l) => !l.ready)
    if (short.length > 0) {
      const names = db.prepare('SELECT name FROM clients WHERE id = ?')
      const first = short
        .slice(0, 3)
        .map((l) => `${(names.get(l.clientId) as { name: string } | undefined)?.name ?? `Client ${l.clientId}`}: ${l.why}`)
        .join('. ')
      throw conflict(
        `Shadow mode can’t be signed off yet: ${plural(short.length, 'client falls', 'clients fall')} short. ${first}${short.length > 3 ? '. …' : ''}.`,
        'clientIds'
      )
    }
    const runIds = [...new Set(lines.flatMap((l) => l.runIds))].sort((a, b) => a - b)
    const signOff: ShadowSignOff = {
      environment,
      scope: i.scope,
      clientIds,
      runIds,
      by: actor.id,
      byName: actor.name,
      at: i.now.toISOString(),
      rulesVersion: DEADLINE_RULES_VERSION,
      parserVersion: PARSER_VERSION
    }
    setSetting(db, GROUP, SIGN_OFF_KEY, [...signOffs(db), signOff].slice(-SIGN_OFF_KEEP), actor.id)
    recordChange(
      db,
      actor,
      {
        action: 'hmrc.shadowSignOff',
        entity: 'settings',
        entityId: `${GROUP}.${SIGN_OFF_KEY}`,
        summary: `Signed off HMRC’s shadow mode for ${plural(clientIds.length, 'client', 'clients')} (${i.scope === 'all' ? 'every client' : 'the pilot'}) over ${plural(runIds.length, 'look', 'looks')}`,
        after: { environment, scope: i.scope, clientIds, runIds }
      },
      i.now
    )
    return signOff
  })()
}

// ── Held changes ────────────────────────────────────────────────────────────

interface HeldSnapshot {
  id: number
  client_id: number
  run_id: number | null
  endpoint: string
}

/** Held snapshots, less any older than its slot's accepted answer (stale: never shown or accepted). */
const heldSnapshots = (db: Db, environment: HmrcEnvironment, clientId: number | null): HeldSnapshot[] =>
  db
    .prepare(
      `SELECT h.id, h.client_id, h.run_id, h.endpoint FROM hmrc_snapshots h WHERE h.environment = ? AND h.state = 'held' ${clientId === null ? '' : 'AND h.client_id = ?'}
         AND NOT EXISTS (SELECT 1 FROM hmrc_snapshots a WHERE a.client_id = h.client_id AND a.environment = h.environment AND a.endpoint = h.endpoint
           AND a.request_key = h.request_key AND a.state = 'accepted' AND (a.fetched_at > h.fetched_at OR (a.fetched_at = h.fetched_at AND a.id > h.id)))
         ORDER BY h.client_id, h.id`
    )
    .all(...(clientId === null ? [environment] : [environment, clientId])) as HeldSnapshot[]

/** The open issues of the deadline changes the per-client breaker held for these clients (all when null). */
function heldSteps(db: Db, clientId: number | null): Array<{ key: string; clientId: number; deadlineId: number; detail: string | null; content: string | null }> {
  const rows = db
    .prepare(
      `SELECT dedupe_key AS key, client_id AS clientId, detail, field AS content FROM data_issues
       WHERE kind = 'hmrc_change_held' AND status IN ('open', 'in_progress') ${clientId === null ? '' : 'AND client_id = ?'} ORDER BY client_id, id`
    )
    .all(...(clientId === null ? [] : [clientId])) as Array<{ key: string; clientId: number; detail: string | null; content: string | null }>
  return rows
    .map((r) => ({ ...r, deadlineId: Number(r.key.slice(`${hmrcIssuePrefix(r.clientId)}held:`.length)) }))
    .filter((r) => r.key === heldIssueKey(r.clientId, r.deadlineId))
}

/** What the breaker holds, client by client (managers read only; partners accept or reject). */
export function heldChanges(db: Db, actor: Actor, i: { environment?: HmrcEnvironment } = {}): HeldChange[] {
  assertManager(actor, 'see the changes held for a partner')
  const environment = i.environment ?? currentEnvironment(db)
  const out = new Map<number, HeldChange>()
  const names = db.prepare('SELECT name FROM clients WHERE id = ?')
  const entry = (clientId: number): HeldChange => {
    let e = out.get(clientId)
    if (e === undefined) {
      e = { clientId, clientName: (names.get(clientId) as { name: string } | undefined)?.name ?? '', snapshots: 0, runIds: [], diff: [], steps: [] }
      out.set(clientId, e)
    }
    return e
  }
  const planned = db.prepare(`SELECT diff FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ? AND outcome = 'held'`)
  for (const s of heldSnapshots(db, environment, null)) {
    const e = entry(s.client_id)
    e.snapshots++
    if (s.run_id !== null && !e.runIds.includes(s.run_id)) {
      e.runIds.push(s.run_id)
      const r = planned.get(s.run_id, s.client_id) as { diff: string } | undefined
      if (r) e.diff.push(...diffOf(r.diff).map(({ explained: _explained, ...d }) => d))
    }
  }
  for (const s of heldSteps(db, null)) entry(s.clientId).steps.push({ deadlineId: s.deadlineId, detail: s.detail })
  return [...out.values()].sort((a, b) => a.clientId - b.clientId)
}

/** Who rejected and why, read back from the words of a partner's `reject_reason` ("Rejected by {name}: {note}"). */
function rejectedBy(text: string): { byName: string; note: string | null } {
  const rest = text.slice(REJECTED_BY.length)
  const cut = rest.indexOf(': ')
  return cut < 0 ? { byName: rest, note: null } : { byName: rest.slice(0, cut), note: rest.slice(cut + 2) }
}

/**
 * The rejections still in force, client by client, newest first within a
 * client (managers and partners; OD-71). An answer's rejection is in force
 * while it is the last answer decided for its client, endpoint and request
 * (bodies the parser refused aside) and the client's record is as it was
 * (the rule store.ts stages by); a deadline change's, while its resolved
 * issue keeps the `rejected` key (compliance's applyFacts renames it once
 * the plan no longer has the step). The answers and deadline changes of one
 * decision share its time and are one entry.
 */
export function rejectedChanges(db: Db, actor: Actor, i: { environment?: HmrcEnvironment } = {}): RejectedChange[] {
  assertManager(actor, 'see the changes a partner rejected')
  const environment = i.environment ?? currentEnvironment(db)
  const out = new Map<string, RejectedChange>()
  const names = db.prepare('SELECT name FROM clients WHERE id = ?')
  const entry = (clientId: number, at: string, who: () => { byName: string; note: string | null }): RejectedChange => {
    const key = `${clientId}|${at}`
    let e = out.get(key)
    if (e === undefined) {
      e = { clientId, clientName: (names.get(clientId) as { name: string } | undefined)?.name ?? '', at, ...who(), snapshots: 0, steps: [] }
      out.set(key, e)
    }
    return e
  }

  // HMRC's answers: the decided snapshots of every slot a partner has rejected in, newest first within a slot.
  const rows = db
    .prepare(
      `SELECT h.client_id AS clientId, h.endpoint, h.request_key AS requestKey, h.state, h.reject_reason AS reason, h.decided_at AS decidedAt, h.fetched_at AS fetchedAt
       FROM hmrc_snapshots h WHERE h.environment = ? AND h.state <> 'pending'
         AND EXISTS (SELECT 1 FROM hmrc_snapshots r WHERE r.client_id = h.client_id AND r.environment = h.environment AND r.endpoint = h.endpoint
           AND r.request_key = h.request_key AND r.state = 'rejected' AND substr(r.reject_reason, 1, ?) = ?)
       ORDER BY h.client_id, h.endpoint, h.request_key, h.id DESC`
    )
    .all(environment, REJECTED_BY.length, REJECTED_BY) as Array<{ clientId: number; endpoint: string; requestKey: string; state: string; reason: string | null; decidedAt: string | null; fetchedAt: string }>
  const marks = new Map<number, string>()
  const markOf = (clientId: number): string => {
    let m = marks.get(clientId)
    if (m === undefined) {
      m = recordMark(db, clientId)
      marks.set(clientId, m)
    }
    return m
  }
  let slot = ''
  for (const row of rows) {
    const key = `${row.clientId}|${row.endpoint}|${row.requestKey}`
    if (key === slot) continue
    const rejection = row.state === 'rejected' ? partnerRejection(row.reason) : null
    // A body the parser refused is no answer: the one before it still stands.
    if (row.state === 'rejected' && rejection === null) continue
    slot = key
    if (rejection === null || rejection.record !== markOf(row.clientId)) continue
    entry(row.clientId, row.decidedAt ?? row.fetchedAt, () => rejectedBy(rejection.text)).snapshots++
  }

  // The deadline changes: the resolved issues rejectHeld() renamed, until applyFacts lets them lapse.
  const steps = db
    .prepare(
      `SELECT d.dedupe_key AS key, d.client_id AS clientId, d.detail, d.note, coalesce(d.resolved_at, d.updated_at) AS at, u.name AS byName
       FROM data_issues d LEFT JOIN users u ON u.id = d.resolved_by
       WHERE d.kind = 'hmrc_change_held' AND d.status = 'resolved' AND d.client_id IS NOT NULL AND d.dedupe_key LIKE 'hmrc:%:rejected:%' ORDER BY d.client_id, d.id`
    )
    .all() as Array<{ key: string; clientId: number; detail: string | null; note: string | null; at: string; byName: string | null }>
  for (const s of steps) {
    const prefix = `${hmrcIssuePrefix(s.clientId)}rejected:`
    if (!s.key.startsWith(prefix)) continue
    const deadlineId = Number(s.key.slice(prefix.length).split(':')[0])
    entry(s.clientId, s.at, () => ({ byName: s.byName ?? '', note: s.note })).steps.push({ deadlineId, detail: s.detail })
  }
  return [...out.values()].sort((a, b) => a.clientId - b.clientId || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
}

/**
 * A partner accepts a client's held changes: its held snapshots are accepted
 * and its deadlines worked out again whole, so what the breaker held applies.
 */
export function acceptHeld(
  db: Db,
  actor: Actor,
  ctx: ReauthContext,
  i: { environment?: HmrcEnvironment; clientId: number; now: Date }
): { snapshots: number; steps: number } {
  assertPartner(actor, ctx, 'accept changes held for a partner')
  const environment = i.environment ?? currentEnvironment(db)
  return db.transaction(() => {
    const snaps = heldSnapshots(db, environment, i.clientId)
    const steps = heldSteps(db, i.clientId)
    if (snaps.length === 0 && steps.length === 0) throw notFound('Nothing is held for this client.')
    const results: StageResult[] = snaps.map((s) => ({ outcome: 'pending', snapshotId: s.id, endpoint: s.endpoint as StoredEndpoint }))
    const accepted = snaps.length ? acceptClientSnapshots(db, { environment, clientId: i.clientId, results, now: i.now }).accepted : 0
    regenerateDeadlines(db, i.clientId, { actor, now: i.now, trigger: 'sync', whole: true })
    // A held step the whole plan no longer takes is no longer held either.
    for (const s of steps) resolveIssue(db, s.key, actor.id, i.now)
    recordChange(
      db,
      actor,
      {
        action: 'hmrc.acceptHeld',
        entity: 'client',
        entityId: i.clientId,
        clientId: i.clientId,
        summary: `Accepted the changes HMRC’s sync held for a partner (${plural(accepted, 'answer', 'answers')} from HMRC, ${plural(steps.length, 'deadline change', 'deadline changes')})`,
        after: { environment, snapshots: accepted, deadlines: steps.map((s) => s.deadlineId) }
      },
      i.now
    )
    return { snapshots: accepted, steps: steps.length }
  })()
}

/**
 * A partner rejects a client's held changes: its held snapshots are rejected
 * and its held deadline changes dropped; its deadlines stay as they are,
 * and the same changes are not held again until HMRC's answer or the record
 * changes (OD-71).
 */
export function rejectHeld(
  db: Db,
  actor: Actor,
  ctx: ReauthContext,
  i: { environment?: HmrcEnvironment; clientId: number; note?: string | null; now: Date }
): { snapshots: number; steps: number } {
  assertPartner(actor, ctx, 'reject changes held for a partner')
  const environment = i.environment ?? currentEnvironment(db)
  const note = noteOf(i.note)
  return db.transaction(() => {
    const snaps = heldSnapshots(db, environment, i.clientId)
    const steps = heldSteps(db, i.clientId)
    if (snaps.length === 0 && steps.length === 0) throw notFound('Nothing is held for this client.')
    // The reason carries the record the answer was rejected against, so the same answer is not asked again (OD-71).
    const reason = rejectionReason(db, i.clientId, actor.name, note)
    const reject = db.prepare(`UPDATE hmrc_snapshots SET state = 'rejected', reject_reason = ?, decided_at = max(fetched_at, ?) WHERE id = ? AND state = 'held'`)
    let rejected = 0
    for (const s of snaps) rejected += reject.run(reason, i.now.toISOString(), s.id).changes
    // A rejected step is remembered by its content (OD-71): its resolved issue takes the key compliance's applyFacts
    // reads, `hmrc:<clientId>:rejected:<deadlineId>:<content>`, and the same step is not held again while it stands.
    // The row also takes the partner's note, for the list of rejections (rejectedChanges()).
    const remember = db.prepare("UPDATE OR REPLACE data_issues SET dedupe_key = ?, note = ? WHERE dedupe_key = ? AND status = 'resolved'")
    for (const s of steps) {
      resolveIssue(db, s.key, actor.id, i.now)
      if (s.content) remember.run(`${hmrcIssuePrefix(s.clientId)}rejected:${s.deadlineId}:${s.content}`, note, s.key)
    }
    recordChange(
      db,
      actor,
      {
        action: 'hmrc.rejectHeld',
        entity: 'client',
        entityId: i.clientId,
        clientId: i.clientId,
        summary: `Rejected the changes HMRC’s sync held for a partner (${plural(rejected, 'answer', 'answers')} from HMRC, ${plural(steps.length, 'deadline change', 'deadline changes')})${note ? `: ${note}` : ''}`,
        after: { environment, snapshots: rejected, deadlines: steps.map((s) => s.deadlineId) }
      },
      i.now
    )
    return { snapshots: rejected, steps: steps.length }
  })()
}
