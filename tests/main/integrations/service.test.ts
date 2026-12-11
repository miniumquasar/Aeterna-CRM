/**
 * Keeping up with Companies House in the background (companies-house/
 * service.ts and stream.ts): the daily check records changes, keeps client
 * records up to date, notes companies that aren't found, stops when the key
 * is refused, writes nothing while read-only and doesn't call closing the
 * app a problem; the stream keeps only events about clients, remembers
 * where it got to, holds that place while nothing can be saved, and reads
 * Companies House's newline-delimited JSON. Companies House is made up.
 *
 * The holds (07 §53.11, P9.25): a check holds the database from its first
 * read until after its last write, and so does the assistant's model
 * download, the one piece of work the integrations' handlers leave running,
 * until its audit entry is written; stopping the watch forgets the API key.
 * The download is played by a function here; Ollama's own pull is tested in
 * ollama.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiPullProgress } from '@shared/contracts/integrations'
import type { EventName } from '@shared/ipc/events'
import { holdCount, holdNames, onIdle } from '@main/db/gate'
import type * as Ollama from '@main/integrations/assistant/ollama'
import { CHECK_HOLD, CompaniesHouseWatch } from '@main/integrations/companies-house/service'
import { DOWNLOAD_HOLD, stopAssistantDownloads } from '@main/ipc/integrations'
import { readLastRun, readTimepoints, saveSettings, writeLastRun, writeTimepoints } from '@main/integrations/companies-house/settings'
import { companiesDue } from '@main/integrations/companies-house/watch'
import { addClient } from '../../helpers/db'
import { parseStreamLine, Streamer, type Connect, type ConnectHandlers } from '@main/integrations/companies-house/stream'
import { createMemoryLogger, type Logger } from '@main/app/logger'
import { setMacFacts } from '@main/system/mac-conditions'
import { alphaRoutes, fakeCompaniesHouse, json, manager, NOW, practice, profileFixture, staff, type Practice } from './helpers'

/** Each model download started, ended when a test says so. */
const ollama = vi.hoisted(() => ({ downloads: [] as Array<{ model: string; end: (status: string, error?: string | null) => void }> }))

vi.mock('@main/integrations/assistant/ollama', async (importOriginal) => {
  const real = await importOriginal<typeof Ollama>()
  return {
    ...real,
    pullModel: (model: string, onProgress: (p: AiPullProgress) => void): ReturnType<typeof Ollama.pullModel> => {
      let resolve: (p: AiPullProgress) => void = () => undefined
      const done = new Promise<AiPullProgress>((r) => (resolve = r))
      let ended = false
      // Once only, however it ends, as Ollama's own pull.
      const end = (status: string, error: string | null = null): void => {
        if (ended) return
        ended = true
        const last: AiPullProgress = { model, status, completed: null, total: null, done: true, error }
        onProgress(last)
        resolve(last)
      }
      ollama.downloads.push({ model, end })
      return { done, cancel: () => end('Cancelled') }
    }
  }
})

interface Rig {
  p: Practice
  watch: CompaniesHouseWatch
  events: Array<{ event: EventName; payload: unknown }>
  refusal: { why: string | null }
  connections: Array<{ url: string; handlers: ConnectHandlers; closed: boolean }>
}

