/**
 * The client folders in a backup (block 11B; 08 §5.6): their files kept in
 * the backup folder once per content and listed inside the backup; the tidy
 * that must not remove them; and everything about them that mustn't stop the
 * practice's database from being backed up. Real files in scratch folders,
 * and a stand-in for the files domain, which says where the folders are.
 * Clients, names and content are made up.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import type * as FsPromises from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClientFolderFile, ClientFoldersSource, FileToPutBack, PutBackOutcome, ReadyClientFolders } from '@main/backup/client-folders'
import { checkFolderEntries, keepClientFolders, restoreClientFolders, ROOM_LEFT, setClientFoldersSource } from '@main/backup/client-folders'
import { checkWrittenBackup, makeBackup, type BackupMadeFile, type BackupProgress, type BackupSource } from '@main/backup/create'
import { backupKeys, blobName, decryptFile } from '@main/backup/crypto'
import { backupEnvironment, type BackupEnvironment } from '@main/backup/environment'
import { blobsNeeded, readBackupHeader, readIndex, sealIndex, writeBackupFile, type BackupIndex } from '@main/backup/file'
import type * as Keep from '@main/backup/keep'
import { readFingerprints } from '@main/backup/keep'
import { cleanUpStore } from '@main/backup/maintain'
import { stageRestore, testBackup } from '@main/backup/restore'
import { adoptStrayBackups, backupProblem, runAutomaticIfDue } from '@main/backup/service'
import { blobPath, blobsIn, filesUnder, namedFor, storeFolderIn } from '@main/backup/store'
import { keyFingerprint } from '@main/security/recovery-sheet'
import { actorFor } from '../../helpers/db'
import { cleanUp, KEY, kit, practice, scratch, type Kit, type Practice } from './helpers'

/** Set for the cases whose drive fills up: the backup folder's as a file is put there, or the client folders' as one is put back. */
const drive = vi.hoisted(() => ({ full: false, fullOnWrite: false }))
const noRoom = (): Promise<never> => Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' }))
vi.mock('node:fs/promises', async (actual) => {
  const real = await actual<typeof FsPromises>()
  const open = async (...given: Parameters<typeof real.open>): Promise<FsPromises.FileHandle> => {
    const handle = await real.open(...given)
    if (drive.fullOnWrite && given[1] === 'wx') handle.write = noRoom
    return handle
  }
  return { ...real, open }
})
vi.mock('@main/backup/keep', async (actual) => {
  const keep = await actual<typeof Keep>()
  return { ...keep, keepFile: (...given: Parameters<typeof keep.keepFile>) => (drive.full ? noRoom() : keep.keepFile(...given)) }
})

afterEach(() => {
  drive.full = false
  drive.fullOnWrite = false
  setClientFoldersSource(null)
  cleanUp()
})

const partner = actorFor('partner')
const keys = backupKeys(KEY)
const NOW = new Date('2026-12-27T09:00:00Z')

/** A file as the files domain lists it, its time not known. */
const fileAt = (rel: string, size: number): ClientFolderFile => ({ rel, onDisk: rel, size, modifiedAt: null })

/** A made-up place for client folders, and what the files domain would say of it. */
interface Place {
  root: string
  put(rel: string, content: string): string
  source(over?: Partial<ReadyClientFolders>): () => Promise<ReadyClientFolders>
}
function madePlace(files: Record<string, string> = {}): Place {
  const root = realpathSync.native(scratch('aeterna-place-'))
  const place: Place = {
    root,
    put(rel, content) {
      const path = join(root, ...rel.split('/'))
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content)
      return path
    },
    source:
      (over = {}) =>
      async () => ({
        state: 'ready',
        root,
        list: async () => ({ files: filesUnder(root).map((rel) => ({ ...fileAt(rel, statSync(join(root, rel)).size), modifiedAt: statSync(join(root, rel)).mtime.toISOString() })), unread: 0 }),
        reachable: async () => existsSync(root),
        puttingBack: () => async ({ rel }, write) => {
          const path = join(root, rel)
          if (existsSync(path)) return 'already'
          mkdirSync(dirname(path), { recursive: true })
          const outcome = await write(path)
          if (outcome !== 'written') rmSync(path, { force: true })
          return outcome === 'written' ? 'put' : outcome
        },
        ...over
      })
  }
  for (const [rel, content] of Object.entries(files)) place.put(rel, content)
  return place
}

