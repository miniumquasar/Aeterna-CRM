/**
 * The scenario matrix (07 §29.9; C10.15, P8.65): HMRC's published VAT (MTD)
 * 1.0 examples, replayed through the sync into a migrated test database.
 *
 * The fixtures (tests/fixtures/hmrc/*.json) are HMRC's published examples and
 * bodies built to the published schema from each Gov-Test-Scenario's
 * published description; each says which in its `_source` header, and
 * P8.65c records them from the sandbox. They are served through the real
 * HTTP client (§26.3's retries, the 401 probe, the API log) over a fake
 * transport, so nothing reaches HMRC, and run through the real sync service
 * (P8.58), its breaker, the fact source (P8.59) and the feed setting (P8.63a).
 *
 *   the clock     inside the examples' dates (the sandbox's 2017–2019 data),
 *                 each fixture's own `clock`
 *   the window    the fake answers an obligations window with the periods
 *                 that overlap it (the API's from and to), or, for the
 *                 straddle case, only those that start inside it
 *   the record    half the scenarios give the client the opposite cadence
 *                 (a quarterly HMRC record against a monthly stagger, or the
 *                 other way round)
 *   the book      each scenario's client is synced beside 15 clients HMRC
 *                 holds nothing for (its published 404), so the run breaker
 *                 weighs a practice's open returns, not one client's
 *   the counts    every count is taken from the fixture, never typed in
 *   twice         every scenario runs twice; the second run is *unchanged*
 *
 * Every VAT number is made up; the period keys are the published examples'
 * or in their format.
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearAllReauth, grantReauth, type ReauthContext } from '@main/auth/reauth'
import { setSetting } from '@main/db/settings'
import { confirmHmrcIdentity, FACT_KEYS, registerHmrcDeadlineFacts, sharedIssueKey, vatFingerprint } from '@main/integrations/hmrc'
import { saveConnection } from '@main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '@main/integrations/hmrc/fph/headers'
import { HmrcClient } from '@main/integrations/hmrc/http/client'
import type { HmrcRequest } from '@main/integrations/hmrc/oauth/authorize'
import { previewHmrcUpdates } from '@main/integrations/hmrc/preview'
import { hmrcDeadlineFacts } from '@main/integrations/hmrc/sync/facts'
import { acceptHeld } from '@main/integrations/hmrc/sync/shadow'
import { REFUSAL_ISSUES, RECONNECT_MESSAGE, dueClients, hmrcSyncFetch, refusalIssueKey, runLook, type LookInput, type LookResult } from '@main/integrations/hmrc/sync/service'
import { todayInLondon } from '@shared/domain/dates'
import { clearDeadlineFactSources, heldIssueKey, regenerateAllDeadlines } from '@main/records/compliance'
import { clientDeadlines } from '@main/records/compliance/deadlines'
import { partner, practice, staff, type Practice } from '../../compliance/helpers'
import { feedBasis as savedFeedBasis } from '@main/integrations/hmrc/sync/facts'
import { currentEnvironment as savedFeedEnvironment } from '@main/integrations/hmrc/settings'

// ── The fixtures ────────────────────────────────────────────────────────────

interface Obligation {
  start: string
  end: string
  due: string
  status: 'O' | 'F'
  periodKey: string
  received?: string
}
interface Source {
  api: string
  version: string
  read: string
  readOn: string
  kind: string
  described: string
}
interface Fixture {
  _source: Source
  scenario?: string | null
  cadence?: 'quarterly' | 'monthly' | 'irregular'
  clock?: string
  status: number
  body: unknown
}
const fixturesIn = (file: string): Record<string, Fixture> => (JSON.parse(readFileSync(`tests/fixtures/hmrc/${file}`, 'utf8')) as { fixtures: Record<string, Fixture> }).fixtures
const OBLIGATIONS = fixturesIn('vat-obligations.json')
const OTHER = fixturesIn('vat-other.json')
const listOf = (f: Fixture): Obligation[] => (f.body as { obligations?: Obligation[] }).obligations ?? []
/** The Gov-Test-Scenario fixtures, in file order; the synthetic ones are the cases further down. */
const SCENARIOS = Object.keys(OBLIGATIONS).filter((k) => !k.startsWith('SYNTHETIC_'))

// ── The fake HMRC ───────────────────────────────────────────────────────────

type Endpoint = 'obligations' | 'liabilities' | 'payments' | 'penalties' | 'information'
interface Ask {
  endpoint: Endpoint
  query: Record<string, string>
  connectionId: number
}
type Answer = Pick<Fixture, 'status' | 'body'>
/** What HMRC answers for one VRN. */
type Hmrc = (a: Ask) => Answer

const inRange = (d: string | undefined, q: Record<string, string>): boolean => d !== undefined && (!q.from || (d >= q.from && d <= q.to))

/**
 * HMRC as the fixture has it: obligations by status, a window's by overlap
 * (or, `start`, only those starting inside it); the published liability and
 * payment when their date is in the range asked for (the API's rule); the
 * published 404 for the rest.
 */
function replay(f: Fixture, o: { window?: 'overlap' | 'start' } = {}): Hmrc {
  return ({ endpoint, query: q }) => {
    if (endpoint === 'obligations') {
      if (f.status !== 200) return f
      const list = listOf(f).filter(
        (x) => (!q.status || x.status === q.status) && (!q.from || (o.window === 'start' ? x.start >= q.from && x.start <= q.to : x.end >= q.from && x.start <= q.to))
      )
      return { status: 200, body: { obligations: list } }
    }
    if (endpoint === 'liabilities') {
      const list = (OTHER.LIABILITIES.body as { liabilities: Array<{ taxPeriod: { to: string } }> }).liabilities.filter((l) => inRange(l.taxPeriod.to, q))
      return list.length ? { status: 200, body: { liabilities: list } } : OTHER.NOTHING_HELD
    }
    if (endpoint === 'payments') {
      const list = (OTHER.PAYMENTS.body as { payments: Array<{ received: string }> }).payments.filter((x) => inRange(x.received, q))
      return list.length ? { status: 200, body: { payments: list } } : OTHER.NOTHING_HELD
    }
    return OTHER.NOTHING_HELD
  }
}
/** HMRC answering every call for the VRN with one fixture (an error). */
const always =
  (f: Answer): Hmrc =>
  () =>
    f

const VRN = (n: number): string => String(100000000 + n)
const BOOK_SIZE = 15

let p: Practice
let clock: number
let connections: number[]
let answers: Map<string, Hmrc>
let probe: Answer
let seen: Array<{ vrn: string | null; path: string; status: number }>
let serial: number

const now = (): Date => new Date(clock)
const sleep = async (ms: number): Promise<void> => {
  clock += ms
}

