/**
 * The HMRC sync's store (07 §27.1 phase 1 and phase 2, §27.2 rows 1214 to
 * 1218 and 1223, §27.3, §28 "partial or malformed data" and "rules or parser
 * version changes"; OD-44; C10.7, P8.57).
 *
 *   phase 1     stageResponse() keeps one response exactly as HMRC sent it
 *               in `hmrc_snapshots`, `pending`, with its SHA-256 and the
 *               parser version that read it. A response with the content
 *               hash of the accepted snapshot for the same client, endpoint
 *               and request writes nothing (`unchanged`). The endpoint's
 *               hand-written parser reads it at once: a body it refuses
 *               (one obligation with no `due`, a list that is not a list,
 *               not JSON) is stored `rejected` with why, and the accepted
 *               snapshot before it is kept and stays the record.
 *   rejected by a partner
 *               an answer a partner rejected (shadow.ts, rejectHeld()) is
 *               remembered by its content (OD-71): while it is the last
 *               answer decided for its client, endpoint and request, and
 *               the client's record is as it was (recordMark()), the same
 *               content hash is not staged again (`unchanged`, naming the
 *               rejected snapshot, which phase 2 passes over). A different
 *               answer from HMRC, or a changed record, is staged as before.
 *   phase 2     acceptClientSnapshots() takes one client's results of one
 *               look, in one transaction: each pending (or held) snapshot
 *               becomes `accepted` and the accepted one before it
 *               `superseded`; the normalised rows are upserted with first
 *               seen and last seen (`vat_obligations`, `vat_liabilities`,
 *               `vat_payments`, `vat_penalties`, `vat_customer_info`). Each
 *               endpoint stands alone, so a liabilities failure never
 *               blocks obligations.
 *   removals    rows are never deleted. Obligations are read as a pair: the
 *               open ones (no window) and a window fetched in full. Only
 *               when both halves came back readable in the same look is the
 *               window *complete*, and then an obligation HMRC no longer
 *               lists, whose whole period lies inside that window, gets
 *               `gone_since`; one that comes back has it cleared. A missing
 *               or rejected half means no removals.
 *   the key     HMRC's period key goes to `vat_obligations.period_key` and
 *               nowhere else the store writes: nothing returned from here
 *               carries it. A `0000` obligation (transactions outside a
 *               period) is stored like any other; matching it to a deadline
 *               is the fact source's to refuse (§27.1 slots).
 *   upgrade     reparseStored() reads the stored accepted and held bodies
 *               again with the current parser, without calling HMRC, and
 *               upserts what they say.
 *   the start   discardUnfinished() drops the `pending` snapshots of looks
 *               that did not finish (no run, or a run no longer running);
 *               the sync service marks a stale run `interrupted` first.
 *   retention   per client, endpoint and request, the latest accepted, the
 *               latest held and the two before them are kept; older ones
 *               are deleted (OD-44). Pending snapshots are left to the start.
 *
 * Nothing here calls HMRC: the sync service (P8.58) makes the calls and
 * hands the bodies in.
 *
 *   income tax  the Income Tax (MTD) endpoints (07 §27.2 rows 1224 to 1229,
 *               §27.3; P8.81) go through the same two phases, under
 *               service `MTD-IT`, each read by its API client's own parser:
 *               the status per tax year (`itsa_status`; a year HMRC leaves
 *               out keeps its row), the businesses (`itsa_businesses`: the
 *               list replaces the client's set, each business's own read
 *               fills its row; a business read is stored under
 *               `business=<letters>`, a keyed digest of HMRC's id, since a
 *               request key never holds six digits in a row), the quarterly
 *               updates for a tax year and the year's tax return
 *               (`itsa_obligations`, never deleted: the tax year's quarterly
 *               answer is a window fetched in full, so a quarter it no
 *               longer lists gets `gone_since`, and so does a tax return its
 *               year's answer no longer lists), the calculations listed
 *               (`itsa_calculations`), the Self Assessment balance and
 *               payments (`sa_account_snapshots`) and the penalties
 *               (`sa_penalties`). A request key's `taxYear` is the year the
 *               parser reads the answer for. HMRC's `NO_OBLIGATIONS_FOUND`
 *               arrives as `null`, nothing held. Which client is read for
 *               what (a supporting agent never reads Calculations or the SA
 *               account) is the sync service's gate.
 *   year to     the Business Income Source Summary (07 §25.1, §27.2 row
 *   date        1232; OD-73 (a), P8.83g) is one more Income Tax endpoint,
 *               read by biss.ts's parser. Its request key names the tax
 *               year, the type of business asked for and the business by
 *               its digest (`business=<letters>`); the row goes to
 *               `itsa_biss` under the id of the client's stored business
 *               with that digest, one per business and tax year, replaced.
 *               HMRC's "nothing held" (no update received yet) and a
 *               business no longer stored write no row. It feeds no
 *               deadline.
 */
import { createHash } from 'node:crypto'
import { isCivilDate, type CivilDate } from '@shared/domain/dates'
import type { Db } from '../../../db/connection'
import type { HmrcSnapshotsRow } from '../../../db/schema.generated'
import type { HmrcEnvironment } from '../config'
import {
  INFORMATION_PATH,
  LIABILITIES_PATH,
  OBLIGATIONS_PATH,
  PAYMENTS_PATH,
  PENALTIES_PATH,
  readCustomerInfo,
  readLiability,
  readObligation,
  readPayment,
  readPenalties,
  VatAnswerError,
  type VatCustomerInfo,
  type VatLiability,
  type VatObligation,
  type VatPayment,
  type VatPenalties
} from '../apis/vat'
import {
  BUSINESS_LIST_PATH,
  BUSINESS_PATH,
  readBusiness,
  readSummary as readBusinessSummary,
  type ItsaBusiness,
  type ItsaBusinessSummary
} from '../apis/itsa/business-details'
import { BISS_PATH, readSummary, type BissBusinessType, type BissSummary } from '../apis/itsa/biss'
import { CALCULATIONS_PATH, readCalculations, type ItsaCalculationListed } from '../apis/itsa/calculations'
import { ITSA_STATUS_PATH, ItsaAnswerError, readStatuses, type ItsaYearStatusRead } from '../apis/itsa/individual-details'
import { QUARTERLY_OBLIGATIONS_PATH, TAX_RETURN_OBLIGATIONS_PATH, readQuarterly, readTaxReturn, type ItsaObligationRead } from '../apis/itsa/obligations'
import {
  BALANCE_PATH,
  PAYMENTS_PATH as SA_PAYMENTS_PATH,
  PENALTIES_PATH as SA_PENALTIES_PATH,
  readBalance,
  readPayments as readSaPayments,
  readPenalties as readSaPenalties,
  type SaBalance,
  type SaPayment,
  type SaPaymentsSummary,
  type SaPenalties,
  type SaTransaction
} from '../apis/itsa/sa-accounts'
import { forgetVatNameOfAnotherNumber } from '../vat-check-run'

