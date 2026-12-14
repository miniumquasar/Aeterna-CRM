/**
 * HMRC's Agent Authorisation API, **version 2.0** (pinned in config.ts:
 * `Accept: application/vnd.hmrc.2.0+json`; never 1.0, which cannot
 * de-authorise), for Release 1 (07 §25.1; C8.4, P8.24). A hand-written
 * client of HMRC's OpenAPI file for agent-authorisation-api 2.0:
 *
 *   POST   /agents/{arn}/invitations                  create a request (204, `Location` names it)
 *   GET    /agents/{arn}/invitations                  the requests of the last 30 days (200, or 204 for none)
 *   GET    /agents/{arn}/invitations/{invitationId}   one request
 *   DELETE /agents/{arn}/invitations/{invitationId}   cancel a request still pending
 *   POST   /agents/{arn}/relationships                is the practice authorised? (204 yes, 404 no; no body)
 *   PUT    /agents/{arn}/deauthorise-client           end the relationship (204)
 *
 * Every endpoint is user-restricted: it goes with the token of the
 * connection (the agent services account) whose ARN is in the path. Every
 * call goes through HmrcClient (P8.11), which adds the fraud-prevention
 * headers although HMRC says this API does not need them (KB §C1), and
 * writes the API log with the path template only: the ARN, the request's
 * id and the client's VRN, NINO, postcode or registration date (sent in the
 * body) are never logged here or by the pipeline. Nothing here retries:
 * every call but the two GETs is a write, which §26.3 never retries.
 *
 * Services: `MTD-VAT` (VRN and VAT registration date) and `MTD-IT` (NINO
 * and postcode, as main or supporting agent). The relationship check names
 * the agent type for Income Tax; P8.25 finds which one the practice holds
 * by trying `main`, then `supporting`.
 *
 * HMRC's named refusals (a wrong VRN, VAT registration date, NINO or
 * postcode; a request already waiting; already authorised; not an agent
 * and so on) come back as an AgentAuthorisationError with the code and what
 * it concerns. `DUPLICATE_AUTHORISATION_REQUEST` carries the waiting
 * request's id when HMRC names it in `Location`. Anything else (401, 403
 * `CLIENT_OR_AGENT_NOT_AUTHORISED`, throttling, 5xx, an unsubscribed
 * application) is thrown as the pipeline's HmrcCallError.
 */
import { HmrcCallError, type HmrcClient } from '../http/client'
import type { HmrcCallKind } from '../http/limiter'

export const INVITATIONS_PATH = '/agents/{arn}/invitations'
export const INVITATION_PATH = '/agents/{arn}/invitations/{invitationId}'
export const RELATIONSHIPS_PATH = '/agents/{arn}/relationships'
export const DEAUTHORISE_PATH = '/agents/{arn}/deauthorise-client'

export type AgentService = 'MTD-VAT' | 'MTD-IT'
export type AgentType = 'main' | 'supporting'
/** HMRC's statuses, lower-cased as `hmrc_invitations.status` keeps them. */
export type InvitationStatus = 'pending' | 'accepted' | 'rejected' | 'expired' | 'cancelled' | 'deauthorised' | 'partialauth'

export const INVITATION_STATUSES: readonly InvitationStatus[] = ['pending', 'accepted', 'rejected', 'expired', 'cancelled', 'deauthorised', 'partialauth']

/** The client's facts for a VAT request: its VRN and its VAT registration date. */
export interface VatClient {
  service: 'MTD-VAT'
  vrn: string
  /** `YYYY-MM-DD`. */
  vatRegistrationDate: string
  /** HMRC's client type; a VAT client is a business unless it is a sole trader registered personally. */
  clientType?: 'business' | 'personal'
}

/** The client's facts for an Income Tax request: the NINO and the postcode as HMRC holds it. */
export interface IncomeTaxClient {
  service: 'MTD-IT'
  nino: string
  postcode: string
  agentType: AgentType
}

export type AgentClient = VatClient | IncomeTaxClient

/** The client named without a known fact, for de-authorising. */
export type DeauthoriseClient = Omit<VatClient, 'vatRegistrationDate'> | Omit<IncomeTaxClient, 'postcode'>

