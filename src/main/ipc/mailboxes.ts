/**
 * The mailboxes' handlers and the check that runs by itself (block 11D,
 * 08 §7). The rules are in src/main/messages/mail/. Owned by the messages
 * domain.
 *
 * Every handler here starts with requireMailboxes(), so while the `mailboxes`
 * switch or the review list's is off they answer `unavailable` and look at
 * nothing, and the job isn't registered.
 *
 * One check runs at a time, whoever asked for it. It stops between two emails
 * when the jobs are stopped (the app closes, or another PC takes the data
 * over), when the practice's data becomes read-only and when it has run for
 * ten minutes; the next goes on from there. While the client folders have a
 * place and it can't be reached from this PC nothing is read, because what
 * came with an email would have nowhere to go: the mail waits on the server.
 */
import type { MailCheck, MailStatus } from '@shared/contracts/mailboxes'
import type { Actor } from '@shared/domain/roles'
import { readsMailboxes, readsMicrosoft } from '@shared/files-and-messages'
import { requireRole } from '../access/policy'
import type { Logger } from '../app/logger'
import { dataPaths } from '../app/paths'
import type { Db } from '../db/connection'
import type { Emit } from '../events'
import { locationState } from '../files/location'
import { MICROSOFT_MAILBOXES_OFF, filesSwitches, requireMailboxes, requireMicrosoftMailboxes } from '../files/switch'
import { intervalJob, registerJob, type Job } from '../jobs'
import { isReadOnly } from '../licence/gate'
import { checkMailboxes } from '../messages/mail/check'
import { openMailbox } from '../messages/mail/imap'
import { listMailboxes, mailboxRows, removeMailbox, saveMailbox, tryMailbox } from '../messages/mail/mailboxes'
import { openMicrosoftMailbox, signInToMailbox, type MicrosoftDeps } from '../messages/mail/microsoft-mailboxes'
import { ownAddresses } from '../messages/mail/own'
import { MailError, type OpenMailbox } from '../messages/mail/reader'
import { many } from '../records/comms/common'
import { commsPlatform } from '../records/comms/platform'
import type { HandlerContext } from './context'
import { conflict, UserFacingError } from './errors'
import { errorWord, placePaths, type NotReady } from './files-jobs'
import { record, requiredId } from './input'
import { filingDeps } from './messages'
import { handle } from './registry'

/** The job that checks the mailboxes: two minutes after start-up, when the scan of the client folders has had its turn, then every hour (08 §7.2). */
export const MAIL_JOB = Object.freeze({ name: 'messages.mail', firstRunAfterMs: 2 * 60_000, everyMs: 60 * 60_000 })
/** The longest one check goes on. */
export const MOST_MS = 10 * 60_000

const CANNOT_READ: Record<Exclude<NotReady, 'unset'>, string> = {
  unconnected: 'This PC isn’t connected to the client folders, so no mail is read here: what comes with an email would have nowhere to go. A manager or a partner connects it in Settings → Client folders.',
  unreachable: 'The client folders can’t be reached from this PC just now, so no mail is read. It waits in the mailbox, and the next check after they are back brings it in.',
  mismatch: 'The folder this PC is connected to isn’t the practice’s client folders, so no mail is read here. Settings → Client folders says why.'
}

/** The way to a mailbox; a test's own in its place. */
let open: OpenMailbox = openMailbox
export function setOpenMailbox(stand: OpenMailbox | null): void {
  open = stand ?? openMailbox
}

/** A test's stand-in for Microsoft; null for the real one. */
let microsoft: MicrosoftDeps['endpoints'] | null = null
export function setMicrosoft(stand: MicrosoftDeps['endpoints'] | null): void {
  microsoft = stand
}
const microsoftDeps = (): MicrosoftDeps => {
  const platform = commsPlatform()
  return { fetch: platform.fetch, openBrowser: (url) => platform.openBrowser(url), ...(microsoft ? { endpoints: microsoft } : {}) }
}

/** The check that is running. */
let running: Promise<MailCheck> | null = null
/** Set while the jobs are being stopped. */
let stopping = false

/** Why no mailbox can be read on this PC just now, or null. */
async function standsInTheWay(db: Db): Promise<string | null> {
  if (!filesSwitches().clientFolders) return null
  const { state } = await locationState(db, { pcFolder: placePaths()?.pcFolder })
  return state === 'ready' || state === 'unset' ? null : CANNOT_READ[state]
}

interface CheckContext {
  db: Db
  log: Logger
  now(): Date
  emit: Emit
  mayRun?(name: string): boolean
}

