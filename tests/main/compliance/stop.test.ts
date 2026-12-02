import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearDeadlineFactSources, deadlineSummary, openDeadlines, regenerateDeadlines, registerDeadlineFactSource, type SuppliedDeadlineFacts } from '@main/records/compliance'
import { removePeriod } from '@main/records/compliance/periods'
import {
  CT_PERIOD_ENDS_ON_STOP,
  ctPeriodEndsOnStop,
  finalCtReason,
  keptNote,
  previewStop,
  stop,
  stoppedReason,
  undoStop,
  type MovedStopRow
} from '@main/records/compliance/stop'
import { NOW, TODAY, manager, partner, practice, staff, type Practice } from './helpers'

/** A made-up company: year end 31 March, VAT quarters to March, June, September and December. */
const ALDER = {
  yearEnd: { month: 3, day: 31 },
  incorporationDate: '2014-06-02',
  companyNumber: '01234567',
  vatStagger: '1'
}
const SERVICES = ['accounts', 'ct600', 'vat', 'confirmation_statement']

type Row = { id: number; kind: string; period_end: string; status: string; origin: string; basis: string; not_needed_reason: string | null; rule: string }

describe('stopping a client’s deadlines from a date, and undoing it (07 §36.5)', () => {
  let p: Practice
  let alder: number
  const rows = (): Row[] =>
    p.db.prepare('SELECT id, kind, period_end, status, origin, basis, not_needed_reason, rule FROM deadlines WHERE client_id = ? ORDER BY kind, period_end, id').all(alder) as Row[]
  const byKey = (kind: string, periodEnd: string): Row => rows().find((r) => r.kind === kind && r.period_end === periodEnd)!
  const set = (): string[] => rows().map((r) => `${r.kind}|${r.period_end}|${r.status}`)
  const statusOf = (): string => (p.db.prepare('SELECT status FROM clients WHERE id = ?').get(alder) as { status: string }).status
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
  /** What the lists and Home show of the client: every open row, by key and status, and Home's counts. */
  const lists = async (): Promise<unknown> => ({
    open: openDeadlines(p.db, partner, { includeOverdue: true, clientId: alder, now: NOW }).map((d) => `${d.kind}|${d.periodEnd}`),
    worklist: (await p.ok('partner', 'deadlines.list', { due: 'all' })).rows.map((d) => `${d.kind}|${d.periodEnd}`),
    home: deadlineSummary(p.db, partner, NOW)
  })

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, SERVICES)
  })

  it('previews the effect without writing anything, with a breaker count of 0', async () => {
    const touched = byKey('vat_return', '2027-03-31').id
    p.db.prepare("UPDATE deadlines SET note = 'Client sent the March invoices' WHERE id = ?").run(touched)
    const imported = stored('imported', 'vat_return', '2027-09-30', '2027-07-01', '2027-11-07', 'From the workbook')
    const before = set()
    const audits = p.ipc.auditCount()
    const preview = previewStop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: '2026-12-31' }, NOW)
    expect(preview).toMatchObject({
      clientId: alder,
      client: 'Alder Bakeries Ltd',
      fact: 'ceased',
      ceasedOn: '2026-12-31',
      tradingCeasedOn: null,
      from: '2026-12-31',
      statusOffered: false,
      breakerCount: 0,
      suggestedCeasedOn: null
    })
    expect(preview.removed.map((r) => `${r.kind}|${r.periodEnd}`)).toEqual(['vat_return|2027-06-30'])
    expect(preview.retired.map((r) => r.id)).toEqual([touched])
    expect(preview.finalCycle.map((r) => `${r.kind}|${r.periodEnd}`)).toEqual(expect.arrayContaining(['vat_return|2026-12-31']))
    expect(preview.choose.map((r) => r.id)).toEqual([imported])
    expect(preview.choose[0].label).toBe('VAT return · Period ending 30 Sep 2027')
    // Nothing written: the rows, the dates and the audit log are as they were.
    expect(set()).toEqual(before)
    expect(p.ipc.auditCount()).toBe(audits)
    expect(p.db.prepare('SELECT ceased_on FROM clients WHERE id = ?').get(alder)).toEqual({ ceased_on: null })
  })

  it('shows what a trading stop offers to stop, and stops nothing of it', () => {
    const before = set()
    const preview = previewStop(p.db, manager, { clientId: alder, fact: 'trading', tradingCeasedOn: '2026-12-31' }, NOW)
    expect(preview).toMatchObject({ removed: [], retired: [], finalCycle: [], from: '2026-12-31' })
    expect(preview.offered.map((r) => `${r.kind}|${r.periodEnd}`)).toEqual(['vat_return|2027-03-31', 'vat_return|2027-06-30'])
    expect(set()).toEqual(before)
  })

  it('is for managers and partners only, and checks the dates', () => {
    expect(() => previewStop(p.db, staff, { clientId: alder, fact: 'ceased', ceasedOn: '2026-12-31' }, NOW)).toThrow(/manager/)
    expect(() => stop(p.db, staff, { clientId: alder, fact: 'ceased', ceasedOn: '2026-12-31' }, NOW)).toThrow(/manager/)
    expect(() => undoStop(p.db, staff, { clientId: alder }, NOW)).toThrow(/manager/)
    expect(() => previewStop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: '2010-01-01' }, NOW)).toThrow(/incorporated/)
    expect(() => previewStop(p.db, manager, { clientId: alder, fact: 'both', ceasedOn: '2026-12-31' }, NOW)).toThrow(/trading stopped/)
    // The status changes only once the date has come.
    expect(() => stop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: '2026-12-31', status: 'ceased' }, NOW)).toThrow(/only once the date has come/)
    expect(() => undoStop(p.db, manager, { clientId: alder }, NOW)).toThrow(/no stop to undo/)
  })

  it('stops in one transaction, then undo brings back the same rows, ids, status, lists and Home', async () => {
    const touched = byKey('vat_return', '2027-03-31').id
    p.db.prepare("UPDATE deadlines SET note = 'Client sent the March invoices' WHERE id = ?").run(touched)
    const imported = stored('imported', 'vat_return', '2027-09-30', '2027-07-01', '2027-11-07', 'From the workbook')
    const manual = stored('manual', 'other', '2027-08-31', '2027-06-01', '2027-09-30', 'Added by Sam on 27 Oct 2026: grant claim')
    const beforeSet = set()
    const beforeIds = rows().map((r) => r.id)
    const beforeLists = await lists()
    const beforeStatus = statusOf()

    const done = stop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: TODAY, status: 'ceased', notNeeded: [manual] }, NOW)
    expect(done).toMatchObject({ status: 'ceased', statusOffered: true, breakerCount: 0 })
    expect(statusOf()).toBe('ceased')
    // Nothing opening after today stays open: the touched row is retired, with the stop's reason, the untouched ones deleted.
    expect(byKey('vat_return', '2027-03-31')).toMatchObject({ id: touched, status: 'not_needed', rule: expect.stringMatching(/^retired:/), not_needed_reason: stoppedReason(TODAY) })
    expect(stoppedReason(TODAY)).toBe('No longer applies: deadlines stopped from 27 October 2026')
    expect(byKey('vat_return', '2027-06-30')).toBeUndefined()
    // The chosen manual row is not needed; the imported one is kept, with its note.
    expect(byKey('other', '2027-08-31')).toMatchObject({ status: 'not_needed', not_needed_reason: stoppedReason(TODAY) })
    expect(byKey('vat_return', '2027-09-30')).toMatchObject({ status: 'open', basis: `From the workbook. ${keptNote(TODAY, manager.name)}` })
    expect(done.kept.map((r) => r.id)).toEqual([imported])
    const entry = p.audit('deadlines.stop').at(-1)!
    expect(entry.after).toMatchObject({ statusBefore: beforeStatus, status: 'ceased', retired: [touched], notNeeded: [manual] })
    expect(p.audit('deadlines.keptAfterStop').map((a) => a.summary)).toEqual([`${keptNote(TODAY, manager.name)}: VAT return · Period ending 30 Sep 2027`])

    const undone = undoStop(p.db, manager, { clientId: alder }, NOW)
    expect(undone).toMatchObject({ stopId: done.stopId, status: beforeStatus, remade: 1 })
    expect(undone.revived.map((r) => r.id)).toEqual([touched])
    // The rows the stop marked not needed are offered for reopening, not reopened.
    expect(undone.reopen.map((r) => r.id)).toEqual([manual])
    p.db.prepare("UPDATE deadlines SET status = 'open', not_needed_reason = NULL, done_at = NULL, done_by = NULL WHERE id = ?").run(manual)

    expect(set()).toEqual(beforeSet)
    expect(statusOf()).toBe(beforeStatus)
    // The touched row and every row the stop left are on the same id; only the untouched deleted row is new.
    const ids = rows().map((r) => r.id)
    expect(ids.filter((id) => beforeIds.includes(id))).toHaveLength(beforeIds.length - 1)
    expect(byKey('vat_return', '2027-03-31')).toMatchObject({ id: touched, status: 'open', not_needed_reason: null })
    expect(byKey('vat_return', '2027-09-30').basis).toBe('From the workbook')
    expect(await lists()).toEqual(beforeLists)
    // Undone once: nothing left to undo.
    expect(() => undoStop(p.db, manager, { clientId: alder }, NOW)).toThrow(/no stop to undo/)
  })

  it('refuses the undo when the status has changed since the stop', () => {
    stop(p.db, partner, { clientId: alder, fact: 'ceased', ceasedOn: TODAY, status: 'ceased' }, NOW)
    p.db.prepare("UPDATE clients SET status = 'dissolved' WHERE id = ?").run(alder)
    expect(() => undoStop(p.db, partner, { clientId: alder }, NOW)).toThrow('Alder Bakeries Ltd is now Dissolved; change the status first or keep the stop.')
    p.db.prepare("UPDATE clients SET status = 'ceased' WHERE id = ?").run(alder)
    expect(undoStop(p.db, partner, { clientId: alder }, NOW).status).toBe('active')
  })

  it('refuses rows to mark not needed that the stop does not list', () => {
    const accounts = byKey('accounts', '2026-03-31').id
    expect(() => stop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: '2026-12-31', notNeeded: [accounts] }, NOW)).toThrow(/Preview the stop again/)
    // All or nothing: the dates were not set.
    expect(p.db.prepare('SELECT ceased_on FROM clients WHERE id = ?').get(alder)).toEqual({ ceased_on: null })
  })
})

