/**
 * A plan the circuit breaker held for a trigger that is not the sync (P8.61b;
 * 07 §27.1 "A plan held there is recorded in the ledger with its trigger",
 * §27.2 row 1221, §30.6 `hmrc.changesHeld`): the ledger's recordHeldPlan()
 * writes one finished `held` run with the plan's trigger and its one client
 * result, and notices.ts's notifyHeldPlan() tells partners once per run on
 * the client's held subject, which the next look holding nothing of the
 * client's completes. The plans are written by the test as compliance hands
 * them over (`HeldDeadlinePlan`); nothing reaches HMRC.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEADLINE_RULES_VERSION, type HmrcItsaFeed, type HmrcItsaObligation } from '@shared/domain/deadlines'
import { setSetting } from '@main/db/settings'
import { FACT_KEYS, HMRC_FACT_SOURCE, confirmHmrcIdentity, registerHmrcDeadlineFacts, vatFingerprint } from '@main/integrations/hmrc'
import { OBLIGATIONS_PATH } from '@main/integrations/hmrc/apis/vat'
import { clearDeadlineFactSources, clearHeldPlanRecorders, registerDeadlineFactSource, registerHeldPlanRecorder, regenerateAllDeadlines, regenerateDeadlines } from '@main/records/compliance'
import { raiseIssue, resolveIssue } from '../../../../src/main/access/issues'
import type { Db } from '../../../../src/main/db/connection'
import { CHANGES_HELD_KIND, SYNC_FINISHED_KIND, clientHeldSubject, notifyHeldPlan, notifySyncRun } from '../../../../src/main/integrations/hmrc/notices'
import { closeRun, getRun, lastGoodSync, noSteps, noTotals, openRun, recordHeldPlan, writeClientResult, type HeldPlanTrigger } from '../../../../src/main/integrations/hmrc/sync/ledger'
import { reconciliationReport } from '../../../../src/main/integrations/hmrc/sync/report'
import { catchUpAtStart } from '../../../../src/main/integrations/hmrc/sync/schedule'
import { rejectHeld } from '../../../../src/main/integrations/hmrc/sync/shadow'
import { PARSER_VERSION } from '../../../../src/main/integrations/hmrc/sync/store'
import { clearAllReauth, grantReauth, type ReauthContext } from '../../../../src/main/auth/reauth'
import type { HeldDeadlinePlan } from '../../../../src/main/records/compliance'
import { addClient, createTestDb } from '../../../helpers/db'
import { NOW, partner, practice, staff, type Practice } from '../../compliance/helpers'
import { feedBasis as savedFeedBasis } from '@main/integrations/hmrc/sync/facts'
import { currentEnvironment as savedFeedEnvironment } from '@main/integrations/hmrc/settings'

const TRIGGERS: Array<[HeldPlanTrigger, string]> = [
  ['six_hourly_check', 'The six-hourly deadline check'],
  ['client_change', 'A client edit'],
  ['import', 'An import'],
  ['feed_setting', 'A change to the HMRC feed setting'],
  ['environment_switch', 'A switch of HMRC environment'],
  ['parser_upgrade', 'An update to how HMRC’s answers are read'],
  ['rules_bump', 'An update to the deadline rules']
]

const VRN = '123456789'
const NINO = 'QQ123456C'
const PERIOD_KEY = '26A1'

/** A partner who has just confirmed their password, as rejecting a held change asks. */
const SESSION = 'held-plans-session'
const REAUTH: ReauthContext = { session: { id: SESSION }, now: () => NOW }
/** The six-hourly checks after `NOW`. */
const CHECKS = [new Date(NOW.getTime() + 6 * 3_600_000), new Date(NOW.getTime() + 12 * 3_600_000)]

let db: Db
let clientId: number
const now = new Date('2026-11-09T10:00:00.000Z')

/** A held plan; its steps are VAT's unless `services` says otherwise. */
const plan = (trigger: HeldPlanTrigger, over: Partial<HeldDeadlinePlan> = {}): HeldDeadlinePlan => {
  const steps = over.steps ?? ['VAT return for the period ending 30 Sept 2026: remove it', 'VAT return for the period ending 31 Dec 2026: move its due date to 7 Feb 2027']
  return { clientId, trigger, held: steps.length, why: 'over a fifth of the open VAT returns would change', steps, services: [{ service: 'MTD-VAT', steps }], ...over }
}

