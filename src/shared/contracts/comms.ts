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
 * The vocabularies both processes share come first (channels, statuses,
 * merge fields, the built-in templates, the document categories, the
 * WhatsApp number rule); the request and response shapes and the channels
 * follow.
 */
import type { CivilDate } from '../domain/dates'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { PersonRef } from './clients'

// ── Channels of communication ───────────────────────────────────────────────

export const COMM_CHANNELS = ['email', 'whatsapp', 'call', 'meeting', 'note'] as const
export type CommChannel = (typeof COMM_CHANNELS)[number]

export const COMM_CHANNEL_LABELS: Record<CommChannel, string> = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  call: 'Call',
  meeting: 'Meeting',
  note: 'Note'
}

/** Which way a message or call went. Notes and meetings have no direction. */
export const COMM_DIRECTIONS = ['outgoing', 'incoming'] as const
export type CommDirection = (typeof COMM_DIRECTIONS)[number]

export const COMM_DIRECTION_LABELS: Record<CommDirection, string> = { outgoing: 'To the client', incoming: 'From the client' }

/**
 * What happened to a message sent from the app:
 *   logged   recorded by hand (a call, a meeting, a note, a message received)
 *   opened   handed to the mail app or WhatsApp; whether it was sent there isn't known
 *   pending  being sent from the app
 *   sent     delivered to the mail service (with its message id)
 *   failed   the mail service refused it (with why)
 */
export const COMM_STATUSES = ['logged', 'opened', 'pending', 'sent', 'failed'] as const
export type CommStatus = (typeof COMM_STATUSES)[number]

export const COMM_STATUS_LABELS: Record<CommStatus, string> = {
  logged: 'Logged',
  opened: 'Opened in mail app',
  pending: 'Sending',
  sent: 'Sent',
  failed: 'Not sent'
}

export const SENT_VIA = ['mail_app', 'smtp', 'microsoft365', 'resend', 'whatsapp'] as const
export type SentVia = (typeof SENT_VIA)[number]

export const SENT_VIA_LABELS: Record<SentVia, string> = {
  mail_app: 'the mail app',
  smtp: 'SMTP',
  microsoft365: 'Microsoft 365',
  resend: 'Resend',
  whatsapp: 'WhatsApp'
}

/** The status in words for a timeline row ('Opened in WhatsApp', 'Sent by Microsoft 365'). */
export function statusWords(c: { channel: CommChannel; status: CommStatus; sentVia: SentVia | null; direction: CommDirection | null }): string {
  if (c.status === 'opened') return c.channel === 'whatsapp' ? 'Opened in WhatsApp' : 'Opened in the mail app'
  if (c.status === 'sent') return c.sentVia && c.sentVia !== 'mail_app' ? `Sent by ${SENT_VIA_LABELS[c.sentVia]}` : 'Sent'
  if (c.status === 'failed') return 'Not sent'
  if (c.status === 'pending') return 'Sending'
  if (c.direction === 'incoming') return 'Received'
  return 'Logged'
}

export const FOLLOW_UP_STATES = ['none', 'due', 'overdue', 'done'] as const
export type FollowUpState = (typeof FOLLOW_UP_STATES)[number]

/** 'Follow up today', 'Follow up in 3 days', 'Follow-up 2 days overdue', 'Followed up'. */
export function followUpWords(state: FollowUpState, followUpOn: CivilDate | null, daysLeft: number | null): string {
  if (state === 'none' || !followUpOn) return 'No follow-up'
  if (state === 'done') return 'Followed up'
  if (daysLeft === null || daysLeft === 0) return 'Follow up today'
  if (daysLeft < 0) return daysLeft === -1 ? 'Follow-up 1 day overdue' : `Follow-up ${-daysLeft} days overdue`
  return daysLeft === 1 ? 'Follow up tomorrow' : `Follow up in ${daysLeft} days`
}

// ── Limits ──────────────────────────────────────────────────────────────────

export const COMMS_LIMITS = {
  subject: 300,
  body: 100_000,
  templateBody: 20_000,
  recipients: 2000,
  withWhom: 200,
  templateName: 120,
  templateKey: 60,
  note: 2000,
  durationMinutes: 24 * 60
} as const

// ── Merge fields ────────────────────────────────────────────────────────────

