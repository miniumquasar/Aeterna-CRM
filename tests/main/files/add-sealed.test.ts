/**
 * P11.48: a file added sealed from the start (addSealedFiles(),
 * src/main/files/add.ts; 08 §5.5; docs/04_TRD.md §9.19): how an identity
 * document is added. It is encrypted straight into the documents store and
 * recorded as a sealed file of the client's; no plain copy is written to the
 * client's folder at any moment, so no place has to be ready; and a file
 * that can't be stored leaves nothing behind.
 *
 * Real files in a scratch folder, a real database and the app's own
 * encryption. A stand-in wraps the store's step only to hold it back or to
 * say when it ran. Clients, people, names and content are made up.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AddFilesResult } from '@shared/contracts/files'
import { MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import type { Actor } from '@shared/domain/roles'
import { decryptFile, documentKeys } from '@main/backup/crypto'
import type { Db } from '@main/db/connection'
import { MOST_FILES_ADDED, SKIPPED, TOO_MANY_FILES, addFiles, addSealedFiles, type AddSealedDeps } from '@main/files/add'
import { MARKER_FILE } from '@main/files/location'
import type * as Documents from '@main/records/comms/documents'
import { setDocumentsKey } from '@main/records/comms/documents'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'

/** The store's own step, real, with a hold on its answer and a note of each copy it was asked to take out again. */
const store = vi.hoisted(() => ({ hold: null as null | { reached: () => void; until: Promise<void> }, discarded: [] as string[] }))
vi.mock('@main/records/comms/documents', async (original) => {
  const real = await original<typeof Documents>()
  const storeSealedFile: typeof real.storeSealedFile = async (...args) => {
    const stored = await real.storeSealedFile(...args)
    if (store.hold) {
      store.hold.reached()
      await store.hold.until
    }
    return {
      ...stored,
      discard: () => {
        store.discarded.push(stored.fileName)
        stored.discard()
      }
    }
  }
  return { ...real, storeSealedFile }
})

type Row = Record<string, unknown>

const NOW = new Date('2026-12-27T21:30:05.750Z')
const MADE = '2026-12-01T09:00:00.000Z'
const ALDER = 'CL0041 Alder Joinery Ltd'
const CONTENT = 'A made-up passport scan: page one, page two.'
const partner = actorFor('partner')
const staff = actorFor('staff')
const sha256Of = (content: string): string => createHash('sha256').update(content).digest('hex')

let scratch = ''
let place = ''
let downloads = ''
let dataRoot = ''
let documentsRoot = ''
let db: Db
let alder = 0
let birch = 0
let alderFolder = 0

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-add-sealed-')))
  place = join(scratch, 'Client folders')
  downloads = join(scratch, 'Downloads')
  dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  documentsRoot = join(dataRoot, 'documents')
  for (const dir of [join(place, ALDER, 'General'), downloads, documentsRoot]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(place, MARKER_FILE), '{}')
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  alderFolder = Number(db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)').run(alder, ALDER, MADE).lastInsertRowid)
  setDocumentsKey(TEST_DB_KEY)
})

afterEach(() => {
  vi.useRealTimers()
  setDocumentsKey(undefined)
  store.hold = null
  store.discarded.length = 0
  rmSync(scratch, { recursive: true, force: true })
})

/** A file to add, in the scratch Downloads folder. */
function download(name: string, content = CONTENT): string {
  const path = join(downloads, name)
  writeFileSync(path, content)
  return path
}
const deps = (more: Partial<AddSealedDeps> = {}): AddSealedDeps => ({ documentsRoot, dataRoot, ...more })
const addSealed = (sources: string[], sealAs: unknown = 'identity', actor: Actor = staff, clientId = alder): Promise<AddFilesResult> =>
  addSealedFiles(db, actor, { clientId, sealAs }, sources, 'app', deps(), NOW)
