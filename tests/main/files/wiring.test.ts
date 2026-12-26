/**
 * P11.19: how the files domain is wired to clients and people
 * (registerFilesHandlers(), src/main/ipc/files.ts; docs/05_Schema.md §7.4,
 * §7.5), through the real registry.
 *
 * With the `clientFolders` switch on, a new client gets its folder record
 * inside the change that makes it, and with it off a new client gets none.
 * Whichever way a copy is switched, a client whose folder holds a file's
 * record (present, missing or sealed) is refused deletion in words, a client
 * whose folder holds none is deleted and its folder's record goes with it,
 * and a person who added a client file can't be removed. Nothing here
 * touches a folder on the disk. Clients, people and file names are made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeFolders } from '@main/files/folders'
import { newLocationId, writeMarker } from '@main/files/location'
import { setFilesSwitches } from '@main/files/switch'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { addClient } from '../../helpers/db'
import { practice, useCheapHashes, type Practice } from '../auth/helpers'

useCheapHashes()

const PARTNER = 1
const MANAGER = 2
const STAFF = 3
const AT = '2026-12-26T09:30:00.000Z'

afterEach(() => {
  setFilesSwitches(null)
  // The next practice registers every domain's listeners and checks afresh, as the switch then stands.
  clearClientChangeListeners()
  clearClientDeleteChecks()
})

/** A practice whose handlers were registered with the switch as given. */
function practiceWith(clientFolders: boolean): Practice {
  setFilesSwitches({ clientFolders })
  return practice()
}

interface FolderRow {
  id: number
  kind: string
  client_id: number
  folder_name: string
  made_at: string | null
  created_by: number | null
}

const folderOf = (p: Practice, clientId: number): FolderRow | undefined => p.db.prepare('SELECT * FROM file_folders WHERE client_id = ?').get(clientId) as FolderRow | undefined
const actions = (p: Practice): string[] => p.db.prepare('SELECT action FROM audit_log ORDER BY id').pluck().all() as string[]

/** A client with its folder record, made as the app's own, whatever the switch. */
function clientWithFolder(p: Practice, code: string, name: string): { clientId: number; folderId: number } {
  const clientId = addClient(p.db, { code, name })
  const folderId = Number(p.db.prepare("INSERT INTO file_folders (kind, client_id, folder_name) VALUES ('client', ?, ?)").run(clientId, `${code} ${name}`).lastInsertRowid)
  return { clientId, folderId }
}

let nextFile = 1