export interface MergeField {
  key: string
  label: string
  /** What it reads as, for the picker: 'Alder Bakeries Ltd'. */
  example: string
  group: 'client' | 'contact' | 'money' | 'deadlines' | 'hmrc' | 'firm' | 'you'
}

/**
 * Every merge field a template can carry, written {key}. Ones that depend
 * on the job ({deadline_date}…) are filled from the client's records when
 * there is one; otherwise they stay as written, for the person to fill in.
 */
export const MERGE_FIELDS: readonly MergeField[] = [
  { key: 'client_name', label: 'Client name', example: 'Alder Bakeries Ltd', group: 'client' },
  { key: 'client_code', label: 'Client code', example: 'CL0042', group: 'client' },
  { key: 'trading_name', label: 'Trading name', example: 'The Bread Shed', group: 'client' },
  { key: 'company_number', label: 'Company number', example: '01234567', group: 'client' },
  { key: 'utr', label: 'UTR', example: '12345 67890', group: 'client' },
  { key: 'vat_number', label: 'VAT number', example: 'GB 123 4567 89', group: 'client' },
  { key: 'paye_ref', label: 'PAYE reference', example: '123/AB456', group: 'client' },
  { key: 'year_end', label: 'Year end', example: '31 March', group: 'client' },
  { key: 'next_year_end', label: 'Next year end date', example: '31 March 2027', group: 'client' },
  { key: 'client_email', label: 'Client email', example: 'office@alder.example', group: 'client' },
  { key: 'client_phone', label: 'Client phone', example: '0113 496 0000', group: 'client' },
  { key: 'client_address', label: 'Client address', example: '1 Mill Lane, Leeds, LS2 7EY', group: 'client' },
  { key: 'looked_after_by', label: 'Who looks after them', example: 'Sam Staff', group: 'client' },
  { key: 'partner_name', label: 'Responsible partner', example: 'Pat Partner', group: 'client' },
  { key: 'greeting', label: 'Greeting', example: 'Dear Jo', group: 'contact' },
  { key: 'contact_name', label: 'Main contact', example: 'Jo Alder', group: 'contact' },
  { key: 'contact_first_name', label: 'Main contact’s first name', example: 'Jo', group: 'contact' },
  { key: 'contact_email', label: 'Main contact’s email', example: 'jo@alder.example', group: 'contact' },
  { key: 'amount_owed', label: 'Amount owed', example: '£1,250.00', group: 'money' },
  { key: 'amount_overdue', label: 'Amount overdue', example: '£750.00', group: 'money' },
  { key: 'invoice_number', label: 'Oldest unpaid invoice', example: 'INV-0042', group: 'money' },
  { key: 'invoice_date', label: 'Its date', example: '1 September 2026', group: 'money' },
  { key: 'invoice_due', label: 'Its due date', example: '1 October 2026', group: 'money' },
  { key: 'invoice_owed', label: 'Still owed on it', example: '£750.00', group: 'money' },
  { key: 'deadline', label: 'Next deadline', example: 'VAT return for the quarter ending 30 Sep 2026', group: 'deadlines' },
  { key: 'deadline_date', label: 'Its due date', example: '7 November 2026', group: 'deadlines' },
  { key: 'deadline_kind', label: 'Its kind', example: 'VAT return', group: 'deadlines' },
  { key: 'deadline_period', label: 'Its period', example: 'Quarter ending 30 Sep 2026', group: 'deadlines' },
  { key: 'overdue_deadlines', label: 'Overdue deadlines (count)', example: '2', group: 'deadlines' },
  { key: 'tax_year', label: 'Current tax year', example: '2026-27', group: 'deadlines' },
  { key: 'hmrc_authorisation_link', label: 'The client’s authorisation link', example: 'The link HMRC made for the client', group: 'hmrc' },
  { key: 'hmrc_authorisation_expires_on', label: 'When the link expires', example: '30 November 2026', group: 'hmrc' },
  { key: 'firm_name', label: 'Firm name', example: 'Alder & Birch LLP', group: 'firm' },
  { key: 'firm_phone', label: 'Firm phone', example: '0113 496 0000', group: 'firm' },
  { key: 'firm_email', label: 'Firm email', example: 'office@alderbirch.example', group: 'firm' },
  { key: 'firm_address', label: 'Firm address', example: '12 Market Row, Leeds, LS1 4AP', group: 'firm' },
  { key: 'your_name', label: 'Your name', example: 'Pat Partner', group: 'you' },
  { key: 'your_role', label: 'Your role', example: 'Partner', group: 'you' },
  { key: 'today', label: 'Today’s date', example: '27 October 2026', group: 'you' }
]

