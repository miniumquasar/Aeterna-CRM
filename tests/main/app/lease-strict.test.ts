/**
 * The strict lease for a network folder (07 §58.2 items 1 to 5, OD-106;
 * P9.43, P9.44): an exclusive create, a read-back after the settle, and a
 * stale lock set aside only once confirmed; then the holder's heartbeat on
 * the lock's counter, its check and release, and another PC's watch, which
 * judges silence by the counter and this PC's monotonic clock alone. The
 * last blocks run two simulated PCs on one folder through every interleaving
 * of their steps, and pin who calls them: start-up's step 2
 * (src/main/startup/data-folder.ts, P9.49, behind the networkFolders switch),
 * and the closing controller's builder, which takes the lease again at
 * sign-in (src/main/startup/auto-close.ts, P9.55a).
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LEASE_FILE,
  LEASE_LOCK_FILE,
  LEASE_REFRESH_MS,
  LEASE_SETTLE_MS,
  LEASE_SILENT_MS,
  LEASE_WATCH_MS,
  LeaseInUseError,
  LeaseNotTakenError,
  acquireLease,
  acquireStrictLease,
  holdStrictLease,
  parseLease,
  parseLeaseLock,
  readLease,
  readLeaseLock,
  setAsideLockFile,
  watchLease,
  writeLease,
  type AcquireStrictLeaseOptions,
  type DataLease,
  type HoldStrictLeaseOptions,
  type LeaseLock,
  type LeaseWatchReading,
  type LeaseWatchState,
  type StrictLease,
  type StrictLeaseHolder,
  type StrictLeaseStep
} from '@main/app/lease'

const ROOT = resolve(__dirname, '../../..')

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function root(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-strict-lease-'))
  dirs.push(d)
  return d
}

const ID_A = '0A0A0A0A0A0A0A0A0A0A0A0A0A'
const ID_B = '0B0B0B0B0B0B0B0B0B0B0B0B0B'
const ID_C = '0C0C0C0C0C0C0C0C0C0C0C0C0C'
const here: StrictLeaseHolder = { pcId: ID_A, pc: 'OFFICE-1', user: 'anna' }
const there: StrictLeaseHolder = { pcId: ID_B, pc: 'OFFICE-2', user: 'ben' }
const third: StrictLeaseHolder = { pcId: ID_C, pc: 'OFFICE-3', user: 'cara' }

const t0 = new Date('2026-11-24T09:12:00.000Z')
const at = (ms: number): Date => new Date(t0.getTime() + ms)
const noWait = async (): Promise<void> => {}

const lockPath = (r: string): string => join(r, LEASE_LOCK_FILE)
const leasePath = (r: string): string => join(r, LEASE_FILE)
const lockOnFile = (r: string): LeaseLock => JSON.parse(readFileSync(lockPath(r), 'utf8')) as LeaseLock
const leaseOnFile = (r: string): DataLease | null => parseLease(readFileSync(leasePath(r), 'utf8'))
const rawLeaseOnFile = (r: string): Record<string, unknown> => JSON.parse(readFileSync(leasePath(r), 'utf8')) as Record<string, unknown>

/** Another PC's lock, taken 10 minutes ago, its counter at 7. */
function lockOf(holder: StrictLeaseHolder, since = at(-10 * 60_000), counter = 7): LeaseLock {
  return { version: 1, pcId: holder.pcId, pc: holder.pc, user: holder.user, since: since.toISOString(), counter }
}

function writeLock(r: string, lock: LeaseLock): LeaseLock {
  writeFileSync(lockPath(r), JSON.stringify(lock))
  return lock
}

/** Today's lease as a build with the strict lease writes it beside its lock. */
function writeStrictLease(r: string, lock: LeaseLock, heartbeat: Date): void {
  writeFileSync(leasePath(r), JSON.stringify({ version: 1, pc: lock.pc, user: lock.user, since: lock.since, heartbeat: heartbeat.toISOString(), pcId: lock.pcId }))
}

/** A confirmation that records being asked and answers `answer`. */
function confirm(answer: boolean): ((lock: LeaseLock) => boolean) & { asked: LeaseLock[] } {
  const asked: LeaseLock[] = []
  return Object.assign((lock: LeaseLock) => (asked.push(lock), answer), { asked })
}

function options(self: StrictLeaseHolder, extra: Partial<AcquireStrictLeaseOptions> = {}): AcquireStrictLeaseOptions {
  return { self, now: () => t0, confirmTakeOver: confirm(true), wait: noWait, ...extra }
}

const failure = (p: Promise<unknown>): Promise<unknown> => p.then(
  () => new Error('expected the lease to be refused'),
  (err: unknown) => err
)

