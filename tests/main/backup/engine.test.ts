/**
 * The backup engine, ported from the earlier build's tests: the encryption,
 * making a backup (the database and every file in the documents folder,
 * encrypted, each document kept once, never the key), testing one, and
 * restoring on the same PC and on a new one, with the swap at start-up safe
 * against a restored database that won't open and a start cut off part-way.
 */
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { recoveryGroups } from '@shared/domain/recovery'
import { readDatabaseKey } from '@main/db/key-file'
import { MIGRATIONS } from '@main/db/migrations'
import { recordChange } from '@main/access/audit'
import { namedFor, blobPath, blobsIn, storeFolderIn } from '@main/backup/store'
import { backupKeys, CHUNK, decryptFile, encryptFile, openBuffer, sealBuffer } from '@main/backup/crypto'
import { checkWrittenBackup, documentsTimingLine, EJECT_REMINDER, MAC_DRIVES, makeBackup, onMacDrive, plainBackupError, removeWorkLeftovers, type BackupSource } from '@main/backup/create'
import { openCopy, opensWithKey, snapshotDatabase } from '@main/backup/database-copy'
import { anchoredHeadProblem, auditHeadIn, extractDatabase, headerIsGenuine, MAGIC, readBackupHeader, readIndex, sealIndex, writeBackupFile, type AuditAnchor, type BackupHeader } from '@main/backup/file'
import { cleanUpStore } from '@main/backup/maintain'
import { applyPendingRestore, inspectBackup, readPendingRestore, restoreMarkerPath, stageRestore, testBackup } from '@main/backup/restore'
import { AUTOMATIC_ACTOR, tidyStoredDocuments } from '@main/backup/service'
import type { SyncProbe } from '@main/app/sync-folders'
import { createMemoryLogger } from '@main/app/logger'
import { keyFingerprint, keyFromSheet } from '@main/security/recovery-sheet'
import { actorFor } from '../../helpers/db'
import { KEY, OTHER_KEY, cleanUp, practice, scratch, type Practice } from './helpers'

afterEach(cleanUp)

const partner = actorFor('partner')

function source(p: Practice, at = '2026-10-12T09:00:00Z'): BackupSource & { setNow(iso: string): void } {
  let clock = new Date(at)
  return {
    db: p.db,
    dbPath: p.paths.database,
    docsDir: p.paths.documents,
    workDir: join(p.paths.root, 'backup-work'),
    databaseKey: p.key,
    appVersion: '1.0.0-test',
    fileName: namedFor('Alder & Birch LLP'),
    now: () => clock,
    setNow: (iso) => (clock = new Date(iso))
  }
}

const read = (dbPath: string, key: string, sql: string): unknown => {
  const db = openCopy(dbPath, key, { readonly: true })
  try {
    return db.prepare(sql).all()
  } finally {
    db.close()
  }
}

const restorePaths = (p: Practice) => ({ root: p.paths.root, database: p.paths.database, keyFile: p.paths.keyFile, documents: p.paths.documents })

describe('backup encryption', () => {
  it('round-trips every chunk boundary, and refuses anything changed, cut short, added to or under another key', async () => {
    const keys = backupKeys(KEY)
    const dir = scratch()
    for (const size of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK + 5]) {
      const plain = Buffer.alloc(size, 7)
      plain.write(`size ${size}`, 0)
      const src = join(dir, `p${size}`)
      const enc = join(dir, `e${size}`)
      writeFileSync(src, plain)
      const written = await encryptFile(keys, 'document', src, enc)
      expect(written.bytes).toBe(size)
      const pieces: Buffer[] = []
      const back = await decryptFile(keys, 'document', enc, (b) => void pieces.push(Buffer.from(b)))
      expect(Buffer.concat(pieces).equals(plain)).toBe(true)
      expect(back.sha256).toBe(written.sha256)
      await expect(decryptFile(keys, 'index', enc, null)).rejects.toThrow()
      await expect(decryptFile(backupKeys(OTHER_KEY), 'document', enc, null)).rejects.toThrow()
    }
    const big = join(dir, `e${2 * CHUNK + 5}`)
    const bytes = readFileSync(big)
    bytes[CHUNK + 100] ^= 1
    writeFileSync(join(dir, 'flipped'), bytes)
    await expect(decryptFile(keys, 'document', join(dir, 'flipped'), null)).rejects.toThrow(/changed or damaged/)
    writeFileSync(join(dir, 'cut'), readFileSync(big).subarray(0, 16 + 2 * (CHUNK + 16)))
    await expect(decryptFile(keys, 'document', join(dir, 'cut'), null)).rejects.toThrow()
    copyFileSync(big, join(dir, 'longer'))
    appendFileSync(join(dir, 'longer'), Buffer.alloc(40))
    await expect(decryptFile(keys, 'document', join(dir, 'longer'), null)).rejects.toThrow()

    const sealed = sealBuffer(keys, 'index', Buffer.from('{"version":1}'))
    expect(openBuffer(keys, 'index', sealed).toString()).toBe('{"version":1}')
    expect(() => openBuffer(keys, 'document', sealed)).toThrow()
  })

  it('reads a key back from the recovery sheet, and names the sheet a backup needs', () => {
    expect(keyFingerprint(KEY)).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/)
    expect(keyFingerprint(KEY)).not.toBe(keyFingerprint(OTHER_KEY))
    const typed = recoveryGroups(KEY).join(' ').toLowerCase()
    expect(keyFromSheet(typed, keyFingerprint(KEY))).toEqual({ ok: true, key: KEY, fingerprint: keyFingerprint(KEY) })
    const wrong = keyFromSheet(recoveryGroups(OTHER_KEY).join(''), keyFingerprint(KEY))
    expect(wrong.ok).toBe(false)
    expect(!wrong.ok && wrong.message).toContain(keyFingerprint(KEY))
    expect(keyFromSheet('not a key', null).ok).toBe(false)
  })
})

