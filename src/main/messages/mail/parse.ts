/**
 * What an email says, from the bytes the server gave (block 11D, 08 §7.3;
 * docs/04_TRD.md §9.22). Owned by the messages domain.
 *
 * Everything in an email was written by whoever sent it, its sender included,
 * so nothing here is trusted: names and text lose what isn't text, a date
 * that isn't one is none, and an address that isn't one is no address. What
 * comes out is plain text and the files, and the email itself is kept beside
 * them as it came (take.ts).
 */
import { createHash } from 'node:crypto'
import PostalMime, { type Address, type Attachment } from 'postal-mime'
import { MESSAGE_LIMITS } from '@shared/domain/messages'
import { isEmailAddress } from '../../email/message'
import { htmlToText } from './html-text'

export interface Correspondent {
  name: string | null
  /** In lower case. */
  address: string
}

export interface EmailFile {
  /** As it was named, or by its kind where it wasn't. The one who keeps it makes it safe. */
  name: string
  content: Buffer
}

export interface ParsedEmail {
  /** What the email is known by, without its angle brackets; made of its bytes where it has none of its own. */
  id: string
  /** The emails it answers, the nearest first. */
  answers: string[]
  from: Correspondent | null
  /** Whom it asks to be answered, where that is said. */
  replyTo: Correspondent | null
  /** Everybody it was sent to: To, Cc and, on one that was sent from here, Bcc. */
  to: Correspondent[]
  subject: string | null
  /** An instant, or null where it doesn't say or says nonsense. */
  sentAt: string | null
  /** Plain text. */
  text: string
  files: EmailFile[]
  /** Sent to a list of people: a newsletter, an advertisement, a mailing list's. */
  toAList: boolean
}

/** What stands at the end of a text that was cut. */
export const CUT = '\n\n(The rest is in the email itself.)'

/** As much of an email's HTML as is looked through for its text. */
const MOST_HTML = 2_000_000

// eslint-disable-next-line no-control-regex -- what a text can't hold is what is looked for
const NOT_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g

/** One line of plain text, or null: no new line, nothing invisible, nothing that turns the reading order round. */
const oneLine = (text: string | null | undefined, max: number): string | null => {
  const clean = Array.from((text ?? '').replace(/\s+/g, ' ').replace(NOT_TEXT, '').trim()).slice(0, max).join('').trim()
  return clean === '' ? null : clean
}

const flat = (addresses: readonly Address[] | undefined): Correspondent[] =>
  (addresses ?? []).flatMap((a) => (a.group ? flat(a.group) : [a])).flatMap((a) => {
    const address = String(('address' in a ? a.address : '') ?? '').trim().toLowerCase()
    return isEmailAddress(address) ? [{ name: oneLine(a.name, MESSAGE_LIMITS.senderName), address }] : []
  })

/** What an email with no id of its own is known by. */
export const idOfBytes = (raw: Buffer): string => `sha256:${createHash('sha256').update(raw).digest('hex')}`

/** The ids in a header, without their angle brackets. */
export const idsIn = (header: string | undefined): string[] => [...(header ?? '').matchAll(/<([^<>\s]{1,500})>/g)].map((m) => m[1])

/** How a kind of file is named that came without a name of its own. */
const UNNAMED: Readonly<Record<string, string>> = {
  'application/pdf': 'document.pdf', 'image/jpeg': 'picture.jpg', 'image/png': 'picture.png', 'text/calendar': 'invitation.ics',
  'message/rfc822': 'email.eml', 'text/plain': 'text.txt', 'text/html': 'page.html'
}

/** A picture the text itself shows, a signature's logo say: part of the email, and no file anybody sent. */
const isPartOfText = (a: Attachment): boolean => a.related === true && a.mimeType.startsWith('image/')

function bytesOf({ content, encoding }: Attachment): Buffer {
  if (typeof content === 'string') return Buffer.from(content, encoding === 'base64' ? 'base64' : 'utf8')
  return content instanceof Uint8Array ? Buffer.from(content.buffer, content.byteOffset, content.byteLength) : Buffer.from(content)
}

function textOf(text: string | undefined, html: string | undefined): string {
  const plain = (text ?? '').replace(/\r\n?/g, '\n').replace(NOT_TEXT, '').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim()
  const whole = plain || htmlToText((html ?? '').slice(0, MOST_HTML)).replace(NOT_TEXT, '')
  if (whole.length <= MESSAGE_LIMITS.body) return whole
  // Never through the middle of a character that takes two.
  return `${whole.slice(0, MESSAGE_LIMITS.body - CUT.length).replace(/[\ud800-\udbff]$/, '')}${CUT}`
}

/** Reads an email. Throws when it can't be read as one at all. */
export async function parseEmail(raw: Buffer): Promise<ParsedEmail> {
  const mail = await PostalMime.parse(raw, { forceRfc822Attachments: true, maxNestingDepth: 50, maxPartCount: 1_000 })
  const header = (name: string): string => mail.headers.find((h) => h.key === name)?.value ?? ''
  const [from = null] = flat(mail.from ? [mail.from] : undefined)
  const [replyTo = null] = flat(mail.replyTo)
  const at = mail.date === undefined ? NaN : Date.parse(mail.date)
  const [id] = idsIn(mail.messageId)
  const seen = new Set<string>()
  const answers = [...idsIn(mail.inReplyTo), ...idsIn(mail.references).reverse()].filter((x) => !seen.has(x) && seen.add(x))
  return {
    id: id ?? idOfBytes(raw),
    answers: answers.slice(0, 50),
    from,
    replyTo,
    to: flat([...(mail.to ?? []), ...(mail.cc ?? []), ...(mail.bcc ?? [])]),
    subject: oneLine(mail.subject, MESSAGE_LIMITS.subject),
    sentAt: Number.isNaN(at) ? null : new Date(at).toISOString(),
    text: textOf(mail.text, mail.html),
    files: mail.attachments.filter((a) => !isPartOfText(a)).map((a) => ({ name: oneLine(a.filename, 200) ?? UNNAMED[a.mimeType] ?? 'file', content: bytesOf(a) })),
    toAList: /^(bulk|list|junk)$/i.test(header('precedence').trim()) || header('list-id') !== '' || header('list-unsubscribe') !== ''
  }
}
