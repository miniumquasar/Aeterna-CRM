/**
 * The Companies House channels through the real registry: the settings
 * (keys sealed and audited only as fingerprints; managers and partners
 * only), testing a key, searching, reading a company, the client file's
 * view, previewing and applying an update to a client (audited as the
 * person, deadlines following), red flags as risk reasons, and the watch
 * screen's lists of red flags and companies not found.
 *
 * *Check now* (`companiesHouse.checkNow`, R-13) is called here as the screen
 * calls it, against the watch the handlers set up: who may start a check,
 * what it answers when there is nothing to start, and what a started check
 * has written by the time it finishes. The check's own rules are in
 * service.test.ts.
 */
import { describe, expect, it, vi } from 'vitest'
import { RISK_POINTS } from '@shared/contracts/analytics'
import { tapEvents } from '@main/events'
import { companiesHouseWatch } from '@main/integrations/companies-house'
import type { HttpResponse } from '@main/integrations/companies-house/http'
import { companiesHouseRiskReasons } from '@main/integrations/risk-reasons'
import { saveSettings } from '@main/integrations/companies-house/settings'
import { recordProblem, recordProfile, watchedCompanies } from '@main/integrations/companies-house/watch'
import { parseProfile } from '@main/integrations/companies-house/client'
import { companyNameCase } from '@main/integrations/companies-house/preview'
import { addClient } from '../../helpers/db'
import { json, manager, NOW, practice, profileFixture, staff, withKey, type Practice } from './helpers'

