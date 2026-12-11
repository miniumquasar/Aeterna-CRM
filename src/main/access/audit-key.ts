/**
 * The audit MAC key (OD-12): 32 random bytes that key the audit hash chain
 * (src/main/access/audit.ts), kept in audit-key.json in the data folder,
 * sealed by the operating system's key store (Electron safeStorage, as the
 * database key; OD-11). It is never in the database file and never in the
 * clear, so someone holding only the database (and its key) can't recompute
 * a keyed entry.
 *
 *   { "version": 1, "wrappedKey": "<base64>", "createdAt": "…", "keyedFromId": 42 }
 *
 * `keyedFromId` is the id of the chain's switch-over entry, written once the
 * chain is keyed. A later start passes it to useAuditKey(), so a chain
 * rewritten without its switch-over reads `unkeyed` and no fresh switch-over
 * is recorded to cover it.
 *
 * Start-up calls startAuditKey() in step 3, after the migrations:
 *   - no file, and a key store: a new key is made and sealed, and the chain
 *     is keyed from now on;
 *   - no file, a key store, and a log that already holds a switch-over entry
 *     (its key file was made on another PC, or was removed): no key is made
 *     and no file written, since a new key would adopt that switch-over and
 *     call every keyed entry changed; the chain stays as it is, its keyed
 *     part reads "can't be checked here", and a start-up notice says the key
 *     file is missing. Putting the original file back keys it again;
 *   - no key store (Linux `basic_text`): the chain stays as it is;
 *   - a file this account can't unseal, or a damaged one: the chain stays as
 *     it is, the file is left alone (never replaced by a new key), and a
 *     start-up notice says the keyed part can't be checked on this PC;
 *   - a database whose newest entry is older than the recorded switch-over
 *     (a backup restored from before it): the recorded id is cleared and a
 *     fresh switch-over is recorded, with a start-up notice saying so.
 *
 * After a restore from another PC (07 §44.2, OD-86): when a restore that
 * changed the database key has been applied and its database opens, the
 * restore (src/main/backup/restore.ts) sets this PC's audit-key.json aside
 * and leaves the marker audit-key.after-restore.json beside it
 * (setAuditKeyAsideAfterRestore()), since this PC's key keyed nothing in the
 * restored log. With the marker, the next startAuditKey() makes a new key,
 * starts this PC's own stretch of the chain (startNewKeyedStretch()), keeps
 * its switch-over id in the file with `"keyedElsewhereBefore": true`, says
 * so in one notice and removes the marker. Later starts pass the flag to
 * useAuditKey(), so the entries keyed on the other PC are checked by their
 * links only. A file without the flag is read and written as before.
 *
 * On a shared network folder (07 §58.3, OD-108; with the networkFolders
 * switch on), several PCs write the log in turn, each under its own key.
 * Step 3 then passes `network` (this PC's identity id and computer name, and
 * whether step 2 took a new strict lease), and `file` is this PC's own key
 * file in its PC folder, beside the folder's database key and named by the
 * same digest (networkAuditKeyFile(), P9.46); an audit-key.json in the
 * network root is never read. The file records this PC's stretches
 * (`"stretches": [id, …]`, the ids of the switch-overs it recorded), which
 * are passed to useAuditKey() (P9.52). At each new lease this PC starts a
 * stretch of its own (startNewKeyedStretch(), naming the PC in the
 * switch-over's `after`, so audit_log gets no new column and its hash rules
 * don't change) unless the newest entry is already in one of its own
 * stretches. With no file there, a new key is made and sealed there and a
 * stretch started, even when the log already holds another PC's switch-over
 * (expected on a network folder, unlike a missing file in a local root),
 * with one start-up notice. The restore's marker and the check for a
 * database older than the switch-over belong to a local root: on a network
 * folder an older file is refused before this step (P9.53). Without
 * `network`, everything above is as it was.
 *
 * A network folder is also let go at the last sign-out and taken again at
 * the next sign-in, without a restart (P9.55). That is a new lease too: once
 * the reopened database has passed its checks, startNetworkStretchAgain()
 * applies the same rule with the key start-up gave the audit log (P9.55c).
 */
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { otherAccount, thisComputer } from '../app/os-words'
import { dataRootDigest, PC_KEYS_FOLDER, type RootProbe } from '../app/paths'
import type { Db } from '../db/connection'
import type { KeyProtector } from '../db/key-file'
import { removeWithRetry, renameWithRetry, writeFileAtomic } from '../system/atomic-write'
import { AUDIT_KEYED_ACTION, startKeyedChain, startNewKeyedStretch, useAuditKey, type StretchPc } from './audit'

