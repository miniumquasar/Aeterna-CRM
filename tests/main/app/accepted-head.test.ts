import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  acceptedHeadFile,
  checkAcceptedHead,
  holdsAuditEntry,
  newestAuditEntry,
  OLDER_DATA_REFUSED,
  OlderDataError,
  readAcceptedHead,
  recordAcceptedHead
} from '@main/app/accepted-head'
import { recordChange, useAuditKey } from '@main/access/audit'
import { isPlainError } from '@main/app/plain-error'
import { dataPathsFor, dataRootDigest, type RootProbe } from '@main/app/paths'
import { openDatabase, openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { TEST_DB_KEY, actorFor, createTestDb } from '../../helpers/db'

const dirs: string[] = []
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-accepted-head-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  useAuditKey(null)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const AT = new Date('2026-11-30T10:00:00Z')
const LATER = new Date('2026-11-30T17:30:00Z')

const digest = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

function write(db: Db, n: number): void {
  for (let i = 0; i < n; i++) recordChange(db, actorFor('staff'), { action: 'tasks.update', entity: 'task', entityId: i })
}

function newest(db: Db): { id: number; hash: string } {
  return db.prepare('SELECT id, hash FROM audit_log ORDER BY id DESC LIMIT 1').get() as { id: number; hash: string }
}

/** The record's file in a PC folder of its own, for a network root. */
function recordFile(): string {
  return acceptedHeadFile(join(tempDir(), 'pc'), '\\\\office-nas\\practice\\AETERNA CRM', { platform: 'win32', isNetworkDrive: () => false })
}

/** A practice database on disk, as a network root keeps it (no WAL), with every migration applied. */
function openFolderDatabase(file: string): Db {
  return openDatabase({ file, key: TEST_DB_KEY, journal: 'delete' }).db
}

describe('the newest data this PC has accepted from a network folder (07 §58.3, P9.53)', () => {
  it('keeps the record in this PC’s folder, beside the folder’s database key and named by the same digest', () => {
    const probe: RootProbe = { platform: 'win32', isNetworkDrive: () => false }
    const root = '\\\\office-nas\\practice\\AETERNA CRM'
    const pcFolder = join(tempDir(), 'pc')
    const paths = dataPathsFor(root, probe, { pcFolder, networkFolders: true })
    expect(paths.kind).toBe('network')
    const file = acceptedHeadFile(pcFolder, root, probe)
    expect(file).toBe(join(dirname(paths.keyFile), `accepted-${dataRootDigest(root, probe)}.json`))
    expect(dirname(file)).toBe(join(pcFolder, 'keys'))
    // A mapped drive's root and the share's path, in any case, name the same record on Windows.
    expect(acceptedHeadFile(pcFolder, root.toUpperCase(), probe)).toBe(file)
    expect(() => acceptedHeadFile(' ', root, probe)).toThrow(/PC’s folder/)
  })

  it('passes this PC’s first start on the folder, and reads and writes nothing for it', () => {
    const { db } = createTestDb()
    write(db, 3)
    const file = recordFile()
    expect(checkAcceptedHead(db, file)).toEqual({ state: 'first_start' })
    expect(existsSync(file)).toBe(false)
    expect(existsSync(dirname(file))).toBe(false)
  })

  it('records the newest entry as { version: 1, id, hash, at }, through a temporary name and a rename', () => {
    const { db } = createTestDb()
    write(db, 3)
    const file = recordFile()
    const recorded = recordAcceptedHead(db, file, AT)
    const head = { version: 1, id: 3, hash: newest(db).hash, at: '2026-11-30T10:00:00.000Z' }
    expect(recorded).toEqual({ state: 'recorded', head })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(head)
    expect(readAcceptedHead(file)).toEqual(head)
    expect(readdirSync(dirname(file))).toEqual([basename(file)])
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('passes a database that holds the recorded entry, and moves the record on to its newest', () => {
    const { db } = createTestDb()
    write(db, 2)
    const file = recordFile()
    recordAcceptedHead(db, file, AT)
    const accepted = readAcceptedHead(file)
    write(db, 4)
    expect(checkAcceptedHead(db, file)).toEqual({ state: 'holds', accepted })
    expect(recordAcceptedHead(db, file, LATER)).toEqual({ state: 'recorded', head: { version: 1, id: 6, hash: newest(db).hash, at: LATER.toISOString() } })
    expect(checkAcceptedHead(db, file)).toMatchObject({ state: 'holds', accepted: { id: 6 } })
  })

  it('refuses an older copy put in place of the database, in §58.3’s words, changing neither the file nor the record', () => {
    const folder = tempDir()
    const database = join(folder, 'aeterna.db')
    const file = recordFile()
    // The folder's database, as this PC left it a week ago: two entries. A copy of it is kept aside.
    let db = openFolderDatabase(database)
    migrate(db, MIGRATIONS)
    write(db, 2)
    db.close()
    const older = join(tempDir(), 'older.db')
    copyFileSync(database, older)
    // Since then this PC has written three more, and accepted the newest at quit.
    db = openFolderDatabase(database)
    write(db, 3)
    expect(recordAcceptedHead(db, file, AT)).toMatchObject({ state: 'recorded', head: { id: 5 } })
    db.close()
    const record = readFileSync(file)
    // Someone puts the older copy in its place.
    copyFileSync(older, database)
    const before = digest(database)
    db = openFolderDatabase(database)
    let refused: unknown = null
    try {
      checkAcceptedHead(db, file)
    } catch (err) {
      refused = err
    }
    db.close()
    expect(refused).toBeInstanceOf(OlderDataError)
    expect(isPlainError(refused)).toBe(true)
    expect((refused as Error).message).toBe(OLDER_DATA_REFUSED)
    expect(OLDER_DATA_REFUSED).toBe('This PC has seen newer data than the folder now holds. Someone may have put an older copy in its place. Nothing has been changed.')
    expect((refused as OlderDataError).accepted).toMatchObject({ id: 5 })
    expect(digest(database)).toBe(before)
    expect(readdirSync(folder)).toEqual(['aeterna.db'])
    expect(readFileSync(file).equals(record)).toBe(true)
  })

  it('refuses a log rewritten so the recorded id has another hash', () => {
    const { db } = createTestDb()
    write(db, 3)
    const file = recordFile()
    recordAcceptedHead(db, file, AT)
    const other = createTestDb().db
    write(other, 1)
    recordChange(other, actorFor('partner'), { action: 'clients.update', entity: 'client', entityId: 9 })
    write(other, 2)
    expect(newestAuditEntry(other)?.id).toBeGreaterThanOrEqual(3)
    expect(holdsAuditEntry(other, readAcceptedHead(file) as { id: number; hash: string })).toBe(false)
    expect(() => checkAcceptedHead(other, file)).toThrow(OLDER_DATA_REFUSED)
  })

  it('refuses a database with no audit log at all, and records nothing from one', () => {
    const { db } = createTestDb()
    write(db, 2)
    const file = recordFile()
    recordAcceptedHead(db, file, AT)
    const record = readFileSync(file, 'utf8')
    const bare = openMemoryDatabase()
    expect(newestAuditEntry(bare)).toBeNull()
    expect(() => checkAcceptedHead(bare, file)).toThrow(OlderDataError)
    expect(recordAcceptedHead(bare, file, LATER)).toMatchObject({ state: 'kept', accepted: { id: 2 } })
    expect(readFileSync(file, 'utf8')).toBe(record)
    bare.close()
  })

  it('never moves the record to a database that doesn’t hold it', () => {
    const { db } = createTestDb()
    write(db, 4)
    const file = recordFile()
    recordAcceptedHead(db, file, AT)
    const record = readFileSync(file, 'utf8')
    const older = createTestDb().db
    write(older, 2)
    expect(recordAcceptedHead(older, file, LATER)).toEqual({ state: 'kept', accepted: JSON.parse(record) })
    expect(readFileSync(file, 'utf8')).toBe(record)
  })

  it('records nothing for an empty log', () => {
    const empty = openMemoryDatabase()
    migrate(empty, MIGRATIONS)
    const file = recordFile()
    expect(newestAuditEntry(empty)).toBeNull()
    expect(recordAcceptedHead(empty, file, AT)).toEqual({ state: 'empty_log' })
    expect(existsSync(file)).toBe(false)
    empty.close()
  })

  it('passes a record it can’t read as unreadable, and replaces it with the newest entry once recorded', () => {
    const { db } = createTestDb()
    write(db, 2)
    const file = recordFile()
    mkdirSync(dirname(file), { recursive: true })
    for (const text of ['{ not json', JSON.stringify({ version: 2, id: 2, hash: newest(db).hash, at: 'x' }), JSON.stringify({ version: 1, id: 0, hash: 'abc', at: 'x' })]) {
      writeFileSync(file, text)
      expect(() => readAcceptedHead(file)).toThrow(/expected form|JSON/)
      expect(checkAcceptedHead(db, file)).toEqual({ state: 'unreadable' })
      expect(readFileSync(file, 'utf8')).toBe(text)
    }
    expect(recordAcceptedHead(db, file, AT)).toMatchObject({ state: 'recorded', head: { id: 2 } })
    expect(checkAcceptedHead(db, file)).toMatchObject({ state: 'holds' })
  })
})
