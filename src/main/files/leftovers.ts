/**
 * What the app itself left half done in a client's folder when it was
 * stopped (block 11B; 08 §5.5; docs/04_TRD.md §9.19). Owned by the files
 * domain.
 *
 * A file the app writes into a folder, or is about to take out of one, has a
 * working name for as long as that takes, which every scan passes over:
 *
 *   'Letter.pdf.0a1b2c3d.partial'         a copy being written: by an add, or
 *                                         by an unsealing
 *   '0a1b2c3d4e5f6071.partial'            a file being put back from a backup
 *   'Letter.pdf.0a1b2c3d.aside.partial'   the person's own file, put aside
 *                                         while it is sealed (asideName())
 *
 * Each ends by being given its name, being given it back, or going. When the
 * PC stops in between (a power cut, a crash) it stays, and nothing would say
 * so: a file put aside would look lost, and a copy of an unsealed document
 * would lie in the open. So a scan of every folder hands over the working
 * files it saw, and settleLeftovers() settles those that no one is working
 * on any more:
 *
 *   - a file put aside is given its name back, or the first numbered one that
 *     is free, and the scan after that finds it. If it had been recorded as
 *     sealed already it is then listed as a copy of the sealed file, as when
 *     the system won't let the plain copy go;
 *   - a copy goes: what it was a copy of is where it was.
 *
 * One is left alone until two scans at least LEFT_FOR_MS apart have both seen
 * it, so that work still going on, here or on another PC, is never touched.
 * Disks tell that by a time of their own only sometimes, so it is remembered
 * here, for as long as the app runs. Nothing but these names is ever touched,
 * and nothing is said to be wrong when a step fails: the next scan tries.
 */
import { randomBytes } from 'node:crypto'
import { lstat, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { REACH_LIMIT_MS, within } from './location'
import { freeName, moveTo, namesIn, type StepDeps } from './place'
import { foldName } from './names'

/** How long a working file must have been seen for before it is taken to be left over: far longer than any one file's work may take. */
export const LEFT_FOR_MS = 30 * 60_000

const ASIDE = /^(.+)\.[0-9a-f]{8}\.aside\.partial$/
const COPY = /^(?:.+\.[0-9a-f]{8}|[0-9a-f]{16})\.partial$/

/** The working name of a file put aside while it is sealed. */
export const asideName = (name: string): string => `${name}.${randomBytes(4).toString('hex')}.aside.partial`

/** What was settled. */
export interface LeftoversSettled {
  /** Files put aside that have their name back. */
  givenBack: number
  /** Unfinished copies taken away. */
  cleared: number
}

/** When each working file was first seen, by its path. */
let seenSince = new Map<string, number>()

/** Forgets what was seen (for tests, and as a new run of the app does). */
export function forgetLeftoversSeen(): void {
  seenSince = new Map()
}

/** Settles one: a file put aside has its name back (true), a copy is gone (false). Null for anything else, and for a file that is no longer there. */
async function settle(path: string, deps: StepDeps): Promise<boolean | null> {
  const limitMs = deps.limitMs ?? REACH_LIMIT_MS
  // The name alone doesn't say it is a file: a folder or a link of that name is nobody's work here.
  if (!(await within(limitMs, () => lstat(path))).isFile()) return null
  const own = ASIDE.exec(basename(path))?.[1]
  if (own === undefined) {
    await within(limitMs, () => (deps.steps?.unlink ?? unlink)(path))
    return false
  }
  const folder = dirname(path)
  const taken = await namesIn(folder, deps)
  for (;;) {
    const name = freeName(own, taken)
    if (await moveTo(path, join(folder, name), deps)) return true
    taken.add(foldName(name))
  }
}

/**
 * Settles the working files a scan of every client's folder passed over:
 * `paths` is all of them, by their whole paths, and `nowMs` a clock that
 * never goes back. One seen for the first time is only remembered.
 */
export async function settleLeftovers(paths: readonly string[], nowMs: number, deps: StepDeps = {}): Promise<LeftoversSettled> {
  const done: LeftoversSettled = { givenBack: 0, cleared: 0 }
  const still = new Map<string, number>()
  for (const path of paths) {
    const name = basename(path)
    if (!ASIDE.test(name) && !COPY.test(name)) continue
    const since = seenSince.get(path) ?? nowMs
    still.set(path, since)
    if (nowMs - since < LEFT_FOR_MS) continue
    try {
      const givenBack = await settle(path, deps)
      if (givenBack === null) continue
      still.delete(path)
      if (givenBack) done.givenBack++
      else done.cleared++
    } catch {
      // Held by a program, or the disk didn't answer: it is tried again at the next scan.
    }
  }
  seenSince = still
  return done
}
