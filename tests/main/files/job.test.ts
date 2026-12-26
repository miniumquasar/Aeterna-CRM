/**
 * P11.26: the scan as a background job (`files.scan`, registered by
 * registerFilesHandlers(), src/main/ipc/files.ts; 08 §5.2, §5.7).
 *
 * With client folders switched on, the job scans 45 seconds after start-up
 * and then every hour. It does nothing while the place is not ready on this
 * PC, tells open screens what changed, and logs counts only: a run that
 * fails is logged without any file's name or any path, and the job carries
 * on. With the switch off there is no job.
 *
 * The real job, started with the timers stood in and the disk real; clients,
 * names and content are made up.
 */
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { MARKER_FILE, newLocationId, practiceLocation, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { setFilesSwitches } from '@main/files/switch'
import { FILES_SCAN_JOB, SCAN_TIMING } from '@main/ipc/files'
import { clearJobs, registeredJobs, startJobs, stopJobs, type JobContext } from '@main/jobs'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { addClient, createTestDb } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

const START = new Date('2026-12-26T09:30:00.000Z')
const ALDER = 'CL0041 Alder & Finch Ltd'
/** The real timer, kept before the tests stand the timers in: for waiting on the disk. */
const realSetTimeout = setTimeout

type Db = ReturnType<typeof createTestDb>['db']

let scratch = ''
let place = ''
let pcFolder = ''
let db: Db
let log: ReturnType<typeof createMemoryLogger>
let events: Array<{ event: string; payload: unknown }>
let clock: Date

function context(): JobContext {
  return {
    db,
    log,
    now: () => clock,
    emit: (event, payload) => {
      events.push({ event, payload })
    }
  }
}

/** Registers every domain's handlers and jobs with the switch as given. */
function registered(clientFolders: boolean): void {
  setFilesSwitches({ clientFolders })
  registerAllForTest()
}

/** Chooses the place for the practice and connects this PC to it, as the two channels do. */
async function connected(): Promise<void> {
  const id = newLocationId()
  recordPracticeLocation(db, id, null, START)
  await writeMarker(place, id)
  writePcPath(pcFolder, id, place, START)
}

const runs = (): Array<{ cause: string; complete: number; added: number; problem: string | null; finished_at: string | null }> =>
  db.prepare('SELECT cause, complete, added, problem, finished_at FROM file_scans ORDER BY id').all() as never
const ended = (): number => runs().filter((run) => run.finished_at !== null || run.problem !== null).length

/** Waits, in real time, for the disk and the database to catch up with a run the timers started. */
async function until(check: () => boolean): Promise<void> {
  const giveUp = Date.now() + 8_000
  while (!check()) {
    if (Date.now() > giveUp) throw new Error('The job’s run didn’t end in time.')
    await new Promise((resolve) => realSetTimeout(resolve, 10))
  }
}
const aMoment = (): Promise<void> => new Promise((resolve) => realSetTimeout(resolve, 200))

/** Moves the timers on, and the job's clock with them. */
async function advance(ms: number): Promise<void> {
  clock = new Date(clock.getTime() + ms)
  await vi.advanceTimersByTimeAsync(ms)
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-scan-job-')))
  place = join(scratch, 'Client folders')
  pcFolder = join(scratch, 'this-pc')
  const dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  for (const dir of [place, pcFolder, dataRoot]) mkdirSync(dir, { recursive: true })
  setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
  db = createTestDb().db
  log = createMemoryLogger()
  events = []
  clock = new Date(START)
  // The scan's own pauses (setImmediate) stay real, so that it can run to its end while the job's timers are stood in.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})

afterEach(() => {
  clearJobs()
  vi.useRealTimers()
  setFilesSwitches(null)
  clearClientChangeListeners()
  clearClientDeleteChecks()
  rmSync(scratch, { recursive: true, force: true })
})

describe('the job files.scan', () => {
  it('is registered with client folders switched on, and not with them off', () => {
    registered(false)
    expect(registeredJobs()).not.toContain(FILES_SCAN_JOB)

    registered(true)
    expect(registeredJobs()).toContain(FILES_SCAN_JOB)
    expect(FILES_SCAN_JOB).toBe('files.scan')
  })

  it('runs 45 seconds after start-up and then every hour, reading for at most a minute', () => {
    expect(SCAN_TIMING).toEqual({ firstRunAfterMs: 45_000, everyMs: 3_600_000, budgetMs: 60_000 })
  })

  it('scans first as the start-up scan, then hourly, and tells open screens what changed', async () => {
    registered(true)
    await connected()
    const alder = addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
    mkdirSync(join(place, ALDER))
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')

    expect(startJobs(context(), [FILES_SCAN_JOB])).toEqual([FILES_SCAN_JOB])
    await advance(44_000)
    await aMoment()
    expect(runs()).toEqual([])

    await advance(1_000)
    await until(() => ended() === 1)
    expect(runs()).toEqual([{ cause: 'startup', complete: 1, added: 1, problem: null, finished_at: expect.any(String) }])
    expect(events).toEqual([{ event: 'files.changed', payload: { clientIds: [alder], at: expect.any(String) } }])

    writeFileSync(join(place, ALDER, 'Engagement letter.pdf'), 'made-up letter')
    await advance(59 * 60_000)
    await aMoment()
    expect(runs()).toHaveLength(1)

    await advance(60_000)
    await until(() => ended() === 2)
    expect(runs().map((run) => [run.cause, run.added])).toEqual([
      ['startup', 1],
      ['hourly', 1]
    ])
    expect(events).toHaveLength(2)
  })

  it('logs what it wrote as counts, naming no file and no path', async () => {
    registered(true)
    await connected()
    addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
    mkdirSync(join(place, ALDER))
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')
    writeFileSync(join(place, ALDER, 'Engagement letter.pdf'), 'made-up letter')

    startJobs(context(), [FILES_SCAN_JOB])
    await advance(45_000)
    await until(() => ended() === 1)

    expect(log.lines.filter((line) => line.includes('scanned'))).toEqual([expect.stringContaining('The client folders were scanned: 2 new.')])
    const written = log.lines.join('\n')
    for (const word of ['Accounts 2026', 'Engagement', 'Alder', 'CL0041', place, scratch]) expect(written).not.toContain(word)
  })

  it('says each kind of change it wrote, in one line', async () => {
    registered(true)
    await connected()
    addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
    mkdirSync(join(place, ALDER))
    for (const name of ['To edit', 'To rename', 'To delete', 'To put back']) writeFileSync(join(place, ALDER, `${name}.pdf`), `made-up: ${name}`)
    startJobs(context(), [FILES_SCAN_JOB])
    await advance(45_000)
    await until(() => ended() === 1)
    renameSync(join(place, ALDER, 'To put back.pdf'), join(scratch, 'aside'))
    await advance(60 * 60_000)
    await until(() => ended() === 2)

    appendFileSync(join(place, ALDER, 'To edit.pdf'), ', edited')
    renameSync(join(place, ALDER, 'To rename.pdf'), join(place, ALDER, 'Renamed.pdf'))
    rmSync(join(place, ALDER, 'To delete.pdf'))
    renameSync(join(scratch, 'aside'), join(place, ALDER, 'To put back.pdf'))
    writeFileSync(join(place, ALDER, 'New.pdf'), 'made-up: new')
    await advance(60 * 60_000)
    await until(() => ended() === 3)

    expect(log.lines.filter((line) => line.includes('scanned')).map((line) => line.slice(line.indexOf('The client folders')))).toEqual([
      'The client folders were scanned: 4 new.',
      'The client folders were scanned: 1 missing.',
      'The client folders were scanned: 1 new, 1 changed, 1 moved, 1 missing, 1 back.'
    ])
  })

  it('logs a fault that has no code by its kind, and one that is no error at all as unknown: never its words', async () => {
    registered(true)
    await connected()
    let fault: unknown = new TypeError(`cannot stat ${place}/Passport.pdf`)
    const broken: JobContext = {
      ...context(),
      now: () => {
        throw fault
      }
    }

    startJobs(broken, [FILES_SCAN_JOB])
    await advance(45_000)
    await aMoment()
    fault = { code: `not a code: ${place}`, message: 'Passport.pdf' }
    await advance(60 * 60_000)
    await aMoment()

    expect(log.lines.map((line) => line.slice(line.indexOf('The scan')))).toEqual([
      'The scan of the client folders stopped on an error (TypeError). It will run again at its next time.',
      'The scan of the client folders stopped on an error (unknown). It will run again at its next time.'
    ])
    expect(log.lines.join('\n')).not.toContain('Passport')
    expect(log.lines.join('\n')).not.toContain(scratch)
  })

  it('logs nothing for a scan that found nothing changed', async () => {
    registered(true)
    await connected()
    addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
    mkdirSync(join(place, ALDER))

    startJobs(context(), [FILES_SCAN_JOB])
    await advance(45_000)
    await until(() => ended() === 1)

    expect(log.lines).toEqual([])
    expect(events).toEqual([])
  })

  it('does nothing, and records nothing, while no place has been chosen', async () => {
    registered(true)
    addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })

    startJobs(context(), [FILES_SCAN_JOB])
    await advance(45_000)
    await aMoment()

    expect(runs()).toEqual([])
    expect(readdirSync(place)).toEqual([])
    expect(log.lines).toEqual([])
  })

  it('does nothing while the place can’t be reached, and scans once it can', async () => {
    registered(true)
    await connected()
    addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
    // The drive is unplugged, and an empty folder stands where this PC remembers the place to be.
    rmSync(join(place, MARKER_FILE))

    startJobs(context(), [FILES_SCAN_JOB])
    await advance(45_000)
    await aMoment()
    expect(runs()).toEqual([])
    expect(log.lines).toEqual([])
    expect(readdirSync(place)).toEqual([])

    // Plugged in again before the next hour.
    await writeMarker(place, practiceLocation(db)?.id ?? '')
    await advance(60 * 60_000)
    await until(() => ended() === 1)
    expect(runs().map((run) => run.cause)).toEqual(['hourly'])
  })

  it('logs a run that fails without any file’s name or any path, and carries on', async () => {
    registered(true)
    await connected()
    addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
    mkdirSync(join(place, ALDER))
    writeFileSync(join(place, ALDER, 'Passport.pdf'), 'made-up passport')
    // A fault whose own words hold a path and a file's name, as a fault from the disk would.
    db.exec(`CREATE TRIGGER made_up_fault BEFORE INSERT ON client_files BEGIN SELECT RAISE(ABORT, 'cannot open ${place}/${ALDER}/Passport.pdf'); END`)

    startJobs(context(), [FILES_SCAN_JOB])
    await advance(45_000)
    await until(() => ended() === 1)

    expect(log.lines).toHaveLength(1)
    expect(log.lines[0]).toContain(' ERROR ')
    expect(log.lines[0]).toContain('The scan of the client folders stopped on an error (SQLITE_CONSTRAINT_TRIGGER). It will run again at its next time.')
    for (const word of ['Passport', 'Alder', place, scratch, 'cannot open']) expect(log.lines.join('\n')).not.toContain(word)

    db.exec('DROP TRIGGER made_up_fault')
    await advance(60 * 60_000)
    await until(() => ended() === 2)
    expect(runs().map((run) => [run.cause, run.complete, run.added])).toEqual([
      ['startup', 0, 0],
      ['hourly', 1, 1]
    ])
  })

  it('logs a problem the scan ended with, in the scan’s own words', async () => {
    registered(true)
    await connected()
    addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
    // Two folders start with the client's code, so the app can't tell which is the client's.
    mkdirSync(join(place, 'CL0041 Alder old papers'))
    mkdirSync(join(place, 'CL0041 Alder and Finch'))

    startJobs(context(), [FILES_SCAN_JOB])
    await advance(45_000)
    await until(() => ended() === 1)

    expect(log.lines).toEqual([expect.stringContaining('The scan of the client folders ended with a problem. 1 client folder could not be made or matched to a client.')])
    expect(log.lines[0]).toContain(' WARN ')
  })

  it('starts again with a start-up scan after it was stopped', async () => {
    registered(true)
    await connected()
    startJobs(context(), [FILES_SCAN_JOB])
    await advance(45_000)
    await until(() => ended() === 1)

    stopJobs()
    await advance(2 * 60 * 60_000)
    await aMoment()
    expect(runs()).toHaveLength(1)

    startJobs(context(), [FILES_SCAN_JOB])
    await advance(45_000)
    await until(() => ended() === 2)
    expect(runs().map((run) => run.cause)).toEqual(['startup', 'startup'])
  })
})
