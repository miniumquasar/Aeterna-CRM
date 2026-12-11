import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentCategory } from '@shared/contracts/comms'
import { createMemoryLogger } from '@main/app/logger'
import { LEGACY_DATA_FOLDERS } from '@main/app/paths'
import { personLinks } from '@main/auth'
import { decryptFile, documentKeys, encryptFile } from '@main/backup/crypto'
import { makeBackup } from '@main/backup/create'
import { applyPendingRestore, stageRestore } from '@main/backup/restore'
import { namedFor } from '@main/backup/store'
import { holdCount, holdNames, onIdle } from '@main/db/gate'
import { STARTUP_STEP, registerCommsHandlers } from '@main/ipc/comms'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs, startJobs, stopJobs } from '@main/jobs'
import { bringDocumentsIn } from '@main/records/comms/documents-folder'
import { MAX_DOCUMENT_BYTES, OPENED_COPY_LIFETIME_MS, destinationFor, folderFor, isInside, markFailedMessage, markFromInternet, opensDirectly, removeOpenedCopies, safeFileName, setDocumentsKey, storeGeneratedDocument, type DocumentDeps } from '@main/records/comms/documents'
import {
  EDITED_COPY_LIFETIME_MS,
  NOT_ON_THIS_COMPUTER,
  discardEditedCopy,
  dragDocument,
  dragStoredDocument,
  editedCopies,
  fileEditedCopy,
  forgetEditedCopies,
  forgetIcons,
  iconFor,
  openToEdit,
  pasteFromClipboard,
  setMacDocumentsShell,
  type DragSource,
  type MacDocumentsShell,
  type MacIcon
} from '@main/records/comms/mac-documents'
import { electronCommsPlatform, electronCommsPlatformFor, pathOfFileUrl, setCommsPlatform, type ClipboardItem } from '@main/records/comms/platform'
import { TEST_DB_KEY, actorFor } from '../../helpers/db'
import { KEY, cleanUp, practice as installation } from '../backup/helpers'
import { manager, partner, practice, staff, type Practice } from './helpers'

/** A stored document's content, decrypted as the app would. */
async function storedText(path: string, key = TEST_DB_KEY): Promise<string> {
  const parts: Buffer[] = []
  await decryptFile(documentKeys(key), 'stored', path, (plain) => {
    parts.push(plain)
  })
  return Buffer.concat(parts).toString('utf8')
}

/** What Windows reads from a file's Zone.Identifier stream for a file from the internet. */
const INTERNET_ZONE = '[ZoneTransfer]\r\nZoneId=3\r\n'

/**
 * Runs `fn` as if on Windows, so the copies are marked here too: on Windows in
 * the file's stream, elsewhere in a file beside it whose name holds the colon.
 */
async function asOnWindows<T>(fn: () => Promise<T>): Promise<T> {
  const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
  Object.defineProperty(process, 'platform', { ...real, value: 'win32' })
  try {
    return await fn()
  } finally {
    Object.defineProperty(process, 'platform', real)
  }
}

/** The temporary folder's variables before each test gave it a private one (TMPDIR here, TEMP and TMP on Windows). */
let tempEnv: Record<'TMPDIR' | 'TEMP' | 'TMP', string | undefined>
let privateTemp: string
// Each test gets a private temporary folder, so removeOpenedCopies and removeStaleEditedCopies,
// which also sweep copies an earlier run left in the temporary folder, count and remove only this
// file's own, not those of test files running beside it at the same time (P9.73w's gate counted
// 7 opened copies for 3, and 5 for 1).
beforeEach(() => {
  tempEnv = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP }
  privateTemp = mkdtempSync(join(tmpdir(), 'aeterna-documents-test-'))
  for (const name of ['TMPDIR', 'TEMP', 'TMP'] as const) process.env[name] = privateTemp
})
afterEach(() => {
  for (const name of ['TMPDIR', 'TEMP', 'TMP'] as const) {
    if (tempEnv[name] === undefined) delete process.env[name]
    else process.env[name] = tempEnv[name]
  }
  rmSync(privateTemp, { recursive: true, force: true })
})

describe('the internet zone mark', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'aeterna-zone-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('is written on Windows as zone 3 in the file’s Zone.Identifier stream, and nowhere else', () => {
    const path = join(dir, 'Budget.xlsm')
    writeFileSync(path, 'cells')
    markFromInternet(path, 'linux')
    const onMac: [string, string[]][] = []
    markFromInternet(path, 'darwin', (file, args) => {
      onMac.push([file, args])
    })
    expect(onMac).toHaveLength(1)
    expect(readdirSync(dir)).toEqual(['Budget.xlsm'])
    expect(existsSync(`${path}:Zone.Identifier`)).toBe(false)
    markFromInternet(path, 'win32')
    expect(readFileSync(`${path}:Zone.Identifier`, 'utf8')).toBe(INTERNET_ZONE)
    // Off Windows, a name may hold a colon: the "stream" is a file beside it.
    if (process.platform !== 'win32') expect(readdirSync(dir).sort()).toEqual(['Budget.xlsm', 'Budget.xlsm:Zone.Identifier'])
    expect(readFileSync(path, 'utf8')).toBe('cells')
  })

  it('throws when the mark can’t be written', () => {
    const missing = join(dir, 'gone', 'Budget.xlsm')
    expect(() => markFromInternet(missing, 'win32')).toThrow()
    expect(() => markFromInternet(missing, 'linux')).not.toThrow()
  })

  it('is the quarantine flag on a Mac, written with /usr/bin/xattr as a browser writes a download’s (P9.63b)', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-09T12:00:00Z'))
      const ran: [string, string[]][] = []
      const path = join(dir, 'Installer.dmg')
      markFromInternet(path, 'darwin', (file, args) => {
        ran.push([file, args])
      })
      const seconds = Math.floor(Date.parse('2026-12-09T12:00:00Z') / 1000).toString(16)
      expect(ran).toEqual([['/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${seconds};AETERNA CRM;`, path]]])
      expect(seconds).toBe('6b1942c0')
    } finally {
      vi.useRealTimers()
    }
  })

  it('throws on a Mac when the flag can’t be written', () => {
    const failing = (): void => {
      throw new Error('xattr: No such file')
    }
    expect(() => markFromInternet(join(dir, 'gone', 'Budget.xlsm'), 'darwin', failing)).toThrow('xattr: No such file')
  })

  it('says why a copy wasn’t opened in Windows’ words, unchanged, and in a Mac’s', () => {
    expect(markFailedMessage('x', 'win32')).toBe('“x” wasn’t opened: Windows couldn’t mark its copy as from the internet, which is what makes Office open it in Protected View. Try again in a moment.')
    expect(markFailedMessage('x', 'linux')).toBe(markFailedMessage('x', 'win32'))
    expect(markFailedMessage('Budget.xlsm', 'darwin')).toBe(
      '“Budget.xlsm” wasn’t opened: macOS couldn’t mark its copy as downloaded from the internet (its quarantine flag), which is what makes macOS check an app or script in it before it runs. Try again in a moment.'
    )
  })
})

describe('document paths', () => {
  it('keep folder and file names safe and inside the documents folder', () => {
    expect(folderFor('CL0042')).toBe('CL0042')
    expect(folderFor('../../etc')).toBe('__.._etc')
    expect(folderFor('CON')).toMatch(/^client_/)
    expect(safeFileName('C:\\Users\\jo\\accounts: 2026?.pdf')).toBe('accounts_ 2026_.pdf')
    expect(safeFileName('..hidden')).toBe('_hidden')
    expect(safeFileName('   ')).toMatch(/^document_/)
    expect(isInside('/data/documents', '/data/documents/CL0001/a.pdf')).toBe(true)
    expect(isInside('/data/documents', '/data/documents')).toBe(false)
    expect(isInside('/data/documents', '/data/documents/../key.json')).toBe(false)
    expect(opensDirectly('a.PDF')).toBe(true)
    expect(opensDirectly('a.xlsm')).toBe(true)
    expect(opensDirectly('setup.exe')).toBe(false)
    expect(opensDirectly('macro.js')).toBe(false)
    const taken = new Set([join('/d', 'CL0001', 'a.pdf'), join('/d', 'CL0001', 'a (2).pdf')])
    expect(destinationFor('/d', 'CL0001', 'a.pdf', (p) => taken.has(p))).toEqual({ absolute: join('/d', 'CL0001', 'a (3).pdf'), relPath: 'CL0001/a (3).pdf', fileName: 'a (3).pdf' })
  })
})

