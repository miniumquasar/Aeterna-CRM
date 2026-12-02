/**
 * Making a new practice in a shared network folder, or opening the one there
 * (07 §60.3, OD-105; P6.5), for `data.chooseNetworkFolder`
 * (src/main/ipc/system.ts). Behind the `networkFolders` switch, which stays
 * off until P9.59: with it off every call answers `unavailable` and nothing
 * is looked at.
 *
 * Only during setup: no person on record and no firm saved, as the public
 * restore allows. Changing place later goes through backup and restore, never
 * a file move (OD-105).
 *
 * Without a token the system's folder chooser is shown; with one (from an
 * earlier `mismatch` answer, kept for half an hour as a chosen backup file
 * is) that folder is used. The folder is taken by its real path
 * (`realpathSync.native`), so a mapped drive is stored as the share's UNC
 * path and every PC reaches the folder by the same path (07 §56.8). Then, in
 * this order, each refusal saying why and writing nothing:
 *
 *   A folder a sync program keeps (syncFolderOf, P9.3)   sync_folder, offered for backups instead (07 §40.2)
 *   A folder dataRootKind calls local                    local_folder (07 §60.3)
 *   A folder a probe file can't be made in and removed   not_writable
 *   Another PC's lock, or a fresh version 1 lease         in_use (P9.43, P9.44)
 *
 * A lock that names this computer is left to start-up's strict lease, which
 * judges it by this PC's identity (P9.49); here there is no identity to ask,
 * and loading one would write to the PC folder.
 *
 *   Purpose  The folder                         Answer
 *   new      empty (only what a system or a     restarting
 *            NAS puts in folders by itself)
 *   new      holds aeterna.db, or anything else mismatch (holdsPractice says which)
 *   open     holds aeterna.db                   restarting
 *   open     holds no aeterna.db                mismatch, holdsPractice false
 *
 * `restarting` writes the pointer (`data-location.json`, `{ version: 1, root }`,
 * through a temporary name and a rename) and restarts the app. Nothing else is
 * written to the folder or to the PC folder, and no file is moved: the empty
 * database start-up made in the standard folder stays where it is (07 §41).
 * The key file is never written to the network root (OD-26 (a), P9.46): at the
 * next start the key is made, or the recovery sheet asked for, in the PC
 * folder. The app log records the folder chosen, with no secret.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { NetworkFolderChoice, NetworkFolderPurpose, NetworkFolderRefusal } from '@shared/contracts/system'
import { UserFacingError, invalid } from '../ipc/errors'
import { record } from '../ipc/input'
import { writeFileAtomic } from '../system/atomic-write'
import { readLease, readLeaseLock, type LeaseHolder } from './lease'
import { DATABASE_FILE, dataLocationFile, dataRootKind, parseDataLocation, type DataRootKind, type RootProbe } from './paths'
import { syncFolderOf, type SyncFolderCheck } from './sync-folders'

/** How long a folder named by a `mismatch` answer's token is kept: half an hour, as a chosen backup file is. */
export const NETWORK_FOLDER_TOKEN_MS = 30 * 60_000

/** The folder chooser's title. */
export const NETWORK_FOLDER_CHOOSER_TITLE = 'Choose the practice’s shared network folder'

/** Names a system or a NAS puts in folders by itself, lower case: a folder holding only these is empty. */
const SYSTEM_ENTRIES: ReadonlySet<string> = new Set([
  'desktop.ini',
  'thumbs.db',
  '.ds_store',
  '.localized',
  '.apdisk',
  '.temporaryitems',
  '$recycle.bin',
  'system volume information',
  '@eadir',
  '#recycle',
  '#snapshot',
  '.snapshot'
])

