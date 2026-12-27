/**
 * P11.46a: sealing files and unsealing them, through the registry
 * (`files.seal`, `files.unseal`, src/main/ipc/files.ts; 08 §5.5;
 * docs/04_TRD.md §9.19; docs/02_AppFlow.md §13.12).
 *
 * A file is named by its record. Both channels are writes, audited on the
 * client's history, and tell open screens whose list of files changed: the
 * clients of the files that were sealed or unsealed, and nobody when every
 * file stayed as it was. Sealing is for anyone who may see the client;
 * unsealing is for managers and partners. Both are refused, in words that
 * hold no path, while the place is not ready on this PC.
 *
 * The real handlers, a real database, real files in a scratch place and the
 * app's own encryption. Clients, names and content are made up.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { filesChannels } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import { dataPathsFor, setDataPaths, type DataPaths } from '@main/app/paths'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { NO_SUCH_SUB_FOLDER } from '@main/files/place'
import { NONE_TO_SEAL, NONE_TO_UNSEAL, NOT_SEALED, NOT_UNSEALED, TOO_MANY_TO_SEAL, TOO_MANY_TO_UNSEAL } from '@main/files/seal'
import { setFilesSwitches } from '@main/files/switch'
import { bindSession } from '@main/ipc/context'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { setDocumentsKey } from '@main/records/comms/documents'
import { setCommsPlatform } from '@main/records/comms/platform'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'
import { fakePlatform } from '../comms/helpers'

const NOW = new Date('2026-12-27T18:40:15.750Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const BIRCH = 'CL0042 Birch Bakery Ltd'
const CONTENT = 'made-up content of a client’s file'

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
  setDocumentsKey(TEST_DB_KEY)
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
function file(relPath: string, folderName = ALDER): number {
  const onDisk = join(place, folderName, ...relPath.split('/'))
  mkdirSync(dirname(onDisk), { recursive: true })
  writeFileSync(onDisk, CONTENT)
  const added = db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, ?, ?, ?)')
  return Number(added.run(folders[folderName], relPath, relPath.slice(relPath.lastIndexOf('/') + 1), Buffer.byteLength(CONTENT)).lastInsertRowid)
}

/** Signs the window in at the test's own time. */
const as = (role: Role): TestIpc => {
  bindSession(ipc.senderId, createSession(db, actorFor(role).id, NOW))
  return ipc
}
type Sealing = 'files.seal' | 'files.unseal'
const refusal = async (role: Role, channel: Sealing, req: unknown): Promise<{ code: string; message: string; field?: string }> => {
  const answer = await as(role).call(channel, req as never)
  if (answer.ok) throw new Error(`${channel} was not refused.`)
  return answer.error
}
const changes = (): unknown[] => ipc.events.filter((e) => e.event === 'files.changed').map((e) => e.payload)
const audits = (): Array<{ action: string; client_id: number; actor_id: number; summary: string }> =>
  db.prepare("SELECT action, client_id, actor_id, summary FROM audit_log WHERE action LIKE 'files.%' OR action LIKE 'documents.%' ORDER BY id").all() as never
const writtenAt = (id: number): unknown => db.prepare('SELECT updated_at, updated_by FROM client_files WHERE id = ?').get(id)
const stateOf = (id: number): unknown => db.prepare('SELECT state, rel_path FROM client_files WHERE id = ?').get(id)
const names = (...parts: string[]): string[] => readdirSync(join(place, ...parts)).sort()
const stored = (): string[] => db.prepare('SELECT rel_path FROM documents ORDER BY id').pluck().all() as string[]
/** A file of Alder's (or Birch's) sealed by a partner, with what that told the screens forgotten. */
async function sealed(relPath: string, folderName = ALDER, category = 'accounts'): Promise<number> {
  const id = file(relPath, folderName)
  expect((await as('partner').ok('files.seal', { ids: [id], category: category as never })).notSealed).toEqual([])
  ipc.events.length = 0
  ipc.signOut()
  return id
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-seal-channels-')))
  place = join(scratch, 'Client folders')
  pcFolder = join(scratch, 'this-pc')
  paths = dataPathsFor(join(scratch, 'AppData', 'AETERNA CRM'), undefined, { pcFolder })
  for (const dir of [place, pcFolder, paths.root, paths.documents]) mkdirSync(dir, { recursive: true })
  setDataPaths(paths)
})

afterEach(() => {
  setFilesSwitches(null)
  setCommsPlatform(null)
  setDocumentsKey(undefined)
  clearClientChangeListeners()
  clearClientDeleteChecks()
  rmSync(scratch, { recursive: true, force: true })
})

