/**
 * Who the messages domain's channels answer (GAP-SC-09; block 11C): each
 * channel of src/shared/contracts/messages.ts, called as a member of staff who
 * has nothing to do with it, as the one the client is given to, as a manager
 * and as a partner (proveClientScoping(), tests/helpers/access.ts).
 *
 * The review list can hold a personal message, and who a message is from can
 * name any client, so it is for managers and partners: both members of staff
 * are refused every channel of it. The message under test comes from the
 * client's own address. What is kept with an enquiry is the enquiry's, and is
 * for whoever may work on that: Sam Staff's own, here.
 *
 * The channels are served only with the `enquiries` switch on, so every check
 * here turns it on for itself. Everyone is made up.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Channel } from '@shared/ipc/contract'
import { messagesChannels } from '@shared/contracts/messages'
import { dataPaths, dataPathsFor, setDataPaths } from '@main/app/paths'
import { newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { ENQUIRIES_OFF, setFilesSwitches } from '@main/files/switch'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { takeIn } from '@main/messages/held-files'
import { removeOpenedCopies, setDocumentsKey } from '@main/records/comms/documents'
import { setCommsPlatform, type CommsPlatform } from '@main/records/comms/platform'
import { proveClientScoping, scopeKit, type ScopeKit } from '../../helpers/access'
import { TEST_DB_KEY, actorFor } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

const ADDRESS = 'office@alder.example'

/** A message from the client's own address, which waits. */
function held(kit: ScopeKit): number {
  kit.db.prepare('UPDATE clients SET email = ? WHERE id = ?').run(ADDRESS, kit.clientId)
  return Number(
    kit.db
      .prepare("INSERT INTO messages (channel, sender_name, sender_address, sender_key, subject, body, sent_at, delete_on) VALUES ('email', 'Alder Scoping', ?, ?, 'Our accounts', 'Can you help?', '2026-11-01T09:00:00.000Z', '2027-01-30')")
      .run(ADDRESS, ADDRESS).lastInsertRowid
  )
}

/** The client's address, remembered for the client. */
const remembered = (kit: ScopeKit): number =>
  Number(kit.db.prepare("INSERT INTO message_senders (channel, sender_key, shown_as, rule, client_id) VALUES ('email', ?, ?, 'client', ?)").run(ADDRESS, ADDRESS, kit.clientId).lastInsertRowid)

/** An enquiry of Sam Staff's with a message on it, whose one file is kept encrypted with it. */
async function kept(kit: ScopeKit): Promise<{ enquiryId: number; fileId: number }> {
  const messageId = held(kit)
  const enquiryId = Number(kit.db.prepare("INSERT INTO enquiries (name, owner_id) VALUES ('Harbour Test Ltd', ?)").run(actorFor('staff').id).lastInsertRowid)
  const paths = dataPaths()
  writeFileSync(join(scratch, 'Passport.pdf'), 'made up')
  const taken = await takeIn(kit.db, join(scratch, 'Passport.pdf'), { heldRoot: paths.held, dataRoot: paths.root })
  if ('skip' in taken) throw new Error(taken.skip)
  const fileId = Number(kit.db.prepare("INSERT INTO message_files (message_id, file_name, size_bytes, sha256, state, category) VALUES (?, 'Passport.pdf', ?, ?, 'kept', 'identity')").run(messageId, taken.sizeBytes, taken.sha256).lastInsertRowid)
  taken.place(fileId)
  kit.db.prepare("UPDATE messages SET state = 'filed', enquiry_id = ?, body = NULL, delete_on = NULL, decided_at = ? WHERE id = ?").run(enquiryId, kit.now().toISOString(), messageId)
  return { enquiryId, fileId }
}

let scratch = ''
const openPath = vi.fn(async (_path: string) => '')
const chooseDocuments = vi.fn(async (_title: string): Promise<string[] | null> => null)
beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-messages-access-'))
  setDataPaths(dataPathsFor(join(scratch, 'data')))
  setDocumentsKey(TEST_DB_KEY)
  setCommsPlatform({ openPath, chooseDocuments } as unknown as CommsPlatform)
  setFilesSwitches({ enquiries: true })
})
afterEach(() => {
  setFilesSwitches(null)
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  setCommsPlatform(null)
  removeOpenedCopies()
  setDocumentsKey(undefined)
  rmSync(scratch, { recursive: true, force: true })
})

