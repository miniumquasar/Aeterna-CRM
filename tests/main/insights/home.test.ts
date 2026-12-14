/**
 * Home (records/insights/home.ts): every figure from the domain that owns
 * it, the first-day state, today's priorities (overdue and due this week,
 * one's own first), deadlines by month with the overdue counted against
 * this month, and what staff see of it all.
 */
import { describe, expect, it } from 'vitest'
import { deadlinesByMonth, homeSummary, monthsFrom } from '@main/records/insights'
import { facts, local, manager, partner, practice, staff, NOW, TODAY } from './helpers'

describe('Home', () => {
  it('knows the first day', async () => {
    const p = practice()
    const home = await p.ok('partner', 'home.summary', undefined)
    expect(home).toMatchObject({ today: TODAY, firstDay: true, clients: { live: 0, noLonger: 0, mine: 0 }, priorities: [], myTasks: [], engagementGaps: 0 })
    expect(home.deadlinesByMonth).toHaveLength(12)
    expect(home.deadlinesByMonth[0]).toEqual({ month: '2026-10', label: 'Oct', overdue: 0, due: 0, mine: 0 })
    expect(home.deadlinesByMonth[3]).toEqual({ month: '2027-01', label: 'Jan 2027', overdue: 0, due: 0, mine: 0 })
    expect(home.backup).not.toBeNull()
  })

  it('counts clients, deadlines, tasks, money, gaps and activity through the domains that own them', async () => {
    const p = practice()
    const alpha = await p.client('Alpha Ltd', { assignedToId: staff.id })
    const gamma = await p.client('Gamma Ltd', { assignedToId: manager.id, engagementLetterOn: local(-100) })
    const gone = await p.client('Old Ltd')
    await p.ok('partner', 'clients.setStatus', { ids: [gone], status: 'former_client' })
    p.deadline(alpha, 'vat_return', -3, staff.id)
    p.deadline(alpha, 'accounts', 5, partner.id)
    p.deadline(gamma, 'ct600', 20)
    p.deadline(gamma, 'self_assessment', 70)
    p.deadline(gone, 'vat_return', 1)
    await p.task({ title: 'Chase the bank', clientId: alpha, assigneeId: partner.id, dueDate: local(0) })
    await p.task({ title: 'Someone else’s', clientId: alpha, assigneeId: staff.id, dueDate: local(-1) })
    await p.task({ title: 'Later', assigneeId: partner.id, dueDate: local(30) })

    const home = homeSummary(p.db, partner, NOW, facts())
    expect(home.firstDay).toBe(false)
    expect(home.clients).toEqual({ live: 2, noLonger: 1, mine: 0 })
    expect(home.deadlines).toMatchObject({ overdue: 1, dueThisWeek: 1, dueIn30Days: 2, mine: { overdue: 0, dueThisWeek: 1 } })
    expect(home.tasks).toMatchObject({ open: 3, overdue: 1, dueToday: 1, mine: { open: 2, dueToday: 1 } })
    expect(home.money).toEqual({ owedPence: 0, overduePence: 0, overdueInvoices: 0, clientsOwing: 0, unbilledWipPence: 0 })
    expect(home.aml.noCheck).toBe(2)
    expect(home.engagementGaps).toBe(1)
    expect(home.priorities.map((x) => [x.kind, x.title, x.mine, x.daysLeft])).toEqual([
      ['task', 'Chase the bank', true, 0],
      ['deadline', 'Annual accounts', true, 5],
      ['deadline', 'VAT return', false, -3],
      ['task', 'Someone else’s', false, -1]
    ])
    expect(home.priorities[1]).toMatchObject({ route: 'clientFile', routeParams: { clientId: alpha, tab: 'deadlines' }, client: { name: 'Alpha Ltd' }, assignee: { id: partner.id } })
    expect(home.priorities[0]).toMatchObject({ route: 'tasks', routeParams: { task: expect.any(Number) } })
    expect(home.myTasks.map((t) => t.title)).toEqual(['Chase the bank', 'Later'])
    // Accounts (5 days) and the CT600 (20 days) both fall in November; the overdue VAT return counts against this month.
    expect(home.deadlinesByMonth.slice(0, 3)).toEqual([
      { month: '2026-10', label: 'Oct', overdue: 1, due: 0, mine: 0 },
      { month: '2026-11', label: 'Nov', overdue: 0, due: 2, mine: 1 },
      { month: '2026-12', label: 'Dec', overdue: 0, due: 0, mine: 0 }
    ])
    expect(home.deadlinesByMonth.find((m) => m.month === '2027-01')).toMatchObject({ due: 1 })
    expect(home.recentActivity.length).toBeGreaterThan(0)
    expect(home.recentActivity[0]).toMatchObject({ kind: 'work', byApp: false, who: 'Pat Partner' })
    expect(home.licence).toMatchObject({ state: 'trial', readOnly: false, daysRemaining: 41 })
    expect(home.backup).toMatchObject({ available: true, lastBackupAt: '2026-10-26T23:30:00.000Z', problem: null, automatic: true })
    expect(home.health).toEqual({ health: 'ok', message: null })
    expect(home.notifications).toEqual({ open: 0, unread: 0, urgent: 0 })
  })

  it('keeps slots for the next 7 days however much is overdue, and leaves history out', async () => {
    const p = practice()
    const alpha = await p.client('Alpha Ltd')
    for (let i = 1; i <= 20; i++) p.deadline(alpha, 'vat_return', -i)
    const historic = p.deadline(alpha, 'ct600', -400)
    p.db.prepare('UPDATE deadlines SET historic = 1 WHERE id = ?').run(historic)
    const soon = p.deadline(alpha, 'accounts', 3)
    const later = p.deadline(alpha, 'confirmation_statement', 6)
    p.deadline(alpha, 'self_assessment', 20)

    const home = homeSummary(p.db, partner, NOW, facts())
    expect(home.priorities).toHaveLength(12)
    expect(home.priorities.filter((x) => x.daysLeft < 0)).toHaveLength(10)
    expect(home.priorities.map((x) => x.id)).toEqual(expect.arrayContaining([soon, later]))
    expect(home.priorities.map((x) => x.id)).not.toContain(historic)
    // Overdue first (most overdue at the top), then the coming week.
    expect(home.priorities.slice(-2).map((x) => x.daysLeft)).toEqual([3, 6])
    expect(home.priorities[0].daysLeft).toBe(-20)
    expect(home.priorities.every((x) => x.daysLeft <= 7)).toBe(true)
  })

  it('leaves its figures, priorities and months unchanged by the year in progress (C15.8b, OD-46)', async () => {
    const p = practice()
    // Year end 31 Mar: the year to 31 Mar 2027 has started, so its accounts (due 31 Dec 2027), CT payment (1 Jan 2028) and CT600 (31 Mar 2028) are stored now (P7.28).
    const alder = await p.client('Alder Ltd', { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567', vatStagger: '1', assignedToId: partner.id }, ['accounts', 'ct600', 'vat', 'confirmation_statement'])
    p.deadline(alder, 'vat_return', -3, partner.id)
    const pick = (h: ReturnType<typeof homeSummary>): unknown => ({ clients: h.clients, deadlines: h.deadlines, priorities: h.priorities, deadlinesByMonth: h.deadlinesByMonth })
    const withYear = homeSummary(p.db, partner, NOW, facts())
    expect(withYear.deadlines).toMatchObject({ overdue: 1, dueThisWeek: 0, dueIn30Days: 1, mine: { overdue: 1, dueThisWeek: 0 } })
    expect(withYear.priorities.map((x) => [x.title, x.daysLeft])).toEqual([['VAT return', -3]])
    // Twelve months from October 2026: the VAT quarters, this year's accounts, CT payment and CT600 and the confirmation statement; nothing after September 2027.
    expect(withYear.deadlinesByMonth.map((m) => m.month)).toEqual(monthsFrom(TODAY, 12).map((m) => m.month))
    expect(withYear.deadlinesByMonth.reduce((n, m) => n + m.overdue + m.due, 0)).toBe(9)
    // Take the year in progress away: Home reads the same.
    const removed = p.db.prepare("DELETE FROM deadlines WHERE client_id = ? AND period_end = '2027-03-31' AND kind IN ('accounts', 'ct_payment', 'ct600')").run(alder)
    expect(removed.changes).toBe(3)
    expect(pick(homeSummary(p.db, partner, NOW, facts()))).toEqual(pick(withYear))
  })

  it('shows a member of staff their own clients only, and no backup tile', async () => {
    const p = practice()
    const alpha = await p.client('Alpha Ltd', { assignedToId: staff.id })
    const gamma = await p.client('Gamma Ltd', { assignedToId: manager.id })
    p.deadline(alpha, 'vat_return', 2)
    p.deadline(gamma, 'vat_return', 2)
    const home = homeSummary(p.db, staff, NOW, facts())
    expect(home.clients).toEqual({ live: 1, noLonger: 0, mine: 1 })
    expect(home.deadlines.dueThisWeek).toBe(1)
    expect(home.priorities.map((x) => x.client?.name)).toEqual(['Alpha Ltd'])
    expect(home.backup).toBeNull()
    expect(home.recentActivity.every((a) => a.client?.name !== 'Gamma Ltd' || a.who === 'Sam Staff')).toBe(true)
  })

  it('carries on when the licence or the backups can’t be read', async () => {
    const p = practice()
    const home = homeSummary(p.db, partner, NOW, facts({ licence: () => null, backup: () => null, database: () => ({ health: 'low_space', message: 'Only 300 MB are free.', freeBytes: 300 * 1024 * 1024 }) }))
    expect(home.licence).toBeNull()
    expect(home.backup).toEqual({ available: false, lastBackupAt: null, nextDue: null, problem: 'The backup settings couldn’t be read.', automatic: false })
    expect(home.health).toEqual({ health: 'low_space', message: 'Only 300 MB are free.' })
  })

  it('buckets deadlines by month, the overdue against this month', () => {
    expect(monthsFrom('2026-12-15', 3)).toEqual([
      { month: '2026-12', label: 'Dec' },
      { month: '2027-01', label: 'Jan 2027' },
      { month: '2027-02', label: 'Feb 2027' }
    ])
    const rows = [
      { dueDate: '2026-08-31', daysLeft: -57, assignee: { id: 3 } },
      { dueDate: '2026-10-30', daysLeft: 3, assignee: null },
      { dueDate: '2026-11-30', daysLeft: 34, assignee: { id: 3 } },
      { dueDate: '2028-01-31', daysLeft: 400, assignee: null }
    ]
    const buckets = deadlinesByMonth(rows, '2026-10-27', 3)
    expect(buckets[0]).toEqual({ month: '2026-10', label: 'Oct', overdue: 1, due: 1, mine: 1 })
    expect(buckets[1]).toEqual({ month: '2026-11', label: 'Nov', overdue: 0, due: 1, mine: 1 })
    expect(buckets.reduce((n, b) => n + b.due + b.overdue, 0)).toBe(3)
  })
})
