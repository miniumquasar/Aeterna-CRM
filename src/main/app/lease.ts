/**
 * The data folder's lease: one PC at a time (07 §15.3 item 1, OD-25).
 *
 * SQLite must not be opened by two machines at once on a shared folder, so
 * the PC that opens the data folder writes `data-lease.json` in its root —
 *
 *   { version: 1, pc, user, since, heartbeat }
 *
 * — refreshes its heartbeat every minute while the app is open and removes
 * it at exit. Start-up step 2 refuses a folder whose lease is fresh (a
 * heartbeat under 3 minutes old from another PC). A stale lease (that PC
 * crashed or lost the share) is taken over only after a confirmation. A lease
 * this PC left behind (a crash, or a relaunch that skipped the exit) is taken
 * back without asking: the single-instance lock already covers one PC.
 *
 * The lease is not a secret and holds no client data.
 */
import { hostname, userInfo } from 'node:os'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PlainError } from './plain-error'

export const LEASE_FILE = 'data-lease.json'
/** How often the holder writes a new heartbeat. */
export const LEASE_REFRESH_MS = 60_000
/** A heartbeat younger than this means the other PC still has the folder open. */
export const LEASE_FRESH_MS = 3 * 60_000

export interface DataLease {
  version: 1
  /** The computer's name. */
  pc: string
  /** The Windows user on it. */
  user: string
  /** When it opened the folder (ISO 8601). */
  since: string
  /** Its last sign of life (ISO 8601). */
  heartbeat: string
}

/** Who this app is: the PC and the person signed in to Windows. */
export interface LeaseHolder {
  pc: string
  user: string
}

/**
 *   none        no lease file
 *   own         a lease this PC wrote
 *   fresh       another PC's, with a heartbeat under 3 minutes old
 *   stale       another PC's, older than that (or dated in the future by more than that)
 *   unreadable  a file that isn't a lease
 */
export type LeaseState = 'none' | 'own' | 'fresh' | 'stale' | 'unreadable'

export interface LeaseReading {
  state: LeaseState
  lease: DataLease | null
}

export function leaseFile(root: string): string {
  return join(root, LEASE_FILE)
}

export function thisComputer(): LeaseHolder {
  let user = ''
  try {
    user = userInfo().username
  } catch {
    user = process.env.USERNAME ?? process.env.USER ?? ''
  }
  return { pc: hostname() || 'this PC', user: user || 'unknown' }
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const isTime = (v: unknown): v is string => isText(v) && !Number.isNaN(Date.parse(v))

/** A lease's text, or null when it isn't `{ version: 1, pc, user, since, heartbeat }`. */
export function parseLease(text: string): DataLease | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  const v = value as Partial<DataLease> | null
  if (!v || typeof v !== 'object' || v.version !== 1) return null
  if (!isText(v.pc) || typeof v.user !== 'string' || !isTime(v.since) || !isTime(v.heartbeat)) return null
  return { version: 1, pc: v.pc, user: v.user, since: v.since, heartbeat: v.heartbeat }
}

const samePc = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Reads the lease in `root` and says what it means for `self` at `now`. */
export function readLease(root: string, self: LeaseHolder, now: Date): LeaseReading {
  let text: string
  try {
    text = readFileSync(leaseFile(root), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'none', lease: null }
    throw new PlainError(`The data folder’s lease (${leaseFile(root)}) couldn’t be read: ${(err as Error).message}`, { cause: err })
  }
  const lease = parseLease(text)
  if (!lease) return { state: 'unreadable', lease: null }
  if (samePc(lease.pc, self.pc)) return { state: 'own', lease }
  const age = now.getTime() - Date.parse(lease.heartbeat)
  return { state: Math.abs(age) < LEASE_FRESH_MS ? 'fresh' : 'stale', lease }
}

