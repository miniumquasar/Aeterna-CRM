/**
 * Each enquiry's folder (src/main/files/enquiry-folders.ts): its record, which
 * touches no disk; the pass that makes the folder under `Enquiries`; and that
 * neither tells the audit log or the app's log a name. The place is a scratch
 * folder. Everyone here is made up.
 */
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@main/access/audit'
import { createMemoryLogger, nullLogger, setAppLogger } from '@main/app/logger'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { enquiryFolder, enquiryFoldersPresent, ensureEnquiryFolder, passEnquiryFolders, setEnquiryKeeper } from '@main/files/enquiry-folders'
import { folderPath, forgetFoldersMade } from '@main/files/folders'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const LATER = new Date('2026-12-31T10:00:00.000Z')

let db: Db
let root: string
let log: ReturnType<typeof createMemoryLogger>
beforeEach(() => {
  db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  root = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-enquiry-folders-')))
  log = createMemoryLogger()
  setAppLogger(log)
})
afterEach(() => {
  setEnquiryKeeper(null)
  setAppLogger(nullLogger)
  rmSync(root, { recursive: true, force: true })
})

const named = (name: string): string => ensureEnquiryFolder(db, name, SYSTEM_ACTOR, NOW).folderName
const pass = (now = NOW, options = {}) => passEnquiryFolders(db, root, now, options)
const state = (id: number): unknown => db.prepare('SELECT made_at, missing_since FROM file_folders WHERE id = ?').get(id)