describe('making a backup', () => {
  it('holds the database and every document, encrypted, each document kept once, and never the key', async () => {
    const p = practice()
    const a = p.addDocument('CL0001/passport scan.pdf', 'PASSPORT OF A MADE UP PERSON')
    p.addDocument('CL0002/copy.pdf', 'PASSPORT OF A MADE UP PERSON')
    p.addDocument('CL0002/letter.pdf', Buffer.alloc(CHUNK * 2 + 3, 1))
    const src = source(p)
    const store = join(p.paths.root, 'backups')
    const made = await makeBackup(src, store, { kind: 'manual', actor: partner, note: 'before year end' })

    expect(made.fileName).toBe('AETERNA CRM backup - Alder & Birch LLP - 2026-10-12 10.00.aeterna')
    expect(made.header).toMatchObject({ format: 'aeterna-crm-backup', version: 3, keyFingerprint: keyFingerprint(KEY), kind: 'manual', migration: MIGRATIONS[MIGRATIONS.length - 1].id })
    expect(made.header.counts).toEqual({ clients: 2, users: 3 })
    expect(made.header.documents).toMatchObject({ listed: 3, stored: 3, missing: 0 })
    expect(blobsIn(store)).toHaveLength(2)
    expect(made.newDocuments).toBe(2)
    const file = readFileSync(made.path)
    expect(file.subarray(0, 8).equals(MAGIC)).toBe(true)
    for (const secret of ['Made Up Trading Ltd', 'PASSPORT OF A MADE UP PERSON', 'passport scan.pdf', 'CL0001', KEY, 'SQLite format 3']) {
      expect(file.includes(Buffer.from(secret)), secret).toBe(false)
      for (const b of blobsIn(store)) expect(readFileSync(blobPath(store, b)).includes(Buffer.from(secret))).toBe(false)
    }
    expect(readdirSync(store).some((f) => f.includes('database-key'))).toBe(false)
    expect(readFileSync(join(store, 'README.txt'), 'utf8')).toContain(keyFingerprint(KEY))
    expect(p.db.prepare('SELECT kind, key_fingerprint, clients, documents, made_by, note FROM backups').get()).toEqual({
      kind: 'manual',
      key_fingerprint: keyFingerprint(KEY),
      clients: 2,
      documents: 3,
      made_by: partner.id,
      note: 'before year end'
    })
    expect(p.db.prepare("SELECT actor_name, summary FROM audit_log WHERE action = 'backup.create'").get()).toEqual({ actor_name: 'Pat Partner', summary: 'Made a backup' })

    // Nothing changed: the next backup adds no documents. A changed document is stored again.
    src.setNow('2026-10-12T10:00:00Z')
    const again = await makeBackup(src, store, { kind: 'automatic', actor: AUTOMATIC_ACTOR, note: null })
    expect(again.newDocuments).toBe(0)
    writeFileSync(a, 'PASSPORT, RENEWED')
    src.setNow('2026-10-12T11:00:00Z')
    const third = await makeBackup(src, store, { kind: 'automatic', actor: AUTOMATIC_ACTOR, note: null })
    expect(third.newDocuments).toBe(1)
    expect(blobsIn(store)).toHaveLength(3)
    expect(readdirSync(store).filter((f) => f.endsWith('.aeterna'))).toHaveLength(3)
    expect(readdirSync(store).some((f) => f.endsWith('.partial'))).toBe(false)
    expect(readdirSync(join(p.paths.root, 'backup-work'))).toEqual([])
  })

  it('takes a consistent copy while the database has changes waiting in its log', async () => {
    const p = practice()
    for (let i = 0; i < 50; i++) p.db.prepare('INSERT INTO clients (code, name) VALUES (?, ?)').run(`TC${i}`, `Made-up client ${i}`)
    expect(statSync(`${p.paths.database}-wal`).size).toBeGreaterThan(0)
    const made = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    expect(made.header.counts.clients).toBe(52)
  })

  it('anchors the audit chain head of the database it holds in its authenticated header (P2.47)', async () => {
    const p = practice()
    const store = join(p.paths.root, 'backups')
    // No audit entries yet: the header says so.
    const empty = await makeBackup(source(p), store, { kind: 'manual', actor: partner, note: null })
    expect(empty.header.auditHead).toBeNull()

    recordChange(p.db, partner, { action: 'clients.update', entity: 'client', entityId: 1, summary: 'Changed the year end' }, new Date('2026-10-12T09:30:00Z'))
    const before = auditHeadIn(p.db)
    expect(before).toMatchObject({ id: expect.any(Number), hash: expect.stringMatching(/^[0-9a-f]{64}$/) })
    const src = source(p, '2026-10-12T10:00:00Z')
    const made = await makeBackup(src, store, { kind: 'manual', actor: partner, note: null })
    // The head at the moment of the backup: not the entry recording the backup, written after it.
    expect(made.header.auditHead).toEqual(before)
    expect(auditHeadIn(p.db)?.id).toBeGreaterThan(before?.id ?? 0)
    const { header } = await readBackupHeader(made.path)
    expect(header.auditHead).toEqual(before)
    expect(headerIsGenuine(backupKeys(KEY), header)).toBe(true)
    await expect(checkWrittenBackup(made.path, backupKeys(KEY))).resolves.toMatchObject({ auditHead: before })

    // The anchor is under the header's MAC: changing it is refused once the key is given.
    expect(headerIsGenuine(backupKeys(KEY), { ...header, auditHead: { id: before!.id, hash: '0'.repeat(64) } })).toBe(false)
    expect(headerIsGenuine(backupKeys(KEY), { ...header, auditHead: null })).toBe(false)
    expect(headerIsGenuine(backupKeys(KEY), { ...header, auditHead: undefined })).toBe(false)

    // The comparison restore makes: the same head passes; another, or none, is refused in plain words; an older backup anchors nothing.
    expect(anchoredHeadProblem(header, before)).toBeNull()
    expect(anchoredHeadProblem(header, { id: before!.id, hash: 'f'.repeat(64) })).toMatch(/audit log in this backup’s database doesn’t end where it did/)
    expect(anchoredHeadProblem(header, { id: before!.id + 1, hash: before!.hash })).not.toBeNull()
    expect(anchoredHeadProblem(header, null)).not.toBeNull()
    expect(anchoredHeadProblem(empty.header, before)).not.toBeNull()
    expect(anchoredHeadProblem(empty.header, null)).toBeNull()
    expect(anchoredHeadProblem({ ...header, auditHead: undefined }, before)).toBeNull()

    // A head in the header that isn't one is a damaged header.
    const text = readFileSync(made.path).toString('latin1').replace(`"auditHead":{"hash":"${before!.hash}"`, `"auditHead":{"hash":"${'x'.repeat(64)}"`)
    expect(text).toContain('x'.repeat(64))
    writeFileSync(made.path, Buffer.from(text, 'latin1'))
    await expect(readBackupHeader(made.path)).rejects.toThrow(/header is damaged/)
  })

  it('never copies the folder of documents it isn’t, and lists a document it can’t read', async () => {
    const p = practice()
    writeFileSync(join(p.paths.root, 'elsewhere.pdf'), 'NOT IN THE DOCUMENTS FOLDER')
    p.addDocument('CL0001/ok.pdf', 'fine')
    const made = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    expect(made.header.documents).toMatchObject({ listed: 1, stored: 1, missing: 0 })
  })
})

describe('testing a backup', () => {
  it('passes a good backup, and finds missing or damaged documents and a changed header', async () => {
    const p = practice()
    p.addDocument('CL0001/a.pdf', 'first document')
    p.addDocument('CL0001/b.pdf', 'second document')
    const store = join(p.paths.root, 'backups')
    const made = await makeBackup(source(p), store, { kind: 'manual', actor: partner, note: null })
    const work = join(p.paths.root, 'work')
    const now = new Date()
    const good = await testBackup(made.path, KEY, { workDir: work, now })
    expect(good).toMatchObject({ ok: true, counts: { clients: 2 }, documents: { expected: 2, checked: 2, notInFolder: 0, damaged: 0 } })
    expect(good.summary).toMatch(/^Everything restores/)
    expect(readdirSync(work)).toEqual([])

    const wrongKey = await testBackup(made.path, OTHER_KEY, { workDir: work, now })
    expect(wrongKey.ok).toBe(false)
    expect(wrongKey.problems[0]).toContain(keyFingerprint(KEY))

    const [first, second] = blobsIn(store)
    rmSync(blobPath(store, first))
    const bytes = readFileSync(blobPath(store, second))
    bytes[bytes.length - 20] ^= 1
    writeFileSync(blobPath(store, second), bytes)
    const bad = await testBackup(made.path, KEY, { workDir: work, now })
    expect(bad).toMatchObject({ ok: false, documents: { expected: 2, checked: 0, notInFolder: 1, damaged: 1 } })

    const text = readFileSync(made.path).toString('latin1').replace('"clients":2', '"clients":3')
    writeFileSync(made.path, Buffer.from(text, 'latin1'))
    const changed = await testBackup(made.path, KEY, { workDir: work, now })
    expect(changed.problems[0]).toMatch(/header has been changed or damaged/)
  })

  it('says when a backup file is incomplete, or not a backup at all, or from the earlier build', async () => {
    const p = practice()
    const made = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    truncateSync(made.path, statSync(made.path).size - 10)
    await expect(readBackupHeader(made.path)).rejects.toThrow(/incomplete/)
    const other = join(p.paths.root, 'notes.aeterna')
    writeFileSync(other, 'hello')
    await expect(inspectBackup(other)).rejects.toThrow(/isn’t an AETERNA CRM backup/)
    writeFileSync(other, Buffer.concat([Buffer.from('AETBAK02'), Buffer.alloc(40)]))
    const refusal = await inspectBackup(other).then(() => '', (e: Error) => e.message)
    expect(refusal).toBe('This backup was made by the earlier build of AETERNA CRM, which this one replaced, and can’t be restored here. To bring that data in, import the master client workbook in Settings → Import.')
    // GAP R-04: the earlier build was 5.0.0, so the message names no version at all.
    expect(refusal).not.toMatch(/version|\d/)
  })
})

