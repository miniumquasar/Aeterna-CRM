/**
 * The HMRC integration's channels. Owned by the integrations domain
 * (docs/DOMAINS.md) and spread into the integrations contract
 * (`./integrations.ts`), so `src/shared/ipc/contract.ts` and the preload never
 * change for it (07 §26.1, Contract).
 *
 * The `hmrc.*` area is compliance's submission log (`hmrc.list`, `hmrc.get`,
 * `hmrc.save`, `hmrc.delete` in `./compliance.ts`) and stays there. The
 * integration's areas are `hmrcConnection.*`, `hmrcAgent.*`, `hmrcVat.*`,
 * `hmrcItsa.*`, `hmrcPay.*`, `hmrcApiLog.*`, `hmrcSync.*` and
 * `hmrcSandbox.*`; each channel is declared here, handled in
 * `src/main/ipc/hmrc.ts` and classified in the access matrix in one task
 * (07 §33).
 *
 * `hmrcConnection.*` (P8.14; 07 §26.2, §30.1, §30.7, OD-36, OD-37): Settings →
 * HMRC's settings, its connections and its Diagnostics. Viewing is for
 * managers and partners; connecting, disconnecting, the credentials and the
 * environment are a partner's, with the password entered again in the last
 * few minutes. No result carries a token, the client secret (only, in a
 * development build, its last four characters) or a raw HMRC body. While the
 * practice is read-only, Disconnect alone stays open (P8.14a; OD-37,
 * 01_PRD.md §6.3): every other HMRC write is refused.
 *
 * `hmrcApiLog.*` (P8.16b; 07 §26.3, §30.1, §30.7): the API log, one row per
 * HTTP attempt to HMRC, read a page at a time and exported as CSV, by
 * managers and partners. An entry carries what the log keeps (the path
 * template, never a filled-in path) and never a token, a body, a VRN or a
 * NINO. The export is a write, recorded in the audit log like
 * `audit.exportCsv`, and like it stays open while the practice is read-only
 * (P8.16c; OD-37, 01_PRD.md §6.3).
 *
 * `hmrcSandbox.*` (P8.18a; 07 §26.5, §29.10, §30.7): the sandbox tools.
 * They exist only in a development build (an unpackaged one, the
 * `dev.firstUser` pattern): a packaged build answers every one as if it
 * weren't there. They work only while Settings → HMRC is on the sandbox, and
 * only for partners. They make Create Test User's dummy agents,
 * organisations and individuals (whose sandbox sign-in, a dummy user ID and
 * password, is shown so the person can sign in to the sandbox as that user;
 * it is never stored), accept or reject an authorisation request as the
 * client would through Agent Authorisation Test Support, and pick the
 * `Gov-Test-Scenario` the next VAT obligations read sends (§29.9's
 * scenarios). The scenario is held in memory only and is forgotten when the
 * app closes.
 */
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { CivilDate } from '../domain/dates'
import type { PersonRef } from './clients'

// ── Vocabulary ───────────────────────────────────────────────────────────────

/** HMRC's two environments, kept apart (07 §26.5). */
export type HmrcEnvironmentName = 'sandbox' | 'production'
export const HMRC_ENVIRONMENT_NAMES: readonly HmrcEnvironmentName[] = ['sandbox', 'production']

/** A connection's state: *Connected*, *Needs reconnecting* or disconnected here (07 §30.1). */
export type HmrcConnectionState = 'connected' | 'needs_reconnect' | 'disconnected'

/** An agent reference number: a capital letter, `ARN` and seven digits (05_Schema.md, `hmrc_connections.arn`). */
export const HMRC_ARN = /^[A-Z]ARN[0-9]{7}$/

/** The connect screen's notice, above **Connect to HMRC** / **Reconnect** (07 §25.4, held verbatim). */
export const HMRC_CONNECT_NOTICE =
  'Sign in with your agent services account user ID, not an old Government Gateway agent ID. HMRC asks you to use your agent services account to authorise software.'

