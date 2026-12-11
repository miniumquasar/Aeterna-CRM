/**
 * Remove AETERNA from this Mac (block 9I, P9.73m; M-187): the plan of what
 * is deleted, and the deletion itself.
 *
 * A Mac has no uninstaller: dragging the app to the Bin leaves the data
 * folder, the logs, the app's browser profile and the hidden files beside
 * them. Windows keeps its uninstaller's 'Also remove my data', so on any
 * other platform the plan is 'unavailable' and nothing is looked at.
 *
 * removalPlan() lists, on a Mac:
 *  - the data folder, only when it is on this Mac (a network folder is the
 *    practice's, shared with its other computers: the plan is refused);
 *  - its logs (inside a local data folder, or this Mac's own for a network
 *    one, though a network folder is refused anyway);
 *  - the app's browser profile (Electron's userData, which also holds the
 *    pointer to a data folder kept elsewhere);
 *  - the licence's copy outside every app folder (licence/store.ts,
 *    outsideCopy) and the HMRC device ID file (integrations/hmrc/platform.ts).
 * It never lists a backup folder: a folder holding one is listed by its other
 * entries instead, so the backups stay. It is refused while another computer
 * holds the data folder's lease, and for any path that is the home folder,
 * one of its parents, or too near the top of the disk to be the app's own.
 *
 * removeThisMac() closes the database, deletes what the plan lists with
 * fs.rm, then quits. What only the person can remove is named, not touched:
 * the app itself and the Keychain item that keeps the database key's
 * protection ('AETERNA CRM Safe Storage').
 *
 * The file system is passed in (RemovalFs), so tests use a stand-in.
 *
 *   const plan = removalPlan(input, nodeRemovalFs)
 *   if (plan.state === 'ready') await removeThisMac(input, { fs: nodeRemovalFs, closeDatabase, quit: () => app.quit() })
 */
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import type { DataRootKind } from './paths'
import type { LeaseState } from './lease'

/** The file system the plan reads and the removal deletes through. */
export interface RemovalFs {
  exists(path: string): boolean
  isDirectory(path: string): boolean
  /** A folder's entries, by name. */
  list(path: string): string[]
  /** Deletes a file or a folder and everything in it. */
  remove(path: string): Promise<void>
}

export const nodeRemovalFs: RemovalFs = {
  exists: (path) => existsSync(path),
  isDirectory: (path) => {
    try {
      return statSync(path).isDirectory()
    } catch {
      return false
    }
  },
  list: (path) => readdirSync(path),
  remove: async (path) => rmSync(path, { recursive: true, force: true, maxRetries: 2 })
}

/** Where this Mac keeps what the app made. */
export interface RemovalInput {
  platform: NodeJS.Platform
  /** The person's home folder. */
  home: string
  /** The data folder (paths.ts' root) and whether it is on this Mac. */
  dataRoot: string
  dataKind: DataRootKind
  logs: string
  /** Electron's userData: the app's browser profile. */
  userData: string
  /** Every backup folder the practice uses (the data folder's own and any chosen elsewhere): never listed. */
  backups: readonly string[]
  /** The data folder's lease as read for this computer (lease.ts, readLease). */
  lease: LeaseState
}

export interface RemovalItem {
  /** What it is, in the person's words. */
  what: string
  path: string
}

export type RemovalPlan =
  | { state: 'unavailable'; reason: string }
  | { state: 'refused'; reason: string }
  | {
      state: 'ready'
      /** What is deleted, in the order it is deleted. */
      items: RemovalItem[]
      /** The backup folders, which stay. */
      kept: string[]
      /** What only the person can remove. */
      leftForYou: string[]
    }

export interface RemovalResult {
  removed: string[]
  failed: Array<{ path: string; message: string }>
  leftForYou: string[]
}

/** The Keychain item Electron's safeStorage keeps on a Mac, named after the app. */
export const KEYCHAIN_ITEM = 'AETERNA CRM Safe Storage'

/** What the app can't remove for the person, said once the rest is gone. */
export const LEFT_FOR_YOU: readonly string[] = [
  'The app itself: drag AETERNA CRM from Applications to the Bin.',
  `The Keychain item “${KEYCHAIN_ITEM}”: open Keychain Access, find it under login, and delete it.`
]

