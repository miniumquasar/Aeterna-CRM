/**
 * Puts files a backup holds back into the client folders (block 11B; 08
 * §5.6; docs/04_TRD.md §9.6). Owned by the files domain, which hands it to
 * the backup domain with the place (for-backups.ts).
 *
 * puttingBack(root) gives a function that puts one file back at its place:
 *   - a file already there with the same content is left as it is;
 *   - a different file already there keeps its name, and the one put back
 *     gets a number ('Return (2).pdf'). One put back that way before is
 *     found again by its content, so putting a backup back twice adds
 *     nothing;
 *   - a file its client has had sealed since the backup was made is there
 *     already, encrypted: no plain copy of it is written again;
 *   - a file of an enquiry that is no longer one (it was erased, or is a client
 *     now) is left out: what was erased must not come back this way;
 *   - nothing is ever overwritten, moved or deleted;
 *   - the folders on the way are made when they aren't there. A file or a
 *     link with a folder's name is never followed or replaced: what would
 *     go under it is refused.
 *
 * A file is written under a working name the scan passes over, given the
 * time its content last changed, made durable, and only then given its name
 * (place.ts, placeNew()), so the scan never meets half of one. A place that
 * would leave the client folders, or a name the scan would pass over (the
 * place's own marker is one), is refused. On Windows a name it can't hold,
 * given on a Mac, is put back with '_' for each character it refuses.
 *
 * It writes no record: the next scan finds the files, and a record the
 * practice's database has for one goes on being that file's.
 */
