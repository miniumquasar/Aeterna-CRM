import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearDeadlineFactSources, deadlineSummary, openDeadlines, regenerateDeadlines, registerDeadlineFactSource, type SuppliedDeadlineFacts } from '@main/records/compliance'
import { keptNote, previewStop, stop, stoppedReason, undoStop } from '@main/records/compliance/stop'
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
