/**
 * P11.22: the index's rows, read and written (src/main/files/index-store.ts;
 * 08 §5.2; docs/05_Schema.md §6.7.5).
 *
 * One module writes `client_files`. A record goes from present to missing and
 * back and nothing a scan writes deletes it; a sealed record is never changed
 * by a scan; a place is held once among a folder's present files, and the
 * table's refusal comes back in plain words.
 *
 * P11.34a: what the index writes for a person: a file the app added, a note,
 * a sealed file's name and note as its stored document has them, and a
 * missing file's record forgotten, with the tags it carried.
 *
 * Clients, files and fingerprints are made up.
 */
import { describe, expect, it } from 'vitest'
import { ensureFolderRow } from '@main/files/folders'
import { fileIndex, fileNameOf, IndexRefusal, type FileFacts } from '@main/files/index-store'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const FOUND = new Date('2026-12-26T09:30:00.000Z')
const LATER = new Date('2026-12-27T14:00:00.000Z')
const LATER_STILL = new Date('2026-12-29T08:15:00.000Z')
const at = (when: Date): string => when.toISOString()

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const FACTS: FileFacts = { size: 48_213, modifiedAt: '2026-11-02T16:40:12.000Z', fileId: '2049:918273' }

interface Stored {
  id: number
  folder_id: number
  rel_path: string
  file_name: string
  size_bytes: number
  modified_at: string | null
  os_file_id: string | null
  sha256: string | null
  state: string
  missing_since: string | null
  source: string
  document_id: number | null
  note: string | null
  added_by: number | null
  last_seen_at: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

function setUp() {
  const { db } = createTestDb()
  const alder = addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
  const birch = addClient(db, { code: 'CL0042', name: 'Birchwood Dental LLP' })
  const alderFolder = ensureFolderRow(db, alder, null, FOUND).id
  const birchFolder = ensureFolderRow(db, birch, null, FOUND).id
  const stored = (id: number): Stored => db.prepare('SELECT * FROM client_files WHERE id = ?').get(id) as Stored
  const all = (): Stored[] => db.prepare('SELECT * FROM client_files ORDER BY id').all() as Stored[]
  /** Seals a record the way sealing will (P11.44): it names the stored document it became. */
  const seal = (id: number): void => {
    const document = db
      .prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (?, 'Passport.pdf', ?, 'identity', 2048, 1)")
      .run(alder, `CL0041/${id}-passport.pdf.enc`).lastInsertRowid
    db.prepare("UPDATE client_files SET state = 'sealed', document_id = ? WHERE id = ?").run(document, id)
  }
  return { db, index: fileIndex(db), alderFolder, birchFolder, stored, all, seal }
}

describe('recording a file a scan found', () => {
  it('writes a present record with what was read, found in the folder and added by nobody', () => {
    const { index, alderFolder, stored } = setUp()

    const id = index.insertFound({ folderId: alderFolder, relPath: 'Accounts/Accounts 2026.pdf' }, FACTS, SHA_A, FOUND)

    expect(stored(id)).toEqual({
      id,
      folder_id: alderFolder,
      rel_path: 'Accounts/Accounts 2026.pdf',
      file_name: 'Accounts 2026.pdf',
      size_bytes: 48_213,
      modified_at: '2026-11-02T16:40:12.000Z',
      os_file_id: '2049:918273',
      sha256: SHA_A,
      state: 'present',
      missing_since: null,
      source: 'folder',
      document_id: null,
      note: null,
      added_by: null,
      last_seen_at: at(FOUND),
      created_at: at(FOUND),
      updated_at: at(FOUND),
      created_by: null,
      updated_by: null
    })
  })

  it('records a file with no ID, no time and no fingerprint yet', () => {
    const { index, alderFolder, stored } = setUp()

    const id = index.insertFound({ folderId: alderFolder, relPath: 'Large scan.pdf' }, { size: 0, modifiedAt: null, fileId: null }, null, FOUND)

    expect(stored(id)).toMatchObject({ rel_path: 'Large scan.pdf', file_name: 'Large scan.pdf', size_bytes: 0, modified_at: null, os_file_id: null, sha256: null, state: 'present' })
  })

  it('says who a change is by when the index is opened for a person', () => {
    const { db, alderFolder, stored } = setUp()
    const partner = actorFor('partner')
    const mine = fileIndex(db, partner.id)

    const id = mine.insertFound({ folderId: alderFolder, relPath: 'Notes.txt' }, FACTS, SHA_A, FOUND)
    mine.markMissing(id, LATER)

    expect(stored(id)).toMatchObject({ created_by: partner.id, updated_by: partner.id, added_by: null })
  })

  it('takes the name from the last part of the place', () => {
    expect(fileNameOf('Accounts/2026/Trial balance.xlsx')).toBe('Trial balance.xlsx')
    expect(fileNameOf('Trial balance.xlsx')).toBe('Trial balance.xlsx')
  })
})

describe('reading the index', () => {
  it('gives a folder’s present files in the order of their places, and nothing of another folder’s', () => {
    const { index, alderFolder, birchFolder } = setUp()
    index.insertFound({ folderId: alderFolder, relPath: 'Tax/SA100.pdf' }, FACTS, SHA_A, FOUND)
    const first = index.insertFound({ folderId: alderFolder, relPath: 'Accounts/Accounts 2026.pdf' }, { size: 10, modifiedAt: null, fileId: null }, null, FOUND)
    index.insertFound({ folderId: birchFolder, relPath: 'Payroll.pdf' }, FACTS, SHA_B, FOUND)

    expect(index.presentIn(alderFolder).map((file) => file.relPath)).toEqual(['Accounts/Accounts 2026.pdf', 'Tax/SA100.pdf'])
    expect(index.presentIn(alderFolder)[0]).toEqual({
      id: first,
      folderId: alderFolder,
      relPath: 'Accounts/Accounts 2026.pdf',
      size: 10,
      modifiedAt: null,
      fileId: null,
      sha256: null,
      state: 'present',
      missingSince: null,
      lastSeenAt: at(FOUND)
    })
    expect(index.presentIn(birchFolder).map((file) => file.relPath)).toEqual(['Payroll.pdf'])
  })

  it('gives the missing files of every folder, apart from the present ones', () => {
    const { index, alderFolder, birchFolder } = setUp()
    const kept = index.insertFound({ folderId: alderFolder, relPath: 'Kept.pdf' }, FACTS, SHA_A, FOUND)
    const gone = index.insertFound({ folderId: alderFolder, relPath: 'Gone.pdf' }, FACTS, SHA_A, FOUND)
    const goneToo = index.insertFound({ folderId: birchFolder, relPath: 'Gone too.pdf' }, FACTS, SHA_B, FOUND)
    index.markMissing(gone, LATER)
    index.markMissing(goneToo, LATER)

    expect(index.missingRows().map((file) => [file.id, file.state, file.missingSince])).toEqual([
      [gone, 'missing', at(LATER)],
      [goneToo, 'missing', at(LATER)]
    ])
    expect(index.presentIn(alderFolder).map((file) => file.id)).toEqual([kept])
    expect(index.presentIn(birchFolder)).toEqual([])
  })

  it('finds present and missing files by their operating-system ID, in any folder', () => {
    const { index, alderFolder, birchFolder } = setUp()
    const present = index.insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, FACTS, SHA_A, FOUND)
    const missing = index.insertFound({ folderId: birchFolder, relPath: 'B.pdf' }, FACTS, SHA_A, FOUND)
    index.insertFound({ folderId: birchFolder, relPath: 'C.pdf' }, { ...FACTS, fileId: '2049:555' }, SHA_B, FOUND)
    index.markMissing(missing, LATER)

    expect(index.byFileId('2049:918273').map((file) => file.id)).toEqual([present, missing])
    expect(index.byFileId('2049:000')).toEqual([])
  })

  it('never gives a sealed record', () => {
    const { index, alderFolder, seal } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    seal(id)

    expect(index.presentIn(alderFolder)).toEqual([])
    expect(index.missingRows()).toEqual([])
    expect(index.byFileId('2049:918273')).toEqual([])
  })
})

