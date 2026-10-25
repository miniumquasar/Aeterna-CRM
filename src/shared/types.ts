/**
 * Companies House CRM — Shared Types (v5 stabilized)
 *
 * SINGLE SOURCE OF TRUTH for everything that crosses the main ↔ renderer
 * boundary. Both `src/preload/index.ts` and every renderer module import
 * from this file (via the `@shared/types` path alias).
 *
 * Return-shape conventions in use across the app:
 *
 *   (a) `Promise<T>`              — reads that never fail at the bridge
 *                                   level (a `getTasks()` that throws just
 *                                   bubbles up to the caller's try/catch).
 *
 *   (b) `Promise<IpcResult<T>>`   — `{ ok: true, data }` or
 *                                   `{ ok: false, error }`: the newer
 *                                   handlers (setup, backups, email,
 *                                   import, references…).
 *
 *   (c) `Promise<{ success: boolean; …; error?: string }>`
 *                                 — the legacy shape used by the original
 *                                   CRUD/mutation screens (Companies,
 *                                   HMRC, Tasks, Payments, Interactions…).
 *                                   Kept verbatim to avoid a cross-file
 *                                   rewrite cascade. Migrating these to
 *                                   `IpcResult<T>` is a separate project.
 *
 * DO NOT put renderer-only or main-only types here — only shapes that
 * cross the process boundary.
 */

// ── Result wrapper (used by the safeInvoke pattern) ─────────────────────────

export type IpcOk<T> = { ok: true; data: T }
export type IpcErr = { ok: false; error: string }
export type IpcResult<T> = IpcOk<T> | IpcErr

/** The older screens' reply shape: `{ success: true, ...data }` or `{ success: false, error }`. */
export type Result<T extends object> = ({ success: true } & T) | { success: false; error: string }

// ── Users & RBAC ────────────────────────────────────────────────────────────

export type UserRole = 'partner' | 'manager' | 'staff'

export interface User {
  id: number
  email: string
  name: string
  role: UserRole
  active: number
  did?: string | null
  last_login?: string | null
  created_at: string
  /** Sign-in name (password sign-in). */
  username?: string | null
  /** Set after a partner resets the password: change it at the next sign-in. */
  mustChangePassword?: boolean
}

// ── Sign-in (username and password only) ─────────────────────────────────────

export interface SessionUserInfo {
  id: number
  name: string
  email: string
  role: UserRole
  username: string
}

export interface AuthStatus {
  /** Nobody can sign in yet: the first partner account must be created. */
  firstRun: boolean
  user: SessionUserInfo | null
  /** The app signed the last person out by itself; kept until someone signs in. */
  signedOut: SignedOutNotice | null
}

/** Why the app signed someone out by itself: nobody had used it for the chosen time. */
export interface SignedOutNotice {
  reason: 'idle'
  /** How long the app had gone unused, in seconds. */
  afterSeconds: number
}

/** Sent a little before the app signs out an unused session. */
export interface IdleWarning {
  secondsLeft: number
}

export type AuthResult = { success: true; user: SessionUserInfo; mustChangePassword?: boolean } | { success: false; error: string }

export interface NewAccountInput {
  name: string
  username: string
  email?: string
  password: string
}

// ── People (Settings → People) ──────────────────────────────────────────────

/** Someone with an account, as Settings → People lists them. Never their password hash. */
export interface Person {
  id: number
  name: string
  username: string | null
  email: string
  role: UserRole
  /** Can sign in. Turned off when someone leaves: their name and history stay theirs. */
  active: boolean
  lastLogin: string | null
  createdAt: string
  /** A partner reset the password: they choose their own at the next sign-in. */
  mustChangePassword: boolean
  /** Too many wrong passwords: no sign-in until then (ISO time), unless a partner unlocks it. */
  lockedUntil: string | null
  /** No password yet (an account brought over from an earlier version): a partner resets it. */
  noPassword: boolean
  /** Clients assigned to this person's name. */
  clients: number
  /** Everything under their name, in words ("3 clients", "1 task"); empty when the account could be removed. */
  holds: string[]
}

/** An invite code not yet used or cancelled. The code itself is never stored, only shown once. */
export interface PendingInvite {
  id: number
  email: string
  role: UserRole
  createdBy: string | null
  createdAt: string
  expiresAt: string
  expired: boolean
}

export interface PeopleOverview {
  people: Person[]
  invites: PendingInvite[]
  /** The app signs out after this many minutes without use; 0 = never. */
  idleMinutes: number
  /** The person looking can change people and the sign-out time (partners). Managers see, read-only. */
  canManage: boolean
}

export interface InviteInput {
  /** Who the invite is for, to recognise it later. Optional. */
  email?: string
  role: UserRole
}

export interface InviteCreated {
  /** Shown once: only a hash is kept. */
  code: string
  expiresAt: string
}

/** The sign-out times a partner can choose, in minutes (0 = never). */
export const IDLE_MINUTE_CHOICES = [5, 10, 15, 30, 60, 120, 0] as const

// ── First-run setup ─────────────────────────────────────────────────────────

/** The setup wizard's steps, in order. */
export type SetupStepKey = 'firm' | 'partner' | 'recovery' | 'vault' | 'licence' | 'import'
/** todo: still to do; done: done; skipped: left for later (each can be done from its own screen). */
export type SetupStepState = 'todo' | 'done' | 'skipped'

export interface SetupFirm {
  name: string
  registration_number: string | null
  address_line1: string | null
  address_line2: string | null
  city: string | null
  postcode: string | null
  country: string | null
  email: string | null
  phone: string | null
}

export interface SetupStatus {
  /** The wizard has been finished (or the practice was set up before it existed). */
  complete: boolean
  /** Nobody can sign in yet. */
  firstRun: boolean
  steps: Array<{ key: SetupStepKey; state: SetupStepState }>
  /** The first step still to do; null when every step is done or left for later. */
  next: SetupStepKey | null
  /** A sentence about a step, when there is something to say (one that doesn't apply here). */
  notes: Partial<Record<SetupStepKey, string>>
  firm: SetupFirm | null
}

export type FirmDetailsInput = Partial<Omit<SetupFirm, 'name'>> & { name: string }

/** The encryption key's recovery sheet: whether one has been saved or printed for the current key. */
export interface RecoveryStatus {
  available: boolean
  fingerprint: string | null
  done: boolean
  last: { fingerprint: string; savedAt: string; savedBy: string; how: 'pdf' | 'print' } | null
  reason?: string
}

// ── Client taxonomy ─────────────────────────────────────────────────────────

export type ClientCategory =
  | 'company'
  | 'individual'
  | 'sole_trader'
  | 'partnership'
  | 'llp'
  | 'limited_partnership'
  | 'trust'
  | 'estate'
  | 'charity'
  | 'non_profit'

export const CLIENT_CATEGORY_LABELS: Record<ClientCategory, string> = {
  company: 'Limited Company',
  individual: 'Individual',
  sole_trader: 'Sole Trader',
  partnership: 'Partnership',
  llp: 'LLP',
  limited_partnership: 'Limited Partnership',
  trust: 'Trust',
  estate: 'Estate',
  charity: 'Charity',
  non_profit: 'Non-Profit / CIC'
}

export const CLIENT_CATEGORY_ICONS: Record<ClientCategory, string> = {
  company: '🏢',
  individual: '👤',
  sole_trader: '🛠️',
  partnership: '🤝',
  llp: '⚖️',
  limited_partnership: '📋',
  trust: '🔒',
  estate: '🏛️',
  charity: '❤️',
  non_profit: '🌱'
}

export type ServiceType =
  | 'company_formation'
  | 'accounts_submission'
  | 'confirmation_statement'
  | 'corporation_tax'
  | 'self_assessment'
  | 'vat_returns'
  | 'payroll'
  | 'bookkeeping'
  | 'audit'
  | 'liquidation'
  | 'advisory'
  | 'wealth_estate_planning'
  | 'partnership_tax_return'
  | 'trust_tax_return'
  | 'charity_accounts'
  | 'dormant_accounts'
  | 'auto_enrolment'

export const SERVICE_LABELS: Record<ServiceType, string> = {
  company_formation: 'Company Formation',
  accounts_submission: 'Accounts Submission',
  confirmation_statement: 'Confirmation Statement',
  corporation_tax: 'Corporation Tax (CT600)',
  self_assessment: 'Self Assessment',
  vat_returns: 'VAT Returns',
  payroll: 'Payroll (RTI)',
  bookkeeping: 'Bookkeeping',
  audit: 'Audit',
  liquidation: 'Liquidation',
  advisory: 'Advisory & Counselling',
  wealth_estate_planning: 'Wealth & Estate Planning',
  partnership_tax_return: 'Partnership Tax Return (SA800)',
  trust_tax_return: 'Trust & Estate Tax Return (SA900)',
  charity_accounts: 'Charity Accounts',
  dormant_accounts: 'Dormant Accounts',
  auto_enrolment: 'Auto-enrolment (Pensions)'
}

export const DEFAULT_SERVICES_BY_CATEGORY: Record<ClientCategory, ServiceType[]> = {
  company: ['accounts_submission', 'confirmation_statement', 'corporation_tax'],
  individual: ['self_assessment'],
  sole_trader: ['self_assessment', 'bookkeeping'],
  partnership: ['partnership_tax_return', 'bookkeeping'],
  llp: ['accounts_submission', 'confirmation_statement'],
  limited_partnership: ['partnership_tax_return'],
  trust: ['trust_tax_return'],
  estate: ['trust_tax_return', 'self_assessment'],
  charity: ['charity_accounts'],
  non_profit: ['accounts_submission']
}

export interface ClientService {
  id: number
  client_ref: string
  client_id: number | null
  service_type: ServiceType
  active: number
  /** Whole pence. */
  fee_pence: number | null
  frequency: string | null
  last_completed: string | null
  next_due: string | null
  assigned_to: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface PartnershipMember {
  id: number
  client_ref: string
  member_type: 'partner' | 'designated_member' | 'general_partner' | 'limited_partner'
  name: string
  utr: string | null
  nino: string | null
  share_pct: number | null
  /** Whole pence; can be below zero. */
  capital_pence: number | null
  appointed_on: string | null
  resigned_on: string | null
  notes: string | null
}

export interface TrustMember {
  id: number
  client_ref: string
  member_type: 'trustee' | 'beneficiary' | 'settlor' | 'protector'
  name: string
  nino: string | null
  dob: string | null
  share_pct: number | null
  appointed_on: string | null
  resigned_on: string | null
  notes: string | null
}

// ── Master client record ────────────────────────────────────────────────────

export interface Client {
  id: number
  ref: string | null
  client_name: string
  /** The client's other names (trading, former, also known as), joined with " | ": in the client list only, for searching. */
  other_names?: string | null
  client_category: ClientCategory
  client_sub_type: string | null
  status: string | null
  /** Companies House's status for the company ("active", "dissolved" …), from the register. */
  company_status?: string | null
  dormant: number | null
  dissolved_date: string | null
  insolvency_status: string | null
  industry_sector: string | null

  business_name: string | null
  reg_no: string | null
  sic_code: string | null
  inc_date: string | null
  year_end_month: string | null
  frs_standard: string | null
  audit_required: number | null
  company_secretary: string | null
  group_parent: string | null
  net_assets: string | null
  accounts_preparer: string | null

  title: string | null
  contact_name: string | null
  phone: string | null
  email: string | null
  director: string | null
  prev_accountant: string | null

  utr: string | null
  nino: string | null
  sa_class: string | null
  next_sa_due: string | null
  paye_scheme: string | null
  paye_ref: string | null
  vat_no: string | null
  vat_rate: string | null
  vat_scheme: string | null
  vat_registration_date: string | null
  ct_ref: string | null
  auth_code: string | null

  mtd_vat_status: string | null
  mtd_itsa_status: string | null

  payroll_frequency: string | null
  no_employees: number | null
  pension_provider: string | null
  pension_staging_date: string | null

  trust_type: string | null
  trust_deed_date: string | null
  iht_applicable: number | null

  partnership_utr: string | null

  charity_number: string | null
  gift_aid_registered: number | null

  last_accounts: string | null
  accounts_due: string | null
  ct_next_due: string | null
  last_vat: string | null
  vat_due: string | null
  last_conf_stmt: string | null
  conf_stmt_due: string | null

  signed_64_8: number | null
  engagement_letter: number | null
  assigned_to: string | null
  sa_status: string | null
  sa_note: string | null

  risk_score: number | null
  risk_rating: string | null
  overdue_count: number | null
  next_action: string | null
  completeness_pct: number | null

  services: string | null
  /** Whole pence. */
  annual_fee_pence: number | null
  last_invoice: string | null
  payment_recd: string | null
  payment_status: string | null
  last_fee_review: string | null
  last_contacted: string | null
  remarks: string | null