describe('taking the strict lease', () => {
  it('creates data-lease.lock with { version: 1, pcId, pc, user, since, counter: 0 }, then writes today’s lease', async () => {
    const r = root()
    const steps: StrictLeaseStep[] = []
    const held = await acquireStrictLease(r, options(here, { step: (s) => void steps.push(s) }))
    expect(lockOnFile(r)).toEqual({ version: 1, pcId: ID_A, pc: 'OFFICE-1', user: 'anna', since: t0.toISOString(), counter: 0 })
    expect(leaseOnFile(r)).toEqual({ version: 1, pc: 'OFFICE-1', user: 'anna', since: t0.toISOString(), heartbeat: t0.toISOString() })
    expect(rawLeaseOnFile(r).pcId).toBe(ID_A)
    expect(held).toEqual({ lock: lockOnFile(r), lease: leaseOnFile(r) })
    expect(steps).toEqual(['create', 'older-build', 'write-lease', 'read-back'])
    expect(readdirSync(r).sort()).toEqual([LEASE_FILE, LEASE_LOCK_FILE])
  })

  it('leaves an older build on another PC finding the folder in use', async () => {
    const r = root()
    await acquireStrictLease(r, options(here))
    const older = { pc: 'OFFICE-2', user: 'ben' }
    expect(readLease(r, older, at(30_000)).state).toBe('fresh')
    await expect(acquireLease(r, { self: older, now: () => at(30_000), confirmTakeOver: () => true })).rejects.toBeInstanceOf(LeaseInUseError)
    expect(lockOnFile(r).pcId).toBe(ID_A)
  })

  it('creates the lock exclusively: one made just before its create is never overwritten', async () => {
    const r = root()
    const theirs = lockOf(there, t0, 0)
    const err = await failure(acquireStrictLease(r, options(here, { step: (s) => void (s === 'create' && !existsSync(lockPath(r)) && writeLock(r, theirs)) })))
    expect(err).toBeInstanceOf(LeaseInUseError)
    expect(lockOnFile(r)).toEqual(theirs)
    expect(existsSync(leasePath(r))).toBe(false)
  })

  it('refuses a lock held by another PC, without asking', async () => {
    const r = root()
    const theirs = writeLock(r, lockOf(there))
    const ask = confirm(true)
    const err = await failure(acquireStrictLease(r, options(here, { confirmTakeOver: ask })))
    expect(err).toBeInstanceOf(LeaseInUseError)
    expect((err as LeaseInUseError).message).toContain('OFFICE-2 (ben)')
    expect((err as LeaseInUseError).lease).toMatchObject({ pc: 'OFFICE-2', user: 'ben', since: theirs.since })
    expect(ask.asked).toEqual([])
    expect(lockOnFile(r)).toEqual(theirs)
    expect(readdirSync(r)).toEqual([LEASE_LOCK_FILE])
  })

  it('counts a lock under this computer’s name but another id as another PC’s', async () => {
    const r = root()
    const theirs = writeLock(r, lockOf({ pcId: ID_B, pc: 'office-1', user: 'anna' }, t0, 0))
    await expect(acquireStrictLease(r, options(here, { now: () => at(30_000) }))).rejects.toBeInstanceOf(LeaseInUseError)
    expect(lockOnFile(r)).toEqual(theirs)
  })

  it('takes back a lock with this PC’s own id without asking, setting the old one aside', async () => {
    const r = root()
    const left = writeLock(r, lockOf({ ...here, pc: 'OFFICE-1-RENAMED' }, t0, 42))
    const ask = confirm(false)
    const held = await acquireStrictLease(r, options(here, { now: () => at(30_000), confirmTakeOver: ask }))
    expect(ask.asked).toEqual([])
    expect(held.lock).toEqual({ version: 1, pcId: ID_A, pc: 'OFFICE-1', user: 'anna', since: at(30_000).toISOString(), counter: 0 })
    expect(lockOnFile(r)).toEqual(held.lock)
    expect(JSON.parse(readFileSync(setAsideLockFile(r, left), 'utf8'))).toEqual(left)
  })

  it('refuses a lock that is being written, or isn’t a lock', async () => {
    const r = root()
    writeFileSync(lockPath(r), '')
    expect(readLeaseLock(r)).toEqual({ state: 'unreadable' })
    await expect(acquireStrictLease(r, options(here))).rejects.toBeInstanceOf(LeaseInUseError)
    expect(readFileSync(lockPath(r), 'utf8')).toBe('')
  })

  it('accepts only a version 1 lock with every field', () => {
    const ok = lockOf(there)
    expect(parseLeaseLock(JSON.stringify(ok))).toEqual(ok)
    expect(parseLeaseLock(JSON.stringify({ ...ok, version: 2 }))).toBeNull()
    expect(parseLeaseLock(JSON.stringify({ ...ok, pcId: '../x' }))).toBeNull()
    expect(parseLeaseLock(JSON.stringify({ ...ok, pc: '' }))).toBeNull()
    expect(parseLeaseLock(JSON.stringify({ ...ok, since: 'soon' }))).toBeNull()
    expect(parseLeaseLock(JSON.stringify({ ...ok, counter: -1 }))).toBeNull()
    expect(parseLeaseLock(JSON.stringify({ ...ok, counter: 1.5 }))).toBeNull()
    expect(parseLeaseLock('[')).toBeNull()
  })
})

describe('an older build holding the folder', () => {
  const olderLease = (heartbeat: Date, pc = 'OFFICE-2'): DataLease => ({ version: 1, pc, user: 'ben', since: t0.toISOString(), heartbeat: heartbeat.toISOString() })

  it('refuses a fresh lease from another computer name with no lock beside it, and leaves no lock behind', async () => {
    const r = root()
    const theirs = olderLease(at(-60_000))
    writeLease(r, theirs)
    const err = await failure(acquireStrictLease(r, options(here)))
    expect(err).toBeInstanceOf(LeaseInUseError)
    expect((err as LeaseInUseError).message).toContain('OFFICE-2 (ben)')
    expect(existsSync(lockPath(r))).toBe(false)
    expect(leaseOnFile(r)).toEqual(theirs)
  })

  it('takes the folder over a stale lease, one under this computer’s name, or one a strict build left', async () => {
    const stale = root()
    writeLease(stale, olderLease(at(-10 * 60_000)))
    expect((await acquireStrictLease(stale, options(here))).lock.pcId).toBe(ID_A)

    const sameName = root()
    writeLease(sameName, olderLease(at(-60_000), 'office-1'))
    expect((await acquireStrictLease(sameName, options(here))).lock.pcId).toBe(ID_A)

    const strict = root()
    writeStrictLease(strict, lockOf(there, at(-60_000), 3), at(-30_000))
    expect((await acquireStrictLease(strict, options(here))).lock.pcId).toBe(ID_A)
    expect(rawLeaseOnFile(strict).pcId).toBe(ID_A)
  })
})

