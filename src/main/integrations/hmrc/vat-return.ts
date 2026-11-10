/**
 * The VAT return submit flow (07 §30.3 the VAT return dialog, §28 "a
 * submission's outcome is unknown" and "a backup is restored", §25.4 the
 * agent declaration, §30.7 who may file; OD-51, OD-36; C9.11, P8.41).
 *
 *   checks      submitVatReturn() refuses, before anything is written: a
 *               person below manager, a client they may not see, no recent
 *               password re-entry, a connection that is not this
 *               environment's or not connected, an obligation that is not
 *               the client's, not open or not ended (TAX_PERIOD_NOT_ENDED is
 *               prevented, not reported), a VAT number HMRC's MTD paths
 *               don't take, boxes that break the rules (P8.37), an
 *               obligation with an accepted return, a client approval
 *               missing or in the future (OD-51), and a declaration not
 *               ticked or of an older version (§25.4).
 *   the block   while a row for the obligation is `sending` or `unknown`, a
 *               new submission is refused ("A return for this period may
 *               already be with HMRC; we're checking"). It lifts when
 *               HMRC shows the period fulfilled, when it is still open after
 *               the filing grace (§27.4: the end of the second working day
 *               after the London date of the last attempt, England and
 *               Wales bank holidays skipped by isEnglandWalesBankHoliday
 *               unless a caller passes its own), or when a
 *               partner overrides it with password re-entry (audited).
 *   sending     the `vat_returns` row is committed with `state = 'sending'`,
 *               the payload's SHA-256, the declaration version, who
 *               confirmed it and when, and the client's approval, before the
 *               POST, which goes with `finalised: true`.
 *   outcome     a 201 sets `accepted` with the processing date, form bundle
 *               number, payment indicator and charge reference, then logs
 *               the return in compliance's submission log and marks its
 *               deadline filed (recordApiSubmission), then keeps the
 *               receipt as a document on the client file. HMRC's refusal
 *               sets `refused` with its code; `DUPLICATE_SUBMISSION` is read
 *               as already filed (`accepted`, the form bundle number and
 *               charge reference "not returned by HMRC"). A timeout, a 5xx
 *               or an answer with no receipt sets `unknown`. A crash between
 *               HMRC's 201 and the local write leaves the row `sending`,
 *               which the start-up sweep (markSendingReturnsUnknown, run in
 *               start-up step 3 after the migrations, so a restored
 *               database is swept too; P8.42b) turns into `unknown`: never
 *               a silent loss. Every way a row becomes `accepted` also
 *               resolves, in the same transaction, the period's open
 *               missing-receipt issue the look raises after a restore
 *               (07 §28, P8.65p).
 *   checking    checkUnsettledReturns() reads the obligation again: HMRC
 *               showing it fulfilled with the boxes this row sent settles
 *               the row as `accepted` (no form bundle number, "not returned
 *               by HMRC") and logs it; otherwise the row stays as it is and
 *               the block follows the rules above.
 *
 * Nothing here ever re-posts a return: HmrcClient never retries a write, and
 * no path in this module sends a second POST for an attempt. The period key
 * is read from `vat_obligations` to send and is never returned, stored on
 * the row or written to the audit log or the receipt.
 *
 * The agent declaration is held here, verbatim; the `hmrcVat.*` channels
 * (P8.42) carry it to the dialog.
 */
