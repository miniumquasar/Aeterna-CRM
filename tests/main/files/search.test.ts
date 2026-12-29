/**
 * P11.57: every client's files, searched (src/main/files/search.ts;
 * docs/08_Client_Files_Messages_Onboarding.md §5.3): whose files a person
 * finds, what each part of a search leaves, the order and the pages, what is
 * refused, and how long it takes over 20,000 files.
 *
 * Nothing here is on a disk but the timed practice's own database file: the
 * search reads records alone, so every test writes them as the scan and the
 * app do. Clients, people, file names, notes and tags are made up.
 */
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FILE_SEARCH_PAGE_SIZE, FILE_SEARCH_SORT_KEYS, MOST_SEARCH_TAGS, type FileSearchPage, type FileSearchQuery, type FoundFile } from '@shared/contracts/files'
import { FILE_KINDS, fileKind, type FileKind } from '@shared/domain/files'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '@main/db/connection'
import { searchWords } from '@main/db/sql'
import { DEFAULT_FILE_SEARCH_SORT, ENDING_SQL, MAX_SEARCH_TEXT, searchFiles } from '@main/files/search'
import { actorFor, addClient, createTestDb } from '../../helpers/db'
import { cleanUp, practice } from '../backup/helpers'

type Row = Record<string, unknown>

const partner = actorFor('partner')
const manager = actorFor('manager')
const staff = actorFor('staff')

const inserter =
  (db: Db) =>
  (table: string, row: Row): number => {
    const columns = Object.keys(row)
    return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c])).lastInsertRowid)
  }

/** Alder (the member of staff's), Birch (the partner's) and Cedar (nobody's, and no longer a client), each with a folder, and an enquiry's folder that is no client's. */
function setUp() {
  const { db } = createTestDb()
  const insert = inserter(db)
  const alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  const birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  const cedar = addClient(db, { code: 'CL0043', name: 'Cedar Cycles Ltd', assignedTo: null, status: 'ceased' })
  // The enquiry's folder first, so that no folder has its client's id.
  const enquiryFolder = insert('file_folders', { kind: 'enquiry', client_id: null, folder_name: 'E-0007 Elm Electrics' })
  const folderFor = (clientId: number, name: string): number => insert('file_folders', { client_id: clientId, folder_name: name, made_at: '2026-12-01T09:00:00.000Z' })
  const alderFolder = folderFor(alder, 'CL0041 Alder Joinery Ltd')
  const birchFolder = folderFor(birch, 'CL0042 Birch Bakery Ltd')
  const cedarFolder = folderFor(cedar, 'CL0043 Cedar Cycles Ltd')
  /** A file's record at a place in a folder. */
  const file = (folderId: number, relPath: string, row: Row = {}): number =>
    insert('client_files', { folder_id: folderId, rel_path: relPath, file_name: relPath.slice(relPath.lastIndexOf('/') + 1), size_bytes: 1024, modified_at: '2026-12-10T10:00:00.000Z', ...row })
  /** A stored document of a client's, and its sealed record. */
  const sealed = (clientId: number, folderId: number, fileName: string, row: Row = {}): number => {
    const documentId = insert('documents', { client_id: clientId, file_name: fileName, rel_path: `${clientId}/${fileName}.enc`, size_bytes: 2048, category: 'identity', added_by: partner.id })
    return insert('client_files', { folder_id: folderId, rel_path: fileName, file_name: fileName, size_bytes: 2048, state: 'sealed', document_id: documentId, source: 'app', added_by: partner.id, ...row })
  }
  const tag = (name: string, parentId: number | null = null): number => insert('file_tags', { name, parent_id: parentId })
  const carry = (fileId: number, ...tagIds: number[]): void => tagIds.forEach((tagId) => void insert('client_file_tags', { file_id: fileId, tag_id: tagId }))
  const search = (query: FileSearchQuery = {}, actor: Actor = partner): FileSearchPage => searchFiles(db, actor, query)
  /** The names a search finds, in its order. */
  const names = (query: FileSearchQuery = {}, actor: Actor = partner): string[] => search(query, actor).rows.map((row) => row.fileName)
  return { db, insert, alder, birch, cedar, alderFolder, birchFolder, cedarFolder, enquiryFolder, file, sealed, tag, carry, search, names }
}

const missing = { state: 'missing', missing_since: '2026-12-20T09:00:00.000Z' }

/** The error a call throws, by its code and the field it names. */
function refusal(run: () => unknown): { code: string; field: string | null } {
  try {
    run()
  } catch (err) {
    const { code, field } = err as { code?: unknown; field?: unknown }
    return { code: String(code), field: typeof field === 'string' ? field : null }
  }
  return { code: 'no error', field: null }
}

