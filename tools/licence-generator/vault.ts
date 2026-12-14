/**
 * The vendor's signing key, kept in a file encrypted with a passphrase:
 * scrypt (N = 2^17, r = 8, p = 1) derives the key, AES-256-GCM seals the
 * private key, and the file's header (key id, public key, when it was made
 * and the scrypt settings) is bound into the seal, so editing any of it is
 * caught. Node's own crypto only.
 */
import { createCipheriv, createDecipheriv, createPrivateKey, generateKeyPairSync, randomBytes, scryptSync, type KeyObject } from 'node:crypto'
import { rawPublicKey, toBase64Url } from '../../src/main/licence/ed25519'

export const MIN_PASSPHRASE_LENGTH = 12
/** The GCM tag's length in bytes: the only length a key file is opened with. */
const TAG_BYTES = 16

export interface VaultFile {
  format: 'aeterna-licence-signing-key'
  version: 1
  keyId: number
  /** base64url raw Ed25519 public key: what public-keys.ts trusts. */
  publicKey: string
  createdAt: string
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string }
  cipher: { name: 'aes-256-gcm'; iv: string; tag: string }
  /** The PKCS#8 private key, encrypted (base64). */
  data: string
}

const DEFAULT_COST = { N: 2 ** 17, r: 8, p: 1 }

function derive(passphrase: string, kdf: VaultFile['kdf']): Buffer {
  return scryptSync(passphrase.normalize('NFC'), Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * 1024 * 1024 })
}

function header(v: Pick<VaultFile, 'format' | 'version' | 'keyId' | 'publicKey' | 'createdAt' | 'kdf'>): Buffer {
  return Buffer.from(JSON.stringify([v.format, v.version, v.keyId, v.publicKey, v.createdAt, v.kdf.name, v.kdf.N, v.kdf.r, v.kdf.p, v.kdf.salt]))
}

/** A new signing key, sealed with the passphrase. `cost` is for tests only. */
export function createVault(keyId: number, passphrase: string, cost: { N: number; r: number; p: number } = DEFAULT_COST, now: Date = new Date()): VaultFile {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) throw new Error(`The passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters`)
  const { privateKey } = generateKeyPairSync('ed25519')
  const kdf = { name: 'scrypt' as const, ...cost, salt: randomBytes(16).toString('base64') }
  const base = { format: 'aeterna-licence-signing-key' as const, version: 1 as const, keyId, publicKey: toBase64Url(rawPublicKey(privateKey)), createdAt: now.toISOString(), kdf }
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', derive(passphrase, kdf), iv, { authTagLength: TAG_BYTES })
  cipher.setAAD(header(base))
  const data = Buffer.concat([cipher.update(privateKey.export({ format: 'der', type: 'pkcs8' })), cipher.final()])
  return { ...base, cipher: { name: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') }, data: data.toString('base64') }
}

/** The private key, or an error when the passphrase is wrong or the file was altered. */
export function openVault(vault: VaultFile, passphrase: string): KeyObject {
  let der: Buffer
  try {
    // The tag comes from the file, so its length is checked and fixed: Node would otherwise take a shorter one and check only that much.
    const tag = Buffer.from(vault.cipher.tag, 'base64')
    if (tag.length !== TAG_BYTES) throw new Error('The tag is not 16 bytes')
    const decipher = createDecipheriv('aes-256-gcm', derive(passphrase, vault.kdf), Buffer.from(vault.cipher.iv, 'base64'), { authTagLength: TAG_BYTES })
    decipher.setAAD(header(vault))
    decipher.setAuthTag(tag)
    der = Buffer.concat([decipher.update(Buffer.from(vault.data, 'base64')), decipher.final()])
  } catch {
    throw new Error('Wrong passphrase, or the key file has been altered')
  }
  const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  if (toBase64Url(rawPublicKey(key)) !== vault.publicKey) throw new Error('The key file has been altered: its public key doesn’t match its private key')
  return key
}