async function rig(options: { routes?: ReturnType<typeof alphaRoutes>; apiKey?: boolean; stream?: boolean; log?: Logger; mayRunNow?: () => boolean } = {}): Promise<Rig> {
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
    log: options.log ?? createMemoryLogger(),
    http: { http: p.ch.http },
    connect,
    paceMs: 0,
    backOffMs: 0,
    ...(options.mayRunNow ? { mayRunNow: options.mayRunNow } : {})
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

describe('holding the database (07 §53.11)', () => {
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

  it('holds it under the check’s name from the check’s first read until after its last write', async () => {
    const r = await rig()
    current = r.watch
    const held = new Set<number>()
    const prepare = r.p.db.prepare.bind(r.p.db)
    const spy = vi.spyOn(r.p.db, 'prepare').mockImplementation(((source: string) => {
      held.add(holdCount())
      return prepare(source)
    }) as typeof r.p.db.prepare)
    const seen: string[][] = []
    r.p.ch.routes['/company/01234567'] = () => {
      seen.push(holdNames())
      return json(profileFixture())
    }
    await r.watch.look()
    spy.mockRestore()
    // Every read and write of the run, the run's record and its notice among them, was made inside the one hold.
    expect(held).toEqual(new Set([1]))
    expect(seen).toEqual([[CHECK_HOLD]])
    expect(readLastRun(r.p.db)).toMatchObject({ checked: 2 })
    expect(notices(r.p)).toHaveLength(1)
    expect(holdCount()).toBe(0)
  })

  it('lets go once a run is over, a run stopped part-way included', async () => {
    let answer: (v: { status: number; body: string }) => void = () => undefined
    const r = await rig({ routes: { '/company/01234567': () => new Promise((resolve) => (answer = resolve)) } })
    current = r.watch
    expect(r.watch.checkNow()).toMatchObject({ started: true })
    await settle()
    expect(holdNames()).toEqual([CHECK_HOLD])
    // A second check asked for meanwhile starts nothing and takes no second hold.
    expect(r.watch.checkNow()).toMatchObject({ started: false, reason: 'A check is already running.' })
    await r.watch.look()
    expect(holdCount()).toBe(1)
    r.watch.stop()
    answer(json(profileFixture()))
    await r.watch.settled()
    expect(holdCount()).toBe(0)
    expect(readLastRun(r.p.db)).toBeNull()
  })

  it('lets go after a check with nothing to do and after one that fails, and takes none once stopped', async () => {
    const off = await rig({ apiKey: false })
    current = off.watch
    await off.watch.look()
    expect(holdCount()).toBe(0)

    const r = await rig()
    current = r.watch
    await r.watch.look()
    // Both companies were looked at a moment ago: the next look has nothing to do.
    await r.watch.look()
    expect(holdCount()).toBe(0)
    expect(r.p.ch.requests.filter((q) => q.startsWith('/company/'))).toHaveLength(2)

    // The settings can be read for the key, and then not.
    let reads = 0
    const failing = new CompaniesHouseWatch({
      db: () => {
        reads += 1
        if (reads > 1) throw new Error('The database can’t be read just now.')
        return r.p.db
      },
      now: () => NOW,
      writeRefusal: () => null,
      emit: () => undefined,
      log: createMemoryLogger(),
      http: { http: r.p.ch.http },
      paceMs: 0,
      backOffMs: 0
    })
    await expect(failing.look()).rejects.toThrow('The database can’t be read just now.')
    expect(holdCount()).toBe(0)

    r.watch.stop()
    let during = -1
    const stopListening = onIdle(() => (during = holdCount()))
    await r.watch.look()
    stopListening()
    expect([during, holdCount()]).toEqual([-1, 0])
  })

  it('forgets the API key when stopped, after saving the stream’s place, and reads the saved key again at the next use or start', async () => {
    const r = await rig({ stream: true })
    current = r.watch
    r.watch.start()
    const first = r.watch.restClient()
    expect(first).not.toBeNull()
    expect(r.watch.restClient()).toBe(first)
    r.connections[0].handlers.onStatus(200)
    r.connections[0].handlers.onLine(JSON.stringify({ resource_kind: 'filing-history', resource_id: 'f9', resource_uri: '/company/09999999/filing-history/f9', data: {}, event: { timepoint: 9, type: 'changed' } }))

    r.watch.stop()
    expect(readTimepoints(r.p.db)).toEqual({ '/filings': 9 })
    // The saved key changes while the watch is stopped, and nobody tells it.
    saveSettings(r.p.db, manager, { apiKey: 'a-second-made-up-rest-key-98765' }, NOW)
    const again = r.watch.restClient()
    expect(again).not.toBe(first)
    await again!.profile('01234567')
    expect(r.p.ch.keys.at(-1)).toBe('a-second-made-up-rest-key-98765')

    r.watch.stop()
    saveSettings(r.p.db, manager, { apiKey: 'a-third-made-up-rest-key-24680' }, NOW)
    r.watch.start()
    // Changed again while running and nobody tells it: the key read at the start stands, as today.
    saveSettings(r.p.db, manager, { apiKey: 'a-fourth-made-up-rest-key-13579' }, NOW)
    await r.watch.restClient()!.profile('01234567')
    expect(r.p.ch.keys.at(-1)).toBe('a-third-made-up-rest-key-24680')

    r.watch.stop()
    saveSettings(r.p.db, manager, { apiKey: null }, NOW)
    expect(r.watch.restClient()).toBeNull()
    expect(r.watch.checkNow()).toMatchObject({ started: false, reason: 'Add the practice’s Companies House API key in Settings → Companies House first.' })
  })

  it('holds it for a model download until its audit entry is written, or it fails or is cancelled', async () => {
    const p = practice()
    const model = 'llama3.1:8b'
    const atIdle: number[] = []
    const stopListening = onIdle(() => void atIdle.push(p.audit('assistant.download').length))
    try {
      expect(await p.ok('manager', 'assistant.pullModel', { model })).toEqual({ started: true, model })
      expect(holdNames()).toEqual([DOWNLOAD_HOLD])
      // Asking again for the same model starts nothing and takes no second hold.
      expect(await p.ok('manager', 'assistant.pullModel', { model })).toEqual({ started: false, model })
      expect(holdCount()).toBe(1)
      ollama.downloads.at(-1)!.end('Downloaded')
      await settle()
      expect(holdCount()).toBe(0)
      // The audit entry was written before the hold was let go.
      expect(atIdle).toEqual([1])
      expect(p.audit('assistant.download')).toEqual([expect.objectContaining({ summary: `Downloaded the assistant’s model ${model}`, after: { model } })])

      await p.ok('manager', 'assistant.pullModel', { model })
      expect(holdCount()).toBe(1)
      ollama.downloads.at(-1)!.end('Failed', `There is no model called “${model}”. Check the name in Settings → Assistant.`)
      await settle()
      expect(holdCount()).toBe(0)

      await p.ok('manager', 'assistant.pullModel', { model })
      expect(holdCount()).toBe(1)
      expect(await p.ok('manager', 'assistant.cancelPull', undefined)).toEqual({ cancelled: model })
      await settle()
      expect(holdCount()).toBe(0)

      // Stopped at quit.
      await p.ok('manager', 'assistant.pullModel', { model })
      expect(holdCount()).toBe(1)
      stopAssistantDownloads()
      await settle()
      expect(holdCount()).toBe(0)
      expect(atIdle).toEqual([1, 1, 1, 1])
      expect(p.audit('assistant.download')).toHaveLength(1)
    } finally {
      stopListening()
    }
  })
})

describe('the scheduled look waits while the Mac is offline (P9.75i, M-068)', () => {
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
  afterEach(() => {
    Object.defineProperty(process, 'platform', realPlatform)
    setMacFacts(null)
  })

  const HELD = 'The scheduled Companies House check is held while offline; the next one tries again.'
  const heldLines = (log: ReturnType<typeof createMemoryLogger>): string[] => log.lines.filter((l) => l.includes(HELD))
  const looked = (r: Rig): string[] => r.p.ch.requests.filter((q) => q.startsWith('/company/'))

  it('holds a scheduled look while mayRunNow says no, with one line in the log, nothing read and nothing held; the next look tries again', async () => {
    let may = false
    const log = createMemoryLogger()
    const r = await rig({ mayRunNow: () => may, log })
    current = r.watch
    let during = -1
    const stopListening = onIdle(() => (during = holdCount()))
    await r.watch.look()
    stopListening()
    expect(during).toBe(-1)
    expect(looked(r)).toEqual([])
    expect(readLastRun(r.p.db)).toBeNull()
    expect(heldLines(log)).toHaveLength(1)
    expect(heldLines(log)[0]).toMatch(/ INFO /)
    may = true
    await r.watch.look()
    expect(readLastRun(r.p.db)).toMatchObject({ checked: 2 })
    expect(heldLines(log)).toHaveLength(1)
  })

  it('never holds a check someone asked for', async () => {
    const log = createMemoryLogger()
    const r = await rig({ mayRunNow: () => false, log })
    current = r.watch
    expect(r.watch.checkNow()).toEqual({ started: true, total: 2, reason: null })
    await r.watch.settled()
    expect(readLastRun(r.p.db)).toMatchObject({ checked: 2 })
    expect(heldLines(log)).toEqual([])
  })

  it('goes ahead when mayRunNow throws', async () => {
    const r = await rig({
      mayRunNow: () => {
        throw new Error('made up: the network state can’t be read')
      }
    })
    current = r.watch
    await r.watch.look()
    expect(readLastRun(r.p.db)).toMatchObject({ checked: 2 })
  })

  it('without mayRunNow, asks holdBackground: on a Mac the look waits while offline and runs once back online', async () => {
    Object.defineProperty(process, 'platform', { ...realPlatform, value: 'darwin' })
    let online = false
    setMacFacts({ isOnline: () => online })
    const log = createMemoryLogger()
    const r = await rig({ log })
    current = r.watch
    await r.watch.look()
    expect(looked(r)).toEqual([])
    expect(heldLines(log)).toHaveLength(1)
    online = true
    await r.watch.look()
    expect(readLastRun(r.p.db)).toMatchObject({ checked: 2 })
  })

  it('on Windows (and Linux) the look runs as today, offline or not', async () => {
    for (const platform of ['win32', 'linux'] as const) {
      Object.defineProperty(process, 'platform', { ...realPlatform, value: platform })
      setMacFacts({ isOnline: () => false })
      const log = createMemoryLogger()
      const r = await rig({ routes: { ...alphaRoutes({ company_status_detail: 'active-proposal-to-strike-off' }) }, log })
      current = r.watch
      await r.watch.look()
      expect(heldLines(log)).toEqual([])
      expect(looked(r)).toHaveLength(2)
      expect(readLastRun(r.p.db)).toMatchObject({ checked: 2 })
      expect(changes(r.p)).toEqual([{ client_id: 1, summary: expect.stringMatching(/strike off/i), source: 'check' }])
      r.watch.stop()
    }
  })
})
