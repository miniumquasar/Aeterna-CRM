/**
 * Communications, documents, templates and email. Owned by the comms domain.
 *
 * Each client has one conversation: emails and WhatsApp messages sent from
 * the app, and calls, meetings, notes and incoming messages logged by hand,
 * in one timeline, each able to carry a follow-up (a date, and done or not).
 * Email opens in the PC's own mail app by default (a mailto: link, recorded
 * as "opened in the mail app"); a partner or manager can instead have the
 * app send through SMTP, Microsoft 365 (Graph, after a browser sign-in) or
 * Resend, all off until set up in Settings → Email. WhatsApp opens
 * https://wa.me/ with the number in international form. Templates carry
 * merge fields filled from the client's record; Suggest one picks a template
 * from the client's own records (an overdue deadline, an unpaid invoice, a
 * missing AML check…) and says why. Documents live in the data folder's
 * documents folder, one folder per client, so backups carry them.
 *
 * The vocabularies both processes share (channels, statuses, merge fields,
 * the built-in templates, the document categories, the WhatsApp number rule)
 * live in src/shared/domain/comms.ts, and importers take them from there;
 * this file passes on their types and holds the request and response shapes
 * and the channels. It also holds one constant, DEFAULT_TEMPLATES: the
 * released migration 0801 seeds from it by this file's path and is never
 * edited, so the list is written out here and the domain module hands it on.
 */
import type {
  CommChannel,
  CommDirection,
  CommStatus,
  ConversationFilter,
  DocumentCategory,
  EmailMethod,
  FollowUpState,
  MergeValueKey,
  SentVia,
  TemplateChannel,
  TemplateSeed
} from '../domain/comms'
import type { CivilDate } from '../domain/dates'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { PersonRef } from './clients'

export type * from '../domain/comms'

// ── Migration 0801's template seed ──────────────────────────────────────────

/** The seed's own copy of the sign-off, so that nothing written later can change what 0801 seeds. */
const SIGN_OFF = 'Kind regards\n\n{your_name}\n{firm_name}\n{firm_phone}'

/**
 * The templates every practice starts with, as the released migration 0801
 * seeds them. 0801 imports this constant from this file and is never edited
 * (CLAUDE.md, Schema changes only through migrations; OD-59 (b)), so the
 * constant stays here, under this name, with this wording:
 * tests/main/schema.test.ts (migration 0801's template seed) pins it against
 * tests/fixtures/email-templates-0801.json, and new wording for a built-in
 * template is a new migration in the comms range. Everything else takes it
 * from src/shared/domain/comms.ts, which hands it on.
 */
