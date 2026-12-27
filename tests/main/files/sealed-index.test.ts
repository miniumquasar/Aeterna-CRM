/**
 * P11.47: every stored document is in the index as a sealed file
 * (reconcileSealed(), src/main/files/sealed-index.ts; 08 §5.5;
 * docs/04_TRD.md §9.19), and a client's list of files brings the index into
 * line before it reads (listClientFiles(), src/main/files/listing.ts).
 *
 * Documents come into the store through the Documents tab and from the app
 * itself, and the store tells nobody. Each is given a sealed record at the
 * top of its client's folder; a record follows its document's name and note;
 * nothing else is changed, nothing is removed, and no disk is read.
 *
 * P11.47b: asked of one client, the two questions start from that client's
 * documents by their index and read no table whole, so a list's cost grows
 * with the client's documents and not with the practice's.
 *
 * A real database, and the documents store's own steps to store, rename and
 * delete (with the app's own encryption, in a scratch folder). Clients,
 * people, names and content are made up.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '@main/db/connection'
import type { ChangeDeps } from '@main/files/change'
import { listClientFiles } from '@main/files/listing'
import { MARKER_FILE } from '@main/files/location'
import { sealFiles } from '@main/files/seal'
import { reconcileSealed, sealedQuestions } from '@main/files/sealed-index'
import { addDocuments, deleteDocument, setDocumentsKey, storeGeneratedDocument, updateDocument, type DocumentDeps } from '@main/records/comms/documents'
import type { CommsPlatform } from '@main/records/comms/platform'
import type { DocumentCategory } from '@shared/domain/comms'
import type { Actor } from '@shared/domain/roles'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'

type Row = Record<string, unknown>

const MADE = '2026-12-01T09:00:00.000Z'
const STORED = new Date('2026-12-10T11:30:00.000Z')
const NOW = new Date('2026-12-27T19:15:40.500Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const partner = actorFor('partner')
const staff = actorFor('staff')

let scratch = ''
let place = ''
let dataRoot = ''
let documentsRoot = ''
let db: Db
let alder = 0
let birch = 0
let alderFolder = 0
let chosen = 0

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-sealed-index-')))
  place = join(scratch, 'Client folders')
  dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  documentsRoot = join(dataRoot, 'documents')
  for (const dir of [join(place, ALDER, 'Accounts'), join(scratch, 'inbox'), documentsRoot]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(place, MARKER_FILE), '{}')
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  alderFolder = Number(db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)').run(alder, ALDER, MADE).lastInsertRowid)
  setDocumentsKey(TEST_DB_KEY)
})

afterEach(() => {
  vi.restoreAllMocks()
  setDocumentsKey(undefined)
  rmSync(scratch, { recursive: true, force: true })
})

const own = (platform: Partial<CommsPlatform> = {}): DocumentDeps => ({ documentsRoot, dataRoot, platform: platform as CommsPlatform })
/** A document a person stores through the Documents tab: its id. */
async function storedDocument(name: string, options: { clientId?: number; who?: Actor; category?: DocumentCategory; content?: string } = {}): Promise<number> {
  const source = join(scratch, 'inbox', `${++chosen}`, name)
  mkdirSync(join(scratch, 'inbox', `${chosen}`))
  writeFileSync(source, options.content ?? `made-up content of ${name}`)
  const request = { clientId: options.clientId ?? alder, category: options.category ?? 'accounts' }
  const answer = await addDocuments(db, options.who ?? staff, request, own({ chooseDocuments: async () => [source] }), STORED)
  if (answer.added.length !== 1) throw new Error(`The document was not stored: ${answer.skipped[0]?.reason}`)
  return answer.added[0]?.id as number
}
/** A receipt the app makes itself: its id. */
function generated(name = 'VAT return receipt 2026-09-30.txt', clientId = alder): number {
  const receipt = { clientId, fileName: name, content: 'A made-up receipt.', category: 'vat' as const, note: 'Filed through the HMRC API.' }
  return storeGeneratedDocument(db, partner, receipt, documentsRoot, STORED).id
}
const records = (): Row[] => db.prepare('SELECT * FROM client_files ORDER BY id').all() as Row[]
const recordOf = (documentId: number): Row => db.prepare('SELECT * FROM client_files WHERE document_id = ?').get(documentId) as Row
const auditCount = (): number => Number(db.prepare('SELECT count(*) FROM audit_log').pluck().get())
const changeDeps: ChangeDeps = { place: async () => ({ root: place }), documents: () => own() }