const headerSet = async (i: HeaderSetInput): Promise<HeaderSet> => ({ method: i.method, environment: i.environment, headers: {}, omissions: [], blocked: false, blockedBy: [] })

const transport: HmrcRequest = async (url, init) => {
  const u = new URL(url)
  clock += 100
  const auth = (init.headers as Record<string, string>).Authorization ?? ''
  const connectionId = Number(/at-(\d+)/.exec(auth)?.[1] ?? 0)
  let a: Answer
  let vrn: string | null = null
  if (u.pathname === '/hello/user') a = probe
  else {
    const m = /^\/organisations\/vat\/(\d{9})\/([a-z]+)$/.exec(u.pathname)
    if (!m) throw new Error(`The fake HMRC has no ${u.pathname}.`)
    vrn = m[1]
    a = (answers.get(vrn) ?? always(OTHER.NOTHING_HELD))({ endpoint: m[2] as Endpoint, query: Object.fromEntries(u.searchParams), connectionId })
  }
  seen.push({ vrn, path: u.pathname.replace(/\d{9}/, '{vrn}'), status: a.status })
  return {
    status: a.status,
    headers: new Headers({ 'X-CorrelationId': 'c75f40a6-a3df-4429-a697-471eeec46435', 'Content-Type': 'application/json' }),
    text: async () => JSON.stringify(a.body)
  }
}

function hmrcClient(): HmrcClient {
  return new HmrcClient({
    db: p.db,
    environment: 'sandbox',
    userTokens: { accessToken: async (connectionId) => `at-${connectionId}`, forget: () => undefined },
    applicationTokens: { get: async () => ({ accessToken: 'app' }), forget: () => undefined },
    limiter: { acquire: async () => undefined, pauseFor: () => undefined },
    headerSet,
    request: transport,
    now,
    sleep,
    random: () => 0.5
  })
}

/** One look of the real sync service, through the real HTTP client. */
const look = (input: LookInput): Promise<LookResult> =>
  runLook({ db: p.db, environment: 'sandbox', fetch: hmrcSyncFetch(hmrcClient()), now, sleep, every: () => ({ stop: () => undefined }), pcName: 'PC-1', appVersion: '1.0.0' }, input)

// ── The practice ────────────────────────────────────────────────────────────

type Stagger = '1' | 'monthly'

