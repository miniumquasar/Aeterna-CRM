/**
 * The VAT return draft kept between sittings (07 §30.3 "Enter", §30.7
 * "Prepare, then file", §26.6; OD-68 (a), OD-36, OD-51; 05 §6.3.18).
 *
 * A draft is the one `vat_return_drafts` row of a client's VAT obligation in
 * the active environment: the nine boxes in whole pence as the person left
 * them, and the client's approval as far as it has been recorded. It lives
 * in the encrypted database, so a restart keeps it and a manager on another
 * PC opens what a member of staff prepared. It is never sent to HMRC.
 *
 *   who         anyone who may see the client (assertClientAccess: staff for
 *               their own clients, managers and partners for all). Filing
 *               stays with managers and partners (vat-return.ts).
 *   blanks      every box and every part of the approval may be empty. A box
 *               that is given must be a whole number of pence inside HMRC's
 *               range, in whole pounds for boxes 6 to 9 (the shared rules,
 *               checkVatReturnBoxes). Totals that don't add up yet (box 3,
 *               box 5) are kept: the dialog flags them, and the submit flow
 *               refuses them before anything is sent.
 *   no draft    a period HMRC shows as received, a period with an accepted
 *               return, and a period whose return is `sending` or `unknown`
 *               while that blocks a new submission (§28) take no draft.
 *   audit       once when the draft is first saved (prepared), and once each
 *               time a different person takes it over; never per save, and
 *               never with a box figure, a VAT number or a period key.
 *   removal     the submit flow deletes the draft in the transaction that
 *               records HMRC's acceptance (settle() in vat-return.ts); a
 *               refusal leaves it. A client or an obligation deleted takes
 *               its draft (ON DELETE CASCADE).
 */
