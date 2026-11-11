/**
 * The HMRC sync's reconciliation report and coverage (07 §29.5, §29.7, the
 * status line of §29.8; DC-5, DC-6; GAP-20; C10.14, P8.64).
 *
 *   reconciliationReport(db, runId | null, now, o)
 *       One look as the ledger holds it (the latest finished look of the
 *       environment in use when `runId` is null; null when there is none):
 *         counts      the run's added, closed as received, moved,
 *                     reversioned, superseded, removed, flagged and held
 *         clients     each client's result row: outcome, HMRC's error code,
 *                     calls, obligations seen, counts and diff (kind,
 *                     period end, change; never a period key)
 *         totals      the run's counts equal the sum of the client rows
 *                     (`mismatched` names any that don't)
 *         clients     the clients done (result rows other than `stopped`)
 *         add up      plus the clients still due equal the clients due, and
 *                     the run's own count of clients done agrees
 *         invariant   vatInvariant(), below, over the database as it stands
 *         pass        0 violations, the totals equal, the clients add up
 *         statusLine  "Synced 312 of 318 clients at 07:42; 14 added, 9 closed
 *                     as received, 2 moved, 3 need a look": the clients with
 *                     a usable answer of the clients due, London's time the
 *                     look finished, and the clients with a flag, a held
 *                     change or a failed look
 *
 *   vatInvariant(db, now, o)
 *       Over every live client HMRC feeds (hmrcDeadlineFacts(), a feed that
 *       is not frozen: not `stopped`, not `not_authorised`), every accepted,
 *       current VAT obligation of the environment in use (production in an
 *       installed copy) ending on or after the history start (today less
 *       HMRC_HISTORY_MONTHS), `0000` left out, has exactly one `vat_return`
 *       deadline in its slot (matchSlots(), as the planner pairs them) whose
 *       status agrees: open with open and not historic; fulfilled with filed
 *       and a filed date. A disagreement, no row, or a second live row
 *       within the slot's ±10 days is a violation unless a local filed row
 *       is still inside HMRC's filing grace (filingGraceEnds()), an open
 *       data issue is on one of the rows or on the period, or a plan
 *       problem names the client's VAT returns (the planner's, or HMRC's
 *       `vat_stagger_conflict` or `vat_service_off`, read once per client
 *       whether or not a period is missing, P8.64d); those are listed as
 *       explained. An HMRC-open obligation whose slot row is historic is a
 *       violation whatever explains it.
 *
 *   hmrcCoverage(db, now, o)
 *       Compliance's deadlineCoverage(db, now): every live client's latest
 *       and next period of each kind, labelled HMRC, rule, import or manual;
 *       a missing one with no plan problem's reason takes the HMRC state as
 *       its reason when the client's VAT feed is stopped or refused.
 *       `unexplained` lists the clients with a line that has neither period
 *       nor a reason (the pass is none). For every fed VAT client with
 *       obligations, `fedVat` says whether its latest is HMRC-confirmed and
 *       its next HMRC-confirmed or `projected` (a rule's period beyond
 *       HMRC's latest period end).
 *
 * Everything here reads; nothing is written. It names clients by id, so it
 * stays in main; the `hmrcSync.report` and `hmrcSync.coverage` channels
 * (P8.63b) return it to managers and partners.
 */
