/**
 * IPC handlers for the HMRC integration (07 §26.1, Main process). The rules
 * live in src/main/integrations/hmrc/; each handler checks its input with
 * ./input.ts and names the person signed in.
 *
 * Called from `registerIntegrationsHandlers()` (./integrations.ts), so
 * ./register-all.ts never changes for HMRC. The channels are declared in
 * src/shared/contracts/hmrc.ts and arrive, with their handlers and their
 * access classification, one task at a time (07 §33).
 *
 * Compliance's submission-log channels (`hmrc.list`, `hmrc.get`, `hmrc.save`,
 * `hmrc.delete`) are handled in ./compliance.ts and stay there.
 *
 * `hmrcConnection.*` (P8.14; 07 §26.2, §30.1, §30.7, OD-36, OD-37):
 *
 *   view        settings, status, testConnection, testHeaders, diagnostics:
 *               managers and partners.
 *   change      saveSettings (the credentials and the environment), connect
 *               (and reconnect) and disconnect: partners, with the password
 *               entered again in the last few minutes (requireRecentReauth).
 *               enterLicenceSecret (the HMRC block delivered with the
 *               licence, OD-32 (a), C7.1a) the same way: opened against the
 *               licence key that applies now, its secret sealed; the reply,
 *               the audit entry (a fingerprint) and the log never hold the
 *               secret or the block.
 *   licence     a production connect is refused on the trial, before any key
 *               is entered (OD-37); the sandbox stays open.
 *
 * `hmrcApiLog.*` (P8.16b; 07 §26.3, §30.1, §30.7): list (a page, newest
 * first, filtered by date, API, status, error code and client) and export
 * (every matching entry as CSV where the person chooses, recorded in the
 * audit log): managers and partners.
 *
 * `hmrcAgent.*` (P8.27; 07 §25.1, §30.2, §30.4, §30.7, OD-36): agent
 * authorisation for one client, through integrations/hmrc/relationships.ts.
 *
 *   look        authorisation: the client's requests and relationship rows,
 *               from the record, with no call to HMRC.
 *   work        request, refresh (the client's waiting requests), cancel and
 *               check: staff for the clients assigned to them, managers and
 *               partners for all (assertClientAccess).
 *   end         deauthorise: partners, with the password entered again in
 *               the last few minutes (requireRecentReauth).
 *
 * Each write is refused while the practice is read-only (the registry) and
 * is recorded in the audit log without the identifier. The VRN, NINO,
 * postcode and VAT registration date are checked here, passed to HMRC and
 * never returned; HMRC's named refusals come back as their plain sentence,
 * on the field they concern.
 *
 * `hmrcVat.*` (P8.42; 07 §25.1, §25.4, §28, §30.2, §30.3, §30.7, OD-36,
 * OD-51): the VAT section and the return dialog, through
 * integrations/hmrc/vat-return.ts and vat-check-run.ts.
 *
 *   look        client (the section) and returnForm (the dialog's periods,
 *               connections and the agent declaration with its version,
 *               VAT_AGENT_DECLARATION from vat-return.ts, the one copy):
 *               from the record, no call to HMRC; staff for their own
 *               clients, managers and partners for all.
 *   file        submit: managers and partners, with the password entered
 *               again; while an earlier attempt's outcome isn't known, a
 *               partner's override with the password (submitVatReturn holds
 *               the rules; the declaration's version is checked there).
 *   check       checkReturn (whether a return HMRC didn't answer arrived;
 *               never sends one): managers and partners. checkNumber (the
 *               VAT number check at onboarding, a person's action): staff for
 *               their own clients.
 *
 * `hmrcPay.*` (P8.42; 07 §25.1, §30.2, §30.7, OD-38): journeys, start (*Pay
 * now*: HMRC's checked page opened in the system browser) and check (HMRC's
 * status, read once; the screen calls it on the journeys' pollScheduleMs),
 * through integrations/hmrc/payments-flow.ts; staff for their own clients.
 *
 * `hmrcItsa.*` (P8.82; 07 §25.1, §25.4, §27.3, §30.2, §30.7, OD-36):
 *
 *   look        client (the Income Tax section): the status for this year
 *               and, once HMRC has set it, the next; the businesses; the
 *               quarterly updates and the tax return obligation; from the
 *               record, no call to HMRC; staff for their own clients,
 *               managers and partners for all. Each business carries
 *               HMRC's year-to-date income, expenses and profit or loss
 *               for this tax year once the sync has stored a summary
 *               (itsa_biss; OD-73 (a)), with HMRC's as-at and the same
 *               disclaimer, for main and supporting agents alike; a
 *               business with none carries nothing. The in-year estimate (with
 *               HMRC's disclaimer, ITSA_IN_YEAR_DISCLAIMER), the account
 *               balance and payments and the penalties are read only for a
 *               main agent: for a supporting agent, or a type HMRC hasn't
 *               confirmed, they are null, as the sync never reads them
 *               (07 §27.3). The NINO is never returned, only whether the
 *               record holds one.
 *
 *   draft       saveDraft (P8.45h; OD-68 (a), 07 §30.3) keeps a period's
 *               prepared figures and the client's approval, as far as each
 *               is entered, in the encrypted database, and returnForm brings
 *               each open period's draft back with who prepared it and when.
 *               Staff for their own clients; nothing is sent to HMRC. It is
 *               audited once when a draft is first saved and once when
 *               another person takes it over (vat-drafts.ts), not per save.
 *
 * Every hmrcVat and hmrcPay write is refused while the practice is read-only
 * and recorded in the audit log; no result carries a period key, a token,
 * the VRN or HMRC's payment page address.
 *
 * `hmrcSandbox.*` (P8.18a; 07 §26.5, §29.10, §30.7): the sandbox tools, in
 * the `dev.firstUser` pattern (./auth.ts): a packaged build answers each as
 * if it weren't there (`not_found`), before the role is looked at. In a
 * development build they are a partner's, and only while the environment is
 * the sandbox (Create Test User and Agent Authorisation Test Support exist
 * only there; HmrcClient refuses them in production too). The test user's
 * dummy sandbox sign-in is returned to the partner and never stored. The
 * VAT scenario is held in memory for this database and read by the VAT
 * obligations refresh through sandboxVatScenario().
 *
 * The sync's schedule (P8.60; 07 §27.5, OD-66): registerHmrcHandlers()
 * registers the job `integrations.hmrcSync` (integrations/hmrc/sync/
 * schedule.ts: the hourly look, the first look's wait and catch-up, the time
 * the app is open) and compliance's filed listener, which wakes the schedule
 * for a filed row's first after-filing check. Each look is service.ts's
 * runLook() through the HTTP client, behind the licence gate, the lease on a
 * shared folder and powerMonitor's resume. hmrcSyncSchedule() hands the
 * running schedule to the `hmrcSync.*` channels (P8.63b).
 *
 * `hmrcSync.*`, the client file's part (P8.62a; 07 §27.1, §27.3, §30.2,
 * §30.7, OD-36, OD-40, OD-49), through integrations/hmrc/preview.ts and
 * sync/facts.ts:
 *
 *   look        identity (the business name HMRC returns beside the record,
 *               the facts compared, the warning, the possible matches among
 *               the clients the person may open, the rest counted, and the
 *               recommended action (OD-78 (c)), and the live clients sharing
 *               its VAT number with the one named to file, never the VRN)
 *               and suggestions (what HMRC's record suggests for the file;
 *               writes nothing): staff for their own clients, managers and
 *               partners for all. checkIdentityChange is the same look for
 *               the VAT number, name, trading name and registration date
 *               about to be saved (P8.62o): the number is neither logged
 *               nor sent back. identity takes a service: for `MTD-IT`
 *               (OD-74 (b); P8.83c) it is HMRC's business list beside the
 *               record's income sources and the key of what is shown,
 *               never the NINO or a business id.
 *   apply       applySuggestion: one previewed change, as the person's own,
 *               through the clients domain, only once the identity is
 *               confirmed and only for the value shown; staff for their own
 *               clients.
 *   decide      confirmIdentity (only for the name, or none, and the
 *               registration date shown; neither is written to the record) and chooseVatFiler (the client that
 *               files for a VAT number more than one live client holds):
 *               managers and partners. For `MTD-IT` confirmIdentity takes
 *               the key of the list shown and is refused once HMRC's list
 *               or the record's income sources have changed.
 *
 * Every one of the writes is refused while the practice is read-only and is
 * recorded in the audit log.
 *
 * `hmrcSync.*`, the sync's own part (P8.63b; 07 §29.4, §29.5, §29.7, §30.1,
 * §30.7, OD-36, OD-37, OD-42), through integrations/hmrc/sync/ (schedule.ts,
 * shadow.ts, facts.ts and report.ts), as §30.7 has it:
 *
 *   look        status, shadowDiff, held (read only for managers), report and
 *               coverage: managers and partners.
 *   sync        syncNow (every client due, now): managers and partners;
 *               refreshClient (one client now, at most once every 5
 *               minutes): staff for their own clients. Each runs a look
 *               through the running schedule (a stand-in for this database
 *               before the job starts and in tests), so two never overlap,
 *               and is recorded in the audit log.
 *   decide      markExplained, signOff (14 days and 10 looks with every
 *               difference explained, enforced in shadow.ts), setFeed,
 *               setPilot, acceptHeld and rejectHeld: partners, with the
 *               password entered again in the last few minutes; each is
 *               audited where it changes something.
 *
 * Every write is refused while the practice is read-only (the registry).
 *
 * Removing a person (P8.46b; C9.6, C9.16): `vat_returns.confirmed_by` and
 * `hmrc_payment_journeys.started_by` name a person with no ON DELETE action,
 * so two person-link checks name those rows, in either environment, in the
 * answer before the removal (src/main/auth/person-links.ts).
 *
 * Nothing returned carries a token, the client secret (a development build
 * shows its last four characters) or a raw HMRC body: the main-process
 * types are mapped field by field onto the contract's.
 */