const record = (trigger: HeldPlanTrigger, over: Partial<HeldDeadlinePlan> = {}): number =>
  recordHeldPlan(db, { environment: 'sandbox', plan: plan(trigger, over), pcName: 'PC-1', appVersion: '1.2.3' }, now)

const notices = (kind: string): Array<Record<string, unknown>> =>
  db
    .prepare('SELECT audience, recipient_id, severity, title, body, subject_key, dedupe_key, client_id, route, route_params, done_reason FROM notifications WHERE kind = ? ORDER BY id')
    .all(kind) as Array<Record<string, unknown>>

beforeEach(() => {
  db = createTestDb().db
  clientId = addClient(db, { name: 'Acme Trading Ltd' })
  db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(`GB${VRN}`, clientId)
})

describe('recordHeldPlan', () => {
  it.each(TRIGGERS)('a plan held under %s gives one finished held run and one client result', (trigger) => {
    const runId = record(trigger)
    const run = db.prepare('SELECT * FROM hmrc_sync_runs').all() as Array<Record<string, unknown>>
    expect(run).toEqual([
      {
        id: runId,
        environment: 'sandbox',
        trigger_kind: trigger,
        pc_name: 'PC-1',
        started_at: now.toISOString(),
        heartbeat_at: now.toISOString(),
        finished_at: now.toISOString(),
        outcome: 'held',
        stop_reason: null,
        clients_due: 1,
        clients_done: 1,
        calls: 0,
        throttled: 0,
        server_errors: 0,
        added: 0,
        closed: 0,
        moved: 0,
        reversioned: 0,
        superseded: 0,
        removed: 0,
        flagged: 0,
        held: 2,
        rules_version: DEADLINE_RULES_VERSION,
        parser_version: PARSER_VERSION,
        app_version: '1.2.3'
      }
    ])
    const results = db.prepare('SELECT * FROM hmrc_sync_client_results').all() as Array<Record<string, unknown>>
    expect(results).toEqual([
      {
        id: expect.any(Number),
        run_id: runId,
        environment: 'sandbox',
        client_id: clientId,
        service: 'MTD-VAT',
        outcome: 'held',
        error_code: null,
        calls: 0,
        obligations_seen: 0,
        added: 0,
        closed: 0,
        moved: 0,
        reversioned: 0,
        superseded: 0,
        removed: 0,
        flagged: 0,
        held: 2,
        diff: JSON.stringify([
          { change: 'held', step: 'VAT return for the period ending 30 Sept 2026: remove it' },
          { change: 'held', step: 'VAT return for the period ending 31 Dec 2026: move its due date to 7 Feb 2027' }
        ])
      }
    ])
    expect(getRun(db, runId)).toMatchObject({ trigger, outcome: 'held', clientsDue: 1, clientsDone: 1, held: 2 })
    // Nothing else is written.
    expect(db.prepare('SELECT count(*) AS n FROM notifications').get()).toEqual({ n: 0 })
  })

  it('writes one client result per service whose steps it held, each with its own steps and count (P8.80b)', () => {
    const vatStep = 'VAT return for the period ending 30 Sept 2026: remove it'
    const itStep = (q: string): string => `MTD quarterly update for the period ending ${q}: remove it`
    const steps = [vatStep, itStep('5 Jan 2027'), itStep('5 Apr 2027')]
    const runId = record('client_change', {
      held: 3,
      steps,
      services: [
        { service: 'MTD-VAT', steps: [vatStep] },
        { service: 'MTD-IT', steps: [itStep('5 Jan 2027'), itStep('5 Apr 2027')] }
      ]
    })
    expect(db.prepare('SELECT held FROM hmrc_sync_runs WHERE id = ?').get(runId)).toEqual({ held: 3 })
    expect(db.prepare('SELECT service, outcome, calls, held, diff FROM hmrc_sync_client_results WHERE run_id = ? ORDER BY id').all(runId)).toEqual([
      { service: 'MTD-VAT', outcome: 'held', calls: 0, held: 1, diff: JSON.stringify([{ change: 'held', step: vatStep }]) },
      {
        service: 'MTD-IT',
        outcome: 'held',
        calls: 0,
        held: 2,
        diff: JSON.stringify([
          { change: 'held', step: itStep('5 Jan 2027') },
          { change: 'held', step: itStep('5 Apr 2027') }
        ])
      }
    ])
  })

  it('writes an Income Tax plan under MTD-IT alone, and a plan naming no service under MTD-VAT', () => {
    const it1 = 'MTD quarterly update for the period ending 5 Jan 2027: remove it'
    const itRun = record('import', { held: 1, steps: [it1], services: [{ service: 'MTD-IT', steps: [it1] }] })
    expect(db.prepare('SELECT service, held FROM hmrc_sync_client_results WHERE run_id = ?').all(itRun)).toEqual([{ service: 'MTD-IT', held: 1 }])
    const bare = record('import', { services: [] })
    expect(db.prepare('SELECT service, held FROM hmrc_sync_client_results WHERE run_id = ?').all(bare)).toEqual([{ service: 'MTD-VAT', held: 2 }])
  })

  it('does not count as a look: no last good sync, and it never blocks a look from starting', () => {
    record('client_change')
    expect(lastGoodSync(db, 'sandbox', clientId)).toBeNull()
    expect(openRun(db, { environment: 'sandbox', trigger: 'daily', pcName: 'PC-1', appVersion: '1.2.3', now })).not.toBeNull()
  })
})