// ── Settings ─────────────────────────────────────────────────────────────────

/** One environment's application credentials as a screen may see them: never the secret itself. */
export interface HmrcCredentialsInfo {
  clientId: string | null
  /** Whether a secret is saved; `hint` is "…" and its last four characters, in a development build only. */
  clientSecret: { set: boolean; hint: string | null }
}

export interface HmrcSettingsInfo {
  environment: HmrcEnvironmentName
  sandbox: HmrcCredentialsInfo
  production: HmrcCredentialsInfo
  /** A partner may change the settings (with the password entered again). */
  canChange: boolean
  /** An unpackaged build: the credentials can be replaced here and the secret's last four characters are shown. */
  development: boolean
}

/** What a partner changes: left out is kept; null or '' clears a credential. */
export interface HmrcSettingsInput {
  environment?: HmrcEnvironmentName
  sandboxClientId?: string | null
  sandboxClientSecret?: string | null
  productionClientId?: string | null
  productionClientSecret?: string | null
}

// ── Connections ──────────────────────────────────────────────────────────────

/** One agent services account's connection, as Settings → HMRC shows it: never its tokens. */
export interface HmrcConnectionInfo {
  id: number
  environment: HmrcEnvironmentName
  /** The agent reference number. */
  arn: string
  scopes: string[]
  grantedAt: string
  /** The 18-month grant's end, as an instant and as the London date "Authority ends on {date}" shows. */
  grantExpiresAt: string
  authorityEndsOn: CivilDate
  lastRefreshedAt: string | null
  status: HmrcConnectionState
  connectedBy: PersonRef | null
}

export interface HmrcConnectionStatus {
  environment: HmrcEnvironmentName
  /** The environment's connections, by ARN; disconnected ones are left out. */
  connections: HmrcConnectionInfo[]
  /** The environment's client ID and secret are both saved. */
  configured: boolean
  /** The person may connect, reconnect and disconnect (a partner). */
  canConnect: boolean
  /** Production needs an entered licence: the trial uses the sandbox only (OD-37). */
  productionNeedsLicence: boolean
  /** A sign-in to HMRC is waiting in the browser now. */
  connecting: boolean
}

export interface HmrcConnectInput {
  /** The agent services account's agent reference number. */
  arn: string
}

export interface HmrcDisconnectInput {
  id: number
}

// ── Diagnostics ──────────────────────────────────────────────────────────────

/** One Hello World endpoint's answer (07 §30.1, *Test connection*). */
export interface HmrcHelloCheckInfo {
  endpoint: 'world' | 'application' | 'user'
  path: string
  /** `not-run`: there was no connection to try `/hello/user` with. */
  result: 'passed' | 'failed' | 'not-run'
  message: string | null
  /** For a failure: what it means (07 §26.3's outcomes). */
  outcome: string | null
  errorCode: string | null
  detail: string | null
}

export interface HmrcTestConnectionInput {
  /** The connection to try `/hello/user` with; the environment's first connected one when left out. */
  connectionId?: number | null
}

export interface HmrcConnectionTest {
  environment: HmrcEnvironmentName
  connectionId: number | null
  checks: HmrcHelloCheckInfo[]
  testedAt: string
}

/** One fraud-prevention header in the local collector check: collected, or why not (never its value). */
export interface HmrcHeaderCheckInfo {
  header: string
  collected: boolean
  reason: string | null
  /** For one not collected: on HMRC's agreed list in production. */
  agreed: boolean
}

/** One header's result in HMRC's Test Fraud Prevention Headers API (the sandbox only). */
export interface HmrcHeaderResultInfo {
  header: string
  result: 'valid' | 'warning' | 'error'
  messages: string[]
  sent: boolean
}

export interface HmrcHeaderVerdictInfo {
  code: string | null
  message: string | null
  specVersion: string | null
  headers: HmrcHeaderResultInfo[]
}

