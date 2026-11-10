/**
 * The Pay now hand-off (07 §25.1 Initiate payment, §26.2 item 2, §30.2,
 * §30.7; OD-38, OD-31 subject to A4 e; C9.17, P8.47). The calls go through
 * the Initiate payment 1.0 client (apis/payments.ts); this module decides
 * what they mean and keeps the record:
 *
 *   start    startPayNow() is *Pay now* ("Open HMRC's payment page (you
 *            will be paying)") on a VAT liability or a Self Assessment
 *            balance. It checks the person may work on the client (staff:
 *            their own clients; §30.7), reads the reference from the client
 *            record (the VAT number for VAT, the UTR for Self Assessment),
 *            asks HMRC to start a journey, checks the page HMRC answered
 *            with against the browser allow-list (platform.ts's
 *            mayOpenInBrowser: HMRC's payment page,
 *            `https://tax.gov.uk/payments/start/…` (PAYMENT_PAGE), and
 *            nothing else is opened for a payment),
 *            records an `hmrc_payment_journeys` row and audits it, then
 *            opens that page in the system browser. A page that fails the
 *            check is never opened and nothing is recorded; nothing has been
 *            paid, so the person may simply start again.
 *   poll     checkPaymentJourney() reads HMRC's status once and records it;
 *            pollPaymentJourney() repeats that on a widening schedule until
 *            HMRC's ledger shows `Completed` or `Failed` (or the schedule
 *            runs out, leaving the row `InProgress` for the next look);
 *            checkInProgressJourneys() is the background look over every
 *            journey still in progress in the environment. A final status
 *            is never read again. A journey HMRC no longer holds stays as
 *            the CRM last saw it.
 *
 * **No money is handled, and no card or bank data is seen or kept.** The
 * payer enters their details on HMRC's page, in their browser. HMRC's page
 * address is used once, to open it, and is never stored or returned; nor is
 * the VRN or UTR (they are the client record's). *Send the payment link to
 * the client* is not offered: it waits for SDST to confirm agent use and how
 * long a journey stays valid (A4 e).
 */
