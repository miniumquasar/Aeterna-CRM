/**
 * Reaching an enquiry's folder on the disk, and adding files to it
 * (src/main/files/place.ts and add.ts; block 11C). The place is a scratch
 * folder. Everyone here is made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@main/access/audit'
import type { Db } from '@main/db/connection'
import { addEnquiryFiles, SKIPPED, type AddDeps } from '@main/files/add'
import { enquiryFolder, ensureEnquiryFolder } from '@main/files/enquiry-folders'
import { newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { ENQUIRY_IN_THE_WAY, ENQUIRY_NOT_MADE, enquiryFolderOnDisk, NOT_REACHED } from '@main/files/place'
import { actorFor, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-30T09:30:00.000Z')
const LATER = new Date('2026-12-31T09:30:00.000Z')

let scratch = ''
let root = ''
let db: Db
let folderId = 0
let deps: AddDeps

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-enquiry-place-')))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
  mkdirSync(join(scratch, 'data'))
  db = createTestDb().db
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  folderId = ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW).id
  deps = { root, dataRoot: join(scratch, 'data') }
})
afterEach(() => rmSync(scratch, { recursive: true, force: true }))

const dir = (...parts: string[]): string => join(root, 'Enquiries', 'Harbour Test Ltd', ...parts)
/** A file somewhere else on this PC, to add. */
function given(name: string, content = `made-up: ${name}`): string {
  mkdirSync(join(scratch, 'Desktop'), { recursive: true })
  writeFileSync(join(scratch, 'Desktop', name), content)
  return join(scratch, 'Desktop', name)
}
const add = (sources: string[], subFolder?: string) => addEnquiryFiles(db, actorFor('staff'), { folderId, subFolder }, sources, 'app', deps, NOW)
const conflictOf = (message: string): unknown => expect.objectContaining({ code: 'conflict', message })

describe('reaching an enquiry’s folder', () => {
  it('makes it, and Enquiries with it, the first time, and finds it after that', async () => {
    const place = await enquiryFolderOnDisk(db, folderId, deps, NOW)
    expect(place).toMatchObject({ root, dir: dir(), folder: { id: folderId, enquiry: true, madeAt: NOW.toISOString() } })
    expect(readdirSync(dir()).sort()).toEqual(['General', 'Incoming'])
    const stamp = db.prepare('SELECT updated_at FROM file_folders WHERE id = ?').pluck()
    const before = stamp.get(folderId)
    await enquiryFolderOnDisk(db, folderId, deps, LATER)
    expect(stamp.get(folderId)).toBe(before)
  })

  it('makes it again when it has gone, without asking', async () => {
    await enquiryFolderOnDisk(db, folderId, deps, NOW)
    renameSync(dir(), join(root, 'Enquiries', 'Old'))
    db.prepare('UPDATE file_folders SET missing_since = ? WHERE id = ?').run(NOW.toISOString(), folderId)
    await enquiryFolderOnDisk(db, folderId, deps, LATER)
    expect(existsSync(dir('Incoming'))).toBe(true)
    expect(enquiryFolder(db, folderId)).toMatchObject({ madeAt: NOW.toISOString(), missingSince: null })
  })

  it('refuses, in words, a file or a link in the way, a disk that refuses, and a place that has gone', async () => {
    writeFileSync(join(root, 'Enquiries'), 'a file')
    await expect(enquiryFolderOnDisk(db, folderId, deps, NOW)).rejects.toThrow(conflictOf(ENQUIRY_IN_THE_WAY))
    rmSync(join(root, 'Enquiries'))
    const elsewhere = join(scratch, 'Elsewhere')
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, join(root, 'Enquiries'))
    await expect(enquiryFolderOnDisk(db, folderId, deps, NOW)).rejects.toThrow(conflictOf(ENQUIRY_IN_THE_WAY))
    expect(readdirSync(elsewhere)).toEqual([])
    rmSync(join(root, 'Enquiries'))
    const no = (): Promise<never> => Promise.reject(Object.assign(new Error('no'), { code: 'EACCES' }))
    await expect(enquiryFolderOnDisk(db, folderId, { ...deps, steps: { mkdir: no } }, NOW)).rejects.toThrow(conflictOf(ENQUIRY_NOT_MADE))
    renameSync(root, `${root} gone`)
    await expect(enquiryFolderOnDisk(db, folderId, deps, NOW)).rejects.toThrow(conflictOf(NOT_REACHED))
    expect(enquiryFolder(db, folderId)?.madeAt).toBeNull()
  })

  it('makes nothing in a folder that is no longer the practice’s place', async () => {
    for (const name of readdirSync(root)) rmSync(join(root, name))
    await expect(enquiryFolderOnDisk(db, folderId, deps, NOW)).rejects.toThrow(conflictOf(NOT_REACHED))
    expect(readdirSync(root)).toEqual([])
  })

  it('knows only an enquiry’s folder', async () => {
    await expect(enquiryFolderOnDisk(db, 999, deps, NOW)).rejects.toThrow(expect.objectContaining({ code: 'not_found' }))
  })
})

describe('adding files to an enquiry’s folder', () => {
  it('copies each into General, or the sub-folder named, and records it, numbered when the name is taken', async () => {
    expect(await add([given('P60 2026.pdf'), given('Letter.docx')])).toEqual({
      added: [{ id: 1, fileName: 'P60 2026.pdf', subFolder: 'General', sizeBytes: 21 }, { id: 2, fileName: 'Letter.docx', subFolder: 'General', sizeBytes: 20 }],
      skipped: []
    })
    expect((await add([given('P60 2026.pdf', 'another')])).added[0]?.fileName).toBe('P60 2026 (2).pdf')
    expect((await add([given('Scan.pdf')], 'Incoming')).added[0]?.subFolder).toBe('Incoming')
    expect(readFileSync(dir('General', 'P60 2026.pdf'), 'utf8')).toBe('made-up: P60 2026.pdf')
    expect(readdirSync(dir('General')).sort()).toEqual(['Letter.docx', 'P60 2026 (2).pdf', 'P60 2026.pdf'])
    expect(db.prepare('SELECT rel_path FROM client_files WHERE folder_id = ? ORDER BY id').pluck().all(folderId)).toEqual(['General/P60 2026.pdf', 'General/Letter.docx', 'General/P60 2026 (2).pdf', 'Incoming/Scan.pdf'])
  })

  it('skips what a client’s folder would skip, and says why', async () => {
    const already = (await add([given('Letter.docx')])).added
    expect(already).toHaveLength(1)
    mkdirSync(join(scratch, 'Desktop', 'Folder'))
    writeFileSync(join(scratch, 'data', 'aeterna.db'), 'x')
    const found = await add([dir('General', 'Letter.docx'), join(scratch, 'Desktop', 'Folder'), join(scratch, 'data', 'aeterna.db'), join(scratch, 'nothing.pdf')])
    expect(found.added).toEqual([])
    expect(found.skipped.map((s) => s.reason)).toEqual([SKIPPED.alreadyHere, SKIPPED.notAFile, SKIPPED.appData, SKIPPED.notFound])
  })

  it('tells the audit log that a file was added, and not its name', async () => {
    await add([given('Secret passport.pdf')])
    expect(db.prepare("SELECT client_id, summary, after_json FROM audit_log WHERE action = 'files.add'").all()).toEqual([
      { client_id: null, summary: 'Added a file to an enquiry’s folder', after_json: '{"sizeBytes":28,"source":"app"}' }
    ])
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_log').all())).not.toMatch(/Secret|Harbour/)
  })
})