/** The version of the parsers below; a change to what any of them reads gets a new one, and the stored bodies are read again. */
export const PARSER_VERSION = 'vat-1.0/1'

/** The VAT (MTD) endpoints the store can read, by HMRC's path template. */
export const STORED_ENDPOINTS = [OBLIGATIONS_PATH, LIABILITIES_PATH, PAYMENTS_PATH, PENALTIES_PATH, INFORMATION_PATH] as const
/** The Income Tax (MTD) endpoints the store can read (P8.81). */
export const ITSA_ENDPOINTS = [
  QUARTERLY_OBLIGATIONS_PATH,
  TAX_RETURN_OBLIGATIONS_PATH,
  ITSA_STATUS_PATH,
  BUSINESS_LIST_PATH,
  BUSINESS_PATH,
  CALCULATIONS_PATH,
  BALANCE_PATH,
  SA_PAYMENTS_PATH,
  SA_PENALTIES_PATH,
  BISS_PATH
] as const
/** Every endpoint the store can read, VAT's and Income Tax's, by HMRC's path template. */
export const SNAPSHOT_ENDPOINTS = [...STORED_ENDPOINTS, ...ITSA_ENDPOINTS] as const
/** A VAT (MTD) endpoint. */
export type StoredEndpoint = (typeof STORED_ENDPOINTS)[number]
export type VatEndpoint = StoredEndpoint
export type ItsaEndpoint = (typeof ITSA_ENDPOINTS)[number]
/** Any endpoint the store reads. */
export type SnapshotEndpoint = (typeof SNAPSHOT_ENDPOINTS)[number]

export const isItsaEndpoint = (endpoint: string): endpoint is ItsaEndpoint => (ITSA_ENDPOINTS as readonly string[]).includes(endpoint)

/**
 * The request key's value for one business's read: a digest of HMRC's
 * business id written in the letters a to p, so the key never holds the
 * id's digits (hmrc_snapshots refuses six in a row) and stays the same for
 * the same business.
 */
export function businessKey(businessId: string): string {
  const hex = createHash('sha256').update(`itsa-business:${businessId}`, 'utf8').digest('hex').slice(0, 16)
  return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('')
}

export type HmrcService = 'MTD-VAT' | 'MTD-IT'

/** What an endpoint's parser makes of a body. */
export type Parsed =
  | { endpoint: typeof OBLIGATIONS_PATH; obligations: VatObligation[] }
  | { endpoint: typeof LIABILITIES_PATH; liabilities: VatLiability[] }
  | { endpoint: typeof PAYMENTS_PATH; payments: VatPayment[] }
  | { endpoint: typeof PENALTIES_PATH; penalties: VatPenalties }
  | { endpoint: typeof INFORMATION_PATH; info: VatCustomerInfo | null }
  | { endpoint: typeof ITSA_STATUS_PATH; statuses: ItsaYearStatusRead[] }
  | { endpoint: typeof BUSINESS_LIST_PATH; businesses: ItsaBusinessSummary[] }
  | { endpoint: typeof BUSINESS_PATH; business: ItsaBusiness | null }
  | { endpoint: typeof QUARTERLY_OBLIGATIONS_PATH; obligations: ItsaObligationRead[] }
  | { endpoint: typeof TAX_RETURN_OBLIGATIONS_PATH; taxYear: string | null; obligations: ItsaObligationRead[] }
  | { endpoint: typeof CALCULATIONS_PATH; calculations: ItsaCalculationListed[] }
  | { endpoint: typeof BALANCE_PATH; balance: { summary: SaBalance; details: SaTransaction[] } }
  | { endpoint: typeof SA_PAYMENTS_PATH; payments: { summary: SaPaymentsSummary; details: SaPayment[] } }
  | { endpoint: typeof SA_PENALTIES_PATH; penalties: SaPenalties }
  /** `business` is the request key's digest of the business (businessKey); the summary's own `businessId` is empty until the store names it. */
  | { endpoint: typeof BISS_PATH; business: string | null; summary: BissSummary | null }

/** The types of business HMRC gives a year-to-date summary for, as `itsa_biss` stores them. */
export const BISS_TYPES: readonly BissBusinessType[] = ['self_employment', 'uk_property', 'foreign_property']

/** One response as the sync received it. */
export interface FetchedResponse {
  environment: HmrcEnvironment
  clientId: number
  service: HmrcService
  runId: number | null
  endpoint: SnapshotEndpoint
  /** The query as sent, without identifiers; undefined values are left out. */
  query?: Record<string, string | undefined>
  /** The date range asked for, when there is one. */
  window?: { from: CivilDate; to: CivilDate } | null
  /** The body exactly as HMRC sent it; `null` (the text) for HMRC's "nothing held". */
  body: string
}

/**
 * What phase 1 made of one response. Never a period key. `unchanged` names
 * the accepted snapshot the answer repeats, or the snapshot a partner
 * rejected that it repeats (never accepted: phase 2 passes it over).
 */
export type StageResult =
  | { outcome: 'pending'; snapshotId: number; endpoint: SnapshotEndpoint }
  | { outcome: 'unchanged'; snapshotId: number; endpoint: SnapshotEndpoint }
  | { outcome: 'rejected'; snapshotId: number; endpoint: SnapshotEndpoint; reason: string }

/** What phase 2 did for one client. Counts only: never a period key. */
export interface AcceptResult {
  accepted: number
  superseded: number
  obligations: { added: number; updated: number; gone: number; back: number }
  liabilities: { added: number; updated: number }
  payments: { added: number; updated: number }
  penalties: boolean
  info: boolean
  /** The obligations window fetched in full in this look, or null when the pair was not complete (nothing removed). */
  complete: { from: CivilDate; to: CivilDate } | null
  /** What the Income Tax answers wrote (P8.81); all 0 for a VAT look. */
  itsa: ItsaCounts
}

/** What phase 2 did with one client's Income Tax answers. Counts only: never a NINO or business id. */
export interface ItsaCounts {
  statuses: number
  businesses: { upserted: number; removed: number }
  obligations: { added: number; updated: number; gone: number; back: number }
  calculations: number
  account: number
  penalties: boolean
  /** Year-to-date summaries written to `itsa_biss` (P8.83g). */
  summaries: number
}

const noItsaCounts = (): ItsaCounts => ({
  statuses: 0,
  businesses: { upserted: 0, removed: 0 },
  obligations: { added: 0, updated: 0, gone: 0, back: 0 },
  calculations: 0,
  account: 0,
  penalties: false,
  summaries: 0
})

const noAcceptResult = (): AcceptResult => ({
  accepted: 0,
  superseded: 0,
  obligations: { added: 0, updated: 0, gone: 0, back: 0 },
  liabilities: { added: 0, updated: 0 },
  payments: { added: 0, updated: 0 },
  penalties: false,
  info: false,
  complete: null,
  itsa: noItsaCounts()
})

