/**
 * P11.61d: adding what the clipboard holds (`files.paste`, P11.60a) and the
 * files dropped on a screen (`files.addDropped`, P11.61) through the
 * registry (src/main/ipc/files.ts; 08 §5.4; docs/04_TRD.md §5.8).
 *
 * The main process reads the clipboard itself, and only once everything
 * that would refuse the request is settled; a screen never sends a path for
 * a paste. A dropped file's path is the bridge's (P11.61a), and is checked
 * here as a chosen file's is. Open screens are told once when anything was
 * added. Both are writes: refused while the app is read-only.
 *
 * The real handlers, a real database and real files in a scratch place; the
 * clipboard is a stand-in that counts how often it was read. Clients, names
 * and content are made up.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '@shared/domain/roles'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { MOST_FILES_ADDED, SKIPPED, TOO_MANY_FILES } from '@main/files/add'
import { MAC_FILE_FORMAT, PASTED_PREFIX, setFilingClipboard, WINDOWS_FILE_FORMAT } from '@main/files/clipboard'
import { newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { NOT_A_SUB_FOLDER, NO_SUCH_SUB_FOLDER } from '@main/files/place'
import { setFilesSwitches } from '@main/files/switch'
import { bindSession } from '@main/ipc/context'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { setDocumentsKey } from '@main/records/comms/documents'
import { setCommsPlatform } from '@main/records/comms/platform'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'
import { fakePlatform } from '../comms/helpers'

// Half past two in the afternoon of a summer's day in the UK; half past one in UTC.
const NOW = new Date('2026-07-01T13:32:30.250Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const PICTURE = Buffer.from('a made-up picture')
const NOTHING_THERE = { code: 'invalid', message: 'There is nothing on the clipboard that can be filed.', field: 'clipboard' }

let scratch = ''
let place = ''
let pcFolder = ''
let inbox = ''
let dataRoot = ''
let db: Db
let ipc: TestIpc
/** How often the clipboard was read. */
let reads = 0
let alder = 0
let birch = 0

/** The handlers on a fresh practice: Alder is the member of staff's, Birch the partner's. */
function practice(options: { clientFolders?: boolean; readOnly?: boolean } = {}): void {
  setFilesSwitches({ clientFolders: options.clientFolders ?? true })
  db = createTestDb().db
  ipc = createTestIpc(db, { now: () => NOW, readOnly: options.readOnly })
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: actorFor('staff').id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: actorFor('partner').id })
  fakePlatform()
}

/** The place chosen and this PC connected to it, with Alder's folder made in it and recorded as made. */
async function connected(): Promise<void> {
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(place, id)
  writePcPath(pcFolder, id, place, NOW)
  mkdirSync(join(place, ALDER))
  db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)').run(alder, ALDER, NOW.toISOString())
}

/** Signs the window in at the test's own time. */
const as = (role: Role): TestIpc => {
  bindSession(ipc.senderId, createSession(db, actorFor(role).id, NOW))
  return ipc
}

/** What the clipboard's stand-in holds: a file copied as this kind of computer names one, a picture, or nothing. */
function holds(what: { file?: string; png?: Buffer }): void {
  setFilingClipboard({
    async buffer(format) {
      reads += 1
      if (what.file === undefined) return Buffer.alloc(0)
      if (format === WINDOWS_FILE_FORMAT) return Buffer.from(`${what.file}\0`, 'utf16le')
      return format === MAC_FILE_FORMAT ? Buffer.from(pathToFileURL(what.file).href, 'utf8') : Buffer.alloc(0)
    },
    async png() {
      reads += 1
      return what.png ?? Buffer.alloc(0)
    },
    realPath: async (path) => path
  })
}

const inInbox = (name: string): string => {
  writeFileSync(join(inbox, name), `made-up ${name}`)
  return join(inbox, name)
}
const refusal = async (role: Role, req: unknown, channel: 'files.paste' | 'files.addDropped' = 'files.paste'): Promise<{ code: string; message: string; field?: string }> => {
  const answer = await as(role).call(channel, req as never)
  if (answer.ok) throw new Error(`${channel} was not refused.`)
  return answer.error
}
const changes = (): unknown[] => ipc.events.filter((e) => e.event === 'files.changed').map((e) => e.payload)
const filesIn = (...parts: string[]): string[] => readdirSync(join(place, ALDER, ...parts)).sort()
const pictureFolders = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith(PASTED_PREFIX))

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-paste-channel-')))
  place = join(scratch, 'Client folders')
  pcFolder = join(scratch, 'this-pc')
  inbox = join(scratch, 'inbox')
  dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  for (const dir of [place, pcFolder, inbox, dataRoot]) mkdirSync(dir, { recursive: true })
  setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
  reads = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
  setFilesSwitches(null)
  setCommsPlatform(null)
  setFilingClipboard(null)
  setDocumentsKey(undefined)
  clearClientChangeListeners()
  clearClientDeleteChecks()
  rmSync(scratch, { recursive: true, force: true })
})

