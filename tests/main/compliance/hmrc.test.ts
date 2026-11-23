import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { recordApiSubmission } from '../../../src/main/records/compliance'
import { NOW, TODAY, manager, practice, staff, type Practice } from './helpers'

describe('the HMRC submissions log', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { yearEnd: { month: 3, day: 31 }, vatStagger: '1', assignedToId: staff.id }, ['ct600', 'vat'])
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id }, [])
  })

  it('logs a submission that files an open deadline, and says so', async () => {
    const vat = p.deadlines(alder).find((d) => d.kind === 'vat_return')!
    const r = await p.ok('staff', 'hmrc.save', {
      values: { clientId: alder, kind: 'vat_return', periodEnd: vat.period_end, submittedOn: '2026-10-25', reference: '987654321', amountPence: -12_000, deadlineId: vat.id }
    })
    expect(r.submission.client.name).toBe('Alder Bakeries Ltd')
    expect(r.submission.period).toBe('Period ending 30 Sep 2026')
    expect(r.submission.submittedBy?.name).toBe(staff.name)
    expect(r.submission.deadline).toMatchObject({ id: vat.id, status: 'filed' })
    expect(r.submission.can).toEqual({ edit: true, delete: false })
    expect(r.note).toBe('The VAT return (period ending 30 Sep 2026) is marked filed. Next: VAT return for period ending 31 Dec 2026, due 7 Feb 2027, is on the list.')
    const after = p.deadlines(alder).find((d) => d.id === vat.id)!
    expect(after.status).toBe('filed')
    expect(p.audit('deadlines.markFiled')[0].summary).toContain('with its HMRC submission')
  })

  it('puts the next deadline on the list in the same save when a submission closes one, however long ago it was due', async () => {
    // A late filer: the CT600 for the year to 31 Mar 2024 still open from the workbook, so the one to 31 Mar 2025 (due 31 Mar 2026) was too long overdue to be added.
    const elm = await p.client('Elm Bakers Ltd', { yearEnd: { month: 3, day: 31 }, assignedToId: staff.id }, ['ct600'])
    const at = NOW.toISOString()
    const old = Number(
      p.db
        .prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, assignee_id, created_at, updated_at) VALUES (?, 'ct600', '2024-03-31', '2025-03-31', 'From the workbook', 'imported', ?, ?, ?)")
        .run(elm, staff.id, at, at).lastInsertRowid
    )
    const ct600 = (): string[] =>
      p
        .deadlines(elm)
        .filter((d) => d.kind === 'ct600' && d.status === 'open')
        .map((d) => d.period_end)
    expect(ct600()).toEqual(['2024-03-31', '2026-03-31', '2027-03-31'])
    const r = await p.ok('staff', 'hmrc.save', { values: { clientId: elm, kind: 'ct600', periodEnd: '2024-03-31', submittedOn: TODAY, reference: 'CT-1', deadlineId: old } })
    expect(r.note).toBe('The Corporation Tax return (year ending 31 Mar 2024) is marked filed. Next: Corporation Tax return for year ending 31 Mar 2025 was due on 31 Mar 2026; it is now on the list as overdue.')
    expect(ct600()).toEqual(['2025-03-31', '2026-03-31', '2027-03-31'])
    expect((p.audit('deadlines.regenerate').at(-1)!.after as { added: unknown }).added).toEqual([{ deadline: 'Corporation Tax return · Year ending 31 Mar 2025 · due 31 Mar 2026', reason: 'next_after_closed' }])

    // Changing the submission afterwards, or logging one that files nothing, works nothing out again.
    const regenerated = p.audit('deadlines.regenerate').length
    const changed = await p.ok('staff', 'hmrc.save', { id: r.submission.id, values: { reference: 'CT-2' } })
    expect(changed.note).toBeNull()
    expect((await p.ok('staff', 'hmrc.save', { values: { clientId: elm, kind: 'other', submittedOn: TODAY } })).note).toBeNull()
    expect(p.audit('deadlines.regenerate')).toHaveLength(regenerated)
  })

  it('checks the kind of return, its period or tax year, the date and the deadline', async () => {
    const base = { clientId: alder, submittedOn: TODAY }
    expect((await p.refused('staff', 'hmrc.save', { values: { ...base, kind: 'self_assessment' } })).field).toBe('taxYear')
    expect((await p.refused('staff', 'hmrc.save', { values: { ...base, kind: 'vat_return' } })).field).toBe('periodEnd')
    expect((await p.refused('staff', 'hmrc.save', { values: { ...base, kind: 'self_assessment', taxYear: '2025/2027' } })).field).toBe('taxYear')
    expect((await p.refused('staff', 'hmrc.save', { values: { ...base, kind: 'other', submittedOn: '2027-01-01' } })).message).toBe('The date it was submitted can’t be in the future.')
    const ct = p.deadlines(alder).find((d) => d.kind === 'ct600')!
    // The year to 31 Mar 2026, which has ended, so the refusal is about the kind of return, not the filing guard.
    expect([ct.period_end, ct.period_end < TODAY]).toEqual(['2026-03-31', true])
    const wrong =await p.refused('staff', 'hmrc.save', { values: { ...base, kind: 'vat_return', periodEnd: '2026-09-30', deadlineId: ct.id } })
    expect(wrong.message).toBe('A VAT return can’t file a Corporation Tax return deadline.')
    // "2025/26" reads as 2025-26.
    const sa = await p.ok('staff', 'hmrc.save', { values: { ...base, kind: 'self_assessment', taxYear: '2025/26' } })
    expect(sa.submission.taxYear).toBe('2025-26')
    expect(sa.submission.period).toBe('Tax year 2025-26')
  })

  it('refuses to link a submission to a period still running, or to an ended one with a date on or before its end (the filing guard)', async () => {
    const vatRows = (): ReturnType<Practice['deadlines']> => p.deadlines(alder).filter((d) => d.kind === 'vat_return')
    const [ended, running] = vatRows()
    expect([ended.period_end, running.period_end]).toEqual(['2026-09-30', '2026-12-31'])
    const base = { clientId: alder, kind: 'vat_return' as const, submittedOn: TODAY, reference: '987654321' }
    const before = p.ipc.auditCount()

    // A period still running is refused under the deadline, whatever the date.
    const now = await p.refused('staff', 'hmrc.save', { values: { ...base, periodEnd: running.period_end, deadlineId: running.id } })
    expect(now).toEqual({ code: 'conflict', message: 'This period ends on 31 Dec 2026; it can’t be filed yet.', field: 'deadlineId' })
    // One that has ended, submitted on its last day or earlier, is refused under the date.
    for (const submittedOn of ['2026-09-30', '2026-09-01']) {
      const early = await p.refused('staff', 'hmrc.save', { values: { ...base, periodEnd: ended.period_end, submittedOn, deadlineId: ended.id } })
      expect(early).toEqual({ code: 'invalid', message: 'This period ended on 30 Sep 2026, so it can only have been filed after that.', field: 'submittedOn' })
    }
    // Nothing was logged or filed.
    expect((await p.ok('staff', 'hmrc.list', {})).total).toBe(0)
    expect(vatRows().map((d) => d.status)).toEqual(['open', 'open', 'open', 'open'])
    expect(p.ipc.auditCount()).toBe(before)

    // A submission logged without its deadline is checked by the date it already has when it is linked later.
    const { submission } = await p.ok('staff', 'hmrc.save', { values: { ...base, periodEnd: ended.period_end, submittedOn: '2026-09-30' } })
    const later = await p.refused('staff', 'hmrc.save', { id: submission.id, values: { deadlineId: ended.id } })
    expect(later).toEqual({ code: 'invalid', message: 'This period ended on 30 Sep 2026, so it can only have been filed after that.', field: 'submittedOn' })
    // With its date put right, it files the period that has ended.
    const linked = await p.ok('staff', 'hmrc.save', { id: submission.id, values: { submittedOn: '2026-10-01', deadlineId: ended.id } })
    expect(linked.submission.deadline).toMatchObject({ id: ended.id, status: 'filed' })
    expect(vatRows().map((d) => d.status)).toEqual(['filed', 'open', 'open', 'open'])
  })

  it('lists with filters, scoped to the person', async () => {
    await p.ok('staff', 'hmrc.save', { values: { clientId: alder, kind: 'vat_return', periodEnd: '2026-06-30', submittedOn: '2026-08-01', reference: 'AAA111' } })
    await p.ok('manager', 'hmrc.save', { values: { clientId: cedar, kind: 'ct600', periodEnd: '2025-12-31', submittedOn: '2026-09-01', outcome: 'pending' } })
    await p.ok('manager', 'hmrc.save', { values: { clientId: cedar, kind: 'other', submittedOn: '2026-10-01', notes: 'Overpayment relief claim' } })
    const everyone = await p.ok('manager', 'hmrc.list', {})
    expect(everyone.rows.map((r) => r.submittedOn)).toEqual(['2026-10-01', '2026-09-01', '2026-08-01'])
    expect(everyone.people.map((x) => x.name)).toEqual(['Morgan Manager', 'Sam Staff'])
    expect((await p.ok('staff', 'hmrc.list', {})).rows.map((r) => r.client.id)).toEqual([alder])
    expect((await p.ok('manager', 'hmrc.list', { outcome: 'pending' })).rows.map((r) => r.kind)).toEqual(['ct600'])
    expect((await p.ok('manager', 'hmrc.list', { kind: 'vat_return' })).total).toBe(1)
    expect((await p.ok('manager', 'hmrc.list', { submittedBy: staff.id })).total).toBe(1)
    expect((await p.ok('manager', 'hmrc.list', { from: '2026-08-15', to: '2026-09-30' })).rows.map((r) => r.kind)).toEqual(['ct600'])
    expect((await p.ok('manager', 'hmrc.list', { search: 'aaa111' })).total).toBe(1)
    expect((await p.ok('manager', 'hmrc.list', { search: 'relief' })).total).toBe(1)
    expect((await p.refused('manager', 'hmrc.list', { from: '2026-10-01', to: '2026-09-01' })).field).toBe('to')
    expect((await p.refused('staff', 'hmrc.list', { clientId: cedar })).code).toBe('forbidden')
  })

  it('edits a submission, recording what changed; only a partner deletes one', async () => {
    const { submission } = await p.ok('staff', 'hmrc.save', { values: { clientId: alder, kind: 'vat_return', periodEnd: '2026-06-30', submittedOn: '2026-08-01' } })
    const edited = await p.ok('staff', 'hmrc.save', { id: submission.id, values: { reference: 'BBB222', outcome: 'rejected' } })
    expect(edited.submission.reference).toBe('BBB222')
    expect(edited.submission.outcome).toBe('rejected')
    expect(p.audit('hmrc.update')[0].summary).toBe('Changed the HMRC submission of the VAT return for Alder Bakeries Ltd (reference, outcome)')
    // Saving the same values again changes nothing.
    const before = p.ipc.auditCount()
    await p.ok('staff', 'hmrc.save', { id: submission.id, values: { reference: 'BBB222' } })
    expect(p.ipc.auditCount()).toBe(before)
    expect((await p.refused('manager', 'hmrc.delete', { id: submission.id })).message).toBe('Only a partner can delete an HMRC submission.')
    await p.ok('partner', 'hmrc.delete', { id: submission.id })
    expect((await p.ok('partner', 'hmrc.list', {})).total).toBe(0)
    expect(p.audit('hmrc.delete')[0].summary).toBe('Deleted the HMRC submission of the VAT return for Alder Bakeries Ltd (submitted 1 Aug 2026)')
    expect((await p.refused('partner', 'hmrc.get', { id: submission.id })).code).toBe('not_found')
  })
})

