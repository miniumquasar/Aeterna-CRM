/**
 * The backup domain's test kit: a data folder on disk (as start-up step 2
 * leaves it) with an encrypted practice database (every migration, the
 * seeded partner, manager and member of staff, two made-up clients), its key
 * file, a documents folder, and a stand-in for Electron's dialogs, Explorer,
 * printing and restarting. Nothing here is real client data.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Role } from '@shared/domain/roles'
import { dataPathsFor, ensureDataFolders, setDataPaths, type DataPaths } from '@main/app/paths'
import { setRuntimeInfo } from '@main/app/runtime'
import { forgetBackupKeys } from '@main/backup/environment'
import { setBackupPlatform, type BackupPlatform } from '@main/backup/platform'
import { resetBackupState } from '@main/backup/service'
import { openDatabase, type Db } from '@main/db/connection'
import { writeDatabaseKey } from '@main/db/key-file'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { initFieldCrypto } from '@main/security/field-crypto'
import { TEST_PASSWORD, TEST_PASSWORD_HASH, actorFor } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

export { TEST_PASSWORD }

export const KEY = 'ab'.repeat(32)
export const OTHER_KEY = 'cd'.repeat(32)

const folders: string[] = []
/** Every database the kit (or a test, through track) opened, closed by cleanUp. */
const openDbs: Db[] = []

export function scratch(prefix = 'aeterna-bk-'): string {
  const d = mkdtempSync(join(tmpdir(), prefix))
  folders.push(d)
  return d
}

/** Hands a database a test opened itself to cleanUp, which closes it before removing its folder. */
export function track(db: Db): Db {
  openDbs.push(db)
  return db
}

/**
 * Closes every database the tests opened, removes every folder they made, and
 * forgets the domain's state. Windows will not remove a file that is still
 * open, and can hold one for a moment after it is closed (EBUSY, EPERM), so
 * the databases are closed first and the removal retries. The state is reset
 * even when a removal fails, so it never leaks into the next test.
 */
export function cleanUp(): void {
  for (const db of openDbs.splice(0)) {
    try {
      if (db.open) db.close()
    } catch {
      // A database that won't close is left for the removal below to report.
    }
  }
  try {
    for (const d of folders.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  } finally {
    forgetBackupKeys()
    resetBackupState()
    setBackupPlatform(null)
  }
}

export interface Practice {
  paths: DataPaths
  db: Db
  key: string
  /** Puts a file in the documents folder ('CL0001/letter.pdf'). */
  addDocument(rel: string, content: string | Buffer): string
  /** Closes the database (as quitting does). */
  close(): void
}

/** A data folder with an encrypted database and its key file, as a real installation has. */
export function practice(key = KEY, options: { users?: boolean; setPaths?: boolean } = {}): Practice {
  const paths = dataPathsFor(scratch('aeterna-practice-'))
  ensureDataFolders(paths)
  writeDatabaseKey(paths.keyFile, key)
  const { db } = openDatabase({ file: paths.database, key })
  openDbs.push(db)
  migrate(db, MIGRATIONS)
  initFieldCrypto(key)
  if (options.users !== false) {
    const insert = db.prepare('INSERT INTO users (id, username, name, role, password_hash) VALUES (?, ?, ?, ?, ?)')
    for (const role of ['partner', 'manager', 'staff'] as const) {
      const a = actorFor(role)
      insert.run(a.id, a.username, a.name, a.role, TEST_PASSWORD_HASH)
    }
    db.prepare("INSERT INTO firm (id, name) VALUES (1, 'Alder & Birch LLP')").run()
  }
  db.prepare("INSERT INTO clients (code, name) VALUES ('CL0001', 'Made Up Trading Ltd'), ('CL0002', 'Example Holdings Ltd')").run()
  if (options.setPaths !== false) setDataPaths(paths)
  setRuntimeInfo({ version: '1.0.0-test', dataFolder: paths.root })
  return {
    paths,
    db,
    key,
    addDocument(rel, content) {
      const path = join(paths.documents, ...rel.split('/'))
      mkdirSync(join(path, '..'), { recursive: true })
      writeFileSync(path, content)
      return path
    },
    close() {
      if (db.open) db.close()
    }
  }
}

export interface FakePlatform extends BackupPlatform {
  calls: string[]
  folder: string | null
  backupFile: string | null
  savePath: string | null
  printed: boolean
  pdfs: string[]
  printedPages: string[]
  notices: Array<{ title: string; body: string }>
  relaunches: number
}

export function fakePlatform(): FakePlatform {
  const f: FakePlatform = {
    calls: [],
    folder: null,
    backupFile: null,
    savePath: null,
    printed: true,
    pdfs: [],
    printedPages: [],
    notices: [],
    relaunches: 0,
    async chooseFolder() {
      f.calls.push('chooseFolder')
      return f.folder
    },
    async chooseBackupFile() {
      f.calls.push('chooseBackupFile')
      return f.backupFile
    },
    async chooseSavePath() {
      f.calls.push('chooseSavePath')
      return f.savePath
    },
    async openPath(path) {
      f.calls.push(`openPath:${path}`)
      return ''
    },
    async renderPdf(html) {
      f.pdfs.push(html)
      return Buffer.from(`%PDF-1.7 made-up sheet ${html.length}`)
    },
    async printHtml(html) {
      f.printedPages.push(html)
      return f.printed
    },
    notify(title, body) {
      f.notices.push({ title, body })
    },
    relaunch() {
      f.relaunches++
    }
  }
  setBackupPlatform(f)
  return f
}

export interface Kit {
  p: Practice
  ipc: TestIpc
  platform: FakePlatform
  clock: { now: Date }
  signIn(role: Role): Promise<void>
  /** Confirms the password again (auth.reauth), for protected channels. */
  reauth(): Promise<void>
}

export function kit(key = KEY): Kit {
  const p = practice(key)
  const platform = fakePlatform()
  const clock = { now: new Date('2026-10-20T09:00:00.000Z') }
  const ipc = createTestIpc(p.db, { now: () => clock.now })
  return {
    p,
    ipc,
    platform,
    clock,
    async signIn(role) {
      const a = actorFor(role)
      await ipc.ok('auth.signIn', { username: a.username, password: TEST_PASSWORD })
    },
    async reauth() {
      await ipc.ok('auth.reauth', { password: TEST_PASSWORD })
    }
  }
}
