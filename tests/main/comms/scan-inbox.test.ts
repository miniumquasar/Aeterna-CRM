import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SyncProbe } from '@main/app/sync-folders'
import { getSetting } from '@main/db/settings'
import { decryptFile, documentKeys } from '@main/backup/crypto'
import { setDocumentsKey, type DocumentDeps } from '@main/records/comms/documents'
import { NOT_ON_THIS_COMPUTER } from '@main/records/comms/mac-documents'
import { addDocumentsDialog, chooseFolderDialog, electronCommsPlatformFor, setCommsPlatform } from '@main/records/comms/platform'
import { SCAN_INBOX_GROUP, chooseInboxFolder, fileFromInbox, listInbox, scanInboxState, setInboxFolder, setScanInboxSeam } from '@main/records/comms/scan-inbox'
import { TEST_DB_KEY } from '../../helpers/db'
import { manager, partner, practice, staff, type Practice } from './helpers'

/** A stored document's content, decrypted as the app would. */
async function storedText(path: string): Promise<string> {
  const parts: Buffer[] = []
  await decryptFile(documentKeys(TEST_DB_KEY), 'stored', path, (plain) => {
    parts.push(plain)
  })
  return Buffer.concat(parts).toString('utf8')
}

describe('the scan inbox on a Mac (P9.73c)', () => {
  let p: Practice
  let alder: number
  let cedar: number
  let root: string
  let home: string
  let scans: string
  let deps: DocumentDeps
  let trashed: string[]
  let chosen: string | null
  let asked: string[]
  /** A Mac's home folder in `home`: Desktop and Documents are kept by iCloud Drive. */
  const probe = (): SyncProbe => ({
    platform: 'darwin',
    home,
    env: {},
    realPath: (path) => (existsSync(path) ? realpathSync(path) : null),
    readText: () => null,
    registryRoots: () => []
  })
  const scan = (name: string, text = 'scanned pages'): string => {
    const path = join(scans, name)
    writeFileSync(path, text)
    return path
  }
  const storedPath = (id: number): string => join(p.paths.documents, (p.db.prepare('SELECT rel_path FROM documents WHERE id = ?').get(id) as { rel_path: string }).rel_path)
  const audits = (action: string): unknown[] => p.db.prepare('SELECT entity, entity_id, client_id, summary FROM audit_log WHERE action = ? ORDER BY id').all(action)
  beforeEach(async () => {
    setDocumentsKey(TEST_DB_KEY)
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
    root = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-scan-inbox-')))
    home = join(root, 'home')
    scans = join(root, 'Scans')
    mkdirSync(scans, { recursive: true })
    mkdirSync(join(home, 'Documents', 'Scanner'), { recursive: true })
    trashed = []
    chosen = null
    asked = []
    deps = {
      documentsRoot: p.paths.documents,
      dataRoot: p.paths.root,
      platform: {
        ...p.platform,
        trashItem: async (path) => {
          trashed.push(path)
          rmSync(path)
        },
        chooseFolder: async (title) => {
          asked.push(title)
          return chosen
        }
      }
    }
    setScanInboxSeam({ platform: 'darwin', user: 'scanner-user', probe: probe() })
  })
  afterEach(() => {
    setScanInboxSeam(null)
    p.close()
    rmSync(root, { recursive: true, force: true })
    setCommsPlatform(null)
    setDocumentsKey(undefined)
  })

  it('keeps the folder per person at the Mac in the settings table, with one audit entry each time it changes', () => {
    expect(scanInboxState(p.db)).toEqual({ folder: null, syncedBy: null, warning: null })
    expect(setInboxFolder(p.db, staff, scans, new Date())).toEqual({ folder: scans, syncedBy: null, warning: null })
    expect(getSetting(p.db, SCAN_INBOX_GROUP, 'scanner-user')).toEqual({ folder: scans })
    expect(scanInboxState(p.db).folder).toBe(scans)
    // The same folder again changes nothing.
    setInboxFolder(p.db, staff, `${scans}/`, new Date())
    expect(audits('scanInbox.setFolder')).toEqual([{ entity: 'setting', entity_id: SCAN_INBOX_GROUP, client_id: null, summary: 'Set the scan inbox folder' }])
    // Another person at the same Mac has their own.
    setScanInboxSeam({ platform: 'darwin', user: 'someone-else', probe: probe() })
    expect(scanInboxState(p.db).folder).toBeNull()
    setScanInboxSeam({ platform: 'darwin', user: 'scanner-user', probe: probe() })
    const other = join(root, 'Other scans')
    mkdirSync(other)
    setInboxFolder(p.db, partner, other, new Date())
    expect(audits('scanInbox.setFolder')).toHaveLength(2)
    const [, second] = p.db.prepare("SELECT before_json, after_json FROM audit_log WHERE action = 'scanInbox.setFolder' ORDER BY id").all() as Array<{ before_json: string; after_json: string }>
    expect(JSON.parse(second.before_json)).toEqual({ folder: scans })
    expect(JSON.parse(second.after_json)).toEqual({ folder: other })
  })

  it('accepts only a folder that exists, outside the app’s data folder, and warns when a sync program keeps it', () => {
    for (const bad of [undefined, 3, '', 'Scans', join(root, 'missing')]) expect(() => setInboxFolder(p.db, staff, bad, new Date())).toThrow(expect.objectContaining({ code: 'invalid', field: 'folder' }))
    expect(() => setInboxFolder(p.db, staff, scan('a.pdf'), new Date())).toThrow(expect.objectContaining({ code: 'invalid', message: 'Choose a folder, not a file.' }))
    for (const inside of [p.paths.root, p.paths.documents]) expect(() => setInboxFolder(p.db, staff, inside, new Date())).toThrow(expect.objectContaining({ code: 'invalid', message: 'Choose a folder outside the app’s data folder.' }))
    expect(audits('scanInbox.setFolder')).toEqual([])
    if (process.platform !== 'win32') {
      const synced = setInboxFolder(p.db, staff, join(home, 'Documents', 'Scanner'), new Date())
      expect(synced).toMatchObject({ folder: join(home, 'Documents', 'Scanner'), syncedBy: 'iCloud Drive', warning: expect.stringMatching(/^iCloud Drive keeps this folder in sync/) })
      expect(scanInboxState(p.db).syncedBy).toBe('iCloud Drive')
    }
  })

  it('asks for the folder in the Mac’s own panel, with its message line, and saves the choice', async () => {
    expect(await chooseInboxFolder(p.db, staff, new Date(), deps.platform)).toEqual({ folder: null, syncedBy: null, warning: null, cancelled: true })
    expect(audits('scanInbox.setFolder')).toEqual([])
    chosen = scans
    expect(await chooseInboxFolder(p.db, staff, new Date(), deps.platform)).toEqual({ folder: scans, syncedBy: null, warning: null, cancelled: false })
    expect(asked).toEqual(['Choose the folder your scanner saves into', 'Choose the folder your scanner saves into'])
    expect(audits('scanInbox.setFolder')).toHaveLength(1)
    expect(chooseFolderDialog('Choose the folder your scanner saves into')).toEqual({
      title: 'Choose the folder your scanner saves into',
      message: 'Choose the folder your scanner saves into',
      buttonLabel: 'Use this folder',
      properties: ['openDirectory', 'createDirectory']
    })
    expect(addDocumentsDialog('Add documents for Alder Bakeries Ltd', 'darwin')).toEqual({
      title: 'Add documents for Alder Bakeries Ltd',
      message: 'Add documents for Alder Bakeries Ltd',
      buttonLabel: 'Add to the client’s documents',
      properties: ['openFile', 'multiSelections']
    })
    await expect(chooseInboxFolder(p.db, staff, new Date(), p.platform)).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
  })

  it('lists the PDFs and pictures directly in the folder, newest first, with their size and age', () => {
    expect(listInbox(p.db)).toEqual([])
    setInboxFolder(p.db, staff, scans, new Date())
    scan('Scan 2026-12-01.pdf', 'one')
    scan('IMG_0042.HEIC', 'four')
    scan('notes.txt')
    scan('.hidden.pdf')
    mkdirSync(join(scans, 'Older.pdf'))
    mkdirSync(join(scans, 'Filed'))
    writeFileSync(join(scans, 'Filed', 'Inside.pdf'), 'x')
    if (process.platform !== 'win32') symlinkSync(join(scans, 'Scan 2026-12-01.pdf'), join(scans, 'Link.pdf'))
    const nowMs = Date.now() + 60_000
    const listed = listInbox(p.db, nowMs)
    expect(listed.map((s) => s.name).sort()).toEqual(['IMG_0042.HEIC', 'Scan 2026-12-01.pdf'])
    const one = listed.find((s) => s.name === 'Scan 2026-12-01.pdf')
    expect(one).toMatchObject({ sizeBytes: 3, modifiedAt: expect.any(String) })
    expect(one?.ageMs).toBeGreaterThanOrEqual(60_000 - 5_000)
    rmSync(scans, { recursive: true })
    expect(() => listInbox(p.db)).toThrow(expect.objectContaining({ code: 'not_found' }))
  })

  it('files a scan to a client under the name given, through the store, then moves the scan to the Bin', async () => {
    setInboxFolder(p.db, staff, scans, new Date())
    const path = scan('Scan 2026-12-01.pdf', 'the signed letter')
    const r = await fileFromInbox(p.db, staff, { name: 'Scan 2026-12-01.pdf', clientId: alder, title: 'Engagement letter signed' }, deps, new Date())
    expect(r.movedToBin).toBe(true)
    expect(r.document).toMatchObject({ fileName: 'Engagement letter signed.pdf', client: expect.objectContaining({ id: alder }) })
    expect(await storedText(storedPath(r.document.id))).toBe('the signed letter')
    expect(trashed).toEqual([path])
    expect(listInbox(p.db)).toEqual([])
    expect(audits('documents.add')).toHaveLength(1)
    expect(readdirSync(tmpdir()).filter((d) => d.startsWith('aeterna-filing-') && existsSync(join(tmpdir(), d, 'Engagement letter signed.pdf')))).toEqual([])
    // Filed but not moved to the Bin: the scan stays, and the document is kept.
    scan('Second.pdf', 'more')
    const stuck: DocumentDeps = { ...deps, platform: { ...deps.platform, trashItem: async () => Promise.reject(new Error('The Bin is full')) } }
    const kept = await fileFromInbox(p.db, staff, { name: 'Second.pdf', clientId: alder, title: 'Bank letter' }, stuck, new Date())
    expect(kept.movedToBin).toBe(false)
    expect(listInbox(p.db).map((s) => s.name)).toEqual(['Second.pdf'])
  })

  it('files only for a client the person may work on, and only a scan named by its file name in the folder', async () => {
    await expect(fileFromInbox(p.db, staff, { name: 'a.pdf', clientId: alder, title: 'A' }, deps, new Date())).rejects.toMatchObject({ code: 'conflict' })
    setInboxFolder(p.db, staff, scans, new Date())
    scan('a.pdf')
    writeFileSync(join(root, 'outside.pdf'), 'not a scan')
    await expect(fileFromInbox(p.db, staff, { name: 'a.pdf', clientId: cedar, title: 'Theirs' }, deps, new Date())).rejects.toMatchObject({ code: 'forbidden' })
    await expect(fileFromInbox(p.db, staff, { name: 'a.pdf', clientId: cedar + 99, title: 'Nobody’s' }, deps, new Date())).rejects.toMatchObject({ code: 'not_found' })
    for (const name of ['../outside.pdf', join(root, 'outside.pdf'), 'Filed/Inside.pdf', 'Filed\\Inside.pdf', '..', '.hidden.pdf']) {
      await expect(fileFromInbox(p.db, staff, { name, clientId: alder, title: 'Bad' }, deps, new Date())).rejects.toMatchObject({ code: 'invalid', field: 'name' })
    }
    await expect(fileFromInbox(p.db, staff, { name: 'notes.txt', clientId: alder, title: 'Bad' }, deps, new Date())).rejects.toMatchObject({ code: 'invalid', field: 'name', message: 'Only a PDF or a picture can be filed from the scan inbox.' })
    await expect(fileFromInbox(p.db, staff, { name: 'a.pdf', clientId: alder }, deps, new Date())).rejects.toMatchObject({ code: 'invalid', field: 'title' })
    await expect(fileFromInbox(p.db, staff, { name: 'gone.pdf', clientId: alder, title: 'Gone' }, deps, new Date())).rejects.toMatchObject({ code: 'not_found' })
    mkdirSync(join(scans, 'Folder.pdf'))
    await expect(fileFromInbox(p.db, staff, { name: 'Folder.pdf', clientId: alder, title: 'Folder' }, deps, new Date())).rejects.toMatchObject({ code: 'invalid', message: 'Only files can be stored, not folders or shortcuts.' })
    expect(trashed).toEqual([])
    expect(audits('documents.add')).toEqual([])
    expect(existsSync(join(root, 'outside.pdf'))).toBe(true)
  })

  it('refuses on Windows, and anywhere but a Mac, before anything is read; Windows’ add-documents dialog and platform are as they were', async () => {
    setInboxFolder(p.db, staff, scans, new Date())
    scan('a.pdf')
    chosen = scans
    const tries = (): Array<Promise<unknown>> => [
      Promise.resolve().then(() => scanInboxState(p.db)),
      Promise.resolve().then(() => setInboxFolder(p.db, staff, scans, new Date())),
      chooseInboxFolder(p.db, staff, new Date(), deps.platform),
      Promise.resolve().then(() => listInbox(p.db)),
      fileFromInbox(p.db, staff, { name: 'a.pdf', clientId: alder, title: 'A' }, deps, new Date())
    ]
    setScanInboxSeam({ platform: 'win32', user: 'scanner-user', probe: probe() })
    for (const t of tries()) await expect(t).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
    if (process.platform !== 'darwin') {
      setScanInboxSeam(null)
      for (const t of tries()) await expect(t).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
    }
    expect(asked).toEqual([])
    expect(trashed).toEqual([])
    expect(audits('scanInbox.setFolder')).toHaveLength(1)
    expect(audits('documents.add')).toEqual([])
    expect(addDocumentsDialog('Add documents for Alder Bakeries Ltd', 'win32')).toEqual({
      title: 'Add documents for Alder Bakeries Ltd',
      buttonLabel: 'Add to the client’s documents',
      properties: ['openFile', 'multiSelections']
    })
    const windows = electronCommsPlatformFor('win32')
    expect(windows.chooseFolder).toBeUndefined()
    expect(windows.trashItem).toBeUndefined()
    expect(Object.keys(windows).sort()).toEqual(['chooseDocuments', 'copyToClipboard', 'fetch', 'openBrowser', 'openExternal', 'openPath', 'showInFolder'])
    const mac = electronCommsPlatformFor('darwin')
    expect([typeof mac.chooseFolder, typeof mac.trashItem]).toEqual(['function', 'function'])
  })
})
