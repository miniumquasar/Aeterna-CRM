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
 * (docs/06_Plan.md, block 11C); this file starts with none.
 */
import type { MessageChannel, SenderRule } from '../domain/messages'
import type { ChannelTable } from '../ipc/spec'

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

/** The messages domain's channels: none yet. */
export type MessagesContract = Record<never, never>

export const messagesChannels = {} as const satisfies ChannelTable<MessagesContract>
