/**
 * The client-folders place, and this PC's own path to it (block 11B; 08 §5.1;
 * docs/04_TRD.md §9.19).
 *
 * The practice chooses one place for its client folders: a folder on a PC, an
 * external drive or a network share. Three things record it, and the database
 * never holds a path:
 *
 *   the setting `files` / `location`   { id, chosenAt, chosenBy }: that a place
 *                                      has been chosen, and a random id for it
 *   the marker at the place's root     `.aeterna-client-folders.json`,
 *                                      { version: 1, id }: the same id, and
 *                                      nothing else about the practice
 *   this PC's file, in this PC's       `client-folders.json`,
 *   folder (07 §56.2)                  { version: 1, locations: { <id>: <path> } }:
 *                                      this PC's own path to the place
 *
 * So a share can have a different drive letter on each PC, a backup restored
 * on another PC knows a place exists without knowing where, and a PC pointed
 * at the wrong folder is told so: the folder's marker has to carry the
 * practice's id.
 *
 * `locationState()` answers, for this PC:
 *
 *   unset        no place has been chosen
 *   unconnected  one has, but this PC has no path to it
 *   unreachable  this PC's path can't be read: an unplugged drive, a share
 *                that is down, a folder that has gone
 *   mismatch     a folder is there, but its marker is missing, damaged, from a
 *                newer version, or another practice's
 *   ready        the folder is there and its marker is the practice's
 *
 * Only `ready` lets anything read or write a client folder, so a drive that
 * is unplugged never marks a file missing (P11.24).
 *
 * The place can be on a share, where a read may wait a long time, so the
 * reads here are asynchronous and give up after REACH_LIMIT_MS. Both files
 * are written whole or not at all (src/main/system/atomic-write.ts). A file
 * written by a newer version is refused, never rewritten. A path goes to this
 * PC's file and to the people who may see it, and never to the database, the
 * audit log or the app's log.
 *
 * Owned by the files domain. What may be a place is checkLocation(), at the
 * end of this file; choosing and connecting are P11.14 and P11.15.
 */
import { randomBytes } from 'node:crypto'
import { constants, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { access, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { DataPaths } from '../app/paths'
import { syncFolderOf, type SyncProbe, type SyncProgram } from '../app/sync-folders'
import type { Db } from '../db/connection'
import { getSetting, setSetting } from '../db/settings'
import { conflict } from '../ipc/errors'
import { renameWithRetry, writeFileAtomic } from '../system/atomic-write'

/** The setting that says a place has been chosen. */
export const LOCATION_SETTING = { group: 'files', key: 'location' } as const

/** The marker's name at the place's root. The scan passes over it (P11.21). */
export const MARKER_FILE = '.aeterna-client-folders.json'

/** This PC's file, in this PC's folder. */
export const PC_LOCATIONS_FILE = 'client-folders.json'

/** The version of both files this build reads and writes. */
const FILE_VERSION = 1

/** How long a read of the place may take before it counts as unreachable. */
export const REACH_LIMIT_MS = 5_000

/** A marker is a few dozen bytes; anything much larger is not one. */
const MARKER_MAX_BYTES = 4_096

const ID_PATTERN = /^[0-9a-f]{32}$/
const isId = (value: unknown): value is string => typeof value === 'string' && ID_PATTERN.test(value)

// ── The practice's place ────────────────────────────────────────────────────

/** What the database records: that a place has been chosen, when, by whom, and its id. Never a path. */
export interface PracticeLocation {
  id: string
  chosenAt: string
  chosenBy: number | null
}

/** A new random id for a place: 16 bytes in hex. */
export function newLocationId(): string {
  return randomBytes(16).toString('hex')
}

/** The place the practice has chosen, or null when it has chosen none (or the setting is not one this build wrote). */
export function practiceLocation(db: Db): PracticeLocation | null {
  const value = getSetting<Partial<PracticeLocation>>(db, LOCATION_SETTING.group, LOCATION_SETTING.key)
  if (!value || typeof value !== 'object' || !isId(value.id)) return null
  return {
    id: value.id,
    chosenAt: typeof value.chosenAt === 'string' ? value.chosenAt : '',
    chosenBy: typeof value.chosenBy === 'number' ? value.chosenBy : null
  }
}

/** Records that a place has been chosen. The caller audits it (P11.14); no path is given or kept. */
export function recordPracticeLocation(db: Db, id: string, chosenBy: number | null, now: Date): PracticeLocation {
  if (!isId(id)) throw new Error('A client-folders place needs an id of 32 hex characters.')
  const location: PracticeLocation = { id, chosenAt: now.toISOString(), chosenBy }
  setSetting(db, LOCATION_SETTING.group, LOCATION_SETTING.key, location, chosenBy)
  return location
}

// ── The marker in the place ─────────────────────────────────────────────────

export type MarkerRead =
  /** A marker this build understands, with the id it carries. */
  | { state: 'ok'; id: string }
  /** The folder is there and holds no marker. */
  | { state: 'missing' }
  /** Something is there under the marker's name that is not a marker. */
  | { state: 'damaged' }
  /** A marker a newer version wrote. */
  | { state: 'newer' }
  /** The folder, or the marker, can't be read: not there, no permission, or no answer in time. */
  | { state: 'unreachable' }

export function markerFile(folder: string): string {
  return join(folder, MARKER_FILE)
}

/** Rejects after `ms`, so a share that doesn't answer can't hold the app up. */
export function within<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const limit = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      limit.abort()
      reject(Object.assign(new Error('The folder didn’t answer in time.'), { code: 'ETIMEDOUT' }))
    }, ms)
  })
  return Promise.race([work(limit.signal), late]).finally(() => clearTimeout(timer))
}

