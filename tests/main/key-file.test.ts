import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { dataPathsFor, ensureDataFolders, type DataPaths } from '@main/app/paths'
import type { KeyRecovery } from '@main/backup/startup'
import { openDatabase } from '@main/db/connection'
import {
  KeyFileError,
  createDatabaseKey,
  loadOrCreateDatabaseKey,
  readDatabaseKey,
  useKeyProtector,
  wrapPlainKeyFile,
  writeDatabaseKey,
  type KeyProtector
} from '@main/db/key-file'
import { openPracticeDatabase, type DatabaseStartupDeps } from '@main/startup/database'

const dirs: string[] = []
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-key-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  useKeyProtector(null)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('the database key file', () => {
  it('is created once with 32 random bytes as hex, and leaves no temporary file', () => {
    const dir = tempDir()
    const file = join(dir, 'database-key.json')
    const key = createDatabaseKey(file)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1, key })
    expect(readDatabaseKey(file)).toBe(key)
    expect(readdirSync(dir)).toEqual(['database-key.json'])
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0)
  })

  it('is never overwritten', () => {
    const file = join(tempDir(), 'database-key.json')
    const key = createDatabaseKey(file)
    const before = readFileSync(file)
    expect(() => createDatabaseKey(file)).toThrow(KeyFileError)
    expect(readFileSync(file).equals(before)).toBe(true)
    expect(loadOrCreateDatabaseKey({ keyFile: file, databaseFile: join(tempDir(), 'none.db') })).toEqual({ key, created: false })
    expect(readFileSync(file).equals(before)).toBe(true)
  })

  it('is created for a new installation only', () => {
    const dir = tempDir()
    const loaded = loadOrCreateDatabaseKey({ keyFile: join(dir, 'database-key.json'), databaseFile: join(dir, 'aeterna.db') })
    expect(loaded.created).toBe(true)
  })

  it('is not made up for a database that already exists without one', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'aeterna.db'), 'existing database bytes')
    expect(() => loadOrCreateDatabaseKey({ keyFile: join(dir, 'database-key.json'), databaseFile: join(dir, 'aeterna.db') })).toThrow(/missing/)
    expect(existsSync(join(dir, 'database-key.json'))).toBe(false)
  })

  it('stops with an explanation, untouched, when the file is damaged', () => {
    const file = join(tempDir(), 'database-key.json')
    writeFileSync(file, '{ "version": 1, "key": "not-hex" }')
    expect(() => readDatabaseKey(file)).toThrow(KeyFileError)
    writeFileSync(file, 'garbage')
    expect(() => loadOrCreateDatabaseKey({ keyFile: file, databaseFile: join(tempDir(), 'x.db') })).toThrow(/can’t be read/)
    expect(readFileSync(file, 'utf8')).toBe('garbage')
  })

  it('is not made up when only the database’s -wal file is left', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'aeterna.db-wal'), 'write-ahead log frames')
    expect(() => loadOrCreateDatabaseKey({ keyFile: join(dir, 'database-key.json'), databaseFile: join(dir, 'aeterna.db') })).toThrow(KeyFileError)
    expect(existsSync(join(dir, 'database-key.json'))).toBe(false)
  })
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

const reasonOf = (fn: () => unknown): string | undefined => {
  try {
    fn()
  } catch (err) {
    return err instanceof KeyFileError ? err.reason : `not a KeyFileError: ${String(err)}`
  }
  return undefined
}

