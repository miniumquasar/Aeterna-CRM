/**
 * What becomes of one email that was read from a mailbox (block 11D, 08 §7.3;
 * docs/04_TRD.md §9.22). Owned by the messages domain.
 *
 * Whose it is goes by the address alone: the sender's, or on one the practice
 * sent, whom it was sent to. When exactly one client or one open enquiry has
 * it, the email is theirs. When several clients have it, as one director's
 * address can, an answer to an email the app knows is that client's. In every
 * other case nothing is guessed and a person decides, on the review list.
 *
 * Every email is held first, encrypted, with its files and the email itself,
 * and only then filed, by the same steps as a person's attaching (filing.ts).
 * Whatever stops the app on the way, the email is on a record or on the
 * review list, and never nowhere. When filing can't be done it waits there
 * with why.
 *
 * A mail server's report that an email of the practice's didn't arrive goes
 * on that email, in the client's conversation (block 11E).
 *
 * Left on the server, and not held: what the practice's own people send each
 * other, what a blocked sender sends, what goes to a list of people from
 * somebody the practice doesn't know (a newsletter), and what the practice
 * sent to somebody it doesn't know. The server is never changed, so all of it
 * is still in the mailbox.
 */
import type { MailFolderRole } from '@shared/domain/mailboxes'
import { senderKey, type MessageWait } from '@shared/domain/messages'
import { SYSTEM_ACTOR } from '../../access/audit'
import type { Db } from '../../db/connection'
import { whoHasAddress } from '../../intake/duplicates'
import { sentAsLetter } from '../../intake/letters/send'
import { recordReturn } from '../../records/comms/returns'
import { fileToClient } from '../file-to-client'
import { fileToEnquiry } from '../file-to-enquiry'
import type { FilingDeps } from '../filing'
import { filesOf, holdMessage } from '../messages'
import { idOfBytes, parseEmail, type Correspondent, type ParsedEmail } from './parse'
import type { Returned } from './returned'

export interface MailToTake {
  mailboxId: number
  role: MailFolderRole
  /** As the server gave it; its headers alone when it is too large to take in. */
  raw: Buffer
  whole: boolean
}

export type TakenEmail =
  | { became: 'filed'; clientId: number | null; enquiryId: number | null }
  | { became: 'waiting' }
  /** Left on the server. */
  | { became: 'leftOut' }
  /** Read before, or sent from the app itself. */
  | { became: 'known' }
  /** A mail server's report that an email of the practice's to this client didn't arrive. */
  | { became: 'returned'; clientId: number }

export interface TakeDeps extends FilingDeps {
  /** The app's data folder. */
  dataRoot: string
  /** The practice's own addresses (own.ts). */
  own: ReadonlySet<string>
  /** Told what couldn't be filed and why, and never what an email says or who sent it. */
  log(message: string, err?: unknown): void
}

/** What is said in place of the text of an email that is too large. */
export const TOO_LARGE_TEXT = '(This email is too large for AETERNA CRM to take in, so only its heading was read. The whole of it is in the mailbox.)'
/** What stands for a sender the email doesn't name. */
export const NO_ADDRESS = 'an unknown address'

type Known = { kind: 'client' | 'enquiry'; id: number }

/** Whose one email is: the one it is filed with, and which of its correspondents that goes by; or why nobody can say. */
type Whose = { by: Correspondent | null; is: Known } | { by: Correspondent | null; waits: MessageWait } | 'nobody'

const isOwn = (own: ReadonlySet<string>, c: Correspondent): boolean => own.has(senderKey('email', c.address) ?? '')

/** Who an email that came in is from. A website's form sends as the practice itself and asks for the answer to go to whoever filled it in. */
function senderOf(mail: ParsedEmail, own: ReadonlySet<string>): Correspondent | null | 'own' {
  if (!mail.from || !isOwn(own, mail.from)) return mail.from
  return mail.replyTo && !isOwn(own, mail.replyTo) ? mail.replyTo : 'own'
}

/** The email in a client's conversation that this one answers. Ids are compared with and without the brackets they are written in. */
function answeredBy(db: Db, mail: Pick<ParsedEmail, 'answers'>): { id: number; client_id: number } | null {
  const find = db.prepare('SELECT id, client_id FROM communications WHERE message_id IN (?, ?) ORDER BY id LIMIT 1')
  for (const id of mail.answers) {
    const found = find.get(id, `<${id}>`) as { id: number; client_id: number } | undefined
    if (found) return found
  }
  return null
}

function whoseIs(db: Db, correspondents: readonly Correspondent[], answeredClient: number | null): Whose {
  const all = new Map<string, { by: Correspondent; is: Known }>()
  for (const by of correspondents) for (const is of whoHasAddress(db, by.address)) if (!all.has(`${is.kind}:${is.id}`)) all.set(`${is.kind}:${is.id}`, { by, is })
  if (all.size === 0) return 'nobody'
  const [first] = all.values()
  if (all.size === 1) return first
  return all.get(`client:${answeredClient}`) ?? { by: first.by, waits: 'several' }
}

/** What an email says; for one that can't be read as one at all, nothing but itself, so that a person sees it and those after it are read. */
async function readable(raw: Buffer): Promise<ParsedEmail> {
  try {
    return await parseEmail(raw)
  } catch {
    return { id: idOfBytes(raw), answers: [], from: null, replyTo: null, to: [], subject: null, sentAt: null, text: '', files: [], ownId: null, toAList: false, returned: null }
  }
}

