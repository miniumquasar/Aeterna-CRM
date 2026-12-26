/**
 * P11.29c: the tag tables as migration 1302_file_tags makes them
 * (docs/05_Schema.md §6.7.7 and §6.7.8): the two STRICT tables, each one's
 * own pair of instant triggers, the ready-made tags it seeds, and what a
 * single row can and cannot hold.
 *
 * `file_tags` is the practice's list of tags, the same for every client;
 * `client_file_tags` says which file carries which tag. What needs other
 * rows (a parent that is one of a tag's own children, three levels at most,
 * a ready-made tag left as it is) is the code's, and tested with it
 * (tests/main/files/tags.test.ts). Clients, people, tags and file names
 * here are made up.
 */
import { describe, expect, it } from 'vitest'
import { openMemoryDatabase } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS, MIGRATION_GROUPS } from '@main/db/migrations'
import { CLIENT_FILE_TAGS_INSTANTS, FILE_TAGS_INSTANTS } from '@main/db/migrations/1300_files/1302_file_tags'
import { INCOMING_FOLDER, SUB_FOLDERS } from '@main/files/names'
import { catalogue, readRegister } from '@main/import/explorer'
import { FILE_TAG_COLOURS, FILE_TAG_KINDS } from '@shared/domain/files'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

type Row = Record<string, unknown>

const GOOD = '2026-12-27T10:15:30.250Z'
const LATER = '2026-12-27T11:15:30.250Z'
const BAD_INSTANTS = ['2026-12-27', '2026-12-27T10:15:30Z', '2026-12-27 10:15:30.250', '2026-13-01T00:00:00.000Z', 'this morning']
const NOT_AN_INSTANT = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** What migration 1302 seeds, copied out: a change to the migration, or to what it seeds, shows here. */
const CATEGORIES = ['Accounts', 'Tax returns', 'VAT', 'Payroll', 'Companies House', 'Engagement and letters', 'Correspondence', 'Bank and finance', 'General', 'Other']
const SOURCES = ['Email', 'WhatsApp', 'Scan']
const SEEDED = 3 + CATEGORIES.length + SOURCES.length

const partner = actorFor('partner')
const staff = actorFor('staff')

/** A migrated database with the three seeded people, two clients (Alder is the member of staff's), a folder for each and a file in each. */
function setUp() {
  const { db } = createTestDb()
  const insert = (table: string, row: Row): number => {
    const columns = Object.keys(row)
    return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c])).lastInsertRowid)
  }
  const alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  const birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  // An enquiry's folder first, so that no folder has its client's id.
  const enquiryFolder = insert('file_folders', { kind: 'enquiry', client_id: null, folder_name: 'E-0007 Cedar Cycles' })
  const alderFolder = insert('file_folders', { client_id: alder, folder_name: 'CL0041 Alder Joinery Ltd' })
  const birchFolder = insert('file_folders', { client_id: birch, folder_name: 'CL0042 Birch Bakery Ltd' })
  const file = (folderId: number, name: string, row: Row = {}): number => insert('client_files', { folder_id: folderId, rel_path: name, file_name: name, size_bytes: 1024, ...row })
  const alderFile = file(alderFolder, 'Accounts 2026.pdf')
  const birchFile = file(birchFolder, 'VAT return.pdf')
  const tag = (row: Row): number => insert('file_tags', row)
  const link = (fileId: unknown, tagId: unknown, row: Row = {}): void => void insert('client_file_tags', { file_id: fileId, tag_id: tagId, ...row })
  const tagId = (name: string, parent: number | null = null): number =>
    Number(db.prepare('SELECT id FROM file_tags WHERE name = ? AND parent_id IS ?').pluck().get(name, parent))
  const count = (table: string): number => Number(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get())
  const get = (id: number): Row => db.prepare('SELECT * FROM file_tags WHERE id = ?').get(id) as Row
  return { db, insert, alder, birch, enquiryFolder, alderFolder, birchFolder, file, alderFile, birchFile, tag, link, tagId, count, get }
}

