import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { dataPathsFor, ensureDataFolders, type DataPaths } from '@main/app/paths'
import type { KeyRecovery } from '@main/backup/startup'
import { DatabaseOpenError, openDatabase } from '@main/db/connection'
import { KeyFileError, createDatabaseKey, readDatabaseKey, writeDatabaseKey } from '@main/db/key-file'
import { opensWithKey, openCopy, migrationsIn } from '@main/backup/database-copy'
import { migrate, type Migration } from '@main/db/migrate'
import { copyBeforeMigrations, openPracticeDatabase, PreUpgradeCopyError, type DatabaseStartupDeps } from '@main/startup/database'
import { readdirSync } from 'node:fs'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function folder(): DataPaths {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-start-'))
  dirs.push(d)
  const p = dataPathsFor(d)
  ensureDataFolders(p)
  return p
}

const digest = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

function deps(over: Partial<DatabaseStartupDeps> = {}): DatabaseStartupDeps & { calls: string[]; recoveries: KeyRecovery[] } {
  const calls: string[] = []
  const recoveries: KeyRecovery[] = []
  return {
    calls,
    recoveries,
    applyPendingRestore: () => void calls.push('restore'),
    recoverDatabaseKey: async (ctx) => {
      recoveries.push(ctx)
      return null
    },
    window: { preloadPath: '/p.js', rendererFile: '/index.html', devServerUrl: null },
    log: createMemoryLogger(),
    now: () => new Date('2026-10-20T10:00:00Z'),
    line: (l) => void calls.push(l),
    ...over
  }
}

/** A practice database with one row, closed, and its key. */
function existingPractice(p: DataPaths): string {
  const key = createDatabaseKey(p.keyFile)
  const { db } = openDatabase({ file: p.database, key })
  db.exec('CREATE TABLE kept (x INTEGER); INSERT INTO kept VALUES (7);')
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
  return key
}

describe('start-up step 3: the key and the database', () => {
  it('starts a new installation with a new key, after asking about a staged restore', async () => {
    const p = folder()
    const d = deps({ applyPendingRestore: () => void d.calls.push(`restore (key file there: ${existsSync(p.keyFile)})`) })
    const opened = await openPracticeDatabase(p, d)
    expect(opened.keySource).toBe('created')
    expect(readDatabaseKey(p.keyFile)).toBe(opened.key)
    expect(d.calls[0]).toBe('restore (key file there: false)')
    opened.db.close()
  })

  it('swaps in a staged restore before the key is read', async () => {
    const p = folder()
    const staged = folder()
    const stagedKey = existingPractice(staged)
    const d = deps({
      applyPendingRestore: () => {
        renameSync(staged.database, p.database)
        writeDatabaseKey(p.keyFile, stagedKey)
      }
    })
    const opened = await openPracticeDatabase(p, d)
    expect(opened.keySource).toBe('key_file')
    expect(opened.db.prepare('SELECT x FROM kept').get()).toEqual({ x: 7 })
    opened.db.close()
  })

  it('stops, changing nothing, when the key file is missing and the recovery sheet isn’t used', async () => {
    const p = folder()
    existingPractice(p)
    rmSync(p.keyFile)
    const before = digest(p.database)
    const d = deps()
    await expect(openPracticeDatabase(p, d)).rejects.toThrow(KeyFileError)
    expect(d.recoveries.map((r) => r.problem)).toEqual(['missing_key'])
    expect(d.recoveries[0].message).toMatch(/key file is missing/)
    expect(existsSync(p.keyFile)).toBe(false)
    expect(digest(p.database)).toBe(before)
  })

  it('opens with the key from the recovery sheet when the key file is missing', async () => {
    const p = folder()
    const key = existingPractice(p)
    rmSync(p.keyFile)
    const d = deps({
      recoverDatabaseKey: async (ctx) => {
        writeDatabaseKey(ctx.paths.keyFile, key)
        return key
      }
    })
    const opened = await openPracticeDatabase(p, d)
    expect(opened.keySource).toBe('recovery_sheet')
    expect(opened.db.prepare('SELECT x FROM kept').get()).toEqual({ x: 7 })
    expect(readDatabaseKey(p.keyFile)).toBe(key)
    opened.db.close()
  })

  it('offers the recovery sheet when the key file’s key doesn’t open the database, and never replaces the file', async () => {
    const p = folder()
    const key = existingPractice(p)
    rmSync(p.keyFile)
    createDatabaseKey(p.keyFile) // a different key, e.g. copied from another PC
    const wrongKeyFile = readFileSync(p.keyFile)
    const d = deps({ recoverDatabaseKey: async () => key })
    const opened = await openPracticeDatabase(p, d)
    expect(opened.keySource).toBe('recovery_sheet')
    expect(opened.db.prepare('SELECT x FROM kept').get()).toEqual({ x: 7 })
    expect(readFileSync(p.keyFile).equals(wrongKeyFile)).toBe(true)
    opened.db.close()
  })

  it('stops, changing nothing, when the recovered key is wrong too', async () => {
    const p = folder()
    existingPractice(p)
    rmSync(p.keyFile)
    createDatabaseKey(p.keyFile)
    const before = digest(p.database)
    const d = deps({ recoverDatabaseKey: async () => 'ab'.repeat(32) })
    await expect(openPracticeDatabase(p, d)).rejects.toBeInstanceOf(DatabaseOpenError)
    expect(digest(p.database)).toBe(before)
  })

  it('refuses a recovered key that isn’t a key', async () => {
    const p = folder()
    existingPractice(p)
    rmSync(p.keyFile)
    await expect(openPracticeDatabase(p, deps({ recoverDatabaseKey: async () => 'not a key' }))).rejects.toThrow(/expected form/)
  })
})

