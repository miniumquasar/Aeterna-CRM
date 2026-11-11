/**
 * HMRC's fact source and actor (P8.59; 07 §27.1, §26.1, §28; OD-47, OD-48,
 * OD-49). The sync's accepted rows are written straight into the tables as
 * the store would leave them, every VAT number made up; nothing reaches
 * HMRC. The deadlines are worked out by compliance through the registered
 * source, as the app does.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearDeadlineFactSources, regenerateDeadlines } from '@main/records/compliance'
import { getSetting, setSetting } from '@main/db/settings'
import { OBLIGATIONS_PATH } from '@main/integrations/hmrc/apis/vat'
import {
  FACT_KEYS,
  HMRC_ACTOR,
  changedIssueKey,
  confirmHmrcIdentity,
  feedsDeadlines,
  groupIssueKey,
  hmrcDeadlineFacts,
  nameVatFilingClient,
  registerHmrcDeadlineFacts,
  reviewHmrcIdentities,
  sharedIssueKey,
  vatFingerprint,
  type FeedMode
} from '@main/integrations/hmrc'
import type { HmrcEnvironment } from '@main/integrations/hmrc/config'
import { lastAcceptedSyncs, lastGoodSyncs } from '@main/integrations/hmrc/sync/ledger'
import { NOW, TODAY, partner, practice, staff, type Practice } from '../../compliance/helpers'
import { feedBasis as savedFeedBasis } from '@main/integrations/hmrc/sync/facts'
import { currentEnvironment as savedFeedEnvironment } from '@main/integrations/hmrc/settings'

const VRN_A = '100000001'
const VRN_B = '200000002'
const COMPANY = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', vatStagger: '1', assignedToId: staff.id }

/** HMRC's 2026 for a stagger-1 client: Q2 received, Q3 and Q4 outstanding. */
const OBLIGATIONS = [
  { key: '26A2', start: '2026-04-01', end: '2026-06-30', due: '2026-08-07', received: '2026-08-05' },
  { key: '26A3', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', received: null },
  { key: '26A4', start: '2026-10-01', end: '2026-12-31', due: '2027-02-07', received: null }
]

describe('HMRC’s deadline fact source (P8.59)', () => {
  let p: Practice
  let alder: number

  const at = NOW.toISOString()
  /** Switches the environment; a feed setting on is moved on again under it, as a fresh sign-off would. */
  const env = (e: HmrcEnvironment): void => {
    setSetting(p.db, 'hmrc', 'environment', e)
    if (getSetting(p.db, 'hmrc', 'feeds_deadlines_basis') !== null) setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', savedFeedBasis(p.db, e))
  }
  const mode = (m: FeedMode): void => {
    setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, m)
    setSetting(p.db, 'hmrc', 'feeds_deadlines_basis', m === 'off' ? null : savedFeedBasis(p.db, savedFeedEnvironment(p.db)))
  }

  /** The relationship an authorisation check leaves for the number (the fingerprint of `vrn`). */
  const relationship = (clientId: number, vrn: string, o: { environment?: HmrcEnvironment; state?: string; pilot?: boolean } = {}): void => {
    p.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at)
         VALUES (?, ?, 'MTD-VAT', NULL, ?, ?, ?, ?, ?)`
      )
      .run(o.environment ?? 'production', clientId, vatFingerprint(vrn), o.state ?? 'ok', at, at, at)
  }
  const pilot = (clientId: number): void => {
    p.db.prepare(`UPDATE hmrc_relationships SET feeds_deadlines = 1 WHERE client_id = ? AND identity_confirmed_at IS NOT NULL`).run(clientId)
  }

  /** The accepted obligations, and the accepted open and windowed fetches that make the window complete. */
  const accepted = (clientId: number, environment: HmrcEnvironment = 'production', list = OBLIGATIONS): void => {
    const insert = p.db.prepare(
      `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const o of list) insert.run(environment, clientId, o.start, o.end, o.due, o.received ? 'fulfilled' : 'open', o.received, o.key, at, at)
    const snap = p.db.prepare(
      `INSERT INTO hmrc_snapshots (environment, client_id, service, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, fetched_at, decided_at)
       VALUES (?, ?, 'MTD-VAT', ?, ?, ?, ?, '{}', ?, 'vat-1.0/1', 'accepted', ?, ?)`
    )
    snap.run(environment, clientId, OBLIGATIONS_PATH, 'status=O', null, null, 'a'.repeat(64), at, at)
    snap.run(environment, clientId, OBLIGATIONS_PATH, 'from=2026-01-01&status=F&to=2026-12-31', '2026-01-01', '2026-12-31', 'b'.repeat(64), at, at)
  }

  const facts = (ids: number[], o: { packaged?: boolean } = {}) => hmrcDeadlineFacts(p.db, ids, TODAY, { packaged: o.packaged ?? true })
  const regenerate = (clientId: number) => regenerateDeadlines(p.db, clientId, { actor: HMRC_ACTOR, now: NOW, trigger: 'sync' })
  const vatRows = (clientId: number) =>
    p.db.prepare(`SELECT id, period_end, status, rule FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end`).all(clientId) as Array<{
      id: number
      period_end: string
      status: string
      rule: string
    }>
  const hmrcRows = (clientId: number) => vatRows(clientId).filter((r) => r.rule.startsWith('vat.hmrc@'))
  const issue = (key: string) => p.db.prepare('SELECT kind, status, title FROM data_issues WHERE dedupe_key = ?').get(key) as { kind: string; status: string; title: string } | undefined
  const confirm = (clientId: number, environment: HmrcEnvironment = 'production') => confirmHmrcIdentity(p.db, partner, { environment, clientId, now: NOW })

  /** A client fed in production: authorised, confirmed, its obligations accepted, every client fed. */
  const fed = (clientId: number, vrn: string): void => {
    relationship(clientId, vrn)
    accepted(clientId)
    confirm(clientId)
  }

  beforeEach(async () => {
    p = practice()
    registerHmrcDeadlineFacts({ packaged: true })
    env('production')
    mode('all')
    alder = await p.client('Alder Bakeries Ltd', { ...COMPANY, companyNumber: '01234567', vatNumber: `GB ${VRN_A}` }, ['vat'])
  })
  afterEach(() => {
    clearDeadlineFactSources()
  })

  it('exports HMRC_ACTOR from the integration’s index, and registers the source compliance reads', () => {
    expect(HMRC_ACTOR).toEqual({ kind: 'system', name: 'HMRC' })
    fed(alder, VRN_A)
    expect(hmrcRows(alder)).toEqual([])
    regenerate(alder)
    expect(hmrcRows(alder).map((r) => [r.period_end, r.status])).toEqual([
      ['2026-06-30', 'filed'],
      ['2026-09-30', 'open'],
      ['2026-12-31', 'open']
    ])
    expect(p.audit('hmrc.confirmIdentity')).toHaveLength(1)
  })

  it('gives the accepted obligations of the active environment with the window fetched in full, and no period key', () => {
    fed(alder, VRN_A)
    const vat = facts([alder]).get(alder)?.hmrc?.vat
    expect(vat?.state).toBe('ok')
    expect(vat?.complete).toEqual({ from: '2026-01-01', to: '2026-12-31' })
    expect(vat?.obligations.map((o) => [o.end, o.status, o.received, o.marker])).toEqual([
      ['2026-06-30', 'fulfilled', '2026-08-05', null],
      ['2026-09-30', 'open', null, null],
      ['2026-12-31', 'open', null, null]
    ])
    expect(JSON.stringify(vat)).not.toMatch(/26A/)
  })

  it('marks 9999 final and 0000 outside, and leaves out an obligation HMRC no longer lists', () => {
    relationship(alder, VRN_A)
    accepted(alder, 'production', [
      { key: '9999', start: '2026-10-01', end: '2026-11-15', due: '2026-12-31', received: null },
      { key: '0000', start: '2026-01-01', end: '2026-12-31', due: '2027-02-07', received: null },
      { key: '26A3', start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', received: null }
    ])
    p.db.prepare("UPDATE vat_obligations SET gone_since = last_seen_at WHERE period_key = '26A3'").run()
    confirm(alder)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.obligations.map((o) => [o.end, o.marker])).toEqual([
      ['2026-11-15', 'final'],
      ['2026-12-31', 'outside']
    ])
  })

  it('carries the London day HMRC stopped listing an obligation, and null for one it lists (P8.59d)', () => {
    fed(alder, VRN_A)
    // Gone at 23:30 on 7 November and 00:30 on the 8th (UTC): London is on GMT then, so the 7th and the 8th.
    p.db.prepare("UPDATE vat_obligations SET last_seen_at = '2026-11-07T23:30:00.000Z', gone_since = '2026-11-07T23:30:00.000Z' WHERE period_key = '26A3'").run()
    p.db.prepare("UPDATE vat_obligations SET first_seen_at = '2026-11-01T09:00:00.000Z', last_seen_at = '2026-11-08T00:30:00.000Z', gone_since = '2026-11-08T00:30:00.000Z' WHERE period_key = '26A4'").run()
    const vat = facts([alder]).get(alder)?.hmrc?.vat
    expect(vat?.obligations.map((o) => [o.end, o.goneSince])).toEqual([['2026-06-30', null]])
    expect(vat?.gone?.map((o) => [o.end, o.status, o.goneSince])).toEqual([
      ['2026-09-30', 'open', '2026-11-07'],
      ['2026-12-31', 'open', '2026-11-08']
    ])
    // Listed again: back in the obligations, its day cleared, and no gone list.
    p.db.prepare('UPDATE vat_obligations SET gone_since = NULL').run()
    const back = facts([alder]).get(alder)?.hmrc?.vat
    expect(back?.obligations.map((o) => [o.end, o.goneSince])).toEqual([
      ['2026-06-30', null],
      ['2026-09-30', null],
      ['2026-12-31', null]
    ])
    expect(back).not.toHaveProperty('gone')
  })

  it('keeps a stopped feed’s gone obligations with their day', () => {
    fed(alder, VRN_A)
    regenerate(alder)
    p.db.prepare("UPDATE vat_obligations SET gone_since = '2026-11-08T10:00:00.000Z' WHERE period_key = '26A4'").run()
    mode('off')
    const vat = facts([alder]).get(alder)?.hmrc?.vat
    expect(vat?.state).toBe('stopped')
    expect(vat?.gone?.map((o) => [o.end, o.goneSince])).toEqual([['2026-12-31', '2026-11-08']])
  })

  it('gives no window for half a pair, or for a refusal', () => {
    fed(alder, VRN_A)
    p.db.prepare("DELETE FROM hmrc_snapshots WHERE window_from IS NULL").run()
    expect(facts([alder]).get(alder)?.hmrc?.vat?.complete).toBeNull()
    p.db.prepare("UPDATE hmrc_relationships SET state = 'not_authorised'").run()
    expect(facts([alder]).get(alder)?.hmrc?.vat).toMatchObject({ state: 'not_authorised', complete: null })
  })

  it('gives empty facts for sandbox rows while production is active', () => {
    relationship(alder, VRN_A, { environment: 'sandbox' })
    accepted(alder, 'sandbox')
    confirm(alder, 'sandbox')
    expect(facts([alder]).size).toBe(0)
    regenerate(alder)
    expect(hmrcRows(alder)).toEqual([])
  })

  it('never feeds a packaged build from the sandbox; a development build may', () => {
    env('sandbox')
    relationship(alder, VRN_A, { environment: 'sandbox' })
    accepted(alder, 'sandbox')
    confirm(alder, 'sandbox')
    expect(facts([alder], { packaged: true }).size).toBe(0)
    expect(facts([alder], { packaged: false }).get(alder)?.hmrc?.vat?.state).toBe('ok')
  })

  it('follows hmrc.feedsDeadlines: off feeds nobody, pilot only the pilot list, all every authorised client', async () => {
    const birch = await p.client('Birch Joinery Ltd', { ...COMPANY, companyNumber: '07654321', vatNumber: VRN_B }, ['vat'])
    fed(alder, VRN_A)
    fed(birch, VRN_B)
    mode('off')
    expect(feedsDeadlines(p.db)).toBe('off')
    expect(facts([alder, birch]).size).toBe(0)
    mode('pilot')
    expect(facts([alder, birch]).size).toBe(0)
    pilot(birch)
    expect([...facts([alder, birch]).keys()]).toEqual([birch])
    mode('all')
    expect([...facts([alder, birch]).keys()].sort()).toEqual([alder, birch].sort())
    setSetting(p.db, 'hmrc', FACT_KEYS.feedsDeadlines, 'everyone')
    expect(feedsDeadlines(p.db)).toBe('off')
  })

  it('starts a feed only after a person has confirmed the identity, and only a manager or partner may', () => {
    relationship(alder, VRN_A)
    accepted(alder)
    expect(facts([alder]).size).toBe(0)
    expect(() => confirmHmrcIdentity(p.db, staff, { environment: 'production', clientId: alder, now: NOW })).toThrow(/manager or partner/)
    confirm(alder)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.state).toBe('ok')
  })

  it('refuses a confirmation with no authorisation check for the number the client has now', () => {
    relationship(alder, VRN_B)
    expect(() => confirm(alder)).toThrow(/authorisation/)
  })

  it('gives two clients sharing a VRN no deadlines until one is chosen, then flags the other a VAT group member', async () => {
    const group = await p.client('Alder Group Holdings Ltd', { ...COMPANY, companyNumber: '07777777', vatNumber: VRN_A }, ['vat'])
    for (const id of [alder, group]) fed(id, VRN_A)
    expect(facts([alder, group]).size).toBe(0)
    for (const id of [alder, group]) {
      regenerate(id)
      expect(hmrcRows(id)).toEqual([])
      expect(issue(sharedIssueKey(id))).toMatchObject({ kind: 'vat_number_shared', status: 'open', title: 'This VAT number is on 2 clients. Choose the one that files.' })
    }

    expect(() => nameVatFilingClient(p.db, staff, { clientId: group, now: NOW })).toThrow(/manager or partner/)
    nameVatFilingClient(p.db, partner, { clientId: group, now: NOW })
    expect([...facts([alder, group]).keys()]).toEqual([group])
    regenerate(group)
    regenerate(alder)
    expect(hmrcRows(group)).toHaveLength(3)
    expect(hmrcRows(alder)).toEqual([])
    expect(issue(sharedIssueKey(alder))?.status).toBe('resolved')
    expect(issue(sharedIssueKey(group))?.status).toBe('resolved')
    expect(issue(groupIssueKey(alder))).toMatchObject({ kind: 'vat_group_member', status: 'open', title: expect.stringMatching(/^VAT group member \(files under Alder Group Holdings Ltd/) })
    expect(issue(groupIssueKey(group))).toBeUndefined()
    expect(p.audit('hmrc.nameVatFiler')).toHaveLength(1)
  })

  it('raises the shared issue when a second client takes the number, and resolves it when that client leaves', async () => {
    fed(alder, VRN_A)
    regenerate(alder)
    const second =await p.client('Alder Two Ltd', { ...COMPANY, companyNumber: '07888888', vatNumber: VRN_A }, ['vat'])
    expect(issue(sharedIssueKey(alder))?.status).toBe('open')
    expect(facts([alder]).get(alder)?.hmrc?.vat?.state).toBe('stopped')
    await p.ok('partner', 'clients.update', { id: second, values: { vatNumber: VRN_B } })
    expect(issue(sharedIssueKey(alder))?.status).toBe('resolved')
    expect(facts([alder]).get(alder)?.hmrc?.vat?.state).toBe('ok')
  })

  it('re-plans the other sharer at once when one sharer’s VAT number changes (P8.59g)', async () => {
    fed(alder, VRN_A)
    const second = await p.client('Alder Two Ltd', { ...COMPANY, companyNumber: '07888888', vatNumber: VRN_A }, ['vat'])
    regenerate(alder)
    expect(issue(sharedIssueKey(alder))?.status).toBe('open')
    expect(hmrcRows(alder)).toEqual([])
    // No regenerate(alder) here: the change to the other client re-plans Alder in the same change.
    await p.ok('partner', 'clients.update', { id: second, values: { vatNumber: VRN_B } })
    expect(issue(sharedIssueKey(alder))?.status).toBe('resolved')
    expect(issue(sharedIssueKey(second))?.status).toBe('resolved')
    expect(hmrcRows(alder).map((r) => [r.period_end, r.status])).toEqual([
      ['2026-06-30', 'filed'],
      ['2026-09-30', 'open'],
      ['2026-12-31', 'open']
    ])
  })

  it('reviewHmrcIdentities returns the clients whose shared or group state changed (P8.59g)', async () => {
    const second = await p.client('Alder Two Ltd', { ...COMPANY, companyNumber: '07888888', vatNumber: VRN_A }, ['vat'])
    expect(reviewHmrcIdentities(p.db, NOW).replan).toEqual([])
    p.db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(VRN_B, second)
    expect(reviewHmrcIdentities(p.db, NOW).replan).toEqual([alder, second].sort((a, b) => a - b))
    expect(reviewHmrcIdentities(p.db, NOW).replan).toEqual([])
  })

  it('keeps a stopped feed’s last accepted obligations, frozen, when the setting goes off', () => {
    fed(alder, VRN_A)
    regenerate(alder)
    mode('off')
    const vat = facts([alder]).get(alder)?.hmrc?.vat
    expect(vat).toMatchObject({ state: 'stopped', complete: null })
    expect(vat?.obligations).toHaveLength(3)
    const before = vatRows(alder)
    regenerate(alder)
    expect(vatRows(alder)).toEqual(before)
  })

  it('a changed VAT number deletes nothing, flags HMRC’s rows and starts no feed until confirmed', async () => {
    fed(alder, VRN_A)
    regenerate(alder)
    const before = hmrcRows(alder)
    expect(before).toHaveLength(3)

    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: VRN_B } })
    expect(hmrcRows(alder)).toEqual(before)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.state).toBe('stopped')
    for (const r of before) expect(issue(changedIssueKey(alder, r.id))).toMatchObject({ kind: 'hmrc_identifier_changed', status: 'open' })
    expect(issue(changedIssueKey(alder, before[0]!.id))?.title).toMatch(/^From the previous VAT number/)

    // The next authorisation check writes the new number's fingerprint: still no feed until a person confirms.
    p.db.prepare('UPDATE hmrc_relationships SET identifier_fp = ? WHERE client_id = ?').run(vatFingerprint(VRN_B), alder)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.state).toBe('stopped')
    regenerate(alder)
    expect(hmrcRows(alder)).toEqual(before)

    confirm(alder)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.state).toBe('ok')
    // The flags stay for a person to check after the new number is confirmed.
    reviewHmrcIdentities(p.db, NOW)
    expect(issue(changedIssueKey(alder, before[1]!.id))?.status).toBe('open')
  })

  const confirmedRow = (clientId: number) =>
    p.db.prepare(`SELECT identity_confirmed_by AS who, identity_confirmed_at AS at, identity_confirmed_fp AS fp, identifier_fp AS number FROM hmrc_relationships WHERE client_id = ?`).get(clientId) as {
      who: number | null
      at: string | null
      fp: string | null
      number: string | null
    }
  const filers = () => getSetting<Record<string, number>>(p.db, 'hmrc', FACT_KEYS.vatFilers)

  it('keeps the confirmation on the relationship row: who, when and the number’s fingerprint, and nothing in settings (OD-72, P8.59k)', () => {
    relationship(alder, VRN_A)
    accepted(alder)
    expect(confirmedRow(alder)).toMatchObject({ who: null, at: null, fp: null })
    confirm(alder)
    expect(confirmedRow(alder)).toEqual({ who: partner.id, at, fp: vatFingerprint(VRN_A), number: vatFingerprint(VRN_A) })
    expect(getSetting(p.db, 'hmrc', 'identity_confirmations') ?? null).toBeNull()
    expect(FACT_KEYS).not.toHaveProperty('identities')
  })

  it('feeds a client only while the fingerprint confirmed is its number’s now, whatever a settings map says (P8.59k)', async () => {
    fed(alder, VRN_A)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.state).toBe('ok')
    regenerate(alder)
    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: VRN_B } })
    // The next authorisation check writes the new number on the row; the confirmation is still the old number's.
    p.db.prepare('UPDATE hmrc_relationships SET identifier_fp = ? WHERE client_id = ?').run(vatFingerprint(VRN_B), alder)
    expect(confirmedRow(alder)).toMatchObject({ fp: vatFingerprint(VRN_A), number: vatFingerprint(VRN_B) })
    // A map left behind by an older copy is not read.
    setSetting(p.db, 'hmrc', 'identity_confirmations', { [`production:${alder}:MTD-VAT`]: vatFingerprint(VRN_B) })
    expect(facts([alder]).get(alder)?.hmrc?.vat?.state).toBe('stopped')
    confirm(alder)
    expect(confirmedRow(alder).fp).toBe(vatFingerprint(VRN_B))
    expect(facts([alder]).get(alder)?.hmrc?.vat?.state).toBe('ok')
    expect(p.audit('hmrc.confirmIdentity')).toHaveLength(2)
  })

  it('forgets the filing choice when the named filer is deleted, and flags the others shared again at once (P8.59k)', async () => {
    const two = await p.client('Alder Two Ltd', { ...COMPANY, companyNumber: '07888888', vatNumber: VRN_A }, ['vat'])
    const filer = await p.client('Alder Group Holdings Ltd', { ...COMPANY, companyNumber: '07777777', vatNumber: VRN_A }, ['vat'])
    for (const id of [alder, two]) fed(id, VRN_A)
    nameVatFilingClient(p.db, partner, { clientId: filer, now: NOW })
    expect(filers()).toEqual({ [vatFingerprint(VRN_A)!]: filer })
    for (const id of [alder, two]) {
      expect(issue(groupIssueKey(id))?.status).toBe('open')
      expect(issue(sharedIssueKey(id))?.status).toBe('resolved')
    }
    await p.ok('partner', 'clients.delete', { id: filer })
    expect(filers()).toEqual({})
    for (const id of [alder, two]) {
      expect(issue(groupIssueKey(id))?.status).toBe('resolved')
      expect(issue(sharedIssueKey(id))).toMatchObject({ kind: 'vat_number_shared', status: 'open', title: 'This VAT number is on 2 clients. Choose the one that files.' })
    }
    expect(facts([alder, two]).size).toBe(0)
  })

  it('forgets the filing choice when the named filer’s VAT number changes, and feeds the one client left on it at once (P8.59k)', async () => {
    const filer = await p.client('Alder Group Holdings Ltd', { ...COMPANY, companyNumber: '07777777', vatNumber: VRN_A }, ['vat'])
    fed(alder, VRN_A)
    nameVatFilingClient(p.db, partner, { clientId: filer, now: NOW })
    expect(issue(groupIssueKey(alder))?.status).toBe('open')
    expect(hmrcRows(alder)).toEqual([])
    await p.ok('partner', 'clients.update', { id: filer, values: { vatNumber: VRN_B } })
    expect(filers()).toEqual({})
    expect(issue(groupIssueKey(alder))?.status).toBe('resolved')
    // Re-planned in the same change (P8.59g's listener), not at the next check.
    expect(hmrcRows(alder)).toHaveLength(3)
  })

  /** A look that started at `startedAt` and left the client with `outcome` in the ledger. */
  const synced = (clientId: number, startedAt: string, outcome = 'applied', environment: HmrcEnvironment = 'production', runOutcome = 'completed'): void => {
    const run = p.db
      .prepare(
        `INSERT INTO hmrc_sync_runs (environment, trigger_kind, pc_name, started_at, heartbeat_at, finished_at, outcome, rules_version, parser_version, app_version)
         VALUES (?, 'daily', 'PC-1', ?, ?, ?, ?, 'r1', 'p1', '0.0.0')`
      )
      .run(environment, startedAt, startedAt, startedAt, runOutcome).lastInsertRowid
    p.db
      .prepare(`INSERT INTO hmrc_sync_client_results (run_id, environment, client_id, service, outcome, error_code) VALUES (?, ?, ?, 'MTD-VAT', ?, ?)`)
      .run(run, environment, clientId, outcome, outcome === 'failed' ? 'SERVER_ERROR' : null)
  }
  const hmrcBasis = (clientId: number) =>
    p.db.prepare(`SELECT status, basis FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND rule GLOB 'vat.hmrc@*' ORDER BY period_end`).all(clientId) as Array<{
      status: string
      basis: string
    }>

  it('gives each feed the London day of the client’s last good sync, or null when it has none (P8.59b)', async () => {
    const birch = await p.client('Birch Joinery Ltd', { ...COMPANY, companyNumber: '07654321', vatNumber: VRN_B }, ['vat'])
    fed(alder, VRN_A)
    fed(birch, VRN_B)
    // 23:30 UTC in British Summer Time is 00:30 the next day in London.
    synced(alder, '2026-08-01T09:00:00.000Z')
    synced(alder, '2026-08-04T23:30:00.000Z')
    // A failed look, or one in the other environment, is not a good sync.
    synced(alder, '2026-09-01T09:00:00.000Z', 'failed')
    synced(alder, '2026-09-02T09:00:00.000Z', 'applied', 'sandbox')
    const first = facts([alder, birch])
    expect(first.get(alder)?.hmrc?.vat?.asAt).toBe('2026-08-05')
    expect(first.get(birch)?.hmrc?.vat?.asAt).toBeNull()
    // A day, never a time: a second supply the same day gives the same facts.
    expect(facts([alder, birch])).toEqual(first)
  })

  it('dates the feed from the last accepted look, not a later one whose run was held, while the due rule still counts it (P8.59f)', () => {
    fed(alder, VRN_A)
    synced(alder, '2026-08-04T09:00:00.000Z')
    synced(alder, '2026-08-06T09:00:00.000Z', 'held', 'production', 'held')
    expect(facts([alder]).get(alder)?.hmrc?.vat?.asAt).toBe('2026-08-04')
    expect(lastGoodSyncs(p.db, 'production', 'MTD-VAT').get(alder)).toBe('2026-08-06T09:00:00.000Z')
    expect(lastAcceptedSyncs(p.db, 'production', 'MTD-VAT').get(alder)).toBe('2026-08-04T09:00:00.000Z')
    regenerate(alder)
    mode('off')
    expect(facts([alder]).get(alder)?.hmrc?.vat).toMatchObject({ state: 'stopped', asAt: '2026-08-04' })
  })

  it('keeps a stopped feed’s day, and names it once in its open HMRC rows’ basis (P8.59b)', () => {
    fed(alder, VRN_A)
    synced(alder, '2026-08-04T23:30:00.000Z')
    regenerate(alder)
    mode('off')
    expect(facts([alder]).get(alder)?.hmrc?.vat).toMatchObject({ state: 'stopped', asAt: '2026-08-05' })
    regenerate(alder)
    const open = hmrcBasis(alder).filter((r) => r.status !== 'filed')
    expect(open).toHaveLength(2)
    for (const r of open) {
      expect(r.basis).toMatch(/ \(HMRC’s record as at 5 Aug 2026; no longer updated\)$/)
      expect(r.basis.split('no longer updated')).toHaveLength(2)
    }
    expect(hmrcBasis(alder).filter((r) => r.status === 'filed').every((r) => !r.basis.includes('no longer updated'))).toBe(true)
    const after = hmrcBasis(alder)
    regenerate(alder)
    expect(hmrcBasis(alder)).toEqual(after)
  })

  it('counts the look in progress once it has accepted the client’s obligations, so the day’s second look names the same day (P8.65d)', () => {
    fed(alder, VRN_A)
    synced(alder, '2026-08-04T09:00:00.000Z')
    // A look running on 5 August that has accepted the client's obligations; its result row comes only after the plan.
    const run = Number(
      p.db
        .prepare(
          `INSERT INTO hmrc_sync_runs (environment, trigger_kind, pc_name, started_at, heartbeat_at, outcome, rules_version, parser_version, app_version)
           VALUES ('production', 'daily', 'PC-1', '2026-08-05T09:00:00.000Z', '2026-08-05T09:00:00.000Z', 'running', 'r1', 'p1', '0.0.0')`
        )
        .run().lastInsertRowid
    )
    const snapshot = Number(
      p.db
        .prepare(
          `INSERT INTO hmrc_snapshots (environment, client_id, service, run_id, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, fetched_at, decided_at)
           VALUES ('production', ?, 'MTD-VAT', ?, ?, 'status=F', '2025-08-05', '2026-08-05', '{}', ?, 'vat-1.0/1', 'pending', '2026-08-05T09:00:01.000Z', NULL)`
        )
        .run(alder, run, OBLIGATIONS_PATH, 'c'.repeat(64)).lastInsertRowid
    )
    // Pending, it says nothing yet; another endpoint, or a look that has finished, never counts.
    expect(facts([alder]).get(alder)?.hmrc?.vat?.asAt).toBe('2026-08-04')
    p.db.prepare(`UPDATE hmrc_snapshots SET state = 'accepted', decided_at = '2026-08-05T09:00:02.000Z' WHERE id = ?`).run(snapshot)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.asAt).toBe('2026-08-05')
    p.db.prepare(`UPDATE hmrc_snapshots SET endpoint = '/organisations/vat/{vrn}/liabilities' WHERE id = ?`).run(snapshot)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.asAt).toBe('2026-08-04')
    p.db.prepare(`UPDATE hmrc_snapshots SET endpoint = ? WHERE id = ?`).run(OBLIGATIONS_PATH, snapshot)
    p.db.prepare(`UPDATE hmrc_sync_runs SET outcome = 'interrupted', finished_at = heartbeat_at WHERE id = ?`).run(run)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.asAt).toBe('2026-08-04')
    // Once its result is written, the look is the last good sync, and the day stays the same.
    p.db.prepare(`UPDATE hmrc_sync_runs SET outcome = 'running', finished_at = NULL WHERE id = ?`).run(run)
    const during = facts([alder]).get(alder)?.hmrc?.vat?.asAt
    p.db.prepare(`INSERT INTO hmrc_sync_client_results (run_id, environment, client_id, service, outcome) VALUES (?, 'production', ?, 'MTD-VAT', 'applied')`).run(run, alder)
    p.db.prepare(`UPDATE hmrc_sync_runs SET outcome = 'completed', finished_at = '2026-08-05T09:01:00.000Z' WHERE id = ?`).run(run)
    expect(facts([alder]).get(alder)?.hmrc?.vat?.asAt).toBe(during)
  })

  it('leaves out a client it never fed, and reads every client in one go', async () => {
    const birch = await p.client('Birch Joinery Ltd', { ...COMPANY, companyNumber: '07654321', vatNumber: VRN_B }, ['vat'])
    fed(alder, VRN_A)
    const out = facts([alder, birch, 999_999])
    expect([...out.keys()]).toEqual([alder])
  })
})