export interface HmrcHeaderFeedbackInfo {
  api: string
  nothingHeld: boolean
  requests: (HmrcHeaderVerdictInfo & { path: string | null; method: string | null; requestTimestamp: string | null })[]
}

export interface HmrcHeadersTest {
  environment: HmrcEnvironmentName
  connectionMethod: string
  local: { headers: HmrcHeaderCheckInfo[]; blocked: boolean; blockedBy: string[] }
  /** HMRC's verdict on this request's headers; the sandbox only. */
  validation: HmrcHeaderVerdictInfo | null
  /** HMRC's feedback on recent sandbox requests, by API; the sandbox only. */
  feedback: HmrcHeaderFeedbackInfo[]
  /** Why HMRC's check couldn't be made, in plain words. */
  problem: string | null
  /**
   * In production: show the link to the production application's *Fraud
   * prevention* page on HMRC's Developer Hub (07 §26.4, C13.8). The link
   * itself is the screen's (P8.16); links opened from main are in the egress
   * register.
   */
  developerHubLink: boolean
  testedAt: string
}

/** A deprecation HMRC announced in an answer's headers. */
export interface HmrcDeprecationInfo {
  api: string
  version: string
  deprecation: string | null
  sunset: string | null
  lastSeenAt: string
}

export interface HmrcDiagnostics {
  environment: HmrcEnvironmentName
  /** Calls to HMRC today (London), and how many HMRC answered 429. */
  requestsToday: number
  throttledToday: number
  deprecations: HmrcDeprecationInfo[]
  asAt: string
}

// ── API log ──────────────────────────────────────────────────────────────────

/** The API log's filters (07 §30.1): left out or null is not filtered on. */
export interface HmrcApiLogQuery {
  /** The environment's log; the current environment when left out. */
  environment?: HmrcEnvironmentName | null
  /** Sent on or after this day, and on or before this day (London dates). */
  from?: CivilDate | null
  to?: CivilDate | null
  /** The API, as the log names it (`vat`, `agent-authorisation`, …). */
  api?: string | null
  /** An HTTP status, or 'none' for an attempt no answer came back to (a network error or the timeout). */
  status?: number | 'none' | null
  /** HMRC's error code, such as `MESSAGE_THROTTLED_OUT`. */
  errorCode?: string | null
  clientId?: number | null
  /** Entries before this id (the page after the last). */
  beforeId?: number | null
  /** Default 100, at most 500. */
  limit?: number
}

/** One HTTP attempt, as the log keeps it: the path template, never a filled-in path. */
export interface HmrcApiLogEntryInfo {
  id: number
  environment: HmrcEnvironmentName
  requestedAt: string
  api: string
  apiVersion: string
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  pathTemplate: string
  /** Null when no answer came. */
  status: number | null
  errorCode: string | null
  correlationId: string | null
  durationMs: number
  /** 1 for the first try, then 2, 3, … for each retry of the same call. */
  attempt: number
  connectionMethod: string
  omittedHeaders: string[]
  deprecation: string | null
  sunset: string | null
  testScenario: string | null
  runId: number | null
  /** The agent services account the call went under, if it is still held. */
  connection: { id: number; arn: string } | null
  /** Who started it; null for a batch call (or a person since removed). */
  person: PersonRef | null
  client: { id: number; code: string; name: string } | null
}

export interface HmrcApiLogPage {
  environment: HmrcEnvironmentName
  /** Newest first. */
  entries: HmrcApiLogEntryInfo[]
  /** Everything the filters match, before paging. */
  total: number
  /** Pass as beforeId for the next page, or null at the end. */
  nextBeforeId: number | null
  /** The filters' choices, across the environment's whole log, with how often each appears. */
  apis: Array<{ api: string; count: number }>
  statuses: Array<{ status: number | null; count: number }>
  errorCodes: Array<{ errorCode: string; count: number }>
  clients: Array<{ id: number; code: string; name: string; count: number }>
}

