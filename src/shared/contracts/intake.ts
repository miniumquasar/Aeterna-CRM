/**
 * Enquiries: people who have asked about the practice's services and are not
 * clients (block 11C, docs/08_Client_Files_Messages_Onboarding.md §6;
 * OD-154), each with an owner, a status, a timeline and a folder, until it is
 * converted to a client or lost and erased. Owned by the intake domain, which
 * block 11G's onboarding will extend.
 *
 * A member of staff reaches the enquiries they own; managers and partners
 * reach all of them (src/main/intake/access.ts). Every channel here answers
 * `unavailable` while the `enquiries` switch is off
 * (src/shared/files-and-messages.ts). The channels arrive task by task
 * (docs/06_Plan.md, block 11C).
 */
import type { ClientType } from '../domain/clients'
import type { CommDirection } from '../domain/comms'
import type { CivilDate } from '../domain/dates'
import type { EnquiryEntryKind, EnquirySource, EnquiryStatus, LoggedEntryKind, LostReason, OpenEnquiryStatus } from '../domain/intake'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { PersonRef } from './clients'

/** What a person writes about an enquiry. A part left out keeps what it had; null empties it. */
export interface EnquiryInput {
  name?: string | null
  /** What they would be as a client, once it is known. */
  type?: ClientType | null
  /** Who to speak to, when the name is a business's. */
  contactName?: string | null
  email?: string | null
  phone?: string | null
  companyNumber?: string | null
  source?: EnquirySource
  /** Who referred them, or more on where they came from. */
  sourceDetail?: string | null
  /** What they asked for, in words. */
  wants?: string | null
  /** Whose it is. Managers and partners choose; one that a member of staff adds is theirs. */
  ownerId?: number | null
}

/** Adding an enquiry (no `id`) or changing one. */
export interface SaveEnquiryInput {
  id?: number | null
  values: EnquiryInput
}

/** An enquiry, whole. */
export interface Enquiry {
  id: number
  name: string
  type: ClientType | null
  contactName: string | null
  email: string | null
  phone: string | null
  companyNumber: string | null
  /** Why the company number doesn't look right, in words, or null. It is kept all the same. */
  companyNumberNote: string | null
  source: EnquirySource
  sourceDetail: string | null
  wants: string | null
  status: EnquiryStatus
  /** Why it was lost, when, and the day it is erased; null unless it is lost. */
  lost: { reason: LostReason; note: string | null; on: CivilDate; eraseOn: CivilDate } | null
  /** How many days a lost enquiry is kept, so that marking one as lost can say the day it goes. */
  lostDays: number
  owner: PersonRef | null
  /** The client it became; null unless it is won. */
  client: { id: number; code: string; name: string } | null
  /** Instants. */
  wonAt: string | null
  addedAt: string
  /** When anything about it last happened. */
  updatedAt: string
}

/** What the Enquiries list can be ordered by. */
export const ENQUIRY_SORT_KEYS = ['name', 'status', 'source', 'owner', 'updated'] as const
export type EnquirySortKey = (typeof ENQUIRY_SORT_KEYS)[number]

export interface EnquirySort {
  by: EnquirySortKey
  dir: 'asc' | 'desc'
}

/** How many enquiries one page of the list holds. */
export const ENQUIRY_PAGE_SIZE = 50

/** What the Enquiries list asks for. Every part is optional, and all of them hold together. */
export interface EnquiryListQuery {
  /** `open` (new, contacted, proposal sent) where none is given; one status; or `all`. */
  status?: EnquiryStatus | 'open' | 'all' | null
  source?: EnquirySource | null
  /** One person's, or `none` for those that are nobody's yet. */
  owner?: number | 'none' | null
  /** Words that must all be in the name, the contact, the address, the numbers or what they want. */
  text?: string | null
  /** By when anything last happened, the newest first, where none is given. */
  sort?: EnquirySort | null
  /** From 1. Asked for a page past the last, the last is answered. */
  page?: number | null
}

/** An enquiry as a list shows it. */
export interface EnquiryListItem {
  id: number
  name: string
  contactName: string | null
  type: ClientType | null
  source: EnquirySource
  wants: string | null
  status: EnquiryStatus
  owner: PersonRef | null
  /** The day a lost one is erased. */
  eraseOn: CivilDate | null
  updatedAt: string
}

export interface EnquiryPage {
  rows: EnquiryListItem[]
  /** How many match, among those the person may see. */
  total: number
  page: number
  pageSize: number
  pages: number
  /** The order that was used. */
  sort: EnquirySort
  /** How many there are of each status among those the person may see, whatever was asked. */
  counts: Record<EnquiryStatus, number>
}

/** What a likely duplicate has in common with what was typed. */
export type EnquiryMatchReason = 'companyNumber' | 'email' | 'phone' | 'name'

/** A client or an open enquiry that may be the same person or business. */
export interface EnquiryMatch {
  kind: 'client' | 'enquiry'
  id: number
  name: string
  /** A client's code. */
  code: string | null
  by: EnquiryMatchReason[]
}

/** What an enquiry may duplicate. It informs and never refuses. */
export interface EnquiryDuplicates {
  matches: EnquiryMatch[]
  /** How many more this person may see than `matches` names. */
  more: number
  /** How many there are that this person may not see: a count, and nothing else about them. */
  hidden: number
}