describe('migration 1302_file_tags', () => {
  it('follows 1301_client_files in the files domain’s range', () => {
    const ids = MIGRATION_GROUPS.find((g) => g.domain === 'files')?.migrations.map((m) => m.id) ?? []
    expect(ids.slice(0, 2)).toEqual(['1301_client_files', '1302_file_tags'])
  })

  it('makes two STRICT tables and changes no table that was there', () => {
    const before = openMemoryDatabase()
    migrate(before, MIGRATIONS.filter((m) => m.id < '1302'))
    // Up to 1302 alone, so that a later migration of the range adds nothing to what is counted here.
    const after = openMemoryDatabase()
    migrate(after, MIGRATIONS.filter((m) => m.id < '1303'))
    const shape = (d: typeof before): Map<string, string> =>
      new Map((d.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string; sql: string }>).map((t) => [t.name, t.sql]))
    const was = shape(before)
    const is = shape(after)
    expect([...is.keys()].filter((name) => !was.has(name)).sort()).toEqual(['client_file_tags', 'file_tags'])
    for (const [name, sql] of was) expect(is.get(name), name).toBe(sql)
    expect(after.prepare("SELECT name FROM pragma_table_list WHERE strict = 1 AND name IN ('client_file_tags', 'file_tags') ORDER BY name").pluck().all()).toEqual(['client_file_tags', 'file_tags'])
    expect(after.pragma('foreign_key_check')).toEqual([])
  })

  it.each([
    ['file_tags', FILE_TAGS_INSTANTS],
    ['client_file_tags', CLIENT_FILE_TAGS_INSTANTS]
  ] as const)('gives %s its own pair of instant triggers, over every time it holds', (table, instants) => {
    const { db } = setUp()
    const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
    expect([...instants].sort()).toEqual(columns.filter((c) => c.endsWith('_at')).sort())
    const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name").all(table) as Array<{ name: string; sql: string }>
    expect(triggers.map((t) => t.name)).toEqual([`${table}_instant_insert`, `${table}_instant_update`])
    expect(triggers[1]?.sql).toContain(`BEFORE UPDATE OF ${instants.join(', ')} ON ${table}`)
    for (const column of instants) for (const trigger of triggers) expect(trigger.sql, column).toContain(`NEW.${column}`)
  })
})

describe('the ready-made tags', () => {
  const seeded = (db: ReturnType<typeof setUp>['db']): Row[] =>
    db.prepare('SELECT t.name, t.kind, t.colour, p.name AS under, t.created_by, t.updated_by, t.created_at FROM file_tags t LEFT JOIN file_tags p ON p.id = t.parent_id ORDER BY t.id').all() as Row[]

  it('are Category, Tax year and Source, each with nothing above it and found by its kind', () => {
    const { db } = setUp()
    expect(seeded(db).filter((t) => t.under === null).map((t) => [t.name, t.kind])).toEqual([['Category', 'category'], ['Tax year', 'tax_year'], ['Source', 'source']])
    expect(db.prepare("SELECT name FROM file_tags WHERE kind = 'tax_year' AND parent_id IS NULL").pluck().all()).toEqual(['Tax year'])
  })

  it('put under Category the sub-folders a client’s folder starts with, without Incoming', () => {
    const { db } = setUp()
    const under = seeded(db).filter((t) => t.under === 'Category')
    expect(under.map((t) => t.name)).toEqual(CATEGORIES)
    expect(under.every((t) => t.kind === 'category')).toBe(true)
    // The migration writes the names out. Should a sub-folder ever be renamed, this says the tags need a new migration too.
    expect(CATEGORIES).toEqual(SUB_FOLDERS.map((folder) => folder.name).filter((name) => name !== INCOMING_FOLDER))
  })

  it('put Email, WhatsApp and Scan under Source, and nothing under Tax year yet', () => {
    const { db } = setUp()
    const under = seeded(db).filter((t) => t.under === 'Source')
    expect(under.map((t) => [t.name, t.kind])).toEqual(SOURCES.map((name) => [name, 'source']))
    expect(seeded(db).filter((t) => t.under === 'Tax year')).toEqual([])
  })

  it('are sixteen in all, each neutral, made by nobody and stamped with when it was made', () => {
    const { db } = setUp()
    const all = seeded(db)
    expect(all).toHaveLength(SEEDED)
    expect(SEEDED).toBe(16)
    for (const t of all) {
      expect(t, String(t.name)).toMatchObject({ colour: 'neutral', created_by: null, updated_by: null })
      expect(String(t.created_at), String(t.name)).toMatch(INSTANT)
    }
  })
})

