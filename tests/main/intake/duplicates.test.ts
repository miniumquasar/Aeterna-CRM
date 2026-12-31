/**
 * Whether an enquiry is somebody the practice knows already
 * (src/main/intake/duplicates.ts). Everyone here is made up; the numbers are
 * Ofcom's for drama.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { EnquiryDuplicates, EnquiryInput } from '@shared/contracts/intake'
import type { Actor } from '@shared/domain/roles'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { findDuplicates, MOST_MATCHES, whoHasAddress } from '@main/intake/duplicates'

const PARTNER = { id: 1, name: 'Pat Partner', role: 'partner' } as Actor
const SAM = { id: 3, name: 'Sam Staff', role: 'staff' } as Actor

let db: Db
beforeEach(() => {
  db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  for (const a of [PARTNER, SAM]) db.prepare('INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, ?)').run(a.id, a.name.toLowerCase().replace(' ', '.'), a.name, a.role)
  db.prepare(`INSERT INTO clients (id, code, name, trading_name, type, status, company_number, email, phone, assigned_to) VALUES
    (1, 'CL0001', 'Harbour Test Limited', NULL, 'company', 'active', '01234567', 'office@example.com', '+44 113 496 0000', 3),
    (2, 'CL0002', 'Mr T Quay', 'Quayside Café', 'sole_trader', 'former_client', NULL, NULL, NULL, NULL)`).run()
  db.prepare("INSERT INTO client_contacts (client_id, name, role, email, phone, mobile) VALUES (2, 'Tam Quay', 'director', 'tam@example.com', NULL, '07700 900123')").run()
  db.prepare(`INSERT INTO enquiries (id, name, email, phone, owner_id, status) VALUES (1, 'Harbour Test Ltd', 'ann.lee@example.com', NULL, 3, 'new'), (2, 'Anchor & Sons', NULL, '07700 900456', NULL, 'contacted')`).run()
  db.prepare("INSERT INTO enquiries (id, name, status, lost_reason, lost_on, erase_on) VALUES (3, 'Dock Test', 'lost', 'price', '2026-12-08', '2027-03-08')").run()
})

const find = (values: EnquiryInput, actor = PARTNER, id: number | null = null): EnquiryDuplicates => findDuplicates(db, actor, { id, values })
const named = (d: EnquiryDuplicates): string[] => d.matches.map((m) => `${m.kind} ${m.id}: ${m.by.join(', ')}`)

describe('who has an address', () => {
  it('is every client, a past one and a contact’s included, and every open enquiry, by the address alone', () => {
    expect(whoHasAddress(db, 'OFFICE@example.com')).toEqual([{ kind: 'client', id: 1 }])
    expect(whoHasAddress(db, 'Tam Quay <tam@example.com>')).toEqual([{ kind: 'client', id: 2 }])
    expect(whoHasAddress(db, 'ann.lee@example.com')).toEqual([{ kind: 'enquiry', id: 1 }])
    db.prepare("INSERT INTO client_contacts (client_id, name, email) VALUES (2, 'Ann Lee', 'ann.lee@example.com'), (2, 'Ann', 'Ann.Lee@example.com')").run()
    expect(whoHasAddress(db, 'ann.lee@example.com')).toEqual([{ kind: 'client', id: 2 }, { kind: 'enquiry', id: 1 }])
  })

  it('is nobody for an address nobody has, one that is none, and a lost enquiry’s', () => {
    db.prepare("UPDATE enquiries SET email = 'dock@example.com' WHERE id = 3").run()
    expect(['dock@example.com', 'nobody@example.com', 'office', ''].map((a) => whoHasAddress(db, a))).toEqual([[], [], [], []])
  })
})

describe('what an enquiry may duplicate', () => {
  it('is a client with the same company number, however it was typed', () => {
    expect(find({ companyNumber: '1234567' })).toEqual({ matches: [{ kind: 'client', id: 1, name: 'Harbour Test Limited', code: 'CL0001', by: ['companyNumber'] }], more: 0, hidden: 0 })
    expect(named(find({ companyNumber: ' 01234567 ' }))).toEqual(['client 1: companyNumber'])
  })

  it('is a client or an open enquiry with the same address or number, a contact’s and a mobile included', () => {
    expect(named(find({ email: 'OFFICE@example.com' }))).toEqual(['client 1: email'])
    expect(named(find({ email: 'tam@example.com' }))).toEqual(['client 2: email'])
    expect(named(find({ email: 'ann.lee@example.com' }))).toEqual(['enquiry 1: email'])
    expect(named(find({ phone: '0113 496 0000' }))).toEqual(['client 1: phone'])
    expect(named(find({ phone: '+44 (0)7700 900123' }))).toEqual(['client 2: phone'])
    expect(named(find({ phone: '447700900456' }))).toEqual(['enquiry 2: phone'])
  })

  it('is one with the same name but for its case, signs and Ltd, a trading name and a past client included', () => {
    expect(named(find({ name: 'HARBOUR TEST LTD.' }))).toEqual(['client 1: name', 'enquiry 1: name'])
    expect(named(find({ name: 'quayside cafe' }))).toEqual(['client 2: name'])
    expect(named(find({ name: 'Anchor and Sons' }))).toEqual(['enquiry 2: name'])
  })

  it('says everything they share, and puts what shares the most first', () => {
    expect(named(find({ name: 'Harbour Test', companyNumber: '1234567', email: 'ann.lee@example.com' }))).toEqual(['client 1: companyNumber, name', 'enquiry 1: email, name'])
    expect(named(find({ name: 'Harbour Test', email: 'ann.lee@example.com' }))).toEqual(['enquiry 1: email, name', 'client 1: name'])
    // Of those that share as much, a client comes first, whatever its name.
    db.prepare("INSERT INTO clients (id, code, name, trading_name, type, status) VALUES (3, 'CL0003', 'Zinc Test Ltd', 'Anchor and Sons', 'company', 'active')").run()
    expect(named(find({ name: 'Anchor & Sons' }))).toEqual(['client 3: name', 'enquiry 2: name'])
  })

  it('is never itself, one that is lost, or anything at all for nothing typed', () => {
    expect(named(find({ name: 'Harbour Test' }, PARTNER, 1))).toEqual(['client 1: name'])
    expect(named(find({ name: 'Dock Test' }))).toEqual([])
    for (const nothing of [{}, { name: ' ', email: '', phone: null, companyNumber: null }, { name: '&&&' }, { name: '?!' }, { email: 'not an address', phone: '12' }]) expect(find(nothing)).toEqual({ matches: [], more: 0, hidden: 0 })
  })

  it('counts and does not name what this person may not see', () => {
    expect(find({ phone: '07700 900123' }, SAM)).toEqual({ matches: [], more: 0, hidden: 1 })
    expect(find({ phone: '07700 900456' }, SAM)).toEqual({ matches: [], more: 0, hidden: 1 })
    expect(named(find({ name: 'Harbour Test' }, SAM))).toEqual(['client 1: name', 'enquiry 1: name'])
  })

  it('names only so many, and says how many more there are', () => {
    for (let i = 0; i < MOST_MATCHES + 3; i++) db.prepare("INSERT INTO enquiries (name) VALUES ('Smith')").run()
    const found = find({ name: 'smith' })
    expect([found.matches.length, found.more, found.hidden]).toEqual([MOST_MATCHES, 3, 0])
    expect(find({ name: 'smith' }, SAM)).toMatchObject({ matches: [], hidden: MOST_MATCHES + 3 })
  })
})
