/**
 * The controller that closes the practice's data after the last sign-out and
 * opens it again (07 §53.5 to §53.8, stage 1). Nothing uses it yet: P9.31
 * builds it from the app's real parts and P9.32 switches it on.
 *
 * Two states. **Open** is today's. **Closed** means the connection is shut
 * (`aeterna.db` alone on disk), the keys of §53.6 are forgotten and no job
 * runs but the kept ones.
 *
 *  - A session that ends (any route, through `endSession`) starts a 3-second
 *    timer; nothing runs inside the call that ended it. When the timer fires
 *    the rules are read: a person is on record, no session is open, nothing
 *    holds the database, and the app isn't quitting. A hold makes it wait,
 *    however long, then try again; the log says what it waits for.
 *  - Closing (§53.6): the copy for the sign-in screen is taken first (it may
 *    await), the rules are read again, and then, in one turn of the event
 *    loop, the newest migration is noted, the jobs stop (the kept ones carry
 *    on), the checkpoint runs and the connection closes. That is the point of
 *    no return: the file's size and time are remembered and each forgetting
 *    step is tried by itself. A step that fails before the close stands
 *    down: the app stays open, its jobs run, and closing isn't tried again in
 *    this run. A touch of the handle during that turn is refused, never opened.
 *  - Calls while closed (§53.8): the five copied channels are answered from
 *    the copy; the six that need no database run as today; any channel that
 *    isn't public is refused `unauthenticated`; every other public channel
 *    opens the file for the call. A call that leaves a session open starts
 *    the jobs; one that doesn't starts the timer again.
 *  - Opening (§53.7) is synchronous: the key, the file checked against what
 *    was closed (size, time, no new journal beside it), `reopenDatabase`, the
 *    newest migration, the field keys. It never creates, sets aside, checks or
 *    migrates anything. A failure answers `unavailable` with a sentence that
 *    ends with its cure and leaves the state closed.
 *  - Anything else that touches the closed handle opens the file, is logged as
 *    a warning naming its caller, and the data closes again 3 seconds later.
 *  - The backup check (§53.9, P9.29a): while closed, a look 60 seconds after
 *    closing and then every 5 minutes compares the clock with the automatic
 *    backup's due time, read on the open connection in the closing turn, and
 *    touches nothing until it is due. Then the file is opened, today's daily
 *    step runs under a hold, and the data closes again 3 seconds after it
 *    ends (or stays open for someone who signed in meanwhile; the daily job
 *    then finds the backup made or running). The file is opened for backups
 *    at most once an hour; an opening that fails shows the desktop notice,
 *    is logged, and is tried again an hour later. Without `backups` there is
 *    no check.
 *  - With nobody on record the data never closes, and the jobs start at
 *    start-up as today.
 */
import { existsSync, statSync } from 'node:fs'
import { CHANNELS, type Channel } from '@shared/ipc/contract'
import { fail, type Result } from '@shared/ipc/result'
import { hasUsers } from '../auth/service'
import { DatabaseOpenError, reopenDatabase, type Db, type JournalChoice, type ReopenOptions } from '../db/connection'
import { DatabaseClosedError, holdCount, holdNames, hold, onIdle, type DatabaseGate } from '../db/gate'
import type { DispatchGate } from '../ipc/registry'
import { onSessionEnd as listenForSessionEnds } from '../ipc/context'
import { initFieldCrypto } from '../security/field-crypto'
import type { Logger } from './logger'
import { PlainError } from './plain-error'

/** How long after the last session ends the data closes (`CLOSE_AFTER_MS`, 07 §53.5). */
export const CLOSE_AFTER_MS = 3_000

/** The channels whose signed-out answers the copy holds: today's handlers, run once just before closing (§53.6 step 1). */
export type CopiedSource = 'auth.status' | 'appearance.get' | 'licence.status' | 'dev.firstUser'

/** The copy taken at closing: each channel's answer as today's handler gave it, signed out. */
export type ClosingCopy = Partial<Record<CopiedSource, Result<unknown>>>

/** Answered from the copy while closed (§53.8). `auth.signOut` answers as `auth.status` does: nobody is signed in. */
export const COPIED_CHANNELS = ['auth.status', 'appearance.get', 'licence.status', 'dev.firstUser', 'auth.signOut'] as const satisfies readonly Channel[]

