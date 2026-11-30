/**
 * The data issue register, worked through: everything the other domains
 * raise (src/main/access/issues.ts) listed with filters, the record each
 * concerns and where to put it right; marked open, in progress, resolved
 * or waived (with a reason), one or many at once (the ticked ones, or
 * every issue the filters match, counted first); with a note; and a
 * choose-a-value issue put right in one step with its other value, written
 * by the domain that owns the record (applyValue). Owned by the aml domain.
 *
 * Staff see the issues of their own clients; issues about the practice
 * itself (the firm's references) are for managers and partners. A waived
 * issue stays waived when the problem is seen again; a resolved one is
 * reopened by whichever check raised it, once the problem is back.
 */
import {
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  ISSUE_VALUE_CHOICES,
  entityWords,
  fieldWords,
  issueSourceLabel,
  type DataIssue,
  type IssueApplyValueInput,
  type IssueFacets,
  type IssueKindCount,
  type IssueList,
  type IssueListQuery,
  type IssueNoteInput,
  type IssueSeverity,
  type IssueStatus,
  type IssueStatusInput,
  type IssueStatusResult,
  type IssueSummary,
  type IssueTarget,
  type IssueValueChoice,
  type IssueValues,
  type IssueView
} from '@shared/contracts/aml'
import type { PersonRef } from '@shared/contracts/clients'
import { issueKindLabel } from '@shared/domain/aml'
import { formatCivilDate, isCivilDate, type CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess, clientScopeSql, seesAllClients } from '../../access/policy'
import type { Db } from '../../db/connection'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalBoolean, optionalOneOf, optionalText, record, requiredId, requiredText } from '../../ipc/input'
import { saveContact } from '../clients'
import { updateClient } from '../clients/clients'
import { savePayrollScheme } from '../clients/registers'
import { editDeadline } from '../compliance/manual'

export const ISSUE_LIMITS = { note: 2000, reason: 500 } as const
const DEFAULT_LIMIT = 500
const MAX_LIMIT = 2000

interface IssueDbRow {
  id: number
  dedupe_key: string
  source: string
  kind: string
  severity: IssueSeverity
  status: IssueStatus
  title: string
  detail: string | null
  client_id: number | null
  entity: string | null
  entity_id: string | null
  field: string | null
  first_seen_at: string
  last_seen_at: string
  resolved_at: string | null
  resolved_by: number | null
  waived_reason: string | null
  note: string | null
  status_by: number | null
  status_at: string | null
  /** A choose-a-value issue's two values as JSON (07 §9 row 5); null on every other issue. */
  params_json: string | null
  client_code: string | null
  client_name: string | null
  status_by_name: string | null
}

const SELECT_ISSUE = `
  SELECT i.*, c.code AS client_code, c.name AS client_name, u.name AS status_by_name
  FROM data_issues i
  LEFT JOIN clients c ON c.id = i.client_id
  LEFT JOIN users u ON u.id = i.status_by`

const person = (id: number | null, name: string | null): PersonRef | null => (id !== null && name !== null ? { id, name } : null)

/** The client-file tab each kind of record lives on. */
const CLIENT_TABS: Record<string, { tab: string; label: string }> = {
  client: { tab: 'overview', label: 'Open the client' },
  client_contact: { tab: 'contacts', label: 'Open the contacts' },
  client_service: { tab: 'overview', label: 'Open the services' },
  payroll_scheme: { tab: 'registers', label: 'Open the registers' },
  pension_scheme: { tab: 'registers', label: 'Open the registers' },
  sa_registration: { tab: 'registers', label: 'Open the registers' },
  income_source: { tab: 'registers', label: 'Open the registers' },
  client_member: { tab: 'registers', label: 'Open the registers' },
  client_link: { tab: 'registers', label: 'Open the registers' },
  other_name: { tab: 'registers', label: 'Open the registers' },
  aml_check: { tab: 'aml', label: 'Open the AML checks' },
  deadline: { tab: 'deadlines', label: 'Open the deadlines' },
  hmrc_submission: { tab: 'deadlines', label: 'Open the deadlines' },
  document: { tab: 'documents', label: 'Open the documents' },
  communication: { tab: 'communications', label: 'Open the communications' },
  invoice: { tab: 'work', label: 'Open the work' },
  receipt: { tab: 'work', label: 'Open the work' },
  wip_entry: { tab: 'work', label: 'Open the work' },
  task: { tab: 'work', label: 'Open the work' },
  reference: { tab: 'references', label: 'Open the references' },
  authorisation: { tab: 'references', label: 'Open the references' },
  company: { tab: 'companiesHouse', label: 'Open Companies House' }
}

