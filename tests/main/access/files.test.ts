/**
 * Client scoping for the files domain's channels (GAP-SC-09; block 11B):
 * each client-scoped channel of src/shared/contracts/files.ts, called as a
 * member of staff the client isn't assigned to, as the one it is, as a
 * manager and as a partner (proveClientScoping(), tests/helpers/access.ts).
 * The domain's channels are served only with the `clientFolders` switch on,
 * so every check here turns it on for itself.
 *
 * `fileTags.list` (P11.31) gives the practice's own list of tags, which is
 * the same for everyone, with how many files carry each tag. Those counts
 * are figures drawn from clients' files, so the channel is client-scoped:
 * each person's counts are of the files of the clients they may see. The
 * client under test has two files tagged VAT; the outsider's own client has
 * one tagged Email, so the outsider's answer has something of their own in
 * it and nothing of the client's.
 *
 * `files.list` (P11.34) names a client, and gives the client's files to
 * those who may see the client and to nobody else. `files.add` (P11.36)
 * names a client too, and copies the files chosen in the file dialog's
 * stand-in into that client's folder; `files.paste` (P11.60a) copies what
 * the clipboard's stand-in holds, a picture, and `files.addDropped`
 * (P11.61) the file named. `files.open` and `files.show`
 * (P11.38) name a file by its record, and `files.openFolder` names a
 * client; what opens a file is a stand-in. `files.makeFolder` (P11.38a)
 * names a client, and makes its folder in the scratch place. `files.update`
 * and `files.move` (P11.41) name files by their records; a move may name
 * another client, whom the person must be let see as well. `files.tag`
 * (P11.42) names files by their records and tags by theirs, and needs no
 * file on a disk. `files.search` (P11.58) names no client: it answers the
 * files of the clients a person may see, with how many there are, so it is
 * proved by what its answer shows. `files.forget` (P11.43a) names a missing file's record,
 * and is a partner's alone. `files.seal` (P11.46) names files by their
 * records and moves each into the encrypted store; `files.unseal` names
 * sealed ones, puts each back in the folder, and is for managers and
 * partners. Both run on the app's own encryption, with the test's key.
 *
 * The tags' records are written as the scan and setTags() write them, and
 * need no file on a disk. The channels that name a client's files work on a
 * practice whose place is a scratch folder, chosen and connected on this PC
 * (readyPlace()), with the client's folder and its files on the disk and in
 * the index as a scan leaves them (diskFile()). Made-up data only.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FileTag } from '@shared/contracts/files'
import { dataPaths, dataPathsFor, setDataPaths } from '@main/app/paths'
import type { Db } from '@main/db/connection'
import { setFilingClipboard } from '@main/files/clipboard'
import { newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { sealFiles } from '@main/files/seal'
import { setFilesSwitches } from '@main/files/switch'
import { setTags } from '@main/files/tags'
import { createSession } from '@main/auth/service'
import { bindSession, clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { setDocumentsKey } from '@main/records/comms/documents'
import { setCommsPlatform } from '@main/records/comms/platform'
import { proveClientScoping, scopeKit, type ScopeKit } from '../../helpers/access'
import { TEST_DB_KEY, actorFor } from '../../helpers/db'
import { createTestIpc, registerAllForTest } from '../../helpers/ipc'
import { fakePlatform } from '../comms/helpers'

let scratch = ''
let pcFolder = ''
let places = 0

beforeEach(() => {
  setFilesSwitches({ clientFolders: true })
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-files-access-')))
  pcFolder = join(scratch, 'this-pc')
  const dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  for (const dir of [pcFolder, dataRoot]) mkdirSync(dir, { recursive: true })
  setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
})

afterEach(() => {
  setFilesSwitches(null)
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  clearClientChangeListeners()
  clearClientDeleteChecks()
  setCommsPlatform(null)
  setFilingClipboard(null)
  setDocumentsKey(undefined)
  rmSync(scratch, { recursive: true, force: true })
})

/** A place for the practice's client folders in a scratch folder, chosen and connected on this PC. Each practice gets its own. */
async function readyPlace(kit: ScopeKit): Promise<string> {
  const place = join(scratch, `Client folders ${++places}`)
  mkdirSync(place)
  const id = newLocationId()
  recordPracticeLocation(kit.db, id, null, kit.now())
  await writeMarker(place, id)
  writePcPath(pcFolder, id, place, kit.now())
  return place
}

