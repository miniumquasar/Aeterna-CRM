/**
 * The accounting-period channels (P7.49, 07 §36.7; roles OD-53 and §30.7),
 * called through the real registry: accountingPeriods.list works for
 * everyone who may see the client and accountingPeriods.preview for a
 * manager and a partner, writing nothing; accountingPeriods.save and
 * accountingPeriods.remove work for a manager and a partner and are refused
 * for staff, even on their own client, changing and auditing nothing; a
 * period over 18 months (CA 2006 s392(5)) is refused for a manager, with or
 * without the exception, and accepted for a partner recording it with its
 * reason; and the two writes are refused while the database is read-only,
 * for every role. The service itself is tested in periods.test.ts.
 * Made-up data only.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestIpc } from '../../helpers/ipc'
import { NOW, manager, practice, staff, type Practice } from './helpers'

/** A made-up company: year end 31 March, VAT quarters to March, June, September and December. */
const ALDER = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567', vatStagger: '1' }
const SERVICES = ['accounts', 'ct600', 'vat', 'confirmation_statement']

/** The year to 31 Mar 2027 shortened to 31 Dec 2026, the year end moving to 31 December from now on (07 §36.7). */
const SHORTENED = { startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'shortened', noticeOn: '2026-10-20', yearEnd: { month: 12, day: 31 } } as const
const REASON = 'Made-up reason: the directors moved the year end to 31 December'

/** The year to 31 Mar 2027 extended to 30 Nov 2027: 20 months, over the 18 that CA 2006 s392(5) allows. */
const LONG = {
  startsOn: '2026-04-01',
  endsOn: '2027-11-30',
  change: 'extended',
  noticeOn: '2026-10-20',
  yearEnd: { month: 11, day: 30 },
  reason: 'Made-up reason: extended while in administration'
} as const

/** A partner's exception to the 18-month limit, with why and the evidence. */
const EXCEPTION = {
  limitException: 'administration',
  limitExceptionReason: 'Made-up reason: in administration from 1 Oct 2026',
  evidence: 'Made-up evidence: the administrator’s letter'
} as const