  created_at: string
  updated_at: string
}

// ── Tasks / HMRC / AML / WIP ────────────────────────────────────────────────

export interface Task {
  id: number
  client_ref: string | null
  client_name: string | null
  description: string
  category: string | null
  assigned_to: string | null
  priority: 'low' | 'medium' | 'high' | 'urgent'
  due_date: string
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
  notes: string | null
  created_at: string
  updated_at: string
}

export interface HmrcSubmission {
  id: number
  /** YYYY-MM-DD; a new submission logged without one is dated the day it is logged. */
  date_submitted: string | null
  client_ref: string | null
  client_name: string | null
  submission_type: string
  tax_year: string | null
  filed_period: string | null
  submitted_by: string | null
  method: string | null
  reference_no: string | null
  submission_ref: string | null
  acknowledgement: string | null
  outcome: string | null
  hmrc_response: string | null
  notes: string | null
  created_at: string
}

export interface AmlRecord {
  id: number
  client_ref: string
  client_name: string | null
  type: string | null
  risk_level: 'low' | 'medium' | 'high' | null
  cdd_completed: number | null
  cdd_date: string | null
  edd_required: number | null
  id_type_1: string | null
  id_doc_1_verified: number | null
  id_type_2: string | null
  id_doc_2_verified: number | null
  proof_of_address: string | null
  poa_verified: number | null
  pep_check: number | null
  sanctions_check: number | null
  source_of_funds: string | null
  review_due_date: string | null
  notes: string | null
  updated_at: string
}

export interface WipItem {
  id: number
  client_ref: string | null
  client_name: string | null
  type: string | null
  assigned_to: string | null
  phone: string | null
  email: string | null
  deadline: string | null
  status: string | null
  due_date: string | null
  services: string | null
  sa_status: string | null
  notes: string | null
  created_at: string
}

export interface Interaction {
  id: number
  date: string
  client_ref: string | null
  client_name: string | null
  type: string | null
  contact_method: string | null
  staff_member: string | null
  summary: string
  followup_date: string | null
  followup_done: number | null
  created_at: string
}

export interface Payment {
  id: number
  client_ref: string | null
  client_name: string | null
  invoice_date: string | null
  invoice_no: string | null
  /** Net amount, whole pence. */
  amount_pence: number | null
  /** VAT, whole pence. */
  vat_pence: number | null
  /** In lists: what is still owed on it, after receipts (whole pence; 0 when settled). */
  owed_pence?: number
  status: 'pending' | 'paid' | 'overdue' | 'cancelled' | null
  due_date: string | null
  paid_date: string | null
  payment_method: string | null
  notes: string | null
  created_at: string
}

// ── Dashboard aggregates ────────────────────────────────────────────────────

export interface DashboardStats {
  /** Every client on file, including those the practice no longer acts for. */
  totalClients: number
  /** The clients the practice acts for now (src/shared/client-status.ts). */
  currentClients: number
  /** Current clients whose status is Active. */
  activeClients: number
  /** Former client, Ceased, Dissolved, or a dissolved company: kept on file, left out of everyday work. */
  noLongerClients: number
  /** Open deadlines past their due date (records/deadlines.ts, as Compliance → Deadlines lists them). */
  overdueCount: number
  /** Open deadlines due in the next 30 days. */
  dueSoonCount: number
  wipCount: number
  tasksToday: number
  clientsByCategory: Record<string, number>
  upcomingDeadlines: Array<{
    /** The client, to open its file (absent from figures made before Level 4A). */
    client_id?: number
    client_ref?: string | null
    client_name: string
    type: string
    due_date: string
    days_remaining: number
  }>
  recentActivity: Array<{
    action: string
    timestamp: string
    user: string
  }>
  /** Owed to the practice, whole pence (staff: their own clients). */
  totalARPence: number
  /** Of which past its due date, whole pence. */
  overdueARPence: number
  overdueInvoices: number
}


// ── Settings & firm profile ─────────────────────────────────────────────────

export interface ApiSettings {
  apiKey: string | null            // widened: SQLite returns null
  /** The Companies House streaming key, masked; the stream can't use the REST API key. */
  chStreamKey?: string | null
  /** Check each client company at Companies House once a day (on unless turned off). */
  chDailyCheck?: boolean
  apiMode: 'rest' | 'streaming'
  appTheme?: 'light' | 'dark' | 'system'
  aiModel?: string
  uiStyle?: 'glass' | 'bento' | 'neumorphic' | 'clay' | 'skeuo' | 'neo'
  streamingEnabled: boolean
  notificationsEnabled: boolean
  deadlineAlertDays: number
  sentryDsn: string | null
  streamEndpoints?: CHStreamEndpoint[]

  hmrcClientId: string | null
  hmrcClientSecret: string | null
  hmrcSandbox: boolean

  twilioAccountSid: string | null
  twilioAuthToken: string | null
  twilioFromNumber: string | null

  xeroClientId: string | null
  xeroClientSecret: string | null

