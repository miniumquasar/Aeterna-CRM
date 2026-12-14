/**
 * Recognising a folder kept by a sync program (07 §40.1).
 *
 * `syncFolderOf(path, probe)` names the program that keeps a folder, or says
 * it recognises none. It compares real paths: links are resolved from the
 * deepest part of the path that exists, so a folder not created yet is still
 * judged and a link into a sync folder is caught. Case is ignored on Windows
 * and macOS.
 *
 *   Program                  Reported by the program            By name
 *   OneDrive (Windows)       the OneDrive, OneDriveCommercial    OneDrive and OneDrive - <name>
 *                            and OneDriveConsumer variables;     under the home folder (also
 *                            with the deep check, the sync       on a Mac, where earlier
 *                            roots it registers (a SharePoint    versions put it)
 *                            or Teams library)
 *   OneDrive, Dropbox,                                           ~/Library/CloudStorage/
 *   Google Drive, Box (Mac)                                      <Program>-<account>
 *   iCloud Drive                                                 ~/Library/Mobile Documents,
 *                                                                ~/Desktop and ~/Documents on
 *                                                                a Mac; iCloudDrive under the
 *                                                                home folder on Windows
 *   Dropbox                  the roots in its info.json          Dropbox under the home folder
 *   Google Drive (Windows)                                       a drive that holds My Drive;
 *                                                                My Drive under the home folder
 *
 * A Mac's Desktop and Documents always count, because the app cannot cheaply
 * tell whether iCloud's "Desktop & Documents Folders" is on.
 *
 * Limits, stated plainly: a program not in the table (Nextcloud, Synology
 * Drive, pCloud) is not recognised, and a renamed folder only if its program
 * reports it. The registry read is from Windows knowledge; P9.10's Installer
 * pass proves or corrects it.
 *
 * Nothing here throws. A fault in any probe function gives "not recognised"
 * with the error, because a fault in the guard must never stop a healthy PC
 * (07 §40.3); a path that is not there is not a fault. A network path (UNC)
 * is never judged: no sync program keeps one, and looking would wait on the
 * network.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32, type PlatformPath } from 'node:path'
import { isUncPath } from './paths'

export type SyncProgram = 'OneDrive' | 'iCloud Drive' | 'Dropbox' | 'Google Drive' | 'Box'

/** What the recogniser asks of the PC. Tests pass a fake; start-up passes `hostSyncProbe()`. */
export interface SyncProbe {
  platform: NodeJS.Platform
  /** The signed-in person's home folder. */
  home: string
  /** OneDrive's variables, and APPDATA and LOCALAPPDATA for Dropbox's info.json. */
  env: Readonly<Record<string, string | undefined>>
  /** The real path, links resolved, or null when nothing is there. Throws only on a fault. */
  realPath: (path: string) => string | null
  /** A file's text, or null when there is no such file. Throws only on a fault. */
  readText: (path: string) => string | null
  /** The folders OneDrive registers as sync roots, SharePoint and Teams libraries among them. Windows only. */
  registryRoots: () => string[]
}

export interface SyncFolderOptions {
  /**
   * Also read the sync roots OneDrive registers in the registry, which is how
   * a SharePoint or Teams library synced outside the OneDrive folder is found.
   * For a path that is not the standard data folder: the registry is never
   * read otherwise.
   */
  deep?: boolean
}

export type SyncFolderCheck =
  | {
      recognised: true
      program: SyncProgram
      /** The sync folder the path is in, as reported or as named. */
      root: string
      /** The path judged, links resolved. */
      realPath: string
      /** `reported`: the program says so (a variable, info.json, the registry); `name`: a folder name it uses. */
      by: 'reported' | 'name'
    }
  | { recognised: false; error: Error | null }

interface Reported {
  program: SyncProgram
  root: string
}

/** The folders Google Drive puts on a drive of its own (Windows). */
const GOOGLE_DRIVE_FOLDERS = ['My Drive', 'Shared drives', 'Other computers', '.shortcut-targets-by-id']

/** Names the program that keeps `path`, or says it recognises none. Never throws. */
export function syncFolderOf(path: string, probe?: SyncProbe, options: SyncFolderOptions = {}): SyncFolderCheck {
  try {
    return judge(path, probe ?? hostSyncProbe(), options.deep === true)
  } catch (err) {
    return { recognised: false, error: err instanceof Error ? err : new Error(String(err)) }
  }
}

