/**
 * The comms domain's vocabularies and the small rules that go with them, for
 * both processes: the channels of communication, directions, statuses and how
 * a message was sent, follow-up states, the limits, the merge fields and how
 * a template's placeholders are filled, template keys and the built-in
 * templates, the WhatsApp number rule, the ways email can be sent, the
 * conversation filters and the document categories. Pure, with no channels:
 * the request and response shapes and the channels stay in the contract
 * (src/shared/contracts/comms.ts), which re-exports everything here.
 */
import type { CivilDate } from './dates'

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

/** Whether an item on this channel went one way or the other: calls and messages do, notes and meetings don't. */
export const channelHasDirection = (channel: CommChannel): boolean => channel !== 'note' && channel !== 'meeting'

/** Which way an item logged by hand usually went: a call is usually one made, a message one received. */
export const usualDirection = (channel: CommChannel): CommDirection => (channel === 'call' ? 'outgoing' : 'incoming')

/** Whether an item on this channel takes how long it lasted: calls and meetings. */
export const channelHasDuration = (channel: CommChannel): boolean => channel === 'call' || channel === 'meeting'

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

// ── Conversations ───────────────────────────────────────────────────────────

export const CONVERSATION_FILTERS = ['all', 'followUps', 'mine'] as const
export type ConversationFilter = (typeof CONVERSATION_FILTERS)[number]

export const CONVERSATION_FILTER_LABELS: Record<ConversationFilter, string> = { all: 'All', followUps: 'Follow-ups', mine: 'Mine' }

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