describe('roll-forward from the submission log (C15.9a, 07 §36.4)', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  type Row = { id: number; period_end: string; due_date: string; status: string; historic: number; origin: string }
  const rowsOf = (clientId: number, kind: string): Row[] =>
    p.db.prepare('SELECT id, period_end, due_date, status, historic, origin FROM deadlines WHERE client_id = ? AND kind = ? ORDER BY period_end').all(clientId, kind) as Row[]

  it('stores the successor live in the same transaction as the save, and says so in the result note', async () => {
    // A late filer: the CT600 for the year to 31 Mar 2024 still open from the workbook, and nothing stored for the year to 31 Mar 2025.
    const elm = await p.client('Elm Bakers Ltd', { yearEnd: { month: 3, day: 31 }, assignedToId: staff.id }, ['ct600'])
    const at = NOW.toISOString()
    const old = Number(
      p.db
        .prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, assignee_id, created_at, updated_at) VALUES (?, 'ct600', '2024-03-31', '2025-03-31', 'From the workbook', 'imported', ?, ?, ?)")
        .run(elm, staff.id, at, at).lastInsertRowid
    )
    expect(rowsOf(elm, 'ct600').map((r) => r.period_end)).toEqual(['2024-03-31', '2026-03-31', '2027-03-31'])
    const save = { values: { clientId: elm, kind: 'ct600' as const, periodEnd: '2024-03-31', submittedOn: TODAY, reference: 'CT-1', deadlineId: old } }

    // When the successor can't be stored, the whole save is undone: no submission logged, the deadline still open, nothing in the audit log.
    p.db.exec("CREATE TEMP TRIGGER no_successor BEFORE INSERT ON deadlines WHEN NEW.kind = 'ct600' AND NEW.period_end = '2025-03-31' BEGIN SELECT RAISE(ABORT, 'no successor'); END")
    const before = p.ipc.auditCount()
    expect((await p.refused('staff', 'hmrc.save', save)).code).toBe('internal')
    expect(p.db.prepare('SELECT count(*) AS n FROM hmrc_submission_log').get()).toEqual({ n: 0 })
    expect(rowsOf(elm, 'ct600').map((r) => [r.period_end, r.status])).toEqual([
      ['2024-03-31', 'open'],
      ['2026-03-31', 'open'],
      ['2027-03-31', 'open']
    ])
    expect(p.ipc.auditCount()).toBe(before)

    // With it storable, one save logs the submission, files the deadline and stores the successor live (not historic), overdue as it is.
    p.db.exec('DROP TRIGGER no_successor')
    const last = (p.db.prepare('SELECT max(id) AS id FROM audit_log').get() as { id: number }).id
    const r = await p.ok('staff', 'hmrc.save', save)
    expect(r.submission.deadline).toMatchObject({ id: old, status: 'filed' })
    expect(r.note).toBe('The Corporation Tax return (year ending 31 Mar 2024) is marked filed. Next: Corporation Tax return for year ending 31 Mar 2025 was due on 31 Mar 2026; it is now on the list as overdue.')
    expect(rowsOf(elm, 'ct600').map((r) => [r.period_end, r.due_date, r.status, r.historic])).toEqual([
      ['2024-03-31', '2025-03-31', 'filed', 0],
      ['2025-03-31', '2026-03-31', 'open', 0],
      ['2026-03-31', '2027-03-31', 'open', 0],
      ['2027-03-31', '2028-03-31', 'open', 0]
    ])
    // The submission, the filing and the successor were written by the one save, in that order.
    const order = p.db.prepare('SELECT action FROM audit_log WHERE id > ? ORDER BY id').all(last) as Array<{ action: string }>
    expect(order.map((a) => a.action)).toEqual(['hmrc.create', 'deadlines.markFiled', 'deadlines.regenerate'])
    expect((p.audit('deadlines.regenerate').at(-1)!.after as { added: unknown }).added).toEqual([{ deadline: 'Corporation Tax return · Year ending 31 Mar 2025 · due 31 Mar 2026', reason: 'next_after_closed' }])
  })

  it('gives a confirmation statement filed early with its made-up-to date a successor made up a year later and due 14 days after', async () => {
    // Anniversary 15 Mar; filed on 1 Nov 2026, made up to that day, no Companies House data (the example in 07 §36.4).
    p.setNow(new Date('2026-11-01T10:00:00Z'))
    const hazel = await p.client('Hazel Florists Ltd', { incorporationDate: '2014-03-15', assignedToId: staff.id }, ['confirmation_statement'])
    const [open] = rowsOf(hazel, 'confirmation_statement')
    expect([open.period_end, open.due_date, open.status]).toEqual(['2027-03-15', '2027-03-29', 'open'])
    const r = await p.ok('staff', 'deadlines.markFiled', { id: open.id, doneOn: '2026-11-01', madeUpTo: '2026-11-01' })
    expect(r.note).toBe('It was made up to 1 Nov 2026, so the next review period starts the day after. Next: Confirmation statement made up to 1 Nov 2027, due 15 Nov 2027, is on the list.')
    expect(rowsOf(hazel, 'confirmation_statement').map((x) => [x.id, x.period_end, x.due_date, x.status, x.historic])).toEqual([
      [open.id, '2026-11-01', '2027-03-29', 'filed', 0],
      [expect.any(Number), '2027-11-01', '2027-11-15', 'open', 0]
    ])
  })

  it('moves the open successor on the old anniversary in place, never duplicating it', async () => {
    // Taken on on 20 Mar 2026: the statement made up to 15 Mar 2026 and its successor, made up to 15 Mar 2027, are both on the list.
    p.setNow(new Date('2026-03-20T10:00:00Z'))
    const hazel = await p.client('Hazel Florists Ltd', { incorporationDate: '2014-03-15', assignedToId: staff.id }, ['confirmation_statement'])
    const [last, successor] = rowsOf(hazel, 'confirmation_statement')
    expect([last, successor].map((x) => [x.period_end, x.due_date, x.status])).toEqual([
      ['2026-03-15', '2026-03-29', 'open'],
      ['2027-03-15', '2027-03-29', 'open']
    ])
    // It was in fact filed early, on 10 Mar 2026, made up to that day.
    const r = await p.ok('staff', 'deadlines.markFiled', { id: last.id, doneOn: '2026-03-10', madeUpTo: '2026-03-10' })
    expect(r.note).toBe('It was made up to 10 Mar 2026, so the next review period starts the day after. Next: Confirmation statement made up to 10 Mar 2027, due 24 Mar 2027, is on the list.')
    expect(rowsOf(hazel, 'confirmation_statement').map((x) => [x.id, x.period_end, x.due_date, x.status, x.origin])).toEqual([
      [last.id, '2026-03-10', '2026-03-29', 'filed', 'generated'],
      [successor.id, '2027-03-10', '2027-03-24', 'open', 'generated']
    ])
    const after = p.audit('deadlines.regenerate').at(-1)!.after as { added: unknown[]; removed: unknown[]; moved: Array<{ before: { period_end: string }; after: { period_end: string } }> }
    expect([after.added, after.removed]).toEqual([[], []])
    expect(after.moved.map((m) => [m.before.period_end, m.after.period_end])).toEqual([['2027-03-15', '2027-03-10']])
  })
})