describe('what a scan writes to a record', () => {
  it('marks a file seen, and takes the ID read when there is one', () => {
    const { index, alderFolder, stored } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, { ...FACTS, fileId: null }, SHA_A, FOUND)
    const before = stored(id)

    expect(index.markSeen(id, '7:42', LATER)).toBe(true)
    expect(stored(id)).toEqual({ ...before, os_file_id: '7:42', last_seen_at: at(LATER), updated_at: at(LATER) })

    // A read that gave no ID leaves the one on record.
    expect(index.markSeen(id, null, LATER_STILL)).toBe(true)
    expect(stored(id)).toEqual({ ...before, os_file_id: '7:42', last_seen_at: at(LATER_STILL), updated_at: at(LATER_STILL) })
  })

  it('marks a file changed: its new size, time and ID, and no fingerprint until it is read again', () => {
    const { index, alderFolder, stored } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Budget.xlsx' }, FACTS, SHA_A, FOUND)
    const before = stored(id)

    expect(index.markChanged(id, { size: 51_000, modifiedAt: '2026-12-27T13:58:02.000Z', fileId: '2049:918299' }, LATER)).toBe(true)

    expect(stored(id)).toEqual({ ...before, size_bytes: 51_000, modified_at: '2026-12-27T13:58:02.000Z', os_file_id: '2049:918299', sha256: null, last_seen_at: at(LATER), updated_at: at(LATER) })
  })

  it('marks a file moved: within its folder, and to another client’s folder, with its fingerprint kept', () => {
    const { index, alderFolder, birchFolder, stored } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Accounts 2026.pdf' }, FACTS, SHA_A, FOUND)
    const before = stored(id)

    expect(index.markMoved(id, { folderId: alderFolder, relPath: 'Accounts/Accounts 2026 (signed).pdf' }, FACTS, LATER)).toBe(true)
    expect(stored(id)).toEqual({ ...before, rel_path: 'Accounts/Accounts 2026 (signed).pdf', file_name: 'Accounts 2026 (signed).pdf', last_seen_at: at(LATER), updated_at: at(LATER) })

    expect(index.markMoved(id, { folderId: birchFolder, relPath: 'Misfiled.pdf' }, { ...FACTS, fileId: null }, LATER_STILL)).toBe(true)
    expect(stored(id)).toEqual({ ...before, folder_id: birchFolder, rel_path: 'Misfiled.pdf', file_name: 'Misfiled.pdf', last_seen_at: at(LATER_STILL), updated_at: at(LATER_STILL) })
  })

  it('marks a file missing once, and keeps the time it was first not found', () => {
    const { index, alderFolder, stored } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Gone.pdf' }, FACTS, SHA_A, FOUND)
    const before = stored(id)

    expect(index.markMissing(id, LATER)).toBe(true)
    expect(stored(id)).toEqual({ ...before, state: 'missing', missing_since: at(LATER), updated_at: at(LATER) })

    expect(index.markMissing(id, LATER_STILL)).toBe(false)
    expect(stored(id)).toMatchObject({ missing_since: at(LATER), updated_at: at(LATER) })
  })

  it('marks a missing file back, at the place it is in now', () => {
    const { index, alderFolder, stored } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Lost and found.pdf' }, FACTS, SHA_A, FOUND)
    index.markMissing(id, LATER)
    const before = stored(id)

    expect(index.markBack(id, { folderId: alderFolder, relPath: 'Tax/Lost and found.pdf' }, { ...FACTS, fileId: '2049:77' }, LATER_STILL)).toBe(true)

    expect(stored(id)).toEqual({
      ...before,
      state: 'present',
      missing_since: null,
      rel_path: 'Tax/Lost and found.pdf',
      file_name: 'Lost and found.pdf',
      os_file_id: '2049:77',
      last_seen_at: at(LATER_STILL),
      updated_at: at(LATER_STILL)
    })
  })

  it('sets a present file’s fingerprint once it has been read', () => {
    const { index, alderFolder, stored } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, FACTS, null, FOUND)
    const before = stored(id)

    expect(index.setFingerprint(id, SHA_B, LATER)).toBe(true)

    expect(stored(id)).toEqual({ ...before, sha256: SHA_B, updated_at: at(LATER) })
    expect(() => index.setFingerprint(id, 'not a fingerprint', LATER)).toThrow(/CHECK constraint failed/)
  })

  it('writes only to a record in the state the change is for', () => {
    const { index, alderFolder, stored } = setUp()
    const present = index.insertFound({ folderId: alderFolder, relPath: 'Present.pdf' }, FACTS, SHA_A, FOUND)
    const missing = index.insertFound({ folderId: alderFolder, relPath: 'Missing.pdf' }, FACTS, SHA_A, FOUND)
    index.markMissing(missing, FOUND)
    const before = [stored(present), stored(missing)]

    // A missing file is not seen, changed, moved or read; a present one is not back.
    expect(index.markSeen(missing, '1:1', LATER)).toBe(false)
    expect(index.markChanged(missing, FACTS, LATER)).toBe(false)
    expect(index.markMoved(missing, { folderId: alderFolder, relPath: 'Elsewhere.pdf' }, FACTS, LATER)).toBe(false)
    expect(index.setFingerprint(missing, SHA_B, LATER)).toBe(false)
    expect(index.markBack(present, { folderId: alderFolder, relPath: 'Elsewhere.pdf' }, FACTS, LATER)).toBe(false)
    // And a record that isn't there takes nothing.
    expect(index.markSeen(9_999, null, LATER)).toBe(false)

    expect([stored(present), stored(missing)]).toEqual(before)
  })

  it('changes nothing of a sealed record', () => {
    const { index, alderFolder, stored, seal } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    seal(id)
    const before = stored(id)

    expect(index.markSeen(id, '1:1', LATER)).toBe(false)
    expect(index.markChanged(id, FACTS, LATER)).toBe(false)
    expect(index.markMoved(id, { folderId: alderFolder, relPath: 'Elsewhere.pdf' }, FACTS, LATER)).toBe(false)
    expect(index.markMissing(id, LATER)).toBe(false)
    expect(index.markBack(id, { folderId: alderFolder, relPath: 'Elsewhere.pdf' }, FACTS, LATER)).toBe(false)
    expect(index.setFingerprint(id, SHA_B, LATER)).toBe(false)

    expect(stored(id)).toEqual(before)
  })

  it('leaves who last changed the record alone when it only records a sighting or a fingerprint', () => {
    const { db, alderFolder, stored } = setUp()
    const partner = actorFor('partner')
    const id = fileIndex(db, partner.id).insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, FACTS, null, FOUND)
    const scan = fileIndex(db)

    scan.markSeen(id, null, LATER)
    scan.setFingerprint(id, SHA_A, LATER)
    expect(stored(id).updated_by).toBe(partner.id)

    scan.markChanged(id, FACTS, LATER_STILL)
    expect(stored(id).updated_by).toBeNull()
  })

  it('deletes no record, whatever a scan writes', () => {
    const { index, alderFolder, birchFolder, all } = setUp()
    const a = index.insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, FACTS, SHA_A, FOUND)
    const b = index.insertFound({ folderId: alderFolder, relPath: 'B.pdf' }, FACTS, SHA_B, FOUND)

    index.markSeen(a, null, LATER)
    index.markChanged(a, FACTS, LATER)
    index.markMoved(a, { folderId: birchFolder, relPath: 'A.pdf' }, FACTS, LATER)
    index.markMissing(a, LATER)
    index.markBack(a, { folderId: alderFolder, relPath: 'A.pdf' }, FACTS, LATER)
    index.setFingerprint(a, SHA_A, LATER)
    index.markMissing(b, LATER)

    expect(all().map((row) => [row.id, row.state])).toEqual([
      [a, 'present'],
      [b, 'missing']
    ])
  })
})