import { compareDates, formatCivilDate, isCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { VAT_BOXES, checkVatReturnBoxes, type VatBox } from '@shared/domain/hmrc/vat-return'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { VatObligationsRow, VatReturnDraftsRow } from '../../db/schema.generated'
import { conflict, invalid, notFound } from '../../ipc/errors'
import type { HmrcEnvironment } from './config'
import { submissionBlock } from './vat-return'

const APPROVAL_METHOD_MAX = 200

/** The nine boxes of a draft, in whole pence; null where nothing has been entered yet. */
export type VatDraftBoxes = Record<VatBox, number | null>

/** The client's approval as far as a draft has it (OD-51); every part may be empty. */
export interface VatDraftApproval {
  approvedOn: CivilDate | null
  method: string | null
  documentId: number | null
}

/** A kept draft as the rest of the app sees it: never the period key. */
export interface VatReturnDraft {
  id: number
  environment: HmrcEnvironment
  clientId: number
  obligationId: number
  boxes: VatDraftBoxes
  approval: VatDraftApproval
  /** Who first saved it, and their name; null once that person is deleted. */
  preparedBy: number | null
  preparedByName: string | null
  /** Who saved it last. */
  updatedBy: number | null
  updatedByName: string | null
  createdAt: string
  updatedAt: string
}

export interface VatDraftDeps {
  db: Db
  environment: HmrcEnvironment
  now?: () => Date
  /** England and Wales bank holidays, for the filing grace of an unsettled return; the app's list when left out. */
  isBankHoliday?: (date: CivilDate) => boolean
}

export interface SaveVatReturnDraftInput {
  clientId: number
  obligationId: number
  /** The boxes as they stand; a box left out or null is kept empty. */
  boxes?: Partial<Record<VatBox, number | null>> | null
  /** The client's approval as far as recorded; a part left out or null is kept empty. */
  approval?: { approvedOn?: CivilDate | null; method?: string | null; documentId?: number | null } | null
}

type DraftRow = VatReturnDraftsRow & { prepared_by_name: string | null; updated_by_name: string | null }
type ObligationRow = Pick<VatObligationsRow, 'id' | 'environment' | 'client_id' | 'period_start' | 'period_end' | 'status'>

const SELECT = `SELECT d.*, p.name AS prepared_by_name, u.name AS updated_by_name
  FROM vat_return_drafts d LEFT JOIN users p ON p.id = d.prepared_by LEFT JOIN users u ON u.id = d.updated_by`

function view(r: DraftRow): VatReturnDraft {
  const boxes = {} as VatDraftBoxes
  for (const box of VAT_BOXES) boxes[box] = r[`${box}_pence` as const]
  return {
    id: r.id,
    environment: r.environment as HmrcEnvironment,
    clientId: r.client_id,
    obligationId: r.obligation_id,
    boxes,
    approval: { approvedOn: r.client_approved_on, method: r.client_approval_method, documentId: r.client_approval_document_id },
    preparedBy: r.prepared_by,
    preparedByName: r.prepared_by_name,
    updatedBy: r.updated_by,
    updatedByName: r.updated_by_name,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }
}

const draftRow = (db: Db, environment: HmrcEnvironment, clientId: number, obligationId: number): DraftRow | null =>
  (db.prepare(`${SELECT} WHERE d.client_id = ? AND d.environment = ? AND d.obligation_id = ?`).get(clientId, environment, obligationId) as DraftRow | undefined) ?? null

function obligationOf(db: Db, environment: HmrcEnvironment, clientId: number, obligationId: number): ObligationRow {
  const o = db.prepare('SELECT id, environment, client_id, period_start, period_end, status FROM vat_obligations WHERE id = ?').get(obligationId) as ObligationRow | undefined
  if (!o || o.client_id !== clientId || o.environment !== environment) throw notFound('That VAT period isn’t one of this client’s.')
  return o
}

/** The draft kept for a client's VAT period in the active environment, or null. The person must be able to see the client. */
export function readVatReturnDraft(deps: VatDraftDeps, actor: Actor, input: { clientId: number; obligationId: number }): VatReturnDraft | null {
  assertClientAccess(deps.db, actor, input.clientId)
  obligationOf(deps.db, deps.environment, input.clientId, input.obligationId)
  const r = draftRow(deps.db, deps.environment, input.clientId, input.obligationId)
  return r ? view(r) : null
}

/** A client's kept drafts in the active environment, by obligation. The person must be able to see the client. */
export function listVatReturnDrafts(deps: VatDraftDeps, actor: Actor, clientId: number): VatReturnDraft[] {
  assertClientAccess(deps.db, actor, clientId)
  return (deps.db.prepare(`${SELECT} WHERE d.client_id = ? AND d.environment = ? ORDER BY d.obligation_id`).all(clientId, deps.environment) as DraftRow[]).map(view)
}

function checkedBoxes(given: SaveVatReturnDraftInput['boxes']): VatDraftBoxes {
  const boxes = {} as VatDraftBoxes
  for (const box of VAT_BOXES) boxes[box] = given?.[box] ?? null
  // A blank is fine in a draft, and so are totals that don't add up yet; a box given must be an amount HMRC's range takes.
  const problem = checkVatReturnBoxes(boxes).find((p) => p.kind !== 'missing' && p.kind !== 'box3_total' && p.kind !== 'box5_net')
  if (problem) throw invalid(problem.message, problem.box)
  return boxes
}

function checkedApproval(db: Db, clientId: number, a: SaveVatReturnDraftInput['approval'], today: CivilDate): VatDraftApproval {
  const approvedOn = a?.approvedOn ?? null
  if (approvedOn !== null) {
    if (!isCivilDate(approvedOn)) throw invalid('Enter the date the client approved these figures.', 'approval.approvedOn')
    if (compareDates(approvedOn, today) > 0) throw invalid('The date the client approved the figures can’t be in the future.', 'approval.approvedOn')
  }
  if (a?.method !== undefined && a.method !== null && typeof a.method !== 'string') throw invalid('Say how the client approved these figures.', 'approval.method')
  const method = a?.method?.trim() || null
  if (method && method.length > APPROVAL_METHOD_MAX) throw invalid(`Say how the client approved them in ${APPROVAL_METHOD_MAX} characters or fewer.`, 'approval.method')
  const documentId = a?.documentId ?? null
  if (documentId !== null) {
    const doc = db.prepare('SELECT client_id FROM documents WHERE id = ?').get(documentId) as { client_id: number } | undefined
    if (!doc || doc.client_id !== clientId) throw invalid('That document isn’t on this client’s file.', 'approval.documentId')
  }
  return { approvedOn, method, documentId }
}

/**
 * Saves the one draft of a client's VAT period: the first save creates it
 * (audited as prepared), a later one replaces its boxes and approval. Nothing
 * is sent to HMRC.
 */
export function saveVatReturnDraft(deps: VatDraftDeps, actor: Actor, input: SaveVatReturnDraftInput): VatReturnDraft {
  const { db, environment } = deps
  const now = (deps.now ?? (() => new Date()))()
  assertClientAccess(db, actor, input.clientId)
  const boxes = checkedBoxes(input.boxes)
  const approval = checkedApproval(db, input.clientId, input.approval, todayInLondon(now))
  const at = now.toISOString()

  return db.transaction((): VatReturnDraft => {
    const o = obligationOf(db, environment, input.clientId, input.obligationId)
    if (o.status !== 'open') throw conflict('HMRC already shows the return for this period as received.', 'obligationId')
    if (db.prepare("SELECT 1 FROM vat_returns WHERE obligation_id = ? AND state = 'accepted'").get(o.id)) throw conflict('A return for this period has already been filed from here.', 'obligationId')
    const block = submissionBlock(db, o.id, now, deps.isBankHoliday)
    if (block.blocked) throw conflict(block.message, 'obligationId')

    const existing = draftRow(db, environment, input.clientId, o.id)
    const values = {
      ...Object.fromEntries(VAT_BOXES.map((box) => [box, boxes[box]])),
      approved_on: approval.approvedOn,
      method: approval.method,
      document_id: approval.documentId,
      actor: actor.id,
      at
    }
    const period = `${formatCivilDate(o.period_start, 'long')} to ${formatCivilDate(o.period_end, 'long')}`
    const clientName = (db.prepare('SELECT name FROM clients WHERE id = ?').get(input.clientId) as { name: string }).name
    if (!existing) {
      const id = Number(
        db
          .prepare(
            `INSERT INTO vat_return_drafts (environment, client_id, obligation_id, ${VAT_BOXES.map((b) => `${b}_pence`).join(', ')},
               client_approved_on, client_approval_method, client_approval_document_id, prepared_by, updated_by, created_at, updated_at)
             VALUES (@environment, @client_id, @obligation_id, ${VAT_BOXES.map((b) => `@${b}`).join(', ')}, @approved_on, @method, @document_id, @actor, @actor, @at, @at)`
          )
          .run({ ...values, environment, client_id: input.clientId, obligation_id: o.id }).lastInsertRowid
      )
      recordChange(
        db,
        actor,
        {
          action: 'hmrcVat.saveDraft',
          entity: 'vat_return_draft',
          entityId: id,
          clientId: input.clientId,
          summary: `Prepared a VAT return draft for ${clientName} (${period})`,
          after: { obligation_id: o.id, environment, prepared_by: actor.id }
        },
        now
      )
    } else {
      db.prepare(
        `UPDATE vat_return_drafts SET ${VAT_BOXES.map((b) => `${b}_pence = @${b}`).join(', ')},
           client_approved_on = @approved_on, client_approval_method = @method, client_approval_document_id = @document_id,
           updated_by = @actor, updated_at = max(updated_at, @at) WHERE id = @id`
      ).run({ ...values, id: existing.id })
      // A different person carrying the draft on is recorded once, when they take it over; their later saves are not.
      if (existing.updated_by !== actor.id) {
        recordChange(
          db,
          actor,
          {
            action: 'hmrcVat.saveDraft',
            entity: 'vat_return_draft',
            entityId: existing.id,
            clientId: input.clientId,
            summary: `Took over the VAT return draft for ${clientName} (${period})${existing.updated_by_name ? ` from ${existing.updated_by_name}` : ''}`,
            before: { updated_by: existing.updated_by },
            after: { obligation_id: o.id, environment, updated_by: actor.id }
          },
          now
        )
      }
    }
    return view(draftRow(db, environment, input.clientId, o.id)!)
  })()
}
