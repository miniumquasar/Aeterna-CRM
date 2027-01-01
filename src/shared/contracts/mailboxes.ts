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
import type { MailSecurity, MailService, ReadBackDays } from '../domain/mailboxes'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

export interface Mailbox {
  id: number
  /** What the practice calls it. */
  name: string
  /** The email address it is for. */
  address: string
  service: MailService
  /** For one of Microsoft 365: who signed in to it. A shared mailbox has another address than theirs. */
  account: string | null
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

/**
 * Signing in to a mailbox of Microsoft 365 in the PC's browser, and adding it;
 * or, with an `id`, signing in again to one that is there, which changes
 * nothing else about it.
 */
export type SignInMailboxInput =
  | { id: number }
  | {
      id?: null
      values: {
        name: string
        /** A shared mailbox's address; left empty, the mailbox of whoever signs in. */
        address: string
        readsSent: boolean
        readBack: ReadBackDays
      }
    }

/** Adding a mailbox (no `id`) or changing one. Of one of Microsoft 365 the name, `readsSent` and `paused` can be changed. */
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
  /** Emails of the practice's that a mail server says didn't arrive; not there when there are none. */
  returned?: number
  /** The mailboxes that couldn't be read, or not to the end, and why. */
  problems: Array<{ mailbox: string; problem: string }>
}

/** Where the mail stands, for the screens that show messages. */
export interface MailStatus {
  /** How many mailboxes are read; 0 when none is set up, or all are paused. */
  mailboxes: number
  checking: boolean
  /** The oldest of the mailboxes' last checks, an instant; null while one hasn't been checked. */
  lastCheckedAt: string | null
  /** Why no mailbox is read at present, in words; null when nothing stands in the way. The mail waits on the server. */
  stopped: string | null
  problems: Array<{ mailbox: string; problem: string }>
}

export interface MailboxesContract {
  /** The mailboxes, for managers and partners. */
  'mailboxes.list': ChannelSpec<void, Mailbox[]>
  /** Where the mail stands. For managers and partners. */
  'mailboxes.status': ChannelSpec<void, MailStatus>
  /** Signs in with what was typed and says what was found. Partners. */
  'mailboxes.try': ChannelSpec<SaveMailboxInput, MailboxTried>
  /** Adds or changes one. Partners. */
  'mailboxes.save': ChannelSpec<SaveMailboxInput, Mailbox>
  /** Opens Microsoft's sign-in in the browser, waits for it (at most five minutes), and adds the mailbox or signs in to it again. Partners; behind `microsoftMailboxes`. */
  'mailboxes.signIn': ChannelSpec<SignInMailboxInput, Mailbox>
  /** Stops reading one and forgets its password. What came from it stays. Partners. */
  'mailboxes.remove': ChannelSpec<{ id: number }, void>
  /** Checks every mailbox now, or waits for the check that is running. Managers and partners. */
  'mailboxes.check': ChannelSpec<void, MailCheck>
}

export const mailboxesChannels = {
  'mailboxes.list': { kind: 'read' },
  'mailboxes.status': { kind: 'read' },
  'mailboxes.try': { kind: 'read' },
  'mailboxes.save': { kind: 'write' },
  'mailboxes.signIn': { kind: 'write' },
  'mailboxes.remove': { kind: 'write' },
  // Each email it files has its own entry in the audit log; that it looked is no change.
  'mailboxes.check': { kind: 'write', audited: false }
} as const satisfies ChannelTable<MailboxesContract>
