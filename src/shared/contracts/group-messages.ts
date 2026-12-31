/**
 * Group reminders: who gets one, starting it, and how it goes (block 11E, 08
 * §7.5; OD-152, OD-153). Owned by the messages domain.
 *
 * Every channel here answers `unavailable` while the `groupReminders` switch
 * is off (src/shared/files-and-messages.ts). All are for managers and
 * partners, but for whether a client takes them, which anyone who sees the
 * client may say.
 */
import type { ClientListQuery } from './clients'
import type { CommsClient } from './comms'
import type { GroupItemState, GroupState, LeftOutFor, PausedFor } from '../domain/group-messages'
import type { ChannelTable } from '../ipc/spec'

/** The group, as the client list filters it. Clients the practice no longer acts for are never in one. */
export type GroupFilter = Pick<ClientListQuery, 'type' | 'status' | 'assignee' | 'service'>

export interface GroupDraft {
  filter: GroupFilter
  /** The template it started from, for the record. */
  templateKey: string | null
  /** With merge fields, filled in for each client. */
  subject: string
  body: string
}

/** The draft, once its list has been looked at. */
export interface GroupStart extends GroupDraft {
  /** The preview's `key`: what the person looked at. */
  key: string
  /** Clients of the group who were ticked off by hand. */
  leaveOut: number[]
}

/** One client of the group, before it is sent. */
export interface GroupClient {
  client: CommsClient
  /** Where theirs goes; null when there is no address. */
  to: string | null
  /** Why they get none; null when they do. */
  leftOutFor: LeftOutFor | null
  /** For `not_filled`: what their record can't fill in. */
  blanks?: string[]
  /** How many others of the group have the same address: each gets an email of their own. */
  sharedWith?: number
}

export interface GroupPreview {
  clients: GroupClient[]
  /** How many get one. */
  ready: number
  /** Stands for exactly these emails to these clients, before anyone is ticked off. Given back on starting, which is refused when any of them would now be another. */
  key: string
  /** Who they come from, in words. */
  from: string
  /** Why none can be sent at present, in words. */
  problem: string | null
}

export interface GroupMessage {
  id: number
  name: string
  subject: string | null
  state: GroupState
  pausedFor: PausedFor | null
  startedAt: string
  startedBy: string | null
  finishedAt: string | null
  counts: Record<GroupItemState, number>
  /** How many of those sent came back. */
  cameBack: number
}

export interface GroupMessageClient {
  client: CommsClient
  to: string | null
  state: GroupItemState
  leftOutFor: LeftOutFor | null
  problem: string | null
  triedAt: string | null
  /** Why it came back, in the words the mail server gave; not there when it didn't. */
  cameBack?: string
}

export interface GroupMessageDetail extends GroupMessage {
  body: string
  clients: GroupMessageClient[]
}

export interface GroupMessages {
  /** The newest first, at most 100. */
  messages: GroupMessage[]
  /** Seconds from one email to the next. */
  seconds: number
  /** Why none can be sent at present, in words. */
  problem: string | null
}

/** The channels, which arrive with their handlers. */
export interface GroupMessagesContract {}

export const groupMessagesChannels = {} as const satisfies ChannelTable<GroupMessagesContract>