function judge(path: string, probe: SyncProbe, deep: boolean): SyncFolderCheck {
  const windows = probe.platform === 'win32'
  const mac = probe.platform === 'darwin'
  const p = windows ? win32 : posix
  const foldCase = windows || mac
  const fold = (s: string): string => (foldCase ? s.toLowerCase() : s)
  const notRecognised: SyncFolderCheck = { recognised: false, error: null }

  /** Normalised; on Windows without the `\\?\` prefix of a long drive path. */
  const clean = (q: string): string => {
    const n = p.normalize(q)
    return windows ? n.replace(/^\\\\\?\\([a-z]:)/i, '$1') : n
  }
  const parts = (q: string): string[] => q.split(p.sep).filter((s, i) => s !== '' || i === 0)
  /** The parts of `q` below `base`, or null when `q` is not `base` or inside it. */
  const below = (q: string, base: string): string[] | null => {
    const qs = parts(q)
    const bs = parts(base)
    if (qs.length < bs.length) return null
    for (let i = 0; i < bs.length; i++) if (fold(qs[i]) !== fold(bs[i])) return null
    return qs.slice(bs.length)
  }
  const distinct = (list: string[]): string[] => list.filter((x, i) => list.findIndex((y) => fold(y) === fold(x)) === i)
  /** The real path, resolved from the deepest part that exists, with the parts not there yet put back. */
  const realOf = (q: string): string => {
    const missing: string[] = []
    let current = q
    for (;;) {
      const found = probe.realPath(current)
      if (found !== null) return p.join(clean(found), ...missing.reverse())
      const parent = p.dirname(current)
      if (parent === current) return q
      missing.push(p.basename(current))
      current = parent
    }
  }
  const usable = (q: string | undefined): q is string => q !== undefined && q.trim() !== '' && p.isAbsolute(q.trim()) && !(windows && isUncPath(q.trim()))

  if (windows && isUncPath(path)) return notRecognised
  const given = clean(path)
  if (!p.isAbsolute(given)) return notRecognised
  const real = realOf(given)
  if (windows && isUncPath(real)) return notRecognised
  const candidates = distinct([given, real])
  const hit = (program: SyncProgram, root: string, by: 'reported' | 'name'): SyncFolderCheck => ({ recognised: true, program, root, realPath: real, by })

  // What the programs report, gathered in full first, so that a fault in any
  // probe function is met whatever the path.
  const reported: Reported[] = []
  if (windows) {
    for (const name of ['OneDrive', 'OneDriveCommercial', 'OneDriveConsumer']) {
      const root = probe.env[name]
      if (usable(root)) reported.push({ program: 'OneDrive', root: clean(root.trim()) })
    }
    if (deep) for (const root of probe.registryRoots()) if (usable(root)) reported.push({ program: 'OneDrive', root: clean(root.trim()) })
  }
  for (const file of dropboxInfoFiles(probe, p, windows)) {
    const text = probe.readText(file)
    if (text !== null) for (const root of parseDropboxInfo(text)) if (usable(root)) reported.push({ program: 'Dropbox', root: clean(root) })
  }
  const home = clean(probe.home)
  const homes = p.isAbsolute(home) ? distinct([home, realOf(home)]) : []

  for (const r of reported) {
    const roots = distinct([r.root, realOf(r.root)])
    if (candidates.some((c) => roots.some((root) => below(c, root) !== null))) return hit(r.program, r.root, 'reported')
  }

  for (const c of candidates) {
    for (const h of homes) {
      const rest = below(c, h)
      if (!rest) continue
      const named = byName(rest, probe.platform, foldCase)
      if (named) return hit(named.program, p.join(h, ...rest.slice(0, named.depth)), 'name')
    }
  }

  if (windows) {
    for (const c of candidates) {
      const drive = /^([a-z]):\\/i.exec(c)?.[1]
      if (!drive) continue
      const driveRoot = `${drive}:\\`
      const top = below(c, driveRoot)?.[0]
      if (top === undefined || !GOOGLE_DRIVE_FOLDERS.some((f) => fold(f) === fold(top))) continue
      if (probe.realPath(`${driveRoot}My Drive`) !== null) return hit('Google Drive', `${driveRoot}${top}`, 'name')
    }
  }
  return notRecognised
}

