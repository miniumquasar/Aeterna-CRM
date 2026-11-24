/**
 * The data issue register, worked through: everything the other domains
 * raise (src/main/access/issues.ts) listed with filters, the record each
 * concerns and where to put it right; marked open, in progress, resolved
 * or waived (with a reason), one or many at once; with a note. Owned by
 * the aml domain.
 *
 * Staff see the issues of their own clients; issues about the practice
 * itself (the firm's references) are for managers and partners. A waived
 * issue stays waived when the problem is seen again; a resolved one is
 * reopened by whichever check raised it, once the problem is back.
 */
import {
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  entityWords,
  fieldWords,
  issueSourceLabel,
  type DataIssue,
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
  type IssueView
} from '@shared/contracts/aml'
import type { PersonRef } from '@shared/contracts/clients'
import { issueKindLabel } from '@shared/domain/aml'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess, clientScopeSql, seesAllClients } from '../../access/policy'
import type { Db } from '../../db/connection'
import { invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalOneOf, optionalText, record, requiredId, requiredText } from '../../ipc/input'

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

/** Where to put the issue right, from the record it concerns. */
export function issueTarget(entity: string | null, entityId: string | null, clientId: number | null): IssueTarget | null {
  if (entity === 'firm') return { route: 'settings', params: { section: 'firm' }, label: 'Open the firm’s details' }
  if (entity === 'practice_reference') return { route: 'practice', params: {}, label: 'Open Practice details' }
  if (entity === 'user' && entityId) return { route: 'settings', params: { section: 'people' }, label: 'Open People' }
  if (clientId !== null) {
    const known = entity ? CLIENT_TABS[entity] : undefined
    return { route: 'clientFile', params: { clientId, tab: known?.tab ?? 'overview' }, label: known?.label ?? 'Open the client' }
  }
  if (entity === 'import' || entity === 'import_run') return { route: 'settings', params: { section: 'import' }, label: 'Open Import' }
  return null
}

function toIssue(r: IssueDbRow): DataIssue {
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
    target: issueTarget(r.entity, r.entity_id, r.client_id)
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
  return toIssue(issueFor(db, actor, id))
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

export function listIssues(db: Db, actor: Actor, req: IssueListQuery | undefined): IssueList {
  const body = req ? record(req) : {}
  const view = optionalOneOf(body.view, ['open', 'all', 'resolved', 'waived'] as const, 'view', 'The view') ?? 'open'
  const status = optionalOneOf(body.status, ISSUE_STATUSES, 'status', 'The status')
  const severity = optionalOneOf(body.severity, ISSUE_SEVERITIES, 'severity', 'The severity')
  const source = optionalText(body.source, 'source', 'The source', { max: 100 })
  const kind = optionalText(body.kind, 'kind', 'The kind', { max: 100 })
  const query = words(optionalText(body.search, 'search', 'The search', { max: 200 }) ?? '')
  const limit = body.limit === undefined || body.limit === null ? DEFAULT_LIMIT : Math.min(MAX_LIMIT, requiredId(body.limit, 'limit', 'The number of issues'))
  const scope = scopeFor(actor)
  const parts = [scope.sql]
  const params: unknown[] = [...scope.params]
  if (body.clientId !== undefined && body.clientId !== null) {
    const clientId = requiredId(body.clientId, 'clientId', 'The client')
    assertClientAccess(db, actor, clientId)
    parts.push('i.client_id = ?')
    params.push(clientId)
  }
  if (severity) {
    parts.push('i.severity = ?')
    params.push(severity)
  }
  if (source) {
    parts.push('i.source = ?')
    params.push(source)
  }
  let rows = db.prepare(`${SELECT_ISSUE} WHERE ${parts.join(' AND ')}`).all(...params) as IssueDbRow[]
  if (query) {
    rows = rows.filter((r) => {
      const hay = words([r.title, r.detail ?? '', r.note ?? '', r.client_name ?? '', r.client_code ?? '', r.field ? fieldWords(r.field) : '', r.entity ? entityWords(r.entity) : '', issueSourceLabel(r.source)].join(' '))
      return query.split(' ').every((q) => hay.includes(q))
    })
  }
  const statuses = status ? [status] : VIEW_STATUSES[view]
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
  const shown = rows
    .filter((r) => statuses.includes(r.status))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.last_seen_at.localeCompare(a.last_seen_at) || b.id - a.id)
  return { rows: shown.slice(0, limit).map(toIssue), total: shown.length, facets }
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

/** Marks one or many issues open, in progress, resolved or waived (with a reason). Each change is audited. */
export function setIssueStatus(db: Db, actor: Actor, req: IssueStatusInput | undefined, now: Date): IssueStatusResult {
  const body = record(req)
  if (!Array.isArray(body.ids) || body.ids.length === 0) throw invalid('Choose at least one issue.', 'ids')
  if (body.ids.length > 1000) throw invalid('Change at most 1,000 issues at once.', 'ids')
  const ids = [...new Set(body.ids.map((id) => requiredId(id, 'ids', 'The issue')))]
  const status = oneOf(body.status, ISSUE_STATUSES, 'status', 'The status')
  const reason = status === 'waived' ? requiredText(body.reason, 'reason', 'Why it isn’t a problem', { max: ISSUE_LIMITS.reason }) : null
  const at = now.toISOString()
  return db.transaction((): IssueStatusResult => {
    let changed = 0
    const issues: DataIssue[] = []
    for (const id of ids) {
      const before = issueFor(db, actor, id)
      if (before.status === status && (status !== 'waived' || before.waived_reason === reason)) {
        issues.push(toIssue(before))
        continue
      }
      db.prepare(
        `UPDATE data_issues SET status = @status, waived_reason = @reason,
           resolved_at = @resolved_at, resolved_by = @resolved_by, status_by = @by, status_at = @at, updated_at = @at
         WHERE id = @id`
      ).run({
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
          summary: `${STATUS_WORDS[status].charAt(0).toUpperCase()}${STATUS_WORDS[status].slice(1)} the issue “${after.title}”${after.client_name ? ` for ${after.client_name}` : ''}${reason ? `: ${reason}` : ''}`,
          before: { status: before.status, waived_reason: before.waived_reason },
          after: { status: after.status, waived_reason: after.waived_reason }
        },
        now
      )
      changed += 1
      issues.push(toIssue(after))
    }
    return { changed, issues }
  })()
}

/** Leaves a note on an issue (or clears it). */
export function setIssueNote(db: Db, actor: Actor, req: IssueNoteInput | undefined, now: Date): DataIssue {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The issue')
  const note = optionalText(body.note, 'note', 'The note', { max: ISSUE_LIMITS.note })
  return db.transaction((): DataIssue => {
    const before = issueFor(db, actor, id)
    if (before.note === note) return toIssue(before)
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
    return toIssue(after)
  })()
}