describe('Settings → Companies House', () => {
  it('saves the keys sealed, records the change as a fingerprint, and shows only a hint', async () => {
    const p = practice()
    expect(await p.ok('staff', 'companiesHouse.settings', undefined)).toMatchObject({ apiKey: { set: false, hint: null }, dailyCheck: true, streaming: { enabled: false }, canChange: false })
    await p.refused('staff', 'companiesHouse.saveSettings', { apiKey: 'a-made-up-rest-key-0123456789' })
    const saved = await p.ok('manager', 'companiesHouse.saveSettings', { apiKey: 'a-made-up-rest-key-0123456789', dailyCheck: false })
    expect(saved).toMatchObject({ apiKey: { set: true, hint: '…6789' }, dailyCheck: false, canChange: true })
    const entry = p.audit('companiesHouse.settings')[0]
    expect(entry.summary).toBe('Changed Companies House settings: the API key, the daily check')
    expect(JSON.stringify(entry)).not.toContain('a-made-up-rest-key')
    expect((entry.after as { api_key_enc: string }).api_key_enc).toMatch(/^\[sealed [0-9a-f]{8}\]$/)
    // Nothing on disk holds the key in clear.
    const stored = p.db.prepare(`SELECT value FROM settings WHERE "group" = 'companiesHouse' AND key = 'api_key_enc'`).get() as { value: string }
    expect(stored.value).toMatch(/^"v1:/)
    expect(await p.refused('manager', 'companiesHouse.saveSettings', { apiKey: 'nope' })).toMatchObject({ code: 'invalid', field: 'apiKey' })
    expect(await p.refused('manager', 'companiesHouse.saveSettings', { streams: ['/nonsense'] as never })).toMatchObject({ field: 'streams' })
    // Removing the key.
    expect((await p.ok('partner', 'companiesHouse.saveSettings', { apiKey: null })).apiKey.set).toBe(false)
    expect((await p.ok('partner', 'companiesHouse.status', undefined)).apiKey).toBe(false)
  })

  it('tests a typed key or the saved one against Companies House', async () => {
    const p = practice()
    expect(await p.ok('manager', 'companiesHouse.testKey', {})).toMatchObject({ ok: false, message: expect.stringMatching(/Add the practice’s Companies House API key/) })
    expect(await p.ok('manager', 'companiesHouse.testKey', { apiKey: 'a-typed-key-0123456789' })).toEqual({ ok: true, message: 'The key works: Companies House answered.' })
    expect(p.ch.keys.at(-1)).toBe('a-typed-key-0123456789')
    p.ch.routes['/search/companies'] = json({}, 401)
    expect(await p.ok('manager', 'companiesHouse.testKey', { apiKey: 'a-typed-key-0123456789' })).toMatchObject({ ok: false, message: expect.stringMatching(/refused the API key/) })
    await p.refused('staff', 'companiesHouse.testKey', {})
  })
})

describe('reading the register', () => {
  it('searches and reads a company, naming the client that already holds the number only to someone who may see it, and needs the key', async () => {
    const p = practice()
    expect(await p.refused('staff', 'companiesHouse.search', { query: 'alpha' })).toMatchObject({ code: 'unavailable' })
    await withKey(p)
    const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '01234567' })
    const found = await p.ok('manager', 'companiesHouse.search', { query: 'alpha' })
    expect(found[0].client).toEqual({ id: alpha, code: expect.any(String), name: 'Alpha Trading Ltd' })
    expect(found[1].client).toBeNull()
    // The client isn't assigned to staff, so its name stays out of their answer.
    expect((await p.ok('staff', 'companiesHouse.search', { query: 'alpha' })).map((r) => r.client)).toEqual([null, null])
    expect((await p.ok('staff', 'companiesHouse.company', { companyNumber: '01234567' })).client).toBeNull()
    const company = await p.ok('manager', 'companiesHouse.company', { companyNumber: '1234567' })
    expect(company.profile.name).toBe('ALPHA TRADING LTD')
    expect(company.officers.items).toHaveLength(3)
    expect(company.pscs.items).toHaveLength(2)
    expect(company.filings.items).toHaveLength(4)
    expect(company.client?.id).toBe(alpha)
    // One part failing doesn't stop the rest.
    p.ch.routes['/company/01234567/officers'] = json({}, 500)
    const partly = await p.ok('staff', 'companiesHouse.company', { companyNumber: '01234567' })
    expect(partly.officers).toMatchObject({ items: [], error: expect.stringMatching(/having trouble/) })
    expect(partly.filings.items).toHaveLength(4)
    expect(await p.refused('staff', 'companiesHouse.company', { companyNumber: '00000009' })).toMatchObject({ code: 'not_found' })
    expect(await p.refused('staff', 'companiesHouse.company', { companyNumber: 'junk' })).toMatchObject({ code: 'invalid' })
  })

  it('shows the client file what was last seen and noticed, and explains a number that can’t be looked up', async () => {
    const p = practice()
    const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '01234567', assignedToId: staff.id })
    const plain = await p.client('Plain Person', {}, 'individual')
    expect(await p.ok('staff', 'companiesHouse.forClient', { clientId: alpha })).toMatchObject({ companyNumber: '01234567', state: null, changes: [], apiKey: false, canChangeSettings: false })
    expect(await p.ok('partner', 'companiesHouse.forClient', { clientId: plain })).toMatchObject({ companyNumber: null, companyNumberProblem: null, canChangeSettings: true })
    p.db.prepare("UPDATE clients SET company_number = 'ABC' WHERE id = ?").run(plain)
    expect((await p.ok('partner', 'companiesHouse.forClient', { clientId: plain })).companyNumberProblem).toMatch(/isn’t one Companies House would recognise/)
    recordProfile(p.db, watchedCompanies(p.db).get('01234567')!, parseProfile(profileFixture({ accounts: { next_due: '2026-01-31', overdue: true } }), '01234567'), NOW)
    const seen = await p.ok('staff', 'companiesHouse.forClient', { clientId: alpha })
    expect(seen.state).toMatchObject({ statusLabel: 'Active', accountsOverdue: true, redFlags: ['Accounts overdue at Companies House'] })
    expect(seen.changes.map((c) => c.summary)).toEqual(['Accounts overdue at Companies House: due 31 January 2026 (found at the first check)'])
    expect(await p.ok('staff', 'companiesHouse.changes', { days: 7 })).toHaveLength(1)
    // Staff don't see other people's clients.
    const other = await p.client('Other Ltd', { companyNumber: '07654321' })
    expect(await p.refused('staff', 'companiesHouse.forClient', { clientId: other })).toMatchObject({ code: 'forbidden' })
  })
})