const sourceOf = (p: Practice, clientFolders?: () => Promise<ClientFoldersSource>, at = NOW): BackupSource => ({
  db: p.db,
  dbPath: p.paths.database,
  docsDir: p.paths.documents,
  workDir: join(p.paths.root, 'backup-work'),
  databaseKey: p.key,
  appVersion: '1.0.0-test',
  fileName: namedFor('Alder & Birch LLP'),
  now: () => at,
  clientFolders
})
const backUp = (p: Practice, store: string, clientFolders?: () => Promise<ClientFoldersSource>, onProgress?: (s: BackupProgress) => void, at = NOW): Promise<BackupMadeFile> =>
  makeBackup(sourceOf(p, clientFolders, at), store, { kind: 'manual', actor: partner, note: null, onProgress })
const listOf = async (path: string): Promise<BackupIndex> => {
  const { header, dataStart } = await readBackupHeader(path)
  return readIndex(path, keys, header, dataStart)
}
const contentOf = async (store: string, blob: string): Promise<string> => {
  const pieces: Buffer[] = []
  await decryptFile(keys, 'document', blobPath(store, blob), (piece) => void pieces.push(Buffer.from(piece)))
  return Buffer.concat(pieces).toString('utf8')
}

const LETTER = 'CL0001 Made Up Trading Ltd/General/Letter.pdf'
const RETURN = 'CL0001 Made Up Trading Ltd/Tax/Return 2026.pdf'
const COPY = 'CL0002 Example Holdings Ltd/General/Letter.pdf'

describe('a backup’s list of client-folder files', () => {
  /** A backup file written with this list, and nothing else worth reading. */
  const written = async (index: unknown): Promise<string> => {
    const store = scratch()
    const database = join(store, 'made-up.db')
    writeFileSync(database, 'not a database, and never opened')
    const path = join(store, 'A backup.aeterna')
    const none = { counts: { clients: 0, users: 0 }, documents: { listed: 0, stored: 0, bytes: 0, missing: 0 } }
    const fields = { createdAt: NOW.toISOString(), appVersion: '1', migration: null, keyFingerprint: keyFingerprint(KEY), kind: 'manual' as const, ...none }
    await writeBackupFile(path, keys, fields, database, sealIndex(keys, index as BackupIndex))
    return path
  }

  it('is read back as it was written, and absent from a backup made without them', async () => {
    const folders = [{ rel: LETTER, size: 3, sha256: 'a'.repeat(64), blob: 'b'.repeat(64) }]
    expect(await listOf(await written({ version: 1, entries: [], folders }))).toEqual({ version: 1, entries: [], folders })
    expect((await listOf(await written({ version: 1, entries: [] }))).folders).toBeUndefined()
    await expect(written({ version: 1, entries: [], folders: 'none' }).then(listOf)).rejects.toThrow('The list of documents in this backup is damaged.')
  })

  it('counts among what the backup folder must hold, with the documents', () => {
    const entry = (rel: string, blob?: string) => ({ rel, ...(blob ? { blob } : { missing: 'unreadable' as const }) })
    expect(blobsNeeded({ version: 1, entries: [entry('a', 'A'), entry('b')], folders: [entry('c', 'C'), entry('d'), entry('e', 'A')] })).toEqual(['A', 'C', 'A'])
    expect(blobsNeeded({ version: 1, entries: [entry('a', 'A')] })).toEqual(['A'])
  })
})

