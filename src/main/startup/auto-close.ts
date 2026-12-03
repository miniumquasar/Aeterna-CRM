/**
 * The closing controller (app/auto-close.ts, 07 §53.5 to §53.9) built from
 * the app's real parts, and the way back to today's behaviour: a file named
 * `keep-open` in the data folder (§53.11). Nothing imports this yet; P9.32
 * calls `buildAutoClose` at the end of start-up step 3 and switches it on.
 *
 * With `keep-open` there (whatever it holds), the builder returns null and
 * logs one line, and start-up goes on exactly as today: the raw connection in
 * `setDb`, no gate in `dispatch`, the jobs at step 9. Otherwise it attaches
 * the connection start-up opened, checked and migrated to a new database gate
 * and returns the gate's handle, for `setDb`, and the controller, wired to:
 *
 *  - the copy (§53.6 step 1): today's handlers for `auth.status`,
 *    `appearance.get`, `licence.status` and `dev.firstUser`, run once through
 *    the real `dispatch` (no gate) with a sender no window has, so each is the
 *    signed-out answer; with it, the automatic backup's due time and the last
 *    automatic backup's time (`automaticBackupDue`);
 *  - the jobs: `startJobs`, and `stopJobs` keeping `appearance.osTheme`, so
 *    the sign-in screen still follows the system's theme; a start-up that
 *    closes before anyone signs in starts that job alone (`startKept`), and
 *    the first sign-in the rest. Stopping writes first, as at quit, and
 *    Companies House's stop forgets its key (P9.25). `checkJobsWith` gives
 *    every later start of them step 9's `mayRun` (P9.51a; 07 §58.2 item 5),
 *    which a network folder's strict lease passes, so each run first checks
 *    that this PC still may write;
 *  - the forgetting of §53.6 step 6, each step tried by itself: the field
 *    keys, the backup key map, the windows' session bindings, HMRC's access
 *    tokens (their holders are kept), the Microsoft 365 access token and the
 *    opened copies of documents. The vault (P2.50a) and the password
 *    re-entry proofs are already cleared with each session; the audit key
 *    and the lease are kept on purpose;
 *  - the opening of §53.7: the key file read through the key store start-up
 *    set (`readDatabaseKey`), and the folder's journal choice as at start-up
 *    (WAL on a local folder, DELETE on a network root);
 *  - the backup check of §53.9: the due time from `automaticBackupDue`, then
 *    today's daily step (`dailyTick`) on the opened data, and the backup
 *    platform's desktop notice when the data can't be opened for it;
 *  - with `network`, a network folder's strict lease (P9.55a; 07 §58.2
 *    item 6, §56.4, §58.4): `networkFolderSteps` (app/auto-close.ts, P9.55)
 *    for the controller's `afterClose` and `beforeOpen`, so the folder is let
 *    go once the data has closed and taken again before it opens, with
 *    `holdStrictLease` on the data root (step 2's holder, no stale lock and no
 *    take-over, each loss logged as step 2 logs it and handed to `onLost`);
 *    the build's `lease` follows the lease taken last, and the gate passes the
 *    controller's `ready` on, so a call waits for an opening that waits for
 *    the folder. With this PC's audit key file too, an opening whose checks
 *    have passed starts this PC's own stretch of the audit log first, unless
 *    the newest is already its own (P9.55d; startNetworkStretchAgain, P9.55c).
 *
 * The controller's gate also words the sign-in screen's line (§53.10): while
 * the data is closed, the copied `auth.status` (and `auth.signOut`, which
 * answers as it does) carries `practiceData`, judged when it answers: `off`
 * while automatic backups are off, `overdue` once the due time remembered at
 * closing is over a day past, otherwise `on`, with the last automatic
 * backup's time. Without those facts (they couldn't be read) the answer is
 * the copy's, and the screen is today's.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { AuthStatus, PracticeDataStatus } from '@shared/contracts/auth'
import type { Result } from '@shared/ipc/result'
import { startNetworkStretchAgain } from '../access/audit-key'
import { createAutoClose, networkFolderSteps, OpeningError, type AutoCloseController, type BeforeOpenStep, type ClosingCopy, type CopiedSource, type FollowedLease } from '../app/auto-close'
import { describeLease, holdStrictLease, type DataLease, type HeldStrictLease, type StrictLeaseHolder } from '../app/lease'
import type { Logger } from '../app/logger'
import type { DataPaths } from '../app/paths'
import { forgetBackupKeys } from '../backup/environment'
import { backupPlatform } from '../backup/platform'
import { automaticBackupDue } from '../backup/service'
import type { Db } from '../db/connection'
import { createDatabaseGate } from '../db/gate'
import { readDatabaseKey } from '../db/key-file'
import { resetEmailAccess } from '../email/service'
import { emit as emitEvent, type Emit } from '../events'
import { dailyTick } from '../ipc/backup'
import { clearSessionBindings } from '../ipc/context'
import { forgetHmrcAccessTokens } from '../ipc/hmrc'
import { dispatch, type DispatchGate, type RegistryDeps } from '../ipc/registry'
import { startJobs, stopJobs, type JobContext } from '../jobs'
import { isReadOnly as licenceIsReadOnly } from '../licence/gate'
import { removeOpenedCopies } from '../records/comms/documents'
import { clearFieldCrypto } from '../security/field-crypto'

/** The way back to today's behaviour: a file of this name in the data folder, read once at start-up (07 §53.11, OD-97). */
export const KEEP_OPEN_FILE = 'keep-open'

