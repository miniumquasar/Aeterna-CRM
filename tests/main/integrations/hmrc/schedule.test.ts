/**
 * The HMRC sync's schedule (P8.60; 07 §27.4 the filing grace, §27.5, §26.7,
 * §28 "HMRC is slow to show a filing", §29.8 the staleness alarms; OD-66).
 * The first connection's history (P8.60b) and the notices after a look
 * (P8.61a) run real looks against a fake fetch. Elsewhere the timers, the clock and the look are fakes; HMRC's answers are rows
 * written as the store would leave them, every VAT number made up. Nothing
 * here reaches HMRC.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setSetting } from '@main/db/settings'
import type { Db } from '@main/db/connection'
import { holdCount, holdNames } from '@main/db/gate'
import type { PaymentsClient } from '@main/integrations/hmrc/apis/payments'
import { INFORMATION_PATH, OBLIGATIONS_PATH, PENALTIES_PATH } from '@main/integrations/hmrc/apis/vat'
import { markNeedsReconnect, saveConnection } from '@main/integrations/hmrc/connections'
import { FACT_KEYS, HMRC_ACTOR, confirmHmrcIdentity, registerHmrcDeadlineFacts, vatFingerprint } from '@main/integrations/hmrc'
import { callsToday, closeRun, noTotals, openRun, writeClientResult, type SyncTrigger } from '@main/integrations/hmrc/sync/ledger'
import { HISTORY_WINDOWS, HISTORY_WINDOW_DAYS, historyCalls, runLook, type LookInput, type LookResult, type SyncRequest, type SyncResponse } from '@main/integrations/hmrc/sync/service'
import { daysBetween } from '@shared/domain/dates'
import {
  CATCH_UP_AFTER_MS,
  FIRST_LOOK_BASE_MS,
  FIRST_LOOK_SPREAD_MS,
  HISTORY_CLIENTS_A_DAY,
  HMRC_AFTER_FILING_LISTENER,
  HMRC_SYNC_JOB,
  HmrcRefreshTooSoon,
  HmrcSyncSchedule,
  LOOK_EVERY_MS,
  OPEN_MINUTES_KEY,
  REFRESH_EVERY_MS,
  addWorkingDays,
  afterFilingDue,
  afterFilingWindow,
  catchUpAtStart,
  firstLookDelayMs,
  historyDue,
  noteOpen,
  openMinutes,
  openWorkingDaysSince,
  pastFilingGrace,
  staleness,
  type ScheduleDeps
} from '@main/integrations/hmrc/sync/schedule'
import { clearDeadlineFactSources, clearDeadlineFiledListeners, registerDeadlineFiledListener, regenerateDeadlines } from '@main/records/compliance'
import { addClient, createTestDb } from '../../../helpers/db'
import { partner, practice, staff, type Practice } from '../../compliance/helpers'
import { feedBasis as savedFeedBasis } from '@main/integrations/hmrc/sync/facts'
import { currentEnvironment as savedFeedEnvironment } from '@main/integrations/hmrc/settings'
import { createMemoryLogger } from '@main/app/logger'
import { configureHmrcHandlers, hmrcSyncSchedule } from '@main/ipc/hmrc'
import { startJobs, stopJobs } from '@main/jobs'
import { holdBackground, setMacFacts, type MacFacts } from '@main/system/mac-conditions'
import { createTestIpc } from '../../../helpers/ipc'

const at = (iso: string): Date => new Date(iso)

/** A finished look of `trigger` that reached `clients`, started at `when` (the ledger, as runLook leaves it). */
function ledgerLook(db: Db, environment: 'sandbox' | 'production', when: Date, clients: number[], o: { trigger?: SyncTrigger; outcome?: 'completed' | 'interrupted' | 'held' } = {}): number {
  const run = openRun(db, { environment, trigger: o.trigger ?? 'daily', pcName: 'PC-1', appVersion: '1.0.0', now: when })!
  for (const id of clients) writeClientResult(db, { runId: run.runId, environment, clientId: id, service: 'MTD-VAT', outcome: 'unchanged', calls: 2, obligationsSeen: 2 })
  closeRun(db, run.runId, { outcome: o.outcome ?? 'completed', totals: noTotals() }, new Date(when.getTime() + 60_000))
  return run.runId
}

/** Fake timers: each armed timer is kept, and fired by hand. */
function fakeTimers(): { after: ScheduleDeps['after']; every: ScheduleDeps['every']; armed: Array<{ kind: 'after' | 'every'; ms: number; fn: () => void; stopped: boolean }> } {
  const armed: Array<{ kind: 'after' | 'every'; ms: number; fn: () => void; stopped: boolean }> = []
  const make = (kind: 'after' | 'every') => (fn: () => void, ms: number) => {
    const t = { kind, ms, fn, stopped: false }
    armed.push(t)
    return { stop: () => void (t.stopped = true) }
  }
  return { after: make('after'), every: make('every'), armed }
}