describe('a stale lock', () => {
  it('is renamed aside once confirmed and created again with wx', async () => {
    const r = root()
    const theirs = writeLock(r, lockOf(there))
    writeStrictLease(r, theirs, at(-90_000))
    const ask = confirm(true)
    const steps: StrictLeaseStep[] = []
    const held = await acquireStrictLease(r, options(here, { stale: theirs, confirmTakeOver: ask, step: (s) => void steps.push(s) }))
    expect(ask.asked).toEqual([theirs])
    expect(held.lock).toMatchObject({ pcId: ID_A, since: t0.toISOString(), counter: 0 })
    expect(lockOnFile(r)).toEqual(held.lock)
    expect(rawLeaseOnFile(r)).toMatchObject({ pc: 'OFFICE-1', pcId: ID_A })
    const aside = setAsideLockFile(r, theirs)
    expect(aside).toBe(join(r, `data-lease.lock.stale-${ID_B}-20261124T090200000Z-7`))
    expect(JSON.parse(readFileSync(aside, 'utf8'))).toEqual(theirs)
    expect(steps).toEqual(['create', 'read', 'read-again', 'claim', 'set-aside', 'create-again', 'older-build', 'write-lease', 'read-back'])
  })

  it('is left alone when the take-over is declined', async () => {
    const r = root()
    const theirs = writeLock(r, lockOf(there))
    await expect(acquireStrictLease(r, options(here, { stale: theirs, confirmTakeOver: confirm(false) }))).rejects.toBeInstanceOf(LeaseNotTakenError)
    expect(lockOnFile(r)).toEqual(theirs)
    expect(readdirSync(r)).toEqual([LEASE_LOCK_FILE])
  })

  it('is not taken, nor asked about, once its counter has moved since it was judged stale', async () => {
    const r = root()
    const told = lockOf(there)
    const now = writeLock(r, { ...told, counter: told.counter + 1 })
    const ask = confirm(true)
    await expect(acquireStrictLease(r, options(here, { stale: told, confirmTakeOver: ask }))).rejects.toBeInstanceOf(LeaseInUseError)
    expect(ask.asked).toEqual([])
    expect(lockOnFile(r)).toEqual(now)
  })

  it('is not taken when its PC comes back while the question is open', async () => {
    const r = root()
    const theirs = writeLock(r, lockOf(there))
    const back = { ...theirs, counter: theirs.counter + 1 }
    const ask = (): boolean => (writeLock(r, back), true)
    await expect(acquireStrictLease(r, options(here, { stale: theirs, confirmTakeOver: ask }))).rejects.toBeInstanceOf(LeaseInUseError)
    expect(lockOnFile(r)).toEqual(back)
    expect(readdirSync(r)).toEqual([LEASE_LOCK_FILE])
  })

  it('throws LeaseInUseError when the create after the rename fails: another PC won', async () => {
    const r = root()
    const theirs = writeLock(r, lockOf(there))
    const winner = lockOf(third, t0, 0)
    const err = await failure(acquireStrictLease(r, options(here, { stale: theirs, step: (s) => void (s === 'create-again' && writeLock(r, winner)) })))
    expect(err).toBeInstanceOf(LeaseInUseError)
    expect((err as LeaseInUseError).message).toContain('OFFICE-3 (cara)')
    expect(lockOnFile(r)).toEqual(winner)
    expect(existsSync(leasePath(r))).toBe(false)
  })

  it('is not set aside by a PC whose claim on its name another PC made first', async () => {
    const r = root()
    const theirs = writeLock(r, lockOf(there))
    writeFileSync(setAsideLockFile(r, theirs), JSON.stringify({ version: 1, claim: true, pcId: ID_C, at: t0.toISOString() }))
    await expect(acquireStrictLease(r, options(here, { stale: theirs }))).rejects.toBeInstanceOf(LeaseInUseError)
    expect(lockOnFile(r)).toEqual(theirs)
  })

  it('is given back when its holder moved it on just before it was set aside', async () => {
    const r = root()
    const theirs = writeLock(r, lockOf(there))
    const moved = { ...theirs, counter: theirs.counter + 1 }
    const err = await failure(acquireStrictLease(r, options(here, { stale: theirs, step: (s) => void (s === 'set-aside' && writeLock(r, moved)) })))
    expect(err).toBeInstanceOf(LeaseInUseError)
    expect(lockOnFile(r)).toEqual(moved)
    expect(existsSync(setAsideLockFile(r, theirs))).toBe(false)
  })
})

describe('the read-back after the settle', () => {
  it('waits LEASE_SETTLE_MS (2 seconds) unless the caller passes another settle', async () => {
    expect(LEASE_SETTLE_MS).toBe(2_000)
    const waited: number[] = []
    const wait = async (ms: number): Promise<void> => void waited.push(ms)
    await acquireStrictLease(root(), options(here, { wait }))
    await acquireStrictLease(root(), options(here, { wait, settleMs: 5 }))
    expect(waited).toEqual([LEASE_SETTLE_MS, 5])
    const held = await acquireStrictLease(root(), { self: here, now: () => t0, confirmTakeOver: () => true, settleMs: 1 })
    expect(held.lock.pcId).toBe(ID_A)
  })

  it('throws LeaseInUseError when another PC’s lock is found, and removes today’s lease it wrote', async () => {
    const r = root()
    const winner = lockOf(there, t0, 0)
    const err = await failure(acquireStrictLease(r, options(here, { wait: async () => void writeLock(r, winner) })))
    expect(err).toBeInstanceOf(LeaseInUseError)
    expect((err as LeaseInUseError).message).toContain('OFFICE-2 (ben)')
    expect(lockOnFile(r)).toEqual(winner)
    expect(existsSync(leasePath(r))).toBe(false)
  })

  it('throws LeaseInUseError for its own id with another since, or for no lock at all', async () => {
    const changed = root()
    const sinceMoved = acquireStrictLease(changed, options(here, { wait: async () => void writeLock(changed, { ...lockOnFile(changed), since: at(1_000).toISOString() }) }))
    await expect(sinceMoved).rejects.toBeInstanceOf(LeaseInUseError)

    const gone = root()
    const removed = acquireStrictLease(gone, options(here, { wait: async () => rmSync(lockPath(gone)) }))
    await expect(removed).rejects.toBeInstanceOf(LeaseInUseError)
    expect(existsSync(leasePath(gone))).toBe(false)
  })

  it('leaves today’s lease alone when another PC has written its own since', async () => {
    const r = root()
    const winner = lockOf(there, t0, 0)
    const wait = async (): Promise<void> => {
      writeLock(r, winner)
      writeStrictLease(r, winner, t0)
    }
    await expect(acquireStrictLease(r, options(here, { wait }))).rejects.toBeInstanceOf(LeaseInUseError)
    expect(rawLeaseOnFile(r).pcId).toBe(ID_B)
  })
})