import { randomBytes } from 'node:crypto'
import { lstat, mkdir, open, readdir, realpath, unlink, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import type { PutFileBack } from '../backup/client-folders'
import { hashFile } from '../backup/crypto'
import { codeOf, REACH_LIMIT_MS, within } from './location'
import { ENQUIRIES_FOLDER, foldName } from './names'
import { freeName, isKept, placeNew, type StepDeps } from './place'
import { isPassedOver } from './walk'

export interface PutBackDeps extends StepDeps {
  /** Whether names must be ones Windows can hold; this PC's own answer unless a test says otherwise. */
  windows?: boolean
  /** Whether a client's folder, by its name, has a file of this content that is now sealed; none is, unless this says so. */
  isSealed?: (folderName: string, sha256: string) => boolean
  /** Whether an enquiry has the folder of this name under `Enquiries`; every one has, unless this says otherwise. */
  isEnquiry?: (folderName: string) => boolean
}

/** A folder of the place: its path, and what it holds, by name folded. */
interface Held {
  path: string
  names: Map<string, string[]>
}

/** A minute, and a second for each megabyte, for a write or a read of that size (as the scan allows a read). */
const timeFor = (size: number): number => 60_000 + size / 1_000

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/** A name as Windows can hold it: '_' for each character it refuses, for a dot or a space at the end, and before a name it keeps for itself. */
function forWindows(name: string): string {
  const held = Array.from(name, (ch) => (ch.charCodeAt(0) < 32 || '<>:"|?*'.includes(ch) ? '_' : ch))
    .join('')
    .replace(/[. ]$/, '_')
  return RESERVED.test(held) ? `_${held}` : held
}

/** The parts of a file's place, each in NFC, or null for a place no file of the client folders can have: '..' is among the names the scan passes over. */
function partsOf(rel: string, windows: boolean): string[] | null {
  const parts = rel.normalize('NFC').split('/')
  if (parts.some((part) => !part || /[\\\0]/.test(part))) return null
  const named = windows ? parts.map(forWindows) : parts
  return named.slice(0, -1).some(isPassedOver) || !isKept(named[named.length - 1]) ? null : named
}

/** Puts files back under `root`, this PC's path to the place, which the caller has just found ready. What the disk refuses is thrown, as the disk said it. */
export function puttingBack(root: string, deps: PutBackDeps = {}): PutFileBack {
  const limitMs = deps.limitMs ?? REACH_LIMIT_MS
  const windows = deps.windows ?? process.platform === 'win32'
  /** The folders already looked at, by their place, so that each is listed once. */
  const seen = new Map<string, Held>()

  const look = async (path: string): Promise<Held> => {
    const names = new Map<string, string[]>()
    for (const name of await within(limitMs, () => readdir(path))) names.set(foldName(name), [...(names.get(foldName(name)) ?? []), name])
    return { path, names }
  }

  /** The folder these parts lead to, made where it isn't there; null when a file or a link stands in the way. */
  const folderAt = async (parts: string[]): Promise<Held | null> => {
    const place = parts.join('/')
    const known = seen.get(place)
    if (known) return known
    let held: Held
    if (parts.length === 0) held = await look(await within(limitMs, () => realpath(root)))
    else {
      const above = await folderAt(parts.slice(0, -1))
      if (!above) return null
      const name = parts[parts.length - 1]
      const there = above.names.get(foldName(name))
      if (there) {
        // On a disk that tells two spellings apart, the one asked for; otherwise the one there is.
        const path = join(above.path, there.find((other) => other.normalize('NFC') === name) ?? there[0])
        if (!(await within(limitMs, () => lstat(path))).isDirectory()) return null
        held = await look(path)
      } else {
        const path = join(above.path, name)
        await within(limitMs, () => mkdir(path))
        above.names.set(foldName(name), [name])
        held = { path, names: new Map() }
      }
    }
    seen.set(place, held)
    return held
  }

  /** True when one of these names in a folder is a file with this content. */
  const holds = async (folder: Held, names: readonly string[], file: { size: number; sha256: string }): Promise<boolean> => {
    for (const name of names) {
      const path = join(folder.path, name)
      const stats = await within(limitMs, () => lstat(path))
      if (stats.isFile() && stats.size === file.size && (await within(timeFor(file.size), () => hashFile(path))).sha256 === file.sha256) return true
    }
    return false
  }

  return async (file, write) => {
    const parts = partsOf(file.rel, windows)
    if (!parts) return 'refused'
    if (deps.isSealed?.(parts[0], file.sha256)) return 'already'
    if (parts.length > 2 && foldName(parts[0]) === foldName(ENQUIRIES_FOLDER) && deps.isEnquiry?.(parts[1]) === false) return 'left_out'
    const folder = await folderAt(parts.slice(0, -1))
    if (!folder) return 'refused'
    const own = parts[parts.length - 1]
    // Every part is one name and every folder on the way a real one, so this lies inside the place.
    const working = join(folder.path, `${randomBytes(8).toString('hex')}.partial`)

    let written = false
    /** The names already found to be another file's. */
    const others = new Set<string>()
    try {
      for (;;) {
        const name = freeName(own, others)
        const there = folder.names.get(foldName(name))
        if (there) {
          if (await holds(folder, there, file)) return 'already'
          others.add(foldName(name))
          continue
        }
        if (!written) {
          const outcome = await within(timeFor(file.size), () => write(working))
          written = true
          if (outcome !== 'written') return outcome
          const handle = await within(limitMs, () => open(working, 'r+'))
          try {
            const changed = file.modifiedAt === null ? NaN : Date.parse(file.modifiedAt)
            // The system takes a time in seconds with a fraction: a hundredth of a millisecond more, so that it can't come out as the millisecond before.
            if (!Number.isNaN(changed)) await within(limitMs, () => utimes(working, new Date(), (changed + 0.01) / 1_000))
            await within(timeFor(file.size), () => handle.sync())
          } finally {
            await handle.close()
          }
        }
        if (await placeNew(working, join(folder.path, name), deps)) {
          written = false
          folder.names.set(foldName(name), [name])
          return others.size > 0 ? 'numbered' : 'put'
        }
        // Taken since the folder was listed, by another PC or outside the app: looked at like any other.
        folder.names.set(foldName(name), [name])
      }
    } catch (err) {
      // A working name that was already there is another's, and is left alone.
      if (codeOf(err) !== 'EEXIST') written = true
      throw err
    } finally {
      if (written) await within(limitMs, () => unlink(working)).catch(() => undefined)
    }
  }
}
