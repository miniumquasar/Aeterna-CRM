/**
 * Filing a file the app holds encrypted, one that came with a message (block
 * 11C; addFiles() with a FileToWrite and recordSealedCopy(), src/main/
 * files/add.ts; docs/04_TRD.md §9.21): written straight into the folder it is meant
 * for and recorded there, or copied as it is into the documents store; and
 * nothing half done of one that can't be. A scratch folder, a real database
 * and the app's own encryption; everyone is made up.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decryptFile, documentKeys } from '@main/backup/crypto'
import type { Db } from '@main/db/connection'
import { addFiles, recordSealedCopy, SKIPPED, type FileToWrite } from '@main/files/add'
import { MARKER_FILE } from '@main/files/location'
import { conflict } from '@main/ipc/errors'
import { atRestKeys, writeStored } from '@main/records/comms/at-rest'
import type * as Documents from '@main/records/comms/documents'
import { setDocumentsKey, storeEncryptedCopy, type StoredCopy } from '@main/records/comms/documents'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'

/** Which copies were marked as from the internet: the mark itself is Windows' own. */
const marked = vi.hoisted(() => [] as string[])
vi.mock('@main/records/comms/documents', async (original) => {
  const real = await original<typeof Documents>()
  return { ...real, markFromInternet: (path: string) => void marked.push(path) }
})

const NOW = new Date('2026-12-30T10:00:00.000Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const CONTENT = 'A made-up passport scan: page one, page two.'
const SHA = createHash('sha256').update(CONTENT).digest('hex')
const manager = actorFor('manager')

let scratch = ''
let place = ''
let dataRoot = ''
let documentsRoot = ''
let db: Db
let alder = 0
beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-add-held-')))
  place = join(scratch, 'Client folders')
  dataRoot = join(scratch, 'data')
  documentsRoot = join(dataRoot, 'documents')
  for (const dir of [join(place, ALDER, 'Incoming'), join(dataRoot, 'held'), documentsRoot]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(place, MARKER_FILE), '{}')
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd' })
  db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)').run(alder, ALDER, NOW.toISOString())
  setDocumentsKey(TEST_DB_KEY)
  marked.length = 0
})
afterEach(() => {
  setDocumentsKey(undefined)
  rmSync(scratch, { recursive: true, force: true })
})

const incoming = (): string[] => readdirSync(join(place, ALDER, 'Incoming')).sort()
const files = (): Array<Record<string, unknown>> => db.prepare('SELECT id, rel_path, file_name, state, source, sha256 FROM client_files ORDER BY id').all() as Array<Record<string, unknown>>
/** Each file that carries a tag, with the tag's whole name. */
const tagged = (): unknown[] =>
  db.prepare("SELECT l.file_id, p.name || ' / ' || t.name AS tag, l.created_by FROM client_file_tags l JOIN file_tags t ON t.id = l.tag_id JOIN file_tags p ON p.id = t.parent_id ORDER BY l.file_id").all()
const logged = (): unknown[] => db.prepare("SELECT action, summary, client_id FROM audit_log WHERE entity IN ('client_file', 'document') ORDER BY id").all()

describe('a held file written into a folder', () => {
  const toWrite = (over: Partial<FileToWrite> = {}): FileToWrite & { numbers: number[] } => {
    const numbers: number[] = []
    return { fileName: '2026-12-30 Ann Lee - passport.jpg', sizeBytes: Buffer.byteLength(CONTENT), writeTo: async (target) => writeFileSync(target, CONTENT, { flag: 'wx' }), recorded: (id) => void numbers.push(id), numbers, ...over }
  }
  const deps = (): Parameters<typeof addFiles>[5] => ({ root: place, dataRoot })

  it('is recorded as what came by email, marked as from the internet, and numbered beside one with its name', async () => {
    const [one, two] = [toWrite(), toWrite()]
    const got = await addFiles(db, manager, { clientId: alder, subFolder: 'Incoming' }, [one, two], 'email', deps(), NOW)
    expect(got.skipped).toEqual([])
    expect(got.added.map((f) => f.fileName)).toEqual(['2026-12-30 Ann Lee - passport.jpg', '2026-12-30 Ann Lee - passport (2).jpg'])
    expect(incoming()).toEqual(['2026-12-30 Ann Lee - passport (2).jpg', '2026-12-30 Ann Lee - passport.jpg'])
    expect(readFileSync(join(place, ALDER, 'Incoming', '2026-12-30 Ann Lee - passport.jpg'), 'utf8')).toBe(CONTENT)
    expect(files()).toEqual([expect.objectContaining({ id: one.numbers[0], source: 'email', sha256: SHA, state: 'present' }), expect.objectContaining({ id: two.numbers[0], source: 'email' })])
    // Each has the tag for how it came, put on by whoever filed it.
    expect(tagged()).toEqual([one, two].map(({ numbers: [id] }) => ({ file_id: id, tag: 'Source / Email', created_by: manager.id })))
    // Marked under its working name, before it had its own, so there is no moment without the mark.
    expect(marked).toHaveLength(2)
    for (const path of marked) expect(path).toMatch(/\.partial$/)
  })

  it('takes the tag of the way it came, and none when it came no such way', async () => {
    await addFiles(db, manager, { clientId: alder, subFolder: 'Incoming' }, [toWrite()], 'whatsapp', deps(), NOW)
    await addFiles(db, manager, { clientId: alder, subFolder: 'Incoming' }, [toWrite()], 'app', deps(), NOW)
    expect(tagged()).toEqual([expect.objectContaining({ tag: 'Source / WhatsApp' })])
  })

  it('makes a name it was sent with safe', async () => {
    const got = await addFiles(db, manager, { clientId: alder, subFolder: 'Incoming' }, [toWrite({ fileName: '../../run/CON.pdf' })], 'email', deps(), NOW)
    expect(got.added).toHaveLength(1)
    expect(incoming()).toHaveLength(1)
  })

  it('leaves nothing of one that can’t be written, and says why in its own words', async () => {
    const damaged = toWrite({ writeTo: async () => Promise.reject(conflict('“passport.jpg” couldn’t be read: the stored file has been changed or damaged outside the app.')) })
    const got = await addFiles(db, manager, { clientId: alder, subFolder: 'Incoming' }, [damaged], 'email', deps(), NOW)
    expect(got).toMatchObject({ added: [], skipped: [{ reason: '“passport.jpg” couldn’t be read: the stored file has been changed or damaged outside the app.' }] })
    expect([incoming(), files(), damaged.numbers]).toEqual([[], [], []])
  })

  it('is not there when what is recorded with it fails', async () => {
    const got = await addFiles(db, manager, { clientId: alder, subFolder: 'Incoming' }, [toWrite({ recorded: () => { throw new Error('no') } })], 'email', deps(), NOW)
    expect(got).toMatchObject({ added: [], skipped: [{ reason: SKIPPED.notRecorded }] })
    expect([incoming(), files()]).toEqual([[], []])
  })
})