describe('the client folders in a backup', () => {
  it('holds every file in them, encrypted, once per content, with its place in the backup’s list', async () => {
    const p = practice()
    p.addDocument('CL0001/engagement.pdf', 'a stored document')
    const place = madePlace({ [LETTER]: 'the letter', [RETURN]: 'the return', [COPY]: 'the letter' })
    const store = scratch()
    const made = await backUp(p, store, place.source())

    expect(made.header.clientFolders).toEqual({ state: 'included', listed: 3, stored: 3, bytes: 30, missing: 0 })
    // The documents are counted as they were, by themselves.
    expect(made.header.documents).toEqual({ listed: 1, stored: 1, bytes: 17, missing: 0 })
    expect(made.newDocuments).toBe(1)
    const index = await listOf(made.path)
    expect(index.entries.map((e) => e.rel)).toEqual(['CL0001/engagement.pdf'])
    expect(index.folders?.map((e) => e.rel)).toEqual([LETTER, RETURN, COPY])
    const [letter, taxReturn, copy] = index.folders!
    expect(await contentOf(store, letter.blob!)).toBe('the letter')
    expect(await contentOf(store, taxReturn.blob!)).toBe('the return')
    expect(copy.blob).toBe(letter.blob)
    expect(blobsIn(store)).toHaveLength(3)
    // Nothing in the backup folder says a name or a word of the content, and the header is covered by its MAC.
    for (const name of [...blobsIn(store).map((b) => blobPath(store, b)), made.path]) {
      const bytes = readFileSync(name)
      for (const words of ['the letter', 'the return', 'Made Up Trading']) expect(bytes.includes(words), name).toBe(false)
    }
    await expect(checkWrittenBackup(made.path, keys)).resolves.toMatchObject({ clientFolders: { stored: 3 } })
    // It is still a backup that restores and tests as before.
    expect(await testBackup(made.path, KEY, { workDir: join(p.paths.root, 'backup-work'), now: NOW })).toMatchObject({ ok: true, documents: { expected: 1 } })
    await expect(stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: partner, now: NOW })).resolves.toMatchObject({ documents: { unchanged: 1, toRestore: 0 } })
  })

  it('reads only what changed since the last one, and forgets a file that has gone', async () => {
    const p = practice()
    p.addDocument('CL0001/engagement.pdf', 'a stored document')
    const place = madePlace({ [LETTER]: 'the letter', [RETURN]: 'the return' })
    const store = scratch()
    const first = await backUp(p, store, place.source())
    const remembered = (): string[] => p.db.prepare("SELECT rel FROM backup_document_hashes WHERE rel LIKE 'folders:%' ORDER BY rel").pluck().all() as string[]
    expect(remembered()).toEqual([`folders:${LETTER}`, `folders:${RETURN}`])
    // A fingerprint that is remembered is believed while the size and the times are the same: a wrong one shows it wasn't read again.
    p.db.prepare("UPDATE backup_document_hashes SET sha256 = ? WHERE rel = ?").run((await listOf(first.path)).folders![0].sha256, `folders:${RETURN}`)
    renameSync(place.put(LETTER, 'the letter, changed'), join(place.root, 'CL0001 Made Up Trading Ltd', 'General', 'Letter signed.pdf'))
    const second = await backUp(p, store, place.source(), undefined, new Date('2026-12-28T09:00:00Z'))
    const [signed, taxReturn] = (await listOf(second.path)).folders!
    expect(await contentOf(store, signed.blob!)).toBe('the letter, changed')
    expect(await contentOf(store, taxReturn.blob!)).toBe('the letter')
    expect(remembered()).toEqual(['folders:CL0001 Made Up Trading Ltd/General/Letter signed.pdf', `folders:${RETURN}`])
    // The documents' own are left as they are.
    expect(p.db.prepare("SELECT rel FROM backup_document_hashes WHERE rel NOT LIKE 'folders:%'").pluck().all()).toEqual(['CL0001/engagement.pdf'])
    expect(blobsIn(store)).toHaveLength(4)
    // And one whose times changed is read again.
    utimesSync(join(place.root, RETURN), new Date('2026-12-01'), new Date('2026-12-01'))
    const third = await backUp(p, store, place.source(), undefined, new Date('2026-12-29T09:00:00Z'))
    expect(await contentOf(store, (await listOf(third.path)).folders![1].blob!)).toBe('the return')
    // Its size and each of its two times are compared by themselves.
    for (const [n, column] of ['size', 'mtime_ms', 'ctime_ms'].entries()) {
      p.db.prepare(`UPDATE backup_document_hashes SET ${column} = ${column} + 1, sha256 = ? WHERE rel = ?`).run(signed.sha256, `folders:${RETURN}`)
      const again = await backUp(p, store, place.source(), undefined, new Date(Date.UTC(2026, 11, 29, 10 + n)))
      expect((await listOf(again.path)).folders![1].blob, column).toBe((await listOf(third.path)).folders![1].blob)
    }
    // Nothing is forgotten by a backup that couldn't look at everything.
    await backUp(p, store, place.source({ list: async () => ({ files: [], unread: 1 }) }), undefined, new Date('2026-12-30T09:00:00Z'))
    expect(remembered()).toHaveLength(2)
  })

  it('are kept by the tidy while any backup lists them, and go once none does', async () => {
    const p = practice()
    const place = madePlace({ [LETTER]: 'the letter', [RETURN]: 'the return' })
    const store = scratch()
    const first = await backUp(p, store, place.source())
    rmSync(join(place.root, RETURN))
    const second = await backUp(p, store, place.source(), undefined, new Date('2026-12-28T09:00:00Z'))
    const later = Date.now() + 3 * 86_400_000
    expect(await cleanUpStore(store, keys, keyFingerprint(KEY), later)).toEqual({ removed: 0, kept: 2, skipped: null })
    rmSync(first.path)
    expect(await cleanUpStore(store, keys, keyFingerprint(KEY), later)).toEqual({ removed: 1, kept: 1, skipped: null })
    expect(await contentOf(store, (await listOf(second.path)).folders![0].blob!)).toBe('the letter')
  })

  it('leaves out a backup folder that lies among them, and nothing else of the kind', async () => {
    const p = practice()
    const place = madePlace({ [LETTER]: 'the letter' })
    const store = storeFolderIn(place.root, keyFingerprint(KEY))
    const inside = join('CL0002 Example Holdings Ltd', 'Copied here')
    place.put(`${inside}/AETERNA CRM backups 0123-ABCD/documents/3f/${'3f'.repeat(32)}`, 'another PC’s')
    const kept = ['AETERNA CRM backups', 'AETERNA CRM backups 0123-ABCD (2)', 'Old AETERNA CRM backups 0123-ABCD'].map((name) => `CL0002 Example Holdings Ltd/${name}/Note.txt`)
    for (const rel of [...kept, 'CL0002 Example Holdings Ltd/General/AETERNA CRM backups 0123-ABCD']) place.put(rel, rel)
    const all = [LETTER, ...kept, 'CL0002 Example Holdings Ltd/General/AETERNA CRM backups 0123-ABCD'].sort()
    await backUp(p, store, place.source())
    const second = await backUp(p, store, place.source(), undefined, new Date('2026-12-28T09:00:00Z'))
    expect((await listOf(second.path)).folders?.map((e) => e.rel).sort()).toEqual(all)
    expect(second.header.clientFolders).toMatchObject({ listed: 5, stored: 5, missing: 0 })
    expect(blobsIn(store)).toHaveLength(5)
  })

  it('lists a file that can’t be read as missing, with what couldn’t be looked at, and goes on', async () => {
    const p = practice()
    const place = madePlace({ [LETTER]: 'the letter', [RETURN]: 'the return' })
    const files = [
      fileAt(LETTER, 10),
      fileAt('CL0001 Made Up Trading Ltd/Gone.pdf', 5),
      fileAt('CL0001 Made Up Trading Ltd/Tax', 5),
      fileAt(RETURN, 10)
    ]
    const made = await backUp(p, scratch(), place.source({ list: async () => ({ files, unread: 2 }) }))
    expect(made.header.clientFolders).toEqual({ state: 'included', listed: 4, stored: 2, bytes: 20, missing: 4 })
    expect((await listOf(made.path)).folders?.map((e) => e.missing ?? 'there')).toEqual(['there', 'unreadable', 'unreadable', 'there'])
  })

  it('reads a file by the place its disk spells, and lists it by the other', async () => {
    const p = practice()
    const place = madePlace({ 'CL0001/Resume\u0301.pdf': 'made up' })
    const files = [{ ...fileAt('CL0001/Resum\u00e9.pdf', 7), onDisk: 'CL0001/Resume\u0301.pdf' }]
    const store = scratch()
    const [entry] = (await listOf((await backUp(p, store, place.source({ list: async () => ({ files, unread: 0 }) }))).path)).folders!
    expect(entry.rel).toBe('CL0001/Resum\u00e9.pdf')
    expect(await contentOf(store, entry.blob!)).toBe('made up')
  })
})