/**
 * How an import finding is traced to the CRM row it concerns. Its entity_id
 * is the workbook row id it was read from, which the import keeps as the
 * external key of that row's link: `table` is the link's entity_table, and
 * `record` turns the linked row's id into the record's, on the issue's client
 * (a row since deleted, or on another client, gives nothing). A PAYE scheme is
 * keyed by its reference, so it is reached through the year row the finding
 * was read from. The kinds the workbook's sheets name (SHEET_ENTITY); a
 * reference or the import itself has no CRM row to open.
 */
const IMPORTED_RECORDS: Record<string, { table: string; record: string }> = {
  client: { table: 'clients', record: 'SELECT id FROM clients WHERE id = ? AND id = ?' },
  client_contact: { table: 'client_contacts', record: 'SELECT id FROM client_contacts WHERE id = ? AND client_id = ?' },
  deadline: { table: 'deadlines', record: 'SELECT id FROM deadlines WHERE id = ? AND client_id = ?' },
  payroll_scheme: { table: 'payroll_scheme_years', record: 'SELECT s.id FROM payroll_scheme_years y JOIN payroll_schemes s ON s.id = y.scheme_id WHERE y.id = ? AND s.client_id = ?' },
  pension_scheme: { table: 'pension_schemes', record: 'SELECT id FROM pension_schemes WHERE id = ? AND client_id = ?' },
  sa_registration: { table: 'sa_registrations', record: 'SELECT id FROM sa_registrations WHERE id = ? AND client_id = ?' }
}

/** The issue a target is worked out for, as stored: what an import finding is traced by. */
export interface IssueOrigin {
  db: Db
  issueId: number
  source: string
}

/**
 * The CRM row an import finding concerns, or null: the finding's workbook row
 * id looked up in import_links (source_system, entity_table, external_key),
 * under the source system the issue's own link names (the import links every
 * row it writes, data_issues included), so a finding is only traced within
 * the workbook it came from.
 */
function importedRecordId(db: Db, issueId: number, entity: string | null, entityId: string | null, clientId: number): number | null {
  const way = entity ? IMPORTED_RECORDS[entity] : undefined
  if (!way || !entityId) return null
  const link = db
    .prepare(
      `SELECT rec.entity_id AS id FROM import_links own
         JOIN import_links rec ON rec.source_system = own.source_system AND rec.entity_table = ? AND rec.external_key = ?
        WHERE own.entity_table = 'data_issues' AND own.entity_id = ?`
    )
    .get(way.table, entityId, issueId) as { id: number } | undefined
  if (!link) return null
  const row = db.prepare(way.record).get(link.id, clientId) as { id: number } | undefined
  return row?.id ?? null
}

/**
 * Where to put the issue right, from the record it concerns. Given the issue
 * (`origin`), a finding the import raised (source 'import') that traces to its
 * CRM row on the client file also names that row, as `recordId`; otherwise
 * the tab alone.
 */
export function issueTarget(entity: string | null, entityId: string | null, clientId: number | null, origin?: IssueOrigin): IssueTarget | null {
  if (entity === 'firm') return { route: 'settings', params: { section: 'firm' }, label: 'Open the firm’s details' }
  if (entity === 'practice_reference') return { route: 'practice', params: {}, label: 'Open Practice details' }
  if (entity === 'user' && entityId) return { route: 'settings', params: { section: 'people' }, label: 'Open People' }
  if (clientId !== null) {
    const known = entity ? CLIENT_TABS[entity] : undefined
    const params: IssueTarget['params'] = { clientId, tab: known?.tab ?? 'overview' }
    const recordId = origin?.source === 'import' ? importedRecordId(origin.db, origin.issueId, entity, entityId, clientId) : null
    if (recordId !== null) params.recordId = recordId
    return { route: 'clientFile', params, label: known?.label ?? 'Open the client' }
  }
  if (entity === 'import' || entity === 'import_run') return { route: 'settings', params: { section: 'import' }, label: 'Open Import' }
  return null
}

