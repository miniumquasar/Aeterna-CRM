/**
 * The sweep of old open imported periods (07 §6.4): the practice's workbook
 * brings hundreds of periods that are long past due but were never marked
 * done (343 in the real preview). A partner settles one kind at a time.
 * Owned by the compliance domain.
 *
 *   sweepDeadlines(db, actor, { kind, olderThanDays, action, preview? }, now)
 *       Partners only. Selects the open, non-historic rows of `kind` with
 *       origin 'imported' whose due date is more than `olderThanDays` days
 *       before today (London), on live clients (liveClientsSql); when
 *       filing, also the open historic rows of either origin, imported or
 *       generated (C6.12a: the gap since the workbook, filled as history by
 *       the planner, can be settled the same way). Then
 *         file_on_due_date  marks each filed, done on its due date, with no
 *                           reference (its notifications are marked done);
 *         historic          treats each as history (off the worklist, on
 *                           the client file's Historic periods card).
 *       One audit entry per row changed (deadlines.sweep, before and after)
 *       and one summary entry with the counts. At most SWEEP_LIMIT rows
 *       change in one call, soonest due first; the rest wait for the next.
 *       `preview: true` only counts and writes nothing.
 *       OD-52: a VAT return or MTD update of a client with a VAT number is
 *       never marked filed by a sweep, since HMRC closes it later with the
 *       real received date; file_on_due_date leaves it open (counted in
 *       matched, not in changed), so only historic changes it. A row whose
 *       due date would be on or before its period's end (the filing guard,
 *       DC-19) is left open the same way.
 *       Each swept row's import issues are resolved through resolveIssue:
       every open data_issues row with source 'import', entity 'deadline'
       and the row's workbook id (its import_links external key) as
       entity_id, on the same client or on none (the workbook's
       "passed with no filing date" findings point at the same rows). The
       summary entry counts them; a preview resolves nothing.
       It doesn't work the client's deadlines out again or tell the
 *       filed listeners: these periods are long past, and the rules'
 *       next periods are already on file.
 */
import { SWEEP_ACTIONS, SWEEP_LIMIT, type SweepAction, type SweepDeadlinesInput, type SweepDeadlinesResult } from '@shared/contracts/compliance'
import { liveClientsSql } from '@shared/domain/client-status'
import { addDays, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KINDS, DEADLINE_KIND_INFO, deadlinePeriod, doneWord, earlyFiling, type DeadlineKind } from '@shared/domain/deadlines'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { resolveIssue } from '../../access/issues'
import { completeSubject } from '../../access/notify'
import { requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { ClientsRow, DeadlinesRow } from '../../db/schema.generated'
import { invalid } from '../../ipc/errors'
import { oneOf, optionalBoolean, record, requiredInteger } from '../../ipc/input'
import { deadlineSubjectKey } from './deadlines'

/** The kinds HMRC closes with the real received date once it is connected (OD-52). */
const HMRC_CLOSES: readonly DeadlineKind[] = ['vat_return', 'mtd_update']

/** The longest look-back a sweep takes, in days (about 50 years). */
const MAX_OLDER_THAN_DAYS = 18_262

/** A swept deadline with its client's name and VAT number; the dates are civil dates, the kind a known one. */
type SweptRow = Pick<DeadlinesRow, 'id' | 'client_id' | 'tax_year' | 'title' | 'status' | 'done_on' | 'reference' | 'historic'> &
  Pick<ClientsRow, 'vat_number'> & {
    client_name: ClientsRow['name']
    kind: DeadlineKind
    period_end: CivilDate
    period_start: CivilDate | null
    due_date: CivilDate
  }

const ACTION_WORDS: Record<SweepAction, string> = { file_on_due_date: 'marked filed on the due date', historic: 'treated as history' }

const lowerFirst = (text: string): string => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text)

/** 'VAT return (period ending 30 Sep 2026)', for the audit log's sentences. */
const what = (r: SweptRow): string =>
  r.kind === 'other' && r.title
    ? r.title
    : `${DEADLINE_KIND_INFO[r.kind].label} (${lowerFirst(deadlinePeriod({ kind: r.kind, periodEnd: r.period_end, periodStart: r.period_start, taxYear: r.tax_year, title: r.title }))})`

const auditable = (r: { status: string; done_on: string | null; reference: string | null; historic: number }): Record<string, unknown> => ({
  status: r.status,
  done_on: r.done_on,
  reference: r.reference,
  historic: r.historic === 1
})

/** True when a sweep may not mark the row filed: HMRC closes it (OD-52), or its due date fails the filing guard. */
function leftOpenWhenFiling(r: SweptRow, today: CivilDate): boolean {
  if (HMRC_CLOSES.includes(r.kind) && !!r.vat_number?.trim()) return true
  return earlyFiling(r.kind, r.period_end, r.due_date, today) !== null
}