describe('the first look and the catch-up at start (OD-66)', () => {
  let db: Db
  beforeEach(() => {
    db = createTestDb().db
  })

  it('waits 2 minutes plus 0–10 minutes from a stable hash of the device id', () => {
    const ids = Array.from({ length: 50 }, (_, i) => `device-${i}`)
    const waits = ids.map(firstLookDelayMs)
    for (const w of waits) {
      expect(w).toBeGreaterThanOrEqual(FIRST_LOOK_BASE_MS)
      expect(w).toBeLessThanOrEqual(FIRST_LOOK_BASE_MS + FIRST_LOOK_SPREAD_MS)
    }
    expect(firstLookDelayMs('device-7')).toBe(waits[7])
    expect(new Set(waits).size).toBeGreaterThan(10)
  })

  it('catches up when nothing has completed, when the last completed look is over an hour old, or when the latest was interrupted', () => {
    const now = at('2026-11-09T10:00:00Z')
    expect(catchUpAtStart(db, 'sandbox', now)).toBe(true)
    ledgerLook(db, 'sandbox', new Date(now.getTime() - 30 * 60_000), [])
    expect(catchUpAtStart(db, 'sandbox', now)).toBe(false)
    expect(catchUpAtStart(db, 'sandbox', new Date(now.getTime() + CATCH_UP_AFTER_MS))).toBe(true)
    ledgerLook(db, 'sandbox', new Date(now.getTime() - 10 * 60_000), [], { outcome: 'interrupted' })
    expect(catchUpAtStart(db, 'sandbox', now)).toBe(true)
  })
})

describe('the schedule', () => {
  let db: Db
  let clock: number
  let looks: LookInput[]
  let release: (() => void) | null

  const result = (): LookResult => ({ runId: 1, outcome: 'completed', stopReason: null, message: null, warning: null, totals: noTotals(), applied: [], held: [], putOff: [] })
  const schedule = (over: Partial<ScheduleDeps> = {}, timers = fakeTimers()) =>
    new HmrcSyncSchedule({
      db: () => db,
      environment: () => 'sandbox',
      deviceId: () => 'device-7',
      now: () => new Date(clock),
      look: async (_db, _env, input) => {
        looks.push(input)
        if (release !== null) await new Promise<void>((resolve) => (release = resolve))
        return result()
      },
      after: timers.after,
      every: timers.every,
      ...over
    })

  beforeEach(() => {
    db = createTestDb().db
    clock = Date.parse('2026-11-09T09:00:00Z')
    looks = []
    release = null
  })

  it('arms the first look after the device’s wait, then looks once an hour: a catch-up first, then hourly', async () => {
    const timers = fakeTimers()
    const s = schedule({}, timers)
    s.start()
    expect(s.catchingUp).toBe(true)
    const first = timers.armed.find((t) => t.kind === 'after')!
    expect(first.ms).toBe(firstLookDelayMs('device-7'))
    first.fn()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(looks).toEqual([{ trigger: 'startup', firstLook: true, due: [] }])
    const hourly = timers.armed.find((t) => t.kind === 'every' && t.ms === LOOK_EVERY_MS)!
    expect(hourly).toBeDefined()
    await s.tick()
    expect(looks[1]).toEqual({ trigger: 'daily', due: [] })
    s.stop()
    expect(timers.armed.every((t) => t.stopped)).toBe(true)
  })

  it('takes a recent completed look into account: the first look is then an ordinary one', async () => {
    ledgerLook(db, 'sandbox', new Date(clock - 20 * 60_000), [])
    const s = schedule()
    s.start()
    expect(s.catchingUp).toBe(false)
    await s.tick()
    expect(looks).toEqual([{ trigger: 'startup', firstLook: false, due: [] }])
    s.stop()
  })

  it('never overlaps looks: a tick while one runs is skipped', async () => {
    release = () => undefined
    const s = schedule()
    const one = s.tick()
    await Promise.resolve()
    expect(await s.tick()).toBeNull()
    expect(await s.syncNow()).toBeNull()
    release!()
    expect(await one).not.toBeNull()
    expect(looks).toHaveLength(1)
  })

  it('looks at nothing while the licence is read-only', async () => {
    const s = schedule({ readOnly: () => true })
    expect(await s.tick()).toBeNull()
    expect(looks).toEqual([])
  })

  it('refreshes one client at most once every 5 minutes', async () => {
    const id = addClient(db)
    const s = schedule()
    await s.refreshClient(id)
    expect(looks).toEqual([{ trigger: 'manual_client', only: [id] }])
    // The look reached the client: the ledger says so.
    ledgerLook(db, 'sandbox', new Date(clock), [id], { trigger: 'manual_client' })
    clock += REFRESH_EVERY_MS - 1_000
    await expect(s.refreshClient(id)).rejects.toBeInstanceOf(HmrcRefreshTooSoon)
    await expect(s.refreshClient(id)).rejects.toThrow(/less than 5 minutes ago/)
    // Another client is not held up.
    await s.refreshClient(addClient(db))
    clock += 1_000
    await s.refreshClient(id)
    expect(looks.filter((l) => l.trigger === 'manual_client')).toHaveLength(3)
  })

  it('notes the time the app is open, split across London days', () => {
    noteOpen(db, at('2026-11-09T23:30:00Z'), at('2026-11-10T01:00:00Z'))
    noteOpen(db, at('2026-11-10T09:00:00Z'), at('2026-11-10T10:00:00Z'))
    expect(openMinutes(db)).toEqual({ '2026-11-09': 30, '2026-11-10': 120 })
    // In summer, 23:00 UTC is already the next day in London.
    noteOpen(db, at('2026-07-01T22:30:00Z'), at('2026-07-01T23:30:00Z'))
    expect(openMinutes(db)).toMatchObject({ '2026-07-01': 30, '2026-07-02': 30 })
    db.prepare('UPDATE app_meta SET value = ? WHERE key = ?').run('not json', OPEN_MINUTES_KEY)
    expect(openMinutes(db)).toEqual({})
  })

  // The holds (07 §53.11, P9.24): closing the database waits for every look to end.
  it('holds the database under the look’s name while a look runs; a tick skipped meanwhile takes no hold', async () => {
    release = () => undefined
    const s = schedule()
    const one = s.tick()
    expect(holdNames()).toEqual(['integrations.hmrcSync.look'])
    expect(await s.tick()).toBeNull()
    expect(await s.syncNow()).toBeNull()
    expect(holdCount()).toBe(1)
    release!()
    expect(await one).not.toBeNull()
    expect(holdCount()).toBe(0)
  })

  it('takes the hold before the first read, for every kind of look, and lets go after each, a look with nothing to do included', async () => {
    const held: Array<[string, number]> = []
    const s = schedule({
      db: () => {
        held.push(['db', holdCount()])
        return db
      },
      look: async (_db, _env, input) => {
        looks.push(input)
        held.push([input.trigger, holdCount()])
        return result()
      }
    })
    await s.tick()
    expect(holdCount()).toBe(0)
    // Nothing filed, so nothing is due after filing: no look, and the hold is let go all the same.
    expect(await s.afterFiling()).toBeNull()
    expect(holdCount()).toBe(0)
    await s.syncNow()
    expect(holdCount()).toBe(0)
    const id = addClient(db)
    await s.refreshClient(id)
    expect(holdCount()).toBe(0)
    expect(looks.map((l) => l.trigger)).toEqual(['startup', 'manual_all', 'manual_client'])
    // Every read inside a look is held; the refresh's 5-minute check reads first, in the same turn as the hold.
    expect(held).toEqual([
      ['db', 1],
      ['startup', 1],
      ['db', 1],
      ['db', 1],
      ['manual_all', 1],
      ['db', 0],
      ['db', 1],
      ['manual_client', 1]
    ])
  })

  it('lets go after a look refused while read-only, and after a look that fails', async () => {
    const errors: string[] = []
    expect(await schedule({ readOnly: () => true }).tick()).toBeNull()
    expect(holdCount()).toBe(0)
    const log = { warn: () => undefined, error: (m: string) => void errors.push(m) }
    const failing = schedule({ look: () => Promise.reject(new Error('HMRC is down')), log })
    expect(await failing.syncNow()).toBeNull()
    expect(holdCount()).toBe(0)
    const unreadable = schedule({
      environment: () => {
        throw new Error('the settings can’t be read')
      },
      log
    })
    expect(await unreadable.tick()).toBeNull()
    expect(holdCount()).toBe(0)
    expect(looks).toEqual([])
    expect(errors).toEqual(['The look at HMRC failed; it runs again at its next time.', 'The look at HMRC failed; it runs again at its next time.'])
  })

  it('holds the database for the Pay now journeys after a look, under their own name, and lets go after, a failure included', async () => {
    const seen: string[][] = []
    const warnings: string[] = []
    let fail = false
    const s = schedule({
      payments: (d, environment) => {
        seen.push(holdNames())
        if (fail) throw new Error('the journeys can’t be read')
        return { db: d, environment, hmrc: {} as PaymentsClient }
      },
      log: { warn: (m) => void warnings.push(m), error: () => undefined }
    })
    await s.tick()
    expect(holdCount()).toBe(0)
    fail = true
    await s.tick()
    expect(holdCount()).toBe(0)
    // The look's hold is let go before the journeys take theirs.
    expect(seen).toEqual([['integrations.hmrcSync.journeys'], ['integrations.hmrcSync.journeys']])
    expect(warnings).toEqual(['The Pay now journeys in progress couldn’t be read from HMRC; they are read again at the next look.'])
  })
})

