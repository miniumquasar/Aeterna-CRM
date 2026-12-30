/**
 * The intake domain's vocabularies and the small rules that go with them, for
 * both processes (block 11C; docs/08_Client_Files_Messages_Onboarding.md §6;
 * OD-154): how far an enquiry has got and the steps it may take, where it came
 * from, why one is lost, what its timeline holds, how long a lost one is kept,
 * and the limits of its fields. Pure, with no channels: the request and
 * response shapes and the channels stay in the contract
 * (src/shared/contracts/intake.ts).
 *
 * An enquiry is someone who has asked about the practice's services and is not
 * a client: it has no client code and is in no list or count of clients. It
 * becomes a client once, by converting it, or it is lost and, after a while,
 * erased. The client status Prospect stays for the client records that already
 * carry it (src/shared/domain/client-status.ts).
 */
import type { CommChannel } from './comms'
import { addDays, type CivilDate } from './dates'

// ── How far it has got ──────────────────────────────────────────────────────

export const ENQUIRY_STATUSES = ['new', 'contacted', 'proposal_sent', 'won', 'lost'] as const
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number]

export const ENQUIRY_STATUS_LABELS: Record<EnquiryStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  proposal_sent: 'Proposal sent',
  won: 'Won',
  lost: 'Lost'
}

/** The pill's tone for each status. Colour is never the only signal: the word is always shown. */
export const ENQUIRY_STATUS_TONES: Record<EnquiryStatus, 'info' | 'accent' | 'warning' | 'success' | 'neutral'> = {
  new: 'info',
  contacted: 'accent',
  proposal_sent: 'warning',
  won: 'success',
  lost: 'neutral'
}

/** The statuses of an enquiry someone is still working on. */
export const OPEN_ENQUIRY_STATUSES = ['new', 'contacted', 'proposal_sent'] as const satisfies readonly EnquiryStatus[]
export type OpenEnquiryStatus = (typeof OPEN_ENQUIRY_STATUSES)[number]

export function isEnquiryStatus(value: unknown): value is EnquiryStatus {
  return typeof value === 'string' && (ENQUIRY_STATUSES as readonly string[]).includes(value)
}

export function isOpenEnquiry(status: EnquiryStatus): status is OpenEnquiryStatus {
  return (OPEN_ENQUIRY_STATUSES as readonly EnquiryStatus[]).includes(status)
}

/**
 * Whether a person may move an enquiry from one status to another by hand: an
 * open one to any other open status, forwards or back, or to Lost; a lost one
 * back to an open status. Won is never set by hand: converting the enquiry to
 * a client does that, and a won one stays as it is.
 */
export function canMoveEnquiry(from: EnquiryStatus, to: EnquiryStatus): boolean {
  if (from === to || from === 'won' || to === 'won') return false
  return isOpenEnquiry(from) || isOpenEnquiry(to)
}

/** The step that usually comes next, or null when converting it does, or nothing does. */
export function nextEnquiryStatus(status: EnquiryStatus): OpenEnquiryStatus | null {
  if (status === 'new') return 'contacted'
  if (status === 'contacted') return 'proposal_sent'
  return null
}

// ── Where it came from ──────────────────────────────────────────────────────

export const ENQUIRY_SOURCES = ['email', 'whatsapp', 'phone', 'referral', 'website', 'in_person', 'other'] as const
export type EnquirySource = (typeof ENQUIRY_SOURCES)[number]

export const ENQUIRY_SOURCE_LABELS: Record<EnquirySource, string> = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  phone: 'Phone',
  referral: 'Referral',
  website: 'Website',
  in_person: 'In person',
  other: 'Other'
}

export function isEnquirySource(value: unknown): value is EnquirySource {
  return typeof value === 'string' && (ENQUIRY_SOURCES as readonly string[]).includes(value)
}

// ── Why one is lost, and how long it is kept ────────────────────────────────

export const LOST_REASONS = ['chose_another', 'price', 'no_reply', 'not_a_fit', 'other'] as const
export type LostReason = (typeof LOST_REASONS)[number]

export const LOST_REASON_LABELS: Record<LostReason, string> = {
  chose_another: 'Chose someone else',
  price: 'Price',
  no_reply: 'No reply',
  not_a_fit: 'Not a fit',
  other: 'Other'
}

export function isLostReason(value: unknown): value is LostReason {
  return typeof value === 'string' && (LOST_REASONS as readonly string[]).includes(value)
}

/**
 * How many days a lost enquiry's details, timeline, messages and folder are
 * kept before they are erased: 90 to start with, as the import keeps the rows
 * it holds back (HELD_RETENTION_DAYS), and a partner may change it.
 */
export const LOST_ENQUIRY_DAYS = { usual: 90, min: 30, max: 365 } as const

/** The day a lost enquiry is erased, when lost ones are kept for `days`. */
export const enquiryEraseDate = (lostOn: CivilDate, days: number): CivilDate => addDays(lostOn, days)

// ── Its timeline ────────────────────────────────────────────────────────────

/**
 * What a timeline entry is. `step` is a change of status, written by the app;
 * the rest are the channels of a client's communications, which they become
 * when the enquiry is converted. The channels are written out, not spread from
 * COMM_CHANNELS (a test holds the two together): Go to… names an enquiry's
 * step, so this file is loaded with the first screen, and the words of the
 * communications would come with it.
 */
export const ENQUIRY_ENTRY_KINDS = ['email', 'whatsapp', 'call', 'meeting', 'note', 'step'] as const satisfies readonly (CommChannel | 'step')[]
export type EnquiryEntryKind = (typeof ENQUIRY_ENTRY_KINDS)[number]

/** What a person can log on a timeline by hand. A message arrives from the review list instead. */
export const LOGGED_ENTRY_KINDS = ['note', 'call', 'meeting'] as const satisfies readonly EnquiryEntryKind[]
export type LoggedEntryKind = (typeof LOGGED_ENTRY_KINDS)[number]

export function isLoggedEntryKind(value: unknown): value is LoggedEntryKind {
  return typeof value === 'string' && (LOGGED_ENTRY_KINDS as readonly string[]).includes(value)
}

// ── Limits ──────────────────────────────────────────────────────────────────

export const ENQUIRY_LIMITS = {
  name: 200,
  contactName: 200,
  email: 254,
  phone: 40,
  sourceDetail: 200,
  wants: 4000,
  lostNote: 1000,
  entrySubject: 300,
  entryBody: 20_000,
  durationMinutes: 24 * 60
} as const
