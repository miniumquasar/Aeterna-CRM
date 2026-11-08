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
