/**
 * The scheduler (services/scheduler.ts): who is told what about deadlines
 * and tasks, once each; the overdue notice replacing the first; a summary
 * when many are new at once; the app marking done what has been dealt
 * with; and the memory of what was announced.
 */
import { describe, expect, it } from 'vitest'
import { listNotifications, notificationCounts, deadlineWindow } from '@main/records/insights'
import { refreshNotifications } from '@main/services/scheduler'
import { local, manager, partner, practice, staff, type Practice, NOW, TODAY } from './helpers'

const titles = (p: Practice, who: typeof partner, view: 'open' | 'done' = 'open'): string[] => listNotifications(p.db, who, { view }).map((n) => n.title)

async function setUp(): Promise<{ p: Practice; alpha: number; beta: number; gamma: number }> {
  const p = practice()
  const alpha = await p.client('Alpha Ltd', { assignedToId: staff.id })
  const beta = await p.client('Beta Ltd', { assignedToId: manager.id })
  const gamma = await p.client('Gamma Ltd')
  return { p, alpha, beta, gamma }
}

describe('deadlines', () => {
  it('tells each person about their own deadlines, and partners and managers about nobody’s', async () => {
    const { p, alpha, gamma } = await setUp()
    p.deadline(alpha, 'vat_return', 10)
    p.deadline(gamma, 'self_assessment', -3)
    const r = refreshNotifications(p.db, NOW)
    expect(r.created.map((n) => [n.title, n.recipientId, n.audience]).sort()).toEqual([
      ['Self Assessment return overdue: Gamma Ltd', null, 'managers'],
      ['VAT return due in 10 days: Alpha Ltd', staff.id, null]
    ])
    expect(titles(p, staff)).toEqual(['VAT return due in 10 days: Alpha Ltd'])
    expect(titles(p, partner)).toEqual(['Self Assessment return overdue: Gamma Ltd'])
    expect(titles(p, manager)).toEqual(['Self Assessment return overdue: Gamma Ltd'])
    const [overdue] = listNotifications(p.db, partner, {})
    expect(overdue).toMatchObject({
      kind: 'deadlines.overdue',
      group: 'deadlines',
      severity: 'danger',
      client: { id: gamma, name: 'Gamma Ltd' },
      route: 'clientFile',
      routeParams: { clientId: gamma, tab: 'deadlines' },
      body: expect.stringMatching(/^.+\. It was due on .+, 3 days ago\.$/)
    })
  })

  it('goes to the person on the deadline before the client’s person, and to managers when that person doesn’t sign in', async () => {
    const { p, alpha, beta } = await setUp()
    p.deadline(alpha, 'p11d', 6, manager.id)
    refreshNotifications(p.db, NOW)
    expect(titles(p, manager)).toEqual(['P11D and P11D(b) due in 6 days: Alpha Ltd'])
    expect(titles(p, staff)).toEqual([])
    // The manager's access is turned off: their deadlines, and Beta's, go to the partners and managers who remain.
    p.db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(manager.id)
    p.deadline(beta, 'vat_return', 4)
    refreshNotifications(p.db, NOW)
    expect(titles(p, partner)).toEqual(['P11D and P11D(b) due in 6 days: Alpha Ltd', 'VAT return due in 4 days: Beta Ltd'])
  })

  it('tells once when a deadline comes near and once when it is overdue, the second replacing the first', async () => {
    const { p, alpha } = await setUp()
    const id = p.deadline(alpha, 'vat_return', 5)
    expect(refreshNotifications(p.db, NOW).created).toHaveLength(1)
    expect(refreshNotifications(p.db, NOW).created).toHaveLength(0)
    p.db.prepare('UPDATE deadlines SET due_date = ? WHERE id = ?').run(local(-1), id)
    const r = refreshNotifications(p.db, NOW)
    expect(r.created.map((n) => n.title)).toEqual(['VAT return overdue: Alpha Ltd'])
    expect(titles(p, staff)).toEqual(['VAT return overdue: Alpha Ltd'])
    expect(listNotifications(p.db, staff, { view: 'done' })).toMatchObject([{ title: 'VAT return due in 5 days: Alpha Ltd', doneReason: 'expired' }])
    expect(notificationCounts(p.db, staff)).toEqual({ open: 1, unread: 1, urgent: 1 })
  })

  it('marks a deadline’s notice done when it is filed, and ignores deadlines beyond the alert window', async () => {
    const { p, alpha } = await setUp()
    const id = p.deadline(alpha, 'vat_return', 2)
    p.deadline(alpha, 'self_assessment', 45)
    refreshNotifications(p.db, NOW)
    expect(titles(p, staff)).toEqual(['VAT return due in 2 days: Alpha Ltd'])
    await p.ok('staff', 'deadlines.markFiled', { id, doneOn: TODAY })
    // Filing completed the subject at once (compliance calls completeSubject); the scheduler finds nothing more to do.
    expect(titles(p, staff)).toEqual([])
    expect(refreshNotifications(p.db, NOW)).toMatchObject({ created: [], resolved: 0 })
    expect(refreshNotifications(p.db, NOW, { practice: { deadlineDays: 60, summariseAbove: 5, desktop: true } }).created.map((n) => n.title)).toEqual(['Self Assessment return due in 45 days: Alpha Ltd'])
  })

  it('marks a notice done itself when the deadline goes away or the client is no longer a client', async () => {
    const { p, alpha, gamma } = await setUp()
    const a = p.deadline(alpha, 'vat_return', 2)
    p.deadline(gamma, 'accounts', -10)
    refreshNotifications(p.db, NOW)
    expect(notificationCounts(p.db, staff).open).toBe(1)
    expect(notificationCounts(p.db, partner).open).toBe(1)
    p.db.prepare('DELETE FROM deadlines WHERE id = ?').run(a)
    await p.ok('partner', 'clients.setStatus', { ids: [gamma], status: 'former_client' })
    expect(refreshNotifications(p.db, NOW).resolved).toBe(2)
    expect(notificationCounts(p.db, staff).open).toBe(0)
    expect(listNotifications(p.db, partner, { view: 'done' })).toMatchObject([{ title: 'Annual accounts overdue: Gamma Ltd', doneReason: 'dealt_with' }])
  })

  it('rolls many new deadlines into one summary, never repeats them one by one, and tells later ones singly', async () => {
    const { p, gamma } = await setUp()
    for (let i = 0; i < 4; i++) p.deadline(gamma, 'vat_return', -10 - i)
    for (let i = 0; i < 3; i++) p.deadline(gamma, 'p11d', 3 + i)
    const r = refreshNotifications(p.db, NOW)
    expect(r.created).toMatchObject([
      { title: '7 deadlines need attention', body: '4 overdue and 3 due within 30 days. Compliance → Deadlines lists them.', route: 'deadlines', routeParams: { due: 'overdue', assignee: 'unassigned' }, audience: 'managers', severity: 'danger' }
    ])
    expect(refreshNotifications(p.db, NOW).created).toEqual([])
    p.deadline(gamma, 'ct600', 20)
    expect(refreshNotifications(p.db, NOW).created.map((n) => n.title)).toEqual(['Corporation Tax return due in 20 days: Gamma Ltd'])
  })

  it('never loses a notice when the alert window is shortened, and tells again when a due date moves', async () => {
    const { p, alpha } = await setUp()
    const id = p.deadline(alpha, 'vat_return', 20)
    refreshNotifications(p.db, NOW)
    expect(titles(p, staff)).toEqual(['VAT return due in 20 days: Alpha Ltd'])
    expect(refreshNotifications(p.db, NOW, { practice: { deadlineDays: 10, summariseAbove: 5, desktop: true } })).toMatchObject({ created: [], resolved: 0 })
    expect(titles(p, staff)).toEqual(['VAT return due in 20 days: Alpha Ltd'])
    p.db.prepare('UPDATE deadlines SET due_date = ? WHERE id = ?').run(local(12), id)
    const r = refreshNotifications(p.db, NOW)
    expect(r.created.map((n) => n.title)).toEqual(['VAT return due in 12 days: Alpha Ltd'])
    // The one notice about the deadline is raised afresh (unread again), not kept beside a stale one.
    expect(listNotifications(p.db, staff, {}).map((n) => [n.title, n.readAt])).toEqual([['VAT return due in 12 days: Alpha Ltd', null]])
    expect(listNotifications(p.db, staff, { view: 'done' })).toEqual([])
  })

  it('stays quiet about a deadline the person dismissed, until something about it changes', async () => {
    const { p, alpha } = await setUp()
    p.deadline(alpha, 'vat_return', 5)
    refreshNotifications(p.db, NOW)
    await p.ok('staff', 'notifications.markDone', { ids: 'all' })
    expect(refreshNotifications(p.db, NOW)).toMatchObject({ created: [], resolved: 0 })
    expect(notificationCounts(p.db, staff).open).toBe(0)
  })

  it('leaves out deadlines for a person who has turned deadline notifications off, but still tells managers about nobody’s', async () => {
    const { p, alpha, gamma } = await setUp()
    await p.ok('staff', 'notifications.saveSettings', { personal: { deadlines: false } })
    p.deadline(alpha, 'vat_return', 3)
    p.deadline(gamma, 'vat_return', 3)
    refreshNotifications(p.db, NOW)
    expect(titles(p, staff)).toEqual([])
    expect(titles(p, manager)).toEqual(['VAT return due in 3 days: Gamma Ltd'])
  })

  it('raises no notice for the year in progress at 30 or 90 days: its rows are stored early, its reminders are not (C15.8b, OD-46)', async () => {
    const p = practice()
    // Year end 31 Mar: the year to 31 Mar 2027 has started, so its accounts (due 31 Dec 2027), CT payment (1 Jan 2028) and CT600 (31 Mar 2028) are stored now (P7.28).
    const alder = await p.client('Alder Ltd', { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567', vatStagger: '1', assignedToId: staff.id }, ['accounts', 'ct600', 'vat', 'confirmation_statement'])
    const yearInProgress = (p.db.prepare("SELECT id, kind, due_date FROM deadlines WHERE client_id = ? AND period_end = '2027-03-31' AND kind IN ('accounts', 'ct_payment', 'ct600') ORDER BY due_date").all(alder) as Array<{ id: number; kind: string; due_date: string }>).map((r) => [r.kind, r.due_date, r.id] as const)
    expect(yearInProgress.map(([kind, due]) => [kind, due])).toEqual([
      ['accounts', '2027-12-31'],
      ['ct_payment', '2028-01-01'],
      ['ct600', '2028-03-31']
    ])
    const told = (): string[] => (p.db.prepare('SELECT subject_key FROM notifications WHERE subject_key IS NOT NULL').all() as Array<{ subject_key: string }>).map((r) => r.subject_key)
    const never = yearInProgress.map(([, , id]) => `deadline:${id}`)

    expect(refreshNotifications(p.db, NOW, { practice: { deadlineDays: 30, summariseAbove: 5, desktop: true } }).created.map((n) => n.title)).toEqual(['VAT return due in 11 days: Alder Ltd'])
    expect(told().filter((k) => never.includes(k))).toEqual([])
    // The practice's widest alert window: the current year's accounts and CT payment come in, the year in progress still doesn't.
    expect(refreshNotifications(p.db, NOW, { practice: { deadlineDays: 90, summariseAbove: 5, desktop: true } }).created.map((n) => n.title).sort()).toEqual([
      'Annual accounts due in 65 days: Alder Ltd',
      'Corporation Tax payment due in 66 days: Alder Ltd'
    ])
    expect(told().filter((k) => never.includes(k))).toEqual([])
    expect(titles(p, staff)).toHaveLength(3)
    expect((p.db.prepare('SELECT seen_key FROM notification_seen').all() as Array<{ seen_key: string }>).filter((r) => never.some((k) => r.seen_key.startsWith(`${k}:`)))).toEqual([])
  })

  it('reads the alert window as a whole number of days, falling back to 30 rather than failing', () => {
    expect([0, 1, 45, 3650, '60'].map(deadlineWindow)).toEqual([0, 1, 45, 3650, 60])
    expect([-1, 3651, 2.5, Number.NaN, 'soon', '', ' ', '-3', null, undefined].map(deadlineWindow)).toEqual([30, 30, 30, 30, 30, 30, 30, 30, 30, 30])
  })
})

describe('tasks', () => {
  it('tells the person a task is assigned to when it is due, and managers about unassigned ones', async () => {
    const { p, alpha, beta } = await setUp()
    await p.task({ title: 'Chase the P60s', clientId: beta, assigneeId: manager.id, dueDate: local(-2) })
    await p.task({ title: 'Send the fee letter', clientId: alpha, assigneeId: staff.id, dueDate: local(0) })
    await p.task({ title: 'Later', clientId: alpha, assigneeId: staff.id, dueDate: local(3) })
    await p.task({ title: 'Nobody’s', assigneeId: null, dueDate: local(0) })
    await p.task({ title: 'No date', assigneeId: staff.id })
    refreshNotifications(p.db, NOW)
    expect(listNotifications(p.db, manager, {})).toMatchObject([
      { kind: 'tasks.overdue', severity: 'danger', title: 'Task overdue: Chase the P60s', body: 'For Beta Ltd. It was due on 25 October 2026, 2 days ago.', route: 'tasks', client: { name: 'Beta Ltd' } },
      { kind: 'tasks.due', severity: 'warning', title: 'Task due today: Nobody’s', audience: 'managers', body: 'It is due today.' }
    ])
    expect(titles(p, staff)).toEqual(['Task due today: Send the fee letter'])
  })

  it('never announces done or cancelled tasks, and completing one marks its notice done', async () => {
    const { p, alpha } = await setUp()
    const done = await p.task({ title: 'Finished one', clientId: alpha, assigneeId: staff.id, dueDate: local(-1) })
    await p.ok('partner', 'tasks.setStatus', { id: done, status: 'done' })
    const open = await p.task({ title: 'Chase the bank', clientId: alpha, assigneeId: staff.id, dueDate: local(-1) })
    refreshNotifications(p.db, NOW)
    expect(titles(p, staff)).toEqual(['Task overdue: Chase the bank'])
    await p.ok('partner', 'tasks.setStatus', { id: open, status: 'cancelled' })
    expect(refreshNotifications(p.db, NOW)).toMatchObject({ resolved: 1 })
    expect(notificationCounts(p.db, staff).open).toBe(0)
  })

  it('announces a missed task only if it was due in the last 30 days, and rolls many into one', async () => {
    const { p } = await setUp()
    await p.task({ title: 'Long ago', assigneeId: staff.id, dueDate: local(-45) })
    refreshNotifications(p.db, NOW)
    expect(titles(p, staff)).toEqual([])
    for (let i = 0; i < 6; i++) await p.task({ title: `Task ${i}`, assigneeId: staff.id, dueDate: local(-i) })
    expect(refreshNotifications(p.db, NOW).created).toMatchObject([{ title: '6 tasks need attention', body: '5 overdue and 1 due today. Your day → Tasks lists them.', routeParams: { assignee: 'me' } }])
  })
})

describe('housekeeping', () => {
  it('clears away done notifications after 90 days, still remembering what was told', async () => {
    const { p, alpha } = await setUp()
    p.deadline(alpha, 'vat_return', 3)
    refreshNotifications(p.db, NOW)
    await p.ok('staff', 'notifications.markDone', { ids: 'all' })
    expect(listNotifications(p.db, staff, { view: 'done' })).toHaveLength(1)
    p.db.exec('DELETE FROM deadlines')
    const later = new Date(NOW.getTime() + 91 * 86_400_000)
    expect(refreshNotifications(p.db, later)).toMatchObject({ created: [], resolved: 0 })
    expect(listNotifications(p.db, staff, { view: 'done' })).toEqual([])
    expect((p.db.prepare('SELECT count(*) AS n FROM notification_seen').get() as { n: number }).n).toBe(1)
  })
})