/** Run as today while closed: their handlers never read the database (§53.8). */
export const NO_DATABASE_CHANNELS = [
  'system.ping',
  'system.info',
  'system.reportRendererError',
  'unlock.status',
  'unlock.submit',
  'unlock.quit'
] as const satisfies readonly Channel[]

const ANSWERED_FROM: Readonly<Record<(typeof COPIED_CHANNELS)[number], CopiedSource>> = {
  'auth.status': 'auth.status',
  'appearance.get': 'appearance.get',
  'licence.status': 'licence.status',
  'dev.firstUser': 'dev.firstUser',
  'auth.signOut': 'auth.status'
}

const NO_DATABASE: ReadonlySet<string> = new Set(NO_DATABASE_CHANNELS)

/** The id the controller listens for session ends under (context's onSessionEnd). */
export const SESSION_END_LISTENER = 'app.autoClose'

/** Why the data couldn't be opened again (§53.7), and the sentence the person sees for each. */
export type OpeningProblem = 'key' | 'busy' | 'changed' | 'other' | 'quitting'

export const OPENING_MESSAGES: Readonly<Record<OpeningProblem, string>> = {
  key:
    'The practice’s data couldn’t be opened: the database key file can’t be read just now. Try again in a moment. ' +
    'If it keeps happening, close AETERNA CRM and start it again; if the key is missing, start-up asks for the recovery sheet.',
  busy:
    'The practice’s data couldn’t be opened: another program is using the file. Try again in a moment. ' +
    'If it keeps happening, close AETERNA CRM and start it again.',
  changed:
    'The practice’s data file was changed or moved while it was closed, so it hasn’t been opened. ' +
    'Close AETERNA CRM and start it again: start-up checks the file and says what it finds.',
  other: 'The practice’s data couldn’t be opened just now. Close AETERNA CRM and start it again: start-up checks the file and says what it finds.',
  quitting: 'AETERNA CRM is closing, so the practice’s data isn’t opened again.'
}

/** The data couldn't be opened again; the message is the person's (OPENING_MESSAGES). */
export class OpeningError extends PlainError {
  readonly problem: OpeningProblem

  constructor(problem: OpeningProblem, options?: { cause?: unknown }) {
    super(OPENING_MESSAGES[problem], options)
    this.name = 'OpeningError'
    this.problem = problem
  }
}

/** The backup check's first look after closing, then its rhythm: the daily job's own (`ipc/backup.ts`, §53.9). */
export const BACKUP_CHECK_FIRST_MS = 60_000
export const BACKUP_CHECK_EVERY_MS = 5 * 60_000

/** The file is opened for the automatic backup at most once in this long; an opening that failed is tried again after it (§53.9). */
export const BACKUP_OPENING_GAP_MS = 60 * 60_000

/** The hold the daily step runs under while the data is open for it: closing waits until it ends. */
export const BACKUP_CHECK_HOLD = 'backup.closedCheck'

/** The desktop notice's title when the data can't be opened for the backup: today's, from the daily step. */
export const BACKUP_FAILED_TITLE = 'The automatic backup didn’t work'

/** The automatic backup while closed (§53.9), as the controller sees it. */
export interface ClosedBackups {
  /** When the automatic backup is next due (possibly already), or null while automatic backups are off. Read on the open connection in the closing turn. */
  due(db: Db, now: Date): Date | null
  /** Today's daily step on the opened data (`dailyTick`): the backup, the tidy-up, the desktop notice and the managers' notification on failure. */
  run(db: Db): Promise<void>
  /** Shows a desktop notice (the backup platform's): the data couldn't be opened for the backup. */
  notify(title: string, body: string): void
}

/** The background jobs, as the controller starts and stops them. */
export interface ControllerJobs {
  /** Starts every job that isn't running: start-up while nobody can sign in, the first sign-in after a close, and standing down. */
  start(): void
  /** Stops every job but the ones kept while closed (§53.6 step 2: the theme listener). The next `start` starts them again. */
  stop(): void
  /** Starts only the kept jobs, for a start-up that closes before anyone signs in. Without it they start at the first sign-in with the rest. */
  startKept?(): void
}

