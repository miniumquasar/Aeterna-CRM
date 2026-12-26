/**
 * P11.27: listening for changes between scans (watchLocation(),
 * src/main/files/watch.ts; the job `files.watch`, src/main/ipc/files.ts;
 * 08 §5.2).
 *
 * The watch says which top-level folders changed, once the place has been
 * quiet, and the job scans those folders and no other. It listens only to a
 * place that is ready and on a local disk, stops with the jobs, and says
 * once when listening fails.
 *
 * watchLocation() is tested with a stand-in for the system's watch and the
 * timers stood in; the job with the system's own watch on a scratch place.
 * Clients, names and content are made up. What NTFS, APFS and a share give
 * is the owner's check on real PCs (A26).
 */
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { MARKER_FILE, newLocationId, practiceLocation, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { scanLocation } from '@main/files/scan'
import { setFilesSwitches } from '@main/files/switch'
import { FOLDER_EVERY_MS, MOST_WAIT_MS, QUIET_MS, watchLocation, type WatchOptions } from '@main/files/watch'
import { FILES_WATCH_JOB, setWatchHost, WATCH_TIMING } from '@main/ipc/files'
import { clearJobs, registeredJobs, startJobs, stopJobs, type JobContext } from '@main/jobs'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { addClient, createTestDb } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

/** The real timer, kept before the tests stand the timers in: for waiting on the disk. */
const realSetTimeout = setTimeout
const really = (ms: number): Promise<void> => new Promise((resolve) => realSetTimeout(resolve, ms))

describe('watching the place', () => {
  /** A stand-in for the system's watch: the test gives the notices. */
  function standIn(): { options: WatchOptions; notice: (filename: string | null) => void; fail: (err: unknown) => void; closed: () => number; watched: () => Array<[string, unknown]> } {
    let listener: (event: string, filename: string | null) => void = () => undefined
    let onError: (err: unknown) => void = () => undefined
    let closed = 0
    const watched: Array<[string, unknown]> = []
    const options: WatchOptions = {
      monotonicMs: () => Date.now(),
      watch: (root, how, heard) => {
        watched.push([root, how])
        listener = heard
        const watcher = {
          on: (_event: string, handler: (err: unknown) => void) => {
            onError = handler
            return watcher
          },
          close: () => {
            closed++
          }
        }
        return watcher as never
      }
    }
    return { options, notice: (filename) => listener('change', filename), fail: (err) => onError(err), closed: () => closed, watched: () => watched }
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('watches the whole place, and tells the top-level folder a change was in once it has been quiet for two seconds', () => {
    const { options, notice, watched } = standIn()
    const told: string[][] = []
    watchLocation('/made-up/place', (folders) => told.push(folders), options)

    notice('CL0041 Alder/Accounts/Accounts 2026.pdf')
    vi.advanceTimersByTime(QUIET_MS - 1)
    expect(told).toEqual([])
    vi.advanceTimersByTime(1)

    expect(told).toEqual([['CL0041 Alder']])
    expect(watched()).toEqual([['/made-up/place', { recursive: true }]])
    expect(QUIET_MS).toBe(2_000)
  })

  it('tells a run of notices once, with every folder they were in', () => {
    const { options, notice } = standIn()
    const told: string[][] = []
    watchLocation('/made-up/place', (folders) => told.push(folders), options)

    for (let n = 0; n < 40; n++) {
      notice(`CL0041 Alder/Scans/Page ${n}.pdf`)
      notice('CL0042 Birch\\Payroll\\Summary.pdf')
      vi.advanceTimersByTime(100)
    }
    notice('CL0050 Cedar')
    vi.advanceTimersByTime(QUIET_MS)

    expect(told).toEqual([['CL0041 Alder', 'CL0042 Birch', 'CL0050 Cedar']])
  })

  it('waits again with each notice, and tells at the latest after a minute of changes without a pause', () => {
    const { options, notice } = standIn()
    const told: string[][] = []
    watchLocation('/made-up/place', (folders) => told.push(folders), options)

    // A notice every second and a half: the place is never quiet for two.
    for (let ms = 0; ms < MOST_WAIT_MS; ms += 1_500) {
      notice('CL0041 Alder/Large copy.zip')
      vi.advanceTimersByTime(1_500)
      if (ms + 1_500 < MOST_WAIT_MS) expect(told).toEqual([])
    }

    expect(told).toEqual([['CL0041 Alder']])
    expect(MOST_WAIT_MS).toBe(60_000)
  })

  it('tells one folder at most once in ten seconds, and does not keep another waiting for it', () => {
    const { options, notice } = standIn()
    const told: Array<[number, string[]]> = []
    const started = Date.now()
    watchLocation('/made-up/place', (folders) => told.push([Date.now() - started, folders]), options)

    notice('CL0041 Alder/a.pdf')
    vi.advanceTimersByTime(3_000)
    notice('CL0041 Alder/b.pdf')
    notice('CL0042 Birch/c.pdf')
    vi.advanceTimersByTime(20_000)

    expect(told).toEqual([
      [2_000, ['CL0041 Alder']],
      [5_000, ['CL0042 Birch']],
      [2_000 + FOLDER_EVERY_MS, ['CL0041 Alder']]
    ])
    expect(FOLDER_EVERY_MS).toBe(10_000)
  })

  it('holds a folder’s second change, with nothing else to tell, until its ten seconds are up', () => {
    const { options, notice } = standIn()
    const told: Array<[number, string[]]> = []
    const started = Date.now()
    watchLocation('/made-up/place', (folders) => told.push([Date.now() - started, folders]), options)

    notice('CL0041 Alder/a.pdf')
    vi.advanceTimersByTime(3_000)
    notice('CL0041 Alder/b.pdf')
    vi.advanceTimersByTime(6_000)
    expect(told).toEqual([[2_000, ['CL0041 Alder']]])

    vi.advanceTimersByTime(20_000)
    expect(told).toEqual([
      [2_000, ['CL0041 Alder']],
      [2_000 + FOLDER_EVERY_MS, ['CL0041 Alder']]
    ])
  })

  it('tells a folder again straight after its ten seconds, when it changes later', () => {
    const { options, notice } = standIn()
    const told: string[][] = []
    watchLocation('/made-up/place', (folders) => told.push(folders), options)

    notice('CL0041 Alder/a.pdf')
    vi.advanceTimersByTime(QUIET_MS + FOLDER_EVERY_MS)
    notice('CL0041 Alder/b.pdf')
    vi.advanceTimersByTime(QUIET_MS)

    expect(told).toEqual([['CL0041 Alder'], ['CL0041 Alder']])
  })

  it('takes a folder named in another case or another form of an accent as the one folder', () => {
    const { options, notice } = standIn()
    const told: string[][] = []
    watchLocation('/made-up/place', (folders) => told.push(folders), options)

    notice('CL0060 Caf\u00e9/Menu.pdf')
    notice('cl0060 cafe\u0301/Menu.pdf')
    vi.advanceTimersByTime(QUIET_MS)

    expect(told).toEqual([['cl0060 cafe\u0301']])
  })

  it('takes no notice of a name the walk passes over, or of a notice that names nothing', () => {
    const { options, notice } = standIn()
    const told: string[][] = []
    watchLocation('/made-up/place', (folders) => told.push(folders), options)

    for (const name of [
      'CL0041 Alder/~$counts 2026.docx',
      'CL0041 Alder/Accounts/~WRL0003.tmp',
      'CL0041 Alder/Unconfirmed 481516.crdownload',
      'CL0041 Alder/.DS_Store',
      'CL0041 Alder/.hidden/Inside.pdf',
      'CL0041 Alder/Thumbs.db',
      MARKER_FILE,
      '.DS_Store',
      '',
      '/',
      null
    ]) {
      notice(name)
    }
    vi.advanceTimersByTime(MOST_WAIT_MS)

    expect(told).toEqual([])
  })

  it('tells nothing more once it is stopped, and closes the system’s watch', () => {
    const { options, notice, closed } = standIn()
    const told: string[][] = []
    const stop = watchLocation('/made-up/place', (folders) => told.push(folders), options)

    notice('CL0041 Alder/a.pdf')
    stop()
    notice('CL0041 Alder/b.pdf')
    vi.advanceTimersByTime(MOST_WAIT_MS)

    expect(told).toEqual([])
    expect(closed()).toBe(1)
  })

  it('stops when the system’s watch fails, and says so once', () => {
    const { options, notice, fail, closed } = standIn()
    const told: string[][] = []
    const errors: unknown[] = []
    watchLocation('/made-up/place', (folders) => told.push(folders), { ...options, onError: (err) => errors.push(err) })

    notice('CL0041 Alder/a.pdf')
    const fault = Object.assign(new Error('made-up: the drive went'), { code: 'EPERM' })
    fail(fault)
    fail(fault)
    notice('CL0041 Alder/b.pdf')
    vi.advanceTimersByTime(MOST_WAIT_MS)

    expect(errors).toEqual([fault])
    expect(told).toEqual([])
    expect(closed()).toBe(1)
  })

  it('says so when the watch can’t start, and gives a stop that is safe to call', () => {
    const errors: unknown[] = []
    const fault = Object.assign(new Error('made-up: no such place'), { code: 'ENOENT' })
    const stop = watchLocation('/made-up/place', () => undefined, {
      onError: (err) => errors.push(err),
      watch: () => {
        throw fault
      }
    })

    expect(errors).toEqual([fault])
    expect(() => stop()).not.toThrow()
  })

  it('stops though the system’s watch refuses to close', () => {
    const { options, notice } = standIn()
    const told: string[][] = []
    const stop = watchLocation('/made-up/place', (folders) => told.push(folders), {
      ...options,
      watch: (root, how, heard) => {
        const watcher = options.watch?.(root, how, heard)
        return {
          on: (...args: unknown[]) => (watcher as never as { on: (...a: unknown[]) => unknown }).on(...args),
          close: () => {
            throw new Error('made-up: already closed')
          }
        } as never
      }
    })

    expect(() => stop()).not.toThrow()
    notice('CL0041 Alder/a.pdf')
    vi.advanceTimersByTime(MOST_WAIT_MS)
    expect(told).toEqual([])
  })
})

describe('the system’s own watch', () => {
  let scratch = ''
  beforeEach(() => {
    scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-watch-')))
  })
  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true })
  })

  it('tells the folder a file was written in, however deep, and a new top-level folder', async () => {
    mkdirSync(join(scratch, 'CL0041 Alder', 'Accounts', '2026'), { recursive: true })
    const told: string[] = []
    const errors: unknown[] = []
    const stop = watchLocation(scratch, (folders) => told.push(...folders), { quietMs: 60, onError: (err) => errors.push(err) })
    await really(250)

    writeFileSync(join(scratch, 'CL0041 Alder', 'Accounts', '2026', 'Accounts 2026.pdf'), 'made-up accounts')
    mkdirSync(join(scratch, 'CL0042 Birch'))
    for (let waited = 0; waited < 5_000 && told.length < 2 && errors.length === 0; waited += 50) await really(50)
    stop()

    // A system that can't watch a folder and all below it says so through onError, and the hourly scan covers it.
    if (errors.length === 0) expect(told.sort()).toEqual(['CL0041 Alder', 'CL0042 Birch'])
  })
})

