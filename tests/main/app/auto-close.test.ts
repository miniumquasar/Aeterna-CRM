/**
 * The controller that closes the practice's data after the last sign-out and
 * opens it again (07 §53.5 to §53.8, P9.29), and the backup check while it is
 * closed (§53.9, P9.29a), on a real encrypted file in a temporary folder, with
 * every migration, the real handlers behind the real `dispatch`, pretend
 * timers, stand-in jobs and a stand-in daily backup step. Nothing in the app
 * uses the controller yet.
 */
import { copyFileSync, existsSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHANNELS, isChannel, type Channel } from '@shared/ipc/contract'
import type { Result } from '@shared/ipc/result'
import {
  BACKUP_CHECK_EVERY_MS,
  BACKUP_OPENING_GAP_MS,
  CLOSE_AFTER_MS,
  COPIED_CHANNELS,
  NO_DATABASE_CHANNELS,
  OPENING_MESSAGES,
  createAutoClose,
  type AutoCloseController,
  type ClosingCopy,
  type CopiedSource
} from '@main/app/auto-close'
import { createMemoryLogger } from '@main/app/logger'
import { createSession } from '@main/auth/service'
import { DatabaseOpenError, openDatabase, reopenDatabase, type Db, type ReopenOptions } from '@main/db/connection'
import { createDatabaseGate, hold, type DatabaseGate } from '@main/db/gate'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { clearSessionBindings, endSession } from '@main/ipc/context'
import { dispatch, type RegistryDeps } from '@main/ipc/registry'
import { clearFieldCrypto, fieldCrypto } from '@main/security/field-crypto'
import { TEST_PASSWORD, TEST_PASSWORD_HASH } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

const KEY = '3c'.repeat(32)
const KEPT = 'appearance.osTheme'
const STOPPED = ['compliance.deadlines', 'integrations.hmrcSync']
const SOURCES: readonly CopiedSource[] = ['auth.status', 'appearance.get', 'licence.status', 'dev.firstUser']
/** A sender no window has, for the copy (as P9.31 will take it). */
const NO_WINDOW = -1
const DAY_MS = 24 * 60 * 60_000
const PARTNER = { username: 'pat.partner', password: TEST_PASSWORD }

const dirs: string[] = []
const connections: Db[] = []
let template = ''

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-auto-close-'))
  dirs.push(d)
  return d
}

/** Lets every promise chain started so far run to its end (setImmediate isn't pretend here). */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve))
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
  await settle()
}

beforeAll(() => {
  // One migrated, encrypted practice file, copied for each test: a partner, the firm and one client.
  const dir = tempDir()
  template = join(dir, 'aeterna.db')
  const { db } = openDatabase({ file: template, key: KEY })
  migrate(db, MIGRATIONS)
  db.prepare("INSERT INTO users (id, username, name, role, password_hash) VALUES (1, 'pat.partner', 'Pat Partner', 'partner', ?)").run(TEST_PASSWORD_HASH)
  db.prepare("INSERT INTO firm (id, name) VALUES (1, 'Alder Accountants LLP')").run()
  db.prepare("INSERT INTO clients (code, name, type, status) VALUES ('AL0001', 'Alder & Sons', 'company', 'active')").run()
  db.close()
})

afterAll(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  registerAllForTest()
  clearSessionBindings()
})

afterEach(() => {
  vi.useRealTimers()
  for (const db of connections.splice(0)) if (db.open) db.close()
})

/** Jobs that only say whether they run. */
function standInJobs() {
  const running = new Set<string>()
  const jobs = {
    running,
    starts: 0,
    stops: 0,
    stopFails: false,
    start() {
      jobs.starts += 1
      for (const name of [KEPT, ...STOPPED]) running.add(name)
    },
    stop() {
      jobs.stops += 1
      if (jobs.stopFails) throw new Error('A stand-in job wouldn’t stop')
      for (const name of [...running]) if (name !== KEPT) running.delete(name)
    },
    startKept() {
      running.add(KEPT)
    }
  }
  return jobs
}

/**
 * Today's daily backup step as the controller sees it: nothing while a backup
 * runs or none is due (`runAutomaticIfDue`); otherwise a backup that reads the
 * practice's data and, made, moves the due time on a day.
 */