function toIssue(db: Db, r: IssueDbRow): DataIssue {
  return {
    id: r.id,
    status: r.status,
    severity: r.severity,
    source: r.source,
    sourceLabel: issueSourceLabel(r.source),
    kind: r.kind,
    kindLabel: issueKindLabel(r.kind),
    title: r.title,
    detail: r.detail,
    client: r.client_id !== null && r.client_code !== null && r.client_name !== null ? { id: r.client_id, code: r.client_code, name: r.client_name } : null,
    entity: r.entity,
    entityLabel: r.entity ? entityWords(r.entity) : null,
    entityId: r.entity_id,
    field: r.field,
    fieldLabel: r.field ? fieldWords(r.field) : null,
    note: r.note,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    statusBy: person(r.status_by, r.status_by_name),
    statusAt: r.status_at,
    resolvedAt: r.resolved_at,
    waivedReason: r.waived_reason,
    target: issueTarget(r.entity, r.entity_id, r.client_id, { db, issueId: r.id, source: r.source }),
    values: issueValues(r)
  }
}

/** What the actor may see: their own clients' issues, and (managers and partners) the practice's own. */
function scopeFor(actor: Actor): { sql: string; params: unknown[] } {
  const scope = clientScopeSql(actor, 'c')
  if (seesAllClients(actor)) return { sql: '1 = 1', params: [] }
  return { sql: `(i.client_id IS NOT NULL AND ${scope.sql})`, params: scope.params }
}

function issueRow(db: Db, id: number): IssueDbRow | null {
  return (db.prepare(`${SELECT_ISSUE} WHERE i.id = ?`).get(id) as IssueDbRow | undefined) ?? null
}

function issueFor(db: Db, actor: Actor, id: number): IssueDbRow {
  const row = issueRow(db, id)
  if (!row) throw notFound('That issue is no longer in the register.')
  if (row.client_id !== null) assertClientAccess(db, actor, row.client_id)
  else if (!seesAllClients(actor)) throw notFound('That issue is no longer in the register.')
  return row
}

export function getIssue(db: Db, actor: Actor, id: number): DataIssue {
  return toIssue(db, issueFor(db, actor, id))
}

const VIEW_STATUSES: Record<IssueView, readonly IssueStatus[]> = {
  open: ['open', 'in_progress'],
  all: ISSUE_STATUSES,
  resolved: ['resolved'],
  waived: ['waived']
}

const SEVERITY_ORDER: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 }
const STATUS_ORDER: Record<IssueStatus, number> = { open: 0, in_progress: 1, waived: 2, resolved: 3 }

const words = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Most first, then by label. */
const byCount = (a: IssueKindCount, b: IssueKindCount): number => b.count - a.count || a.label.localeCompare(b.label, 'en-GB')

/** The register's order: open before in progress, most serious first, then newest. */
const registerOrder = (a: IssueDbRow, b: IssueDbRow): number =>
  STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.last_seen_at.localeCompare(a.last_seen_at) || b.id - a.id

/** The register's filters, checked: what issues.list shows and a change of status by query selects. */
interface IssueFilters {
  view: IssueView
  status: IssueStatus | null
  severity: IssueSeverity | null
  source: string | null
  kind: string | null
  clientId: number | null
  search: string | null
}

/** Checks the filters a screen sent; a client the actor may not see is refused here. */
function issueFilters(db: Db, actor: Actor, body: Record<string, unknown>): IssueFilters {
  const view = optionalOneOf(body.view, ['open', 'all', 'resolved', 'waived'] as const, 'view', 'The view') ?? 'open'
  const status = optionalOneOf(body.status, ISSUE_STATUSES, 'status', 'The status')
  const severity = optionalOneOf(body.severity, ISSUE_SEVERITIES, 'severity', 'The severity')
  const source = optionalText(body.source, 'source', 'The source', { max: 100 })
  const kind = optionalText(body.kind, 'kind', 'The kind', { max: 100 })
  const search = optionalText(body.search, 'search', 'The search', { max: 200 })
  let clientId: number | null = null
  if (body.clientId !== undefined && body.clientId !== null) {
    clientId = requiredId(body.clientId, 'clientId', 'The client')
    assertClientAccess(db, actor, clientId)
  }
  return { view, status: status ?? null, severity: severity ?? null, source, kind, clientId, search }
}

/** The statuses the filters show: the chosen status, or the view's. */
const statusesOf = (f: IssueFilters): readonly IssueStatus[] => (f.status ? [f.status] : VIEW_STATUSES[f.view])

