/**
 * The notification scheduler: what each person is told about deadlines and
 * tasks, once each, and the list kept tidy. Plain functions over the
 * database; the timer, the push to the window and desktop notifications
 * are in ./notifier.ts.
 *
 *   deadlines   the person on the deadline, else the client's person; once
 *               when it comes within the alert window (30 days unless
 *               changed), once when it becomes overdue (the overdue notice
 *               replaces the first). A deadline with nobody, or whose person
 *               doesn't sign in (not set up yet, or access turned off), goes
 *               to partners and managers, so none goes unannounced.
 *               The list is the open-deadline list Home and Deadlines show.
 *   tasks       whoever the task is assigned to, on the due date; one missed
 *               by up to 30 days is still announced. Unassigned tasks, and
 *               those of someone who doesn't sign in, go to partners and
 *               managers. Done and cancelled tasks never.
 *
 * Each thing is announced to a person once (notification_seen). More new
 * notices of a kind than the practice's threshold at once — the first day,
 * or after an import — come as one summary instead. A notice stays until
 * its person marks it done, or the app does when what it was about is dealt
 * with (filed, not needed, moved, completed) — never merely because time
 * passed or a setting changed. Other domains raise their own (follow-ups,
 * AML reviews, backups, the licence, people joining) with core notify().
 *
 * Housekeeping rides on the same run: done notices after 90 days, what was
 * announced after 400, and, once a London day, the HMRC API log's rows
 * older than its 24 months (OD-44, pruneApiLog).
 */
import type { DeadlineRow } from '@shared/contracts/compliance'
import { INSIGHTS_KINDS, type AppNotification, type NotificationSettings } from '@shared/contracts/insights'
import type { TaskRow } from '@shared/contracts/work'
import { formatCivilDate, todayInLondon } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { notify, type NotificationAudience, type NotificationSeverity } from '../access/notify'
import type { Db } from '../db/connection'
import { pruneApiLog } from '../integrations/hmrc/api-log'
import { deadlineSubjectKey, openDeadlines } from '../records/compliance'
import { personalSettings, practiceSettings, toNotification } from '../records/insights/notifications'
import { openTasks, taskSubjectKey } from '../records/work'

/** Reads every open deadline and task, whoever they belong to (a partner's view, no one's own). */
export const SCAN_ACTOR: Actor = Object.freeze({ id: 0, username: 'aeterna', name: 'AETERNA CRM', role: 'partner' })

/** How far back a missed task is still announced. Older ones stay on the list until done, but aren't announced. */
export const ANNOUNCE_MISSED_DAYS = 30
/** Done notifications are kept this long under Done. */
export const KEEP_DONE_DAYS = 90
/** What was announced is remembered this long. */
export const KEEP_SEEN_DAYS = 400

type Target = { recipientId: number } | { audience: NotificationAudience }

const targetKey = (t: Target): string => ('recipientId' in t ? `user:${t.recipientId}` : `audience:${t.audience}`)

interface Draft {
  family: 'deadlines' | 'tasks'
  seenKey: string
  kind: string
  severity: NotificationSeverity
  title: string
  body: string
  subjectKey: string
  clientId: number | null
  route: string
  routeParams: Record<string, string | number>
  overdue: boolean
}

export interface RaisedNotification extends AppNotification {
  recipientId: number | null
}

export interface RefreshOutcome {
  /** Raised just now, newest first. */
  created: RaisedNotification[]
  /** Marked done by the app because what they were about was dealt with. */
  resolved: number
}

export interface RefreshOptions {
  practice?: NotificationSettings['practice']
}

const many = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)
const daysText = (n: number): string => many(n, 'day', 'days')
const clip = (s: string, max = 80): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)

/** The person who should hear about something: its own person when they sign in, else partners and managers. */
export function targetFor(ownerId: number | null, active: ReadonlySet<number>): Target {
  return ownerId !== null && active.has(ownerId) ? { recipientId: ownerId } : { audience: 'managers' }
}