export const DEFAULT_TEMPLATES: readonly TemplateSeed[] = [
  {
    key: 'fee_payment_reminder',
    name: 'Fee Payment Reminder',
    channel: 'both',
    subject: 'Our invoice {invoice_number}: payment reminder',
    body: `{greeting}

A gentle reminder that our invoice {invoice_number}, dated {invoice_date}, fell due on {invoice_due}. {invoice_owed} is still outstanding.

If you have already sent payment, thank you, and please ignore this note. Otherwise we would be grateful for payment within the next seven days. If anything about the invoice needs a word, do call us on {firm_phone}.

${SIGN_OFF}`
  },
  {
    key: 'records_request',
    name: 'Records request for the year end',
    channel: 'both',
    subject: '{client_name}: records for the year ending {next_year_end}',
    body: `{greeting}

To prepare the accounts for {client_name} for the year ending {next_year_end}, we need:

- bank statements for the whole year, for every business account;
- sales and purchase invoices (or your bookkeeping software login);
- details of any new loans, hire purchase or large purchases;
- anything else you think we should know about.

Please send what you have when convenient; we can work with partial records and chase the rest.

${SIGN_OFF}`
  },
  {
    key: 'accounts_approval',
    name: 'Accounts ready for approval',
    channel: 'email',
    subject: '{client_name}: accounts ready for your approval',
    body: `{greeting}

The accounts for {client_name} for the year ending [year end] are ready for your approval. Please read through them and let us know of anything that looks wrong or that you would like explained.

Once you are happy, sign and return the approval page and we will file them. The filing deadline is {deadline_date}, so a reply by [date] would give us comfortable time.

${SIGN_OFF}`
  },
  {
    key: 'vat_return_reminder',
    name: 'VAT return reminder',
    channel: 'both',
    subject: 'VAT return: {deadline_period}',
    body: `{greeting}

Your VAT return for the {deadline_period} is due on {deadline_date}. To file it on time we need your sales and purchase records for the quarter by [date].

If the bookkeeping is already up to date, just let us know and we will take it from there.

${SIGN_OFF}`
  },
  {
    key: 'self_assessment_reminder',
    name: 'Self Assessment reminder',
    channel: 'both',
    subject: 'Your {tax_year} tax return',
    body: `{greeting}

Your Self Assessment tax return for the tax year {deadline_period} must reach HMRC by {deadline_date}. Filing early means knowing what tax is due well before the payment date.

Please send us your income details for the year: employment (P60 and P11D), self-employment or property income and expenses, dividends, interest, pension contributions and anything else that came in.

${SIGN_OFF}`
  },
  {
    key: 'confirmation_statement_reminder',
    name: 'Confirmation statement due',
    channel: 'email',
    subject: '{client_name}: confirmation statement due {deadline_date}',
    body: `{greeting}

The confirmation statement for {client_name} (company number {company_number}) is due at Companies House by {deadline_date}.

Please confirm whether the registered office, the officers, the people with significant control and the shareholdings are all unchanged since last year, or tell us what has changed, and we will file it.

${SIGN_OFF}`
  },
  {
    key: 'corporation_tax_reminder',
    name: 'Corporation Tax reminder',
    channel: 'email',
    subject: '{client_name}: Corporation Tax for the {deadline_period}',
    body: `{greeting}

A reminder that the Corporation Tax for {client_name} for the {deadline_period} is due on {deadline_date}. We will send the figures and HMRC's payment details as soon as the computation is final.

If cash flow makes paying on time difficult, tell us early: HMRC will sometimes agree a payment plan if asked before the due date.

${SIGN_OFF}`
  },
  {
    key: 'deadline_reminder',
    name: 'Deadline reminder',
    channel: 'both',
    subject: '{client_name}: {deadline_kind} due {deadline_date}',
    body: `{greeting}

A reminder that the {deadline} is due on {deadline_date}. Please let us know if there is anything you still need to send us for it.

${SIGN_OFF}`
  },
  {
    key: 'aml_documents_request',
    name: 'Identity documents request (AML)',
    channel: 'email',
    subject: '{client_name}: identity documents we must hold',
    body: `{greeting}

As an accountancy practice we are required by the Money Laundering Regulations to verify the identity of every client and keep the evidence on file.

For {client_name}, please let us have:

- a copy of a current passport or photocard driving licence for each director, partner or owner;
- a recent (under three months old) utility bill or bank statement showing their home address.

We can take copies in the office, or you can send clear photographs or scans. The documents are kept securely and used for nothing else.

${SIGN_OFF}`
  },
  {
    key: 'engagement_letter',
    name: 'Engagement letter to sign',
    channel: 'email',
    subject: '{client_name}: our letter of engagement',
    body: `{greeting}

Attached is our letter of engagement for {client_name}, setting out the work we will do, what we need from you and our fees. Please read it, sign where marked and return a copy to us so we can get started.

Do ask if anything in it is unclear.

${SIGN_OFF}`
  },
  {
    key: 'meeting_follow_up',
    name: 'Follow-up after a meeting',
    channel: 'email',
    subject: 'Following our meeting on [date]',
    body: `{greeting}

Thank you for your time on [date]. To confirm what we agreed:

- [what we will do]
- [what you will send us]

Our next step is [next step]. I will be in touch again by [date].

${SIGN_OFF}`
  },
  {
    key: 'general_update',
    name: 'General check-in',
    channel: 'both',
    subject: 'Checking in from {firm_name}',
    body: `{greeting}

I hope all is well with {client_name}. Nothing is outstanding on our side at the moment; I just wanted to check whether there is anything coming up that we should know about, or anything we can help with.

${SIGN_OFF}`
  }
]

// ── Email settings ──────────────────────────────────────────────────────────

export type SmtpSecurity = 'starttls' | 'tls'

