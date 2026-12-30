/**
 * Attaching a held message to a client (block 11C; src/main/messages/
 * file-to-client.ts): the conversation it joins, where each file ends up, and
 * that until everything is written the message still waits with nothing of it
 * lost. Everyone is made up.
 */
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HeldFileChoice } from '@shared/contracts/messages'
import type { Actor } from '@shared/domain/roles'
import { dismissMessage } from '@main/messages/dismiss'
import { fileToClient } from '@main/messages/file-to-client'
import { filedName } from '@main/messages/filing'
import { heldPath } from '@main/messages/held-files'
import { DEALT_WITH, heldMessage, heldMessages } from '@main/messages/messages'
import { ruleFor } from '@main/messages/senders'
import { actorFor } from '../../helpers/db'
import { contentOf, LETTER, NOW, PASSPORT, practice, type Practice } from './kit'

const manager: Actor = actorFor('manager')
let p: Practice
let alder = 0
beforeEach(async () => {
  p = await practice()
  alder = p.client('CL0041', 'Alder Joinery Ltd')
})
afterEach(() => p.done())

const attach = (req: Record<string, unknown>, actor = manager): Promise<unknown> => fileToClient(p.db, actor, { clientId: alder, ...req } as never, p.deps, NOW)
const refusal = (run: Promise<unknown>): Promise<unknown> => run.then(() => 'nothing was refused', (err: unknown) => err)
const both = ([letter, passport]: number[], first: HeldFileChoice['to'] = 'folder'): HeldFileChoice[] => [{ id: letter, to: first }, { id: passport, to: 'encrypted', category: 'identity' }]
const row = (table: string, id: number): Record<string, unknown> => p.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown>
const messageFiles = (): unknown[] => p.db.prepare('SELECT f.file_name, f.state, c.state AS filed_as, c.source FROM message_files f LEFT JOIN client_files c ON c.id = f.client_file_id ORDER BY f.id').all()

describe('attaching a message to a client', () => {
  it('puts it in the client’s conversation, one file in the folder and one in the encrypted store', async () => {
    const { id, files } = await p.hold()
    expect(await attach({ id, files: both(files) })).toEqual({ clientId: alder })

    // The day is London's, and in winter the evening of the 29th is still the 29th.
    const letter = '2026-12-29 Ann Lee - Letter.pdf'
    expect(p.under('CL0041 Alder Joinery Ltd')).toEqual([`Incoming/${letter}`])
    expect(p.read('CL0041 Alder Joinery Ltd', 'Incoming', letter)).toBe(contentOf(LETTER))
    expect(p.db.prepare('SELECT file_name, category FROM documents').all()).toEqual([{ file_name: PASSPORT, category: 'identity' }])
    expect(readdirSync(join(p.deps.documentsRoot, 'CL0041'))).toEqual([PASSPORT])
    expect(messageFiles()).toEqual([{ file_name: LETTER, state: 'filed', filed_as: 'present', source: 'email' }, { file_name: PASSPORT, state: 'filed', filed_as: 'sealed', source: 'email' }])
    expect(p.held()).toEqual([])

    const message = row('messages', id)
    expect(message).toMatchObject({ state: 'filed', client_id: alder, subject: null, body: null, delete_on: null, decided_by: manager.id, sender_address: 'ann.lee@example.com' })
    expect(row('communications', Number(message.communication_id))).toMatchObject({
      client_id: alder, channel: 'email', direction: 'incoming', status: 'logged', subject: 'Accounts for our café', body: 'We are six people.\nWhat would it cost?',
      happened_at: '2026-12-29T23:30:00.000Z', with_whom: 'Ann Lee (ann.lee@example.com)', author_id: manager.id
    })
    expect(heldMessages(p.db, manager, {}).total).toBe(0)
  })

  it('deletes a file that is to go nowhere, and names a program that never went anywhere', async () => {
    const { id, files } = await p.hold({}, [LETTER, 'run.exe'])
    await attach({ id, files: [{ id: files[0], to: 'none' }] })
    expect([p.under('CL0041 Alder Joinery Ltd'), p.held()]).toEqual([[], []])
    expect(messageFiles()).toEqual([{ file_name: 'run.exe', state: 'refused', filed_as: null, source: null }])
  })

  it('remembers the sender for the client only when asked to', async () => {
    await attach({ id: (await p.hold({}, [])).id, files: [] })
    expect(ruleFor(p.db, 'email', 'ann.lee@example.com')).toBeNull()
    await attach({ id: (await p.hold({}, [])).id, files: [], remember: true })
    expect(ruleFor(p.db, 'email', 'ann.lee@example.com')).toMatchObject({ rule: 'client', client_id: alder })
  })

  it('files a WhatsApp message with files and no words', async () => {
    const { id, files } = await p.hold({ channel: 'whatsapp', source: 'whatsapp', senderName: null, senderAddress: '447700900123', subject: null, body: '  ' }, [PASSPORT])
    await attach({ id, files: [{ id: files[0], to: 'folder' }] })
    expect(p.under('CL0041 Alder Joinery Ltd')).toEqual(['Incoming/2026-12-29 447700900123 - Passport.jpg'])
    expect(p.db.prepare('SELECT channel, body, with_whom FROM communications').all()).toEqual([{ channel: 'whatsapp', body: '(No text)', with_whom: '447700900123' }])
    expect(p.db.prepare('SELECT source FROM client_files').pluck().get()).toBe('whatsapp')
  })
})