describe('a stored document with no record', () => {
  it('is given a sealed one at the top of its client’s folder, as whoever stored it added it, when they stored it', async () => {
    const id = await storedDocument('Accounts 2026.pdf', { content: 'A made-up set of accounts.' })
    db.prepare("UPDATE documents SET note = 'Signed by both directors' WHERE id = ?").run(id)
    const audited = auditCount()

    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 1, followed: 0, refused: 0 })

    expect(records()).toEqual([
      {
        id: expect.any(Number),
        folder_id: alderFolder,
        rel_path: 'Accounts 2026.pdf',
        file_name: 'Accounts 2026.pdf',
        size_bytes: 26,
        modified_at: null,
        os_file_id: null,
        // The content is not read: a document stored before the index knew of it has no fingerprint there.
        sha256: null,
        state: 'sealed',
        missing_since: null,
        source: 'app',
        document_id: id,
        note: 'Signed by both directors',
        added_by: staff.id,
        last_seen_at: null,
        created_at: STORED.toISOString(),
        updated_at: NOW.toISOString(),
        // The record is the app's own bookkeeping, by nobody, and not on the client's history: the document's own entry is.
        created_by: null,
        updated_by: null
      }
    ])
    expect(auditCount()).toBe(audited)
  })

  it('is marked as made by the app where the app made it', async () => {
    const receipt = generated()
    const letter = await storedDocument('Letter.pdf')
    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 2, followed: 0, refused: 0 })
    expect([recordOf(receipt).source, recordOf(letter).source]).toEqual(['generated', 'app'])
    expect(recordOf(receipt)).toMatchObject({ file_name: 'VAT return receipt 2026-09-30.txt', note: 'Filed through the HMRC API.', added_by: partner.id })
  })

  it('is told apart by the newest entry for its id: an id is given again once its document is deleted', async () => {
    const receipt = generated()
    deleteDocument(db, partner, { id: receipt }, own(), STORED)
    // The next document stored takes the id the receipt had.
    const letter = await storedDocument('Letter.pdf')
    expect(letter).toBe(receipt)
    reconcileSealed(db, alder, NOW)
    expect(recordOf(letter).source).toBe('app')

    deleteDocument(db, partner, { id: letter }, own(), STORED)
    expect(records()).toEqual([])
    expect(generated('VAT return receipt 2026-12-31.txt')).toBe(letter)
    reconcileSealed(db, alder, NOW)
    expect(recordOf(letter).source).toBe('generated')
  })

  it('is given its record once: a second look changes nothing', async () => {
    await storedDocument('Accounts 2026.pdf')
    reconcileSealed(db, alder, NOW)
    const before = records()
    // Where the index already agrees with the store, no change is begun: a list costs two questions and no more.
    const change = vi.spyOn(db, 'transaction')

    expect(reconcileSealed(db, alder, new Date('2026-12-28T08:00:00.000Z'))).toEqual({ added: 0, followed: 0, refused: 0 })
    expect(change).not.toHaveBeenCalled()
    expect(records()).toEqual(before)
  })

  it('is looked for in one client’s documents when a client is named, and in every client’s when none is', async () => {
    const ours = await storedDocument('Accounts 2026.pdf')
    const theirs = await storedDocument('Bank letter.pdf', { clientId: birch, who: partner })

    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 1, followed: 0, refused: 0 })
    expect(records().map((row) => row.document_id)).toEqual([ours])

    // Birch has no folder's record yet: it is made, with no folder on any disk, so that the document has a place in the list.
    expect(reconcileSealed(db, null, NOW)).toEqual({ added: 1, followed: 0, refused: 0 })
    const folder = db.prepare('SELECT id, folder_name, made_at, created_at FROM file_folders WHERE client_id = ?').get(birch) as { id: number; folder_name: string; made_at: string | null; created_at: string }
    expect(folder).toMatchObject({ folder_name: 'CL0042 Birch Bakery Ltd', made_at: null, created_at: NOW.toISOString() })
    expect(recordOf(theirs)).toMatchObject({ folder_id: folder.id, state: 'sealed', rel_path: 'Bank letter.pdf', added_by: partner.id })
    expect(reconcileSealed(db)).toEqual({ added: 0, followed: 0, refused: 0 })

    // A document of Birch's renamed since: a look at Alder's leaves its record alone, and a look at every client's follows it.
    updateDocument(db, partner, { id: theirs, values: { fileName: 'Bank letter of 3 December.pdf' } }, own(), STORED)
    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 0, followed: 0, refused: 0 })
    expect(recordOf(theirs)).toMatchObject({ file_name: 'Bank letter.pdf' })
    expect(reconcileSealed(db, null, NOW)).toEqual({ added: 0, followed: 1, refused: 0 })
    expect(recordOf(theirs)).toMatchObject({ file_name: 'Bank letter of 3 December.pdf' })
  })
})

