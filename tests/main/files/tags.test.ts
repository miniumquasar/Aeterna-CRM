/**
 * P11.30, P11.32: the practice's tags for files, and which file carries
 * which (src/main/files/tags.ts; docs/08_Client_Files_Messages_Onboarding.md
 * §5.3): the list as a tree with how many files carry each tag, adding and
 * changing a tag, removing one, putting tags on files and taking them off,
 * and the tax years offered ready-made. What a single row holds is the
 * tables' own (tag-tables.test.ts); here are the rules that need other
 * rows, who may do what, and the audit entry each change leaves.
 *
 * No file is ever touched: every test here works on records alone. Clients,
 * people, tags and file names are made up.
 */
import { describe, expect, it } from 'vitest'
import type { FileTag } from '@shared/contracts/files'
import { FILE_TAG_COLOURS, TAX_YEARS_OFFERED_BEFORE, isTaxYearLabel, taxYearsOffered } from '@shared/domain/files'
import { MAX_FILES_TAGGED, MAX_TAG_LEVELS, MAX_TAG_NAME, listTags, removeTag, saveTag, setTags, taxYearTag } from '@main/files/tags'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

type Row = Record<string, unknown>

const NOW = new Date('2026-12-27T10:15:30.250Z')
const LATER = new Date('2026-12-27T11:15:30.250Z')
const partner = actorFor('partner')
const manager = actorFor('manager')
const staff = actorFor('staff')

