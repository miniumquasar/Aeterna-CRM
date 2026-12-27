/**
 * P11.44a: what the index writes when a file is sealed and unsealed
 * (src/main/files/index-store.ts; 08 §5.5; docs/05_Schema.md §6.7.5): a
 * record sealed when its file is moved into the encrypted store, made a
 * present file's again when the file is put back, and a sealed record for a
 * stored document that has none.
 *
 * Clients, files, documents and fingerprints are made up.
 */
import { describe, expect, it } from 'vitest'
import { ensureFolderRow } from '@main/files/folders'
import { fileIndex, IndexRefusal, type FileFacts, type StoredDocument } from '@main/files/index-store'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const FOUND = new Date('2026-12-26T09:30:00.000Z')
const LATER = new Date('2026-12-27T14:00:00.000Z')
const LATER_STILL = new Date('2026-12-29T08:15:00.000Z')
const at = (when: Date): string => when.toISOString()

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const FACTS: FileFacts = { size: 48_213, modifiedAt: '2026-11-02T16:40:12.000Z', fileId: '2049:918273' }
const partner = actorFor('partner')
const staff = actorFor('staff')

type Row = Record<string, unknown>

function setUp() {
  const { db } = createTestDb()
  const alder = addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
  const birch = addClient(db, { code: 'CL0042', name: 'Birchwood Dental LLP' })
  const alderFolder = ensureFolderRow(db, alder, null, FOUND).id
  const birchFolder = ensureFolderRow(db, birch, null, FOUND).id
  const stored = (id: number): Row => db.prepare('SELECT * FROM client_files WHERE id = ?').get(id) as Row
  const all = (): Row[] => db.prepare('SELECT * FROM client_files ORDER BY id').all() as Row[]
  /** A stored document of Alder's, as the documents store records one. */
  const document = (name = 'Passport.pdf'): number =>
    Number(db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (?, ?, ?, 'identity', 2048, 1)").run(alder, name, `CL0041/${name}`).lastInsertRowid)
  return { db, index: fileIndex(db), alderFolder, birchFolder, stored, all, document }
}

describe('sealing a file’s record', () => {
  it('names the stored document the file became, takes its name, and keeps the folders of its place, its tags, its note and who added it', () => {
    const { db, alderFolder, stored, document } = setUp()
    const id = fileIndex(db, staff.id).insertAdded({ folderId: alderFolder, relPath: 'General/ID/Passport.pdf' }, FACTS, SHA_A, 'app', FOUND)
    fileIndex(db, staff.id).setNote(id, 'Certified copy', FOUND)
    const vat = Number(db.prepare("SELECT id FROM file_tags WHERE name = 'VAT'").pluck().get())
    db.prepare('INSERT INTO client_file_tags (file_id, tag_id, created_at) VALUES (?, ?, ?)').run(id, vat, at(FOUND))
    const before = stored(id)
    const doc = document('Passport (2).pdf')

    expect(fileIndex(db, partner.id).markSealed(id, { documentId: doc, fileName: 'Passport (2).pdf', size: 51_000, sha256: SHA_B }, LATER)).toBe(true)

    expect(stored(id)).toEqual({
      ...before,
      state: 'sealed',
      document_id: doc,
      file_name: 'Passport (2).pdf',
      rel_path: 'General/ID/Passport (2).pdf',
      size_bytes: 51_000,
      sha256: SHA_B,
      // The ID was the plain file's, which is no longer in the folder.
      os_file_id: null,
      updated_at: at(LATER),
      updated_by: partner.id
    })
    expect(before).toMatchObject({ note: 'Certified copy', added_by: staff.id, source: 'app', modified_at: FACTS.modifiedAt, os_file_id: FACTS.fileId, last_seen_at: at(FOUND), created_at: at(FOUND) })
    expect(db.prepare('SELECT tag_id FROM client_file_tags WHERE file_id = ?').pluck().all(id)).toEqual([vat])
  })

  it('takes a record a scan has just called missing: the file is out of its folder while it is being sealed', () => {
    const { index, alderFolder, stored, document } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, null, FOUND)
    index.markMissing(id, LATER)

    expect(index.markSealed(id, { documentId: document(), fileName: 'Passport.pdf', size: 48_213, sha256: SHA_A }, LATER_STILL)).toBe(true)

    expect(stored(id)).toMatchObject({ state: 'sealed', missing_since: null, rel_path: 'Passport.pdf', sha256: SHA_A, updated_at: at(LATER_STILL), updated_by: null })
  })

  it('seals nothing that is sealed already, or that isn’t there', () => {
    const { index, alderFolder, all, document } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    index.markSealed(id, { documentId: document(), fileName: 'Passport.pdf', size: 48_213, sha256: SHA_A }, LATER)
    const before = all()
    const other = document('Other.pdf')

    expect(index.markSealed(id, { documentId: other, fileName: 'Other.pdf', size: 1, sha256: SHA_B }, LATER_STILL)).toBe(false)
    expect(index.markSealed(9_999, { documentId: other, fileName: 'Other.pdf', size: 1, sha256: SHA_B }, LATER_STILL)).toBe(false)

    expect(all()).toEqual(before)
  })

  it('refuses a name the table can’t hold, in plain words, and changes nothing', () => {
    const { index, alderFolder, stored, document } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'General/Passport.pdf' }, FACTS, SHA_A, FOUND)
    const before = stored(id)
    const doc = document()

    for (const fileName of ['ID/Passport.pdf', '   ']) {
      expect(() => index.markSealed(id, { documentId: doc, fileName, size: 1, sha256: SHA_A }, LATER)).toThrow(IndexRefusal)
    }
    expect(stored(id)).toEqual(before)
  })

  it('gives its place up: a new file can have the place it was sealed from', () => {
    const { index, alderFolder, document } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    index.markSealed(id, { documentId: document(), fileName: 'Passport.pdf', size: 48_213, sha256: SHA_A }, LATER)

    expect(index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_B, LATER_STILL)).toBeGreaterThan(id)
    expect(index.presentIn(alderFolder).map((file) => file.sha256)).toEqual([SHA_B])
  })
})

