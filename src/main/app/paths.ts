/**
 * Where the practice's data lives. Everything is in one folder, so a backup
 * or a move to a new PC is one folder:
 *
 *   <appData>/AETERNA CRM/        (or AETERNA_DATA_DIR, for tests and smoke runs)
 *     aeterna.db                  the encrypted database (+ -wal, -shm)
 *     database-key.json           its key; never in a backup
 *     documents/                  stored client documents
 *       .held/                    files of messages nobody has decided on, each under its number (block 11C);
 *                                 no client's code can be a folder of that name, and a backup has them as it has documents
 *     backups/                    automatic backups (unless moved to another drive)
 *     logs/                       startup.log, app.log
 *
 * The practice can keep that folder elsewhere, on another drive or a shared
 * folder (07 §15): `<appData>/AETERNA CRM/data-location.json`, the pointer,
 * names the root. It is a file, never a row in the database (the database is
 * what it points at) and never in a backup (a restore on another PC must not
 * inherit a path).
 *
 * With the `networkFolders` switch on, a network root's key is not in the
 * root: each PC keeps its own, given once from the recovery sheet (OD-26 (a),
 * 07 §58.3), in this PC's folder (pc-folder.ts), named by the root's real path:
 *
 *   <PC folder>/keys/database-key-<16 hex of SHA-256 of the root's real path>.json
 *
 * A key file already in a network root is left where it is and never read.
 * A network root's logs stay on each PC too, in `<PC folder>/logs/` (and its
 * crash reports beside them, src/main/system/crash-reports.ts), so each PC's
 * lines are its own and nothing but the practice's data is written to the
 * share (07 §15.3 item 5; P6.5a). A local root keeps `<root>/logs/`.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, posix, resolve, win32 } from 'node:path'
import { DATA_FOLDER_NAME } from '@shared/product'

/**
 * `network` for a UNC path or a mapped network drive, and, with the
 * `networkFolders` switch on, for a root on a Mac that is on another device
 * from the home folder (07 §56.5); everything else is `local`.
 */
export type DataRootKind = 'local' | 'network'

export interface DataPaths {
  root: string
  kind: DataRootKind
  database: string
  keyFile: string
  documents: string
  held: string
  backups: string
  logs: string
  startupLog: string
  appLog: string
  /**
   * This PC's folder (pcFolderFor, 07 §56.2), when the paths were built with
   * one, as start-up builds them: what this PC alone keeps lives in it, such
   * as its own path to the client-folders place (block 11B, 08 §5.1). Absent
   * when none was given.
   */
  pcFolder?: string
}

export const DATABASE_FILE = 'aeterna.db'
export const KEY_FILE = 'database-key.json'

/** The folder in the PC folder that holds a network root's database key, with the switch on (07 §58.3). */
export const PC_KEYS_FOLDER = 'keys'

/** Folders earlier builds used, which this build reports but never reads. */
export const LEGACY_DATA_FOLDERS: readonly string[] = ['Companies House CRM', 'companies-house-crm', 'COMPANIES HOUSE CRM']

/** The pointer file, in the default folder under appData whichever root it names. */
export const DATA_LOCATION_FILE = 'data-location.json'

export interface DataLocation {
  version: 1
  root: string
}

export function dataLocationFile(appDataDir: string): string {
  return join(appDataDir, DATA_FOLDER_NAME, DATA_LOCATION_FILE)
}

/** Reads a pointer's text. Throws if it is not `{ version: 1, root: <absolute path> }`. */
export function parseDataLocation(text: string, file = DATA_LOCATION_FILE): DataLocation {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(`${file} could not be read: it is not valid JSON.`)
  }
  const v = value as Partial<DataLocation> | null
  if (!v || typeof v !== 'object' || v.version !== 1) throw new Error(`${file} could not be read: it is not version 1.`)
  const root = typeof v.root === 'string' ? v.root.trim() : ''
  if (!root || !(win32.isAbsolute(root) || posix.isAbsolute(root))) throw new Error(`${file} could not be read: it does not name a full folder path.`)
  return { version: 1, root }
}