describe('a back-dated stop then undo, with an untouched VAT row more than 31 days overdue (07 §36.9)', () => {
  it('retires the overdue row and brings it back on the same id and status', async () => {
    const p = practice()
    // The client was set up in August, so the VAT return for the quarter to 30 June (due 7 Aug) is stored; by 27 Oct it is 81 days overdue.
    p.setNow(new Date('2026-08-01T10:00:00Z'))
    const alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, SERVICES)
    p.setNow(NOW)
    regenerateDeadlines(p.db, alder, { actor: partner, now: NOW })
    const vat = (): Array<{ id: number; period_end: string; status: string }> =>
      p.db.prepare("SELECT id, period_end, status FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end").all(alder) as Array<{ id: number; period_end: string; status: string }>
    const june = vat().find((r) => r.period_end === '2026-06-30')!
    expect(june.status).toBe('open')
    const before = vat()

    const done = stop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: '2026-03-31' }, NOW)
    expect(done.retired.map((r) => r.id)).toContain(june.id)
    expect(done.retired.find((r) => r.id === june.id)!.dueDate).toBe('2026-08-07')
    expect(vat().find((r) => r.id === june.id)!.status).toBe('not_needed')

    undoStop(p.db, manager, { clientId: alder }, NOW)
    expect(vat().find((r) => r.id === june.id)).toEqual({ id: june.id, period_end: '2026-06-30', status: 'open' })
    expect(vat().map((r) => `${r.period_end}|${r.status}`)).toEqual(before.map((r) => `${r.period_end}|${r.status}`))
  })
})