describe('documents', () => {
  let p: Practice
  let alder: number
  let cedar: number
  let inbox: string
  const file = (name: string, text = 'contents'): string => {
    const path = join(inbox, name)
    writeFileSync(path, text)
    return path
  }
  beforeEach(async () => {
    setDocumentsKey(TEST_DB_KEY)
    p = practice()
    inbox = mkdtempSync(join(tmpdir(), 'aeterna-inbox-'))
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
  })
  afterEach(() => {
    p.close()
    rmSync(inbox, { recursive: true, force: true })
    setCommsPlatform(null)
    removeOpenedCopies()
    setDocumentsKey(undefined)
  })

  it('copies chosen files into the client’s folder, recorded by a relative path, and lists them', async () => {
    const a = file('Accounts 2026.pdf', 'the accounts')
    const b = file('Accounts 2026.pdf.bak')
    writeFileSync(join(p.paths.root, 'aeterna.db'), 'db')
    p.platform.chosen = [a, b, join(inbox, 'missing.pdf'), inbox, join(p.paths.root, 'aeterna.db')]
    const r = await p.ok('staff', 'documents.add', { clientId: alder, category: 'accounts' })
    expect(r.cancelled).toBe(false)
    expect(r.added.map((d) => [d.fileName, d.category, d.opensDirectly, d.present])).toEqual([
      ['Accounts 2026.pdf', 'accounts', true, true],
      ['Accounts 2026.pdf.bak', 'accounts', false, true]
    ])
    expect(r.skipped.map((s) => s.reason)).toEqual(['The file can’t be found.', 'Only files can be stored, not folders or shortcuts.', 'The file is part of the app’s own data, so it can’t be stored as a document.'])
    const stored = join(p.paths.documents, 'CL0001', 'Accounts 2026.pdf')
    // Encrypted at rest: the plain words aren't in the stored file, and the database key's document key opens it.
    expect(readFileSync(stored).includes(Buffer.from('the accounts'))).toBe(false)
    expect(await storedText(stored)).toBe('the accounts')
    expect(readdirSync(join(p.paths.documents, 'CL0001')).filter((n) => n.endsWith('.partial'))).toEqual([])
    expect(existsSync(a)).toBe(true) // copied, never moved
    expect((p.db.prepare('SELECT rel_path FROM documents ORDER BY id').all() as Array<{ rel_path: string }>).map((x) => x.rel_path)).toEqual(['CL0001/Accounts 2026.pdf', 'CL0001/Accounts 2026.pdf.bak'])
    // The same name again gets a number, never overwriting.
    p.platform.chosen = [file('Accounts 2026.pdf', 'a newer version')]
    await p.ok('staff', 'documents.add', { clientId: alder })
    expect(await storedText(stored)).toBe('the accounts')
    const list = await p.ok('staff', 'documents.list', { clientId: alder })
    expect(list.documents.map((d) => d.fileName)).toEqual(['Accounts 2026 (2).pdf', 'Accounts 2026.pdf.bak', 'Accounts 2026.pdf'])
    expect(list).toMatchObject({ folder: join(p.paths.documents, 'CL0001'), canDelete: false, totalBytes: 12 + 8 + 15 })
    expect(list.documents[0]).toMatchObject({ addedBy: { id: staff.id }, category: 'general', categoryLabel: 'General', extension: 'pdf', can: { change: true, delete: false } })
    expect(p.audit('documents.add')[0].summary).toBe('Stored the document “Accounts 2026.pdf” for Alder Bakeries Ltd')
    // The dialog, cancelled, adds nothing; chosen files are copied in.
    p.platform.chosen = null
    expect(await p.ok('staff', 'documents.add', { clientId: alder })).toEqual({ added: [], skipped: [], cancelled: true })
    p.platform.chosen = [file('letter.docx')]
    expect((await p.ok('staff', 'documents.add', { clientId: alder, category: 'engagement' })).added[0]).toMatchObject({ fileName: 'letter.docx', category: 'engagement' })
    expect((await p.refused('staff', 'documents.add', { clientId: cedar })).code).toBe('forbidden')
    expect(p.db.prepare('SELECT COUNT(*) AS n FROM documents WHERE client_id = ?').get(cedar)).toEqual({ n: 0 })
  })

  it('refuses files named in the request itself, before the dialog is asked or any file is looked at', async () => {
    const outside = file('Made-up payroll.csv', 'never to be stored')
    // Were the dialog asked, it would answer with this file: it must not be stored either.
    p.platform.chosen = [file('Made-up letter.pdf')]
    const asked = vi.spyOn(p.platform, 'chooseDocuments')
    const audited = (): unknown => p.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get()
    const before = audited()
    // Cast: the contract no longer has `paths`, but a compromised screen could still send it.
    const sent = { clientId: alder, paths: [outside] } as unknown as { clientId: number }
    expect(await p.refused('staff', 'documents.add', sent)).toMatchObject({ code: 'invalid', field: 'paths' })
    expect(asked).not.toHaveBeenCalled()
    expect(p.db.prepare('SELECT COUNT(*) AS n FROM documents').get()).toEqual({ n: 0 })
    expect(existsSync(join(p.paths.documents, 'CL0001'))).toBe(false)
    expect(audited()).toEqual(before)
  })

  it('opens documents with their own app, shows other types in their folder, and never a file outside the folder', async () => {
    p.platform.chosen = [file('a.pdf'), file('setup.exe')]
    const [pdf, exe] = (await p.ok('staff', 'documents.add', { clientId: alder })).added
    expect(await p.ok('staff', 'documents.open', { id: pdf.id })).toEqual({ shownInFolder: false })
    // Opened as a decrypted, read-only copy under its own name in a private temporary folder, never the stored file.
    const [copy] = p.platform.openedPaths
    expect(basename(copy)).toBe('a.pdf')
    expect(isInside(tmpdir(), copy)).toBe(true)
    expect(isInside(p.paths.root, copy)).toBe(false)
    expect(readFileSync(copy, 'utf8')).toBe('contents')
    if (process.platform !== 'win32') {
      expect(statSync(copy).mode & 0o222).toBe(0)
      expect(statSync(dirname(copy)).mode & 0o077).toBe(0)
    }
    expect(await p.ok('staff', 'documents.open', { id: exe.id })).toEqual({ shownInFolder: true })
    expect(basename(p.platform.shown[0])).toBe('setup.exe')
    expect(readFileSync(p.platform.shown[0], 'utf8')).toBe('contents')
    await p.ok('staff', 'documents.showInFolder', { id: pdf.id })
    expect(p.platform.shown).toHaveLength(2)
    expect(readFileSync(p.platform.shown[1], 'utf8')).toBe('contents')
    // The copies are removed after use: not before their time, then all of them.
    expect(removeOpenedCopies(OPENED_COPY_LIFETIME_MS)).toBe(0)
    expect(existsSync(copy)).toBe(true)
    expect(removeOpenedCopies(OPENED_COPY_LIFETIME_MS, Date.now() + OPENED_COPY_LIFETIME_MS)).toBe(3)
    expect(existsSync(dirname(copy))).toBe(false)
    expect(existsSync(p.platform.shown[0])).toBe(false)
    await p.ok('staff', 'documents.openFolder', { clientId: alder })
    expect(p.platform.openedPaths[1]).toBe(join(p.paths.documents, 'CL0001'))
    expect((await p.refused('manager', 'documents.open', { id: pdf.id + 99 })).code).toBe('not_found')
    p.db.prepare("UPDATE documents SET rel_path = '../../database-key.json' WHERE id = ?").run(pdf.id)
    expect((await p.refused('partner', 'documents.open', { id: pdf.id })).message).toMatch(/isn’t in the app’s documents folder/)
    p.db.prepare("UPDATE documents SET rel_path = 'CL0001/a.pdf' WHERE id = ?").run(pdf.id)
    rmSync(join(p.paths.documents, 'CL0001', 'a.pdf'))
    expect((await p.refused('staff', 'documents.open', { id: pdf.id })).message).toMatch(/missing from the documents folder/)
    expect((await p.ok('staff', 'documents.list', { clientId: alder })).documents.find((d) => d.id === pdf.id)?.present).toBe(false)
  })

  it.runIf(process.platform === 'win32')('gives Office a copy marked as from the internet, so it opens in Protected View', async () => {
    p.platform.chosen = [file('Budget.xlsm', 'cells')]
    const [xlsm] = (await p.ok('staff', 'documents.add', { clientId: alder })).added
    expect(await p.ok('staff', 'documents.open', { id: xlsm.id })).toEqual({ shownInFolder: false })
    const [copy] = p.platform.openedPaths
    expect(readFileSync(`${copy}:Zone.Identifier`, 'utf8')).toBe(INTERNET_ZONE)
    expect(readFileSync(copy, 'utf8')).toBe('cells')
  })

  it('marks every copy it opens or shows in its folder as from the internet, on Windows', async () => {
    p.platform.chosen = [file('Budget.xlsm', 'cells'), file('setup.exe')]
    const [xlsm, exe] = (await p.ok('staff', 'documents.add', { clientId: alder })).added
    await asOnWindows(async () => {
      expect(await p.ok('staff', 'documents.open', { id: xlsm.id })).toEqual({ shownInFolder: false })
      expect(await p.ok('staff', 'documents.open', { id: exe.id })).toEqual({ shownInFolder: true })
      await p.ok('staff', 'documents.showInFolder', { id: xlsm.id })
    })
    const copies = [...p.platform.openedPaths, ...p.platform.shown]
    expect(copies.map((c) => basename(c))).toEqual(['Budget.xlsm', 'setup.exe', 'Budget.xlsm'])
    for (const copy of copies) expect(readFileSync(`${copy}:Zone.Identifier`, 'utf8')).toBe(INTERNET_ZONE)
    // Marked before it was made read-only, and holding what was stored.
    expect(readFileSync(copies[0], 'utf8')).toBe('cells')
    if (process.platform !== 'win32') expect(statSync(copies[0]).mode & 0o222).toBe(0)
    // The mark goes with its copy.
    removeOpenedCopies()
    for (const copy of copies) expect(existsSync(dirname(copy))).toBe(false)
  })

  it.runIf(process.platform === 'linux')('refuses to open a copy that can’t be marked, leaving no copy behind and handing nothing on', async () => {
    const doc = storeGeneratedDocument(p.db, partner, { clientId: alder, fileName: 'Budget.xlsm', content: 'cells', category: 'accounts' }, p.paths.documents, new Date())
    // 245 bytes: within Linux's 255-byte limit for the copy's own name, but not for its mark's name beside it (261), so writing the mark fails.
    const long = `${'é'.repeat(120)}.xlsm`
    p.db.prepare('UPDATE documents SET file_name = ? WHERE id = ?').run(long, doc.id)
    const refused = await asOnWindows(() => p.refused('staff', 'documents.open', { id: doc.id }))
    expect(refused.code).toBe('unavailable')
    expect(refused.message).toBe(`“${long}” wasn’t opened: Windows couldn’t mark its copy as from the internet, which is what makes Office open it in Protected View. Try again in a moment.`)
    expect((await asOnWindows(() => p.refused('staff', 'documents.showInFolder', { id: doc.id }))).code).toBe('unavailable')
    expect(p.platform.openedPaths).toEqual([])
    expect(p.platform.shown).toEqual([])
    // Each copy's folder was removed with it.
    const left = readdirSync(tmpdir()).filter((n) => n.startsWith('aeterna-opened-') && existsSync(join(tmpdir(), n, long)))
    expect(left).toEqual([])
    // The stored file is untouched: as itself, it still opens.
    p.db.prepare("UPDATE documents SET file_name = 'Budget.xlsm' WHERE id = ?").run(doc.id)
    expect(await asOnWindows(() => p.ok('staff', 'documents.open', { id: doc.id }))).toEqual({ shownInFolder: false })
    expect(readFileSync(`${p.platform.openedPaths[0]}:Zone.Identifier`, 'utf8')).toBe(INTERNET_ZONE)
  })

  it('renames (moving the file), recategorises and notes a document, and only a partner deletes one', async () => {
    p.platform.chosen = [file('scan.jpg', 'pixels'), file('other.jpg')]
    const [doc] = (await p.ok('staff', 'documents.add', { clientId: alder })).added
    const renamed = await p.ok('staff', 'documents.update', { id: doc.id, values: { fileName: 'Passport - Jo Alder.jpg', category: 'identity', note: 'Expires 2031' } })
    expect(renamed).toMatchObject({ fileName: 'Passport - Jo Alder.jpg', category: 'identity', categoryLabel: 'Identity (AML)', note: 'Expires 2031', present: true })
    expect(await storedText(join(p.paths.documents, 'CL0001', 'Passport - Jo Alder.jpg'))).toBe('pixels')
    expect(existsSync(join(p.paths.documents, 'CL0001', 'scan.jpg'))).toBe(false)
    expect(p.audit('documents.update')[0].summary).toBe('Changed the name, category, note of the document “scan.jpg” for Alder Bakeries Ltd')
    expect((await p.refused('staff', 'documents.update', { id: doc.id, values: { fileName: 'other.jpg' } })).code).toBe('conflict')
    expect((await p.refused('staff', 'documents.update', { id: doc.id, values: { fileName: '   ' } })).field).toBe('fileName')
    expect((await p.refused('staff', 'documents.update', { id: doc.id, values: { category: 'secret' as never } })).field).toBe('category')
    expect((await p.refused('staff', 'documents.delete', { id: doc.id })).message).toMatch(/Only a partner/)
    expect((await p.refused('manager', 'documents.delete', { id: doc.id })).code).toBe('forbidden')
    // Documents are records the practice must keep: the client can't be deleted while it has any.
    const check = await p.ok('partner', 'clients.deleteCheck', { id: alder })
    expect(check.canDelete).toBe(false)
    expect(check.blockers.map((b) => b.label)).toContain('2 documents')
    expect(personLinks(p.db, staff.id).map((l) => l.label)).toContain('2 documents they stored')
    await p.ok('partner', 'documents.delete', { id: doc.id })
    expect(existsSync(join(p.paths.documents, 'CL0001', 'Passport - Jo Alder.jpg'))).toBe(false)
    expect((await p.ok('partner', 'documents.list', { clientId: alder })).documents).toHaveLength(1)
    expect(p.audit('documents.delete')[0]).toMatchObject({ actor_name: partner.name, summary: 'Deleted the document “Passport - Jo Alder.jpg” for Alder Bakeries Ltd' })
    expect((await p.refused('partner', 'documents.delete', { id: doc.id })).code).toBe('not_found')
  })

  it('brings documents left in an earlier build’s folder into this one, once, copying never moving', async () => {
    const earlier = mkdtempSync(join(tmpdir(), 'aeterna-earlier-'))
    mkdirSync(join(earlier, 'documents', 'CL0001'), { recursive: true })
    writeFileSync(join(earlier, 'documents', 'CL0001', 'return.pdf'), 'the return')
    writeFileSync(join(earlier, 'documents', 'CL0001', 'letter.pdf'), 'the old letter')
    p.platform.chosen = [file('letter.pdf', 'a newer, different letter')]
    const [kept] = (await p.ok('staff', 'documents.add', { clientId: alder })).added
    const add = p.db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes) VALUES (?, ?, ?, 'general', ?)")
    add.run(alder, 'return.pdf', 'CL0001/return.pdf', 10)
    add.run(alder, 'gone.pdf', 'CL0001/gone.pdf', 5)
    // A record pointing at a name now used by a different file in this folder.
    add.run(alder, 'letter.pdf', 'CL0001/letter (old).pdf', 14)
    rmSync(join(p.paths.documents, 'CL0001', 'letter (old).pdf'), { force: true })
    try {
      expect(await bringDocumentsIn(p.db, p.paths.documents, ['', earlier, p.paths.root], documentKeys(TEST_DB_KEY))).toEqual({ present: 1, copied: 2, missing: 1, failed: [] })
      const paths = (p.db.prepare('SELECT rel_path FROM documents ORDER BY id').all() as Array<{ rel_path: string }>).map((r) => r.rel_path)
      expect(kept.fileName).toBe('letter.pdf')
      expect(paths).toEqual(['CL0001/letter.pdf', 'CL0001/return.pdf', 'CL0001/gone.pdf', 'CL0001/letter (old).pdf'])
      // Stored encrypted at rest, like a document added here; no working file left behind.
      expect(readFileSync(join(p.paths.documents, 'CL0001', 'return.pdf')).includes(Buffer.from('the return'))).toBe(false)
      expect(await storedText(join(p.paths.documents, 'CL0001', 'return.pdf'))).toBe('the return')
      expect(readdirSync(join(p.paths.documents, 'CL0001')).filter((n) => n.endsWith('.partial'))).toEqual([])
      // Found by its name in the client's folder, and kept under the name recorded: never on top of the different file.
      expect(await storedText(join(p.paths.documents, 'CL0001', 'letter (old).pdf'))).toBe('the old letter')
      expect(await storedText(join(p.paths.documents, 'CL0001', 'letter.pdf'))).toBe('a newer, different letter')
      expect(existsSync(join(earlier, 'documents', 'CL0001', 'return.pdf'))).toBe(true)
      expect(p.audit('documents.broughtIn')).toHaveLength(2)
      // The next start finds nothing more to do.
      expect(await bringDocumentsIn(p.db, p.paths.documents, [earlier], documentKeys(TEST_DB_KEY))).toEqual({ present: 3, copied: 0, missing: 1, failed: [] })
    } finally {
      rmSync(earlier, { recursive: true, force: true })
    }
  })

  it('leaves out a document brought in that can’t be stored encrypted, rather than storing it plain', async () => {
    const earlier = mkdtempSync(join(tmpdir(), 'aeterna-earlier-'))
    const dir = join(earlier, 'documents', 'CL0001')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'plain.pdf'), 'a plain letter')
    // Encrypted by an earlier build under this database's key, and under another one.
    const sealed = join(inbox, 'sealed.pdf')
    writeFileSync(sealed, 'already encrypted')
    await encryptFile(documentKeys(TEST_DB_KEY), 'stored', sealed, join(dir, 'same-key.pdf'))
    await encryptFile(documentKeys('ab'.repeat(32)), 'stored', sealed, join(dir, 'other-key.pdf'))
    const add = p.db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes) VALUES (?, ?, ?, 'general', ?)")
    add.run(alder, 'plain.pdf', 'CL0001/plain.pdf', 14)
    add.run(alder, 'same-key.pdf', 'CL0001/same-key.pdf', 17)
    const otherId = Number(add.run(alder, 'other-key.pdf', 'CL0001/other-key.pdf', 17).lastInsertRowid)
    const here = (name: string): string => join(p.paths.documents, 'CL0001', name)
    try {
      // No key: nothing is copied in plain; each found file is listed with the reason.
      const without = await bringDocumentsIn(p.db, p.paths.documents, [earlier], null)
      expect(without).toMatchObject({ present: 0, copied: 0, missing: 0 })
      expect(without.failed.map((f) => f.fileName)).toEqual(['plain.pdf', 'same-key.pdf', 'other-key.pdf'])
      expect(without.failed[0].reason).toMatch(/database key/)
      expect(existsSync(here('plain.pdf'))).toBe(false)
      expect(p.audit('documents.broughtIn')).toHaveLength(0)
      // With the key: the plain file is encrypted, the one encrypted under this key is copied as it is, the other is left out.
      const r = await bringDocumentsIn(p.db, p.paths.documents, [earlier], documentKeys(TEST_DB_KEY))
      expect(r).toMatchObject({ present: 0, copied: 2, missing: 0 })
      expect(r.failed).toEqual([{ id: otherId, fileName: 'other-key.pdf', reason: expect.stringMatching(/different database key/) as unknown as string }])
      expect(await storedText(here('plain.pdf'))).toBe('a plain letter')
      expect(readFileSync(here('same-key.pdf')).equals(readFileSync(join(dir, 'same-key.pdf')))).toBe(true)
      expect(await storedText(here('same-key.pdf'))).toBe('already encrypted')
      expect(existsSync(here('other-key.pdf'))).toBe(false)
      expect(readdirSync(join(p.paths.documents, 'CL0001')).filter((n) => n.endsWith('.partial'))).toEqual([])
      expect((p.db.prepare('SELECT rel_path FROM documents WHERE id = ?').get(otherId) as { rel_path: string }).rel_path).toBe('CL0001/other-key.pdf')
      expect(p.audit('documents.broughtIn').map((a) => a.summary?.match(/“(.+?)”/)?.[1])).toEqual(['plain.pdf', 'same-key.pdf'])
    } finally {
      rmSync(earlier, { recursive: true, force: true })
    }
  })

  it('stores a file the app made encrypted, and refuses to open a stored file changed outside the app', async () => {
    const doc = storeGeneratedDocument(p.db, partner, { clientId: alder, fileName: 'VAT return receipt 2026-03-31.txt', content: 'Form bundle number: 123', category: 'vat' }, p.paths.documents, new Date())
    const path = join(p.paths.documents, 'CL0001', 'VAT return receipt 2026-03-31.txt')
    expect(doc.sizeBytes).toBe(23)
    expect(readFileSync(path).includes(Buffer.from('Form bundle number'))).toBe(false)
    expect(await storedText(path)).toBe('Form bundle number: 123')
    await p.ok('staff', 'documents.open', { id: doc.id })
    expect(readFileSync(p.platform.openedPaths[0], 'utf8')).toBe('Form bundle number: 123')
    // A byte changed in the stored file: refused, and no copy is left behind.
    const bytes = readFileSync(path)
    bytes[bytes.length - 1] ^= 1
    writeFileSync(path, bytes)
    expect((await p.refused('staff', 'documents.open', { id: doc.id })).message).toMatch(/changed or damaged outside the app/)
    expect(p.platform.openedPaths).toHaveLength(1)
  })

  it('opens a plain file stored by an earlier version where it is, until start-up converts it', async () => {
    mkdirSync(join(p.paths.documents, 'CL0001'), { recursive: true })
    writeFileSync(join(p.paths.documents, 'CL0001', 'old.pdf'), 'plain')
    const id = Number(p.db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes) VALUES (?, 'old.pdf', 'CL0001/old.pdf', 'general', 5)").run(alder).lastInsertRowid)
    await p.ok('staff', 'documents.open', { id })
    expect(p.platform.openedPaths).toEqual([join(p.paths.documents, 'CL0001', 'old.pdf')])
  })
})