export function sweepDeadlines(db: Db, actor: Actor, req: SweepDeadlinesInput | undefined, now: Date): SweepDeadlinesResult {
  requireRole(actor, 'partner', 'sweep old open periods')
  const body = record(req)
  const kind = oneOf(body.kind, DEADLINE_KINDS, 'kind', 'The kind of deadline')
  const olderThanDays = requiredInteger(body.olderThanDays, 'olderThanDays', 'The number of days', { min: 0, max: MAX_OLDER_THAN_DAYS })
  const action = oneOf(body.action, SWEEP_ACTIONS, 'action', 'What to do with them')
  const preview = optionalBoolean(body.preview, 'preview', 'Whether it is a preview')
  if (preview === false) throw invalid('Leave preview out to sweep, or send true to count only.', 'preview')
  const today = todayInLondon(now)
  const before = addDays(today, -olderThanDays)

  return db.transaction((): SweepDeadlinesResult => {
    const rows = db
      .prepare(
        `SELECT d.id, d.client_id, c.name AS client_name, d.kind, d.period_end, d.period_start, d.tax_year, d.title, d.due_date,
                d.status, d.done_on, d.reference, d.historic, c.vat_number
           FROM deadlines d JOIN clients c ON c.id = d.client_id
          WHERE d.kind = ? AND d.status = 'open' AND d.due_date < ? AND ${liveClientsSql('c')}
            AND ((d.historic = 0 AND d.origin = 'imported') OR (? = 1 AND d.historic = 1 AND d.origin IN ('imported', 'generated')))
          ORDER BY d.due_date, d.id`
      )
      .all(kind, before, action === 'file_on_due_date' ? 1 : 0) as SweptRow[]
    const eligible = action === 'file_on_due_date' ? rows.filter((r) => !leftOpenWhenFiling(r, today)) : rows
    const chosen = eligible.slice(0, SWEEP_LIMIT)
    const result: SweepDeadlinesResult = { matched: rows.length, changed: chosen.length }
    if (preview || chosen.length === 0) return result

    const at = now.toISOString()
    const fileRow = db.prepare(
      `UPDATE deadlines SET status = 'filed', historic = 0, done_on = due_date, reference = NULL, not_needed_reason = NULL,
              done_by = ?, done_at = ?, updated_at = ?, updated_by = ?
        WHERE id = ? AND status = 'open'`
    )
    const historicRow = db.prepare("UPDATE deadlines SET historic = 1, updated_at = ?, updated_by = ? WHERE id = ? AND status = 'open'")
    // The import issues that point at a swept row, by its workbook id (07 §6.4).
    const rowIssues = db.prepare(
      `SELECT i.dedupe_key FROM data_issues i
         JOIN import_links l ON l.entity_table = 'deadlines' AND l.entity_id = ? AND i.entity_id = l.external_key
        WHERE i.source = 'import' AND i.entity = 'deadline' AND i.status IN ('open', 'in_progress')
          AND (i.client_id IS NULL OR i.client_id = ?)
        ORDER BY i.id`
    )
    let issuesResolved = 0
    for (const r of chosen) {
      const filing = action === 'file_on_due_date'
      if (filing) fileRow.run(actor.id, at, at, actor.id, r.id)
      else historicRow.run(at, actor.id, r.id)
      const after = filing ? { status: 'filed', done_on: r.due_date, reference: null, historic: 0 } : { ...r, historic: 1 }
      recordChange(
        db,
        actor,
        {
          action: 'deadlines.sweep',
          entity: 'deadline',
          entityId: r.id,
          clientId: r.client_id,
          summary: filing
            ? `Swept the ${what(r)} for ${r.client_name}: marked ${doneWord(r.kind)} on its due date, ${formatCivilDate(r.due_date)}`
            : `Swept the ${what(r)} for ${r.client_name}: treated as history, it is off the worklist`,
          before: auditable(r),
          after: auditable(after)
        },
        now
      )
      if (filing) completeSubject(db, deadlineSubjectKey(r.id), now)
      for (const { dedupe_key } of rowIssues.all(r.id, r.client_id) as Array<{ dedupe_key: string }>) {
        if (resolveIssue(db, dedupe_key, actor.id, now)) issuesResolved += 1
      }
    }
    const leftOpen = result.matched - result.changed
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.sweep',
        entity: 'deadline',
        entityId: null,
        clientId: null,
        summary: `Swept the old open ${DEADLINE_KIND_INFO[kind].label} rows due before ${formatCivilDate(before)}: ${result.changed} ${ACTION_WORDS[action]}${leftOpen ? `, ${leftOpen} left open` : ''}${issuesResolved ? `; ${issuesResolved} import ${issuesResolved === 1 ? 'issue' : 'issues'} resolved` : ''}`,
        after: { kind, olderThanDays, action, matched: result.matched, changed: result.changed, leftOpen, issuesResolved }
      },
      now
    )
    return result
  })()
}