/** The system's own code for what went wrong ('ENOENT', 'EACCES'), or nothing. */
export const codeOf = (err: unknown): string => String((err as NodeJS.ErrnoException | null)?.code ?? '')

/** Reads the marker at a folder's root. Never throws. */
export async function readMarker(folder: string, limitMs = REACH_LIMIT_MS): Promise<MarkerRead> {
  try {
    const place = await within(limitMs, () => stat(folder))
    if (!place.isDirectory()) return { state: 'unreachable' }
  } catch {
    return { state: 'unreachable' }
  }
  let text: string
  try {
    const file = markerFile(folder)
    const found = await within(limitMs, () => stat(file))
    if (!found.isFile() || found.size > MARKER_MAX_BYTES) return { state: 'damaged' }
    text = await within(limitMs, (signal) => readFile(file, { encoding: 'utf8', signal }))
  } catch (err) {
    return codeOf(err) === 'ENOENT' ? { state: 'missing' } : { state: 'unreachable' }
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { state: 'damaged' }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { state: 'damaged' }
  const { version, id } = value as { version?: unknown; id?: unknown }
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return { state: 'damaged' }
  if (version > FILE_VERSION) return { state: 'newer' }
  return isId(id) ? { state: 'ok', id } : { state: 'damaged' }
}

/**
 * Writes the marker at a folder's root: `{ version: 1, id }` and nothing else
 * about the practice. Readable by every account that reaches the folder, since
 * each PC reads it under its own. A marker a newer version wrote is refused.
 */
export async function writeMarker(folder: string, id: string): Promise<void> {
  if (!isId(id)) throw new Error('A client-folders place needs an id of 32 hex characters.')
  const there = await readMarker(folder)
  if (there.state === 'newer') throw conflict('This folder was set up by a newer version of AETERNA CRM. Update this PC, then try again.')
  if (there.state === 'unreachable') throw conflict('That folder can’t be reached just now. Check the drive or the network, then try again.')
  writeFileAtomic(markerFile(folder), `${JSON.stringify({ version: FILE_VERSION, id }, null, 2)}\n`, { mode: 0o644 })
}

// ── This PC's path ──────────────────────────────────────────────────────────

interface PcLocations {
  version: number
  locations: Record<string, string>
}

export type PcPathRead =
  | { state: 'ok'; path: string }
  /** This PC has no path for that place (or no folder of its own to keep one in). */
  | { state: 'none' }
  /** This PC's file was written by a newer version. */
  | { state: 'newer' }

export function pcLocationsFile(pcFolder: string): string {
  return join(pcFolder, PC_LOCATIONS_FILE)
}

/** This PC's file as it stands: its paths by place, `newer` for a newer version's, or `damaged` for one that isn't this file. */
function readPcLocations(pcFolder: string): PcLocations | 'none' | 'newer' | 'damaged' {
  const file = pcLocationsFile(pcFolder)
  if (!existsSync(file)) return 'none'
  let value: unknown
  try {
    value = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return 'damaged'
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'damaged'
  const { version, locations } = value as { version?: unknown; locations?: unknown }
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return 'damaged'
  if (version > FILE_VERSION) return 'newer'
  if (!locations || typeof locations !== 'object' || Array.isArray(locations)) return 'damaged'
  const kept: Record<string, string> = {}
  for (const [id, path] of Object.entries(locations)) if (isId(id) && typeof path === 'string' && path.trim()) kept[id] = path
  return { version, locations: kept }
}

/** This PC's own path to the place with that id. */
export function readPcPath(pcFolder: string | undefined, id: string): PcPathRead {
  if (!pcFolder) return { state: 'none' }
  const file = readPcLocations(pcFolder)
  if (file === 'newer') return { state: 'newer' }
  if (file === 'none' || file === 'damaged') return { state: 'none' }
  const path = file.locations[id]
  return path ? { state: 'ok', path } : { state: 'none' }
}

/**
 * Records this PC's own path to the place with that id, keeping its paths to
 * other practices' places. A file a newer version wrote is refused and left as
 * it is; one that isn't this file at all is set aside, never deleted.
 */
export function writePcPath(pcFolder: string | undefined, id: string, path: string, now: Date = new Date()): void {
  if (!pcFolder) throw conflict('This PC has no folder of its own to remember the place in, so it can’t be connected.')
  if (!isId(id) || !path.trim()) throw new Error('This PC’s path needs the place’s id and a folder.')
  const file = pcLocationsFile(pcFolder)
  const current = readPcLocations(pcFolder)
  if (current === 'newer') throw conflict('This PC’s note of where the client folders are was written by a newer version of AETERNA CRM. Update this PC, then try again.')
  if (current === 'damaged') renameWithRetry(file, `${file}.set-aside-${now.toISOString().replace(/[:.]/g, '-')}`)
  const locations = current === 'none' || current === 'damaged' ? {} : current.locations
  mkdirSync(pcFolder, { recursive: true })
  writeFileAtomic(file, `${JSON.stringify({ version: FILE_VERSION, locations: { ...locations, [id]: path } }, null, 2)}\n`)
}

// ── Where things stand on this PC ───────────────────────────────────────────

/** Why a folder that is there is not the practice's place. */
export type MismatchReason = 'no_marker' | 'damaged_marker' | 'newer_marker' | 'other_practice'

export type LocationState =
  | { state: 'unset' }
  /** `newerFile`: this PC's file was written by a newer version, so its path can't be read. */
  | { state: 'unconnected'; id: string; newerFile: boolean }
  | { state: 'unreachable'; id: string; path: string }
  | { state: 'mismatch'; id: string; path: string; reason: MismatchReason }
  | { state: 'ready'; id: string; path: string }

/** Where the client-folders place stands on this PC. Reads only; never throws. */
export async function locationState(db: Db, paths: Pick<DataPaths, 'pcFolder'>, limitMs = REACH_LIMIT_MS): Promise<LocationState> {
  const practice = practiceLocation(db)
  if (!practice) return { state: 'unset' }
  const { id } = practice
  const mine = readPcPath(paths.pcFolder, id)
  if (mine.state !== 'ok') return { state: 'unconnected', id, newerFile: mine.state === 'newer' }
  const { path } = mine
  const marker = await readMarker(path, limitMs)
  switch (marker.state) {
    case 'unreachable':
      return { state: 'unreachable', id, path }
    case 'missing':
      return { state: 'mismatch', id, path, reason: 'no_marker' }
    case 'damaged':
      return { state: 'mismatch', id, path, reason: 'damaged_marker' }
    case 'newer':
      return { state: 'mismatch', id, path, reason: 'newer_marker' }
    case 'ok':
      return marker.id === id ? { state: 'ready', id, path } : { state: 'mismatch', id, path, reason: 'other_practice' }
  }
}

// ── What may be the place ───────────────────────────────────────────────────

/** Why a folder can't be the client-folders place. */
export type LocationRefusal =
  | 'not_there'
  | 'not_a_folder'
  | 'unreachable'
  | 'data_folder'
  | 'pc_folder'
  | 'sync_folder'
  | 'read_only'
  | 'newer_version'
  | 'other_practice'
  | 'not_empty'

export type LocationCheck =
  /** `marker`: `ours` when the folder already carries the practice's marker; `empty`: nothing in it but what the system keeps there. */
  | { ok: true; path: string; marker: 'ours' | 'none'; empty: boolean }
  /** `message` is the sentence for the screen; `program` names the sync program for `sync_folder`. */
  | { ok: false; reason: LocationRefusal; message: string; program?: SyncProgram }

export interface LocationCheckOptions {
  /** The id of the place the practice has chosen, when it has chosen one. */
  practiceId?: string | null
  /** The person has confirmed that what the folder holds is the practice's own client folders. */
  confirmedOwn?: boolean
  /** What the sync-folder check asks of the PC; the host's own by default. */
  syncProbe?: SyncProbe
  /** Resolves when this account may write into the folder, and rejects when it may not; the system's own answer by default. */
  writable?: (folder: string) => Promise<void>
  limitMs?: number
}

/** What the operating system keeps in a folder or at a drive's root: it doesn't make a folder "not empty". */
const SYSTEM_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '$recycle.bin', 'system volume information', '.spotlight-v100', '.trashes', '.fseventsd', '.temporaryitems'])