export interface StoreOptions {
  /** The parser version to record; PARSER_VERSION unless a test plays an older one. */
  parserVersion?: string
}

/** A snapshot as the store reads it, its CHECKed text columns narrowed to their values. */
type SnapshotRow = Pick<
  HmrcSnapshotsRow,
  | 'id'
  | 'environment'
  | 'client_id'
  | 'service'
  | 'run_id'
  | 'endpoint'
  | 'request_key'
  | 'window_from'
  | 'window_to'
  | 'body'
  | 'content_hash'
  | 'parser_version'
  | 'state'
  | 'fetched_at'
> & {
  environment: HmrcEnvironment
  service: HmrcService
  state: 'pending' | 'accepted' | 'held' | 'rejected' | 'superseded'
}

const isStored = (endpoint: string): endpoint is SnapshotEndpoint => (SNAPSHOT_ENDPOINTS as readonly string[]).includes(endpoint)

/** The query as stored: keys in order, `k=v` joined by `&`, undefined left out; '' when there is none. */
export function requestKey(query: Record<string, string | undefined> = {}): string {
  return Object.keys(query)
    .filter((k) => query[k] !== undefined)
    .sort()
    .map((k) => `${k}=${query[k] as string}`)
    .join('&')
}

export const contentHash = (body: string): string => createHash('sha256').update(body, 'utf8').digest('hex')

const listIn = (doc: unknown, key: string): unknown[] => {
  if (doc === null) return []
  if (typeof doc !== 'object' || Array.isArray(doc)) throw new VatAnswerError('the answer is not an object')
  const v = (doc as Record<string, unknown>)[key]
  if (v === undefined) return []
  if (!Array.isArray(v)) throw new VatAnswerError(`the ${key} are not a list`)
  return v
}

/** One value of a stored request key ('taxYear=2026-27&x=y'), or null. */
export function keyValue(key: string, name: string): string | null {
  for (const part of key.split('&')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at) === name) return part.slice(at + 1)
  }
  return null
}

const ITSA_API: Readonly<Record<ItsaEndpoint, string>> = {
  [QUARTERLY_OBLIGATIONS_PATH]: 'Obligations',
  [TAX_RETURN_OBLIGATIONS_PATH]: 'Obligations',
  [ITSA_STATUS_PATH]: 'Self Assessment Individual Details',
  [BUSINESS_LIST_PATH]: 'Business Details',
  [BUSINESS_PATH]: 'Business Details',
  [CALCULATIONS_PATH]: 'Individual Calculations',
  [BALANCE_PATH]: 'Self Assessment Accounts',
  [SA_PAYMENTS_PATH]: 'Self Assessment Accounts',
  [SA_PENALTIES_PATH]: 'Self Assessment Accounts',
  [BISS_PATH]: 'Business Income Source Summary'
}

/** The Income Tax parsers (P8.81): each API client's own, read in full or refused. */
function parseItsa(endpoint: ItsaEndpoint, doc: unknown, key: string): Parsed {
  if (doc !== null && (typeof doc !== 'object' || Array.isArray(doc))) throw new ItsaAnswerError(ITSA_API[endpoint], 'the answer is not an object')
  const taxYear = keyValue(key, 'taxYear')
  switch (endpoint) {
    case QUARTERLY_OBLIGATIONS_PATH:
      return { endpoint, obligations: readQuarterly(doc) }
    case TAX_RETURN_OBLIGATIONS_PATH:
      return { endpoint, taxYear, obligations: readTaxReturn(doc).map((o) => (taxYear === null ? o : { ...o, taxYear })) }
    case ITSA_STATUS_PATH:
      return { endpoint, statuses: readStatuses(doc, taxYear ?? '') }
    case BUSINESS_LIST_PATH: {
      const list = doc === null ? undefined : (doc as Record<string, unknown>).listOfBusinesses
      if (list !== undefined && !Array.isArray(list)) throw new ItsaAnswerError(ITSA_API[endpoint], 'the businesses are not a list')
      return { endpoint, businesses: (list ?? []).map(readBusinessSummary) }
    }
    case BUSINESS_PATH:
      return { endpoint, business: doc === null ? null : readBusiness(doc) }
    case CALCULATIONS_PATH:
      return { endpoint, calculations: readCalculations(doc, taxYear ?? '') }
    case BALANCE_PATH:
      return { endpoint, balance: readBalance(doc) }
    case SA_PAYMENTS_PATH:
      return { endpoint, payments: readSaPayments(doc) }
    case SA_PENALTIES_PATH:
      return { endpoint, penalties: readSaPenalties(doc ?? {}) }
    case BISS_PATH: {
      const business = keyValue(key, 'business')
      if (doc === null) return { endpoint, business, summary: null }
      const type = BISS_TYPES.find((t) => t === keyValue(key, 'type'))
      if (taxYear === null || type === undefined) throw new ItsaAnswerError(ITSA_API[endpoint], 'the summary has no tax year or type of business')
      return { endpoint, business, summary: readSummary(doc, { businessId: '', typeOfBusiness: type }, taxYear) }
    }
  }
}

/**
 * The hand-written parser for one endpoint. Throws (a VatAnswerError or an
 * ItsaAnswerError, or "not JSON") on anything it cannot read in full: half
 * an obligation list would let the sync think a period had gone. `key` is
 * the stored request key, which names the tax year an Income Tax answer is
 * for.
 */
export function parseBody(endpoint: SnapshotEndpoint, body: string, key = ''): Parsed {
  let doc: unknown
  try {
    doc = JSON.parse(body)
  } catch {
    throw new VatAnswerError('the answer is not JSON')
  }
  if (isItsaEndpoint(endpoint)) return parseItsa(endpoint, doc, key)
  switch (endpoint) {
    case OBLIGATIONS_PATH:
      return { endpoint, obligations: listIn(doc, 'obligations').map(readObligation) }
    case LIABILITIES_PATH:
      return { endpoint, liabilities: listIn(doc, 'liabilities').map(readLiability) }
    case PAYMENTS_PATH:
      return { endpoint, payments: listIn(doc, 'payments').map(readPayment) }
    case PENALTIES_PATH:
      if (doc !== null && (typeof doc !== 'object' || Array.isArray(doc))) throw new VatAnswerError('the penalties are not an object')
      return { endpoint, penalties: readPenalties(doc ?? {}) }
    case INFORMATION_PATH:
      if (doc !== null && (typeof doc !== 'object' || Array.isArray(doc))) throw new VatAnswerError('the customer information is not an object')
      return { endpoint, info: doc === null ? null : readCustomerInfo(doc) }
  }
}

const reasonOf = (err: unknown): string => {
  const m = err instanceof Error && err.message.trim() ? err.message.trim() : 'HMRC’s answer could not be read.'
  return m.length > 500 ? `${m.slice(0, 499)}…` : m
}

