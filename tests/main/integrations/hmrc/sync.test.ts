/**
 * The HMRC sync service and its run ledger (P8.58; 07 §27.1, §27.5, §28,
 * §29.1; OD-42, OD-43, OD-44, OD-66). HMRC is a fake fetch answering with
 * fixtures in the shape of VAT (MTD) 1.0's answers, every identifier made
 * up; the clock, the pacing, the heartbeat, the lease and the licence gate
 * are fakes. Nothing here reaches HMRC.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recordChange } from '../../../../src/main/access/audit'
import { openDatabase, type Db } from '../../../../src/main/db/connection'
import { migrate } from '../../../../src/main/db/migrate'
import { MIGRATIONS } from '../../../../src/main/db/migrations'
import { regenerateDeadlines } from '../../../../src/main/records/compliance'
import { INFORMATION_PATH, LIABILITIES_PATH, OBLIGATIONS_PATH, PAYMENTS_PATH, PENALTIES_PATH } from '../../../../src/main/integrations/hmrc/apis/vat'
import { writeApiLog } from '../../../../src/main/integrations/hmrc/api-log'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcCallError, HmrcClient } from '../../../../src/main/integrations/hmrc/http/client'
import { HmrcError } from '../../../../src/main/integrations/hmrc/http/errors'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import { STALE_HEARTBEAT_MS, getRun, lastGoodSync } from '../../../../src/main/integrations/hmrc/sync/ledger'
import { reconciliationReport } from '../../../../src/main/integrations/hmrc/sync/report'
import { FACT_KEYS, vatFingerprint } from '../../../../src/main/integrations/hmrc/sync/facts'
import { setSetting } from '../../../../src/main/db/settings'
import {
  BUSY_MESSAGE,
  CLOCK_MESSAGE,
  CONNECTOR_GONE,
  CONNECTOR_GONE_MESSAGE,
  RECEIPT_MISSING_KIND,
  CLOCK_WARNING,
  HEALTH_KIND,
  LEASE_MESSAGE,
  READ_ONLY_MESSAGE,
  RECONNECT_MESSAGE,
  REFUSAL_ISSUES,
  REJECTED_KIND,
  INSOLVENT_RECHECK_DAYS,
  databaseHealth,
  dueClients,
  hmrcSyncFetch,
  dryRun,
  plannedCalls,
  refusalIssueKey,
  rejectedIssueKey,
  rejectedIssueTitle,
  receiptMissingIssueKey,
  receiptMissingTitle,
  restoredBackupDay,
  runLook,
  type SyncDeps,
  type SyncRequest,
  type SyncResponse
} from '../../../../src/main/integrations/hmrc/sync/service'
import type { StoredEndpoint } from '../../../../src/main/integrations/hmrc/sync/store'
import { addClient, createTestDb, TEST_DB_KEY } from '../../../helpers/db'

const START = Date.parse('2026-11-09T10:00:00Z')

const OPEN = { periodKey: '26A4', start: '2026-08-01', end: '2026-10-31', due: '2026-12-07', status: 'O' }
const FULFILLED = { periodKey: '26A3', start: '2026-05-01', end: '2026-07-31', due: '2026-09-07', status: 'F', received: '2026-09-01' }

let db: Db
let clock: number
let connectionId: number
let clients: number[]
let calls: SyncRequest[]
let serial: number

const now = (): Date => new Date(clock)
const sleep = async (ms: number): Promise<void> => {
  clock += ms
}
const every = (): { stop: () => void } => ({ stop: () => undefined })

/** HMRC's answer to one call, as a fixture. */
function answer(r: SyncRequest): SyncResponse {
  switch (r.endpoint) {
    case OBLIGATIONS_PATH:
      return { body: JSON.stringify({ obligations: r.query.status === 'O' ? [OPEN] : [FULFILLED] }) }
    case LIABILITIES_PATH:
      return { body: JSON.stringify({ liabilities: [] }) }
    case PAYMENTS_PATH:
      return { body: JSON.stringify({ payments: [] }) }
    case PENALTIES_PATH:
      return { body: '{}' }
    case INFORMATION_PATH:
      return { body: 'null' }
  }
}

const fake =
  (o: { failFrom?: number; date?: string; before?: (r: SyncRequest) => void | Promise<void> } = {}) =>
  async (r: SyncRequest): Promise<SyncResponse> => {
    calls.push(r)
    await o.before?.(r)
    if (o.failFrom !== undefined && r.clientId >= clients[o.failFrom - 1]) throw new TypeError('fetch failed')
    clock += 200
    return { ...answer(r), date: o.date ?? null }
  }

function deps(over: Partial<SyncDeps> = {}): SyncDeps {
  return { db, environment: 'sandbox', fetch: fake(), now, sleep, every, pcName: 'PC-1', appVersion: '1.0.0', ...over }
}