/** The three people, Alder (the member of staff's) and Birch (the partner's), a folder each, and files in them: a present, a missing and a sealed one for Alder. */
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
  const document = insert('documents', { client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/1-passport.pdf.enc', category: 'identity', size_bytes: 2048, added_by: partner.id })
  const files = {
    accounts: file(alderFolder, 'Accounts 2026.pdf'),
    lost: file(alderFolder, 'Old letter.pdf', { state: 'missing', missing_since: '2026-12-20T09:00:00.000Z' }),
    passport: file(alderFolder, 'Passport.pdf', { state: 'sealed', document_id: document }),
    vat: file(birchFolder, 'VAT return.pdf'),
    letter: file(enquiryFolder, 'Letter.pdf')
  }
  const tags = (actor = partner): FileTag[] => listTags(db, actor)
  /** A tag in the tree by its path: at('Category', 'VAT'). */
  const at = (...path: string[]): FileTag => {
    let level = tags()
    let found: FileTag | undefined
    for (const name of path) {
      found = level.find((t) => t.name === name)
      if (!found) throw new Error(`No tag ${path.join(' / ')}`)
      level = found.children
    }
    return found as FileTag
  }
  const add = (name: string, parentId: number | null = null, more: Row = {}): number => saveTag(db, partner, { name, parentId, ...more }, NOW).id
  const row = (id: number): Row => db.prepare('SELECT * FROM file_tags WHERE id = ?').get(id) as Row
  const links = (): Array<[number, number]> => (db.prepare('SELECT file_id, tag_id FROM client_file_tags ORDER BY file_id, tag_id').all() as Array<{ file_id: number; tag_id: number }>).map((l) => [l.file_id, l.tag_id])
  const audits = (): Array<Row & { before: unknown; after: unknown }> =>
    (db.prepare("SELECT actor_id, action, entity, entity_id, client_id, summary, before_json, after_json FROM audit_log WHERE action LIKE 'files.tag%' ORDER BY id").all() as Row[]).map(
      ({ before_json, after_json, ...entry }) => ({ ...entry, before: before_json ? JSON.parse(String(before_json)) : null, after: after_json ? JSON.parse(String(after_json)) : null })
    )
  const count = (table: string): number => Number(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get())
  return { db, insert, alder, birch, alderFolder, birchFolder, enquiryFolder, file, files, tags, at, add, row, links, audits, count }
}

const names = (tags: readonly FileTag[]): string[] => tags.map((t) => t.name)

describe('the list of tags', () => {
  it('starts with the ready-made tags as a tree: Category, Tax year and Source, each a heading', () => {
    const { tags } = setUp()
    const list = tags()
    expect(names(list)).toEqual(['Category', 'Tax year', 'Source'])
    expect(list.map((t) => [t.kind, t.heading, t.parentId, t.colour, t.files])).toEqual([
      ['category', true, null, 'neutral', 0],
      ['tax_year', true, null, 'neutral', 0],
      ['source', true, null, 'neutral', 0]
    ])
    expect(names(list[0].children)).toEqual(['Accounts', 'Tax returns', 'VAT', 'Payroll', 'Companies House', 'Engagement and letters', 'Correspondence', 'Bank and finance', 'General', 'Other'])
    expect(list[1].children).toEqual([])
    expect(names(list[2].children)).toEqual(['Email', 'WhatsApp', 'Scan'])
    // A tag under a heading is no heading, and says which tag it is under.
    expect(list[0].children.every((t) => !t.heading && t.kind === 'category' && t.parentId === list[0].id)).toBe(true)
  })

  it('puts the practice’s own tags after the ready-made ones, by name as a person reads it', () => {
    const { tags, add, at } = setUp()
    for (const name of ['box 10', 'Box 2', 'Árbol', 'awaiting signature', 'Box 1']) add(name)
    expect(names(tags())).toEqual(['Category', 'Tax year', 'Source', 'Árbol', 'awaiting signature', 'Box 1', 'Box 2', 'box 10'])
    expect(tags().slice(3).every((t) => t.kind === 'custom' && !t.heading)).toBe(true)
    // Two names that differ only by an accent are two tags, and the older comes first.
    const year = add('Year end')
    add('R\u00e9sum\u00e9', year)
    add('Resume', year)
    expect(names(at('Year end').children)).toEqual(['R\u00e9sum\u00e9', 'Resume'])
    // Under a ready-made tag too: its own first, as the app made them, then the practice's.
    add('Pensions', at('Category').id)
    add('Grants', at('Category').id)
    expect(names(at('Category').children).slice(-3)).toEqual(['Other', 'Grants', 'Pensions'])
  })

  it('puts the tax years newest first', () => {
    const { insert, at } = setUp()
    for (const name of ['2024-25', '2026-27', '2025-26']) insert('file_tags', { name, kind: 'tax_year', parent_id: at('Tax year').id })
    expect(names(at('Tax year').children)).toEqual(['2026-27', '2025-26', '2024-25'])
  })

  it('counts the files that carry each tag, whether they are present, missing or sealed', () => {
    const { db, files, at, add } = setUp()
    const vat = at('Category', 'VAT').id
    const mine = add('Awaiting signature')
    setTags(db, partner, [files.accounts, files.lost, files.passport, files.vat], [vat], [], NOW)
    setTags(db, partner, [files.accounts], [mine], [], NOW)
    expect(at('Category', 'VAT').files).toBe(4)
    expect(at('Awaiting signature').files).toBe(1)
    // A tag's count is of the files that carry it, not of those that carry a tag under it.
    expect(at('Category').files).toBe(0)
    expect(at('Category', 'Accounts').files).toBe(0)
  })

  it('counts, for a member of staff, the files of their own clients alone, and gives them the same list', () => {
    const { db, files, tags, at } = setUp()
    const vat = at('Category', 'VAT').id
    setTags(db, partner, [files.accounts, files.vat, files.letter], [vat], [], NOW)
    const count = (list: FileTag[]): number | undefined => list.find((t) => t.name === 'Category')?.children.find((t) => t.name === 'VAT')?.files
    expect(count(tags(partner))).toBe(3)
    expect(count(tags(manager))).toBe(3)
    // Alder is theirs; Birch is not, and the enquiry's folder is no client's.
    expect(count(tags(staff))).toBe(1)
    const shape = (list: FileTag[]): unknown => list.map((t) => [t.id, t.name, t.colour, t.kind, t.parentId, t.heading, shape(t.children)])
    expect(shape(tags(staff))).toEqual(shape(tags(partner)))
  })
})

describe('adding a tag', () => {
  it('adds one of the practice’s own at the top of the list, stamped and audited', () => {
    const { db, row, at, audits } = setUp()
    const saved = saveTag(db, staff, { name: 'Awaiting signature' }, NOW)
    expect(saved).toEqual({ id: saved.id, name: 'Awaiting signature', colour: 'neutral', kind: 'custom', parentId: null })
    expect(row(saved.id)).toMatchObject({ name: 'Awaiting signature', colour: 'neutral', kind: 'custom', parent_id: null, created_at: NOW.toISOString(), updated_at: NOW.toISOString(), created_by: staff.id, updated_by: staff.id })
    expect(at('Awaiting signature')).toMatchObject({ id: saved.id, heading: false, files: 0, children: [] })
    expect(audits()).toEqual([
      {
        actor_id: staff.id, action: 'files.tag.save', entity: 'file_tag', entity_id: String(saved.id), client_id: null, summary: 'Added the file tag Awaiting signature',
        before: null, after: { name: 'Awaiting signature', colour: 'neutral', under: null }
      }
    ])
  })

  it('adds one under another tag, in a colour, and says where in the audit entry', () => {
    const { db, at, audits } = setUp()
    const pensions = saveTag(db, manager, { name: 'Pensions', colour: 'info', parentId: at('Category').id }, NOW)
    expect(pensions).toMatchObject({ kind: 'custom', colour: 'info', parentId: at('Category').id })
    const scheme = saveTag(db, manager, { name: 'Auto-enrolment', parentId: pensions.id }, NOW)
    expect(at('Category', 'Pensions', 'Auto-enrolment').id).toBe(scheme.id)
    expect(audits().map((a) => [a.summary, a.after])).toEqual([
      ['Added the file tag Category / Pensions', { name: 'Pensions', colour: 'info', under: 'Category' }],
      ['Added the file tag Category / Pensions / Auto-enrolment', { name: 'Auto-enrolment', colour: 'neutral', under: 'Category / Pensions' }]
    ])
  })

  it('keeps a name tidy: its letters put together, each run of spaces one space, none at either end', () => {
    const { db } = setUp()
    expect(saveTag(db, staff, { name: '  Year \t end\u00a0\n pack ' }, NOW).name).toBe('Year end pack')
    // An e and a separate accent become the one letter.
    expect(saveTag(db, staff, { name: 'Cafe\u0301 receipts' }, NOW).name).toBe('Caf\u00e9 receipts')
  })

  it('takes a name of sixty characters, counted as the table counts them, and each of the six colours', () => {
    const { db, row } = setUp()
    expect(MAX_TAG_NAME).toBe(60)
    expect(saveTag(db, staff, { name: 'P'.repeat(60) }, NOW).name).toHaveLength(60)
    const wide = saveTag(db, staff, { name: '𝒜'.repeat(60) }, NOW)
    expect(Array.from(String(row(wide.id).name))).toHaveLength(60)
    for (const colour of FILE_TAG_COLOURS) expect(saveTag(db, staff, { name: `In ${colour}`, colour }, NOW).colour).toBe(colour)
  })

  it.each([
    ['no name', {}, /Give the tag a name/],
    ['a name of nothing', { name: '' }, /Give the tag a name/],
    ['a name of spaces', { name: ' \t ' }, /Give the tag a name/],
    ['a name nobody could see', { name: '\u200b\u200d' }, /Give the tag a name/],
    ['a name that is not text', { name: 2026 }, /name must be text/],
    ['a name of sixty-one characters', { name: 'P'.repeat(61) }, /at most 60 characters/],
    ['a name of sixty-one characters that each take two', { name: '𝒜'.repeat(61) }, /at most 60 characters/],
    ['a name with a control character', { name: 'Year\u0007end' }, /a character that can’t be kept/],
    ['a name with half a character', { name: 'Year \ud83d end' }, /a character that can’t be kept/],
    ['a colour that is not one of the six', { name: 'Year end', colour: 'purple' }, /The colour/],
    ['a tag to go under that is not there', { name: 'Year end', parentId: 9999 }, /no longer in the list/],
    ['a tag to go under that is no number', { name: 'Year end', parentId: 'Category' }, /The tag to put it under/],
    ['a tag to go under numbered nought', { name: 'Year end', parentId: 0 }, /The tag to put it under/]
  ])('refuses %s, and writes nothing', (_what, input, words) => {
    const { db, count, audits } = setUp()
    expect(() => saveTag(db, staff, input, NOW)).toThrow(words)
    expect(() => saveTag(db, staff, input, NOW)).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(count('file_tags')).toBe(16)
    expect(audits()).toEqual([])
  })

  it.each([null, undefined, 'Year end', ['Year end'], 7])('refuses a request that is %j, not a tag’s fields', (req) => {
    const { db } = setUp()
    expect(() => saveTag(db, staff, req, NOW)).toThrow(expect.objectContaining({ code: 'invalid' }))
  })

  it('refuses a name another tag under the same parent has, however its letters are written', () => {
    const { db, add, at, count } = setUp()
    add('\u00c9t\u00e9 2026')
    const category = at('Category').id
    for (const [name, parentId] of [
      ['Accounts', category],
      ['accounts', category],
      ['BANK AND FINANCE', category],
      ['category', null],
      // Letters the table's own index does not fold, and the same letter typed as two.
      ['\u00e9T\u00c9 2026', null],
      ['E\u0301te\u0301 2026', null]
    ] as const) {
      expect(() => saveTag(db, staff, { name, parentId }, NOW), name).toThrow(expect.objectContaining({ code: 'conflict', field: 'name' }))
    }
    expect(() => saveTag(db, staff, { name: 'accounts', parentId: category }, NOW)).toThrow('There is already a tag called Accounts under Category.')
    expect(() => saveTag(db, staff, { name: 'CATEGORY' }, NOW)).toThrow('There is already a tag called Category at the top of the list.')
    expect(count('file_tags')).toBe(17)
    // The same name is free under another parent, and at the top.
    add('Accounts')
    add('Accounts', at('Source').id)
  })

  it('goes three levels deep, and no deeper', () => {
    const { db, add, at } = setUp()
    expect(MAX_TAG_LEVELS).toBe(3)
    const second = add('Pensions', at('Category').id)
    const third = add('Auto-enrolment', second)
    expect(() => saveTag(db, staff, { name: 'Letters', parentId: third }, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field: 'parentId' }))
    expect(() => saveTag(db, staff, { name: 'Letters', parentId: third }, NOW)).toThrow(/three levels deep at most/)
  })

  it('makes every new tag the practice’s own, whatever kind a request names', () => {
    const { db, at } = setUp()
    const saved = saveTag(db, staff, { name: 'Post', parentId: at('Source').id, kind: 'source' }, NOW)
    expect(saved.kind).toBe('custom')
    expect(at('Source', 'Post')).toMatchObject({ kind: 'custom', heading: false })
  })
})