describe('documents at rest in a real installation', () => {
  afterEach(() => {
    cleanUp()
    removeOpenedCopies()
  })

  it('are encrypted under the key file’s database key, and come back from a backup still opening with it', async () => {
    const p = installation()
    const partner = actorFor('partner')
    const clientId = (p.db.prepare("SELECT id FROM clients WHERE code = 'CL0001'").get() as { id: number }).id
    const now = new Date('2026-10-12T09:00:00Z')
    const doc = storeGeneratedDocument(p.db, partner, { clientId, fileName: 'Engagement letter.txt', content: 'THE ENGAGEMENT LETTER', category: 'engagement' }, p.paths.documents, now)
    const path = join(p.paths.documents, 'CL0001', 'Engagement letter.txt')
    expect(doc.sizeBytes).toBe(21)
    expect(readFileSync(path).includes(Buffer.from('ENGAGEMENT'))).toBe(false)
    expect(await storedText(path, KEY)).toBe('THE ENGAGEMENT LETTER')
    const made = await makeBackup(
      { db: p.db, dbPath: p.paths.database, docsDir: p.paths.documents, workDir: join(p.paths.root, 'backup-work'), databaseKey: KEY, appVersion: '1.0.0-test', fileName: namedFor('Alder & Birch LLP'), now: () => now },
      join(p.paths.root, 'backups'),
      { kind: 'manual', actor: partner, note: null }
    )
    rmSync(path)
    await stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: partner, now: new Date('2026-10-13T07:59:00Z') })
    p.close()
    expect(applyPendingRestore({ root: p.paths.root, database: p.paths.database, keyFile: p.paths.keyFile, documents: p.paths.documents }, new Date('2026-10-13T08:00:00Z'))).toMatchObject({ restored: true })
    expect(readFileSync(path).includes(Buffer.from('ENGAGEMENT'))).toBe(false)
    expect(await storedText(path, KEY)).toBe('THE ENGAGEMENT LETTER')
  })
})