describe('the job files.watch', () => {
  const START = new Date('2026-12-26T09:30:00.000Z')
  const ALDER = 'CL0041 Alder & Finch Ltd'
  const BIRCH = 'CL0042 Birchwood Dental LLP'

  type Db = ReturnType<typeof createTestDb>['db']

  let scratch = ''
  let place = ''
  let pcFolder = ''
  let db: Db
  let log: ReturnType<typeof createMemoryLogger>
  let events: Array<{ event: string; payload: unknown }>
  let clock: Date
  let alder = 0

  const context = (over: Partial<JobContext> = {}): JobContext => ({ db, log, now: () => clock, emit: (event, payload) => void events.push({ event, payload }), ...over })

  /** A practice whose place is chosen, connected on this PC, and scanned once, with two clients' folders in it. */
  async function practice(): Promise<void> {
    const id = newLocationId()
    recordPracticeLocation(db, id, null, START)
    await writeMarker(place, id)
    writePcPath(pcFolder, id, place, START)
    alder = addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
    addClient(db, { code: 'CL0042', name: 'Birchwood Dental LLP' })
    mkdirSync(join(place, ALDER))
    mkdirSync(join(place, BIRCH))
    // The scan of the whole place takes the two folders as the clients' own; a scan after a change makes and adopts none.
    await scanLocation(db, place, { cause: 'startup', budgetMs: 60_000 }, START)
  }

  interface Run {
    cause: string
    folders: number
    added: number
    missing: number
    finished_at: string | null
    problem: string | null
  }
  /** The scans after a change that have ended. */
  const runs = (): Array<Pick<Run, 'cause' | 'folders' | 'added' | 'missing'>> =>
    (db.prepare("SELECT cause, folders, added, missing, finished_at, problem FROM file_scans WHERE cause = 'change' ORDER BY id").all() as Run[])
      .filter((run) => run.finished_at !== null || run.problem !== null)
      .map(({ cause, folders, added, missing }) => ({ cause, folders, added, missing }))
  const indexed = (): string[] => db.prepare("SELECT rel_path FROM client_files WHERE state = 'present' ORDER BY rel_path").pluck().all() as string[]

  async function until(check: () => boolean): Promise<void> {
    const giveUp = Date.now() + 8_000
    while (!check()) {
      if (Date.now() > giveUp) throw new Error('The change wasn’t scanned in time.')
      await really(10)
    }
  }
  /** Moves the timers on, and the job's clock with them. */
  async function advance(ms: number): Promise<void> {
    clock = new Date(clock.getTime() + ms)
    await vi.advanceTimersByTimeAsync(ms)
  }
  /** Starts the job and lets it look, so that it is listening if it is going to. */
  async function listening(over: Partial<JobContext> = {}): Promise<void> {
    expect(startJobs(context(over), [FILES_WATCH_JOB])).toEqual([FILES_WATCH_JOB])
    await advance(WATCH_TIMING.firstRunAfterMs)
    await really(300)
  }
  /** Lets the system's notices arrive, then lets the watch's two quiet seconds pass. */
  async function quiet(): Promise<void> {
    await really(300)
    await advance(QUIET_MS)
  }

  beforeEach(() => {
    scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-watch-job-')))
    place = join(scratch, 'Client folders')
    pcFolder = join(scratch, 'this-pc')
    const dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
    for (const dir of [place, pcFolder, dataRoot]) mkdirSync(dir, { recursive: true })
    setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
    db = createTestDb().db
    log = createMemoryLogger()
    events = []
    clock = new Date(START)
    setFilesSwitches({ clientFolders: true })
    registerAllForTest()
    // The scan's own pauses stay real, so that it can run to its end while the job's and the watch's timers, and the watch's clock, are stood in.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] })
  })

  afterEach(() => {
    clearJobs()
    vi.useRealTimers()
    setFilesSwitches(null)
    setWatchHost(null)
    clearClientChangeListeners()
    clearClientDeleteChecks()
    rmSync(scratch, { recursive: true, force: true })
  })

  it('is registered with client folders switched on, and not with them off', () => {
    expect(registeredJobs()).toContain(FILES_WATCH_JOB)
    expect(WATCH_TIMING).toEqual({ firstRunAfterMs: 60_000, everyMs: 300_000, budgetMs: 20_000 })

    setFilesSwitches({ clientFolders: false })
    registerAllForTest()
    expect(registeredJobs()).not.toContain(FILES_WATCH_JOB)
  })

  it('scans the folder a file was saved in, and no other, and tells open screens', async () => {
    await practice()
    writeFileSync(join(place, BIRCH, 'Before.pdf'), 'made-up before')
    await listening()

    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')
    await quiet()
    await until(() => runs().length === 1)

    expect(runs()).toEqual([{ cause: 'change', folders: 1, added: 1, missing: 0 }])
    // The other client's file, there since before the job listened, waits for a scan of the whole place.
    expect(indexed()).toEqual(['Accounts 2026.pdf'])
    expect(events).toEqual([{ event: 'files.changed', payload: { clientIds: [alder], at: expect.any(String) } }])
    expect(log.lines.map((line) => line.slice(line.indexOf('The client')))).toEqual(['The client folders were scanned: 1 new.'])
  })

  it('scans both folders in one run when a file is moved between them', async () => {
    await practice()
    await listening()
    writeFileSync(join(place, ALDER, 'Payroll summary.pdf'), 'made-up payroll')
    await quiet()
    await until(() => runs().length === 1)
    await advance(FOLDER_EVERY_MS)

    renameSync(join(place, ALDER, 'Payroll summary.pdf'), join(place, BIRCH, 'Payroll summary.pdf'))
    await quiet()
    await until(() => runs().length === 2)

    expect(runs()[1]).toEqual({ cause: 'change', folders: 2, added: 0, missing: 0 })
    expect(db.prepare('SELECT ff.folder_name FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id').pluck().all()).toEqual([BIRCH])
  })

  it('doesn’t listen to a place on a network share', async () => {
    await practice()
    const asked: string[] = []
    setWatchHost({
      kindOf: (path) => {
        asked.push(path)
        return 'network'
      }
    })
    await listening()

    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')
    await quiet()
    await really(300)

    expect(asked).toEqual([place])
    expect(runs()).toEqual([])
    expect(log.lines).toEqual([])
  })

  it('doesn’t listen while the place is not ready, and starts once it is', async () => {
    await practice()
    const id = practiceLocation(db)?.id ?? ''
    rmSync(join(place, MARKER_FILE))
    await listening()
    writeFileSync(join(place, ALDER, 'Unheard.pdf'), 'made-up')
    await quiet()
    await really(300)
    expect(runs()).toEqual([])

    await writeMarker(place, id)
    await advance(WATCH_TIMING.everyMs)
    await really(300)
    writeFileSync(join(place, ALDER, 'Heard.pdf'), 'made-up')
    await quiet()
    await until(() => runs().length === 1)

    // The scan of the folder finds both: the notice only said where to look.
    expect(indexed()).toEqual(['Heard.pdf', 'Unheard.pdf'])
  })

  it('does nothing with no place chosen', async () => {
    await listening()
    await advance(WATCH_TIMING.everyMs)
    await really(200)

    expect(runs()).toEqual([])
    expect(log.lines).toEqual([])
  })

  it('stops listening with the jobs', async () => {
    await practice()
    await listening()

    stopJobs()
    writeFileSync(join(place, ALDER, 'After the stop.pdf'), 'made-up')
    await quiet()
    await really(300)

    expect(runs()).toEqual([])
  })

  it('stops listening to a place this PC no longer remembers', async () => {
    await practice()
    await listening()
    rmSync(join(pcFolder, 'client-folders.json'))
    await advance(WATCH_TIMING.everyMs)
    await really(300)

    writeFileSync(join(place, ALDER, 'Unheard.pdf'), 'made-up')
    await quiet()
    await really(300)

    expect(runs()).toEqual([])
  })

  it('says once when listening can’t start, by the fault’s code alone, and listens at a later look once it can', async () => {
    await practice()
    // The system refuses, in words that hold the place's path.
    setWatchHost({
      watch: () => {
        throw Object.assign(new Error(`made-up: no such place ${place}`), { code: 'ENOENT' })
      }
    })
    await listening()

    expect(log.lines.map((line) => line.slice(line.indexOf('Listening')))).toEqual(['Listening for changes in the client folders stopped (ENOENT). The hourly scan carries on.'])
    expect(log.lines[0]).toContain(' WARN ')
    expect(log.lines.join('\n')).not.toContain(scratch)

    // It fails again at the next look, and says nothing more.
    await advance(WATCH_TIMING.everyMs)
    await really(300)
    expect(log.lines).toHaveLength(1)

    setWatchHost(null)
    await advance(WATCH_TIMING.everyMs)
    await really(300)
    writeFileSync(join(place, ALDER, 'Heard again.pdf'), 'made-up')
    await quiet()
    await until(() => runs().length === 1)
    expect(indexed()).toEqual(['Heard again.pdf'])
  })

  it('stops listening when the system’s watch fails, and listens again at the next look', async () => {
    await practice()
    let fail: (err: unknown) => void = () => undefined
    let heard: (event: string, filename: string | null) => void = () => undefined
    let started = 0
    setWatchHost({
      watch: (_root, _how, listener) => {
        started++
        heard = listener
        const watcher = {
          on: (_event: string, handler: (err: unknown) => void) => {
            fail = handler
            return watcher
          },
          close: () => undefined
        }
        return watcher as never
      }
    })
    await listening()
    expect(started).toBe(1)

    fail(Object.assign(new Error('made-up: the drive went'), { code: 'EPERM' }))
    heard('change', `${ALDER}/Unheard.pdf`)
    await advance(QUIET_MS)
    await really(200)
    expect(runs()).toEqual([])
    expect(log.lines.map((line) => line.slice(line.indexOf('Listening')))).toEqual(['Listening for changes in the client folders stopped (EPERM). The hourly scan carries on.'])

    await advance(WATCH_TIMING.everyMs)
    await really(300)
    expect(started).toBe(2)
    writeFileSync(join(place, ALDER, 'Heard.pdf'), 'made-up')
    heard('change', `${ALDER}/Heard.pdf`)
    await advance(QUIET_MS)
    await until(() => runs().length === 1)
    expect(indexed()).toEqual(['Heard.pdf'])
  })

  it('doesn’t scan when this PC may no longer write to the practice’s data', async () => {
    await practice()
    let may = true
    await listening({ mayRun: () => may })
    may = false

    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')
    await quiet()
    await really(300)

    expect(runs()).toEqual([])
    expect(indexed()).toEqual([])
  })

  it('doesn’t scan when whether this PC may write can’t be asked', async () => {
    await practice()
    let broken = false
    await listening({
      mayRun: () => {
        if (broken) throw new Error('made-up: the lease can’t be read')
        return true
      }
    })
    broken = true

    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')
    await quiet()
    await really(300)

    expect(runs()).toEqual([])
  })

  it('logs a scan after a change that fails by the fault’s code alone, and carries on listening', async () => {
    await practice()
    await listening()
    db.exec(`CREATE TRIGGER made_up_fault BEFORE INSERT ON client_files BEGIN SELECT RAISE(ABORT, 'cannot open ${place}/${ALDER}/Passport.pdf'); END`)
    writeFileSync(join(place, ALDER, 'Passport.pdf'), 'made-up passport')
    await quiet()
    await until(() => log.lines.length === 1)

    expect(log.lines[0]).toContain('The scan of the client folders after a change stopped on an error (SQLITE_CONSTRAINT_TRIGGER). The hourly scan carries on.')
    for (const word of ['Passport', 'Alder', scratch, 'cannot open']) expect(log.lines.join('\n')).not.toContain(word)

    db.exec('DROP TRIGGER made_up_fault')
    await advance(FOLDER_EVERY_MS)
    writeFileSync(join(place, ALDER, 'Second.pdf'), 'made-up second')
    await quiet()
    await until(() => indexed().length === 2)
    expect(indexed()).toEqual(['Passport.pdf', 'Second.pdf'])
  })

  it('takes a change that comes while it is scanning in the scan that follows', async () => {
    await practice()
    await listening()
    // A file that takes a while to read, so that the first scan is still running when the second change is told.
    writeFileSync(join(place, ALDER, 'Large.zip'), '')
    truncateSync(join(place, ALDER, 'Large.zip'), 190 * 1024 * 1024)
    await quiet()
    writeFileSync(join(place, BIRCH, 'Meanwhile.pdf'), 'made-up meanwhile')
    await quiet()
    await until(() => indexed().length === 2)

    expect(indexed()).toEqual(['Large.zip', 'Meanwhile.pdf'])
    expect(runs().every((run) => run.cause === 'change')).toBe(true)
  })
})
