/**
 * Each person's notifications: their own, and those sent to an audience they
 * belong to (everyone; managers and partners; partners). Listing, counting,
 * marking read, done and open again, and the settings that say what each
 * person is told and how. Raising them is the scheduler's job
 * (src/main/services/scheduler.ts) and the other domains' (core notify()).
 *
 * Working through one's own list changes no practice record, so none of it
 * is audited and all of it works while the app is read-only.
 *
 * A notice about a client stays on a member of staff's bell only while they
 * may see the client (it is assigned to them), or while it is about a task
 * still given to them: once the client is given to someone else, the
 * others are marked done as replaced (retireMovedNotices(), called by the
 * insights domain's client listener) and can't be reopened (GAP-SC-09,
 * P1.47c). Managers and partners see every client, so theirs stay.
 */
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_GROUPS,
  type AppNotification,
  type NotificationCounts,
  type NotificationGroup,
  type NotificationSettings
} from '@shared/contracts/insights'
import { notificationGroup } from '@shared/domain/notifications'
import { ROLES, roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import type { NotificationAudience } from '../../access/notify'
import { requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { UserFacingError } from '../../ipc/errors'
import { optionalBoolean, optionalInteger, record } from '../../ipc/input'

export const SETTINGS_GROUP = 'notifications'
const PRACTICE_KEY = 'practice'
const personalKey = (userId: number): string => `user:${userId}`

/** The audiences a person belongs to. */
export function audiencesOf(actor: Pick<Actor, 'role'>): NotificationAudience[] {
  const out: NotificationAudience[] = ['everyone']
  if (roleAtLeast(actor.role, 'manager')) out.push('managers')
  if (roleAtLeast(actor.role, 'partner')) out.push('partners')
  return out
}

/** The condition that picks a person's notifications (their own and their audiences'), with the alias `n`. */
export function mineSql(actor: Actor): { sql: string; params: unknown[] } {
  const audiences = audiencesOf(actor)
  return { sql: `(n.recipient_id = ? OR n.audience IN (${audiences.map(() => '?').join(', ')}))`, params: [actor.id, ...audiences] }
}

interface Row {
  id: number
  kind: string
  severity: AppNotification['severity']
  title: string
  body: string | null
  client_id: number | null
  client_name: string | null
  client_code: string | null
  route: string | null
  route_params: string | null
  audience: NotificationAudience | null
  created_at: string
  read_at: string | null
  done_at: string | null
  done_reason: AppNotification['doneReason']
}

const SELECT = `SELECT n.id, n.kind, n.severity, n.title, n.body, n.client_id, c.name AS client_name, c.code AS client_code, n.route, n.route_params,
    n.audience, n.created_at, n.read_at, n.done_at, n.done_reason
  FROM notifications n LEFT JOIN clients c ON c.id = n.client_id`

function parseParams(json: string | null): Record<string, string | number> | null {
  if (!json) return null
  try {
    const v = JSON.parse(json) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null
    const out: Record<string, string | number> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === 'string' || typeof x === 'number') out[k] = x
    return out
  } catch {
    return null
  }
}

export function toNotification(r: Row): AppNotification {
  return {
    id: r.id,
    kind: r.kind,
    group: notificationGroup(r.kind),
    severity: r.severity,
    title: r.title,
    body: r.body,
    client: r.client_id !== null && r.client_name !== null ? { id: r.client_id, name: r.client_name, code: r.client_code ?? '' } : null,
    route: r.route,
    routeParams: parseParams(r.route_params),
    audience: r.audience,
    createdAt: r.created_at,
    readAt: r.read_at,
    doneAt: r.done_at,
    doneReason: r.done_reason
  }
}

const KINDS_IN_GROUP: Record<NotificationGroup, string> = {
  deadlines: "n.kind LIKE 'deadlines.%'",
  tasks: "n.kind LIKE 'tasks.%'",
  followUps: "n.kind LIKE 'comms.%'",
  aml: "n.kind LIKE 'aml.%'",
  practice: "(n.kind LIKE 'backup.%' OR n.kind LIKE 'licence.%' OR n.kind LIKE 'system.%')",
  people: "n.kind LIKE 'people.%'",
  other: "NOT (n.kind LIKE 'deadlines.%' OR n.kind LIKE 'tasks.%' OR n.kind LIKE 'comms.%' OR n.kind LIKE 'aml.%' OR n.kind LIKE 'backup.%' OR n.kind LIKE 'licence.%' OR n.kind LIKE 'system.%' OR n.kind LIKE 'people.%')"
}

function readQuery(q: unknown): { view: 'open' | 'done'; group: NotificationGroup | null; limit: number } {
  const r = q && typeof q === 'object' ? (q as Record<string, unknown>) : {}
  const view = r.view ?? 'open'
  if (view !== 'open' && view !== 'done') throw new UserFacingError('invalid', 'Choose open or done notifications.', 'view')
  const group = r.group ?? null
  if (group !== null && !(NOTIFICATION_GROUPS as readonly unknown[]).includes(group)) throw new UserFacingError('invalid', 'Choose a kind of notification from the list.', 'group')
  const limit = r.limit ?? 200
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 500) throw new UserFacingError('invalid', 'Show 1 to 500 notifications.', 'limit')
  return { view, group: group as NotificationGroup | null, limit }
}