export interface EmailSettings {
  method: EmailMethod
  fromName: string
  replyTo: string | null
  smtp: { host: string; port: number; security: SmtpSecurity; username: string; from: string; hasPassword: boolean }
  microsoft365: { tenant: string; clientId: string; account: string | null; connected: boolean }
  resend: { from: string; hasKey: boolean }
  /** Partners and managers change the settings. */
  canChange: boolean
}

/** What a form sends: only what it shows. A secret is replaced by sending it; left out, it is kept. */
export interface EmailSettingsInput {
  method?: EmailMethod
  fromName?: string
  replyTo?: string | null
  smtp?: { host?: string; port?: number; security?: SmtpSecurity; username?: string; from?: string; password?: string }
  microsoft365?: { tenant?: string; clientId?: string }
  resend?: { from?: string; apiKey?: string }
}

export interface EmailStatus {
  method: EmailMethod
  /** Sent from the app (SMTP, Microsoft 365, Resend) rather than opened in the mail app. */
  sendsDirectly: boolean
  /** Who it comes from, in words: 'the mail app on this computer', 'Alder & Birch LLP <office@…> via SMTP'. */
  from: string
  ready: boolean
  /** What stops the chosen way from sending, or null. */
  problem: string | null
  canChange: boolean
}

// ── Records ─────────────────────────────────────────────────────────────────

export interface CommsClient {
  id: number
  code: string
  name: string
  /** 'Former client', 'Ceased', 'Dissolved', or null for a current client. */
  noLonger: string | null
}

export interface Communication {
  id: number
  client: CommsClient
  channel: CommChannel
  direction: CommDirection | null
  subject: string | null
  body: string
  /** The first part of the body, for lists. */
  preview: string
  status: CommStatus
  /** Who it went to: 'jo@alder.example; cc pat@…', or the number for WhatsApp. */
  recipients: string | null
  sentVia: SentVia | null
  messageId: string | null
  error: string | null
  templateKey: string | null
  /** When it happened (the call, the meeting, the sending), ISO 8601 UTC. */
  happenedAt: string
  durationMinutes: number | null
  /** Who at the client it was with. */
  withWhom: string | null
  followUpOn: CivilDate | null
  followUpDone: { at: string; by: PersonRef | null } | null
  followUpState: FollowUpState
  /** Days from today to the follow-up date (below zero: overdue); null without one or once done. */
  followUpDaysLeft: number | null
  author: PersonRef | null
  createdAt: string
  updatedAt: string
  can: { change: boolean; delete: boolean }
}

export interface ConversationRow {
  client: CommsClient
  /** The newest item's facts. */
  lastAt: string
  lastChannel: CommChannel
  lastDirection: CommDirection | null
  lastSummary: string
  lastAuthor: PersonRef | null
  items: number
  openFollowUps: number
  overdueFollowUps: number
  /** The soonest open follow-up. */
  nextFollowUpOn: CivilDate | null
  /** Needs a look: a follow-up due today or overdue. */
  attention: boolean
}

export interface ConversationListQuery {
  /** The client's name or code, or words in the last message. */
  search?: string
  /** 'all' (default); 'followUps': clients with an open follow-up; 'mine': conversations I took part in. */
  filter?: ConversationFilter
  /** Default 200, at most 1,000. */
  limit?: number
}

export interface ConversationList {
  rows: ConversationRow[]
  total: number
  /** Clients with a follow-up due today or overdue, before the search and filter. */
  attention: number
  today: CivilDate
}

export interface TimelineContact {
  id: number
  name: string
  role: string
  email: string | null
  phone: string | null
  mobile: string | null
  isPrimary: boolean
}

export interface ClientTimeline {
  client: CommsClient & { email: string | null; phone: string | null; contacts: TimelineContact[] }
  /** Newest first. */
  items: Communication[]
  /** Open follow-ups, soonest first. */
  followUps: Communication[]
  today: CivilDate
}

export interface CommsSummary {
  /** Open follow-ups across the clients the person may see. */
  followUps: { open: number; dueToday: number; overdue: number; mine: { open: number; dueToday: number; overdue: number } }
  /** Items in the last 7 days. */
  recent: number
  today: CivilDate
}

