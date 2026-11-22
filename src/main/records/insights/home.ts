/**
 * Home's figures and lists, every one from the domain that owns it so it
 * agrees with the screen it links to: the open-deadline list (compliance),
 * the receivables rule and the task list (work), the AML and data-issue
 * summaries (aml), the onboarding gaps (compliance), follow-ups (comms),
 * the licence, backups and this PC's health. Staff see their own clients'
 * figures; partners and managers the whole practice.
 */
import type { HomeSummary, MonthBucket, PriorityItem } from '@shared/contracts/insights'
import { MONTHS_SHORT, parseCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { currentClientSql, noLongerClientSql } from '@shared/domain/client-status'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { clientScopeSql } from '../../access/policy'
import type { Db } from '../../db/connection'
import { amlSummary, issueSummary } from '../aml'
import { commsSummary } from '../comms/communications'
import { deadlineSummary, openDeadlines } from '../compliance'
import { gapsWorklist } from '../compliance/onboarding'
import { openTasks, receivablesSummary, taskSummary } from '../work'
import { recentActivity, type HealthDeps } from './activity'
import { notificationCounts } from './notifications'

export const PRIORITY_DAYS = 7
export const MAX_PRIORITIES = 12
/** Slots of Home's priorities kept for what falls due today or in the next 7 days, however much is overdue (C6.16, 07 §24 item 13). */
export const NEXT_WEEK_SLOTS = 6
export const MAX_MY_TASKS = 8
export const MONTHS_AHEAD = 12

/** The next twelve months from today's, as 'YYYY-MM' with a short label. */
export function monthsFrom(today: CivilDate, count = MONTHS_AHEAD): Array<{ month: string; label: string }> {
  const { year, month } = parseCivilDate(today) ?? { year: 1970, month: 1 }
  const out: Array<{ month: string; label: string }> = []
  for (let i = 0; i < count; i++) {
    const index = year * 12 + (month - 1) + i
    const y = Math.floor(index / 12)
    const m = (index % 12) + 1
    out.push({ month: `${y}-${String(m).padStart(2, '0')}`, label: y === year ? MONTHS_SHORT[m - 1] : `${MONTHS_SHORT[m - 1]} ${y}` })
  }
  return out
}

/** Open deadlines by month: overdue ones count against this month, whatever month they were due in. */
export function deadlinesByMonth(rows: ReadonlyArray<{ dueDate: CivilDate; daysLeft: number; assignee: { id: number } | null }>, today: CivilDate, actorId: number): MonthBucket[] {
  const months = monthsFrom(today)
  const buckets = new Map(months.map((m) => [m.month, { ...m, overdue: 0, due: 0, mine: 0 }]))
  const thisMonth = months[0].month
  for (const r of rows) {
    const key = r.daysLeft < 0 ? thisMonth : r.dueDate.slice(0, 7)
    const b = buckets.get(key)
    if (!b) continue
    if (r.daysLeft < 0) b.overdue += 1
    else b.due += 1
    if (r.assignee?.id === actorId) b.mine += 1
  }
  return [...buckets.values()]
}

/**
 * The first MAX_PRIORITIES of `sorted`, in its order, with up to
 * NEXT_WEEK_SLOTS of them kept for items due today or later, so a backlog of
 * overdue rows never pushes the coming week off Home. Historic rows never
 * reach here: openDeadlines() leaves them out (P5.10).
 */
export function keepNextWeekSlots<T extends { daysLeft: number }>(sorted: readonly T[], max = MAX_PRIORITIES, kept = NEXT_WEEK_SLOTS): T[] {
  const upcoming = sorted.filter((x) => x.daysLeft >= 0)
  const overdue = sorted.filter((x) => x.daysLeft < 0)
  const takenOverdue = overdue.slice(0, max - Math.min(upcoming.length, kept, max))
  const chosen = new Set<T>([...takenOverdue, ...upcoming.slice(0, max - takenOverdue.length)])
  return sorted.filter((x) => chosen.has(x))
}

export function homeSummary(db: Db, actor: Actor, now: Date, facts: HealthDeps): HomeSummary {
  const today = todayInLondon(now)
  const scope = clientScopeSql(actor, 'c')
  const count = (where: string, params: unknown[] = []): number => (db.prepare(`SELECT count(*) AS n FROM clients c WHERE ${where}`).get(...params) as { n: number }).n
  const total = count('1 = 1')
  const live = count(`${scope.sql} AND ${currentClientSql('c')}`, scope.params)
  const noLonger = count(`${scope.sql} AND ${noLongerClientSql('c')}`, scope.params)
  const mine = count(`c.assigned_to = ? AND ${currentClientSql('c')}`, [actor.id])

  const deadlines = deadlineSummary(db, actor, now)
  const tasks = taskSummary(db, actor, now)
  const money = receivablesSummary(db, actor, now)
  const aml = amlSummary(db, actor, now)
  const issues = issueSummary(db, actor, now)
  const comms = commsSummary(db, actor, now)
  const gaps = gapsWorklist(db, actor)
  const engagementGaps = gaps.requirements.find((r) => r.key === 'engagement_letter')?.clients ?? 0

  const allOpen = openDeadlines(db, actor, { includeOverdue: true, now })
  const soonDeadlines = allOpen.filter((d) => d.daysLeft <= PRIORITY_DAYS)
  const soonTasks = openTasks(db, actor, { withinDays: PRIORITY_DAYS, includeOverdue: true, now })
  const candidates: PriorityItem[] = [
    ...soonDeadlines.map(
      (d): PriorityItem => ({
        key: `deadline:${d.id}`,
        kind: 'deadline',
        id: d.id,
        title: d.kindLabel,
        detail: d.period,
        client: { id: d.client.id, name: d.client.name, code: d.client.code },
        dueDate: d.dueDate,
        daysLeft: d.daysLeft,
        mine: d.assignee?.id === actor.id,
        assignee: d.assignee,
        route: 'clientFile',
        routeParams: { clientId: d.client.id, tab: 'deadlines' }
      })
    ),
    ...soonTasks
      .filter((t): t is typeof t & { dueDate: CivilDate; daysLeft: number } => t.dueDate !== null && t.daysLeft !== null)
      .map(
        (t): PriorityItem => ({
          key: `task:${t.id}`,
          kind: 'task',
          id: t.id,
          title: t.title,
          detail: t.notes ? t.notes.replace(/\s+/g, ' ').trim().slice(0, 120) : null,
          client: t.client ? { id: t.client.id, name: t.client.name, code: t.client.code } : null,
          dueDate: t.dueDate,
          daysLeft: t.daysLeft,
          mine: t.assignee?.id === actor.id,
          assignee: t.assignee,
          route: 'tasks',
          routeParams: { task: t.id }
        })
      )
  ]
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.daysLeft - b.daysLeft || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title, 'en-GB'))
  const priorities = keepNextWeekSlots(candidates)

  const myTasks = openTasks(db, actor, { assignee: 'me', now }).slice(0, MAX_MY_TASKS)
  const manager = roleAtLeast(actor.role, 'manager')
  const licence = facts.licence(now)
  const backup = manager ? facts.backup(db, actor, now) : null
  const health = facts.database(db)

  return {
    today,
    firstDay: total === 0,
    clients: { live, noLonger, mine },
    deadlines,
    tasks,
    money: { owedPence: money.owedPence, overduePence: money.overduePence, overdueInvoices: money.overdueInvoices, clientsOwing: money.clientsOwing, unbilledWipPence: money.unbilledWipPence },
    aml: { noCheck: aml.noCheck, overdue: aml.overdue, dueSoon: aml.dueSoon },
    engagementGaps,
    issues: { open: issues.open, needFixing: issues.needFixing },
    followUps: comms.followUps,
    priorities,
    myTasks,
    deadlinesByMonth: deadlinesByMonth(allOpen, today, actor.id),
    recentActivity: recentActivity(db, actor, 8),
    notifications: notificationCounts(db, actor),
    licence: licence ? { state: licence.state, readOnly: licence.readOnly, validUntil: licence.validUntil, daysRemaining: licence.daysRemaining, licensedTo: licence.licensedTo, remind: licence.remind } : null,
    backup: manager
      ? backup
        ? { available: backup.available, lastBackupAt: backup.lastBackup?.at ?? null, nextDue: backup.nextDue, problem: backup.available ? (backup.problem ?? backup.lastError?.message ?? null) : (backup.unavailableReason ?? 'Backups can’t be made on this PC.'), automatic: backup.automatic }
        : { available: false, lastBackupAt: null, nextDue: null, problem: 'The backup settings couldn’t be read.', automatic: false }
      : null,
    health: { health: health.health, message: health.message }
  }
}
