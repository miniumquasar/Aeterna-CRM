import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AUDIT_KEY_AFTER_RESTORE, AUDIT_KEY_FILE, auditKeyAfterRestorePath, networkAuditKeyFile, startAuditKey, startNetworkStretchAgain, type AuditKeyStartup } from '@main/access/audit-key'
import { AUDIT_HEAD_KEY, AUDIT_KEYED_ACTION, entryHash, recordChange, useAuditKey, verifyAuditChain, type StretchPc } from '@main/access/audit'
import { dataPathsFor, dataRootDigest, type RootProbe } from '@main/app/paths'
import { applyPendingRestore, restoreMarkerPath, type RestorePaths } from '@main/backup/restore'
import { readDatabaseKey, writeDatabaseKey, type KeyProtector } from '@main/db/key-file'
import { actorFor, createTestDb } from '../helpers/db'

type Db = ReturnType<typeof createTestDb>['db']

const dirs: string[] = []
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-audit-key-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  useAuditKey(null)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A key store for one account: it opens only what it sealed, as DPAPI does. */
function fakeKeyStore(account: string, over: Partial<KeyProtector> = {}): KeyProtector {
  const mark = `sealed-for-${account}:`
  return {
    available: () => true,
    protect: (plain) => Buffer.from(mark + [...plain].reverse().join(''), 'utf8'),
    unprotect: (sealed) => {
      const text = sealed.toString('utf8')
      if (!text.startsWith(mark)) throw new Error('The key store did not seal this.')
      return [...text.slice(mark.length)].reverse().join('')
    },
    ...over
  }
}

function start(db: Db, file: string, protector: KeyProtector | null): { outcome: ReturnType<typeof startAuditKey>; notices: Array<[string, string]> } {
  const notices: Array<[string, string]> = []
  const deps: AuditKeyStartup = { db, file, protector, now: new Date('2026-11-15T10:00:00Z'), notice: (level, message) => notices.push([level, message]), line: () => {} }
  return { outcome: startAuditKey(deps), notices }
}

function rows(db: Db): Array<Record<string, unknown>> {
  return db.prepare('SELECT * FROM audit_log ORDER BY id').all() as Array<Record<string, unknown>>
}

function write(db: Db, n: number): void {
  for (let i = 0; i < n; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
}

describe('the audit MAC key at start-up (OD-12)', () => {
  it('makes a sealed key on first run, keys the chain, and records the switch-over in the file', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    write(db, 2)
    const { outcome, notices } = start(db, file, fakeKeyStore('pat'))
    expect(outcome).toEqual({ state: 'keyed', created: true, keyedFromId: 3 })
    expect(notices).toEqual([])
    const text = readFileSync(file, 'utf8')
    const contents = JSON.parse(text)
    expect(contents).toMatchObject({ version: 1, keyedFromId: 3, createdAt: '2026-11-15T10:00:00.000Z' })
    expect(Buffer.from(contents.wrappedKey, 'base64').toString('utf8')).toMatch(/^sealed-for-pat:[0-9a-f]{64}$/)
    expect(text).not.toMatch(/"key"/)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readdirSync(join(file, '..'))).toEqual([AUDIT_KEY_FILE])
    expect(rows(db)[2]).toMatchObject({ id: 3, action: AUDIT_KEYED_ACTION })
    write(db, 1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 4 })
  })

  it('reads the same key on the next start and doesn’t record another switch-over', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    start(db, file, fakeKeyStore('pat'))
    write(db, 2)
    const before = readFileSync(file, 'utf8')
    useAuditKey(null)
    const { outcome } = start(db, file, fakeKeyStore('pat'))
    expect(outcome).toEqual({ state: 'keyed', created: false, keyedFromId: 1 })
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(rows(db).filter((r) => r.action === AUDIT_KEYED_ACTION)).toHaveLength(1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 3 })
  })

  it('reads a chain rewritten without its switch-over as unkeyed, and doesn’t cover it with a fresh one', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    write(db, 1)
    start(db, file, fakeKeyStore('pat'))
    write(db, 1)
    // Someone with only the database key: rewrite from the switch-over on as unkeyed, and clear the cache.
    db.exec('DROP TRIGGER audit_log_append_only_update')
    const all = rows(db)
    let prev = all[0].hash as string
    for (const r of all.slice(1)) db.prepare('UPDATE audit_log SET hash = ? WHERE id = ?').run(String(r.id).padStart(64, '0'), r.id)
    let last = { id: 0, hash: '' }
    for (const r of all.slice(1)) {
      const rest: Record<string, unknown> = { ...r, action: 'tasks.update', entity: 'task', prev_hash: prev }
      delete rest.hash
      const hash = entryHash(rest as unknown as Parameters<typeof entryHash>[0])
      db.prepare("UPDATE audit_log SET action = 'tasks.update', entity = 'task', prev_hash = ?, hash = ? WHERE id = ?").run(prev, hash, r.id)
      prev = hash
      last = { id: r.id as number, hash }
    }
    db.prepare('UPDATE app_meta SET value = ? WHERE key = ?').run(JSON.stringify(last), AUDIT_HEAD_KEY)
    db.prepare("DELETE FROM app_meta WHERE key = 'audit_keyed_from'").run()
    useAuditKey(null)
    start(db, file, fakeKeyStore('pat'))
    expect(rows(db).filter((r) => r.action === AUDIT_KEYED_ACTION)).toHaveLength(0)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 2, reason: 'unkeyed' })
  })

  it('keys afresh, and says so, when the database is older than the recorded switch-over (a restored backup)', () => {
    const file = join(tempDir(), AUDIT_KEY_FILE)
    const first = createTestDb().db
    write(first, 3)
    start(first, file, fakeKeyStore('pat'))
    expect(JSON.parse(readFileSync(file, 'utf8')).keyedFromId).toBe(4)
    useAuditKey(null)
    const restored = createTestDb().db
    write(restored, 2)
    const { outcome, notices } = start(restored, file, fakeKeyStore('pat'))
    expect(outcome).toEqual({ state: 'keyed', created: false, keyedFromId: 3 })
    expect(notices).toEqual([['info', expect.stringMatching(/from before it was keyed/)]])
    expect(JSON.parse(readFileSync(file, 'utf8')).keyedFromId).toBe(3)
    expect(verifyAuditChain(restored)).toEqual({ ok: true, entries: 3 })
  })

  it('leaves the chain unkeyed where there is no key store', () => {
    const { db } = createTestDb()
    const dir = tempDir()
    const file = join(dir, AUDIT_KEY_FILE)
    write(db, 1)
    expect(start(db, file, null).outcome).toEqual({ state: 'no_key_store' })
    expect(start(db, file, fakeKeyStore('pat', { available: () => false })).outcome).toEqual({ state: 'no_key_store' })
    expect(readdirSync(dir)).toEqual([])
    write(db, 1)
    expect(rows(db).map((r) => r.action)).toEqual(['tasks.update', 'tasks.update'])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 2 })
  })

  it('never replaces a key this account can’t unseal, and says the keyed part can’t be checked here', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    start(db, file, fakeKeyStore('pat'))
    write(db, 1)
    const before = readFileSync(file, 'utf8')
    useAuditKey(null)
    const { outcome, notices } = start(db, file, fakeKeyStore('sam'))
    expect(outcome).toEqual({ state: 'locked' })
    expect(notices).toEqual([['warning', expect.stringMatching(/can’t be checked here/)]])
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 1, reason: 'key_unavailable' })
  })

  it('treats a damaged key file as one it can’t open, and leaves it alone', () => {
    const { db } = createTestDb()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    writeFileSync(file, '{ not json')
    const { outcome, notices } = start(db, file, fakeKeyStore('pat'))
    expect(outcome).toEqual({ state: 'locked' })
    expect(notices).toHaveLength(1)
    expect(readFileSync(file, 'utf8')).toBe('{ not json')
  })
})

