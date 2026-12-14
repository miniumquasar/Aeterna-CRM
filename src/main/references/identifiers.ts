/**
 * A client's further references: everything beyond the client record and
 * its registers (CIS, EORI, TRS, CGT property account, SDLT, ATED, NRL,
 * charity references, pensions, penalties, insolvency, …), each checked by
 * its own rule and kept as entered with a note (and a data issue) when it
 * fails. Staff see and change only their own clients'. Owned by the
 * references domain.
 */
import type { ClientIdentifier, ClientIdentifierSaveResult } from '@shared/contracts/references'
import { IDENTIFIER_STATUSES } from '@shared/contracts/references'
import { checkReferenceType, referenceTypeOf } from '@shared/domain/reference-types'
import { referenceTooLong } from '@shared/domain/references'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { assertClientAccess } from '../access/policy'
import type { Db } from '../db/connection'
import { conflict, invalid, notFound } from '../ipc/errors'
import { optionalDate, optionalOneOf, optionalText, record, requiredId, requiredText } from '../ipc/input'
import { LIMITS, categoryLabel, inSentence, isUniqueViolation, kindOrInvalid, nowIso, savedNote, settleIdentifierIssue, storedNote } from './common'

interface IdentifierRow {
  id: number
  client_id: number
  kind: string
  value: string
  issuer: string | null
  context: string | null
  issued_on: string | null
  valid_to: string | null
  status: 'active' | 'closed'
  note_verdict: string | null
  note: string | null
  notes: string | null
  updated_at: string
  updated_by_name: string | null
}

const SELECT = 'SELECT i.*, u.name AS updated_by_name FROM client_identifiers i LEFT JOIN users u ON u.id = i.updated_by'

function toIdentifier(r: IdentifierRow): ClientIdentifier {
  const kind = referenceTypeOf(r.kind)
  return {
    id: r.id,
    clientId: r.client_id,
    kind: r.kind,
    kindLabel: kind?.label ?? r.kind,
    category: kind?.category ?? 'other',
    categoryLabel: kind ? categoryLabel(kind) : 'Other',
    issuerLabel: kind?.issuer ?? 'Other',
    value: r.value,
    issuer: r.issuer,
    context: r.context,
    issuedOn: r.issued_on,
    validTo: r.valid_to,
    status: r.status,
    note: storedNote(r.note_verdict, r.note),
    notes: r.notes,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by_name
  }
}

/** A client's further references, in use first, then by kind. */
export function clientIdentifiers(db: Db, clientId: number): ClientIdentifier[] {
  return (db.prepare(`${SELECT} WHERE i.client_id = ? ORDER BY i.status, i.kind, i.value`).all(clientId) as IdentifierRow[]).map(toIdentifier)
}

export function countClientIdentifiers(db: Db, clientId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM client_identifiers WHERE client_id = ?').get(clientId) as { n: number }).n
}

const clientName = (db: Db, clientId: number): string => (db.prepare('SELECT name FROM clients WHERE id = ?').get(clientId) as { name: string } | undefined)?.name ?? 'the client'