/** A connected agent services account (made-up ARN). */
const connect = (arn: string): number => saveConnection(p.db, { environment: 'sandbox', arn, scopes: ['read:vat'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id

/** A VAT client authorised under the connection, its identity confirmed, answered by `hmrc`. */
async function vatClient(o: { vrn: string; stagger: Stagger; hmrc: Hmrc; connectionId?: number; name?: string }): Promise<number> {
  const k = ++serial
  const id = await p.client(o.name ?? `Client ${k} Ltd`, { yearEnd: { month: 3, day: 31 }, incorporationDate: '2010-06-02', vatNumber: `GB ${o.vrn}`, vatStagger: o.stagger, assignedToId: staff.id }, ['vat'])
  const at = now().toISOString()
  p.db
    .prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?, ?, ?)`
    )
    .run(id, o.connectionId ?? connections[0], vatFingerprint(o.vrn), at, at, at)
  confirmHmrcIdentity(p.db, partner, { environment: 'sandbox', clientId: id, now: now() })
  answers.set(o.vrn, o.hmrc)
  return id
}

/** The previewed suggestion to end the client's VAT service, if any (P8.65f, P8.65o). */
const endVatService = (clientId: number) => previewHmrcUpdates(p.db, partner, { environment: 'sandbox', clientId, now: now() }).suggestions.find((s) => s.id === 'endVatService')

/** The practice's book: clients HMRC holds nothing for, so the run breaker weighs a practice's open returns. */
async function book(n = BOOK_SIZE): Promise<number[]> {
  const ids: number[] = []
  for (let k = 0; k < n; k++) ids.push(await vatClient({ vrn: VRN(500 + k), stagger: 'monthly', hmrc: always(OTHER.NOTHING_HELD) }))
  return ids
}

/** Sets the clock (the practice's too) to 10:00 on a day. */
const at = (day: string): void => {
  clock = Date.parse(`${day}T10:00:00Z`)
  p.setNow(now())
}

interface Row {
  id: number
  period_end: string
  period_start: string | null
  due_date: string
  status: string
  rule: string
  basis: string
  origin: string
  done_on: string | null
  historic: number
}
const vatRows = (clientId: number): Row[] =>
  p.db
    .prepare(`SELECT id, period_end, period_start, due_date, status, rule, basis, origin, done_on, historic FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end, id`)
    .all(clientId) as Row[]
const isHmrc = (r: Row): boolean => r.rule.startsWith('vat.hmrc@')
const openIssues = (clientId: number): string[] =>
  (p.db.prepare(`SELECT dedupe_key FROM data_issues WHERE client_id = ? AND status IN ('open', 'in_progress') ORDER BY dedupe_key`).all(clientId) as Array<{ dedupe_key: string }>).map(
    (r) => r.dedupe_key
  )
/** How many of HMRC's stored answers are in this state. */
const snapshotsIn = (state: string): number => (p.db.prepare('SELECT count(*) AS n FROM hmrc_snapshots WHERE state = ?').get(state) as { n: number }).n
const obligationsStored = (clientId: number): number => (p.db.prepare('SELECT count(*) AS n FROM vat_obligations WHERE client_id = ?').get(clientId) as { n: number }).n
const resultOf = (runId: number | null, clientId: number): { outcome: string; error_code: string | null } | undefined =>
  p.db.prepare('SELECT outcome, error_code FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ?').get(runId, clientId) as { outcome: string; error_code: string | null } | undefined
/** The client's `MTD-VAT` relationship state, and the feed state the fact source gives the planner (P8.65m). */
const relationshipState = (clientId: number): { state: string; feed: string | undefined } => ({
  state: (p.db.prepare("SELECT state FROM hmrc_relationships WHERE client_id = ? AND service = 'MTD-VAT'").get(clientId) as { state: string }).state,
  feed: hmrcDeadlineFacts(p.db, [clientId], todayInLondon(now()), { packaged: false }).get(clientId)?.hmrc?.vat?.state
})
/** Every one of the client's `MTD-VAT` relationship states, and the feed state the fact source gives the planner (P8.65t). */
const relationshipStates = (clientId: number): { states: string[]; feed: string | undefined } => ({
  states: (p.db.prepare("SELECT state FROM hmrc_relationships WHERE client_id = ? AND service = 'MTD-VAT' ORDER BY connection_id").all(clientId) as Array<{ state: string }>).map((r) => r.state),
  feed: hmrcDeadlineFacts(p.db, [clientId], todayInLondon(now()), { packaged: false }).get(clientId)?.hmrc?.vat?.state
})
/** Everything a look can write that a person sees: the deadlines, the data issues, the audit log, the notifications and HMRC's obligations; and the relationships' states. */
const state = (): string =>
  JSON.stringify([
    p.db.prepare('SELECT client_id, service, state, state_since FROM hmrc_relationships ORDER BY id').all(),
    p.db.prepare('SELECT * FROM deadlines ORDER BY id').all(),
    p.db.prepare('SELECT dedupe_key, status, title FROM data_issues ORDER BY id').all(),
    p.db.prepare('SELECT count(*) AS n FROM audit_log').get(),
    p.db.prepare('SELECT count(*) AS n FROM notifications').get(),
    p.db.prepare('SELECT * FROM vat_obligations ORDER BY id').all()
  ])
/** The same client looked at again an hour later: nothing changes, and its result is *unchanged* (or the same refusal). */
async function again(clientId: number, outcome = 'unchanged'): Promise<void> {
  const before = state()
  clock += 3_600_000
  const r = await look({ trigger: 'manual_client', only: [clientId] })
  expect(resultOf(r.runId, clientId)?.outcome).toBe(outcome)
  expect(state()).toBe(before)
}

const endOfMonth = (y: number, m: number): string => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
/** The end of the period after one ending on `end`, `months` long. */
const nextEnd = (end: string, months: number): string => {
  const [y, m] = end.split('-').map(Number)
  const t = m + months
  return endOfMonth(y + Math.floor((t - 1) / 12), ((t - 1) % 12) + 1)
}

beforeEach(() => {
  p = practice()
  registerHmrcDeadlineFacts({ packaged: false })
  setSetting(p.db, 'hmrc', 'environment', 'sandbox')
  setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, 'all')
  answers = new Map()
  seen = []
  serial = 0
  probe = { status: 200, body: { message: 'Hello User' } }
  at('2018-07-25')
  connections = [connect('XARN1234567')]
  setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(p.db, savedFeedEnvironment(p.db)))
})
afterEach(() => {
  clearDeadlineFactSources()
})

// ── The fixtures themselves ─────────────────────────────────────────────────

describe('the fixtures', () => {
  it('each says where it was read, the API and its version, and whether it is a published example', () => {
    const all = { ...OBLIGATIONS, ...OTHER }
    expect(Object.keys(all).length).toBeGreaterThan(30)
    for (const [name, f] of Object.entries(all)) {
      expect(f._source, name).toMatchObject({ api: 'VAT (MTD)', version: '1.0' })
      expect(f._source.read, name).toMatch(/^https:\/\/developer\.service\.hmrc\.gov\.uk\/api-documentation\/docs\//)
      expect(f._source.readOn, name).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(f._source.kind, name).toMatch(/^(published example|built to the published schema from the published scenario description|synthetic: built to the published schema)/)
      expect(f._source.described.length, name).toBeGreaterThan(10)
    }
    // Example-1 and example-2 are as published; a scenario with no published body says so.
    expect(OBLIGATIONS.DEFAULT._source.kind).toBe('published example')
    expect(OBLIGATIONS.MONTHLY_ONE_MET._source.kind).toBe('published example')
    expect(OBLIGATIONS.QUARTERLY_TWO_MET._source.kind).toMatch(/^built to the published schema/)
  })

  it('holds every obligations scenario HMRC publishes, each body to the schema, and no VRN, NINO or token', () => {
    const scenarios = new Set(SCENARIOS.map((s) => OBLIGATIONS[s].scenario ?? null))
    const named = ['QUARTERLY_NONE_MET', 'QUARTERLY_ONE_MET', 'QUARTERLY_TWO_MET', 'QUARTERLY_THREE_MET', 'QUARTERLY_FOUR_MET', 'MONTHLY_NONE_MET', 'MONTHLY_ONE_MET', 'MONTHLY_TWO_MET', 'MONTHLY_THREE_MET']
    named.push('MONTHLY_OBS_12_FULFILLED', 'QUARTERLY_OBS_04_FULFILLED', 'MULTIPLE_OPEN_MONTHLY', 'MULTIPLE_OPEN_QUARTERLY', 'OBS_SPANS_MULTIPLE_YEARS', 'INSOLVENT_TRADER', 'NOT_FOUND')
    for (let n = 1; n <= 12; n++) named.push(`MONTHLY_OBS_${String(n).padStart(2, '0')}_OPEN`)
    for (let n = 1; n <= 4; n++) named.push(`QUARTERLY_OBS_${String(n).padStart(2, '0')}_OPEN`)
    expect(scenarios.has(null)).toBe(true)
    for (const s of named) expect(scenarios.has(s), s).toBe(true)
    for (const file of ['vat-obligations.json', 'vat-other.json']) {
      const text = readFileSync(`tests/fixtures/hmrc/${file}`, 'utf8')
      expect(text).not.toMatch(/\b(GB)?\d{9}\b/)
      expect(text).not.toMatch(/\b[A-Z]{2}\d{6}[A-D]\b/)
      expect(text).not.toMatch(/access_token|refresh_token|client_secret|Bearer/i)
    }
    for (const name of Object.keys(OBLIGATIONS)) {
      for (const o of listOf(OBLIGATIONS[name])) {
        for (const d of [o.start, o.end, o.due]) expect(d, name).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(o.periodKey, name).toMatch(/^[0-9A-Z#]{4}$/)
        expect(['O', 'F'], name).toContain(o.status)
        expect(o.received !== undefined, name).toBe(o.status === 'F')
      }
    }
  })
})

// ── The Gov-Test-Scenario matrix ────────────────────────────────────────────

describe('the scenario matrix (07 §29.9)', () => {
  it.each(SCENARIOS.map((name, i) => ({ name, opposite: i % 2 === 1 })))('$name (opposite cadence: $opposite)', async ({ name, opposite }) => {
    const f = OBLIGATIONS[name]
    at(f.clock!)
    const regular = f.cadence === 'quarterly' || f.cadence === 'monthly'
    const ownStagger: Stagger = f.cadence === 'monthly' ? 'monthly' : '1'
    const stagger: Stagger = opposite ? (ownStagger === 'monthly' ? '1' : 'monthly') : ownStagger
    const id = await vatClient({ vrn: VRN(1), stagger, hmrc: replay(f) })
    const others = await book()
    const before = vatRows(id)

    const r = await look({ trigger: 'startup', firstLook: true })
    expect(r.outcome).toBe('completed')
    expect(r.applied).toEqual(expect.arrayContaining(others))
    const rows = vatRows(id)
    const list = listOf(f)
    const issues = openIssues(id)

    if (f.status !== 200) {
      // INSOLVENT_TRADER: HMRC refuses; NOT_FOUND: HMRC holds nothing. Either way nothing is written to the client's deadlines.
      expect(rows).toEqual(before)
      expect(obligationsStored(id)).toBe(0)
      if (f.status === 403) expect(resultOf(r.runId, id)).toEqual({ outcome: 'failed', error_code: (f.body as { code: string }).code })
      else expect(resultOf(r.runId, id)?.outcome).toBe('applied')
      expect(issues).toContain(refusalIssueKey(id, f.status === 403 ? 'insolvent' : 'not_found'))
      // Kept as the relationship's state (P8.65m); with nothing ever from HMRC, the client has no feed to give it to.
      const refused = f.status === 403 ? 'insolvent' : 'not_found'
      expect(relationshipState(id)).toEqual({ state: refused, feed: undefined })
      // With no obligation ever stored, no end date is guessed for the VAT service (P8.65o).
      expect(endVatService(id), `${name}: no end of the VAT service`).toBeUndefined()
      await again(id, f.status === 403 ? 'failed' : 'unchanged')
      expect(relationshipState(id)).toEqual({ state: refused, feed: undefined })
      return
    }
    expect(relationshipState(id)).toEqual({ state: 'ok', feed: 'ok' })

    // A client with a step its own breaker held is `held`, otherwise `applied` (P8.65v).
    const heldSteps = issues.some((k) => k.startsWith(`hmrc:${id}:held:`))
    expect(resultOf(r.runId, id)?.outcome).toBe(heldSteps ? 'held' : 'applied')
    // Every count from the fixture: each obligation stored once, and each one exactly one row keyed by HMRC's end:
    // filed on HMRC's received date (the row the rules had there is closed, keeping its rule), or open as HMRC has it.
    expect(obligationsStored(id)).toBe(list.length)
    const open = list.filter((o) => o.status === 'O')
    for (const o of list) expect(rows.filter((d) => d.period_end === o.end), `${name}: one row for ${o.end}`).toHaveLength(1)
    for (const o of list.filter((x) => x.status === 'F')) {
      expect(rows.find((d) => d.period_end === o.end), `${name}: ${o.end} filed`).toMatchObject({ status: 'filed', done_on: o.received, due_date: o.due })
    }
    for (const o of open) {
      expect(rows.find((d) => d.period_end === o.end), `${name}: ${o.end} open`).toMatchObject({ status: 'open', due_date: o.due, period_start: o.start, rule: expect.stringMatching(/^vat\.hmrc@/) })
    }
    expect(rows.filter((d) => d.status === 'filed' && d.period_end <= list.map((o) => o.end).reduce((a, b) => (a > b ? a : b)))).toHaveLength(list.length - open.length)

    // Up to HMRC's latest period a row is open only when HMRC shows it open, or while its change waits for a partner (held, never lost);
    // with irregular periods, a period of the record's that HMRC's can't place is kept, never removed.
    const horizon = list.map((o) => o.end).reduce((a, b) => (a > b ? a : b))
    const held = new Set(issues.filter((k) => k.startsWith(`hmrc:${id}:held:`)).map((k) => Number(k.split(':').pop())))
    for (const d of rows.filter((x) => x.status === 'open' && x.period_end <= horizon)) {
      const kept = f.cadence === 'irregular' && !isHmrc(d) && before.some((b) => b.id === d.id && b.status === 'open')
      expect(open.some((o) => o.end === d.period_end && isHmrc(d)) || held.has(d.id) || kept, `${name}: ${d.period_end} open`).toBe(true)
    }
    for (const id of held) expect(rows.find((d) => d.id === id)?.status).toBe('open')

    // Beyond it, the next period is projected at HMRC's cadence, unless HMRC's periods can't tell it (irregular, or one period of another shape than the record's).
    const added = rows.filter((d) => !before.some((b) => b.id === d.id))
    if (regular && (list.length >= 2 || !opposite)) {
      const next = nextEnd(horizon, f.cadence === 'monthly' ? 1 : 3)
      expect(rows.find((d) => d.period_end === next && d.status === 'open' && !isHmrc(d)), `${name}: ${next} projected`).toBeDefined()
    } else {
      expect(added.filter((d) => d.period_end > horizon), `${name}: nothing projected`).toEqual([])
    }

    // The record's stagger against HMRC's periods: a conflict whenever they show another cadence.
    const conflict = previewHmrcUpdates(p.db, partner, { environment: 'sandbox', clientId: id, now: now() }).suggestions.find((s) => s.problem === 'vat_stagger_conflict')
    if (regular && list.length >= 2 && opposite) expect(conflict, `${name}: vat_stagger_conflict`).toMatchObject({ id: 'vatStagger', value: ownStagger })
    else expect(conflict, `${name}: no conflict`).toBeUndefined()

    await again(id)
  })

  // §29.9: HMRC's refusal of an insolvent trader, and a VRN HMRC doesn't know, write nothing and raise one data issue on the client (07 §27.4; P8.65e).
  it.each([
    { name: 'INSOLVENT_TRADER', refusal: 'insolvent' as const, outcome: 'failed' },
    { name: 'NOT_FOUND', refusal: 'not_found' as const, outcome: 'unchanged' }
  ])('$name raises one data issue on the client, and the second run changes nothing', async ({ name, refusal, outcome }) => {
    const f = OBLIGATIONS[name]
    at(f.clock!)
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: replay(f) })
    await book()
    const before = vatRows(id)
    await look({ trigger: 'startup', firstLook: true })
    expect(vatRows(id)).toEqual(before)

    const raised = p.db
      .prepare(`SELECT dedupe_key, source, kind, severity, status, title, detail, client_id, entity, entity_id FROM data_issues WHERE client_id = ? AND substr(dedupe_key, 1, 10) = 'hmrc-sync:'`)
      .all(id)
    const issue = REFUSAL_ISSUES[refusal]
    expect(raised).toEqual([
      {
        dedupe_key: refusalIssueKey(id, refusal),
        source: 'hmrc',
        kind: issue.kind,
        severity: issue.severity,
        status: 'open',
        title: issue.title,
        detail: issue.detail,
        client_id: id,
        entity: 'client',
        entity_id: String(id)
      }
    ])
    expect(issue.title).toBe(
      refusal === 'insolvent' ? 'HMRC: insolvent trader. Deadlines stay; an insolvency practitioner may now file.' : 'HMRC has no VAT record for this VAT number. Deregistered, or a wrong number?'
    )
    // No VRN, period key or body in the key, the title or the detail (07 §29.9).
    for (const text of [refusalIssueKey(id, refusal), issue.title, issue.detail]) {
      expect(text).not.toContain(VRN(1))
      expect(text).not.toContain('{')
    }

    // Kept as the relationship's state (P8.65m).
    expect(relationshipState(id).state).toBe(refusal)

    // Raised once however many looks see it: the second run is the same refusal, and changes nothing, the state and its start included.
    await again(id, outcome)
    expect(openIssues(id).filter((k) => k === refusalIssueKey(id, refusal))).toHaveLength(1)
    expect(relationshipState(id).state).toBe(refusal)
  })

  // A client HMRC fed before, then refused: the planner is given the refusal as the feed state, and removes nothing (07 §27.1, §27.4; P8.65m).
  it.each([
    { name: 'INSOLVENT_TRADER', refusal: 'insolvent' as const, outcome: 'failed' },
    { name: 'NOT_FOUND', refusal: 'not_found' as const, outcome: 'unchanged' }
  ])('$name after obligations: the feed state follows, the deadlines stay, and an answer sets it back to ok', async ({ name, refusal, outcome }) => {
    const fed = OBLIGATIONS.QUARTERLY_OBS_01_OPEN
    at(OBLIGATIONS[name].clock!)
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: replay(fed) })
    await book()
    await look({ trigger: 'startup', firstLook: true })
    const before = vatRows(id)
    expect(before.some((d) => isHmrc(d) && d.status === 'open')).toBe(true)
    expect(relationshipState(id)).toEqual({ state: 'ok', feed: 'ok' })

    // The next day, so the client's calls of the day are not spent (§27.5).
    answers.set(VRN(1), replay(OBLIGATIONS[name]))
    clock += 86_400_000
    await look({ trigger: 'manual_client', only: [id] })
    expect(relationshipState(id)).toEqual({ state: refusal, feed: refusal })
    expect(vatRows(id)).toEqual(before)
    expect(openIssues(id)).toContain(refusalIssueKey(id, refusal))
    // A number HMRC has no VAT record for: a previewed suggestion to end the VAT service at HMRC's last period end (07 §27.4; P8.65o).
    const last = listOf(fed)
      .map((o) => o.end)
      .reduce((a, b) => (a > b ? a : b))
    if (refusal === 'not_found') {
      expect(endVatService(id)).toMatchObject({ value: last, message: expect.stringMatching(/^HMRC has no VAT record for this VAT number\. Its last VAT period ended on /), action: expect.stringMatching(/^End the VAT service on /) })
    } else expect(endVatService(id)).toBeUndefined()
    await again(id, outcome)
    expect(relationshipState(id)).toEqual({ state: refusal, feed: refusal })

    // HMRC answers with the obligations again: ok, and the issue resolved.
    answers.set(VRN(1), replay(fed))
    clock += 86_400_000
    await look({ trigger: 'manual_client', only: [id] })
    expect(relationshipState(id)).toEqual({ state: 'ok', feed: 'ok' })
    expect(openIssues(id)).not.toContain(refusalIssueKey(id, refusal))
    expect(vatRows(id)).toEqual(before)
    expect(endVatService(id)).toBeUndefined()
  })
})

// ── The synthetic cases ─────────────────────────────────────────────────────

describe('the synthetic cases (07 §29.9)', () => {
  const Q2 = OBLIGATIONS.QUARTERLY_OBS_02_OPEN

  it('401 with a successful probe: this client only is skipped, the connection is kept and the look goes on', async () => {
    at(Q2.clock!)
    const a = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: always(OTHER.UNAUTHORISED) })
    const b = await vatClient({ vrn: VRN(2), stagger: '1', hmrc: replay(Q2) })
    await book()
    const before = vatRows(a)
    const r = await look({ trigger: 'startup' })
    expect(r.outcome).toBe('completed')
    expect(resultOf(r.runId, a)).toEqual({ outcome: 'failed', error_code: 'INVALID_CREDENTIALS' })
    expect(resultOf(r.runId, b)?.outcome).toBe('applied')
    expect(seen.filter((s) => s.path === '/hello/user')).toEqual([{ vrn: null, path: '/hello/user', status: 200 }])
    expect(p.db.prepare('SELECT status FROM hmrc_connections').get()).toEqual({ status: 'connected' })
    expect(vatRows(a)).toEqual(before)
    expect(vatRows(b).filter(isHmrc)).toHaveLength(listOf(Q2).length)
    await again(a, 'failed')
    await again(b)
  })

  it('401 with a failed probe: the connection needs reconnecting, the look stops, and the clients not reached stay due', async () => {
    at(Q2.clock!)
    probe = OTHER.UNAUTHORISED
    await vatClient({ vrn: VRN(1), stagger: '1', hmrc: always(OTHER.UNAUTHORISED) })
    const b = await vatClient({ vrn: VRN(2), stagger: '1', hmrc: replay(Q2) })
    const r = await look({ trigger: 'startup' })
    expect(r).toMatchObject({ outcome: 'stopped', stopReason: 'needs_reconnect', applied: [] })
    expect(p.db.prepare('SELECT status FROM hmrc_connections').get()).toEqual({ status: 'needs_reconnect' })
    expect(r.putOff).toContain(b)
    expect(vatRows(b).some(isHmrc)).toBe(false)
    // The second run starts nothing until the connection is made again.
    const before = state()
    const second = await look({ trigger: 'daily' })
    expect(second).toMatchObject({ outcome: 'refused', message: RECONNECT_MESSAGE })
    expect(state()).toBe(before)
  })

  it('403 under one connection and 200 under another: the refused client is skipped, the other applied', async () => {
    at(Q2.clock!)
    connections.push(connect('XARN7654321'))
    // The second ARN joins the basis the setting was moved on under, as a fresh sign-off would.
    setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(p.db, savedFeedEnvironment(p.db)))
    const [first, second] = connections
    const refusedUnderFirst: Hmrc = (ask) => (ask.connectionId === first ? OTHER.NOT_AUTHORISED : replay(Q2)(ask))
    const a = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: refusedUnderFirst, connectionId: first })
    const b = await vatClient({ vrn: VRN(2), stagger: '1', hmrc: refusedUnderFirst, connectionId: second })
    await book()
    const before = vatRows(a)
    const r = await look({ trigger: 'startup' })
    expect(r.outcome).toBe('completed')
    expect(resultOf(r.runId, a)).toEqual({ outcome: 'failed', error_code: 'CLIENT_OR_AGENT_NOT_AUTHORISED' })
    expect(resultOf(r.runId, b)?.outcome).toBe('applied')
    expect(vatRows(a)).toEqual(before)
    expect(vatRows(b).filter(isHmrc)).toHaveLength(listOf(Q2).length)
    // Its only connection refused it: not authorised, kept as the state (P8.65t).
    expect(relationshipState(a).state).toBe('not_authorised')
    expect(relationshipState(b).state).toBe('ok')
    await again(a, 'failed')
    await again(b)
  })

  /** A second connection, in the basis the feed setting was moved on under, as a fresh sign-off would. */
  const secondConnection = (): [number, number] => {
    connections.push(connect('XARN7654321'))
    setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(p.db, savedFeedEnvironment(p.db)))
    return [connections[0], connections[1]]
  }
  /** The client's relationship under another connection too. */
  const alsoUnder = (clientId: number, vrn: string, connectionId: number): void => {
    const t = now().toISOString()
    p.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?, ?, ?)`
      )
      .run(clientId, connectionId, vatFingerprint(vrn), t, t, t)
    confirmHmrcIdentity(p.db, partner, { environment: 'sandbox', clientId, now: now() })
  }
  const statesOf = (clientId: number): Array<{ connection_id: number; state: string; state_since: string }> =>
    p.db.prepare("SELECT connection_id, state, state_since FROM hmrc_relationships WHERE client_id = ? AND service = 'MTD-VAT' ORDER BY connection_id").all(clientId) as Array<{
      connection_id: number
      state: string
      state_since: string
    }>

  it('403 then 200 on one client: the sync asks again under its next connection, and applies that answer (P8.65t)', async () => {
    at(Q2.clock!)
    const [first, second] = secondConnection()
    const refusedUnderFirst: Hmrc = (ask) => (ask.connectionId === first ? OTHER.NOT_AUTHORISED : replay(Q2)(ask))
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: refusedUnderFirst, connectionId: first })
    alsoUnder(id, VRN(1), second)
    await book()
    const r = await look({ trigger: 'startup' })
    expect(r.outcome).toBe('completed')
    expect(resultOf(r.runId, id)?.outcome).toBe('applied')
    expect(vatRows(id).filter(isHmrc)).toHaveLength(listOf(Q2).length)
    expect(statesOf(id).map((x) => [x.connection_id, x.state])).toEqual([
      [first, 'not_authorised'],
      [second, 'ok']
    ])
    // One refusal, then every obligations call under the second connection answered.
    const asked = seen.filter((x) => x.vrn === VRN(1) && x.path.endsWith('/obligations')).map((x) => x.status)
    expect(asked[0]).toBe(403)
    expect(asked.slice(1).length).toBeGreaterThan(0)
    expect(asked.slice(1).every((s) => s === 200)).toBe(true)
    // The next day's look (the day's calls spent) reads it under the connection that answered first, and changes nothing.
    clock += 86_400_000
    seen = []
    await look({ trigger: 'manual_client', only: [id] })
    expect(seen.filter((x) => x.vrn === VRN(1) && x.status === 403)).toEqual([])
    await again(id)
  })

  it('403 under every connection: every relationship is not authorised, the feed freezes, and the client is read again 7 days after (P8.65t)', async () => {
    at(Q2.clock!)
    const [first, second] = secondConnection()
    let refuse = false
    const hmrc: Hmrc = (ask) => (refuse ? OTHER.NOT_AUTHORISED : replay(Q2)(ask))
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc, connectionId: first })
    alsoUnder(id, VRN(1), second)
    await book()
    await look({ trigger: 'startup', firstLook: true })
    const before = vatRows(id)
    expect(relationshipStates(id)).toEqual({ states: ['ok', 'ok'], feed: 'ok' })

    refuse = true
    clock += 86_400_000
    const r = await look({ trigger: 'manual_client', only: [id] })
    expect(resultOf(r.runId, id)).toEqual({ outcome: 'failed', error_code: 'CLIENT_OR_AGENT_NOT_AUTHORISED' })
    expect(seen.filter((x) => x.vrn === VRN(1) && x.status === 403)).toHaveLength(2)
    expect(relationshipStates(id)).toEqual({ states: ['not_authorised', 'not_authorised'], feed: 'not_authorised' })
    expect(vatRows(id)).toEqual(before)
    const since = statesOf(id).map((x) => x.state_since)
    // The same refusal again keeps the state and its start.
    await again(id, 'failed')
    expect(statesOf(id).map((x) => x.state_since)).toEqual(since)

    // Not due at the looks of the week after; due once 7 days have passed since the state's start.
    clock += 6 * 86_400_000
    expect(dueClients(p.db, 'sandbox', now()).some((c) => c.clientId === id)).toBe(false)
    clock += 86_400_000
    expect(dueClients(p.db, 'sandbox', now()).find((c) => c.clientId === id)).toMatchObject({ connectionId: first, alternates: [{ connectionId: second }] })
  })

  it('429: tried five times, the client is skipped and stays due; the others are applied', async () => {
    at(Q2.clock!)
    const a = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: always(OTHER.THROTTLED) })
    const b = await vatClient({ vrn: VRN(2), stagger: '1', hmrc: replay(Q2) })
    await book()
    const before = vatRows(a)
    const r = await look({ trigger: 'startup' })
    expect(r.outcome).toBe('completed')
    expect(resultOf(r.runId, a)).toEqual({ outcome: 'failed', error_code: 'MESSAGE_THROTTLED_OUT' })
    expect(seen.filter((s) => s.status === 429)).toHaveLength(5)
    expect(r.applied).toContain(b)
    expect(r.applied).not.toContain(a)
    expect(vatRows(a)).toEqual(before)
    expect(dueClients(p.db, 'sandbox', now()).map((d) => d.clientId)).toEqual([a])
    await again(a, 'failed')
    await again(b)
  })

  it('503: maintenance stops the look; nothing is written for the client and the rest stay due', async () => {
    at(Q2.clock!)
    const a = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: always(OTHER.MAINTENANCE) })
    const b = await vatClient({ vrn: VRN(2), stagger: '1', hmrc: replay(Q2) })
    const deadlines = (): unknown => p.db.prepare('SELECT * FROM deadlines ORDER BY id').all()
    const before = deadlines()
    const r = await look({ trigger: 'startup' })
    expect(r).toMatchObject({ outcome: 'stopped', stopReason: 'error', applied: [] })
    expect(resultOf(r.runId, a)).toEqual({ outcome: 'failed', error_code: 'SCHEDULED_MAINTENANCE' })
    expect(seen.filter((s) => s.vrn === VRN(2))).toEqual([])
    expect(r.putOff).toEqual([b])
    expect(deadlines()).toEqual(before)
    await again(a, 'failed')
  })

  it('a 9999 final return: HMRC’s final period is the last, and nothing is projected after it', async () => {
    const f = OBLIGATIONS.SYNTHETIC_FINAL_RETURN
    at(f.clock!)
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: replay(f) })
    await book()
    const before = vatRows(id)
    const r = await look({ trigger: 'startup' })
    // A row the rules had after it waits for a partner, so the client is `held` (P8.65v).
    const waits = openIssues(id).some((k) => k.startsWith(`hmrc:${id}:held:`))
    expect(resultOf(r.runId, id)?.outcome).toBe(waits ? 'held' : 'applied')
    const final = listOf(f).find((o) => o.periodKey === '9999')!
    const rows = vatRows(id)
    expect(rows.find((d) => d.period_end === final.end)).toMatchObject({ status: 'open', due_date: final.due, rule: expect.stringMatching(/^vat\.hmrc@/), basis: expect.stringMatching(/^Final VAT return/) })
    // No row is added after it, and a row the rules had there is open only while a partner decides (held).
    expect(rows.filter((d) => d.period_end > final.end && !before.some((b) => b.id === d.id))).toEqual([])
    const issues = openIssues(id)
    for (const d of rows.filter((x) => x.period_end > final.end && x.status === 'open')) expect(issues).toContain(heldIssueKey(id, d.id))
    // The VAT service still runs past it: a previewed suggestion to end it there, and a plan problem (07 §27.4; P8.65f, P8.65l).
    const suggestion = previewHmrcUpdates(p.db, partner, { environment: 'sandbox', clientId: id, now: now() }).suggestions.find((s) => s.id === 'endVatService')
    expect(suggestion).toMatchObject({ value: final.end, action: expect.stringMatching(/^End the VAT service on /) })
    expect(clientDeadlines(p.db, partner, id, now()).cannotWorkOut).toContainEqual(expect.objectContaining({ service: 'vat', fix: 'services', need: expect.stringMatching(/^HMRC shows a final VAT return for the period ending /) }))
    await again(id)
  })

  it('a 0000 obligation is stored and never matched to a deadline', async () => {
    const f = OBLIGATIONS.SYNTHETIC_OUTSIDE_PERIOD
    at(f.clock!)
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: replay(f) })
    await book()
    await look({ trigger: 'startup' })
    expect(obligationsStored(id)).toBe(listOf(f).length)
    const outside = listOf(f).find((o) => o.periodKey === '0000')!
    expect(vatRows(id).filter((d) => d.period_end === outside.end && isHmrc(d))).toEqual([])
    expect(vatRows(id).filter(isHmrc)).toHaveLength(listOf(f).length - 1)
    await again(id)
  })

  it('a fulfilled obligation straddling the window’s from: the row is closed, and never removed when HMRC stops listing it', async () => {
    const f = OBLIGATIONS.SYNTHETIC_STRADDLE
    at(f.clock!)
    let window: 'overlap' | 'start' = 'overlap'
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: (ask) => replay(f, { window })(ask) })
    await book()
    const straddling = listOf(f)[0]
    const from = new Date(clock - 365 * 86_400_000).toISOString().slice(0, 10)
    expect(straddling.start < from && straddling.end >= from).toBe(true)
    await look({ trigger: 'startup' })
    const row = vatRows(id).find((d) => d.period_end === straddling.end)!
    expect(row).toMatchObject({ status: 'filed', done_on: straddling.received })
    await again(id)
    // The next day HMRC reads the window by start: the straddling period is no longer listed, and its row stays as it was.
    window = 'start'
    clock += 86_400_000
    await look({ trigger: 'manual_client', only: [id] })
    expect(vatRows(id).find((d) => d.id === row.id)).toEqual(row)
    await again(id)
  })

  it('30 of 40 clients with an empty obligations list: the whole look is held, nothing is flagged or changed, and the six-hourly check afterwards changes nothing (P8.65k, P8.65q)', async () => {
    const f = Q2
    at(f.clock!)
    const empty = { now: false }
    const ids: number[] = []
    for (let k = 0; k < 40; k++) {
      const emptied = k < 30
      ids.push(await vatClient({ vrn: VRN(10 + k), stagger: '1', hmrc: (ask) => (emptied && empty.now ? replay(OBLIGATIONS.SYNTHETIC_EMPTY)(ask) : replay(f)(ask)) }))
    }
    const first = await look({ trigger: 'startup' })
    expect(first.outcome).toBe('completed')
    for (const id of ids) expect(vatRows(id).filter(isHmrc)).toHaveLength(listOf(f).length)
    const openHmrc = new Map(ids.map((id) => [id, vatRows(id).filter((d) => isHmrc(d) && d.status === 'open').map((d) => d.id)]))
    for (const id of ids) expect(openHmrc.get(id)!.length).toBeGreaterThan(0)
    empty.now = true
    clock += 86_400_000
    const before = JSON.stringify(ids.map(vatRows))
    const issuesBefore = JSON.stringify(ids.map(openIssues))
    const accepted = snapshotsIn('accepted')
    const r = await look({ trigger: 'daily' })
    // The per-client breaker would hold 30 of the 40 staged clients, over 20% of them: the run breaker holds the whole look (P8.65q).
    expect(r.outcome).toBe('held')
    expect(r.applied).toEqual([])
    expect([...r.held].sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b))
    for (const id of ids) expect(resultOf(r.runId, id)?.outcome).toBe('held')
    expect(r.totals).toMatchObject({ removed: 0, closed: 0, superseded: 0, moved: 0, flagged: 0, held: ids.slice(0, 30).reduce((n, id) => n + openHmrc.get(id)!.length, 0) })
    // Every answer the look staged waits, held; none is accepted or left pending.
    expect(snapshotsIn('pending')).toBe(0)
    expect(snapshotsIn('accepted')).toBe(accepted)
    expect(snapshotsIn('held')).toBeGreaterThanOrEqual(30)
    // Nothing applied: the deadlines are unchanged, nothing is flagged withdrawn and no applied plan raised a held issue.
    expect(JSON.stringify(ids.map(vatRows))).toBe(before)
    expect(JSON.stringify(ids.map(openIssues))).toBe(issuesBefore)
    const withdrawn = (id: number): boolean => openIssues(id).some((k) => k.startsWith(`hmrc:${id}:hmrc_obligation_withdrawn:`))
    expect(ids.filter(withdrawn)).toEqual([])
    const heldKeys = (id: number): string[] => openIssues(id).filter((k) => k.startsWith(`hmrc:${id}:held:`))
    expect(ids.filter((id) => heldKeys(id).length > 0)).toEqual([])
    // The six-hourly check afterwards changes nothing either.
    regenerateAllDeadlines(p.db, { actor: null, now: now(), trigger: 'six_hourly_check' })
    expect(JSON.stringify(ids.map(vatRows))).toBe(before)
    expect(ids.filter(withdrawn)).toEqual([])
    // A client whose answers did not change, looked at on its own afterwards: its answers, held with the run, are read again and applied, its deadlines as they were.
    const kept = vatRows(ids[39])
    clock += 3_600_000
    const own = await look({ trigger: 'manual_client', only: [ids[39]] })
    expect(own.outcome).toBe('completed')
    expect(resultOf(own.runId, ids[39])?.outcome).toBe('applied')
    expect(vatRows(ids[39])).toEqual(kept)
  })

  it('a partner accepting one emptied client of the held 30 of 40: each row HMRC stopped listing stays open and is flagged, none is not needed or deleted, and a second look changes nothing (OD-80)', async () => {
    const f = Q2
    at(f.clock!)
    const empty = { now: false }
    const ids: number[] = []
    for (let k = 0; k < 40; k++) {
      const emptied = k < 30
      ids.push(await vatClient({ vrn: VRN(10 + k), stagger: '1', hmrc: (ask) => (emptied && empty.now ? replay(OBLIGATIONS.SYNTHETIC_EMPTY)(ask) : replay(f)(ask)) }))
    }
    await look({ trigger: 'startup' })
    const [a] = ids
    const gone = vatRows(a).filter((d) => isHmrc(d) && d.status === 'open')
    expect(gone).toHaveLength(listOf(f).filter((o) => o.status === 'O').length)
    expect(gone.length).toBeGreaterThan(0)
    empty.now = true
    clock += 86_400_000
    const held = await look({ trigger: 'daily' })
    expect(held.outcome).toBe('held')
    const rowsBefore = vatRows(a)
    const others = (): string => JSON.stringify(ids.slice(1).map((id) => [vatRows(id), openIssues(id)]))
    const othersBefore = others()
    grantReauth('session-1', now())
    const ctx: ReauthContext = { session: { id: 'session-1' }, now }
    try {
      expect(acceptHeld(p.db, partner, ctx, { clientId: a, now: now() }).snapshots).toBeGreaterThan(0)
    } finally {
      clearAllReauth()
    }
    // Each row HMRC stopped listing is still there and open, HMRC's and due when it was; its basis says why it is kept (OD-80 (a), 07 §27.4).
    const rows = vatRows(a)
    expect(rows.map((d) => d.id)).toEqual(rowsBefore.map((d) => d.id))
    for (const d of gone)
      expect(rows.find((x) => x.id === d.id)).toEqual({ ...d, basis: expect.stringMatching(/ \(HMRC no longer lists this period; kept open to be checked\)$/) })
    // None is not needed, and none was retired.
    expect(p.db.prepare("SELECT id FROM deadlines WHERE client_id = ? AND (status = 'not_needed' OR not_needed_reason IS NOT NULL OR rule LIKE 'retired:%')").all(a)).toEqual([])
    // Each is flagged for a person to check, in the accepting run itself, and none waits for a partner any more.
    const flags = openIssues(a).filter((k) => k.startsWith(`hmrc:${a}:hmrc_obligation_withdrawn:`))
    expect(flags).toEqual(gone.map((d) => `hmrc:${a}:hmrc_obligation_withdrawn:${d.id}`).sort())
    expect(openIssues(a).filter((k) => k.startsWith(`hmrc:${a}:held:`))).toEqual([])
    // The other clients are as the held look left them: nothing applied or flagged for them.
    expect(others()).toBe(othersBefore)
    // A second look at the client, HMRC's list still empty, changes nothing: the rows are not held or flagged again; nor does the six-hourly check.
    await again(a)
    const before = state()
    regenerateAllDeadlines(p.db, { actor: null, now: now(), trigger: 'six_hourly_check' })
    expect(state()).toBe(before)
  })

  it('a historic gap row HMRC shows open goes back on the worklist', async () => {
    const f = Q2
    at(f.clock!)
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: replay(f) })
    await book()
    const open = listOf(f).find((o) => o.status === 'O')!
    const gap = vatRows(id).find((d) => d.period_end === open.end)!
    p.db.prepare('UPDATE deadlines SET historic = 1 WHERE id = ?').run(gap.id)
    await look({ trigger: 'startup' })
    expect(vatRows(id).find((d) => d.id === gap.id)).toMatchObject({ status: 'open', historic: 0, rule: expect.stringMatching(/^vat\.hmrc@/), due_date: open.due })
    await again(id)
  })

  it('a manual row in a slot with a different end is kept and flagged, and HMRC’s row is added beside it', async () => {
    const f = Q2
    at(f.clock!)
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: replay(f) })
    await book()
    const open = listOf(f).find((o) => o.status === 'O')!
    const manualEnd = new Date(Date.parse(open.end) - 5 * 86_400_000).toISOString().slice(0, 10)
    const manual = Number(
      p.db
        .prepare(`INSERT INTO deadlines (client_id, kind, period_end, source, due_date, basis, rule, origin, status) VALUES (?, 'vat_return', ?, '', ?, 'Entered by hand', '', 'manual', 'open')`)
        .run(id, manualEnd, open.due).lastInsertRowid
    )
    await look({ trigger: 'startup' })
    expect(vatRows(id).find((d) => d.id === manual)).toMatchObject({ status: 'open', period_end: manualEnd, origin: 'manual' })
    expect(openIssues(id)).toContain(`hmrc:${id}:hmrc_manual_slot:${manual}`)
    expect(vatRows(id).find((d) => d.period_end === open.end && isHmrc(d))).toMatchObject({ status: 'open' })
    await again(id)
  })

  it('a VRN on two clients feeds neither until a person names the one that files', async () => {
    const f = Q2
    at(f.clock!)
    const a = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: replay(f), name: 'Alder Bakeries Ltd' })
    const b = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: replay(f), name: 'Alder Group Ltd' })
    await book()
    const before = [vatRows(a), vatRows(b)]
    await look({ trigger: 'startup' })
    expect([vatRows(a), vatRows(b)]).toEqual(before)
    expect(openIssues(a)).toContain(sharedIssueKey(a))
    expect(openIssues(b)).toContain(sharedIssueKey(b))
    await again(a)
    await again(b)
  })

  it('the feed switched off after a sync keeps every open HMRC row', async () => {
    const f = Q2
    at(f.clock!)
    const id = await vatClient({ vrn: VRN(1), stagger: '1', hmrc: replay(f) })
    await book()
    await look({ trigger: 'startup' })
    const openHmrc = vatRows(id).filter((d) => isHmrc(d) && d.status === 'open')
    expect(openHmrc).toHaveLength(listOf(f).filter((o) => o.status === 'O').length)
    setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, 'off')
    clock += 86_400_000
    const r = await look({ trigger: 'manual_client', only: [id] })
    expect(resultOf(r.runId, id)?.outcome).toBe('shadow')
    for (const d of openHmrc) expect(vatRows(id).find((x) => x.id === d.id)).toMatchObject({ status: 'open', period_end: d.period_end, due_date: d.due_date })
    // The second run that day is a shadow look again, and changes nothing.
    await again(id, 'shadow')
  })
})