describe('the start-up step holds the database (P9.25a; 07 §53.9, §53.11)', () => {
  /** Where Electron's app says appData is; null makes getPath fail. */
  const electron: { appData: string | null } = { appData: null }
  let log: ReturnType<typeof createMemoryLogger>
  let idle: Array<{ templates: number; broughtIn: number; lines: number }>
  let stopIdle: () => void

  /** A real installation with one built-in template missing and one document left in an earlier build's folder. */
  const installed = (): ReturnType<typeof installation> => {
    const p = installation()
    p.db.prepare("DELETE FROM email_templates WHERE key = 'general_update'").run()
    const clientId = (p.db.prepare("SELECT id FROM clients WHERE code = 'CL0001'").get() as { id: number }).id
    p.db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes) VALUES (?, 'letter.pdf', 'CL0001/letter.pdf', 'general', 14)").run(clientId)
    const appData = mkdtempSync(join(tmpdir(), 'aeterna-appdata-'))
    const dir = join(appData, LEGACY_DATA_FOLDERS[0], 'documents', 'CL0001')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'letter.pdf'), 'the old letter')
    electron.appData = appData
    // Only the comms domain's jobs, so nothing else runs on the pretend clock.
    clearHandlers()
    clearJobs()
    registerCommsHandlers()
    // Prepared now, so counting at the release isn't one of the step's own reads.
    const audited = p.db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?')
    const count = (action: string): number => (audited.get(action) as { n: number }).n
    stopIdle = onIdle(() => idle.push({ templates: count('templates.seed'), broughtIn: count('documents.broughtIn'), lines: log.lines.length }))
    startJobs({ db: p.db, log, now: () => new Date('2026-10-27T10:00:00Z'), emit: () => undefined })
    return p
  }
  const said = (level: string, text: string): boolean => log.lines.some((line) => line.includes(` ${level} [${STARTUP_STEP.name}] ${text}`))
  const stepLines = (): string[] => log.lines.filter((line) => line.includes(`[${STARTUP_STEP.name}]`))

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    vi.doMock('electron', () => ({
      app: {
        getPath: (name: string): string => {
          if (name !== 'appData' || electron.appData === null) throw new Error('appData isn’t known')
          return electron.appData
        }
      }
    }))
    log = createMemoryLogger()
    idle = []
    stopIdle = () => undefined
  })
  afterEach(() => {
    stopIdle()
    clearJobs()
    clearHandlers()
    vi.doUnmock('electron')
    vi.useRealTimers()
    if (electron.appData) rmSync(electron.appData, { recursive: true, force: true })
    electron.appData = null
    cleanUp()
  })

  it('holds it from its first read to its last write, and does and logs what it did before', async () => {
    const p = installed()
    const during: string[][] = []
    const prepare = p.db.prepare.bind(p.db)
    vi.spyOn(p.db, 'prepare').mockImplementation((sql: string) => {
      during.push(holdNames())
      return prepare(sql)
    })
    vi.advanceTimersByTime(STARTUP_STEP.runAfterMs - 1)
    expect(during).toEqual([])
    vi.advanceTimersByTime(1)
    // The templates were added at once; the documents are still being brought in, under the same hold.
    expect(holdNames()).toEqual([STARTUP_STEP.name])
    expect(said('INFO', 'Built-in templates added: 1.')).toBe(true)
    await vi.waitFor(() => expect(holdCount()).toBe(0))
    expect(during.length).toBeGreaterThan(0)
    expect(during.every((names) => names.length === 1 && names[0] === STARTUP_STEP.name)).toBe(true)
    // Released once, after the last write and the last line.
    expect(idle).toEqual([{ templates: 1, broughtIn: 1, lines: log.lines.length }])
    expect(stepLines().map((line) => line.replace(/^\S+ /, ''))).toEqual([
      `INFO [${STARTUP_STEP.name}] Built-in templates added: 1.`,
      `INFO [${STARTUP_STEP.name}] Documents: 0 in place, 1 brought in from an earlier folder, 0 missing, 0 left out.`
    ])
    expect(await storedText(join(p.paths.documents, 'CL0001', 'letter.pdf'), KEY)).toBe('the old letter')
    expect(log.lines.filter((line) => line.includes(' ERROR ') || line.includes(' WARN '))).toEqual([])
  })

  it('lets go when adding the templates fails, logging it as before and leaving the documents alone', async () => {
    const p = installed()
    const prepare = p.db.prepare.bind(p.db)
    vi.spyOn(p.db, 'prepare').mockImplementation((sql: string) => {
      if (sql.includes('email_templates')) throw new Error('disk I/O error')
      return prepare(sql)
    })
    vi.advanceTimersByTime(STARTUP_STEP.runAfterMs)
    await vi.waitFor(() => expect(holdCount()).toBe(0))
    expect(idle).toEqual([{ templates: 0, broughtIn: 0, lines: log.lines.length }])
    expect(stepLines()).toHaveLength(1)
    expect(said('ERROR', 'The comms start-up check failed. Error: disk I/O error')).toBe(true)
    expect(existsSync(join(p.paths.documents, 'CL0001', 'letter.pdf'))).toBe(false)
  })

  it('lets go when the documents can’t be looked for, logging it as before', async () => {
    installed()
    electron.appData = null
    vi.advanceTimersByTime(STARTUP_STEP.runAfterMs)
    await vi.waitFor(() => expect(holdCount()).toBe(0))
    expect(idle).toEqual([{ templates: 1, broughtIn: 0, lines: log.lines.length }])
    expect(stepLines()).toHaveLength(2)
    expect(said('INFO', 'Built-in templates added: 1.')).toBe(true)
    expect(said('WARN', 'Documents from an earlier build couldn’t be looked for. Error: appData isn’t known')).toBe(true)
  })

  /** A copy folder left by an earlier run, with no note, last changed more than a day ago (P9.73w). */
  const staleCopy = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'aeterna-edit-'))
    writeFileSync(join(dir, 'Left open.docx'), 'old')
    const then = new Date(Date.now() - EDITED_COPY_LIFETIME_MS - 60_000)
    utimesSync(dir, then, then)
    return dir
  }
  /** Runs the step with process.platform as `platform`. */
  const runStepOn = async (platform: NodeJS.Platform): Promise<void> => {
    const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
    Object.defineProperty(process, 'platform', { ...real, value: platform })
    try {
      vi.advanceTimersByTime(STARTUP_STEP.runAfterMs)
      await vi.waitFor(() => expect(holdCount()).toBe(0))
    } finally {
      Object.defineProperty(process, 'platform', real)
    }
  }

  it('on a Mac also removes the copies opened to edit more than a day ago (P9.73w)', async () => {
    const stale = staleCopy()
    try {
      installed()
      await runStepOn('darwin')
      expect(existsSync(stale)).toBe(false)
      expect(log.lines.some((line) => /INFO \[comms\.startup\] Copies opened to edit more than a day ago removed: [1-9]\d*\.$/.test(line))).toBe(true)
      expect(log.lines.filter((line) => line.includes(' ERROR ') || line.includes(' WARN '))).toEqual([])
    } finally {
      rmSync(stale, { recursive: true, force: true })
      forgetEditedCopies()
    }
  })

  it('on Windows leaves the copies opened to edit alone and logs as before (P9.73w)', async () => {
    const stale = staleCopy()
    try {
      installed()
      await runStepOn('win32')
      expect(existsSync(stale)).toBe(true)
      expect(stepLines().map((line) => line.replace(/^\S+ /, ''))).toEqual([
        `INFO [${STARTUP_STEP.name}] Built-in templates added: 1.`,
        `INFO [${STARTUP_STEP.name}] Documents: 0 in place, 1 brought in from an earlier folder, 0 missing, 0 left out.`
      ])
    } finally {
      rmSync(stale, { recursive: true, force: true })
    }
  })

  it('is cancelled by a stop before its 5 seconds, and takes no hold', () => {
    const p = installed()
    vi.advanceTimersByTime(STARTUP_STEP.runAfterMs - 1)
    stopJobs()
    vi.advanceTimersByTime(60_000)
    expect(holdCount()).toBe(0)
    expect(idle).toEqual([])
    expect(stepLines()).toEqual([])
    expect(p.db.prepare("SELECT COUNT(*) AS n FROM email_templates WHERE key = 'general_update'").get()).toEqual({ n: 0 })
  })
})

