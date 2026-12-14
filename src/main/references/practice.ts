/**
 * The firm's own identifiers: agent codes, the agent reference number, AML
 * supervision, professional body, practising certificates, ICO, professional
 * indemnity insurance, ACSP and the rest, each with the date its renewal
 * falls due. The company number, VAT number, Corporation Tax UTR and PAYE
 * reference stay on the firm record (Settings → Firm details) and are shown
 * from there. Owned by the references domain.
 *
 *   saving      partners and managers; a value that fails its check is kept
 *               as entered with a note and a data issue that resolves itself
 *               once it is corrected; one of each kind unless the kind
 *               repeats (practising certificates, memberships)
 *   renewals    renewalNotices() raises a notification to managers and
 *               partners for each renewal overdue or due within 60 days
 *               (and marks it done once the date moves on)
 */
import type { FirmRecordReference, PracticeIdentifier, PracticeIdentifierSaveResult, PracticeOverview } from '@shared/contracts/references'
import type { FirmField } from '@shared/contracts/auth'
import { FIRM_FIELD_LABELS } from '@shared/domain/auth'
import { formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { ALL_REFERENCE_TYPES, FIRM_RECORD_KINDS, checkReferenceType, isFirmRecordKind, referenceTypeOf, renewalFor } from '@shared/domain/reference-types'
import { formatUtr, formatVatNumber, referenceTooLong } from '@shared/domain/references'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { changedFields, recordChange } from '../access/audit'
import { completeSubject, notify } from '../access/notify'
import { requireRole } from '../access/policy'
import { firmView } from '../auth/firm'
import type { Db } from '../db/connection'
import { conflict, invalid, notFound } from '../ipc/errors'
import { optionalDate, optionalText, record, requiredId, requiredText } from '../ipc/input'
import { waitingAuthorisations } from './authorisations'
import { LIMITS, categoryLabel, inSentence, isUniqueViolation, kindOrInvalid, nowIso, savedNote, settleIdentifierIssue, storedNote } from './common'
import { practiceLogins, vaultStatus } from './vault'

interface PracticeRow {
  id: number
  kind: string
  value: string
  issuer: string | null
  context: string | null
  issued_on: string | null
  renewal_due: string | null
  valid_to: string | null
  note_verdict: string | null
  note: string | null
  notes: string | null
  updated_at: string
  updated_by_name: string | null
}

const SELECT = 'SELECT p.*, u.name AS updated_by_name FROM practice_identifiers p LEFT JOIN users u ON u.id = p.updated_by'

/** The catalogue's order, so the firm's identifiers read the way the catalogue does. */
const CATALOGUE_ORDER = new Map(ALL_REFERENCE_TYPES.map((k, i) => [k.key, i]))

function toIdentifier(r: PracticeRow, today: CivilDate): PracticeIdentifier {
  const kind = referenceTypeOf(r.kind)
  return {
    id: r.id,
    kind: r.kind,
    kindLabel: kind?.label ?? r.kind,
    category: kind?.category ?? 'other',
    categoryLabel: kind ? categoryLabel(kind) : 'Other',
    issuerLabel: kind?.issuer ?? 'Other',
    value: r.value,
    issuer: r.issuer,
    context: r.context,
    issuedOn: r.issued_on,
    renewalDue: r.renewal_due,
    validTo: r.valid_to,
    note: storedNote(r.note_verdict, r.note),
    notes: r.notes,
    renewal: renewalFor(r.renewal_due, today),
    updatedAt: r.updated_at,
    updatedBy: r.updated_by_name
  }
}

/** The firm's identifiers, by category then kind, as the catalogue orders them. */
export function practiceIdentifiers(db: Db, now: Date): PracticeIdentifier[] {
  const today = todayInLondon(now)
  const rows = (db.prepare(`${SELECT} ORDER BY p.kind, p.value`).all() as PracticeRow[]).map((r) => toIdentifier(r, today))
  const index = (kind: string): number => CATALOGUE_ORDER.get(kind) ?? 9_999
  return rows.sort((a, b) => index(a.kind) - index(b.kind) || a.value.localeCompare(b.value))
}

/** The firm record's own references, shown beside the identifiers. */
export function firmRecordReferences(db: Db, actor: Actor | null): { firm: ReturnType<typeof firmView>; fromFirm: FirmRecordReference[] } {
  const firm = firmView(db, actor)
  const fromFirm: FirmRecordReference[] = (Object.entries(FIRM_RECORD_KINDS) as Array<[keyof typeof FIRM_RECORD_KINDS, FirmField]>).map(([kind, field]) => {
    const value = firm.details?.[field] ?? null
    const display = value ? (field === 'utr' ? formatUtr(value) : field === 'vatNumber' ? formatVatNumber(value) : value) : null
    return { kind, kindLabel: referenceTypeOf(kind)?.label ?? FIRM_FIELD_LABELS[field], field, value, display, warning: firm.warnings[field] ?? null }
  })
  return { firm, fromFirm }
}

export function practiceOverview(db: Db, actor: Actor, now: Date): PracticeOverview {
  const identifiers = practiceIdentifiers(db, now)
  const { firm, fromFirm } = firmRecordReferences(db, actor)
  return {
    today: todayInLondon(now),
    firm,
    fromFirm,
    identifiers,
    counts: {
      held: identifiers.length + fromFirm.filter((f) => f.value).length,
      dueSoon: identifiers.filter((i) => i.renewal.state === 'due_soon').length,
      overdue: identifiers.filter((i) => i.renewal.state === 'overdue').length
    },
    waiting: waitingAuthorisations(db, actor, now),
    logins: practiceLogins(db, actor),
    vault: vaultStatus(db, actor, now),
    canEdit: roleAtLeast(actor.role, 'manager')
  }
}

export function savePracticeIdentifier(db: Db, actor: Actor, req: unknown, now: Date): PracticeIdentifierSaveResult {
  requireRole(actor, 'manager', 'change the practice’s references')
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The reference')
  const values = record(body.values)
  const before = id ? (db.prepare(`${SELECT} WHERE p.id = ?`).get(id) as PracticeRow | undefined) : undefined
  if (id && !before) throw notFound('That reference no longer exists.')
  const kindKey = before ? before.kind : values.kind
  const kind = kindOrInvalid(kindKey, 'practice')
  if (isFirmRecordKind(kind.key)) throw invalid(`The firm’s ${inSentence(kind.label)} is kept on the firm record: change it in Settings → Firm details.`, 'kind')

  const rawValue = 'value' in values || !before ? requiredText(values.value, 'value', `The ${inSentence(kind.label)}`, { max: LIMITS.value }) : before.value
  const tooLong = referenceTooLong(rawValue, `The ${inSentence(kind.label)}`)
  if (tooLong) throw invalid(tooLong, 'value')
  const checked = checkReferenceType(kind.key, rawValue)
  const fields = {
    value: checked.value,
    issuer: 'issuer' in values || !before ? optionalText(values.issuer, 'issuer', 'Who issued it', { max: LIMITS.issuer }) : before.issuer,
    context: 'context' in values || !before ? optionalText(values.context, 'context', kind.context ?? 'What it relates to', { max: LIMITS.context }) : before.context,
    issued_on: 'issuedOn' in values || !before ? optionalDate(values.issuedOn, 'issuedOn', 'The issue date') : before.issued_on,
    renewal_due: 'renewalDue' in values || !before ? optionalDate(values.renewalDue, 'renewalDue', 'The renewal date') : before.renewal_due,
    valid_to: 'validTo' in values || !before ? optionalDate(values.validTo, 'validTo', 'The date it is valid until') : before.valid_to,
    note_verdict: checked.verdict === 'valid' ? null : checked.verdict,
    note: checked.verdict === 'valid' ? null : checked.note,
    notes: 'notes' in values || !before ? optionalText(values.notes, 'notes', 'The notes', { max: LIMITS.notes }) : before.notes
  }
  if (fields.issued_on && fields.renewal_due && fields.renewal_due < fields.issued_on) throw invalid('The renewal date is before the issue date.', 'renewalDue')

  return db.transaction((): PracticeIdentifierSaveResult => {
    if (!kind.repeatable) {
      const other = db.prepare('SELECT id FROM practice_identifiers WHERE kind = ? AND id <> ?').get(kind.key, id ?? -1)
      if (other) throw conflict(`The practice already has a ${inSentence(kind.label)}. Edit that one instead.`)
    }
    let saved: number
    try {
      if (before) {
        db.prepare(
          `UPDATE practice_identifiers SET value = @value, issuer = @issuer, context = @context, issued_on = @issued_on, renewal_due = @renewal_due, valid_to = @valid_to,
             note_verdict = @note_verdict, note = @note, notes = @notes, updated_at = @at, updated_by = @by WHERE id = @id`
        ).run({ ...fields, at: nowIso(now), by: actor.id, id: before.id })
        saved = before.id
      } else {
        saved = Number(
          db
            .prepare(
              `INSERT INTO practice_identifiers (kind, value, issuer, context, issued_on, renewal_due, valid_to, note_verdict, note, notes, created_at, updated_at, created_by, updated_by)
               VALUES (@kind, @value, @issuer, @context, @issued_on, @renewal_due, @valid_to, @note_verdict, @note, @notes, @at, @at, @by, @by)`
            )
            .run({ ...fields, kind: kind.key, at: nowIso(now), by: actor.id }).lastInsertRowid
        )
      }
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`That ${inSentence(kind.label)} is already recorded.`)
      throw err
    }
    const after = db.prepare(`${SELECT} WHERE p.id = ?`).get(saved) as PracticeRow
    const view = (r: PracticeRow): Record<string, unknown> => ({ kind: r.kind, value: r.value, issuer: r.issuer, context: r.context, issued_on: r.issued_on, renewal_due: r.renewal_due, valid_to: r.valid_to, notes: r.notes })
    recordChange(
      db,
      actor,
      {
        action: before ? 'practice.updateIdentifier' : 'practice.addIdentifier',
        entity: 'practice_identifier',
        entityId: saved,
        summary: before ? `Changed the practice’s ${inSentence(kind.label)}${Object.keys(changedFields(view(before), view(after))).length ? '' : ' (nothing differed)'}` : `Added the practice’s ${inSentence(kind.label)}`,
        before: before ? view(before) : undefined,
        after: view(after)
      },
      now
    )
    settleIdentifierIssue(db, { entity: 'practice_identifier', entityId: saved, clientId: null, what: `The practice’s ${inSentence(kind.label)}` }, checked, actor.id, now)
    return { identifier: toIdentifier(after, todayInLondon(now)), note: savedNote(`The ${inSentence(kind.label)}`, checked) }
  })()
}