proveClientScoping({
  'messages.held': {
    arrange: (kit) => {
      held(kit)
      return {}
    },
    shows: (page) => page.rows.some((row) => row.senderAddress === ADDRESS) || page.total > 0,
    minRole: 'manager'
  },
  'messages.get': { arrange: (kit) => ({ id: held(kit) }), shows: 'refused', minRole: 'manager' },
  'messages.candidates': { arrange: (kit) => ({ id: held(kit) }), shows: (found, kit) => found.some((c) => c.kind === 'client' && c.id === kit.clientId), minRole: 'manager' },
  'messages.chooseFiles': { arrange: () => undefined, shows: 'refused', minRole: 'manager' },
  'messages.add': { arrange: () => ({ channel: 'email', senderAddress: ADDRESS, body: 'Can you help?' }), shows: 'refused', minRole: 'manager' },
  'messages.openFile': { arrange: async (kit) => ({ id: (await kept(kit)).fileId }), shows: 'refused' },
  'messages.kept': { arrange: async (kit) => ({ enquiryId: (await kept(kit)).enquiryId }), shows: 'refused' },
  'messages.fileToClient': { arrange: (kit) => ({ id: held(kit), clientId: kit.clientId, files: [] }), shows: 'refused', minRole: 'manager' },
  'messages.fileToEnquiry': { arrange: (kit) => ({ id: held(kit), enquiryId: null, files: [] }), shows: 'refused', minRole: 'manager' },
  'messages.dismiss': { arrange: (kit) => ({ id: held(kit) }), shows: 'refused', minRole: 'manager' },
  'messages.block': { arrange: (kit) => ({ id: held(kit) }), shows: 'refused', minRole: 'manager' },
  'messages.senders': {
    arrange: (kit) => void remembered(kit),
    shows: (senders, kit) => senders.some((sender) => sender.client?.id === kit.clientId),
    minRole: 'manager'
  },
  'messages.forgetSender': { arrange: (kit) => ({ id: remembered(kit) }), shows: 'refused', minRole: 'manager' }
})

