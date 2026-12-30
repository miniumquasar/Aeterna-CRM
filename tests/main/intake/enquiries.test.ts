/**
 * Adding, changing and reading an enquiry (src/main/intake/enquiries.ts):
 * what is asked of each part, whose it is, and above all that the audit log
 * says what was changed and never what it held. Everyone here is made up; the
 * numbers are Ofcom's for drama.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { EnquiryInput } from '@shared/contracts/intake'
import type { Actor } from '@shared/domain/roles'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { getEnquiry, inWords, requireOpen, saveEnquiry } from '@main/intake/enquiries'

const PARTNER = { id: 1, name: 'Pat Partner', role: 'partner' } as Actor
const MANAGER = { id: 2, name: 'Mo Manager', role: 'manager' } as Actor
const SAM = { id: 3, name: 'Sam Staff', role: 'staff' } as Actor
const SKY = { id: 4, name: 'Sky Staff', role: 'staff' } as Actor
const NOW = new Date('2026-12-30T10:00:00.000Z')
const LATER = new Date('2026-12-31T11:30:00.000Z')

const WHOLE: EnquiryInput = {
  name: 'Harbour Test Ltd', type: 'company', contactName: 'Ann Lee', email: 'ann.lee@example.com', phone: '07700 900123', companyNumber: '1234567', source: 'referral', sourceDetail: 'Birch Bakery Ltd', wants: 'Accounts and payroll for six people'
}

let db: Db
beforeEach(() => {
  db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  for (const a of [PARTNER, MANAGER, SAM, SKY]) db.prepare('INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, ?)').run(a.id, a.name.toLowerCase().replace(' ', '.'), a.name, a.role)
  db.prepare("INSERT INTO users (id, username, name, role, active) VALUES (5, 'gone.away', 'Gone Away', 'staff', 0)").run()
})

const entries = (): Array<Record<string, unknown>> => db.prepare("SELECT action, entity, entity_id, client_id, summary, before_json, after_json FROM audit_log WHERE entity = 'enquiry' ORDER BY id").all() as Array<Record<string, unknown>>
const refusal = (field: string | undefined, words: RegExp): unknown => expect.objectContaining({ code: 'invalid', field, message: expect.stringMatching(words) })

describe('adding an enquiry', () => {
  it('needs a name and nothing else', () => {
    const added = saveEnquiry(db, PARTNER, { values: { name: '  Harbour Test Ltd ' } }, NOW)
    expect(added).toEqual({
      id: added.id, name: 'Harbour Test Ltd', type: null, contactName: null, email: null, phone: null, companyNumber: null, companyNumberNote: null, source: 'other', sourceDetail: null, wants: null,
      status: 'new', lost: null, lostDays: 90, owner: null, client: null, wonAt: null, addedAt: NOW.toISOString(), updatedAt: NOW.toISOString()
    })
    for (const name of [undefined, null, '', '   ']) expect(() => saveEnquiry(db, PARTNER, { values: { name } }, NOW)).toThrow(refusal('name', /name/i))
  })

  it('keeps every part, tidied as a client’s own is', () => {
    const added = saveEnquiry(db, MANAGER, { values: { ...WHOLE, ownerId: SAM.id } }, NOW)
    expect(added).toMatchObject({ ...WHOLE, companyNumber: '01234567', companyNumberNote: null, owner: { id: SAM.id, name: SAM.name } })
  })

  it('refuses a part that can’t be right, beside its field', () => {
    const add = (values: EnquiryInput) => () => saveEnquiry(db, PARTNER, { values: { name: 'Harbour Test Ltd', ...values } }, NOW)
    expect(add({ email: 'ann.lee' })).toThrow(refusal('email', /email/i))
    expect(add({ phone: 'ask Ann' })).toThrow(refusal('phone', /phone number/))
    expect(add({ type: 'club' as never })).toThrow(refusal('type', /type/i))
    expect(add({ source: 'fax' as never })).toThrow(refusal('source', /came from/))
    expect(add({ wants: 'x'.repeat(4001) })).toThrow(refusal('wants', /4,000/))
    expect(add({ name: 'x'.repeat(201) })).toThrow(refusal('name', /200/))
    expect(db.prepare('SELECT count(*) FROM enquiries').pluck().get()).toBe(0)
    expect(entries()).toEqual([])
  })

  it('keeps a company number that doesn’t look right, and says why', () => {
    const added = saveEnquiry(db, PARTNER, { values: { name: 'Harbour Test Ltd', companyNumber: '12-AB' } }, NOW)
    expect(added.companyNumber).toBe('12-AB')
    expect(added.companyNumberNote).toMatch(/company number/)
  })
})

describe('whose an enquiry is', () => {
  it('is a member of staff’s own when they add it, and they can’t give it away', () => {
    expect(saveEnquiry(db, SAM, { values: { name: 'Harbour Test Ltd' } }, NOW).owner).toEqual({ id: SAM.id, name: SAM.name })
    const own = saveEnquiry(db, SAM, { values: { name: 'Quay Test LLP', ownerId: SAM.id } }, NOW)
    for (const ownerId of [SKY.id, null]) {
      expect(() => saveEnquiry(db, SAM, { values: { name: 'Pier Test Ltd', ownerId } }, NOW)).toThrow(expect.objectContaining({ code: 'forbidden', field: 'ownerId' }))
      expect(() => saveEnquiry(db, SAM, { id: own.id, values: { ownerId } }, NOW)).toThrow(expect.objectContaining({ code: 'forbidden', field: 'ownerId' }))
    }
  })

  it('is a manager’s or a partner’s to choose, among people who can sign in', () => {
    const id = saveEnquiry(db, MANAGER, { values: { name: 'Harbour Test Ltd' } }, NOW).id
    expect(saveEnquiry(db, MANAGER, { id, values: { ownerId: SKY.id } }, NOW).owner?.id).toBe(SKY.id)
    expect(saveEnquiry(db, PARTNER, { id, values: { ownerId: null } }, NOW).owner).toBeNull()
    expect(() => saveEnquiry(db, PARTNER, { id, values: { ownerId: 5 } }, NOW)).toThrow(refusal('ownerId', /turned off/))
    expect(() => saveEnquiry(db, PARTNER, { id, values: { ownerId: 99 } }, NOW)).toThrow(refusal('ownerId', /isn’t in the practice/))
  })

  it('keeps one from a member of staff it isn’t, for reading and for changing', () => {
    const id = saveEnquiry(db, SAM, { values: { name: 'Harbour Test Ltd' } }, NOW).id
    expect(() => getEnquiry(db, SKY, id)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    expect(() => saveEnquiry(db, SKY, { id, values: { name: 'Mine now' } }, NOW)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    expect(getEnquiry(db, SAM, id).name).toBe('Harbour Test Ltd')
  })
})

describe('changing an enquiry', () => {
  it('changes the parts sent, empties one sent as nothing, and keeps the rest', () => {
    const id = saveEnquiry(db, PARTNER, { values: WHOLE }, NOW).id
    const changed = saveEnquiry(db, PARTNER, { id, values: { phone: null, wants: 'Payroll only' } }, LATER)
    expect(changed).toMatchObject({ ...WHOLE, companyNumber: '01234567', phone: null, wants: 'Payroll only', addedAt: NOW.toISOString(), updatedAt: LATER.toISOString() })
    expect(() => saveEnquiry(db, PARTNER, { id, values: { name: '' } }, LATER)).toThrow(refusal('name', /name/i))
  })

  it('writes nothing when nothing changed', () => {
    const id = saveEnquiry(db, PARTNER, { values: WHOLE }, NOW).id
    const before = entries().length
    expect(saveEnquiry(db, PARTNER, { id, values: { ...WHOLE, companyNumber: '01234567' } }, LATER).updatedAt).toBe(NOW.toISOString())
    expect(entries()).toHaveLength(before)
  })

  it('is refused once it is lost or a client, and says what to do instead', () => {
    const id = saveEnquiry(db, PARTNER, { values: { name: 'Harbour Test Ltd' } }, NOW).id
    db.prepare("UPDATE enquiries SET status = 'lost', lost_reason = 'price', lost_on = '2026-12-30', erase_on = '2027-03-30' WHERE id = ?").run(id)
    expect(() => saveEnquiry(db, PARTNER, { id, values: { name: 'Other' } }, NOW)).toThrow(expect.objectContaining({ code: 'conflict', message: expect.stringContaining('Open it again') }))
    expect(getEnquiry(db, PARTNER, id).lost).toEqual({ reason: 'price', note: null, on: '2026-12-30', eraseOn: '2027-03-30' })
    expect(() => requireOpen({ status: 'lost' })).toThrow(/Open it again/)

    db.prepare("INSERT INTO clients (id, code, name, type, status) VALUES (7, 'CL0007', 'Harbour Test Ltd', 'company', 'onboarding')").run()
    db.prepare("UPDATE enquiries SET status = 'won', lost_reason = NULL, lost_on = NULL, erase_on = NULL, client_id = 7, won_at = ? WHERE id = ?").run(NOW.toISOString(), id)
    expect(() => saveEnquiry(db, PARTNER, { id, values: { name: 'Other' } }, NOW)).toThrow(expect.objectContaining({ code: 'conflict', message: expect.stringContaining('client’s record') }))
    expect(getEnquiry(db, PARTNER, id)).toMatchObject({ client: { id: 7, code: 'CL0007', name: 'Harbour Test Ltd' }, wonAt: NOW.toISOString(), lost: null })
    expect(() => requireOpen({ status: 'won' })).toThrow(/client now/)
    expect(() => requireOpen({ status: 'proposal_sent' })).not.toThrow()
  })
})

describe('what the audit log says of an enquiry', () => {
  it('is what was done and which parts, and never what they held', () => {
    const id = saveEnquiry(db, PARTNER, { values: WHOLE }, NOW).id
    saveEnquiry(db, PARTNER, { id, values: { name: 'Harbour Secret Ltd', email: 'secret@example.com', phone: '07700 900456' } }, LATER)
    const said = { entity: 'enquiry', entity_id: String(id), client_id: null, before_json: null, after_json: null }
    expect(entries().map((e) => ({ ...e, entity_id: String(e.entity_id) }))).toEqual([
      { ...said, action: 'enquiries.create', summary: 'Added an enquiry' },
      { ...said, action: 'enquiries.update', summary: 'Changed an enquiry: name, email address and phone number' }
    ])
    const log = JSON.stringify(db.prepare('SELECT * FROM audit_log').all())
    for (const held of ['Harbour', 'Ann', 'example.com', '07700', 'payroll', 'Birch', '01234567']) expect(log, held).not.toContain(held)
  })

  it('lists parts as a person would', () => {
    expect([inWords([]), inWords(['a']), inWords(['a', 'b']), inWords(['a', 'b', 'c'])]).toEqual(['', 'a', 'a and b', 'a, b and c'])
  })
})