export interface LogInput {
  clientId: number
  channel: CommChannel
  direction?: CommDirection | null
  subject?: string | null
  body: string
  /** ISO 8601 UTC; default now. Never in the future. */
  happenedAt?: string | null
  durationMinutes?: number | null
  withWhom?: string | null
  followUpOn?: CivilDate | null
}

export interface CommunicationInput {
  subject?: string | null
  body?: string
  direction?: CommDirection | null
  happenedAt?: string | null
  durationMinutes?: number | null
  withWhom?: string | null
  followUpOn?: CivilDate | null
}

export interface SendEmailInput {
  clientId: number
  /** One address or several, separated by commas or semicolons. */
  to: string
  cc?: string | null
  subject: string
  body: string
  templateKey?: string | null
  followUpOn?: CivilDate | null
}

export interface EmailSendResult {
  /** opened: handed to the mail app; sent: delivered to the mail service; failed: refused (recorded as not sent, with why). */
  outcome: 'opened' | 'sent' | 'failed'
  via: SentVia
  communication: Communication
  error: string | null
  /** The message was too long for a mailto: link, so it is on the clipboard to paste in. */
  onClipboard: boolean
}

export interface EmailTestResult {
  to: string
  via: EmailMethod
  outcome: 'opened' | 'sent'
}

export interface WhatsAppInput {
  clientId: number
  /** As typed; it is put into international form. */
  phone: string
  message: string
  templateKey?: string | null
  followUpOn?: CivilDate | null
}

export interface WhatsAppResult {
  number: string
  url: string
  communication: Communication
}

// ── Templates ───────────────────────────────────────────────────────────────

export interface EmailTemplate {
  id: number
  key: string
  name: string
  channel: TemplateChannel
  subject: string
  body: string
  /** One of the practice's starting templates (can be reset, not deleted). */
  builtIn: boolean
  /** The wording differs from the built-in original. */
  changed: boolean
  /** The merge fields and blanks it carries. */
  placeholders: string[]
  updatedAt: string
  updatedBy: PersonRef | null
}

export interface TemplateInput {
  key?: string
  name: string
  channel?: TemplateChannel
  subject: string
  body: string
}

export type SaveTemplateInput = { id?: undefined; values: TemplateInput } | { id: number; values: Partial<TemplateInput> }

export interface MergeInput {
  /** The client to fill from; without one only the firm's and your own fields are filled. */
  clientId?: number | null
  templateKey?: string | null
  /** Instead of a template: text to fill. */
  subject?: string | null
  body?: string | null
  /**
   * Values for the fields no record holds (MERGE_VALUE_KEYS only; any other
   * key is refused): the authorisation link, and its expiry as a date
   * (YYYY-MM-DD), written out long when it is filled.
   */
  values?: Partial<Record<MergeValueKey, string>> | null
}

export interface MergeResult {
  subject: string
  body: string
  /** The blanks still to fill in, in order. */
  unfilled: string[]
  /** Every value that was available, for the picker. */
  values: Record<string, string>
}

export interface TemplateSuggestion {
  templateKey: string
  templateName: string
  /** Why, in a sentence: 'The VAT return for the quarter ending 30 Sep 2026 was due on 7 Nov 2026 and is 5 days overdue.' */
  reason: string
  /** How pressing: the first suggestion is the best. */
  urgency: 'overdue' | 'due' | 'missing' | 'routine'
  subject: string
  body: string
  unfilled: string[]
}

export interface SuggestResult {
  client: CommsClient
  suggestions: TemplateSuggestion[]
}

// ── Documents ───────────────────────────────────────────────────────────────


export interface ClientDocument {
  id: number
  client: CommsClient
  fileName: string
  extension: string
  category: DocumentCategory
  categoryLabel: string
  sizeBytes: number
  note: string | null
  /** The file opens in its own app (a PDF, an Office file, a picture…); otherwise it is shown in its folder. */
  opensDirectly: boolean
  /** The file is where the record says (false once it has been moved or deleted outside the app). */
  present: boolean
  addedBy: PersonRef | null
  addedAt: string
  updatedAt: string
  can: { change: boolean; delete: boolean }
}

export interface ClientDocuments {
  client: CommsClient
  /** Newest first. */
  documents: ClientDocument[]
  /** The client's folder inside the documents folder, for display. */
  folder: string
  totalBytes: number
  canDelete: boolean
}

