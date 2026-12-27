/**
 * P11.38b: opening a client's file, showing it, opening the client's folder
 * and making it, through the registry (`files.open`, `files.show`,
 * `files.openFolder`, `files.makeFolder`, src/main/ipc/files.ts; 08 §5.1,
 * §5.4; docs/04_TRD.md §9.19).
 *
 * A file is named by its record and a folder by its client. The three that
 * open are reads, served while the app is read-only; making a folder is a
 * write, audited on the client's history. Each is refused in words that
 * hold no path while the place is not ready on this PC.
 *
 * The real handlers, a real database and real files in a scratch place;
 * what opens a file is a stand-in that records what it was handed. Clients,
 * names and content are made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Role } from '@shared/domain/roles'
import { dataPathsFor, setDataPaths, type DataPaths } from '@main/app/paths'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { SUB_FOLDERS } from '@main/files/names'
import { goneWords } from '@main/files/open'
import { FOLDER_NOT_MADE } from '@main/files/place'
import { setFilesSwitches } from '@main/files/switch'
import { bindSession } from '@main/ipc/context'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { setCommsPlatform } from '@main/records/comms/platform'
import { actorFor, addClient, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'
import { fakePlatform, type FakePlatform } from '../comms/helpers'

const NOW = new Date('2026-12-27T10:15:30.250Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const BIRCH = 'CL0042 Birch Bakery Ltd'

let scratch = ''
let place = ''
let pcFolder = ''
let paths: DataPaths
let db: Db
let ipc: TestIpc
let platform: FakePlatform
let alder = 0
let birch = 0
let alderFolder = 0

/** The handlers on a fresh practice: Alder is the member of staff's, Birch the partner's. */
function practice(options: { clientFolders?: boolean; readOnly?: boolean } = {}): void {
  setFilesSwitches({ clientFolders: options.clientFolders ?? true })
  db = createTestDb().db
  ipc = createTestIpc(db, { now: () => NOW, readOnly: options.readOnly })
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: actorFor('staff').id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: actorFor('partner').id })
  platform = fakePlatform()
}

/** The place chosen and this PC connected to it. */
async function connected(): Promise<void> {
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(place, id)
  writePcPath(pcFolder, id, place, NOW)
}

/** Alder's folder, made in the place and recorded as made. */
function alderHasAFolder(): void {
  mkdirSync(join(place, ALDER))
  alderFolder = Number(db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)').run(alder, ALDER, NOW.toISOString()).lastInsertRowid)
}

/** A file in Alder's folder, on the disk and in the index. */
function file(relPath: string, content = 'made-up content'): number {
  const onDisk = join(place, ALDER, ...relPath.split('/'))
  mkdirSync(dirname(onDisk), { recursive: true })
  writeFileSync(onDisk, content)
  return Number(db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, ?, ?, ?)').run(alderFolder, relPath, relPath.slice(relPath.lastIndexOf('/') + 1), content.length).lastInsertRowid)
}

/** Signs the window in at the test's own time. */
const as = (role: Role): TestIpc => {
  bindSession(ipc.senderId, createSession(db, actorFor(role).id, NOW))
  return ipc
}
type Opening = 'files.open' | 'files.show' | 'files.openFolder' | 'files.makeFolder'
const refusal = async (role: Role, channel: Opening, req: unknown): Promise<{ code: string; message: string; field?: string }> => {
  const answer = await as(role).call(channel, req as never)
  if (answer.ok) throw new Error(`${channel} was not refused.`)
  return answer.error
}
const changes = (): unknown[] => ipc.events.filter((e) => e.event === 'files.changed').map((e) => e.payload)
const folderAudits = (): Array<{ action: string; client_id: number; actor_id: number }> =>
  db.prepare("SELECT action, client_id, actor_id FROM audit_log WHERE action LIKE 'files.folder.%' ORDER BY id").all() as never

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-open-channels-')))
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

