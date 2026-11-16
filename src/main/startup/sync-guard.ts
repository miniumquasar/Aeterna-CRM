/**
 * The stop at start-up (07 §40.3): may start-up open this data folder?
 *
 * `guardDataRoot(input, deps)` looks at the folder start-up resolved and
 * answers `proceed`, `warn` or `stop`, with its reason, the facts it found and
 * the sentence the person is shown. It only decides: it writes nothing, asks
 * nothing and opens no database. P9.6 calls it first in start-up step 2 and
 * acts on the answer (the notice, the question, the restart).
 *
 *   What it finds                                          Answer   Reason
 *   The switch off                                         proceed  off
 *   A folder no recognised sync program keeps              proceed  not-synced
 *   The standard folder inside a sync folder, reached      warn     standard-in-sync-folder
 *     without a link, with no sign of a second PC
 *   The same, with a sign of a second PC                   stop     second-pc
 *   The data folder reached through a link into one        stop     link
 *   The pointer names a sync folder with no database       stop     synced-folder
 *   The pointer names a sync folder that holds a practice  stop     synced-practice
 *   A fault in the guard                                   proceed  guard-failed
 *
 * "The pointer names" stands for any folder that is not the standard one:
 * the pointer's (`data-location.json`) or, in a copy run from source,
 * AETERNA_DATA_DIR's.
 *
 * A sign of a second PC is one of: a lease naming another PC; a key file
 * this PC's key store can't open, or can't read at all; a copy the sync
 * program kept of the database, its key file, the audit key or the lease
 * when two PCs changed it at once (`aeterna-PC-B.db`, `aeterna (1).db`,
 * `aeterna 2.db`, `aeterna (PC-B's conflicted copy …).db`); another PC's
 * note that it copied the practice (`AETERNA CRM copied to <PC>.txt`, 07
 * §40.4; the copy that would write one was dropped, OD-104, so the name is
 * fixed here for the guard and any later copy to agree).
 *
 * The standard folder reached without a link costs one path look-up: the
 * registry is not read and no program is run. Any other folder, or one
 * reached through a link, gets the deep check, which also reads the sync
 * roots OneDrive registers (a SharePoint or Teams library).
 *
 * A fault in the guard must never stop a healthy PC: whatever throws, the
 * answer is `proceed`, with the error in `problems` for the start-up log.
 * There is no waiver (OD-104).
 */
import { readdirSync } from 'node:fs'
import { posix, win32, type PlatformPath } from 'node:path'
import { parseLease, LEASE_FILE, type LeaseHolder } from '../app/lease'
import { DATABASE_FILE, KEY_FILE, isUncPath } from '../app/paths'
import { hostSyncProbe, syncFolderOf, type SyncProbe, type SyncProgram } from '../app/sync-folders'
import { isDatabaseKey, type KeyProtector } from '../db/key-file'

export interface GuardInput {
  /** The switch (`SEVERAL_PCS.syncFolderGuard`). Off, nothing is looked at. */
  enabled: boolean
  /** The data folder start-up resolved: the pointer's, AETERNA_DATA_DIR's or the standard one. */
  root: string
  /** This PC's standard data folder, `<appData>/AETERNA CRM`. */
  standardRoot: string
  /** This PC, as a lease names it. */
  self: LeaseHolder
}

/** What the guard asks of the PC. Tests pass fakes; start-up passes `hostSyncGuardDeps()`. Each function only reads. */
export interface SyncGuardDeps {
  /** The recogniser's view of the PC (src/main/app/sync-folders.ts); its `readText` also reads the lease and the key file. */
  probe: SyncProbe
  /** The names in a folder, or null when there is no such folder. Throws only on a fault. */
  listDir: (path: string) => string[] | null
  /**
   * The OS key store, to see whether this PC can open the folder's key file.
   * Its `unprotect` throws for a key sealed by another PC or account, which is
   * the answer "can't open here", not a fault.
   */
  keyStore: KeyProtector | null
}

export type GuardAction = 'proceed' | 'warn' | 'stop'

export type GuardReason =
  | 'off'
  | 'not-synced'
  | 'guard-failed'
  | 'standard-in-sync-folder'
  | 'second-pc'
  | 'link'
  | 'synced-folder'
  | 'synced-practice'

/** Where a link on the data folder's path is: the data folder itself, or a folder above it (AppData, the profile). */
export type LinkPlace = 'data-folder' | 'higher-up'

export type SecondPcSign =
  /** A lease naming another PC, with its last sign of life. */
  | { kind: 'lease'; pc: string; user: string; at: string }
  /** A key file this PC can't open (`locked`: sealed by another PC or account) or can't read (`unreadable`). */
  | { kind: 'key-file'; file: string; why: 'locked' | 'unreadable' }
  /** A copy the sync program kept when two PCs changed a file at once. */
  | { kind: 'conflict-copy'; file: string }
  /** Another PC's note that it copied the practice. */
  | { kind: 'note'; pc: string; file: string }