/** True for a name the operating system keeps there itself, whatever its case: never a client's folder or file. */
export const isSystemName = (name: string): boolean => SYSTEM_NAMES.has(name.toLowerCase())

const REFUSALS: Record<Exclude<LocationRefusal, 'sync_folder'>, string> = {
  not_there: 'That folder isn’t there any more. Choose it again.',
  not_a_folder: 'That isn’t a folder. Choose a folder.',
  unreachable: 'That folder can’t be reached just now. Check the drive or the network, then try again.',
  data_folder: 'Client folders can’t be kept inside AETERNA CRM’s own data folder, or in a folder that holds it. Choose a folder of their own.',
  pc_folder: 'Client folders can’t be kept in the folder AETERNA CRM keeps for this PC, or in a folder that holds it. Choose a folder of their own.',
  read_only: 'AETERNA CRM can’t save into that folder. Choose one this Windows or Mac account can change.',
  newer_version: 'That folder was set up by a newer version of AETERNA CRM. Update this PC, then try again.',
  other_practice: 'That folder already holds another practice’s client folders. Choose a different folder.',
  not_empty: 'That folder already has things in it. Choose an empty folder, or confirm that what it holds is this practice’s own client folders.'
}

const refuse = (reason: Exclude<LocationRefusal, 'sync_folder'>): LocationCheck => ({ ok: false, reason, message: REFUSALS[reason] })

