/**
 * P11.42a: putting tags on a client's files and taking them off, through the
 * registry (`files.tag`, src/main/ipc/files.ts; the rules are setTags() and
 * taxYearTag(), src/main/files/tags.ts; 08 §5.3).
 *
 * Files and tags are named by their records. Every file must be of a client
 * the person may see, or the whole request is refused; all of it is done or
 * none of it, a tax year made for the request included. Nothing on a disk is
 * touched, so no place has to be chosen.
 *
 * The real handlers and a real database. Clients, names and tags are made
 * up.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { Role } from '@shared/domain/roles'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { setFilesSwitches } from '@main/files/switch'
import { MAX_FILES_TAGGED } from '@main/files/tags'
import { bindSession } from '@main/ipc/context'
import { MOST_TAX_YEARS } from '@main/ipc/files'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { actorFor, addClient, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

const NOW = new Date('2026-12-27T10:15:30.250Z')

let db: Db
let ipc: TestIpc
let alder = 0
let birch = 0
let folders: Record<number, number> = {}

/** The handlers on a fresh practice: Alder is the member of staff's, Birch the partner's. */
function practice(options: { clientFolders?: boolean; readOnly?: boolean } = {}): void {
  setFilesSwitches({ clientFolders: options.clientFolders ?? true })
  db = createTestDb().db
  ipc = createTestIpc(db, { now: () => NOW, readOnly: options.readOnly })
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: actorFor('staff').id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: actorFor('partner').id })
  const folder = db.prepare('INSERT INTO file_folders (client_id, folder_name) VALUES (?, ?)')
  folders = { [alder]: Number(folder.run(alder, 'CL0041 Alder Joinery Ltd').lastInsertRowid), [birch]: Number(folder.run(birch, 'CL0042 Birch Bakery Ltd').lastInsertRowid) }
}

/** A file's record, of Alder's unless told otherwise: present, missing or sealed as a row can be. */
function file(name: string, clientId = alder, state: 'present' | 'missing' = 'present'): number {
  const added = db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, state, missing_since) VALUES (?, ?, ?, 1, ?, ?)')
  return Number(added.run(folders[clientId], `General/${name}`, name, state, state === 'missing' ? NOW.toISOString() : null).lastInsertRowid)
}
const tag = (name: string): number => Number(db.prepare('SELECT id FROM file_tags WHERE name = ?').pluck().get(name))
const tagsOn = (fileId: number): unknown[] => db.prepare('SELECT t.name FROM client_file_tags l JOIN file_tags t ON t.id = l.tag_id WHERE l.file_id = ? ORDER BY t.name').pluck().all(fileId)
const links = (): number => Number(db.prepare('SELECT count(*) FROM client_file_tags').pluck().get())
const taxYears = (): unknown[] => db.prepare("SELECT name FROM file_tags WHERE kind = 'tax_year' AND parent_id IS NOT NULL ORDER BY name").pluck().all()

/** Signs the window in at the test's own time. */
const as = (role: Role): TestIpc => {
  bindSession(ipc.senderId, createSession(db, actorFor(role).id, NOW))
  return ipc
}
const refusal = async (role: Role, req: unknown): Promise<{ code: string; message: string; field?: string }> => {
  const answer = await as(role).call('files.tag', req as never)
  if (answer.ok) throw new Error('files.tag was not refused.')
  return answer.error
}
const changes = (): unknown[] => ipc.events.filter((e) => e.event === 'files.changed').map((e) => e.payload)
const audits = (): Array<{ action: string; client_id: number | null; actor_id: number; summary: string }> =>
  db.prepare("SELECT action, client_id, actor_id, summary FROM audit_log WHERE action LIKE 'files.%' ORDER BY id").all() as never

afterEach(() => {
  setFilesSwitches(null)
  clearClientChangeListeners()
  clearClientDeleteChecks()
})