export interface HmrcApiLogExportResult {
  /** False when the person cancelled the save dialog. */
  saved: boolean
  path: string | null
  entries: number
}

// ── Sandbox tools ────────────────────────────────────────────────────────────

/** Create Test User's three kinds of test user. */
export type HmrcTestUserType = 'agent' | 'organisation' | 'individual'
export const HMRC_TEST_USER_TYPES: readonly HmrcTestUserType[] = ['agent', 'organisation', 'individual']

export interface HmrcCreateTestUserInput {
  type: HmrcTestUserType
  /**
   * HMRC's service keys, from those `hmrcSandbox.services` lists for the
   * kind; a service the product calls no API of is refused. Left out: what
   * the acceptance script needs (an agent: `agent-services`; an
   * organisation: `mtd-vat`; an individual: `mtd-income-tax`).
   */
  services?: string[]
}

/** A test user HMRC made in the sandbox. */
export interface HmrcTestUserInfo {
  type: HmrcTestUserType
  services: string[]
  /** The dummy Government Gateway user ID and password to sign in to the sandbox as this user; never stored. */
  userId: string
  password: string
  userFullName: string | null
  emailAddress: string | null
  name: string | null
  identifiers: {
    arn: string | null
    vrn: string | null
    vatRegistrationDate: string | null
    nino: string | null
    mtdItId: string | null
    saUtr: string | null
    ctUtr: string | null
    crn: string | null
    empRef: string | null
  }
  createdAt: string
}

/** One service Create Test User lists, with the kinds of user that may enrol for it. */
export interface HmrcTestUserServiceInfo {
  key: string
  name: string | null
  allowedUserTypes: string[]
}

export type HmrcInvitationAction = 'accept' | 'reject'
export const HMRC_INVITATION_ACTIONS: readonly HmrcInvitationAction[] = ['accept', 'reject']

export interface HmrcAnswerInvitationInput {
  action: HmrcInvitationAction
  /** HMRC's id for the authorisation request, letters and digits. */
  invitationId: string
}

/** What HMRC said: done, no such request, already settled another way, or refused in its state. */
export interface HmrcInvitationAnswerInfo {
  action: HmrcInvitationAction
  invitationId: string
  result: 'done' | 'not-found' | 'conflict' | 'refused'
  /** A plain sentence for the person. */
  detail: string
}

/**
 * The VAT obligations scenarios the picker offers (07 §29.9's matrix), as
 * HMRC names them for `Gov-Test-Scenario`; none is the default (one period
 * filed, the rest open).
 */
export const HMRC_VAT_SCENARIOS: readonly string[] = [
  'QUARTERLY_NONE_MET',
  'QUARTERLY_ONE_MET',
  'QUARTERLY_TWO_MET',
  'QUARTERLY_THREE_MET',
  'QUARTERLY_FOUR_MET',
  'QUARTERLY_OBS_01_OPEN',
  'QUARTERLY_OBS_02_OPEN',
  'QUARTERLY_OBS_03_OPEN',
  'QUARTERLY_OBS_04_OPEN',
  'QUARTERLY_OBS_04_FULFILLED',
  'MONTHLY_NONE_MET',
  'MONTHLY_ONE_MET',
  'MONTHLY_TWO_MET',
  'MONTHLY_THREE_MET',
  ...Array.from({ length: 12 }, (_, i) => `MONTHLY_OBS_${String(i + 1).padStart(2, '0')}_OPEN`),
  'MONTHLY_OBS_12_FULFILLED',
  'MULTIPLE_OPEN_MONTHLY',
  'MULTIPLE_OPEN_QUARTERLY',
  'OBS_SPANS_MULTIPLE_YEARS',
  'INSOLVENT_TRADER',
  'NOT_FOUND'
]

