/**
 * An enquiry with messages and kept files made a client (block 11C;
 * src/main/messages/on-convert.ts, called through the conversion itself):
 * what was kept encrypted is the client's sealed file, and never lay plain;
 * a refusal leaves it kept; and a file that can't be read holds nobody up.
 * Everyone is made up.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Actor } from '@shared/domain/roles'
import { convertEnquiry } from '@main/intake/convert'
import { setMessagesKeeper } from '@main/intake/messages-keeper'
import { keepsPeriods } from '@main/messages/dismiss'
import { fileToEnquiry } from '@main/messages/file-to-enquiry'
import { keepsForClients } from '@main/messages/on-convert'
import { openDocument, setDocumentsKey } from '@main/records/comms/documents'
import { actorFor, addClient } from '../../helpers/db'
import { contentOf, LETTER, NOW, PASSPORT, practice, type Practice } from './kit'

const manager: Actor = actorFor('manager')
let p: Practice
beforeEach(async () => {
  p = await practice()
  setMessagesKeeper({ ...keepsPeriods(() => p.deps.heldRoot), ...keepsForClients(() => p.deps) })
})
afterEach(() => {
  setMessagesKeeper(null)
  p.done()
})

/** An enquiry made of a message, with the letter in its folder and the passport kept encrypted. */
async function enquiry(): Promise<{ enquiryId: number; passport: number }> {
  const { id, files } = await p.hold()
  const { enquiryId } = await fileToEnquiry(p.db, manager, { id, enquiryId: null, values: { type: 'company', name: 'Harbour Café Ltd' }, files: [{ id: files[0], to: 'folder' }, { id: files[1], to: 'encrypted', category: 'identity' }] }, p.deps, NOW)
  return { enquiryId, passport: files[1] }
}
const convert = (enquiryId: number, req: { code?: string } = {}): ReturnType<typeof convertEnquiry> => convertEnquiry(p.db, manager, { id: enquiryId, ...req }, async () => ({ root: p.root }), NOW)
const inStore = (): string[] => (existsSync(join(p.deps.documentsRoot, 'CL0001')) ? readdirSync(join(p.deps.documentsRoot, 'CL0001')) : [])
const state = (id: number): unknown => p.db.prepare('SELECT f.state, f.category, m.client_id, m.enquiry_id FROM message_files f JOIN messages m ON m.id = f.message_id WHERE f.id = ?').get(id)

describe('a file kept with an enquiry that becomes a client', () => {
  it('is a sealed file of the client’s, under the category it was kept for, beside what was in the folder', async () => {
    const { enquiryId, passport } = await enquiry()
    const { client, notes } = await convert(enquiryId)
    expect(notes).toEqual([])
    expect(p.db.prepare("SELECT file_name, state, source FROM client_files ORDER BY state").all()).toEqual([
      { file_name: '2026-12-29 Ann Lee - Letter.pdf', state: 'present', source: 'email' }, { file_name: PASSPORT, state: 'sealed', source: 'email' }
    ])
    const document = p.db.prepare('SELECT id, client_id, category FROM documents').get() as { id: number }
    expect(document).toMatchObject({ client_id: client.id, category: 'identity' })
    expect([p.held(), inStore(), state(passport)]).toEqual([[], [PASSPORT], { state: 'filed', category: null, client_id: client.id, enquiry_id: null }])
    // It never lay in the folder: only the letter did.
    expect(p.under()).toEqual(['CL0001 Harbour Café Ltd/Incoming/2026-12-29 Ann Lee - Letter.pdf'])
    const openPath = vi.fn(async (_path: string) => '')
    await openDocument(p.db, manager, { id: document.id }, { documentsRoot: p.deps.documentsRoot, dataRoot: p.dataRoot, platform: { openPath } as never })
    expect(readFileSync(openPath.mock.calls[0][0], 'utf8')).toBe(contentOf(PASSPORT))
    expect(p.db.prepare('SELECT channel, direction, subject FROM communications').all()).toEqual([{ channel: 'email', direction: 'incoming', subject: 'Accounts for our café' }])
  })

  it('stays kept with the enquiry when the conversion is refused', async () => {
    const { enquiryId, passport } = await enquiry()
    addClient(p.db, { code: 'CL0099', name: 'Quay Test LLP' })
    p.db.prepare("UPDATE clients SET company_number = '01234567'").run()
    p.db.prepare("UPDATE enquiries SET company_number = '01234567'").run()
    await expect(convert(enquiryId, { code: 'CL0001' })).rejects.toMatchObject({ code: 'conflict' })
    expect([p.held(), inStore(), state(passport)]).toEqual([[String(passport)], [], { state: 'kept', category: 'identity', client_id: null, enquiry_id: enquiryId }])
    expect(p.under('Enquiries')).toEqual(['Harbour Café Ltd/Incoming/2026-12-29 Ann Lee - Letter.pdf'])
  })

  it('holds nobody up when it can’t be read, and is said', async () => {
    const { enquiryId, passport } = await enquiry()
    rmSync(join(p.deps.heldRoot, String(passport)))
    const { notes } = await convert(enquiryId)
    expect(notes).toEqual(['“Passport.jpg” was kept with the enquiry and can’t be read, so it isn’t among the client’s files.'])
    expect([inStore(), p.db.prepare('SELECT count(*) FROM documents').pluck().get()]).toEqual([[], 0])
    expect(state(passport)).toMatchObject({ state: 'kept', enquiry_id: null })
  })

  it('stops the conversion, and leaves no copy, when the store itself can’t be written to', async () => {
    const { id, files } = await p.hold()
    const { enquiryId } = await fileToEnquiry(p.db, manager, { id, enquiryId: null, values: { type: 'company' }, files: files.map((file) => ({ id: file, to: 'encrypted' as const, category: 'general' as const })) }, p.deps, NOW)
    let asked = 0
    // The key goes between the first file and the second.
    const deps = (): typeof p.deps => (++asked === 2 && setDocumentsKey(undefined), p.deps)
    setMessagesKeeper({ ...keepsPeriods(() => p.deps.heldRoot), ...keepsForClients(deps) })
    await expect(convert(enquiryId)).rejects.toMatchObject({ code: 'unavailable' })
    expect([asked, inStore(), p.held(), p.db.prepare('SELECT count(*) FROM clients').pluck().get()]).toEqual([2, [], files.map(String), 0])
  })

  it('is nothing to do for an enquiry with no messages', async () => {
    const { enquiryId } = await fileToEnquiry(p.db, manager, { id: (await p.hold({}, [LETTER])).id, enquiryId: null, values: { type: 'company' }, files: [{ id: 1, to: 'none' }] }, p.deps, NOW)
    expect((await convert(enquiryId)).notes).toEqual([])
    expect(p.db.prepare('SELECT count(*) FROM client_files').pluck().get()).toBe(0)
  })
})