describe('files.tag', () => {
  it('puts tags on files and takes tags off them in one go, on the client’s history, and tells open screens', async () => {
    practice()
    const first = file('VAT return Q3.pdf')
    const second = file('VAT return Q4.pdf')
    // What a request leaves out, or sends as nothing, is none.
    await as('staff').ok('files.tag', { ids: [first, second], add: [tag('Email')], remove: null, taxYears: null })
    ipc.events.length = 0

    expect(await as('staff').ok('files.tag', { ids: [first, second], add: [tag('VAT'), tag('Accounts')], remove: [tag('Email')] })).toEqual({ files: 2, put: 4, takenOff: 2 })

    expect(tagsOn(first)).toEqual(['Accounts', 'VAT'])
    expect(tagsOn(second)).toEqual(['Accounts', 'VAT'])
    expect(audits().map((entry) => [entry.action, entry.client_id, entry.actor_id, entry.summary])).toEqual([
      ['files.tags.set', alder, actorFor('staff').id, 'Changed the tags on 2 files'],
      ['files.tags.set', alder, actorFor('staff').id, 'Changed the tags on 2 files']
    ])
    expect(db.prepare('SELECT DISTINCT created_at, created_by FROM client_file_tags').all()).toEqual([{ created_at: NOW.toISOString(), created_by: actorFor('staff').id }])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])

    // A tag only taken off is a change too.
    ipc.events.length = 0
    expect(await as('staff').ok('files.tag', { ids: [first], remove: [tag('VAT')] })).toEqual({ files: 1, put: 0, takenOff: 1 })
    expect(tagsOn(first)).toEqual(['Accounts'])
    expect(changes()).toHaveLength(1)
  })

  it('tags files of every client the person may see together, and tells open screens of each client', async () => {
    practice()
    const ours = file('Accounts 2026.pdf')
    const theirs = file('Accounts 2026.pdf', birch)
    expect(await as('partner').ok('files.tag', { ids: [theirs, ours], add: [tag('Accounts')] })).toEqual({ files: 2, put: 2, takenOff: 0 })
    expect(changes()).toEqual([{ clientIds: [alder, birch], at: NOW.toISOString() }])
    expect(audits().map((entry) => entry.client_id).sort()).toEqual([alder, birch].sort())
  })

  it('tags a missing file as it does any other: its tags are its history', async () => {
    practice()
    const lost = file('Lost.pdf', alder, 'missing')
    expect(await as('staff').ok('files.tag', { ids: [lost], add: [tag('VAT')] })).toEqual({ files: 1, put: 1, takenOff: 0 })
    expect(tagsOn(lost)).toEqual(['VAT'])
  })

  it('turns a tax year into its tag, made the first time the year is used', async () => {
    practice()
    const id = file('Return.pdf')
    expect(taxYears()).toEqual([])

    expect(await as('staff').ok('files.tag', { ids: [id], taxYears: ['2026-27', '2025-26'] })).toEqual({ files: 1, put: 2, takenOff: 0 })
    expect(taxYears()).toEqual(['2025-26', '2026-27'])
    expect(tagsOn(id)).toEqual(['2025-26', '2026-27'])
    // Made at the app's own time, by the person.
    expect(db.prepare("SELECT DISTINCT created_at, created_by FROM file_tags WHERE kind = 'tax_year' AND parent_id IS NOT NULL").all()).toEqual([{ created_at: NOW.toISOString(), created_by: actorFor('staff').id }])
    expect(audits().map((entry) => entry.action)).toEqual(['files.tag.save', 'files.tag.save', 'files.tags.set'])

    // The year has its tag now: another file gets the same one, and none is made.
    const other = file('Computation.pdf')
    expect(await as('staff').ok('files.tag', { ids: [other], taxYears: ['2026-27'], add: [tag('VAT')] })).toEqual({ files: 1, put: 2, takenOff: 0 })
    expect(taxYears()).toEqual(['2025-26', '2026-27'])
    expect(tagsOn(other)).toEqual(['2026-27', 'VAT'])
  })

  it('writes nothing and tells nobody when every file already stands as asked', async () => {
    practice()
    const id = file('VAT return Q3.pdf')
    await as('staff').ok('files.tag', { ids: [id], add: [tag('VAT')] })
    const audited = ipc.auditCount()
    ipc.events.length = 0
    expect(await as('staff').ok('files.tag', { ids: [id], add: [tag('VAT')], remove: [tag('Email')] })).toEqual({ files: 1, put: 0, takenOff: 0 })
    expect(ipc.auditCount()).toBe(audited)
    expect(changes()).toEqual([])
  })

  it('is refused as a whole, with no file tagged, when one of the files is of a client that isn’t theirs', async () => {
    practice()
    const ours = file('Accounts 2026.pdf')
    const theirs = file('Accounts 2026.pdf', birch)
    expect((await refusal('staff', { ids: [ours, theirs], add: [tag('Accounts')] })).code).toBe('forbidden')
    expect((await refusal('staff', { ids: [theirs], add: [tag('Accounts')] })).code).toBe('forbidden')
    expect((await refusal('partner', { ids: [ours, 9_999], add: [tag('Accounts')] })).code).toBe('not_found')
    expect(links()).toBe(0)
    expect(changes()).toEqual([])
    expect(audits()).toEqual([])
  })

  it('does none of it when one tag can’t be put on: a tax year named with it is not made either', async () => {
    practice()
    const id = file('Return.pdf')
    expect((await refusal('staff', { ids: [id], add: [9_999], taxYears: ['2026-27'] })).code).toBe('not_found')
    // A heading stands for the tags under it, and goes on no file.
    expect((await refusal('staff', { ids: [id], add: [tag('Category')], taxYears: ['2026-27'] })).code).toBe('invalid')
    expect((await refusal('staff', { ids: [id], add: [tag('VAT')], remove: [tag('VAT')], taxYears: ['2026-27'] })).code).toBe('invalid')
    expect(taxYears()).toEqual([])
    expect(links()).toBe(0)
    expect(audits()).toEqual([])
    expect(changes()).toEqual([])
  })

  it('refuses a request it can’t read, beside what is wrong with it', async () => {
    practice()
    const id = file('Return.pdf')
    const vat = tag('VAT')
    for (const ids of [undefined, null, [], 'all', 7]) expect(await refusal('staff', { ids, add: [vat] })).toMatchObject({ code: 'invalid', field: 'ids' })
    for (const ids of [[0], ['one'], [1n], [id, null]]) expect(await refusal('staff', { ids, add: [vat] })).toMatchObject({ code: 'invalid', field: 'ids' })
    expect(await refusal('staff', { ids: Array.from({ length: MAX_FILES_TAGGED + 1 }, () => id), add: [vat] })).toEqual({ code: 'invalid', message: 'Tags can be changed on 500 files at a time at most.', field: 'ids' })
    expect(await refusal('staff', { ids: [id], add: 'VAT' })).toEqual({ code: 'invalid', message: 'Choose the tags from the list.', field: 'add' })
    expect(await refusal('staff', { ids: [id], remove: { 0: vat } })).toEqual({ code: 'invalid', message: 'Choose the tags from the list.', field: 'remove' })
    expect(await refusal('staff', { ids: [id], add: ['VAT'] })).toMatchObject({ code: 'invalid', field: 'add' })
    expect(await refusal('staff', { ids: [id], remove: [0] })).toMatchObject({ code: 'invalid', field: 'remove' })
    expect(await refusal('staff', { ids: [id], taxYears: '2026-27' })).toEqual({ code: 'invalid', message: 'Choose the tax years from the list.', field: 'taxYears' })
    expect(await refusal('staff', { ids: [id], taxYears: ['2026'] })).toEqual({ code: 'invalid', message: 'A tax year is written like 2025-26.', field: 'taxYears' })
    expect(await refusal('staff', { ids: [id], taxYears: Array.from({ length: MOST_TAX_YEARS + 1 }, () => '2026-27') })).toEqual({ code: 'invalid', message: 'Choose at most 20 tax years at a time.', field: 'taxYears' })
    // Neither a tag nor a year to put on or take off.
    for (const req of [{ ids: [id] }, { ids: [id], add: [], remove: null, taxYears: [] }]) expect((await refusal('staff', req)).code).toBe('invalid')
    for (const req of [undefined, null, 'VAT']) expect((await refusal('staff', req)).code).toBe('invalid')
    expect(links()).toBe(0)
    expect(taxYears()).toEqual([])
    // As many years as the most are taken: each named twenty times is still one tag.
    expect(await as('staff').ok('files.tag', { ids: Array.from({ length: MAX_FILES_TAGGED }, () => id), taxYears: Array.from({ length: MOST_TAX_YEARS }, () => '2026-27') })).toEqual({ files: 1, put: 1, takenOff: 0 })
  })

  it('is refused while the app is read-only', async () => {
    practice({ readOnly: true })
    const id = file('Return.pdf')
    expect((await refusal('partner', { ids: [id], add: [tag('VAT')] })).code).toBe('read_only')
    expect(links()).toBe(0)
  })

  it('answers unavailable while client folders are switched off, and nothing to anyone signed out', async () => {
    practice({ clientFolders: false })
    const signedOut = await ipc.call('files.tag', { ids: [1], add: [1] })
    expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
    expect((await refusal('partner', { ids: [1], add: [1] })).code).toBe('unavailable')
  })
})
