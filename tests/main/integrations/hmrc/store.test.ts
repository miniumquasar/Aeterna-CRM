/**
 * The HMRC sync store (P8.57; 07 §27.1, §27.2, §27.3, §28; OD-44). Bodies
 * are fixtures in the shape of HMRC's VAT (MTD) 1.0 answers, every
 * identifier made up, handed to the store as the sync service would; the
 * store never calls HMRC and nothing here reaches it.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import { INFORMATION_PATH, LIABILITIES_PATH, OBLIGATIONS_PATH, PAYMENTS_PATH, PENALTIES_PATH } from '../../../../src/main/integrations/hmrc/apis/vat'
import {
  PARSER_VERSION,
  acceptClientSnapshots,
  contentHash,
  discardUnfinished,
  holdSnapshots,
  reparseStored,
  requestKey,
  stageResponse,
  type FetchedResponse,
  type StageResult,
  type StoredEndpoint
} from '../../../../src/main/integrations/hmrc/sync/store'
import { addClient, createTestDb } from '../../../helpers/db'

const WINDOW = { from: '2025-11-09', to: '2026-11-08' }
const OPEN_Q = { status: 'O' }
const WINDOW_Q = { from: WINDOW.from, to: WINDOW.to, status: 'F' }

const Q1 = { periodKey: '26A1', start: '2026-01-01', end: '2026-03-31', due: '2026-05-07', status: 'F', received: '2026-04-20' }
const Q2 = { periodKey: '26A2', start: '2026-04-01', end: '2026-06-30', due: '2026-08-07', status: 'F', received: '2026-07-30' }
const Q3 = { periodKey: '26A3', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', status: 'O' }
const OUTSIDE = { periodKey: '0000', start: '2026-01-01', end: '2026-12-31', due: '2027-02-07', status: 'O' }

const body = (key: string, list: unknown[]): string => JSON.stringify({ [key]: list })

let db: Db
let clientId: number
let clock: number
let run: number

const now = (): Date => new Date(clock)
const tick = (): Date => {
  clock += 60_000
  return now()
}

function newRun(outcome: 'running' | 'interrupted' = 'running'): number {
  const at = now().toISOString()
  const r = db
    .prepare(
      `INSERT INTO hmrc_sync_runs (environment, trigger_kind, pc_name, started_at, heartbeat_at, finished_at, outcome, rules_version, parser_version, app_version)
       VALUES ('sandbox', 'startup', 'PC-1', ?, ?, ?, ?, 'r1', ?, '1.0.0')`
    )
    .run(at, at, outcome === 'running' ? null : at, outcome, PARSER_VERSION)
  return Number(r.lastInsertRowid)
}

function fetched(endpoint: StoredEndpoint, raw: string, query?: Record<string, string>, window?: { from: string; to: string }): FetchedResponse {
  return { environment: 'sandbox', clientId, service: 'MTD-VAT', runId: run, endpoint, query, window: window ?? null, body: raw }
}

/** One look's obligations pair: the open ones and the fulfilled window. */
function pair(open: unknown[], fulfilled: unknown[], o: { parserVersion?: string } = {}): StageResult[] {
  const at = tick()
  return [
    stageResponse(db, fetched(OBLIGATIONS_PATH, body('obligations', open), OPEN_Q), at, o),
    stageResponse(db, fetched(OBLIGATIONS_PATH, body('obligations', fulfilled), WINDOW_Q, WINDOW), at, o)
  ]
}

const accept = (results: StageResult[]) => acceptClientSnapshots(db, { environment: 'sandbox', clientId, results, now: tick() })

const snapshots = () =>
  db.prepare('SELECT id, endpoint, request_key, state, parser_version, content_hash, reject_reason, run_id FROM hmrc_snapshots ORDER BY id').all() as Array<{
    id: number
    endpoint: string
    request_key: string
    state: string
    parser_version: string
    content_hash: string
    reject_reason: string | null
    run_id: number | null
  }>

const obligations = () =>
  db
    .prepare('SELECT period_key, period_start, period_end, due_date, status, received_on, first_seen_at, last_seen_at, gone_since FROM vat_obligations WHERE client_id = ? ORDER BY period_end, period_key')
    .all(clientId) as Array<{
    period_key: string
    period_start: string
    period_end: string
    due_date: string
    status: string
    received_on: string | null
    first_seen_at: string
    last_seen_at: string
    gone_since: string | null
  }>

