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
 * `hmrcAgent.*` (P8.27; 07 §25.1, §30.2, §30.4, §30.7, OD-36): the client
 * file's authorisation section. What is on record for a client (its requests
 * and what HMRC last said, connection by connection) is read without calling
 * HMRC; a request, a refresh of the client's waiting requests, a cancel and
 * a check call HMRC under a connection. Staff may do these for the clients
 * assigned to them, managers and partners for every client. De-authorising
 * is a partner's, with the password entered again in the last few minutes.
 * Every one of the writes is refused while the practice is read-only. The
 * VRN, NINO, postcode and VAT registration date are sent in, used for the
 * call to HMRC and never come back: no result carries one, nor a token or
 * the secret.
 *
 * `hmrcVat.*` (P8.42; 07 §25.1, §25.4, §28, §30.2, §30.3, §30.7, OD-36,
 * OD-51): the client file's VAT section and the VAT return dialog. The
 * section (obligations, liabilities, payments, penalties, customer
 * information and the returns sent from here) is read from the record,
 * without calling HMRC; the dialog opens with the periods that may be chosen,
 * the connections and the agent declaration with its version. Staff see and
 * prepare for the clients assigned to them, managers and partners for every
 * client. Filing a return, and checking whether one HMRC didn't answer
 * arrived, is a manager's or a partner's, filing with the password entered
 * again; sending while an earlier attempt's outcome isn't known is a
 * partner's, with the password. The VAT number check at onboarding is a
 * person's action, for anyone who may work on the client. No result carries
 * a period key, a token or the secret.
 *
 * `hmrcVat.saveDraft` (P8.45h; OD-68 (a), 07 §30.3, §30.7) keeps the figures
 * a person has prepared for a period, and the client's approval as far as it
 * is recorded, in the encrypted database: nothing is sent to HMRC, any box
 * may still be empty, and the dialog's form brings the draft back, with who
 * prepared it and when, on any PC. Staff for their own clients, so a manager
 * or a partner files what a member of staff prepared.
 *
 * `hmrcItsa.*` (P8.82; 07 §25.1, §25.4, §27.3, §30.2, §30.7, OD-36): the
 * client file's Income Tax section, read from the record without calling
 * HMRC: the status for this tax year and, once HMRC has set it, the next;
 * the businesses, each with "reporting annually until {date}" while HMRC's
 * latency lets it report annually; the quarterly updates and the tax return
 * obligation; and, for a main agent only, the in-year estimate with HMRC's
 * disclaimer, the account balance with the payments on account, the
 * payments, and the penalties. For a supporting agent, or one whose type
 * HMRC hasn't confirmed, the main-agent parts are null, as the sync never
 * reads them. Staff see the clients assigned to them, managers and partners
 * every client. No result carries a NINO, a token or the secret.
 *
 * `hmrcPay.*` (P8.42; 07 §25.1 Initiate payment, §30.2, §30.7, OD-38): *Pay
 * now*, which opens HMRC's own payment page in the system browser, and the
 * journeys it started, with HMRC's status. Staff for their own clients. No
 * money, card or bank data is handled, and HMRC's page address is never
 * returned.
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
 *
 * `hmrcSync.*`, the client file's part (P8.62a; 07 §27.1, §27.3, §30.2,
 * §30.7, OD-36, OD-40, OD-49): `identity` shows the business name HMRC
 * returns for the client's VAT number beside the record, and
 * `confirmIdentity` confirms it is this client, only for the name (or none)
 * and the registration date the person was shown, and never writes either to
 * the record; with them go the facts compared, a warning, the possible
 * matches in the practice's own database and one recommended action
 * (OD-78 (c)). Both take a service, VAT unless told (OD-74 (b); P8.83c):
 * for `MTD-IT` the identity is the person HMRC returns for the client's
 * NINO, shown as HMRC's business list beside the record's income sources,
 * and it is confirmed only for the list the person was shown (its `listKey`);
 * the NINO and HMRC's business ids are never sent. `chooseVatFiler` names
 * the client that files for a VAT number more than one live client holds
 * (the others are flagged as VAT group members). Confirming and choosing are
 * a manager's or a partner's. `suggestions` previews what HMRC's record
 * suggests for the client's file and writes nothing; `applySuggestion`
 * applies one previewed change, only once the identity is confirmed and only
 * for the value shown, as the person's own change. Staff see and apply for
 * the clients assigned to them. Every write is refused while the practice is
 * read-only.
 *
 * `hmrcSync.*`, the sync's own part (P8.63b; 07 §29.4, §29.5, §29.7, §30.1,
 * §30.7, OD-36, OD-37, OD-42): Settings → HMRC's Sync and Coverage, and the
 * client file's *Refresh from HMRC*. `status` (the status line, staleness,
 * the feed setting with its pilot clients and the rows each move would
 * freeze, the shadow ledger and the sign-offs that count), `shadowDiff`
 * (*What HMRC would change*), `held`, `report` (a look's reconciliation
 * report) and `coverage` are read by managers and partners; `syncNow` asks
 * HMRC about every client due now, for managers and partners; `refreshClient`
 * looks at one client now, at most once every 5 minutes, for staff on the
 * clients assigned to them. Marking a difference explained, the sign-off, the
 * feed setting, the pilot list and accepting or rejecting held changes are a
 * partner's, with the password entered again in the last few minutes
 * (managers see held changes read-only). Every write is refused while the
 * practice is read-only. A difference names a period by its end date, never
 * by a period key.
 */
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { CivilDate } from '../domain/dates'
import type { VatBox, VatReturnBoxes } from '../domain/hmrc/vat-return'
import type { PersonRef } from './clients'
import type { CoverageOrigin, CoveragePeriod } from './compliance'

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
  /**
   * When the licence last supplied the secret (an ISO instant; 07 §30.1,
   * "Supplied with your licence; last changed {date}"): null before the
   * first, and always for the sandbox.
   */
  changedAt: string | null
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

/** The HMRC block delivered with the licence (OD-32 (a), C7.1a), as a partner pasted it. */
export interface HmrcLicenceSecretInput {
  block: string
}

/**
 * What taking in an HMRC block did: `replaced`, its secret is now the one
 * saved; `same`, it already was. Never the secret or the block.
 */
