/**
 * Letting go of messages (block 11C; src/main/messages/dismiss.ts): by a
 * person, with their sender, by their day and with their enquiry; what is
 * left each time, on the disk and in the records; and what the audit log is
 * told. Everyone is made up.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '@shared/domain/roles'
import { SYSTEM_ACTOR } from '@main/access/audit'
import type { Db } from '@main/db/connection'
import { eraseLostEnquiries } from '@main/intake/erase'
import { saveEnquiry } from '@main/intake/enquiries'
import { setMessagesKeeper } from '@main/intake/messages-keeper'
import { saveIntakePeriods } from '@main/intake/settings'
import { setEnquiryStatus } from '@main/intake/status'
import { blockSender, deleteOverdue, dismissMessage, keepsPeriods } from '@main/messages/dismiss'
import { DEALT_WITH, heldMessages, holdMessage } from '@main/messages/messages'
import { listSenders } from '@main/messages/senders'
import { setDocumentsKey } from '@main/records/comms/documents'
import { actorFor, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const manager: Actor = actorFor('manager')
let dir: string
let heldRoot: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aeterna-dismiss-'))
  heldRoot = join(dir, 'data', 'documents', '.held')
  mkdirSync(heldRoot, { recursive: true })
  setDocumentsKey('ab'.repeat(32))
  db = createTestDb().db
  setMessagesKeeper({ ...keepsPeriods(() => heldRoot), converting: () => Promise.reject(new Error('not asked for here')) })
})
afterEach(() => {
  setMessagesKeeper(null)
  setDocumentsKey(undefined)
  rmSync(dir, { recursive: true, force: true })
})

let n = 0
async function hold(senderAddress = 'ann.lee@example.com', at = NOW): Promise<number> {
  n += 1
  const file = join(dir, `Passport ${n}.jpg`)
  writeFileSync(file, 'made up')
  const message = { channel: 'email' as const, source: 'mailbox' as const, outsideId: `<${n}@mail.example>`, senderName: 'Ann Lee', senderAddress, subject: 'About accounts', body: 'What would it cost?', sentAt: at.toISOString(), files: [file] }
  const got = await holdMessage(db, SYSTEM_ACTOR, message, { heldRoot, dataRoot: join(dir, 'data') }, at)
  if (got.outcome !== 'held') throw new Error(got.outcome)
  return got.id
}
const rows = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM messages ORDER BY id').all() as Array<Record<string, unknown>>
const filesLeft = (): number => Number(db.prepare('SELECT count(*) FROM message_files').pluck().get())
const logged = (): Array<Record<string, unknown>> => db.prepare("SELECT action, actor_kind, summary, before_json, after_json FROM audit_log WHERE action LIKE 'messages.%' ORDER BY id").all() as Array<Record<string, unknown>>
const NOTHING = { sender_name: null, sender_address: null, sender_key: null, subject: null, body: null, sent_at: null, delete_on: null, client_id: null, enquiry_id: null, communication_id: null, enquiry_entry_id: null }

describe('dismissing', () => {
  it('leaves the channel, the outside id and the time, and nothing else', async () => {
    const id = await hold()
    dismissMessage(db, manager, { id }, heldRoot, NOW)
    expect(rows()).toEqual([expect.objectContaining({ id, ...NOTHING, state: 'dismissed', channel: 'email', outside_id: `<${n}@mail.example>`, decided_at: NOW.toISOString(), decided_by: manager.id })])
    expect([filesLeft(), readdirSync(heldRoot)]).toEqual([0, []])
    expect(logged()).toEqual([{ action: 'messages.dismiss', actor_kind: 'user', summary: 'Dismissed a message from the review list', before_json: '{"channel":"email","files":1}', after_json: null }])
  })

  it('is done once, by a manager or a partner', async () => {
    const id = await hold()
    expect(() => dismissMessage(db, actorFor('staff'), { id }, heldRoot, NOW)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    dismissMessage(db, manager, { id }, heldRoot, NOW)
    expect(() => dismissMessage(db, manager, { id }, heldRoot, NOW)).toThrow(DEALT_WITH)
    expect(() => dismissMessage(db, manager, undefined, heldRoot, NOW)).toThrow(expect.objectContaining({ code: 'invalid' }))
  })
})

describe('blocking a sender', () => {
  it('deletes every message of theirs that waits, and no one else’s', async () => {
    const first = await hold()
    await hold('Ann Lee <ANN.LEE@example.com>')
    const other = await hold('someone@else.example')
    expect(blockSender(db, manager, { id: first }, heldRoot, NOW)).toEqual({ deleted: 2 })
    expect(heldMessages(db, manager, {}).rows.map((r) => r.id)).toEqual([other])
    expect(readdirSync(heldRoot)).toHaveLength(1)
    expect(listSenders(db, manager)).toEqual([expect.objectContaining({ address: 'ann.lee@example.com', rule: 'blocked' })])
    expect(logged().map((e) => e.action)).toEqual(['messages.block'])
    expect(JSON.stringify(logged())).not.toMatch(/ann\.lee|accounts|Passport/i)
    expect(() => blockSender(db, manager, { id: first }, heldRoot, NOW)).toThrow(DEALT_WITH)
  })
})

describe('the day a message is deleted', () => {
  const DAY = 24 * 60 * 60_000
  const after = (days: number): Date => new Date(NOW.getTime() + days * DAY)

  it('comes for those nobody acted on, and clears away what no message names', async () => {
    await hold()
    const later = await hold('someone@else.example', after(1))
    writeFileSync(join(heldRoot, '.new.0123456789ab.partial'), 'never recorded')
    const old = new Date(after(80).getTime())
    utimesSync(join(heldRoot, '.new.0123456789ab.partial'), old, old)
    expect(deleteOverdue(db, heldRoot, after(89))).toEqual({ messages: 0, strayFiles: 1 })
    expect(deleteOverdue(db, heldRoot, after(90))).toEqual({ messages: 1, strayFiles: 0 })
    expect(heldMessages(db, manager, {}).rows.map((r) => r.id)).toEqual([later])
    expect(rows()[0]).toMatchObject({ ...NOTHING, state: 'dismissed', decided_by: null })
    expect(logged()).toEqual([{ action: 'messages.deleteOverdue', actor_kind: 'system', summary: 'Deleted messages nobody had acted on', before_json: '{"messages":1,"files":1}', after_json: null }])
    expect(deleteOverdue(db, heldRoot, after(90))).toEqual({ messages: 0, strayFiles: 0 })
    expect(logged()).toHaveLength(1)
  })

  it('moves with the period, after saying how many a shorter one brings due', async () => {
    await hold()
    await hold('someone@else.example', after(20))
    const partner = actorFor('partner')
    expect(saveIntakePeriods(db, partner, { heldDays: 14 }, after(20))).toEqual({ confirm: { enquiries: 0, messages: 1 } })
    expect(saveIntakePeriods(db, partner, { heldDays: 14, confirm: true }, after(20))).toMatchObject({ saved: { heldDays: 14 } })
    expect(rows().map((r) => r.delete_on)).toEqual(['2027-01-13', '2027-02-02'])
    expect(deleteOverdue(db, heldRoot, after(20)).messages).toBe(1)
  })

  it('is nothing to a message that was filed, nor to the files kept with it', async () => {
    const partner = actorFor('partner')
    const { id: enquiryId } = saveEnquiry(db, partner, { values: { name: 'Ann Lee' } }, NOW)
    const id = await hold()
    db.prepare("UPDATE messages SET state = 'filed', enquiry_id = ?, delete_on = NULL, body = NULL, decided_at = ? WHERE id = ?").run(enquiryId, NOW.toISOString(), id)
    db.prepare("UPDATE message_files SET state = 'kept', category = 'identity' WHERE message_id = ?").run(id)
    expect(saveIntakePeriods(db, partner, { heldDays: 14 }, after(20))).toMatchObject({ saved: { heldDays: 14 } })
    expect(rows()[0]).toMatchObject({ state: 'filed', delete_on: null })
    const [file] = readdirSync(heldRoot)
    utimesSync(join(heldRoot, file), after(1), after(1))
    expect(deleteOverdue(db, heldRoot, after(200))).toEqual({ messages: 0, strayFiles: 0 })
    expect(readdirSync(heldRoot)).toEqual([file])
  })
})

it('lets go of an erased enquiry’s messages and of the files kept with it', async () => {
  const partner = actorFor('partner')
  const { id: enquiryId } = saveEnquiry(db, partner, { values: { name: 'Ann Lee' } }, NOW)
  const id = await hold()
  const elsewhere = await hold('someone@else.example')
  db.prepare("UPDATE messages SET state = 'filed', enquiry_id = ?, delete_on = NULL, body = NULL, decided_at = ? WHERE id = ?").run(enquiryId, NOW.toISOString(), id)
  db.prepare("UPDATE message_files SET state = 'kept', category = 'identity' WHERE message_id = ?").run(id)
  setEnquiryStatus(db, partner, { id: enquiryId, status: 'lost', reason: 'price' }, NOW)
  expect(readdirSync(heldRoot)).toHaveLength(2)
  expect(await eraseLostEnquiries(db, async () => null, new Date('2027-03-30T10:00:00.000Z'))).toEqual({ erased: 1, waiting: 0 })
  expect(rows()).toEqual([expect.objectContaining({ id, ...NOTHING, state: 'dismissed' }), expect.objectContaining({ id: elsewhere, state: 'held' })])
  expect(readdirSync(heldRoot)).toHaveLength(1)
})