/** The licence's copy outside every app folder on a Mac (licence/store.ts, outsideCopy). */
export function licenceOutsideCopy(home: string): string {
  return posix.join(home, 'Library', 'Application Support', '.uk.co.bitopi.aeternacrm')
}

/** The HMRC device ID file on a Mac (integrations/hmrc/platform.ts). */
export function hmrcDeviceIdFile(home: string): string {
  return posix.join(home, 'Library', 'Application Support', '.uk.co.bitopi.aeternacrm.device-id')
}

/** True when `child` is `parent` or inside it. */
function within(parent: string, child: string): boolean {
  const r = relative(resolve(parent), resolve(child))
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

/** True when the path is the home folder, one of its parents, or within two folders of the top of the disk. */
function tooHigh(path: string, home: string): boolean {
  const p = resolve(path)
  if (within(p, home)) return true
  return p.split(sep).filter(Boolean).length < 3
}

/**
 * The item itself, or, when a backup folder is inside it, its other entries
 * (each looked at the same way), so no backup folder is ever listed.
 */
function expand(item: RemovalItem, backups: readonly string[], fs: RemovalFs): RemovalItem[] {
  if (backups.some((b) => within(b, item.path))) return []
  if (!backups.some((b) => within(item.path, b))) return [item]
  if (!fs.isDirectory(item.path)) return []
  return fs
    .list(item.path)
    .sort()
    .flatMap((name) => expand({ what: item.what, path: join(item.path, name) }, backups, fs))
}

/** What removing AETERNA from this Mac deletes, or why it can't. */
export function removalPlan(input: RemovalInput, fs: RemovalFs): RemovalPlan {
  if (input.platform !== 'darwin') return { state: 'unavailable', reason: 'Removing AETERNA from this computer is for a Mac. On Windows, uninstall it and tick ‘Also remove my data’.' }
  if (input.dataKind === 'network') return { state: 'refused', reason: 'The data folder is a network folder the practice shares with its other computers, so it isn’t removed from here.' }
  if (input.lease === 'fresh') return { state: 'refused', reason: 'Another computer has the data folder open. Close AETERNA there first.' }
  const wanted: RemovalItem[] = [
    { what: 'The data folder', path: input.dataRoot },
    { what: 'The logs', path: input.logs },
    { what: 'The app’s browser profile', path: input.userData },
    { what: 'The licence’s copy outside the app', path: licenceOutsideCopy(input.home) },
    { what: 'The HMRC device ID', path: hmrcDeviceIdFile(input.home) }
  ]
  const unsafe = wanted.find((x) => !isAbsolute(x.path) || tooHigh(x.path, input.home))
  if (unsafe) return { state: 'refused', reason: `${unsafe.what} (${unsafe.path}) isn’t a folder the app made, so nothing is removed.` }
  const present = wanted.filter((x) => fs.exists(x.path))
  // A path inside another listed one goes with it (the logs inside the data folder, say).
  const outer = present.filter((x, i) => !present.some((y, j) => j !== i && within(y.path, x.path) && (resolve(y.path) !== resolve(x.path) || j < i)))
  const items = outer.flatMap((x) => expand(x, input.backups, fs))
  const kept = input.backups.filter((b) => fs.exists(b) && present.some((x) => within(x.path, b)))
  return { state: 'ready', items, kept: [...kept], leftForYou: [...LEFT_FOR_YOU] }
}

export interface RemoveThisMacDeps {
  fs: RemovalFs
  /** Closes the database, so nothing writes while it goes. */
  closeDatabase: () => void
  /** Quits the app (app.quit()) once the files are gone. */
  quit: () => void
}

/**
 * Closes the database, deletes what removalPlan() lists, then quits. A plan
 * that isn't ready is handed back untouched, with nothing closed or deleted.
 */
export async function removeThisMac(input: RemovalInput, deps: RemoveThisMacDeps): Promise<RemovalResult | Exclude<RemovalPlan, { state: 'ready' }>> {
  const plan = removalPlan(input, deps.fs)
  if (plan.state !== 'ready') return plan
  deps.closeDatabase()
  const removed: string[] = []
  const failed: RemovalResult['failed'] = []
  for (const item of plan.items) {
    try {
      await deps.fs.remove(item.path)
      removed.push(item.path)
    } catch (err) {
      failed.push({ path: item.path, message: (err as Error).message })
    }
  }
  deps.quit()
  return { removed, failed, leftForYou: plan.leftForYou }
}