export interface HmrcLicenceSecretResult {
  outcome: 'replaced' | 'same'
  /** The block's generation: a later one replaces it, an older one is refused. */
  generation: number
  settings: HmrcSettingsInfo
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

// ── Agent authorisation ──────────────────────────────────────────────────────

/** HMRC's two services an agent is authorised for through software (07 §25.1). */
export type HmrcAgentService = 'MTD-VAT' | 'MTD-IT'
export const HMRC_AGENT_SERVICES: readonly HmrcAgentService[] = ['MTD-VAT', 'MTD-IT']

/** For Income Tax, the main or a supporting agent; VAT has the main agent only. */
export type HmrcAgentType = 'main' | 'supporting'
export const HMRC_AGENT_TYPES: readonly HmrcAgentType[] = ['main', 'supporting']

/** An authorisation request's status, as HMRC names it (lower case). */
export type HmrcRequestStatus = 'pending' | 'accepted' | 'rejected' | 'expired' | 'cancelled' | 'deauthorised' | 'partialauth'

/** What HMRC last said about the practice and the client for a service, under one connection. */
export type HmrcRelationshipState =
  | 'unknown'
  | 'ok'
  | 'not_authorised'
  | 'not_enrolled'
  | 'insolvent'
  | 'not_found'
  | 'invalid_identifier'
  | 'missing_identifier'
  | 'no_obligations'
  | 'shared_identifier'

/** The agent services account a request or a check was made under. */
export interface HmrcConnectionRef {
  id: number
  arn: string
}

/** One authorisation request the practice sent, from the CRM's own history (it outlives HMRC's 30 days). */
export interface HmrcAuthorisationRequestInfo {
  id: number
  /** HMRC's reference for the request, letters and digits. */
  invitationId: string
  service: HmrcAgentService
  agentType: HmrcAgentType
  /** Null when the connection it was sent under has since been removed. */
  connection: HmrcConnectionRef | null
  status: HmrcRequestStatus
  /** The page the client opens to accept; null once answered, or when HMRC did not give it. */
  clientLink: string | null
  expiresOn: CivilDate
  createdAt: string
  updatedAt: string
}

/** What HMRC last said for a service under one connection: never the identifier. */
export interface HmrcRelationshipInfo {
  service: HmrcAgentService
  agentType: HmrcAgentType | null
  connection: HmrcConnectionRef | null
  state: HmrcRelationshipState
  stateSince: string
  /** "checked {time}". */
  lastAttemptAt: string | null
  lastGoodAt: string | null
  failuresInARow: number
  lastErrorCode: string | null
}

/** The client file's authorisation section (07 §30.2). */
export interface HmrcClientAuthorisation {
  environment: HmrcEnvironmentName
  clientId: number
  /** The environment's connections that have not been disconnected, by ARN. */
  connections: Array<HmrcConnectionRef & { status: HmrcConnectionState }>
  /** Newest first. */
  requests: HmrcAuthorisationRequestInfo[]
  relationships: HmrcRelationshipInfo[]
  /** A connection is connected, so a request or a check can be sent. */
  connected: boolean
  /** The person may de-authorise (a partner, with the password entered again). */
  canDeauthorise: boolean
}

export interface HmrcClientAuthorisationQuery {
  clientId: number
}

/** The client's known facts for a service: used for the call to HMRC, never stored or returned. */
export type HmrcKnownFactsInput =
  | { service: 'MTD-VAT'; vrn: string; vatRegistrationDate: CivilDate }
  | { service: 'MTD-IT'; nino: string; postcode: string; agentType: HmrcAgentType }

export type HmrcRequestAuthorisationInput = HmrcKnownFactsInput & {
  clientId: number
  /** The agent services account to send the request under. */
  connectionId: number
}

export interface HmrcRequestAuthorisationResult {
  request: HmrcAuthorisationRequestInfo
  /** HMRC said a request was already waiting, and that request was recovered. */
  recovered: boolean
  authorisation: HmrcClientAuthorisation
}

/** A check asks every connection; for Income Tax it finds the agent type itself (main, then supporting). */
export type HmrcCheckAuthorisationInput = (
  | { service: 'MTD-VAT'; vrn: string; vatRegistrationDate: CivilDate }
  | { service: 'MTD-IT'; nino: string; postcode: string }
) & { clientId: number }

export interface HmrcCheckAuthorisationResult {
  /** The client's state for the service, over every connection. */
  state: HmrcRelationshipState
  /** The connection that is authorised, when one is. */
  connectionId: number | null
  agentType: HmrcAgentType | null
  authorisation: HmrcClientAuthorisation
}

export interface HmrcCancelRequestInput {
  /** The stored request's id (HmrcAuthorisationRequestInfo.id). */
  id: number
}

/**
 * De-authorising names the client by its identifier only, no known fact. For
 * Income Tax, main reads the NINO from the named client's record (07 §27.3),
 * so the window sends none, and main ignores one sent all the same.
 */
export type HmrcDeauthoriseInput = (
  | { service: 'MTD-VAT'; vrn: string }
  | { service: 'MTD-IT'; agentType: HmrcAgentType }
) & { clientId: number; connectionId: number }

export interface HmrcDeauthoriseResult {
  /** `no-relationship`: HMRC held none to end; it is recorded the same way. */
  result: 'deauthorised' | 'no-relationship'
  authorisation: HmrcClientAuthorisation
}

// ── VAT (MTD) ────────────────────────────────────────────────────────────────

/** A VAT obligation's status, as the CRM stores HMRC's. */
export type HmrcVatObligationStatus = 'open' | 'fulfilled'

/** A return sent from here: `sending` before HMRC answers, then accepted, refused or unknown (07 §28). */
export type HmrcVatReturnState = 'sending' | 'accepted' | 'refused' | 'unknown'

/** One VAT period as HMRC last gave it: by its dates, never its period key. */
export interface HmrcVatObligationInfo {
  id: number
  periodStart: CivilDate
  periodEnd: CivilDate
  dueDate: CivilDate
  status: HmrcVatObligationStatus
  /** "Received by HMRC {date}": only for a fulfilled period. */
  receivedOn: CivilDate | null
  /** Open after its due date, or received after it. */
  late: boolean
  /** The period has ended (London), so its return may be sent. */
  ended: boolean
  /** Since when HMRC has stopped returning it; null while HMRC returns it. */
  goneSince: string | null
  lastSeenAt: string
}

/** A VAT liability as HMRC last gave it. */
export interface HmrcVatLiabilityInfo {
  id: number
  periodStart: CivilDate | null
  periodEnd: CivilDate | null
  chargeType: string
  originalPence: number
  /** Null when HMRC left it out. */
  outstandingPence: number | null
  dueDate: CivilDate | null
  lastSeenAt: string
}

/** A VAT payment HMRC holds. */
export interface HmrcVatPaymentInfo {
  id: number
  amountPence: number
  receivedOn: CivilDate | null
  lastSeenAt: string
}

/** The client's VAT penalties summary, as HMRC last gave it. */
export interface HmrcVatPenaltiesInfo {
  activePoints: number
  inactivePoints: number
  /** The points at which a penalty is charged; null when HMRC gave no late-submission summary. */
  threshold: number | null
  chargesPence: number
  lppPostedPence: number
  lppEstimatedPence: number
  lastSeenAt: string
}

/** What HMRC holds about the VAT registration: suggestions for the record, never written to it. */
export interface HmrcVatCustomerInfo {
  effectiveRegistrationDate: CivilDate | null
  frsCategory: string | null
  frsStartDate: CivilDate | null
  businessName: string | null
  lastSeenAt: string
}

/** A return sent from here, with HMRC's receipt when there is one; never the period key. */
export interface HmrcVatReturnInfo {
  id: number
  obligationId: number
  periodStart: CivilDate
  periodEnd: CivilDate
  /** The nine boxes as sent, in whole pence. */
  boxes: VatReturnBoxes
  state: HmrcVatReturnState
  processedAt: string | null
  formBundleNumber: string | null
  /** HMRC's `DD` (Direct Debit) or `BANK`. */
  paymentIndicator: string | null
  chargeRefNumber: string | null
  /** HMRC's error code, for a refused return. */
  refusalCode: string | null
  declarationVersion: string
  confirmedBy: PersonRef | null
  confirmedAt: string
  clientApprovedOn: CivilDate
  clientApprovalMethod: string
  clientApprovalDocumentId: number | null
}

/** The client file's VAT section (07 §30.2), from the record. */
export interface HmrcClientVat {
  environment: HmrcEnvironmentName
  clientId: number
  /** The client record holds a VAT number HMRC's MTD paths take; otherwise why not. */
  vatNumber: { usable: boolean; problem: string | null }
  /** A connection is connected, so a return can be filed or a check made. */
  connected: boolean
  /**
   * The client's VAT feed (07 §30.2 *HMRC, stale*; §27.1 *When the feed
   * stops*, OD-48): `stopped` while it is frozen (stopped or not
   * authorised), with why and the day of the last good sync; a live feed,
   * or none, is `{ stopped: false, why: null, since: null }`.
   */
  feed: { stopped: boolean; why: string | null; since: CivilDate | null }
  /** Newest period first. */
  obligations: HmrcVatObligationInfo[]
  /** Newest period first. */
  liabilities: HmrcVatLiabilityInfo[]
  /** Newest first. */
  payments: HmrcVatPaymentInfo[]
  penalties: HmrcVatPenaltiesInfo | null
  customerInfo: HmrcVatCustomerInfo | null
  /** The returns sent from here, the latest attempt first. */
  returns: HmrcVatReturnInfo[]
  /** The person may file a return (a manager or partner, with the password entered again). */
  canFile: boolean
  /** The person may send while an earlier attempt's outcome isn't known (a partner, with the password). */
  canOverride: boolean
}

export interface HmrcVatClientQuery {
  clientId: number
}

/** A period the VAT return dialog offers: open, ended and not filed from here. */
export interface HmrcVatPeriodChoice {
  obligationId: number
  periodStart: CivilDate
  periodEnd: CivilDate
  dueDate: CivilDate
  /** An earlier attempt for the period may already be with HMRC (07 §28): it can't be chosen. */
  blocked: boolean
  /** "A return for this period may already be with HMRC; we're checking." */
  blockedMessage: string | null
  /** The last day of the filing grace, while blocked. */
  graceEnds: CivilDate | null
  /** The draft kept for the period (OD-68), or null when none is. The form always says which. */
  draft?: HmrcVatReturnDraftInfo | null
}

/** The nine boxes of a draft, in whole pence; null where nothing has been entered yet. */
export type HmrcVatDraftBoxes = Record<VatBox, number | null>

/** The client's approval as far as a draft has it (OD-51); every part may be empty. */
export interface HmrcVatDraftApproval {
  approvedOn: CivilDate | null
  method: string | null
  documentId: number | null
}

/** A prepared VAT return kept between sittings (07 §30.3, OD-68): never sent to HMRC, and never with a period key. */
export interface HmrcVatReturnDraftInfo {
  clientId: number
  /** The period, as `returnForm` names it. */
  obligationId: number
  boxes: HmrcVatDraftBoxes
  approval: HmrcVatDraftApproval
  /** Who first saved it; null once that person is deleted. */
  preparedBy: PersonRef | null
  preparedAt: string
  /** Who saved it last, and when. */
  updatedBy: PersonRef | null
  updatedAt: string
}

export interface HmrcVatSaveDraftInput {
  clientId: number
  /** The period, as `returnForm` names it. */
  obligationId: number
  /** The boxes as they stand, in whole pence; a box left out or null is kept empty. */
  boxes?: Partial<HmrcVatDraftBoxes> | null
  /** The client's approval as far as recorded; a part left out or null is kept empty. */
  approval?: Partial<HmrcVatDraftApproval> | null
}

/** What the VAT return dialog opens with (07 §30.3). */
export interface HmrcVatReturnForm {
  environment: HmrcEnvironmentName
  clientId: number
  clientName: string
  vatNumber: { usable: boolean; problem: string | null }
  /** By period end, oldest first. */
  periods: HmrcVatPeriodChoice[]
  /** The environment's connections that have not been disconnected. */
  connections: Array<HmrcConnectionRef & { status: HmrcConnectionState }>
  /** The agent declaration of 07 §25.4, verbatim, and its version, which filing passes back. */
  declaration: { text: string; version: string }
  canFile: boolean
  canOverride: boolean
}

/** The client's approval of the figures (OD-51). */
export interface HmrcVatApprovalInput {
  approvedOn: CivilDate
  /** How they approved: "Email", "Signed the printout", … */
  method: string
  documentId?: number | null
}

export interface HmrcVatSubmitInput {
  clientId: number
  obligationId: number
  /** The agent services account to file under; the environment's first connected one when left out. */
  connectionId?: number | null
  boxes: VatReturnBoxes
  approval: HmrcVatApprovalInput
  /** The declaration the person ticked, with the version the dialog showed. */
  declaration: { confirmed: boolean; version: string }
  /** A partner sending while an earlier attempt's outcome isn't known (07 §28). */
  override?: boolean
}

export interface HmrcVatSubmitResult {
  state: Exclude<HmrcVatReturnState, 'sending'>
  vatReturn: HmrcVatReturnInfo
  /** A plain sentence about the outcome. */
  message: string
  /** Compliance's note about the deadline marked filed, when there is one. */
  deadlineNote: string | null
  /** The receipt kept on the client file, when it was. */
  receiptDocumentId: number | null
  /** For a duplicate submission: the boxes HMRC holds, when it gave them. */
  heldBoxes: VatReturnBoxes | null
}

export interface HmrcVatCheckReturnInput {
  /** The period whose return HMRC didn't answer. */
  obligationId: number
  connectionId?: number | null
}

export interface HmrcVatCheckReturnResult {
  /** The period's status as HMRC gave it now; null when HMRC no longer lists it. */
  hmrcStatus: HmrcVatObligationStatus | null
  /** Returns now settled as accepted because HMRC holds the boxes they sent. */
  settled: HmrcVatReturnInfo[]
  blocked: boolean
  blockedMessage: string | null
  graceEnds: CivilDate | null
  vat: HmrcClientVat
}

export interface HmrcVatCheckNumberInput {
  clientId: number
  /** Ask HMRC for a consultation number proving the check, with the practice's own VAT number. */
  withProof?: boolean
}

/** How one source compares with what HMRC holds: `unknown` when the source holds nothing to compare. */
export type HmrcVatCheckAgreement = 'match' | 'differs' | 'unknown'

/** What checking the client's VAT number with HMRC found. */
export type HmrcVatNumberCheckResult =
  | {
      outcome: 'match' | 'mismatch'
      /** The name and address HMRC holds for the number. */
      name: string
      address: { lines: string[]; postcode: string | null; countryCode: string | null }
      processingDate: string | null
      consultationNumber: string | null
      comparison: {
        recordName: HmrcVatCheckAgreement
        companiesHouseName: HmrcVatCheckAgreement
        recordPostcode: HmrcVatCheckAgreement
        companiesHousePostcode: HmrcVatCheckAgreement
        nameMismatch: boolean
        postcodeMismatch: boolean
      }
      /** The data issue raised for a mismatch; null on a match. */
      issueId: number | null
      message: string
    }
  | { outcome: 'not_registered'; message: string; issueId: number }

// ── Payments ─────────────────────────────────────────────────────────────────

/** HMRC's regimes for Pay now. */
export type HmrcPaymentRegime = 'Vat' | 'SelfAssessment'
export const HMRC_PAYMENT_REGIMES: readonly HmrcPaymentRegime[] = ['Vat', 'SelfAssessment']

/** HMRC's statuses of a payment journey, as HMRC spells them. */
export type HmrcPaymentStatus = 'InProgress' | 'Completed' | 'Failed'

/** A Pay now journey: never HMRC's page address, the reference, or any card or bank data. */
export interface HmrcPaymentJourneyInfo {
  id: number
  regime: HmrcPaymentRegime
  /** The amount the page was filled with; 0 when the payer entered it there. */
  amountPence: number
  status: HmrcPaymentStatus
  startedBy: PersonRef | null
  startedAt: string
  statusCheckedAt: string | null
}

/** The client's Pay now journeys. */
export interface HmrcClientPayments {
  environment: HmrcEnvironmentName
  clientId: number
  /** Newest first. */
  journeys: HmrcPaymentJourneyInfo[]
  /** The button's words: "Open HMRC's payment page (you will be paying)". */
  payNowLabel: string
  /** How long to wait before each status check after Pay now, in milliseconds. */
  pollScheduleMs: readonly number[]
}

export interface HmrcClientPaymentsQuery {
  clientId: number
}

export interface HmrcPayNowInput {
  clientId: number
  regime: HmrcPaymentRegime
  /** The VAT liability the payment is for; its outstanding amount fills the page. VAT only. */
  vatLiabilityId?: number | null
  /** Whole pence when no liability is named; 0 or left out lets the payer enter it on HMRC's page. */
  amountPence?: number | null
}

export interface HmrcPayNowResult {
  journey: HmrcPaymentJourneyInfo
  /** True once the system browser was asked to open HMRC's page. */
  opened: boolean
  message: string
}

export interface HmrcPaymentCheckInput {
  /** The journey's id (HmrcPaymentJourneyInfo.id). */
  id: number
}

export interface HmrcPaymentCheckResult {
  journey: HmrcPaymentJourneyInfo
  /** False when HMRC holds no record of the journey any more; it is left as it was. */
  heldByHmrc: boolean
  /** This look recorded a different status. */
  changed: boolean
}

// ── Income Tax (MTD) ─────────────────────────────────────────────────────────

/** HMRC's Income Tax status for a tax year, as the CRM stores it (07 §27.3). */
export type HmrcItsaStatusName = 'mtd_mandated' | 'mtd_voluntary' | 'annual' | 'mtd_exempt' | 'digitally_exempt' | 'dormant' | 'no_status'

/** One tax year's Income Tax status, as HMRC last gave it. */
export interface HmrcItsaStatusInfo {
  /** '2026-27'. */
  taxYear: string
  status: HmrcItsaStatusName
  /** HMRC's words for why, as given; null when HMRC gives none. */
  statusReason: string | null
  /** When HMRC set it (an instant, as HMRC gave it). */
  submittedOn: string | null
  /** The qualifying income HMRC used, in whole pence. */
  qualifyingIncomePence: number | null
  lastSeenAt: string
}

/** A business's type, as the CRM stores HMRC's. */
export type HmrcItsaBusinessType = 'self_employment' | 'uk_property' | 'foreign_property' | 'property_unspecified'

/**
 * A business's year-to-date figures for the tax year, as HMRC's Business
 * Income Source Summary last gave them (07 §25.1, §30.2; OD-73 (a)), in whole
 * pence: for main and supporting agents alike. HMRC's own figures, from the
 * quarterly updates it has received so far; a loss is HMRC's loss figure,
 * never a negative profit.
 */
export interface HmrcItsaYearToDateInfo {
  taxYear: string
  /** Null when HMRC gave none. */
  incomePence: number | null
  /** Null when HMRC gave none. */
  expensesPence: number | null
  netProfitPence: number
  netLossPence: number
  taxableProfitPence: number
  taxableLossPence: number
  /** "HMRC as at {time}": when the CRM last saw HMRC return the figures (an instant). */
  asAt: string
  /** HMRC's in-year wording, dated the London day of `asAt`; shown with the figures. */
  disclaimer: string
}

/** One self-employment or property business HMRC holds. */
export interface HmrcItsaBusinessInfo {
  id: number
  /** HMRC's business id ('XAIS12345678901'), which the quarterly updates name. */
  businessId: string
  typeOfBusiness: HmrcItsaBusinessType
  tradingName: string | null
  commencementDate: CivilDate | null
  cessationDate: CivilDate | null
  accountingType: 'cash' | 'accruals' | null
  /** Quarters to the 5th (standard) or to the month end (calendar). */
  quarterlyPeriodType: 'standard' | 'calendar' | null
  /** "Reporting annually until {date}": while HMRC's latency lets the business report annually; null otherwise. */
  reportingAnnuallyUntil: CivilDate | null
  /** HMRC's latency in full: until when, and annual or quarterly in each of the two years it covers. */
  latency: { endDate: CivilDate; years: Array<{ taxYear: string; reporting: 'annual' | 'quarterly' }> } | null
  /** This tax year's figures so far, main or supporting agent; absent while the record holds no summary from HMRC for the business. */
  yearToDate?: HmrcItsaYearToDateInfo
  lastSeenAt: string
}

/** One Income Tax obligation as HMRC last gave it: a business's quarterly update, or the year's tax return. */
export interface HmrcItsaObligationInfo {
  id: number
  kind: 'quarterly' | 'tax_return'
  taxYear: string
  /** The business a quarterly update is for; null for the tax return. */
  businessId: string | null
  typeOfBusiness: HmrcItsaBusinessType | null
  periodStart: CivilDate
  periodEnd: CivilDate
  dueDate: CivilDate
  status: 'open' | 'fulfilled'
  /** "Received by HMRC {date}": only for a fulfilled obligation. */
  receivedOn: CivilDate | null
  /** Open after its due date, or received after it. */
  late: boolean
  /** Since when HMRC has stopped returning it; null while HMRC returns it. */
  goneSince: string | null
  lastSeenAt: string
}

/** The in-year estimate's amounts, in whole pence. */
export interface HmrcItsaEstimateAmounts {
  totalIncomeReceivedPence: number | null
  totalTaxableIncomePence: number | null
  incomeTaxChargedPence: number | null
  totalNicsPence: number | null
  totalIncomeTaxAndNicsDuePence: number | null
  totalTaxDeductedPence: number | null
}

/** The in-year estimate (main agent only), always shown with HMRC's disclaimer (07 §25.4). */
export interface HmrcItsaEstimateInfo {
  taxYear: string
  /** When HMRC calculated it (an instant, as HMRC gave it). */
  calculatedAt: string
  /** The disclaimer's date: the day HMRC calculated it, in London. */
  calculatedOn: CivilDate
  outcome: 'processed' | 'error' | null
  /** Null until the calculation's summary has been read from HMRC. */
  amounts: HmrcItsaEstimateAmounts | null
  /** HMRC's suggested wording, with the date filled in; shown with every estimate. */
  disclaimer: string
}

/** The Self Assessment account's balance (main agent only), in whole pence. */
export interface HmrcItsaBalanceInfo {
  overduePence: number | null
  overdueSince: CivilDate | null
  payableNowPence: number | null
  payableDueOn: CivilDate | null
  pendingPence: number | null
  pendingDueOn: CivilDate | null
  totalBalancePence: number | null
  codedOutPence: number | null
  availableCreditPence: number | null
  /** The payments on account not yet paid, earliest due first. */
  paymentsOnAccount: Array<{ taxYear: string | null; description: string | null; dueOn: CivilDate; outstandingPence: number }>
  retrievedAt: string
}

/** The payments HMRC holds on the account (main agent only), newest first. */
export interface HmrcItsaPaymentsInfo {
  count: number
  totalPaidPence: number
  unallocatedPence: number
  payments: Array<{ receivedOn: CivilDate | null; amountPence: number | null; method: string | null }>
  retrievedAt: string
}

/** The Income Tax penalties under MTD (main agent only), as HMRC last gave them. */
export interface HmrcItsaPenaltiesInfo {
  activePoints: number
  inactivePoints: number
  /** The points at which a penalty is charged; null when HMRC gave no late-submission summary. */
  threshold: number | null
  chargesPence: number
  lppPostedPence: number
  lppEstimatedPence: number
  lastSeenAt: string
}

/** The client file's Income Tax section (07 §30.2), from the record. */
export interface HmrcClientItsa {
  environment: HmrcEnvironmentName
  clientId: number
  /** HMRC's Income Tax APIs are open in this environment (Release 2, OD-31). */
  available: boolean
  /** The record holds a National Insurance number (never the number itself). */
  hasNino: boolean
  /** The practice is authorised for MTD-IT for the client under a connection. */
  authorised: boolean
  /** Main or supporting; null until HMRC has confirmed it, which reads as supporting. */
  agentType: HmrcAgentType | null
  /** This tax year ('2026-27'), in London. */
  taxYear: string
  thisYear: HmrcItsaStatusInfo | null
  /** Only once HMRC has set it. */
  nextYear: HmrcItsaStatusInfo | null
  businesses: HmrcItsaBusinessInfo[]
  /** Newest period first. */
  obligations: HmrcItsaObligationInfo[]
  /** Main agent only: null otherwise, or before HMRC has calculated one. */
  estimate: HmrcItsaEstimateInfo | null
  /** Main agent only. */
  balance: HmrcItsaBalanceInfo | null
  /** Main agent only. */
  payments: HmrcItsaPaymentsInfo | null
  /** Main agent only. */
  penalties: HmrcItsaPenaltiesInfo | null
}

export interface HmrcItsaClientQuery {
  clientId: number
}

// ── HMRC's suggestions, the identity confirmation and the shared VAT number ──

/** What a suggestion is about (07 §27.3). */
export type HmrcSuggestionId = 'vatStagger' | 'vatRegisteredOn' | 'vatScheme' | 'mtdVat' | 'vatService' | 'endVatService' | 'mtdIncomeTax'
export const HMRC_SUGGESTION_IDS: readonly HmrcSuggestionId[] = ['vatStagger', 'vatRegisteredOn', 'vatScheme', 'mtdVat', 'vatService', 'endVatService', 'mtdIncomeTax']

/**
 * fill      the record is blank; HMRC's value is offered
 * change    the record differs, and the change is offered
 * warning   the record differs from HMRC; HMRC's value is offered, and the difference is the point
 * flag      something to check; nothing can be applied from here
 */
export type HmrcSuggestionKind = 'fill' | 'change' | 'warning' | 'flag'

/** One change HMRC's record suggests for the client's file, previewed and never applied unseen. */
export interface HmrcSuggestionInfo {
  id: HmrcSuggestionId
  /** What it is about: 'VAT periods'. */
  label: string
  kind: HmrcSuggestionKind
  /** The plan problem it stands for, if any. */
  problem: 'vat_stagger_conflict' | 'vat_service_off' | null
  /** What the record holds now, in words; null when blank. */
  from: string | null
  /** What HMRC's record suggests, in words. */
  to: string | null
  message: string
  /** The button that applies it ('Set VAT periods to stagger 1'); null when nothing can be applied. */
  action: string | null
  /** The value applying it writes, sent back with the apply. */
  value: string | number | null
  /** The Flat Rate Scheme's first-year 1% discount; null elsewhere. */
  reminder: string | null
}

/** What HMRC's record suggests for one client's file (07 §27.3, §30.2). */
export interface HmrcClientSuggestions {
  environment: HmrcEnvironmentName
  clientId: number
  /** Nothing applies until a manager or partner confirms the business HMRC returns is this client. */
  identityConfirmed: boolean
  suggestions: HmrcSuggestionInfo[]
}

export interface HmrcClientQuery {
  clientId: number
}

/** Whose identity is asked for: the business of the client's VAT number unless `MTD-IT` is named, which is the person of its NINO (OD-74 (b)). */
export interface HmrcIdentityQuery extends HmrcClientQuery {
  service?: HmrcAgentService
}

export interface HmrcApplySuggestionInput {
  clientId: number
  id: HmrcSuggestionId
  /** The suggestion's `value` as the person saw it. */
  value: string | number | null
}

/** The business HMRC returns for the client's VAT number beside the client's record (07 §27.1). */
export interface HmrcClientIdentity {
  environment: HmrcEnvironmentName
  clientId: number
  /** 'Alder Bakeries Ltd (ALD001)'. */
  clientName: string
  /** Shown, never written to the record. */
  hmrcBusinessName: string | null
  seenAt: string | null
  /** A hint, not a check. */
  namesMatch: boolean
  confirmed: boolean
  confirmedAt: string | null
  /** Whether this person may confirm it now (managers and partners). */
  canConfirm: boolean
  /** Why it can't be confirmed now; null when it can, or is confirmed already. */
  reason: string | null
  /**
   * The other live clients holding the same VAT number and the one named to
   * file (07 §27.4, §30.2; OD-49); null when no other live client holds it.
   * `hmrcSync.identity` and `hmrcSync.confirmIdentity` always send it; it is
   * optional only so an identity drawn before the field existed still reads.
   * Never the VRN.
   */
  shared?: HmrcSharedVatNumber | null
  /**
   * What HMRC returned beside the practice's own database (07 §27.1, §30.2;
   * OD-78 (c)). `hmrcSync.identity` and `hmrcSync.confirmIdentity` always send
   * the fields below; they are optional only so an identity drawn before they
   * existed still reads. None holds the VAT number.
   *
   * What the confirmation rests on: the name Check a UK VAT number returned
   * (`name`), or, HMRC's VAT record having no name, its registration date and
   * the client's authorisation (`facts`).
   */
  basis?: HmrcIdentityBasis
  /** HMRC's effective registration date as shown; sent back with the confirmation. Null when HMRC gave none. */
  hmrcRegisteredOn?: string | null
  /** Each fact compared, the record beside HMRC, in main's words. */
  facts?: HmrcIdentityFact[]
  /** What the person should know before deciding; null when a name was given and everything agrees. Never blocks the confirmation. */
  warning?: string | null
  /** The other live clients that may be the same business, only those this person may open. */
  possibleMatches?: HmrcIdentityPossibleMatch[]
  /** How many more there are that this person may not open: counted, never named. */
  otherPossibleMatches?: number
  /** The one action main recommends, and its sentence. */
  recommended?: HmrcIdentityRecommendation
  /** The service the identity is for; an identity drawn before the field existed is VAT's. */
  service?: HmrcAgentService
  /**
   * For `MTD-IT` (OD-74 (b)): HMRC's businesses and the record's income
   * sources, which stand in place of the VAT name and registration date.
   * Null for VAT. Never the NINO, and no HMRC business id.
   */
  itsa?: HmrcItsaIdentity | null
}

/** One business HMRC lists for the person. */
export interface HmrcItsaIdentityBusiness {
  /** 'Self-employment'. */
  typeLabel: string
  tradingName: string | null
  startedOn: string | null
  /** Null while the business runs. */
  ceasedOn: string | null
}

/** One active income source on the client's record. */
export interface HmrcItsaIdentitySource {
  /** 'Self-employment'. */
  label: string
  detail: string | null
}

/** What an Income Tax identity is confirmed on (07 §27.1, §30.2; OD-74 (b)). */
export interface HmrcItsaIdentity {
  /** HMRC's business list for the person, running businesses first. */
  businesses: HmrcItsaIdentityBusiness[]
  incomeSources: HmrcItsaIdentitySource[]
  /** Why the Income Tax feed waits; null once confirmed, or when nothing waits on a confirmation. */
  feedWaits: string | null
  /** A key of what is shown here, sent back with the confirmation: refused when HMRC's list or the record has changed since. */
  listKey: string
}

export type HmrcIdentityBasis = 'name' | 'facts'
export type HmrcIdentityAgreement = 'match' | 'differs' | 'unknown'
export type HmrcIdentityFactId = 'name' | 'registrationDate' | 'postcode' | 'authorisation'
export type HmrcIdentityShare = 'vatNumber' | 'name' | 'hmrcName' | 'registrationDate'
export type HmrcIdentityAction = 'confirm' | 'checkWithHmrc' | 'correctVatNumber' | 'chooseFiler' | 'updateRegistrationDate'

/** One fact about the business: what the record says, what HMRC says, and whether they agree. */
export interface HmrcIdentityFact {
  id: HmrcIdentityFactId
  /** 'Registration date'. */
  label: string
  /** The record's value in words; null when the record has none. */
  record: string | null
  /** HMRC's value in words; null when HMRC gave none. */
  hmrc: string | null
  agreement: HmrcIdentityAgreement
}

/** Another live client that may be the same business, and what it shares with this one. */
export interface HmrcIdentityPossibleMatch {
  id: number
  /** 'Alder Group Holdings Ltd (ALD002)'. */
  name: string
  shares: HmrcIdentityShare[]
  /** What is shared, in words: 'The same VAT number and the same name'. */
  sharesText: string
}

export interface HmrcIdentityRecommendation {
  action: HmrcIdentityAction
  /** 'Check the VAT number with HMRC (Check a UK VAT number) to see the name HMRC holds before confirming.' */
  sentence: string
}

/** A live client that holds a VAT number another live client holds too. */
export interface HmrcSharedVatClient {
  id: number
  /** 'Alder Bakeries Ltd (ALD001)'. */
  name: string
}

/** The live clients sharing a VAT number, the one that files for it, and whether this person may choose (07 §27.4). */
export interface HmrcSharedVatNumber {
  /** Every live client holding the number, this one among them, in id order. */
  clients: HmrcSharedVatClient[]
  /** The one named to file (`hmrcSync.chooseVatFiler`), or null while none is. */
  filer: HmrcSharedVatClient | null
  /** Whether this person may choose the client that files (managers and partners). */
  canChoose: boolean
  /** Why they can't; null when they can. */
  reason: string | null
}

export type HmrcConfirmIdentityInput = HmrcConfirmVatIdentityInput | HmrcConfirmItsaIdentityInput

/** Confirms the person HMRC returns for the client's NINO, for the list shown (OD-74 (b)). */
export interface HmrcConfirmItsaIdentityInput {
  clientId: number
  service: 'MTD-IT'
  /** The identity's `itsa.listKey` as the person saw it; refused if HMRC's business list or the record's income sources have changed. */
  listKey: string
}

export interface HmrcConfirmVatIdentityInput {
  clientId: number
  service?: 'MTD-VAT'
  /** The business name the person was shown, or null when HMRC gave none; refused if HMRC now returns another. */
  businessName: string | null
  /**
   * HMRC's registration date as the person was shown it (`hmrcRegisteredOn`),
   * or null when HMRC gave none; refused if HMRC now returns another. It must
   * be sent when there is no name, because then it is what was shown.
   */
  registeredOn?: string | null
}

/**
 * The values a person is about to save on a client's record, checked against
 * the practice's data before they are (the owner's addition to OD-78, 10 Nov
 * 2026; 07 §27.1, §28). The VAT number goes in and never comes back.
 */
export interface HmrcIdentityChangeInput {
  clientId: number
  /** The edited VAT number as typed, or null when the record will have none. */
  vatNumber: string | null
  name: string
  tradingName: string | null
  vatRegisteredOn: CivilDate | null
}

/** Whether HMRC's stored record for the client still fits the edited values. */
export type HmrcIdentityRecordFit = 'fits' | 'differs' | 'none' | 'otherNumber'

/** What the check found for the edited values; nothing is written and no field holds the VAT number. */
export interface HmrcIdentityChangeCheck {
  clientId: number
  /** Whether the edited VAT number is another number than the stored one (spacing and 'GB' are no change). */
  vatNumberChanged: boolean
  /**
   * `none` when HMRC has returned nothing for the client (it has no HMRC
   * relationship, say), `otherNumber` when the VAT number is changing, so
   * what HMRC returned is another number's.
   */
  hmrcRecord: HmrcIdentityRecordFit
  /** Each fact compared, the edited record beside HMRC, in main's words. */
  facts: HmrcIdentityFact[]
  /** What the person should know before saving; null when there is nothing to say. Never blocks the save. */
  warning: string | null
  /** The other live clients the edited VAT number or name matches, only those this person may open. */
  possibleMatches: HmrcIdentityPossibleMatch[]
  /** How many more there are that this person may not open: counted, never named. */
  otherPossibleMatches: number
  /** The one action main recommends, and its sentence. */
  recommended: HmrcIdentityRecommendation
}

/** Names the client that files for a VAT number more than one live client holds (OD-49). */
export interface HmrcChooseVatFilerInput {
  clientId: number
}

export interface HmrcChooseVatFilerResult {
  /** The client now fed for the VAT number; the others are flagged as VAT group members. */
  filingClientId: number
  message: string
}

// ── The sync: shadow mode, the feed, held changes, the report and coverage ──

/** Who HMRC feeds the deadlines of: nobody (shadow mode), the pilot clients, or every client (07 §29.4, OD-47). */
export type HmrcFeedMode = 'off' | 'pilot' | 'all'
export const HMRC_FEED_MODES: readonly HmrcFeedMode[] = ['off', 'pilot', 'all']

/** What a shadow sign-off covers: the chosen pilot clients, or every client HMRC would feed. */
export type HmrcSignOffScope = 'pilot' | 'all'
export const HMRC_SIGN_OFF_SCOPES: readonly HmrcSignOffScope[] = ['pilot', 'all']

/** A client as the sync's screens name it. */
export interface HmrcClientRef {
  id: number
  code: string
  name: string
}

/** One step a look planned or took, by kind and period end; never a period key. */
export interface HmrcSyncDiffEntry {
  /** The deadline kind, such as `vat_return`. */
  kind: string
  periodEnd: CivilDate
  change: 'added' | 'closed' | 'moved' | 'reversioned' | 'superseded' | 'removed' | 'held'
  dueBefore: CivilDate | null
  dueAfter: CivilDate | null
  statusBefore: string | null
  statusAfter: string | null
}

/** A shadow difference, with the partner's explanation once given. */
export interface HmrcShadowDiffEntry extends HmrcSyncDiffEntry {
  explained: { by: PersonRef; at: string; note: string | null } | null
}

/** A look's counts (07 §29.5). */
export interface HmrcSyncCounts {
  added: number
  closed: number
  moved: number
  reversioned: number
  superseded: number
  removed: number
  flagged: number
  held: number
}

/** One client's line in the shadow ledger: how far it is towards the sign-off. */
export interface HmrcShadowLedgerInfo {
  client: HmrcClientRef
  /** Shadow looks run with the rules and parser in use now. */
  looks: number
  since: string | null
  days: number
  differences: number
  unexplained: number
  ready: boolean
  /** Why it is not ready, in words; null when it is. */
  why: string | null
}

/** A recorded sign-off of shadow mode. */
export interface HmrcSignOffInfo {
  environment: HmrcEnvironmentName
  scope: HmrcSignOffScope
  clients: HmrcClientRef[]
  /** The shadow looks it was given on. */
  runIds: number[]
  by: PersonRef
  at: string
}

/** Settings → HMRC's Sync section (07 §29.4, §29.8, §30.1). */
export interface HmrcSyncStatus {
  environment: HmrcEnvironmentName
  asAt: string
  /** "Synced 312 of 318 clients at 07:42; …", from the latest finished look; null before the first. */
  statusLine: string | null
  lastCompletedAt: string | null
  /** No completed look for more than a working day the app was open. */
  runStale: boolean
  /** Clients authorised for VAT under a connected account, with a usable VAT number. */
  fed: number
  /** Of them, those whose last good sync is more than 2 working days old. */
  amber: HmrcClientRef[]
  needsReconnect: boolean
  stale: boolean
  feed: {
    mode: HmrcFeedMode
    pilot: HmrcClientRef[]
    /** When a change of environment, ARN, parser or rules last returned the setting to `off`. */
    resetAt: string | null
    /** How many rows HMRC made would be frozen if the setting moved to each mode now. */
    frozenIf: Record<HmrcFeedMode, number>
  }
  /** The shadow ledger for the clients with shadow looks or on the pilot list. */
  ledger: HmrcShadowLedgerInfo[]
  /** At least this many days and looks, every difference explained, before a sign-off. */
  needs: { days: number; looks: number }
  /** The sign-offs that count now, oldest first. */
  signOffs: HmrcSignOffInfo[]
  /** The person may sync every client now (managers and partners). */
  canSyncAll: boolean
  /** The person may explain, sign off, move the setting and the pilot, and decide held changes (a partner, with the password). */
  canDecide: boolean
}

/** What one look did (Sync every client now). */
export interface HmrcSyncRunInfo {
  runId: number | null
  /** `refused`: the look didn't start, and `message` says why. */
  outcome: 'completed' | 'stopped' | 'interrupted' | 'held' | 'shadow' | 'refused'
  message: string | null
  /** The clock warning, when HMRC's clock is more than 5 minutes from this computer's. */
  warning: string | null
  counts: HmrcSyncCounts
  clientsDue: number
  clientsDone: number
  /** Clients due the look did not finish: they stay due. */
  putOff: number
  status: HmrcSyncStatus
}

export interface HmrcRefreshClientResult {
  clientId: number
  runId: number | null
  outcome: HmrcSyncRunInfo['outcome']
  message: string | null
  warning: string | null
  /** What the look did for this client (`applied`, `unchanged`, `shadow`, …), or null when it didn't reach it. */
  clientOutcome: 'unchanged' | 'applied' | 'held' | 'shadow' | 'failed' | 'stopped' | null
  /** The steps the look planned or took for the client. */
  diff: HmrcSyncDiffEntry[]
  /** When the next refresh may be asked for. */
  nextRefreshAt: string
}

export interface HmrcShadowDiffQuery {
  /** One client's results; every client's when left out. */
  clientId?: number | null
  /** Only results with a difference not yet explained. */
  unexplainedOnly?: boolean
}

/** One client's shadow result of one look. */
export interface HmrcShadowResultInfo {
  resultId: number
  runId: number
  client: HmrcClientRef
  startedAt: string
  diff: HmrcShadowDiffEntry[]
}

/** *What HMRC would change*, newest look first. */
export interface HmrcShadowDiff {
  environment: HmrcEnvironmentName
  results: HmrcShadowResultInfo[]
  canExplain: boolean
}

export interface HmrcMarkExplainedInput {
  resultId: number
  /** The differences' places in the result's diff; every one when left out. */
  entries?: number[] | null
  note?: string | null
}

export interface HmrcMarkExplainedResult {
  /** How many were marked now (those already explained keep their first explanation). */
  explained: number
  result: HmrcShadowResultInfo
}

export interface HmrcSignOffInput {
  scope: HmrcSignOffScope
  /** The pilot clients to sign off; left out for `all`. */
  clientIds?: number[] | null
}

export interface HmrcSetFeedInput {
  mode: HmrcFeedMode
}

export interface HmrcSetFeedResult {
  mode: HmrcFeedMode
  /** Rows HMRC made that the move froze. */
  frozen: number
  status: HmrcSyncStatus
}

export interface HmrcSetPilotInput {
  add?: number[] | null
  remove?: number[] | null
}

export interface HmrcSetPilotResult {
  added: number
  removed: number
  frozen: number
  status: HmrcSyncStatus
}

/** What the breaker holds for one client. */
export interface HmrcHeldChangeInfo {
  client: HmrcClientRef
  /** HMRC's answers a held look left waiting. */
  answers: number
  runIds: number[]
  /** The steps the held look would have taken. */
  diff: HmrcSyncDiffEntry[]
  /** Deadline changes the per-client breaker held, each in words. */
  steps: Array<{ deadlineId: number; detail: string | null }>
}

/** A rejection still in force for one client: it is not asked again until HMRC's answer or the record changes (OD-71). */
export interface HmrcRejectedChangeInfo {
  client: HmrcClientRef
  /** When the partner rejected (an instant). */
  at: string
  /** The partner's name. */
  by: string
  note: string | null
  /** HMRC's answers the rejection keeps from being held again. */
  answers: number
  /** The deadline changes it keeps from being held again, each in words. */
  steps: Array<{ deadlineId: number; detail: string | null }>
}

export interface HmrcHeldChanges {
  environment: HmrcEnvironmentName
  clients: HmrcHeldChangeInfo[]
  /**
   * The rejections still in force, for "rejected on {date}"; newest first within a client. Optional only so a list
   * drawn before the field existed still reads.
   */
  rejected?: HmrcRejectedChangeInfo[]
  /** A partner may accept or reject (with the password); managers see them read-only. */
  canDecide: boolean
}

export interface HmrcHeldDecisionInput {
  clientId: number
  /** Why, for a rejection. */
  note?: string | null
}

export interface HmrcHeldDecisionResult {
  answers: number
  steps: number
  held: HmrcHeldChanges
}

export interface HmrcSyncReportQuery {
  /** The look; the latest finished one when left out. */
  runId?: number | null
}

/** One obligation the invariant found wrong; never a period key. */
export interface HmrcInvariantFindingInfo {
  client: HmrcClientRef
  periodStart: CivilDate
  periodEnd: CivilDate
  hmrcStatus: 'open' | 'fulfilled'
  problem: 'missing' | 'duplicate' | 'status' | 'historic'
  deadlineIds: number[]
}

export interface HmrcClientReportInfo {
  client: HmrcClientRef
  service: 'MTD-VAT' | 'MTD-IT'
  outcome: NonNullable<HmrcRefreshClientResult['clientOutcome']>
  errorCode: string | null
  calls: number
  obligationsSeen: number
  counts: HmrcSyncCounts
  diff: HmrcSyncDiffEntry[]
}

/** A look's reconciliation report (07 §29.5, §29.8). */
export interface HmrcSyncReportInfo {
  runId: number
  environment: HmrcEnvironmentName
  trigger: string
  startedAt: string
  finishedAt: string | null
  outcome: string
  stopReason: string | null
  counts: HmrcSyncCounts
  clients: HmrcClientReportInfo[]
  clientsDue: number
  clientsDone: number
  stillDue: number
  /** The counts whose run total differs from the sum of the client rows. */
  mismatched: string[]
  clientsAddUp: boolean
  invariant: {
    today: CivilDate
    historyStart: CivilDate
    clientsChecked: number
    obligationsChecked: number
    violations: HmrcInvariantFindingInfo[]
    explained: Array<HmrcInvariantFindingInfo & { because: 'filing_grace' | 'data_issue' | 'plan_problem' }>
  }
  pass: boolean
  statusLine: string
}

export interface HmrcSyncReport {
  /** Null before the first finished look, or for a look that doesn't exist. */
  report: HmrcSyncReportInfo | null
}

/** One client's latest and next period of one kind, or the reason one is missing (07 §29.7). */
export interface HmrcCoverageLineInfo {
  client: HmrcClientRef
  kind: string
  latest: CoveragePeriod | null
  next: CoveragePeriod | null
  reason: string | null
}

/** The coverage tile (07 §29.7, §30.1). */
export interface HmrcSyncCoverage {
  today: CivilDate
  /** Live clients whose services or registers give at least one kind of deadline. */
  clients: number
  lines: HmrcCoverageLineInfo[]
  /** Clients with neither a latest nor a next period of a kind, and no stated reason. */
  unexplained: HmrcClientRef[]
  /** Every fed VAT client: latest HMRC-confirmed, and next HMRC-confirmed or projected beyond HMRC's latest period. */
  fedVat: Array<{ client: HmrcClientRef; latest: CoverageOrigin | null; next: CoverageOrigin | 'projected' | null; ok: boolean }>
  pass: boolean
}

// ── The channels ─────────────────────────────────────────────────────────────

export interface HmrcContract {
  'hmrcConnection.settings': ChannelSpec<void, HmrcSettingsInfo>
  'hmrcConnection.saveSettings': ChannelSpec<HmrcSettingsInput, HmrcSettingsInfo>
  /** Takes in the HMRC block that came with the licence key. Partners, with the password entered again. */
  'hmrcConnection.enterLicenceSecret': ChannelSpec<HmrcLicenceSecretInput, HmrcLicenceSecretResult>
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

