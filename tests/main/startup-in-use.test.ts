/**
 * The "In use on another PC" window at start-up (P6.3, P6.3c; 07 §58.2 item
 * 4, §58.4, §62 rows 5 and 9), with a fake window and fake clocks.
 *
 * For a network folder's strict lease (P9.43, P9.44, on a scratch folder),
 * the window shows another PC's lock as it is watched by its counter:
 * `checking` while it hasn't been seen to move, `stale` after 75 seconds of
 * this PC's monotonic clock and not before, `fresh` once it moves. The wall
 * clock changes no result. Try again takes a lock let go; Take over sets
 * aside only the lock that was shown. A local folder's lease keeps today's
 * window, and only start-up's step 2 calls the network folder's
 * (src/main/startup/data-folder.ts, P9.49, behind the networkFolders switch).
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IN_USE_STATES, inUseHash, mayTakeOver, readInUseHash, type InUseChoice, type InUseView } from '@shared/in-use'
import { createMemoryLogger } from '@main/app/logger'
import {
  LEASE_FILE,
  LEASE_LOCK_FILE,
  LEASE_SILENT_MS,
  LEASE_WATCH_MS,
  holdStrictLease,
  readLease,
  setAsideLockFile,
  watchLease,
  writeLease,
  type HeldStrictLease,
  type LeaseHolder,
  type LeaseLock,
  type StrictLeaseHolder
} from '@main/app/lease'
import {
  openInUseWindow,
  takeNetworkFolderLease,
  type InUsePageEvents,
  type InUseWindowFiles,
  type OpenInUsePage,
  type TakeNetworkLeaseOptions
} from '@main/startup/in-use-window'

const ROOT = resolve(__dirname, '../..')

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function root(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-in-use-'))
  dirs.push(d)
  return d
}

const ID_A = '0A0A0A0A0A0A0A0A0A0A0A0A0A'
const ID_B = '0B0B0B0B0B0B0B0B0B0B0B0B0B'
const here: StrictLeaseHolder = { pcId: ID_A, pc: 'OFFICE-1', user: 'anna' }
const hereByName: LeaseHolder = { pc: 'OFFICE-1', user: 'anna' }

const t0 = new Date('2026-11-24T09:12:00.000Z')
const at = (ms: number): Date => new Date(t0.getTime() + ms)
const HOUR = 60 * 60_000
/** Where this PC's monotonic clock stands when a test starts: nowhere near zero. */
const MONO0 = 5_000_000

const FILES: InUseWindowFiles = { preloadPath: 'preload.js', rendererFile: 'index.html', devServerUrl: null }

const lockPath = (r: string): string => join(r, LEASE_LOCK_FILE)
const leasePath = (r: string): string => join(r, LEASE_FILE)
const lockOnFile = (r: string): LeaseLock => JSON.parse(readFileSync(lockPath(r), 'utf8')) as LeaseLock
const setAside = (r: string): string[] => readdirSync(r).filter((name) => name.includes('.stale-'))
const states = (views: InUseView[]): string[] => views.map((v) => v.state)

/** OFFICE-2's lock, taken 10 minutes ago, its counter at 7. */
function lockThere(counter = 7): LeaseLock {
  return { version: 1, pcId: ID_B, pc: 'OFFICE-2', user: 'ben', since: at(-10 * 60_000).toISOString(), counter }
}

/** OFFICE-2 holding the folder: its lock, and today's lease beside it as a build with the strict lease writes it. */
function heldThere(r: string): LeaseLock {
  const lock = lockThere()
  writeFileSync(lockPath(r), JSON.stringify(lock))
  writeFileSync(leasePath(r), JSON.stringify({ version: 1, pc: lock.pc, user: lock.user, since: lock.since, heartbeat: t0.toISOString(), pcId: lock.pcId }))
  return lock
}

/** OFFICE-2's heartbeat: its counter moved on. */
function moveOn(r: string): LeaseLock {
  const lock = lockOnFile(r)
  const next = { ...lock, counter: lock.counter + 1 }
  writeFileSync(lockPath(r), JSON.stringify(next))
  return next
}

