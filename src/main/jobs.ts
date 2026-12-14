/**
 * Background jobs: deadline and notification checks, Companies House checks,
 * scheduled backups, licence reminders. A domain registers its jobs from its
 * own registerXxxHandlers() function:
 *
 *   registerJob(intervalJob('backup.daily', { firstRunAfterMs: 60_000, everyMs: 3_600_000 }, (ctx) => …))
 *
 * Start-up step 9 starts them all, after the window exists. They never run in
 * tests unless a test starts them. A failing run is logged and the job
 * carries on.
 *
 * Each run of an interval job holds the database under the job's name
 * (07 §53.11), so closing it waits until the run has finished. A stop can keep
 * named jobs running (§53.6 keeps `appearance.osTheme`); the next start leaves
 * them alone and starts the rest. A start can name the only jobs it starts
 * (§53.9: a start-up that closes the data before anyone signs in starts the
 * theme listener alone); the next start without names starts the rest.
 *
 * A context can carry `mayRun` (07 §56.8, §58.2 item 5; P9.51): an interval
 * job asks it, with its name, before each run, and a run it refuses is
 * skipped and logged without holding the database. Start-up passes one for a
 * network folder's strict lease, which reads the lease again first; without
 * it every run goes ahead, as before.
 */
import type { Db } from './db/connection'
import { heldWhile } from './db/gate'
import type { Logger } from './app/logger'
import type { Emit } from './events'

export interface JobContext {
  db: Db
  log: Logger
  now(): Date
  emit: Emit
  /**
   * Asked before each run of an interval job, with the job's name: whether
   * this PC still may write to the practice's data. False, or a throw, skips
   * that run, logged, and nothing is held. Without it every run goes ahead.
   */
  mayRun?(name: string): boolean
}

export interface Job {
  /** Unique: '<domain>.<what>'. */
  name: string
  /** Starts the job; returns a function that stops it. */
  start(ctx: JobContext): (() => void) | void
}

const jobs = new Map<string, Job>()
const running = new Map<string, () => void>()

export function registerJob(job: Job): void {
  if (jobs.has(job.name)) throw new Error(`A background job called ${job.name} is already registered.`)
  jobs.set(job.name, job)
}

export function registeredJobs(): string[] {
  return [...jobs.keys()]
}

/** Whether a run may go ahead: always without `mayRun`; a refusal, or a throw from it, is logged and skips the run. */
function mayRunNow(ctx: JobContext, name: string): boolean {
  if (!ctx.mayRun) return true
  let allowed: boolean
  try {
    allowed = ctx.mayRun(name)
  } catch (err) {
    ctx.log.error(`Background job ${name} didn’t run: whether this PC may still write to the practice’s data couldn’t be checked.`, err)
    return false
  }
  if (!allowed) ctx.log.warn(`Background job ${name} didn’t run: this PC may no longer write to the practice’s data.`)
  return allowed
}

/**
 * A job that runs `run` after `firstRunAfterMs`, then every `everyMs`. Runs never
 * overlap, and each one holds the database, under the job's name, until it ends.
 * With `mayRun` in the context, each run asks it first, before holding anything.
 */
export function intervalJob(
  name: string,
  timing: { firstRunAfterMs: number; everyMs: number },
  run: (ctx: JobContext) => void | Promise<void>
): Job {
  return {
    name,
    start(ctx) {
      let busy = false
      let interval: ReturnType<typeof setInterval> | null = null
      const tick = async (): Promise<void> => {
        if (busy) return
        busy = true
        try {
          if (!mayRunNow(ctx, name)) return
          await heldWhile(name, () => run(ctx))
        } catch (err) {
          ctx.log.error(`Background job ${name} failed; it will run again at its next time.`, err)
        } finally {
          busy = false
        }
      }
      const first = setTimeout(() => {
        void tick()
        interval = setInterval(() => void tick(), timing.everyMs)
        interval.unref?.()
      }, timing.firstRunAfterMs)
      first.unref?.()
      return () => {
        clearTimeout(first)
        if (interval) clearInterval(interval)
      }
    }
  }
}

/**
 * Starts the registered jobs that aren't running, or with `only` just the
 * named ones among them, and returns the names of those it started.
 */
export function startJobs(ctx: JobContext, only?: Iterable<string>): string[] {
  const named = only === undefined ? null : new Set(only)
  const started: string[] = []
  for (const job of jobs.values()) {
    if (running.has(job.name) || (named && !named.has(job.name))) continue
    try {
      const stop = job.start({ ...ctx, log: ctx.log.child(job.name) })
      running.set(job.name, stop ?? (() => undefined))
      started.push(job.name)
    } catch (err) {
      ctx.log.error(`Background job ${job.name} couldn’t start.`, err)
    }
  }
  return started
}

/**
 * Stops the running jobs, except those named in `keep`, which carry on; the
 * next `startJobs` starts the stopped ones again and leaves the kept ones as
 * they are. With nothing kept, every job stops (quit).
 */
export function stopJobs(keep: Iterable<string> = []): void {
  const kept = new Set(keep)
  for (const [name, stop] of [...running]) {
    if (kept.has(name)) continue
    running.delete(name)
    try {
      stop()
    } catch {
      // Stopping is best effort at quit.
    }
  }
}

/** Forgets every registered job (tests). */
export function clearJobs(): void {
  stopJobs()
  jobs.clear()
}