  /** The client's authorisation section, from the CRM's record (no call to HMRC). Staff for their own clients. */
  'hmrcAgent.authorisation': ChannelSpec<HmrcClientAuthorisationQuery, HmrcClientAuthorisation>
  /** Sends an authorisation request under a connection and keeps it. Staff for their own clients. */
  'hmrcAgent.request': ChannelSpec<HmrcRequestAuthorisationInput, HmrcRequestAuthorisationResult>
  /** Reads the client's waiting requests from HMRC again. Staff for their own clients. */
  'hmrcAgent.refresh': ChannelSpec<HmrcClientAuthorisationQuery, HmrcClientAuthorisation>
  /** Cancels a request the client has not answered. Staff for their own clients. */
  'hmrcAgent.cancel': ChannelSpec<HmrcCancelRequestInput, HmrcClientAuthorisation>
  /** Asks HMRC, under every connection, whether the practice is authorised. Staff for their own clients. */
  'hmrcAgent.check': ChannelSpec<HmrcCheckAuthorisationInput, HmrcCheckAuthorisationResult>
  /** Ends the practice's authorisation. Partners, with the password entered again. */
  'hmrcAgent.deauthorise': ChannelSpec<HmrcDeauthoriseInput, HmrcDeauthoriseResult>

  /** The client's VAT section, from the record (no call to HMRC). Staff for their own clients. */
  'hmrcVat.client': ChannelSpec<HmrcVatClientQuery, HmrcClientVat>
  /** What the VAT return dialog opens with: the periods, connections and the declaration. Staff for their own clients. */
  'hmrcVat.returnForm': ChannelSpec<HmrcVatClientQuery, HmrcVatReturnForm>
  /** Keeps a prepared return's figures for a period; nothing is sent to HMRC. Staff for their own clients. */
  'hmrcVat.saveDraft': ChannelSpec<HmrcVatSaveDraftInput, HmrcVatReturnDraftInfo>
  /** Files a VAT return. Managers and partners, with the password entered again; an override is a partner's. */
  'hmrcVat.submit': ChannelSpec<HmrcVatSubmitInput, HmrcVatSubmitResult>
  /** Asks HMRC whether a return it didn't answer arrived; never sends one. Managers and partners. */
  'hmrcVat.checkReturn': ChannelSpec<HmrcVatCheckReturnInput, HmrcVatCheckReturnResult>
  /** Checks the client's VAT number with HMRC (onboarding). Staff for their own clients. */
  'hmrcVat.checkNumber': ChannelSpec<HmrcVatCheckNumberInput, HmrcVatNumberCheckResult>