import {
  HMRC_AGENT_SERVICES,
  type HmrcAgentService,
  HMRC_AGENT_TYPES,
  HMRC_ARN,
  HMRC_ENVIRONMENT_NAMES,
  HMRC_INVITATION_ACTIONS,
  HMRC_TEST_USER_TYPES,
  HMRC_VAT_SCENARIOS,
  HMRC_PAYMENT_REGIMES,
  HMRC_SUGGESTION_IDS,
  HMRC_FEED_MODES,
  HMRC_SIGN_OFF_SCOPES,
  type HmrcApiLogEntryInfo,
  type HmrcApiLogExportResult,
  type HmrcApiLogPage,
  type HmrcApiLogQuery,
  type HmrcAuthorisationRequestInfo,
  type HmrcClientAuthorisation,
  type HmrcClientIdentity,
  type HmrcIdentityChangeCheck,
  type HmrcIdentityShare,
  type HmrcClientRef,
  type HmrcClientSuggestions,
  type HmrcHeldChanges,
  type HmrcInvariantFindingInfo,
  type HmrcShadowDiffEntry,
  type HmrcRefreshClientResult,
  type HmrcShadowResultInfo,
  type HmrcSignOffInfo,
  type HmrcSyncCounts,
  type HmrcSyncDiffEntry,
  type HmrcSyncRunInfo,
  type HmrcSyncStatus,
  type HmrcClientPayments,
  type HmrcClientVat,
  type HmrcClientItsa,
  type HmrcItsaBalanceInfo,
  type HmrcItsaBusinessInfo,
  type HmrcItsaEstimateInfo,
  type HmrcItsaPaymentsInfo,
  type HmrcItsaStatusName,
  type HmrcItsaYearToDateInfo,
  type HmrcConnectionInfo,
  type HmrcConnectionRef,
  type HmrcConnectionStatus,
  type HmrcConnectionTest,
  type HmrcDeprecationInfo,
  type HmrcDiagnostics,
  type HmrcHeadersTest,
  type HmrcHeaderVerdictInfo,
  type HmrcInvitationAnswerInfo,
  type HmrcPaymentJourneyInfo,
  type HmrcRelationshipInfo,
  type HmrcSandboxScenarioInfo,
  type HmrcTestUserInfo,
  type HmrcVatNumberCheckResult,
  type HmrcVatReturnDraftInfo,
  type HmrcVatReturnForm,
  type HmrcVatReturnInfo
} from '@shared/contracts/hmrc'
import { compareDates, formatCivilDate, formatInstant, instantToLondonDate, isCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { taxYearEndYear, taxYearEndingIn, taxYearOf } from '@shared/domain/deadlines'
import { vrnForMtd } from '@shared/domain/hmrc/identifiers'
import { VAT_BOXES, type VatBox, type VatReturnBoxes } from '@shared/domain/hmrc/vat-return'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { SEALED } from '../records/clients'
import { decryptField } from '../security/field-crypto'
import { assertClientAccess, requireRole } from '../access/policy'
import { dataPaths } from '../app/paths'
import { runtimeInfo } from '../app/runtime'
import { firmName, registerPersonLinkCheck } from '../auth'
import { requireRecentReauth } from '../auth/reauth'
import { backupPlatform } from '../backup/platform'
import type { Db } from '../db/connection'
import type {
  ClientsRow,
  HmrcApiLogRow,
  HmrcConnectionsRow,
  ItsaBissRow,
  ItsaBusinessesRow,
  ItsaObligationsRow,
  ItsaStatusRow,
  UsersRow,
  VatLiabilitiesRow,
  VatObligationsRow
} from '../db/schema.generated'
import { currentLicenceHash, currentLicenceKey, isReadOnly, licensedFileName } from '../licence/gate'
import { readLease, thisComputer } from '../app/lease'
import { registerJob } from '../jobs'
import { registerDeadlineFiledListener } from '../records/compliance'
import { CSV_BOM, csvLine, londonDayEnd, londonDayStart } from '../records/aml'
import { writeFileAtomic } from '../system/atomic-write'
import { holdBackground } from '../system/mac-conditions'
import {
  AgentAuthorisationAnswerError,
  AgentAuthorisationError,
  normaliseNino,
  normalisePostcode,
  normaliseVrn,
  type AgentClient,
  type DeauthoriseClient
} from '../integrations/hmrc/apis/agent-authorisation'
import { answerInvitation } from '../integrations/hmrc/apis/agent-test-support'
import { PaymentAnswerError } from '../integrations/hmrc/apis/payments'
import { VatAnswerError, VatApiError } from '../integrations/hmrc/apis/vat'
import { VatCheckError } from '../integrations/hmrc/apis/vat-check'
import { createTestUser, listTestUserServices, TEST_USER_SERVICES, TestUserAnswerError, type TestUserService, type TestUserType } from '../integrations/hmrc/apis/test-user'
import { allValidationFeedback, validateHeaders, type FphVerdict } from '../integrations/hmrc/apis/test-fph'
import { testConnection } from '../integrations/hmrc/apis/hello'
import type { HmrcEnvironment } from '../integrations/hmrc/config'
import { disconnectConnection, getConnection, listConnections, saveConnection, type HmrcConnection } from '../integrations/hmrc/connections'
import { checkPaymentJourney, listClientPaymentJourneys, PAY_NOW_LABEL, POLL_SCHEDULE_MS, startPayNow, type PaymentsFlowDeps, type StoredPaymentJourney } from '../integrations/hmrc/payments-flow'
import { buildHeaderSet, HEADERS_BY_METHOD, type HeaderSet, type HeaderSetInput, type Omission } from '../integrations/hmrc/fph/headers'
import { HmrcCallError, HmrcClient, METHOD_FOR_KIND } from '../integrations/hmrc/http/client'
import { HmrcTokenError, signInToHmrc, type HmrcRequest, type HmrcUserTokens, type SignInInput } from '../integrations/hmrc/oauth/authorize'
import { HmrcApplicationTokens, type ApplicationCredentials } from '../integrations/hmrc/oauth/client-credentials'
import { HmrcSignInError } from '../integrations/hmrc/oauth/loopback'
import { HmrcConnectionTokens } from '../integrations/hmrc/oauth/refresh'
import {
  cancelAuthorisationRequest,
  checkAuthorisation,
  deauthorise,
  getStoredInvitation,
  listClientInvitations,
  listClientRelationships,
  refreshInvitation,
  requestAuthorisation,
  type RelationshipDeps,
  type StoredInvitation,
  type StoredRelationship
} from '../integrations/hmrc/relationships'
import { clientId, clientSecret, currentEnvironment, enterLicenceSecret, readSettings, saveSettings } from '../integrations/hmrc/settings'
import { checkClientVatNumber } from '../integrations/hmrc/vat-check-run'
import { listVatReturnDrafts, saveVatReturnDraft, type VatReturnDraft } from '../integrations/hmrc/vat-drafts'
import { nameVatFilingClient, registerHmrcDeadlineFacts } from '../integrations/hmrc'
import {
  applyHmrcSuggestion,
  confirmPreviewedIdentity,
  previewHmrcIdentity,
  previewHmrcUpdates,
  previewIdentityChange,
  type HmrcIdentityChangePreview,
  type HmrcIdentityPreview,
  type HmrcUpdatePreview
} from '../integrations/hmrc/preview'
import { hmrcPlatform } from '../integrations/hmrc/platform'
import { HMRC_AFTER_FILING_LISTENER, HMRC_SYNC_JOB, HmrcRefreshTooSoon, HmrcSyncSchedule, lastRefresh, REFRESH_EVERY_MS, staleness, type ScheduleDeps } from '../integrations/hmrc/sync/schedule'
import { hmrcSyncFetch, ITSA_READ_STATES, leaseGuard, runLook, type LookResult } from '../integrations/hmrc/sync/service'
import { incomeTaxAvailableIn } from '../integrations/hmrc/apis/itsa/individual-details'
import { emit } from '../events'
import { feedsDeadlines, hmrcDeadlineFacts, pilotClients, previewEnvironmentSwitch, previewFeedChange, readFeedSetting, setFeed, setPilot, signOffsThatCount, type FactOptions } from '../integrations/hmrc/sync/facts'
import {
  acceptHeld,
  heldChanges,
  markExplained,
  NOTE_MAX,
  rejectedChanges,
  rejectHeld,
  SHADOW_MIN_DAYS,
  SHADOW_MIN_RUNS,
  shadowDiff,
  shadowLedger,
  signOffShadow,
  type ShadowDiffEntry,
  type ShadowResult,
  type ShadowSignOff
} from '../integrations/hmrc/sync/shadow'
import { hmrcCoverage, reconciliationReport, type InvariantFinding } from '../integrations/hmrc/sync/report'
import type { DiffEntry, StepCounts } from '../integrations/hmrc/sync/ledger'
import {
  VAT_AGENT_DECLARATION,
  VAT_AGENT_DECLARATION_VERSION,
  checkUnsettledReturns,
  listVatReturns,
  submissionBlock,
  submitVatReturn,
  type StoredVatReturn,
  type SubmissionBlock,
  type VatReturnDeps
} from '../integrations/hmrc/vat-return'
import { conflict, invalid, isUserFacingError, notFound, UserFacingError } from './errors'
import { oneOf, optionalBoolean, optionalDate, optionalInteger, optionalOneOf, optionalText, record, requiredDate, requiredId, requiredInteger, requiredText } from './input'
import { handle } from './registry'

/** What a production connect on the trial is told (OD-37). */
export const PRODUCTION_NEEDS_LICENCE =
  'Connecting to HMRC’s live service needs a licence key: the free trial works with HMRC’s sandbox only. A partner or manager can enter a licence key in Settings → Licence.'

/** What a second connect is told while the first waits in the browser. */
export const ALREADY_CONNECTING = 'A sign-in to HMRC is already waiting in the browser. Finish it there, or wait for it to time out, then try again.'

// ── Wiring ───────────────────────────────────────────────────────────────────

/** Tests replace HMRC's sign-in and transport, and say whether the build is a development one. */
export interface HmrcHandlerWiring {
  signIn?: (i: SignInInput) => ReturnType<typeof signInToHmrc>
  request?: HmrcRequest
  headerSet?: (input: HeaderSetInput) => Promise<HeaderSet>
  sleep?: (ms: number) => Promise<void>
  development?: boolean
  /**
   * Tests only: the licence key that applies now (currentLicenceKey from
   * licence/gate.ts when left out, P8.1e). Read by the HMRC block channel
   * (hmrcConnection.enterLicenceSecret, P8.1f) to open the block against.
   */
  licenceKey?: () => string | null
  /**
   * Tests only: the signing keys an HMRC block is checked against (the
   * published ones in licence/public-keys.ts when left out, as
   * LicenceContext.trustedKeys). Read by the HMRC block channel (P8.1f).
   */
  trustedKeys?: Readonly<Record<number, string>>
  /** Tests only: opens HMRC's payment page (the platform's browser when left out). Read by hmrcPay.start. */
  openBrowser?: (url: string) => Promise<void>
  /** Tests only: the documents folder a filed return's receipt is kept in (the data folder's when left out; null for none). */
  documentsRoot?: string | null
  /** Tests only: one look at HMRC for syncNow and refreshClient (service.ts runLook through the HTTP client when left out). */
  syncLook?: ScheduleDeps['look']
}

let wiring: HmrcHandlerWiring = {}

/** Points the handlers at stand-ins (tests); `{}` puts the real ones back. Drops the held tokens. */
export function configureHmrcHandlers(next: HmrcHandlerWiring): void {
  wiring = next
  runtimes = new WeakMap()
}

const isDevelopment = (): boolean => wiring.development ?? !runtimeInfo().packaged

/** The token holders and one client per environment, for one database (the app's, or a test's). */
interface HmrcRuntime {
  userTokens: HmrcConnectionTokens
  applicationTokens: HmrcApplicationTokens
  clients: Map<HmrcEnvironment, HmrcClient>
  /** The sandbox tools' VAT obligations scenario (development builds), null for HMRC's default. */
  vatScenario: string | null
}

let runtimes = new WeakMap<Db, HmrcRuntime>()

function credentialsIn(db: Db): (env: HmrcEnvironment) => ApplicationCredentials | null {
  return (env) => {
    const id = clientId(db, env)
    const secret = clientSecret(db, env)
    return id && secret ? { clientId: id, clientSecret: secret } : null
  }
}

function runtimeFor(db: Db): HmrcRuntime {
  let r = runtimes.get(db)
  if (!r) {
    const credentials = credentialsIn(db)
    r = {
      userTokens: new HmrcConnectionTokens({ db, credentials, request: wiring.request, sleep: wiring.sleep }),
      applicationTokens: new HmrcApplicationTokens({ credentials, request: wiring.request }),
      clients: new Map(),
      vatScenario: null
    }
    runtimes.set(db, r)
  }
  return r
}

function clientFor(db: Db, environment: HmrcEnvironment): HmrcClient {
  const r = runtimeFor(db)
  let c = r.clients.get(environment)
  if (!c) {
    c = new HmrcClient({
      db,
      environment,
      userTokens: r.userTokens,
      applicationTokens: r.applicationTokens,
      request: wiring.request,
      headerSet: wiring.headerSet,
      sleep: wiring.sleep
    })
    r.clients.set(environment, c)
  }
  return c
}

/**
 * Forgets the access tokens held for `db`: every connection's user token and
 * the application tokens, as the database closes (07 §53.6, step 6). The token
 * holders and the clients are kept, so the per-connection lock still stands:
 * the next call refreshes once, and a refresh already in flight is shared by
 * the next caller, never run a second time. A database with nothing held is
 * left as it is. Nothing calls it yet; the closing controller will (P9.31).
 */
export function forgetHmrcAccessTokens(db: Db): void {
  const r = runtimes.get(db)
  if (!r) return
  r.userTokens.forget()
  r.applicationTokens.forget()
}

// ── Views ────────────────────────────────────────────────────────────────────

const VIEW = 'see the HMRC settings'

function personRef(db: Db, id: number | null): HmrcConnectionInfo['connectedBy'] {
  if (id === null) return null
  return (db.prepare('SELECT id, name FROM users WHERE id = ?').get(id) as { id: number; name: string } | undefined) ?? null
}

function connectionInfo(db: Db, c: HmrcConnection): HmrcConnectionInfo {
  return {
    id: c.id,
    environment: c.environment,
    arn: c.arn,
    scopes: [...c.scopes],
    grantedAt: c.grantedAt,
    grantExpiresAt: c.grantExpiresAt,
    authorityEndsOn: instantToLondonDate(c.grantExpiresAt),
    lastRefreshedAt: c.lastRefreshedAt,
    status: c.status,
    connectedBy: personRef(db, c.connectedBy)
  }
}

/** A sign-in is waiting in the browser (one at a time, for the whole app). */
let connecting = false

const isTrial = (): boolean => currentLicenceHash() === null

function status(db: Db, actor: Actor): HmrcConnectionStatus {
  const environment = currentEnvironment(db)
  return {
    environment,
    connections: listConnections(db, environment).map((c) => connectionInfo(db, c)),
    configured: credentialsIn(db)(environment) !== null,
    canConnect: roleAtLeast(actor.role, 'partner'),
    productionNeedsLicence: environment === 'production' && isTrial(),
    connecting
  }
}

/** HMRC's verdict, field by field (no raw body). */
const verdictInfo = (v: FphVerdict): HmrcHeaderVerdictInfo => ({
  code: v.code,
  message: v.message,
  specVersion: v.specVersion,
  headers: v.headers.map((h) => ({ header: h.header, result: h.result, messages: [...h.messages], sent: h.sent }))
})

/** A sign-in or token failure as the screen should see it; anything else is left to the registry. */
function fromHmrc(err: unknown): never {
  if (err instanceof HmrcSignInError) throw new UserFacingError(err.kind === 'port-busy' ? 'conflict' : 'unavailable', err.message)
  if (err instanceof HmrcTokenError) throw new UserFacingError(err.kind === 'not-configured' ? 'invalid' : 'unavailable', err.message)
  if (err instanceof HmrcCallError) throw new UserFacingError('unavailable', err.message)
  throw err
}

/** The deprecations HMRC's answers announced in this environment, newest per API version. */
function deprecations(db: Db, environment: HmrcEnvironment): HmrcDeprecationInfo[] {
  const rows = db
    .prepare(
      `SELECT api, api_version AS version, deprecation, sunset, max(requested_at) AS lastSeenAt FROM hmrc_api_log
       WHERE environment = ? AND (deprecation IS NOT NULL OR sunset IS NOT NULL)
       GROUP BY api, api_version ORDER BY api, api_version`
    )
    .all(environment) as HmrcDeprecationInfo[]
  return rows
}

// ── The API log ──────────────────────────────────────────────────────────────

const LOG_VIEW = 'see the HMRC API log'
const LOG_DEFAULT_LIMIT = 100
const LOG_MAX_LIMIT = 500
const LOG_EXPORT_BATCH = 2000

interface ApiLogQuery {
  environment: HmrcEnvironment
  from: CivilDate | null
  to: CivilDate | null
  api: string | null
  status: number | 'none' | null
  errorCode: string | null
  clientId: number | null
  beforeId: number | null
  limit: number
}

function apiLogQuery(db: Db, req: HmrcApiLogQuery | void | undefined | null): ApiLogQuery {
  const body = req === undefined || req === null ? {} : record(req)
  const from = optionalDate(body.from, 'from', 'The first day')
  const to = optionalDate(body.to, 'to', 'The last day')
  if (from && to && compareDates(from, to) > 0) throw new UserFacingError('invalid', 'The first day is after the last.', 'to')
  const status = body.status === 'none' ? 'none' : optionalInteger(body.status === '' ? null : body.status, 'status', 'The HTTP status', { min: 100, max: 599 })
  const limit = optionalInteger(body.limit, 'limit', 'The number of entries', { min: 1 })
  return {
    environment: optionalOneOf(body.environment, HMRC_ENVIRONMENT_NAMES, 'environment', 'The HMRC environment') ?? currentEnvironment(db),
    from,
    to,
    api: optionalText(body.api, 'api', 'The API', { max: 100 }),
    status,
    errorCode: optionalText(body.errorCode, 'errorCode', 'The error code', { max: 100 }),
    clientId: body.clientId === undefined || body.clientId === null || body.clientId === '' ? null : requiredId(body.clientId, 'clientId', 'The client'),
    beforeId: body.beforeId === undefined || body.beforeId === null ? null : requiredId(body.beforeId, 'beforeId', 'The entry to page from'),
    limit: Math.min(LOG_MAX_LIMIT, limit ?? LOG_DEFAULT_LIMIT)
  }
}

/** The WHERE clause for a query's filters (paging left out), on `l`. */
function apiLogWhere(q: ApiLogQuery): { sql: string; params: unknown[] } {
  const parts = ['l.environment = ?']
  const params: unknown[] = [q.environment]
  if (q.from) {
    parts.push('l.requested_at >= ?')
    params.push(londonDayStart(q.from))
  }
  if (q.to) {
    parts.push('l.requested_at < ?')
    params.push(londonDayEnd(q.to))
  }
  if (q.api !== null) {
    parts.push('l.api = ?')
    params.push(q.api)
  }
  if (q.status === 'none') parts.push('l.status IS NULL')
  else if (q.status !== null) {
    parts.push('l.status = ?')
    params.push(q.status)
  }
  if (q.errorCode !== null) {
    parts.push('l.error_code = ?')
    params.push(q.errorCode)
  }
  if (q.clientId !== null) {
    parts.push('l.client_id = ?')
    params.push(q.clientId)
  }
  return { sql: ` WHERE ${parts.join(' AND ')}`, params }
}

/**
 * A row of the API log as API_LOG_SELECT reads it: the log's own columns,
 * with the connection, person and client joined in (null when gone), and
 * the CHECKed text columns narrowed to their values.
 */
type ApiLogDbRow = Pick<
  HmrcApiLogRow,
  | 'id'
  | 'environment'
  | 'requested_at'
  | 'run_id'
  | 'api'
  | 'api_version'
  | 'method'
  | 'path_template'
  | 'status'
  | 'error_code'
  | 'correlation_id'
  | 'duration_ms'
  | 'attempt'
  | 'connection_method'
  | 'omitted_headers'
  | 'deprecation'
  | 'sunset'
  | 'test_scenario'
> & {
  environment: HmrcEnvironment
  method: HmrcApiLogEntryInfo['method']
  connection_id: HmrcConnectionsRow['id'] | null
  connection_arn: HmrcConnectionsRow['arn'] | null
  user_id: UsersRow['id'] | null
  user_name: UsersRow['name'] | null
  client_id: ClientsRow['id'] | null
  client_code: ClientsRow['code'] | null
  client_name: ClientsRow['name'] | null
}

const API_LOG_SELECT = `SELECT l.id, l.environment, l.requested_at, l.run_id, l.api, l.api_version, l.method, l.path_template, l.status, l.error_code,
    l.correlation_id, l.duration_ms, l.attempt, l.connection_method, l.omitted_headers, l.deprecation, l.sunset, l.test_scenario,
    hc.id AS connection_id, hc.arn AS connection_arn, u.id AS user_id, u.name AS user_name, c.id AS client_id, c.code AS client_code, c.name AS client_name
  FROM hmrc_api_log l
  LEFT JOIN hmrc_connections hc ON hc.id = l.connection_id
  LEFT JOIN users u ON u.id = l.user_id
  LEFT JOIN clients c ON c.id = l.client_id`

function omitted(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown
    return Array.isArray(v) ? v.filter((h): h is string => typeof h === 'string') : []
  } catch {
    return []
  }
}

/** A row, field by field: the stored path template, never a filled-in path. */
const apiLogEntry = (r: ApiLogDbRow): HmrcApiLogEntryInfo => ({
  id: r.id,
  environment: r.environment,
  requestedAt: r.requested_at,
  api: r.api,
  apiVersion: r.api_version,
  method: r.method,
  pathTemplate: r.path_template,
  status: r.status,
  errorCode: r.error_code,
  correlationId: r.correlation_id,
  durationMs: r.duration_ms,
  attempt: r.attempt,
  connectionMethod: r.connection_method,
  omittedHeaders: omitted(r.omitted_headers),
  deprecation: r.deprecation,
  sunset: r.sunset,
  testScenario: r.test_scenario,
  runId: r.run_id,
  connection: r.connection_id !== null && r.connection_arn !== null ? { id: r.connection_id, arn: r.connection_arn } : null,
  person: r.user_id !== null && r.user_name !== null ? { id: r.user_id, name: r.user_name } : null,
  client: r.client_id !== null && r.client_code !== null && r.client_name !== null ? { id: r.client_id, code: r.client_code, name: r.client_name } : null
})

function apiLogPage(db: Db, req: HmrcApiLogQuery | void | undefined | null): HmrcApiLogPage {
  const q = apiLogQuery(db, req)
  const w = apiLogWhere(q)
  const total = (db.prepare(`SELECT count(*) AS n FROM hmrc_api_log l${w.sql}`).get(...w.params) as { n: number }).n
  const paged = q.beforeId === null ? w : { sql: `${w.sql} AND l.id < ?`, params: [...w.params, q.beforeId] }
  const rows = db.prepare(`${API_LOG_SELECT}${paged.sql} ORDER BY l.id DESC LIMIT ?`).all(...paged.params, q.limit + 1) as ApiLogDbRow[]
  const more = rows.length > q.limit
  const entries = rows.slice(0, q.limit).map(apiLogEntry)
  const env = q.environment
  return {
    environment: env,
    entries,
    total,
    nextBeforeId: more && entries.length ? entries[entries.length - 1].id : null,
    apis: db.prepare('SELECT api, count(*) AS count FROM hmrc_api_log WHERE environment = ? GROUP BY api ORDER BY api').all(env) as HmrcApiLogPage['apis'],
    statuses: db.prepare('SELECT status, count(*) AS count FROM hmrc_api_log WHERE environment = ? GROUP BY status ORDER BY status').all(env) as HmrcApiLogPage['statuses'],
    errorCodes: db
      .prepare('SELECT error_code AS errorCode, count(*) AS count FROM hmrc_api_log WHERE environment = ? AND error_code IS NOT NULL GROUP BY error_code ORDER BY error_code')
      .all(env) as HmrcApiLogPage['errorCodes'],
    clients: db
      .prepare(
        `SELECT c.id, c.code, c.name, count(*) AS count FROM hmrc_api_log l JOIN clients c ON c.id = l.client_id
         WHERE l.environment = ? GROUP BY c.id ORDER BY c.name, c.id`
      )
      .all(env) as HmrcApiLogPage['clients']
  }
}

export const API_LOG_CSV_HEADER = [
  'Entry',
  'Sent (UTC)',
  'Sent (UK)',
  'Environment',
  'API',
  'API version',
  'Method',
  'Path (template)',
  'HTTP status',
  'Error code',
  'Correlation id',
  'Duration (ms)',
  'Attempt',
  'Connection method',
  'Headers omitted',
  'Deprecation',
  'Sunset',
  'Test scenario',
  'Sync run',
  'Agent services account',
  'Person',
  'Client code',
  'Client'
] as const