/** The file's name in the data folder. */
export const AUDIT_KEY_FILE = 'audit-key.json'

/** The marker a restore from another PC leaves beside the file: the next start keys a new stretch (07 §44.2). */
export const AUDIT_KEY_AFTER_RESTORE = 'audit-key.after-restore.json'

/** Where the marker is, beside the audit key file. */
export function auditKeyAfterRestorePath(file: string): string {
  return join(dirname(file), AUDIT_KEY_AFTER_RESTORE)
}

/**
 * A network root's audit key file, with the networkFolders switch on (07
 * §58.3): in this PC's folder, beside the root's database key and named by
 * the same digest of the root's real path (dataRootDigest(), P9.46).
 */
export function networkAuditKeyFile(pcFolder: string, root: string, probe?: RootProbe): string {
  if (!pcFolder.trim()) throw new Error('A network folder’s audit key is kept in this PC’s folder, and no PC folder was given.')
  return join(pcFolder, PC_KEYS_FOLDER, `audit-key-${dataRootDigest(root, probe)}.json`)
}

interface AuditKeyFileContents {
  version: 1
  /** The 32-byte key, as 64 hex characters, sealed by the key store, in base64. */
  wrappedKey: string
  createdAt: string
  /** The switch-over entry's id, once the chain is keyed. */
  keyedFromId: number | null
  /** Written only when true: the keyed entries before `keyedFromId` were keyed on another PC (07 §44.2). */
  keyedElsewhereBefore?: true
  /** A network root's file only (07 §58.3): the switch-overs of this PC's own stretches, in order. */
  stretches?: number[]
}

export interface AuditKeyStartup {
  db: Db
  /** The full path of audit-key.json. */
  file: string
  /** The OS key store; null or unavailable: none. */
  protector: KeyProtector | null
  now: Date
  notice: (level: 'info' | 'warning', message: string) => void
  line: (message: string) => void
  /**
   * For a network root with the networkFolders switch on (07 §58.3): `file`
   * is then this PC's own (networkAuditKeyFile()), and this PC keys its own
   * stretches of the log. Absent: today's path, unchanged.
   */
  network?: NetworkAuditKey
}

/** What a network root's start needs to key this PC's own stretches (07 §58.3, OD-108). */
export interface NetworkAuditKey {
  /** This PC's identity id and computer name, as the strict lease names them; each of its switch-overs names them in its `after`. */
  pc: StretchPc
  /** True when step 2 took a new strict lease: this PC starts a stretch unless the newest entry is already in one of its own. */
  newLease: boolean
}

export type AuditKeyOutcome =
  /** The chain is keyed; `keyedFromId` is its switch-over (null only when it was rewritten without one). */
  | { state: 'keyed'; created: boolean; keyedFromId: number | null }
  /** No key store on this PC: the chain stays unkeyed. */
  | { state: 'no_key_store' }
  /** The file can't be unsealed or read here: the keyed part can't be checked. */
  | { state: 'locked' }
  /** No file, but the log is already keyed from `keyedFromId` (the earliest switch-over): no new key is made, and the keyed part can't be checked. */
  | { state: 'missing'; keyedFromId: number }

