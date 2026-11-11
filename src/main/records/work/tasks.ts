/**
 * Tasks: the practice's to-do list, worked through on the Tasks screen
 * and the client file. Owned by the work domain.
 *
 *   seeing     staff see tasks on the clients assigned to them, tasks given
 *              to them, and their own tasks with no client; managers and
 *              partners see everything
 *   adding     a quick add needs only a title; a task can belong to a
 *              client and to one of that client's open deadlines
 *   status     open and in progress are open; done and cancelled are closed
 *              (cancelled is never open); closing records who and when
 *   who        a member of staff can only be given a task on a client they
 *              look after; open tasks follow a client given to someone else
 *   audit      every change, with the values before and after
 */
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  isOpenTaskStatus,
  taskGroup,
  type ClientTasks,
  type SaveTaskInput,
  type TaskAssigneeFilter,
  type TaskFacets,
  type TaskGroup,
  type TaskInput,
  type TaskList,
  type TaskListQuery,
  type TaskPriority,
  type TaskRow,
  type TaskStatus,
  type TaskSummary,
  BILLING_LIMITS
} from '@shared/contracts/work'
import type { DeadlineStatus } from '@shared/contracts/compliance'
import { addDays, daysBetween, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KINDS, DEADLINE_KIND_INFO, deadlinePeriod, type DeadlineKind } from '@shared/domain/deadlines'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../../access/audit'
import { assertClientAccess, seesAllClients } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { TasksRow } from '../../db/schema.generated'
import { wordsMatchSql } from '../../db/sql'
import { conflict, forbidden, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalDate, optionalInteger, optionalOneOf, optionalText, record, requiredId, requiredText } from '../../ipc/input'
import { CLIENT_COLUMNS, activePerson, changedWords, has, idList, insertRow, limitOf, onlyChanged, person, searchOf, updateRow, workClient, type ClientColumns, type Row } from './common'

/** A task as SELECT_TASK reads it: its own columns, its client's, the joined people's names and its deadline's. */
type TaskDbRow = Pick<
  TasksRow,
  'id' | 'client_id' | 'deadline_id' | 'title' | 'notes' | 'assignee_id' | 'due_date' | 'done_at' | 'done_by' | 'created_at' | 'updated_at' | 'created_by' | 'updated_by'
> &
  Omit<ClientColumns, 'client_id'> & {
    priority: TaskPriority
    status: TaskStatus
    assignee_name: string | null
    done_by_name: string | null
    created_by_name: string | null
    d_kind: DeadlineKind | null
    d_period_end: string | null
    d_period_start: string | null
    d_tax_year: string | null
    d_title: string | null
    d_due_date: string | null
    d_status: DeadlineStatus | null
  }

/** A task with its client, the person it is with, who closed and who added it, and its deadline: `t`, `c`, `a`, `b`, `cr` and `d`. */
const FROM_TASK = `
  FROM tasks t
  LEFT JOIN clients c ON c.id = t.client_id
  LEFT JOIN users a ON a.id = t.assignee_id
  LEFT JOIN users b ON b.id = t.done_by
  LEFT JOIN users cr ON cr.id = t.created_by
  LEFT JOIN deadlines d ON d.id = t.deadline_id`

const SELECT_TASK = `
  SELECT t.*, ${CLIENT_COLUMNS}, a.name AS assignee_name, b.name AS done_by_name, cr.name AS created_by_name,
    d.kind AS d_kind, d.period_end AS d_period_end, d.period_start AS d_period_start, d.tax_year AS d_tax_year, d.title AS d_title,
    d.due_date AS d_due_date, d.status AS d_status${FROM_TASK}`

const OPEN_SQL = "t.status IN ('open', 'in_progress')"

/** Rows the person may see: their clients' tasks, tasks given to them, and their own with no client. */
function scopeSql(actor: Actor): { sql: string; params: unknown[] } {
  if (seesAllClients(actor)) return { sql: '1 = 1', params: [] }
  return { sql: '(c.assigned_to = ? OR t.assignee_id = ? OR (t.client_id IS NULL AND t.created_by = ?))', params: [actor.id, actor.id, actor.id] }
}

