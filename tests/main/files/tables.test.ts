/**
 * P11.9b: the files domain's first tables as migration 1301_client_files
 * makes them (docs/05_Schema.md §6.7.4 to §6.7.6): the domain's range, the
 * three STRICT tables, each one's own pair of instant triggers, and what a
 * single row can and cannot hold.
 *
 * `file_folders` is each client's folder in the client-folders place,
 * `client_files` the index of the files in it, `file_scans` the record of
 * each scan. Clients, people and file names here are made up.
 */
import { describe, expect, it } from 'vitest'
import { openMemoryDatabase } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS, MIGRATION_GROUPS } from '@main/db/migrations'
import { CLIENT_FILES_INSTANTS, FILE_FOLDERS_INSTANTS, FILE_SCANS_INSTANTS } from '@main/db/migrations/1300_files/1301_client_files'
import { CLIENT_FILE_SOURCES, CLIENT_FILE_STATES, FILE_FOLDER_KINDS, FILE_SCAN_CAUSES } from '@shared/domain/files'

type Db = ReturnType<typeof openMemoryDatabase>
type Row = Record<string, unknown>

const GOOD = '2026-12-25T10:15:30.250Z'
const LATER = '2026-12-25T11:15:30.250Z'
const BAD_INSTANTS = ['2026-12-25', '2026-12-25T10:15:30Z', '2026-12-25 10:15:30.250', '2026-13-01T00:00:00.000Z', 'this morning']
const NOT_AN_INSTANT = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/
const SHA = 'a3'.repeat(32)

/** Inserts a row from its columns and gives its id. */
function insert(db: Db, table: string, row: Row): number {
  const columns = Object.keys(row)
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  return Number(db.prepare(sql).run(...columns.map((c) => row[c])).lastInsertRowid)
}

/** A migrated database with two people, two clients and a folder record for each client. */
function setUp() {
  const db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  db.prepare("INSERT INTO users (id, username, name, role) VALUES (1, 'pat.partner', 'Pat Partner', 'partner'), (2, 'sam.staff', 'Sam Staff', 'staff')").run()
  const client = (code: string, name: string): number => insert(db, 'clients', { code, name, type: 'company', status: 'active' })
  const alder = client('CL0041', 'Alder Joinery Ltd')
  const birch = client('CL0042', 'Birch Bakery Ltd')
  const folder = (row: Row): number => insert(db, 'file_folders', { client_id: alder, folder_name: 'CL0041 Alder Joinery Ltd', ...row })
  const alderFolder = folder({})
  const birchFolder = folder({ client_id: birch, folder_name: 'CL0042 Birch Bakery Ltd' })
  const file = (row: Row): number => insert(db, 'client_files', { folder_id: alderFolder, rel_path: 'Accounts/Accounts 2026.pdf', file_name: 'Accounts 2026.pdf', size_bytes: 1024, ...row })
  const scan = (row: Row): number => insert(db, 'file_scans', { cause: 'hourly', started_at: GOOD, ...row })
  const document = (clientId: number): number =>
    insert(db, 'documents', { client_id: clientId, file_name: 'Passport.pdf', rel_path: 'CL0041/1-passport.pdf.enc', category: 'identity', size_bytes: 2048, added_by: 1 })
  const count = (table: string): number => Number(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get())
  const get = (table: string, id: number): Row => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row
  return { db, alder, birch, alderFolder, birchFolder, folder, file, scan, document, count, get }
}