describe('a return filed through the HMRC API (recordApiSubmission)', () => {
  let p: Practice
  let alder: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { yearEnd: { month: 3, day: 31 }, vatStagger: '1', assignedToId: manager.id }, ['vat'])
  })
  const vatRows = (): ReturnType<Practice['deadlines']> => p.deadlines(alder).filter((d) => d.kind === 'vat_return')
  const logRows = (): Array<{ reference: string | null; deadline_id: number | null; outcome: string; submitted_on: string; submitted_by: number; amount_pence: number | null; notes: string | null }> =>
    p.db.prepare('SELECT reference, deadline_id, outcome, submitted_on, submitted_by, amount_pence, notes FROM hmrc_submission_log WHERE client_id = ?').all(alder) as never

  it('marks the deadline for the period filed and logs one submission with the form bundle number as its reference', () => {
    const [ended] = vatRows()
    expect([ended.period_end, ended.status]).toEqual(['2026-09-30', 'open'])
    const r = recordApiSubmission(p.db, manager, { clientId: alder, kind: 'vat_return', periodEnd: ended.period_end, processedAt: '2026-10-27T09:58:12.000Z', formBundleNumber: '123456789012', amountPence: 41_250 }, NOW)
    expect(r.submission).toMatchObject({ reference: '123456789012', outcome: 'accepted', submittedOn: TODAY, submittedBy: { id: manager.id }, deadline: { id: ended.id, status: 'filed' } })
    expect(r.note).toBe('The VAT return (period ending 30 Sep 2026) is marked filed. Next: VAT return for period ending 31 Dec 2026, due 7 Feb 2027, is on the list.')
    expect(vatRows().find((d) => d.id === ended.id)!.status).toBe('filed')
    expect(p.db.prepare('SELECT done_on, reference FROM deadlines WHERE id = ?').get(ended.id)).toEqual({ done_on: TODAY, reference: '123456789012' })
    expect(logRows()).toEqual([{ reference: '123456789012', deadline_id: ended.id, outcome: 'accepted', submitted_on: TODAY, submitted_by: manager.id, amount_pence: 41_250, notes: 'Filed through the HMRC API.' }])
    expect(p.audit('hmrc.create')[0].summary).toBe('Logged the VAT return for Alder Bakeries Ltd, filed through the HMRC API')
    expect(p.audit('deadlines.markFiled')[0].summary).toContain('with its HMRC submission through the API')
  })

  it('files the deadline it is given, keeps the London date of the processing time, and says when HMRC gave no form bundle number', () => {
    const [ended] = vatRows()
    // 23:30 UTC on 26 Oct is 23:30 in London (GMT from 25 Oct), still the 26th.
    const r = recordApiSubmission(p.db, manager, { clientId: alder, kind: 'vat_return', periodEnd: ended.period_end, processedAt: '2026-10-26T23:30:00Z', formBundleNumber: null, deadlineId: ended.id }, NOW)
    expect(r.submission).toMatchObject({ reference: null, submittedOn: '2026-10-26', deadline: { id: ended.id, status: 'filed' } })
    expect(logRows()[0].notes).toBe('Filed through the HMRC API. The form bundle number was not returned by HMRC.')
  })

  it('logs the return without filing anything when its deadline was already marked filed by hand', async () => {
    const [ended] = vatRows()
    await p.ok('manager', 'deadlines.markFiled', { id: ended.id, doneOn: TODAY })
    const r = recordApiSubmission(p.db, manager, { clientId: alder, kind: 'vat_return', periodEnd: ended.period_end, processedAt: NOW.toISOString(), formBundleNumber: '123456789012' }, NOW)
    expect(r.submission.deadline).toBeNull()
    expect(r.note).toBeNull()
    expect(logRows()).toHaveLength(1)
    expect(() => recordApiSubmission(p.db, manager, { clientId: alder, kind: 'vat_return', periodEnd: '2026-06-30', processedAt: 'soon', formBundleNumber: '1' }, NOW)).toThrow('HMRC’s processing date isn’t a date.')
  })

  it('imports nothing from the integrations domain', () => {
    const dir = join(__dirname, '../../../src/main/records/compliance')
    for (const file of readdirSync(dir)) {
      const source = readFileSync(join(dir, file), 'utf8')
      expect([file, /from '[^']*integrations[^']*'/.test(source)]).toEqual([file, false])
    }
  })
})