describe('unsealing a file’s record', () => {
  it('makes it a present file’s again at the place it now has, with what a look at the new file gave and no stored document', () => {
    const { db, index, alderFolder, stored, document } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'General/Passport.pdf' }, FACTS, SHA_A, FOUND)
    const doc = document()
    index.markSealed(id, { documentId: doc, fileName: 'Passport.pdf', size: 48_213, sha256: SHA_A }, LATER)
    const before = stored(id)
    const facts: FileFacts = { size: 48_300, modifiedAt: '2026-12-29T08:15:00.000Z', fileId: '2049:555001' }

    expect(fileIndex(db, staff.id).markUnsealed(id, { folderId: alderFolder, relPath: 'Engagement and letters/Passport (2).pdf' }, facts, SHA_B, LATER_STILL)).toBe(true)

    expect(stored(id)).toEqual({
      ...before,
      state: 'present',
      document_id: null,
      rel_path: 'Engagement and letters/Passport (2).pdf',
      file_name: 'Passport (2).pdf',
      size_bytes: 48_300,
      modified_at: '2026-12-29T08:15:00.000Z',
      os_file_id: '2049:555001',
      sha256: SHA_B,
      last_seen_at: at(LATER_STILL),
      updated_at: at(LATER_STILL),
      updated_by: staff.id
    })
    // The record no longer goes with the stored document: taking the document out of the store leaves it.
    db.prepare('DELETE FROM documents WHERE id = ?').run(doc)
    expect(stored(id)).toMatchObject({ state: 'present', document_id: null })
  })

  it('goes to another folder when the place is there, and takes no time, ID or fingerprint where none was read', () => {
    const { index, alderFolder, birchFolder, stored, document } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    index.markSealed(id, { documentId: document(), fileName: 'Passport.pdf', size: 48_213, sha256: SHA_A }, LATER)

    expect(index.markUnsealed(id, { folderId: birchFolder, relPath: 'Passport.pdf' }, { size: 7, modifiedAt: null, fileId: null }, null, LATER_STILL)).toBe(true)

    expect(stored(id)).toMatchObject({ folder_id: birchFolder, size_bytes: 7, modified_at: null, os_file_id: null, sha256: null, updated_by: null })
  })

  it('unseals nothing that is not sealed, or that isn’t there', () => {
    const { index, alderFolder, all } = setUp()
    const present = index.insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, FACTS, SHA_A, FOUND)
    const gone = index.insertFound({ folderId: alderFolder, relPath: 'B.pdf' }, FACTS, SHA_B, FOUND)
    index.markMissing(gone, LATER)
    const before = all()

    for (const id of [present, gone, 9_999]) expect(index.markUnsealed(id, { folderId: alderFolder, relPath: 'C.pdf' }, FACTS, SHA_A, LATER_STILL)).toBe(false)

    expect(all()).toEqual(before)
  })

  it('refuses a place a present record holds, and one the table can’t hold, and leaves the record sealed', () => {
    const { index, alderFolder, stored, document } = setUp()
    index.insertFound({ folderId: alderFolder, relPath: 'General/Passport.pdf' }, FACTS, SHA_B, FOUND)
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    index.markSealed(id, { documentId: document(), fileName: 'Passport.pdf', size: 48_213, sha256: SHA_A }, LATER)
    const before = stored(id)

    const refusal = (relPath: string): unknown => {
      try {
        index.markUnsealed(id, { folderId: alderFolder, relPath }, FACTS, SHA_A, LATER_STILL)
      } catch (err) {
        return err instanceof IndexRefusal ? err.reason : err
      }
      return 'taken'
    }
    expect(refusal('General/Passport.pdf')).toBe('place_taken')
    expect(refusal('../Passport.pdf')).toBe('not_indexable')
    expect(stored(id)).toEqual(before)
  })
})

