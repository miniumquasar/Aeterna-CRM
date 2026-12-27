/**
 * P11.43: forgetting the record of a file that has gone (forgetFile(),
 * src/main/files/change.ts; docs/04_TRD.md §9.19, "The app never deletes from
 * a folder"): a partner's to do, for a missing file only, with the record as
 * it was kept on the client's history, and nothing on the disk touched.
 *
 * A real database and a scratch folder standing for a client's folder.
 * Clients, people, names and content are made up.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@main/db/connection'
import { CHANGED_MEANWHILE, NOT_FORGOTTEN, forgetFile } from '@main/files/change'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

type Row = Record<string, unknown>

const MADE = '2026-12-01T09:00:00.000Z'
const LOST = '2026-12-20T09:00:00.000Z'
const NOW = new Date('2026-12-27T10:15:30.250Z')
const partner = actorFor('partner')
const manager = actorFor('manager')
const staff = actorFor('staff')

let scratch = ''
let db: Db
let alder = 0
let alderFolder = 0

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-forget-')))
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  alderFolder = Number(db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)').run(alder, 'CL0041 Alder Joinery Ltd', MADE).lastInsertRowid)
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

const insert = (table: string, row: Row): number => {
  const columns = Object.keys(row)
  return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c])).lastInsertRowid)
}
const record = (relPath: string, row: Row = {}): number =>
  insert('client_files', { folder_id: alderFolder, rel_path: relPath, file_name: relPath.slice(relPath.lastIndexOf('/') + 1), size_bytes: 2_048, ...row })
const missing = (relPath: string, row: Row = {}): number => record(relPath, { state: 'missing', missing_since: LOST, ...row })
const exists = (id: number): boolean => db.prepare('SELECT 1 FROM client_files WHERE id = ?').get(id) !== undefined
const audits = (): Row[] => db.prepare("SELECT action, entity, entity_id, client_id, actor_id, summary, before_json, after_json FROM audit_log WHERE action LIKE 'files.%' ORDER BY id").all() as Row[]

/** What a call was refused with. */
function refusal(run: () => unknown): { code: string; message: string } {
  try {
    run()
  } catch (err) {
    const { code, message } = err as { code: string; message: string }
    return { code, message }
  }
  throw new Error('The call was not refused.')
}