export interface HmrcSandboxScenarioInfo {
  /** The scenario the next VAT obligations read sends, or null for HMRC's default. */
  vat: string | null
  vatOptions: readonly string[]
}

export interface HmrcSetScenarioInput {
  /** One of HMRC_VAT_SCENARIOS, or null for HMRC's default. */
  vat: string | null
}

// ── The channels ─────────────────────────────────────────────────────────────

export interface HmrcContract {
  'hmrcConnection.settings': ChannelSpec<void, HmrcSettingsInfo>
  'hmrcConnection.saveSettings': ChannelSpec<HmrcSettingsInput, HmrcSettingsInfo>
  'hmrcConnection.status': ChannelSpec<void, HmrcConnectionStatus>
  'hmrcConnection.connect': ChannelSpec<HmrcConnectInput, HmrcConnectionInfo>
  'hmrcConnection.disconnect': ChannelSpec<HmrcDisconnectInput, HmrcConnectionStatus>
  'hmrcConnection.testConnection': ChannelSpec<HmrcTestConnectionInput | void, HmrcConnectionTest>
  'hmrcConnection.testHeaders': ChannelSpec<void, HmrcHeadersTest>
  'hmrcConnection.diagnostics': ChannelSpec<void, HmrcDiagnostics>

  /** A page of the API log, newest first, with the filters' choices. Managers and partners. */
  'hmrcApiLog.list': ChannelSpec<HmrcApiLogQuery | void, HmrcApiLogPage>
  /** Saves every matching entry as a CSV file where the person chooses; the export itself is recorded. */
  'hmrcApiLog.export': ChannelSpec<HmrcApiLogQuery | void, HmrcApiLogExportResult>

  /** Development builds, the sandbox and partners only (07 §26.5, §30.7). */
  'hmrcSandbox.services': ChannelSpec<void, HmrcTestUserServiceInfo[]>
  'hmrcSandbox.createTestUser': ChannelSpec<HmrcCreateTestUserInput, HmrcTestUserInfo>
  'hmrcSandbox.answerInvitation': ChannelSpec<HmrcAnswerInvitationInput, HmrcInvitationAnswerInfo>
  'hmrcSandbox.scenario': ChannelSpec<void, HmrcSandboxScenarioInfo>
  'hmrcSandbox.setScenario': ChannelSpec<HmrcSetScenarioInput, HmrcSandboxScenarioInfo>
}

export const hmrcChannels = {
  'hmrcConnection.settings': { kind: 'read' },
  'hmrcConnection.saveSettings': { kind: 'write' },
  'hmrcConnection.status': { kind: 'read' },
  'hmrcConnection.connect': { kind: 'write' },
  // Open while read-only: forgetting the practice's HMRC tokens on this PC (OD-37; 01_PRD.md §6.3).
  'hmrcConnection.disconnect': { kind: 'write', allowWhenReadOnly: true },
  'hmrcConnection.testConnection': { kind: 'read' },
  'hmrcConnection.testHeaders': { kind: 'read' },
  'hmrcConnection.diagnostics': { kind: 'read' },

  'hmrcApiLog.list': { kind: 'read' },
  // Open while read-only: an export like the audit CSV (OD-37; 01_PRD.md §6.3).
  'hmrcApiLog.export': { kind: 'write', allowWhenReadOnly: true },

  'hmrcSandbox.services': { kind: 'read' },
  // Not audited: they change nothing of the practice's; the one row each adds is its call in
  // hmrc_api_log, written as every HMRC read's is (and the test user's sign-in is never stored).
  'hmrcSandbox.createTestUser': { kind: 'write', audited: false },
  'hmrcSandbox.answerInvitation': { kind: 'write', audited: false },
  'hmrcSandbox.scenario': { kind: 'read' },
  'hmrcSandbox.setScenario': { kind: 'write' }
} as const satisfies ChannelTable<HmrcContract>
