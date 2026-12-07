/**
 * Sealing sensitive values (NINO, Companies House authentication code, ID
 * document numbers) before they are stored, in `*_enc` columns.
 *
 *   key      HKDF-SHA256 from the database key (so a backup restored with its
 *            key reads them back), salt and info fixed for version 1
 *   cipher   AES-256-GCM, a fresh 12-byte nonce per value
 *   stored   'v1:' + base64(nonce ‖ tag ‖ ciphertext)
 *
 * An optional `context` (e.g. 'clients.nino') is bound in as associated
 * data, so a value copied into another column won't open there.
 *
 * A fingerprint is for a value that must be recognised again but never
 * stored, not even sealed (an HMRC relationship's VRN or NINO, 07 §27.2 row
 * 1212): HMAC-SHA256 under a second key from the same database key (other
 * HKDF info), over the context and the value, as 64 lower-case hex digits.
 * It is keyed, so a short identifier (a 9-digit VRN) cannot be found by
 * trying every value without the database key.
 *
 * `clearFieldCrypto()` forgets the keys loaded by `initFieldCrypto` while the
 * database is closed (07 §53.6, step 6): their bytes are overwritten, and
 * sealing refuses as before start-up until `initFieldCrypto` loads them again.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'
import { isDatabaseKey } from '../db/key-file'

const VERSION = 'v1'
const PREFIX = `${VERSION}:`
const SALT = Buffer.from('aeterna-crm/field-crypto', 'utf8')
const INFO = Buffer.from('v1 aes-256-gcm', 'utf8')
const FINGERPRINT_INFO = Buffer.from('v1 hmac-sha256 fingerprint', 'utf8')
const NONCE_BYTES = 12
const TAG_BYTES = 16
const NOT_READY = 'Sealing isn’t ready: the database key hasn’t been loaded.'

export interface FieldCrypto {
  encrypt(plain: string, context?: string): string
  decrypt(stored: string, context?: string): string
  /** A keyed HMAC of `value` for `context`, 64 lower-case hex digits; the same value and context give the same result under the same database key. */
  fingerprint(value: string, context: string): string
}

export class FieldCryptoError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FieldCryptoError'
  }
}

export function isEncryptedValue(value: unknown): value is string {
  return typeof value === 'string' && /^v\d+:/.test(value)
}

export function createFieldCrypto(databaseKeyHex: string): FieldCrypto {
  return makeFieldCrypto(databaseKeyHex).crypto
}

/** A field crypto and the means to wipe its keys; once wiped, it refuses like `fieldCrypto()` before start-up. */
function makeFieldCrypto(databaseKeyHex: string): { crypto: FieldCrypto; wipe(): void } {
  if (!isDatabaseKey(databaseKeyHex)) throw new FieldCryptoError('The field key can only be made from a 64-character database key.')
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(databaseKeyHex, 'hex'), SALT, INFO, 32))
  const macKey = Buffer.from(hkdfSync('sha256', Buffer.from(databaseKeyHex, 'hex'), SALT, FINGERPRINT_INFO, 32))
  let wiped = false
  // Someone still holding this object after the keys are forgotten is refused, never served by a zeroed key.
  const ready = (): void => {
    if (wiped) throw new FieldCryptoError(NOT_READY)
  }

  const crypto: FieldCrypto = {
    encrypt(plain, context) {
      ready()
      if (typeof plain !== 'string') throw new FieldCryptoError('Only text can be sealed.')
      const nonce = randomBytes(NONCE_BYTES)
      const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES })
      if (context) cipher.setAAD(Buffer.from(context, 'utf8'))
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return PREFIX + Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64')
    },
    decrypt(stored, context) {
      ready()
      if (typeof stored !== 'string' || !stored.startsWith(PREFIX)) {
        throw new FieldCryptoError('A stored value isn’t in a sealed form this version can read.')
      }
      const raw = Buffer.from(stored.slice(PREFIX.length), 'base64')
      if (raw.length < NONCE_BYTES + TAG_BYTES) throw new FieldCryptoError('A stored value is too short to be a sealed value.')
      // The tag's length is fixed here, so a shorter one is refused rather than checked only as far as it goes.
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, NONCE_BYTES), { authTagLength: TAG_BYTES })
      decipher.setAuthTag(raw.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES))
      if (context) decipher.setAAD(Buffer.from(context, 'utf8'))
      try {
        return Buffer.concat([decipher.update(raw.subarray(NONCE_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8')
      } catch {
        throw new FieldCryptoError('A stored value couldn’t be opened with this database’s key. It may have been copied from another database or changed outside the app.')
      }
    },
    fingerprint(value, context) {
      ready()
      if (typeof value !== 'string' || value === '') throw new FieldCryptoError('Only non-empty text can be fingerprinted.')
      if (!context) throw new FieldCryptoError('A fingerprint needs a context.')
      return createHmac('sha256', macKey).update(context, 'utf8').update('\0', 'utf8').update(value, 'utf8').digest('hex')
    }
  }

  return {
    crypto,
    wipe() {
      wiped = true
      key.fill(0)
      macKey.fill(0)
    }
  }
}

let active: { crypto: FieldCrypto; wipe(): void } | null = null

/** Start-up (step 3) and test helpers call this with the database key. */
export function initFieldCrypto(databaseKeyHex: string): void {
  active = makeFieldCrypto(databaseKeyHex)
}

/**
 * Forgets the field keys (07 §53.6, step 6, P9.26): `fieldCrypto()` and the
 * helpers below refuse with "Sealing isn’t ready" until `initFieldCrypto` is
 * called again, and the same database key then opens what was sealed before.
 * Safe to call when nothing is loaded. Nothing calls it yet; the closing
 * controller's forgetting step will, once it is wired (P9.31).
 */
export function clearFieldCrypto(): void {
  const held = active
  active = null
  held?.wipe()
}

export function fieldCrypto(): FieldCrypto {
  if (!active) throw new FieldCryptoError(NOT_READY)
  return active.crypto
}

/** Seals a value for an `*_enc` column; empty input stays null. */
export function encryptField(plain: string | null | undefined, context?: string): string | null {
  if (plain === null || plain === undefined || plain === '') return null
  return fieldCrypto().encrypt(plain, context)
}

/** Opens a value from an `*_enc` column; null stays null. */
export function decryptField(stored: string | null | undefined, context?: string): string | null {
  if (stored === null || stored === undefined || stored === '') return null
  return fieldCrypto().decrypt(stored, context)
}

/** A keyed fingerprint of a value that is never stored (fieldCrypto().fingerprint). */
export function fingerprintField(value: string, context: string): string {
  return fieldCrypto().fingerprint(value, context)
}
