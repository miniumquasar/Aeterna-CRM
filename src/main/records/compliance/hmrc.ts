/**
 * The HMRC submissions log: each return filed with HMRC, its reference and
 * what HMRC said, and the deadline it filed. A record the practice must
 * keep: it stops the client being deleted, and only a partner deletes one.
 * Logging a submission against an open deadline marks that deadline filed;
 * a CT600, VAT return, SA100, SA800, SA900 or P11D deadline only once its
 * period has ended (the filing guard, refuseEarlyFiling), and the client's
 * rules run again in the same transaction (afterDeadlineClosed), so the
 * next one of its kind is on the list at once. Staff see and
 * change only their own clients' submissions. Owned by the compliance
 * domain.
 */
import type { PersonRef } from '@shared/contracts/clients'
import {
  DEFAULT_DEADLINE_LIMIT,
  MAX_DEADLINE_LIMIT,
  SUBMISSION_OUTCOMES,
  type DeadlineStatus,
  type HmrcList,
  type HmrcListQuery,
  type HmrcSubmission,
  type SaveSubmissionInput,
  type SubmissionOutcome,
  type SubmissionSaveResult
} from '@shared/contracts/compliance'
import { normaliseTaxYear } from '@shared/contracts/clients'
import { compareDates, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KIND_INFO, HMRC_SUBMISSION_KINDS, HMRC_SUBMISSION_LABELS, SUBMISSION_BY_TAX_YEAR, deadlinePeriod, doneWord, type DeadlineKind, type HmrcSubmissionKind } from '@shared/domain/deadlines'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { changedFields, recordChange } from '../../access/audit'
import { completeSubject } from '../../access/notify'
import { assertClientAccess, clientScopeSql, requirePartnerToDelete } from '../../access/policy'
import type { Db } from '../../db/connection'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalDate, optionalOneOf, optionalPence, optionalText, record, requiredDate, requiredId } from '../../ipc/input'
import { LIMITS, afterDeadlineClosed, deadlineClient, deadlineSubjectKey, refuseEarlyFiling } from './deadlines'

interface SubmissionDbRow {
  id: number
  client_id: number
  kind: HmrcSubmissionKind
  period_end: string | null
  tax_year: string | null
  submitted_on: string
  reference: string | null
  outcome: SubmissionOutcome
  amount_pence: number | null
  notes: string | null
  deadline_id: number | null
  submitted_by: number | null
  created_at: string
  updated_at: string
  client_code: string
  client_name: string
  client_type: string
  client_status: string
  client_company_status: string | null
  submitted_by_name: string | null
  updated_by_name: string | null
  d_kind: DeadlineKind | null
  d_period_end: string | null
  d_period_start: string | null
  d_tax_year: string | null
  d_title: string | null
  d_due_date: string | null
  d_status: DeadlineStatus | null
}

const SELECT_SUBMISSION = `
  SELECT s.*, c.code AS client_code, c.name AS client_name, c.type AS client_type, c.status AS client_status, c.company_status AS client_company_status,
    p.name AS submitted_by_name, u.name AS updated_by_name,
    d.kind AS d_kind, d.period_end AS d_period_end, d.period_start AS d_period_start, d.tax_year AS d_tax_year, d.title AS d_title,
    d.due_date AS d_due_date, d.status AS d_status
  FROM hmrc_submission_log s
  JOIN clients c ON c.id = s.client_id
  LEFT JOIN users p ON p.id = s.submitted_by
  LEFT JOIN users u ON u.id = s.updated_by
  LEFT JOIN deadlines d ON d.id = s.deadline_id`

const person = (id: number | null, name: string | null): PersonRef | null => (id !== null && name !== null ? { id, name } : null)

