/**
 * Field encryption on Node's built-in crypto. Nothing here touches the OS
 * keychain, Windows Hello or any third-party package.
 *
 *   key      derived with HKDF-SHA256 from the database key (the one in
 *            database-key.json, printed on the recovery sheet). One secret
 *            protects both the database file and the fields inside it.
 *   format   "enc:v1:" + base64url(iv) + "." + base64url(tag) + "." + base64url(ciphertext)
 *            AES-256-GCM, a fresh 12-byte IV each time, authenticated against a
 *            context string (for example the settings key), so a value copied
 *            into another field fails to open.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

export const ENCRYPTED_PREFIX = 'enc:v1:'

const b64 = (b: Buffer): string => b.toString('base64url')
const unb64 = (s: string): Buffer => Buffer.from(s, 'base64url')

/** The field key for a database key. Same database key, same field key. */
export function deriveFieldKey(databaseKey: string): Buffer {
  if (!databaseKey) throw new Error('A database key is needed to derive the field key.')
  return Buffer.from(hkdfSync('sha256', Buffer.from(databaseKey, 'utf8'), Buffer.from('aeterna-crm'), Buffer.from('field-encryption-v1'), 32))
}

export class FieldCipher {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error('The field key must be 32 bytes.')
  }

  static fromDatabaseKey(databaseKey: string): FieldCipher {
    return new FieldCipher(deriveFieldKey(databaseKey))
  }

  static isEncrypted(value: string | null | undefined): boolean {
    return typeof value === 'string' && value.startsWith(ENCRYPTED_PREFIX)
  }

  encrypt(plaintext: string, context: string): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(Buffer.from(context, 'utf8'))
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    return `${ENCRYPTED_PREFIX}${b64(iv)}.${b64(cipher.getAuthTag())}.${b64(ct)}`
  }

  /** Throws if the value was changed, belongs to another context, or was made with another key. */
  decrypt(stored: string, context: string): string {
    if (!FieldCipher.isEncrypted(stored)) throw new Error('Not an encrypted value.')
    const parts = stored.slice(ENCRYPTED_PREFIX.length).split('.')
    if (parts.length !== 3) throw new Error('Malformed encrypted value.')
    const [iv, tag, ct] = parts.map(unb64)
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv)
    decipher.setAAD(Buffer.from(context, 'utf8'))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  }
}

let active: FieldCipher | null = null

/** Set once at start-up, after the database is open with its key. */
export function setFieldCipher(cipher: FieldCipher | null): void {
  active = cipher
}

export function fieldCipher(): FieldCipher {
  if (!active) throw new Error('Encryption isn’t available because the database isn’t open with its key.')
  return active
}

export const fieldCipherReady = (): boolean => active !== null