describe('what a search answers', () => {
  it('gives every client’s files with whose each is, by name, and how many there are', () => {
    const s = setUp()
    const letter = s.file(s.birchFolder, 'Correspondence/2026/Letter to HMRC.docx', { size_bytes: 300, note: 'Sent by post', added_by: manager.id, source: 'app', created_at: '2026-12-11T09:00:00.000Z' })
    s.file(s.alderFolder, 'accounts 2026.PDF')
    s.sealed(s.cedar, s.cedarFolder, 'Passport.jpg', { note: 'Seen in person' })
    s.file(s.cedarFolder, 'Old ledger.xls', missing)
    const invoice = s.tag('Invoices')
    const paid = s.tag('Paid', invoice)
    s.carry(letter, paid, invoice)

    const page = s.search()
    expect(page).toMatchObject({ total: 4, page: 1, pages: 1, pageSize: FILE_SEARCH_PAGE_SIZE, sort: DEFAULT_FILE_SEARCH_SORT })
    expect(FILE_SEARCH_PAGE_SIZE).toBe(50)
    expect(DEFAULT_FILE_SEARCH_SORT).toEqual({ by: 'name', dir: 'asc' })
    // Case aside: 'accounts' stands before 'Letter'.
    expect(page.rows.map((row) => [row.fileName, row.client.code])).toEqual([
      ['accounts 2026.PDF', 'CL0041'],
      ['Letter to HMRC.docx', 'CL0042'],
      ['Old ledger.xls', 'CL0043'],
      ['Passport.jpg', 'CL0043']
    ])
    const [accounts, sent, ledger, passport] = page.rows
    expect(sent).toEqual<FoundFile>({
      id: letter,
      fileName: 'Letter to HMRC.docx',
      extension: 'docx',
      subFolder: 'Correspondence',
      folder: 'Correspondence/2026',
      sizeBytes: 300,
      modifiedAt: '2026-12-10T10:00:00.000Z',
      state: 'present',
      missingSince: null,
      source: 'app',
      note: 'Sent by post',
      tags: [invoice, paid],
      addedBy: { id: manager.id, name: manager.name },
      addedAt: '2026-12-11T09:00:00.000Z',
      opensDirectly: true,
      documentId: null,
      client: { id: s.birch, code: 'CL0042', name: 'Birch Bakery Ltd' }
    })
    // At the top of its folder, found by a scan, with its ending in lower case.
    expect(accounts).toMatchObject({ extension: 'pdf', subFolder: null, folder: '', source: 'folder', addedBy: null, tags: [], client: { id: s.alder, name: 'Alder Joinery Ltd' } })
    expect(ledger).toMatchObject({ state: 'missing', missingSince: '2026-12-20T09:00:00.000Z' })
    // A sealed file is in the app's store: it lies nowhere in the folder, and has no modified time of its own.
    expect(passport).toMatchObject({ state: 'sealed', subFolder: null, folder: '', modifiedAt: null, note: 'Seen in person', addedBy: { id: partner.id } })
    expect(passport.documentId).toEqual(expect.any(Number))
    // Which other files hold a file's content is the client's own list's to say.
    expect(Object.keys(sent)).not.toContain('sameContent')
  })

  it('finds a client’s files whatever the client’s status, and never a file in a folder that is no client’s', () => {
    const s = setUp()
    s.file(s.cedarFolder, 'Final accounts.pdf')
    s.file(s.enquiryFolder, 'Enquiry form.pdf')
    expect(s.names()).toEqual(['Final accounts.pdf'])
    expect(s.search().total).toBe(1)
  })

  it('answers with nothing to search by as it does with an empty search', () => {
    const s = setUp()
    s.file(s.alderFolder, 'One.pdf')
    for (const nothing of [undefined, null, {}, { text: '', tagIds: [], kinds: [], states: [], from: null, to: null, clientId: null, sort: null, page: null }]) {
      expect(searchFiles(s.db, partner, nothing).rows.map((row) => row.fileName)).toEqual(['One.pdf'])
    }
  })

  it('reads the database only, and writes nothing', () => {
    const s = setUp()
    s.file(s.alderFolder, 'One.pdf', { note: 'kept' })
    s.db.pragma('query_only = ON')
    expect(s.names({ text: 'one kept', kinds: ['pdf'], states: ['present'], from: '2026-12-01', to: '2026-12-31', sort: { by: 'folder', dir: 'desc' } })).toEqual(['One.pdf'])
    s.db.pragma('query_only = OFF')
    // No disk is read: the module has no way to.
    expect(readFileSync('src/main/files/search.ts', 'utf8')).not.toMatch(/node:fs|from 'fs'/)
  })
})

describe('whose files a person finds', () => {
  const filled = () => {
    const s = setUp()
    s.file(s.alderFolder, 'Alder accounts.pdf')
    s.file(s.alderFolder, 'Tax/Alder return.pdf')
    s.file(s.birchFolder, 'Birch accounts.pdf')
    s.file(s.cedarFolder, 'Cedar accounts.pdf')
    return s
  }

  it('gives a member of staff their own clients’ files and no others, in the count as in the rows', () => {
    const s = filled()
    const theirs = s.search({}, staff)
    expect(theirs.rows.map((row) => row.fileName)).toEqual(['Alder accounts.pdf', 'Alder return.pdf'])
    expect(theirs).toMatchObject({ total: 2, pages: 1 })
    // Asking for what another client's file is called finds nothing, and counts nothing.
    expect(s.search({ text: 'birch' }, staff)).toMatchObject({ rows: [], total: 0 })
    expect(s.search({ text: 'accounts' }, staff).total).toBe(1)
  })

  it('gives a manager and a partner every client’s', () => {
    const s = filled()
    for (const actor of [manager, partner]) expect(s.search({}, actor).total).toBe(4)
  })

  it('keeps to one client when one is named, and refuses a client the person may not see', () => {
    const s = filled()
    expect(s.names({ clientId: s.birch })).toEqual(['Birch accounts.pdf'])
    expect(s.names({ clientId: s.alder }, staff)).toEqual(['Alder accounts.pdf', 'Alder return.pdf'])
    expect(refusal(() => s.search({ clientId: s.birch }, staff)).code).toBe('forbidden')
    expect(refusal(() => s.search({ clientId: 99_999 })).code).toBe('not_found')
  })
})