/** OFFICE-2 closes the app: its lock and its lease go. */
function letGoThere(r: string): void {
  rmSync(lockPath(r))
  rmSync(leasePath(r))
}

interface FakeWindow {
  open: OpenInUsePage
  /** Every view the window was given, the first one included, in order. */
  shown: InUseView[]
  opened: () => number
  closed: () => boolean
  /** The page moves to a choice's route. */
  choose: (choice: InUseChoice) => void
  /** The person closes the window. */
  closeByHand: () => void
  last: () => InUseView
}

function fakeWindow(): FakeWindow {
  const shown: InUseView[] = []
  let events: InUsePageEvents | null = null
  let opens = 0
  let isClosed = false
  return {
    open: async (first, on) => {
      opens++
      events = on
      isClosed = false
      shown.push(first)
      return { show: (view) => void shown.push(view), close: () => void (isClosed = true) }
    },
    shown,
    opened: () => opens,
    closed: () => isClosed,
    choose: (choice) => events?.choose(choice),
    closeByHand: () => events?.closed(),
    last: () => shown[shown.length - 1]
  }
}

/** Lets every promise already under way run its course. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise<void>((done) => setImmediate(done))
}

interface Harness {
  r: string
  win: FakeWindow
  /** This PC's monotonic clock, in milliseconds since the test started, and its wall clock. */
  clock: { mono: number; wall: Date }
  /** The watch's next reading, as its timer would make it. */
  poll: () => void
  watchStopped: () => boolean
  options: TakeNetworkLeaseOptions
}

/** This PC on folder `r`: the strict lease on it, the watch's timer run by hand, and a fake window. */
function harness(r: string, extra: { settle?: Promise<void> } = {}): Harness {
  const win = fakeWindow()
  const clock = { mono: 0, wall: t0 }
  let poll: (() => void) | null = null
  let stopped = false
  const options: TakeNetworkLeaseOptions = {
    hold: (stale, confirmTakeOver) =>
      holdStrictLease(r, {
        self: here,
        now: () => clock.wall,
        stale,
        confirmTakeOver,
        wait: () => extra.settle ?? Promise.resolve(),
        every: () => ({ stop: () => undefined })
      }),
    watch: (onChange) =>
      watchLease(r, {
        self: here,
        monotonic: () => MONO0 + clock.mono,
        onChange,
        every: (fn) => {
          poll = fn
          return { stop: () => void (stopped = true) }
        }
      }),
    now: () => clock.wall,
    window: FILES,
    log: createMemoryLogger(),
    open: win.open
  }
  return { r, win, clock, poll: () => poll?.(), watchStopped: () => stopped, options }
}

/** Starts taking the lease and waits for the window to open. */
async function inUse(h: Harness): Promise<{ taking: Promise<HeldStrictLease | null> }> {
  const taking = takeNetworkFolderLease(h.options)
  await vi.waitFor(() => expect(h.win.opened()).toBe(1))
  await flush()
  return { taking }
}

describe('the in-use address', () => {
  it('carries checking, which is never taken over', () => {
    expect(IN_USE_STATES).toEqual(['fresh', 'checking', 'stale', 'unreadable'])
    const view: InUseView = { state: 'checking', pc: 'OFFICE-2', user: 'ben', since: lockThere().since, heartbeat: null, checked: t0.toISOString() }
    expect(readInUseHash(inUseHash(view))).toEqual(view)
    expect(mayTakeOver(view)).toBe(false)
    expect(mayTakeOver({ ...view, state: 'fresh' })).toBe(false)
    expect(mayTakeOver({ ...view, state: 'stale' })).toBe(true)
    expect(mayTakeOver({ ...view, state: 'unreadable' })).toBe(true)
  })
})

