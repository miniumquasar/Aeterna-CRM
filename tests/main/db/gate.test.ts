/**
 * The database gate (07 §53.11, P9.21), on a real encrypted file in a
 * temporary folder: the handle passes everything to the attached connection,
 * opens nothing by itself while closed, and reopenDatabase opens the file
 * again without ever creating one. Nothing in the app uses the gate yet.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseOpenError, getDb, openDatabase, reopenDatabase, setDb, type Db } from '@main/db/connection'
import { createDatabaseGate, DatabaseClosedError, heldWhile, hold, holdCount, holdNames, onIdle, type DatabaseGate } from '@main/db/gate'
import { searchWords, WORDS_FUNCTION } from '@main/db/sql'

const KEY = '1f'.repeat(32)
const OTHER = '2e'.repeat(32)

const dirs: string[] = []
const connections: Db[] = []
afterEach(() => {
  for (const db of connections.splice(0)) if (db.open) db.close()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-gate-'))
  dirs.push(d)
  return d
}

const digest = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

/** A practice file with three rows in `t`, open, as start-up leaves it. */
function practiceFile(): { dir: string; file: string; db: Db } {
  const dir = tempDir()
  const file = join(dir, 'aeterna.db')
  const { db } = openDatabase({ file, key: KEY })
  connections.push(db)
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, label TEXT NOT NULL); INSERT INTO t (label) VALUES ('Alder & Sons'), ('Birch Ltd'), ('Cedar LLP');")
  return { dir, file, db }
}

/** The gate's closing steps, as the controller will take them: checkpoint, detach, close. */
function closeThrough(gate: DatabaseGate): void {
  gate.handle.pragma('wal_checkpoint(TRUNCATE)')
  gate.detach()?.close()
}

function reopen(file: string, key = KEY): Db {
  const db = reopenDatabase({ file, key })
  connections.push(db)
  return db
}

/** Every method a connection has, read from the driver, but close. */
const METHODS = Object.getOwnPropertyNames(Database.prototype).filter(
  (key) => key !== 'constructor' && key !== 'close' && typeof Object.getOwnPropertyDescriptor(Database.prototype, key)?.value === 'function'
)