/** What a submission is for, in words. */
export function submissionPeriod(kind: HmrcSubmissionKind, periodEnd: CivilDate | null, taxYear: string | null): string | null {
  if (taxYear && (SUBMISSION_BY_TAX_YEAR.has(kind) || !periodEnd)) return `Tax year ${taxYear}`
  if (periodEnd) return kind === 'cis_return' ? `Tax month to ${formatCivilDate(periodEnd)}` : `Period ending ${formatCivilDate(periodEnd)}`
  return null
}

function toSubmission(r: SubmissionDbRow, actor: Actor): HmrcSubmission {
  return {
    id: r.id,
    client: deadlineClient(r as unknown as Record<string, unknown>),
    kind: r.kind,
    kindLabel: HMRC_SUBMISSION_LABELS[r.kind],
    periodEnd: r.period_end,
    taxYear: r.tax_year,
    period: submissionPeriod(r.kind, r.period_end, r.tax_year),
    submittedOn: r.submitted_on,
    reference: r.reference,
    outcome: r.outcome,
    amountPence: r.amount_pence,
    notes: r.notes,
    submittedBy: person(r.submitted_by, r.submitted_by_name),
    deadline:
      r.deadline_id !== null && r.d_kind
        ? {
            id: r.deadline_id,
            kindLabel: DEADLINE_KIND_INFO[r.d_kind].label,
            period: deadlinePeriod({ kind: r.d_kind, periodEnd: r.d_period_end!, periodStart: r.d_period_start, taxYear: r.d_tax_year, title: r.d_title }),
            dueDate: r.d_due_date!,
            status: r.d_status!
          }
        : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by_name,
    can: { edit: true, delete: roleAtLeast(actor.role, 'partner') }
  }
}

function submissionRow(db: Db, id: number): SubmissionDbRow | null {
  return (db.prepare(`${SELECT_SUBMISSION} WHERE s.id = ?`).get(id) as SubmissionDbRow | undefined) ?? null
}

function submissionFor(db: Db, actor: Actor, id: number): SubmissionDbRow {
  const row = submissionRow(db, id)
  if (!row) throw notFound('That HMRC submission is no longer in the log.')
  assertClientAccess(db, actor, row.client_id)
  return row
}

export function getSubmission(db: Db, actor: Actor, id: number): HmrcSubmission {
  return toSubmission(submissionFor(db, actor, id), actor)
}

const words = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export function listSubmissions(db: Db, actor: Actor, req: HmrcListQuery | undefined): HmrcList {
  const body = req ? record(req) : {}
  const scope = clientScopeSql(actor, 'c')
  const parts = [scope.sql]
  const params: unknown[] = [...scope.params]
  if (body.clientId !== undefined && body.clientId !== null) {
    const clientId = requiredId(body.clientId, 'clientId', 'The client')
    assertClientAccess(db, actor, clientId)
    parts.push('s.client_id = ?')
    params.push(clientId)
  }
  const kind = optionalOneOf(body.kind, HMRC_SUBMISSION_KINDS, 'kind', 'The kind of return')
  if (kind) {
    parts.push('s.kind = ?')
    params.push(kind)
  }
  const outcome = optionalOneOf(body.outcome, SUBMISSION_OUTCOMES, 'outcome', 'What HMRC said')
  if (outcome) {
    parts.push('s.outcome = ?')
    params.push(outcome)
  }
  if (body.submittedBy !== undefined && body.submittedBy !== null) {
    parts.push('s.submitted_by = ?')
    params.push(requiredId(body.submittedBy, 'submittedBy', 'The person'))
  }
  const from = optionalDate(body.from, 'from', 'The first date')
  const to = optionalDate(body.to, 'to', 'The last date')
  if (from && to && compareDates(from, to) > 0) throw invalid('The first date is after the last.', 'to')
  if (from) {
    parts.push('s.submitted_on >= ?')
    params.push(from)
  }
  if (to) {
    parts.push('s.submitted_on <= ?')
    params.push(to)
  }
  const limit = body.limit === undefined || body.limit === null ? DEFAULT_DEADLINE_LIMIT : Math.min(MAX_DEADLINE_LIMIT, requiredId(body.limit, 'limit', 'The number of submissions'))
  const query = words(optionalText(body.search, 'search', 'The search', { max: 200 }) ?? '')
  let rows = db.prepare(`${SELECT_SUBMISSION} WHERE ${parts.join(' AND ')} ORDER BY s.submitted_on DESC, s.id DESC`).all(...params) as SubmissionDbRow[]
  if (query) {
    rows = rows.filter((r) => {
      const hay = words([r.client_name, r.client_code, r.reference ?? '', HMRC_SUBMISSION_LABELS[r.kind], r.tax_year ?? '', r.notes ?? ''].join(' '))
      return query.split(' ').every((q) => hay.includes(q))
    })
  }
  const people = db
    .prepare(
      `SELECT DISTINCT p.id, p.name FROM hmrc_submission_log s JOIN clients c ON c.id = s.client_id JOIN users p ON p.id = s.submitted_by
       WHERE ${scope.sql} ORDER BY p.name COLLATE NOCASE`
    )
    .all(...scope.params) as PersonRef[]
  return { rows: rows.slice(0, limit).map((r) => toSubmission(r, actor)), total: rows.length, people, canDelete: roleAtLeast(actor.role, 'partner') }
}