describe('after filing (07 §27.4, §27.5, §28)', () => {
  it('checks VAT at 07:30 on the next working day and Income Tax 65 minutes later, until 5 working days after the grace', () => {
    // Friday 6 Nov 2026, 18:30 in London (GMT).
    const vat = afterFilingWindow('vat_return', '2026-11-06', at('2026-11-06T18:30:00Z'))!
    expect(vat).toEqual({ firstCheck: at('2026-11-09T07:30:00Z'), graceEnds: '2026-11-10', lastDay: '2026-11-17' })
    const itsa = afterFilingWindow('mtd_update', '2026-11-06', at('2026-11-06T18:30:00Z'))!
    expect(itsa).toEqual({ firstCheck: at('2026-11-06T19:35:00Z'), graceEnds: '2026-11-09', lastDay: '2026-11-16' })
    // Friday 28 Aug 2026 before the bank-holiday Monday: 07:30 BST on the Tuesday, grace to the Wednesday.
    expect(afterFilingWindow('vat_return', '2026-08-28', at('2026-08-28T17:30:00Z'))).toEqual({
      firstCheck: at('2026-09-01T06:30:00Z'),
      graceEnds: '2026-09-02',
      lastDay: '2026-09-09'
    })
    expect(afterFilingWindow('accounts', '2026-11-06', at('2026-11-06T18:30:00Z'))).toBeNull()
    expect(addWorkingDays('2026-12-24', 1)).toBe('2026-12-29')
  })

  it('counts the filing grace in working days, bank holidays skipped', () => {
    const days = (from: string, n: number): string[] => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10))
    // Filed Friday 6 Nov 2026 before an ordinary weekend: inside the grace through Tuesday.
    expect(days('2026-11-06', 6).map((d) => pastFilingGrace('vat_return', '2026-11-06', d))).toEqual([false, false, false, false, false, true])
    // Filed Friday 28 Aug 2026 before the bank-holiday Monday: inside the grace through Wednesday.
    expect(days('2026-08-28', 7).map((d) => pastFilingGrace('vat_return', '2026-08-28', d))).toEqual([false, false, false, false, false, false, true])
  })

  describe('through the filed listener and the look', () => {
    let p: Practice
    let s: HmrcSyncSchedule
    let woken: Date[]

    /** A client fed in production: authorised under a connected account, its identity confirmed, these obligations accepted. */
    async function fedClient(name: string, vrn: string, obligations: Array<{ key: string; start: string; end: string; due: string; received: string | null }>): Promise<number> {
      const id = await p.client(name, { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', vatStagger: '1', assignedToId: staff.id, vatNumber: `GB ${vrn}` }, ['vat'])
      const stamp = new Date().toISOString()
      const connection = saveConnection(p.db, { environment: 'production', arn: 'XARN1234567', scopes: ['read:vat'], refreshToken: 'rt-0', grantedAt: new Date(), connectedBy: 1 }).id
      setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(p.db, savedFeedEnvironment(p.db)))
      p.db
        .prepare(
          `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('production', ?, 'MTD-VAT', ?, ?, 'ok', ?, ?, ?)`
        )
        .run(id, connection, vatFingerprint(vrn), stamp, stamp, stamp)
      const insert = p.db.prepare(
        `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES ('production', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const o of obligations) insert.run(id, o.start, o.end, o.due, o.received ? 'fulfilled' : 'open', o.received, o.key, stamp, stamp)
      const snap = p.db.prepare(
        `INSERT INTO hmrc_snapshots (environment, client_id, service, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, fetched_at, decided_at)
         VALUES ('production', ?, 'MTD-VAT', ?, ?, ?, ?, '{}', ?, 'vat-1.0/1', 'accepted', ?, ?)`
      )
      snap.run(id, OBLIGATIONS_PATH, 'status=O', null, null, 'a'.repeat(64), stamp, stamp)
      snap.run(id, OBLIGATIONS_PATH, 'from=2026-01-01&status=F&to=2026-12-31', '2026-01-01', '2026-12-31', 'b'.repeat(64), stamp, stamp)
      confirmHmrcIdentity(p.db, partner, { environment: 'production', clientId: id, now: new Date() })
      return id
    }

    const stillOpen = (clientId: number): string[] =>
      (
        p.db.prepare(`SELECT status FROM data_issues WHERE kind = 'hmrc_still_open' AND substr(dedupe_key, 1, ?) = ?`).all(`hmrc:${clientId}:`.length, `hmrc:${clientId}:`) as Array<{
          status: string
        }>
      ).map((r) => r.status)

    /** Each London day at 08:00 from `from` for `n` days: whether the client was due for its after-filing check, and whether the look raised the issue. */
    function days(clientId: number, from: string, n: number): Array<[string, boolean, boolean]> {
      const out: Array<[string, boolean, boolean]> = []
      for (let i = 0; i < n; i++) {
        const day = new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10)
        const when = new Date(Date.parse(`${day}T07:00:00Z`) + 3_600_000)
        const due = afterFilingDue(p.db, 'production', when).includes(clientId)
        // The look: the client's deadlines worked out again by HMRC, and its good sync in the ledger.
        regenerateDeadlines(p.db, clientId, { actor: HMRC_ACTOR, now: when, trigger: 'sync' })
        ledgerLook(p.db, 'production', when, [clientId], { trigger: 'after_filing' })
        out.push([day, due, stillOpen(clientId).includes('open')])
      }
      return out
    }

    async function file(clientId: number, periodEnd: string, when: Date): Promise<void> {
      p.setNow(when)
      regenerateDeadlines(p.db, clientId, { actor: HMRC_ACTOR, now: when, trigger: 'sync' })
      const row = p.db.prepare(`SELECT id FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end = ? AND status = 'open'`).get(clientId, periodEnd) as { id: number }
      await p.ok('partner', 'deadlines.markFiled', { id: row.id, doneOn: when.toISOString().slice(0, 10) })
    }

    beforeEach(() => {
      p = practice()
      registerHmrcDeadlineFacts({ packaged: true })
      setSetting(p.db, 'hmrc', 'environment', 'production')
      setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, 'all')
      woken = []
      const timers = fakeTimers()
      s = new HmrcSyncSchedule({
        db: () => p.db,
        environment: () => 'production',
        deviceId: () => 'device-1',
        look: async () => {
          throw new Error('no look in this test')
        },
        after: timers.after,
        every: timers.every
      })
      s.start()
      registerDeadlineFiledListener(HMRC_AFTER_FILING_LISTENER, (_db, closed, now) => {
        const firstCheck = s.noteFiled(closed, now)
        if (firstCheck) woken.push(firstCheck)
      })
    })
    afterEach(() => {
      s.stop()
      clearDeadlineFactSources()
      clearDeadlineFiledListeners()
    })

    it('filed Friday 18:30 before an ordinary weekend: checked from Monday, nothing raised through Tuesday, an issue on Wednesday', async () => {
      const alder = await fedClient('Alder Bakeries Ltd', '100000001', [{ key: '26A3', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', received: null }])
      await file(alder, '2026-09-30', at('2026-11-06T18:30:00Z'))
      expect(woken).toContainEqual(at('2026-11-09T07:30:00Z'))
      expect(days(alder, '2026-11-07', 6)).toEqual([
        ['2026-11-07', false, false],
        ['2026-11-08', false, false],
        ['2026-11-09', true, false],
        ['2026-11-10', true, false],
        ['2026-11-11', true, true],
        ['2026-11-12', true, true]
      ])
      // Checked daily for 5 working days after the grace (to Tuesday 17 Nov), then left alone.
      expect(afterFilingDue(p.db, 'production', at('2026-11-17T08:00:00Z'))).toEqual([alder])
      expect(afterFilingDue(p.db, 'production', at('2026-11-18T08:00:00Z'))).toEqual([])
    })

    it('filed Friday 18:30 before a bank-holiday Monday: nothing raised through Wednesday, an issue on Thursday', async () => {
      const elm = await fedClient('Elm Joinery Ltd', '200000002', [{ key: '26A2', start: '2026-04-01', end: '2026-06-30', due: '2026-08-07', received: null }])
      // Friday 28 Aug 2026, 18:30 in London (BST); Monday 31 Aug is a bank holiday.
      await file(elm, '2026-06-30', at('2026-08-28T17:30:00Z'))
      expect(days(elm, '2026-08-29', 6)).toEqual([
        ['2026-08-29', false, false],
        ['2026-08-30', false, false],
        ['2026-08-31', false, false],
        ['2026-09-01', true, false],
        ['2026-09-02', true, false],
        ['2026-09-03', true, true]
      ])
    })

    it('stops checking once HMRC shows the return received', async () => {
      const ash = await fedClient('Ash Dental Ltd', '300000003', [{ key: '26A3', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', received: null }])
      await file(ash, '2026-09-30', at('2026-11-06T18:30:00Z'))
      expect(afterFilingDue(p.db, 'production', at('2026-11-09T08:00:00Z'))).toEqual([ash])
      p.db.prepare(`UPDATE vat_obligations SET status = 'fulfilled', received_on = '2026-11-09' WHERE client_id = ?`).run(ash)
      expect(afterFilingDue(p.db, 'production', at('2026-11-09T08:00:00Z'))).toEqual([])
    })
  })
})

describe('staleness, over time the app was open (§29.8)', () => {
  let db: Db
  let client: number

  beforeEach(() => {
    db = createTestDb().db
    const connection = saveConnection(db, { environment: 'sandbox', arn: 'XARN1234567', scopes: ['read:vat'], refreshToken: 'rt-0', grantedAt: at('2026-11-02T09:00:00Z'), connectedBy: 1 }).id
    client = addClient(db, { code: 'V001' })
    db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run('GB100000001', client)
    db.prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', '2026-11-02T09:00:00.000Z')`
    ).run(client, connection, 'a'.repeat(64))
    // Friday 6 Nov 2026: open all day, the last good look at 17:00.
    noteOpen(db, at('2026-11-06T09:00:00Z'), at('2026-11-06T17:30:00Z'))
    ledgerLook(db, 'sandbox', at('2026-11-06T17:00:00Z'), [client])
  })

  it('a weekend with the PCs off raises no alarm', () => {
    noteOpen(db, at('2026-11-09T09:00:00Z'), at('2026-11-09T10:00:00Z'))
    const s = staleness(db, 'sandbox', at('2026-11-09T10:00:00Z'))
    expect(s).toMatchObject({ runWorkingDays: 0, runStale: false, fed: 1, amber: [], manyAmber: false, needsReconnect: false, stale: false })
  })

  it('a week with the PCs off raises no alarm either', () => {
    noteOpen(db, at('2026-11-16T09:00:00Z'), at('2026-11-16T12:00:00Z'))
    expect(openWorkingDaysSince(db, '2026-11-06T17:00:00Z', at('2026-11-16T12:00:00Z'))).toBe(1)
    expect(staleness(db, 'sandbox', at('2026-11-16T12:00:00Z'))).toMatchObject({ runStale: false, amber: [], stale: false })
  })

  it('counts working days the app was open: the run is stale after one, today counted after 2 hours; a client amber after two', () => {
    noteOpen(db, at('2026-11-09T09:00:00Z'), at('2026-11-09T17:30:00Z'))
    noteOpen(db, at('2026-11-10T09:00:00Z'), at('2026-11-10T10:30:00Z'))
    expect(staleness(db, 'sandbox', at('2026-11-10T10:30:00Z'))).toMatchObject({ runWorkingDays: 1, runStale: false, stale: false })
    noteOpen(db, at('2026-11-10T10:30:00Z'), at('2026-11-10T11:30:00Z'))
    expect(staleness(db, 'sandbox', at('2026-11-10T11:30:00Z'))).toMatchObject({ runWorkingDays: 2, runStale: true, amber: [], stale: true })
    noteOpen(db, at('2026-11-10T11:30:00Z'), at('2026-11-10T17:30:00Z'))
    noteOpen(db, at('2026-11-11T09:00:00Z'), at('2026-11-11T09:10:00Z'))
    expect(staleness(db, 'sandbox', at('2026-11-11T09:10:00Z'))).toMatchObject({ amber: [client], manyAmber: true })
    // Each alarm clears after the next good look.
    ledgerLook(db, 'sandbox', at('2026-11-11T09:15:00Z'), [client])
    expect(staleness(db, 'sandbox', at('2026-11-11T09:20:00Z'))).toMatchObject({ runStale: false, amber: [], stale: false })
  })

  it('counts a client amber from its last accepted sync, not a held look (P8.60d)', () => {
    noteOpen(db, at('2026-11-09T09:00:00Z'), at('2026-11-09T17:30:00Z'))
    ledgerLook(db, 'sandbox', at('2026-11-09T17:00:00Z'), [client], { outcome: 'held' })
    noteOpen(db, at('2026-11-10T09:00:00Z'), at('2026-11-10T17:30:00Z'))
    ledgerLook(db, 'sandbox', at('2026-11-10T17:00:00Z'), [client], { outcome: 'held' })
    noteOpen(db, at('2026-11-11T09:00:00Z'), at('2026-11-11T09:10:00Z'))
    expect(staleness(db, 'sandbox', at('2026-11-11T09:10:00Z'))).toMatchObject({ amber: [client], manyAmber: true })
  })

  it('is stale while a connection needs reconnecting', () => {
    db.prepare(`UPDATE hmrc_connections SET status = 'needs_reconnect'`).run()
    expect(staleness(db, 'sandbox', at('2026-11-06T18:00:00Z'))).toMatchObject({ needsReconnect: true, stale: true })
  })
})

