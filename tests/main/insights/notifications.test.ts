/**
 * Each person's notifications through the real registry: their own and
 * their audiences', counts, read, done and open again (someone else's never
 * touched; still open while read-only), and the settings that say what
 * each person is told and how.
 */
import { describe, expect, it } from 'vitest'
import { notify } from '@main/access/notify'
import { practice, NOW, manager, partner, staff } from './helpers'

function seed(p: ReturnType<typeof practice>): void {
  notify(p.db, { recipientId: staff.id, kind: 'tasks.due', severity: 'warning', title: 'Task due today: Chase the bank', subjectKey: 'task:1', route: 'tasks', routeParams: { task: 1 } }, NOW)
  notify(p.db, { audience: 'managers', kind: 'backup.failed', severity: 'danger', title: 'The automatic backup didn’t work', subjectKey: 'backup:automatic', route: 'settings', routeParams: { section: 'backups' } }, new Date(NOW.getTime() + 1000))
  notify(p.db, { audience: 'partners', kind: 'people.joined', severity: 'success', title: 'Morgan has joined the practice', dedupeKey: 'people.joined:2' }, new Date(NOW.getTime() + 2000))
  notify(p.db, { audience: 'everyone', kind: 'firm.notice', severity: 'info', title: 'A note for everyone', dedupeKey: 'everyone:1' }, new Date(NOW.getTime() + 3000))
}

describe('the list and the counts', () => {
  it('shows each person their own and their audiences’, urgent first then newest', async () => {
    const p = practice()
    seed(p)
    expect((await p.ok('staff', 'notifications.list', undefined)).map((n) => n.title)).toEqual(['A note for everyone', 'Task due today: Chase the bank'])
    expect((await p.ok('manager', 'notifications.list', undefined)).map((n) => n.title)).toEqual(['The automatic backup didn’t work', 'A note for everyone'])
    expect((await p.ok('partner', 'notifications.list', undefined)).map((n) => n.title)).toEqual(['The automatic backup didn’t work', 'A note for everyone', 'Morgan has joined the practice'])
    expect(await p.ok('partner', 'notifications.count', undefined)).toEqual({ open: 3, unread: 3, urgent: 1 })
    expect(await p.ok('staff', 'notifications.count', undefined)).toEqual({ open: 2, unread: 2, urgent: 0 })
    const [first] = await p.ok('staff', 'notifications.list', { group: 'tasks' })
    expect(first).toMatchObject({ kind: 'tasks.due', group: 'tasks', route: 'tasks', routeParams: { task: 1 }, audience: null, readAt: null, doneAt: null })
    expect(await p.ok('staff', 'notifications.list', { group: 'practice' })).toEqual([])
    expect((await p.ok('partner', 'notifications.list', { group: 'people' })).map((n) => n.title)).toEqual(['Morgan has joined the practice'])
  })

  it('refuses a query it can’t read', async () => {
    const p = practice()
    expect(await p.refused('staff', 'notifications.list', { view: 'everything' as never })).toMatchObject({ code: 'invalid', field: 'view' })
    expect(await p.refused('staff', 'notifications.list', { group: 'weather' as never })).toMatchObject({ code: 'invalid', field: 'group' })
    expect(await p.refused('staff', 'notifications.list', { limit: 0 })).toMatchObject({ code: 'invalid', field: 'limit' })
    expect(await p.refused('staff', 'notifications.markDone', { ids: [] })).toMatchObject({ code: 'invalid', field: 'ids' })
    expect(await p.refused('staff', 'notifications.reopen', { id: 999 })).toMatchObject({ code: 'not_found' })
  })
})

