/**
 * The HMRC feed setting and the pilot list (P8.63a; 07 §27.1, §28, §29.4;
 * OD-47). The accepted rows and the sign-offs are written straight into the
 * tables and settings as the sync and shadow.ts would leave them, every
 * VAT number and ARN made up; nothing reaches HMRC.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearAllReauth, grantReauth, type ReauthContext } from '@main/auth/reauth'
import { getSetting, setSetting } from '@main/db/settings'
import { confirmHmrcIdentity, HMRC_ACTOR, registerHmrcDeadlineFacts, vatFingerprint } from '@main/integrations/hmrc'
import { OBLIGATIONS_PATH } from '@main/integrations/hmrc/apis/vat'
import { saveConnection } from '@main/integrations/hmrc/connections'
import { KEYS, saveSettings, storedFeedMode } from '@main/integrations/hmrc/settings'
import {
  feedsDeadlines,
  hmrcDeadlineFacts,
  pilotClients,
  previewEnvironmentSwitch,
  previewFeedChange,
  previewPilotChange,
  readFeedSetting,
  setFeed,
  setPilot,
  signOffsThatCount
} from '@main/integrations/hmrc/sync/facts'
import { SIGN_OFF_KEY, type ShadowSignOff, type SignOffScope } from '@main/integrations/hmrc/sync/shadow'
import { shadowPlan } from '@main/integrations/hmrc/sync/service'
import { PARSER_VERSION } from '@main/integrations/hmrc/sync/store'
import { clearDeadlineFactSources, clearHeldPlanRecorders, regenerateDeadlines, registerHeldPlanRecorder, type HeldDeadlinePlan } from '@main/records/compliance'
import { DEADLINE_RULES_VERSION } from '@shared/domain/deadlines'
import { NOW, TODAY, manager, partner, practice, staff, type Practice } from '../../compliance/helpers'

const VRN_A = '100000001'
const VRN_B = '200000002'
const ARN = 'AARN0000001'
const COMPANY = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', vatStagger: '1', assignedToId: staff.id }
const DAY = 86_400_000

/** HMRC's 2026 for a stagger-1 client: Q2 received, Q3 and Q4 outstanding. */
const OBLIGATIONS = [
  { key: '26A2', start: '2026-04-01', end: '2026-06-30', due: '2026-08-07', received: '2026-08-05' },
  { key: '26A3', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', received: null },
  { key: '26A4', start: '2026-10-01', end: '2026-12-31', due: '2027-02-07', received: null }
]

describe('the HMRC feed setting and the pilot list (P8.63a)', () => {
  let p: Practice
  let alder: number
  let birch: number
  const session = 'feed-session'
  const ctx: ReauthContext = { session: { id: session }, now: () => NOW }
  const at = new Date(NOW.getTime() - 30 * DAY).toISOString()

  /** A client fed in production: authorised under the connection, its obligations accepted, its identity confirmed. */
  const fed = async (name: string, vrn: string, companyNumber: string): Promise<number> => {
    const id = await p.client(name, { ...COMPANY, companyNumber, vatNumber: `GB ${vrn}` }, ['vat'])
    p.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at)
         VALUES ('production', ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?, ?)`
      )
      .run(id, vatFingerprint(vrn), at, at, at)
    const insert = p.db.prepare(
      `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES ('production', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const o of OBLIGATIONS) insert.run(id, o.start, o.end, o.due, o.received ? 'fulfilled' : 'open', o.received, o.key, at, at)
    const snap = p.db.prepare(
      `INSERT INTO hmrc_snapshots (environment, client_id, service, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, fetched_at, decided_at)
       VALUES ('production', ?, 'MTD-VAT', ?, ?, ?, ?, '{}', ?, ?, 'accepted', ?, ?)`
    )
    snap.run(id, OBLIGATIONS_PATH, 'status=O', null, null, 'a'.repeat(64), PARSER_VERSION, at, at)
    snap.run(id, OBLIGATIONS_PATH, 'from=2026-01-01&status=F&to=2026-12-31', '2026-01-01', '2026-12-31', 'b'.repeat(64), PARSER_VERSION, at, at)
    confirmHmrcIdentity(p.db, partner, { environment: 'production', clientId: id, now: NOW })
    return id
  }

  /** A sign-off as signOffShadow() records it, `daysAgo` days before now. */
  const signOff = (scope: SignOffScope, clientIds: number[], o: { daysAgo?: number; rulesVersion?: string; parserVersion?: string } = {}): void => {
    const s: ShadowSignOff = {
      environment: 'production',
      scope,
      clientIds,
      runIds: [1],
      by: partner.id,
      byName: partner.name,
      at: new Date(NOW.getTime() - (o.daysAgo ?? 1) * DAY).toISOString(),
      rulesVersion: o.rulesVersion ?? DEADLINE_RULES_VERSION,
      parserVersion: o.parserVersion ?? PARSER_VERSION
    }
    setSetting(p.db, 'hmrc', SIGN_OFF_KEY, [...(getSetting<ShadowSignOff[]>(p.db, 'hmrc', SIGN_OFF_KEY) ?? []), s])
  }
  const tamperBasis = (field: string, value: unknown): void => {
    setSetting(p.db, 'hmrc', KEYS.feedBasis, { ...getSetting<Record<string, unknown>>(p.db, 'hmrc', KEYS.feedBasis), [field]: value })
  }
  const fedClients = (): number[] => [...hmrcDeadlineFacts(p.db, [alder, birch], TODAY, { packaged: true, now: NOW })].filter(([, f]) => f.hmrc?.vat?.state === 'ok').map(([id]) => id)
  const openHmrcRows = (clientId: number): number =>
    (p.db.prepare(`SELECT count(*) AS n FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND status = 'open' AND rule GLOB 'vat.hmrc@*'`).get(clientId) as { n: number }).n

  beforeEach(async () => {
    p = practice()
    clearAllReauth()
    grantReauth(session, NOW)
    registerHmrcDeadlineFacts({ packaged: true })
    setSetting(p.db, 'hmrc', 'environment', 'production')
    saveConnection(p.db, { environment: 'production', arn: ARN, scopes: ['read:vat'], refreshToken: 'refresh-token-1', grantedAt: new Date(at), connectedBy: partner.id })
    alder = await fed('Alder Bakeries Ltd', VRN_A, '01234567')
    birch = await fed('Birch Joinery Ltd', VRN_B, '07654321')
  })
  afterEach(() => {
    clearDeadlineFactSources()
    clearHeldPlanRecorders()
    clearAllReauth()
  })

  it('is off until a partner moves it, and only a partner with the password just entered may', () => {
    expect(feedsDeadlines(p.db, NOW)).toBe('off')
    expect(readFeedSetting(p.db, NOW)).toMatchObject({ mode: 'off', environment: 'production', pilot: [], basis: null })
    expect(fedClients()).toEqual([])
    signOff('all', [alder, birch])
    expect(() => setFeed(p.db, manager, ctx, { mode: 'all', now: NOW })).toThrow(/Only a partner/)
    clearAllReauth()
    expect(() => setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })).toThrow(/enter your password again/)
    grantReauth(session, NOW)
    expect(() => setFeed(p.db, partner, ctx, { mode: 'everyone' as never, now: NOW })).toThrow(/Choose off/)
    expect(setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })).toEqual({ mode: 'all', frozen: 0 })
    expect(feedsDeadlines(p.db, NOW)).toBe('all')
    expect(readFeedSetting(p.db, NOW).basis).toEqual({ environment: 'production', arns: [ARN], parserVersion: PARSER_VERSION, rulesVersion: DEADLINE_RULES_VERSION })
    expect(fedClients().sort()).toEqual([alder, birch].sort())
    expect(p.audit('hmrc.setFeed')).toHaveLength(1)
  })

  it('refuses a move without a recorded sign-off that counts', () => {
    expect(() => setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })).toThrow(/signed off for every client/)
    // A pilot sign-off does not cover every client.
    signOff('pilot', [alder])
    expect(() => setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })).toThrow(/signed off for every client/)
    // An empty pilot is refused; a pilot client needs a sign-off that covers it.
    expect(() => setFeed(p.db, partner, ctx, { mode: 'pilot', now: NOW })).toThrow(/Add clients to the pilot/)
    expect(() => setPilot(p.db, partner, ctx, { add: [birch], now: NOW })).toThrow(/isn’t signed off for Birch Joinery Ltd/)
    expect(pilotClients(p.db)).toEqual([])
    // A sign-off made with other rules or another parser, or before the connection, does not count.
    signOff('pilot', [birch], { rulesVersion: '2000.01' })
    signOff('pilot', [birch], { parserVersion: 'vat-0.9/1' })
    signOff('pilot', [birch], { daysAgo: 40 })
    expect(() => setPilot(p.db, partner, ctx, { add: [birch], now: NOW })).toThrow(/isn’t signed off/)
    expect(storedFeedMode(p.db)).toBe('off')
    expect(p.audit('hmrc.setFeed')).toEqual([])
  })

  it('keeps the pilot list on the relationships, and pilot feeds only the clients on it', () => {
    signOff('pilot', [alder])
    expect(setPilot(p.db, partner, ctx, { add: [alder], now: NOW })).toEqual({ added: 1, removed: 0, frozen: 0 })
    expect(pilotClients(p.db)).toEqual([alder])
    expect(p.db.prepare(`SELECT client_id, feeds_deadlines FROM hmrc_relationships ORDER BY client_id`).all()).toEqual([
      { client_id: alder, feeds_deadlines: 1 },
      { client_id: birch, feeds_deadlines: 0 }
    ])
    expect(fedClients()).toEqual([])
    expect(setFeed(p.db, partner, ctx, { mode: 'pilot', now: NOW }).mode).toBe('pilot')
    expect(fedClients()).toEqual([alder])
    expect(p.audit('hmrc.setPilot')[0].summary).toBe('Added Alder Bakeries Ltd (CL0001) to HMRC’s pilot')
    // Moving to all still needs a sign-off for every client.
    expect(() => setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })).toThrow(/signed off for every client/)
  })

  it('reports the rows that would be frozen before the switch, the environment switch and a removal from the pilot', () => {
    signOff('all', [alder, birch])
    setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })
    regenerateDeadlines(p.db, alder, { actor: HMRC_ACTOR, now: NOW, trigger: 'sync' })
    regenerateDeadlines(p.db, birch, { actor: HMRC_ACTOR, now: NOW, trigger: 'sync' })
    expect(openHmrcRows(alder)).toBe(2)
    expect(openHmrcRows(birch)).toBe(2)
    expect(previewFeedChange(p.db, 'off', { now: NOW })).toEqual({ frozen: 4 })
    expect(previewFeedChange(p.db, 'all', { now: NOW })).toEqual({ frozen: 0 })
    expect(previewEnvironmentSwitch(p.db, { now: NOW })).toEqual({ frozen: 4 })
    // To the pilot with only Alder on it: Birch's two rows would freeze.
    signOff('pilot', [alder])
    setPilot(p.db, partner, ctx, { add: [alder], now: NOW })
    expect(previewFeedChange(p.db, 'pilot', { now: NOW })).toEqual({ frozen: 2 })
    expect(setFeed(p.db, partner, ctx, { mode: 'pilot', now: NOW })).toEqual({ mode: 'pilot', frozen: 2 })
    expect(previewPilotChange(p.db, [alder], { now: NOW })).toEqual({ frozen: 2 })
    expect(setPilot(p.db, partner, ctx, { remove: [alder], now: NOW })).toEqual({ added: 0, removed: 1, frozen: 2 })
    expect(fedClients()).toEqual([])
    // Nothing HMRC made is deleted by the switch.
    expect(openHmrcRows(alder)).toBe(2)
    expect(setFeed(p.db, partner, ctx, { mode: 'off', now: NOW })).toEqual({ mode: 'off', frozen: 0 })
  })

  it('returns to off on an environment switch, and the sign-off before it no longer counts', () => {
    signOff('all', [alder, birch])
    setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })
    saveSettings(p.db, partner, { environment: 'sandbox' }, NOW)
    expect(storedFeedMode(p.db)).toBe('off')
    expect(getSetting(p.db, 'hmrc', KEYS.feedBasis)).toBeNull()
    expect(getSetting(p.db, 'hmrc', KEYS.feedResetAt)).toBe(NOW.toISOString())
    expect(p.audit('hmrc.settings')[0].summary).toMatch(/who HMRC feeds the deadlines of/)
    saveSettings(p.db, partner, { environment: 'production' }, NOW)
    expect(feedsDeadlines(p.db, NOW)).toBe('off')
    expect(signOffsThatCount(p.db)).toEqual([])
    expect(() => setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })).toThrow(/signed off for every client/)
  })

  it('returns to off when the ARN differs', () => {
    signOff('all', [alder, birch])
    setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })
    saveConnection(p.db, { environment: 'production', arn: 'BARN0000002', scopes: ['read:vat'], refreshToken: 'refresh-token-2', grantedAt: NOW, connectedBy: partner.id })
    expect(feedsDeadlines(p.db, NOW)).toBe('off')
    expect(storedFeedMode(p.db)).toBe('off')
    expect(fedClients()).toEqual([])
    expect(p.audit('hmrc.feedReset')[0].summary).toMatch(/agent services account \(ARN\) changed/)
    // The sign-off was made before the new ARN was connected.
    expect(signOffsThatCount(p.db)).toEqual([])
  })

  it('returns to off on a parser change', () => {
    signOff('all', [alder, birch])
    setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })
    tamperBasis('parserVersion', 'vat-0.9/1')
    expect(feedsDeadlines(p.db, NOW)).toBe('off')
    expect(p.audit('hmrc.feedReset')[0].summary).toMatch(/HMRC’s answers are read/)
  })

  it('leaves the setting off after a bump in the rules, until the next sign-off', () => {
    signOff('all', [alder, birch])
    setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })
    // The setting was moved on under the rules before the bump.
    tamperBasis('rulesVersion', '2000.01')
    expect(feedsDeadlines(p.db, NOW)).toBe('off')
    // The move ran the rules at once (P8.63h); off again, nothing more is added and what HMRC made is frozen, not deleted.
    const made = openHmrcRows(alder)
    regenerateDeadlines(p.db, alder, { actor: HMRC_ACTOR, now: NOW, trigger: 'sync' })
    expect(openHmrcRows(alder)).toBe(made)
    expect(storedFeedMode(p.db)).toBe('off')
    expect(p.audit('hmrc.feedReset')).toHaveLength(1)
    expect(p.audit('hmrc.feedReset')[0].summary).toMatch(/deadline rules changed/)
    // The sign-off before the reset no longer counts; a new one does.
    expect(() => setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })).toThrow(/signed off for every client/)
    signOff('all', [alder, birch], { daysAgo: -1 / 24 })
    expect(setFeed(p.db, partner, ctx, { mode: 'all', now: NOW }).mode).toBe('all')
  })

  it('resets a pilot or all saved without its basis to off, audited "no basis", and the shadow look still plans (P8.63g)', () => {
    // A hand edit, a restore or an older copy: the mode with nothing it was moved on under.
    setSetting(p.db, 'hmrc', KEYS.feedsDeadlines, 'all')
    expect(feedsDeadlines(p.db, NOW)).toBe('off')
    expect(storedFeedMode(p.db)).toBe('off')
    expect(fedClients()).toEqual([])
    const reset = p.audit('hmrc.feedReset')
    expect(reset).toHaveLength(1)
    expect(reset[0].after).toMatchObject({ mode: 'off', reason: 'no basis' })
    setSetting(p.db, 'hmrc', KEYS.feedsDeadlines, 'pilot')
    expect(feedsDeadlines(p.db, NOW)).toBe('off')
    expect(p.audit('hmrc.feedReset')).toHaveLength(2)
    // The shadow look works as if every client were fed, writing nothing: no setting, no reset.
    expect(shadowPlan(p.db, 'production', alder, NOW)).not.toBeNull()
    expect(storedFeedMode(p.db)).toBe('off')
    expect(getSetting(p.db, 'hmrc', KEYS.feedBasis)).toBeNull()
    expect(p.audit('hmrc.feedReset')).toHaveLength(2)
  })

  describe('runs the rules when the setting or the environment changes (P8.63h)', () => {
    const held: HeldDeadlinePlan[] = []
    const openVat = (clientId: number): number =>
      (p.db.prepare(`SELECT count(*) AS n FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND status = 'open'`).get(clientId) as { n: number }).n
    /** HMRC's Q3 return is the client's final one: the rows the rules projected after it go, which the breaker holds. */
    const finalAfterQ3 = (clientId: number): void => {
      p.db.prepare(`UPDATE vat_obligations SET period_key = '9999' WHERE client_id = ? AND period_end = '2026-09-30'`).run(clientId)
      p.db.prepare(`DELETE FROM vat_obligations WHERE client_id = ? AND period_end > '2026-09-30'`).run(clientId)
    }
    beforeEach(() => {
      held.length = 0
      registerHeldPlanRecorder('test', (_db, plan) => held.push(plan))
    })

    it('a feed move re-plans every client HMRC knows, and a plan held is recorded under feed_setting', () => {
      finalAfterQ3(alder)
      signOff('all', [alder, birch])
      setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })
      // Both clients' HMRC rows are in place at once, not at the next check or look.
      expect(openHmrcRows(birch)).toBe(2)
      expect(held.map((h) => [h.trigger, h.clientId])).toEqual([['feed_setting', alder]])
      expect(held[0]!.held).toBeGreaterThan(0)
    })

    it('a pilot change re-plans the clients added, under feed_setting', () => {
      finalAfterQ3(alder)
      signOff('pilot', [alder, birch])
      setPilot(p.db, partner, ctx, { add: [birch], now: NOW })
      setFeed(p.db, partner, ctx, { mode: 'pilot', now: NOW })
      expect(openHmrcRows(birch)).toBe(2)
      expect(openHmrcRows(alder)).toBe(0)
      expect(held).toEqual([])
      setPilot(p.db, partner, ctx, { add: [alder], now: NOW })
      expect(held.map((h) => [h.trigger, h.clientId])).toEqual([['feed_setting', alder]])
    })

    it('an environment switch re-plans every client HMRC knows at once', () => {
      signOff('all', [alder, birch])
      setFeed(p.db, partner, ctx, { mode: 'all', now: NOW })
      // Rows lost since the last run: the switch puts them back, without waiting for the next check.
      p.db.prepare(`DELETE FROM deadlines WHERE client_id IN (?, ?) AND kind = 'vat_return' AND rule NOT GLOB 'vat.hmrc@*'`).run(alder, birch)
      const before = [openVat(alder), openVat(birch)]
      const audited = p.audit('deadlines.regenerate').length
      saveSettings(p.db, partner, { environment: 'sandbox' }, NOW)
      expect(p.audit('deadlines.regenerate').length).toBeGreaterThan(audited)
      expect(openVat(alder)).toBeGreaterThan(before[0]!)
      expect(openVat(birch)).toBeGreaterThan(before[1]!)
      // Off now: nothing passes through the breaker, so nothing is held.
      expect(held).toEqual([])
    })
  })
})