const accepted = (db: Db, r: { environment: string; clientId: number; endpoint: string; requestKey: string }): SnapshotRow | undefined =>
  db
    .prepare(`SELECT * FROM hmrc_snapshots WHERE client_id = ? AND environment = ? AND endpoint = ? AND request_key = ? AND state = 'accepted'`)
    .get(r.clientId, r.environment, r.endpoint, r.requestKey) as SnapshotRow | undefined

/** How a partner's rejection starts in `reject_reason`, which tells it from a body the parser refused. */
export const REJECTED_BY = 'Rejected by '
const RECORD_TAG = /^(.*) \[record ([0-9a-f]{16})\]$/s

/**
 * The client's record as the deadline plan reads it, as a short digest: its
 * type and status, its VAT number, stagger, scheme and registration date,
 * its year end and incorporation date, its tax references and its services
 * with their dates. A rejection is in force only while this stays the same.
 */
export function recordMark(db: Db, clientId: number): string {
  const client = db
    .prepare(
      `SELECT type, status, company_status, company_number, incorporation_date, year_end_month, year_end_day, vat_number, vat_stagger, vat_scheme,
         vat_registered_on, mtd_vat, utr, nino_enc FROM clients WHERE id = ?`
    )
    .get(clientId)
  const services = db
    .prepare(`SELECT service, frequency, starts_on, ends_on, active FROM client_services WHERE client_id = ? ORDER BY service, coalesce(starts_on, ''), coalesce(ends_on, ''), active, frequency`)
    .all(clientId)
  return createHash('sha256')
    .update(JSON.stringify([client ?? null, services]), 'utf8')
    .digest('hex')
    .slice(0, 16)
}

/** The `reject_reason` of an answer a partner rejects now: who, the note, and the record it was rejected against. */
export function rejectionReason(db: Db, clientId: number, byName: string, note: string | null): string {
  const tag = ` [record ${recordMark(db, clientId)}]`
  return `${`${REJECTED_BY}${byName}${note ? `: ${note}` : ''}`.slice(0, 500 - tag.length).trimEnd()}${tag}`
}

/** A partner's rejection read back from a `reject_reason`: the words a person reads, and the record's mark; null for a parser's refusal. */
export function partnerRejection(reason: string | null): { text: string; record: string } | null {
  if (reason === null || !reason.startsWith(REJECTED_BY)) return null
  const m = RECORD_TAG.exec(reason)
  return m === null ? null : { text: m[1], record: m[2] }
}

/**
 * The snapshot a partner rejected that is still in force for this content:
 * the last answer decided for the client, endpoint and request (bodies the
 * parser refused aside) is a partner's rejection with the same content hash,
 * made against the record as it is now. The window's dates are not compared:
 * they move every day, and the same answer a day later is the same answer.
 */
function rejectedInForce(db: Db, r: { environment: string; clientId: number; endpoint: string; requestKey: string }, hash: string): SnapshotRow | undefined {
  const rows = db
    .prepare(`SELECT * FROM hmrc_snapshots WHERE client_id = ? AND environment = ? AND endpoint = ? AND request_key = ? AND state <> 'pending' ORDER BY id DESC`)
    .all(r.clientId, r.environment, r.endpoint, r.requestKey) as Array<SnapshotRow & { reject_reason: string | null }>
  for (const row of rows) {
    const rejection = row.state === 'rejected' ? partnerRejection(row.reject_reason) : null
    // A body the parser refused is no answer: the one before it still stands.
    if (row.state === 'rejected' && rejection === null) continue
    return rejection !== null && row.content_hash === hash && rejection.record === recordMark(db, r.clientId) ? row : undefined
  }
  return undefined
}

/**
 * Phase 1: keeps one response. Unchanged (the accepted snapshot's content
 * hash, or that of an answer a partner rejected, while the rejection is in
 * force) writes nothing; one the parser refuses is kept `rejected`; anything
 * else is `pending` until phase 2.
 */
export function stageResponse(db: Db, r: FetchedResponse, now: Date, o: StoreOptions = {}): StageResult {
  if (!isStored(r.endpoint)) throw new Error('The HMRC sync store does not read this endpoint.')
  const window = r.window ?? null
  if (window !== null && (!isCivilDate(window.from) || !isCivilDate(window.to) || window.from > window.to)) throw new Error('A window is two real dates in order.')
  const key = requestKey(r.query)
  const hash = contentHash(r.body)
  const parserVersion = o.parserVersion ?? PARSER_VERSION
  const at = now.toISOString()

  const before = accepted(db, { environment: r.environment, clientId: r.clientId, endpoint: r.endpoint, requestKey: key })
  if (before !== undefined && before.content_hash === hash && before.window_from === (window?.from ?? null) && before.window_to === (window?.to ?? null)) {
    return { outcome: 'unchanged', snapshotId: before.id, endpoint: r.endpoint }
  }
  // An answer a partner rejected is not asked again until HMRC's answer or the record changes (OD-71).
  const refused = rejectedInForce(db, { environment: r.environment, clientId: r.clientId, endpoint: r.endpoint, requestKey: key }, hash)
  if (refused !== undefined) return { outcome: 'unchanged', snapshotId: refused.id, endpoint: r.endpoint }

  let reason: string | null = null
  try {
    parseBody(r.endpoint, r.body, key)
  } catch (err) {
    reason = reasonOf(err)
  }
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO hmrc_snapshots (environment, client_id, service, run_id, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, reject_reason, fetched_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      r.environment,
      r.clientId,
      r.service,
      r.runId,
      r.endpoint,
      key,
      window?.from ?? null,
      window?.to ?? null,
      r.body,
      hash,
      parserVersion,
      reason === null ? 'pending' : 'rejected',
      reason,
      at,
      reason === null ? null : at
    )
  const snapshotId = Number(lastInsertRowid)
  if (reason !== null) {
    prune(db, { environment: r.environment, clientId: r.clientId, endpoint: r.endpoint, requestKey: key })
    return { outcome: 'rejected', snapshotId, endpoint: r.endpoint, reason }
  }
  return { outcome: 'pending', snapshotId, endpoint: r.endpoint }
}

/** Phase 2 for a client the breaker holds: its pending snapshots wait, `held`, for a partner. */
export function holdSnapshots(db: Db, snapshotIds: readonly number[], now: Date): number {
  const hold = db.prepare(`UPDATE hmrc_snapshots SET state = 'held', decided_at = ? WHERE id = ? AND state = 'pending'`)
  let n = 0
  db.transaction(() => {
    for (const id of snapshotIds) n += hold.run(now.toISOString(), id).changes
  })()
  return n
}

const snapshot = (db: Db, id: number): SnapshotRow | undefined => db.prepare('SELECT * FROM hmrc_snapshots WHERE id = ?').get(id) as SnapshotRow | undefined

