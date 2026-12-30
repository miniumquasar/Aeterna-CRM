/**
 * Attaching a held message to an enquiry (block 11C; src/main/messages/
 * file-to-enquiry.ts): a new one made in the same change or one that is open;
 * its files in the folder, kept encrypted or gone; and that a folder which
 * can't take a file loses nothing. Everyone is made up.
 */
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FiledToEnquiry } from '@shared/contracts/messages'
import type { Actor } from '@shared/domain/roles'
import { getEnquiry, saveEnquiry } from '@main/intake/enquiries'
import { setEnquiryStatus } from '@main/intake/status'
import { enquiryTimeline } from '@main/intake/timeline'
import { dismissMessage } from '@main/messages/dismiss'
import { fileToEnquiry } from '@main/messages/file-to-enquiry'
import { DEALT_WITH, heldMessages } from '@main/messages/messages'
import { actorFor } from '../../helpers/db'
import { contentOf, LETTER, NOW, PASSPORT, practice, type Practice } from './kit'

const manager: Actor = actorFor('manager')
let p: Practice
beforeEach(async () => {
  p = await practice()
})
afterEach(() => p.done())

const attach = (req: Record<string, unknown>, actor = manager): Promise<FiledToEnquiry> => fileToEnquiry(p.db, actor, { enquiryId: null, ...req } as never, p.deps, NOW)
const refusal = (run: Promise<unknown>): Promise<unknown> => run.then(() => 'nothing was refused', (err: unknown) => err)
const count = (table: string): number => Number(p.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get())
const messageFiles = (): unknown[] => p.db.prepare('SELECT f.file_name, f.state, f.category, c.rel_path FROM message_files f LEFT JOIN client_files c ON c.id = f.client_file_id ORDER BY f.id').all()

describe('a new enquiry made of a message', () => {
  it('is made in one go: its details, the message on its timeline, a file in its folder and one kept encrypted', async () => {
    const { id, files } = await p.hold()
    const got = await attach({ id, values: { name: 'Harbour Café', wants: 'Accounts for six people' }, files: [{ id: files[0], to: 'folder' }, { id: files[1], to: 'encrypted', category: 'identity' }] })
    expect(got).toEqual({ enquiryId: 1, keptInstead: [] })
    expect(getEnquiry(p.db, manager, 1)).toMatchObject({ name: 'Harbour Café', email: 'ann.lee@example.com', source: 'email', wants: 'Accounts for six people', status: 'new', owner: null })
    expect(enquiryTimeline(p.db, manager, 1)).toEqual([
      expect.objectContaining({
        kind: 'email', direction: 'incoming', subject: 'Accounts for our café', body: 'We are six people.\nWhat would it cost?', happenedAt: '2026-12-29T23:30:00.000Z',
        author: { id: manager.id, name: manager.name }, mayChange: false
      })
    ])
    expect(p.under('Enquiries')).toEqual(['Harbour Café/Incoming/2026-12-29 Ann Lee - Letter.pdf'])
    expect(p.read('Enquiries', 'Harbour Café', 'Incoming', '2026-12-29 Ann Lee - Letter.pdf')).toBe(contentOf(LETTER))
    expect(messageFiles()).toEqual([{ file_name: LETTER, state: 'filed', category: null, rel_path: 'Incoming/2026-12-29 Ann Lee - Letter.pdf' }, { file_name: PASSPORT, state: 'kept', category: 'identity', rel_path: null }])
    expect(p.held()).toEqual([String(files[1])])
    expect(p.db.prepare('SELECT state, enquiry_id, body, subject, delete_on FROM messages').get()).toEqual({ state: 'filed', enquiry_id: 1, body: null, subject: null, delete_on: null })
    expect(heldMessages(p.db, manager, {}).total).toBe(0)
  })

  it('needs nothing typed: it has the sender’s name, how to answer and how it came', async () => {
    await attach({ id: (await p.hold({}, [])).id, files: [] })
    await attach({ id: (await p.hold({ channel: 'whatsapp', source: 'whatsapp', senderName: ' ', senderAddress: '07700 900123' }, [])).id, files: [] })
    expect([1, 2].map((n) => getEnquiry(p.db, manager, n)).map((e) => [e.name, e.email, e.phone, e.source])).toEqual([['Ann Lee', 'ann.lee@example.com', null, 'email'], ['07700 900123', null, '07700 900123', 'whatsapp']])
  })

  it('is not made when its details are refused, and the message still waits', async () => {
    const { id, files } = await p.hold()
    expect(await refusal(attach({ id, values: { name: '  ' }, files: files.map((file) => ({ id: file, to: 'folder' })) }))).toMatchObject({ code: 'invalid', field: 'name' })
    expect([count('enquiries'), count('enquiry_entries'), p.held(), heldMessages(p.db, manager, {}).total]).toEqual([0, 0, files.map(String), 1])
    expect(p.under()).toEqual([])
  })
})

