/**
 * What the files domain tells a backup of the client folders (block 11B; 08
 * §5.6; src/main/files/for-backups.ts): where their place stands on this PC,
 * every file a scan would index, from the top of the place down, and what
 * couldn't be looked at. Then through the registry: a backup made with the
 * switch on holds them, and one made with it off says nothing of them. Real
 * files in scratch folders; every name is made up.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setDataPaths } from '@main/app/paths'
import { setClientFoldersSource, type ReadyClientFolders } from '@main/backup/client-folders'
import { backupKeys } from '@main/backup/crypto'
import { readBackupHeader, readIndex } from '@main/backup/file'
import type { Db } from '@main/db/connection'
import { clientFoldersForBackup } from '@main/files/for-backups'
import { fileIndex } from '@main/files/index-store'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { setFilesSwitches } from '@main/files/switch'
import { MAX_DEPTH, MOST_FAILURES_IN_A_ROW, type WalkOptions } from '@main/files/walk'
import { addClient } from '../../helpers/db'
import { cleanUp, KEY, kit, practice, scratch, type Kit } from '../backup/helpers'

const FOLDER = 'CL0001 Made Up Trading Ltd'
const NOW = new Date('2026-12-27T09:00:00Z')

let root: string
beforeEach(() => {
  root = scratch('aeterna-place-')
})
afterEach(() => {
  setFilesSwitches(null)
  setClientFoldersSource(null)
  cleanUp()
})

const put = (...rels: string[]): void => {
  for (const rel of rels) {
    const path = join(root, ...rel.split('/'))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, rel)
  }
}

/** When a file last changed, as the index keeps it: to the millisecond. */
const changedAt = (rel: string): string => new Date(Number(statSync(join(root, ...rel.split('/')), { bigint: true }).mtimeNs / 1_000_000n)).toISOString()

/** Makes `root` the practice's place, connected on this PC. */
async function chosen(db: Db, pcFolder: string): Promise<string> {
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  writePcPath(pcFolder, id, root, NOW)
  return id
}

