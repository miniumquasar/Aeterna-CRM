/**
 * The vendor's signing key, kept encrypted on disk (signing-key-<id>.json in
 * LICENCE_HOME). The Ed25519 private key is sealed with AES-256-GCM under a
 * key derived from the passphrase with scrypt; the file's header (format, key
 * id, public key, scrypt settings) is authenticated with it, so an edited
 * header is refused just as a wrong passphrase is.
 */
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, scryptSync, type KeyObject } from 'node:crypto'
import { rawPublicKey, toBase64Url } from '../../src/main/licence/ed25519'

export interface VaultFile {
  format: 'aeterna-licence-signing-key'
  version: 1
  keyId: number
  createdAt: string
  /** The public key, raw 32 bytes in base64url: what goes into the app's trusted keys. */
  publicKey: string
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string }
  cipher: { name: 'aes-256-gcm'; iv: string; tag: string; data: string }
}

const KDF = { N: 2 ** 17, r: 8, p: 1 }
const MAXMEM = 512 * 1024 * 1024

function deriveKey(passphrase: string, kdf: VaultFile['kdf']): Buffer {
  return scryptSync(passphrase.normalize('NFKC'), Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: MAXMEM })
}

/** Everything the cipher authenticates besides the sealed key itself. */
const header = (v: Pick<VaultFile, 'format' | 'version' | 'keyId' | 'createdAt' | 'publicKey' | 'kdf'>): Buffer =>
  Buffer.from(JSON.stringify([v.format, v.version, v.keyId, v.createdAt, v.publicKey, v.kdf.name, v.kdf.N, v.kdf.r, v.kdf.p, v.kdf.salt]), 'utf8')

export function createVault(keyId: number, passphrase: string): VaultFile {
  if (!Number.isInteger(keyId) || keyId < 0 || keyId > 15) throw new Error('A signing key id is a whole number from 0 to 15')
  if (passphrase.length < 12) throw new Error('Choose a passphrase of at least 12 characters')
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const kdf = { name: 'scrypt' as const, ...KDF, salt: randomBytes(16).toString('base64') }
  const base = {
    format: 'aeterna-licence-signing-key' as const,
    version: 1 as const,
    keyId,
    createdAt: new Date().toISOString(),
    publicKey: toBase64Url(rawPublicKey(publicKey)),
    kdf
  }
  const key = deriveKey(passphrase, kdf)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(header(base))
  const data = Buffer.concat([cipher.update(privateKey.export({ format: 'der', type: 'pkcs8' })), cipher.final()])
  key.fill(0)
  return { ...base, cipher: { name: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') } }
}

export function openVault(vault: VaultFile, passphrase: string): KeyObject {
  if (vault?.format !== 'aeterna-licence-signing-key' || vault.version !== 1) throw new Error('This is not a signing key file this tool can read')
  const key = deriveKey(passphrase, vault.kdf)
  let der: Buffer
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(vault.cipher.iv, 'base64'))
    decipher.setAAD(header(vault))
    decipher.setAuthTag(Buffer.from(vault.cipher.tag, 'base64'))
    der = Buffer.concat([decipher.update(Buffer.from(vault.cipher.data, 'base64')), decipher.final()])
  } catch {
    throw new Error('Wrong passphrase, or the signing key file was altered')
  } finally {
    key.fill(0)
  }
  const privateKey = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  der.fill(0)
  if (toBase64Url(rawPublicKey(createPublicKey(privateKey))) !== vault.publicKey) {
    throw new Error('The signing key file was altered: its public key does not match the sealed key')
  }
  return privateKey
}