/** The agent services account a call goes as: its connection (whose token is used) and its ARN. */
export interface AgentAccount {
  connectionId: number
  arn: string
}

/** One authorisation request, as HMRC gave it. */
export interface Invitation {
  invitationId: string
  service: AgentService
  status: InvitationStatus
  agentType: AgentType
  /** The page the client opens to accept (HMRC's `clientActionUrl`), https only; null once answered. */
  clientActionUrl: string | null
  created: string | null
  updated: string | null
  /** The civil date it expires on, `YYYY-MM-DD`; null once answered. */
  expiresOn: string | null
}

export interface CreatedInvitation {
  invitationId: string
}

export type DeauthoriseResult = 'deauthorised' | 'no-relationship'

/** The part of HmrcClient this module uses. */
export type AgentAuthorisationClient = Pick<HmrcClient, 'call'>

export interface AgentAuthorisationOptions {
  /** `interactive` when a person pressed the button (the default), `batch` for the background check. */
  kind?: HmrcCallKind
  userId?: number | null
  clientId?: number | null
  runId?: number | null
  /** Gov-Test-Scenario; the sandbox only. */
  testScenario?: string
  signal?: AbortSignal
}

/** HMRC's named refusals for this API (its OpenAPI file's error examples). */
export const AGENT_AUTHORISATION_ERRORS = {
  // The client's identifier.
  CLIENT_ID_FORMAT_INVALID: 'client-id',
  CLIENT_ID_DOES_NOT_MATCH_SERVICE: 'client-id',
  CLIENT_REGISTRATION_NOT_FOUND: 'client-id',
  VAT_CLIENT_INSOLVENT: 'client-id',
  CLIENT_TYPE_NOT_SUPPORTED: 'client-id',
  // The known fact.
  POSTCODE_DOES_NOT_MATCH: 'known-fact',
  POSTCODE_FORMAT_INVALID: 'known-fact',
  VAT_REG_DATE_DOES_NOT_MATCH: 'known-fact',
  VAT_REG_DATE_FORMAT_INVALID: 'known-fact',
  // The agent services account.
  NOT_AN_AGENT: 'agent',
  AGENT_NOT_SUBSCRIBED: 'agent',
  NO_PERMISSION_ON_AGENCY: 'agent',
  AGENT_TYPE_NOT_SUPPORTED: 'agent',
  // The request itself, or the state HMRC holds.
  SERVICE_NOT_SUPPORTED: 'request',
  DUPLICATE_AUTHORISATION_REQUEST: 'state',
  ALREADY_AUTHORISED: 'state',
  ALREADY_BEING_PROCESSED: 'state',
  INVITATION_NOT_FOUND: 'state',
  INVALID_INVITATION_STATUS: 'state',
  NO_RELATIONSHIP: 'state'
} as const satisfies Readonly<Record<string, 'client-id' | 'known-fact' | 'agent' | 'request' | 'state'>>

export type AgentAuthorisationErrorCode = keyof typeof AGENT_AUTHORISATION_ERRORS
export type AgentAuthorisationConcern = (typeof AGENT_AUTHORISATION_ERRORS)[AgentAuthorisationErrorCode]

const isAgentAuthorisationCode = (code: string): code is AgentAuthorisationErrorCode => Object.prototype.hasOwnProperty.call(AGENT_AUTHORISATION_ERRORS, code)

/** One of HMRC's named refusals. Its message is the pipeline's plain sentence; the HmrcCallError is its cause. */
export class AgentAuthorisationError extends Error {
  readonly code: AgentAuthorisationErrorCode
  /** What the refusal is about: the client's identifier, the known fact, the agent account, the request, or HMRC's state. */
  readonly concerns: AgentAuthorisationConcern
  readonly status: number | null
  /** For DUPLICATE_AUTHORISATION_REQUEST: the waiting request's id, when HMRC named it in `Location`. */
  readonly invitationId: string | null

  constructor(code: AgentAuthorisationErrorCode, cause: HmrcCallError) {
    super(cause.message)
    this.name = 'AgentAuthorisationError'
    this.code = code
    this.concerns = AGENT_AUTHORISATION_ERRORS[code]
    this.status = cause.hmrc?.status ?? null
    this.invitationId = invitationIdFrom(cause.location)
    this.cause = cause
  }
}