  /** The client's Income Tax section, from the record (no call to HMRC). Staff for their own clients. */
  'hmrcItsa.client': ChannelSpec<HmrcItsaClientQuery, HmrcClientItsa>

  /** The client's Pay now journeys. Staff for their own clients. */
  'hmrcPay.journeys': ChannelSpec<HmrcClientPaymentsQuery, HmrcClientPayments>
  /** Pay now: starts HMRC's payment journey and opens HMRC's page in the browser. Staff for their own clients. */
  'hmrcPay.start': ChannelSpec<HmrcPayNowInput, HmrcPayNowResult>
  /** Reads HMRC's status of a journey once and records it. Staff for their own clients. */
  'hmrcPay.check': ChannelSpec<HmrcPaymentCheckInput, HmrcPaymentCheckResult>

  /** Development builds, the sandbox and partners only (07 §26.5, §30.7). */
  'hmrcSandbox.services': ChannelSpec<void, HmrcTestUserServiceInfo[]>
  'hmrcSandbox.createTestUser': ChannelSpec<HmrcCreateTestUserInput, HmrcTestUserInfo>
  'hmrcSandbox.answerInvitation': ChannelSpec<HmrcAnswerInvitationInput, HmrcInvitationAnswerInfo>
  'hmrcSandbox.scenario': ChannelSpec<void, HmrcSandboxScenarioInfo>
  'hmrcSandbox.setScenario': ChannelSpec<HmrcSetScenarioInput, HmrcSandboxScenarioInfo>

