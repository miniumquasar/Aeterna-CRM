/**
 * Deadlines: worked out for each current client from its services, dates
 * and registers, kept in step as those change, and worked through on the
 * Deadlines screen and the client file. Owned by the compliance domain.
 *
 *   working out  regenerateDeadlines(db, clientId, ctx) brings a client's
 *                deadlines in line with its facts: new ones are added from a
 *                month back to a year ahead (so a new client starts with its
 *                current cycle, not years of history), open ones whose basis
 *                has gone are removed, open ones whose due date or basis
 *                changed are updated, and filed or not-needed ones are never
 *                touched. Clients the practice no longer acts for are left
 *                alone. It runs on every change to a client (listeners.ts),
 *                and once every few hours for the whole practice.
 *   one list     openDeadlines(db, actor, { withinDays, assignee,
 *                includeOverdue }) is the one open-deadline list: Home,
 *                Deadlines, notifications, the forecast and reports all use
 *                it (or countOpenDeadlines / deadlineSummary, built on it),
 *                so every count agrees. Current clients only, scoped to the
 *                person (staff: their own clients).
 *   closing      Mark filed (date, reference, optionally logging the HMRC
 *                submission), Not needed (with a reason) and Reopen, each
 *                audited with the values before and after, and each marking
 *                the deadline's notifications done.
 *   who          a deadline's assignee starts as the client's, and follows
 *                the client when it is given to someone else.
 */
