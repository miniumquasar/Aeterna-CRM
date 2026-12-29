/**
 * The files domain's vocabularies, for both processes (block 11B; OD-147;
 * docs/08_Client_Files_Messages_Onboarding.md §5; docs/05_Schema.md §6.7.4 to
 * §6.7.8): whose folder a folder is, the state of a file in the index, where
 * a file came from, why a scan ran, and a tag's kind and colour. Each list is
 * the value list of a column, and tests/main/schema-enums.test.ts holds it
 * equal to the column's CHECK, which the migration writes out for itself
 * (1301_client_files, 1302_file_tags).
 * Pure, with no channels: the request and response shapes and the channels
 * are the contract's (src/shared/contracts/files.ts).
 *
 * The tax years offered as tags are worked out here too (taxYearsOffered()),
 * so that the screen that offers them and the main process that makes their
 * tags agree on which they are.
 *
 * It also holds the words both processes use for one thing, so that they are
 * written once (tests/shared/duplicate-messages.test.ts): FILE_LOCATION_STEPS.
 *
 * And the kinds of file a person tells apart (FILE_KINDS, fileKind()): no
 * column's list, but one both processes go by, so that the client's tab,
 * which groups what it has read, and the search across clients, which asks
 * the database, call the same files spreadsheets.
 */

import type { CivilDate } from './dates'
import { taxYearEndingIn, taxYearEndYear, taxYearOf } from './deadlines'

// ── The place ──────────────────────────────────────────────────────────────

/**
 * The two steps a person takes on the place the client folders are kept, each
 * as words that finish a sentence: the main process's refusal ("Only a
 * partner can …") and the screen's read-only note ("You can’t … while …").
 */
export const FILE_LOCATION_STEPS = {
  choose: 'choose where client folders are kept',
  connect: 'connect this PC to the client folders'
} as const

// ── Whose folder ────────────────────────────────────────────────────────────

/** `file_folders.kind`: a client's folder, or an enquiry's (unused until block 11C). */
export const FILE_FOLDER_KINDS = ['client', 'enquiry'] as const
export type FileFolderKind = (typeof FILE_FOLDER_KINDS)[number]

export const FILE_FOLDER_KIND_LABELS: Record<FileFolderKind, string> = {
  client: 'Client',
  enquiry: 'Enquiry'
}

// ── A file in the index ─────────────────────────────────────────────────────

/**
 * `client_files.state`:
 *   present  in the client's folder, where the index says
 *   missing  a scan could not find it; its record, tags and history are kept
 *   sealed   moved into the encrypted store, and opened only through the app
 */
export const CLIENT_FILE_STATES = ['present', 'missing', 'sealed'] as const
export type ClientFileState = (typeof CLIENT_FILE_STATES)[number]

export const CLIENT_FILE_STATE_LABELS: Record<ClientFileState, string> = {
  present: 'In the folder',
  missing: 'Missing',
  sealed: 'Sealed'
}

/**
 * `client_files.source`, where a file came from:
 *   app        added through the app (the file dialog, a drop, a paste)
 *   folder     put in the folder outside the app, and found by a scan
 *   email      saved from an email (block 11D)
 *   whatsapp   saved from a WhatsApp message (block 11F)
 *   scan       a scanned paper document
 *   generated  made by the app itself, such as a receipt from HMRC
 */
export const CLIENT_FILE_SOURCES = ['app', 'folder', 'email', 'whatsapp', 'scan', 'generated'] as const
export type ClientFileSource = (typeof CLIENT_FILE_SOURCES)[number]

export const CLIENT_FILE_SOURCE_LABELS: Record<ClientFileSource, string> = {
  app: 'Added in the app',
  folder: 'Found in the folder',
  email: 'Email',
  whatsapp: 'WhatsApp',
  scan: 'Scanned',
  generated: 'Made by the app'
}

// ── Kinds of file ───────────────────────────────────────────────────────────

/** The kinds of file a person tells apart, from the name's ending: what the files screens group and filter by. */
export const FILE_KINDS = ['document', 'spreadsheet', 'pdf', 'picture', 'email', 'other'] as const
export type FileKind = (typeof FILE_KINDS)[number]

export const FILE_KIND_LABELS: Record<FileKind, string> = {
  document: 'Documents',
  spreadsheet: 'Spreadsheets',
  pdf: 'PDFs',
  picture: 'Pictures',
  email: 'Emails',
  other: 'Other'
}

/** Each kind's endings, in lower case and without the dot. Any other ending, and a name with none, is `other`. */
export const FILE_KIND_ENDINGS: Record<Exclude<FileKind, 'other'>, readonly string[]> = {
  document: ['doc', 'docx', 'docm', 'dot', 'dotx', 'odt', 'rtf', 'txt', 'pages'],
  spreadsheet: ['xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'ods', 'numbers'],
  pdf: ['pdf'],
  picture: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'webp'],
  email: ['eml', 'msg']
}