describe('changing a tag', () => {
  it('renames, recolours and moves one of the practice’s own, and says what changed', () => {
    const { db, add, row, at, audits } = setUp()
    const id = add('Awaiting signiture')
    const before = audits().length
    expect(saveTag(db, staff, { id, name: 'Awaiting signature' }, LATER)).toMatchObject({ id, name: 'Awaiting signature', colour: 'neutral', parentId: null })
    expect(saveTag(db, staff, { id, colour: 'warning' }, LATER)).toMatchObject({ name: 'Awaiting signature', colour: 'warning', parentId: null })
    const correspondence = at('Category', 'Correspondence').id
    expect(saveTag(db, staff, { id, parentId: correspondence }, LATER)).toMatchObject({ name: 'Awaiting signature', colour: 'warning', parentId: correspondence })
    expect(row(id)).toMatchObject({ name: 'Awaiting signature', colour: 'warning', parent_id: correspondence, kind: 'custom', created_at: NOW.toISOString(), created_by: partner.id, updated_at: LATER.toISOString(), updated_by: staff.id })
    const entry = { actor_id: staff.id, action: 'files.tag.save', entity: 'file_tag', entity_id: String(id), client_id: null }
    expect(audits().slice(before)).toEqual([
      {
        ...entry, summary: 'Changed the file tag Awaiting signiture',
        before: { name: 'Awaiting signiture', colour: 'neutral', under: null }, after: { name: 'Awaiting signature', colour: 'neutral', under: null }
      },
      {
        ...entry, summary: 'Changed the file tag Awaiting signature',
        before: { name: 'Awaiting signature', colour: 'neutral', under: null }, after: { name: 'Awaiting signature', colour: 'warning', under: null }
      },
      {
        ...entry, summary: 'Changed the file tag Awaiting signature',
        before: { name: 'Awaiting signature', colour: 'warning', under: null }, after: { name: 'Awaiting signature', colour: 'warning', under: 'Category / Correspondence' }
      }
    ])
  })

  it('changes all three at once, and moves a tag back to the top of the list', () => {
    const { db, add, at } = setUp()
    const id = add('Drafts', at('Category', 'Accounts').id)
    expect(saveTag(db, staff, { id, name: 'Working papers', colour: 'accent', parentId: null }, LATER)).toEqual({ id, name: 'Working papers', colour: 'accent', kind: 'custom', parentId: null })
    expect(at('Working papers').id).toBe(id)
  })

  it('writes nothing when nothing changes', () => {
    const { db, add, row, audits } = setUp()
    const id = add('Awaiting signature', null, { colour: 'info' })
    const before = audits().length
    expect(saveTag(db, staff, { id }, LATER)).toMatchObject({ id, name: 'Awaiting signature', colour: 'info' })
    expect(saveTag(db, staff, { id, name: ' Awaiting  signature ', colour: 'info', parentId: null }, LATER)).toMatchObject({ id, name: 'Awaiting signature' })
    expect(row(id)).toMatchObject({ updated_at: NOW.toISOString(), updated_by: partner.id })
    expect(audits()).toHaveLength(before)
  })

  it('lets a tag’s own letters change case, and refuses a name its neighbour has', () => {
    const { db, add } = setUp()
    const id = add('vat returns')
    add('Payroll runs')
    expect(saveTag(db, staff, { id, name: 'VAT returns' }, LATER).name).toBe('VAT returns')
    expect(() => saveTag(db, staff, { id, name: 'payroll RUNS' }, LATER)).toThrow('There is already a tag called Payroll runs at the top of the list.')
  })

  it('never puts a tag under itself or under a tag of its own', () => {
    const { db, add } = setUp()
    const top = add('Year end')
    const second = add('March', top)
    const third = add('Drafts', second)
    for (const parentId of [top, second, third]) {
      expect(() => saveTag(db, staff, { id: top, parentId }, LATER), String(parentId)).toThrow('A tag can’t go under itself or under one of its own tags.')
    }
    expect(() => saveTag(db, staff, { id: second, parentId: third }, LATER)).toThrow(expect.objectContaining({ code: 'invalid', field: 'parentId' }))
  })

  it('refuses a move that would take a tag under it below the third level, or onto a name taken there', () => {
    const { db, add, at, row } = setUp()
    const pack = add('Year end pack')
    add('Drafts', pack)
    const category = at('Category').id
    // Under Category the pack would be second and its Drafts third: that fits. Under Category / Accounts it would not.
    expect(() => saveTag(db, staff, { id: pack, parentId: at('Category', 'Accounts').id }, LATER)).toThrow(/three levels deep at most/)
    expect(saveTag(db, staff, { id: pack, parentId: category }, LATER).parentId).toBe(category)
    const other = add('Accounts')
    expect(() => saveTag(db, staff, { id: other, parentId: category }, LATER)).toThrow('There is already a tag called Accounts under Category.')
    expect(row(other).parent_id).toBeNull()
  })

  it('leaves a ready-made tag its name and its place, and changes its colour', () => {
    const { db, at, row, audits } = setUp()
    const category = at('Category')
    const email = at('Source', 'Email')
    for (const change of [
      { id: category.id, name: 'Kinds' },
      { id: category.id, parentId: at('Source').id },
      { id: email.id, name: 'E-mail' },
      { id: email.id, name: 'email' },
      { id: email.id, parentId: null },
      { id: email.id, parentId: category.id }
    ]) {
      expect(() => saveTag(db, partner, change, LATER), JSON.stringify(change)).toThrow(expect.objectContaining({ code: 'conflict' }))
    }
    expect(() => saveTag(db, partner, { id: email.id, name: 'E-mail' }, LATER)).toThrow('Source / Email is a ready-made tag, so it keeps its name and its place. Its colour can be changed.')
    // The colour alone, and the colour sent with the name and the place it already has, as a form sends them.
    expect(saveTag(db, staff, { id: email.id, colour: 'info' }, LATER)).toMatchObject({ name: 'Email', colour: 'info', kind: 'source', parentId: at('Source').id })
    expect(saveTag(db, staff, { id: category.id, name: 'Category', colour: 'accent', parentId: null }, LATER)).toMatchObject({ colour: 'accent', kind: 'category' })
    expect(row(email.id)).toMatchObject({ name: 'Email', kind: 'source', colour: 'info', updated_by: staff.id })
    expect(audits().map((a) => [a.summary, a.before, a.after])).toEqual([
      ['Changed the file tag Source / Email', { name: 'Email', colour: 'neutral', under: 'Source' }, { name: 'Email', colour: 'info', under: 'Source' }],
      ['Changed the file tag Category', { name: 'Category', colour: 'neutral', under: null }, { name: 'Category', colour: 'accent', under: null }]
    ])
  })

  it('refuses a tag that is not there, or an id that is no number', () => {
    const { db } = setUp()
    expect(() => saveTag(db, staff, { id: 9999, colour: 'info' }, LATER)).toThrow(expect.objectContaining({ code: 'not_found', message: 'That tag is no longer in the list.' }))
    expect(() => saveTag(db, staff, { id: 'Category', colour: 'info' }, LATER)).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(() => saveTag(db, staff, { id: 1.5, colour: 'info' }, LATER)).toThrow(expect.objectContaining({ code: 'invalid' }))
  })
})