function standInBackups() {
  let finish: (() => void) | null = null
  const backups = {
    /** What `due` answers: when the next automatic backup is due, or null (automatic backups off). */
    dueAt: null as Date | null,
    /** Each backup fails: nothing is made and the due time stays. */
    fails: false,
    /** A backup waits for `finishRun()`. */
    slow: false,
    running: false,
    /** When each backup started. */
    runs: [] as Date[],
    made: 0,
    /** Whether the connection was open each time the due time was read. */
    dueReads: [] as boolean[],
    notices: [] as Array<{ title: string; body: string }>,
    finishRun() {
      finish?.()
    },
    due(db: Db, _now: Date): Date | null {
      backups.dueReads.push(db.open)
      return backups.dueAt
    },
    async run(db: Db): Promise<void> {
      const at = new Date()
      const due = backups.dueAt
      if (backups.running || !due || due > at) return
      backups.running = true
      backups.runs.push(at)
      try {
        if (backups.slow) {
          await new Promise<void>((resolve) => {
            finish = resolve
          })
        }
        expect(db.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 1 })
        if (backups.fails) return
        backups.made += 1
        backups.dueAt = new Date(due.getTime() + DAY_MS)
      } finally {
        backups.running = false
      }
    },
    notify(title: string, body: string) {
      backups.notices.push({ title, body })
    }
  }
  return backups
}

interface Harness {
  dir: string
  file: string
  database: DatabaseGate
  controller: AutoCloseController
  log: ReturnType<typeof createMemoryLogger>
  jobs: ReturnType<typeof standInJobs>
  /** The stand-in daily backup step; the controller is given it only with `backups: true`. */
  backups: ReturnType<typeof standInBackups>
  /** What the forgetting step saw when it ran. */
  forgotten: Array<{ attached: boolean; connectionOpen: boolean; files: string[] }>
  /** Each copy taken at closing. */
  copies: ClosingCopy[]
  opens(): number
  /** The next reopenDatabase throws this. */
  failOpenWith(err: Error): void
  /** The next `n` key reads throw. */
  failKeyReads(n: number): void
  call(channel: Channel, req?: unknown): Promise<Result<unknown>>
}

function harness(options: { copy?: () => Promise<ClosingCopy>; forget?: Array<{ name: string; run(): void }>; nobody?: boolean; backups?: boolean } = {}): Harness {
  const dir = tempDir()
  const file = join(dir, 'aeterna.db')
  copyFileSync(template, file)
  const first = reopenDatabase({ file, key: KEY })
  connections.push(first)
  if (options.nobody) first.prepare('UPDATE users SET active = 0').run()
  const database = createDatabaseGate()
  database.attach(first)
  const log = createMemoryLogger()
  const jobs = standInJobs()
  const backups = standInBackups()
  const forgotten: Harness['forgotten'] = []
  const copies: ClosingCopy[] = []
  let opens = 0
  let openFailure: Error | null = null
  let keyFailures = 0
  const ipcLog = createMemoryLogger()
  const plain: RegistryDeps = {
    getDb: () => database.handle,
    log: ipcLog,
    now: () => new Date(),
    emit: () => undefined,
    isReadOnly: () => false,
    onUnauditedWrite: () => undefined
  }
  const controller = createAutoClose({
    database,
    file,
    log,
    readKey: () => {
      if (keyFailures > 0) {
        keyFailures -= 1
        throw new Error('The key store didn’t answer')
      }
      return KEY
    },
    takeCopy:
      options.copy ??
      (async () => {
        const copy: ClosingCopy = {}
        for (const channel of SOURCES) copy[channel] = await dispatch(plain, NO_WINDOW, channel, undefined)
        copies.push(copy)
        return copy
      }),
    jobs,
    forget: options.forget ?? [
      {
        name: 'the field keys',
        run: () => {
          forgotten.push({ attached: database.isOpen, connectionOpen: first.open, files: readdirSync(dir).sort() })
          clearFieldCrypto()
        }
      },
      { name: 'the windows’ sessions', run: () => clearSessionBindings() }
    ],
    ...(options.backups ? { backups } : {}),
    reopen: (o: ReopenOptions) => {
      opens += 1
      if (openFailure) {
        const err = openFailure
        openFailure = null
        throw err
      }
      const db = reopenDatabase(o)
      connections.push(db)
      return db
    }
  })
  const deps: RegistryDeps = { ...plain, gate: controller.gate }
  return {
    dir,
    file,
    database,
    controller,
    log,
    jobs,
    backups,
    forgotten,
    copies,
    opens: () => opens,
    failOpenWith: (err) => {
      openFailure = err
    },
    failKeyReads: (n) => {
      keyFailures = n
    },
    call: (channel, req) => dispatch(deps, 7, channel, req)
  }
}