describe('what each part of a search leaves', () => {
  it('finds every word in the name or the note, case aside, with signs read as spaces', () => {
    const s = setUp()
    s.file(s.alderFolder, 'VAT return Q3-2026.pdf')
    s.file(s.alderFolder, 'Bank letter.docx', { note: 'About the VAT return, sent 2026' })
    s.file(s.birchFolder, 'Payroll summary.xlsx', { note: 'vat is not in it' })
    expect(s.names({ text: 'vat' })).toEqual(['Bank letter.docx', 'Payroll summary.xlsx', 'VAT return Q3-2026.pdf'])
    expect(s.names({ text: 'RETURN vat' })).toEqual(['Bank letter.docx', 'VAT return Q3-2026.pdf'])
    // A word in the name and a word in the note, together.
    expect(s.names({ text: 'bank 2026' })).toEqual(['Bank letter.docx'])
    // Part of a word is enough, and a sign between words is a space.
    expect(s.names({ text: 'q3/2026' })).toEqual(['VAT return Q3-2026.pdf'])
    expect(s.names({ text: 'summ pay' })).toEqual(['Payroll summary.xlsx'])
    expect(s.search({ text: 'vat cheese' })).toMatchObject({ rows: [], total: 0, page: 1, pages: 1 })
    // Only signs: nothing to search by.
    expect(s.search({ text: ' - / ' }).total).toBe(3)
  })

  it('finds the files that carry every tag asked for, a tag’s own files and those of the tags under it', () => {
    const s = setUp()
    const category = s.tag('Paperwork')
    const accounts = s.tag('Year end', category)
    const signed = s.tag('Signed copy', accounts)
    const urgent = s.tag('Urgent')
    const a = s.file(s.alderFolder, 'A.pdf')
    const b = s.file(s.alderFolder, 'B.pdf')
    const c = s.file(s.birchFolder, 'C.pdf')
    s.file(s.birchFolder, 'D.pdf')
    s.carry(a, accounts)
    s.carry(b, signed, urgent)
    s.carry(c, urgent)
    expect(s.names({ tagIds: [accounts] })).toEqual(['A.pdf', 'B.pdf'])
    // The tag two levels up finds them too; the tag at the bottom finds only its own.
    expect(s.names({ tagIds: [category] })).toEqual(['A.pdf', 'B.pdf'])
    expect(s.names({ tagIds: [signed] })).toEqual(['B.pdf'])
    expect(s.names({ tagIds: [urgent] })).toEqual(['B.pdf', 'C.pdf'])
    // Every one of them: a file with only one of the two is left out.
    expect(s.names({ tagIds: [category, urgent] })).toEqual(['B.pdf'])
    expect(s.search({ tagIds: [urgent, urgent] }).total).toBe(2)
    // A tag the list doesn't have is carried by no file.
    expect(s.search({ tagIds: [99_999] })).toMatchObject({ rows: [], total: 0 })
    expect(s.search({ tagIds: [urgent, 99_999] }).total).toBe(0)
  })

  it('finds files by kind, from the name’s ending, as the lists name each file’s', () => {
    const s = setUp()
    const NAMES = ['A.PDF', 'b.tar.gz', '.pdf', 'pdf', 'trailing.', 'two..pdf', '.hidden.xlsx', 'Ünï.DOCX', 'x.Jpeg', 'final.report.msg', 'a.pdfx', 'notes.txt', 'data.csv', 'scan.tiff', 'mail.eml', 'no ending', 'a.b.c.d.numbers']
    NAMES.forEach((name) => void s.file(s.alderFolder, `General/${name}`))
    const kindOf = (name: string): FileKind => fileKind(extname(name).replace(/^\./, '').toLowerCase())
    const byName = (list: string[]): string[] => [...list].sort()
    for (const kind of FILE_KINDS) {
      expect(byName(s.names({ kinds: [kind] })), kind).toEqual(byName(NAMES.filter((name) => kindOf(name) === kind)))
    }
    // Each file is of one kind.
    expect(FILE_KINDS.reduce((sum, kind) => sum + s.search({ kinds: [kind] }).total, 0)).toBe(NAMES.length)
    expect(byName(s.names({ kinds: ['other'] }))).toEqual(byName(['b.tar.gz', '.pdf', 'pdf', 'trailing.', 'a.pdfx', 'no ending']))
    // Any one of the kinds named; all of them, or none, is every file.
    expect(byName(s.names({ kinds: ['pdf', 'email'] }))).toEqual(byName(['A.PDF', 'two..pdf', 'final.report.msg', 'mail.eml']))
    expect(byName(s.names({ kinds: ['other', 'picture'] }))).toEqual(byName(['b.tar.gz', '.pdf', 'pdf', 'trailing.', 'a.pdfx', 'no ending', 'x.Jpeg', 'scan.tiff']))
    expect(s.search({ kinds: [...FILE_KINDS] }).total).toBe(NAMES.length)
    expect(s.search({ kinds: ['pdf', 'pdf'] }).total).toBe(2)
    // A kind named six times over is still one kind, not all six.
    expect(s.search({ kinds: FILE_KINDS.map(() => 'pdf' as const) }).total).toBe(2)
    expect(byName(s.names({ kinds: ['other', 'other', 'email'] }))).toEqual(byName(['b.tar.gz', '.pdf', 'pdf', 'trailing.', 'a.pdfx', 'no ending', 'final.report.msg', 'mail.eml']))
    // The ending the database works out is the one the lists give.
    const endings = s.db.prepare(`SELECT f.file_name AS name, ${ENDING_SQL} AS ending FROM client_files f`).all() as Array<{ name: string; ending: string }>
    for (const { name, ending } of endings) expect(ending, name).toBe(extname(name).replace(/^\./, '').toLowerCase())
  })

  it('finds files by the UK day they were last changed on', () => {
    const s = setUp()
    // Half past eleven at night in UTC on 30 June is half past midnight on 1 July in London.
    s.file(s.alderFolder, 'Summer night.pdf', { modified_at: '2026-06-30T23:30:00.000Z' })
    s.file(s.alderFolder, 'Summer evening.pdf', { modified_at: '2026-06-30T22:59:59.000Z' })
    s.file(s.alderFolder, 'Winter midnight.pdf', { modified_at: '2026-12-01T00:00:00.000Z' })
    s.file(s.alderFolder, 'Winter before.pdf', { modified_at: '2026-11-30T23:59:59.999Z' })
    expect(s.names({ to: '2026-06-30' })).toEqual(['Summer evening.pdf'])
    expect(s.names({ from: '2026-07-01', to: '2026-07-01' })).toEqual(['Summer night.pdf'])
    expect(s.names({ from: '2026-12-01' })).toEqual(['Winter midnight.pdf'])
    expect(s.names({ from: '2026-07-01', to: '2026-11-30' })).toEqual(['Summer night.pdf', 'Winter before.pdf'])
    expect(s.names({ from: '2026-11-30', to: '2026-11-30' })).toEqual(['Winter before.pdf'])
    expect(s.search({ from: '2027-01-01' }).total).toBe(0)
  })

  it('dates a file that has no modified time by the day its record was made', () => {
    const s = setUp()
    s.sealed(s.alder, s.alderFolder, 'Passport.jpg', { created_at: '2026-08-15T09:00:00.000Z' })
    s.file(s.alderFolder, 'Dated.pdf', { modified_at: '2026-03-01T09:00:00.000Z', created_at: '2026-08-15T09:00:00.000Z' })
    expect(s.names({ from: '2026-08-15', to: '2026-08-15' })).toEqual(['Passport.jpg'])
    // A file with its own modified time goes by that, whenever its record was made.
    expect(s.names({ from: '2026-03-01', to: '2026-03-01' })).toEqual(['Dated.pdf'])
  })

  it('finds files by where they stand: in the folder, sealed, missing', () => {
    const s = setUp()
    s.file(s.alderFolder, 'Here.pdf')
    s.file(s.alderFolder, 'Gone.pdf', missing)
    s.sealed(s.alder, s.alderFolder, 'Sealed.pdf')
    expect(s.names({ states: ['present'] })).toEqual(['Here.pdf'])
    expect(s.names({ states: ['missing'] })).toEqual(['Gone.pdf'])
    expect(s.names({ states: ['sealed'] })).toEqual(['Sealed.pdf'])
    expect(s.names({ states: ['sealed', 'missing'] })).toEqual(['Gone.pdf', 'Sealed.pdf'])
    expect(s.names({ states: ['present', 'sealed', 'missing'] })).toEqual(['Gone.pdf', 'Here.pdf', 'Sealed.pdf'])
    expect(s.names()).toEqual(['Gone.pdf', 'Here.pdf', 'Sealed.pdf'])
    // One state named three times over is still one state.
    expect(s.names({ states: ['sealed', 'sealed', 'sealed'] })).toEqual(['Sealed.pdf'])
  })

  it('says of a sealed file that it lies nowhere in the folder, wherever it was sealed from', () => {
    const s = setUp()
    s.sealed(s.alder, s.alderFolder, 'Sealed from Tax.pdf', { rel_path: 'Tax/2026/Sealed from Tax.pdf' })
    s.file(s.alderFolder, 'Accounts/In Accounts.pdf')
    s.file(s.alderFolder, 'setup.exe')
    const [inAccounts, sealedOne, program] = s.search().rows
    expect(sealedOne).toMatchObject({ fileName: 'Sealed from Tax.pdf', subFolder: null, folder: '' })
    expect(inAccounts).toMatchObject({ subFolder: 'Accounts', folder: 'Accounts' })
    // By folder, it stands with the files at the top, before those in Accounts.
    expect(s.names({ sort: { by: 'folder', dir: 'asc' } })).toEqual(['Sealed from Tax.pdf', 'setup.exe', 'In Accounts.pdf'])
    // A program is shown in its folder, never run: the answer says which files open in their own program.
    expect([inAccounts.opensDirectly, program.opensDirectly]).toEqual([true, false])
  })

  it('holds every part of a search together', () => {
    const s = setUp()
    const urgent = s.tag('Urgent')
    const wanted = s.file(s.alderFolder, 'Accounts/Draft accounts.pdf', { note: 'For the director', modified_at: '2026-12-05T12:00:00.000Z' })
    // Each of the others fails one part.
    const others = [
      s.file(s.alderFolder, 'Accounts/Draft accounts.docx', { note: 'For the director', modified_at: '2026-12-05T12:00:00.000Z' }),
      s.file(s.alderFolder, 'Accounts/Draft ledger.pdf', { note: 'For the director', modified_at: '2026-12-05T12:00:00.000Z' }),
      s.file(s.alderFolder, 'Accounts/Draft accounts old.pdf', { note: 'For the director', modified_at: '2026-11-05T12:00:00.000Z' }),
      s.file(s.alderFolder, 'Accounts/Draft accounts gone.pdf', { note: 'For the director', modified_at: '2026-12-05T12:00:00.000Z', ...missing }),
      s.file(s.birchFolder, 'Accounts/Draft accounts.pdf', { note: 'For the director', modified_at: '2026-12-05T12:00:00.000Z' }),
      s.file(s.alderFolder, 'Accounts/Draft accounts untagged.pdf', { note: 'For the director', modified_at: '2026-12-05T12:00:00.000Z' })
    ]
    for (const id of [wanted, ...others.slice(0, 5)]) s.carry(id, urgent)
    const all: FileSearchQuery = { text: 'accounts director', tagIds: [urgent], kinds: ['pdf'], from: '2026-12-01', to: '2026-12-31', states: ['present'], clientId: s.alder }
    expect(s.search(all).rows.map((row) => row.id)).toEqual([wanted])
    expect(s.search(all).total).toBe(1)
  })
})