/** Adds n connected VAT clients, each authorised under the one connection. */
function addVatClients(n: number, on: Db = db): number[] {
  const ids: number[] = []
  for (let k = 0; k < n; k++) {
    const i = ++serial
    const id = addClient(on, { code: `V${String(i).padStart(3, '0')}` })
    on.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(`GB${100000000 + i}`, id)
    on.prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?)`
    ).run(id, connectionId, 'a'.repeat(64), now().toISOString())
    ids.push(id)
  }
  return ids
}

const obligationsOf = (id: number): number => (db.prepare('SELECT count(*) AS n FROM vat_obligations WHERE client_id = ?').get(id) as { n: number }).n
const snapshotStates = (): Record<string, number> =>
  Object.fromEntries((db.prepare('SELECT state, count(*) AS n FROM hmrc_snapshots GROUP BY state').all() as Array<{ state: string; n: number }>).map((r) => [r.state, r.n]))
const clientsCalled = (): number[] => [...new Set(calls.map((c) => c.clientId))]

beforeEach(() => {
  clock = START
  calls = []
  serial = 0
  db = createTestDb().db
  connectionId = saveConnection(db, { environment: 'sandbox', arn: 'XARN1234567', scopes: ['read:vat'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id
})

describe('the due list', () => {
  it('takes never-synced clients, the soon-due first, and leaves a client synced under four hours alone', async () => {
    clients = addVatClients(3)
    const [a, b, c] = clients
    db.prepare(
      `INSERT INTO deadlines (client_id, kind, period_end, source, due_date, basis, rule, origin, status) VALUES (?, 'vat_return', '2026-10-31', '', '2026-11-16', 'b', 'vat@1', 'manual', 'open')`
    ).run(c)
    expect(dueClients(db, 'sandbox', now()).map((d) => d.clientId)).toEqual([c, a, b])

    await runLook(deps(), { trigger: 'startup', firstLook: true })
    clock += 2 * 3_600_000
    expect(dueClients(db, 'sandbox', now())).toEqual([])
    // At the first look after start an hour is enough (OD-66), and a trigger makes a client due whatever.
    expect(dueClients(db, 'sandbox', now(), { firstLook: true }).map((d) => d.clientId)).toEqual([c, a, b])
    expect(dueClients(db, 'sandbox', now(), { due: [b] }).map((d) => d.clientId)).toEqual([b])
    clock += 2 * 3_600_000 + 1
    expect(dueClients(db, 'sandbox', now()).map((d) => d.clientId)).toEqual([c, a, b])
  })

  it('orders a filed return HMRC still shows open before never-synced, and never-synced before the oldest sync', async () => {
    clients = addVatClients(3)
    const [a, b, c] = clients
    await runLook(deps(), { trigger: 'startup', only: [a, b] })
    clock += 5 * 3_600_000
    db.prepare(
      `INSERT INTO deadlines (client_id, kind, period_end, source, due_date, basis, rule, origin, status, done_on, done_at) VALUES (?, 'vat_return', '2026-10-31', '', '2026-12-07', 'b', 'vat@1', 'manual', 'filed', '2026-11-09', ?)`
    ).run(b, now().toISOString())
    expect(dueClients(db, 'sandbox', now()).map((d) => [d.clientId, d.rank])).toEqual([
      [b, 1],
      [c, 2],
      [a, 3]
    ])
  })

  it('reads the obligations pair every look, the ledger daily while a period fell due lately, and the weekly calls once a week', async () => {
    clients = addVatClients(1)
    const [a] = clients
    expect(plannedCalls(db, 'sandbox', a, now()).map((c) => c.endpoint)).toEqual([
      OBLIGATIONS_PATH,
      OBLIGATIONS_PATH,
      LIABILITIES_PATH,
      PAYMENTS_PATH,
      PENALTIES_PATH,
      INFORMATION_PATH
    ])
    await runLook(deps(), { trigger: 'startup' })
    // FULFILLED fell due on 7 Sep, over 45 days ago, and nothing is outstanding: the ledger and the weekly calls wait.
    expect(plannedCalls(db, 'sandbox', a, now()).map((c) => c.endpoint)).toEqual([OBLIGATIONS_PATH, OBLIGATIONS_PATH])
    clock += 8 * 86_400_000
    expect(plannedCalls(db, 'sandbox', a, now())).toHaveLength(6)
  })

  it('reads a daily endpoint once a London day, so a client with a liability and points has its obligations read at each look (P8.58c)', async () => {
    clients = addVatClients(1)
    const [a] = clients
    // HMRC holds an outstanding liability and two active penalty points: the ledger and the penalties are daily.
    // Each call is logged as the HTTP client logs it, so an unchanged answer (no new snapshot) still counts as answered.
    const owing = async (r: SyncRequest): Promise<SyncResponse> => {
      calls.push(r)
      writeApiLog(db, {
        environment: 'sandbox',
        requestedAt: now(),
        runId: r.runId,
        connectionId,
        clientId: r.clientId,
        api: 'vat',
        apiVersion: '1.0',
        method: 'GET',
        pathTemplate: r.endpoint,
        status: 200,
        durationMs: 200,
        attempt: 1,
        connectionMethod: 'BATCH_PROCESS_DIRECT'
      })
      clock += 200
      if (r.endpoint === LIABILITIES_PATH)
        return { body: JSON.stringify({ liabilities: [{ taxPeriod: { from: '2026-05-01', to: '2026-07-31' }, type: 'VAT Return Debit Charge', originalAmount: 500, outstandingAmount: 120.5, due: '2026-09-07' }] }) }
      if (r.endpoint === PENALTIES_PATH) return { body: JSON.stringify({ lateSubmissionPenalty: { summary: { activePenaltyPoints: 2, inactivePenaltyPoints: 0, regimeThreshold: 4 }, details: [] } }) }
      return answer(r)
    }
    await runLook(deps({ fetch: owing }), { trigger: 'startup' })
    expect(calls).toHaveLength(6)
    expect(db.prepare('SELECT outstanding_pence AS o FROM vat_liabilities WHERE client_id = ?').get(a)).toEqual({ o: 12050 })
    expect(db.prepare('SELECT active_points AS p FROM vat_penalties WHERE client_id = ?').get(a)).toEqual({ p: 2 })

    // The next London day: the first look reads the daily three again (the customer information is weekly)…
    clock = Date.parse('2026-11-10T06:00:00Z')
    calls = []
    expect(plannedCalls(db, 'sandbox', a, now()).map((c) => c.endpoint)).toEqual([OBLIGATIONS_PATH, OBLIGATIONS_PATH, LIABILITIES_PATH, PAYMENTS_PATH, PENALTIES_PATH])
    await runLook(deps({ fetch: owing }), { trigger: 'daily' })
    expect(calls.map((c) => c.endpoint)).toEqual([OBLIGATIONS_PATH, OBLIGATIONS_PATH, LIABILITIES_PATH, PAYMENTS_PATH, PENALTIES_PATH])

    // …and the look four hours later reads only the obligations pair, as do the day's later looks while the 8 calls allow.
    clock = Date.parse('2026-11-10T10:00:01Z')
    calls = []
    expect(plannedCalls(db, 'sandbox', a, now()).map((c) => c.endpoint)).toEqual([OBLIGATIONS_PATH, OBLIGATIONS_PATH])
    const r = await runLook(deps({ fetch: owing }), { trigger: 'daily' })
    expect(r.applied).toEqual([a])
    expect(calls.map((c) => c.endpoint)).toEqual([OBLIGATIONS_PATH, OBLIGATIONS_PATH])
    expect(plannedCalls(db, 'sandbox', a, now()).map((c) => c.endpoint)).toEqual([OBLIGATIONS_PATH, OBLIGATIONS_PATH])

    // A London day, not a UTC one: in British Summer Time 23:30 UTC is already the next day, so the daily reads are due again.
    db.prepare(`UPDATE hmrc_snapshots SET fetched_at = '2027-06-01T12:00:00.000Z', decided_at = '2027-06-01T12:00:00.000Z' WHERE client_id = ?`).run(a)
    db.prepare(`UPDATE hmrc_api_log SET requested_at = '2027-06-01T12:00:00.000Z' WHERE client_id = ?`).run(a)
    expect(plannedCalls(db, 'sandbox', a, new Date('2027-06-01T22:59:00Z'))).toHaveLength(2)
    expect(plannedCalls(db, 'sandbox', a, new Date('2027-06-01T23:30:00Z')).map((c) => c.endpoint)).toEqual([
      OBLIGATIONS_PATH,
      OBLIGATIONS_PATH,
      LIABILITIES_PATH,
      PAYMENTS_PATH,
      PENALTIES_PATH
    ])
  })
})

describe('a look', () => {
  it('stores, accepts and applies every due client, paced 1.1 s apart, and writes the ledger', async () => {
    clients = addVatClients(2)
    const waits: number[] = []
    const r = await runLook(
      deps({
        sleep: async (ms) => {
          if (ms > 0) waits.push(ms)
          clock += ms
        }
      }),
      { trigger: 'startup', firstLook: true }
    )
    expect(r.outcome).toBe('completed')
    expect(r.applied).toEqual(clients)
    expect(calls).toHaveLength(12)
    expect(waits).toHaveLength(11)
    expect(waits.every((w) => w === 900)).toBe(true)
    expect(obligationsOf(clients[0])).toBe(2)
    expect(snapshotStates()).toEqual({ accepted: 12 })
    const run = getRun(db, r.runId!)!
    expect(run).toMatchObject({ outcome: 'completed', clientsDue: 2, clientsDone: 2, calls: 12, stopReason: null })
    expect(run.finishedAt).not.toBeNull()
    expect(lastGoodSync(db, 'sandbox', clients[0])).toBe(run.startedAt)
    const res = db.prepare('SELECT outcome, calls, obligations_seen AS seen FROM hmrc_sync_client_results WHERE run_id = ? ORDER BY client_id').all(r.runId) as unknown[]
    expect(res).toEqual([
      { outcome: 'applied', calls: 6, seen: 2 },
      { outcome: 'applied', calls: 6, seen: 2 }
    ])
  })

  it('a second look the same hour changes nothing and records the client unchanged', async () => {
    clients = addVatClients(1)
    await runLook(deps(), { trigger: 'startup' })
    const r = await runLook(deps(), { trigger: 'manual_client', only: clients })
    expect(r.outcome).toBe('completed')
    expect(calls).toHaveLength(8)
    expect(db.prepare('SELECT outcome FROM hmrc_sync_client_results WHERE run_id = ?').get(r.runId)).toEqual({ outcome: 'unchanged' })
    expect(snapshotStates()).toEqual({ accepted: 6 })
  })

  it('keeps to 8 calls per client a day: a third look puts the client off', async () => {
    clients = addVatClients(1)
    await runLook(deps(), { trigger: 'startup' })
    await runLook(deps(), { trigger: 'manual_client', only: clients })
    const r = await runLook(deps(), { trigger: 'manual_client', only: clients })
    expect(calls).toHaveLength(8)
    expect(r.putOff).toEqual(clients)
  })

  it('stops at 600 calls and leaves the rest due', async () => {
    clients = addVatClients(101)
    const r = await runLook(deps(), { trigger: 'startup' })
    expect(r.outcome).toBe('stopped')
    expect(r.stopReason).toBe('call_limit')
    expect(calls).toHaveLength(600)
    expect(r.applied).toHaveLength(100)
    expect(r.putOff).toEqual([clients[100]])
    expect(dueClients(db, 'sandbox', now()).map((d) => d.clientId)).toEqual([clients[100]])
  })

  it('stops after 60 minutes and leaves the rest due', async () => {
    clients = addVatClients(3)
    const r = await runLook(deps({ fetch: async (q) => ((clock += 15 * 60_000), answer(q)) }), { trigger: 'startup' })
    expect(r.stopReason).toBe('time_limit')
    expect(r.applied).toEqual([clients[0]])
    expect(r.putOff).toEqual([clients[1], clients[2]])
  })
})

describe('the look’s progress (P8.61d; 07 §26.1, §29.8)', () => {
  type Progress = { done: number; total: number } | null
  const recorder = (): { seen: Progress[]; progress: (p: Progress) => void } => {
    const seen: Progress[] = []
    return { seen, progress: (p) => void seen.push(p) }
  }

  it('a look of three clients reports 0, 1, 2 and 3 of 3, then null', async () => {
    clients = addVatClients(3)
    const { seen, progress } = recorder()
    const r = await runLook(deps({ progress }), { trigger: 'startup' })
    expect(r.outcome).toBe('completed')
    expect(seen).toEqual([{ done: 0, total: 3 }, { done: 1, total: 3 }, { done: 2, total: 3 }, { done: 3, total: 3 }, null])
  })

  it('a look stopped by the lease after one client reports 0 and 1 of 3, then null', async () => {
    clients = addVatClients(3)
    let checks = 0
    const { seen, progress } = recorder()
    const r = await runLook(deps({ lease: () => ++checks <= 1 + 18 * 2 + 1, progress }), { trigger: 'startup' })
    expect(r.outcome).toBe('interrupted')
    expect(seen).toEqual([{ done: 0, total: 3 }, { done: 1, total: 3 }, null])
  })

  it('a failed client counts as done, and a stopped look still ends with null', async () => {
    clients = addVatClients(3)
    const { seen, progress } = recorder()
    const r = await runLook(deps({ fetch: fake({ failFrom: 2 }), progress }), { trigger: 'startup' })
    expect(r.outcome).toBe('stopped')
    expect(seen).toEqual([{ done: 0, total: 3 }, { done: 1, total: 3 }, { done: 2, total: 3 }, null])
  })

  it('a held look counts each held client as done', async () => {
    clients = addVatClients(2)
    const { seen, progress } = recorder()
    const r = await runLook(deps({ measure: () => ({ destructive: 101, openSynced: 1000 }), progress }), { trigger: 'startup' })
    expect(r.outcome).toBe('held')
    expect(seen).toEqual([{ done: 0, total: 2 }, { done: 1, total: 2 }, { done: 2, total: 2 }, null])
  })

  it('a history look counts its clients the same way', async () => {
    clients = addVatClients(2)
    const { seen, progress } = recorder()
    await runLook(deps({ progress }), { trigger: 'backfill' })
    expect(seen).toEqual([{ done: 0, total: 2 }, { done: 1, total: 2 }, { done: 2, total: 2 }, null])
  })

  it('a listener that throws never stops the look', async () => {
    clients = addVatClients(1)
    const r = await runLook(
      deps({
        progress: () => {
          throw new Error('Object has been destroyed')
        }
      }),
      { trigger: 'startup' }
    )
    expect(r.outcome).toBe('completed')
    expect(r.applied).toEqual(clients)
  })

  it('a refused look reports nothing', async () => {
    clients = addVatClients(1)
    const { seen, progress } = recorder()
    expect((await runLook(deps({ readOnly: () => true, progress }), { trigger: 'startup' })).outcome).toBe('refused')
    expect((await runLook(deps({ lease: () => false, progress }), { trigger: 'startup' })).outcome).toBe('refused')
    expect(seen).toEqual([])
  })
})

describe('§28: what can go wrong', () => {
  it('a fetch that throws at client 7 of 20: 1–6 applied, 7–20 due, and the next look resumes at 7', async () => {
    clients = addVatClients(20)
    const r = await runLook(deps({ fetch: fake({ failFrom: 7 }) }), { trigger: 'startup' })
    expect(r.outcome).toBe('stopped')
    expect(r.stopReason).toBe('error')
    expect(r.applied).toEqual(clients.slice(0, 6))
    for (const id of clients.slice(0, 6)) expect(obligationsOf(id)).toBe(2)
    for (const id of clients.slice(6)) expect(obligationsOf(id)).toBe(0)
    expect(dueClients(db, 'sandbox', now()).map((d) => d.clientId)).toEqual(clients.slice(6))

    calls = []
    clock += 5 * 60_000
    const again = await runLook(deps(), { trigger: 'daily' })
    expect(again.outcome).toBe('completed')
    expect(calls[0].clientId).toBe(clients[6])
    expect(clientsCalled()).toEqual(clients.slice(6))
    expect(dueClients(db, 'sandbox', now())).toEqual([])
  })

  it('a stop in phase 1 (the PC resumes mid-call): interrupted, the token dropped, nothing applied, and the next start resumes', async () => {
    clients = addVatClients(3)
    let resume: () => void = () => undefined
    let forgot = 0
    const r = await runLook(
      deps({
        tokens: { forget: () => void forgot++ },
        onResume: (fn) => ((resume = fn), () => undefined),
        fetch: fake({ before: (q) => (q.clientId === clients[1] ? resume() : undefined) })
      }),
      { trigger: 'startup' }
    )
    expect(r.outcome).toBe('interrupted')
    expect(forgot).toBe(1)
    expect(clientsCalled()).toEqual([clients[0], clients[1]])
    for (const id of clients) expect(obligationsOf(id)).toBe(0)
    expect(snapshotStates()).toEqual({})
    expect(getRun(db, r.runId!)).toMatchObject({ outcome: 'interrupted', stopReason: null })
    expect(dueClients(db, 'sandbox', now()).map((d) => d.clientId)).toEqual(clients)
  })

  it('a stop in phase 2 (the lease taken over): the clients applied stay applied, the rest stay due, nothing half-written', async () => {
    clients = addVatClients(3)
    let checks = 0
    // 18 calls each check the lease; then the first phase 2 transaction passes and the second finds it gone.
    const r = await runLook(deps({ lease: () => ++checks <= 1 + 18 * 2 + 1 }), { trigger: 'startup' })
    expect(r.outcome).toBe('interrupted')
    expect(r.applied).toEqual([clients[0]])
    expect(obligationsOf(clients[0])).toBe(2)
    expect(obligationsOf(clients[1])).toBe(0)
    expect(snapshotStates()).toEqual({ accepted: 6 })
    expect(dueClients(db, 'sandbox', now()).map((d) => d.clientId)).toEqual([clients[1], clients[2]])
  })

  it('a lease taken over mid-run: no more calls, no commit, and the token is dropped', async () => {
    clients = addVatClients(2)
    let checks = 0
    let forgot = 0
    const r = await runLook(deps({ lease: () => ++checks <= 4, tokens: { forget: () => void forgot++ } }), { trigger: 'startup' })
    expect(r.outcome).toBe('interrupted')
    expect(calls.length).toBeLessThan(3)
    expect(forgot).toBe(1)
    expect(snapshotStates()).toEqual({})
    for (const id of clients) expect(obligationsOf(id)).toBe(0)
  })

  it('without the lease nothing starts', async () => {
    clients = addVatClients(1)
    const r = await runLook(deps({ lease: () => false }), { trigger: 'startup' })
    expect(r).toMatchObject({ outcome: 'refused', runId: null, message: LEASE_MESSAGE })
    expect(calls).toEqual([])
  })

  it('read-only before a look: no run and no call', async () => {
    clients = addVatClients(1)
    const r = await runLook(deps({ readOnly: () => true }), { trigger: 'startup' })
    expect(r).toMatchObject({ outcome: 'refused', runId: null, message: READ_ONLY_MESSAGE })
    expect(calls).toEqual([])
    expect(db.prepare('SELECT count(*) AS n FROM hmrc_sync_runs').get()).toEqual({ n: 0 })
  })

  it('read-only during a look: the call in flight finishes, then it stops as stopped (read-only) with no snapshot or deadline change', async () => {
    clients = addVatClients(2)
    let readOnly = false
    const r = await runLook(
      deps({
        readOnly: () => readOnly,
        fetch: fake({
          before: () => {
            if (calls.length === 8) readOnly = true
          }
        })
      }),
      { trigger: 'startup' }
    )
    expect(r.outcome).toBe('stopped')
    expect(r.stopReason).toBe('read_only')
    expect(calls).toHaveLength(8)
    expect(getRun(db, r.runId!)).toMatchObject({ outcome: 'stopped', stopReason: 'read_only', calls: 8 })
    expect(snapshotStates()).toEqual({})
    for (const id of clients) expect(obligationsOf(id)).toBe(0)
    expect(db.prepare('SELECT count(*) AS n FROM deadlines').get()).toEqual({ n: 0 })
  })

  it('while the connection needs reconnecting nothing starts', async () => {
    clients = addVatClients(1)
    db.prepare(`UPDATE hmrc_connections SET status = 'needs_reconnect'`).run()
    const r = await runLook(deps(), { trigger: 'startup' })
    expect(r).toMatchObject({ outcome: 'refused', message: RECONNECT_MESSAGE })
    expect(calls).toEqual([])
  })

  it('HMRC saying reconnect mid-look stops it; the clients already fetched are applied', async () => {
    clients = addVatClients(2)
    const r = await runLook(
      deps({
        fetch: async (q) => {
          calls.push(q)
          if (q.clientId === clients[1]) throw new HmrcCallError('needs-reconnect', 'Reconnect to HMRC.')
          return answer(q)
        }
      }),
      { trigger: 'startup' }
    )
    expect(r).toMatchObject({ outcome: 'stopped', stopReason: 'needs_reconnect', applied: [clients[0]] })
  })

  it('the health gate: a failed check starts nothing and tells the partners', async () => {
    clients = addVatClients(1)
    const r = await runLook(deps({ health: () => 'quick_check reported “page 3 damaged”.' }), { trigger: 'startup' })
    expect(r.outcome).toBe('refused')
    expect(r.message).toBe('The database check failed: quick_check reported “page 3 damaged”.')
    expect(calls).toEqual([])
    expect(db.prepare('SELECT audience, kind, body FROM notifications WHERE kind = ?').get(HEALTH_KIND)).toEqual({ audience: 'partners', kind: HEALTH_KIND, body: r.message })
    // The real gate passes on a sound database, and names a migration it does not ship.
    expect(databaseHealth(db)).toBeNull()
    expect(databaseHealth(db, { migrations: MIGRATIONS.slice(0, -1).map((m) => m.id) })).toMatch(/does not ship/)
  })

  it('HMRC’s clock 10 minutes away warns; 2 days away refuses and applies nothing', async () => {
    clients = addVatClients(2)
    const [a, b] = clients
    const warned = await runLook(deps({ fetch: fake({ date: new Date(START + 10 * 60_000).toUTCString() }) }), { trigger: 'manual_client', only: [a] })
    expect(warned).toMatchObject({ outcome: 'completed', warning: CLOCK_WARNING, applied: [a] })

    const refused = await runLook(deps({ fetch: fake({ date: new Date(START - 2 * 86_400_000).toUTCString() }) }), { trigger: 'manual_client', only: [b] })
    expect(refused).toMatchObject({ outcome: 'stopped', stopReason: 'error', message: CLOCK_MESSAGE, applied: [] })
    expect(calls.filter((c) => c.clientId === b)).toHaveLength(1)
    expect(obligationsOf(b)).toBe(0)
  })

  describe('HMRC’s Date header through the real HTTP client (P8.58a)', () => {
    const ENDPOINTS: readonly StoredEndpoint[] = [OBLIGATIONS_PATH, LIABILITIES_PATH, PAYMENTS_PATH, PENALTIES_PATH, INFORMATION_PATH]
    const headerSet = async (i: HeaderSetInput): Promise<HeaderSet> => ({
      method: i.method,
      environment: i.environment,
      headers: { 'Gov-Client-Connection-Method': i.method },
      omissions: [],
      blocked: false,
      blockedBy: []
    })

    /** A real HmrcClient over a fake transport that answers with the fixtures and sends `date` as HMRC's `Date` header. */
    function realFetch(date: () => string | undefined): SyncDeps['fetch'] {
      const request: HmrcRequest = async (url) => {
        const u = new URL(url)
        const endpoint = ENDPOINTS.find((e) => u.pathname.endsWith(e.slice(e.lastIndexOf('/'))))!
        const query = Object.fromEntries(u.searchParams)
        const r: SyncRequest = { environment: 'sandbox', connectionId, vrn: '', clientId: 0, runId: 0, endpoint, query, signal: new AbortController().signal }
        calls.push(r)
        clock += 200
        const { body } = answer(r)
        const sent = date()
        return { status: 200, headers: new Headers({ 'X-CorrelationId': 'corr', ...(sent === undefined ? {} : { Date: sent }) }), text: async () => (body === 'null' ? '' : body) }
      }
      const client = new HmrcClient({
        db,
        environment: 'sandbox',
        userTokens: { accessToken: async () => 'at', forget: () => undefined },
        applicationTokens: { get: async () => ({ accessToken: 'app' }), forget: () => undefined },
        limiter: { acquire: async () => undefined, pauseFor: () => undefined },
        headerSet,
        request,
        now,
        sleep
      })
      return hmrcSyncFetch(client)
    }

    it('passes the header on as sent, and null when HMRC sends none', async () => {
      clients = addVatClients(1)
      const sent = 'Mon, 09 Nov 2026 10:00:00 GMT'
      const req: SyncRequest = { environment: 'sandbox', connectionId, vrn: '100000001', clientId: clients[0], runId: 0, endpoint: OBLIGATIONS_PATH, query: { status: 'O' }, signal: new AbortController().signal }
      expect(await realFetch(() => sent)(req)).toMatchObject({ date: sent })
      expect(await realFetch(() => undefined)(req)).toMatchObject({ date: null })
      // The API log rows are as before: one per call, nothing about the date.
      expect(db.prepare('SELECT count(*) AS n FROM hmrc_api_log').get()).toEqual({ n: 2 })
    })

    it('a Date 6 minutes off warns, and the look applies', async () => {
      clients = addVatClients(1)
      const r = await runLook(deps({ fetch: realFetch(() => new Date(clock + 6 * 60_000).toUTCString()) }), { trigger: 'manual_client', only: clients })
      expect(r).toMatchObject({ outcome: 'completed', warning: CLOCK_WARNING, applied: clients })
    })

    it('a Date 25 hours off stops the look with the clock message and applies nothing', async () => {
      clients = addVatClients(1)
      const r = await runLook(deps({ fetch: realFetch(() => new Date(clock - 25 * 3_600_000).toUTCString()) }), { trigger: 'manual_client', only: clients })
      expect(r).toMatchObject({ outcome: 'stopped', stopReason: 'error', message: CLOCK_MESSAGE, applied: [] })
      expect(calls).toHaveLength(1)
      expect(obligationsOf(clients[0])).toBe(0)
    })

    it('an in-range Date, a missing one and an unreadable one run the look with no warning', async () => {
      clients = addVatClients(3)
      const dates: Array<() => string | undefined> = [() => new Date(clock + 60_000).toUTCString(), () => undefined, () => 'not a date']
      for (const [k, date] of dates.entries()) {
        const r = await runLook(deps({ fetch: realFetch(date) }), { trigger: 'manual_client', only: [clients[k]] })
        expect(r).toMatchObject({ outcome: 'completed', applied: [clients[k]] })
        expect(r.warning).toBeNull()
        expect(obligationsOf(clients[k])).toBe(2)
      }
    })
  })

  it('a stale heartbeat is marked interrupted at the next start, and its pending snapshots are discarded', async () => {
    clients = addVatClients(1)
    const old = new Date(START - STALE_HEARTBEAT_MS - 1000).toISOString()
    const stale = Number(
      db
        .prepare(
          `INSERT INTO hmrc_sync_runs (environment, trigger_kind, pc_name, started_at, heartbeat_at, outcome, rules_version, parser_version, app_version) VALUES ('sandbox', 'daily', 'PC-1', ?, ?, 'running', 'r', 'p', '1')`
        )
        .run(old, old).lastInsertRowid
    )
    db.prepare(
      `INSERT INTO hmrc_snapshots (environment, client_id, service, run_id, endpoint, request_key, body, content_hash, parser_version, state, fetched_at) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'status=O', '{}', ?, 'p', 'pending', ?)`
    ).run(clients[0], stale, OBLIGATIONS_PATH, 'b'.repeat(64), old)
    const r = await runLook(deps(), { trigger: 'startup' })
    expect(r.outcome).toBe('completed')
    expect(getRun(db, stale)).toMatchObject({ outcome: 'interrupted', finishedAt: old })
    expect(snapshotStates()).toEqual({ accepted: 6 })
  })

  it('the heartbeat moves on every 30 s while the look runs', async () => {
    clients = addVatClients(1)
    let tick: () => void = () => undefined
    let period = 0
    const r = await runLook(
      deps({
        every: (fn, ms) => ((tick = fn), (period = ms), { stop: () => undefined }),
        fetch: fake({
          before: () => {
            clock += 30_000
            tick()
          }
        })
      }),
      { trigger: 'startup' }
    )
    expect(period).toBe(30_000)
    const run = getRun(db, r.runId!)!
    expect(Date.parse(run.heartbeatAt)).toBeGreaterThan(START + 150_000)
  })
})

describe('§28: an answer that can’t be read (P8.58b)', () => {
  const DAY = 86_400_000
  const NO_DUE = { periodKey: OPEN.periodKey, start: OPEN.start, end: OPEN.end, status: OPEN.status }

  /** HMRC's answers, with the open obligations, or the liabilities, replaced. */
  const with_ =
    (o: { open?: unknown; liabilities?: unknown }) =>
    async (r: SyncRequest): Promise<SyncResponse> => {
      calls.push(r)
      clock += 200
      if (r.endpoint === OBLIGATIONS_PATH && r.query.status === 'O' && o.open !== undefined) return { body: JSON.stringify({ obligations: [o.open] }) }
      if (r.endpoint === LIABILITIES_PATH && o.liabilities !== undefined) return { body: JSON.stringify({ liabilities: [o.liabilities] }) }
      return answer(r)
    }

  interface IssueRow {
    dedupe_key: string
    source: string
    kind: string
    severity: string
    status: string
    title: string
    detail: string | null
    client_id: number | null
    entity: string | null
    entity_id: string | null
  }
  const issues = (): IssueRow[] =>
    db
      .prepare('SELECT dedupe_key, source, kind, severity, status, title, detail, client_id, entity, entity_id FROM data_issues WHERE kind = ? ORDER BY id')
      .all(REJECTED_KIND) as IssueRow[]
  const deadlines = (id: number): unknown[] => db.prepare('SELECT id, kind, period_end, due_date, status FROM deadlines WHERE client_id = ? ORDER BY id').all(id)
  const obligations = (id: number): unknown[] => db.prepare('SELECT period_key, due_date, status FROM vat_obligations WHERE client_id = ? ORDER BY period_key').all(id)

  it('one obligation missing `due`: the snapshot is rejected, the deadlines unchanged and one issue raised, kept open, then resolved', async () => {
    clients = addVatClients(1)
    const [a] = clients
    await runLook(deps(), { trigger: 'startup' })
    const deadlinesBefore = deadlines(a)
    const obligationsBefore = obligations(a)
    expect(issues()).toEqual([])

    clock += DAY
    const r = await runLook(deps({ fetch: with_({ open: NO_DUE }) }), { trigger: 'manual_client', only: [a] })
    expect(r.outcome).toBe('completed')
    expect(snapshotStates()).toMatchObject({ rejected: 1 })
    expect(obligations(a)).toEqual(obligationsBefore)
    expect(deadlines(a)).toEqual(deadlinesBefore)
    const [issue] = issues()
    expect(issues()).toHaveLength(1)
    expect(issue).toEqual({
      dedupe_key: `hmrc-sync:${a}:rejected:obligations`,
      source: 'hmrc',
      kind: 'hmrc_response_rejected',
      severity: 'warning',
      status: 'open',
      title: rejectedIssueTitle(OBLIGATIONS_PATH),
      detail: "HMRC's VAT answer could not be read: an obligation has no period key, dates or status.",
      client_id: a,
      entity: 'client',
      entity_id: String(a)
    })
    expect(issue.dedupe_key).toBe(rejectedIssueKey(a, OBLIGATIONS_PATH))
    expect(issue.title).toBe('HMRC’s VAT obligations for this client couldn’t be read, so the last good answer is still used. It is tried again at the next look.')
    // No VRN, period key or body in the key, the title or the detail (07 §29.9).
    const vrn = (db.prepare('SELECT vat_number FROM clients WHERE id = ?').get(a) as { vat_number: string }).vat_number
    for (const text of [issue.dedupe_key, issue.title, issue.detail ?? '']) {
      expect(text).not.toContain(vrn.slice(2))
      expect(text).not.toContain(OPEN.periodKey)
      expect(text).not.toContain('{')
    }

    // The same body at the next look keeps the one issue open.
    clock += DAY
    await runLook(deps({ fetch: with_({ open: NO_DUE }) }), { trigger: 'manual_client', only: [a] })
    expect(issues()).toHaveLength(1)
    expect(issues()[0].status).toBe('open')
    expect(obligations(a)).toEqual(obligationsBefore)
    expect(deadlines(a)).toEqual(deadlinesBefore)

    // A good answer at the next look resolves it.
    clock += DAY
    await runLook(deps(), { trigger: 'manual_client', only: [a] })
    expect(issues()).toHaveLength(1)
    expect(issues()[0].status).toBe('resolved')
  })

  it('a rejected liabilities answer raises its own issue and doesn’t block the obligations', async () => {
    clients = addVatClients(1)
    const [a] = clients
    const r = await runLook(deps({ fetch: with_({ liabilities: {} }) }), { trigger: 'startup' })
    expect(r.applied).toEqual([a])
    expect(obligationsOf(a)).toBe(2)
    expect(snapshotStates()).toEqual({ accepted: 5, rejected: 1 })
    expect(issues()).toEqual([
      expect.objectContaining({
        dedupe_key: rejectedIssueKey(a, LIABILITIES_PATH),
        status: 'open',
        title: rejectedIssueTitle(LIABILITIES_PATH),
        detail: "HMRC's VAT answer could not be read: a liability has no type or amount."
      })
    ])
  })
})

describe('HMRC refusing the VAT number (P8.65e; 07 §27.4, §29.9)', () => {
  const DAY = 86_400_000
  const insolvent = new HmrcCallError('failed', 'HMRC refused the request.', { hmrc: new HmrcError({ status: 403, code: 'RULE_INSOLVENT_TRADER' }) })

  /** HMRC's answers, the obligations refused as an insolvent trader or held for no VAT record (a 404, *nothing held*). */
  const refusing =
    (refusal: 'insolvent' | 'not_found') =>
    async (r: SyncRequest): Promise<SyncResponse> => {
      calls.push(r)
      clock += 200
      if (r.endpoint === OBLIGATIONS_PATH) {
        if (refusal === 'insolvent') throw insolvent
        return { body: 'null' }
      }
      return answer(r)
    }
  const refusalIssues = (id: number): Array<{ dedupe_key: string; kind: string; status: string }> =>
    db.prepare("SELECT dedupe_key, kind, status FROM data_issues WHERE client_id = ? AND kind IN ('hmrc_insolvent', 'hmrc_not_found') ORDER BY id").all(id) as Array<{
      dedupe_key: string
      kind: string
      status: string
    }>
  const deadlines = (id: number): unknown[] => db.prepare('SELECT id, kind, period_end, due_date, status FROM deadlines WHERE client_id = ? ORDER BY id').all(id)

  it.each(['insolvent', 'not_found'] as const)('%s: one issue, kept open over two looks with the deadlines unchanged, then resolved once HMRC answers again', async (refusal) => {
    clients = addVatClients(1)
    const [a] = clients
    await runLook(deps(), { trigger: 'startup' })
    const before = deadlines(a)
    expect(refusalIssues(a)).toEqual([])

    for (let k = 0; k < 2; k++) {
      clock += DAY
      await runLook(deps({ fetch: refusing(refusal) }), { trigger: 'manual_client', only: [a] })
      expect(deadlines(a)).toEqual(before)
      expect(refusalIssues(a)).toEqual([{ dedupe_key: refusalIssueKey(a, refusal), kind: REFUSAL_ISSUES[refusal].kind, status: 'open' }])
    }

    // HMRC answers the obligations again: the issue is resolved, and not raised again.
    clock += DAY
    await runLook(deps(), { trigger: 'manual_client', only: [a] })
    expect(refusalIssues(a)).toEqual([{ dedupe_key: refusalIssueKey(a, refusal), kind: REFUSAL_ISSUES[refusal].kind, status: 'resolved' }])
  })

  /** The client's `MTD-VAT` relationship: its state and since when. */
  const relationship = (id: number): { state: string; state_since: string } =>
    db.prepare("SELECT state, state_since FROM hmrc_relationships WHERE client_id = ? AND service = 'MTD-VAT'").get(id) as { state: string; state_since: string }

  it.each(['insolvent', 'not_found'] as const)('%s is kept as the relationship’s state, since the first refusal, and set back to ok by an answer (P8.65m)', async (refusal) => {
    clients = addVatClients(1)
    const [a] = clients
    await runLook(deps(), { trigger: 'startup' })
    const before = deadlines(a)
    expect(relationship(a).state).toBe('ok')

    clock += DAY
    const lookedAt = now().toISOString()
    await runLook(deps({ fetch: refusing(refusal) }), { trigger: 'manual_client', only: [a] })
    const refusedAt = relationship(a).state_since
    expect(relationship(a).state).toBe(refusal)
    expect(refusedAt >= lookedAt && refusedAt <= now().toISOString()).toBe(true)
    expect(deadlines(a)).toEqual(before)
    // In the same transaction as its issue: both or neither.
    expect(refusalIssues(a)).toEqual([{ dedupe_key: refusalIssueKey(a, refusal), kind: REFUSAL_ISSUES[refusal].kind, status: 'open' }])

    // Still refused the next day: the state and its start are kept (an insolvent client waits 30 days unless a person asks, P8.65r).
    clock += DAY
    expect(dueClients(db, 'sandbox', now()).map((d) => d.clientId)).toEqual(refusal === 'insolvent' ? [] : [a])
    await runLook(deps({ fetch: refusing(refusal) }), { trigger: 'manual_client', only: [a] })
    expect(relationship(a)).toEqual({ state: refusal, state_since: refusedAt })
    expect(deadlines(a)).toEqual(before)

    // HMRC answers with obligations: ok again from that look, and the issue resolved.
    clock += DAY
    const answeredAt = now().toISOString()
    await runLook(deps(), { trigger: 'manual_client', only: [a] })
    expect(relationship(a).state).toBe('ok')
    expect(relationship(a).state_since >= answeredAt).toBe(true)
    expect(refusalIssues(a)).toEqual([{ dedupe_key: refusalIssueKey(a, refusal), kind: REFUSAL_ISSUES[refusal].kind, status: 'resolved' }])
  })

  it('an answer leaves alone a relationship the sync does not read, and the refusal sets each client of a shared number', async () => {
    clients = addVatClients(2)
    const [a, b] = clients
    db.prepare('UPDATE clients SET vat_number = (SELECT vat_number FROM clients WHERE id = ?) WHERE id = ?').run(a, b)
    await runLook(deps({ fetch: refusing('insolvent') }), { trigger: 'startup' })
    expect([relationship(a).state, relationship(b).state]).toEqual(['insolvent', 'insolvent'])

    // A relationship found unauthorised is not read until 7 days after its state's start (P8.65t), so an answer for others leaves it alone.
    const c = addVatClients(1)[0]
    db.prepare("UPDATE hmrc_relationships SET state = 'not_authorised' WHERE client_id = ?").run(c)
    clock += DAY
    await runLook(deps(), { trigger: 'manual_client', only: [a, b] })
    await runLook(deps(), { trigger: 'daily' })
    expect([relationship(a).state, relationship(b).state, relationship(c).state]).toEqual(['ok', 'ok', 'not_authorised'])
  })

  it('an insolvent trader is read again only 30 days after HMRC last refused it, unless a person asks; a not-found one at the next look (P8.65r)', async () => {
    expect(INSOLVENT_RECHECK_DAYS).toBe(30)
    clients = addVatClients(2)
    const [a, b] = clients
    const due = (): number[] => dueClients(db, 'sandbox', now()).map((d) => d.clientId)
    const fetch = async (r: SyncRequest): Promise<SyncResponse> => (r.clientId === a ? refusing('insolvent')(r) : refusing('not_found')(r))
    await runLook(deps({ fetch }), { trigger: 'startup' })
    expect([relationship(a).state, relationship(b).state]).toEqual(['insolvent', 'not_found'])

    // A day on, and 29 days on: the not-found client is due, the insolvent one not, unless a person refreshes it.
    clock += DAY
    expect(due()).toEqual([b])
    expect(dueClients(db, 'sandbox', now(), { only: [a] }).map((d) => d.clientId)).toEqual([a])
    expect(dueClients(db, 'sandbox', now(), { due: [a] }).map((d) => d.clientId)).toEqual([a, b])
    clock += 28 * DAY
    expect(due()).toEqual([b])

    // 30 days on it is due; refused again, it waits another 30 days from that look, its state's start unchanged.
    clock += DAY
    expect(due()).toEqual([a, b])
    const since = relationship(a).state_since
    calls = []
    await runLook(deps({ fetch }), { trigger: 'daily' })
    expect(clientsCalled()).toEqual([a, b])
    expect(relationship(a)).toEqual({ state: 'insolvent', state_since: since })
    clock += DAY
    expect(due()).toEqual([b])
    clock += 28 * DAY
    expect(due()).toEqual([b])
    clock += DAY
    expect(due()).toEqual([a, b])
  })

  it('an insolvent trader HMRC later has no record of: the one issue is resolved as the other is raised', async () => {
    clients = addVatClients(1)
    const [a] = clients
    await runLook(deps({ fetch: refusing('insolvent') }), { trigger: 'startup' })
    clock += DAY
    await runLook(deps({ fetch: refusing('not_found') }), { trigger: 'manual_client', only: [a] })
    expect(refusalIssues(a)).toEqual([
      { dedupe_key: refusalIssueKey(a, 'insolvent'), kind: 'hmrc_insolvent', status: 'resolved' },
      { dedupe_key: refusalIssueKey(a, 'not_found'), kind: 'hmrc_not_found', status: 'open' }
    ])
    expect(relationship(a).state).toBe('not_found')
  })
})

describe('§28: receipts missing after a backup is restored (P8.65h)', () => {
  const DAY = 86_400_000
  /** What restore.ts writes into the restored database: the backup's own date. */
  const restored = (made: string): void =>
    void recordChange(db, { kind: 'system', name: 'Restore' }, { action: 'backup.restore', entity: 'backup', summary: 'Restored a backup', after: { backup_made: made } }, now())
  const receiptIssues = (id: number): Array<{ dedupe_key: string; status: string; title: string; entity: string | null }> =>
    db.prepare('SELECT dedupe_key, status, title, entity FROM data_issues WHERE client_id = ? AND kind = ? ORDER BY id').all(id, RECEIPT_MISSING_KIND) as Array<{
      dedupe_key: string
      status: string
      title: string
      entity: string | null
    }>
  /** An accepted return here for the client's fulfilled obligation. */
  const filedHere = (id: number): void => {
    const o = db.prepare("SELECT id FROM vat_obligations WHERE client_id = ? AND status = 'fulfilled'").get(id) as { id: number }
    const at = now().toISOString()
    db.prepare(
      `INSERT INTO vat_returns (environment, client_id, obligation_id, box1_pence, box2_pence, box3_pence, box4_pence, box5_pence, box6_pence, box7_pence, box8_pence, box9_pence,
         payload_sha256, declaration_version, confirmed_by, confirmed_at, client_approved_on, client_approval_method, state, processed_at, created_at, updated_at)
       VALUES ('sandbox', ?, ?, 10000, 0, 10000, 4000, 6000, 50000, 20000, 0, 0, ?, 'v1', 1, ?, '2026-08-30', 'Email', 'accepted', ?, ?, ?)`
    ).run(id, o.id, 'a'.repeat(64), at, at, at, at)
  }

  it('a database never restored raises nothing', async () => {
    clients = addVatClients(1)
    expect(restoredBackupDay(db)).toBeNull()
    await runLook(deps(), { trigger: 'startup' })
    expect(receiptIssues(clients[0])).toEqual([])
  })

  it('a return HMRC received after the backup was made: one issue, kept once over looks, resolved once its accepted return is stored', async () => {
    clients = addVatClients(1)
    const [a] = clients
    // The backup was made on 20 Aug 2026; HMRC received the return for the period to 31 Jul on 1 Sep.
    restored('2026-08-20T09:00:00.000Z')
    expect(restoredBackupDay(db)).toBe('2026-08-20')
    const before = (await runLook(deps(), { trigger: 'startup' })).outcome
    expect(before).toBe('completed')
    const title = receiptMissingTitle('2026-07-31', '2026-09-01')
    expect(title).toBe('A return for the VAT period ending 31 July 2026 was received by HMRC on 1 September 2026 but its receipt is not in this database.')
    expect(receiptIssues(a)).toEqual([{ dedupe_key: receiptMissingIssueKey(a, '2026-07-31'), status: 'open', title, entity: 'client' }])
    // No period key or VRN in the key, the title or the detail.
    const raw = JSON.stringify(db.prepare('SELECT dedupe_key, title, detail FROM data_issues WHERE kind = ?').all(RECEIPT_MISSING_KIND))
    expect(raw).not.toContain(FULFILLED.periodKey)
    expect(raw).not.toMatch(/\d{9}/)

    // The next look raises it again under the same key: still one, still open.
    clock += 5 * 3_600_000
    await runLook(deps(), { trigger: 'manual_client', only: [a] })
    expect(receiptIssues(a)).toHaveLength(1)
    expect(receiptIssues(a)[0].status).toBe('open')

    // The receipt is stored here: the next look resolves the issue, and does not raise it again.
    filedHere(a)
    clock += DAY
    await runLook(deps(), { trigger: 'manual_client', only: [a] })
    expect(receiptIssues(a)).toEqual([{ dedupe_key: receiptMissingIssueKey(a, '2026-07-31'), status: 'resolved', title, entity: 'client' }])
    clock += DAY
    await runLook(deps(), { trigger: 'manual_client', only: [a] })
    expect(receiptIssues(a)[0].status).toBe('resolved')
  })

  it('a return HMRC received before the backup was made raises nothing', async () => {
    clients = addVatClients(1)
    restored('2026-09-02T09:00:00.000Z')
    await runLook(deps(), { trigger: 'startup' })
    expect(receiptIssues(clients[0])).toEqual([])
  })

  it('the deadline plan worked out again outside the sync does not resolve it', async () => {
    clients = addVatClients(1)
    const [a] = clients
    restored('2026-08-20T09:00:00.000Z')
    await runLook(deps(), { trigger: 'startup' })
    regenerateDeadlines(db, a, { actor: { kind: 'system', name: 'AETERNA CRM' }, now: now(), trigger: 'client_change' })
    expect(receiptIssues(a).map((i) => i.status)).toEqual(['open'])
  })
})

describe('the breaker', () => {
  it('holds the whole look over 100 destructive steps: snapshots held, nothing applied', async () => {
    clients = addVatClients(3)
    const r = await runLook(deps({ measure: () => ({ destructive: 34, openSynced: 1000 }) }), { trigger: 'startup' })
    expect(r.outcome).toBe('held')
    expect(r.held).toEqual(clients)
    expect(r.applied).toEqual([])
    expect(snapshotStates()).toEqual({ held: 18 })
    for (const id of clients) expect(obligationsOf(id)).toBe(0)
    expect(getRun(db, r.runId!)).toMatchObject({ outcome: 'held', held: 102 })
  })

  it('holds the look over 20% of the open rows of the synced kinds, and applies it under that', async () => {
    clients = addVatClients(2)
    const held = await runLook(deps({ measure: () => ({ destructive: 3, openSynced: 10 }) }), { trigger: 'startup' })
    expect(held.outcome).toBe('held')
    clock += 5 * 3_600_000
    const applied = await runLook(deps({ measure: () => ({ destructive: 2, openSynced: 10 }) }), { trigger: 'daily' })
    expect(applied.outcome).toBe('completed')
    expect(applied.applied).toEqual(clients)
  })

  it('the dry run measures without writing anything', async () => {
    clients = addVatClients(1)
    const before = snapshotStates()
    const m = dryRun(db, 'sandbox', clients[0], [], now())
    expect(m).toMatchObject({ destructive: 0, openSynced: 0 })
    expect(snapshotStates()).toEqual(before)
  })
})

describe('the person named in Gov-Client-User-IDs (P8.65g)', () => {
  const resultsOf = (runId: number | null): Array<{ clientId: number; outcome: string; errorCode: string | null; calls: number }> =>
    db.prepare('SELECT client_id AS clientId, outcome, error_code AS errorCode, calls FROM hmrc_sync_client_results WHERE run_id = ? ORDER BY client_id').all(runId) as Array<{
      clientId: number
      outcome: string
      errorCode: string | null
      calls: number
    }>

  it('reads who connected with the due list, and every call of the look names them', async () => {
    clients = addVatClients(2)
    expect(dueClients(db, 'sandbox', now()).map((d) => d.connectedBy)).toEqual([1, 1])
    const r = await runLook(deps(), { trigger: 'startup' })
    expect(r).toMatchObject({ outcome: 'completed', applied: clients })
    expect(calls).toHaveLength(12)
    expect(new Set(calls.map((c) => c.userId))).toEqual(new Set([1]))
  })

  it('a connection whose person was removed makes no call: its clients are put off with the reason', async () => {
    const gone = Number(db.prepare("INSERT INTO users (username, name, role) VALUES ('lee.leaver', 'Lee Leaver', 'staff')").run().lastInsertRowid)
    db.prepare('UPDATE hmrc_connections SET connected_by = ? WHERE id = ?').run(gone, connectionId)
    clients = addVatClients(2)
    db.prepare('DELETE FROM users WHERE id = ?').run(gone)
    expect(dueClients(db, 'sandbox', now()).map((d) => d.connectedBy)).toEqual([null, null])
    const r = await runLook(deps(), { trigger: 'startup' })
    expect(calls).toEqual([])
    expect(r).toMatchObject({ outcome: 'completed', applied: [], putOff: clients })
    expect(resultsOf(r.runId)).toEqual(clients.map((clientId) => ({ clientId, outcome: 'stopped', errorCode: CONNECTOR_GONE, calls: 0 })))
    // The store keeps the code; the report shows the sentence (P8.65u).
    expect(CONNECTOR_GONE).toBe('CONNECTOR_GONE')
    expect(reconciliationReport(db, r.runId, now())?.clients.map((c) => ({ errorCode: c.errorCode, message: c.message }))).toEqual(
      clients.map(() => ({ errorCode: CONNECTOR_GONE, message: CONNECTOR_GONE_MESSAGE }))
    )
    expect(obligationsOf(clients[0])).toBe(0)
    // Reconnected by a partner, the next look reads them.
    db.prepare('UPDATE hmrc_connections SET connected_by = 1 WHERE id = ?').run(connectionId)
    expect((await runLook(deps(), { trigger: 'startup' })).applied).toEqual(clients)
  })
})

describe('a VAT number two due clients share (P8.65i; 07 §28)', () => {
  const resultsOf = (runId: number | null): Array<{ clientId: number; outcome: string; calls: number; seen: number }> =>
    db.prepare('SELECT client_id AS clientId, outcome, calls, obligations_seen AS seen FROM hmrc_sync_client_results WHERE run_id = ? ORDER BY client_id').all(runId) as Array<{
      clientId: number
      outcome: string
      calls: number
      seen: number
    }>
  const accepted = (id: number): string[] =>
    (
      db
        .prepare("SELECT endpoint || '|' || request_key || '|' || content_hash AS k FROM hmrc_snapshots WHERE client_id = ? AND state = 'accepted' ORDER BY endpoint, request_key")
        .all(id) as Array<{ k: string }>
    ).map((r) => r.k)
  const share = (from: number, to: number): void => {
    db.prepare('UPDATE clients SET vat_number = (SELECT vat_number FROM clients WHERE id = ?) WHERE id = ?').run(from, to)
  }

  it('one set of calls through the lowest id, staged for both as their own snapshots; a client with its own number is read as before', async () => {
    clients = addVatClients(3)
    const [a, b, c] = clients
    share(a, b)
    const r = await runLook(deps(), { trigger: 'startup' })
    expect(r).toMatchObject({ outcome: 'completed', applied: clients })
    expect(calls).toHaveLength(12)
    expect(calls.filter((x) => x.clientId === b)).toEqual([])
    expect(clientsCalled()).toEqual([a, c])
    expect(accepted(b)).toEqual(accepted(a))
    expect(accepted(a)).toHaveLength(6)
    expect(obligationsOf(b)).toBe(obligationsOf(a))
    expect(resultsOf(r.runId)).toEqual([
      { clientId: a, outcome: 'applied', calls: 6, seen: 2 },
      { clientId: b, outcome: 'applied', calls: 0, seen: 2 },
      { clientId: c, outcome: 'applied', calls: 6, seen: 2 }
    ])
    // A second look on the same answers: both unchanged, still one set of calls.
    clock += 5 * 3_600_000
    calls = []
    const again = await runLook(deps(), { trigger: 'daily' })
    expect(calls.filter((x) => x.clientId === b)).toEqual([])
    expect(resultsOf(again.runId).map((x) => x.outcome)).toEqual(['unchanged', 'unchanged', 'unchanged'])
  })

  it('reads through the filing client once one is named', async () => {
    clients = addVatClients(2)
    const [a, b] = clients
    share(a, b)
    const vat = (db.prepare('SELECT vat_number AS v FROM clients WHERE id = ?').get(a) as { v: string }).v
    setSetting(db, 'hmrc', FACT_KEYS.vatFilers, { [vatFingerprint(vat)!]: b })
    const r = await runLook(deps(), { trigger: 'startup' })
    expect(clientsCalled()).toEqual([b])
    expect(calls).toHaveLength(6)
    expect(resultsOf(r.runId).map((x) => [x.clientId, x.calls])).toEqual([
      [a, 0],
      [b, 6]
    ])
    expect(accepted(a)).toEqual(accepted(b))
  })

  it('reads the number once on each connection that holds it', async () => {
    clients = addVatClients(2)
    const [a, b] = clients
    share(a, b)
    const other = saveConnection(db, { environment: 'sandbox', arn: 'XARN7654321', scopes: ['read:vat'], refreshToken: 'rt-1', grantedAt: now(), connectedBy: 1 }).id
    db.prepare("UPDATE hmrc_relationships SET connection_id = ? WHERE client_id = ? AND service = 'MTD-VAT'").run(other, b)
    await runLook(deps(), { trigger: 'startup' })
    expect(clientsCalled()).toEqual([a, b])
    expect(calls).toHaveLength(12)
  })

  it('a failed shared read fails every client of the group, the one read counting the call', async () => {
    clients = addVatClients(2)
    const [a, b] = clients
    share(a, b)
    const r = await runLook(deps({ fetch: fake({ failFrom: 1 }) }), { trigger: 'startup' })
    expect(calls).toHaveLength(1)
    expect(resultsOf(r.runId).map((x) => [x.clientId, x.outcome, x.calls])).toEqual([
      [a, 'failed', 1],
      [b, 'failed', 0]
    ])
    expect(r.applied).toEqual([])
  })
})

describe('two instances on one database file', () => {
  let dir: string
  let first: Db
  let second: Db

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'aeterna-sync-'))
    const file = join(dir, 'practice.db')
    first = openDatabase({ file, key: TEST_DB_KEY }).db
    migrate(first, MIGRATIONS)
    second = openDatabase({ file, key: TEST_DB_KEY }).db
    // The batch's Gov-Client-User-IDs names the person who connected (P8.65g).
    const person = Number(first.prepare("INSERT INTO users (username, name, role) VALUES ('pat.partner', 'Pat Partner', 'partner')").run().lastInsertRowid)
    connectionId = saveConnection(first, { environment: 'sandbox', arn: 'XARN1234567', scopes: ['read:vat'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: person }).id
    clients = addVatClients(2, first)
  })

  afterEach(() => {
    first.close()
    second.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('the second refuses while the first runs, and the first finishes', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const a = runLook(deps({ db: first, fetch: fake({ before: () => (calls.length === 1 ? gate : undefined) }) }), { trigger: 'startup' })
    await Promise.resolve()
    const b = await runLook(deps({ db: second, pcName: 'PC-2' }), { trigger: 'startup' })
    expect(b).toMatchObject({ outcome: 'refused', runId: null, message: BUSY_MESSAGE })
    expect(calls).toHaveLength(1)
    release()
    const done = await a
    expect(done.outcome).toBe('completed')
    expect(calls).toHaveLength(12)
    expect((second.prepare('SELECT count(*) AS n FROM hmrc_sync_runs').get() as { n: number }).n).toBe(1)
  })

  it('SQLITE_BUSY puts the client off, and the look carries on', async () => {
    first.pragma('busy_timeout = 0')
    let locked = false
    const r = await runLook(
      deps({
        db: first,
        fetch: fake({
          before: (q) => {
            // The second connection takes the write lock while the first client is fetched, and lets go at the second.
            if (q.clientId === clients[0] && !locked) {
              second.exec('BEGIN IMMEDIATE')
              locked = true
            }
            if (q.clientId === clients[1] && locked) {
              second.exec('COMMIT')
              locked = false
            }
          }
        })
      }),
      { trigger: 'startup' }
    )
    expect(r.outcome).toBe('completed')
    expect(r.putOff).toEqual([clients[0]])
    expect(r.applied).toEqual([clients[1]])
  })
})