const rows = (): Row[] => db.prepare('SELECT * FROM client_files ORDER BY id').all() as Row[]
const documents = (): Row[] => db.prepare('SELECT id, client_id, file_name, rel_path, category, size_bytes, note, added_by FROM documents ORDER BY id').all() as Row[]
const audits = (): Row[] => db.prepare('SELECT action, entity, entity_id, client_id, actor_id, summary, after_json FROM audit_log ORDER BY id').all() as Row[]
/** Every file under a folder, by its path inside it. */
function holds(dir: string, under = ''): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? holds(join(dir, entry.name), `${under}${entry.name}/`) : [`${under}${entry.name}`]))
    .sort()
}
/** What a stored file holds, decrypted as the app would. */
async function storedText(...parts: string[]): Promise<string> {
  const out: Buffer[] = []
  await decryptFile(documentKeys(TEST_DB_KEY), 'stored', join(documentsRoot, ...parts), (part) => void out.push(part))
  return Buffer.concat(out).toString('utf8')
}
/** What a call was refused with. */
async function refusal(run: () => Promise<unknown>): Promise<{ code: string; message: string; field?: string }> {
  try {
    await run()
  } catch (err) {
    const { code, message, field } = err as { code: string; message: string; field?: string }
    return field === undefined ? { code, message } : { code, message, field }
  }
  throw new Error('The call was not refused.')
}

