/**
 * P11.33: a client's files, as the index holds them (src/main/files/
 * listing.ts; docs/08_Client_Files_Messages_Onboarding.md §5.3, §5.4): who
 * may see them, where the place and the client's folder stand, the
 * sub-folders a file can go in, what is told of each file, and which other
 * files hold the same content, named or only counted by whose they are.
 *
 * Nothing here is on a disk: the listing reads records alone, so every test
 * writes them as the scan and the app do. The place's path is made up and
 * leads nowhere. Clients, people, file names and fingerprints are made up.
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ClientFile, ClientFiles } from '@shared/contracts/files'
import type { Actor } from '@shared/domain/roles'
import { MOST_ELSEWHERE_NAMED, holdersIn, listClientFiles, sameContentOf, sameFileOf } from '@main/files/listing'
import type { LocationState } from '@main/files/location'
import { SUB_FOLDERS } from '@main/files/names'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

type Row = Record<string, unknown>

const partner = actorFor('partner')
const manager = actorFor('manager')
const staff = actorFor('staff')

const PLACE = join('/made-up', 'Client folders')
const READY: LocationState = { state: 'ready', id: 'place-1', path: PLACE }
const READY_MADE = SUB_FOLDERS.map((folder) => folder.name)

/** A made-up fingerprint: 64 hex characters of one letter. */
const sha = (letter: string): string => letter.repeat(64)

/** Alder (the member of staff's) and Birch (the partner's), each with a made folder, and an enquiry's folder that is no client's. */
function setUp() {
  const { db } = createTestDb()
  const insert = (table: string, row: Row): number => {
    const columns = Object.keys(row)
    return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c])).lastInsertRowid)
  }
  const alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  const birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  // The enquiry's folder first, so that no folder has its client's id.
  const enquiryFolder = insert('file_folders', { kind: 'enquiry', client_id: null, folder_name: 'E-0007 Cedar Cycles' })
  const folderFor = (clientId: number, name: string, row: Row = {}): number => insert('file_folders', { client_id: clientId, folder_name: name, made_at: '2026-12-01T09:00:00.000Z', ...row })
  const alderFolder = folderFor(alder, 'CL0041 Alder Joinery Ltd')
  const birchFolder = folderFor(birch, 'CL0042 Birch Bakery Ltd')
  /** A file's record at a place in a folder. */
  const file = (folderId: number, relPath: string, row: Row = {}): number =>
    insert('client_files', { folder_id: folderId, rel_path: relPath, file_name: relPath.slice(relPath.lastIndexOf('/') + 1), size_bytes: 1024, ...row })
  const missing = { state: 'missing', missing_since: '2026-12-20T09:00:00.000Z' }
  const list = (actor: Actor = partner, clientId: number = alder, location: LocationState = READY): ClientFiles => listClientFiles(db, actor, clientId, { location })
  /** A file of the answer by its name. */
  const named = (answer: ClientFiles, fileName: string): ClientFile => {
    const found = answer.files.find((f) => f.fileName === fileName)
    if (!found) throw new Error(`The list has no file ${fileName}.`)
    return found
  }
  return { db, insert, alder, birch, alderFolder, birchFolder, enquiryFolder, folderFor, file, missing, list, named }
}

/** The error a call throws, by its code. */
function codeOf(run: () => unknown): string {
  try {
    run()
  } catch (err) {
    return String((err as { code?: unknown }).code)
  }
  return 'no error'
}

