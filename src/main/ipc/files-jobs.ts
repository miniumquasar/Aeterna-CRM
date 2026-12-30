/**
 * The files domain's two jobs (block 11B, docs/08_Client_Files_Messages_
 * Onboarding.md §5.2, §5.7): the scan of the client folders, at start-up and
 * every hour, and the listening for changes between scans. Owned by the
 * files domain; the rules of a scan and of listening are in src/main/files/
 * (scan.ts, watch.ts). They were split from the domain's handlers
 * (files.ts) when that file neared its size limit (P11.57a); the handlers
 * register both jobs, with the `clientFolders` switch on, and Scan now
 * starts a scan through scanWhenReady() here, so a scan is started one way.
 *
 * Nothing here names a file or a path in a log: a run is logged as counts,
 * and an error as its code or its kind.
 */
import { thisComputer } from '../app/lease'
import type { Logger } from '../app/logger'
import { dataPaths, dataRootKind, type DataPaths, type DataRootKind } from '../app/paths'
import type { Db } from '../db/connection'
import { heldWhile } from '../db/gate'
import type { Emit } from '../events'
import { locationState, practiceLocation, readPcPath, type LocationState } from '../files/location'
import { scanLocation, type ScanOutcome, type ScanRequest } from '../files/scan'
import { watchLocation, type WatchOptions } from '../files/watch'
import { intervalJob, type Job } from '../jobs'

/** The data folder's paths, or null where start-up has not set them. */
export function placePaths(): Pick<DataPaths, 'root' | 'pcFolder'> | null {
  try {
    return dataPaths()
  } catch {
    return null
  }
}

/** The job that scans the client folders. */
export const FILES_SCAN_JOB = 'files.scan'

/** When it runs: 45 seconds after start-up, then every hour, reading files' content for at most a minute each time (08 §5.7). */
export const SCAN_TIMING = Object.freeze({ firstRunAfterMs: 45_000, everyMs: 60 * 60_000, budgetMs: 60_000 })

type ScanRun = Extract<ScanOutcome, { ran: true }>

/** Where the place stands when this PC can't scan it. */
export type NotReady = Exclude<LocationState['state'], 'ready'>

/** A scan asked for: the run, or where the place stands when it is not ready on this PC. */
export type ScanAttempt = ScanRun | { ran: false; state: NotReady }

/**
 * Scans the client folders when the place is ready on this PC: what the
 * hourly job, the listening job and Scan now all call, so a scan is started
 * one way. When the place is not ready, nothing is looked at, no run is
 * recorded, and the answer says where the place stands.
 */
export async function scanWhenReady(db: Db, request: ScanRequest, now: Date, emit: Emit): Promise<ScanAttempt> {
  const found = await locationState(db, { pcFolder: placePaths()?.pcFolder })
  if (found.state !== 'ready') return { ran: false, state: found.state }
  const outcome = await scanLocation(db, found.path, request, now, { emit, pcName: thisComputer().pc })
  // The place went between the look and the scan's own.
  return outcome.ran ? outcome : { ran: false, state: 'unreachable' }
}

/** A short word for an error, for the log: its code or its kind, never its message, which can hold a path or a file's name. */
export function errorWord(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code
  if (typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code)) return code
  return err instanceof Error && /^[A-Za-z]{1,40}$/.test(err.name) ? err.name : 'unknown'
}

/** What a run wrote, for the log: counts only. */
function scanWords(run: ScanRun): string | null {
  const counted: Array<[number, string]> = [
    [run.added, 'new'],
    [run.changed, 'changed'],
    [run.moved, 'moved'],
    [run.missing, 'missing'],
    [run.back, 'back'],
    [run.leftOver, 'left to read']
  ]
  const parts = counted.filter(([n]) => n > 0).map(([n, word]) => `${n.toLocaleString('en-GB')} ${word}`)
  return parts.length > 0 ? `The client folders were scanned: ${parts.join(', ')}.` : null
}

/** What a run did, for the log: counts in one line, and a problem in the scan's own words. Neither names a file or a path. */
export function logRun(log: Logger, run: ScanAttempt): void {
  if (!run.ran) return
  const words = scanWords(run)
  if (words) log.info(words)
  if (run.tidied) log.info(`Left half done when the app was stopped, and settled: ${run.tidied.givenBack} put aside and given its name back, ${run.tidied.cleared} unfinished copies cleared.`)
  if (run.problem) log.warn(`The scan of the client folders ended with a problem. ${run.problem}`)
}

/**
 * The scan as a job (P11.26): the first run after each start is the start-up
 * scan, and the ones that follow are hourly. A run does nothing while the
 * place is not ready on this PC. What it logs names no file and no path.
 */