describe('a sealed record', () => {
  it('that sealing made is left as it is: its document has it already', async () => {
    writeFileSync(join(place, ALDER, 'Accounts', 'Accounts 2026.pdf'), 'A made-up set of accounts.')
    const id = Number(db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, 'Accounts/Accounts 2026.pdf', 'Accounts 2026.pdf', 26)").run(alderFolder).lastInsertRowid)
    expect((await sealFiles(db, staff, { ids: [id] }, changeDeps, STORED)).sealed).toHaveLength(1)
    const before = records()

    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 0, followed: 0, refused: 0 })
    expect(records()).toEqual(before)
    expect(before[0]).toMatchObject({ id, state: 'sealed', rel_path: 'Accounts/Accounts 2026.pdf', source: 'folder' })
  })

  it('takes the name and the note its document was given since, and keeps the folders of its place and its tags', async () => {
    writeFileSync(join(place, ALDER, 'Accounts', 'Scan 0001.pdf'), 'A made-up set of accounts.')
    const id = Number(db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, 'Accounts/Scan 0001.pdf', 'Scan 0001.pdf', 26)").run(alderFolder).lastInsertRowid)
    await sealFiles(db, staff, { ids: [id] }, changeDeps, STORED)
    const vat = Number(db.prepare("SELECT id FROM file_tags WHERE name = 'VAT'").pluck().get())
    db.prepare('INSERT INTO client_file_tags (file_id, tag_id, created_at) VALUES (?, ?, ?)').run(id, vat, MADE)
    const documentId = Number(db.prepare('SELECT document_id FROM client_files WHERE id = ?').pluck().get(id))
    const other = await storedDocument('Letter.pdf')
    reconcileSealed(db, alder, STORED)
    const untouched = recordOf(other)

    updateDocument(db, partner, { id: documentId, values: { fileName: 'Accounts 2026.pdf', note: 'Final, as filed' } }, own(), STORED)
    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 0, followed: 1, refused: 0 })

    expect(recordOf(documentId)).toMatchObject({ id, state: 'sealed', file_name: 'Accounts 2026.pdf', rel_path: 'Accounts/Accounts 2026.pdf', note: 'Final, as filed', updated_at: NOW.toISOString() })
    expect(db.prepare('SELECT tag_id FROM client_file_tags WHERE file_id = ?').pluck().all(id)).toEqual([vat])
    expect(recordOf(other)).toEqual(untouched)

    // A note alone, and a note taken away, are followed too.
    updateDocument(db, partner, { id: documentId, values: { note: null } }, own(), STORED)
    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 0, followed: 1, refused: 0 })
    expect(recordOf(documentId)).toMatchObject({ file_name: 'Accounts 2026.pdf', note: null })
  })

  it('goes with its document when the document is deleted: nothing is left to bring into line', async () => {
    const id = await storedDocument('Accounts 2026.pdf')
    reconcileSealed(db, alder, NOW)
    deleteDocument(db, partner, { id }, own(), NOW)
    expect(records()).toEqual([])
    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 0, followed: 0, refused: 0 })
  })
})