describe('a place the index refuses', () => {
  const refusalOf = (work: () => unknown): string | null => {
    try {
      work()
      return null
    } catch (err) {
      if (err instanceof IndexRefusal) return err.reason
      throw err
    }
  }

  it('refuses a new record at a place a present record of the folder holds, in plain words that name no file', () => {
    const { index, alderFolder, birchFolder, all } = setUp()
    index.insertFound({ folderId: alderFolder, relPath: 'Accounts/Accounts 2026.pdf' }, FACTS, SHA_A, FOUND)

    let refusal: unknown
    try {
      index.insertFound({ folderId: alderFolder, relPath: 'Accounts/Accounts 2026.pdf' }, FACTS, SHA_B, LATER)
    } catch (err) {
      refusal = err
    }

    expect(refusal).toBeInstanceOf(IndexRefusal)
    expect((refusal as IndexRefusal).reason).toBe('place_taken')
    expect((refusal as IndexRefusal).message).toBe('Another file’s record already has that place in the folder.')
    expect(all()).toHaveLength(1)
    // The same place in another client's folder is free.
    expect(refusalOf(() => index.insertFound({ folderId: birchFolder, relPath: 'Accounts/Accounts 2026.pdf' }, FACTS, SHA_B, LATER))).toBeNull()
  })

  it('refuses a move, and a file back, to a place a present record holds, and changes nothing', () => {
    const { index, alderFolder, stored } = setUp()
    const holder = index.insertFound({ folderId: alderFolder, relPath: 'Held.pdf' }, FACTS, SHA_A, FOUND)
    const mover = index.insertFound({ folderId: alderFolder, relPath: 'Mover.pdf' }, FACTS, SHA_B, FOUND)
    const lost = index.insertFound({ folderId: alderFolder, relPath: 'Lost.pdf' }, FACTS, SHA_B, FOUND)
    index.markMissing(lost, FOUND)
    const before = [stored(holder), stored(mover), stored(lost)]

    expect(refusalOf(() => index.markMoved(mover, { folderId: alderFolder, relPath: 'Held.pdf' }, FACTS, LATER))).toBe('place_taken')
    expect(refusalOf(() => index.markBack(lost, { folderId: alderFolder, relPath: 'Held.pdf' }, FACTS, LATER))).toBe('place_taken')

    expect([stored(holder), stored(mover), stored(lost)]).toEqual(before)
  })

  it('lets a new file have the place of a missing record, and of a sealed one', () => {
    const { index, alderFolder, seal } = setUp()
    const gone = index.insertFound({ folderId: alderFolder, relPath: 'Accounts 2026.pdf' }, FACTS, SHA_A, FOUND)
    index.markMissing(gone, LATER)
    const sealed = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    seal(sealed)

    expect(refusalOf(() => index.insertFound({ folderId: alderFolder, relPath: 'Accounts 2026.pdf' }, FACTS, SHA_B, LATER_STILL))).toBeNull()
    expect(refusalOf(() => index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_B, LATER_STILL))).toBeNull()
    expect(index.presentIn(alderFolder).map((file) => file.relPath)).toEqual(['Accounts 2026.pdf', 'Passport.pdf'])
  })

  it('refuses a place the table can’t hold: one that could leave the folder, or a name of spaces', () => {
    const { index, alderFolder, all } = setUp()
    const mover = index.insertFound({ folderId: alderFolder, relPath: 'Mover.pdf' }, FACTS, SHA_A, FOUND)

    for (const relPath of ['../Another client/Stolen.pdf', 'Accounts/../../Stolen.pdf', './Hidden.pdf', 'Accounts//Empty part.pdf', '/Rooted.pdf', 'Tax\\2026.pdf', '', 'Accounts/   ']) {
      expect(refusalOf(() => index.insertFound({ folderId: alderFolder, relPath }, FACTS, SHA_B, LATER)), relPath).toBe('not_indexable')
      expect(refusalOf(() => index.markMoved(mover, { folderId: alderFolder, relPath }, FACTS, LATER)), relPath).toBe('not_indexable')
    }

    expect(all().map((row) => row.rel_path)).toEqual(['Mover.pdf'])
  })

  it('lets anything else the database refuses through as it is', () => {
    const { index } = setUp()

    // No such folder: a mistake in the code that calls, not a place to report.
    expect(() => index.insertFound({ folderId: 9_999, relPath: 'A.pdf' }, FACTS, SHA_A, FOUND)).toThrow(/FOREIGN KEY constraint failed/)
  })
})