describe('the order and the pages', () => {
  const filled = () => {
    const s = setUp()
    s.file(s.birchFolder, 'Tax/2026/beta.pdf', { size_bytes: 300, modified_at: '2026-12-03T10:00:00.000Z', created_at: '2026-12-04T10:00:00.000Z' })
    s.file(s.alderFolder, 'Accounts/Alpha.pdf', { size_bytes: 100, modified_at: '2026-12-01T10:00:00.000Z', created_at: '2026-12-06T10:00:00.000Z' })
    s.file(s.cedarFolder, 'gamma.pdf', { size_bytes: 200, modified_at: '2026-12-02T10:00:00.000Z', created_at: '2026-12-05T10:00:00.000Z' })
    s.sealed(s.alder, s.alderFolder, 'Delta.pdf', { size_bytes: 400, created_at: '2026-12-07T10:00:00.000Z' })
    return s
  }

  it('sorts by each column, up and down', () => {
    const s = filled()
    const by = (key: (typeof FILE_SEARCH_SORT_KEYS)[number], dir: 'asc' | 'desc'): string[] => s.names({ sort: { by: key, dir } })
    expect(FILE_SEARCH_SORT_KEYS).toEqual(['name', 'client', 'folder', 'size', 'modified', 'added'])
    expect(by('name', 'asc')).toEqual(['Alpha.pdf', 'beta.pdf', 'Delta.pdf', 'gamma.pdf'])
    expect(by('name', 'desc')).toEqual(['gamma.pdf', 'Delta.pdf', 'beta.pdf', 'Alpha.pdf'])
    // Alder's two tie on the client and stand by name, A to Z, whichever way the column runs.
    expect(by('client', 'asc')).toEqual(['Alpha.pdf', 'Delta.pdf', 'beta.pdf', 'gamma.pdf'])
    expect(by('client', 'desc')).toEqual(['gamma.pdf', 'beta.pdf', 'Alpha.pdf', 'Delta.pdf'])
    // The top of a folder, and a sealed file, which lies in none, stand first.
    expect(by('folder', 'asc')).toEqual(['Delta.pdf', 'gamma.pdf', 'Alpha.pdf', 'beta.pdf'])
    expect(by('folder', 'desc')).toEqual(['beta.pdf', 'Alpha.pdf', 'Delta.pdf', 'gamma.pdf'])
    expect(by('size', 'asc')).toEqual(['Alpha.pdf', 'gamma.pdf', 'beta.pdf', 'Delta.pdf'])
    expect(by('size', 'desc')).toEqual(['Delta.pdf', 'beta.pdf', 'gamma.pdf', 'Alpha.pdf'])
    // A file with no modified time stands last, whichever way the column runs.
    expect(by('modified', 'asc')).toEqual(['Alpha.pdf', 'gamma.pdf', 'beta.pdf', 'Delta.pdf'])
    expect(by('modified', 'desc')).toEqual(['beta.pdf', 'gamma.pdf', 'Alpha.pdf', 'Delta.pdf'])
    expect(by('added', 'asc')).toEqual(['beta.pdf', 'gamma.pdf', 'Alpha.pdf', 'Delta.pdf'])
    expect(by('added', 'desc')).toEqual(['Delta.pdf', 'Alpha.pdf', 'gamma.pdf', 'beta.pdf'])
    expect(s.search({ sort: { by: 'size', dir: 'desc' } }).sort).toEqual({ by: 'size', dir: 'desc' })
    // A column with no direction runs upwards, and no column is by name.
    expect(searchFiles(s.db, partner, { sort: { by: 'size' } })).toMatchObject({ sort: { by: 'size', dir: 'asc' } })
    expect(searchFiles(s.db, partner, { sort: { by: 'size' } }).rows.map((row) => row.fileName)).toEqual(by('size', 'asc'))
    expect(searchFiles(s.db, partner, { sort: { dir: 'desc' } }).rows.map((row) => row.fileName)).toEqual(by('name', 'desc'))
  })

  it('sorts by the client’s name, case aside, and not by its code', () => {
    const s = setUp()
    // By name this client stands between Alder and Birch; by code, after Cedar; by the letters' own case, before all three.
    const aspen = addClient(s.db, { code: 'CL0099', name: 'aspen Antiques Ltd', assignedTo: partner.id })
    const aspenFolder = s.insert('file_folders', { client_id: aspen, folder_name: 'CL0099 aspen Antiques Ltd' })
    s.file(s.cedarFolder, 'c.pdf')
    s.file(aspenFolder, 'd.pdf')
    s.file(s.alderFolder, 'a.pdf')
    s.file(s.birchFolder, 'b.pdf')
    expect(s.search({ sort: { by: 'client', dir: 'asc' } }).rows.map((row) => row.client.name)).toEqual(['Alder Joinery Ltd', 'aspen Antiques Ltd', 'Birch Bakery Ltd', 'Cedar Cycles Ltd'])
    expect(s.names({ sort: { by: 'client', dir: 'desc' } })).toEqual(['c.pdf', 'b.pdf', 'd.pdf', 'a.pdf'])
  })

  it('puts files of one name in the order of their clients’ codes, then their records', () => {
    const s = setUp()
    const inCedar = s.file(s.cedarFolder, 'Accounts.pdf')
    const inAlderTax = s.file(s.alderFolder, 'Tax/Accounts.pdf')
    const inBirch = s.file(s.birchFolder, 'accounts.pdf')
    const inAlder = s.file(s.alderFolder, 'Accounts/Accounts.pdf')
    expect(s.search().rows.map((row) => row.id)).toEqual([inAlderTax, inAlder, inBirch, inCedar])
    expect(s.search({ sort: { by: 'size', dir: 'desc' } }).rows.map((row) => row.id)).toEqual([inAlderTax, inAlder, inBirch, inCedar])
  })

  it('answers fifty to a page, each file on one page, and the last page when asked for one past it', () => {
    const s = setUp()
    const made = Array.from({ length: 120 }, (_, i) => `File ${String(i + 1).padStart(3, '0')}.pdf`)
    made.forEach((name, i) => void s.file(i % 2 ? s.alderFolder : s.birchFolder, name))
    const first = s.search()
    expect(first).toMatchObject({ total: 120, pages: 3, page: 1, pageSize: 50 })
    expect(first.rows.map((row) => row.fileName)).toEqual(made.slice(0, 50))
    expect(s.names({ page: 2 })).toEqual(made.slice(50, 100))
    const last = s.search({ page: 3 })
    expect(last.rows.map((row) => row.fileName)).toEqual(made.slice(100))
    expect(s.search({ page: 9 })).toEqual({ ...last, page: 3 })
    // The count is of the search, not of the page: a member of staff's pages are of their own clients' files.
    expect(s.search({ page: 2 }, staff)).toMatchObject({ total: 60, pages: 2, page: 2 })
    expect(s.search({ page: 2 }, staff).rows).toHaveLength(10)
    // Part of a word is enough: 012, 112 and 120.
    expect(s.search({ text: 'file 12' })).toMatchObject({ total: 3, pages: 1 })
  })
})