import { createHash } from 'node:crypto'
import { isEnglandWalesBankHoliday } from '@shared/domain/bank-holidays'
import { addDays, compareDates, dayOfWeek, formatCivilDate, isCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { vrnForMtd } from '@shared/domain/hmrc/identifiers'
import { VAT_BOXES, VAT_BOX_LABELS, checkVatReturnBoxes, vatReturnAmounts, vatReturnDirection, type VatReturnBoxes } from '@shared/domain/hmrc/vat-return'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { resolveIssue } from '../../access/issues'
import { assertClientAccess } from '../../access/policy'
import { requireRecentReauth, type ReauthContext } from '../../auth/reauth'
import type { Db } from '../../db/connection'
import { conflict, forbidden, invalid, notFound } from '../../ipc/errors'
import { storeGeneratedDocument } from '../../records/comms/documents'
import { recordApiSubmission } from '../../records/compliance'
import type { HmrcEnvironment } from './config'
import { getConnection } from './connections'
import { HmrcCallError } from './http/client'
import { VatApiError, getObligations, getReturn, periodKeyOf, submitReturn, type VatApiClient, type VatReceipt } from './apis/vat'
import { receiptMissingIssueKey } from './sync/service'

/** The agent declaration of 07 §25.4, verbatim; shown before submission, and `finalised: true` is sent only once it is ticked. */
export const VAT_AGENT_DECLARATION =
  'I confirm that my client has received a copy of the information contained in this return and approved the information as being correct and complete to the best of their knowledge and belief.'

/** The version of the declaration text; a new wording gets a new version, and a dialog showing an older one is refused. */
export const VAT_AGENT_DECLARATION_VERSION = 'vat-agent-1'

/** What a person reads while a return for the period may already be with HMRC (§28). */
export const BLOCKED_MESSAGE = 'A return for this period may already be with HMRC; we’re checking.'

/** What the receipt says where HMRC returned no form bundle number or charge reference. */
export const NOT_RETURNED = 'not returned by HMRC'

/** Working days after the London date of an attempt that HMRC is given to show it received (§27.4, VAT). */
export const FILING_GRACE_WORKING_DAYS = 2

const APPROVAL_METHOD_MAX = 200

export type VatReturnState = 'sending' | 'accepted' | 'refused' | 'unknown'

/** What this module needs: the database, the HMRC pipeline for the environment, and the clock. */
export interface VatReturnDeps {
  db: Db
  hmrc: VatApiClient
  environment: HmrcEnvironment
  now?: () => Date
  /** The documents folder, for the receipt; when null the receipt is not kept as a document and the result says so. */
  documentsRoot?: string | null
  /** England and Wales bank holidays, for the filing grace; the app's list (isEnglandWalesBankHoliday) when left out. */
  isBankHoliday?: (date: CivilDate) => boolean
}

/** The client's approval of the figures (OD-51): required, because the declaration says the client approved them. */
export interface ClientApproval {
  approvedOn: CivilDate
  /** How they approved: "Email", "Signed the printout", … */
  method: string
  /** A document on the client's file holding the approval, if there is one. */
  documentId?: number | null
}

export interface SubmitVatReturnInput {
  connectionId: number
  clientId: number
  obligationId: number
  boxes: VatReturnBoxes
  approval: ClientApproval
  /** The declaration the person ticked: true, with the version of the text the dialog showed. */
  declaration: { confirmed: boolean; version: string }
  /** A partner overriding a `sending` or `unknown` block (§28), with password re-entry; audited. */
  override?: boolean
  /** Gov-Test-Scenario; the sandbox only. */
  testScenario?: string
}

/** A stored return as the rest of the app sees it: never the period key. */
export interface StoredVatReturn {
  id: number
  environment: HmrcEnvironment
  clientId: number
  obligationId: number
  deadlineId: number | null
  boxes: VatReturnBoxes
  payloadSha256: string
  declarationVersion: string
  confirmedBy: number
  confirmedAt: string
  clientApprovedOn: CivilDate
  clientApprovalMethod: string
  clientApprovalDocumentId: number | null
  state: VatReturnState
  processedAt: string | null
  formBundleNumber: string | null
  paymentIndicator: string | null
  chargeRefNumber: string | null
  refusalCode: string | null
  createdAt: string
  updatedAt: string
}

export interface SubmitVatReturnResult {
  state: Exclude<VatReturnState, 'sending'>
  vatReturn: StoredVatReturn
  /** A plain sentence about the outcome. */
  message: string
  /** compliance's note about the deadline marked filed, when there is one. */
  deadlineNote: string | null
  /** The receipt kept on the client file, when it was. */
  receiptDocumentId: number | null
  /** For a DUPLICATE_SUBMISSION: the boxes HMRC holds, when View return gave them. */
  heldBoxes: VatReturnBoxes | null
}

// ── Rows ────────────────────────────────────────────────────────────────────

interface ReturnRow {
  id: number
  environment: string
  client_id: number
  obligation_id: number
  deadline_id: number | null
  box1_pence: number
  box2_pence: number
  box3_pence: number
  box4_pence: number
  box5_pence: number
  box6_pence: number
  box7_pence: number
  box8_pence: number
  box9_pence: number
  payload_sha256: string
  declaration_version: string
  confirmed_by: number
  confirmed_at: string
  client_approved_on: string
  client_approval_method: string
  client_approval_document_id: number | null
  state: string
  processed_at: string | null
  form_bundle_number: string | null
  payment_indicator: string | null
  charge_ref_number: string | null
  refusal_code: string | null
  created_at: string
  updated_at: string
}

interface ObligationRow {
  id: number
  environment: string
  client_id: number
  period_start: string
  period_end: string
  due_date: string
  status: string
  received_on: string | null
  period_key: string
}

const boxesOf = (r: ReturnRow): VatReturnBoxes => {
  const boxes = {} as VatReturnBoxes
  for (const box of VAT_BOXES) boxes[box] = r[`${box}_pence` as const]
  return boxes
}

function view(r: ReturnRow): StoredVatReturn {
  return {
    id: r.id,
    environment: r.environment as HmrcEnvironment,
    clientId: r.client_id,
    obligationId: r.obligation_id,
    deadlineId: r.deadline_id,
    boxes: boxesOf(r),
    payloadSha256: r.payload_sha256,
    declarationVersion: r.declaration_version,
    confirmedBy: r.confirmed_by,
    confirmedAt: r.confirmed_at,
    clientApprovedOn: r.client_approved_on,
    clientApprovalMethod: r.client_approval_method,
    clientApprovalDocumentId: r.client_approval_document_id,
    state: r.state as VatReturnState,
    processedAt: r.processed_at,
    formBundleNumber: r.form_bundle_number,
    paymentIndicator: r.payment_indicator,
    chargeRefNumber: r.charge_ref_number,
    refusalCode: r.refusal_code,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }
}

const returnRow = (db: Db, id: number): ReturnRow | null => (db.prepare('SELECT * FROM vat_returns WHERE id = ?').get(id) as ReturnRow | undefined) ?? null

/** One stored return. */
export function getVatReturn(db: Db, id: number): StoredVatReturn | null {
  const r = returnRow(db, id)
  return r ? view(r) : null
}

/** A client's returns in the environment, the latest attempt first. */
export function listVatReturns(db: Db, clientId: number, environment: HmrcEnvironment): StoredVatReturn[] {
  return (db.prepare('SELECT * FROM vat_returns WHERE client_id = ? AND environment = ? ORDER BY confirmed_at DESC, id DESC').all(clientId, environment) as ReturnRow[]).map(view)
}

const obligationRow = (db: Db, id: number): ObligationRow | null => (db.prepare('SELECT * FROM vat_obligations WHERE id = ?').get(id) as ObligationRow | undefined) ?? null

// ── The block (§28) ─────────────────────────────────────────────────────────

const isWorkingDay = (d: CivilDate, isBankHoliday: (date: CivilDate) => boolean): boolean => dayOfWeek(d) !== 0 && dayOfWeek(d) !== 6 && !isBankHoliday(d)

/** The last day of the filing grace for an attempt on `filedOn` (a London date): the second working day after it (§27.4). */
export function filingGraceEnds(filedOn: CivilDate, isBankHoliday: (date: CivilDate) => boolean = isEnglandWalesBankHoliday): CivilDate {
  let d = filedOn
  for (let n = 0; n < FILING_GRACE_WORKING_DAYS; ) {
    d = addDays(d, 1)
    if (isWorkingDay(d, isBankHoliday)) n += 1
  }
  return d
}

export type SubmissionBlock =
  | { blocked: false; reason: 'none' | 'fulfilled' | 'grace-passed'; unsettled: number }
  | { blocked: true; reason: 'unsettled'; unsettled: number; message: string; graceEnds: CivilDate }

/**
 * Whether a new return may be sent for the obligation: blocked while a
 * `sending` or `unknown` row for it is unsettled, unless HMRC shows the
 * obligation fulfilled or it is still open after the filing grace of the
 * latest such row.
 */
export function submissionBlock(db: Db, obligationId: number, now: Date, isBankHoliday: (date: CivilDate) => boolean = isEnglandWalesBankHoliday): SubmissionBlock {
  const rows = db.prepare("SELECT confirmed_at FROM vat_returns WHERE obligation_id = ? AND state IN ('sending', 'unknown') ORDER BY confirmed_at DESC").all(obligationId) as Array<{ confirmed_at: string }>
  if (rows.length === 0) return { blocked: false, reason: 'none', unsettled: 0 }
  const o = obligationRow(db, obligationId)
  if (o?.status === 'fulfilled') return { blocked: false, reason: 'fulfilled', unsettled: rows.length }
  const graceEnds = filingGraceEnds(todayInLondon(new Date(rows[0].confirmed_at)), isBankHoliday)
  if (compareDates(todayInLondon(now), graceEnds) > 0) return { blocked: false, reason: 'grace-passed', unsettled: rows.length }
  return { blocked: true, reason: 'unsettled', unsettled: rows.length, message: BLOCKED_MESSAGE, graceEnds }
}

/** At start-up: every row still `sending` was cut off mid-flight, so its outcome is unknown (§28). Returns how many. */
export function markSendingReturnsUnknown(db: Db, now: Date = new Date()): number {
  const at = now.toISOString()
  return db.prepare("UPDATE vat_returns SET state = 'unknown', updated_at = max(updated_at, ?) WHERE state = 'sending'").run(at).changes
}

// ── The checks ──────────────────────────────────────────────────────────────

/** The payload exactly as sent: the period key, the nine amounts under HMRC's names, and `finalised`. */
export const vatPayload = (periodKey: string, boxes: VatReturnBoxes): Record<string, unknown> => ({ periodKey, ...vatReturnAmounts(boxes), finalised: true })

/** The SHA-256 of the body sent, lower-case hex. */
export const payloadHash = (payload: Record<string, unknown>): string => createHash('sha256').update(JSON.stringify(payload)).digest('hex')

/** Box 5 with its direction: above zero to pay, below zero for a repayment (compliance's amount). */
const amountDue = (boxes: VatReturnBoxes): number => {
  const d = vatReturnDirection(boxes.box3, boxes.box4)
  return d === 'pay' ? boxes.box5 : d === 'reclaim' ? -boxes.box5 : 0
}

function checkApproval(db: Db, clientId: number, a: ClientApproval | undefined, today: CivilDate): { on: CivilDate; method: string; documentId: number | null } {
  if (!a || typeof a !== 'object') throw invalid('Record when and how the client approved these figures before the declaration.', 'approval')
  if (!isCivilDate(a.approvedOn)) throw invalid('Enter the date the client approved these figures.', 'approval.approvedOn')
  if (compareDates(a.approvedOn, today) > 0) throw invalid('The date the client approved the figures can’t be in the future.', 'approval.approvedOn')
  const method = typeof a.method === 'string' ? a.method.trim() : ''
  if (!method) throw invalid('Say how the client approved these figures.', 'approval.method')
  if (method.length > APPROVAL_METHOD_MAX) throw invalid(`Say how the client approved them in ${APPROVAL_METHOD_MAX} characters or fewer.`, 'approval.method')
  let documentId: number | null = null
  if (a.documentId !== undefined && a.documentId !== null) {
    const doc = db.prepare('SELECT client_id FROM documents WHERE id = ?').get(a.documentId) as { client_id: number } | undefined
    if (!doc || doc.client_id !== clientId) throw invalid('That document isn’t on this client’s file.', 'approval.documentId')
    documentId = a.documentId
  }
  return { on: a.approvedOn, method, documentId }
}

interface Prepared {
  obligation: ObligationRow
  vrn: string
  clientName: string
  payload: Record<string, unknown>
  hash: string
  approval: { on: CivilDate; method: string; documentId: number | null }
}

function prepare(deps: VatReturnDeps, actor: Actor, ctx: ReauthContext, i: SubmitVatReturnInput, now: Date): Prepared {
  const { db } = deps
  if (!roleAtLeast(actor.role, 'manager')) throw forbidden('Only a manager or a partner files a VAT return with HMRC.')
  assertClientAccess(db, actor, i.clientId)
  requireRecentReauth(ctx, 'file this VAT return with HMRC')
  if (i.override && !roleAtLeast(actor.role, 'partner')) throw forbidden('Only a partner can send a return while one for the period may already be with HMRC.')
  const today = todayInLondon(now)

  const connection = getConnection(db, i.connectionId)
  if (!connection || connection.environment !== deps.environment) throw invalid('That HMRC connection isn’t one of this environment’s.', 'connectionId')
  if (connection.status !== 'connected') throw conflict('Reconnect to HMRC before filing a return.', 'connectionId')

  const obligation = obligationRow(db, i.obligationId)
  if (!obligation || obligation.client_id !== i.clientId || obligation.environment !== deps.environment) throw notFound('That VAT period isn’t one of this client’s.')
  if (obligation.status !== 'open') throw conflict('HMRC already shows the return for this period as received.', 'obligationId')
  if (compareDates(obligation.period_end, today) >= 0) throw invalid(`The period ends on ${formatCivilDate(obligation.period_end)}; its return can be sent from the day after.`, 'obligationId')
  const accepted = db.prepare("SELECT 1 FROM vat_returns WHERE obligation_id = ? AND state = 'accepted'").get(i.obligationId)
  if (accepted) throw conflict('A return for this period has already been filed from here.', 'obligationId')

  const client = db.prepare('SELECT name, vat_number FROM clients WHERE id = ?').get(i.clientId) as { name: string; vat_number: string | null }
  const vrn = vrnForMtd(client.vat_number)
  if (!vrn.ok) throw invalid(vrn.reason, 'vatNumber')

  const problems = checkVatReturnBoxes(i.boxes ?? {})
  if (problems.length > 0) throw invalid(problems[0].message, problems[0].box)
  const approval = checkApproval(db, i.clientId, i.approval, today)
  if (!i.declaration || i.declaration.confirmed !== true) throw invalid('Tick the declaration to file the return.', 'declaration')
  if (i.declaration.version !== VAT_AGENT_DECLARATION_VERSION) throw conflict('The declaration has changed since the dialog opened. Read it again before filing.', 'declaration')

  const payload = vatPayload(periodKeyOf(obligation.period_key), i.boxes)
  return { obligation, vrn: vrn.vrn, clientName: client.name, payload, hash: payloadHash(payload), approval }
}

// ── Recording the outcome ───────────────────────────────────────────────────

function settle(db: Db, id: number, state: Exclude<VatReturnState, 'sending'>, fields: Partial<Pick<ReturnRow, 'processed_at' | 'form_bundle_number' | 'payment_indicator' | 'charge_ref_number' | 'refusal_code'>>, now: Date): void {
  db.prepare(
    `UPDATE vat_returns SET state = @state, processed_at = @processed_at, form_bundle_number = @form_bundle_number, payment_indicator = @payment_indicator,
       charge_ref_number = @charge_ref_number, refusal_code = @refusal_code, updated_at = max(updated_at, @at) WHERE id = @id`
  ).run({
    state,
    processed_at: fields.processed_at ?? null,
    form_bundle_number: fields.form_bundle_number ?? null,
    payment_indicator: fields.payment_indicator ?? null,
    charge_ref_number: fields.charge_ref_number ?? null,
    refusal_code: fields.refusal_code ?? null,
    at: now.toISOString(),
    id
  })
  if (state === 'accepted') resolveReceiptMissing(db, id, now)
}

/**
 * An accepted return answers the missing-receipt issue for its period at
 * once (07 §28, P8.65p), in the caller's transaction; the look's own
 * resolution (keepReceipts in the sync) is unchanged.
 */
function resolveReceiptMissing(db: Db, id: number, now: Date): void {
  const row = db
    .prepare('SELECT r.client_id AS clientId, o.period_end AS periodEnd FROM vat_returns r JOIN vat_obligations o ON o.id = r.obligation_id WHERE r.id = ?')
    .get(id) as { clientId: number; periodEnd: CivilDate } | undefined
  if (row) resolveIssue(db, receiptMissingIssueKey(row.clientId, row.periodEnd), null, now)
}

const periodWords = (o: Pick<ObligationRow, 'period_start' | 'period_end'>): string => `${formatCivilDate(o.period_start, 'long')} to ${formatCivilDate(o.period_end, 'long')}`

const pounds = (pence: number): string => `${pence < 0 ? '−' : ''}£${(Math.abs(pence) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const paymentWords = (indicator: string | null): string => (indicator === 'DD' ? 'Direct Debit' : indicator === 'BANK' ? 'Bank payment' : (indicator ?? NOT_RETURNED))

/** The receipt as a plain-text document: never the VAT number or the period key. */
export function receiptText(o: Pick<ObligationRow, 'period_start' | 'period_end'>, r: StoredVatReturn, clientName: string, confirmedByName: string): string {
  const lines = [
    'VAT return receipt',
    '',
    `Client: ${clientName}`,
    `Period: ${periodWords(o)}`,
    `Processed by HMRC: ${r.processedAt ?? NOT_RETURNED}`,
    `Form bundle number: ${r.formBundleNumber ?? NOT_RETURNED}`,
    `How to pay: ${paymentWords(r.paymentIndicator)}`,
    `Charge reference: ${r.chargeRefNumber ?? NOT_RETURNED}`,
    '',
    ...VAT_BOXES.map((box) => `Box ${box.slice(3)} (${VAT_BOX_LABELS[box]}): ${pounds(r.boxes[box])}`),
    '',
    `The client approved these figures on ${formatCivilDate(r.clientApprovedOn, 'long')} (${r.clientApprovalMethod}).`,
    `Declaration (${r.declarationVersion}), confirmed by ${confirmedByName} at ${r.confirmedAt}:`,
    VAT_AGENT_DECLARATION,
    ''
  ]
  return lines.join('\n')
}

/** Logs an accepted return in compliance's submission log and keeps its receipt on the file; neither failing undoes the acceptance. */
function afterAccepted(deps: VatReturnDeps, actor: Actor, id: number, o: ObligationRow, clientName: string, now: Date, receivedOn: CivilDate | null = null): { deadlineNote: string | null; receiptDocumentId: number | null; notes: string[] } {
  const r = view(returnRow(deps.db, id)!)
  const notes: string[] = []
  let deadlineNote: string | null = null
  try {
    const logged = recordApiSubmission(
      deps.db,
      actor,
      { clientId: r.clientId, kind: 'vat_return', periodEnd: o.period_end, processedAt: r.processedAt ?? (receivedOn ? `${receivedOn}T12:00:00.000Z` : now.toISOString()), formBundleNumber: r.formBundleNumber, amountPence: amountDue(r.boxes), deadlineId: r.deadlineId },
      now
    )
    deadlineNote = logged.note
  } catch {
    notes.push('The return couldn’t be added to the HMRC submissions log; add it there by hand and mark the deadline filed.')
  }
  let receiptDocumentId: number | null = null
  if (deps.documentsRoot) {
    try {
      const name = `VAT return receipt ${o.period_end}.txt`
      receiptDocumentId = storeGeneratedDocument(deps.db, actor, { clientId: r.clientId, fileName: name, content: receiptText(o, r, clientName, actor.name), category: 'vat', note: 'Filed through the HMRC API.' }, deps.documentsRoot, now).id
    } catch {
      notes.push('The receipt couldn’t be kept on the client file; it is still held with the return.')
    }
  } else {
    notes.push('The receipt is held with the return; no documents folder was available to keep a copy on the client file.')
  }
  return { deadlineNote, receiptDocumentId, notes }
}

/** What an error from the POST means: HMRC refused it (with its code), it never left (with the reason as a code), or nobody knows. */
function outcomeOf(err: unknown): { state: 'refused'; code: string; message: string; duplicate: boolean } | { state: 'unknown'; message: string } {
  if (err instanceof VatApiError) return { state: 'refused', code: err.code, message: err.message, duplicate: err.meaning === 'duplicate-submission' }
  if (err instanceof HmrcCallError && err.outcome !== 'outcome-unknown') {
    const code = err.hmrc?.code ?? err.outcome.toUpperCase().replace(/-/g, '_')
    return { state: 'refused', code, message: err.message, duplicate: code === 'DUPLICATE_SUBMISSION' }
  }
  // A timeout, a 5xx, an answer with no receipt, or anything this module can't read: HMRC may have the return.
  return { state: 'unknown', message: 'We didn’t hear back from HMRC. We’re checking whether the return arrived.' }
}

const sameBoxes = (a: VatReturnBoxes, b: VatReturnBoxes): boolean => VAT_BOXES.every((box) => a[box] === b[box])

// ── Submitting ──────────────────────────────────────────────────────────────

/**
 * Files a VAT return: the checks, the `sending` row committed before the
 * POST, then the outcome. Never re-posted: the caller sees `unknown` and
 * waits for checkUnsettledReturns() or the filing grace.
 */
export async function submitVatReturn(deps: VatReturnDeps, actor: Actor, ctx: ReauthContext, input: SubmitVatReturnInput): Promise<SubmitVatReturnResult> {
  const { db } = deps
  const now = (deps.now ?? (() => new Date()))()
  const p = prepare(deps, actor, ctx, input, now)
  const at = now.toISOString()

  // The block and the `sending` row in one transaction, so two windows can't both send.
  const id = db.transaction((): number => {
    const block = submissionBlock(db, input.obligationId, now, deps.isBankHoliday)
    if (block.blocked && !input.override) throw conflict(block.message, 'obligationId')
    if (block.blocked && input.override) {
      recordChange(
        db,
        actor,
        {
          action: 'hmrcVat.override',
          entity: 'vat_obligation',
          entityId: input.obligationId,
          clientId: input.clientId,
          summary: `Sent a VAT return for ${p.clientName} (${periodWords(p.obligation)}) while ${block.unsettled === 1 ? 'an earlier attempt’s outcome was' : `${block.unsettled} earlier attempts’ outcomes were`} not known`,
          after: { obligation_id: input.obligationId, unsettled: block.unsettled }
        },
        now
      )
    }
    const deadline = db
      .prepare("SELECT id FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end = ? ORDER BY status = 'open' DESC, id LIMIT 1")
      .get(input.clientId, p.obligation.period_end) as { id: number } | undefined
    const b = input.boxes
    return Number(
      db
        .prepare(
          `INSERT INTO vat_returns (environment, client_id, obligation_id, deadline_id, box1_pence, box2_pence, box3_pence, box4_pence, box5_pence, box6_pence, box7_pence, box8_pence, box9_pence,
             payload_sha256, declaration_version, confirmed_by, confirmed_at, client_approved_on, client_approval_method, client_approval_document_id, state, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sending', ?, ?)`
        )
        .run(
          deps.environment,
          input.clientId,
          input.obligationId,
          deadline?.id ?? null,
          b.box1,
          b.box2,
          b.box3,
          b.box4,
          b.box5,
          b.box6,
          b.box7,
          b.box8,
          b.box9,
          p.hash,
          VAT_AGENT_DECLARATION_VERSION,
          actor.id,
          at,
          p.approval.on,
          p.approval.method,
          p.approval.documentId,
          at,
          at
        ).lastInsertRowid
    )
  })()

  let receipt: VatReceipt
  try {
    receipt = await submitReturn(
      deps.hmrc,
      { connectionId: input.connectionId, vrn: p.vrn },
      { periodKey: p.payload.periodKey as string, boxes: input.boxes, finalised: true },
      { kind: 'interactive', userId: actor.id, clientId: input.clientId, testScenario: input.testScenario }
    )
  } catch (err) {
    const later = (deps.now ?? (() => new Date()))()
    const o = outcomeOf(err)
    if (o.state === 'unknown') {
      settle(db, id, 'unknown', {}, later)
      return { state: 'unknown', vatReturn: view(returnRow(db, id)!), message: o.message, deadlineNote: null, receiptDocumentId: null, heldBoxes: null }
    }
    if (o.duplicate) return duplicate(deps, actor, id, p, input, later)
    settle(db, id, 'refused', { refusal_code: o.code }, later)
    return { state: 'refused', vatReturn: view(returnRow(db, id)!), message: o.message, deadlineNote: null, receiptDocumentId: null, heldBoxes: null }
  }

  // HMRC has the return. A crash before this write leaves the row 'sending', which start-up makes 'unknown'.
  const later = (deps.now ?? (() => new Date()))()
  db.transaction(() =>
    settle(db, id, 'accepted', { processed_at: receipt.processingDate, form_bundle_number: receipt.formBundleNumber, payment_indicator: receipt.paymentIndicator, charge_ref_number: receipt.chargeRefNumber }, later)
  )()
  const after = afterAccepted(deps, actor, id, p.obligation, p.clientName, later)
  return {
    state: 'accepted',
    vatReturn: view(returnRow(db, id)!),
    message: ['HMRC accepted the return.', ...after.notes].join(' '),
    deadlineNote: after.deadlineNote,
    receiptDocumentId: after.receiptDocumentId,
    heldBoxes: null
  }
}