describe('restoring', () => {
  /** A backup re-made with the key (header re-sealed) from `made`, its database changed by `change` and its anchor set to `auditHead`. */
  async function remade(made: { path: string }, name: string, change: (db: ReturnType<typeof openCopy>) => void, auditHead: (h: BackupHeader) => AuditAnchor | null | undefined): Promise<string> {
    const keys = backupKeys(KEY)
    const { header, dataStart } = await readBackupHeader(made.path)
    const copy = join(scratch(), 'copy.db')
    await extractDatabase(made.path, header, dataStart, copy)
    const db = openCopy(copy, KEY)
    try {
      change(db)
      db.pragma('journal_mode = DELETE')
    } finally {
      db.close()
    }
    const index = await readIndex(made.path, keys, header, dataStart)
    const { mac: _mac, database: _db, index: _index, format: _format, version: _version, ...fields } = header
    const target = join(made.path, '..', name)
    await writeBackupFile(target, keys, { ...fields, auditHead: auditHead(header) }, copy, sealIndex(keys, index))
    return target
  }

  it('refuses a backup whose database doesn’t end its audit log where the header anchored it (P2.47a)', async () => {
    const p = practice()
    p.addDocument('CL0001/a.pdf', 'a document')
    recordChange(p.db, partner, { action: 'clients.update', entity: 'client', entityId: 1, summary: 'Changed the year end' }, new Date('2026-10-12T08:00:00Z'))
    const made = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    const anchored = made.header.auditHead as AuditAnchor
    const stage = (path: string): Promise<unknown> =>
      stageRestore(path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: partner, now: new Date('2026-10-13T07:59:00Z') })
    const work = join(p.paths.root, 'work')
    const refusal = /audit log in this backup’s database doesn’t end where it did when the backup was made/

    // The head altered inside the backed-up database, the header left anchoring the real one.
    const altered = await remade(made, 'altered.aeterna', (db) => {
      db.prepare("UPDATE app_meta SET value = ? WHERE key = 'audit_head'").run(JSON.stringify({ id: anchored.id, hash: 'e'.repeat(64) }))
    }, (h) => h.auditHead)
    await expect(stage(altered)).rejects.toThrow(refusal)
    expect(readPendingRestore(p.paths.root)).toBeNull()
    expect(existsSync(join(p.paths.root, 'restore-staging'))).toBe(false)
    const tested = await testBackup(altered, KEY, { workDir: work, now: new Date() })
    expect(tested.ok).toBe(false)
    expect(tested.problems.join(' ')).toMatch(refusal)

    // The database as it was, under a header anchoring another head (or none).
    const otherAnchor = await remade(made, 'other-anchor.aeterna', () => {}, () => ({ id: anchored.id + 1, hash: anchored.hash }))
    await expect(stage(otherAnchor)).rejects.toThrow(refusal)
    const noneAnchored = await remade(made, 'none-anchored.aeterna', () => {}, () => null)
    await expect(stage(noneAnchored)).rejects.toThrow(refusal)
    expect(readPendingRestore(p.paths.root)).toBeNull()

    // A backup made before P2.47 anchors nothing and restores as before; the genuine one restores too.
    const older = await remade(made, 'older.aeterna', () => {}, () => undefined)
    expect((await readBackupHeader(older)).header.auditHead).toBeUndefined()
    expect((await testBackup(older, KEY, { workDir: work, now: new Date() })).ok).toBe(true)
    await expect(stage(older)).resolves.toBeTruthy()
    expect((await testBackup(made.path, KEY, { workDir: work, now: new Date() })).ok).toBe(true)
    await expect(stage(made.path)).resolves.toBeTruthy()
    expect(readPendingRestore(p.paths.root)).toMatchObject({ fileName: made.fileName })
  })

  it('on the same PC: database back as it was, documents put back, changed ones kept aside, a safety copy kept', async () => {
    const p = practice()
    const kept = p.addDocument('CL0001/engagement.pdf', 'ORIGINAL ENGAGEMENT LETTER')
    const deleted = p.addDocument('CL0002/id.pdf', 'ORIGINAL ID')
    const made = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })

    p.db.exec("UPDATE clients SET name = 'Renamed After Backup' WHERE code = 'CL0001'")
    writeFileSync(kept, 'EDITED AFTER THE BACKUP')
    rmSync(deleted)
    const later = p.addDocument('CL0001/later.pdf', 'ADDED AFTER THE BACKUP')

    const staged = await stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: partner, now: new Date('2026-10-13T07:59:00Z') })
    expect(staged.documents).toEqual({ toRestore: 2, unchanged: 0, notInFolder: 0, damaged: 0, outside: 0 })
    expect(readPendingRestore(p.paths.root)).toMatchObject({ fileName: made.fileName, requestedBy: 'Pat Partner', clients: 2, documents: 2, changesKey: false })
    // Nothing live has changed yet.
    expect(readFileSync(kept, 'utf8')).toBe('EDITED AFTER THE BACKUP')

    p.close()
    const outcome = applyPendingRestore(restorePaths(p), new Date('2026-10-13T08:00:00Z'))
    expect(outcome).toMatchObject({ restored: true, level: 'info' })
    expect(outcome.notice).toMatch(/^Restored the backup made /)
    expect(outcome.notice).toMatch(/kept in the data folder as aeterna\.before-restore-20261013-080000\.db/)
    expect(read(p.paths.database, KEY, "SELECT name FROM clients WHERE code = 'CL0001'")).toEqual([{ name: 'Made Up Trading Ltd' }])
    expect(readFileSync(kept, 'utf8')).toBe('ORIGINAL ENGAGEMENT LETTER')
    expect(readFileSync(deleted, 'utf8')).toBe('ORIGINAL ID')
    expect(readFileSync(later, 'utf8')).toBe('ADDED AFTER THE BACKUP')
    const aside = readdirSync(p.paths.root).find((f) => f.startsWith('kept-before-restore-')) as string
    expect(readFileSync(join(p.paths.root, aside, 'CL0001', 'engagement.pdf'), 'utf8')).toBe('EDITED AFTER THE BACKUP')
    // The safety copy is the database as it was, and opens with the key.
    expect(read(join(p.paths.root, 'aeterna.before-restore-20261013-080000.db'), KEY, "SELECT name FROM clients WHERE code = 'CL0001'")).toEqual([{ name: 'Renamed After Backup' }])
    expect(existsSync(join(p.paths.root, 'restore-staging'))).toBe(false)
    expect(existsSync(restoreMarkerPath(p.paths.root))).toBe(false)
    expect(read(p.paths.database, KEY, "SELECT actor_name FROM audit_log WHERE action = 'backup.restore'")).toEqual([{ actor_name: 'Pat Partner' }])
  })

  it('on a new PC: the key from the recovery sheet goes in the key file (the PC’s own set aside), documents land in the new folder', async () => {
    const old = practice()
    old.addDocument('CL0001/accounts 2025.pdf', 'ACCOUNTS')
    const made = await makeBackup(source(old), join(old.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    // The whole backup folder copied to "a USB drive".
    const usb = storeFolderIn(scratch('usb-'), keyFingerprint(KEY))
    copyFolder(join(old.paths.root, 'backups'), usb)

    // The new PC: a fresh installation with its own key and nobody set up.
    const pc = practice(OTHER_KEY, { users: false })
    const typed = keyFromSheet(recoveryGroups(KEY).join(' '), keyFingerprint(KEY))
    expect(typed.ok).toBe(true)
    const onUsb = join(usb, made.fileName)
    expect(await inspectBackup(onUsb)).toMatchObject({ header: { keyFingerprint: keyFingerprint(KEY), counts: { clients: 2 } }, documentsInFolder: 1 })
    await stageRestore(onUsb, KEY, { dataDir: pc.paths.root, docsDir: pc.paths.documents, writeKey: true, actor: AUTOMATIC_ACTOR, now: new Date() })
    expect(readPendingRestore(pc.paths.root)?.changesKey).toBe(true)
    pc.close()
    const outcome = applyPendingRestore(restorePaths(pc))
    expect(outcome.restored).toBe(true)
    expect(readDatabaseKey(pc.paths.keyFile)).toBe(KEY)
    const asideKey = readdirSync(pc.paths.root).find((f) => f.startsWith('database-key.json.before-restore-')) as string
    expect(readDatabaseKey(join(pc.paths.root, asideKey))).toBe(OTHER_KEY)
    expect(read(pc.paths.database, KEY, 'SELECT count(*) AS n FROM users')).toEqual([{ n: 3 }])
    expect(readFileSync(join(pc.paths.documents, 'CL0001', 'accounts 2025.pdf'), 'utf8')).toBe('ACCOUNTS')
  })

  it('puts the database and the key file back when the restored database won’t open', async () => {
    const p = practice()
    const made = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    await stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: true, actor: partner, now: new Date() })
    p.db.exec("UPDATE clients SET name = 'Current' WHERE code = 'CL0001'")
    p.close()
    const refused = applyPendingRestore(restorePaths(p), new Date(), () => false)
    expect(refused).toMatchObject({ restored: false, level: 'warning' })
    expect(refused.notice).toMatch(/didn’t work .* as it was before/)
    expect(read(p.paths.database, KEY, "SELECT name FROM clients WHERE code = 'CL0001'")).toEqual([{ name: 'Current' }])
    expect(readDatabaseKey(p.paths.keyFile)).toBe(KEY)
    expect(existsSync(restoreMarkerPath(p.paths.root))).toBe(false)
    expect(applyPendingRestore(restorePaths(p))).toEqual({ restored: false, notice: null, level: 'info' })
  })

  it('rolls a new key back too when the restored database won’t open with it', async () => {
    const old = practice()
    const made = await makeBackup(source(old), join(old.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    const pc = practice(OTHER_KEY, { users: false })
    await stageRestore(made.path, KEY, { dataDir: pc.paths.root, docsDir: pc.paths.documents, writeKey: true, actor: AUTOMATIC_ACTOR, now: new Date() })
    pc.close()
    expect(applyPendingRestore(restorePaths(pc), new Date(), () => false).restored).toBe(false)
    expect(readDatabaseKey(pc.paths.keyFile)).toBe(OTHER_KEY)
    expect(opensWithKey(pc.paths.database, OTHER_KEY)).toBe(true)
    expect(readdirSync(pc.paths.root).some((f) => f.startsWith('database-key.json.before-restore-'))).toBe(false)
  })

  it('finishes a swap an earlier start was cut off in, either side of the database going in', async () => {
    const p = practice()
    const doc = p.addDocument('CL0001/letter.pdf', 'THE LETTER')
    const made = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    rmSync(doc)
    p.close()

    // Cut off after the live database was moved aside: it is put back, then the restore goes ahead.
    await stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: partner, now: new Date() })
    const marker = JSON.parse(readFileSync(restoreMarkerPath(p.paths.root), 'utf8'))
    copyFileSync(p.paths.database, join(p.paths.root, 'aeterna.before-restore-x.db'))
    rmSync(p.paths.database)
    rmSync(`${p.paths.database}-wal`, { force: true })
    rmSync(`${p.paths.database}-shm`, { force: true })
    writeFileSync(restoreMarkerPath(p.paths.root), JSON.stringify({ ...marker, safety: 'aeterna.before-restore-x.db' }))
    expect(applyPendingRestore(restorePaths(p)).restored).toBe(true)
    expect(readFileSync(doc, 'utf8')).toBe('THE LETTER')

    // Cut off after the restored database went in: the start finishes the job.
    rmSync(doc)
    await stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: partner, now: new Date() })
    const m2 = JSON.parse(readFileSync(restoreMarkerPath(p.paths.root), 'utf8'))
    copyFileSync(p.paths.database, join(p.paths.root, 'aeterna.before-restore-cut.db'))
    copyFileSync(join(p.paths.root, m2.database), p.paths.database)
    rmSync(join(p.paths.root, m2.database))
    writeFileSync(restoreMarkerPath(p.paths.root), JSON.stringify({ ...m2, safety: 'aeterna.before-restore-cut.db' }))
    const resumed = applyPendingRestore(restorePaths(p))
    expect(resumed.restored).toBe(true)
    expect(resumed.notice).toMatch(/kept in the data folder as aeterna\.before-restore-cut\.db.*1 document was put back/)
    expect(readFileSync(doc, 'utf8')).toBe('THE LETTER')
  })

  it('keeps a document it can’t put in place, and says where', async () => {
    const q = practice()
    q.addDocument('CL0001/letter.pdf', 'ANOTHER LETTER')
    const made = await makeBackup(source(q), join(q.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    rmSync(join(q.paths.documents, 'CL0001'), { recursive: true })
    await stageRestore(made.path, KEY, { dataDir: q.paths.root, docsDir: q.paths.documents, writeKey: false, actor: partner, now: new Date() })
    q.close()
    writeFileSync(join(q.paths.documents, 'CL0001'), 'a file where the folder was')
    const kept = applyPendingRestore(restorePaths(q))
    expect(kept).toMatchObject({ restored: true, level: 'warning' })
    expect(kept.notice).toMatch(/1 document couldn’t be put in place/)
    const left = readdirSync(q.paths.root).find((f) => f.startsWith('restored-documents-not-placed-')) as string
    expect(readFileSync(join(q.paths.root, left, 'CL0001', 'letter.pdf'), 'utf8')).toBe('ANOTHER LETTER')
  })

  it('refuses a backup from a newer version or under another key, leaving nothing behind', async () => {
    const p = practice()
    p.db.prepare("INSERT INTO schema_migrations (id) VALUES ('9999_from_the_future')").run()
    const made = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    await expect(stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: partner, now: new Date() })).rejects.toThrow(/newer version/)
    expect(existsSync(restoreMarkerPath(p.paths.root))).toBe(false)
    expect(existsSync(join(p.paths.root, 'restore-staging'))).toBe(false)
    const test = await testBackup(made.path, KEY, { workDir: join(p.paths.root, 'w'), now: new Date() })
    expect(test.ok).toBe(false)
    expect(test.problems.join(' ')).toMatch(/newer version/)
    await expect(stageRestore(made.path, OTHER_KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: true, actor: partner, now: new Date() })).rejects.toThrow(keyFingerprint(KEY))
  })
})