describe('files.paste', () => {
  it('saves a picture under the minute it was pasted, in the UK, and leaves no copy of it behind', async () => {
    practice()
    await connected()
    holds({ png: PICTURE })
    const before = pictureFolders()

    const answer = await as('staff').ok('files.paste', { clientId: alder })

    expect(answer).toEqual({
      added: [{ id: expect.any(Number), fileName: 'Pasted picture 2026-07-01 1432.png', subFolder: 'General', sizeBytes: PICTURE.length, already: null }],
      skipped: [],
      cancelled: false
    })
    expect(readFileSync(join(place, ALDER, 'General', 'Pasted picture 2026-07-01 1432.png')).equals(PICTURE)).toBe(true)
    expect(pictureFolders()).toEqual(before)
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
    expect(db.prepare('SELECT DISTINCT source, added_by FROM client_files').all()).toEqual([{ source: 'app', added_by: actorFor('staff').id }])
    expect(db.prepare("SELECT count(*) FROM audit_log WHERE action = 'files.add'").pluck().get()).toBe(1)
    expect(ipc.log.lines.join('\n')).not.toContain(PASTED_PREFIX)
  })

  it('gives a second picture pasted in the same minute a number, and says where the first is', async () => {
    practice()
    await connected()
    holds({ png: PICTURE })
    await as('staff').ok('files.paste', { clientId: alder })
    const [second] = (await as('staff').ok('files.paste', { clientId: alder })).added
    expect(second.fileName).toBe('Pasted picture 2026-07-01 1432 (2).png')
    expect(second.already).not.toBeNull()
    expect(filesIn('General')).toEqual(['Pasted picture 2026-07-01 1432 (2).png', 'Pasted picture 2026-07-01 1432.png'])
  })

  it('adds a file copied in File Explorer or Finder as it adds a chosen one, into the sub-folder named', async () => {
    practice()
    await connected()
    // Neither names a copied file on Linux, where the tests also run: there the test stands in for a Mac.
    if (process.platform === 'linux') vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    holds({ file: inInbox('VAT return Q3.pdf'), png: PICTURE })
    const answer = await as('manager').ok('files.paste', { clientId: alder, subFolder: 'VAT' })
    expect(answer.added.map((file) => [file.fileName, file.subFolder])).toEqual([['VAT return Q3.pdf', 'VAT']])
    expect(readFileSync(join(place, ALDER, 'VAT', 'VAT return Q3.pdf'), 'utf8')).toBe('made-up VAT return Q3.pdf')
    // A folder, and a file that has gone, are each skipped as they are for a chosen file, and no screen is told.
    ipc.events.length = 0
    mkdirSync(join(inbox, 'A folder'))
    holds({ file: join(inbox, 'A folder') })
    expect(await as('manager').ok('files.paste', { clientId: alder })).toEqual({ added: [], skipped: [{ name: 'A folder', reason: SKIPPED.notAFile }], cancelled: false })
    holds({ file: join(inbox, 'Gone.pdf') })
    expect((await as('manager').ok('files.paste', { clientId: alder })).skipped).toEqual([{ name: 'Gone.pdf', reason: SKIPPED.notFound }])
    expect(changes()).toEqual([])
  })

  it('says so when the clipboard holds nothing that can be filed', async () => {
    practice()
    await connected()
    holds({})
    expect(await refusal('staff', { clientId: alder })).toEqual(NOTHING_THERE)
    expect(filesIn('General')).toEqual([])
    expect(changes()).toEqual([])
  })

  it('adds a picture sealed from the start: into the encrypted store, with no place chosen', async () => {
    practice()
    setDocumentsKey(TEST_DB_KEY)
    holds({ png: PICTURE })
    const before = pictureFolders()
    const answer = await as('staff').ok('files.paste', { clientId: alder, sealAs: 'identity' })
    expect(answer.added.map((file) => [file.fileName, file.subFolder])).toEqual([['Pasted picture 2026-07-01 1432.png', null]])
    expect(db.prepare('SELECT category FROM documents').pluck().all()).toEqual(['identity'])
    expect(readFileSync(join(dataRoot, 'documents', 'CL0041', 'Pasted picture 2026-07-01 1432.png')).includes(PICTURE)).toBe(false)
    expect(readdirSync(place)).toEqual([])
    expect(pictureFolders()).toEqual(before)
  })

  it('settles everything that would refuse the request before the clipboard is read', async () => {
    practice()
    await connected()
    holds({ png: PICTURE })
    for (const paths of [[inInbox('Letter.pdf')], [], undefined]) {
      expect(await refusal('partner', { clientId: alder, paths })).toMatchObject({ code: 'invalid', field: 'paths' })
    }
    expect((await refusal('staff', { clientId: birch })).code).toBe('forbidden')
    expect((await refusal('partner', { clientId: 9_999 })).code).toBe('not_found')
    expect((await refusal('partner', {})).code).toBe('invalid')
    expect(await refusal('staff', { clientId: alder, subFolder: '../Outside' })).toEqual({ code: 'invalid', message: NOT_A_SUB_FOLDER, field: 'subFolder' })
    expect(await refusal('staff', { clientId: alder, subFolder: 'Board minutes' })).toEqual({ code: 'invalid', message: NO_SUCH_SUB_FOLDER, field: 'subFolder' })
    expect(await refusal('staff', { clientId: alder, sealAs: 'identity', subFolder: 'General' })).toMatchObject({ code: 'invalid', field: 'subFolder' })
    expect(await refusal('staff', { clientId: alder, sealAs: 'passport' })).toMatchObject({ code: 'invalid', field: 'sealAs' })
    practice()
    expect(await refusal('staff', { clientId: alder })).toMatchObject({ code: 'conflict' })
    expect(reads).toBe(0)
    expect(filesIn()).toEqual([])
  })

  it('is refused while the app is read-only, while client folders are switched off, and signed out', async () => {
    holds({ png: PICTURE })
    practice({ readOnly: true })
    await connected()
    expect((await refusal('partner', { clientId: alder })).code).toBe('read_only')
    practice({ clientFolders: false })
    const signedOut = await ipc.call('files.paste', { clientId: alder })
    expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
    expect((await refusal('partner', { clientId: alder })).code).toBe('unavailable')
    expect(reads).toBe(0)
  })
})

