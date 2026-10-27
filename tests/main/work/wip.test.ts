import { beforeEach, describe, expect, it } from 'vitest'
import { TODAY, manager, partner, practice, staff, type Practice } from './helpers'

describe('work in progress', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
  })

  it('records time at a rate and fixed fees in whole pence, by the person recording it', async () => {
    const time = await p.ok('staff', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-20', kind: 'time', description: 'Bookkeeping', service: 'bookkeeping', minutes: 90, ratePence: 12000 } })
    expect(time).toMatchObject({ valuePence: 18000, minutes: 90, ratePence: 12000, billable: true, person: { id: staff.id }, serviceLabel: 'Bookkeeping', invoice: null, can: { change: true, delete: false } })
    const fee = await p.ok('staff', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-21', kind: 'fee', description: 'Year-end accounts', valuePence: 150000, personId: null } })
    expect(fee).toMatchObject({ kind: 'fee', valuePence: 150000, minutes: null, ratePence: null, person: null })
    expect((await p.refused('staff', 'wip.save', { values: { clientId: alder, entryDate: TODAY, kind: 'time', description: 'x', ratePence: 100 } })).field).toBe('minutes')
    expect((await p.refused('staff', 'wip.save', { values: { clientId: alder, entryDate: TODAY, kind: 'time', description: 'x', minutes: 30 } })).field).toBe('ratePence')
    expect((await p.refused('staff', 'wip.save', { values: { clientId: alder, entryDate: TODAY, kind: 'fee', description: 'x' } })).field).toBe('valuePence')
    expect((await p.refused('staff', 'wip.save', { values: { clientId: alder, entryDate: TODAY, kind: 'fee', description: 'x', valuePence: 10.5 } })).field).toBe('valuePence')
    expect((await p.refused('staff', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-28', kind: 'fee', description: 'x', valuePence: 100 } })).message).toBe('The date can’t be in the future.')
    expect((await p.refused('staff', 'wip.save', { values: { clientId: cedar, entryDate: TODAY, kind: 'fee', description: 'x', valuePence: 100 } })).code).toBe('forbidden')
    expect(p.audit('wip.create')[0].summary).toBe('Recorded time of £180.00 for Alder Bakeries Ltd: Bookkeeping')
  })

  it('lists unbilled work with totals by client, scoped to the person, and the other views', async () => {
    await p.ok('staff', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-20', kind: 'time', description: 'Bookkeeping', minutes: 60, ratePence: 10000 } })
    await p.ok('staff', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-21', kind: 'fee', description: 'Write-off', valuePence: 5000, billable: false } })
    await p.ok('manager', 'wip.save', { values: { clientId: cedar, entryDate: '2026-09-01', kind: 'time', description: 'Advice', minutes: 30, ratePence: 20000 } })
    const everyone = await p.ok('manager', 'wip.list', {})
    expect(everyone.rows.map((r) => [r.client.name, r.valuePence])).toEqual([
      ['Alder Bakeries Ltd', 10000],
      ['Cedar Consulting Ltd', 10000]
    ])
    expect(everyone.totals).toEqual({ unbilledPence: 20000, unbilledMinutes: 90, unbilledEntries: 2, notBillablePence: 5000, billedPence: 0 })
    expect(everyone.byClient.map((c) => [c.client.name, c.unbilledPence, c.oldest])).toEqual([
      ['Alder Bakeries Ltd', 10000, '2026-10-20'],
      ['Cedar Consulting Ltd', 10000, '2026-09-01']
    ])
    expect(everyone.people.map((x) => x.name)).toEqual(['Morgan Manager', 'Sam Staff'])
    const mine = await p.ok('staff', 'wip.list', {})
    expect(mine.rows.map((r) => r.client.id)).toEqual([alder])
    expect(mine.totals.unbilledPence).toBe(10000)
    expect((await p.ok('manager', 'wip.list', { show: 'not_billable' })).rows.map((r) => r.description)).toEqual(['Write-off'])
    expect((await p.ok('manager', 'wip.list', { show: 'all' })).total).toBe(3)
    expect((await p.ok('manager', 'wip.list', { personId: staff.id })).total).toBe(1)
    expect((await p.ok('manager', 'wip.list', { search: 'advice' })).total).toBe(1)
    expect((await p.ok('manager', 'wip.list', { from: '2026-10-01' })).total).toBe(1)
    expect((await p.refused('staff', 'wip.list', { clientId: cedar })).code).toBe('forbidden')
    expect(await p.ok('manager', 'wip.summary', undefined)).toEqual({ unbilledPence: 20000, unbilledEntries: 2, clients: 2, oldestUnbilled: '2026-09-01' })
  })

  it('changes an unbilled entry, writes it off and back, and refuses changes once billed', async () => {
    const e = await p.ok('staff', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-20', kind: 'time', description: 'Bookkeeping', minutes: 60, ratePence: 10000 } })
    const changed = await p.ok('staff', 'wip.save', { id: e.id, values: { minutes: 120 } })
    expect(changed.valuePence).toBe(20000)
    expect(p.audit('wip.update')[0].summary).toBe('Changed the work in progress entry for Alder Bakeries Ltd (time, value)')
    expect(await p.ok('staff', 'wip.setBillable', { ids: [e.id], billable: false })).toEqual({ changed: 1 })
    expect((await p.ok('staff', 'wip.get', { id: e.id })).billable).toBe(false)
    expect(await p.ok('staff', 'wip.setBillable', { ids: [e.id], billable: true })).toEqual({ changed: 1 })
    const billed = await p.ok('staff', 'wip.bill', { clientId: alder, entryIds: [e.id] })
    expect(billed.invoice.status).toBe('draft')
    expect((await p.ok('staff', 'wip.get', { id: e.id })).invoice).toEqual({ id: billed.invoice.id, number: null, status: 'draft' })
    expect((await p.refused('staff', 'wip.save', { id: e.id, values: { minutes: 30 } })).code).toBe('conflict')
    expect((await p.refused('staff', 'wip.setBillable', { ids: [e.id], billable: false })).code).toBe('conflict')
    expect((await p.refused('partner', 'wip.delete', { id: e.id })).code).toBe('conflict')
    // Deleting the draft frees the work again.
    await p.ok('staff', 'invoices.delete', { id: billed.invoice.id })
    expect((await p.ok('staff', 'wip.get', { id: e.id })).invoice).toBeNull()
  })

  it('lets only a partner delete work in progress, and stops a client being deleted while it has some', async () => {
    const e = await p.ok('staff', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-20', kind: 'fee', description: 'Fee', valuePence: 100 } })
    expect((await p.refused('staff', 'wip.delete', { id: e.id })).message).toBe('Only a partner can delete work in progress.')
    expect((await p.refused('manager', 'wip.delete', { id: e.id })).message).toBe('Only a partner can delete work in progress.')
    const check = await p.ok('partner', 'clients.deleteCheck', { id: alder })
    expect(check.canDelete).toBe(false)
    expect(check.blockers.map((b) => b.label)).toContain('1 work in progress entry')
    expect((await p.ok('partner', 'people.removalCheck', { id: staff.id })).links.map((l) => l.label)).toContain('1 work in progress entry of theirs')
    await p.ok('partner', 'wip.delete', { id: e.id })
    expect(p.audit('wip.delete')[0].actor_name).toBe(partner.name)
    expect((await p.ok('partner', 'clients.deleteCheck', { id: alder })).canDelete).toBe(true)
  })
})
