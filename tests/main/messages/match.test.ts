/**
 * Who a held message may be from (block 11C; src/main/messages/match.ts):
 * by the address or the number however it was written, on a record or a
 * contact's; by a name, which comes last; by a person's earlier choice, which
 * comes first; and nobody when there is nobody. Everyone is made up.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '@shared/domain/roles'
import { SYSTEM_ACTOR } from '@main/access/audit'
import type { Db } from '@main/db/connection'
import { saveEnquiry } from '@main/intake/enquiries'
import { candidatesFor } from '@main/messages/match'
import { holdMessage } from '@main/messages/messages'
import { rememberSender } from '@main/messages/senders'
import { saveContact } from '@main/records/clients/contacts'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const manager: Actor = actorFor('manager')
let db: Db
let harbour: number
let quay: number
beforeEach(() => {
  db = createTestDb().db
  harbour = addClient(db, { name: 'Harbour Test Ltd' })
  db.prepare("UPDATE clients SET email = 'office@harbour.example' WHERE id = ?").run(harbour)
  quay = addClient(db, { name: 'Quay Test LLP' })
})
async function from(channel: 'email' | 'whatsapp', senderAddress: string, senderName: string | null = null): Promise<number> {
  const message = { channel, source: 'hand' as const, outsideId: null, senderName, senderAddress, subject: null, body: 'Hello', sentAt: NOW.toISOString(), files: [] }
  const got = await holdMessage(db, SYSTEM_ACTOR, message, { heldRoot: '/nowhere', dataRoot: '/nowhere' }, NOW)
  if (got.outcome !== 'held') throw new Error(got.outcome)
  return got.id
}
const names = (id: number): unknown[] => candidatesFor(db, manager, id).map((c) => [c.kind, c.name, c.by, c.remembered])

describe('who a message may be from', () => {
  it('is nobody when nobody has the address or the name', async () => {
    expect(names(await from('email', 'someone@else.example', 'Someone Else'))).toEqual([])
  })

  it('goes by the address or the number, however written, on a record, a contact or an enquiry', async () => {
    saveContact(db, manager, { clientId: quay, values: { name: 'Ann Lee', role: 'contact', mobile: '+44 7700 900123' } }, NOW)
    saveEnquiry(db, manager, { values: { name: 'Robin Lee', phone: '07700 900123' } }, NOW)
    expect(names(await from('email', 'Harbour <OFFICE@harbour.example>'))).toEqual([['client', 'Harbour Test Ltd', ['email'], false]])
    expect(names(await from('whatsapp', '447700900123'))).toEqual([['client', 'Quay Test LLP', ['phone'], false], ['enquiry', 'Robin Lee', ['phone'], false]])
  })

  it('puts a name alone last, since anyone can write any name', async () => {
    db.prepare("UPDATE clients SET email = 'ann@quay.example' WHERE id = ?").run(quay)
    expect(names(await from('email', 'ann@quay.example', 'Harbour Test'))).toEqual([['client', 'Quay Test LLP', ['email'], false], ['client', 'Harbour Test Ltd', ['name'], false]])
  })

  it('puts whom a person chose for this sender first, found another way or not', async () => {
    rememberSender(db, manager, { channel: 'email', key: 'office@harbour.example', address: 'office@harbour.example' }, quay, NOW)
    expect(names(await from('email', 'office@harbour.example'))).toEqual([['client', 'Quay Test LLP', [], true], ['client', 'Harbour Test Ltd', ['email'], false]])
    rememberSender(db, manager, { channel: 'email', key: 'office@harbour.example', address: 'office@harbour.example' }, harbour, NOW)
    expect(names(await from('email', 'office@harbour.example'))).toEqual([['client', 'Harbour Test Ltd', ['email'], true]])
  })

  it('is asked by managers and partners, of a message that still waits', async () => {
    const id = await from('email', 'office@harbour.example')
    expect(() => candidatesFor(db, actorFor('staff'), id)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    expect(() => candidatesFor(db, manager, 99)).toThrow(expect.objectContaining({ code: 'not_found' }))
  })
})