export function scanJob(): Job {
  return {
    name: FILES_SCAN_JOB,
    start(ctx) {
      let first = true
      return intervalJob(FILES_SCAN_JOB, SCAN_TIMING, async (run) => {
        const cause = first ? 'startup' : 'hourly'
        first = false
        try {
          logRun(run.log, await scanWhenReady(run.db, { cause, budgetMs: SCAN_TIMING.budgetMs }, run.now(), run.emit))
        } catch (err) {
          run.log.error(`The scan of the client folders stopped on an error (${errorWord(err)}). It will run again at its next time.`)
        }
      }).start(ctx)
    }
  }
}

/** The job that listens for changes in the client folders between scans. */
export const FILES_WATCH_JOB = 'files.watch'

/** It looks a minute after start-up, then every five minutes, whether it should be listening; a scan after a change reads for at most 20 seconds. */
export const WATCH_TIMING = Object.freeze({ firstRunAfterMs: 60_000, everyMs: 5 * 60_000, budgetMs: 20_000 })

/** What the watch job asks of the PC: whether a place is on a local disk or a network share, and the system's watch. */
export interface WatchHost {
  kindOf?: (path: string) => DataRootKind
  watch?: WatchOptions['watch']
}

let watchHost: WatchHost = {}

/** Stands in for the PC under the watch job (tests); null puts the host's own back. */
export function setWatchHost(host: WatchHost | null): void {
  watchHost = host ?? {}
}

const placeKind = (path: string): DataRootKind => (watchHost.kindOf ? watchHost.kindOf(path) : dataRootKind(path, undefined, { networkFolders: true }))

/**
 * Listening as a job (P11.27). It listens only while the place is ready on
 * this PC and on a local disk: a share's notices are unreliable, so there
 * the hourly scan and Scan now cover the gap. A change is followed by a scan
 * of the folders that changed and no other. If listening fails it stops and
 * says so once; the job looks again at its next time, and the hourly scan
 * carries on. It stops with the jobs.
 */
export function watchJob(): Job {
  return {
    name: FILES_WATCH_JOB,
    start(ctx) {
      /** What is listened to: the place as this PC remembers it, and how to stop. */
      let listening: { remembered: string; stop: () => void } | null = null
      let saidItFailed = false
      let stopped = false
      const changed = new Set<string>()
      let scanning = false

      const mayRun = (): boolean => {
        try {
          return ctx.mayRun ? ctx.mayRun(FILES_WATCH_JOB) : true
        } catch {
          return false
        }
      }
      /** Scans the folders that changed. Changes that arrive during a scan are taken by the next one. */
      const scanChanged = async (folders: readonly string[]): Promise<void> => {
        for (const folder of folders) changed.add(folder)
        if (scanning) return
        scanning = true
        try {
          while (changed.size > 0 && !stopped) {
            const only = [...changed]
            changed.clear()
            if (!mayRun()) continue
            await heldWhile(FILES_WATCH_JOB, async () => {
              logRun(ctx.log, await scanWhenReady(ctx.db, { cause: 'change', budgetMs: WATCH_TIMING.budgetMs, only }, ctx.now(), ctx.emit))
            })
          }
        } catch (err) {
          ctx.log.error(`The scan of the client folders after a change stopped on an error (${errorWord(err)}). The hourly scan carries on.`)
        } finally {
          scanning = false
        }
      }
      /** Starts or stops listening as the place stands on this PC. While listening it asks only this PC's own file, never the place. */
      const look = async (): Promise<void> => {
        const pcFolder = placePaths()?.pcFolder
        const place = practiceLocation(ctx.db)
        const mine = place ? readPcPath(pcFolder, place.id) : null
        const remembered = mine?.state === 'ok' ? mine.path : null
        if (listening && listening.remembered !== remembered) {
          listening.stop()
          listening = null
        }
        if (listening || remembered === null) return
        const found = await locationState(ctx.db, { pcFolder })
        if (found.state !== 'ready' || placeKind(found.path) === 'network' || stopped) return
        let failed = false
        const stop = watchLocation(found.path, (folders) => void scanChanged(folders), {
          watch: watchHost.watch,
          onError: (err) => {
            failed = true
            listening = null
            if (saidItFailed) return
            saidItFailed = true
            ctx.log.warn(`Listening for changes in the client folders stopped (${errorWord(err)}). The hourly scan carries on.`)
          }
        })
        if (!failed) listening = { remembered: found.path, stop }
      }
      const stopLooking = intervalJob(FILES_WATCH_JOB, WATCH_TIMING, look).start(ctx)
      return () => {
        stopped = true
        stopLooking?.()
        listening?.stop()
        listening = null
      }
    }
  }
}
