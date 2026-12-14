import { beforeEach, describe, expect, it } from 'vitest'
import { regenerateDeadlines } from '@main/records/compliance'
import { getDeadline } from '@main/records/compliance/deadlines'
import { addDeadline, editDeadline, removeDeadline, revertToRules } from '@main/records/compliance/manual'
import { NEAR_DUPLICATE_DAYS, nearDuplicate } from '@shared/domain/deadlines'
import type { Actor } from '@shared/domain/roles'
import { NOW, manager, partner, practice, staff, type Practice } from './helpers'

const ALDER = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567', vatStagger: '1' }

/** What a call refuses with: its code, message and field. */
function refusal(run: () => unknown): { code: string; message: string; field?: string } {
  try {
    run()
  } catch (e) {
    const err = e as { code: string; message: string; field?: string }
    return { code: err.code, message: err.message, field: err.field }
  }
  throw new Error('The call was allowed, but should have been refused.')
}

interface Stored {
  id: number
  kind: string
  period_end: string
  source: string
  title: string | null
  due_date: string
  basis: string
  rule: string
  origin: string
  status: string
  assignee_id: number | null
  note: string | null
  created_by: number | null
}

describe('nearDuplicate', () => {
  const stored = [
    { id: 1, kind: 'vat_return' as const, periodEnd: '2026-09-30', source: '' },
    { id: 2, kind: 'vat_return' as const, periodEnd: '2026-10-08', source: '' },
    { id: 3, kind: 'accounts' as const, periodEnd: '2026-10-05', source: '' }
  ]
  it('finds the nearest of the same kind within 10 days, in either direction', () => {
    expect(NEAR_DUPLICATE_DAYS).toBe(10)
    expect(nearDuplicate({ kind: 'vat_return', periodEnd: '2026-10-05', source: '' }, stored)?.id).toBe(2)
    expect(nearDuplicate({ kind: 'vat_return', periodEnd: '2026-09-21', source: '' }, stored)?.id).toBe(1)
    expect(nearDuplicate({ kind: 'vat_return', periodEnd: '2026-10-18', source: '' }, stored)?.id).toBe(2)
  })
  it('ignores other kinds, periods more than 10 days away and the exact key', () => {
    expect(nearDuplicate({ kind: 'vat_return', periodEnd: '2026-09-19', source: '' }, stored)).toBeNull()
    expect(nearDuplicate({ kind: 'ct600', periodEnd: '2026-10-05', source: '' }, stored)).toBeNull()
    expect(nearDuplicate({ kind: 'accounts', periodEnd: '2026-10-05', source: '' }, stored)).toBeNull()
    expect(nearDuplicate({ kind: 'accounts', periodEnd: '2026-10-05', source: 'x' }, stored)?.id).toBe(3)
  })
})