/** DUPLICATE_SUBMISSION: HMRC already has a return for the period, so it is read as filed; HMRC gives no form bundle number now. */
async function duplicate(deps: VatReturnDeps, actor: Actor, id: number, p: Prepared, input: SubmitVatReturnInput, now: Date): Promise<SubmitVatReturnResult> {
  let heldBoxes: VatReturnBoxes | null = null
  try {
    heldBoxes = (await getReturn(deps.hmrc, { connectionId: input.connectionId, vrn: p.vrn }, p.payload.periodKey as string, { userId: actor.id, clientId: input.clientId }))?.boxes ?? null
  } catch {
    heldBoxes = null
  }
  deps.db.transaction(() => {
    // An earlier attempt for the period may be the one HMRC holds; only one row per obligation is accepted.
    const other = deps.db.prepare("SELECT 1 FROM vat_returns WHERE obligation_id = ? AND state = 'accepted' AND id <> ?").get(input.obligationId, id)
    if (other) settle(deps.db, id, 'refused', { refusal_code: 'DUPLICATE_SUBMISSION' }, now)
    else settle(deps.db, id, 'accepted', {}, now)
  })()
  const row = view(returnRow(deps.db, id)!)
  if (row.state !== 'accepted') {
    return { state: 'refused', vatReturn: row, message: 'HMRC already has the return for this period, and it was filed from here.', deadlineNote: null, receiptDocumentId: null, heldBoxes }
  }
  const after = afterAccepted(deps, actor, id, p.obligation, p.clientName, now)
  const differs = heldBoxes !== null && !sameBoxes(heldBoxes, row.boxes)
  return {
    state: 'accepted',
    vatReturn: row,
    message: [
      `HMRC already has a return for this period, so it is recorded as filed. The form bundle number and charge reference were ${NOT_RETURNED}.`,
      differs ? 'The figures HMRC holds differ from these; check the return HMRC has.' : null,
      ...after.notes
    ]
      .filter(Boolean)
      .join(' '),
    deadlineNote: after.deadlineNote,
    receiptDocumentId: after.receiptDocumentId,
    heldBoxes
  }
}

