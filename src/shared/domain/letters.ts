/**
 * Proposals and letters, for both processes (block 11H, 08 §10; OD-158): what
 * kinds there are, how far one has got, what the practice's wording may hold,
 * and how a letter's text is read into headings, paragraphs and lists. Pure,
 * with no channels. Owned by the intake domain.
 *
 * The app ships no wording of its own. What a practice starts with is a set of
 * headings and merge fields with a blank under each, and a letter with a blank
 * left in it can't be made. What is said in one, and that it says what the law
 * and a professional body ask for, is the practice's.
 */
import { SERVICE_FEE_PER, SERVICE_FREQUENCIES, type ServiceFrequency } from './clients'
import { MERGE_FIELDS, unfilled } from './comms'
import type { CivilDate } from './dates'
import { formatPence } from './money'

/**
 * What the app writes:
 *
 *   proposal    what the practice would do and for what fee, to an enquiry or a client
 *   engagement  the letter of engagement, to a client, who signs it
 *   clearance   the professional clearance letter about a client, to their previous accountant
 */
export const LETTER_KINDS = ['proposal', 'engagement', 'clearance'] as const
export type LetterKind = (typeof LETTER_KINDS)[number]
export const LETTER_KIND_LABELS: Record<LetterKind, string> = { proposal: 'Proposal', engagement: 'Engagement letter', clearance: 'Clearance letter' }

/** Whether this kind lists services and their fees. */
export const hasFees = (kind: LetterKind): boolean => kind !== 'clearance'

/**
 * How far a letter has got:
 *
 *   draft      being written; anybody who sees whom it is for may change it
 *   ready      made into a PDF, and no longer changed
 *   sent       gone to them, however it went
 *   accepted   what it asked for came: the proposal accepted, the letter signed, the clearance answered
 *   declined   a proposal they turned down
 *   withdrawn  the practice's own no
 */
export const LETTER_STATES = ['draft', 'ready', 'sent', 'accepted', 'declined', 'withdrawn'] as const
export type LetterState = (typeof LETTER_STATES)[number]

const ACCEPTED: Record<LetterKind, string> = { proposal: 'Accepted', engagement: 'Signed', clearance: 'Answered' }
const STATE_LABELS: Record<Exclude<LetterState, 'accepted'>, string> = { draft: 'Draft', ready: 'Ready to send', sent: 'Sent', declined: 'Declined', withdrawn: 'Withdrawn' }
export const letterStateLabel = (kind: LetterKind, state: LetterState): string => (state === 'accepted' ? ACCEPTED[kind] : STATE_LABELS[state])

/** The states one that is under way can go on to. A draft is made ready by making its PDF, and is removed rather than withdrawn. */
export function nextLetterStates(kind: LetterKind, state: LetterState): LetterState[] {
  if (state === 'ready') return ['sent', 'withdrawn']
  if (state === 'sent') return kind === 'proposal' ? ['accepted', 'declined', 'withdrawn'] : ['accepted', 'withdrawn']
  return []
}

/** Whether the practice still waits for something of it. */
export const isLetterOpen = (state: LetterState): boolean => state === 'draft' || state === 'ready' || state === 'sent'

export const LETTER_LIMITS = Object.freeze({ title: 200, body: 60_000, emailText: 5000, fees: 60, lines: 40, lineLabel: 120, lineAbout: 500, name: 200, email: 254, address: 500, note: 500, days: { min: 1, max: 365 } })

/** The days a proposal stays open for, at first. */
export const PROPOSAL_DAYS = 30

// ── Fees ────────────────────────────────────────────────────────────────────

/** One line of a proposal or an engagement letter. */
export interface LetterLine {
  /** One of the practice's services (SERVICE_KINDS). */
  service: string
  label: string
  /** What is included, in the practice's words. */
  about: string
  frequency: ServiceFrequency
  /** Before VAT where the practice charges it; null for a fee still to be agreed. */
  feePence: number | null
}

/** One line of the practice's fee table: what a proposal's lines are chosen from. */
export interface FeeItem extends LetterLine {
  key: string
  /** Offered when a letter is written. */
  on: boolean
}

export const NO_FEE_YET = 'To be agreed'

/** '£120.00 a month', or that it is still to be agreed. */
export const feeWords = (line: Pick<LetterLine, 'feePence' | 'frequency'>): string => (line.feePence === null ? NO_FEE_YET : `${formatPence(line.feePence)} ${SERVICE_FEE_PER[line.frequency]}`)