describe('the record of an enquiry’s folder', () => {
  it('has the enquiry’s name made safe, and a number when another enquiry’s folder has it', () => {
    expect([named('Harbour Test Ltd'), named('harbour test ltd'), named('Harbour Test Ltd')]).toEqual(['Harbour Test Ltd', 'harbour test ltd (2)', 'Harbour Test Ltd (3)'])
    expect(named('A/B: "Test" <Co>. ')).not.toMatch(/[\\/:"<>]|[. ]$/)
    expect(named('../../etc')).not.toContain('/')
  })

  it('names no client, touches no disk, and may share a name with a client’s folder', () => {
    db.prepare("INSERT INTO clients (id, code, name, type, status) VALUES (7, 'CL0007', 'Pier Test Ltd', 'company', 'active')").run()
    db.prepare("INSERT INTO file_folders (kind, client_id, folder_name) VALUES ('client', 7, 'Pier Test Ltd')").run()
    const folder = ensureEnquiryFolder(db, 'Pier Test Ltd', SYSTEM_ACTOR, NOW)
    expect(folder).toEqual({ id: folder.id, folderName: 'Pier Test Ltd', enquiry: true, madeAt: null, missingSince: null })
    expect(db.prepare('SELECT kind, client_id FROM file_folders WHERE id = ?').get(folder.id)).toEqual({ kind: 'enquiry', client_id: null })
    expect(readdirSync(root)).toEqual([])
    expect(folderPath(root, folder)).toBe(join(root, 'Enquiries', 'Pier Test Ltd'))
    expect(folderPath(root, { id: 1, folderName: 'CL0007 Pier Test Ltd' })).toBe(join(root, 'CL0007 Pier Test Ltd'))
  })

  it('is found by its own id, and never a client’s', () => {
    db.prepare("INSERT INTO clients (id, code, name, type, status) VALUES (7, 'CL0007', 'Pier Test Ltd', 'company', 'active')").run()
    const client = Number(db.prepare("INSERT INTO file_folders (kind, client_id, folder_name) VALUES ('client', 7, 'CL0007 Pier Test Ltd')").run().lastInsertRowid)
    expect(enquiryFolder(db, client)).toBeNull()
    expect(enquiryFolder(db, 999)).toBeNull()
  })
})

describe('the pass over the enquiries’ folders', () => {
  it('makes one for each record that never had one, with its two sub-folders', async () => {
    named('Harbour Test Ltd')
    named('Quay Test LLP')
    expect((await pass()).map((f) => f.folderName)).toEqual(['Harbour Test Ltd', 'Quay Test LLP'])
    expect(readdirSync(join(root, 'Enquiries')).sort()).toEqual(['Harbour Test Ltd', 'Quay Test LLP'])
    expect(readdirSync(join(root, 'Enquiries', 'Quay Test LLP')).sort()).toEqual(['General', 'Incoming'])
    expect(enquiryFoldersPresent(db)).toHaveLength(2)
    // Again, it finds them and makes nothing.
    const entries = db.prepare('SELECT count(*) FROM audit_log').pluck().get()
    expect(await pass(LATER)).toHaveLength(2)
    expect(db.prepare('SELECT count(*) FROM audit_log').pluck().get()).toBe(entries)
  })

  it('makes nothing at all while there is no enquiry with a record', async () => {
    expect(await pass()).toEqual([])
    expect(readdirSync(root)).toEqual([])
  })

  it('has the intake domain give a record to each enquiry that has none, first', async () => {
    const nobody = (): never => { throw new Error('not asked here') }
    setEnquiryKeeper({ folderOf: nobody, enquiryOf: nobody, ensureFolders: (d, now) => void (enquiryFoldersPresent(d).length === 0 && ensureEnquiryFolder(d, 'Harbour Test Ltd', SYSTEM_ACTOR, now)) })
    expect((await pass()).map((f) => f.folderName)).toEqual(['Harbour Test Ltd'])
  })

  it('takes a folder already there, whatever its case, and leaves what is in it', async () => {
    const id = ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW).id
    mkdirSync(join(root, 'Enquiries', 'HARBOUR test ltd'), { recursive: true })
    expect(await pass()).toHaveLength(1)
    expect(readdirSync(join(root, 'Enquiries', 'HARBOUR test ltd'))).toEqual([])
    expect(state(id)).toEqual({ made_at: NOW.toISOString(), missing_since: null })
  })

  it('records one that has gone, doesn’t make it again, and finds it when it is back', async () => {
    const id = ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW).id
    await pass()
    const dir = join(root, 'Enquiries', 'Harbour Test Ltd')
    renameSync(dir, `${dir} old`)
    expect(await pass(LATER)).toEqual([])
    expect(state(id)).toEqual({ made_at: NOW.toISOString(), missing_since: LATER.toISOString() })
    expect(enquiryFoldersPresent(db)).toEqual([])
    expect(readdirSync(join(root, 'Enquiries'))).toEqual(['Harbour Test Ltd old'])
    renameSync(`${dir} old`, dir)
    expect(await pass(LATER)).toHaveLength(1)
    expect(state(id)).toEqual({ made_at: NOW.toISOString(), missing_since: null })
  })

  it('makes it anew when the folders are started again in an empty place, as a client’s', async () => {
    const id = ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW).id
    await pass()
    rmSync(join(root, 'Enquiries'), { recursive: true })
    db.prepare("INSERT INTO users (id, username, name, role) VALUES (1, 'pat.partner', 'Pat Partner', 'partner')").run()
    db.transaction(() => forgetFoldersMade(db, 1, LATER))()
    expect(await pass(LATER)).toHaveLength(1)
    expect(state(id)).toEqual({ made_at: LATER.toISOString(), missing_since: null })
  })

  it('never replaces or follows a file or a link that has a name', async () => {
    const id = ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW).id
    mkdirSync(join(root, 'Enquiries'))
    writeFileSync(join(root, 'Enquiries', 'Harbour Test Ltd'), 'a file')
    expect(await pass()).toEqual([])
    expect(statSync(join(root, 'Enquiries', 'Harbour Test Ltd')).isFile()).toBe(true)
    expect(state(id)).toEqual({ made_at: null, missing_since: null })

    rmSync(join(root, 'Enquiries'), { recursive: true })
    const elsewhere = mkdtempSync(join(tmpdir(), 'aeterna-elsewhere-'))
    symlinkSync(elsewhere, join(root, 'Enquiries'))
    expect(await pass()).toEqual([])
    expect(readdirSync(elsewhere)).toEqual([])
    rmSync(elsewhere, { recursive: true })
  })

  it('leaves every record as it was when the disk gives no answer, and stops after a few refusals', async () => {
    const ids = ['A', 'B', 'C', 'D', 'E'].map((n) => ensureEnquiryFolder(db, `${n} Test`, SYSTEM_ACTOR, NOW).id)
    let asked = 0
    const refuses = (path: string): Promise<unknown> => {
      if (path.endsWith('Enquiries')) return Promise.resolve(mkdirSync(path))
      asked++
      return Promise.reject(Object.assign(new Error('no'), { code: 'EACCES' }))
    }
    expect(await pass(NOW, { mkdir: refuses })).toEqual([])
    expect(asked).toBe(3)
    for (const id of ids) expect(state(id)).toEqual({ made_at: null, missing_since: null })
    expect(await pass(LATER)).toHaveLength(5)
  })
})

describe('what is told of an enquiry’s folder', () => {
  it('is no name, to the audit log or the app’s own', async () => {
    named('Secret Harbour Ltd')
    mkdirSync(join(root, 'Enquiries'))
    writeFileSync(join(root, 'Enquiries', 'Secret Harbour Ltd'), '')
    await pass()
    rmSync(join(root, 'Enquiries', 'Secret Harbour Ltd'))
    await pass()
    expect(db.prepare('SELECT summary FROM audit_log ORDER BY id').pluck().all()).toEqual(['Named a folder for an enquiry', 'Made or took a folder for an enquiry'])
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_log').all()) + log.lines.join('\n')).not.toContain('Secret')
  })
})
