/**
 * Start-up's hooks (a staged restore swapped in and reported, unlocking with
 * the recovery sheet), the schedule, crash reports, the database's health
 * and Windows-style file-lock retries.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3-multiple-ciphers'
import { recoveryGroups } from '@shared/contracts/backup'
import { RENDERER_ERRORS_A_MINUTE, RENDERER_ERROR_MAX_BYTES } from '@shared/contracts/system'
import { createMemoryLogger } from '@main/app/logger'
import { clearStartupNotices, startupNotices } from '@main/app/notices'
import { makeBackup } from '@main/backup/create'
import { stageRestore } from '@main/backup/restore'
import { automaticToRemove, isDue, nextDue } from '@main/backup/schedule'
import { namedFor } from '@main/backup/store'
import { applyPendingRestore } from '@main/backup/startup'
import { UnlockRefused, unlockWithSheet } from '@main/backup/unlock'
import { applyKey } from '@main/db/connection'
import { readDatabaseKey } from '@main/db/key-file'
import { reportRendererError, rendererErrorText, resetRendererErrorLimit } from '@main/ipc/system'
import { keyFingerprint } from '@main/security/recovery-sheet'
import { removeWithRetry, renameWithRetry, withRetry, writeFileAtomic } from '@main/system/atomic-write'
import { listCrashReports, watchMainProcess, writeCrashReport } from '@main/system/crash-reports'
import { databaseHealth } from '@main/system/health'
import { actorFor, createTestDb } from '../../helpers/db'
import { createTestIpc } from '../../helpers/ipc'
import { KEY, OTHER_KEY, cleanUp, practice, scratch } from './helpers'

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