const HEX_KEY = /^[0-9a-f]{64}$/

function keyStore(protector: KeyProtector | null): KeyProtector | null {
  try {
    return protector?.available() ? protector : null
  } catch {
    return null
  }
}

function readContents(file: string): AuditKeyFileContents | null {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<AuditKeyFileContents>
    if (v.version !== 1 || typeof v.wrappedKey !== 'string' || v.wrappedKey === '' || typeof v.createdAt !== 'string') return null
    const keyedFromId = typeof v.keyedFromId === 'number' && Number.isInteger(v.keyedFromId) && v.keyedFromId > 0 ? v.keyedFromId : null
    const stretches = Array.isArray(v.stretches) && v.stretches.every((id) => Number.isInteger(id) && id > 0) ? { stretches: [...v.stretches] } : {}
    return { version: 1, wrappedKey: v.wrappedKey, createdAt: v.createdAt, keyedFromId, ...(v.keyedElsewhereBefore === true ? { keyedElsewhereBefore: true as const } : {}), ...stretches }
  } catch {
    return null
  }
}

/** Writes the file in full under a temporary name, flushed, then renames it into place. */
function writeContents(file: string, contents: AuditKeyFileContents): void {
  const temp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const fd = openSync(temp, 'wx', 0o600)
    try {
      writeSync(fd, `${JSON.stringify(contents, null, 2)}\n`)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}

function unseal(store: KeyProtector, contents: AuditKeyFileContents): Buffer | null {
  try {
    const hex = store.unprotect(Buffer.from(contents.wrappedKey, 'base64'))
    return HEX_KEY.test(hex) ? Buffer.from(hex, 'hex') : null
  } catch {
    return null
  }
}

/**
 * What start-up says when the key file is here but can't be unsealed or read.
 * A Mac gets its own words for the computer and the account
 * (src/main/app/os-words.ts), and its Keychain is named, since the Keychain
 * can refuse a copy of the app it doesn't know (07 §42.4). Every other
 * platform keeps the sentence it always had, byte for byte.
 */
export function lockedNotice(platform: NodeJS.Platform = process.platform): string {
  const keychain = platform === 'darwin' ? ', or the Mac’s Keychain didn’t let this copy of the app read it' : ''
  return (
    `The audit log’s key couldn’t be opened on ${thisComputer(platform)} (it was protected by ${otherAccount(platform)} or another computer${keychain}, or its file is damaged). ` +
    'The audit log still works, but its keyed entries can’t be checked here. The key file has not been changed.'
  )
}

const fmt = (n: number): string => n.toLocaleString('en-GB')

const missingNotice = (keyedFromId: number): string =>
  `The audit log is keyed from entry ${fmt(keyedFromId)} on, but its key file isn’t in this data folder (it was made on another PC, or the file was removed). ` +
  `The audit log still works, but entries ${fmt(keyedFromId)} on can’t be checked here. No new key was made.`

/** The log's earliest switch-over entry, found by its action and entity (never through the app_meta cache); null: the log isn't keyed. */
function earliestSwitchOver(db: Db): number | null {
  const row = db.prepare("SELECT id FROM audit_log WHERE action = ? AND entity = 'audit_log' ORDER BY id LIMIT 1").get(AUDIT_KEYED_ACTION) as { id: number } | undefined
  return row?.id ?? null
}

/** The log's newest switch-over entry, found as earliestSwitchOver() finds the earliest: the newest entry is in its stretch (null: none). */
function newestSwitchOver(db: Db): number | null {
  const row = db.prepare("SELECT id FROM audit_log WHERE action = ? AND entity = 'audit_log' ORDER BY id DESC LIMIT 1").get(AUDIT_KEYED_ACTION) as { id: number } | undefined
  return row?.id ?? null
}

const stampOf = (d: Date): string => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

function unusedName(base: string): string {
  let p = base
  for (let i = 2; existsSync(p); i++) p = `${base}-${i}`
  return p
}

/**
 * Called by a restore that changed the database key, once its database has
 * opened (07 §44.2): leaves the marker for the next start, then renames this
 * PC's audit-key.json (when there is one) to `aside`. The marker goes first:
 * with it, startAuditKey() sets aside a key file still there itself, so a
 * rename that fails, or a start cut off between the two, still ends in a new
 * stretch. Throws only when the marker can't be written, and then nothing
 * has changed.
 */
export function setAuditKeyAsideAfterRestore(file: string, aside: string, now: Date): void {
  writeFileAtomic(auditKeyAfterRestorePath(file), `${JSON.stringify({ version: 1, restoredAt: now.toISOString() })}\n`, { mode: 0o600 })
  if (!existsSync(file)) return
  try {
    renameWithRetry(file, aside)
  } catch {
    // The marker stays, and the next startAuditKey() sets the file aside.
  }
}

/**
 * With the marker (a restore from another PC): a new key, this PC's own
 * stretch, its switch-over id kept with the flag, one notice, and the marker
 * removed. A key file still there (a start cut off before the restore could
 * rename it) is set aside first, never overwritten; one that can't be moved
 * leaves everything as it is for the next start (null: carry on as before).
 */
function keyNewStretch(deps: AuditKeyStartup, store: KeyProtector | null, marker: string): AuditKeyOutcome | null {
  if (existsSync(deps.file)) {
    const aside = unusedName(`${deps.file}.set-aside-${stampOf(deps.now)}`)
    try {
      renameWithRetry(deps.file, aside)
    } catch {
      deps.line('audit key: a restore from another PC is waiting to be keyed, but the old key file couldn’t be set aside; tried again at the next start')
      return null
    }
    deps.line(`audit key: the key file still there after the restore was set aside as ${basename(aside)}`)
  }
  if (!store) {
    removeWithRetry(marker)
    deps.line('audit key: restored from another PC, and there is no OS key store on this PC; audit chain stays as restored')
    return { state: 'no_key_store' }
  }
  const key = randomBytes(32)
  const contents: AuditKeyFileContents = {
    version: 1,
    wrappedKey: store.protect(key.toString('hex')).toString('base64'),
    createdAt: deps.now.toISOString(),
    keyedFromId: null,
    keyedElsewhereBefore: true
  }
  writeContents(deps.file, contents)
  useAuditKey(key)
  const keyedBefore = deps.db.prepare("SELECT 1 FROM audit_log WHERE action = ? AND entity = 'audit_log' LIMIT 1").get(AUDIT_KEYED_ACTION) !== undefined
  const switchOver = startNewKeyedStretch(deps.db, deps.now) as number
  writeContents(deps.file, { ...contents, keyedFromId: switchOver })
  deps.notice(
    'info',
    keyedBefore && switchOver > 1
      ? `The audit log was keyed on another PC up to entry ${fmt(switchOver - 1)}. From entry ${fmt(switchOver)} it is keyed on this PC.`
      : `The audit log is keyed on this PC from entry ${fmt(switchOver)}.`
  )
  removeWithRetry(marker)
  deps.line(`audit key: restored from another PC; new key made and sealed, this PC’s stretch keyed from entry ${switchOver}`)
  return { state: 'keyed', created: true, keyedFromId: switchOver }
}

const NETWORK_NOTICE = 'This PC keys its own part of the practice’s audit log. Parts written on other PCs are checked there.'

/**
 * A network root's start (07 §58.3): this PC's own key in its PC folder, its
 * stretches from the file given to the audit log, and a stretch of its own
 * started at a new lease unless the newest entry is already in one of them.
 */
function startNetworkAuditKey(deps: AuditKeyStartup, store: KeyProtector | null, network: NetworkAuditKey): AuditKeyOutcome {
  let contents: AuditKeyFileContents | null
  let key: Buffer | null
  let created = false
  if (existsSync(deps.file)) {
    contents = readContents(deps.file)
    key = store && contents ? unseal(store, contents) : null
    if (!contents || !key) {
      deps.notice('warning', lockedNotice())
      deps.line('audit key: this PC’s key for the network folder is present but can’t be unsealed here; chain left as it is')
      return { state: 'locked' }
    }
  } else {
    if (!store) {
      deps.line('audit key: no OS key store on this PC; audit chain stays unkeyed')
      return { state: 'no_key_store' }
    }
    // Another PC's switch-over in the log is expected here: each PC keys its own stretches, so a new key adopts none of them.
    key = randomBytes(32)
    contents = { version: 1, wrappedKey: store.protect(key.toString('hex')).toString('base64'), createdAt: deps.now.toISOString(), keyedFromId: null, stretches: [] }
    mkdirSync(dirname(deps.file), { recursive: true })
    writeContents(deps.file, contents)
    created = true
    deps.notice('info', NETWORK_NOTICE)
    deps.line('audit key: made and sealed by the OS key store, in this PC’s folder for the network folder')
  }

  const stretches = [...new Set(contents.stretches ?? [])].sort((a, b) => a - b)
  useAuditKey(key, null, false, stretches)
  const newest = newestSwitchOver(deps.db)
  const inOwn = newest !== null && stretches.includes(newest)
  if (stretches.length > 0 && (inOwn || !network.newLease)) {
    if (!inOwn) deps.line('audit key: the newest audit entry isn’t in this PC’s stretches, and no new lease was taken; no stretch started')
    return { state: 'keyed', created, keyedFromId: stretches[stretches.length - 1] }
  }
  const switchOver = startNewKeyedStretch(deps.db, deps.now, network.pc) as number
  writeContents(deps.file, { ...contents, keyedFromId: switchOver, stretches: [...stretches, switchOver] })
  deps.line(`audit key: this PC’s stretch of the network folder’s audit log keyed from entry ${switchOver}`)
  return { state: 'keyed', created, keyedFromId: switchOver }
}

/** What the network folder taken again at a sign-in needs to start this PC's stretch (07 §58.3, P9.55c). */
export interface NetworkStretchAgain {
  /** The reopened database, checked and not yet attached: nothing of the new session has been written to it. */
  db: Db
  /** This PC's key file for the folder (networkAuditKeyFile()), the one start-up's step 3 keyed the log from. */
  file: string
  /** This PC's identity id and computer name, as the lease taken again names them. */
  pc: StretchPc
  now: Date
  line: (message: string) => void
}

/**
 * The rule startNetworkAuditKey() applies at a new lease, for the network
 * folder taken again at a sign-in after this PC let it go (P9.55): unless the
 * newest switch-over in the log is already one of this PC's own (the
 * stretches its key file records), it starts a stretch of its own, naming the
 * PC, and adds it to the file and to the list the audit log holds. Another PC
 * may have written to the folder meanwhile, and this PC's next entry must not
 * fall in that PC's stretch. The key is the one start-up gave the audit log,
 * kept while the data was closed, so nothing is unsealed again. With no key
 * there (no key store on this PC, or a file it couldn't open at start-up),
 * nothing is written. Returns the new switch-over's id, or null when none was
 * started. A failure to write the switch-over throws and leaves the log and
 * the file as they were; once it is written, a file that can't be read or
 * replaced is left as it is, and the stretch stands for this run.
 */
export function startNetworkStretchAgain(deps: NetworkStretchAgain): number | null {
  const contents = existsSync(deps.file) ? readContents(deps.file) : null
  const stretches = [...new Set(contents?.stretches ?? [])].sort((a, b) => a - b)
  const newest = newestSwitchOver(deps.db)
  if (newest !== null && stretches.includes(newest)) return null
  const switchOver = startNewKeyedStretch(deps.db, deps.now, deps.pc)
  if (switchOver === null) {
    deps.line('audit key: the network folder is taken again, and the audit log has no key on this PC; no stretch started')
    return null
  }
  try {
    if (!contents) throw new Error(`This PC’s audit key file (${deps.file}) can’t be read.`)
    writeContents(deps.file, { ...contents, keyedFromId: switchOver, stretches: [...stretches, switchOver] })
    deps.line(`audit key: the network folder is taken again; this PC’s stretch of its audit log keyed from entry ${switchOver}`)
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    deps.line(`audit key: the network folder is taken again; this PC’s stretch keyed from entry ${switchOver}, but its key file wasn’t updated (${why})`)
  }
  return switchOver
}

/** Loads (or, on first run, makes) the audit MAC key, gives it to the audit log, and keys the chain. */
export function startAuditKey(deps: AuditKeyStartup): AuditKeyOutcome {
  const store = keyStore(deps.protector)
  useAuditKey(null)
  if (deps.network) return startNetworkAuditKey(deps, store, deps.network)
  const marker = auditKeyAfterRestorePath(deps.file)
  if (existsSync(marker)) {
    const fresh = keyNewStretch(deps, store, marker)
    if (fresh) return fresh
  }
  let contents: AuditKeyFileContents | null
  let key: Buffer | null
  let created = false
  if (existsSync(deps.file)) {
    contents = readContents(deps.file)
    key = store && contents ? unseal(store, contents) : null
    if (!contents || !key) {
      deps.notice('warning', lockedNotice())
      deps.line('audit key: present but can’t be unsealed here; chain left as it is')
      return { state: 'locked' }
    }
  } else {
    if (!store) {
      deps.line('audit key: no OS key store on this PC; audit chain stays unkeyed')
      return { state: 'no_key_store' }
    }
    // Already keyed, and its key isn't here: a new key would adopt the switch-over and read every keyed entry as changed.
    const keyedFrom = earliestSwitchOver(deps.db)
    if (keyedFrom !== null) {
      deps.notice('warning', missingNotice(keyedFrom))
      deps.line(`audit key: no key file, but the chain is keyed from entry ${keyedFrom}; no new key made, chain left as it is`)
      return { state: 'missing', keyedFromId: keyedFrom }
    }
    key = randomBytes(32)
    contents = { version: 1, wrappedKey: store.protect(key.toString('hex')).toString('base64'), createdAt: deps.now.toISOString(), keyedFromId: null }
    writeContents(deps.file, contents)
    created = true
    deps.line('audit key: made and sealed by the OS key store')
  }

  let keyedFromId = contents.keyedFromId
  if (keyedFromId !== null) {
    const newest = (deps.db.prepare('SELECT max(id) AS id FROM audit_log').get() as { id: number | null }).id ?? 0
    if (newest < keyedFromId) {
      // Older than the switch-over: a backup restored from before the chain was keyed.
      deps.notice('info', `The audit log in this database is from before it was keyed (entry ${keyedFromId}), as in a restored backup. It is keyed again from now on.`)
      deps.line(`audit key: database older than switch-over ${keyedFromId}; keying it afresh`)
      keyedFromId = null
    }
  }
  const elsewhere = contents.keyedElsewhereBefore === true
  useAuditKey(key, keyedFromId, elsewhere)
  // Keyed elsewhere before this PC's stretch, and that stretch isn't in this database: any keyed entries in it are another PC's, so this PC starts its own again.
  const switchOver = elsewhere && keyedFromId === null ? startNewKeyedStretch(deps.db, deps.now) : startKeyedChain(deps.db, deps.now)
  if (switchOver !== null && switchOver !== contents.keyedFromId) {
    writeContents(deps.file, { ...contents, keyedFromId: switchOver })
    deps.line(`audit key: chain keyed from entry ${switchOver}`)
  }
  return { state: 'keyed', created, keyedFromId: switchOver ?? keyedFromId }
}
