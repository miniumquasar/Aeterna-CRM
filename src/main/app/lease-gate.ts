/**
 * The lease gate (07 §58.2 item 5, §62 row 7; P9.50): on a network folder
 * with the `networkFolders` switch on, the strict lease is checked before a
 * write, and the practice's data is closed the moment the lease is lost.
 *
 * `leaseGate(lease, o)` is a `DispatchGate` (src/main/ipc/registry.ts):
 *
 *  - Before a `write` channel it calls the strict lease's `check()`
 *    (src/main/app/lease.ts, P9.44) when its last check is more than
 *    LEASE_CHECK_MS old by this PC's monotonic clock (`performance.now`), the
 *    first write always; `held` lets the call through. Reads aren't checked:
 *    the lease's heartbeat and its `onLost` cover them.
 *  - `lost`, from that check or from the lease's `onLost` (`gate.lost`),
 *    closes the data once: Part E's controller is told nothing opens again,
 *    the jobs stop, the connection is detached from the database gate whose
 *    handle the app holds (src/main/db/gate.ts) and closed without a
 *    checkpoint (a network root has no WAL to fold back), the windows'
 *    session bindings are dropped, and a native message says who has the
 *    data now, in §62 row 7's words.
 *  - From then every call that needs the database answers `unavailable`
 *    with the same words; the channels that need none (§53.8,
 *    NO_DATABASE_CHANNELS) run as today.
 *  - The share dropping in the middle of a session (§55.2, §62 row 8;
 *    P9.54a) closes the data the same way, once, in §55.2's words: the
 *    database gate's `onIoError` (src/main/db/gate.ts, P9.54) calls
 *    `connectionLost` at the first I/O error through its handle, which has
 *    detached and closed the connection by then. Whichever comes first, the
 *    lease lost or the I/O error, closes the data, and the other then
 *    changes nothing.
 *
 * Start-up uses two steps of it (src/main/index.ts). At the end of step 3,
 * `guardNetworkFolder` puts what step 3 holds (Part E's handle, or the raw
 * connection with `keep-open`) behind a database gate of its own, whose
 * handle the app then holds, and builds the lease gate on it; for today's
 * lease (a local root, or the switch off) it returns null and steps 3 and 6
 * are today's. At step 6, `composeGates` gives `dispatch` Part E's gate first
 * and the lease gate after it (§57.4), or the lease gate alone with
 * `keep-open`. Once the lease is lost the lease gate is asked first, so Part
 * E's gate never opens the file again for a call the lease gate refuses.
 * When Part E's gate makes a call wait for an opening (its `ready`: the
 * folder taken again at sign-in, P9.55), the lease gate is asked only once
 * that opening is over, so its check before a write reads the lease just taken.
 */
import { CHANNELS, type Channel } from '@shared/ipc/contract'
import { fail, type Result } from '@shared/ipc/result'
import { PRODUCT_NAME } from '@shared/product'
import type { Db } from '../db/connection'
import { createDatabaseGate, type DatabaseGate } from '../db/gate'
import type { DispatchGate } from '../ipc/registry'
import { NO_DATABASE_CHANNELS } from './auto-close'
import type { DataLease, StrictLeaseCheck } from './lease'
import type { Logger } from './logger'
import { isUncPath } from './paths'

/** How old the last check of the lease may be before a write checks it again, by this PC's monotonic clock (*proposed*, 07 §58.2 item 5). */
export const LEASE_CHECK_MS = 30_000

/** What the lease gate asks of the strict lease (HeldStrictLease, P9.44): `held` or `lost`, never a throw. */
export interface CheckedLease {
  check(): StrictLeaseCheck
}

export interface LeaseGateOptions {
  /** The database gate whose handle the app holds (`setDb`): its connection is detached and closed when the lease is lost. */
  database: DatabaseGate
  /** This PC's monotonic clock in milliseconds; `performance.now` unless a test passes its own. */
  clock?: () => number
  /** Stops the background jobs (`stopJobs`). */
  stopJobs(): void
  /** Tells Part E's controller that nothing opens again (its `quit`); without `keep-open` there is one. */
  stopReopening?(): void
  /** Drops the windows' session bindings (`clearSessionBindings`), so a call that needs no database runs as for a signed-out window. */
  forgetSessions?(): void
  /** Shows the native message (Electron's `dialog`). */
  show(message: string): void
  log: Logger
  /** The data root: the server of its UNC path names the folder in the words for an I/O error (§55.2, `shareLostMessage`). */
  root?: string
}

export type LeaseGateState = 'held' | 'lost'

export interface LeaseGate extends DispatchGate {
  /** `held` until the data is closed (the lease found lost, or an I/O error on the share), then `lost` for good. */
  readonly state: LeaseGateState
  /** The lease's `onLost`: closes the data once, naming whoever has the folder now (null when that can't be said). */
  lost(holder: DataLease | null): void
  /** The database gate's `onIoError` (P9.54a): closes the data once, in §55.2's words for a share that has dropped. */
  connectionLost(err: unknown): void
}

