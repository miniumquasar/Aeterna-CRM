/**
 * Background jobs (P9.23; 07 §53.6, §53.11): each run of an interval job holds
 * the database under the job's name until it ends, and a stop can keep named
 * jobs running while the rest stop. The jobs here are stand-ins on pretend
 * timers, given a closed gate's handle: holding never touches the database.
 * A context's `mayRun` (P9.51; 07 §56.8, §58.2 item 5) is asked before each
 * run; the last block drives it with the real lease gate on a fake lease.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DataLease, StrictLeaseCheck } from '@main/app/lease'
import { leaseGate, lostLeaseMessage, type LeaseGate } from '@main/app/lease-gate'
import { createMemoryLogger } from '@main/app/logger'
import type { Db } from '@main/db/connection'
import { createDatabaseGate, holdCount, holdNames } from '@main/db/gate'
import { clearJobs, intervalJob, macWindowCheckLoaded, registerJob, startJobs, stopJobs, type Job, type JobContext } from '@main/jobs'

const TIMING = { firstRunAfterMs: 1_000, everyMs: 5_000 }

let log: ReturnType<typeof createMemoryLogger>

function context(): JobContext {
  return { db: createDatabaseGate().handle, log, now: () => new Date(), emit: () => undefined }
}

/** A run that waits until the test lets it finish. */
function pending(): { promise: Promise<void>; resolve: () => void; reject: (err: Error) => void } {
  let resolve!: () => void
  let reject!: (err: Error) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A job that counts its starts and stops around `inner`. */
function counted(inner: Job): Job & { starts: number; stops: number } {
  const job = {
    name: inner.name,
    starts: 0,
    stops: 0,
    start(ctx: JobContext) {
      job.starts += 1
      const stop = inner.start(ctx)
      return () => {
        job.stops += 1
        stop?.()
      }
    }
  }
  return job
}

const errors = (): string[] => log.lines.filter((line) => line.includes(' ERROR '))

beforeEach(() => {
  vi.useFakeTimers()
  log = createMemoryLogger()
})

afterEach(() => {
  clearJobs()
  vi.useRealTimers()
})

describe('a run of an interval job holds the database (07 §53.11)', () => {
  it('holds under the job’s name from the start of the run until it resolves', async () => {
    const run = pending()
    const calls = vi.fn(() => run.promise)
    registerJob(intervalJob('test.resolves', TIMING, calls))
    expect(startJobs(context())).toEqual(['test.resolves'])
    expect(holdCount()).toBe(0)

    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    expect(calls).toHaveBeenCalledTimes(1)
    expect(holdNames()).toEqual(['test.resolves'])

    run.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(holdCount()).toBe(0)
    expect(errors()).toEqual([])
  })

  it('releases the hold when the run rejects or throws, and logs today’s line', async () => {
    const run = pending()
    registerJob(intervalJob('test.rejects', TIMING, () => run.promise))
    registerJob(
      intervalJob('test.throws', TIMING, () => {
        throw new Error('The stand-in job broke.')
      })
    )
    startJobs(context())

    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    // The throwing run has already ended; the rejecting one is still under way.
    expect(holdNames()).toEqual(['test.rejects'])
    run.reject(new Error('The stand-in look failed.'))
    await vi.advanceTimersByTimeAsync(0)
    expect(holdCount()).toBe(0)

    const lines = errors()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('ERROR [test.throws] Background job test.throws failed; it will run again at its next time. Error: The stand-in job broke.')
    expect(lines[1]).toContain('ERROR [test.rejects] Background job test.rejects failed; it will run again at its next time. Error: The stand-in look failed.')
  })

  it('does nothing at a tick while a run is under way, and runs again at the next tick after it', async () => {
    let run = pending()
    const calls = vi.fn(() => run.promise)
    registerJob(intervalJob('test.slow', TIMING, calls))
    startJobs(context())

    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs + 3 * TIMING.everyMs)
    expect(calls).toHaveBeenCalledTimes(1)
    expect(holdNames()).toEqual(['test.slow'])

    run.resolve()
    run = pending()
    await vi.advanceTimersByTimeAsync(TIMING.everyMs)
    expect(calls).toHaveBeenCalledTimes(2)
    expect(holdNames()).toEqual(['test.slow'])
    run.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(holdCount()).toBe(0)
  })

  it('keeps holding after a stop until the run under way has finished', async () => {
    const run = pending()
    registerJob(intervalJob('test.stopped', TIMING, () => run.promise))
    startJobs(context())
    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)

    stopJobs()
    expect(holdNames()).toEqual(['test.stopped'])
    run.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(holdCount()).toBe(0)
  })
})

