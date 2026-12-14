/**
 * The support form: it writes an email for the PC's mail app — nothing is sent
 * from the app itself — with this copy's details when the person wants them.
 * Pure functions, tested in tests/renderer/release.
 */
import type { LicenceStatus } from '@shared/contracts/licence'
import type { SystemInfo } from '@shared/contracts/system'
import { PRODUCT_NAME, SUPPORT_EMAIL } from '@shared/product'

/** Longest mailto: link handed to the mail app; Outlook and others cut longer ones short. */
export const MAILTO_LIMIT = 1800

export const SUPPORT_TOPICS = {
  problem: 'Something isn’t working',
  question: 'How do I…?',
  licence: 'The licence or renewal',
  other: 'Something else'
} as const
export type SupportTopic = keyof typeof SUPPORT_TOPICS

const PLATFORM: Readonly<Record<string, string>> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }

export function platformName(platform: string): string {
  return PLATFORM[platform] ?? platform
}

/** One line on where the licence stands, for the details. */
export function licenceLine(status: LicenceStatus | null | undefined): string | null {
  if (!status) return null
  const who = status.licensedTo ? `licensed to ${status.licensedTo}` : 'free trial'
  const state = status.readOnly ? 'read-only' : status.state
  return `Licence: ${who} (${state}${status.validUntil ? `, until ${status.validUntil}` : ''})`
}

/** This copy's details, one per line, for support and the clipboard. No client data, ever. */
export function copyDetails(info: SystemInfo | null | undefined, status: LicenceStatus | null | undefined): string[] {
  if (!info) return []
  return [
    `${info.productName} ${info.version}${info.packaged ? '' : ' (run from source)'}`,
    `${platformName(info.platform)} (${info.arch}) · Electron ${info.electron} · Chromium ${info.chrome} · Node ${info.node}`,
    licenceLine(status) ?? ''
  ].filter(Boolean)
}

export interface SupportRequest {
  topic: SupportTopic
  message: string
  /** Who is writing and for which firm, when known. */
  from?: { name?: string | null; firm?: string | null }
  /** This copy's details, one per line; empty when the person leaves them out. */
  details: readonly string[]
}

export interface SupportEmail {
  subject: string
  /** The whole message, as it should arrive. */
  body: string
  /** The mailto: link to open. When the message is too long for one, it carries a note to paste the message from the clipboard. */
  url: string
  tooLong: boolean
}

const enc = (s: string): string => encodeURIComponent(s).replace(/%0A/g, '%0D%0A')

const mailto = (subject: string, body: string): string => `mailto:${SUPPORT_EMAIL}?subject=${enc(subject)}&body=${enc(body)}`

export function supportEmail(req: SupportRequest): SupportEmail {
  const subject = `${PRODUCT_NAME} support: ${SUPPORT_TOPICS[req.topic]}`
  const who = [req.from?.name?.trim(), req.from?.firm?.trim()].filter(Boolean).join(', ')
  const parts = [req.message.trim().replace(/\r\n?/g, '\n')]
  if (who) parts.push(`From: ${who}`)
  if (req.details.length) parts.push(['This copy:', ...req.details.map((d) => `  ${d}`)].join('\n'))
  const body = parts.join('\n\n')
  const url = mailto(subject, body)
  if (url.length <= MAILTO_LIMIT) return { subject, body, url, tooLong: false }
  const note = 'The full message is on the clipboard: paste it here (Ctrl V, or ⌘V on a Mac) in place of this line.'
  return { subject, body, url: mailto(subject, note), tooLong: true }
}
