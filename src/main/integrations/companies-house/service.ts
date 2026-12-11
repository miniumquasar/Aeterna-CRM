/**
 * Keeping up with Companies House for the practice's clients. Two ways,
 * both recorded the same way (watch.ts):
 *
 *   The check         needs the practice's API key. Each live client
 *                     company's profile is read about once a second — well
 *                     inside Companies House's limit (600 requests in five
 *                     minutes), so searches still work meanwhile, and 2,000
 *                     companies take about 37 minutes, inside the hour
 *                     between looks. The first look is two minutes after the
 *                     app opens and takes every company last checked over an
 *                     hour ago; then it looks hourly and takes those last
 *                     checked over four hours ago (OD-66). A run interrupted
 *                     by closing the app carries on next time.
 *   The stream        needs a separate streaming key. Every event on the
 *                     register arrives; only those about the practice's
 *                     clients are kept. Where it got to is saved, so events
 *                     published while the app was closed come in when it
 *                     reopens, as far back as Companies House keeps.
 *
 * On a Mac a scheduled look waits while the Mac is offline (P9.75i, M-068):
 * one line in the log, nothing held or read, and the next look tries again,
 * taking what the held one would have. A check someone starts never waits,
 * and elsewhere every look runs as before (system/mac-conditions.ts).
 *
 * Nothing is written while the app is read-only (licence). The stream's
 * saved place then stays put, so what was published meanwhile comes in once
 * the app can save again; the daily check catches up regardless.
 *
 * A check holds the database (07 §53.11) from before its first read until
 * after its last write, so a close never cuts a run in half. Stopping the
 * watch saves the stream's place and forgets the API key it was given; the
 * next use reads the saved key again.
 *
 * Everything the watch needs from outside (the database, the clock, the
 * licence, the network, the window) comes through `WatchDeps`, so tests play
 * Companies House and run a check in milliseconds.
 */
import type { ChCheckStart, ChLastRun, ChStreamEndpoint, ChWatchStatus } from '@shared/contracts/integrations'
import type { ApiEvents } from '@shared/ipc/events'
import type { Db } from '../../db/connection'
import { heldWhile } from '../../db/gate'
import { notify, type NotificationInput, type NotificationSeverity } from '../../access/notify'
import { holdBackground } from '../../system/mac-conditions'
import { CompaniesHouseClient, CompaniesHouseError, parseProfile, type ClientOptions } from './client'
import { apiKey, chosenStreams, dailyCheckOn, readLastRun, readTimepoints, streamKey, streamingOn, writeLastRun, writeTimepoints, type Timepoints } from './settings'
import { Streamer, type ChStreamEvent, type Connect } from './stream'
import { changesFromEvent, companiesDue, DUE_AT_START_HOURS, DUE_HOURS, eventCompany, recordChanges, recordProblem, recordProfile, watchCounts, watchedCompanies, type WatchedCompany } from './watch'

export interface WatchDeps {
  db: () => Db
  now: () => Date
  /** Why nothing can be written just now (the licence), or null. */
  writeRefusal: () => string | null
  emit: <E extends keyof ApiEvents>(event: E, payload: ApiEvents[E]) => void
  log: { info(message: string): void; warn(message: string, err?: unknown): void; error(message: string, err?: unknown): void }
  /** The REST client's wiring (tests pass fixtures). */
  http?: ClientOptions
  /** The stream's wiring (tests pass a stand-in). */
  connect?: Connect
  streamBase?: string
  /** About one request a second; tests shorten it. */
  paceMs?: number
  /** How long to wait after Companies House says "slow down". */
  backOffMs?: number
  /**
   * Whether a scheduled look may run now (P9.75i): false holds it, logged,
   * until the next look; a throw counts as yes. Never asked for a check
   * someone started. Left out, holdBackground's answer: on a Mac, no while it
   * is offline; elsewhere always yes, as before.
   */
  mayRunNow?: () => boolean
}

