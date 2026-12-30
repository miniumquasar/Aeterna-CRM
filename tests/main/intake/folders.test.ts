/** Which folder is which enquiry's (src/main/intake/folders.ts), and that a new enquiry has one with it. Everyone here is made up. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@main/db/connection'
import { enquiryKeeper, setEnquiryKeeper } from '@main/files/enquiry-folders'
import { setFilesSwitches } from '@main/files/switch'
import { enquiryFolderKeeper as keeper } from '@main/intake/folders'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { actorFor, addClient, createTestDb } from '../../helpers/db'
import { createTestIpc } from '../../helpers/ipc'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const LOST = "status = 'lost', lost_reason = 'price', lost_on = '2026-12-30', erase_on = '2027-03-30'"

let db: Db
beforeEach(() => {
  db = createTestDb().db
  db.prepare("INSERT INTO enquiries (id, name, owner_id, updated_at) VALUES (1, 'Harbour Test Ltd', ?, '2026-12-01T09:00:00.000Z'), (2, 'Quay Test LLP', NULL, '2026-12-01T09:00:00.000Z')").run(actorFor('staff').id)
})
afterEach(() => {
  setFilesSwitches(null)
  setEnquiryKeeper(null)
  clearHandlers()
  clearJobs()
  clearSessionBindings()
})

const folderIdOf = (id: number): unknown => db.prepare('SELECT folder_id FROM enquiries WHERE id = ?').pluck().get(id)
const nameOf = (folderId: unknown): unknown => db.prepare('SELECT folder_name FROM file_folders WHERE id = ?').pluck().get(folderId)

describe('an enquiry’s folder', () => {
  it('has a record made the first time it is opened or added to, and is the same one after that', () => {
    expect(keeper.folderOf(db, actorFor('staff'), 1, 'read', NOW)).toBeNull()
    const id = keeper.folderOf(db, actorFor('staff'), 1, 'add', NOW)
    expect([folderIdOf(1), nameOf(id)]).toEqual([id, 'Harbour Test Ltd'])
    expect(keeper.folderOf(db, actorFor('partner'), 1, 'read', NOW)).toBe(id)
    expect(db.prepare('SELECT updated_at FROM enquiries WHERE id = 1').pluck().get()).toBe('2026-12-01T09:00:00.000Z')
    expect(keeper.enquiryOf(db, actorFor('staff'), id as number)).toBe(1)
  })

  it('is reached only by those who may work on the enquiry', () => {
    const theirs = keeper.folderOf(db, actorFor('manager'), 2, 'open', NOW) as number
    for (const attempt of [() => keeper.folderOf(db, actorFor('staff'), 2, 'read', NOW), () => keeper.enquiryOf(db, actorFor('staff'), theirs)]) expect(attempt).toThrow(expect.objectContaining({ code: 'forbidden' }))
    for (const attempt of [() => keeper.folderOf(db, actorFor('partner'), 9, 'read', NOW), () => keeper.enquiryOf(db, actorFor('partner'), 999)]) expect(attempt).toThrow(expect.objectContaining({ code: 'not_found' }))
  })

  it('can be read and not added to while the enquiry is lost, and is the client’s once it is one', () => {
    db.prepare(`UPDATE enquiries SET ${LOST} WHERE id = 1`).run()
    expect(keeper.folderOf(db, actorFor('staff'), 1, 'open', NOW)).toEqual(expect.any(Number))
    expect(() => keeper.folderOf(db, actorFor('staff'), 1, 'add', NOW)).toThrow(expect.objectContaining({ code: 'conflict', message: expect.stringContaining('Open it again') }))
    const client = addClient(db, { name: 'Harbour Test Ltd' })
    db.prepare("UPDATE enquiries SET status = 'won', lost_reason = NULL, lost_on = NULL, erase_on = NULL, client_id = ?, won_at = ? WHERE id = 1").run(client, NOW.toISOString())
    expect(keeper.folderOf(db, actorFor('partner'), 1, 'read', NOW)).toBeNull()
    expect(() => keeper.folderOf(db, actorFor('partner'), 1, 'add', NOW)).toThrow(/client now/)
  })

  it('is given to each open enquiry that has none, and to no other', () => {
    db.prepare(`UPDATE enquiries SET ${LOST} WHERE id = 2`).run()
    db.prepare("INSERT INTO enquiries (id, name) VALUES (3, 'harbour test ltd')").run()
    keeper.ensureFolders(db, NOW)
    expect([1, 2, 3].map((id) => nameOf(folderIdOf(id)) ?? null)).toEqual(['Harbour Test Ltd', null, 'harbour test ltd (2)'])
    keeper.ensureFolders(db, NOW)
    expect(db.prepare('SELECT count(*) FROM file_folders').pluck().get()).toBe(2)
  })
})

describe('a new enquiry', () => {
  it.each([[true, 'Pier Test Ltd'], [false, null]] as const)('has its folder’s record with it when client folders are on (%s)', async (clientFolders, name) => {
    setFilesSwitches({ enquiries: true, clientFolders })
    const ipc = createTestIpc(db)
    expect(enquiryKeeper()).toBe(clientFolders ? keeper : null)
    ipc.signInAs('staff')
    const { id } = await ipc.ok('enquiries.save', { values: { name: 'Pier Test Ltd' } })
    expect(nameOf(folderIdOf(id)) ?? null).toBe(name)
    // Changing its name leaves the folder's as it is, as a client's.
    await ipc.ok('enquiries.save', { id, values: { name: 'Pier Test (2027) Ltd' } })
    expect(nameOf(folderIdOf(id)) ?? null).toBe(name)
  })
})
