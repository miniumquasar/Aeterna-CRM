/**
 * Holding a message, and reading the review list (block 11C;
 * src/main/messages/messages.ts): what is stored and what never is, the day
 * it is deleted, what a person who adds one is asked for, who sees the list,
 * and that neither the audit log nor a refusal repeats what it held. Everyone
 * is made up; the numbers are Ofcom's for drama.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AddMessageInput } from '@shared/contracts/messages'
import type { Actor } from '@shared/domain/roles'
import { SYSTEM_ACTOR } from '@main/access/audit'
import type { Db } from '@main/db/connection'
import { saveIntakePeriods } from '@main/intake/settings'
import { addMessage, DEALT_WITH, heldMessage, heldMessages, holdMessage, requireHeld, type IncomingMessage } from '@main/messages/messages'
import { blockSenderOf, listSenders } from '@main/messages/senders'
import { setDocumentsKey } from '@main/records/comms/documents'
import { actorFor, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const manager: Actor = actorFor('manager')
const FROM_MAILBOX: IncomingMessage = {
  channel: 'email', source: 'mailbox', outsideId: '<1@mail.example>', senderName: 'Ann Lee', senderAddress: 'Ann.Lee@Example.com', subject: 'Accounts for our café',
  body: 'Hello,\n\n  We are six people and need accounts.\n\nAnn', sentAt: '2026-12-29T18:30:00.000Z', files: []
}
const BY_HAND: AddMessageInput = { channel: 'whatsapp', senderName: 'Robin', senderAddress: '07700 900123', body: 'Do you do self assessment?' }

let dir: string
let deps: { heldRoot: string; dataRoot: string }
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aeterna-messages-'))
  deps = { dataRoot: join(dir, 'data'), heldRoot: join(dir, 'data', 'documents', '.held') }
  mkdirSync(deps.dataRoot)
  setDocumentsKey('ab'.repeat(32))
  db = createTestDb().db
})
afterEach(() => {
  setDocumentsKey(undefined)
  rmSync(dir, { recursive: true, force: true })
})

const given = (name: string, content = `made-up ${name}`): string => {
  writeFileSync(join(dir, name), content)
  return join(dir, name)
}
const onDisk = (): string[] => {
  try {
    return readdirSync(deps.heldRoot).sort()
  } catch {
    return []
  }
}
async function hold(over: Partial<IncomingMessage> = {}, now = NOW): Promise<number> {
  const got = await holdMessage(db, SYSTEM_ACTOR, { ...FROM_MAILBOX, ...over }, deps, now)
  if (got.outcome !== 'held') throw new Error(got.outcome)
  return got.id
}
const rows = (table: string): number => Number(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get())

describe('holding a message', () => {
  it('keeps what it says in the database and its files encrypted beside it', async () => {
    const id = await hold({ files: [given('Last accounts.pdf'), given('Passport.jpg')] })
    const message = heldMessage(db, manager, id)
    expect(message).toEqual({
      id, channel: 'email', senderName: 'Ann Lee', senderAddress: 'Ann.Lee@Example.com', subject: 'Accounts for our café', body: FROM_MAILBOX.body, sentAt: FROM_MAILBOX.sentAt, deleteOn: '2027-03-30', fromSender: 1,
      files: [{ id: message.files[0].id, fileName: 'Last accounts.pdf', sizeBytes: 25, can: 'opens' }, { id: message.files[1].id, fileName: 'Passport.jpg', sizeBytes: 20, can: 'opens' }]
    })
    expect(onDisk()).toEqual(message.files.map((f) => String(f.id)).sort())
    expect(db.prepare('SELECT sender_key FROM messages').pluck().get()).toBe('ann.lee@example.com')
  })

  it('names a program and keeps nothing of it, keeps a kind it doesn’t open, and says what it couldn’t keep', async () => {
    const got = await holdMessage(db, SYSTEM_ACTOR, { ...FROM_MAILBOX, files: [given('invoice.pdf.exe'), given('page.html'), join(dir, 'gone.pdf')] }, deps, NOW)
    expect(got).toMatchObject({ outcome: 'held', skipped: [{ name: 'gone.pdf', reason: 'The file can’t be found.' }] })
    const { files } = heldMessage(db, manager, 1)
    expect(files.map((f) => [f.fileName, f.can])).toEqual([['invoice.pdf.exe', 'refused'], ['page.html', 'kept']])
    expect(onDisk()).toEqual([String(files[1].id)])
  })

  it('holds one outside id once for its channel, whatever became of it', async () => {
    const id = await hold({ files: [given('a.pdf')] })
    expect(await holdMessage(db, SYSTEM_ACTOR, { ...FROM_MAILBOX, files: [given('a.pdf')] }, deps, NOW)).toEqual({ outcome: 'known', id })
    await hold({ channel: 'whatsapp', source: 'whatsapp', senderAddress: '447700900123' })
    expect(rows('messages')).toBe(2)
    expect(onDisk()).toHaveLength(1)
  })

  it('knows one it has though its sender is blocked since, and tells the audit log only of those added by hand', async () => {
    const id = await hold()
    blockSenderOf(db, manager, { channel: 'email', key: 'ann.lee@example.com', address: 'ann.lee@example.com' }, 1, NOW)
    expect(await holdMessage(db, SYSTEM_ACTOR, FROM_MAILBOX, deps, NOW)).toEqual({ outcome: 'known', id })
    expect(listSenders(db, manager)[0].turnedAway).toBe(0)
    expect(db.prepare("SELECT count(*) FROM audit_log WHERE action = 'messages.add'").pluck().get()).toBe(0)
  })

  it('takes one that another PC wrote while its files were being copied as known, and leaves none of its own', async () => {
    const both = await Promise.all([1, 2].map(() => holdMessage(db, SYSTEM_ACTOR, { ...FROM_MAILBOX, files: [given('a.pdf')] }, deps, NOW)))
    expect(both.map((b) => b.outcome).sort()).toEqual(['held', 'known'])
    expect(onDisk()).toHaveLength(1)
  })

  it('stores nothing of a blocked sender’s, and counts it', async () => {
    blockSenderOf(db, manager, { channel: 'email', key: 'ann.lee@example.com', address: 'ann.lee@example.com' }, 0, NOW)
    expect(await holdMessage(db, SYSTEM_ACTOR, { ...FROM_MAILBOX, senderAddress: 'Ann Lee <ANN.LEE@example.com>', files: [given('a.pdf')] }, deps, NOW)).toEqual({ outcome: 'blocked' })
    expect([rows('messages'), onDisk().length, listSenders(db, manager)[0].turnedAway]).toEqual([0, 0, 1])
  })

  it('keeps a sender that is no address by what was written', async () => {
    await hold({ senderAddress: ' Undisclosed Sender ' })
    expect(db.prepare('SELECT sender_key FROM messages').pluck().get()).toBe('undisclosed sender')
  })

  it('keeps at most 50 files', async () => {
    const files = Array.from({ length: 52 }, (_, i) => given(`${i}.txt`))
    const got = await holdMessage(db, SYSTEM_ACTOR, { ...FROM_MAILBOX, files }, deps, NOW)
    expect(got).toMatchObject({ skipped: [{ name: '50.txt', reason: 'A message keeps at most 50 files.' }, { name: '51.txt' }] })
    expect(onDisk()).toHaveLength(50)
  })

  it('leaves no file when the message can’t be written', async () => {
    db.exec("CREATE TRIGGER stop BEFORE INSERT ON message_files WHEN NEW.file_name = 'b.pdf' BEGIN SELECT RAISE(ABORT, 'stopped'); END")
    await expect(holdMessage(db, SYSTEM_ACTOR, { ...FROM_MAILBOX, files: [given('a.pdf'), given('b.pdf')] }, deps, NOW)).rejects.toThrow('stopped')
    expect([rows('messages'), onDisk().length]).toEqual([0, 0])
  })

  it('is deleted after the period in force, counted from the day it was taken in', async () => {
    saveIntakePeriods(db, actorFor('partner'), { heldDays: 14 }, NOW)
    const id = await hold({ sentAt: '2026-11-01T09:00:00.000Z' })
    expect(heldMessage(db, manager, id).deleteOn).toBe('2027-01-13')
  })
})

describe('adding one by hand', () => {
  it('takes what a person typed and the files they chose', async () => {
    const added = await addMessage(db, manager, { ...BY_HAND, subject: 'not for WhatsApp' }, [given('card.jpg')], deps, NOW)
    expect(added.skipped).toEqual([])
    expect(heldMessage(db, manager, added.id)).toMatchObject({ channel: 'whatsapp', senderName: 'Robin', senderAddress: '07700 900123', subject: null, body: 'Do you do self assessment?', sentAt: NOW.toISOString(), files: [{ fileName: 'card.jpg' }] })
    const entries = db.prepare("SELECT action, summary, after_json FROM audit_log WHERE entity = 'message'").all()
    expect(entries).toEqual([{ action: 'messages.add', summary: 'Added a message to the review list', after_json: expect.any(String) }])
    expect(JSON.stringify(entries)).not.toMatch(/Robin|900123|self assessment|card/)
  })

  it('asks for a sender it can recognise, some words, and a time that has been', async () => {
    const refused = async (over: Record<string, unknown>): Promise<unknown> => addMessage(db, manager, { ...BY_HAND, ...over }, [], deps, NOW).catch((err: unknown) => err)
    expect(await refused({ senderAddress: '' })).toMatchObject({ code: 'invalid', field: 'senderAddress' })
    expect(await refused({ senderAddress: 'Robin' })).toMatchObject({ field: 'senderAddress', message: 'Enter the number it came from, like 07700 900123, or with its country code.' })
    expect(await refused({ channel: 'email' })).toMatchObject({ field: 'senderAddress', message: 'Enter the email address it came from, like name@example.co.uk.' })
    expect(await refused({ channel: 'letter' })).toMatchObject({ field: 'channel' })
    expect(await refused({ body: '  ' })).toMatchObject({ field: 'body' })
    expect(await refused({ sentAt: '2026-12-31T10:00:00.000Z' })).toMatchObject({ field: 'sentAt' })
    expect(rows('messages')).toBe(0)
  })

  it('says that a sender is blocked, and is for managers and partners', async () => {
    blockSenderOf(db, manager, { channel: 'whatsapp', key: '447700900123', address: '07700 900123' }, 0, NOW)
    await expect(addMessage(db, manager, BY_HAND, [], deps, NOW)).rejects.toMatchObject({ code: 'conflict', field: 'senderAddress' })
    await expect(addMessage(db, actorFor('staff'), BY_HAND, [], deps, NOW)).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('the review list', () => {
  it('gives the newest first, by channel, with how many wait on each', async () => {
    await hold({ outsideId: '<1>', sentAt: '2026-12-01T09:00:00.000Z' })
    await hold({ outsideId: '<2>', sentAt: '2026-12-03T09:00:00.000Z', files: [given('a.pdf'), given('b.exe')] })
    await hold({ channel: 'whatsapp', outsideId: 'w1', senderAddress: '447700900123', subject: null, sentAt: '2026-12-02T09:00:00.000Z' })
    const all = heldMessages(db, manager, undefined)
    expect(all).toMatchObject({ total: 3, page: 1, pages: 1, pageSize: 50, counts: { email: 2, whatsapp: 1 } })
    expect(all.rows.map((r) => [r.channel, r.sentAt.slice(0, 10), r.files])).toEqual([['email', '2026-12-03', 2], ['whatsapp', '2026-12-02', 0], ['email', '2026-12-01', 0]])
    expect(all.rows[0]).toEqual({
      id: 2, channel: 'email', senderName: 'Ann Lee', senderAddress: 'Ann.Lee@Example.com', subject: 'Accounts for our café', preview: 'Hello, We are six people and need accounts. Ann',
      sentAt: '2026-12-03T09:00:00.000Z', files: 2, deleteOn: '2027-03-30'
    })
    expect(heldMessages(db, manager, { channel: 'whatsapp' })).toMatchObject({ total: 1, rows: [{ channel: 'whatsapp' }], counts: { email: 2, whatsapp: 1 } })
  })

  it('comes in pages of fifty, and gives the last for one past it', async () => {
    for (let i = 0; i < 51; i++) await hold({ outsideId: `<${i}>`, sentAt: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString() })
    expect(heldMessages(db, manager, {})).toMatchObject({ total: 51, pages: 2, rows: { length: 50 } })
    expect(heldMessages(db, manager, { page: 9 })).toMatchObject({ page: 2, rows: [{ sentAt: '2026-11-01T00:00:00.000Z' }] })
  })

  it('says how many of the same sender’s wait', async () => {
    const first = await hold({ outsideId: '<1>' })
    await hold({ outsideId: '<2>', senderAddress: 'Ann <ann.lee@example.com>' })
    await hold({ outsideId: '<3>', senderAddress: 'someone@else.example' })
    expect(heldMessage(db, manager, first).fromSender).toBe(2)
    // One that is no address is the same words on both channels, and two people.
    const odd = await hold({ outsideId: '<4>', senderAddress: 'unknown' })
    await hold({ channel: 'whatsapp', outsideId: 'w1', senderAddress: 'Unknown', subject: null })
    expect(heldMessage(db, manager, odd).fromSender).toBe(1)
  })

  it('is for managers and partners, and has only what still waits', async () => {
    const id = await hold()
    for (const read of [() => heldMessages(db, actorFor('staff'), {}), () => heldMessage(db, actorFor('staff'), id), () => requireHeld(db, actorFor('staff'), id)]) expect(read).toThrow(expect.objectContaining({ code: 'forbidden' }))
    db.prepare("UPDATE messages SET state = 'dismissed', sender_name = NULL, sender_address = NULL, sender_key = NULL, subject = NULL, body = NULL, sent_at = NULL, delete_on = NULL, decided_at = ? WHERE id = ?").run(NOW.toISOString(), id)
    expect(heldMessages(db, manager, {})).toMatchObject({ total: 0, rows: [] })
    expect(() => heldMessage(db, manager, id)).toThrow(DEALT_WITH)
    expect(() => heldMessage(db, manager, 99)).toThrow(DEALT_WITH)
  })
})