const count = (table: string): number => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n

beforeEach(() => {
  db = createTestDb().db
  clientId = addClient(db, { name: 'Made Up Trading Ltd' })
  clock = Date.parse('2026-11-08T10:00:00.000Z')
  run = newRun()
})

describe('phase 1: staging a response', () => {
  it('keeps a response as a pending snapshot with its content hash and parser version', () => {
    const raw = body('obligations', [Q3])
    const r = stageResponse(db, fetched(OBLIGATIONS_PATH, raw, OPEN_Q), now())
    expect(r.outcome).toBe('pending')
    const [s] = snapshots()
    expect(s).toMatchObject({ id: r.snapshotId, endpoint: OBLIGATIONS_PATH, request_key: 'status=O', state: 'pending', parser_version: PARSER_VERSION, run_id: run })
    expect(s.content_hash).toBe(contentHash(raw))
    expect(s.content_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(count('vat_obligations')).toBe(0)
  })

  it('writes the query keys in order, without undefined values', () => {
    expect(requestKey({ to: '2026-11-08', status: 'F', from: '2025-11-09', skip: undefined })).toBe('from=2025-11-09&status=F&to=2026-11-08')
    expect(requestKey()).toBe('')
  })

  it('writes nothing for a response with the accepted snapshot’s content hash', () => {
    accept(pair([Q3], [Q1, Q2]))
    const before = snapshots()
    const obsBefore = obligations()
    const again = pair([Q3], [Q1, Q2])
    expect(again.map((r) => r.outcome)).toEqual(['unchanged', 'unchanged'])
    const r = accept(again)
    expect(r.accepted).toBe(0)
    expect(snapshots()).toEqual(before)
    expect(obligations()).toEqual(obsBefore)
  })

  it('rejects a malformed response (one obligation with no due date) and keeps the accepted one before it', () => {
    accept(pair([Q3], [Q1, Q2]))
    const broken = { ...Q3, due: undefined }
    const r = stageResponse(db, fetched(OBLIGATIONS_PATH, body('obligations', [broken]), OPEN_Q), tick())
    expect(r.outcome).toBe('rejected')
    if (r.outcome !== 'rejected') return
    expect(r.reason).toMatch(/could not be read/)
    const open = snapshots().filter((s) => s.request_key === 'status=O')
    expect(open.map((s) => s.state)).toEqual(['accepted', 'rejected'])
    expect(open[1].reject_reason).toBe(r.reason)
    // Accepting a rejected result changes nothing: HMRC's last good record stands.
    const before = obligations()
    expect(accept([r]).accepted).toBe(0)
    expect(obligations()).toEqual(before)
  })

  it('rejects a body that is not JSON, and a list that is not a list', () => {
    expect(stageResponse(db, fetched(OBLIGATIONS_PATH, '<html>', OPEN_Q), now()).outcome).toBe('rejected')
    expect(stageResponse(db, fetched(LIABILITIES_PATH, JSON.stringify({ liabilities: {} }), { from: '2026-01-01', to: '2026-11-08' }), now()).outcome).toBe('rejected')
    expect(snapshots().every((s) => s.state === 'rejected' && s.reject_reason)).toBe(true)
  })
})

describe('phase 2: accepting a client’s snapshots', () => {
  it('moves snapshots to accepted and upserts the obligations with first seen and last seen', () => {
    const first = pair([Q3], [Q1, Q2])
    const firstAt = new Date(clock).toISOString()
    const r = accept(first)
    expect(r).toMatchObject({ accepted: 2, superseded: 0, obligations: { added: 3, updated: 0, gone: 0 }, complete: WINDOW })
    expect(snapshots().map((s) => s.state)).toEqual(['accepted', 'accepted'])
    expect(obligations()).toEqual([
      { period_key: '26A1', period_start: Q1.start, period_end: Q1.end, due_date: Q1.due, status: 'fulfilled', received_on: Q1.received, first_seen_at: firstAt, last_seen_at: firstAt, gone_since: null },
      { period_key: '26A2', period_start: Q2.start, period_end: Q2.end, due_date: Q2.due, status: 'fulfilled', received_on: Q2.received, first_seen_at: firstAt, last_seen_at: firstAt, gone_since: null },
      { period_key: '26A3', period_start: Q3.start, period_end: Q3.end, due_date: Q3.due, status: 'open', received_on: null, first_seen_at: firstAt, last_seen_at: firstAt, gone_since: null }
    ])

    // HMRC moves Q3's due date and later shows it received: the row is updated in place, the old snapshot superseded.
    const moved = { ...Q3, due: '2026-12-07' }
    const second = pair([moved], [Q1, Q2])
    const secondAt = new Date(clock).toISOString()
    const r2 = accept(second)
    expect(r2).toMatchObject({ accepted: 1, superseded: 1, obligations: { added: 0, updated: 1, gone: 0 } })
    const q3 = obligations().find((o) => o.period_key === '26A3')
    expect(q3).toMatchObject({ due_date: '2026-12-07', first_seen_at: firstAt, last_seen_at: secondAt })
    const open = snapshots().filter((s) => s.request_key === 'status=O')
    expect(open.map((s) => s.state)).toEqual(['superseded', 'accepted'])
  })

  it('never deletes an obligation: one HMRC no longer lists after a complete, accepted pair gets gone_since, and loses it when it comes back', () => {
    accept(pair([Q3], [Q1, Q2]))
    const r = accept(pair([Q3], [Q1]))
    expect(r.obligations.gone).toBe(1)
    expect(count('vat_obligations')).toBe(3)
    const q2 = obligations().find((o) => o.period_key === '26A2')
    expect(q2?.gone_since).not.toBeNull()
    expect(obligations().filter((o) => o.gone_since !== null)).toHaveLength(1)

    const back = accept(pair([Q3], [Q1, Q2]))
    expect(back.obligations.back).toBe(1)
    expect(obligations().every((o) => o.gone_since === null)).toBe(true)
  })

  it('marks nothing gone that lies outside the window fetched in full', () => {
    const old = { periodKey: '25A1', start: '2025-01-01', end: '2025-03-31', due: '2025-05-07', status: 'F', received: '2025-04-02' }
    accept(pair([Q3], [old, Q1, Q2]))
    accept(pair([Q3], [Q1, Q2]))
    expect(obligations().find((o) => o.period_key === '25A1')?.gone_since).toBeNull()
  })

  it('uses only a complete pair from one look: a missing or rejected half means no removals', () => {
    accept(pair([Q3], [Q1, Q2]))
    // Only the window came back (the open read failed): Q3 is not listed, but nothing is removed.
    const onlyWindow = [stageResponse(db, fetched(OBLIGATIONS_PATH, body('obligations', [Q1]), WINDOW_Q, WINDOW), tick())]
    const r = accept(onlyWindow)
    expect(r.complete).toBeNull()
    expect(r.obligations.gone).toBe(0)
    expect(obligations().every((o) => o.gone_since === null)).toBe(true)

    // The open half came back malformed: still no removals.
    const at = tick()
    const halfBroken = [
      stageResponse(db, fetched(OBLIGATIONS_PATH, body('obligations', [{ ...Q3, status: 'X' }]), OPEN_Q), at),
      stageResponse(db, fetched(OBLIGATIONS_PATH, body('obligations', []), WINDOW_Q, WINDOW), at)
    ]
    expect(halfBroken[0].outcome).toBe('rejected')
    const r2 = accept(halfBroken)
    expect(r2.complete).toBeNull()
    expect(obligations().every((o) => o.gone_since === null)).toBe(true)
  })

  it('stores a 0000 obligation like any other', () => {
    accept(pair([Q3, OUTSIDE], [Q1, Q2]))
    expect(obligations().find((o) => o.period_key === '0000')).toMatchObject({ period_start: OUTSIDE.start, period_end: OUTSIDE.end, due_date: OUTSIDE.due, status: 'open' })
  })

  it('puts the period key only in vat_obligations.period_key: never in a result or another table', () => {
    const results = pair([Q3], [Q1, Q2])
    const r = accept(results)
    const keys = ['26A1', '26A2', '26A3']
    for (const k of keys) {
      expect(JSON.stringify(results)).not.toContain(k)
      expect(JSON.stringify(r)).not.toContain(k)
    }
    const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('vat_obligations', 'hmrc_snapshots')`).all() as Array<{ name: string }>).map((t) => t.name)
    for (const t of tables) {
      const rows = JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())
      for (const k of keys) expect(rows, t).not.toContain(`"${k}"`)
    }
    expect(obligations().map((o) => o.period_key)).toEqual(keys)
  })

  it('upserts liabilities, payments, penalties and customer information, and a liabilities failure never blocks obligations', () => {
    const at = tick()
    const range = { from: '2025-11-09', to: '2026-11-08' }
    const liab = { taxPeriod: { from: Q2.start, to: Q2.end }, type: 'VAT Return Debit Charge', originalAmount: 1234.56, outstandingAmount: 1234.56, due: Q2.due }
    const results = [
      ...pair([Q3], [Q1, Q2]),
      stageResponse(db, fetched(LIABILITIES_PATH, body('liabilities', [{ ...liab, type: undefined }]), range, range), at),
      stageResponse(db, fetched(PAYMENTS_PATH, body('payments', [{ amount: 1234.56, received: '2026-08-01' }]), range, range), at),
      stageResponse(db, fetched(PENALTIES_PATH, JSON.stringify({ lateSubmissionPenalty: { summary: { activePenaltyPoints: 1, regimeThreshold: 4 } }, totalisations: {} })), at),
      stageResponse(db, fetched(INFORMATION_PATH, JSON.stringify({ approvedInformation: { customerDetails: { effectiveRegistrationDate: '2019-04-01' } } })), at)
    ]
    expect(results[2].outcome).toBe('rejected')
    const r = accept(results)
    expect(r.obligations.added).toBe(3)
    expect(r).toMatchObject({ penalties: true, info: true, payments: { added: 1 }, liabilities: { added: 0 } })
    expect(count('vat_liabilities')).toBe(0)
    expect(db.prepare('SELECT amount_pence, received_on FROM vat_payments').all()).toEqual([{ amount_pence: 123456, received_on: '2026-08-01' }])
    expect(db.prepare('SELECT active_points, threshold FROM vat_penalties').get()).toEqual({ active_points: 1, threshold: 4 })
    // HMRC's customer information has no name (OD-78, P8.62i), so the look stores none.
    expect(db.prepare('SELECT business_name, effective_registration_date FROM vat_customer_info').get()).toEqual({ business_name: null, effective_registration_date: '2019-04-01' })

    // The liabilities come back readable: inserted once, then matched (never a second row), the outstanding amount updated.
    const l1 = stageResponse(db, fetched(LIABILITIES_PATH, body('liabilities', [liab]), range, range), tick())
    expect(accept([l1]).liabilities).toEqual({ added: 1, updated: 0 })
    const l2 = stageResponse(db, fetched(LIABILITIES_PATH, body('liabilities', [{ ...liab, outstandingAmount: 0 }]), range, range), tick())
    expect(accept([l2]).liabilities).toEqual({ added: 0, updated: 1 })
    expect(db.prepare('SELECT original_pence, outstanding_pence FROM vat_liabilities').all()).toEqual([{ original_pence: 123456, outstanding_pence: 0 }])
  })

  it('passes over another client’s results', () => {
    const other = addClient(db, { name: 'Someone Else Ltd' })
    const r = stageResponse(db, { ...fetched(OBLIGATIONS_PATH, body('obligations', [Q3]), OPEN_Q), clientId: other }, now())
    expect(accept([r]).accepted).toBe(0)
    expect(snapshots()[0].state).toBe('pending')
  })

  it('accepts a held snapshot once a partner accepts it', () => {
    const results = pair([Q3], [Q1, Q2])
    expect(holdSnapshots(db, results.map((r) => r.snapshotId), tick())).toBe(2)
    expect(snapshots().map((s) => s.state)).toEqual(['held', 'held'])
    expect(count('vat_obligations')).toBe(0)
    expect(accept(results).accepted).toBe(2)
    expect(snapshots().map((s) => s.state)).toEqual(['accepted', 'accepted'])
    expect(count('vat_obligations')).toBe(3)
  })
})

describe('an older held answer never replaces a newer accepted one', () => {
  it('supersedes the held look once a fresher one is accepted, and keeps the newer answer', () => {
    // A look the breaker holds: Q2 has gone from the window.
    const held = pair([Q3], [Q1])
    holdSnapshots(db, held.map((r) => r.snapshotId), tick())
    // A fresher look is accepted: Q1 and Q2 both listed, Q3 open.
    const fresher = pair([Q3], [Q1, Q2])
    expect(accept(fresher).accepted).toBe(2)
    expect(snapshots().map((s) => s.state)).toEqual(['superseded', 'superseded', 'accepted', 'accepted'])
    // A partner accepts the held changes: nothing stale is accepted, nothing is marked gone.
    const r = accept(held.map((h) => ({ ...h, outcome: 'pending' as const })))
    expect(r.accepted).toBe(0)
    expect(r.obligations.gone).toBe(0)
    expect(snapshots().map((s) => s.state)).toEqual(['superseded', 'superseded', 'accepted', 'accepted'])
    expect(obligations().map((o) => [o.period_key, o.gone_since])).toEqual([
      ['26A1', null],
      ['26A2', null],
      ['26A3', null]
    ])
  })

  it('passes over a held snapshot older than the slot’s accepted one even when it is still held', () => {
    const held = pair([Q3], [Q1])
    holdSnapshots(db, held.map((r) => r.snapshotId), tick())
    accept(pair([Q3], [Q1, Q2]))
    // As if the older look had been left held (a copy restored from before this fix).
    db.prepare(`UPDATE hmrc_snapshots SET state = 'held' WHERE id IN (?, ?)`).run(held[0].snapshotId, held[1].snapshotId)
    const r = accept(held)
    expect(r.accepted).toBe(0)
    expect(r.obligations.gone).toBe(0)
    expect(obligations().every((o) => o.gone_since === null)).toBe(true)
    expect(snapshots().slice(0, 2).map((s) => s.state)).toEqual(['superseded', 'superseded'])
  })
})

describe('a parser upgrade, the start and retention', () => {
  it('parses stored bodies again after a parser upgrade, without calling HMRC', () => {
    accept(pair([Q3], [Q1, Q2], { parserVersion: 'vat-1.0/0' }))
    // What the older parser had made of Q3 (a wrong due date), to show the stored body is read again.
    db.prepare(`UPDATE vat_obligations SET due_date = '2026-11-01' WHERE period_key = '26A3'`).run()
    const r = reparseStored(db, 'sandbox')
    expect(r).toEqual({ reparsed: 2, refused: [] })
    expect(obligations().find((o) => o.period_key === '26A3')?.due_date).toBe(Q3.due)
    expect(snapshots().every((s) => s.parser_version === PARSER_VERSION)).toBe(true)
    // Nothing more to do on a second call.
    expect(reparseStored(db, 'sandbox')).toEqual({ reparsed: 0, refused: [] })
  })

  it('discards at the next start the pending snapshots a look left unfinished', () => {
    const left = pair([Q3], [Q1, Q2])
    db.prepare(`UPDATE hmrc_sync_runs SET outcome = 'interrupted', finished_at = heartbeat_at WHERE id = ?`).run(run)
    run = newRun()
    const live = stageResponse(db, fetched(PENALTIES_PATH, '{}'), now())
    expect(discardUnfinished(db)).toBe(2)
    expect(snapshots().map((s) => s.id)).toEqual([live.snapshotId])
    expect(left.every((r) => !snapshots().some((s) => s.id === r.snapshotId))).toBe(true)
  })

  it('keeps the latest accepted, the latest held and the two before them', () => {
    const open = (due: string) => stageResponse(db, fetched(OBLIGATIONS_PATH, body('obligations', [{ ...Q3, due }]), OPEN_Q), tick())
    const ids: number[] = []
    for (const due of ['2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11']) {
      const r = open(due)
      ids.push(r.snapshotId)
      accept([r])
    }
    // A held look fetched after the one accepted last stays held (an older one would be superseded, P8.63f).
    const last = open('2026-11-12')
    const held = open('2026-11-13')
    holdSnapshots(db, [held.snapshotId], tick())
    // The accept prunes: the latest accepted, the latest held, and the two before them (the 5th and the 4th).
    accept([last])
    const kept = snapshots().map((s) => ({ id: s.id, state: s.state }))
    expect(kept).toEqual([
      { id: ids[3], state: 'superseded' },
      { id: ids[4], state: 'superseded' },
      { id: last.snapshotId, state: 'accepted' },
      { id: held.snapshotId, state: 'held' }
    ])
  })
})