/** Starts the controller, which closes three seconds later: a person is on record and nobody is signed in. */
async function closedAtStart(h: Harness): Promise<void> {
  h.controller.start()
  await advance(CLOSE_AFTER_MS)
  expect(h.controller.state).toBe('closed')
}

async function signIn(h: Harness, password = TEST_PASSWORD): Promise<Result<unknown>> {
  return h.call('auth.signIn', { ...PARTNER, password })
}

const lines = (h: Harness, text: string): string[] => h.log.lines.filter((line) => line.includes(text))

describe('closing after the last sign-out', () => {
  it('closes three seconds after the last session ends: the file alone on disk, the jobs stopped but the kept one, the forgetting after the close', async () => {
    const h = harness()
    h.controller.start()
    expect(h.jobs.running).toEqual(new Set([KEPT]))
    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true } })
    expect(h.jobs.running).toEqual(new Set([KEPT, ...STOPPED]))
    await h.call('auth.signOut')

    await advance(CLOSE_AFTER_MS - 1)
    expect(h.controller.state).toBe('open')
    expect(h.forgotten).toEqual([])
    await advance(1)

    expect(h.controller.state).toBe('closed')
    expect(h.database.isOpen).toBe(false)
    expect(h.database.handle.open).toBe(false)
    expect(readdirSync(h.dir)).toEqual(['aeterna.db'])
    expect(h.jobs.running).toEqual(new Set([KEPT]))
    expect(h.forgotten).toEqual([{ attached: false, connectionOpen: false, files: ['aeterna.db'] }])
    expect(() => fieldCrypto()).toThrow()
    expect(lines(h, 'The practice’s data is closed: nobody is signed in.')).toHaveLength(1)
  })

  it('waits for a hold, however long, and closes once it is released', async () => {
    const h = harness()
    h.controller.start()
    await signIn(h)
    const release = hold('integrations.hmrcSync.look')
    await h.call('auth.signOut')
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('open')
    expect(lines(h, 'waits for: integrations.hmrcSync.look')).toHaveLength(1)
    await advance(60 * 60_000)
    expect(h.controller.state).toBe('open')
    expect(h.copies).toEqual([])

    release()
    await advance(0)
    expect(h.controller.state).toBe('closed')
    expect(readdirSync(h.dir)).toEqual(['aeterna.db'])
  })

  it('drops the close when someone signs in within the three seconds: nothing was stopped', async () => {
    const h = harness()
    h.controller.start()
    await signIn(h)
    await h.call('auth.signOut')
    await advance(CLOSE_AFTER_MS - 1_000)
    await signIn(h)
    await advance(10 * CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('open')
    expect(h.jobs.stops).toBe(0)
    expect(h.jobs.starts).toBe(1)
    expect(h.copies).toEqual([])
  })

  it('never closes while nobody is on record, and starts the jobs at start-up as today', async () => {
    const h = harness({ nobody: true })
    h.controller.start()
    expect(h.jobs.starts).toBe(1)
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('open')
    const session = createSession(h.database.handle, 1)
    endSession(h.database.handle, session, 'signed_out')
    await advance(DAY_MS)
    expect(h.controller.state).toBe('open')
    expect(h.copies).toEqual([])
    expect(h.jobs.stops).toBe(0)
  })

  it('drops a pending close when the app quits', async () => {
    const h = harness()
    h.controller.start()
    await signIn(h)
    await h.call('auth.signOut')
    h.controller.quit()
    await advance(10 * CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('open')
    expect(h.copies).toEqual([])
    expect(h.jobs.stops).toBe(0)
  })
})