/** The email's own file, as any mail program opens it. */
const itself = (mail: ParsedEmail, raw: Buffer): { name: string; content: Buffer } => ({ name: `${Array.from(mail.subject ?? 'Email').slice(0, 80).join('').trim()}.eml`, content: raw })

/** Files a message that is held and is plainly one client's or enquiry's; false when it can't be, and then it waits. */
async function file(db: Db, id: number, whose: Known, deps: TakeDeps, now: Date): Promise<boolean> {
  const to = (await deps.findPlace()) ? ('folder' as const) : ('encrypted' as const)
  const files = filesOf(db, id).filter((f) => f.state === 'held').map((f) => ({ id: f.id, to, category: 'general' as const }))
  try {
    if (whose.kind === 'client') await fileToClient(db, SYSTEM_ACTOR, { id, clientId: whose.id, files }, deps, now)
    else await fileToEnquiry(db, SYSTEM_ACTOR, { id, enquiryId: whose.id, files }, deps, now)
    return true
  } catch (err) {
    deps.log(`Email ${id} couldn’t be filed by itself, so it waits on the review list.`, err)
    return false
  }
}

/**
 * What becomes of a mail server's report: an email of the practice's that it
 * says didn't arrive is marked as come back, once. Any other report stays on
 * the server: one that it is still trying, or on an email the app doesn't know.
 */
function returned(db: Db, report: Returned, now: Date): TakenEmail {
  const about = report.gaveUp ? answeredBy(db, { answers: report.ids }) : null
  if (!about || !recordReturn(db, about.id, { address: report.address, reason: report.reason }, now)) return { became: 'leftOut' }
  return { became: 'returned', clientId: about.client_id }
}

/**
 * Whether an email in a Sent folder is one the app sent itself through
 * Microsoft 365, which gave it an id the app wasn't told. It is known by the
 * app's own id in its header, and takes the other from then on, so that an
 * answer to it, or its coming back, is known by that. Asked of a Sent folder
 * alone: in what comes in, anybody could write such a header.
 */
function sentByTheApp(db: Db, ownId: string, id: string): boolean {
  const { changes } = db.prepare('UPDATE communications SET message_id = ? WHERE message_id = ?').run(id, ownId)
  return changes > 0
}

/** Takes in one email. Throws only while nothing of it is held yet, so that it is read again at the next check. */
export async function takeEmail(db: Db, given: MailToTake, deps: TakeDeps, now: Date): Promise<TakenEmail> {
  const sent = given.role === 'sent'
  const mail = await readable(given.raw)
  if (db.prepare('SELECT 1 FROM communications WHERE message_id IN (?, ?)').get(mail.id, `<${mail.id}>`) || sentAsLetter(db, mail.id)) return { became: 'known' }

  if (sent && mail.ownId !== null && sentByTheApp(db, mail.ownId, mail.id)) return { became: 'known' }

  if (!sent && mail.returned) return returned(db, mail.returned, now)
  const sender = sent ? null : senderOf(mail, deps.own)
  if (sender === 'own') return { became: 'leftOut' }
  const others = sent ? mail.to.filter((c) => !isOwn(deps.own, c)) : sender ? [sender] : []
  const answered = answeredBy(db, mail)
  const whose = whoseIs(db, others, answered?.client_id ?? null)
  if (whose === 'nobody' && (sent || (mail.toAList && others.length > 0))) return { became: 'leftOut' }

  const by = whose === 'nobody' ? (others[0] ?? null) : whose.by
  const waits: MessageWait = !given.whole ? 'too_large' : by === null ? 'unreadable' : whose === 'nobody' ? 'unknown' : 'waits' in whose ? whose.waits : 'folder'
  const held = await holdMessage(
    db,
    SYSTEM_ACTOR,
    {
      channel: 'email', source: 'mailbox', direction: sent ? 'outgoing' : 'incoming', outsideId: mail.id, senderName: by?.name ?? null, senderAddress: by?.address ?? NO_ADDRESS,
      subject: mail.subject, body: given.whole ? mail.text : TOO_LARGE_TEXT, sentAt: mail.sentAt !== null && mail.sentAt <= now.toISOString() ? mail.sentAt : now.toISOString(),
      files: mail.files, ...(given.whole ? { email: itself(mail, given.raw) } : {}), mailboxId: given.mailboxId, answersId: answered?.id ?? null, waitsFor: waits
    },
    deps,
    now
  )
  if (held.outcome === 'known') return { became: 'known' }
  if (held.outcome === 'blocked') return { became: 'leftOut' }
  if (held.skipped.length > 0) {
    // Not all of it could be kept, so a person looks at it.
    db.prepare("UPDATE messages SET waits_for = 'unreadable' WHERE id = ?").run(held.id)
    return { became: 'waiting' }
  }
  if (waits !== 'folder' || whose === 'nobody' || !('is' in whose)) return { became: 'waiting' }
  if (!(await file(db, held.id, whose.is, deps, now))) return { became: 'waiting' }
  return { became: 'filed', clientId: whose.is.kind === 'client' ? whose.is.id : null, enquiryId: whose.is.kind === 'enquiry' ? whose.is.id : null }
}