// ── Checking an unsettled return ────────────────────────────────────────────

export interface CheckUnsettledResult {
  /** The obligation's status as HMRC gave it now; null when HMRC no longer lists it in the period. */
  hmrcStatus: 'open' | 'fulfilled' | null
  /** Rows settled as accepted because HMRC holds the boxes they sent. */
  settled: StoredVatReturn[]
  block: SubmissionBlock
}

/**
 * Reads the obligation's period from HMRC again (§28, "we're checking"):
 * stores what HMRC says of it, and settles a `sending` or `unknown` row as
 * accepted when HMRC shows the period fulfilled with the boxes that row
 * sent. Never posts anything. Managers and partners, like filing.
 */
export async function checkUnsettledReturns(deps: VatReturnDeps, actor: Actor, input: { connectionId: number; obligationId: number }): Promise<CheckUnsettledResult> {
  const { db } = deps
  const o = obligationRow(db, input.obligationId)
  if (!o || o.environment !== deps.environment) throw notFound('That VAT period isn’t held.')
  assertClientAccess(db, actor, o.client_id)
  if (!roleAtLeast(actor.role, 'manager')) throw forbidden('Only a manager or a partner checks a VAT return sent to HMRC.')
  const client = db.prepare('SELECT name, vat_number FROM clients WHERE id = ?').get(o.client_id) as { name: string; vat_number: string | null }
  const vrn = vrnForMtd(client.vat_number)
  if (!vrn.ok) throw invalid(vrn.reason, 'vatNumber')
  const target = { connectionId: input.connectionId, vrn: vrn.vrn }

  const listed = (await getObligations(deps.hmrc, target, { from: o.period_start, to: o.period_end }, { userId: actor.id, clientId: o.client_id })).find((x) => x.periodKey === o.period_key) ?? null
  const later = (deps.now ?? (() => new Date()))()
  if (listed) {
    db.prepare('UPDATE vat_obligations SET status = ?, received_on = ?, due_date = ?, last_seen_at = max(last_seen_at, ?), gone_since = NULL WHERE id = ?').run(
      listed.status,
      listed.status === 'fulfilled' ? listed.received : null,
      listed.due,
      later.toISOString(),
      o.id
    )
  }

  const settled: StoredVatReturn[] = []
  if (listed?.status === 'fulfilled') {
    const unsettled = db.prepare("SELECT * FROM vat_returns WHERE obligation_id = ? AND state IN ('sending', 'unknown') ORDER BY confirmed_at DESC, id DESC").all(o.id) as ReturnRow[]
    const hasAccepted = db.prepare("SELECT 1 FROM vat_returns WHERE obligation_id = ? AND state = 'accepted'").get(o.id)
    if (unsettled.length > 0 && !hasAccepted) {
      const held = (await getReturn(deps.hmrc, target, o.period_key, { userId: actor.id, clientId: o.client_id }))?.boxes ?? null
      const match = held ? unsettled.find((r) => sameBoxes(boxesOf(r), held)) : undefined
      if (match) {
        const at = (deps.now ?? (() => new Date()))()
        // HMRC's processing date and form bundle number came only in the 201 nobody received: "not returned by HMRC".
        db.transaction(() => settle(db, match.id, 'accepted', {}, at))()
        afterAccepted(deps, actor, match.id, o, client.name, at, listed.received)
        settled.push(view(returnRow(db, match.id)!))
      }
    }
  }
  return { hmrcStatus: listed?.status ?? null, settled, block: submissionBlock(db, o.id, later, deps.isBankHoliday) }
}