describe('adding a file sealed from the start', () => {
  it('encrypts it straight into the store and records it as a sealed file of the client’s, with nothing written to the client’s folder', async () => {
    const source = download('Passport.pdf')
    const before = statSync(source)
    // Another file's record is there already, so the new record and its document have ids of their own.
    db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, 'General/Letter.pdf', 'Letter.pdf', 5)").run(alderFolder)

    const answer = await addSealed([source])

    const [document] = documents()
    const row = rows().find((file) => file.state === 'sealed')
    expect(row?.id).not.toBe(document?.id)
    expect(answer).toEqual({ added: [{ id: row?.id, fileName: 'Passport.pdf', subFolder: null, sizeBytes: Buffer.byteLength(CONTENT), already: null }], skipped: [], cancelled: false })
    // In the store, encrypted; and nowhere in the client's folder, under any name.
    expect(holds(documentsRoot)).toEqual(['CL0041/Passport.pdf'])
    expect(readFileSync(join(documentsRoot, 'CL0041', 'Passport.pdf')).includes(Buffer.from('passport scan'))).toBe(false)
    expect(await storedText('CL0041', 'Passport.pdf')).toBe(CONTENT)
    expect(holds(place)).toEqual([MARKER_FILE])
    expect(document).toEqual({ id: document?.id, client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/Passport.pdf', category: 'identity', size_bytes: Buffer.byteLength(CONTENT), note: null, added_by: staff.id })
    expect(row).toEqual({
      id: row?.id,
      folder_id: alderFolder,
      rel_path: 'Passport.pdf',
      file_name: 'Passport.pdf',
      size_bytes: Buffer.byteLength(CONTENT),
      modified_at: null,
      os_file_id: null,
      sha256: sha256Of(CONTENT),
      state: 'sealed',
      missing_since: null,
      source: 'app',
      document_id: document?.id,
      note: null,
      added_by: staff.id,
      last_seen_at: null,
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
      created_by: staff.id,
      updated_by: staff.id
    })
    expect(audits()).toEqual([
      expect.objectContaining({ action: 'documents.add', entity: 'document', entity_id: String(document?.id), client_id: alder, actor_id: staff.id }),
      {
        action: 'files.add',
        entity: 'client_file',
        entity_id: String(row?.id),
        client_id: alder,
        actor_id: staff.id,
        summary: 'Added the file Passport.pdf to the encrypted store',
        after_json: JSON.stringify({ fileName: 'Passport.pdf', sealedAs: 'identity', sizeBytes: Buffer.byteLength(CONTENT), source: 'app' })
      }
    ])
    // Both records and both entries are written at the time the request was made.
    expect(db.prepare('SELECT created_at FROM documents').pluck().all()).toEqual([NOW.toISOString()])
    expect(db.prepare('SELECT created_at FROM audit_log ORDER BY id').pluck().all()).toEqual([NOW.toISOString(), NOW.toISOString()])
    // The file given is neither moved nor changed.
    expect(readFileSync(source, 'utf8')).toBe(CONTENT)
    expect(statSync(source).mtimeMs).toBe(before.mtimeMs)
    // Nothing that was answered or recorded holds a path.
    expect(JSON.stringify([answer, audits(), documents(), rows()])).not.toContain(scratch)
  })

  it('needs no place: the client’s folder need not be there, and a client with no folder’s record is given one', async () => {
    rmSync(place, { recursive: true })
    db.prepare('DELETE FROM file_folders').run()

    const answer = await addSealed([download('Passport.pdf')], 'identity', partner, birch)

    expect(answer.added.map((file) => file.fileName)).toEqual(['Passport.pdf'])
    const folder = db.prepare('SELECT id, client_id, folder_name, made_at FROM file_folders').all() as Row[]
    expect(folder).toEqual([{ id: expect.any(Number), client_id: birch, folder_name: 'CL0042 Birch Bakery Ltd', made_at: null }])
    expect(rows()).toMatchObject([{ folder_id: folder[0]?.id, state: 'sealed', added_by: partner.id }])
    expect(holds(documentsRoot)).toEqual(['CL0042/Passport.pdf'])
  })

  it('is added all the same when the app’s data folder can’t be looked up by its real path', async () => {
    // The folder is named through a link that leads nowhere: its name as given is used.
    const dataLink = join(scratch, 'AppData link')
    symlinkSync(join(scratch, 'not there'), dataLink)
    const answer = await addSealedFiles(db, staff, { clientId: alder, sealAs: 'identity' }, [download('Passport.pdf')], 'app', deps({ dataRoot: dataLink }), NOW)
    expect(answer.added.map((file) => file.fileName)).toEqual(['Passport.pdf'])
    expect(answer.skipped).toEqual([])
  })

  it('stores each under the category named, and gives a name a number when the client’s documents already have it', async () => {
    await addSealed([download('Passport.pdf')])
    const second = await addSealed([download('Passport.pdf', 'A second made-up scan.'), download('Accounts 2026.pdf', 'Made-up accounts.')], 'accounts')

    expect(second.added.map((file) => [file.fileName, file.subFolder])).toEqual([
      ['Passport (2).pdf', null],
      ['Accounts 2026.pdf', null]
    ])
    expect(documents().map((doc) => [doc.file_name, doc.category])).toEqual([
      ['Passport.pdf', 'identity'],
      ['Passport (2).pdf', 'accounts'],
      ['Accounts 2026.pdf', 'accounts']
    ])
    expect(rows().map((row) => [row.file_name, row.rel_path, row.state])).toEqual([
      ['Passport.pdf', 'Passport.pdf', 'sealed'],
      ['Passport (2).pdf', 'Passport (2).pdf', 'sealed'],
      ['Accounts 2026.pdf', 'Accounts 2026.pdf', 'sealed']
    ])
    // The history says the name each was given, the number included.
    const added = audits().filter((entry) => entry.action === 'files.add')
    expect(added.map((entry) => [entry.summary, JSON.parse(String(entry.after_json)).fileName, JSON.parse(String(entry.after_json)).sealedAs])).toEqual([
      ['Added the file Passport.pdf to the encrypted store', 'Passport.pdf', 'identity'],
      ['Added the file Passport (2).pdf to the encrypted store', 'Passport (2).pdf', 'accounts'],
      ['Added the file Accounts 2026.pdf to the encrypted store', 'Accounts 2026.pdf', 'accounts']
    ])
  })

  it('stores a name written as a Mac writes it under the same letters as every other name in the index', async () => {
    // 'é' as an e and a mark of its own: the name is kept as the one letter.
    const answer = await addSealed([download('Cafe\u0301 licence.pdf')])
    expect(answer.added.map((file) => file.fileName)).toEqual(['Caf\u00e9 licence.pdf'])
    expect(documents().map((doc) => doc.file_name)).toEqual(['Caf\u00e9 licence.pdf'])
    expect(rows().map((row) => row.file_name)).toEqual(['Caf\u00e9 licence.pdf'])
  })

  it('says where the same content was already filed: a plain copy in the client’s folder is named', async () => {
    writeFileSync(join(place, ALDER, 'General', 'Passport scan.pdf'), CONTENT)
    const plain = Number(
      db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, sha256) VALUES (?, 'General/Passport scan.pdf', 'Passport scan.pdf', ?, ?)").run(alderFolder, Buffer.byteLength(CONTENT), sha256Of(CONTENT)).lastInsertRowid
    )

    const answer = await addSealed([download('Passport.pdf'), download('Licence.pdf', 'A made-up driving licence.')])

    expect(answer.added.map((file) => [file.fileName, file.already])).toEqual([
      ['Passport.pdf', { here: [{ id: plain, fileName: 'Passport scan.pdf', subFolder: 'General' }], hereMore: 0, elsewhere: [], elsewhereMore: 0, hidden: 0 }],
      ['Licence.pdf', null]
    ])
    // The plain copy is the person's to seal or to delete: adding touches nothing in the folder.
    expect(readFileSync(join(place, ALDER, 'General', 'Passport scan.pdf'), 'utf8')).toBe(CONTENT)
  })
})