describe('files.seal', () => {
  it('moves files into the encrypted store, on the client’s history, and tells open screens once', async () => {
    practice()
    await connected()
    const accounts = file('Accounts/Accounts 2026.pdf')
    const letter = file('General/Bank letter.pdf')
    const staff = actorFor('staff').id

    const answer = await as('staff').ok('files.seal', { ids: [accounts, letter] })

    const documents = db.prepare('SELECT id, file_name, category FROM documents ORDER BY id').all() as Array<{ id: number; file_name: string; category: string }>
    // With no category named, each is stored under its sub-folder's.
    expect(documents.map((doc) => [doc.file_name, doc.category])).toEqual([
      ['Accounts 2026.pdf', 'accounts'],
      ['Bank letter.pdf', 'general']
    ])
    expect(answer).toEqual({
      sealed: [
        { id: accounts, fileName: 'Accounts 2026.pdf', documentId: documents[0]?.id },
        { id: letter, fileName: 'Bank letter.pdf', documentId: documents[1]?.id }
      ],
      notSealed: []
    })
    expect([names(ALDER, 'Accounts'), names(ALDER, 'General')]).toEqual([[], []])
    expect(readdirSync(join(paths.documents, 'CL0041')).sort()).toEqual(['Accounts 2026.pdf', 'Bank letter.pdf'])
    expect(readFileSync(join(paths.documents, 'CL0041', 'Bank letter.pdf')).includes(Buffer.from('made-up content'))).toBe(false)
    expect(audits()).toEqual([
      { action: 'documents.add', client_id: alder, actor_id: staff, summary: 'Stored the document “Accounts 2026.pdf” for Alder Joinery Ltd' },
      { action: 'files.seal', client_id: alder, actor_id: staff, summary: 'Sealed the file Accounts 2026.pdf into the encrypted store' },
      { action: 'documents.add', client_id: alder, actor_id: staff, summary: 'Stored the document “Bank letter.pdf” for Alder Joinery Ltd' },
      { action: 'files.seal', client_id: alder, actor_id: staff, summary: 'Sealed the file Bank letter.pdf into the encrypted store' }
    ])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
    // Written at the app's own time, by the person.
    expect(writtenAt(accounts)).toEqual({ updated_at: NOW.toISOString(), updated_by: staff })
    // The list then shows both as sealed.
    const listed = (await as('staff').ok('files.list', { clientId: alder })).files.map((f) => [f.id, f.state])
    expect(listed.sort()).toEqual([
      [accounts, 'sealed'],
      [letter, 'sealed']
    ])
    expect(ipc.log.lines.join('\n')).not.toContain(scratch)
  })

  it('stores each under the category named, and tells the screens of the clients whose files were sealed and of no other', async () => {
    practice()
    await connected()
    const passport = file('General/Passport.pdf')
    const theirs = file('General/Licence.pdf', BIRCH)
    const gone = Number(db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, state, missing_since) VALUES (?, 'General/Gone.pdf', 'Gone.pdf', 1, 'missing', ?)").run(folders[BIRCH], NOW.toISOString()).lastInsertRowid)

    const first = await as('partner').ok('files.seal', { ids: [gone], category: 'identity' })
    expect(first).toEqual({ sealed: [], notSealed: [{ id: gone, name: 'Gone.pdf', reason: NOT_SEALED.missing }] })
    // Every file stayed as it was, so nobody's list changed.
    expect(changes()).toEqual([])

    // Birch's file stayed and Alder's was sealed: only Alder's list changed.
    const second = await as('partner').ok('files.seal', { ids: [gone, passport], category: 'identity' })
    expect(second.sealed.map((f) => f.id)).toEqual([passport])
    expect(second.notSealed.map((f) => f.id)).toEqual([gone])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])

    // Files of two clients sealed by one request: one event, naming both.
    const third = await as('partner').ok('files.seal', { ids: [theirs, file('General/Driving licence.pdf')], category: 'identity' })
    expect(third.sealed).toHaveLength(2)
    expect(db.prepare('SELECT DISTINCT category FROM documents').pluck().all()).toEqual(['identity'])
    expect(changes().slice(1)).toEqual([{ clientIds: [alder, birch], at: NOW.toISOString() }])
  })

  it('is refused as a whole, with nothing sealed, for a file that isn’t theirs and for a request it can’t read', async () => {
    practice()
    await connected()
    const ours = file('Accounts/Ours.pdf')
    const theirs = file('Accounts/Theirs.pdf', BIRCH)
    expect((await refusal('staff', 'files.seal', { ids: [ours, theirs] })).code).toBe('forbidden')
    expect((await refusal('partner', 'files.seal', { ids: [ours, 9_999] })).code).toBe('not_found')
    expect(await refusal('partner', 'files.seal', { ids: [] })).toEqual({ code: 'invalid', message: NONE_TO_SEAL, field: 'ids' })
    expect(await refusal('partner', 'files.seal', { ids: Array.from({ length: 201 }, () => ours) })).toEqual({ code: 'invalid', message: TOO_MANY_TO_SEAL, field: 'ids' })
    expect(await refusal('partner', 'files.seal', { ids: [ours], category: 'passport' })).toMatchObject({ code: 'invalid', field: 'category' })
    for (const req of [undefined, null, {}, { ids: 'all' }, { ids: [1n] }]) expect((await refusal('partner', 'files.seal', req)).code).toBe('invalid')
    expect(names(ALDER, 'Accounts')).toEqual(['Ours.pdf'])
    expect(names(BIRCH, 'Accounts')).toEqual(['Theirs.pdf'])
    expect(stored()).toEqual([])
    expect(changes()).toEqual([])
    expect(audits()).toEqual([])
  })

  it('says, in words that hold no path, why the place can’t be used from this PC, and seals nothing', async () => {
    practice()
    await connected()
    const id = file('Accounts/Letter.pdf')
    rmSync(join(place, MARKER_FILE))
    const mismatch = await refusal('staff', 'files.seal', { ids: [id] })
    expect(mismatch).toMatchObject({ code: 'conflict' })
    expect(mismatch.message).toContain('isn’t the practice’s client folders')
    expect(mismatch.message).not.toContain(scratch)
    expect(names(ALDER, 'Accounts')).toEqual(['Letter.pdf'])
    expect(stored()).toEqual([])
    expect(changes()).toEqual([])
  })
})

