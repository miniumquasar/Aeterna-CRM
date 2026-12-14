import { beforeEach, describe, expect, it } from 'vitest'
import { matches, words } from '@main/records/work/common'
import type { PersonRef } from '@shared/contracts/clients'
import type { TaskFacets, TaskGroup, TaskListQuery, TaskPriority, TaskRow } from '@shared/contracts/work'
import { taskGroup } from '@shared/domain/work'
import { TODAY, manager, partner, practice, staff, type Practice } from './helpers'

const GROUP_ORDER: Record<TaskGroup, number> = { overdue: 0, today: 1, week: 2, later: 3, none: 4 }
const PRIORITY_ORDER: Record<TaskPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 }

/** The order open tasks were sorted in JavaScript before P2.15: by group, then due date, then priority. */
const soonestFirst = (a: { group: TaskGroup; dueDate: string | null; priority: TaskPriority; id: number }, b: typeof a): number =>
  GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
  (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') ||
  PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
  a.id - b.id

/**
 * The Tasks screen's list as it was worked out in JavaScript before P2.15,
 * from every task in the view, kept here as the rule SQL must agree with.
 */
function listedInJs(all: TaskRow[], view: 'open' | 'done', actorId: number, f: TaskListQuery): { ids: number[]; facets: TaskFacets } {
  const query = words(f.search ?? '')
  const withAssignee = (r: TaskRow): boolean =>
    f.assignee === undefined || f.assignee === null ? true : f.assignee === 'me' ? r.assignee?.id === actorId : f.assignee === 'unassigned' ? r.assignee === null : r.assignee?.id === f.assignee
  const base = all.filter(
    (r) => matches([r.title, r.notes ?? '', r.client?.name ?? '', r.client?.code ?? '', r.deadline?.kindLabel ?? ''].join(' '), query) && (!f.priority || r.priority === f.priority)
  )
  const facets: TaskFacets = { groups: { overdue: 0, today: 0, week: 0, later: 0, none: 0 }, mine: 0, unassigned: 0, people: [] }
  const people = new Map<number, PersonRef & { count: number }>()
  for (const r of base) {
    if (view === 'open' && withAssignee(r)) facets.groups[r.group] += 1
    if (r.assignee) {
      const who = people.get(r.assignee.id) ?? { ...r.assignee, count: 0 }
      who.count += 1
      people.set(who.id, who)
      if (r.assignee.id === actorId) facets.mine += 1
    } else facets.unassigned += 1
  }
  facets.people = [...people.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'))
  const rows = base.filter(withAssignee)
  return { ids: (view === 'open' ? [...rows].sort(soonestFirst) : rows).map((r) => r.id), facets }
}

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

  it('keeps its deadline when the rules stop giving it: the row is retired, not deleted, and comes back on the same id with the task still linked (C15.3c)', async () => {
    type AccountsRow = { id: number; period_end: string; status: string; rule: string; not_needed_reason: string | null }
    const accountsRows = (): AccountsRow[] =>
      p.db.prepare("SELECT id, period_end, status, rule, not_needed_reason FROM deadlines WHERE client_id = ? AND kind = 'accounts' ORDER BY period_end").all(alder) as AccountsRow[]
    const setAccounts = async (on: boolean): Promise<void> => {
      if (on) {
        await p.ok('partner', 'clients.saveService', { clientId: alder, values: { service: 'accounts', frequency: 'annual' } })
        return
      }
      const services = await p.ok('partner', 'clients.services', { clientId: alder })
      await p.ok('partner', 'clients.removeService', { id: services.find((s) => s.service === 'accounts')!.id })
    }
    const linkOf = (taskId: number): number | null => (p.db.prepare('SELECT deadline_id FROM tasks WHERE id = ?').get(taskId) as { deadline_id: number | null }).deadline_id
    const [linked, ...others] = accountsRows()
    expect(others.length).toBeGreaterThan(0)
    const t = await p.ok('staff', 'tasks.save', { values: { title: 'Prepare the accounts', deadlineId: linked.id } })

    await setAccounts(false)
    // Kept as not needed, on the same id, with the old rule kept; the rows no task links to are deleted.
    expect(accountsRows()).toEqual([
      {
        id: linked.id,
        period_end: linked.period_end,
        status: 'not_needed',
        rule: `retired:${linked.rule}`,
        not_needed_reason: 'No longer applies: the client’s services, dates or registers no longer give it. Kept, not deleted, because it has a task linked to it.'
      }
    ])
    expect(linkOf(t.id)).toBe(linked.id)
    // The task still shows its deadline, as not needed, and is still found by it.
    const kept = await p.ok('staff', 'tasks.get', { id: t.id })
    expect(kept).toMatchObject({ status: 'open', client: { id: alder }, deadline: { id: linked.id, kindLabel: 'Annual accounts', status: 'not_needed' } })
    expect((await p.ok('staff', 'tasks.list', { search: 'annual accounts' })).rows.map((r) => r.id)).toEqual([t.id])

    await setAccounts(true)
    const back = accountsRows()
    expect(back.find((r) => r.period_end === linked.period_end)).toEqual({ ...linked, not_needed_reason: null })
    expect(back.map((r) => r.period_end)).toEqual([linked, ...others].map((r) => r.period_end))
    expect(linkOf(t.id)).toBe(linked.id)
    expect((await p.ok('staff', 'tasks.get', { id: t.id })).deadline).toMatchObject({ id: linked.id, status: 'open' })

    // Once the task is deleted nothing holds the row, so it goes with the service like the others.
    await p.ok('staff', 'tasks.delete', { id: t.id })
    await setAccounts(false)
    expect(accountsRows()).toEqual([])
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

  it('searches, filters and counts in SQL exactly as the old JavaScript did: title, notes, client, deadline, priority and person', async () => {
    const otherDeadline = (title: string | null, periodEnd: string): number =>
      Number(
        p.db
          .prepare("INSERT INTO deadlines (client_id, kind, period_end, title, due_date, basis, origin) VALUES (?, 'other', ?, ?, '2026-12-31', 'Agreed with the client', 'manual')")
          .run(cedar, periodEnd, title).lastInsertRowid
      )
    const grant = otherDeadline('Grant claim (R&D)', '2026-06-30')
    const untitled = otherDeadline(null, '2026-07-31')
    const blank = otherDeadline('', '2026-08-31')
    const accounts = (p.db.prepare("SELECT id FROM deadlines WHERE client_id = ? AND kind = 'accounts' ORDER BY due_date LIMIT 1").get(alder) as { id: number }).id
    const save = (title: string, values: Record<string, unknown> = {}): Promise<TaskRow> => p.ok('manager', 'tasks.save', { values: { title, assigneeId: null, ...values } })
    await save('Chase the bank statements', { clientId: alder, dueDate: '2026-10-30', assigneeId: staff.id, notes: 'Café receipts – Q3' })
    await save('Prepare the accounts', { deadlineId: accounts, dueDate: '2026-10-20', priority: 'urgent', assigneeId: staff.id })
    await save('Draft the claim', { deadlineId: grant, dueDate: TODAY, priority: 'high', assigneeId: manager.id })
    await save('Ask about the other one', { deadlineId: untitled, dueDate: '2026-11-03', assigneeId: partner.id })
    await save('Blank title deadline', { deadlineId: blank, priority: 'low' })
    await save('Renew the software', { notes: 'Annual licence (No. 2)', dueDate: '2026-11-04' })
    await save('Review the fee letter', { clientId: cedar, dueDate: '2026-10-20', priority: 'high', assigneeId: manager.id })
    await save('Same day, lower priority', { clientId: cedar, dueDate: '2026-10-20', priority: 'low' })
    await save('Same day, same priority', { clientId: cedar, dueDate: '2026-10-20', priority: 'high' })
    await save('Filed VAT', { clientId: alder, status: 'done', assigneeId: staff.id })
    await save('Old R&D note', { clientId: cedar, status: 'cancelled', notes: 'Café' })
    await save('Practice newsletter', { status: 'done', assigneeId: manager.id })

    const searches = ['', '  –  ', 'café', 'CAFÉ', 'cafe', 'q3', 'annual accounts', 'accounts annual', 'grant claim', 'r&d', 'r d', 'other deadline', 'other', 'no 2', 'licence', 'alder bak', 'cedar fee', 'ltd', 'the', 'vat', 'zzz']
    const filters: TaskListQuery[] = [{}, { assignee: 'me' }, { assignee: 'unassigned' }, { assignee: staff.id }, { assignee: manager.id }, { priority: 'high' }, { priority: 'low', assignee: 'unassigned' }]
    let found = 0
    for (const [role, actor] of [['manager', manager], ['staff', staff]] as const) {
      for (const view of ['open', 'done'] as const) {
        const all = (await p.ok(role, 'tasks.list', { view, limit: 2000 })).rows
        for (const filter of filters) {
          for (const search of searches) {
            const got = await p.ok(role, 'tasks.list', { view, ...filter, search })
            const want = listedInJs(all, view, actor.id, { ...filter, search })
            const label = JSON.stringify({ role, view, ...filter, search })
            expect(got.rows.map((r) => r.id), label).toEqual(want.ids)
            expect(got.total, label).toBe(want.ids.length)
            expect(got.facets, label).toEqual(want.facets)
            found += got.total
          }
        }
      }
    }
    expect(found).toBeGreaterThan(100)
    // Not vacuous: each part of a task is found, and the deadline is named as the screen names it.
    const titles = async (search: string, view: 'open' | 'done' = 'open'): Promise<string[]> => (await p.ok('manager', 'tasks.list', { view, search })).rows.map((r) => r.title)
    expect(await titles('annual accounts')).toEqual(['Prepare the accounts'])
    expect(await titles('annual')).toEqual(['Prepare the accounts', 'Renew the software'])
    expect(await titles('grant claim r d')).toEqual(['Draft the claim'])
    expect(await titles('other deadline')).toEqual(['Ask about the other one', 'Blank title deadline'])
    expect(await titles('café')).toEqual(['Chase the bank statements'])
    expect(await titles('café', 'done')).toEqual(['Old R&D note'])
    // A deadline brings its client; the same day sorts by priority, then the order they were added.
    expect(await titles('cedar')).toEqual(['Review the fee letter', 'Same day, same priority', 'Same day, lower priority', 'Draft the claim', 'Ask about the other one', 'Blank title deadline'])
  })

  it('counts, groups and pages in SQL: 20,050 matching tasks total 20,050, and page 2 starts where page 1 ends', async () => {
    const fill = p.db.prepare(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
      INSERT INTO tasks (client_id, title, assignee_id, due_date, priority, status, done_at)
      SELECT ?, ? || ' ' || i,
        CASE i % 3 WHEN 0 THEN ? WHEN 1 THEN NULL ELSE ? END,
        CASE WHEN i % 7 = 0 THEN NULL ELSE date('2026-10-27', ((i % 40) - 10) || ' days') END,
        CASE i % 4 WHEN 0 THEN 'urgent' WHEN 1 THEN 'high' WHEN 2 THEN 'normal' ELSE 'low' END,
        ?, CASE WHEN ? = 'done' THEN '2026-10-' || printf('%02d', 1 + i % 26) || 'T09:00:00.000Z' END
      FROM n`)
    fill.run(20_050, alder, 'Monthly bookkeeping', staff.id, manager.id, 'open', 'open')
    fill.run(30, cedar, 'Advice call', staff.id, manager.id, 'open', 'open')
    fill.run(2_050, alder, 'Bookkeeping filed', staff.id, manager.id, 'done', 'done')
    type Stored = { id: number; dueDate: string | null; priority: TaskPriority; assignee: number | null; group: TaskGroup }
    const stored = (p.db.prepare("SELECT id, due_date AS dueDate, priority, assignee_id AS assignee FROM tasks WHERE title LIKE 'Monthly bookkeeping %'").all() as Stored[]).map((r) => ({
      ...r,
      group: taskGroup(r.dueDate, TODAY)
    }))
    const soonest = [...stored].sort(soonestFirst).map((r) => r.id)
    const page = (offset: number, limit: number): number[] => soonest.slice(offset, offset + limit)

    const first = await p.ok('manager', 'tasks.list', { search: 'bookkeeping', limit: 2000 })
    expect(first.total).toBe(20_050)
    expect(first.rows.map((r) => r.id)).toEqual(page(0, 2000))
    const second = await p.ok('manager', 'tasks.list', { search: 'bookkeeping', limit: 2000, offset: 2000 })
    expect(second.total).toBe(20_050)
    expect(second.rows.map((r) => r.id)).toEqual(page(2000, 2000))
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(4000)
    const last = await p.ok('manager', 'tasks.list', { search: 'bookkeeping', limit: 2000, offset: 20_000 })
    expect(last.rows.map((r) => r.id)).toEqual(page(20_000, 2000))
    expect(last.rows).toHaveLength(50)
    expect(await p.ok('manager', 'tasks.list', { search: 'bookkeeping', offset: 20_050 })).toMatchObject({ rows: [], total: 20_050 })

    // The chips' counts come from GROUP BY over every match, not the page.
    const count = (test: (r: Stored) => boolean): number => stored.filter(test).length
    expect(first.facets.groups).toEqual({
      overdue: count((r) => r.group === 'overdue'),
      today: count((r) => r.group === 'today'),
      week: count((r) => r.group === 'week'),
      later: count((r) => r.group === 'later'),
      none: count((r) => r.group === 'none')
    })
    expect(Object.values(first.facets.groups).reduce((a, b) => a + b, 0)).toBe(20_050)
    expect(first.facets.unassigned).toBe(count((r) => r.assignee === null))
    expect(first.facets.people).toEqual([
      { id: manager.id, name: manager.name, count: count((r) => r.assignee === manager.id) },
      { id: staff.id, name: staff.name, count: count((r) => r.assignee === staff.id) }
    ])
    expect(first.facets.mine).toBe(count((r) => r.assignee === manager.id))

    // The assignee filter is SQL too: the total, the groups and the page follow it; the person chips don't.
    const mine = await p.ok('staff', 'tasks.list', { search: 'bookkeeping', assignee: 'me', limit: 100, offset: 100 })
    const staffs = soonest.filter((id) => stored.find((r) => r.id === id)?.assignee === staff.id)
    expect(mine.total).toBe(staffs.length)
    expect(mine.rows.map((r) => r.id)).toEqual(staffs.slice(100, 200))
    expect(Object.values(mine.facets.groups).reduce((a, b) => a + b, 0)).toBe(staffs.length)
    expect(mine.facets.mine).toBe(staffs.length)
    expect(mine.facets.unassigned).toBe(first.facets.unassigned)
    expect((await p.ok('manager', 'tasks.list', { search: 'bookkeeping', assignee: 'unassigned', priority: 'urgent' })).total).toBe(count((r) => r.assignee === null && r.priority === 'urgent'))

    // The done view pages newest first; the scope still holds.
    const done = await p.ok('manager', 'tasks.list', { view: 'done', search: 'bookkeeping', limit: 1000, offset: 1000 })
    const newest = p.db.prepare("SELECT id FROM tasks WHERE title LIKE 'Bookkeeping filed %' ORDER BY done_at DESC, id DESC LIMIT 1000 OFFSET 1000").pluck().all() as number[]
    expect(done.total).toBe(2_050)
    expect(done.rows.map((r) => r.id)).toEqual(newest)
    expect(done.facets.groups).toEqual({ overdue: 0, today: 0, week: 0, later: 0, none: 0 })
    expect((await p.ok('manager', 'tasks.list', {})).total).toBe(20_080)
    expect((await p.ok('staff', 'tasks.list', { search: 'advice' })).total).toBe(10)
    expect((await p.refused('manager', 'tasks.list', { offset: -1 })).field).toBe('offset')
  })

  it('is refused while read-only', async () => {
    const ro = practice({ readOnly: true })
    expect((await ro.refused('partner', 'tasks.save', { values: { title: 'x' } })).code).toBe('read_only')
    expect((await ro.as('partner').call('tasks.list', {})).ok).toBe(true)
  })
})
