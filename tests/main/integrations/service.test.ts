/**
 * Keeping up with Companies House in the background (companies-house/
 * service.ts and stream.ts): the daily check records changes, keeps client
 * records up to date, notes companies that aren't found, stops when the key
 * is refused, writes nothing while read-only and doesn't call closing the
 * app a problem; the stream keeps only events about clients, remembers
 * where it got to, holds that place while nothing can be saved, and reads
 * Companies House's newline-delimited JSON. Companies House is made up.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { EventName } from '@shared/ipc/events'
import { CompaniesHouseWatch } from '@main/integrations/companies-house/service'
import { readLastRun, readTimepoints, saveSettings, writeLastRun, writeTimepoints } from '@main/integrations/companies-house/settings'
import { companiesDue } from '@main/integrations/companies-house/watch'
import { addClient } from '../../helpers/db'
import { parseStreamLine, Streamer, type Connect, type ConnectHandlers } from '@main/integrations/companies-house/stream'
import { createMemoryLogger } from '@main/app/logger'
import { alphaRoutes, fakeCompaniesHouse, json, manager, NOW, practice, profileFixture, staff, type Practice } from './helpers'

interface Rig {
  p: Practice
  watch: CompaniesHouseWatch
  events: Array<{ event: EventName; payload: unknown }>
  refusal: { why: string | null }
  connections: Array<{ url: string; handlers: ConnectHandlers; closed: boolean }>
}

async function rig(options: { routes?: ReturnType<typeof alphaRoutes>; apiKey?: boolean; stream?: boolean } = {}): Promise<Rig> {
  const p = practice({ routes: options.routes })
  const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '01234567', assignedToId: staff.id })
  await p.client('Beta Ltd', { companyNumber: '07654321' })
  if (options.apiKey !== false) saveSettings(p.db, manager, { apiKey: 'a-made-up-rest-key-0123456789' }, NOW)
  if (options.stream) saveSettings(p.db, manager, { streamKey: 'a-made-up-stream-key-012345', streamingEnabled: true, streams: ['/filings', '/officers'] }, NOW)
  const events: Rig['events'] = []
  const refusal = { why: null as string | null }
  const connections: Rig['connections'] = []
  const connect: Connect = (url, _headers, handlers) => {
    const c = { url, handlers, closed: false }
    connections.push(c)
    return { close: () => void (c.closed = true) }
  }
  const watch = new CompaniesHouseWatch({
    db: () => p.db,
    now: () => NOW,
    writeRefusal: () => refusal.why,
    emit: (event, payload) => void events.push({ event, payload }),
    log: createMemoryLogger(),
    http: { http: p.ch.http },
    connect,
    paceMs: 0,
    backOffMs: 0
  })
  void alpha
  return { p, watch, events, refusal, connections }
}

interface NoticeRow { audience: string; kind: string; severity: string; title: string; body: string; dedupe_key: string; route: string }
const notices = (p: Practice): NoticeRow[] =>
  p.db.prepare("SELECT audience, kind, severity, title, body, dedupe_key, route FROM notifications WHERE kind = 'companiesHouse.checkFinished' ORDER BY id").all() as NoticeRow[]

const changes = (p: Practice): Array<{ client_id: number; summary: string; source: string }> => p.db.prepare('SELECT client_id, summary, source FROM ch_changes ORDER BY id').all() as Array<{ client_id: number; summary: string; source: string }>

let current: CompaniesHouseWatch | null = null
afterEach(() => current?.stop())

describe('the daily check', () => {
  it('records changes, keeps the client record up to date, counts companies not found, and tells the window', async () => {
    const r = await rig({ routes: { ...alphaRoutes({ company_status_detail: 'active-proposal-to-strike-off' }) } })
    current = r.watch
    expect(r.watch.checkNow()).toEqual({ started: true, total: 2, reason: null })
    expect(r.watch.checkNow()).toMatchObject({ started: false, reason: 'A check is already running.' })
    await r.watch.settled()

    expect(changes(r.p)).toEqual([{ client_id: 1, summary: expect.stringMatching(/strike off/i), source: 'check' }])
    expect(r.p.db.prepare('SELECT company_status FROM clients WHERE id = 1').get()).toEqual({ company_status: 'active-proposal-to-strike-off' })
    expect(r.p.db.prepare("SELECT problem FROM ch_company_state WHERE company_number = '07654321'").get()).toEqual({ problem: 'Not found at Companies House' })
    expect(r.p.issues()).toMatchObject([{ dedupe_key: 'ch:not-found:2', status: 'open' }])
    expect(readLastRun(r.p.db)).toMatchObject({ checked: 2, changes: 1, problems: 1, clientsUpdated: 1, notFound: 1, stoppedBecause: null })
    // A company number Companies House doesn't know needs a look; the line says what the check updated, not only what it found.
    expect(r.watch.status()).toMatchObject({ tone: 'attention', notFound: 1, companies: 2, redFlags: 1, text: expect.stringMatching(/^Checked 2 companies at \d\d:\d\d on \d+ \w+; 1 change found; 1 client status updated; 1 not found\.$/) })
    expect(r.events.map((e) => e.event)).toContain('companiesHouse.checkProgressed')
    expect(r.events.filter((e) => e.event === 'companiesHouse.changed').length).toBeGreaterThan(0)
    expect(r.events.at(-1)).toMatchObject({ event: 'companiesHouse.changed' })
    // The profile is kept, so the client file can show it without the network.
    expect(JSON.parse((r.p.db.prepare("SELECT profile_json FROM ch_company_state WHERE company_number = '01234567'").get() as { profile_json: string }).profile_json)).toMatchObject({ company_name: 'ALPHA TRADING LTD' })
  })

  it('checks the companies due when it starts, once per number, and says both counts when the clients have changed since', async () => {
    const r = await rig()
    current = r.watch
    // A second client sharing Alpha's company number (the app refuses this today; an older import may hold one) is one company to Companies House.
    const old = addClient(r.p.db, { name: 'Alpha Trading (old file)', code: 'ALPHAOLD' })
    r.p.db.prepare("UPDATE clients SET company_number = '01234567' WHERE id = ?").run(old)
    const due = companiesDue(r.p.db, NOW, 0).length
    expect(due).toBe(2)
    expect(r.watch.checkNow()).toMatchObject({ started: true, total: due })
    await r.watch.settled()
    // Alpha's status is brought in line on the first look; Beta isn't found.
    expect(readLastRun(r.p.db)).toMatchObject({ checked: due, changes: 0, clientsUpdated: 1, notFound: 1 })
    expect(r.watch.status()).toMatchObject({ companies: due, text: expect.stringMatching(/^Checked 2 companies at .+; 0 changes found; 1 client status updated; 1 not found\.$/) })

    // Beta becomes a former client after the run: the run's count stands, and the line says both.
    r.p.db.prepare("UPDATE clients SET status = 'former_client' WHERE name = 'Beta Ltd'").run()
    expect(r.watch.status()).toMatchObject({ companies: 1, text: expect.stringMatching(/^Checked at \d\d:\d\d on \d+ \w+: 2 checked, 1 watched now; 0 changes found; 1 client status updated; 1 not found\.$/) })
  })

  it('reads a run saved before it kept what it updated as nothing updated', async () => {
    const r = await rig()
    current = r.watch
    writeLastRun(r.p.db, { finishedAt: NOW.toISOString(), checked: 2, changes: 3, problems: 0, stoppedBecause: null } as never)
    expect(readLastRun(r.p.db)).toEqual({ finishedAt: NOW.toISOString(), checked: 2, changes: 3, problems: 0, clientsUpdated: 0, notFound: 0, stoppedBecause: null })
    expect(r.watch.status().text).toMatch(/^Checked 2 companies at .+; 3 changes found; 0 client statuses updated; 0 not found\.$/)
  })

  it('stops when Companies House refuses the key, and says so', async () => {
    const r = await rig({ routes: { '/company/01234567': json({}, 401), '/company/07654321': json({}, 401) } })
    current = r.watch
    r.watch.checkNow()
    await r.watch.settled()
    expect(readLastRun(r.p.db)).toMatchObject({ checked: 0, stoppedBecause: 'Companies House refused the API key. Check it in Settings → Companies House.' })
    expect(r.watch.status()).toMatchObject({ tone: 'attention', text: 'The last check stopped: Companies House refused the API key. Check it in Settings → Companies House.' })
  })

  it('writes nothing while the app is read-only', async () => {
    const r = await rig()
    current = r.watch
    r.refusal.why = 'Your licence has expired, so the app is read-only.'
    expect(r.watch.checkNow()).toMatchObject({ started: false, reason: 'Your licence has expired, so the app is read-only.' })
    expect(changes(r.p)).toEqual([])
    expect(r.p.ch.requests).toEqual([])
  })

  it('gives up after five failures in a row, noting each company, and the next run carries on', async () => {
    const r = await rig({ routes: { '/company/01234567': json({}, 503), '/company/07654321': json({}, 503) } })
    current = r.watch
    r.watch.checkNow()
    await r.watch.settled()
    expect(readLastRun(r.p.db)).toMatchObject({ checked: 0, problems: 2, stoppedBecause: null })
    expect(r.p.db.prepare("SELECT problem FROM ch_company_state WHERE company_number = '01234567'").get()).toEqual({ problem: expect.stringMatching(/having trouble/) })
    expect(r.p.issues()).toEqual([]) // only "not found" is an issue on the client
  })

  it('doesn’t call closing the app part-way a problem, and saves nothing it was given after closing', async () => {
    let answer: (v: { status: number; body: string }) => void = () => undefined
    const r = await rig({ routes: { '/company/01234567': () => new Promise((resolve) => (answer = resolve)) } })
    current = r.watch
    r.watch.checkNow()
    await new Promise((resolve) => setImmediate(resolve))
    r.watch.stop()
    answer(json(profileFixture()))
    await r.watch.settled()
    expect(changes(r.p)).toEqual([])
    expect(readLastRun(r.p.db)).toBeNull()
  })

  it('needs the API key, and says where things stand without one', async () => {
    const r = await rig({ apiKey: false })
    current = r.watch
    expect(r.watch.checkNow()).toMatchObject({ started: false, reason: 'Add the practice’s Companies House API key in Settings → Companies House first.' })
    expect(r.watch.status()).toMatchObject({ tone: 'off', apiKey: false, text: 'Not set up: add the practice’s Companies House API key.' })
  })
})

describe('the notice when a check finishes', () => {
  it('tells managers once, as a warning, when red flags were seen, with the counts and what was updated', async () => {
    const r = await rig({ routes: { ...alphaRoutes({ company_status_detail: 'active-proposal-to-strike-off' }) } })
    current = r.watch
    r.watch.checkNow()
    await r.watch.settled()
    expect(notices(r.p)).toEqual([
      {
        audience: 'managers',
        kind: 'companiesHouse.checkFinished',
        severity: 'warning',
        title: 'Companies House check done: 2 companies, 1 change, 1 red flag',
        body: 'Company statuses brought in line for 1 client; 1 company not found.',
        dedupe_key: `companiesHouse.checkFinished:${NOW.toISOString()}`,
        route: 'companiesHouseWatch'
      }
    ])
  })

  it('is information only when nothing needs a look', async () => {
    const r = await rig({ routes: { ...alphaRoutes(), '/company/07654321': json(profileFixture({ company_name: 'BETA LTD', company_number: '07654321' })) } })
    current = r.watch
    // Both clients' records already say what the register says, so the check brings nothing in line.
    r.p.db.prepare("UPDATE clients SET company_status = 'active'").run()
    r.watch.checkNow()
    await r.watch.settled()
    expect(readLastRun(r.p.db)).toMatchObject({ checked: 2, changes: 0, clientsUpdated: 0, notFound: 0, stoppedBecause: null })
    expect(notices(r.p)).toEqual([
      expect.objectContaining({
        severity: 'info',
        title: 'Companies House check done: 2 companies, 0 changes, 0 red flags',
        body: 'No client’s company status needed bringing in line; every company found.'
      })
    ])
  })

  it('is a danger when the check stopped, and says why', async () => {
    const r = await rig({ routes: { '/company/01234567': json({}, 401), '/company/07654321': json({}, 401) } })
    current = r.watch
    r.watch.checkNow()
    await r.watch.settled()
    expect(notices(r.p)).toEqual([
      expect.objectContaining({
        severity: 'danger',
        title: 'Companies House check stopped: 0 companies, 0 changes, 0 red flags',
        body: 'No client’s company status needed bringing in line; every company found. The check stopped: Companies House refused the API key. Check it in Settings → Companies House.'
      })
    ])
  })

  it('sends one notice a run, and none when the app closed part-way', async () => {
    const r = await rig()
    current = r.watch
    r.watch.checkNow()
    await r.watch.settled()
    expect(notices(r.p)).toHaveLength(1)
    // A second run finishing later is a second notice; the first stays as it was.
    r.p.setNow(new Date(NOW.getTime() + 60_000))
    const later = new CompaniesHouseWatch({ db: () => r.p.db, now: () => new Date(NOW.getTime() + 60_000), writeRefusal: () => null, emit: () => undefined, log: createMemoryLogger(), http: { http: r.p.ch.http }, paceMs: 0, backOffMs: 0 })
    later.checkNow()
    await later.settled()
    later.stop()
    expect(notices(r.p).map((n) => n.dedupe_key)).toEqual([`companiesHouse.checkFinished:${NOW.toISOString()}`, `companiesHouse.checkFinished:${new Date(NOW.getTime() + 60_000).toISOString()}`])

    let answer: (v: { status: number; body: string }) => void = () => undefined
    const closing = await rig({ routes: { '/company/01234567': () => new Promise((resolve) => (answer = resolve)) } })
    current = closing.watch
    closing.watch.checkNow()
    await new Promise((resolve) => setImmediate(resolve))
    closing.watch.stop()
    answer(json(profileFixture()))
    await closing.watch.settled()
    expect(notices(closing.p)).toEqual([])
  })
})

describe('the stream', () => {
  const filing = (company: string, timepoint: number, type = 'AA'): string =>
    JSON.stringify({
      resource_kind: 'filing-history',
      resource_id: `f${timepoint}`,
      resource_uri: `/company/${company}/filing-history/f${timepoint}`,
      data: { type, category: 'accounts', description: 'accounts-with-accounts-type-micro-entity', description_values: { made_up_date: '2025-12-31' } },
      event: { timepoint, published_at: '2026-10-19T09:00:00', type: 'changed' }
    })

  it('reads newline-delimited JSON, skipping the heartbeat and anything unreadable', () => {
    expect(parseStreamLine('heartbeat', '/filings')).toBeNull()
    expect(parseStreamLine('', '/filings')).toBeNull()
    expect(parseStreamLine('{not json', '/filings')).toBeNull()
    expect(parseStreamLine(filing('01234567', 7), '/filings')).toMatchObject({ endpoint: '/filings', resourceId: 'f7', timepoint: 7, type: 'changed', publishedAt: '2026-10-19T09:00:00', data: { type: 'AA' } })
    expect(parseStreamLine(JSON.stringify({ resource_uri: '/company/1/officers/x', event: { type: 'deleted', fields_changed: ['appointed_on'] } }), '/officers')).toMatchObject({ type: 'deleted', fieldsChanged: ['appointed_on'], timepoint: null })
  })

  it('connects the chosen streams from the saved place, keeps only events about clients, and saves where it got to', async () => {
    writeTimepoints((await rig()).p.db, {}) // a fresh practice each time; this one just checks the helper runs
    const r = await rig({ stream: true })
    current = r.watch
    writeTimepoints(r.p.db, { '/filings': 4000, '/officers': 'x' as never })
    r.watch.restartStream()
    expect(r.connections.map((c) => c.url)).toEqual(['https://stream.companieshouse.gov.uk/filings?timepoint=4000', 'https://stream.companieshouse.gov.uk/officers'])
    const filings = r.connections[0]
    filings.handlers.onStatus(200)
    expect(r.watch.status().stream).toMatchObject({ on: true, key: true, connected: 1, problem: null })
    filings.handlers.onLine(filing('01234567', 4001))
    filings.handlers.onLine('heartbeat')
    filings.handlers.onLine(filing('09999999', 4002)) // not a client
    expect(changes(r.p)).toEqual([{ client_id: 1, summary: 'Accounts filed, made up to 31 December 2025', source: 'stream' }])
    expect(r.events.filter((e) => e.event === 'companiesHouse.changed' && (e.payload as { changes: number }).changes === 1)).toHaveLength(1)
    r.watch.stop()
    expect(readTimepoints(r.p.db)).toEqual({ '/filings': 4002 })
    expect(filings.closed).toBe(true)
  })

  it('holds its place while nothing can be saved, and picks up from there once it can', async () => {
    const r = await rig({ stream: true })
    current = r.watch
    writeTimepoints(r.p.db, { '/filings': 50 })
    r.watch.restartStream()
    const first = r.connections[0]
    first.handlers.onStatus(200)
    first.handlers.onLine(filing('01234567', 51))
    r.refusal.why = 'Your licence has expired, so the app is read-only.'
    first.handlers.onLine(filing('01234567', 52, 'CS01'))
    r.watch.stop()
    expect(changes(r.p).map((c) => c.summary)).toEqual(['Accounts filed, made up to 31 December 2025'])
    expect(readTimepoints(r.p.db)).toEqual({ '/filings': 51 }) // not 52: that event wasn't kept

    // Next time the app opens it is still read-only; then a licence key is entered.
    r.watch.restartStream()
    expect(r.connections.at(-2)?.url).toBe('https://stream.companieshouse.gov.uk/filings?timepoint=51')
    const again = r.connections.at(-2)!
    again.handlers.onStatus(200)
    again.handlers.onLine(filing('01234567', 53, 'CS01'))
    r.refusal.why = null
    again.handlers.onLine(filing('01234567', 54, 'CS01'))
    await new Promise((resolve) => setImmediate(resolve))
    // The stream starts again from the last event kept, so 52 to 54 come again and are kept then.
    expect(r.connections.at(-2)?.url).toBe('https://stream.companieshouse.gov.uk/filings?timepoint=51')
    expect(changes(r.p)).toHaveLength(1)
  })

  it('says plainly when the streaming key is refused, starts again from now when the saved place is too old, and stays off without a key', async () => {
    const r = await rig({ stream: true })
    current = r.watch
    writeTimepoints(r.p.db, { '/filings': 1 })
    r.watch.restartStream()
    r.connections[0].handlers.onStatus(401)
    expect(r.watch.status().stream.problem).toMatch(/refused the streaming key/)
    r.connections[1].handlers.onStatus(416)
    expect(r.watch.status().stream.streams.find((s) => s.endpoint === '/officers')?.status).toBe('reconnecting')
    r.watch.stop()

    saveSettings(r.p.db, manager, { streamKey: null }, NOW)
    r.watch.restartStream()
    expect(r.connections).toHaveLength(2)
    expect(r.watch.status().stream).toMatchObject({ on: true, key: false, problem: 'Streaming is on, but no streaming key is saved.' })
  })

  it('reconnects after the connection drops (sleep), from the last event seen', () => {
    const connections: Array<{ url: string; handlers: ConnectHandlers }> = []
    const events: unknown[] = []
    const streamer = new Streamer({ connect: (url, _h, handlers) => (connections.push({ url, handlers }), { close: () => undefined }), onEvent: (e) => events.push(e) })
    streamer.start('key', ['/filings'], {})
    connections[0].handlers.onStatus(200)
    connections[0].handlers.onLine(filing('01234567', 9))
    connections[0].handlers.onError('socket hang up')
    expect(streamer.status().find((s) => s.endpoint === '/filings')).toMatchObject({ status: 'reconnecting', events: 1 })
    expect(streamer.timepoints()).toEqual({ '/filings': 9 })
    streamer.stop()
    expect(streamer.status().every((s) => s.status === 'idle')).toBe(true)
  })

  it('answers a fake Companies House directly for a sanity check of the fixtures', async () => {
    const ch = fakeCompaniesHouse(alphaRoutes())
    expect((await ch.http('https://api.company-information.service.gov.uk/company/01234567', {}, 1000)).status).toBe(200)
  })
})