/** The name a client's folder has in the place. */
const folderNameOf = (db: Db, clientId: number): string => {
  const client = db.prepare('SELECT code, name FROM clients WHERE id = ?').get(clientId) as { code: string; name: string }
  return `${client.code} ${client.name}`
}

/** A file in a client's folder, on the disk and in the index as a scan leaves it; the folder is made, and recorded as made, the first time. */
function diskFile(kit: ScopeKit, place: string, clientId: number, relPath: string, content = 'made-up content'): number {
  const folderName = folderNameOf(kit.db, clientId)
  const made = kit.now().toISOString()
  kit.db.prepare("INSERT OR IGNORE INTO file_folders (kind, client_id, folder_name, made_at, seen_at) VALUES ('client', ?, ?, ?, ?)").run(clientId, folderName, made, made)
  const folder = kit.db.prepare('SELECT id FROM file_folders WHERE client_id = ?').pluck().get(clientId) as number
  const onDisk = join(place, folderName, ...relPath.split('/'))
  mkdirSync(dirname(onDisk), { recursive: true })
  writeFileSync(onDisk, content)
  const fileName = relPath.slice(relPath.lastIndexOf('/') + 1)
  return Number(kit.db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, ?, ?, ?)').run(folder, relPath, fileName, Buffer.byteLength(content)).lastInsertRowid)
}

/** A file of the client's that a partner has sealed: it is in the encrypted store, and no longer in the folder. */
async function sealedFile(kit: ScopeKit, relPath: string): Promise<number> {
  const place = await readyPlace(kit)
  const id = diskFile(kit, place, kit.clientId, relPath)
  setDocumentsKey(TEST_DB_KEY)
  const documents = () => ({ documentsRoot: dataPaths().documents, dataRoot: dataPaths().root, platform: fakePlatform() })
  const answer = await sealFiles(kit.db, actorFor('partner'), { ids: [id] }, { place: async () => ({ root: place }), documents }, kit.now())
  if (answer.sealed.length !== 1) throw new Error(`The file was not sealed: ${answer.notSealed[0]?.reason}`)
  return id
}

/** A made-up file outside the place, which the file dialog's stand-in will say the person chose. */
function chooses(name: string): void {
  const inbox = join(scratch, 'inbox')
  mkdirSync(inbox, { recursive: true })
  writeFileSync(join(inbox, name), 'made-up content of a chosen file')
  fakePlatform().chosen = [join(inbox, name)]
}

/** A file's record in the client's folder, as a scan leaves it; the folder's record is made the first time. */
function fileOf(db: Db, clientId: number, name: string): number {
  db.prepare("INSERT OR IGNORE INTO file_folders (kind, client_id, folder_name) VALUES ('client', ?, ?)").run(clientId, folderNameOf(db, clientId))
  const folder = db.prepare('SELECT id FROM file_folders WHERE client_id = ?').pluck().get(clientId) as number
  return Number(db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, ?, ?, 1024)').run(folder, name, name).lastInsertRowid)
}

/** The tag at a path of the list: tagAt(tags, 'Category', 'VAT'). */
function tagAt(tags: readonly FileTag[], ...path: string[]): FileTag {
  let level = tags
  let found: FileTag | undefined
  for (const name of path) {
    found = level.find((tag) => tag.name === name)
    if (!found) throw new Error(`The list has no tag ${path.join(' / ')}.`)
    level = found.children
  }
  return found as FileTag
}