/** "*PC-NAME* has had the practice's data since *10:42*. Nothing more was saved here." (§62 row 7), or the words for a holder that can't be named. */
export function lostLeaseMessage(holder: DataLease | null): string {
  const saved = 'Nothing more was saved here.'
  if (!holder) return `This PC no longer has the practice’s data: its hold on the shared folder has gone. ${saved}`
  const since = new Date(holder.since)
  if (Number.isNaN(since.getTime())) return `${holder.pc} has the practice’s data now. ${saved}`
  return `${holder.pc} has had the practice’s data since ${since.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. ${saved}`
}

/** The server of a UNC path (`\\NAS\share\…`, `//NAS/share/…` or `\\?\UNC\NAS\share\…`); null for any other path. */
export function shareServer(root: string): string | null {
  if (!isUncPath(root)) return null
  const server = root
    .replace(/^[\\/]{2}\?[\\/]UNC[\\/]/i, '')
    .replace(/^[\\/]{2}/, '')
    .split(/[\\/]/)[0]
  return server || null
}

/**
 * "The connection to the practice’s folder on *NAS* was lost. Nothing more was saved. Close AETERNA CRM and start it
 * again once the folder is back." (§55.2, §62 row 8), *NAS* the server of the root's UNC path; for a root that
 * isn't one (a mapped drive, or AETERNA_ROOT_KIND), the practice’s shared folder.
 */
export function shareLostMessage(root: string | undefined): string {
  const server = root ? shareServer(root) : null
  const folder = server ? `the practice’s folder on ${server}` : 'the practice’s shared folder'
  return `The connection to ${folder} was lost. Nothing more was saved. Close ${PRODUCT_NAME} and start it again once the folder is back.`
}

/** Why the data closed, for the log: the lease lost, or the share unreachable. */
const LEASE_LOST = { after: 'after the lease was lost', why: 'this PC no longer holds the network folder’s lease' }
const SHARE_LOST = { after: 'after the network folder couldn’t be reached', why: 'the network folder couldn’t be reached' }

const NO_DATABASE: ReadonlySet<string> = new Set(NO_DATABASE_CHANNELS)

/** Checks the strict lease before a write, and closes the data once when it is lost. */
export function leaseGate(lease: CheckedLease, o: LeaseGateOptions): LeaseGate {
  const clock = o.clock ?? (() => performance.now())
  let state: LeaseGateState = 'held'
  let message = lostLeaseMessage(null)
  /** When the lease was last checked by this gate, by the monotonic clock; null before the first write. */
  let lastCheck: number | null = null

  /** Closes the data once, in `words`; `cause` says why in the log. */
  const closeOnce = (words: string, cause: typeof LEASE_LOST): void => {
    if (state === 'lost') return
    state = 'lost'
    message = words
    /** Each closing step by itself: one that fails is logged, and the rest still run. */
    const step = (name: string, run: () => void): void => {
      try {
        run()
      } catch (err) {
        o.log.error(`Closing the practice’s data ${cause.after}: ${name} failed; the rest went ahead.`, err)
      }
    }
    step('telling the closing controller nothing opens again', () => o.stopReopening?.())
    step('stopping the background jobs', () => o.stopJobs())
    // No checkpoint: another PC has the folder now, or the share can't be reached, and a network root keeps no WAL to
    // fold back. After an I/O error the database gate has detached and closed the connection already.
    step('closing the connection', () => o.database.detach()?.close())
    step('forgetting the windows’ sessions', () => o.forgetSessions?.())
    o.log.warn(`The practice’s data is closed: ${cause.why}. ${message}`)
    step('showing the message', () => o.show(message))
  }

  /** Reads the lock again when the last check is too old; a check that throws (none should) counts as lost. */
  const checkBeforeWrite = (): void => {
    const at = clock()
    if (lastCheck !== null && at - lastCheck <= LEASE_CHECK_MS) return
    lastCheck = at
    let found: StrictLeaseCheck
    try {
      found = lease.check()
    } catch (err) {
      o.log.error('The network folder’s lease couldn’t be checked, so it is taken as lost.', err)
      found = 'lost'
    }
    // A lease wired to `lost` as its onLost has closed the data already, naming the holder.
    if (found === 'lost') closeOnce(lostLeaseMessage(null), LEASE_LOST)
  }

  return {
    get state() {
      return state
    },
    lost(holder) {
      closeOnce(lostLeaseMessage(holder), LEASE_LOST)
    },
    connectionLost(err) {
      if (state === 'lost') return
      o.log.error('An I/O error on the network folder: the share can’t be reached, so the practice’s data closes here.', err)
      closeOnce(shareLostMessage(o.root), SHARE_LOST)
    },
    enter(channel) {
      if (state === 'held' && CHANNELS[channel].kind === 'write') checkBeforeWrite()
      if (state === 'held' || NO_DATABASE.has(channel)) return undefined
      return fail('unavailable', message)
    },
    leave() {
      // Nothing is held for a call.
    }
  }
}

