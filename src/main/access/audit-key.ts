/**
 * The audit MAC key (OD-12): 32 random bytes that key the audit hash chain
 * (src/main/access/audit.ts), kept in audit-key.json in the data folder,
 * sealed by the operating system's key store (Electron safeStorage, as the
 * database key; OD-11). It is never in the database file and never in the
 * clear, so someone holding only the database (and its key) can't recompute
 * a keyed entry.
 *
 *   { "version": 1, "wrappedKey": "<base64>", "createdAt": "…", "keyedFromId": 42 }
 *
 * `keyedFromId` is the id of the chain's switch-over entry, written once the
 * chain is keyed. A later start passes it to useAuditKey(), so a chain
 * rewritten without its switch-over reads `unkeyed` and no fresh switch-over
 * is recorded to cover it.
 *
 * Start-up calls startAuditKey() in step 3, after the migrations:
 *   - no file, and a key store: a new key is made and sealed, and the chain
 *     is keyed from now on;
 *   - no key store (Linux `basic_text`): the chain stays as it is;
 *   - a file this account can't unseal, or a damaged one: the chain stays as
 *     it is, the file is left alone (never replaced by a new key), and a
 *     start-up notice says the keyed part can't be checked on this PC;
 *   - a database whose newest entry is older than the recorded switch-over
 *     (a backup restored from before it): the recorded id is cleared and a
 *     fresh switch-over is recorded, with a start-up notice saying so.
 */
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import type { Db } from '../db/connection'
import type { KeyProtector } from '../db/key-file'
import { startKeyedChain, useAuditKey } from './audit'

/** The file's name in the data folder. */
export const AUDIT_KEY_FILE = 'audit-key.json'

interface AuditKeyFileContents {
  version: 1
  /** The 32-byte key, as 64 hex characters, sealed by the key store, in base64. */
  wrappedKey: string
  createdAt: string
  /** The switch-over entry's id, once the chain is keyed. */
  keyedFromId: number | null
}

export interface AuditKeyStartup {
  db: Db
  /** The full path of audit-key.json. */
  file: string
  /** The OS key store; null or unavailable: none. */
  protector: KeyProtector | null
  now: Date
  notice: (level: 'info' | 'warning', message: string) => void
  line: (message: string) => void
}

export type AuditKeyOutcome =
  /** The chain is keyed; `keyedFromId` is its switch-over (null only when it was rewritten without one). */
  | { state: 'keyed'; created: boolean; keyedFromId: number | null }
  /** No key store on this PC: the chain stays unkeyed. */
  | { state: 'no_key_store' }
  /** The file can't be unsealed or read here: the keyed part can't be checked. */
  | { state: 'locked' }

const HEX_KEY = /^[0-9a-f]{64}$/

function keyStore(protector: KeyProtector | null): KeyProtector | null {
  try {
    return protector?.available() ? protector : null
  } catch {
    return null
  }
}

function readContents(file: string): AuditKeyFileContents | null {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<AuditKeyFileContents>
    if (v.version !== 1 || typeof v.wrappedKey !== 'string' || v.wrappedKey === '' || typeof v.createdAt !== 'string') return null
    const keyedFromId = typeof v.keyedFromId === 'number' && Number.isInteger(v.keyedFromId) && v.keyedFromId > 0 ? v.keyedFromId : null
    return { version: 1, wrappedKey: v.wrappedKey, createdAt: v.createdAt, keyedFromId }
  } catch {
    return null
  }
}

/** Writes the file in full under a temporary name, flushed, then renames it into place. */
function writeContents(file: string, contents: AuditKeyFileContents): void {
  const temp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const fd = openSync(temp, 'wx', 0o600)
    try {
      writeSync(fd, `${JSON.stringify(contents, null, 2)}\n`)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}

function unseal(store: KeyProtector, contents: AuditKeyFileContents): Buffer | null {
  try {
    const hex = store.unprotect(Buffer.from(contents.wrappedKey, 'base64'))
    return HEX_KEY.test(hex) ? Buffer.from(hex, 'hex') : null
  } catch {
    return null
  }
}

const LOCKED_NOTICE =
  'The audit log’s key couldn’t be opened on this PC (it was protected by another Windows account or another computer, or its file is damaged). ' +
  'The audit log still works, but its keyed entries can’t be checked here. The key file has not been changed.'

/** Loads (or, on first run, makes) the audit MAC key, gives it to the audit log, and keys the chain. */
export function startAuditKey(deps: AuditKeyStartup): AuditKeyOutcome {
  const store = keyStore(deps.protector)
  useAuditKey(null)
  let contents: AuditKeyFileContents | null
  let key: Buffer | null
  let created = false
  if (existsSync(deps.file)) {
    contents = readContents(deps.file)
    key = store && contents ? unseal(store, contents) : null
    if (!contents || !key) {
      deps.notice('warning', LOCKED_NOTICE)
      deps.line('audit key: present but can’t be unsealed here; chain left as it is')
      return { state: 'locked' }
    }
  } else {
    if (!store) {
      deps.line('audit key: no OS key store on this PC; audit chain stays unkeyed')
      return { state: 'no_key_store' }
    }
    key = randomBytes(32)
    contents = { version: 1, wrappedKey: store.protect(key.toString('hex')).toString('base64'), createdAt: deps.now.toISOString(), keyedFromId: null }
    writeContents(deps.file, contents)
    created = true
    deps.line('audit key: made and sealed by the OS key store')
  }

  let keyedFromId = contents.keyedFromId
  if (keyedFromId !== null) {
    const newest = (deps.db.prepare('SELECT max(id) AS id FROM audit_log').get() as { id: number | null }).id ?? 0
    if (newest < keyedFromId) {
      // Older than the switch-over: a backup restored from before the chain was keyed.
      deps.notice('info', `The audit log in this database is from before it was keyed (entry ${keyedFromId}), as in a restored backup. It is keyed again from now on.`)
      deps.line(`audit key: database older than switch-over ${keyedFromId}; keying it afresh`)
      keyedFromId = null
    }
  }
  useAuditKey(key, keyedFromId)
  const switchOver = startKeyedChain(deps.db, deps.now)
  if (switchOver !== null && switchOver !== contents.keyedFromId) {
    writeContents(deps.file, { ...contents, keyedFromId: switchOver })
    deps.line(`audit key: chain keyed from entry ${switchOver}`)
  }
  return { state: 'keyed', created, keyedFromId: switchOver ?? keyedFromId }
}