export const FIRST_RUN_MS = 2 * 60_000
export const LOOK_EVERY_MS = 60 * 60_000
export const PACE_MS = 1_100
/** Stop a run after this many failures in a row when Companies House can't be reached. */
export const GIVE_UP_AFTER = 5
/** The name a check holds the database under (07 §53.11). */
export const CHECK_HOLD = 'integrations.companiesHouse.check'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const count = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`

/**
 * The notice to managers and partners when a check finishes (07 §16.3 item
 * 1), so the nightly check leaves a line in the bell even when nobody was
 * watching: `info` when nothing needs a look, `warning` when red flags were
 * seen, `danger` when the check stopped. One per run, deduped on the finish
 * time.
 */
export function checkFinishedNotice(run: ChLastRun, redFlags: number): NotificationInput {
  const severity: NotificationSeverity = run.stoppedBecause ? 'danger' : redFlags ? 'warning' : 'info'
  const counts = `${count(run.checked, 'company', 'companies')}, ${count(run.changes, 'change', 'changes')}, ${count(redFlags, 'red flag', 'red flags')}`
  const updated = run.clientsUpdated
    ? `Company statuses brought in line for ${count(run.clientsUpdated, 'client', 'clients')}`
    : 'No client’s company status needed bringing in line'
  const notFound = run.notFound ? `${count(run.notFound, 'company', 'companies')} not found` : 'every company found'
  const body = `${updated}; ${notFound}.${run.stoppedBecause ? ` The check stopped: ${run.stoppedBecause}` : ''}`
  return {
    audience: 'managers',
    kind: 'companiesHouse.checkFinished',
    severity,
    title: `Companies House check ${run.stoppedBecause ? 'stopped' : 'done'}: ${counts}`,
    body,
    dedupeKey: `companiesHouse.checkFinished:${run.finishedAt}`,
    route: 'companiesHouseWatch'
  }
}

export class CompaniesHouseWatch {
  private firstTimer: ReturnType<typeof setTimeout> | null = null
  private everyTimer: ReturnType<typeof setInterval> | null = null
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private running: { done: number; total: number } | null = null
  private stopping = false
  /** A scheduled look has run since start(): later looks take what is over four hours old, not one. */
  private lookedSinceStart = false
  private watched: { at: number; map: Map<string, WatchedCompany> } | null = null
  /** The last event dealt with on each stream since the place was last saved. */
  private handled: Timepoints = {}
  /** Events are arriving while nothing can be saved (read-only). */
  private refusing = false
  private client: CompaniesHouseClient | null = null
  private readonly streamer: Streamer
  /** A run finishing, for tests to wait on. */
  private current: Promise<void> | null = null

  constructor(private readonly deps: WatchDeps) {
    this.streamer = new Streamer({
      connect: deps.connect,
      base: deps.streamBase,
      onEvent: (e) => this.onEvent(e),
      onStatus: () => this.deps.emit('companiesHouse.changed', { at: this.deps.now().toISOString(), changes: 0 })
    })
  }

  /** Starts the timers and the stream (start-up step 9). */
  start(): void {
    this.stopping = false
    this.lookedSinceStart = false
    this.apiKeyChanged()
    this.restartStream()
    this.firstTimer = setTimeout(() => void this.look(), FIRST_RUN_MS)
    this.firstTimer.unref?.()
    this.everyTimer = setInterval(() => void this.look(), LOOK_EVERY_MS)
    this.everyTimer.unref?.()
  }

  /**
   * Stops the timers and the stream, saving the stream's place first, then
   * forgets the REST client and the key in it (07 §53.6): the next
   * `restClient()` or `start()` reads the saved key again.
   */
  stop(): void {
    this.stopping = true
    if (this.firstTimer) clearTimeout(this.firstTimer)
    if (this.everyTimer) clearInterval(this.everyTimer)
    this.firstTimer = null
    this.everyTimer = null
    this.saveTimepoints()
    this.streamer.stop()
    this.client = null
  }

  /** The API key was saved or changed: use it from now on. */
  apiKeyChanged(): void {
    const key = this.safely(() => apiKey(this.deps.db()))
    this.client = key ? new CompaniesHouseClient(key, this.deps.http) : null
  }

  /** The REST client with the saved key, or null when none is saved. */
  restClient(): CompaniesHouseClient | null {
    if (!this.client) this.apiKeyChanged()
    return this.client
  }

  /** The client list changed (an import, a company number edited): look again at which companies to watch. */
  companiesChanged(): void {
    this.watched = null
  }

  /** Starts a check now (partners and managers): the companies it will look at. */
  checkNow(): ChCheckStart {
    if (!this.restClient()) return { started: false, total: 0, reason: 'Add the practice’s Companies House API key in Settings → Companies House first.' }
    if (this.running) return { started: false, total: this.running.total, reason: 'A check is already running.' }
    const refusal = this.deps.writeRefusal()
    if (refusal) return { started: false, total: 0, reason: refusal }
    const total = companiesDue(this.deps.db(), this.deps.now(), 0).length
    if (!total) return { started: false, total: 0, reason: 'No current client has a company number to check.' }
    void this.runCheck(true)
    return { started: true, total, reason: null }
  }

  /**
   * The scheduled look (the timers; tests call it with their own clock): the
   * first after start takes every company last checked over an hour ago,
   * each later one those last checked over four hours ago (OD-66).
   */
  look(): Promise<void> {
    return this.runCheck(false)
  }

  /** Waits for a check running now to finish (tests). */
  async settled(): Promise<void> {
    while (this.current) await this.current
  }

  private safely<T>(fn: () => T): T | null {
    try {
      return fn()
    } catch (err) {
      this.deps.log.warn('Companies House settings couldn’t be read.', err)
      return null
    }
  }

  /**
   * Runs one check unless one is running or the watch has stopped, inside a
   * hold of the database (07 §53.11) from before its first read until after
   * its last write; a check with nothing to do, or one that throws, lets go too.
   */
  private async runCheck(asked: boolean): Promise<void> {
    if (this.running || this.stopping) return
    if (!asked && this.held()) return
    await heldWhile(CHECK_HOLD, () => this.check(asked))
  }

  /**
   * Whether a scheduled look waits (P9.75i): `mayRunNow`, or on a Mac
   * holdBackground, said no. One line in the log, nothing held or read; the
   * next look tries again, the first look's rule kept if it was the first.
   */
  private held(): boolean {
    let may = true
    try {
      may = this.deps.mayRunNow ? this.deps.mayRunNow() : holdBackground() === null
    } catch {
      may = true
    }
    if (may) return false
    this.deps.log.info('The scheduled Companies House check is held while offline; the next one tries again.')
    return true
  }

  private async check(asked: boolean): Promise<void> {
    const client = this.restClient()
    if (!client) return
    if (!asked && !dailyCheckOn(this.deps.db())) return
    const db = this.deps.db()
    // Asked for: every company now. The first look after start: those last checked over an hour ago; later looks: over four hours ago.
    const olderThan = asked ? 0 : this.lookedSinceStart ? DUE_HOURS : DUE_AT_START_HOURS
    if (!asked) this.lookedSinceStart = true
    const due = companiesDue(db, this.deps.now(), olderThan)
    if (!due.length) return
    let finish: () => void = () => undefined
    this.current = new Promise<void>((r) => (finish = r))
    this.running = { done: 0, total: due.length }
    this.pushProgress()
    const run: ChLastRun = { finishedAt: '', checked: 0, changes: 0, problems: 0, clientsUpdated: 0, notFound: 0, stoppedBecause: null }
    // Companies seen with a red flag at this run (a strike-off proposal, a status other than active, filings overdue): for the notice when it finishes.
    let redFlags = 0
    let failuresInARow = 0
    // Closing the app part-way isn't a problem to report: the companies not reached are still due, so the next run carries on.
    let closed = false
    const pace = this.deps.paceMs ?? PACE_MS
    try {
      for (const company of due) {
        if (this.stopping) {
          closed = true
          break
        }
        const refusal = this.deps.writeRefusal()
        if (refusal) {
          run.stoppedBecause = refusal
          break
        }
        try {
          const { raw, profile } = await client.rawProfile(company.companyNumber)
          // The app may have closed, or stopped saving, while Companies House answered.
          if (this.stopping) {
            closed = true
            break
          }
          const refusedNow = this.deps.writeRefusal()
          if (refusedNow) {
            run.stoppedBecause = refusedNow
            break
          }
          if (!profile.status) throw new CompaniesHouseError('Companies House sent a profile without a status.', null)
          const r = recordProfile(db, company, profile, this.deps.now(), { source: 'check', raw })
          run.checked += 1
          run.changes += r.changeIds.length
          if (r.clientUpdated) run.clientsUpdated += 1
          if (profile.redFlags.length) redFlags += 1
          if (r.changeIds.length) this.deps.emit('companiesHouse.changed', { at: this.deps.now().toISOString(), changes: r.changeIds.length })
          failuresInARow = 0
        } catch (err) {
          const status = err instanceof CompaniesHouseError ? err.status : null
          if (status === 404) {
            recordProblem(db, company, 'Not found at Companies House', this.deps.now(), true)
            run.problems += 1
            run.notFound += 1
            run.checked += 1
          } else if (status === 401 || status === 403) {
            run.stoppedBecause = err instanceof Error ? err.message : 'Companies House refused the API key. Check it in Settings.'
            break
          } else if (status === 429) {
            run.problems += 1
            await sleep(this.deps.backOffMs ?? 60_000)
          } else {
            recordProblem(db, company, err instanceof Error ? err.message : 'Companies House couldn’t be reached.', this.deps.now())
            run.problems += 1
            failuresInARow += 1
            if (failuresInARow >= GIVE_UP_AFTER) {
              run.stoppedBecause = err instanceof Error ? err.message : 'Companies House couldn’t be reached.'
              break
            }
          }
        }
        if (this.running) this.running.done += 1
        if (this.running && (this.running.done % 10 === 0 || this.running.done === this.running.total)) this.pushProgress()
        if (pace > 0) await sleep(pace)
      }
    } catch (err) {
      this.deps.log.error('The Companies House check stopped unexpectedly.', err)
      run.stoppedBecause = 'The check stopped unexpectedly; it will run again later.'
    } finally {
      this.running = null
      run.finishedAt = this.deps.now().toISOString()
      if (!closed) {
        try {
          writeLastRun(db, run)
        } catch {
          /* the next run tries again */
        }
        try {
          notify(db, checkFinishedNotice(run, redFlags), this.deps.now())
        } catch (err) {
          this.deps.log.warn('The Companies House check’s notice couldn’t be saved.', err)
        }
        this.deps.log.info(`Companies House: checked ${run.checked} of ${due.length} companies, ${run.changes} changes, ${run.problems} problems, ${run.clientsUpdated} client statuses updated, ${run.notFound} not found${run.stoppedBecause ? `; stopped: ${run.stoppedBecause}` : ''}.`)
      }
      this.pushProgress()
      if (run.changes || run.clientsUpdated) this.deps.emit('companiesHouse.changed', { at: this.deps.now().toISOString(), changes: run.changes })
      this.current = null
      finish()
    }
  }

  // ── The stream ─────────────────────────────────────────────────────────────

  /** Starts or stops the stream to match the settings (streaming on, a streaming key saved, which streams). */
  restartStream(): void {
    this.saveTimepoints()
    this.streamer.stop()
    this.refusing = false
    const db = this.deps.db()
    const key = this.safely(() => streamKey(db))
    if (!streamingOn(db) || !key) return
    this.streamer.start(key, chosenStreams(db), readTimepoints(db))
  }

  private watchedNow(): Map<string, WatchedCompany> {
    if (!this.watched || Date.now() - this.watched.at > 5 * 60_000) this.watched = { at: Date.now(), map: watchedCompanies(this.deps.db()) }
    return this.watched.map
  }

  /**
   * One event from the stream. Only those about the practice's clients are
   * kept. While nothing can be saved (read-only) the saved place stays where
   * it was, and once saving works again the stream picks up from there.
   */
  onEvent(event: ChStreamEvent): void {
    if (this.deps.writeRefusal()) {
      this.refusing = true
      return
    }
    if (this.refusing) {
      this.refusing = false
      setImmediate(() => this.restartStream())
      return
    }
    try {
      const number = eventCompany(event)
      const company = number ? this.watchedNow().get(number) : undefined
      if (company) {
        let ids: number[] = []
        const db = this.deps.db()
        if (event.endpoint === '/companies') {
          if (event.type !== 'deleted' && typeof event.data.company_status === 'string') {
            ids = recordProfile(db, company, parseProfile(event.data, company.companyNumber), this.deps.now(), { source: 'stream', raw: event.data }).changeIds
          }
        } else {
          ids = recordChanges(db, company, 'stream', changesFromEvent(event), this.deps.now())
        }
        if (ids.length) this.deps.emit('companiesHouse.changed', { at: this.deps.now().toISOString(), changes: ids.length })
      }
    } catch (err) {
      this.deps.log.error('A Companies House stream event couldn’t be recorded.', err)
    }
    // Dealt with, or not about a client: the place moves on.
    if (event.timepoint !== null) {
      this.handled[event.endpoint] = event.timepoint
      this.saveTimepointsSoon()
    }
  }

  private saveTimepoints(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    if (!Object.keys(this.handled).length) return
    try {
      const db = this.deps.db()
      writeTimepoints(db, { ...readTimepoints(db), ...this.handled })
      this.handled = {}
    } catch {
      /* saved next time */
    }
  }

  private saveTimepointsSoon(): void {
    if (!this.saveTimer) {
      this.saveTimer = setTimeout(() => this.saveTimepoints(), 30_000)
      this.saveTimer.unref?.()
    }
  }

  // ── Telling the window ─────────────────────────────────────────────────────

  private pushProgress(): void {
    this.deps.emit('companiesHouse.checkProgressed', this.running ? { ...this.running } : null)
  }

  /** How the app keeps up with Companies House, for Settings, the client file and Activity. */
  status(): ChWatchStatus {
    const db = this.deps.db()
    const hasKey = !!this.restClient()
    const dailyCheck = dailyCheckOn(db)
    const counts = watchCounts(db)
    const selected = new Set<ChStreamEndpoint>(chosenStreams(db))
    const streams = this.streamer.status().filter((s) => selected.has(s.endpoint))
    const streamOn = streamingOn(db)
    const hasStreamKey = !!this.safely(() => streamKey(db))
    const connected = streams.filter((s) => s.status === 'connected').length
    const streamProblem = streamOn && !hasStreamKey ? 'Streaming is on, but no streaming key is saved.' : (streams.find((s) => s.error)?.error ?? null)
    const last = readLastRun(db)
    const running = this.running ? { ...this.running } : null

    let tone: ChWatchStatus['tone'] = 'ok'
    let text: string
    const n = (count: number, one: string, more: string): string => `${count} ${count === 1 ? one : more}`
    if (!hasKey && !(streamOn && hasStreamKey)) {
      tone = 'off'
      text = 'Not set up: add the practice’s Companies House API key.'
    } else if (running) {
      text = `Checking ${running.done} of ${running.total} companies…`
    } else if (hasKey && !dailyCheck) {
      tone = 'off'
      text = 'The company check is off.'
    } else if (last?.stoppedBecause) {
      tone = 'attention'
      text = `The last check stopped: ${last.stoppedBecause}`
    } else if (last) {
      const when = new Date(last.finishedAt)
      const at = `at ${when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} on ${when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
      // The run counted the companies due when it started; the client list may have changed since (07 §16.1), so say both when they differ.
      const checked = last.checked === counts.companies ? `Checked ${n(last.checked, 'company', 'companies')} ${at}` : `Checked ${at}: ${last.checked} checked, ${counts.companies} watched now`
      text = `${checked}; ${n(last.changes, 'change', 'changes')} found; ${n(last.clientsUpdated, 'client status', 'client statuses')} updated; ${last.notFound} not found.`
    } else {
      text = counts.companies ? `${n(counts.companies, 'client company', 'client companies')} to check; the first check starts a couple of minutes after the app opens.` : 'No current client has a company number yet.'
    }
    if ((streamProblem || counts.notFound) && tone === 'ok') tone = 'attention'
    return {
      tone,
      text,
      apiKey: hasKey,
      dailyCheck,
      running,
      lastRun: last,
      companies: counts.companies,
      notFound: counts.notFound,
      redFlags: counts.redFlags,
      stream: { on: streamOn, key: hasStreamKey, connected, streams, problem: streamProblem }
    }
  }
}