describe('the messages channels', () => {
  it('answer that enquiries aren’t switched on while they are off, whoever asks and whatever for', async () => {
    setFilesSwitches({ clientFolders: true })
    registerAllForTest()
    const kit = scopeKit()
    kit.signInAs('partner')
    for (const channel of Object.keys(messagesChannels) as Channel[]) {
      expect(await kit.ipc.call(channel, {} as never), channel).toMatchObject({ ok: false, error: { code: 'unavailable', message: ENQUIRIES_OFF } })
    }
  })

  it('give a manager the message whole, with whom it may be from', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const id = held(kit)
    kit.signInAs('manager')
    expect(await kit.ipc.ok('messages.held', undefined)).toMatchObject({ total: 1, rows: [{ id, preview: 'Can you help?', deleteOn: '2027-01-30' }] })
    expect(await kit.ipc.ok('messages.get', { id })).toMatchObject({ id, body: 'Can you help?', files: [], fromSender: 1 })
    expect(await kit.ipc.ok('messages.candidates', { id })).toMatchObject([{ id: kit.clientId, by: ['email', 'name'], remembered: false }])
    expect(await kit.ipc.call('messages.get', { id: 0 })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'id' } })
  })

  it('add one by hand with files chosen in the system’s dialog, which the screen knows by a token alone', async () => {
    registerAllForTest()
    const kit = scopeKit()
    kit.signInAs('manager')
    expect(await kit.ipc.ok('messages.chooseFiles', undefined)).toBeNull()
    writeFileSync(join(scratch, 'Letter.pdf'), 'made up')
    chooseDocuments.mockResolvedValueOnce([join(scratch, 'Letter.pdf'), join(scratch, 'gone.pdf')])
    const files = (await kit.ipc.ok('messages.chooseFiles', undefined)) ?? []
    expect(files.map((f) => f.name)).toEqual(['Letter.pdf', 'gone.pdf'])
    expect(JSON.stringify(files)).not.toContain(scratch)
    const values = { channel: 'whatsapp' as const, senderAddress: '07700 900123', body: 'Here is the letter', files: files.map((f) => f.token) }
    // Refused, it can be sent again with the same files; saved, they are forgotten.
    expect(await kit.ipc.call('messages.add', { ...values, body: '' })).toMatchObject({ ok: false, error: { field: 'body' } })
    const added = await kit.ipc.ok('messages.add', values)
    expect(added.skipped).toEqual([{ name: 'gone.pdf', reason: 'The file can’t be found.' }])
    expect(await kit.ipc.ok('messages.get', { id: added.id })).toMatchObject({ channel: 'whatsapp', files: [{ fileName: 'Letter.pdf' }] })
    expect(await kit.ipc.call('messages.add', values)).toMatchObject({ ok: false, error: { code: 'conflict', field: 'files' } })
    expect(await kit.ipc.call('messages.add', { ...values, files: [join(scratch, 'Letter.pdf')] })).toMatchObject({ ok: false, error: { code: 'conflict' } })
  })

  it('attach one to the client it is from, or make an enquiry of it, and tell the screens which', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const [first, second] = [held(kit), held(kit)]
    kit.signInAs('manager')
    expect(await kit.ipc.ok('messages.fileToClient', { id: first, clientId: kit.clientId, files: [], remember: true })).toEqual({ clientId: kit.clientId })
    expect(await kit.ipc.ok('messages.candidates', { id: second })).toMatchObject([{ id: kit.clientId, remembered: true }])
    const { enquiryId } = await kit.ipc.ok('messages.fileToEnquiry', { id: second, enquiryId: null, files: [] })
    expect(await kit.ipc.ok('enquiries.get', { id: enquiryId })).toMatchObject({ name: 'Alder Scoping', email: ADDRESS, source: 'email' })
    const at = kit.now().toISOString()
    expect(kit.ipc.events.filter((e) => e.event.endsWith('.changed'))).toEqual([
      { event: 'messages.changed', payload: { at } },
      { event: 'files.changed', payload: { clientIds: [kit.clientId], at } },
      { event: 'messages.changed', payload: { at } },
      { event: 'enquiries.changed', payload: { enquiryId, at } },
      { event: 'files.changed', payload: { clientIds: [], enquiries: true, at } }
    ])
  })

  it('give a new enquiry its folder’s record at once while client folders are on, and refuse a folder while they are off', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const { enquiryId, fileId } = await kept(kit)
    kit.db.prepare("UPDATE message_files SET state = 'held', category = NULL WHERE id = ?").run(fileId)
    kit.db.prepare("UPDATE messages SET state = 'held', enquiry_id = NULL, body = 'Hello', delete_on = '2027-01-30', decided_at = NULL").run()
    const [{ id }] = kit.db.prepare('SELECT id FROM messages').all() as Array<{ id: number }>
    kit.signInAs('manager')
    // The place is there and connected, from when client folders were on: with them off it isn't used.
    const [place, pcFolder] = [join(scratch, 'Client folders'), join(scratch, 'this-pc')]
    for (const dir of [place, pcFolder]) mkdirSync(dir)
    setDataPaths(dataPathsFor(join(scratch, 'data'), undefined, { pcFolder }))
    const locationId = newLocationId()
    recordPracticeLocation(kit.db, locationId, null, kit.now())
    await writeMarker(place, locationId)
    writePcPath(pcFolder, locationId, place, kit.now())
    expect(await kit.ipc.call('messages.fileToEnquiry', { id, enquiryId, files: [{ id: fileId, to: 'folder' }] })).toMatchObject({ ok: false, error: { code: 'conflict', message: expect.stringContaining('can’t be reached') } })
    expect(readdirSync(place)).toHaveLength(1)
    setFilesSwitches({ enquiries: true, clientFolders: true })
    const made = await kit.ipc.ok('messages.fileToEnquiry', { id, enquiryId: null, files: [{ id: fileId, to: 'encrypted', category: 'identity' }] })
    expect(kit.db.prepare('SELECT folder_id IS NOT NULL FROM enquiries WHERE id = ?').pluck().get(made.enquiryId)).toBe(1)
    expect(await kit.ipc.ok('messages.kept', { enquiryId: made.enquiryId })).toMatchObject([{ id: fileId, fileName: 'Passport.pdf' }])
    await kit.ipc.ok('messages.openFile', { id: fileId })
    expect(openPath).toHaveBeenLastCalledWith(expect.stringMatching(/Passport\.pdf$/))
  })

  it('tell open screens when a message is dismissed, a sender blocked or one forgotten, and nobody’s name', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const [first, second] = [held(kit), held(kit)]
    kit.signInAs('manager')
    await kit.ipc.ok('messages.dismiss', { id: first })
    expect(await kit.ipc.ok('messages.block', { id: second })).toEqual({ deleted: 1 })
    const [sender] = await kit.ipc.ok('messages.senders', undefined)
    expect(sender).toMatchObject({ address: ADDRESS, rule: 'blocked' })
    await kit.ipc.ok('messages.forgetSender', { id: sender.id })
    expect(kit.ipc.events.filter((e) => e.event === 'messages.changed').map((e) => e.payload)).toEqual(Array.from({ length: 3 }, () => ({ at: kit.now().toISOString() })))
    expect(await kit.ipc.ok('messages.held', {})).toMatchObject({ total: 0 })
  })
})