/**
 * The root the pointer names, or null when there is no pointer. A pointer
 * that can't be read stops start-up rather than open an empty practice in the
 * default folder while the real one is elsewhere.
 */
export function readDataLocation(appDataDir: string): string | null {
  const file = dataLocationFile(appDataDir)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error(`${file} could not be read: ${(err as Error).message}`)
  }
  return parseDataLocation(text, file).root
}

/** The warning logged when an installed copy finds AETERNA_DATA_DIR set. */
export const DATA_DIR_IGNORED_WARNING = 'AETERNA_DATA_DIR is set but ignored: an installed copy always uses its own data folder.'

export interface ResolveDataRootOptions {
  /** True in an installed copy (installedCopy), which ignores AETERNA_DATA_DIR; false when run from source. */
  packaged?: boolean
  /** Told when AETERNA_DATA_DIR is set but ignored. */
  warn?: (message: string) => void
}

/** The AETERNA_DATA_DIR override, honoured only in a copy run from source (tests and smoke runs). */
export function dataDirOverride(env: Record<string, string | undefined> = process.env, packaged = false): string | null {
  const override = env.AETERNA_DATA_DIR?.trim()
  if (!override || packaged) return null
  return isAbsolute(override) ? override : resolve(override)
}

/**
 * AETERNA_DATA_DIR wins in a copy run from source (tests and smoke runs); an
 * installed copy ignores it and warns. Then the pointer; then the default folder.
 */
export function resolveDataRoot(
  appDataDir: string,
  env: Record<string, string | undefined> = process.env,
  readPointer: (appDataDir: string) => string | null = readDataLocation,
  options: ResolveDataRootOptions = {}
): string {
  const packaged = options.packaged ?? false
  if (packaged && env.AETERNA_DATA_DIR?.trim()) options.warn?.(DATA_DIR_IGNORED_WARNING)
  const override = dataDirOverride(env, packaged)
  if (override) return override
  return readPointer(appDataDir) ?? join(appDataDir, DATA_FOLDER_NAME)
}

export interface RootProbe {
  platform: NodeJS.Platform
  /** True when a drive letter (`Z:`) is mapped to a network share. */
  isNetworkDrive: (drive: string) => boolean
  /**
   * The id of the device a path is on (`stat`'s `dev`), or null when nothing
   * is there; throws when it can't be read. Asked only on a Mac with the
   * `networkFolders` switch on, never on Windows or Linux; on a Mac a probe
   * without it counts as one whose devices can't be read.
   */
  deviceOf?: (path: string) => number | null
  /**
   * The real path, links resolved (on Windows a mapped drive's is the share's
   * UNC path), or null when nothing is there; throws only on a fault. Asked
   * only for a network root with the `networkFolders` switch on, to name its
   * database key in the PC folder; a probe without it names the key by the
   * root as given.
   */
  realPath?: (path: string) => string | null
}

/** On Windows the real path of a mapped drive's root is the share's UNC path. */
function driveIsMappedToShare(drive: string): boolean {
  try {
    return isUncPath(realpathSync.native(`${drive}\\`))
  } catch {
    return false
  }
}

/** The device a path is on, or null when nothing is there (it, or a part of it, is missing). */
function deviceOfPath(path: string): number | null {
  try {
    return statSync(path).dev
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw err
  }
}

/** The real path, or null when nothing is there (it, or a part of it, is missing). */
function realPathOf(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw err
  }
}

const hostProbe: RootProbe = { platform: process.platform, isNetworkDrive: driveIsMappedToShare, deviceOf: deviceOfPath, realPath: realPathOf }

/** `\\server\share\…`, `//server/share/…` or `\\?\UNC\server\share\…`; not `\\?\C:\` or a `\\.\` device. */
export function isUncPath(path: string): boolean {
  if (/^[\\/]{2}\?[\\/]UNC[\\/]/i.test(path)) return true
  return /^[\\/]{2}[^\\/?.]/.test(path)
}

/** The source-only override (07 §57.2) that makes a data root count as a network folder, for tests and smoke runs. */
export const ROOT_KIND_OVERRIDE = 'AETERNA_ROOT_KIND'