/** True when the two folders are the same, or one lies inside the other. Case is ignored where the system ignores it. */
function overlap(a: string, b: string): boolean {
  const fold = (path: string): string => (process.platform === 'win32' || process.platform === 'darwin' ? path.toLowerCase() : path)
  const inside = (outer: string, inner: string): boolean => {
    const rel = relative(fold(outer), fold(inner))
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  }
  return inside(a, b) || inside(b, a)
}

/** A folder by its real path, links resolved; as given when nothing is there to resolve. */
async function realOrGiven(path: string, limitMs: number): Promise<string> {
  try {
    return await within(limitMs, () => realpath(path))
  } catch {
    return resolve(path)
  }
}

/**
 * Whether a folder may be the client-folders place (08 §5.1, §5.6;
 * docs/04_TRD.md §9.19). The folders hold plain files, so where they are is
 * their protection, and some places can never be right. The folder is taken
 * by its real path and refused, in this order, when it:
 *
 *   1. isn't there, isn't a folder, or doesn't answer in time;
 *   2. is the app's data folder, lies inside it, or holds it: a restore would
 *      write over the files, and a scan would read the app's own data;
 *   3. is this PC's folder, lies inside it, or holds it;
 *   4. is kept by a sync program (OneDrive, iCloud Drive, Dropbox, Google
 *      Drive, Box: syncFolderOf, the data folder's own guard, 07 §40.3),
 *      which would copy client files off the PC;
 *   5. can't be written to by this account;
 *   6. carries a marker from a newer version, or another practice's marker;
 *   7. has things in it and no marker of this practice, unless the person has
 *      confirmed they are the practice's own client folders.
 *
 * A folder on this PC, an external drive and a network share are all allowed.
 * It looks and writes nothing; each refusal has its own sentence for the
 * screen. It never throws.
 */