describe('files.open and files.show', () => {
  it('open a document where it is and show a file in its folder, for anyone who may see the client', async () => {
    practice()
    await connected()
    alderHasAFolder()
    const pdf = file('Accounts/Accounts 2026.pdf')
    const exe = file('General/Setup.exe')

    expect(await as('staff').ok('files.open', { id: pdf })).toEqual({ shownInFolder: false })
    expect(await as('manager').ok('files.open', { id: exe })).toEqual({ shownInFolder: true })
    expect(await as('partner').ok('files.show', { id: pdf })).toBeUndefined()

    expect(platform.openedPaths).toEqual([join(place, ALDER, 'Accounts', 'Accounts 2026.pdf')])
    expect(platform.shown).toEqual([join(place, ALDER, 'General', 'Setup.exe'), join(place, ALDER, 'Accounts', 'Accounts 2026.pdf')])
    // Nothing is written, nobody is told anything changed, and no path reaches the log.
    expect(db.prepare("SELECT count(*) FROM audit_log WHERE action LIKE 'files.%'").pluck().get()).toBe(0)
    expect(changes()).toEqual([])
    expect(ipc.log.lines.join('\n')).not.toContain(scratch)
  })

  it('are served while the app is read-only: they are reads', async () => {
    practice({ readOnly: true })
    await connected()
    alderHasAFolder()
    const pdf = file('Accounts/Accounts 2026.pdf')
    expect(await as('staff').ok('files.open', { id: pdf })).toEqual({ shownInFolder: false })
    await as('staff').ok('files.show', { id: pdf })
    await as('staff').ok('files.openFolder', { clientId: alder })
    expect(platform.openedPaths).toHaveLength(2)
    expect(platform.shown).toHaveLength(1)
  })

  it('refuse a file of a client that isn’t theirs, a file that has gone, and a request that names none', async () => {
    practice()
    await connected()
    alderHasAFolder()
    const pdf = file('Accounts/Accounts 2026.pdf')
    rmSync(join(place, ALDER, 'Accounts', 'Accounts 2026.pdf'))
    db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(actorFor('partner').id, alder)

    for (const channel of ['files.open', 'files.show'] as const) {
      expect((await refusal('staff', channel, { id: pdf })).code).toBe('forbidden')
      expect(await refusal('partner', channel, { id: pdf })).toEqual({ code: 'not_found', message: goneWords('Accounts 2026.pdf') })
      expect((await refusal('partner', channel, { id: 9_999 })).code).toBe('not_found')
      expect((await refusal('partner', channel, {})).code).toBe('invalid')
      expect((await refusal('partner', channel, undefined)).code).toBe('invalid')
    }
    expect(platform.openedPaths).toEqual([])
    expect(platform.shown).toEqual([])
  })

  it('say, in words that hold no path, why the place can’t be used from this PC', async () => {
    practice()
    await connected()
    alderHasAFolder()
    const pdf = file('Accounts/Accounts 2026.pdf')
    /** Each of the four channels, asked by a partner: a file in a folder, the folder, and a folder still to be made. */
    const each = async (): Promise<Array<{ code: string; message: string }>> => [
      await refusal('partner', 'files.open', { id: pdf }),
      await refusal('partner', 'files.show', { id: pdf }),
      await refusal('partner', 'files.openFolder', { clientId: alder }),
      await refusal('partner', 'files.makeFolder', { clientId: birch })
    ]

    // The folder is there and has lost its marker: it is not known to be the practice's, so nothing in it is opened and nothing is made in it.
    rmSync(join(place, MARKER_FILE))
    const mismatch = await each()
    expect(existsSync(join(place, BIRCH))).toBe(false)
    // Then the folder itself has gone.
    rmSync(place, { recursive: true })
    const unreachable = await each()

    for (const refused of mismatch) expect(refused.message).toContain('isn’t the practice’s client folders')
    for (const refused of unreachable) expect(refused.message).toContain('can’t be reached')
    for (const refused of [...mismatch, ...unreachable]) {
      expect(refused.code).toBe('conflict')
      expect(refused.message).not.toContain(scratch)
      expect(refused.message).not.toMatch(/[\\/]/)
    }
    expect(platform.openedPaths).toEqual([])
    expect(platform.shown).toEqual([])
    expect(db.prepare('SELECT count(*) FROM file_folders WHERE client_id = ?').pluck().get(birch)).toBe(0)
  })

  it('open a sealed file through the documents store, whether or not this PC has a place', async () => {
    practice()
    const stored = join(paths.documents, 'CL0041', 'Passport.pdf')
    mkdirSync(dirname(stored))
    writeFileSync(stored, 'made-up passport')
    const document = Number(
      db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (?, 'Passport.pdf', 'CL0041/Passport.pdf', 'identity', 16, ?)").run(alder, actorFor('partner').id).lastInsertRowid
    )
    const folder = Number(db.prepare('INSERT INTO file_folders (client_id, folder_name) VALUES (?, ?)').run(alder, ALDER).lastInsertRowid)
    const sealed = Number(
      db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, state, document_id) VALUES (?, 'Passport.pdf', 'Passport.pdf', 16, 'sealed', ?)").run(folder, document).lastInsertRowid
    )

    expect(await as('staff').ok('files.open', { id: sealed })).toEqual({ shownInFolder: false })
    await as('staff').ok('files.show', { id: sealed })
    expect(platform.openedPaths).toEqual([stored])
    expect(platform.shown).toEqual([stored])
  })

  it('answer unavailable while client folders are switched off, and nothing to anyone signed out', async () => {
    practice({ clientFolders: false })
    for (const [channel, req] of [
      ['files.open', { id: 1 }],
      ['files.show', { id: 1 }],
      ['files.openFolder', { clientId: alder }],
      ['files.makeFolder', { clientId: alder }]
    ] as const) {
      const signedOut = await ipc.call(channel, req as never)
      expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
      expect((await refusal('partner', channel, req)).code).toBe('unavailable')
      ipc.signOut()
    }
    expect(platform.openedPaths).toEqual([])
  })
})