/** How long what isn't a client's is kept, in days (08 §6). */
export interface IntakePeriods {
  /** A lost enquiry, with its timeline, its messages and its folder. */
  lostDays: number
  /** A held message nobody has acted on. */
  heldDays: number
}

/**
 * What saving new periods answers. Saved, or, when a shorter period would
 * bring something due at once, asked about first: nothing is saved until the
 * same request comes again with `confirm`.
 */
export type IntakePeriodsSaved = { saved: IntakePeriods } | { confirm: { enquiries: number; messages: number } }

/** Moving an enquiry to another status by hand. Won is never one: converting does that. */
export interface SetEnquiryStatusInput {
  id: number
  status: OpenEnquiryStatus | 'lost'
  /** Needed for `lost`, and for nothing else. */
  reason?: LostReason | null
  note?: string | null
}

/** One entry on an enquiry's timeline. */
export interface EnquiryEntry {
  id: number
  kind: EnquiryEntryKind
  /** Which way a message or a call went. */
  direction: CommDirection | null
  subject: string | null
  body: string
  /** For a step: the status it moved to. */
  movedTo: EnquiryStatus | null
  /** When it happened (an instant). */
  happenedAt: string
  durationMinutes: number | null
  /** Who logged it, or moved the enquiry; null for a message received. */
  author: PersonRef | null
  /** Whether this person may change or remove it: what they, or for a manager or a partner anybody, logged by hand on an enquiry that is open. */
  mayChange: boolean
}

/** What a person logs by hand. */
export interface EnquiryEntryInput {
  kind: LoggedEntryKind
  /** For a call: which way it went. */
  direction?: CommDirection | null
  subject?: string | null
  body: string
  /** An instant, never in the future; now where none is given. */
  happenedAt?: string | null
  durationMinutes?: number | null
}

/** Logging something on an enquiry's timeline (no `id`), or changing what was logged. */
export interface LogEnquiryEntryInput {
  enquiryId: number
  id?: number | null
  values: EnquiryEntryInput
}

/** Making an enquiry a client. What is left out is as the enquiry has it. */
export interface ConvertEnquiryInput {
  id: number
  /** Needed when the enquiry has none. */
  type?: ClientType | null
  /** The next one, unless another is given. */
  code?: string | null
}

export interface ConvertedEnquiry {
  enquiry: Enquiry
  client: { id: number; code: string; name: string }
  /** Sentences to show: a company number that didn't pass its check, for one. */
  notes: string[]
}

export interface IntakeContract {
  /** One page of the enquiries this person may see that match what is asked, with how many there are of each status. */
  'enquiries.list': ChannelSpec<EnquiryListQuery, EnquiryPage>
  'enquiries.get': ChannelSpec<{ id: number }, Enquiry>
  /** The clients and open enquiries that may be the one being typed; `id` is the enquiry being changed. */
  'enquiries.duplicates': ChannelSpec<{ id?: number | null; values: EnquiryInput }, EnquiryDuplicates>
  /** An enquiry's whole timeline, the newest first. */
  'enquiries.timeline': ChannelSpec<{ id: number }, EnquiryEntry[]>
  /** Adds an enquiry, or changes one that is open. One a member of staff adds is theirs. */
  'enquiries.save': ChannelSpec<SaveEnquiryInput, Enquiry>
  /** Moves one on, or back; marks it as lost, with why; opens a lost one again. */
  'enquiries.setStatus': ChannelSpec<SetEnquiryStatusInput, Enquiry>
  /** Logs a note, a call or a meeting on the timeline, or changes one: the person who logged it, a manager or a partner. */
  'enquiries.logEntry': ChannelSpec<LogEnquiryEntryInput, EnquiryEntry>
  'enquiries.removeEntry': ChannelSpec<{ id: number }, void>
  /** Makes an open enquiry a client, once: its details, its timeline and its folder become the client's. All of it, or nothing and why. */
  'enquiries.convert': ChannelSpec<ConvertEnquiryInput, ConvertedEnquiry>
  /** Erases a lost enquiry now, with its folder: a partner, after entering the password again. */
  'enquiries.erase': ChannelSpec<{ id: number }, void>
  /** How long a lost enquiry and a held message are kept: managers and partners. */
  'intake.settings': ChannelSpec<void, IntakePeriods>
  /** Changes the periods, for partners. One left out stays as it is. */
  'intake.saveSettings': ChannelSpec<Partial<IntakePeriods> & { confirm?: boolean }, IntakePeriodsSaved>
}

export const intakeChannels = {
  'enquiries.list': { kind: 'read' },
  'enquiries.get': { kind: 'read' },
  'enquiries.duplicates': { kind: 'read' },
  'enquiries.timeline': { kind: 'read' },
  'enquiries.save': { kind: 'write' },
  'enquiries.setStatus': { kind: 'write' },
  'enquiries.logEntry': { kind: 'write' },
  'enquiries.removeEntry': { kind: 'write' },
  'enquiries.convert': { kind: 'write' },
  'enquiries.erase': { kind: 'write' },
  'intake.settings': { kind: 'read' },
  'intake.saveSettings': { kind: 'write' }
} as const satisfies ChannelTable<IntakeContract>