describe('the audit key after a restore from another PC (07 §44.2, OD-86)', () => {
  const NOW = new Date('2026-11-15T10:00:00Z')
  const STAMP = '20261115-100000'
  /** PC A's database key, as typed from its recovery sheet on PC B, and PC B's own. */
  const KEY_A = 'ab'.repeat(32)
  const KEY_B = 'cd'.repeat(32)

  /** PC A's practice: two entries before any key, the switch-over at 3, then `after` more, keyed by PC A's audit key. */
  function keyedOnA(after = 2): Db {
    const db = createTestDb().db
    write(db, 2)
    start(db, join(tempDir(), AUDIT_KEY_FILE), fakeKeyStore('pat-on-a'))
    write(db, after)
    useAuditKey(null)
    return db
  }

  /** PC B's audit key file, made at PC B's own first start. */
  function keyFileOnB(): string {
    const file = join(tempDir(), AUDIT_KEY_FILE)
    start(createTestDb().db, file, fakeKeyStore('pat-on-b'))
    useAuditKey(null)
    return file
  }

  /** PC B's data folder with a restore staged as stageRestore() leaves it; the database files stand in (opening them is faked). */
  function stagedOnB(dir: string, typedKey: string | null): RestorePaths {
    const paths = { root: dir, database: join(dir, 'aeterna.db'), keyFile: join(dir, 'database-key.json'), documents: join(dir, 'documents') }
    writeDatabaseKey(paths.keyFile, KEY_B)
    writeFileSync(paths.database, 'PC B’s database')
    mkdirSync(join(dir, 'restore-staging'))
    writeFileSync(join(dir, 'restore-staging', 'aeterna.db'), 'PC A’s database')
    const marker = { version: 3, database: join('restore-staging', 'aeterna.db'), documentsDir: null, fileName: 'practice.aeterna', backupMadeAt: null, requestedBy: null, requestedAt: NOW.toISOString(), clients: 2, documentCount: 0 }
    writeFileSync(restoreMarkerPath(dir), JSON.stringify(typedKey ? { ...marker, key: typedKey } : marker))
    return paths
  }

  const switchOvers = (db: Db): unknown[] => rows(db).filter((r) => r.action === AUDIT_KEYED_ACTION).map((r) => r.id)

  it('sets this PC’s key aside once the restored database opens, and keys a new stretch at the start (PC A’s database, PC B’s key file)', () => {
    const db = keyedOnA()
    const fileB = keyFileOnB()
    const dirB = dirname(fileB)
    const before = readFileSync(fileB, 'utf8')

    expect(applyPendingRestore(stagedOnB(dirB, KEY_A), NOW, () => true).restored).toBe(true)
    expect(existsSync(fileB)).toBe(false)
    expect(readFileSync(join(dirB, `${AUDIT_KEY_FILE}.before-restore-${STAMP}`), 'utf8')).toBe(before)
    expect(existsSync(join(dirB, `aeterna.before-restore-${STAMP}.db`))).toBe(true)
    expect(existsSync(auditKeyAfterRestorePath(fileB))).toBe(true)

    // The start that follows, with PC A's database open on PC B.
    const { outcome, notices } = start(db, fileB, fakeKeyStore('pat-on-b'))
    expect(outcome).toEqual({ state: 'keyed', created: true, keyedFromId: 6 })
    expect(notices).toEqual([['info', 'The audit log was keyed on another PC up to entry 5. From entry 6 it is keyed on this PC.']])
    expect(existsSync(auditKeyAfterRestorePath(fileB))).toBe(false)
    const contents = JSON.parse(readFileSync(fileB, 'utf8'))
    expect(contents).toMatchObject({ version: 1, keyedFromId: 6, keyedElsewhereBefore: true })
    expect(Buffer.from(contents.wrappedKey, 'base64').toString('utf8')).toMatch(/^sealed-for-pat-on-b:[0-9a-f]{64}$/)
    expect(rows(db)[5]).toMatchObject({ id: 6, action: AUDIT_KEYED_ACTION, summary: 'The audit log is keyed on this PC from this entry on' })
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 6, keyedElsewhere: { fromId: 3, toId: 5 } })
    write(db, 1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 7, keyedElsewhere: { fromId: 3, toId: 5 } })

    // Later starts read the flag back from the file: no notice, no further switch-over, still in order.
    useAuditKey(null)
    expect(start(db, fileB, fakeKeyStore('pat-on-b'))).toEqual({ outcome: { state: 'keyed', created: false, keyedFromId: 6 }, notices: [] })
    expect(switchOvers(db)).toEqual([3, 6])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 7, keyedElsewhere: { fromId: 3, toId: 5 } })
    db.exec('DROP TRIGGER audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = 7").run()
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 7, reason: 'changed' })
  })

  it('leaves the audit key alone when the restored database won’t open and everything is put back', () => {
    const fileB = keyFileOnB()
    const dirB = dirname(fileB)
    const before = readFileSync(fileB, 'utf8')
    const paths = stagedOnB(dirB, KEY_A)
    expect(applyPendingRestore(paths, NOW, () => false).restored).toBe(false)
    expect(readDatabaseKey(paths.keyFile)).toBe(KEY_B)
    expect(readFileSync(fileB, 'utf8')).toBe(before)
    expect(readdirSync(dirB).filter((f) => f.startsWith('audit-key'))).toEqual([AUDIT_KEY_FILE])
  })

  it('changes nothing for a restore that keeps the key', () => {
    for (const typed of [null, KEY_B]) {
      const fileB = keyFileOnB()
      const dirB = dirname(fileB)
      const before = readFileSync(fileB, 'utf8')
      expect(applyPendingRestore(stagedOnB(dirB, typed), NOW, () => true).restored).toBe(true)
      expect(readFileSync(fileB, 'utf8')).toBe(before)
      // No marker beside it, so the next start takes today's path.
      expect(readdirSync(dirB).filter((f) => f.startsWith('audit-key'))).toEqual([AUDIT_KEY_FILE])
    }
  })

  it('still sets the key aside when an earlier start was cut off after the restored database went in', () => {
    const fileB = keyFileOnB()
    const dirB = dirname(fileB)
    const paths = stagedOnB(dirB, KEY_A)
    // As the cut-off start left it: PC B's database and key file aside, PC A's in place.
    const m = JSON.parse(readFileSync(restoreMarkerPath(dirB), 'utf8'))
    renameSync(paths.database, join(dirB, 'aeterna.before-restore-cut.db'))
    renameSync(join(dirB, m.database), paths.database)
    renameSync(paths.keyFile, join(dirB, 'database-key.json.before-restore-cut'))
    writeDatabaseKey(paths.keyFile, KEY_A)
    writeFileSync(restoreMarkerPath(dirB), JSON.stringify({ ...m, safety: 'aeterna.before-restore-cut.db', keyAside: 'database-key.json.before-restore-cut', auditKeyAfresh: true }))
    expect(applyPendingRestore(paths, NOW, () => true).restored).toBe(true)
    expect(existsSync(fileB)).toBe(false)
    expect(existsSync(join(dirB, `${AUDIT_KEY_FILE}.before-restore-${STAMP}`))).toBe(true)
    expect(existsSync(auditKeyAfterRestorePath(fileB))).toBe(true)
  })

  it('sets aside a key file still there beside the marker, never writing over it', () => {
    const db = keyedOnA()
    const fileB = keyFileOnB()
    const before = readFileSync(fileB, 'utf8')
    writeFileSync(join(dirname(fileB), AUDIT_KEY_AFTER_RESTORE), '{}')
    const { outcome, notices } = start(db, fileB, fakeKeyStore('pat-on-b'))
    expect(outcome).toEqual({ state: 'keyed', created: true, keyedFromId: 6 })
    expect(notices).toHaveLength(1)
    expect(readFileSync(join(dirname(fileB), `${AUDIT_KEY_FILE}.set-aside-${STAMP}`), 'utf8')).toBe(before)
    expect(readFileSync(fileB, 'utf8')).not.toBe(before)
    expect(existsSync(auditKeyAfterRestorePath(fileB))).toBe(false)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 6, keyedElsewhere: { fromId: 3, toId: 5 } })
  })

  it('says only where this PC’s keying starts when the restored log was never keyed', () => {
    const db = createTestDb().db
    write(db, 2)
    const file = join(tempDir(), AUDIT_KEY_FILE)
    writeFileSync(auditKeyAfterRestorePath(file), '{}')
    const { outcome, notices } = start(db, file, fakeKeyStore('pat-on-b'))
    expect(outcome).toEqual({ state: 'keyed', created: true, keyedFromId: 3 })
    expect(notices).toEqual([['info', 'The audit log is keyed on this PC from entry 3.']])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 3 })
  })

  it('takes the marker away where there is no key store, leaving the restored log as it is', () => {
    const db = keyedOnA()
    const file = join(tempDir(), AUDIT_KEY_FILE)
    writeFileSync(auditKeyAfterRestorePath(file), '{}')
    expect(start(db, file, null)).toEqual({ outcome: { state: 'no_key_store' }, notices: [] })
    expect(readdirSync(dirname(file))).toEqual([])
    expect(switchOvers(db)).toEqual([3])
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 3, reason: 'key_unavailable' })
  })

  it('starts this PC’s stretch again when a database from before it is restored under the same key', () => {
    const db = keyedOnA()
    const fileB = keyFileOnB()
    applyPendingRestore(stagedOnB(dirname(fileB), KEY_A), NOW, () => true)
    start(db, fileB, fakeKeyStore('pat-on-b'))
    expect(JSON.parse(readFileSync(fileB, 'utf8'))).toMatchObject({ keyedFromId: 6, keyedElsewhereBefore: true })
    useAuditKey(null)
    // An older backup of PC A's, restored on PC B with the key it already holds: entries 1 to 4, keyed on PC A from 3.
    const older = keyedOnA(1)
    const { outcome, notices } = start(older, fileB, fakeKeyStore('pat-on-b'))
    expect(outcome).toEqual({ state: 'keyed', created: false, keyedFromId: 5 })
    expect(notices).toEqual([['info', expect.stringMatching(/from before it was keyed \(entry 6\)/)]])
    expect(JSON.parse(readFileSync(fileB, 'utf8'))).toMatchObject({ keyedFromId: 5, keyedElsewhereBefore: true })
    expect(switchOvers(older)).toEqual([3, 5])
    expect(verifyAuditChain(older)).toEqual({ ok: true, entries: 5, keyedElsewhere: { fromId: 3, toId: 4 } })
  })
})

