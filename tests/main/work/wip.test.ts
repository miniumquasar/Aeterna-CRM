import { beforeEach, describe, expect, it } from 'vitest'
import { matches, words } from '@main/records/work/common'
import type { WipEntry } from '@shared/contracts/work'
import { TODAY, manager, partner, practice, staff, type Practice } from './helpers'

/** The search the list ran in JavaScript before P2.14, kept here as the rule SQL must agree with. */
const searchedInJs = (rows: WipEntry[], search: string): number[] =>
  rows.filter((r) => matches([r.description, r.client.name, r.client.code, r.serviceLabel ?? '', r.person?.name ?? '', r.invoice?.number ?? ''].join(' '), words(search))).map((r) => r.id)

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

  it('searches in SQL exactly as the old JavaScript filter did: description, client, service label, who did it and invoice number', async () => {
    const save = (clientId: number, description: string, service: string | null, personId: number | null): Promise<WipEntry> =>
      p.ok('manager', 'wip.save', { values: { clientId, entryDate: '2026-10-20', kind: 'fee', description, service, valuePence: 100, personId } })
    const billed = await save(alder, 'Year-end (draft)', 'ct600', null)
    await save(alder, 'Café review – Q3', 'accounts', staff.id)
    await save(alder, 'Nothing special', null, staff.id)
    // Keys from outside SERVICE_KINDS, which only an older import or a direct call stores.
    await save(cedar, 'Advice on R&D claims', 'old_import-key', manager.id)
    await save(cedar, 'Payroll run', '_', null)
    await save(cedar, 'Tidy up', '-_-', manager.id)
    const draft = await p.ok('manager', 'wip.bill', { clientId: alder, entryIds: [billed.id] })
    await p.ok('manager', 'invoices.issue', { id: draft.invoice.id })

    const all = (await p.ok('manager', 'wip.list', { show: 'all' })).rows
    expect(all).toHaveLength(6)
    const ids = (search: string): Promise<number[]> => p.ok('manager', 'wip.list', { show: 'all', search }).then((l) => l.rows.map((r) => r.id))
    const code = all.find((r) => r.client.id === cedar)?.client.code ?? ''
    const searches = ['café', 'CAFÉ', 'cafe', 'q3', 'annual accounts', 'accounts annual', 'corporation tax', 'old import', 'import key', 'old_import-key', 'service', 'r&d', 'r d', 'morgan', 'sam staff', 'inv-0001', 'inv 0001', '0001', code, code.toLowerCase(), 'alder bak', 'cedar advice', 'ltd', 'draft', 'year end', 'nothing', 'zzz', '', '  –  ']
    for (const search of searches) expect(await ids(search), search).toEqual(searchedInJs(all, search))
    // Not vacuous: each part of the entry is found.
    expect((await ids('annual accounts')).length).toBe(1)
    expect((await ids('corporation tax')).length).toBe(1)
    expect((await ids('import key')).length).toBe(1)
    expect((await ids('service')).length).toBe(2)
    expect((await ids('inv 0001')).length).toBe(1)
    expect((await ids('morgan')).length).toBe(2)
    expect((await ids(code)).length).toBe(3)
    expect(await ids('zzz')).toEqual([])
  })

  it('counts and pages in SQL: 20,050 matching entries total 20,050, and page 2 starts where page 1 ends', async () => {
    const fill = p.db.prepare(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
      INSERT INTO wip_entries (client_id, entry_date, kind, description, service, value_pence, billable)
      SELECT ?, date('2026-10-27', '-' || (i % 400) || ' days'), 'fee', ? || ' ' || i, ?, 100, 1 FROM n`)
    fill.run(20_050, alder, 'Monthly bookkeeping', 'bookkeeping')
    fill.run(30, cedar, 'Advice', 'tax_advice')
    const expected = (offset: number, limit: number): number[] =>
      p.db.prepare("SELECT id FROM wip_entries WHERE description LIKE 'Monthly bookkeeping %' ORDER BY entry_date DESC, id DESC LIMIT ? OFFSET ?").pluck().all(limit, offset) as number[]

    const first = await p.ok('manager', 'wip.list', { search: 'bookkeeping', limit: 2000 })
    expect(first.total).toBe(20_050)
    expect(first.rows.map((r) => r.id)).toEqual(expected(0, 2000))
    const second = await p.ok('manager', 'wip.list', { search: 'bookkeeping', limit: 2000, offset: 2000 })
    expect(second.total).toBe(20_050)
    expect(second.rows.map((r) => r.id)).toEqual(expected(2000, 2000))
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(4000)
    const last = await p.ok('manager', 'wip.list', { search: 'bookkeeping', limit: 2000, offset: 20_000 })
    expect(last.rows.map((r) => r.id)).toEqual(expected(20_000, 2000))
    expect(last.rows).toHaveLength(50)
    expect(await p.ok('manager', 'wip.list', { search: 'bookkeeping', offset: 20_050 })).toMatchObject({ rows: [], total: 20_050 })

    // The service label is searched in SQL; the view, the scope and the totals still hold.
    expect((await p.ok('manager', 'wip.list', { search: 'tax advice' })).total).toBe(30)
    const everything = await p.ok('manager', 'wip.list', { show: 'all' })
    expect(everything.total).toBe(20_080)
    expect(everything.rows).toHaveLength(500)
    expect(everything.totals).toMatchObject({ unbilledEntries: 20_080, unbilledPence: 2_008_000 })
    expect((await p.ok('manager', 'wip.list', { show: 'billed' })).total).toBe(0)
    const mine = await p.ok('staff', 'wip.list', { search: 'bookkeeping', limit: 10, offset: 10 })
    expect(mine.total).toBe(20_050)
    expect(mine.rows.map((r) => r.id)).toEqual(expected(10, 10))
    expect((await p.ok('staff', 'wip.list', { search: 'advice' })).total).toBe(0)
    expect((await p.refused('manager', 'wip.list', { offset: -1 })).field).toBe('offset')
  })
  it('bills every unbilled, billable entry for a client in one step: 2,500 entries all go on the draft, with one audit entry (R-05)', async () => {
    const fill = p.db.prepare(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
      INSERT INTO wip_entries (client_id, entry_date, kind, description, service, value_pence, billable)
      SELECT ?, date('2026-10-27', '-' || (i % 400) || ' days'), 'fee', ? || ' ' || i, ?, 100, ? FROM n`)
    fill.run(2_500, alder, 'Monthly bookkeeping', 'bookkeeping', 1)
    fill.run(3, alder, 'Written off', 'bookkeeping', 0)
    fill.run(4, cedar, 'Advice', 'tax_advice', 1)
    const earlier = await p.ok('manager', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-20', kind: 'fee', description: 'Already billed', valuePence: 999 } })
    await p.ok('manager', 'wip.bill', { clientId: alder, entryIds: [earlier.id] })
    const audits = p.audit('wip.bill').length

    // One line per entry can't hold 2,500 lines, so nothing is billed and the reason is given.
    expect((await p.refused('manager', 'wip.bill', { clientId: alder, allUnbilled: true })).message).toBe('An invoice can have at most 200 lines.')
    expect(p.db.prepare('SELECT count(*) FROM wip_entries WHERE client_id = ? AND invoice_id IS NULL AND billable = 1').pluck().get(alder)).toBe(2_500)

    const billed = await p.ok('manager', 'wip.bill', { clientId: alder, allUnbilled: true, groupBy: 'service' })
    const onDraft = p.db.prepare('SELECT id FROM wip_entries WHERE invoice_id = ? ORDER BY id').pluck().all(billed.invoice.id) as number[]
    expect(onDraft).toHaveLength(2_500)
    expect(billed.invoice.netPence).toBe(250_000)
    expect(billed.note).toBe('2500 entries are on the draft. Check the lines, then issue it.')
    // The not-billable entries, the entry already on another draft and the other client's work are left alone.
    expect(p.db.prepare('SELECT count(*) FROM wip_entries WHERE client_id = ? AND invoice_id IS NULL').pluck().get(alder)).toBe(3)
    expect((await p.ok('manager', 'wip.get', { id: earlier.id })).invoice?.id).not.toBe(billed.invoice.id)
    expect(p.db.prepare('SELECT count(*) FROM wip_entries WHERE client_id = ? AND invoice_id IS NULL').pluck().get(cedar)).toBe(4)
    const audit = p.audit('wip.bill')
    expect(audit).toHaveLength(audits + 1)
    expect(audit.some((a) => a.summary === 'Billed 2500 work in progress entries (£2,500.00) onto a draft invoice for Alder Bakeries Ltd')).toBe(true)

    // Nothing left to bill; a staff member can't bill a client outside their scope; the two ways can't be mixed.
    expect((await p.refused('manager', 'wip.bill', { clientId: alder, allUnbilled: true })).code).toBe('conflict')
    expect((await p.refused('staff', 'wip.bill', { clientId: cedar, allUnbilled: true })).code).toBe('forbidden')
    expect((await p.refused('manager', 'wip.bill', { clientId: cedar, allUnbilled: true, entryIds: [earlier.id] } as never)).field).toBe('entryIds')
    expect((await p.refused('manager', 'wip.bill', { clientId: cedar, allUnbilled: 'yes' as never })).field).toBe('allUnbilled')
  })
})