/** The folder names under the home folder (and, on a Mac, its Library) that a sync program uses. */
function byName(rest: string[], platform: NodeJS.Platform, foldCase: boolean): { program: SyncProgram; depth: number } | null {
  const is = (part: string | undefined, pattern: string): boolean => part !== undefined && new RegExp(`^(?:${pattern})$`, foldCase ? 'i' : '').test(part)
  const windows = platform === 'win32'
  const mac = platform === 'darwin'
  if ((windows || mac) && is(rest[0], 'OneDrive(?: - .+)?')) return { program: 'OneDrive', depth: 1 }
  if (is(rest[0], 'Dropbox')) return { program: 'Dropbox', depth: 1 }
  if (windows && is(rest[0], 'iCloudDrive')) return { program: 'iCloud Drive', depth: 1 }
  if (windows && is(rest[0], 'My Drive')) return { program: 'Google Drive', depth: 1 }
  if (!mac) return null
  if (is(rest[0], 'Desktop|Documents')) return { program: 'iCloud Drive', depth: 1 }
  if (!is(rest[0], 'Library')) return null
  if (is(rest[1], 'Mobile Documents')) return { program: 'iCloud Drive', depth: 2 }
  if (!is(rest[1], 'CloudStorage') || rest[2] === undefined) return null
  if (is(rest[2], 'OneDrive(?:-.*)?')) return { program: 'OneDrive', depth: 3 }
  if (is(rest[2], 'Dropbox(?:-.*)?')) return { program: 'Dropbox', depth: 3 }
  if (is(rest[2], 'GoogleDrive(?:-.*)?')) return { program: 'Google Drive', depth: 3 }
  if (is(rest[2], 'Box(?:-.*)?')) return { program: 'Box', depth: 3 }
  return null
}

/** Where Dropbox keeps its info.json: under APPDATA and LOCALAPPDATA on Windows, ~/.dropbox elsewhere. */
function dropboxInfoFiles(probe: SyncProbe, p: PlatformPath, windows: boolean): string[] {
  if (!windows) return [p.join(probe.home, '.dropbox', 'info.json')]
  const roaming = probe.env.APPDATA?.trim() || p.join(probe.home, 'AppData', 'Roaming')
  const local = probe.env.LOCALAPPDATA?.trim() || p.join(probe.home, 'AppData', 'Local')
  return [p.join(roaming, 'Dropbox', 'info.json'), p.join(local, 'Dropbox', 'info.json')]
}

/** The roots in Dropbox's info.json (`{ "personal": { "path": … }, "business": { "path": … } }`). Unreadable text gives none. */
export function parseDropboxInfo(text: string): string[] {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return []
  }
  if (!value || typeof value !== 'object') return []
  const roots: string[] = []
  for (const account of Object.values(value as Record<string, unknown>)) {
    const path = account && typeof account === 'object' ? (account as { path?: unknown }).path : undefined
    if (typeof path === 'string' && path.trim()) roots.push(path.trim())
  }
  return roots
}

/** Runs reg.exe and returns what it printed. */
export type RegQuery = (args: string[]) => string

const runRegExe: RegQuery = (args) => execFileSync('reg.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] })

/**
 * Where OneDrive registers its sync roots: one `MountPoint` per synced
 * library (its own folder, and each SharePoint or Teams library), and one
 * `UserFolder` per signed-in account.
 */
const ONEDRIVE_REGISTRY: readonly { key: string; value: string }[] = [
  { key: 'HKCU\\Software\\SyncEngines\\Providers\\OneDrive', value: 'MountPoint' },
  { key: 'HKCU\\Software\\Microsoft\\OneDrive\\Accounts', value: 'UserFolder' }
]

/** The sync roots OneDrive registers, read through reg.exe. A key that isn't there gives none; any other failure throws. */
export function oneDriveRegistryRoots(run: RegQuery = runRegExe, env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  const roots: string[] = []
  for (const { key, value } of ONEDRIVE_REGISTRY) {
    let out: string
    try {
      out = run(['query', key, '/s', '/v', value])
    } catch (err) {
      // reg.exe exits with 1 when the key or the value isn't there: OneDrive has registered nothing.
      if ((err as { status?: unknown } | null)?.status === 1) continue
      throw err
    }
    const line = new RegExp(`^\\s+${value}\\s+REG_(?:EXPAND_)?SZ\\s+(.+?)\\s*$`, 'i')
    for (const text of out.split(/\r?\n/)) {
      const found = line.exec(text)?.[1]
      if (found) roots.push(found.replace(/%([^%]+)%/g, (whole, name: string) => env[name] ?? whole))
    }
  }
  return roots
}

/** A missing file or folder is an answer (null), not a fault. */
function absentAsNull<T>(read: () => T): T | null {
  try {
    return read()
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw err
  }
}

/** This PC, as the recogniser sees it. */
export function hostSyncProbe(): SyncProbe {
  return {
    platform: process.platform,
    home: homedir(),
    env: process.env,
    realPath: (path) => absentAsNull(() => realpathSync.native(path)),
    readText: (path) => absentAsNull(() => readFileSync(path, 'utf8')),
    registryRoots: () => oneDriveRegistryRoots()
  }
}
