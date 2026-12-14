/**
 * The key format: Crockford base32, the signed payload (every field, the
 * firm's name and start date included), keys as typed or retyped, keys in
 * the older format, machine codes with their check symbol, and the HMRC
 * block that carries the sealed production client secret (P8.1a).
 */
import { createPublicKey, randomBytes, type KeyObject } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  HMRC_SIGNING_DOMAIN,
  MAX_FIRM_BYTES,
  base32Decode,
  base32Encode,
  cleanFirmName,
  decodePayload,
  encodePayload,
  firmBytes,
  formatMachineCode,
  hmrcSecretChange,
  isLegacyKey,
  keyIdOf,
  normaliseCode,
  openHmrcBlock,
  parseMachineCode,
  serialLabel,
  splitHmrcBlock,
  splitKey,
  termLabel,
  type LicencePayload
} from '@main/licence/format'
import * as ed25519 from '@main/licence/ed25519'
import { KEY_MAX_CHARS, KEY_MIN_CHARS } from '@shared/domain/licence-keys'
import { issueHmrcSecret } from '../../../tools/licence-generator/issue'
import { vendor, type Vendor } from './helpers'

const SYMBOLS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

describe('Crockford base32', () => {
  it('round-trips, and rejects foreign symbols, wrong lengths and non-zero padding', () => {
    for (let i = 0; i < 50; i += 1) {
      const b = new Uint8Array(randomBytes(80))
      expect(base32Decode(base32Encode(b), 80)).toEqual(b)
    }
    expect(base32Decode('U'.repeat(128), 80)).toBeNull()
    expect(base32Decode('0'.repeat(127), 80)).toBeNull()
    expect(base32Decode(`${'0'.repeat(12)}1`, 8)).toBeNull()
  })

  it('accepts keys however they were typed', () => {
    expect(normaliseCode('ab-cd oil')).toBe('ABCD011')
    expect(normaliseCode('ab.cd\n–ef')).toBe('ABCDEF')
  })
})

describe('the firm’s name', () => {
  it('is tidied the same way before signing and when shown', () => {
    expect(cleanFirmName('  Made Up   Accountants\tLtd \n')).toBe('Made Up Accountants Ltd')
    expect(cleanFirmName('Café & Co')).toBe('Café & Co') // one form of é, whichever was typed
    expect(firmBytes('Café & Co')).toBe(10)
  })
})

describe('the signed payload', () => {
  const p: LicencePayload = {
    version: 2,
    signingKeyId: 3,
    product: 1,
    type: 'term',
    term: { unit: 'months', amount: 12 },
    serial: 123456,
    issuedOn: '2026-10-02',
    startsOn: '2026-11-15',
    machine: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
    firm: 'Made Up Accountants Ltd'
  }

  it('round-trips every field, the firm’s name and start date included', () => {
    const d = decodePayload(encodePayload(p))
    expect('payload' in d && d.payload).toEqual(p)
    const anyPc = decodePayload(encodePayload({ ...p, machine: null, firm: 'Ünïcødé Partners LLP' }))
    expect('payload' in anyPc && anyPc.payload).toMatchObject({ machine: null, firm: 'Ünïcødé Partners LLP' })
    const days = decodePayload(encodePayload({ ...p, term: { unit: 'days', amount: 30 } }))
    expect('payload' in days && days.payload.term).toEqual({ unit: 'days', amount: 30 })
  })

  it('refuses values the format can’t carry', () => {
    expect(() => encodePayload({ ...p, serial: 0 })).toThrow()
    expect(() => encodePayload({ ...p, serial: 0x1000000 })).toThrow()
    expect(() => encodePayload({ ...p, term: { unit: 'months', amount: 128 } })).toThrow()
    expect(() => encodePayload({ ...p, signingKeyId: 16 })).toThrow()
    expect(() => encodePayload({ ...p, firm: '' })).toThrow(/must name the firm/)
    expect(() => encodePayload({ ...p, firm: 'x'.repeat(MAX_FIRM_BYTES + 1) })).toThrow(/100 bytes/)
    expect(() => encodePayload({ ...p, version: 1 })).toThrow(/version 2/)
    expect(() => encodePayload({ ...p, issuedOn: '2023-12-31' })).toThrow(/range/)
    expect(encodePayload({ ...p, type: 'clock_reset', firm: '' }).length).toBe(19) // a clock reset key need not name the firm
  })

  it('notices a firm’s name that doesn’t match its length or isn’t tidy, and other products', () => {
    const b = encodePayload(p)
    expect(decodePayload(b.slice(0, -1))).toEqual({ problem: 'bad_firm' })
    const padded = new Uint8Array([...b.slice(0, 18), 4, 0x41, 0x20, 0x20, 0x42]) // "A  B": two spaces
    expect(decodePayload(padded)).toEqual({ problem: 'bad_firm' })
    const other = new Uint8Array(b)
    other[1] = (2 << 4) | 1
    expect(decodePayload(other)).toEqual({ problem: 'wrong_product' })
    const newer = new Uint8Array(b)
    newer[0] = (3 << 4) | 3
    expect(decodePayload(newer)).toEqual({ problem: 'unsupported_version' })
  })
})

