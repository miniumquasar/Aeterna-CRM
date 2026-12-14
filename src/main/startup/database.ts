/**
 * Start-up step 3's first half: the database key and the open database, with
 * the backup domain's hooks (src/main/backup/startup.ts) in their places —
 *
 *   1. applyPendingRestore: a restore staged by the last run is swapped in;
 *   2. the key file is read (or made, for a new installation);
 *   3. the database is opened (probe, integrity check, set-aside rules),
 *      with WAL on a local folder and a DELETE journal on a network root;
 *
 * and, when the key file is missing or damaged or its key doesn't open the
 * database, recoverDatabaseKey may supply the key from the recovery sheet.
 * Without it, start-up stops with the original explanation. Nothing here
 * ever replaces a key or changes a database it can't open.
 *
 * The key file is wrapped by the OS key store (OD-11): a plain file from an
 * earlier build is rewritten wrapped once its key has opened the database,
 * and a wrapped file this account can't unwrap (another account or PC) goes
 * to the recovery sheet like a damaged one.
 */
import type { Logger } from '../app/logger'
import type { DataPaths } from '../app/paths'
import type { BackupStartup, KeyRecovery } from '../backup/startup'
import { DatabaseOpenError, openDatabase, type OpenedDatabase } from '../db/connection'
import { KeyFileError, isDatabaseKey, loadOrCreateDatabaseKey, useKeyProtector, wrapPlainKeyFile, type KeyProtector } from '../db/key-file'
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { snapshotDatabase } from '../backup/database-copy'
import { pendingMigrations, type Migration } from '../db/migrate'
import type { Db } from '../db/connection'
import { PlainError } from '../app/plain-error'

export interface DatabaseStartupDeps {
  applyPendingRestore: (ctx: BackupStartup) => void | Promise<void>
  recoverDatabaseKey: (ctx: KeyRecovery) => Promise<string | null>
  window: KeyRecovery['window']
  /** The OS key store the key file is wrapped with; without one the file stays plain. */
  keyProtector?: KeyProtector
  log: Logger
  now: () => Date
  /** A line for the start-up log. */
  line: (message: string) => void
}

export interface StartedDatabase extends OpenedDatabase {
  key: string
  /** How the key was had. */
  keySource: 'created' | 'key_file' | 'recovery_sheet'
}

export async function openPracticeDatabase(paths: DataPaths, deps: DatabaseStartupDeps): Promise<StartedDatabase> {
  const base: BackupStartup = { paths, log: deps.log.child('backup'), now: deps.now() }
  // Before anything reads or writes a key file: a staged restore and the unlock window do both.
  useKeyProtector(deps.keyProtector ?? null)
  await deps.applyPendingRestore(base)

  const recover = async (problem: KeyRecovery['problem'], err: Error): Promise<string> => {
    deps.line(`database key problem (${problem}): offering the recovery sheet`)
    const key = await deps.recoverDatabaseKey({ ...base, problem, message: err.message, window: deps.window })
    if (key === null) throw err
    if (!isDatabaseKey(key)) throw new KeyFileError('unreadable', 'The key from the recovery sheet isn’t in the expected form (64 hexadecimal characters).', { cause: err })
    deps.line('database key supplied from the recovery sheet')
    return key
  }

  let key: string
  let keySource: StartedDatabase['keySource']
  try {
    const loaded = loadOrCreateDatabaseKey({ keyFile: paths.keyFile, databaseFile: paths.database })
    key = loaded.key
    keySource = loaded.created ? 'created' : 'key_file'
    deps.line(loaded.created ? 'database key created for this installation' : 'database key read')
  } catch (err) {
    if (!(err instanceof KeyFileError) || err.reason === 'exists') throw err
    key = await recover(err.reason === 'missing' ? 'missing_key' : 'unreadable_key', err)
    keySource = 'recovery_sheet'
  }

  // A network root has no WAL (07 §15.3 item 2): DELETE journal, synchronous FULL.
  const journal = paths.kind === 'network' ? 'delete' : 'wal'
  deps.line(`database journal: ${journal === 'wal' ? 'WAL (local folder)' : 'DELETE (network folder)'}`)
  const open = (k: string): OpenedDatabase => openDatabase({ file: paths.database, key: k, log: deps.log.child('database'), now: deps.now, journal })
  try {
    const opened = open(key)
    if (keySource === 'key_file') wrapKeyFile(paths.keyFile, deps)
    return { ...opened, key, keySource }
  } catch (err) {
    if (!(err instanceof DatabaseOpenError) || err.reason !== 'wrong_key' || keySource === 'recovery_sheet') throw err
    const recovered = await recover('wrong_key', err)
    return { ...open(recovered), key: recovered, keySource: 'recovery_sheet' }
  }
}

/** A plain key file is rewritten wrapped; if that fails the plain file is still there, and start-up carries on. */
function wrapKeyFile(keyFile: string, deps: Pick<DatabaseStartupDeps, 'line' | 'log'>): void {
  try {
    if (wrapPlainKeyFile(keyFile)) deps.line('database key file rewritten, protected by this account’s key store')
  } catch (err) {
    deps.log.warn(`The database key file couldn’t be protected with the key store and was left as it was: ${(err as Error).message}`)
  }
}

/** How many pre-upgrade copies are kept in the data folder (04_TRD §7): the newest three. */
export const PRE_UPGRADE_COPIES_KEPT = 3

const PRE_UPGRADE = /^aeterna-pre-upgrade-\d{8}-\d{6}\.db$/

/** The copy's file name: `aeterna-pre-upgrade-YYYYMMDD-HHMMSS.db` (UTC). */
export function preUpgradeCopyName(now: Date): string {
  const t = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  return `aeterna-pre-upgrade-${t}.db`
}

export class PreUpgradeCopyError extends PlainError {}

/**
 * Before pending migrations run, the database is copied into the data
 * folder (R-03), so an upgrade that goes wrong leaves the old database
 * behind. With nothing pending, no copy is made and null is returned. If the
 * copy can't be made, start-up stops here and no migration runs. Only the
 * newest PRE_UPGRADE_COPIES_KEPT copies are kept.
 */
export function copyBeforeMigrations(
  db: Db,
  paths: Pick<DataPaths, 'root' | 'database'>,
  migrations: readonly Migration[],
  deps: { now: () => Date; line: (message: string) => void; snapshot?: typeof snapshotDatabase }
): string | null {
  const pending = pendingMigrations(db, migrations)
  if (!pending.length) return null
  const name = preUpgradeCopyName(deps.now())
  const target = join(paths.root, name)
  try {
    ;(deps.snapshot ?? snapshotDatabase)(db, paths.database, target)
  } catch (err) {
    rmSync(target, { force: true })
    throw new PreUpgradeCopyError(
      `The database couldn’t be copied before it was brought up to date (${(err as Error).message}), so nothing was changed. Close any other copy of the app and start it again.`,
      { cause: err }
    )
  }
  deps.line(`pre-upgrade copy made before ${pending.length} migration(s): ${name}`)
  const old = readdirSync(paths.root).filter((f) => PRE_UPGRADE.test(f)).sort().reverse().slice(PRE_UPGRADE_COPIES_KEPT)
  for (const f of old) rmSync(join(paths.root, f), { force: true })
  return target
}