/** The issues within the actor's scope that the client, severity, source and words match (any status, any kind). */
function filteredRows(db: Db, actor: Actor, f: IssueFilters): IssueDbRow[] {
  const scope = scopeFor(actor)
  const parts = [scope.sql]
  const params: unknown[] = [...scope.params]
  if (f.clientId !== null) {
    parts.push('i.client_id = ?')
    params.push(f.clientId)
  }
  if (f.severity) {
    parts.push('i.severity = ?')
    params.push(f.severity)
  }
  if (f.source) {
    parts.push('i.source = ?')
    params.push(f.source)
  }
  const rows = db.prepare(`${SELECT_ISSUE} WHERE ${parts.join(' AND ')}`).all(...params) as IssueDbRow[]
  const query = words(f.search ?? '')
  if (!query) return rows
  return rows.filter((r) => {
    const hay = words([r.title, r.detail ?? '', r.note ?? '', r.client_name ?? '', r.client_code ?? '', r.field ? fieldWords(r.field) : '', r.entity ? entityWords(r.entity) : '', issueSourceLabel(r.source)].join(' '))
    return query.split(' ').every((q) => hay.includes(q))
  })
}

/** Every issue the filters match, in the register's order, with no limit. */
function matchingRows(db: Db, actor: Actor, f: IssueFilters): IssueDbRow[] {
  const statuses = statusesOf(f)
  return filteredRows(db, actor, f)
    .filter((r) => statuses.includes(r.status) && (!f.kind || r.kind === f.kind))
    .sort(registerOrder)
}