describe('the final Corporation Tax period a trading stop proposes (07 §36.5, C15.31; OD-54 row 14)', () => {
  let p: Practice
  let alder: number
  type CtRow = { id: number; kind: string; period_end: string; due_date: string; status: string; basis: string }
  const rowsOf = (clientId: number): CtRow[] =>
    p.db.prepare('SELECT id, kind, period_end, due_date, status, basis FROM deadlines WHERE client_id = ? ORDER BY kind, period_end, id').all(clientId) as CtRow[]
  const row = (clientId: number, kind: string, periodEnd: string): CtRow => rowsOf(clientId).find((r) => r.kind === kind && r.period_end === periodEnd)!
  const set = (clientId: number): string[] => rowsOf(clientId).map((r) => `${r.kind}|${r.period_end}|${r.status}|${r.due_date}`)
  const periods = (clientId: number): unknown[] =>
    p.db.prepare('SELECT id, scope, starts_on, ends_on, change, origin, reason FROM accounting_periods WHERE client_id = ? ORDER BY id').all(clientId)
  /** Each moved row as kind|from|to|due, in kind order. */
  const moves = (list: readonly MovedStopRow[]): string[] => list.map((r) => `${r.kind}|${r.fromPeriodEnd}|${r.periodEnd}|${r.dueDate}`).sort()
  const filed = (id: number): void => {
    p.db.prepare("UPDATE deadlines SET status = 'filed', done_on = '2026-10-20', done_at = ? WHERE id = ?").run(NOW.toISOString(), id)
  }
  const tradingCeasedOn = (clientId: number): unknown => (p.db.prepare('SELECT trading_ceased_on FROM clients WHERE id = ?').get(clientId) as { trading_ceased_on: unknown }).trading_ceased_on
  const TRADING = { fact: 'trading', tradingCeasedOn: '2026-12-31' } as const

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, SERVICES)
  })

  it('proposes it by default and moves the open CT rows onto it in place: year end 31 Mar, trading stopped 31 Dec 2026, payment 1 Oct 2027, CT600 31 Mar 2028', () => {
    const ct600 = row(alder, 'ct600', '2027-03-31')
    const payment = row(alder, 'ct_payment', '2027-03-31')
    const before = set(alder)

    const preview = previewStop(p.db, manager, { clientId: alder, ...TRADING }, NOW)
    // From the start of the running Corporation Tax period to the trading stop.
    expect(preview.finalCtPeriod).toMatchObject({ startsOn: '2026-04-01', endsOn: '2026-12-31', paymentDue: '2027-10-01', ct600Due: '2028-03-31', recorded: true, declined: false, errors: [], id: null })
    expect(moves(preview.finalCtPeriod!.moved)).toEqual(['ct600|2027-03-31|2026-12-31|2028-03-31', 'ct_payment|2027-03-31|2026-12-31|2027-10-01'])
    expect(preview.ctPeriodEndsOnStop).toBeNull()
    // The preview writes nothing.
    expect(set(alder)).toEqual(before)
    expect(periods(alder)).toEqual([])

    const done = stop(p.db, manager, { clientId: alder, ...TRADING }, NOW)
    const id = done.finalCtPeriod!.id
    expect(done.finalCtPeriod).toMatchObject({ recorded: true, id: expect.any(Number) })
    expect(periods(alder)).toEqual([{ id, scope: 'ct', starts_on: '2026-04-01', ends_on: '2026-12-31', change: 'final', origin: 'stop', reason: finalCtReason('2026-12-31') }])
    // The same rows, now on the final period: the payment 9 months and 1 day after it (TMA 1970 s59D), the CT600 12 months after the accounts to 31 Mar 2027 (FA 1998 Sch 18 para 14(1)(b)).
    expect(row(alder, 'ct600', '2026-12-31')).toMatchObject({ id: ct600.id, status: 'open', due_date: '2028-03-31' })
    expect(row(alder, 'ct_payment', '2026-12-31')).toMatchObject({ id: payment.id, status: 'open', due_date: '2027-10-01' })
    expect(row(alder, 'ct600', '2026-12-31').basis).toContain('the final Corporation Tax period, recorded when trading stopped: CTA 2009 s10(1)(c) and s12')
    expect(row(alder, 'ct600', '2027-03-31')).toBeUndefined()
    expect(row(alder, 'ct_payment', '2027-03-31')).toBeUndefined()
    // The accounts to 31 Mar 2027 are still required.
    expect(row(alder, 'accounts', '2027-03-31')).toMatchObject({ status: 'open' })
    expect(done.ctPeriodEndsOnStop).toBeNull()
    expect(ctPeriodEndsOnStop(p.db, staff, { clientId: alder }, NOW)).toBeNull()
    expect(p.audit('deadlines.stop').at(-1)!.summary).toContain('recorded the final Corporation Tax period 1 Apr 2026 to 31 Dec 2026')
    expect(p.audit('deadlines.stop').at(-1)!.after).toMatchObject({ finalCtProposed: true, finalCtPeriodId: id, finalCtDeclined: null })

    // Undo removes it, and the rows go back onto the year to 31 Mar 2027 on the same ids.
    const undone = undoStop(p.db, manager, { clientId: alder }, NOW)
    expect(undone.finalCtPeriod).toEqual({ id, startsOn: '2026-04-01', endsOn: '2026-12-31', removed: true, keptBecause: null })
    expect(periods(alder)).toEqual([])
    expect(set(alder)).toEqual(before)
    expect(row(alder, 'ct600', '2027-03-31')).toMatchObject({ id: ct600.id, due_date: ct600.due_date })
    expect(row(alder, 'ct_payment', '2027-03-31')).toMatchObject({ id: payment.id, due_date: payment.due_date })
  })

  it('ends it on the trading stop, never on the dissolution date: trading stopped 30 Jun 2026, dissolved 31 Dec 2026, year end 31 Dec', async () => {
    const elm = await p.client('Elm Studio Ltd', { yearEnd: { month: 12, day: 31 }, incorporationDate: '2015-02-10', companyNumber: '07654321' }, ['accounts', 'ct600', 'confirmation_statement'])
    const ct600 = row(elm, 'ct600', '2026-12-31')
    const payment = row(elm, 'ct_payment', '2026-12-31')

    const done = stop(p.db, manager, { clientId: elm, fact: 'both', ceasedOn: '2026-12-31', tradingCeasedOn: '2026-06-30' }, NOW)
    expect(done.finalCtPeriod).toMatchObject({ startsOn: '2026-01-01', endsOn: '2026-06-30', paymentDue: '2027-04-01', ct600Due: '2027-12-31', recorded: true })
    expect(periods(elm)).toMatchObject([{ scope: 'ct', starts_on: '2026-01-01', ends_on: '2026-06-30', change: 'final', origin: 'stop' }])
    expect(row(elm, 'ct600', '2026-06-30')).toMatchObject({ id: ct600.id, status: 'open', due_date: '2027-12-31' })
    expect(row(elm, 'ct_payment', '2026-06-30')).toMatchObject({ id: payment.id, status: 'open', due_date: '2027-04-01' })
    // No Corporation Tax period ends on the day the company was dissolved.
    expect(rowsOf(elm).filter((r) => (r.kind === 'ct600' || r.kind === 'ct_payment') && r.period_end === '2026-12-31')).toEqual([])
    expect(done.ctPeriodEndsOnStop).toBeNull()
  })

  it('may be declined with a reason; then the plan problem ct_period_ends_on_stop shows the earlier payment date', () => {
    const payment = row(alder, 'ct_payment', '2027-03-31')
    expect(() => stop(p.db, manager, { clientId: alder, ...TRADING, finalCtPeriod: 'decline' }, NOW)).toThrow('Enter why the final Corporation Tax period is declined.')
    expect(tradingCeasedOn(alder)).toBeNull()

    const preview = previewStop(p.db, manager, { clientId: alder, ...TRADING, finalCtPeriod: 'decline' }, NOW)
    expect(preview.finalCtPeriod).toMatchObject({ recorded: false, declined: true, declinedReason: null, moved: [] })
    expect(preview.ctPeriodEndsOnStop).toMatchObject({ code: CT_PERIOD_ENDS_ON_STOP, paymentDue: '2027-10-01', paymentDueNow: '2028-01-01' })

    const reason = 'Checking the date trading stopped with the directors'
    const done = stop(p.db, manager, { clientId: alder, ...TRADING, finalCtPeriod: 'decline', finalCtDeclinedReason: reason }, NOW)
    expect(done.finalCtPeriod).toMatchObject({ recorded: false, declined: true, declinedReason: reason, id: null })
    expect(periods(alder)).toEqual([])
    // The CT rows stay on the period worked out from the year end.
    expect(row(alder, 'ct_payment', '2027-03-31')).toMatchObject({ id: payment.id, status: 'open', due_date: '2028-01-01' })
    expect(done.ctPeriodEndsOnStop).toEqual({
      code: CT_PERIOD_ENDS_ON_STOP,
      tradingStoppedOn: '2026-12-31',
      startsOn: '2026-04-01',
      endsOn: '2026-12-31',
      paymentDue: '2027-10-01',
      ct600Due: '2028-03-31',
      runningEndsOn: '2027-03-31',
      paymentDueNow: '2028-01-01',
      declinedReason: reason,
      message:
        'Trading stopped on 31 December 2026, so the Corporation Tax period ends then (CTA 2009 s10(1)(c)) and its payment is due 1 October 2027, not 1 January 2028 as the deadlines have it now. Record the final Corporation Tax period, 1 April 2026 to 31 December 2026.'
    })
    // It shows for everyone who can see the client, until a final period is recorded.
    expect(ctPeriodEndsOnStop(p.db, staff, { clientId: alder }, NOW)).toEqual(done.ctPeriodEndsOnStop)
    expect(p.audit('deadlines.stop').at(-1)!.summary).toContain(`declined the final Corporation Tax period (${reason})`)
    expect(p.audit('deadlines.stop').at(-1)!.after).toMatchObject({ finalCtProposed: true, finalCtPeriodId: null, finalCtDeclined: reason })

    // The undo has no period to remove; with the trading stop gone, so is the problem.
    expect(undoStop(p.db, manager, { clientId: alder }, NOW).finalCtPeriod).toBeNull()
    expect(ctPeriodEndsOnStop(p.db, staff, { clientId: alder }, NOW)).toBeNull()
  })

  it('shows the plan problem when a trading stop exists without one', () => {
    const payment = row(alder, 'ct_payment', '2027-03-31')
    const done = stop(p.db, manager, { clientId: alder, ...TRADING }, NOW)
    // A person removes the stop's period on the Accounting periods card: the rows go back, and the problem shows.
    removePeriod(p.db, manager, { id: done.finalCtPeriod!.id! }, NOW)
    expect(row(alder, 'ct_payment', '2027-03-31')).toMatchObject({ id: payment.id, due_date: '2028-01-01' })
    expect(ctPeriodEndsOnStop(p.db, manager, { clientId: alder }, NOW)).toMatchObject({
      code: CT_PERIOD_ENDS_ON_STOP,
      tradingStoppedOn: '2026-12-31',
      startsOn: '2026-04-01',
      endsOn: '2026-12-31',
      paymentDue: '2027-10-01',
      declinedReason: null
    })
    // The undo then finds no period of the stop's to remove.
    expect(undoStop(p.db, manager, { clientId: alder }, NOW).finalCtPeriod).toBeNull()
  })

  it('is left out when its check finds something wrong, and refused when asked for so', () => {
    // The CT payment for the year to 31 Mar 2027 is marked paid already.
    filed(row(alder, 'ct_payment', '2027-03-31').id)
    const error = 'Reopen it first: the Corporation Tax payment for the period ending 31 Mar 2027 is marked paid, and this change touches that period.'
    const preview = previewStop(p.db, manager, { clientId: alder, ...TRADING }, NOW)
    expect(preview.finalCtPeriod).toMatchObject({ recorded: false, declined: false, errors: [error], moved: [] })
    expect(preview.ctPeriodEndsOnStop).toMatchObject({ code: CT_PERIOD_ENDS_ON_STOP, declinedReason: null })
    expect(() => stop(p.db, manager, { clientId: alder, ...TRADING, finalCtPeriod: 'record' }, NOW)).toThrow(`${error} Or decline the final Corporation Tax period, with a reason.`)
    expect(tradingCeasedOn(alder)).toBeNull()
    const done = stop(p.db, manager, { clientId: alder, ...TRADING }, NOW)
    expect(done.finalCtPeriod).toMatchObject({ recorded: false, id: null })
    expect(periods(alder)).toEqual([])
    expect(tradingCeasedOn(alder)).toBe('2026-12-31')
  })

  it('stays on undo when a filed row depends on it', () => {
    const done = stop(p.db, manager, { clientId: alder, ...TRADING }, NOW)
    const paid = row(alder, 'ct_payment', '2026-12-31')
    filed(paid.id)
    const undone = undoStop(p.db, manager, { clientId: alder }, NOW)
    expect(undone.finalCtPeriod).toEqual({
      id: done.finalCtPeriod!.id,
      startsOn: '2026-04-01',
      endsOn: '2026-12-31',
      removed: false,
      keptBecause: 'The Corporation Tax payment for the period ending 31 December 2026 is marked paid, so the final Corporation Tax period stays: reopen it first to remove the period.'
    })
    expect(periods(alder)).toHaveLength(1)
    expect(row(alder, 'ct_payment', '2026-12-31')).toMatchObject({ id: paid.id, status: 'filed' })
    expect(tradingCeasedOn(alder)).toBeNull()
    expect(p.audit('deadlines.undoStop').at(-1)!.summary).toContain('kept the final Corporation Tax period, as a filed row depends on it')
  })

  it('proposes none for a stop of the business alone, a client paying no Corporation Tax, or once one is recorded', async () => {
    expect(previewStop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: '2026-12-31' }, NOW)).toMatchObject({ finalCtPeriod: null, ctPeriodEndsOnStop: null })
    const llp = await p.client('Birch Partners LLP', { incorporationDate: '2015-01-05', companyNumber: 'OC123456', yearEnd: { month: 3, day: 31 } }, ['accounts', 'confirmation_statement'], 'llp')
    expect(previewStop(p.db, manager, { clientId: llp, fact: 'trading', tradingCeasedOn: '2026-06-30' }, NOW)).toMatchObject({ finalCtPeriod: null, ctPeriodEndsOnStop: null })
    stop(p.db, manager, { clientId: alder, ...TRADING }, NOW)
    // A later stop recording the day the business ceased finds the final period on file.
    expect(previewStop(p.db, manager, { clientId: alder, fact: 'both', ceasedOn: '2027-03-31', tradingCeasedOn: '2026-12-31' }, NOW)).toMatchObject({
      finalCtPeriod: null,
      ctPeriodEndsOnStop: null
    })
  })
})