describe('files.unseal', () => {
  it('puts sealed files back in the sub-folder asked for, on the client’s history, and tells open screens once', async () => {
    practice()
    await connected()
    const accounts = await sealed('Accounts/Accounts 2026.pdf')
    const letter = await sealed('General/Bank letter.pdf', BIRCH)
    const manager = actorFor('manager').id
    const before = audits().length

    const answer = await as('manager').ok('files.unseal', { ids: [accounts, letter], subFolder: 'General' })

    expect(answer).toEqual({
      unsealed: [
        { id: accounts, fileName: 'Accounts 2026.pdf', subFolder: 'General' },
        { id: letter, fileName: 'Bank letter.pdf', subFolder: 'General' }
      ],
      notUnsealed: []
    })
    expect([names(ALDER, 'General'), names(BIRCH, 'General')]).toEqual([['Accounts 2026.pdf'], ['Bank letter.pdf']])
    expect(readFileSync(join(place, ALDER, 'General', 'Accounts 2026.pdf'), 'utf8')).toBe(CONTENT)
    expect(stored()).toEqual([])
    expect([stateOf(accounts), stateOf(letter)]).toEqual([
      { state: 'present', rel_path: 'General/Accounts 2026.pdf' },
      { state: 'present', rel_path: 'General/Bank letter.pdf' }
    ])
    expect(audits().slice(before)).toEqual([
      { action: 'documents.release', client_id: alder, actor_id: manager, summary: 'Took the document “Accounts 2026.pdf” out of the encrypted store for Alder Joinery Ltd' },
      { action: 'files.unseal', client_id: alder, actor_id: manager, summary: 'Unsealed the file Accounts 2026.pdf into General' },
      { action: 'documents.release', client_id: birch, actor_id: manager, summary: 'Took the document “Bank letter.pdf” out of the encrypted store for Birch Bakery Ltd' },
      { action: 'files.unseal', client_id: birch, actor_id: manager, summary: 'Unsealed the file Bank letter.pdf into General' }
    ])
    expect(changes()).toEqual([{ clientIds: [alder, birch], at: NOW.toISOString() }])
    expect(writtenAt(accounts)).toEqual({ updated_at: NOW.toISOString(), updated_by: manager })
    expect(ipc.log.lines.join('\n')).not.toContain(scratch)
  })

  it('is for managers and partners: a member of staff is refused for their own client’s file too', async () => {
    practice()
    await connected()
    const id = await sealed('Accounts/Accounts 2026.pdf')
    expect(await refusal('staff', 'files.unseal', { ids: [id], subFolder: 'General' })).toEqual({ code: 'forbidden', message: 'Only a manager or a partner can unseal a file.' })
    expect(stateOf(id)).toMatchObject({ state: 'sealed' })
    expect(names(ALDER, 'General')).toEqual([])
    expect(changes()).toEqual([])

    expect((await as('partner').ok('files.unseal', { ids: [id], subFolder: 'General' })).unsealed).toHaveLength(1)
  })

  it('leaves an identity document sealed, and tells no screen, until the request confirms it', async () => {
    practice()
    await connected()
    const id = await sealed('General/Passport.pdf', ALDER, 'identity')

    expect(await as('manager').ok('files.unseal', { ids: [id], subFolder: 'General' })).toEqual({ unsealed: [], notUnsealed: [{ id, name: 'Passport.pdf', reason: NOT_UNSEALED.identity }] })
    expect(NOT_UNSEALED.identity).toBe('This is an identity document. Unsealing it puts a plain copy in the client’s folder.')
    expect(stateOf(id)).toMatchObject({ state: 'sealed' })
    expect(changes()).toEqual([])

    // With it, and with a file of Birch's that was never sealed: Alder's list changed, and Birch's did not.
    const theirs = file('General/Their letter.pdf', BIRCH)
    const answer = await as('manager').ok('files.unseal', { ids: [theirs, id], subFolder: 'General', confirmIdentity: true })
    expect(answer).toEqual({ unsealed: [{ id, fileName: 'Passport.pdf', subFolder: 'General' }], notUnsealed: [{ id: theirs, name: 'Their letter.pdf', reason: NOT_UNSEALED.present }] })
    expect(names(ALDER, 'General')).toEqual(['Passport.pdf'])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
  })

  it('is refused as a whole, with every file still sealed, for a request it can’t read and while the place can’t be used', async () => {
    practice()
    await connected()
    const id = await sealed('Accounts/Accounts 2026.pdf')
    expect((await refusal('partner', 'files.unseal', { ids: [id, 9_999], subFolder: 'General' })).code).toBe('not_found')
    expect(await refusal('partner', 'files.unseal', { ids: [], subFolder: 'General' })).toEqual({ code: 'invalid', message: NONE_TO_UNSEAL, field: 'ids' })
    expect(await refusal('partner', 'files.unseal', { ids: Array.from({ length: 201 }, () => id), subFolder: 'General' })).toEqual({ code: 'invalid', message: TOO_MANY_TO_UNSEAL, field: 'ids' })
    expect(await refusal('partner', 'files.unseal', { ids: [id], subFolder: 'No such sub-folder' })).toEqual({ code: 'invalid', message: NO_SUCH_SUB_FOLDER, field: 'subFolder' })
    expect(await refusal('partner', 'files.unseal', { ids: [id], subFolder: 'General', confirmIdentity: 'yes' })).toMatchObject({ code: 'invalid', field: 'confirmIdentity' })
    for (const req of [undefined, null, {}, { ids: 'all', subFolder: 'General' }, { ids: [1n], subFolder: 'General' }, { ids: [id] }, { ids: [id], subFolder: '../General' }]) {
      expect((await refusal('partner', 'files.unseal', req)).code).toBe('invalid')
    }

    rmSync(join(place, MARKER_FILE))
    const mismatch = await refusal('partner', 'files.unseal', { ids: [id], subFolder: 'General' })
    expect(mismatch).toMatchObject({ code: 'conflict' })
    expect(mismatch.message).toContain('isn’t the practice’s client folders')
    expect(mismatch.message).not.toContain(scratch)

    expect(stateOf(id)).toMatchObject({ state: 'sealed' })
    expect(stored()).toEqual(['CL0041/Accounts 2026.pdf'])
    expect(names(ALDER, 'General')).toEqual([])
    expect(changes()).toEqual([])
  })
})

describe('both channels', () => {
  it('are declared as writes with nothing more: audited, and closed while the app is read-only', () => {
    expect([filesChannels['files.seal'], filesChannels['files.unseal']]).toEqual([{ kind: 'write' }, { kind: 'write' }])
  })

  it('are refused while the app is read-only', async () => {
    practice({ readOnly: true })
    await connected()
    const id = file('Accounts/Letter.pdf')
    expect((await refusal('partner', 'files.seal', { ids: [id] })).code).toBe('read_only')
    expect((await refusal('partner', 'files.unseal', { ids: [id], subFolder: 'General' })).code).toBe('read_only')
    expect(names(ALDER, 'Accounts')).toEqual(['Letter.pdf'])
    expect(stored()).toEqual([])
  })

  it('answer unavailable while client folders are switched off, and nothing to anyone signed out', async () => {
    practice({ clientFolders: false })
    for (const [channel, req] of [
      ['files.seal', { ids: [1] }],
      ['files.unseal', { ids: [1], subFolder: 'General' }]
    ] as const) {
      const signedOut = await ipc.call(channel, req as never)
      expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
      expect((await refusal('partner', channel, req)).code).toBe('unavailable')
      ipc.signOut()
    }
  })
})
