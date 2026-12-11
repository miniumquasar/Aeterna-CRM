/**
 * Start-up's hooks (a staged restore swapped in and reported, the list of
 * backups kept through it, the audit log
 * through a whole restore on a second PC, unlocking with the recovery
 * sheet), the schedule, crash reports, the database's health and
 * Windows-style file-lock retries.
 *
 * Quit on the unlock page (`unlock.quit`, R-13) has two answers, both here:
 * the unlock window's own, before the registry exists (the window closes and
 * start-up is told nothing was unlocked), and the registry's once the
 * database is open (there is nothing to unlock). Electron is played by a
 * stand-in for the first; those tests come last, as they load the window's
 * module afresh.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3-multiple-ciphers'
import { recoveryGroups } from '@shared/domain/recovery'
import { RENDERER_ERRORS_A_MINUTE, RENDERER_ERROR_MAX_BYTES } from '@shared/contracts/system'
import { INVOKE_CHANNEL } from '@shared/ipc/transport'
import { recordChange, useAuditKey, verifyAuditChain } from '@main/access/audit'
import { AUDIT_KEY_FILE, startAuditKey, type AuditKeyOutcome } from '@main/access/audit-key'
import { createMemoryLogger } from '@main/app/logger'
import { addStartupNotice, clearStartupNotices, startupNotices } from '@main/app/notices'
import type { DataPaths } from '@main/app/paths'
import { makeBackup } from '@main/backup/create'
import { opensWithKey } from '@main/backup/database-copy'
import { backupEnvironment } from '@main/backup/environment'
import { applyPendingRestore as applyStagedRestore, restoreMarkerPath, stageRestore } from '@main/backup/restore'
import { runAutomaticIfDue } from '@main/backup/service'
import { automaticToRemove, isDue, nextDue } from '@main/backup/schedule'
import { namedFor } from '@main/backup/store'
import { applyPendingRestore } from '@main/backup/startup'
import { UnlockRefused, unlockWithSheet } from '@main/backup/unlock'
import { applyKey, openDatabase, type Db } from '@main/db/connection'
import { readDatabaseKey, useKeyProtector, type KeyProtector } from '@main/db/key-file'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { reportRendererError, rendererErrorText, resetRendererErrorLimit } from '@main/ipc/system'
import { initFieldCrypto } from '@main/security/field-crypto'
import { keyFingerprint } from '@main/security/recovery-sheet'
import { openPracticeDatabase } from '@main/startup/database'
import { removeWithRetry, renameWithRetry, withRetry, writeFileAtomic } from '@main/system/atomic-write'
import { listCrashReports, watchMainProcess, writeCrashReport } from '@main/system/crash-reports'
import { databaseHealth } from '@main/system/health'
import { actorFor, createTestDb } from '../../helpers/db'
import { createTestIpc } from '../../helpers/ipc'
import { KEY, OTHER_KEY, TEST_PASSWORD, cleanUp, kit, practice, scratch, track, type Practice } from './helpers'

afterEach(() => {
  cleanUp()
  clearStartupNotices()
})

describe('start-up: a staged restore', () => {
  it('is swapped in before the key is read, and reported for the status banner', async () => {
    const p = practice()
    const made = await makeBackup(
      { db: p.db, dbPath: p.paths.database, docsDir: p.paths.documents, workDir: join(p.paths.root, 'w'), databaseKey: KEY, appVersion: '1.0.0', fileName: namedFor(null), now: () => new Date() },
      p.paths.backups,
      { kind: 'manual', actor: actorFor('partner'), note: null }
    )
    await stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: actorFor('partner'), now: new Date() })
    p.close()
    const log = createMemoryLogger()
    await applyPendingRestore({ paths: p.paths, log, now: new Date() })
    expect(startupNotices()).toEqual([expect.objectContaining({ level: 'info', message: expect.stringMatching(/^Restored the backup made/) })])
    expect(log.lines.join('\n')).not.toContain(KEY)
    clearStartupNotices()
    await applyPendingRestore({ paths: p.paths, log, now: new Date() })
    expect(startupNotices()).toEqual([])
  })

  it('keeps the list of backups: the one restored, still by whoever made it, the two made after it and one before (P4.22a)', async () => {
    const k = kit()
    // One the manager makes before the one restored: the restored database lists it, but not its later test.
    k.ipc.signInAs('manager')
    const earliest = await k.ipc.ok('backup.create', undefined)
    k.clock.now = new Date('2026-10-20T09:30:00.000Z')
    k.ipc.signInAs('partner')
    const restored = await k.ipc.ok('backup.create', { note: 'Before the year end' })
    // The next day the automatic backup is made, and the day after the manager makes one and tests it and the earliest.
    k.clock.now = new Date('2026-10-21T12:45:00.000Z')
    const env = backupEnvironment(k.p.db)
    if (!env.ok) throw new Error(env.reason)
    expect(await runAutomaticIfDue(k.p.db, env.env, () => k.clock.now, () => undefined)).toMatchObject({ ran: true })
    k.clock.now = new Date('2026-10-22T09:00:00.000Z')
    k.ipc.signInAs('manager')
    const later = await k.ipc.ok('backup.create', undefined)
    await k.ipc.ok('backup.test', { id: later.backup.id })
    await k.ipc.ok('backup.test', { id: earliest.backup.id })
    const listed = await k.ipc.ok('backup.list', undefined)
    expect(listed.map((b) => [b.kind, b.madeBy, b.present, b.test?.testedBy ?? null])).toEqual([
      ['manual', 'Morgan Manager', true, 'Morgan Manager'],
      ['automatic', null, true, null],
      ['manual', 'Pat Partner', true, null],
      ['manual', 'Morgan Manager', true, 'Morgan Manager']
    ])
    const before = await k.ipc.ok('backup.status', undefined)

    // The partner restores the first, and the app starts again.
    k.ipc.signInAs('partner')
    await k.reauth()
    await k.ipc.ok('backup.restore', { id: restored.backup.id })
    k.p.close()
    await applyPendingRestore({ paths: k.p.paths, log: createMemoryLogger(), now: k.clock.now })
    expect(startupNotices()).toEqual([expect.objectContaining({ level: 'info', message: expect.stringMatching(/^Restored the backup made/) })])
    const db = track(openDatabase({ file: k.p.paths.database, key: KEY }).db)
    expect((db.prepare('SELECT count(*) AS n FROM clients').get() as { n: number }).n).toBe(2)

    // The list is as it was, row for row: who made each, the note, the test; Last backup and the next automatic one follow from it.
    const ipc = createTestIpc(db, { now: () => k.clock.now })
    ipc.signInAs('manager')
    const after = await ipc.ok('backup.list', undefined)
    expect(after).toEqual(listed)
    expect(after.find((b) => b.id === restored.backup.id)).toMatchObject({ madeBy: 'Pat Partner', note: 'Before the year end', fileName: restored.backup.fileName })
    expect(await ipc.ok('backup.status', undefined)).toMatchObject({ count: 4, lastBackup: before.lastBackup, nextDue: before.nextDue, lastTest: before.lastTest })
    expect(before.nextDue).not.toBe(k.clock.now.toISOString())
  })

  it('still restores when the database it replaces is too damaged to read the list from, and says so', async () => {
    const p = practice()
    const made = await makeBackup(
      { db: p.db, dbPath: p.paths.database, docsDir: p.paths.documents, workDir: join(p.paths.root, 'w'), databaseKey: KEY, appVersion: '1.0.0', fileName: namedFor(null), now: () => new Date() },
      p.paths.backups,
      { kind: 'manual', actor: actorFor('partner'), note: null }
    )
    await stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: actorFor('partner'), now: new Date() })
    p.close()
    for (const s of ['-wal', '-shm']) rmSync(p.paths.database + s, { force: true })
    writeFileSync(p.paths.database, 'a database damaged past reading')
    const outcome = applyStagedRestore({ root: p.paths.root, database: p.paths.database, keyFile: p.paths.keyFile, documents: p.paths.documents })
    expect(outcome).toMatchObject({ restored: true, level: 'warning' })
    expect(outcome.notice).toMatch(/^Restored the backup made .* The list of backups couldn’t be carried over from the database as it was, so it shows only the backups made before this one/)
    const db = track(openDatabase({ file: p.paths.database, key: KEY }).db)
    expect((db.prepare('SELECT count(*) AS n FROM clients').get() as { n: number }).n).toBe(2)
    expect((db.prepare('SELECT count(*) AS n FROM backups').get() as { n: number }).n).toBe(0)
  })

  /** A backup of `p`'s database made straight from the engine, by the person in `role` (P4.22b). */
  const backupOf = (p: Practice, role: 'partner' | 'manager', note: string | null) =>
    makeBackup(
      { db: p.db, dbPath: p.paths.database, docsDir: p.paths.documents, workDir: join(p.paths.root, 'w'), databaseKey: p.key, appVersion: '1.0.0', fileName: namedFor(null), now: () => new Date() },
      p.paths.backups,
      { kind: 'manual', actor: actorFor(role), note }
    )
  const swapIn = (p: Practice) => applyStagedRestore({ root: p.paths.root, database: p.paths.database, keyFile: p.paths.keyFile, documents: p.paths.documents })
  const listIn = (db: Db) => db.prepare('SELECT file_name, key_fingerprint, note, made_by FROM backups ORDER BY id').all()

  it('keeps the list when a start finishes a swap an earlier start was cut off in after the restored database went in (P4.22b)', async () => {
    const p = practice()
    const restored = await backupOf(p, 'partner', 'The one restored')
    const later = await backupOf(p, 'manager', null)
    await stageRestore(restored.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: actorFor('partner'), now: new Date() })
    p.close()
    // The earlier start moved the live database aside and the restored one in, then stopped with the request still there.
    const marker = JSON.parse(readFileSync(restoreMarkerPath(p.paths.root), 'utf8')) as { database: string }
    const safety = join(p.paths.root, 'aeterna.before-restore-cut.db')
    for (const s of ['', '-wal', '-shm']) if (existsSync(p.paths.database + s)) renameSync(p.paths.database + s, safety + s)
    renameSync(join(p.paths.root, marker.database), p.paths.database)
    writeFileSync(restoreMarkerPath(p.paths.root), JSON.stringify({ ...marker, safety: 'aeterna.before-restore-cut.db' }))

    const outcome = swapIn(p)
    expect(outcome).toMatchObject({ restored: true, level: 'info' })
    expect(outcome.notice).toMatch(/kept in the data folder as aeterna\.before-restore-cut\.db/)
    const fingerprint = keyFingerprint(KEY)
    expect(listIn(track(openDatabase({ file: p.paths.database, key: KEY }).db))).toEqual([
      { file_name: restored.fileName, key_fingerprint: fingerprint, note: 'The one restored', made_by: actorFor('partner').id },
      { file_name: later.fileName, key_fingerprint: fingerprint, note: null, made_by: actorFor('manager').id }
    ])
  })

  it('keeps this PC’s own backups listed, under their own key and by nobody, when it restores another installation’s database (P4.22b)', async () => {
    // Another installation: its partner makes a backup under its key.
    const other = practice(KEY)
    const made = await backupOf(other, 'partner', null)
    other.close()
    // This PC: its own key, its people added at another moment, and a backup of its own made by its partner (the same id as the other's).
    const pc = practice(OTHER_KEY)
    pc.db.prepare("UPDATE users SET created_at = '2026-01-05T09:00:00.000Z'").run()
    const own = await backupOf(pc, 'partner', 'This PC’s own')
    // Restored with the other installation's key, typed from its recovery sheet.
    await stageRestore(made.path, KEY, { dataDir: pc.paths.root, docsDir: pc.paths.documents, writeKey: true, actor: actorFor('partner'), now: new Date() })
    pc.close()

    const outcome = swapIn(pc)
    expect(outcome).toMatchObject({ restored: true, level: 'info' })
    expect(outcome.notice).not.toMatch(/list of backups/)
    const db = track(openDatabase({ file: pc.paths.database, key: KEY }).db)
    expect(listIn(db)).toEqual([{ file_name: own.fileName, key_fingerprint: keyFingerprint(OTHER_KEY), note: 'This PC’s own', made_by: null }])
    // The restored database has a partner with that id, but not the person who made this PC's backup.
    expect(db.prepare('SELECT count(*) AS n FROM users WHERE id = ?').get(actorFor('partner').id)).toEqual({ n: 1 })
  })
})