describe('files.openFolder', () => {
  it('opens the client’s folder, or the sub-folder named', async () => {
    practice()
    await connected()
    alderHasAFolder()
    mkdirSync(join(place, ALDER, 'Accounts'))
    await as('staff').ok('files.openFolder', { clientId: alder })
    await as('staff').ok('files.openFolder', { clientId: alder, subFolder: 'Accounts' })
    expect(platform.openedPaths).toEqual([join(place, ALDER), join(place, ALDER, 'Accounts')])
  })

  it('refuses a client that isn’t theirs, a sub-folder that can’t be one, and a client whose folder isn’t made', async () => {
    practice()
    await connected()
    alderHasAFolder()
    expect((await refusal('staff', 'files.openFolder', { clientId: birch })).code).toBe('forbidden')
    expect(await refusal('staff', 'files.openFolder', { clientId: alder, subFolder: '..' })).toMatchObject({ code: 'invalid', field: 'subFolder' })
    expect(await refusal('partner', 'files.openFolder', { clientId: birch })).toEqual({ code: 'conflict', message: FOLDER_NOT_MADE })
    expect(platform.openedPaths).toEqual([])
  })
})

describe('files.makeFolder', () => {
  it('makes the folder and its record for a client that has neither, on the client’s history, and tells open screens', async () => {
    practice()
    await connected()

    const made = await as('staff').ok('files.makeFolder', { clientId: alder })

    expect(made).toEqual({ name: ALDER, state: 'made', path: join(place, ALDER) })
    // The answer is what the list of the client's files then says of the folder.
    expect((await as('staff').ok('files.list', { clientId: alder })).folder).toEqual(made)
    expect(statSync(join(place, ALDER)).isDirectory()).toBe(true)
    expect(readdirSync(join(place, ALDER)).sort()).toEqual(SUB_FOLDERS.map((sub) => sub.name).sort())
    expect(db.prepare('SELECT folder_name, made_at, missing_since FROM file_folders WHERE client_id = ?').get(alder)).toEqual({ folder_name: ALDER, made_at: NOW.toISOString(), missing_since: null })
    expect(folderAudits().map((entry) => [entry.action, entry.client_id, entry.actor_id])).toContainEqual(['files.folder.make', alder, actorFor('staff').id])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
    expect(ipc.log.lines.join('\n')).not.toContain(scratch)
  })

  it('makes again a folder that was made and has gone', async () => {
    practice()
    await connected()
    alderHasAFolder()
    rmSync(join(place, ALDER), { recursive: true })
    db.prepare("UPDATE file_folders SET missing_since = '2026-12-20T09:00:00.000Z' WHERE client_id = ?").run(alder)

    expect(await as('manager').ok('files.makeFolder', { clientId: alder })).toEqual({ name: ALDER, state: 'made', path: join(place, ALDER) })
    expect(existsSync(join(place, ALDER, 'General'))).toBe(true)
    expect(db.prepare('SELECT missing_since FROM file_folders WHERE client_id = ?').pluck().get(alder)).toBeNull()
  })

  it('takes a folder that is there after all, and writes nothing when the record already says so', async () => {
    practice()
    await connected()
    alderHasAFolder()
    const audited = ipc.auditCount()
    expect(await as('staff').ok('files.makeFolder', { clientId: alder })).toEqual({ name: ALDER, state: 'made', path: join(place, ALDER) })
    expect(ipc.auditCount()).toBe(audited)
    // Nothing was made in a folder that was already there.
    expect(readdirSync(join(place, ALDER))).toEqual([])
  })

  it('refuses a client that isn’t theirs, and is refused while the app is read-only', async () => {
    practice()
    // Who may see the client is answered before the place is looked at: there is none yet.
    expect((await refusal('staff', 'files.makeFolder', { clientId: birch })).code).toBe('forbidden')
    await connected()
    expect((await refusal('staff', 'files.makeFolder', { clientId: birch })).code).toBe('forbidden')
    expect((await refusal('partner', 'files.makeFolder', {})).code).toBe('invalid')
    expect((await refusal('partner', 'files.makeFolder', { clientId: 9_999 })).code).toBe('not_found')
    expect(existsSync(join(place, BIRCH))).toBe(false)
    expect(changes()).toEqual([])

    practice({ readOnly: true })
    await connected()
    expect((await refusal('partner', 'files.makeFolder', { clientId: alder })).code).toBe('read_only')
    expect(existsSync(join(place, ALDER))).toBe(false)
  })

  it('says in words when something else has the folder’s name', async () => {
    practice()
    await connected()
    writeFileSync(join(place, ALDER), 'a file with the folder’s name')
    const refused = await refusal('staff', 'files.makeFolder', { clientId: alder })
    expect(refused.code).toBe('conflict')
    expect(refused.message).not.toContain(scratch)
    expect(changes()).toEqual([])
  })
})