describe('recording a file the app added', () => {
  it('writes a present record with where it came from, added by the person the index is opened for', () => {
    const { db, alderFolder, stored } = setUp()
    const manager = actorFor('manager')

    const id = fileIndex(db, manager.id).insertAdded({ folderId: alderFolder, relPath: 'General/Engagement letter.pdf' }, FACTS, SHA_A, 'app', FOUND)

    expect(stored(id)).toEqual({
      id,
      folder_id: alderFolder,
      rel_path: 'General/Engagement letter.pdf',
      file_name: 'Engagement letter.pdf',
      size_bytes: 48_213,
      modified_at: '2026-11-02T16:40:12.000Z',
      os_file_id: '2049:918273',
      sha256: SHA_A,
      state: 'present',
      missing_since: null,
      source: 'app',
      document_id: null,
      note: null,
      added_by: manager.id,
      last_seen_at: at(FOUND),
      created_at: at(FOUND),
      updated_at: at(FOUND),
      created_by: manager.id,
      updated_by: manager.id
    })
  })

  it('keeps where a file came from when nobody added it: one the app saved by itself', () => {
    const { index, alderFolder, stored } = setUp()

    const id = index.insertAdded({ folderId: alderFolder, relPath: 'Incoming/Statement.pdf' }, { size: 10, modifiedAt: null, fileId: null }, null, 'email', FOUND)

    expect(stored(id)).toMatchObject({ source: 'email', added_by: null, created_by: null, sha256: null, os_file_id: null })
  })

  it('refuses a place a present record of the folder holds, as it does for a file a scan found', () => {
    const { index, alderFolder, all } = setUp()
    index.insertFound({ folderId: alderFolder, relPath: 'General/Letter.pdf' }, FACTS, SHA_A, FOUND)

    expect(() => index.insertAdded({ folderId: alderFolder, relPath: 'General/Letter.pdf' }, FACTS, SHA_B, 'app', LATER)).toThrow(IndexRefusal)
    expect(all()).toHaveLength(1)
  })
})

