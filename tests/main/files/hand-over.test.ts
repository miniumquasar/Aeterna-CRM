/**
 * What becomes of an enquiry's folder (src/main/files/hand-over.ts): it is
 * moved to where the client's folder is kept and its record becomes the
 * client's, or nothing at all is changed; or it is erased, and nothing but an
 * enquiry's folder can be. The place is a scratch folder. Everyone is made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@main/access/audit'
import type { Db } from '@main/db/connection'
import { ensureEnquiryFolder, passEnquiryFolders } from '@main/files/enquiry-folders'
import { ensureFolderRow, folderOfClient } from '@main/files/folders'
import { eraseFolder, FOLDER_IN_USE, FOLDER_NOT_THERE, handOver, takeOver } from '@main/files/hand-over'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { NOT_REACHED } from '@main/files/place'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-30T09:30:00.000Z')
const CLIENT = { code: 'CL0101', name: 'Harbour Test Ltd' }
const PARTNER = actorFor('partner')

let scratch = ''
let root = ''
let db: Db
let folderId = 0
beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-hand-over-')))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
  db = createTestDb().db
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  folderId = ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW).id
})
afterEach(() => rmSync(scratch, { recursive: true, force: true }))

const at = (...parts: string[]): string => join(root, 'Enquiries', 'Harbour Test Ltd', ...parts)
/** The folder made, with a file in it on the disk and in the index. */
async function made(): Promise<number> {
  await passEnquiryFolders(db, root, NOW)
  writeFileSync(at('Incoming', 'P60 2026.pdf'), 'made up')
  return Number(db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, 'Incoming/P60 2026.pdf', 'P60 2026.pdf', 7)").run(folderId).lastInsertRowid)
}
const conflictOf = (message: string): unknown => expect.objectContaining({ code: 'conflict', message })
const refuses = (code: string) => (): Promise<never> => Promise.reject(Object.assign(new Error('no'), { code }))

describe('handing an enquiry’s folder to its client', () => {
  it('moves it to the top of the place under the client’s name, and the record of every file with it', async () => {
    const file = await made()
    const sent = Number(db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, source, added_by) VALUES (?, 'Incoming/Letter.pdf', 'Letter.pdf', 7, 'email', ?)").run(folderId, PARTNER.id).lastInsertRowid)
    const moved = await handOver(db, folderId, CLIENT, { root })
    expect(moved.folderName).toBe('CL0101 Harbour Test Ltd')
    expect(readFileSync(join(root, moved.folderName, 'Incoming', 'P60 2026.pdf'), 'utf8')).toBe('made up')
    expect(readdirSync(join(root, 'Enquiries'))).toEqual([])

    const clientId = addClient(db, { code: 'CL0101', name: 'Harbour Test Ltd' })
    ensureFolderRow(db, clientId, PARTNER, NOW)
    db.transaction(() => takeOver(db, folderId, clientId, moved.folderName, PARTNER, NOW))()
    expect(folderOfClient(db, clientId)).toMatchObject({ id: folderId, clientId, folderName: 'CL0101 Harbour Test Ltd', madeAt: NOW.toISOString(), missingSince: null })
    expect(db.prepare('SELECT count(*) FROM file_folders').pluck().get()).toBe(1)
    expect(db.prepare('SELECT folder_id, rel_path FROM client_files WHERE id = ?').get(file)).toEqual({ folder_id: folderId, rel_path: 'Incoming/P60 2026.pdf' })
    // Tags come with the client: what an email brought takes the one that says so, and the rest take none.
    expect(db.prepare('SELECT l.file_id, t.name, l.created_by FROM client_file_tags l JOIN file_tags t ON t.id = l.tag_id').all()).toEqual([{ file_id: sent, name: 'Email', created_by: PARTNER.id }])
    expect(db.prepare("SELECT client_id, summary FROM audit_log WHERE action = 'files.folder.handOver'").get()).toEqual({ client_id: clientId, summary: 'Took the enquiry’s folder as the client’s, CL0101 Harbour Test Ltd' })
  })

  it('can be undone, when what follows is refused', async () => {
    await made()
    const moved = await handOver(db, folderId, CLIENT, { root })
    await moved.undo()
    expect(existsSync(at('Incoming', 'P60 2026.pdf'))).toBe(true)
    expect(readdirSync(root).sort()).toEqual([MARKER_FILE, 'Enquiries'].sort())
  })

  it('takes a name that nothing has: no client’s record, and nothing in the place', async () => {
    await made()
    const other = addClient(db, { code: 'CL0100', name: 'Other' })
    db.prepare("INSERT INTO file_folders (kind, client_id, folder_name) VALUES ('client', ?, 'cl0101 harbour test ltd')").run(other)
    writeFileSync(join(root, 'CL0101 Harbour Test Ltd (2)'), 'a file')
    expect((await handOver(db, folderId, CLIENT, { root })).folderName).toBe('CL0101 Harbour Test Ltd (3)')
  })

  it('settles only the name of one that was never made, whether or not the place can be reached', async () => {
    for (const deps of [null, { root }]) expect((await handOver(db, folderId, CLIENT, deps)).folderName).toBe('CL0101 Harbour Test Ltd')
    expect(readdirSync(root)).toEqual([MARKER_FILE])
  })

  it('is refused whole, in words, when a file is open, the folder has gone, or the place can’t be reached', async () => {
    await made()
    for (const code of ['EPERM', 'EBUSY']) await expect(handOver(db, folderId, CLIENT, { root, rename: refuses(code) })).rejects.toThrow(conflictOf(FOLDER_IN_USE))
    await expect(handOver(db, folderId, CLIENT, { root, rename: refuses('EIO') })).rejects.toThrow(conflictOf(NOT_REACHED))
    await expect(handOver(db, folderId, CLIENT, null)).rejects.toThrow(conflictOf(NOT_REACHED))
    expect(existsSync(at('Incoming', 'P60 2026.pdf'))).toBe(true)
    renameSync(at(), join(root, 'Enquiries', 'Elsewhere'))
    await expect(handOver(db, folderId, CLIENT, { root })).rejects.toThrow(conflictOf(FOLDER_NOT_THERE))
    symlinkSync(join(root, 'Enquiries', 'Elsewhere'), at())
    await expect(handOver(db, folderId, CLIENT, { root })).rejects.toThrow(conflictOf(FOLDER_NOT_THERE))
    await expect(handOver(db, folderId, CLIENT, { root: join(scratch, 'nowhere') })).rejects.toThrow(conflictOf(NOT_REACHED))
    expect(db.prepare('SELECT kind, client_id FROM file_folders WHERE id = ?').get(folderId)).toEqual({ kind: 'enquiry', client_id: null })
  })

  it('takes over from a client’s own folder only while that has never been made', async () => {
    await made()
    const clientId = addClient(db, { code: 'CL0101', name: 'Harbour Test Ltd' })
    const own = ensureFolderRow(db, clientId, PARTNER, NOW)
    db.prepare('UPDATE file_folders SET made_at = ? WHERE id = ?').run(NOW.toISOString(), own.id)
    expect(() => db.transaction(() => takeOver(db, folderId, clientId, 'CL0101 Harbour Test Ltd (2)', PARTNER, NOW))()).toThrow(/UNIQUE constraint failed/)
  })
})