describe('forgetting the record of a file that has gone', () => {
  it('removes the record and the tags it carried, and keeps the record as it was on the client’s history', () => {
    const vat = insert('file_tags', { name: 'Made-up VAT pack' })
    const board = insert('file_tags', { name: 'board papers' })
    const id = missing('Accounts/2026/Lost accounts.pdf', {
      sha256: 'ab'.repeat(32),
      modified_at: '2026-11-30T08:00:00.000Z',
      source: 'app',
      added_by: staff.id,
      created_at: '2026-12-02T10:00:00.000Z',
      note: 'The signed copy'
    })
    for (const tag of [vat, board]) insert('client_file_tags', { file_id: id, tag_id: tag })
    const other = missing('Accounts/Also lost.pdf')
    insert('client_file_tags', { file_id: other, tag_id: vat })

    expect(forgetFile(db, partner, { id }, NOW)).toBeUndefined()

    expect(exists(id)).toBe(false)
    expect(db.prepare('SELECT file_id, tag_id FROM client_file_tags ORDER BY file_id').all()).toEqual([{ file_id: other, tag_id: vat }])
    // No tag is removed because a file's record went.
    expect(db.prepare('SELECT count(*) FROM file_tags WHERE id IN (?, ?)').pluck().get(vat, board)).toBe(2)
    expect(exists(other)).toBe(true)
    expect(audits()).toEqual([
      {
        action: 'files.forget',
        entity: 'client_file',
        entity_id: String(id),
        client_id: alder,
        actor_id: partner.id,
        summary: 'Forgot the record of the missing file Lost accounts.pdf',
        before_json: JSON.stringify({
          fileName: 'Lost accounts.pdf',
          folder: 'Accounts/2026',
          sizeBytes: 2_048,
          modifiedAt: '2026-11-30T08:00:00.000Z',
          sha256: 'ab'.repeat(32),
          source: 'app',
          addedBy: staff.id,
          addedAt: '2026-12-02T10:00:00.000Z',
          missingSince: LOST,
          note: 'The signed copy',
          tags: ['board papers', 'Made-up VAT pack']
        }),
        after_json: null
      }
    ])
  })

  it('keeps what a scan found by itself as it was: a file at the top of the folder, never read, with no note and no tags', () => {
    const id = missing('Loose.txt')
    forgetFile(db, partner, { id }, NOW)
    const before = JSON.parse(String(audits()[0]?.before_json)) as Row
    expect(before).toMatchObject({ fileName: 'Loose.txt', folder: null, sha256: null, modifiedAt: null, source: 'folder', addedBy: null, note: null, tags: [] })
  })

  it('is a partner’s to do, as deleting a stored document is', () => {
    const id = missing('Accounts/Lost.pdf')
    for (const who of [staff, manager]) expect(refusal(() => forgetFile(db, who, { id }, NOW))).toEqual({ code: 'forbidden', message: 'Only a partner can delete a file’s record.' })
    expect(refusal(() => forgetFile(db, null as never, { id }, NOW)).code).toBe('unauthenticated')
    // Asked before anything is looked up: someone who may not forget learns nothing of which records exist.
    expect(refusal(() => forgetFile(db, manager, { id: 9_999 }, NOW)).code).toBe('forbidden')
    expect(exists(id)).toBe(true)
    expect(audits()).toEqual([])
  })

  it('refuses a file that is still in the folder, and touches nothing on the disk', () => {
    const onDisk = join(scratch, 'Letter.pdf')
    writeFileSync(onDisk, 'made-up content')
    const id = record('General/Letter.pdf')
    expect(refusal(() => forgetFile(db, partner, { id }, NOW))).toEqual({ code: 'conflict', message: NOT_FORGOTTEN.present })
    expect(exists(id)).toBe(true)
    expect(readFileSync(onDisk, 'utf8')).toBe('made-up content')
    expect(audits()).toEqual([])
  })

  it('refuses a sealed file, which is a stored document and not a missing file', () => {
    mkdirSync(join(scratch, 'documents'))
    const document = insert('documents', { client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/Passport.pdf', category: 'identity', size_bytes: 16, added_by: partner.id })
    const id = record('Passport.pdf', { state: 'sealed', document_id: document })
    expect(refusal(() => forgetFile(db, partner, { id }, NOW))).toEqual({ code: 'conflict', message: NOT_FORGOTTEN.sealed })
    expect(exists(id)).toBe(true)
    expect(db.prepare('SELECT count(*) FROM documents').pluck().get()).toBe(1)
  })

  it('refuses a record that doesn’t exist, and a request that names none', () => {
    expect(refusal(() => forgetFile(db, partner, { id: 9_999 }, NOW)).code).toBe('not_found')
    for (const req of [undefined, null, {}, { id: 'one' }, { id: 0 }, 7]) expect(refusal(() => forgetFile(db, partner, req, NOW)).code).toBe('invalid')
  })

  it('writes nothing when the record stopped being a missing file’s meanwhile', () => {
    const id = missing('Accounts/Back again.pdf')
    // As when a scan on another PC finds the file again between the record being read and its removal: the removal takes no row.
    db.exec('CREATE TRIGGER made_up_return BEFORE DELETE ON client_files BEGIN SELECT RAISE(IGNORE); END')
    expect(refusal(() => forgetFile(db, partner, { id }, NOW))).toEqual({ code: 'conflict', message: CHANGED_MEANWHILE })
    expect(exists(id)).toBe(true)
    expect(audits()).toEqual([])
  })
})
