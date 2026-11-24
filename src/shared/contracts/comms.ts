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
 * and the channels.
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
  TemplateChannel
} from '../domain/comms'
import type { CivilDate } from '../domain/dates'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { PersonRef } from './clients'

export type * from '../domain/comms'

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
  'documents.delete': { kind: 'write' }
} as const satisfies ChannelTable<CommsContract>