async function check(ctx: CheckContext): Promise<MailCheck> {
  const started = performance.now()
  const found = await checkMailboxes(ctx.db, {
    ...filingDeps(ctx.db),
    dataRoot: dataPaths().root,
    own: ownAddresses(ctx.db),
    open,
    follow: (mailbox) => {
      // One that was set up before the switch went off again is left alone, with why.
      if (!readsMicrosoft(filesSwitches())) throw new MailError(MICROSOFT_MAILBOXES_OFF, 'account')
      return openMicrosoftMailbox(ctx.db, mailbox, microsoftDeps())
    },
    now: () => ctx.now(),
    mayGoOn: () => !stopping && !isReadOnly() && performance.now() - started < MOST_MS && (ctx.mayRun?.(MAIL_JOB.name) ?? true),
    onTaken({ clientId, enquiryId, cameBack = false }) {
      const at = ctx.now().toISOString()
      ctx.emit('messages.changed', { at })
      // Nothing was filed; the email that came back may have been one of a group reminder's.
      if (cameBack) return ctx.emit('groupMessages.changed', { at })
      if (enquiryId !== null) ctx.emit('enquiries.changed', { enquiryId, at })
      if (clientId !== null || enquiryId !== null) ctx.emit('files.changed', { clientIds: clientId === null ? [] : [clientId], ...(enquiryId === null ? {} : { enquiries: true }), at })
    },
    // An error's own words can hold a file's name or an address, so the log has its code or its kind alone.
    log: (message, err) => ctx.log.warn(`${message} (${err instanceof UserFacingError ? err.code : errorWord(err)})`)
  })
  if (found.read > 0) ctx.log.info(`The mailboxes were checked: ${found.read} new, of which ${found.filed} filed, ${found.waiting} for the review list and ${found.leftOut} left alone.`)
  if (found.problems.length > 0) ctx.log.warn(`${many(found.problems.length, 'mailbox', 'mailboxes')} couldn’t be read to the end. Settings → Mailboxes says why.`)
  return found
}

/** Starts a check, or gives the one that is running. The screens are told when it begins and once it has ended. */
function checkNow(ctx: CheckContext): Promise<MailCheck> {
  if (running) return running
  const tell = (): void => ctx.emit('mailboxes.changed', { at: ctx.now().toISOString() })
  running = check(ctx).finally(() => {
    running = null
    tell()
  })
  tell()
  return running
}

/** The check as a job. A run does nothing while the data is read-only, while no mailbox is set up, and while something stands in the way. */
export function mailJob(): Job {
  return {
    name: MAIL_JOB.name,
    start(ctx) {
      stopping = false
      const stop = intervalJob(MAIL_JOB.name, MAIL_JOB, async (run) => {
        if (isReadOnly() || !mailboxRows(run.db).some((m) => m.paused === 0) || (await standsInTheWay(run.db)) !== null) return
        await checkNow(run)
      }).start(ctx)
      return () => {
        stopping = true
        stop?.()
      }
    }
  }
}

/** Where the mail stands. */
async function mailStatus(db: Db): Promise<MailStatus> {
  const read = mailboxRows(db).filter((m) => m.paused === 0)
  const checks = read.map((m) => m.last_checked_at)
  return {
    mailboxes: read.length,
    checking: running !== null,
    lastCheckedAt: checks.length === 0 || checks.includes(null) ? null : (checks as string[]).reduce((a, b) => (a < b ? a : b)),
    stopped: read.length === 0 ? null : await standsInTheWay(db),
    problems: read.flatMap((m) => (m.problem === null ? [] : [{ mailbox: m.name, problem: m.problem }]))
  }
}

/** Who is calling, once the switch is known to be on. */
function caller(ctx: HandlerContext): Actor {
  requireMailboxes()
  return ctx.requireActor()
}

export function registerMailboxesHandlers(): void {
  if (readsMailboxes(filesSwitches())) registerJob(mailJob())
  const changed = (ctx: HandlerContext): void => ctx.emit('mailboxes.changed', { at: ctx.now().toISOString() })

  handle('mailboxes.list', (_req, ctx) => listMailboxes(ctx.db, caller(ctx)))
  handle('mailboxes.status', (_req, ctx) => {
    requireRole(caller(ctx), 'manager', 'see the practice’s mailboxes')
    return mailStatus(ctx.db)
  })
  handle('mailboxes.try', async (req, ctx) => {
    const actor = caller(ctx)
    try {
      return await tryMailbox(ctx.db, actor, req, open)
    } catch (err) {
      if (err instanceof MailError) throw new UserFacingError('unavailable', err.message)
      throw err
    }
  })
  handle('mailboxes.save', (req, ctx) => {
    const saved = saveMailbox(ctx.db, caller(ctx), req, ctx.now())
    changed(ctx)
    return saved
  })
  handle('mailboxes.signIn', async (req, ctx) => {
    const actor = caller(ctx)
    requireRole(actor, 'partner', 'set up a mailbox')
    requireMicrosoftMailboxes()
    const saved = await signInToMailbox(ctx.db, actor, req, microsoftDeps(), () => ctx.now())
    changed(ctx)
    return saved
  })
  handle('mailboxes.remove', (req, ctx) => {
    removeMailbox(ctx.db, caller(ctx), requiredId(record(req).id, 'id', 'The mailbox'), ctx.now())
    changed(ctx)
  })
  handle('mailboxes.check', async (_req, ctx) => {
    requireRole(caller(ctx), 'manager', 'check the practice’s mailboxes')
    if (!mailboxRows(ctx.db).some((m) => m.paused === 0)) throw conflict('No mailbox is set up yet. A partner adds one in Settings → Mailboxes.')
    const stopped = await standsInTheWay(ctx.db)
    if (stopped !== null) throw conflict(stopped)
    return checkNow(ctx)
  })
}
