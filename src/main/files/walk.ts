/**
 * Walks one client folder (block 11B; 08 §5.2). Owned by the files domain.
 *
 * walkFolder(dir) gives each regular file under `dir`, one at a time, with
 * its place, size, modified time and operating-system ID; when it ends it
 * says what it could not look at. `dir` is a client's folder as the pass over
 * the folders found it (folders.ts): a real path inside the practice's place.
 *
 * It never leaves the folder:
 *   - It follows no symbolic link and no junction, and gives none. A link is
 *     told by lstat() and not by the listing: on Windows a listing calls every
 *     reparse point a link, and a file a server has deduplicated, or a folder
 *     that is another volume, is one of those without leading anywhere.
 *   - A Windows shortcut (`.lnk`) is passed over. A Mac alias is a small file
 *     the walk can't tell from any other without reading it, so it is given
 *     as the file it is; nothing here ever opens one (opening is P11.37).
 *
 * It passes over what is not a document (isPassedOver): a name starting with
 * a dot or with `~$`, what the system keeps in a folder, and a file still
 * being written (`.partial`, `.tmp`, `.crdownload`, `.part`, `.download`).
 *
 * A place is `relPath`: `/` between parts and every part in NFC, so that the
 * same file compares equal whichever PC listed it (a Mac may give a name in
 * NFD). `diskPath` is the same place as this disk spells it: on a disk that
 * tells the two forms apart, only that spelling opens the file. Two names in
 * one folder that are the same in NFC can't both be indexed, and neither can
 * a name that holds a backslash (05_Schema §6.7.5): the second, and the
 * backslash, are counted and left out.
 *
 * A read that fails is never taken as a file gone. A folder or a file that
 * can't be read (no permission, no answer in time, or no longer there when it
 * is looked at) goes into `unread`, and nothing at or under it was looked at:
 * the scan must not call it missing (P11.24). Only a name absent from a
 * listing that was read says a file has gone, and a drive pulled out half way
 * through gives failures, not empty listings, for everything below its root.
 * After MOST_FAILURES_IN_A_ROW the walk stops, so a share that has gone costs
 * a few waits and not one for every folder.
 *
 * It reads one thing at a time, each read within REACH_LIMIT_MS, and gives
 * way between reads: the main process has one thread (04_TRD GAP-TRD-10), and
 * the four the system keeps for file reads are shared with everything else.
 */
import type { BigIntStats } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileIdOf } from './file-id'
import { isSystemName, MARKER_FILE, REACH_LIMIT_MS, within } from './location'

/** How many levels of sub-folders are read below the folder itself. */
export const MAX_DEPTH = 12

/** The most files one walk gives. A folder that holds more is not a client's documents, and listing it whole could use up the app's memory. */
export const MOST_FILES = 250_000

/** Reads that failed one after another before the walk stops: the place has probably gone. */
export const MOST_FAILURES_IN_A_ROW = 10

/** The most places kept in `unread`; past it the walk stops. */
export const MOST_UNREAD = 1_000

/** The ending of the app's own working files. */
const UNFINISHED = '.partial'

/** Endings of a file still being written: by the app (P11.35), by a program saving, or by a browser downloading. */
const HALF_WRITTEN = [UNFINISHED, '.tmp', '.crdownload', '.part', '.download']

/** True for a name the index never holds: not a document, or not finished. Files and folders alike. */
export function isPassedOver(name: string): boolean {
  if (name === MARKER_FILE || name.startsWith('.') || name.startsWith('~$') || isSystemName(name)) return true
  const lower = name.toLowerCase()
  return HALF_WRITTEN.some((ending) => lower.endsWith(ending))
}

/** True for a Windows shortcut: a file that only points at another. */
export const isShortcut = (name: string): boolean => name.toLowerCase().endsWith('.lnk')

/** A file the walk found. */
export interface WalkedFile {
  /** Its place under the folder: `/` between parts, each part in NFC. What the index keeps and compares. */
  relPath: string
  /** The same place as this disk spells it. Differs from `relPath` only where a name on the disk is not in NFC. */
  diskPath: string
  /** In bytes. */
  size: number
  /** When its content last changed, as an instant; null for a time no instant can hold (a year outside 0000 to 9999). */
  modifiedAt: string | null
  /** '<device>:<file number>', or null where the system gives none (file-id.ts). */
  fileId: string | null
}

/** What a walk looked at, and what it could not. */
export interface WalkReport {
  /** Folders read, the folder itself among them. */
  folders: number
  /** Files given. */
  files: number
  /** Symbolic links, junctions and shortcuts passed over. */
  links: number
  /** Sub-folders not entered because they lie more than MAX_DEPTH (or `maxDepth`) levels down. */
  tooDeep: number
  /** Names that can't be indexed: one that holds a backslash, or a second name that is the same as another once both are in NFC. */
  notIndexable: number
  /** Folders and files that are there, or were when listed, and couldn't be read: by `relPath`, '' for the folder itself. Nothing at or under one was looked at. */
  unread: string[]
  /** Why the walk stopped before the end, or null when it reached it. After a stop, nothing can be said about what it didn't reach. */
  stopped: 'failures' | 'too_many' | null
}

/** What a listing gives for one name. Only a real folder may say it is one (see the header). */
export interface Listed {
  name: string
  isDirectory(): boolean
}

/** What the walk reads of a file's stat, taken with `bigint: true`. */
export type WalkStat = Pick<BigIntStats, 'dev' | 'ino' | 'size' | 'mtimeNs' | 'isFile' | 'isDirectory' | 'isSymbolicLink'>