/** Writes the lease through a temporary file, so a reader never sees half of one. */
export function writeLease(root: string, lease: DataLease): void {
  const file = leaseFile(root)
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(lease, null, 2)}\n`, 'utf8')
  try {
    renameSync(temp, file)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}

/** "PC-NAME (person) since 09:12 on 08/11/2026". */
export function describeLease(lease: DataLease): string {
  const since = new Date(lease.since)
  const time = since.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const date = since.toLocaleDateString('en-GB')
  return `${lease.pc}${lease.user ? ` (${lease.user})` : ''} since ${time} on ${date}`
}

/** Another PC has the folder open just now. */
export class LeaseInUseError extends PlainError {
  readonly lease: DataLease

  constructor(lease: DataLease) {
    super(
      `The data folder is in use on ${describeLease(lease)}. One PC at a time can use it. ` +
        'Close AETERNA CRM on that PC, then start it here again.'
    )
    this.name = 'LeaseInUseError'
    this.lease = lease
  }
}

/** The person chose not to take over a stale lease. */
export class LeaseNotTakenError extends PlainError {
  constructor() {
    super('The data folder was left to the PC that last had it open. Nothing has been changed.')
    this.name = 'LeaseNotTakenError'
  }
}

export interface AcquireLeaseOptions {
  self: LeaseHolder
  now: () => Date
  /** Asked before a stale or unreadable lease is replaced; `false` leaves it alone. */
  confirmTakeOver: (reading: LeaseReading) => boolean | Promise<boolean>
}

/** Takes the lease on `root`, or throws: fresh → LeaseInUseError; stale and declined → LeaseNotTakenError. */
export async function acquireLease(root: string, o: AcquireLeaseOptions): Promise<DataLease> {
  const reading = readLease(root, o.self, o.now())
  if (reading.state === 'fresh' && reading.lease) throw new LeaseInUseError(reading.lease)
  if (reading.state === 'stale' || reading.state === 'unreadable') {
    if (!(await o.confirmTakeOver(reading))) throw new LeaseNotTakenError()
    // The other PC may have come back while the question was open.
    const again = readLease(root, o.self, o.now())
    if (again.state === 'fresh' && again.lease) throw new LeaseInUseError(again.lease)
  }
  const at = o.now().toISOString()
  const lease: DataLease = { version: 1, pc: o.self.pc, user: o.self.user, since: at, heartbeat: at }
  writeLease(root, lease)
  return lease
}

/**
 * A new heartbeat on our lease. Returns false, writing nothing, when the file
 * is no longer ours (another PC took it over after we went quiet).
 */
export function refreshLease(root: string, lease: DataLease, now: Date): boolean {
  const reading = readLease(root, lease, now)
  if (reading.state !== 'own' && reading.state !== 'none') return false
  lease.heartbeat = now.toISOString()
  writeLease(root, lease)
  return true
}

/** Removes the lease at exit, only when it is still ours. */
export function releaseLease(root: string, self: LeaseHolder): void {
  try {
    if (readLease(root, self, new Date()).state === 'own') rmSync(leaseFile(root), { force: true })
  } catch {
    // Best effort at exit: a lease left behind goes stale, and this PC takes it back next time.
  }
}

export interface HeldLease {
  lease: DataLease
  /** Stops the heartbeat and removes the lease. Safe to call twice. */
  release: () => void
}

export interface HoldLeaseOptions extends AcquireLeaseOptions {
  /** A refresh that failed, or found the lease taken by another PC. */
  onProblem?: (message: string, err?: unknown) => void
  /** For tests: replaces setInterval. */
  every?: (fn: () => void, ms: number) => { stop: () => void }
}

const interval = (fn: () => void, ms: number): { stop: () => void } => {
  const timer = setInterval(fn, ms)
  timer.unref?.()
  return { stop: () => clearInterval(timer) }
}

/** Takes the lease, refreshes it every minute and gives the way to release it. */
export async function holdLease(root: string, o: HoldLeaseOptions): Promise<HeldLease> {
  const lease = await acquireLease(root, o)
  let lost = false
  const timer = (o.every ?? interval)(() => {
    if (lost) return
    try {
      if (!refreshLease(root, lease, o.now())) {
        lost = true
        o.onProblem?.('The data folder’s lease was taken over by another PC; this PC no longer refreshes it.')
      }
    } catch (err) {
      o.onProblem?.('The data folder’s lease couldn’t be refreshed just now; it will be tried again in a minute.', err)
    }
  }, LEASE_REFRESH_MS)
  let released = false
  return {
    lease,
    release: () => {
      if (released) return
      released = true
      timer.stop()
      if (!lost) releaseLease(root, lease)
    }
  }
}

/*
 * The strict lease for a network folder (07 §58.2 items 1 to 3, OD-106).
 * Nothing calls it yet: it waits for the `networkFolders` switch, and a local
 * root keeps the lease above.
 *
 * `data-lease.lock` is made with an exclusive create (`wx`), which the share's
 * server decides, not the PC's own cache:
 *
 *   { version: 1, pcId, pc, user, since, counter }
 *
 * "Own" means the same PC identity (§56.2), never the same computer name.
 * Today's `data-lease.json` is written beside it, carrying the id as well, so
 * that an older build on another PC finds the folder in use and refuses it.
 * The new lock is read back after LEASE_SETTLE_MS; anything but this PC's id
 * and `since` means another PC won.
 *
 * A lock the caller has been told is stale (P9.44 watches its counter) is
 * taken over once the person confirms. It is renamed aside to a name fixed by
 * the lock itself (`data-lease.lock.stale-<its pcId>-<its since and counter>`),
 * and that name is first claimed with `wx`, so of two PCs taking over the same
 * lock only one can move it. The lock is then created again with `wx`.
 */

export const LEASE_LOCK_FILE = 'data-lease.lock'
/** How long a new lock is left before it is read back (*proposed*, 07 §58.2 item 2). */
export const LEASE_SETTLE_MS = 2_000
/** A lock that vanishes between the create and the read (another PC setting it aside) is tried again this often. */
const LOCK_ATTEMPTS = 3

/** Who this app is on a network folder: the PC's identity (P9.42), its name and the person. */
export interface StrictLeaseHolder extends LeaseHolder {
  pcId: string
}

export interface LeaseLock {
  version: 1
  /** The PC's identity (§56.2): what "own" means. */
  pcId: string
  /** The computer's name, for the message another PC shows. */
  pc: string
  user: string
  /** When it took the lock (ISO 8601). */
  since: string
  /** Moved on by the holder's heartbeat (P9.44); its silence, not a clock, makes the lock stale. */
  counter: number
}

/**
 *   none        no lock
 *   lock        a lock (another PC's or this one's)
 *   unreadable  a file that isn't a lock: one being written just now, or a damaged one
 */
export type LeaseLockReading = { state: 'none' } | { state: 'unreadable' } | { state: 'lock'; lock: LeaseLock }

export interface StrictLease {
  lock: LeaseLock
  /** Today's lease, written beside the lock for older builds. */
  lease: DataLease
}

/** The points where the folder is read or changed; tests pause there to interleave two PCs. */
export type StrictLeaseStep = 'create' | 'read' | 'read-again' | 'claim' | 'set-aside' | 'create-again' | 'older-build' | 'write-lease' | 'read-back'

export interface AcquireStrictLeaseOptions {
  self: StrictLeaseHolder
  now: () => Date
  /** Another PC's lock the caller has been told is stale. Only this lock, unchanged, is ever taken over. */
  stale?: LeaseLock | null
  /** Asked before the stale lock is set aside; `false` leaves it alone. */
  confirmTakeOver: (lock: LeaseLock) => boolean | Promise<boolean>
  /** How long the new lock is left before it is read back; LEASE_SETTLE_MS unless a test passes less. */
  settleMs?: number
  /** For tests: replaces the timer for the settle. */
  wait?: (ms: number) => Promise<void>
  /** For tests: awaited before each step on the folder. */
  step?: (step: StrictLeaseStep) => void | Promise<void>
}

export function leaseLockFile(root: string): string {
  return join(root, LEASE_LOCK_FILE)
}

/** Where a lock is set aside when it is taken over: named by the lock, so two PCs taking over one lock contend for one name. */
export function setAsideLockFile(root: string, lock: LeaseLock): string {
  const stamp = new Date(lock.since).toISOString().replace(/[-:.]/g, '')
  return `${leaseLockFile(root)}.stale-${lock.pcId}-${stamp}-${lock.counter}`
}

const PC_ID = /^[0-9A-Za-z]{1,64}$/

/** A lock's text, or null when it isn't `{ version: 1, pcId, pc, user, since, counter }`. */
export function parseLeaseLock(text: string): LeaseLock | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  const v = value as Partial<LeaseLock> | null
  if (!v || typeof v !== 'object' || v.version !== 1) return null
  if (typeof v.pcId !== 'string' || !PC_ID.test(v.pcId) || !isText(v.pc) || typeof v.user !== 'string' || !isTime(v.since)) return null
  if (typeof v.counter !== 'number' || !Number.isSafeInteger(v.counter) || v.counter < 0) return null
  return { version: 1, pcId: v.pcId, pc: v.pc, user: v.user, since: v.since, counter: v.counter }
}

function readLockFile(file: string): LeaseLockReading {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'none' }
    throw new PlainError(`The data folder’s lock (${file}) couldn’t be read: ${(err as Error).message}`, { cause: err })
  }
  const lock = parseLeaseLock(text)
  return lock ? { state: 'lock', lock } : { state: 'unreadable' }
}

/** Reads `data-lease.lock` in `root`, each time through a new handle. */
export function readLeaseLock(root: string): LeaseLockReading {
  return readLockFile(leaseLockFile(root))
}

const sameLock = (a: LeaseLock, b: LeaseLock): boolean => a.pcId === b.pcId && a.since === b.since && a.counter === b.counter
const isMine = (r: LeaseLockReading, mine: LeaseLock): boolean => r.state === 'lock' && r.lock.pcId === mine.pcId && r.lock.since === mine.since
const lockText = (lock: LeaseLock): string => `${JSON.stringify(lock, null, 2)}\n`

/** The lock as a lease, for LeaseInUseError's message. A lock has no heartbeat time: its counter is its sign of life. */
const lockAsLease = (lock: LeaseLock): DataLease => ({ version: 1, pc: lock.pc, user: lock.user, since: lock.since, heartbeat: lock.since })

/** Creates `file` holding `text` only when there is no such file; false when there is one. */
function createExclusive(file: string, text: string): boolean {
  try {
    writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' })
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw new PlainError(`The data folder’s lock (${file}) couldn’t be made: ${(err as Error).message}`, { cause: err })
  }
}

/** Whoever has the folder now, as best it can be said: the lock, else today's lease, else "another PC". */
function currentHolder(root: string, now: Date): DataLease {
  try {
    const r = readLeaseLock(root)
    if (r.state === 'lock') return lockAsLease(r.lock)
  } catch {
    // Fall back to today's lease.
  }
  try {
    const lease = parseLease(readFileSync(leaseFile(root), 'utf8'))
    if (lease) return lease
  } catch {
    // Nothing more to say about the holder.
  }
  const at = now.toISOString()
  return { version: 1, pc: 'another PC', user: '', since: at, heartbeat: at }
}

/** The id a lease file carries when a build with the strict lease wrote it; null for an older build's. */
function leaseFilePcId(text: string): string | null {
  try {
    const v = JSON.parse(text) as { pcId?: unknown } | null
    return v && typeof v.pcId === 'string' ? v.pcId : null
  } catch {
    return null
  }
}

/**
 * A fresh lease from an older build on another PC: it writes only
 * `data-lease.json` and never looks at the lock, so it holds the folder. A
 * lease carrying an id comes from a build that keeps a lock beside it.
 */
function olderBuildLease(root: string, self: LeaseHolder, now: Date): DataLease | null {
  let text: string
  try {
    text = readFileSync(leaseFile(root), 'utf8')
  } catch {
    return null
  }
  const lease = parseLease(text)
  if (!lease || samePc(lease.pc, self.pc) || leaseFilePcId(text) !== null) return null
  return Math.abs(now.getTime() - Date.parse(lease.heartbeat)) < LEASE_FRESH_MS ? lease : null
}

/** Removes the lock only while it is still `mine`. */
function removeLockIfMine(root: string, mine: LeaseLock): void {
  try {
    if (isMine(readLeaseLock(root), mine)) rmSync(leaseLockFile(root), { force: true })
  } catch {
    // Left behind, it is this PC's own and taken back next time.
  }
}

/** Removes today's lease only while it is the one written beside `mine`. */
function removeLeaseFileIfMine(root: string, mine: LeaseLock): void {
  try {
    const text = readFileSync(leaseFile(root), 'utf8')
    if (leaseFilePcId(text) === mine.pcId && parseLease(text)?.since === mine.since) rmSync(leaseFile(root), { force: true })
  } catch {
    // Not there, or not readable: nothing of this PC's to remove.
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

type Step = (name: StrictLeaseStep) => Promise<void>

const newLock = (o: AcquireStrictLeaseOptions): LeaseLock => ({
  version: 1,
  pcId: o.self.pcId,
  pc: o.self.pc,
  user: o.self.user,
  since: o.now().toISOString(),
  counter: 0
})

/**
 * Takes the strict lease on `root`, or throws: another PC's lock, a fresh
 * lease from an older build, or a race lost → LeaseInUseError; a take-over
 * declined → LeaseNotTakenError.
 */
export async function acquireStrictLease(root: string, o: AcquireStrictLeaseOptions): Promise<StrictLease> {
  const file = leaseLockFile(root)
  const step: Step = async (name) => {
    await o.step?.(name)
  }
  for (let attempt = 1; attempt <= LOCK_ATTEMPTS; attempt++) {
    await step('create')
    const mine = newLock(o)
    if (createExclusive(file, lockText(mine))) return settle(root, mine, o, step)
    await step('read')
    const found = readLockFile(file)
    if (found.state === 'none') continue
    // A lock being written just now, or a damaged one: the folder is in use.
    if (found.state === 'unreadable') throw new LeaseInUseError(currentHolder(root, o.now()))
    const theirs = found.lock
    if (theirs.pcId !== o.self.pcId) {
      if (!o.stale || !sameLock(theirs, o.stale)) throw new LeaseInUseError(lockAsLease(theirs))
      if (!(await o.confirmTakeOver(theirs))) throw new LeaseNotTakenError()
      // The other PC may have come back, or been taken over, while the question was open.
      await step('read-again')
      const again = readLockFile(file)
      if (again.state === 'none') continue
      if (again.state !== 'lock' || !sameLock(again.lock, theirs)) throw new LeaseInUseError(currentHolder(root, o.now()))
    }
    // A stale lock, confirmed, or one this PC left behind (a crash): taken back without asking.
    return takeOver(root, theirs, o, step)
  }
  throw new LeaseInUseError(currentHolder(root, o.now()))
}

/** Sets `theirs` aside under its own name, claimed first with `wx`, and creates this PC's lock again with `wx`. */
async function takeOver(root: string, theirs: LeaseLock, o: AcquireStrictLeaseOptions, step: Step): Promise<StrictLease> {
  const file = leaseLockFile(root)
  const aside = setAsideLockFile(root, theirs)
  await step('claim')
  const claim = `${JSON.stringify({ version: 1, claim: true, pcId: o.self.pcId, at: o.now().toISOString() })}\n`
  // A claim this PC made before (it stopped half-way) is still its own.
  if (!createExclusive(aside, claim) && claimedBy(aside) !== o.self.pcId) throw new LeaseInUseError(currentHolder(root, o.now()))
  await step('set-aside')
  let moved = true
  try {
    renameSync(file, aside)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new PlainError(`The data folder’s old lock (${file}) couldn’t be set aside: ${(err as Error).message}`, { cause: err })
    }
    moved = false
  }
  if (moved) {
    const set = readLockFile(aside)
    // Its holder moved it on after it was judged stale: it is alive, so it is given back.
    if (set.state !== 'lock' || !sameLock(set.lock, theirs)) giveBack(root, aside, set, o.now())
  }
  await step('create-again')
  const mine = newLock(o)
  if (!createExclusive(file, lockText(mine))) throw new LeaseInUseError(currentHolder(root, o.now()))
  return settle(root, mine, o, step)
}

/** The PC named by a claim on a set-aside name, or null when the name holds a lock or nothing readable. */
function claimedBy(aside: string): string | null {
  try {
    const v = JSON.parse(readFileSync(aside, 'utf8')) as { claim?: unknown; pcId?: unknown } | null
    return v && v.claim === true && typeof v.pcId === 'string' ? v.pcId : null
  } catch {
    return null
  }
}

/** Puts back a live lock moved aside by mistake, only where no lock has been made since, then throws. */
function giveBack(root: string, aside: string, set: LeaseLockReading, now: Date): never {
  try {
    if (createExclusive(leaseLockFile(root), readFileSync(aside, 'utf8'))) rmSync(aside, { force: true })
  } catch {
    // The lock stays aside; its holder finds it gone at its next heartbeat.
  }
  throw new LeaseInUseError(set.state === 'lock' ? lockAsLease(set.lock) : currentHolder(root, now))
}

/** Writes today's lease beside the new lock, waits, and reads the lock back. */
async function settle(root: string, mine: LeaseLock, o: AcquireStrictLeaseOptions, step: Step): Promise<StrictLease> {
  await step('older-build')
  const older = olderBuildLease(root, o.self, o.now())
  if (older) {
    removeLockIfMine(root, mine)
    throw new LeaseInUseError(older)
  }
  const lease: DataLease = { version: 1, pc: mine.pc, user: mine.user, since: mine.since, heartbeat: mine.since }
  await step('write-lease')
  const beside: DataLease & { pcId: string } = { ...lease, pcId: mine.pcId }
  writeLease(root, beside)
  await (o.wait ?? sleep)(o.settleMs ?? LEASE_SETTLE_MS)
  await step('read-back')
  const back = readLeaseLock(root)
  if (isMine(back, mine)) return { lock: mine, lease }
  removeLeaseFileIfMine(root, mine)
  throw new LeaseInUseError(back.state === 'lock' ? lockAsLease(back.lock) : currentHolder(root, o.now()))
}

/*
 * Holding and watching the strict lease (07 §58.2 items 4 and 5; P9.44).
 * Nothing calls these yet either.
 *
 * The holder moves its lock's counter on every minute, through a temporary
 * name, while the lock is still its own, and refreshes today's lease beside
 * it for older builds. Another PC judges the holder silent by that counter
 * alone, watched for 75 seconds of its own monotonic clock (`watchLease`):
 * two PCs' clocks are never compared. A lock found no longer this PC's is
 * lost at once: `onLost` is called once, before anything more is written,
 * and the heartbeat stops. `check()` gives the same answer on demand, for
 * the lease gate (P9.50) and the jobs (P9.51).
 */

/** How long another PC's counter must stay still, by this PC's monotonic clock, before its lock is stale (07 §58.2 item 4). */
export const LEASE_SILENT_MS = 75_000
/** How often a watched lock is read (*proposed*). */
export const LEASE_WATCH_MS = 5_000

/** `held` while the lock is still this PC's; `lost` from the first time it isn't, for good. */
export type StrictLeaseCheck = 'held' | 'lost'

export interface HoldStrictLeaseOptions extends AcquireStrictLeaseOptions {
  /**
   * Called once, before anything more is written, when the lease is found
   * lost: with whoever has the folder in its place, or null when that can't
   * be said (no lock, one that can't be read, or the folder out of reach).
   */
  onLost?: (holder: DataLease | null) => void
  /** A heartbeat that couldn't read or write the folder just now; it is tried again in a minute. */
  onProblem?: (message: string, err?: unknown) => void
  /** For tests: replaces setInterval. */
  every?: (fn: () => void, ms: number) => { stop: () => void }
}

export interface HeldStrictLease extends StrictLease {
  /** Reads the lock: `held` while it is still this PC's, else `lost`, and the lease is lost from then on. Never throws. */
  check: () => StrictLeaseCheck
  /** Stops the heartbeat and lets the lock and today's lease go, each only while it is still this PC's. Safe to call twice. */
  release: () => void
}

/** Replaces `file` with `text` through a temporary name of this PC's own, so a reader never sees half of it. */
function replaceThrough(file: string, text: string, pcId: string): void {
  const temp = `${file}.${pcId}.tmp`
  writeFileSync(temp, text, 'utf8')
  try {
    renameSync(temp, file)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}

/**
 * Another PC's lease where this PC's should be beside its lock: an older
 * build that took the folder over (it never looks at the lock) or another
 * strict build's. Null when the file is this PC's, gone or not a lease, so
 * it may be written again. Throws when the file can't be read.
 */
function leaseTakenBeside(root: string, mine: LeaseLock): DataLease | null {
  let text: string
  try {
    text = readFileSync(leaseFile(root), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  const lease = parseLease(text)
  if (!lease) return null
  const pcId = leaseFilePcId(text)
  if (pcId === null) return samePc(lease.pc, mine.pc) ? null : lease
  return pcId === mine.pcId ? null : lease
}

/** True when another PC set `before` aside (P9.43's take-over) while this PC was moving its counter on. */
function setAsideWhileMoved(root: string, before: LeaseLock): boolean {
  try {
    const aside = readLockFile(setAsideLockFile(root, before))
    return aside.state === 'lock' && sameLock(aside.lock, before)
  } catch {
    return false
  }
}

/** Where this PC's lock is moved when it lets the folder go: a name only this lock has. */
function releasedLockFile(root: string, mine: LeaseLock): string {
  const stamp = new Date(mine.since).toISOString().replace(/[-:.]/g, '')
  return `${leaseLockFile(root)}.released-${mine.pcId}-${stamp}`
}

/**
 * Lets this PC's lock go only while it is still its own: it is renamed aside
 * to a name of its own, read there, and removed. A lock that another PC made
 * in the meantime, moved by mistake, is put back.
 */
function letLockGo(root: string, mine: LeaseLock): void {
  try {
    if (!isMine(readLeaseLock(root), mine)) return
    const aside = releasedLockFile(root, mine)
    renameSync(leaseLockFile(root), aside)
    if (isMine(readLockFile(aside), mine) || createExclusive(leaseLockFile(root), readFileSync(aside, 'utf8'))) rmSync(aside, { force: true })
  } catch {
    // Left behind, it goes silent: another PC may take it over, and this PC takes it back without asking.
  }
}

/**
 * Takes the strict lease (P9.43), moves its counter on every minute while
 * the lock is still this PC's, and gives the way to check and release it.
 */
export async function holdStrictLease(root: string, o: HoldStrictLeaseOptions): Promise<HeldStrictLease> {
  const held = await acquireStrictLease(root, o)
  const { lock, lease } = held
  let lost = false
  let released = false
  let timer: { stop: () => void } | null = null

  const problem = (message: string, err?: unknown): void => {
    try {
      o.onProblem?.(message, err)
    } catch {
      // A report that fails changes nothing about the lease.
    }
  }
  const lose = (holder: DataLease | null): void => {
    if (lost) return
    lost = true
    timer?.stop()
    try {
      o.onLost?.(holder)
    } catch (err) {
      problem('The data folder’s lease was lost, and telling the app about it failed.', err)
    }
  }
  const holderOf = (found: LeaseLockReading): DataLease | null => (found.state === 'lock' ? lockAsLease(found.lock) : null)

  const beat = (): void => {
    if (lost || released) return
    let taken: DataLease | null
    try {
      const found = readLeaseLock(root)
      if (!isMine(found, lock)) {
        lose(holderOf(found))
        return
      }
      taken = leaseTakenBeside(root, lock)
    } catch (err) {
      problem('The data folder’s lock couldn’t be read just now; it will be tried again in a minute.', err)
      return
    }
    if (taken) {
      lose(taken)
      return
    }
    const before: LeaseLock = { ...lock }
    try {
      replaceThrough(leaseLockFile(root), lockText({ ...lock, counter: lock.counter + 1 }), lock.pcId)
    } catch (err) {
      problem('The data folder’s lock couldn’t be moved on just now; it will be tried again in a minute.', err)
      return
    }
    // Another PC took the lock over as it was moved on, so the lock now in place may have been written over that PC's.
    if (setAsideWhileMoved(root, before)) {
      lose(null)
      return
    }
    lock.counter = before.counter + 1
    const at = o.now().toISOString()
    try {
      replaceThrough(leaseFile(root), `${JSON.stringify({ ...lease, heartbeat: at, pcId: lock.pcId }, null, 2)}\n`, lock.pcId)
      lease.heartbeat = at
    } catch (err) {
      problem('The data folder’s lease couldn’t be refreshed just now; it will be tried again in a minute.', err)
    }
  }

  timer = (o.every ?? interval)(beat, LEASE_REFRESH_MS)
  if (lost) timer.stop()

  return {
    lock,
    lease,
    check: () => {
      if (lost || released) return 'lost'
      let found: LeaseLockReading
      try {
        found = readLeaseLock(root)
      } catch {
        lose(null)
        return 'lost'
      }
      if (isMine(found, lock)) return 'held'
      lose(holderOf(found))
      return 'lost'
    },
    release: () => {
      if (released) return
      released = true
      timer?.stop()
      letLockGo(root, lock)
      removeLeaseFileIfMine(root, lock)
    }
  }
}

/**
 *   none        no lock
 *   unreadable  a file that isn't a lock, or the folder out of reach
 *   own         a lock with this PC's id
 *   checking    another PC's lock whose counter hasn't been seen to move yet, for up to 75 seconds
 *   fresh       another PC's lock seen to change, its counter moved within the last 75 seconds
 *   stale       another PC's lock whose counter hasn't moved for 75 seconds
 */
export type LeaseWatchState = 'none' | 'unreadable' | 'own' | 'checking' | 'fresh' | 'stale'

export interface LeaseWatchReading {
  state: LeaseWatchState
  /** The lock read; null for `none` and `unreadable`. For `stale`, the lock to pass to `acquireStrictLease` as `stale`. */
  lock: LeaseLock | null
}

export interface WatchLeaseOptions {
  self: Pick<StrictLeaseHolder, 'pcId'>
  /** This PC's monotonic clock in milliseconds: `performance.now` unless a test passes its own. */
  monotonic?: () => number
  /** Called with each reading unlike the one before it (another state, or another lock). */
  onChange?: (reading: LeaseWatchReading) => void
  /** How often the lock is read; LEASE_WATCH_MS unless a test passes its own. */
  pollMs?: number
  /** For tests: replaces setInterval. */
  every?: (fn: () => void, ms: number) => { stop: () => void }
}

export interface LeaseWatch {
  /** Reads the lock now and says what it means. Never throws. */
  read: () => LeaseWatchReading
  /** The last reading, without reading again. */
  current: () => LeaseWatchReading
  /** Stops reading the lock. Safe to call twice. */
  stop: () => void
}

const sameReading = (a: LeaseWatchReading, b: LeaseWatchReading): boolean =>
  a.state === b.state && (a.lock === null || b.lock === null ? a.lock === b.lock : sameLock(a.lock, b.lock))

/**
 * Watches the lock in `root`. A lock is judged stale only when it hasn't
 * changed for LEASE_SILENT_MS of this PC's monotonic clock, counted from the
 * last change seen (or from the first reading); any change it is seen to make,
 * its counter moved on or another lock in its place, is a sign of life. The
 * lock's own times are never compared with this PC's clock.
 */
export function watchLease(root: string, o: WatchLeaseOptions): LeaseWatch {
  const clock = o.monotonic ?? (() => performance.now())
  /** The last lock read; null for none; undefined until a first one is read. */
  let seen: LeaseLock | null | undefined
  let lifeAt = clock()
  let alive = false

  const judge = (): LeaseWatchReading => {
    let found: LeaseLockReading
    try {
      found = readLeaseLock(root)
    } catch {
      found = { state: 'unreadable' }
    }
    const t = clock()
    if (found.state === 'unreadable') return { state: 'unreadable', lock: null }
    if (found.state === 'none') {
      seen = null
      return { state: 'none', lock: null }
    }
    const lock = found.lock
    if (seen === undefined) {
      seen = lock
      lifeAt = t
    } else if (seen === null || !sameLock(seen, lock)) {
      seen = lock
      lifeAt = t
      alive = true
    }
    if (lock.pcId === o.self.pcId) return { state: 'own', lock }
    if (t - lifeAt >= LEASE_SILENT_MS) return { state: 'stale', lock }
    return { state: alive ? 'fresh' : 'checking', lock }
  }

  let last = judge()
  const read = (): LeaseWatchReading => {
    const reading = judge()
    const changed = !sameReading(reading, last)
    last = reading
    if (changed) {
      try {
        o.onChange?.(reading)
      } catch {
        // The watch goes on; the caller can read `current()`.
      }
    }
    return reading
  }
  let stopped = false
  const timer = (o.every ?? interval)(() => {
    if (!stopped) read()
  }, o.pollMs ?? LEASE_WATCH_MS)

  return {
    read,
    current: () => last,
    stop: () => {
      if (stopped) return
      stopped = true
      timer.stop()
    }
  }
}