interface Readable {
  row: SnapshotRow
  parsed: Parsed
}

/**
 * Phase 2: accepts one client's results of one look, in one transaction,
 * and upserts the normalised rows. Results of other clients, rejected
 * results and snapshots no longer pending, held or accepted are passed over.
 */
export function acceptClientSnapshots(
  db: Db,
  input: { environment: HmrcEnvironment; clientId: number; results: readonly StageResult[]; now: Date }
): AcceptResult {
  const out = noAcceptResult()
  const at = input.now.toISOString()
  db.transaction(() => {
    const fresh: Readable[] = []
    const current: Readable[] = []
    for (const res of input.results) {
      if (res.outcome === 'rejected') continue
      const row = snapshot(db, res.snapshotId)
      if (row === undefined || row.client_id !== input.clientId || row.environment !== input.environment || !isStored(row.endpoint)) continue
      const want = res.outcome === 'unchanged' ? ['accepted'] : ['pending', 'held']
      if (!want.includes(row.state)) continue
      let parsed: Parsed
      try {
        parsed = parseBody(row.endpoint, row.body, row.request_key)
      } catch (err) {
        if (row.state !== 'accepted') db.prepare(`UPDATE hmrc_snapshots SET state = 'rejected', reject_reason = ?, decided_at = ? WHERE id = ?`).run(reasonOf(err), at, row.id)
        continue
      }
      ;(row.state === 'accepted' ? current : fresh).push({ row, parsed })
    }
    // A name kept from Check a UK VAT number for a number the client no longer holds goes at this look (OD-78).
    forgetVatNameOfAnotherNumber(db, input.environment, input.clientId)
    if (fresh.length === 0) return

    // Accepting a slot's answer supersedes its accepted one and every older held one (07 §27.1):
    // a held answer older than the slot's accepted one is stale and is never accepted over it.
    const supersede = db.prepare(
      `UPDATE hmrc_snapshots SET state = 'superseded', decided_at = ? WHERE client_id = ? AND environment = ? AND endpoint = ? AND request_key = ? AND id <> ?
         AND (state = 'accepted' OR (state = 'held' AND (fetched_at < ? OR (fetched_at = ? AND id < ?))))`
    )
    const newerAccepted = db.prepare(
      `SELECT 1 FROM hmrc_snapshots WHERE client_id = ? AND environment = ? AND endpoint = ? AND request_key = ? AND state = 'accepted'
         AND (fetched_at > ? OR (fetched_at = ? AND id > ?)) LIMIT 1`
    )
    const stale = db.prepare(`UPDATE hmrc_snapshots SET state = 'superseded', decided_at = ? WHERE id = ? AND state = 'held'`)
    const accept = db.prepare(`UPDATE hmrc_snapshots SET state = 'accepted', decided_at = ? WHERE id = ?`)
    for (let k = 0; k < fresh.length; k++) {
      const f = fresh[k]
      const r = f.row
      if (snapshot(db, r.id)?.state === 'superseded' || (r.state === 'held' && newerAccepted.get(r.client_id, r.environment, r.endpoint, r.request_key, r.fetched_at, r.fetched_at, r.id) !== undefined)) {
        out.superseded += stale.run(at, r.id).changes
        fresh.splice(k--, 1)
        continue
      }
      out.superseded += supersede.run(at, r.client_id, r.environment, r.endpoint, r.request_key, r.id, r.fetched_at, r.fetched_at, r.id).changes
      accept.run(f.row.fetched_at > at ? f.row.fetched_at : at, f.row.id)
      out.accepted++
      upsert(db, f, out)
    }

    // Removals: only on the complete pair (open, and a window fetched in full) of this look.
    const halves = [...fresh, ...current].filter((x) => x.row.endpoint === OBLIGATIONS_PATH)
    const open = halves.find((x) => x.row.window_from === null)
    const windowed = halves.find((x) => x.row.window_from !== null)
    if (open !== undefined && windowed !== undefined && (fresh.includes(open) || fresh.includes(windowed))) {
      const from = windowed.row.window_from as CivilDate
      const to = windowed.row.window_to as CivilDate
      out.complete = { from, to }
      const listed = new Set<string>()
      for (const h of [open, windowed]) if (h.parsed.endpoint === OBLIGATIONS_PATH) for (const ob of h.parsed.obligations) listed.add(ob.periodKey)
      const inside = db
        .prepare(`SELECT id, period_key FROM vat_obligations WHERE client_id = ? AND environment = ? AND gone_since IS NULL AND period_start >= ? AND period_end <= ?`)
        .all(input.clientId, input.environment, from, to) as Array<{ id: number; period_key: string }>
      const gone = db.prepare('UPDATE vat_obligations SET gone_since = max(last_seen_at, ?) WHERE id = ?')
      for (const row of inside) if (!listed.has(row.period_key)) out.obligations.gone += gone.run(at, row.id).changes
    }

    // Income Tax removals: a tax year's quarterly answer is fetched in full, and so is a year's tax return.
    for (const f of fresh) itsaRemovals(db, f, at, out.itsa)

    for (const f of fresh) prune(db, { environment: f.row.environment, clientId: f.row.client_id, endpoint: f.row.endpoint, requestKey: f.row.request_key })
  })()
  return out
}