const apiLogCsvRow = (e: HmrcApiLogEntryInfo): unknown[] => [
  e.id,
  e.requestedAt,
  formatInstant(e.requestedAt),
  e.environment,
  e.api,
  e.apiVersion,
  e.method,
  e.pathTemplate,
  e.status ?? 'no answer',
  e.errorCode ?? '',
  e.correlationId ?? '',
  e.durationMs,
  e.attempt,
  e.connectionMethod,
  e.omittedHeaders.join(', '),
  e.deprecation ?? '',
  e.sunset ?? '',
  e.testScenario ?? '',
  e.runId ?? '',
  e.connection?.arn ?? '',
  e.person?.name ?? (e.connectionMethod === 'BATCH_PROCESS_DIRECT' ? 'Background sync' : ''),
  e.client?.code ?? '',
  e.client?.name ?? ''
]

/**
 * Every entry the filters match, newest first, as CSV where the person
 * chooses; written in full and then put in place, so a failure never leaves
 * half a file. The export is recorded in the audit log, as the audit log's is.
 */
async function exportApiLog(db: Db, actor: Actor, req: HmrcApiLogQuery | void | undefined | null, now: Date): Promise<HmrcApiLogExportResult> {
  const q = apiLogQuery(db, req === undefined || req === null ? {} : { ...(record(req) as HmrcApiLogQuery), beforeId: null, limit: undefined })
  const path = await backupPlatform().chooseSavePath({
    title: 'Save the HMRC API log as CSV',
    defaultPath: licensedFileName('HMRC API log', 'csv', firmName(db), now),
    filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }]
  })
  if (!path) return { saved: false, path: null, entries: 0 }
  const w = apiLogWhere(q)
  const page = db.prepare(`${API_LOG_SELECT}${w.sql} AND l.id < ? ORDER BY l.id DESC LIMIT ?`)
  const lines: string[] = [csvLine(API_LOG_CSV_HEADER)]
  let before = Number.MAX_SAFE_INTEGER
  let entries = 0
  for (;;) {
    const rows = page.all(...w.params, before, LOG_EXPORT_BATCH) as ApiLogDbRow[]
    if (!rows.length) break
    for (const r of rows) lines.push(csvLine(apiLogCsvRow(apiLogEntry(r))))
    entries += rows.length
    before = rows[rows.length - 1].id
    if (rows.length < LOG_EXPORT_BATCH) break
  }
  const target = path.toLowerCase().endsWith('.csv') ? path : `${path}.csv`
  writeFileAtomic(target, `${CSV_BOM}${lines.join('\r\n')}\r\n`, { mode: 0o600 })
  const filters = Object.fromEntries(
    Object.entries({ environment: q.environment, from: q.from, to: q.to, api: q.api, status: q.status, errorCode: q.errorCode, clientId: q.clientId }).filter(([, v]) => v !== null)
  )
  recordChange(
    db,
    actor,
    {
      action: 'hmrcApiLog.export',
      entity: 'hmrc_api_log',
      summary: `Saved ${entries === 1 ? '1 entry' : `${entries.toLocaleString('en-GB')} entries`} of the HMRC API log (${q.environment}) as CSV`,
      after: { path: target, entries, filters }
    },
    now
  )
  return { saved: true, path: target, entries }
}

// ── Sandbox tools ────────────────────────────────────────────────────────────

/** What a packaged build answers, as `dev.firstUser` does. */
const NOT_IN_THIS_COPY = 'That isn’t available in this copy of AETERNA CRM.'

/** What a sandbox tool is told while Settings → HMRC is on the live service. */
export const SANDBOX_TOOLS_SANDBOX_ONLY = 'The sandbox tools work only against HMRC’s sandbox. A partner can switch the environment in Settings → HMRC.'

const SANDBOX_TOOLS = 'use the HMRC sandbox tools'

/** Development builds only, then partners only, then the sandbox only (07 §26.5, §30.7). */
function sandboxPartner(db: Db, actor: Actor | null): Actor {
  if (!isDevelopment()) throw new UserFacingError('not_found', NOT_IN_THIS_COPY)
  const partner = requireRole(actor, 'partner', SANDBOX_TOOLS)
  if (currentEnvironment(db) !== 'sandbox') throw new UserFacingError('forbidden', SANDBOX_TOOLS_SANDBOX_ONLY)
  return partner
}

/** HMRC's ids for an authorisation request are letters and digits (`CS5AK7O8FPC43`). */
const INVITATION_ID = /^[A-Za-z0-9]{1,64}$/

function testUserServices(type: TestUserType, value: unknown): TestUserService[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value) || value.length === 0 || value.some((v) => typeof v !== 'string')) {
    throw new UserFacingError('invalid', 'Choose at least one service.', 'services')
  }
  const allowed: readonly string[] = TEST_USER_SERVICES[type]
  const refused = (value as string[]).filter((v) => !allowed.includes(v))
  if (refused.length) throw new UserFacingError('invalid', `A test ${type} can’t be enrolled for ${refused.join(', ')} here.`, 'services')
  return [...new Set(value as TestUserService[])]
}

const scenarioInfo = (db: Db): HmrcSandboxScenarioInfo => ({ vat: runtimeFor(db).vatScenario, vatOptions: HMRC_VAT_SCENARIOS })

/**
 * The `Gov-Test-Scenario` a VAT obligations read sends: the one a partner
 * picked, in a development build against the sandbox; otherwise none.
 */
export function sandboxVatScenario(db: Db): string | null {
  if (!isDevelopment() || currentEnvironment(db) !== 'sandbox') return null
  return runtimes.get(db)?.vatScenario ?? null
}

// ── Agent authorisation ──────────────────────────────────────────────────────

/** What a request or a check is told when the practice holds no connection in the environment. */
export const AGENT_NOT_CONNECTED = 'AETERNA CRM isn’t connected to HMRC. A partner can connect it in Settings → HMRC.'

/** The connection a row was made under, as the screen names it; null once it is removed. */
function connectionRefs(db: Db): (id: number | null) => HmrcConnectionRef | null {
  const seen = new Map<number, HmrcConnectionRef | null>()
  return (id) => {
    if (id === null) return null
    if (!seen.has(id)) {
      const c = getConnection(db, id)
      seen.set(id, c ? { id: c.id, arn: c.arn } : null)
    }
    return seen.get(id) ?? null
  }
}

const requestInfo = (ref: (id: number | null) => HmrcConnectionRef | null, r: StoredInvitation): HmrcAuthorisationRequestInfo => ({
  id: r.id,
  invitationId: r.invitationId,
  service: r.service,
  agentType: r.agentType,
  connection: ref(r.connectionId),
  status: r.status,
  clientLink: r.clientLink,
  expiresOn: r.expiresOn,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt
})

const relationshipInfo = (ref: (id: number | null) => HmrcConnectionRef | null, r: StoredRelationship): HmrcRelationshipInfo => ({
  service: r.service,
  agentType: r.agentType,
  connection: ref(r.connectionId),
  state: r.state,
  stateSince: r.stateSince,
  lastAttemptAt: r.lastAttemptAt,
  lastGoodAt: r.lastGoodAt,
  failuresInARow: r.failuresInARow,
  lastErrorCode: r.lastErrorCode
})

/** The client's authorisation section, field by field from the record: never an identifier or its fingerprint. */
function clientAuthorisation(db: Db, actor: Actor, environment: HmrcEnvironment, client: number): HmrcClientAuthorisation {
  const ref = connectionRefs(db)
  const connections = listConnections(db, environment)
  return {
    environment,
    clientId: client,
    connections: connections.map((c) => ({ id: c.id, arn: c.arn, status: c.status })),
    requests: listClientInvitations(db, environment, client).map((r) => requestInfo(ref, r)),
    relationships: listClientRelationships(db, environment, client).map((r) => relationshipInfo(ref, r)),
    connected: connections.some((c) => c.status === 'connected'),
    canDeauthorise: roleAtLeast(actor.role, 'partner')
  }
}

/** The person may work on the client: staff for their own, managers and partners for all. */
function workOnClient(ctx: { db: Db; actor: Actor | null }, value: unknown): { actor: Actor; clientId: number } {
  const actor = requireRole(ctx.actor, 'staff', 'work on HMRC authorisation')
  const id = requiredId(value, 'clientId', 'The client')
  assertClientAccess(ctx.db, actor, id)
  return { actor, clientId: id }
}

/** A connection of this environment that has not been disconnected. */
function liveConnection(db: Db, environment: HmrcEnvironment, value: unknown): HmrcConnection {
  const id = requiredId(value, 'connectionId', 'The HMRC connection')
  const c = getConnection(db, id)
  if (!c || c.environment !== environment) throw new UserFacingError('not_found', 'That HMRC connection isn’t held in this environment.', 'connectionId')
  if (c.status === 'disconnected') throw new UserFacingError('conflict', 'That HMRC connection has been disconnected. A partner can connect it again in Settings → HMRC.', 'connectionId')
  return c
}

/** Runs one normaliser on a fact, turning its complaint into the field's message. */
function fact(value: unknown, field: string, label: string, normalise: (v: string) => string): string {
  const text = requiredText(value, field, label, { max: 40 })
  try {
    return normalise(text)
  } catch (err) {
    throw new UserFacingError('invalid', err instanceof Error ? err.message : `${label} isn’t valid.`, field)
  }
}

const vrnOf = (body: Record<string, unknown>): string => fact(body.vrn, 'vrn', 'The VAT registration number', normaliseVrn)
const ninoOf = (body: Record<string, unknown>): string => fact(body.nino, 'nino', 'The National Insurance number', normaliseNino)
const postcodeOf = (body: Record<string, unknown>): string => fact(body.postcode, 'postcode', 'The postcode', normalisePostcode)
const serviceOf = (body: Record<string, unknown>) => oneOf(body.service, HMRC_AGENT_SERVICES, 'service', 'The HMRC service')
const agentTypeOf = (body: Record<string, unknown>) => oneOf(body.agentType, HMRC_AGENT_TYPES, 'agentType', 'Main or supporting agent')

/** The known facts for a request (and, with the agent type left to HMRC's answers, for a check). */
function knownFacts(body: Record<string, unknown>, withAgentType: boolean): AgentClient {
  if (serviceOf(body) === 'MTD-VAT') return { service: 'MTD-VAT', vrn: vrnOf(body), vatRegistrationDate: requiredDate(body.vatRegistrationDate, 'vatRegistrationDate', 'The VAT registration date') }
  return { service: 'MTD-IT', nino: ninoOf(body), postcode: postcodeOf(body), agentType: withAgentType ? agentTypeOf(body) : 'main' }
}

const NO_RECORD_NINO = 'The client record has no National Insurance number HMRC would take. Add it to the record, then try again.'

/** The client's NINO from its sealed record, opened here in main only (07 §27.3): never one the window sends. */
function recordNino(db: Db, client: number): string {
  const row = db.prepare('SELECT nino_enc FROM clients WHERE id = ?').get(client) as { nino_enc: string | null } | undefined
  try {
    const nino = decryptField(row?.nino_enc, SEALED.clientNino)
    if (nino !== null) return normaliseNino(nino)
  } catch {
    // A NINO that can't be opened, or isn't HMRC's shape, is refused like a missing one.
  }
  throw new UserFacingError('invalid', NO_RECORD_NINO, 'nino')
}

/** What De-authorise names: the VRN as given, or, for Income Tax, the NINO on the named client's record (any `nino` in the body is ignored). */
function deauthoriseFacts(db: Db, client: number, body: Record<string, unknown>): DeauthoriseClient {
  if (serviceOf(body) === 'MTD-VAT') return { service: 'MTD-VAT', vrn: vrnOf(body) }
  return { service: 'MTD-IT', nino: recordNino(db, client), agentType: agentTypeOf(body) }
}

/** The form field each of HMRC's concerns is about. */
const REFUSAL_FIELD: Record<AgentAuthorisationError['concerns'], Partial<Record<'MTD-VAT' | 'MTD-IT', string>>> = {
  'client-id': { 'MTD-VAT': 'vrn', 'MTD-IT': 'nino' },
  'known-fact': { 'MTD-VAT': 'vatRegistrationDate', 'MTD-IT': 'postcode' },
  agent: {},
  request: {},
  state: {}
}

/** HMRC's named refusal as its plain sentence, on the field it concerns; anything else as fromHmrc() does. */
function fromAgentAuthorisation(err: unknown, service?: 'MTD-VAT' | 'MTD-IT'): never {
  if (err instanceof AgentAuthorisationError) {
    const code = err.concerns === 'client-id' || err.concerns === 'known-fact' ? 'invalid' : err.concerns === 'state' ? 'conflict' : 'unavailable'
    throw new UserFacingError(code, err.message, service ? REFUSAL_FIELD[err.concerns][service] : undefined)
  }
  if (err instanceof AgentAuthorisationAnswerError) throw new UserFacingError('unavailable', err.message)
  fromHmrc(err)
}

const AGENT_SERVICE_LABEL = { 'MTD-VAT': 'VAT', 'MTD-IT': 'Income Tax' } as const

const clientLabel = (db: Db, id: number): string => {
  const c = db.prepare('SELECT code, name FROM clients WHERE id = ?').get(id) as { code: string; name: string } | undefined
  return c ? `${c.name} (${c.code})` : `client ${id}`
}

/** One audit entry for an authorisation action: never the identifier or a known fact. */
function recordAgent(db: Db, actor: Actor, action: string, client: number, summary: string, after: Record<string, unknown>, now: Date): void {
  recordChange(db, actor, { action, entity: 'client', entityId: client, clientId: client, summary: `${summary} for ${clientLabel(db, client)}`, after }, now)
}

function relationshipDeps(db: Db, actor: Actor, environment: HmrcEnvironment, now: () => Date): RelationshipDeps {
  return { db, hmrc: clientFor(db, environment), environment, now, actor }
}

const many = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)
const countFor = (db: Db, sql: string, userId: number): number => (db.prepare(sql).get(userId) as { n: number }).n

// ── VAT ──────────────────────────────────────────────────────────────────────

const VAT_WORK = 'work on a client’s VAT with HMRC'

type ObligationDbRow = Pick<VatObligationsRow, 'id' | 'period_start' | 'period_end' | 'due_date' | 'status' | 'received_on' | 'gone_since' | 'last_seen_at'> & {
  status: 'open' | 'fulfilled'
}

type LiabilityDbRow = Pick<VatLiabilitiesRow, 'id' | 'period_start' | 'period_end' | 'charge_type' | 'original_pence' | 'outstanding_pence' | 'due_date' | 'last_seen_at'>

/** The person may work on the client's VAT: staff for their own, managers and partners for all. */
function vatClient(ctx: { db: Db; actor: Actor | null }, value: unknown): { actor: Actor; clientId: number } {
  const actor = requireRole(ctx.actor, 'staff', VAT_WORK)
  const id = requiredId(value, 'clientId', 'The client')
  assertClientAccess(ctx.db, actor, id)
  return { actor, clientId: id }
}

/** Whether the record's VAT number is one HMRC's MTD paths take, and why not. */
function vatNumberOf(db: Db, client: number): { usable: boolean; problem: string | null } {
  const row = db.prepare('SELECT vat_number FROM clients WHERE id = ?').get(client) as { vat_number: string | null } | undefined
  const r = vrnForMtd(row?.vat_number ?? null)
  return r.ok ? { usable: true, problem: null } : { usable: false, problem: r.reason }
}

const vatReturnInfo = (db: Db, r: StoredVatReturn, period: { period_start: string; period_end: string } | undefined): HmrcVatReturnInfo => ({
  id: r.id,
  obligationId: r.obligationId,
  periodStart: (period?.period_start ?? '') as CivilDate,
  periodEnd: (period?.period_end ?? '') as CivilDate,
  boxes: { ...r.boxes },
  state: r.state,
  processedAt: r.processedAt,
  formBundleNumber: r.formBundleNumber,
  paymentIndicator: r.paymentIndicator,
  chargeRefNumber: r.chargeRefNumber,
  refusalCode: r.refusalCode,
  declarationVersion: r.declarationVersion,
  confirmedBy: personRef(db, r.confirmedBy),
  confirmedAt: r.confirmedAt,
  clientApprovedOn: r.clientApprovedOn,
  clientApprovalMethod: r.clientApprovalMethod,
  clientApprovalDocumentId: r.clientApprovalDocumentId
})

/** The periods of the returns given, by obligation id (dates only, never the period key). */
function periodsOf(db: Db, ids: number[]): Map<number, { period_start: string; period_end: string }> {
  const out = new Map<number, { period_start: string; period_end: string }>()
  const read = db.prepare('SELECT period_start, period_end FROM vat_obligations WHERE id = ?')
  for (const id of new Set(ids)) {
    const p = read.get(id) as { period_start: string; period_end: string } | undefined
    if (p) out.set(id, p)
  }
  return out
}

function returnInfos(db: Db, rows: StoredVatReturn[]): HmrcVatReturnInfo[] {
  const periods = periodsOf(db, rows.map((r) => r.obligationId))
  return rows.map((r) => vatReturnInfo(db, r, periods.get(r.obligationId)))
}

/**
 * The client's VAT feed, as the deadline rules see it (07 §30.2 *HMRC, stale*, OD-48): frozen when stopped or not
 * authorised, with why and the day of its last good sync. Read under the app's fact options, as the rules read it.
 */
function vatFeedState(db: Db, client: number, today: CivilDate, now: Date): HmrcClientVat['feed'] {
  const o = factOptions(now)
  const feed = hmrcDeadlineFacts(db, [client], today, o).get(client)?.hmrc?.vat
  if (!feed || (feed.state !== 'stopped' && feed.state !== 'not_authorised')) return { stopped: false, why: null, since: null }
  const why =
    feed.state === 'not_authorised'
      ? 'The practice isn’t authorised at HMRC for this client’s VAT.'
      : feedsDeadlines(db, now) === 'off'
        ? 'HMRC’s feed of the deadlines is switched off in Settings → HMRC.'
        : 'HMRC no longer feeds this client: its VAT number changed, its identity isn’t confirmed, or it left the pilot list.'
  return { stopped: true, why, since: feed.asAt ?? null }
}