describe('the audit log through a whole restore on a second PC (07 §44.2, OD-86)', () => {
  afterEach(() => {
    useAuditKey(null)
    useKeyProtector(null)
  })

  /** One account's key store on one PC: it opens only what it sealed, as DPAPI does. */
  function keyStoreOn(pc: string): KeyProtector {
    const mark = `sealed-on-${pc}:`
    return {
      available: () => true,
      protect: (plain) => Buffer.from(mark + [...plain].reverse().join(''), 'utf8'),
      unprotect: (sealed) => {
        const text = sealed.toString('utf8')
        if (!text.startsWith(mark)) throw new Error('This key store did not seal it.')
        return [...text.slice(mark.length)].reverse().join('')
      }
    }
  }

  /** The audit key at start-up step 3, under one PC's key store, notices to the start-up notices. */
  const auditKeyOn = (db: Db, paths: DataPaths, store: KeyProtector, now: Date): AuditKeyOutcome =>
    startAuditKey({ db, file: join(paths.root, AUDIT_KEY_FILE), protector: store, now, notice: addStartupNotice, line: () => {} })

  /** Start-up step 3 as src/main/index.ts runs it: a staged restore swapped in, the key, the database, the migrations, the audit key. */
  async function start(paths: DataPaths, store: KeyProtector, now: Date): Promise<{ db: Db; key: string; audit: AuditKeyOutcome }> {
    const opened = await openPracticeDatabase(paths, {
      applyPendingRestore,
      recoverDatabaseKey: async () => null,
      window: { preloadPath: '/p.js', rendererFile: '/index.html', devServerUrl: null },
      keyProtector: store,
      log: createMemoryLogger(),
      now: () => now,
      line: () => {}
    })
    initFieldCrypto(opened.key)
    migrate(opened.db, MIGRATIONS)
    return { db: opened.db, key: opened.key, audit: auditKeyOn(opened.db, paths, store, now) }
  }

  const actions = (db: Db): string[] => (db.prepare('SELECT action FROM audit_log ORDER BY id').all() as Array<{ action: string }>).map((r) => r.action)

  it('is in order on the second PC once restored and started, before and after that PC writes an entry', async () => {
    // PC A: two entries from before any key, then keyed under PC A's key store; a partner changes the firm's name and makes a backup.
    const a = kit(KEY)
    for (const entityId of [1, 2]) recordChange(a.p.db, actorFor('partner'), { action: 'clients.update', entity: 'client', entityId }, a.clock.now)
    expect(auditKeyOn(a.p.db, a.p.paths, keyStoreOn('pc-a'), a.clock.now)).toEqual({ state: 'keyed', created: true, keyedFromId: 3 })
    await a.signIn('partner')
    await a.ipc.ok('firm.update', { name: 'Alder & Birch Partners LLP' })
    const made = await a.ipc.ok('backup.create', undefined)
    expect(verifyAuditChain(a.p.db)).toEqual({ ok: true, entries: 5 })
    a.p.close()
    useAuditKey(null)

    // PC B: a second data folder with its own database key and audit key, under its own key store.
    // A partner restores PC A's backup there with the key typed from PC A's recovery sheet, then quits.
    const b = kit(OTHER_KEY)
    const pcB = keyStoreOn('pc-b')
    expect(auditKeyOn(b.p.db, b.p.paths, pcB, b.clock.now)).toMatchObject({ state: 'keyed', created: true })
    b.platform.backupFile = join(made.backup.folder, made.backup.fileName)
    await b.signIn('partner')
    const chosen = await b.ipc.ok('backup.chooseFile', undefined)
    expect(chosen?.summary).toMatchObject({ keyFingerprint: keyFingerprint(KEY), ownKey: false })
    const prepared = await b.ipc.ok('backup.restoreFile', { token: chosen!.token, recoveryKey: recoveryGroups(KEY).join(' ') })
    expect(prepared).toMatchObject({ restarting: false, pending: { changesKey: true } })
    b.p.close()
    useAuditKey(null)
    clearStartupNotices()

    // PC B starts: the restore is swapped in under PC A's database key, and PC B keys its own stretch of the log.
    const at = new Date('2026-10-20T10:00:00.000Z')
    const first = await start(b.p.paths, pcB, at)
    expect(first.key).toBe(KEY)
    expect(first.audit).toEqual({ state: 'keyed', created: true, keyedFromId: 6 })
    expect(startupNotices().map((n) => n.message)).toEqual([
      expect.stringMatching(/^Restored the backup made/),
      'The audit log was keyed on another PC up to entry 5. From entry 6 it is keyed on this PC.'
    ])
    // The backup ends at PC A's change of name; the restore's own entry was written on PC B as it prepared the restore.
    expect(actions(first.db)).toEqual(['clients.update', 'clients.update', 'audit.keyed', 'firm.update', 'backup.restore', 'audit.keyed'])
    expect(verifyAuditChain(first.db)).toEqual({ ok: true, entries: 6, keyedElsewhere: { fromId: 3, toId: 5 } })

    // PC B writes an entry of its own: a partner signs in and changes the firm's name back.
    const ipc = createTestIpc(first.db, { now: () => at })
    await ipc.ok('auth.signIn', { username: actorFor('partner').username, password: TEST_PASSWORD })
    await ipc.ok('firm.update', { name: 'Alder & Birch LLP' })
    expect(actions(first.db).slice(6)).toEqual(['firm.update'])
    expect(verifyAuditChain(first.db)).toEqual({ ok: true, entries: 7, keyedElsewhere: { fromId: 3, toId: 5 } })

    // And at PC B's next start: no notice, no further switch-over, still in order.
    first.db.close()
    useAuditKey(null)
    clearStartupNotices()
    const next = await start(b.p.paths, pcB, new Date('2026-10-21T09:00:00.000Z'))
    expect(next.audit).toEqual({ state: 'keyed', created: false, keyedFromId: 6 })
    expect(startupNotices()).toEqual([])
    expect(verifyAuditChain(next.db)).toEqual({ ok: true, entries: 7, keyedElsewhere: { fromId: 3, toId: 5 } })
    next.db.close()
  })
})

