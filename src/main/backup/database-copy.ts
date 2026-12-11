/**
 * Opening copies of the practice database (a backup's snapshot, a backup
 * being tested or prepared for restoring), and the one safe way to copy the
 * live one: everything written so far goes into the database file (a WAL
 * checkpoint), which is then copied in the same synchronous step, so nothing
 * can be written in between. Never a raw copy of a database whose log still
 * holds changes; never SQLite's backup API, which would write the copy
 * without its encryption.
 *
 * On a Mac the copy is an APFS clone, made by `/bin/cp -c` (clonefile(2))
 * (P9.75c, M-061). That it is near-instant and takes no more space until one
 * of the two files changes is expected, not measured; P9.69 line (66) checks
 * it. Not Node's COPYFILE_FICLONE: libuv 1.52.1 defines FICLONE only under
 * __linux__, so on a Mac that flag copies the whole file. On another file
 * system, or one that can't clone, cp copies the whole file itself with
 * copyfile(2) (cp(1)); if cp fails, the file is copied with copyFileSync as
 * on every other system. Windows copies as before.
 */
import { execFileSync } from 'node:child_process'
import { closeSync, copyFileSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import Database from 'better-sqlite3-multiple-ciphers'
import { applyKey, BUSY_TIMEOUT_MS, type Db } from '../db/connection'
import { MIGRATIONS } from '../db/migrations'

export class DatabaseCopyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DatabaseCopyError'
  }
}

/** The first bytes of an unencrypted SQLite file: an encrypted database never starts with them. */
const SQLITE_PLAIN = Buffer.from('SQLite format 3\0', 'ascii')

export async function isPlainSqlite(path: string): Promise<boolean> {
  const fh = await open(path, 'r')
  try {
    const head = Buffer.alloc(16)
    const { bytesRead } = await fh.read(head, 0, 16, 0)
    return bytesRead === 16 && head.equals(SQLITE_PLAIN)
  } finally {
    await fh.close()
  }
}

/** Opens a database file with the key; throws a DatabaseCopyError when the key doesn't open it. */
export function openCopy(path: string, key: string, options: { readonly?: boolean } = {}): Db {
  const db = new Database(path, { readonly: options.readonly ?? false, fileMustExist: true })
  try {
    applyKey(db, key)
    db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`)
    db.prepare('SELECT count(*) AS n FROM sqlite_master').get()
    return db
  } catch {
    db.close()
    throw new DatabaseCopyError('The database can’t be opened with this key.')
  }
}

/** True when the file opens with the key and passes SQLite's quick check (read-only: nothing is changed). */
export function opensWithKey(path: string, key: string): boolean {
  if (!existsSync(path)) return false
  let db: Db | null = null
  try {
    db = openCopy(path, key, { readonly: true })
    return String(db.pragma('quick_check', { simple: true })) === 'ok'
  } catch {
    return false
  } finally {
    db?.close()
  }
}

const hasTable = (db: Db, table: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)

export function countsIn(db: Db): { clients: number; users: number } {
  const count = (t: string): number => (hasTable(db, t) ? (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n : 0)
  return { clients: count('clients'), users: count('users') }
}

export function migrationsIn(db: Db): string[] {
  if (!hasTable(db, 'schema_migrations')) return []
  return (db.prepare('SELECT id FROM schema_migrations ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id)
}

/** Why this version can't take a database with these schema changes, or null when it can. */
export function schemaProblem(applied: readonly string[], appVersionOfBackup: string | null): string | null {
  if (!applied.includes('0001_core')) return 'This backup isn’t from AETERNA CRM 1.0 or later, so it can’t be restored in this version.'
  const known = new Set(MIGRATIONS.map((m) => m.id))
  if (applied.some((id) => !known.has(id))) {
    return `This backup was made by a newer version of AETERNA CRM${appVersionOfBackup ? ` (${appVersionOfBackup})` : ''}. Install that version or later, then restore it.`
  }
  return null
}

/** What a database copy uses (P9.75c); tests pass stand-ins, the app none. */
export interface CopyTools {
  /** The system this runs on: darwin clones. This one's when left out. */
  platform?: NodeJS.Platform
  /** Runs a program with fixed arguments and waits for it. */
  run?: (file: string, args: string[]) => void
  /** Copies a file whole (Node's copyFileSync). */
  copyFile?: (source: string, target: string) => void
}

const runProgram = (file: string, args: string[]): void => {
  execFileSync(file, args, { stdio: 'ignore', timeout: 300_000 })
}

/** Copies `source` to `target` and returns when it is done: on a Mac as an APFS clone, falling back to the whole copy on any error. */
function copyDatabaseFile(source: string, target: string, tools: CopyTools): void {
  if ((tools.platform ?? process.platform) === 'darwin') {
    try {
      ;(tools.run ?? runProgram)('/bin/cp', ['-c', source, target])
      return
    } catch {
      // Not cloned: copied whole below, as on every other system.
    }
  }
  ;(tools.copyFile ?? copyFileSync)(source, target)
}

/**
 * Copies the live database to `target`: checkpoint, then copy, in one
 * synchronous step. The copy is refused if it isn't encrypted (it would be
 * readable by anyone) or if the log couldn't be emptied first. On a Mac the
 * copy is an APFS clone where it can be (P9.75c).
 */
export function snapshotDatabase(db: Db, dbPath: string, target: string, tools: CopyTools = {}): void {
  const result = db.pragma('wal_checkpoint(TRUNCATE)') as Array<{ busy: number; log: number; checkpointed: number }>
  const wal = `${dbPath}-wal`
  const walLeft = existsSync(wal) ? statSync(wal).size : 0
  if (result[0]?.busy || walLeft > 0) {
    throw new DatabaseCopyError('The database was busy, so no backup was made just now. It will be tried again shortly.')
  }
  copyDatabaseFile(dbPath, target, tools)
  const fd = openSync(target, 'r')
  const head = Buffer.alloc(16)
  try {
    readSync(fd, head, 0, 16, 0)
  } finally {
    closeSync(fd)
  }
  if (head.equals(SQLITE_PLAIN)) {
    throw new DatabaseCopyError('The database file isn’t encrypted, so it wasn’t copied into a backup.')
  }
}

/** True when the key opens the file (read-only, no full check): for the live database, which is already checked at start-up. */
export function keyOpens(path: string, key: string): boolean {
  if (!existsSync(path)) return false
  try {
    openCopy(path, key, { readonly: true }).close()
    return true
  } catch {
    return false
  }
}