export function listIssues(db: Db, actor: Actor, req: IssueListQuery | undefined): IssueList {
  const body = req ? record(req) : {}
  const filters = issueFilters(db, actor, body)
  const limit = body.limit === undefined || body.limit === null ? DEFAULT_LIMIT : Math.min(MAX_LIMIT, requiredId(body.limit, 'limit', 'The number of issues'))
  const { kind } = filters
  let rows = filteredRows(db, actor, filters)
  const statuses = statusesOf(filters)
  // The kinds are counted before the kind filter, so the choice can move to another kind.
  const kindCount = new Map<string, number>()
  for (const r of rows) if (statuses.includes(r.status)) kindCount.set(r.kind, (kindCount.get(r.kind) ?? 0) + 1)
  if (kind) {
    if (!kindCount.has(kind)) kindCount.set(kind, 0)
    rows = rows.filter((r) => r.kind === kind)
  }
  const facets: IssueFacets = {
    status: { open: 0, in_progress: 0, resolved: 0, waived: 0 },
    severity: { error: 0, warning: 0, info: 0 },
    sources: [],
    kinds: [...kindCount.entries()].map(([k, count]) => ({ kind: k, label: issueKindLabel(k), count })).sort(byCount)
  }
  const sourceCount = new Map<string, number>()
  for (const r of rows) {
    facets.status[r.status] += 1
    if (r.status === 'open' || r.status === 'in_progress') facets.severity[r.severity] += 1
    sourceCount.set(r.source, (sourceCount.get(r.source) ?? 0) + 1)
  }
  facets.sources = [...sourceCount.entries()].map(([s, count]) => ({ source: s, label: issueSourceLabel(s), count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'en-GB'))
  const shown = rows.filter((r) => statuses.includes(r.status)).sort(registerOrder)
  return { rows: shown.slice(0, limit).map((r) => toIssue(db, r)), total: shown.length, facets }
}

export function issueSummary(db: Db, actor: Actor, now: Date): IssueSummary {
  const scope = scopeFor(actor)
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString()
  const r = db
    .prepare(
      `SELECT
         sum(i.status = 'open') AS open,
         sum(i.status = 'in_progress') AS in_progress,
         sum(i.status IN ('open', 'in_progress') AND i.severity = 'error') AS need_fixing,
         sum(i.status = 'waived') AS waived,
         sum(i.status = 'resolved' AND i.resolved_at >= ?) AS resolved_recently
       FROM data_issues i LEFT JOIN clients c ON c.id = i.client_id WHERE ${scope.sql}`
    )
    .get(since, ...scope.params) as { open: number | null; in_progress: number | null; need_fixing: number | null; waived: number | null; resolved_recently: number | null }
  const kinds = db
    .prepare(
      `SELECT i.source, i.kind, count(*) AS count
       FROM data_issues i LEFT JOIN clients c ON c.id = i.client_id
       WHERE ${scope.sql} AND i.status IN ('open', 'in_progress')
       GROUP BY i.source, i.kind`
    )
    .all(...scope.params) as Array<{ source: string; kind: string; count: number }>
  return {
    open: r.open ?? 0,
    inProgress: r.in_progress ?? 0,
    needFixing: r.need_fixing ?? 0,
    waived: r.waived ?? 0,
    resolvedRecently: r.resolved_recently ?? 0,
    byKind: kinds.map((k) => ({ source: k.source, kind: k.kind, label: issueKindLabel(k.kind), count: k.count })).sort(byCount)
  }
}

// ── Changing status and notes ───────────────────────────────────────────────

const STATUS_WORDS: Record<IssueStatus, string> = { open: 'reopened', in_progress: 'marked in progress', resolved: 'marked resolved', waived: 'waived' }

const capitalised = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** How many issues a status change takes at once: ticked by id, or matched by the filters. */
export const ISSUE_SELECTION_LIMITS = { ids: 1000, query: 5000 } as const

/** The filters a change by query used, as the audit log keeps them (those not set left out). */
function filtersRecord(f: IssueFilters): Record<string, string | number> {
  const kept: Record<string, string | number> = { view: f.view }
  for (const key of ['status', 'severity', 'source', 'kind', 'clientId', 'search'] as const) {
    const value = f[key]
    if (value !== null) kept[key] = value
  }
  return kept
}

/** '1 issue', '110 issues', '108 of 110 issues'. */
function issueCount(changed: number, matched: number): string {
  const n = (count: number): string => count.toLocaleString('en-GB')
  if (changed === matched) return changed === 1 ? '1 issue' : `${n(changed)} issues`
  return `${n(changed)} of ${n(matched)} issues`
}

/**
 * Marks issues open, in progress, resolved or waived (with a reason): the
 * ticked ones by id, or every issue the register's filters match (at most
 * 5,000). Either way each issue is checked against what the actor may see,
 * and each change is audited, in one transaction; a change by query also
 * records one summary entry with the filters and the counts. With preview,
 * the issues are only counted: nothing changes and nothing is recorded.
 */
export function setIssueStatus(db: Db, actor: Actor, req: IssueStatusInput | undefined, now: Date): IssueStatusResult {
  const body = record(req)
  const preview = optionalBoolean(body.preview, 'preview', 'Preview') === true
  const byQuery = body.query !== undefined && body.query !== null
  if (byQuery && body.ids !== undefined && body.ids !== null) throw invalid('Choose the issues by ticking them or by the filters, not both.', 'ids')
  let ids: number[] = []
  let filters: IssueFilters | null = null
  if (byQuery) filters = issueFilters(db, actor, record(body.query))
  else {
    if (!Array.isArray(body.ids) || body.ids.length === 0) throw invalid('Choose at least one issue.', 'ids')
    if (body.ids.length > ISSUE_SELECTION_LIMITS.ids) throw invalid('Change at most 1,000 issues at once.', 'ids')
    ids = [...new Set(body.ids.map((id) => requiredId(id, 'ids', 'The issue')))]
  }
  const status = oneOf(body.status, ISSUE_STATUSES, 'status', 'The status')
  // A preview counts before the reason is asked for.
  const reason =
    status !== 'waived'
      ? null
      : preview
        ? optionalText(body.reason, 'reason', 'Why it isn’t a problem', { max: ISSUE_LIMITS.reason })
        : requiredText(body.reason, 'reason', 'Why it isn’t a problem', { max: ISSUE_LIMITS.reason })
  // Already so: the same status (and, for a waive, the same reason; a preview with no reason yet counts every issue not yet waived).
  const unchanged = (r: IssueDbRow): boolean => r.status === status && (status !== 'waived' || reason === null || r.waived_reason === reason)
  const at = now.toISOString()
  return db.transaction((): IssueStatusResult => {
    let selected: IssueDbRow[]
    if (filters) {
      const matches = matchingRows(db, actor, filters)
      if (matches.length > ISSUE_SELECTION_LIMITS.query) {
        throw invalid(`${matches.length.toLocaleString('en-GB')} issues match the filters; change at most 5,000 at once. Narrow the filters first.`, 'query')
      }
      // The same scope and access checks as a change by id, issue by issue.
      selected = matches.map((r) => issueFor(db, actor, r.id))
    } else selected = ids.map((id) => issueFor(db, actor, id))
    const update = db.prepare(
      `UPDATE data_issues SET status = @status, waived_reason = @reason,
         resolved_at = @resolved_at, resolved_by = @resolved_by, status_by = @by, status_at = @at, updated_at = @at
       WHERE id = @id`
    )
    let changed = 0
    const issues: DataIssue[] = []
    for (const before of selected) {
      const id = before.id
      if (unchanged(before)) {
        if (!filters && !preview) issues.push(toIssue(db, before))
        continue
      }
      changed += 1
      if (preview) continue
      update.run({
        id,
        status,
        reason,
        resolved_at: status === 'resolved' ? at : null,
        resolved_by: status === 'resolved' ? actor.id : null,
        by: actor.id,
        at
      })
      const after = issueRow(db, id)!
      recordChange(
        db,
        actor,
        {
          action: 'issues.setStatus',
          entity: 'data_issue',
          entityId: id,
          clientId: after.client_id,
          summary: `${capitalised(STATUS_WORDS[status])} the issue “${after.title}”${after.client_name ? ` for ${after.client_name}` : ''}${reason ? `: ${reason}` : ''}`,
          before: { status: before.status, waived_reason: before.waived_reason },
          after: { status: after.status, waived_reason: after.waived_reason }
        },
        now
      )
      if (!filters) issues.push(toIssue(db, after))
    }
    if (filters && !preview && changed > 0) {
      recordChange(
        db,
        actor,
        {
          action: 'issues.setStatusBulk',
          entity: 'data_issue',
          entityId: null,
          clientId: filters.clientId,
          summary: `${capitalised(STATUS_WORDS[status])} ${issueCount(changed, selected.length)} matching the filters${filters.kind ? ` (${issueKindLabel(filters.kind)})` : ''}${reason ? `: ${reason}` : ''}`,
          before: null,
          after: { query: filtersRecord(filters), status, waived_reason: reason, matched: selected.length, changed }
        },
        now
      )
    }
    return { matched: selected.length, changed, issues }
  })()
}

/** Leaves a note on an issue (or clears it). */
export function setIssueNote(db: Db, actor: Actor, req: IssueNoteInput | undefined, now: Date): DataIssue {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The issue')
  const note = optionalText(body.note, 'note', 'The note', { max: ISSUE_LIMITS.note })
  return db.transaction((): DataIssue => {
    const before = issueFor(db, actor, id)
    if (before.note === note) return toIssue(db, before)
    const at = now.toISOString()
    db.prepare('UPDATE data_issues SET note = ?, updated_at = ? WHERE id = ?').run(note, at, id)
    const after = issueRow(db, id)!
    recordChange(
      db,
      actor,
      {
        action: 'issues.setNote',
        entity: 'data_issue',
        entityId: id,
        clientId: after.client_id,
        summary: `${note ? 'Changed the note on' : 'Removed the note from'} the issue “${after.title}”${after.client_name ? ` for ${after.client_name}` : ''}`,
        before: { note: before.note },
        after: { note: after.note }
      },
      now
    )
    return toIssue(db, after)
  })()
}

// ── Applying the other value of a choose-a-value issue ──────────────────────

/** The kind of issue each choice answers (07 §9 row 5). */
const CHOICE_KINDS: Record<IssueValueChoice, string> = { other: 'conflicting_value', rule: 'due_date_differs_from_rule' }

/** `conflicting_value`: where the two values are kept, as the import wrote them (05 §6.5.2). */
interface ValueParams {
  table: 'clients' | 'client_contacts' | 'payroll_schemes'
  column: string
  kept: string
  other: string
}

/** `due_date_differs_from_rule`: the workbook's due date, which was kept, and the statutory rule's. */
interface DueDateParams {
  workbook: CivilDate
  rule: CivilDate
}

const NO_VALUES = 'This issue doesn’t hold the two values, so there is nothing to apply in one step. Put it right on the client file instead.'

/** The client column a conflicting value names, and the field clients.update takes it as (a sealed column is never named). */
const CLIENT_VALUE_FIELDS = new Map<string, string>([
  ['utr', 'utr'],
  ['ct_utr', 'ctUtr'],
  ['vat_number', 'vatNumber'],
  ['paye_ref', 'payeRef'],
  ['accounts_office_ref', 'accountsOfficeRef']
])

/**
 * The client's other records a conflicting value can name: the one column
 * each may name, the record in words, and the clients domain's save path
 * that writes it (with every check, audit entry and announcement it makes).
 */
const RECORD_VALUE_COLUMNS: Record<'client_contacts' | 'payroll_schemes', { column: string; what: string; save: (db: Db, actor: Actor, clientId: number, id: number, value: string, now: Date) => void }> = {
  client_contacts: {
    column: 'ch_personal_code',
    what: 'The director’s personal code',
    save: (db, actor, clientId, id, value, now) => {
      saveContact(db, actor, { clientId, id, values: { chPersonalCode: value } }, now)
    }
  },
  payroll_schemes: {
    column: 'accounts_office_ref',
    what: 'The PAYE scheme’s Accounts Office reference',
    save: (db, actor, clientId, id, value, now) => {
      savePayrollScheme(db, actor, { clientId, id, values: { accountsOfficeRef: value } }, now)
    }
  }
}

const filled = (v: unknown): v is string => typeof v === 'string' && v.length > 0

function storedParams(row: IssueDbRow): Record<string, unknown> {
  try {
    const p = JSON.parse(row.params_json ?? 'null') as unknown
    if (p && typeof p === 'object' && !Array.isArray(p)) return p as Record<string, unknown>
  } catch {
    // Unreadable: refused below like missing values.
  }
  throw conflict(NO_VALUES)
}

function valueParams(row: IssueDbRow): ValueParams {
  const p = storedParams(row)
  if ((p.table !== 'clients' && p.table !== 'client_contacts' && p.table !== 'payroll_schemes') || !filled(p.column) || !filled(p.kept) || !filled(p.other)) throw conflict(NO_VALUES)
  return { table: p.table, column: p.column, kept: p.kept, other: p.other }
}

function dueDateParams(row: IssueDbRow): DueDateParams {
  const p = storedParams(row)
  if (!isCivilDate(p.workbook) || !isCivilDate(p.rule)) throw conflict(NO_VALUES)
  return { workbook: p.workbook, rule: p.rule }
}

/**
 * A choose-a-value issue's two values, for the dialog to show and offer in
 * one step (DataIssue.values): read from params_json as applyValue reads
 * them, so the dialog offers only what applyValue can use. Null for any other
 * kind, and for one whose values aren't on file (a sealed value) or can't be
 * read.
 */
function issueValues(row: IssueDbRow): IssueValues | null {
  if (row.params_json === null) return null
  try {
    if (row.kind === CHOICE_KINDS.other) {
      const p = valueParams(row)
      return { choice: 'other', kept: p.kept, other: p.other }
    }
    if (row.kind === CHOICE_KINDS.rule) {
      const p = dueDateParams(row)
      return { choice: 'rule', workbook: p.workbook, rule: p.rule }
    }
  } catch {
    // Values that can't be read: nothing to offer, as applyValue refuses them.
  }
  return null
}

/** What a one-step fix wrote: the table, column and row it changed (wrote false: the record already held the value). */
interface Applied {
  wrote: boolean
  table: string
  column: string
  recordId: number
}

/**
 * Writes the value set aside on the record that holds the one kept, through
 * the clients domain's save path. A record already holding it needs nothing
 * written; one holding neither value was changed since the import, and is
 * left for the person to put right on the client file.
 */
function applyOtherValue(db: Db, actor: Actor, p: ValueParams, clientId: number, now: Date): Applied {
  if (p.table === 'clients') {
    const field = CLIENT_VALUE_FIELDS.get(p.column)
    if (!field) throw conflict(NO_VALUES)
    const current = (db.prepare(`SELECT ${p.column} AS value FROM clients WHERE id = ?`).get(clientId) as { value: string | null } | undefined)?.value ?? null
    const applied = { table: p.table, column: p.column, recordId: clientId }
    if (current === p.other) return { wrote: false, ...applied }
    if (current !== p.kept) throw conflict(`The client’s ${fieldWords(p.column)} has changed since the import and is neither of the two values, so it is left as it is. Put it right on the client file.`)
    updateClient(db, actor, { id: clientId, values: { [field]: p.other } }, now)
    return { wrote: true, ...applied }
  }
  const spec = RECORD_VALUE_COLUMNS[p.table]
  if (p.column !== spec.column) throw conflict(NO_VALUES)
  const holding = (value: string): number[] =>
    (db.prepare(`SELECT id FROM ${p.table} WHERE client_id = ? AND ${spec.column} = ? ORDER BY id LIMIT 2`).all(clientId, value) as Array<{ id: number }>).map((r) => r.id)
  const kept = holding(p.kept)
  if (kept.length > 1) throw conflict(`${spec.what} kept is on more than one of the client’s records, so it is left as it is. Put it right on the client file.`)
  if (kept.length === 0) {
    const other = holding(p.other)
    if (other.length === 0) throw conflict(`${spec.what} has changed since the import and is neither of the two values, so it is left as it is. Put it right on the client file.`)
    return { wrote: false, table: p.table, column: spec.column, recordId: other[0] }
  }
  spec.save(db, actor, clientId, kept[0], p.other, now)
  return { wrote: true, table: p.table, column: spec.column, recordId: kept[0] }
}

/**
 * Makes the deadline the issue is about due on the rule's date, through
 * compliance's change by hand (a manager's, with the basis sentence it
 * writes and the workbook's date kept in it, so the override can be undone).
 * The deadline is the one the finding's workbook row became (import_links).
 */
function applyRuleDate(db: Db, actor: Actor, issue: IssueDbRow, p: DueDateParams, clientId: number, now: Date): Applied {
  const deadlineId = issue.entity === 'deadline' ? importedRecordId(db, issue.id, issue.entity, issue.entity_id, clientId) : null
  if (deadlineId === null) throw conflict('The deadline this issue is about is no longer on file, so its date can’t be changed from here. Open the client’s deadlines instead.')
  const applied = { table: 'deadlines', column: 'due_date', recordId: deadlineId }
  const current = (db.prepare('SELECT due_date FROM deadlines WHERE id = ?').get(deadlineId) as { due_date: CivilDate }).due_date
  if (current === p.rule) return { wrote: false, ...applied }
  if (current !== p.workbook) {
    throw conflict(`The deadline’s due date has changed since the import (it is now ${formatCivilDate(current)}), so it is left as it is. Open the client’s deadlines to change it.`)
  }
  editDeadline(db, actor, { id: deadlineId, dueDate: p.rule, why: 'set to the statutory rule’s date from the data issue register' }, now)
  return { wrote: true, ...applied }
}

/**
 * Applies the other value of a choose-a-value issue in one step (07 §9 row
 * 5) and resolves it: for `conflicting_value` (`other`), the value set aside
 * is written to the client's record in place of the one kept, through the
 * clients domain's save path; for `due_date_differs_from_rule` (`rule`), the
 * deadline is made due on the statutory rule's date through compliance. The
 * domain that writes audits its change, and the issue's resolution is
 * audited as issues.applyValue, in one transaction. An issue without its two
 * values on file (params_json) is refused. Applied again, nothing changes.
 */
export function applyValue(db: Db, actor: Actor, req: IssueApplyValueInput | undefined, now: Date): DataIssue {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The issue')
  const choice = oneOf(body.choice, ISSUE_VALUE_CHOICES, 'choice', 'The value to use')
  return db.transaction((): DataIssue => {
    const before = issueFor(db, actor, id)
    const choosable = before.kind === CHOICE_KINDS.other || before.kind === CHOICE_KINDS.rule
    if (!choosable || before.client_id === null || before.params_json === null) throw conflict(NO_VALUES)
    if (before.kind !== CHOICE_KINDS[choice]) {
      throw invalid(before.kind === CHOICE_KINDS.other ? 'This issue is about two values for one field: use the other value.' : 'This issue is about a due date: use the rule’s date.', 'choice')
    }
    const rule = choice === 'rule' ? dueDateParams(before) : null
    const applied = rule ? applyRuleDate(db, actor, before, rule, before.client_id, now) : applyOtherValue(db, actor, valueParams(before), before.client_id, now)
    if (!applied.wrote && before.status === 'resolved') return toIssue(db, before)
    const at = now.toISOString()
    if (before.status !== 'resolved') {
      db.prepare(
        `UPDATE data_issues SET status = 'resolved', waived_reason = NULL, resolved_at = @at, resolved_by = @by, status_by = @by, status_at = @at, updated_at = @at WHERE id = @id`
      ).run({ id, by: actor.id, at })
    }
    const after = issueRow(db, id)!
    const used = rule ? `the statutory rule’s date (${formatCivilDate(rule.rule)})` : 'the other value'
    recordChange(
      db,
      actor,
      {
        action: 'issues.applyValue',
        entity: 'data_issue',
        entityId: id,
        clientId: after.client_id,
        summary: `Used ${used} for the issue “${after.title}”${after.client_name ? ` for ${after.client_name}` : ''} and marked it resolved`,
        before: { status: before.status, waived_reason: before.waived_reason },
        after: { status: after.status, waived_reason: after.waived_reason, choice, table: applied.table, column: applied.column, record_id: applied.recordId, written: applied.wrote }
      },
      now
    )
    return toIssue(db, after)
  })()
}