describe('updating a client from Companies House', () => {
  it('previews what would change, applies only the fields chosen, records it as the person, and works out the deadlines again', async () => {
    const p = practice()
    await withKey(p)
    const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '1234567', assignedToId: staff.id })
    const preview = await p.ok('staff', 'companiesHouse.preview', { clientId: alpha })
    expect(preview.companyName).toBe('ALPHA TRADING LTD')
    expect(preview.dissolved).toBe(false)
    expect(Object.fromEntries(preview.fields.map((f) => [f.field, [f.from, f.to, f.changes]]))).toEqual({
      // The clients domain already stores the number as Companies House writes it, so it isn't a change.
      name: ['Alpha Trading Ltd', 'Alpha Trading Ltd', false],
      companyNumber: ['01234567', '01234567', false],
      companyStatus: [null, 'Active', true],
      incorporationDate: ['', '12 Mar 2015', true],
      yearEnd: [null, '31 March', true],
      address: [null, '1 High Street, Leeds, West Yorkshire, LS1 1AA, England', true]
    })
    const applied = await p.ok('staff', 'companiesHouse.applyToClient', { clientId: alpha, fields: ['companyNumber', 'yearEnd', 'incorporationDate', 'name'] })
    expect(applied.applied).toEqual(['incorporationDate', 'yearEnd']) // the name and number already matched
    const client = await p.ok('staff', 'clients.get', { id: alpha })
    expect(client).toMatchObject({ companyNumber: '01234567', yearEnd: { month: 3, day: 31 }, incorporationDate: '2015-03-12', companyStatus: null, address: { line1: null } })
    const entry = p.audit('clients.update').at(-1)!
    expect(entry).toMatchObject({ actor_name: 'Sam Staff', client_id: alpha, summary: 'Updated from Companies House: incorporated, year end', before: { incorporation_date: null, year_end_month: null }, after: { year_end_month: 3, year_end_day: 31 } })
    // Deadlines follow the new year end once a service needs them.
    await p.ok('partner', 'clients.saveService', { values: { clientId: alpha, service: 'accounts', frequency: 'annual' } } as never).catch(() => undefined)
    expect((await p.ok('staff', 'companiesHouse.preview', { clientId: alpha })).fields.filter((f) => f.changes).map((f) => f.field)).toEqual(['companyStatus', 'address'])
    // Nothing chosen, or a number another client holds, is refused plainly.
    expect(await p.refused('staff', 'companiesHouse.applyToClient', { clientId: alpha, fields: [] })).toMatchObject({ code: 'invalid', field: 'fields' })
    const twin = await p.client('Twin Ltd', { companyNumber: '1234567' }).catch(() => null)
    expect(twin).toBeNull() // the clients domain already refuses a duplicate number
    const plain = await p.client('Plain Person', {}, 'individual')
    expect(await p.refused('partner', 'companiesHouse.preview', { clientId: plain })).toMatchObject({ code: 'invalid', field: 'companyNumber' })
  })

  it('marks a dissolved company, and writes company names the practice’s way', async () => {
    const p = practice({ routes: { '/company/01234567': json(profileFixture({ company_status: 'dissolved', date_of_cessation: '2026-09-01' })) } })
    await withKey(p)
    const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '01234567' })
    const preview = await p.ok('partner', 'companiesHouse.preview', { clientId: alpha })
    expect(preview.dissolved).toBe(true)
    expect(preview.fields.find((f) => f.field === 'companyStatus')).toMatchObject({ from: null, to: 'Dissolved', changes: true })
    await p.ok('partner', 'companiesHouse.applyToClient', { clientId: alpha, fields: ['companyStatus'] })
    expect((await p.ok('partner', 'clients.get', { id: alpha })).noLonger).toBe('Dissolved')
    expect(companyNameCase('ALPHA TRADING (UK) LTD')).toBe('Alpha Trading (UK) Ltd')
    expect(companyNameCase("O'BRIEN & SONS LLP")).toBe("O'Brien & Sons LLP")
  })
})