describe('licence keys', () => {
  it('carry the firm’s name, are grouped in 8s, and survive being retyped', () => {
    const k = vendor().key({ serial: 1, issuedOn: '2026-10-02', firm: 'Made Up Accountants Ltd' })
    expect(k).toMatch(/^([0-9A-HJKMNP-TV-Z]{8}-)+[0-9A-HJKMNP-TV-Z]{1,8}$/)
    expect(k.replace(/-/g, '')).toHaveLength(170) // 19 + 23 + 64 bytes
    const retyped = k.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l')
    expect(splitKey(`  ${retyped}\n`)?.canonical).toBe(k.replace(/-/g, ''))
    expect(splitKey(k.slice(0, -2))).toBeNull()
    expect(splitKey(k.slice(0, -10))).toBeNull()
  })

  it('fit the lengths the key box expects, from a two-letter name to the longest', () => {
    const v = vendor()
    expect(v.key({ firm: 'AB' }).replace(/-/g, '')).toHaveLength(KEY_MIN_CHARS)
    expect(v.key({ firm: 'x'.repeat(MAX_FIRM_BYTES) }).replace(/-/g, '')).toHaveLength(KEY_MAX_CHARS)
  })

  it('name their signing key and serial before they are checked', () => {
    const parts = splitKey(vendor(4).key({ serial: 77 }))
    expect(parts && keyIdOf(parts.payload)).toBe('4:77')
    expect(serialLabel(0, 12)).toBe('000012')
    expect(serialLabel(1, 12)).toBe('1/000012')
    expect(termLabel({ unit: 'months', amount: 1 })).toBe('1 month')
    expect(termLabel({ unit: 'days', amount: 30 })).toBe('30 days')
  })

  it('in the older format are recognised, so the app can say they need replacing', () => {
    const older = base32Encode(new Uint8Array([0x10, 0x11, 12, ...new Array<number>(77).fill(7)]))
    expect(older).toHaveLength(128)
    expect(isLegacyKey(older)).toBe(true)
    expect(splitKey(older)).toBeNull()
    expect(isLegacyKey(vendor().key({ serial: 1, issuedOn: '2026-10-02' }))).toBe(false)
  })
})

describe('machine codes', () => {
  it('round-trip, and the check symbol catches every single-character typo', () => {
    const bytes = new Uint8Array(randomBytes(8))
    const code = formatMachineCode(bytes)
    expect(code).toMatch(/^.{5}-.{5}-.{4}$/)
    expect(parseMachineCode(code)).toEqual(bytes)
    expect(parseMachineCode(code.toLowerCase())).toEqual(bytes)
    const plain = code.replace(/-/g, '')
    let tried = 0
    let caught = 0
    for (let i = 0; i < 13; i += 1) {
      for (const c of SYMBOLS) {
        if (c === plain[i]) continue
        tried += 1
        if (parseMachineCode(plain.slice(0, i) + c + plain.slice(i + 1)) === null) caught += 1
      }
    }
    expect(caught).toBe(tried)
  })
})