describe('removing a tag', () => {
  it('takes one of the practice’s own out of the list and off every file, and touches no file', () => {
    const { db, add, files, at, links, audits, count, tags } = setUp()
    const mine = add('Awaiting signature', null, { colour: 'warning' })
    const vat = at('Category', 'VAT').id
    setTags(db, partner, [files.accounts, files.passport, files.vat], [mine, vat], [], NOW)
    const filesBefore = db.prepare('SELECT * FROM client_files ORDER BY id').all()
    const before = audits().length
    expect(removeTag(db, manager, { id: mine }, LATER)).toEqual({ removed: true, files: 3 })
    expect(names(tags())).toEqual(['Category', 'Tax year', 'Source'])
    expect(links()).toEqual([[files.accounts, vat], [files.passport, vat], [files.vat, vat]])
    expect(db.prepare('SELECT * FROM client_files ORDER BY id').all()).toEqual(filesBefore)
    expect(count('file_tags')).toBe(16)
    expect(audits().slice(before)).toEqual([
      {
        actor_id: manager.id, action: 'files.tag.remove', entity: 'file_tag', entity_id: String(mine), client_id: null, summary: 'Removed the file tag Awaiting signature from 3 files',
        before: { name: 'Awaiting signature', colour: 'warning', under: null, files: 3 }, after: null
      }
    ])
  })

  it('says so plainly when no file, or one file, carried it', () => {
    const { db, add, files, at, audits } = setUp()
    const unused = add('Unused', at('Category').id)
    const once = add('Once')
    setTags(db, partner, [files.accounts], [once], [], NOW)
    expect(removeTag(db, partner, { id: unused }, LATER)).toEqual({ removed: true, files: 0 })
    expect(removeTag(db, partner, { id: once }, LATER)).toEqual({ removed: true, files: 1 })
    expect(audits().slice(-2).map((a) => a.summary)).toEqual(['Removed the file tag Category / Unused', 'Removed the file tag Once from 1 file'])
  })

  it('is a manager’s or a partner’s to do', () => {
    const { db, add, count } = setUp()
    const id = add('Awaiting signature')
    expect(() => removeTag(db, staff, { id }, LATER)).toThrow(expect.objectContaining({ code: 'forbidden', message: 'Only a manager or a partner can remove a tag from the practice’s list.' }))
    expect(count('file_tags')).toBe(17)
    removeTag(db, manager, { id }, LATER)
    removeTag(db, partner, { id: add('Awaiting signature') }, LATER)
    expect(count('file_tags')).toBe(16)
  })

  it('leaves a ready-made tag, and a tag with tags under it, in the list', () => {
    const { db, add, at, count } = setUp()
    for (const tag of [at('Category'), at('Tax year'), at('Category', 'Other'), at('Source', 'Scan')]) {
      expect(() => removeTag(db, partner, { id: tag.id }, LATER), tag.name).toThrow(expect.objectContaining({ code: 'conflict' }))
    }
    expect(() => removeTag(db, partner, { id: at('Source', 'Scan').id }, LATER)).toThrow('Source / Scan is a ready-made tag, so it stays in the list.')
    const pack = add('Year end pack')
    const drafts = add('Drafts', pack)
    expect(() => removeTag(db, partner, { id: pack }, LATER)).toThrow('Year end pack has 1 tag under it. Move or remove that one first.')
    const finals = add('Finals', pack)
    expect(() => removeTag(db, partner, { id: pack }, LATER)).toThrow('Year end pack has 2 tags under it. Move or remove those first.')
    expect(count('file_tags')).toBe(19)
    removeTag(db, partner, { id: drafts }, LATER)
    removeTag(db, partner, { id: finals }, LATER)
    expect(removeTag(db, partner, { id: pack }, LATER)).toEqual({ removed: true, files: 0 })
  })

  it('refuses a tag that is not there, and a request that names none', () => {
    const { db } = setUp()
    expect(() => removeTag(db, partner, { id: 9999 }, LATER)).toThrow(expect.objectContaining({ code: 'not_found', message: 'That tag is no longer in the list.' }))
    for (const req of [{}, { id: 'Category' }, { id: 0 }, null, 7]) expect(() => removeTag(db, partner, req, LATER), JSON.stringify(req)).toThrow(expect.objectContaining({ code: 'invalid' }))
  })
})