describe('stopping and starting the jobs (07 §53.6)', () => {
  it('with nothing kept, stops every job, and the next start starts every job again', async () => {
    const runs = { a: 0, b: 0 }
    const a = counted(intervalJob('test.a', TIMING, () => void (runs.a += 1)))
    const b = counted(intervalJob('test.b', TIMING, () => void (runs.b += 1)))
    registerJob(a)
    registerJob(b)
    expect(startJobs(context())).toEqual(['test.a', 'test.b'])
    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    expect(runs).toEqual({ a: 1, b: 1 })

    stopJobs()
    expect([a.stops, b.stops]).toEqual([1, 1])
    await vi.advanceTimersByTimeAsync(10 * TIMING.everyMs)
    expect(runs).toEqual({ a: 1, b: 1 })

    expect(startJobs(context())).toEqual(['test.a', 'test.b'])
    expect([a.starts, b.starts]).toEqual([2, 2])
    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    expect(runs).toEqual({ a: 2, b: 2 })
  })

  it('leaves a kept job running, and the next start doesn’t start it twice', async () => {
    const runs = { kept: 0, other: 0 }
    const kept = counted(intervalJob('test.kept', TIMING, () => void (runs.kept += 1)))
    const other = counted(intervalJob('test.other', TIMING, () => void (runs.other += 1)))
    registerJob(kept)
    registerJob(other)
    startJobs(context())
    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    expect(runs).toEqual({ kept: 1, other: 1 })

    stopJobs(['test.kept'])
    expect([kept.stops, other.stops]).toEqual([0, 1])
    await vi.advanceTimersByTimeAsync(2 * TIMING.everyMs)
    expect(runs).toEqual({ kept: 3, other: 1 })

    expect(startJobs(context())).toEqual(['test.other'])
    expect([kept.starts, other.starts]).toEqual([1, 2])
    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    // One more tick of the kept job at its own time, not a second copy of it.
    await vi.advanceTimersByTimeAsync(TIMING.everyMs - TIMING.firstRunAfterMs)
    expect(runs).toEqual({ kept: 4, other: 2 })

    // Stopping with nothing kept, as at quit, stops the kept job too.
    stopJobs()
    expect([kept.stops, other.stops]).toEqual([1, 2])
    expect(holdCount()).toBe(0)
  })

  it('ignores a kept name that isn’t running', async () => {
    const job = counted(intervalJob('test.only', TIMING, () => undefined))
    registerJob(job)
    startJobs(context())
    stopJobs(['appearance.osTheme'])
    expect(job.stops).toBe(1)
    expect(startJobs(context())).toEqual(['test.only'])
  })
})