/**
 * The files themselves always come from the file dialog the main process
 * shows, never from a path sent with the request (04_TRD §5.8): a request
 * carrying `paths` is refused as invalid before anything is read.
 */
export interface AddDocumentsInput {
  clientId: number
  category?: DocumentCategory
}

export interface AddDocumentsResult {
  added: ClientDocument[]
  skipped: Array<{ name: string; reason: string }>
  /** The dialog was closed without choosing. */
  cancelled: boolean
}

export interface DocumentInput {
  fileName?: string
  category?: DocumentCategory
  note?: string | null
}

export interface OpenDocumentResult {
  /** The file is shown in its folder instead of opened (not a document type). */
  shownInFolder: boolean
}

/**
 * What a Mac's paste files (P9.73e, M-114): the name the person gives the
 * document. What is filed is what the clipboard holds, read by the main
 * process itself, never a file or path sent from a screen.
 */
export interface PasteDocumentInput {
  clientId: number
  /** The document's name; the file's own ending (.pdf, .png…) is added. */
  name: string
}

/**
 * The Mac's icon for each kind of file asked for (P9.73h, M-117), keyed by
 * its extension in lower case without the dot ('pdf'), as a PNG data URL, or
 * '' when the Mac gives none. Chosen by the extension alone: no document is
 * read.
 */
export type FileIcons = Record<string, string>

/** A Mac's scan inbox (P9.73h, M-118): the folder the desk scanner saves into, chosen for the person at this Mac. */
export interface ScanInboxState {
  /** The folder, or null before one is chosen. */
  folder: string | null
  /** The sync program that keeps the folder ('iCloud Drive', 'Dropbox'…), if one is recognised. */
  syncedBy: string | null
  /** Why a synced folder is worth moving; null when there's nothing to say. */
  warning: string | null
}

/** The scan inbox after its folder was asked for in the Mac's own panel. */
export interface ScanInboxChoice extends ScanInboxState {
  /** The panel was closed without choosing; nothing was saved. */
  cancelled: boolean
}

/** A scan waiting in the scan inbox: the scanner's own file name, tied to no client. */
export interface InboxScan {
  name: string
  sizeBytes: number
  /** When the scanner saved it (ISO 8601 UTC). */
  modifiedAt: string
  ageMs: number
}

/** A scan to file from a Mac's scan inbox (P9.73g, M-118). */
export interface FileScanInput {
  /** The scan's file name in the scan inbox, as the inbox lists it: a name, never a path. */
  name: string
  clientId: number
  /** The document's name; the scan's own ending (.pdf, .jpg…) is added. */
  title: string
}

/** A scan filed from the scan inbox. */
export interface FiledScan {
  document: ClientDocument
  /** False when the scan was filed but couldn't be moved to the Bin (it is still in the scan inbox). */
  movedToBin: boolean
}

/** A copy of a document opened to edit on a Mac (P9.73b, M-108), as the Documents tab lists it. */
export interface EditedCopyView {
  /** The document it is a copy of. */
  documentId: number
  clientId: number
  fileName: string
  /** Saved since it was opened, so it can be filed back as a new document. */
  edited: boolean
  /** When it was made (ISO 8601 UTC). */
  madeAt: string
}

// ── The channels ────────────────────────────────────────────────────────────

export interface CommsContract {
  /** The conversation list: clients with communications, follow-ups needing a look first. */
  'comms.conversations': ChannelSpec<ConversationListQuery, ConversationList>
  /** One client's timeline, with its open follow-ups and the people to write to. */
  'comms.timeline': ChannelSpec<{ clientId: number }, ClientTimeline>
  'comms.get': ChannelSpec<{ id: number }, Communication>
  /** Home's figures. */
  'comms.summary': ChannelSpec<void, CommsSummary>
  /** Logs a call, a meeting, a note, or a message received. */
  'comms.log': ChannelSpec<LogInput, Communication>
  'comms.update': ChannelSpec<{ id: number; values: CommunicationInput }, Communication>
  'comms.setFollowUp': ChannelSpec<{ id: number; followUpOn: CivilDate | null }, Communication>
  'comms.completeFollowUp': ChannelSpec<{ id: number; done: boolean }, Communication>
  /** The author, or a manager or partner. */
  'comms.delete': ChannelSpec<{ id: number }, void>

