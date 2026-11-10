/**
 * Agent authorisation per connection, with the CRM's own history (07 §25.1,
 * §26.2 item 6, §26.3, §27.1 identity, §30.4; C8.5, P8.25). The calls go
 * through the Agent Authorisation 2.0 client (apis/agent-authorisation.ts);
 * this module decides what they mean and keeps the record:
 *
 *   request     requestAuthorisation() sends a request under the chosen
 *               connection and stores it in `hmrc_invitations` with the
 *               client's link and its expiry (HMRC's, or 21 days on).
 *               HMRC's DUPLICATE_AUTHORISATION_REQUEST recovers the request
 *               already waiting instead of failing.
 *   track       refreshInvitations() reads HMRC's list (the last 30 days)
 *               and updates the rows it names; refreshInvitation() reads
 *               one; cancelAuthorisationRequest() cancels one. Rows are
 *               never deleted, so the CRM's history outlives HMRC's list; a
 *               request still pending past its expiry that HMRC no longer
 *               lists is marked expired.
 *   check       checkAuthorisation() asks every connection of the
 *               environment whether it is authorised for the client and
 *               service (Income Tax: `agentType=main`, then `supporting`)
 *               and writes one `hmrc_relationships` row per connection.
 *               A 403 CLIENT_OR_AGENT_NOT_AUTHORISED or FORBIDDEN (or a 401
 *               for this client only) makes a row `not_authorised` only
 *               when no connection is authorised (§26.3); otherwise that
 *               row keeps its state and counts a failure.
 *               An authorised VAT answer leaves an `insolvent` or
 *               `not_found` row in that state (§27.4; the obligations look
 *               sets and clears them).
 *   end         deauthorise() ends the relationship and records it.
 *
 * Every change of a request's status and every check is passed to
 * references (applyHmrcRelationship(), the owner of `agent_authorisations`;
 * §26.1), and the client's assignee is told (`hmrc.authorisationChanged`,
 * notices.ts; C8.6a) when a request is accepted, rejected or runs out, and
 * when a check finds an active authorisation lost. A status that did not
 * change tells nobody, and nor do the practice's own cancel and de-authorise.
 *
 * The VRN, NINO, postcode and registration date are used only to build the
 * request to HMRC. No row and no log keeps them: a relationship keeps the
 * identifier's keyed fingerprint (field-crypto's HMAC, never a plain hash),
 * and the API log keeps the path template only (HmrcClient).
 */
import type { Actor } from '@shared/domain/roles'
import type { SystemActor } from '../../access/audit'
import { raiseIssue, resolveIssue } from '../../access/issues'
import type { Db } from '../../db/connection'
import type { HmrcInvitationsRow, HmrcRelationshipsRow } from '../../db/schema.generated'
import { nowIso } from '../../db/sql'
import { applyHmrcRelationship } from '../../references'
import { fingerprintField } from '../../security/field-crypto'
import { addDays, compareDates, todayInLondon } from '@shared/domain/dates'
import type { HmrcEnvironment } from './config'
import { getConnection, listConnections } from './connections'
import { HmrcCallError } from './http/client'
import { notifyAuthorisationChanged, relationshipChange, requestChange } from './notices'
import {
  AgentAuthorisationError,
  INVITATION_STATUSES,
  cancelInvitation,
  checkRelationship,
  createInvitation,
  deauthoriseClient,
  getInvitation,
  listInvitations,
  normaliseNino,
  normaliseVrn,
  type AgentAccount,
  type AgentAuthorisationClient,
  type AgentAuthorisationErrorCode,
  type AgentAuthorisationOptions,
  type AgentClient,
  type AgentService,
  type AgentType,
  type DeauthoriseClient,
  type DeauthoriseResult,
  type Invitation,
  type InvitationStatus
} from './apis/agent-authorisation'

/** A request lasts 21 days (§25.1); used when HMRC's own expiry could not be read. */
export const REQUEST_DAYS = 21

export const RELATIONSHIP_STATES = ['unknown', 'ok', 'not_authorised', 'not_enrolled', 'insolvent', 'not_found', 'invalid_identifier', 'missing_identifier', 'no_obligations', 'shared_identifier'] as const
export type RelationshipState = (typeof RELATIONSHIP_STATES)[number]

/** The fingerprint's context: the identifier's kind, so a VRN and a NINO never share one. */
export const FINGERPRINT_CONTEXT: Readonly<Record<AgentService, string>> = { 'MTD-VAT': 'hmrc_relationships.vrn', 'MTD-IT': 'hmrc_relationships.nino' }