// ---------------------------------------------------------------------------
// Two simulated PCs on one folder, through every interleaving of their steps
// ---------------------------------------------------------------------------

type Who = 'A' | 'B'
const BOTH: readonly Who[] = ['A', 'B']
type Outcome = { held: StrictLease } | { error: unknown }
interface Choice {
  options: Who[]
  chosen: Who
}
type Start = (r: string, who: Who, step: (s: StrictLeaseStep) => Promise<void>) => Promise<StrictLease>

/**
 * Runs both PCs, letting one through at a time: each pauses before every step
 * on the folder, and once both are paused (or one is done) the next to go is
 * taken from `prefix`, then the first still running.
 */
function runBoth(r: string, prefix: Who[], start: Start): Promise<{ choices: Choice[]; outcomes: Record<Who, Outcome> }> {
  const choices: Choice[] = []
  const paused = new Map<Who, () => void>()
  const outcomes: Partial<Record<Who, Outcome>> = {}
  return new Promise((done) => {
    const next = (): void => {
      const running = BOTH.filter((w) => outcomes[w] === undefined)
      if (running.length === 0) return done({ choices, outcomes: outcomes as Record<Who, Outcome> })
      if (!running.every((w) => paused.has(w))) return
      const chosen = prefix[choices.length] ?? running[0]
      choices.push({ options: running, chosen })
      const go = paused.get(chosen)
      paused.delete(chosen)
      go?.()
    }
    for (const who of BOTH) {
      const step = (): Promise<void> =>
        new Promise<void>((go) => {
          paused.set(who, go)
          next()
        })
      start(r, who, step).then(
        (held) => {
          outcomes[who] = { held }
          next()
        },
        (error: unknown) => {
          outcomes[who] = { error }
          next()
        }
      )
    }
  })
}

/**
 * Every interleaving of the two PCs' steps, by depth-first search over the
 * choices: each run replays the choices before the last one with an untried
 * alternative, then takes that alternative. Checks each run with `check`.
 */
async function everyInterleaving(setup: (r: string) => void, start: Start, check: (r: string, outcomes: Record<Who, Outcome>, order: string) => void): Promise<number> {
  let prefix: Who[] = []
  for (let runs = 1; ; runs++) {
    const r = mkdtempSync(join(tmpdir(), 'aeterna-strict-lease-pair-'))
    let choices: Choice[]
    try {
      setup(r)
      const run = await runBoth(r, prefix, start)
      choices = run.choices
      check(r, run.outcomes, choices.map((c) => c.chosen).join(''))
    } finally {
      rmSync(r, { recursive: true, force: true })
    }
    let j = choices.length - 1
    while (j >= 0 && choices[j].options.indexOf(choices[j].chosen) === choices[j].options.length - 1) j--
    if (j < 0) return runs
    const c = choices[j]
    prefix = [...choices.slice(0, j).map((x) => x.chosen), c.options[c.options.indexOf(c.chosen) + 1]]
  }
}

/** Exactly one PC holds the lease, the other was told the folder is in use, and the folder names the holder. */
function exactlyOneHolder(pcs: Record<Who, StrictLeaseHolder>, won: Record<Who, number>) {
  return (r: string, outcomes: Record<Who, Outcome>, order: string): void => {
    const holders = BOTH.filter((w) => 'held' in outcomes[w])
    expect(holders, `steps taken by ${order}`).toHaveLength(1)
    const holder = holders[0]
    const loser: Who = holder === 'A' ? 'B' : 'A'
    const lost = outcomes[loser]
    expect('error' in lost ? lost.error : null, `steps taken by ${order}`).toBeInstanceOf(LeaseInUseError)
    const held = (outcomes[holder] as { held: StrictLease }).held
    expect(held.lock.pcId, `steps taken by ${order}`).toBe(pcs[holder].pcId)
    expect(lockOnFile(r), `steps taken by ${order}`).toEqual(held.lock)
    expect(rawLeaseOnFile(r), `steps taken by ${order}`).toMatchObject({ version: 1, pcId: pcs[holder].pcId, pc: pcs[holder].pc, since: held.lock.since })
    won[holder]++
  }
}

