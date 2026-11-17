/**
 * Background jobs (P9.23; 07 §53.6, §53.11): each run of an interval job holds
 * the database under the job's name until it ends, and a stop can keep named
 * jobs running while the rest stop. The jobs here are stand-ins on pretend
 * timers, given a closed gate's handle: holding never touches the database.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { createDatabaseGate, holdCount, holdNames } from '@main/db/gate'
import { clearJobs, intervalJob, registerJob, startJobs, stopJobs, type Job, type JobContext } from '@main/jobs'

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
