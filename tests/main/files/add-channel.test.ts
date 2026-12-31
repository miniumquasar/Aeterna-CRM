/**
 * P11.36a: adding files to a client's folder, through the registry
 * (`files.add`, src/main/ipc/files.ts; 08 §5.4; docs/04_TRD.md §5.8).
 *
 * The person chooses the files in the dialog the main process shows; a
 * screen never sends a path. Everything that would refuse the request is
 * settled before the dialog is shown. Open screens are told once when
 * anything was added. It is a write: refused while the app is read-only.
 *
 * The real handlers, a real database and real files in a scratch place; the
 * file dialog is a stand-in that records what it was asked. Clients, names
 * and content are made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Role } from '@shared/domain/roles'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { MOST_FILES_ADDED, SKIPPED, TOO_MANY_FILES } from '@main/files/add'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { FOLDER_MISSING, NOT_A_SUB_FOLDER, NO_SUCH_SUB_FOLDER } from '@main/files/place'
import { setFilesSwitches } from '@main/files/switch'
import { bindSession } from '@main/ipc/context'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { setDocumentsKey } from '@main/records/comms/documents'
import { setCommsPlatform } from '@main/records/comms/platform'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'
import { fakePlatform, type FakePlatform } from '../comms/helpers'

const NOW = new Date('2026-12-27T10:15:30.250Z')
const ALDER = 'CL0041 Alder Joinery Ltd'

let scratch = ''
let place = ''
let pcFolder = ''
let inbox = ''
let dataRoot = ''
let db: Db
let ipc: TestIpc
let platform: FakePlatform
/** The title of each file dialog shown. */
let dialogs: string[] = []
let alder = 0
let birch = 0

/** The handlers on a fresh practice: Alder is the member of staff's, Birch the partner's. */
function practice(options: { clientFolders?: boolean; readOnly?: boolean } = {}): void {
  setFilesSwitches({ clientFolders: options.clientFolders ?? true })
  db = createTestDb().db
  ipc = createTestIpc(db, { now: () => NOW, readOnly: options.readOnly })
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: actorFor('staff').id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: actorFor('partner').id })
  platform = fakePlatform()
  dialogs = []
  platform.chooseDocuments = async (title) => {
    dialogs.push(title)
    return platform.chosen
  }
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

/** A made-up file the dialog's stand-in can say was chosen. */
function chosen(...names: string[]): string[] {
  const paths = names.map((name) => {
    writeFileSync(join(inbox, name), `made-up ${name}`)
    return join(inbox, name)
  })
  platform.chosen = paths
  return paths
}

const refusal = async (role: Role, req: unknown): Promise<{ code: string; message: string; field?: string }> => {
  const answer = await as(role).call('files.add', req as never)
  if (answer.ok) throw new Error('files.add was not refused.')
  return answer.error
}
const changes = (): unknown[] => ipc.events.filter((e) => e.event === 'files.changed').map((e) => e.payload)
const filesIn = (...parts: string[]): string[] => readdirSync(join(place, ALDER, ...parts)).sort()

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-add-channel-')))
  place = join(scratch, 'Client folders')
  pcFolder = join(scratch, 'this-pc')
  inbox = join(scratch, 'inbox')
  dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  for (const dir of [place, pcFolder, inbox, dataRoot]) mkdirSync(dir, { recursive: true })
  setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
})

afterEach(() => {
  setFilesSwitches(null)
  setCommsPlatform(null)
  setDocumentsKey(undefined)
  clearClientChangeListeners()
  clearClientDeleteChecks()
  rmSync(scratch, { recursive: true, force: true })
})