describe('a request that is refused as a whole', () => {
  it('is one for a client the person may not see, a category that is not the documents’, and more files than one request adds', async () => {
    const source = download('Passport.pdf')
    expect(await refusal(() => addSealed([source], 'identity', staff, birch))).toMatchObject({ code: 'forbidden' })
    expect(await refusal(() => addSealed([source], 'passport'))).toMatchObject({ code: 'invalid', field: 'sealAs' })
    expect(await refusal(() => addSealed([source], null))).toMatchObject({ code: 'invalid', field: 'sealAs' })
    expect(await refusal(() => addSealed(Array.from({ length: MOST_FILES_ADDED + 1 }, () => source)))).toEqual({ code: 'invalid', message: TOO_MANY_FILES })
    // Who may see the client is settled before the category is read.
    expect(await refusal(() => addSealed([source], 'passport', staff, birch))).toMatchObject({ code: 'forbidden' })
    expect(holds(documentsRoot)).toEqual([])
    expect(rows()).toEqual([])
    expect(audits()).toEqual([])
  })

  it('answers with nothing added when no file is given, as a look before the file dialog is shown', async () => {
    expect(await addSealed([])).toEqual({ added: [], skipped: [], cancelled: false })
    expect(MOST_FILES_ADDED).toBe(500)
  })

  it('takes as many files as one request adds: each is looked at', async () => {
    const answer = await addSealed(Array.from({ length: MOST_FILES_ADDED }, (_, n) => join(downloads, `Gone ${n}.pdf`)))
    expect(answer.added).toEqual([])
    expect(answer.skipped).toHaveLength(MOST_FILES_ADDED)
    expect(new Set(answer.skipped.map((file) => file.reason))).toEqual(new Set([SKIPPED.notFound]))
  })
})

