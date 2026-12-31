/**
 * A mail server's report that an email didn't arrive (block 11E, 08 §7.5; RFC
 * 3464): which email it is about, whom it didn't reach and why. Owned by the
 * messages domain.
 *
 * Only a report in the form mail servers write for programs to read is taken
 * for one, and only one that says it has given up: that it is still trying is
 * no news anybody has to act on. Like all of an email, what it says was
 * written by whoever sent it, so its words are shown as words.
 */
import type { Attachment } from 'postal-mime'
import { isEmailAddress } from '../../email/message'
import { idsIn, oneLine } from './words'

export interface Returned {
  /** The ids of the email it is about, without their brackets: the one the report has with it, then what it answers. */
  ids: string[]
  /** Whether the server has given up. */
  gaveUp: boolean
  address: string | null
  /** In the server's own words. */
  reason: string | null
}

/** The longest reason that is kept. */
const MOST_REASON = 300

const textOf = ({ content, encoding }: Attachment): string =>
  typeof content === 'string' ? Buffer.from(content, encoding === 'base64' ? 'base64' : 'utf8').toString('latin1') : Buffer.from(content instanceof Uint8Array ? content : new Uint8Array(content)).toString('latin1')

/** The headers at the start of a text, one to a line whatever way they were folded. */
const headersOf = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/\n[ \t]+/g, ' ')

/** The value of a field of the report, from the group that says whom it didn't reach. */
const field = (group: string, name: string): string | null => new RegExp(`^${name}:[ \\t]*(.+)$`, 'im').exec(group)?.[1]?.trim() ?? null

/** What a report says; null for an email that isn't one. */
export function returnedIn(contentType: string, attachments: readonly Attachment[], answers: readonly string[]): Returned | null {
  if (!/^multipart\/report\b/i.test(contentType) || !/report-type\s*=\s*"?delivery-status/i.test(contentType)) return null
  const report = attachments.find((a) => a.mimeType === 'message/delivery-status')
  if (!report) return null
  // The first group is about the message; there is one more for each person it was for.
  const groups = headersOf(textOf(report).slice(0, 100_000)).split(/\n\s*\n/)
  const failed = groups.find((group) => /^failed\b/i.test(field(group, 'Action') ?? ''))
  const group = failed ?? groups.find((g) => field(g, 'Action') !== null) ?? ''
  const written = (field(group, 'Original-Recipient') ?? field(group, 'Final-Recipient') ?? '').replace(/^[^;]*;/, '').trim().replace(/^<|>$/g, '').toLowerCase()
  const why = (field(group, 'Diagnostic-Code') ?? '').replace(/^[a-z0-9-]+;\s*/i, '') || field(group, 'Status')
  const original = attachments.find((a) => a.mimeType === 'message/rfc822' || a.mimeType === 'text/rfc822-headers')
  const heading = original ? headersOf(textOf(original).slice(0, 100_000)).split('\n\n')[0] : ''
  return { ids: [...new Set([...idsIn(field(heading, 'Message-ID') ?? undefined), ...answers])], gaveUp: failed !== undefined, address: isEmailAddress(written) ? written : null, reason: oneLine(why, MOST_REASON) }
}
