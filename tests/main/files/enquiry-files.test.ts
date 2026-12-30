/**
 * Listing, opening and showing the files in an enquiry's folder
 * (src/main/files/enquiry-files.ts): who may, what opens and what is only
 * shown, and what is said when a file has gone. What opens a file is a
 * stand-in, and the place is a scratch folder. Everyone here is made up.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@main/db/connection'
import { addEnquiryFiles } from '@main/files/add'
import { setEnquiryKeeper } from '@main/files/enquiry-folders'
import { folderOfEnquiry, listEnquiryFiles, openEnquiryFile, openEnquiryFolder, showEnquiryFile } from '@main/files/enquiry-files'
import { newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import type { OpenDeps } from '@main/files/open'
import { enquiryFolderKeeper } from '@main/intake/folders'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-30T09:30:00.000Z')
const STAFF = actorFor('staff')
const PARTNER = actorFor('partner')

let scratch = ''
let root = ''
let db: Db
let done: string[] = []
let refuses = ''
let deps: OpenDeps

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-enquiry-files-')))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
  db = createTestDb().db
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  db.prepare("INSERT INTO enquiries (id, name, owner_id) VALUES (1, 'Harbour Test Ltd', ?), (2, 'Quay Test LLP', NULL)").run(STAFF.id)
  setEnquiryKeeper(enquiryFolderKeeper)
  done = []
  refuses = ''
  deps = {
    place: () => Promise.resolve({ root }),
    platform: {
      openPath: (path) => Promise.resolve(refuses || (void done.push(`open ${path}`), '')),
      showInFolder: (path) => Promise.resolve(void done.push(`show ${path}`))
    },
    documents: () => { throw new Error('nothing here is sealed') }
  }
})
afterEach(() => {
  setEnquiryKeeper(null)
  rmSync(scratch, { recursive: true, force: true })
})

const dir = (...parts: string[]): string => join(root, 'Enquiries', 'Harbour Test Ltd', ...parts)
async function added(name: string): Promise<number> {
  writeFileSync(join(scratch, name), `made-up: ${name}`)
  const folderId = folderOfEnquiry(db, STAFF, { enquiryId: 1 }, 'add', NOW)
  return (await addEnquiryFiles(db, STAFF, { folderId }, [join(scratch, name)], 'app', { root, dataRoot: join(scratch, 'data') }, NOW)).added[0]?.id ?? 0
}

describe('listing an enquiry’s files', () => {
  it('gives each with what a screen shows of it, by folder and then by name as a person reads it', async () => {
    const ids = [await added('Box 10.pdf'), await added('box 2.pdf'), await added('Page.html')]
    db.prepare("UPDATE client_files SET state = 'missing', missing_since = ? WHERE id = ?").run(NOW.toISOString(), ids[2])
    const listed = listEnquiryFiles(db, STAFF, { enquiryId: 1 }, 'ready', NOW)
    expect(listed).toMatchObject({ location: 'ready', folderName: 'Harbour Test Ltd' })
    expect(listed.files.map((f) => [f.fileName, f.state])).toEqual([['box 2.pdf', 'present'], ['Box 10.pdf', 'present'], ['Page.html', 'missing']])
    expect(listed.files[1]).toEqual({
      id: ids[0], fileName: 'Box 10.pdf', extension: 'pdf', subFolder: 'General', folder: 'General', sizeBytes: 19, modifiedAt: expect.any(String), state: 'present', missingSince: null, source: 'app',
      addedBy: { id: STAFF.id, name: STAFF.name }, addedAt: NOW.toISOString(), opensDirectly: true
    })
  })

  it('lists them whether or not the place can be reached, and none once the enquiry is a client', async () => {
    await added('Letter.docx')
    expect(listEnquiryFiles(db, STAFF, { enquiryId: 1 }, 'unreachable', NOW)).toMatchObject({ location: 'unreachable', files: [{ fileName: 'Letter.docx' }] })
    db.prepare("UPDATE enquiries SET status = 'won', client_id = ?, won_at = ? WHERE id = 1").run(addClient(db, { name: 'Harbour Test Ltd' }), NOW.toISOString())
    expect(listEnquiryFiles(db, STAFF, { enquiryId: 1 }, 'ready', NOW)).toEqual({ location: 'ready', folderName: null, files: [] })
    expect(() => listEnquiryFiles(db, STAFF, { enquiryId: 2 }, 'ready', NOW)).toThrow(expect.objectContaining({ code: 'forbidden' }))
  })
})

describe('opening an enquiry’s files', () => {
  it('opens a document in its own program, and shows a type the app doesn’t open in its folder', async () => {
    const pdf = await added('P60 2026.pdf')
    const page = await added('Page.html')
    expect(await openEnquiryFile(db, STAFF, { id: pdf }, deps, NOW)).toEqual({ shownInFolder: false })
    expect(await openEnquiryFile(db, PARTNER, { id: page }, deps, NOW)).toEqual({ shownInFolder: true })
    await showEnquiryFile(db, STAFF, { id: pdf }, deps, NOW)
    expect(done).toEqual([`open ${dir('General', 'P60 2026.pdf')}`, `show ${dir('General', 'Page.html')}`, `show ${dir('General', 'P60 2026.pdf')}`])
  })

  it('opens the folder, made first when it isn’t there', async () => {
    await openEnquiryFolder(db, STAFF, { enquiryId: 1 }, deps, NOW)
    expect(done).toEqual([`open ${dir()}`])
    expect(existsSync(dir('Incoming'))).toBe(true)
    refuses = `could not open ${dir()}`
    await expect(openEnquiryFolder(db, STAFF, { enquiryId: 1 }, deps, NOW)).rejects.toThrow(expect.objectContaining({ code: 'unavailable', message: expect.not.stringContaining('Harbour') }))
  })

  it('says a file has gone, or that something else has its place, and opens nothing through a link', async () => {
    const id = await added('Letter.docx')
    rmSync(dir('General', 'Letter.docx'))
    await expect(openEnquiryFile(db, STAFF, { id }, deps, NOW)).rejects.toThrow(expect.objectContaining({ code: 'not_found', message: expect.stringContaining('missing from the enquiry’s folder') }))
    symlinkSync(join(scratch, 'Letter.docx'), dir('General', 'Letter.docx'))
    await expect(showEnquiryFile(db, STAFF, { id }, deps, NOW)).rejects.toThrow(expect.objectContaining({ code: 'conflict' }))
    expect(done).toEqual([])
  })
})

describe('who may', () => {
  it('is whoever may work on the enquiry', async () => {
    const id = await added('Letter.docx')
    db.prepare('UPDATE enquiries SET owner_id = NULL WHERE id = 1').run()
    for (const attempt of [openEnquiryFile(db, STAFF, { id }, deps, NOW), showEnquiryFile(db, STAFF, { id }, deps, NOW), openEnquiryFolder(db, STAFF, { enquiryId: 1 }, deps, NOW)]) {
      await expect(attempt).rejects.toThrow(expect.objectContaining({ code: 'forbidden' }))
    }
    expect(await openEnquiryFile(db, PARTNER, { id }, deps, NOW)).toEqual({ shownInFolder: false })
  })

  it('is nobody while the intake domain has not said whose the folders are', async () => {
    const id = await added('Letter.docx')
    setEnquiryKeeper(null)
    await expect(openEnquiryFile(db, PARTNER, { id }, deps, NOW)).rejects.toThrow(expect.objectContaining({ code: 'unavailable' }))
    expect(() => folderOfEnquiry(db, PARTNER, { enquiryId: 1 }, 'open', NOW)).toThrow(expect.objectContaining({ code: 'unavailable' }))
  })

  it('never reaches a client’s file by this way, and sends one whose enquiry is a client to the client’s record', async () => {
    const client = addClient(db, { name: 'Alder & Finch Ltd' })
    const folder = db.prepare("INSERT INTO file_folders (kind, client_id, folder_name) VALUES ('client', ?, 'CL0041 Alder & Finch Ltd')").run(client).lastInsertRowid
    const file = Number(db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, 'VAT/Q3.pdf', 'Q3.pdf', 1)").run(folder).lastInsertRowid)
    await expect(openEnquiryFile(db, PARTNER, { id: file }, deps, NOW)).rejects.toThrow('That file’s record no longer exists.')
    db.prepare("UPDATE enquiries SET status = 'won', client_id = ?, won_at = ? WHERE id = 1").run(client, NOW.toISOString())
    await expect(openEnquiryFolder(db, PARTNER, { enquiryId: 1 }, deps, NOW)).rejects.toThrow(expect.objectContaining({ code: 'conflict', message: expect.stringContaining('client’s record') }))
  })
})