describe('the files domain’s migrations', () => {
  it('have the range 1300 to 1399, above every domain that was there before, and start with 1301_client_files', () => {
    const group = MIGRATION_GROUPS.find((g) => g.domain === 'files')
    expect(group).toMatchObject({ from: 1300, to: 1399 })
    expect(group?.migrations[0]?.id).toBe('1301_client_files')
    // A later domain's range is above this one; every range is apart from it.
    for (const other of MIGRATION_GROUPS) if (other.domain !== 'files') expect(other.to < 1300 || other.from > 1399, other.domain).toBe(true)
  })

  it('make three STRICT tables in 1301_client_files and change no table that was there', () => {
    const before = openMemoryDatabase()
    migrate(before, MIGRATIONS.filter((m) => m.id < '1300'))
    // Up to 1301 alone, so that a later migration of the range adds nothing to what is counted here.
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => m.id < '1302'))
    const shape = (d: Db): Map<string, string> =>
      new Map((d.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string; sql: string }>).map((t) => [t.name, t.sql]))
    const was = shape(before)
    const is = shape(db)
    expect([...is.keys()].filter((name) => !was.has(name)).sort()).toEqual(['client_files', 'file_folders', 'file_scans'])
    for (const [name, sql] of was) expect(is.get(name), name).toBe(sql)
    const strict = db.prepare("SELECT name FROM pragma_table_list WHERE strict = 1 AND name IN ('client_files', 'file_folders', 'file_scans') ORDER BY name").pluck().all()
    expect(strict).toEqual(['client_files', 'file_folders', 'file_scans'])
  })

  it.each([
    ['file_folders', FILE_FOLDERS_INSTANTS],
    ['client_files', CLIENT_FILES_INSTANTS],
    ['file_scans', FILE_SCANS_INSTANTS]
  ] as const)('give %s its own pair of instant triggers, over every time it holds', (table, instants) => {
    const { db } = setUp()
    const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
    expect([...instants].sort()).toEqual(columns.filter((c) => c.endsWith('_at') || c.endsWith('_since')).sort())
    const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name").all(table) as Array<{ name: string; sql: string }>
    expect(triggers.map((t) => t.name)).toEqual([`${table}_instant_insert`, `${table}_instant_update`])
    expect(triggers[1]?.sql).toContain(`BEFORE UPDATE OF ${instants.join(', ')} ON ${table}`)
    for (const column of instants) for (const trigger of triggers) expect(trigger.sql, column).toContain(`NEW.${column}`)
  })
})

