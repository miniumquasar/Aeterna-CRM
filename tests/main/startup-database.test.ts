import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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
import { decryptFile, documentKeys, isStoredDocument, sealBuffer } from '@main/backup/crypto'
import { STORED_DOCUMENTS_CONVERSION, convertStoredDocuments } from '@main/startup/conversions'
import { TEST_DB_KEY, addClient, createTestDb } from '../helpers/db'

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

describe('start-up step 4: documents stored before encryption at rest (P2.49)', () => {
  const keys = documentKeys(TEST_DB_KEY)

  async function plainOf(path: string): Promise<string> {
    const parts: Buffer[] = []
    await decryptFile(keys, 'stored', path, (b) => void parts.push(Buffer.from(b)))
    return Buffer.concat(parts).toString('utf8')
  }

  /** A migrated database with one client and its documents (plain text files unless sealed), and the documents folder. */
  function stored(files: Record<string, string | Buffer>): { db: ReturnType<typeof createTestDb>['db']; docs: string; ids: Record<string, number> } {
    const { db } = createTestDb()
    const docs = folder().documents
    const clientId = addClient(db, { code: 'CL0001' })
    const ids: Record<string, number> = {}
    const insert = db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (?, ?, ?, 'general', ?, 1)")
    for (const [name, content] of Object.entries(files)) {
      const rel = `CL0001/${name}`
      mkdirSync(join(docs, 'CL0001'), { recursive: true })
      writeFileSync(join(docs, 'CL0001', name), content)
      ids[name] = Number(insert.run(clientId, name, rel, Buffer.byteLength(content)).lastInsertRowid)
    }
    return { db, docs, ids }
  }

  const meta = (db: ReturnType<typeof createTestDb>['db'], key: string): string | undefined => (db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as { value: string } | undefined)?.value

  it('encrypts every plain document in place, keeps its content, skips encrypted and missing ones, and runs once', async () => {
    const { db, docs, ids } = stored({ 'a.txt': 'first', 'b.pdf': 'second', 'new.txt': sealBuffer(keys, 'stored', Buffer.from('already')) })
    db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) SELECT client_id, 'gone.txt', 'CL0001/gone.txt', 'general', 1, 1 FROM documents LIMIT 1").run()
    const r = await convertStoredDocuments(db, createMemoryLogger(), { documentsDir: docs, databaseKey: TEST_DB_KEY })
    expect(r).toMatchObject({ ran: true, converted: 2, alreadyEncrypted: 1, missing: 1, failed: [] })
    for (const [name, text] of [['a.txt', 'first'], ['b.pdf', 'second'], ['new.txt', 'already']]) {
      const path = join(docs, 'CL0001', name)
      expect(await isStoredDocument(path)).toBe(true)
      expect(await plainOf(path)).toBe(text)
    }
    // No working files are left beside them.
    expect(readdirSync(join(docs, 'CL0001')).sort()).toEqual(['a.txt', 'b.pdf', 'new.txt'])
    expect(JSON.parse(meta(db, `conversion:${STORED_DOCUMENTS_CONVERSION}`) ?? '{}')).toMatchObject({ converted: 2, missing: 1 })
    expect(meta(db, `conversion:${STORED_DOCUMENTS_CONVERSION}:progress`)).toBeUndefined()
    expect(ids['a.txt']).toBeGreaterThan(0)

    // Recorded as done: a later start changes nothing, even a plain file put back by hand.
    writeFileSync(join(docs, 'CL0001', 'a.txt'), 'put back')
    const again = await convertStoredDocuments(db, createMemoryLogger(), { documentsDir: docs, databaseKey: TEST_DB_KEY })
    expect(again).toMatchObject({ ran: false, converted: 0 })
    expect(readFileSync(join(docs, 'CL0001', 'a.txt'), 'utf8')).toBe('put back')
  })

  it('resumes a run cut off part-way: what was converted is recorded and not done again', async () => {
    const { db, docs, ids } = stored({ 'a.txt': 'first', 'b.txt': 'second' })
    // The first run encrypted a.txt and recorded it, then stopped (simulated: a.txt sealed, recorded, not finished).
    writeFileSync(join(docs, 'CL0001', 'a.txt'), sealBuffer(keys, 'stored', Buffer.from('first')))
    db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run(`conversion:${STORED_DOCUMENTS_CONVERSION}:progress`, JSON.stringify({ ids: [ids['a.txt']] }))
    // A half-written working file from the crash is ignored (it isn't a document).
    writeFileSync(join(docs, 'CL0001', '.b.txt.abcdef.partial'), 'half')
    const r = await convertStoredDocuments(db, createMemoryLogger(), { documentsDir: docs, databaseKey: TEST_DB_KEY })
    expect(r).toMatchObject({ converted: 1, alreadyEncrypted: 1, failed: [] })
    expect(await plainOf(join(docs, 'CL0001', 'a.txt'))).toBe('first')
    expect(await plainOf(join(docs, 'CL0001', 'b.txt'))).toBe('second')
    expect(JSON.parse(meta(db, `conversion:${STORED_DOCUMENTS_CONVERSION}`) ?? '{}')).toMatchObject({ converted: 2 })
  })

  it('records each document as it is converted, so the progress survives a stop before the end', async () => {
    const { db, docs, ids } = stored({ 'a.txt': 'first', 'b.txt': 'second' })
    // b.txt can't be converted this time (its path is a folder), so the run doesn't finish.
    rmSync(join(docs, 'CL0001', 'b.txt'))
    mkdirSync(join(docs, 'CL0001', 'b.txt'))
    const log = createMemoryLogger()
    const r = await convertStoredDocuments(db, log, { documentsDir: docs, databaseKey: TEST_DB_KEY })
    expect(r.converted).toBe(1)
    expect(r.failed.map((f) => f.id)).toEqual([ids['b.txt']])
    expect(meta(db, `conversion:${STORED_DOCUMENTS_CONVERSION}`)).toBeUndefined()
    expect(JSON.parse(meta(db, `conversion:${STORED_DOCUMENTS_CONVERSION}:progress`) ?? '{}')).toEqual({ ids: [ids['a.txt']] })

    // Put right, the next start converts it and finishes.
    rmSync(join(docs, 'CL0001', 'b.txt'), { recursive: true })
    writeFileSync(join(docs, 'CL0001', 'b.txt'), 'second')
    const next = await convertStoredDocuments(db, createMemoryLogger(), { documentsDir: docs, databaseKey: TEST_DB_KEY })
    expect(next).toMatchObject({ converted: 1, alreadyEncrypted: 1, failed: [] })
    expect(await plainOf(join(docs, 'CL0001', 'b.txt'))).toBe('second')
    expect(meta(db, `conversion:${STORED_DOCUMENTS_CONVERSION}`)).toBeDefined()
  })

  it('leaves a document plain, and the run unfinished, when its stored path points outside the documents folder', async () => {
    const { db, docs } = stored({})
    const outside = join(dirname(docs), 'outside.txt')
    writeFileSync(outside, 'not ours')
    const clientId = (db.prepare('SELECT id FROM clients LIMIT 1').get() as { id: number }).id
    db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (?, 'outside.txt', '../outside.txt', 'general', 8, 1)").run(clientId)
    const r = await convertStoredDocuments(db, createMemoryLogger(), { documentsDir: docs, databaseKey: TEST_DB_KEY })
    expect(r.failed).toHaveLength(1)
    expect(readFileSync(outside, 'utf8')).toBe('not ours')
    expect(meta(db, `conversion:${STORED_DOCUMENTS_CONVERSION}`)).toBeUndefined()
  })
})
