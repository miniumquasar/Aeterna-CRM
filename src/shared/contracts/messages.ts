/**
 * The review list: messages from senders the app can't place, held encrypted
 * until a person makes an enquiry of one, attaches it to a client or an
 * enquiry, blocks its sender or dismisses it (block 11C,
 * docs/08_Client_Files_Messages_Onboarding.md §6; OD-151). Owned by the
 * messages domain, which the mailboxes (block 11D), group reminders (11E) and
 * the WhatsApp link (11F) will extend.
 *
 * Every channel here answers `unavailable` while the `enquiries` switch is off
 * (src/shared/files-and-messages.ts). The channels arrive task by task
 * (docs/06_Plan.md, block 11C).
 */
import type { DocumentCategory } from '../domain/comms'
import type { CivilDate } from '../domain/dates'
import type { MessageChannel, MessageWait, SenderRule } from '../domain/messages'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { EnquiryInput, EnquiryMatch } from './intake'

/** How many messages one page of the review list holds. */
export const HELD_PAGE_SIZE = 50

/** What the review list asks for. Both parts are optional. */
export interface HeldMessagesQuery {
  /** One channel's, or everyone's where none is given. */
  channel?: MessageChannel | null
  /** From 1. Asked for a page past the last, the last is answered. */
  page?: number | null
}

/** A message that waits for a person, as the list shows it. */
export interface HeldMessage {
  id: number
  channel: MessageChannel
  /** As it came: anyone can write any name, so the address or the number is always shown with it. */
  senderName: string | null
  senderAddress: string
  subject: string | null
  /** How its text starts, on one line. */
  preview: string
  /** When it was sent, an instant. */
  sentAt: string
  /** How many files came with it. */
  files: number
  /** The day it is deleted if nobody acts. */
  deleteOn: CivilDate
  /** The practice sent it, and its Sent folder was read: the sender is then whom it was sent to. */
  sent?: true
  /** Why the app didn't file it by itself. Not there for one added by hand. */
  waitsFor?: MessageWait
}

export interface HeldMessagePage {
  /** The newest first. */
  rows: HeldMessage[]
  /** How many there are on the channel asked for. */
  total: number
  page: number
  pageSize: number
  pages: number
  /** How many wait on each channel, whatever was asked. */
  counts: Record<MessageChannel, number>
}

/** A file that came with a message. */
export interface HeldFileSummary {
  id: number
  fileName: string
  sizeBytes: number
  /**
   * `opens`: a read-only copy opens in its own program. `kept`: it is kept,
   * and isn't opened from here. `refused`: a program or a script, which is
   * named and not kept at all.
   */
  can: 'opens' | 'kept' | 'refused'
}

/** A held message, whole. Its text is plain, and shown as text. */
export interface HeldMessageDetail extends Omit<HeldMessage, 'files' | 'preview'> {
  body: string
  files: HeldFileSummary[]
  /** How many messages of this sender's wait, this one among them: what blocking the sender deletes. */
  fromSender: number
  /** The practice's own email that it answers, when it names one the app knows. */
  answers?: { subject: string | null; sentAt: string; clientName: string }
}

/** A message a person adds by hand: one that came another way. */
export interface AddMessageInput {
  channel: MessageChannel
  senderName?: string | null
  senderAddress: string
  /** For an email. */
  subject?: string | null
  body: string
  /** An instant, never in the future; now where none is given. */
  sentAt?: string | null
  /** The files that came with it, by the tokens `messages.chooseFiles` gave. */
  files?: string[]
}

/** A file a person chose for a message they are adding. A screen has its name and a token, never where it lies. */
export interface ChosenMessageFile {
  token: string
  name: string
  sizeBytes: number
}

/** A client or an open enquiry a message may be from. */
export interface MessageCandidate extends EnquiryMatch {
  /** A person chose this client for the sender before. */
  remembered: boolean
  /** The message answers an email that is in this client's conversation. */
  answered?: true
}

/**
 * Where one file of a message goes when the message is attached:
 *
 *   folder     the *Incoming* folder of the client or the enquiry
 *   encrypted  the encrypted store under a category: a client's sealed file,
 *              or kept with the enquiry until that is a client
 *   none       nowhere: it is deleted
 */
export const HELD_FILE_PLACES = ['folder', 'encrypted', 'none'] as const
export type HeldFilePlace = (typeof HELD_FILE_PLACES)[number]

export interface HeldFileChoice {
  id: number
  to: HeldFilePlace
  /** For `encrypted`. */
  category?: DocumentCategory | null
}