function toRow(r: TaskDbRow, actor: Actor, today: CivilDate): TaskRow {
  return {
    id: r.id,
    title: r.title,
    notes: r.notes,
    client: r.client_id !== null ? workClient(r as ClientColumns) : null,
    deadline:
      r.deadline_id !== null && r.d_kind
        ? {
            id: r.deadline_id,
            kindLabel: r.d_kind === 'other' && r.d_title ? r.d_title : DEADLINE_KIND_INFO[r.d_kind].label,
            period: deadlinePeriod({ kind: r.d_kind, periodEnd: r.d_period_end as string, periodStart: r.d_period_start, taxYear: r.d_tax_year, title: r.d_title }),
            dueDate: r.d_due_date as string,
            status: r.d_status as DeadlineStatus
          }
        : null,
    assignee: person(r.assignee_id, r.assignee_name),
    dueDate: r.due_date,
    daysLeft: r.due_date ? daysBetween(today, r.due_date) : null,
    group: taskGroup(r.due_date, today),
    priority: r.priority,
    status: r.status,
    doneAt: r.done_at,
    doneBy: person(r.done_by, r.done_by_name),
    createdBy: person(r.created_by, r.created_by_name),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    can: { change: true, delete: true }
  }
}

function taskDbRow(db: Db, id: number): TaskDbRow | null {
  return (db.prepare(`${SELECT_TASK} WHERE t.id = ?`).get(id) as TaskDbRow | undefined) ?? null
}

/** A task the person may work on, or a refusal. */
function taskFor(db: Db, actor: Actor, id: number): TaskDbRow {
  const row = taskDbRow(db, id)
  if (!row) throw notFound('That task is no longer on the list.')
  if (!seesAllClients(actor)) {
    const mine = row.assignee_id === actor.id || (row.client_id !== null && row.client_assigned_to === actor.id) || (row.client_id === null && row.created_by === actor.id)
    if (!mine) throw forbidden('That task isn’t on one of your clients, or given to you. Ask a manager or a partner if you need to work on it.')
  }
  return row
}

export function getTask(db: Db, actor: Actor, id: number, now: Date): TaskRow {
  return toRow(taskFor(db, actor, id), actor, todayInLondon(now))
}

// ── Lists ───────────────────────────────────────────────────────────────────

function assigneeFilter(value: unknown): TaskAssigneeFilter | null {
  if (value === null || value === undefined || value === '') return null
  if (value === 'me' || value === 'unassigned') return value
  return requiredId(value, 'assignee', 'The person')
}

/**
 * The assignee filter in SQL: 'me', 'unassigned' or one person, and every
 * task for none. A task is with someone exactly when `assignee_id` is set, as
 * person() reads it: the foreign key keeps the person, and a person's name is
 * never empty (the users table's CHECK).
 */
function assigneeSql(actor: Actor, a: TaskAssigneeFilter | null): { sql: string; params: unknown[] } {
  if (a === null) return { sql: '1', params: [] }
  if (a === 'unassigned') return { sql: 't.assignee_id IS NULL', params: [] }
  return { sql: 't.assignee_id = ?', params: [a === 'me' ? actor.id : a] }
}

/** A string literal in SQL, for text written in the code (the deadline kinds' labels and the priorities), never for what a person typed. */
const sqlText = (text: string): string => `'${text.replace(/'/g, "''")}'`

/**
 * The task's deadline as toRow() names it (`kindLabel`), in SQL, so the
 * search reads the words the screen shows: NULL for no deadline, an 'other'
 * deadline's own title when it has one, and otherwise its kind's label.
 */
const KIND_LABEL_SQL = `CASE WHEN d.id IS NULL THEN NULL
  WHEN d.kind = 'other' AND d.title <> '' THEN d.title
  ${DEADLINE_KINDS.map((k) => `WHEN d.kind = ${sqlText(k)} THEN ${sqlText(DEADLINE_KIND_INFO[k].label)}`).join('\n  ')}
  END`

