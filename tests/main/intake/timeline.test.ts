/** An enquiry's timeline (src/main/intake/timeline.ts): what is logged, who may change it, and what the audit log is not told. Everyone here is made up. */
import { beforeEach, describe, expect, it } from 'vitest'
import type { EnquiryEntryInput } from '@shared/contracts/intake'
import type { Actor } from '@shared/domain/roles'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { enquiryTimeline, logEntry, removeEntry, writeEntry } from '@main/intake/timeline'

const PARTNER = { id: 1, name: 'Pat Partner', role: 'partner' } as Actor
const SAM = { id: 3, name: 'Sam Staff', role: 'staff' } as Actor
const SKY = { id: 4, name: 'Sky Staff', role: 'staff' } as Actor
const NOW = new Date('2026-12-30T10:00:00.000Z')
const LATER = new Date('2026-12-30T15:00:00.000Z')

let db: Db
beforeEach(() => {
  db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  for (const a of [PARTNER, SAM, SKY]) db.prepare('INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, ?)').run(a.id, a.name.toLowerCase().replace(' ', '.'), a.name, a.role)
  db.prepare("INSERT INTO enquiries (id, name, owner_id, updated_at) VALUES (1, 'Harbour Test Ltd', 3, '2026-12-01T09:00:00.000Z'), (2, 'Quay Test LLP', 4, '2026-12-01T09:00:00.000Z')").run()
})

const log = (values: EnquiryEntryInput, actor = SAM, id: number | null = null, now = NOW, enquiryId = 1) => logEntry(db, actor, { enquiryId, id, values }, now)
const touched = (id: number): unknown => db.prepare('SELECT updated_at FROM enquiries WHERE id = ?').pluck().get(id)
const audited = (): unknown[] => db.prepare("SELECT action || ': ' || summary FROM audit_log WHERE entity = 'enquiry' ORDER BY id").pluck().all()