// ── Saving ──────────────────────────────────────────────────────────────────

const has = (body: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined

function taxYearOf(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const year = typeof value === 'string' ? normaliseTaxYear(value) : null
  if (!year) throw invalid('Enter the tax year like 2025-26.', 'taxYear')
  return year
}

function submitter(db: Db, id: number): { id: number; name: string } {
  const row = db.prepare('SELECT id, name FROM users WHERE id = ?').get(id) as { id: number; name: string } | undefined
  if (!row) throw invalid('That person isn’t in the practice.', 'submittedById')
  return row
}

const FIELD_WORDS: Record<string, string> = {
  kind: 'kind of return',
  period_end: 'period',
  tax_year: 'tax year',
  submitted_on: 'date submitted',
  reference: 'reference',
  outcome: 'outcome',
  amount_pence: 'amount',
  notes: 'notes',
  deadline_id: 'deadline',
  submitted_by: 'who submitted it'
}

const auditable = (r: SubmissionDbRow | null): Record<string, unknown> | null =>
  r && {
    client_id: r.client_id,
    kind: r.kind,
    period_end: r.period_end,
    tax_year: r.tax_year,
    submitted_on: r.submitted_on,
    reference: r.reference,
    outcome: r.outcome,
    amount_pence: r.amount_pence,
    notes: r.notes,
    deadline_id: r.deadline_id,
    submitted_by: r.submitted_by
  }

interface DeadlineForFiling {
  id: number
  client_id: number
  kind: DeadlineKind
  status: DeadlineStatus
  period_end: string
  period_start: string | null
  tax_year: string | null
  title: string | null
}

/** How a submission reached the log: typed in by a person, or filed through HMRC's API from the CRM. */
type SubmissionVia = 'person' | 'api'

/** Creates a submission, or changes one. A new one can file an open deadline, which is then marked filed. */
export function saveSubmission(db: Db, actor: Actor, req: SaveSubmissionInput | undefined, now: Date, via: SubmissionVia = 'person'): SubmissionSaveResult {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The submission')
  const v = record(body.values)
  const today = todayInLondon(now)
  return db.transaction((): SubmissionSaveResult => {
    const before = id === null ? null : submissionFor(db, actor, id)
    const clientId = before ? before.client_id : requiredId(v.clientId, 'clientId', 'The client')
    if (!before) assertClientAccess(db, actor, clientId)
    const values: Record<string, unknown> = {}
    if (!before || has(v, 'kind')) values.kind = oneOf(v.kind, HMRC_SUBMISSION_KINDS, 'kind', 'The kind of return')
    if (!before || has(v, 'submittedOn')) {
      const on = requiredDate(v.submittedOn, 'submittedOn', 'The date it was submitted')
      if (compareDates(on, today) > 0) throw invalid('The date it was submitted can’t be in the future.', 'submittedOn')
      values.submitted_on = on
    }
    if (!before || has(v, 'periodEnd')) values.period_end = optionalDate(v.periodEnd, 'periodEnd', 'The period end')
    if (!before || has(v, 'taxYear')) values.tax_year = taxYearOf(v.taxYear)
    if (!before || has(v, 'reference')) values.reference = optionalText(v.reference, 'reference', 'The reference', { max: LIMITS.reference })
    if (!before || has(v, 'outcome')) values.outcome = v.outcome === undefined || v.outcome === null ? 'accepted' : oneOf(v.outcome, SUBMISSION_OUTCOMES, 'outcome', 'What HMRC said')
    if (!before || has(v, 'amountPence')) values.amount_pence = optionalPence(v.amountPence, 'amountPence', 'The amount', true)
    if (!before || has(v, 'notes')) values.notes = optionalText(v.notes, 'notes', 'The notes', { max: LIMITS.note })
    if (!before || has(v, 'submittedById')) {
      const who = v.submittedById === undefined || v.submittedById === null ? actor.id : requiredId(v.submittedById, 'submittedById', 'The person')
      values.submitted_by = submitter(db, who).id
    }

    const kind = (values.kind ?? before?.kind) as HmrcSubmissionKind
    const periodEnd = (has(values, 'period_end') ? values.period_end : before?.period_end) as string | null
    const taxYear = (has(values, 'tax_year') ? values.tax_year : before?.tax_year) as string | null
    if (kind !== 'other') {
      if (SUBMISSION_BY_TAX_YEAR.has(kind) && !taxYear) throw invalid(`Enter the tax year the ${HMRC_SUBMISSION_LABELS[kind]} is for, like 2025-26.`, 'taxYear')
      if (!SUBMISSION_BY_TAX_YEAR.has(kind) && !periodEnd) throw invalid(`Enter the end of the period the ${HMRC_SUBMISSION_LABELS[kind]} is for.`, 'periodEnd')
    }

    // The deadline it files: a new submission, or one not yet linked.
    let deadline: DeadlineForFiling | null = null
    if (has(v, 'deadlineId') && v.deadlineId !== null) {
      const deadlineId = requiredId(v.deadlineId, 'deadlineId', 'The deadline')
      if (before?.deadline_id !== null && before?.deadline_id !== undefined && before.deadline_id !== deadlineId) {
        throw conflict('This submission already files another deadline. Reopen that deadline first.', 'deadlineId')
      }
      if (before?.deadline_id !== deadlineId) {
        deadline = (db.prepare('SELECT id, client_id, kind, status, period_end, period_start, tax_year, title FROM deadlines WHERE id = ?').get(deadlineId) as DeadlineForFiling | undefined) ?? null
        if (!deadline || deadline.client_id !== clientId) throw invalid('That deadline isn’t one of this client’s.', 'deadlineId')
        if (deadline.status !== 'open') throw conflict('That deadline is already closed. Choose an open one, or leave it out.', 'deadlineId')
        if (DEADLINE_KIND_INFO[deadline.kind].submission !== kind) throw invalid(`A ${HMRC_SUBMISSION_LABELS[kind]} can’t file a ${DEADLINE_KIND_INFO[deadline.kind].label} deadline.`, 'deadlineId')
        refuseEarlyFiling(deadline.kind, deadline.period_end, (values.submitted_on ?? before?.submitted_on) as CivilDate, today, 'submittedOn', 'deadlineId')
        values.deadline_id = deadlineId
      }
    }

    const at = now.toISOString()
    let rowId: number
    if (before) {
      const changes = Object.fromEntries(Object.entries(values).filter(([k, val]) => (before as unknown as Record<string, unknown>)[k] !== val))
      if (Object.keys(changes).length === 0) return { submission: toSubmission(before, actor), note: null }
      const cols = Object.keys(changes)
      db.prepare(`UPDATE hmrc_submission_log SET ${cols.map((c) => `${c} = @${c}`).join(', ')}, updated_at = @__at, updated_by = @__by WHERE id = @__id`).run({ ...changes, __at: at, __by: actor.id, __id: before.id })
      rowId = before.id
    } else {
      const all = { ...values, client_id: clientId, created_at: at, updated_at: at, created_by: actor.id, updated_by: actor.id }
      const cols = Object.keys(all)
      rowId = Number(db.prepare(`INSERT INTO hmrc_submission_log (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(all).lastInsertRowid)
    }
    const after = submissionRow(db, rowId)!
    const label = HMRC_SUBMISSION_LABELS[after.kind]
    const changes = changedFields(auditable(before), auditable(after))
    recordChange(
      db,
      actor,
      {
        action: before ? 'hmrc.update' : 'hmrc.create',
        entity: 'hmrc_submission',
        entityId: rowId,
        clientId,
        summary: before
          ? `Changed the HMRC submission of the ${label} for ${after.client_name} (${Object.keys(changes).map((k) => FIELD_WORDS[k] ?? k).join(', ')})`
          : `Logged the ${label} for ${after.client_name}${via === 'api' ? ', filed through the HMRC API' : ''}`,
        before: auditable(before),
        after: auditable(after)
      },
      now
    )

    let note: string | null = null
    if (deadline) {
      const doneOn = after.submitted_on
      db.prepare("UPDATE deadlines SET status = 'filed', done_on = ?, reference = coalesce(?, reference), not_needed_reason = NULL, done_by = ?, done_at = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(
        doneOn,
        after.reference,
        actor.id,
        at,
        at,
        actor.id,
        deadline.id
      )
      const period = deadlinePeriod({ kind: deadline.kind, periodEnd: deadline.period_end, periodStart: deadline.period_start, taxYear: deadline.tax_year, title: deadline.title })
      const dLabel = DEADLINE_KIND_INFO[deadline.kind].label
      recordChange(
        db,
        actor,
        {
          action: 'deadlines.markFiled',
          entity: 'deadline',
          entityId: deadline.id,
          clientId,
          summary: `Marked the ${dLabel} (${period}) for ${after.client_name} ${doneWord(deadline.kind)} on ${formatCivilDate(doneOn)}, with its HMRC submission${via === 'api' ? ' through the API' : ''}`,
          before: { status: 'open' },
          after: { status: 'filed', done_on: doneOn, reference: after.reference, submission_id: rowId }
        },
        now
      )
      completeSubject(db, deadlineSubjectKey(deadline.id), now)
      const { next } = afterDeadlineClosed(db, clientId, { actor, now, closed: { id: deadline.id, on: doneOn } })
      note = [`The ${dLabel} (${period.charAt(0).toLowerCase()}${period.slice(1)}) is marked ${doneWord(deadline.kind)}.`, next].filter(Boolean).join(' ')
    }
    return { submission: toSubmission(submissionRow(db, rowId)!, actor), note }
  })()
}

// ── Returns filed through HMRC's API ────────────────────────────────────────

/** A return HMRC accepted through its API, as the integration hands it over. */
export interface ApiSubmission {
  clientId: number
  kind: HmrcSubmissionKind
  /** The end of the period the return is for (a VAT return's obligation end). */
  periodEnd: CivilDate | null
  taxYear?: string | null
  /** HMRC's processing date, an instant; the log keeps the London date it falls on. */
  processedAt: string
  /** HMRC's form bundle number, the log's reference; null when HMRC didn't return one (DUPLICATE_SUBMISSION read as already filed). */
  formBundleNumber: string | null
  /** Tax due on the return, below zero for a repayment. */
  amountPence?: number | null
  /** The deadline the return files, when the caller has matched it; otherwise the client's open deadline of that kind for the period. */
  deadlineId?: number | null
}

const NO_FORM_BUNDLE = 'Filed through the HMRC API. The form bundle number was not returned by HMRC.'

/**
 * Logs a return filed through HMRC's API in the submission log, with the
 * form bundle number as its reference, and marks the deadline it files
 * filed, in the caller's transaction when there is one. The deadline is the
 * one given, or the client's open deadline for the return's kind and period;
 * one already closed (marked filed by hand first) is left as it is and the
 * submission is logged without it. Called by the integrations domain, which
 * compliance never imports (07 §26.1).
 */
export function recordApiSubmission(db: Db, actor: Actor, submission: ApiSubmission, now: Date): SubmissionSaveResult {
  const processed = new Date(submission.processedAt)
  if (Number.isNaN(processed.getTime())) throw invalid('HMRC’s processing date isn’t a date.', 'processedAt')
  const today = todayInLondon(now)
  const onDay = todayInLondon(processed)
  // HMRC's clock may run a moment ahead of this PC's around midnight; the log never holds a date after today.
  const submittedOn = compareDates(onDay, today) > 0 ? today : onDay
  return db.transaction((): SubmissionSaveResult => {
    let deadlineId: number | null = null
    const kinds = Object.entries(DEADLINE_KIND_INFO)
      .filter(([, info]) => info.submission === submission.kind)
      .map(([kind]) => kind)
    if (submission.deadlineId !== undefined && submission.deadlineId !== null) {
      const row = db.prepare('SELECT status FROM deadlines WHERE id = ? AND client_id = ?').get(submission.deadlineId, submission.clientId) as { status: DeadlineStatus } | undefined
      if (!row) throw invalid('That deadline isn’t one of this client’s.', 'deadlineId')
      if (row.status === 'open') deadlineId = submission.deadlineId
    } else if (submission.periodEnd && kinds.length > 0) {
      const row = db
        .prepare(`SELECT id FROM deadlines WHERE client_id = ? AND status = 'open' AND period_end = ? AND kind IN (${kinds.map(() => '?').join(', ')}) ORDER BY due_date, id LIMIT 1`)
        .get(submission.clientId, submission.periodEnd, ...kinds) as { id: number } | undefined
      deadlineId = row?.id ?? null
    }
    return saveSubmission(
      db,
      actor,
      {
        values: {
          clientId: submission.clientId,
          kind: submission.kind,
          periodEnd: submission.periodEnd,
          taxYear: submission.taxYear ?? null,
          submittedOn,
          reference: submission.formBundleNumber,
          outcome: 'accepted',
          amountPence: submission.amountPence ?? null,
          notes: submission.formBundleNumber === null ? NO_FORM_BUNDLE : 'Filed through the HMRC API.',
          submittedById: actor.id,
          deadlineId
        }
      },
      now,
      'api'
    )
  })()
}

/** Partners only: the submission goes from the log. A deadline it filed stays filed. */
export function deleteSubmission(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): void {
  requirePartnerToDelete(actor, 'an HMRC submission')
  const id = requiredId(record(req).id, 'id', 'The submission')
  db.transaction(() => {
    const before = submissionFor(db, actor, id)
    db.prepare('DELETE FROM hmrc_submission_log WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      {
        action: 'hmrc.delete',
        entity: 'hmrc_submission',
        entityId: id,
        clientId: before.client_id,
        summary: `Deleted the HMRC submission of the ${HMRC_SUBMISSION_LABELS[before.kind]} for ${before.client_name}${before.submitted_on ? ` (submitted ${formatCivilDate(before.submitted_on)})` : ''}`,
        before: auditable(before)
      },
      now
    )
  })()
}