/** A look of the sync's own that started `minutesAgo` before `now` and ended a minute later with `outcome`. */
const look = (minutesAgo: number, outcome: 'completed' | 'interrupted'): number => {
  const started = new Date(now.getTime() - minutesAgo * 60_000)
  const runId = openRun(db, { environment: 'sandbox', trigger: 'daily', pcName: 'PC-1', appVersion: '1.2.3', now: started })!.runId
  writeClientResult(db, { runId, environment: 'sandbox', clientId, service: 'MTD-VAT', outcome: 'unchanged', calls: 3, obligationsSeen: 2 })
  closeRun(db, runId, { outcome, totals: { ...noTotals(), clientsDue: 1, clientsDone: 1 } }, new Date(started.getTime() + 60_000))
  return runId
}

describe('a held plan is not the latest look (P8.61e)', () => {
  it('the report of the latest look stays on the look after a plan held for a client edit', () => {
    const lookId = look(30, 'completed')
    const heldId = record('client_change')
    expect(reconciliationReport(db, null, now)).toMatchObject({ runId: lookId })
    // Asked for by its run id, the held plan's run is still shown.
    expect(reconciliationReport(db, heldId, now)).toMatchObject({ runId: heldId })
  })

  it('a held plan has no report of its own as the latest when no look has run', () => {
    record('six_hourly_check')
    expect(reconciliationReport(db, null, now)).toBeNull()
  })

  it('an interrupted look followed by a held plan still catches up at start', () => {
    // A completed look within the hour: only the interruption makes it catch up.
    look(40, 'completed')
    look(20, 'interrupted')
    record('six_hourly_check')
    expect(catchUpAtStart(db, 'sandbox', now)).toBe(true)
  })

  it('a completed look within the hour followed by a held plan does not catch up', () => {
    look(30, 'completed')
    record('client_change')
    expect(catchUpAtStart(db, 'sandbox', now)).toBe(false)
  })
})

