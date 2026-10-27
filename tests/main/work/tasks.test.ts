import { beforeEach, describe, expect, it } from 'vitest'
import { TODAY, manager, partner, practice, staff, type Practice } from './helpers'

describe('tasks', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { yearEnd: { month: 3, day: 31 }, assignedToId: staff.id }, ['accounts'])
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
  })

  it('adds a task with a quick title, given to the member of staff adding it, and lists it by group', async () => {
    const t = await p.ok('staff', 'tasks.save', { values: { title: 'Chase the bank statements', clientId: alder, dueDate: '2026-10-30' } })
    expect(t).toMatchObject({ title: 'Chase the bank statements', client: { id: alder, name: 'Alder Bakeries Ltd' }, assignee: { id: staff.id }, priority: 'normal', status: 'open', group: 'week', daysLeft: 3 })
    await p.ok('staff', 'tasks.save', { values: { title: 'Renew the software', assigneeId: null } })
    await p.ok('manager', 'tasks.save', { values: { title: 'Review the fee letter', clientId: cedar, dueDate: '2026-10-20', priority: 'high' } })
    const mine = await p.ok('staff', 'tasks.list', {})
    expect(mine.rows.map((r) => r.title)).toEqual(['Chase the bank statements', 'Renew the software'])
    expect(mine.facets.groups).toEqual({ overdue: 0, today: 0, week: 1, later: 0, none: 1 })
    expect(mine.facets.mine).toBe(1)
    expect(mine.facets.unassigned).toBe(1)
    const all = await p.ok('manager', 'tasks.list', {})
    expect(all.rows.map((r) => [r.title, r.group])).toEqual([
      ['Review the fee letter', 'overdue'],
      ['Chase the bank statements', 'week'],
      ['Renew the software', 'none']
    ])
    expect(all.facets.people.map((x) => x.name)).toEqual(['Sam Staff'])
    expect((await p.ok('manager', 'tasks.list', { assignee: 'unassigned' })).rows.map((r) => r.title)).toEqual(['Review the fee letter', 'Renew the software'])
    expect((await p.ok('manager', 'tasks.list', { search: 'fee' })).total).toBe(1)
    expect((await p.ok('manager', 'tasks.list', { clientId: alder })).total).toBe(1)
    expect((await p.ok('manager', 'tasks.list', { priority: 'high' })).total).toBe(1)
    expect(p.audit('tasks.create')[0].summary).toBe('Added the task “Chase the bank statements” for Alder Bakeries Ltd for Sam Staff')
  })

  it('checks the title, the client, the person and the deadline', async () => {
    expect((await p.refused('staff', 'tasks.save', { values: { title: '  ' } })).field).toBe('title')
    expect((await p.refused('staff', 'tasks.save', { values: { title: 'x', clientId: cedar } })).code).toBe('forbidden')
    expect((await p.refused('manager', 'tasks.save', { values: { title: 'x', clientId: cedar, assigneeId: staff.id } })).message).toBe(
      'Sam Staff doesn’t look after Cedar Consulting Ltd, so they couldn’t see this task. Give them the client first, or choose someone else.'
    )
    expect((await p.refused('manager', 'tasks.save', { values: { title: 'x', dueDate: '2026-02-30' } })).field).toBe('dueDate')
    const deadline = p.db.prepare('SELECT id FROM deadlines WHERE client_id = ? ORDER BY due_date LIMIT 1').get(alder) as { id: number }
    expect((await p.refused('manager', 'tasks.save', { values: { title: 'x', clientId: cedar, deadlineId: deadline.id } })).message).toBe('That deadline isn’t one of this client’s.')
    // A deadline brings its client with it.
    const t = await p.ok('staff', 'tasks.save', { values: { title: 'Prepare the accounts', deadlineId: deadline.id } })
    expect(t.client?.id).toBe(alder)
    expect(t.deadline).toMatchObject({ id: deadline.id, kindLabel: 'Annual accounts', status: 'open' })
    // A closed deadline can't be linked.
    await p.ok('partner', 'deadlines.markNotNeeded', { id: deadline.id, reason: 'Dormant' })
    expect((await p.refused('staff', 'tasks.save', { values: { title: 'y', deadlineId: deadline.id } })).code).toBe('conflict')
    // …but an existing link stays, showing the deadline's status.
    expect((await p.ok('staff', 'tasks.get', { id: t.id })).deadline?.status).toBe('not_needed')
  })

  it('closes and reopens tasks, recording who and when; cancelled is never open', async () => {
    const t = await p.ok('staff', 'tasks.save', { values: { title: 'File the return', clientId: alder } })
    const done = await p.ok('staff', 'tasks.setStatus', { id: t.id, status: 'done' })
    expect(done).toMatchObject({ status: 'done', doneBy: { id: staff.id }, doneAt: '2026-10-27T10:00:00.000Z' })
    expect((await p.ok('staff', 'tasks.list', {})).total).toBe(0)
    const closed = await p.ok('staff', 'tasks.list', { view: 'done' })
    expect(closed.rows.map((r) => r.title)).toEqual(['File the return'])
    const back = await p.ok('staff', 'tasks.setStatus', { id: t.id, status: 'in_progress' })
    expect(back).toMatchObject({ status: 'in_progress', doneAt: null, doneBy: null })
    const cancelled = await p.ok('staff', 'tasks.setStatus', { id: t.id, status: 'cancelled' })
    expect(cancelled.status).toBe('cancelled')
    expect((await p.ok('staff', 'tasks.summary', undefined)).open).toBe(0)
    expect(p.audit('tasks.setStatus').map((a) => a.summary)).toEqual(['Marked done: the task “File the return” for Alder Bakeries Ltd', 'Started: the task “File the return” for Alder Bakeries Ltd', 'Cancelled: the task “File the return” for Alder Bakeries Ltd'])
    // Saving the status through the form works the same way.
    const again = await p.ok('staff', 'tasks.save', { id: t.id, values: { status: 'done' } })
    expect(again.doneBy?.id).toBe(staff.id)
  })

  it('marks several done at once and gives several to someone', async () => {
    const a = await p.ok('manager', 'tasks.save', { values: { title: 'A', clientId: alder } })
    const b = await p.ok('manager', 'tasks.save', { values: { title: 'B', clientId: alder } })
    const c = await p.ok('manager', 'tasks.save', { values: { title: 'C', clientId: cedar, status: 'done' } })
    expect(await p.ok('manager', 'tasks.assign', { ids: [a.id, b.id], userId: staff.id })).toEqual({ changed: 2 })
    expect((await p.refused('manager', 'tasks.assign', { ids: [c.id], userId: staff.id })).field).toBe('userId')
    expect(await p.ok('manager', 'tasks.complete', { ids: [a.id, b.id, c.id] })).toEqual({ changed: 2 })
    expect((await p.ok('manager', 'tasks.list', { view: 'done' })).total).toBe(3)
    expect((await p.refused('manager', 'tasks.complete', { ids: [] })).field).toBe('ids')
  })

  it('scopes staff to their clients, tasks given to them and their own practice tasks', async () => {
    const theirs = await p.ok('manager', 'tasks.save', { values: { title: 'For staff', clientId: cedar, assigneeId: manager.id } })
    expect((await p.refused('staff', 'tasks.get', { id: theirs.id })).code).toBe('forbidden')
    await p.ok('manager', 'tasks.assign', { ids: [theirs.id], userId: partner.id })
    expect((await p.refused('staff', 'tasks.setStatus', { id: theirs.id, status: 'done' })).code).toBe('forbidden')
    const practiceTask = await p.ok('manager', 'tasks.save', { values: { title: 'Practice-wide', assigneeId: null } })
    expect((await p.ok('staff', 'tasks.list', {})).rows.map((r) => r.id)).not.toContain(practiceTask.id)
    expect((await p.ok('partner', 'tasks.list', {})).rows.map((r) => r.id)).toContain(practiceTask.id)
  })

  it('moves open tasks with a client given to someone else, and keeps hand-given ones', async () => {
    const follows = await p.ok('manager', 'tasks.save', { values: { title: 'Follows', clientId: alder, assigneeId: staff.id } })
    const stays = await p.ok('manager', 'tasks.save', { values: { title: 'Stays', clientId: alder, assigneeId: partner.id } })
    const nobody = await p.ok('manager', 'tasks.save', { values: { title: 'Nobody', clientId: alder, assigneeId: null } })
    const closed = await p.ok('manager', 'tasks.save', { values: { title: 'Closed', clientId: alder, assigneeId: staff.id, status: 'done' } })
    await p.ok('manager', 'clients.assign', { ids: [alder], userId: manager.id })
    const by = (id: number): number | null => (p.db.prepare('SELECT assignee_id FROM tasks WHERE id = ?').get(id) as { assignee_id: number | null }).assignee_id
    expect([by(follows.id), by(stays.id), by(nobody.id), by(closed.id)]).toEqual([manager.id, partner.id, manager.id, staff.id])
    expect(p.audit('tasks.followAssignment')[0].summary).toBe('2 open tasks went with the client to Morgan Manager')
  })

  it('counts for Home, and lists a client’s tasks', async () => {
    await p.ok('manager', 'tasks.save', { values: { title: 'Late', clientId: alder, dueDate: '2026-10-01', assigneeId: manager.id } })
    await p.ok('manager', 'tasks.save', { values: { title: 'Today', clientId: alder, dueDate: TODAY } })
    await p.ok('manager', 'tasks.save', { values: { title: 'Soon', clientId: cedar, dueDate: '2026-11-02' } })
    await p.ok('manager', 'tasks.save', { values: { title: 'Done', clientId: cedar, status: 'done' } })
    expect(await p.ok('manager', 'tasks.summary', undefined)).toEqual({ open: 3, overdue: 1, dueToday: 1, dueThisWeek: 2, mine: { open: 1, overdue: 1, dueToday: 0, dueThisWeek: 0 }, today: TODAY })
    const forAlder = await p.ok('staff', 'tasks.forClient', { clientId: alder })
    expect(forAlder.open.map((t) => t.title)).toEqual(['Late', 'Today'])
    expect((await p.ok('manager', 'tasks.forClient', { clientId: cedar })).done.map((t) => t.title)).toEqual(['Done'])
  })

  it('deletes a task (not a kept record) and stops a person being removed while tasks name them', async () => {
    const t = await p.ok('staff', 'tasks.save', { values: { title: 'Temporary', clientId: alder } })
    const links = await p.ok('partner', 'people.removalCheck', { id: staff.id })
    expect(links.links.map((l) => l.label)).toContain('1 task given to them')
    await p.ok('staff', 'tasks.delete', { id: t.id })
    expect((await p.refused('staff', 'tasks.get', { id: t.id })).code).toBe('not_found')
    expect(p.audit('tasks.delete')[0].summary).toBe('Deleted the task “Temporary” for Alder Bakeries Ltd')
  })

  it('is refused while read-only', async () => {
    const ro = practice({ readOnly: true })
    expect((await ro.refused('partner', 'tasks.save', { values: { title: 'x' } })).code).toBe('read_only')
    expect((await ro.as('partner').call('tasks.list', {})).ok).toBe(true)
  })
})