  /** The business HMRC returns for the client's VAT number, beside the record. Staff for their own clients. */
  'hmrcSync.identity': ChannelSpec<HmrcIdentityQuery, HmrcClientIdentity>
  /** Confirms the business HMRC returns is this client, only for the name shown. Managers and partners. */
  'hmrcSync.confirmIdentity': ChannelSpec<HmrcConfirmIdentityInput, HmrcClientIdentity>
  /** Checks the values about to be saved on a client against the practice's data and HMRC's record; writes nothing. Staff for their own clients. */
  'hmrcSync.checkIdentityChange': ChannelSpec<HmrcIdentityChangeInput, HmrcIdentityChangeCheck>
  /** Chooses the client that files for a shared VAT number. Managers and partners. */
  'hmrcSync.chooseVatFiler': ChannelSpec<HmrcChooseVatFilerInput, HmrcChooseVatFilerResult>
  /** What HMRC's record suggests for the client's file; writes nothing. Staff for their own clients. */
  'hmrcSync.suggestions': ChannelSpec<HmrcClientQuery, HmrcClientSuggestions>
  /** Applies one previewed suggestion, once the identity is confirmed. Staff for their own clients. */
  'hmrcSync.applySuggestion': ChannelSpec<HmrcApplySuggestionInput, HmrcClientSuggestions>