describe('notifyHeldPlan', () => {
  it.each(TRIGGERS)('a plan held under %s tells partners once, with the trigger in words', (trigger, words) => {
    const runId = record(trigger)
    expect(notifyHeldPlan(db, runId, now)).toBe(true)
    expect(notices(CHANGES_HELD_KIND)).toEqual([
      {
        audience: 'partners',
        recipient_id: null,
        severity: 'warning',
        title: 'Acme Trading Ltd: deadline changes held for a partner',
        body: `${words} would make 2 changes to Acme Trading Ltd’s deadlines that the breaker holds for a partner. Accept or reject them on the client’s deadlines.`,
        subject_key: `hmrc.changesHeld:sandbox:client:${clientId}`,
        dedupe_key: `hmrc.changesHeld:sandbox:client:${clientId}:run:${runId}`,
        client_id: clientId,
        route: 'clientFile',
        route_params: JSON.stringify({ clientId, tab: 'deadlines' }),
        done_reason: null
      }
    ])
    expect(notices(SYNC_FINISHED_KIND)).toEqual([])
  })

  it('the same run twice gives one notice, even once it was dealt with', () => {
    const runId = record('import')
    expect(notifyHeldPlan(db, runId, now)).toBe(true)
    db.prepare("UPDATE notifications SET done_at = ?, done_reason = 'dismissed'").run(now.toISOString())
    expect(notifyHeldPlan(db, runId, now)).toBe(false)
    expect(notices(CHANGES_HELD_KIND)).toHaveLength(1)
    // A second plan held is a run of its own, and a notice of its own.
    expect(notifyHeldPlan(db, record('import', { held: 1, steps: ['VAT return for the period ending 31 Mar 2027: remove it'] }), now)).toBe(true)
    expect(notices(CHANGES_HELD_KIND)[1].body).toBe(
      'An import would make 1 change to Acme Trading Ltd’s deadlines that the breaker holds for a partner. Accept or reject them on the client’s deadlines.'
    )
  })

  it('raises nothing for a run of the sync’s own, a run not held, or a run not in the ledger', () => {
    const look = openRun(db, { environment: 'sandbox', trigger: 'daily', pcName: 'PC-1', appVersion: '1.2.3', now })!.runId
    writeClientResult(db, { runId: look, environment: 'sandbox', clientId, service: 'MTD-VAT', outcome: 'held', calls: 3, obligationsSeen: 2, counts: { ...noSteps(), held: 2 } })
    expect(notifyHeldPlan(db, look, now)).toBe(false)
    closeRun(db, look, { outcome: 'held', totals: { ...noTotals(), clientsDue: 1, clientsDone: 1, held: 2 } }, now)
    expect(notifyHeldPlan(db, look, now)).toBe(false)
    expect(notifyHeldPlan(db, 9999, now)).toBe(false)
    expect(notices(CHANGES_HELD_KIND)).toEqual([])
  })

  it('writes no VRN, NINO or period key', () => {
    const runId = record('client_change')
    notifyHeldPlan(db, runId, now)
    const written = JSON.stringify([
      db.prepare('SELECT * FROM hmrc_sync_runs').all(),
      db.prepare('SELECT * FROM hmrc_sync_client_results').all(),
      db.prepare('SELECT * FROM notifications').all()
    ])
    expect(written).not.toContain(VRN)
    expect(written).not.toContain(NINO)
    expect(written).not.toContain(PERIOD_KEY)
    expect(written).not.toMatch(/[A-Z]{2}\d{6}[A-D]/)
  })

  it('the next look that holds nothing of the client’s completes the notice', () => {
    const issue = `hmrc:${clientId}:held:41`
    raiseIssue(db, { dedupeKey: issue, source: 'hmrc', kind: 'hmrc_change_held', severity: 'warning', title: 'Held.', clientId, entity: 'deadline', entityId: 41 }, now)
    notifyHeldPlan(db, record('client_change'), now)

    const look = (at: number): number => {
      const runId = openRun(db, { environment: 'sandbox', trigger: 'daily', pcName: 'PC-1', appVersion: '1.2.3', now: new Date(at) })!.runId
      writeClientResult(db, { runId, environment: 'sandbox', clientId, service: 'MTD-VAT', outcome: 'unchanged', calls: 3, obligationsSeen: 2 })
      closeRun(db, runId, { outcome: 'completed', totals: { ...noTotals(), clientsDue: 1, clientsDone: 1 } }, new Date(at + 60_000))
      return runId
    }
    // Still held at the next look: the notice stays.
    notifySyncRun(db, look(now.getTime() + 3_600_000), new Date(now.getTime() + 3_700_000))
    expect(notices(CHANGES_HELD_KIND).map((n) => n.done_reason)).toEqual([null])
    // A partner dealt with it: the next look completes the notice.
    resolveIssue(db, issue, 1, new Date(now.getTime() + 4_000_000))
    notifySyncRun(db, look(now.getTime() + 7_200_000), new Date(now.getTime() + 7_300_000))
    expect(notices(CHANGES_HELD_KIND).map((n) => n.done_reason)).not.toEqual([null])
    expect(db.prepare('SELECT done_at FROM notifications WHERE kind = ?').get(CHANGES_HELD_KIND)).not.toEqual({ done_at: null })
  })
})

/**
 * The recorder registered at start-up (P8.61c): compliance's applyFacts,
 * run by regenerateDeadlines through HMRC's real fact source, hands a plan
 * the breaker held for a client edit to the ledger and the partners' notice.
 * HMRC's answers are written into the tables as the store would leave them,
 * every number made up.
 */