describe('the HMRC block', () => {
  const SECRET = 'made-up-secret-0000-1111-2222-3333'
  const setUp = (keyId = 0): { v: Vendor; key: string; trusted: (id: number) => KeyObject | null; block: (o?: { generation?: number; secret?: string; licenceKey?: string }) => string } => {
    const v = vendor(keyId)
    const key = v.key({ serial: 4242, issuedOn: '2026-11-08' })
    const pub = createPublicKey(v.privateKey)
    return {
      v,
      key,
      trusted: (id) => (id === keyId ? pub : null),
      block: (o = {}) => issueHmrcSecret({ privateKey: v.privateKey, licenceKey: o.licenceKey ?? key, generation: o.generation ?? 1, issuedOn: '2026-11-08', secret: o.secret ?? SECRET })
    }
  }

  it('carries the secret sealed, bound to its licence key, and opens with it however it was retyped', () => {
    const { key, trusted, block } = setUp(3)
    const text = block({ generation: 7 })
    expect(text).toMatch(/^([0-9A-HJKMNP-TV-Z]{8}-)+[0-9A-HJKMNP-TV-Z]{1,8}$/)
    expect(text.replace(/-/g, '')).toHaveLength(Math.ceil(((22 + SECRET.length + 16 + 64) * 8) / 5))
    // Sealed: the secret's bytes appear nowhere in the block.
    const parts = splitHmrcBlock(text)
    expect(parts).not.toBeNull()
    expect(Buffer.from(parts!.body).includes(Buffer.from(SECRET))).toBe(false)
    expect(Buffer.from(parts!.body).includes(Buffer.from(SECRET.slice(0, 8)))).toBe(false)
    const retyped = text.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l')
    expect(openHmrcBlock(`  ${retyped}\n`, key, trusted)).toEqual({ block: { signingKeyId: 3, serial: 4242, generation: 7, issuedOn: '2026-11-08', secret: SECRET } })
    // Two blocks of the same secret differ (a fresh nonce each time).
    expect(block({ generation: 7 })).not.toBe(text)
  })

  it('opens only with the licence key it was issued for', () => {
    const { v, key, trusted, block } = setUp()
    const other = v.key({ serial: 4243, issuedOn: '2026-11-08' })
    expect('block' in openHmrcBlock(block(), key, trusted)).toBe(true)
    expect(openHmrcBlock(block(), other, trusted)).toEqual({ problem: 'other_licence' })
    expect(openHmrcBlock(block(), 'not a key', trusted)).toEqual({ problem: 'other_licence' })
    // A key of the same serial from another signing key id is another licence too.
    const elsewhere = vendor(1).key({ serial: 4242, issuedOn: '2026-11-08' })
    expect(openHmrcBlock(block(), elsewhere, trusted)).toEqual({ problem: 'other_licence' })
  })

  it('is refused when it isn’t Bitopi’s, or was changed after signing', () => {
    const { key, trusted, block } = setUp()
    const stranger = createPublicKey(vendor().privateKey)
    expect(openHmrcBlock(block(), key, () => stranger)).toEqual({ problem: 'not_bitopi' })
    expect(openHmrcBlock(block(), key, () => null)).toEqual({ problem: 'not_bitopi' })
    // Signed by a stranger for this very key: not Bitopi's.
    const forged = issueHmrcSecret({ privateKey: vendor().privateKey, licenceKey: key, generation: 9, issuedOn: '2026-11-08', secret: SECRET })
    expect(openHmrcBlock(forged, key, trusted)).toEqual({ problem: 'not_bitopi' })
    const parts = splitHmrcBlock(block())!
    const changed = new Uint8Array(parts.body)
    changed[6] ^= 1 // the generation
    expect(openHmrcBlock(base32Encode(new Uint8Array([...changed, ...parts.signature])), key, trusted)).toEqual({ problem: 'not_bitopi' })
  })

  it('won’t open when the seal was made to another key, even under a valid signature', () => {
    const { v, key, trusted } = setUp()
    const other = v.key({ serial: 4243, issuedOn: '2026-11-08' })
    const good = splitHmrcBlock(issueHmrcSecret({ privateKey: v.privateKey, licenceKey: other, generation: 1, issuedOn: '2026-11-08', secret: SECRET }))!
    // Re-label the block with key's serial and re-sign it: the signature is good, the seal isn't.
    const body = new Uint8Array(good.body)
    body[2] = (4242 >>> 16) & 255
    body[3] = (4242 >>> 8) & 255
    body[4] = 4242 & 255
    const signature = ed25519.signEd25519(v.privateKey, new Uint8Array([...new TextEncoder().encode(HMRC_SIGNING_DOMAIN), ...body]))
    expect(openHmrcBlock(base32Encode(new Uint8Array([...body, ...signature])), key, trusted)).toEqual({ problem: 'will_not_open' })
  })

  it('tells a licence key, a wrong product and a newer block apart from a block', () => {
    const { key, trusted, block } = setUp()
    expect(openHmrcBlock(key, key, trusted)).toEqual({ problem: 'not_a_block' })
    expect(openHmrcBlock('', key, trusted)).toEqual({ problem: 'not_a_block' })
    const parts = splitHmrcBlock(block())!
    const relabel = (i: number, value: number): string => {
      const body = new Uint8Array(parts.body)
      body[i] = value
      return base32Encode(new Uint8Array([...body, ...parts.signature]))
    }
    expect(openHmrcBlock(relabel(0, 0x20), key, trusted)).toEqual({ problem: 'unsupported_version' })
    expect(openHmrcBlock(relabel(1, 0x2a), key, trusted)).toEqual({ problem: 'wrong_product' })
    expect(openHmrcBlock(relabel(1, 0x11), key, trusted)).toEqual({ problem: 'unknown_kind' })
    // And a block is never mistaken for a licence key.
    const asKey = splitKey(block())
    expect(asKey === null || 'problem' in decodePayload(asKey.payload)).toBe(true)
  })

  it('refuses a secret, a generation or a licence key the block can’t carry', () => {
    const { block } = setUp()
    expect(() => block({ secret: 'short' })).toThrow(/8–200/)
    expect(() => block({ secret: 'has a space in it' })).toThrow(/no spaces/)
    expect(() => block({ secret: 'x'.repeat(201) })).toThrow(/8–200/)
    expect(() => block({ generation: 0 })).toThrow(/Generation/)
    expect(() => block({ generation: 0x10000 })).toThrow(/Generation/)
    expect(() => block({ licenceKey: 'not a key' })).toThrow(/version 2 licence key/)
    expect(block({ secret: 'x'.repeat(200) }).replace(/-/g, '')).toHaveLength(Math.ceil(((22 + 200 + 16 + 64) * 8) / 5))
  })

  it('is rotated by a licence update: a higher generation replaces the secret, the same leaves it, a lower is stale', () => {
    const { v, trusted } = setUp()
    const first = v.key({ serial: 5000, issuedOn: '2026-11-08' })
    const renewal = v.key({ serial: 5001, issuedOn: '2027-11-08' })
    const issue = (licenceKey: string, generation: number, secret: string): string => issueHmrcSecret({ privateKey: v.privateKey, licenceKey, generation, issuedOn: '2027-11-08', secret })
    const opened = (text: string, licenceKey: string): { generation: number; secret: string } => {
      const r = openHmrcBlock(text, licenceKey, trusted)
      if (!('block' in r)) throw new Error(r.problem)
      return r.block
    }
    const stored = opened(issue(first, 1, SECRET), first)
    expect(hmrcSecretChange(null, stored)).toBe('replace')
    // A renewal re-delivers the same secret, bound to the new key.
    const again = opened(issue(renewal, 1, SECRET), renewal)
    expect(hmrcSecretChange(stored, again)).toBe('same')
    // The secret was changed at the Developer Hub: the next generation replaces it.
    const rotated = opened(issue(renewal, 2, 'made-up-secret-rotated-4444'), renewal)
    expect(rotated.secret).toBe('made-up-secret-rotated-4444')
    expect(hmrcSecretChange(stored, rotated)).toBe('replace')
    // The old email entered again later is stale.
    expect(hmrcSecretChange(rotated, stored)).toBe('stale')
  })
})