describe('two PCs on one folder, through every interleaving of their steps', () => {
  const twoPcs = async (pcs: Record<Who, StrictLeaseHolder>, setup: (r: string) => void, extra: (who: Who) => Partial<AcquireStrictLeaseOptions> = () => ({})) => {
    const won: Record<Who, number> = { A: 0, B: 0 }
    const start: Start = (r, who, step) =>
      acquireStrictLease(r, { self: pcs[who], now: () => t0, confirmTakeOver: () => true, wait: noWait, step, ...extra(who) })
    const runs = await everyInterleaving(setup, start, exactlyOneHolder(pcs, won))
    return { runs, won }
  }

  it('ends with exactly one holder on an empty folder', async () => {
    const { runs, won } = await twoPcs({ A: here, B: there }, () => {})
    expect(runs).toBeGreaterThanOrEqual(20)
    expect(won.A).toBeGreaterThan(0)
    expect(won.B).toBeGreaterThan(0)
  }, 120_000)

  it('ends with exactly one holder when both PCs have the same computer name', async () => {
    const { runs, won } = await twoPcs({ A: here, B: { ...there, pc: here.pc, user: here.user } }, () => {})
    expect(runs).toBeGreaterThanOrEqual(20)
    expect(won.A).toBeGreaterThan(0)
    expect(won.B).toBeGreaterThan(0)
  }, 120_000)

  it('ends with exactly one holder when both were told a third PC’s lock is stale and both confirm', async () => {
    const stale = lockOf(third)
    const setup = (r: string): void => {
      writeLock(r, stale)
      writeStrictLease(r, stale, at(-90_000))
    }
    const { runs, won } = await twoPcs({ A: here, B: there }, setup, () => ({ stale }))
    expect(runs).toBeGreaterThan(100)
    expect(won.A).toBeGreaterThan(0)
    expect(won.B).toBeGreaterThan(0)
  }, 120_000)

  it('ends with exactly one holder when only one of them was told the lock is stale', async () => {
    const stale = lockOf(third)
    const setup = (r: string): void => {
      writeLock(r, stale)
      writeStrictLease(r, stale, at(-90_000))
    }
    const { runs, won } = await twoPcs({ A: here, B: there }, setup, (who) => (who === 'A' ? { stale } : {}))
    expect(runs).toBeGreaterThan(10)
    expect(won.A).toBeGreaterThan(0)
    expect(won.B).toBeGreaterThan(0)
  }, 120_000)
})

// ---------------------------------------------------------------------------
// Holding the strict lease: the counter, the check and the release (P9.44)
// ---------------------------------------------------------------------------

interface FakeTimer {
  fn: () => void
  ms: number
  stopped: boolean
}

/** A stand-in for setInterval: `tick()` runs each timer not yet stopped, once. */
function fakeEvery(): { every: (fn: () => void, ms: number) => { stop: () => void }; timers: FakeTimer[]; tick: () => void } {
  const timers: FakeTimer[] = []
  const every = (fn: () => void, ms: number): { stop: () => void } => {
    const timer: FakeTimer = { fn, ms, stopped: false }
    timers.push(timer)
    return { stop: () => void (timer.stopped = true) }
  }
  return { every, timers, tick: () => timers.filter((t) => !t.stopped).forEach((t) => t.fn()) }
}

/** A holder whose heartbeat runs on `tick()`, recording each loss and problem. */
async function hold(r: string, self: StrictLeaseHolder = here, extra: Partial<HoldStrictLeaseOptions> = {}) {
  const timer = fakeEvery()
  const lostTo: (DataLease | null)[] = []
  const problems: string[] = []
  const held = await holdStrictLease(r, {
    ...options(self),
    every: timer.every,
    onLost: (holder) => void lostTo.push(holder),
    onProblem: (message) => void problems.push(message),
    ...extra
  })
  return { held, timer, lostTo, problems }
}