/** This person's notifications: open ones (urgent first, then newest), or done ones (most recently done first). */
export function listNotifications(db: Db, actor: Actor, query: unknown): AppNotification[] {
  const q = readQuery(query)
  const mine = mineSql(actor)
  const parts = [mine.sql, `n.done_at IS ${q.view === 'open' ? 'NULL' : 'NOT NULL'}`]
  if (q.group) parts.push(KINDS_IN_GROUP[q.group])
  const order = q.view === 'open' ? "ORDER BY (n.severity = 'danger') DESC, n.created_at DESC, n.id DESC" : 'ORDER BY n.done_at DESC, n.id DESC'
  return (db.prepare(`${SELECT} WHERE ${parts.join(' AND ')} ${order} LIMIT ?`).all(...mine.params, q.limit) as Row[]).map(toNotification)
}

export function getNotification(db: Db, actor: Actor, id: number): AppNotification {
  const mine = mineSql(actor)
  const row = db.prepare(`${SELECT} WHERE n.id = ? AND ${mine.sql}`).get(id, ...mine.params) as Row | undefined
  if (!row) throw new UserFacingError('not_found', 'That notification isn’t on your list.')
  return toNotification(row)
}

export function notificationCounts(db: Db, actor: Actor): NotificationCounts {
  const mine = mineSql(actor)
  const r = db
    .prepare(
      `SELECT count(*) AS open, coalesce(sum(n.read_at IS NULL), 0) AS unread, coalesce(sum(n.severity = 'danger'), 0) AS urgent
       FROM notifications n WHERE ${mine.sql} AND n.done_at IS NULL`
    )
    .get(...mine.params) as NotificationCounts
  return { open: r.open, unread: r.unread, urgent: r.urgent }
}

/** Every open notification of the person counts as seen on the bell. */
export function markRead(db: Db, actor: Actor, now: Date): NotificationCounts {
  const mine = mineSql(actor)
  const at = now.toISOString()
  db.prepare(`UPDATE notifications SET read_at = ?, updated_at = ? WHERE id IN (SELECT n.id FROM notifications n WHERE ${mine.sql} AND n.done_at IS NULL AND n.read_at IS NULL)`).run(at, at, ...mine.params)
  return notificationCounts(db, actor)
}