/** What the lines come to, for each frequency there is, in the order of SERVICE_FREQUENCIES: a monthly fee and a yearly one are never added up. */
export function feeTotals(lines: ReadonlyArray<Pick<LetterLine, 'feePence' | 'frequency'>>): Array<{ frequency: ServiceFrequency; feePence: number }> {
  return SERVICE_FREQUENCIES.map((frequency) => ({ frequency, feePence: lines.reduce((sum, l) => sum + (l.frequency === frequency ? (l.feePence ?? 0) : 0), 0) })).filter((t) => t.feePence > 0)
}

// ── Wording ─────────────────────────────────────────────────────────────────

/** What a letter's title and text start as, and the email it goes with. */
export interface LetterWording {
  title: string
  body: string
  email: string
}

/** The two marks that stand for something drawn: the table of services and fees, and the place to sign. Each is a line of its own. */
export const FEES_MARK = '{services_and_fees}'
export const SIGNATURE_MARK = '{signature}'

/** The merge fields only a letter has. */
const OWN_FIELDS = [
  { key: 'services_and_fees', label: 'The table of services and fees, on a line of its own', kinds: ['proposal', 'engagement'] },
  { key: 'signature', label: 'The place to sign, on a line of its own', kinds: ['proposal', 'engagement'] },
  { key: 'valid_until', label: 'The day a proposal stays open until', kinds: ['proposal'] },
  { key: 'previous_accountant', label: 'The previous accountant', kinds: ['clearance'] },
  { key: 'previous_accountant_address', label: 'Their address', kinds: ['clearance'] }
] as const satisfies ReadonlyArray<{ key: string; label: string; kinds: readonly LetterKind[] }>

/** The merge fields an email has that say nothing in a letter. */
const NOT_IN_LETTERS: ReadonlySet<string> = new Set(['money', 'deadlines', 'hmrc'])

/** The merge fields a kind of letter can hold, each with what it stands for. */
export function letterFields(kind: LetterKind): Array<{ key: string; label: string }> {
  const own = OWN_FIELDS.filter((f) => (f.kinds as readonly LetterKind[]).includes(kind)).map(({ key, label }) => ({ key, label }))
  return [...own, ...MERGE_FIELDS.filter((f) => !NOT_IN_LETTERS.has(f.group) && f.key !== 'onboarding_items').map(({ key, label }) => ({ key, label }))]
}

/** What stands under each heading until the practice has put its own words there. A letter can't be made with it. */
export const BLANK = '[Your own wording]'

const headings = (names: readonly string[]): string => names.map((name) => `# ${name}\n\n${BLANK}`).join('\n\n')

const SIGNED_OFF = '{your_name}\n{firm_name}'

/** Headings and merge fields, and no wording. The email only says what is attached. */
export const STARTING_WORDING: Record<LetterKind, LetterWording> = Object.freeze({
  proposal: {
    title: 'Proposal for {client_name}',
    // No address: a proposal goes to an enquiry more often than to a client, and none is kept of an enquiry.
    body: `{client_name}\n\n{today}\n\n{greeting}\n\n${BLANK}\n\n# Services and fees\n\n${FEES_MARK}\n\nOpen until {valid_until}.\n\n${headings(['How to go ahead'])}\n\n{your_name}\n{firm_name}`,
    email: `{greeting}\n\nAttached is our proposal for {client_name}. It is open until {valid_until}.\n\n${SIGNED_OFF}`
  },
  engagement: {
    title: 'Letter of engagement: {client_name}',
    body: `{client_name}\n{client_address}\n\n{today}\n\n{greeting}\n\n${BLANK}\n\n# Services and fees\n\n${FEES_MARK}\n\n${headings([
      'What we are responsible for', 'What you are responsible for', 'How our fees are charged and paid', 'Confidentiality and data protection', 'Complaints', 'Changing or ending this agreement'
    ])}\n\n# Agreement\n\n${BLANK}\n\n${SIGNATURE_MARK}`,
    email: `{greeting}\n\nAttached is our letter of engagement for {client_name}. Please read it, sign it and send a copy back to us.\n\n${SIGNED_OFF}`
  },
  clearance: {
    title: 'Professional clearance: {client_name}',
    body: `{previous_accountant}\n{previous_accountant_address}\n\n{today}\n\n${BLANK}\n\n${headings(['What we ask you to send us'])}\n\n{your_name}\n{firm_name}`,
    email: `{greeting}\n\nAttached is our letter about {client_name}, who has asked us to act for them.\n\n${SIGNED_OFF}`
  }
})