describe('files.addDropped', () => {
  const dropRefusal = (role: Role, req: unknown): ReturnType<typeof refusal> => refusal(role, req, 'files.addDropped')

  it('adds the files dropped as it adds chosen ones, to the sub-folder named, and tells open screens once', async () => {
    practice()
    await connected()
    const paths = [inInbox('VAT return Q3.pdf'), inInbox('Sales Q3.xlsx')]
    const answer = await as('staff').ok('files.addDropped', { clientId: alder, subFolder: 'VAT', paths })
    expect(answer).toMatchObject({ skipped: [], cancelled: false })
    expect(answer.added.map((file) => [file.fileName, file.subFolder, file.already])).toEqual([
      ['VAT return Q3.pdf', 'VAT', null],
      ['Sales Q3.xlsx', 'VAT', null]
    ])
    expect(filesIn('VAT')).toEqual(['Sales Q3.xlsx', 'VAT return Q3.pdf'])
    // The files dropped stay where they were.
    expect(readdirSync(inbox).sort()).toEqual(['Sales Q3.xlsx', 'VAT return Q3.pdf'])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
    expect(db.prepare('SELECT DISTINCT source, added_by FROM client_files').all()).toEqual([{ source: 'app', added_by: actorFor('staff').id }])
    expect(ipc.log.lines.join('\n')).not.toContain(scratch)
  })

  it('goes into General when no sub-folder is named, and takes a file dropped twice once', async () => {
    practice()
    await connected()
    const letter = inInbox('Letter.pdf')
    const answer = await as('staff').ok('files.addDropped', { clientId: alder, paths: [letter, letter] })
    expect(answer.added.map((file) => [file.fileName, file.subFolder])).toEqual([['Letter.pdf', 'General']])
    expect(filesIn('General')).toEqual(['Letter.pdf'])
  })

  it('checks each file as it checks a chosen one, and adds the rest', async () => {
    practice()
    await connected()
    mkdirSync(join(inbox, 'A folder'))
    symlinkSync(inInbox('Target.pdf'), join(inbox, 'A link.pdf'))
    writeFileSync(join(dataRoot, 'aeterna.db'), 'the app’s own')
    const paths = [join(inbox, 'A folder'), join(inbox, 'A link.pdf'), join(dataRoot, 'aeterna.db'), join(inbox, 'Gone.pdf'), inInbox('Letter.pdf')]
    const answer = await as('partner').ok('files.addDropped', { clientId: alder, paths })
    expect(answer.added.map((file) => file.fileName)).toEqual(['Letter.pdf'])
    expect(answer.skipped).toEqual([
      { name: 'A folder', reason: SKIPPED.notAFile },
      { name: 'A link.pdf', reason: SKIPPED.notAFile },
      { name: 'aeterna.db', reason: SKIPPED.appData },
      { name: 'Gone.pdf', reason: SKIPPED.notFound }
    ])
    // With nothing added, no screen is told.
    ipc.events.length = 0
    expect((await as('partner').ok('files.addDropped', { clientId: alder, paths: [join(inbox, 'Gone.pdf')] })).added).toEqual([])
    expect(changes()).toEqual([])
  })

  it('adds files sealed from the start: into the encrypted store, with no place chosen', async () => {
    practice()
    setDocumentsKey(TEST_DB_KEY)
    const answer = await as('staff').ok('files.addDropped', { clientId: alder, sealAs: 'identity', paths: [inInbox('Passport.pdf')] })
    expect(answer.added.map((file) => [file.fileName, file.subFolder])).toEqual([['Passport.pdf', null]])
    expect(db.prepare('SELECT category FROM documents').pluck().all()).toEqual(['identity'])
    expect(readdirSync(place)).toEqual([])
  })

  it('takes between one file and as many as one add takes, each by its whole path', async () => {
    practice()
    await connected()
    const letter = inInbox('Letter.pdf')
    for (const paths of [undefined, null, [], letter, { 0: letter }]) {
      expect(await dropRefusal('staff', { clientId: alder, paths }), JSON.stringify(paths)).toEqual({ code: 'invalid', message: 'Drop at least one file.', field: 'paths' })
    }
    for (const paths of [['Letter.pdf'], [letter, './Letter.pdf'], [letter, 7], [[letter]], [letter, ''], [letter, null], [`${letter}\0.exe`]]) {
      expect(await dropRefusal('staff', { clientId: alder, paths }), JSON.stringify(paths)).toEqual({ code: 'invalid', message: 'Each dropped file is named by its whole path.', field: 'paths' })
    }
    const most = Array.from({ length: MOST_FILES_ADDED }, (_, n) => join(inbox, `Gone ${n}.pdf`))
    expect(await dropRefusal('staff', { clientId: alder, paths: [...most, letter] })).toEqual({ code: 'invalid', message: TOO_MANY_FILES, field: 'paths' })
    expect(filesIn()).toEqual([])
    expect((await as('staff').ok('files.addDropped', { clientId: alder, paths: most })).skipped).toHaveLength(MOST_FILES_ADDED)
  })

  it('refuses what an add refuses, with nothing added', async () => {
    practice()
    await connected()
    const paths = [inInbox('Letter.pdf')]
    expect((await dropRefusal('staff', { clientId: birch, paths })).code).toBe('forbidden')
    expect((await dropRefusal('partner', { clientId: 9_999, paths })).code).toBe('not_found')
    expect(await dropRefusal('staff', { clientId: alder, paths, subFolder: 'Board minutes' })).toEqual({ code: 'invalid', message: NO_SUCH_SUB_FOLDER, field: 'subFolder' })
    expect(filesIn()).toEqual([])
    expect(changes()).toEqual([])
    // Nor is a folder made for a client whose request was refused.
    expect(readdirSync(place).filter((name) => name.startsWith('CL0042'))).toEqual([])
  })

  it('makes the folder of a client who has none yet, for a file that is dropped or pasted', async () => {
    practice()
    await connected()
    expect((await as('partner').ok('files.addDropped', { clientId: birch, paths: [inInbox('Letter.pdf')] })).added).toHaveLength(1)
    holds({ png: PICTURE })
    expect((await as('partner').ok('files.paste', { clientId: birch })).added).toHaveLength(1)
    expect(readdirSync(join(place, 'CL0042 Birch Bakery Ltd', 'General'))).toHaveLength(2)
  })

  it('is refused while the app is read-only, while client folders are switched off, and signed out', async () => {
    const paths = [inInbox('Letter.pdf')]
    practice({ readOnly: true })
    await connected()
    expect((await dropRefusal('partner', { clientId: alder, paths })).code).toBe('read_only')
    practice({ clientFolders: false })
    const signedOut = await ipc.call('files.addDropped', { clientId: alder, paths })
    expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
    expect((await dropRefusal('partner', { clientId: alder, paths })).code).toBe('unavailable')
    expect(filesIn()).toEqual([])
  })
})