describe('what a backup, a test or a restore cut off part-way leaves in the data folder (P2.47b)', () => {
  it('clears the working copies, leaves a document’s working file out of the list, and removes a staged database no request names', async () => {
    const p = practice()
    const src = source(p)
    const work = src.workDir
    mkdirSync(work, { recursive: true })
    // Left by a backup and a test cut off at quit, beside a file of someone else's.
    for (const name of ['snapshot-1-2.db', 'test-1-2.db-wal', 'notes.txt']) writeFileSync(join(work, name), 'LEFT BEHIND')
    p.addDocument('CL0001/letter.pdf', 'THE REAL LETTER')
    p.addDocument('CL0001/.letter.pdf.0123456789ab.partial', 'HALF WRITTEN')
    // A restore cut off before its request was written: its database, and a document it staged.
    const staging = join(p.paths.root, 'restore-staging')
    mkdirSync(join(staging, 'documents'), { recursive: true })
    writeFileSync(join(staging, 'aeterna.db'), 'A STAGED DATABASE')
    writeFileSync(join(staging, 'aeterna.db-wal'), 'ITS LOG')
    writeFileSync(join(staging, 'documents', 'x'), 'A STAGED DOCUMENT')

    const made = await makeBackup(src, join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null })
    expect(readdirSync(work)).toEqual(['notes.txt'])
    expect(made.header.documents).toMatchObject({ listed: 1, stored: 1, missing: 0 })
    const { header, dataStart } = await readBackupHeader(made.path)
    const index = await readIndex(made.path, backupKeys(KEY), header, dataStart)
    expect(index.entries.map((e) => e.rel)).toEqual(['CL0001/letter.pdf'])

    // Another test cut off before this one.
    writeFileSync(join(work, 'test-3-4.db'), 'LEFT BEHIND')
    writeFileSync(join(work, 'snapshot-3-4.db-journal'), 'LEFT BEHIND')
    const tested = await testBackup(made.path, KEY, { workDir: work, now: new Date() })
    expect(tested.ok).toBe(true)
    expect(readdirSync(work)).toEqual(['notes.txt'])

    p.close()
    expect(applyPendingRestore(restorePaths(p))).toEqual({ restored: false, notice: null, level: 'info' })
    expect(existsSync(join(staging, 'aeterna.db'))).toBe(false)
    expect(existsSync(join(staging, 'aeterna.db-wal'))).toBe(false)
    expect(readFileSync(join(staging, 'documents', 'x'), 'utf8')).toBe('A STAGED DOCUMENT')
  })

  it('removes only the copies a backup or a test names, says how many, and never throws', () => {
    const work = join(scratch(), 'backup-work')
    expect(removeWorkLeftovers(work)).toBe(0)
    mkdirSync(join(work, 'snapshot-5-6.db'), { recursive: true })
    const kept = ['snapshot-1-2.db.bak', 'snapshot-a-2.db', 'test-1.db', 'test-1-2.dbx', 'aeterna.db', 'snapshot-5-6.db']
    const gone = ['snapshot-1-2.db', 'snapshot-1-2.db-wal', 'snapshot-1-2.db-shm', 'test-10-20.db', 'test-10-20.db-journal']
    for (const name of [...kept, ...gone]) if (name !== 'snapshot-5-6.db') writeFileSync(join(work, name), 'x')
    expect(removeWorkLeftovers(work)).toBe(gone.length)
    expect(readdirSync(work).sort()).toEqual([...kept].sort())
    expect(removeWorkLeftovers(work)).toBe(0)
  })
})

