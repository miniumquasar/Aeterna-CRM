/**
 * Checking the practice's mailboxes for what is new (block 11D, 08 §7.2;
 * docs/04_TRD.md §9.22). Owned by the messages domain.
 *
 * Each mailbox in turn: signed in to, its Sent folder read, then its Inbox,
 * so that an answer finds the email it answers. A folder is read from where
 * the last check stopped, one message at a time, and how far it has been read
 * is remembered after each one: the app can close at any moment and the next
 * check goes on from there. A server that has numbered a folder's messages
 * anew is read again from the first day this mailbox is read from, and what is
 * known already is passed over. A mailbox of Microsoft 365 keeps no numbers:
 * the service says itself what is new since the last check (followFolder()).
 *
 * One mailbox that can't be read holds up none of the others. What is wrong is
 * kept with it, in words, until a check goes through.
 */
import type { MailCheck } from '@shared/contracts/mailboxes'
import type { MailFolderRole } from '@shared/domain/mailboxes'
import type { Db } from '../../db/connection'
import type { MailboxesRow } from '../../db/schema.generated'
import { UserFacingError } from '../../ipc/errors'
import { accountOf, mailboxRows, readSoFar, rememberChecked, rememberRead } from './mailboxes'
import { MailError, MarkLost, type FollowedSession, type MailSession, type OpenMailbox } from './reader'
import { takeEmail, type TakeDeps } from './take'

/** The largest email that is taken in whole. Mail services take 25 to 50 MB; a larger one is held by its heading alone. */
export const MOST_EMAIL_BYTES = 60_000_000

export interface CheckDeps extends TakeDeps {
  open: OpenMailbox
  /** Opens one of Microsoft 365. */
  follow(mailbox: MailboxesRow): Promise<FollowedSession>
  now(): Date
  /** Asked before each email: whether the app may still write, and isn't closing. */
  mayGoOn(): boolean
  /** Told after each email that changed something: whose record it went on, if anybody's, and whether it said that one sent to them came back. */
  onTaken(taken: { clientId: number | null; enquiryId: number | null; cameBack?: boolean }): void
}

/** Thrown to stop where it is, with nothing wrong: the whole check, or the reading of a mailbox that has been removed or changed meanwhile. */
class Stopped extends Error {
  constructor(readonly what: 'check' | 'mailbox') {
    super(`the ${what} was stopped`)
  }
}

/** Whether a mailbox is still set up as it was when this check began. */
const isAsItWas = (db: Db, mailbox: MailboxesRow): boolean => db.prepare('SELECT updated_at FROM mailboxes WHERE id = ?').pluck().get(mailbox.id) === mailbox.updated_at

const UNEXPECTED = 'Something went wrong while this mailbox was read. The next check tries again.'

/** Refuses to go on once the check has to end, or the mailbox isn't what it was. */
function goOn(db: Db, mailbox: MailboxesRow, deps: CheckDeps): void {
  if (!deps.mayGoOn()) throw new Stopped('check')
  if (!isAsItWas(db, mailbox)) throw new Stopped('mailbox')
}

/** Takes one email in, and counts what became of it. */
async function takeOne(db: Db, mailbox: MailboxesRow, role: MailFolderRole, raw: Buffer, whole: boolean, deps: CheckDeps, found: MailCheck): Promise<void> {
  const taken = await takeEmail(db, { mailboxId: mailbox.id, role, raw, whole }, deps, deps.now())
  if (taken.became !== 'known') found.read++
  if (taken.became === 'filed') found.filed++
  else if (taken.became === 'waiting') found.waiting++
  else if (taken.became === 'leftOut') found.leftOut++
  else if (taken.became === 'returned') found.returned = (found.returned ?? 0) + 1
  if (taken.became === 'filed') deps.onTaken(taken)
  else if (taken.became === 'returned') deps.onTaken({ clientId: taken.clientId, enquiryId: null, cameBack: true })
  else if (taken.became === 'waiting') deps.onTaken({ clientId: null, enquiryId: null })
}

