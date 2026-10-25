/**
 * The one bridge to the old keychain-based scheme, used only to convert data
 * from earlier builds. It reads; it never creates a key, writes to the
 * keychain or keeps anything. Once the conversion has run, nothing calls it.
 *
 * The old scheme (pre-v5): a 32-byte master key, hex encoded, encrypted with
 * Electron safeStorage and kept in electron-store as `sovereign_master_key`;
 * the database key AES-256-GCM wrapped under it as `sovereign_db_wrapped_key`
 * (iv 12 bytes ‖ tag 16 bytes ‖ ciphertext, base64). Settings secrets were
 * safeStorage-encrypted base64 — or plain base64 when safeStorage was off.
 */
import { createDecipheriv } from 'node:crypto'

export interface LegacyKeychain {
  available(): boolean
  decryptString(encrypted: Buffer): string
}

export interface LegacyStore {
  get(key: string): unknown
}

export interface LegacySources {
  keychain: LegacyKeychain
  store: LegacyStore
}

function masterKey(src: LegacySources): Buffer | null {
  const wrapped = src.store.get('sovereign_master_key')
  if (typeof wrapped !== 'string' || !wrapped || !src.keychain.available()) return null
  try {
    const hex = src.keychain.decryptString(Buffer.from(wrapped, 'base64'))
    const key = Buffer.from(hex, 'hex')
    return key.length === 32 ? key : null
  } catch {
    return null
  }
}

/** The pre-v5 database key, if this installation has one and it can still be read. */
export function readLegacyDatabaseKey(src: LegacySources): string | undefined {
  const wrapped = src.store.get('sovereign_db_wrapped_key')
  if (typeof wrapped !== 'string' || !wrapped) return undefined
  const master = masterKey(src)
  if (!master) return undefined
  try {
    const buf = Buffer.from(wrapped, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', master, buf.subarray(0, 12))
    decipher.setAuthTag(buf.subarray(12, 28))
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('hex')
  } catch {
    return undefined
  }
}

const PRINTABLE = /^[\x20-\x7E]+$/

/** An old settings secret, as written by the previous settings code. */
export function readLegacySetting(stored: string, src: LegacySources): { value: string | null; how: 'keychain' | 'base64' | 'unreadable' } {
  if (src.keychain.available()) {
    try {
      const v = src.keychain.decryptString(Buffer.from(stored, 'base64'))
      if (v && PRINTABLE.test(v)) return { value: v, how: 'keychain' }
    } catch {
      /* fall through: it may have been stored as plain base64 */
    }
  }
  try {
    const v = Buffer.from(stored, 'base64').toString('utf8')
    if (v && PRINTABLE.test(v) && Buffer.from(v, 'utf8').toString('base64') === stored.replace(/\s+/g, '')) return { value: v, how: 'base64' }
  } catch {
    /* unreadable */
  }
  return { value: null, how: 'unreadable' }
}
