/**
 * The manual deadline channels (P7.35, 07 §36.6; roles OD-53 and §30.7),
 * called through the real registry: deadlines.add, deadlines.edit,
 * deadlines.revertToRules and deadlines.remove each succeed for a role
 * allowed to make the change and are refused for one that isn't (staff on
 * another person's client, staff giving the deadline to someone else, staff
 * changing a date the rules worked out, staff undoing an override); each is
 * refused while the database is read-only, changing and auditing nothing;
 * and staff adding a key the rules give with another date get §36.6's
 * message. The service itself is tested in manual.test.ts.
 * Made-up data only.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestIpc } from '../../helpers/ipc'
import { NOW, manager, practice, staff, type Practice } from './helpers'

const ALDER = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567', vatStagger: '1' }

/** An *other* deadline added by hand, due 15 Feb 2027. */
const claim = { kind: 'other', title: 'Made-up grant claim', dueDate: '2027-02-15', why: 'Made-up reason: the council’s deadline' } as const

interface Stored {
  id: number
  due_date: string
  origin: string
  rule: string
  assignee_id: number | null
}

describe('the manual deadline channels', () => {
  let p: Practice
  /** Assigned to the member of staff, with accounts, corporation tax, VAT and the confirmation statement. */
  let alder: number
  /** Assigned to the manager: another person's client, as far as staff are concerned. */
  let birch: number
  const row = (id: number): Stored | undefined => p.db.prepare('SELECT id, due_date, origin, rule, assignee_id FROM deadlines WHERE id = ?').get(id) as Stored | undefined
  const accountsId = (): number =>
    (p.db.prepare("SELECT id FROM deadlines WHERE client_id = ? AND kind = 'accounts' AND period_end = '2026-03-31'").get(alder) as { id: number }).id
  const everything = (): string => JSON.stringify([p.db.prepare('SELECT * FROM deadlines ORDER BY id').all(), p.ipc.auditCount()])

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Example Ltd', { ...ALDER, assignedToId: staff.id }, ['accounts', 'ct600', 'vat', 'confirmation_statement'])
    birch = await p.client('Birch Example Ltd', { assignedToId: manager.id })
  })

  describe('deadlines.add', () => {
    it('adds for staff on their own client and for managers and partners on any', async () => {
      const mine = await p.ok('staff', 'deadlines.add', { clientId: alder, ...claim })
      expect(row(mine.deadline.id)).toMatchObject({ origin: 'manual', rule: 'manual', assignee_id: staff.id })
      const managers = await p.ok('manager', 'deadlines.add', { clientId: birch, ...claim })
      expect(row(managers.deadline.id)?.assignee_id).toBe(manager.id)
      const partners = await p.ok('partner', 'deadlines.add', { clientId: alder, ...claim, title: 'Made-up second claim' })
      expect(row(partners.deadline.id)?.origin).toBe('manual')
      expect(p.audit('deadlines.add')).toHaveLength(3)
    })

    it('refuses staff on another person’s client', async () => {
      const before = everything()
      const r = await p.refused('staff', 'deadlines.add', { clientId: birch, ...claim })
      expect(r.code).toBe('forbidden')
      expect(everything()).toBe(before)
    })

    it('refuses staff giving the deadline to someone else, and lets a manager', async () => {
      const r = await p.refused('staff', 'deadlines.add', { clientId: alder, ...claim, assigneeId: manager.id })
      expect(r).toMatchObject({ code: 'forbidden', message: 'Only a manager or a partner can give a deadline to someone other than the client’s person.' })
      // The manager doesn't look after Alder, so the client's person is given it, chosen by a manager.
      const given = await p.ok('manager', 'deadlines.add', { clientId: alder, ...claim, assigneeId: staff.id })
      expect(row(given.deadline.id)?.assignee_id).toBe(staff.id)
    })

    it('refuses staff another date on a key the rules give, with §36.6’s message, and stores the rules’ own date as theirs', async () => {
      const req = { clientId: alder, kind: 'vat_return', periodEnd: '2027-09-30', why: 'Made-up reason: HMRC agreed a later date' } as const
      const r = await p.refused('staff', 'deadlines.add', { ...req, dueDate: '2027-12-07' })
      expect(r).toMatchObject({
        code: 'forbidden',
        message: 'The rules give this VAT return for period ending 30 Sep 2027, due 7 Nov 2027. A manager can change its date with a reason.'
      })
      const theirs = await p.ok('staff', 'deadlines.add', { ...req, dueDate: '2027-11-07' })
      expect(row(theirs.deadline.id)?.origin).toBe('generated')
    })

    it('lets a manager override a key the rules give with a reason', async () => {
      const r = await p.ok('manager', 'deadlines.add', { clientId: alder, kind: 'vat_return', periodEnd: '2027-09-30', dueDate: '2027-12-07', why: 'Made-up reason: HMRC agreed a later date' })
      expect(row(r.deadline.id)).toMatchObject({ origin: 'manual', due_date: '2027-12-07' })
      expect(row(r.deadline.id)?.rule).toMatch(/^manual:override:generated:vat\./)
    })
  })

  describe('deadlines.edit', () => {
    it('changes a manual row for staff on their own client', async () => {
      const id = (await p.ok('staff', 'deadlines.add', { clientId: alder, ...claim })).deadline.id
      const r = await p.ok('staff', 'deadlines.edit', { id, dueDate: '2027-02-20', why: 'Made-up reason: the council moved it' })
      expect(r.deadline.dueDate).toBe('2027-02-20')
      expect(p.audit('deadlines.edit')).toHaveLength(1)
    })

    it('refuses staff on another person’s client', async () => {
      const id = (await p.ok('manager', 'deadlines.add', { clientId: birch, ...claim })).deadline.id
      const before = everything()
      expect((await p.refused('staff', 'deadlines.edit', { id, dueDate: '2027-02-20', why: 'Made-up reason' })).code).toBe('forbidden')
      expect(everything()).toBe(before)
    })

    it('refuses staff overriding a due date the rules worked out, and lets a manager with a reason', async () => {
      const id = accountsId()
      const before = everything()
      expect((await p.refused('staff', 'deadlines.edit', { id, dueDate: '2027-03-31', why: 'Made-up reason: an extension' })).code).toBe('forbidden')
      expect(everything()).toBe(before)
      const r = await p.ok('manager', 'deadlines.edit', { id, dueDate: '2027-03-31', why: 'Made-up reason: an extension' })
      expect(r.deadline.id).toBe(id)
      expect(row(id)).toMatchObject({ origin: 'manual', due_date: '2027-03-31' })
    })
  })

  describe('deadlines.revertToRules', () => {
    it('undoes an override for a manager or a partner, and refuses staff', async () => {
      const id = accountsId()
      await p.ok('manager', 'deadlines.edit', { id, dueDate: '2027-03-31', why: 'Made-up reason: an extension' })
      const before = everything()
      expect((await p.refused('staff', 'deadlines.revertToRules', { id })).code).toBe('forbidden')
      expect(everything()).toBe(before)

      await p.ok('manager', 'deadlines.revertToRules', { id })
      expect(row(id)).toMatchObject({ origin: 'generated', due_date: '2026-12-31' })
      await p.ok('partner', 'deadlines.edit', { id, dueDate: '2027-02-28', why: 'Made-up reason: another extension' })
      await p.ok('partner', 'deadlines.revertToRules', { id })
      expect(row(id)).toMatchObject({ origin: 'generated', due_date: '2026-12-31' })
      expect(p.audit('deadlines.revertToRules')).toHaveLength(2)
    })
  })

  describe('deadlines.remove', () => {
    it('removes a manual row for the staff member who added it, and for a manager', async () => {
      const mine = (await p.ok('staff', 'deadlines.add', { clientId: alder, ...claim })).deadline.id
      expect(await p.ok('staff', 'deadlines.remove', { id: mine })).toEqual({ removed: mine })
      expect(row(mine)).toBeUndefined()
      const staffs = (await p.ok('staff', 'deadlines.add', { clientId: alder, ...claim })).deadline.id
      expect(await p.ok('manager', 'deadlines.remove', { id: staffs })).toEqual({ removed: staffs })
      expect(p.audit('deadlines.remove')).toHaveLength(2)
    })

    it('refuses staff on another person’s client, and staff removing one a manager added', async () => {
      const birchs = (await p.ok('manager', 'deadlines.add', { clientId: birch, ...claim })).deadline.id
      const managers = (await p.ok('manager', 'deadlines.add', { clientId: alder, ...claim })).deadline.id
      const before = everything()
      expect((await p.refused('staff', 'deadlines.remove', { id: birchs })).code).toBe('forbidden')
      expect((await p.refused('staff', 'deadlines.remove', { id: managers })).code).toBe('forbidden')
      expect(everything()).toBe(before)
    })
  })

  describe('while the database is read-only', () => {
    it('refuses each of the four, for every role, changing and auditing nothing', async () => {
      const manual = (await p.ok('staff', 'deadlines.add', { clientId: alder, ...claim })).deadline.id
      const overridden = accountsId()
      await p.ok('manager', 'deadlines.edit', { id: overridden, dueDate: '2027-03-31', why: 'Made-up reason: an extension' })
      const before = everything()

      // The same practice, opened read-only.
      const readOnly = createTestIpc(p.db, { readOnly: true, now: () => NOW })
      for (const role of ['staff', 'manager', 'partner'] as const) {
        readOnly.signInAs(role)
        const calls = [
          readOnly.call('deadlines.add', { clientId: alder, ...claim }),
          readOnly.call('deadlines.edit', { id: manual, dueDate: '2027-02-20', why: 'Made-up reason' }),
          readOnly.call('deadlines.revertToRules', { id: overridden }),
          readOnly.call('deadlines.remove', { id: manual })
        ]
        for (const r of await Promise.all(calls)) {
          expect(r.ok).toBe(false)
          if (!r.ok) expect(r.error.code).toBe('read_only')
        }
      }
      expect(everything()).toBe(before)
    })
  })
})