export function deadlineDraft(d: DeadlineRow): Draft {
  const overdue = d.daysLeft < 0
  const when = d.daysLeft === 0 ? 'today' : d.daysLeft === 1 ? 'tomorrow' : `in ${daysText(d.daysLeft)}`
  return {
    family: 'deadlines',
    seenKey: `deadline:${d.id}:${d.dueDate}:${overdue ? 'overdue' : 'soon'}`,
    kind: overdue ? INSIGHTS_KINDS.deadlineOverdue : INSIGHTS_KINDS.deadlineDue,
    severity: overdue ? 'danger' : d.daysLeft <= 7 ? 'warning' : 'info',
    title: overdue ? `${d.kindLabel} overdue: ${d.client.name}` : `${d.kindLabel} due ${when}: ${d.client.name}`,
    body: overdue
      ? `${d.period}. It was due on ${formatCivilDate(d.dueDate, 'long')}, ${daysText(-d.daysLeft)} ago.`
      : `${d.period}. It is due on ${formatCivilDate(d.dueDate, 'long')}${d.assignee ? `, with ${d.assignee.name}` : ''}.`,
    subjectKey: deadlineSubjectKey(d.id),
    clientId: d.client.id,
    route: 'clientFile',
    routeParams: { clientId: d.client.id, tab: 'deadlines' },
    overdue
  }
}

export function taskDraft(t: TaskRow & { dueDate: string; daysLeft: number }): Draft {
  const overdue = t.daysLeft < 0
  const forWhom = t.client ? `For ${t.client.name}. ` : ''
  return {
    family: 'tasks',
    seenKey: `task:${t.id}:${t.dueDate}:${overdue ? 'overdue' : 'due'}`,
    kind: overdue ? INSIGHTS_KINDS.taskOverdue : INSIGHTS_KINDS.taskDue,
    severity: overdue ? 'danger' : 'warning',
    title: overdue ? `Task overdue: ${clip(t.title)}` : `Task due today: ${clip(t.title)}`,
    body: overdue ? `${forWhom}It was due on ${formatCivilDate(t.dueDate, 'long')}, ${daysText(-t.daysLeft)} ago.` : `${forWhom}It is due today.`,
    subjectKey: taskSubjectKey(t.id),
    clientId: t.client?.id ?? null,
    route: 'tasks',
    routeParams: { task: t.id },
    overdue
  }
}

/** One notice for many new deadlines or tasks at once. */
function summaryOf(family: Draft['family'], drafts: readonly Draft[], target: Target, deadlineDays: number, today: string): Omit<Draft, 'subjectKey' | 'seenKey'> & { dedupeKey: string } {
  const overdue = drafts.filter((d) => d.overdue).length
  const rest = drafts.length - overdue
  const who = targetKey(target)
  if (family === 'deadlines') {
    const parts = [overdue ? `${overdue} overdue` : '', rest ? `${rest} due within ${daysText(deadlineDays)}` : ''].filter(Boolean)
    const due = overdue ? 'overdue' : deadlineDays <= 7 ? 'week' : deadlineDays <= 30 ? 'month' : 'quarter'
    return {
      family,
      kind: INSIGHTS_KINDS.deadlineSummary,
      severity: overdue ? 'danger' : 'warning',
      title: `${drafts.length} deadlines need attention`,
      body: `${parts.join(' and ')}. Compliance → Deadlines lists them.`,
      clientId: null,
      route: 'deadlines',
      routeParams: 'recipientId' in target ? { due, assignee: 'me' } : { due, assignee: 'unassigned' },
      overdue: overdue > 0,
      dedupeKey: `${INSIGHTS_KINDS.deadlineSummary}:${today}:${drafts.length}:${who}`
    }
  }
  const parts = [overdue ? `${overdue} overdue` : '', rest ? `${rest} due today` : ''].filter(Boolean)
  return {
    family,
    kind: INSIGHTS_KINDS.taskSummary,
    severity: overdue ? 'danger' : 'warning',
    title: `${drafts.length} tasks need attention`,
    body: `${parts.join(' and ')}. Your day → Tasks lists them.`,
    clientId: null,
    route: 'tasks',
    routeParams: 'recipientId' in target ? { assignee: 'me' } : { assignee: 'unassigned' },
    overdue: overdue > 0,
    dedupeKey: `${INSIGHTS_KINDS.taskSummary}:${today}:${drafts.length}:${who}`
  }
}