describe('a network folder held by another PC', () => {
  it('takes a free folder at once, with no window', async () => {
    const h = harness(root())
    const held = await takeNetworkFolderLease(h.options)
    expect(held?.lock).toMatchObject({ pcId: ID_A, pc: 'OFFICE-1', user: 'anna', counter: 0 })
    expect(lockOnFile(h.r)).toEqual(held?.lock)
    expect(h.win.opened()).toBe(0)
    held?.release()
  })

  it('never offers Take over while the counter moves', async () => {
    const h = harness(root())
    const lock = heldThere(h.r)
    const { taking } = await inUse(h)
    expect(h.win.shown).toEqual([{ state: 'checking', pc: 'OFFICE-2', user: 'ben', since: lock.since, heartbeat: null, checked: t0.toISOString() }])
    for (let t = LEASE_WATCH_MS; t <= 10 * 60_000; t += LEASE_WATCH_MS) {
      h.clock.mono = t
      if (t % 60_000 === 30_000) moveOn(h.r)
      h.poll()
    }
    expect(states(h.win.shown.slice(1))).toEqual(Array(10).fill('fresh'))
    expect(h.win.shown.some((v) => mayTakeOver(v))).toBe(false)
    // Take over asked for all the same is only Try again: the lock is shown as it is, and left alone.
    const before = lockOnFile(h.r)
    h.win.choose('take-over')
    await vi.waitFor(() => expect(h.win.shown).toHaveLength(12))
    expect(h.win.last()).toMatchObject({ state: 'fresh', pc: 'OFFICE-2', heartbeat: null })
    expect(lockOnFile(h.r)).toEqual(before)
    expect(setAside(h.r)).toEqual([])
    h.win.choose('quit')
    await expect(taking).resolves.toBeNull()
    expect(lockOnFile(h.r)).toEqual(before)
    expect(h.win.closed()).toBe(true)
    expect(h.watchStopped()).toBe(true)
  })

  it('shows checking, then stale after 75 seconds of this PC’s monotonic clock and not before', async () => {
    const h = harness(root())
    const lock = heldThere(h.r)
    const { taking } = await inUse(h)
    for (let t = LEASE_WATCH_MS; t < LEASE_SILENT_MS; t += LEASE_WATCH_MS) {
      h.clock.mono = t
      h.poll()
    }
    h.clock.mono = LEASE_SILENT_MS - 1
    h.poll()
    expect(states(h.win.shown)).toEqual(['checking'])
    expect(mayTakeOver(h.win.last())).toBe(false)
    h.clock.mono = LEASE_SILENT_MS
    h.poll()
    expect(states(h.win.shown)).toEqual(['checking', 'stale'])
    expect(h.win.last()).toMatchObject({ pc: 'OFFICE-2', user: 'ben', since: lock.since, heartbeat: null })
    expect(mayTakeOver(h.win.last())).toBe(true)
    // Try again finds it still held, and shows it as now read.
    h.clock.wall = at(80_000)
    h.win.choose('try-again')
    await vi.waitFor(() => expect(h.win.shown).toHaveLength(3))
    expect(h.win.last()).toMatchObject({ state: 'stale', checked: at(80_000).toISOString() })
    h.win.choose('quit')
    await expect(taking).resolves.toBeNull()
    expect(lockOnFile(h.r)).toEqual(lock)
    expect(setAside(h.r)).toEqual([])
  })

  it('gives the same results with the wall clock moved an hour either way', async () => {
    /** What the window showed and when, by this PC's monotonic clock, then the lease taken over. */
    const run = async (wall: (t: number) => Date): Promise<string[]> => {
      const h = harness(root())
      heldThere(h.r)
      const { taking } = await inUse(h)
      const trace = [`0 ${h.win.last().state}`]
      for (let t = LEASE_WATCH_MS; t <= 180_000; t += LEASE_WATCH_MS) {
        h.clock.mono = t
        h.clock.wall = wall(t)
        if (t === 100_000) moveOn(h.r)
        const count = h.win.shown.length
        h.poll()
        if (h.win.shown.length > count) trace.push(`${t} ${h.win.last().state}`)
      }
      h.win.choose('try-again')
      await vi.waitFor(() => expect(h.win.shown.length).toBe(trace.length + 1))
      trace.push(`try again: ${h.win.last().state}`)
      h.win.choose('take-over')
      const held = await taking
      trace.push(`taken over by ${held?.lock.pc}, from ${setAside(h.r).length} lock set aside`)
      held?.release()
      return trace
    }
    const steady = await run((t) => at(t))
    expect(steady).toEqual(['0 checking', '75000 stale', '100000 fresh', '175000 stale', 'try again: stale', 'taken over by OFFICE-1, from 1 lock set aside'])
    expect(await run((t) => at(t < 30_000 ? t : t + HOUR))).toEqual(steady)
    expect(await run((t) => at(t < 30_000 ? t : t - HOUR))).toEqual(steady)
  })

  it('takes a lock let go while checking on Try again', async () => {
    const h = harness(root())
    heldThere(h.r)
    const { taking } = await inUse(h)
    h.clock.mono = 20_000
    letGoThere(h.r)
    h.poll()
    // A lock let go waits for Try again: the page keeps what it shows.
    expect(states(h.win.shown)).toEqual(['checking'])
    h.win.choose('try-again')
    const held = await taking
    expect(held?.lock).toMatchObject({ pcId: ID_A, pc: 'OFFICE-1', user: 'anna', counter: 0 })
    expect(lockOnFile(h.r)).toEqual(held?.lock)
    expect(h.win.shown).toHaveLength(1)
    expect(h.win.closed()).toBe(true)
    expect(h.watchStopped()).toBe(true)
    held?.release()
  })

  it('takes over only the lock that was shown', async () => {
    const h = harness(root())
    const first = heldThere(h.r)
    const { taking } = await inUse(h)
    h.clock.mono = LEASE_SILENT_MS
    h.poll()
    expect(states(h.win.shown)).toEqual(['checking', 'stale'])
    // OFFICE-2 comes back before the person's yes reaches the window: its lock moved, so it isn't the one shown.
    const moved = moveOn(h.r)
    h.win.choose('take-over')
    await vi.waitFor(() => expect(h.win.shown).toHaveLength(3))
    expect(h.win.last().state).toBe('fresh')
    expect(lockOnFile(h.r)).toEqual(moved)
    expect(existsSync(setAsideLockFile(h.r, first))).toBe(false)
    expect(setAside(h.r)).toEqual([])
    // Still for 75 seconds more: that lock is shown, and only it is set aside.
    h.clock.mono = 2 * LEASE_SILENT_MS
    h.poll()
    expect(states(h.win.shown)).toEqual(['checking', 'stale', 'fresh', 'stale'])
    h.win.choose('take-over')
    const held = await taking
    expect(held?.lock.pcId).toBe(ID_A)
    expect(lockOnFile(h.r)).toEqual(held?.lock)
    expect(setAside(h.r)).toEqual([basename(setAsideLockFile(h.r, moved))])
    expect(JSON.parse(readFileSync(setAsideLockFile(h.r, moved), 'utf8'))).toEqual(moved)
    held?.release()
  })

  it('shows a fresh lease from an older build, with no lock beside it, as fresh', async () => {
    const h = harness(root())
    const since = at(-60_000).toISOString()
    writeLease(h.r, { version: 1, pc: 'OFFICE-2', user: 'ben', since, heartbeat: t0.toISOString() })
    const { taking } = await inUse(h)
    expect(h.win.shown).toEqual([{ state: 'fresh', pc: 'OFFICE-2', user: 'ben', since, heartbeat: null, checked: t0.toISOString() }])
    h.clock.mono = 10 * 60_000
    h.poll()
    h.win.choose('try-again')
    await vi.waitFor(() => expect(h.win.shown).toHaveLength(2))
    expect(h.win.last()).toMatchObject({ state: 'fresh', pc: 'OFFICE-2' })
    expect(h.win.shown.some((v) => mayTakeOver(v))).toBe(false)
    h.win.choose('quit')
    await expect(taking).resolves.toBeNull()
    expect(existsSync(lockPath(h.r))).toBe(false)
    expect(readLease(h.r, hereByName, t0)).toMatchObject({ state: 'fresh', lease: { pc: 'OFFICE-2', since } })
  })

  it('lets the lease go again when the window is closed while it is being taken', async () => {
    let letSettle: () => void = () => undefined
    const settle = new Promise<void>((done) => {
      letSettle = done
    })
    const h = harness(root(), { settle })
    heldThere(h.r)
    const { taking } = await inUse(h)
    letGoThere(h.r)
    h.win.choose('try-again')
    await vi.waitFor(() => expect(lockOnFile(h.r).pcId).toBe(ID_A))
    h.win.closeByHand()
    await expect(taking).resolves.toBeNull()
    letSettle()
    await vi.waitFor(() => expect(existsSync(lockPath(h.r))).toBe(false))
    expect(existsSync(leasePath(h.r))).toBe(false)
  })
})