describe('the backup folder', () => {
  it('removes stored documents no backup lists, but not new ones, and nothing when a backup can’t be read', async () => {
    const p = practice()
    const doc = p.addDocument('CL0001/a.pdf', 'version one')
    const src = source(p)
    const store = join(p.paths.root, 'backups')
    const first = await makeBackup(src, store, { kind: 'manual', actor: partner, note: null })
    writeFileSync(doc, 'version two')
    src.setNow('2026-10-12T10:00:00Z')
    const second = await makeBackup(src, store, { kind: 'manual', actor: partner, note: null })
    expect(blobsIn(store)).toHaveLength(2)
    rmSync(first.path)
    const keys = backupKeys(KEY)
    expect(await cleanUpStore(store, keys, keyFingerprint(KEY))).toMatchObject({ removed: 0, skipped: null })
    const dayLater = Date.now() + 25 * 3_600_000
    expect(await cleanUpStore(store, keys, keyFingerprint(KEY), dayLater)).toMatchObject({ removed: 1, kept: 1 })

    // A backup made with another key (before a restore changed it) is left alone with every document it may need,
    // and no longer stops this key's old documents being removed.
    const q = practice(OTHER_KEY)
    q.addDocument('CL0001/theirs.pdf', 'made under the other key')
    const qStore = join(q.paths.root, 'backups')
    const foreign = await makeBackup(source(q), qStore, { kind: 'manual', actor: partner, note: null })
    const theirs = blobsIn(qStore)
    expect(theirs).toHaveLength(1)
    const foreignCopy = join(store, foreign.fileName.replace('.aeterna', ' other.aeterna'))
    copyFileSync(foreign.path, foreignCopy)
    cpSync(join(qStore, 'documents'), join(store, 'documents'), { recursive: true })
    writeFileSync(doc, 'version three')
    src.setNow('2026-10-13T10:00:00Z')
    await makeBackup(src, store, { kind: 'manual', actor: partner, note: null })
    const ours = blobsIn(store).filter((b) => !theirs.includes(b))
    expect(ours).toHaveLength(2)
    rmSync(second.path)
    expect(await cleanUpStore(store, keys, keyFingerprint(KEY), dayLater)).toMatchObject({ removed: 1, kept: 1, skipped: null })
    expect(blobsIn(store)).toHaveLength(2)
    expect(blobsIn(store)).toEqual(expect.arrayContaining(theirs))
    expect(await testBackup(foreignCopy, OTHER_KEY, { workDir: join(q.paths.root, 'work'), now: new Date() })).toMatchObject({ ok: true })

    // A file that can't be read at all still stops everything: it may be one of this key's backups.
    writeFileSync(join(store, 'Not really a backup.aeterna'), 'not a backup')
    expect((await cleanUpStore(store, keys, keyFingerprint(KEY), dayLater + 3 * 86_400_000)).skipped).toMatch(/no stored documents were removed/)
  })
})