import { serviceLabel, type PersonRef } from '@shared/contracts/clients'
import {
  DEFAULT_DEADLINE_LIMIT,
  DUE_WINDOWS,
  DUE_WINDOW_DAYS,
  MAX_DEADLINE_LIMIT,
  SUBMISSION_OUTCOMES,
  type AssignDeadlinesInput,
  type ClientDeadlines,
  type DeadlineAssigneeFilter,
  type DeadlineChangeResult,
  type DeadlineClient,
  type DeadlineFacets,
  type DeadlineList,
  type DeadlineListQuery,
  type DeadlinePlanNote,
  type DeadlineRow,
  type DeadlineStatus,
  type DeadlineSummary,
  type DueWindow,
  type MarkFiledInput,
  type MarkNotNeededInput,
  type RecheckDeadlinesResult
} from '@shared/contracts/compliance'
import { liveClientsSql, noLongerLabel, isNoLongerClient, type ClientStatus } from '@shared/domain/client-status'
import { addDays, addYears, compareDates, daysBetween, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import {
  DEADLINE_KINDS,
  DEADLINE_KIND_INFO,
  deadlineOccurrences,
  deadlinePeriod,
  deadlinePlanProblems,
  deadlineUrgency,
  doneWord,
  type DeadlineKind,
  type DeadlineOccurrence
} from '@shared/domain/deadlines'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../../access/audit'
import { completeSubject } from '../../access/notify'
import { assertClientAccess, clientScopeSql, requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalOneOf, optionalPence, optionalText, record, requiredDate, requiredId, requiredText } from '../../ipc/input'
import { CLIENT_FACT_COLUMNS, CLIENT_FACT_FROM, clientFactsRow, deadlineFacts, loadFacts, type ClientFacts, type ClientFactsRow } from './facts'

/** New deadlines are added when due from this many days ago… */
export const CREATE_LOOKBACK_DAYS = 31
/** …to this many days ahead. */
export const CREATE_HORIZON_DAYS = 365

export const LIMITS = { reference: 100, note: 2000, reason: 500 } as const

/** The subject a deadline's notifications name, so they are marked done when it is dealt with. */
export const deadlineSubjectKey = (id: number): string => `deadline:${id}`

type ChangeActor = Actor | SystemActor | null

export interface ChangeContext {
  actor: ChangeActor
  now: Date
}

const isPerson = (a: ChangeActor): a is Actor => !!a && (a as SystemActor).kind !== 'system'
const actorId = (a: ChangeActor): number | null => (isPerson(a) ? a.id : null)

// ── Reading ─────────────────────────────────────────────────────────────────

interface DeadlineDbRow {
  id: number
  client_id: number
  kind: DeadlineKind
  period_end: string
  period_start: string | null
  tax_year: string | null
  source: string
  title: string | null
  due_date: string
  basis: string
  rule: string
  origin: 'generated' | 'manual' | 'imported'
  status: DeadlineStatus
  assignee_id: number | null
  done_on: string | null
  reference: string | null
  not_needed_reason: string | null
  done_by: number | null
  done_at: string | null
  note: string | null
  created_at: string
  updated_at: string
  client_code: string
  client_name: string
  client_trading_name: string | null
  client_type: DeadlineClient['type']
  client_status: ClientStatus
  client_company_status: string | null
  client_assigned_to: number | null
  assignee_name: string | null
  done_by_name: string | null
  submission_id: number | null
  submission_reference: string | null
  submission_on: string | null
}

const SELECT_DEADLINE = `
  SELECT d.*, c.code AS client_code, c.name AS client_name, c.trading_name AS client_trading_name, c.type AS client_type,
    c.status AS client_status, c.company_status AS client_company_status, c.assigned_to AS client_assigned_to,
    a.name AS assignee_name, b.name AS done_by_name,
    s.id AS submission_id, s.reference AS submission_reference, s.submitted_on AS submission_on
  FROM deadlines d
  JOIN clients c ON c.id = d.client_id
  LEFT JOIN users a ON a.id = d.assignee_id
  LEFT JOIN users b ON b.id = d.done_by
  LEFT JOIN hmrc_submission_log s ON s.deadline_id = d.id`

const person = (id: number | null, name: string | null): PersonRef | null => (id !== null && name !== null ? { id, name } : null)

export function deadlineClient(r: { client_id?: number; id?: number; client_code?: string; code?: string; client_name?: string; name?: string } & Record<string, unknown>): DeadlineClient {
  return {
    id: (r.client_id ?? r.id) as number,
    code: (r.client_code ?? r.code) as string,
    name: (r.client_name ?? r.name) as string,
    type: (r.client_type ?? r.type) as DeadlineClient['type'],
    noLonger: noLongerLabel({ status: (r.client_status ?? r.status) as string, companyStatus: (r.client_company_status ?? r.company_status) as string | null })
  }
}

function toRow(r: DeadlineDbRow, actor: Actor, today: CivilDate): DeadlineRow {
  const info = DEADLINE_KIND_INFO[r.kind]
  const open = r.status === 'open'
  return {
    id: r.id,
    client: deadlineClient(r as unknown as Record<string, unknown>),
    kind: r.kind,
    kindLabel: r.kind === 'other' && r.title ? r.title : info.label,
    period: deadlinePeriod({ kind: r.kind, periodEnd: r.period_end, periodStart: r.period_start, taxYear: r.tax_year, title: r.title }),
    periodEnd: r.period_end,
    periodStart: r.period_start,
    taxYear: r.tax_year,
    dueDate: r.due_date,
    daysLeft: daysBetween(today, r.due_date),
    status: r.status,
    urgency: open ? deadlineUrgency(r.due_date, today) : null,
    basis: r.basis,
    origin: r.origin,
    assignee: person(r.assignee_id, r.assignee_name),
    doneOn: r.done_on,
    reference: r.reference,
    notNeededReason: r.not_needed_reason,
    doneBy: person(r.done_by, r.done_by_name),
    doneAt: r.done_at,
    note: r.note,
    submission: r.submission_id !== null ? { id: r.submission_id, reference: r.submission_reference, submittedOn: r.submission_on as string } : null,
    submissionKind: info.submission,
    can: { change: true, assign: open && roleAtLeast(actor.role, 'manager') }
  }
}

function deadlineDbRow(db: Db, id: number): DeadlineDbRow | null {
  return (db.prepare(`${SELECT_DEADLINE} WHERE d.id = ?`).get(id) as DeadlineDbRow | undefined) ?? null
}

/** A deadline the person may work on, or a refusal. */
function deadlineFor(db: Db, actor: Actor, id: number): DeadlineDbRow {
  const row = deadlineDbRow(db, id)
  if (!row) throw notFound('That deadline is no longer on file: the client’s details may have changed. Refresh the list.')
  assertClientAccess(db, actor, row.client_id)
  return row
}

export function getDeadline(db: Db, actor: Actor, id: number, now: Date): DeadlineRow {
  return toRow(deadlineFor(db, actor, id), actor, todayInLondon(now))
}

// ── The one open-deadline list ──────────────────────────────────────────────

export interface OpenDeadlineOptions {
  /** Due on or before today plus this many days; left out (or null), any time ahead. */
  withinDays?: number | null
  /** 'me', 'unassigned' or a person's id; left out, everyone the person may see. */
  assignee?: DeadlineAssigneeFilter | null
  /** Include deadlines already past their due date. */
  includeOverdue: boolean
  clientId?: number | null
  kind?: DeadlineKind | null
  /** Defaults to now. */
  now?: Date
}

function openWhere(actor: Actor, o: OpenDeadlineOptions, today: CivilDate): { sql: string; params: unknown[] } {
  const scope = clientScopeSql(actor, 'c')
  const parts = [`d.status = 'open'`, liveClientsSql('c'), scope.sql]
  const params: unknown[] = [...scope.params]
  if (!o.includeOverdue) {
    parts.push('d.due_date >= ?')
    params.push(today)
  }
  if (o.withinDays !== undefined && o.withinDays !== null) {
    parts.push('d.due_date <= ?')
    params.push(addDays(today, Math.max(0, Math.floor(o.withinDays))))
  }
  if (o.assignee === 'me') {
    parts.push('d.assignee_id = ?')
    params.push(actor.id)
  } else if (o.assignee === 'unassigned') {
    parts.push('d.assignee_id IS NULL')
  } else if (typeof o.assignee === 'number') {
    parts.push('d.assignee_id = ?')
    params.push(o.assignee)
  }
  if (o.clientId) {
    parts.push('d.client_id = ?')
    params.push(o.clientId)
  }
  if (o.kind) {
    parts.push('d.kind = ?')
    params.push(o.kind)
  }
  return { sql: parts.join(' AND '), params }
}

/**
 * Every open deadline the person may see, for current clients, soonest
 * (most overdue) first. The one list every screen and count uses.
 */
export function openDeadlines(db: Db, actor: Actor, options: OpenDeadlineOptions): DeadlineRow[] {
  const today = todayInLondon(options.now ?? new Date())
  const w = openWhere(actor, options, today)
  const rows = db.prepare(`${SELECT_DEADLINE} WHERE ${w.sql} ORDER BY d.due_date, c.name COLLATE NOCASE, d.kind, d.id`).all(...w.params) as DeadlineDbRow[]
  return rows.map((r) => toRow(r, actor, today))
}

/** How many deadlines openDeadlines() would give, without reading them. */
export function countOpenDeadlines(db: Db, actor: Actor, options: OpenDeadlineOptions): number {
  const today = todayInLondon(options.now ?? new Date())
  const w = openWhere(actor, options, today)
  return (db.prepare(`SELECT count(*) AS n FROM deadlines d JOIN clients c ON c.id = d.client_id WHERE ${w.sql}`).get(...w.params) as { n: number }).n
}

/** Home's figures: overdue, due today, this week and in 30 days, everyone's and the person's own. */
export function deadlineSummary(db: Db, actor: Actor, now: Date): DeadlineSummary {
  const today = todayInLondon(now)
  const rows = openDeadlines(db, actor, { includeOverdue: true, now })
  const count = (list: DeadlineRow[], test: (r: DeadlineRow) => boolean): number => list.reduce((n, r) => n + (test(r) ? 1 : 0), 0)
  const mine = rows.filter((r) => r.assignee?.id === actor.id)
  const overdue = (r: DeadlineRow): boolean => r.daysLeft < 0
  const week = (r: DeadlineRow): boolean => r.daysLeft >= 0 && r.daysLeft <= 7
  const month = (r: DeadlineRow): boolean => r.daysLeft >= 0 && r.daysLeft <= 30
  return {
    overdue: count(rows, overdue),
    dueToday: count(rows, (r) => r.daysLeft === 0),
    dueThisWeek: count(rows, week),
    dueIn30Days: count(rows, month),
    mine: { overdue: count(mine, overdue), dueThisWeek: count(mine, week), dueIn30Days: count(mine, month) },
    next: rows.find((r) => r.daysLeft >= 0) ?? null,
    today
  }
}

// ── The Deadlines worklist ──────────────────────────────────────────────────

const words = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function matchesSearch(r: DeadlineRow, tradingName: string | null, query: string): boolean {
  if (!query) return true
  const hay = words([r.client.name, tradingName ?? '', r.client.code, r.kindLabel, DEADLINE_KIND_INFO[r.kind].short, r.period, r.reference ?? ''].join(' '))
  return query.split(' ').every((q) => hay.includes(q))
}

function inWindow(r: DeadlineRow, window: DueWindow): boolean {
  if (r.daysLeft < 0) return true
  const days = DUE_WINDOW_DAYS[window]
  if (days === null) return true
  return r.daysLeft <= days
}

function matchesAssignee(r: DeadlineRow, actor: Actor, a: DeadlineAssigneeFilter | null): boolean {
  if (a === null) return true
  if (a === 'me') return r.assignee?.id === actor.id
  if (a === 'unassigned') return r.assignee === null
  return r.assignee?.id === a
}

function assigneeFilter(value: unknown): DeadlineAssigneeFilter | null {
  if (value === null || value === undefined || value === '') return null
  if (value === 'me' || value === 'unassigned') return value
  return requiredId(value, 'assignee', 'The person')
}

/** The Deadlines screen: open deadlines by due window (or done ones), with every chip's count. */
export function listDeadlines(db: Db, actor: Actor, req: DeadlineListQuery | undefined, now: Date): DeadlineList {
  const body = req ? record(req) : {}
  const view = body.view === 'done' ? 'done' : 'open'
  const due: DueWindow = body.due === undefined || body.due === null ? 'month' : oneOf(body.due, DUE_WINDOWS, 'due', 'The due window')
  const kind = optionalOneOf(body.kind, DEADLINE_KINDS, 'kind', 'The kind of deadline')
  const assignee = assigneeFilter(body.assignee)
  const query = words(optionalText(body.search, 'search', 'The search', { max: 200 }) ?? '')
  const limit = body.limit === undefined || body.limit === null ? DEFAULT_DEADLINE_LIMIT : Math.min(MAX_DEADLINE_LIMIT, requiredId(body.limit, 'limit', 'The number of deadlines'))
  const today = todayInLondon(now)

  // Trading names, for the search (the rows themselves don't carry them).
  const tradingNames = new Map<number, string | null>()
  const withTrading = (rows: DeadlineDbRow[]): DeadlineRow[] =>
    rows.map((r) => {
      tradingNames.set(r.client_id, r.client_trading_name)
      return toRow(r, actor, today)
    })

  const w = openWhere(actor, { includeOverdue: true }, today)
  const open = withTrading(db.prepare(`${SELECT_DEADLINE} WHERE ${w.sql} ORDER BY d.due_date, c.name COLLATE NOCASE, d.kind, d.id`).all(...w.params) as DeadlineDbRow[])
  const searched = open.filter((r) => matchesSearch(r, tradingNames.get(r.client.id) ?? null, query))

  const dueFacet = Object.fromEntries(DUE_WINDOWS.map((win) => [win, 0])) as Record<DueWindow, number>
  for (const r of searched) {
    if (kind && r.kind !== kind) continue
    if (!matchesAssignee(r, actor, assignee)) continue
    for (const win of DUE_WINDOWS) {
      if (win === 'overdue' ? r.daysLeft < 0 : inWindow(r, win)) dueFacet[win] += 1
    }
  }

  let base: DeadlineRow[]
  if (view === 'open') {
    base = searched.filter((r) => (due === 'overdue' ? r.daysLeft < 0 : inWindow(r, due)))
  } else {
    const scope = clientScopeSql(actor, 'c')
    const done = withTrading(db.prepare(`${SELECT_DEADLINE} WHERE d.status <> 'open' AND ${scope.sql} ORDER BY d.done_at DESC, d.id DESC LIMIT 20000`).all(...scope.params) as DeadlineDbRow[])
    base = done.filter((r) => matchesSearch(r, tradingNames.get(r.client.id) ?? null, query))
  }

  const facets: DeadlineFacets = { due: dueFacet, kinds: [], people: [], mine: 0, unassigned: 0 }
  const kinds = new Map<DeadlineKind, number>()
  for (const r of base) if (matchesAssignee(r, actor, assignee)) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1)
  facets.kinds = [...kinds.entries()]
    .map(([k, count]) => ({ kind: k, label: DEADLINE_KIND_INFO[k].label, count }))
    .sort((a, b) => DEADLINE_KINDS.indexOf(a.kind) - DEADLINE_KINDS.indexOf(b.kind))
  const people = new Map<number, { id: number; name: string; count: number }>()
  for (const r of base) {
    if (kind && r.kind !== kind) continue
    if (r.assignee) {
      const p = people.get(r.assignee.id) ?? { ...r.assignee, count: 0 }
      p.count += 1
      people.set(p.id, p)
      if (r.assignee.id === actor.id) facets.mine += 1
    } else facets.unassigned += 1
  }
  facets.people = [...people.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'))

  const rows = base.filter((r) => (!kind || r.kind === kind) && matchesAssignee(r, actor, assignee))
  return { rows: rows.slice(0, limit), total: rows.length, facets, today, canAssign: roleAtLeast(actor.role, 'manager') }
}

// ── One client ──────────────────────────────────────────────────────────────

/** Services (and registers) that give deadlines. */
const DEADLINE_SERVICES = new Set(['accounts', 'ct600', 'confirmation_statement', 'company_secretarial', 'vat', 'payroll', 'pension', 'p11d', 'cis', 'self_assessment', 'partnership_return', 'trust_return', 'mtd_income_tax'])

export function clientDeadlines(db: Db, actor: Actor, clientId: number, now: Date): ClientDeadlines {
  assertClientAccess(db, actor, clientId)
  const row = clientFactsRow(db, clientId)
  if (!row) throw notFound('That client no longer exists.')
  const today = todayInLondon(now)
  const noLonger = isNoLongerClient({ status: row.status, companyStatus: row.company_status })
  const facts = loadFacts(db, [row]).get(clientId)!
  const open = noLonger
    ? []
    : (db.prepare(`${SELECT_DEADLINE} WHERE d.client_id = ? AND d.status = 'open' ORDER BY d.due_date, d.kind, d.id`).all(clientId) as DeadlineDbRow[]).map((r) => toRow(r, actor, today))
  const done = (db.prepare(`${SELECT_DEADLINE} WHERE d.client_id = ? AND d.status <> 'open' ORDER BY d.done_at DESC, d.id DESC LIMIT 500`).all(clientId) as DeadlineDbRow[]).map((r) =>
    toRow(r, actor, today)
  )
  const cannotWorkOut: DeadlinePlanNote[] = noLonger
    ? []
    : deadlinePlanProblems(deadlineFacts(facts)).map((p) => ({ service: p.service, serviceLabel: serviceLabel(p.service), kind: p.kind, need: p.need, fix: p.fix }))
  const hasDeadlineServices =
    facts.services.some((s) => DEADLINE_SERVICES.has(s.service)) || facts.pensions.some((p) => p.dutiesStartDate) || facts.payrollSchemes.some((s) => s.status === 'running')
  return {
    client: deadlineClient(row as unknown as Record<string, unknown>),
    open,
    done,
    cannotWorkOut,
    noLonger,
    hasDeadlineServices,
    today
  }
}

// ── Working deadlines out ───────────────────────────────────────────────────

export interface RegenerateResult {
  added: number
  removed: number
  updated: number
  /** Open deadlines a register showed were already done (a re-declaration made). */
  closedByRegister: number
}

const NOTHING: RegenerateResult = { added: 0, removed: 0, updated: 0, closedByRegister: 0 }

interface StoredDeadline {
  id: number
  kind: DeadlineKind
  period_end: string
  period_start: string | null
  tax_year: string | null
  source: string
  due_date: string
  basis: string
  rule: string
  origin: string
  status: DeadlineStatus
}

const keyOf = (o: { kind: string; period_end?: string; periodEnd?: string; source: string }): string => `${o.kind}|${o.period_end ?? o.periodEnd}|${o.source}`

const describe = (o: { kind: DeadlineKind; periodEnd: string; periodStart?: string | null; taxYear?: string | null; dueDate: string }): string =>
  `${DEADLINE_KIND_INFO[o.kind].label} · ${deadlinePeriod(o)} · due ${formatCivilDate(o.dueDate)}`

/** Brings one client's deadlines in line with its facts (already read). Runs inside the caller's transaction. */
function applyFacts(db: Db, facts: ClientFacts, ctx: ChangeContext): RegenerateResult {
  const client = facts.client
  if (isNoLongerClient({ status: client.status, companyStatus: client.company_status })) return { ...NOTHING }
  const today = todayInLondon(ctx.now)
  const at = ctx.now.toISOString()
  const by = actorId(ctx.actor)

  const stored = db.prepare('SELECT id, kind, period_end, period_start, tax_year, source, due_date, basis, rule, origin, status FROM deadlines WHERE client_id = ?').all(client.id) as StoredDeadline[]
  const openGenerated = stored.filter((s) => s.origin === 'generated' && s.status === 'open')
  let from = addYears(today, -2)
  for (const s of openGenerated) if (compareDates(s.period_end, from) < 0) from = s.period_end
  const occurrences = deadlineOccurrences(deadlineFacts(facts), { from, to: addDays(today, CREATE_HORIZON_DAYS) })
  const byKey = new Map<string, DeadlineOccurrence>(occurrences.map((o) => [keyOf(o), o]))
  const storedKeys = new Set(stored.map((s) => keyOf(s)))

  const result: RegenerateResult = { ...NOTHING }
  const added: string[] = []
  const removed: string[] = []
  const changed: Array<{ deadline: string; before: Record<string, unknown>; after: Record<string, unknown> }> = []

  const remove = db.prepare('DELETE FROM deadlines WHERE id = ?')
  const update = db.prepare('UPDATE deadlines SET due_date = ?, basis = ?, rule = ?, period_start = ?, tax_year = ?, updated_at = ?, updated_by = ? WHERE id = ?')
  const closeByRegister = db.prepare(
    "UPDATE deadlines SET status = 'filed', done_on = ?, done_at = ?, done_by = NULL, note = coalesce(note, ?), updated_at = ?, updated_by = ? WHERE id = ? AND status = 'open'"
  )
  for (const s of openGenerated) {
    const o = byKey.get(keyOf(s))
    if (!o) {
      remove.run(s.id)
      completeSubject(db, deadlineSubjectKey(s.id), ctx.now)
      removed.push(describe({ kind: s.kind, periodEnd: s.period_end, periodStart: s.period_start, taxYear: s.tax_year, dueDate: s.due_date }))
      result.removed += 1
      continue
    }
    if (o.dueDate !== s.due_date || o.basis !== s.basis || o.rule !== s.rule || (o.periodStart ?? null) !== s.period_start || (o.taxYear ?? null) !== s.tax_year) {
      update.run(o.dueDate, o.basis, o.rule, o.periodStart, o.taxYear, at, by, s.id)
      changed.push({ deadline: describe(o), before: { due_date: s.due_date, basis: s.basis }, after: { due_date: o.dueDate, basis: o.basis } })
      result.updated += 1
    }
    if (o.doneOn) {
      closeByRegister.run(o.doneOn, at, 'Recorded on the workplace pension register.', at, by, s.id)
      completeSubject(db, deadlineSubjectKey(s.id), ctx.now)
      result.closedByRegister += 1
    }
  }

  const earliest = addDays(today, -CREATE_LOOKBACK_DAYS)
  const latest = addDays(today, CREATE_HORIZON_DAYS)
  const insert = db.prepare(
    `INSERT INTO deadlines (client_id, kind, period_end, period_start, tax_year, source, due_date, basis, rule, origin, status, assignee_id,
       done_on, done_at, note, created_at, updated_at, created_by, updated_by)
     VALUES (@client_id, @kind, @period_end, @period_start, @tax_year, @source, @due_date, @basis, @rule, 'generated', @status, @assignee_id,
       @done_on, @done_at, @note, @at, @at, @by, @by)`
  )
  for (const o of occurrences) {
    if (storedKeys.has(keyOf(o))) continue
    if (compareDates(o.dueDate, earliest) < 0 || compareDates(o.dueDate, latest) > 0) continue
    insert.run({
      client_id: client.id,
      kind: o.kind,
      period_end: o.periodEnd,
      period_start: o.periodStart,
      tax_year: o.taxYear,
      source: o.source,
      due_date: o.dueDate,
      basis: o.basis,
      rule: o.rule,
      status: o.doneOn ? 'filed' : 'open',
      assignee_id: client.assigned_to,
      done_on: o.doneOn ?? null,
      done_at: o.doneOn ? at : null,
      note: o.doneOn ? 'Recorded on the workplace pension register.' : null,
      at,
      by
    })
    added.push(describe(o))
    result.added += 1
  }

  if (result.added || result.removed || result.updated || result.closedByRegister) {
    const parts = [
      result.added ? `added ${result.added}` : null,
      result.removed ? `removed ${result.removed} that no longer applied` : null,
      result.updated ? `moved ${result.updated}` : null,
      result.closedByRegister ? `closed ${result.closedByRegister} the pension register shows as done` : null
    ].filter(Boolean)
    recordChange(
      db,
      ctx.actor,
      {
        action: 'deadlines.regenerate',
        entity: 'client',
        entityId: client.id,
        clientId: client.id,
        summary: `Worked out ${client.name}’s deadlines again: ${parts.join(', ')}`,
        after: { added, removed, changed }
      },
      ctx.now
    )
  }
  return result
}

/**
 * Brings a client's deadlines in line with its services, dates and
 * registers (see the top of this file). Safe to call at any time and as
 * often as wanted: with nothing changed, it changes nothing.
 */
export function regenerateDeadlines(db: Db, clientId: number, ctx: ChangeContext): RegenerateResult {
  const run = (): RegenerateResult => {
    const row = clientFactsRow(db, clientId)
    if (!row) return { ...NOTHING }
    return applyFacts(db, loadFacts(db, [row]).get(clientId)!, ctx)
  }
  return db.inTransaction ? run() : db.transaction(run)()
}

/** Every current client's deadlines worked out again (the background check, and Recheck). */
export function regenerateAllDeadlines(db: Db, ctx: ChangeContext, onlyFor?: (row: ClientFactsRow) => boolean): RecheckDeadlinesResult {
  return db.transaction((): RecheckDeadlinesResult => {
    const rows = (db.prepare(`SELECT ${CLIENT_FACT_COLUMNS} ${CLIENT_FACT_FROM} WHERE ${liveClientsSql('c')} ORDER BY c.id`).all() as ClientFactsRow[]).filter((r) => !onlyFor || onlyFor(r))
    const facts = loadFacts(db, rows)
    const total: RecheckDeadlinesResult = { clients: rows.length, added: 0, removed: 0, updated: 0 }
    for (const row of rows) {
      const r = applyFacts(db, facts.get(row.id)!, ctx)
      total.added += r.added
      total.removed += r.removed
      total.updated += r.updated + r.closedByRegister
    }
    return total
  })()
}

/** Recheck from the screens: one client (anyone who may see it), or every client (managers and partners). */
export function recheckDeadlines(db: Db, actor: Actor, req: { clientId?: number | null } | undefined, now: Date): RecheckDeadlinesResult {
  const body = req ? record(req) : {}
  if (body.clientId !== undefined && body.clientId !== null) {
    const clientId = requiredId(body.clientId, 'clientId', 'The client')
    assertClientAccess(db, actor, clientId)
    const r = regenerateDeadlines(db, clientId, { actor, now })
    return { clients: 1, added: r.added, removed: r.removed, updated: r.updated + r.closedByRegister }
  }
  requireRole(actor, 'manager', 'work out every client’s deadlines again')
  return regenerateAllDeadlines(db, { actor, now })
}

/**
 * A client was given to someone else: its open deadlines that were with
 * the previous person (or nobody) follow it. One given to someone else by
 * hand stays with them.
 */
export function followAssignment(db: Db, clientId: number, from: number | null, to: number | null, ctx: ChangeContext): number {
  const at = ctx.now.toISOString()
  const moved = db
    .prepare(
      `UPDATE deadlines SET assignee_id = ?, updated_at = ?, updated_by = ?
       WHERE client_id = ? AND status = 'open' AND (assignee_id IS NULL OR assignee_id IS ?) AND assignee_id IS NOT ?`
    )
    .run(to, at, actorId(ctx.actor), clientId, from, to).changes
  if (moved > 0) {
    const name = to === null ? null : ((db.prepare('SELECT name FROM users WHERE id = ?').get(to) as { name: string } | undefined)?.name ?? null)
    recordChange(
      db,
      ctx.actor,
      {
        action: 'deadlines.followAssignment',
        entity: 'client',
        entityId: clientId,
        clientId,
        summary: `${moved === 1 ? '1 open deadline' : `${moved} open deadlines`} went with the client to ${name ?? 'nobody'}`,
        before: { assignee_id: from },
        after: { assignee_id: to, moved }
      },
      ctx.now
    )
  }
  return moved
}

// ── Closing and reopening ───────────────────────────────────────────────────

function auditable(r: DeadlineDbRow): Record<string, unknown> {
  return {
    kind: r.kind,
    period_end: r.period_end,
    due_date: r.due_date,
    status: r.status,
    done_on: r.done_on,
    reference: r.reference,
    not_needed_reason: r.not_needed_reason,
    assignee_id: r.assignee_id,
    note: r.note
  }
}

const lowerFirst = (text: string): string => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text)