describe('the two questions', () => {
  /** The steps the database takes for a question, as it says them. */
  const steps = (sql: string, ...values: number[]): string[] => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values) as Array<{ detail: string }>).map((step) => step.detail)

  it('asked of one client, start from that client’s documents by their index and read no table whole', () => {
    const asked = sealedQuestions(true)
    for (const question of [asked.unlisted, asked.renamed]) {
      const taken = steps(question, alder)
      expect(taken[0]).toMatch(/^SEARCH d USING (COVERING )?INDEX documents_client \(client_id=\?\)$/)
      expect(taken.filter((step) => step.startsWith('SCAN'))).toEqual([])
      // Each document's record is then found by the index on the document a record names.
      expect(taken.filter((step) => /^SEARCH f USING (COVERING )?INDEX client_files_document \(document_id=\?\)$/.test(step))).toHaveLength(1)
    }
  })

  it('asked of every client, take no client and read the tables through', () => {
    const asked = sealedQuestions(false)
    expect(asked.unlisted).not.toContain('?')
    expect(asked.renamed).not.toContain('?')
    expect(steps(asked.unlisted)[0]).toBe('SCAN d')
  })
})

describe('the folders whose records were written', () => {
  it('are told to a caller that asks, and no folder whose records stayed as they were', async () => {
    const ours = await storedDocument('Accounts 2026.pdf')
    await storedDocument('Bank letter.pdf', { clientId: birch, who: partner })
    const first = new Set<number>()
    reconcileSealed(db, null, NOW, first)
    const birchFolder = Number(db.prepare('SELECT id FROM file_folders WHERE client_id = ?').pluck().get(birch))
    expect([...first].sort((a, b) => a - b)).toEqual([alderFolder, birchFolder].sort((a, b) => a - b))

    // Only Alder's document is renamed since: only Alder's folder is told.
    updateDocument(db, partner, { id: ours, values: { fileName: 'Accounts to 31 March 2026.pdf' } }, own(), STORED)
    const second = new Set<number>()
    reconcileSealed(db, null, NOW, second)
    expect([...second]).toEqual([alderFolder])

    const third = new Set<number>()
    reconcileSealed(db, null, NOW, third)
    expect([...third]).toEqual([])
  })

  it('do not include one whose only document the index could not hold', async () => {
    const odd = await storedDocument('Odd.pdf')
    db.prepare("UPDATE documents SET file_name = 'In a folder/Odd.pdf' WHERE id = ?").run(odd)
    const told = new Set<number>()
    expect(reconcileSealed(db, null, NOW, told)).toEqual({ added: 0, followed: 0, refused: 1 })
    expect([...told]).toEqual([])
  })
})

