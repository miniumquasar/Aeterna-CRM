/**
 * P11.41a: renaming a client's file, keeping a note on it and moving files,
 * through the registry (`files.update`, `files.move`,
 * src/main/ipc/files.ts; 08 §5.4; docs/04_TRD.md §9.19).
 *
 * A file is named by its record. Both channels are writes, audited on the
 * client's history, and tell open screens whose files changed: for a move to
 * another client, both clients. A note alone needs no place; a rename and a
 * move are refused, in words that hold no path, while the place is not
 * ready on this PC.
 *
 * The real handlers, a real database and real files in a scratch place.
 * Clients, names and content are made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Role } from '@shared/domain/roles'
import { dataPathsFor, setDataPaths, type DataPaths } from '@main/app/paths'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { NAME_REFUSED, NONE_TO_MOVE, NOT_MOVED, TOO_MANY_TO_MOVE, takenWords } from '@main/files/change'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { NO_SUCH_SUB_FOLDER } from '@main/files/place'
import { setFilesSwitches } from '@main/files/switch'
import { bindSession } from '@main/ipc/context'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { setCommsPlatform } from '@main/records/comms/platform'
import { actorFor, addClient, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'
import { fakePlatform } from '../comms/helpers'

const NOW = new Date('2026-12-27T10:15:30.250Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const BIRCH = 'CL0042 Birch Bakery Ltd'

let scratch = ''
let place = ''
let pcFolder = ''
let paths: DataPaths
let db: Db
let ipc: TestIpc
let alder = 0
let birch = 0
let folders: Record<string, number> = {}

/** The handlers on a fresh practice: Alder is the member of staff's, Birch the partner's. Each has its folder's record, made. */
function practice(options: { clientFolders?: boolean; readOnly?: boolean } = {}): void {
  setFilesSwitches({ clientFolders: options.clientFolders ?? true })
  db = createTestDb().db
  ipc = createTestIpc(db, { now: () => NOW, readOnly: options.readOnly })
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: actorFor('staff').id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: actorFor('partner').id })
  const folder = db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)')
  folders = { [ALDER]: Number(folder.run(alder, ALDER, NOW.toISOString()).lastInsertRowid), [BIRCH]: Number(folder.run(birch, BIRCH, NOW.toISOString()).lastInsertRowid) }
  fakePlatform()
}

/** The place chosen and this PC connected to it, with both clients' folders in it. */
async function connected(): Promise<void> {
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(place, id)
  writePcPath(pcFolder, id, place, NOW)
  for (const name of [ALDER, BIRCH]) mkdirSync(join(place, name, 'General'), { recursive: true })
}

/** A file in a client's folder, on the disk and in the index. */
function file(relPath: string, folderName = ALDER, content = 'made-up content'): number {
  const onDisk = join(place, folderName, ...relPath.split('/'))
  mkdirSync(dirname(onDisk), { recursive: true })
  writeFileSync(onDisk, content)
  return Number(db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, ?, ?, ?)').run(folders[folderName], relPath, relPath.slice(relPath.lastIndexOf('/') + 1), content.length).lastInsertRowid)
}
/** A record with no file behind it: nothing on the disk is needed for a note. */
const recordOnly = (relPath: string): number => Number(db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, ?, ?, 1)').run(folders[ALDER], relPath, relPath.slice(relPath.lastIndexOf('/') + 1)).lastInsertRowid)

/** Signs the window in at the test's own time. */
const as = (role: Role): TestIpc => {
  bindSession(ipc.senderId, createSession(db, actorFor(role).id, NOW))
  return ipc
}
type Changing = 'files.update' | 'files.move'
const refusal = async (role: Role, channel: Changing, req: unknown): Promise<{ code: string; message: string; field?: string }> => {
  const answer = await as(role).call(channel, req as never)
  if (answer.ok) throw new Error(`${channel} was not refused.`)
  return answer.error
}
const changes = (): unknown[] => ipc.events.filter((e) => e.event === 'files.changed').map((e) => e.payload)
const audits = (): Array<{ action: string; client_id: number; actor_id: number; summary: string }> =>
  db.prepare("SELECT action, client_id, actor_id, summary FROM audit_log WHERE action LIKE 'files.%' OR action LIKE 'documents.%' ORDER BY id").all() as never