describe('logging on an enquiry’s timeline', () => {
  it('keeps a note, a call and a meeting, each with what it needs, and gives the newest first', () => {
    log({ kind: 'note', body: ' Rang back twice ', durationMinutes: 5 })
    log({ kind: 'call', direction: 'incoming', body: 'Asked about payroll', happenedAt: '2026-12-29T16:30:00.000Z', durationMinutes: 12 })
    log({ kind: 'meeting', subject: 'At the office', body: 'Went through the accounts', happenedAt: '2026-12-30T09:00:00.000Z' }, PARTNER)
    const sam = { id: SAM.id, name: SAM.name }
    expect(enquiryTimeline(db, SAM, 1).map(({ id: _id, ...rest }) => rest)).toEqual([
      { kind: 'note', direction: null, subject: null, body: 'Rang back twice', movedTo: null, happenedAt: NOW.toISOString(), durationMinutes: null, author: sam, mayChange: true },
      { kind: 'meeting', direction: null, subject: 'At the office', body: 'Went through the accounts', movedTo: null, happenedAt: '2026-12-30T09:00:00.000Z', durationMinutes: null, author: { id: 1, name: PARTNER.name }, mayChange: false },
      { kind: 'call', direction: 'incoming', subject: null, body: 'Asked about payroll', movedTo: null, happenedAt: '2026-12-29T16:30:00.000Z', durationMinutes: 12, author: sam, mayChange: true }
    ])
    expect(enquiryTimeline(db, PARTNER, 1).every((e) => e.mayChange)).toBe(true)
    expect(touched(1)).toBe(NOW.toISOString())
    expect(touched(2)).toBe('2026-12-01T09:00:00.000Z')
  })

  it('refuses what can’t be logged by hand, and a part that can’t be right', () => {
    for (const [values, field] of [
      [{ kind: 'email', body: 'x' }, 'kind'], [{ kind: 'step', body: 'x' }, 'kind'], [{ kind: 'note', body: '  ' }, 'body'], [{ kind: 'call', body: 'x' }, 'direction'],
      [{ kind: 'note', body: 'x', happenedAt: '2026-12-31T10:00:00.000Z' }, 'happenedAt'], [{ kind: 'meeting', body: 'x', durationMinutes: -1 }, 'durationMinutes'], [{ kind: 'note', body: 'x'.repeat(20_001) }, 'body']
    ] as const) {
      expect(() => log(values as never), JSON.stringify(values).slice(0, 60)).toThrow(expect.objectContaining({ code: 'invalid', field }))
    }
    expect(enquiryTimeline(db, SAM, 1)).toEqual([])
  })

  it('is for those who may see the enquiry, while it is open', () => {
    expect(() => log({ kind: 'note', body: 'x' }, SKY)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    expect(() => enquiryTimeline(db, SKY, 1)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    const id = log({ kind: 'note', body: 'x' }).id
    db.prepare("UPDATE enquiries SET status = 'lost', lost_reason = 'price', lost_on = '2026-12-30', erase_on = '2027-03-30' WHERE id = 1").run()
    for (const attempt of [() => log({ kind: 'note', body: 'y' }), () => log({ kind: 'note', body: 'y' }, SAM, id), () => removeEntry(db, SAM, { id }, NOW)]) {
      expect(attempt).toThrow(expect.objectContaining({ code: 'conflict', message: expect.stringContaining('Open it again') }))
    }
    expect(enquiryTimeline(db, SAM, 1)).toMatchObject([{ id, mayChange: false }])
  })
})

describe('changing and removing what was logged', () => {
  it('is for who logged it, and for a manager or a partner', () => {
    const id = log({ kind: 'note', body: 'First' }).id
    expect(log({ kind: 'call', direction: 'outgoing', body: 'Second', durationMinutes: 3 }, SAM, id, LATER)).toMatchObject({ id, kind: 'call', body: 'Second', happenedAt: NOW.toISOString(), durationMinutes: 3 })
    expect(touched(1)).toBe(LATER.toISOString())
    expect(log({ kind: 'note', body: 'Third' }, PARTNER, id, LATER)).toMatchObject({ kind: 'note', direction: null, durationMinutes: null, author: { id: SAM.id } })
    const theirs = log({ kind: 'note', body: 'The partner’s' }, PARTNER).id
    expect(() => log({ kind: 'note', body: 'x' }, SAM, theirs)).toThrow(expect.objectContaining({ code: 'forbidden', message: expect.stringContaining('Pat Partner') }))
    expect(() => removeEntry(db, SAM, { id: theirs }, NOW)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    const last = new Date('2026-12-30T17:00:00.000Z')
    removeEntry(db, PARTNER, { id }, last)
    expect(touched(1)).toBe(last.toISOString())
    expect(enquiryTimeline(db, SAM, 1).map((e) => e.id)).toEqual([theirs])
  })

  it('leaves a message and a step as they are, for everyone', () => {
    const message = writeEntry(db, { enquiryId: 1, kind: 'email', direction: 'incoming', subject: 'Help', body: 'Can you help?', happenedAt: NOW.toISOString(), authorId: null }, null, NOW)
    const step = writeEntry(db, { enquiryId: 1, kind: 'step', movedTo: 'contacted', happenedAt: NOW.toISOString(), authorId: SAM.id }, SAM.id, NOW)
    for (const id of [message, step]) for (const attempt of [() => log({ kind: 'note', body: 'x' }, PARTNER, id), () => removeEntry(db, PARTNER, { id }, NOW)]) {
      expect(attempt).toThrow(expect.objectContaining({ code: 'conflict', message: expect.stringContaining('record of what happened') }))
    }
    expect(enquiryTimeline(db, PARTNER, 1)).toMatchObject([{ id: step, movedTo: 'contacted', mayChange: false }, { id: message, author: null, mayChange: false }])
  })

  it('finds only an entry that is there, and on the enquiry named', () => {
    const id = log({ kind: 'note', body: 'x' }).id
    expect(() => log({ kind: 'note', body: 'y' }, PARTNER, id, NOW, 2)).toThrow(expect.objectContaining({ code: 'not_found' }))
    for (const attempt of [() => log({ kind: 'note', body: 'y' }, SAM, 99), () => removeEntry(db, SAM, { id: 99 }, NOW)]) expect(attempt).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(enquiryTimeline(db, SAM, 1)[0]?.body).toBe('x')
  })
})

describe('what the audit log says of a timeline', () => {
  it('is what was done, and never what was written', () => {
    const id = log({ kind: 'call', direction: 'incoming', subject: 'Secret subject', body: 'Secret body' }).id
    log({ kind: 'meeting', body: 'Another secret' }, SAM, id)
    removeEntry(db, SAM, { id }, NOW)
    expect(audited()).toEqual(['enquiries.log: Logged a call on an enquiry', 'enquiries.changeEntry: Changed a meeting on an enquiry', 'enquiries.removeEntry: Removed a meeting from an enquiry'])
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_log').all())).not.toMatch(/secret|Harbour/i)
  })
})
