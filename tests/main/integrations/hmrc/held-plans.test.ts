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
import { beforeEach, describe, expect, it } from 'vitest'
import { DEADLINE_RULES_VERSION } from '@shared/domain/deadlines'
import { raiseIssue, resolveIssue } from '../../../../src/main/access/issues'
import type { Db } from '../../../../src/main/db/connection'
import { CHANGES_HELD_KIND, SYNC_FINISHED_KIND, notifyHeldPlan, notifySyncRun } from '../../../../src/main/integrations/hmrc/notices'
import { closeRun, getRun, lastGoodSync, noSteps, noTotals, openRun, recordHeldPlan, writeClientResult, type HeldPlanTrigger } from '../../../../src/main/integrations/hmrc/sync/ledger'
import { PARSER_VERSION } from '../../../../src/main/integrations/hmrc/sync/store'
import type { HeldDeadlinePlan } from '../../../../src/main/records/compliance'
import { addClient, createTestDb } from '../../../helpers/db'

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

let db: Db
let clientId: number
const now = new Date('2026-11-09T10:00:00.000Z')

const plan = (trigger: HeldPlanTrigger, over: Partial<HeldDeadlinePlan> = {}): HeldDeadlinePlan => ({
  clientId,
  trigger,
  held: 2,
  why: 'over a fifth of the open VAT returns would change',
  steps: ['VAT return for the period ending 30 Sept 2026: remove it', 'VAT return for the period ending 31 Dec 2026: move its due date to 7 Feb 2027'],
  ...over
})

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

  it('does not count as a look: no last good sync, and it never blocks a look from starting', () => {
    record('client_change')
    expect(lastGoodSync(db, 'sandbox', clientId)).toBeNull()
    expect(openRun(db, { environment: 'sandbox', trigger: 'daily', pcName: 'PC-1', appVersion: '1.2.3', now })).not.toBeNull()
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
