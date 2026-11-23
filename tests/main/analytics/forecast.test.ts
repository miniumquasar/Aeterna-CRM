/**
 * Forecast (records/analytics/forecast.ts): deadlines by month, kind of work
 * and person; tasks and unbilled work in progress; the billing the recorded
 * fees add up to, in exact pence; money owed, falling due and received; and
 * who sees what. Made-up data only.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { forecast, monthlyShare, monthsFrom, readForecastQuery } from '@main/records/analytics'
import { day, manager, NOW, partner, practice, staff, TODAY, type Practice } from './helpers'

describe('months and money arithmetic', () => {
  it('names the months from this one, across a year end', () => {
    expect(monthsFrom(2026 * 12 + 9, 4)).toEqual([
      { key: '2026-10', label: 'Oct 2026' },
      { key: '2026-11', label: 'Nov 2026' },
      { key: '2026-12', label: 'Dec 2026' },
      { key: '2027-01', label: 'Jan 2027' }
    ])
  })

  it('shares a yearly amount over the months so any twelve in a row add up exactly', () => {
    for (const yearly of [0, 1, 11, 12, 13, 99_999, 120_000, 123_457, 1_000_000_007]) {
      for (let start = 0; start < 12; start++) {
        let total = 0
        for (let i = 0; i < 12; i++) total += monthlyShare(yearly, (start + i) % 12)
        expect([yearly, start, total]).toEqual([yearly, start, yearly])
      }
      for (let m = 0; m < 12; m++) expect(Number.isInteger(monthlyShare(yearly, m))).toBe(true)
    }
  })

  it('accepts 3, 6 or 12 months, and whose work in the known forms only', () => {
    expect(readForecastQuery(undefined)).toEqual({ whose: 'everyone', months: 12 })
    expect(readForecastQuery({ whose: 'person:4', months: 3 })).toEqual({ whose: 'person:4', months: 3 })
    expect(() => readForecastQuery({ months: 5 })).toThrow('Choose 3, 6 or 12 months ahead.')
    expect(() => readForecastQuery({ months: '12' })).toThrow('Choose 3, 6 or 12 months ahead.')
    for (const whose of ['someone', 'person:', 'person:x', 'person:0', 42]) expect(() => readForecastQuery({ whose })).toThrow('Choose whose work to show.')
  })
})

describe('workload', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    // Alder's year end was 31 Dec 2025: accounts due 30 Sep 2026 (overdue), CT payment 1 Oct 2026 (overdue), CT600 31 Dec 2026.
    p.setNow(new Date('2026-09-20T10:00:00Z'))
    alder = await p.client('Alder Ltd', { yearEnd: { month: 12, day: 31 }, assignedToId: staff.id }, ['accounts', 'ct600'])
    p.setNow(NOW)
    // Cedar: VAT quarterly on stagger 1 (quarter to 31 Dec, due 7 Feb), unassigned.
    cedar = await p.client('Cedar Ltd', { vatStagger: '1' }, ['vat'])
  })

  it('counts deadlines by month, by kind of work and by person, with the overdue ones apart', () => {
    const f = forecast(p.db, partner, { months: 6 }, NOW)
    const w = f.workload
    expect(f.months.map((m) => m.key)).toEqual(['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03'])
    expect(w.overdue).toBe(2)
    expect(w.oldestOverdueDays).toBe(27)
    // Cedar's VAT quarters to 30 Sep and 31 Dec fall due 7 Nov and 7 Feb; Alder's CT600 on 31 Dec.
    expect(w.byMonth).toEqual([0, 1, 1, 0, 1, 0])
    expect(w.busiest).toEqual({ key: '2026-11', label: 'Nov 2026', count: 1 })
    expect(w.byKind.map((o) => [o.kind, o.overdue, o.total])).toEqual([
      ['vat_return', 0, 2],
      ['accounts', 1, 1],
      ['ct_payment', 1, 1],
      ['ct600', 0, 1]
    ])
    expect(w.byPerson.map((x) => [x.person?.name ?? null, x.overdue, x.total])).toEqual([
      ['Sam Staff', 2, 3],
      [null, 0, 2]
    ])
    expect(f.scope).toBe('practice')
    expect(f.notes.map((n) => n.code)).toEqual(['unassigned', 'no_fees', 'no_invoices'])
    expect(f.notes[0].text).toBe('2 deadlines of these 5 are nobody’s yet. Assign clients to people (Clients: tick them, then Assign) to see who is busy when.')
    expect(f.people.map((x) => x.name)).toEqual(['Morgan Manager', 'Pat Partner', 'Sam Staff'])
  })

  it('narrows to one person’s work, nobody’s, or your own', () => {
    expect(forecast(p.db, partner, { whose: `person:${staff.id}` }, NOW).workload.byPerson.map((x) => x.person?.name)).toEqual(['Sam Staff'])
    expect(forecast(p.db, partner, { whose: 'unassigned', months: 6 }, NOW).workload.byMonth).toEqual([0, 1, 0, 0, 1, 0])
    expect(forecast(p.db, manager, { whose: 'mine' }, NOW).workload.overdue).toBe(0)
    expect(forecast(p.db, partner, { whose: 'unassigned' }, NOW).notes.map((n) => n.code)).not.toContain('unassigned')
  })

  it('shows staff their own clients only, with nothing about anyone else', () => {
    const f = forecast(p.db, staff, { months: 6 }, NOW)
    expect(f.scope).toBe('own')
    expect(f.people).toEqual([])
    expect(f.workload.overdue).toBe(2)
    expect(f.workload.byMonth).toEqual([0, 0, 1, 0, 0, 0])
    expect(f.notes.map((n) => n.code)).not.toContain('unassigned')
  })

  it('counts open tasks by month and unbilled work in progress by person', async () => {
    await p.ok('partner', 'tasks.save', { values: { title: 'Late', clientId: alder, dueDate: day(-3), assigneeId: staff.id } })
    await p.ok('partner', 'tasks.save', { values: { title: 'This month', clientId: alder, dueDate: day(2), assigneeId: staff.id, status: 'in_progress' } })
    await p.ok('partner', 'tasks.save', { values: { title: 'Later', clientId: alder, dueDate: '2026-12-02', assigneeId: staff.id } })
    await p.ok('partner', 'tasks.save', { values: { title: 'Someone else', clientId: cedar, dueDate: '2026-12-03', assigneeId: manager.id } })
    await p.ok('partner', 'tasks.save', { values: { title: 'No date', clientId: alder } })
    const done = await p.ok('partner', 'tasks.save', { values: { title: 'Done', clientId: alder, dueDate: day(-1), assigneeId: staff.id } })
    await p.ok('partner', 'tasks.complete', { ids: [done.id] } as never)
    await p.ok('partner', 'wip.save', { values: { clientId: alder, entryDate: day(-20), kind: 'time', description: 'Accounts prep', minutes: 120, ratePence: 9_000, personId: staff.id } })
    await p.ok('partner', 'wip.save', { values: { clientId: alder, entryDate: day(-2), kind: 'fee', description: 'Advice', valuePence: 25_000, personId: staff.id } })
    await p.ok('partner', 'wip.save', { values: { clientId: cedar, entryDate: day(-5), kind: 'fee', description: 'Set-up', valuePence: 10_000, personId: manager.id } })
    await p.ok('partner', 'wip.save', { values: { clientId: cedar, entryDate: day(-5), kind: 'fee', description: 'Not billable', valuePence: 99_000, billable: false, personId: manager.id } })

    const f = forecast(p.db, partner, { months: 3 }, NOW)
    expect(f.workload.tasks).toEqual({ open: 5, overdue: 1, byMonth: [1, 0, 2], undated: 1 })
    expect(f.workload.wip).toMatchObject({ unbilledPence: 18_000 + 25_000 + 10_000, entries: 3, clients: 2, oldest: day(-20) })
    expect(f.workload.wip.byPerson.map((x) => [x.person?.name, x.entries, x.pence, x.oldest])).toEqual([
      ['Sam Staff', 2, 43_000, day(-20)],
      ['Morgan Manager', 1, 10_000, day(-5)]
    ])
    // One person's: their tasks and the work they did.
    const theirs = forecast(p.db, partner, { whose: `person:${staff.id}`, months: 3 }, NOW)
    expect(theirs.workload.tasks).toEqual({ open: 3, overdue: 1, byMonth: [1, 0, 1], undated: 0 })
    expect(theirs.workload.wip).toMatchObject({ unbilledPence: 43_000, entries: 2, clients: 1 })
    // Staff: their own clients' tasks and work.
    const mine = forecast(p.db, staff, { months: 3 }, NOW)
    expect(mine.workload.tasks).toEqual({ open: 4, overdue: 1, byMonth: [1, 0, 1], undated: 1 })
    expect(mine.workload.wip.byPerson.map((x) => x.person?.name)).toEqual(['Sam Staff'])
  })
})

describe('the year in progress (C15.8b, OD-46)', () => {
  const vatRows = (p: Practice, clientId: number): string[][] =>
    (p.db.prepare("SELECT period_end, due_date FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end").all(clientId) as Array<{ period_end: string; due_date: string }>).map((r) => [r.period_end, r.due_date])

  it('leaves the forecast for 3, 6 and 12 months as it was', async () => {
    const p = practice()
    // Year end 31 Mar: the year to 31 Mar 2027 has started, so its accounts (due 31 Dec 2027), CT payment (1 Jan 2028) and CT600 (31 Mar 2028) are stored now (P7.28).
    const alder = await p.client('Alder Ltd', { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567', vatStagger: '1', assignedToId: staff.id }, ['accounts', 'ct600', 'vat', 'confirmation_statement'])
    const yearInProgress = "FROM deadlines WHERE client_id = ? AND period_end = '2027-03-31' AND kind IN ('accounts', 'ct_payment', 'ct600')"
    expect(p.db.prepare(`SELECT kind, due_date ${yearInProgress} ORDER BY due_date`).all(alder)).toEqual([
      { kind: 'accounts', due_date: '2027-12-31' },
      { kind: 'ct_payment', due_date: '2028-01-01' },
      { kind: 'ct600', due_date: '2028-03-31' }
    ])
    const workload = (months: 3 | 6 | 12): unknown => forecast(p.db, partner, { months }, NOW).workload
    const before = { 3: workload(3), 6: workload(6), 12: workload(12) }
    // Twelve months from October 2026: four VAT quarters, this year's accounts, CT payment and CT600, and the confirmation statement.
    expect(forecast(p.db, partner, { months: 12 }, NOW).workload.byMonth).toEqual([0, 1, 1, 1, 1, 1, 0, 1, 1, 0, 1, 0])
    expect(forecast(p.db, partner, { months: 3 }, NOW).workload.byMonth).toEqual([0, 1, 1])
    expect(p.db.prepare(`DELETE ${yearInProgress}`).run(alder).changes).toBe(3)
    expect({ 3: workload(3), 6: workload(6), 12: workload(12) }).toEqual(before)
  })

  it('keeps quarterly, monthly and annual VAT to the rows due within a year', async () => {
    const p = practice()
    const quarterly = await p.client('Cedar Ltd', { vatStagger: '1' }, ['vat'])
    const monthly = await p.client('Elm Ltd', { vatStagger: 'monthly' }, ['vat'])
    // The VAT year follows the year end: the year to 30 Sep 2027 has started, but its return (due 30 Nov 2027) is more than a year away, so it is not stored.
    const annual = await p.client('Fir Ltd', { vatStagger: 'annual', yearEnd: { month: 9, day: 30 } }, ['vat'])
    expect(vatRows(p, quarterly)).toEqual([
      ['2026-09-30', '2026-11-07'],
      ['2026-12-31', '2027-02-07'],
      ['2027-03-31', '2027-05-07'],
      ['2027-06-30', '2027-08-07']
    ])
    // From the month to 31 Aug 2026 (due 7 Oct, 20 days ago) to the month to 31 Aug 2027 (due 7 Oct 2027); the month to 30 Sep 2027 is due after 27 Oct 2027.
    expect(vatRows(p, monthly)).toEqual([
      ['2026-08-31', '2026-10-07'],
      ['2026-09-30', '2026-11-07'],
      ['2026-10-31', '2026-12-07'],
      ['2026-11-30', '2027-01-07'],
      ['2026-12-31', '2027-02-07'],
      ['2027-01-31', '2027-03-07'],
      ['2027-02-28', '2027-04-07'],
      ['2027-03-31', '2027-05-07'],
      ['2027-04-30', '2027-06-07'],
      ['2027-05-31', '2027-07-07'],
      ['2027-06-30', '2027-08-07'],
      ['2027-07-31', '2027-09-07'],
      ['2027-08-31', '2027-10-07']
    ])
    expect(vatRows(p, annual)).toEqual([['2026-09-30', '2026-11-30']])
  })
})

describe('fees', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })

  it('places each fee in the months it is billed, in exact pence', async () => {
    await p.client('Alder Ltd', {}, [
      { service: 'bookkeeping', frequency: 'monthly', feePence: 10_000, startsOn: '2026-12-15' },
      { service: 'vat', frequency: 'quarterly', feePence: 30_000, startsOn: '2026-11-01' }
    ])
    await p.client('Birch Ltd', {}, [
      { service: 'accounts', frequency: 'annual', feePence: 120_000 }, // no date: spread evenly
      { service: 'tax_advice', frequency: 'one_off', feePence: 50_000, startsOn: '2027-03-10' },
      { service: 'other', frequency: 'one_off', feePence: 5_000 }, // no date: can't be placed
      { service: 'registered_office', frequency: 'monthly', feePence: 0 }
    ])
    const f = forecast(p.db, partner, undefined, NOW)
    expect(f.fees.byMonth).toEqual([10000, 40000, 20000, 20000, 50000, 70000, 20000, 50000, 20000, 20000, 50000, 20000])
    expect(f.fees.byMonth.reduce((a, b) => a + b, 0)).toBe(10 * 10_000 + 4 * 30_000 + 120_000 + 50_000)
    expect(f.fees).toMatchObject({ annualPence: 120_000 + 120_000 + 120_000, oneOffPence: 50_000, clientsWithFees: 2, clientsWithout: 0, spreadEvenly: 1, unscheduled: 1 })
    expect(f.notes.find((n) => n.code === 'unscheduled_fees')?.text).toBe('1 one-off fee has no date, so it is left out of the billing forecast.')
    expect(f.notes.map((n) => n.code)).not.toContain('no_fees')
  })

  it('carries a fee whose start date has passed forward by its own rhythm, stops at its end date, and spreads weekly fees', async () => {
    await p.client('Alder Ltd', {}, [{ service: 'payroll', frequency: 'quarterly', feePence: 9_000, startsOn: '2026-01-15' }])
    expect(forecast(p.db, partner, { months: 6 }, NOW).fees.byMonth).toEqual([9000, 0, 0, 9000, 0, 0])
    const birch = await p.client('Birch Ltd', {}, [{ service: 'bookkeeping', frequency: 'monthly', feePence: 1_000, startsOn: '2026-01-01' }])
    const s = (await p.ok('partner', 'clients.services', { clientId: birch })).find((x) => x.service === 'bookkeeping')!
    await p.ok('partner', 'clients.saveService', { clientId: birch, id: s.id, values: { endsOn: '2026-12-31' } })
    expect(forecast(p.db, partner, { months: 6 }, NOW).fees.byMonth).toEqual([10000, 1000, 1000, 9000, 0, 0])
    await p.client('Cedar Ltd', {}, [{ service: 'management_accounts', frequency: 'weekly', feePence: 1_200 }])
    const weekly = forecast(p.db, partner, { months: 12 }, NOW).fees
    expect(weekly.byMonth.reduce((a, b) => a + b, 0)).toBe(4 * 9_000 + 3 * 1_000 + 52 * 1_200)
  })

  it('stops weekly, undated monthly and spread fees after the service’s end date', async () => {
    const ending = async (name: string, service: string, frequency: string, feePence: number): Promise<void> => {
      const id = await p.client(name, {}, [{ service, frequency, feePence }])
      const s = (await p.ok('partner', 'clients.services', { clientId: id })).find((x) => x.service === service)!
      await p.ok('partner', 'clients.saveService', { clientId: id, id: s.id, values: { endsOn: '2026-12-31' } })
    }
    await ending('Alder Ltd', 'bookkeeping', 'monthly', 10_000) // no start date
    expect(forecast(p.db, partner, { months: 6 }, NOW).fees.byMonth).toEqual([10_000, 10_000, 10_000, 0, 0, 0])
    await ending('Birch Ltd', 'management_accounts', 'weekly', 1_200) // 52 × £12 = £624 a year, £52 a month
    expect(forecast(p.db, partner, { months: 6 }, NOW).fees.byMonth).toEqual([15_200, 15_200, 15_200, 0, 0, 0])
    await ending('Cedar Ltd', 'vat', 'quarterly', 30_000) // no start date: £1,200 a year spread, £100 a month
    expect(forecast(p.db, partner, { months: 6 }, NOW).fees.byMonth).toEqual([25_200, 25_200, 25_200, 0, 0, 0])
  })

  it('narrows fees by the client’s person, and staff see their own clients’ only', async () => {
    await p.client('Alder Ltd', { assignedToId: staff.id }, [{ service: 'accounts', frequency: 'annual', feePence: 240_000 }])
    await p.client('Cedar Ltd', {}, [{ service: 'accounts', frequency: 'annual', feePence: 99_999 }])
    expect(forecast(p.db, staff, undefined, NOW).fees).toMatchObject({ annualPence: 240_000, clientsWithFees: 1, clientsWithout: 0 })
    expect(forecast(p.db, partner, { whose: 'unassigned' }, NOW).fees).toMatchObject({ annualPence: 99_999, clientsWithFees: 1 })
    const none = forecast(practice().db, partner, undefined, NOW)
    expect(none.fees).toMatchObject({ annualPence: 0, clientsWithFees: 0, clientsWithout: 0 })
    expect(none.notes.map((n) => n.code)).toContain('no_fees')
  })

  it('reads a client’s fee only from its services, never from clients.fee_pence (OD-8 (a))', async () => {
    const alder = await p.client('Alder Ltd', {}, [{ service: 'accounts', frequency: 'annual', feePence: 120_000 }])
    const cedar = await p.client('Cedar Ltd') // no services
    p.db.prepare('UPDATE clients SET fee_pence = ? WHERE id = ?').run(777_777, alder)
    p.db.prepare('UPDATE clients SET fee_pence = ? WHERE id = ?').run(99_999, cedar)
    const f = forecast(p.db, partner, undefined, NOW).fees
    expect(f).toMatchObject({ annualPence: 120_000, clientsWithFees: 1, clientsWithout: 1, spreadEvenly: 1 })
    expect(f.byMonth.reduce((a, b) => a + b, 0)).toBe(120_000)
  })
})

describe('cash', () => {
  it('splits what is owed into overdue, falling due by month and undated, and counts money received by month', async () => {
    const p = practice()
    const alder = await p.client('Alder Ltd', { assignedToId: staff.id })
    const cedar = await p.client('Cedar Ltd', { assignedToId: manager.id })
    const late = await p.invoice('partner', alder, 60_000, { invoiceDate: day(-60), dueDate: day(-30) })
    await p.invoice('partner', alder, 12_000, { invoiceDate: day(-5), dueDate: day(25) })
    const part = await p.invoice('partner', cedar, 24_000, { invoiceDate: day(-5), dueDate: day(40) })
    const settled = await p.invoice('partner', cedar, 30_000, { invoiceDate: day(-90), dueDate: day(-80) })
    await p.ok('partner', 'invoices.markPaid', { id: settled, paidOn: day(-75) })
    const cancelled = await p.invoice('partner', cedar, 1_000, { invoiceDate: day(-5), dueDate: day(10) })
    await p.ok('partner', 'invoices.cancel', { id: cancelled, reason: 'Raised in error' } as never)
    await p.ok('partner', 'receipts.save', { values: { clientId: cedar, invoiceId: part, receivedOn: TODAY, amountPence: 4_000 } })
    await p.ok('partner', 'receipts.save', { values: { clientId: cedar, invoiceId: settled, receivedOn: day(-75), amountPence: 30_000 } })
    await p.ok('partner', 'receipts.save', { values: { clientId: alder, invoiceId: late, receivedOn: day(-400), amountPence: 1 } }) // older than the months shown

    const f = forecast(p.db, partner, undefined, NOW)
    expect(f.cash.owedPence).toBe(59_999 + 12_000 + 20_000)
    expect(f.cash.overduePence).toBe(59_999)
    expect(f.cash.undatedPence).toBe(0)
    expect(f.cash.invoices).toBe(5)
    // Due 21 Nov 2026 (next month) and 6 Dec 2026 (the month after); the overdue one is counted above, not in a month.
    expect(f.cash.expectedByMonth).toEqual([0, 12_000, 20_000, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(f.cash.received).toHaveLength(12)
    expect(f.cash.received[11].key).toBe('2026-10')
    expect(Object.fromEntries(f.cash.received.filter((r) => r.pence).map((r) => [r.key, r.pence]))).toEqual({ '2026-10': 4_000, '2026-08': 30_000 })
    expect(f.notes.map((n) => n.code)).not.toContain('no_invoices')

    // Staff: Alder only.
    const mine = forecast(p.db, staff, undefined, NOW)
    expect(mine.cash).toMatchObject({ owedPence: 59_999 + 12_000, overduePence: 59_999, invoices: 2 })
    expect(mine.cash.received.every((r) => r.pence === 0)).toBe(true)
    // Through the registry, with a bad choice refused in a sentence.
    expect((await p.ok('manager', 'forecast.get', { months: 3 })).months).toHaveLength(3)
    expect((await p.refused('manager', 'forecast.get', { months: 4 } as never)).message).toBe('Choose 3, 6 or 12 months ahead.')
  })
})
