/**
 * Unlocking the practice database with its recovery sheet, at start-up, when
 * the key file is missing, damaged or holds a key that doesn't open the
 * database. The rules are here, apart from Electron, so they are tested:
 *
 *   - the key typed from the sheet must pass its checks (a slip names its
 *     group) and open the database read-only; nothing is written until it does;
 *   - then a damaged or wrong key file is renamed aside (never deleted) and
 *     the key written with writeDatabaseKey(), which never overwrites one;
 *   - the key is never logged.
 *
 * unlockWindow.ts opens the window (the app's own page at #/unlock) and
 * answers its channels with these, before the IPC registry exists.
 */
import { existsSync } from 'node:fs'
import type { UnlockProblem } from '@shared/contracts/backup'
import { isDatabaseKey, writeDatabaseKey } from '../db/key-file'
import { keyFromSheet } from '../security/recovery-sheet'
import { renameWithRetry } from '../system/atomic-write'
import { opensWithKey } from './database-copy'

export class UnlockRefused extends Error {
  readonly group: number | null

  constructor(message: string, group: number | null = null) {
    super(message)
    this.name = 'UnlockRefused'
    this.group = group
  }
}

export interface UnlockFiles {
  database: string
  keyFile: string
}

const stampOf = (d: Date): string => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

/**
 * Checks the typed key against the database and, when it opens it, puts it
 * in the key file. Returns the 64-hex key and its fingerprint.
 */
export function unlockWithSheet(
  files: UnlockFiles,
  typed: unknown,
  problem: UnlockProblem,
  now: Date = new Date(),
  opens: (path: string, key: string) => boolean = opensWithKey
): { key: string; fingerprint: string } {
  if (typeof typed !== 'string' || typed.length > 400) throw new UnlockRefused('Type the key from the recovery sheet: 13 groups of 5 characters.')
  const sheet = keyFromSheet(typed, null)
  if (!sheet.ok) throw new UnlockRefused(sheet.message, sheet.group)
  if (!isDatabaseKey(sheet.key)) throw new UnlockRefused('That key isn’t in the form a recovery sheet gives.')
  if (!opens(files.database, sheet.key)) {
    throw new UnlockRefused(
      `This key (fingerprint ${sheet.fingerprint}) doesn’t open the practice database on this computer. Check the recovery sheet is this practice’s, and the newest one.`
    )
  }
  if (existsSync(files.keyFile)) {
    // A damaged or wrong key file is kept, renamed, never overwritten or deleted.
    const label = problem === 'wrong_key' ? 'wrong-key' : 'damaged'
    let aside = `${files.keyFile}.${label}-${stampOf(now)}`
    for (let i = 2; existsSync(aside); i++) aside = `${files.keyFile}.${label}-${stampOf(now)}-${i}`
    renameWithRetry(files.keyFile, aside)
  }
  writeDatabaseKey(files.keyFile, sheet.key, now)
  return { key: sheet.key, fingerprint: sheet.fingerprint }
}