describe('Companies House’s cessation date as the stop’s suggested date (07 §36.5, C15.32c)', () => {
  let p: Practice
  /** What the fake Companies House source supplies, by client id, as P7.52a's source does while the data is fresh. */
  const supplied = new Map<number, SuppliedDeadlineFacts & { chCeasedOn?: string }>()
  const ceasedOn = (id: number): unknown => (p.db.prepare('SELECT ceased_on FROM clients WHERE id = ?').get(id) as { ceased_on: unknown }).ceased_on

  beforeEach(() => {
    p = practice()
    supplied.clear()
    registerDeadlineFactSource({
      id: 'integrations.companiesHouse.test',
      supply: (_db, clientIds) => new Map(clientIds.filter((id) => supplied.has(id)).map((id) => [id, supplied.get(id)! as SuppliedDeadlineFacts]))
    })
  })
  afterEach(() => clearDeadlineFactSources())

  it('suggests it for a company, and never applies it by itself', async () => {
    const alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, SERVICES)
    supplied.set(alder, { chCeasedOn: '2026-09-15' })
    const trading = previewStop(p.db, manager, { clientId: alder, fact: 'trading', tradingCeasedOn: '2026-06-30' }, NOW)
    expect(trading).toMatchObject({ suggestedCeasedOn: '2026-09-15', ceasedOn: null, from: '2026-06-30' })
    expect(ceasedOn(alder)).toBeNull()
    // A person may record another date: the stop takes theirs, and still reports the suggestion.
    const done = stop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: '2026-10-01' }, NOW)
    expect(done).toMatchObject({ ceasedOn: '2026-10-01', suggestedCeasedOn: '2026-09-15' })
    expect(ceasedOn(alder)).toBe('2026-10-01')
  })

  it('suggests it for an LLP', async () => {
    const llp = await p.client('Birch Partners LLP', { incorporationDate: '2015-01-05', companyNumber: 'OC123456', yearEnd: { month: 3, day: 31 } }, ['accounts', 'confirmation_statement'], 'llp')
    supplied.set(llp, { chCeasedOn: '2026-08-01' })
    expect(previewStop(p.db, manager, { clientId: llp, fact: 'ceased', ceasedOn: '2026-08-01' }, NOW).suggestedCeasedOn).toBe('2026-08-01')
    expect(ceasedOn(llp)).toBeNull()
  })

  it('suggests nothing for another kind of client, or when Companies House gives no date', async () => {
    const trader = await p.client('Cedar Joinery', {}, [], 'sole_trader')
    supplied.set(trader, { chCeasedOn: '2026-09-15' })
    expect(previewStop(p.db, manager, { clientId: trader, fact: 'ceased', ceasedOn: '2026-09-30' }, NOW).suggestedCeasedOn).toBeNull()
    const alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, SERVICES)
    supplied.set(alder, { csMadeUpTo: '2026-06-02' })
    expect(previewStop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: '2026-12-31' }, NOW).suggestedCeasedOn).toBeNull()
    supplied.set(alder, { chCeasedOn: 'not a date' })
    expect(previewStop(p.db, manager, { clientId: alder, fact: 'ceased', ceasedOn: '2026-12-31' }, NOW).suggestedCeasedOn).toBeNull()
  })
})