/** What the search reads, in the order the old JavaScript filter joined it: the title, the notes, the client's name and code, and the deadline. */
const SEARCHED = ['t.title', 't.notes', 'c.name', 'c.code', KIND_LABEL_SQL]

/**
 * Open tasks, soonest first: by due date with no date last (the groups,
 * overdue to no date, follow the date), then priority, urgent first, then
 * the order they were added.
 */
const OPEN_ORDER = `t.due_date IS NULL, t.due_date, CASE t.priority ${TASK_PRIORITIES.map((p, i) => `WHEN ${sqlText(p)} THEN ${i}`).join(' ')} END, t.id`

/** taskGroup() in SQL, for the group counts: the task's group on `today`. */
function groupSql(today: CivilDate): { sql: string; params: unknown[] } {
  return {
    sql: "CASE WHEN t.due_date IS NULL THEN 'none' WHEN t.due_date < ? THEN 'overdue' WHEN t.due_date = ? THEN 'today' WHEN t.due_date <= ? THEN 'week' ELSE 'later' END",
    params: [today, today, addDays(today, 7)]
  }
}

export interface OpenTaskOptions {
  assignee?: TaskAssigneeFilter | null
  clientId?: number | null
  /** Due on or before today plus this many days (tasks with no date left out); left out, every open task. */
  withinDays?: number | null
  includeOverdue?: boolean
  now?: Date
}

/** Every open task the person may see, soonest first: the one list Home and the Tasks screen use. */
export function openTasks(db: Db, actor: Actor, o: OpenTaskOptions = {}): TaskRow[] {
  const now = o.now ?? new Date()
  const today = todayInLondon(now)
  const scope = scopeSql(actor)
  const assignee = assigneeSql(actor, o.assignee ?? null)
  const parts = [OPEN_SQL, scope.sql, assignee.sql]
  const params: unknown[] = [...scope.params, ...assignee.params]
  if (o.clientId) {
    parts.push('t.client_id = ?')
    params.push(o.clientId)
  }
  const rows = (db.prepare(`${SELECT_TASK} WHERE ${parts.join(' AND ')} ORDER BY ${OPEN_ORDER}`).all(...params) as TaskDbRow[]).map((r) => toRow(r, actor, today))
  return rows.filter((r) => {
    if (o.withinDays !== undefined && o.withinDays !== null) {
      if (r.daysLeft === null || r.daysLeft > o.withinDays) return false
      if (o.includeOverdue === false && r.daysLeft < 0) return false
    }
    return true
  })
}

/**
 * The Tasks screen: open tasks by group (or closed ones, newest first), with
 * every chip's count. The view, filters, search, counts and page are all
 * worked out in SQL.
 */