export interface GuardFacts {
  /** The folder judged. */
  root: string
  /** True for this PC's standard data folder. */
  standard: boolean
  /** The program that keeps it, its sync folder, and the folder's real path (links resolved). */
  program: SyncProgram
  syncRoot: string
  realPath: string
  /** Where a link on the path is, or null when the folder is reached without one. */
  link: LinkPlace | null
  /** True when the folder holds a practice database (`aeterna.db` or its `-wal`). */
  holdsPractice: boolean
  /** The PC and time of the last use, when a lease shows them. */
  lastUse: { pc: string; user: string; at: string } | null
  /** The signs that another PC uses the folder. */
  secondPc: SecondPcSign[]
}

export interface GuardDecision {
  action: GuardAction
  reason: GuardReason
  /** What the person is shown for `warn` and `stop`; null for `proceed`. */
  message: string | null
  /** What the guard found in a sync folder; null when it found none, was off or failed. */
  facts: GuardFacts | null
  /** Faults met on the way, for the start-up log. Any fault gives `proceed`. */
  problems: Error[]
}

/** Another PC's note that it copied the practice out of the folder (07 §40.4). */
export const COPIED_NOTE = /^AETERNA CRM copied to (.+)\.txt$/i

/** The files a sync program may keep conflicting copies of, as stem and extension. */
const WATCHED_FILES: readonly (readonly [string, string])[] = [
  ['aeterna', '\\.db(?:-wal|-shm)?'],
  ['database-key', '\\.json'],
  ['audit-key', '\\.json'],
  ['data-lease', '\\.json']
]
const CONFLICT_COPIES = WATCHED_FILES.map(([stem, ext]) => new RegExp(`^${stem}[ (-].+${ext}$`, 'i'))
/** The copies start-up itself makes before migrations (src/main/startup/database.ts), which look like conflict copies. */
const PRE_UPGRADE_COPY = /^aeterna-pre-upgrade-\d{8}-\d{6}\.db(?:-wal|-shm)?$/i

/** True for a name the sync program gives a conflicting copy of the database, a key file or the lease. */
export function isConflictCopy(name: string): boolean {
  return !PRE_UPGRADE_COPY.test(name) && CONFLICT_COPIES.some((pattern) => pattern.test(name))
}

const samePc = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Decides whether start-up may open `input.root`. Never throws. */
export function guardDataRoot(input: GuardInput, deps: SyncGuardDeps): GuardDecision {
  if (!input.enabled) return { action: 'proceed', reason: 'off', message: null, facts: null, problems: [] }
  try {
    return decide(input, deps)
  } catch (err) {
    return failed(err)
  }
}

function failed(err: unknown): GuardDecision {
  return { action: 'proceed', reason: 'guard-failed', message: null, facts: null, problems: [err instanceof Error ? err : new Error(String(err))] }
}

function decide(input: GuardInput, deps: SyncGuardDeps): GuardDecision {
  const { probe } = deps
  const windows = probe.platform === 'win32'
  const p = windows ? win32 : posix
  const fold = (s: string): string => (windows || probe.platform === 'darwin' ? s.toLowerCase() : s)
  /** Normalised, without a trailing separator, and on Windows without the `\\?\` prefix of a long drive path. */
  const clean = (q: string): string => {
    const n = p.normalize(q)
    const bare = windows ? n.replace(/^\\\\\?\\([a-z]:)/i, '$1') : n
    return bare.length > p.parse(bare).root.length ? bare.replace(/[\\/]+$/, '') : bare
  }
  const same = (a: string, b: string): boolean => fold(clean(a)) === fold(clean(b))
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
  const proceed = (): GuardDecision => ({ action: 'proceed', reason: 'not-synced', message: null, facts: null, problems: [] })

  // No sync program keeps a network path, and looking would wait on the network.
  if (windows && isUncPath(input.root)) return proceed()
  const root = clean(input.root)
  if (!p.isAbsolute(root)) return proceed()
  const standard = same(root, input.standardRoot)

  // The one path look-up: is the folder, or a folder above it, a link?
  let link: LinkPlace | null = null
  if (!same(realOf(root), root)) {
    const parent = p.dirname(root)
    link = parent !== root && !same(realOf(parent), parent) ? 'higher-up' : 'data-folder'
  }

  const check = syncFolderOf(root, probe, { deep: !standard || link !== null })
  if (!check.recognised) return check.error ? failed(check.error) : proceed()

  const inside = lookInside(root, input.self, deps, p, fold)
  const facts: GuardFacts = { root, standard, program: check.program, syncRoot: check.root, realPath: check.realPath, link, ...inside }
  const { program } = check
  const stop = (reason: GuardReason, message: string): GuardDecision => ({ action: 'stop', reason, message, facts, problems: [] })

  if (link) {
    return stop('link', `AETERNA CRM’s data folder on this PC is a link into ${program} (${check.realPath}). Two PCs using it would damage the practice’s data.`)
  }
  if (standard) {
    if (facts.secondPc.length === 0) {
      return { action: 'warn', reason: 'standard-in-sync-folder', message: `This PC’s data folder is inside ${program}. Keep AETERNA CRM to this one PC until it is moved.`, facts, problems: [] }
    }
    return stop(
      'second-pc',
      `This PC’s data folder (${root}) is inside ${program}, and another PC has used it: ${facts.secondPc.map((s) => describeSign(s, program)).join('; ')}. ` +
        'AETERNA CRM does not keep its working data in a synced folder.'
    )
  }
  const set = `The data folder is set to ${root}, which ${program} keeps. AETERNA CRM does not keep its working data in a synced folder.`
  if (!facts.holdsPractice) return stop('synced-folder', set)
  return stop('synced-practice', facts.lastUse ? `${set} It was last used on ${facts.lastUse.pc} at ${when(facts.lastUse.at)}.` : set)
}

