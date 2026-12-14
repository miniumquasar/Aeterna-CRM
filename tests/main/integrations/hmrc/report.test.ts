/**
 * The HMRC reconciliation report and coverage (P8.64; 07 §29.5, §29.7,
 * §29.8). The sync's accepted rows and its ledger are written straight into
 * the tables as the store and the service would leave them, every VAT
 * number made up; nothing reaches HMRC. The deadlines are worked out by
 * compliance through the registered fact source, as the app does.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearDeadlineFactSources, hmrcIssuePrefix, regenerateDeadlines } from '@main/records/compliance'
import { raiseIssue } from '@main/access/issues'
import { setSetting } from '@main/db/settings'
import { OBLIGATIONS_PATH } from '@main/integrations/hmrc/apis/vat'
import { confirmHmrcIdentity, FACT_KEYS, HMRC_ACTOR, registerHmrcDeadlineFacts, vatFingerprint } from '@main/integrations/hmrc'
import { closeRun, noSteps, noTotals, openRun, writeClientResult, type StepCounts } from '@main/integrations/hmrc/sync/ledger'
import { hmrcCoverage, reconciliationReport, statusLine, vatInvariant } from '@main/integrations/hmrc/sync/report'
import { NOW, partner, practice, staff, type Practice } from '../../compliance/helpers'
import { feedBasis as savedFeedBasis } from '@main/integrations/hmrc/sync/facts'
import { currentEnvironment as savedFeedEnvironment } from '@main/integrations/hmrc/settings'

const VRN_A = '100000001'
const VRN_B = '200000002'
const COMPANY = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', vatStagger: '1', assignedToId: staff.id }

type Obligation = { key: string; start: string; end: string; due: string; received: string | null }

/** HMRC's 2026 for a stagger-1 client: Q2 received, Q3 and Q4 outstanding. */
const OBLIGATIONS: Obligation[] = [
  { key: '26A2', start: '2026-04-01', end: '2026-06-30', due: '2026-08-07', received: '2026-08-05' },
  { key: '26A3', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', received: null },
  { key: '26A4', start: '2026-10-01', end: '2026-12-31', due: '2027-02-07', received: null }
]

describe('the HMRC reconciliation report and coverage (P8.64)', () => {
  let p: Practice
  let alder: number
  const at = NOW.toISOString()
  const o = { packaged: true }

  const fed = (clientId: number, vrn: string, list: Obligation[] = OBLIGATIONS): void => {
    p.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at)
         VALUES ('production', ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?, ?)`
      )
      .run(clientId, vatFingerprint(vrn), at, at, at)
    const insert = p.db.prepare(
      `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at)
       VALUES ('production', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const ob of list) insert.run(clientId, ob.start, ob.end, ob.due, ob.received ? 'fulfilled' : 'open', ob.received, ob.key, at, at)
    const snap = p.db.prepare(
      `INSERT INTO hmrc_snapshots (environment, client_id, service, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, fetched_at, decided_at)
       VALUES ('production', ?, 'MTD-VAT', ?, ?, ?, ?, '{}', ?, 'vat-1.0/1', 'accepted', ?, ?)`
    )
    snap.run(clientId, OBLIGATIONS_PATH, 'status=O', null, null, 'a'.repeat(64), at, at)
    snap.run(clientId, OBLIGATIONS_PATH, 'from=2026-01-01&status=F&to=2026-12-31', '2026-01-01', '2026-12-31', 'b'.repeat(64), at, at)
    confirmHmrcIdentity(p.db, partner, { environment: 'production', clientId, now: NOW })
    regenerateDeadlines(p.db, clientId, { actor: HMRC_ACTOR, now: NOW, trigger: 'sync' })
  }

  const vatRow = (clientId: number, periodEnd: string) =>
    p.db.prepare(`SELECT id, status, rule, historic FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end = ?`).get(clientId, periodEnd) as
      | { id: number; status: string; rule: string; historic: number }
      | undefined

  /** A finished look over these clients: each with its counts, and the run's totals their sum unless given. */
  const look = (results: Array<{ clientId: number; outcome?: 'applied' | 'unchanged' | 'failed' | 'stopped'; counts?: Partial<StepCounts> }>, o2: { totals?: Partial<StepCounts>; done?: number; due?: number } = {}): number => {
    const run = openRun(p.db, { environment: 'production', trigger: 'daily', pcName: 'Front office', appVersion: '1.0.0', now: new Date(NOW.getTime() - 60_000) })!
    const totals = noTotals()
    for (const r of results) {
      const counts = { ...noSteps(), ...r.counts }
      writeClientResult(p.db, {
        runId: run.runId,
        environment: 'production',
        clientId: r.clientId,
        service: 'MTD-VAT',
        outcome: r.outcome ?? 'applied',
        calls: 2,
        obligationsSeen: 3,
        counts,
        diff: r.counts?.added ? [{ kind: 'vat_return', periodEnd: '2026-12-31', change: 'added', dueBefore: null, dueAfter: '2027-02-07', statusBefore: null, statusAfter: 'open' }] : []
      })
      if (r.outcome !== 'stopped') totals.clientsDone += 1
      if (r.outcome !== 'failed' && r.outcome !== 'stopped' && r.outcome !== 'unchanged') for (const [k, v] of Object.entries(counts)) totals[k as keyof StepCounts] += v
    }
    totals.clientsDue = o2.due ?? results.length
    if (o2.done !== undefined) totals.clientsDone = o2.done
    Object.assign(totals, o2.totals)
    closeRun(p.db, run.runId, { outcome: 'completed', totals }, NOW)
    return run.runId
  }

  beforeEach(async () => {
    p = practice()
    registerHmrcDeadlineFacts(o)
    setSetting(p.db, 'hmrc', 'environment', 'production')
    setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, 'all')
    setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(p.db, savedFeedEnvironment(p.db)))
    alder = await p.client('Alder Bakeries Ltd', { ...COMPANY, companyNumber: '01234567', vatNumber: `GB ${VRN_A}` }, ['vat'])
    fed(alder, VRN_A)
  })
  afterEach(() => {
    clearDeadlineFactSources()
  })

  it('passes a clean look: the counts, the diffs, the invariant, the totals and the status line', async () => {
    const birch = await p.client('Birch Joinery Ltd', { ...COMPANY, companyNumber: '07654321', vatNumber: VRN_B }, ['vat'])
    fed(birch, VRN_B)
    const runId = look([
      { clientId: alder, counts: { added: 2, closed: 1, moved: 1, flagged: 1 } },
      { clientId: birch, outcome: 'unchanged' }
    ])
    const r = reconciliationReport(p.db, runId, NOW, o)!
    expect(r.counts).toEqual({ ...noSteps(), added: 2, closed: 1, moved: 1, flagged: 1 })
    expect(r.clients.map((c) => [c.clientId, c.outcome, c.counts.added])).toEqual([
      [alder, 'applied', 2],
      [birch, 'unchanged', 0]
    ])
    expect(r.clients[0].diff).toEqual([expect.objectContaining({ kind: 'vat_return', periodEnd: '2026-12-31', change: 'added' })])
    expect(r.invariant).toMatchObject({ historyStart: '2024-10-27', clientsChecked: 2, obligationsChecked: 6, violations: [], explained: [] })
    expect(r.mismatched).toEqual([])
    expect(r).toMatchObject({ clientsDue: 2, clientsDone: 2, stillDue: 0, clientsAddUp: true, pass: true })
    expect(r.statusLine).toBe('Synced 2 of 2 clients at 10:00; 2 added, 1 closed as received, 1 moved, 1 needs a look')
    expect(JSON.stringify(r)).not.toMatch(/26A/)
    // The latest finished look when none is named.
    expect(reconciliationReport(p.db, null, NOW, o)?.runId).toBe(runId)
  })

  it('writes the status line as 07 §29.8 gives it, in London’s time', () => {
    expect(statusLine({ synced: 312, due: 318, at: '2026-07-01T06:42:00Z', counts: { added: 14, closed: 9, moved: 2 }, needALook: 3 })).toBe(
      'Synced 312 of 318 clients at 07:42; 14 added, 9 closed as received, 2 moved, 3 need a look'
    )
  })

  it('gives null when there is no look', () => {
    expect(reconciliationReport(p.db, null, NOW, o)).toBeNull()
  })

  it('fails when the run’s totals are not the sum of its client rows', () => {
    const r = reconciliationReport(p.db, look([{ clientId: alder, counts: { added: 1 } }], { totals: { added: 3, held: 1 } }), NOW, o)!
    expect(r.mismatched).toEqual(['added', 'held'])
    expect(r.pass).toBe(false)
  })

  it('fails when the clients done and still due do not add up to the clients due', async () => {
    const birch = await p.client('Birch Joinery Ltd', { ...COMPANY, companyNumber: '07654321', vatNumber: VRN_B }, ['vat'])
    const ok = reconciliationReport(p.db, look([{ clientId: alder }], { due: 3 }), NOW, o)!
    expect(ok).toMatchObject({ clientsDue: 3, clientsDone: 1, stillDue: 2, clientsAddUp: true, pass: true })
    const bad = reconciliationReport(p.db, look([{ clientId: alder }, { clientId: birch, outcome: 'stopped' }], { done: 2, due: 3 }), NOW, o)
    expect(bad).toMatchObject({ clientsDone: 1, stillDue: 1, clientsAddUp: false, pass: false })
  })

  it('counts a failed look as one that needs a look, and not as synced', () => {
    const r = reconciliationReport(p.db, look([{ clientId: alder, outcome: 'failed' }]), NOW, o)!
    expect(r.statusLine).toBe('Synced 0 of 1 client at 10:00; 0 added, 0 closed as received, 0 moved, 1 needs a look')
  })

  describe('the invariant', () => {
    const only = () => vatInvariant(p.db, NOW, o)

    it('finds an obligation with no deadline in its slot', () => {
      p.db.prepare('DELETE FROM deadlines WHERE id = ?').run(vatRow(alder, '2026-12-31')!.id)
      expect(only().violations).toEqual([{ clientId: alder, periodStart: '2026-10-01', periodEnd: '2026-12-31', hmrcStatus: 'open', problem: 'missing', deadlineIds: [] }])
    })

    it('finds a received obligation whose row is still open', () => {
      const id = vatRow(alder, '2026-06-30')!.id
      p.db.prepare(`UPDATE deadlines SET status = 'open', done_on = NULL, done_at = NULL WHERE id = ?`).run(id)
      expect(only().violations).toEqual([expect.objectContaining({ periodEnd: '2026-06-30', hmrcStatus: 'fulfilled', problem: 'status', deadlineIds: [id] })])
    })

    it('finds an HMRC-open obligation whose row is historic, whatever explains it', () => {
      const id = vatRow(alder, '2026-09-30')!.id
      p.db.prepare('UPDATE deadlines SET historic = 1 WHERE id = ?').run(id)
      raiseIssue(p.db, { dedupeKey: `${hmrcIssuePrefix(alder)}test:${id}`, source: 'hmrc', kind: 'test', title: 'A look', clientId: alder, entity: 'deadline', entityId: id }, NOW)
      expect(only().violations).toEqual([expect.objectContaining({ periodEnd: '2026-09-30', problem: 'historic', deadlineIds: [id] })])
    })

    it('finds a second live row in the slot', () => {
      const id = vatRow(alder, '2026-09-30')!.id
      const r = p.db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, period_start, source, due_date, basis, rule, origin, status)
           SELECT client_id, kind, '2026-09-28', period_start, source, due_date, basis, 'manual', 'imported', 'open' FROM deadlines WHERE id = ?`
        )
        .run(id)
      expect(only().violations).toEqual([expect.objectContaining({ periodEnd: '2026-09-30', problem: 'duplicate', deadlineIds: [id, Number(r.lastInsertRowid)] })])
    })

    it('accepts a row filed here within HMRC’s filing grace, and not after it', () => {
      const id = vatRow(alder, '2026-09-30')!.id
      p.db.prepare(`UPDATE deadlines SET status = 'filed', done_on = '2026-10-26', done_at = ? WHERE id = ?`).run(at, id)
      expect(only()).toMatchObject({ violations: [], explained: [expect.objectContaining({ periodEnd: '2026-09-30', problem: 'status', because: 'filing_grace' })] })
      p.db.prepare(`UPDATE deadlines SET done_on = '2026-10-20' WHERE id = ?`).run(id)
      expect(only().violations).toEqual([expect.objectContaining({ periodEnd: '2026-09-30', problem: 'status' })])
    })

    it('accepts a disagreement an open data issue explains, on the row or on the period', () => {
      const id = vatRow(alder, '2026-12-31')!.id
      p.db.prepare('DELETE FROM deadlines WHERE id = ?').run(id)
      const key = `${hmrcIssuePrefix(alder)}hmrc_after_service:vat_return:2026-12-31`
      raiseIssue(p.db, { dedupeKey: key, source: 'hmrc', kind: 'hmrc_after_service', title: 'After the service', clientId: alder, entity: 'deadline' }, NOW)
      expect(only()).toMatchObject({ violations: [], explained: [expect.objectContaining({ problem: 'missing', because: 'data_issue' })] })
      p.db.prepare(`UPDATE data_issues SET status = 'resolved', resolved_at = ? WHERE dedupe_key = ?`).run(at, key)
      expect(only().violations).toHaveLength(1)
    })

    it('accepts a disagreement a plan problem explains when both the latest and next periods are there (P8.64d)', () => {
      p.db.prepare('DELETE FROM deadlines WHERE id = ?').run(vatRow(alder, '2026-09-30')!.id)
      expect(only().violations).toEqual([expect.objectContaining({ periodEnd: '2026-09-30', problem: 'missing' })])
      // The record says stagger 2; HMRC's quarters are stagger 1: the plan problem vat_stagger_conflict.
      p.db.prepare(`UPDATE clients SET vat_stagger = '2' WHERE id = ?`).run(alder)
      expect(vatRow(alder, '2026-06-30')).toBeDefined()
      expect(vatRow(alder, '2026-12-31')).toBeDefined()
      expect(only()).toMatchObject({ violations: [], explained: [expect.objectContaining({ periodEnd: '2026-09-30', problem: 'missing', because: 'plan_problem' })] })
    })

    it('leaves out a client HMRC no longer feeds, and obligations before the history start', () => {
      p.db.prepare('DELETE FROM deadlines WHERE client_id = ?').run(alder)
      p.db
        .prepare(
          `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at)
           VALUES ('production', ?, '2024-04-01', '2024-06-30', '2024-08-07', 'fulfilled', '2024-08-01', '24A2', ?, ?)`
        )
        .run(alder, at, at)
      expect(only()).toMatchObject({ clientsChecked: 1, obligationsChecked: 3 })
      setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, 'off')
      expect(only()).toMatchObject({ clientsChecked: 0, violations: [] })
    })
  })

  describe('coverage', () => {
    it('labels each latest and next, and passes a fed client with both HMRC-confirmed', () => {
      const c = hmrcCoverage(p.db, NOW, o)
      const line = c.lines.find((l) => l.clientId === alder && l.kind === 'vat_return')!
      expect([line.latest?.periodEnd, line.latest?.from, line.next?.periodEnd, line.next?.from]).toEqual(['2026-09-30', 'hmrc', '2026-12-31', 'hmrc'])
      expect(c.fedVat).toEqual([{ clientId: alder, latest: 'hmrc', next: 'hmrc', ok: true }])
      expect(c).toMatchObject({ unexplained: [], pass: true })
    })

    it('takes a rule’s next period beyond HMRC’s latest as projected', async () => {
      const birch = await p.client('Birch Joinery Ltd', { ...COMPANY, companyNumber: '07654321', vatNumber: VRN_B }, ['vat'])
      fed(birch, VRN_B, OBLIGATIONS.slice(0, 2))
      expect(vatRow(birch, '2026-12-31')?.rule).not.toMatch(/hmrc/)
      expect(hmrcCoverage(p.db, NOW, o).fedVat.find((f) => f.clientId === birch)).toEqual({ clientId: birch, latest: 'hmrc', next: 'projected', ok: true })
    })

    it('fails a fed client whose next period is not HMRC’s', () => {
      p.db.prepare(`UPDATE deadlines SET rule = 'vat.quarterly@2026.12' WHERE id = ?`).run(vatRow(alder, '2026-12-31')!.id)
      const c = hmrcCoverage(p.db, NOW, o)
      expect(c.fedVat).toEqual([{ clientId: alder, latest: 'hmrc', next: 'rule', ok: false }])
      expect(c.pass).toBe(false)
    })

    it('names a client with neither period and no stated reason, and takes the HMRC state as a reason', async () => {
      const cedar = await p.client('Cedar Lettings Ltd', { ...COMPANY, companyNumber: '05555555', vatNumber: VRN_B }, ['vat'])
      p.db.prepare(`DELETE FROM deadlines WHERE client_id = ? AND kind = 'vat_return'`).run(cedar)
      const c = hmrcCoverage(p.db, NOW, o)
      expect(c.unexplained).toEqual([cedar])
      expect(c.lines.find((l) => l.clientId === cedar && l.kind === 'vat_return')).toMatchObject({ latest: null, next: null, reason: null })
      expect(c.pass).toBe(false)

      p.db.prepare(`DELETE FROM deadlines WHERE client_id = ? AND kind = 'vat_return'`).run(alder)
      p.db.prepare(`UPDATE hmrc_relationships SET state = 'not_enrolled' WHERE client_id = ?`).run(alder)
      const after = hmrcCoverage(p.db, NOW, o)
      expect(after.lines.find((l) => l.clientId === alder && l.kind === 'vat_return')?.reason).toBe('This client is not signed up for Making Tax Digital for VAT.')
      expect(after.unexplained).toEqual([cedar])
    })
  })
})