/** The client's VAT section, field by field from the record: never a period key. */
function clientVat(db: Db, actor: Actor, environment: HmrcEnvironment, client: number, now: Date): HmrcClientVat {
  const today = todayInLondon(now)
  const obligations = db
    .prepare('SELECT id, period_start, period_end, due_date, status, received_on, gone_since, last_seen_at FROM vat_obligations WHERE client_id = ? AND environment = ? ORDER BY period_end DESC, id DESC')
    .all(client, environment) as ObligationDbRow[]
  const liabilities = db
    .prepare(
      `SELECT id, period_start, period_end, charge_type, original_pence, outstanding_pence, due_date, last_seen_at FROM vat_liabilities
       WHERE client_id = ? AND environment = ? ORDER BY period_end IS NULL, period_end DESC, id DESC`
    )
    .all(client, environment) as LiabilityDbRow[]
  const payments = db
    .prepare('SELECT id, amount_pence, received_on, last_seen_at FROM vat_payments WHERE client_id = ? AND environment = ? ORDER BY received_on IS NULL, received_on DESC, id DESC')
    .all(client, environment) as Array<{ id: number; amount_pence: number; received_on: string | null; last_seen_at: string }>
  const penalties = db
    .prepare('SELECT active_points, inactive_points, threshold, charges_pence, lpp_posted_pence, lpp_estimated_pence, last_seen_at FROM vat_penalties WHERE client_id = ? AND environment = ?')
    .get(client, environment) as
    | { active_points: number; inactive_points: number; threshold: number | null; charges_pence: number; lpp_posted_pence: number; lpp_estimated_pence: number; last_seen_at: string }
    | undefined
  const info = db
    .prepare('SELECT effective_registration_date, frs_category, frs_start_date, business_name, last_seen_at FROM vat_customer_info WHERE client_id = ? AND environment = ?')
    .get(client, environment) as { effective_registration_date: string | null; frs_category: string | null; frs_start_date: string | null; business_name: string | null; last_seen_at: string } | undefined
  return {
    environment,
    clientId: client,
    vatNumber: vatNumberOf(db, client),
    connected: listConnections(db, environment).some((c) => c.status === 'connected'),
    feed: vatFeedState(db, client, today, now),
    obligations: obligations.map((o) => ({
      id: o.id,
      periodStart: o.period_start,
      periodEnd: o.period_end,
      dueDate: o.due_date,
      status: o.status,
      receivedOn: o.received_on,
      late: o.status === 'open' ? compareDates(o.due_date, today) < 0 : o.received_on !== null && compareDates(o.received_on, o.due_date) > 0,
      ended: compareDates(o.period_end, today) < 0,
      goneSince: o.gone_since,
      lastSeenAt: o.last_seen_at
    })),
    liabilities: liabilities.map((l) => ({
      id: l.id,
      periodStart: l.period_start,
      periodEnd: l.period_end,
      chargeType: l.charge_type,
      originalPence: l.original_pence,
      outstandingPence: l.outstanding_pence,
      dueDate: l.due_date,
      lastSeenAt: l.last_seen_at
    })),
    payments: payments.map((p) => ({ id: p.id, amountPence: p.amount_pence, receivedOn: p.received_on, lastSeenAt: p.last_seen_at })),
    penalties: penalties
      ? {
          activePoints: penalties.active_points,
          inactivePoints: penalties.inactive_points,
          threshold: penalties.threshold,
          chargesPence: penalties.charges_pence,
          lppPostedPence: penalties.lpp_posted_pence,
          lppEstimatedPence: penalties.lpp_estimated_pence,
          lastSeenAt: penalties.last_seen_at
        }
      : null,
    customerInfo: info
      ? { effectiveRegistrationDate: info.effective_registration_date, frsCategory: info.frs_category, frsStartDate: info.frs_start_date, businessName: info.business_name, lastSeenAt: info.last_seen_at }
      : null,
    returns: returnInfos(db, listVatReturns(db, client, environment)),
    canFile: roleAtLeast(actor.role, 'manager'),
    canOverride: roleAtLeast(actor.role, 'partner')
  }
}

const blockWords = (b: SubmissionBlock): { blocked: boolean; blockedMessage: string | null; graceEnds: CivilDate | null } =>
  b.blocked ? { blocked: true, blockedMessage: b.message, graceEnds: b.graceEnds } : { blocked: false, blockedMessage: null, graceEnds: null }

const namedPerson = (id: number | null, name: string | null): { id: number; name: string } | null => (id === null || name === null ? null : { id, name })

/** A kept draft as the dialog sees it: the figures, the approval, and who prepared it and when; never the period key. */
const draftInfo = (d: VatReturnDraft): HmrcVatReturnDraftInfo => ({
  clientId: d.clientId,
  obligationId: d.obligationId,
  boxes: { ...d.boxes },
  approval: { ...d.approval },
  preparedBy: namedPerson(d.preparedBy, d.preparedByName),
  preparedAt: d.createdAt,
  updatedBy: namedPerson(d.updatedBy, d.updatedByName),
  updatedAt: d.updatedAt
})

/** What the VAT return dialog opens with: open, ended periods not filed from here, each with its block and its kept draft (07 §28, §30.3, OD-68). */
function returnForm(db: Db, actor: Actor, environment: HmrcEnvironment, client: number, now: Date): HmrcVatReturnForm {
  const today = todayInLondon(now)
  const open = db
    .prepare(
      `SELECT o.id, o.period_start, o.period_end, o.due_date FROM vat_obligations o
       WHERE o.client_id = ? AND o.environment = ? AND o.status = 'open' AND o.period_end < ?
         AND NOT EXISTS (SELECT 1 FROM vat_returns r WHERE r.obligation_id = o.id AND r.state = 'accepted')
       ORDER BY o.period_end, o.id`
    )
    .all(client, environment, today) as Array<{ id: number; period_start: string; period_end: string; due_date: string }>
  const name = (db.prepare('SELECT name FROM clients WHERE id = ?').get(client) as { name: string } | undefined)?.name ?? ''
  const drafts = new Map(listVatReturnDrafts({ db, environment }, actor, client).map((d) => [d.obligationId, draftInfo(d)]))
  return {
    environment,
    clientId: client,
    clientName: name,
    vatNumber: vatNumberOf(db, client),
    periods: open.map((o) => ({
      obligationId: o.id,
      periodStart: o.period_start,
      periodEnd: o.period_end,
      dueDate: o.due_date,
      ...blockWords(submissionBlock(db, o.id, now)),
      draft: drafts.get(o.id) ?? null
    })),
    connections: listConnections(db, environment).map((c) => ({ id: c.id, arn: c.arn, status: c.status })),
    declaration: { text: VAT_AGENT_DECLARATION, version: VAT_AGENT_DECLARATION_VERSION },
    canFile: roleAtLeast(actor.role, 'manager'),
    canOverride: roleAtLeast(actor.role, 'partner')
  }
}

/** The connection named, or the environment's first connected one when none is. */
function filingConnection(db: Db, environment: HmrcEnvironment, value: unknown): HmrcConnection {
  if (value !== undefined && value !== null) return liveConnection(db, environment, value)
  const c = listConnections(db, environment).find((x) => x.status === 'connected')
  if (!c) throw new UserFacingError('unavailable', AGENT_NOT_CONNECTED)
  return c
}

/** The nine boxes, each whole pence (vat-return.ts checks the rules between them). */
function boxesOf(value: unknown): VatReturnBoxes {
  const body = value === undefined || value === null ? {} : record(value)
  const boxes = {} as VatReturnBoxes
  for (const box of VAT_BOXES) boxes[box] = requiredInteger(body[box], box, `Box ${box.slice(3)}`, { min: -99_999_999_999_99, max: 99_999_999_999_99 })
  return boxes
}

/** A draft's boxes: each given one whole pence, each left out or empty kept empty (vat-drafts.ts checks a given box against HMRC's rules). */
function draftBoxesOf(value: unknown): Partial<Record<VatBox, number | null>> {
  const body = value === undefined || value === null ? {} : record(value)
  const boxes: Partial<Record<VatBox, number | null>> = {}
  for (const box of VAT_BOXES) boxes[box] = optionalInteger(body[box], box, `Box ${box.slice(3)}`, { min: -99_999_999_999_99, max: 99_999_999_999_99 })
  return boxes
}

/** The documents folder a receipt is kept in; none before the data folder is set up. */
function documentsRoot(): string | null {
  if (wiring.documentsRoot !== undefined) return wiring.documentsRoot
  try {
    return dataPaths().documents
  } catch {
    return null
  }
}

function vatDeps(db: Db, environment: HmrcEnvironment, now: () => Date): VatReturnDeps {
  return { db, hmrc: clientFor(db, environment), environment, now, documentsRoot: documentsRoot() }
}

/** HMRC's VAT refusals and answers it couldn't read, as plain sentences; anything else as fromHmrc() does. */
function fromVat(err: unknown): never {
  if (err instanceof VatApiError) throw new UserFacingError('conflict', err.message)
  if (err instanceof VatCheckError) throw new UserFacingError('invalid', err.message, err.meaning === 'target-number' ? 'vat_number' : 'requesterVrn')
  if (err instanceof VatAnswerError || err instanceof PaymentAnswerError) throw new UserFacingError('unavailable', err.message)
  fromHmrc(err)
}

const periodLabel = (db: Db, obligation: number): string => {
  const p = db.prepare('SELECT period_start, period_end FROM vat_obligations WHERE id = ?').get(obligation) as { period_start: string; period_end: string } | undefined
  return p ? `${p.period_start} to ${p.period_end}` : `period ${obligation}`
}

const RETURN_OUTCOME = { accepted: 'accepted by HMRC', refused: 'refused by HMRC', unknown: 'not answered by HMRC' } as const

// ── Income Tax ───────────────────────────────────────────────────────────────

const ITSA_LOOK = 'see a client’s Income Tax at HMRC'

/** HMRC's suggested wording for the in-year estimate's disclaimer (07 §25.4), dated the day HMRC calculated it. */
export const ITSA_IN_YEAR_DISCLAIMER = (calculatedOn: CivilDate): string =>
  `This calculation is only based on information HMRC have received about your income and expenses to ${formatCivilDate(calculatedOn, 'long')}. This may change as we receive further information about you during the tax year.`

/** The person may see the client's Income Tax: staff for their own, managers and partners for all. */
function itsaClient(ctx: { db: Db; actor: Actor | null }, value: unknown): { actor: Actor; clientId: number } {
  const actor = requireRole(ctx.actor, 'staff', ITSA_LOOK)
  const id = requiredId(value, 'clientId', 'The client')
  assertClientAccess(ctx.db, actor, id)
  return { actor, clientId: id }
}

/** A whole number from a stored summary, or null. */
const wholeOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null)
const dateOrNull = (v: unknown): CivilDate | null => (typeof v === 'string' && isCivilDate(v) ? v : null)
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)