/** What the folder holds: the practice, the last use a lease shows, and the signs of a second PC. Reads only. */
function lookInside(
  root: string,
  self: LeaseHolder,
  deps: SyncGuardDeps,
  p: PlatformPath,
  fold: (s: string) => string
): Pick<GuardFacts, 'holdsPractice' | 'lastUse' | 'secondPc'> {
  const names = deps.listDir(root) ?? []
  const has = (name: string): boolean => names.some((n) => fold(n) === fold(name))
  const secondPc: SecondPcSign[] = []

  let lastUse: GuardFacts['lastUse'] = null
  const leaseText = has(LEASE_FILE) ? deps.probe.readText(p.join(root, LEASE_FILE)) : null
  const lease = leaseText === null ? null : parseLease(leaseText)
  if (lease) {
    lastUse = { pc: lease.pc, user: lease.user, at: lease.heartbeat }
    if (!samePc(lease.pc, self.pc)) secondPc.push({ kind: 'lease', pc: lease.pc, user: lease.user, at: lease.heartbeat })
  }

  const keyText = has(KEY_FILE) ? deps.probe.readText(p.join(root, KEY_FILE)) : null
  const why = keyText === null ? null : keyFileProblem(keyText, deps.keyStore)
  if (why) secondPc.push({ kind: 'key-file', file: KEY_FILE, why })

  for (const name of names) {
    if (isConflictCopy(name)) secondPc.push({ kind: 'conflict-copy', file: name })
    const noted = COPIED_NOTE.exec(name)?.[1]
    if (noted !== undefined && !samePc(noted, self.pc)) secondPc.push({ kind: 'note', pc: noted, file: name })
  }

  return { holdsPractice: has(DATABASE_FILE) || has(`${DATABASE_FILE}-wal`), lastUse, secondPc }
}

/**
 * Whether this PC can open a key file's text: null when it can (a plain key,
 * or one this key store unwraps), `locked` when it was sealed elsewhere,
 * `unreadable` when it isn't a key file at all. A fault in the key store's
 * `available()` is thrown, to give `proceed`.
 */
function keyFileProblem(text: string, store: KeyProtector | null): 'locked' | 'unreadable' | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return 'unreadable'
  }
  const file = parsed as { wrappedKey?: unknown; key?: unknown } | null
  const wrapped = file?.wrappedKey
  if (typeof wrapped === 'string' && wrapped.length > 0) {
    if (!store || !store.available()) return 'locked'
    let key: string
    try {
      key = store.unprotect(Buffer.from(wrapped, 'base64'))
    } catch {
      return 'locked'
    }
    return isDatabaseKey(key) ? null : 'locked'
  }
  return isDatabaseKey(file?.key) ? null : 'unreadable'
}

/** "17:02 on 15/11/2026", in this PC's time. */
function when(iso: string): string {
  const at = new Date(iso)
  return `${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} on ${at.toLocaleDateString('en-GB')}`
}

function describeSign(sign: SecondPcSign, program: SyncProgram): string {
  switch (sign.kind) {
    case 'lease':
      return `${sign.pc} had it open at ${when(sign.at)}`
    case 'key-file':
      return sign.why === 'locked' ? 'its key file was protected on another PC or Windows account' : 'its key file can’t be read'
    case 'conflict-copy':
      return `${program} has kept a second copy, ${sign.file}`
    case 'note':
      return `a note says the practice was copied to ${sign.pc}`
  }
}

/** A missing folder is an answer (null), not a fault. */
function listOrNull(path: string): string[] | null {
  try {
    return readdirSync(path)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw err
  }
}

/** This PC, as the guard sees it: the recogniser's probe, the folder listing and the OS key store. */
export function hostSyncGuardDeps(keyStore: KeyProtector | null): SyncGuardDeps {
  return { probe: hostSyncProbe(), listDir: listOrNull, keyStore }
}