describe('asking whether a run may go ahead (P9.51; 07 §56.8, §58.2 item 5)', () => {
  /** A context whose `mayRun` gives `answer`, writing down each name it is asked with and how many holds were in force then. */
  function asking(answer: (name: string) => boolean): { ctx: JobContext; asked: Array<{ name: string; held: number }> } {
    const asked: Array<{ name: string; held: number }> = []
    const ctx: JobContext = {
      ...context(),
      mayRun: (name) => {
        asked.push({ name, held: holdCount() })
        return answer(name)
      }
    }
    return { ctx, asked }
  }

  const warnings = (): string[] => log.lines.filter((line) => line.includes(' WARN '))

  it('skips a refused run, logged, without holding the database, and asks again at the next time', async () => {
    const calls = vi.fn(() => undefined)
    registerJob(intervalJob('test.refused', TIMING, calls))
    const { ctx, asked } = asking(() => false)
    expect(startJobs(ctx)).toEqual(['test.refused'])

    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    expect(calls).not.toHaveBeenCalled()
    expect(holdCount()).toBe(0)
    expect(asked).toEqual([{ name: 'test.refused', held: 0 }])
    expect(warnings()).toHaveLength(1)
    expect(warnings()[0]).toContain('WARN [test.refused] Background job test.refused didn’t run: this PC may no longer write to the practice’s data.')

    await vi.advanceTimersByTimeAsync(TIMING.everyMs)
    expect(calls).not.toHaveBeenCalled()
    expect(asked.map((a) => a.name)).toEqual(['test.refused', 'test.refused'])
    expect(holdCount()).toBe(0)
    expect(errors()).toEqual([])
  })

  it('runs an allowed run as today: asked first, then held under the job’s name until it ends', async () => {
    const run = pending()
    const calls = vi.fn(() => run.promise)
    registerJob(intervalJob('test.allowed', TIMING, calls))
    const { ctx, asked } = asking(() => true)
    startJobs(ctx)

    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    expect(asked).toEqual([{ name: 'test.allowed', held: 0 }])
    expect(calls).toHaveBeenCalledTimes(1)
    expect(holdNames()).toEqual(['test.allowed'])

    run.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(holdCount()).toBe(0)
    expect(warnings()).toEqual([])
    expect(errors()).toEqual([])
  })

  it('takes a throw from mayRun as a refusal, logged, and asks again at the next time', async () => {
    const calls = vi.fn(() => undefined)
    registerJob(intervalJob('test.unsure', TIMING, calls))
    const { ctx, asked } = asking(() => {
      throw new Error('The stand-in check broke.')
    })
    startJobs(ctx)

    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs + TIMING.everyMs)
    expect(calls).not.toHaveBeenCalled()
    expect(asked).toHaveLength(2)
    expect(holdCount()).toBe(0)
    const lines = errors()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain(
      'ERROR [test.unsure] Background job test.unsure didn’t run: whether this PC may still write to the practice’s data couldn’t be checked. Error: The stand-in check broke.'
    )
  })

  describe('with a network folder’s strict lease (the lease gate, P9.50)', () => {
    /** Another PC, as its lock names it once it has taken the folder at 10:42 this PC's time. */
    const SINCE = new Date(2026, 10, 30, 10, 42).toISOString()
    const OTHER: DataLease = { version: 1, pc: 'OFFICE-2', user: 'ben', since: SINCE, heartbeat: SINCE }

    interface LeaseHarness {
      ctx: JobContext
      gate: LeaseGate
      /** From now on the lock is another PC's. */
      take(): void
      checks: number
      closes: number
      jobsStopped: number
      shown: string[]
    }

    /**
     * The real lease gate on a fake strict lease and a fake open connection,
     * its `stopJobs` the real one. The lease, like the strict lease, names the
     * holder through its `onLost` (the gate's `lost`, P9.50a) the first time it
     * finds the lock taken; `mayRun` is step 9's (src/main/index.ts): the lock
     * read again, and `lost` closes the data through the gate.
     */
    function leased(): LeaseHarness {
      let taken = false
      let found: StrictLeaseCheck = 'held'
      const h = { checks: 0, closes: 0, jobsStopped: 0, shown: [] as string[] } as LeaseHarness
      const connection = {
        open: true,
        name: 'aeterna.db',
        readonly: false,
        memory: false,
        close() {
          h.closes++
          connection.open = false
        }
      }
      const database = createDatabaseGate()
      database.attach(connection as unknown as Db)
      const lease = {
        check: (): StrictLeaseCheck => {
          h.checks++
          if (taken && found === 'held') {
            found = 'lost'
            h.gate.lost(OTHER)
          }
          return found
        }
      }
      h.take = () => {
        taken = true
      }
      h.gate = leaseGate(lease, {
        database,
        clock: () => 0,
        stopJobs: () => {
          h.jobsStopped++
          stopJobs()
        },
        show: (message) => void h.shown.push(message),
        log
      })
      h.ctx = {
        ...context(),
        mayRun: () => {
          if (h.gate.state === 'lost') return false
          if (lease.check() === 'lost') h.gate.lost(null)
          return h.gate.state === 'held'
        }
      }
      return h
    }

    it('reads the lease before each run, and runs while it is held', async () => {
      const runs = { a: 0, b: 0 }
      registerJob(intervalJob('test.a', TIMING, () => void (runs.a += 1)))
      registerJob(intervalJob('test.b', TIMING, () => void (runs.b += 1)))
      const h = leased()
      startJobs(h.ctx)

      await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs + TIMING.everyMs)
      expect(runs).toEqual({ a: 2, b: 2 })
      expect(h.checks).toBe(4)
      expect([h.closes, h.jobsStopped, h.shown.length]).toEqual([0, 0, 0])
      expect(h.gate.state).toBe('held')
    })

    it('closes the data once when a run finds the lease lost, and no job runs after it', async () => {
      const runs = { a: 0, b: 0 }
      registerJob(intervalJob('test.a', TIMING, () => void (runs.a += 1)))
      registerJob(intervalJob('test.b', TIMING, () => void (runs.b += 1)))
      const h = leased()
      startJobs(h.ctx)
      await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
      expect(runs).toEqual({ a: 1, b: 1 })

      // Another PC takes the folder; the next run to ask finds it, before it holds or writes anything.
      h.take()
      await vi.advanceTimersByTimeAsync(TIMING.everyMs)
      expect(runs).toEqual({ a: 1, b: 1 })
      expect(h.gate.state).toBe('lost')
      expect([h.closes, h.jobsStopped]).toEqual([1, 1])
      expect(h.shown).toEqual([lostLeaseMessage(OTHER)])
      expect(h.shown[0]).toContain('OFFICE-2 has had the practice’s data since')
      expect(holdCount()).toBe(0)
      expect(warnings().some((line) => line.includes('Background job test.a didn’t run: this PC may no longer write to the practice’s data.'))).toBe(true)

      // The jobs stopped; one started again (as a sign-in would) is refused without reading the lock again.
      const checks = h.checks
      await vi.advanceTimersByTimeAsync(10 * TIMING.everyMs)
      expect(startJobs(h.ctx)).toEqual(['test.a', 'test.b'])
      await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs + 2 * TIMING.everyMs)
      expect(runs).toEqual({ a: 1, b: 1 })
      expect(h.checks).toBe(checks)
      expect([h.closes, h.jobsStopped, h.shown.length]).toEqual([1, 1, 1])
      expect(holdCount()).toBe(0)
    })
  })
})