/**
 * A stand-in for what mac-documents.ts asks of Electron: it records each call,
 * gives an icon named after the file's extension, and keeps each drag started.
 */
interface MacStandIn extends MacDocumentsShell {
  calls: string[]
  drags: Array<{ senderId: number; file: string; icon: MacIcon }>
  /** The icon the Mac gives next is empty. */
  emptyIcon: boolean
  /** The window that asked has gone. */
  senderGone: boolean
}

function macStandIn(): MacStandIn {
  const mac: MacStandIn = {
    calls: [],
    drags: [],
    emptyIcon: false,
    senderGone: false,
    async fileIcon(path) {
      mac.calls.push(`fileIcon ${path}`)
      const empty = mac.emptyIcon
      return { isEmpty: () => empty, toDataURL: () => (empty ? 'data:image/png;base64,' : `data:image/png;base64,${Buffer.from(`icon ${extname(path)}`).toString('base64')}`) }
    },
    async sender(senderId) {
      mac.calls.push(`sender ${senderId}`)
      if (mac.senderGone) return null
      return { startDrag: (item) => void mac.drags.push({ senderId, ...item }) }
    }
  }
  return mac
}

describe('stored documents on a Mac (P9.73)', () => {
  let p: Practice
  let alder: number
  let cedar: number
  let inbox: string
  let mac: MacStandIn
  let deps: DocumentDeps
  const file = (name: string, text = 'contents'): string => {
    const path = join(inbox, name)
    writeFileSync(path, text)
    return path
  }
  const stored = async (name: string, text: string, clientId = alder): Promise<number> => {
    p.platform.chosen = [file(name, text)]
    return (await p.ok('partner', 'documents.add', { clientId })).added[0].id
  }
  beforeEach(async () => {
    setDocumentsKey(TEST_DB_KEY)
    p = practice()
    inbox = mkdtempSync(join(tmpdir(), 'aeterna-inbox-'))
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
    mac = macStandIn()
    setMacDocumentsShell(mac, 'darwin')
    deps = { documentsRoot: p.paths.documents, dataRoot: p.paths.root, platform: p.platform }
  })
  afterEach(() => {
    setMacDocumentsShell(null)
    forgetIcons()
    p.close()
    rmSync(inbox, { recursive: true, force: true })
    setCommsPlatform(null)
    removeOpenedCopies()
    setDocumentsKey(undefined)
  })

  it('drags a stored document out as the read-only copy an opening makes, with the Mac’s icon for its kind, never the stored file', async () => {
    const id = await stored('Accounts 2026.pdf', 'the accounts')
    await dragStoredDocument(p.db, staff, { id }, deps, 7)
    expect(mac.drags).toHaveLength(1)
    const [drag] = mac.drags
    expect(drag.senderId).toBe(7)
    expect(basename(drag.file)).toBe('Accounts 2026.pdf')
    expect(isInside(tmpdir(), drag.file)).toBe(true)
    expect(isInside(p.paths.root, drag.file)).toBe(false)
    expect(readFileSync(drag.file, 'utf8')).toBe('the accounts')
    if (process.platform !== 'win32') {
      expect(statSync(drag.file).mode & 0o222).toBe(0)
      expect(statSync(dirname(drag.file)).mode & 0o077).toBe(0)
    }
    expect(mac.calls).toEqual(['sender 7', `fileIcon ${drag.file}`])
    expect(drag.icon.isEmpty()).toBe(false)
    // The same copy as documents.open's: removed with the others, after its half hour.
    expect(removeOpenedCopies(OPENED_COPY_LIFETIME_MS, Date.now() + OPENED_COPY_LIFETIME_MS)).toBe(1)
    expect(existsSync(drag.file)).toBe(false)
    // Opening is unchanged by it: the copy handed to the app holds what was stored.
    expect(await p.ok('staff', 'documents.open', { id })).toEqual({ shownInFolder: false })
    expect(readFileSync(p.platform.openedPaths[0], 'utf8')).toBe('the accounts')
  })

  it('drags a plain document from an earlier version out as a read-only copy too, never the stored file (P9.73u)', async () => {
    setDocumentsKey(null)
    const id = await stored('Old letter.pdf', 'stored in plain')
    const storedFile = join(p.paths.documents, (p.db.prepare('SELECT rel_path FROM documents WHERE id = ?').get(id) as { rel_path: string }).rel_path)
    expect(readFileSync(storedFile, 'utf8')).toBe('stored in plain')
    await dragStoredDocument(p.db, staff, { id }, deps, 7)
    expect(mac.drags).toHaveLength(1)
    const [drag] = mac.drags
    expect(drag.file).not.toBe(storedFile)
    expect(basename(drag.file)).toBe('Old letter.pdf')
    expect(basename(dirname(drag.file)).startsWith('aeterna-opened-')).toBe(true)
    expect(isInside(p.paths.root, drag.file)).toBe(false)
    expect(readFileSync(drag.file, 'utf8')).toBe('stored in plain')
    if (process.platform !== 'win32') {
      expect(statSync(drag.file).mode & 0o222).toBe(0)
      expect(statSync(dirname(drag.file)).mode & 0o077).toBe(0)
    }
    // Removed with the opened copies after its half hour; the stored file stays as it was.
    expect(removeOpenedCopies(OPENED_COPY_LIFETIME_MS, Date.now() + OPENED_COPY_LIFETIME_MS)).toBe(1)
    expect(existsSync(drag.file)).toBe(false)
    expect(readFileSync(storedFile, 'utf8')).toBe('stored in plain')
    // documents.open still hands a plain file over where it is, as before.
    expect(await p.ok('staff', 'documents.open', { id })).toEqual({ shownInFolder: false })
    expect(p.platform.openedPaths).toEqual([storedFile])
  })

  it('drags only a document the person may see, still in the documents folder, from a window still open', async () => {
    const theirs = await stored('Cedar budget.xlsx', 'cells', cedar)
    await expect(dragStoredDocument(p.db, staff, { id: theirs }, deps, 7)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(dragStoredDocument(p.db, staff, { id: theirs + 99 }, deps, 7)).rejects.toMatchObject({ code: 'not_found' })
    await expect(dragStoredDocument(p.db, staff, {}, deps, 7)).rejects.toMatchObject({ code: 'invalid', field: 'id' })
    const id = await stored('a.pdf', 'pages')
    p.db.prepare("UPDATE documents SET rel_path = '../../database-key.json' WHERE id = ?").run(id)
    await expect(dragStoredDocument(p.db, partner, { id }, deps, 7)).rejects.toMatchObject({ code: 'conflict' })
    p.db.prepare("UPDATE documents SET rel_path = 'CL0001/a.pdf' WHERE id = ?").run(id)
    rmSync(join(p.paths.documents, 'CL0001', 'a.pdf'))
    await expect(dragStoredDocument(p.db, staff, { id }, deps, 7)).rejects.toMatchObject({ code: 'not_found', message: expect.stringMatching(/missing from the documents folder/) })
    const other = await stored('b.pdf', 'pages')
    mac.senderGone = true
    await expect(dragStoredDocument(p.db, staff, { id: other }, deps, 7)).rejects.toMatchObject({ code: 'unavailable' })
    mac.senderGone = false
    mac.emptyIcon = true
    await expect(dragStoredDocument(p.db, staff, { id: other }, deps, 7)).rejects.toMatchObject({ code: 'unavailable' })
    expect(mac.drags).toEqual([])
  })

  it('gives the Mac’s icon for a kind of file by its extension alone, kept for the run, decrypting nothing', async () => {
    const pdf = await iconFor('pdf')
    expect(pdf).toBe(`data:image/png;base64,${Buffer.from('icon .pdf').toString('base64')}`)
    expect(await iconFor('.PDF')).toBe(pdf)
    expect(await iconFor('docx')).not.toBe(pdf)
    expect(mac.calls).toEqual(['fileIcon x.pdf', 'fileIcon x.docx'])
    for (const bad of ['', '../key', 'a/b', 'p d f', 'abcdefghijk', 3, null]) await expect(iconFor(bad)).rejects.toMatchObject({ code: 'invalid' })
    mac.emptyIcon = true
    expect(await iconFor('heic')).toBe('')
    expect(mac.calls).toHaveLength(3)
    expect(p.platform.openedPaths).toEqual([])
  })

  it('refuses on Windows, and anywhere but a Mac, before anything is read or Electron is asked', async () => {
    const id = await stored('Accounts 2026.pdf', 'the accounts')
    const source: DragSource = { startDrag: () => void mac.drags.push({ senderId: 0, file: '', icon: { isEmpty: () => true, toDataURL: () => '' } }) }
    const tries = (): Array<Promise<unknown>> => [dragStoredDocument(p.db, staff, { id }, deps, 7), dragDocument(source, join(inbox, 'x.pdf')), iconFor('pdf')]
    setMacDocumentsShell(mac, 'win32')
    for (const t of tries()) await expect(t).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
    // Off a Mac with Electron itself in place (null), the same, before Electron is loaded.
    if (process.platform !== 'darwin') {
      setMacDocumentsShell(null)
      for (const t of tries()) await expect(t).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
    }
    expect(mac.calls).toEqual([])
    expect(mac.drags).toEqual([])
  })
})

describe('pasting into a client’s documents on a Mac (P9.73a)', () => {
  let p: Practice
  let alder: number
  let cedar: number
  let inbox: string
  let mac: MacStandIn
  let clipboard: ClipboardItem
  let reads: number
  let deps: DocumentDeps
  const file = (name: string, text = 'contents'): string => {
    const path = join(inbox, name)
    writeFileSync(path, text)
    return path
  }
  const paste = (req: unknown, actor = staff): Promise<{ id: number; fileName: string }> => pasteFromClipboard(p.db, actor, req, deps, new Date())
  const storedPath = (id: number): string => join(p.paths.documents, (p.db.prepare('SELECT rel_path FROM documents WHERE id = ?').get(id) as { rel_path: string }).rel_path)
  const counts = (): unknown => p.db.prepare("SELECT (SELECT COUNT(*) FROM documents) AS documents, (SELECT COUNT(*) FROM audit_log WHERE action = 'documents.add') AS audited").get()
  /** Filing folders still holding a file of this name (a folder another test is using holds its own). */
  const leftBehind = (name: string): string[] =>
    readdirSync(tmpdir())
      .filter((d) => d.startsWith('aeterna-filing-'))
      .filter((d) => {
        try {
          return readdirSync(join(tmpdir(), d)).includes(name)
        } catch {
          return false
        }
      })
  beforeEach(async () => {
    setDocumentsKey(TEST_DB_KEY)
    p = practice()
    inbox = mkdtempSync(join(tmpdir(), 'aeterna-inbox-'))
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
    mac = macStandIn()
    setMacDocumentsShell(mac, 'darwin')
    clipboard = { kind: 'none' }
    reads = 0
    deps = {
      documentsRoot: p.paths.documents,
      dataRoot: p.paths.root,
      platform: {
        ...p.platform,
        readClipboardItem: async () => {
          reads += 1
          return clipboard
        }
      }
    }
  })
  afterEach(() => {
    setMacDocumentsShell(null)
    p.close()
    rmSync(inbox, { recursive: true, force: true })
    setCommsPlatform(null)
    setDocumentsKey(undefined)
  })

  it('files a file copied in Finder under the name given, copied in and encrypted like an added one, leaving the original where it was', async () => {
    const source = file('scan 0412.pdf', 'the statement')
    clipboard = { kind: 'file', path: source }
    const doc = await paste({ clientId: alder, name: 'Bank statement March' })
    expect(doc.fileName).toBe('Bank statement March.pdf')
    expect(await storedText(storedPath(doc.id))).toBe('the statement')
    expect(readFileSync(storedPath(doc.id)).includes(Buffer.from('the statement'))).toBe(false)
    expect(readFileSync(source, 'utf8')).toBe('the statement')
    expect(p.db.prepare("SELECT client_id, category, added_by FROM documents WHERE id = ?").get(doc.id)).toEqual({ client_id: alder, category: 'general', added_by: staff.id })
    expect(p.db.prepare("SELECT action, entity_id, client_id FROM audit_log WHERE action = 'documents.add'").all()).toEqual([{ action: 'documents.add', entity_id: String(doc.id), client_id: alder }])
    expect(leftBehind('Bank statement March.pdf')).toEqual([])
    // The same name again is numbered, as the store numbers any name already used.
    expect((await paste({ clientId: alder, name: 'Bank statement March' })).fileName).toBe('Bank statement March (2).pdf')
    // A name that already ends in the file's extension, in any case, keeps it once.
    expect((await paste({ clientId: alder, name: 'Bank statement April.PDF' })).fileName).toBe('Bank statement April.PDF')
    expect(reads).toBe(3)
    expect(mac.calls).toEqual([])
  })

  it('files a picture, such as a screenshot, as PNG', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
    clipboard = { kind: 'image', png }
    const doc = await paste({ clientId: alder, name: '  Letter from HMRC  ' })
    expect(doc.fileName).toBe('Letter from HMRC.png')
    const parts: Buffer[] = []
    await decryptFile(documentKeys(TEST_DB_KEY), 'stored', storedPath(doc.id), (plain) => {
      parts.push(plain)
    })
    expect(Buffer.concat(parts).equals(png)).toBe(true)
    expect(leftBehind('Letter from HMRC.png')).toEqual([])
  })

  it('reads the clipboard only for a client the person may work on, and refuses in the store’s words what the store would', async () => {
    file('kept.pdf', 'x')
    clipboard = { kind: 'file', path: join(inbox, 'kept.pdf') }
    await expect(paste({ clientId: cedar, name: 'Theirs' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(paste({ clientId: cedar + 99, name: 'Nobody’s' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(paste({ name: 'No client' })).rejects.toMatchObject({ code: 'invalid', field: 'clientId' })
    await expect(paste({ clientId: alder })).rejects.toMatchObject({ code: 'invalid', field: 'name' })
    await expect(paste({ clientId: alder, name: 'x'.repeat(161) })).rejects.toMatchObject({ code: 'invalid', field: 'name' })
    await expect(paste(null)).rejects.toMatchObject({ code: 'invalid' })
    expect(reads).toBe(0)
    for (const name of ['/', 'CON']) await expect(paste({ clientId: alder, name })).rejects.toMatchObject({ code: 'invalid', field: 'name', message: 'That name can’t be used for a file.' })
    clipboard = { kind: 'none' }
    await expect(paste({ clientId: alder, name: 'Nothing' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/^There’s nothing to paste/) })
    const folder = join(inbox, 'a folder')
    mkdirSync(folder)
    const big = file('big.pdf', '')
    truncateSync(big, MAX_DOCUMENT_BYTES + 1)
    const own = join(p.paths.root, 'own.pdf')
    writeFileSync(own, 'the app’s')
    const refusals: Array<[ClipboardItem, string]> = [
      [{ kind: 'file', path: join(inbox, 'gone.pdf') }, 'The file can’t be found.'],
      [{ kind: 'file', path: folder }, 'Only files can be stored, not folders or shortcuts.'],
      [{ kind: 'file', path: big }, 'The file is larger than 200 MB.'],
      [{ kind: 'file', path: own }, 'The file is part of the app’s own data, so it can’t be stored as a document.']
    ]
    if (process.platform !== 'win32') {
      const link = join(inbox, 'link.pdf')
      symlinkSync(join(inbox, 'kept.pdf'), link)
      refusals.push([{ kind: 'file', path: link }, 'Only files can be stored, not folders or shortcuts.'])
    }
    for (const [item, message] of refusals) {
      clipboard = item
      await expect(paste({ clientId: alder, name: 'Refused' })).rejects.toMatchObject({ code: 'invalid', message })
    }
    expect(counts()).toEqual({ documents: 0, audited: 0 })
    expect(leftBehind('Refused.pdf')).toEqual([])
    // A platform without the Mac's clipboard reader (any but a Mac's) can't paste.
    deps = { ...deps, platform: p.platform }
    await expect(paste({ clientId: alder, name: 'No reader' })).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
  })

  it('refuses on Windows before the clipboard is read, and leaves Windows’ platform the object it was', async () => {
    clipboard = { kind: 'file', path: file('a.pdf') }
    setMacDocumentsShell(mac, 'win32')
    await expect(paste({ clientId: alder, name: 'A' })).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
    if (process.platform !== 'darwin') {
      setMacDocumentsShell(null)
      await expect(paste({ clientId: alder, name: 'A' })).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
      expect(electronCommsPlatform).toBe(electronCommsPlatformFor('win32'))
    }
    expect(reads).toBe(0)
    expect(counts()).toEqual({ documents: 0, audited: 0 })
    const windows = electronCommsPlatformFor('win32')
    expect(electronCommsPlatformFor('win32')).toBe(windows)
    expect(Object.keys(windows).sort()).toEqual(['chooseDocuments', 'copyToClipboard', 'fetch', 'openBrowser', 'openExternal', 'openPath', 'showInFolder'])
    expect(windows.readClipboardItem).toBeUndefined()
    const macPlatform = electronCommsPlatformFor('darwin')
    expect(typeof macPlatform.readClipboardItem).toBe('function')
    for (const key of Object.keys(windows) as Array<keyof typeof windows>) expect(macPlatform[key]).toBe(windows[key])
  })

  it('reads a copied file’s URL as its path, and nothing else as one', () => {
    const path = join(inbox, 'Bank statement #3 (March).pdf')
    expect(pathOfFileUrl(pathToFileURL(path).href)).toBe(path)
    expect(pathOfFileUrl(`${pathToFileURL(path).href}\0\0`)).toBe(path)
    for (const url of ['', 'https://example.com/a.pdf', 'Users/a.pdf', '/Users/a.pdf', 'file:a.pdf']) expect(pathOfFileUrl(url)).toBeNull()
  })
})

describe('opening a document to edit, and filing the edited copy back, on a Mac (P9.73b)', () => {
  let p: Practice
  let alder: number
  let cedar: number
  let inbox: string
  let mac: MacStandIn
  let deps: DocumentDeps
  const stored = async (name: string, text: string, clientId = alder, category: DocumentCategory = 'general'): Promise<number> => {
    const path = join(inbox, name)
    writeFileSync(path, text)
    p.platform.chosen = [path]
    return (await p.ok('partner', 'documents.add', { clientId, category })).added[0].id
  }
  const storedPath = (id: number): string => join(p.paths.documents, (p.db.prepare('SELECT rel_path FROM documents WHERE id = ?').get(id) as { rel_path: string }).rel_path)
  const added = (): unknown => p.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'documents.add'").get()
  /** The folders of copies opened to edit that hold a file of this name (names are this file's own). */
  const editFolders = (name: string): string[] => readdirSync(tmpdir()).filter((d) => d.startsWith('aeterna-edit-') && existsSync(join(tmpdir(), d, name)))
  const listed = (actor = staff, clientId = alder): ReturnType<typeof editedCopies> => editedCopies(p.db, actor, { clientId }, deps)
  beforeEach(async () => {
    setDocumentsKey(TEST_DB_KEY)
    p = practice()
    inbox = mkdtempSync(join(tmpdir(), 'aeterna-inbox-'))
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
    mac = macStandIn()
    setMacDocumentsShell(mac, 'darwin')
    deps = { documentsRoot: p.paths.documents, dataRoot: p.paths.root, platform: p.platform }
  })
  afterEach(() => {
    forgetEditedCopies({ remove: true })
    setMacDocumentsShell(null)
    p.close()
    rmSync(inbox, { recursive: true, force: true })
    setCommsPlatform(null)
    removeOpenedCopies()
    setDocumentsKey(undefined)
  })

  it('opens a writable copy in its app, marks it edited once saved, and files it back as a new document beside the original', async () => {
    const id = await stored('Accounts 2026.pdf', 'draft accounts', alder, 'accounts')
    const view = await openToEdit(p.db, staff, { id }, deps)
    expect(view).toMatchObject({ documentId: id, clientId: alder, fileName: 'Accounts 2026.pdf', edited: false })
    const [copy] = p.platform.openedPaths
    expect(basename(copy)).toBe('Accounts 2026.pdf')
    expect(basename(dirname(copy)).startsWith('aeterna-edit-')).toBe(true)
    expect(isInside(p.paths.root, copy)).toBe(false)
    expect(readFileSync(copy, 'utf8')).toBe('draft accounts')
    if (process.platform !== 'win32') {
      expect(statSync(copy).mode & 0o777).toBe(0o600)
      expect(statSync(dirname(copy)).mode & 0o077).toBe(0)
    }
    expect(listed()).toEqual([view])
    // Not saved yet: nothing to file back.
    await expect(fileEditedCopy(p.db, staff, { id }, deps, new Date())).rejects.toMatchObject({ code: 'conflict', message: expect.stringMatching(/hasn’t been changed/) })
    // Opening it again opens the same copy.
    expect(await openToEdit(p.db, staff, { id }, deps)).toEqual(view)
    expect(p.platform.openedPaths).toEqual([copy, copy])
    expect(editFolders('Accounts 2026.pdf')).toHaveLength(1)
    writeFileSync(copy, 'final accounts, signed')
    await vi.waitFor(() => expect(listed()[0].edited).toBe(true))
    const before = added()
    const doc = await fileEditedCopy(p.db, staff, { id }, deps, new Date())
    expect(doc).toMatchObject({ fileName: 'Accounts 2026 (2).pdf', category: 'accounts', client: expect.objectContaining({ id: alder }) })
    expect(await storedText(storedPath(doc.id))).toBe('final accounts, signed')
    expect(await storedText(storedPath(id))).toBe('draft accounts')
    expect(added()).toEqual({ n: (before as { n: number }).n + 1 })
    expect(existsSync(dirname(copy))).toBe(false)
    expect(listed()).toEqual([])
    await expect(fileEditedCopy(p.db, staff, { id }, deps, new Date())).rejects.toMatchObject({ code: 'not_found' })
    // documents.open still hands over its read-only copy.
    expect(await p.ok('staff', 'documents.open', { id })).toEqual({ shownInFolder: false })
    if (process.platform !== 'win32') expect(statSync(p.platform.openedPaths[2]).mode & 0o222).toBe(0)
  })

  it('keeps a copy for a day across a restart, and removes older ones when it next looks', async () => {
    const kept = await stored('Kept for later.docx', 'kept')
    const old = await stored('Left for days.docx', 'old')
    await openToEdit(p.db, staff, { id: kept }, deps)
    await openToEdit(p.db, staff, { id: old }, deps)
    const [keptCopy, oldCopy] = p.platform.openedPaths
    writeFileSync(keptCopy, 'kept, and changed')
    // A restart: the copies are found again by the notes beside them.
    forgetEditedCopies()
    expect(listed().map((c) => [c.documentId, c.edited]).sort()).toEqual([[kept, true], [old, false]].sort())
    forgetEditedCopies()
    const notePath = join(dirname(oldCopy), '.aeterna-edit.json')
    const note = JSON.parse(readFileSync(notePath, 'utf8')) as { madeAt: number }
    writeFileSync(notePath, JSON.stringify({ ...note, madeAt: Date.now() - EDITED_COPY_LIFETIME_MS - 60_000 }))
    expect(listed().map((c) => c.documentId)).toEqual([kept])
    expect(existsSync(dirname(oldCopy))).toBe(false)
    expect(existsSync(keptCopy)).toBe(true)
    // One made more than a day ago this run goes too.
    const stale = await stored('Made yesterday.xlsx', 'cells')
    await openToEdit(p.db, staff, { id: stale }, deps, Date.now() - EDITED_COPY_LIFETIME_MS - 60_000)
    const staleCopy = p.platform.openedPaths[2]
    expect(listed().map((c) => c.documentId)).toEqual([kept])
    expect(existsSync(dirname(staleCopy))).toBe(false)
    // Filed after the restart, it comes back as a new document like any other.
    expect((await fileEditedCopy(p.db, staff, { id: kept }, deps, new Date())).fileName).toBe('Kept for later (2).docx')
  })

  it('discards a copy, edited or not, leaving the stored document as it was', async () => {
    const id = await stored('Letter.txt', 'dear sir')
    await openToEdit(p.db, staff, { id }, deps)
    const [copy] = p.platform.openedPaths
    writeFileSync(copy, 'dear madam')
    const before = p.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get()
    discardEditedCopy(p.db, staff, { id }, deps)
    expect(existsSync(dirname(copy))).toBe(false)
    expect(listed()).toEqual([])
    expect(p.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get()).toEqual(before)
    expect(await storedText(storedPath(id))).toBe('dear sir')
    expect(() => discardEditedCopy(p.db, staff, { id }, deps)).toThrow(expect.objectContaining({ code: 'not_found' }))
  })

  it('works only on a document the person may see, of a kind that opens in its app, still in the documents folder', async () => {
    const theirs = await stored('Cedar budget.xlsx', 'cells', cedar)
    await expect(openToEdit(p.db, staff, { id: theirs }, deps)).rejects.toMatchObject({ code: 'forbidden' })
    expect(editFolders('Cedar budget.xlsx')).toEqual([])
    await openToEdit(p.db, manager, { id: theirs }, deps)
    expect(listed(manager, cedar)).toHaveLength(1)
    expect(() => listed(staff, cedar)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    await expect(fileEditedCopy(p.db, staff, { id: theirs }, deps, new Date())).rejects.toMatchObject({ code: 'forbidden' })
    expect(() => discardEditedCopy(p.db, staff, { id: theirs }, deps)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    expect(editFolders('Cedar budget.xlsx')).toHaveLength(1)
    const mine = await stored('Notes.md', 'notes')
    await expect(fileEditedCopy(p.db, staff, { id: mine }, deps, new Date())).rejects.toMatchObject({ code: 'not_found' })
    await expect(openToEdit(p.db, staff, { id: theirs + 99 }, deps)).rejects.toMatchObject({ code: 'not_found' })
    await expect(openToEdit(p.db, staff, {}, deps)).rejects.toMatchObject({ code: 'invalid', field: 'id' })
    expect(() => editedCopies(p.db, staff, {}, deps)).toThrow(expect.objectContaining({ code: 'invalid', field: 'clientId' }))
    const script = await stored('run.sh', 'echo hi')
    await expect(openToEdit(p.db, partner, { id: script }, deps)).rejects.toMatchObject({ code: 'conflict' })
    expect(editFolders('run.sh')).toEqual([])
    const gone = await stored('Gone.pdf', 'pages')
    rmSync(storedPath(gone))
    await expect(openToEdit(p.db, staff, { id: gone }, deps)).rejects.toMatchObject({ code: 'not_found' })
    expect(editFolders('Gone.pdf')).toEqual([])
    const unopened = await stored('Unopened.pdf', 'pages')
    const failing: DocumentDeps = { ...deps, platform: { ...p.platform, openPath: async () => 'No application knows how to open it.' } }
    await expect(openToEdit(p.db, staff, { id: unopened }, failing)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringMatching(/^“Unopened.pdf” couldn’t be opened/) })
    expect(editFolders('Unopened.pdf')).toEqual([])
    expect(listed().map((c) => c.fileName)).toEqual([])
  })

  it('marks the copy as downloaded from the internet on a Mac, and removes it if the mark can’t be written (P9.73x)', async () => {
    const id = await stored('Accounts 2026.pdf', 'draft accounts')
    const runs: Array<{ file: string; args: string[] }> = []
    setMacDocumentsShell({ ...mac, markRunner: (file, args) => void runs.push({ file, args }) }, 'darwin')
    await openToEdit(p.db, staff, { id }, deps)
    const [copy] = p.platform.openedPaths
    // xattr itself never runs here: the recording runner stands in for it.
    expect(runs).toEqual([{ file: '/usr/bin/xattr', args: ['-w', 'com.apple.quarantine', expect.stringMatching(/^0081;[0-9a-f]+;AETERNA CRM;$/), copy] }])
    const other = await stored('Letter.docx', 'dear sir')
    setMacDocumentsShell({ ...mac, markRunner: () => { throw new Error('xattr failed') } }, 'darwin')
    await expect(openToEdit(p.db, staff, { id: other }, deps)).rejects.toMatchObject({ code: 'unavailable', message: markFailedMessage('Letter.docx', 'darwin') })
    expect(editFolders('Letter.docx')).toEqual([])
    expect(p.platform.openedPaths).toEqual([copy])
    expect(listed().map((c) => c.documentId)).toEqual([id])
  })

  it('keeps a saved copy it fails to open again, even before the save is noticed (P9.73v)', async () => {
    const id = await stored('Board minutes.docx', 'first draft')
    await openToEdit(p.db, staff, { id }, deps)
    const [copy] = p.platform.openedPaths
    const failing: DocumentDeps = { ...deps, platform: { ...p.platform, openPath: async () => 'No application knows how to open it.' } }
    // Saved, and opened again in the same tick, before any watch event can arrive.
    writeFileSync(copy, 'second draft, with changes')
    await expect(openToEdit(p.db, staff, { id }, failing)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringMatching(/^“Board minutes.docx” couldn’t be opened/) })
    expect(readFileSync(copy, 'utf8')).toBe('second draft, with changes')
    expect(listed()).toEqual([expect.objectContaining({ documentId: id, edited: true })])
    // Unsaved, it is kept too: only a copy the failing call made itself is removed.
    const other = await stored('Agenda.docx', 'agenda')
    await openToEdit(p.db, staff, { id: other }, deps)
    await expect(openToEdit(p.db, staff, { id: other }, failing)).rejects.toMatchObject({ code: 'unavailable' })
    expect(editFolders('Agenda.docx')).toHaveLength(1)
    const fresh = await stored('Fresh.docx', 'fresh')
    await expect(openToEdit(p.db, staff, { id: fresh }, failing)).rejects.toMatchObject({ code: 'unavailable' })
    expect(editFolders('Fresh.docx')).toEqual([])
  })

  it('refuses on Windows, and anywhere but a Mac, before anything is read; documents.open keeps its read-only copy', async () => {
    const id = await stored('Accounts 2026.pdf', 'the accounts')
    const tries = (): Array<Promise<unknown>> => [
      openToEdit(p.db, staff, { id }, deps),
      Promise.resolve().then(() => editedCopies(p.db, staff, { clientId: alder }, deps)),
      fileEditedCopy(p.db, staff, { id }, deps, new Date()),
      Promise.resolve().then(() => discardEditedCopy(p.db, staff, { id }, deps))
    ]
    setMacDocumentsShell(mac, 'win32')
    for (const t of tries()) await expect(t).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
    if (process.platform !== 'darwin') {
      setMacDocumentsShell(null)
      for (const t of tries()) await expect(t).rejects.toMatchObject({ code: 'unavailable', message: NOT_ON_THIS_COMPUTER })
    }
    expect(p.platform.openedPaths).toEqual([])
    expect(editFolders('Accounts 2026.pdf')).toEqual([])
    expect(await p.ok('staff', 'documents.open', { id })).toEqual({ shownInFolder: false })
    const [opened] = p.platform.openedPaths
    expect(basename(dirname(opened)).startsWith('aeterna-opened-')).toBe(true)
    if (process.platform !== 'win32') expect(statSync(opened).mode & 0o222).toBe(0)
  })
})