/** The jobs that keep running while the data is closed (§53.6 step 2, §53.9): the theme listener, which never touches the database. */
export const KEPT_JOBS: readonly string[] = ['appearance.osTheme']

/** The sender the copy is taken with: no window has it (a window's id is a positive number), so no session is bound and each answer is the signed-out one. */
export const COPY_SENDER = -1

/** The sign-in screen's line turns to a warning once the automatic backup is this late (§53.10). */
export const BACKUP_OVERDUE_AFTER_MS = 24 * 60 * 60_000

/** The channels whose answers the copy holds, each run once through today's handler. */
const COPIED_SOURCES = Object.keys({
  'auth.status': true,
  'appearance.get': true,
  'licence.status': true,
  'dev.firstUser': true
} satisfies Record<CopiedSource, true>) as CopiedSource[]

export interface BuildAutoCloseDeps {
  /** The data folder, as start-up step 2 found it. */
  paths: Pick<DataPaths, 'root' | 'kind' | 'database' | 'keyFile'>
  /** The connection start-up step 3 opened, checked and migrated. With `keep-open` it is left exactly as it is. */
  db: Db
  /** The app's log; the controller writes under `auto-close`, the jobs under `jobs`. */
  log: Logger
  now?: () => Date
  emit?: Emit
  /** The licence's read-only gate, for the copy's calls (they only read). */
  isReadOnly?: () => boolean
  /** Hears the names of the jobs each start started (start-up's log line). */
  onJobsStarted?: (names: string[]) => void
  /**
   * A network folder's strict lease (P9.55a; 07 §58.2 item 6): with it the folder is let go once the data has closed
   * and taken again before it opens. Without it (a local root, the switch off) the controller has no steps.
   */
  network?: NetworkFolderBuild
}

/** What the builder needs of a network folder's strict lease (P9.55a). */
export interface NetworkFolderBuild {
  /** The strict lease start-up's step 2 took. */
  lease: HeldStrictLease
  /** Its holder, `{ pcId, pc, user }`, as step 2 took it: the lease is taken again in the same name. */
  self: StrictLeaseHolder
  /** This PC's record of the newest audit entry it has accepted from the folder (acceptedHeadFile, P9.53). */
  headFile: string
  /**
   * This PC's audit key file for the folder (networkAuditKeyFile(), the one start-up's step 3 read): with it, an opening
   * whose checks have passed starts this PC's own stretch of the audit log (P9.55d). Without it none is started.
   */
  auditKeyFile?: string
  /** Hears a lease taken again being lost, once per loss, after it is logged (the lease gate's `lost`, P9.50). */
  onLost(holder: DataLease | null): void
}