describe('unlocking with the recovery sheet', () => {
  it('writes the key file when it is missing, once the typed key opens the database', () => {
    const p = practice()
    p.close()
    rmSync(p.paths.keyFile)
    const typed = recoveryGroups(KEY).join(' ')
    expect(unlockWithSheet({ database: p.paths.database, keyFile: p.paths.keyFile }, typed, 'missing_key')).toEqual({ key: KEY, fingerprint: keyFingerprint(KEY) })
    expect(readDatabaseKey(p.paths.keyFile)).toBe(KEY)
  })

  it('sets a wrong or damaged key file aside, never overwriting it', () => {
    const p = practice()
    p.close()
    rmSync(p.paths.keyFile)
    writeFileSync(p.paths.keyFile, JSON.stringify({ version: 1, key: OTHER_KEY, createdAt: '2026-01-01T00:00:00Z' }))
    unlockWithSheet({ database: p.paths.database, keyFile: p.paths.keyFile }, recoveryGroups(KEY).join(''), 'wrong_key', new Date('2026-10-20T10:00:00Z'))
    expect(readDatabaseKey(p.paths.keyFile)).toBe(KEY)
    expect(readDatabaseKey(join(p.paths.root, 'database-key.json.wrong-key-20261020-100000'))).toBe(OTHER_KEY)

    writeFileSync(`${p.paths.keyFile}`, '{ not json', { flag: 'w' })
    unlockWithSheet({ database: p.paths.database, keyFile: p.paths.keyFile }, recoveryGroups(KEY).join(''), 'unreadable_key', new Date('2026-10-20T11:00:00Z'))
    expect(readFileSync(join(p.paths.root, 'database-key.json.damaged-20261020-110000'), 'utf8')).toBe('{ not json')
    expect(readDatabaseKey(p.paths.keyFile)).toBe(KEY)
  })

  it('refuses a key that doesn’t open the database, or has a slip, changing nothing', () => {
    const p = practice()
    p.close()
    rmSync(p.paths.keyFile)
    const files = { database: p.paths.database, keyFile: p.paths.keyFile }
    expect(() => unlockWithSheet(files, recoveryGroups(OTHER_KEY).join(' '), 'missing_key')).toThrow(/doesn’t open the practice database/)
    const slip = recoveryGroups(KEY)
    slip[8] = `${slip[8].slice(0, 2)}${slip[8][2] === 'Z' ? 'Y' : 'Z'}${slip[8].slice(3)}`
    try {
      unlockWithSheet(files, slip.join(' '), 'missing_key')
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(UnlockRefused)
      expect((err as UnlockRefused).group).toBe(9)
    }
    expect(existsSync(p.paths.keyFile)).toBe(false)
  })
})

