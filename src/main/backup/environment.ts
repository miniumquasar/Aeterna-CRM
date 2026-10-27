/**
 * Where backups come from and go to on this PC, and the key they are made
 * with: the data folder's paths (dataPaths(), set at start-up step 2), the
 * open database's own file, and the database key, read from the key file and
 * checked against that file once per run. Nothing here is available for an
 * in-memory database (tests), which then says why backups can't be made.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dataPaths } from '../app/paths'
import { runtimeInfo } from '../app/runtime'
import type { Db } from '../db/connection'
import { readDatabaseKey } from '../db/key-file'
import { keyFingerprint } from '../security/recovery-sheet'
import { keyOpens } from './database-copy'

export interface BackupEnvironment {
  dataDir: string
  dbPath: string
  docsDir: string
  /** The app's own backup folder, inside the data folder. */
  defaultStore: string
  keyFile: string
  /** A working folder on the database's own drive. */
  workDir: string
  key: string
  fingerprint: string
  appVersion: string
}

export type EnvironmentResult = { ok: true; env: BackupEnvironment } | { ok: false; reason: string }

/** The key checked against each database file, so the key file is read once per run. */
const keys = new Map<string, string>()

/** Forgets the keys read (tests; and after the key file changes). */
export function forgetBackupKeys(): void {
  keys.clear()
}

export function backupEnvironment(db: Db): EnvironmentResult {
  let paths
  try {
    paths = dataPaths()
  } catch {
    return { ok: false, reason: 'The data folder isn’t set up yet, so backups can’t be made.' }
  }
  const dbPath = db.name
  if (!dbPath || dbPath === ':memory:' || !existsSync(dbPath)) {
    return { ok: false, reason: 'Backups need the practice database saved on this PC, and this one isn’t.' }
  }
  const file = resolve(dbPath)
  let key = keys.get(file) ?? null
  if (!key) {
    try {
      key = readDatabaseKey(paths.keyFile)
    } catch {
      key = null
    }
    if (!key || !keyOpens(file, key)) {
      return {
        ok: false,
        reason: 'The database key file can’t be read just now, so backups can’t be made. Restart AETERNA CRM; if it says the key is missing, unlock it with the recovery sheet.'
      }
    }
    keys.set(file, key)
  }
  return {
    ok: true,
    env: {
      dataDir: paths.root,
      dbPath: file,
      docsDir: paths.documents,
      defaultStore: paths.backups,
      keyFile: paths.keyFile,
      workDir: join(paths.root, 'backup-work'),
      key,
      fingerprint: keyFingerprint(key),
      appVersion: runtimeInfo().version
    }
  }
}