/** The warning logged when an installed copy finds AETERNA_ROOT_KIND set. */
export const ROOT_KIND_IGNORED_WARNING = 'AETERNA_ROOT_KIND is set but ignored: an installed copy always works out the kind of its data folder for itself.'

export interface RootKindOptions {
  /**
   * The `networkFolders` switch (`SEVERAL_PCS.networkFolders`). Off, the
   * default, the kind is today's and nothing new is read or asked.
   */
  networkFolders?: boolean
  /**
   * Where AETERNA_ROOT_KIND is read, with the switch on. None by default:
   * pass it only for the data root, never for the PC folder.
   */
  env?: Readonly<Record<string, string | undefined>>
  /** True in an installed copy (installedCopy), which ignores AETERNA_ROOT_KIND; false when run from source. */
  packaged?: boolean
  /** Told when AETERNA_ROOT_KIND is set but ignored. */
  warn?: (message: string) => void
}

/** True when AETERNA_ROOT_KIND is `network` in a copy run from source; an installed copy ignores it and warns. */
function forcedToNetwork(options: RootKindOptions): boolean {
  const value = options.env?.[ROOT_KIND_OVERRIDE]?.trim()
  if (!value) return false
  if (options.packaged) {
    options.warn?.(ROOT_KIND_IGNORED_WARNING)
    return false
  }
  if (value === 'network') return true
  options.warn?.(`${ROOT_KIND_OVERRIDE} is "${value}", which is not network, so it is ignored.`)
  return false
}

/**
 * On a Mac (07 §56.5): true when the deepest part of `root` that exists is on
 * another device from the home folder, or a device can't be read. Node's
 * `statfs` doesn't name a Mac's file-system type, so devices are compared
 * rather than `mount` parsed; a local external disk counts too, which costs
 * it only speed.
 */
function onAnotherDevice(root: string, probe: RootProbe): boolean {
  const deviceOf = probe.deviceOf
  if (!deviceOf) return true
  try {
    const home = deviceOf(homedir())
    if (home === null) return true
    for (let path = root; ; path = posix.dirname(path)) {
      const device = deviceOf(path)
      if (device !== null) return device !== home
      if (posix.dirname(path) === path) return true
    }
  } catch {
    return true
  }
}

/**
 * The root's kind. With `networkFolders` off (the default) it is today's: a
 * UNC path or a mapped network drive is `network`, everything else `local`.
 * With it on, AETERNA_ROOT_KIND=network forces `network` in a copy run from
 * source, and on a Mac a root on another device from the home folder is
 * `network`; Windows and Linux are as before, and the Windows probe is asked
 * nothing new.
 */
export function dataRootKind(root: string, probe: RootProbe = hostProbe, options: RootKindOptions = {}): DataRootKind {
  const networkFolders = options.networkFolders ?? false
  if (networkFolders && forcedToNetwork(options)) return 'network'
  if (isUncPath(root)) return 'network'
  if (networkFolders && probe.platform === 'darwin') return onAnotherDevice(root, probe) ? 'network' : 'local'
  if (probe.platform !== 'win32') return 'local'
  const drive = /^(?:[\\/]{2}\?[\\/])?([a-z]):/i.exec(root)?.[1]
  return drive && probe.isNetworkDrive(`${drive.toUpperCase()}:`) ? 'network' : 'local'
}

/** Normalised, without a trailing separator, and on Windows without a long path's `\\?\` or `\\?\UNC\` prefix. */
function cleanPath(path: string, windows: boolean): string {
  const p = windows ? win32 : posix
  const n = p.normalize(path)
  const bare = windows ? n.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\([a-z]:)/i, '$1') : n
  return bare.length > p.parse(bare).root.length ? bare.replace(/[\\/]+$/, '') : bare
}

/**
 * The root's real path: the real path of its deepest part that exists, with
 * the parts not there yet put back, so a root not made yet is named as it
 * will be once it is. Without the probe's `realPath`, the root as given. A
 * fault reading a real path is thrown: start-up stops rather than name the
 * key by a guess.
 */