describe('calls while closed', () => {
  it('answers the five copied channels from the copy, without opening the file', async () => {
    const h = harness()
    await closedAtStart(h)
    const [copy] = h.copies
    expect(copy['auth.status']).toMatchObject({ ok: true, data: { signedIn: false, firmName: 'Alder Accountants LLP' } })
    for (const channel of COPIED_CHANNELS) {
      const source = channel === 'auth.signOut' ? 'auth.status' : channel
      expect(await h.call(channel)).toEqual(copy[source])
    }
    expect(h.opens()).toBe(0)
    expect(h.controller.state).toBe('closed')
  })

  it('runs the six channels that need no database, as today, without opening the file', async () => {
    const h = harness()
    await closedAtStart(h)
    expect(await h.call('system.ping')).toMatchObject({ ok: true, data: { pong: true } })
    expect(await h.call('system.info')).toMatchObject({ ok: true, data: { productName: expect.any(String) } })
    expect(await h.call('system.reportRendererError', {})).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(await h.call('unlock.status')).toEqual({ ok: true, data: { active: false, problem: null, dataFolder: null } })
    expect(await h.call('unlock.submit', { recoveryKey: 'x' })).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(await h.call('unlock.quit')).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(h.opens()).toBe(0)
    expect(h.controller.state).toBe('closed')
    expect(lines(h, 'opened with nobody signed in')).toEqual([])
  })

  it('refuses every channel that isn’t public with “Sign in to carry on.”, without opening the file', async () => {
    const h = harness()
    await closedAtStart(h)
    const signedIn = (Object.keys(CHANNELS) as Channel[]).filter((channel) => CHANNELS[channel].auth !== 'public')
    expect(signedIn.length).toBeGreaterThan(100)
    for (const channel of signedIn) {
      expect(await h.call(channel, {}), channel).toEqual({ ok: false, error: { code: 'unauthenticated', message: 'Sign in to carry on.' } })
    }
    expect(h.opens()).toBe(0)
  })

  it('opens the file once for a wrong password and closes it again; the right one opens it, starts the jobs and reads what was written before', async () => {
    const h = harness()
    await closedAtStart(h)
    expect(await signIn(h, 'not the password')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(h.opens()).toBe(1)
    expect(h.controller.state).toBe('open')
    expect(h.jobs.starts).toBe(0)
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('closed')
    expect(h.opens()).toBe(1)
    expect(readdirSync(h.dir)).toEqual(['aeterna.db'])

    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true, firmName: 'Alder Accountants LLP' } })
    expect(h.opens()).toBe(2)
    expect(h.controller.state).toBe('open')
    expect(h.jobs.running).toEqual(new Set([KEPT, ...STOPPED]))
    const db = h.database.handle
    expect(db.prepare("SELECT name FROM clients WHERE code = 'AL0001'").get()).toEqual({ name: 'Alder & Sons' })
    // The wrong password, written while it was open for that call, was counted.
    expect(db.prepare("SELECT count(*) AS n FROM sign_in_events WHERE outcome = 'wrong_password'").get()).toEqual({ n: 1 })
    expect(() => fieldCrypto()).not.toThrow()
    expect(await h.call('clients.list', {})).toMatchObject({ ok: true })
    await advance(DAY_MS)
    expect(h.controller.state).toBe('open')
  })
})