describe('the list of backups', () => {
  const COLUMNS = 'client_folders, client_files, client_files_bytes, client_files_missing'

  it('says of each what it holds of them', async () => {
    const p = practice()
    const place = madePlace({ [LETTER]: 'the letter', [RETURN]: 'the return' })
    const store = scratch()
    const list = async () => ({ files: [LETTER, RETURN, COPY].map((rel) => fileAt(rel, 10)), unread: 3 })
    const sources = [undefined, async () => ({ state: 'none' as const }), async () => ({ state: 'unreachable' as const }), place.source({ list })]
    for (const [day, source] of sources.entries()) await backUp(p, store, source, undefined, new Date(Date.UTC(2026, 11, 20 + day, 9)))
    expect(p.db.prepare(`SELECT ${COLUMNS} FROM backups ORDER BY id`).raw().all()).toEqual([
      ['none', 0, 0, 0],
      ['none', 0, 0, 0],
      ['unreachable', 0, 0, 0],
      ['included', 2, 20, 4]
    ])
  })
})

describe('the backups the app makes', () => {
  const DAY = 86_400_000
  const environment = (k: Kit): BackupEnvironment => {
    const found = backupEnvironment(k.p.db)
    if (!found.ok) throw new Error(found.reason)
    return found.env
  }
  const heldOf = (k: Kit): unknown[] => k.p.db.prepare('SELECT kind, client_folders, client_files FROM backups ORDER BY id').raw().all()

  it('ask where the client folders are as each is made, by hand or by itself', async () => {
    const k = kit()
    const place = madePlace({ [LETTER]: 'the letter' })
    const asked: unknown[] = []
    setClientFoldersSource(async (db) => {
      asked.push(db)
      return place.source()()
    })
    k.ipc.signInAs('manager')
    await k.ipc.ok('backup.create', undefined)
    place.put(RETURN, 'the return')
    expect(await runAutomaticIfDue(k.p.db, environment(k), () => new Date(k.clock.now.getTime() + DAY), () => undefined)).toMatchObject({ ran: true })
    expect(heldOf(k)).toEqual([
      ['manual', 'included', 1],
      ['automatic', 'included', 2]
    ])
    expect(asked).toEqual([k.p.db, k.p.db])
  })

  it('are made whatever goes wrong in finding them, and say they are without them', async () => {
    const k = kit()
    k.ipc.signInAs('manager')
    setClientFoldersSource(() => Promise.reject(new Error('made up')))
    await k.ipc.ok('backup.create', undefined)
    setClientFoldersSource(null)
    await k.ipc.ok('backup.create', undefined)
    expect(heldOf(k)).toEqual([
      ['manual', 'unreachable', 0],
      ['manual', 'none', 0]
    ])
  })

  it('tell a manager when the last one hasn’t got them, after anything worse, and nobody while they are switched off', async () => {
    const k = kit()
    const env = environment(k)
    const place = madePlace({ [LETTER]: 'the letter' })
    let state: 'unreachable' | 'none' | null = 'unreachable'
    setClientFoldersSource(async () => (state ? { state } : place.source()()))
    const problem = async (): Promise<string | null> => (await k.ipc.ok('system.databaseStatus', undefined)).backup?.problem ?? null
    k.ipc.signInAs('manager')
    await k.ipc.ok('backup.create', undefined)
    expect(await problem()).toBe('The last backup doesn’t hold the client folders: their place couldn’t be reached.')
    expect(backupProblem(k.p.db, env, new Date(k.clock.now.getTime() + 4 * DAY))).toBe('The last backup was made 4 days ago.')
    k.ipc.signInAs('staff')
    expect(await problem()).toBeNull()
    k.ipc.signInAs('manager')
    // One with no place chosen, and one that has them, are both as they should be.
    for (const next of ['none', null] as const) {
      state = next
      k.clock.now = new Date(k.clock.now.getTime() + 60_000)
      await k.ipc.ok('backup.create', undefined)
      expect(await problem(), String(next)).toBeNull()
    }
    k.p.db.prepare("UPDATE backups SET client_folders = 'no_room'").run()
    expect(await problem()).toBe('The last backup doesn’t hold the client folders: there isn’t room for them on the backup folder’s drive.')
    setClientFoldersSource(null)
    expect(await problem()).toBeNull()
  })

  it('are listed again as they were when found in the folder', async () => {
    const k = kit()
    const place = madePlace({ [LETTER]: 'the letter' })
    setClientFoldersSource(place.source({ list: async () => ({ files: [fileAt(LETTER, 10)], unread: 2 }) }))
    k.ipc.signInAs('manager')
    await k.ipc.ok('backup.create', undefined)
    const row = (): unknown => k.p.db.prepare('SELECT client_folders, client_files, client_files_bytes, client_files_missing, documents, created_at FROM backups').get()
    const before = row()
    expect(before).toMatchObject({ client_folders: 'included', client_files: 1, client_files_bytes: 10, client_files_missing: 2 })
    k.p.db.prepare('DELETE FROM backups').run()
    expect(await adoptStrayBackups(k.p.db, environment(k), k.clock.now)).toBe(1)
    expect(row()).toEqual(before)
  })
})

