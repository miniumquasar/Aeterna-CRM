/**
 * A whole email as it goes out: its headers, its text and its files, in the
 * bytes the mail server is given (block 11D, 08 §7.4; docs/04_TRD.md §9.22).
 * Owned by the comms domain.
 *
 * The same bytes are what is kept in the client's folder, so the copy is the
 * email and not an account of it. Its Message-ID is given here, on the domain
 * it is sent from: an answer names it, and the mailbox it is found in again
 * (src/main/messages/mail/) knows it by it. Nothing is ever read from a path
 * or an address by the library that writes it.
 */
import { randomUUID } from 'node:crypto'
import { createTransport } from 'nodemailer'
import type { OutgoingEmail } from './message'
import type { Sender } from './transports'

/** A Message-ID of the app's own, without the angle brackets it is written in. */
export const newMessageId = (from: string): string => `${randomUUID()}@${from.slice(from.lastIndexOf('@') + 1).toLowerCase()}`

/** Writes the email. Blind copies aren't sent from the app, so nothing here names anybody the others don't see. */
export async function composeEmail(from: Sender, replyTo: string | null, email: OutgoingEmail, messageId: string, now: Date): Promise<Buffer> {
  const writer = createTransport({ streamTransport: true, buffer: true, newline: 'windows', disableFileAccess: true, disableUrlAccess: true })
  const answers = email.answers ? `<${email.answers}>` : undefined
  const written = await writer.sendMail({
    from: { name: from.name, address: from.address },
    to: email.to,
    cc: email.cc.length ? email.cc : undefined,
    replyTo: replyTo ?? undefined,
    subject: email.subject,
    text: email.body,
    date: now,
    messageId: `<${messageId}>`,
    inReplyTo: answers,
    references: answers,
    attachments: (email.files ?? []).map((file) => ({ filename: file.name, content: file.content }))
  })
  return written.message as Buffer
}