export function removePracticeIdentifier(db: Db, actor: Actor, req: unknown, now: Date): void {
  requireRole(actor, 'manager', 'change the practice’s references')
  const id = requiredId(record(req).id, 'id', 'The reference')
  const before = db.prepare(`${SELECT} WHERE p.id = ?`).get(id) as PracticeRow | undefined
  if (!before) throw notFound('That reference no longer exists.')
  const kind = referenceTypeOf(before.kind)
  db.transaction(() => {
    db.prepare('DELETE FROM practice_identifiers WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      { action: 'practice.removeIdentifier', entity: 'practice_identifier', entityId: id, summary: `Removed the practice’s ${kind ? inSentence(kind.label) : before.kind}`, before: { kind: before.kind, value: before.value, issuer: before.issuer, context: before.context } },
      now
    )
    settleIdentifierIssue(db, { entity: 'practice_identifier', entityId: id, clientId: null, what: '' }, null, actor.id, now)
    completeSubject(db, practiceIdentifierSubjectKey(id), now)
  })()
}

export const practiceIdentifierSubjectKey = (id: number): string => `practiceIdentifier:${id}`

/**
 * Raises a notification to managers and partners for each renewal overdue
 * or due within 60 days; marks it done once the date moves on. Returns how
 * many are open.
 */
