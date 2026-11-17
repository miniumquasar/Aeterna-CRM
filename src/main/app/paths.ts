/**
 * Where the practice's data lives. Everything is in one folder, so a backup
 * or a move to a new PC is one folder:
 *
 *   <appData>/AETERNA CRM/        (or AETERNA_DATA_DIR, for tests and smoke runs)
 *     aeterna.db                  the encrypted database (+ -wal, -shm)
 *     database-key.json           its key; never in a backup
 *     documents/                  stored client documents
 *     backups/                    automatic backups (unless moved to another drive)
 *     logs/                       startup.log, app.log
 *
 * The practice can keep that folder elsewhere, on another drive or a shared
 * folder (07 §15): `<appData>/AETERNA CRM/data-location.json`, the pointer,
 * names the root. It is a file, never a row in the database (the database is
 * what it points at) and never in a backup (a restore on another PC must not
 * inherit a path).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, posix, resolve, win32 } from 'node:path'
import { DATA_FOLDER_NAME } from '@shared/product'

/** `network` for a UNC path or a mapped network drive; everything else is `local`. */
export type DataRootKind = 'local' | 'network'

export interface DataPaths {
  root: string
  kind: DataRootKind
  database: string
  keyFile: string
  documents: string
  backups: string
  logs: string
  startupLog: string
  appLog: string
}

export const DATABASE_FILE = 'aeterna.db'
export const KEY_FILE = 'database-key.json'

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
}

/** On Windows the real path of a mapped drive's root is the share's UNC path. */
function driveIsMappedToShare(drive: string): boolean {
  try {
    return isUncPath(realpathSync.native(`${drive}\\`))
  } catch {
    return false
  }
}

const hostProbe: RootProbe = { platform: process.platform, isNetworkDrive: driveIsMappedToShare }

/** `\\server\share\…`, `//server/share/…` or `\\?\UNC\server\share\…`; not `\\?\C:\` or a `\\.\` device. */
export function isUncPath(path: string): boolean {
  if (/^[\\/]{2}\?[\\/]UNC[\\/]/i.test(path)) return true
  return /^[\\/]{2}[^\\/?.]/.test(path)
}

export function dataRootKind(root: string, probe: RootProbe = hostProbe): DataRootKind {
  if (isUncPath(root)) return 'network'
  if (probe.platform !== 'win32') return 'local'
  const drive = /^(?:[\\/]{2}\?[\\/])?([a-z]):/i.exec(root)?.[1]
  return drive && probe.isNetworkDrive(`${drive.toUpperCase()}:`) ? 'network' : 'local'
}

export function dataPathsFor(root: string, probe: RootProbe = hostProbe): DataPaths {
  const logs = join(root, 'logs')
  return {
    root,
    kind: dataRootKind(root, probe),
    database: join(root, DATABASE_FILE),
    keyFile: join(root, KEY_FILE),
    documents: join(root, 'documents'),
    backups: join(root, 'backups'),
    logs,
    startupLog: join(logs, 'startup.log'),
    appLog: join(logs, 'app.log')
  }
}

export function ensureDataFolders(paths: DataPaths): void {
  for (const dir of [paths.root, paths.documents, paths.backups, paths.logs]) mkdirSync(dir, { recursive: true })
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