function realRoot(root: string, probe: RootProbe): string {
  const windows = probe.platform === 'win32'
  const p = windows ? win32 : posix
  const given = cleanPath(root, windows)
  const realPath = probe.realPath
  if (!realPath) return given
  const missing: string[] = []
  let current = given
  for (;;) {
    const found = realPath(current)
    if (found !== null) return cleanPath(p.join(found, ...missing.reverse()), windows)
    const parent = p.dirname(current)
    if (parent === current) return given
    missing.push(p.basename(current))
    current = parent
  }
}

/**
 * 16 hex characters of the SHA-256 of the root's real path, case-folded on
 * Windows, so a mapped drive and its share's UNC path, in any case, name the
 * same key (07 §58.3).
 */
export function dataRootDigest(root: string, probe: RootProbe = hostProbe): string {
  const real = realRoot(root, probe)
  const folded = probe.platform === 'win32' ? real.toLowerCase() : real
  return createHash('sha256').update(folded, 'utf8').digest('hex').slice(0, 16)
}

export interface DataPathsOptions extends RootKindOptions {
  /**
   * This PC's folder (pcFolderFor, 07 §56.2). With `networkFolders` on, a
   * network root's database key is kept in it, and it must be given.
   */
  pcFolder?: string
}

/**
 * The data folder's paths. The kind is `dataRootKind`'s, with the same
 * options. With `networkFolders` on, a `network` root's key file is
 * `<pcFolder>/keys/database-key-<dataRootDigest>.json` and its logs are in
 * `<pcFolder>/logs`; otherwise, and for every local root, they are
 * `<root>/database-key.json` and `<root>/logs`, as before. The PC folder
 * given is handed on as `pcFolder`, whatever the root's kind and the switch.
 */
export function dataPathsFor(root: string, probe: RootProbe = hostProbe, options: DataPathsOptions = {}): DataPaths {
  const kind = dataRootKind(root, probe, options)
  const onThisPc = kind === 'network' && options.networkFolders === true
  const logs = onThisPc ? join(givenPcFolder(options.pcFolder), 'logs') : join(root, 'logs')
  return {
    root,
    kind,
    database: join(root, DATABASE_FILE),
    keyFile: onThisPc ? networkKeyFile(root, probe, options.pcFolder) : join(root, KEY_FILE),
    documents: join(root, 'documents'),
    held: join(root, 'documents', '.held'),
    backups: join(root, 'backups'),
    logs,
    startupLog: join(logs, 'startup.log'),
    appLog: join(logs, 'app.log'),
    ...(options.pcFolder?.trim() ? { pcFolder: options.pcFolder } : {})
  }
}

/** The PC folder a network root's key and logs are kept in, with the switch on; it must be given. */
function givenPcFolder(pcFolder: string | undefined): string {
  if (!pcFolder?.trim()) throw new Error('A network folder’s database key and logs are kept in this PC’s folder, and no PC folder was given.')
  return pcFolder
}

/** A network root's key file in the PC folder (07 §58.3). */
function networkKeyFile(root: string, probe: RootProbe, pcFolder: string | undefined): string {
  return join(givenPcFolder(pcFolder), PC_KEYS_FOLDER, `database-key-${dataRootDigest(root, probe)}.json`)
}

/** Makes the data folders, the logs' folder and the folder the key file is in: in the root, or for a network root with the switch on, the PC folder's `logs` and `keys`. */
export function ensureDataFolders(paths: DataPaths): void {
  for (const dir of [paths.root, paths.documents, paths.backups, paths.logs, dirname(paths.keyFile)]) mkdirSync(dir, { recursive: true })
}

/** Folders left by earlier builds that still hold files, beside the current data folder. */
export function findLegacyData(appDataDir: string, currentRoot: string): string[] {
  return LEGACY_DATA_FOLDERS.map((name) => join(appDataDir, name)).filter((dir) => {
    if (resolve(dir) === resolve(currentRoot) || !existsSync(dir)) return false
    try {
      return readdirSync(dir).length > 0
    } catch {
      return false
    }
  })
}

let current: DataPaths | null = null

export function setDataPaths(paths: DataPaths): void {
  current = paths
}

/** The data folder's paths. Throws before start-up step 2 has set them. */
export function dataPaths(): DataPaths {
  if (!current) throw new Error('The data folder has not been set up yet (start-up step 2).')
  return current
}