  firm_name?: string
  brand_voice?: 'Corporate' | 'Casual' | 'Technical' | 'Friendly' | 'Direct'
  email_signature?: string
  legal_disclaimer_active?: boolean
  disclaimer_text?: string
  reporting_preferences?: {
    internal_format: 'concise' | 'detailed'
    external_format: 'concise' | 'detailed'
  }
  preferred_currency?: string
}

export interface FirmData {
  id: number
  name: string
  registration_number: string | null
  address_line1: string | null
  address_line2: string | null
  city: string | null
  postcode: string | null
  country: string | null
  email: string | null
  phone: string | null
  time_zone: string | null
  locale: string | null
  logo_path: string | null
  is_active: number
  created_at: string
  updated_at: string
}

// ── Communications, Email templates, AI chat ────────────────────────────────

export interface EmailTemplate {
  id: number
  template_key: string
  client_ref: string | null
  label: string
  subject: string
  body: string
  is_ai_generated: number
  tags: string | null
  channel: 'email' | 'whatsapp' | 'both' | null
  whatsapp_body: string | null
  created_at: string
  updated_at: string
}

/** Which template fits a client now, and why (records/suggest.ts). */
export interface TemplateSuggestion {
  templateKey: string
  /** The template's name, as the practice calls it. */
  label: string
  /** One sentence: "VAT return was due 12 days ago (7 Oct 2026)." */
  reason: string
  /** Placeholders the suggestion can fill in: {deadline_date}, {days_overdue}, {amount_overdue}… */
  values: Record<string, string>
}

export interface AiMessage {
  id: number
  session_id: string
  role: 'user' | 'assistant' | 'tool_result'
  content: string
  client_ref: string | null
  metadata: string | null
  created_at: string
}

export interface AiSession {
  session_id: string
  started_at: string
  message_count: number
  client_ref: string | null
  first_message: string | null
}

export interface CommunicationLog {
  id: number
  client_ref: string
  client_name: string | null
  channel: 'email' | 'whatsapp' | 'both'
  template_key: string | null
  subject: string | null
  body_preview: string | null
  /** sent: accepted by the mail service; opened: handed to the mail app or WhatsApp; pending: being sent. */
  status: 'sent' | 'failed' | 'pending' | 'opened'
  sent_by: string | null
  sent_at: string
  notes: string | null
  /** Who it went to: "To" then "Cc" addresses. */
  recipients?: string | null
  sent_via?: 'mail-app' | 'smtp' | 'microsoft365' | 'resend' | 'whatsapp' | null
  /** The mail service's id for the message, when it gave one. */
  message_id?: string | null
  error?: string | null
}

// ── Email ───────────────────────────────────────────────────────────────────

/** mail-app (the default) opens the PC's own mail app; the others send from AETERNA CRM. */
export type EmailMethod = 'mail-app' | 'smtp' | 'microsoft365' | 'resend'

export interface EmailSettings {
  method: EmailMethod
  /** The name messages come from (the firm's name unless set). */
  fromName: string
  replyTo: string | null
  smtp: { host: string; port: number; security: 'starttls' | 'tls'; username: string; from: string; hasPassword: boolean }
  microsoft365: { tenant: string; clientId: string; account: string | null; connected: boolean }
  resend: { from: string; hasKey: boolean }
}

export interface EmailSettingsInput {
  method?: EmailMethod
  fromName?: string
  replyTo?: string | null
  smtp?: { host?: string; port?: number; security?: 'starttls' | 'tls'; username?: string; from?: string; password?: string }
  microsoft365?: { tenant?: string; clientId?: string }
  resend?: { from?: string; apiKey?: string }
}

/** How "Send" behaves right now, for the screens. */
export interface EmailStatus {
  method: EmailMethod
  /** Sends from the app (true), or opens the mail app (false). */
  sendsDirectly: boolean
  /** "Firm Ltd <info@firm.co.uk> via SMTP", or "the mail app on this computer". */
  from: string
  ready: boolean
  problem: string | null
}

export interface EmailSendInput {
  clientRef?: string | null
  to: string | string[]
  cc?: string | string[]
  subject: string
  body: string
  templateKey?: string | null
}

export type EmailSendResult =
  | { success: true; status: 'sent' | 'opened'; via: EmailMethod; logId: number | null; onClipboard: boolean }
  | { success: false; error: string; status?: 'failed'; via?: EmailMethod; logId?: number | null }

export interface OnboardingObservation {
  id: number
  client_ref: string
  field_name: string
  label: string
  status: 'missing' | 'provided' | 'waived'
  notes: string | null
  resolved_at: string | null
  created_at: string
  updated_at: string
}

export interface PaymentReceipt {
  id: number
  client_ref: string
  client_name: string | null
  payment_id: number | null
  receipt_date: string
  /** Whole pence. */
  amount_pence: number
  method: string | null
  reference: string | null
  notes: string | null
  recorded_by: string | null
  created_at: string
}

/**
 * What one client owes, in whole pence. Receipts linked to an invoice pay it
 * first; other receipts pay the oldest invoices first. An invoice marked paid is
 * settled even without a receipt. What is left is aged from each due date.
 */
export interface ClientAR {
  client_ref: string
  invoiced_pence: number
  received_pence: number
  outstanding_pence: number
  /** Received beyond everything invoiced: money held for the client. */
  credit_pence: number
  /** Outstanding and past its due date. */
  overdue_pence: number
  /** Not yet due, or no due date. */
  bucket_current_pence: number
  bucket_1_30_pence: number
  bucket_31_60_pence: number
  bucket_61_90_pence: number
  bucket_over_90_pence: number
  open_invoices: number
  overdue_invoices: number
}

/** The practice report: the Reports screen's figures, and its PDF. Real records only. */
export interface PracticeReport {
  today: string
  /** 'own': a member of staff's clients; 'practice': everyone's. */
  scope: 'own' | 'practice'
  clients: {
    total: number
    byStatus: Array<{ label: string; count: number }>
    byCategory: Array<{ label: string; count: number }>
  }
  deadlines: {
    overdue: number
    within30: number
    within90: number
    byType: Array<{ type: string; overdue: number; within30: number; within90: number }>
  }
  money: {
    invoiced_pence: number
    received_pence: number
    outstanding_pence: number
    credit_pence: number
    overdue_pence: number
    buckets: Array<{ label: string; pence: number }>
    clientsOwing: number
    topOwing: Array<{ ref: string; name: string; owed_pence: number; overdue_pence: number }>
  }
  work: { openTasks: number; overdueTasks: number; openWip: number }
}

/** What the About screen shows. */
export interface AboutInfo {
  product: string
  version: string
  electron: string
  chrome: string
  node: string
  platform: string
  arch: string
}

export interface ARSummary {
  invoiced_pence: number
  received_pence: number
  outstanding_pence: number
  credit_pence: number
  overdue_pence: number
  /** Invoices with money still owed past their due date. */
  overdue_count: number
  /** Clients owing anything. */
  clients_owing: number
}

export interface AppDocument {
  id: number
  client_ref: string
  filename: string
  file_path: string
  category: string
  file_size: number
  mime_type: string
  created_at: string
  updated_at: string
}

export interface TimelineEvent {
  id: string
  type: 'interaction' | 'document' | 'submission' | 'task' | 'audit' | 'status_change'
  title: string
  description: string
  timestamp: string
  subtext?: string
  status?: string
}

export interface BackupRecord {
  id: number
  filename: string
  file_path: string
  file_size: number | null
  created_by: string | null
  notes: string | null
  /** UTC, "YYYY-MM-DD HH:MM:SS". */
  created_at: string
  kind: 'manual' | 'scheduled'
  /** 2: a backup file with the documents; 1: an older backup, the database only. */
  format: 1 | 2
  /** The fingerprint of the key the backup needs, as on the recovery sheet. */
  key_fingerprint: string | null
  clients: number | null
  documents: number | null
  documents_bytes: number | null
  /** Documents the practice's records list whose files weren't found when the backup was made. */
  documents_missing: number | null
  /** Whether the backup file is still where it was made. */
  exists: boolean
  /** The last test restore. */
  test: { at: string; ok: boolean; summary: string } | null
}

export type BackupScheduleName = 'off' | 'hourly' | 'every-4-hours' | 'daily' | 'weekly'

export interface BackupSettings {
  schedule: BackupScheduleName
  /** "HH:MM", for daily and weekly. */
  time: string
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number
  /** A folder chosen for backups, or null for the app's own folder. */
  folder: string | null
}

export interface BackupActivity {
  activity: 'backup' | 'test' | 'restore' | 'copy' | 'tidy'
  stage: string
  done: number
  total: number
}

export interface BackupStatus {
  settings: BackupSettings
  scheduleText: string
  /** Where the next backup goes. */
  store: string
  /** Set when the chosen folder can't be written to now. */
  folderProblem: string | null
  keyFingerprint: string | null
  lastBackup: { at: string; filename: string; kind: 'manual' | 'scheduled' | null } | null
  /** ISO; null when scheduled backups are off. */
  nextDue: string | null
  lastError: { at: string; message: string } | null
  lastTest: { at: string; ok: boolean; summary: string; filename: string } | null
  running: BackupActivity | null
  count: number
  bytes: number
  recoverySheet: { available: boolean; done: boolean; fingerprint: string | null; savedAt: string | null; savedBy: string | null }
  vaultSetUp: boolean
}

export interface BackupTestResult {
  ok: boolean
  testedAt: string
  summary: string
  problems: string[]
  counts: { clients: number; documents: number; users: number } | null
  documents: { expected: number; checked: number; notInFolder: number; damaged: number; bytes: number }
}

/** What a chosen backup file is, before restoring it. */
export interface BackupFileSummary {
  filename: string
  format: 1 | 2
  createdAt: string | null
  appVersion: string | null
  keyFingerprint: string | null
  counts: { clients: number; documents: number; users: number } | null
  documents: { stored: number; bytes: number; missing: number } | null
  documentsInFolder: number
  newerThanApp: boolean
  size: number
  /** The recovery sheet's key must be typed: this PC's own key doesn't open it. */
  needsKey: boolean
}

// ── Companies House ─────────────────────────────────────────────────────────

export interface CHCompany {
  company_number: string
  title: string
  company_status: string
  company_type: string
  date_of_creation: string
  address: {
    address_line_1?: string
    locality?: string
    postal_code?: string
  }
  snippet?: string
}

export interface CHCompanyDetail extends CHCompany {
  registered_office_address: {
    address_line_1?: string
    address_line_2?: string
    locality?: string
    region?: string
    postal_code?: string
    country?: string
  }
  accounts?: {
    next_due?: string
    next_made_up_to?: string
    last_accounts?: { made_up_to?: string; type?: string }
  }
  confirmation_statement?: {
    next_due?: string
    next_made_up_to?: string
    last_made_up_to?: string
  }
  sic_codes?: string[]
  has_charges?: boolean
  has_insolvency_history?: boolean
  officers?: CHOfficer[]
}

export interface CHOfficer {
  name: string
  role: string
  appointed_on?: string
  resigned_on?: string
  address?: {
    premises?: string
    address_line_1?: string
    locality?: string
    postal_code?: string
  }
}

export interface CHStreamEvent {
  resource_kind: string
  resource_id: string
  resource_uri?: string
  data: Record<string, unknown>
  published_at: string
  endpoint?: string
  timepoint?: number
  /** 'deleted' when the resource was removed; otherwise 'changed'. */
  event_type?: 'changed' | 'deleted'
  /** The fields this event changed, when Companies House says ("appointed_on", "links.self"). */
  fields_changed?: string[]
}

/** What kind of Companies House change was found. */
export type ChChangeCategory =
  | 'status' | 'strike_off' | 'accounts_overdue' | 'confirmation_overdue' | 'accounts' | 'confirmation'
  | 'officers' | 'psc' | 'charges' | 'insolvency' | 'address' | 'name' | 'filing' | 'other'

/** A change at Companies House for one of the practice's clients, found by the daily check or the stream. */
export interface ChChange {
  id: number
  company_number: string
  client_ref: string | null
  client_id: number | null
  client_name: string
  assigned_to: string | null
  source: 'check' | 'stream'
  category: ChChangeCategory
  /** Strike-off, insolvency, a status other than active, or something overdue at Companies House. */
  red_flag: boolean
  summary: string
  published_at: string | null
  /** When the app found it (SQLite UTC). */
  found_at: string
}

export interface ChChangeQuery {
  /** How far back: 1 to 400 days. Default 14. */
  days?: number
  clientRef?: string
  redFlagsOnly?: boolean
  category?: ChChangeCategory
  /** Default 300, at most 1000. */
  limit?: number
}

// ── Activity: notifications, Pulse and Risk (Level 4D) ───────────────────────

export type NotificationKind = 'deadline' | 'companies_house' | 'follow_up' | 'task' | 'backup' | 'licence'
export type NotificationSeverity = 'info' | 'warning' | 'urgent'

/** Where a notification's Open goes. */
export interface NotificationTarget {
  route: string
  clientRef?: string | null
  /** For a client with no client code: the client list opens on it. */
  clientId?: number
  /** For Compliance → Deadlines: how far ahead to show. */
  window?: 'overdue' | '7' | '30' | '90' | '365'
}

/** Something one person is told, kept until they (or the app) mark it done. */
export interface AppNotification {
  id: number
  kind: NotificationKind
  severity: NotificationSeverity
  title: string
  body: string | null
  client_ref: string | null
  client_name: string | null
  target: NotificationTarget | null
  /** SQLite UTC. */
  created_at: string
  done_at: string | null
  /** Who marked it done; "The app" when what it was about was dealt with. */
  done_by: string | null
}

export interface NotificationQuery {
  /** Default 'open'. */
  show?: 'open' | 'done'
  kind?: NotificationKind
  /** Default 200, at most 500. */
  limit?: number
}

export interface NotificationCounts {
  open: number
  urgent: number
}

/** Pushed to the window when notifications change: the counts, and any just made (for toasts). */
export interface NotificationsChanged extends NotificationCounts {
  created: AppNotification[]
}

/** What Pulse groups today's changes into. */
export type PulseKind = 'clients' | 'compliance' | 'billing' | 'communications' | 'tasks' | 'documents' | 'people' | 'imports' | 'other'

/** One entry in the day's activity, from the audit log. */
export interface PulseItem {
  id: number
  /** SQLite UTC. */
  at: string
  who: string | null
  action: string
  kind: PulseKind
  client_id: number | null
  client_ref: string | null
  client_name: string | null
}

export interface PulseDayQuery {
  /** YYYY-MM-DD, this computer's calendar; default today. */
  day?: string
  /** Everyone's changes (partners and managers), or only your own. Default everyone. */
  who?: 'everyone' | 'me'
}

export interface PulseDay {
  day: string
  items: PulseItem[]
  counts: Partial<Record<PulseKind, number>>
  /** More happened than is listed. */
  truncated: boolean
}

export type HealthTone = 'ok' | 'attention' | 'problem' | 'off'

/** The state of the app, the database, backups, the licence and Companies House, for Pulse. */
export interface PulseHealth {
  database: { tone: HealthTone; mode: SystemStatus['mode']; text: string; bytes: number | null }
  licence: { tone: HealthTone; text: string }
  /** Partners and managers only. */
  backups: { tone: HealthTone; text: string; lastAt: string | null; nextDue: string | null } | null
  /** Partners and managers only. */
  companiesHouse: CompaniesHouseWatchStatus | null
}

/** How the app keeps up with Companies House. */
export interface CompaniesHouseWatchStatus {
  tone: HealthTone
  text: string
  /** A Companies House API key is saved. */
  apiKey: boolean
  /** The daily check of each client company is on. */
  dailyCheck: boolean
  /** A check running now. */
  running: { done: number; total: number } | null
  lastRun: { finishedAt: string; checked: number; changes: number; problems: number; stoppedBecause: string | null } | null
  companies: number
  /** Companies not found at Companies House at their last check. */
  notFound: number
  stream: { on: boolean; key: boolean; connected: number; streams: number; problem: string | null }
}

export type RiskBand = 'high' | 'medium' | 'low' | 'clear'

/** One reason a client is on the risk list, with its points and where to deal with it. */
export interface RiskFactor {
  code: string
  label: string
  points: number
  target: NotificationTarget | null
}

export interface ClientRisk {
  client_id: number
  client_ref: string | null
  client_name: string
  person: string | null
  score: number
  band: RiskBand
  factors: RiskFactor[]
}

export interface RiskReport {
  rows: ClientRisk[]
  counts: Record<RiskBand, number>
  /** How many clients each kind of factor applies to. */
  factorCounts: Record<string, number>
  /** Paperwork missing for nearly every client (an AML check, the engagement letter, an authorisation): best put right once. */
  practiceGaps: Array<{ code: string; clients: number }>
  generatedAt: string
}

// ── Forecast, the security centre and the assistant (Level 4E) ───────────────

/** Whose work Forecast shows: everyone's, your own, nobody's yet, or one person's ("person:Sam Patel"). */
export type ForecastWhose = 'everyone' | 'mine' | 'nobody' | `person:${string}`

export interface ForecastQuery {
  /** Default everyone. Staff always see their own clients, so this is theirs to narrow no further. */
  whose?: ForecastWhose
  /** Months ahead, this month included: 3, 6 or 12. Default 12. */
  months?: number
}

/** A calendar month: "2026-11", and how it reads ("Nov 2026"). */
export interface ForecastMonth {
  key: string
  label: string
}

/** Deadlines, tasks and work in progress over the months ahead. Arrays follow Forecast.months. */
export interface ForecastWorkload {
  /** Open deadlines already past their due date. */
  overdue: number
  /** How late the oldest of them is, in days (0 when none). */
  oldestOverdueDays: number
  /** Deadlines falling due in each month. */
  byMonth: number[]
  /** The same, by kind of work: the most first. */
  byObligation: Array<{ obligation: ObligationType; label: string; overdue: number; byMonth: number[]; total: number }>
  /** The same, by person: the busiest first; person null is nobody yet (always last). */
  byPerson: Array<{ person: string | null; overdue: number; byMonth: number[]; total: number }>
  /** The month with the most deadlines; null when none fall due. */
  busiest: { key: string; label: string; count: number } | null
  /** Open tasks: overdue, due in each month, and with no due date. */
  tasks: { overdue: number; byMonth: number[]; undated: number }
  /** Open work in progress, by person: open jobs, late ones, and those due this month. */
  wip: Array<{ person: string | null; open: number; late: number; dueThisMonth: number }>
}

/** Fees the practice expects to bill, from the fees recorded on services and clients. */
export interface ForecastFees {
  /** Recurring fees a year. */
  annualPence: number
  /** Expected billing in each month, recurring and one-off. */
  byMonth: number[]
  /** One-off fees dated within the months shown (included in byMonth). */
  oneOffPence: number
  /** Live clients with a fee recorded (on a service, or an annual fee), and without one. */
  clientsWithFees: number
  clientsWithout: number
  /** Services with a fee but no regular frequency ("As needed", or none): not forecast. */
  unscheduledServices: number
  /** Fees spread evenly over the year: recurring fees with no next date, and clients' annual fees. */
  spreadEvenly: number
}

/** Money owed to the practice and coming in: the same figures as Billing. */
export interface ForecastCash {
  owedPence: number
  overduePence: number
  creditPence: number
  /** Still owed on invoices, by the month each falls due (overdue ones are in overduePence). */
  expectedByMonth: number[]
  /** Owed on invoices with no due date. */
  undatedPence: number
  /** Received in each of the months before this one and this one, oldest first. */
  received: Array<{ key: string; label: string; pence: number }>
  /** Invoices on record, of any status. */
  invoices: number
}

export interface Forecast {
  today: string
  /** Staff: their own clients. */
  scope: 'practice' | 'own'
  whose: ForecastWhose
  months: ForecastMonth[]
  workload: ForecastWorkload
  fees: ForecastFees
  cash: ForecastCash
  /** Whose work can be shown (partners and managers): people with work, and people who sign in. */
  people: string[]
  /** Gaps in the records that limit the forecast, each with what to do. */
  notes: Array<{ code: ForecastNoteCode; text: string }>
}

export type ForecastNoteCode = 'unassigned' | 'no_fees' | 'unscheduled_fees' | 'no_invoices'

/** One sign-in event, from the audit log. */
export interface SignInEvent {
  id: number
  /** SQLite UTC. */
  at: string
  kind: 'signed_in' | 'failed' | 'refused' | 'signed_out' | 'idle_sign_out' | 'password_changed' | 'password_reset' | 'unlocked' | 'joined' | 'first_partner' | 'password_check_failed'
  /** Whose account; null when the name typed matched nobody. */
  person: string | null
  /** For a refused sign-in: the name that was typed. */
  attempted: string | null
  /** Who did it, when that was someone else (a partner resetting a password). */
  by: string | null
  /** The event in words. */
  text: string
}

export interface SignInQuery {
  /** How far back: 1 to 400 days. Default 30. */
  days?: number
  /** Only failures (wrong passwords, unknown names). */
  failedOnly?: boolean
  /** One person's events (partners and managers). */
  person?: string
  /** Default 200, at most 1000. */
  limit?: number
}

/** One entry in the audit log, for the security centre. */
export interface AuditEntry {
  id: number
  /** SQLite UTC. */
  at: string
  /** Who did it; "system" is the app itself. */
  who: string | null
  action: string
  table: string | null
  kind: PulseKind
  recordId: string | null
  clientRef: string | null
  clientName: string | null
  /** The fields that changed, when the entry records before and after. */
  changed: string[]
  /** What was recorded before and after (JSON), shortened past 20,000 characters. */
  before: string | null
  after: string | null
}

export interface AuditQuery {
  /** First and last day, YYYY-MM-DD on this computer's calendar. */
  from?: string
  to?: string
  /** One person's actions; "system" for the app's own. */
  who?: string
  kind?: PulseKind
  /** Words in the action, the record or the values. */
  find?: string
  /** The next page: entries older than this one. */
  beforeId?: number
  /** Default 100, at most 500. */
  limit?: number
}

export interface AuditPage {
  entries: AuditEntry[]
  /** Pass as beforeId for the next page; null at the end. */
  nextBeforeId: number | null
  /** Everyone who appears in the log, for the "Who" choice. */
  people: string[]
}

/** The result of checking the audit log against its seals. */
export interface AuditCheck {
  /** intact: every seal matches. changed: entries changed or removed since sealed. unsealed: nothing sealed yet. */
  state: 'intact' | 'changed' | 'unsealed'
  checkedAt: string
  /** Entries in the log now. */
  entries: number
  seals: number
  /** The last entry the latest seal covers, and when it was sealed (SQLite UTC). */
  sealedThrough: number | null
  sealedAt: string | null
  /** The start of the latest seal's value ("a1b2 c3d4 e5f6 a7b8"), to keep somewhere else and compare later. */
  fingerprint: string | null
  /** Entries added since the latest seal; they are sealed within the hour. */
  unsealed: number
  /** The first sealed stretch that no longer matches, and how many of its entries are missing. */
  problem: { fromId: number; toId: number; sealedAt: string; missing: number } | null
}

/** The security centre at a glance. Sections staff don't see are null. */
export interface SecurityOverview {
  database: PulseHealth['database']
  licence: PulseHealth['licence']
  /** Partners and managers. */
  backups: PulseHealth['backups']
  /** The encryption key's recovery sheet: partners and managers see it; a partner saves or prints it. */
  recovery: RecoveryStatus | null
  /** Partners and managers. */
  vault: {
    setUp: boolean
    unlocked: boolean
    locksAt: string | null
    logins: number
    /** Flags to follow up, never errors: logins with no user ID, and with no password stored. */
    noUserId: number
    noPassword: number
    governmentSignIn: boolean
  } | null
  /** Partners and managers. */
  people: {
    total: number
    partners: number
    managers: number
    staff: number
    accessOff: number
    locked: number
    temporaryPasswords: number
    noPassword: number
    invites: number
  } | null
  signIns: { last30Days: number; failed30Days: number; lastFailedAt: string | null }
  /** Partners and managers. */
  audit: AuditCheck | null
  /** Minutes without use before the app signs out; 0 = never. */
  idleMinutes: number
  /** You: your last sign-in before this one, and failed attempts on your account in 30 days. */
  you: { lastSignIn: string | null; failed30Days: number }
}

/** Whether the assistant can run on this computer. */
export type AiState = 'ready' | 'no_model' | 'not_running' | 'not_installed'

export interface AiStatus {
  state: AiState
  /** The model chosen in Settings. */
  model: string
  /** The models downloaded to this computer. */
  models: string[]
  /** Ollama's version, when it is running. */
  version: string | null
  /** Where Ollama was found on this computer, when it isn't running. */
  installedAt: string | null
  platform: string
  /** What to do next, in order. */
  steps: string[]
  checkedAt: string
  /** A model downloading now, started from the app. */
  pulling: AiPullProgress | null
}

/** How a model download is going; null when none is running. */
export interface AiPullProgress {
  model: string
  status: string
  completed: number | null
  total: number | null
  done: boolean
  error: string | null
}

/** What the assistant is asked to summarise. */
export type AiSummaryRequest = { kind: 'forecast'; query?: ForecastQuery } | { kind: 'client'; clientRef: string }

export interface AiSummary {
  text: string
  model: string
  /** Exactly what the assistant was given, to check its answer against. */
  context: string
}

export type CHStreamEndpoint =
  | '/companies'
  | '/filings'
  | '/insolvency-cases'
  | '/charges'
  | '/officers'
  | '/persons-with-significant-control'
  | '/disqualified-officers'
  | '/company-exemptions'
  | '/persons-with-significant-control-statements'

export interface CHStreamStatus {
  endpoint: CHStreamEndpoint
  label: string
  status: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'stopped' | 'error'
  eventCount: number
  error?: string
}

// ── Practice registers (migration 0007) ─────────────────────────────────────
// Workflow-critical vocabularies are closed unions (code branches on them);
// descriptive ones are open (`string & {}`) because partners can extend them
// through lookup_values without a release.

export type ObligationType =
  | 'confirmation_statement'
  | 'annual_accounts'
  | 'ct600'
  | 'ct_payment'
  | 'vat_return'
  | 'self_assessment'
  | 'p11d'
  | 'ae_redeclaration'
  | 'payroll_rti'
  | 'cis_return'
  | 'other'

export const OBLIGATION_LABELS: Record<ObligationType, string> = {
  confirmation_statement: 'Confirmation statement',
  annual_accounts: 'Annual accounts',
  ct600: 'Corporation tax return (CT600)',
  ct_payment: 'Corporation tax payment',
  vat_return: 'VAT return',
  self_assessment: 'Self assessment',
  p11d: 'P11D',
  ae_redeclaration: 'Auto-enrolment re-declaration',
  payroll_rti: 'Payroll RTI',
  cis_return: 'CIS return',
  other: 'Other'
}

/**
 * A deadline's name as it reads inside a sentence: "the annual accounts", but
 * "the VAT return" and "the corporation tax return (CT600)" keep their capitals.
 */
export function obligationPhrase(o: ObligationType): string {
  const label = OBLIGATION_LABELS[o] ?? String(o)
  const first = label.split(/[\s-]/)[0]
  return first === first.toUpperCase() ? label : label.charAt(0).toLowerCase() + label.slice(1)
}

export type FilingStatus =
  | 'not_started'
  | 'information_requested'
  | 'records_received'
  | 'in_progress'
  | 'awaiting_approval'
  | 'filed'
  | 'not_applicable'
  | 'unknown'

export type DueDateBasis = 'rule' | 'source' | 'source_matches_rule' | 'source_differs_from_rule' | 'manual'
export type CompanyRegisterStatus =
  | 'active' | 'dissolved' | 'strike_off' | 'liquidation' | 'administration' | 'not_applicable' | 'unknown'
export type EngagementStatus = 'Active' | 'Prospect' | 'Dormant' | 'Review required' | 'Former client'
export type ContactType = 'primary' | 'director' | 'payroll' | 'bookkeeper' | 'accountant' | 'other' | (string & {})
export type IdvStatus = 'unknown' | 'code_held' | 'verified' | 'not_required'
export type IncomeSourceType =
  | 'self_employment' | 'property' | 'partnership' | 'employment' | 'company_director' | 'cis_subcontractor' | 'pension' | 'other'
export type FilingRoute = 'own_agent' | 'other_agent' | 'client_gateway' | 'software' | 'unknown'
export type RelationshipType =
  | 'director_of' | 'connected_to' | 'shareholder_of' | 'spouse_or_partner' | 'group_member' | (string & {})
export type IssueSeverity = 'high' | 'medium' | 'low'
export type IssueStatus = 'open' | 'in_progress' | 'resolved' | 'accepted_risk'
export type PayrollSchemeStatus = 'active' | 'ceased' | 'dormant' | 'not_started' | 'unknown'

export interface ClientContact {
  id: number
  client_ref: string
  contact_type: ContactType
  title: string | null
  name: string | null
  role: string | null
  phone: string | null
  email: string | null
  is_primary: number
  ch_personal_code: string | null
  idv_status: IdvStatus
  idv_verified_on: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface CompliancePeriod {
  id: number
  client_ref: string
  obligation: ObligationType
  period_key: string
  period_start: string | null
  period_end: string | null
  tax_year: string | null
  due_date: string | null
  due_date_basis: DueDateBasis | null
  rule_due_date: string | null
  filed_date: string | null
  status: FilingStatus
  assigned_to: string | null
  archived: number
  reference: string | null
  details_json: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

/** A contact added (with client_ref) or changed (with id) from the Client file. */
export interface ContactInput {
  id?: number
  client_ref?: string
  contact_type?: ContactType
  title?: string | null
  name?: string | null
  role?: string | null
  phone?: string | null
  email?: string | null
  is_primary?: boolean | number
  ch_personal_code?: string | null
  idv_status?: IdvStatus
  idv_verified_on?: string | null
  notes?: string | null
}

/** A deadline added by hand (with client_ref, obligation and due_date) or changed (with id). */
export interface PeriodInput {
  id?: number
  client_ref?: string
  obligation?: ObligationType
  period_start?: string | null
  period_end?: string | null
  /** "2025-26". */
  tax_year?: string | null
  due_date?: string | null
  status?: FilingStatus
  /** When it was filed (YYYY-MM-DD). A filed deadline without one is filed today. */
  filed_date?: string | null
  reference?: string | null
  /** Partners and managers. */
  assigned_to?: string | null
  notes?: string | null
}

/** Closing a deadline from the open-deadline list. */
export interface DeadlineCompletion {
  /** The deadline's key in the list: "p12" (a register period) or "c4-vat_return" (a client record date). */
  key: string
  outcome: 'filed' | 'not_applicable'
  /** When it was filed (YYYY-MM-DD); today when left out. */
  filedDate?: string | null
  /** HMRC's or Companies House's reference for the filing. */
  reference?: string | null
}

export interface PayrollSchemeYear {
  id: number
  scheme_id: number
  tax_year: string
  employees: number | null
  cis_subcontractors: number | null
  rti_status: string | null
  payroll_file: string | null
}

export interface PayrollScheme {
  id: number
  client_ref: string
  paye_reference: string
  accounts_office_ref: string | null
  pay_frequency: string | null
  scheme_status: PayrollSchemeStatus
  payroll_contact_id: number | null
  notes: string | null
  years: PayrollSchemeYear[]
}

export interface PensionScheme {
  id: number
  client_ref: string
  letter_code: string | null
  duties_start_date: string | null
  provider: string | null
  declaration_date: string | null
  declaration_status: string | null
  last_payment_date: string | null
  notes: string | null
}

export interface ClientIncomeSource {
  id: number
  client_ref: string
  source_type: IncomeSourceType
  detail: string
  raw_text: string | null
  active: number
}

export interface SaRegistration {
  id: number
  client_ref: string
  utr: string | null
  business_description: string | null
  filing_route: string | null
  first_year_on_file: string | null
  last_year_on_file: string | null
  register_status: string | null
  notes: string | null
  income_sources: ClientIncomeSource[]
}

export interface ClientRelationship {
  id: number
  from_client_ref: string
  to_client_ref: string
  relationship_type: RelationshipType
  basis: string | null
  /** Name of the client at the other end, resolved by the handler. */
  other_client_name: string | null
  direction: 'outgoing' | 'incoming'
}

export interface ClientAlias {
  id: number
  client_ref: string
  alias: string
  alias_type: string
}

// ── Changing the Client file's registers (Level 4F) ─────────────────────────

export const PAYROLL_STATUS_LABELS: Record<PayrollSchemeStatus, string> = {
  active: 'Running',
  not_started: 'Not started yet',
  dormant: 'Dormant',
  ceased: 'Closed',
  unknown: 'Not known'
}

export const INCOME_SOURCE_LABELS: Record<IncomeSourceType, string> = {
  self_employment: 'Self-employment',
  property: 'Property',
  partnership: 'Partnership',
  employment: 'Employment',
  company_director: 'Company director',
  cis_subcontractor: 'CIS subcontractor',
  pension: 'Pension',
  other: 'Other'
}

export const FILING_ROUTE_LABELS: Record<FilingRoute, string> = {
  own_agent: 'Our agent gateway',
  other_agent: 'Another agent',
  client_gateway: 'Client’s own gateway',
  software: 'Software filing',
  unknown: 'Not known'
}

export type AliasType = 'also_known_as' | 'trading_as' | 'former_name'

export const ALIAS_TYPE_LABELS: Record<AliasType, string> = {
  also_known_as: 'Also known as',
  trading_as: 'Trading as',
  former_name: 'Former name'
}

/** A PAYE scheme added (with client_ref) or changed (with id). */
export interface PayrollSchemeInput {
  id?: number
  client_ref?: string
  /** 123/AB45678. */
  paye_reference?: string
  /** 13 characters: 123PA00123456. */
  accounts_office_ref?: string | null
  pay_frequency?: string | null
  scheme_status?: PayrollSchemeStatus
  /** One of the same client's contacts. */
  payroll_contact_id?: number | null
  notes?: string | null
}

/** One tax year of a PAYE scheme, added (with scheme_id) or changed (with id). */
export interface PayrollYearInput {
  id?: number
  scheme_id?: number
  /** "2025-26". */
  tax_year?: string
  employees?: number | null
  cis_subcontractors?: number | null
  rti_status?: string | null
  payroll_file?: string | null
}

/** A workplace pension added (with client_ref) or changed (with id). */
export interface PensionSchemeInput {
  id?: number
  client_ref?: string
  /** The Pensions Regulator's letter code: 10 digits. */
  letter_code?: string | null
  duties_start_date?: string | null
  provider?: string | null
  declaration_date?: string | null
  declaration_status?: string | null
  last_payment_date?: string | null
  notes?: string | null
}

/**
 * Saving or removing a workplace pension, and what it did to the client's
 * re-declaration deadlines: added from the duties start date, archived when
 * that date changed or the pension went, restored when it changed back.
 */
export interface PensionSaveResult {
  /** null when the pension was removed. */
  scheme: PensionScheme | null
  deadlinesAdded: Array<{ id: number; due_date: string; status: FilingStatus }>
  deadlinesArchived: number
  deadlinesRestored: number
}

/** The client's Self Assessment registration, added (with client_ref) or changed (with id). */
export interface SaRegistrationInput {
  id?: number
  client_ref?: string
  utr?: string | null
  business_description?: string | null
  filing_route?: FilingRoute[] | null
  /** "2019-20". */
  first_year_on_file?: string | null
  last_year_on_file?: string | null
  register_status?: string | null
  notes?: string | null
}

/** One source of income, added (with client_ref) or changed (with id). */
export interface IncomeSourceInput {
  id?: number
  client_ref?: string
  source_type?: IncomeSourceType
  detail?: string | null
  active?: boolean
}

/** A link between two clients, added or changed from one of the two clients' files. */
export interface RelationshipInput {
  id?: number
  /** The client whose file it is done from: one end of the link. */
  client_ref: string
  other_client_ref?: string
  relationship_type?: RelationshipType
  /** outgoing: this client is <type> the other one ("director of"); incoming: the other one is <type> this client. */
  direction?: 'outgoing' | 'incoming'
  basis?: string | null
}

/** Another name for a client, added (with client_ref) or changed (with id). */
export interface AliasInput {
  id?: number
  client_ref?: string
  alias?: string
  alias_type?: AliasType
}

export interface DataIssue {
  id: number
  issue_key: string
  severity: IssueSeverity
  issue_type: string
  entity_table: string | null
  client_ref: string | null
  related_client_ref: string | null
  field: string | null
  description: string
  suggested_action: string | null
  status: IssueStatus
  source: string | null
  resolved_at: string | null
  resolved_by: string | null
  created_at: string
  updated_at: string
}

export interface LookupValue {
  id: number
  list_key: string
  value_key: string
  label: string
  sort_order: number
  is_system: number
  active: number
}

// ── Data import (adapter-based; see src/main/import) ────────────────────────

export interface ImportAdapterInfo {
  id: string
  label: string
  version: string
  extensions: string[]
}

/** Opaque handle to a file the user picked in the main-process dialog. */
export interface ImportFileToken {
  token: string
  fileName: string
  size: number
  adapterId: string | null
}

export interface ImportOptions {
  /** Ignored by the main process unless the database is keyed; see IMPORT_NOTES. */
  includeSensitive?: boolean
}

export interface ImportTableStats {
  insert: number
  update: number
  unchanged: number
  link: number
  conflicts: number
}

export interface ImportReport {
  adapter: { id: string; label: string; version: string }
  sourceSystem: string
  file: { name: string; sha256: string; size: number }
  generatedAt: string
  today: string
  rulesVersion: string
  fingerprint: string
  includeSensitive: boolean
  totals: ImportTableStats & { issues: number }
  tables: Record<string, ImportTableStats>
  clientMatching: { externalId: number; crn: number; utr: number; name: number; new: number }
  issues: {
    bySeverity: Record<IssueSeverity, number>
    byType: Array<{ type: string; severity: IssueSeverity; count: number; examples: string[] }>
  }
  dueDates: Array<{
    obligation: ObligationType
    rule: number
    sourceMatchesRule: number
    sourceDiffersFromRule: number
    sourceOnly: number
    none: number
  }>
  conflicts: Array<{ table: string; key: string; column: string; crm: string | null; source: string | null }>
  excluded: Array<{ what: string; count: number; reason: string }>
  insights: Array<{ title: string; detail: string; count: number }>
  warnings: string[]
}

export interface ImportPreview {
  token: string
  fingerprint: string
  report: ImportReport
  /** The same report rendered as Markdown, ready to save or show. */
  markdown: string
}

export interface ImportBatch {
  id: number
  batch_uid: string
  adapter_id: string
  adapter_version: string
  source_system: string
  file_name: string
  file_sha256: string
  status: 'committed' | 'rolled_back' | 'failed'
  stats_json: string
  committed_at: string
  committed_by: string | null
  rolled_back_at: string | null
  rolled_back_by: string | null
}

export interface ImportCommitResult {
  batchId: number
  batchUid: string
  totals: ImportTableStats
}

export interface ImportRollbackResult {
  batchId: number
  reverted: number
}


// ── Register queries (0007) ─────────────────────────────────────────────────

/** Compliance → Deadlines and Home: which open deadlines to list. */
export interface DeadlineQuery {
  /** Due within this many days from today. Default 90, at most 3650. */
  withinDays?: number
  /** Include deadlines already past. Default true. */
  includeOverdue?: boolean
  /** Whose: a person's name; null for nobody's; left out for everyone's. */
  person?: string | null
  obligation?: ObligationType
  /** One client's deadlines only (the Client file). */
  clientRef?: string
}

/**
 * One open deadline: from the register (an imported period, with its own status
 * and person), or from a due date on the client record when the register has
 * nothing open for it.
 */
export interface OpenDeadline {
  key: string
  source: 'register' | 'client'
  client_id: number
  client_ref: string | null
  client_name: string
  obligation: ObligationType
  period_end: string | null
  tax_year: string | null
  due_date: string
  /** Days from today; negative when overdue. */
  days: number
  /** The register's filing status; null for a date from the client record. */
  status: FilingStatus | null
  /** Whose it is: the deadline's own person, else the client's; null for nobody. */
  person: string | null
}

export interface DataIssueQuery {
  clientRef?: string
  /** 'unresolved' = open or in progress. Default: all statuses. */
  status?: IssueStatus | 'unresolved'
  severity?: IssueSeverity
  /** Default 500, capped at 5000. */
  limit?: number
}


// ── Onboarding gaps worklist ────────────────────────────────────────────────

export interface OnboardingGap {
  observationId: number
  field: string
  label: string
}

export interface OnboardingWorklistRow {
  clientId: number
  clientRef: string
  clientName: string
  category: string | null
  status: string | null
  assignedTo: string | null
  gaps: OnboardingGap[]
}

export interface OnboardingWorklist {
  rows: OnboardingWorklistRow[]
  /** How many clients are missing each requirement, most first. */
  byRequirement: Array<{ field: string; label: string; clients: number }>
  totals: { clients: number; gaps: number }
  /** When the gap records were last refreshed; null if never scanned. */
  scannedAt: string | null
}

// ── References, agent authorisations and the credential vault (migration 0011) ──
// Reference kinds, services and statuses are defined in src/shared/references.ts.

export interface PracticeIdentifier {
  id: number
  kind: string
  value: string
  issuer: string | null
  context: string | null
  issuedOn: string | null
  renewalDue: string | null
  /** Set when an advisory format check flagged the value at save time. */
  warning: string | null
  notes: string | null
  updatedAt: string
}

export interface PracticeIdentifierInput {
  id?: number
  kind: string
  value: string
  issuer?: string | null
  context?: string | null
  issuedOn?: string | null
  renewalDue?: string | null
  notes?: string | null
}

export interface PracticeIdentifierList {
  items: PracticeIdentifier[]
  canEdit: boolean
}

export interface ClientIdentifier {
  id: number
  clientRef: string
  kind: string
  value: string
  issuer: string | null
  context: string | null
  issuedOn: string | null
  validTo: string | null
  status: 'active' | 'closed'
  warning: string | null
  notes: string | null
  updatedAt: string
}

export interface ClientIdentifierInput {
  id?: number
  clientRef: string
  kind: string
  value: string
  issuer?: string | null
  context?: string | null
  issuedOn?: string | null
  validTo?: string | null
  status?: 'active' | 'closed'
  notes?: string | null
}

export type AuthorisationStatus = 'not_requested' | 'requested' | 'code_posted' | 'active' | 'expired' | 'removed'

export interface AgentAuthorisation {
  id: number
  clientRef: string
  service: string
  method: string | null
  status: AuthorisationStatus
  requestedOn: string | null
  authorisedOn: string | null
  expiresOn: string | null
  removedOn: string | null
  notes: string | null
  updatedBy: string | null
  updatedAt: string
  /** Requested or code posted, and past its expiry date. */
  overdue: boolean
  /** A postal authorisation code is stored (encrypted) for this authorisation. */
  hasCode: boolean
}

export interface AgentAuthorisationInput {
  clientRef: string
  service: string
  method?: string | null
  status: AuthorisationStatus
  requestedOn?: string | null
  authorisedOn?: string | null
  expiresOn?: string | null
  removedOn?: string | null
  notes?: string | null
}

export interface AuthorisationWaitingRow extends AgentAuthorisation {
  clientName: string
}

/** A reference kept on the client record or in the registers, shown read-only on the sheet. */
export interface CoreReference {
  key: string
  label: string
  value: string | null
  secret: boolean
  source: string
}

export interface GovernmentSignInSetting {
  /** A partner has switched on storing HMRC and GOV.UK sign-in details for this practice. */
  allowed: boolean
  changedBy: string | null
  changedAt: string | null
}

export interface VaultStatus {
  setUp: boolean
  unlocked: boolean
  /** ISO time the vault locks itself if not used. */
  locksAt: string | null
  canManage: boolean
  canSetUp: boolean
  /** Only a partner can change the government sign-in switch. */
  isPartner: boolean
  governmentSignIn: GovernmentSignInSetting
}

export type SecretField = 'password' | 'recovery_word' | 'backup_codes' | 'memorable_info' | 'pin' | 'other'

export interface VaultSecretInfo {
  id: number
  field: SecretField
  label: string
  revealCount: number
  lastRevealedAt: string | null
  lastRevealedBy: string | null
  updatedAt: string
}

export interface VaultEntry {
  id: number
  owner: 'client' | 'practice'
  clientRef: string | null
  /** HMRC and GOV.UK sign-in are 'government_sign_in'. */
  kind: 'government_sign_in' | 'other'
  platform: string
  loginId: string | null
  url: string | null
  notes: string | null
  secrets: VaultSecretInfo[]
  updatedAt: string
}

export interface VaultEntryInput {
  id?: number
  owner: 'client' | 'practice'
  clientRef?: string | null
  platform: string
  loginId?: string | null
  url?: string | null
  notes?: string | null
  /** Secrets to add or replace. Others already stored are kept. */
  secrets?: Array<{ field: SecretField; label?: string; value: string }>
}

export type ConsentMethod = 'signed_agreement' | 'in_person' | 'email' | 'other'

/** A client's permission for the practice to hold their sign-in details. */
export interface CredentialConsent {
  id: number
  clientRef: string
  givenOn: string
  method: ConsentMethod
  /** Where the signed authority is filed. */
  evidence: string | null
  /** What it covers. */
  scope: string | null
  notes: string | null
  recordedBy: string | null
  recordedAt: string
  withdrawnOn: string | null
  withdrawnBy: string | null
}

export interface CredentialConsentInput {
  clientRef: string
  givenOn: string
  method: ConsentMethod
  evidence?: string | null
  scope?: string | null
  notes?: string | null
}

/** What happens to one password row when the master workbook's passwords are loaded. */
export type WorkbookPasswordOutcome = 'load' | 'stored' | 'needs_permission' | 'switch_off' | 'unknown_client' | 'duplicate'

/** Flags on a login — shown in the software, never treated as errors. */
export type LoginFlag = 'no_user_id' | 'no_password'

export interface WorkbookPasswordRow {
  credId: string
  sheetRow: number
  clientRef: string | null
  clientName: string | null
  platform: string
  loginId: string | null
  government: boolean
  outcome: WorkbookPasswordOutcome
  /** A password with no user ID beside it, or a user ID with no password. */
  flags: LoginFlag[]
}

/** A preview never contains a password. */
export interface WorkbookPasswordPreview {
  fileName: string
  fingerprint: string
  /** Rows on the Credentials sheet with a user ID, a password, or both. */
  rowsRead: number
  /** Of those, the rows with a password. */
  passwordRows: number
  switchOn: boolean
  counts: Record<WorkbookPasswordOutcome, number>
  flagged: Record<LoginFlag, number>
  clientsNeedingPermission: Array<{ clientRef: string; clientName: string; logins: number }>
  rows: WorkbookPasswordRow[]
}

export interface WorkbookPasswordResult {
  /** Logins written to the vault (with or without a password). */
  loaded: number
  withPassword: number
  counts: Record<WorkbookPasswordOutcome, number>
}

// ── Data: every register, read through the data dictionary (src/shared/data-model.ts) ──

export type RegisterValue = string | number | null

export interface RegisterColumn {
  name: string
  label: string
  /** Masked values arrive as •••• plus the last two characters. Money arrives as whole pence. Hidden columns never arrive. */
  treatment: 'masked' | 'shown' | 'money'
  /** An older column whose data now lives in this register. */
  supersededBy: string | null
}

export interface RegisterTableInfo {
  table: string
  label: string
  grain: string
  description: string
  /** Rows the person can see. */
  rows: number
  clientLinked: boolean
}

export interface RegisterCatalogue {
  domains: Array<{ key: string; label: string; description: string; tables: RegisterTableInfo[] }>
}

export interface RegisterQuery {
  table: string
  clientRef?: string
  search?: string
  sort?: { column: string; direction: 'asc' | 'desc' }
  offset?: number
  limit?: number
}

export interface RegisterPage {
  table: string
  label: string
  grain: string
  description: string
  columns: RegisterColumn[]
  rows: RegisterValue[][]
  total: number
  offset: number
  limit: number
  /** The column holding the client code, when rows link straight to a client. */
  clientColumn: string | null
}

export interface ClientOverview {
  ref: string
  name: string
  category: string | null
  status: string | null
  companyStatus: string | null
  assignedTo: string | null
  activeServices: number
  contacts: number
  openDeadlines: number
  overdueDeadlines: number
  nextDueDate: string | null
  openIssues: number
  activeAuthorisations: number
  storedLogins: number
  otherReferences: number
}

/** Someone a client can be assigned to: an active person who signs in. */
export interface AssignableUser {
  id: number
  name: string
  role: UserRole
}

export interface ClientAssignmentInput {
  /** One client or many. */
  clientRefs: string[]
  /** The person to assign them to; null takes the clients off everyone's list. */
  userId: number | null
  /** Also move the clients' services that were with the previous person or with nobody. Default true. */
  moveServices?: boolean
  /** Also move the clients' open deadlines that were with the previous person or with nobody. Default true. */
  moveDeadlines?: boolean
  /** Also move the clients' open tasks and work in progress that were with the previous person or with nobody. Default true. */
  moveWork?: boolean
}

export interface ClientAssignmentResult {
  /** Clients whose assignment changed. */
  clients: number
  /** Clients already with that person. */
  unchanged: number
  services: number
  deadlines: number
  tasks: number
  wip: number
  assignedTo: string | null
}

export interface ClientFile {
  overview: ClientOverview
  /** The client record's filled-in fields. */
  record: Array<{ column: string; label: string; value: RegisterValue; supersededBy: string | null; treatment: RegisterColumn['treatment'] }>
  /** Every register holding rows for this client, by domain (first 25 rows of each). */
  sections: Array<{ domain: string; domainLabel: string; pages: RegisterPage[] }>
}

export interface BulkConsentResult {
  recorded: number
  alreadyOnRecord: number
}

export interface ClientReferenceSheet {
  client: { ref: string; name: string; category: string | null }
  core: CoreReference[]
  derived: Array<{ label: string; value: string; note: string }>
  identifiers: ClientIdentifier[]
  authorisations: AgentAuthorisation[]
  credentials: VaultEntry[]
  /** The client's live permission to hold sign-in details, if any. */
  consent: CredentialConsent | null
  consentHistory: CredentialConsent[]
  canEdit: boolean
  canReveal: boolean
}

export interface ReferenceMatch {
  clientRef: string
  clientName: string
  kind: string
  value: string
}

export interface OnboardingScanSummary {
  clients: number
  gaps: number
  removed: number
  ms: number
}

// ── System status ───────────────────────────────────────────────────────────

export interface SystemStatus {
  /**
   * encrypted — saved to disk under this installation's own key
   * dev-only — saved, but still on the development key (a key change failed; retried at next start)
   * locked — the database file could not be opened; nothing is saved this session
   * in-memory-fallback — the app data folder is not writable; nothing is saved this session
   */
  mode: 'encrypted' | 'dev-only' | 'locked' | 'in-memory-fallback'
  /** Full path of the database file. */
  path: string
  schema: number
  keySource: string | null
  /** Something to tell the user about this start, e.g. a damaged file set aside. */
  notice: string | null
  /** A restore applied at this start, or one that couldn't be. */
  restore: { restored: boolean; message: string } | null
}

// ── Licensing ───────────────────────────────────────────────────────────────

/** grace: the 3 days after a licence ends, with everything still working. */
export type LicenceState = 'trial' | 'licensed' | 'grace' | 'trial_expired' | 'expired'

export interface LicencePeriod {
  serial: string
  /** The firm the key names. */
  firm: string
  term: string
  issuedOn: string
  startsOn: string
  /** Last day covered, inclusive. */
  validUntil: string
  machineBound: boolean
}

export interface LicenceStatus {
  state: LicenceState
  /** Full access (trial or paid). When false the app is read-only. */
  active: boolean
  /** Last day of access, inclusive. */
  validUntil: string | null
  /** Days of access left, counting today. */
  daysRemaining: number
  /** True when 30 days or fewer remain — time to buy the next key. */
  remind: boolean
  trialStartedOn: string | null
  trialEndsOn: string | null
  /** A paid period that starts later (key issued with a future date). */
  pendingFrom: string | null
  /** Last day of the 3 days' grace after the licence ends, inclusive; null when no licence has been entered. */
  graceEndsOn: string | null
  /** The firm named in the licence key that applies now (or applied last); null during a trial with no key. */
  licensedTo: string | null
  periods: LicencePeriod[]
  machineCode: string
  /** The computer clock is behind a time this installation has already seen. */
  clockWarning: boolean
  /** Licence data was changed outside the app; the trial no longer applies. */
  stateTampered: boolean
  /** False when this build has no trusted signing key configured. */
  configured: boolean
  today: string
}

export type LicenceErrorCode =
  | 'format' | 'invalid' | 'not_configured' | 'untrusted_signer' | 'unsupported_version' | 'wrong_product'
  | 'revoked' | 'other_machine' | 'already_used' | 'serial_conflict' | 'storage'

export interface LicenceActivation {
  kind: 'term' | 'clock_reset'
  /** e.g. "12 months" */
  added: string
  previousValidUntil: string | null
  newValidUntil: string | null
  /** The firm the key names. */
  licensedTo: string | null
  status: LicenceStatus
}

// ── IPC BRIDGE (the one interface window.api conforms to) ───────────────────

/**
 * Every IPC channel exposed by `src/preload/index.ts` is listed here. If
 * you add a new handler, add the typed method here FIRST. The preload
 * uses `satisfies IElectronAPI` so drift becomes a compile error.
 */
/** What the app's menu asks the screens to do. */
export type MenuAction = 'about' | 'settings' | 'goto' | 'report-problem'

// ── Problem reports (for Bitopi's debug support) ────────────────────────────

/**
 * What a problem report is about: the app couldn't start, an error while it
 * ran, the window stopped working, or the person chose Report a problem.
 */
export type ProblemKind = 'launch' | 'error' | 'window' | 'request'

/** What the window knows about a problem, for the report. */
export interface ProblemInput {
  kind: ProblemKind
  /** One line: what went wrong. */
  summary?: string
  error?: { message: string; stack?: string; name?: string }
  /** Where it happened: a screen, or a part of the window. */
  where?: string
  /** What the person says they were doing. */
  note?: string
  /** The window: its size, scale and visual-effects level. */
  view?: { size?: string; scale?: number; effects?: string }
}

/** A likely cause, and what to try. */
export interface ProblemFinding {
  cause: string
  tryThis: string[]
}

/** A report made and saved on this computer, ready to send. */
export interface ProblemReport {
  /** "PR-20261025-165201-7F3A": quoted in the subject, and in any reply. */
  id: string
  subject: string
  /** The whole report, as it is sent. */
  text: string
  /** Where it is saved on this computer; null if it couldn't be saved. */
  file: string | null
  /** The likely causes, most likely first. */
  findings: ProblemFinding[]
  /** Where it goes. */
  to: string
  /**
   * How "Send" sends it: 'direct' by the practice's own email (SMTP, Microsoft
   * 365 or Resend) when one is set up and someone is signed in; otherwise the
   * mail app opens with it.
   */
  route: 'direct' | 'mail-app'
}

export interface ProblemSendResult {
  via: 'direct' | 'mail-app'
  /** The mail app couldn't take the whole report: it is on the clipboard, to paste in. */
  onClipboard: boolean
}

/** Something went wrong in the background (the main process), after the app opened. */
export interface ProblemNotice {
  summary: string
  error: { message: string; stack?: string; name?: string }
}

export interface IElectronAPI {
  // ── System ────────────────────────────────────────────────────────────────
  ping: () => Promise<{ ok: true; ts: number }>
  /** The app's menu (Help → Guides and help, Settings, Go to…). */
  menu: {
    onAction: (callback: (action: MenuAction) => void) => () => void
  }
  /** Database state for this session. (The old declared shape — db/auth/companiesHouse/ai — never matched the handler.) */
  getSystemStatus: () => Promise<IpcResult<SystemStatus>>
  getAppVersion: () => Promise<string>
  /** Product, version and the runtime it is built on, for the About screen. */
  getAbout: () => Promise<AboutInfo>
  reports: {
    /** The practice report's figures (staff: their own clients); null if they couldn't be read. */
    practice: () => Promise<PracticeReport | null>
    /** Saves the practice report as a PDF, with the licensed firm on every page. */
    exportPdf: () => Promise<{ success: true; saved: false } | { success: true; saved: true; path: string } | { success: false; error: string }>
  }

  // ── Auth (flat + nested) ──────────────────────────────────────────────────
  logout: () => Promise<{ success: boolean; error?: string }>
  devGetFirstUser: () => Promise<User | null>
  auth: {
    status: () => Promise<AuthStatus>
    /** Only while nobody can sign in. */
    createFirstPartner: (input: NewAccountInput) => Promise<AuthResult>
    login: (username: string, password: string) => Promise<AuthResult>
    logout: () => Promise<{ success: boolean; error?: string }>
    changePassword: (currentPassword: string, nextPassword: string) => Promise<{ success: boolean; error?: string }>
    acceptInvite: (code: string, input: NewAccountInput) => Promise<AuthResult>
    devGetFirstUser: () => Promise<User | null>
  }

  // ── First-run setup ──────────────────────────────────────────────────────
  setup: {
    /** Before anyone can sign in, or for a partner. */
    status: () => Promise<IpcResult<SetupStatus>>
    /** The firm's details: before anyone can sign in, or by a partner or manager. */
    saveFirm: (input: FirmDetailsInput) => Promise<IpcResult<SetupStatus>>
    /** A partner leaves a step for later ('skipped'), or marks the licence step seen ('done'). */
    mark: (step: SetupStepKey, state: 'done' | 'skipped') => Promise<IpcResult<SetupStatus>>
    /** A partner finishes setting up; steps not done are recorded as left for later. */
    finish: () => Promise<IpcResult<SetupStatus>>
    /** Prints the vault passphrase sheet (a partner; the passphrase is checked first and never kept). */
    printVaultSheet: (passphrase: string) => Promise<IpcResult<{ printed: true }>>
  }


  // ── People (Settings → People): partners change, managers see ────────────
  // Every change answers with the overview as it now stands, so the screen needs no second call.
  people: {
    overview: () => Promise<IpcResult<PeopleOverview>>
    /** A partner makes an invite code; it is shown once and works for 7 days. */
    invite: (input: InviteInput) => Promise<IpcResult<InviteCreated>>
    cancelInvite: (inviteId: number) => Promise<IpcResult<PeopleOverview>>
    setRole: (userId: number, role: UserRole) => Promise<IpcResult<PeopleOverview>>
    /** Turns someone's access off (they have left) or back on. */
    setAccess: (userId: number, active: boolean) => Promise<IpcResult<PeopleOverview>>
    /** Lifts the pause after too many wrong passwords. */
    unlock: (userId: number) => Promise<IpcResult<PeopleOverview>>
    /** A temporary password, shown once; they choose their own at the next sign-in. */
    resetPassword: (userId: number) => Promise<IpcResult<{ temporaryPassword: string }>>
    /** Only an account made by mistake: refused while anything is under their name. */
    remove: (userId: number) => Promise<IpcResult<PeopleOverview>>
    /** Minutes without use before the app signs out; 0 = never. */
    setIdleMinutes: (minutes: number) => Promise<IpcResult<PeopleOverview>>
  }

  // ── The session: signing out after a time without use ────────────────────
  session: {
    /** Someone used the app (sent at most every few seconds). */
    activity: () => void
    onIdleWarning: (callback: (warning: IdleWarning) => void) => () => void
    /** The app has signed the person out by itself. */
    onSignedOut: (callback: (notice: SignedOutNotice) => void) => () => void
  }

  // ── Recovery sheet for the encryption key (partners; password re-entered) ──
  recovery: {
    getStatus: () => Promise<RecoveryStatus>
    savePdf: (password: string) => Promise<{ success: boolean; path?: string; error?: string }>
    print: (password: string) => Promise<{ success: boolean; error?: string }>
  }

  // ── Clients ───────────────────────────────────────────────────────────────
  getClients: () => Promise<Client[]>
  /** One client by id or client code; null when there is none, or it isn't one of a member of staff's own. */
  getClient: (idOrRef: number | string) => Promise<Client | null>
  createClient: (data: Partial<Client>) => Promise<{ success: boolean; id?: number; error?: string }>
  updateClient: (id: number, data: Partial<Client>) => Promise<{ success: boolean; error?: string }>
  deleteClient: (id: number) => Promise<{ success: boolean; error?: string }>
  importClients: (data: Partial<Client>[]) => Promise<{ success: boolean; count?: number; skipped?: number; unassigned?: number; error?: string }>
  /** Active people a client can be assigned to. Partners and managers only (empty for staff). */
  getAssignableUsers: () => Promise<AssignableUser[]>
  /** Assigns one client or many, with their services and open deadlines. Partners and managers only. */
  assignClients: (input: ClientAssignmentInput) => Promise<IpcResult<ClientAssignmentResult>>

  // ── Client services / members ─────────────────────────────────────────────
  getClientServices: (clientRef: string) => Promise<ClientService[]>
  upsertClientService: (data: Partial<ClientService>) => Promise<{ success: boolean; error?: string }>
  deleteClientService: (id: number) => Promise<{ success: boolean; error?: string }>
  getPartnershipMembers: (clientRef: string) => Promise<PartnershipMember[]>
  savePartnershipMembers: (
    clientRef: string,
    members: Partial<PartnershipMember>[]
  ) => Promise<{ success: boolean; error?: string }>
  getTrustMembers: (clientRef: string) => Promise<TrustMember[]>
  saveTrustMembers: (
    clientRef: string,
    members: Partial<TrustMember>[]
  ) => Promise<{ success: boolean; error?: string }>

  // ── Companies House ───────────────────────────────────────────────────────
  searchCompanies: (
    query: string
  ) => Promise<{ success: boolean; items?: CHCompany[]; error?: string }>
  getCompanyProfile: (
    number: string
  ) => Promise<{ success: boolean; company?: CHCompanyDetail; error?: string }>
  syncClientFromCH: (
    clientId: number,
    companyNumber: string
  ) => Promise<{ success: boolean; error?: string }>

  // ── Tasks / HMRC / AML ────────────────────────────────────────────────────
  getTasks: () => Promise<Task[]>
  createTask: (data: Partial<Task>) => Promise<{ success: boolean; id?: number; error?: string }>
  updateTask: (id: number, data: Partial<Task>) => Promise<{ success: boolean; error?: string }>
  deleteTask: (id: number) => Promise<{ success: boolean; error?: string }>

  getHmrcSubmissions: (clientRef?: string) => Promise<HmrcSubmission[]>
  createHmrcSubmission: (
    data: Partial<HmrcSubmission>
  ) => Promise<{ success: boolean; id?: number; error?: string }>
  updateHmrcSubmission: (
    id: number,
    data: Partial<HmrcSubmission>
  ) => Promise<{ success: boolean; error?: string }>
  deleteHmrcSubmission: (id: number) => Promise<{ success: boolean; error?: string }>

  getAmlRecords: () => Promise<AmlRecord[]>
  upsertAmlRecord: (data: Partial<AmlRecord>) => Promise<{ success: boolean; error?: string }>

  // ── WIP ──────────────────────────────────────────────────────────────────
  getWipItems: (clientRef?: string) => Promise<WipItem[]>
  createWipItem: (data: Partial<WipItem>) => Promise<{ success: boolean; id?: number; error?: string }>
  updateWipItem: (
    id: number,
    data: Partial<WipItem>
  ) => Promise<{ success: boolean; error?: string }>
  deleteWipItem: (id: number) => Promise<{ success: boolean; error?: string }>

  // ── Interactions ──────────────────────────────────────────────────────────
  getInteractions: (clientRef?: string) => Promise<Interaction[]>
  createInteraction: (
    data: Partial<Interaction>
  ) => Promise<{ success: boolean; id?: number; error?: string }>
  updateInteraction: (
    id: number,
    data: Partial<Interaction>
  ) => Promise<{ success: boolean; error?: string }>
  deleteInteraction: (id: number) => Promise<{ success: boolean; error?: string }>

  // ── Payments + AR ─────────────────────────────────────────────────────────
  getPayments: (params?: { clientRef?: string }) => Promise<Payment[]>
  createPayment: (
    data: Partial<Payment>
  ) => Promise<{ success: boolean; id?: number; error?: string }>
  updatePayment: (
    id: number,
    data: Partial<Payment>
  ) => Promise<{ success: boolean; error?: string }>
  deletePayment: (id: number) => Promise<{ success: boolean; error?: string }>
  getClientAR: (clientRef: string) => Promise<ClientAR | null>
  getAllClientAR: () => Promise<ClientAR[]>
  getARSummary: () => Promise<ARSummary>
  getPaymentReceipts: (clientRef: string) => Promise<PaymentReceipt[]>
  addPaymentReceipt: (
    data: Partial<PaymentReceipt>
  ) => Promise<{ success: boolean; id?: number; error?: string }>
  deletePaymentReceipt: (id: number) => Promise<{ success: boolean; error?: string }>

  // ── Dashboard ─────────────────────────────────────────────────────────────
  getDashboardStats: () => Promise<DashboardStats>

  // ── Open deadlines (Compliance → Deadlines) ──────────────────────────────
  deadlines: {
    list: (query?: DeadlineQuery) => Promise<IpcResult<OpenDeadline[]>>
    /** Marks a deadline from the list filed, or not needed. Staff: their own clients'. */
    complete: (input: DeadlineCompletion) => Promise<IpcResult<null>>
  }

  // ── Settings & firm ───────────────────────────────────────────────────────
  getApiSettings: () => Promise<ApiSettings>
  saveApiSettings: (data: Partial<ApiSettings>) => Promise<{ success: boolean; error?: string }>
  getFirmData: () => Promise<FirmData | null>
  saveFirmData: (data: Partial<FirmData>) => Promise<{ success: boolean; error?: string }>
  testApiConnection: () => Promise<{ success: boolean; message?: string }>
  testHmrcConnection: () => Promise<{ success: boolean; message?: string }>
  testTwilioConnection: () => Promise<{ success: boolean; message?: string }>
  seedSampleData: () => Promise<{ success: boolean; count?: number; error?: string }>

  // ── Documents ─────────────────────────────────────────────────────────────
  getDocuments: (clientRef: string) => Promise<AppDocument[]>
  uploadDocument: (
    clientRef: string,
    filePath: string,
    filename: string,
    category: string
  ) => Promise<{ success: boolean; doc?: AppDocument; error?: string }>
  deleteDocument: (id: number) => Promise<{ success: boolean; error?: string }>
  /** Opens a stored document by its id; programs and scripts are shown in their folder instead of being run. */
  openDocument: (id: number) => Promise<{ success: boolean; shownInFolder?: boolean; error?: string }>
  /** The path on this PC of a file the person picked or dropped (Electron no longer puts it on File). */
  pathForFile: (file: File) => string

  // ── Activity timeline ─────────────────────────────────────────────────────
  getActivityTimeline: (clientRef: string) => Promise<TimelineEvent[]>

  // ── Email templates ───────────────────────────────────────────────────────
  listEmailTemplates: (clientRef?: string) => Promise<EmailTemplate[]>
  upsertEmailTemplate: (
    data: Partial<EmailTemplate> & {
      template_key: string
      label: string
      subject: string
      body: string
    }
  ) => Promise<{ success: boolean; id?: number; error?: string }>
  deleteEmailTemplate: (id: number) => Promise<{ success: boolean; error?: string }>
  resetEmailTemplateDefault: (templateKey: string) => Promise<{ success: boolean; error?: string }>
  aiGenerateEmail: (params: {
    templateKey: string
    clientData: Record<string, string | number | null>
    instruction?: string
  }) => Promise<{ success: boolean; subject?: string; body?: string; error?: string }>
  templates: {
    /** The practice's templates, with the client's own versions when a client is given. */
    list: (clientRef?: string) => Promise<EmailTemplate[]>
    /** The client's own version of a template if it has one, otherwise the practice's. */
    get: (templateKey: string, clientRef?: string) => Promise<EmailTemplate | null>
  }

  // ── AI chat (Ollama) ──────────────────────────────────────────────────────
  aiChat: (params: {
    sessionId: string
    message: string
    clientRef?: string
    history: Array<{ role: 'user' | 'assistant'; content: string }>
  }) => Promise<{
    success: boolean
    response?: string
    toolCalls?: Array<{ tool: string; args: Record<string, unknown>; result: unknown }>
    error?: string
  }>
  aiGetHistory: (sessionId: string) => Promise<AiMessage[]>
  aiListSessions: () => Promise<AiSession[]>
  aiDeleteSession: (sessionId: string) => Promise<{ success: boolean; error?: string }>
  getOllamaModels: () => Promise<{ success: boolean; models?: string[]; error?: string }>

  // ── The assistant on this computer ───────────────────────────────────────
  ai: {
    /** Whether it can run here (Ollama installed and running, the model downloaded), and what to do next if not. */
    status: () => Promise<IpcResult<AiStatus>>
    /** Partners and managers: downloads a model (the one chosen in Settings when none is given). Progress comes on onPullProgress. */
    pullModel: (model?: string) => Promise<IpcResult<{ started: boolean; model: string }>>
    cancelPull: () => Promise<IpcResult<{ cancelled: string | null }>>
    onPullProgress: (callback: (progress: AiPullProgress) => void) => () => void
    /** A short briefing on the forecast or one client's file, with exactly what the assistant was given. */
    summarise: (request: AiSummaryRequest) => Promise<IpcResult<AiSummary>>
  }

  // ── Email ─────────────────────────────────────────────────────────────────
  email: {
    /** How "Send" behaves now: the mail app, or sending from the app. */
    status: () => Promise<EmailStatus>
    /** Sends (or opens in the mail app) and records it in the client's message log. */
    send: (input: EmailSendInput) => Promise<EmailSendResult>
    getSettings: () => Promise<Result<{ settings: EmailSettings }>>
    saveSettings: (input: EmailSettingsInput) => Promise<Result<{ settings: EmailSettings }>>
    sendTest: (to: string) => Promise<Result<{ to: string; via: EmailMethod; status: 'sent' | 'opened' }>>
    /** Opens the Microsoft sign-in in the browser; resolves when it's finished. */
    microsoftSignIn: () => Promise<Result<{ account: string }>>
    microsoftSignOut: () => Promise<Result<object>>
  }

  // ── Messages sent (Communications) ─────────────────────────────────────────
  logCommunication: (
    data: Partial<CommunicationLog>
  ) => Promise<{ success: boolean; id?: number; error?: string }>
  getCommunicationLog: (clientRef?: string) => Promise<CommunicationLog[]>
  deleteCommunicationLog: (id: number) => Promise<{ success: boolean; error?: string }>
  comms: {
    /**
     * The template that fits this client now, and why — an overdue filing, fees
     * overdue, a deadline due soon, information still missing — or null when
     * nothing stands out.
     */
    suggestTemplate: (clientRef: string) => Promise<IpcResult<TemplateSuggestion | null>>
  }

  // ── Onboarding observations ──────────────────────────────────────────────
  getOnboardingObservations: (clientRef: string) => Promise<OnboardingObservation[]>
  /** Every live client still missing something (staff: their own clients). */
  getOnboardingWorklist: () => Promise<OnboardingWorklist>
  /** Re-scans every client. Partners and managers only. */
  scanAllOnboardingGaps: () => Promise<IpcResult<OnboardingScanSummary>>
  scanOnboardingGaps: (
    clientRef: string
  ) => Promise<{ success: boolean; created: number; error?: string }>
  updateObservation: (
    id: number,
    status: string,
    notes?: string
  ) => Promise<{ success: boolean; error?: string }>

  // ── Backups ───────────────────────────────────────────────────────────────
  backups: {
    status: () => Promise<Result<{ status: BackupStatus }>>
    list: () => Promise<BackupRecord[]>
    create: (notes?: string) => Promise<Result<{ id: number; filename: string; folder: string; documents: number; newDocuments: number; fellBack: string | null }>>
    /** A full trial restore that changes nothing. */
    test: (backupId: number) => Promise<Result<{ result: BackupTestResult }>>
    remove: (backupId: number) => Promise<Result<object>>
    saveSettings: (settings: Partial<BackupSettings>) => Promise<Result<{ settings: BackupSettings }>>
    chooseFolder: () => Promise<Result<{ folder: string | null }>>
    /** Asks for a folder, then copies the backup and its documents there. */
    copy: (backupId: number) => Promise<Result<{ copied: { folder: string; filename: string; documentsCopied: number; documentsAlreadyThere: number } | null }>>
    openFolder: () => Promise<Result<object>>
    /** Partners: restores a backup in the list; the app restarts. */
    restore: (backupId: number, password: string, recoveryKey?: string) => Promise<Result<{ restarting: true; documents: number }>>
    /** Partners, or anyone while setting up a new installation: pick a backup file anywhere. */
    chooseFile: () => Promise<Result<{ token: string | null; summary: BackupFileSummary | null }>>
    restoreFile: (token: string, input: { password?: string; recoveryKey?: string }) => Promise<Result<{ restarting: true; documents: number }>>
    /** When the database can't be opened: the key from the recovery sheet; the app restarts. */
    unlock: (recoveryKey: string) => Promise<Result<{ restarting: true }>>
    onActivity: (callback: (activity: BackupActivity | null) => void) => () => void
    onChanged: (callback: () => void) => () => void
  }

  // ── Crash reporting ───────────────────────────────────────────────────────
  /** Saves an error on this computer only (the crash-reports folder); problem reports quote the newest. */
  sendCrashReport: (report: {
    message: string
    stack?: string
    includeSystemInfo: boolean
    appVersion?: string
  }) => Promise<void>

  /** Problem reports for Bitopi's debug support. Nothing is sent until the person chooses to. */
  problem: {
    /** Makes the report and saves it on this computer. Works signed out too. */
    make: (input: ProblemInput) => Promise<IpcResult<ProblemReport>>
    /** Sends it by its route; `via: 'mail-app'` opens the mail app whatever the route. */
    send: (id: string, via?: 'mail-app') => Promise<IpcResult<ProblemSendResult>>
    copy: (id: string) => Promise<IpcResult<null>>
    showFile: (id: string) => Promise<IpcResult<null>>
    onOccurred: (callback: (notice: ProblemNotice) => void) => () => void
  }

  // ── Companies House streaming (SSE) ──────────────────────────────────────
  getStreamStatus: () => Promise<CHStreamStatus[]>
  /** Partners and managers: which Companies House streams to follow; saved at once, and the stream restarts. */
  setStreamEndpoints: (endpoints: CHStreamEndpoint[]) => Promise<{ success: boolean; error?: string }>
  onCHStreamStatus: (callback: (status: CHStreamStatus[]) => void) => () => void

  // ── Notifications: each person's own (deadlines, Companies House, follow-ups, tasks, backups, licence) ──
  notifications: {
    list: (query?: NotificationQuery) => Promise<IpcResult<AppNotification[]>>
    count: () => Promise<IpcResult<NotificationCounts>>
    /** Brings them up to date now, rather than at the next five-minute check. */
    refresh: () => Promise<IpcResult<NotificationsChanged>>
    /** Some by id, or every open one. */
    done: (ids: number[] | 'all') => Promise<IpcResult<{ done: number }>>
    reopen: (id: number) => Promise<IpcResult<null>>
    /** Counts changed, with any notifications just made (for toasts). */
    onChanged: (callback: (changed: NotificationsChanged) => void) => () => void
    /** A desktop notification was clicked. */
    onOpen: (callback: () => void) => () => void
  }

  // ── Activity (Pulse) ──────────────────────────────────────────────────────
  pulse: {
    today: (query?: PulseDayQuery) => Promise<IpcResult<PulseDay>>
    health: () => Promise<IpcResult<PulseHealth>>
    changes: (query?: ChChangeQuery) => Promise<IpcResult<ChChange[]>>
    /** Partners and managers: check every client company at Companies House now. */
    syncCompaniesHouse: () => Promise<IpcResult<{ started: boolean; total: number; reason: string | null }>>
    /** A change found at Companies House, for a client the person may see (the daily check or the stream). */
    onCompaniesHouseChange: (callback: (change: ChChange) => void) => () => void
    /** How far the Companies House check has got; null when it finishes. */
    onCompaniesHouseProgress: (callback: (progress: { done: number; total: number } | null) => void) => () => void
  }

  // ── Risk (Sentinel) ───────────────────────────────────────────────────────
  sentinel: {
    report: () => Promise<IpcResult<RiskReport>>
  }

  // ── Forecast (Oracle) ─────────────────────────────────────────────────────
  forecast: {
    /** Deadlines and workload by month and person, expected fees, and the cash view. Staff: their own clients. */
    get: (query?: ForecastQuery) => Promise<IpcResult<Forecast>>
  }

  // ── The security centre (Fortress) ────────────────────────────────────────
  security: {
    overview: () => Promise<IpcResult<SecurityOverview>>
    /** Staff: their own account's sign-ins. */
    signIns: (query?: SignInQuery) => Promise<IpcResult<SignInEvent[]>>
    /** Partners and managers: a page of the audit log, newest first. */
    audit: (query?: AuditQuery) => Promise<IpcResult<AuditPage>>
    /** Partners and managers: seals new entries, then checks every seal from the first entry. */
    checkAudit: () => Promise<IpcResult<AuditCheck>>
    /** Partners and managers: asks where to save, then writes the entries the filters choose as CSV. */
    exportAudit: (query?: AuditQuery) => Promise<IpcResult<{ saved: boolean; path: string | null; entries: number }>>
  }

  // ── Data import (adapter-based; see IMPORT_NOTES.md) ─────────────────────
  // IpcResult methods: call through safeInvoke with a long timeout — a full
  // workbook preview takes several seconds.
  import: {
    listAdapters: () => Promise<ImportAdapterInfo[]>
    /** Opens the native file dialog. null = cancelled. The path never reaches the renderer. */
    chooseFile: () => Promise<IpcResult<ImportFileToken | null>>
    /** Dry run. Never writes. */
    preview: (token: string, options?: ImportOptions) => Promise<IpcResult<ImportPreview>>
    /** Writes exactly the previewed plan, or fails if anything changed since. Partner only. */
    commit: (token: string, fingerprint: string) => Promise<IpcResult<ImportCommitResult>>
    listBatches: () => Promise<IpcResult<ImportBatch[]>>
    /** Most recent committed batch only; refused if its rows were edited since. Partner only. */
    rollback: (batchId: number) => Promise<IpcResult<ImportRollbackResult>>
  }

  // ── Practice registers (migration 0007) ──────────────────────────────────
  registers: {
    /** The client's contacts, primary first. Staff: their own clients'. */
    getContacts: (clientRef: string) => Promise<IpcResult<ClientContact[]>>
    /** Adds a contact (with client_ref) or changes one (with id). */
    saveContact: (input: ContactInput) => Promise<IpcResult<ClientContact>>
    deleteContact: (id: number) => Promise<IpcResult<null>>
    /** The client's deadlines, open ones first. */
    getPeriods: (clientRef: string, includeArchived?: boolean) => Promise<IpcResult<CompliancePeriod[]>>
    /** Adds a deadline (with client_ref, obligation and due_date) or changes one (with id). */
    savePeriod: (input: PeriodInput) => Promise<IpcResult<CompliancePeriod>>
    getPayrollSchemes: (clientRef: string) => Promise<IpcResult<PayrollScheme[]>>
    getPensionSchemes: (clientRef: string) => Promise<IpcResult<PensionScheme[]>>
    getSaRegistration: (clientRef: string) => Promise<IpcResult<SaRegistration | null>>
    /** What the client earns from, current ones first; kept with or without a registration. */
    getIncomeSources: (clientRef: string) => Promise<IpcResult<ClientIncomeSource[]>>
    getRelationships: (clientRef: string) => Promise<IpcResult<ClientRelationship[]>>
    getAliases: (clientRef: string) => Promise<IpcResult<ClientAlias[]>>
    /** Adds a PAYE scheme (with client_ref) or changes one (with id). Fills the client record's PAYE reference when it has none. */
    savePayrollScheme: (input: PayrollSchemeInput) => Promise<IpcResult<PayrollScheme>>
    /** Removes a PAYE scheme and its years. */
    deletePayrollScheme: (id: number) => Promise<IpcResult<null>>
    savePayrollYear: (input: PayrollYearInput) => Promise<IpcResult<PayrollSchemeYear>>
    deletePayrollYear: (id: number) => Promise<IpcResult<null>>
    /** Adds or changes a workplace pension; its duties start date sets the re-declaration deadlines. */
    savePensionScheme: (input: PensionSchemeInput) => Promise<IpcResult<PensionSaveResult>>
    deletePensionScheme: (id: number) => Promise<IpcResult<PensionSaveResult>>
    /** Adds or changes the client's Self Assessment registration. Fills the client record's UTR when it has none. */
    saveSaRegistration: (input: SaRegistrationInput) => Promise<IpcResult<SaRegistration>>
    deleteSaRegistration: (id: number) => Promise<IpcResult<null>>
    saveIncomeSource: (input: IncomeSourceInput) => Promise<IpcResult<ClientIncomeSource>>
    deleteIncomeSource: (id: number) => Promise<IpcResult<null>>
    /** Links two clients; both must be ones the person may work on. */
    saveRelationship: (input: RelationshipInput) => Promise<IpcResult<ClientRelationship>>
    /** `clientRef` is the client whose file it is removed from. */
    deleteRelationship: (id: number, clientRef: string) => Promise<IpcResult<null>>
    saveAlias: (input: AliasInput) => Promise<IpcResult<ClientAlias>>
    deleteAlias: (id: number) => Promise<IpcResult<null>>
    /** Issues found in the data, open ones first. Staff: their own clients'. */
    listIssues: (query?: DataIssueQuery) => Promise<IpcResult<DataIssue[]>>
    /** Staff move their own clients' issues along; accepting a risk is for partners and managers. */
    updateIssueStatus: (id: number, status: IssueStatus) => Promise<IpcResult<DataIssue>>
    getLookups: (listKey: string) => Promise<IpcResult<LookupValue[]>>
  }

  // ── Licensing ────────────────────────────────────────────────────────────
  licence: {
    getStatus: () => Promise<LicenceStatus>
    /** Applies a licence key. Extends from the current end date when paid early. */
    activate: (key: string) => Promise<IpcResult<LicenceActivation>>
    getMachineCode: () => Promise<string>
    onChanged: (callback: (status: LicenceStatus) => void) => () => void
    /** Fired at most once a day while 30 days or fewer remain. */
    onReminder: (callback: (status: LicenceStatus) => void) => () => void
  }

  // ── References and agent authorisations (migration 0011) ─────────────────
  references: {
    listPractice: () => Promise<PracticeIdentifierList>
    /** Partners and managers. */
    savePractice: (input: PracticeIdentifierInput) => Promise<IpcResult<PracticeIdentifier>>
    deletePractice: (id: number) => Promise<IpcResult<null>>
    /** Staff: their own clients only. */
    getClientSheet: (clientRef: string) => Promise<IpcResult<ClientReferenceSheet>>
    saveClientIdentifier: (input: ClientIdentifierInput) => Promise<IpcResult<ClientIdentifier>>
    deleteClientIdentifier: (id: number) => Promise<IpcResult<null>>
    saveAuthorisation: (input: AgentAuthorisationInput) => Promise<IpcResult<AgentAuthorisation>>
    /** Requests and posted codes still waiting on clients. */
    listWaitingAuthorisations: () => Promise<AuthorisationWaitingRow[]>
    /** Whose reference is this? Searches core columns and every client reference. */
    find: (query: string) => Promise<ReferenceMatch[]>
  }

  // ── Data: every register, read-only ──────────────────────────────────────
  data: {
    getCatalogue: () => Promise<RegisterCatalogue>
    getRows: (query: RegisterQuery) => Promise<IpcResult<RegisterPage>>
    /** Staff: their own clients only. */
    getClientFile: (clientRef: string) => Promise<IpcResult<ClientFile>>
  }

  // ── Credential vault ─────────────────────────────────────────────────────
  vault: {
    getStatus: () => Promise<VaultStatus>
    /** Partner only, once. */
    setUp: (passphrase: string) => Promise<IpcResult<VaultStatus>>
    unlock: (passphrase: string) => Promise<IpcResult<VaultStatus>>
    lock: () => Promise<VaultStatus>
    /** Partner only: every stored secret and code is sealed again under the new passphrase, or nothing changes. */
    changePassphrase: (current: string, next: string) => Promise<IpcResult<VaultStatus & { resealed: number }>>
    /** Partner only: allow storing HMRC and GOV.UK sign-in details for this practice. */
    setGovernmentSignIn: (allowed: boolean) => Promise<IpcResult<VaultStatus>>
    list: (scope: { clientRef?: string; practice?: boolean }) => Promise<IpcResult<VaultEntry[]>>
    save: (input: VaultEntryInput) => Promise<IpcResult<VaultEntry>>
    /** Partners and managers, vault unlocked. Logged; a client's government sign-in also logs whether the client was present. */
    reveal: (secretId: number, options?: { clientPresent?: boolean }) => Promise<IpcResult<{ secret: string }>>
    removeSecret: (secretId: number) => Promise<IpcResult<null>>
    remove: (entryId: number) => Promise<IpcResult<null>>
    recordConsent: (input: CredentialConsentInput) => Promise<IpcResult<CredentialConsent>>
    /** Ends the permission and deletes the client's stored HMRC and GOV.UK sign-ins. Works while locked. */
    withdrawConsent: (clientRef: string) => Promise<IpcResult<{ removedEntries: number }>>
    /** null clears the stored code. */
    setAuthorisationCode: (authorisationId: number, code: string | null) => Promise<IpcResult<{ hasCode: boolean }>>
    revealAuthorisationCode: (authorisationId: number) => Promise<IpcResult<{ code: string }>>
    /** Partner only: the same permission for several clients (each gets its own record). */
    recordConsents: (clientRefs: string[], details: Omit<CredentialConsentInput, 'clientRef'>) => Promise<IpcResult<BulkConsentResult>>
    /** Reads the Credentials sheet of a workbook chosen with import.chooseFile. Partners and managers. */
    previewWorkbookPasswords: (token: string) => Promise<IpcResult<WorkbookPasswordPreview>>
    /** Loads exactly what the preview with this fingerprint showed. Needs the vault unlocked. */
    importWorkbookPasswords: (token: string, fingerprint: string) => Promise<IpcResult<WorkbookPasswordResult>>
  }

}