export interface NetworkFolderDeps {
  /** The `networkFolders` switch (`SEVERAL_PCS.networkFolders`). Off, every call answers `unavailable` and nothing is looked at. */
  networkFolders: boolean
  /** True while setup is needed: no person on record and no firm saved. */
  setupNeeded: () => boolean
  /** The system's folder chooser; null when the person cancelled. */
  chooseFolder: (title: string) => Promise<string | null>
  /** The OS's application-data folder: the pointer is `<appData>/AETERNA CRM/data-location.json`. */
  appData: () => string | Promise<string>
  /** Where AETERNA_ROOT_KIND is read for the folder's kind, in a copy run from source (07 §57.2). */
  env: Readonly<Record<string, string | undefined>>
  /** True in an installed copy, which ignores AETERNA_ROOT_KIND. */
  packaged: boolean
  /** This computer and the person on it (thisComputer), for reading today's lease. */
  self: LeaseHolder
  now: () => Date
  /** Restarts the app, as `backup.restartToRestore` does. */
  restart: () => void
  /** The app log's line for the folder chosen. */
  log: (message: string) => void
  /** Told when AETERNA_ROOT_KIND is set but ignored. */
  warn?: (message: string) => void
  /** The folder's real path; `realpathSync.native` (a mapped drive's is the share's UNC path). Throws when it can't be reached. */
  realPath?: (path: string) => string
  /** Whether a sync program keeps the folder; syncFolderOf with the deep check (the registry too). */
  syncFolder?: (path: string) => SyncFolderCheck
  /** What dataRootKind asks of the PC; the host's unless a test passes one. */
  probe?: RootProbe
  /** Makes and removes a probe file in the folder; throws when it can't. */
  probeWrite?: (root: string) => void
}

/** Folders named by a `mismatch` answer, by token. */
const chosen = new Map<string, { root: string; until: number }>()

/** Forgets every token (for tests). */
export function forgetNetworkFolderTokens(): void {
  chosen.clear()
}

function newToken(root: string, now: number): string {
  for (const [t, e] of chosen) if (e.until < now) chosen.delete(t)
  const token = randomUUID()
  chosen.set(token, { root, until: now + NETWORK_FOLDER_TOKEN_MS })
  return token
}

function tokenFolder(token: string, now: number): string {
  const entry = chosen.get(token)
  if (!entry || entry.until < now) throw invalid('Choose the folder again.', 'token')
  return entry.root
}

function purposeOf(body: Record<string, unknown>): NetworkFolderPurpose {
  if (body.purpose === 'new' || body.purpose === 'open') return body.purpose
  throw invalid('Say whether to make a new practice in the folder or open the one there.', 'purpose')
}

function tokenOf(body: Record<string, unknown>): string | null {
  if (body.token === undefined || body.token === null) return null
  if (typeof body.token !== 'string' || !body.token.trim()) throw invalid('Choose the folder again.', 'token')
  return body.token.trim()
}

const refused = (reason: NetworkFolderRefusal, message: string): NetworkFolderChoice => ({ outcome: 'refused', reason, message })

/** A probe file made with an exclusive create and removed again. */
function probeWriteIn(root: string): void {
  const file = join(root, `.aeterna-write-check-${randomBytes(6).toString('hex')}.tmp`)
  writeFileSync(file, '', { flag: 'wx' })
  rmSync(file)
}

/** "09:12", in this PC's time. */
function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/** "In use on PC-NAME (Jane) since 09:12. One PC at a time can use the practice's data." */
export function inUseMessage(holder: { pc: string; user: string; since: string } | null): string {
  const who = holder ? `${holder.pc}${holder.user ? ` (${holder.user})` : ''} since ${clockTime(holder.since)}` : 'another PC'
  return `In use on ${who}. One PC at a time can use the practice’s data.`
}

const samePc = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Another PC's hold on the folder, as the in-use refusal's message, or null:
 * a lock that names another computer (or one that can't be read: being
 * written just now, or damaged), else a fresh version 1 lease from another PC.
 */
function heldElsewhere(root: string, self: LeaseHolder, now: Date): string | null {
  const lock = readLeaseLock(root)
  const lease = readLease(root, self, now)
  if (lock.state === 'lock' && !samePc(lock.lock.pc, self.pc)) return inUseMessage(lock.lock)
  if (lock.state === 'unreadable') return inUseMessage(lease.lease && !samePc(lease.lease.pc, self.pc) ? lease.lease : null)
  if (lease.state === 'fresh' && lease.lease) return inUseMessage(lease.lease)
  return null
}