describe('a tag', () => {
  it('is the practice’s own, neutral and under nothing unless a row says otherwise', () => {
    const { tag, get } = setUp()
    const row = get(tag({ name: 'Awaiting signature' }))
    expect(row).toMatchObject({ name: 'Awaiting signature', kind: 'custom', colour: 'neutral', parent_id: null, created_by: null, updated_by: null })
    expect(String(row.created_at)).toMatch(INSTANT)
    expect(String(row.updated_at)).toMatch(INSTANT)
  })

  it('takes each kind and each colour the shared lists name, and no other', () => {
    const { db, tag, tagId } = setUp()
    expect([...FILE_TAG_KINDS]).toEqual(['custom', 'category', 'tax_year', 'source'])
    expect([...FILE_TAG_COLOURS]).toEqual(['neutral', 'accent', 'success', 'warning', 'danger', 'info'])
    const under = tagId('Category')
    for (const kind of FILE_TAG_KINDS) tag({ name: `Of the kind ${kind}`, kind, parent_id: under })
    for (const colour of FILE_TAG_COLOURS) tag({ name: `In ${colour}`, colour })
    expect(() => tag({ name: 'Of no kind', kind: 'folder' })).toThrow(/CHECK constraint failed/)
    expect(() => tag({ name: 'In purple', colour: 'purple' })).toThrow(/CHECK constraint failed/)
    expect(() => tag({ name: 'In a hex colour', colour: '#be123c' })).toThrow(/CHECK constraint failed/)
    expect(() => db.prepare("UPDATE file_tags SET colour = 'gold' WHERE name = 'Category'").run()).toThrow(/CHECK constraint failed/)
    expect(() => db.prepare("UPDATE file_tags SET kind = 'folder' WHERE name = 'In neutral'").run()).toThrow(/CHECK constraint failed/)
  })

  it.each([
    ['nothing', ''],
    ['spaces alone', '   '],
    ['a space in front', ' Payroll 2026'],
    ['a space at the end', 'Payroll 2026 '],
    ['sixty-one characters', 'P'.repeat(61)],
    ['sixty-one characters that each take four bytes', '𝒜'.repeat(61)]
  ])('refuses a name that is %s', (_what, name) => {
    const { db, tag } = setUp()
    expect(() => tag({ name })).toThrow(/CHECK constraint failed/)
    const id = tag({ name: 'Payroll 2026' })
    expect(() => db.prepare('UPDATE file_tags SET name = ? WHERE id = ?').run(name, id)).toThrow(/CHECK constraint failed/)
  })

  it('needs a name, of text', () => {
    const { tag } = setUp()
    expect(() => tag({ name: null })).toThrow(/NOT NULL constraint failed/)
    expect(() => tag({ name: Buffer.from('VAT') })).toThrow(/cannot store BLOB value in TEXT column/)
  })

  it('takes a name of sixty characters, counted as a person counts them, and a space inside it', () => {
    const { tag, get } = setUp()
    expect(get(tag({ name: 'P'.repeat(60) })).name).toBe('P'.repeat(60))
    // Sixty characters, 240 bytes.
    expect(get(tag({ name: '𝒜'.repeat(60) })).name).toBe('𝒜'.repeat(60))
    expect(get(tag({ name: 'Señor Núñez, año 2026' })).name).toBe('Señor Núñez, año 2026')
    expect(get(tag({ name: 'Q' })).name).toBe('Q')
  })

  it('has a name no other tag under its parent has, whatever the case of its letters', () => {
    const { db, tag, tagId } = setUp()
    const category = tagId('Category')
    const source = tagId('Source')
    expect(() => tag({ name: 'Accounts', parent_id: category })).toThrow(/UNIQUE constraint failed/)
    expect(() => tag({ name: 'accounts', parent_id: category })).toThrow(/UNIQUE constraint failed/)
    expect(() => tag({ name: 'BANK AND FINANCE', parent_id: category })).toThrow(/UNIQUE constraint failed/)
    expect(() => tag({ name: 'category' })).toThrow(/UNIQUE constraint failed/)
    // The same name is free under another parent, and with nothing above it.
    const elsewhere = tag({ name: 'Accounts', parent_id: source })
    tag({ name: 'Accounts' })
    expect(() => tag({ name: 'ACCOUNTS' })).toThrow(/UNIQUE constraint failed/)
    // Renaming or moving a tag onto a name that is taken is refused too.
    expect(() => db.prepare("UPDATE file_tags SET name = 'email' WHERE id = ?").run(elsewhere)).toThrow(/UNIQUE constraint failed/)
    expect(() => db.prepare('UPDATE file_tags SET parent_id = ? WHERE id = ?').run(category, elsewhere)).toThrow(/UNIQUE constraint failed/)
  })

  it('sits under a tag that is there, and never under itself', () => {
    const { db, tag } = setUp()
    expect(() => tag({ name: 'Under nothing that exists', parent_id: 9999 })).toThrow(/FOREIGN KEY constraint failed/)
    const id = tag({ name: 'Year end' })
    expect(() => db.prepare('UPDATE file_tags SET parent_id = id WHERE id = ?').run(id)).toThrow(/CHECK constraint failed/)
    const child = tag({ name: 'March', parent_id: id })
    expect(db.prepare('SELECT parent_id FROM file_tags WHERE id = ?').pluck().get(child)).toBe(id)
  })

  it('is the only one of its ready-made kind with nothing above it', () => {
    const { db, tag } = setUp()
    for (const [name, kind] of [['Another category', 'category'], ['Another tax year', 'tax_year'], ['Another source', 'source']]) {
      expect(() => tag({ name, kind }), kind).toThrow(/UNIQUE constraint failed/)
    }
    // A ready-made tag can't be lifted from under its parent either.
    expect(() => db.prepare("UPDATE file_tags SET parent_id = NULL WHERE name = 'Email'").run()).toThrow(/UNIQUE constraint failed/)
    // The practice's own tags have no such limit.
    tag({ name: 'Year end' })
    tag({ name: 'Awaiting signature' })
  })

  it('stays while it has tags under it', () => {
    const { db, tag, count } = setUp()
    expect(() => db.prepare("DELETE FROM file_tags WHERE name = 'Category'").run()).toThrow(/FOREIGN KEY constraint failed/)
    const parent = tag({ name: 'Year end' })
    const child = tag({ name: 'March', parent_id: parent })
    expect(() => db.prepare('DELETE FROM file_tags WHERE id = ?').run(parent)).toThrow(/FOREIGN KEY constraint failed/)
    db.prepare('DELETE FROM file_tags WHERE id = ?').run(child)
    db.prepare('DELETE FROM file_tags WHERE id = ?').run(parent)
    expect(count('file_tags')).toBe(SEEDED)
  })

  it('stays when the people who made and changed it are removed', () => {
    const { db, tag, get } = setUp()
    // Two people nothing else names, so that removing them is refused by nothing.
    db.prepare("INSERT INTO users (id, username, name, role) VALUES (8, 'tess.temp', 'Tess Temp', 'staff'), (9, 'ned.newer', 'Ned Newer', 'manager')").run()
    const id = tag({ name: 'Awaiting signature', created_by: 8, updated_by: 9 })
    expect(() => tag({ name: 'Made by nobody we know', created_by: 9999 })).toThrow(/FOREIGN KEY constraint failed/)
    db.prepare('DELETE FROM users WHERE id IN (8, 9)').run()
    expect(get(id)).toMatchObject({ name: 'Awaiting signature', created_by: null, updated_by: null })
  })

  it.each(BAD_INSTANTS)('refuses %s as the time it was made or changed', (bad) => {
    const { db, tag } = setUp()
    expect(() => tag({ name: 'Made at a bad time', created_at: bad })).toThrow(NOT_AN_INSTANT)
    const id = tag({ name: 'Made at a good time', created_at: GOOD, updated_at: GOOD })
    expect(() => db.prepare('UPDATE file_tags SET updated_at = ? WHERE id = ?').run(bad, id)).toThrow(NOT_AN_INSTANT)
    expect(() => db.prepare('UPDATE file_tags SET created_at = ? WHERE id = ?').run(bad, id)).toThrow(NOT_AN_INSTANT)
  })
})