describe('a keyed log whose key file is missing (P2.46b)', () => {
  const NOTICE =
    'The audit log is keyed from entry 2 on, but its key file isn’t in this data folder (it was made on another PC, or the file was removed). ' +
    'The audit log still works, but entries 2 on can’t be checked here. No new key was made.'

  /** Start-up step 3 with its notices and log lines kept. */
  function startKept(db: Db, file: string, protector: KeyProtector | null): { outcome: ReturnType<typeof startAuditKey>; notices: Array<[string, string]>; lines: string[] } {
    const notices: Array<[string, string]> = []
    const lines: string[] = []
    const outcome = startAuditKey({ db, file, protector, now: new Date('2026-11-15T10:00:00Z'), notice: (level, message) => notices.push([level, message]), line: (message) => lines.push(message) })
    return { outcome, notices, lines }
  }

  /** One entry before any key, the switch-over at 2, two keyed entries after it; then the key file is taken out of the data folder (kept, to put back). */
  function keyedThenMissing(): { db: Db; dir: string; file: string; saved: string } {
    const { db } = createTestDb()
    const dir = tempDir()
    const file = join(dir, AUDIT_KEY_FILE)
    write(db, 1)
    expect(start(db, file, fakeKeyStore('pat')).outcome).toEqual({ state: 'keyed', created: true, keyedFromId: 2 })
    write(db, 2)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 4 })
    useAuditKey(null)
    const saved = readFileSync(file, 'utf8')
    rmSync(file)
    // Something else in the data folder, so "nothing written" is checked against a listing that isn't empty.
    writeFileSync(join(dir, 'aeterna.db'), 'the practice database')
    return { db, dir, file, saved }
  }

  const switchOvers = (db: Db): unknown[] => rows(db).filter((r) => r.action === AUDIT_KEYED_ACTION).map((r) => r.id)

  it('makes no key and writes nothing, says so once a start, checks the keyed part as unavailable, and is keyed again once the file is back', () => {
    const { db, dir, file, saved } = keyedThenMissing()
    const listing = readdirSync(dir).sort()
    for (let i = 0; i < 2; i++) {
      const { outcome, notices, lines } = startKept(db, file, fakeKeyStore('pat'))
      expect(outcome).toEqual({ state: 'missing', keyedFromId: 2 })
      expect(notices).toEqual([['warning', NOTICE]])
      expect(lines).toHaveLength(1)
      expect(existsSync(file)).toBe(false)
      expect(readdirSync(dir).sort()).toEqual(listing)
      expect(switchOvers(db)).toEqual([2])
      expect(rows(db)).toHaveLength(4)
      expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 2, reason: 'key_unavailable' })
    }

    // The original file put back before anything else is written.
    writeFileSync(file, saved)
    expect(startKept(db, file, fakeKeyStore('pat'))).toMatchObject({ outcome: { state: 'keyed', created: false, keyedFromId: 2 }, notices: [] })
    expect(readFileSync(file, 'utf8')).toBe(saved)
    expect(switchOvers(db)).toEqual([2])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 4 })
  })

  it('finds the switch-over by its action and entity, the earliest one, whatever app_meta says', () => {
    const { db, file } = keyedThenMissing()
    db.prepare("DELETE FROM app_meta WHERE key = 'audit_keyed_from'").run()
    expect(startKept(db, file, fakeKeyStore('pat')).outcome).toEqual({ state: 'missing', keyedFromId: 2 })
    db.prepare("INSERT INTO app_meta (key, value, created_at, updated_at) VALUES ('audit_keyed_from', '4', '2026-11-15T10:00:00.000Z', '2026-11-15T10:00:00.000Z')").run()
    expect(startKept(db, file, fakeKeyStore('pat')).outcome).toEqual({ state: 'missing', keyedFromId: 2 })
  })

  it('hashes entries written while the file is missing with SHA-256, and records no switch-over over them', () => {
    const { db, file } = keyedThenMissing()
    startKept(db, file, fakeKeyStore('pat'))
    write(db, 1)
    const { hash, ...rest } = rows(db)[4]
    expect(entryHash(rest as unknown as Parameters<typeof entryHash>[0])).toBe(hash)
    expect(switchOvers(db)).toEqual([2])
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 2, reason: 'key_unavailable' })
  })

  it('never reports the keyed entries as changed, as a fresh key adopting the switch-over did (a copy opened on another PC)', () => {
    const { db, dir, file } = keyedThenMissing()
    const checks: Array<ReturnType<typeof verifyAuditChain>> = []
    for (let i = 0; i < 3; i++) {
      // Another PC's key store: the copied database came without its audit-key.json.
      startKept(db, file, fakeKeyStore('sam'))
      checks.push(verifyAuditChain(db))
      write(db, 1)
      checks.push(verifyAuditChain(db))
      useAuditKey(null)
    }
    expect(checks.map((c) => (c.ok ? 'ok' : c.reason))).toEqual(Array(6).fill('key_unavailable'))
    expect(checks.every((c) => !c.ok && c.firstBadId === 2)).toBe(true)
    expect(readdirSync(dir)).toEqual(['aeterna.db'])
  })

  it('keys a log with no switch-over as before, empty or not, with no notice', () => {
    for (const entries of [0, 2]) {
      const { db } = createTestDb()
      write(db, entries)
      const file = join(tempDir(), AUDIT_KEY_FILE)
      expect(startKept(db, file, fakeKeyStore('pat'))).toMatchObject({ outcome: { state: 'keyed', created: true, keyedFromId: entries + 1 }, notices: [] })
      expect(existsSync(file)).toBe(true)
      useAuditKey(null)
    }
  })
})