describe('on a Mac the health check rests while the main window is minimised or hidden (P9.75j, M-070)', () => {
  /** Stand-ins for the idle sign-out and other jobs that must keep running. */
  const OTHERS = ['auth.idleSignOut', 'backup.daily', 'licence.clock', 'compliance.deadlines']
  const HEALTH = 'system.health'

  /** The health check and the others, each counting its runs, started under `ctx`. */
  function jobsUnder(ctx: Partial<JobContext>): Map<string, number> {
    const runs = new Map<string, number>()
    for (const name of [HEALTH, ...OTHERS]) registerJob(intervalJob(name, TIMING, () => void runs.set(name, (runs.get(name) ?? 0) + 1)))
    startJobs({ ...context(), ...ctx })
    return runs
  }
  const count = (runs: Map<string, number>, name: string): number => runs.get(name) ?? 0

  it('skips its runs while the window is hidden, unlogged and holding nothing, while every other job runs; it runs again once the window is back', async () => {
    const hidden = { now: true }
    const held: string[][] = []
    const runs = jobsUnder({
      platform: 'darwin',
      windowHidden: () => {
        held.push(holdNames())
        return hidden.now
      }
    })
    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs + 2 * TIMING.everyMs)
    expect(count(runs, HEALTH)).toBe(0)
    for (const name of OTHERS) expect(count(runs, name)).toBe(3)
    expect(log.lines).toEqual([])
    // Asked only for the health check, and before anything is held.
    expect(held).toEqual([[], [], []])
    hidden.now = false
    await vi.advanceTimersByTimeAsync(TIMING.everyMs)
    expect(count(runs, HEALTH)).toBe(1)
    for (const name of OTHERS) expect(count(runs, name)).toBe(4)
  })

  it('asks the lease (mayRun) for every other job as before, and nothing for a resting health check', async () => {
    const mayRun = vi.fn((_name: string) => true)
    jobsUnder({ platform: 'darwin', windowHidden: () => true, mayRun })
    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    expect(mayRun.mock.calls.map(([name]) => name).sort()).toEqual([...OTHERS].sort())
  })

  it('rests nothing when the window can’t be read', async () => {
    const runs = jobsUnder({
      platform: 'darwin',
      windowHidden: () => {
        throw new Error('made up: the window is closing')
      }
    })
    await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
    expect(count(runs, HEALTH)).toBe(1)
    expect(log.lines).toEqual([])
  })

  it('reads app/window.ts’s main window when no check is given: minimised or hidden rests it, no window rests nothing', async () => {
    const win = { minimised: false, visible: true, exists: true }
    const getMainWindow = vi.fn(() => (win.exists ? { isMinimized: () => win.minimised, isVisible: () => win.visible } : null))
    vi.doMock('@main/app/window', () => ({ getMainWindow }))
    try {
      const runs = jobsUnder({ platform: 'darwin' })
      // The first ask starts loading the window module; until it has loaded the check runs.
      await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs)
      expect(count(runs, HEALTH)).toBe(1)
      await macWindowCheckLoaded()
      const step = async (): Promise<number> => {
        await vi.advanceTimersByTimeAsync(TIMING.everyMs)
        return count(runs, HEALTH)
      }
      win.minimised = true
      expect(await step()).toBe(1)
      win.minimised = false
      win.visible = false
      expect(await step()).toBe(1)
      win.visible = true
      expect(await step()).toBe(2)
      win.exists = false
      expect(await step()).toBe(3)
      expect(getMainWindow).toHaveBeenCalled()
      for (const name of OTHERS) expect(count(runs, name)).toBe(5)
    } finally {
      vi.doUnmock('@main/app/window')
    }
  })

  it('on Windows (and Linux) every job runs as today, the window hidden or not, and the window is never asked', async () => {
    const getMainWindow = vi.fn(() => ({ isMinimized: () => true, isVisible: () => false }))
    vi.doMock('@main/app/window', () => ({ getMainWindow }))
    try {
      for (const platform of ['win32', 'linux'] as const) {
        clearJobs()
        const asked = vi.fn(() => true)
        const runs = jobsUnder({ platform, windowHidden: asked })
        await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs + TIMING.everyMs)
        for (const name of [HEALTH, ...OTHERS]) expect(count(runs, name)).toBe(2)
        expect(asked).not.toHaveBeenCalled()
        clearJobs()
        const unasked = jobsUnder({ platform })
        await vi.advanceTimersByTimeAsync(TIMING.firstRunAfterMs + TIMING.everyMs)
        for (const name of [HEALTH, ...OTHERS]) expect(count(unasked, name)).toBe(2)
        await macWindowCheckLoaded()
      }
      expect(getMainWindow).not.toHaveBeenCalled()
      expect(log.lines).toEqual([])
    } finally {
      vi.doUnmock('@main/app/window')
    }
  })
})