describe('a backup that can’t have the client folders', () => {
  const heldBy = async (clientFolders: (() => Promise<ClientFoldersSource>) | undefined, store = scratch()): Promise<{ header: unknown; list: unknown; audited: unknown }> => {
    const p = practice()
    const made = await backUp(p, store, clientFolders)
    const audited = JSON.parse(p.db.prepare("SELECT after_json FROM audit_log WHERE action = 'backup.create'").pluck().get() as string) as Record<string, unknown>
    return { header: made.header.clientFolders, list: (await listOf(made.path)).folders, audited: audited.client_folders }
  }
  const nothing = { listed: 0, stored: 0, bytes: 0, missing: 0 }

  it('is as it always was while they are switched off, and says so when there are none or they can’t be reached', async () => {
    expect(await heldBy(undefined)).toEqual({ header: undefined, list: undefined, audited: undefined })
    expect(await heldBy(async () => ({ state: 'none' }))).toEqual({ header: { state: 'none', ...nothing }, list: undefined, audited: 'none chosen' })
    expect(await heldBy(async () => ({ state: 'unreachable' }))).toEqual({ header: { state: 'unreachable', ...nothing }, list: undefined, audited: 'not reached, so not in the backup' })
    expect(await heldBy(madePlace({ [LETTER]: 'x' }).source({ list: async () => null }))).toMatchObject({ header: { state: 'unreachable', ...nothing }, list: undefined })
    expect(await heldBy(madePlace().source())).toEqual({ header: { state: 'included', ...nothing }, list: [], audited: 'in the backup' })
  })

  it('is made without them when their place goes while they are read', async () => {
    const place = madePlace({ [LETTER]: 'the letter', [RETURN]: 'the return' })
    const list = async () => {
      const files = [LETTER, RETURN].map((rel) => fileAt(rel, 10))
      rmSync(place.root, { recursive: true })
      return { files, unread: 0 }
    }
    expect(await heldBy(place.source({ list }))).toMatchObject({ header: { state: 'unreachable', ...nothing }, list: undefined })
  })

  it('leaves them out when the drive hasn’t room for what is new in them, and counts only what is new', async () => {
    const p = practice()
    const place = madePlace({ [LETTER]: 'the letter', [RETURN]: 'the return' })
    const store = scratch()
    const source = await place.source()()
    const keep = (room: number | null) => keepClientFolders(keys, store, source, readFingerprints(p.db), { room: async () => room })
    expect((await keep(ROOM_LEFT + 19)).held).toEqual({ state: 'no_room', ...nothing })
    expect(blobsIn(store)).toEqual([])
    expect((await keep(ROOM_LEFT + 20)).held).toMatchObject({ state: 'included', stored: 2 })
    // A drive that doesn't say its room is tried.
    expect((await keep(null)).held).toMatchObject({ state: 'included' })
    // Once they are in the backup folder and remembered, no room is needed for them, or asked about.
    await backUp(p, store, place.source())
    expect((await keep(0)).held).toMatchObject({ state: 'included', stored: 2 })
    // Another backup folder holds none of them yet; and one that has changed is new.
    expect((await keepClientFolders(keys, scratch(), source, readFingerprints(p.db), { room: async () => ROOM_LEFT + 19 })).held.state).toBe('no_room')
    place.put(RETURN, 'the return, changed')
    expect((await keepClientFolders(keys, store, await place.source()(), readFingerprints(p.db), { room: async () => ROOM_LEFT + 18 })).held.state).toBe('no_room')
    place.put(RETURN, 'the return')
    await backUp(p, store, place.source(), undefined, new Date('2026-12-28T09:00:00Z'))
    place.put(COPY, 'one more')
    const more = await place.source()()
    expect((await keepClientFolders(keys, store, more, readFingerprints(p.db), { room: async () => ROOM_LEFT + 7 })).held.state).toBe('no_room')
  })

  it('gives up on a file that never answers, and is made without them', async () => {
    const place = madePlace({ [LETTER]: 'the letter' })
    const p = practice()
    const big = place.put(RETURN, 'x'.repeat(4 * 1024 * 1024))
    expect(existsSync(big)).toBe(true)
    // A limit of nothing at all stands in for a server that has stopped answering.
    const files = [fileAt(RETURN, -60 * 1024 * 1024)]
    const kept = await keepClientFolders(keys, scratch(), await place.source({ list: async () => ({ files, unread: 0 }) })(), readFingerprints(p.db), { fileLimitMs: 0 })
    expect(kept.held.state).toBe('unreachable')
    // The longer a file, the longer it may take.
    const long = [{ ...files[0], size: 1024 ** 3 }]
    const waited = await keepClientFolders(keys, scratch(), await place.source({ list: async () => ({ files: long, unread: 0 }) })(), readFingerprints(p.db), { fileLimitMs: 0, room: async () => null })
    expect(waited.held).toMatchObject({ state: 'included', stored: 1 })
  })

  it('is made without them when the drive fills up as they are put there', async () => {
    const source = await madePlace({ [LETTER]: 'the letter' }).source()()
    const p = practice()
    drive.full = true
    expect((await keepClientFolders(keys, scratch(), source, readFingerprints(p.db))).held).toEqual({ state: 'no_room', ...nothing })
  })

  it('stops, as for a document, when the backup folder can’t take a file', async () => {
    const p = practice()
    const store = scratch()
    // Something else has the place the file would go.
    const name = blobName(keys, createHash('sha256').update('x').digest('hex'))
    mkdirSync(join(store, 'documents'), { recursive: true })
    writeFileSync(join(store, 'documents', name.slice(0, 2)), 'in the way')
    await expect(backUp(p, store, madePlace({ [LETTER]: 'x' }).source())).rejects.toThrow('No backup was made')
    expect(readdirSync(store).filter((f) => f.endsWith('.aeterna') || f.endsWith('.partial'))).toEqual([])
  })

  it('says where it has got to, by itself, after the documents', async () => {
    const p = practice()
    p.addDocument('CL0001/engagement.pdf', 'a stored document')
    const said: string[] = []
    await backUp(p, scratch(), madePlace({ [LETTER]: 'a', [RETURN]: 'b' }).source(), (s) => void said.push(`${s.stage} ${s.done}/${s.total}`))
    expect(said).toEqual(['database 0/1', 'database 1/1', 'documents 0/1', 'documents 1/1', 'clientFolders 0/2', 'clientFolders 1/2', 'clientFolders 2/2', 'writing 0/1', 'checking 0/1'])
    expect(readdirSync(p.paths.root)).not.toContain('client-folders')
  })
})