describe('tags on files', () => {
  it('puts tags on files and takes tags off them in one go, and says what it did', () => {
    const { db, files, at, add, links } = setUp()
    const vat = at('Category', 'VAT').id
    const email = at('Source', 'Email').id
    const mine = add('Awaiting signature')
    expect(setTags(db, staff, [files.accounts, files.lost], [vat, email], [], NOW)).toEqual({ files: 2, put: 4, takenOff: 0 })
    expect(setTags(db, staff, [files.accounts, files.lost], [mine], [email], LATER)).toEqual({ files: 2, put: 2, takenOff: 2 })
    expect(links()).toEqual([[files.accounts, vat], [files.accounts, mine], [files.lost, vat], [files.lost, mine]])
    expect(db.prepare('SELECT created_at, created_by FROM client_file_tags WHERE file_id = ? AND tag_id = ?').get(files.accounts, mine)).toEqual({ created_at: LATER.toISOString(), created_by: staff.id })
  })

  it('is the same for a file that is present, missing or sealed, and changes no file’s record', () => {
    const { db, files, at, links } = setUp()
    const other = at('Category', 'Other').id
    const before = db.prepare('SELECT * FROM client_files ORDER BY id').all()
    expect(setTags(db, staff, [files.accounts, files.lost, files.passport], [other], [], NOW)).toEqual({ files: 3, put: 3, takenOff: 0 })
    expect(links()).toEqual([[files.accounts, other], [files.lost, other], [files.passport, other]])
    expect(setTags(db, staff, [files.accounts, files.lost, files.passport], [], [other], NOW)).toEqual({ files: 3, put: 0, takenOff: 3 })
    expect(links()).toEqual([])
    expect(db.prepare('SELECT * FROM client_files ORDER BY id').all()).toEqual(before)
  })

  it('counts and audits only what changed, and writes nothing when nothing does', () => {
    const { db, files, at, audits } = setUp()
    const vat = at('Category', 'VAT').id
    const email = at('Source', 'Email').id
    setTags(db, staff, [files.accounts], [vat], [], NOW)
    // The first file has VAT already, and neither has Email to take off.
    expect(setTags(db, staff, [files.accounts, files.lost], [vat], [email], LATER)).toEqual({ files: 2, put: 1, takenOff: 0 })
    expect(setTags(db, staff, [files.accounts, files.lost], [vat], [email], LATER)).toEqual({ files: 2, put: 0, takenOff: 0 })
    expect(audits().map((a) => [a.summary, a.entity_id, a.after])).toEqual([
      ['Changed the tags on Accounts 2026.pdf', String(files.accounts), { files: 1, put: ['Category / VAT'], takenOff: [], tagsPut: 1, tagsTakenOff: 0 }],
      ['Changed the tags on Old letter.pdf', String(files.lost), { files: 1, put: ['Category / VAT'], takenOff: [], tagsPut: 1, tagsTakenOff: 0 }]
    ])
  })

  it('leaves one audit entry for each client whose files changed, on that client’s history', () => {
    const { db, files, alder, birch, at, add, audits } = setUp()
    const vat = at('Category', 'VAT').id
    const mine = add('Awaiting signature')
    setTags(db, partner, [files.accounts, files.vat], [mine], [], NOW)
    const before = audits().length
    setTags(db, manager, [files.accounts, files.lost, files.passport, files.vat, files.letter], [vat], [mine], LATER)
    expect(audits().slice(before)).toEqual([
      {
        actor_id: manager.id, action: 'files.tags.set', entity: 'client_file', entity_id: null, client_id: alder, summary: 'Changed the tags on 3 files', before: null,
        after: { files: 3, put: ['Category / VAT'], takenOff: ['Awaiting signature'], tagsPut: 3, tagsTakenOff: 1 }
      },
      {
        actor_id: manager.id, action: 'files.tags.set', entity: 'client_file', entity_id: String(files.vat), client_id: birch, summary: 'Changed the tags on VAT return.pdf', before: null,
        after: { files: 1, put: ['Category / VAT'], takenOff: ['Awaiting signature'], tagsPut: 1, tagsTakenOff: 1 }
      },
      // A file in an enquiry's folder is on no client's history.
      {
        actor_id: manager.id, action: 'files.tags.set', entity: 'client_file', entity_id: String(files.letter), client_id: null, summary: 'Changed the tags on Letter.pdf', before: null,
        after: { files: 1, put: ['Category / VAT'], takenOff: [], tagsPut: 1, tagsTakenOff: 0 }
      }
    ])
    // No entry holds a path: a file is named by its record and its name.
    expect(JSON.stringify(audits())).not.toMatch(/CL0041 Alder|CL0042 Birch|E-0007/)
  })

  it('takes a file or a tag named twice as named once', () => {
    const { db, files, at, links } = setUp()
    const vat = at('Category', 'VAT').id
    expect(setTags(db, staff, [files.accounts, files.accounts], [vat, vat], [], NOW)).toEqual({ files: 1, put: 1, takenOff: 0 })
    expect(links()).toEqual([[files.accounts, vat]])
  })

  it('never puts a heading on a file, though one may be named to take off', () => {
    const { db, files, at, links } = setUp()
    for (const heading of ['Category', 'Tax year', 'Source']) {
      expect(() => setTags(db, staff, [files.accounts], [at(heading).id], [], NOW), heading).toThrow(`${heading} is a heading for the tags under it. Choose one of those.`)
    }
    expect(setTags(db, staff, [files.accounts], [], [at('Category').id], NOW)).toEqual({ files: 1, put: 0, takenOff: 0 })
    expect(links()).toEqual([])
  })

  it('does all of a request or none of it: an unknown file or tag refuses the whole', () => {
    const { db, files, at, links, audits } = setUp()
    const vat = at('Category', 'VAT').id
    expect(() => setTags(db, staff, [files.accounts, 9999], [vat], [], NOW)).toThrow(expect.objectContaining({ code: 'not_found', message: 'One of those files is no longer in the list.' }))
    expect(() => setTags(db, staff, [files.accounts], [vat, 9999], [], NOW)).toThrow(expect.objectContaining({ code: 'not_found', message: 'One of those tags is no longer in the list.' }))
    expect(() => setTags(db, staff, [files.accounts], [vat], [9999], NOW)).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(links()).toEqual([])
    expect(audits()).toEqual([])
  })

  it.each([
    ['no file', [], [1], [], /at least one file/],
    ['no tag', [1], [], [], /at least one tag/],
    ['a tag to put on and take off at once', [1], [3, 4], [4], /put on and taken off in the same go/],
    ['a file that is no whole number', [1.5], [3], [], /One of those files/],
    ['a file numbered nought', [0], [3], [], /One of those files/],
    ['a tag that is no number', [1], ['VAT' as unknown as number], [], /One of those tags/],
    ['a tag below nought to take off', [1], [], [-3], /One of those tags/]
  ])('refuses %s', (_what, fileIds, add, remove, words) => {
    const { db, links } = setUp()
    expect(() => setTags(db, staff, fileIds, add, remove, NOW)).toThrow(words)
    expect(() => setTags(db, staff, fileIds, add, remove, NOW)).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(links()).toEqual([])
  })

  it('takes five hundred files in one go, and refuses one more', () => {
    const { db, file, birchFolder, at, count } = setUp()
    expect(MAX_FILES_TAGGED).toBe(500)
    const many = Array.from({ length: 501 }, (_, n) => file(birchFolder, `Receipt ${n + 1}.pdf`))
    const vat = at('Category', 'VAT').id
    expect(() => setTags(db, partner, many, [vat], [], NOW)).toThrow('Tags can be changed on 500 files at a time at most.')
    expect(count('client_file_tags')).toBe(0)
    expect(setTags(db, partner, many.slice(0, 500), [vat], [], NOW)).toEqual({ files: 500, put: 500, takenOff: 0 })
    expect(at('Category', 'VAT').files).toBe(500)
  })
})