/** 'VAT return (period ending 30 Sep 2026)', for sentences. */
const what = (r: { kind: DeadlineKind; period_end: string; period_start: string | null; tax_year: string | null; title: string | null }): string =>
  r.kind === 'other' && r.title
    ? r.title
    : `${DEADLINE_KIND_INFO[r.kind].label} (${lowerFirst(deadlinePeriod({ kind: r.kind, periodEnd: r.period_end, periodStart: r.period_start, taxYear: r.tax_year, title: r.title }))})`

function refuseUnlessOpen(r: DeadlineDbRow): void {
  if (r.status === 'open') return
  const when = r.done_at ? ` on ${formatCivilDate(todayInLondon(new Date(r.done_at)))}` : ''
  const who = r.done_by_name ? ` by ${r.done_by_name}` : ''
  throw conflict(
    r.status === 'filed'
      ? `This deadline was already marked ${doneWord(r.kind)}${when}${who}. Reopen it first to change it.`
      : `This deadline was already marked not needed${when}${who}. Reopen it first to change it.`
  )
}

function noFuture(date: CivilDate, today: CivilDate, field: string, label: string): void {
  if (compareDates(date, today) > 0) throw invalid(`${label} can’t be in the future.`, field)
}

export function markFiled(db: Db, actor: Actor, req: MarkFiledInput | undefined, now: Date): DeadlineChangeResult {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The deadline')
  const today = todayInLondon(now)
  return db.transaction((): DeadlineChangeResult => {
    const before = deadlineFor(db, actor, id)
    refuseUnlessOpen(before)
    const info = DEADLINE_KIND_INFO[before.kind]
    const word = doneWord(before.kind)
    const doneOn = requiredDate(body.doneOn, 'doneOn', `The date it was ${word}`)
    noFuture(doneOn, today, 'doneOn', `The date it was ${word}`)
    const reference = optionalText(body.reference, 'reference', 'The reference', { max: LIMITS.reference })
    const note = optionalText(body.note, 'note', 'The note', { max: LIMITS.note })
    const at = now.toISOString()
    db.prepare("UPDATE deadlines SET status = 'filed', done_on = ?, reference = ?, note = ?, not_needed_reason = NULL, done_by = ?, done_at = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(
      doneOn,
      reference,
      note ?? before.note,
      actor.id,
      at,
      at,
      actor.id,
      id
    )
    let logged: number | null = null
    if (body.submission !== undefined && body.submission !== null) {
      if (!info.submission) throw invalid(`${info.label} isn’t an HMRC return, so it can’t go in the HMRC submissions log.`, 'submission')
      const s = record(body.submission)
      const outcome = s.outcome === undefined || s.outcome === null ? 'accepted' : oneOf(s.outcome, SUBMISSION_OUTCOMES, 'outcome', 'What HMRC said')
      const amount = optionalPence(s.amountPence, 'amountPence', 'The amount', true)
      const notes = optionalText(s.notes, 'submissionNotes', 'The notes', { max: LIMITS.note })
      const byTaxYear = before.tax_year !== null && ['self_assessment', 'partnership_return', 'trust_return', 'payroll_year_end', 'p11d'].includes(info.submission)
      const r = db
        .prepare(
          `INSERT INTO hmrc_submission_log (client_id, kind, period_end, tax_year, submitted_on, reference, outcome, amount_pence, notes, deadline_id, submitted_by,
             created_at, updated_at, created_by, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(before.client_id, info.submission, byTaxYear ? null : before.period_end, before.tax_year, doneOn, reference, outcome, amount, notes, id, actor.id, at, at, actor.id, actor.id)
      logged = Number(r.lastInsertRowid)
      recordChange(
        db,
        actor,
        {
          action: 'hmrc.create',
          entity: 'hmrc_submission',
          entityId: logged,
          clientId: before.client_id,
          summary: `Logged the HMRC submission of the ${what(before)} for ${before.client_name}`,
          after: { kind: info.submission, period_end: byTaxYear ? null : before.period_end, tax_year: before.tax_year, submitted_on: doneOn, reference, outcome, amount_pence: amount, deadline_id: id }
        },
        now
      )
    }
    const after = deadlineDbRow(db, id)!
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.markFiled',
        entity: 'deadline',
        entityId: id,
        clientId: before.client_id,
        summary: `Marked the ${what(before)} for ${before.client_name} ${word} on ${formatCivilDate(doneOn)}`,
        before: auditable(before),
        after: auditable(after)
      },
      now
    )
    completeSubject(db, deadlineSubjectKey(id), now)
    return { deadline: toRow(after, actor, today), note: logged ? 'It’s in the HMRC submissions log too.' : null }
  })()
}

export function markNotNeeded(db: Db, actor: Actor, req: MarkNotNeededInput | undefined, now: Date): DeadlineChangeResult {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The deadline')
  const reason = requiredText(body.reason, 'reason', 'Why it isn’t needed', { max: LIMITS.reason })
  return db.transaction((): DeadlineChangeResult => {
    const before = deadlineFor(db, actor, id)
    refuseUnlessOpen(before)
    const at = now.toISOString()
    db.prepare("UPDATE deadlines SET status = 'not_needed', not_needed_reason = ?, done_on = NULL, done_by = ?, done_at = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(
      reason,
      actor.id,
      at,
      at,
      actor.id,
      id
    )
    const after = deadlineDbRow(db, id)!
    recordChange(
      db,
      actor,
      {
        action: 'deadlines.markNotNeeded',
        entity: 'deadline',
        entityId: id,
        clientId: before.client_id,
        summary: `Marked the ${what(before)} for ${before.client_name} not needed: ${reason}`,
        before: auditable(before),
        after: auditable(after)
      },
      now
    )
    completeSubject(db, deadlineSubjectKey(id), now)
    return { deadline: toRow(after, actor, todayInLondon(now)), note: null }
  })()
}

export function reopenDeadline(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): DeadlineChangeResult {
  const id = requiredId(record(req).id, 'id', 'The deadline')
  return db.transaction((): DeadlineChangeResult => {
    const before = deadlineFor(db, actor, id)
    if (before.status === 'open') throw conflict('This deadline is already open.')
    const at = now.toISOString()
    db.prepare("UPDATE deadlines SET status = 'open', done_on = NULL, reference = NULL, not_needed_reason = NULL, done_by = NULL, done_at = NULL, updated_at = ?, updated_by = ? WHERE id = ?").run(
      at,
      actor.id,
      id
    )
    let note: string | null = null
    if (before.submission_id !== null) {
      db.prepare('UPDATE hmrc_submission_log SET deadline_id = NULL, updated_at = ?, updated_by = ? WHERE id = ?').run(at, actor.id, before.submission_id)
      recordChange(
        db,
        actor,
        {
          action: 'hmrc.unlink',
          entity: 'hmrc_submission',
          entityId: before.submission_id,
          clientId: before.client_id,
          summary: `The HMRC submission no longer files the ${what(before)}: the deadline was reopened`,
          before: { deadline_id: id },
          after: { deadline_id: null }
        },
        now
      )
      note = 'The HMRC submission logged with it stays in the HMRC log; a partner can delete it there if it was a mistake.'
    }
    const after = deadlineDbRow(db, id)!
    recordChange(
      db,
      actor,
      { action: 'deadlines.reopen', entity: 'deadline', entityId: id, clientId: before.client_id, summary: `Reopened the ${what(before)} for ${before.client_name}`, before: auditable(before), after: auditable(after) },
      now
    )
    return { deadline: toRow(after, actor, todayInLondon(now)), note }
  })()
}

/** Gives open deadlines to someone (managers and partners). A member of staff only gets deadlines on clients they look after. */
export function assignDeadlines(db: Db, actor: Actor, req: AssignDeadlinesInput | undefined, now: Date): { changed: number } {
  requireRole(actor, 'manager', 'give deadlines to someone')
  const body = record(req)
  if (!Array.isArray(body.ids) || body.ids.length === 0) throw invalid('Choose the deadlines first.', 'ids')
  if (body.ids.length > 5000) throw invalid('Choose at most 5,000 deadlines at a time.', 'ids')
  const ids = [...new Set(body.ids.map((v) => requiredId(v, 'ids', 'The deadline')))]
  const userId = body.userId === null || body.userId === undefined ? null : requiredId(body.userId, 'userId', 'The person')
  const to = userId === null ? null : (db.prepare('SELECT id, name, role, active, password_hash FROM users WHERE id = ?').get(userId) as { id: number; name: string; role: string; active: number; password_hash: string | null } | undefined)
  if (userId !== null && (!to || !to.active)) throw invalid('That person can’t be given deadlines: their access is off, or they have left.', 'userId')
  return db.transaction(() => {
    let changed = 0
    for (const id of ids) {
      const before = deadlineFor(db, actor, id)
      if (before.status !== 'open') throw conflict(`The ${what(before)} for ${before.client_name} is no longer open, so nothing was changed.`)
      if (before.assignee_id === userId) continue
      if (to && to.role === 'staff' && before.client_assigned_to !== to.id) {
        throw invalid(`${to.name} doesn’t look after ${before.client_name}, so they couldn’t see this deadline. Give them the client first, or choose someone else.`, 'userId')
      }
      const at = now.toISOString()
      db.prepare('UPDATE deadlines SET assignee_id = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(userId, at, actor.id, id)
      recordChange(
        db,
        actor,
        {
          action: 'deadlines.assign',
          entity: 'deadline',
          entityId: id,
          clientId: before.client_id,
          summary: to ? `Gave the ${what(before)} for ${before.client_name} to ${to.name}` : `Left the ${what(before)} for ${before.client_name} with nobody`,
          before: { assignee_id: before.assignee_id, assignee_name: before.assignee_name },
          after: { assignee_id: userId, assignee_name: to?.name ?? null }
        },
        now
      )
      changed += 1
    }
    return { changed }
  })()
}