describe('opening fails without harm, and works once the cause is gone', () => {
  async function refusedThenOpened(h: Harness, cause: () => void, cure: () => void, message: string): Promise<void> {
    const before = readdirSync(h.dir).sort()
    cause()
    const during = readdirSync(h.dir).sort()
    expect(await signIn(h)).toEqual({ ok: false, error: { code: 'unavailable', message } })
    expect(h.controller.state).toBe('closed')
    expect(h.database.isOpen).toBe(false)
    expect(readdirSync(h.dir).sort()).toEqual(during)
    cure()
    expect(readdirSync(h.dir).sort()).toEqual(before)
    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true } })
    expect(h.controller.state).toBe('open')
  }

  it('the key file can’t be read just now', async () => {
    const h = harness()
    await closedAtStart(h)
    await refusedThenOpened(
      h,
      () => h.failKeyReads(1),
      () => undefined,
      OPENING_MESSAGES.key
    )
    expect(h.opens()).toBe(1)
  })

  it('another program is using the file', async () => {
    const h = harness()
    await closedAtStart(h)
    await refusedThenOpened(
      h,
      () => h.failOpenWith(new DatabaseOpenError('busy', 'The practice database couldn’t be opened just now.')),
      () => undefined,
      OPENING_MESSAGES.busy
    )
  })

  it('the file was moved away while closed: nothing is created in its place', async () => {
    const h = harness()
    await closedAtStart(h)
    const elsewhere = join(tempDir(), 'moved.db')
    await refusedThenOpened(
      h,
      () => renameSync(h.file, elsewhere),
      () => renameSync(elsewhere, h.file),
      OPENING_MESSAGES.changed
    )
    expect(h.opens()).toBe(1)
  })

  it('the file was changed while closed (a new time, or a journal beside it)', async () => {
    const h = harness()
    await closedAtStart(h)
    const was = statSync(h.file)
    await refusedThenOpened(
      h,
      () => utimesSync(h.file, was.atime, new Date(was.mtime.getTime() + 60_000)),
      () => utimesSync(h.file, was.atime, was.mtime),
      OPENING_MESSAGES.changed
    )
    await h.call('auth.signOut')
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('closed')
    await refusedThenOpened(
      h,
      () => writeFileSync(`${h.file}-wal`, ''),
      () => rmSync(`${h.file}-wal`),
      OPENING_MESSAGES.changed
    )
    // A file that isn't the one closed is never opened at all.
    expect(h.opens()).toBe(2)
    expect(lines(h, 'isn’t the one that was closed')).toHaveLength(2)
  })

  it('the file was swapped for one with another newest migration', async () => {
    const h = harness()
    await closedAtStart(h)
    const was = statSync(h.file)
    const other = reopenDatabase({ file: h.file, key: KEY })
    other.prepare("INSERT INTO schema_migrations (id) VALUES ('9999_from_elsewhere')").run()
    other.pragma('wal_checkpoint(TRUNCATE)')
    other.close()
    utimesSync(h.file, was.atime, was.mtime)
    expect(statSync(h.file).size).toBe(was.size)
    expect(await signIn(h)).toEqual({ ok: false, error: { code: 'unavailable', message: OPENING_MESSAGES.changed } })
    expect(h.controller.state).toBe('closed')
    expect(existsSync(`${h.file}-wal`)).toBe(false)
    expect(lines(h, 'its newest migration is 9999_from_elsewhere')).toHaveLength(1)
  })
})

describe('touches nobody foresaw', () => {
  it('opens for an unexpected touch, logs the caller, and closes again three seconds later', async () => {
    const h = harness()
    await closedAtStart(h)
    expect(h.database.handle.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 1 })
    expect(h.opens()).toBe(1)
    expect(h.controller.state).toBe('open')
    const [warning] = lines(h, 'opened with nobody signed in')
    expect(warning).toContain(' WARN ')
    expect(warning).toContain('for prepare from')
    expect(warning).toContain('auto-close.test.ts')
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('closed')
    expect(readdirSync(h.dir)).toEqual(['aeterna.db'])
  })

  it('refuses a touch during the closing turn itself, and still closes', async () => {
    const order: string[] = []
    let database: DatabaseGate | null = null
    const h = harness({
      forget: [
        { name: 'a step that reads the database', run: () => void database?.handle.prepare('SELECT 1').get() },
        { name: 'the next step', run: () => void order.push('the next step ran') }
      ]
    })
    database = h.database
    await closedAtStart(h)
    expect(h.opens()).toBe(0)
    expect(h.database.isOpen).toBe(false)
    expect(lines(h, 'Forgetting a step that reads the database at closing failed')).toHaveLength(1)
    expect(order).toEqual(['the next step ran'])
    expect(lines(h, 'opened with nobody signed in')).toEqual([])
  })
})

describe('standing down', () => {
  it('a copy that fails leaves the data open with its jobs running, and closing isn’t tried again', async () => {
    let tries = 0
    const h = harness({
      copy: async () => {
        tries += 1
        throw new Error('The licence couldn’t be read')
      }
    })
    h.controller.start()
    await signIn(h)
    await h.call('auth.signOut')
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('open')
    expect(h.controller.stoodDown).toBe(true)
    expect(h.jobs.running).toEqual(new Set([KEPT, ...STOPPED]))
    expect(lines(h, 'stopped at taking the copy')).toHaveLength(1)

    await signIn(h)
    await h.call('auth.signOut')
    await advance(DAY_MS)
    expect(tries).toBe(1)
    expect(h.controller.state).toBe('open')
  })

  it('a job that won’t stop leaves the data open, starts the jobs again and stops further tries', async () => {
    const h = harness()
    h.controller.start()
    await signIn(h)
    h.jobs.stopFails = true
    await h.call('auth.signOut')
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('open')
    expect(h.controller.stoodDown).toBe(true)
    expect(h.database.isOpen).toBe(true)
    expect(h.jobs.starts).toBe(2)
    expect(h.database.handle.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 1 })
    expect(lines(h, 'stopped at stopping the background jobs')).toHaveLength(1)

    h.jobs.stopFails = false
    await signIn(h)
    await h.call('auth.signOut')
    await advance(DAY_MS)
    expect(h.jobs.stops).toBe(1)
    expect(h.controller.state).toBe('open')
  })
})