describe('a name the index can’t hold', () => {
  it('leaves that document, or that record, as it was, and the rest go on', async () => {
    const odd = await storedDocument('Odd.pdf')
    const fine = await storedDocument('Fine.pdf')
    // A name with a folder in it, as no document the app stores has: the index takes one part of a path for a name.
    db.prepare("UPDATE documents SET file_name = 'In a folder/Odd.pdf' WHERE id = ?").run(odd)

    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 1, followed: 0, refused: 1 })
    expect(records().map((row) => row.document_id)).toEqual([fine])

    db.prepare("UPDATE documents SET file_name = 'In a folder/Fine.pdf' WHERE id = ?").run(fine)
    db.prepare("UPDATE documents SET file_name = 'Odd no more.pdf' WHERE id = ?").run(odd)
    expect(reconcileSealed(db, alder, NOW)).toEqual({ added: 1, followed: 0, refused: 1 })
    expect(recordOf(fine)).toMatchObject({ file_name: 'Fine.pdf', rel_path: 'Fine.pdf' })
    expect(recordOf(odd)).toMatchObject({ file_name: 'Odd no more.pdf', state: 'sealed' })
  })

  it('is the only fault that is passed over: any other stops the change whole, and is passed on', async () => {
    await storedDocument('First.pdf')
    await storedDocument('Second.pdf')
    // The second record can't be written.
    db.exec("CREATE TEMP TRIGGER no_second BEFORE INSERT ON client_files WHEN NEW.file_name = 'Second.pdf' BEGIN SELECT RAISE(ABORT, 'no record just now'); END")
    expect(() => reconcileSealed(db, alder, NOW)).toThrow('no record just now')
    expect(records()).toEqual([])
  })
})

describe('a client’s list of files', () => {
  const list = (actor: Actor = staff, clientId = alder) => listClientFiles(db, actor, clientId, { location: { state: 'unset' }, now: NOW })

  it('shows the client’s stored documents as sealed files, each given its record as the list is read', async () => {
    const receipt = generated()
    const letter = await storedDocument('Letter.pdf', { who: partner })

    const listed = list()

    expect(listed.files.map((file) => [file.fileName, file.state, file.source, file.documentId, file.subFolder, file.folder, file.addedBy?.name, file.addedAt])).toEqual([
      ['Letter.pdf', 'sealed', 'app', letter, null, '', 'Pat Partner', STORED.toISOString()],
      ['VAT return receipt 2026-09-30.txt', 'sealed', 'generated', receipt, null, '', 'Pat Partner', STORED.toISOString()]
    ])
    // Written at the time the list was given, and once: a second list reads what the first one wrote.
    expect(records().map((row) => row.updated_at)).toEqual([NOW.toISOString(), NOW.toISOString()])
    const before = records()
    expect(list().files).toEqual(listed.files)
    expect(records()).toEqual(before)
  })

  it('shows a renamed document under its new name', async () => {
    const id = await storedDocument('Scan 0001.pdf')
    expect(list().files.map((file) => file.fileName)).toEqual(['Scan 0001.pdf'])
    updateDocument(db, partner, { id, values: { fileName: 'Engagement letter.pdf' } }, own(), STORED)
    expect(list().files.map((file) => [file.fileName, file.documentId])).toEqual([['Engagement letter.pdf', id]])
  })

  it('looks at that client’s documents alone, and makes no folder’s record for a client with none to list', async () => {
    await storedDocument('Bank letter.pdf', { clientId: birch, who: partner })

    expect(list().files).toEqual([])
    expect(records()).toEqual([])
    // A client with no documents and no folder's record has neither afterwards.
    db.prepare('DELETE FROM file_folders WHERE id = ?').run(alderFolder)
    expect(list()).toMatchObject({ folder: null, files: [] })
    expect(db.prepare('SELECT count(*) FROM file_folders').pluck().get()).toBe(0)

    expect(list(partner, birch).files.map((file) => file.fileName)).toEqual(['Bank letter.pdf'])
  })

  it('is refused for someone who may not see the client before anything is written', async () => {
    await storedDocument('Bank letter.pdf', { clientId: birch, who: partner })
    expect(() => list(staff, birch)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    expect(records()).toEqual([])
  })

  it('writes at the present time when it is given none', async () => {
    await storedDocument('Letter.pdf')
    const before = Date.now()
    listClientFiles(db, staff, alder, { location: { state: 'unset' } })
    const written = Date.parse(String(records()[0]?.updated_at))
    expect(written).toBeGreaterThanOrEqual(before)
    expect(written).toBeLessThanOrEqual(Date.now())
  })
})