describe('what a search refuses', () => {
  it('refuses what a screen could not have sent, naming the part', () => {
    const { db } = setUp()
    const refused = (req: unknown): { code: string; field: string | null } => refusal(() => searchFiles(db, partner, req))
    expect(refused([])).toMatchObject({ code: 'invalid' })
    expect(refused('accounts')).toMatchObject({ code: 'invalid' })
    expect(refused({ text: 'x'.repeat(MAX_SEARCH_TEXT + 1) })).toEqual({ code: 'invalid', field: 'text' })
    expect(refused({ text: ['a'] })).toEqual({ code: 'invalid', field: 'text' })
    expect(refused({ tagIds: 4 })).toEqual({ code: 'invalid', field: 'tagIds' })
    expect(refused({ tagIds: ['four'] })).toEqual({ code: 'invalid', field: 'tagIds' })
    expect(refused({ tagIds: [1.5] })).toEqual({ code: 'invalid', field: 'tagIds' })
    expect(refused({ tagIds: [0] })).toEqual({ code: 'invalid', field: 'tagIds' })
    expect(refused({ tagIds: Array.from({ length: MOST_SEARCH_TAGS + 1 }, (_, i) => i + 1) })).toEqual({ code: 'invalid', field: 'tagIds' })
    expect(refused({ kinds: 'pdf' })).toEqual({ code: 'invalid', field: 'kinds' })
    expect(refused({ kinds: ['pdf', 'zip'] })).toEqual({ code: 'invalid', field: 'kinds' })
    expect(refused({ kinds: [null] })).toEqual({ code: 'invalid', field: 'kinds' })
    expect(refused({ kinds: [...FILE_KINDS, 'pdf'] })).toEqual({ code: 'invalid', field: 'kinds' })
    expect(refused({ states: ['present', 'present', 'present', 'present'] })).toEqual({ code: 'invalid', field: 'states' })
    expect(refused({ states: ['present', 'deleted'] })).toEqual({ code: 'invalid', field: 'states' })
    expect(refused({ states: 'present' })).toEqual({ code: 'invalid', field: 'states' })
    expect(refused({ from: '2026-02-30' })).toEqual({ code: 'invalid', field: 'from' })
    expect(refused({ to: 'yesterday' })).toEqual({ code: 'invalid', field: 'to' })
    expect(refused({ from: '2026-12-02', to: '2026-12-01' })).toEqual({ code: 'invalid', field: 'to' })
    expect(refused({ clientId: 'CL0041' })).toEqual({ code: 'invalid', field: 'clientId' })
    expect(refused({ page: 0 })).toEqual({ code: 'invalid', field: 'page' })
    expect(refused({ page: 1.5 })).toEqual({ code: 'invalid', field: 'page' })
    expect(refused({ sort: 'name' })).toEqual({ code: 'invalid', field: 'sort' })
    expect(refused({ sort: { by: 'colour', dir: 'asc' } })).toEqual({ code: 'invalid', field: 'sort' })
    expect(refused({ sort: { by: 'name', dir: 'sideways' } })).toEqual({ code: 'invalid', field: 'sort' })
    // The most tags that may be named are taken.
    expect(refused({ tagIds: Array.from({ length: MOST_SEARCH_TAGS }, (_, i) => i + 1) })).toEqual({ code: 'no error', field: null })
    expect(refused({ from: '2026-12-01', to: '2026-12-01' })).toEqual({ code: 'no error', field: null })
  })

  it('takes a search’s words as words, never as part of the question it asks the database', () => {
    const s = setUp()
    s.file(s.alderFolder, "O'Brien %_ accounts.pdf")
    s.file(s.alderFolder, 'Other.pdf')
    expect(s.names({ text: "o'brien" })).toEqual(["O'Brien %_ accounts.pdf"])
    expect(s.search({ text: "'; DROP TABLE client_files; --" }).total).toBe(0)
    expect(s.search({ text: '%' }).total).toBe(2)
    expect(s.search().total).toBe(2)
  })
})

