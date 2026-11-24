import { beforeEach, describe, expect, it } from 'vitest'
import { listPeriods, periodNote, previewPeriod, removePeriod, savePeriod, type PeriodEffect } from '@main/records/compliance/periods'
import { NOW, manager, partner, practice, staff, type Practice } from './helpers'

/** A made-up company: year end 31 March, VAT quarters to March, June, September and December. */
const ALDER = {
  yearEnd: { month: 3, day: 31 },
  incorporationDate: '2014-06-02',
  companyNumber: '01234567',
  vatStagger: '1'
}
const SERVICES = ['accounts', 'ct600', 'vat', 'confirmation_statement']

/** The year to 31 Mar 2027 shortened to 31 Dec 2026, the year end moving to 31 December from now on (07 §36.7). */
const SHORTENED = { startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'shortened', noticeOn: '2026-10-20', yearEnd: { month: 12, day: 31 } } as const

/** The year to 31 Mar 2027 extended to 30 Jun 2027, the year end moving to 30 June: 07 §36.7's first example. */
const EXTENDED = { startsOn: '2026-04-01', endsOn: '2027-06-30', change: 'extended', noticeOn: '2026-10-20', yearEnd: { month: 6, day: 30 } } as const

type Row = { id: number; kind: string; period_end: string; due_date: string; status: string; origin: string; rule: string; note: string | null; not_needed_reason: string | null }

