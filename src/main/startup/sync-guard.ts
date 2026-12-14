/**
 * The stop at start-up (07 §40.3): may start-up open this data folder?
 *
 * `guardDataRoot(input, deps)` looks at the folder start-up resolved and
 * answers `proceed`, `warn` or `stop`, with its reason, the facts it found and
 * the sentence the person is shown. It only decides: it writes nothing, asks
 * nothing and opens no database. `runSyncGuard(deps)`, the first call in
 * start-up step 2, acts on the answer (below).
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
 *
 * What start-up does with the answer (`runSyncGuard`, before any folder, log
 * or lease is made): `proceed` carries on; `warn` adds a start-up notice and
 * carries on; `stop` asks the person, in a plain message box, and never
 * creates anything in the stopped folder, nor in any folder a link leads into
 * or a sync program keeps. A stop still leaves its record (`stopLog`): the
 * start-up log goes to this PC's standard folder when the stop is outside it,
 * and otherwise to this PC's local folder (`localFolder`), on Windows
 * `%LOCALAPPDATA%\AETERNA CRM\logs\startup.log`: the standard folder's own
 * `logs/` is then the link, below one or inside the sync folder. The stop,
 * the choice made and what came of it are written there.
 *
 *   The stop                                   The choices
 *   A pointer names the folder (any reason)    Use this PC's own folder: the
 *                                              pointer is renamed to
 *                                              data-location.json.set-aside-
 *                                              <stamp>, then a restart. Quit
 *   The standard folder is itself a link       Use this PC's own folder: the
 *                                              link is removed (a call that
 *                                              fails on a folder), never what
 *                                              it points at, then a restart. Quit
 *   A link higher up (AppData, the profile)    Quit, with the steps by hand
 *   The standard folder, reached without a     Quit, with the steps by hand:
 *     link, with a sign of a second PC           there is no other folder of
 *                                                this PC's own to use
 *   The pointer's folder holds the standard    The same
 *     folder too
 *   AETERNA_DATA_DIR names the folder          Quit: the variable decides
 *
 * Quit changes nothing. A throw anywhere in `runSyncGuard` gives `proceed`
 * and a line in the start-up log. In a copy run from source,
 * AETERNA_SYNC_ROOTS names extra folders to treat as kept by OneDrive, for
 * tests; an installed copy ignores it, as it does AETERNA_DATA_DIR.
 */
import { existsSync, lstatSync, readdirSync, renameSync, unlinkSync } from 'node:fs'
import { posix, win32, type PlatformPath } from 'node:path'
import { DATA_FOLDER_NAME, PRODUCT_NAME } from '@shared/product'
import { parseLease, thisComputer, LEASE_FILE, type LeaseHolder } from '../app/lease'
import { DATA_LOCATION_FILE, DATABASE_FILE, KEY_FILE, isUncPath, readDataLocation } from '../app/paths'
import { hostSyncProbe, syncFolderOf, type SyncFolderCheck, type SyncProbe, type SyncProgram } from '../app/sync-folders'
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
  /** Folders to treat as kept by OneDrive as well as those recognised: AETERNA_SYNC_ROOTS's, in a copy run from source (tests). */
  extraRoots?: readonly string[]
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

/** How paths compare on the probe's platform. */
interface PathRules {
  p: PlatformPath
  windows: boolean
  fold: (s: string) => string
  /** Normalised, without a trailing separator, and on Windows without the `\\?\` prefix of a long drive path. */
  clean: (q: string) => string
  same: (a: string, b: string) => boolean
  /** True when `q` is `base` or inside it. */
  within: (q: string, base: string) => boolean
  /** The real path, resolved from the deepest part that exists, with the parts not there yet put back. */
  realOf: (q: string) => string
}

function pathRules(probe: SyncProbe): PathRules {
  const windows = probe.platform === 'win32'
  const p = windows ? win32 : posix
  const fold = (s: string): string => (windows || probe.platform === 'darwin' ? s.toLowerCase() : s)
  const clean = (q: string): string => {
    const n = p.normalize(q)
    const bare = windows ? n.replace(/^\\\\\?\\([a-z]:)/i, '$1') : n
    return bare.length > p.parse(bare).root.length ? bare.replace(/[\\/]+$/, '') : bare
  }
  const same = (a: string, b: string): boolean => fold(clean(a)) === fold(clean(b))
  const within = (q: string, base: string): boolean => {
    const a = fold(clean(q))
    const b = fold(clean(base))
    return a === b || a.startsWith(b.endsWith(p.sep) ? b : b + p.sep)
  }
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
  return { p, windows, fold, clean, same, within, realOf }
}