describe('an open enquiry', () => {
  let ann = 0
  beforeEach(() => {
    ann = saveEnquiry(p.db, manager, { values: { name: 'Ann Lee' } }, NOW).id
  })

  it('gets the message, and what is to go nowhere goes', async () => {
    const { id, files } = await p.hold()
    expect(await attach({ id, enquiryId: ann, files: [{ id: files[0], to: 'none' }, { id: files[1], to: 'folder' }] })).toEqual({ enquiryId: ann, keptInstead: [] })
    expect(p.under('Enquiries')).toEqual(['Ann Lee/Incoming/2026-12-29 Ann Lee - Passport.jpg'])
    expect([messageFiles().length, p.held(), count('enquiries')]).toEqual([1, [], 1])
  })

  it('must be open, there, and asked for by a manager or a partner', async () => {
    const { id } = await p.hold({}, [])
    expect(await refusal(attach({ id, enquiryId: 99, files: [] }))).toMatchObject({ code: 'not_found' })
    expect(await refusal(attach({ id, enquiryId: ann, files: [] }, actorFor('staff')))).toMatchObject({ code: 'forbidden' })
    setEnquiryStatus(p.db, manager, { id: ann, status: 'lost', reason: 'price' }, NOW)
    expect(await refusal(attach({ id, enquiryId: ann, files: [] }))).toMatchObject({ code: 'conflict' })
    setEnquiryStatus(p.db, manager, { id: ann, status: 'contacted' }, NOW)
    await attach({ id, enquiryId: ann, files: [] })
    expect(await refusal(attach({ id, enquiryId: ann, files: [] }))).toMatchObject({ message: DEALT_WITH })
  })

  it('is asked again once the place has been waited for: nothing is written when it is lost by then, or the message dealt with', async () => {
    const { id, files } = await p.hold()
    let looked = 0
    const deps = { ...p.deps, findPlace: () => (looked++, p.deps.findPlace()) }
    const start = (): Promise<FiledToEnquiry> => fileToEnquiry(p.db, manager, { id, enquiryId: ann, files: files.map((file) => ({ id: file, to: 'folder' as const })) }, deps, NOW)
    const going = start()
    setEnquiryStatus(p.db, manager, { id: ann, status: 'lost', reason: 'price' }, NOW)
    expect(await refusal(going)).toMatchObject({ code: 'conflict' })
    // Lost before it is asked for, the place isn't even looked for.
    expect(await refusal(start())).toMatchObject({ code: 'conflict' })
    expect(looked).toBe(1)
    setEnquiryStatus(p.db, manager, { id: ann, status: 'contacted' }, NOW)
    const again = start()
    dismissMessage(p.db, manager, { id }, p.deps.heldRoot, NOW)
    expect(await refusal(again)).toMatchObject({ message: DEALT_WITH })
    expect(enquiryTimeline(p.db, manager, ann).filter((entry) => entry.kind === 'email')).toEqual([])
  })
})

describe('a folder that can’t take a file', () => {
  it('is said before anything is done when the place can’t be reached', async () => {
    const { id, files } = await p.hold()
    p.reach(false)
    expect(await refusal(attach({ id, files: files.map((file) => ({ id: file, to: 'folder' })) }))).toMatchObject({ code: 'conflict', message: expect.stringContaining('can’t be reached') })
    expect([count('enquiries'), heldMessages(p.db, manager, {}).total]).toEqual([0, 1])
    await attach({ id, files: files.map((file) => ({ id: file, to: 'encrypted', category: 'general' })) })
    expect(p.held()).toEqual(files.map(String))
  })

  it('loses nothing when the enquiry’s folder can’t be made: the message is attached and the files are kept with it', async () => {
    const { id, files } = await p.hold()
    writeFileSync(join(p.root, 'Enquiries'), 'a file has the folder’s name')
    const got = await attach({ id, files: files.map((file) => ({ id: file, to: 'folder' })) })
    expect(got).toEqual({ enquiryId: 1, keptInstead: [{ name: LETTER, reason: expect.stringContaining('Enquiries folder') }, { name: PASSPORT, reason: expect.any(String) }] })
    expect(messageFiles()).toEqual([{ file_name: LETTER, state: 'kept', category: 'general', rel_path: null }, { file_name: PASSPORT, state: 'kept', category: 'general', rel_path: null }])
    expect(p.held()).toEqual(files.map(String))
  })

  it('keeps the one it couldn’t take, and puts the other there', async () => {
    const { id, files } = await p.hold()
    rmSync(join(p.deps.heldRoot, String(files[1])))
    const got = await attach({ id, files: files.map((file) => ({ id: file, to: 'folder' })) })
    expect(got.keptInstead).toEqual([{ name: '2026-12-29 Ann Lee - Passport.jpg', reason: expect.stringContaining('is missing') }])
    expect(messageFiles()).toMatchObject([{ state: 'filed' }, { state: 'kept' }])
  })
})

it('tells the audit log that it was done and how many files there were, and nothing of whom', async () => {
  const { id, files } = await p.hold()
  await attach({ id, files: files.map((file) => ({ id: file, to: 'folder' })) })
  const said = p.audit()
  expect(said).toContain('Made an enquiry of a message')
  for (const secret of ['Ann Lee', 'ann.lee', 'café', 'six people', 'Letter', 'Passport']) expect(said).not.toContain(secret)
})