/** Marks the person's notifications done (dismissed): some by id, or every open one. Someone else's are never touched. */
export function markDone(db: Db, actor: Actor, req: unknown, now: Date): number {
  const ids = record(req).ids
  const mine = mineSql(actor)
  const at = now.toISOString()
  if (ids === 'all') {
    return db
      .prepare(`UPDATE notifications SET done_at = ?, done_reason = 'dismissed', read_at = coalesce(read_at, ?), updated_at = ? WHERE id IN (SELECT n.id FROM notifications n WHERE ${mine.sql} AND n.done_at IS NULL)`)
      .run(at, at, at, ...mine.params).changes
  }
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || ids.some((i) => typeof i !== 'number' || !Number.isInteger(i) || i < 1)) {
    throw new UserFacingError('invalid', 'Choose the notifications to mark done.', 'ids')
  }
  const done = db.prepare(`UPDATE notifications SET done_at = ?, done_reason = 'dismissed', read_at = coalesce(read_at, ?), updated_at = ? WHERE id = ? AND done_at IS NULL AND id IN (SELECT n.id FROM notifications n WHERE ${mine.sql})`)
  return db.transaction(() => (ids as number[]).reduce((n, id) => n + done.run(at, at, at, id, ...mine.params).changes, 0))()
}

/** Roles that see only the clients assigned to them (access/policy seesAllClients()). */
const SCOPED_ROLES = ROLES.filter((r) => !roleAtLeast(r, 'manager'))

/** A notice about a task (alias `n`) given to `who` (an SQL expression), as the work domain keys it (`task:<id>`). */
const taskGivenTo = (who: string): string => `(n.kind LIKE 'tasks.%' AND EXISTS (SELECT 1 FROM tasks t WHERE n.subject_key = 'task:' || t.id AND t.assignee_id = ${who}))`

/** The condition (alias `n`) that a notice is about nothing the person may no longer see: no client, a client they may see, or a task given to them. */
function stillTheirsSql(actor: Actor): { sql: string; params: unknown[] } {
  if (roleAtLeast(actor.role, 'manager')) return { sql: '1 = 1', params: [] }
  return { sql: `(n.client_id IS NULL OR EXISTS (SELECT 1 FROM clients c WHERE c.id = n.client_id AND c.assigned_to = ?) OR ${taskGivenTo('?')})`, params: [actor.id, actor.id] }
}

/**
 * Once a client has been given to someone else (from `from`), marks done as
 * replaced (`expired`) every open notice about it addressed to a member of
 * staff it isn't assigned to, except one about a task still given to them.
 * An open task that was with `from` follows the client (work's
 * followAssignment()), so its notice goes too, whichever listener runs
 * first. The next checks tell the person now looking after the client.
 * Returns how many were marked done.
 */
export function retireMovedNotices(db: Db, clientId: number, from: number | null, now: Date): number {
  const at = now.toISOString()
  const keptTask = `(${taskGivenTo('n.recipient_id')} AND NOT (n.recipient_id IS ? AND EXISTS (SELECT 1 FROM tasks t WHERE n.subject_key = 'task:' || t.id AND t.status IN ('open', 'in_progress'))))`
  return db
    .prepare(
      `UPDATE notifications SET done_at = ?, done_reason = 'expired', updated_at = ? WHERE id IN (
         SELECT n.id FROM notifications n JOIN users u ON u.id = n.recipient_id JOIN clients c ON c.id = n.client_id
         WHERE n.client_id = ? AND n.done_at IS NULL AND u.role IN (${SCOPED_ROLES.map(() => '?').join(', ')})
           AND c.assigned_to IS NOT n.recipient_id AND NOT ${keptTask})`
    )
    .run(at, at, clientId, ...SCOPED_ROLES, from).changes
}

/** Puts a done notification back on the person's open list, unless it is about a client they may no longer see (P1.47c). */
export function reopenNotification(db: Db, actor: Actor, req: unknown, now: Date): AppNotification {
  const id = record(req).id
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) throw new UserFacingError('invalid', 'That isn’t a notification.', 'id')
  const mine = mineSql(actor)
  const theirs = stillTheirsSql(actor)
  const r = db
    .prepare(`UPDATE notifications SET done_at = NULL, done_reason = NULL, read_at = ?, updated_at = ? WHERE id = ? AND done_at IS NOT NULL AND id IN (SELECT n.id FROM notifications n WHERE ${mine.sql} AND ${theirs.sql})`)
    .run(now.toISOString(), now.toISOString(), id, ...mine.params, ...theirs.params)
  if (!r.changes) throw new UserFacingError('not_found', 'That notification isn’t on your done list.')
  return getNotification(db, actor, id)
}

// ── Settings ────────────────────────────────────────────────────────────────