/** True when the folder holds nothing but what a system or a NAS puts in folders by itself. */
function isEmpty(root: string): boolean {
  return readdirSync(root).every((name) => SYSTEM_ENTRIES.has(name.toLowerCase()))
}

/** The pointer's text: `{ version: 1, root }`, checked as start-up will read it. */
function pointerText(root: string): string {
  const text = `${JSON.stringify({ version: 1, root }, null, 2)}\n`
  parseDataLocation(text)
  return text
}

/**
 * `data.chooseNetworkFolder`: makes a new practice in a shared network
 * folder, or opens the one there, and restarts. Null when the chooser was
 * cancelled. Throws `unavailable` while the switch is off and `conflict`
 * outside setup, before anything is looked at.
 */
export async function chooseNetworkFolder(req: unknown, deps: NetworkFolderDeps): Promise<NetworkFolderChoice | null> {
  if (!deps.networkFolders) throw new UserFacingError('unavailable', 'Keeping the practice’s data in a shared network folder isn’t available in this version.')
  if (!deps.setupNeeded()) {
    throw new UserFacingError(
      'conflict',
      'The practice is already set up on this PC. To keep its data in another place, make a backup and restore it there (Settings → Backups).'
    )
  }
  const body = req === undefined || req === null ? {} : record(req)
  const purpose = purposeOf(body)
  const token = tokenOf(body)
  const at = deps.now().getTime()

  const picked = token ? tokenFolder(token, at) : await deps.chooseFolder(NETWORK_FOLDER_CHOOSER_TITLE)
  if (!picked) return null

  let root: string
  try {
    root = (deps.realPath ?? realpathSync.native)(picked)
  } catch {
    return refused('not_writable', 'That folder can’t be reached from this PC. Check the network is connected and the folder is still there, then choose it again.')
  }

  const sync = (deps.syncFolder ?? ((path: string) => syncFolderOf(path, undefined, { deep: true })))(root)
  if (sync.recognised) {
    return refused(
      'sync_folder',
      `That folder is kept by ${sync.program}, which copies files while they are open and can damage the practice’s data. Choose a shared network folder instead; a ${sync.program} folder can hold the practice’s backups.`
    )
  }

  const kind: DataRootKind = dataRootKind(root, deps.probe, { networkFolders: deps.networkFolders, env: deps.env, packaged: deps.packaged, warn: deps.warn })
  if (kind === 'local') {
    return refused('local_folder', 'That folder is on this PC, not in a shared network folder. Choose a folder on the practice’s network share, which every PC reaches by the same path.')
  }

  const probeWrite = deps.probeWrite ?? probeWriteIn
  try {
    probeWrite(root)
  } catch {
    return refused('not_writable', 'That folder can’t be written to from this PC. Ask whoever looks after the network share to let you change files in it, then choose it again.')
  }

  try {
    const held = heldElsewhere(root, deps.self, deps.now())
    if (held) return refused('in_use', held)
    const holdsPractice = existsSync(join(root, DATABASE_FILE))
    const matches = purpose === 'open' ? holdsPractice : !holdsPractice && isEmpty(root)
    if (!matches) {
      if (token) chosen.delete(token)
      return { outcome: 'mismatch', token: newToken(root, at), holdsPractice, root }
    }
  } catch {
    return refused('not_writable', 'That folder can’t be read from this PC. Check the network is connected and the folder is still there, then choose it again.')
  }

  const pointer = dataLocationFile(await deps.appData())
  mkdirSync(dirname(pointer), { recursive: true })
  writeFileAtomic(pointer, pointerText(root))
  if (token) chosen.delete(token)
  deps.log(`The practice’s data is to be kept in the shared network folder ${root} (${purpose === 'new' ? 'a new practice' : 'the practice already there'}); the app restarts to use it.`)
  deps.restart()
  return { outcome: 'restarting', root }
}