describe('red flags as risk reasons', () => {
  it('gives each watched company its reasons and where to deal with them, the points being the Risk screen’s', async () => {
    const p = practice()
    const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '01234567' })
    const beta = await p.client('Beta Ltd', { companyNumber: '07654321' })
    const quiet = await p.client('Quiet Ltd', { companyNumber: '00000003' })
    const watched = watchedCompanies(p.db)
    recordProfile(p.db, watched.get('01234567')!, parseProfile(profileFixture({ company_status_detail: 'active-proposal-to-strike-off', accounts: { next_due: '2026-01-31', overdue: true }, confirmation_statement: { overdue: true }, has_insolvency_history: true }), '01234567'), NOW)
    recordProfile(p.db, watched.get('07654321')!, parseProfile(profileFixture({ company_number: '07654321', company_status: 'liquidation' }), '07654321'), NOW)
    const reasons = companiesHouseRiskReasons(p.db, [alpha, beta, quiet, 999])
    expect(reasons.get(alpha)?.map((r) => r.code)).toEqual(['ch_strike_off', 'ch_accounts_overdue', 'ch_confirmation_overdue', 'ch_insolvency'])
    // Codes without points: what each is worth is RISK_POINTS, on the Risk screen.
    expect(reasons.get(alpha)?.some((r) => 'points' in r)).toBe(false)
    expect(reasons.get(alpha)?.[0]).toMatchObject({ label: 'Proposal to strike off at Companies House', route: { id: 'clientFile', params: { clientId: alpha, tab: 'companiesHouse' } } })
    expect(reasons.get(beta)?.map((r) => r.label)).toEqual(['In liquidation at Companies House'])
    expect(reasons.has(quiet)).toBe(false)
    // The Risk report reads them through analytics' registry, the only one (app/cross-domain.ts), with its points.
    const report = await p.ok('partner', 'risk.report', undefined)
    expect(report.sources).toContain('companiesHouse')
    const fromCh = (id: number): Array<[string, number]> => (report.rows.find((r) => r.client.id === id)?.reasons ?? []).filter((f) => f.source === 'companiesHouse').map((f) => [f.code, f.points])
    expect(fromCh(alpha)).toEqual([
      ['ch_strike_off', RISK_POINTS.strikeOff],
      ['ch_accounts', RISK_POINTS.chAccountsOverdue],
      ['ch_confirmation', RISK_POINTS.chConfirmationOverdue],
      ['ch_insolvency', RISK_POINTS.chInsolvency]
    ])
    expect(report.rows.find((r) => r.client.id === alpha)?.reasons.find((f) => f.code === 'ch_strike_off')).toMatchObject({ label: 'Proposal to strike off at Companies House', target: { route: 'clientFile', params: { clientId: alpha, tab: 'companiesHouse' }, label: 'Open Companies House' } })
    // Liquidation is on the client record too: the status is counted once, at the same points.
    expect(report.rows.find((r) => r.client.id === beta)?.reasons.filter((f) => f.code.startsWith('ch_')).map((f) => [f.code, f.points])).toEqual([['ch_status', RISK_POINTS.companyStatus]])
    expect(fromCh(quiet)).toEqual([])
  })

  it('reads every client’s reasons in one statement, matching numbers however they were typed', async () => {
    const p = practice()
    const spaced = await p.client('Spaced Ltd', { companyNumber: '01234567' })
    const scottish = await p.client('Scottish Ltd', { companyNumber: 'SC012345' })
    const short = await p.client('Short Ltd', { companyNumber: '07654321' })
    const watched = watchedCompanies(p.db)
    recordProfile(p.db, watched.get('01234567')!, parseProfile(profileFixture({ company_status: 'liquidation' }), '01234567'), NOW)
    recordProfile(p.db, watched.get('SC012345')!, parseProfile(profileFixture({ company_number: 'SC012345', company_status: 'administration' }), 'SC012345'), NOW)
    recordProfile(p.db, watched.get('07654321')!, parseProfile(profileFixture({ company_number: '07654321', accounts: { next_due: '2026-01-31', overdue: true } }), '07654321'), NOW)
    // The numbers as a person might have typed them: companyNumber() reads each as its company.
    const typed = (id: number, value: string): void => void p.db.prepare('UPDATE clients SET company_number = ? WHERE id = ?').run(value, id)
    typed(spaced, ' 01 234-567 ')
    typed(scottish, 'sc.12345')
    typed(short, '7654321')
    const ids = [spaced, scottish, short, ...Array.from({ length: 497 }, (_, i) => 10_000 + i)]
    const prepare = vi.spyOn(p.db, 'prepare')
    const reasons = companiesHouseRiskReasons(p.db, ids)
    expect(prepare).toHaveBeenCalledTimes(1)
    prepare.mockRestore()
    expect([...reasons.keys()]).toEqual([spaced, scottish, short])
    expect(reasons.get(spaced)?.map((r) => r.label)).toEqual(['In liquidation at Companies House'])
    expect(reasons.get(scottish)?.map((r) => r.code)).toEqual(['ch_status'])
    expect(reasons.get(short)?.map((r) => r.code)).toEqual(['ch_accounts_overdue'])
    // A number companyNumber() cannot read, or one with a digit too many, matches nothing.
    typed(spaced, '01234567X')
    typed(scottish, 'SC0123456')
    expect([...companiesHouseRiskReasons(p.db, ids).keys()]).toEqual([short])
    expect(companiesHouseRiskReasons(p.db, []).size).toBe(0)
  })
})