/** What step 2 took, as far as the lease gate needs it (StartupLeaseHeld, src/main/startup/data-folder.ts). */
export type HeldForLeaseGate =
  | { readonly kind: 'today'; readonly choices: { readonly handlers: { readonly gates: readonly string[] } } }
  | { readonly kind: 'strict'; readonly lease: CheckedLease; readonly choices: { readonly handlers: { readonly gates: readonly string[] } } }

export interface GuardNetworkFolderOptions extends Omit<LeaseGateOptions, 'database'> {
  /** What step 3 holds as the database: Part E's handle, or the raw connection with `keep-open`. Open. */
  db: Db
  /** A line for the start-up log. */
  line?(message: string): void
}

export interface NetworkFolderGuard {
  /** The handle the app holds as its database from now on (`setDb`). */
  readonly handle: Db
  /** The lease gate, for step 6 (`composeGates`). */
  readonly gate: LeaseGate
}

/**
 * The end of step 3 for a network folder's strict lease: `o.db` behind a
 * database gate of its own and the lease gate on it. The database gate's
 * `onIoError` is the lease gate's `connectionLost`, so the first I/O error
 * through the handle the app holds closes the data in §55.2's words
 * (P9.54a). Null for today's lease (a local root, or the switch off), and
 * before step 2 took any.
 */
export function guardNetworkFolder(held: HeldForLeaseGate | null, o: GuardNetworkFolderOptions): NetworkFolderGuard | null {
  if (held?.kind !== 'strict' || !held.choices.handlers.gates.includes('lease')) return null
  const { db, line, ...rest } = o
  let gate: LeaseGate | null = null
  const database = createDatabaseGate({ onIoError: (err) => gate?.connectionLost(err) })
  database.attach(db)
  line?.('the network folder’s lease is checked before each write; the practice’s data closes here if another PC takes it')
  gate = leaseGate(held.lease, { ...rest, database })
  return { handle: database.handle, gate }
}

const LEFT_EARLY = 'The call stopped at the gates before it ran.'

type Waiting = Promise<Result<unknown> | undefined>

/**
 * Step 6's gate (§57.4): Part E's (`closed`) first and the lease gate after
 * it; either alone (the lease gate alone with `keep-open`); or none. Once the
 * lease is lost the lease gate is asked first. A gate that answers after the
 * first let the call in leaves the first with that answer.
 *
 * `ready` is passed on (P9.55b): when the first gate makes the call wait (an
 * opening that waits for the folder), the second is asked only once the wait
 * is over, and a refusal from either is then the call's answer; `dispatch`
 * leaves both with it, as for any call let in. Only Part E's gate waits, and
 * the lease gate holds nothing for a call, so leaving it after a refusal
 * changes nothing. A wait the second gate gives is passed on as it is.
 */
export function composeGates(closed: DispatchGate | undefined, lease: LeaseGate | undefined): DispatchGate | undefined {
  if (!lease) return closed
  if (!closed) return lease
  /** What `ready` gives each call let in to wait, by sender and channel, in the order they came. */
  const waiting = new Map<string, Waiting[]>()
  const callKey = (channel: Channel, senderId: number): string => `${senderId} ${channel}`
  const wait = (channel: Channel, senderId: number, answer: Waiting): void => {
    const key = callKey(channel, senderId)
    const queue = waiting.get(key) ?? []
    queue.push(answer)
    waiting.set(key, queue)
  }
  return {
    enter(channel: Channel, senderId: number): Result<unknown> | undefined {
      const [first, second] = lease.state === 'lost' ? [lease, closed] : [closed, lease]
      const answer = first.enter(channel, senderId)
      if (answer) return answer
      let firstWait: Waiting | undefined
      try {
        firstWait = first.ready?.(channel, senderId)
      } catch (err) {
        first.leave(channel, senderId, fail('internal', LEFT_EARLY))
        throw err
      }
      if (firstWait) {
        // The second gate is asked once the first's wait is over: an opening that waits for the folder (P9.55).
        wait(
          channel,
          senderId,
          firstWait.then((early) => early ?? second.enter(channel, senderId) ?? second.ready?.(channel, senderId))
        )
        return undefined
      }
      let after: Result<unknown> | undefined
      try {
        after = second.enter(channel, senderId)
      } catch (err) {
        first.leave(channel, senderId, fail('internal', LEFT_EARLY))
        throw err
      }
      if (after) {
        first.leave(channel, senderId, after)
        return after
      }
      let secondWait: Waiting | undefined
      try {
        secondWait = second.ready?.(channel, senderId)
      } catch (err) {
        second.leave(channel, senderId, fail('internal', LEFT_EARLY))
        first.leave(channel, senderId, fail('internal', LEFT_EARLY))
        throw err
      }
      if (secondWait) wait(channel, senderId, secondWait)
      return undefined
    },
    ready(channel: Channel, senderId: number): Waiting | undefined {
      const key = callKey(channel, senderId)
      const queue = waiting.get(key)
      const answer = queue?.shift()
      if (queue && queue.length === 0) waiting.delete(key)
      return answer
    },
    leave(channel: Channel, senderId: number, result: Result<unknown>): void {
      try {
        lease.leave(channel, senderId, result)
      } finally {
        closed.leave(channel, senderId, result)
      }
    }
  }
}