export async function checkLocation(folder: string, paths: Pick<DataPaths, 'root' | 'pcFolder'>, options: LocationCheckOptions = {}): Promise<LocationCheck> {
  const limitMs = options.limitMs ?? REACH_LIMIT_MS
  let path: string
  try {
    path = await within(limitMs, () => realpath(folder))
    const found = await within(limitMs, () => stat(path))
    if (!found.isDirectory()) return refuse('not_a_folder')
  } catch (err) {
    return refuse(codeOf(err) === 'ENOENT' ? 'not_there' : codeOf(err) === 'ENOTDIR' ? 'not_a_folder' : 'unreachable')
  }

  if (overlap(path, await realOrGiven(paths.root, limitMs))) return refuse('data_folder')
  if (paths.pcFolder && overlap(path, await realOrGiven(paths.pcFolder, limitMs))) return refuse('pc_folder')

  const sync = syncFolderOf(path, options.syncProbe, { deep: true })
  if (sync.recognised) {
    return {
      ok: false,
      reason: 'sync_folder',
      program: sync.program,
      message: `That folder is kept by ${sync.program}, which copies what it holds to the internet. Client folders stay on the practice’s own PCs and drives: choose a folder on this PC, an external drive or a network share.`
    }
  }

  try {
    const writable = options.writable ?? ((folder: string): Promise<void> => access(folder, constants.W_OK))
    await within(limitMs, () => writable(path))
  } catch (err) {
    return refuse(codeOf(err) === 'ETIMEDOUT' ? 'unreachable' : 'read_only')
  }

  const marker = await readMarker(path, limitMs)
  if (marker.state === 'unreachable') return refuse('unreachable')
  if (marker.state === 'newer') return refuse('newer_version')
  if (marker.state === 'ok' && marker.id !== options.practiceId) return refuse('other_practice')

  let names: string[]
  try {
    names = await within(limitMs, () => readdir(path))
  } catch {
    return refuse('unreachable')
  }
  const empty = names.every((name) => name === MARKER_FILE || isSystemName(name))
  if (marker.state === 'ok') return { ok: true, path, marker: 'ours', empty }
  if (!empty && options.confirmedOwn !== true) return refuse('not_empty')
  return { ok: true, path, marker: 'none', empty }
}