describe('who may list a client’s files', () => {
  it('refuses a member of staff a client that isn’t theirs, and lists their own', () => {
    const { list, alder, birch, file, alderFolder } = setUp()
    file(alderFolder, 'Accounts 2026.pdf')
    expect(codeOf(() => list(staff, birch))).toBe('forbidden')
    expect(list(staff, alder).files.map((f) => f.fileName)).toEqual(['Accounts 2026.pdf'])
  })

  it('lists any client for a manager and a partner', () => {
    const { list, birch, file, birchFolder } = setUp()
    file(birchFolder, 'VAT return.pdf')
    expect(list(manager, birch).files).toHaveLength(1)
    expect(list(partner, birch).files).toHaveLength(1)
  })

  it('says a client that isn’t there isn’t', () => {
    const { list } = setUp()
    expect(codeOf(() => list(partner, 9_999))).toBe('not_found')
  })

  it('says only a partner may forget a missing file’s record', () => {
    const { list } = setUp()
    expect(list(partner).can).toEqual({ forget: true })
    expect(list(manager).can).toEqual({ forget: false })
    expect(list(staff).can).toEqual({ forget: false })
  })
})

describe('where the place and the folder stand', () => {
  const STATES: LocationState[] = [
    { state: 'unset' },
    { state: 'unconnected', id: 'place-1', newerFile: false },
    { state: 'unreachable', id: 'place-1', path: PLACE },
    { state: 'mismatch', id: 'place-1', path: PLACE, reason: 'no_marker' },
    READY
  ]

  it.each(STATES)('passes on where the place stands: $state', (location) => {
    const { list, file, alderFolder } = setUp()
    file(alderFolder, 'Accounts 2026.pdf')
    const answer = list(partner, undefined, location)
    expect(answer.location).toBe(location.state)
    // What the index holds is told wherever the place stands.
    expect(answer.files.map((f) => f.fileName)).toEqual(['Accounts 2026.pdf'])
  })

  it('gives the folder’s path only while the place is ready on this PC, and never looks for it', () => {
    const { list } = setUp()
    expect(list().folder).toEqual({ name: 'CL0041 Alder Joinery Ltd', state: 'made', path: join(PLACE, 'CL0041 Alder Joinery Ltd') })
    for (const location of STATES.filter((l) => l.state !== 'ready')) {
      expect(list(partner, undefined, location).folder).toEqual({ name: 'CL0041 Alder Joinery Ltd', state: 'made' })
    }
  })

  it('tells staff the path of their own client’s folder', () => {
    const { list } = setUp()
    expect(list(staff).folder?.path).toBe(join(PLACE, 'CL0041 Alder Joinery Ltd'))
  })

  it('says a folder that is recorded and not made yet is not made, and gives no path for it', () => {
    const { db, list, alderFolder } = setUp()
    db.prepare('UPDATE file_folders SET made_at = NULL WHERE id = ?').run(alderFolder)
    expect(list().folder).toEqual({ name: 'CL0041 Alder Joinery Ltd', state: 'not_made' })
  })

  it('says a folder that was made and has gone is missing, and gives no path for it', () => {
    const { db, list, alderFolder } = setUp()
    db.prepare("UPDATE file_folders SET missing_since = '2026-12-21T09:00:00.000Z' WHERE id = ?").run(alderFolder)
    expect(list().folder).toEqual({ name: 'CL0041 Alder Joinery Ltd', state: 'missing' })
  })

  it('answers with no folder, no files and the sub-folders a new folder starts with for a client with no record of one', () => {
    const { db, list } = setUp()
    const cedar = addClient(db, { code: 'CL0043', name: 'Cedar Cycles Ltd', assignedTo: staff.id })
    expect(list(staff, cedar)).toEqual({ location: 'ready', folder: null, subFolders: READY_MADE, files: [], sameContent: [], can: { forget: false } })
  })
})

