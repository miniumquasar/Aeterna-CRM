/** How long a lost enquiry and a held message are kept (src/main/intake/settings.ts). Everyone here is made up. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '@shared/domain/roles'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { setSetting } from '@main/db/settings'
import { setMessagesKeeper } from '@main/intake/messages-keeper'
import { intakePeriods, readIntakePeriods, saveIntakePeriods } from '@main/intake/settings'

const PARTNER = { id: 1, name: 'Pat Partner', role: 'partner' } as Actor
const MANAGER = { id: 2, name: 'Mo Manager', role: 'manager' } as Actor
const SAM = { id: 3, name: 'Sam Staff', role: 'staff' } as Actor
const NOW = new Date('2026-12-30T10:00:00.000Z')

let db: Db
beforeEach(() => {
  db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  for (const a of [PARTNER, MANAGER, SAM]) db.prepare('INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, ?)').run(a.id, a.name.toLowerCase().replace(' ', '.'), a.name, a.role)
  const lost = db.prepare("INSERT INTO enquiries (id, name, status, lost_reason, lost_on, erase_on) VALUES (?, ?, 'lost', 'price', ?, date(?, '+90 days'))")
  lost.run(1, 'Harbour Test Ltd', '2026-12-29', '2026-12-29')
  lost.run(2, 'Quay Test LLP', '2026-11-20', '2026-11-20')
  lost.run(3, 'Dock Test', '2026-09-01', '2026-09-01')
  db.prepare("INSERT INTO enquiries (id, name) VALUES (4, 'Pier Test Ltd')").run()
})
afterEach(() => setMessagesKeeper(null))

const days = (): unknown[] => db.prepare('SELECT erase_on FROM enquiries ORDER BY id').pluck().all()
const DAYS_BEFORE = ['2027-03-29', '2027-02-18', '2026-11-30', null]

describe('how long enquiries and messages are kept', () => {
  it('is 90 days each until somebody says otherwise, and whenever what is stored is not a period', () => {
    expect(intakePeriods(db)).toEqual({ lostDays: 90, heldDays: 90 })
    for (const wrong of ['30', 0, 29, 366, 45.5, null]) {
      setSetting(db, 'intake', 'lostDays', wrong)
      expect(intakePeriods(db).lostDays, String(wrong)).toBe(90)
    }
  })

  it('is read by managers and partners, and changed by partners alone', () => {
    expect(readIntakePeriods(db, MANAGER)).toEqual({ lostDays: 90, heldDays: 90 })
    expect(() => readIntakePeriods(db, SAM)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    for (const actor of [MANAGER, SAM]) expect(() => saveIntakePeriods(db, actor, { lostDays: 120 }, NOW)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    expect(days()).toEqual(DAYS_BEFORE)
  })

  it('moves the day of each lost enquiry with a new period, and is audited', () => {
    expect(saveIntakePeriods(db, PARTNER, { lostDays: 120 }, NOW)).toEqual({ saved: { lostDays: 120, heldDays: 90 } })
    expect(days()).toEqual(['2027-04-28', '2027-03-20', '2026-12-30', null])
    expect(intakePeriods(db)).toEqual({ lostDays: 120, heldDays: 90 })
    expect(db.prepare("SELECT action, before_json, after_json FROM audit_log WHERE action = 'intake.settings'").all()).toEqual([
      { action: 'intake.settings', before_json: '{"lostDays":90,"heldDays":90}', after_json: '{"lostDays":120,"heldDays":90}' }
    ])
  })

  it('asks first when a shorter one brings some due, counting only those the change brings, and saves nothing until it is confirmed', () => {
    // Lost on 20 November: due under 40 days. The one lost on 1 September is due already.
    expect(saveIntakePeriods(db, PARTNER, { lostDays: 40 }, NOW)).toEqual({ confirm: { enquiries: 1, messages: 0 } })
    expect(days()).toEqual(DAYS_BEFORE)
    expect(intakePeriods(db).lostDays).toBe(90)
    expect(saveIntakePeriods(db, PARTNER, { lostDays: 40, confirm: true }, NOW)).toEqual({ saved: { lostDays: 40, heldDays: 90 } })
    expect(days()).toEqual(['2027-02-07', '2026-12-30', '2026-10-11', null])
  })

  it('does not ask when a shorter one brings none due', () => {
    expect(saveIntakePeriods(db, PARTNER, { lostDays: 60 }, NOW)).toEqual({ saved: { lostDays: 60, heldDays: 90 } })
  })

  it('asks the messages domain about held messages, and has it move them', () => {
    const moved: number[] = []
    setMessagesKeeper({
      dueBy: (_db, today, d) => (today === '2026-12-30' && d < 90 ? 4 : 1),
      moveTo: (_db, d) => void moved.push(d),
      erased: () => () => undefined,
      converting: () => Promise.reject(new Error('not asked for here'))
    })
    expect(saveIntakePeriods(db, PARTNER, { heldDays: 14 }, NOW)).toEqual({ confirm: { enquiries: 0, messages: 3 } })
    expect(moved).toEqual([])
    expect(saveIntakePeriods(db, PARTNER, { heldDays: 14, confirm: true }, NOW)).toEqual({ saved: { lostDays: 90, heldDays: 14 } })
    expect(moved).toEqual([14])
    expect(days()).toEqual(DAYS_BEFORE)
  })

  it('refuses a period outside its limits, beside its field, and writes nothing for the periods in force', () => {
    for (const [req, field] of [[{ lostDays: 29 }, 'lostDays'], [{ lostDays: 366 }, 'lostDays'], [{ heldDays: 6 }, 'heldDays'], [{ heldDays: 'long' }, 'heldDays']] as const) {
      expect(() => saveIntakePeriods(db, PARTNER, req, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field }))
    }
    expect(saveIntakePeriods(db, PARTNER, { lostDays: 90 }, NOW)).toEqual({ saved: { lostDays: 90, heldDays: 90 } })
    expect(db.prepare("SELECT count(*) FROM audit_log WHERE action = 'intake.settings'").pluck().get()).toBe(0)
  })
})
