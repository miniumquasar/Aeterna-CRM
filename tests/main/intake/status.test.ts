/** Moving an enquiry through its steps (src/main/intake/status.ts). Everyone here is made up. */
import { beforeEach, describe, expect, it } from 'vitest'
import type { SetEnquiryStatusInput } from '@shared/contracts/intake'
import type { Actor } from '@shared/domain/roles'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { saveIntakePeriods } from '@main/intake/settings'
import { setEnquiryStatus } from '@main/intake/status'
import { enquiryTimeline } from '@main/intake/timeline'

const PARTNER = { id: 1, name: 'Pat Partner', role: 'partner' } as Actor
const SAM = { id: 3, name: 'Sam Staff', role: 'staff' } as Actor
const SKY = { id: 4, name: 'Sky Staff', role: 'staff' } as Actor
const NOW = new Date('2026-12-30T10:00:00.000Z')

let db: Db
beforeEach(() => {
  db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  for (const a of [PARTNER, SAM, SKY]) db.prepare('INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, ?)').run(a.id, a.name.toLowerCase().replace(' ', '.'), a.name, a.role)
  db.prepare("INSERT INTO enquiries (id, name, owner_id) VALUES (1, 'Harbour Test Ltd', 3)").run()
})

const move = (status: SetEnquiryStatusInput['status'], more: Partial<SetEnquiryStatusInput> = {}, actor = SAM, now = NOW) => setEnquiryStatus(db, actor, { id: 1, status, ...more }, now)
const steps = (): unknown[] => enquiryTimeline(db, PARTNER, 1).map((e) => e.movedTo).reverse()
const audited = (): unknown[] => db.prepare("SELECT summary FROM audit_log WHERE action = 'enquiries.setStatus' ORDER BY id").pluck().all()

describe('moving an enquiry through its steps', () => {
  it('goes forwards and back between the open ones, each move on the timeline and in the audit log', () => {
    expect(move('contacted')).toMatchObject({ status: 'contacted', lost: null, updatedAt: NOW.toISOString() })
    expect(move('proposal_sent').status).toBe('proposal_sent')
    expect(move('new', {}, PARTNER).status).toBe('new')
    expect(steps()).toEqual(['contacted', 'proposal_sent', 'new'])
    expect(audited()).toEqual(['Moved an enquiry to Contacted', 'Moved an enquiry to Proposal sent', 'Moved an enquiry to New'])
    expect(enquiryTimeline(db, SAM, 1)[0]).toMatchObject({ kind: 'step', author: { id: PARTNER.id }, happenedAt: NOW.toISOString() })
  })

  it('changes nothing when it is there already', () => {
    move('new')
    expect([steps(), audited()]).toEqual([[], []])
  })

  it('asks why one is lost, and sets the day it is erased by the UK day and the period in force', () => {
    expect(() => move('lost')).toThrow(expect.objectContaining({ code: 'invalid', field: 'reason' }))
    expect(() => move('lost', { reason: 'bored' as never })).toThrow(expect.objectContaining({ code: 'invalid', field: 'reason' }))
    expect(() => move('lost', { reason: 'other', note: 'x'.repeat(1001) })).toThrow(expect.objectContaining({ code: 'invalid', field: 'note' }))
    expect(steps()).toEqual([])
    // Half past eleven at night in UTC on 30 June is the next day in London.
    expect(move('lost', { reason: 'price', note: ' Too dear ' }, SAM, new Date('2027-06-30T23:30:00.000Z')).lost).toEqual({ reason: 'price', note: 'Too dear', on: '2027-07-01', eraseOn: '2027-09-29' })
    expect(audited()).toEqual(['Marked an enquiry as lost'])
  })

  it('follows a period a partner has changed', () => {
    saveIntakePeriods(db, PARTNER, { lostDays: 30 }, NOW)
    expect(move('lost', { reason: 'no_reply' }).lost?.eraseOn).toBe('2027-01-29')
  })

  it('opens a lost one again, and forgets why it was lost and when it was to be erased', () => {
    move('lost', { reason: 'price', note: 'Too dear' })
    expect(move('contacted').lost).toBeNull()
    expect(db.prepare('SELECT lost_reason, lost_note, lost_on, erase_on FROM enquiries WHERE id = 1').get()).toEqual({ lost_reason: null, lost_note: null, lost_on: null, erase_on: null })
    expect(audited()).toEqual(['Marked an enquiry as lost', 'Opened an enquiry again, as Contacted'])
  })

  it('never wins one, and leaves one that is won as it is', () => {
    expect(() => move('won' as never)).toThrow(expect.objectContaining({ code: 'conflict', message: expect.stringContaining('converting') }))
    db.prepare("INSERT INTO clients (id, code, name, type, status) VALUES (7, 'CL0007', 'Harbour Test Ltd', 'company', 'onboarding')").run()
    db.prepare("UPDATE enquiries SET status = 'won', client_id = 7, won_at = '2026-12-30T10:00:00.000Z' WHERE id = 1").run()
    for (const status of ['new', 'lost'] as const) expect(() => move(status, { reason: 'price' })).toThrow(expect.objectContaining({ code: 'conflict', message: expect.stringContaining('client now') }))
  })

  it('is for those who may see the enquiry, and never tells the audit log whose it is or why', () => {
    expect(() => move('contacted', {}, SKY)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    move('lost', { reason: 'other', note: 'Secret note' })
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_log').all())).not.toMatch(/secret|Harbour|"other"/i)
  })
})