/** HMRC answered in a shape this client cannot read. */
export class AgentAuthorisationAnswerError extends Error {
  constructor(what: string) {
    super(`HMRC's Agent Authorisation answer could not be read: ${what}.`)
    this.name = 'AgentAuthorisationAnswerError'
  }
}

const ARN = /^[A-Z]ARN\d{7}$/
const INVITATION_ID = /^[A-Za-z0-9]{1,64}$/
const VRN = /^\d{9}$/
// HMRC's NINO pattern, written out: two prefix letters, six digits, a suffix A–D.
const NINO = /^[ABCEGHJKLMNOPRSTWXYZ][ABCEGHJKLMNPRSTWXYZ]\d{6}[A-D]$/
const POSTCODE = /^[A-Z]{1,2}[0-9][0-9A-Z]? [0-9][A-Z]{2}$|^BFPO ?[0-9]{1,5}$/
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function realDate(v: string): boolean {
  const m = ISO_DATE.exec(v)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.toISOString().slice(0, 10) === v
}

/** The ARN of the account, checked: one letter, `ARN`, seven digits. */
function arnOf(account: AgentAccount): string {
  const arn = account.arn.trim().toUpperCase()
  if (!ARN.test(arn)) throw new Error('An agent services account reference is a letter, ARN and seven digits.')
  return arn
}

function idOf(invitationId: string): string {
  const id = invitationId.trim()
  if (!INVITATION_ID.test(id)) throw new Error('An HMRC authorisation request id is letters and digits only.')
  return id
}

/** A VRN as HMRC takes it: nine digits, spaces and a GB prefix dropped. */
export function normaliseVrn(v: string): string {
  const vrn = v.replace(/\s+/g, '').toUpperCase().replace(/^GB/, '')
  if (!VRN.test(vrn)) throw new Error('A VAT registration number is nine digits.')
  return vrn
}

/** A NINO as HMRC takes it: upper case, no spaces. */
export function normaliseNino(v: string): string {
  const nino = v.replace(/\s+/g, '').toUpperCase()
  if (!NINO.test(nino)) throw new Error('A National Insurance number is two letters, six digits and a letter A to D.')
  return nino
}

/** A UK postcode (or BFPO) as HMRC takes it: upper case, one space before the inward part. */
export function normalisePostcode(v: string): string {
  const compact = v.replace(/\s+/g, '').toUpperCase()
  const pc = compact.startsWith('BFPO') ? compact : compact.replace(/^(.+)(\d[A-Z]{2})$/, '$1 $2')
  if (!POSTCODE.test(pc)) throw new Error('The postcode is not a valid UK postcode.')
  return pc
}

function vatDate(v: string): string {
  const d = v.trim()
  if (!realDate(d)) throw new Error('A VAT registration date is a real date, YYYY-MM-DD.')
  return d
}

function agentTypeOf(v: unknown): AgentType {
  if (v === 'main' || v === 'supporting') return v
  throw new Error('An Income Tax agent is main or supporting.')
}

/** The request body for a new request; the facts are checked and put in HMRC's form before anything is sent. */
export function invitationBody(c: AgentClient): Record<string, unknown> {
  if (c.service === 'MTD-VAT') {
    return { service: ['MTD-VAT'], clientType: c.clientType ?? 'business', clientIdType: 'vrn', clientId: normaliseVrn(c.vrn), knownFact: vatDate(c.vatRegistrationDate) }
  }
  return { service: ['MTD-IT'], clientType: 'personal', clientIdType: 'ni', clientId: normaliseNino(c.nino), knownFact: normalisePostcode(c.postcode), agentType: agentTypeOf(c.agentType) }
}

/** The relationship check's body: HMRC's schema has no client type, and an agent type for Income Tax only. */
export function relationshipBody(c: AgentClient): Record<string, unknown> {
  if (c.service === 'MTD-VAT') return { service: ['MTD-VAT'], clientIdType: 'vrn', clientId: normaliseVrn(c.vrn), knownFact: vatDate(c.vatRegistrationDate) }
  return { service: ['MTD-IT'], clientIdType: 'ni', clientId: normaliseNino(c.nino), knownFact: normalisePostcode(c.postcode), agentType: agentTypeOf(c.agentType) }
}