describe('the backup folder in a folder a sync program keeps (07 §40.6)', () => {
  const keys = (): ReturnType<typeof backupKeys> => backupKeys(KEY)
  const fingerprint = keyFingerprint(KEY)
  const dayLater = (): number => Date.now() + 25 * 3_600_000

  /**
   * The PC as the sync-folder recogniser sees it, `home` its home folder; each call is counted.
   * By default it is this PC, as hostSyncProbe() is in the app, so the real
   * temporary folders the tests make are judged with the path rules they live under.
   */
  function fakeProbe(home: string, platform: NodeJS.Platform = process.platform): SyncProbe & { calls: string[] } {
    const calls: string[] = []
    return {
      calls,
      platform,
      home,
      env: {},
      realPath: (q) => {
        calls.push('realPath')
        return existsSync(q) ? realpathSync(q) : null
      },
      readText: () => {
        calls.push('readText')
        return null
      },
      registryRoots: () => {
        calls.push('registryRoots')
        return []
      }
    }
  }

  /** A backup folder in `chosen` whose older backup is gone, so one of its two stored documents no backup lists. */
  async function folderWithAnUnlistedDocument(chosen: string): Promise<string> {
    const p = practice()
    const doc = p.addDocument('CL0001/a.pdf', 'version one')
    const src = source(p)
    const store = storeFolderIn(chosen, fingerprint)
    const first = await makeBackup(src, store, { kind: 'manual', actor: partner, note: null })
    writeFileSync(doc, 'version two')
    src.setNow('2026-10-12T10:00:00Z')
    await makeBackup(src, store, { kind: 'manual', actor: partner, note: null })
    rmSync(first.path)
    expect(blobsIn(store)).toHaveLength(2)
    return store
  }

  it('with the guard on, removes no stored document there and names the program that keeps the folder', async () => {
    const home = scratch('aeterna-home-')
    const dropbox = await folderWithAnUnlistedDocument(join(home, 'Dropbox', 'Practice backups'))
    expect(await tidyStoredDocuments(dropbox, keys(), fingerprint, dayLater(), { enabled: true, probe: fakeProbe(home) })).toEqual({
      removed: 0,
      kept: 0,
      skipped: expect.stringMatching(/^The backup folder is kept by Dropbox \(.*Dropbox\), so no stored documents were removed: a backup another PC made there may not have arrived yet/)
    })
    expect(blobsIn(dropbox)).toHaveLength(2)

    // OneDrive's own folder on a Mac. A Mac's paths are POSIX paths, which a
    // Windows PC's real folders (C:\...) can never be, so the home folder and the
    // backup folder are fake Mac paths and the probe finds none of them on disk:
    // the sub-case then runs on every PC. The guard answers before the folder is read.
    const macHome = '/Users/a'
    const macStore = posix.join(macHome, 'Library', 'CloudStorage', 'OneDrive-AlderBirch', 'Backups', 'store')
    const mac: SyncProbe & { calls: string[] } = { ...fakeProbe(macHome, 'darwin'), realPath: () => null }
    expect(await tidyStoredDocuments(macStore, keys(), fingerprint, dayLater(), { enabled: true, probe: mac })).toEqual({
      removed: 0,
      kept: 0,
      skipped: expect.stringMatching(/^The backup folder is kept by OneDrive \(\/Users\/a\/Library\/CloudStorage\/OneDrive-AlderBirch\), so no stored documents were removed/)
    })

    // A SharePoint library OneDrive registers (judged here as Windows would) is found by the deep look only.
    const library = await folderWithAnUnlistedDocument(join(home, 'Alder & Birch LLP - Backups'))
    const windows = (): SyncProbe & { calls: string[] } => ({ ...fakeProbe('C:\\Users\\a', 'win32'), realPath: () => null, registryRoots: () => [join(home, 'Alder & Birch LLP - Backups')] })
    expect(await tidyStoredDocuments(library, keys(), fingerprint, dayLater(), { enabled: true, probe: windows(), deep: true })).toMatchObject({
      removed: 0,
      skipped: expect.stringContaining('kept by OneDrive')
    })
    expect(blobsIn(library)).toHaveLength(2)
    expect(await tidyStoredDocuments(library, keys(), fingerprint, dayLater(), { enabled: true, probe: windows() })).toEqual({ removed: 1, kept: 1, skipped: null })

    // A folder the recogniser can't judge keeps everything too.
    const faulty: SyncProbe = {
      ...fakeProbe(home),
      realPath: () => {
        throw new Error('access denied')
      }
    }
    expect(await tidyStoredDocuments(dropbox, keys(), fingerprint, dayLater(), { enabled: true, probe: faulty })).toEqual({
      removed: 0,
      kept: 0,
      skipped: 'Whether a sync program keeps the backup folder couldn’t be checked (access denied), so no stored documents were removed.'
    })
    expect(blobsIn(dropbox)).toHaveLength(2)
  })

  it('with the guard off, looks at nothing and tidies as before', async () => {
    const home = scratch('aeterna-home-')
    const dropbox = await folderWithAnUnlistedDocument(join(home, 'Dropbox', 'Practice backups'))
    const probe = fakeProbe(home)
    expect(await tidyStoredDocuments(dropbox, keys(), fingerprint, dayLater(), { enabled: false, probe })).toEqual({ removed: 1, kept: 1, skipped: null })
    expect(probe.calls).toEqual([])
    expect(blobsIn(dropbox)).toHaveLength(1)
  })

  it('with the guard on, tidies as before in a folder no sync program keeps, reading no registry', async () => {
    const home = scratch('aeterna-home-')
    const plain = await folderWithAnUnlistedDocument(join(home, 'Backups'))
    const probe = fakeProbe(home)
    expect(await tidyStoredDocuments(plain, keys(), fingerprint, Date.now(), { enabled: true, probe })).toEqual({ removed: 0, kept: 1, skipped: null })
    expect(await tidyStoredDocuments(plain, keys(), fingerprint, dayLater(), { enabled: true, probe })).toEqual({ removed: 1, kept: 1, skipped: null })
    expect(probe.calls).not.toContain('registryRoots')
    expect(blobsIn(plain)).toHaveLength(1)
  })
})

describe('the Mac’s timing lines for the heavy backup steps (P9.75)', () => {
  /** A logged line without its time: 'INFO [scope] message'. */
  const untimed = (lines: string[]): string[] => lines.map((l) => l.slice(l.indexOf(' ') + 1))

  async function backupOn(platform: NodeJS.Platform): Promise<{ lines: string[]; entries: unknown; stored: number }> {
    const p = practice()
    p.addDocument('CL0001/letter.pdf', 'A MADE UP LETTER')
    p.addDocument('CL0002/accounts.pdf', Buffer.alloc(CHUNK + 9, 2))
    p.addDocument('CL0002/notes.txt', 'MADE UP NOTES')
    const log = createMemoryLogger()
    const made = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null, log, platform })
    // The read-back check still runs and passes, and the list of documents is in the documents folder's order.
    const keys = backupKeys(KEY)
    expect(headerIsGenuine(keys, await checkWrittenBackup(made.path, keys))).toBe(true)
    const { header, dataStart } = await readBackupHeader(made.path)
    const index = await readIndex(made.path, keys, header, dataStart)
    return { lines: untimed(log.lines), entries: index.entries.map((e) => ({ rel: e.rel, size: e.size, sha256: e.sha256 })), stored: made.header.documents.stored }
  }

  it('on a Mac, logs how long the quick_check and the documents loop took, and the backup is the same', async () => {
    const mac = await backupOn('darwin')
    expect(mac.lines).toHaveLength(2)
    expect(mac.lines[0]).toMatch(/^INFO timing: quick_check \d+\.\d s$/)
    expect(mac.lines[1]).toMatch(/^INFO timing: backup documents 3 files in \d+\.\d s$/)
    expect(mac.stored).toBe(3)
    // Windows' backup of the same folder lists the same documents in the same order.
    const windows = await backupOn('win32')
    expect(windows.entries).toEqual(mac.entries)
    expect((mac.entries as Array<{ rel: string }>).map((e) => e.rel)).toEqual(['CL0001/letter.pdf', 'CL0002/accounts.pdf', 'CL0002/notes.txt'])
  })

  it('on Windows (and Linux) writes no timing line at all', async () => {
    expect((await backupOn('win32')).lines).toEqual([])
    expect((await backupOn('linux')).lines).toEqual([])
  })

  it('words the documents line with thousands marked, one decimal place, and one file as one', () => {
    expect(documentsTimingLine(1234, '4.2')).toBe('timing: backup documents 1,234 files in 4.2 s')
    expect(documentsTimingLine(1, '0.0')).toBe('timing: backup documents 1 file in 0.0 s')
    expect(documentsTimingLine(0, '0.0')).toBe('timing: backup documents 0 files in 0.0 s')
  })
})