export function listTasks(db: Db, actor: Actor, req: TaskListQuery | undefined, now: Date): TaskList {
  const body = req ? record(req) : {}
  const view = body.view === 'done' ? 'done' : 'open'
  const assignee = assigneeSql(actor, assigneeFilter(body.assignee))
  const clientId = body.clientId === undefined || body.clientId === null ? null : requiredId(body.clientId, 'clientId', 'The client')
  if (clientId !== null) assertClientAccess(db, actor, clientId)
  const priority = optionalOneOf(body.priority, TASK_PRIORITIES, 'priority', 'The priority')
  const query = searchOf(body)
  const limit = limitOf(body)
  const offset = optionalInteger(body.offset, 'offset', 'Where the page starts', { min: 0 }) ?? 0
  const today = todayInLondon(now)
  const scope = scopeSql(actor)

  // Everything but the assignee filter, which the person chips count across.
  const parts = [view === 'open' ? OPEN_SQL : "t.status IN ('done', 'cancelled')", scope.sql]
  const params: unknown[] = [...scope.params]
  if (clientId !== null) {
    parts.push('t.client_id = ?')
    params.push(clientId)
  }
  if (priority) {
    parts.push('t.priority = ?')
    params.push(priority)
  }
  const search = wordsMatchSql(SEARCHED, query)
  parts.push(search.sql)
  params.push(...search.params)
  const base = parts.join(' AND ')
  const where = `${base} AND ${assignee.sql}`
  const whereParams = [...params, ...assignee.params]

  const facets: TaskFacets = { groups: { overdue: 0, today: 0, week: 0, later: 0, none: 0 }, mine: 0, unassigned: 0, people: [] }
  if (view === 'open') {
    const group = groupSql(today)
    const counts = db.prepare(`SELECT ${group.sql} AS g, count(*) AS n ${FROM_TASK} WHERE ${where} GROUP BY g`).all(...group.params, ...whereParams) as Array<{ g: TaskGroup; n: number }>
    for (const c of counts) facets.groups[c.g] = c.n
  }
  const byPerson = db.prepare(`SELECT t.assignee_id AS id, a.name AS name, count(*) AS n ${FROM_TASK} WHERE ${base} GROUP BY t.assignee_id, a.name`).all(...params) as Array<{
    id: number | null
    name: string | null
    n: number
  }>
  for (const c of byPerson) {
    const who = person(c.id, c.name)
    if (!who) {
      facets.unassigned += c.n
      continue
    }
    facets.people.push({ ...who, count: c.n })
    if (who.id === actor.id) facets.mine += c.n
  }
  facets.people.sort((a, b) => a.name.localeCompare(b.name, 'en-GB') || a.id - b.id)

  const total = (db.prepare(`SELECT count(*) AS n ${FROM_TASK} WHERE ${where}`).get(...whereParams) as { n: number }).n
  const order = view === 'open' ? OPEN_ORDER : 't.done_at DESC, t.id DESC'
  const rows = (db.prepare(`${SELECT_TASK} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...whereParams, limit, offset) as TaskDbRow[]).map((r) => toRow(r, actor, today))
  return { rows, total, facets, today, canAssign: true }
}

/** Home's figures: open, overdue, due today and this week, everyone's and the person's own. */
export function taskSummary(db: Db, actor: Actor, now: Date): TaskSummary {
  const rows = openTasks(db, actor, { now })
  const mine = rows.filter((r) => r.assignee?.id === actor.id)
  const count = (list: TaskRow[], test: (r: TaskRow) => boolean): number => list.reduce((n, r) => n + (test(r) ? 1 : 0), 0)
  const overdue = (r: TaskRow): boolean => r.daysLeft !== null && r.daysLeft < 0
  const today = (r: TaskRow): boolean => r.daysLeft === 0
  const week = (r: TaskRow): boolean => r.daysLeft !== null && r.daysLeft >= 0 && r.daysLeft <= 7
  return {
    open: rows.length,
    overdue: count(rows, overdue),
    dueToday: count(rows, today),
    dueThisWeek: count(rows, week),
    mine: { open: mine.length, overdue: count(mine, overdue), dueToday: count(mine, today), dueThisWeek: count(mine, week) },
    today: todayInLondon(now)
  }
}

export function clientTasks(db: Db, actor: Actor, clientId: number, now: Date): ClientTasks {
  assertClientAccess(db, actor, clientId)
  const today = todayInLondon(now)
  const open = (db.prepare(`${SELECT_TASK} WHERE t.client_id = ? AND ${OPEN_SQL} ORDER BY ${OPEN_ORDER}`).all(clientId) as TaskDbRow[]).map((r) => toRow(r, actor, today))
  const done = (db.prepare(`${SELECT_TASK} WHERE t.client_id = ? AND t.status IN ('done', 'cancelled') ORDER BY t.done_at DESC, t.id DESC LIMIT 50`).all(clientId) as TaskDbRow[]).map((r) =>
    toRow(r, actor, today)
  )
  return { open, done, today }
}

// ── Saving ──────────────────────────────────────────────────────────────────

const FIELD_WORDS: Record<string, string> = {
  title: 'title',
  notes: 'notes',
  client_id: 'client',
  deadline_id: 'deadline',
  assignee_id: 'who it is with',
  due_date: 'due date',
  priority: 'priority',
  status: 'status'
}

const auditable = (r: TaskDbRow | null): Row | null =>
  r && { title: r.title, notes: r.notes, client_id: r.client_id, deadline_id: r.deadline_id, assignee_id: r.assignee_id, due_date: r.due_date, priority: r.priority, status: r.status }

const quoted = (title: string): string => `“${title.length > 60 ? `${title.slice(0, 57)}…` : title}”`

const forClient = (r: { client_id: number | null; client_name: string | null }): string => (r.client_id !== null && r.client_name ? ` for ${r.client_name}` : '')

interface DeadlineForTask {
  id: number
  client_id: number
  status: DeadlineStatus
}

/**
 * A person who can take the task: active, and, for a member of staff, one
 * who looks after the client (or the task has none).
 */
function checkAssignee(db: Db, userId: number, client: { client_assigned_to: number | null; client_name: string } | null, field = 'assigneeId'): { id: number; name: string } {
  const who = activePerson(db, userId, field)
  if (who.role === 'staff' && client && client.client_assigned_to !== who.id) {
    throw invalid(`${who.name} doesn’t look after ${client.client_name}, so they couldn’t see this task. Give them the client first, or choose someone else.`, field)
  }
  return who
}

/** Creates a task, or changes one (fields left out keep their value). */
export function saveTask(db: Db, actor: Actor, req: SaveTaskInput | undefined, now: Date): TaskRow {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The task')
  const v = record(body.values) as Partial<TaskInput> & Record<string, unknown>
  const today = todayInLondon(now)
  return db.transaction((): TaskRow => {
    const before = id === null ? null : taskFor(db, actor, id)
    const values: Row = {}
    if (!before || has(v, 'title')) values.title = requiredText(v.title, 'title', 'What needs doing', { max: BILLING_LIMITS.title })
    if (!before || has(v, 'notes')) values.notes = optionalText(v.notes, 'notes', 'The notes', { max: BILLING_LIMITS.notes })
    if (!before || has(v, 'dueDate')) values.due_date = optionalDate(v.dueDate, 'dueDate', 'The due date')
    if (!before || has(v, 'priority')) values.priority = v.priority === undefined || v.priority === null ? 'normal' : oneOf(v.priority, TASK_PRIORITIES, 'priority', 'The priority')

    // The client and the deadline: a deadline brings its client with it.
    let clientId: number | null = before ? before.client_id : null
    if (!before || has(v, 'clientId')) clientId = v.clientId === null || v.clientId === undefined ? null : requiredId(v.clientId, 'clientId', 'The client')
    let deadlineId: number | null = before ? before.deadline_id : null
    if (!before || has(v, 'deadlineId')) {
      deadlineId = v.deadlineId === null || v.deadlineId === undefined ? null : requiredId(v.deadlineId, 'deadlineId', 'The deadline')
      if (deadlineId !== null && deadlineId !== before?.deadline_id) {
        const d = db.prepare('SELECT id, client_id, status FROM deadlines WHERE id = ?').get(deadlineId) as DeadlineForTask | undefined
        if (!d) throw invalid('That deadline is no longer on file.', 'deadlineId')
        if (clientId !== null && d.client_id !== clientId) throw invalid('That deadline isn’t one of this client’s.', 'deadlineId')
        if (d.status !== 'open') throw conflict('That deadline is already closed. Choose an open one, or leave it out.', 'deadlineId')
        clientId = d.client_id
      }
    }
    if (clientId !== null && deadlineId !== null && before && deadlineId === before.deadline_id && clientId !== before.client_id) {
      // The client changed under a linked deadline: the link no longer fits.
      deadlineId = null
    }
    if (clientId !== null) assertClientAccess(db, actor, clientId)
    const client = clientId === null ? null : (db.prepare('SELECT name AS client_name, assigned_to AS client_assigned_to FROM clients WHERE id = ?').get(clientId) as { client_name: string; client_assigned_to: number | null })
    values.client_id = clientId
    values.deadline_id = deadlineId

    // Who it is with: by default the person adding it (staff), or nobody.
    if (!before || has(v, 'assigneeId') || (clientId !== before.client_id && before.assignee_id !== null)) {
      const wanted = has(v, 'assigneeId') ? (v.assigneeId as number | null) : before ? before.assignee_id : actor.role === 'staff' ? actor.id : null
      values.assignee_id = wanted === null ? null : checkAssignee(db, wanted, client).id
    }

    // Status: closing records who and when; reopening clears it.
    const status: TaskStatus = has(v, 'status') ? oneOf(v.status, TASK_STATUSES, 'status', 'The status') : before ? before.status : 'open'
    values.status = status
    if (!isOpenTaskStatus(status)) {
      if (!before || isOpenTaskStatus(before.status)) {
        values.done_at = now.toISOString()
        values.done_by = actor.id
      }
    } else if (before && !isOpenTaskStatus(before.status)) {
      values.done_at = null
      values.done_by = null
    }

    let rowId: number
    if (before) {
      const changes = onlyChanged(before as unknown as Row, values)
      if (Object.keys(changes).length === 0) return toRow(before, actor, today)
      updateRow(db, 'tasks', before.id, changes, actor, now)
      rowId = before.id
      const after = taskDbRow(db, rowId) as TaskDbRow
      const named = Object.keys(changes).filter((k) => k !== 'done_at' && k !== 'done_by')
      recordChange(
        db,
        actor,
        {
          action: 'tasks.update',
          entity: 'task',
          entityId: rowId,
          clientId: after.client_id,
          summary: `Changed the task ${quoted(after.title)}${forClient(after)} (${changedWords(Object.fromEntries(named.map((k) => [k, true])), FIELD_WORDS)})`,
          before: auditable(before),
          after: auditable(after)
        },
        now
      )
      return toRow(after, actor, today)
    }
    rowId = insertRow(db, 'tasks', values, actor, now)
    const after = taskDbRow(db, rowId) as TaskDbRow
    recordChange(
      db,
      actor,
      {
        action: 'tasks.create',
        entity: 'task',
        entityId: rowId,
        clientId: after.client_id,
        summary: `Added the task ${quoted(after.title)}${forClient(after)}${after.assignee_name ? ` for ${after.assignee_name}` : ''}`,
        after: auditable(after)
      },
      now
    )
    return toRow(after, actor, today)
  })()
}

const STATUS_VERB: Record<TaskStatus, string> = { open: 'Reopened', in_progress: 'Started', done: 'Marked done', cancelled: 'Cancelled' }

function applyStatus(db: Db, actor: Actor, before: TaskDbRow, status: TaskStatus, now: Date): TaskDbRow {
  const values: Row = { status }
  if (!isOpenTaskStatus(status)) {
    if (isOpenTaskStatus(before.status)) {
      values.done_at = now.toISOString()
      values.done_by = actor.id
    }
  } else if (!isOpenTaskStatus(before.status)) {
    values.done_at = null
    values.done_by = null
  }
  updateRow(db, 'tasks', before.id, values, actor, now)
  const after = taskDbRow(db, before.id) as TaskDbRow
  const verb = status === 'open' && before.status === 'in_progress' ? 'Put back to do' : STATUS_VERB[status]
  recordChange(
    db,
    actor,
    {
      action: 'tasks.setStatus',
      entity: 'task',
      entityId: before.id,
      clientId: before.client_id,
      summary: `${verb}: the task ${quoted(before.title)}${forClient(before)}`,
      before: { status: before.status },
      after: { status }
    },
    now
  )
  return after
}

export function setTaskStatus(db: Db, actor: Actor, req: { id: number; status: TaskStatus } | undefined, now: Date): TaskRow {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The task')
  const status = oneOf(body.status, TASK_STATUSES, 'status', 'The status')
  return db.transaction((): TaskRow => {
    const before = taskFor(db, actor, id)
    if (before.status === status) return toRow(before, actor, todayInLondon(now))
    return toRow(applyStatus(db, actor, before, status, now), actor, todayInLondon(now))
  })()
}

/** Marks several tasks done at once; ones already closed are left as they are. */
export function completeTasks(db: Db, actor: Actor, req: { ids: number[] } | undefined, now: Date): { changed: number } {
  const ids = idList(record(req).ids, 'tasks')
  return db.transaction(() => {
    let changed = 0
    for (const id of ids) {
      const before = taskFor(db, actor, id)
      if (!isOpenTaskStatus(before.status)) continue
      applyStatus(db, actor, before, 'done', now)
      changed += 1
    }
    return { changed }
  })()
}

/** Gives open tasks to someone (or nobody). */
export function assignTasks(db: Db, actor: Actor, req: { ids: number[]; userId: number | null } | undefined, now: Date): { changed: number } {
  const body = record(req)
  const ids = idList(body.ids, 'tasks')
  const userId = body.userId === null || body.userId === undefined ? null : requiredId(body.userId, 'userId', 'The person')
  return db.transaction(() => {
    let changed = 0
    for (const id of ids) {
      const before = taskFor(db, actor, id)
      if (before.assignee_id === userId) continue
      const to = userId === null ? null : checkAssignee(db, userId, before.client_id !== null ? before : null, 'userId')
      updateRow(db, 'tasks', id, { assignee_id: userId }, actor, now)
      recordChange(
        db,
        actor,
        {
          action: 'tasks.assign',
          entity: 'task',
          entityId: id,
          clientId: before.client_id,
          summary: to ? `Gave the task ${quoted(before.title)}${forClient(before)} to ${to.name}` : `Left the task ${quoted(before.title)}${forClient(before)} with nobody`,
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

/** A task isn't a record the practice must keep: anyone who may see it can delete it. */
export function deleteTask(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): void {
  const id = requiredId(record(req).id, 'id', 'The task')
  db.transaction(() => {
    const before = taskFor(db, actor, id)
    db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
    recordChange(db, actor, { action: 'tasks.delete', entity: 'task', entityId: id, clientId: before.client_id, summary: `Deleted the task ${quoted(before.title)}${forClient(before)}`, before: auditable(before) }, now)
  })()
}

// ── Keeping in step with clients ────────────────────────────────────────────

/** A client was given to someone else: its open tasks that were with the previous person (or nobody) follow it. */
export function followAssignment(db: Db, clientId: number, from: number | null, to: number | null, ctx: { actor: Actor | SystemActor | null; now: Date }): number {
  const at = ctx.now.toISOString()
  const by = ctx.actor && (ctx.actor as SystemActor).kind !== 'system' ? (ctx.actor as Actor).id : null
  const moved = db
    .prepare(`UPDATE tasks SET assignee_id = ?, updated_at = ?, updated_by = ? WHERE client_id = ? AND ${OPEN_SQL.replace('t.', '')} AND (assignee_id IS NULL OR assignee_id IS ?) AND assignee_id IS NOT ?`)
    .run(to, at, by, clientId, from, to).changes
  if (moved > 0) {
    const name = to === null ? null : ((db.prepare('SELECT name FROM users WHERE id = ?').get(to) as { name: string } | undefined)?.name ?? null)
    recordChange(
      db,
      ctx.actor,
      {
        action: 'tasks.followAssignment',
        entity: 'client',
        entityId: clientId,
        clientId,
        summary: `${moved === 1 ? '1 open task' : `${moved} open tasks`} went with the client to ${name ?? 'nobody'}`,
        before: { assignee_id: from },
        after: { assignee_id: to, moved }
      },
      ctx.now
    )
  }
  return moved
}

/** Whether the person can give tasks to anyone (managers and partners) or only within their clients. */
export const canAssignFreely = (actor: Actor): boolean => roleAtLeast(actor.role, 'manager')