describe('changing a client’s accounting period (07 §36.7)', () => {
  let p: Practice
  let alder: number
  const rows = (): Row[] =>
    p.db
      .prepare('SELECT id, kind, period_end, due_date, status, origin, rule, note, not_needed_reason FROM deadlines WHERE client_id = ? ORDER BY kind, period_end, id')
      .all(alder) as Row[]
  const byKey = (kind: string, periodEnd: string): Row => rows().find((r) => r.kind === kind && r.period_end === periodEnd)!
  const yearEnd = (): unknown => p.db.prepare('SELECT year_end_month AS month, year_end_day AS day FROM clients WHERE id = ?').get(alder)
  const recorded = (): number => (p.db.prepare('SELECT count(*) AS n FROM accounting_periods WHERE client_id = ?').get(alder) as { n: number }).n
  /** Each moved row as kind|from|to|due, in kind order. */
  const moves = (e: PeriodEffect): string[] => e.moved.map((r) => `${r.kind}|${r.fromPeriodEnd}|${r.periodEnd}|${r.dueDate}`).sort()
  const keys = (list: ReadonlyArray<{ kind: string; periodEnd: string; dueDate: string }>): string[] => list.map((r) => `${r.kind}|${r.periodEnd}|${r.dueDate}`).sort()
  /** A row as the workbook or a person stores it. */
  const stored = (origin: 'imported' | 'manual', kind: string, periodEnd: string, periodStart: string, dueDate: string, basis: string): number =>
    Number(
      p.db
        .prepare(
          `INSERT INTO deadlines (client_id, kind, period_end, period_start, source, due_date, basis, rule, origin, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
        )
        .run(alder, kind, periodEnd, periodStart, origin === 'manual' ? 'manual:1' : '', dueDate, basis, origin === 'manual' ? 'manual' : 'workbook', origin, NOW.toISOString(), NOW.toISOString())
        .lastInsertRowid
    )
  const filed = (id: number): void => {
    p.db.prepare("UPDATE deadlines SET status = 'filed', done_on = '2026-10-20', done_at = ? WHERE id = ?").run(NOW.toISOString(), id)
  }

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, SERVICES)
  })

  it('lists each period with its source, for everyone who can see the client', async () => {
    const list = listPeriods(p.db, staff, { clientId: alder }, NOW)
    expect(list).toMatchObject({ clientId: alder, client: 'Alder Bakeries Ltd', yearEnd: { month: 3, day: 31 } })
    // The year to 31 Mar 2026 has ended and its accounts row is on file, so a period ends on it; the rest follow the year end.
    expect(list.periods.map((x) => [x.startsOn, x.endsOn, x.sourceLabel])).toEqual([
      ['2024-04-01', '2025-03-31', 'Worked out'],
      ['2025-04-01', '2026-03-31', 'From a filing'],
      ['2026-04-01', '2027-03-31', 'Worked out'],
      ['2027-04-01', '2028-03-31', 'Worked out']
    ])
    expect(list.periods.every((x) => x.id === null && x.scope === 'accounts' && x.change === null)).toBe(true)

    // A bare year-end edit: the period up to the new year end is taken as shortened.
    await p.ok('partner', 'clients.update', { id: alder, values: { yearEnd: { month: 6, day: 30 } } })
    expect(listPeriods(p.db, staff, { clientId: alder }, NOW).periods.map((x) => [x.startsOn, x.endsOn, x.source])).toEqual([
      ['2024-04-01', '2025-03-31', 'worked_out'],
      ['2025-04-01', '2026-03-31', 'filing'],
      ['2026-04-01', '2026-06-30', 'assumed_shortened'],
      ['2026-07-01', '2027-06-30', 'worked_out']
    ])
  })

  it('previews the change without writing anything, with the notice to file and a breaker count of 0', () => {
    const before = p.deadlines(alder)
    const audits = p.ipc.auditCount()
    const yearInProgress = ['accounts', 'ct600', 'ct_payment'].map((kind) => byKey(kind, '2027-03-31').id)
    const preview = previewPeriod(p.db, manager, { clientId: alder, ...SHORTENED, ctNoticeServedOn: '2027-11-15' }, NOW)
    expect(preview).toMatchObject({
      clientId: alder,
      client: 'Alder Bakeries Ltd',
      yearEnd: { before: { month: 3, day: 31 }, after: { month: 12, day: 31 } },
      check: { errors: [], warnings: [] },
      breakerCount: 0,
      period: { id: null, scope: 'accounts', startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'shortened', origin: 'person', ctNoticeServedOn: '2027-11-15' }
    })
    // The year in progress moves in place onto the shortened period, on the same ids; its CT600 waits for 3 months after HMRC's notice (para 14(1)(d)).
    expect(moves(preview)).toEqual(['accounts|2027-03-31|2026-12-31|2027-09-30', 'ct600|2027-03-31|2026-12-31|2028-02-15', 'ct_payment|2027-03-31|2026-12-31|2027-10-01'])
    expect(preview.moved.map((r) => r.id).sort()).toEqual([...yearInProgress].sort())
    const accounts = preview.moved.find((r) => r.kind === 'accounts')!
    expect([accounts.fromLabel, accounts.label]).toEqual(['Annual accounts · Year ending 31 Mar 2027', 'Annual accounts · 1 Apr 2026 to 31 Dec 2026'])
    expect(preview).toMatchObject({ redated: [], added: [], revived: [], retired: [], removed: [], noted: [] })
    // Nothing written: the rows, the periods, the year end and the audit log are as they were.
    expect(p.deadlines(alder)).toEqual(before)
    expect(recorded()).toBe(0)
    expect(yearEnd()).toEqual({ month: 3, day: 31 })
    expect(p.ipc.auditCount()).toBe(audits)
  })

  it('changes the year end and back: the rows move in place and return on the same ids', () => {
    const before = p.deadlines(alder)
    const yearInProgress = ['accounts', 'ct600', 'ct_payment'].map((kind) => byKey(kind, '2027-03-31').id)

    const saved = savePeriod(p.db, manager, { clientId: alder, ...SHORTENED, reason: 'The directors moved the year end to 31 December' }, NOW)
    expect(saved.periodId).toBeGreaterThan(0)
    expect(saved.period).toMatchObject({ id: saved.periodId, reason: 'The directors moved the year end to 31 December' })
    expect(moves(saved)).toEqual(['accounts|2027-03-31|2026-12-31|2027-09-30', 'ct600|2027-03-31|2026-12-31|2027-12-31', 'ct_payment|2027-03-31|2026-12-31|2027-10-01'])
    expect(saved.moved.map((r) => r.id).sort()).toEqual([...yearInProgress].sort())
    expect(saved).toMatchObject({ added: [], retired: [], removed: [] })
    // The transitional period and the new year end are written together.
    expect(yearEnd()).toEqual({ month: 12, day: 31 })
    expect(p.db.prepare('SELECT scope, starts_on, ends_on, change, origin, notice_on, reason FROM accounting_periods WHERE id = ?').get(saved.periodId)).toEqual({
      scope: 'accounts',
      starts_on: '2026-04-01',
      ends_on: '2026-12-31',
      change: 'shortened',
      origin: 'person',
      notice_on: '2026-10-20',
      reason: 'The directors moved the year end to 31 December'
    })
    const entry = p.audit('accountingPeriods.save').at(-1)!
    expect(entry.summary).toBe('Recorded Alder Bakeries Ltd’s accounting period 1 Apr 2026 to 31 Dec 2026 (shortened); the year end is now 31 December: moved 3 deadlines')
    expect(entry.after).toMatchObject({ yearEnd: { before: { month: 3, day: 31 }, after: { month: 12, day: 31 } } })
    // The card shows it as recorded, and the year that follows on the new year end.
    const list = listPeriods(p.db, manager, { clientId: alder }, NOW)
    expect(list.periods.map((x) => [x.startsOn, x.endsOn, x.source])).toEqual([
      ['2024-04-01', '2025-03-31', 'worked_out'],
      ['2025-04-01', '2026-03-31', 'filing'],
      ['2026-04-01', '2026-12-31', 'recorded'],
      ['2027-01-01', '2027-12-31', 'worked_out']
    ])
    expect(list.periods[2]).toMatchObject({ id: saved.periodId, change: 'shortened', noticeOn: '2026-10-20', sourceLabel: 'Recorded' })

    // And back: the period goes, the year end it changed comes back, and every row is as it was.
    const removed = removePeriod(p.db, manager, { id: saved.periodId }, NOW)
    expect(removed.yearEnd).toEqual({ before: { month: 12, day: 31 }, after: { month: 3, day: 31 } })
    expect(moves(removed)).toEqual(['accounts|2026-12-31|2027-03-31|2027-12-31', 'ct600|2026-12-31|2027-03-31|2028-03-31', 'ct_payment|2026-12-31|2027-03-31|2028-01-01'])
    expect(recorded()).toBe(0)
    expect(yearEnd()).toEqual({ month: 3, day: 31 })
    expect(p.deadlines(alder)).toEqual(before)
    expect(p.audit('accountingPeriods.remove').at(-1)!.summary).toBe(
      'Removed Alder Bakeries Ltd’s accounting period 1 Apr 2026 to 31 Dec 2026 (shortened); the year end is 31 March again: moved 3 deadlines'
    )
  })

  it('extends a period, and on removing it retires the touched row and deletes the untouched one; saved again, the retired row comes back', () => {
    const saved = savePeriod(p.db, manager, { clientId: alder, ...EXTENDED, reason: 'Extended to align with the group' }, NOW)
    // 07 §36.7: accounts 31 Mar 2028, both CT600s 30 Jun 2028, payments 1 Jan 2028 and 1 Apr 2028.
    expect(moves(saved)).toEqual(['accounts|2027-03-31|2027-06-30|2028-03-31'])
    expect(saved.redated.map((r) => `${r.kind}|${r.periodEnd}|${r.fromDueDate}|${r.dueDate}`)).toEqual(['ct600|2027-03-31|2028-03-31|2028-06-30'])
    expect(keys(saved.added)).toEqual(['ct600|2027-06-30|2028-06-30', 'ct_payment|2027-06-30|2028-04-01'])
    expect(saved).toMatchObject({ retired: [], removed: [], revived: [] })
    expect(byKey('ct_payment', '2027-03-31').due_date).toBe('2028-01-01')
    const stub = byKey('ct600', '2027-06-30').id
    p.db.prepare("UPDATE deadlines SET note = 'Group asked for the stub period' WHERE id = ?").run(stub)

    const removed = removePeriod(p.db, manager, { id: saved.periodId }, NOW)
    expect(removed.yearEnd).toEqual({ before: { month: 6, day: 30 }, after: { month: 3, day: 31 } })
    expect(moves(removed)).toEqual(['accounts|2027-06-30|2027-03-31|2027-12-31'])
    expect(removed.retired.map((r) => r.id)).toEqual([stub])
    expect(keys(removed.removed)).toEqual(['ct_payment|2027-06-30|2028-04-01'])
    expect(byKey('ct600', '2027-06-30')).toMatchObject({ id: stub, status: 'not_needed', rule: expect.stringMatching(/^retired:/) })
    expect(byKey('ct600', '2027-03-31').due_date).toBe('2028-03-31')

    const again = savePeriod(p.db, manager, { clientId: alder, ...EXTENDED, reason: 'Extended to align with the group' }, NOW)
    expect(again.revived.map((r) => r.id)).toEqual([stub])
    expect(keys(again.added)).toEqual(['ct_payment|2027-06-30|2028-04-01'])
    expect(byKey('ct600', '2027-06-30')).toMatchObject({ id: stub, status: 'open', note: 'Group asked for the stub period', not_needed_reason: null })
  })

  it('changes a recorded period in place, carrying the day HMRC’s notice to file was served', () => {
    const saved = savePeriod(p.db, manager, { clientId: alder, ...EXTENDED, reason: 'Extended to align with the group' }, NOW)
    const ct600s = [byKey('ct600', '2027-03-31').id, byKey('ct600', '2027-06-30').id]
    const changed = savePeriod(p.db, manager, { clientId: alder, id: saved.periodId, ...EXTENDED, ctNoticeServedOn: '2028-05-01', reason: 'Extended to align with the group' }, NOW)
    expect(changed).toMatchObject({ periodId: saved.periodId, yearEnd: { before: { month: 6, day: 30 }, after: null }, moved: [], added: [] })
    // Both CT600s of the period wait for 3 months after the notice.
    expect(changed.redated.map((r) => r.id).sort()).toEqual([...ct600s].sort())
    expect(changed.redated.every((r) => r.dueDate === '2028-08-01')).toBe(true)
    expect(recorded()).toBe(1)
    expect(p.db.prepare('SELECT ct_notice_served_on FROM accounting_periods WHERE id = ?').get(saved.periodId)).toEqual({ ct_notice_served_on: '2028-05-01' })
    expect(p.audit('accountingPeriods.save').at(-1)!.summary).toMatch(/^Changed Alder Bakeries Ltd’s accounting period 1 Apr 2026 to 30 Jun 2027 \(extended\): gave 2 deadlines a new due date$/)
  })

  it('leaves filed rows as they are and notes the imported and manual rows of the periods it changes', async () => {
    const accounts = byKey('accounts', '2026-03-31')
    await p.ok('partner', 'deadlines.markFiled', { id: accounts.id, doneOn: '2026-10-20', reference: 'CH barcode X1Y2Z3' })
    const filedBefore = byKey('accounts', '2026-03-31')
    const imported = stored('imported', 'accounts', '2026-09-30', '2026-04-01', '2027-06-30', 'From the workbook')
    const manual = stored('manual', 'accounts', '2026-12-31', '2026-04-01', '2027-09-30', 'Added by Sam on 27 Oct 2026')

    const saved = savePeriod(p.db, manager, { clientId: alder, ...SHORTENED, reason: 'The directors moved the year end to 31 December' }, NOW)
    expect(byKey('accounts', '2026-03-31')).toEqual(filedBefore)
    expect(saved.noted.map((r) => [r.id, r.note])).toEqual([
      [imported, periodNote('imported')],
      [manual, periodNote('manual')]
    ])
    // The rules never change them.
    expect(rows().find((r) => r.id === imported)).toMatchObject({ period_end: '2026-09-30', due_date: '2027-06-30', status: 'open' })
    expect(rows().find((r) => r.id === manual)).toMatchObject({ period_end: '2026-12-31', due_date: '2027-09-30', status: 'open' })
  })

  it('refuses a change that touches a filed row, in the preview, the save and the remove', () => {
    filed(byKey('ct600', '2027-03-31').id)
    const preview = previewPeriod(p.db, manager, { clientId: alder, ...SHORTENED }, NOW)
    expect(preview.check.errors.map((e) => e.code)).toEqual(['reopen_first'])
    expect(preview).toMatchObject({ moved: [], added: [], retired: [], removed: [] })
    expect(() => savePeriod(p.db, manager, { clientId: alder, ...SHORTENED, reason: 'Moved year end' }, NOW)).toThrow(/Reopen it first/)
    expect(recorded()).toBe(0)
  })

  it('refuses to remove a period whose filed row it would change', () => {
    const saved = savePeriod(p.db, manager, { clientId: alder, ...EXTENDED, reason: 'Extended to align with the group' }, NOW)
    filed(byKey('accounts', '2027-06-30').id)
    expect(() => removePeriod(p.db, manager, { id: saved.periodId }, NOW)).toThrow(/Reopen it first: the accounts for the period ending 30 Jun 2027 are filed/)
    expect(recorded()).toBe(1)
    expect(yearEnd()).toEqual({ month: 6, day: 30 })
  })

  it('is for managers and partners, and an exception to the limits for a partner with its reason', () => {
    const long = { clientId: alder, startsOn: '2026-04-01', endsOn: '2027-11-30', change: 'extended', noticeOn: '2026-10-20', yearEnd: { month: 11, day: 30 }, reason: 'In administration' } as const
    expect(() => previewPeriod(p.db, staff, { clientId: alder, ...SHORTENED }, NOW)).toThrow(/manager/)
    expect(() => savePeriod(p.db, staff, { clientId: alder, ...SHORTENED, reason: 'Moved year end' }, NOW)).toThrow(/manager/)
    expect(() => removePeriod(p.db, staff, { id: 1 }, NOW)).toThrow(/manager/)
    expect(() => savePeriod(p.db, manager, { clientId: alder, ...SHORTENED, reason: '' }, NOW)).toThrow(/reason/)
    // The period has to end on the new year end.
    expect(() => previewPeriod(p.db, manager, { clientId: alder, ...SHORTENED, yearEnd: { month: 9, day: 30 } }, NOW)).toThrow(/new year end, 30 September/)
    // More than 18 months (CA 2006 s392(5)): only with a partner's exception and its reason.
    expect(() => savePeriod(p.db, manager, long, NOW)).toThrow(/18 months/)
    const excepted = { ...long, limitException: 'administration', limitExceptionReason: 'In administration from 1 Oct 2026', evidence: 'The administrator’s letter' } as const
    expect(() => savePeriod(p.db, manager, excepted, NOW)).toThrow(/Only a partner/)
    expect(() => savePeriod(p.db, partner, { ...excepted, limitExceptionReason: null }, NOW)).toThrow(/why the exception applies/)
    const saved = savePeriod(p.db, partner, excepted, NOW)
    expect(p.db.prepare('SELECT limit_exception, limit_exception_reason, evidence FROM accounting_periods WHERE id = ?').get(saved.periodId)).toEqual({
      limit_exception: 'administration',
      limit_exception_reason: 'In administration from 1 Oct 2026',
      evidence: 'The administrator’s letter'
    })
    expect(yearEnd()).toEqual({ month: 11, day: 30 })
  })
})