  /** How "Send" will behave. */
  'email.status': ChannelSpec<void, EmailStatus>
  /** Sends an email to a client, or opens it in the mail app, and records it. */
  'email.send': ChannelSpec<SendEmailInput, EmailSendResult>
  /** Partners and managers. */
  'email.settings': ChannelSpec<void, EmailSettings>
  'email.saveSettings': ChannelSpec<EmailSettingsInput, EmailSettings>
  'email.sendTest': ChannelSpec<{ to: string }, EmailTestResult>
  /** Opens Microsoft's sign-in page in the browser and waits for it. */
  'email.microsoftSignIn': ChannelSpec<void, { account: string }>
  'email.microsoftSignOut': ChannelSpec<void, EmailSettings>
  /** Opens WhatsApp with the message filled in, and records it. */
  'whatsapp.open': ChannelSpec<WhatsAppInput, WhatsAppResult>

  'templates.list': ChannelSpec<void, EmailTemplate[]>
  'templates.get': ChannelSpec<{ key: string }, EmailTemplate>
  /** Partners and managers. */
  'templates.save': ChannelSpec<SaveTemplateInput, EmailTemplate>
  'templates.delete': ChannelSpec<{ id: number }, void>
  /** A built-in template back to its original wording. */
  'templates.reset': ChannelSpec<{ key: string }, EmailTemplate>
  /** A template (or text) filled from a client's record. */
  'templates.merge': ChannelSpec<MergeInput, MergeResult>
  /** Templates chosen from the client's own records, best first, each saying why. */
  'templates.suggest': ChannelSpec<{ clientId: number }, SuggestResult>

  'documents.list': ChannelSpec<{ clientId: number }, ClientDocuments>
  /** Copies the files chosen in the main process's file dialog into the client's folder; never takes paths from a screen. */
  'documents.add': ChannelSpec<AddDocumentsInput, AddDocumentsResult>
  /** Opens the file with its own app; a file that isn't a document type is shown in its folder instead. */
  'documents.open': ChannelSpec<{ id: number }, OpenDocumentResult>
  'documents.showInFolder': ChannelSpec<{ id: number }, void>
  /** Opens the client's folder in Explorer. */
  'documents.openFolder': ChannelSpec<{ clientId: number }, void>
  /** Rename, category, note. */
  'documents.update': ChannelSpec<{ id: number; values: DocumentInput }, ClientDocument>
  /** Partners only: documents are records the practice must keep. */
  'documents.delete': ChannelSpec<{ id: number }, void>
  /**
   * A Mac only (P9.73d, M-107): starts dragging the document's read-only
   * opened copy out of the calling window, to Finder or Mail. Refused as
   * unavailable anywhere else, before anything is read.
   */
  'documents.startDrag': ChannelSpec<{ id: number }, void>
  /**
   * A Mac only (P9.73e, M-114): files what the clipboard holds (a file copied
   * in Finder, or a picture such as a screenshot) as one of the client's
   * documents under the name given, through documents.add's own route. The
   * main process reads the clipboard itself, once the person may work on the
   * client. Refused as unavailable anywhere else, before anything is read.
   */
  'documents.pasteFromClipboard': ChannelSpec<PasteDocumentInput, ClientDocument>
  /**
   * A Mac only (P9.73e, M-108): opens a writable copy of the document in its
   * own app, kept in a private folder and watched, so a saved copy can be
   * filed back as a new document; the stored file is never changed. Opening
   * it again opens the same copy. Refused as unavailable anywhere else,
   * before the document is looked up.
   */
  'documents.openToEdit': ChannelSpec<{ id: number }, EditedCopyView>
  /**
   * A Mac only (P9.73f, M-108): the client's copies opened to edit, newest
   * first, each saying whether it has been saved since it was opened.
   * Refused as unavailable anywhere else, before the client is looked up.
   */
  'documents.editedCopies': ChannelSpec<{ clientId: number }, EditedCopyView[]>
  /**
   * A Mac only (P9.73f, M-108): files a saved copy back as a new document of
   * the same client and category, beside the original ("Accounts (2).pdf"),
   * through documents.add's own route, then removes the copy; the original
   * is left as it was. `id` is the document it is a copy of. A copy not
   * saved since it was opened is refused (conflict).
   */
  'documents.fileEditedCopy': ChannelSpec<{ id: number }, ClientDocument>
  /** A Mac only (P9.73f, M-108): throws a copy opened to edit away, saved or not. `id` is the document it is a copy of. */
  'documents.discardEditedCopy': ChannelSpec<{ id: number }, void>
  /**
   * A Mac only (P9.73g, M-118): files a scan from the scan inbox as one of the
   * client's documents under the name given, through documents.add's own
   * route, then moves the scan to the Bin. The scan is named by its file name
   * only and looked for only in the scan inbox folder chosen at this Mac (a
   * path, "..", or a hidden file is refused), and only once the person may
   * work on the client. Refused as unavailable anywhere else, before
   * anything is read.
   */
  'scanInbox.file': ChannelSpec<FileScanInput, FiledScan>
  /**
   * A Mac only (P9.73h, M-117): the Mac's icon for each kind of file, by its
   * extension alone (at most 50 at a time); kept for the run. Refused as
   * unavailable anywhere else, before anything is read.
   */
  'documents.fileIcons': ChannelSpec<{ exts: string[] }, FileIcons>
  /** A Mac only (P9.73h, M-118): the scan inbox folder chosen for the person at this Mac, with a warning when a sync program keeps it. */
  'scanInbox.get': ChannelSpec<void, ScanInboxState>
  /** A Mac only (P9.73h, M-118): the PDFs and pictures waiting in the scan inbox, newest first; empty before a folder is chosen. */
  'scanInbox.list': ChannelSpec<void, InboxScan[]>
  /**
   * A Mac only (P9.73h, M-118): asks for the scan inbox folder in the Mac's
   * own panel and saves it for the person at this Mac, with one audit entry.
   * The folder must be outside the app's data folder.
   */
  'scanInbox.chooseFolder': ChannelSpec<void, ScanInboxChoice>
}