describe('the recovery sheet and a restore on Windows and a Mac without the key store (OD-141)', () => {
  afterEach(() => useKeyProtector(null))

  /** A key store for one account on one platform, sealing by reversing; `over` makes it unavailable or refuse. */
  const keyStore = (platform: NodeJS.Platform, over: Partial<KeyProtector> = {}): KeyProtector => ({
    platform,
    available: () => true,
    protect: (plain) => Buffer.from(`sealed:${[...plain].reverse().join('')}`, 'utf8'),
    unprotect: (sealed) => [...sealed.toString('utf8').slice('sealed:'.length)].reverse().join(''),
    ...over
  })
  const MESSAGE = { darwin: /the Mac’s Keychain.*choose Allow/, win32: /protected by Windows.*restart the PC/ } as const

  for (const platform of ['win32', 'darwin'] as const) {
    describe(platform, () => {
      it('refuses the recovery sheet’s key, the key file as it was', () => {
        const p = practice()
        p.close()
        rmSync(p.paths.keyFile)
        writeFileSync(p.paths.keyFile, '{ not json')
        const files = { database: p.paths.database, keyFile: p.paths.keyFile }
        const typed = recoveryGroups(KEY).join(' ')

        useKeyProtector(keyStore(platform, { available: () => false }))
        expect(() => unlockWithSheet(files, typed, 'unreadable_key')).toThrow(UnlockRefused)
        expect(() => unlockWithSheet(files, typed, 'unreadable_key')).toThrow(MESSAGE[platform])
        expect(readFileSync(p.paths.keyFile, 'utf8')).toBe('{ not json')
        expect(readdirSync(p.paths.root).filter((f) => f.startsWith('database-key.json'))).toEqual(['database-key.json'])

        // A key store that is there but won't seal: the file set aside goes back, and the window gets UnlockRefused.
        useKeyProtector(keyStore(platform, { protect: () => { throw new Error('the user denied access') } }))
        expect(() => unlockWithSheet(files, typed, 'unreadable_key')).toThrow(UnlockRefused)
        expect(() => unlockWithSheet(files, typed, 'unreadable_key')).toThrow(MESSAGE[platform])
        expect(readFileSync(p.paths.keyFile, 'utf8')).toBe('{ not json')
        expect(readdirSync(p.paths.root).filter((f) => f.startsWith('database-key.json'))).toEqual(['database-key.json'])

        // With the key store, the unlock goes through and the key is written sealed.
        useKeyProtector(keyStore(platform))
        expect(unlockWithSheet(files, typed, 'unreadable_key').key).toBe(KEY)
        expect(readFileSync(p.paths.keyFile, 'utf8')).not.toContain(KEY)
        expect(readDatabaseKey(p.paths.keyFile)).toBe(KEY)
      })

      /** Another installation's backup, under KEY, and this PC's data folder, under OTHER_KEY. */
      async function anotherInstallation(): Promise<{ made: { path: string }; pc: Practice; stage: () => Promise<unknown> }> {
        const old = practice()
        const made = await makeBackup(
          { db: old.db, dbPath: old.paths.database, docsDir: old.paths.documents, workDir: join(old.paths.root, 'w'), databaseKey: KEY, appVersion: '1.0.0', fileName: namedFor(null), now: () => new Date() },
          old.paths.backups,
          { kind: 'manual', actor: actorFor('partner'), note: null }
        )
        const pc = practice(OTHER_KEY, { users: false })
        const stage = (): Promise<unknown> =>
          stageRestore(made.path, KEY, { dataDir: pc.paths.root, docsDir: pc.paths.documents, writeKey: true, actor: actorFor('partner'), now: new Date() })
        return { made, pc, stage }
      }
      const denied = (): Buffer => {
        throw new Error('the user denied access')
      }

      it('seals the key a restore carries, and leaves a restore the key store can’t seal or open waiting, nothing moved, until a start that can (P1.20d)', async () => {
        const { pc, stage } = await anotherInstallation()
        const marker = restoreMarkerPath(pc.paths.root)

        // Staging without the key store, or with one that won't seal: refused, nothing staged.
        for (const over of [{ available: () => false }, { protect: denied }]) {
          useKeyProtector(keyStore(platform, over))
          await expect(stage()).rejects.toThrow(/The restore wasn’t prepared, and nothing was changed\./)
          await expect(stage()).rejects.toThrow(MESSAGE[platform])
          expect(existsSync(marker)).toBe(false)
          expect(existsSync(join(pc.paths.root, 'restore-staging'))).toBe(false)
        }

        // With the key store, the request carries the key sealed, never in the clear.
        useKeyProtector(keyStore(platform))
        await stage()
        const staged = readFileSync(marker, 'utf8')
        expect(staged).not.toContain(KEY)
        expect(JSON.parse(staged)).toMatchObject({ wrappedKey: expect.any(String) })
        expect(JSON.parse(staged)).not.toHaveProperty('key')
        // Another staging refused for want of the key store leaves that one as it was.
        useKeyProtector(keyStore(platform, { available: () => false }))
        await expect(stage()).rejects.toThrow(MESSAGE[platform])
        expect(readFileSync(marker, 'utf8')).toBe(staged)
        pc.close()
        const before = readdirSync(pc.paths.root).sort()
        const keyBefore = readFileSync(pc.paths.keyFile)
        const paths = { root: pc.paths.root, database: pc.paths.database, keyFile: pc.paths.keyFile, documents: pc.paths.documents }
        const unchanged = (): void => {
          expect(readdirSync(pc.paths.root).sort()).toEqual(before)
          expect(readFileSync(pc.paths.keyFile).equals(keyBefore)).toBe(true)
          expect(readFileSync(marker, 'utf8')).toBe(staged)
        }

        // A start without the key store, and one whose key store won't seal: nothing moves, and the restore waits.
        for (const [over, at] of [[{ available: () => false }, '10:00'], [{ protect: denied }, '10:05']] as const) {
          useKeyProtector(keyStore(platform, over))
          const waiting = applyStagedRestore(paths, new Date(`2026-12-11T${at}:00Z`))
          expect(waiting).toMatchObject({ restored: false, level: 'warning' })
          expect(waiting.notice).toMatch(/is waiting, and nothing has been changed\./)
          expect(waiting.notice).toMatch(MESSAGE[platform])
          expect(waiting.notice).toMatch(/tried again at the next start/)
          unchanged()
        }

        // A key store that can't open the sealed key (another account's): the same, and how to stop it.
        useKeyProtector(keyStore(platform, { unprotect: () => { throw new Error('not sealed by this account') } }))
        const elsewhere = applyStagedRestore(paths, new Date('2026-12-11T10:10:00Z'))
        expect(elsewhere).toMatchObject({ restored: false, level: 'warning' })
        expect(elsewhere.notice).toMatch(/is waiting, and nothing has been changed\. The key that came with it couldn’t be opened/)
        expect(elsewhere.notice).toMatch(/cancel it in Settings, under Backups/)
        unchanged()

        // A key store that seals once and then won't, during the swap: everything is put back, and the staged restore kept.
        let seals = 0
        const sealed = keyStore(platform)
        useKeyProtector(keyStore(platform, { protect: (plain) => (++seals > 1 ? denied() : sealed.protect(plain)) }))
        const refused = applyStagedRestore(paths, new Date('2026-12-11T10:15:00Z'))
        expect(refused).toMatchObject({ restored: false, level: 'warning' })
        expect(refused.notice).toMatch(/is waiting, and the database is as it was before\./)
        expect(refused.notice).toMatch(MESSAGE[platform])
        expect(refused.notice).toMatch(/tried again at the next start/)
        expect(seals).toBe(2)
        expect(readdirSync(pc.paths.root).sort()).toEqual(before)
        expect(readFileSync(pc.paths.keyFile).equals(keyBefore)).toBe(true)
        expect(existsSync(join(pc.paths.root, 'restore-staging', 'aeterna.db'))).toBe(true)
        expect(readFileSync(marker, 'utf8')).not.toContain(KEY)

        // The next start has the key store: the restore goes through without being prepared again, its request sealed throughout.
        useKeyProtector(keyStore(platform))
        let during = ''
        const restored = applyStagedRestore(paths, new Date('2026-12-11T10:20:00Z'), (file, key) => {
          during = readFileSync(marker, 'utf8')
          return opensWithKey(file, key)
        })
        expect(restored.restored).toBe(true)
        expect(JSON.parse(during)).toMatchObject({ wrappedKey: expect.any(String), safety: expect.any(String) })
        expect(during).not.toContain(KEY)
        expect(existsSync(marker)).toBe(false)
        expect(readFileSync(pc.paths.keyFile, 'utf8')).not.toContain(KEY)
        expect(readDatabaseKey(pc.paths.keyFile)).toBe(KEY)
      })

      it('still applies a request with the key in the clear, from an earlier build or Linux without a key store, sealing it as the request is written again', async () => {
        const { pc, stage } = await anotherInstallation()
        const marker = restoreMarkerPath(pc.paths.root)
        useKeyProtector(keyStore('linux', { available: () => false }))
        await stage()
        expect(JSON.parse(readFileSync(marker, 'utf8'))).toMatchObject({ key: KEY })
        pc.close()

        useKeyProtector(keyStore(platform))
        let during = ''
        const restored = applyStagedRestore({ root: pc.paths.root, database: pc.paths.database, keyFile: pc.paths.keyFile, documents: pc.paths.documents }, new Date(), (file, key) => {
          during = readFileSync(marker, 'utf8')
          return opensWithKey(file, key)
        })
        expect(restored.restored).toBe(true)
        expect(JSON.parse(during)).toMatchObject({ wrappedKey: expect.any(String), safety: expect.any(String) })
        expect(during).not.toContain(KEY)
        expect(readFileSync(pc.paths.keyFile, 'utf8')).not.toContain(KEY)
        expect(readDatabaseKey(pc.paths.keyFile)).toBe(KEY)
      })
    })
  }

  it('keeps a restore that keeps the key going through without the key store', async () => {
    const p = practice()
    const made = await makeBackup(
      { db: p.db, dbPath: p.paths.database, docsDir: p.paths.documents, workDir: join(p.paths.root, 'w'), databaseKey: KEY, appVersion: '1.0.0', fileName: namedFor(null), now: () => new Date() },
      p.paths.backups,
      { kind: 'manual', actor: actorFor('partner'), note: null }
    )
    await stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: actorFor('partner'), now: new Date() })
    p.close()
    useKeyProtector(keyStore('darwin', { available: () => false }))
    expect(applyStagedRestore({ root: p.paths.root, database: p.paths.database, keyFile: p.paths.keyFile, documents: p.paths.documents }).restored).toBe(true)
  })
})