describe('the held-plan recorder registered with HMRC’s fact source', () => {
  const ALDER_VRN = '100000001'
  const COMPANY = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', vatStagger: '1', assignedToId: staff.id }
  /** HMRC's 2026 for a stagger-1 client whose VAT ends with the quarter to 30 Sep 2026 (9999): the rules' three later rows would go. */
  const FINAL = [
    { key: '26A2', start: '2026-04-01', end: '2026-06-30', due: '2026-08-07', received: '2026-08-05' },
    { key: '9999', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', received: null }
  ]
  /** The same year with nothing ending: no step the breaker holds. */
  const ONGOING = [
    { key: '26A2', start: '2026-04-01', end: '2026-06-30', due: '2026-08-07', received: '2026-08-05' },
    { key: '26A3', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', received: null },
    { key: '26A4', start: '2026-10-01', end: '2026-12-31', due: '2027-02-07', received: null }
  ]
  let p: Practice
  const at = NOW.toISOString()

  const accepted = (id: number, list: typeof FINAL): void => {
    const insert = p.db.prepare(
      `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES ('production', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const o of list) insert.run(id, o.start, o.end, o.due, o.received ? 'fulfilled' : 'open', o.received, o.key, at, at)
    const snap = p.db.prepare(
      `INSERT INTO hmrc_snapshots (environment, client_id, service, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, fetched_at, decided_at)
       VALUES ('production', ?, 'MTD-VAT', ?, ?, ?, ?, '{}', ?, 'vat-1.0/1', 'accepted', ?, ?)`
    )
    snap.run(id, OBLIGATIONS_PATH, 'status=O', null, null, 'a'.repeat(64), at, at)
    snap.run(id, OBLIGATIONS_PATH, 'from=2026-01-01&status=F&to=2026-12-31', '2026-01-01', '2026-12-31', 'b'.repeat(64), at, at)
  }
  /** Authorised, its obligations accepted and its identity confirmed: fed, as every client is. */
  const connect = (id: number, vrn: string, list: typeof FINAL): void => {
    p.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at)
         VALUES ('production', ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?, ?)`
      )
      .run(id, vatFingerprint(vrn), at, at, at)
    accepted(id, list)
    confirmHmrcIdentity(p.db, partner, { environment: 'production', clientId: id, now: NOW })
  }
  const edit = (id: number) => regenerateDeadlines(p.db, id, { actor: partner, now: NOW, trigger: 'client_change' })
  const runs = () => p.db.prepare('SELECT id, environment, trigger_kind, pc_name, outcome, held, app_version FROM hmrc_sync_runs ORDER BY id').all() as Array<Record<string, unknown>>
  const held = () =>
    p.db.prepare(`SELECT kind, audience, client_id, subject_key FROM notifications WHERE kind = ? ORDER BY id`).all(CHANGES_HELD_KIND) as Array<{
      kind: string
      audience: string
      client_id: number
      subject_key: string
    }>
  const heldIssues = (id: number) => (p.db.prepare(`SELECT count(*) AS n FROM data_issues WHERE kind = 'hmrc_change_held' AND client_id = ? AND status = 'open'`).get(id) as { n: number }).n

  beforeEach(() => {
    p = practice()
    registerHmrcDeadlineFacts({ packaged: true, pcName: () => 'OFFICE-PC', appVersion: () => '4.5.6' })
    setSetting(p.db, 'hmrc', 'environment', 'production')
    setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, 'all')
    setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(p.db, savedFeedEnvironment(p.db)))
  })
  afterEach(() => {
    clearDeadlineFactSources()
    clearHeldPlanRecorders()
    p.db.exec('DROP TRIGGER IF EXISTS temp.no_notices')
  })

  it('records a plan held under a client edit with its trigger, its client result and one notice to partners', async () => {
    const alder = await p.client('Alder Bakeries Ltd', { ...COMPANY, companyNumber: '01234567', vatNumber: `GB ${ALDER_VRN}` }, ['vat'])
    connect(alder, ALDER_VRN, FINAL)
    edit(alder)
    expect(heldIssues(alder)).toBe(3)
    const [run] = runs()
    expect(runs()).toEqual([{ id: run!.id, environment: 'production', trigger_kind: 'client_change', pc_name: 'OFFICE-PC', outcome: 'held', held: 3, app_version: '4.5.6' }])
    expect(p.db.prepare('SELECT client_id, service, outcome, calls, held FROM hmrc_sync_client_results WHERE run_id = ?').all(run!.id)).toEqual([
      { client_id: alder, service: 'MTD-VAT', outcome: 'held', calls: 0, held: 3 }
    ])
    expect(held()).toEqual([{ kind: CHANGES_HELD_KIND, audience: 'partners', client_id: alder, subject_key: clientHeldSubject('production', alder) }])
    const words = JSON.stringify(p.db.prepare('SELECT * FROM hmrc_sync_client_results').all()) + JSON.stringify(p.db.prepare('SELECT * FROM notifications').all())
    expect(words).not.toMatch(/100000001|9999|26A/)
  })

  it('records the six-hourly check after a parser upgrade under parser_upgrade, and the next one as an ordinary check', async () => {
    const alder = await p.client('Alder Bakeries Ltd', { ...COMPANY, companyNumber: '01234567', vatNumber: `GB ${ALDER_VRN}` }, ['vat'])
    connect(alder, ALDER_VRN, FINAL)
    // The last check ran under an older parser; the feed was signed off under this one.
    setSetting(p.db, 'compliance', 'checkedUnder', { rules: DEADLINE_RULES_VERSION, sources: { [HMRC_FACT_SOURCE.id]: 'vat-0.9/1' } })
    regenerateAllDeadlines(p.db, { actor: null, now: NOW })
    expect(heldIssues(alder)).toBe(3)
    expect(runs()).toMatchObject([{ trigger_kind: 'parser_upgrade', outcome: 'held', held: 3 }])
    expect(p.db.prepare(`SELECT value FROM settings WHERE "group" = 'compliance' AND key = 'checkedUnder'`).get()).toEqual({
      value: JSON.stringify({ rules: DEADLINE_RULES_VERSION, sources: { [HMRC_FACT_SOURCE.id]: PARSER_VERSION } })
    })
  })

  it('records nothing for a plan the breaker doesn’t hold, or for a client not connected', async () => {
    const alder = await p.client('Alder Bakeries Ltd', { ...COMPANY, companyNumber: '01234567', vatNumber: `GB ${ALDER_VRN}` }, ['vat'])
    connect(alder, ALDER_VRN, ONGOING)
    edit(alder)
    expect(heldIssues(alder)).toBe(0)
    const birch = await p.client('Birch Joinery Ltd', { ...COMPANY, companyNumber: '07654321', vatNumber: 'GB 200000002' }, ['vat'])
    accepted(birch, FINAL)
    edit(birch)
    expect(heldIssues(birch)).toBe(0)
    expect(runs()).toEqual([])
    expect(held()).toEqual([])
  })

  it('logs a notice that fails and keeps the plan’s other steps and its ledger row', async () => {
    const lines: string[] = []
    registerHmrcDeadlineFacts({ packaged: true, pcName: () => 'OFFICE-PC', appVersion: () => '4.5.6', log: { warn: (m) => lines.push(m) } })
    const alder = await p.client('Alder Bakeries Ltd', { ...COMPANY, companyNumber: '01234567', vatNumber: `GB ${ALDER_VRN}` }, ['vat'])
    connect(alder, ALDER_VRN, FINAL)
    p.db.exec(`CREATE TEMP TRIGGER no_notices BEFORE INSERT ON main.notifications BEGIN SELECT RAISE(ABORT, 'no notices'); END`)
    edit(alder)
    expect(lines).toEqual([expect.stringContaining('held for a partner couldn’t be sent')])
    expect(heldIssues(alder)).toBe(3)
    expect(runs()).toMatchObject([{ trigger_kind: 'client_change', outcome: 'held', held: 3 }])
    expect(held()).toEqual([])
    // The rest of the plan applied in the same run: HMRC's received quarter is on the client's deadlines.
    expect(p.db.prepare(`SELECT status FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end = '2026-06-30'`).get(alder)).toEqual({ status: 'filed' })
  })

  it('writes no held run and no notice again for a change a partner rejected (OD-71)', async () => {
    const alder = await p.client('Alder Bakeries Ltd', { ...COMPANY, companyNumber: '01234567', vatNumber: `GB ${ALDER_VRN}` }, ['vat'])
    connect(alder, ALDER_VRN, FINAL)
    edit(alder)
    expect(heldIssues(alder)).toBe(3)
    const rows = () => p.db.prepare('SELECT id, period_end, due_date, status FROM deadlines WHERE client_id = ? ORDER BY id').all(alder)
    const before = rows()
    grantReauth(SESSION, NOW)
    try {
      expect(rejectHeld(p.db, partner, REAUTH, { clientId: alder, now: NOW })).toEqual({ snapshots: 0, steps: 3 })
    } finally {
      clearAllReauth()
    }
    for (const now of CHECKS) {
      regenerateAllDeadlines(p.db, { actor: null, now, trigger: 'six_hourly_check' })
      expect(heldIssues(alder)).toBe(0)
      expect(runs()).toHaveLength(1)
      expect(held()).toHaveLength(1)
      expect(rows()).toEqual(before)
    }
    // A client edit is no different: every trigger leaves the rejected steps alone.
    edit(alder)
    expect(heldIssues(alder)).toBe(0)
    expect(runs()).toHaveLength(1)
    expect(rows()).toEqual(before)
    expect(p.db.prepare(`SELECT count(*) AS n FROM audit_log WHERE action = 'deadlines.regenerate' AND created_at > ?`).get(NOW.toISOString())).toEqual({ n: 0 })
  })
})