describe('holding the strict lease', () => {
  it('moves the counter on every minute through a temporary name, and refreshes today’s lease beside it', async () => {
    const r = root()
    let wall = t0
    const { held, timer, lostTo, problems } = await hold(r, here, { now: () => wall })
    expect(LEASE_REFRESH_MS).toBe(60_000)
    expect(timer.timers.map((t) => t.ms)).toEqual([LEASE_REFRESH_MS])
    expect(lockOnFile(r).counter).toBe(0)

    wall = at(60_000)
    timer.tick()
    expect(lockOnFile(r)).toEqual({ version: 1, pcId: ID_A, pc: 'OFFICE-1', user: 'anna', since: t0.toISOString(), counter: 1 })
    expect(held.lock.counter).toBe(1)
    expect(rawLeaseOnFile(r)).toEqual({ version: 1, pc: 'OFFICE-1', user: 'anna', since: t0.toISOString(), heartbeat: at(60_000).toISOString(), pcId: ID_A })
    expect(held.lease.heartbeat).toBe(at(60_000).toISOString())

    wall = at(120_000)
    timer.tick()
    expect(lockOnFile(r).counter).toBe(2)
    expect(readdirSync(r).sort()).toEqual([LEASE_FILE, LEASE_LOCK_FILE])
    // An older build on another PC still finds the folder in use.
    expect(readLease(r, { pc: 'OFFICE-2', user: 'ben' }, at(150_000)).state).toBe('fresh')
    expect(held.check()).toBe('held')
    expect(lostTo).toEqual([])
    expect(problems).toEqual([])
  })

  it('leaves the lock whole when a heartbeat can’t write it, and moves it on a minute later', async () => {
    const r = root()
    const { held, timer, lostTo, problems } = await hold(r)
    const temp = `${lockPath(r)}.${ID_A}.tmp`
    mkdirSync(temp)
    timer.tick()
    expect(problems).toHaveLength(1)
    expect(lockOnFile(r).counter).toBe(0)
    expect(held.check()).toBe('held')
    rmSync(temp, { recursive: true })
    timer.tick()
    expect(lockOnFile(r).counter).toBe(1)
    expect(lostTo).toEqual([])
  })

  it('writes today’s lease again when it has gone, or isn’t a lease', async () => {
    const r = root()
    const { held, timer, lostTo } = await hold(r)
    rmSync(leasePath(r))
    timer.tick()
    expect(rawLeaseOnFile(r)).toMatchObject({ pc: 'OFFICE-1', pcId: ID_A, since: t0.toISOString() })
    writeFileSync(leasePath(r), '')
    timer.tick()
    expect(rawLeaseOnFile(r)).toMatchObject({ pc: 'OFFICE-1', pcId: ID_A })
    expect(lockOnFile(r).counter).toBe(2)
    expect(held.check()).toBe('held')
    expect(lostTo).toEqual([])
  })

  it('is lost to another PC’s lock: onLost once, before anything more is written, and the heartbeat stops', async () => {
    const r = root()
    const { held, timer, lostTo } = await hold(r)
    const theirs = writeLock(r, lockOf(there, at(90_000), 0))
    const leaseBefore = readFileSync(leasePath(r), 'utf8')
    timer.tick()
    expect(lostTo).toEqual([expect.objectContaining({ pc: 'OFFICE-2', user: 'ben', since: theirs.since })])
    expect(lockOnFile(r)).toEqual(theirs)
    expect(readFileSync(leasePath(r), 'utf8')).toBe(leaseBefore)
    expect(timer.timers[0].stopped).toBe(true)
    // A tick that was already due writes nothing.
    timer.timers[0].fn()
    expect(lockOnFile(r)).toEqual(theirs)
    expect(held.check()).toBe('lost')
    expect(lostTo).toHaveLength(1)
  })

  it('is lost to a lock with its own id and another since, and to no lock at all', async () => {
    const moved = root()
    const a = await hold(moved)
    const again = writeLock(moved, { ...lockOnFile(moved), since: at(1_000).toISOString() })
    a.timer.tick()
    expect(a.lostTo).toEqual([expect.objectContaining({ pc: 'OFFICE-1', since: again.since })])
    expect(lockOnFile(moved)).toEqual(again)

    const gone = root()
    const b = await hold(gone)
    rmSync(lockPath(gone))
    b.timer.tick()
    expect(b.lostTo).toEqual([null])
    expect(existsSync(lockPath(gone))).toBe(false)
    expect(b.timer.timers[0].stopped).toBe(true)
  })

  it('is lost when today’s lease beside the lock is another PC’s, and leaves that lease alone', async () => {
    const older = root()
    const a = await hold(older)
    const theirs: DataLease = { version: 1, pc: 'OFFICE-2', user: 'ben', since: at(30_000).toISOString(), heartbeat: at(30_000).toISOString() }
    writeLease(older, theirs)
    a.timer.tick()
    expect(a.lostTo).toEqual([theirs])
    expect(leaseOnFile(older)).toEqual(theirs)
    expect(lockOnFile(older).counter).toBe(0)

    const strict = root()
    const b = await hold(strict)
    writeStrictLease(strict, lockOf(there, at(30_000), 0), at(30_000))
    b.timer.tick()
    expect(b.lostTo).toEqual([expect.objectContaining({ pc: 'OFFICE-2' })])
    expect(rawLeaseOnFile(strict).pcId).toBe(ID_B)
    expect(lockOnFile(strict).counter).toBe(0)
  })

  it('is lost when another PC set its lock aside while the counter was being moved on', async () => {
    const r = root()
    const { held, timer, lostTo } = await hold(r)
    const before = { ...held.lock }
    writeFileSync(setAsideLockFile(r, before), JSON.stringify(before))
    timer.tick()
    expect(lostTo).toEqual([null])
    expect(timer.timers[0].stopped).toBe(true)
    expect(rawLeaseOnFile(r).heartbeat).toBe(t0.toISOString())
    expect(held.check()).toBe('lost')
  })

  it('stays held when another PC has only claimed its lock’s set-aside name: that PC finds the counter moved', async () => {
    const r = root()
    const { held, timer, lostTo } = await hold(r)
    writeFileSync(setAsideLockFile(r, held.lock), JSON.stringify({ version: 1, claim: true, pcId: ID_B, at: t0.toISOString() }))
    timer.tick()
    expect(lostTo).toEqual([])
    expect(lockOnFile(r).counter).toBe(1)
    expect(held.check()).toBe('held')
  })
})

describe('checking the strict lease', () => {
  const cases: [string, (r: string) => void, (lostTo: (DataLease | null)[]) => void][] = [
    ['another PC’s lock', (r) => void writeLock(r, lockOf(there, at(90_000), 0)), (lostTo) => expect(lostTo).toEqual([expect.objectContaining({ pc: 'OFFICE-2' })])],
    ['a lock with its own id and another since', (r) => void writeLock(r, { ...lockOnFile(r), since: at(1_000).toISOString() }), (lostTo) => expect(lostTo).toHaveLength(1)],
    ['no lock', (r) => rmSync(lockPath(r)), (lostTo) => expect(lostTo).toEqual([null])],
    ['a file that isn’t a lock', (r) => writeFileSync(lockPath(r), ''), (lostTo) => expect(lostTo).toEqual([null])],
    [
      'a lock that can’t be read',
      (r) => {
        rmSync(lockPath(r))
        mkdirSync(lockPath(r))
      },
      (lostTo) => expect(lostTo).toEqual([null])
    ]
  ]

  it.each(cases)('gives lost, for good and without throwing, for %s', async (_name, change, lostTo) => {
    const r = root()
    const mine = await hold(r)
    expect(mine.held.check()).toBe('held')
    const own = lockOnFile(r)
    change(r)
    expect(() => mine.held.check()).not.toThrow()
    expect(mine.held.check()).toBe('lost')
    lostTo(mine.lostTo)
    expect(mine.timer.timers[0].stopped).toBe(true)
    // Its own lock back in place changes nothing: the heartbeat has stopped, so the lock is no longer kept fresh.
    rmSync(lockPath(r), { recursive: true, force: true })
    writeLock(r, own)
    expect(mine.held.check()).toBe('lost')
    expect(mine.lostTo).toHaveLength(1)
  })

  it('never throws when onLost does', async () => {
    const r = root()
    const { held, problems } = await hold(r, here, {
      onLost: () => {
        throw new Error('the caller failed')
      }
    })
    rmSync(lockPath(r))
    expect(held.check()).toBe('lost')
    expect(problems).toHaveLength(1)
  })
})

