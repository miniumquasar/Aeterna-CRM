/**
 * What the app does with a sender's next message (block 11C;
 * src/main/messages/senders.ts): one rule for one sender, the later in place
 * of the earlier; who may choose and undo; and that the audit log never says
 * whose address it was. Everyone is made up.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '@main/db/connection'
import { blockSenderOf, countTurnedAway, forgetSender, listSenders, rememberSender, ruleFor, type SenderOf } from '@main/messages/senders'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const LATER = new Date('2027-01-04T09:00:00.000Z')
const ANN: SenderOf = { channel: 'email', key: 'ann.lee@example.com', address: 'Ann.Lee@Example.com' }
const LEE: SenderOf = { channel: 'whatsapp', key: '447700900123', address: '07700 900123' }

let db: Db
let harbour: number
let quay: number
const manager: Actor = actorFor('manager')
beforeEach(() => {
  db = createTestDb().db
  harbour = addClient(db, { name: 'Harbour Test Ltd' })
  quay = addClient(db, { name: 'Quay Test LLP' })
})
const logged = (): Array<Record<string, unknown>> => db.prepare("SELECT action, client_id, summary, before_json, after_json FROM audit_log WHERE action LIKE 'messages.%' ORDER BY id").all() as Array<Record<string, unknown>>

describe('a sender’s rule', () => {
  it('is the last one chosen, on its own channel', () => {
    expect(ruleFor(db, 'email', ANN.key)).toBeNull()
    rememberSender(db, manager, ANN, harbour, NOW)
    expect(ruleFor(db, 'email', ANN.key)).toMatchObject({ rule: 'client', client_id: harbour })
    expect(ruleFor(db, 'whatsapp', ANN.key)).toBeNull()
    blockSenderOf(db, manager, ANN, 0, NOW)
    expect(ruleFor(db, 'email', ANN.key)).toMatchObject({ rule: 'blocked', client_id: null })
    rememberSender(db, manager, ANN, quay, LATER)
    expect(ruleFor(db, 'email', ANN.key)).toMatchObject({ rule: 'client', client_id: quay })
    expect(listSenders(db, manager)).toHaveLength(1)
  })

  it('is written once: remembering the same again changes and logs nothing', () => {
    rememberSender(db, manager, ANN, harbour, NOW)
    rememberSender(db, manager, ANN, harbour, LATER)
    expect(listSenders(db, manager)[0].since).toBe(NOW.toISOString())
    expect(logged()).toHaveLength(1)
  })

  it('is for a client the person may see', () => {
    expect(() => rememberSender(db, actorFor('staff'), ANN, harbour, NOW)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    expect(listSenders(db, manager)).toEqual([])
  })

  it('counts what a blocked one sends, and starts again when it is blocked again', () => {
    blockSenderOf(db, manager, LEE, 2, NOW)
    const id = Number(ruleFor(db, 'whatsapp', LEE.key)?.id)
    countTurnedAway(db, id)
    countTurnedAway(db, id)
    expect(listSenders(db, manager)).toEqual([{ id, channel: 'whatsapp', address: '07700 900123', rule: 'blocked', client: null, turnedAway: 2, since: NOW.toISOString() }])
    rememberSender(db, manager, LEE, harbour, LATER)
    countTurnedAway(db, id)
    expect(listSenders(db, manager)[0]).toMatchObject({ rule: 'client', turnedAway: 0, client: { id: harbour, name: 'Harbour Test Ltd' } })
  })

  it('goes with the client it names', () => {
    rememberSender(db, manager, ANN, harbour, NOW)
    db.prepare('DELETE FROM clients WHERE id = ?').run(harbour)
    expect(ruleFor(db, 'email', ANN.key)).toBeNull()
  })
})

describe('the list of senders', () => {
  it('has the blocked first, and is for managers and partners', () => {
    rememberSender(db, manager, ANN, harbour, NOW)
    blockSenderOf(db, manager, LEE, 0, NOW)
    expect(listSenders(db, actorFor('partner')).map((s) => s.rule)).toEqual(['blocked', 'client'])
    expect(() => listSenders(db, actorFor('staff'))).toThrow(expect.objectContaining({ code: 'forbidden' }))
  })

  it('lets a rule go, once', () => {
    blockSenderOf(db, manager, LEE, 0, NOW)
    const [{ id }] = listSenders(db, manager)
    expect(() => forgetSender(db, actorFor('staff'), { id }, NOW)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    forgetSender(db, manager, { id }, NOW)
    expect(ruleFor(db, 'whatsapp', LEE.key)).toBeNull()
    expect(() => forgetSender(db, manager, { id }, NOW)).toThrow('That sender has been forgotten already.')
    expect(() => forgetSender(db, manager, undefined, NOW)).toThrow(expect.objectContaining({ code: 'invalid' }))
  })
})

it('tells the audit log what was chosen, for which client, and never whose address it was', () => {
  rememberSender(db, manager, ANN, harbour, NOW)
  blockSenderOf(db, manager, ANN, 3, NOW)
  forgetSender(db, manager, { id: listSenders(db, manager)[0].id }, NOW)
  rememberSender(db, manager, LEE, quay, NOW)
  forgetSender(db, manager, { id: listSenders(db, manager)[0].id }, NOW)
  const entries = logged()
  expect(entries.map((e) => [e.action, e.client_id, e.summary])).toEqual([
    ['messages.remember', harbour, 'Remembered a sender for this client'],
    ['messages.block', null, 'Blocked a sender'],
    ['messages.forgetSender', null, 'Unblocked a sender'],
    ['messages.remember', quay, 'Remembered a sender for this client'],
    ['messages.forgetSender', quay, 'Forgot a sender remembered for this client']
  ])
  expect(JSON.parse(String(entries[1].after_json))).toEqual({ channel: 'email', messagesDeleted: 3 })
  const all = JSON.stringify(entries).toLowerCase()
  for (const secret of ['ann.', '.lee', 'example.com', '7700', '900123']) expect(all).not.toContain(secret)
})