describe('the daily schedule', () => {
  const at = (d: number, h: number, m = 0): Date => new Date(2026, 9, d, h, m)
  const daily = { automatic: true, time: '12:30' }

  it('is due at the set time each day, or at the next start when the PC was off', () => {
    expect(isDue(daily, null, at(12, 9))).toBe(true)
    expect(isDue(daily, at(12, 9, 1), at(12, 12, 29))).toBe(false)
    expect(isDue(daily, at(12, 9, 1), at(12, 12, 30))).toBe(true)
    expect(isDue(daily, at(12, 12, 30), at(13, 9))).toBe(false)
    expect(isDue(daily, at(10, 12, 31), at(12, 9))).toBe(true)
    expect(nextDue(daily, at(12, 12, 30), at(12, 15))).toEqual(at(13, 12, 30))
    expect(nextDue({ automatic: false, time: '12:30' }, null, at(12, 9))).toBeNull()
  })

  it('keeps the newest 14 automatic backups', () => {
    const backups = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, createdAt: at(1 + i, 12, 30) }))
    expect(automaticToRemove(backups).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
    expect(automaticToRemove(backups.slice(0, 5))).toEqual([])
  })
})

describe('crash reports', () => {
  it('are saved on this PC, the newest 50 kept, and listed newest first', () => {
    const folder = scratch('crash-')
    for (let i = 0; i < 53; i++) writeCrashReport(i % 2 ? 'page' : 'main', new Error(`Made-up failure ${i}`), new Date(Date.UTC(2026, 9, 1, 0, i)), folder)
    const list = listCrashReports(folder, 3)
    expect(list.count).toBe(50)
    expect(list.latest).toHaveLength(3)
    expect(list.latest[0]).toMatchObject({ kind: 'main', summary: 'Error: Made-up failure 52' })
    expect(readdirSync(folder)).toHaveLength(50)
  })

  it('keep each of several reports made in the same millisecond, listed newest first (P4.9b)', () => {
    const folder = scratch('crash-')
    const at = new Date(Date.UTC(2026, 9, 1, 9, 30))
    const files = ['first', 'second', 'third'].map((n) => writeCrashReport('main', new Error(`Made-up ${n} failure`), at, folder))
    expect(new Set(files).size).toBe(3)
    expect(readdirSync(folder)).toHaveLength(3)
    expect(listCrashReports(folder).latest.map((r) => r.summary)).toEqual(['Error: Made-up third failure', 'Error: Made-up second failure', 'Error: Made-up first failure'])
  })

  it('watch the main process’s errors without changing how they are handled', () => {
    const folder = scratch('crash-')
    const handlers = new Map<string, (arg: unknown) => void>()
    watchMainProcess({ on: (event: string, fn: (arg: unknown) => void) => void handlers.set(event, fn) } as never, createMemoryLogger(), () => folder)
    expect([...handlers.keys()].sort()).toEqual(['uncaughtExceptionMonitor', 'unhandledRejection'])
    handlers.get('unhandledRejection')?.('a made-up rejection')
    expect(listCrashReports(folder).latest[0]).toMatchObject({ kind: 'main', summary: 'a made-up rejection' })
  })
})