/** The fields and blanks a merged text still has, each once. The two marks are drawn, so they are no blanks. */
export const missingIn = (text: string): string[] => unfilled(text).filter((p) => p !== FEES_MARK && p !== SIGNATURE_MARK)

/** How many blanks are left in a text for a practice's own words: '[Your own wording]', '[Our bank details]'. */
export const blanksIn = (text: string): number => missingIn(text).reduce((n, p) => (p.startsWith('[') ? n + text.split(p).length - 1 : n), 0)

/** What is wrong with the wording of a kind of letter, and where; or null. */
export function wordingProblem(kind: LetterKind, wording: Pick<LetterWording, 'title' | 'body'> & { email?: string }): { field: 'title' | 'body' | 'email'; message: string } | null {
  const known = new Set(letterFields(kind).map((f) => `{${f.key}}`))
  for (const field of ['title', 'body', 'email'] as const) {
    const text = wording[field] ?? ''
    const strange = unfilled(text).find((p) => p.startsWith('{') && !known.has(p))
    if (strange) return { field, message: `${strange} isn’t a field a letter of this kind can hold.` }
    for (const mark of [FEES_MARK, SIGNATURE_MARK]) {
      const lines = text.split('\n').filter((line) => line.includes(mark))
      if (field !== 'body' && lines.length > 0) return { field, message: `${mark} can only be in the letter’s own text.` }
      if (lines.some((line) => line.trim() !== mark)) return { field, message: `Put ${mark} on a line of its own.` }
      if (lines.length > 1) return { field, message: `Put ${mark} in once.` }
    }
  }
  if (hasFees(kind) && !wording.body.includes(FEES_MARK)) return { field: 'body', message: `Put ${FEES_MARK} on a line of its own where the services and fees go.` }
  return null
}

/** A part of a letter, as it is drawn on the screen and on paper. */
export type LetterBlock =
  | { kind: 'heading'; text: string }
  /** Its lines stay the lines they were written as. */
  | { kind: 'paragraph'; lines: string[] }
  /** One point of a list, with the mark or the number it was written with. */
  | { kind: 'point'; mark: string; text: string }
  | { kind: 'fees' }
  | { kind: 'signature' }

/** '- ' and '• ' (as Word pastes it), '1. ', '1) ', '1.2 ', '(a) '. A number alone is no mark: '12 Market Row' is an address. */
const POINT = /^(?:([-•*–])|(\d{1,3}[.)]|\d{1,3}(?:\.\d{1,3})+\.?|\([a-z0-9]{1,4}\)))[ \t]+(\S.*)$/

/**
 * Reads a letter's text: a line that starts with `#` is a heading, a line that
 * starts with a dash, a bullet or a number and a space is a point of a list
 * and keeps its number, an empty line ends a paragraph, and the rest is
 * paragraphs. Nothing else has a meaning, so wording pasted from a word
 * processor reads as it did there.
 */
export function letterBlocks(text: string): LetterBlock[] {
  const blocks: LetterBlock[] = []
  let paragraph: string[] = []
  const flush = (): void => {
    if (paragraph.length > 0) blocks.push({ kind: 'paragraph', lines: paragraph })
    paragraph = []
  }
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    const heading = /^#{1,3}\s+(\S.*)$/.exec(line)
    const point = POINT.exec(line)
    if (line === '') flush()
    else if (line === FEES_MARK || line === SIGNATURE_MARK || heading || point) {
      flush()
      if (heading) blocks.push({ kind: 'heading', text: heading[1] })
      else if (point) blocks.push({ kind: 'point', mark: point[1] ? '•' : point[2], text: point[3] })
      else blocks.push({ kind: line === FEES_MARK ? 'fees' : 'signature' })
    } else paragraph.push(line)
  }
  flush()
  return blocks
}

/** Whether a proposal that was sent has passed its day without an answer. */
export const isProposalPast = (letter: { kind: LetterKind; state: LetterState; validUntil: CivilDate | null }, today: CivilDate): boolean =>
  letter.kind === 'proposal' && letter.state === 'sent' && letter.validUntil !== null && letter.validUntil < today