describe('a local folder’s lease keeps today’s window', () => {
  it('offers Take over only for a lease that isn’t fresh, and takes only the lease shown', async () => {
    const r = root()
    const win = fakeWindow()
    let wall = t0
    writeLease(r, { version: 1, pc: 'OFFICE-2', user: 'ben', since: at(-60_000).toISOString(), heartbeat: t0.toISOString() })
    const asking = openInUseWindow({ read: () => readLease(r, hereByName, wall), now: () => wall, window: FILES, log: createMemoryLogger(), open: win.open })
    await vi.waitFor(() => expect(win.opened()).toBe(1))
    expect(win.last()).toMatchObject({ state: 'fresh', pc: 'OFFICE-2', user: 'ben', heartbeat: t0.toISOString() })
    win.choose('take-over')
    await vi.waitFor(() => expect(win.shown).toHaveLength(2))
    expect(win.last().state).toBe('fresh')
    // Its heartbeat is five minutes old now.
    wall = at(5 * 60_000)
    win.choose('try-again')
    await vi.waitFor(() => expect(win.shown).toHaveLength(3))
    expect(win.last()).toMatchObject({ state: 'stale', checked: wall.toISOString() })
    win.choose('take-over')
    await expect(asking).resolves.toEqual({ kind: 'takeOver', view: win.last() })
    expect(win.closed()).toBe(true)
  })

  it('carries on when the lease has gone, and ends with Quit or when the window is closed', async () => {
    const r = root()
    const read = (): ReturnType<typeof readLease> => readLease(r, hereByName, t0)
    const held = (): void => writeLease(r, { version: 1, pc: 'OFFICE-2', user: 'ben', since: at(-60_000).toISOString(), heartbeat: t0.toISOString() })

    expect(await openInUseWindow({ read, now: () => t0, window: FILES, log: createMemoryLogger(), open: fakeWindow().open })).toEqual({ kind: 'free' })

    held()
    const gone = fakeWindow()
    const freed = openInUseWindow({ read, now: () => t0, window: FILES, log: createMemoryLogger(), open: gone.open })
    await vi.waitFor(() => expect(gone.opened()).toBe(1))
    rmSync(leasePath(r))
    gone.choose('try-again')
    await expect(freed).resolves.toEqual({ kind: 'free' })

    held()
    const quit = fakeWindow()
    const quitting = openInUseWindow({ read, now: () => t0, window: FILES, log: createMemoryLogger(), open: quit.open })
    await vi.waitFor(() => expect(quit.opened()).toBe(1))
    quit.choose('quit')
    await expect(quitting).resolves.toEqual({ kind: 'quit' })

    const closed = fakeWindow()
    const closing = openInUseWindow({ read, now: () => t0, window: FILES, log: createMemoryLogger(), open: closed.open })
    await vi.waitFor(() => expect(closed.opened()).toBe(1))
    closed.closeByHand()
    await expect(closing).resolves.toEqual({ kind: 'quit' })
  })
})

describe('only start-up’s step 2 takes a network folder’s lease', () => {
  it('names takeNetworkFolderLease only in src/main/startup/in-use-window.ts and src/main/startup/data-folder.ts', () => {
    const callers: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (/\.tsx?$/.test(entry.name) && readFileSync(path, 'utf8').includes('takeNetworkFolderLease')) callers.push(path)
      }
    }
    walk(join(ROOT, 'src'))
    expect(callers.sort()).toEqual([join(ROOT, 'src', 'main', 'startup', 'data-folder.ts'), join(ROOT, 'src', 'main', 'startup', 'in-use-window.ts')].sort())
  })
})