describe('a note on a file', () => {
  it('is set on a present and on a missing file, and says who set it and when', () => {
    const { db, index, alderFolder, stored } = setUp()
    const partner = actorFor('partner')
    const present = index.insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, FACTS, SHA_A, FOUND)
    const gone = index.insertFound({ folderId: alderFolder, relPath: 'B.pdf' }, FACTS, SHA_B, FOUND)
    index.markMissing(gone, LATER)
    const mine = fileIndex(db, partner.id)

    expect(mine.setNote(present, 'Signed copy', LATER_STILL)).toBe(true)
    expect(mine.setNote(gone, 'Asked the client for another', LATER_STILL)).toBe(true)

    expect(stored(present)).toMatchObject({ note: 'Signed copy', updated_at: at(LATER_STILL), updated_by: partner.id, state: 'present' })
    expect(stored(gone)).toMatchObject({ note: 'Asked the client for another', updated_at: at(LATER_STILL), updated_by: partner.id, state: 'missing', missing_since: at(LATER) })
  })

  it('is taken off with null, and changes nothing else of the record', () => {
    const { index, alderFolder, stored } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, FACTS, SHA_A, FOUND)
    index.setNote(id, 'Draft', LATER)
    const before = stored(id)

    expect(index.setNote(id, null, LATER_STILL)).toBe(true)

    expect(stored(id)).toEqual({ ...before, note: null, updated_at: at(LATER_STILL) })
  })

  it('is not set on a sealed file, whose note is its stored document’s, nor on a record that isn’t there', () => {
    const { index, alderFolder, stored, seal } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    seal(id)
    const before = stored(id)

    expect(index.setNote(id, 'A note', LATER)).toBe(false)
    expect(index.setNote(9_999, 'A note', LATER)).toBe(false)
    expect(stored(id)).toEqual(before)
  })
})