describe('the first connection’s history (P8.60b; §27.5)', () => {
  let db: Db
  let clock: number
  let calls: SyncRequest[]
  let connection: number

  const now = (): Date => new Date(clock)
  const fetch = async (r: SyncRequest): Promise<SyncResponse> => {
    calls.push(r)
    clock += 100
    if (r.endpoint === OBLIGATIONS_PATH) return { body: JSON.stringify({ obligations: [] }) }
    return { body: r.endpoint === INFORMATION_PATH ? 'null' : r.endpoint === PENALTIES_PATH ? '{}' : JSON.stringify({ liabilities: [], payments: [] }) }
  }
  const schedule = (): HmrcSyncSchedule =>
    new HmrcSyncSchedule({
      db: () => db,
      environment: () => 'sandbox',
      deviceId: () => 'device-1',
      now,
      look: (d, environment, input) =>
        runLook({ db: d, environment, fetch, now, sleep: async (ms) => void (clock += ms), every: () => ({ stop: () => undefined }), pcName: 'PC-1', appVersion: '1.0.0' }, input),
      after: fakeTimers().after,
      every: fakeTimers().every
    })
  /** A schedule whose first look after start is behind it. */
  async function started(): Promise<HmrcSyncSchedule> {
    const s = schedule()
    await s.tick()
    return s
  }
  function vatClients(n: number): number[] {
    return Array.from({ length: n }, (_, k) => {
      const id = addClient(db, { code: `H${String(k + 1).padStart(3, '0')}` })
      db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(`GB${300000000 + k}`, id)
      db.prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?)`
      ).run(id, connection, 'a'.repeat(64), now().toISOString())
      return id
    })
  }
  const historyKeys = (clientId: number): string[] =>
    (
      db.prepare(`SELECT request_key AS k FROM hmrc_snapshots WHERE client_id = ? AND request_key LIKE 'history=%' AND state = 'accepted' ORDER BY request_key`).all(clientId) as Array<{
        k: string
      }>
    ).map((r) => r.k)

  beforeEach(() => {
    db = createTestDb().db
    clock = Date.parse('2026-11-09T09:00:00Z')
    calls = []
    connection = saveConnection(db, { environment: 'sandbox', arn: 'XARN1234567', scopes: ['read:vat'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id
  })

  it('reads four 366-day fulfilled windows before the daily one, under their own keys, leaving the daily window’s snapshot alone', async () => {
    const [a] = vatClients(1)
    const s = await started()
    const daily = db.prepare(`SELECT id, window_from AS f, window_to AS t FROM hmrc_snapshots WHERE client_id = ? AND request_key = 'status=F' AND state = 'accepted'`).get(a)
    expect(daily).toMatchObject({ f: '2025-11-09', t: '2026-11-09' })
    calls = []
    clock += 30 * 60_000
    const r = await s.tick()
    expect(r).toMatchObject({ outcome: 'completed', applied: [a] })
    expect(calls.map((c) => [c.endpoint, c.query])).toEqual([
      [OBLIGATIONS_PATH, { from: '2024-11-08', to: '2025-11-08', status: 'F' }],
      [OBLIGATIONS_PATH, { from: '2023-11-08', to: '2024-11-07', status: 'F' }],
      [OBLIGATIONS_PATH, { from: '2022-11-07', to: '2023-11-07', status: 'F' }],
      [OBLIGATIONS_PATH, { from: '2021-11-06', to: '2022-11-06', status: 'F' }]
    ])
    expect(historyCalls(now()).every((c) => daysBetween(c.window!.from, c.window!.to) === HISTORY_WINDOW_DAYS - 1)).toBe(true)
    expect(historyKeys(a)).toEqual(['history=1&status=F', 'history=2&status=F', 'history=3&status=F', 'history=4&status=F'])
    expect(db.prepare(`SELECT id, window_from AS f, window_to AS t FROM hmrc_snapshots WHERE client_id = ? AND request_key = 'status=F' AND state = 'accepted'`).get(a)).toEqual(daily)
    // Not counted in the client's 8 calls a day.
    expect(callsToday(db, 'sandbox', now()).get(a)).toBe(6)
    // Given once: the next quiet look is an ordinary one.
    calls = []
    clock += 60 * 60_000
    await s.tick()
    expect(calls).toEqual([])
    expect(historyDue(db, 'sandbox', now())).toEqual([])
  })

  it('gives at most 50 clients their history a London day: 51 take two days', async () => {
    const ids = vatClients(51)
    const s = await started()
    clock += 30 * 60_000
    const first = await s.tick()
    expect(first?.applied).toHaveLength(HISTORY_CLIENTS_A_DAY)
    expect(historyDue(db, 'sandbox', now())).toEqual([])
    // The next day, once everything due has been synced, the last one.
    clock = Date.parse('2026-11-10T09:00:00Z')
    await s.tick()
    expect(historyDue(db, 'sandbox', now())).toEqual([ids[50]])
    clock += 30 * 60_000
    const second = await s.tick()
    expect(second?.applied).toEqual([ids[50]])
    expect(ids.every((id) => historyKeys(id).length === HISTORY_WINDOWS)).toBe(true)
  })

  it('reads no history while another client is due, nor at the first look after start', async () => {
    const [a] = vatClients(1)
    const s = schedule()
    await s.tick()
    expect(calls.every((c) => !('history' in c.query))).toBe(true)
    expect(historyKeys(a)).toEqual([])
    // Five hours on, the client is due again: the look syncs it, and its history waits.
    clock += 5 * 3_600_000
    calls = []
    const r = await s.tick()
    expect(r?.applied).toEqual([a])
    expect(calls.some((c) => c.query.status === 'O')).toBe(true)
    expect(historyKeys(a)).toEqual([])
  })
})

describe('the notices after a look (P8.61a; §30.6)', () => {
  let db: Db
  let clock: number
  let connection: number
  let readOnly: boolean
  const warnings: string[] = []

  const now = (): Date => new Date(clock)
  const fetch = async (r: SyncRequest): Promise<SyncResponse> => {
    clock += 100
    if (r.endpoint === OBLIGATIONS_PATH) return { body: JSON.stringify({ obligations: [] }) }
    return { body: r.endpoint === INFORMATION_PATH ? 'null' : r.endpoint === PENALTIES_PATH ? '{}' : JSON.stringify({ liabilities: [], payments: [] }) }
  }
  const schedule = (look?: ScheduleDeps['look']): HmrcSyncSchedule =>
    new HmrcSyncSchedule({
      db: () => db,
      environment: () => 'sandbox',
      deviceId: () => 'device-1',
      now,
      readOnly: () => readOnly,
      look: look ?? ((d, environment, input) => runLook({ db: d, environment, fetch, now, sleep: async (ms) => void (clock += ms), every: () => ({ stop: () => undefined }), pcName: 'PC-1', appVersion: '1.0.0' }, input)),
      after: fakeTimers().after,
      every: fakeTimers().every,
      log: { warn: (m) => void warnings.push(m), error: () => undefined }
    })
  const notices = (kind: string): Array<{ audience: string | null; severity: string; title: string; done_at: string | null }> =>
    db.prepare('SELECT audience, severity, title, done_at FROM notifications WHERE kind = ? ORDER BY id').all(kind) as Array<{
      audience: string | null
      severity: string
      title: string
      done_at: string | null
    }>

  beforeEach(() => {
    db = createTestDb().db
    clock = Date.parse('2026-11-09T09:00:00Z')
    readOnly = false
    warnings.length = 0
    connection = saveConnection(db, { environment: 'sandbox', arn: 'XARN1234567', scopes: ['read:vat'], refreshToken: 'rt-0', grantedAt: now(), connectedBy: 1 }).id
    const id = addClient(db, { code: 'N001' })
    db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run('GB300000001', id)
    db.prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?)`
    ).run(id, connection, 'a'.repeat(64), now().toISOString())
  })

  it('a finished look tells managers, once', async () => {
    const r = await schedule().tick()
    expect(r).toMatchObject({ outcome: 'completed' })
    expect(notices('hmrc.syncFinished')).toEqual([{ audience: 'managers', severity: 'info', title: 'HMRC sync done: 1 client, 0 changes', done_at: null }])
    // An hour on, nobody is due: that look tells no one.
    clock += 3_600_000
    await schedule().syncNow()
    expect(notices('hmrc.syncFinished')).toHaveLength(1)
  })

  it('a look refused because the connection needs reconnecting tells partners and managers, and raises the stale alarm', async () => {
    markNeedsReconnect(db, connection, now())
    const r = await schedule().tick()
    expect(r).toMatchObject({ outcome: 'refused', runId: null })
    expect(notices('hmrc.reconnect')).toEqual([{ audience: 'managers', severity: 'danger', title: 'Reconnect to HMRC', done_at: null }])
    // A connection needing reconnecting is stale too (§29.8).
    expect(notices('hmrc.stale')).toEqual([expect.objectContaining({ audience: 'managers', done_at: null })])
    expect(notices('hmrc.syncFinished')).toEqual([])
  })

  it('tells nobody while read-only, or when no look started; a notice that fails never fails the look', async () => {
    readOnly = true
    expect(await schedule().tick()).toBeNull()
    readOnly = false
    expect(await schedule().afterFiling()).toBeNull()
    expect(db.prepare('SELECT count(*) AS n FROM notifications').get()).toEqual({ n: 0 })
    // A table the notices read is gone: they throw, and the look's result stands.
    const r = await schedule(async () => {
      db.exec('DROP TABLE hmrc_sync_client_results')
      return { runId: 1, outcome: 'completed', stopReason: null, message: null, warning: null, totals: noTotals(), applied: [], held: [], putOff: [] }
    }).tick()
    expect(r).toMatchObject({ outcome: 'completed' })
    expect(warnings).toEqual(['The HMRC sync’s notifications couldn’t be sent; they are tried again after the next look.'])
  })

  it('sends a look’s notices inside its hold of the database, a refused look’s too, and lets go after (07 §53.11, P9.24)', async () => {
    const held: number[] = []
    const s = new HmrcSyncSchedule({
      db: () => {
        held.push(holdCount())
        return db
      },
      environment: () => 'sandbox',
      deviceId: () => 'device-1',
      now,
      // Asked before the look's first read, and again just before its notices.
      readOnly: () => {
        held.push(holdCount())
        return false
      },
      look: (d, environment, input) => runLook({ db: d, environment, fetch, now, sleep: async (ms) => void (clock += ms), every: () => ({ stop: () => undefined }), pcName: 'PC-1', appVersion: '1.0.0' }, input),
      after: fakeTimers().after,
      every: fakeTimers().every
    })
    expect(await s.tick()).toMatchObject({ outcome: 'completed' })
    expect(notices('hmrc.syncFinished')).toHaveLength(1)
    expect(holdCount()).toBe(0)
    markNeedsReconnect(db, connection, now())
    clock += 3_600_000
    expect(await s.syncNow()).toMatchObject({ outcome: 'refused', runId: null })
    expect(notices('hmrc.reconnect')).toHaveLength(1)
    expect(holdCount()).toBe(0)
    expect(held).toEqual([1, 1, 1, 1, 1, 1])
  })
})