describe('erasing an enquiry’s folder', () => {
  const left = (): unknown[] => [db.prepare('SELECT count(*) FROM file_folders').pluck().get(), db.prepare('SELECT count(*) FROM client_files').pluck().get()]

  it('removes it from the disk with everything in it, and then its records', async () => {
    await made()
    mkdirSync(join(root, 'CL0041 Alder'))
    expect(await eraseFolder(db, folderId, { root })).toEqual({ erased: true, files: 1 })
    expect(readdirSync(join(root, 'Enquiries'))).toEqual([])
    expect(existsSync(join(root, 'CL0041 Alder'))).toBe(true)
    expect(left()).toEqual([0, 0])
  })

  it('removes a link in it, and never what it leads to', async () => {
    await made()
    const elsewhere = join(scratch, 'Elsewhere')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'Keep.pdf'), 'keep')
    symlinkSync(elsewhere, at('Linked'))
    symlinkSync(join(elsewhere, 'Keep.pdf'), at('Linked.pdf'))
    await eraseFolder(db, folderId, { root })
    expect(existsSync(at())).toBe(false)
    expect(readFileSync(join(elsewhere, 'Keep.pdf'), 'utf8')).toBe('keep')
  })

  it('leaves the disk and the records as they were when something is open, or the place is not the practice’s', async () => {
    await made()
    expect(await eraseFolder(db, folderId, { root, remove: refuses('EBUSY') })).toEqual({ erased: false, reason: 'in_use' })
    expect(await eraseFolder(db, folderId, null)).toEqual({ erased: false, reason: 'not_reached' })
    expect(await eraseFolder(db, folderId, { root: join(scratch, 'nowhere') })).toEqual({ erased: false, reason: 'not_reached' })
    rmSync(join(root, MARKER_FILE))
    expect(await eraseFolder(db, folderId, { root })).toEqual({ erased: false, reason: 'not_reached' })
    await writeMarker(root, newLocationId())
    expect(await eraseFolder(db, folderId, { root })).toEqual({ erased: false, reason: 'not_reached' })
    expect(existsSync(at('Incoming', 'P60 2026.pdf'))).toBe(true)
    expect(left()).toEqual([1, 1])
  })

  it('never goes through a link in the place of Enquiries, or removes what a link in the folder’s own place leads to', async () => {
    await made()
    const real = join(scratch, 'Real')
    renameSync(join(root, 'Enquiries'), real)
    symlinkSync(real, join(root, 'Enquiries'))
    expect(await eraseFolder(db, folderId, { root })).toEqual({ erased: false, reason: 'not_reached' })
    expect(existsSync(join(real, 'Harbour Test Ltd', 'Incoming', 'P60 2026.pdf'))).toBe(true)
  })

  it('erases the records alone of one that was never made, or is gone from the disk', async () => {
    expect(await eraseFolder(db, folderId, null)).toEqual({ erased: true, files: 0 })
    folderId = ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW).id
    await made()
    rmSync(join(root, 'Enquiries'), { recursive: true })
    expect(await eraseFolder(db, folderId, { root })).toEqual({ erased: true, files: 1 })
    expect(left()).toEqual([0, 0])
  })

  it('knows no client’s folder: asked for one, it erases nothing', async () => {
    const clientId = addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
    const folder = ensureFolderRow(db, clientId, PARTNER, NOW)
    db.prepare('UPDATE file_folders SET made_at = ? WHERE id = ?').run(NOW.toISOString(), folder.id)
    mkdirSync(join(root, folder.folderName))
    writeFileSync(join(root, folder.folderName, 'Accounts.pdf'), 'keep')
    db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, 'Accounts.pdf', 'Accounts.pdf', 4)").run(folder.id)
    expect(await eraseFolder(db, folder.id, { root })).toEqual({ erased: true, files: 0 })
    expect(existsSync(join(root, folder.folderName, 'Accounts.pdf'))).toBe(true)
    expect(folderOfClient(db, clientId)?.id).toBe(folder.id)
    expect(db.prepare('SELECT count(*) FROM client_files WHERE folder_id = ?').pluck().get(folder.id)).toBe(1)
  })
})