describe('a backup’s client-folder files, tested and put back', () => {
  /** A backup of these files, its list, and the place they came from, emptied. */
  async function lost(files: Record<string, string>): Promise<{ p: Practice; store: string; made: BackupMadeFile; index: BackupIndex; place: Place }> {
    const p = practice()
    const place = madePlace(files)
    const store = scratch()
    const made = await backUp(p, store, place.source())
    for (const name of readdirSync(place.root)) rmSync(join(place.root, name), { recursive: true })
    return { p, store, made, index: await listOf(made.path), place }
  }
  const readyAt = (place: Place, over?: Partial<ReadyClientFolders>): Promise<ReadyClientFolders> => place.source(over)()
  const none = { expected: 0, putBack: 0, numbered: 0, alreadyThere: 0, notInFolder: 0, damaged: 0, refused: 0, stopped: null }

  it('are read back by the test of a backup, which says what is missing or damaged', async () => {
    const { p, store, made, index } = await lost({ [LETTER]: 'the letter', [RETURN]: 'the return', [COPY]: 'the letter' })
    const said: string[] = []
    const test = (path = made.path) => testBackup(path, KEY, { workDir: join(p.paths.root, 'backup-work'), now: NOW, onProgress: (s) => void said.push(`${s.stage} ${s.done}/${s.total}`) })
    const good = await test()
    expect(good).toMatchObject({ ok: true, problems: [], documents: { expected: 0 }, clientFiles: { expected: 3, checked: 3, notInFolder: 0, damaged: 0 } })
    expect(good.summary).toMatch(/ all 0 stored documents were read back and match\. So do all 3 client-folder files\.$/)
    expect(said.slice(-4)).toEqual(['clientFolders 0/3', 'clientFolders 1/3', 'clientFolders 2/3', 'clientFolders 3/3'])
    writeFileSync(blobPath(store, index.folders![1].blob!), 'not what was kept')
    expect(await test()).toMatchObject({ ok: false, problems: ['1 client-folder file is damaged.'], clientFiles: { checked: 2, damaged: 1 } })
    rmSync(blobPath(store, index.folders![0].blob!))
    const bad = await test()
    expect(bad.problems).toEqual(['2 client-folder files are missing from the documents folder beside the backup.', '1 client-folder file is damaged.'])
    expect(bad.summary).toBe(`The database restores (2 clients), but: ${bad.problems.join(' ')}`)
    // A backup that holds none says nothing of them.
    said.length = 0
    const without = await test((await backUp(p, store, undefined, undefined, new Date('2026-12-28T09:00:00Z'))).path)
    expect(without.summary).toMatch(/ all 0 stored documents were read back and match\.$/)
    expect(said.at(-1)).toBe('documents 0/0')
    expect((await test((await backUp(p, store, madePlace({ [LETTER]: 'x' }).source(), undefined, new Date('2026-12-29T09:00:00Z'))).path)).summary).toMatch(/ So does the 1 client-folder file\.$/)
  })

  it('takes one that decrypts to something else for damaged, and reads a shared content once', async () => {
    const { store, index } = await lost({ [LETTER]: 'the letter', [RETURN]: 'the return', [COPY]: 'the letter' })
    const [letter, taxReturn, copy] = index.folders!
    writeFileSync(blobPath(store, taxReturn.blob!), readFileSync(blobPath(store, letter.blob!)))
    expect(await checkFolderEntries(keys, store, [letter, taxReturn, copy, { rel: 'never read', missing: 'unreadable' }])).toEqual({ expected: 3, checked: 2, notInFolder: 0, damaged: 1 })
    expect(await checkFolderEntries(keys, store, undefined)).toEqual({ expected: 0, checked: 0, notInFolder: 0, damaged: 0 })
  })

  it('are put back with their content, each named by its place, its size and its date', async () => {
    const { store, index, place } = await lost({ [LETTER]: 'the letter', [RETURN]: 'the return' })
    const asked: FileToPutBack[] = []
    const real = (await readyAt(place)).puttingBack()
    const said: string[] = []
    const source = await readyAt(place, { puttingBack: () => (file, write) => (asked.push(file), real(file, write)) })
    expect(await restoreClientFolders(keys, store, [...index.folders!, { rel: 'never read', missing: 'unreadable' }], source, (n, of) => void said.push(`${n}/${of}`))).toEqual({ ...none, expected: 2, putBack: 2 })
    expect([LETTER, RETURN].map((rel) => readFileSync(join(place.root, rel), 'utf8'))).toEqual(['the letter', 'the return'])
    const [first] = index.folders!
    expect(first.modified).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/)
    expect(asked[0]).toEqual({ rel: LETTER, size: 10, sha256: createHash('sha256').update('the letter').digest('hex'), modifiedAt: first.modified })
    expect(said).toEqual(['0/2', '1/2', '2/2'])
    // Again: they are all there.
    expect(await restoreClientFolders(keys, store, index.folders, await readyAt(place))).toEqual({ ...none, expected: 2, alreadyThere: 2 })
    expect(await restoreClientFolders(keys, store, undefined, await readyAt(place))).toEqual(none)
    // One listed with no date is put back with none.
    const { modified, ...undated } = first
    expect(modified).toBeDefined()
    asked.length = 0
    await restoreClientFolders(keys, store, [undated], source)
    expect(asked[0].modifiedAt).toBeNull()
  })

  it('count what the backup folder can’t give, and write nothing of it', async () => {
    const { store, index, place } = await lost({ [LETTER]: 'the letter', [RETURN]: 'the return', [COPY]: 'one more' })
    rmSync(blobPath(store, index.folders![0].blob!))
    writeFileSync(blobPath(store, index.folders![1].blob!), readFileSync(blobPath(store, index.folders![2].blob!)))
    expect(await restoreClientFolders(keys, store, index.folders, await readyAt(place))).toEqual({ ...none, expected: 3, putBack: 1, notInFolder: 1, damaged: 1 })
    expect(filesUnder(place.root)).toEqual([COPY])
  })

  it('count each thing that can become of a file, and one the disk refuses, and carry on', async () => {
    const files = Object.fromEntries(Array.from({ length: 8 }, (_unused, n) => [`CL0001/${n}.txt`, String(n)]))
    const { store, index, place } = await lost(files)
    const outcomes: Array<PutBackOutcome | Error> = ['put', 'numbered', 'already', 'left_out', 'left_out', 'refused', Object.assign(new Error('made up'), { code: 'EACCES' }), 'put']
    const puttingBack = () => async () => {
      const next = outcomes.shift()!
      if (next instanceof Error) throw next
      return next
    }
    expect(await restoreClientFolders(keys, store, index.folders, await readyAt(place, { puttingBack }))).toEqual({ ...none, expected: 8, putBack: 3, numbered: 1, alreadyThere: 1, leftOut: 2, refused: 2 })
  })

  it.each([
    ['ENOSPC', true, 'full'],
    ['EDQUOT', true, 'full'],
    ['EIO', false, 'gone']
  ])('stop, and say why, at %s', async (code, still, stopped) => {
    const { store, index, place } = await lost({ [LETTER]: 'a', [RETURN]: 'b', [COPY]: 'c' })
    let tried = 0
    const puttingBack = () => async () => {
      if (++tried === 2) throw Object.assign(new Error('made up'), { code })
      return 'put' as const
    }
    expect(await restoreClientFolders(keys, store, index.folders, await readyAt(place, { puttingBack, reachable: async () => still }))).toEqual({ ...none, expected: 3, putBack: 1, stopped })
    expect(tried).toBe(2)
  })

  it('tell a drive that fills up as a file is written from a file that is damaged', async () => {
    const { store, index, place } = await lost({ [LETTER]: 'the letter', [RETURN]: 'the return' })
    drive.fullOnWrite = true
    expect(await restoreClientFolders(keys, store, index.folders, await readyAt(place))).toEqual({ ...none, expected: 2, stopped: 'full' })
  })
})