const placeOf = (id: number): unknown => db.prepare('SELECT folder_id, rel_path FROM client_files WHERE id = ?').get(id)
const writtenAt = (id: number): unknown => db.prepare('SELECT updated_at, updated_by FROM client_files WHERE id = ?').get(id)
const names = (...parts: string[]): string[] => readdirSync(join(place, ...parts)).sort()

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-change-channels-')))
  place = join(scratch, 'Client folders')
  pcFolder = join(scratch, 'this-pc')
  paths = dataPathsFor(join(scratch, 'AppData', 'AETERNA CRM'), undefined, { pcFolder })
  for (const dir of [place, pcFolder, paths.root, paths.documents]) mkdirSync(dir, { recursive: true })
  setDataPaths(paths)
})

afterEach(() => {
  setFilesSwitches(null)
  setCommsPlatform(null)
  clearClientChangeListeners()
  clearClientDeleteChecks()
  rmSync(scratch, { recursive: true, force: true })
})

describe('files.update', () => {
  it('renames a file where it is and keeps a note on it, on the client’s history, and tells open screens', async () => {
    practice()
    await connected()
    const id = file('General/Scan 0001.pdf')

    expect(await as('staff').ok('files.update', { id, values: { fileName: 'Engagement letter', note: 'Signed by both directors' } })).toEqual({ id, fileName: 'Engagement letter.pdf', note: 'Signed by both directors' })

    expect(names(ALDER, 'General')).toEqual(['Engagement letter.pdf'])
    expect(placeOf(id)).toEqual({ folder_id: folders[ALDER], rel_path: 'General/Engagement letter.pdf' })
    // Written at the app's own time, by the person.
    expect(writtenAt(id)).toEqual({ updated_at: NOW.toISOString(), updated_by: actorFor('staff').id })
    expect(audits()).toEqual([{ action: 'files.update', client_id: alder, actor_id: actorFor('staff').id, summary: 'Renamed the file Scan 0001.pdf to Engagement letter.pdf and changed its note' }])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
    // The list then shows the file as the answer said.
    const listed = (await as('staff').ok('files.list', { clientId: alder })).files.map((f) => [f.id, f.fileName, f.note])
    expect(listed).toEqual([[id, 'Engagement letter.pdf', 'Signed by both directors']])
    expect(ipc.log.lines.join('\n')).not.toContain(scratch)
  })

  it('keeps a note with no place chosen, since a note asks nothing of the disk; a new name is refused in words that hold no path', async () => {
    practice()
    const id = recordOnly('General/Letter.pdf')
    expect(await as('staff').ok('files.update', { id, values: { note: 'Ask for a signed copy' } })).toEqual({ id, fileName: 'Letter.pdf', note: 'Ask for a signed copy' })
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])

    const unset = await refusal('staff', 'files.update', { id, values: { fileName: 'Signed letter' } })
    expect(unset.message).toContain('have no place yet')
    await connected()
    writeFileSync(join(place, ALDER, 'General', 'Letter.pdf'), 'made-up content')
    rmSync(join(place, MARKER_FILE))
    const mismatch = await refusal('staff', 'files.update', { id, values: { fileName: 'Signed letter' } })
    expect(mismatch.message).toContain('isn’t the practice’s client folders')
    for (const refused of [unset, mismatch]) {
      expect(refused.code).toBe('conflict')
      expect(refused.message).not.toContain(scratch)
      expect(refused.message).not.toMatch(/[\\/]/)
    }
    expect(names(ALDER, 'General')).toEqual(['Letter.pdf'])
    expect(changes()).toHaveLength(1)
  })

  it('refuses beside the name’s field a name that can’t be used and one that is taken, and sends nothing', async () => {
    practice()
    await connected()
    const id = file('General/Scan 0001.pdf')
    file('General/Letter.pdf')
    expect(await refusal('staff', 'files.update', { id, values: { fileName: 'Which year?' } })).toEqual({ code: 'invalid', message: NAME_REFUSED.notSafe, field: 'fileName' })
    expect(await refusal('staff', 'files.update', { id, values: { fileName: 'LETTER' } })).toEqual({ code: 'conflict', message: takenWords('LETTER.pdf'), field: 'fileName' })
    expect(await refusal('staff', 'files.update', { id, values: { note: 'n'.repeat(2_001) } })).toMatchObject({ code: 'invalid', field: 'note' })
    expect(names(ALDER, 'General')).toEqual(['Letter.pdf', 'Scan 0001.pdf'])
    expect(changes()).toEqual([])
    expect(audits()).toEqual([])
  })

  it('refuses a file of a client that isn’t theirs, a record that doesn’t exist and a request that names none', async () => {
    practice()
    await connected()
    const theirs = file('General/Theirs.pdf', BIRCH)
    expect((await refusal('staff', 'files.update', { id: theirs, values: { note: 'Mine now' } })).code).toBe('forbidden')
    expect((await refusal('partner', 'files.update', { id: 9_999, values: { note: 'None' } })).code).toBe('not_found')
    for (const req of [undefined, null, {}, { id: 'one' }, { id: 1n }, { id: [theirs] }, { values: { note: 'None' } }]) expect((await refusal('partner', 'files.update', req)).code).toBe('invalid')
    expect(changes()).toEqual([])
    expect(db.prepare('SELECT note FROM client_files WHERE id = ?').pluck().get(theirs)).toBeNull()
  })

  it('renames a sealed file through the documents store, with no place chosen', async () => {
    practice()
    const stored = join(paths.documents, 'CL0041', 'Passport.pdf')
    mkdirSync(dirname(stored))
    writeFileSync(stored, 'made-up passport')
    const added = db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (?, 'Passport.pdf', 'CL0041/Passport.pdf', 'identity', 16, ?)")
    const document = Number(added.run(alder, actorFor('partner').id).lastInsertRowid)
    recordOnly('General/Another file.pdf')
    const sealed = db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, state, document_id) VALUES (?, 'Passport.pdf', 'Passport.pdf', 16, 'sealed', ?)")
    const id = Number(sealed.run(folders[ALDER], document).lastInsertRowid)

    expect(await as('staff').ok('files.update', { id, values: { fileName: 'Director passport' } })).toEqual({ id, fileName: 'Director passport.pdf', note: null })
    expect(existsSync(join(paths.documents, 'CL0041', 'Director passport.pdf'))).toBe(true)
    expect(audits().map((entry) => entry.action)).toEqual(['documents.update'])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
  })
})