/** Attaching a message to a client. */
export interface FileToClientInput {
  id: number
  clientId: number
  /** One for each file but those that are refused. */
  files: HeldFileChoice[]
  /** Offer this client first for the sender's next message. */
  remember?: boolean
}

/** Attaching a message to an enquiry: one that is open, or a new one made of it. */
export interface FileToEnquiryInput {
  id: number
  /** The enquiry, or null for a new one. */
  enquiryId: number | null
  /** The new one's details. Where it came from is the message's channel unless something else is given. */
  values?: EnquiryInput
  files: HeldFileChoice[]
}

/** What attaching one to a client came to. */
export interface FiledToClient {
  clientId: number
  /** Why the email itself isn't in the client's folder, in words, when it should have been. */
  emailNotKept?: string
}

/** What attaching one to an enquiry came to. */
export interface FiledToEnquiry {
  enquiryId: number
  /** The files its folder didn't take, which are kept encrypted with it instead, each with why. */
  keptInstead: Array<{ name: string; reason: string }>
}

/** A file kept encrypted with an enquiry. */
export interface KeptFile {
  id: number
  fileName: string
  sizeBytes: number
  /** What it is stored under once the enquiry is a client. */
  category: DocumentCategory
  /** When its message was sent, an instant. */
  sentAt: string
  /** Whether a read-only copy opens in its own program. */
  opens: boolean
}

/** What adding one came to. */
export interface MessageAdded {
  id: number
  /** The files that were not kept, and why. */
  skipped: Array<{ name: string; reason: string }>
}

/** A sender the app knows what to do with: remembered for a client, or blocked. */
export interface MessageSender {
  id: number
  channel: MessageChannel
  /** The address or the number, as it was written. */
  address: string
  rule: SenderRule
  /** The client a remembered one is offered for first; null for a blocked one. */
  client: { id: number; code: string; name: string } | null
  /** How many messages of a blocked one were not stored. */
  turnedAway: number
  /** Since when, an instant. */
  since: string
}

/** The review list is for managers and partners. */
export interface MessagesContract {
  /** One page of the messages that wait, the newest first. */
  'messages.held': ChannelSpec<HeldMessagesQuery | undefined, HeldMessagePage>
  /** One of them, whole. */
  'messages.get': ChannelSpec<{ id: number }, HeldMessageDetail>
  /** The clients and open enquiries it may be from, the likeliest first. */
  'messages.candidates': ChannelSpec<{ id: number }, MessageCandidate[]>
  /** Asks for files with the system's dialog, for a message being added. Null when nothing was chosen. */
  'messages.chooseFiles': ChannelSpec<void, ChosenMessageFile[] | null>
  /** Adds a message that came another way. */
  'messages.add': ChannelSpec<AddMessageInput, MessageAdded>
  /** Opens a read-only copy of a file, of a message that waits or kept with an enquiry, in its own program. For the second, whoever may work on the enquiry. */
  'messages.openFile': ChannelSpec<{ id: number }, void>
  /** The files kept encrypted with an enquiry, for whoever may work on it. */
  'messages.kept': ChannelSpec<{ enquiryId: number }, KeptFile[]>
  /** Attaches one to a client: its text, and each file where it was chosen to go. */
  'messages.fileToClient': ChannelSpec<FileToClientInput, FiledToClient>
  /** Attaches one to an open enquiry, or makes a new one of it. */
  'messages.fileToEnquiry': ChannelSpec<FileToEnquiryInput, FiledToEnquiry>
  /** Deletes one, with its files. */
  'messages.dismiss': ChannelSpec<{ id: number }, void>
  /** Blocks one's sender, and deletes every message of theirs that waits. */
  'messages.block': ChannelSpec<{ id: number }, { deleted: number }>
  /** The blocked senders, and those remembered for a client. */
  'messages.senders': ChannelSpec<void, MessageSender[]>
  /** Unblocks a sender, or forgets whose they were. */
  'messages.forgetSender': ChannelSpec<{ id: number }, void>
}

export const messagesChannels = {
  'messages.held': { kind: 'read' },
  'messages.get': { kind: 'read' },
  'messages.candidates': { kind: 'read' },
  'messages.chooseFiles': { kind: 'read' },
  'messages.add': { kind: 'write' },
  'messages.openFile': { kind: 'read' },
  'messages.kept': { kind: 'read' },
  'messages.fileToClient': { kind: 'write' },
  'messages.fileToEnquiry': { kind: 'write' },
  'messages.dismiss': { kind: 'write' },
  'messages.block': { kind: 'write' },
  'messages.senders': { kind: 'read' },
  'messages.forgetSender': { kind: 'write' }
} as const satisfies ChannelTable<MessagesContract>