import { addMonths, compareDates, daysBetween, londonDateTime, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { liveClientsSql } from '@shared/domain/client-status'
import { filingGraceEnds, HMRC_HISTORY_MONTHS, isRetired, matchSlots, SLOT_DAYS, type StoredDeadline } from '@shared/domain/deadline-plan'
import type { HmrcFeed, HmrcFeedState, HmrcObligation } from '@shared/domain/deadlines'
import type { Db } from '../../../db/connection'
import type { DeadlinesRow, HmrcSyncClientResultsRow } from '../../../db/schema.generated'
import { deadlineCoverage, hmrcIssuePrefix, planProblemKinds, type CoverageLine, type CoverageOrigin, type DeadlineCoverage } from '../../../records/compliance'
import type { VatStagger } from '@shared/contracts/clients'
import type { HmrcEnvironment } from '../config'
import { hmrcSuggestions, type SuggestionFacts } from '../preview'
import { currentEnvironment } from '../settings'
import { hmrcDeadlineFacts, type FactOptions } from './facts'
import { getRun, noSteps, SYNC_TRIGGERS, type ClientOutcome, type DiffEntry, type RunOutcome, type StepCounts, type StopReason } from './ledger'
import type { HmrcService } from './store'

/** The counts a run and its client rows carry, in the order the report gives them. */
export const STEP_KEYS = ['added', 'closed', 'moved', 'reversioned', 'superseded', 'removed', 'flagged', 'held'] as const satisfies ReadonlyArray<keyof StepCounts>

/** Outcomes that are a usable answer from HMRC: the client was synced. */
const SYNCED: ReadonlySet<ClientOutcome> = new Set<ClientOutcome>(['applied', 'unchanged', 'held', 'shadow'])
/** Feeds that are frozen: their rows are kept as they were, so the invariant is not asked of them. */
const FROZEN: ReadonlySet<HmrcFeedState> = new Set<HmrcFeedState>(['stopped', 'not_authorised'])

// ── The invariant (07 §29.5) ────────────────────────────────────────────────

export type InvariantProblem = 'missing' | 'duplicate' | 'status' | 'historic'
export type InvariantExplanation = 'filing_grace' | 'data_issue' | 'plan_problem'

/** One obligation the invariant found wrong, by client and period; never a period key. */
export interface InvariantFinding {
  clientId: number
  periodStart: CivilDate
  periodEnd: CivilDate
  hmrcStatus: 'open' | 'fulfilled'
  problem: InvariantProblem
  /** The rows in its slot: the matched row first, then any other live row within the slot. */
  deadlineIds: number[]
}

export interface VatInvariant {
  today: CivilDate
  /** Today less HMRC_HISTORY_MONTHS: obligations ending before it are not checked. */
  historyStart: CivilDate
  clientsChecked: number
  obligationsChecked: number
  violations: InvariantFinding[]
  explained: Array<InvariantFinding & { because: InvariantExplanation }>
}

/** A VAT deadline as the invariant reads it, its CHECKed text columns narrowed to the domain's values. */
type DeadlineDbRow = Pick<
  DeadlinesRow,
  | 'id'
  | 'client_id'
  | 'kind'
  | 'period_end'
  | 'period_start'
  | 'tax_year'
  | 'source'
  | 'due_date'
  | 'basis'
  | 'rule'
  | 'origin'
  | 'status'
  | 'assignee_id'
  | 'note'
  | 'done_on'
  | 'historic'
> & {
  kind: StoredDeadline['kind']
  period_end: CivilDate
  period_start: CivilDate | null
  due_date: CivilDate
  origin: StoredDeadline['origin']
  status: StoredDeadline['status']
  done_on: CivilDate | null
}

interface OpenIssue {
  client_id: number
  dedupe_key: string
  entity: string | null
  entity_id: string | null
}

const IDS = 'SELECT value FROM json_each(?)'

const stored = (r: DeadlineDbRow): StoredDeadline => ({
  id: r.id,
  kind: r.kind,
  periodEnd: r.period_end,
  periodStart: r.period_start,
  taxYear: r.tax_year,
  source: r.source,
  dueDate: r.due_date,
  basis: r.basis,
  rule: r.rule,
  origin: r.origin,
  status: r.status,
  assigneeId: r.assignee_id,
  note: r.note,
  linkedBy: [],
  historic: r.historic === 1,
  doneOn: r.done_on
})

/** HMRC's periods as the rules take them: `0000` left out, one per period end (the first by start, then due). */
function periodsOf(obligations: readonly HmrcObligation[]): HmrcObligation[] {
  const seen = new Set<CivilDate>()
  const out: HmrcObligation[] = []
  const usable = obligations.filter((o) => o.marker !== 'outside')
  for (const o of [...usable].sort((a, b) => compareDates(a.end, b.end) || compareDates(a.start, b.start) || compareDates(a.due, b.due))) {
    if (seen.has(o.end)) continue
    seen.add(o.end)
    out.push(o)
  }
  return out
}

const liveClientIds = (db: Db): number[] => (db.prepare(`SELECT c.id FROM clients c WHERE ${liveClientsSql('c')} ORDER BY c.id`).all() as Array<{ id: number }>).map((r) => r.id)

/** The live clients' VAT feeds from HMRC, as the deadline rules are given them. */
function vatFeeds(db: Db, today: CivilDate, o: FactOptions): Map<number, HmrcFeed> {
  const out = new Map<number, HmrcFeed>()
  for (const [clientId, facts] of hmrcDeadlineFacts(db, liveClientIds(db), today, o)) {
    const vat = facts.hmrc?.vat
    if (vat) out.set(clientId, vat)
  }
  return out
}

/** A client's VAT facts as HMRC's suggestions read them for a plan problem. */
interface VatRecordRow {
  id: number
  vat_stagger: VatStagger | null
  vat_service: number
  vat_ends_on: CivilDate | null
}

/**
 * The fed clients whose VAT returns a plan problem names, read once per
 * client: the planner's (deadlinePlanProblems(), through planProblemKinds())
 * for `vat_return`, or HMRC's (`vat_stagger_conflict`, `vat_service_off`:
 * hmrcSuggestions() over the feed's periods and the record), whether or not
 * a latest or next period is missing.
 */
function vatPlanProblems(db: Db, now: Date, feeds: ReadonlyMap<number, HmrcFeed>): Set<number> {
  const today = todayInLondon(now)
  const ids = [...feeds.keys()]
  const out = new Set<number>()
  if (ids.length === 0) return out
  for (const [clientId, kinds] of planProblemKinds(db, ids, now)) if (kinds.has('vat_return')) out.add(clientId)
  const rows = db
    .prepare(
      `SELECT c.id, c.vat_stagger,
              EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = 'vat' AND s.active = 1 AND (s.ends_on IS NULL OR s.ends_on >= ?)) AS vat_service,
              (SELECT s.ends_on FROM client_services s WHERE s.client_id = c.id AND s.service = 'vat' AND s.active = 1 AND (s.ends_on IS NULL OR s.ends_on >= ?) ORDER BY s.id LIMIT 1) AS vat_ends_on
       FROM clients c WHERE c.id IN (${IDS})`
    )
    .all(today, today, JSON.stringify(ids)) as VatRecordRow[]
  for (const r of rows) {
    if (out.has(r.id)) continue
    const facts: SuggestionFacts = {
      record: { vatStagger: r.vat_stagger, vatScheme: null, vatRegisteredOn: null, mtdVat: true },
      vatService: r.vat_service === 1,
      vatServiceEndsOn: r.vat_ends_on,
      mtdIncomeTax: null,
      obligations: feeds.get(r.id)!.obligations,
      info: null,
      itsa: []
    }
    if (hmrcSuggestions(facts, today).some((x) => x.problem !== null)) out.add(r.id)
  }
  return out
}

function invariantOver(db: Db, now: Date, feeds: ReadonlyMap<number, HmrcFeed>, planProblems: ReadonlySet<number>): VatInvariant {
  const today = todayInLondon(now)
  const historyStart = addMonths(today, -HMRC_HISTORY_MONTHS)
  const out: VatInvariant = { today, historyStart, clientsChecked: 0, obligationsChecked: 0, violations: [], explained: [] }
  const fed = [...feeds].filter(([, feed]) => !FROZEN.has(feed.state)).map(([clientId]) => clientId)
  if (fed.length === 0) return out
  const ids = JSON.stringify(fed)
  const rowsOf = new Map<number, StoredDeadline[]>()
  for (const r of db
    .prepare(
      `SELECT id, client_id, kind, period_end, period_start, tax_year, source, due_date, basis, rule, origin, status, assignee_id, note, done_on, historic
       FROM deadlines WHERE kind = 'vat_return' AND client_id IN (${IDS}) ORDER BY client_id, id`
    )
    .all(ids) as DeadlineDbRow[]) {
    const list = rowsOf.get(r.client_id)
    if (list) list.push(stored(r))
    else rowsOf.set(r.client_id, [stored(r)])
  }
  const issuesOf = new Map<number, OpenIssue[]>()
  for (const r of db
    .prepare(`SELECT client_id, dedupe_key, entity, entity_id FROM data_issues WHERE status IN ('open', 'in_progress') AND client_id IN (${IDS})`)
    .all(ids) as OpenIssue[]) {
    const list = issuesOf.get(r.client_id)
    if (list) list.push(r)
    else issuesOf.set(r.client_id, [r])
  }

  for (const clientId of fed) {
    out.clientsChecked += 1
    const periods = periodsOf(feeds.get(clientId)!.obligations)
    const rows = rowsOf.get(clientId) ?? []
    const issues = issuesOf.get(clientId) ?? []
    const slots = matchSlots(
      periods.map((o) => ({ kind: 'vat_return' as const, periodEnd: o.end, source: '', taxYear: null })),
      rows
    )
    const slotted = new Set([...slots.values()].map((index) => rows[index]!.id))
    periods.forEach((o, i) => {
      if (compareDates(o.end, historyStart) < 0) return
      out.obligationsChecked += 1
      const index = slots.get(i)
      const s = index === undefined ? undefined : rows[index]
      const others = rows.filter(
        (r) => r !== s && !slotted.has(r.id) && r.source === '' && r.status !== 'not_needed' && !isRetired(r) && Math.abs(daysBetween(r.periodEnd, o.end)) <= SLOT_DAYS
      )
      const agrees = s !== undefined && (o.status === 'open' ? s.status === 'open' && !s.historic : s.status === 'filed' && !!s.doneOn)
      const problem: InvariantProblem | null = !s ? 'missing' : o.status === 'open' && s.historic ? 'historic' : !agrees ? 'status' : others.length ? 'duplicate' : null
      if (problem === null) return
      const deadlineIds = [...(s ? [s.id] : []), ...others.map((r) => r.id)]
      const finding: InvariantFinding = { clientId, periodStart: o.start, periodEnd: o.end, hmrcStatus: o.status, problem, deadlineIds }
      if (problem === 'historic') {
        out.violations.push(finding)
        return
      }
      const because = explanation(o, s, deadlineIds, issues, hmrcIssuePrefix(clientId), planProblems.has(clientId), today, problem)
      if (because) out.explained.push({ ...finding, because })
      else out.violations.push(finding)
    })
  }
  return out
}

/** What explains an obligation the invariant found wrong, if anything (see the header). */
function explanation(
  o: HmrcObligation,
  s: StoredDeadline | undefined,
  deadlineIds: readonly number[],
  issues: readonly OpenIssue[],
  prefix: string,
  planProblem: boolean,
  today: CivilDate,
  problem: InvariantProblem
): InvariantExplanation | null {
  if (problem === 'status' && s && o.status === 'open' && s.status === 'filed' && compareDates(today, filingGraceEnds(s.doneOn ?? s.dueDate)) <= 0) return 'filing_grace'
  const ids = new Set(deadlineIds.map(String))
  const onPeriod = `:vat_return:${o.end}`
  if (issues.some((i) => (i.entity === 'deadline' && i.entity_id !== null && ids.has(i.entity_id)) || (i.dedupe_key.startsWith(prefix) && i.dedupe_key.endsWith(onPeriod)))) return 'data_issue'
  if (planProblem) return 'plan_problem'
  return null
}

/** The invariant of 07 §29.5 over every fed client, as the database stands (see the header). Reads only. */
export function vatInvariant(db: Db, now: Date = new Date(), o: FactOptions = {}): VatInvariant {
  const today = todayInLondon(now)
  const feeds = vatFeeds(db, today, o)
  return invariantOver(db, now, feeds, vatPlanProblems(db, now, feeds))
}

// ── Coverage (07 §29.7) ─────────────────────────────────────────────────────

/** What a stopped or refused VAT feed gives as the reason a period is missing. */
export const HMRC_STATE_REASONS: Readonly<Partial<Record<HmrcFeedState, string>>> = {
  stopped: 'HMRC no longer updates this client’s VAT returns.',
  not_authorised: 'HMRC has not authorised the practice for this client’s VAT.',
  insolvent: 'HMRC shows this business as insolvent.',
  not_found: 'HMRC does not recognise this VAT number.',
  not_enrolled: 'This client is not signed up for Making Tax Digital for VAT.',
  no_obligations: 'HMRC holds no VAT returns for this client.'
}

/** A fed VAT client's next period, as coverage's pass reads it: HMRC's, a rule's beyond HMRC's latest period, or anything else. */
export type FedNext = CoverageOrigin | 'projected' | null

export interface FedVatCoverage {
  clientId: number
  latest: CoverageOrigin | null
  next: FedNext
  /** Latest HMRC-confirmed, and next HMRC-confirmed or projected beyond HMRC's latest period. */
  ok: boolean
}

export interface HmrcCoverage extends DeadlineCoverage {
  /** Clients with a line that has neither a latest nor a next period, and no stated reason. */
  unexplained: number[]
  fedVat: FedVatCoverage[]
  /** No unexplained client, and every fed VAT client ok. */
  pass: boolean
}

function coverageOver(coverage: DeadlineCoverage, feeds: ReadonlyMap<number, HmrcFeed>): HmrcCoverage {
  const lines: CoverageLine[] = coverage.lines.map((line) => {
    if ((line.latest && line.next) || line.reason || line.kind !== 'vat_return') return line
    const state = feeds.get(line.clientId)?.state
    const reason = state ? (HMRC_STATE_REASONS[state] ?? null) : null
    return reason ? { ...line, reason } : line
  })
  const unexplained = [...new Set(lines.filter((l) => !l.latest && !l.next && !l.reason).map((l) => l.clientId))]
  const fedVat: FedVatCoverage[] = []
  for (const [clientId, feed] of feeds) {
    if (FROZEN.has(feed.state)) continue
    const periods = periodsOf(feed.obligations)
    if (periods.length === 0) continue
    const horizon = periods[periods.length - 1]!.end
    const line = lines.find((l) => l.clientId === clientId && l.kind === 'vat_return')
    const latest = line?.latest?.from ?? null
    const n = line?.next ?? null
    const next: FedNext = n === null ? null : n.from === 'rule' && compareDates(n.periodEnd, horizon) > 0 ? 'projected' : n.from
    fedVat.push({ clientId, latest, next, ok: latest === 'hmrc' && (next === 'hmrc' || next === 'projected') })
  }
  fedVat.sort((a, b) => a.clientId - b.clientId)
  return { ...coverage, lines, unexplained, fedVat, pass: unexplained.length === 0 && fedVat.every((f) => f.ok) }
}

/** Coverage with the HMRC state's reasons and the fed VAT clients' check (see the header). Reads only. */
export function hmrcCoverage(db: Db, now: Date = new Date(), o: FactOptions = {}): HmrcCoverage {
  return coverageOver(deadlineCoverage(db, now), vatFeeds(db, todayInLondon(now), o))
}

// ── The report (07 §29.5, §29.8) ────────────────────────────────────────────

/** The store's code on a `stopped` result whose connection's person has gone (P8.65g, P8.65u): no call goes without a person in `Gov-Client-User-IDs`. */
export const CONNECTOR_GONE = 'CONNECTOR_GONE'
/** What a person reads for `CONNECTOR_GONE`. */
export const CONNECTOR_GONE_MESSAGE = 'The person who connected to HMRC is no longer a user here: a partner reconnects'
const STORE_CODE_MESSAGES: Readonly<Record<string, string>> = Object.freeze({ [CONNECTOR_GONE]: CONNECTOR_GONE_MESSAGE })

/** The sentence for one of the store's own codes on a client result, or null for HMRC's codes (shown as they are). */
export function clientResultMessage(errorCode: string | null): string | null {
  return errorCode !== null && Object.hasOwn(STORE_CODE_MESSAGES, errorCode) ? STORE_CODE_MESSAGES[errorCode] : null
}

export interface ClientReport {
  clientId: number
  service: HmrcService
  outcome: ClientOutcome
  errorCode: string | null
  /** The sentence for the store's own code (`CONNECTOR_GONE`), null otherwise. */
  message: string | null
  calls: number
  obligationsSeen: number
  counts: StepCounts
  diff: DiffEntry[]
}

export interface ReconciliationReport {
  runId: number
  environment: HmrcEnvironment
  trigger: string
  startedAt: string
  finishedAt: string | null
  outcome: RunOutcome | 'running'
  stopReason: StopReason | null
  counts: StepCounts
  clients: ClientReport[]
  clientsDue: number
  /** Result rows other than `stopped`. */
  clientsDone: number
  /** The clients due the look did not finish: due less the run's own count of done. */
  stillDue: number
  /** The counts whose run total differs from the sum of the client rows; empty when they agree. */
  mismatched: Array<keyof StepCounts>
  /** Clients done plus still due equal clients due, and the run's count of done agrees with the rows. */
  clientsAddUp: boolean
  invariant: VatInvariant
  pass: boolean
  statusLine: string
}

/** A client's result in a run, its CHECKed text columns narrowed to their values. */
type ClientResultDbRow = Pick<
  HmrcSyncClientResultsRow,
  | 'client_id'
  | 'service'
  | 'outcome'
  | 'error_code'
  | 'calls'
  | 'obligations_seen'
  | 'added'
  | 'closed'
  | 'moved'
  | 'reversioned'
  | 'superseded'
  | 'removed'
  | 'flagged'
  | 'held'
  | 'diff'
> & {
  service: HmrcService
  outcome: ClientOutcome
}

function diffOf(text: string): DiffEntry[] {
  try {
    const v: unknown = JSON.parse(text)
    return Array.isArray(v) ? (v as DiffEntry[]) : []
  } catch {
    return []
  }
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
const twoDigits = (n: number): string => String(n).padStart(2, '0')

/** "Synced 312 of 318 clients at 07:42; 14 added, 9 closed as received, 2 moved, 3 need a look" (07 §29.8). */
export function statusLine(r: { synced: number; due: number; at: string; counts: Pick<StepCounts, 'added' | 'closed' | 'moved'>; needALook: number }): string {
  const t = londonDateTime(r.at)
  return (
    `Synced ${r.synced} of ${plural(r.due, 'client', 'clients')} at ${twoDigits(t.hour)}:${twoDigits(t.minute)}; ` +
    `${r.counts.added} added, ${r.counts.closed} closed as received, ${r.counts.moved} moved, ${r.needALook} ${r.needALook === 1 ? 'needs' : 'need'} a look`
  )
}

/** The environment's latest look of the sync's own that is no longer running, or null; a plan held for another trigger is not a look (P8.61e). */
function latestFinishedRun(db: Db, environment: HmrcEnvironment): number | null {
  const r = db
    .prepare(
      `SELECT id FROM hmrc_sync_runs WHERE environment = ? AND outcome <> 'running' AND trigger_kind IN (${SYNC_TRIGGERS.map(() => '?').join(', ')}) ORDER BY started_at DESC, id DESC LIMIT 1`
    )
    .get(environment, ...SYNC_TRIGGERS) as { id: number } | undefined
  return r?.id ?? null
}

/** The reconciliation report of one look (the latest finished one when `runId` is null), or null when there is none (see the header). Reads only. */
export function reconciliationReport(db: Db, runId: number | null, now: Date = new Date(), o: FactOptions = {}): ReconciliationReport | null {
  const id = runId ?? latestFinishedRun(db, currentEnvironment(db))
  if (id === null) return null
  const run = getRun(db, id)
  if (!run) return null
  const { environment } = db.prepare('SELECT environment FROM hmrc_sync_runs WHERE id = ?').get(id) as { environment: HmrcEnvironment }
  const clients: ClientReport[] = (
    db
      .prepare(
        `SELECT client_id, service, outcome, error_code, calls, obligations_seen, added, closed, moved, reversioned, superseded, removed, flagged, held, diff
         FROM hmrc_sync_client_results WHERE run_id = ? ORDER BY client_id, service`
      )
      .all(id) as ClientResultDbRow[]
  ).map((r) => {
    const counts = noSteps()
    for (const k of STEP_KEYS) counts[k] = r[k]
    return { clientId: r.client_id, service: r.service, outcome: r.outcome, errorCode: r.error_code, message: clientResultMessage(r.error_code), calls: r.calls, obligationsSeen: r.obligations_seen, counts, diff: diffOf(r.diff) }
  })
  const counts = noSteps()
  for (const k of STEP_KEYS) counts[k] = run[k]
  const summed = noSteps()
  for (const c of clients) for (const k of STEP_KEYS) summed[k] += c.counts[k]
  const mismatched = STEP_KEYS.filter((k) => summed[k] !== counts[k])
  const clientsDone = clients.filter((c) => c.outcome !== 'stopped').length
  const stillDue = Math.max(0, run.clientsDue - run.clientsDone)
  const clientsAddUp = clientsDone === run.clientsDone && clientsDone + stillDue === run.clientsDue

  const today = todayInLondon(now)
  const feeds = vatFeeds(db, today, o)
  const invariant = invariantOver(db, now, feeds, vatPlanProblems(db, now, feeds))
  const needALook = new Set(clients.filter((c) => c.outcome === 'failed' || c.counts.flagged > 0 || c.counts.held > 0).map((c) => c.clientId)).size
  const synced = new Set(clients.filter((c) => SYNCED.has(c.outcome)).map((c) => c.clientId)).size
  return {
    runId: id,
    environment,
    trigger: run.trigger,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    outcome: run.outcome,
    stopReason: run.stopReason,
    counts,
    clients,
    clientsDue: run.clientsDue,
    clientsDone,
    stillDue,
    mismatched,
    clientsAddUp,
    invariant,
    pass: invariant.violations.length === 0 && mismatched.length === 0 && clientsAddUp,
    statusLine: statusLine({ synced, due: run.clientsDue, at: run.finishedAt ?? run.heartbeatAt, counts, needALook })
  }
}
