/**
 * HMRC shadow mode, its sign-off and the held changes (P8.63; 07 §29.4,
 * §27.1 the circuit breaker, §29.11; OD-42). HMRC is a fake fetch answering
 * with fixtures in the shape of VAT (MTD) 1.0's answers, every identifier
 * made up; the ledger for the sign-off is written as the service leaves
 * it. Nothing reaches HMRC.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { raiseIssue } from '@main/access/issues'
import { clearAllReauth, grantReauth, type ReauthContext } from '@main/auth/reauth'
import { setSetting } from '@main/db/settings'
import { confirmHmrcIdentity, FACT_KEYS, registerHmrcDeadlineFacts, vatFingerprint } from '@main/integrations/hmrc'
import { INFORMATION_PATH, LIABILITIES_PATH, OBLIGATIONS_PATH, PAYMENTS_PATH, PENALTIES_PATH } from '@main/integrations/hmrc/apis/vat'
import { saveConnection } from '@main/integrations/hmrc/connections'
import { closeRun, noSteps, noTotals, openRun, writeClientResult, type DiffEntry } from '@main/integrations/hmrc/sync/ledger'
import { notifySyncRun } from '@main/integrations/hmrc/notices'
import { runLook, shadowPlan, type SyncDeps, type SyncRequest, type SyncResponse } from '@main/integrations/hmrc/sync/service'
import {
  SHADOW_MIN_DAYS,
  SHADOW_MIN_RUNS,
  acceptHeld,
  heldChanges,
  markExplained,
  rejectHeld,
  rejectedChanges,
  shadowDiff,
  shadowLedger,
  signOffShadow,
  signOffs
} from '@main/integrations/hmrc/sync/shadow'
import { clearDeadlineFactSources, heldIssueKey } from '@main/records/compliance'
import { NOW, manager, partner, practice, staff, type Practice } from '../../compliance/helpers'
import { feedBasis as savedFeedBasis } from '@main/integrations/hmrc/sync/facts'
import { currentEnvironment as savedFeedEnvironment } from '@main/integrations/hmrc/settings'

const VRN_A = '100000001'
const VRN_B = '200000002'
const COMPANY = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', vatStagger: '1', assignedToId: staff.id }
const DAY = 86_400_000

/** HMRC's 2026 for a stagger-1 client: Q2 received, Q3 and Q4 outstanding. */
const OPEN = [
  { periodKey: '26A3', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', status: 'O' },
  { periodKey: '26A4', start: '2026-10-01', end: '2026-12-31', due: '2027-02-07', status: 'O' }
]
const FULFILLED = [{ periodKey: '26A2', start: '2026-04-01', end: '2026-06-30', due: '2026-08-07', status: 'F', received: '2026-08-05' }]

function answer(r: SyncRequest): SyncResponse {
  switch (r.endpoint) {
    case OBLIGATIONS_PATH:
      return { body: JSON.stringify({ obligations: r.query.status === 'O' ? OPEN : [...FULFILLED, ...OPEN] }) }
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

const DIFF: DiffEntry = { kind: 'vat_return', periodEnd: '2026-06-30', change: 'closed', dueBefore: '2026-08-07', dueAfter: '2026-08-07', statusBefore: 'open', statusAfter: 'filed' }

describe('HMRC shadow mode, the sign-off and held changes (P8.63)', () => {
  let p: Practice
  let alder: number
  let connectionId: number
  let clock: number
  const session = 'shadow-session'
  const ctx: ReauthContext = { session: { id: session }, now: () => new Date(clock) }
  const now = (): Date => new Date(clock)

  const deps = (over: Partial<SyncDeps> = {}): SyncDeps => ({
    db: p.db,
    environment: 'production',
    fetch: async (r) => answer(r),
    now,
    sleep: async (ms) => void (clock += ms),
    every: () => ({ stop: () => undefined }),
    pcName: 'PC-1',
    appVersion: '1.0.0',
    ...over
  })

  /** A VAT client authorised under the connection, its identity confirmed by a partner. */
  const vatClient = async (name: string, vrn: string, companyNumber: string): Promise<number> => {
    const id = await p.client(name, { ...COMPANY, companyNumber, vatNumber: `GB ${vrn}` }, ['vat'])
    const at = now().toISOString()
    p.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at)
         VALUES ('production', ?, 'MTD-VAT', ?, ?, 'ok', ?, ?, ?)`
      )
      .run(id, connectionId, vatFingerprint(vrn), at, at, at)
    confirmHmrcIdentity(p.db, partner, { environment: 'production', clientId: id, now: now() })
    return id
  }

  const hmrcRows = (clientId: number): string[] =>
    (p.db.prepare(`SELECT period_end FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND rule GLOB 'vat.hmrc@*' ORDER BY period_end`).all(clientId) as Array<{ period_end: string }>).map(
      (r) => r.period_end
    )
  const vatDeadlines = (clientId: number): unknown[] =>
    p.db.prepare(`SELECT id, period_end, due_date, status, rule FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end`).all(clientId)
  const snapshotStates = (clientId: number): Record<string, number> =>
    Object.fromEntries(
      (p.db.prepare('SELECT state, count(*) AS n FROM hmrc_snapshots WHERE client_id = ? GROUP BY state').all(clientId) as Array<{ state: string; n: number }>).map((r) => [r.state, r.n])
    )
  const obligations = (clientId: number): number => (p.db.prepare('SELECT count(*) AS n FROM vat_obligations WHERE client_id = ?').get(clientId) as { n: number }).n

  /** One finished look that left a shadow result for each client, started `daysAgo` days before now. */
  const shadowLook = (daysAgo: number, clientIds: number[], diff: DiffEntry[] = []): number => {
    const run = openRun(p.db, { environment: 'production', trigger: 'daily', pcName: 'PC-1', appVersion: '1.0.0', now: new Date(clock - daysAgo * DAY) })!
    for (const clientId of clientIds) {
      writeClientResult(p.db, { runId: run.runId, environment: 'production', clientId, service: 'MTD-VAT', outcome: 'shadow', calls: 2, obligationsSeen: 3, counts: noSteps(), diff })
    }
    closeRun(p.db, run.runId, { outcome: 'completed', totals: { ...noTotals(), clientsDue: clientIds.length, clientsDone: clientIds.length } }, new Date(clock - daysAgo * DAY + 60_000))
    return run.runId
  }
  /** `runs` shadow looks, one a day, the first `days` days ago. */
  const shadowLooks = (runs: number, days: number, clientIds: number[], diff: DiffEntry[] = []): number[] => {
    const ids: number[] = []
    for (let k = 0; k < runs; k++) ids.push(shadowLook(days - (k * days) / Math.max(1, runs - 1), clientIds, diff))
    return ids
  }

  beforeEach(async () => {
    clock = NOW.getTime()
    p = practice()
    registerHmrcDeadlineFacts({ packaged: true })
    setSetting(p.db, 'hmrc', 'environment', 'production')
    connectionId = saveConnection(p.db, { environment: 'production', arn: 'XARN1234567', scopes: ['read:vat'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id
    alder = await vatClient('Alder Bakeries Ltd', VRN_A, '01234567')
  })
  afterEach(() => {
    clearDeadlineFactSources()
    clearAllReauth()
  })

  describe('a look while the feed is off', () => {
    it('stores HMRC’s answers, applies nothing of HMRC’s to the deadlines, and keeps the difference as a shadow result', async () => {
      const before = vatDeadlines(alder)
      const r = await runLook(deps(), { trigger: 'startup', firstLook: true })
      expect(r.outcome).toBe('completed')
      expect(snapshotStates(alder)).toEqual({ accepted: 6 })
      expect(obligations(alder)).toBe(3)
      expect(hmrcRows(alder)).toEqual([])
      expect(vatDeadlines(alder)).toEqual(before)
      const res = p.db.prepare('SELECT outcome, diff FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ?').get(r.runId, alder) as { outcome: string; diff: string }
      expect(res.outcome).toBe('shadow')
      const diff = JSON.parse(res.diff) as DiffEntry[]
      expect(diff.length).toBeGreaterThan(0)
      expect(res.diff).not.toMatch(/26A/)
      // What the screen shows: the same differences, none explained yet.
      const shown = shadowDiff(p.db, manager)
      expect(shown).toHaveLength(1)
      expect(shown[0]).toMatchObject({ clientId: alder, runId: r.runId })
      expect(shown[0].diff.every((e) => e.explained === undefined)).toBe(true)
      expect(() => shadowDiff(p.db, staff)).toThrow(/manager or a partner/)
    })

    it('counts every step HMRC would take as a difference, and matches what the feed then applies', async () => {
      const r0 = await runLook(deps(), { trigger: 'startup', firstLook: true })
      const shadow = JSON.parse((p.db.prepare('SELECT diff FROM hmrc_sync_client_results WHERE run_id = ?').get(r0.runId) as { diff: string }).diff) as DiffEntry[]
      // The same plan, measured again without writing anything.
      expect(shadowPlan(p.db, 'production', alder, now())).toEqual(shadow)
      expect(hmrcRows(alder)).toEqual([])
      // With the feed on, the look applies exactly those steps.
      setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, 'all')
      setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(p.db, savedFeedEnvironment(p.db)))
      clock += 5 * 3_600_000
      const r1 = await runLook(deps(), { trigger: 'daily' })
      const applied = p.db.prepare('SELECT outcome, diff FROM hmrc_sync_client_results WHERE run_id = ?').get(r1.runId) as { outcome: string; diff: string }
      expect(applied.outcome).toBe('applied')
      expect(JSON.parse(applied.diff)).toEqual(shadow)
      expect(hmrcRows(alder).length).toBeGreaterThan(0)
    })

    it('leaves a client HMRC would not feed (its identity unconfirmed) recorded as before', async () => {
      const birch = await p.client('Birch Joinery Ltd', { ...COMPANY, companyNumber: '07654321', vatNumber: `GB ${VRN_B}` }, ['vat'])
      const at = now().toISOString()
      p.db
        .prepare(
          `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('production', ?, 'MTD-VAT', ?, ?, 'ok', ?, ?, ?)`
        )
        .run(birch, connectionId, vatFingerprint(VRN_B), at, at, at)
      expect(shadowPlan(p.db, 'production', birch, now())).toBeNull()
      const r = await runLook(deps(), { trigger: 'startup', firstLook: true })
      const outcomes = p.db.prepare('SELECT client_id AS id, outcome FROM hmrc_sync_client_results WHERE run_id = ? ORDER BY client_id').all(r.runId)
      expect(outcomes).toEqual([
        { id: alder, outcome: 'shadow' },
        { id: birch, outcome: 'applied' }
      ])
    })
  })

  describe('explaining a difference', () => {
    it('is a partner’s, with the password just entered, kept on the entry and audited', async () => {
      shadowLook(1, [alder], [DIFF, { ...DIFF, periodEnd: '2026-09-30', change: 'moved', dueAfter: '2026-11-09', statusAfter: 'open' }])
      const [result] = shadowDiff(p.db, partner)
      const input = { resultId: result.resultId, entries: [0], note: 'Filed on paper in August', now: now() }
      expect(() => markExplained(p.db, manager, ctx, input)).toThrow(/Only a partner/)
      expect(() => markExplained(p.db, partner, ctx, input)).toThrow(/enter your password again/)
      grantReauth(session, now())
      expect(markExplained(p.db, partner, ctx, input)).toEqual({ explained: 1 })
      expect(markExplained(p.db, partner, ctx, input)).toEqual({ explained: 0 })
      const [after] = shadowDiff(p.db, manager)
      expect(after.diff[0].explained).toEqual({ by: partner.id, byName: partner.name, at: now().toISOString(), note: 'Filed on paper in August' })
      expect(after.diff[1].explained).toBeUndefined()
      expect(shadowDiff(p.db, manager, { unexplainedOnly: true })).toHaveLength(1)
      expect(p.audit('hmrc.shadowExplained')).toEqual([expect.objectContaining({ actor_name: partner.name, client_id: alder })])
      expect(() => markExplained(p.db, partner, ctx, { ...input, entries: [5] })).toThrow(/not in this result/)
      // The rest at once.
      expect(markExplained(p.db, partner, ctx, { resultId: result.resultId, now: now() })).toEqual({ explained: 1 })
      expect(shadowDiff(p.db, manager, { unexplainedOnly: true })).toEqual([])
    })
  })

  describe('the sign-off', () => {
    beforeEach(() => grantReauth(session, now()))

    it('is refused before 14 days of shadow looks', () => {
      shadowLooks(SHADOW_MIN_RUNS + 2, SHADOW_MIN_DAYS - 1, [alder])
      expect(() => signOffShadow(p.db, partner, ctx, { scope: 'pilot', clientIds: [alder], now: now() })).toThrow(/13 days of shadow looks of the 14 needed/)
      expect(signOffs(p.db)).toEqual([])
    })

    it('is refused before 10 shadow looks', () => {
      shadowLooks(SHADOW_MIN_RUNS - 1, SHADOW_MIN_DAYS + 5, [alder])
      expect(() => signOffShadow(p.db, partner, ctx, { scope: 'pilot', clientIds: [alder], now: now() })).toThrow(/9 shadow looks of the 10 needed/)
    })

    it('is refused with one difference not explained, and allowed once it is; recorded with who, when and the run ids', () => {
      const runIds = shadowLooks(SHADOW_MIN_RUNS, SHADOW_MIN_DAYS, [alder])
      shadowLook(0, [alder], [DIFF])
      expect(shadowLedger(p.db, 'production', [alder], now())[0]).toMatchObject({ days: SHADOW_MIN_DAYS, differences: 1, unexplained: 1, ready: false })
      expect(() => signOffShadow(p.db, partner, ctx, { scope: 'pilot', clientIds: [alder], now: now() })).toThrow(/1 difference not explained/)

      const unexplained = shadowDiff(p.db, partner, { unexplainedOnly: true })
      for (const r of unexplained) markExplained(p.db, partner, ctx, { resultId: r.resultId, now: now() })
      const s = signOffShadow(p.db, partner, ctx, { scope: 'pilot', clientIds: [alder], now: now() })
      const all = [...runIds, unexplained[0].runId].sort((a, b) => a - b)
      expect(s).toMatchObject({ environment: 'production', scope: 'pilot', clientIds: [alder], runIds: all, by: partner.id, at: now().toISOString() })
      expect(signOffs(p.db, 'production')).toEqual([s])
      const [entry] = p.audit('hmrc.shadowSignOff')
      expect(entry.actor_name).toBe(partner.name)
      expect(entry.after).toEqual({ environment: 'production', scope: 'pilot', clientIds: [alder], runIds: all })
    })

    it('needs every client concerned to pass: `all` takes each fed client, and one short refuses it', async () => {
      const birch = await vatClient('Birch Joinery Ltd', VRN_B, '07654321')
      shadowLooks(SHADOW_MIN_RUNS, SHADOW_MIN_DAYS + 1, [alder])
      shadowLooks(3, 2, [birch])
      expect(() => signOffShadow(p.db, partner, ctx, { scope: 'all', now: now() })).toThrow(/1 client falls short. Birch Joinery Ltd/)
      expect(signOffShadow(p.db, partner, ctx, { scope: 'pilot', clientIds: [alder], now: now() }).clientIds).toEqual([alder])
      expect(() => signOffShadow(p.db, partner, ctx, { scope: 'pilot', clientIds: [], now: now() })).toThrow(/Choose the pilot clients/)
    })

    it('counts only the looks of the rules and parser in use now, and is a partner’s with the password just entered', () => {
      shadowLooks(SHADOW_MIN_RUNS, SHADOW_MIN_DAYS, [alder])
      p.db.prepare(`UPDATE hmrc_sync_runs SET parser_version = 'vat-0.9/1'`).run()
      expect(shadowLedger(p.db, 'production', [alder], now())[0]).toMatchObject({ runIds: [], ready: false })
      p.db.prepare(`UPDATE hmrc_sync_runs SET parser_version = 'vat-1.0/1'`).run()
      expect(() => signOffShadow(p.db, manager, ctx, { scope: 'pilot', clientIds: [alder], now: now() })).toThrow(/Only a partner/)
      clearAllReauth()
      expect(() => signOffShadow(p.db, partner, ctx, { scope: 'pilot', clientIds: [alder], now: now() })).toThrow(/enter your password again/)
    })
  })

  describe('held changes', () => {
    /** A look the run breaker holds: the client's answers wait, held. */
    const heldLook = async (): Promise<number> => {
      setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, 'all')
      setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(p.db, savedFeedEnvironment(p.db)))
      const r = await runLook(deps({ measure: () => ({ destructive: 101, openSynced: 0, counts: noSteps(), diff: [DIFF] }) }), { trigger: 'startup', firstLook: true })
      expect(r.outcome).toBe('held')
      return r.runId!
    }

    it('managers see them read only; a partner’s acceptance applies them', async () => {
      const before = vatDeadlines(alder)
      const runId = await heldLook()
      expect(snapshotStates(alder)).toEqual({ held: 6 })
      expect(vatDeadlines(alder)).toEqual(before)
      expect(heldChanges(p.db, manager)).toEqual([{ clientId: alder, clientName: 'Alder Bakeries Ltd', snapshots: 6, runIds: [runId], diff: [DIFF], steps: [] }])
      expect(() => heldChanges(p.db, staff)).toThrow(/manager or a partner/)
      expect(() => acceptHeld(p.db, manager, ctx, { clientId: alder, now: now() })).toThrow(/Only a partner/)
      expect(() => acceptHeld(p.db, partner, ctx, { clientId: alder, now: now() })).toThrow(/enter your password again/)

      grantReauth(session, now())
      expect(acceptHeld(p.db, partner, ctx, { clientId: alder, now: now() })).toEqual({ snapshots: 6, steps: 0 })
      expect(snapshotStates(alder)).toEqual({ accepted: 6 })
      expect(obligations(alder)).toBe(3)
      expect(hmrcRows(alder).length).toBeGreaterThan(0)
      expect(heldChanges(p.db, manager)).toEqual([])
      expect(p.audit('hmrc.acceptHeld')).toEqual([expect.objectContaining({ actor_name: partner.name, client_id: alder })])
      expect(() => acceptHeld(p.db, partner, ctx, { clientId: alder, now: now() })).toThrow(/Nothing is held/)
    })

    it('a partner’s rejection applies nothing', async () => {
      const before = vatDeadlines(alder)
      await heldLook()
      grantReauth(session, now())
      expect(() => rejectHeld(p.db, manager, ctx, { clientId: alder, now: now() })).toThrow(/Only a partner/)
      expect(rejectHeld(p.db, partner, ctx, { clientId: alder, note: 'Wrong VAT number', now: now() })).toEqual({ snapshots: 6, steps: 0 })
      expect(snapshotStates(alder)).toEqual({ rejected: 6 })
      expect(obligations(alder)).toBe(0)
      expect(hmrcRows(alder)).toEqual([])
      expect(vatDeadlines(alder)).toEqual(before)
      expect(heldChanges(p.db, manager)).toEqual([])
      expect(p.audit('hmrc.rejectHeld')[0].summary).toMatch(/: Wrong VAT number$/)
    })

    describe('an answer a partner rejected (OD-71)', () => {
      const HELD = { destructive: 101, openSynced: 0, counts: noSteps(), diff: [DIFF] }
      const snapshots = (clientId: number): number => (p.db.prepare('SELECT count(*) AS n FROM hmrc_snapshots WHERE client_id = ?').get(clientId) as { n: number }).n
      const lastResult = (runId: number): unknown => p.db.prepare('SELECT outcome, held FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ?').get(runId, alder)
      const heldNotices = (): number => (p.db.prepare(`SELECT count(*) AS n FROM notifications WHERE kind = 'hmrc.changesHeld'`).get() as { n: number }).n
      /** The first look is held and a partner rejects it. */
      const rejected = async (): Promise<void> => {
        await heldLook()
        grantReauth(session, now())
        rejectHeld(p.db, partner, ctx, { clientId: alder, note: 'Wrong VAT number', now: now() })
        expect(snapshotStates(alder)).toEqual({ rejected: 6 })
      }

      it('is not staged, held or told to the partners again while HMRC says the same', async () => {
        await rejected()
        const before = vatDeadlines(alder)
        const notices = heldNotices()
        // The next day's look: the window has moved a day, HMRC's answers are the same.
        clock += DAY
        // The run breaker would hold anything staged; nothing is.
        const r = await runLook(deps({ measure: (db, environment, clientId, results) => (results.some((x) => x.outcome === 'pending') ? HELD : { destructive: 0, openSynced: 0, counts: noSteps(), diff: [] }) }), {
          trigger: 'startup',
          firstLook: true
        })
        expect(r.outcome).toBe('completed')
        expect(snapshotStates(alder)).toEqual({ rejected: 6 })
        expect(snapshots(alder)).toBe(6)
        expect(lastResult(r.runId!)).toEqual({ outcome: 'unchanged', held: 0 })
        expect(notifySyncRun(p.db, r.runId!, now()).held).toBe(0)
        expect(heldNotices()).toBe(notices)
        expect(heldChanges(p.db, manager)).toEqual([])
        expect(obligations(alder)).toBe(0)
        expect(vatDeadlines(alder)).toEqual(before)
      })

      it('is asked again when HMRC’s answer changes, and only for the answer that changed', async () => {
        await rejected()
        clock += DAY
        const moved = OPEN.map((o) => (o.periodKey === '26A4' ? { ...o, due: '2027-02-14' } : o))
        const fetch: SyncDeps['fetch'] = async (q) => (q.endpoint === OBLIGATIONS_PATH && q.query.status === 'O' ? { body: JSON.stringify({ obligations: moved }) } : answer(q))
        const r = await runLook(deps({ fetch, measure: () => HELD }), { trigger: 'startup', firstLook: true })
        expect(r.outcome).toBe('held')
        expect(snapshotStates(alder)).toEqual({ rejected: 6, held: 1 })
        expect(heldChanges(p.db, manager)).toEqual([expect.objectContaining({ clientId: alder, snapshots: 1, runIds: [r.runId!] })])

        // The answer rejected first is no longer the last one decided for its request: HMRC saying it again is a new answer.
        grantReauth(session, now())
        rejectHeld(p.db, partner, ctx, { clientId: alder, now: now() })
        clock += DAY
        const back = await runLook(deps({ measure: () => HELD }), { trigger: 'startup', firstLook: true })
        expect(back.outcome).toBe('held')
        expect(heldChanges(p.db, manager)).toEqual([expect.objectContaining({ clientId: alder, snapshots: 1, runIds: [back.runId!] })])
      })

      it('is asked again when the client’s record changes', async () => {
        await rejected()
        clock += DAY
        p.db.prepare(`UPDATE clients SET vat_stagger = '2' WHERE id = ?`).run(alder)
        const r = await runLook(deps({ measure: () => HELD }), { trigger: 'startup', firstLook: true })
        expect(r.outcome).toBe('held')
        // The obligations pair is asked at every look; both answers are staged and held again.
        expect(snapshotStates(alder)).toEqual({ rejected: 6, held: 2 })
      })

      it('is listed with the held changes, who rejected it, when and why, until HMRC’s answer or the record changes (P8.63p)', async () => {
        await rejected()
        const at = now().toISOString()
        const listed = { clientId: alder, clientName: 'Alder Bakeries Ltd', at, byName: partner.name, note: 'Wrong VAT number', snapshots: 6, steps: [] }
        expect(rejectedChanges(p.db, manager)).toEqual([listed])
        expect(() => rejectedChanges(p.db, staff)).toThrow(/manager or a partner/)

        // The same answers the next day: nothing is staged, and the rejection stands as it was.
        clock += DAY
        await runLook(deps({ measure: () => ({ destructive: 0, openSynced: 0, counts: noSteps(), diff: [] }) }), { trigger: 'startup', firstLook: true })
        expect(rejectedChanges(p.db, manager)).toEqual([listed])

        // HMRC changes one answer: it is held as new, and its rejection is no longer in force; the other five stand.
        clock += DAY
        const moved = OPEN.map((o) => (o.periodKey === '26A4' ? { ...o, due: '2027-02-14' } : o))
        const fetch: SyncDeps['fetch'] = async (q) => (q.endpoint === OBLIGATIONS_PATH && q.query.status === 'O' ? { body: JSON.stringify({ obligations: moved }) } : answer(q))
        await runLook(deps({ fetch, measure: () => HELD }), { trigger: 'startup', firstLook: true })
        expect(snapshotStates(alder)).toEqual({ rejected: 6, held: 1 })
        expect(rejectedChanges(p.db, manager)).toEqual([{ ...listed, snapshots: 5 }])

        // The record changes: every answer is asked again, so nothing rejected is in force.
        p.db.prepare(`UPDATE clients SET vat_stagger = '2' WHERE id = ?`).run(alder)
        expect(rejectedChanges(p.db, manager)).toEqual([])
      })

      it('a body the parser refused is not listed as a rejection', async () => {
        const fetch: SyncDeps['fetch'] = async (q) => (q.endpoint === OBLIGATIONS_PATH && q.query.status === 'O' ? { body: 'not json' } : answer(q))
        await runLook(deps({ fetch }), { trigger: 'startup', firstLook: true })
        expect(snapshotStates(alder).rejected).toBe(1)
        expect(rejectedChanges(p.db, manager)).toEqual([])
      })

      it('a body the parser refused is not taken for a partner’s rejection', async () => {
        const fetch: SyncDeps['fetch'] = async (q) => (q.endpoint === OBLIGATIONS_PATH && q.query.status === 'O' ? { body: 'not json' } : answer(q))
        await runLook(deps({ fetch }), { trigger: 'startup', firstLook: true })
        expect(snapshotStates(alder).rejected).toBe(1)
        clock += DAY
        await runLook(deps({ fetch }), { trigger: 'startup', firstLook: true })
        // Refused again, and kept again: the parser's refusal is tried at every look.
        expect(snapshotStates(alder).rejected).toBe(2)
      })
    })

    it('takes in the deadline changes the per-client breaker held, and a rejection drops them without touching the deadline', () => {
      const [row] = vatDeadlines(alder) as Array<{ id: number }>
      raiseIssue(p.db, {
        dedupeKey: heldIssueKey(alder, row.id),
        source: 'hmrc',
        kind: 'hmrc_change_held',
        title: 'A change to this deadline is held for a partner to accept or reject.',
        detail: 'VAT return: remove it.',
        clientId: alder,
        entity: 'deadline',
        entityId: row.id
      })
      expect(heldChanges(p.db, manager)).toEqual([expect.objectContaining({ clientId: alder, snapshots: 0, steps: [{ deadlineId: row.id, detail: 'VAT return: remove it.' }] })])
      const before = vatDeadlines(alder)
      grantReauth(session, now())
      expect(rejectHeld(p.db, partner, ctx, { clientId: alder, now: now() })).toEqual({ snapshots: 0, steps: 1 })
      expect(vatDeadlines(alder)).toEqual(before)
      expect(heldChanges(p.db, manager)).toEqual([])
      // A change held before its content was kept is not remembered, so no rejection is listed for it.
      expect(rejectedChanges(p.db, manager)).toEqual([])
    })

    it('lists a rejected deadline change with who, when and the note, until the rejection lapses (P8.63p)', () => {
      const [row] = vatDeadlines(alder) as Array<{ id: number }>
      raiseIssue(p.db, {
        dedupeKey: heldIssueKey(alder, row.id),
        source: 'hmrc',
        kind: 'hmrc_change_held',
        title: 'A change to this deadline is held for a partner to accept or reject.',
        detail: 'VAT return: remove it.',
        clientId: alder,
        entity: 'deadline',
        entityId: row.id,
        field: 'remove:2026-03-31:'
      })
      grantReauth(session, now())
      const at = now().toISOString()
      expect(rejectHeld(p.db, partner, ctx, { clientId: alder, note: 'Still trading', now: now() })).toEqual({ snapshots: 0, steps: 1 })
      expect(heldChanges(p.db, manager)).toEqual([])
      expect(rejectedChanges(p.db, manager)).toEqual([
        { clientId: alder, clientName: 'Alder Bakeries Ltd', at, byName: partner.name, note: 'Still trading', snapshots: 0, steps: [{ deadlineId: row.id, detail: 'VAT return: remove it.' }] }
      ])

      // The plan no longer has the step (HMRC's answer or the record changed): compliance renames the row, and it is gone.
      const key = `hmrc:${alder}:rejected:${row.id}:remove:2026-03-31:`
      expect(p.db.prepare(`UPDATE data_issues SET dedupe_key = 'hmrc:' || client_id || ':lapsed:' || id WHERE dedupe_key = ?`).run(key).changes).toBe(1)
      expect(rejectedChanges(p.db, manager)).toEqual([])
    })
  })
})