import type { Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../../access/audit'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { HmrcPaymentJourneysRow } from '../../db/schema.generated'
import { nowIso } from '../../db/sql'
import { UserFacingError, invalid, notFound } from '../../ipc/errors'
import type { HmrcEnvironment } from './config'
import { hmrcPlatform, mayOpenInBrowser } from './platform'
import { getPaymentStatus, paymentReference, startPayment, type PaymentRegime, type PaymentStatus, type PaymentsClient } from './apis/payments'

/** The button's words (§30.2): the page is for whoever pays. */
export const PAY_NOW_LABEL = 'Open HMRC’s payment page (you will be paying)'

/** *Send the payment link to the client* waits for SDST's answer on agent use and journey lifetimes (A4 e). */
export const SEND_LINK_TO_CLIENT_OFFERED = false

/** How long pollPaymentJourney() waits before each look: 10 s, 20 s, 30 s, then every minute, for about half an hour. */
export const POLL_SCHEDULE_MS: readonly number[] = [10_000, 20_000, 30_000, ...Array.from({ length: 29 }, () => 60_000)]

/** What a page HMRC answered with that is not its own payment page says. Nothing was opened or recorded. */
export const PAGE_REFUSED_MESSAGE = 'HMRC answered with a page that isn’t its own payment page, so it wasn’t opened. Nothing has been paid; try Pay now again.'

const FINAL: ReadonlySet<PaymentStatus> = new Set(['Completed', 'Failed'])

/** What this module needs: the database, HMRC's Initiate payment client for the environment, the browser and the clock. */
export interface PaymentsFlowDeps {
  db: Db
  hmrc: PaymentsClient
  environment: HmrcEnvironment
  now?: () => Date
  /** Opens the system browser; the platform's by default, which checks the page again. */
  openBrowser?: (url: string) => Promise<void>
  /** Waits between polls; a timer by default, tests hand in their own. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

export interface PayNowInput {
  clientId: number
  regime: PaymentRegime
  /** The VAT liability the payment is for; its outstanding amount fills the page. VAT only. */
  vatLiabilityId?: number | null
  /** Whole pence when no liability is named; 0 (the default) lets the payer enter the amount on HMRC's page. */
  amountPence?: number
  /** Gov-Test-Scenario; the sandbox only. */
  testScenario?: string
}

/** A journey as the rest of the app sees it: never HMRC's page address, the reference, or any card or bank data. */
export interface StoredPaymentJourney {
  id: number
  environment: HmrcEnvironment
  clientId: number
  regime: PaymentRegime
  referenceKind: 'vrn' | 'utr'
  amountPence: number
  journeyId: string
  status: PaymentStatus
  startedBy: number
  startedAt: string
  statusCheckedAt: string | null
  updatedAt: string
}

export interface PayNowResult {
  journey: StoredPaymentJourney
  /** True once the system browser was asked to open HMRC's page. */
  opened: boolean
  /** A plain sentence about what happened. */
  message: string
}

export interface CheckJourneyResult {
  journey: StoredPaymentJourney
  /** False when HMRC holds no record of the journey any more; the row is left as it was. */
  heldByHmrc: boolean
  /** True when this look recorded a different status. */
  changed: boolean
}

/** A journey as COLUMNS reads it. */
type JourneyRow = Pick<
  HmrcPaymentJourneysRow,
  | 'id'
  | 'environment'
  | 'client_id'
  | 'regime'
  | 'reference_kind'
  | 'amount_pence'
  | 'journey_id'
  | 'status'
  | 'started_by'
  | 'started_at'
  | 'status_checked_at'
  | 'updated_at'
>

const toJourney = (r: JourneyRow): StoredPaymentJourney => ({
  id: r.id,
  environment: r.environment as HmrcEnvironment,
  clientId: r.client_id,
  regime: r.regime as PaymentRegime,
  referenceKind: r.reference_kind as 'vrn' | 'utr',
  amountPence: r.amount_pence,
  journeyId: r.journey_id,
  status: r.status as PaymentStatus,
  startedBy: r.started_by,
  startedAt: r.started_at,
  statusCheckedAt: r.status_checked_at,
  updatedAt: r.updated_at
})

const COLUMNS = 'id, environment, client_id, regime, reference_kind, amount_pence, journey_id, status, started_by, started_at, status_checked_at, updated_at'

function readRow(db: Db, id: number): JourneyRow | null {
  return (db.prepare(`SELECT ${COLUMNS} FROM hmrc_payment_journeys WHERE id = ?`).get(id) as JourneyRow | undefined) ?? null
}

/** One stored journey, or null. */
export function getPaymentJourney(db: Db, id: number): StoredPaymentJourney | null {
  const r = readRow(db, id)
  return r ? toJourney(r) : null
}

/** The client's journeys in the environment, oldest first (the HMRC tab). */
export function listClientPaymentJourneys(db: Db, environment: HmrcEnvironment, clientId: number): StoredPaymentJourney[] {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM hmrc_payment_journeys WHERE environment = ? AND client_id = ? ORDER BY started_at, id`).all(environment, clientId) as JourneyRow[]
  return rows.map(toJourney)
}

const defaultSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(t)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

// ── Start ───────────────────────────────────────────────────────────────────

interface Prepared {
  reference: string
  referenceKind: 'vrn' | 'utr'
  amountPence: number
  clientName: string
}

function prepare(d: PaymentsFlowDeps, actor: Actor, i: PayNowInput): Prepared {
  assertClientAccess(d.db, actor, i.clientId)
  if (i.regime !== 'Vat' && i.regime !== 'SelfAssessment') throw invalid('A payment is for VAT or Self Assessment.', 'regime')
  const client = d.db.prepare('SELECT name, vat_number, utr FROM clients WHERE id = ?').get(i.clientId) as { name: string; vat_number: string | null; utr: string | null }
  const raw = i.regime === 'Vat' ? client.vat_number : client.utr
  if (!raw?.trim()) throw invalid(i.regime === 'Vat' ? 'Add the client’s VAT number before paying HMRC.' : 'Add the client’s UTR before paying HMRC.', i.regime === 'Vat' ? 'vat_number' : 'utr')
  let reference: string
  try {
    reference = paymentReference(i.regime, raw)
  } catch (err) {
    throw invalid((err as Error).message, i.regime === 'Vat' ? 'vat_number' : 'utr')
  }
  let amountPence = i.amountPence ?? 0
  if (i.vatLiabilityId !== undefined && i.vatLiabilityId !== null) {
    if (i.regime !== 'Vat') throw invalid('A VAT liability is paid as VAT.', 'regime')
    const l = d.db.prepare('SELECT client_id, environment, original_pence, outstanding_pence FROM vat_liabilities WHERE id = ?').get(i.vatLiabilityId) as
      | { client_id: number; environment: string; original_pence: number; outstanding_pence: number | null }
      | undefined
    if (!l || l.client_id !== i.clientId || l.environment !== d.environment) throw notFound('That VAT liability isn’t this client’s.')
    amountPence = l.outstanding_pence ?? l.original_pence
    if (amountPence <= 0) throw invalid('Nothing is outstanding on that VAT liability.')
  }
  if (!Number.isSafeInteger(amountPence) || amountPence < 0) throw invalid('A payment amount is whole pence, 0 or more.', 'amountPence')
  return { reference, referenceKind: i.regime === 'Vat' ? 'vrn' : 'utr', amountPence, clientName: client.name }
}

/**
 * *Pay now*: starts HMRC's payment journey, records it and opens HMRC's
 * page in the system browser. Only HMRC's checked payment page is opened;
 * a start HMRC answered unreadably throws (`outcome-unknown`, nothing paid,
 * nothing recorded).
 */
export async function startPayNow(d: PaymentsFlowDeps, actor: Actor, i: PayNowInput): Promise<PayNowResult> {
  const now = d.now ?? (() => new Date())
  const p = prepare(d, actor, i)
  const journey = await startPayment(
    d.hmrc,
    { regime: i.regime, reference: p.reference, amountPence: p.amountPence },
    { kind: 'interactive', userId: actor.id, clientId: i.clientId, testScenario: i.testScenario }
  )
  if (!mayOpenInBrowser(journey.redirectUrl)) throw new UserFacingError('conflict', PAGE_REFUSED_MESSAGE)
  const journeyId = journey.journeyId.toLowerCase()
  const at = nowIso(now())
  const id = d.db.transaction((): number => {
    const r = d.db
      .prepare(
        `INSERT INTO hmrc_payment_journeys (environment, client_id, regime, reference_kind, amount_pence, journey_id, status, started_by, started_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'InProgress', ?, ?, ?)`
      )
      .run(d.environment, i.clientId, i.regime, p.referenceKind, p.amountPence, journeyId, actor.id, at, at)
    const rowId = Number(r.lastInsertRowid)
    recordChange(
      d.db,
      actor,
      {
        action: 'hmrcPay.start',
        entity: 'hmrc_payment_journey',
        entityId: rowId,
        clientId: i.clientId,
        summary: `Opened HMRC’s ${i.regime === 'Vat' ? 'VAT' : 'Self Assessment'} payment page for ${p.clientName}`,
        after: { environment: d.environment, regime: i.regime, amount_pence: p.amountPence }
      },
      now()
    )
    return rowId
  })()
  const stored = getPaymentJourney(d.db, id) as StoredPaymentJourney
  const open = d.openBrowser ?? ((url: string) => hmrcPlatform().openBrowser(url))
  try {
    await open(journey.redirectUrl)
  } catch {
    return { journey: stored, opened: false, message: 'HMRC’s payment page couldn’t be opened in the browser. Nothing has been paid; try Pay now again.' }
  }
  return { journey: stored, opened: true, message: 'HMRC’s payment page is open in your browser. The status here follows HMRC’s.' }
}

// ── Poll ────────────────────────────────────────────────────────────────────

async function look(d: PaymentsFlowDeps, row: JourneyRow, userId: number | null, kind: 'interactive' | 'batch', signal?: AbortSignal): Promise<CheckJourneyResult> {
  if (FINAL.has(row.status as PaymentStatus)) return { journey: toJourney(row), heldByHmrc: true, changed: false }
  const now = d.now ?? (() => new Date())
  const status = await getPaymentStatus(d.hmrc, row.journey_id, { kind, userId, clientId: row.client_id, signal })
  if (status === null) return { journey: toJourney(row), heldByHmrc: false, changed: false }
  const at = nowIso(now())
  const changed = status.status !== row.status
  if (changed) {
    d.db.prepare('UPDATE hmrc_payment_journeys SET status = ?, status_checked_at = ?, updated_at = ? WHERE id = ?').run(status.status, at, at, row.id)
  } else {
    d.db.prepare('UPDATE hmrc_payment_journeys SET status_checked_at = ? WHERE id = ?').run(at, row.id)
  }
  return { journey: getPaymentJourney(d.db, row.id) as StoredPaymentJourney, heldByHmrc: true, changed }
}

function rowFor(d: PaymentsFlowDeps, actor: Actor | SystemActor, id: number): JourneyRow {
  const row = readRow(d.db, id)
  if (!row || row.environment !== d.environment) throw notFound('That payment is no longer on record.')
  if ((actor as SystemActor).kind !== 'system') assertClientAccess(d.db, actor as Actor, row.client_id)
  return row
}

/** Reads HMRC's status of one journey once and records it. */
export async function checkPaymentJourney(d: PaymentsFlowDeps, actor: Actor, id: number, o: { signal?: AbortSignal } = {}): Promise<CheckJourneyResult> {
  return look(d, rowFor(d, actor, id), actor.id, 'interactive', o.signal)
}

/**
 * Polls one journey until HMRC's ledger shows it `Completed` or `Failed`,
 * HMRC no longer holds it, the schedule runs out or the signal aborts.
 * Each look records what HMRC said.
 */
export async function pollPaymentJourney(
  d: PaymentsFlowDeps,
  actor: Actor | SystemActor,
  id: number,
  o: { schedule?: readonly number[]; signal?: AbortSignal } = {}
): Promise<CheckJourneyResult> {
  const sleep = d.sleep ?? defaultSleep
  // A person's Pay now is theirs (DESKTOP_APP_DIRECT, §26.4); the app's own look is a batch call under the person who connected.
  const person = (actor as SystemActor).kind !== 'system'
  const userId = person ? (actor as Actor).id : connectedBy(d)
  const kind = person ? 'interactive' : 'batch'
  let result: CheckJourneyResult = { journey: toJourney(rowFor(d, actor, id)), heldByHmrc: true, changed: false }
  let changed = false
  for (const wait of o.schedule ?? POLL_SCHEDULE_MS) {
    if (FINAL.has(result.journey.status)) break
    await sleep(wait, o.signal)
    result = await look(d, rowFor(d, actor, id), userId, kind, o.signal)
    changed ||= result.changed
    if (!result.heldByHmrc) break
  }
  return { ...result, changed }
}

/** Who connected the environment's agent services account (`hmrc_connections.connected_by`, §26.4); null when none is connected or that person was removed. */
function connectedBy(d: PaymentsFlowDeps): number | null {
  const r = d.db
    .prepare("SELECT connected_by AS by FROM hmrc_connections WHERE environment = ? AND status = 'connected' ORDER BY granted_at DESC, id DESC LIMIT 1")
    .get(d.environment) as { by: number | null } | undefined
  return r?.by ?? null
}

/**
 * The background look (the sync schedule's hourly look, schedule.ts): every
 * journey still in progress in the environment, least recently checked
 * first, once each, as batch calls under the person who connected (§26.4).
 */
export async function checkInProgressJourneys(d: PaymentsFlowDeps, o: { signal?: AbortSignal } = {}): Promise<CheckJourneyResult[]> {
  const rows = d.db
    .prepare(`SELECT ${COLUMNS} FROM hmrc_payment_journeys WHERE environment = ? AND status = 'InProgress' ORDER BY status_checked_at IS NOT NULL, status_checked_at, id`)
    .all(d.environment) as JourneyRow[]
  const out: CheckJourneyResult[] = []
  if (rows.length === 0) return out
  const userId = connectedBy(d)
  for (const row of rows) {
    if (o.signal?.aborted) break
    out.push(await look(d, row, userId, 'batch', o.signal))
  }
  return out
}