describe('the questions the search asks the database', () => {
  /** The plan of every question one search asks, by the question. */
  function plansOf(db: Db, actor: Actor, query: FileSearchQuery): string[] {
    const asked: string[] = []
    const watched = new Proxy(db, {
      get(target, key) {
        if (key !== 'prepare') return Reflect.get(target, key) as unknown
        return (sql: string) => {
          asked.push(sql)
          return target.prepare(sql)
        }
      }
    })
    searchFiles(watched, actor, query)
    return asked.map((sql) => {
      const steps = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array.from({ length: sql.split('?').length - 1 }, () => null)) as Array<{ detail: string }>
      return steps.map((step) => step.detail).join('\n')
    })
  }

  it('reads one client’s files by the index’s own indexes', () => {
    const s = setUp()
    const plans = plansOf(s.db, partner, { clientId: s.alder, states: ['present'] })
    const [count, page] = plans.filter((plan) => plan.includes('client_files') || / f /.test(plan))
    for (const plan of [count, page]) {
      expect(plan).toMatch(/SEARCH ff USING (COVERING )?INDEX file_folders_client \(client_id=\?\)/)
      expect(plan).toMatch(/SEARCH f USING (COVERING )?INDEX client_files_(folder|place) \(folder_id=\?/)
    }
  })

  it('looks a tag’s files up by the tags’ own index, and never reads every tag on every file', () => {
    const s = setUp()
    const urgent = s.tag('Urgent')
    for (const plan of plansOf(s.db, staff, { tagIds: [urgent], text: 'accounts' })) {
      expect(plan).not.toMatch(/SCAN t\b/)
      expect(plan).not.toMatch(/SCAN client_file_tags\b/)
    }
  })
})

