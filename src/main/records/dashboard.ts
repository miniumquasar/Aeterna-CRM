/**
 * Home's figures. Staff see their own clients' figures and their own recent
 * activity; partners and managers see the whole practice. Deadlines come from
 * records/deadlines.ts, the list Compliance → Deadlines shows.
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { DashboardStats } from '../../shared/types'
import { OBLIGATION_LABELS } from '../../shared/types'
import { canManage, staffClients, where, type Actor } from '../access/policy'
import { localDate } from './common'
import { currentClientSql } from './current'
import { openDeadlines } from './deadlines'
import { receivablesSummary } from './receivables'

export function dashboardStats(db: Database, actor: Actor, today: string = localDate()): DashboardStats {
  // Clients are the member of staff's by assignment (a client with no code still counts).
  const mine = actor.role === 'staff' ? { sql: 'assigned_to = ?', params: [actor.name] } : { sql: '', params: [] }
  const clientsWhere = (extra: string): ReturnType<typeof where> => where(mine, { sql: extra, params: [] })
  const count = (sql: string, params: unknown[]): number => (db.prepare(sql).get(...params) as { c: number }).c

  const all = clientsWhere('')
  const totalClients = count(`SELECT COUNT(*) AS c FROM clients${all.sql}`, all.params)
  // Clients the practice no longer acts for are kept, and counted apart.
  const current = clientsWhere(currentClientSql('clients'))
  const currentClients = count(`SELECT COUNT(*) AS c FROM clients${current.sql}`, current.params)
  const active = clientsWhere(`status = 'Active' AND ${currentClientSql('clients')}`)
  const activeClients = count(`SELECT COUNT(*) AS c FROM clients${active.sql}`, active.params)

  const wip = where(staffClients(actor, 'client_ref'), { sql: "COALESCE(status, '') <> 'Completed'", params: [] })
  const wipCount = count(`SELECT COUNT(*) AS c FROM wip_items${wip.sql}`, wip.params)

  const taskScope = staffClients(actor, 'client_ref')
  const tasks = where(
    taskScope.sql ? { sql: `${taskScope.sql} OR assigned_to = ?`, params: [...taskScope.params, actor.name] } : taskScope,
    { sql: "due_date = ? AND lower(COALESCE(status, '')) NOT IN ('completed', 'done', 'cancelled')", params: [today] }
  )
  const tasksToday = count(`SELECT COUNT(*) AS c FROM tasks${tasks.sql}`, tasks.params)

  // The same open deadlines Compliance → Deadlines lists, so the figures agree with it.
  const deadlines = openDeadlines(db, actor, { withinDays: 30 }, today)
  const overdueCount = deadlines.filter((d) => d.days < 0).length
  const dueSoon = deadlines.filter((d) => d.days >= 0)
  const upcomingDeadlines = dueSoon.slice(0, 20).map((d) => ({
    client_id: d.client_id, client_ref: d.client_ref, client_name: d.client_name,
    type: OBLIGATION_LABELS[d.obligation] ?? d.obligation, due_date: d.due_date, days_remaining: d.days
  }))

  const recentActivity = (canManage(actor)
    ? db.prepare('SELECT action, timestamp, user_name AS user FROM audit_log ORDER BY id DESC LIMIT 10').all()
    : db.prepare('SELECT action, timestamp, user_name AS user FROM audit_log WHERE user_name = ? ORDER BY id DESC LIMIT 10').all(actor.name)
  ) as DashboardStats['recentActivity']

  const byCategory = clientsWhere(`status = 'Active' AND ${currentClientSql('clients')}`)
  const clientsByCategory: Record<string, number> = {}
  for (const row of db.prepare(`SELECT client_category, COUNT(*) AS c FROM clients${byCategory.sql} GROUP BY client_category`).all(...byCategory.params) as Array<{ client_category: string; c: number }>) {
    clientsByCategory[row.client_category] = row.c
  }

  const ar = receivablesSummary(db, actor)
  return {
    totalClients, currentClients, activeClients, noLongerClients: totalClients - currentClients, overdueCount, dueSoonCount: dueSoon.length, wipCount, tasksToday, clientsByCategory, upcomingDeadlines, recentActivity,
    totalARPence: ar.outstanding_pence, overdueARPence: ar.overdue_pence, overdueInvoices: ar.overdue_count
  }
}