describe('working through the list', () => {
  it('marks read, marks done one by one or all at once, never touches someone else’s, and opens one again', async () => {
    const p = practice()
    seed(p)
    const mine = await p.ok('staff', 'notifications.list', undefined)
    const task = mine.find((n) => n.kind === 'tasks.due')!
    expect(await p.ok('staff', 'notifications.markRead', undefined)).toEqual({ open: 2, unread: 0, urgent: 0 })
    expect(p.ipc.events.at(-1)).toEqual({ event: 'notifications.changed', payload: { unread: 0 } })
    // A manager can't mark a member of staff's own notification done.
    expect(await p.ok('manager', 'notifications.markDone', { ids: [task.id] })).toMatchObject({ done: 0 })
    expect(await p.ok('staff', 'notifications.markDone', { ids: [task.id] })).toMatchObject({ done: 1, open: 1 })
    expect((await p.ok('staff', 'notifications.list', { view: 'done' })).map((n) => [n.title, n.doneReason])).toEqual([['Task due today: Chase the bank', 'dismissed']])
    const back = await p.ok('staff', 'notifications.reopen', { id: task.id })
    expect(back).toMatchObject({ id: task.id, doneAt: null, doneReason: null })
    expect(await p.refused('staff', 'notifications.reopen', { id: task.id })).toMatchObject({ code: 'not_found' })
    expect(await p.ok('staff', 'notifications.markDone', { ids: 'all' })).toMatchObject({ done: 2, open: 0 })
    // An audience notification marked done by one manager is done for the audience.
    expect(await p.ok('partner', 'notifications.count', undefined)).toEqual({ open: 2, unread: 2, urgent: 1 })
  })

  it('stays open while the app is read-only, and never writes the audit log', async () => {
    const p = practice({ readOnly: true })
    seed(p)
    const before = p.ipc.auditCount()
    expect(await p.ok('staff', 'notifications.markDone', { ids: 'all' })).toMatchObject({ done: 2 })
    expect(await p.ok('staff', 'notifications.refresh', undefined)).toMatchObject({ created: [], resolved: 0, open: 0 })
    expect(p.ipc.auditCount()).toBe(before)
  })

  it('brings the list up to date on request, telling the window', async () => {
    const p = practice()
    const alpha = await p.client('Alpha Ltd', { assignedToId: staff.id })
    p.deadline(alpha, 'vat_return', 3)
    const r = await p.ok('staff', 'notifications.refresh', undefined)
    expect(r).toMatchObject({ open: 1, unread: 1, created: [{ title: 'VAT return due in 3 days: Alpha Ltd' }] })
    expect(p.ipc.events).toContainEqual({ event: 'notifications.changed', payload: { unread: 1 } })
    // Someone else's refresh raises nothing new for them, and says so.
    expect(await p.ok('partner', 'notifications.refresh', undefined)).toMatchObject({ open: 0, created: [] })
  })
})

describe('settings', () => {
  it('has sensible defaults, lets everyone change their own, and only managers the practice’s', async () => {
    const p = practice()
    expect(await p.ok('staff', 'notifications.settings', undefined)).toEqual({
      practice: { deadlineDays: 30, summariseAbove: 5, desktop: true },
      personal: { toasts: true, desktop: true, deadlines: true, tasks: true },
      canChangePractice: false
    })
    expect(await p.ok('staff', 'notifications.saveSettings', { personal: { toasts: false, tasks: false } })).toMatchObject({ personal: { toasts: false, desktop: true, deadlines: true, tasks: false } })
    expect(await p.refused('staff', 'notifications.saveSettings', { practice: { desktop: false } })).toMatchObject({ code: 'forbidden' })
    expect(await p.ok('manager', 'notifications.saveSettings', { practice: { deadlineDays: 60, desktop: false } })).toMatchObject({ practice: { deadlineDays: 60, summariseAbove: 5, desktop: false }, canChangePractice: true })
    // The practice's settings are everyone's; personal ones are each person's own.
    expect(await p.ok('staff', 'notifications.settings', undefined)).toMatchObject({ practice: { deadlineDays: 60 }, personal: { toasts: false } })
    expect(await p.ok('partner', 'notifications.settings', undefined)).toMatchObject({ personal: { toasts: true } })
    expect(await p.refused('manager', 'notifications.saveSettings', { practice: { deadlineDays: 5000 } })).toMatchObject({ code: 'invalid', field: 'deadlineDays' })
    expect(await p.refused('manager', 'notifications.saveSettings', {})).toMatchObject({ code: 'invalid' })
    expect(p.audit('notifications.saveSettings').map((a) => a.summary)).toEqual(['Changed their own notification settings', 'Changed the practice’s notification settings'])
  })

  it('reaches partners and managers all the same', async () => {
    const p = practice()
    expect((await p.ok('partner', 'notifications.settings', undefined)).canChangePractice).toBe(true)
    expect((await p.ok('manager', 'notifications.settings', undefined)).canChangePractice).toBe(true)
    void manager
    void partner
  })
})