export interface AutoCloseDeps {
  /** The gate whose handle the app holds as its database: the controller attaches, detaches and opens through it. */
  database: DatabaseGate
  /** The practice database's file (`aeterna.db`). */
  file: string
  /** The data folder's journal choice, as at start-up: `wal` (the default) on a local folder, `delete` on a network root. */
  journal?: JournalChoice
  log: Logger
  /** The database key, read through the same key store as start-up. Throws when it can't be read. */
  readKey(): string
  /** Takes the copy of §53.6 step 1. A rejection stands closing down. */
  takeCopy(): Promise<ClosingCopy>
  jobs: ControllerJobs
  /** The forgetting of §53.6 step 6, in order, each tried by itself after the connection has closed. */
  forget: ReadonlyArray<{ name: string; run(): void }>
  /** The automatic backup while closed (§53.9). Without it nothing looks for a backup while closed. */
  backups?: ClosedBackups
  /** The clock the backup check reads (tests: pretend time). */
  now?: () => Date
  /** Replaces reopenDatabase (tests). */
  reopen?: (o: ReopenOptions) => Db
  /** Replaces initFieldCrypto: loads the field keys from the key that has just opened the file. */
  loadFieldKeys?: (key: string) => void
  /** Replaces context's onSessionEnd (tests). */
  onSessionEnd?: (id: string, listener: () => void) => void
}

export type AutoCloseState = 'open' | 'closed'

export interface AutoCloseController {
  /** `open` (today's) or `closed`. */
  readonly state: AutoCloseState
  /** True once a closing step failed before the close: the data stays open for the rest of this run. */
  readonly stoodDown: boolean
  /** What `dispatch` asks before each call (installIpc's gate). */
  readonly gate: DispatchGate
  /** Start-up step 9: the jobs as today while nobody is on record; otherwise the timer, and the jobs at the first sign-in. */
  start(): void
  /** The app is quitting: a close being considered is dropped and nothing opens again. Today's quit steps follow. */
  quit(): void
}

interface ClosedFile {
  size: number
  /** Whole milliseconds: what every file system keeps, and what a copy keeping its time preserves. */
  modified: number
}

function stampOf(file: string): ClosedFile | null {
  try {
    const s = statSync(file)
    return { size: s.size, modified: s.mtime.getTime() }
  } catch {
    return null
  }
}

/** The newest migration recorded in the file: a file swapped for another while closed is unlikely to share it. */
function newestMigration(db: Db): string | null {
  const row = db.prepare('SELECT max(id) AS id FROM schema_migrations').get() as { id: string | null } | undefined
  return row?.id ?? null
}

function sessionOpen(db: Db): boolean {
  return !!db.prepare('SELECT 1 FROM sessions WHERE ended_at IS NULL LIMIT 1').get()
}

/** The first frame of `stack` outside the gate and this controller: what touched the closed handle. */
function callerOf(stack: string | undefined): string {
  const frames = (stack ?? '').split('\n').slice(1).map((line) => line.trim())
  const ours = /[\\/]db[\\/]gate\.[tj]s|[\\/]app[\\/]auto-close\.[tj]s|\b(closedCall|forwardedCall|live|openOnTouch)\b|node:internal/
  const outside = frames.find((frame) => frame && !ours.test(frame))
  return outside ? outside.replace(/^at /, '') : 'a caller the stack doesn’t show'
}

/** The sentence for a failure of reopenDatabase. */
function problemOf(cause: unknown): OpeningProblem {
  if (!(cause instanceof DatabaseOpenError)) return 'other'
  if (cause.reason === 'busy') return 'busy'
  if (cause.reason === 'missing' || cause.reason === 'wrong_key') return 'changed'
  if (cause.reason === 'invalid_key') return 'key'
  return 'other'
}