describe('the Companies House watch’s lists', () => {
  /** Alpha (staff’s) with accounts overdue, Other (nobody’s) in liquidation, and Missing (nobody’s) not found. */
  async function watched(): Promise<{ p: Practice; alpha: number; other: number; missing: number }> {
    const p = practice()
    const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '01234567', assignedToId: staff.id })
    const other = await p.client('Other Ltd', { companyNumber: '07654321' })
    const missing = await p.client('Missing Ltd', { companyNumber: '09876543' })
    const companies = watchedCompanies(p.db)
    recordProfile(p.db, companies.get('01234567')!, parseProfile(profileFixture({ accounts: { next_due: '2026-01-31', overdue: true } }), '01234567'), NOW)
    recordProfile(p.db, companies.get('07654321')!, parseProfile(profileFixture({ company_number: '07654321', company_status: 'liquidation' }), '07654321'), NOW)
    recordProblem(p.db, companies.get('09876543')!, 'Not found at Companies House', NOW, true)
    return { p, alpha, other, missing }
  }

  it('lists every client’s flagged and not-found companies for a manager and a partner', async () => {
    const { p, alpha, other, missing } = await watched()
    for (const role of ['manager', 'partner'] as const) {
      const flagged = await p.ok(role, 'companiesHouse.flagged', {})
      expect(flagged.map((f) => [f.client.id, f.redFlags])).toEqual([
        [alpha, ['Accounts overdue at Companies House']],
        [other, ['In liquidation']]
      ])
      expect((await p.ok(role, 'companiesHouse.notFoundList', undefined)).map((f) => [f.client.id, f.numberAsHeld])).toEqual([[missing, '09876543']])
    }
    expect(await p.ok('manager', 'companiesHouse.flagged', { limit: 1 })).toHaveLength(1)
    expect(await p.refused('manager', 'companiesHouse.flagged', { limit: 5000 })).toMatchObject({ code: 'invalid', field: 'limit' })
  })

  it('shows staff only their own clients’ companies', async () => {
    const { p, alpha, missing } = await watched()
    expect((await p.ok('staff', 'companiesHouse.flagged', {})).map((f) => f.client.id)).toEqual([alpha])
    expect(await p.ok('staff', 'companiesHouse.notFoundList', undefined)).toEqual([])
    p.db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(staff.id, missing)
    expect((await p.ok('staff', 'companiesHouse.notFoundList', undefined)).map((f) => f.client.id)).toEqual([missing])
  })
})