describe('a stored document that has no record', () => {
  const ofDocument = (documentId: number, more: Partial<StoredDocument> = {}): StoredDocument => ({ documentId, fileName: 'Passport.pdf', size: 2_048, sha256: null, note: null, addedBy: null, addedAt: at(FOUND), ...more })

  it('is given a sealed record at the top of its client’s folder, added when and by whom the document was stored', () => {
    const { db, alderFolder, stored, document } = setUp()
    const doc = document('Driving licence.pdf')

    const id = fileIndex(db, partner.id).insertSealed(alderFolder, ofDocument(doc, { fileName: 'Driving licence.pdf', sha256: SHA_A, note: 'Both sides', addedBy: staff.id }), 'app', LATER)

    expect(stored(id)).toEqual({
      id,
      folder_id: alderFolder,
      rel_path: 'Driving licence.pdf',
      file_name: 'Driving licence.pdf',
      size_bytes: 2_048,
      modified_at: null,
      os_file_id: null,
      sha256: SHA_A,
      state: 'sealed',
      missing_since: null,
      source: 'app',
      document_id: doc,
      note: 'Both sides',
      added_by: staff.id,
      last_seen_at: null,
      created_at: at(FOUND),
      updated_at: at(LATER),
      created_by: partner.id,
      updated_by: partner.id
    })
  })

  it('says where the document came from, and is by nobody when no person asked for it', () => {
    const { index, alderFolder, stored, document } = setUp()
    const id = index.insertSealed(alderFolder, ofDocument(document('VAT return receipt.txt'), { fileName: 'VAT return receipt.txt' }), 'generated', LATER)
    expect(stored(id)).toMatchObject({ source: 'generated', added_by: null, created_by: null, updated_by: null, sha256: null, note: null })
  })

  it('blocks no file of the same name in the folder, and is not held up by one', () => {
    const { index, alderFolder, document } = setUp()
    const present = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    const sealed = index.insertSealed(alderFolder, ofDocument(document()), 'app', LATER)
    const again = index.insertSealed(alderFolder, ofDocument(document('Passport (2).pdf')), 'app', LATER)
    expect(new Set([present, sealed, again]).size).toBe(3)
    expect(index.presentIn(alderFolder).map((file) => file.id)).toEqual([present])
  })

  it('refuses a name the table can’t hold, in plain words, and records nothing', () => {
    const { index, alderFolder, all, document } = setUp()
    const doc = document()
    for (const fileName of ['ID/Passport.pdf', '   ']) expect(() => index.insertSealed(alderFolder, ofDocument(doc, { fileName }), 'app', LATER)).toThrow(IndexRefusal)
    expect(all()).toEqual([])
  })
})