export interface WalkOptions {
  /** How long one read may take. */
  limitMs?: number
  /** In place of MOST_FILES. */
  mostFiles?: number
  /** In place of MAX_DEPTH, for a walk that starts above a client's folder. */
  maxDepth?: number
  /** Told of each file passed over whose name ends as the app's own working files' do, by its place as the disk spells it (leftovers.ts settles those). */
  unfinished?: (diskPath: string) => void
  /** Stand-ins for the two reads, for tests of what a disk here can't be made to do. */
  readdir?: (path: string) => Promise<Listed[]>
  lstat?: (path: string) => Promise<WalkStat>
}

const FIRST_INSTANT_MS = -62_167_219_200_000n // 0000-01-01T00:00:00.000Z
const LAST_INSTANT_MS = 253_402_300_799_999n // 9999-12-31T23:59:59.999Z

/** A file's modified time as an instant, to the millisecond below it, or null when no instant can hold it. */
export function modifiedInstant(mtimeNs: bigint): string | null {
  // Division rounds toward zero, which for a time before 1970 is the millisecond above.
  const ms = mtimeNs >= 0n ? mtimeNs / 1_000_000n : -((-mtimeNs + 999_999n) / 1_000_000n)
  return ms < FIRST_INSTANT_MS || ms > LAST_INSTANT_MS ? null : new Date(Number(ms)).toISOString()
}

const byName = (a: Listed, b: Listed): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

/**
 * Gives each regular file under `dir`, in the order of their names, and at
 * the end what it looked at and what it could not (the generator's return
 * value; filesUnder() takes both). Never throws for the disk.
 */
export async function* walkFolder(dir: string, options: WalkOptions = {}): AsyncGenerator<WalkedFile, WalkReport, void> {
  const limitMs = options.limitMs ?? REACH_LIMIT_MS
  const mostFiles = options.mostFiles ?? MOST_FILES
  const maxDepth = options.maxDepth ?? MAX_DEPTH
  const list = options.readdir ?? ((path: string): Promise<Listed[]> => readdir(path, { withFileTypes: true }))
  const stat = options.lstat ?? ((path: string): Promise<WalkStat> => lstat(path, { bigint: true }))
  const report: WalkReport = { folders: 0, files: 0, links: 0, tooDeep: 0, notIndexable: 0, unread: [], stopped: null }
  let failuresInARow = 0

  const failed = (relPath: string): void => {
    report.unread.push(relPath)
    if (++failuresInARow >= MOST_FAILURES_IN_A_ROW || report.unread.length >= MOST_UNREAD) report.stopped = 'failures'
  }

  async function* inside(path: string, relPath: string, diskPath: string, depth: number): AsyncGenerator<WalkedFile, void, void> {
    let entries: Listed[]
    try {
      entries = await within(limitMs, () => list(path))
    } catch {
      failed(relPath)
      return
    }
    failuresInARow = 0
    report.folders++
    /** The names of this folder already taken, in NFC. */
    const taken = new Set<string>()
    for (const entry of [...entries].sort(byName)) {
      if (report.stopped) return
      const name = entry.name
      if (isPassedOver(name)) {
        if (name.endsWith(UNFINISHED)) options.unfinished?.(diskPath ? `${diskPath}/${name}` : name)
        continue
      }
      const nfc = name.normalize('NFC')
      if (name.includes('\\') || taken.has(nfc)) {
        report.notIndexable++
        continue
      }
      const child = { path: join(path, name), relPath: relPath ? `${relPath}/${nfc}` : nfc, diskPath: diskPath ? `${diskPath}/${name}` : name }
      // Null stands for a folder; anything else is what lstat() said of the name.
      let stats: WalkStat | null = null
      if (!entry.isDirectory()) {
        try {
          stats = await within(limitMs, () => stat(child.path))
        } catch {
          taken.add(nfc)
          failed(child.relPath)
          continue
        }
        failuresInARow = 0
        if (stats.isSymbolicLink()) {
          report.links++
          continue
        }
        if (stats.isDirectory()) stats = null
        else if (!stats.isFile()) continue
      }
      taken.add(nfc)
      if (stats === null) {
        if (depth >= maxDepth) report.tooDeep++
        else yield* inside(child.path, child.relPath, child.diskPath, depth + 1)
        continue
      }
      if (isShortcut(name)) {
        report.links++
        continue
      }
      if (report.files >= mostFiles) {
        report.stopped = 'too_many'
        return
      }
      report.files++
      yield { relPath: child.relPath, diskPath: child.diskPath, size: Number(stats.size), modifiedAt: modifiedInstant(stats.mtimeNs), fileId: fileIdOf(stats) }
    }
  }

  // The folder itself must be a real folder: a link in its place would lead the walk out.
  let top: WalkStat
  try {
    top = await within(limitMs, () => stat(dir))
  } catch {
    failed('')
    return report
  }
  if (!top.isDirectory()) {
    report.unread.push('')
    return report
  }
  yield* inside(dir, '', '', 0)
  return report
}

/** A folder's files, and the walk's report. */
export interface WalkedFolder {
  files: WalkedFile[]
  report: WalkReport
}

/** Walks `dir` to the end and gives everything it found. */
export async function filesUnder(dir: string, options: WalkOptions = {}): Promise<WalkedFolder> {
  const files: WalkedFile[] = []
  const walk = walkFolder(dir, options)
  let step = await walk.next()
  while (!step.done) {
    files.push(step.value)
    step = await walk.next()
  }
  return { files, report: step.value }
}