export function createAutoClose(deps: AutoCloseDeps): AutoCloseController {
  const { database, file, log, backups } = deps
  const reopen = deps.reopen ?? reopenDatabase
  const loadFieldKeys = deps.loadFieldKeys ?? initFieldCrypto
  const listen = deps.onSessionEnd ?? listenForSessionEnds
  const now = deps.now ?? (() => new Date())

  let state: AutoCloseState = 'open'
  let started = false
  let quitting = false
  let stoodDown = false
  let jobsRunning = false
  /** Opened while nobody was signed in (a call, a touch): it closes again unless a session follows. */
  let openedWithNobody = false
  /** Inside the one turn that closes: a touch of the handle is refused. */
  let closingTurn = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopWaiting: (() => void) | null = null
  /** Bumped whenever a close being considered is dropped, so a copy still being taken is thrown away. */
  let attempt = 0
  let takingCopy = false
  let copy: ClosingCopy = {}
  let closed: { file: ClosedFile | null; migration: string | null } = { file: null, migration: null }
  /** The holds taken by calls that `enter` let run, released by their `leave`. */
  const callHolds = new Map<string, Array<() => void>>()
  /** The automatic backup's due time (ms) read in the last closing turn; null while automatic backups are off. */
  let backupDue: number | null = null
  let checkTimer: ReturnType<typeof setTimeout> | null = null
  /** When the file was last opened, or tried, for the automatic backup (ms). */
  let lastBackupOpening = Number.NEGATIVE_INFINITY

  const considering = (): boolean => timer !== null || stopWaiting !== null || takingCopy

  const startJobs = (): void => {
    try {
      deps.jobs.start()
    } catch (err) {
      log.error('The background jobs couldn’t be started.', err)
    }
    jobsRunning = true
  }

  /** Drops a close being considered: the timer, a wait for the holds, and a copy being taken. */
  const dropClosing = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    stopWaiting?.()
    stopWaiting = null
    attempt += 1
    takingCopy = false
  }

  const standDown = (step: string, err: unknown): void => {
    stoodDown = true
    dropClosing()
    log.error(`Closing the practice’s data stopped at ${step}, so it stays open, with its background jobs, until AETERNA CRM is closed.`, err)
    if (!jobsRunning && state === 'open') startJobs()
  }

  /** The rules of §53.5, read on the open connection: close now, wait for the holds, or stay open. */
  const rules = (): 'close' | 'wait' | 'stay' => {
    if (quitting || stoodDown || state !== 'open') return 'stay'
    let person: boolean
    let session: boolean
    try {
      person = hasUsers(database.handle)
      session = sessionOpen(database.handle)
    } catch (err) {
      standDown('reading who is on record and signed in', err)
      return 'stay'
    }
    if (!person || session) return 'stay'
    return holdCount() > 0 ? 'wait' : 'close'
  }

  const schedule = (ms: number): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      // Every step guards itself; this only keeps a failure nobody foresaw from going unhandled.
      tryClosing().catch((err: unknown) => {
        if (state === 'open') standDown('a failure nobody foresaw', err)
        else log.error('Closing the practice’s data met a failure nobody foresaw after the close; it is closed all the same.', err)
      })
    }, ms)
    timer.unref?.()
  }

  const waitForHolds = (): void => {
    if (stopWaiting) return
    log.info(`Closing the practice’s data waits for: ${holdNames().join(', ')}.`)
    stopWaiting = onIdle(() => {
      stopWaiting?.()
      stopWaiting = null
      // Not inside the work that released the last hold.
      schedule(0)
    })
  }

  const tryClosing = async (): Promise<void> => {
    if (takingCopy) return
    const first = rules()
    if (first === 'wait') return waitForHolds()
    if (first !== 'close') return
    const mine = ++attempt
    takingCopy = true
    let taken: ClosingCopy
    try {
      taken = await deps.takeCopy()
    } catch (err) {
      if (mine !== attempt) return
      takingCopy = false
      return standDown('taking the copy for the sign-in screen', err)
    }
    if (mine !== attempt) return
    takingCopy = false
    if (!taken['auth.status']?.ok) return standDown('taking the copy for the sign-in screen', new Error('The copy has no answer for auth.status.'))
    const second = rules()
    if (second === 'wait') return waitForHolds()
    if (second === 'close') closeNow(taken)
  }

  /** Steps 2 to 6 of §53.6, in one turn. */
  const closeNow = (taken: ClosingCopy): void => {
    closingTurn = true
    try {
      let migration: string | null
      try {
        migration = newestMigration(database.handle)
      } catch (err) {
        return standDown('reading the newest migration', err)
      }
      const due = backupDueAtClosing()
      // Some may have stopped before a failure: standing down starts whatever isn't running.
      jobsRunning = false
      try {
        deps.jobs.stop()
      } catch (err) {
        return standDown('stopping the background jobs', err)
      }
      try {
        database.handle.pragma('wal_checkpoint(TRUNCATE)')
      } catch (err) {
        return standDown('the checkpoint', err)
      }
      const connection = database.detach()
      try {
        connection?.close()
      } catch (err) {
        if (connection?.open) {
          database.attach(connection)
          return standDown('closing the connection', err)
        }
        log.warn('Closing the connection reported a problem, but it is closed.', err)
      }
      // The point of no return: nothing after this reopens anything or fails the close.
      state = 'closed'
      openedWithNobody = false
      copy = taken
      closed = { file: stampOf(file), migration }
      backupDue = due
      for (const step of deps.forget) {
        try {
          step.run()
        } catch (err) {
          log.error(`Forgetting ${step.name} at closing failed; the practice’s data is closed all the same.`, err)
        }
      }
      log.info('The practice’s data is closed: nobody is signed in.')
      startBackupCheck(BACKUP_CHECK_FIRST_MS)
    } finally {
      closingTurn = false
    }
  }

  /** The opening steps of §53.7. Throws an OpeningError; the state is then still closed. */
  const openNow = (why: string): void => {
    if (quitting) throw new OpeningError('quitting')
    const refuse = (problem: OpeningProblem, detail: string, cause?: unknown): OpeningError => {
      log.warn(`The practice’s data couldn’t be opened for ${why}: ${detail}`, cause)
      return new OpeningError(problem, cause === undefined ? undefined : { cause })
    }
    let key: string
    try {
      key = deps.readKey()
    } catch (cause) {
      throw refuse('key', 'the database key couldn’t be read.', cause)
    }
    const now = stampOf(file)
    const journal = [`${file}-wal`, `${file}-journal`].find((f) => existsSync(f))
    if (!now || !closed.file || now.size !== closed.file.size || now.modified !== closed.file.modified || journal) {
      const seen = now ? `${now.size} bytes, modified ${new Date(now.modified).toISOString()}` : 'no file'
      const was = closed.file ? `${closed.file.size} bytes, modified ${new Date(closed.file.modified).toISOString()}` : 'not known'
      throw refuse('changed', `the file isn’t the one that was closed (now ${seen}${journal ? `, with ${journal} beside it` : ''}; at closing ${was}).`)
    }
    let db: Db
    try {
      db = reopen({ file, key, journal: deps.journal ?? 'wal' })
    } catch (cause) {
      throw refuse(problemOf(cause), 'it couldn’t be opened.', cause)
    }
    try {
      const newest = newestMigration(db)
      if (newest !== closed.migration) throw refuse('changed', `its newest migration is ${newest ?? 'none'}, not ${closed.migration ?? 'none'} as at closing.`)
      loadFieldKeys(key)
    } catch (cause) {
      try {
        db.close()
      } catch {
        // It was never attached; the state is still closed.
      }
      throw cause instanceof OpeningError ? cause : refuse('other', 'it opened, but couldn’t be made ready.', cause)
    }
    database.attach(db)
    state = 'open'
    openedWithNobody = true
    stopBackupCheck()
    log.info(`The practice’s data is open again, for ${why}.`)
  }

  /** Something this design didn't foresee touched the closed handle: open for it, say who, and close again. */
  database.setOpener(function openOnTouch(member: string): void {
    if (closingTurn || quitting || state !== 'closed') throw new DatabaseClosedError(member)
    const caller = callerOf(new Error().stack)
    openNow(`${member}, from ${caller}`)
    log.warn(`The practice’s data was opened with nobody signed in, for ${member} from ${caller}; it closes again in ${CLOSE_AFTER_MS / 1000} seconds.`)
    schedule(CLOSE_AFTER_MS)
  })

  /** After a call that `enter` let run, or the backup check's daily step: a session starts the jobs; none, after an opening, starts the timer again. */
  const afterCall = (): void => {
    if (state !== 'open' || quitting || stoodDown) return
    if (!openedWithNobody && !considering() && jobsRunning) return
    let open: boolean
    try {
      open = sessionOpen(database.handle)
    } catch {
      return
    }
    if (open) {
      dropClosing()
      openedWithNobody = false
      if (!jobsRunning) startJobs()
    } else if (openedWithNobody && !considering()) {
      schedule(CLOSE_AFTER_MS)
    }
  }

  /** The due time to remember at closing, read on the open connection. One that can't be read is taken as due: the daily step itself then decides, at most once an hour. */
  function backupDueAtClosing(): number | null {
    if (!backups) return null
    const at = now()
    try {
      return backups.due(database.handle, at)?.getTime() ?? null
    } catch (err) {
      log.warn('The automatic backup’s due time couldn’t be read at closing, so the backup check takes it as due.', err)
      return at.getTime()
    }
  }

  function stopBackupCheck(): void {
    if (checkTimer) clearTimeout(checkTimer)
    checkTimer = null
  }

  /** The next look of the backup check, `ms` from now; only while closed, and only with `backups`. */
  function startBackupCheck(ms: number): void {
    stopBackupCheck()
    if (!backups) return
    checkTimer = setTimeout(() => {
      checkTimer = null
      try {
        backupCheck()
      } catch (err) {
        log.error('The backup check met a failure nobody foresaw; it looks again in 5 minutes.', err)
      }
      if (state === 'closed' && !quitting) startBackupCheck(BACKUP_CHECK_EVERY_MS)
    }, ms)
    checkTimer.unref?.()
  }

  /** One look while closed: nothing until a backup is due; then, at most once an hour, the opening and today's daily step under a hold. */
  function backupCheck(): void {
    if (!backups || state !== 'closed' || quitting || backupDue === null) return
    const at = now().getTime()
    if (backupDue > at || at - lastBackupOpening < BACKUP_OPENING_GAP_MS) return
    lastBackupOpening = at
    try {
      // A failure is logged by openNow, with its cause.
      openNow('the automatic backup')
    } catch (err) {
      const reason = err instanceof OpeningError ? err.message : OPENING_MESSAGES.other
      try {
        backups.notify(BACKUP_FAILED_TITLE, `${reason} It is tried again in an hour.`)
      } catch (notifyErr) {
        log.warn('The desktop notice that the automatic backup didn’t work couldn’t be shown.', notifyErr)
      }
      return
    }
    const release = hold(BACKUP_CHECK_HOLD)
    void (async () => {
      try {
        await backups.run(database.handle)
      } catch (err) {
        log.error('The automatic backup’s daily step, run while nobody was signed in, failed.', err)
      } finally {
        release()
        // Closes again 3 seconds on, unless someone signed in meanwhile.
        afterCall()
      }
    })()
  }

  const sessionEnded = (): void => {
    if (!started || quitting || stoodDown || state !== 'open') return
    schedule(CLOSE_AFTER_MS)
  }

  const callKey = (channel: Channel, senderId: number): string => `${senderId} ${channel}`

  const gate: DispatchGate = {
    enter(channel, senderId) {
      if (state === 'closed') {
        if ((COPIED_CHANNELS as readonly string[]).includes(channel)) {
          const answer = copy[ANSWERED_FROM[channel as (typeof COPIED_CHANNELS)[number]]]
          if (answer) return answer
        }
        if (!NO_DATABASE.has(channel)) {
          if (CHANNELS[channel].auth !== 'public') return fail('unauthenticated', 'Sign in to carry on.')
          try {
            openNow(channel)
          } catch (err) {
            if (err instanceof OpeningError) return fail('unavailable', err.message)
            throw err
          }
        }
      }
      const key = callKey(channel, senderId)
      const releases = callHolds.get(key) ?? []
      releases.push(hold(channel))
      callHolds.set(key, releases)
      return undefined
    },
    leave(channel, senderId) {
      const key = callKey(channel, senderId)
      const releases = callHolds.get(key)
      const release = releases?.shift()
      if (releases && releases.length === 0) callHolds.delete(key)
      release?.()
      afterCall()
    }
  }

  return {
    get state() {
      return state
    },
    get stoodDown() {
      return stoodDown
    },
    gate,
    start() {
      if (started) return
      started = true
      listen(SESSION_END_LISTENER, sessionEnded)
      let person: boolean
      try {
        person = hasUsers(database.handle)
      } catch (err) {
        standDown('reading who is on record at start-up', err)
        return
      }
      if (!person) return startJobs()
      try {
        deps.jobs.startKept?.()
      } catch (err) {
        log.error('The jobs kept while the practice’s data is closed couldn’t be started.', err)
      }
      schedule(CLOSE_AFTER_MS)
    },
    quit() {
      quitting = true
      dropClosing()
      stopBackupCheck()
    }
  }
}