describe('the database key file, wrapped by the OS key store (OD-11)', () => {
  it('is written wrapped, never with the plain key, when there is a key store', () => {
    useKeyProtector(fakeKeyStore('anna'))
    const dir = tempDir()
    const file = join(dir, 'database-key.json')
    const key = createDatabaseKey(file)
    const text = readFileSync(file, 'utf8')
    expect(text).not.toContain(key)
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['createdAt', 'version', 'wrappedKey'])
    expect(JSON.parse(text).version).toBe(2)
    expect(readDatabaseKey(file)).toBe(key)
    expect(readdirSync(dir)).toEqual(['database-key.json'])

    // A key typed from the recovery sheet is written the same way.
    const typed = 'ab'.repeat(32)
    const other = join(dir, 'typed.json')
    writeDatabaseKey(other, typed)
    expect(readFileSync(other, 'utf8')).not.toContain(typed)
    expect(readDatabaseKey(other)).toBe(typed)
  })

  it('still opens a plain key file, and rewrites it wrapped once, with the same key and date', () => {
    const dir = tempDir()
    const file = join(dir, 'database-key.json')
    const key = createDatabaseKey(file, new Date('2026-10-20T15:36:18.992Z'))
    expect(readFileSync(file, 'utf8')).toContain(key)

    useKeyProtector(fakeKeyStore('anna'))
    expect(readDatabaseKey(file)).toBe(key)
    expect(readFileSync(file, 'utf8')).toContain(key) // reading alone changes nothing
    expect(wrapPlainKeyFile(file)).toBe(true)
    const text = readFileSync(file, 'utf8')
    expect(text).not.toContain(key)
    expect(JSON.parse(text)).toMatchObject({ version: 2, createdAt: '2026-10-20T15:36:18.992Z' })
    expect(readDatabaseKey(file)).toBe(key)
    expect(readdirSync(dir)).toEqual(['database-key.json'])
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0)

    const wrapped = readFileSync(file)
    expect(wrapPlainKeyFile(file)).toBe(false)
    expect(readFileSync(file).equals(wrapped)).toBe(true)
    expect(loadOrCreateDatabaseKey({ keyFile: file, databaseFile: join(dir, 'none.db') })).toEqual({ key, created: false })
  })

  it('leaves the plain file whole when the wrapped one can’t be made or doesn’t read back', () => {
    const dir = tempDir()
    const file = join(dir, 'database-key.json')
    const key = createDatabaseKey(file)
    const before = readFileSync(file)

    useKeyProtector(fakeKeyStore('anna', { protect: () => { throw new Error('key store failed') } }))
    expect(() => wrapPlainKeyFile(file)).toThrow('key store failed')
    expect(readFileSync(file).equals(before)).toBe(true)
    expect(readdirSync(dir)).toEqual(['database-key.json'])

    useKeyProtector(fakeKeyStore('anna', { protect: () => Buffer.from('sealed-for-anna:not the key', 'utf8') }))
    expect(() => wrapPlainKeyFile(file)).toThrow(KeyFileError)
    expect(readFileSync(file).equals(before)).toBe(true)
    expect(readdirSync(dir)).toEqual(['database-key.json'])
    expect(readDatabaseKey(file)).toBe(key)
  })

  it('stays plain where there is no key store', () => {
    const file = join(tempDir(), 'database-key.json')
    const key = createDatabaseKey(file)
    expect(wrapPlainKeyFile(file)).toBe(false)
    useKeyProtector(fakeKeyStore('anna', { available: () => false }))
    expect(wrapPlainKeyFile(file)).toBe(false)
    expect(readFileSync(file, 'utf8')).toContain(key)
    expect(wrapPlainKeyFile(join(tempDir(), 'none.json'))).toBe(false)
  })

  it('is locked, and untouched, for another account or a PC without the key store', () => {
    const dir = tempDir()
    const file = join(dir, 'database-key.json')
    useKeyProtector(fakeKeyStore('anna'))
    createDatabaseKey(file)
    const before = readFileSync(file)

    useKeyProtector(fakeKeyStore('ben'))
    expect(reasonOf(() => readDatabaseKey(file))).toBe('locked')
    expect(reasonOf(() => loadOrCreateDatabaseKey({ keyFile: file, databaseFile: join(dir, 'aeterna.db') }))).toBe('locked')
    expect(reasonOf(() => createDatabaseKey(file))).toBe('exists')
    expect(wrapPlainKeyFile.bind(null, file)).toThrow(/recovery sheet/)
    useKeyProtector(null)
    expect(reasonOf(() => readDatabaseKey(file))).toBe('locked')
    useKeyProtector(fakeKeyStore('anna', { available: () => false }))
    expect(reasonOf(() => readDatabaseKey(file))).toBe('locked')
    expect(readFileSync(file).equals(before)).toBe(true)
    expect(readdirSync(dir)).toEqual(['database-key.json'])
  })
})