export const MERGE_GROUP_LABELS: Record<MergeField['group'], string> = {
  client: 'The client',
  contact: 'The main contact',
  money: 'Money',
  deadlines: 'Deadlines',
  hmrc: 'HMRC authorisation',
  firm: 'The firm',
  you: 'You'
}

const MERGE_KEYS = new Set(MERGE_FIELDS.map((f) => f.key))

/**
 * The merge fields no record holds, which the caller gives in MergeInput's
 * values: the link HMRC made for a client's authorisation request and the
 * date it expires. Values for any other field are refused.
 */
export const MERGE_VALUE_KEYS = ['hmrc_authorisation_link', 'hmrc_authorisation_expires_on'] as const
export type MergeValueKey = (typeof MERGE_VALUE_KEYS)[number]

export const isMergeKey = (key: string): boolean => MERGE_KEYS.has(key)

/** Every {field} and [blank] in a text, each once, in order of appearance. */
export function placeholdersIn(text: string): string[] {
  return [...new Set(text.match(/\{[a-z_]+\}|\[[A-Za-z][A-Za-z0-9 ,.'’/-]{0,40}\]/g) ?? [])]
}

/**
 * Fills the merge fields it has values for; {fields} with no value, and
 * [blanks] like [date], stay as written so nothing goes out empty.
 */
export function fillMergeFields(text: string, values: Readonly<Record<string, string | null | undefined>>): string {
  return text.replace(/\{([a-z_]+)\}/g, (whole, key: string) => {
    const v = values[key]
    return v ? v : whole
  })
}

/** The blanks still in a text after merging: ["{deadline_date}", "[date]"]. */
export function unfilled(text: string): string[] {
  return placeholdersIn(text)
}

// ── Templates ───────────────────────────────────────────────────────────────

export const TEMPLATE_CHANNELS = ['email', 'whatsapp', 'both'] as const
export type TemplateChannel = (typeof TEMPLATE_CHANNELS)[number]

export const TEMPLATE_CHANNEL_LABELS: Record<TemplateChannel, string> = { email: 'Email', whatsapp: 'WhatsApp', both: 'Email and WhatsApp' }

export const TEMPLATE_KEY = /^[a-z0-9_]{1,60}$/

/** A sentence when a template key can't be used, or null. */
export function templateKeyProblem(key: string | null | undefined): string | null {
  const k = (key ?? '').trim()
  if (!k) return 'Give the template a short key, like fee_reminder.'
  if (!TEMPLATE_KEY.test(k)) return 'A template key is lower-case letters, digits and underscores, up to 60 characters.'
  return null
}

/** 'Fee Payment Reminder' → 'fee_payment_reminder'. */
export function templateKeyFrom(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, COMMS_LIMITS.templateKey)
}

export interface TemplateSeed {
  key: string
  name: string
  channel: TemplateChannel
  subject: string
  body: string
}

const SIGN_OFF = 'Kind regards\n\n{your_name}\n{firm_name}\n{firm_phone}'

/** The templates every practice starts with. Built-in ones can be reset to this wording, not deleted. */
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

export const DEFAULT_TEMPLATE_KEYS: ReadonlySet<string> = new Set(DEFAULT_TEMPLATES.map((t) => t.key))

/**
 * The message that sends a client the link to authorise the practice with
 * HMRC (07 §30.4). Built in, but kept apart from DEFAULT_TEMPLATES, whose
 * wording the released migration 0801 seeds and must keep: its own comms
 * migration seeds this one, and templates.reset puts this wording back.
 */
export const HMRC_AUTHORISATION_TEMPLATE: TemplateSeed = {
  key: 'hmrc_authorisation_request',
  name: 'HMRC authorisation request',
  channel: 'email',
  subject: 'Please authorise {firm_name} with HMRC',
  body: `{greeting}

So that we can deal with HMRC on your behalf through our software, HMRC needs you to authorise us as your agent. Please open the link below and sign in with your HMRC (Government Gateway) user ID:

{hmrc_authorisation_link}

Once you have authorised us, we can see what HMRC holds for you for that tax, such as your obligations, returns and payments, and send your returns to HMRC for you. You can remove our authorisation at any time in your HMRC online account.

The link works until {hmrc_authorisation_expires_on}. If you have any questions, just reply to this email or call us on {firm_phone}.

${SIGN_OFF}`
}

/** Every built-in template's original wording: the ones 0801 seeds, then the ones later migrations add. */
export const BUILT_IN_TEMPLATES: readonly TemplateSeed[] = [...DEFAULT_TEMPLATES, HMRC_AUTHORISATION_TEMPLATE]

export function defaultTemplate(key: string): TemplateSeed | null {
  return BUILT_IN_TEMPLATES.find((t) => t.key === key) ?? null
}

// ── WhatsApp ────────────────────────────────────────────────────────────────

/**
 * A phone number as WhatsApp wants it: digits only, country code first
 * ('07700 900123' → '447700900123', '+44 (0)113 496 0000' → '441134960000').
 * Null when it isn't a phone number.
 */
export function whatsappNumber(raw: string | null | undefined, countryCode = '44'): string | null {
  let digits = (raw ?? '').replace(/\(0\)/g, '').replace(/[^\d+]/g, '')
  if (!digits) return null
  if (digits.startsWith('+')) digits = digits.slice(1)
  else if (digits.startsWith('00')) digits = digits.slice(2)
  else if (digits.startsWith('0')) digits = countryCode + digits.slice(1)
  digits = digits.replace(/\D/g, '')
  if (digits.length < 8 || digits.length > 15) return null
  return digits
}

/** The link that opens WhatsApp with the number and message filled in. */
export function whatsappLink(number: string, message: string): string {
  const text = message.trim()
  return `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ''}`
}

// ── Email settings ──────────────────────────────────────────────────────────

export const EMAIL_METHODS = ['mail_app', 'smtp', 'microsoft365', 'resend'] as const
export type EmailMethod = (typeof EMAIL_METHODS)[number]

export const EMAIL_METHOD_LABELS: Record<EmailMethod, string> = {
  mail_app: 'Your mail app',
  smtp: 'SMTP server',
  microsoft365: 'Microsoft 365',
  resend: 'Resend'
}

export const EMAIL_METHOD_DESCRIPTIONS: Record<EmailMethod, string> = {
  mail_app: 'Messages open in Outlook, Apple Mail or whichever mail app this computer uses, ready to check and send from there. Nothing to set up.',
  smtp: 'Sent from AETERNA CRM through your mail provider’s server. Gmail, iCloud, Yahoo and most others need an app password, not the account password.',
  microsoft365: 'Sent from AETERNA CRM through the practice’s Microsoft 365 mailbox, after a one-off app registration and a sign-in.',
  resend: 'Sent through Resend, an email delivery service, from a domain you have verified there.'
}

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

export const CONVERSATION_FILTERS = ['all', 'followUps', 'mine'] as const
export type ConversationFilter = (typeof CONVERSATION_FILTERS)[number]

export const CONVERSATION_FILTER_LABELS: Record<ConversationFilter, string> = { all: 'All', followUps: 'Follow-ups', mine: 'Mine' }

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

export const DOCUMENT_CATEGORIES = ['general', 'accounts', 'tax', 'vat', 'payroll', 'companies_house', 'identity', 'engagement', 'correspondence', 'bank', 'other'] as const
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number]

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  general: 'General',
  accounts: 'Accounts',
  tax: 'Tax returns',
  vat: 'VAT',
  payroll: 'Payroll',
  companies_house: 'Companies House',
  identity: 'Identity (AML)',
  engagement: 'Engagement and letters',
  correspondence: 'Correspondence',
  bank: 'Bank and finance',
  other: 'Other'
}

export const isDocumentCategory = (value: unknown): value is DocumentCategory => typeof value === 'string' && (DOCUMENT_CATEGORIES as readonly string[]).includes(value)

/** Largest file accepted: 200 MB. */
export const MAX_DOCUMENT_BYTES = 200 * 1024 * 1024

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

export interface AddDocumentsInput {
  clientId: number
  category?: DocumentCategory
  /** Files to copy in; left out, the file dialog asks. */
  paths?: string[]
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
  /** Copies files into the client's folder (asking with the file dialog when no paths are given). */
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