describe('the accounting-period channels', () => {
  let p: Practice
  /** Assigned to the member of staff, so it is their own client. */
  let alder: number
  /** Assigned to the manager: another person's client, as far as staff are concerned. */
  let birch: number
  const yearEnd = (): unknown => p.db.prepare('SELECT year_end_month AS month, year_end_day AS day FROM clients WHERE id = ?').get(alder)
  const recorded = (): number => (p.db.prepare('SELECT count(*) AS n FROM accounting_periods WHERE client_id = ?').get(alder) as { n: number }).n
  /** Each moved row as kind|from|to, in kind order. */
  const moves = (moved: ReadonlyArray<{ kind: string; fromPeriodEnd: string; periodEnd: string }>): string[] =>
    moved.map((r) => `${r.kind}|${r.fromPeriodEnd}|${r.periodEnd}`).sort()
  const everything = (): string =>
    JSON.stringify([
      p.db.prepare('SELECT * FROM deadlines ORDER BY id').all(),
      p.db.prepare('SELECT * FROM accounting_periods ORDER BY id').all(),
      p.db.prepare('SELECT * FROM clients ORDER BY id').all(),
      p.ipc.auditCount()
    ])

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Example Ltd', { ...ALDER, assignedToId: staff.id }, SERVICES)
    birch = await p.client('Birch Example Ltd', { assignedToId: manager.id })
  })

  describe('accountingPeriods.list', () => {
    it('lists the periods with their sources for staff on their own client, a manager and a partner', async () => {
      for (const role of ['staff', 'manager', 'partner'] as const) {
        const list = await p.ok(role, 'accountingPeriods.list', { clientId: alder })
        expect(list).toMatchObject({ clientId: alder, client: 'Alder Example Ltd', yearEnd: { month: 3, day: 31 } })
        expect(list.periods.map((x) => [x.startsOn, x.endsOn, x.sourceLabel])).toEqual([
          ['2024-04-01', '2025-03-31', 'Worked out'],
          ['2025-04-01', '2026-03-31', 'From a filing'],
          ['2026-04-01', '2027-03-31', 'Worked out'],
          ['2027-04-01', '2028-03-31', 'Worked out']
        ])
      }
    })

    it('shows staff a period a manager recorded', async () => {
      const saved = await p.ok('manager', 'accountingPeriods.save', { clientId: alder, ...SHORTENED, reason: REASON })
      const list = await p.ok('staff', 'accountingPeriods.list', { clientId: alder })
      expect(list.yearEnd).toEqual({ month: 12, day: 31 })
      expect(list.periods.find((x) => x.id === saved.periodId)).toMatchObject({
        scope: 'accounts',
        startsOn: '2026-04-01',
        endsOn: '2026-12-31',
        source: 'recorded',
        sourceLabel: 'Recorded',
        change: 'shortened',
        origin: 'person',
        noticeOn: '2026-10-20',
        reason: REASON
      })
    })

    it('refuses staff on another person’s client', async () => {
      expect((await p.refused('staff', 'accountingPeriods.list', { clientId: birch })).code).toBe('forbidden')
    })
  })

  describe('accountingPeriods.preview', () => {
    it('shows the effect for a manager and a partner, writing nothing', async () => {
      const before = everything()
      for (const role of ['manager', 'partner'] as const) {
        const preview = await p.ok(role, 'accountingPeriods.preview', { clientId: alder, ...SHORTENED })
        expect(preview).toMatchObject({
          clientId: alder,
          client: 'Alder Example Ltd',
          yearEnd: { before: { month: 3, day: 31 }, after: { month: 12, day: 31 } },
          check: { errors: [] },
          breakerCount: 0,
          period: { id: null, scope: 'accounts', startsOn: '2026-04-01', endsOn: '2026-12-31', change: 'shortened', origin: 'person' }
        })
        // The year in progress moves in place onto the shortened period.
        expect(moves(preview.moved)).toEqual(['accounts|2027-03-31|2026-12-31', 'ct600|2027-03-31|2026-12-31', 'ct_payment|2027-03-31|2026-12-31'])
      }
      expect(everything()).toBe(before)
    })

    it('refuses staff, even on their own client', async () => {
      const before = everything()
      const r = await p.refused('staff', 'accountingPeriods.preview', { clientId: alder, ...SHORTENED })
      expect(r).toMatchObject({ code: 'forbidden', message: 'Only a manager or a partner can change a client’s accounting period.' })
      expect(everything()).toBe(before)
    })
  })

  describe('accountingPeriods.save and accountingPeriods.remove', () => {
    it('save and remove for a manager, and for a partner, each audited', async () => {
      for (const role of ['manager', 'partner'] as const) {
        const saved = await p.ok(role, 'accountingPeriods.save', { clientId: alder, ...SHORTENED, reason: REASON })
        expect(saved.periodId).toBeGreaterThan(0)
        expect(saved.period).toMatchObject({ id: saved.periodId, change: 'shortened', reason: REASON })
        expect(moves(saved.moved)).toEqual(['accounts|2027-03-31|2026-12-31', 'ct600|2027-03-31|2026-12-31', 'ct_payment|2027-03-31|2026-12-31'])
        expect(yearEnd()).toEqual({ month: 12, day: 31 })
        expect(recorded()).toBe(1)

        const removed = await p.ok(role, 'accountingPeriods.remove', { id: saved.periodId })
        expect(removed).toMatchObject({ clientId: alder, periodId: saved.periodId, yearEnd: { before: { month: 12, day: 31 }, after: { month: 3, day: 31 } } })
        expect(moves(removed.moved)).toEqual(['accounts|2026-12-31|2027-03-31', 'ct600|2026-12-31|2027-03-31', 'ct_payment|2026-12-31|2027-03-31'])
        expect(yearEnd()).toEqual({ month: 3, day: 31 })
        expect(recorded()).toBe(0)
      }
      expect(p.audit('accountingPeriods.save')).toHaveLength(2)
      expect(p.audit('accountingPeriods.remove')).toHaveLength(2)
    })

    it('refuse staff, even on their own client, changing and auditing nothing', async () => {
      const before = everything()
      const r = await p.refused('staff', 'accountingPeriods.save', { clientId: alder, ...SHORTENED, reason: REASON })
      expect(r).toMatchObject({ code: 'forbidden', message: 'Only a manager or a partner can change a client’s accounting period.' })
      expect(everything()).toBe(before)

      const saved = await p.ok('manager', 'accountingPeriods.save', { clientId: alder, ...SHORTENED, reason: REASON })
      const stored = everything()
      expect((await p.refused('staff', 'accountingPeriods.remove', { id: saved.periodId })).code).toBe('forbidden')
      expect(everything()).toBe(stored)
      expect(recorded()).toBe(1)
      expect(yearEnd()).toEqual({ month: 12, day: 31 })
    })
  })

  describe('a period over 18 months (CA 2006 s392(5))', () => {
    it('is refused for a manager, with or without the exception, changing and auditing nothing', async () => {
      const before = everything()
      // The preview shows why; the save is refused with it.
      const preview = await p.ok('manager', 'accountingPeriods.preview', { clientId: alder, ...LONG })
      expect(preview.check.errors.map((e) => e.code)).toEqual(['over_18_months'])
      expect(preview).toMatchObject({ moved: [], added: [], retired: [], removed: [] })
      const r = await p.refused('manager', 'accountingPeriods.save', { clientId: alder, ...LONG })
      expect(r.code).toBe('invalid')
      expect(r.message).toMatch(/beyond 18 months \(CA 2006 s392\(5\)\)/)
      // Only a partner records the exception.
      const excepted = await p.refused('manager', 'accountingPeriods.save', { clientId: alder, ...LONG, ...EXCEPTION })
      expect(excepted).toMatchObject({
        code: 'forbidden',
        message: 'Only a partner can record an exception to the limits on changing an accounting period (CA 2006 s392).'
      })
      expect(everything()).toBe(before)
      expect(yearEnd()).toEqual({ month: 3, day: 31 })
    })

    it('is accepted for a partner recording the exception, with its reason', async () => {
      // Without the exception, a partner is refused too.
      const plain = await p.refused('partner', 'accountingPeriods.save', { clientId: alder, ...LONG })
      expect(plain.code).toBe('invalid')
      expect(plain.message).toMatch(/18 months/)
      expect(recorded()).toBe(0)

      expect((await p.ok('partner', 'accountingPeriods.preview', { clientId: alder, ...LONG, ...EXCEPTION })).check.errors).toEqual([])
      const saved = await p.ok('partner', 'accountingPeriods.save', { clientId: alder, ...LONG, ...EXCEPTION })
      expect(saved.check.errors).toEqual([])
      expect(saved.period).toMatchObject({
        id: saved.periodId,
        startsOn: '2026-04-01',
        endsOn: '2027-11-30',
        change: 'extended',
        limitException: 'administration',
        limitExceptionReason: 'Made-up reason: in administration from 1 Oct 2026',
        evidence: 'Made-up evidence: the administrator’s letter'
      })
      expect(p.db.prepare('SELECT limit_exception, limit_exception_reason, evidence FROM accounting_periods WHERE id = ?').get(saved.periodId)).toEqual({
        limit_exception: 'administration',
        limit_exception_reason: 'Made-up reason: in administration from 1 Oct 2026',
        evidence: 'Made-up evidence: the administrator’s letter'
      })
      expect(yearEnd()).toEqual({ month: 11, day: 30 })
      const audits = p.audit('accountingPeriods.save')
      expect(audits).toHaveLength(1)
      expect(audits[0]).toMatchObject({ client_id: alder })
      expect(audits[0].summary).toMatch(/^Recorded Alder Example Ltd’s accounting period 1 Apr 2026 to 30 Nov 2027 \(extended\); the year end is now 30 November/)
    })
  })

  describe('while the database is read-only', () => {
    it('refuses accountingPeriods.save and accountingPeriods.remove, for every role, changing and auditing nothing', async () => {
      // A period already recorded, so the remove has one to remove.
      const saved = await p.ok('manager', 'accountingPeriods.save', { clientId: alder, ...SHORTENED, reason: REASON })
      const before = everything()

      // The same practice, opened read-only.
      const readOnly = createTestIpc(p.db, { readOnly: true, now: () => NOW })
      for (const role of ['staff', 'manager', 'partner'] as const) {
        readOnly.signInAs(role)
        const calls = [
          readOnly.call('accountingPeriods.save', { clientId: alder, id: saved.periodId, ...SHORTENED, ctNoticeServedOn: '2027-11-15', reason: REASON }),
          readOnly.call('accountingPeriods.save', { clientId: alder, ...LONG, ...EXCEPTION }),
          readOnly.call('accountingPeriods.remove', { id: saved.periodId })
        ]
        for (const r of await Promise.all(calls)) {
          expect(r.ok).toBe(false)
          if (!r.ok) expect(r.error.code).toBe('read_only')
        }
      }

      // The list and the preview are reads, so they still answer.
      readOnly.signInAs('manager')
      const list = await readOnly.ok('accountingPeriods.list', { clientId: alder })
      expect(list.periods.some((x) => x.id === saved.periodId)).toBe(true)
      const preview = await readOnly.ok('accountingPeriods.preview', { clientId: alder, id: saved.periodId, ...SHORTENED, ctNoticeServedOn: '2027-11-15' })
      expect(preview.period).toMatchObject({ id: saved.periodId, ctNoticeServedOn: '2027-11-15' })

      expect(everything()).toBe(before)
      expect(recorded()).toBe(1)
      expect(yearEnd()).toEqual({ month: 12, day: 31 })
    })
  })
})