/** The kind of a file, from its name's ending (no dot; any case); anything not listed is Other. */
export function fileKind(extension: string): FileKind {
  const ending = extension.toLowerCase()
  return (Object.keys(FILE_KIND_ENDINGS) as Array<Exclude<FileKind, 'other'>>).find((kind) => FILE_KIND_ENDINGS[kind].includes(ending)) ?? 'other'
}

/** What is said of a search between two days when the first is after the last: by the search, which refuses it, and by the list, which doesn't ask. */
export const DAYS_OUT_OF_ORDER = 'The first day is after the last day.'

// ── A scan of the folders ───────────────────────────────────────────────────

/**
 * `file_scans.cause`, why a scan ran:
 *   startup  when the app opened
 *   hourly   the hourly check
 *   manual   someone pressed Scan now
 *   change   a change was noticed in a folder
 */
export const FILE_SCAN_CAUSES = ['startup', 'hourly', 'manual', 'change'] as const
export type FileScanCause = (typeof FILE_SCAN_CAUSES)[number]

export const FILE_SCAN_CAUSE_LABELS: Record<FileScanCause, string> = {
  startup: 'When the app opened',
  hourly: 'Hourly check',
  manual: 'Scan now',
  change: 'A change in a folder'
}

// ── A tag ────────────────────────────────────────────────────────────────

/**
 * `file_tags.kind`:
 *   custom    a tag the practice made: it can be renamed, moved and removed
 *   category  ready-made: Category, and the kinds of document under it
 *   tax_year  ready-made: Tax year, and each year under it
 *   source    ready-made: Source, and where a file came from under it
 * A ready-made tag keeps its name, its kind and its parent; only its colour changes.
 */
export const FILE_TAG_KINDS = ['custom', 'category', 'tax_year', 'source'] as const
export type FileTagKind = (typeof FILE_TAG_KINDS)[number]

export const FILE_TAG_KIND_LABELS: Record<FileTagKind, string> = {
  custom: 'Made by the practice',
  category: 'Category',
  tax_year: 'Tax year',
  source: 'Source'
}

/**
 * `file_tags.colour`: the design system's six tones (docs/03_UI_Spec.md §2.7;
 * the renderer's `Tone`), so a tag reads in every colour theme, in Day and in
 * Night. A tag is always drawn with its name, never told by its colour alone.
 */
export const FILE_TAG_COLOURS = ['neutral', 'accent', 'success', 'warning', 'danger', 'info'] as const
export type FileTagColour = (typeof FILE_TAG_COLOURS)[number]

/**
 * What a person reads beside each colour when choosing one. `accent` is the
 * colour theme's own colour, so it has no fixed name; the other four keep
 * their family in every theme, though a theme may move one a little (blue
 * towards teal where the theme itself is blue: docs/03_UI_Spec.md §2.5).
 */
export const FILE_TAG_COLOUR_LABELS: Record<FileTagColour, string> = {
  neutral: 'Grey',
  accent: 'Theme colour',
  success: 'Green',
  warning: 'Amber',
  danger: 'Red',
  info: 'Blue'
}

// ── Tax years as tags ─────────────────────────────────────────────────────

/** How many tax years are offered before the one in progress. */
export const TAX_YEARS_OFFERED_BEFORE = 6

/**
 * The tax years offered ready-made as tags (08 §5.3): the one in progress on
 * `today`, a date in the practice's time zone, and the six before it, newest
 * first, each as its label ('2026-27'). A tax year starts on 6 April.
 */
export function taxYearsOffered(today: CivilDate): string[] {
  const end = taxYearEndYear(taxYearOf(today)) as number
  return Array.from({ length: TAX_YEARS_OFFERED_BEFORE + 1 }, (_, back) => taxYearEndingIn(end - back))
}

/** The first and last tax years a tag may name, by the year each ends in: a guard against a mistyped year, not a rule of tax. */
const FIRST_TAX_YEAR_END = 1991
const LAST_TAX_YEAR_END = 2100

/**
 * True for a tax year as a tag names it: 'YYYY-YY' with the second year the
 * one after the first ('2025-26', never '2025-27', '25-26' or '2025/26'),
 * from 1990-91 to 2099-00.
 */
export function isTaxYearLabel(label: unknown): label is string {
  if (typeof label !== 'string') return false
  const end = taxYearEndYear(label)
  return end !== null && end >= FIRST_TAX_YEAR_END && end <= LAST_TAX_YEAR_END
}