describe('what is asked first', () => {
  it('is where each file goes: one choice for each, and no other', async () => {
    const { id, files } = await p.hold()
    for (const given of [undefined, [], [{ id: files[0], to: 'folder' }]]) expect(await refusal(attach({ id, files: given }))).toMatchObject({ code: 'invalid', field: 'files', message: 'Choose where each file goes.' })
    expect(await refusal(attach({ id, files: [...both(files), { id: 99, to: 'none' }] }))).toMatchObject({ code: 'conflict' })
    expect(await refusal(attach({ id, files: [{ id: files[0], to: 'desk' }] }))).toMatchObject({ code: 'invalid', field: 'files' })
    expect(await refusal(attach({ id, files: [{ id: files[0], to: 'encrypted' }, { id: files[1], to: 'none' }] }))).toMatchObject({ code: 'invalid', field: 'files' })
    expect(heldMessage(p.db, manager, id).files).toHaveLength(2)
  })

  it('is who asks: managers and partners, for a client that is there', async () => {
    const { id } = await p.hold({}, [])
    expect(await refusal(attach({ id, files: [] }, actorFor('staff')))).toMatchObject({ code: 'forbidden' })
    expect(await refusal(attach({ id, clientId: 99, files: [] }))).toMatchObject({ code: 'not_found' })
    // Said before the folders are looked for.
    const whole = await p.hold()
    let looked = 0
    const deps = { ...p.deps, findPlace: () => (looked++, p.deps.findPlace()) }
    expect(await refusal(fileToClient(p.db, manager, { id: whole.id, clientId: 99, files: both(whole.files) }, deps, NOW))).toMatchObject({ code: 'not_found' })
    expect(looked).toBe(0)
    await attach({ id, files: [] })
    expect(await refusal(attach({ id, files: [] }))).toMatchObject({ message: DEALT_WITH })
  })
})