describe('start-up with a wrapped key file', () => {
  function folder(): DataPaths {
    const p = dataPathsFor(tempDir())
    ensureDataFolders(p)
    return p
  }

  function deps(over: Partial<DatabaseStartupDeps> = {}): DatabaseStartupDeps & { lines: string[]; recoveries: KeyRecovery[] } {
    const lines: string[] = []
    const recoveries: KeyRecovery[] = []
    return {
      lines,
      recoveries,
      applyPendingRestore: () => undefined,
      recoverDatabaseKey: async (ctx) => {
        recoveries.push(ctx)
        return null
      },
      window: { preloadPath: '/p.js', rendererFile: '/index.html', devServerUrl: null },
      log: createMemoryLogger(),
      now: () => new Date('2026-11-11T10:00:00Z'),
      line: (l) => void lines.push(l),
      ...over
    }
  }

  /** A practice database with one row, closed, its key in a plain key file as earlier builds left it. */
  function plainPractice(p: DataPaths): string {
    useKeyProtector(null)
    const key = createDatabaseKey(p.keyFile)
    const { db } = openDatabase({ file: p.database, key })
    db.exec('CREATE TABLE kept (x INTEGER); INSERT INTO kept VALUES (7);')
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.close()
    return key
  }

  it('wraps a new installation’s key from the start', async () => {
    const p = folder()
    const opened = await openPracticeDatabase(p, deps({ keyProtector: fakeKeyStore('anna') }))
    opened.db.close()
    expect(opened.keySource).toBe('created')
    expect(readFileSync(p.keyFile, 'utf8')).not.toContain(opened.key)
    expect(readDatabaseKey(p.keyFile)).toBe(opened.key)
  })

  it('opens a practice with a plain key file and rewrites the file wrapped on that first start', async () => {
    const p = folder()
    const key = plainPractice(p)
    const d = deps({ keyProtector: fakeKeyStore('anna') })
    const opened = await openPracticeDatabase(p, d)
    expect(opened.key).toBe(key)
    expect(opened.keySource).toBe('key_file')
    expect(opened.db.prepare('SELECT x FROM kept').pluck().get()).toBe(7)
    opened.db.close()
    expect(readFileSync(p.keyFile, 'utf8')).not.toContain(key)
    expect(d.lines.filter((l) => l.includes('rewritten'))).toHaveLength(1)
    expect(d.recoveries).toEqual([])

    const again = deps({ keyProtector: fakeKeyStore('anna') })
    const second = await openPracticeDatabase(p, again)
    second.db.close()
    expect(second.key).toBe(key)
    expect(again.lines.filter((l) => l.includes('rewritten'))).toEqual([])
  })

  it('leaves a plain key file plain when no key store is given, or the wrapping fails', async () => {
    const p = folder()
    const key = plainPractice(p)
    const before = readFileSync(p.keyFile)
    ;(await openPracticeDatabase(p, deps())).db.close()
    expect(readFileSync(p.keyFile).equals(before)).toBe(true)

    const failing = fakeKeyStore('anna', { protect: () => { throw new Error('key store failed') } })
    const opened = await openPracticeDatabase(p, deps({ keyProtector: failing }))
    opened.db.close()
    expect(opened.key).toBe(key)
    expect(readFileSync(p.keyFile).equals(before)).toBe(true)
  })

  it('sends a key file wrapped on another account or PC to the recovery sheet, and stops untouched without it', async () => {
    const p = folder()
    const key = plainPractice(p)
    ;(await openPracticeDatabase(p, deps({ keyProtector: fakeKeyStore('anna') }))).db.close()
    const wrapped = readFileSync(p.keyFile)

    const refused = deps({ keyProtector: fakeKeyStore('ben') })
    await expect(openPracticeDatabase(p, refused)).rejects.toThrow(/recovery sheet/)
    expect(refused.recoveries.map((r) => r.problem)).toEqual(['unreadable_key'])
    expect(readFileSync(p.keyFile).equals(wrapped)).toBe(true)

    const typed = deps({ keyProtector: fakeKeyStore('ben'), recoverDatabaseKey: async () => key })
    const opened = await openPracticeDatabase(p, typed)
    expect(opened.keySource).toBe('recovery_sheet')
    expect(opened.db.prepare('SELECT x FROM kept').pluck().get()).toBe(7)
    opened.db.close()
  })
})
