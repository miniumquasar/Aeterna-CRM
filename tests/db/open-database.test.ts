import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { databaseKeyFile } from '../../src/main/db/database-key'
import { DEV_ONLY_KEY, openPracticeDatabase, openWithKey, rekeyDatabase, setAside } from '../../src/main/db/open-database'

const quiet = { log: () => undefined }
function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'))
  return { dir, db: join(dir, 'aeterna.db'), keys: databaseKeyFile(join(dir, 'database-key.json')) }
}
/** A database made exactly the way the app always has (key, then cipher), in WAL mode. */
function makeDb(path: string, key: string | null, rows = 3): void {
  const db = openWithKey(path, key)
  db.pragma('journal_mode = WAL')
  db.exec('CREATE TABLE t (x TEXT)')
  for (let i = 0; i < rows; i += 1) db.prepare('INSERT INTO t VALUES (?)').run(`row ${i}`)
  db.close()
}
const rows = (path: string, key: string | null): number => {
  const db = openWithKey(path, key)
  try {
    return (db.prepare('SELECT count(*) AS n FROM t').get() as { n: number }).n
  } finally {
    db.close()
  }
}
const opens = (path: string, key: string | null): boolean => {
  try {
    openWithKey(path, key).close()
    return true
  } catch {
    return false
  }
}
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex')