/** What this module needs: the database, the HMRC pipeline for the environment, and the clock. */
export interface RelationshipDeps {
  db: Db
  hmrc: AgentAuthorisationClient
  environment: HmrcEnvironment
  now?: () => Date
  /** Who references records the change as; the system when left out (a poll). */
  actor?: Actor | SystemActor | null
}

/** The options of one call; `clientId` is filled in from the input. */
export type RelationshipCallOptions = Omit<AgentAuthorisationOptions, 'clientId'>

/** A stored request: never a known fact. */
export interface StoredInvitation {
  id: number
  environment: HmrcEnvironment
  invitationId: string
  clientId: number
  service: AgentService
  agentType: AgentType
  connectionId: number | null
  status: InvitationStatus
  clientLink: string | null
  expiresOn: string
  createdAt: string
  updatedAt: string
}

/** A stored relationship: never the identifier, nor its fingerprint. */
export interface StoredRelationship {
  id: number
  environment: HmrcEnvironment
  clientId: number
  service: AgentService
  connectionId: number | null
  agentType: AgentType | null
  state: RelationshipState
  stateSince: string
  lastAttemptAt: string | null
  lastGoodAt: string | null
  failuresInARow: number
  lastErrorCode: string | null
}

export interface RequestAuthorisationInput {
  connectionId: number
  clientId: number
  facts: AgentClient
}

export interface RequestAuthorisationResult {
  invitation: StoredInvitation
  /** True when HMRC said a request was already waiting and that request was recovered. */
  recovered: boolean
}

/** How one connection answered the check. */
export type ConnectionAnswer =
  | { connectionId: number; answer: 'authorised'; agentType: AgentType }
  | { connectionId: number; answer: 'not-authorised' }
  | { connectionId: number; answer: 'refused'; state: RelationshipState; code: string }
  | { connectionId: number; answer: 'forbidden'; code: string }
  | { connectionId: number; answer: 'failed'; code: string; error: unknown }

export interface CheckAuthorisationInput {
  clientId: number
  facts: AgentClient
}

export interface CheckAuthorisationResult {
  /** The client's state for the service, over every connection. */
  state: RelationshipState
  /** The connection that is authorised, when one is. */
  connectionId: number | null
  agentType: AgentType | null
  answers: ConnectionAnswer[]
  relationships: StoredRelationship[]
}

export interface DeauthoriseInput {
  connectionId: number
  clientId: number
  client: DeauthoriseClient
}

// ── Reading rows ────────────────────────────────────────────────────────────

/** An invitation as INVITATION_COLUMNS reads it. */
type InvitationRow = Pick<
  HmrcInvitationsRow,
  | 'id'
  | 'environment'
  | 'invitation_id'
  | 'client_id'
  | 'service'
  | 'agent_type'
  | 'connection_id'
  | 'status'
  | 'client_link'
  | 'expires_on'
  | 'created_at'
  | 'updated_at'
>

/** A relationship as RELATIONSHIP_COLUMNS reads it. */
type RelationshipRow = Pick<
  HmrcRelationshipsRow,
  | 'id'
  | 'environment'
  | 'client_id'
  | 'service'
  | 'connection_id'
  | 'identifier_fp'
  | 'agent_type'
  | 'state'
  | 'state_since'
  | 'last_attempt_at'
  | 'last_good_at'
  | 'failures_in_a_row'
  | 'last_error_code'
>

const INVITATION_COLUMNS = 'id, environment, invitation_id, client_id, service, agent_type, connection_id, status, client_link, expires_on, created_at, updated_at'
const RELATIONSHIP_COLUMNS = 'id, environment, client_id, service, connection_id, identifier_fp, agent_type, state, state_since, last_attempt_at, last_good_at, failures_in_a_row, last_error_code'

const asService = (v: string): AgentService => (v === 'MTD-IT' ? 'MTD-IT' : 'MTD-VAT')
const asAgentType = (v: string): AgentType => (v === 'supporting' ? 'supporting' : 'main')
const asEnvironment = (v: string): HmrcEnvironment => (v === 'production' ? 'production' : 'sandbox')
const asStatus = (v: string): InvitationStatus => ((INVITATION_STATUSES as readonly string[]).includes(v) ? (v as InvitationStatus) : 'pending')
const asState = (v: string): RelationshipState => ((RELATIONSHIP_STATES as readonly string[]).includes(v) ? (v as RelationshipState) : 'unknown')

function invitationView(r: InvitationRow): StoredInvitation {
  return {
    id: r.id,
    environment: asEnvironment(r.environment),
    invitationId: r.invitation_id,
    clientId: r.client_id,
    service: asService(r.service),
    agentType: asAgentType(r.agent_type),
    connectionId: r.connection_id,
    status: asStatus(r.status),
    clientLink: r.client_link,
    expiresOn: r.expires_on,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }
}