describe('files.add', () => {
  it('copies what the person chose into the client’s folder, and tells open screens once', async () => {
    practice()
    await connected()
    chosen('Engagement letter.pdf', 'Accounts 2026.pdf')

    const answer = await as('staff').ok('files.add', { clientId: alder })

    expect(dialogs).toEqual(['Add files for Alder Joinery Ltd'])
    expect(answer.cancelled).toBe(false)
    expect(answer.skipped).toEqual([])
    expect(answer.added.map((file) => [file.fileName, file.subFolder, file.already])).toEqual([
      ['Engagement letter.pdf', 'General', null],
      ['Accounts 2026.pdf', 'General', null]
    ])
    expect(filesIn('General')).toEqual(['Accounts 2026.pdf', 'Engagement letter.pdf'])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
    expect(db.prepare("SELECT count(*) FROM audit_log WHERE action = 'files.add'").pluck().get()).toBe(2)
    // Recorded as added through the app, by the person who chose them.
    expect(db.prepare('SELECT DISTINCT source, added_by FROM client_files').all()).toEqual([{ source: 'app', added_by: actorFor('staff').id }])
    expect(ipc.log.lines.join('\n')).not.toContain(scratch)
  })

  it('puts the files in the sub-folder named', async () => {
    practice()
    await connected()
    chosen('VAT return Q3.pdf')
    const answer = await as('manager').ok('files.add', { clientId: alder, subFolder: 'VAT' })
    expect(answer.added.map((file) => file.subFolder)).toEqual(['VAT'])
    expect(filesIn('VAT')).toEqual(['VAT return Q3.pdf'])
  })

  it('answers cancelled, and changes nothing, when the dialog is closed with nothing chosen', async () => {
    practice()
    await connected()
    platform.chosen = null
    const audited = ipc.auditCount()

    expect(await as('staff').ok('files.add', { clientId: alder })).toEqual({ added: [], skipped: [], cancelled: true })

    expect(dialogs).toHaveLength(1)
    expect(changes()).toEqual([])
    expect(ipc.auditCount()).toBe(audited)
    expect(db.prepare('SELECT count(*) FROM client_files').pluck().get()).toBe(0)
  })

  it('tells no screen when nothing was added', async () => {
    practice()
    await connected()
    platform.chosen = [join(inbox, 'No such file.pdf')]
    const answer = await as('staff').ok('files.add', { clientId: alder })
    expect(answer.added).toEqual([])
    expect(answer.skipped).toHaveLength(1)
    expect(changes()).toEqual([])
  })

  it('adds nothing that is part of the app’s own data', async () => {
    practice()
    await connected()
    writeFileSync(join(dataRoot, 'aeterna.db'), 'the app’s own')
    platform.chosen = [join(dataRoot, 'aeterna.db')]
    const answer = await as('partner').ok('files.add', { clientId: alder })
    expect(answer.added).toEqual([])
    expect(answer.skipped).toEqual([{ name: 'aeterna.db', reason: SKIPPED.appData }])
  })

  it('refuses a request that carries paths, before the dialog is shown or anything is looked at', async () => {
    practice()
    await connected()
    chosen('Letter.pdf')
    for (const paths of [[join(inbox, 'Letter.pdf')], [], undefined, 'C:\\Windows\\win.ini']) {
      expect(await refusal('partner', { clientId: alder, paths })).toMatchObject({ code: 'invalid', field: 'paths' })
    }
    expect(dialogs).toEqual([])
    expect(filesIn()).toEqual([])
  })

  it('settles who may see the client before the dialog is shown', async () => {
    practice()
    await connected()
    chosen('Letter.pdf')
    expect((await refusal('staff', { clientId: birch })).code).toBe('forbidden')
    expect((await refusal('partner', { clientId: 9_999 })).code).toBe('not_found')
    expect((await refusal('partner', {})).code).toBe('invalid')
    expect(dialogs).toEqual([])

    // And before the place is looked at: with no place at all, it is still who may see the client that is answered.
    practice()
    chosen('Letter.pdf')
    expect((await refusal('staff', { clientId: birch })).code).toBe('forbidden')
    expect(dialogs).toEqual([])
  })

  it('settles the sub-folder before the dialog is shown', async () => {
    practice()
    await connected()
    chosen('Letter.pdf')
    expect(await refusal('staff', { clientId: alder, subFolder: '../Outside' })).toEqual({ code: 'invalid', message: NOT_A_SUB_FOLDER, field: 'subFolder' })
    expect(await refusal('staff', { clientId: alder, subFolder: 'Board minutes' })).toEqual({ code: 'invalid', message: NO_SUCH_SUB_FOLDER, field: 'subFolder' })
    expect(dialogs).toEqual([])
    expect(filesIn()).toEqual([])
  })

  it('makes the folder of a client added since the last scan, and puts their first file in it', async () => {
    practice()
    await connected()
    chosen('Letter.pdf')
    const BIRCH = 'CL0042 Birch Bakery Ltd'
    expect(readdirSync(place)).not.toContain(BIRCH)
    const { added } = await as('partner').ok('files.add', { clientId: birch })
    expect(added).toMatchObject([{ fileName: 'Letter.pdf', subFolder: 'General' }])
    expect(readdirSync(join(place, BIRCH, 'General'))).toEqual(['Letter.pdf'])
    expect(filesIn()).toEqual([])
  })

  it('makes no folder again that was made and has gone', async () => {
    practice()
    await connected()
    chosen('Letter.pdf')
    rmSync(join(place, ALDER), { recursive: true })
    expect(await refusal('staff', { clientId: alder })).toEqual({ code: 'conflict', message: FOLDER_MISSING })
    expect(readdirSync(place)).not.toContain(ALDER)
    expect(dialogs).toEqual([])
  })

  it('says, in words that hold no path, why the place can’t be used from this PC, before the dialog is shown', async () => {
    // No place chosen yet.
    practice()
    chosen('Letter.pdf')
    const unset = await refusal('staff', { clientId: alder })
    expect(unset).toMatchObject({ code: 'conflict' })
    expect(unset.message).toContain('have no place yet')

    // A place chosen, and this PC not connected to it.
    recordPracticeLocation(db, newLocationId(), null, NOW)
    const unconnected = await refusal('staff', { clientId: alder })
    expect(unconnected.message).toContain('isn’t connected')

    // Connected, and the folder has lost its marker; then the folder itself has gone.
    practice()
    await connected()
    chosen('Letter.pdf')
    rmSync(join(place, MARKER_FILE))
    const mismatch = await refusal('staff', { clientId: alder })
    expect(mismatch.message).toContain('isn’t the practice’s client folders')
    rmSync(place, { recursive: true })
    const unreachable = await refusal('staff', { clientId: alder })
    expect(unreachable.message).toContain('can’t be reached')

    for (const refused of [unset, unconnected, mismatch, unreachable]) {
      expect(refused.code).toBe('conflict')
      expect(refused.message).not.toContain(scratch)
      expect(refused.message).not.toMatch(/[\\/]/)
    }
    expect(dialogs).toEqual([])
  })

  it('refuses more files than one request adds, after the dialog, and adds none of them', async () => {
    practice()
    await connected()
    platform.chosen = Array.from({ length: MOST_FILES_ADDED + 1 }, (_, n) => join(inbox, `File ${n}.pdf`))
    expect(await refusal('staff', { clientId: alder })).toEqual({ code: 'invalid', message: TOO_MANY_FILES })
    expect(dialogs).toHaveLength(1)
    expect(changes()).toEqual([])
  })

  it('is refused while the app is read-only', async () => {
    practice({ readOnly: true })
    await connected()
    chosen('Letter.pdf')
    expect((await refusal('partner', { clientId: alder })).code).toBe('read_only')
    expect(dialogs).toEqual([])
    expect(filesIn()).toEqual([])
  })

  it('answers unavailable while client folders are switched off, and nothing to anyone signed out', async () => {
    practice({ clientFolders: false })
    chosen('Letter.pdf')
    const signedOut = await ipc.call('files.add', { clientId: alder })
    expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
    expect((await refusal('partner', { clientId: alder })).code).toBe('unavailable')
    expect(dialogs).toEqual([])
  })
})