describe('opening the practice database', () => {
  it('creates a new database under a fresh per-install key', () => {
    const w = workspace()
    const r = openPracticeDatabase({ path: w.db, keyStore: w.keys, ...quiet })
    expect(r).toMatchObject({ status: 'ready', source: 'new', rekeyed: false })
    if (r.status === 'ready') {
      r.db.exec('CREATE TABLE t (x TEXT)') // SQLite writes nothing until the first change; the app writes its schema at once
      r.db.close()
    }
    const key = w.keys.read()!.key!
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(opens(w.db, key)).toBe(true)
    expect(opens(w.db, DEV_ONLY_KEY)).toBe(false)
  })

  it('moves a development-key database to its own key without losing data', () => {
    const w = workspace()
    makeDb(w.db, DEV_ONLY_KEY)
    const r = openPracticeDatabase({ path: w.db, keyStore: w.keys, ...quiet })
    expect(r).toMatchObject({ status: 'ready', source: 'key-file', rekeyed: true })
    if (r.status === 'ready') r.db.close()
    const record = w.keys.read()!
    expect(record.pendingKey).toBeUndefined()
    expect(rows(w.db, record.key)).toBe(3)
    expect(opens(w.db, DEV_ONLY_KEY)).toBe(false)
    expect(existsSync(`${w.db}.pre-rekey`)).toBe(false)
  })

  it('never moves or changes a database it cannot open', () => {
    const w = workspace()
    makeDb(w.db, 'a key nobody here knows')
    const before = sha(w.db)
    const files = readdirSync(w.dir).sort()
    expect(openPracticeDatabase({ path: w.db, keyStore: w.keys, ...quiet })).toMatchObject({ status: 'locked' })
    expect(sha(w.db)).toBe(before)
    expect(readdirSync(w.dir).sort()).toEqual(files)
  })

  it('finishes a key change that completed before its record was updated', () => {
    const w = workspace()
    makeDb(w.db, DEV_ONLY_KEY)
    const db = openWithKey(w.db, DEV_ONLY_KEY)
    rekeyDatabase(db, 'K1')
    db.close()
    w.keys.write({ key: null, pendingKey: 'K1', origin: 'generated' })
    const r = openPracticeDatabase({ path: w.db, keyStore: w.keys, ...quiet })
    expect(r).toMatchObject({ status: 'ready', source: 'pending', rekeyed: false })
    if (r.status === 'ready') r.db.close()
    expect(w.keys.read()).toMatchObject({ key: 'K1' })
  })

  it('undoes an interrupted key change from the safety copy', () => {
    const w = workspace()
    makeDb(w.db, DEV_ONLY_KEY)
    writeFileSync(`${w.db}.pre-rekey`, readFileSync(w.db))
    writeFileSync(w.db, Buffer.alloc(8192, 9)) // the half-written file
    const r = openPracticeDatabase({ path: w.db, keyStore: w.keys, ...quiet })
    expect(r).toMatchObject({ status: 'ready', rekeyed: true })
    if (r.status === 'ready') {
      expect(r.notice).toMatch(/interrupted key change was undone/)
      r.db.close()
    }
    expect(rows(w.db, w.keys.read()!.key)).toBe(3)
  })

  it('restores the original when a key change fails part-way', () => {
    const w = workspace()
    makeDb(w.db, DEV_ONLY_KEY)
    const failing = (db: Parameters<typeof rekeyDatabase>[0], key: string): void => {
      rekeyDatabase(db, key)
      throw new Error('simulated power cut')
    }
    const r = openPracticeDatabase({ path: w.db, keyStore: w.keys, rekey: failing, ...quiet })
    expect(r).toMatchObject({ status: 'ready', source: 'dev-only', rekeyed: false })
    if (r.status === 'ready') r.db.close()
    expect(rows(w.db, DEV_ONLY_KEY)).toBe(3)
    expect(w.keys.read()?.pendingKey).toBeUndefined()
    expect(existsSync(`${w.db}.pre-rekey`)).toBe(false)
  })

  it('adopts a pre-v5 legacy key without re-encrypting', () => {
    const w = workspace()
    makeDb(w.db, 'LEGACY-KEY')
    const before = sha(w.db)
    const r = openPracticeDatabase({ path: w.db, keyStore: w.keys, legacyKey: 'LEGACY-KEY', ...quiet })
    expect(r).toMatchObject({ status: 'ready', source: 'legacy', rekeyed: false })
    if (r.status === 'ready') r.db.close()
    expect(w.keys.read()).toMatchObject({ key: 'LEGACY-KEY', origin: 'adopted' })
    expect(sha(w.db)).toBe(before)
  })

  it('encrypts an unencrypted database (legacy crm.db) under its own key', () => {
    const w = workspace()
    makeDb(w.db, null)
    const r = openPracticeDatabase({ path: w.db, keyStore: w.keys, ...quiet })
    expect(r).toMatchObject({ status: 'ready', rekeyed: true })
    if (r.status === 'ready') r.db.close()
    expect(rows(w.db, w.keys.read()!.key)).toBe(3)
    expect(opens(w.db, null)).toBe(false)
  })

  it('sets a damaged database aside and starts a fresh one under a saved key', () => {
    const w = workspace()
    makeDb(w.db, DEV_ONLY_KEY)
    const r = openPracticeDatabase({ path: w.db, keyStore: w.keys, integrityCheck: () => 'row 3 missing from index', ...quiet })
    expect(r.status).toBe('ready')
    if (r.status !== 'ready') return
    expect(r.setAside).toMatch(/aeterna\.db\.damaged-/)
    r.db.close()
    expect(rows(r.setAside!, DEV_ONLY_KEY)).toBe(3)
    expect(opens(w.db, w.keys.read()!.key)).toBe(true)
  })

  it('renames WAL and SHM side files as a matching set', () => {
    const w = workspace()
    for (const s of ['', '-wal', '-shm']) writeFileSync(w.db + s, 'x')
    const target = setAside(w.db, 'damaged')
    for (const s of ['', '-wal', '-shm']) {
      expect(existsSync(target + s)).toBe(true)
      expect(existsSync(w.db + s)).toBe(false)
    }
  })

  it('treats AETERNA_DB_KEY as user-managed: used as is, never written or changed', () => {
    const w = workspace()
    makeDb(w.db, 'ENV-KEY')
    const r = openPracticeDatabase({ path: w.db, keyStore: w.keys, envKey: 'ENV-KEY', ...quiet })
    expect(r).toMatchObject({ status: 'ready', source: 'env', rekeyed: false })
    if (r.status === 'ready') r.db.close()
    expect(w.keys.read()).toBeNull()
  })
})
