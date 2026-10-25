import { createCipheriv, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { deriveFieldKey, FieldCipher } from '../../src/main/services/encryption'
import { readLegacyDatabaseKey, readLegacySetting, type LegacySources } from '../../src/main/security/legacy-keychain'
import { convertLegacySecrets, CONVERSION_MARKER } from '../../src/main/security/convert-legacy'
import { freshDb } from '../import/helpers'

const KEY = 'a'.repeat(64)

describe('field encryption', () => {
  it('round-trips, binds to its context, refuses tampering and another key', () => {
    const c = FieldCipher.fromDatabaseKey(KEY)
    const v = c.encrypt('ch-api-key-123', 'app_settings:ch_api_key_enc')
    expect(FieldCipher.isEncrypted(v)).toBe(true)
    expect(v).not.toContain('ch-api-key-123')
    expect(c.decrypt(v, 'app_settings:ch_api_key_enc')).toBe('ch-api-key-123')
    expect(() => c.decrypt(v, 'app_settings:resend_api_key_enc')).toThrow()
    const at = v.length - 2 // a character that carries six whole bits of ciphertext
    const tampered = v.slice(0, at) + (v[at] === 'A' ? 'B' : 'A') + v.slice(at + 1)
    expect(() => c.decrypt(tampered, 'app_settings:ch_api_key_enc')).toThrow()
    expect(() => FieldCipher.fromDatabaseKey('b'.repeat(64)).decrypt(v, 'app_settings:ch_api_key_enc')).toThrow()
    expect(c.encrypt('x', 'c')).not.toBe(c.encrypt('x', 'c')) // fresh IV each time
    expect(deriveFieldKey(KEY).equals(deriveFieldKey(KEY))).toBe(true)
  })
})

// The old scheme, rebuilt: master key in the "keychain", database key wrapped under it.
function oldInstall(withKeychain = true) {
  const master = randomBytes(32)
  const dbKey = randomBytes(32)
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', master, iv)
  const wrapped = Buffer.concat([iv, Buffer.alloc(16), c.update(dbKey), c.final()])
  c.getAuthTag().copy(wrapped, 12)
  // Like real keychain output: binary, so it never reads as plain text by accident.
  const fakeEncrypt = (s: string): string => Buffer.concat([Buffer.from([0x00, 0xff, 0x13]), Buffer.from(s)]).toString('base64')
  const store: Record<string, unknown> = { sovereign_master_key: fakeEncrypt(master.toString('hex')), sovereign_db_wrapped_key: wrapped.toString('base64') }
  const reads: string[] = []
  const src: LegacySources = {
    keychain: {
      available: () => withKeychain,
      decryptString: (b) => {
        if (b[0] !== 0x00 || b[1] !== 0xff || b[2] !== 0x13) throw new Error('not keychain data')
        return b.subarray(3).toString('utf8')
      }
    },
    store: {
      get: (k) => {
        reads.push(k)
        return store[k]
      }
    }
  }
  return { src, dbKey: dbKey.toString('hex'), fakeEncrypt, store, reads }
}

describe('the bridge to the old keychain scheme', () => {
  it('reads the old database key without creating anything', () => {
    const o = oldInstall()
    expect(readLegacyDatabaseKey(o.src)).toBe(o.dbKey)
    expect(Object.keys(o.store)).toEqual(['sovereign_master_key', 'sovereign_db_wrapped_key'])
    expect(readLegacyDatabaseKey(oldInstall(false).src)).toBeUndefined()
    expect(readLegacyDatabaseKey({ ...o.src, store: { get: () => undefined } })).toBeUndefined()
  })

  it('reads old settings secrets from the keychain or plain base64, and says when it can’t', () => {
    const o = oldInstall()
    expect(readLegacySetting(o.fakeEncrypt('secret-1'), o.src)).toEqual({ value: 'secret-1', how: 'keychain' })
    expect(readLegacySetting(Buffer.from('plain-2').toString('base64'), oldInstall(false).src)).toEqual({ value: 'plain-2', how: 'base64' })
    expect(readLegacySetting(o.fakeEncrypt('secret-3'), oldInstall(false).src).how).toBe('unreadable')
  })
})

describe('the one-time conversion', () => {
  it('converts once, keeps a rollback copy, leaves unreadable values as they were', async () => {
    const db = freshDb()
    const o = oldInstall()
    const set = db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)')
    set.run('ch_api_key_enc', o.fakeEncrypt('ch-key'))
    set.run('resend_api_key_enc', Buffer.from('re-key').toString('base64'))
    set.run('xero_client_secret_enc', Buffer.from([0xff, 0x00, 0x13]).toString('base64'))
    const cipher = FieldCipher.fromDatabaseKey(KEY)
    let rollback = ''
    const audits: unknown[] = []
    const deps = { db, cipher, legacy: async () => o.src, writeRollback: (c: string) => ((rollback = c), '/tmp/rollback.json'), audit: (a: string, d: unknown) => audits.push([a, d]) }
    const r = await convertLegacySecrets(deps)
    expect(r).toMatchObject({ ran: true, converted: ['ch_api_key_enc', 'resend_api_key_enc'], unreadable: ['xero_client_secret_enc'] })
    const get = (k: string) => (db.prepare('SELECT value FROM app_settings WHERE key = ?').get(k) as { value: string }).value
    expect(cipher.decrypt(get('ch_api_key_enc'), 'app_settings:ch_api_key_enc')).toBe('ch-key')
    expect(cipher.decrypt(get('resend_api_key_enc'), 'app_settings:resend_api_key_enc')).toBe('re-key')
    expect(FieldCipher.isEncrypted(get('xero_client_secret_enc'))).toBe(false)
    expect(JSON.parse(rollback).values.ch_api_key_enc).toBe(o.fakeEncrypt('ch-key'))
    expect(get(CONVERSION_MARKER)).toContain('"converted":2')
    expect(audits).toHaveLength(1)
    expect((await convertLegacySecrets(deps)).ran).toBe(false)
  })

  it('never touches the keychain when there is nothing old to convert', async () => {
    const db = freshDb()
    let asked = false
    const r = await convertLegacySecrets({ db, cipher: FieldCipher.fromDatabaseKey(KEY), legacy: async () => ((asked = true), oldInstall().src), writeRollback: () => 'x', audit: () => {} })
    expect(r).toMatchObject({ ran: true, converted: [], unreadable: [] })
    expect(asked).toBe(false)
  })
})
