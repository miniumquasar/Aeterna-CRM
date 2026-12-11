/**
 * The database key: 32 random bytes, as 64 hex characters, in
 * database-key.json beside the database. It is created once, on the first
 * run, and its key is never replaced: a database that exists without its key
 * file is never given a new one.
 *
 * The file holds the key wrapped by the operating system's key store (OD-11;
 * Electron safeStorage in the app: DPAPI on Windows), so a copy of the data
 * folder alone doesn't open the database:
 *
 *   { "version": 2, "wrappedKey": "<base64>", "createdAt": "2026-10-20T15:36:18.992Z" }
 *
 * Earlier builds wrote the key in the clear, and so did a PC without a key
 * store until OD-141:
 *
 *   { "version": 1, "key": "<64 hex>", "createdAt": "2026-10-20T15:36:18.992Z" }
 *
 * A plain file is still read, and wrapPlainKeyFile() rewrites it wrapped (the
 * one time a key file is written over, with the same key). A wrapped file
 * opens only for the account and PC that wrapped it; anywhere else the key
 * comes from the recovery sheet.
 *
 * On Windows and a Mac a key is never written in the clear (OD-141): with no
 * key store, or one that won't seal, writing a key throws a
 * KeyNotProtectedError and nothing is written. Only Linux, which no buyer
 * runs (its `basic_text` store protects nothing), and a key store that names
 * no platform (the tests' fakes, or none) still write a plain file. A key
 * carried in another file, a staged restore's request, is sealed the same
 * way (sealDatabaseKey(), P1.20d).
 */
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import { PlainError } from '../app/plain-error'

export interface PlainKeyFileContents {
  version: 1
  key: string
  createdAt: string
}

export interface WrappedKeyFileContents {
  version: 2
  /** The key as the OS key store sealed it, in base64. */
  wrappedKey: string
  createdAt: string
}

export type KeyFileContents = PlainKeyFileContents | WrappedKeyFileContents

/**
 * The operating system's key store, injected: Electron safeStorage in the
 * app, a fake in tests. `unprotect` throws when the bytes were sealed by
 * another account or PC.
 */
export interface KeyProtector {
  /**
   * The platform whose key store this is (OD-141). On `win32` and `darwin` a
   * key is never written unprotected; absent, or any other platform, a key
   * file is written plain where there is no key store.
   */
  platform?: NodeJS.Platform
  available(): boolean
  protect(plain: string): Buffer
  unprotect(sealed: Buffer): string
}

let protector: KeyProtector | null = null

/** Sets the key store every key file is read and written through from now on (null: none, files stay plain). */
export function useKeyProtector(next: KeyProtector | null): void {
  protector = next
}

function keyStore(): KeyProtector | null {
  try {
    return protector?.available() ? protector : null
  } catch {
    return null
  }
}

/** The platforms whose key store must seal every key written (OD-141): the two the app ships for. */
export type ProtectedPlatform = 'win32' | 'darwin'

const NOT_PROTECTED: Record<ProtectedPlatform, string> = {
  darwin:
    'The database key couldn’t be protected by the Mac’s Keychain, so it hasn’t been written: AETERNA CRM never keeps the key unprotected. ' +
    'Quit AETERNA CRM, open it again, and choose Allow when the Mac asks whether AETERNA CRM may use the Keychain.',
  win32:
    'The database key couldn’t be protected by Windows (its data protection for this account isn’t available just now), so it hasn’t been written: ' +
    'AETERNA CRM never keeps the key unprotected. Sign out of Windows and in again, or restart the PC, then open AETERNA CRM again.'
}

/**
 * A key that would have been written in the clear on Windows or a Mac
 * (OD-141): nothing was written. A PlainError, not a KeyFileError, so
 * start-up shows it as it stands and never offers the recovery sheet for it.
 */
export class KeyNotProtectedError extends PlainError {
  readonly platform: ProtectedPlatform

  constructor(platform: ProtectedPlatform, options?: { cause?: unknown }) {
    super(NOT_PROTECTED[platform], options)
    this.name = 'KeyNotProtectedError'
    this.platform = platform
  }
}

/** The platform whose key store must seal every key written, or null where a plain file is still allowed. */
function protectedPlatform(): ProtectedPlatform | null {
  const platform = protector?.platform
  return platform === 'win32' || platform === 'darwin' ? platform : null
}