export const commsChannels = {
  'comms.conversations': { kind: 'read' },
  'comms.timeline': { kind: 'read' },
  'comms.get': { kind: 'read' },
  'comms.summary': { kind: 'read' },
  'comms.log': { kind: 'write' },
  'comms.update': { kind: 'write' },
  'comms.setFollowUp': { kind: 'write' },
  'comms.completeFollowUp': { kind: 'write' },
  'comms.delete': { kind: 'write' },

  'email.status': { kind: 'read' },
  'email.send': { kind: 'write' },
  'email.settings': { kind: 'read' },
  'email.saveSettings': { kind: 'write' },
  'email.sendTest': { kind: 'write' },
  'email.microsoftSignIn': { kind: 'write' },
  'email.microsoftSignOut': { kind: 'write' },
  'whatsapp.open': { kind: 'write' },

  'templates.list': { kind: 'read' },
  'templates.get': { kind: 'read' },
  'templates.save': { kind: 'write' },
  'templates.delete': { kind: 'write' },
  'templates.reset': { kind: 'write' },
  'templates.merge': { kind: 'read' },
  'templates.suggest': { kind: 'read' },

  'documents.list': { kind: 'read' },
  'documents.add': { kind: 'write' },
  'documents.open': { kind: 'read' },
  'documents.showInFolder': { kind: 'read' },
  'documents.openFolder': { kind: 'read' },
  'documents.update': { kind: 'write' },
  'documents.delete': { kind: 'write' },
  'documents.startDrag': { kind: 'read' },
  'documents.pasteFromClipboard': { kind: 'write' },
  'documents.openToEdit': { kind: 'write' },
  'documents.editedCopies': { kind: 'read' },
  'documents.fileEditedCopy': { kind: 'write' },
  'documents.discardEditedCopy': { kind: 'write' },
  'scanInbox.file': { kind: 'write' },
  'documents.fileIcons': { kind: 'read' },
  'scanInbox.get': { kind: 'read' },
  'scanInbox.list': { kind: 'read' },
  // It saves the folder with an audit entry, so the read-only gate and the audit check apply (as backup.chooseFolder).
  'scanInbox.chooseFolder': { kind: 'write' }
} as const satisfies ChannelTable<CommsContract>