describe('a message that can’t be attached whole still waits', () => {
  const untouched = (id: number): void => {
    expect(row('messages', id)).toMatchObject({ state: 'held', body: 'We are six people.\nWhat would it cost?' })
    expect([p.db.prepare('SELECT count(*) FROM communications').pluck().get(), p.db.prepare('SELECT count(*) FROM documents').pluck().get()]).toEqual([0, 0])
    expect(existsSync(join(p.deps.documentsRoot, 'CL0041')) ? readdirSync(join(p.deps.documentsRoot, 'CL0041')) : []).toEqual([])
  }

  it('when the client folders can’t be reached; everything can still go to the encrypted store', async () => {
    const { id, files } = await p.hold()
    p.reach(false)
    expect(await refusal(attach({ id, files: both(files) }))).toMatchObject({ code: 'conflict', message: expect.stringContaining('Choose the encrypted store for each file') })
    untouched(id)
    expect(p.held()).toEqual(files.map(String))
    await attach({ id, files: files.map((file) => ({ id: file, to: 'encrypted', category: 'general' })) })
    expect(p.db.prepare('SELECT count(*) FROM documents').pluck().get()).toBe(2)
  })

  it('when one of the folder’s files is damaged: those already there stay there, and only the rest is asked about again', async () => {
    const { id, files } = await p.hold()
    writeFileSync(heldPath(p.deps.heldRoot, files[1]), 'overwritten')
    const all: HeldFileChoice[] = files.map((file) => ({ id: file, to: 'folder' }))
    expect(await refusal(attach({ id, files: all }))).toMatchObject({ code: 'conflict', message: expect.stringMatching(/Passport\.jpg” couldn’t be put in the folder\. .*changed or damaged.* The message still waits/) })
    untouched(id)
    expect(p.under('CL0041 Alder Joinery Ltd')).toEqual(['Incoming/2026-12-29 Ann Lee - Letter.pdf'])
    expect(p.held()).toEqual([String(files[1])])
    await attach({ id, files: [{ id: files[1], to: 'none' }] })
    expect(p.under('CL0041 Alder Joinery Ltd')).toHaveLength(1)
    expect(p.held()).toEqual([])
  })

  it('when a file for the store is gone, or the records can’t be written: no copy stays in the store', async () => {
    const { id, files } = await p.hold()
    const sealed: HeldFileChoice[] = files.map((file) => ({ id: file, to: 'encrypted', category: 'identity' }))
    p.db.exec("CREATE TRIGGER stop BEFORE INSERT ON communications BEGIN SELECT RAISE(ABORT, 'stopped'); END")
    expect(await refusal(attach({ id, files: sealed }))).toMatchObject({ message: 'stopped' })
    untouched(id)
    expect(p.held()).toEqual(files.map(String))
    p.db.exec('DROP TRIGGER stop')
    rmSync(heldPath(p.deps.heldRoot, files[1]))
    expect(await refusal(attach({ id, files: sealed }))).toMatchObject({ code: 'not_found' })
    untouched(id)
  })

  it('when somebody else attached it while the files were being written', async () => {
    const { id, files } = await p.hold()
    const got = await Promise.allSettled([1, 2].map(() => attach({ id, files: files.map((file) => ({ id: file, to: 'encrypted', category: 'identity' })) })))
    expect(got.map((g) => g.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect([p.db.prepare('SELECT count(*) FROM communications').pluck().get(), readdirSync(join(p.deps.documentsRoot, 'CL0041')).length]).toEqual([1, 2])
    // The same into the folder: the copy that came second is taken back.
    const map = await p.hold({}, ['Map.pdf'])
    const twice = await Promise.allSettled([1, 2].map(() => attach({ id: map.id, files: [{ id: map.files[0], to: 'folder' }] })))
    expect(twice.map((g) => g.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(p.under('CL0041 Alder Joinery Ltd')).toEqual(['Incoming/2026-12-29 Ann Lee - Map.pdf'])
  })

  it('no more when somebody dismissed it meanwhile, and nothing of it is written', async () => {
    const { id, files } = await p.hold()
    const going = attach({ id, files: files.map((file) => ({ id: file, to: 'none' })) })
    dismissMessage(p.db, manager, { id }, p.deps.heldRoot, NOW)
    expect(await refusal(going)).toMatchObject({ message: DEALT_WITH })
    expect(p.db.prepare('SELECT count(*) FROM communications').pluck().get()).toBe(0)
    expect(row('messages', id)).toMatchObject({ state: 'dismissed', client_id: null })
  })
})

it('names a file by the day in London it was sent, and by who sent it, cut short', () => {
  const name = 'Bartholomew '.repeat(5)
  const message = { sent_at: '2026-07-01T23:30:00.000Z', sender_name: name, sender_address: 'b@example.com', direction: 'incoming' }
  expect(filedName(message, 'Letter.pdf')).toBe('2026-07-02 Bartholomew Bartholomew Bartholomew Bart - Letter.pdf')
})

it('tells the audit log how much went where, and no name, address or word of the message outside the client’s own entries', async () => {
  const { id, files } = await p.hold()
  await attach({ id, files: both(files) })
  const [entry] = p.db.prepare("SELECT client_id, summary, after_json FROM audit_log WHERE action = 'messages.fileToClient'").all() as Array<Record<string, unknown>>
  expect(entry).toMatchObject({ client_id: alder, summary: 'Attached a message to this client' })
  expect(JSON.parse(String(entry.after_json))).toEqual({ channel: 'email', inFolder: 1, encrypted: 1, notKept: 0 })
})