/** The de-authorise body: the client's identifier, no known fact. */
export function deauthoriseBody(c: DeauthoriseClient): Record<string, unknown> {
  if (c.service === 'MTD-VAT') return { service: ['MTD-VAT'], clientType: c.clientType ?? 'business', clientIdType: 'vrn', clientId: normaliseVrn(c.vrn) }
  return { service: ['MTD-IT'], clientType: 'personal', clientIdType: 'ni', clientId: normaliseNino(c.nino), agentType: agentTypeOf(c.agentType) }
}

/** The request's id from a `Location` or `_links.self.href`: the last path segment, when it is HMRC's shape. */
export function invitationIdFrom(href: string | null | undefined): string | null {
  if (typeof href !== 'string') return null
  const m = /\/invitations\/([A-Za-z0-9]{1,64})\/?(?:[?#].*)?$/.exec(href.trim())
  return m ? m[1] : null
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

function serviceOf(v: unknown): AgentService | null {
  const s = Array.isArray(v) ? v[0] : v
  return s === 'MTD-VAT' || s === 'MTD-IT' ? s : null
}

function statusOf(v: unknown): InvitationStatus | null {
  const s = typeof v === 'string' ? v.toLowerCase() : ''
  return (INVITATION_STATUSES as readonly string[]).includes(s) ? (s as InvitationStatus) : null
}

/** HMRC's link for the client, kept only when it is an https address. */
function linkOf(v: unknown): string | null {
  const s = str(v)
  if (s === null) return null
  try {
    return new URL(s).protocol === 'https:' ? s : null
  } catch {
    return null
  }
}

/** HMRC writes the expiry as a date-time (`2019-02-11T00:00:00.00`); the civil date is its first ten characters. */
function civilDateOf(v: unknown): string | null {
  const s = str(v)
  const d = s?.slice(0, 10) ?? null
  return d !== null && realDate(d) ? d : null
}

/** One request from HMRC's answer, or null when it names no id, service or status this client knows. */
export function readInvitation(raw: unknown): Invitation | null {
  const b = obj(raw)
  const invitationId = invitationIdFrom(str(obj(obj(b._links).self).href))
  const service = serviceOf(b.service)
  const status = statusOf(b.status)
  if (invitationId === null || service === null || status === null) return null
  return {
    invitationId,
    service,
    status,
    agentType: b.agentType === 'supporting' ? 'supporting' : 'main',
    clientActionUrl: linkOf(b.clientActionUrl),
    created: str(b.created),
    updated: str(b.updated),
    expiresOn: civilDateOf(b.expiresOn)
  }
}

/** Runs one call; HMRC's named refusals become AgentAuthorisationError, everything else is thrown as it came. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof HmrcCallError && err.outcome === 'failed' && err.hmrc && isAgentAuthorisationCode(err.hmrc.code)) throw new AgentAuthorisationError(err.hmrc.code, err)
    throw err
  }
}

function common(account: AgentAccount, o: AgentAuthorisationOptions) {
  return {
    api: 'agent-authorisation' as const,
    connectionId: account.connectionId,
    kind: o.kind ?? 'interactive',
    userId: o.userId ?? null,
    clientId: o.clientId ?? null,
    runId: o.runId ?? null,
    testScenario: o.testScenario,
    signal: o.signal
  }
}

/** Creates an authorisation request (it expires 21 days on). Resolves with HMRC's id for it, read from `Location`. */
export async function createInvitation(client: AgentAuthorisationClient, account: AgentAccount, c: AgentClient, o: AgentAuthorisationOptions = {}): Promise<CreatedInvitation> {
  const arn = arnOf(account)
  const body = invitationBody(c)
  const r = await run(() => client.call({ ...common(account, o), method: 'POST', path: INVITATIONS_PATH, params: { arn }, body }))
  const invitationId = invitationIdFrom(r.location)
  // HMRC made the request but did not say where: only reading the list again tells which it is.
  if (invitationId === null) throw new HmrcCallError('outcome-unknown', 'HMRC accepted the authorisation request but did not give its reference. Look at the requests again to find it.')
  return { invitationId }
}

/** The requests HMRC holds for the account: the last 30 days only (the CRM keeps the rest). */
export async function listInvitations(client: AgentAuthorisationClient, account: AgentAccount, o: AgentAuthorisationOptions = {}): Promise<Invitation[]> {
  const arn = arnOf(account)
  const r = await run(() => client.call({ ...common(account, o), method: 'GET', path: INVITATIONS_PATH, params: { arn } }))
  if (r.body === null) return []
  if (!Array.isArray(r.body)) throw new AgentAuthorisationAnswerError('the list of requests is not a list')
  return r.body.map(readInvitation).filter((i): i is Invitation => i !== null)
}

/** One request by HMRC's id. A request HMRC no longer holds is an AgentAuthorisationError `INVITATION_NOT_FOUND`. */
export async function getInvitation(client: AgentAuthorisationClient, account: AgentAccount, invitationId: string, o: AgentAuthorisationOptions = {}): Promise<Invitation> {
  const arn = arnOf(account)
  const id = idOf(invitationId)
  const r = await run(() => client.call({ ...common(account, o), method: 'GET', path: INVITATION_PATH, params: { arn, invitationId: id } }))
  if (r.nothingHeld) throw notFound()
  const inv = readInvitation(r.body)
  if (inv === null) throw new AgentAuthorisationAnswerError('the request named no id, service or status')
  return inv
}

/** Cancels a request the client has not answered. One already answered or expired is `INVALID_INVITATION_STATUS`. */
export async function cancelInvitation(client: AgentAuthorisationClient, account: AgentAccount, invitationId: string, o: AgentAuthorisationOptions = {}): Promise<void> {
  const arn = arnOf(account)
  const id = idOf(invitationId)
  const r = await run(() => client.call({ ...common(account, o), method: 'DELETE', path: INVITATION_PATH, params: { arn, invitationId: id } }))
  if (r.nothingHeld) throw notFound()
}

/**
 * Whether the account is authorised for the client and service: HMRC
 * answers 204 (yes) or 404 `RELATIONSHIP_NOT_FOUND` (no), neither with a
 * body. For Income Tax the agent type asked about is the one in `c`.
 */
export async function checkRelationship(client: AgentAuthorisationClient, account: AgentAccount, c: AgentClient, o: AgentAuthorisationOptions = {}): Promise<boolean> {
  const arn = arnOf(account)
  const body = relationshipBody(c)
  try {
    const r = await run(() => client.call({ ...common(account, o), method: 'POST', path: RELATIONSHIPS_PATH, params: { arn }, body }))
    return !r.nothingHeld
  } catch (err) {
    if (err instanceof HmrcCallError && err.outcome === 'failed' && err.hmrc?.status === 404 && err.hmrc.code === 'RELATIONSHIP_NOT_FOUND') return false
    throw err
  }
}

/** Ends the relationship. HMRC's 403 `NO_RELATIONSHIP` (there was none to end) is `no-relationship`, not an error. */
export async function deauthoriseClient(client: AgentAuthorisationClient, account: AgentAccount, c: DeauthoriseClient, o: AgentAuthorisationOptions = {}): Promise<DeauthoriseResult> {
  const arn = arnOf(account)
  const body = deauthoriseBody(c)
  try {
    await run(() => client.call({ ...common(account, o), method: 'PUT', path: DEAUTHORISE_PATH, params: { arn }, body }))
    return 'deauthorised'
  } catch (err) {
    if (err instanceof AgentAuthorisationError && err.code === 'NO_RELATIONSHIP') return 'no-relationship'
    throw err
  }
}

/** A 404 the pipeline read as nothing held (HMRC's generic NOT_FOUND) is, for one request, the request not found. */
function notFound(): AgentAuthorisationError {
  return new AgentAuthorisationError('INVITATION_NOT_FOUND', new HmrcCallError('failed', 'HMRC has no authorisation request with this reference.'))
}
