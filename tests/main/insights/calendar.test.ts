/**
 * The calendar (records/insights/calendar.ts): open deadlines and tasks in a
 * range of days, from the same lists as Deadlines and Tasks, and the range
 * checked.
 */
import { describe, expect, it } from 'vitest'
import { local, manager, practice, staff } from './helpers'

describe('the calendar', () => {
  it('gives the deadlines and tasks due in the range, scoped to the person', async () => {
    const p = practice()
    const alpha = await p.client('Alpha Ltd', { assignedToId: staff.id })
    const gamma = await p.client('Gamma Ltd', { assignedToId: manager.id })
    p.deadline(alpha, 'vat_return', -3)
    p.deadline(alpha, 'accounts', 4)
    p.deadline(gamma, 'ct600', 4)
    p.deadline(alpha, 'p11d', 40)
    await p.task({ title: 'In range', clientId: alpha, assigneeId: staff.id, dueDate: local(1) })
    await p.task({ title: 'Out of range', clientId: alpha, assigneeId: staff.id, dueDate: local(40) })
    await p.task({ title: 'No date', clientId: alpha, assigneeId: staff.id })
    const r = await p.ok('partner', 'calendar.range', { from: local(-7), to: local(7) })
    expect(r).toMatchObject({ from: local(-7), to: local(7), today: local(0) })
    expect(r.deadlines.map((d) => [d.kindLabel, d.client.name, d.daysLeft])).toEqual([
      ['VAT return', 'Alpha Ltd', -3],
      ['Annual accounts', 'Alpha Ltd', 4],
      ['Corporation Tax return', 'Gamma Ltd', 4]
    ])
    expect(r.tasks.map((t) => t.title)).toEqual(['In range'])
    const mine = await p.ok('staff', 'calendar.range', { from: local(-7), to: local(7) })
    expect(mine.deadlines.map((d) => d.client.name)).toEqual(['Alpha Ltd', 'Alpha Ltd'])
  })

  it('refuses a range it can’t read', async () => {
    const p = practice()
    expect(await p.refused('partner', 'calendar.range', { from: 'soon' as never, to: local(1) })).toMatchObject({ code: 'invalid', field: 'from' })
    expect(await p.refused('partner', 'calendar.range', { from: local(1), to: local(0) })).toMatchObject({ code: 'invalid', field: 'to' })
    expect(await p.refused('partner', 'calendar.range', { from: local(0), to: local(63) })).toMatchObject({ code: 'invalid', field: 'to' })
    expect((await p.ok('partner', 'calendar.range', { from: local(0), to: local(62) })).deadlines).toEqual([])
  })
})