describe('files.add with sealAs', () => {
  const stored = (): string[] => (existsSync(join(dataRoot, 'documents', 'CL0041')) ? readdirSync(join(dataRoot, 'documents', 'CL0041')).sort() : [])
  const sealedRows = (): unknown[] => db.prepare("SELECT file_name, state, updated_at, updated_by FROM client_files WHERE state = 'sealed' ORDER BY id").all()

  it('adds what the person chose sealed from the start: into the encrypted store, with no place chosen, and tells open screens once', async () => {
    practice()
    setDocumentsKey(TEST_DB_KEY)
    chosen('Passport.pdf', 'Driving licence.pdf')

    // A sub-folder sent as nothing is no sub-folder.
    const answer = await as('staff').ok('files.add', { clientId: alder, sealAs: 'identity', subFolder: null })

    expect(answer).toEqual({
      added: [
        { id: expect.any(Number), fileName: 'Passport.pdf', subFolder: null, sizeBytes: Buffer.byteLength('made-up Passport.pdf'), already: null },
        { id: expect.any(Number), fileName: 'Driving licence.pdf', subFolder: null, sizeBytes: Buffer.byteLength('made-up Driving licence.pdf'), already: null }
      ],
      skipped: [],
      cancelled: false
    })
    expect(dialogs).toEqual(['Add sealed files for Alder Joinery Ltd'])
    expect(stored()).toEqual(['Driving licence.pdf', 'Passport.pdf'])
    expect(readFileSync(join(dataRoot, 'documents', 'CL0041', 'Passport.pdf')).includes(Buffer.from('made-up'))).toBe(false)
    // Nothing is written to the place: there is none, and none is made.
    expect(readdirSync(place)).toEqual([])
    expect(db.prepare('SELECT DISTINCT category FROM documents').pluck().all()).toEqual(['identity'])
    // Written at the app's own time, by the person.
    expect(sealedRows()).toEqual([
      { file_name: 'Passport.pdf', state: 'sealed', updated_at: NOW.toISOString(), updated_by: actorFor('staff').id },
      { file_name: 'Driving licence.pdf', state: 'sealed', updated_at: NOW.toISOString(), updated_by: actorFor('staff').id }
    ])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
    // The list then shows them, sealed, as added in the app.
    const listed = (await as('staff').ok('files.list', { clientId: alder })).files.map((f) => [f.fileName, f.state, f.subFolder, f.source])
    expect(listed).toEqual([
      ['Driving licence.pdf', 'sealed', null, 'app'],
      ['Passport.pdf', 'sealed', null, 'app']
    ])
    expect(ipc.log.lines.join('\n')).not.toContain(scratch)
  })

  it('settles the category, who may see the client, and that no sub-folder is named, before the dialog is shown', async () => {
    practice()
    setDocumentsKey(TEST_DB_KEY)
    chosen('Passport.pdf')
    expect(await refusal('staff', { clientId: alder, sealAs: 'passport' })).toMatchObject({ code: 'invalid', field: 'sealAs' })
    expect(await refusal('staff', { clientId: birch, sealAs: 'identity' })).toMatchObject({ code: 'forbidden' })
    expect(await refusal('staff', { clientId: alder, sealAs: 'identity', subFolder: 'General' })).toEqual({ code: 'invalid', message: 'A sealed file is kept in the encrypted store, not in a sub-folder. Choose one or the other.', field: 'subFolder' })
    expect(await refusal('staff', { clientId: alder, sealAs: 'identity', paths: [join(inbox, 'Passport.pdf')] })).toMatchObject({ code: 'invalid', field: 'paths' })
    expect(dialogs).toEqual([])
    expect(stored()).toEqual([])
    expect(changes()).toEqual([])
  })

  it('answers cancelled when the dialog is closed, and tells no screen when nothing was added', async () => {
    practice()
    setDocumentsKey(TEST_DB_KEY)
    platform.chosen = null
    expect(await as('staff').ok('files.add', { clientId: alder, sealAs: 'identity' })).toEqual({ added: [], skipped: [], cancelled: true })

    platform.chosen = [join(inbox, 'Gone.pdf')]
    expect(await as('staff').ok('files.add', { clientId: alder, sealAs: 'identity' })).toEqual({ added: [], skipped: [{ name: 'Gone.pdf', reason: SKIPPED.notFound }], cancelled: false })
    expect(dialogs).toHaveLength(2)
    expect(changes()).toEqual([])
    expect(stored()).toEqual([])
  })

  it('takes a sealAs and a subFolder that are null as not given: the files go into the folder as before', async () => {
    practice()
    await connected()
    chosen('Engagement letter.pdf')
    const answer = await as('staff').ok('files.add', { clientId: alder, sealAs: null, subFolder: null })
    expect(answer.added.map((file) => [file.fileName, file.subFolder])).toEqual([['Engagement letter.pdf', 'General']])
    expect(dialogs).toEqual(['Add files for Alder Joinery Ltd'])
    expect(filesIn('General')).toEqual(['Engagement letter.pdf'])
    expect(stored()).toEqual([])
  })

  it('is refused while the app is read-only, and unavailable while client folders are switched off', async () => {
    practice({ readOnly: true })
    chosen('Passport.pdf')
    expect((await refusal('partner', { clientId: alder, sealAs: 'identity' })).code).toBe('read_only')
    practice({ clientFolders: false })
    expect((await refusal('partner', { clientId: alder, sealAs: 'identity' })).code).toBe('unavailable')
    expect(dialogs).toEqual([])
  })
})