describe('a network folder’s audit key, kept on each PC (07 §58.3, OD-108)', () => {
  const NOW = new Date('2026-11-15T10:00:00Z')
  const NOTICE = 'This PC keys its own part of the practice’s audit log. Parts written on other PCs are checked there.'
  type Pc = 'A' | 'B'
  const PCS: Record<Pc, StretchPc> = { A: { pcId: 'A'.repeat(26), pc: 'PC-A' }, B: { pcId: 'B'.repeat(26), pc: 'PC-B' } }
  type OnPcs = Record<Pc, { file: string; store: KeyProtector }>

  /** Two PCs on one network root: each its own PC folder (its keys folder not made yet) and its own key store. */
  function twoPcs(root: string): OnPcs {
    return {
      A: { file: networkAuditKeyFile(tempDir(), root), store: fakeKeyStore('pat-on-a') },
      B: { file: networkAuditKeyFile(tempDir(), root), store: fakeKeyStore('sam-on-b') }
    }
  }

  /** Step 3 on `pc`, after step 2 took a new strict lease (or, with `newLease` false, only loading its key to check the log). */
  function startOn(db: Db, on: OnPcs, pc: Pc, newLease = true): { outcome: ReturnType<typeof startAuditKey>; notices: Array<[string, string]> } {
    const notices: Array<[string, string]> = []
    const deps: AuditKeyStartup = {
      db,
      file: on[pc].file,
      protector: on[pc].store,
      now: NOW,
      notice: (level, message) => notices.push([level, message]),
      line: () => {},
      network: { pc: PCS[pc], newLease }
    }
    return { outcome: startAuditKey(deps), notices }
  }

  const switchOvers = (db: Db): unknown[] => rows(db).filter((r) => r.action === AUDIT_KEYED_ACTION).map((r) => r.id)
  const stretchesIn = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8')).stretches

  function edit(db: Db, id: number): void {
    db.exec('DROP TRIGGER IF EXISTS audit_log_append_only_update')
    db.prepare("UPDATE audit_log SET summary = 'edited' WHERE id = ?").run(id)
  }

  it('keeps the key in this PC’s folder, beside the folder’s database key and named by the same digest', () => {
    const probe: RootProbe = { platform: 'win32', isNetworkDrive: () => false }
    const root = '\\\\office-nas\\practice\\AETERNA CRM'
    const pcFolder = join(tempDir(), 'pc')
    const paths = dataPathsFor(root, probe, { pcFolder, networkFolders: true })
    expect(paths.kind).toBe('network')
    expect(basename(paths.keyFile)).toBe(`database-key-${dataRootDigest(root, probe)}.json`)
    expect(networkAuditKeyFile(pcFolder, root, probe)).toBe(join(dirname(paths.keyFile), `audit-key-${dataRootDigest(root, probe)}.json`))
    expect(() => networkAuditKeyFile(' ', root, probe)).toThrow(/PC’s folder/)
  })

  it('makes this PC’s key in its folder and starts its stretch, with one notice, never reading a key file in the root', () => {
    const root = tempDir()
    // Read, this would be a damaged file: today's path would say the key can't be opened here.
    writeFileSync(join(root, AUDIT_KEY_FILE), '{ not json')
    const { db } = createTestDb()
    write(db, 2)
    const on = twoPcs(root)
    const { outcome, notices } = startOn(db, on, 'A')
    expect(outcome).toEqual({ state: 'keyed', created: true, keyedFromId: 3 })
    expect(notices).toEqual([['info', NOTICE]])
    expect(readdirSync(root)).toEqual([AUDIT_KEY_FILE])
    expect(readFileSync(join(root, AUDIT_KEY_FILE), 'utf8')).toBe('{ not json')
    const contents = JSON.parse(readFileSync(on.A.file, 'utf8'))
    expect(contents).toMatchObject({ version: 1, keyedFromId: 3, stretches: [3], createdAt: NOW.toISOString() })
    expect(Buffer.from(contents.wrappedKey, 'base64').toString('utf8')).toMatch(/^sealed-for-pat-on-a:[0-9a-f]{64}$/)
    if (process.platform !== 'win32') expect(statSync(on.A.file).mode & 0o777).toBe(0o600)
    expect(rows(db)[2]).toMatchObject({ id: 3, action: AUDIT_KEYED_ACTION, entity: 'audit_log' })
    expect(JSON.parse(rows(db)[2].after_json as string)).toEqual(PCS.A)
    write(db, 1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 4 })
  })

  it('starts no stretch at a new lease while the newest entry is already in one of this PC’s own', () => {
    const { db } = createTestDb()
    const on = twoPcs(tempDir())
    startOn(db, on, 'A')
    write(db, 2)
    const before = readFileSync(on.A.file, 'utf8')
    useAuditKey(null)
    expect(startOn(db, on, 'A')).toEqual({ outcome: { state: 'keyed', created: false, keyedFromId: 1 }, notices: [] })
    expect(readFileSync(on.A.file, 'utf8')).toBe(before)
    expect(switchOvers(db)).toEqual([1])
    write(db, 1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 4 })
  })

  it('makes a second PC its own key and stretch on its first start, though the log already holds the first PC’s switch-over', () => {
    const { db } = createTestDb()
    const on = twoPcs(tempDir())
    write(db, 1)
    startOn(db, on, 'A')
    write(db, 1)
    useAuditKey(null)
    const { outcome, notices } = startOn(db, on, 'B')
    expect(outcome).toEqual({ state: 'keyed', created: true, keyedFromId: 4 })
    expect(notices).toEqual([['info', NOTICE]])
    expect(stretchesIn(on.B.file)).toEqual([4])
    expect(stretchesIn(on.A.file)).toEqual([2])
    write(db, 1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 5, otherStretches: [{ from: 2, to: 3, pc: 'PC-A' }] })
  })

  it('alternates two PCs on one database over four leases, each checking its own stretches and reporting the other’s', () => {
    const { db } = createTestDb()
    const on = twoPcs(tempDir())
    write(db, 2)
    const leases: Array<{ pc: Pc; switchOver: number; others: Array<{ from: number; to: number; pc: string }> }> = [
      { pc: 'A', switchOver: 3, others: [] },
      { pc: 'B', switchOver: 6, others: [{ from: 3, to: 5, pc: 'PC-A' }] },
      { pc: 'A', switchOver: 9, others: [{ from: 6, to: 8, pc: 'PC-B' }] },
      {
        pc: 'B',
        switchOver: 12,
        others: [
          { from: 3, to: 5, pc: 'PC-A' },
          { from: 9, to: 11, pc: 'PC-A' }
        ]
      }
    ]
    leases.forEach(({ pc, switchOver, others }, i) => {
      useAuditKey(null)
      const { outcome, notices } = startOn(db, on, pc)
      expect(outcome).toEqual({ state: 'keyed', created: i < 2, keyedFromId: switchOver })
      expect(notices).toEqual(i < 2 ? [['info', NOTICE]] : [])
      write(db, 2)
      expect(verifyAuditChain(db)).toEqual(others.length > 0 ? { ok: true, entries: switchOver + 2, otherStretches: others } : { ok: true, entries: switchOver + 2 })
    })
    expect(switchOvers(db)).toEqual([3, 6, 9, 12])
    expect(stretchesIn(on.A.file)).toEqual([3, 9])
    expect(stretchesIn(on.B.file)).toEqual([6, 12])
    expect(rows(db).filter((r) => r.action === AUDIT_KEYED_ACTION).map((r) => JSON.parse(r.after_json as string).pc)).toEqual(['PC-A', 'PC-B', 'PC-A', 'PC-B'])

    // Each PC checks the log as it stands, loading its key without a new lease.
    const checkOn = (pc: Pc): ReturnType<typeof verifyAuditChain> => {
      useAuditKey(null)
      startOn(db, on, pc, false)
      return verifyAuditChain(db)
    }
    expect(checkOn('A')).toEqual({
      ok: true,
      entries: 14,
      otherStretches: [
        { from: 6, to: 8, pc: 'PC-B' },
        { from: 12, to: 14, pc: 'PC-B' }
      ]
    })
    expect(switchOvers(db)).toEqual([3, 6, 9, 12])

    // An entry changed in A's stretch is found on A, and B, which can't check it, still reports that stretch.
    edit(db, 10)
    expect(checkOn('A')).toMatchObject({ ok: false, firstBadId: 10, reason: 'changed' })
    expect(checkOn('B')).toMatchObject({ ok: true, otherStretches: [{ from: 3, to: 5 }, { from: 9, to: 11 }] })
    // And one in B's stretch is found on B.
    edit(db, 13)
    expect(checkOn('B')).toMatchObject({ ok: false, firstBadId: 13, reason: 'changed' })
  })

  // ── The folder taken again at a sign-in, without a restart (P9.55c) ──────
  // Both PCs run in this one process, so `keptOn` gives the audit log back the key and stretches a PC's app kept running.

  function keptOn(on: OnPcs, pc: Pc): void {
    const contents = JSON.parse(readFileSync(on[pc].file, 'utf8'))
    useAuditKey(Buffer.from(on[pc].store.unprotect(Buffer.from(contents.wrappedKey, 'base64')), 'hex'), null, false, contents.stretches)
  }

  /** `pc` has taken the folder again, and the reopened database has passed its checks. */
  const takeAgainOn = (db: Db, on: OnPcs, pc: Pc, lines: string[] = []): number | null =>
    startNetworkStretchAgain({ db, file: on[pc].file, pc: PCS[pc], now: NOW, line: (message) => lines.push(message) })

  /** A starts and writes, lets the folder go; B starts and writes; A, still running, has its key back to take the folder again. */
  function bWroteMeanwhile(): { db: Db; on: OnPcs } {
    const { db } = createTestDb()
    const on = twoPcs(tempDir())
    write(db, 2)
    startOn(db, on, 'A')
    write(db, 2)
    startOn(db, on, 'B')
    write(db, 2)
    keptOn(on, 'A')
    return { db, on }
  }

  it('starts a stretch of this PC’s own when it takes the folder again after another PC wrote to it, each PC’s check then ok', () => {
    const { db, on } = bWroteMeanwhile()
    const lines: string[] = []
    expect(takeAgainOn(db, on, 'A', lines)).toBe(9)
    write(db, 1)
    expect(lines).toEqual(['audit key: the network folder is taken again; this PC’s stretch of its audit log keyed from entry 9'])
    expect(switchOvers(db)).toEqual([3, 6, 9])
    expect(JSON.parse(rows(db)[8].after_json as string)).toEqual(PCS.A)
    expect(JSON.parse(readFileSync(on.A.file, 'utf8'))).toMatchObject({ keyedFromId: 9, stretches: [3, 9] })
    expect(stretchesIn(on.B.file)).toEqual([6])
    // On A, A's entry 10 is checked in a stretch of A's own, and B's is reported.
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 10, otherStretches: [{ from: 6, to: 8, pc: 'PC-B' }] })
    // On B, both of A's stretches are reported, and nothing reads changed.
    startOn(db, on, 'B', false)
    const onB = verifyAuditChain(db)
    expect(onB).toEqual({ ok: true, entries: 10, otherStretches: [{ from: 3, to: 5, pc: 'PC-A' }, { from: 9, to: 10, pc: 'PC-A' }] })
    // And a change in A's new stretch is found on A.
    edit(db, 10)
    keptOn(on, 'A')
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, firstBadId: 10, reason: 'changed' })
  })

  it('starts one each time it takes the folder back, and keeps its key file’s stretches in order, each once', () => {
    const { db, on } = bWroteMeanwhile()
    expect(takeAgainOn(db, on, 'A')).toBe(9)
    write(db, 1)
    // B, still running, takes the folder back and writes.
    keptOn(on, 'B')
    expect(takeAgainOn(db, on, 'B')).toBe(11)
    write(db, 2)
    // A's file lists its two stretches out of order and one twice, as a copy edited by hand might.
    keptOn(on, 'A')
    writeFileSync(on.A.file, JSON.stringify({ ...JSON.parse(readFileSync(on.A.file, 'utf8')), stretches: [9, 3, 3] }))
    expect(takeAgainOn(db, on, 'A')).toBe(14)
    write(db, 1)
    expect(switchOvers(db)).toEqual([3, 6, 9, 11, 14])
    expect(JSON.parse(readFileSync(on.A.file, 'utf8'))).toMatchObject({ keyedFromId: 14, stretches: [3, 9, 14] })
    expect(stretchesIn(on.B.file)).toEqual([6, 11])
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 15, otherStretches: [{ from: 6, to: 8, pc: 'PC-B' }, { from: 11, to: 13, pc: 'PC-B' }] })
    startOn(db, on, 'B', false)
    expect(verifyAuditChain(db)).toEqual({
      ok: true,
      entries: 15,
      otherStretches: [
        { from: 3, to: 5, pc: 'PC-A' },
        { from: 9, to: 10, pc: 'PC-A' },
        { from: 14, to: 15, pc: 'PC-A' }
      ]
    })
  })

  it('starts none, and writes nothing, when it takes the folder again and the newest stretch is still its own', () => {
    const { db } = createTestDb()
    const on = twoPcs(tempDir())
    startOn(db, on, 'A')
    write(db, 2)
    const before = readFileSync(on.A.file, 'utf8')
    const lines: string[] = []
    expect(takeAgainOn(db, on, 'A', lines)).toBeNull()
    expect([rows(db).length, readFileSync(on.A.file, 'utf8'), lines]).toEqual([3, before, []])
    write(db, 1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 4 })
  })

  it('writes nothing when the audit log has no key on this PC: no key store, or a key file it couldn’t open at start-up', () => {
    const { db } = createTestDb()
    const on = twoPcs(tempDir())
    startOn(db, on, 'B')
    write(db, 1)
    const deps: AuditKeyStartup = { db, file: on.A.file, protector: null, now: NOW, notice: () => {}, line: () => {}, network: { pc: PCS.A, newLease: true } }
    expect(startAuditKey(deps)).toEqual({ state: 'no_key_store' })
    const lines: string[] = []
    expect(takeAgainOn(db, on, 'A', lines)).toBeNull()
    expect([existsSync(on.A.file), rows(db).length]).toEqual([false, 2])
    expect(lines).toEqual(['audit key: the network folder is taken again, and the audit log has no key on this PC; no stretch started'])
    // A key file A's account can't unseal.
    mkdirSync(dirname(on.A.file), { recursive: true })
    const locked = JSON.stringify({ version: 1, wrappedKey: 'bm90IHNlYWxlZA==', createdAt: NOW.toISOString(), keyedFromId: null, stretches: [] })
    writeFileSync(on.A.file, locked)
    expect(startAuditKey({ ...deps, protector: on.A.store })).toEqual({ state: 'locked' })
    expect(takeAgainOn(db, on, 'A')).toBeNull()
    expect([readFileSync(on.A.file, 'utf8'), rows(db).length]).toEqual([locked, 2])
  })

  it('throws, leaving the log and the key file as they were, when the switch-over can’t be written; a later try starts it', () => {
    const { db, on } = bWroteMeanwhile()
    const before = [rows(db), readFileSync(on.A.file, 'utf8')]
    db.pragma('query_only = ON')
    expect(() => takeAgainOn(db, on, 'A')).toThrow()
    db.pragma('query_only = OFF')
    expect([rows(db), readFileSync(on.A.file, 'utf8')]).toEqual(before)
    expect(takeAgainOn(db, on, 'A')).toBe(9)
    expect(stretchesIn(on.A.file)).toEqual([3, 9])
    write(db, 1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 10, otherStretches: [{ from: 6, to: 8, pc: 'PC-B' }] })
  })

  it('still starts the stretch when this PC’s key file has since been damaged, and leaves the file alone', () => {
    const { db, on } = bWroteMeanwhile()
    writeFileSync(on.A.file, '{ not json')
    const lines: string[] = []
    expect(takeAgainOn(db, on, 'A', lines)).toBe(9)
    expect(readFileSync(on.A.file, 'utf8')).toBe('{ not json')
    expect(lines).toEqual([`audit key: the network folder is taken again; this PC’s stretch keyed from entry 9, but its key file wasn’t updated (This PC’s audit key file (${on.A.file}) can’t be read.)`])
    write(db, 1)
    expect(verifyAuditChain(db)).toEqual({ ok: true, entries: 10, otherStretches: [{ from: 6, to: 8, pc: 'PC-B' }] })
  })
})