export function saveClientIdentifier(db: Db, actor: Actor, req: unknown, now: Date): ClientIdentifierSaveResult {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The reference')
  const values = record(body.values)
  const before = id ? (db.prepare(`${SELECT} WHERE i.id = ?`).get(id) as IdentifierRow | undefined) : undefined
  if (id && !before) throw notFound('That reference no longer exists.')
  const clientId = before ? before.client_id : requiredId(values.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const kind = kindOrInvalid(before ? before.kind : values.kind, 'client')

  const rawValue = 'value' in values || !before ? requiredText(values.value, 'value', `The ${inSentence(kind.label)}`, { max: LIMITS.value }) : before.value
  const tooLong = referenceTooLong(rawValue, `The ${inSentence(kind.label)}`)
  if (tooLong) throw invalid(tooLong, 'value')
  const checked = checkReferenceType(kind.key, rawValue)
  const fields = {
    value: checked.value,
    issuer: 'issuer' in values || !before ? optionalText(values.issuer, 'issuer', 'Who issued it', { max: LIMITS.issuer }) : before.issuer,
    context: 'context' in values || !before ? optionalText(values.context, 'context', kind.context ?? 'What it relates to', { max: LIMITS.context }) : before.context,
    issued_on: 'issuedOn' in values || !before ? optionalDate(values.issuedOn, 'issuedOn', 'The issue date') : before.issued_on,
    valid_to: 'validTo' in values || !before ? optionalDate(values.validTo, 'validTo', 'The date it is valid until') : before.valid_to,
    status: ('status' in values || !before ? optionalOneOf(values.status, IDENTIFIER_STATUSES, 'status', 'The status') : before.status) ?? 'active',
    note_verdict: checked.verdict === 'valid' ? null : checked.verdict,
    note: checked.verdict === 'valid' ? null : checked.note,
    notes: 'notes' in values || !before ? optionalText(values.notes, 'notes', 'The notes', { max: LIMITS.notes }) : before.notes
  }
  if (fields.issued_on && fields.valid_to && fields.valid_to < fields.issued_on) throw invalid('The valid-until date is before the issue date.', 'validTo')

  return db.transaction((): ClientIdentifierSaveResult => {
    if (!kind.repeatable) {
      const other = db.prepare('SELECT id FROM client_identifiers WHERE client_id = ? AND kind = ? AND id <> ?').get(clientId, kind.key, id ?? -1)
      if (other) throw conflict(`${clientName(db, clientId)} already has a ${inSentence(kind.label)}. Edit that one instead.`)
    }
    let saved: number
    try {
      if (before) {
        db.prepare(
          `UPDATE client_identifiers SET value = @value, issuer = @issuer, context = @context, issued_on = @issued_on, valid_to = @valid_to, status = @status,
             note_verdict = @note_verdict, note = @note, notes = @notes, updated_at = @at, updated_by = @by WHERE id = @id`
        ).run({ ...fields, at: nowIso(now), by: actor.id, id: before.id })
        saved = before.id
      } else {
        saved = Number(
          db
            .prepare(
              `INSERT INTO client_identifiers (client_id, kind, value, issuer, context, issued_on, valid_to, status, note_verdict, note, notes, created_at, updated_at, created_by, updated_by)
               VALUES (@client_id, @kind, @value, @issuer, @context, @issued_on, @valid_to, @status, @note_verdict, @note, @notes, @at, @at, @by, @by)`
            )
            .run({ ...fields, client_id: clientId, kind: kind.key, at: nowIso(now), by: actor.id }).lastInsertRowid
        )
      }
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`${clientName(db, clientId)} already has that ${inSentence(kind.label)}.`)
      throw err
    }
    const after = db.prepare(`${SELECT} WHERE i.id = ?`).get(saved) as IdentifierRow
    const view = (r: IdentifierRow): Record<string, unknown> => ({ kind: r.kind, value: r.value, issuer: r.issuer, context: r.context, issued_on: r.issued_on, valid_to: r.valid_to, status: r.status, notes: r.notes })
    recordChange(
      db,
      actor,
      {
        action: before ? 'references.updateIdentifier' : 'references.addIdentifier',
        entity: 'client_identifier',
        entityId: saved,
        clientId,
        summary: `${before ? 'Changed' : 'Added'} the ${inSentence(kind.label)} of ${clientName(db, clientId)}`,
        before: before ? view(before) : undefined,
        after: view(after)
      },
      now
    )
    settleIdentifierIssue(db, { entity: 'client_identifier', entityId: saved, clientId, what: `The ${inSentence(kind.label)} of ${clientName(db, clientId)}` }, checked, actor.id, now)
    return { identifier: toIdentifier(after), note: savedNote(`The ${inSentence(kind.label)}`, checked) }
  })()
}

export function removeClientIdentifier(db: Db, actor: Actor, req: unknown, now: Date): void {
  const id = requiredId(record(req).id, 'id', 'The reference')
  const before = db.prepare(`${SELECT} WHERE i.id = ?`).get(id) as IdentifierRow | undefined
  if (!before) throw notFound('That reference no longer exists.')
  assertClientAccess(db, actor, before.client_id)
  const kind = referenceTypeOf(before.kind)
  db.transaction(() => {
    db.prepare('DELETE FROM client_identifiers WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      { action: 'references.removeIdentifier', entity: 'client_identifier', entityId: id, clientId: before.client_id, summary: `Removed the ${kind ? inSentence(kind.label) : before.kind} of ${clientName(db, before.client_id)}`, before: { kind: before.kind, value: before.value, context: before.context } },
      now
    )
    settleIdentifierIssue(db, { entity: 'client_identifier', entityId: id, clientId: before.client_id, what: '' }, null, actor.id, now)
  })()
}