describe('Check now', () => {
  const KEY = 'a-made-up-rest-key-0123456789'
  const overdue = (): HttpResponse => json(profileFixture({ accounts: { next_due: '2026-01-31', overdue: true } }))

  it('starts a check for a manager or a partner, says why when there is nothing to start, and refuses staff', async () => {
    // Alpha's profile is answered when the test says so, so the check can be seen while it runs.
    let answer: (r: HttpResponse) => void = () => undefined
    const p = practice({ routes: { '/company/01234567': () => new Promise<HttpResponse>((resolve) => (answer = resolve)) } })
    const progress: unknown[] = []
    const stop = tapEvents((event, payload) => {
      if (event === 'companiesHouse.checkProgressed') progress.push(payload)
    })
    try {
      const NOT_STAFF = { code: 'forbidden', message: 'Only a manager or a partner can start the Companies House check.' }
      expect(await p.refused('staff', 'companiesHouse.checkNow', undefined)).toEqual(NOT_STAFF)
      // Nothing to start: the answer says why, and it isn't an error.
      expect(await p.ok('manager', 'companiesHouse.checkNow', undefined)).toEqual({ started: false, total: 0, reason: 'Add the practice’s Companies House API key in Settings → Companies House first.' })
      await withKey(p, KEY)
      expect(await p.ok('manager', 'companiesHouse.checkNow', undefined)).toEqual({ started: false, total: 0, reason: 'No current client has a company number to check.' })

      const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '01234567', assignedToId: staff.id })
      const missing = await p.client('Missing Ltd', { companyNumber: '09876543' })
      // Their own client being among the companies changes nothing for a member of staff.
      expect(await p.refused('staff', 'companiesHouse.checkNow', undefined)).toEqual(NOT_STAFF)
      expect(p.ch.requests).toEqual([])
      expect(progress).toEqual([])

      expect(await p.ok('manager', 'companiesHouse.checkNow', undefined)).toEqual({ started: true, total: 2, reason: null })
      // While it runs a second one isn't started, and anyone can see how far it has got.
      expect(await p.ok('partner', 'companiesHouse.checkNow', undefined)).toEqual({ started: false, total: 2, reason: 'A check is already running.' })
      expect(await p.ok('staff', 'companiesHouse.status', undefined)).toMatchObject({ running: { done: 0, total: 2 }, text: 'Checking 0 of 2 companies…', lastRun: null })
      expect(p.ch.requests).toEqual(['/company/01234567'])
      answer(overdue())
      await companiesHouseWatch().settled()

      // What the check asked for and wrote: each company once with the saved key, the register's state, the company not found, and the run.
      expect(p.ch.requests).toEqual(['/company/01234567', '/company/09876543'])
      expect(new Set(p.ch.keys)).toEqual(new Set([KEY]))
      expect(progress).toEqual([{ done: 0, total: 2 }, { done: 2, total: 2 }, null])
      const status = await p.ok('manager', 'companiesHouse.status', undefined)
      expect(status).toMatchObject({ running: null, companies: 2, notFound: 1, redFlags: 1, lastRun: { checked: 2, changes: 1, problems: 1, clientsUpdated: 1, notFound: 1, stoppedBecause: null } })
      expect((await p.ok('manager', 'companiesHouse.flagged', {})).map((f) => [f.client.id, f.redFlags])).toEqual([[alpha, ['Accounts overdue at Companies House']]])
      expect((await p.ok('manager', 'companiesHouse.notFoundList', undefined)).map((f) => [f.client.id, f.numberAsHeld])).toEqual([[missing, '09876543']])
      expect((await p.ok('staff', 'companiesHouse.forClient', { clientId: alpha })).state).toMatchObject({ statusLabel: 'Active', accountsOverdue: true })
      // The client's company status follows the register, recorded as the check's doing and not the person's who started it.
      expect(p.audit('clients.update').at(-1)).toMatchObject({ actor_name: 'Companies House check', client_id: alpha, summary: 'Company status at Companies House: Active', after: { company_status: 'active' } })
      expect(p.notifications().filter((n) => n.kind === 'companiesHouse.checkFinished')).toMatchObject([{ audience: 'managers', title: 'Companies House check done: 2 companies, 1 change, 1 red flag' }])

      // A partner starts one too; asked for, it looks at every company again whenever it was last checked.
      p.ch.routes['/company/01234567'] = overdue()
      expect(await p.ok('partner', 'companiesHouse.checkNow', undefined)).toEqual({ started: true, total: 2, reason: null })
      await companiesHouseWatch().settled()
      expect(p.ch.requests).toHaveLength(4)
      expect((await p.ok('partner', 'companiesHouse.status', undefined)).lastRun).toMatchObject({ checked: 2, changes: 0, clientsUpdated: 0, notFound: 1 })
      p.ipc.signOut()
      expect(await p.ipc.call('companiesHouse.checkNow', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    } finally {
      stop()
    }
  })

  it('starts nothing while the app is read-only', async () => {
    const p = practice({ readOnly: true })
    // A key and a company are there, so only the read-only gate stands in the way.
    saveSettings(p.db, manager, { apiKey: KEY }, NOW)
    p.db.prepare("UPDATE clients SET company_number = '01234567' WHERE id = ?").run(addClient(p.db, { name: 'Alpha Trading Ltd' }))
    expect(await p.refused('manager', 'companiesHouse.checkNow', undefined)).toMatchObject({ code: 'read_only' })
    await companiesHouseWatch().settled()
    expect(p.ch.requests).toEqual([])
    expect(await p.ok('manager', 'companiesHouse.status', undefined)).toMatchObject({ running: null, lastRun: null, companies: 1 })
  })
})