describe('a sealed file’s name and note', () => {
  it('follow its stored document’s: the name changes, the folders of its place stay', () => {
    const { db, index, alderFolder, stored, seal } = setUp()
    const partner = actorFor('partner')
    const deep = index.insertFound({ folderId: alderFolder, relPath: 'General/ID/Passport.pdf' }, FACTS, SHA_A, FOUND)
    const top = index.insertFound({ folderId: alderFolder, relPath: 'Licence.pdf' }, FACTS, SHA_B, FOUND)
    seal(deep)
    seal(top)

    expect(fileIndex(db, partner.id).followDocument(deep, 'Passport of the director.pdf', 'Certified copy', LATER)).toBe(true)
    expect(index.followDocument(top, 'Driving licence.pdf', null, LATER)).toBe(true)

    expect(stored(deep)).toMatchObject({ file_name: 'Passport of the director.pdf', rel_path: 'General/ID/Passport of the director.pdf', note: 'Certified copy', state: 'sealed', updated_at: at(LATER), updated_by: partner.id })
    expect(stored(top)).toMatchObject({ file_name: 'Driving licence.pdf', rel_path: 'Driving licence.pdf', note: null, state: 'sealed' })
  })

  it('are not changed this way for a present or a missing file', () => {
    const { index, alderFolder, stored } = setUp()
    const present = index.insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, FACTS, SHA_A, FOUND)
    const gone = index.insertFound({ folderId: alderFolder, relPath: 'B.pdf' }, FACTS, SHA_B, FOUND)
    index.markMissing(gone, LATER)
    const before = [stored(present), stored(gone)]

    expect(index.followDocument(present, 'Other.pdf', 'A note', LATER_STILL)).toBe(false)
    expect(index.followDocument(gone, 'Other.pdf', 'A note', LATER_STILL)).toBe(false)
    expect([stored(present), stored(gone)]).toEqual(before)
  })

  it('refuses a name the table can’t hold, in plain words, and changes nothing', () => {
    const { index, alderFolder, stored, seal } = setUp()
    const id = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_A, FOUND)
    seal(id)
    const before = stored(id)

    for (const name of ['ID/Passport.pdf', '   ']) {
      expect(() => index.followDocument(id, name, null, LATER)).toThrow(IndexRefusal)
    }
    expect(stored(id)).toEqual(before)
  })
})