describe('a client folder’s record', () => {
  it('is a client’s by default, with its times unset until the folder is made', () => {
    const { get, alderFolder, alder } = setUp()
    const row = get('file_folders', alderFolder)
    expect(row).toMatchObject({ kind: 'client', client_id: alder, folder_name: 'CL0041 Alder Joinery Ltd', made_at: null, seen_at: null, missing_since: null, created_by: null })
    expect(String(row.created_at)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })

  it('takes each kind the shared list names, and no other', () => {
    const { db, folder } = setUp()
    expect([...FILE_FOLDER_KINDS]).toEqual(['client', 'enquiry'])
    folder({ kind: 'enquiry', client_id: null, folder_name: 'E-0007 Cedar Cycles' })
    expect(() => folder({ kind: 'prospect', client_id: null, folder_name: 'P-0001 Dogwood Dairy' })).toThrow(/CHECK constraint failed/)
    expect(() => db.prepare("UPDATE file_folders SET kind = 'archive'").run()).toThrow(/CHECK constraint failed/)
  })

  it('needs its client when it is a client’s folder', () => {
    const { folder } = setUp()
    expect(() => folder({ client_id: null, folder_name: 'CL0099 Nobody Ltd' })).toThrow(/CHECK constraint failed/)
    expect(() => folder({ client_id: 9999, folder_name: 'CL0099 Nobody Ltd' })).toThrow(/FOREIGN KEY constraint failed/)
  })

  it('is one for each client', () => {
    const { folder, alder } = setUp()
    expect(() => folder({ client_id: alder, folder_name: 'CL0041 Alder Joinery (old)' })).toThrow(/UNIQUE constraint failed/)
  })

  it('has a name no other folder of its kind has, whatever the case of its letters', () => {
    const { db, birchFolder, folder } = setUp()
    expect(() => db.prepare('UPDATE file_folders SET folder_name = ? WHERE id = ?').run('cl0041 ALDER joinery ltd', birchFolder)).toThrow(/UNIQUE constraint failed/)
    // An enquiry's folder lies under Enquiries, so it may share a name with a client's.
    folder({ kind: 'enquiry', client_id: null, folder_name: 'CL0041 Alder Joinery Ltd' })
    expect(() => folder({ kind: 'enquiry', client_id: null, folder_name: 'cl0041 alder joinery ltd' })).toThrow(/UNIQUE constraint failed/)
  })

  it.each([
    ['blank', '   '],
    ['empty', ''],
    ['with a slash', 'CL0042/Birch'],
    ['with a backslash', 'CL0042\\Birch'],
    ['the folder itself', '.'],
    ['the folder above', '..'],
    ['hidden', '.CL0042 Birch']
  ])('refuses a name that is %s', (_what, name) => {
    const { db, birchFolder } = setUp()
    expect(() => db.prepare('UPDATE file_folders SET folder_name = ? WHERE id = ?').run(name, birchFolder)).toThrow(/CHECK constraint failed/)
  })

  it('takes a name with spaces, dots, brackets and letters of any language', () => {
    const { db, birchFolder, get } = setUp()
    for (const name of ['CL0042 Birch & Søn (Bakery) Ltd.', 'CL0042 Bäckerei Müller GmbH', 'CL0042 বার্চ বেকারি']) {
      db.prepare('UPDATE file_folders SET folder_name = ? WHERE id = ?').run(name, birchFolder)
      expect(get('file_folders', birchFolder).folder_name).toBe(name)
    }
  })

  it('can be missing only once it has been made', () => {
    const { db, alderFolder } = setUp()
    const set = db.prepare('UPDATE file_folders SET made_at = ?, missing_since = ? WHERE id = ?')
    expect(() => set.run(null, GOOD, alderFolder)).toThrow(/CHECK constraint failed/)
    set.run(GOOD, LATER, alderFolder)
    set.run(GOOD, null, alderFolder)
  })

  it('refuses a time that is not an instant, on insert and on update, and takes a good one or none', () => {
    const { db, alderFolder, folder } = setUp()
    for (const bad of BAD_INSTANTS) {
      for (const column of ['made_at', 'seen_at', 'created_at', 'updated_at']) {
        expect(() => db.prepare(`UPDATE file_folders SET ${column} = ? WHERE id = ?`).run(bad, alderFolder), `${column} ${bad}`).toThrow(NOT_AN_INSTANT)
      }
      expect(() => folder({ kind: 'enquiry', client_id: null, folder_name: `E ${bad}`, made_at: bad }), bad).toThrow(NOT_AN_INSTANT)
    }
    db.prepare('UPDATE file_folders SET made_at = ?, seen_at = ?, missing_since = ? WHERE id = ?').run(GOOD, LATER, LATER, alderFolder)
    expect(() => db.prepare("UPDATE file_folders SET missing_since = 'last week' WHERE id = ?").run(alderFolder)).toThrow(NOT_AN_INSTANT)
    db.prepare('UPDATE file_folders SET seen_at = NULL, missing_since = NULL WHERE id = ?').run(alderFolder)
  })

  it('goes with its client while it holds no file’s record', () => {
    const { db, birch, count } = setUp()
    db.prepare('DELETE FROM clients WHERE id = ?').run(birch)
    expect(count('file_folders')).toBe(1)
    expect(db.prepare('SELECT client_id FROM file_folders').pluck().all()).not.toContain(birch)
  })

  it('keeps its client while it holds a file’s record, present, missing or sealed', () => {
    for (const state of CLIENT_FILE_STATES) {
      const { db, alder, alderFolder, file, document, count } = setUp()
      file(state === 'missing' ? { state, missing_since: GOOD } : state === 'sealed' ? { state, document_id: document(alder) } : { state })
      if (state === 'sealed') continue // its stored document keeps the client already (documents.client_id)
      expect(() => db.prepare('DELETE FROM clients WHERE id = ?').run(alder), state).toThrow(/FOREIGN KEY constraint failed/)
      expect(() => db.prepare('DELETE FROM file_folders WHERE id = ?').run(alderFolder), state).toThrow(/FOREIGN KEY constraint failed/)
      expect(count('clients')).toBe(2)
    }
  })

  it('keeps the record, and clears who made or changed it, when that person is removed', () => {
    const { db, alderFolder, get } = setUp()
    db.prepare('UPDATE file_folders SET created_by = 2, updated_by = 2 WHERE id = ?').run(alderFolder)
    db.prepare('DELETE FROM users WHERE id = 2').run()
    expect(get('file_folders', alderFolder)).toMatchObject({ created_by: null, updated_by: null })
  })
})

describe('a file’s record in the index', () => {
  it('is present and found by a scan by default, with nothing read yet', () => {
    const { file, get } = setUp()
    expect(get('client_files', file({}))).toMatchObject({
      state: 'present',
      source: 'folder',
      modified_at: null,
      os_file_id: null,
      sha256: null,
      missing_since: null,
      document_id: null,
      note: null,
      added_by: null,
      last_seen_at: null
    })
  })

  it('takes each state and each source the shared lists name, and no other', () => {
    const { db, alder, file, document } = setUp()
    expect([...CLIENT_FILE_STATES]).toEqual(['present', 'missing', 'sealed'])
    expect([...CLIENT_FILE_SOURCES]).toEqual(['app', 'folder', 'email', 'whatsapp', 'scan', 'generated'])
    CLIENT_FILE_SOURCES.forEach((source, i) => file({ source, rel_path: `General/from-${i}.pdf`, file_name: `from-${i}.pdf` }))
    file({ state: 'missing', missing_since: GOOD, rel_path: 'General/gone.pdf', file_name: 'gone.pdf' })
    file({ state: 'sealed', document_id: document(alder), rel_path: 'Passport.pdf', file_name: 'Passport.pdf' })
    expect(() => file({ state: 'deleted', rel_path: 'General/x.pdf', file_name: 'x.pdf' })).toThrow(/CHECK constraint failed/)
    expect(() => file({ source: 'fax', rel_path: 'General/y.pdf', file_name: 'y.pdf' })).toThrow(/CHECK constraint failed/)
    expect(() => db.prepare("UPDATE client_files SET source = 'post'").run()).toThrow(/CHECK constraint failed/)
  })

  it.each([
    ['empty', '', 'a.pdf'],
    ['starting at the root', '/Accounts/a.pdf', 'a.pdf'],
    ['ending in a slash', 'Accounts/a.pdf/', 'a.pdf'],
    ['with an empty part', 'Accounts//a.pdf', 'a.pdf'],
    ['through the folder itself', 'Accounts/./a.pdf', 'a.pdf'],
    ['starting in the folder itself', './a.pdf', 'a.pdf'],
    ['climbing out of its folder', '../CL0042 Birch Bakery Ltd/a.pdf', 'a.pdf'],
    ['climbing out through a sub-folder', 'Accounts/../../a.pdf', 'a.pdf'],
    ['ending above itself', 'Accounts/..', '..'],
    ['written with backslashes', 'Accounts\\a.pdf', 'Accounts\\a.pdf'],
    ['climbing out with backslashes', '..\\..\\a.pdf', '..\\..\\a.pdf']
  ])('refuses a path that is %s', (_what, relPath, fileName) => {
    const { file } = setUp()
    expect(() => file({ rel_path: relPath, file_name: fileName })).toThrow(/CHECK constraint failed/)
  })

  it('takes a path at the top of the folder or any depth inside it, with dots and spaces in its names', () => {
    const { file, get } = setUp()
    for (const [relPath, fileName] of [
      ['Letter.docx', 'Letter.docx'],
      ['Tax returns/2025-26/SA100 v1.2 (final).pdf', 'SA100 v1.2 (final).pdf'],
      ['General/...and more.txt', '...and more.txt'],
      ['General/.. notes ../a..b.txt', 'a..b.txt'],
      ['Correspondence/ড্রাফট চিঠি.pdf', 'ড্রাফট চিঠি.pdf']
    ] as const) {
      expect(get('client_files', file({ rel_path: relPath, file_name: fileName }))).toMatchObject({ rel_path: relPath, file_name: fileName })
    }
  })

  it('names the file by the last part of its path, and nothing else', () => {
    const { db, file } = setUp()
    const id = file({})
    for (const name of ['Accounts 2025.pdf', 'counts 2026.pdf', 'Accounts/Accounts 2026.pdf', '', '  ']) {
      expect(() => db.prepare('UPDATE client_files SET file_name = ? WHERE id = ?').run(name, id), name).toThrow(/CHECK constraint failed/)
    }
    expect(() => db.prepare("UPDATE client_files SET rel_path = 'Accounts/Renamed.pdf' WHERE id = ?").run(id)).toThrow(/CHECK constraint failed/)
    db.prepare("UPDATE client_files SET rel_path = 'VAT/Renamed.pdf', file_name = 'Renamed.pdf' WHERE id = ?").run(id)
  })

  it('holds a size that is not below zero, and a fingerprint of 64 lower-case hex characters or none', () => {
    const { db, file } = setUp()
    const id = file({ size_bytes: 0, sha256: SHA, os_file_id: '2049:1310724' })
    expect(() => db.prepare('UPDATE client_files SET size_bytes = -1 WHERE id = ?').run(id)).toThrow(/CHECK constraint failed/)
    for (const bad of ['', 'a3', SHA.slice(1), `${SHA}0`, SHA.toUpperCase(), `${SHA.slice(0, 63)}g`, `${SHA.slice(0, 63)} `]) {
      expect(() => db.prepare('UPDATE client_files SET sha256 = ? WHERE id = ?').run(bad, id), bad).toThrow(/CHECK constraint failed/)
    }
    expect(() => db.prepare("UPDATE client_files SET os_file_id = '' WHERE id = ?").run(id)).toThrow(/CHECK constraint failed/)
    db.prepare('UPDATE client_files SET sha256 = NULL, os_file_id = NULL WHERE id = ?').run(id)
  })

  it('holds a path once among the present files of its folder, and lets a missing or sealed record stand beside a new file', () => {
    const { db, alder, birchFolder, file, document, count } = setUp()
    const first = file({})
    expect(() => file({})).toThrow(/UNIQUE constraint failed/)
    // The same path in another client's folder is another file.
    file({ folder_id: birchFolder })
    // Once the first is missing, a new file may take its place; the missing record stays.
    db.prepare("UPDATE client_files SET state = 'missing', missing_since = ? WHERE id = ?").run(GOOD, first)
    const second = file({})
    // It can't come back to a place another present file holds.
    expect(() => db.prepare("UPDATE client_files SET state = 'present', missing_since = NULL WHERE id = ?").run(first)).toThrow(/UNIQUE constraint failed/)
    // A sealed record doesn't hold the place either.
    db.prepare("UPDATE client_files SET state = 'sealed', document_id = ? WHERE id = ?").run(document(alder), second)
    file({})
    expect(count('client_files')).toBe(4)
  })

  it('has its stored document exactly while it is sealed', () => {
    const { db, alder, file, document } = setUp()
    const id = file({})
    const stored = document(alder)
    expect(() => db.prepare('UPDATE client_files SET document_id = ? WHERE id = ?').run(stored, id)).toThrow(/CHECK constraint failed/)
    expect(() => db.prepare("UPDATE client_files SET state = 'sealed' WHERE id = ?").run(id)).toThrow(/CHECK constraint failed/)
    db.prepare("UPDATE client_files SET state = 'sealed', document_id = ? WHERE id = ?").run(stored, id)
    expect(() => db.prepare("UPDATE client_files SET state = 'present' WHERE id = ?").run(id)).toThrow(/CHECK constraint failed/)
    db.prepare("UPDATE client_files SET state = 'present', document_id = NULL WHERE id = ?").run(id)
  })

  it('has its missing time exactly while it is missing', () => {
    const { db, file } = setUp()
    const id = file({})
    expect(() => db.prepare('UPDATE client_files SET missing_since = ? WHERE id = ?').run(GOOD, id)).toThrow(/CHECK constraint failed/)
    expect(() => db.prepare("UPDATE client_files SET state = 'missing' WHERE id = ?").run(id)).toThrow(/CHECK constraint failed/)
    db.prepare("UPDATE client_files SET state = 'missing', missing_since = ? WHERE id = ?").run(GOOD, id)
    expect(() => db.prepare('UPDATE client_files SET missing_since = NULL WHERE id = ?').run(id)).toThrow(/CHECK constraint failed/)
    db.prepare("UPDATE client_files SET state = 'present', missing_since = NULL WHERE id = ?").run(id)
  })

  it('goes with the stored document a sealed file became, and leaves the other records alone', () => {
    const { db, alder, file, document, count } = setUp()
    const stored = document(alder)
    file({ rel_path: 'General/plain.pdf', file_name: 'plain.pdf' })
    file({ state: 'sealed', document_id: stored, rel_path: 'Passport.pdf', file_name: 'Passport.pdf' })
    db.prepare('DELETE FROM documents WHERE id = ?').run(stored)
    expect(db.prepare('SELECT rel_path FROM client_files').pluck().all()).toEqual(['General/plain.pdf'])
    expect(count('client_files')).toBe(1)
  })

  it('keeps the person who added it, and clears who last changed it when that person is removed', () => {
    const { db, file, get } = setUp()
    const added = file({ source: 'app', added_by: 2 })
    const changed = file({ rel_path: 'General/b.pdf', file_name: 'b.pdf', created_by: 1, updated_by: 1 })
    expect(() => db.prepare('DELETE FROM users WHERE id = 2').run()).toThrow(/FOREIGN KEY constraint failed/)
    expect(get('client_files', added).added_by).toBe(2)
    db.prepare('DELETE FROM users WHERE id = 1').run()
    expect(get('client_files', changed)).toMatchObject({ created_by: null, updated_by: null })
  })

  it('refuses a time that is not an instant, on insert and on update, and takes a good one or none', () => {
    const { db, file } = setUp()
    const id = file({ modified_at: GOOD, last_seen_at: LATER })
    for (const bad of BAD_INSTANTS) {
      for (const column of ['modified_at', 'last_seen_at', 'created_at', 'updated_at']) {
        expect(() => db.prepare(`UPDATE client_files SET ${column} = ? WHERE id = ?`).run(bad, id), `${column} ${bad}`).toThrow(NOT_AN_INSTANT)
      }
      expect(() => file({ rel_path: 'General/c.pdf', file_name: 'c.pdf', modified_at: bad }), bad).toThrow(NOT_AN_INSTANT)
      expect(() => file({ rel_path: 'General/d.pdf', file_name: 'd.pdf', state: 'missing', missing_since: bad }), bad).toThrow(NOT_AN_INSTANT)
    }
    db.prepare('UPDATE client_files SET modified_at = NULL, last_seen_at = NULL WHERE id = ?').run(id)
  })
})

describe('a scan’s record', () => {
  it('starts with nothing counted and not finished', () => {
    const { scan, get } = setUp()
    expect(get('file_scans', scan({}))).toMatchObject({
      cause: 'hourly',
      started_at: GOOD,
      finished_at: null,
      complete: 0,
      folders: 0,
      files: 0,
      added: 0,
      changed: 0,
      moved: 0,
      missing: 0,
      back: 0,
      left_over: 0,
      problem: null,
      pc_name: null,
      started_by: null
    })
  })

  it('takes each cause the shared list names, and no other', () => {
    const { scan } = setUp()
    expect([...FILE_SCAN_CAUSES]).toEqual(['startup', 'hourly', 'manual', 'change'])
    for (const cause of FILE_SCAN_CAUSES) scan({ cause })
    expect(() => scan({ cause: 'nightly' })).toThrow(/CHECK constraint failed/)
    expect(() => scan({ cause: null })).toThrow(/NOT NULL constraint failed/)
  })

  it('counts nothing below zero, and is complete or not', () => {
    const { db, scan } = setUp()
    const id = scan({ finished_at: LATER, complete: 1, folders: 12, files: 340, added: 3, changed: 2, moved: 1, missing: 1, back: 1, left_over: 0 })
    for (const column of ['folders', 'files', 'added', 'changed', 'moved', 'missing', 'back', 'left_over']) {
      expect(() => db.prepare(`UPDATE file_scans SET ${column} = -1 WHERE id = ?`).run(id), column).toThrow(/CHECK constraint failed/)
    }
    expect(() => db.prepare('UPDATE file_scans SET complete = 2 WHERE id = ?').run(id)).toThrow(/CHECK constraint failed/)
  })

  it('finishes no earlier than it started, and is complete only once it has finished', () => {
    const { db, scan } = setUp()
    expect(() => scan({ started_at: LATER, finished_at: GOOD })).toThrow(/CHECK constraint failed/)
    expect(() => scan({ complete: 1 })).toThrow(/CHECK constraint failed/)
    const id = scan({ started_at: GOOD, finished_at: GOOD, complete: 1 })
    expect(() => db.prepare('UPDATE file_scans SET finished_at = NULL WHERE id = ?').run(id)).toThrow(/CHECK constraint failed/)
    // A run that stopped with files left over has finished, and is not complete.
    scan({ finished_at: LATER, complete: 0, left_over: 40, problem: 'The time for one scan ran out.' })
  })

  it('names who started it only when someone pressed Scan now, and keeps the record when that person is removed', () => {
    const { db, scan, get } = setUp()
    expect(() => scan({ cause: 'hourly', started_by: 1 })).toThrow(/CHECK constraint failed/)
    expect(() => scan({ cause: 'startup', started_by: 1 })).toThrow(/CHECK constraint failed/)
    const id = scan({ cause: 'manual', started_by: 2, pc_name: 'MADE-UP-PC' })
    scan({ cause: 'manual' })
    db.prepare('DELETE FROM users WHERE id = 2').run()
    expect(get('file_scans', id)).toMatchObject({ cause: 'manual', started_by: null, pc_name: 'MADE-UP-PC' })
  })

  it('refuses a time that is not an instant, on insert and on update, and needs its start', () => {
    const { db, scan } = setUp()
    const id = scan({})
    for (const bad of BAD_INSTANTS) {
      expect(() => scan({ started_at: bad }), bad).toThrow(NOT_AN_INSTANT)
      for (const column of ['started_at', 'finished_at', 'created_at', 'updated_at']) {
        expect(() => db.prepare(`UPDATE file_scans SET ${column} = ? WHERE id = ?`).run(bad, id), `${column} ${bad}`).toThrow(NOT_AN_INSTANT)
      }
    }
    expect(() => scan({ started_at: null })).toThrow(/NOT NULL constraint failed/)
    db.prepare('UPDATE file_scans SET finished_at = ? WHERE id = ?').run(LATER, id)
  })
})