describe('instant APFS copies of the database on a Mac (P9.75c)', () => {
  /** Stand-ins for the program runner and Node's copy that write down each call and copy for real. */
  function tools(platform: NodeJS.Platform, cp: (source: string, target: string) => void = copyFileSync) {
    const calls: string[] = []
    return {
      calls,
      platform,
      run: (file: string, args: string[]) => {
        calls.push(`run ${file} ${args.join(' ')}`)
        cp(args[1], args[2])
      },
      copyFile: (source: string, target: string) => {
        calls.push(`copyFile ${source} ${target}`)
        copyFileSync(source, target)
      }
    }
  }

  it('on a Mac clones with /bin/cp -c and fixed arguments, and the copy opens with the key', () => {
    const p = practice()
    const target = join(scratch(), 'snapshot.db')
    const mac = tools('darwin')
    snapshotDatabase(p.db, p.paths.database, target, mac)
    expect(mac.calls).toEqual([`run /bin/cp -c ${p.paths.database} ${target}`])
    expect(opensWithKey(target, KEY)).toBe(true)
  })

  it('on a Mac copies the file whole when the clone fails, and the copy still opens', () => {
    const p = practice()
    const target = join(scratch(), 'snapshot.db')
    const mac = tools('darwin', () => {
      throw new Error('cp: clonefile failed: Operation not supported')
    })
    snapshotDatabase(p.db, p.paths.database, target, mac)
    expect(mac.calls).toEqual([`run /bin/cp -c ${p.paths.database} ${target}`, `copyFile ${p.paths.database} ${target}`])
    expect(opensWithKey(target, KEY)).toBe(true)
  })

  it('on a Mac still refuses a copy that isn’t encrypted', () => {
    const p = practice()
    const target = join(scratch(), 'snapshot.db')
    const mac = tools('darwin', (_source, to) => writeFileSync(to, Buffer.concat([Buffer.from('SQLite format 3\0', 'ascii'), Buffer.alloc(100)])))
    expect(() => snapshotDatabase(p.db, p.paths.database, target, mac)).toThrow('The database file isn’t encrypted, so it wasn’t copied into a backup.')
  })

  it('on a Mac with no stand-in runs /bin/cp -c itself, with no shell and a five-minute limit (P9.75m)', async () => {
    const p = practice()
    const target = join(scratch(), 'snapshot.db')
    // Node's execFileSync replaced for this case only: it copies the file as cp would, so no Mac program runs here.
    const execFileSync = vi.fn((_file: string, args: string[]) => copyFileSync(args[1], args[2]))
    vi.resetModules()
    vi.doMock('node:child_process', () => ({ execFileSync }))
    try {
      const fresh = await import('@main/backup/database-copy')
      fresh.snapshotDatabase(p.db, p.paths.database, target, { platform: 'darwin' })
    } finally {
      vi.doUnmock('node:child_process')
      vi.resetModules()
    }
    expect(execFileSync).toHaveBeenCalledTimes(1)
    expect(execFileSync).toHaveBeenCalledWith('/bin/cp', ['-c', p.paths.database, target], { stdio: 'ignore', timeout: 300000 })
    expect(opensWithKey(target, KEY)).toBe(true)
  })

  it('on Windows (and Linux) copies with copyFileSync and the same two arguments as today, starting no program', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const p = practice()
      const target = join(scratch(), 'snapshot.db')
      const copy = tools(platform)
      snapshotDatabase(p.db, p.paths.database, target, copy)
      expect(copy.calls).toEqual([`copyFile ${p.paths.database} ${target}`])
      expect(opensWithKey(target, KEY)).toBe(true)
    }
  })
})