/**
 * Why a key couldn't be written protected just now, or null: for a caller
 * that must check before it changes anything (the recovery sheet's unlock, a
 * restore that changes the key). Writes nothing. A key store that is there
 * can still refuse to seal (a Keychain question answered Deny): the write
 * itself then throws the same error.
 */
export function keyProtectionProblem(): KeyNotProtectedError | null {
  const platform = protectedPlatform()
  return platform && !keyStore() ? new KeyNotProtectedError(platform) : null
}

/**
 * Why the key couldn't be had:
 *   missing      the database is there but its key file isn't
 *   unreadable   the key file is there but damaged
 *   locked       the key file is wrapped and this account's key store can't unwrap it
 *   exists       a key file is already there, so a new one wasn't written
 */
export type KeyFileProblem = 'missing' | 'unreadable' | 'locked' | 'exists'

export class KeyFileError extends PlainError {
  readonly reason: KeyFileProblem

  constructor(reason: KeyFileProblem, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'KeyFileError'
    this.reason = reason
  }
}

const HEX_KEY = /^[0-9a-f]{64}$/

export function isDatabaseKey(value: unknown): value is string {
  return typeof value === 'string' && HEX_KEY.test(value)
}

/** The key in the file, or null when there is no file. Throws a KeyFileError for a file that can't be used. */
export function readDatabaseKey(path: string): string | null {
  if (!existsSync(path)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (cause) {
    throw new KeyFileError(
      'unreadable',
      `The database key file (${path}) can’t be read. It has not been changed. ` +
        'Put back a good copy from a copy of the data folder, or unlock the database with its recovery sheet.',
      { cause }
    )
  }
  const wrapped = (parsed as Partial<WrappedKeyFileContents> | null)?.wrappedKey
  if (typeof wrapped === 'string' && wrapped.length > 0) return unwrap(path, wrapped)
  const key = (parsed as Partial<PlainKeyFileContents> | null)?.key
  if (!isDatabaseKey(key)) {
    throw new KeyFileError(
      'unreadable',
      `The database key file (${path}) doesn’t hold a key in the expected form. It has not been changed. ` +
        'Put back a good copy from a copy of the data folder, or unlock the database with its recovery sheet.'
    )
  }
  return key
}

function unwrap(path: string, wrapped: string): string {
  const locked = (cause?: unknown): KeyFileError =>
    new KeyFileError(
      'locked',
      `The database key file (${path}) was protected by another Windows account or another computer, so it can’t be opened here. It has not been changed. ` +
        'Unlock the database with its recovery sheet.',
      { cause }
    )
  const store = keyStore()
  if (!store) throw locked()
  let key: string
  try {
    key = store.unprotect(Buffer.from(wrapped, 'base64'))
  } catch (cause) {
    throw locked(cause)
  }
  if (!isDatabaseKey(key)) throw locked()
  return key
}

/**
 * `key` sealed by the key store, in base64: for the key file, and for a file
 * that has to carry a key beside it, a staged restore's request (P1.20d).
 * Null where a plain key is still allowed (no key store, on a platform that
 * isn't Windows or a Mac). On Windows and a Mac, with no key store or one
 * that won't seal, it throws a KeyNotProtectedError (OD-141).
 */
export function sealDatabaseKey(key: string): string | null {
  const problem = keyProtectionProblem()
  if (problem) throw problem
  const store = keyStore()
  if (!store) return null
  try {
    return store.protect(key).toString('base64')
  } catch (cause) {
    const platform = protectedPlatform()
    throw platform ? new KeyNotProtectedError(platform, { cause }) : cause
  }
}

/** The key sealDatabaseKey() sealed, or null when this account's key store can't open it just now. */
export function unsealDatabaseKey(sealed: string): string | null {
  const store = keyStore()
  if (!store) return null
  try {
    const key = store.unprotect(Buffer.from(sealed, 'base64'))
    return isDatabaseKey(key) ? key : null
  } catch {
    return null
  }
}

/**
 * The file's text for `key`: wrapped when there is a key store. Without one,
 * plain only where that is still allowed; on Windows and a Mac it throws a
 * KeyNotProtectedError, as it does when the key store refuses to seal.
 */
function contentsFor(key: string, createdAt: string): string {
  const wrappedKey = sealDatabaseKey(key)
  const contents: KeyFileContents = wrappedKey === null ? { version: 1, key, createdAt } : { version: 2, wrappedKey, createdAt }
  return `${JSON.stringify(contents, null, 2)}\n`
}

function writeFlushed(file: string, text: string): void {
  const fd = openSync(file, 'wx', 0o600)
  try {
    writeSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function tempBeside(path: string): string {
  return `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
}

/**
 * Rewrites a plain key file wrapped by the key store, keeping its key and its
 * date. The wrapped file is written in full under a temporary name, flushed,
 * read back and unwrapped, and only then renamed over the plain one, so a
 * crash leaves either the plain file or a complete wrapped one. Returns true
 * when it rewrote the file; false when there is no key store, no file, or the
 * file is already wrapped. Throws a KeyFileError for a file that can't be read.
 */
export function wrapPlainKeyFile(path: string): boolean {
  const store = keyStore()
  if (!store || !existsSync(path)) return false
  const key = readDatabaseKey(path)
  if (!key) return false
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { wrappedKey?: unknown; createdAt?: unknown }
  if (parsed.wrappedKey) return false
  const createdAt = typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString()
  const temp = tempBeside(path)
  try {
    writeFlushed(temp, contentsFor(key, createdAt))
    if (readDatabaseKey(temp) !== key) throw new KeyFileError('unreadable', 'The protected key didn’t read back as it was written, so the key file was left as it was.')
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
  return true
}

/**
 * Writes a new key file and returns its key. Refuses if a key file already
 * exists, and on Windows and a Mac if the key can't be protected
 * (KeyNotProtectedError, nothing written). The file is written in full
 * under a temporary name, flushed to disk, then linked into place, so a
 * crash leaves either no key file or a complete one, and an existing file
 * is never overwritten.
 */
export function createDatabaseKey(path: string, now: Date = new Date()): string {
  return writeDatabaseKey(path, randomBytes(32).toString('hex'), now)
}

/**
 * Writes a key file holding `key` (for example one typed from the recovery
 * sheet), with the same care: never over an existing key file. To replace
 * a wrong or damaged key file, set it aside (rename it) first.
 */
export function writeDatabaseKey(path: string, key: string, now: Date = new Date()): string {
  if (!isDatabaseKey(key)) throw new KeyFileError('unreadable', 'A database key must be 64 hexadecimal characters.')
  if (existsSync(path)) {
    throw new KeyFileError('exists', `A database key file already exists at ${path}; it has not been replaced.`)
  }
  const temp = tempBeside(path)
  writeFlushed(temp, contentsFor(key, now.toISOString()))
  try {
    try {
      linkSync(temp, path) // fails if the target exists: never overwrites
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'EEXIST') throw new KeyFileError('exists', `A database key file appeared at ${path} while this one was being made; it has not been replaced.`)
      // File systems without hard links (FAT, some network drives): rename, after checking again.
      if (existsSync(path)) throw new KeyFileError('exists', `A database key file already exists at ${path}; it has not been replaced.`)
      renameSync(temp, path)
    }
  } finally {
    rmSync(temp, { force: true })
  }
  return key
}

function nonEmpty(file: string): boolean {
  try {
    return statSync(file).size > 0
  } catch {
    return false
  }
}

export interface LoadedKey {
  key: string
  /** True when this run made the key (a new installation). */
  created: boolean
}

/**
 * The key for `databaseFile`: read from `keyFile`, or created when neither the
 * key file nor the database (nor its -wal file) exists yet. A database without
 * its key file stops start-up with an explanation; nothing is changed.
 */
export function loadOrCreateDatabaseKey(paths: { keyFile: string; databaseFile: string }): LoadedKey {
  const existing = readDatabaseKey(paths.keyFile)
  if (existing) return { key: existing, created: false }
  // The database, or only its write-ahead log: either holds the practice's data, which a new key would lock away.
  if (nonEmpty(paths.databaseFile) || nonEmpty(`${paths.databaseFile}-wal`)) {
    throw new KeyFileError(
      'missing',
      `The database key file is missing from ${dirname(paths.keyFile)}. The practice database is still there and has not been changed. ` +
        'Put database-key.json back from a copy of the data folder, or unlock the database with its recovery sheet.'
    )
  }
  return { key: createDatabaseKey(paths.keyFile), created: true }
}
