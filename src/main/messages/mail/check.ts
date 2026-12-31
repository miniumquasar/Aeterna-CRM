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
 * known already is passed over.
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
import { MailError, type MailSession, type OpenMailbox } from './reader'
import { takeEmail, type TakeDeps } from './take'

/** The largest email that is taken in whole. Mail services take 25 to 50 MB; a larger one is held by its heading alone. */
export const MOST_EMAIL_BYTES = 60_000_000

export interface CheckDeps extends TakeDeps {
  open: OpenMailbox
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

/** Reads what is new in one folder. */
async function readFolder(db: Db, mailbox: MailboxesRow, role: MailFolderRole, path: string, session: MailSession, deps: CheckDeps, found: MailCheck): Promise<void> {
  const folder = await session.open(path)
  const before = readSoFar(db, mailbox.id, role)
  const after = before && before.path === path && before.uid_validity === folder.uidValidity ? before.last_uid : 0
  const remember = (lastUid: number): void => rememberRead(db, mailbox.id, role, { path, uidValidity: folder.uidValidity, lastUid }, deps.now())
  let last = after
  for (const item of await session.newer(after, mailbox.read_from)) {
    if (!deps.mayGoOn()) throw new Stopped('check')
    if (!isAsItWas(db, mailbox)) throw new Stopped('mailbox')
    const whole = item.sizeBytes <= MOST_EMAIL_BYTES
    const raw = whole ? await session.read(item.uid) : await session.readHeaders(item.uid)
    // Null: it has gone from the mailbox since the folder was listed.
    if (raw !== null) {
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
    last = Math.max(last, item.uid)
    remember(last)
  }
  // Past what was there and isn't read: what came before the first day, and what was taken away.
  const to = Math.max(last, folder.newest)
  if ((before === null || to !== last || after !== before.last_uid) && isAsItWas(db, mailbox)) remember(to)
}

async function readMailbox(db: Db, mailbox: MailboxesRow, deps: CheckDeps, found: MailCheck): Promise<void> {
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