describe('a day spent closed', () => {
  it('opens nothing, throws nothing and logs nothing', async () => {
    const h = harness()
    await closedAtStart(h)
    const logged = h.log.lines.length
    await advance(DAY_MS)
    expect(h.opens()).toBe(0)
    expect(h.controller.state).toBe('closed')
    expect(h.log.lines.length).toBe(logged)
    expect(readdirSync(h.dir)).toEqual(['aeterna.db'])
  })
})

/** A local time on Monday 16 November 2026, `days` later, in milliseconds. */
const clock = (hour: number, minute: number, second = 0, days = 0): number => new Date(2026, 10, 16 + days, hour, minute, second).getTime()

async function advanceTo(time: number): Promise<void> {
  await advance(time - Date.now())
}

describe('the backup check while closed', () => {
  // Closed at 12:00:03; the check looks 60 seconds later, then every 5 minutes: 12:01:03, 12:06:03 … 12:26:03, 12:31:03.
  async function closedAtNoon(options: { dueAt: Date | null; fails?: boolean; slow?: boolean }): Promise<Harness> {
    vi.setSystemTime(clock(12, 0))
    const h = harness({ backups: true })
    Object.assign(h.backups, options)
    await closedAtStart(h)
    return h
  }

  it('opens once at the first check after a backup due at 12:30, runs the daily step and closes again', async () => {
    const h = await closedAtNoon({ dueAt: new Date(clock(12, 30)) })
    expect(h.backups.dueReads).toEqual([true])
    await advanceTo(clock(12, 31, 3) - 1)
    expect(h.opens()).toBe(0)
    expect(h.backups.runs).toEqual([])

    await advance(1)
    expect(h.opens()).toBe(1)
    expect(h.backups.runs).toEqual([new Date(clock(12, 31, 3))])
    expect(h.backups.made).toBe(1)
    expect(h.controller.state).toBe('open')
    expect(h.jobs.starts).toBe(0)
    expect(lines(h, 'open again, for the automatic backup')).toHaveLength(1)

    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('closed')
    expect(readdirSync(h.dir)).toEqual(['aeterna.db'])
    // The due time is read again, on the open connection, in each closing turn: tomorrow at 12:30 now.
    expect(h.backups.dueReads).toEqual([true, true])
    await advanceTo(clock(12, 30, 0, 1))
    expect(h.opens()).toBe(1)
    expect(h.backups.notices).toEqual([])
    expect(lines(h, 'opened with nobody signed in')).toEqual([])
  })

  it('touches nothing while no backup is due: a pretend day passes with no opening and no log line', async () => {
    const h = await closedAtNoon({ dueAt: new Date(clock(13, 0, 0, 1)) })
    const logged = h.log.lines.length
    await advance(DAY_MS)
    expect(h.opens()).toBe(0)
    expect(h.backups.runs).toEqual([])
    expect(h.backups.dueReads).toEqual([true])
    expect(h.log.lines.length).toBe(logged)
    expect(h.controller.state).toBe('closed')

    // Due an hour later, it is made at the next check.
    await advance(60 * 60_000 + BACKUP_CHECK_EVERY_MS)
    expect(h.backups.made).toBe(1)
  })

  it('opens nothing with automatic backups off', async () => {
    const h = await closedAtNoon({ dueAt: null })
    await advance(3 * DAY_MS)
    expect(h.opens()).toBe(0)
    expect(h.backups.runs).toEqual([])
    expect(h.backups.notices).toEqual([])
    expect(h.controller.state).toBe('closed')
  })

  it('an opening that fails shows the desktop notice once, is logged, and is tried again an hour later', async () => {
    const h = await closedAtNoon({ dueAt: new Date(clock(12, 30)) })
    h.failKeyReads(1)
    await advanceTo(clock(12, 31, 3))
    expect(h.backups.notices).toEqual([{ title: 'The automatic backup didn’t work', body: `${OPENING_MESSAGES.key} It is tried again in an hour.` }])
    const [warning] = lines(h, 'couldn’t be opened for the automatic backup')
    expect(warning).toContain(' WARN ')
    expect(h.controller.state).toBe('closed')
    expect(h.database.isOpen).toBe(false)
    expect(readdirSync(h.dir)).toEqual(['aeterna.db'])

    // Nothing more within the hour: the checks every 5 minutes leave it alone.
    await advanceTo(clock(13, 31, 3) - 1)
    expect(h.backups.notices).toHaveLength(1)
    expect(lines(h, 'couldn’t be opened for the automatic backup')).toHaveLength(1)
    expect(h.opens()).toBe(0)
    expect(h.backups.runs).toEqual([])

    // An hour on, the key reads again: the backup is made and the data closes.
    await advance(1)
    expect(h.opens()).toBe(1)
    expect(h.backups.runs).toEqual([new Date(clock(13, 31, 3))])
    expect(h.backups.made).toBe(1)
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('closed')
    expect(h.backups.notices).toHaveLength(1)
  })

  it('never opens the file for backups more than once an hour, even while each backup fails', async () => {
    const h = await closedAtNoon({ dueAt: new Date(clock(12, 30)), fails: true })
    await advanceTo(clock(16, 30))
    const runs = h.backups.runs.map((run) => run.getTime())
    expect(runs).toHaveLength(4)
    expect(runs[0]).toBe(clock(12, 31, 3))
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i] - runs[i - 1]).toBeGreaterThanOrEqual(BACKUP_OPENING_GAP_MS)
      expect(runs[i] - runs[i - 1]).toBeLessThan(BACKUP_OPENING_GAP_MS + BACKUP_CHECK_EVERY_MS)
    }
    // Every opening was for a backup, and the data closed again after each.
    expect(h.opens()).toBe(4)
    expect(h.backups.made).toBe(0)
    expect(h.controller.state).toBe('closed')
    expect(h.backups.dueReads).toEqual([true, true, true, true, true])
  })

  it('a sign-in during the backup signs in at once, and no second backup starts', async () => {
    const h = await closedAtNoon({ dueAt: new Date(clock(12, 30)), slow: true })
    await advanceTo(clock(12, 31, 3))
    expect(h.backups.running).toBe(true)
    expect(h.opens()).toBe(1)

    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true } })
    expect(h.backups.running).toBe(true)
    expect(h.opens()).toBe(1)
    expect(h.jobs.running).toEqual(new Set([KEPT, ...STOPPED]))
    // The daily job, started by the sign-in, finds the backup running; the check no longer looks while the data is open.
    await h.backups.run(h.database.handle)
    await advance(30 * 60_000)
    expect(h.backups.runs).toHaveLength(1)

    h.backups.finishRun()
    await advance(0)
    expect(h.backups.made).toBe(1)
    expect(h.backups.running).toBe(false)
    expect(h.controller.state).toBe('open')
    // Its next run finds the backup made.
    await h.backups.run(h.database.handle)
    expect(h.backups.runs).toHaveLength(1)

    await h.call('auth.signOut')
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('closed')
    await advance(12 * 60 * 60_000)
    expect(h.backups.runs).toHaveLength(1)
    expect(h.opens()).toBe(1)
  })

  it('a sign-out during the backup closes only once the daily step has ended', async () => {
    const h = await closedAtNoon({ dueAt: new Date(clock(12, 30)), slow: true })
    await advanceTo(clock(12, 31, 3))
    await signIn(h)
    await h.call('auth.signOut')
    await advance(CLOSE_AFTER_MS)
    expect(h.controller.state).toBe('open')
    expect(lines(h, 'waits for: backup.closedCheck')).toHaveLength(1)

    h.backups.finishRun()
    await advance(0)
    expect(h.controller.state).toBe('closed')
    expect(h.backups.made).toBe(1)
    expect(readdirSync(h.dir)).toEqual(['aeterna.db'])
  })

  it('quitting stops the check', async () => {
    const h = await closedAtNoon({ dueAt: new Date(clock(12, 30)) })
    h.controller.quit()
    await advance(DAY_MS)
    expect(h.opens()).toBe(0)
    expect(h.backups.runs).toEqual([])
  })
})

describe('the two short channel lists', () => {
  it('name only public channels that exist, once each', () => {
    const lists = [...COPIED_CHANNELS, ...NO_DATABASE_CHANNELS]
    expect(new Set(lists).size).toBe(lists.length)
    for (const channel of lists) {
      expect(isChannel(channel), channel).toBe(true)
      expect(CHANNELS[channel].auth, channel).toBe('public')
    }
  })
})