describe('deadlines added and changed by hand', () => {
  let p: Practice
  let alder: number
  const row = (id: number): Stored => p.db.prepare('SELECT * FROM deadlines WHERE id = ?').get(id) as Stored
  const find = (kind: string, periodEnd: string, clientId = alder): Stored => p.db.prepare('SELECT * FROM deadlines WHERE client_id = ? AND kind = ? AND period_end = ?').get(clientId, kind, periodEnd) as Stored
  const lastAudit = (action: string): { before: Record<string, unknown> | null; after: Record<string, unknown> | null; client_id: number | null } => {
    const r = p.db.prepare('SELECT before_json, after_json, client_id FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1').get(action) as {
      before_json: string | null
      after_json: string | null
      client_id: number | null
    }
    return { before: r.before_json ? JSON.parse(r.before_json) : null, after: r.after_json ? JSON.parse(r.after_json) : null, client_id: r.client_id }
  }
  const add = (actor: Actor, req: Record<string, unknown>) => addDeadline(p.db, actor, { clientId: alder, ...req } as never, NOW)
  const recheck = (): void => void regenerateDeadlines(p.db, alder, { actor: null, now: NOW })

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'ct600', 'vat', 'confirmation_statement'])
  })

  describe('add', () => {
    it('adds an other deadline as a manual row with its own source, the client’s person and the basis, audited', () => {
      const r = add(staff, { kind: 'other', title: 'Grant claim', dueDate: '2027-02-15', why: 'The council’s deadline' })
      const stored = row(r.deadline.id)
      expect(stored).toMatchObject({ kind: 'other', title: 'Grant claim', period_end: '2027-02-15', source: 'manual:1', origin: 'manual', rule: 'manual', assignee_id: staff.id, created_by: staff.id })
      expect(stored.basis).toBe('Added by Sam Staff on 27 Oct 2026: The council’s deadline')
      expect(r.note).toBeNull()
      const audit = lastAudit('deadlines.add')
      expect(audit.client_id).toBe(alder)
      expect(audit.before).toBeNull()
      expect(audit.after).toMatchObject({ kind: 'other', due_date: '2027-02-15', origin: 'manual', source: 'manual:1' })
      // A second one on the same day takes the next source, so it is not the same key.
      expect(row(add(staff, { kind: 'other', title: 'Second claim', dueDate: '2027-02-15', why: 'Another' }).deadline.id).source).toBe('manual:2')
    })

    it('needs a title of at most 120 characters for other, and a why', () => {
      expect(refusal(() => add(staff, { kind: 'other', dueDate: '2027-02-15', why: 'x' }))).toMatchObject({ code: 'invalid', field: 'title' })
      expect(refusal(() => add(staff, { kind: 'other', title: 'x'.repeat(121), dueDate: '2027-02-15', why: 'x' }))).toMatchObject({ code: 'invalid', field: 'title' })
      expect(refusal(() => add(staff, { kind: 'other', title: 'Claim', dueDate: '2027-02-15' }))).toMatchObject({ code: 'invalid', field: 'why' })
    })

    it('lets only a manager choose someone other than the client’s person', async () => {
      expect(refusal(() => add(staff, { kind: 'other', title: 'Claim', dueDate: '2027-02-15', why: 'x', assigneeId: manager.id })).code).toBe('forbidden')
      expect(row(add(staff, { kind: 'other', title: 'Claim', dueDate: '2027-02-15', why: 'x', assigneeId: staff.id }).deadline.id).assignee_id).toBe(staff.id)
      expect(row(add(manager, { kind: 'other', title: 'Claim', dueDate: '2027-02-15', why: 'x', assigneeId: partner.id }).deadline.id).assignee_id).toBe(partner.id)
      const other = await p.client('Birch Ltd', { assignedToId: null })
      expect(refusal(() => addDeadline(p.db, staff, { clientId: other, kind: 'other', title: 'Claim', dueDate: '2027-02-15', why: 'x' }, NOW)).code).toBe('forbidden')
    })

    it('refuses a key already stored, in any status', () => {
      const vat = find('vat_return', '2026-09-30')
      expect(refusal(() => add(staff, { kind: 'vat_return', periodEnd: '2026-09-30', dueDate: '2026-11-07', why: 'x' }))).toMatchObject({
        code: 'conflict',
        message: 'There is already a VAT return for period ending 30 Sep 2026 (open). Open it instead.'
      })
      p.db.prepare("UPDATE deadlines SET status = 'filed', done_on = '2026-10-20', done_at = ? WHERE id = ?").run(NOW.toISOString(), vat.id)
      expect(refusal(() => add(manager, { kind: 'vat_return', periodEnd: '2026-09-30', dueDate: '2026-11-30', why: 'x' })).message).toBe(
        'There is already a VAT return for period ending 30 Sep 2026 (filed). Open it instead.'
      )
    })

    it('needs a confirmation for a near duplicate, then adds it as a manual row', () => {
      const req = { kind: 'vat_return', periodEnd: '2026-10-05', dueDate: '2026-11-12', why: 'HMRC set a non-standard period' }
      expect(refusal(() => add(staff, req))).toMatchObject({ code: 'conflict', field: 'confirmNearDuplicate' })
      expect(refusal(() => add(staff, req)).message).toContain('VAT return for period ending 30 Sep 2026 (open), 5 days from this one')
      const stored = row(add(staff, { ...req, confirmNearDuplicate: true }).deadline.id)
      expect(stored).toMatchObject({ origin: 'manual', rule: 'manual', source: '', period_end: '2026-10-05' })
    })

    it('allows a due date up to five years ahead, and a past one with an overdue warning', () => {
      expect(refusal(() => add(staff, { kind: 'other', title: 'Far', dueDate: '2031-10-28', why: 'x' }))).toMatchObject({ code: 'invalid', field: 'dueDate' })
      expect(add(staff, { kind: 'other', title: 'Five years', dueDate: '2031-10-27', why: 'x' }).deadline.dueDate).toBe('2031-10-27')
      const late = add(staff, { kind: 'other', title: 'Late', dueDate: '2026-10-01', why: 'x' })
      expect(late.note).toBe('It was due on 1 Oct 2026, so it is already overdue.')
      expect(late.deadline.urgency).toBe('overdue')
    })

    it('takes a tax year for a kind that has one', () => {
      const r = add(staff, { kind: 'self_assessment', taxYear: '2025-26', dueDate: '2027-01-31', why: 'A director’s return' })
      expect(row(r.deadline.id)).toMatchObject({ period_end: '2026-04-05', origin: 'manual' })
      expect(r.deadline.taxYear).toBe('2025-26')
      expect(refusal(() => add(staff, { kind: 'vat_return', taxYear: '2025-26', dueDate: '2027-01-31', why: 'x' })).field).toBe('taxYear')
    })

    it('stores a key the rules give, with their date, as one of theirs', () => {
      // The VAT quarter to 30 Sep 2027 is due more than a year ahead, so the rules have not stored it yet.
      expect(find('vat_return', '2027-09-30')).toBeUndefined()
      const r = add(staff, { kind: 'vat_return', periodEnd: '2027-09-30', dueDate: '2027-11-07' })
      const stored = row(r.deadline.id)
      expect(stored.origin).toBe('generated')
      expect(stored.rule).toMatch(/^vat\./)
      expect(stored.basis).not.toContain('Added by')
      recheck()
      expect(row(r.deadline.id)).toMatchObject({ origin: 'generated', due_date: '2027-11-07', status: 'open' })
    })

    it('refuses another date on a key the rules give for anyone but a manager, who overrides it with a reason', () => {
      const req = { kind: 'vat_return', periodEnd: '2027-09-30', dueDate: '2027-12-07' }
      expect(refusal(() => add(staff, { ...req, why: 'x' }))).toEqual({
        code: 'forbidden',
        message: 'The rules give this VAT return for period ending 30 Sep 2027, due 7 Nov 2027. A manager can change its date with a reason.',
        field: undefined
      })
      expect(refusal(() => add(manager, req)).field).toBe('why')
      const stored = row(add(manager, { ...req, why: 'HMRC agreed a later date' }).deadline.id)
      expect(stored.origin).toBe('manual')
      expect(stored.rule).toMatch(/^manual:override:generated:vat\./)
      expect(stored.basis).toBe('Due date changed by Morgan Manager on 27 Oct 2026: HMRC agreed a later date. The rules give 7 Nov 2027.')
      recheck()
      expect(row(stored.id).due_date).toBe('2027-12-07')
      expect(p.deadlines(alder).filter((d) => d.kind === 'vat_return' && d.period_end === '2027-09-30')).toHaveLength(1)
    })
  })

  describe('edit', () => {
    it('changes a manual row’s title, due date, period and why, and only onto a free key', () => {
      const id = add(staff, { kind: 'vat_return', periodEnd: '2026-10-05', dueDate: '2026-11-12', why: 'Odd period', confirmNearDuplicate: true }).deadline.id
      editDeadline(p.db, staff, { id, dueDate: '2026-11-20', periodEnd: '2026-10-10', why: 'HMRC moved it' }, NOW)
      expect(row(id)).toMatchObject({ due_date: '2026-11-20', period_end: '2026-10-10', origin: 'manual', rule: 'manual', basis: 'Added by Sam Staff on 27 Oct 2026: HMRC moved it' })
      const audit = lastAudit('deadlines.edit')
      expect(audit.before).toMatchObject({ due_date: '2026-11-12', period_end: '2026-10-05' })
      expect(audit.after).toMatchObject({ due_date: '2026-11-20', period_end: '2026-10-10' })
      expect(refusal(() => editDeadline(p.db, staff, { id, periodEnd: '2026-09-30' }, NOW)).message).toBe('There is already a VAT return for period ending 30 Sep 2026 (open). Open it instead.')
      const other = add(staff, { kind: 'other', title: 'Claim', dueDate: '2027-02-15', why: 'x' }).deadline.id
      editDeadline(p.db, staff, { id: other, title: 'Grant claim' }, NOW)
      expect(row(other).title).toBe('Grant claim')
    })

    it('overrides an open generated row’s due date for a manager with a reason, keeping its id, assignee and note, through two rechecks', () => {
      const accounts = find('accounts', '2026-03-31')
      p.db.prepare("UPDATE deadlines SET note = 'Waiting for the bank letter' WHERE id = ?").run(accounts.id)
      expect(refusal(() => editDeadline(p.db, staff, { id: accounts.id, dueDate: '2027-03-31', why: 'Extension' }, NOW)).code).toBe('forbidden')
      expect(refusal(() => editDeadline(p.db, manager, { id: accounts.id, dueDate: '2027-03-31' }, NOW)).field).toBe('why')
      expect(refusal(() => editDeadline(p.db, manager, { id: accounts.id, dueDate: '2027-03-31', periodEnd: '2026-04-30', why: 'x' }, NOW)).field).toBe('periodEnd')
      const r = editDeadline(p.db, manager, { id: accounts.id, dueDate: '2027-03-31', why: 'Companies House extension' }, NOW)
      expect(r.deadline.id).toBe(accounts.id)
      const after = row(accounts.id)
      expect(after).toMatchObject({ origin: 'manual', due_date: '2027-03-31', assignee_id: staff.id, note: 'Waiting for the bank letter', rule: `manual:override:generated:${accounts.rule}` })
      expect(after.basis).toBe('Due date changed by Morgan Manager on 27 Oct 2026: Companies House extension. The rules give 31 Dec 2026.')
      expect(lastAudit('deadlines.edit').before).toMatchObject({ origin: 'generated', due_date: '2026-12-31', rule: accounts.rule, basis: accounts.basis })
      recheck()
      recheck()
      expect(row(accounts.id)).toMatchObject({ origin: 'manual', due_date: '2027-03-31' })
      expect(p.deadlines(alder).filter((d) => d.kind === 'accounts' && d.period_end === '2026-03-31')).toHaveLength(1)
    })

    it('refuses a filed or not-needed row', () => {
      const vat = find('vat_return', '2026-09-30')
      p.db.prepare("UPDATE deadlines SET status = 'not_needed', not_needed_reason = 'x', done_at = ? WHERE id = ?").run(NOW.toISOString(), vat.id)
      expect(refusal(() => editDeadline(p.db, manager, { id: vat.id, dueDate: '2026-12-01', why: 'x' }, NOW)).message).toBe('This deadline is marked not needed. Reopen it first to change it.')
    })
  })

  describe('undo the override', () => {
    it('returns a generated override to the rules’ date, for managers only', () => {
      const accounts = find('accounts', '2026-03-31')
      editDeadline(p.db, manager, { id: accounts.id, dueDate: '2027-03-31', why: 'Extension' }, NOW)
      expect(refusal(() => revertToRules(p.db, staff, { id: accounts.id }, NOW)).code).toBe('forbidden')
      revertToRules(p.db, manager, { id: accounts.id }, NOW)
      expect(row(accounts.id)).toMatchObject({ origin: 'generated', rule: accounts.rule, due_date: '2026-12-31', basis: accounts.basis })
      expect(lastAudit('deadlines.revertToRules').before).toMatchObject({ origin: 'manual', due_date: '2027-03-31' })
      recheck()
      expect(row(accounts.id)).toMatchObject({ origin: 'generated', due_date: '2026-12-31' })
      expect(refusal(() => revertToRules(p.db, manager, { id: accounts.id }, NOW)).code).toBe('conflict')
    })

    it('refuses when the rules no longer give the key', async () => {
      const vat = find('vat_return', '2026-12-31')
      editDeadline(p.db, manager, { id: vat.id, dueDate: '2027-03-01', why: 'Agreed with HMRC' }, NOW)
      // A new VAT stagger: the rules give other quarter ends, and leave the override in place.
      await p.ok('partner', 'clients.update', { id: alder, values: { vatStagger: '2' } })
      expect(row(vat.id)).toMatchObject({ origin: 'manual', due_date: '2027-03-01' })
      expect(refusal(() => revertToRules(p.db, manager, { id: vat.id }, NOW)).message).toBe(
        'The rules no longer give this VAT return for period ending 31 Dec 2026, so it stays as a deadline kept by hand.'
      )
    })

    it('returns an imported override to the workbook’s date and basis from the audit', async () => {
      const birch = await p.client('Birch Ltd', { assignedToId: staff.id })
      const id = Number(
        p.db
          .prepare(
            "INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, rule, origin, assignee_id) VALUES (?, 'accounts', '2026-03-31', '2026-12-31', 'From the workbook', 'workbook', 'imported', ?)"
          )
          .run(birch, staff.id).lastInsertRowid
      )
      editDeadline(p.db, manager, { id, dueDate: '2027-02-28', why: 'Extension granted' }, NOW)
      expect(row(id)).toMatchObject({ origin: 'manual', rule: 'manual:override:imported:workbook', basis: 'Due date changed by Morgan Manager on 27 Oct 2026: Extension granted. The workbook gave 31 Dec 2026.' })
      editDeadline(p.db, partner, { id, dueDate: '2027-03-15', why: 'Extended again' }, NOW)
      expect(row(id).basis).toBe('Due date changed by Pat Partner on 27 Oct 2026: Extended again. The workbook gave 31 Dec 2026.')
      revertToRules(p.db, manager, { id }, NOW)
      expect(row(id)).toMatchObject({ origin: 'imported', rule: 'workbook', due_date: '2026-12-31', basis: 'From the workbook' })
    })
  })

  describe('remove', () => {
    it('removes an open manual row for its creator or a manager, audited', () => {
      const mine = add(staff, { kind: 'other', title: 'Claim', dueDate: '2027-02-15', why: 'x' }).deadline.id
      expect(removeDeadline(p.db, staff, { id: mine }, NOW)).toEqual({ removed: mine })
      expect(row(mine)).toBeUndefined()
      expect(lastAudit('deadlines.remove').before).toMatchObject({ kind: 'other', title: 'Claim' })
      const managers = add(manager, { kind: 'other', title: 'Claim', dueDate: '2027-02-15', why: 'x' }).deadline.id
      expect(refusal(() => removeDeadline(p.db, staff, { id: managers }, NOW)).code).toBe('forbidden')
      removeDeadline(p.db, partner, { id: managers }, NOW)
      expect(row(managers)).toBeUndefined()
    })

    it('refuses a generated row, an override, a filed row and one with an HMRC submission', async () => {
      const accounts = find('accounts', '2026-03-31')
      expect(refusal(() => removeDeadline(p.db, manager, { id: accounts.id }, NOW)).code).toBe('conflict')
      editDeadline(p.db, manager, { id: accounts.id, dueDate: '2027-03-31', why: 'Extension' }, NOW)
      expect(refusal(() => removeDeadline(p.db, manager, { id: accounts.id }, NOW)).message).toContain('undo the override')
      const filed = add(staff, { kind: 'other', title: 'Claim', dueDate: '2026-10-20', why: 'x' }).deadline.id
      await p.ok('staff', 'deadlines.markFiled', { id: filed, doneOn: '2026-10-20' })
      expect(refusal(() => removeDeadline(p.db, staff, { id: filed }, NOW)).message).toContain('Reopen or mark not needed')
      const linked = add(staff, { kind: 'other', title: 'Linked', dueDate: '2026-12-20', why: 'x' }).deadline.id
      p.db.prepare("INSERT INTO hmrc_submission_log (client_id, kind, submitted_on, deadline_id) VALUES (?, 'other', '2026-10-20', ?)").run(alder, linked)
      expect(refusal(() => removeDeadline(p.db, staff, { id: linked }, NOW)).message).toBe('An HMRC submission is linked to this deadline, so it can’t be removed.')
    })
  })

  describe('what each deadline says it offers (can)', () => {
    const can = (actor: Actor, id: number) => {
      const c = getDeadline(p.db, actor, id, NOW).can
      return { edit: c.edit, changeDate: c.changeDate, revert: c.revert, remove: c.remove }
    }
    const none = { edit: false, changeDate: false, revert: false, remove: false }

    it('offers a row added by hand to anyone to edit, and to remove to its creator or a manager', () => {
      const mine = add(staff, { kind: 'other', title: 'Claim', dueDate: '2027-02-15', why: 'x' }).deadline.id
      expect(can(staff, mine)).toEqual({ edit: true, changeDate: false, revert: false, remove: true })
      expect(can(manager, mine)).toEqual({ edit: true, changeDate: false, revert: false, remove: true })
      const managers = add(manager, { kind: 'other', title: 'Claim', dueDate: '2027-02-15', why: 'x' }).deadline.id
      expect(can(staff, managers)).toEqual({ edit: true, changeDate: false, revert: false, remove: false })
      expect(refusal(() => removeDeadline(p.db, staff, { id: managers }, NOW)).code).toBe('forbidden')
    })

    it('offers a worked-out row’s due date to managers only, and an override’s undo to managers only', () => {
      const accounts = find('accounts', '2026-03-31')
      expect(can(staff, accounts.id)).toEqual(none)
      expect(can(manager, accounts.id)).toEqual({ edit: false, changeDate: true, revert: false, remove: false })
      editDeadline(p.db, manager, { id: accounts.id, dueDate: '2027-03-31', why: 'Extension' }, NOW)
      expect(can(staff, accounts.id)).toEqual(none)
      expect(can(partner, accounts.id)).toEqual({ edit: false, changeDate: true, revert: true, remove: false })
      expect(refusal(() => removeDeadline(p.db, manager, { id: accounts.id }, NOW)).message).toContain('undo the override')
    })

    it('offers nothing on a filed row, and no removal with an HMRC submission linked', async () => {
      const filed = add(staff, { kind: 'other', title: 'Claim', dueDate: '2026-10-20', why: 'x' }).deadline.id
      await p.ok('staff', 'deadlines.markFiled', { id: filed, doneOn: '2026-10-20' })
      expect(can(manager, filed)).toEqual(none)
      const linked = add(staff, { kind: 'other', title: 'Linked', dueDate: '2026-12-20', why: 'x' }).deadline.id
      p.db.prepare("INSERT INTO hmrc_submission_log (client_id, kind, submitted_on, deadline_id) VALUES (?, 'other', '2026-10-20', ?)").run(alder, linked)
      expect(can(manager, linked)).toEqual({ edit: true, changeDate: false, revert: false, remove: false })
    })
  })
})