function jsonOf(text: string | null): unknown {
  if (text === null) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

const objectOf = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

type ItsaStatusDbRow = Pick<ItsaStatusRow, 'tax_year' | 'status' | 'status_reason' | 'submitted_on' | 'qualifying_income_pence' | 'last_seen_at'> & {
  status: HmrcItsaStatusName
}

type ItsaBusinessDbRow = Pick<
  ItsaBusinessesRow,
  | 'id'
  | 'business_id'
  | 'type_of_business'
  | 'trading_name'
  | 'commencement_date'
  | 'cessation_date'
  | 'accounting_type'
  | 'quarterly_period_type'
  | 'latency_end_date'
  | 'latency_tax_year_1'
  | 'latency_indicator_1'
  | 'latency_tax_year_2'
  | 'latency_indicator_2'
  | 'last_seen_at'
> & {
  type_of_business: HmrcItsaBusinessInfo['typeOfBusiness']
  accounting_type: HmrcItsaBusinessInfo['accountingType']
  quarterly_period_type: HmrcItsaBusinessInfo['quarterlyPeriodType']
  latency_indicator_1: 'annual' | 'quarterly' | null
  latency_indicator_2: 'annual' | 'quarterly' | null
}

type ItsaObligationDbRow = Pick<
  ItsaObligationsRow,
  'id' | 'kind' | 'tax_year' | 'business_id' | 'type_of_business' | 'period_start' | 'period_end' | 'due_date' | 'status' | 'received_on' | 'gone_since' | 'last_seen_at'
> & {
  kind: 'quarterly' | 'tax_return'
  type_of_business: HmrcItsaBusinessInfo['typeOfBusiness'] | null
  status: 'open' | 'fulfilled'
}

/**
 * "Reporting annually until {date}": the latency's end, while it lies ahead
 * and HMRC gives annual reporting for this tax year (or, before the two
 * years it covers, for the first of them).
 */
function annualUntil(b: ItsaBusinessDbRow, today: CivilDate, taxYear: string): CivilDate | null {
  if (b.latency_end_date === null || compareDates(b.latency_end_date, today) < 0) return null
  const indicator =
    b.latency_tax_year_1 === taxYear
      ? b.latency_indicator_1
      : b.latency_tax_year_2 === taxYear
        ? b.latency_indicator_2
        : (taxYearEndYear(b.latency_tax_year_1) ?? 0) > (taxYearEndYear(taxYear) ?? 0)
          ? b.latency_indicator_1
          : null
  return indicator === 'annual' ? b.latency_end_date : null
}

type ItsaBissDbRow = Pick<
  ItsaBissRow,
  'business_id' | 'tax_year' | 'income_pence' | 'expenses_pence' | 'net_profit_pence' | 'net_loss_pence' | 'taxable_profit_pence' | 'taxable_loss_pence' | 'last_seen_at'
>

/**
 * A business's year-to-date figures as the sync last stored them (`itsa_biss`,
 * P8.83g), under the in-year disclaimer dated the London day HMRC was last
 * seen to give them. The same for a main and a supporting agent (07 §25.1).
 */
function yearToDateInfo(r: ItsaBissDbRow): HmrcItsaYearToDateInfo {
  let seenOn: CivilDate
  try {
    seenOn = instantToLondonDate(r.last_seen_at)
  } catch {
    seenOn = todayInLondon()
  }
  return {
    taxYear: r.tax_year,
    incomePence: r.income_pence,
    expensesPence: r.expenses_pence,
    netProfitPence: r.net_profit_pence,
    netLossPence: r.net_loss_pence,
    taxableProfitPence: r.taxable_profit_pence,
    taxableLossPence: r.taxable_loss_pence,
    asAt: r.last_seen_at,
    disclaimer: ITSA_IN_YEAR_DISCLAIMER(seenOn)
  }
}

const businessInfo = (b: ItsaBusinessDbRow, today: CivilDate, taxYear: string, summary: ItsaBissDbRow | undefined): HmrcItsaBusinessInfo => ({
  id: b.id,
  businessId: b.business_id,
  typeOfBusiness: b.type_of_business,
  tradingName: b.trading_name,
  commencementDate: b.commencement_date,
  cessationDate: b.cessation_date,
  accountingType: b.accounting_type,
  quarterlyPeriodType: b.quarterly_period_type,
  reportingAnnuallyUntil: annualUntil(b, today, taxYear),
  latency:
    b.latency_end_date !== null && b.latency_tax_year_1 !== null && b.latency_indicator_1 !== null && b.latency_tax_year_2 !== null && b.latency_indicator_2 !== null
      ? {
          endDate: b.latency_end_date,
          years: [
            { taxYear: b.latency_tax_year_1, reporting: b.latency_indicator_1 },
            { taxYear: b.latency_tax_year_2, reporting: b.latency_indicator_2 }
          ]
        }
      : null,
  ...(summary ? { yearToDate: yearToDateInfo(summary) } : {}),
  lastSeenAt: b.last_seen_at
})

/** Main or supporting, as HMRC confirmed it on a relationship the sync reads; null until confirmed. */
function itsaAgent(db: Db, environment: HmrcEnvironment, client: number): { authorised: boolean; agentType: 'main' | 'supporting' | null } {
  const rows = db
    .prepare(
      `SELECT agent_type FROM hmrc_relationships
       WHERE client_id = ? AND environment = ? AND service = 'MTD-IT' AND connection_id IS NOT NULL AND state IN (${ITSA_READ_STATES.map((x) => `'${x}'`).join(', ')})`
    )
    .all(client, environment) as Array<{ agent_type: 'main' | 'supporting' | null }>
  const agentType = rows.some((r) => r.agent_type === 'main') ? 'main' : rows.some((r) => r.agent_type === 'supporting') ? 'supporting' : null
  return { authorised: rows.length > 0, agentType }
}

/** The latest in-year estimate for the tax year, with HMRC's disclaimer; null before HMRC has calculated one. */
function itsaEstimate(db: Db, environment: HmrcEnvironment, client: number, taxYear: string): HmrcItsaEstimateInfo | null {
  const c = db
    .prepare(
      `SELECT tax_year, calculated_at, outcome, summary FROM itsa_calculations
       WHERE client_id = ? AND environment = ? AND tax_year = ? AND calculation_type = 'in_year' ORDER BY calculated_at DESC, id DESC LIMIT 1`
    )
    .get(client, environment, taxYear) as { tax_year: string; calculated_at: string; outcome: 'processed' | 'error' | null; summary: string | null } | undefined
  if (!c) return null
  const summary = c.summary === null ? null : objectOf(jsonOf(c.summary))
  let calculatedOn = dateOrNull(summary?.calculatedOn)
  if (calculatedOn === null) {
    try {
      calculatedOn = instantToLondonDate(c.calculated_at)
    } catch {
      calculatedOn = todayInLondon()
    }
  }
  return {
    taxYear: c.tax_year,
    calculatedAt: c.calculated_at,
    calculatedOn,
    outcome: c.outcome,
    amounts: summary
      ? {
          totalIncomeReceivedPence: wholeOrNull(summary.totalIncomeReceivedPence),
          totalTaxableIncomePence: wholeOrNull(summary.totalTaxableIncomePence),
          incomeTaxChargedPence: wholeOrNull(summary.incomeTaxChargedPence),
          totalNicsPence: wholeOrNull(summary.totalNicsPence),
          totalIncomeTaxAndNicsDuePence: wholeOrNull(summary.totalIncomeTaxAndNicsDuePence),
          totalTaxDeductedPence: wholeOrNull(summary.totalTaxDeductedPence)
        }
      : null,
    disclaimer: ITSA_IN_YEAR_DISCLAIMER(calculatedOn)
  }
}

/** One part of the Self Assessment account as last read; undefined when it has never been read. */
function accountPart(db: Db, environment: HmrcEnvironment, client: number, part: 'balance_and_transactions' | 'payments_and_allocations') {
  return db.prepare('SELECT summary, details, retrieved_at FROM sa_account_snapshots WHERE client_id = ? AND environment = ? AND part = ?').get(client, environment, part) as
    | { summary: string; details: string; retrieved_at: string }
    | undefined
}

function itsaBalance(db: Db, environment: HmrcEnvironment, client: number): HmrcItsaBalanceInfo | null {
  const row = accountPart(db, environment, client, 'balance_and_transactions')
  if (!row) return null
  const b = objectOf(jsonOf(row.summary))
  const next = Array.isArray(b.nextPaymentsOnAccount) ? b.nextPaymentsOnAccount : []
  return {
    overduePence: wholeOrNull(b.overduePence),
    overdueSince: dateOrNull(b.overdueSince),
    payableNowPence: wholeOrNull(b.payableNowPence),
    payableDueOn: dateOrNull(b.payableDueOn),
    pendingPence: wholeOrNull(b.pendingPence),
    pendingDueOn: dateOrNull(b.pendingDueOn),
    totalBalancePence: wholeOrNull(b.totalBalancePence),
    codedOutPence: wholeOrNull(b.codedOutPence),
    availableCreditPence: wholeOrNull(b.availableCreditPence),
    paymentsOnAccount: next.flatMap((v) => {
      const p = objectOf(v)
      const dueOn = dateOrNull(p.dueOn)
      const outstandingPence = wholeOrNull(p.outstandingPence)
      return dueOn === null || outstandingPence === null ? [] : [{ taxYear: textOrNull(p.taxYear), description: textOrNull(p.description), dueOn, outstandingPence }]
    }),
    retrievedAt: row.retrieved_at
  }
}

function itsaPayments(db: Db, environment: HmrcEnvironment, client: number): HmrcItsaPaymentsInfo | null {
  const row = accountPart(db, environment, client, 'payments_and_allocations')
  if (!row) return null
  const sum = objectOf(jsonOf(row.summary))
  const details = jsonOf(row.details)
  const payments = (Array.isArray(details) ? details : []).map((v) => {
    const p = objectOf(v)
    return { receivedOn: dateOrNull(p.receivedOn), amountPence: wholeOrNull(p.amountPence), method: textOrNull(p.method) }
  })
  payments.sort((a, c) => (c.receivedOn ?? '').localeCompare(a.receivedOn ?? ''))
  return {
    count: wholeOrNull(sum.count) ?? payments.length,
    totalPaidPence: wholeOrNull(sum.totalPaidPence) ?? 0,
    unallocatedPence: wholeOrNull(sum.unallocatedPence) ?? 0,
    payments,
    retrievedAt: row.retrieved_at
  }
}

/** The client's Income Tax section, field by field from the record: never a NINO; the main-agent parts only for a main agent. */
function clientItsa(db: Db, environment: HmrcEnvironment, client: number, now: Date): HmrcClientItsa {
  const today = todayInLondon(now)
  const taxYear = taxYearOf(today)
  const nextTaxYear = taxYearEndingIn((taxYearEndYear(taxYear) ?? 0) + 1)
  const statuses = db
    .prepare('SELECT tax_year, status, status_reason, submitted_on, qualifying_income_pence, last_seen_at FROM itsa_status WHERE client_id = ? AND environment = ? AND tax_year IN (?, ?)')
    .all(client, environment, taxYear, nextTaxYear) as ItsaStatusDbRow[]
  const statusInfo = (year: string): HmrcClientItsa['thisYear'] => {
    const r = statuses.find((x) => x.tax_year === year)
    return r
      ? { taxYear: r.tax_year, status: r.status, statusReason: r.status_reason, submittedOn: r.submitted_on, qualifyingIncomePence: r.qualifying_income_pence, lastSeenAt: r.last_seen_at }
      : null
  }
  const businesses = db
    .prepare(
      `SELECT id, business_id, type_of_business, trading_name, commencement_date, cessation_date, accounting_type, quarterly_period_type,
              latency_end_date, latency_tax_year_1, latency_indicator_1, latency_tax_year_2, latency_indicator_2, last_seen_at
       FROM itsa_businesses WHERE client_id = ? AND environment = ? ORDER BY commencement_date IS NULL, commencement_date, id`
    )
    .all(client, environment) as ItsaBusinessDbRow[]
  const summaries = db
    .prepare(
      `SELECT business_id, tax_year, income_pence, expenses_pence, net_profit_pence, net_loss_pence, taxable_profit_pence, taxable_loss_pence, last_seen_at
       FROM itsa_biss WHERE client_id = ? AND environment = ? AND tax_year = ?`
    )
    .all(client, environment, taxYear) as ItsaBissDbRow[]
  const obligations = db
    .prepare(
      `SELECT id, kind, tax_year, business_id, type_of_business, period_start, period_end, due_date, status, received_on, gone_since, last_seen_at
       FROM itsa_obligations WHERE client_id = ? AND environment = ? ORDER BY period_end DESC, kind, business_id, id DESC`
    )
    .all(client, environment) as ItsaObligationDbRow[]
  const nino = db.prepare('SELECT nino_enc FROM clients WHERE id = ?').get(client) as { nino_enc: string | null } | undefined
  const agent = itsaAgent(db, environment, client)
  const main = agent.agentType === 'main'
  const penalties = main
    ? (db
        .prepare('SELECT active_points, inactive_points, threshold, charges_pence, lpp_posted_pence, lpp_estimated_pence, last_seen_at FROM sa_penalties WHERE client_id = ? AND environment = ?')
        .get(client, environment) as
        | { active_points: number; inactive_points: number; threshold: number | null; charges_pence: number; lpp_posted_pence: number; lpp_estimated_pence: number; last_seen_at: string }
        | undefined)
    : undefined
  return {
    environment,
    clientId: client,
    available: incomeTaxAvailableIn(environment),
    hasNino: (nino?.nino_enc ?? null) !== null,
    authorised: agent.authorised,
    agentType: agent.agentType,
    taxYear,
    thisYear: statusInfo(taxYear),
    nextYear: statusInfo(nextTaxYear),
    businesses: businesses.map((b) =>
      businessInfo(
        b,
        today,
        taxYear,
        summaries.find((y) => y.business_id === b.business_id)
      )
    ),
    obligations: obligations.map((o) => ({
      id: o.id,
      kind: o.kind,
      taxYear: o.tax_year,
      businessId: o.business_id,
      typeOfBusiness: o.type_of_business,
      periodStart: o.period_start,
      periodEnd: o.period_end,
      dueDate: o.due_date,
      status: o.status,
      receivedOn: o.received_on,
      late: o.status === 'open' ? compareDates(o.due_date, today) < 0 : o.received_on !== null && compareDates(o.received_on, o.due_date) > 0,
      goneSince: o.gone_since,
      lastSeenAt: o.last_seen_at
    })),
    estimate: main ? itsaEstimate(db, environment, client, taxYear) : null,
    balance: main ? itsaBalance(db, environment, client) : null,
    payments: main ? itsaPayments(db, environment, client) : null,
    penalties: penalties
      ? {
          activePoints: penalties.active_points,
          inactivePoints: penalties.inactive_points,
          threshold: penalties.threshold,
          chargesPence: penalties.charges_pence,
          lppPostedPence: penalties.lpp_posted_pence,
          lppEstimatedPence: penalties.lpp_estimated_pence,
          lastSeenAt: penalties.last_seen_at
        }
      : null
  }
}

// ── Payments ─────────────────────────────────────────────────────────────────

const journeyInfo = (db: Db, j: StoredPaymentJourney): HmrcPaymentJourneyInfo => ({
  id: j.id,
  regime: j.regime,
  amountPence: j.amountPence,
  status: j.status,
  startedBy: personRef(db, j.startedBy),
  startedAt: j.startedAt,
  statusCheckedAt: j.statusCheckedAt
})

function clientPayments(db: Db, environment: HmrcEnvironment, client: number): HmrcClientPayments {
  return {
    environment,
    clientId: client,
    journeys: listClientPaymentJourneys(db, environment, client)
      .reverse()
      .map((j) => journeyInfo(db, j)),
    payNowLabel: PAY_NOW_LABEL,
    pollScheduleMs: POLL_SCHEDULE_MS
  }
}

function payDeps(db: Db, environment: HmrcEnvironment, now: () => Date): PaymentsFlowDeps {
  return { db, hmrc: clientFor(db, environment), environment, now, ...(wiring.openBrowser ? { openBrowser: wiring.openBrowser } : {}) }
}

const REGIME_LABEL = { Vat: 'VAT', SelfAssessment: 'Self Assessment' } as const

// ── The sync's schedule (P8.60) ──────────────────────────────────────────────

let schedule: HmrcSyncSchedule | null = null

/** The running sync schedule (the `hmrcSync.*` channels, P8.63b), or null before the job starts and in tests. */
export function hmrcSyncSchedule(): HmrcSyncSchedule | null {
  return schedule
}

/** On a shared (network) data folder, whether this PC still holds the lease it held when the job started; null on a local folder. */
function leaseCheck(now: () => Date): (() => boolean) | null {
  try {
    const p = dataPaths()
    if (p.kind !== 'network') return null
    const self = thisComputer()
    const r = readLease(p.root, self, now())
    return r.state === 'own' && r.lease ? leaseGuard(p.root, r.lease, self, now) : () => false
  } catch {
    return null
  }
}

/** Electron's powerMonitor, read once the job starts (never in tests). */
let powerMonitor: { on(e: 'resume', l: () => void): unknown; off(e: 'resume', l: () => void): unknown } | null = null

/** The schedule wired to this database: HMRC through the HTTP client, the licence gate, the lease, powerMonitor's resume and, on a Mac, the offline hold (P9.75h). */
function makeSchedule(db: Db, log: { warn(m: string, d?: unknown): void; error(m: string, d?: unknown): void }, now: () => Date = () => new Date()): HmrcSyncSchedule {
  const lease = leaseCheck(now)
  return new HmrcSyncSchedule({
    db: () => db,
    environment: currentEnvironment,
    deviceId: () => hmrcPlatform().deviceId(),
    readOnly: isReadOnly,
    // On a Mac a scheduled look waits while it is offline (P9.75h, M-068); elsewhere holdBackground is always null.
    mayRunNow: () => holdBackground() === null,
    now,
    log,
    // Each scheduled look also reads the Pay now journeys left in progress (P8.60c, P8.60ca; 07 §25.1, §26.4).
    payments: (d, environment) => payDeps(d, environment, now),
    look:
      wiring.syncLook ??
      ((d, environment, input) =>
      runLook(
        {
          db: d,
          environment,
          fetch: hmrcSyncFetch(clientFor(d, environment)),
          tokens: runtimeFor(d).userTokens,
          now,
          ...(wiring.sleep ? { sleep: wiring.sleep } : {}),
          readOnly: isReadOnly,
          ...(lease ? { lease } : {}),
          onResume: (listener) => {
            powerMonitor?.on('resume', listener)
            return () => powerMonitor?.off('resume', listener)
          },
          pcName: thisComputer().pc,
          appVersion: runtimeInfo().version,
          progress: (p) => {
            try {
              emit('hmrcSync.progressed', p)
            } catch {
              // The window may be closing.
            }
          }
        },
        input
      ))
  })
}

// ── HMRC's suggestions, the identity and the shared VAT number ───────────────

const SYNC_LOOK = 'see what HMRC holds for a client'

/** The service an identity is asked or confirmed for: VAT unless the caller names one. */
const identityService = (body: Record<string, unknown>): HmrcAgentService => optionalOneOf(body.service, HMRC_AGENT_SERVICES, 'service', 'The HMRC service') ?? 'MTD-VAT'

/** The person may look at the client's HMRC record: staff for their own, managers and partners for all. */
function syncClient(ctx: { db: Db; actor: Actor | null }, value: unknown): { actor: Actor; clientId: number } {
  const actor = requireRole(ctx.actor, 'staff', SYNC_LOOK)
  const id = requiredId(value, 'clientId', 'The client')
  assertClientAccess(ctx.db, actor, id)
  return { actor, clientId: id }
}

/** The suggestion's value as the person saw it: text, a whole number or nothing. */
function suggestionValue(value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' && value.length <= 100) return value
  if (typeof value === 'number' && Number.isInteger(value)) return value
  throw invalid('The suggestion’s value wasn’t one this screen shows.', 'value')
}

const suggestionsInfo = (p: HmrcUpdatePreview): HmrcClientSuggestions => ({
  environment: p.environment,
  clientId: p.clientId,
  identityConfirmed: p.identityConfirmed,
  suggestions: p.suggestions.map((s) => ({
    id: s.id,
    label: s.label,
    kind: s.kind,
    problem: s.problem,
    from: s.from,
    to: s.to,
    message: s.message,
    action: s.action,
    value: s.value,
    reminder: s.reminder
  }))
})

/** Why a person can't choose the client that files for a shared VAT number. */
const VAT_FILER_CHOOSERS = 'Only a manager or partner can choose the client that files.'

/** What another client shares with this one, in words. */
const SHARE_WORDS: Record<HmrcIdentityShare, string> = {
  vatNumber: 'the same VAT number',
  name: 'the same name',
  hmrcName: 'the name HMRC gave',
  registrationDate: 'HMRC’s registration date'
}
const sharesText = (shares: readonly HmrcIdentityShare[]): string => {
  const w = shares.map((s) => SHARE_WORDS[s])
  const text = w.length <= 1 ? (w[0] ?? '') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** What an Income Tax possible match shares: it is listed for the NINO alone, which `shares` has no word for. */
const SAME_NINO = 'The same National Insurance number'

/** Whether the person may open the client's file (assertClientAccess, as an answer). */
function mayOpen(db: Db, actor: Actor, id: number): boolean {
  try {
    assertClientAccess(db, actor, id)
    return true
  } catch {
    return false
  }
}

/** The possible matches the person may not open, and a sentence with their names taken out. */
function hiddenMatches(db: Db, actor: Actor, match: HmrcIdentityPreview['match']): { hidden: HmrcIdentityPreview['match']['possibleMatches']; unnamed(text: string): string } {
  const hidden = match.possibleMatches.filter((m) => !mayOpen(db, actor, m.clientId))
  const unnamed = (text: string): string =>
    hidden
      .reduce((t, m) => t.split(m.displayName).join('another client'), text)
      .replace(/(^|\. )another client/g, (_all, lead: string) => `${lead}Another client`)
  return { hidden, unnamed }
}

/**
 * The check of an edit as the screen gets it (the owner's addition to OD-78;
 * P8.62o): the same rule for a possible match the person may not open, and
 * nothing of the VAT number sent in.
 */
const identityChangeInfo = (db: Db, p: HmrcIdentityChangePreview, actor: Actor): HmrcIdentityChangeCheck => {
  const { hidden, unnamed } = hiddenMatches(db, actor, p.match)
  return {
    clientId: p.clientId,
    vatNumberChanged: p.vatNumberChanged,
    hmrcRecord: p.hmrcRecord,
    facts: p.match.facts.map((f) => ({ id: f.id, label: f.label, record: f.record, hmrc: f.hmrc, agreement: f.agreement })),
    warning: p.warning === null ? null : unnamed(p.warning),
    possibleMatches: p.match.possibleMatches
      .filter((m) => !hidden.includes(m))
      .map((m) => ({ id: m.clientId, name: m.displayName, shares: [...m.shares], sharesText: sharesText(m.shares) })),
    otherPossibleMatches: hidden.length,
    recommended: { action: p.match.recommended.action, sentence: unnamed(p.match.recommended.sentence) }
  }
}

/**
 * The identity as the screen gets it (OD-78 (c); P8.62l). A possible match the
 * person may not open is counted, never named: its name is also taken out of
 * the warning and the recommendation, which main wrote with every name in.
 */
const identityInfo = (db: Db, p: HmrcIdentityPreview, actor: Actor): HmrcClientIdentity => {
  const { hidden, unnamed } = hiddenMatches(db, actor, p.match)
  return {
    service: p.service,
    // For Income Tax: HMRC's businesses and the record's income sources, in words only (no business id, no NINO), and the key of what is shown.
    itsa:
      p.itsa === null
        ? null
        : {
            businesses: p.itsa.businesses.map((b) => ({ typeLabel: b.typeLabel, tradingName: b.tradingName, startedOn: b.startedOn, ceasedOn: b.ceasedOn })),
            incomeSources: p.itsa.incomeSources.map((s) => ({ label: s.label, detail: s.detail })),
            feedWaits: p.itsa.feedWaits,
            listKey: p.matchKey
          },
    environment: p.environment,
    clientId: p.clientId,
    clientName: p.clientName,
    hmrcBusinessName: p.hmrcBusinessName,
    seenAt: p.seenAt,
    namesMatch: p.namesMatch,
    confirmed: p.confirmed,
    confirmedAt: p.confirmedAt,
    canConfirm: p.canConfirm,
    reason: p.reason,
    shared:
      p.shared === null
        ? null
        : {
            clients: p.shared.clients.map((c) => ({ id: c.id, name: c.name })),
            filer: p.shared.filer === null ? null : { id: p.shared.filer.id, name: p.shared.filer.name },
            canChoose: roleAtLeast(actor.role, 'manager'),
            reason: roleAtLeast(actor.role, 'manager') ? null : VAT_FILER_CHOOSERS
          },
    basis: p.match.basis,
    hmrcRegisteredOn: p.hmrcRegisteredOn,
    facts: p.match.facts.map((f) => ({ id: f.id, label: f.label, record: f.record, hmrc: f.hmrc, agreement: f.agreement })),
    warning: p.match.warning === null ? null : unnamed(p.match.warning),
    possibleMatches: p.match.possibleMatches
      .filter((m) => !hidden.includes(m))
      .map((m) => ({ id: m.clientId, name: m.displayName, shares: [...m.shares], sharesText: p.service === 'MTD-IT' ? SAME_NINO : sharesText(m.shares) })),
    otherPossibleMatches: hidden.length,
    recommended: { action: p.match.recommended.action, sentence: unnamed(p.match.recommended.sentence) }
  }
}

/** nameVatFilingClient's refusals, which it raises as plain errors, as their sentence. */
const VAT_FILER_REFUSALS = new Set(['The client has no VAT number HMRC’s VAT (MTD) service takes.', 'Only a client the practice acts for now can file.', 'That client does not exist.'])

// ── The sync's own channels (P8.63b) ─────────────────────────────────────────

const SYNC_VIEW = 'see HMRC’s sync'
const SYNC_ALL = 'sync every client with HMRC now'
/** What a sync channel is told when its look couldn't start: one is running, or it failed (the log says why). */
export const LOOK_NOT_STARTED = 'A look at HMRC is already running, or it couldn’t start. Try again in a few minutes.'

/** The facts' options the handlers work under: an installed copy never takes the sandbox's (as registerHmrcDeadlineFacts). */
const factOptions = (now: Date): FactOptions => ({ packaged: !isDevelopment(), now })

/** Names clients by id for the sync's answers. */
function clientRefs(db: Db): (id: number) => HmrcClientRef {
  const get = db.prepare('SELECT id, code, name FROM clients WHERE id = ?')
  return (id) => (get.get(id) as HmrcClientRef | undefined) ?? { id, code: '', name: `Client ${id}` }
}

/** The running schedule, or one for this database when the job hasn't started (and in tests): looks never overlap either way (openRun). */
function scheduleFor(ctx: { db: Db; now(): Date; log: { warn(m: string, d?: unknown): void; error(m: string, d?: unknown): void } }): HmrcSyncSchedule {
  return schedule ?? makeSchedule(ctx.db, ctx.log, () => ctx.now())
}

const countsOf = (c: StepCounts): HmrcSyncCounts => ({
  added: c.added,
  closed: c.closed,
  moved: c.moved,
  reversioned: c.reversioned,
  superseded: c.superseded,
  removed: c.removed,
  flagged: c.flagged,
  held: c.held
})

const diffEntry = (e: DiffEntry): HmrcSyncDiffEntry => ({
  kind: e.kind,
  periodEnd: e.periodEnd as CivilDate,
  change: e.change,
  dueBefore: (e.dueBefore as CivilDate | null) ?? null,
  dueAfter: (e.dueAfter as CivilDate | null) ?? null,
  statusBefore: e.statusBefore ?? null,
  statusAfter: e.statusAfter ?? null
})

const shadowEntry = (e: ShadowDiffEntry): HmrcShadowDiffEntry => ({
  ...diffEntry(e),
  explained: e.explained ? { by: { id: e.explained.by, name: e.explained.byName }, at: e.explained.at, note: e.explained.note } : null
})

const shadowResultInfo = (ref: (id: number) => HmrcClientRef, r: ShadowResult): HmrcShadowResultInfo => ({
  resultId: r.resultId,
  runId: r.runId,
  client: ref(r.clientId),
  startedAt: r.startedAt,
  diff: r.diff.map(shadowEntry)
})

const signOffInfo = (ref: (id: number) => HmrcClientRef, s: ShadowSignOff): HmrcSignOffInfo => ({
  environment: s.environment,
  scope: s.scope,
  clients: s.clientIds.map(ref),
  runIds: [...s.runIds],
  by: { id: s.by, name: s.byName },
  at: s.at
})

/** Settings → HMRC's Sync section: the status line, staleness, the feed setting, the shadow ledger and the sign-offs that count. */
function syncStatus(db: Db, actor: Actor, now: Date): HmrcSyncStatus {
  const environment = currentEnvironment(db)
  const ref = clientRefs(db)
  const o = factOptions(now)
  const feed = readFeedSetting(db, now)
  const stale = staleness(db, environment, now)
  const shadowed = (
    db.prepare(`SELECT DISTINCT client_id AS id FROM hmrc_sync_client_results WHERE environment = ? AND outcome = 'shadow' ORDER BY client_id`).all(environment) as Array<{ id: number }>
  ).map((r) => r.id)
  const ledgerIds = [...new Set([...shadowed, ...pilotClients(db, environment)])].sort((a, b) => a - b)
  return {
    environment,
    asAt: now.toISOString(),
    statusLine: reconciliationReport(db, null, now, o)?.statusLine ?? null,
    lastCompletedAt: stale.lastCompletedAt,
    runStale: stale.runStale,
    fed: stale.fed,
    amber: stale.amber.map(ref),
    needsReconnect: stale.needsReconnect,
    stale: stale.stale,
    feed: {
      mode: feed.mode,
      pilot: feed.pilot.map(ref),
      resetAt: feed.resetAt,
      frozenIf: {
        // Moving to off freezes the same rows as a switch of environment (every feed stops), so Settings → HMRC shows this count before either.
        off: previewEnvironmentSwitch(db, o).frozen,
        pilot: previewFeedChange(db, 'pilot', o).frozen,
        all: previewFeedChange(db, 'all', o).frozen
      }
    },
    ledger: shadowLedger(db, environment, ledgerIds, now).map((l) => ({
      client: ref(l.clientId),
      looks: l.runIds.length,
      since: l.since,
      days: l.days,
      differences: l.differences,
      unexplained: l.unexplained,
      ready: l.ready,
      why: l.why
    })),
    needs: { days: SHADOW_MIN_DAYS, looks: SHADOW_MIN_RUNS },
    signOffs: signOffsThatCount(db, environment).map((s) => signOffInfo(ref, s)),
    canSyncAll: roleAtLeast(actor.role, 'manager'),
    canDecide: roleAtLeast(actor.role, 'partner')
  }
}

/** A look's outcome in words, for the audit log. */
const lookWords = (r: LookResult): string =>
  r.outcome === 'refused' ? `not started: ${r.message ?? 'refused'}` : `${r.outcome}; ${r.totals.added} added, ${r.totals.closed} closed as received, ${r.totals.moved} moved`

const runInfoOf = (r: LookResult): Omit<HmrcSyncRunInfo, 'status'> => ({
  runId: r.runId,
  outcome: r.outcome,
  message: r.message,
  warning: r.warning,
  counts: countsOf(r.totals),
  clientsDue: r.totals.clientsDue,
  clientsDone: r.totals.clientsDone,
  putOff: r.putOff.length
})

/** Places in a shadow result's diff: whole numbers from 0, or null for every one. */
function entryList(value: unknown): number[] | null {
  if (value === null || value === undefined) return null
  if (!Array.isArray(value) || value.length > 1000) throw invalid('Choose the differences from the list.', 'entries')
  return value.map((v) => requiredInteger(v, 'entries', 'A difference', { min: 0 }))
}

/** Client ids, or null for none. */
function clientIdList(value: unknown, field: string): number[] | null {
  if (value === null || value === undefined) return null
  if (!Array.isArray(value) || value.length > 10_000) throw invalid('Choose clients from the list.', field)
  return value.map((v) => requiredId(v, field, 'A client'))
}

const optionalNote = (value: unknown): string | null => optionalText(value, 'note', 'The note', { max: NOTE_MAX })

function heldInfo(db: Db, actor: Actor): HmrcHeldChanges {
  const ref = clientRefs(db)
  return {
    environment: currentEnvironment(db),
    clients: heldChanges(db, actor).map((h) => ({
      client: ref(h.clientId),
      answers: h.snapshots,
      runIds: [...h.runIds],
      diff: h.diff.map(diffEntry),
      steps: h.steps.map((s) => ({ deadlineId: s.deadlineId, detail: s.detail }))
    })),
    // The rejections still in force, for "rejected on {date}" (OD-71).
    rejected: rejectedChanges(db, actor).map((r) => ({
      client: ref(r.clientId),
      at: r.at,
      by: r.byName,
      note: r.note,
      answers: r.snapshots,
      steps: r.steps.map((s) => ({ deadlineId: s.deadlineId, detail: s.detail }))
    })),
    canDecide: roleAtLeast(actor.role, 'partner')
  }
}

const findingInfo = (ref: (id: number) => HmrcClientRef, f: InvariantFinding): HmrcInvariantFindingInfo => ({
  client: ref(f.clientId),
  periodStart: f.periodStart,
  periodEnd: f.periodEnd,
  hmrcStatus: f.hmrcStatus,
  problem: f.problem,
  deadlineIds: [...f.deadlineIds]
})

// ── The handlers ─────────────────────────────────────────────────────────────

export function registerHmrcHandlers(): void {
  // HMRC's obligations reach the deadline rules only through compliance's fact source registry (07 §27.1, P8.59); a packaged build never takes the sandbox's.
  // A plan the breaker holds for another trigger goes to the ledger with this PC's name and the app's version, as a look's run does (P8.61c).
  registerHmrcDeadlineFacts({ packaged: () => !isDevelopment(), pcName: () => thisComputer().pc, appVersion: () => runtimeInfo().version })
  // The sync's schedule (07 §27.5, OD-66, P8.60): the hourly job, and compliance's filed listener waking it for the after-filing check.
  registerJob({
    name: HMRC_SYNC_JOB,
    start(ctx) {
      void import('electron')
        .then((e) => {
          powerMonitor = e.powerMonitor ?? null
        })
        .catch(() => undefined)
      const s = makeSchedule(ctx.db, ctx.log)
      schedule = s
      s.start()
      return () => {
        s.stop()
        if (schedule === s) schedule = null
      }
    }
  })
  registerDeadlineFiledListener(HMRC_AFTER_FILING_LISTENER, (_db, closed, now) => {
    schedule?.noteFiled(closed, now)
  })
  registerPersonLinkCheck({
    id: 'hmrc.vatReturns',
    count: (db, userId) => countFor(db, 'SELECT count(*) AS n FROM vat_returns WHERE confirmed_by = ?', userId),
    describe: (n) => many(n, 'VAT return they confirmed', 'VAT returns they confirmed')
  })
  registerPersonLinkCheck({
    id: 'hmrc.paymentJourneys',
    count: (db, userId) => countFor(db, 'SELECT count(*) AS n FROM hmrc_payment_journeys WHERE started_by = ?', userId),
    describe: (n) => many(n, 'HMRC payment they started', 'HMRC payments they started')
  })

  handle('hmrcConnection.settings', (_req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', VIEW)
    return { ...readSettings(ctx.db, actor, { development: isDevelopment() }), development: isDevelopment() }
  })

  handle('hmrcConnection.saveSettings', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'change the HMRC settings')
    requireRecentReauth(ctx, 'change the HMRC settings')
    const saved = saveSettings(ctx.db, actor, record(req), ctx.now(), { development: isDevelopment() })
    runtimeFor(ctx.db).applicationTokens.forget()
    return { ...saved, development: isDevelopment() }
  })

  handle('hmrcConnection.enterLicenceSecret', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'change the HMRC settings')
    requireRecentReauth(ctx, 'change the HMRC settings')
    const licence = { licenceKey: (wiring.licenceKey ?? currentLicenceKey)(), packaged: !isDevelopment(), trustedKeys: wiring.trustedKeys }
    const taken = enterLicenceSecret(ctx.db, actor, record(req).block, licence, ctx.now(), { development: isDevelopment() })
    // A new secret: the application token made with the old one is dropped.
    if (taken.outcome === 'replaced') runtimeFor(ctx.db).applicationTokens.forget()
    return { outcome: taken.outcome, generation: taken.generation, settings: { ...taken.settings, development: isDevelopment() } }
  })

  handle('hmrcConnection.status', (_req, ctx) => status(ctx.db, requireRole(ctx.actor, 'manager', VIEW)))

  handle('hmrcConnection.connect', async (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'connect AETERNA CRM to HMRC')
    requireRecentReauth(ctx, 'connect AETERNA CRM to HMRC')
    const arn = requiredText(record(req).arn, 'arn', 'The agent reference number', { max: 20 }).replace(/\s+/g, '').toUpperCase()
    if (!HMRC_ARN.test(arn)) throw new UserFacingError('invalid', 'That isn’t an agent reference number: it is a letter, ARN and seven digits, such as XARN1234567.', 'arn')
    const environment = currentEnvironment(ctx.db)
    if (environment === 'production' && isTrial()) throw new UserFacingError('forbidden', PRODUCTION_NEEDS_LICENCE)
    const creds = credentialsIn(ctx.db)(environment)
    if (!creds) throw new UserFacingError('invalid', 'Enter the HMRC client ID and secret in Settings → HMRC first.')
    if (connecting) throw new UserFacingError('conflict', ALREADY_CONNECTING)
    connecting = true
    let tokens: HmrcUserTokens
    try {
      tokens = await (wiring.signIn ?? signInToHmrc)({ environment, ...creds, request: wiring.request, now: ctx.now })
    } catch (err) {
      fromHmrc(err)
    } finally {
      connecting = false
    }
    const now = ctx.now()
    const saved = ctx.db.transaction(() => {
      const c = saveConnection(ctx.db, { environment, arn, scopes: tokens.scopes, refreshToken: tokens.refreshToken, grantedAt: now, connectedBy: actor.id })
      recordChange(
        ctx.db,
        actor,
        {
          action: 'hmrcConnection.connect',
          entity: 'hmrc_connection',
          entityId: c.id,
          summary: `Connected HMRC agent services account ${arn} (${environment})`,
          after: { environment, arn, scopes: c.scopes, grantExpiresAt: c.grantExpiresAt }
        },
        now
      )
      return c
    })()
    runtimeFor(ctx.db).userTokens.remember(saved.id, tokens)
    return connectionInfo(ctx.db, saved)
  })

  handle('hmrcConnection.disconnect', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'disconnect AETERNA CRM from HMRC')
    requireRecentReauth(ctx, 'disconnect AETERNA CRM from HMRC')
    const id = requiredId(record(req).id, 'id', 'The HMRC connection')
    const c = getConnection(ctx.db, id)
    if (!c) throw new UserFacingError('not_found', 'That HMRC connection isn’t held here any more.')
    if (c.status !== 'disconnected') {
      const now = ctx.now()
      ctx.db.transaction(() => {
        disconnectConnection(ctx.db, id, now)
        recordChange(
          ctx.db,
          actor,
          {
            action: 'hmrcConnection.disconnect',
            entity: 'hmrc_connection',
            entityId: id,
            summary: `Disconnected HMRC agent services account ${c.arn} (${c.environment})`,
            before: { status: c.status },
            after: { status: 'disconnected' }
          },
          now
        )
      })()
    }
    runtimeFor(ctx.db).userTokens.forget(id)
    return status(ctx.db, actor)
  })

  handle('hmrcConnection.testConnection', async (req, ctx): Promise<HmrcConnectionTest> => {
    const actor = requireRole(ctx.actor, 'manager', 'test the HMRC connection')
    const environment = currentEnvironment(ctx.db)
    const asked = req === undefined || req === null ? null : optionalInteger(record(req).connectionId, 'connectionId', 'The HMRC connection', { min: 1 })
    let connectionId: number | null = null
    if (asked !== null) {
      const c = getConnection(ctx.db, asked)
      if (!c || c.environment !== environment || c.status === 'disconnected') throw new UserFacingError('not_found', 'That HMRC connection isn’t held in this environment.')
      connectionId = c.id
    } else {
      connectionId = listConnections(ctx.db, environment).find((c) => c.status === 'connected')?.id ?? null
    }
    const checks = await testConnection(clientFor(ctx.db, environment), { kind: 'interactive', userId: actor.id, ...(connectionId !== null ? { connectionId } : {}) })
    return {
      environment,
      connectionId,
      checks: checks.map((c) => ({ endpoint: c.endpoint, path: c.path, result: c.result, message: c.message, outcome: c.outcome, errorCode: c.errorCode, detail: c.detail })),
      testedAt: ctx.now().toISOString()
    }
  })

  handle('hmrcConnection.testHeaders', async (_req, ctx): Promise<HmrcHeadersTest> => {
    const actor = requireRole(ctx.actor, 'manager', 'check the fraud-prevention headers')
    const environment = currentEnvironment(ctx.db)
    const method = METHOD_FOR_KIND.interactive
    const set = await (wiring.headerSet ?? buildHeaderSet)({ environment, method, crmUserId: String(actor.id), now: ctx.now })
    const omitted = new Map<string, Omission>(set.omissions.map((o) => [o.header, o]))
    const local = {
      // Each header the method sends, in KB §C3's order: collected, or why not. Never its value.
      headers: HEADERS_BY_METHOD[method].map((header) => {
        const o = omitted.get(header)
        return { header, collected: !o, reason: o?.reason ?? null, agreed: o?.agreed ?? false }
      }),
      blocked: set.blocked,
      blockedBy: [...set.blockedBy]
    }
    const result: HmrcHeadersTest = {
      environment,
      connectionMethod: method,
      local,
      validation: null,
      feedback: [],
      problem: null,
      developerHubLink: environment === 'production',
      testedAt: ctx.now().toISOString()
    }
    if (environment !== 'sandbox') return result
    const client = clientFor(ctx.db, environment)
    try {
      result.validation = verdictInfo(await validateHeaders(client, { kind: 'interactive', userId: actor.id }))
      result.feedback = (await allValidationFeedback(client, { kind: 'interactive', userId: actor.id })).map((f) => ({
        api: f.api,
        nothingHeld: f.nothingHeld,
        requests: f.requests.map((r) => ({ ...verdictInfo(r), path: r.path, method: r.method, requestTimestamp: r.requestTimestamp }))
      }))
    } catch (err) {
      if (!(err instanceof HmrcCallError)) throw err
      result.problem = err.message
    }
    return result
  })

  handle('hmrcConnection.diagnostics', (_req, ctx): HmrcDiagnostics => {
    requireRole(ctx.actor, 'manager', VIEW)
    const environment = currentEnvironment(ctx.db)
    const now = ctx.now()
    const today = todayInLondon(now)
    // A London day is at most 25 hours long: read the last 26 and keep today's.
    const since = new Date(now.getTime() - 26 * 3_600_000).toISOString()
    const recent = ctx.db.prepare('SELECT requested_at AS at, status FROM hmrc_api_log WHERE environment = ? AND requested_at >= ?').all(environment, since) as { at: string; status: number | null }[]
    const todays = recent.filter((r) => instantToLondonDate(r.at) === today)
    return {
      environment,
      requestsToday: todays.length,
      throttledToday: todays.filter((r) => r.status === 429).length,
      deprecations: deprecations(ctx.db, environment),
      asAt: now.toISOString()
    }
  })

  handle('hmrcApiLog.list', (req, ctx) => {
    requireRole(ctx.actor, 'manager', LOG_VIEW)
    return apiLogPage(ctx.db, req)
  })

  handle('hmrcApiLog.export', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'export the HMRC API log')
    return exportApiLog(ctx.db, actor, req, ctx.now())
  })

  handle('hmrcAgent.authorisation', (req, ctx) => {
    const { actor, clientId: client } = workOnClient(ctx, record(req).clientId)
    return clientAuthorisation(ctx.db, actor, currentEnvironment(ctx.db), client)
  })

  handle('hmrcAgent.request', async (req, ctx) => {
    const body = record(req)
    const { actor, clientId: client } = workOnClient(ctx, body.clientId)
    const environment = currentEnvironment(ctx.db)
    const connection = liveConnection(ctx.db, environment, body.connectionId)
    const facts = knownFacts(body, true)
    let r: Awaited<ReturnType<typeof requestAuthorisation>>
    try {
      r = await requestAuthorisation(relationshipDeps(ctx.db, actor, environment, ctx.now), { connectionId: connection.id, clientId: client, facts }, { kind: 'interactive', userId: actor.id })
    } catch (err) {
      fromAgentAuthorisation(err, facts.service)
    }
    const inv = r.invitation
    recordAgent(
      ctx.db,
      actor,
      'hmrcAgent.request',
      client,
      `${r.recovered ? 'Recovered the waiting' : 'Sent an'} HMRC authorisation request for ${AGENT_SERVICE_LABEL[inv.service]}${inv.service === 'MTD-IT' ? ` (${inv.agentType} agent)` : ''} under ${connection.arn}`,
      { environment, connectionId: connection.id, service: inv.service, agentType: inv.agentType, invitationId: inv.invitationId, status: inv.status, expiresOn: inv.expiresOn, recovered: r.recovered },
      ctx.now()
    )
    return { request: requestInfo(connectionRefs(ctx.db), inv), recovered: r.recovered, authorisation: clientAuthorisation(ctx.db, actor, environment, client) }
  })

  handle('hmrcAgent.refresh', async (req, ctx) => {
    const { actor, clientId: client } = workOnClient(ctx, record(req).clientId)
    const environment = currentEnvironment(ctx.db)
    const live = new Set(listConnections(ctx.db, environment).map((c) => c.id))
    const waiting = listClientInvitations(ctx.db, environment, client).filter((r) => (r.status === 'pending' || r.status === 'partialauth') && r.connectionId !== null && live.has(r.connectionId))
    const deps = relationshipDeps(ctx.db, actor, environment, ctx.now)
    let refreshed = 0
    let failure: unknown = null
    for (const row of waiting) {
      try {
        await refreshInvitation(deps, row.id, { kind: 'interactive', userId: actor.id })
        refreshed++
      } catch (err) {
        failure ??= err
      }
    }
    // Every waiting request failed to refresh: say why. One that did is worth showing with the rest kept as they were.
    if (failure !== null && refreshed === 0) fromAgentAuthorisation(failure)
    if (waiting.length > 0) {
      recordAgent(ctx.db, actor, 'hmrcAgent.refresh', client, `Read ${refreshed === 1 ? '1 waiting HMRC authorisation request' : `${refreshed} waiting HMRC authorisation requests`} again`, { environment, refreshed, failed: waiting.length - refreshed }, ctx.now())
    }
    return clientAuthorisation(ctx.db, actor, environment, client)
  })

  handle('hmrcAgent.cancel', async (req, ctx) => {
    const id = requiredId(record(req).id, 'id', 'The authorisation request')
    const environment = currentEnvironment(ctx.db)
    const stored = getStoredInvitation(ctx.db, id)
    if (!stored || stored.environment !== environment) throw new UserFacingError('not_found', 'That authorisation request isn’t on record in this environment.')
    const { actor, clientId: client } = workOnClient(ctx, stored.clientId)
    if (stored.connectionId === null) throw new UserFacingError('conflict', 'The HMRC connection this request was sent from has been removed, so it can’t be cancelled here.')
    liveConnection(ctx.db, environment, stored.connectionId)
    let after: StoredInvitation
    try {
      after = await cancelAuthorisationRequest(relationshipDeps(ctx.db, actor, environment, ctx.now), id, { kind: 'interactive', userId: actor.id })
    } catch (err) {
      fromAgentAuthorisation(err, stored.service)
    }
    recordAgent(
      ctx.db,
      actor,
      'hmrcAgent.cancel',
      client,
      `Cancelled the HMRC authorisation request for ${AGENT_SERVICE_LABEL[stored.service]}`,
      { environment, invitationId: stored.invitationId, status: after.status },
      ctx.now()
    )
    return clientAuthorisation(ctx.db, actor, environment, client)
  })

  handle('hmrcAgent.check', async (req, ctx) => {
    const body = record(req)
    const { actor, clientId: client } = workOnClient(ctx, body.clientId)
    const environment = currentEnvironment(ctx.db)
    const facts = knownFacts(body, false)
    if (listConnections(ctx.db, environment).length === 0) throw new UserFacingError('unavailable', AGENT_NOT_CONNECTED)
    let r: Awaited<ReturnType<typeof checkAuthorisation>>
    try {
      r = await checkAuthorisation(relationshipDeps(ctx.db, actor, environment, ctx.now), { clientId: client, facts }, { kind: 'interactive', userId: actor.id })
    } catch (err) {
      fromAgentAuthorisation(err, facts.service)
    }
    recordAgent(
      ctx.db,
      actor,
      'hmrcAgent.check',
      client,
      `Checked HMRC authorisation for ${AGENT_SERVICE_LABEL[facts.service]}`,
      { environment, service: facts.service, state: r.state, connectionId: r.connectionId, agentType: r.agentType },
      ctx.now()
    )
    return { state: r.state, connectionId: r.connectionId, agentType: r.agentType, authorisation: clientAuthorisation(ctx.db, actor, environment, client) }
  })

  handle('hmrcAgent.deauthorise', async (req, ctx) => {
    const body = record(req)
    const partner = requireRole(ctx.actor, 'partner', 'de-authorise a client at HMRC')
    const { clientId: client } = workOnClient(ctx, body.clientId)
    requireRecentReauth(ctx, 'de-authorise a client at HMRC')
    const environment = currentEnvironment(ctx.db)
    const connection = liveConnection(ctx.db, environment, body.connectionId)
    const facts = deauthoriseFacts(ctx.db, client, body)
    let result: Awaited<ReturnType<typeof deauthorise>>
    try {
      result = await deauthorise(relationshipDeps(ctx.db, partner, environment, ctx.now), { connectionId: connection.id, clientId: client, client: facts }, { kind: 'interactive', userId: partner.id })
    } catch (err) {
      fromAgentAuthorisation(err, facts.service)
    }
    recordAgent(
      ctx.db,
      partner,
      'hmrcAgent.deauthorise',
      client,
      `${result === 'deauthorised' ? 'Ended' : 'Recorded the end of'} the practice’s HMRC authorisation for ${AGENT_SERVICE_LABEL[facts.service]}${facts.service === 'MTD-IT' ? ` (${facts.agentType} agent)` : ''} under ${connection.arn}`,
      { environment, connectionId: connection.id, service: facts.service, result },
      ctx.now()
    )
    return { result, authorisation: clientAuthorisation(ctx.db, partner, environment, client) }
  })

  handle('hmrcVat.client', (req, ctx) => {
    const { actor, clientId: client } = vatClient(ctx, record(req).clientId)
    return clientVat(ctx.db, actor, currentEnvironment(ctx.db), client, ctx.now())
  })

  handle('hmrcVat.returnForm', (req, ctx) => {
    const { actor, clientId: client } = vatClient(ctx, record(req).clientId)
    return returnForm(ctx.db, actor, currentEnvironment(ctx.db), client, ctx.now())
  })

  handle('hmrcVat.saveDraft', (req, ctx) => {
    const body = record(req)
    const { actor, clientId: client } = vatClient(ctx, body.clientId)
    const obligationId = requiredId(body.obligationId, 'obligationId', 'The VAT period')
    const boxes = draftBoxesOf(body.boxes)
    const approval = body.approval === undefined || body.approval === null ? {} : record(body.approval)
    // The audit entry (once per draft, once per change of preparer) is written with the draft, in its transaction.
    const draft = saveVatReturnDraft({ db: ctx.db, environment: currentEnvironment(ctx.db), now: ctx.now }, actor, {
      clientId: client,
      obligationId,
      boxes,
      approval: {
        approvedOn: optionalDate(approval.approvedOn, 'approval.approvedOn', 'The date the client approved the figures'),
        method: optionalText(approval.method, 'approval.method', 'How the client approved the figures', { max: 200 }),
        documentId: approval.documentId === undefined || approval.documentId === null ? null : requiredId(approval.documentId, 'approval.documentId', 'The approval document')
      }
    })
    return draftInfo(draft)
  })

  handle('hmrcVat.submit', async (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'file a VAT return with HMRC')
    const body = record(req)
    const client = requiredId(body.clientId, 'clientId', 'The client')
    assertClientAccess(ctx.db, actor, client)
    const obligationId = requiredId(body.obligationId, 'obligationId', 'The VAT period')
    const environment = currentEnvironment(ctx.db)
    const connection = filingConnection(ctx.db, environment, body.connectionId)
    const boxes = boxesOf(body.boxes)
    if (body.approval === undefined || body.approval === null) throw new UserFacingError('invalid', 'Record when and how the client approved these figures before the declaration.', 'approval')
    const approval = record(body.approval)
    const declaration = body.declaration === undefined || body.declaration === null ? null : record(body.declaration)
    const override = optionalBoolean(body.override, 'override', 'Sending while an earlier attempt isn’t settled') ?? false
    const input = {
      connectionId: connection.id,
      clientId: client,
      obligationId,
      boxes,
      approval: {
        approvedOn: requiredDate(approval.approvedOn, 'approval.approvedOn', 'The date the client approved the figures'),
        method: requiredText(approval.method, 'approval.method', 'How the client approved the figures', { max: 200 }),
        documentId: approval.documentId === undefined || approval.documentId === null ? null : requiredId(approval.documentId, 'approval.documentId', 'The approval document')
      },
      declaration: {
        confirmed: optionalBoolean(declaration?.confirmed, 'declaration', 'The declaration') === true,
        version: optionalText(declaration?.version, 'declaration', 'The declaration’s version', { max: 40 }) ?? ''
      },
      override
    }
    let r: Awaited<ReturnType<typeof submitVatReturn>>
    try {
      r = await submitVatReturn(vatDeps(ctx.db, environment, ctx.now), actor, ctx, input)
    } catch (err) {
      fromVat(err)
    }
    recordChange(
      ctx.db,
      actor,
      {
        action: 'hmrcVat.submit',
        entity: 'vat_return',
        entityId: r.vatReturn.id,
        clientId: client,
        summary: `Sent the VAT return for ${periodLabel(ctx.db, obligationId)} for ${clientLabel(ctx.db, client)} under ${connection.arn}: ${RETURN_OUTCOME[r.state]}`,
        after: { environment, connectionId: connection.id, obligationId, state: r.state, refusalCode: r.vatReturn.refusalCode, override }
      },
      ctx.now()
    )
    return {
      state: r.state,
      vatReturn: returnInfos(ctx.db, [r.vatReturn])[0],
      message: r.message,
      deadlineNote: r.deadlineNote,
      receiptDocumentId: r.receiptDocumentId,
      heldBoxes: r.heldBoxes ? { ...r.heldBoxes } : null
    }
  })

  handle('hmrcVat.checkReturn', async (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'check a VAT return sent to HMRC')
    const body = record(req)
    const obligationId = requiredId(body.obligationId, 'obligationId', 'The VAT period')
    const environment = currentEnvironment(ctx.db)
    const held = ctx.db.prepare('SELECT client_id, environment FROM vat_obligations WHERE id = ?').get(obligationId) as { client_id: number; environment: string } | undefined
    if (!held || held.environment !== environment) throw new UserFacingError('not_found', 'That VAT period isn’t held in this environment.')
    assertClientAccess(ctx.db, actor, held.client_id)
    const connection = filingConnection(ctx.db, environment, body.connectionId)
    let r: Awaited<ReturnType<typeof checkUnsettledReturns>>
    try {
      r = await checkUnsettledReturns(vatDeps(ctx.db, environment, ctx.now), actor, { connectionId: connection.id, obligationId })
    } catch (err) {
      fromVat(err)
    }
    recordChange(
      ctx.db,
      actor,
      {
        action: 'hmrcVat.checkReturn',
        entity: 'vat_obligation',
        entityId: obligationId,
        clientId: held.client_id,
        summary: `Checked with HMRC whether the VAT return for ${periodLabel(ctx.db, obligationId)} arrived for ${clientLabel(ctx.db, held.client_id)}`,
        after: { environment, connectionId: connection.id, hmrcStatus: r.hmrcStatus, settled: r.settled.map((x) => x.id), blocked: r.block.blocked }
      },
      ctx.now()
    )
    return { hmrcStatus: r.hmrcStatus, settled: returnInfos(ctx.db, r.settled), ...blockWords(r.block), vat: clientVat(ctx.db, actor, environment, held.client_id, ctx.now()) }
  })

  handle('hmrcVat.checkNumber', async (req, ctx): Promise<HmrcVatNumberCheckResult> => {
    const body = record(req)
    const { actor, clientId: client } = vatClient(ctx, body.clientId)
    const withProof = optionalBoolean(body.withProof, 'withProof', 'HMRC’s proof of the check') ?? false
    let r: Awaited<ReturnType<typeof checkClientVatNumber>>
    try {
      r = await checkClientVatNumber({ db: ctx.db, hmrc: clientFor(ctx.db, currentEnvironment(ctx.db)), now: ctx.now }, actor, { clientId: client, withProof, trigger: 'person' })
    } catch (err) {
      fromVat(err)
    }
    if (r.outcome === 'not_registered') return { outcome: 'not_registered', message: r.message, issueId: r.issueId }
    return {
      outcome: r.outcome,
      name: r.check.name,
      address: { lines: [...r.check.address.lines], postcode: r.check.address.postcode, countryCode: r.check.address.countryCode },
      processingDate: r.check.processingDate,
      consultationNumber: r.check.consultationNumber,
      comparison: { ...r.comparison },
      issueId: r.issueId,
      message: r.message
    }
  })

  handle('hmrcItsa.client', (req, ctx) => {
    const { clientId: client } = itsaClient(ctx, record(req).clientId)
    return clientItsa(ctx.db, currentEnvironment(ctx.db), client, ctx.now())
  })

  handle('hmrcPay.journeys', (req, ctx) => {
    const { clientId: client } = vatClient(ctx, record(req).clientId)
    return clientPayments(ctx.db, currentEnvironment(ctx.db), client)
  })

  handle('hmrcPay.start', async (req, ctx) => {
    const body = record(req)
    const { actor, clientId: client } = vatClient(ctx, body.clientId)
    const regime = oneOf(body.regime, HMRC_PAYMENT_REGIMES, 'regime', 'VAT or Self Assessment')
    const vatLiabilityId = body.vatLiabilityId === undefined || body.vatLiabilityId === null ? null : requiredId(body.vatLiabilityId, 'vatLiabilityId', 'The VAT liability')
    const amountPence = optionalInteger(body.amountPence, 'amountPence', 'The amount', { min: 0 }) ?? 0
    const environment = currentEnvironment(ctx.db)
    let r: Awaited<ReturnType<typeof startPayNow>>
    try {
      r = await startPayNow(payDeps(ctx.db, environment, ctx.now), actor, { clientId: client, regime, vatLiabilityId, amountPence })
    } catch (err) {
      fromVat(err)
    }
    return { journey: journeyInfo(ctx.db, r.journey), opened: r.opened, message: r.message }
  })

  handle('hmrcPay.check', async (req, ctx) => {
    const actor = requireRole(ctx.actor, 'staff', VAT_WORK)
    const id = requiredId(record(req).id, 'id', 'The payment')
    const environment = currentEnvironment(ctx.db)
    let r: Awaited<ReturnType<typeof checkPaymentJourney>>
    try {
      r = await checkPaymentJourney(payDeps(ctx.db, environment, ctx.now), actor, id)
    } catch (err) {
      fromVat(err)
    }
    recordChange(
      ctx.db,
      actor,
      {
        action: 'hmrcPay.check',
        entity: 'hmrc_payment_journey',
        entityId: id,
        clientId: r.journey.clientId,
        summary: `Checked HMRC’s status of the ${REGIME_LABEL[r.journey.regime]} payment for ${clientLabel(ctx.db, r.journey.clientId)}: ${r.heldByHmrc ? r.journey.status : 'no longer held by HMRC'}`,
        after: { environment, status: r.journey.status, heldByHmrc: r.heldByHmrc, changed: r.changed }
      },
      ctx.now()
    )
    return { journey: journeyInfo(ctx.db, r.journey), heldByHmrc: r.heldByHmrc, changed: r.changed }
  })

  handle('hmrcSandbox.services', async (_req, ctx) => {
    const actor = sandboxPartner(ctx.db, ctx.actor)
    try {
      return await listTestUserServices(clientFor(ctx.db, 'sandbox'), { kind: 'interactive', userId: actor.id })
    } catch (err) {
      fromHmrc(err)
    }
  })

  handle('hmrcSandbox.createTestUser', async (req, ctx): Promise<HmrcTestUserInfo> => {
    const actor = sandboxPartner(ctx.db, ctx.actor)
    const body = record(req)
    const type = oneOf(body.type, HMRC_TEST_USER_TYPES, 'type', 'The kind of test user')
    const services = testUserServices(type, body.services)
    try {
      const u = await createTestUser(clientFor(ctx.db, 'sandbox'), type, services, { kind: 'interactive', userId: actor.id })
      return {
        type: u.type,
        services: [...u.services],
        userId: u.userId,
        password: u.password,
        userFullName: u.userFullName,
        emailAddress: u.emailAddress,
        name: u.name,
        identifiers: { ...u.identifiers },
        createdAt: ctx.now().toISOString()
      }
    } catch (err) {
      if (err instanceof TestUserAnswerError) throw new UserFacingError('unavailable', 'HMRC made no sign-in for the test user. Try again.')
      fromHmrc(err)
    }
  })

  handle('hmrcSandbox.answerInvitation', async (req, ctx): Promise<HmrcInvitationAnswerInfo> => {
    const actor = sandboxPartner(ctx.db, ctx.actor)
    const body = record(req)
    const action = oneOf(body.action, HMRC_INVITATION_ACTIONS, 'action', 'Accept or reject')
    const id = requiredText(body.invitationId, 'invitationId', 'The authorisation request id', { max: 64 })
    if (!INVITATION_ID.test(id)) throw new UserFacingError('invalid', 'An HMRC authorisation request id is letters and digits only.', 'invitationId')
    try {
      const a = await answerInvitation(clientFor(ctx.db, 'sandbox'), action, id, { kind: 'interactive', userId: actor.id })
      return { action: a.action, invitationId: a.invitationId, result: a.result, detail: a.detail }
    } catch (err) {
      fromHmrc(err)
    }
  })

  handle('hmrcSandbox.scenario', (_req, ctx) => {
    sandboxPartner(ctx.db, ctx.actor)
    return scenarioInfo(ctx.db)
  })

  handle('hmrcSandbox.setScenario', (req, ctx) => {
    sandboxPartner(ctx.db, ctx.actor)
    const body = record(req)
    const vat = optionalOneOf(body.vat, HMRC_VAT_SCENARIOS, 'vat', 'The VAT scenario')
    runtimeFor(ctx.db).vatScenario = vat
    return scenarioInfo(ctx.db)
  })

  handle('hmrcSync.identity', (req, ctx) => {
    const body = record(req)
    const service = identityService(body)
    const { actor, clientId: client } = syncClient(ctx, body.clientId)
    return identityInfo(ctx.db, previewHmrcIdentity(ctx.db, actor, { environment: currentEnvironment(ctx.db), clientId: client, service }), actor)
  })

  // A look, not a change: nothing is written, and the VAT number sent in is neither logged nor sent back.
  handle('hmrcSync.checkIdentityChange', (req, ctx) => {
    const body = record(req)
    const { actor, clientId: client } = syncClient(ctx, body.clientId)
    const change = {
      vatNumber: optionalText(body.vatNumber, 'vatNumber', 'The VAT number', { max: 40 }),
      name: requiredText(body.name, 'name', 'The client’s name', { max: 200 }),
      tradingName: optionalText(body.tradingName, 'tradingName', 'The trading name', { max: 200 }),
      vatRegisteredOn: optionalDate(body.vatRegisteredOn, 'vatRegisteredOn', 'The VAT registration date')
    }
    return identityChangeInfo(ctx.db, previewIdentityChange(ctx.db, actor, { environment: currentEnvironment(ctx.db), clientId: client, ...change }), actor)
  })

  handle('hmrcSync.confirmIdentity', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'confirm the business HMRC returns')
    const body = record(req)
    const { clientId: client } = syncClient({ db: ctx.db, actor }, body.clientId)
    if (identityService(body) === 'MTD-IT') {
      // What the person was shown: HMRC's business list beside the record's income sources, as its key.
      const matchKey = requiredText(body.listKey, 'listKey', 'The business list you were shown', { max: 64 })
      return identityInfo(ctx.db, confirmPreviewedIdentity(ctx.db, actor, { environment: currentEnvironment(ctx.db), clientId: client, service: 'MTD-IT', businessName: null, matchKey, now: ctx.now() }), actor)
    }
    // What the person was shown: the name, or null when HMRC gave none, and HMRC's registration date, which a nameless confirmation rests on.
    const businessName = body.businessName === null ? null : requiredText(body.businessName, 'businessName', 'The business name you were shown', { max: 200 })
    if (businessName === null && body.registeredOn === undefined) throw invalid('The registration date you were shown wasn’t given.', 'registeredOn')
    const registeredOn = body.registeredOn === undefined ? undefined : optionalDate(body.registeredOn, 'registeredOn', 'The registration date you were shown')
    return identityInfo(ctx.db, confirmPreviewedIdentity(ctx.db, actor, { environment: currentEnvironment(ctx.db), clientId: client, businessName, registeredOn, now: ctx.now() }), actor)
  })

  handle('hmrcSync.chooseVatFiler', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'choose the client that files')
    const { clientId: client } = syncClient({ db: ctx.db, actor }, record(req).clientId)
    try {
      nameVatFilingClient(ctx.db, actor, { clientId: client, now: ctx.now() })
    } catch (err) {
      if (!isUserFacingError(err) && err instanceof Error && VAT_FILER_REFUSALS.has(err.message)) throw conflict(err.message, 'clientId')
      throw err
    }
    return { filingClientId: client, message: `${clientLabel(ctx.db, client)} now files for its VAT number; any other client with the same number is flagged as a VAT group member.` }
  })

  handle('hmrcSync.suggestions', (req, ctx) => {
    const { actor, clientId: client } = syncClient(ctx, record(req).clientId)
    return suggestionsInfo(previewHmrcUpdates(ctx.db, actor, { environment: currentEnvironment(ctx.db), clientId: client, now: ctx.now() }))
  })

  handle('hmrcSync.applySuggestion', (req, ctx) => {
    const body = record(req)
    const { actor, clientId: client } = syncClient(ctx, body.clientId)
    const id = oneOf(body.id, HMRC_SUGGESTION_IDS, 'id', 'The suggestion')
    const value = suggestionValue(body.value)
    return suggestionsInfo(applyHmrcSuggestion(ctx.db, actor, { environment: currentEnvironment(ctx.db), clientId: client, now: ctx.now(), id, value }))
  })

  handle('hmrcSync.status', (_req, ctx) => syncStatus(ctx.db, requireRole(ctx.actor, 'manager', SYNC_VIEW), ctx.now()))

  handle('hmrcSync.syncNow', async (_req, ctx): Promise<HmrcSyncRunInfo> => {
    const actor = requireRole(ctx.actor, 'manager', SYNC_ALL)
    const r = await scheduleFor(ctx).syncNow()
    if (r === null) throw conflict(LOOK_NOT_STARTED)
    const now = ctx.now()
    recordChange(
      ctx.db,
      actor,
      {
        action: 'hmrcSync.syncNow',
        entity: 'settings',
        entityId: 'hmrc.sync',
        summary: `Asked HMRC about every client due now: ${lookWords(r)}`,
        after: { environment: currentEnvironment(ctx.db), runId: r.runId, outcome: r.outcome, clientsDue: r.totals.clientsDue, clientsDone: r.totals.clientsDone }
      },
      now
    )
    return { ...runInfoOf(r), status: syncStatus(ctx.db, actor, now) }
  })

  handle('hmrcSync.refreshClient', async (req, ctx) => {
    const { actor, clientId: client } = syncClient(ctx, record(req).clientId)
    let r: LookResult | null
    try {
      r = await scheduleFor(ctx).refreshClient(client)
    } catch (err) {
      if (err instanceof HmrcRefreshTooSoon) throw conflict(err.message, 'clientId')
      throw err
    }
    if (r === null) throw conflict(LOOK_NOT_STARTED)
    const environment = currentEnvironment(ctx.db)
    const now = ctx.now()
    const row =
      r.runId === null
        ? undefined
        : (ctx.db.prepare(`SELECT outcome, diff FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ? AND service = 'MTD-VAT'`).get(r.runId, client) as
            | { outcome: NonNullable<HmrcRefreshClientResult['clientOutcome']>; diff: string }
            | undefined)
    let diff: DiffEntry[] = []
    try {
      const parsed: unknown = row ? JSON.parse(row.diff) : []
      if (Array.isArray(parsed)) diff = parsed as DiffEntry[]
    } catch {
      diff = []
    }
    recordChange(
      ctx.db,
      actor,
      {
        action: 'hmrcSync.refreshClient',
        entity: 'client',
        entityId: client,
        clientId: client,
        summary: `Refreshed ${clientLabel(ctx.db, client)} from HMRC: ${lookWords(r)}`,
        after: { environment, runId: r.runId, outcome: r.outcome, clientOutcome: row?.outcome ?? null }
      },
      now
    )
    const last = lastRefresh(ctx.db, environment, client)
    return {
      clientId: client,
      runId: r.runId,
      outcome: r.outcome,
      message: r.message,
      warning: r.warning,
      clientOutcome: row?.outcome ?? null,
      diff: diff.map(diffEntry),
      nextRefreshAt: last === null ? now.toISOString() : new Date(Math.max(now.getTime(), Date.parse(last) + REFRESH_EVERY_MS)).toISOString()
    }
  })

  handle('hmrcSync.shadowDiff', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'see what HMRC would change')
    const body = req === undefined || req === null ? {} : record(req)
    const clientId = body.clientId === undefined || body.clientId === null ? null : requiredId(body.clientId, 'clientId', 'The client')
    const unexplainedOnly = optionalBoolean(body.unexplainedOnly, 'unexplainedOnly', 'Only the differences not explained') ?? false
    const ref = clientRefs(ctx.db)
    return {
      environment: currentEnvironment(ctx.db),
      results: shadowDiff(ctx.db, actor, { clientId, unexplainedOnly }).map((r) => shadowResultInfo(ref, r)),
      canExplain: roleAtLeast(actor.role, 'partner')
    }
  })

  handle('hmrcSync.markExplained', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'mark a difference explained')
    const body = record(req)
    const resultId = requiredId(body.resultId, 'resultId', 'The shadow result')
    const entries = entryList(body.entries)
    const note = optionalNote(body.note)
    const { explained } = markExplained(ctx.db, actor, ctx, { resultId, entries, note, now: ctx.now() })
    const owner = ctx.db.prepare('SELECT client_id AS clientId FROM hmrc_sync_client_results WHERE id = ?').get(resultId) as { clientId: number }
    const result = shadowDiff(ctx.db, actor, { clientId: owner.clientId }).find((r) => r.resultId === resultId)
    if (!result) throw notFound('That shadow result no longer exists.')
    return { explained, result: shadowResultInfo(clientRefs(ctx.db), result) }
  })

  handle('hmrcSync.signOff', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'sign off shadow mode')
    const body = record(req)
    const scope = oneOf(body.scope, HMRC_SIGN_OFF_SCOPES, 'scope', 'The pilot clients or every client')
    const clientIds = clientIdList(body.clientIds, 'clientIds')
    return signOffInfo(clientRefs(ctx.db), signOffShadow(ctx.db, actor, ctx, { scope, clientIds, now: ctx.now() }))
  })

  handle('hmrcSync.setFeed', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'change who HMRC feeds the deadlines of')
    const mode = oneOf(record(req).mode, HMRC_FEED_MODES, 'mode', 'Off, the pilot clients or every client')
    const now = ctx.now()
    const r = setFeed(ctx.db, actor, ctx, { mode, now }, factOptions(now))
    return { mode: r.mode, frozen: r.frozen, status: syncStatus(ctx.db, actor, now) }
  })

  handle('hmrcSync.setPilot', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'change the pilot clients')
    const body = record(req)
    const add = clientIdList(body.add, 'add')
    const remove = clientIdList(body.remove, 'remove')
    const now = ctx.now()
    const r = setPilot(ctx.db, actor, ctx, { add, remove, now }, factOptions(now))
    return { added: r.added, removed: r.removed, frozen: r.frozen, status: syncStatus(ctx.db, actor, now) }
  })

  handle('hmrcSync.held', (_req, ctx) => heldInfo(ctx.db, requireRole(ctx.actor, 'manager', 'see the changes held for a partner')))

  handle('hmrcSync.acceptHeld', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'accept changes held for a partner')
    const client = requiredId(record(req).clientId, 'clientId', 'The client')
    const r = acceptHeld(ctx.db, actor, ctx, { clientId: client, now: ctx.now() })
    return { answers: r.snapshots, steps: r.steps, held: heldInfo(ctx.db, actor) }
  })

  handle('hmrcSync.rejectHeld', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'partner', 'reject changes held for a partner')
    const body = record(req)
    const client = requiredId(body.clientId, 'clientId', 'The client')
    const note = optionalNote(body.note)
    const r = rejectHeld(ctx.db, actor, ctx, { clientId: client, note, now: ctx.now() })
    return { answers: r.snapshots, steps: r.steps, held: heldInfo(ctx.db, actor) }
  })

  handle('hmrcSync.report', (req, ctx) => {
    requireRole(ctx.actor, 'manager', 'see HMRC’s reconciliation report')
    const body = req === undefined || req === null ? {} : record(req)
    const runId = body.runId === undefined || body.runId === null ? null : requiredId(body.runId, 'runId', 'The look')
    const now = ctx.now()
    const r = reconciliationReport(ctx.db, runId, now, factOptions(now))
    if (r === null) return { report: null }
    const ref = clientRefs(ctx.db)
    return {
      report: {
        runId: r.runId,
        environment: r.environment,
        trigger: r.trigger,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        outcome: r.outcome,
        stopReason: r.stopReason,
        counts: countsOf(r.counts),
        clients: r.clients.map((c) => ({
          client: ref(c.clientId),
          service: c.service,
          outcome: c.outcome,
          errorCode: c.errorCode,
          calls: c.calls,
          obligationsSeen: c.obligationsSeen,
          counts: countsOf(c.counts),
          diff: c.diff.map(diffEntry)
        })),
        clientsDue: r.clientsDue,
        clientsDone: r.clientsDone,
        stillDue: r.stillDue,
        mismatched: [...r.mismatched],
        clientsAddUp: r.clientsAddUp,
        invariant: {
          today: r.invariant.today,
          historyStart: r.invariant.historyStart,
          clientsChecked: r.invariant.clientsChecked,
          obligationsChecked: r.invariant.obligationsChecked,
          violations: r.invariant.violations.map((f) => findingInfo(ref, f)),
          explained: r.invariant.explained.map((f) => ({ ...findingInfo(ref, f), because: f.because }))
        },
        pass: r.pass,
        statusLine: r.statusLine
      }
    }
  })

  handle('hmrcSync.coverage', (_req, ctx) => {
    requireRole(ctx.actor, 'manager', 'see HMRC’s coverage')
    const now = ctx.now()
    const c = hmrcCoverage(ctx.db, now, factOptions(now))
    const ref = clientRefs(ctx.db)
    return {
      today: c.today,
      clients: c.clients,
      lines: c.lines.map((l) => ({ client: ref(l.clientId), kind: l.kind, latest: l.latest, next: l.next, reason: l.reason })),
      unexplained: c.unexplained.map(ref),
      fedVat: c.fedVat.map((f) => ({ client: ref(f.clientId), latest: f.latest, next: f.next, ok: f.ok })),
      pass: c.pass
    }
  })
}