export interface AutoCloseBuild {
  /** The one object the app holds as its database from now on (`setDb`), open or closed. */
  handle: Db
  /** The controller; its `gate` is for `installIpc`, its `start` for step 9 and its `quit` for `will-quit`. */
  controller: AutoCloseController
  /**
   * Gives every start of the controller's jobs from now on a context with
   * `mayRun` (src/main/jobs.ts, P9.51): an interval job asks it before each
   * run. Step 9 calls it, before `start`, for a network folder's strict lease
   * alone; without a call the jobs' context has none, as before.
   */
  checkJobsWith(mayRun: (name: string) => boolean): void
  /**
   * With `network`, the strict lease as it is now (P9.55a): it follows the lease taken last, for the lease gate, step
   * 9's checks and the release at quit, and never reads as lost while the folder is let go. Null without `network`.
   */
  lease: FollowedLease | null
}

/** What the log says when a lease taken again is lost: step 2's words (startup/data-folder.ts). */
function lostLine(holder: DataLease | null): string {
  return holder
    ? `This PC no longer holds the network folder’s lease: ${describeLease(holder)} has the folder now.`
    : 'This PC no longer holds the network folder’s lease: its lock has gone, can’t be read, or the folder is out of reach.'
}

/**
 * The steps' `beforeOpen` with this PC's audit stretch after their check (P9.55d; 07 §58.3): once the reopened file has
 * passed it (P9.53's accepted entry, after the controller's newest migration), and before anything of the session is
 * written, startNetworkStretchAgain() starts a stretch of this PC's own unless the newest is already one of its own. A
 * failure refuses the opening as `other`: the data stays closed and the folder is let go again.
 */
function withAuditStretch(step: BeforeOpenStep, file: string, self: StrictLeaseHolder, now: () => Date, log: Logger): BeforeOpenStep {
  const pc = { pcId: self.pcId, pc: self.pc }
  return {
    ...step,
    check(db) {
      step.check?.(db)
      try {
        startNetworkStretchAgain({ db, file, pc, now: now(), line: (message) => log.info(message) })
      } catch (err) {
        log.warn('This PC’s stretch of the audit log couldn’t be started on the network folder taken again, so the practice’s data isn’t opened.', err)
        throw new OpeningError('other', { cause: err })
      }
    }
  }
}

/** What the copy remembers of the automatic backup, for the sign-in screen's line. */
export interface ClosedBackupFacts {
  /** The due time at closing (ms), or null while automatic backups are off. */
  due: number | null
  lastAutomaticAt: string | null
}

/** The sign-in screen's line as the main process judges it at `at` (§53.10). */
export function practiceDataAt(facts: ClosedBackupFacts, at: Date): PracticeDataStatus {
  const automaticBackup = facts.due === null ? 'off' : at.getTime() - facts.due > BACKUP_OVERDUE_AFTER_MS ? 'overdue' : 'on'
  return { automaticBackup, lastAutomaticBackupAt: facts.lastAutomaticAt }
}

