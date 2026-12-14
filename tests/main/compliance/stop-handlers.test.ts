/**
 * The stop channels (P7.43, 07 §36.5; roles OD-53 and §30.7), called
 * through the real registry: deadlines.previewStop, deadlines.stop and
 * deadlines.undoStop each work for a manager and a partner and are refused
 * for staff, even on their own client, changing and auditing nothing; and
 * deadlines.stop and deadlines.undoStop are refused while the database is
 * read-only, for every role. The service itself is tested in stop.test.ts.
 * Made-up data only.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestIpc } from '../../helpers/ipc'
import { NOW, practice, staff, type Practice } from './helpers'

/** A made-up company: year end 31 March, VAT quarters to March, June, September and December. */
const ALDER = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02', companyNumber: '01234567', vatStagger: '1' }
const SERVICES = ['accounts', 'ct600', 'vat', 'confirmation_statement']

describe('the stop channels', () => {
  let p: Practice
  /** Assigned to the member of staff, so it is their own client. */
  let alder: number
  const ceased = (): { clientId: number; fact: 'ceased'; ceasedOn: string } => ({ clientId: alder, fact: 'ceased', ceasedOn: '2026-12-31' })
  const stopDate = (): string | null => (p.db.prepare('SELECT ceased_on FROM clients WHERE id = ?').get(alder) as { ceased_on: string | null }).ceased_on
  const everything = (): string =>
    JSON.stringify([p.db.prepare('SELECT * FROM deadlines ORDER BY id').all(), p.db.prepare('SELECT * FROM clients ORDER BY id').all(), p.ipc.auditCount()])

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Example Ltd', { ...ALDER, assignedToId: staff.id }, SERVICES)
  })

  describe('deadlines.previewStop', () => {
    it('shows the effect for a manager and a partner, writing nothing', async () => {
      const before = everything()
      for (const role of ['manager', 'partner'] as const) {
        const preview = await p.ok(role, 'deadlines.previewStop', ceased())
        expect(preview).toMatchObject({ clientId: alder, client: 'Alder Example Ltd', fact: 'ceased', from: '2026-12-31', breakerCount: 0 })
        expect(preview.removed.map((r) => `${r.kind}|${r.periodEnd}`)).toContain('vat_return|2027-06-30')
      }
      expect(everything()).toBe(before)
    })

    it('refuses staff, even on their own client', async () => {
      const before = everything()
      expect((await p.refused('staff', 'deadlines.previewStop', ceased())).code).toBe('forbidden')
      expect(everything()).toBe(before)
    })
  })

  describe('deadlines.stop and deadlines.undoStop', () => {
    it('stop and undo for a manager, and for a partner, each audited', async () => {
      for (const role of ['manager', 'partner'] as const) {
        const done = await p.ok(role, 'deadlines.stop', ceased())
        expect(done).toMatchObject({ clientId: alder, from: '2026-12-31', status: null })
        expect(stopDate()).toBe('2026-12-31')
        const undone = await p.ok(role, 'deadlines.undoStop', { clientId: alder })
        expect(undone).toMatchObject({ clientId: alder, stopId: done.stopId })
        expect(stopDate()).toBeNull()
      }
      expect(p.audit('deadlines.stop')).toHaveLength(2)
      expect(p.audit('deadlines.undoStop')).toHaveLength(2)
    })

    it('refuse staff, even on their own client, changing and auditing nothing', async () => {
      const before = everything()
      expect((await p.refused('staff', 'deadlines.stop', ceased())).code).toBe('forbidden')
      expect(everything()).toBe(before)

      await p.ok('manager', 'deadlines.stop', ceased())
      const stopped = everything()
      expect((await p.refused('staff', 'deadlines.undoStop', { clientId: alder })).code).toBe('forbidden')
      expect(everything()).toBe(stopped)
      expect(stopDate()).toBe('2026-12-31')
    })
  })

  describe('while the database is read-only', () => {
    it('refuses deadlines.stop and deadlines.undoStop, for every role, changing and auditing nothing', async () => {
      // A stop already made, so the undo has one to undo.
      await p.ok('manager', 'deadlines.stop', { ...ceased(), ceasedOn: '2027-03-31' })
      const before = everything()

      // The same practice, opened read-only.
      const readOnly = createTestIpc(p.db, { readOnly: true, now: () => NOW })
      for (const role of ['staff', 'manager', 'partner'] as const) {
        readOnly.signInAs(role)
        const calls = [readOnly.call('deadlines.stop', ceased()), readOnly.call('deadlines.undoStop', { clientId: alder })]
        for (const r of await Promise.all(calls)) {
          expect(r.ok).toBe(false)
          if (!r.ok) expect(r.error.code).toBe('read_only')
        }
      }
      expect(everything()).toBe(before)
      expect(stopDate()).toBe('2027-03-31')
    })
  })
})