describe('the page’s own errors', () => {
  const at = (seconds: number): Date => new Date(Date.UTC(2026, 10, 11, 9, 0, seconds))
  const read = (folder: string): Array<{ kind: string; summary: string; detail: string }> =>
    readdirSync(folder)
      .sort()
      .map((n) => JSON.parse(readFileSync(join(folder, n), 'utf8')) as { kind: string; summary: string; detail: string })

  it('are saved as page crash reports: the kind, the screen’s path, the message and the stack', () => {
    resetRendererErrorLimit()
    const folder = scratch('crash-')
    const saved = reportRendererError({ kind: 'boundary', message: 'Made-up failure\nsecond line', stack: 'Error: Made-up failure\n    at Screen (screen.tsx:1:1)', route: '/clients/12?q=typed#tab' }, at(0), folder)
    expect(saved).toEqual({ saved: true })
    const [report] = read(folder)
    expect(report.kind).toBe('page')
    expect(report.summary).toBe('Page boundary: Made-up failure')
    expect(report.detail).toContain('Screen: /clients/12\n')
    expect(report.detail).not.toContain('typed')
    expect(report.detail).toContain('at Screen (screen.tsx:1:1)')
    expect(listCrashReports(folder).latest[0]).toMatchObject({ kind: 'page', summary: 'Page boundary: Made-up failure' })
  })

  it('are cut to 8 KB, never inside a character', () => {
    expect(RENDERER_ERROR_MAX_BYTES).toBe(8192)
    const text = rendererErrorText({ kind: 'error', message: 'Too long', stack: '€😀'.repeat(5000) })
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(RENDERER_ERROR_MAX_BYTES)
    expect(Buffer.byteLength(text, 'utf8')).toBeGreaterThan(RENDERER_ERROR_MAX_BYTES - 8)
    expect(Buffer.from(text, 'utf8').toString('utf8')).toBe(text)
    expect(Buffer.byteLength(rendererErrorText({ kind: 'error', message: 'x'.repeat(50_000) }), 'utf8')).toBe(RENDERER_ERROR_MAX_BYTES)
  })

  it('take no other field, so a record can’t ride along, and refuse a malformed report', () => {
    expect(() => rendererErrorText({ kind: 'error', message: 'm', client: { name: 'A made-up client' } })).toThrow(/only its kind, message, stack and route/)
    expect(() => rendererErrorText({ kind: 'error', message: 'm', values: {} })).toThrow(/only its kind/)
    expect(() => rendererErrorText({ kind: 'other', message: 'm' })).toThrow(/where the error was caught/)
    expect(() => rendererErrorText({ kind: 'error' })).toThrow(/no message/)
    expect(() => rendererErrorText({ kind: 'error', message: { name: 'x' } })).toThrow(/no message/)
    expect(() => rendererErrorText({ kind: 'error', message: 'm', stack: 5 })).toThrow(/stack must be text/)
    expect(() => rendererErrorText({ kind: 'error', message: 'm', route: ['/'] })).toThrow(/route must be text/)
    expect(() => rendererErrorText(null)).toThrow()
    expect(rendererErrorText({ kind: 'unhandledrejection', message: '' })).toBe('Page unhandledrejection: no message')
  })

  it('are saved 20 a minute at most; the rest are dropped until the minute passes', () => {
    resetRendererErrorLimit()
    const folder = scratch('crash-')
    expect(RENDERER_ERRORS_A_MINUTE).toBe(20)
    for (let i = 0; i < 20; i++) expect(reportRendererError({ kind: 'error', message: `Made-up ${i}` }, at(i), folder)).toEqual({ saved: true })
    expect(reportRendererError({ kind: 'error', message: 'One too many' }, at(30), folder)).toEqual({ saved: false })
    expect(readdirSync(folder)).toHaveLength(20)
    // A malformed report is refused, not counted.
    expect(() => reportRendererError({ kind: 'error', message: 'm', extra: 1 }, at(31), folder)).toThrow()
    // A minute after the first, one more fits.
    expect(reportRendererError({ kind: 'error', message: 'Later' }, at(60), folder)).toEqual({ saved: true })
    expect(reportRendererError({ kind: 'error', message: 'Again too many' }, at(60), folder)).toEqual({ saved: false })
    expect(readdirSync(folder)).toHaveLength(21)
  })

  it('are taken signed out and while read-only, through the declared channel', async () => {
    resetRendererErrorLimit()
    const { db } = createTestDb()
    const ipc = createTestIpc(db, { readOnly: true })
    // No crash folder is set in a test, so nothing is written: the channel answers all the same.
    expect(await ipc.ok('system.reportRendererError', { kind: 'error', message: 'Made-up failure' })).toEqual({ saved: false })
    const refused = await ipc.call('system.reportRendererError', { kind: 'error', message: 'm', client: 'A made-up client' } as never)
    expect(refused.ok ? null : refused.error.code).toBe('invalid')
    expect(ipc.auditCount()).toBe(0)
    db.close()
  })
})