function relationshipView(r: RelationshipRow): StoredRelationship {
  return {
    id: r.id,
    environment: asEnvironment(r.environment),
    clientId: r.client_id,
    service: asService(r.service),
    connectionId: r.connection_id,
    agentType: r.agent_type === null ? null : asAgentType(r.agent_type),
    state: asState(r.state),
    stateSince: r.state_since,
    lastAttemptAt: r.last_attempt_at,
    lastGoodAt: r.last_good_at,
    failuresInARow: r.failures_in_a_row,
    lastErrorCode: r.last_error_code
  }
}

const invitationRow = (db: Db, id: number): InvitationRow | undefined => db.prepare(`SELECT ${INVITATION_COLUMNS} FROM hmrc_invitations WHERE id = ?`).get(id) as InvitationRow | undefined

const invitationByHmrcId = (db: Db, environment: HmrcEnvironment, invitationId: string): InvitationRow | undefined =>
  db.prepare(`SELECT ${INVITATION_COLUMNS} FROM hmrc_invitations WHERE environment = ? AND invitation_id = ?`).get(environment, invitationId) as InvitationRow | undefined

/** The client's requests in the environment, newest first: the whole history, not HMRC's 30 days. */
export function listClientInvitations(db: Db, environment: HmrcEnvironment, clientId: number): StoredInvitation[] {
  const rows = db.prepare(`SELECT ${INVITATION_COLUMNS} FROM hmrc_invitations WHERE environment = ? AND client_id = ? ORDER BY created_at DESC, id DESC`).all(environment, clientId) as InvitationRow[]
  return rows.map(invitationView)
}

export function getStoredInvitation(db: Db, id: number): StoredInvitation | null {
  const r = invitationRow(db, id)
  return r ? invitationView(r) : null
}