/**
 * A client edit whose Income Tax steps the breaker holds (P8.80b; 07 §27.2 row 1222, results per client and service): a
 * fake fact source hands compliance an Income Tax feed that moves the year's open quarters a month later, and the recorder writes the
 * plan through recordHeldPlan(). Every number is made up; nothing reaches HMRC.
 */
describe('a held Income Tax plan, recorded under MTD-IT', () => {
  let p: Practice
  let birch: number
  let itsa: HmrcItsaFeed | null = null
  const ob = (start: string, end: string, due: string, kind: HmrcItsaObligation['kind'], received: string | null = null): HmrcItsaObligation => ({
    start,
    end,
    due,
    status: received ? 'fulfilled' : 'open',
    received,
    marker: null,
    kind,
    taxYear: '2026-27',
    business: kind === 'quarterly' ? 'XAIS00000000001' : null
  })
  /** HMRC's 2026-27: the first quarter received, the other three and the tax return outstanding, each quarter due on `due`. */
  const year = (due: [string, string, string]): HmrcItsaObligation[] => [
    ob('2026-04-06', '2026-07-05', '2026-08-07', 'quarterly', '2026-08-01'),
    ob('2026-07-06', '2026-10-05', due[0], 'quarterly'),
    ob('2026-10-06', '2027-01-05', due[1], 'quarterly'),
    ob('2027-01-06', '2027-04-05', due[2], 'quarterly'),
    ob('2026-04-06', '2027-04-05', '2028-01-31', 'tax_return')
  ]
  const AS_RULED = year(['2026-11-07', '2027-02-07', '2027-05-07'])
  /** The same year with each open quarter due a month later: three due dates moved later by over a week, more than the breaker lets through. */
  const A_MONTH_LATER = year(['2026-12-07', '2027-03-07', '2027-06-07'])
  const feed = (obligations: HmrcItsaObligation[]): HmrcItsaFeed => ({
    state: 'ok',
    complete: { from: '2026-04-06', to: '2027-04-05' },
    obligations,
    statuses: [{ taxYear: '2026-27', status: 'mtd_mandated' }],
    agentType: 'main'
  })
  const edit = () => regenerateDeadlines(p.db, birch, { actor: partner, now: NOW, trigger: 'client_change' })

  beforeEach(async () => {
    p = practice()
    itsa = null
    // Only the fake supplies HMRC's feeds and only this recorder writes: the real source, registered first, would answer
    // for a client it never fetched, and its recorder would write the plan a second time.
    clearDeadlineFactSources()
    clearHeldPlanRecorders()
    registerDeadlineFactSource({
      id: 'integrations.hmrc.test',
      supply(_db, clientIds) {
        const out = new Map<number, { hmrc: { vat: null; itsa: HmrcItsaFeed } }>()
        for (const id of clientIds) if (itsa && id === birch) out.set(id, { hmrc: { vat: null, itsa } })
        return out
      }
    })
    registerHeldPlanRecorder('ledger', (db, plan, now) => {
      recordHeldPlan(db, { environment: 'production', plan, pcName: 'OFFICE-PC', appVersion: '4.5.6' }, now)
    })
    birch = await p.client('Birch Joinery', { assignedToId: staff.id }, ['mtd_income_tax'], 'sole_trader')
    itsa = feed(AS_RULED)
    edit()
  })
  afterEach(() => {
    clearDeadlineFactSources()
    clearHeldPlanRecorders()
  })

  it('records the held Income Tax steps as one MTD-IT result, and none under MTD-VAT', () => {
    itsa = feed(A_MONTH_LATER)
    edit()
    const runs = p.db.prepare('SELECT id, trigger_kind, outcome, held FROM hmrc_sync_runs').all() as Array<{ id: number; trigger_kind: string; outcome: string; held: number }>
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ trigger_kind: 'client_change', outcome: 'held' })
    const results = p.db.prepare('SELECT client_id, service, outcome, calls, held, diff FROM hmrc_sync_client_results WHERE run_id = ?').all(runs[0]!.id) as Array<{
      client_id: number
      service: string
      outcome: string
      calls: number
      held: number
      diff: string
    }>
    expect(results.map(({ diff: _diff, ...r }) => r)).toEqual([{ client_id: birch, service: 'MTD-IT', outcome: 'held', calls: 0, held: runs[0]!.held }])
    expect(runs[0]!.held).toBe(3)
    expect((JSON.parse(results[0]!.diff) as Array<{ change: string; step: string }>).map((d) => d.step)).toEqual([
      'MTD quarterly update for the period ending 5 Oct 2026: move its due date to 7 Dec 2026',
      'MTD quarterly update for the period ending 5 Jan 2027: move its due date to 7 Mar 2027',
      'MTD quarterly update for the period ending 5 Apr 2027: move its due date to 7 Jun 2027'
    ])
  })

  it('doesn’t hold again a change a partner rejected, and holds a changed one as new (OD-71)', () => {
    const openHeld = () =>
      (p.db.prepare(`SELECT detail FROM data_issues WHERE kind = 'hmrc_change_held' AND client_id = ? AND status = 'open' ORDER BY id`).all(birch) as Array<{ detail: string }>).map((r) => r.detail)
    const ledger = () => p.db.prepare('SELECT trigger_kind, outcome, held FROM hmrc_sync_runs ORDER BY id').all()
    const issues = () => (p.db.prepare('SELECT count(*) AS n FROM data_issues WHERE client_id = ?').get(birch) as { n: number }).n
    const notified = () => (p.db.prepare('SELECT count(*) AS n FROM notifications WHERE client_id = ?').get(birch) as { n: number }).n
    const dues = () =>
      (p.db.prepare(`SELECT due_date FROM deadlines WHERE client_id = ? AND kind = 'mtd_update' AND status = 'open' AND tax_year = '2026-27' ORDER BY period_end`).all(birch) as Array<{ due_date: string }>).map((r) => r.due_date)
    const check = (now: Date) => regenerateAllDeadlines(p.db, { actor: null, now, trigger: 'six_hourly_check' })
    const reject = (now: Date) => {
      grantReauth(SESSION, now)
      try {
        return rejectHeld(p.db, partner, { ...REAUTH, now: () => now }, { environment: 'production', clientId: birch, now })
      } finally {
        clearAllReauth()
      }
    }

    itsa = feed(A_MONTH_LATER)
    edit()
    expect(openHeld()).toHaveLength(3)
    expect(reject(NOW)).toEqual({ snapshots: 0, steps: 3 })
    const [count, notices] = [issues(), notified()]

    // The six-hourly check, twice: no new issue, no ledger row, no notice, and the deadlines as they were.
    for (const now of CHECKS) {
      check(now)
      expect(openHeld()).toEqual([])
      expect(issues()).toBe(count)
      expect(ledger()).toEqual([{ trigger_kind: 'client_change', outcome: 'held', held: 3 }])
      expect(notified()).toBe(notices)
      expect(dues()).toEqual(['2026-11-07', '2027-02-07', '2027-05-07'])
    }

    // HMRC's answer changes one due date: that step is held as new, the two still rejected are not.
    const later = new Date(CHECKS[1]!.getTime() + 6 * 3_600_000)
    itsa = feed(year(['2026-12-14', '2027-03-07', '2027-06-07']))
    check(later)
    expect(openHeld()).toEqual([expect.stringContaining('MTD quarterly update for the period ending 5 Oct 2026: move its due date to 14 Dec 2026')])
    expect(ledger()).toEqual([
      { trigger_kind: 'client_change', outcome: 'held', held: 3 },
      { trigger_kind: 'six_hourly_check', outcome: 'held', held: 1 }
    ])
    expect(dues()).toEqual(['2026-11-07', '2027-02-07', '2027-05-07'])

    // The first answer again: its rejection lapsed when the answer changed, so that step is asked again.
    expect(reject(later)).toEqual({ snapshots: 0, steps: 1 })
    itsa = feed(A_MONTH_LATER)
    check(new Date(later.getTime() + 6 * 3_600_000))
    expect(openHeld()).toEqual([expect.stringContaining('MTD quarterly update for the period ending 5 Oct 2026: move its due date to 7 Dec 2026')])
  })
})