/** Reads what is new in one folder. */
async function readFolder(db: Db, mailbox: MailboxesRow, role: MailFolderRole, path: string, session: MailSession, deps: CheckDeps, found: MailCheck): Promise<void> {
  const folder = await session.open(path)
  const before = readSoFar(db, mailbox.id, role)
  const after = before && before.path === path && before.uid_validity === folder.uidValidity ? before.last_uid : 0
  const remember = (lastUid: number): void => rememberRead(db, mailbox.id, role, { path, uidValidity: folder.uidValidity, lastUid }, deps.now())
  let last = after
  for (const item of await session.newer(after, mailbox.read_from)) {
    goOn(db, mailbox, deps)
    const whole = item.sizeBytes <= MOST_EMAIL_BYTES
    const raw = whole ? await session.read(item.uid) : await session.readHeaders(item.uid)
    // Null: it has gone from the mailbox since the folder was listed.
    if (raw !== null) await takeOne(db, mailbox, role, raw, whole, deps, found)
    last = Math.max(last, item.uid)
    remember(last)
  }
  // Past what was there and isn't read: what came before the first day, and what was taken away.
  const to = Math.max(last, folder.newest)
  if ((before === null || to !== last || after !== before.last_uid) && isAsItWas(db, mailbox)) remember(to)
}

/** What stands before the empty line: an email's headers, for one that is too large to take in. */
function headersOf(raw: Buffer): Buffer {
  const ends = [raw.indexOf('\r\n\r\n'), raw.indexOf('\n\n')].filter((at) => at >= 0)
  return ends.length === 0 ? raw.subarray(0, 64 * 1024) : raw.subarray(0, Math.min(...ends) + 2)
}

/** Written beside a mark, which has no numbering of its own that could change. */
const BY_MARK = 'mark'

/**
 * Reads what is new in one folder of a mailbox that is followed by a mark, a
 * few at a time. The mark moves on once those have been taken in, so a check
 * that ends half way goes on from there, and reads again only what it had
 * begun: what is known already is passed over.
 */
async function followFolder(db: Db, mailbox: MailboxesRow, role: MailFolderRole, folder: string, session: FollowedSession, deps: CheckDeps, found: MailCheck): Promise<void> {
  let mark = readSoFar(db, mailbox.id, role)?.mark ?? null
  let startedAgain = false
  for (;;) {
    let news: Awaited<ReturnType<FollowedSession['next']>>
    try {
      news = await session.next(folder, mark, mailbox.read_from)
    } catch (err) {
      // From the first day again, once.
      if (!(err instanceof MarkLost) || startedAgain) throw err
      startedAgain = true
      mark = null
      continue
    }
    for (const id of news.ids) {
      goOn(db, mailbox, deps)
      const raw = await session.read(id)
      // Null: it has gone from the folder since that was listed.
      if (raw === null) continue
      const whole = raw.length <= MOST_EMAIL_BYTES
      await takeOne(db, mailbox, role, whole ? raw : headersOf(raw), whole, deps, found)
    }
    goOn(db, mailbox, deps)
    rememberRead(db, mailbox.id, role, { path: folder, uidValidity: BY_MARK, lastUid: 0, mark: news.mark }, deps.now())
    if (!news.more) return
    mark = news.mark
  }
}

async function readMailbox(db: Db, mailbox: MailboxesRow, deps: CheckDeps, found: MailCheck): Promise<void> {
  if (mailbox.service === 'microsoft365') {
    const session = await deps.follow(mailbox)
    if (mailbox.reads_sent === 1) await followFolder(db, mailbox, 'sent', session.sent, session, deps, found)
    return followFolder(db, mailbox, 'inbox', session.inbox, session, deps, found)
  }
  const session = await deps.open(accountOf(mailbox))
  try {
    if (mailbox.reads_sent === 1 && session.sent !== null) await readFolder(db, mailbox, 'sent', session.sent, session, deps, found)
    await readFolder(db, mailbox, 'inbox', session.inbox, session, deps, found)
  } finally {
    await session.close()
  }
}

/** Checks every mailbox that isn't paused, and says what came of it. */
export async function checkMailboxes(db: Db, deps: CheckDeps): Promise<MailCheck> {
  const found: MailCheck = { read: 0, filed: 0, waiting: 0, leftOut: 0, problems: [] }
  for (const mailbox of mailboxRows(db)) {
    if (mailbox.paused === 1) continue
    if (!deps.mayGoOn()) break
    let problem: string | null = null
    try {
      await readMailbox(db, mailbox, deps, found)
    } catch (err) {
      if (err instanceof Stopped && err.what === 'check') break
      if (err instanceof Stopped) continue
      problem = err instanceof MailError || err instanceof UserFacingError ? err.message : UNEXPECTED
      if (problem === UNEXPECTED) deps.log(`The mailbox ${mailbox.id} couldn’t be read to the end.`, err)
    }
    if (!deps.mayGoOn()) break
    if (!isAsItWas(db, mailbox)) continue
    rememberChecked(db, mailbox.id, problem, problem === null, deps.now())
    if (problem !== null) found.problems.push({ mailbox: mailbox.name, problem })
  }
  return found
}