describe('the scheduled looks wait while the Mac is offline (P9.75h, M-068)', () => {
  let db: Db
  let clock: number
  let looks: LookInput[]
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!

  const result = (): LookResult => ({ runId: 1, outcome: 'completed', stopReason: null, message: null, warning: null, totals: noTotals(), applied: [], held: [], putOff: [] })
  const lookFake: ScheduleDeps['look'] = async (_db, _env, input) => {
    looks.push(input)
    return result()
  }
  /** Facts for holdBackground: a Mac offline or online. */
  const facts = (online: boolean): MacFacts => ({ isOnline: () => online })

  beforeEach(() => {
    db = createTestDb().db
    clock = Date.parse('2026-11-09T09:00:00Z')
    looks = []
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', realPlatform)
    setMacFacts(null)
    configureHmrcHandlers({})
    stopJobs()
  })

  const schedule = (over: Partial<ScheduleDeps> = {}) => {
    const timers = fakeTimers()
    return new HmrcSyncSchedule({ db: () => db, environment: () => 'sandbox', deviceId: () => 'device-7', now: () => new Date(clock), look: lookFake, after: timers.after, every: timers.every, ...over })
  }

  it('holds a scheduled look while mayRunNow says no, with one line in the log and nothing held; the next one tries again', async () => {
    let may = false
    const warnings: string[] = []
    const s = schedule({ mayRunNow: () => may, log: { warn: (m) => void warnings.push(m), error: () => undefined } })
    s.start()
    expect(await s.tick()).toBeNull()
    expect(await s.afterFiling()).toBeNull()
    expect(looks).toEqual([])
    expect(holdCount()).toBe(0)
    expect(warnings).toEqual(['The scheduled look at HMRC is held while offline; the next one tries again.', 'The scheduled look at HMRC is held while offline; the next one tries again.'])
    // The first look after start is still to come, a catch-up as it would have been.
    expect(s.firstLookPending).toBe(true)
    may = true
    expect(await s.tick()).not.toBeNull()
    expect(looks).toEqual([{ trigger: 'startup', firstLook: true, due: [] }])
    expect(s.firstLookPending).toBe(false)
    expect(warnings).toHaveLength(2)
    s.stop()
  })

  it('never holds a look someone asked for', async () => {
    const id = addClient(db)
    const s = schedule({ mayRunNow: () => false })
    expect(await s.syncNow()).not.toBeNull()
    expect(await s.refreshClient(id)).not.toBeNull()
    expect(looks.map((l) => l.trigger)).toEqual(['manual_all', 'manual_client'])
  })

  it('goes ahead when mayRunNow throws', async () => {
    const s = schedule({
      mayRunNow: () => {
        throw new Error('made up: the network state can’t be read')
      }
    })
    expect(await s.tick()).not.toBeNull()
    expect(looks).toHaveLength(1)
  })

  it('on a Mac, holdBackground holds the scheduled look while offline; on Windows (and Linux) it never does', async () => {
    const mac = schedule({ mayRunNow: () => holdBackground(facts(false), 'darwin') === null })
    expect(await mac.tick()).toBeNull()
    expect(looks).toEqual([])
    for (const platform of ['win32', 'linux'] as const) {
      const other = schedule({ mayRunNow: () => holdBackground(facts(false), platform) === null })
      expect(await other.tick()).not.toBeNull()
    }
    expect(looks.map((l) => l.trigger)).toEqual(['startup', 'startup'])
  })

  it('without mayRunNow runs every look exactly as today', async () => {
    const s = schedule()
    s.start()
    expect(await s.tick()).not.toBeNull()
    expect(await s.afterFiling()).toBeNull()
    expect(await s.tick()).not.toBeNull()
    expect(looks).toEqual([
      { trigger: 'startup', firstLook: true, due: [] },
      { trigger: 'daily', due: [] }
    ])
    s.stop()
  })

  it('the running job’s schedule asks holdBackground: held on a Mac while offline, never on Windows', async () => {
    createTestIpc(db)
    configureHmrcHandlers({ syncLook: lookFake })
    const run = async (platform: NodeJS.Platform, online: boolean): Promise<LookResult | null> => {
      Object.defineProperty(process, 'platform', { ...realPlatform, value: platform })
      setMacFacts(facts(online))
      startJobs({ db, log: createMemoryLogger(), now: () => new Date(clock), emit: () => undefined }, [HMRC_SYNC_JOB])
      try {
        const s = hmrcSyncSchedule()
        expect(s).not.toBeNull()
        return await s!.tick()
      } finally {
        stopJobs()
      }
    }
    expect(await run('darwin', false)).toBeNull()
    expect(looks).toEqual([])
    expect(await run('darwin', true)).not.toBeNull()
    expect(await run('win32', false)).not.toBeNull()
    expect(looks.map((l) => l.trigger)).toEqual(['startup', 'startup'])
  })
})