interface Scan {
  today: string
  active: Set<number>
  deadlines: DeadlineRow[]
  tasks: TaskRow[]
  /** Drafts by target key, with the target. */
  drafts: Map<string, { target: Target; drafts: Draft[] }>
}

function scan(db: Db, now: Date, practice: NotificationSettings['practice']): Scan {
  const today = todayInLondon(now)
  const active = new Set((db.prepare('SELECT id FROM users WHERE active = 1').all() as Array<{ id: number }>).map((u) => u.id))
  const clientOwner = new Map((db.prepare('SELECT id, assigned_to FROM clients').all() as Array<{ id: number; assigned_to: number | null }>).map((c) => [c.id, c.assigned_to]))
  const personal = new Map<number, NotificationSettings['personal']>()
  const settingsFor = (id: number): NotificationSettings['personal'] => {
    let s = personal.get(id)
    if (!s) {
      s = personalSettings(db, id)
      personal.set(id, s)
    }
    return s
  }
  const drafts: Scan['drafts'] = new Map()
  const add = (target: Target, draft: Draft): void => {
    if ('recipientId' in target) {
      const s = settingsFor(target.recipientId)
      if (draft.family === 'deadlines' ? !s.deadlines : !s.tasks) return
    }
    const key = targetKey(target)
    const entry = drafts.get(key) ?? { target, drafts: [] }
    entry.drafts.push(draft)
    drafts.set(key, entry)
  }

  const deadlines = openDeadlines(db, SCAN_ACTOR, { includeOverdue: true, now })
  for (const d of deadlines) {
    if (d.daysLeft > practice.deadlineDays) continue
    add(targetFor(d.assignee?.id ?? clientOwner.get(d.client.id) ?? null, active), deadlineDraft(d))
  }

  const tasks = openTasks(db, SCAN_ACTOR, { now })
  for (const t of tasks) {
    if (t.dueDate === null || t.daysLeft === null || t.daysLeft > 0 || t.daysLeft < -ANNOUNCE_MISSED_DAYS) continue
    add(targetFor(t.assignee?.id ?? null, active), taskDraft({ ...t, dueDate: t.dueDate, daysLeft: t.daysLeft }))
  }
  return { today, active, deadlines, tasks, drafts }
}

/** The London day each database's HMRC API log was last pruned; once a day is enough. */
const apiLogPrunedOn = new WeakMap<Db, string>()

const SELECT = `SELECT n.id, n.kind, n.severity, n.title, n.body, n.client_id, c.name AS client_name, c.code AS client_code, n.route, n.route_params,
    n.audience, n.recipient_id, n.created_at, n.read_at, n.done_at, n.done_reason
  FROM notifications n LEFT JOIN clients c ON c.id = n.client_id`

/**
 * Brings everyone's notifications up to date: new ones raised (each thing
 * once per person), and open ones about things since dealt with marked done
 * by the app. Safe to run as often as wanted.
 */