describe('clientFoldersForBackup()', () => {
  const ready = async (walk?: WalkOptions): Promise<ReadyClientFolders> => {
    const { db } = practice()
    const pcFolder = scratch()
    await chosen(db, pcFolder)
    const source = await clientFoldersForBackup(db, { pcFolder }, walk)
    if (source.state !== 'ready') throw new Error(source.state)
    return source
  }

  it('says there are none while no place is chosen, and that they can’t be reached while this PC can’t use it', async () => {
    const { db } = practice()
    const pcFolder = scratch()
    expect(await clientFoldersForBackup(db, { pcFolder })).toEqual({ state: 'none' })
    await chosen(db, pcFolder)
    expect(await clientFoldersForBackup(db, { pcFolder })).toMatchObject({ state: 'ready', root })
    // Not connected on this PC, then another practice's, then gone.
    expect(await clientFoldersForBackup(db, { pcFolder: scratch() })).toEqual({ state: 'unreachable' })
    expect(await clientFoldersForBackup(db, {})).toEqual({ state: 'unreachable' })
    rmSync(join(root, MARKER_FILE))
    await writeMarker(root, newLocationId())
    expect(await clientFoldersForBackup(db, { pcFolder })).toEqual({ state: 'unreachable' })
    rmSync(root, { recursive: true })
    expect(await clientFoldersForBackup(db, { pcFolder })).toEqual({ state: 'unreachable' })
  })

  it('lists every file a scan would index, whoever’s folder it is in, and never the marker', async () => {
    const source = await ready()
    const deepest = `${FOLDER}/${Array.from({ length: MAX_DEPTH }, (_unused, n) => `Level ${n + 1}`).join('/')}`
    const listed = [`${deepest}/Found.pdf`, `Enquiries/${deepest}/Found.pdf`, `${FOLDER}/Tax/Return 2026.pdf`, 'Loose letter.pdf', 'No client/Note.txt']
    put(...listed, `${FOLDER}/~$Return 2026.docx`, `${FOLDER}/.hidden/Note.txt`, `${FOLDER}/Half.pdf.partial`)
    const found = await source.list()
    expect(found?.files.map((file) => file.rel).sort()).toEqual([...listed].sort())
    expect(found?.files.find((file) => file.rel === 'Loose letter.pdf')).toEqual({ rel: 'Loose letter.pdf', onDisk: 'Loose letter.pdf', size: 16, modifiedAt: changedAt('Loose letter.pdf') })
    expect(found?.unread).toBe(0)
  })

  it('lists a file by its name in one form, and gives the disk’s own spelling to read it by', async () => {
    const source = await ready()
    const spelled = `${FOLDER}/Resume\u0301.pdf`
    put(spelled)
    expect((await source.list())?.files).toEqual([{ rel: `${FOLDER}/Resum\u00e9.pdf`, onDisk: spelled, size: Buffer.byteLength(spelled), modifiedAt: changedAt(spelled) }])
  })

  it('counts what it couldn’t look at: a folder that can’t be read, one too deep, and a name that can’t be listed', async () => {
    const shut = 'Tax'
    const source = await ready({
      readdir: async (path) => {
        if (path.endsWith(shut)) throw Object.assign(new Error('made up'), { code: 'EACCES' })
        return readdir(path, { withFileTypes: true })
      }
    })
    put(`${FOLDER}/General/Letter.pdf`, `${FOLDER}/${shut}/Return.pdf`, `${FOLDER}/Odd\\name.pdf`)
    put(`${FOLDER}/${Array.from({ length: MAX_DEPTH + 2 }, (_unused, n) => `Level ${n + 1}`).join('/')}/Left out.pdf`)
    const found = await source.list()
    expect(found?.files.map((file) => file.rel)).toEqual([`${FOLDER}/General/Letter.pdf`])
    expect(found?.unread).toBe(3)
  })

  it('says so when there are more files than it lists', async () => {
    const source = await ready({ mostFiles: 2 })
    put('a.txt', 'b.txt', 'c.txt')
    expect(await source.list()).toMatchObject({ files: [{ rel: 'a.txt' }, { rel: 'b.txt' }], unread: 1 })
  })

  it('gives no list when the place has gone, whether before the walk or on the way', async () => {
    const source = await ready()
    put(`${FOLDER}/Letter.pdf`)
    expect(await source.reachable()).toBe(true)
    rmSync(root, { recursive: true })
    expect(await source.list()).toBeNull()
    expect(await source.reachable()).toBe(false)
    // A drive pulled out half way gives one failure after another.
    mkdirSync(root)
    const failing = await ready({ lstat: async (path) => (path === root ? lstat(path, { bigint: true }) : Promise.reject(Object.assign(new Error('made up'), { code: 'EIO' }))) })
    put(...Array.from({ length: MOST_FAILURES_IN_A_ROW + 1 }, (_unused, n) => `Letter ${n}.pdf`))
    expect(await failing.list()).toBeNull()
  })

  it('puts a file back at its place in the client folders', async () => {
    const source = await ready()
    const content = 'the return'
    const file = { rel: `${FOLDER}/Tax/Return 2026.pdf`, size: content.length, sha256: createHash('sha256').update(content).digest('hex'), modifiedAt: null }
    const write = async (path: string): Promise<'written'> => {
      writeFileSync(path, content)
      return 'written'
    }
    expect(await source.puttingBack()(file, write)).toBe('put')
    expect((await source.list())?.files.map((found) => found.rel)).toEqual([file.rel])
    expect(await source.puttingBack()(file, write)).toBe('already')
  })

  it('writes no plain copy again of a file its client has had sealed since the backup (P11.70f)', async () => {
    const { db } = practice()
    const pcFolder = scratch()
    await chosen(db, pcFolder)
    const passport = createHash('sha256').update('passport').digest('hex')
    const folderOf = (name: string): number => {
      const client = addClient(db, { code: name.slice(0, 6), name: name.slice(7) })
      return Number(db.prepare('INSERT INTO file_folders (client_id, kind, folder_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(client, 'client', name, NOW.toISOString(), NOW.toISOString()).lastInsertRowid)
    }
    const index = fileIndex(db)
    const document = (folderId: number): number => {
      const made = NOW.toISOString()
      const stored = `INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, created_at, updated_at)
        SELECT client_id, 'Passport.pdf', 'x/' || id, 'identity', 8, ?, ? FROM file_folders WHERE id = ?`
      return Number(db.prepare(stored).run(made, made, folderId).lastInsertRowid)
    }
    const [sealed, plain] = [folderOf('CL0041 Alder & Finch Ltd'), folderOf('CL0042 Birchwood Dental LLP')]
    index.insertSealed(sealed, { documentId: document(sealed), fileName: 'Passport.pdf', size: 8, sha256: passport, note: null, addedBy: null, addedAt: NOW.toISOString() }, 'app', NOW)
    index.insertFound({ folderId: plain, relPath: 'General/Passport.pdf' }, { size: 8, modifiedAt: null, fileId: null }, passport, NOW)
    const source = await clientFoldersForBackup(db, { pcFolder })
    if (source.state !== 'ready') throw new Error(source.state)
    const putBack = source.puttingBack()
    const back = (rel: string, sha256 = passport): Promise<string> => putBack({ rel, size: 8, sha256, modifiedAt: null }, async (path) => (writeFileSync(path, 'passport'), 'written'))
    // The client that had it sealed, however its folder's name is written; not another client that has it plain, nor another file, nor one that lies in no client's folder.
    expect(await back('cl0041 ALDER & Finch Ltd/General/Passport.pdf')).toBe('already')
    expect(await back('CL0042 Birchwood Dental LLP/General/Passport.pdf')).toBe('put')
    expect(await back('CL0041 Alder & Finch Ltd/General/Letter.pdf', 'a'.repeat(64))).toBe('put')
    expect(await back('Passport.pdf')).toBe('put')
    expect((await source.list())?.files.map((found) => found.rel).sort()).toEqual(['CL0041 Alder & Finch Ltd/General/Letter.pdf', 'CL0042 Birchwood Dental LLP/General/Passport.pdf', 'Passport.pdf'])
  })

  it('leaves out the files of an enquiry that was erased since, or is a client now, and puts back those of one that is still one', async () => {
    const { db } = practice()
    const pcFolder = scratch()
    await chosen(db, pcFolder)
    db.prepare("INSERT INTO file_folders (kind, folder_name) VALUES ('enquiry', 'Harbour Test Ltd')").run()
    const source = await clientFoldersForBackup(db, { pcFolder })
    if (source.state !== 'ready') throw new Error(source.state)
    const putBack = source.puttingBack()
    const back = (rel: string): Promise<string> => putBack({ rel, size: 8, sha256: 'b'.repeat(64), modifiedAt: null }, async (path) => (writeFileSync(path, 'made up'), 'written'))
    expect(await back('enquiries/HARBOUR test ltd/Incoming/P60.pdf')).toBe('put')
    expect(await back('Enquiries/Quay Test LLP/Incoming/Passport.pdf')).toBe('left_out')
    // What a person put straight under Enquiries, and a client's folder of that name, are no enquiry's.
    expect(await back('Enquiries/Notes.txt')).toBe('put')
    expect(await back('CL0042 Birchwood Dental LLP/Quay Test LLP/Letter.pdf')).toBe('put')
    expect((await source.list())?.files.map((found) => found.rel)).not.toContain('Enquiries/Quay Test LLP/Incoming/Passport.pdf')
  })

  it('takes a place that became another practice’s for one that has gone', async () => {
    const source = await ready()
    rmSync(join(root, MARKER_FILE))
    expect(await source.reachable()).toBe(false)
    await writeMarker(root, newLocationId())
    expect(await source.reachable()).toBe(false)
  })
})

describe('a backup made through the registry', () => {
  /** A practice on this PC with its place chosen and one file in it, and the switch as given. */
  async function kitWith(clientFolders: boolean): Promise<Kit> {
    setFilesSwitches({ clientFolders })
    const k = kit()
    const pcFolder = scratch()
    setDataPaths({ ...k.p.paths, pcFolder })
    await chosen(k.p.db, pcFolder)
    put(`${FOLDER}/Tax/Return 2026.pdf`)
    k.ipc.signInAs('manager')
    return k
  }
  const columns = (k: Kit): unknown => k.p.db.prepare('SELECT client_folders, client_files, client_files_missing FROM backups').raw().get()

  it('holds the client folders’ files while they are switched on', async () => {
    const k = await kitWith(true)
    const { backup } = await k.ipc.ok('backup.create', undefined)
    expect(columns(k)).toEqual(['included', 1, 0])
    const path = join(backup.folder, backup.fileName)
    const { header, dataStart } = await readBackupHeader(path)
    expect((await readIndex(path, backupKeys(KEY), header, dataStart)).folders?.map((e) => e.rel)).toEqual([`${FOLDER}/Tax/Return 2026.pdf`])
  })

  it('says it hasn’t got them when this PC isn’t connected to their place', async () => {
    const k = await kitWith(true)
    setDataPaths(k.p.paths)
    await k.ipc.ok('backup.create', undefined)
    expect(columns(k)).toEqual(['unreachable', 0, 0])
  })

  it('is as it always was while they are switched off, even after a copy that had them on', async () => {
    await kitWith(true)
    const k = await kitWith(false)
    const { backup } = await k.ipc.ok('backup.create', undefined)
    expect(columns(k)).toEqual(['none', 0, 0])
    expect((await readBackupHeader(join(backup.folder, backup.fileName))).header.clientFolders).toBeUndefined()
  })
})