describe('what is told of a file', () => {
  it('gives each file as the index holds it', () => {
    const { db, insert, list, named, file, alder, alderFolder, missing } = setUp()
    const vat = Number(db.prepare("SELECT id FROM file_tags WHERE name = 'VAT'").pluck().get())
    const email = Number(db.prepare("SELECT id FROM file_tags WHERE name = 'Email'").pluck().get())
    const accounts = file(alderFolder, 'Accounts/2026/Accounts 2026.PDF', {
      size_bytes: 20_480,
      modified_at: '2026-11-30T16:45:00.000Z',
      sha256: sha('a'),
      source: 'app',
      note: 'Signed copy',
      added_by: manager.id,
      created_at: '2026-12-02T10:00:00.000Z',
      updated_at: '2026-12-02T10:00:00.000Z'
    })
    // The higher tag first, to show the order is the tags' own.
    insert('client_file_tags', { file_id: accounts, tag_id: email, created_at: '2026-12-02T10:01:00.000Z' })
    insert('client_file_tags', { file_id: accounts, tag_id: vat, created_at: '2026-12-02T10:02:00.000Z' })
    const lost = file(alderFolder, 'Correspondence/Old letter.docx', { ...missing, created_at: '2026-12-03T10:00:00.000Z', updated_at: '2026-12-20T09:00:00.000Z' })
    const document = insert('documents', { client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/1-passport.pdf.enc', category: 'identity', size_bytes: 2048, added_by: partner.id })
    const passport = file(alderFolder, 'General/Passport.pdf', { state: 'sealed', document_id: document, added_by: partner.id, created_at: '2026-12-04T10:00:00.000Z', updated_at: '2026-12-04T10:00:00.000Z' })

    const answer = list()
    expect(named(answer, 'Accounts 2026.PDF')).toEqual({
      id: accounts,
      fileName: 'Accounts 2026.PDF',
      extension: 'pdf',
      subFolder: 'Accounts',
      folder: 'Accounts/2026',
      sizeBytes: 20_480,
      modifiedAt: '2026-11-30T16:45:00.000Z',
      state: 'present',
      missingSince: null,
      source: 'app',
      note: 'Signed copy',
      tags: [Math.min(vat, email), Math.max(vat, email)],
      addedBy: { id: manager.id, name: manager.name },
      addedAt: '2026-12-02T10:00:00.000Z',
      opensDirectly: true,
      documentId: null,
      sameContent: null
    })
    expect(named(answer, 'Old letter.docx')).toEqual({
      id: lost,
      fileName: 'Old letter.docx',
      extension: 'docx',
      subFolder: 'Correspondence',
      folder: 'Correspondence',
      sizeBytes: 1024,
      modifiedAt: null,
      state: 'missing',
      missingSince: '2026-12-20T09:00:00.000Z',
      source: 'folder',
      note: null,
      tags: [],
      addedBy: null,
      addedAt: '2026-12-03T10:00:00.000Z',
      opensDirectly: true,
      documentId: null,
      sameContent: null
    })
    // A sealed file is in the app's store: it lies nowhere in the folder, and names the stored document it is.
    expect(named(answer, 'Passport.pdf')).toMatchObject({ id: passport, state: 'sealed', subFolder: null, folder: '', documentId: document, addedBy: { id: partner.id, name: partner.name } })
  })

  it('gives a file at the top of the folder no sub-folder, and a name with no ending no type', () => {
    const { list, named, file, alderFolder } = setUp()
    file(alderFolder, 'README')
    expect(named(list(), 'README')).toMatchObject({ subFolder: null, folder: '', extension: '' })
  })

  it('says which files open in their own program and which are only shown in their folder', () => {
    const { list, named, file, alderFolder } = setUp()
    file(alderFolder, 'General/Letter.pdf')
    file(alderFolder, 'General/Setup.exe')
    const answer = list()
    expect(named(answer, 'Letter.pdf').opensDirectly).toBe(true)
    expect(named(answer, 'Setup.exe').opensDirectly).toBe(false)
  })

  it('lists the files in the order of their places, whatever the case of their letters', () => {
    const { list, file, alderFolder } = setUp()
    file(alderFolder, 'vat/Return Q1.pdf')
    file(alderFolder, 'Accounts/b.pdf')
    file(alderFolder, 'accounts/A.pdf')
    file(alderFolder, 'Zebra.pdf')
    expect(list().files.map((f) => `${f.folder}|${f.fileName}`)).toEqual(['accounts|A.pdf', 'Accounts|b.pdf', 'vat|Return Q1.pdf', '|Zebra.pdf'])
  })

  it('writes nothing', () => {
    const { db, list, file, alderFolder } = setUp()
    file(alderFolder, 'Accounts/a.pdf', { sha256: sha('a') })
    file(alderFolder, 'Accounts/b.pdf', { sha256: sha('a') })
    const before = Number(db.prepare('SELECT total_changes()').pluck().get())
    list()
    expect(Number(db.prepare('SELECT total_changes()').pluck().get())).toBe(before)
  })
})

describe('the sub-folders a file can go in', () => {
  it('starts with the ones a new folder is made with, in their order', () => {
    const { list } = setUp()
    expect(list().subFolders).toEqual(READY_MADE)
    expect(READY_MADE.slice(0, 3)).toEqual(['Accounts', 'Tax returns', 'VAT'])
  })

  it('adds every other sub-folder a present file lies in, by name as a person reads it', () => {
    const { list, file, alderFolder } = setUp()
    file(alderFolder, 'Year 10/a.pdf')
    file(alderFolder, 'Year 2/b.pdf')
    file(alderFolder, 'Year 2/deeper/c.pdf')
    file(alderFolder, 'board minutes/d.pdf')
    file(alderFolder, 'At the top.pdf')
    expect(list().subFolders).toEqual([...READY_MADE, 'board minutes', 'Year 2', 'Year 10'])
  })

  it('names a ready-made sub-folder as the folder spells it', () => {
    const { list, file, alderFolder } = setUp()
    file(alderFolder, 'ACCOUNTS/a.pdf')
    const listed = list().subFolders
    expect(listed).toEqual(['ACCOUNTS', ...READY_MADE.slice(1)])
  })

  it('lists both spellings where a disk that tells them apart holds both', () => {
    const { list, file, alderFolder } = setUp()
    file(alderFolder, 'accounts/a.pdf')
    file(alderFolder, 'Accounts/b.pdf')
    file(alderFolder, 'Notes/c.pdf')
    file(alderFolder, 'notes/d.pdf')
    expect(list().subFolders).toEqual(['Accounts', 'accounts', ...READY_MADE.slice(1), 'Notes', 'notes'])
  })

  it('takes no sub-folder from a missing or a sealed file', () => {
    const { insert, list, file, alder, alderFolder, missing } = setUp()
    file(alderFolder, 'Gone folder/a.pdf', missing)
    const document = insert('documents', { client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/1-passport.pdf.enc', category: 'identity', size_bytes: 2048, added_by: partner.id })
    file(alderFolder, 'Sealed from/Passport.pdf', { state: 'sealed', document_id: document })
    expect(list().subFolders).toEqual(READY_MADE)
  })
})

describe('files that hold the same content', () => {
  it('points two of the client’s files with one fingerprint at one entry that names both', () => {
    const { list, named, file, alderFolder } = setUp()
    const first = file(alderFolder, 'Accounts/Accounts 2026.pdf', { sha256: sha('a') })
    const copy = file(alderFolder, 'General/Accounts 2026 (copy).pdf', { sha256: sha('a') })
    file(alderFolder, 'General/Something else.pdf', { sha256: sha('b') })
    const answer = list()
    expect(answer.sameContent).toEqual([{ files: [first, copy], elsewhere: [], elsewhereMore: 0, hidden: 0 }])
    expect(named(answer, 'Accounts 2026.pdf').sameContent).toBe(0)
    expect(named(answer, 'Accounts 2026 (copy).pdf').sameContent).toBe(0)
    expect(named(answer, 'Something else.pdf').sameContent).toBeNull()
  })

  it('gives each content its own entry, in the order its files come', () => {
    const { list, file, alderFolder } = setUp()
    const b1 = file(alderFolder, 'Accounts/1.pdf', { sha256: sha('b') })
    const a1 = file(alderFolder, 'Accounts/2.pdf', { sha256: sha('a') })
    const b2 = file(alderFolder, 'Accounts/3.pdf', { sha256: sha('b') })
    const a2 = file(alderFolder, 'Accounts/4.pdf', { sha256: sha('a') })
    const answer = list()
    expect(answer.sameContent.map((entry) => entry.files)).toEqual([
      [b1, b2],
      [a1, a2]
    ])
    expect(answer.files.map((f) => f.sameContent)).toEqual([0, 1, 0, 1])
  })

  it('calls no empty file a copy, and no file that has no fingerprint yet', () => {
    const { list, file, alderFolder } = setUp()
    file(alderFolder, 'General/Empty 1.txt', { size_bytes: 0, sha256: sha('e') })
    file(alderFolder, 'General/Empty 2.txt', { size_bytes: 0, sha256: sha('e') })
    file(alderFolder, 'General/Unread 1.pdf')
    file(alderFolder, 'General/Unread 2.pdf')
    const answer = list()
    expect(answer.sameContent).toEqual([])
    expect(answer.files.every((f) => f.sameContent === null)).toBe(true)
  })

  it('counts a sealed file as holding its content', () => {
    const { insert, list, named, file, alder, alderFolder } = setUp()
    const document = insert('documents', { client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/1-passport.pdf.enc', category: 'identity', size_bytes: 2048, added_by: partner.id })
    const sealed = file(alderFolder, 'General/Passport.pdf', { state: 'sealed', document_id: document, sha256: sha('a') })
    const plain = file(alderFolder, 'General/Passport scan.pdf', { sha256: sha('a') })
    const answer = list()
    // In the order of their places: 'Passport scan.pdf' comes before 'Passport.pdf'.
    expect(answer.sameContent).toEqual([{ files: [plain, sealed], elsewhere: [], elsewhereMore: 0, hidden: 0 }])
    expect(named(answer, 'Passport.pdf').sameContent).toBe(0)
    expect(named(answer, 'Passport scan.pdf').sameContent).toBe(0)
  })

  it('tells a missing file where its content is still filed, and never counts it as holding it', () => {
    const { list, named, file, alderFolder, missing } = setUp()
    file(alderFolder, 'Accounts/Deleted.pdf', { ...missing, sha256: sha('a') })
    const kept = file(alderFolder, 'Tax returns/Kept.pdf', { sha256: sha('a') })
    const answer = list()
    expect(answer.sameContent).toEqual([{ files: [kept], elsewhere: [], elsewhereMore: 0, hidden: 0 }])
    expect(named(answer, 'Deleted.pdf').sameContent).toBe(0)
    // The one file that holds it has no other.
    expect(named(answer, 'Kept.pdf').sameContent).toBeNull()
  })

  it('has nothing to tell missing files whose content nothing holds', () => {
    const { list, file, alderFolder, missing } = setUp()
    file(alderFolder, 'Accounts/Deleted 1.pdf', { ...missing, sha256: sha('a') })
    file(alderFolder, 'Accounts/Deleted 2.pdf', { ...missing, sha256: sha('a') })
    const answer = list()
    expect(answer.sameContent).toEqual([])
    expect(answer.files.map((f) => f.sameContent)).toEqual([null, null])
  })

  it('names a file under another client the person may see, with its client', () => {
    const { list, named, file, alderFolder, birch, birchFolder } = setUp()
    const ours = file(alderFolder, 'Accounts/Template.pdf', { sha256: sha('a') })
    const theirs = file(birchFolder, 'Engagement and letters/Template.pdf', { sha256: sha('a') })
    file(birchFolder, 'General/Gone.pdf', { state: 'missing', missing_since: '2026-12-20T09:00:00.000Z', sha256: sha('a') })
    const answer = list(partner)
    expect(answer.sameContent).toEqual([
      { files: [ours], elsewhere: [{ id: theirs, fileName: 'Template.pdf', subFolder: 'Engagement and letters', client: { id: birch, code: 'CL0042', name: 'Birch Bakery Ltd' } }], elsewhereMore: 0, hidden: 0 }
    ])
    expect(named(answer, 'Template.pdf').sameContent).toBe(0)
    expect(list(manager).sameContent).toEqual(answer.sameContent)
  })

  it('names a sealed file under another client without a sub-folder: it lies in none', () => {
    const { insert, list, file, alderFolder, birch, birchFolder } = setUp()
    file(alderFolder, 'Accounts/Passport scan.pdf', { sha256: sha('a') })
    const document = insert('documents', { client_id: birch, file_name: 'Passport.pdf', rel_path: 'CL0042/1-passport.pdf.enc', category: 'identity', size_bytes: 2048, added_by: partner.id })
    const sealed = file(birchFolder, 'General/Passport.pdf', { state: 'sealed', document_id: document, sha256: sha('a') })
    expect(list(partner).sameContent[0]?.elsewhere).toEqual([{ id: sealed, fileName: 'Passport.pdf', subFolder: null, client: { id: birch, code: 'CL0042', name: 'Birch Bakery Ltd' } }])
  })

  it('only counts a file under a client the person may not see', () => {
    const { list, named, file, alderFolder, birchFolder } = setUp()
    const ours = file(alderFolder, 'Accounts/Template.pdf', { sha256: sha('a') })
    file(birchFolder, 'Engagement and letters/Template.pdf', { sha256: sha('a') })
    file(birchFolder, 'General/Template again.pdf', { sha256: sha('a') })
    const answer = list(staff)
    expect(answer.sameContent).toEqual([{ files: [ours], elsewhere: [], elsewhereMore: 0, hidden: 2 }])
    expect(named(answer, 'Template.pdf').sameContent).toBe(0)
    expect(JSON.stringify(answer)).not.toContain('Birch')
  })

  it('names a member of staff’s other client and counts the rest', () => {
    const { db, list, file, folderFor, alderFolder, birchFolder } = setUp()
    const cedar = addClient(db, { code: 'CL0043', name: 'Cedar Cycles Ltd', assignedTo: staff.id })
    const ours = file(alderFolder, 'Accounts/Template.pdf', { sha256: sha('a') })
    const cedars = file(folderFor(cedar, 'CL0043 Cedar Cycles Ltd'), 'Template.pdf', { sha256: sha('a') })
    file(birchFolder, 'Template.pdf', { sha256: sha('a') })
    expect(list(staff).sameContent).toEqual([
      { files: [ours], elsewhere: [{ id: cedars, fileName: 'Template.pdf', subFolder: null, client: { id: cedar, code: 'CL0043', name: 'Cedar Cycles Ltd' } }], elsewhereMore: 0, hidden: 1 }
    ])
  })

  it('only counts a file in a folder that is no client’s, even for a partner', () => {
    const { list, file, alderFolder, enquiryFolder } = setUp()
    const ours = file(alderFolder, 'Accounts/Template.pdf', { sha256: sha('a') })
    file(enquiryFolder, 'Template.pdf', { sha256: sha('a') })
    expect(list(partner).sameContent).toEqual([{ files: [ours], elsewhere: [], elsewhereMore: 0, hidden: 1 }])
  })

  it('names the first ten files under other clients by their clients’ codes, and counts the rest', () => {
    const { db, list, file, folderFor, alderFolder } = setUp()
    const ours = file(alderFolder, 'Accounts/Template.pdf', { sha256: sha('a') })
    const others: Array<{ id: number; code: string }> = []
    // Made in an order that is not the order of their codes.
    for (const n of [12, 3, 9, 1, 7, 11, 5, 2, 10, 4, 8, 6]) {
      const code = `CL01${String(n).padStart(2, '0')}`
      const client = addClient(db, { code, name: `Made-up client ${n}`, assignedTo: partner.id })
      others.push({ id: file(folderFor(client, `${code} Made-up client ${n}`), 'General/Template.pdf', { sha256: sha('a') }), code })
    }
    const [entry] = list(partner).sameContent
    expect(MOST_ELSEWHERE_NAMED).toBe(10)
    expect(entry?.files).toEqual([ours])
    expect(entry?.elsewhere.map((e) => e.client.code)).toEqual(['CL0101', 'CL0102', 'CL0103', 'CL0104', 'CL0105', 'CL0106', 'CL0107', 'CL0108', 'CL0109', 'CL0110'])
    expect(entry?.elsewhere.map((e) => e.id)).toEqual(others.sort((a, b) => a.code.localeCompare(b.code)).slice(0, 10).map((o) => o.id))
    expect(entry?.elsewhereMore).toBe(2)
    expect(entry?.hidden).toBe(0)
    expect(entry ? holdersIn(entry) : 0).toBe(13)
  })

  it('answers for the fingerprints it is given, each once, and has nothing for none', () => {
    const { db, alder, file, alderFolder, birchFolder } = setUp()
    const a = file(alderFolder, 'a.pdf', { sha256: sha('a') })
    file(birchFolder, 'a.pdf', { sha256: sha('a') })
    file(alderFolder, 'b.pdf', { sha256: sha('b') })
    expect(sameContentOf(db, staff, alder, [])).toEqual(new Map())
    expect(sameContentOf(db, staff, alder, [sha('a'), sha('a'), sha('c')])).toEqual(new Map([[sha('a'), { files: [a], elsewhere: [], elsewhereMore: 0, hidden: 1 }]]))
  })

  it('finds a client’s own file with a content, the oldest that is there, and never another client’s or an empty one', () => {
    const { db, alder, file, alderFolder, birchFolder } = setUp()
    file(birchFolder, 'a.pdf', { sha256: sha('a') })
    expect(sameFileOf(db, alder, sha('a'))).toBeNull()
    const first = file(alderFolder, 'a.pdf', { sha256: sha('a') })
    file(alderFolder, 'copy of a.pdf', { sha256: sha('a') })
    expect(sameFileOf(db, alder, sha('a'))).toBe(first)
    db.prepare('UPDATE client_files SET size_bytes = 0 WHERE sha256 = ?').run(sha('a'))
    expect(sameFileOf(db, alder, sha('a'))).toBeNull()
  })
})

describe('a folder with very many files', () => {
  it('lists twenty thousand files, five thousand of them one content, in a few seconds', () => {
    const { db, list, alderFolder, birchFolder, file } = setUp()
    const insert = db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, sha256) VALUES (?, ?, ?, 1024, ?)')
    const tag = db.prepare('INSERT INTO client_file_tags (file_id, tag_id, created_at) VALUES (?, ?, ?)')
    const vat = Number(db.prepare("SELECT id FROM file_tags WHERE name = 'VAT'").pluck().get())
    db.transaction(() => {
      for (let n = 0; n < 20_000; n++) {
        const name = `File ${String(n).padStart(5, '0')}.pdf`
        // The first five thousand are one content; the rest each their own.
        const id = Number(insert.run(alderFolder, `General/${name}`, name, n < 5_000 ? sha('a') : n.toString(16).padStart(64, '0')).lastInsertRowid)
        if (n % 4 === 0) tag.run(id, vat, '2026-12-27T10:00:00.000Z')
      }
    })()
    file(birchFolder, 'General/The same.pdf', { sha256: sha('a') })

    const started = performance.now()
    const answer = list(staff)
    const took = performance.now() - started

    expect(answer.files).toHaveLength(20_000)
    expect(answer.sameContent).toHaveLength(1)
    expect(answer.sameContent[0]?.files).toHaveLength(5_000)
    expect(answer.sameContent[0]?.hidden).toBe(1)
    expect(answer.files.filter((f) => f.sameContent === 0)).toHaveLength(5_000)
    expect(answer.files.filter((f) => f.tags.length === 1)).toHaveLength(5_000)
    // Loose: it took about a fifth of a second on the build machine (fifty thousand files, two fifths).
    expect(took).toBeLessThan(5_000)
  })
})