/** A whole number of days from 0 to 3650, else the default. */
export function deadlineWindow(days: unknown): number {
  const n = typeof days === 'number' ? days : typeof days === 'string' && /^\s*\d+\s*$/.test(days) ? Number(days) : Number.NaN
  return Number.isInteger(n) && n >= 0 && n <= 3650 ? n : DEFAULT_NOTIFICATION_SETTINGS.practice.deadlineDays
}

function summariseAbove(n: unknown): number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 100 ? n : DEFAULT_NOTIFICATION_SETTINGS.practice.summariseAbove
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

export function practiceSettings(db: Db): NotificationSettings['practice'] {
  const raw = (getSetting<Record<string, unknown>>(db, SETTINGS_GROUP, PRACTICE_KEY) ?? {}) as Record<string, unknown>
  const d = DEFAULT_NOTIFICATION_SETTINGS.practice
  return { deadlineDays: deadlineWindow(raw.deadlineDays), summariseAbove: summariseAbove(raw.summariseAbove), desktop: bool(raw.desktop, d.desktop) }
}

export function personalSettings(db: Db, userId: number): NotificationSettings['personal'] {
  const raw = (getSetting<Record<string, unknown>>(db, SETTINGS_GROUP, personalKey(userId)) ?? {}) as Record<string, unknown>
  const d = DEFAULT_NOTIFICATION_SETTINGS.personal
  return { toasts: bool(raw.toasts, d.toasts), desktop: bool(raw.desktop, d.desktop), deadlines: bool(raw.deadlines, d.deadlines), tasks: bool(raw.tasks, d.tasks) }
}

export function notificationSettings(db: Db, actor: Actor): NotificationSettings {
  return { practice: practiceSettings(db), personal: personalSettings(db, actor.id), canChangePractice: roleAtLeast(actor.role, 'manager') }
}

export function saveNotificationSettings(db: Db, actor: Actor, req: unknown, now: Date): NotificationSettings {
  const r = record(req)
  const practice = r.practice === undefined ? null : record(r.practice)
  const personal = r.personal === undefined ? null : record(r.personal)
  if (!practice && !personal) throw new UserFacingError('invalid', 'Nothing to change.')
  db.transaction(() => {
    if (practice) {
      requireRole(actor, 'manager', 'change the practice’s notification settings')
      const before = practiceSettings(db)
      const days = optionalInteger(practice.deadlineDays, 'deadlineDays', 'Days ahead', { min: 0, max: 3650 })
      const above = optionalInteger(practice.summariseAbove, 'summariseAbove', 'The summary threshold', { min: 1, max: 100 })
      const desktop = optionalBoolean(practice.desktop, 'desktop', 'Desktop notifications')
      const after = { deadlineDays: days ?? before.deadlineDays, summariseAbove: above ?? before.summariseAbove, desktop: desktop ?? before.desktop }
      setSetting(db, SETTINGS_GROUP, PRACTICE_KEY, after, actor.id)
      recordChange(db, actor, { action: 'notifications.saveSettings', entity: 'settings', entityId: `${SETTINGS_GROUP}.${PRACTICE_KEY}`, summary: 'Changed the practice’s notification settings', before, after }, now)
    }
    if (personal) {
      const before = personalSettings(db, actor.id)
      const after = {
        toasts: optionalBoolean(personal.toasts, 'toasts', 'Toasts') ?? before.toasts,
        desktop: optionalBoolean(personal.desktop, 'desktop', 'Desktop notifications') ?? before.desktop,
        deadlines: optionalBoolean(personal.deadlines, 'deadlines', 'Deadline notifications') ?? before.deadlines,
        tasks: optionalBoolean(personal.tasks, 'tasks', 'Task notifications') ?? before.tasks
      }
      setSetting(db, SETTINGS_GROUP, personalKey(actor.id), after, actor.id)
      recordChange(db, actor, { action: 'notifications.saveSettings', entity: 'settings', entityId: `${SETTINGS_GROUP}.${personalKey(actor.id)}`, summary: 'Changed their own notification settings', before, after }, now)
    }
  })()
  return notificationSettings(db, actor)
}