describe('releasing the strict lease', () => {
  it('lets the lock and today’s lease go, and is safe to call twice', async () => {
    const r = root()
    const { held, timer } = await hold(r)
    timer.tick()
    held.release()
    expect(readdirSync(r)).toEqual([])
    expect(timer.timers[0].stopped).toBe(true)
    held.release()
    expect(readdirSync(r)).toEqual([])
    expect(held.check()).toBe('lost')
  })

  it('moves the lock aside before removing it: one that can’t be moved is left in place', async () => {
    const r = root()
    const { held } = await hold(r)
    const released = `${lockPath(r)}.released-${ID_A}-20261124T091200000Z`
    mkdirSync(released)
    writeFileSync(join(released, 'keep'), '')
    held.release()
    expect(lockOnFile(r)).toEqual(held.lock)
    expect(existsSync(leasePath(r))).toBe(false)
  })

  it('leaves another PC’s lock and lease alone', async () => {
    const r = root()
    const { held, timer } = await hold(r)
    const theirs = writeLock(r, lockOf(there, at(90_000), 0))
    writeStrictLease(r, theirs, at(90_000))
    timer.tick()
    held.release()
    expect(lockOnFile(r)).toEqual(theirs)
    expect(rawLeaseOnFile(r).pcId).toBe(ID_B)
    expect(readdirSync(r).sort()).toEqual([LEASE_FILE, LEASE_LOCK_FILE])
  })

  it('lets its own lock go but leaves an older build’s lease that took the folder', async () => {
    const r = root()
    const { held, timer, lostTo } = await hold(r)
    const theirs: DataLease = { version: 1, pc: 'OFFICE-2', user: 'ben', since: at(30_000).toISOString(), heartbeat: at(30_000).toISOString() }
    writeLease(r, theirs)
    timer.tick()
    expect(lostTo).toEqual([theirs])
    held.release()
    expect(existsSync(lockPath(r))).toBe(false)
    expect(leaseOnFile(r)).toEqual(theirs)
  })
})

// ---------------------------------------------------------------------------
// Watching another PC's lock by its counter (P9.44)
// ---------------------------------------------------------------------------

/** This PC's monotonic clock, moved on by hand. */
function steadyClock(start = 5_000_000): { now: () => number; advance: (ms: number) => void } {
  let ms = start
  return { now: () => ms, advance: (by) => void (ms += by) }
}

describe('watching another PC’s lock', () => {
  it('is checking until the counter has been still for 75 seconds of this PC’s monotonic clock, then stale, not before', () => {
    const r = root()
    const theirs = writeLock(r, lockOf(there))
    const clock = steadyClock()
    const timer = fakeEvery()
    const changes: LeaseWatchReading[] = []
    const watch = watchLease(r, { self: here, monotonic: clock.now, every: timer.every, onChange: (x) => void changes.push(x) })
    expect(LEASE_SILENT_MS).toBe(75_000)
    expect(timer.timers.map((t) => t.ms)).toEqual([LEASE_WATCH_MS])
    expect(watch.current()).toEqual({ state: 'checking', lock: theirs })
    clock.advance(LEASE_SILENT_MS - 1)
    timer.tick()
    expect(watch.current().state).toBe('checking')
    expect(changes).toEqual([])
    clock.advance(1)
    timer.tick()
    expect(watch.current()).toEqual({ state: 'stale', lock: theirs })
    expect(changes).toEqual([{ state: 'stale', lock: theirs }])
    watch.stop()
    watch.stop()
    expect(timer.timers[0].stopped).toBe(true)
  })

  it('never judges a counter that moves every minute stale', () => {
    const r = root()
    let lock = writeLock(r, lockOf(there, at(-60_000), 0))
    const clock = steadyClock()
    const timer = fakeEvery()
    const watch = watchLease(r, { self: here, monotonic: clock.now, every: timer.every })
    const states = new Set<LeaseWatchState>([watch.current().state])
    for (let s = LEASE_WATCH_MS; s <= 15 * 60_000; s += LEASE_WATCH_MS) {
      clock.advance(LEASE_WATCH_MS)
      if (s % 60_000 === 0) lock = writeLock(r, { ...lock, counter: lock.counter + 1 })
      timer.tick()
      states.add(watch.current().state)
    }
    expect([...states]).toEqual(['checking', 'fresh'])
    expect(watch.current()).toEqual({ state: 'fresh', lock })
  })

  it('goes back to fresh when a stale lock’s counter moves, and to stale after 75 more still seconds', () => {
    const r = root()
    const theirs = writeLock(r, lockOf(there))
    const clock = steadyClock()
    const watch = watchLease(r, { self: here, monotonic: clock.now, every: fakeEvery().every })
    clock.advance(LEASE_SILENT_MS)
    expect(watch.read().state).toBe('stale')
    const moved = writeLock(r, { ...theirs, counter: theirs.counter + 1 })
    clock.advance(1)
    expect(watch.read()).toEqual({ state: 'fresh', lock: moved })
    clock.advance(LEASE_SILENT_MS - 1)
    expect(watch.read().state).toBe('fresh')
    clock.advance(1)
    expect(watch.read()).toEqual({ state: 'stale', lock: moved })
  })

  it('reports a lock let go as none, another lock in its place as fresh, its own as own, and never throws', () => {
    const r = root()
    writeLock(r, lockOf(there))
    const clock = steadyClock()
    const watch = watchLease(r, { self: here, monotonic: clock.now, every: fakeEvery().every })
    rmSync(lockPath(r))
    expect(watch.read()).toEqual({ state: 'none', lock: null })
    const next = writeLock(r, lockOf(third, at(30_000), 0))
    expect(watch.read()).toEqual({ state: 'fresh', lock: next })
    writeFileSync(lockPath(r), '')
    expect(watch.read()).toEqual({ state: 'unreadable', lock: null })
    rmSync(lockPath(r))
    mkdirSync(lockPath(r))
    expect(watch.read()).toEqual({ state: 'unreadable', lock: null })
    rmSync(lockPath(r), { recursive: true })
    const own = writeLock(r, lockOf(here, at(-60_000), 3))
    expect(watch.read()).toEqual({ state: 'own', lock: own })
  })

  it('starts counting when it first reads a lock, so a lock that couldn’t be read at first isn’t stale at once', () => {
    const r = root()
    writeFileSync(lockPath(r), '')
    const clock = steadyClock()
    const watch = watchLease(r, { self: here, monotonic: clock.now, every: fakeEvery().every })
    expect(watch.current().state).toBe('unreadable')
    clock.advance(10 * 60_000)
    const theirs = writeLock(r, lockOf(there))
    expect(watch.read()).toEqual({ state: 'checking', lock: theirs })
    clock.advance(LEASE_SILENT_MS)
    expect(watch.read().state).toBe('stale')
  })

  it('changes no result when the wall clock moves an hour either way, here or on the other PC', () => {
    const run = (shift: number): LeaseWatchState[] => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(at(shift))
        const r = root()
        // The other PC's clock is off by the same hour the other way.
        let lock = writeLock(r, lockOf(there, at(-shift - 60_000), 4))
        const clock = steadyClock()
        const watch = watchLease(r, { self: here, monotonic: clock.now, every: fakeEvery().every })
        const states: LeaseWatchState[] = [watch.current().state]
        for (let s = 1; s <= 60; s++) {
          clock.advance(LEASE_WATCH_MS)
          if (s === 30) vi.setSystemTime(at(-shift))
          if (s === 10 || s === 20) lock = writeLock(r, { ...lock, counter: lock.counter + 1 })
          states.push(watch.read().state)
        }
        return states
      } finally {
        vi.useRealTimers()
      }
    }
    const steady = run(0)
    expect(steady).toContain('checking')
    expect(steady).toContain('fresh')
    expect(steady).toContain('stale')
    expect(run(3_600_000)).toEqual(steady)
    expect(run(-3_600_000)).toEqual(steady)
  })
})

