/**
 * Start-up's hooks (a staged restore swapped in and reported, the audit log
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
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
import { stageRestore } from '@main/backup/restore'
import { automaticToRemove, isDue, nextDue } from '@main/backup/schedule'
import { namedFor } from '@main/backup/store'
import { applyPendingRestore } from '@main/backup/startup'
import { UnlockRefused, unlockWithSheet } from '@main/backup/unlock'
import { applyKey, type Db } from '@main/db/connection'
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
import { KEY, OTHER_KEY, TEST_PASSWORD, cleanUp, kit, practice, scratch } from './helpers'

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