  /** Settings → HMRC's Sync section. Managers and partners. */
  'hmrcSync.status': ChannelSpec<void, HmrcSyncStatus>
  /** Sync every client now. Managers and partners. */
  'hmrcSync.syncNow': ChannelSpec<void, HmrcSyncRunInfo>
  /** Refresh one client from HMRC now, at most every 5 minutes. Staff for their own clients. */
  'hmrcSync.refreshClient': ChannelSpec<HmrcClientQuery, HmrcRefreshClientResult>
  /** What HMRC would change, client by client. Managers and partners. */
  'hmrcSync.shadowDiff': ChannelSpec<HmrcShadowDiffQuery | void, HmrcShadowDiff>
  /** Marks differences explained. Partners, with the password entered again. */
  'hmrcSync.markExplained': ChannelSpec<HmrcMarkExplainedInput, HmrcMarkExplainedResult>
  /** Signs off shadow mode, enforced here: 14 days and 10 looks, every difference explained. Partners, with the password. */
  'hmrcSync.signOff': ChannelSpec<HmrcSignOffInput, HmrcSignOffInfo>
  /** HMRC may update deadlines: off, pilot or all. Partners, with the password. */
  'hmrcSync.setFeed': ChannelSpec<HmrcSetFeedInput, HmrcSetFeedResult>
  /** Adds clients to the pilot list or removes them. Partners, with the password. */
  'hmrcSync.setPilot': ChannelSpec<HmrcSetPilotInput, HmrcSetPilotResult>
  /** The changes held for a partner. Managers (read only) and partners. */
  'hmrcSync.held': ChannelSpec<void, HmrcHeldChanges>
  /** Accepts a client's held changes. Partners, with the password. */
  'hmrcSync.acceptHeld': ChannelSpec<HmrcHeldDecisionInput, HmrcHeldDecisionResult>
  /** Rejects a client's held changes. Partners, with the password. */
  'hmrcSync.rejectHeld': ChannelSpec<HmrcHeldDecisionInput, HmrcHeldDecisionResult>
  /** A look's reconciliation report. Managers and partners. */
  'hmrcSync.report': ChannelSpec<HmrcSyncReportQuery | void, HmrcSyncReport>
  /** The coverage tile. Managers and partners. */
  'hmrcSync.coverage': ChannelSpec<void, HmrcSyncCoverage>
}

export const hmrcChannels = {
  'hmrcConnection.settings': { kind: 'read' },
  'hmrcConnection.saveSettings': { kind: 'write' },
  'hmrcConnection.enterLicenceSecret': { kind: 'write' },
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

  'hmrcAgent.authorisation': { kind: 'read' },
  'hmrcAgent.request': { kind: 'write' },
  'hmrcAgent.refresh': { kind: 'write' },
  'hmrcAgent.cancel': { kind: 'write' },
  'hmrcAgent.check': { kind: 'write' },
  'hmrcAgent.deauthorise': { kind: 'write' },

  'hmrcVat.client': { kind: 'read' },
  'hmrcVat.returnForm': { kind: 'read' },
  // Audited once when a draft is first saved and once when another person takes it over (vat-drafts.ts), never per save (OD-68).
  'hmrcVat.saveDraft': { kind: 'write', audited: false },
  'hmrcVat.submit': { kind: 'write' },
  'hmrcVat.checkReturn': { kind: 'write' },
  'hmrcVat.checkNumber': { kind: 'write' },

  'hmrcItsa.client': { kind: 'read' },

  'hmrcPay.journeys': { kind: 'read' },
  'hmrcPay.start': { kind: 'write' },
  'hmrcPay.check': { kind: 'write' },

  'hmrcSandbox.services': { kind: 'read' },
  // Not audited: they change nothing of the practice's; the one row each adds is its call in
  // hmrc_api_log, written as every HMRC read's is (and the test user's sign-in is never stored).
  'hmrcSandbox.createTestUser': { kind: 'write', audited: false },
  'hmrcSandbox.answerInvitation': { kind: 'write', audited: false },
  'hmrcSandbox.scenario': { kind: 'read' },
  'hmrcSandbox.setScenario': { kind: 'write' },

  'hmrcSync.identity': { kind: 'read' },
  'hmrcSync.checkIdentityChange': { kind: 'read' },
  'hmrcSync.confirmIdentity': { kind: 'write' },
  'hmrcSync.chooseVatFiler': { kind: 'write' },
  'hmrcSync.suggestions': { kind: 'read' },
  'hmrcSync.applySuggestion': { kind: 'write' },

  'hmrcSync.status': { kind: 'read' },
  'hmrcSync.syncNow': { kind: 'write' },
  'hmrcSync.refreshClient': { kind: 'write' },
  'hmrcSync.shadowDiff': { kind: 'read' },
  'hmrcSync.markExplained': { kind: 'write' },
  'hmrcSync.signOff': { kind: 'write' },
  'hmrcSync.setFeed': { kind: 'write' },
  'hmrcSync.setPilot': { kind: 'write' },
  'hmrcSync.held': { kind: 'read' },
  'hmrcSync.acceptHeld': { kind: 'write' },
  'hmrcSync.rejectHeld': { kind: 'write' },
  'hmrcSync.report': { kind: 'read' },
  'hmrcSync.coverage': { kind: 'read' }
} as const satisfies ChannelTable<HmrcContract>