describe('start-up step 3: the journal mode by root kind', () => {
  const network = (p: DataPaths): DataPaths => ({ ...p, kind: 'network' })
  const modes = (db: { pragma: (s: string, o: { simple: true }) => unknown }): [unknown, unknown] => [
    db.pragma('journal_mode', { simple: true }),
    db.pragma('synchronous', { simple: true })
  ]

  it('keeps WAL and synchronous NORMAL on a local folder', async () => {
    const p = folder()
    expect(p.kind).toBe('local')
    const d = deps()
    const opened = await openPracticeDatabase(p, d)
    expect(modes(opened.db)).toEqual(['wal', 1])
    expect(d.calls).toContain('database journal: WAL (local folder)')
    opened.db.close()
  })

  it('opens a new database on a network root with a DELETE journal and synchronous FULL', async () => {
    const p = network(folder())
    const d = deps()
    const opened = await openPracticeDatabase(p, d)
    expect(modes(opened.db)).toEqual(['delete', 2])
    expect(d.calls).toContain('database journal: DELETE (network folder)')
    opened.db.exec('CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (1);')
    expect(existsSync(`${p.database}-wal`)).toBe(false)
    opened.db.close()
  })

  it('switches a database left in WAL by a local run to DELETE, keeping its rows', async () => {
    const p = folder()
    existingPractice(p)
    const opened = await openPracticeDatabase(network(p), deps())
    expect(modes(opened.db)).toEqual(['delete', 2])
    expect(opened.db.prepare('SELECT x FROM kept').get()).toEqual({ x: 7 })
    expect(existsSync(`${p.database}-wal`)).toBe(false)
    opened.db.close()
  })

  it('still refuses a -wal file without its database on a network root', async () => {
    const p = network(folder())
    createDatabaseKey(p.keyFile)
    writeFileSync(`${p.database}-wal`, 'left behind')
    await expect(openPracticeDatabase(p, deps())).rejects.toMatchObject({ reason: 'orphaned_log' })
    expect(existsSync(p.database)).toBe(false)
  })
})

describe('start-up step 3: the pre-upgrade copy', () => {
  const steps: Migration[] = [
    { id: '0001_one', up: (db) => db.exec('CREATE TABLE one (x INTEGER)') },
    { id: '0002_two', up: (db) => db.exec('CREATE TABLE two (x INTEGER)') }
  ]
  const copies = (p: DataPaths): string[] => readdirSync(p.root).filter((f) => f.startsWith('aeterna-pre-upgrade-'))

  it('makes no copy when nothing is pending', () => {
    const p = folder()
    const key = existingPractice(p)
    const { db } = openDatabase({ file: p.database, key })
    migrate(db, steps, createMemoryLogger())
    const lines: string[] = []
    expect(copyBeforeMigrations(db, p, steps, { now: () => new Date('2026-11-11T09:00:00Z'), line: (l) => void lines.push(l) })).toBeNull()
    expect(copies(p)).toEqual([])
    expect(lines).toEqual([])
    db.close()
  })

  it('copies the database before the first pending migration; the copy opens with the key and has the old schema_migrations', () => {
    const p = folder()
    const key = existingPractice(p)
    const { db } = openDatabase({ file: p.database, key })
    migrate(db, steps.slice(0, 1), createMemoryLogger())
    const lines: string[] = []
    const copy = copyBeforeMigrations(db, p, steps, { now: () => new Date('2026-11-11T09:00:00Z'), line: (l) => void lines.push(l) })
    expect(copy).toBe(join(p.root, 'aeterna-pre-upgrade-20261111-090000.db'))
    expect(lines[0]).toContain('aeterna-pre-upgrade-20261111-090000.db')
    migrate(db, steps, createMemoryLogger())
    db.close()
    expect(opensWithKey(copy!, key)).toBe(true)
    const c = openCopy(copy!, key, { readonly: true })
    expect(migrationsIn(c)).toEqual(['0001_one'])
    c.close()
  })

  it('stops with a plain message, and no migration runs, when the copy fails', () => {
    const p = folder()
    const key = existingPractice(p)
    const { db } = openDatabase({ file: p.database, key })
    const run = (): void => {
      copyBeforeMigrations(db, p, steps, {
        now: () => new Date('2026-11-11T09:00:00Z'),
        line: () => undefined,
        snapshot: () => {
          throw new Error('disk full')
        }
      })
      migrate(db, steps, createMemoryLogger())
    }
    expect(run).toThrow(PreUpgradeCopyError)
    expect(run).toThrow(/nothing was changed/)
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'one'").get()).toBeUndefined()
    expect(copies(p)).toEqual([])
    db.close()
  })

  it('keeps only the three newest copies', () => {
    const p = folder()
    const key = existingPractice(p)
    const { db } = openDatabase({ file: p.database, key })
    for (let h = 1; h <= 5; h++) {
      copyBeforeMigrations(db, p, steps, { now: () => new Date(`2026-11-11T0${h}:00:00Z`), line: () => undefined })
    }
    expect(copies(p).sort()).toEqual([
      'aeterna-pre-upgrade-20261111-030000.db',
      'aeterna-pre-upgrade-20261111-040000.db',
      'aeterna-pre-upgrade-20261111-050000.db'
    ])
    db.close()
  })
})