describe('a holder and a watcher on one folder', () => {
  it('is never judged stale while its heartbeat runs, is taken over 75 seconds after it stops, and then finds its lease lost', async () => {
    const r = root()
    const b = await hold(r, there)
    const clock = steadyClock()
    const timer = fakeEvery()
    const watch = watchLease(r, { self: here, monotonic: clock.now, every: timer.every })
    for (let s = LEASE_WATCH_MS; s <= 10 * 60_000; s += LEASE_WATCH_MS) {
      clock.advance(LEASE_WATCH_MS)
      if (s % LEASE_REFRESH_MS === 0) b.timer.tick()
      timer.tick()
      expect(watch.current().state, `after ${s} ms`).not.toBe('stale')
    }
    expect(watch.current().state).toBe('fresh')

    // The holder goes silent (a crash, a pulled cable): no more heartbeats.
    let silent = 0
    while (watch.current().state !== 'stale') {
      clock.advance(LEASE_WATCH_MS)
      silent += LEASE_WATCH_MS
      timer.tick()
    }
    expect(silent).toBe(LEASE_SILENT_MS)
    const stale = watch.current().lock
    expect(stale).toEqual(lockOnFile(r))
    watch.stop()

    const a = await hold(r, here, { stale, confirmTakeOver: confirm(true) })
    expect(lockOnFile(r)).toEqual(a.held.lock)
    b.timer.tick()
    expect(b.lostTo).toEqual([expect.objectContaining({ pc: 'OFFICE-1', user: 'anna' })])
    expect(b.held.check()).toBe('lost')
    b.held.release()
    expect(lockOnFile(r)).toEqual(a.held.lock)
    expect(rawLeaseOnFile(r).pcId).toBe(ID_A)
    expect(a.held.check()).toBe('held')
  })
})

/** Where each is named: lease.ts, start-up's step 2 for the two it calls (P9.49), and the closing controller's builder for the lease taken again (P9.55a). */
const STRICT_LEASE_NAMED_IN: Readonly<Record<string, readonly string[]>> = {
  acquireStrictLease: [join('src', 'main', 'app', 'lease.ts')],
  holdStrictLease: [join('src', 'main', 'app', 'lease.ts'), join('src', 'main', 'startup', 'data-folder.ts'), join('src', 'main', 'startup', 'auto-close.ts')],
  watchLease: [join('src', 'main', 'app', 'lease.ts'), join('src', 'main', 'startup', 'data-folder.ts')]
}

describe('only start-up calls the strict lease: step 2, and the builder that takes it again', () => {
  it.each(Object.keys(STRICT_LEASE_NAMED_IN))('%s is named only where it is defined, and by start-up where it calls it', (name) => {
    const callers: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (/\.tsx?$/.test(entry.name) && readFileSync(path, 'utf8').includes(name)) callers.push(path)
      }
    }
    walk(join(ROOT, 'src'))
    expect(callers.sort()).toEqual(STRICT_LEASE_NAMED_IN[name].map((file) => join(ROOT, file)).sort())
  })
})