export function refreshNotifications(db: Db, now: Date, options: RefreshOptions = {}): RefreshOutcome {
  const practice = options.practice ?? practiceSettings(db)
  const s = scan(db, now, practice)
  const at = now.toISOString()

  const pruneLog = apiLogPrunedOn.get(db) !== s.today

  const outcome = db.transaction((): RefreshOutcome => {
    const seen = db.prepare('INSERT OR IGNORE INTO notification_seen (recipient, seen_key, seen_at) VALUES (?, ?, ?)')
    // A newer notice about the same thing to the same person (a deadline now overdue, a due date moved) replaces the open one.
    const supersede = db.prepare(
      `UPDATE notifications SET done_at = ?, done_reason = 'expired', updated_at = ?
       WHERE subject_key = ? AND done_at IS NULL AND (kind LIKE 'deadlines.%' OR kind LIKE 'tasks.%')
         AND coalesce(recipient_id, -1) = ? AND coalesce(audience, '') = ?`
    )
    const ids: number[] = []
    for (const { target, drafts } of s.drafts.values()) {
      const who = targetKey(target)
      const fresh = drafts.filter((d) => seen.run(who, d.seenKey, at).changes > 0)
      for (const family of ['deadlines', 'tasks'] as const) {
        const group = fresh.filter((d) => d.family === family)
        if (group.length === 0) continue
        if (group.length > practice.summariseAbove) {
          const sum = summaryOf(family, group, target, practice.deadlineDays, s.today)
          ids.push(notify(db, { ...target, kind: sum.kind, severity: sum.severity, title: sum.title, body: sum.body, dedupeKey: sum.dedupeKey, route: sum.route, routeParams: sum.routeParams }, now))
          continue
        }
        for (const d of group) {
          supersede.run(at, at, d.subjectKey, 'recipientId' in target ? target.recipientId : -1, 'audience' in target ? target.audience : '')
          ids.push(
            notify(
              db,
              {
                ...target,
                kind: d.kind,
                severity: d.severity,
                title: d.title,
                body: d.body,
                subjectKey: d.subjectKey,
                dedupeKey: `${d.kind}:${d.subjectKey}:${who}`,
                clientId: d.clientId,
                route: d.route,
                routeParams: d.routeParams
              },
              now
            )
          )
        }
      }
    }

    // Open notices about deadlines and tasks no longer open (filed, not needed, moved on, done, cancelled, a client no longer a client).
    const liveDeadlines = new Set(s.deadlines.map((d) => deadlineSubjectKey(d.id)))
    const liveTasks = new Set(s.tasks.map((t) => taskSubjectKey(t.id)))
    const open = db
      .prepare("SELECT id, subject_key FROM notifications WHERE done_at IS NULL AND subject_key IS NOT NULL AND (kind LIKE 'deadlines.%' OR kind LIKE 'tasks.%')")
      .all() as Array<{ id: number; subject_key: string }>
    const done = db.prepare("UPDATE notifications SET done_at = ?, done_reason = 'dealt_with', updated_at = ? WHERE id = ? AND done_at IS NULL")
    let resolved = 0
    for (const o of open) {
      const live = o.subject_key.startsWith('deadline:') ? liveDeadlines.has(o.subject_key) : o.subject_key.startsWith('task:') ? liveTasks.has(o.subject_key) : true
      if (!live) resolved += done.run(at, at, o.id).changes
    }

    // Housekeeping: done notices after 90 days, what was announced after 400.
    const doneBefore = new Date(now.getTime() - KEEP_DONE_DAYS * 86_400_000).toISOString()
    const seenBefore = new Date(now.getTime() - KEEP_SEEN_DAYS * 86_400_000).toISOString()
    db.prepare('DELETE FROM notifications WHERE done_at IS NOT NULL AND done_at < ?').run(doneBefore)
    db.prepare('DELETE FROM notification_seen WHERE seen_at < ?').run(seenBefore)
    // The HMRC API log keeps 24 months (OD-44); its rows are pruned by age once a day.
    if (pruneLog) pruneApiLog(db, now)

    const unique = [...new Set(ids)]
    const created = unique.length
      ? (db.prepare(`${SELECT} WHERE n.id IN (${unique.map(() => '?').join(', ')}) AND n.done_at IS NULL ORDER BY n.id DESC`).all(...unique) as Array<Parameters<typeof toNotification>[0] & { recipient_id: number | null }>).map((r) => ({
          ...toNotification(r),
          recipientId: r.recipient_id
        }))
      : []
    return { created, resolved }
  })()
  if (pruneLog) apiLogPrunedOn.set(db, s.today)
  return outcome
}

/** Whether a raised notification is for this person: theirs, or an audience they belong to. */
export function isFor(n: RaisedNotification, actor: Actor, audiences: readonly NotificationAudience[]): boolean {
  if (n.recipientId !== null) return n.recipientId === actor.id
  return n.audience !== null && audiences.includes(n.audience)
}
