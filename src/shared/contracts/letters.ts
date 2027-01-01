/**
 * Proposals and letters (block 11H, 08 §10; OD-158): the practice's fee table
 * and its own wording, and each proposal, engagement letter and clearance
 * letter written from them, from its draft to its answer. Owned by the intake
 * domain.
 *
 * Every channel here answers `unavailable` while the `letters` switch is off,
 * or while client folders are (src/shared/files-and-messages.ts): a letter is
 * a file in a folder. Whoever sees a client, or works on an enquiry, reaches
 * its letters.
 */
import type { CivilDate } from '../domain/dates'
import type { FeeItem, LetterKind, LetterLine, LetterState, LetterWording } from '../domain/letters'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

/** What a practice writes its letters from. */
export interface LetterSettings {
  /** The fee table, in the practice's order. */
  fees: FeeItem[]
  wording: Record<LetterKind, LetterWording>
  /** Whether the fees in the table are before VAT, which is added to them. */
  plusVat: boolean
  /** The days a proposal stays open for. */
  openDays: number
}

/** Saving some of it; a part left out stays as it was. */
export type SaveLetterSettings = Partial<Omit<LetterSettings, 'wording'>> & { wording?: Partial<Record<LetterKind, LetterWording>> }

/** Whom a letter is for or, a clearance letter, about. */
export interface LetterParty {
  kind: 'client' | 'enquiry'
  id: number
  name: string
  /** A client's code. */
  code: string | null
}

/** Naming that: one or the other. */
export interface LetterPartyInput {
  clientId?: number | null
  enquiryId?: number | null
}

/** The previous accountant a clearance letter goes to. */
export interface LetterAddressee {
  name: string
  email: string | null
  address: string | null
}

/** What a person writes. */
export interface LetterValues {
  title: string
  /** With its merge fields in it while it is a draft. */
  body: string
  lines: LetterLine[]
  plusVat: boolean
  validUntil: CivilDate | null
  to: LetterAddressee | null
}

export interface StartLetterInput extends LetterPartyInput {
  kind: LetterKind
}

export interface SaveLetterInput extends LetterPartyInput {
  id?: number | null
  /** For a new one; it never changes. */
  kind?: LetterKind
  values: LetterValues
}

/** A letter's title and text as they would be made now, and what is still missing in them. */
export interface LetterPreview {
  title: string
  body: string
  missing: string[]
}

export interface Letter extends LetterValues {
  id: number
  kind: LetterKind
  party: LetterParty
  state: LetterState
  /** A proposal that was sent and whose day has passed. */
  past: boolean
  /** The PDF; its `id` is null once the app has no such file. */
  file: { id: number | null; name: string } | null
  /** What came back: the signed copy or the answer, and where it is kept when it isn't a file here. */
  answer: { fileId: number | null; name: string | null; note: string | null } | null
  madeAt: string | null
  sentOn: CivilDate | null
  closedOn: CivilDate | null
  /** What can be said of it next. */
  next: LetterState[]
  addedBy: string | null
  addedAt: string
  updatedAt: string
}

/** A letter as a list shows it. */
export interface LetterRow {
  id: number
  kind: LetterKind
  party: LetterParty
  title: string
  state: LetterState
  past: boolean
  /** What its fees come to in a year, a one-off one counted once; null for a letter with none. */
  yearlyPence: number | null
  validUntil: CivilDate | null
  sentOn: CivilDate | null
  closedOn: CivilDate | null
  /** The PDF, and the signed copy or the answer, while the app has the file. */
  fileId: number | null
  answerFileId: number | null
  /** Where what came back is kept, when it isn't a file here, or a word on it. */
  answerNote: string | null
  updatedAt: string
}

export interface LetterQuery extends LetterPartyInput {
  kind?: LetterKind | null
  /** `open` (a draft, ready or sent) where none is given; one state; or `all`. One client's or enquiry's are all given, whatever is asked. */
  state?: LetterState | 'open' | 'all' | null
}

/** Saying what became of a letter. */
export interface MoveLetterInput {
  id: number
  to: Exclude<LetterState, 'draft' | 'ready'>
  /** The day it happened; today where none is given. */
  on?: CivilDate | null
  /** The signed copy or the answer, one of the client's or the enquiry's files. */
  fileId?: number | null
  /** Where it is kept when it isn't a file here, or a word on it. */
  note?: string | null
  /** For a client's proposal that is accepted: put its services and fees on their record. */
  putServices?: boolean
}

/** The email a letter goes with, ready to be looked at and sent. */
export interface LetterEmail {
  to: string
  subject: string
  body: string
  /** How its file goes with it, by the way of sending chosen in Settings → Email; `none` while no file can, and then it is sent some other way and marked as sent. */
  how: 'attached' | 'dragged' | 'none'
}

export interface SendLetterInput {
  id: number
  to: string
  cc?: string
  subject: string
  body: string
}

/** What became of it. Only one that was sent marks the letter as sent: one `opened` is in the mail app, with its file shown to be dragged in. */
export interface SendLetterResult {
  outcome: 'sent' | 'opened' | 'failed'
  /** Why it wasn't sent. */
  error: string | null
  /** The text was too long for the mail app, and is on the clipboard. */
  onClipboard: boolean
  letter: Letter
}

export interface LettersContract {
  'letters.settings': ChannelSpec<void, LetterSettings>
  'letters.saveSettings': ChannelSpec<SaveLetterSettings, LetterSettings>
  'letters.list': ChannelSpec<LetterQuery, LetterRow[]>
  'letters.get': ChannelSpec<{ id: number }, Letter>
  /** What a new one starts with; nothing is stored. */
  'letters.start': ChannelSpec<StartLetterInput, LetterValues>
  'letters.preview': ChannelSpec<StartLetterInput & { values: LetterValues }, LetterPreview>
  'letters.save': ChannelSpec<SaveLetterInput, Letter>
  /** Drafts only. */
  'letters.remove': ChannelSpec<{ id: number }, void>
  /** Makes the PDF and files it. The letter is no longer changed. */
  'letters.make': ChannelSpec<{ id: number }, Letter>
  'letters.move': ChannelSpec<MoveLetterInput, Letter>
  'letters.email': ChannelSpec<{ id: number }, LetterEmail>
  /** Emails the PDF to whom the letter is for, and marks it as sent. */
  'letters.send': ChannelSpec<SendLetterInput, SendLetterResult>
}

export const lettersChannels = {
  'letters.settings': { kind: 'read' },
  'letters.saveSettings': { kind: 'write' },
  'letters.list': { kind: 'read' },
  'letters.get': { kind: 'read' },
  'letters.start': { kind: 'read' },
  'letters.preview': { kind: 'read' },
  'letters.save': { kind: 'write' },
  'letters.remove': { kind: 'write' },
  'letters.make': { kind: 'write' },
  'letters.move': { kind: 'write' },
  'letters.email': { kind: 'read' },
  'letters.send': { kind: 'write' }
} as const satisfies ChannelTable<LettersContract>