describe('backups to a card or external drive on a Mac (P9.75f)', () => {
  /** An error as Node's file calls give one: its code, and the file it names when it names one. */
  const fsError = (code: string, path?: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: made up`), path === undefined ? { code } : { code, path })

  /** Today's words, which every system but a Mac (and a Mac's other folders) keeps. */
  const TODAY = {
    full: 'The backup folder’s drive is full, so no backup was made. Free some space or choose another folder.',
    unwritable: 'The backup folder can’t be written to, so no backup was made. Check files can be saved there, or choose another folder.',
    away: 'The backup folder isn’t available (the drive may have been unplugged), so no backup was made.',
    unexpected: 'No backup was made because something unexpected went wrong. The details are in the app’s log.'
  }
  const MAC = {
    full: 'The drive is full, so no backup was made. Free some space on it, or choose another folder.',
    away: 'The drive or network folder was removed or stopped answering, so no backup was made. Reconnect it and try again, or choose another folder.',
    readOnly: 'The drive is read-only, so no backup was made. Choose a folder on a drive the Mac can write to.'
  }

  it('knows a folder under /Volumes/ on a Mac, and nothing anywhere else', () => {
    expect(MAC_DRIVES).toBe('/Volumes')
    expect(onMacDrive('/Volumes/SD Card/AETERNA backups', 'darwin')).toBe(true)
    expect(onMacDrive('/Volumes/Backup Drive', 'darwin')).toBe(true)
    expect(onMacDrive('/Volumes', 'darwin')).toBe(false)
    expect(onMacDrive('/Volumes/', 'darwin')).toBe(false)
    expect(onMacDrive('/VolumesExtra/Card', 'darwin')).toBe(false)
    expect(onMacDrive('/Volumes/../Users/pat/Backups', 'darwin')).toBe(false)
    expect(onMacDrive('/Users/pat/Documents/AETERNA backups', 'darwin')).toBe(false)
    for (const platform of ['win32', 'linux'] as const) expect(onMacDrive('/Volumes/SD Card/AETERNA backups', platform)).toBe(false)
    expect(onMacDrive('E:\\AETERNA backups', 'win32')).toBe(false)
  })

  it('words a full, removed, silent or read-only drive plainly, and keeps today’s words for the rest', () => {
    const drive = '/Volumes/SD Card/AETERNA backups'
    const inside = `${drive}/documents/ab/cd.partial`
    expect(plainBackupError(fsError('ENOSPC', inside), drive).message).toBe(MAC.full)
    expect(plainBackupError(fsError('ENOENT', inside), drive).message).toBe(MAC.away)
    expect(plainBackupError(fsError('EIO'), drive).message).toBe(MAC.away)
    expect(plainBackupError(fsError('ENOENT', drive), drive).message).toBe(MAC.away)
    expect(plainBackupError(fsError('EROFS', inside), drive).message).toBe(MAC.readOnly)
    // Other codes keep today's words on a drive too.
    expect(plainBackupError(fsError('EACCES', inside), drive).message).toBe(TODAY.unwritable)
    expect(plainBackupError(fsError('EPERM', inside), drive).message).toBe(TODAY.unwritable)
    expect(plainBackupError(fsError('ENOTDIR', inside), drive).message).toBe(TODAY.away)
    expect(plainBackupError(new Error('made up'), drive).message).toBe(TODAY.unexpected)
    // A file the error names off the drive (the working copy on the Mac's own disk) isn't the drive's fault.
    expect(plainBackupError(fsError('ENOSPC', '/Users/pat/Library/Application Support/AETERNA CRM/backup-work/snapshot-1-2.db'), drive).message).toBe(TODAY.full)
    expect(plainBackupError(fsError('ENOENT', '/Volumes/SD Card/elsewhere/x'), drive).message).toBe(TODAY.away)
    const cause = fsError('EIO')
    expect(plainBackupError(cause, drive).cause).toBe(cause)
  })

  it('keeps today’s words for every code when no drive is named, as on Windows', () => {
    const at = 'E:\\AETERNA backups\\x.partial'
    expect(plainBackupError(fsError('ENOSPC', at)).message).toBe(TODAY.full)
    for (const code of ['EACCES', 'EPERM', 'EROFS']) expect(plainBackupError(fsError(code, at)).message).toBe(TODAY.unwritable)
    for (const code of ['ENOENT', 'ENOTDIR', 'EIO']) expect(plainBackupError(fsError(code, at)).message).toBe(TODAY.away)
    expect(plainBackupError(fsError('EBUSY', at)).message).toBe(TODAY.unexpected)
    expect(plainBackupError(fsError('EIO')).message).toBe(TODAY.away)
  })

  /** A practice whose backup folder sits in a stand-in for /Volumes/, a backup there on `platform`, and the drive pulled out as the backup file is written or read back, when `pullAt` is given. */
  function backupToDrive(platform: NodeJS.Platform, pullAt?: 'writing' | 'checking') {
    const p = practice()
    p.addDocument('CL0001/letter.pdf', 'A MADE UP LETTER')
    const drives = scratch('aeterna-volumes-')
    const store = join(drives, 'SD Card', 'AETERNA backups')
    let pulled = false
    const onProgress = (s: { stage: string }) => {
      if (pullAt && s.stage === pullAt && !pulled) {
        pulled = true
        rmSync(join(drives, 'SD Card'), { recursive: true, force: true })
      }
    }
    return { p, store, made: makeBackup(source(p), store, { kind: 'manual', actor: partner, note: null, platform, macDrives: drives, onProgress }) }
  }

  it('on a Mac, a finished backup on a drive carries the reminder to eject it; one in an ordinary folder doesn’t', async () => {
    const { made } = backupToDrive('darwin')
    const done = await made
    expect(done.ejectReminder).toBe(EJECT_REMINDER)
    expect(EJECT_REMINDER).toBe('Before you unplug a card or drive, eject it in Finder.')
    expect(done.header.documents).toMatchObject({ listed: 1, stored: 1, missing: 0 })
    const p = practice()
    const ordinary = await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null, platform: 'darwin', macDrives: scratch('aeterna-volumes-') })
    expect('ejectReminder' in ordinary).toBe(false)
  })

  it('on a Mac, a drive pulled out part-way says so, and nothing is recorded', async () => {
    for (const pullAt of ['writing', 'checking'] as const) {
      const { p, made } = backupToDrive('darwin', pullAt)
      await expect(made).rejects.toThrow(MAC.away)
      expect(p.db.prepare('SELECT COUNT(*) AS n FROM backups').get()).toEqual({ n: 0 })
    }
  })

  /** Devices as a Mac sees them (P9.75o): the Mac's own disk is 1, and so is its alias under /Volumes; a share and a card are on others; anything else can't be read. */
  function macDevices(): { device: (path: string) => number | null; asked: string[] } {
    const known: Record<string, number> = {
      '/': 1,
      '/Users/pat': 1,
      '/Volumes': 1,
      '/Volumes/Macintosh HD': 1,
      '/Volumes/Macintosh HD/Users/pat/Backups': 1,
      '/Volumes/OfficeNAS': 7,
      '/Volumes/OfficeNAS/Backups': 7,
      '/Volumes/SD Card': 9
    }
    const asked: string[] = []
    return { asked, device: (path) => (asked.push(path), known[path] ?? null) }
  }

  it('leaves the Mac’s own disk under /Volumes out, and keeps a share, a card and a pulled-out drive in (P9.75o)', () => {
    const { device, asked } = macDevices()
    // The alias of the Mac's own disk, and a folder not made yet on it (its nearest folder that exists is read).
    expect(onMacDrive('/Volumes/Macintosh HD/Users/pat/Backups', 'darwin', MAC_DRIVES, device)).toBe(false)
    expect(onMacDrive('/Volumes/Macintosh HD/Users/pat/Backups/New', 'darwin', MAC_DRIVES, device)).toBe(false)
    // A network share and a card are on devices of their own; a share can't be told from a drive, so both count.
    expect(onMacDrive('/Volumes/OfficeNAS/Backups', 'darwin', MAC_DRIVES, device)).toBe(true)
    expect(onMacDrive('/Volumes/SD Card/AETERNA backups', 'darwin', MAC_DRIVES, device)).toBe(true)
    // A drive already pulled out: nothing of it can be read, and /Volumes itself (the Mac's own disk) is never asked.
    asked.length = 0
    expect(onMacDrive('/Volumes/Gone Drive/AETERNA backups', 'darwin', MAC_DRIVES, device)).toBe(true)
    expect(asked).toEqual(['/', '/Volumes/Gone Drive/AETERNA backups', '/Volumes/Gone Drive'])
    // The Mac's own disk unreadable: P9.75f's rule, a folder under /Volumes/ counts.
    expect(onMacDrive('/Volumes/Macintosh HD/Users/pat/Backups', 'darwin', MAC_DRIVES, () => null)).toBe(true)
    // Off /Volumes/, and on every other system, no device is read.
    asked.length = 0
    expect(onMacDrive('/Users/pat/Backups', 'darwin', MAC_DRIVES, device)).toBe(false)
    expect(onMacDrive('/Volumes', 'darwin', MAC_DRIVES, device)).toBe(false)
    for (const platform of ['win32', 'linux'] as const) {
      expect(onMacDrive('/Volumes/OfficeNAS/Backups', platform, MAC_DRIVES, device)).toBe(false)
      expect(onMacDrive('/Volumes/SD Card/AETERNA backups', platform, MAC_DRIVES, device)).toBe(false)
    }
    expect(asked).toEqual([])
  })

  it('on a Mac, a backup to its own disk through /Volumes carries no reminder; one to a share does (P9.75o)', async () => {
    const p = practice()
    const drives = scratch('aeterna-volumes-')
    const store = join(drives, 'Macintosh HD', 'AETERNA backups')
    const ownDisk = () => 1
    const done = await makeBackup(source(p), store, { kind: 'manual', actor: partner, note: null, platform: 'darwin', macDrives: drives, macDevice: ownDisk })
    expect('ejectReminder' in done).toBe(false)
    // A folder there on another device (a share or a drive) carries it.
    const other = (path: string) => (path === '/' ? 1 : 2)
    const onShare = await makeBackup(source(p), join(drives, 'OfficeNAS', 'AETERNA backups'), { kind: 'manual', actor: partner, note: null, platform: 'darwin', macDrives: drives, macDevice: other })
    expect(onShare.ejectReminder).toBe(EJECT_REMINDER)
  })

  it('on Windows (and Linux), the same backups keep today’s result and today’s words', async () => {
    for (const platform of ['win32', 'linux'] as const) {
      const { made } = backupToDrive(platform)
      const done = await made
      expect(Object.keys(done).sort()).toEqual(['bytes', 'fileName', 'header', 'id', 'newDocuments', 'path', 'store'])
      for (const pullAt of ['writing', 'checking'] as const) {
        const pulled = backupToDrive(platform, pullAt)
        await expect(pulled.made).rejects.toThrow(TODAY.away)
      }
    }
  })
})

function copyFolder(from: string, to: string): void {
  cpSync(from, to, { recursive: true })
}