/** Upserts the normalised rows one readable snapshot says, seen at its fetch time. */
function upsert(db: Db, s: Readable, out: AcceptResult): void {
  const { row, parsed } = s
  const seen = row.fetched_at
  const env = row.environment
  const client = row.client_id
  switch (parsed.endpoint) {
    case ITSA_STATUS_PATH:
    case BUSINESS_LIST_PATH:
    case BUSINESS_PATH:
    case QUARTERLY_OBLIGATIONS_PATH:
    case TAX_RETURN_OBLIGATIONS_PATH:
    case CALCULATIONS_PATH:
    case BALANCE_PATH:
    case SA_PAYMENTS_PATH:
    case SA_PENALTIES_PATH:
    case BISS_PATH:
      upsertItsa(db, { env, client, seen, parsed }, out.itsa)
      return
    case OBLIGATIONS_PATH: {
      const find = db.prepare('SELECT id, gone_since FROM vat_obligations WHERE client_id = ? AND environment = ? AND period_key = ?')
      const update = db.prepare(
        `UPDATE vat_obligations SET period_start = ?, period_end = ?, due_date = ?, status = ?, received_on = ?, last_seen_at = max(last_seen_at, ?), gone_since = NULL WHERE id = ?`
      )
      const insert = db.prepare(
        `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const ob of parsed.obligations) {
        const received = ob.status === 'fulfilled' ? ob.received : null
        const had = find.get(client, env, ob.periodKey) as { id: number; gone_since: string | null } | undefined
        if (had === undefined) {
          insert.run(env, client, ob.start, ob.end, ob.due, ob.status, received, ob.periodKey, seen, seen)
          out.obligations.added++
        } else {
          update.run(ob.start, ob.end, ob.due, ob.status, received, seen, had.id)
          out.obligations.updated++
          if (had.gone_since !== null) out.obligations.back++
        }
      }
      return
    }
    case LIABILITIES_PATH: {
      const existing = db
        .prepare('SELECT id, period_start, period_end, charge_type, due_date FROM vat_liabilities WHERE client_id = ? AND environment = ? ORDER BY id')
        .all(client, env) as Array<{ id: number; period_start: string | null; period_end: string | null; charge_type: string; due_date: string | null }>
      const used = new Set<number>()
      const update = db.prepare('UPDATE vat_liabilities SET original_pence = ?, outstanding_pence = ?, last_seen_at = max(last_seen_at, ?) WHERE id = ?')
      const insert = db.prepare(
        `INSERT INTO vat_liabilities (environment, client_id, period_start, period_end, charge_type, original_pence, outstanding_pence, due_date, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const l of parsed.liabilities) {
        const match = existing.find((e) => !used.has(e.id) && e.period_start === l.periodStart && e.period_end === l.periodEnd && e.charge_type === l.chargeType && e.due_date === l.due)
        if (match === undefined) {
          insert.run(env, client, l.periodStart, l.periodEnd, l.chargeType, l.originalPence, l.outstandingPence, l.due, seen, seen)
          out.liabilities.added++
        } else {
          used.add(match.id)
          update.run(l.originalPence, l.outstandingPence, seen, match.id)
          out.liabilities.updated++
        }
      }
      return
    }
    case PAYMENTS_PATH: {
      const existing = db.prepare('SELECT id, amount_pence, received_on FROM vat_payments WHERE client_id = ? AND environment = ? ORDER BY id').all(client, env) as Array<{
        id: number
        amount_pence: number
        received_on: string | null
      }>
      const used = new Set<number>()
      const update = db.prepare('UPDATE vat_payments SET last_seen_at = max(last_seen_at, ?) WHERE id = ?')
      const insert = db.prepare('INSERT INTO vat_payments (environment, client_id, amount_pence, received_on, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
      for (const p of parsed.payments) {
        const match = existing.find((e) => !used.has(e.id) && e.amount_pence === p.amountPence && e.received_on === p.received)
        if (match === undefined) {
          insert.run(env, client, p.amountPence, p.received, seen, seen)
          out.payments.added++
        } else {
          used.add(match.id)
          update.run(seen, match.id)
          out.payments.updated++
        }
      }
      return
    }
    case PENALTIES_PATH: {
      const p = parsed.penalties
      db.prepare(
        `INSERT INTO vat_penalties (environment, client_id, active_points, inactive_points, threshold, charges_pence, lpp_posted_pence, lpp_estimated_pence, details, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (client_id, environment) DO UPDATE SET active_points = excluded.active_points, inactive_points = excluded.inactive_points, threshold = excluded.threshold,
           charges_pence = excluded.charges_pence, lpp_posted_pence = excluded.lpp_posted_pence, lpp_estimated_pence = excluded.lpp_estimated_pence, details = excluded.details,
           last_seen_at = max(vat_penalties.last_seen_at, excluded.last_seen_at)`
      ).run(env, client, p.activePoints, p.inactivePoints, p.threshold, p.chargesPence, p.lppPostedPence, p.lppEstimatedPence, JSON.stringify(p.details), seen, seen)
      out.penalties = true
      return
    }
    case INFORMATION_PATH: {
      const i = parsed.info
      if (i === null) return
      db.prepare(
        // business_name is not HMRC's customer information: it is the name a person's Check a UK VAT number returned
        // (vat-check-run.ts, OD-78), so a look leaves it as it is.
        `INSERT INTO vat_customer_info (environment, client_id, effective_registration_date, frs_category, frs_start_date, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (client_id, environment) DO UPDATE SET effective_registration_date = excluded.effective_registration_date, frs_category = excluded.frs_category,
           frs_start_date = excluded.frs_start_date, last_seen_at = max(vat_customer_info.last_seen_at, excluded.last_seen_at)`
      ).run(env, client, i.effectiveRegistrationDate, i.frsCategory, i.frsStartDate, seen, seen)
      out.info = true
      return
    }
  }
}

// ── Income Tax (P8.81) ──────────────────────────────────────────────────────

/** The latency details as itsa_businesses keeps them: whole, the second year following the first, or none. */
function latencyOf(b: ItsaBusiness): ItsaBusiness['latency'] {
  const l = b.latency
  if (l === null) return null
  return Number(l.taxYear2.slice(0, 4)) === Number(l.taxYear1.slice(0, 4)) + 1 ? l : null
}

/** Upserts the normalised Income Tax rows one readable snapshot says, seen at its fetch time. */
function upsertItsa(db: Db, s: { env: HmrcEnvironment; client: number; seen: string; parsed: Parsed }, out: ItsaCounts): void {
  const { env, client, seen, parsed } = s
  switch (parsed.endpoint) {
    case ITSA_STATUS_PATH: {
      // A year HMRC leaves out keeps its row: a missing year means HMRC has said nothing, never "No Status".
      const put = db.prepare(
        `INSERT INTO itsa_status (environment, client_id, tax_year, status, status_reason, submitted_on, qualifying_income_pence, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (client_id, environment, tax_year) DO UPDATE SET status = excluded.status, status_reason = excluded.status_reason, submitted_on = excluded.submitted_on,
           qualifying_income_pence = excluded.qualifying_income_pence, last_seen_at = max(itsa_status.last_seen_at, excluded.last_seen_at)`
      )
      for (const y of parsed.statuses) {
        put.run(env, client, y.taxYear, y.status, y.statusReason, y.submittedOn, y.qualifyingIncomePence, seen, seen)
        out.statuses++
      }
      return
    }
    case BUSINESS_LIST_PATH: {
      // The list replaces the client's set: a business HMRC no longer lists goes.
      const listed = new Set(parsed.businesses.map((b) => b.businessId))
      const held = db.prepare('SELECT id, business_id FROM itsa_businesses WHERE client_id = ? AND environment = ?').all(client, env) as Array<{ id: number; business_id: string }>
      const del = db.prepare('DELETE FROM itsa_businesses WHERE id = ?')
      for (const h of held) if (!listed.has(h.business_id)) out.businesses.removed += del.run(h.id).changes
      const put = db.prepare(
        `INSERT INTO itsa_businesses (environment, client_id, business_id, type_of_business, trading_name, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (client_id, environment, business_id) DO UPDATE SET type_of_business = excluded.type_of_business, trading_name = excluded.trading_name,
           last_seen_at = max(itsa_businesses.last_seen_at, excluded.last_seen_at)`
      )
      for (const b of parsed.businesses) {
        put.run(env, client, b.businessId, b.typeOfBusiness, b.tradingName, seen, seen)
        out.businesses.upserted++
      }
      return
    }
    case BUSINESS_PATH: {
      const b = parsed.business
      if (b === null) return
      const l = latencyOf(b)
      db.prepare(
        `INSERT INTO itsa_businesses (environment, client_id, business_id, type_of_business, trading_name, commencement_date, cessation_date, accounting_type,
           quarterly_period_type, quarterly_type_tax_year, latency_end_date, latency_tax_year_1, latency_indicator_1, latency_tax_year_2, latency_indicator_2, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (client_id, environment, business_id) DO UPDATE SET type_of_business = excluded.type_of_business, trading_name = excluded.trading_name,
           commencement_date = excluded.commencement_date, cessation_date = excluded.cessation_date, accounting_type = excluded.accounting_type,
           quarterly_period_type = excluded.quarterly_period_type, quarterly_type_tax_year = excluded.quarterly_type_tax_year, latency_end_date = excluded.latency_end_date,
           latency_tax_year_1 = excluded.latency_tax_year_1, latency_indicator_1 = excluded.latency_indicator_1, latency_tax_year_2 = excluded.latency_tax_year_2,
           latency_indicator_2 = excluded.latency_indicator_2, last_seen_at = max(itsa_businesses.last_seen_at, excluded.last_seen_at)`
      ).run(
        env,
        client,
        b.businessId,
        b.typeOfBusiness,
        b.tradingName,
        b.commencementDate,
        b.cessationDate,
        b.accountingType,
        b.quarterlyPeriodType,
        b.quarterlyPeriodType === null ? null : b.quarterlyTypeTaxYear,
        l?.endDate ?? null,
        l?.taxYear1 ?? null,
        l?.indicator1 ?? null,
        l?.taxYear2 ?? null,
        l?.indicator2 ?? null,
        seen,
        seen
      )
      out.businesses.upserted++
      return
    }
    case QUARTERLY_OBLIGATIONS_PATH:
    case TAX_RETURN_OBLIGATIONS_PATH: {
      const quarter = db.prepare(
        `SELECT id, gone_since FROM itsa_obligations WHERE client_id = ? AND environment = ? AND kind = 'quarterly' AND business_id = ? AND period_end = ?`
      )
      const year = db.prepare(`SELECT id, gone_since FROM itsa_obligations WHERE client_id = ? AND environment = ? AND kind = 'tax_return' AND tax_year = ?`)
      const update = db.prepare(
        `UPDATE itsa_obligations SET tax_year = ?, type_of_business = ?, period_start = ?, period_end = ?, due_date = ?, status = ?, received_on = ?,
           last_seen_at = max(last_seen_at, ?), gone_since = NULL WHERE id = ?`
      )
      const insert = db.prepare(
        `INSERT INTO itsa_obligations (environment, client_id, kind, tax_year, business_id, type_of_business, period_start, period_end, due_date, status, received_on, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const o of parsed.obligations) {
        const received = o.status === 'fulfilled' ? o.receivedOn : null
        const had = (o.kind === 'quarterly' ? quarter.get(client, env, o.businessId, o.periodEnd) : year.get(client, env, o.taxYear)) as { id: number; gone_since: string | null } | undefined
        if (had === undefined) {
          insert.run(env, client, o.kind, o.taxYear, o.businessId, o.typeOfBusiness, o.periodStart, o.periodEnd, o.dueDate, o.status, received, seen, seen)
          out.obligations.added++
        } else {
          update.run(o.taxYear, o.typeOfBusiness, o.periodStart, o.periodEnd, o.dueDate, o.status, received, seen, had.id)
          out.obligations.updated++
          if (had.gone_since !== null) out.obligations.back++
        }
      }
      return
    }
    case CALCULATIONS_PATH: {
      const put = db.prepare(
        `INSERT INTO itsa_calculations (environment, client_id, calculation_id, calculation_type, tax_year, requested_by, calculated_at, outcome, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (environment, calculation_id) DO UPDATE SET calculation_type = excluded.calculation_type, tax_year = excluded.tax_year,
           requested_by = CASE WHEN itsa_calculations.triggered_by IS NULL THEN excluded.requested_by ELSE itsa_calculations.requested_by END,
           calculated_at = excluded.calculated_at, outcome = excluded.outcome, last_seen_at = max(itsa_calculations.last_seen_at, excluded.last_seen_at)
         WHERE itsa_calculations.client_id = excluded.client_id`
      )
      for (const c of parsed.calculations) {
        if (c.taxYear === '') continue
        out.calculations += put.run(env, client, c.calculationId, c.calculationType, c.taxYear, c.requestedBy, c.calculatedAt, c.outcome, seen, seen).changes
      }
      return
    }
    case BALANCE_PATH:
    case SA_PAYMENTS_PATH: {
      const part = parsed.endpoint === BALANCE_PATH ? 'balance_and_transactions' : 'payments_and_allocations'
      const { summary, details } = parsed.endpoint === BALANCE_PATH ? parsed.balance : parsed.payments
      out.account += db
        .prepare(
          `INSERT INTO sa_account_snapshots (environment, client_id, part, from_date, to_date, summary, details, retrieved_at, changed_at) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?)
           ON CONFLICT (client_id, environment, part) DO UPDATE SET
             changed_at = CASE WHEN sa_account_snapshots.summary = excluded.summary AND sa_account_snapshots.details = excluded.details THEN sa_account_snapshots.changed_at
               ELSE min(excluded.changed_at, max(sa_account_snapshots.retrieved_at, excluded.retrieved_at)) END,
             summary = excluded.summary, details = excluded.details, retrieved_at = max(sa_account_snapshots.retrieved_at, excluded.retrieved_at)`
        )
        .run(env, client, part, JSON.stringify(summary), JSON.stringify(details), seen, seen).changes
      return
    }
    case SA_PENALTIES_PATH: {
      const p = parsed.penalties
      db.prepare(
        `INSERT INTO sa_penalties (environment, client_id, active_points, inactive_points, threshold, charges_pence, lpp_posted_pence, lpp_estimated_pence, details, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (client_id, environment) DO UPDATE SET active_points = excluded.active_points, inactive_points = excluded.inactive_points, threshold = excluded.threshold,
           charges_pence = excluded.charges_pence, lpp_posted_pence = excluded.lpp_posted_pence, lpp_estimated_pence = excluded.lpp_estimated_pence, details = excluded.details,
           last_seen_at = max(sa_penalties.last_seen_at, excluded.last_seen_at)`
      ).run(env, client, p.activePoints, p.inactivePoints, p.threshold, p.chargesPence, p.lppPostedPence, p.lppEstimatedPence, JSON.stringify(p.details), seen, seen)
      out.penalties = true
      return
    }
    case BISS_PATH: {
      const y = parsed.summary
      if (y === null || parsed.business === null) return
      // The business the digest names, among those HMRC lists for the client; one no longer stored gets no row.
      const held = db.prepare('SELECT business_id FROM itsa_businesses WHERE client_id = ? AND environment = ? ORDER BY id').all(client, env) as Array<{ business_id: string }>
      const business = held.find((h) => businessKey(h.business_id) === parsed.business)
      if (business === undefined) return
      out.summaries += db
        .prepare(
          `INSERT INTO itsa_biss (environment, client_id, business_id, type_of_business, tax_year, income_pence, expenses_pence, additions_pence, deductions_pence,
             net_profit_pence, taxable_profit_pence, net_loss_pence, taxable_loss_pence, first_seen_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (client_id, environment, business_id, tax_year) DO UPDATE SET type_of_business = excluded.type_of_business, income_pence = excluded.income_pence,
             expenses_pence = excluded.expenses_pence, additions_pence = excluded.additions_pence, deductions_pence = excluded.deductions_pence,
             net_profit_pence = excluded.net_profit_pence, taxable_profit_pence = excluded.taxable_profit_pence, net_loss_pence = excluded.net_loss_pence,
             taxable_loss_pence = excluded.taxable_loss_pence, last_seen_at = max(itsa_biss.last_seen_at, excluded.last_seen_at)`
        )
        .run(
          env,
          client,
          business.business_id,
          y.typeOfBusiness,
          y.taxYear,
          y.incomePence,
          y.expensesPence,
          y.additionsPence,
          y.deductionsPence,
          y.netProfitPence,
          y.taxableProfitPence,
          y.netLossPence,
          y.taxableLossPence,
          seen,
          seen
        ).changes
      return
    }
    default:
      return
  }
}

/**
 * Income Tax removals, on a snapshot accepted in this look: rows are never
 * deleted. A tax year's quarterly answer (its window, the year) is fetched in
 * full, so a quarter ending in it that HMRC no longer lists gets
 * `gone_since`; a year's tax return answer that no longer lists it does too.
 */
function itsaRemovals(db: Db, f: Readable, at: string, out: ItsaCounts): void {
  const { row, parsed } = f
  const gone = db.prepare('UPDATE itsa_obligations SET gone_since = max(last_seen_at, ?) WHERE id = ?')
  if (parsed.endpoint === QUARTERLY_OBLIGATIONS_PATH && row.window_from !== null && row.window_to !== null) {
    const listed = new Set(parsed.obligations.map((o) => `${o.businessId}|${o.periodEnd}`))
    const inside = db
      .prepare(
        `SELECT id, business_id, period_end FROM itsa_obligations WHERE client_id = ? AND environment = ? AND kind = 'quarterly' AND gone_since IS NULL AND period_end >= ? AND period_end <= ?`
      )
      .all(row.client_id, row.environment, row.window_from, row.window_to) as Array<{ id: number; business_id: string; period_end: string }>
    for (const r of inside) if (!listed.has(`${r.business_id}|${r.period_end}`)) out.obligations.gone += gone.run(at, r.id).changes
  }
  if (parsed.endpoint === TAX_RETURN_OBLIGATIONS_PATH && parsed.taxYear !== null && !parsed.obligations.some((o) => o.taxYear === parsed.taxYear)) {
    const r = db
      .prepare(`SELECT id FROM itsa_obligations WHERE client_id = ? AND environment = ? AND kind = 'tax_return' AND tax_year = ? AND gone_since IS NULL`)
      .get(row.client_id, row.environment, parsed.taxYear) as { id: number } | undefined
    if (r !== undefined) out.obligations.gone += gone.run(at, r.id).changes
  }
}

/**
 * After a parser upgrade: the accepted and held snapshots read by another
 * parser version are parsed again from their stored bodies, without calling
 * HMRC, and the accepted ones' rows upserted. A body the new parser refuses
 * keeps its old version and is reported, so the record it made stays.
 */
export function reparseStored(db: Db, environment: HmrcEnvironment, o: StoreOptions = {}): { reparsed: number; refused: number[] } {
  const version = o.parserVersion ?? PARSER_VERSION
  const result = { reparsed: 0, refused: [] as number[] }
  const scratch = noAcceptResult()
  db.transaction(() => {
    const rows = db
      .prepare(`SELECT * FROM hmrc_snapshots WHERE environment = ? AND state IN ('accepted', 'held') AND parser_version <> ? ORDER BY id`)
      .all(environment, version) as SnapshotRow[]
    const mark = db.prepare('UPDATE hmrc_snapshots SET parser_version = ? WHERE id = ?')
    for (const row of rows) {
      if (!isStored(row.endpoint)) continue
      let parsed: Parsed
      try {
        parsed = parseBody(row.endpoint, row.body, row.request_key)
      } catch {
        result.refused.push(row.id)
        continue
      }
      if (row.state === 'accepted') upsert(db, { row, parsed }, scratch)
      mark.run(version, row.id)
      result.reparsed++
    }
  })()
  return result
}

/** At the start: the pending snapshots of looks that did not finish (no run, or a run that is no longer running) are discarded. */
export function discardUnfinished(db: Db): number {
  return db
    .prepare(
      `DELETE FROM hmrc_snapshots WHERE state = 'pending' AND (run_id IS NULL OR run_id NOT IN (SELECT id FROM hmrc_sync_runs WHERE outcome = 'running'))`
    )
    .run().changes
}

/**
 * Retention (OD-44): per client, endpoint and request, the latest accepted, the latest held and the two before them; pending ones are left.
 * The latest answer a partner rejected is kept as well, since it is what stops the same answer being asked again (OD-71).
 */
export function prune(db: Db, k: { environment: string; clientId: number; endpoint: string; requestKey: string }): number {
  const rows = db
    .prepare(`SELECT id, state, reject_reason FROM hmrc_snapshots WHERE client_id = ? AND environment = ? AND endpoint = ? AND request_key = ? AND state <> 'pending' ORDER BY id DESC`)
    .all(k.clientId, k.environment, k.endpoint, k.requestKey) as Array<{ id: number; state: string; reject_reason: string | null }>
  const keep = new Set<number>()
  const latestAccepted = rows.find((r) => r.state === 'accepted')
  const latestHeld = rows.find((r) => r.state === 'held')
  if (latestAccepted) keep.add(latestAccepted.id)
  if (latestHeld) keep.add(latestHeld.id)
  const latestRejection = rows.find((r) => r.state === 'rejected' && partnerRejection(r.reject_reason) !== null)
  if (latestRejection) keep.add(latestRejection.id)
  for (const r of rows.filter((x) => !keep.has(x.id)).slice(0, 2)) keep.add(r.id)
  const del = db.prepare('DELETE FROM hmrc_snapshots WHERE id = ?')
  let n = 0
  for (const r of rows) if (!keep.has(r.id)) n += del.run(r.id).changes
  return n
}