/** A file's record in a folder: present unless `row` says otherwise. */
function file(p: Practice, folderId: number, row: Record<string, unknown> = {}): number {
  const n = nextFile++
  const all: Record<string, unknown> = { folder_id: folderId, rel_path: `Accounts/Made-up accounts ${n}.pdf`, file_name: `Made-up accounts ${n}.pdf`, size_bytes: 1024, ...row }
  const columns = Object.keys(all)
  return Number(
    p.db
      .prepare(`INSERT INTO client_files (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...columns.map((c) => all[c])).lastInsertRowid
  )
}

/** The stored document a sealed file became. */
function storedDocument(p: Practice, clientId: number): number {
  return Number(
    p.db
      .prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (?, 'Made-up passport.pdf', 'made-up/1-passport.pdf.enc', 'identity', 2048, ?)")
      .run(clientId, PARTNER).lastInsertRowid
  )
}

describe('a new client, with client folders switched on', () => {
  it('gets its folder record in the change that makes it, as the person who added it', async () => {
    const p = practiceWith(true)
    await p.signIn('manager')

    const added = await p.ipc.ok('clients.quickAdd', { name: 'Harbour Bakery Ltd', type: 'company', code: 'CL0042' })

    expect(folderOf(p, added.id)).toMatchObject({ kind: 'client', client_id: added.id, folder_name: 'CL0042 Harbour Bakery Ltd', made_at: null, created_by: MANAGER })
    const entry = p.db.prepare("SELECT actor_id, client_id, summary FROM audit_log WHERE action = 'files.folder.record'").get()
    expect(entry).toEqual({ actor_id: MANAGER, client_id: added.id, summary: 'Named the client’s folder CL0042 Harbour Bakery Ltd' })
    expect(actions(p).filter((a) => a === 'clients.create' || a === 'files.folder.record')).toEqual(['clients.create', 'files.folder.record'])
  })

  it('gets it under the code the app gives when none is typed', async () => {
    const p = practiceWith(true)
    await p.signIn('staff')

    const added = await p.ipc.ok('clients.quickAdd', { name: 'Tideway Marine LLP', type: 'llp' })

    expect(folderOf(p, added.id)).toMatchObject({ folder_name: `${added.code} Tideway Marine LLP`, created_by: STAFF })
  })

  it('gets one each when a list is pasted in', async () => {
    const p = practiceWith(true)
    await p.signIn('manager')

    const result = await p.ipc.ok('clients.importRows', { rows: [{ name: 'Fenland Growers Co-operative' }, { name: 'Mr Oluwaseun Adeyemi' }, { name: 'Quay Fish & Chips Ltd' }] })

    expect(result.added).toHaveLength(3)
    const names = p.db.prepare('SELECT f.folder_name FROM file_folders f JOIN clients c ON c.id = f.client_id ORDER BY c.id').pluck().all() as string[]
    const codes = p.db.prepare('SELECT code FROM clients ORDER BY id').pluck().all() as string[]
    expect(names).toEqual([`${codes[0]} Fenland Growers Co-operative`, `${codes[1]} Mr Oluwaseun Adeyemi`, `${codes[2]} Quay Fish & Chips Ltd`])
    expect(p.count("SELECT count(*) AS n FROM audit_log WHERE action = 'files.folder.record'")).toBe(3)
  })

  it('gets none when the client itself is refused', async () => {
    const p = practiceWith(true)
    await p.signIn('manager')
    await p.ipc.ok('clients.quickAdd', { name: 'Harbour Bakery Ltd', type: 'company', code: 'CL0042' })

    const refused = await p.ipc.call('clients.quickAdd', { name: 'Another Bakery Ltd', type: 'company', code: 'CL0042' })

    expect(refused).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(p.count('SELECT count(*) AS n FROM clients')).toBe(1)
    expect(p.count('SELECT count(*) AS n FROM file_folders')).toBe(1)
  })

  it('keeps the one record through every later change to the client, under the name it was given', async () => {
    const p = practiceWith(true)
    await p.signIn('partner')
    const added = await p.ipc.ok('clients.quickAdd', { name: 'Harbour Bakery Ltd', type: 'company', code: 'CL0042' })
    const before = folderOf(p, added.id)

    await p.ipc.ok('clients.update', { id: added.id, values: { name: 'Harbour Artisan Bakers Limited' } })
    await p.ipc.ok('clients.setStatus', { ids: [added.id], status: 'dormant' })
    await p.ipc.ok('clients.assign', { ids: [added.id], userId: STAFF })

    expect(p.count('SELECT count(*) AS n FROM file_folders')).toBe(1)
    expect(folderOf(p, added.id)).toEqual(before)
  })

  it('gives two clients whose names would give one folder name distinct records', async () => {
    const p = practiceWith(true)
    await p.signIn('manager')

    const first = await p.ipc.ok('clients.quickAdd', { name: 'Smith & Co', type: 'partnership', code: 'AB/1' })
    const second = await p.ipc.ok('clients.quickAdd', { name: 'Smith & Co', type: 'partnership', code: 'AB_1' })

    expect(folderOf(p, first.id)?.folder_name).toBe('AB_1 Smith & Co')
    expect(folderOf(p, second.id)?.folder_name).toBe('AB_1 Smith & Co (AB_1)')
  })
})

describe('a new client, with client folders switched off', () => {
  it('gets no folder record, from one client added or from a pasted list', async () => {
    const p = practiceWith(false)
    await p.signIn('manager')

    await p.ipc.ok('clients.quickAdd', { name: 'Harbour Bakery Ltd', type: 'company', code: 'CL0042' })
    await p.ipc.ok('clients.importRows', { rows: [{ name: 'Fenland Growers Co-operative' }, { name: 'Mr Oluwaseun Adeyemi' }] })

    expect(p.count('SELECT count(*) AS n FROM clients')).toBe(3)
    expect(p.count('SELECT count(*) AS n FROM file_folders')).toBe(0)
    expect(actions(p).filter((a) => a.startsWith('files.'))).toEqual([])
  })

  it('gets none in a practice registered after one that had them switched on', async () => {
    const on = practiceWith(true)
    await on.signIn('manager')
    await on.ipc.ok('clients.quickAdd', { name: 'Harbour Bakery Ltd', type: 'company' })
    expect(on.count('SELECT count(*) AS n FROM file_folders')).toBe(1)
    setFilesSwitches(null)
    clearClientChangeListeners()

    const off = practiceWith(false)
    await off.signIn('manager')
    await off.ipc.ok('clients.quickAdd', { name: 'Tideway Marine LLP', type: 'llp' })

    expect(off.count('SELECT count(*) AS n FROM file_folders')).toBe(0)
  })
})

describe.each([
  ['on', true],
  ['off', false]
])('deleting a client, with client folders switched %s', (_word, clientFolders) => {
  it('goes ahead when its folder holds no file’s record, and the folder’s record goes with it', async () => {
    const p = practiceWith(clientFolders)
    await p.signIn('partner')
    const { clientId } = clientWithFolder(p, 'CL0042', 'Harbour Bakery Ltd')
    const other = clientWithFolder(p, 'CL0043', 'Tideway Marine LLP')

    expect(await p.ipc.ok('clients.deleteCheck', { id: clientId })).toMatchObject({ canDelete: true, blockers: [] })
    await p.ipc.ok('clients.delete', { id: clientId })

    expect(p.count('SELECT count(*) AS n FROM clients WHERE id = ?', clientId)).toBe(0)
    expect(folderOf(p, clientId)).toBeUndefined()
    expect(folderOf(p, other.clientId)).toBeDefined()
    // The audit entry counts the folder's record among what went with the client.
    const after = JSON.parse(p.db.prepare("SELECT after_json FROM audit_log WHERE action = 'clients.delete'").pluck().get() as string) as { records_removed: Record<string, number> }
    expect(after.records_removed.file_folders).toBe(1)
  })

  it('is refused in words while its folder holds a file that is there', async () => {
    const p = practiceWith(clientFolders)
    await p.signIn('partner')
    const { clientId, folderId } = clientWithFolder(p, 'CL0042', 'Harbour Bakery Ltd')
    file(p, folderId)

    const check = await p.ipc.ok('clients.deleteCheck', { id: clientId })
    expect(check.canDelete).toBe(false)
    expect(check.blockers).toEqual([{ label: '1 file in its client folder', count: 1 }])
    expect(check.reason).toContain('1 file in its client folder')
    const refused = await p.ipc.call('clients.delete', { id: clientId })
    expect(refused).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(!refused.ok && refused.error.message).toContain('1 file in its client folder')
    expect(!refused.ok && refused.error.message).toContain('Mark them as a former client instead')
    expect(p.count('SELECT count(*) AS n FROM clients WHERE id = ?', clientId)).toBe(1)
    expect(folderOf(p, clientId)).toBeDefined()
    expect(p.count('SELECT count(*) AS n FROM client_files')).toBe(1)
  })

  it('is refused the same way while its folder holds only the record of a file that has gone missing', async () => {
    const p = practiceWith(clientFolders)
    await p.signIn('partner')
    const { clientId, folderId } = clientWithFolder(p, 'CL0042', 'Harbour Bakery Ltd')
    file(p, folderId, { state: 'missing', missing_since: AT, added_by: MANAGER })

    const check = await p.ipc.ok('clients.deleteCheck', { id: clientId })
    expect(check.blockers).toEqual([{ label: '1 file in its client folder', count: 1 }])
    expect(await p.ipc.call('clients.delete', { id: clientId })).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(p.count('SELECT count(*) AS n FROM client_files')).toBe(1)
  })

  it('counts every record its folder holds: there, missing and sealed', async () => {
    const p = practiceWith(clientFolders)
    await p.signIn('partner')
    const { clientId, folderId } = clientWithFolder(p, 'CL0042', 'Harbour Bakery Ltd')
    const elsewhere = clientWithFolder(p, 'CL0043', 'Tideway Marine LLP')
    file(p, folderId)
    file(p, folderId, { state: 'missing', missing_since: AT })
    file(p, folderId, { state: 'sealed', document_id: storedDocument(p, clientId) })
    file(p, elsewhere.folderId)

    const check = await p.ipc.ok('clients.deleteCheck', { id: clientId })

    expect(check.canDelete).toBe(false)
    expect(check.blockers).toContainEqual({ label: '3 files in its client folder', count: 3 })
    // The stored document a sealed file became is the comms domain's to name.
    expect(check.blockers).toContainEqual({ label: '1 document', count: 1 })
    expect((await p.ipc.ok('clients.deleteCheck', { id: elsewhere.clientId })).blockers).toEqual([{ label: '1 file in its client folder', count: 1 }])
  })

  it('never touches the folder on the disk', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'aeterna-wiring-'))
    try {
      const root = join(scratch, 'Client folders')
      mkdirSync(root)
      await writeMarker(root, newLocationId())
      const p = practiceWith(clientFolders)
      await p.signIn('partner')
      const clientId = addClient(p.db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
      await makeFolders(p.db, root, new Date(AT))
      writeFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'General', 'not yet read by a scan.txt'), 'made-up')

      await p.ipc.ok('clients.delete', { id: clientId })

      expect(folderOf(p, clientId)).toBeUndefined()
      expect(existsSync(join(root, 'CL0042 Harbour Bakery Ltd', 'General', 'not yet read by a scan.txt'))).toBe(true)
      expect(readdirSync(join(root, 'CL0042 Harbour Bakery Ltd'))).toHaveLength(11)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})

describe.each([
  ['on', true],
  ['off', false]
])('removing a person, with client folders switched %s', (_word, clientFolders) => {
  it('is refused in words while a client file names them as the one who added it', async () => {
    const p = practiceWith(clientFolders)
    await p.signIn('partner')
    const { folderId } = clientWithFolder(p, 'CL0042', 'Harbour Bakery Ltd')
    file(p, folderId, { added_by: STAFF })

    const check = await p.ipc.ok('people.removalCheck', { id: STAFF })
    expect(check.canRemove).toBe(false)
    expect(check.links.map((link) => link.label)).toEqual(['1 client file they added'])
    expect(check.reason).toContain('1 client file they added')
    expect(await p.ipc.call('people.remove', { id: STAFF })).toMatchObject({ ok: false, error: { code: 'conflict', message: check.reason } })
    expect(p.count('SELECT count(*) AS n FROM users WHERE id = ?', STAFF)).toBe(1)
    expect(p.count('SELECT count(*) AS n FROM client_files WHERE added_by = ?', STAFF)).toBe(1)
  })

  it('counts every file they added, whatever has become of it', async () => {
    const p = practiceWith(clientFolders)
    await p.signIn('partner')
    const { clientId, folderId } = clientWithFolder(p, 'CL0042', 'Harbour Bakery Ltd')
    file(p, folderId, { added_by: STAFF })
    file(p, folderId, { added_by: STAFF, state: 'missing', missing_since: AT })
    file(p, folderId, { added_by: STAFF, state: 'sealed', document_id: storedDocument(p, clientId) })
    file(p, folderId, { added_by: MANAGER })
    file(p, folderId)

    expect((await p.ipc.ok('people.removalCheck', { id: STAFF })).links.map((link) => link.label)).toEqual(['3 client files they added'])
    expect((await p.ipc.ok('people.removalCheck', { id: MANAGER })).links.map((link) => link.label)).toEqual(['1 client file they added'])
  })

  it('goes ahead for a person no client file names, and other people’s files stay theirs', async () => {
    const p = practiceWith(clientFolders)
    await p.signIn('partner')
    const { folderId } = clientWithFolder(p, 'CL0042', 'Harbour Bakery Ltd')
    file(p, folderId, { added_by: MANAGER })
    file(p, folderId)

    expect(await p.ipc.ok('people.removalCheck', { id: STAFF })).toEqual({ canRemove: true, links: [], reason: null })
    await p.ipc.ok('people.remove', { id: STAFF })

    expect(p.count('SELECT count(*) AS n FROM users WHERE id = ?', STAFF)).toBe(0)
    expect(p.count('SELECT count(*) AS n FROM client_files WHERE added_by = ?', MANAGER)).toBe(1)
    expect(p.count('SELECT count(*) AS n FROM client_files')).toBe(2)
  })
})