describe('a file that can’t be added sealed', () => {
  it('is skipped in the words adding uses, leaves nothing in the store, and the rest carry on', async () => {
    const aFolder = join(downloads, 'Scans')
    mkdirSync(aFolder)
    const aLink = join(downloads, 'Shortcut to passport.pdf')
    symlinkSync(download('Passport.pdf'), aLink)
    const tooLarge = download('Archive.zip', '')
    truncateSync(tooLarge, MAX_DOCUMENT_BYTES + 1)
    mkdirSync(join(dataRoot, 'logs'))
    writeFileSync(join(dataRoot, 'logs', 'app.log'), 'a line')
    // The app's own data, reached through a linked folder: it is known by where it really is.
    symlinkSync(join(dataRoot, 'logs'), join(downloads, 'Old logs'), 'dir')
    const given = [join(downloads, 'Gone.pdf'), aFolder, aLink, tooLarge, join(dataRoot, 'logs', 'app.log'), join(downloads, 'Old logs', 'app.log'), download('Passport.lnk'), download('~$Passport.docx'), download('Licence.pdf')]

    const answer = await addSealed(given)

    expect(answer.skipped).toEqual([
      { name: 'Gone.pdf', reason: SKIPPED.notFound },
      { name: 'Scans', reason: SKIPPED.notAFile },
      { name: 'Shortcut to passport.pdf', reason: SKIPPED.notAFile },
      { name: 'Archive.zip', reason: SKIPPED.tooLarge },
      { name: 'app.log', reason: SKIPPED.appData },
      { name: 'app.log', reason: SKIPPED.appData },
      { name: 'Passport.lnk', reason: SKIPPED.notKept },
      { name: '~$Passport.docx', reason: SKIPPED.notKept }
    ])
    expect(answer.added.map((file) => file.fileName)).toEqual(['Licence.pdf'])
    expect(holds(documentsRoot)).toEqual(['CL0041/Licence.pdf'])
    expect(documents()).toHaveLength(1)
  })

  it('is skipped in the store’s own words when the store refuses it: with no key for the documents, nothing is kept plain', async () => {
    setDocumentsKey(null)
    const answer = await addSealed([download('Passport.pdf')])
    expect(answer.added).toEqual([])
    expect(answer.skipped).toEqual([{ name: 'Passport.pdf', reason: expect.stringContaining('database key') }])
    expect(holds(documentsRoot)).toEqual([])
    expect(rows()).toEqual([])
  })

  it('is skipped with the system’s code alone when the store fails on it in any other way', async () => {
    // The client's folder of the store can't be made: a file has its name.
    writeFileSync(join(documentsRoot, 'CL0041'), 'in the way')
    const answer = await addSealed([download('Passport.pdf')])
    expect(answer.skipped).toEqual([{ name: 'Passport.pdf', reason: expect.stringMatching(/^The file couldn’t be copied in \((EEXIST|ENOTDIR)\)\.$/) }])
    expect(JSON.stringify(answer)).not.toContain(scratch)
    expect(rows()).toEqual([])
  })

  it.each<[string, string]>([
    ['its document can’t be recorded', "CREATE TEMP TRIGGER no_document BEFORE INSERT ON documents BEGIN SELECT RAISE(ABORT, 'no record just now'); END"],
    ['its own record can’t be written', "CREATE TEMP TRIGGER no_file BEFORE INSERT ON client_files BEGIN SELECT RAISE(ABORT, 'no record just now'); END"],
    ['the history can’t be written', "CREATE TEMP TRIGGER no_entry BEFORE INSERT ON audit_log WHEN NEW.action = 'files.add' BEGIN SELECT RAISE(ABORT, 'no entry just now'); END"]
  ])('is taken out of the store again, with nothing recorded, when %s', async (_how, trigger) => {
    db.exec(trigger)
    const answer = await addSealed([download('Passport.pdf')])
    expect(answer).toEqual({ added: [], skipped: [{ name: 'Passport.pdf', reason: SKIPPED.notRecorded }], cancelled: false })
    expect(store.discarded).toEqual(['Passport.pdf'])
    expect(holds(documentsRoot)).toEqual([])
    expect(documents()).toEqual([])
    expect(rows()).toEqual([])
    expect(audits()).toEqual([])
  })

  it('is no longer waited for when the disk stops answering, and what the store then keeps is taken out again', async () => {
    let reached = (): void => undefined
    let letGo = (): void => undefined
    const atTheStore = new Promise<void>((resolve) => (reached = resolve))
    store.hold = { reached: () => reached(), until: new Promise<void>((resolve) => (letGo = resolve)) }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    let answered = false
    const answering = addSealed([download('Passport.pdf')]).finally(() => (answered = true))
    await atTheStore
    // Twice a copy's time, since the file is read twice: two minutes, and two seconds for each megabyte.
    await vi.advanceTimersByTimeAsync(119_000)
    expect(answered).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    const answer = await answering
    vi.useRealTimers()

    expect(answer).toEqual({ added: [], skipped: [{ name: 'Passport.pdf', reason: 'The file couldn’t be copied in (ETIMEDOUT).' }], cancelled: false })
    expect(rows()).toEqual([])
    // The store has not answered yet, so its copy is still there; once it does, the copy goes.
    expect(holds(documentsRoot)).toEqual(['CL0041/Passport.pdf'])
    letGo()
    await vi.waitFor(() => expect(holds(documentsRoot)).toEqual([]))
    expect(store.discarded).toEqual(['Passport.pdf'])
    expect(documents()).toEqual([])
  })
})

describe('adding a file to a folder, beside it', () => {
  it('still answers the sub-folder each file went in, and names a sealed file of the same content with no sub-folder', async () => {
    await addSealed([download('Passport.pdf')])
    const sealed = rows()[0]?.id

    const answer = await addFiles(db, staff, { clientId: alder }, [download('Passport copy.pdf')], 'app', { root: place, dataRoot }, NOW)

    const already = { here: [{ id: sealed, fileName: 'Passport.pdf', subFolder: null }], hereMore: 0, elsewhere: [], elsewhereMore: 0, hidden: 0 }
    expect(answer.added).toEqual([{ id: expect.any(Number), fileName: 'Passport copy.pdf', subFolder: 'General', sizeBytes: Buffer.byteLength(CONTENT), already }])
  })
})