describe('the database’s health', () => {
  it('is ok, and locked while another program holds the write lock', () => {
    const p = practice()
    expect(databaseHealth(p.db, p.paths.root)).toMatchObject({ health: 'ok', message: null })
    const other = new Database(p.paths.database)
    applyKey(other, KEY)
    other.exec('BEGIN IMMEDIATE')
    const started = Date.now()
    expect(databaseHealth(p.db, p.paths.root)).toMatchObject({ health: 'locked', message: expect.stringContaining('Another program') })
    expect(Date.now() - started).toBeLessThan(1000)
    other.exec('ROLLBACK')
    other.close()
    expect(databaseHealth(p.db, p.paths.root).health).toBe('ok')
  })

  it('is not saving when the data folder can’t take a file', () => {
    const p = practice()
    expect(databaseHealth(p.db, join(p.paths.root, 'not-there')).health).toBe('not_saving')
  })
})

describe('atomic writes', () => {
  it('write a whole file or none, and retry a rename Windows briefly holds', () => {
    const dir = scratch('atomic-')
    const file = join(dir, 'state.json')
    writeFileAtomic(file, 'one')
    writeFileAtomic(file, 'two')
    expect(readFileSync(file, 'utf8')).toBe('two')
    expect(readdirSync(dir)).toEqual(['state.json'])
    mkdirSync(join(dir, 'sub'))
    renameWithRetry(file, join(dir, 'sub', 'moved.json'))
    expect(existsSync(join(dir, 'sub', 'moved.json'))).toBe(true)
    expect(() => renameWithRetry(join(dir, 'missing'), join(dir, 'x'))).toThrow()
    removeWithRetry(join(dir, 'sub'))
    expect(existsSync(join(dir, 'sub'))).toBe(false)
    // A rename the OS refuses for a moment is tried again.
    let tries = 0
    const flaky = (): void => {
      tries++
      if (tries < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
    }
    expect(() => withRetry(flaky)).not.toThrow()
    expect(tries).toBe(3)
    // Anything else is thrown at once.
    let other = 0
    expect(() =>
      withRetry(() => {
        other++
        throw Object.assign(new Error('gone'), { code: 'ENOENT' })
      })
    ).toThrow('gone')
    expect(other).toBe(1)
  })
})

describe('Quit on the unlock page', () => {
  afterEach(() => {
    vi.doUnmock('electron')
    vi.resetModules()
  })

  type Invoke = (event: { sender: unknown }, channel: unknown, req: unknown) => unknown

  /** Electron as the unlock window uses it: one window, the page's calls, and what was taken away again. */
  function standInElectron() {
    const invoke = new Map<string, Invoke>()
    const removed: string[] = []
    const windows: Array<{ webContents: object; destroyed: boolean; loaded: string[] }> = []
    const electron = {
      app: { isPackaged: true, getAppPath: () => '/app' },
      ipcMain: {
        handle: (channel: string, fn: Invoke) => void invoke.set(channel, fn),
        removeHandler: (channel: string) => {
          removed.push(channel)
          invoke.delete(channel)
        }
      },
      // The app scheme is taken to be served already, so the window installs no handler of its own.
      protocol: { isProtocolHandled: () => true, handle: () => undefined, unhandle: () => undefined },
      BrowserWindow: class {
        webContents = {}
        destroyed = false
        loaded: string[] = []
        constructor() {
          windows.push(this)
        }
        on(): void {}
        once(): void {}
        isDestroyed(): boolean {
          return this.destroyed
        }
        destroy(): void {
          this.destroyed = true
        }
        loadURL(url: string): Promise<void> {
          this.loaded.push(url)
          return Promise.resolve()
        }
      },
      net: {},
      dialog: {},
      shell: {}
    }
    return { electron, invoke, removed, windows }
  }

  it('closes the unlock window and tells start-up nothing was unlocked, when that window asks', async () => {
    // A practice whose key file has gone: start-up opens the unlock window instead of the app.
    const p = practice()
    p.close()
    rmSync(p.paths.keyFile)
    const fake = standInElectron()
    vi.resetModules()
    vi.doMock('electron', () => ({ ...fake.electron, default: fake.electron }))
    const { openUnlockWindow } = await import('@main/backup/unlock-window')
    let outcome: string | null | undefined
    const opened = openUnlockWindow({
      paths: p.paths,
      log: createMemoryLogger(),
      now: new Date(),
      problem: 'missing_key',
      message: 'The key file is missing.',
      window: { preloadPath: join(p.paths.root, 'preload.js'), rendererFile: join(p.paths.root, 'renderer', 'index.html'), devServerUrl: null }
    })
    void opened.then((key) => (outcome = key))
    await vi.waitFor(() => expect(fake.windows.map((w) => w.loaded.length)).toEqual([1]))
    const [win] = fake.windows
    const ask = (sender: unknown, channel: string): unknown => fake.invoke.get(INVOKE_CHANNEL)?.({ sender }, channel, undefined)

    expect(ask(win.webContents, 'unlock.status')).toEqual({ ok: true, data: { active: true, problem: 'missing_key', dataFolder: p.paths.root } })
    // Quit from anything but the unlock window is refused, and nothing but unlocking is answered while it waits.
    expect(ask({}, 'unlock.quit')).toEqual({ ok: false, error: { code: 'forbidden', message: 'That request didn’t come from AETERNA CRM itself, so it was refused.' } })
    expect(ask(win.webContents, 'auth.status')).toEqual({ ok: false, error: { code: 'unavailable', message: 'AETERNA CRM is waiting for the practice database to be unlocked.' } })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect([outcome, win.destroyed, fake.removed]).toEqual([undefined, false, []])

    // Quit from the window: it says it is closing, start-up gets no key, the window goes and its answers with it.
    expect(ask(win.webContents, 'unlock.quit')).toEqual({ ok: true, data: { closing: true } })
    await expect(opened).resolves.toBeNull()
    expect(fake.removed).toEqual([INVOKE_CHANNEL])
    expect(ask(win.webContents, 'unlock.quit')).toBeUndefined()
    await vi.waitFor(() => expect(win.destroyed).toBe(true))
    // Nothing was unlocked: no key file was written, and the sheet's key still opens the database afterwards.
    expect(existsSync(p.paths.keyFile)).toBe(false)
    expect(unlockWithSheet({ database: p.paths.database, keyFile: p.paths.keyFile }, recoveryGroups(KEY).join(' '), 'missing_key').key).toBe(KEY)
  })

  it('is refused through the registry once the database is open, whoever asks: there is nothing to unlock', async () => {
    const { db } = createTestDb()
    const NOTHING = { ok: false, error: { code: 'conflict', message: 'The practice database is open already, so there is nothing to unlock.' } }
    for (const readOnly of [false, true]) {
      const ipc = createTestIpc(db, { readOnly })
      // Signed out it still reaches its own refusal (the channel is public), and read-only doesn't stand in front of it.
      expect(await ipc.call('unlock.quit', undefined)).toEqual(NOTHING)
      for (const role of ['staff', 'manager', 'partner'] as const) {
        ipc.signInAs(role)
        expect(await ipc.call('unlock.quit', undefined)).toEqual(NOTHING)
      }
      // Nothing is written, and the window is told nothing.
      expect([ipc.auditCount(), ipc.events]).toEqual([0, []])
    }
    db.close()
  })
})