describe('a held file made a sealed one', () => {
  let held = ''
  beforeEach(async () => {
    held = join(dataRoot, 'held', '7')
    writeFileSync(join(scratch, 'passport.jpg'), CONTENT)
    await writeStored(atRestKeys(db), join(scratch, 'passport.jpg'), held, true)
  })
  const copy = (over: Partial<Parameters<typeof storeEncryptedCopy>[2]> = {}): Promise<StoredCopy> =>
    storeEncryptedCopy(db, manager, { clientCode: 'CL0041', from: held, fileName: 'passport.jpg', sizeBytes: Buffer.byteLength(CONTENT), sha256: SHA, ...over }, documentsRoot)
  const seal = (stored: StoredCopy, actor = manager): number => db.transaction(() => recordSealedCopy(db, actor, { clientId: alder, category: 'identity' }, stored, 'email', NOW))()
  const inStore = (): string[] => readdirSync(join(documentsRoot, 'CL0041')).sort()

  it('is the same encrypted file, copied into the store, and recorded with its document', async () => {
    const stored = await copy()
    expect([existsSync(held), files(), logged()]).toEqual([true, [], []])
    const id = seal(stored)
    const inPlace = join(documentsRoot, 'CL0041', 'passport.jpg')
    expect(readFileSync(inPlace).equals(readFileSync(held))).toBe(true)
    let plain = ''
    await decryptFile(documentKeys(TEST_DB_KEY), 'stored', inPlace, async (part) => void (plain += part.toString()))
    expect(plain).toBe(CONTENT)
    expect(files()).toEqual([expect.objectContaining({ id, file_name: 'passport.jpg', state: 'sealed', source: 'email', sha256: SHA })])
    expect(tagged()).toEqual([{ file_id: id, tag: 'Source / Email', created_by: manager.id }])
    expect(db.prepare('SELECT client_id, file_name, category, size_bytes, added_by FROM documents').all()).toEqual([{ client_id: alder, file_name: 'passport.jpg', category: 'identity', size_bytes: Buffer.byteLength(CONTENT), added_by: manager.id }])
    expect(logged()).toEqual([
      { action: 'documents.add', summary: 'Stored the document “passport.jpg” for Alder Joinery Ltd', client_id: alder },
      { action: 'files.add', summary: 'Added the file passport.jpg to the encrypted store', client_id: alder }
    ])
  })

  it('is numbered beside a document with its name, and leaves nothing when it is not wanted after all', async () => {
    mkdirSync(join(documentsRoot, 'CL0041'))
    writeFileSync(join(documentsRoot, 'CL0041', 'passport.jpg'), 'another')
    const stored = await copy()
    expect([stored.fileName, inStore()]).toEqual(['passport (2).jpg', ['passport (2).jpg', 'passport.jpg']])
    stored.discard()
    expect([inStore(), existsSync(held)]).toEqual([['passport.jpg'], true])
  })

  it('is refused, with nothing left in the store, when it isn’t what was taken in or isn’t there', async () => {
    await expect(copy({ sha256: '0'.repeat(64) })).rejects.toThrow('“passport.jpg” couldn’t be read: the stored file has been changed or damaged outside the app.')
    writeFileSync(held, 'overwritten')
    await expect(copy()).rejects.toThrow(/changed or damaged/)
    await expect(copy({ from: join(dataRoot, 'held', '8') })).rejects.toMatchObject({ code: 'not_found' })
    expect(inStore()).toEqual([])
  })

  it('is recorded only for a client the person may see, and only while the client has that code', async () => {
    const stored = await copy()
    expect(() => seal(stored, actorFor('staff'))).toThrow(expect.objectContaining({ code: 'forbidden' }))
    db.prepare("UPDATE clients SET code = 'CL0099' WHERE id = ?").run(alder)
    expect(() => seal(stored)).toThrow('The client’s code has changed meanwhile. Try again.')
    expect([files(), logged()]).toEqual([[], []])
  })
})