/** Null with `keep-open` in the data folder (one line logged); otherwise the handle and the controller, not yet started. */
export function buildAutoClose(deps: BuildAutoCloseDeps): AutoCloseBuild | null {
  const { paths } = deps
  const log = deps.log.child('auto-close')
  const keepOpen = join(paths.root, KEEP_OPEN_FILE)
  if (existsSync(keepOpen)) {
    log.info(`${keepOpen} is there, so the practice’s data stays open after the last sign-out, as before.`)
    return null
  }
  const now = deps.now ?? (() => new Date())
  const emit = deps.emit ?? emitEvent
  const database = createDatabaseGate()
  database.attach(deps.db)
  const handle = database.handle

  const copyDeps: RegistryDeps = { getDb: () => handle, log: deps.log, now, emit, isReadOnly: deps.isReadOnly ?? licenceIsReadOnly }
  /** Each copy's `auth.status` answer, and the backup facts taken with it: the gate below finds them by the answer the controller gives. */
  const factsOf = new WeakMap<Result<unknown>, ClosedBackupFacts>()

  const takeCopy = async (): Promise<ClosingCopy> => {
    const copy: ClosingCopy = {}
    for (const channel of COPIED_SOURCES) copy[channel] = await dispatch(copyDeps, COPY_SENDER, channel, undefined)
    const status = copy['auth.status']
    if (status?.ok) {
      try {
        const { due, lastAutomaticAt } = automaticBackupDue(handle, now())
        factsOf.set(status, { due: due ? due.getTime() : null, lastAutomaticAt })
      } catch (err) {
        log.warn('The automatic backup’s times couldn’t be read for the sign-in screen, so it shows no line about the closed data.', err)
      }
    }
    return copy
  }

  const jobContext: JobContext = { db: handle, log: deps.log.child('jobs'), now, emit }

  // A network folder's steps: the strict lease let go once the data has closed, and taken again before it opens (P9.55a).
  const network = deps.network
  const leaseLog = deps.log.child('lease')
  const steps = network
    ? networkFolderSteps({
        lease: network.lease,
        takeAgain: () =>
          holdStrictLease(paths.root, {
            self: network.self,
            now,
            confirmTakeOver: () => false,
            onLost: (holder) => {
              leaseLog.warn(lostLine(holder))
              try {
                network.onLost(holder)
              } catch (err) {
                leaseLog.error('The network folder’s lease was lost, and closing the practice’s data for it failed.', err)
              }
            },
            onProblem: (message, err) => leaseLog.warn(message, err)
          }),
        headFile: network.headFile,
        now,
        log: leaseLog
      })
    : null
  const beforeOpen =
    steps && network?.auditKeyFile ? withAuditStretch(steps.beforeOpen, network.auditKeyFile, network.self, now, deps.log.child('audit')) : steps?.beforeOpen

  const controller = createAutoClose({
    database,
    file: paths.database,
    journal: paths.kind === 'network' ? 'delete' : 'wal',
    log,
    readKey: () => {
      const key = readDatabaseKey(paths.keyFile)
      if (!key) throw new Error(`The database key file (${paths.keyFile}) isn’t there.`)
      return key
    },
    takeCopy,
    jobs: {
      start() {
        deps.onJobsStarted?.(startJobs(jobContext))
      },
      stop: () => stopJobs(KEPT_JOBS),
      startKept() {
        deps.onJobsStarted?.(startJobs(jobContext, KEPT_JOBS))
      }
    },
    forget: [
      { name: 'the field keys', run: clearFieldCrypto },
      { name: 'the backup keys', run: forgetBackupKeys },
      { name: 'the windows’ sessions', run: clearSessionBindings },
      { name: 'the HMRC access tokens', run: () => forgetHmrcAccessTokens(handle) },
      { name: 'the Microsoft 365 access token', run: resetEmailAccess },
      { name: 'the opened copies of documents', run: () => void removeOpenedCopies() }
    ],
    backups: {
      due: (db, at) => automaticBackupDue(db, at).due,
      run: (db) => dailyTick({ ...jobContext, db, log: deps.log.child('backup.daily') }),
      notify: (title, body) => backupPlatform().notify(title, body)
    },
    now,
    ...(steps ? { afterClose: steps.afterClose, beforeOpen } : {})
  })

  // The copied sign-in status, judged as it is answered: a day spent closed can turn the line to a warning.
  const gate: DispatchGate = {
    enter(channel, senderId) {
      const answer = controller.gate.enter(channel, senderId)
      const facts = answer ? factsOf.get(answer) : undefined
      if (!answer?.ok || !facts) return answer
      return { ok: true, data: { ...(answer.data as AuthStatus), practiceData: practiceDataAt(facts, now()) } }
    },
    // An opening that waits for a network folder (P9.55).
    ready: (channel, senderId) => controller.gate.ready?.(channel, senderId),
    leave: (channel, senderId, result) => controller.gate.leave(channel, senderId, result)
  }

  return {
    handle,
    controller: {
      get state() {
        return controller.state
      },
      get stoodDown() {
        return controller.stoodDown
      },
      gate,
      start: () => controller.start(),
      quit: () => controller.quit()
    },
    checkJobsWith(mayRun) {
      jobContext.mayRun = mayRun
    },
    lease: steps?.lease ?? null
  }
}