describe('a tag on a file', () => {
  it('is one row for a file and a tag, stamped with when it was added', () => {
    const { db, link, alderFile, birchFile, tagId, count } = setUp()
    const vat = tagId('VAT', tagId('Category'))
    const email = tagId('Email', tagId('Source'))
    link(alderFile, vat, { created_at: GOOD })
    // The pair is held once, whenever the second is added.
    expect(() => link(alderFile, vat, { created_at: LATER })).toThrow(/UNIQUE constraint failed/)
    // A file carries any number of tags, and a tag is on any number of files.
    link(alderFile, email)
    link(birchFile, vat)
    expect(count('client_file_tags')).toBe(3)
    const row = db.prepare('SELECT * FROM client_file_tags WHERE file_id = ? AND tag_id = ?').get(birchFile, vat) as Row
    expect(row).toMatchObject({ file_id: birchFile, tag_id: vat, created_by: null })
    expect(String(row.created_at)).toMatch(INSTANT)
    expect(Object.keys(row).sort()).toEqual(['created_at', 'created_by', 'file_id', 'tag_id'])
  })

  it('needs a file’s record and a tag that are there', () => {
    const { link, alderFile, tagId } = setUp()
    const vat = tagId('VAT', tagId('Category'))
    expect(() => link(9999, vat)).toThrow(/FOREIGN KEY constraint failed/)
    expect(() => link(alderFile, 9999)).toThrow(/FOREIGN KEY constraint failed/)
    expect(() => link(null, vat)).toThrow(/NOT NULL constraint failed/)
    expect(() => link(alderFile, null)).toThrow(/NOT NULL constraint failed/)
  })

  it('goes with its file’s record, and the tag stays', () => {
    const { db, link, alderFile, birchFile, tagId, count } = setUp()
    const vat = tagId('VAT', tagId('Category'))
    link(alderFile, vat)
    link(birchFile, vat)
    db.prepare('DELETE FROM client_files WHERE id = ?').run(alderFile)
    expect(db.prepare('SELECT file_id FROM client_file_tags').pluck().all()).toEqual([birchFile])
    expect(count('file_tags')).toBe(SEEDED)
  })

  it('goes with its tag, and no file’s record goes with it', () => {
    const { db, tag, link, alderFile, birchFile, tagId, count } = setUp()
    const mine = tag({ name: 'Awaiting signature' })
    link(alderFile, mine)
    link(birchFile, mine)
    link(birchFile, tagId('VAT', tagId('Category')))
    db.prepare('DELETE FROM file_tags WHERE id = ?').run(mine)
    expect(count('client_file_tags')).toBe(1)
    expect(count('client_files')).toBe(2)
  })

  it('leaves its file’s record and its tag when it is taken off', () => {
    const { db, link, alderFile, tagId, count } = setUp()
    link(alderFile, tagId('VAT', tagId('Category')))
    db.prepare('DELETE FROM client_file_tags WHERE file_id = ?').run(alderFile)
    expect(count('client_file_tags')).toBe(0)
    expect(count('client_files')).toBe(2)
    expect(count('file_tags')).toBe(SEEDED)
  })

  it('goes with a sealed file’s record when the stored document it became is removed', () => {
    const { db, insert, file, link, alder, alderFolder, tagId, count } = setUp()
    const document = insert('documents', { client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/1-passport.pdf.enc', category: 'identity', size_bytes: 2048, added_by: partner.id })
    const sealed = file(alderFolder, 'Passport.pdf', { state: 'sealed', document_id: document })
    link(sealed, tagId('Other', tagId('Category')))
    db.prepare('DELETE FROM documents WHERE id = ?').run(document)
    expect(count('client_file_tags')).toBe(0)
    expect(count('file_tags')).toBe(SEEDED)
  })

  it('keeps who added it until that person is removed, and then stays', () => {
    const { db, link, alderFile, tagId } = setUp()
    db.prepare("INSERT INTO users (id, username, name, role) VALUES (8, 'tess.temp', 'Tess Temp', 'staff')").run()
    const vat = tagId('VAT', tagId('Category'))
    link(alderFile, vat, { created_by: 8 })
    expect(() => link(alderFile, tagId('Email', tagId('Source')), { created_by: 9999 })).toThrow(/FOREIGN KEY constraint failed/)
    db.prepare('DELETE FROM users WHERE id = 8').run()
    expect(db.prepare('SELECT created_by FROM client_file_tags WHERE file_id = ? AND tag_id = ?').get(alderFile, vat)).toEqual({ created_by: null })
  })

  it.each(BAD_INSTANTS)('refuses %s as the time it was added', (bad) => {
    const { db, link, alderFile, tagId } = setUp()
    const vat = tagId('VAT', tagId('Category'))
    expect(() => link(alderFile, vat, { created_at: bad })).toThrow(NOT_AN_INSTANT)
    link(alderFile, vat, { created_at: GOOD })
    expect(() => db.prepare('UPDATE client_file_tags SET created_at = ?').run(bad)).toThrow(NOT_AN_INSTANT)
  })
})

describe('the tag tables in the Data explorer', () => {
  /** Alder's file with two tags, Birch's with one, and a file in an enquiry's folder with one. */
  function tagged() {
    const made = setUp()
    const { link, file, alderFile, birchFile, enquiryFolder, tagId } = made
    const vat = tagId('VAT', tagId('Category'))
    link(alderFile, vat)
    link(alderFile, tagId('Email', tagId('Source')))
    link(birchFile, vat)
    link(file(enquiryFolder, 'Letter.pdf'), tagId('Scan', tagId('Source')))
    return made
  }
  const registers = (db: ReturnType<typeof setUp>['db'], actor: typeof partner) => catalogue(db, actor).domains.find((d) => d.key === 'communications')?.tables ?? []

  it('lists both under Communications and documents, the tags for everyone', () => {
    const { db } = tagged()
    expect(registers(db, partner).find((t) => t.table === 'file_tags')).toMatchObject({ label: 'File tags', rows: SEEDED, clientLinked: false })
    expect(registers(db, staff).find((t) => t.table === 'file_tags')).toMatchObject({ rows: SEEDED })
    const page = readRegister(db, staff, { table: 'file_tags' })
    expect(page.total).toBe(SEEDED)
    expect(page.columns.map((c) => c.label)).toEqual(['Id', 'Tag', 'Colour', 'Under (tag)', 'Kind', 'Created', 'Last changed', 'Added by', 'Last changed by'])
    // The list is the practice's, so it has no rows of one client's.
    expect(() => readRegister(db, partner, { table: 'file_tags', clientId: 1 })).toThrow(/per client/)
  })

  it('keeps a member of staff to the tags on their own clients’ files', () => {
    const { db, alder, birch, alderFile, alderFolder, birchFolder } = tagged()
    // No folder has its client's id, so a scope that took one for the other would show.
    expect([alderFolder === alder, birchFolder === birch]).toEqual([false, false])
    expect(registers(db, partner).find((t) => t.table === 'client_file_tags')).toMatchObject({ label: 'Tags on files', rows: 4, clientLinked: true })
    expect(registers(db, staff).find((t) => t.table === 'client_file_tags')).toMatchObject({ rows: 2 })
    const mine = readRegister(db, staff, { table: 'client_file_tags' })
    expect(mine.total).toBe(2)
    expect(mine.columns.map((c) => c.label)).toEqual(['File', 'Tag', 'Tagged', 'Tagged by'])
    const fileAt = mine.columns.findIndex((c) => c.name === 'file_id')
    expect(mine.rows.map((r) => r[fileAt])).toEqual([alderFile, alderFile])
    expect(readRegister(db, partner, { table: 'client_file_tags' }).total).toBe(4)
    expect(readRegister(db, partner, { table: 'client_file_tags', clientId: birch }).total).toBe(1)
    expect(readRegister(db, staff, { table: 'client_file_tags', clientId: alder }).total).toBe(2)
    expect(() => readRegister(db, staff, { table: 'client_file_tags', clientId: birch })).toThrow(/assigned to you/)
  })
})