export function renewalNotices(db: Db, now: Date): number {
  let open = 0
  for (const i of practiceIdentifiers(db, now)) {
    const subject = practiceIdentifierSubjectKey(i.id)
    if (i.renewal.state === 'overdue' || i.renewal.state === 'due_soon') {
      open += 1
      const overdue = i.renewal.state === 'overdue'
      const what = `${i.kindLabel}${i.context ? ` (${i.context})` : ''}`
      if (overdue) {
        // The "due soon" notice has done its job once the renewal is overdue.
        db.prepare("UPDATE notifications SET done_at = ?, done_reason = 'dealt_with', updated_at = ? WHERE subject_key = ? AND kind = 'references.renewalDue' AND done_at IS NULL").run(nowIso(now), nowIso(now), subject)
      }
      notify(
        db,
        {
          audience: 'managers',
          kind: overdue ? 'references.renewalOverdue' : 'references.renewalDue',
          severity: overdue ? 'danger' : 'warning',
          title: overdue ? `${what}: renewal overdue` : `${what}: renewal due ${formatCivilDate(i.renewalDue)}`,
          body: overdue ? `The renewal was due ${formatCivilDate(i.renewalDue)} (${i.renewal.words?.toLowerCase()}). Renew it and enter the new date on Practice details.` : `${i.renewal.words}. Renew it and enter the new date on Practice details.`,
          subjectKey: subject,
          route: 'practice'
        },
        now
      )
    } else {
      completeSubject(db, subject, now)
    }
  }
  return open
}
