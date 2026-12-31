/**
 * The practice's mailboxes: the ones the app reads, setting them up, and
 * checking them for new messages (block 11D, 08 §7; OD-150). Owned by the
 * messages domain, whose messages.ts has what becomes of a message.
 *
 * Every channel here answers `unavailable` while the `mailboxes` switch is off
 * (src/shared/files-and-messages.ts). A password is sent to the main process
 * and never back.
 */
import type { CivilDate } from '../domain/dates'
import type { MailSecurity, ReadBackDays } from '../domain/mailboxes'
import type { ChannelTable } from '../ipc/spec'

export interface Mailbox {
  id: number
  /** What the practice calls it. */
  name: string
  /** The email address it is for. */
  address: string
  host: string
  port: number
  security: MailSecurity
  username: string
  /** Whether its Sent folder is read too. */
  readsSent: boolean
  /** Nothing sent before this day is read. */
  readFrom: CivilDate
  paused: boolean
  /** An instant, or null before the first check. */
  lastCheckedAt: string | null
  /** When it was last read to the end. */
  lastReadAt: string | null
  /** What went wrong at the last check, in words. */
  problem: string | null
}

export interface MailboxInput {
  name: string
  address: string
  host: string
  port: number
  security: MailSecurity
  username: string
  /** Left out, the one that is held stays: only while the server and the user name stay the same too. */
  password?: string | null
  readsSent: boolean
  /** For a new one: how far back it is read. */
  readBack?: ReadBackDays
  paused?: boolean
}

/** Adding a mailbox (no `id`) or changing one. */
export interface SaveMailboxInput {
  id?: number | null
  values: MailboxInput
}

/** What trying a mailbox found: it was signed in to, and these are its folders. */
export interface MailboxTried {
  /** How many messages its Inbox holds. */
  inbox: number
  /** Its Sent folder's name on the server, or null where it has none the app can tell. */
  sent: string | null
}

/** What a check came to. */
export interface MailCheck {
  /** Messages read for the first time. */
  read: number
  /** Of them: put on a client's or an enquiry's record at once. */
  filed: number
  /** Waiting on the review list. */
  waiting: number
  /** Left on the server alone: a blocked sender's, a newsletter, the practice's own people's, or sent to nobody it knows. */
  leftOut: number
  /** The mailboxes that couldn't be read, or not to the end, and why. */
  problems: Array<{ mailbox: string; problem: string }>
}

/** The mailboxes' channels: none yet. They arrive with their handlers. */
export type MailboxesContract = Record<never, never>

export const mailboxesChannels = {} as const satisfies ChannelTable<MailboxesContract>