describe('how long a search takes', () => {
  /** The budget for a list read (04_TRD.md §6.4), in milliseconds. */
  const BUDGET_MS = 200
  /** Timed calls per search, after one to warm up. */
  const RUNS = 5
  const CLIENTS = 200
  const FILES = 20_000
  const ENDINGS = ['pdf', 'xlsx', 'docx', 'jpg', 'msg', 'zip']
  const SUB_FOLDERS = ['Accounts', 'Tax returns', 'VAT', 'Payroll', 'Correspondence']
  let db: Db
  let parentTag = 0
  /** What was made, to work out what each search should find. */
  const made: Array<{ name: string; note: string | null; ending: string }> = []

  beforeAll(() => {
    db = practice().db
    const insert = inserter(db)
    const people = [partner.id, manager.id, staff.id]
    parentTag = insert('file_tags', { name: 'Made-up paperwork' })
    const tags = Array.from({ length: 8 }, (_, i) => insert('file_tags', { name: `Made-up tag ${i + 1}`, parent_id: i < 4 ? parentTag : null }))
    const client = db.prepare("INSERT INTO clients (code, name, type, status, assigned_to) VALUES (?, ?, 'company', 'active', ?)")
    const folder = db.prepare("INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, '2026-12-01T09:00:00.000Z')")
    const file = db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, modified_at, note) VALUES (?, ?, ?, ?, ?, ?)')
    const link = db.prepare('INSERT INTO client_file_tags (file_id, tag_id) VALUES (?, ?)')
    db.transaction(() => {
      const folders: number[] = []
      for (let i = 1; i <= CLIENTS; i++) {
        const code = `SF${String(i).padStart(4, '0')}`
        const clientId = Number(client.run(code, `Made Up Client ${i} Ltd`, people[i % people.length]).lastInsertRowid)
        folders.push(Number(folder.run(clientId, `${code} Made Up Client ${i} Ltd`).lastInsertRowid))
      }
      for (let i = 0; i < FILES; i++) {
        const name = `Made-up paper ${i} year ${2020 + (i % 7)}.${ENDINGS[i % ENDINGS.length]}`
        const modified = new Date(Date.UTC(2026, 0, 1) + (i % 360) * 86_400_000 + (i % 1_000) * 1_000).toISOString()
        const note = i % 4 === 0 ? `A made-up note about paper ${i}` : null
        made.push({ name, note, ending: ENDINGS[i % ENDINGS.length] })
        const id = Number(file.run(folders[i % CLIENTS], `${SUB_FOLDERS[i % SUB_FOLDERS.length]}/${name}`, name, 1_000 + (i % 5_000), modified, note).lastInsertRowid)
        if (i % 3 === 0) link.run(id, tags[i % tags.length])
        if (i % 10 === 0) link.run(id, tags[(i + 1) % tags.length])
      }
    })()
  }, 120_000)

  afterAll(() => cleanUp())

  /** Every word of a search in a file's name or its note, as the app's lists search. */
  const worded =
    (text: string) =>
    (f: (typeof made)[number]): boolean => {
      const searched = searchWords(`${f.name} ${f.note ?? ''}`)
      return searchWords(text).split(' ').every((word) => searched.includes(word))
    }
  /** What a search should find, where it can be worked out from what was made: every file, or those that pass. */
  const SEARCHES: Array<{ what: string; query: FileSearchQuery; by?: Actor; finds?: (f: (typeof made)[number]) => boolean }> = [
    { what: 'every file, the first page', query: {}, finds: () => true },
    { what: 'every file, the last page, largest first', query: { sort: { by: 'size', dir: 'desc' }, page: FILES / FILE_SEARCH_PAGE_SIZE }, finds: () => true },
    { what: 'every file, by folder', query: { sort: { by: 'folder', dir: 'asc' } }, finds: () => true },
    { what: 'two words', query: { text: 'paper 2023' }, finds: worded('paper 2023') },
    { what: 'words in the note alone', query: { text: 'note about' }, finds: (f) => f.note !== null },
    { what: 'a tag with tags under it', query: { tagIds: [0] } },
    { what: 'two kinds and Other', query: { kinds: ['pdf', 'spreadsheet', 'other'] }, finds: (f) => ['pdf', 'xlsx', 'zip'].includes(f.ending) },
    { what: 'a month, newest first', query: { from: '2026-06-01', to: '2026-06-30', sort: { by: 'modified', dir: 'desc' } } },
    { what: 'a member of staff’s own clients’ files', query: { text: 'paper' }, by: staff },
    { what: 'everything at once', query: { text: 'made paper', tagIds: [0], kinds: ['pdf', 'email'], from: '2026-01-01', to: '2026-12-31', states: ['present', 'missing'], sort: { by: 'client', dir: 'desc' } } }
  ]

  it('holds the made-up practice', () => {
    expect(db.prepare('SELECT count(*) AS n FROM client_files').get()).toEqual({ n: FILES })
    expect(searchFiles(db, partner, {}).total).toBe(FILES)
    // A third of the clients are the member of staff's.
    expect(searchFiles(db, staff, {}).total).toBeGreaterThan(FILES / 4)
    expect(searchFiles(db, staff, {}).total).toBeLessThan(FILES / 2)
  })

  it.for(SEARCHES.map((search) => [search.what, search] as const))(`%s, within ${BUDGET_MS} ms`, ([, search], { annotate }) => {
    // The tag is only known once the practice is made.
    const query: FileSearchQuery = search.query.tagIds ? { ...search.query, tagIds: [parentTag] } : search.query
    const actor = search.by ?? partner
    const found = searchFiles(db, actor, query)
    if (search.finds) expect(found.total).toBe(made.filter(search.finds).length)
    expect(found.total).toBeGreaterThan(0)
    expect(found.rows.length).toBe(Math.min(FILE_SEARCH_PAGE_SIZE, found.total - (found.page - 1) * FILE_SEARCH_PAGE_SIZE))
    const times: number[] = []
    for (let run = 0; run < RUNS; run++) {
      const started = performance.now()
      searchFiles(db, actor, query)
      times.push(performance.now() - started)
    }
    const sorted = [...times].sort((a, b) => a - b)
    const median = sorted[Math.floor(RUNS / 2)]
    const timings = `median ${median.toFixed(1)} ms, worst ${sorted[RUNS - 1].toFixed(1)} ms over ${RUNS} runs (${times.map((t) => t.toFixed(1)).join(', ')})`
    void annotate(`${search.what}: ${timings}`)
    expect(median, `${search.what} took ${timings}; the budget is ${BUDGET_MS} ms`).toBeLessThanOrEqual(BUDGET_MS)
  })
})