describe('tax years as tags', () => {
  it('offers the tax year in progress and the six before it, newest first', () => {
    expect(TAX_YEARS_OFFERED_BEFORE).toBe(6)
    expect(taxYearsOffered('2026-12-27')).toEqual(['2026-27', '2025-26', '2024-25', '2023-24', '2022-23', '2021-22', '2020-21'])
    // A tax year runs to 5 April, and the next begins on the 6th.
    expect(taxYearsOffered('2027-01-01')[0]).toBe('2026-27')
    expect(taxYearsOffered('2027-04-05')[0]).toBe('2026-27')
    expect(taxYearsOffered('2027-04-06')).toEqual(['2027-28', '2026-27', '2025-26', '2024-25', '2023-24', '2022-23', '2021-22'])
    // Across a century the second year starts again.
    expect(taxYearsOffered('2100-06-01').slice(0, 2)).toEqual(['2100-01', '2099-00'])
  })

  it('knows a tax year as a tag names it from anything else', () => {
    for (const label of ['2025-26', '1990-91', '1999-00', '2099-00']) expect(isTaxYearLabel(label), label).toBe(true)
    const not = ['2025-27', '2025-25', '2026-25', '25-26', '2025/26', '2025\u201326', ' 2025-26', '2025-26 ', '2025', '', '1989-90', '2100-01', 202526, null, undefined, ['2025-26']]
    for (const label of not) expect(isTaxYearLabel(label), JSON.stringify(label)).toBe(false)
  })

  it('makes a year’s tag under Tax year the first time it is used, and gives the same tag after', () => {
    const { db, at, row, audits, count } = setUp()
    const year = taxYearTag(db, staff, '2026-27', NOW)
    expect(year).toEqual({ id: year.id, name: '2026-27', colour: 'neutral', kind: 'tax_year', parentId: at('Tax year').id })
    expect(row(year.id)).toMatchObject({ kind: 'tax_year', parent_id: at('Tax year').id, created_at: NOW.toISOString(), updated_at: NOW.toISOString(), created_by: staff.id, updated_by: staff.id })
    expect(taxYearTag(db, manager, '2026-27', LATER)).toEqual(year)
    expect(count('file_tags')).toBe(17)
    expect(audits()).toEqual([
      {
        actor_id: staff.id, action: 'files.tag.save', entity: 'file_tag', entity_id: String(year.id), client_id: null, summary: 'Added the file tag Tax year / 2026-27',
        before: null, after: { name: '2026-27', colour: 'neutral', under: 'Tax year' }
      }
    ])
    taxYearTag(db, staff, '2024-25', NOW)
    taxYearTag(db, staff, '2025-26', NOW)
    expect(names(at('Tax year').children)).toEqual(['2026-27', '2025-26', '2024-25'])
    expect(at('Tax year', '2025-26')).toMatchObject({ kind: 'tax_year', heading: false, files: 0 })
  })

  it('starts a new year in the colour Tax year has at the time, and leaves the years already there as they are', () => {
    const { db, at } = setUp()
    const first = taxYearTag(db, staff, '2024-25', NOW)
    saveTag(db, staff, { id: at('Tax year').id, colour: 'info' }, NOW)
    expect(taxYearTag(db, staff, '2025-26', NOW).colour).toBe('info')
    expect(taxYearTag(db, staff, '2024-25', NOW)).toEqual(first)
    expect(first.colour).toBe('neutral')
  })

  it('is a ready-made tag from then on, and goes on a file like any other', () => {
    const { db, files, at, links } = setUp()
    const year = taxYearTag(db, staff, '2025-26', NOW)
    expect(() => saveTag(db, partner, { id: year.id, name: '2025-2026' }, LATER)).toThrow('Tax year / 2025-26 is a ready-made tag, so it keeps its name and its place. Its colour can be changed.')
    expect(() => removeTag(db, partner, { id: year.id }, LATER)).toThrow('Tax year / 2025-26 is a ready-made tag, so it stays in the list.')
    expect(saveTag(db, staff, { id: year.id, colour: 'success' }, LATER).colour).toBe('success')
    expect(setTags(db, staff, [files.accounts, files.passport], [year.id], [], NOW)).toEqual({ files: 2, put: 2, takenOff: 0 })
    expect(links()).toEqual([[files.accounts, year.id], [files.passport, year.id]])
    expect(at('Tax year', '2025-26').files).toBe(2)
  })

  it.each(['2025-27', '25-26', '2025/26', ' 2025-26', '2025', 'last year', '', '1989-90', '2100-01', 202526, null, undefined, { year: '2025-26' }])('refuses %j, which is no tax year, and writes nothing', (label) => {
    const { db, count, audits } = setUp()
    expect(() => taxYearTag(db, staff, label, NOW)).toThrow(expect.objectContaining({ code: 'invalid', message: 'A tax year is written like 2025-26.' }))
    expect(count('file_tags')).toBe(16)
    expect(audits()).toEqual([])
  })

  it('keeps the place straight under Tax year for the years themselves', () => {
    const { db, add, at, row } = setUp()
    const taxYear = at('Tax year').id
    const words = 'Only tax years go under Tax year, and a year is added the first time it is chosen for a file.'
    expect(() => saveTag(db, staff, { name: 'Older years', parentId: taxYear }, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field: 'parentId', message: words }))
    // Not even a name that is a year: a year's tag is ready-made, and this would be one of the practice's own.
    expect(() => saveTag(db, staff, { name: '2023-24', parentId: taxYear }, NOW)).toThrow(words)
    const mine = add('Older years')
    expect(() => saveTag(db, staff, { id: mine, parentId: taxYear }, LATER)).toThrow(words)
    expect(row(mine).parent_id).toBeNull()
    // Under a year is the practice's to use, and so is every other heading.
    const year = taxYearTag(db, staff, '2025-26', NOW)
    expect(saveTag(db, staff, { name: 'Drafts', parentId: year.id }, NOW)).toMatchObject({ kind: 'custom', parentId: year.id })
    expect(saveTag(db, staff, { id: mine, parentId: year.id }, LATER).parentId).toBe(year.id)
    expect(saveTag(db, staff, { name: 'Post', parentId: at('Source').id }, NOW).kind).toBe('custom')
  })

  it('finds Tax year by its kind and not by its name, so the years follow it under any name', () => {
    const { db, at, audits } = setUp()
    const taxYear = at('Tax year').id
    // No screen renames a ready-made tag; a later migration could, and one of the practice's own may carry the old name.
    db.prepare("UPDATE file_tags SET name = 'Year of assessment' WHERE id = ?").run(taxYear)
    saveTag(db, staff, { name: 'Tax year' }, NOW)
    expect(taxYearTag(db, staff, '2025-26', NOW).parentId).toBe(taxYear)
    expect(audits().slice(-1)[0].summary).toBe('Added the file tag Year of assessment / 2025-26')
  })

  it('stops, with no tag made, if the list has lost Tax year itself', () => {
    const { db, at, count } = setUp()
    // Nothing in the app removes a ready-made tag; this is a row deleted behind its back.
    db.prepare('DELETE FROM file_tags WHERE id = ?').run(at('Tax year').id)
    let thrown: unknown
    try {
      taxYearTag(db, staff, '2025-26', NOW)
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toBe('The list of tags has no Tax year to put a year under.')
    // Not a refusal a person could act on, so the registry answers it as a fault of the app's.
    expect((thrown as { code?: string }).code).toBeUndefined()
    expect(count('file_tags')).toBe(15)
  })
})
