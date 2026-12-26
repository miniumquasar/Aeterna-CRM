/**
 * Listens for changes in the client folders between scans (block 11B;
 * 08 §5.2). Owned by the files domain.
 *
 * watchLocation(root, onChange) watches the place with what Node provides
 * (`fs.watch`, recursive), so the index adds no package. It says which
 * top-level folders changed, by the names the place has for them, and the
 * scan of those folders decides what the change was (scan.ts, `only`): a
 * notice says only that something happened, and is never trusted for more.
 *
 * It waits for the changes to stop. A copy of many files, or a program saving
 * a file in several steps, is a run of notices; the folders are told once
 * the place has been quiet for two seconds, and at the latest after a minute
 * of changes without a pause. One folder is told at most once in ten
 * seconds; a change that comes sooner waits for the rest of them.
 *
 * A notice for a name the walk passes over (walk.ts: a program's lock file,
 * a half-written download, what the system keeps in a folder) is not a
 * change, and neither is one that names nothing.
 *
 * Notices are unreliable on a network share, so nothing is watched there
 * (the job decides, ipc/files.ts); the hourly scan and Scan now cover it. If
 * the watch fails it stops and says so once, and the hourly scan carries on.
 */
import { watch as systemWatch, type FSWatcher } from 'node:fs'
import { foldName } from './names'
import { isPassedOver } from './walk'

/** The place must have been quiet this long before its changes are told. */
export const QUIET_MS = 2_000

/** One folder is told at most once in this long. */
export const FOLDER_EVERY_MS = 10_000

/** Changes that never pause are told after this long all the same. */
export const MOST_WAIT_MS = 60_000

export interface WatchOptions {
  quietMs?: number
  folderEveryMs?: number
  mostWaitMs?: number
  /** Told once, when the watch could not start or failed; it has stopped by then. */
  onError?: (err: unknown) => void
  /** Stands in for the system's watch (tests). */
  watch?: (root: string, options: { recursive: true }, listener: (event: string, filename: string | Buffer | null) => void) => Pick<FSWatcher, 'on' | 'close'>
  /** A clock that never goes back, in milliseconds. */
  monotonicMs?: () => number
}

/**
 * Starts watching `root`. `onChange` is given the top-level folders that
 * changed since it was last called. Returns the function that stops it.
 */
export function watchLocation(root: string, onChange: (folders: string[]) => void, options: WatchOptions = {}): () => void {
  const quietMs = options.quietMs ?? QUIET_MS
  const folderEveryMs = options.folderEveryMs ?? FOLDER_EVERY_MS
  const mostWaitMs = options.mostWaitMs ?? MOST_WAIT_MS
  const clock = options.monotonicMs ?? ((): number => performance.now())
  const watch = options.watch ?? ((path, how, listener) => systemWatch(path, how, listener))

  /** The folders that changed and have not been told yet: by name as names are compared, with the name the place has. */
  const changed = new Map<string, string>()
  /** When each folder was last told. */
  const told = new Map<string, number>()
  let quiet: ReturnType<typeof setTimeout> | null = null
  let atLatest: ReturnType<typeof setTimeout> | null = null
  let watcher: Pick<FSWatcher, 'on' | 'close'> | null = null
  let stopped = false

  const clearTimers = (): void => {
    if (quiet) clearTimeout(quiet)
    if (atLatest) clearTimeout(atLatest)
    quiet = null
    atLatest = null
  }
  const wait = (ms: number): ReturnType<typeof setTimeout> => {
    const timer = setTimeout(tell, ms)
    timer.unref?.()
    return timer
  }
  function tell(): void {
    clearTimers()
    const now = clock()
    for (const [key, at] of told) if (now - at >= folderEveryMs) told.delete(key)
    const due: string[] = []
    let soonest = Infinity
    for (const [key, name] of changed) {
      const last = told.get(key)
      if (last !== undefined) {
        // Told less than ten seconds ago: it waits for the rest of them.
        soonest = Math.min(soonest, last + folderEveryMs - now)
        continue
      }
      due.push(name)
      changed.delete(key)
      told.set(key, now)
    }
    if (changed.size > 0) quiet = wait(Math.max(soonest, 1))
    if (due.length > 0) onChange(due)
  }
  const stop = (): void => {
    stopped = true
    clearTimers()
    changed.clear()
    told.clear()
    try {
      watcher?.close()
    } catch {
      // A watch that has already failed may refuse to close; there is nothing left to stop.
    }
    watcher = null
  }
  const failed = (err: unknown): void => {
    if (stopped) return
    stop()
    options.onError?.(err)
  }

  try {
    watcher = watch(root, { recursive: true }, (_event, filename) => {
      if (stopped || filename === null) return
      const parts = String(filename).split(/[\\/]+/).filter(Boolean)
      if (parts.length === 0 || parts.some(isPassedOver)) return
      changed.set(foldName(parts[0]), parts[0])
      if (quiet) clearTimeout(quiet)
      quiet = wait(quietMs)
      atLatest ??= wait(mostWaitMs)
    })
    watcher.on('error', failed)
  } catch (err) {
    failed(err)
  }
  return stop
}