describe('the handle with a connection attached', () => {
  it('prepares, executes, reads pragmas and iterates as the connection does', () => {
    const { file, db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    const h = gate.handle
    expect(gate.isOpen).toBe(true)
    expect(h.open).toBe(true)
    expect(h.name).toBe(file)
    expect(h.readonly).toBe(false)
    expect(h.memory).toBe(false)
    expect(h).toBeInstanceOf(Database)
    expect(h.constructor).toBe(Database)

    expect(h.exec("INSERT INTO t (label) VALUES ('Damson Farm')")).toBe(h)
    expect(h.prepare('SELECT label FROM t ORDER BY id').all()).toEqual(db.prepare('SELECT label FROM t ORDER BY id').all())
    expect(h.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 4 })
    expect([...h.prepare('SELECT id FROM t ORDER BY id').iterate()]).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }])
    expect(h.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(h.pragma('foreign_keys', { simple: true })).toBe(1)
    expect(h.pragma('busy_timeout', { simple: true })).toBe(5000)
    // A method read twice is the same function, as on the connection.
    expect(h.prepare).toBe(h.prepare)
    expect('prepare' in h).toBe(true)
  })

  it('runs transactions, nested and immediate, through the handle', () => {
    const { db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    const h = gate.handle
    const add = h.prepare('INSERT INTO t (label) VALUES (?)')

    const inside = h.transaction((labels: string[]) => {
      for (const label of labels) add.run(label)
      return h.inTransaction
    })(['Elm Street Dental', 'Fir Tree Nursery'])
    expect(inside).toBe(true)
    expect(h.inTransaction).toBe(false)

    // Nested: the inner one is a savepoint, rolled back alone when it throws.
    const nested = h.transaction(() => {
      add.run('Gorse Holdings')
      try {
        h.transaction(() => {
          add.run('Hazel Partners')
          throw new Error('inner refused')
        })()
      } catch {
        // The outer transaction carries on.
      }
      return h.transaction(() => (h.prepare('SELECT count(*) AS n FROM t').get() as { n: number }).n)()
    })
    expect(nested.immediate()).toBe(6)
    expect(h.prepare('SELECT label FROM t WHERE id > 3 ORDER BY id').pluck().all()).toEqual(['Elm Street Dental', 'Fir Tree Nursery', 'Gorse Holdings'])

    // A failed transaction rolls back as on the connection.
    expect(() =>
      h.transaction(() => {
        add.run('Ivy Lodge')
        throw new Error('refused')
      }).exclusive()
    ).toThrow('refused')
    expect(db.prepare("SELECT count(*) AS n FROM t WHERE label = 'Ivy Lodge'").get()).toEqual({ n: 0 })
  })

  it('has the SQL function, and registers new ones on the connection', () => {
    const { db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    const h = gate.handle
    expect(h.prepare(`SELECT ${WORDS_FUNCTION}(label, NULL, 7) AS w FROM t WHERE id = 1`).get()).toEqual({ w: searchWords('Alder & Sons  7') })
    expect(h.function('twice', { deterministic: true }, (n: unknown) => Number(n) * 2)).toBe(h)
    expect(db.prepare('SELECT twice(21) AS n').get()).toEqual({ n: 42 })
  })

  it('lets a test spy on the handle’s prepare as on the connection’s', () => {
    const { db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    const h = gate.handle
    const original = h.prepare.bind(h)

    const prepare = vi.spyOn(h, 'prepare')
    h.prepare('SELECT 1 AS one').get()
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(prepare).toHaveBeenCalledWith('SELECT 1 AS one')
    // The spy is on the connection itself, so a call made on it is counted too.
    db.prepare('SELECT 2 AS two').get()
    expect(prepare).toHaveBeenCalledTimes(2)

    // A method read before the spy is the original, as on the connection: an implementation may call it.
    prepare.mockImplementation(((sql: string) => original(sql.replace('3', '4'))) as typeof h.prepare)
    expect(h.prepare('SELECT 3 AS n').get()).toEqual({ n: 4 })

    expect(prepare).toHaveBeenCalledTimes(3)
    prepare.mockRestore()
    h.prepare('SELECT 5 AS n').get()
    expect(prepare.mock.calls.flat()).not.toContain('SELECT 5 AS n')
    expect(Object.getOwnPropertyDescriptor(db, 'prepare')).toBeUndefined()
    expect(h.prepare('SELECT 3 AS n').get()).toEqual({ n: 3 })
  })
})

describe('closing through the gate', () => {
  it('leaves the .db file alone in the folder, and the handle answers for a closed database', async () => {
    const { dir, file, db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    const h = gate.handle
    const opener = vi.fn()
    gate.setOpener(opener)
    expect(readdirSync(dir).sort()).toEqual(['aeterna.db', 'aeterna.db-shm', 'aeterna.db-wal'])

    closeThrough(gate)
    expect(db.open).toBe(false)
    expect(readdirSync(dir)).toEqual(['aeterna.db'])
    expect(gate.isOpen).toBe(false)
    expect(h.open).toBe(false)

    // Plain values answer without throwing or opening.
    expect((h as unknown as { then?: unknown }).then).toBeUndefined()
    expect((h as unknown as Record<symbol, unknown>)[Symbol.toPrimitive]).toBeUndefined()
    expect((h as unknown as Record<symbol, unknown>)[Symbol.iterator]).toBeUndefined()
    expect(h.name).toBe(file)
    expect(h.inTransaction).toBe(false)
    expect(h.readonly).toBe(false)
    expect(h.memory).toBe(false)
    expect((h as unknown as Record<string, unknown>).somethingElse).toBeUndefined()
    expect(await Promise.resolve(h)).toBe(h)
    expect(String(Object.keys(h))).toBe('')
    expect('prepare' in h).toBe(true)
    expect(h).toBeInstanceOf(Database)
    expect(h.constructor).toBe(Database)
    // Closing a closed handle does nothing, as on a closed connection.
    expect(h.close()).toBe(h)
    expect(opener).not.toHaveBeenCalled()

    // Without an opener, every method throws the typed error and nothing is opened.
    gate.setOpener(null)
    expect(METHODS).toEqual(expect.arrayContaining(['prepare', 'exec', 'pragma', 'transaction', 'function', 'aggregate', 'backup', 'serialize']))
    for (const member of METHODS) {
      const call = (h as unknown as Record<string, () => unknown>)[member]
      expect(() => call(), member).toThrow(DatabaseClosedError)
    }
    expect(() => h.prepare('SELECT 1')).toThrow(/closed on this PC/)
    expect(() => h.exec('SELECT 1')).toThrow(expect.objectContaining({ name: 'DatabaseClosedError', member: 'exec' }))
    expect(() => {
      ;(h as unknown as Record<string, unknown>).extra = 1
    }).toThrow(DatabaseClosedError)
    expect(() => vi.spyOn(h, 'prepare')).toThrow(DatabaseClosedError)
    expect(readdirSync(dir)).toEqual(['aeterna.db'])
  })

  it('calls the registered opener once at a closed touch, and goes on with the connection it attaches', () => {
    const { dir, file, db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    const h = gate.handle
    // A method read while open and kept across the close goes where a fresh one would.
    const kept = h.prepare
    closeThrough(gate)

    const opener = vi.fn((_member: string) => gate.attach(reopen(file)))
    gate.setOpener(opener)
    expect(h.prepare('SELECT label FROM t ORDER BY id').pluck().all()).toEqual(['Alder & Sons', 'Birch Ltd', 'Cedar LLP'])
    expect(opener).toHaveBeenCalledTimes(1)
    expect(opener).toHaveBeenCalledWith('prepare')
    expect(h.exec("INSERT INTO t (label) VALUES ('Damson Farm')")).toBe(h)
    expect(opener).toHaveBeenCalledTimes(1)
    expect(gate.isOpen).toBe(true)

    closeThrough(gate)
    expect(readdirSync(dir)).toEqual(['aeterna.db'])
    const again = kept.call(h, 'SELECT count(*) AS n FROM t') as Database.Statement<unknown[]>
    expect(again.get()).toEqual({ n: 4 })
    expect(opener).toHaveBeenCalledTimes(2)
    expect(opener).toHaveBeenLastCalledWith('prepare')
  })

  it('throws when the opener attaches nothing or fails, and a touch inside the opener is refused', () => {
    const { dir, file, db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    const h = gate.handle
    closeThrough(gate)

    const attachesNothing = vi.fn()
    gate.setOpener(attachesNothing)
    expect(() => h.prepare('SELECT 1')).toThrow(DatabaseClosedError)
    expect(attachesNothing).toHaveBeenCalledTimes(1)

    gate.setOpener(() => {
      throw new Error('the key file can’t be read just now')
    })
    expect(() => h.pragma('user_version')).toThrow('the key file can’t be read just now')
    expect(gate.isOpen).toBe(false)

    // The opener itself touching the handle must not open again, or loop.
    const reentrant = vi.fn(() => {
      h.prepare('SELECT 1')
    })
    gate.setOpener(reentrant)
    expect(() => h.exec('SELECT 1')).toThrow(DatabaseClosedError)
    expect(reentrant).toHaveBeenCalledTimes(1)
    expect(readdirSync(dir)).toEqual(['aeterna.db'])

    // And a working opener after all that still opens.
    gate.setOpener(() => gate.attach(reopen(file)))
    expect(h.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 3 })
  })

  it('closes the attached connection through the handle as today, without asking the opener', () => {
    const { db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    const h = gate.handle
    const opener = vi.fn()
    gate.setOpener(opener)

    expect(h.close()).toBe(h)
    expect(db.open).toBe(false)
    expect(h.open).toBe(false)
    expect(gate.isOpen).toBe(false)
    // As on a closed connection: the driver's own error, and nothing reopened.
    expect(() => h.prepare('SELECT 1')).toThrow(TypeError)
    expect(opener).not.toHaveBeenCalled()
    expect(gate.detach()).toBe(db)
  })

  it('attaches only an open connection, and one at a time', () => {
    const { file, db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    gate.attach(db)
    const other = openDatabase({ file: join(tempDir(), 'other.db'), key: KEY }).db
    connections.push(other)
    expect(() => gate.attach(other)).toThrow(/detach it first/)
    expect(gate.handle.name).toBe(file)
    expect(gate.detach()).toBe(db)
    expect(gate.detach()).toBeNull()
    other.close()
    expect(() => gate.attach(other)).toThrow(/open connection/)
    gate.attach(db)
    expect(gate.handle.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 3 })
  })
})

describe('reopenDatabase', () => {
  it('reads the rows written before, with the SQL functions and connection settings again', () => {
    const { dir, file, db } = practiceFile()
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.close()
    expect(readdirSync(dir)).toEqual(['aeterna.db'])

    const again = reopen(file)
    expect(again.prepare('SELECT label FROM t ORDER BY id').pluck().all()).toEqual(['Alder & Sons', 'Birch Ltd', 'Cedar LLP'])
    expect(again.prepare(`SELECT ${WORDS_FUNCTION}(label) AS w FROM t WHERE id = 1`).get()).toEqual({ w: 'alder sons' })
    expect(again.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(again.pragma('foreign_keys', { simple: true })).toBe(1)
    expect(again.pragma('busy_timeout', { simple: true })).toBe(5000)
    expect(again.pragma('synchronous', { simple: true })).toBe(1)
    again.pragma('wal_checkpoint(TRUNCATE)')
    again.close()

    // A network root's journal choice, as start-up would pass it.
    const onShare = reopenDatabase({ file, key: KEY, journal: 'delete' })
    connections.push(onShare)
    expect(onShare.pragma('journal_mode', { simple: true })).toBe('delete')
    expect(onShare.pragma('synchronous', { simple: true })).toBe(2)
    expect(onShare.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 3 })
  })

  it('refuses a wrong key and leaves the file and the folder as they were', () => {
    const { dir, file, db } = practiceFile()
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.close()
    const before = digest(file)

    expect(() => reopenDatabase({ file, key: OTHER })).toThrow(DatabaseOpenError)
    expect(() => reopenDatabase({ file, key: OTHER })).toThrow(expect.objectContaining({ reason: 'wrong_key', message: expect.stringMatching(/has not been changed/) }))
    expect(() => reopenDatabase({ file, key: 'not a key' })).toThrow(expect.objectContaining({ reason: 'invalid_key' }))
    expect(digest(file)).toBe(before)
    expect(readdirSync(dir)).toEqual(['aeterna.db'])
    // …and it still opens with the right key.
    expect(reopen(file).prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 3 })
  })

  it('throws for a missing or empty file and creates nothing', () => {
    const dir = tempDir()
    const file = join(dir, 'aeterna.db')
    expect(() => reopenDatabase({ file, key: KEY })).toThrow(expect.objectContaining({ name: 'DatabaseOpenError', reason: 'missing' }))
    expect(readdirSync(dir)).toEqual([])
    expect(() => reopenDatabase({ file: join(dir, 'gone', 'aeterna.db'), key: KEY })).toThrow(expect.objectContaining({ reason: 'missing' }))
    expect(readdirSync(dir)).toEqual([])

    writeFileSync(file, '')
    expect(() => reopenDatabase({ file, key: KEY })).toThrow(/missing or empty/)
    expect(readdirSync(dir)).toEqual(['aeterna.db'])
    expect(readFileSync(file).length).toBe(0)
    expect(existsSync(`${file}-wal`)).toBe(false)
  })
})

describe('holds', () => {
  it('heldWhile releases after a resolve, a reject and a throw', async () => {
    expect(holdCount()).toBe(0)
    let during: string[] = []
    await expect(
      heldWhile('integrations.hmrcSync', async () => {
        during = holdNames()
        await new Promise((resolve) => setTimeout(resolve, 1))
        return 'looked'
      })
    ).resolves.toBe('looked')
    expect(during).toEqual(['integrations.hmrcSync'])
    expect(holdCount()).toBe(0)

    await expect(heldWhile('backup.daily', () => Promise.reject(new Error('disk went away')))).rejects.toThrow('disk went away')
    expect(holdCount()).toBe(0)
    await expect(
      heldWhile('comms.startup', () => {
        throw new Error('at once')
      })
    ).rejects.toThrow('at once')
    expect(holdCount()).toBe(0)
    await expect(heldWhile('system.health', () => 7)).resolves.toBe(7)
    expect(holdCount()).toBe(0)
  })

  it('calls the idle listener when the count reaches zero, and not before', async () => {
    const idle = vi.fn()
    const stop = onIdle(idle)
    try {
      let finish = (): void => undefined
      const long = heldWhile('ipc auth.signIn', () => new Promise<void>((resolve) => (finish = resolve)))
      const release = hold('assistant model download')
      expect(holdCount()).toBe(2)
      expect(holdNames()).toEqual(['ipc auth.signIn', 'assistant model download'])
      release()
      release()
      expect(holdCount()).toBe(1)
      expect(idle).not.toHaveBeenCalled()
      finish()
      await long
      expect(holdCount()).toBe(0)
      expect(idle).toHaveBeenCalledTimes(1)

      // A listener that throws stops neither the others nor the release.
      const failing = onIdle(() => {
        throw new Error('listener failed')
      })
      const second = vi.fn()
      const stopSecond = onIdle(second)
      await expect(heldWhile('jobs', () => 'done')).resolves.toBe('done')
      expect(idle).toHaveBeenCalledTimes(2)
      expect(second).toHaveBeenCalledTimes(1)
      expect(holdCount()).toBe(0)
      failing()
      stopSecond()
    } finally {
      stop()
    }
    await heldWhile('after', () => undefined)
    expect(idle).toHaveBeenCalledTimes(2)
  })
})

describe('getDb and setDb', () => {
  it('getDb() returns the very object setDb was given, open or closed', () => {
    const { db } = practiceFile()
    const gate = createDatabaseGate()
    gate.attach(db)
    setDb(gate.handle)
    try {
      expect(getDb()).toBe(gate.handle)
      closeThrough(gate)
      expect(getDb()).toBe(gate.handle)
      expect(getDb().open).toBe(false)
    } finally {
      setDb(null)
    }
  })
})