/** The client's relationship rows in the environment, one per service and connection. */
export function listClientRelationships(db: Db, environment: HmrcEnvironment, clientId: number): StoredRelationship[] {
  const rows = db.prepare(`SELECT ${RELATIONSHIP_COLUMNS} FROM hmrc_relationships WHERE environment = ? AND client_id = ? ORDER BY service, connection_id`).all(environment, clientId) as RelationshipRow[]
  return rows.map(relationshipView)
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const clock = (d: RelationshipDeps): Date => (d.now ?? (() => new Date()))()

/** The account a call goes as: a connection of this environment that has not been disconnected. */
function accountOf(d: RelationshipDeps, connectionId: number): AgentAccount {
  const c = getConnection(d.db, connectionId)
  if (c === null || c.environment !== d.environment) throw new Error('That HMRC connection does not exist in this environment.')
  if (c.status === 'disconnected') throw new Error('That HMRC connection has been disconnected. Connect it again in Settings → HMRC.')
  return { connectionId: c.id, arn: c.arn }
}

function assertClient(db: Db, clientId: number): void {
  if (db.prepare('SELECT 1 FROM clients WHERE id = ?').get(clientId) === undefined) throw new Error('That client does not exist.')
}

/** The identifier's keyed fingerprint; the identifier itself goes no further than this and the request body. */
export function identifierFingerprint(c: AgentClient | DeauthoriseClient): string {
  const id = c.service === 'MTD-VAT' ? normaliseVrn(c.vrn) : normaliseNino(c.nino)
  return fingerprintField(id, FINGERPRINT_CONTEXT[c.service])
}

const agentTypeOf = (c: AgentClient | DeauthoriseClient): AgentType => (c.service === 'MTD-IT' ? c.agentType : 'main')

/** Updates a stored request from HMRC's answer; a link or expiry HMRC no longer gives is kept. */
function applyInvitation(db: Db, id: number, inv: Pick<Invitation, 'status' | 'clientActionUrl' | 'expiresOn'>, at: string): void {
  db.prepare('UPDATE hmrc_invitations SET status = ?, client_link = COALESCE(?, client_link), expires_on = COALESCE(?, expires_on), updated_at = ? WHERE id = ?').run(
    inv.status,
    inv.clientActionUrl,
    inv.expiresOn,
    at,
    id
  )
}

/**
 * Passes a stored request's status, if it changed from `before` (null for a
 * new row), to references, and tells the assignee when the request was
 * accepted, rejected or ran out.
 */
function passOnRequest(d: RelationshipDeps, id: number, before: InvitationStatus | null, now: Date): void {
  const row = invitationRow(d.db, id)
  if (row === undefined) return
  const after = asStatus(row.status)
  if (before === after) return
  const service = asService(row.service)
  const agentType = asAgentType(row.agent_type)
  applyHmrcRelationship(
    d.db,
    d.actor ?? null,
    { kind: 'request', clientId: row.client_id, service, agentType, status: after, requestedOn: todayInLondon(new Date(row.created_at)), expiresOn: row.expires_on },
    now
  )
  const change = requestChange(before, after)
  if (change !== null) notifyAuthorisationChanged(d.db, { environment: d.environment, clientId: row.client_id, service, agentType, change, eventKey: `invitation:${row.id}`, expiresOn: row.expires_on }, now)
}

const isCode = (err: unknown, ...codes: AgentAuthorisationErrorCode[]): err is AgentAuthorisationError => err instanceof AgentAuthorisationError && codes.includes(err.code)

/** Reads one request, or null when HMRC's answer could not be had (the row is then kept as it is). */
async function tryGet(d: RelationshipDeps, account: AgentAccount, invitationId: string, clientId: number, o: RelationshipCallOptions): Promise<Invitation | null> {
  try {
    return await getInvitation(d.hmrc, account, invitationId, { ...o, clientId })
  } catch {
    return null
  }
}

// ── Requests ────────────────────────────────────────────────────────────────

/**
 * Sends an authorisation request under the chosen connection and stores
 * it. HMRC answers a new request with its id only, so the request is read
 * once for the client's link and HMRC's expiry; when that read fails, the
 * row is kept with no link and an expiry 21 days on. A request already
 * waiting (DUPLICATE_AUTHORISATION_REQUEST) is recovered: the one HMRC
 * names, or else the client's newest pending request under that connection
 * and service. Every other refusal is thrown as it came; one that says a
 * known fact doesn't match what HMRC holds also raises a data issue on the
 * client (production only), which the next accepted request resolves.
 */
export async function requestAuthorisation(d: RelationshipDeps, i: RequestAuthorisationInput, o: RelationshipCallOptions = {}): Promise<RequestAuthorisationResult> {
  let result: RequestAuthorisationResult
  try {
    result = await sendRequest(d, i, o)
  } catch (err) {
    if (err instanceof AgentAuthorisationError) noteKnownFacts(d, i, err.code)
    throw err
  }
  noteKnownFacts(d, i, null)
  return result
}

/** The data issue each known-fact mismatch raises: which fact HMRC doesn't recognise, and what to check. Never the fact itself (§29.9). */
const KNOWN_FACT_ISSUES: Partial<Record<AgentAuthorisationErrorCode, { kind: string; field: string; title: string; detail: string }>> = {
  VAT_REG_DATE_DOES_NOT_MATCH: {
    kind: 'hmrc_vat_registration_date_mismatch',
    field: 'vat_registered_on',
    title: 'HMRC doesn’t recognise the VAT registration date',
    detail:
      'HMRC refused the request for VAT authorisation because the VAT registration date doesn’t match the one HMRC holds for this VAT number. Check the date against the client’s VAT registration certificate, correct the record, then request authorisation again.'
  },
  POSTCODE_DOES_NOT_MATCH: {
    kind: 'hmrc_postcode_mismatch',
    field: 'postcode',
    title: 'HMRC doesn’t recognise the postcode',
    detail:
      'HMRC refused the request for Income Tax authorisation because the postcode doesn’t match the one HMRC holds for this National Insurance number. Ask the client for the postcode HMRC has for them, which may differ from the address on the record, then request authorisation again.'
  }
}

/** The dedupe key of a client's known-facts issue for one service (§27.4's prefix `hmrc:<clientId>:`). */
export const knownFactsIssueKey = (clientId: number, service: AgentService): string => `hmrc:${clientId}:known-facts:${service}`

/**
 * Records what a request said about the client's known facts (07 §30.4):
 * a mismatch raises (or refreshes) the service's data issue, a request HMRC
 * accepted resolves it, and any other refusal leaves it as it is. In the
 * sandbox nothing is recorded, so test data never appears as the client's
 * own (§26.5).
 */
function noteKnownFacts(d: RelationshipDeps, i: RequestAuthorisationInput, code: AgentAuthorisationErrorCode | null): void {
  if (d.environment !== 'production') return
  const key = knownFactsIssueKey(i.clientId, i.facts.service)
  const now = clock(d)
  if (code === null) {
    resolveIssue(d.db, key, null, now)
    return
  }
  const issue = KNOWN_FACT_ISSUES[code]
  if (issue === undefined) return
  raiseIssue(d.db, { dedupeKey: key, source: 'hmrc', severity: 'warning', clientId: i.clientId, entity: 'client', entityId: i.clientId, ...issue }, now)
}

async function sendRequest(d: RelationshipDeps, i: RequestAuthorisationInput, o: RelationshipCallOptions): Promise<RequestAuthorisationResult> {
  assertClient(d.db, i.clientId)
  const account = accountOf(d, i.connectionId)
  let invitationId: string
  let recovered = false
  try {
    invitationId = (await createInvitation(d.hmrc, account, i.facts, { ...o, clientId: i.clientId })).invitationId
  } catch (err) {
    if (!isCode(err, 'DUPLICATE_AUTHORISATION_REQUEST')) throw err
    recovered = true
    if (err.invitationId === null) {
      const waiting = d.db
        .prepare(`SELECT ${INVITATION_COLUMNS} FROM hmrc_invitations WHERE environment = ? AND client_id = ? AND service = ? AND connection_id = ? AND status = 'pending' ORDER BY created_at DESC, id DESC LIMIT 1`)
        .get(d.environment, i.clientId, i.facts.service, i.connectionId) as InvitationRow | undefined
      if (waiting === undefined) throw err
      return { invitation: invitationView(waiting), recovered }
    }
    invitationId = err.invitationId
  }
  const inv = await tryGet(d, account, invitationId, i.clientId, o)
  const now = clock(d)
  const at = nowIso(now)
  const known = invitationByHmrcId(d.db, d.environment, invitationId)
  if (known !== undefined) {
    if (inv !== null) {
      applyInvitation(d.db, known.id, inv, at)
      passOnRequest(d, known.id, asStatus(known.status), now)
    }
    return { invitation: invitationView(invitationRow(d.db, known.id) as InvitationRow), recovered }
  }
  const r = d.db
    .prepare(
      `INSERT INTO hmrc_invitations (environment, invitation_id, client_id, service, agent_type, connection_id, status, client_link, expires_on, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      d.environment,
      invitationId,
      i.clientId,
      i.facts.service,
      agentTypeOf(i.facts),
      i.connectionId,
      inv?.status ?? 'pending',
      inv?.clientActionUrl ?? null,
      inv?.expiresOn ?? addDays(todayInLondon(now), REQUEST_DAYS),
      at,
      at
    )
  const id = Number(r.lastInsertRowid)
  passOnRequest(d, id, null, now)
  return { invitation: invitationView(invitationRow(d.db, id) as InvitationRow), recovered }
}

export interface RefreshInvitationsResult {
  /** Stored requests HMRC's list updated. */
  updated: number
  /** Requests in HMRC's list the CRM did not make (or no longer has); left alone. */
  unknown: number
  /** Stored requests still pending past their expiry that HMRC no longer lists, now expired. */
  expired: number
}

/**
 * Reads HMRC's list for the connection (its last 30 days) and updates the
 * stored rows it names. Rows HMRC no longer lists stay, so the history is
 * kept; one still pending after its expiry date is marked expired.
 */
export async function refreshInvitations(d: RelationshipDeps, connectionId: number, o: RelationshipCallOptions = {}): Promise<RefreshInvitationsResult> {
  const account = accountOf(d, connectionId)
  const list = await listInvitations(d.hmrc, account, o)
  const now = clock(d)
  const at = nowIso(now)
  const today = todayInLondon(now)
  const result: RefreshInvitationsResult = { updated: 0, unknown: 0, expired: 0 }
  d.db.transaction(() => {
    const listed = new Set<string>()
    for (const inv of list) {
      listed.add(inv.invitationId)
      const row = invitationByHmrcId(d.db, d.environment, inv.invitationId)
      if (row === undefined) {
        result.unknown++
        continue
      }
      applyInvitation(d.db, row.id, inv, at)
      passOnRequest(d, row.id, asStatus(row.status), now)
      result.updated++
    }
    const pending = d.db
      .prepare(`SELECT ${INVITATION_COLUMNS} FROM hmrc_invitations WHERE environment = ? AND connection_id = ? AND status = 'pending'`)
      .all(d.environment, connectionId) as InvitationRow[]
    for (const row of pending) {
      if (listed.has(row.invitation_id) || compareDates(row.expires_on, today) >= 0) continue
      applyInvitation(d.db, row.id, { status: 'expired', clientActionUrl: null, expiresOn: null }, at)
      passOnRequest(d, row.id, 'pending', now)
      result.expired++
    }
  })()
  return result
}

function storedRow(d: RelationshipDeps, id: number): InvitationRow {
  const row = invitationRow(d.db, id)
  if (row === undefined || row.environment !== d.environment) throw new Error('That authorisation request is not on record.')
  if (row.connection_id === null) throw new Error('The HMRC connection this request was sent from has been removed.')
  return row
}

/**
 * Reads one stored request from HMRC and updates its row. A request HMRC
 * no longer holds is marked expired when it was still pending past its
 * expiry date; otherwise the refusal is thrown and the row is left alone.
 */
export async function refreshInvitation(d: RelationshipDeps, id: number, o: RelationshipCallOptions = {}): Promise<StoredInvitation> {
  const row = storedRow(d, id)
  const account = accountOf(d, row.connection_id as number)
  try {
    const inv = await getInvitation(d.hmrc, account, row.invitation_id, { ...o, clientId: row.client_id })
    const now = clock(d)
    d.db.transaction(() => {
      applyInvitation(d.db, row.id, inv, nowIso(now))
      passOnRequest(d, row.id, asStatus(row.status), now)
    })()
  } catch (err) {
    const now = clock(d)
    if (!isCode(err, 'INVITATION_NOT_FOUND') || row.status !== 'pending' || compareDates(row.expires_on, todayInLondon(now)) >= 0) throw err
    d.db.transaction(() => {
      applyInvitation(d.db, row.id, { status: 'expired', clientActionUrl: null, expiresOn: null }, nowIso(now))
      passOnRequest(d, row.id, 'pending', now)
    })()
  }
  return invitationView(invitationRow(d.db, row.id) as InvitationRow)
}

/**
 * Cancels a stored request the client has not answered, and records it.
 * When HMRC refuses because the request is no longer pending, the row is
 * brought up to date from HMRC first and the refusal is thrown.
 */
export async function cancelAuthorisationRequest(d: RelationshipDeps, id: number, o: RelationshipCallOptions = {}): Promise<StoredInvitation> {
  const row = storedRow(d, id)
  const account = accountOf(d, row.connection_id as number)
  try {
    await cancelInvitation(d.hmrc, account, row.invitation_id, { ...o, clientId: row.client_id })
  } catch (err) {
    if (isCode(err, 'INVALID_INVITATION_STATUS')) {
      const inv = await tryGet(d, account, row.invitation_id, row.client_id, o)
      if (inv !== null) {
        const now = clock(d)
        applyInvitation(d.db, row.id, inv, nowIso(now))
        passOnRequest(d, row.id, asStatus(row.status), now)
      }
    }
    throw err
  }
  const now = clock(d)
  applyInvitation(d.db, row.id, { status: 'cancelled', clientActionUrl: null, expiresOn: null }, nowIso(now))
  passOnRequest(d, row.id, asStatus(row.status), now)
  return invitationView(invitationRow(d.db, row.id) as InvitationRow)
}

// ── The relationship check ──────────────────────────────────────────────────

/** HMRC's refusals that are a definite answer about the client, and the state each gives. */
const REFUSAL_STATES: Partial<Record<AgentAuthorisationErrorCode, RelationshipState>> = {
  CLIENT_REGISTRATION_NOT_FOUND: 'not_found',
  VAT_CLIENT_INSOLVENT: 'insolvent',
  CLIENT_ID_FORMAT_INVALID: 'invalid_identifier',
  CLIENT_ID_DOES_NOT_MATCH_SERVICE: 'invalid_identifier',
  CLIENT_TYPE_NOT_SUPPORTED: 'invalid_identifier',
  POSTCODE_DOES_NOT_MATCH: 'invalid_identifier',
  POSTCODE_FORMAT_INVALID: 'invalid_identifier',
  VAT_REG_DATE_DOES_NOT_MATCH: 'invalid_identifier',
  VAT_REG_DATE_FORMAT_INVALID: 'invalid_identifier'
}

const codeOf = (err: unknown): string => {
  if (err instanceof AgentAuthorisationError) return err.code
  if (err instanceof HmrcCallError) return err.hmrc?.code ?? err.outcome.toUpperCase().replace(/-/g, '_')
  return 'ERROR'
}

/** Asks one connection; for Income Tax the agent type is found by trying main, then supporting. */
async function askConnection(d: RelationshipDeps, account: AgentAccount, i: CheckAuthorisationInput, o: RelationshipCallOptions): Promise<ConnectionAnswer> {
  const connectionId = account.connectionId
  const types: AgentType[] = i.facts.service === 'MTD-IT' ? ['main', 'supporting'] : ['main']
  try {
    for (const agentType of types) {
      const facts: AgentClient = i.facts.service === 'MTD-IT' ? { ...i.facts, agentType } : i.facts
      if (await checkRelationship(d.hmrc, account, facts, { ...o, clientId: i.clientId })) return { connectionId, answer: 'authorised', agentType }
    }
    return { connectionId, answer: 'not-authorised' }
  } catch (err) {
    if (err instanceof AgentAuthorisationError) {
      const state = REFUSAL_STATES[err.code]
      if (state !== undefined) return { connectionId, answer: 'refused', state, code: err.code }
    }
    // §26.3: a 403 CLIENT_OR_AGENT_NOT_AUTHORISED / FORBIDDEN, or a 401 that is this client's only, says nothing about the other connections.
    if (err instanceof HmrcCallError && (err.outcome === 'not-authorised' || err.outcome === 'client-not-reachable')) return { connectionId, answer: 'forbidden', code: codeOf(err) }
    return { connectionId, answer: 'failed', code: codeOf(err), error: err }
  }
}

interface RowWrite {
  state: RelationshipState | null // null keeps the stored state (unknown for a new row)
  agentType: AgentType | null | undefined // undefined keeps the stored agent type
  good: boolean
  errorCode: string | null
  /** Stored states this write leaves as they are (with their `state_since`), whatever `state` says. */
  keep?: readonly RelationshipState[]
}

/**
 * An active VAT authorisation says nothing about the trader's insolvency or
 * HMRC's VAT record (07 §27.4; C10.15, P8.65s): an `authorised` answer
 * leaves these states, which the obligations look sets, as they are.
 */
const VAT_STATES_AN_AUTHORISATION_KEEPS: readonly RelationshipState[] = ['insolvent', 'not_found']

function writeRelationship(db: Db, environment: HmrcEnvironment, clientId: number, service: AgentService, connectionId: number, fp: string, w: RowWrite, at: string): void {
  const existing = db.prepare(`SELECT ${RELATIONSHIP_COLUMNS} FROM hmrc_relationships WHERE client_id = ? AND service = ? AND connection_id = ?`).get(clientId, service, connectionId) as
    | RelationshipRow
    | undefined
  const stored = existing ? asState(existing.state) : 'unknown'
  const state = w.state === null || (existing !== undefined && w.keep?.includes(stored) === true) ? stored : w.state
  const agentType = w.agentType === undefined ? (existing?.agent_type ?? null) : w.agentType
  const failures = w.good ? 0 : (existing?.failures_in_a_row ?? 0) + 1
  const lastGood = w.good ? at : (existing?.last_good_at ?? null)
  if (existing === undefined) {
    db.prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, agent_type, state, state_since, last_attempt_at, last_good_at, failures_in_a_row, last_error_code, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(environment, clientId, service, connectionId, fp, agentType, state, at, at, lastGood, failures, w.errorCode, at, at)
    return
  }
  const since = existing.state === state ? existing.state_since : at
  db.prepare(
    `UPDATE hmrc_relationships SET environment = ?, identifier_fp = ?, agent_type = ?, state = ?, state_since = ?, last_attempt_at = ?, last_good_at = ?, failures_in_a_row = ?, last_error_code = ?, updated_at = ?
     WHERE id = ?`
  ).run(environment, fp, agentType, state, since, at, lastGood, failures, w.errorCode, at, existing.id)
}

/**
 * Checks the client's authorisation for the service under every connection
 * of the environment and writes one relationship row per connection: the
 * state, the agent type, the last attempt and last good answer, the
 * failures in a row, the last error code, and the identifier's keyed
 * fingerprint. A connection that HMRC refuses with 403
 * CLIENT_OR_AGENT_NOT_AUTHORISED / FORBIDDEN is `not_authorised` only when
 * no connection is authorised. When no connection gives an answer at all,
 * the failures are recorded and the first error is thrown.
 */
export async function checkAuthorisation(d: RelationshipDeps, i: CheckAuthorisationInput, o: RelationshipCallOptions = {}): Promise<CheckAuthorisationResult> {
  assertClient(d.db, i.clientId)
  const connections = listConnections(d.db, d.environment)
  if (connections.length === 0) throw new Error('The practice is not connected to HMRC in this environment. Connect in Settings → HMRC.')
  const fp = identifierFingerprint(i.facts)
  const answers: ConnectionAnswer[] = []
  for (const c of connections) answers.push(await askConnection(d, { connectionId: c.id, arn: c.arn }, i, o))

  const authorised = answers.find((a): a is Extract<ConnectionAnswer, { answer: 'authorised' }> => a.answer === 'authorised') ?? null
  const now = clock(d)
  const at = nowIso(now)
  d.db.transaction(() => {
    for (const a of answers) {
      const w: RowWrite =
        a.answer === 'authorised'
          ? { state: 'ok', agentType: a.agentType, good: true, errorCode: null, keep: i.facts.service === 'MTD-VAT' ? VAT_STATES_AN_AUTHORISATION_KEEPS : undefined }
          : a.answer === 'not-authorised'
            ? { state: 'not_authorised', agentType: null, good: true, errorCode: null }
            : a.answer === 'refused'
              ? { state: a.state, agentType: null, good: true, errorCode: a.code }
              : a.answer === 'forbidden'
                ? { state: authorised ? null : 'not_authorised', agentType: authorised ? undefined : null, good: false, errorCode: a.code }
                : { state: null, agentType: undefined, good: false, errorCode: a.code }
      writeRelationship(d.db, d.environment, i.clientId, i.facts.service, a.connectionId, fp, w, at)
    }
  })()

  const relationships = listClientRelationships(d.db, d.environment, i.clientId).filter((r) => r.service === i.facts.service)
  const refused = answers.find((a): a is Extract<ConnectionAnswer, { answer: 'refused' }> => a.answer === 'refused')
  let result: CheckAuthorisationResult
  if (authorised) result = { state: 'ok', connectionId: authorised.connectionId, agentType: authorised.agentType, answers, relationships }
  else if (refused) result = { state: refused.state, connectionId: null, agentType: null, answers, relationships }
  else if (answers.some((a) => a.answer === 'not-authorised' || a.answer === 'forbidden')) result = { state: 'not_authorised', connectionId: null, agentType: null, answers, relationships }
  else {
    const failed = answers.find((a): a is Extract<ConnectionAnswer, { answer: 'failed' }> => a.answer === 'failed')
    throw failed?.error ?? new Error('HMRC gave no answer about this client.')
  }
  passOnRelationship(d, i.clientId, i.facts.service, result, now)
  return result
}

/**
 * Passes the client's state for the service to references, and tells the
 * assignee when an active authorisation was lost. For Income Tax not
 * authorised, the agent type is left to references (the record that was
 * active).
 */
function passOnRelationship(d: RelationshipDeps, clientId: number, service: AgentService, r: Pick<CheckAuthorisationResult, 'state' | 'agentType'>, now: Date): void {
  const agentType: AgentType | null = r.agentType ?? (service === 'MTD-VAT' ? 'main' : null)
  const applied = applyHmrcRelationship(d.db, d.actor ?? null, { kind: 'relationship', clientId, service, agentType, state: r.state }, now)
  const change = relationshipChange(applied)
  if (change === null) return
  const lostType: AgentType = service === 'MTD-VAT' ? 'main' : applied.service === 'mtd_income_tax_supporting' ? 'supporting' : 'main'
  notifyAuthorisationChanged(d.db, { environment: d.environment, clientId, service, agentType: lostType, change, eventKey: nowIso(now) }, now)
}

// ── De-authorising ──────────────────────────────────────────────────────────

/**
 * Ends the relationship under the connection and records it: the
 * relationship row becomes `not_authorised`, and the client's accepted
 * requests for the service under that connection become `deauthorised`.
 * HMRC's NO_RELATIONSHIP (there was none to end) is recorded the same way.
 */
export async function deauthorise(d: RelationshipDeps, i: DeauthoriseInput, o: RelationshipCallOptions = {}): Promise<DeauthoriseResult> {
  assertClient(d.db, i.clientId)
  const account = accountOf(d, i.connectionId)
  const fp = identifierFingerprint(i.client)
  const result = await deauthoriseClient(d.hmrc, account, i.client, { ...o, clientId: i.clientId })
  const now = clock(d)
  const at = nowIso(now)
  const agentType = agentTypeOf(i.client)
  d.db.transaction(() => {
    writeRelationship(d.db, d.environment, i.clientId, i.client.service, i.connectionId, fp, { state: 'not_authorised', agentType: null, good: true, errorCode: null }, at)
    const ended = d.db
      .prepare(`SELECT id, status FROM hmrc_invitations WHERE environment = ? AND client_id = ? AND service = ? AND connection_id = ? AND agent_type = ? AND status IN ('accepted', 'partialauth')`)
      .all(d.environment, i.clientId, i.client.service, i.connectionId, agentType) as Array<{ id: number; status: string }>
    for (const e of ended) {
      d.db.prepare(`UPDATE hmrc_invitations SET status = 'deauthorised', updated_at = ? WHERE id = ?`).run(at, e.id)
      passOnRequest(d, e.id, asStatus(e.status), now)
    }
    // The practice ended it: references records an active authorisation as removed, and nobody is told it was lost.
    applyHmrcRelationship(d.db, d.actor ?? null, { kind: 'relationship', clientId: i.clientId, service: i.client.service, agentType, state: 'not_authorised' }, now)
  })()
  return result
}
