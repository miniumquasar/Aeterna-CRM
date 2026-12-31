/**
 * What an answer to an email starts from (block 11D): whom it goes to, its
 * subject, and the email it answers, quoted as every mail program does. Owned
 * by the comms domain.
 */
import type { Communication } from '@shared/contracts/comms'
import { COMMS_LIMITS } from '@shared/domain/comms'
import { formatInstant } from '@shared/domain/dates'
import { senderKey } from '@shared/domain/messages'

/** As much of what is answered as is quoted, so that there is room to write. */
const MOST_QUOTED = Math.floor(COMMS_LIMITS.body / 2)

export interface ReplyStart {
  /** The address it came from; null when the item doesn't say one. */
  to: string | null
  subject: string
  body: string
}

/** The address in 'Ann Lee (ann.lee@example.com)', as a filed email says who it is from, or in one that is only an address. */
export const addressIn = (withWhom: string | null): string | null => (withWhom === null ? null : senderKey('email', /\(([^()]*)\)\s*$/.exec(withWhom)?.[1] ?? withWhom))

export function replyTo(item: Pick<Communication, 'subject' | 'body' | 'withWhom' | 'happenedAt'>): ReplyStart {
  const said = item.body.slice(0, MOST_QUOTED).split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')
  const subject = item.subject ?? ''
  return {
    to: addressIn(item.withWhom),
    subject: (/^re:/i.test(subject) ? subject : `Re: ${subject}`).trim().slice(0, COMMS_LIMITS.subject),
    body: `\n\nOn ${formatInstant(item.happenedAt)}, ${item.withWhom ?? 'you'} wrote:\n${said}`
  }
}

/** A message without the lines it quotes: what is still to fill in is looked for only in what was written. */
export const withoutQuoted = (body: string): string => body.split('\n').filter((line) => !line.startsWith('>')).join('\n')
