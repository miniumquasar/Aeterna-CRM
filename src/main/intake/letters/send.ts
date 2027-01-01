/**
 * Emailing a letter (block 11H, 08 §10; docs/04_TRD.md §9.25): the email it
 * goes with, ready to be looked at, and sending it with its PDF. A person
 * presses Send each time. Owned by the intake domain.
 *
 * To a client it goes as every email does (src/main/email/service.ts): it is
 * in their conversation, with its file and a copy in their folder. An enquiry
 * has no conversation, so it goes on their timeline, and the letter keeps the
 * email's Message-ID, by which the copy in the Sent folder is known
 * (sentAsLetter()). A clearance letter is about the client and goes to their
 * previous accountant, and it is in the client's conversation all the same.
 *
 * One that was sent marks the letter as sent. One opened in the mail app
 * doesn't: only a person knows whether it went.
 */
import type { LetterEmail, SendLetterInput, SendLetterResult } from '@shared/contracts/letters'
import { fillMergeFields } from '@shared/domain/comms'
import type { LetterKind } from '@shared/domain/letters'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../../db/connection'
import type { AttachedFile } from '../../email/files'
import { emailStatus, sendElsewhere, sendEmail, type EmailDeps } from '../../email/service'
import { conflict, notFound } from '../../ipc/errors'
import { record, requiredId } from '../../ipc/input'
import { enquiryFor } from '../access'
import { requireOpen } from '../enquiries'
import { writeEntry } from '../timeline'
import { moveLetter } from './course'
import { factsOf, getLetter, letterFor, type LetterRecord } from './letters'
import { letterSettings } from './settings'
import { letterValues } from './values'

export interface SendDeps extends EmailDeps {
  /** The files of an enquiry's folder, from the files domain. */
  enquiryFile: { read(id: number, mostBytes: number): Promise<AttachedFile>; show(id: number): Promise<void> }
}

/** The letter, made and not yet answered, with its file still there. */
function toSend(db: Db, actor: Actor, id: number): LetterRecord & { client_file_id: number } {
  const letter = letterFor(db, actor, id)
  if (letter.state === 'draft') throw conflict('Make the letter into a PDF first.')
  if (letter.state !== 'ready' && letter.state !== 'sent') throw conflict('This letter is no longer waiting to be sent or answered.')
  if (letter.client_file_id === null) throw notFound('The letter’s PDF is no longer among their files, so it can’t be sent from here.')
  return letter as LetterRecord & { client_file_id: number }
}

export function letterEmail(db: Db, actor: Actor, id: number, now: Date): LetterEmail {
  const letter = toSend(db, actor, id)
  const values = letterValues(db, actor, factsOf(letter), now)
  const { files } = emailStatus(db, actor)
  return {
    to: (letter.kind === 'clearance' ? letter.to_email : values.contact_email) ?? '',
    subject: letter.title,
    body: fillMergeFields(letterSettings(db).wording[letter.kind as LetterKind].email, values),
    how: files && files.how !== 'refused' ? files.how : 'none'
  }
}

export async function sendLetter(db: Db, actor: Actor, req: SendLetterInput | undefined, deps: SendDeps, now: Date): Promise<SendLetterResult> {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The letter')
  const letter = toSend(db, actor, id)
  const fileId = letter.client_file_id
  if (emailStatus(db, actor).files === undefined) throw conflict('Files can’t go with an email in this version. Send the PDF yourself, then mark the letter as sent.')
  const written = { to: body.to, cc: body.cc, subject: body.subject, body: body.body }
  // Sent a second time, it stays sent on the day it first went.
  const gone = (): void => void (letterFor(db, actor, id).state === 'ready' && moveLetter(db, actor, { id, to: 'sent' }, now))

  if (letter.client_id !== null) {
    const sent = await sendEmail(db, actor, { ...written, clientId: letter.client_id, files: [fileId] }, deps, now)
    if (sent.outcome === 'sent') gone()
    return { outcome: sent.outcome, error: sent.error, onClipboard: sent.onClipboard, letter: getLetter(db, actor, id, now) }
  }

  const enquiryId = letter.enquiry_id as number
  requireOpen(enquiryFor(db, actor, enquiryId))
  const sent = await sendElsewhere(db, written, { read: (most) => deps.enquiryFile.read(fileId, most), show: () => deps.enquiryFile.show(fileId) }, deps, now)
  if (sent.outcome === 'sent') {
    db.transaction(() => {
      writeEntry(db, { enquiryId, kind: 'email', direction: 'outgoing', subject: sent.subject, body: sent.body, happenedAt: now.toISOString(), authorId: actor.id }, actor.id, now)
      db.prepare('UPDATE letters SET message_id = ? WHERE id = ?').run(sent.messageId, id)
      gone()
    })()
  }
  return { outcome: sent.outcome, error: sent.outcome === 'failed' ? sent.error : null, onClipboard: sent.outcome === 'opened' && sent.onClipboard, letter: getLetter(db, actor, id, now) }
}

/** Whether an email with this Message-ID, written with its brackets or without, is one a letter went to an enquiry with. */
export const sentAsLetter = (db: Db, messageId: string): boolean => {
  const bare = messageId.replace(/^<|>$/g, '')
  return db.prepare('SELECT 1 FROM letters WHERE message_id IN (?, ?)').get(bare, `<${bare}>`) !== undefined
}