describe('files.move', () => {
  it('moves files into a sub-folder of the client’s folder, and tells open screens once', async () => {
    practice()
    await connected()
    const first = file('Accounts/First.pdf')
    const second = file('Accounts/Second.pdf')
    file('General/Second.pdf', ALDER, 'the one already there')

    expect(await as('staff').ok('files.move', { ids: [first, second], subFolder: 'General' })).toEqual({
      moved: [
        { id: first, fileName: 'First.pdf', subFolder: 'General', clientId: alder },
        { id: second, fileName: 'Second (2).pdf', subFolder: 'General', clientId: alder }
      ],
      notMoved: []
    })
    expect(names(ALDER, 'General')).toEqual(['First.pdf', 'Second (2).pdf', 'Second.pdf'])
    expect(writtenAt(first)).toEqual({ updated_at: NOW.toISOString(), updated_by: actorFor('staff').id })
    expect(audits().map((entry) => [entry.action, entry.client_id, entry.actor_id])).toEqual([
      ['files.move', alder, actorFor('staff').id],
      ['files.move', alder, actorFor('staff').id]
    ])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
    expect(ipc.log.lines.join('\n')).not.toContain(scratch)
  })

  it('moves a file to another client’s folder, on both histories, and tells open screens of both clients', async () => {
    practice()
    await connected()
    expect(alder).toBeLessThan(birch)
    // From the client with the later id to the one with the earlier: the event still names them in order.
    const id = file('General/Misfiled statement.pdf', BIRCH)

    expect(await as('partner').ok('files.move', { ids: [id], subFolder: 'General', clientId: alder })).toEqual({ moved: [{ id, fileName: 'Misfiled statement.pdf', subFolder: 'General', clientId: alder }], notMoved: [] })
    expect(names(BIRCH, 'General')).toEqual([])
    expect(names(ALDER, 'General')).toEqual(['Misfiled statement.pdf'])
    expect(placeOf(id)).toEqual({ folder_id: folders[ALDER], rel_path: 'General/Misfiled statement.pdf' })
    expect(audits().map((entry) => [entry.action, entry.client_id])).toEqual([
      ['files.move', birch],
      ['files.move', alder]
    ])
    expect(changes()).toEqual([{ clientIds: [alder, birch], at: NOW.toISOString() }])
  })

  it('sends nothing when no file moved, and says why each stayed', async () => {
    practice()
    await connected()
    const here = file('General/Already here.pdf')
    const gone = recordOnly('Accounts/Deleted.pdf')
    const answer = await as('staff').ok('files.move', { ids: [here, gone], subFolder: 'General' })
    expect(answer.moved).toEqual([])
    expect(answer.notMoved.map((stayed) => [stayed.id, stayed.reason])).toEqual([
      [here, NOT_MOVED.alreadyThere],
      [gone, 'Deleted.pdf is missing from the client’s folder. It may have been moved or deleted outside the app.']
    ])
    expect(changes()).toEqual([])
    expect(audits()).toEqual([])
  })

  it('is refused as a whole, with nothing moved, for a client or a file that isn’t theirs, and for a request it can’t read', async () => {
    practice()
    await connected()
    const ours = file('Accounts/Ours.pdf')
    const theirs = file('Accounts/Theirs.pdf', BIRCH)
    expect((await refusal('staff', 'files.move', { ids: [ours], subFolder: 'General', clientId: birch })).code).toBe('forbidden')
    expect((await refusal('staff', 'files.move', { ids: [ours, theirs], subFolder: 'General' })).code).toBe('forbidden')
    expect((await refusal('partner', 'files.move', { ids: [ours, 9_999], subFolder: 'General' })).code).toBe('not_found')
    expect(await refusal('partner', 'files.move', { ids: [], subFolder: 'General' })).toEqual({ code: 'invalid', message: NONE_TO_MOVE, field: 'ids' })
    expect(await refusal('partner', 'files.move', { ids: Array.from({ length: 501 }, () => ours), subFolder: 'General' })).toEqual({ code: 'invalid', message: TOO_MANY_TO_MOVE, field: 'ids' })
    expect(await refusal('partner', 'files.move', { ids: [ours], subFolder: 'No such sub-folder' })).toEqual({ code: 'invalid', message: NO_SUCH_SUB_FOLDER, field: 'subFolder' })
    for (const req of [undefined, null, {}, { ids: 'all', subFolder: 'General' }, { ids: [1n], subFolder: 'General' }, { ids: [ours] }]) expect((await refusal('partner', 'files.move', req)).code).toBe('invalid')
    expect(names(ALDER, 'Accounts')).toEqual(['Ours.pdf'])
    expect(names(BIRCH, 'Accounts')).toEqual(['Theirs.pdf'])
    expect(changes()).toEqual([])
    expect(audits()).toEqual([])
  })

  it('says, in words that hold no path, why the place can’t be used from this PC, and moves nothing', async () => {
    practice()
    await connected()
    const id = file('Accounts/Letter.pdf')
    rmSync(join(place, MARKER_FILE))
    const mismatch = await refusal('staff', 'files.move', { ids: [id], subFolder: 'General' })
    expect(mismatch).toMatchObject({ code: 'conflict' })
    expect(mismatch.message).toContain('isn’t the practice’s client folders')
    expect(mismatch.message).not.toContain(scratch)
    expect(names(ALDER, 'Accounts')).toEqual(['Letter.pdf'])
    expect(changes()).toEqual([])
  })
})

describe('both channels', () => {
  it('are refused while the app is read-only', async () => {
    practice({ readOnly: true })
    await connected()
    const id = file('Accounts/Letter.pdf')
    expect((await refusal('partner', 'files.update', { id, values: { note: 'No' } })).code).toBe('read_only')
    expect((await refusal('partner', 'files.move', { ids: [id], subFolder: 'General' })).code).toBe('read_only')
    expect(names(ALDER, 'Accounts')).toEqual(['Letter.pdf'])
  })

  it('answer unavailable while client folders are switched off, and nothing to anyone signed out', async () => {
    practice({ clientFolders: false })
    for (const [channel, req] of [
      ['files.update', { id: 1, values: { note: 'No' } }],
      ['files.move', { ids: [1], subFolder: 'General' }]
    ] as const) {
      const signedOut = await ipc.call(channel, req as never)
      expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
      expect((await refusal('partner', channel, req)).code).toBe('unavailable')
      ipc.signOut()
    }
  })
})