/** A ready-made tag's id, by its name. */
const tagId = (db: Db, name: string): number => Number(db.prepare('SELECT id FROM file_tags WHERE name = ?').pluck().get(name))

/** Two of the client's files tagged VAT, and one of the outsider's own client's tagged Email. */
function tagSomeFiles(kit: ScopeKit): void {
  const partner = actorFor('partner')
  setTags(kit.db, partner, [fileOf(kit.db, kit.clientId, 'VAT return Q3.pdf'), fileOf(kit.db, kit.clientId, 'VAT return Q4.pdf')], [tagId(kit.db, 'VAT')], [], kit.now())
  setTags(kit.db, partner, [fileOf(kit.db, kit.outsiderClientId, 'Engagement letter.pdf')], [tagId(kit.db, 'Email')], [], kit.now())
}

proveClientScoping({
  'fileTags.list': {
    arrange: (kit) => {
      tagSomeFiles(kit)
      return undefined
    },
    shows: (tags) => tagAt(tags, 'Category', 'VAT').files > 0
  },
  'files.list': {
    arrange: async (kit) => {
      diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf')
      return { clientId: kit.clientId }
    },
    shows: 'refused'
  },
  'files.search': {
    arrange: (kit) => {
      fileOf(kit.db, kit.clientId, 'Accounts 2026.pdf')
      fileOf(kit.db, kit.outsiderClientId, 'Engagement letter.pdf')
      return {}
    },
    shows: (page, kit) => page.rows.some((row) => row.client.id === kit.clientId)
  },
  'files.add': {
    arrange: async (kit) => {
      diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf')
      chooses('Engagement letter.pdf')
      return { clientId: kit.clientId }
    },
    shows: 'refused'
  },
  'files.paste': {
    arrange: async (kit) => {
      diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf')
      setFilingClipboard({ buffer: async () => Buffer.alloc(0), png: async () => Buffer.from('a made-up picture'), realPath: async (path) => path })
      return { clientId: kit.clientId }
    },
    shows: 'refused'
  },
  'files.addDropped': {
    arrange: async (kit) => {
      diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf')
      chooses('Engagement letter.pdf')
      return { clientId: kit.clientId, paths: [join(scratch, 'inbox', 'Engagement letter.pdf')] }
    },
    shows: 'refused'
  },
  'files.open': {
    arrange: async (kit) => {
      fakePlatform()
      return { id: diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf') }
    },
    shows: 'refused'
  },
  'files.show': {
    arrange: async (kit) => {
      fakePlatform()
      return { id: diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf') }
    },
    shows: 'refused'
  },
  'files.openFolder': {
    arrange: async (kit) => {
      fakePlatform()
      diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf')
      return { clientId: kit.clientId, subFolder: 'Accounts' }
    },
    shows: 'refused'
  },
  // The client has no folder yet: the call makes its record and the folder.
  'files.makeFolder': {
    arrange: async (kit) => {
      await readyPlace(kit)
      return { clientId: kit.clientId }
    },
    shows: 'refused'
  },
  'files.update': {
    arrange: async (kit) => ({ id: diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf'), values: { fileName: 'Accounts for 2026', note: 'Signed' } }),
    shows: 'refused'
  },
  'files.move': {
    arrange: async (kit) => ({ ids: [diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf')], subFolder: 'General' }),
    shows: 'refused'
  },
  'files.tag': {
    arrange: (kit) => ({ ids: [fileOf(kit.db, kit.clientId, 'VAT return Q3.pdf')], add: [tagId(kit.db, 'VAT')], taxYears: ['2026-27'] }),
    shows: 'refused'
  },
  // Partners only, as deleting a stored document is: a member of staff and a manager are refused whoever's client it is.
  'files.forget': {
    arrange: (kit) => {
      const id = fileOf(kit.db, kit.clientId, 'Lost accounts.pdf')
      kit.db.prepare("UPDATE client_files SET state = 'missing', missing_since = ? WHERE id = ?").run(kit.now().toISOString(), id)
      return { id }
    },
    shows: 'refused',
    minRole: 'partner'
  },
  'files.seal': {
    arrange: async (kit) => {
      setDocumentsKey(TEST_DB_KEY)
      return { ids: [diskFile(kit, await readyPlace(kit), kit.clientId, 'Accounts/Accounts 2026.pdf')], category: 'accounts' }
    },
    shows: 'refused'
  },
  // Managers and partners only: a member of staff is refused whoever's client it is.
  'files.unseal': {
    arrange: async (kit) => ({ ids: [await sealedFile(kit, 'Accounts/Accounts 2026.pdf')], subFolder: 'Accounts' }),
    shows: 'refused',
    minRole: 'manager'
  }
})

describe('the tag list', () => {
  it('is the same list for everyone, each with the counts of their own clients’ files', async () => {
    registerAllForTest()
    const kit = scopeKit()
    tagSomeFiles(kit)

    const counts = async (who: Parameters<ScopeKit['signInAs']>[0]): Promise<[number, number]> => {
      kit.signInAs(who)
      const tags = await kit.ipc.ok('fileTags.list', undefined)
      return [tagAt(tags, 'Category', 'VAT').files, tagAt(tags, 'Source', 'Email').files]
    }
    // [the client's VAT files, the outsider's client's Email file]
    expect(await counts('outsider')).toEqual([0, 1])
    expect(await counts('staff')).toEqual([2, 0])
    expect(await counts('manager')).toEqual([2, 1])
    expect(await counts('partner')).toEqual([2, 1])

    const shape = (tags: readonly FileTag[]): unknown => tags.map((tag) => [tag.id, tag.name, tag.colour, tag.kind, tag.parentId, tag.heading, shape(tag.children)])
    kit.signInAs('outsider')
    const theirs = await kit.ipc.ok('fileTags.list', undefined)
    kit.signInAs('partner')
    expect(shape(theirs)).toEqual(shape(await kit.ipc.ok('fileTags.list', undefined)))
  })
})

describe('the search across clients', () => {
  it('lists and counts the files of the clients a person may see, and no others', async () => {
    registerAllForTest()
    const kit = scopeKit()
    fileOf(kit.db, kit.clientId, 'Accounts 2026.pdf')
    fileOf(kit.db, kit.clientId, 'VAT return Q3.pdf')
    fileOf(kit.db, kit.outsiderClientId, 'Engagement letter.pdf')

    const found = async (who: Parameters<ScopeKit['signInAs']>[0], req: Parameters<typeof kit.ipc.ok<'files.search'>>[1] = {}): Promise<[string[], number]> => {
      kit.signInAs(who)
      const page = await kit.ipc.ok('files.search', req)
      return [page.rows.map((row) => `${row.fileName} (${row.client.id})`), page.total]
    }
    const ours = [`Accounts 2026.pdf (${kit.clientId})`, `VAT return Q3.pdf (${kit.clientId})`]
    const theirs = `Engagement letter.pdf (${kit.outsiderClientId})`
    expect(await found('outsider')).toEqual([[theirs], 1])
    expect(await found('staff')).toEqual([ours, 2])
    expect(await found('manager')).toEqual([[ours[0], theirs, ours[1]], 3])
    expect(await found('partner')).toEqual([[ours[0], theirs, ours[1]], 3])
    // Asking for the client's files by what they are called finds the outsider nothing, and counts nothing.
    expect(await found('outsider', { text: 'accounts' })).toEqual([[], 0])
    expect(await found('staff', { text: 'accounts' })).toEqual([[ours[0]], 1])
    // Nothing sent is a search for everything.
    expect(await found('staff', undefined)).toEqual([ours, 2])
    // A client that is named is one the person must be let see.
    kit.signInAs('outsider')
    const refused = await kit.ipc.call('files.search', { clientId: kit.clientId })
    expect(refused.ok ? 'served' : refused.error.code).toBe('forbidden')
    expect((await kit.ipc.ok('files.search', { clientId: kit.outsiderClientId })).total).toBe(1)
  })

  it('finds a stored document that no list has read yet, as a sealed file of its client’s', async () => {
    registerAllForTest()
    const kit = scopeKit()
    kit.db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (?, 'Passport.pdf', 'made-up/Passport.pdf', 'identity', 16, ?)").run(kit.clientId, actorFor('partner').id)
    expect(kit.db.prepare('SELECT count(*) FROM client_files').pluck().get()).toBe(0)
    kit.signInAs('staff')
    const page = await kit.ipc.ok('files.search', { states: ['sealed'] })
    expect(page.rows.map((row) => [row.fileName, row.state, row.client.id, row.subFolder])).toEqual([['Passport.pdf', 'sealed', kit.clientId, null]])
    // The record is made once: a second search writes nothing.
    await kit.ipc.ok('files.search', {})
    expect(kit.db.prepare('SELECT count(*) FROM client_files').pluck().get()).toBe(1)
    // The outsider's search gives the document its record all the same, and shows them nothing of it.
    kit.signInAs('outsider')
    expect((await kit.ipc.ok('files.search', {})).total).toBe(0)
  })

  it('still searches while the app is read-only: it is a read', async () => {
    const kit = scopeKit()
    fileOf(kit.db, kit.clientId, 'Accounts 2026.pdf')
    const readOnly = createTestIpc(kit.db, { now: kit.now, readOnly: true })
    bindSession(readOnly.senderId, createSession(kit.db, actorFor('staff').id, kit.now()))
    expect((await readOnly.ok('files.search', { text: 'accounts' })).rows.map((row) => row.fileName)).toEqual(['Accounts 2026.pdf'])
  })

  it('refuses what a screen could not have sent, answers nothing while client folders are switched off, and nothing signed out', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const signedOut = await kit.ipc.call('files.search', {})
    expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
    kit.signInAs('partner')
    for (const req of [[], 'accounts', { kinds: ['zip'] }, { tagIds: 'all' }, { from: 'yesterday' }, { page: 0 }, { sort: { by: 'colour' } }]) {
      const answer = await kit.ipc.call('files.search', req as never)
      expect(answer.ok ? 'served' : `${answer.error.code}`, JSON.stringify(req)).toBe('invalid')
    }
    setFilesSwitches({ clientFolders: false })
    const off = await kit.ipc.call('files.search', {})
    expect(off.ok ? 'served' : off.error.code).toBe('unavailable')
  })
})

describe('moving files to another client', () => {
  it('is refused as a whole, with nothing moved, when the person may not see that client or one of the files', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const place = await readyPlace(kit)
    const ours = diskFile(kit, place, kit.clientId, 'Accounts/Accounts 2026.pdf')
    const theirs = diskFile(kit, place, kit.outsiderClientId, 'General/Engagement letter.pdf')
    const whereOursIs = (): unknown => kit.db.prepare('SELECT ff.client_id, f.rel_path FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id WHERE f.id = ?').get(ours)

    kit.signInAs('staff')
    for (const req of [
      { ids: [ours], subFolder: 'General', clientId: kit.outsiderClientId },
      { ids: [ours, theirs], subFolder: 'General' },
      { ids: [theirs, ours], subFolder: 'General', clientId: kit.clientId }
    ]) {
      const refused = await kit.ipc.call('files.move', req)
      expect(refused.ok ? 'served' : refused.error.code).toBe('forbidden')
    }
    expect(existsSync(join(place, folderNameOf(kit.db, kit.clientId), 'Accounts', 'Accounts 2026.pdf'))).toBe(true)
    expect(whereOursIs()).toEqual({ client_id: kit.clientId, rel_path: 'Accounts/Accounts 2026.pdf' })

    // A manager may see both clients, and the file goes.
    kit.signInAs('manager')
    const answer = await kit.ipc.ok('files.move', { ids: [ours], subFolder: 'General', clientId: kit.outsiderClientId })
    expect(answer).toEqual({ moved: [{ id: ours, fileName: 'Accounts 2026.pdf', subFolder: 'General', clientId: kit.outsiderClientId }], notMoved: [] })
    expect(whereOursIs()).toEqual({ client_id: kit.outsiderClientId, rel_path: 'General/Accounts 2026.pdf' })
    expect(existsSync(join(place, folderNameOf(kit.db, kit.outsiderClientId), 'General', 'Accounts 2026.pdf'))).toBe(true)
  })
})

describe('the list of a client’s files', () => {
  it('gives the client’s files and its folder to those who may see the client, and refuses anyone else', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const place = await readyPlace(kit)
    const accounts = diskFile(kit, place, kit.clientId, 'Accounts/Accounts 2026.pdf')
    diskFile(kit, place, kit.outsiderClientId, 'General/Engagement letter.pdf')

    for (const who of ['staff', 'manager', 'partner'] as const) {
      kit.signInAs(who)
      const listed = await kit.ipc.ok('files.list', { clientId: kit.clientId })
      expect(listed.location).toBe('ready')
      expect(listed.folder).toEqual({ name: folderNameOf(kit.db, kit.clientId), state: 'made', path: join(place, folderNameOf(kit.db, kit.clientId)) })
      expect(listed.files.map((f) => [f.id, f.fileName, f.subFolder, f.state])).toEqual([[accounts, 'Accounts 2026.pdf', 'Accounts', 'present']])
      expect(listed.can.forget).toBe(who === 'partner')
    }

    kit.signInAs('outsider')
    const refused = await kit.ipc.call('files.list', { clientId: kit.clientId })
    expect(refused.ok ? 'served' : refused.error.code).toBe('forbidden')
    // Their own client's files are theirs to list.
    expect((await kit.ipc.ok('files.list', { clientId: kit.outsiderClientId })).files.map((f) => f.fileName)).toEqual(['Engagement letter.pdf'])
  })

  it('says where the place stands when this PC has none, and still lists what the index holds', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const record = fileOf(kit.db, kit.clientId, 'Accounts 2026.pdf')
    kit.signInAs('staff')
    const listed = await kit.ipc.ok('files.list', { clientId: kit.clientId })
    expect(listed.location).toBe('unset')
    expect(listed.folder).toEqual({ name: folderNameOf(kit.db, kit.clientId), state: 'not_made' })
    expect(listed.files.map((f) => f.id)).toEqual([record])
  })

  it('refuses a request that names no client, and one for a client that isn’t there', async () => {
    registerAllForTest()
    const kit = scopeKit()
    kit.signInAs('partner')
    for (const req of [undefined, {}, { clientId: 'one' }, { clientId: 0 }]) {
      const answer = await kit.ipc.call('files.list', req as never)
      expect(answer.ok ? 'served' : answer.error.code).toBe('invalid')
    }
    const gone = await kit.ipc.call('files.list', { clientId: 9_999 })
    expect(gone.ok ? 'served' : gone.error.code).toBe('not_found')
  })

  it('still lists while the app is read-only: it is a read', async () => {
    const kit = scopeKit()
    const record = fileOf(kit.db, kit.clientId, 'Accounts 2026.pdf')
    const readOnly = createTestIpc(kit.db, { now: kit.now, readOnly: true })
    bindSession(readOnly.senderId, createSession(kit.db, actorFor('staff').id, kit.now()))
    expect((await readOnly.ok('files.list', { clientId: kit.clientId })).files.map((f) => f.id)).toEqual([record])
  })

  it('answers nothing while client folders are switched off, and nothing signed out', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const signedOut = await kit.ipc.call('files.list', { clientId: kit.clientId })
    expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
    kit.signInAs('partner')
    setFilesSwitches({ clientFolders: false })
    const off = await kit.ipc.call('files.list', { clientId: kit.clientId })
    expect(off.ok ? 'served' : off.error.code).toBe('unavailable')
  })
})