describe('forgetting a missing file’s record', () => {
  it('removes the record and the tags it carried, and nothing of any other file', () => {
    const { db, index, alderFolder, all } = setUp()
    const gone = index.insertFound({ folderId: alderFolder, relPath: 'Old letter.pdf' }, FACTS, SHA_A, FOUND)
    const kept = index.insertFound({ folderId: alderFolder, relPath: 'Accounts 2026.pdf' }, FACTS, SHA_B, FOUND)
    index.markMissing(gone, LATER)
    const vat = Number(db.prepare("SELECT id FROM file_tags WHERE name = 'VAT'").pluck().get())
    const tag = db.prepare('INSERT INTO client_file_tags (file_id, tag_id, created_at) VALUES (?, ?, ?)')
    tag.run(gone, vat, at(LATER))
    tag.run(kept, vat, at(LATER))

    expect(index.forget(gone)).toBe(true)

    expect(all().map((row) => row.id)).toEqual([kept])
    expect(db.prepare('SELECT file_id FROM client_file_tags').pluck().all()).toEqual([kept])
    // The tag itself is the practice's, and stays.
    expect(db.prepare('SELECT count(*) FROM file_tags WHERE id = ?').pluck().get(vat)).toBe(1)
  })

  it('forgets nothing that is there: not a present file, not a sealed one, and not twice', () => {
    const { index, alderFolder, all, seal } = setUp()
    const present = index.insertFound({ folderId: alderFolder, relPath: 'A.pdf' }, FACTS, SHA_A, FOUND)
    const sealed = index.insertFound({ folderId: alderFolder, relPath: 'Passport.pdf' }, FACTS, SHA_B, FOUND)
    const gone = index.insertFound({ folderId: alderFolder, relPath: 'C.pdf' }, FACTS, null, FOUND)
    seal(sealed)
    index.markMissing(gone, LATER)

    expect(index.forget(present)).toBe(false)
    expect(index.forget(sealed)).toBe(false)
    expect(index.forget(gone)).toBe(true)
    expect(index.forget(gone)).toBe(false)

    expect(all().map((row) => [row.id, row.state])).toEqual([
      [present, 'present'],
      [sealed, 'sealed']
    ])
  })
})