function decide(input: GuardInput, deps: SyncGuardDeps): GuardDecision {
  const rules = pathRules(deps.probe)
  const { p, windows, fold, clean, same, realOf } = rules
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

  const found = syncFolderOf(root, deps.probe, { deep: !standard || link !== null })
  const check = found.recognised || found.error ? found : (extraSyncRoot(root, deps.extraRoots ?? [], rules) ?? found)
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

/** The folder AETERNA_SYNC_ROOTS names that holds `root`, counted as one OneDrive reports; null when none does. */
function extraSyncRoot(root: string, extra: readonly string[], rules: PathRules): SyncFolderCheck | null {
  const { p, windows, clean, within, realOf } = rules
  const real = realOf(root)
  for (const given of extra) {
    if (!p.isAbsolute(given) || (windows && isUncPath(given))) continue
    const base = clean(given)
    const bases = [base, realOf(base)]
    if ([root, real].some((c) => bases.some((b) => within(c, b)))) return { recognised: true, program: 'OneDrive', root: base, realPath: real, by: 'reported' }
  }
  return null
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

// ─── Start-up step 2: acting on the answer (07 §40.3) ──────────────────────

/** What a stop offers. Quit is always there, and always last. */
export type GuardChoice = 'own-folder' | 'quit'

/** The buttons' words. */
export const GUARD_CHOICES: Readonly<Record<GuardChoice, string>> = Object.freeze({ 'own-folder': 'Use this PC’s own folder', quit: 'Quit' })

/** The warning logged when an installed copy finds AETERNA_SYNC_ROOTS set. */
export const SYNC_ROOTS_IGNORED_WARNING = 'AETERNA_SYNC_ROOTS is set but ignored: an installed copy judges only the folders sync programs use.'

/** What the person is asked at a stop. */
export interface GuardQuestion {
  /** The decision's sentence. */
  message: string
  /** What each choice does; with Quit alone, the steps to take by hand. */
  detail: string
  /** The choices offered, Quit last. */
  choices: readonly GuardChoice[]
}

/** The only changes the guard makes, both outside the stopped folder's contents. */
export interface GuardFiles {
  exists: (path: string) => boolean
  /** Renames a file in one step: the pointer, set aside. */
  rename: (from: string, to: string) => void
  /** Removes a link to a folder, never what it points at; throws for a folder, which a link is not. */
  removeLink: (path: string) => void
}

/** This PC's side of the guard. Made only with the switch on; tests pass fakes. */
export interface GuardHost {
  /** This PC, as a lease names it. */
  self: LeaseHolder
  /** What the decision reads. */
  checks: SyncGuardDeps
  /** The folder the pointer names, or null when there is none (`readDataLocation`, which throws on a pointer it can't read). */
  readPointer: (appData: string) => string | null
  files: GuardFiles
  now: () => Date
}

export interface RunSyncGuardDeps {
  /** The switch (`SEVERAL_PCS.syncFolderGuard`). Off, nothing is called. */
  enabled: boolean
  /** `app.getPath('appData')`: the standard folder and its pointer are under it. */
  appData: string
  /** For AETERNA_DATA_DIR and AETERNA_SYNC_ROOTS. */
  env: Readonly<Record<string, string | undefined>>
  /** An installed copy, which ignores both variables. */
  packaged: boolean
  host: () => GuardHost
  /** Asks the question and answers with the choice made. */
  ask: (question: GuardQuestion) => Promise<GuardChoice>
  /** Restarts the app: start-up then opens this PC's own folder. */
  restart: () => void
  quit: () => void
  notice: (level: 'info' | 'warning', message: string) => void
  /** Where the start-up log goes from now on (`StartupRunner.attachLog`): at a stop, a folder on this PC's own disk (`stopLog`). */
  attachLog: (file: string) => void
  /** A line in the start-up log. */
  line: (message: string) => void
}

/** `proceed`: start-up carries on; `restart` and `quit`: start-up ends here, and the app restarts or closes. */
export type SyncGuardOutcome = 'proceed' | 'restart' | 'quit'

/**
 * The first call in start-up step 2, before any folder, log or lease is made:
 * may start-up open the data folder it is about to resolve? Off, it returns at
 * once. A throw anywhere inside gives `proceed` and a line in the log, because
 * a fault in the guard must never stop a healthy PC.
 */
export async function runSyncGuard(deps: RunSyncGuardDeps): Promise<SyncGuardOutcome> {
  if (!deps.enabled) return 'proceed'
  try {
    return await guardStartUp(deps)
  } catch (err) {
    try {
      deps.line(`sync-folder guard: ${err instanceof Error ? err.message : String(err)}; start-up carries on`)
    } catch {
      // The log is a record, never a reason to stop.
    }
    return 'proceed'
  }
}

async function guardStartUp(deps: RunSyncGuardDeps): Promise<SyncGuardOutcome> {
  const host = deps.host()
  const rules = pathRules(host.checks.probe)
  const { p } = rules
  // The folder step 2 resolves next, read as resolveDataRoot reads it: AETERNA_DATA_DIR, then the pointer, then the standard folder.
  const standardRoot = p.join(deps.appData, DATA_FOLDER_NAME)
  const given = deps.env.AETERNA_DATA_DIR?.trim()
  const override = given && !deps.packaged ? (p.isAbsolute(given) ? given : p.resolve(given)) : null
  const pointed = override === null ? host.readPointer(deps.appData) : null
  const root = override ?? pointed ?? standardRoot

  const extraRoots = syncRootsIn(deps, p)
  const decision = guardDataRoot({ enabled: true, root, standardRoot, self: host.self }, { ...host.checks, extraRoots })
  for (const problem of decision.problems) deps.line(`sync-folder guard couldn’t finish its check, so start-up carries on: ${problem.message}`)
  if (decision.action === 'proceed') {
    if (decision.reason === 'not-synced') deps.line('sync-folder guard: the data folder is in no folder a sync program keeps')
    return 'proceed'
  }
  const { facts, message } = decision
  if (!facts || message === null) throw new Error(`the guard answered ${decision.action} without saying why`)
  if (decision.action === 'warn') {
    deps.notice('warning', message)
    deps.line(`sync-folder guard: ${message}`)
    return 'proceed'
  }

  // A stop. Nothing is created in the stopped folder, nor where a link leads or a sync program keeps: the log goes to
  // this PC's standard folder when the stop is outside it, and otherwise to this PC's local folder (stopLog).
  const log = stopLog(facts, standardRoot, host.checks, extraRoots, rules)
  if (log?.standard) deps.attachLog(log.file)
  else if (log) {
    // Until P9.10b such a stop kept no log at all, so a log that can't be made must not turn the stop into a start.
    try {
      deps.attachLog(log.file)
    } catch (err) {
      deps.line(`sync-folder guard: no log could be kept at ${log.file}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  const linked = facts.link === 'data-folder' ? ', the folder is a link' : facts.link === 'higher-up' ? ', a folder above it is a link' : ''
  deps.line(`sync-folder guard stopped start-up (${decision.reason}${linked}): ${facts.root} is kept by ${facts.program} (${facts.syncRoot})`)
  const plan = stopPlan(facts, { standardRoot, override: override !== null, pointerFile: p.join(standardRoot, DATA_LOCATION_FILE) }, host, rules)
  const choice = await deps.ask({ message, detail: plan.detail, choices: plan.choices })
  if (choice === 'own-folder' && plan.ownFolder) {
    deps.line(`sync-folder guard: ${GUARD_CHOICES['own-folder']} chosen`)
    deps.line(`sync-folder guard: ${plan.ownFolder()}`)
    deps.restart()
    return 'restart'
  }
  deps.line('sync-folder guard: Quit chosen; nothing was changed')
  deps.quit()
  return 'quit'
}

/** Where a stop is logged: the file, and whether it is in this PC's standard folder, as before P9.10b, or in its local one. */
interface StopLog {
  file: string
  standard: boolean
}

/**
 * Where the log of a stop goes (P9.10b): this PC's standard folder when the
 * stop is outside it, and otherwise this PC's local folder. Either is used
 * only when it is outside the stopped folder and its sync folder, no link is
 * on its path and no sync program keeps it, so nothing is written where a
 * link leads or a sync program would carry it: a standard folder that is the
 * link, is below one or is in the sync folder itself is passed over. Null
 * when neither will do. A fault while looking passes a folder over too,
 * because a stop holds whatever becomes of its record.
 */
function stopLog(facts: GuardFacts, standardRoot: string, checks: SyncGuardDeps, extraRoots: readonly string[], rules: PathRules): StopLog | null {
  const { p, windows, clean, same, within, realOf } = rules
  /** The log's file in the folder `name` gives, when the log may be kept there; null when not, or when looking failed. */
  const fileIn = (name: () => string): string | null => {
    try {
      const folder = name()
      const at = clean(folder)
      if (!p.isAbsolute(at) || [facts.root, facts.realPath, facts.syncRoot].some((kept) => within(at, kept))) return null
      const file = p.join(folder, 'logs', 'startup.log')
      // A network folder, taken as the decision takes one: no sync program keeps it, and looking would wait on the network.
      if (windows && isUncPath(at)) return file
      const real = realOf(at)
      if (windows && isUncPath(real)) return file
      if (!same(real, at)) return null
      const found = syncFolderOf(at, checks.probe)
      return !found.recognised && !found.error && extraSyncRoot(at, extraRoots, rules) === null ? file : null
    } catch {
      return null
    }
  }
  const standard = fileIn(() => standardRoot)
  if (standard !== null) return { file: standard, standard: true }
  const local = fileIn(() => p.join(localFolder(checks.probe, p), DATA_FOLDER_NAME))
  return local === null ? null : { file: local, standard: false }
}

/**
 * This PC's folder for what must stay on its own disk, which Windows never
 * roams and OneDrive's folder backup never moves: `%LOCALAPPDATA%` on
 * Windows, `~/Library/Logs` on a Mac, `$XDG_STATE_HOME` (or `~/.local/state`)
 * elsewhere.
 */
function localFolder(probe: SyncProbe, p: PlatformPath): string {
  const named = (probe.platform === 'win32' ? probe.env.LOCALAPPDATA : probe.platform === 'darwin' ? undefined : probe.env.XDG_STATE_HOME)?.trim()
  if (named && p.isAbsolute(named)) return named
  if (probe.platform === 'win32') return p.join(probe.home, 'AppData', 'Local')
  return probe.platform === 'darwin' ? p.join(probe.home, 'Library', 'Logs') : p.join(probe.home, '.local', 'state')
}

/** AETERNA_SYNC_ROOTS's folders, split as PATH is; none in an installed copy, which says so. */
function syncRootsIn(deps: RunSyncGuardDeps, p: PlatformPath): string[] {
  const given = deps.env.AETERNA_SYNC_ROOTS?.trim()
  if (!given) return []
  if (deps.packaged) {
    deps.line(SYNC_ROOTS_IGNORED_WARNING)
    return []
  }
  return given
    .split(p.delimiter)
    .map((s) => s.trim())
    .filter((s) => s !== '')
}

interface StopPlan {
  choices: readonly GuardChoice[]
  detail: string
  /** What Use this PC's own folder does, saying what it did; absent when only Quit is offered. */
  ownFolder?: () => string
}

const QUIT_CHANGES_NOTHING = 'Quit closes AETERNA CRM and changes nothing.'

/** The choices a stop offers, and what Use this PC's own folder then does (07 §40.3). */
function stopPlan(facts: GuardFacts, where: { standardRoot: string; override: boolean; pointerFile: string }, host: GuardHost, rules: PathRules): StopPlan {
  const { program } = facts
  const quitOnly = (steps: string): StopPlan => ({ choices: ['quit'], detail: `${steps} ${QUIT_CHANGES_NOTHING}` })
  const byHand = 'the administrator’s guide says how'

  if (facts.link === 'higher-up') {
    const link = linkAbove(facts.root, host.checks.probe, rules)
    return quitOnly(
      `${link} is a link into ${program}, made on this PC, and it isn’t AETERNA CRM’s to remove. To use AETERNA CRM here, close it on every PC, put ${link} back as an ordinary folder on this PC (${byHand}), then start it again.`
    )
  }
  if (where.override) return quitOnly('AETERNA_DATA_DIR names that folder. Clear it to use this PC’s own folder.')
  if (rules.same(facts.root, where.standardRoot)) {
    if (facts.link === 'data-folder') {
      return {
        choices: ['own-folder', 'quit'],
        detail: `Use this PC’s own folder removes the link at ${facts.root}, never what it points at, and restarts AETERNA CRM with an ordinary folder there. Nothing in ${facts.realPath} is changed. ${QUIT_CHANGES_NOTHING}`,
        ownFolder: () => {
          host.files.removeLink(facts.root)
          return `the link at ${facts.root} was removed; restarting with this PC’s own folder`
        }
      }
    }
    return quitOnly(
      `That folder is this PC’s own data folder, so AETERNA CRM can’t start here until it is moved out of ${program}. Close AETERNA CRM on the other PC, move the folder out of ${program} (${byHand}), then start it again.`
    )
  }
  if (rules.within(where.standardRoot, facts.root)) {
    return quitOnly(`This PC’s own data folder, ${where.standardRoot}, is inside that folder too, so it can’t be used either until it is moved out of ${program} (${byHand}).`)
  }
  return {
    choices: ['own-folder', 'quit'],
    detail: `Use this PC’s own folder sets the data folder setting aside and restarts AETERNA CRM with this PC’s own folder, ${where.standardRoot}. Nothing in ${facts.root} is changed. ${QUIT_CHANGES_NOTHING}`,
    ownFolder: () => {
      const stamp = host
        .now()
        .toISOString()
        .replace(/[-:]/g, '')
        .replace('T', '-')
        .slice(0, 15)
      let aside = `${where.pointerFile}.set-aside-${stamp}`
      for (let i = 2; host.files.exists(aside); i++) aside = `${where.pointerFile}.set-aside-${stamp}-${i}`
      host.files.rename(where.pointerFile, aside)
      return `the data folder setting was set aside as ${aside}; restarting with this PC’s own folder`
    }
  }
}

/** The highest folder above `root` that is a link: the one to undo by hand. */
function linkAbove(root: string, probe: SyncProbe, rules: PathRules): string {
  const { p, same } = rules
  let link = p.dirname(root)
  for (let at = p.dirname(root); ; ) {
    const real = probe.realPath(at)
    if (real !== null && same(real, at)) break
    if (real !== null) link = at
    const up = p.dirname(at)
    if (up === at) break
    at = up
  }
  return link
}

/** A message box as Electron's `dialog.showMessageBox` takes it, narrowed to what the guard asks. */
export interface GuardMessageBox {
  type: 'warning'
  title: string
  message: string
  detail: string
  buttons: string[]
  defaultId: number
  cancelId: number
  noLink: boolean
}

/** The question as a plain message box, Quit last and the default; any other answer counts as Quit. */
export function messageBoxQuestion(show: (box: GuardMessageBox) => Promise<{ response: number }>): (question: GuardQuestion) => Promise<GuardChoice> {
  return async (question) => {
    const quit = question.choices.length - 1
    const { response } = await show({
      type: 'warning',
      title: PRODUCT_NAME,
      message: question.message,
      detail: question.detail,
      buttons: question.choices.map((c) => GUARD_CHOICES[c]),
      defaultId: quit,
      cancelId: quit,
      noLink: true
    })
    return question.choices[response] ?? 'quit'
  }
}

/** The guard's changes on this PC's disk. */
export const hostGuardFiles: GuardFiles = {
  exists: existsSync,
  rename: renameSync,
  removeLink: (path) => {
    // A junction or a symbolic link; unlink refuses a folder in any case, so what the link points at is never touched.
    if (!lstatSync(path).isSymbolicLink()) throw new Error(`${path} is a folder, not a link, so it was left as it is`)
    unlinkSync(path)
  }
}

/** This PC, for `runSyncGuard`. */
export function hostGuardHost(keyStore: KeyProtector | null): GuardHost {
  return { self: thisComputer(), checks: hostSyncGuardDeps(keyStore), readPointer: readDataLocation, files: hostGuardFiles, now: () => new Date() }
}
