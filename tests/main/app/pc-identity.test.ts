/**
 * The PC's identity (P9.42; 07 §56.2; OD-107), in scratch PC folders with a
 * made-up key store: what one account seals, only that account unseals, as
 * DPAPI and the Keychain behave. The last block pins that only start-up's
 * step 2 imports the module (src/main/startup/data-folder.ts, P9.49, behind
 * the networkFolders switch).
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KeyProtector } from '@main/db/key-file'
import { PC_ID_LENGTH, PC_IDENTITY_FILE, loadPcIdentity, verifyPcSignature, type PcIdentity, type PcIdentityResult } from '@main/app/pc-identity'
import { writeFileAtomic } from '@main/system/atomic-write'

vi.mock('@main/system/atomic-write', { spy: true })

const ROOT = resolve(__dirname, '../../..')
const NOW = new Date('2026-11-16T10:00:00Z')
const LATER = new Date('2026-11-17T09:30:00Z')
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

const scratches: string[] = []

/** A scratch PC folder (not made yet, unless `make`). */
function pcFolder(make = true): string {
  const dir = mkdtempSync(join(tmpdir(), 'aeterna-pc-identity-'))
  scratches.push(dir)
  const folder = join(dir, 'AETERNA CRM')
  if (make) mkdirSync(folder)
  return folder
}

beforeEach(() => {
  vi.mocked(writeFileAtomic).mockClear()
})

afterEach(() => {
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A key store for one account: it seals by marking and reversing, and opens only what it sealed. */
function keyStore(account: string, over: Partial<KeyProtector> = {}): KeyProtector {
  const mark = `sealed-for-${account}:`
  return {
    available: () => true,
    protect: (plain) => Buffer.from(mark + [...plain].reverse().join(''), 'utf8'),
    unprotect: (sealed) => {
      const text = sealed.toString('utf8')
      if (!text.startsWith(mark)) throw new Error('The key store did not seal this.')
      return [...text.slice(mark.length)].reverse().join('')
    },
    ...over
  }
}

/** A key store whose every method fails the test if called. */
function untouchable(): KeyProtector {
  const never = (): never => {
    throw new Error('The key store was used.')
  }
  return { available: vi.fn(never), protect: vi.fn(never), unprotect: vi.fn(never) }
}

function ready(result: PcIdentityResult): Extract<PcIdentityResult, { state: 'ready' }> {
  if (result.state !== 'ready') throw new Error(`Expected an identity, got ${JSON.stringify(result)}`)
  return result
}

const fileOf = (folder: string): string => join(folder, PC_IDENTITY_FILE)
const contentsOf = (folder: string): Record<string, unknown> => JSON.parse(readFileSync(fileOf(folder), 'utf8')) as Record<string, unknown>

/** The id's 26 characters read back as bytes; null when they aren't 16 bytes with zero padding. */
function idBytes(id: string): Buffer | null {
  let value = 0n
  for (const ch of id) {
    const v = CROCKFORD.indexOf(ch)
    if (v < 0) return null
    value = (value << 5n) | BigInt(v)
  }
  if ((value & 3n) !== 0n) return null
  return Buffer.from((value >> 2n).toString(16).padStart(32, '0'), 'hex')
}

const message = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('the first call', () => {
  it('makes pc-identity.json with a 26-character id, an Ed25519 public key and the private half sealed by the key store', () => {
    const folder = pcFolder(false)
    const result = ready(loadPcIdentity(folder, keyStore('alice'), NOW))
    expect(result.created).toBe(true)
    expect(result.replaced).toBeUndefined()

    const contents = contentsOf(folder)
    expect(Object.keys(contents).sort()).toEqual(['createdAt', 'id', 'publicKey', 'version', 'wrappedPrivateKey'])
    expect(contents).toMatchObject({ version: 1, id: result.identity.id, publicKey: result.identity.publicKey, createdAt: NOW.toISOString() })
    expect(result.identity).toMatchObject({ createdAt: NOW.toISOString(), file: fileOf(folder) })

    const id = contents.id as string
    expect(id).toHaveLength(26)
    expect(PC_ID_LENGTH).toBe(26)
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(idBytes(id)).toHaveLength(16)

    expect(Buffer.from(contents.publicKey as string, 'base64url')).toHaveLength(32)
    const sealed = Buffer.from(contents.wrappedPrivateKey as string, 'base64').toString('utf8')
    expect(sealed.startsWith('sealed-for-alice:')).toBe(true)
    const pkcs8 = Buffer.from([...sealed.slice('sealed-for-alice:'.length)].reverse().join(''), 'base64')
    // The PKCS #8 header of an Ed25519 private key (RFC 8410).
    expect(pkcs8.subarray(0, 16).toString('hex')).toBe('302e020100300506032b657004220420')
    expect(readFileSync(fileOf(folder), 'utf8')).not.toContain(pkcs8.toString('base64'))
  })

  it('writes the file through a temporary name and a rename, leaving nothing else in the folder', () => {
    const folder = pcFolder()
    ready(loadPcIdentity(folder, keyStore('alice'), NOW))
    expect(vi.mocked(writeFileAtomic).mock.calls).toEqual([[fileOf(folder), expect.any(String), { mode: 0o600 }]])
    expect(readdirSync(folder)).toEqual([PC_IDENTITY_FILE])
    if (process.platform !== 'win32') expect(statSync(fileOf(folder)).mode & 0o777).toBe(0o600)
  })

  it('gives two PCs two ids and two key pairs', () => {
    const a = ready(loadPcIdentity(pcFolder(), keyStore('alice'), NOW)).identity
    const b = ready(loadPcIdentity(pcFolder(), keyStore('alice'), NOW)).identity
    expect(a.id).not.toBe(b.id)
    expect(a.publicKey).not.toBe(b.publicKey)
  })
})

describe('later calls', () => {
  it('return the same identity and leave the file as it was', () => {
    const folder = pcFolder()
    const first = ready(loadPcIdentity(folder, keyStore('alice'), NOW)).identity
    const bytes = readFileSync(fileOf(folder))
    vi.mocked(writeFileAtomic).mockClear()

    const again = ready(loadPcIdentity(folder, keyStore('alice'), LATER))
    expect(again).toMatchObject({ created: false, identity: { id: first.id, publicKey: first.publicKey, createdAt: NOW.toISOString() } })
    expect(again.replaced).toBeUndefined()
    expect(readFileSync(fileOf(folder)).equals(bytes)).toBe(true)
    expect(readdirSync(folder)).toEqual([PC_IDENTITY_FILE])
    expect(writeFileAtomic).not.toHaveBeenCalled()
  })

  it('read a file saved with a byte-order mark', () => {
    const folder = pcFolder()
    const first = ready(loadPcIdentity(folder, keyStore('alice'), NOW)).identity
    writeFileSync(fileOf(folder), `\uFEFF${readFileSync(fileOf(folder), 'utf8')}`)
    expect(ready(loadPcIdentity(folder, keyStore('alice'), LATER))).toMatchObject({ created: false, identity: { id: first.id } })
  })
})

describe('a file this account can’t unseal', () => {
  it('is set aside as pc-identity.json.set-aside-<stamp> and a new identity is made (another account)', () => {
    const folder = pcFolder()
    const alice = ready(loadPcIdentity(folder, keyStore('alice'), NOW)).identity
    const before = readFileSync(fileOf(folder))

    const result = ready(loadPcIdentity(folder, keyStore('bob'), LATER))
    expect(result).toMatchObject({ created: true, replaced: 'unsealable', setAsideAs: 'pc-identity.json.set-aside-20261117-093000' })
    expect(result.identity.id).not.toBe(alice.id)
    expect(result.identity.publicKey).not.toBe(alice.publicKey)
    expect(readFileSync(join(folder, 'pc-identity.json.set-aside-20261117-093000')).equals(before)).toBe(true)
    expect(contentsOf(folder)).toMatchObject({ id: result.identity.id, createdAt: LATER.toISOString() })
    expect(readdirSync(folder).sort()).toEqual([PC_IDENTITY_FILE, 'pc-identity.json.set-aside-20261117-093000'])

    // From now on the new identity is this account's own.
    expect(ready(loadPcIdentity(folder, keyStore('bob'), LATER))).toMatchObject({ created: false, identity: { id: result.identity.id } })
  })

  it('is how a copied folder (a cloned PC) is noticed, and never overwrites an earlier set-aside', () => {
    const original = pcFolder()
    const first = ready(loadPcIdentity(original, keyStore('pc-1'), NOW)).identity
    const copy = join(dirname(pcFolder(false)), 'copied')
    cpSync(original, copy, { recursive: true })
    writeFileSync(join(copy, 'pc-identity.json.set-aside-20261117-093000'), 'an earlier one')

    const clone = ready(loadPcIdentity(copy, keyStore('pc-2'), LATER))
    expect(clone).toMatchObject({ replaced: 'unsealable', setAsideAs: 'pc-identity.json.set-aside-20261117-093000-2' })
    expect(clone.identity.id).not.toBe(first.id)
    expect(readFileSync(join(copy, 'pc-identity.json.set-aside-20261117-093000'), 'utf8')).toBe('an earlier one')
    // The original PC still has its own.
    expect(ready(loadPcIdentity(original, keyStore('pc-1'), LATER))).toMatchObject({ created: false, identity: { id: first.id } })
  })
})

describe('a damaged file', () => {
  const cases: Array<[string, (contents: Record<string, unknown>, other: Record<string, unknown>) => string]> = [
    ['text that isn’t JSON', () => '{ "version": 1, "id": '],
    ['an array', () => '[]'],
    ['no version', ({ version: _v, ...rest }) => JSON.stringify(rest)],
    ['an id that is too short', (c) => JSON.stringify({ ...c, id: 'ABC' })],
    ['an id with a letter outside the alphabet', (c) => JSON.stringify({ ...c, id: `U${(c.id as string).slice(1)}` })],
    ['a public key that isn’t 32 bytes', (c) => JSON.stringify({ ...c, publicKey: 'AAAA' })],
    ['an empty wrapped private key', (c) => JSON.stringify({ ...c, wrappedPrivateKey: '' })],
    ['no createdAt', ({ createdAt: _c, ...rest }) => JSON.stringify(rest)],
    ['another identity’s public key', (c, other) => JSON.stringify({ ...c, publicKey: other.publicKey })],
    ['a private half that isn’t a key', (c) => JSON.stringify({ ...c, wrappedPrivateKey: keyStore('alice').protect('bm90IGEga2V5').toString('base64') })]
  ]

  it.each(cases)('with %s is set aside and replaced', (_name, damage) => {
    const folder = pcFolder()
    const first = ready(loadPcIdentity(folder, keyStore('alice'), NOW)).identity
    const other = pcFolder()
    ready(loadPcIdentity(other, keyStore('alice'), NOW))
    const text = damage(contentsOf(folder), contentsOf(other))
    writeFileSync(fileOf(folder), text)

    const result = ready(loadPcIdentity(folder, keyStore('alice'), LATER))
    expect(result).toMatchObject({ created: true, replaced: 'damaged', setAsideAs: 'pc-identity.json.set-aside-20261117-093000' })
    expect(result.identity.id).not.toBe(first.id)
    expect(readFileSync(join(folder, 'pc-identity.json.set-aside-20261117-093000'), 'utf8')).toBe(text)
  })
})

describe('what is refused, with nothing written', () => {
  it('a PC folder that dataRootKind calls network', () => {
    const unc = '\\\\server\\share\\AETERNA CRM'
    const mapped = 'Z:\\AETERNA CRM'
    const probe = { platform: 'win32' as const, isNetworkDrive: (drive: string) => drive === 'Z:' }
    for (const [folder, options] of [
      [unc, {}],
      [mapped, { probe }]
    ] as const) {
      const store = untouchable()
      const result = loadPcIdentity(folder, store, NOW, options)
      expect(result).toMatchObject({ state: 'refused', reason: 'network-folder' })
      expect(store.available).not.toHaveBeenCalled()
      expect(existsSync(folder)).toBe(false)
    }
    expect(writeFileAtomic).not.toHaveBeenCalled()
  })

  it('no key store: { state: "no_key_store" }, no folder made and an existing file left alone', () => {
    const missing = pcFolder(false)
    expect(loadPcIdentity(missing, null, NOW)).toEqual({ state: 'no_key_store' })
    expect(loadPcIdentity(missing, keyStore('alice', { available: () => false }), NOW)).toEqual({ state: 'no_key_store' })
    expect(
      loadPcIdentity(
        missing,
        keyStore('alice', {
          available: () => {
            throw new Error('no secret service')
          }
        }),
        NOW
      )
    ).toEqual({ state: 'no_key_store' })
    expect(existsSync(missing)).toBe(false)

    const folder = pcFolder()
    ready(loadPcIdentity(folder, keyStore('alice'), NOW))
    const bytes = readFileSync(fileOf(folder))
    vi.mocked(writeFileAtomic).mockClear()
    expect(loadPcIdentity(folder, null, LATER)).toEqual({ state: 'no_key_store' })
    expect(readFileSync(fileOf(folder)).equals(bytes)).toBe(true)
    expect(readdirSync(folder)).toEqual([PC_IDENTITY_FILE])
    expect(writeFileAtomic).not.toHaveBeenCalled()
  })

  it('a file from a newer version is left as it was', () => {
    const folder = pcFolder()
    const text = JSON.stringify({ version: 2, id: 'whatever comes next' })
    writeFileSync(fileOf(folder), text)
    expect(loadPcIdentity(folder, keyStore('alice'), NOW)).toMatchObject({ state: 'refused', reason: 'newer-version' })
    expect(readFileSync(fileOf(folder), 'utf8')).toBe(text)
    expect(readdirSync(folder)).toEqual([PC_IDENTITY_FILE])
  })

  it('a file that can’t be read', () => {
    const folder = pcFolder()
    mkdirSync(fileOf(folder))
    expect(loadPcIdentity(folder, keyStore('alice'), NOW)).toMatchObject({ state: 'refused', reason: 'unreadable' })
    expect(readdirSync(folder)).toEqual([PC_IDENTITY_FILE])
    expect(writeFileAtomic).not.toHaveBeenCalled()
  })

  it('a new identity the key store can’t seal', () => {
    const folder = pcFolder()
    const store = keyStore('alice', {
      protect: () => {
        throw new Error('the key store is locked')
      }
    })
    expect(loadPcIdentity(folder, store, NOW)).toMatchObject({ state: 'refused', reason: 'cannot-write' })
    expect(readdirSync(folder)).toEqual([])
  })
})

describe('signing', () => {
  let a: PcIdentity
  let b: PcIdentity
  beforeEach(() => {
    a = ready(loadPcIdentity(pcFolder(), keyStore('alice'), NOW)).identity
    b = ready(loadPcIdentity(pcFolder(), keyStore('alice'), NOW)).identity
  })

  it('round-trips: a signature verifies with the identity and with its public key alone', () => {
    const signature = a.sign(message('lease: taken at 10:00'))
    expect(signature).toHaveLength(64)
    expect(a.verify(message('lease: taken at 10:00'), signature)).toBe(true)
    expect(verifyPcSignature(a.publicKey, message('lease: taken at 10:00'), signature)).toBe(true)
    expect(a.verify(message('lease: taken at 10:01'), signature)).toBe(false)
  })

  it('fails for a signature by another identity', () => {
    const signature = b.sign(message('snapshot 42'))
    expect(a.verify(message('snapshot 42'), signature)).toBe(false)
    expect(verifyPcSignature(a.publicKey, message('snapshot 42'), signature)).toBe(false)
    expect(verifyPcSignature(b.publicKey, message('snapshot 42'), signature)).toBe(true)
  })

  it('verifies across a restart: the sealed private half is the same key', () => {
    const folder = pcFolder()
    const first = ready(loadPcIdentity(folder, keyStore('alice'), NOW)).identity
    const signature = first.sign(message('pairing'))
    const reloaded = ready(loadPcIdentity(folder, keyStore('alice'), LATER)).identity
    expect(reloaded.verify(message('pairing'), signature)).toBe(true)
    expect(verifyPcSignature(reloaded.publicKey, message('pairing'), reloaded.sign(message('pairing')))).toBe(true)
  })

  it('never throws for a public key or signature that isn’t one', () => {
    const signature = a.sign(message('x'))
    expect(verifyPcSignature('not base64url!', message('x'), signature)).toBe(false)
    expect(verifyPcSignature('AAAA', message('x'), signature)).toBe(false)
    expect(verifyPcSignature(a.publicKey, message('x'), signature.subarray(0, 63))).toBe(false)
  })
})

// ── Only start-up's step 2 imports it ─────────────────────────────────────────

const PC_IDENTITY_MODULE = 'src/main/app/pc-identity'

/** Every .ts and .tsx file under a folder of the repository, as a path from its root with forward slashes. */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) return sources(path)
    return /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [path] : []
  })
}

/** The module a specifier names, as a path from the repository's root without its extension; null for a package. */
function moduleOf(fromFile: string, specifier: string): string | null {
  const aliases: ReadonlyArray<readonly [string, string]> = [
    ['@main/', 'src/main/'],
    ['@shared/', 'src/shared/'],
    ['@renderer/', 'src/renderer/src/']
  ]
  const alias = aliases.find(([prefix]) => specifier.startsWith(prefix))
  let path: string
  if (alias) path = alias[1] + specifier.slice(alias[0].length)
  else if (specifier.startsWith('.')) path = relative(ROOT, resolve(ROOT, dirname(fromFile), specifier)).split(sep).join('/')
  else return null
  return path.replace(/\.(?:[cm]?[jt]sx?)$/, '')
}

describe('who uses it', () => {
  it('is imported in src only by start-up’s step 2 (src/main/startup/data-folder.ts)', () => {
    const files = sources('src')
    expect(files).toContain('src/main/app/pc-identity.ts')
    expect(moduleOf('src/main/app/lease.ts', './pc-identity.js')).toBe(PC_IDENTITY_MODULE)
    const importers = files.filter((file) =>
      ts
        .preProcessFile(readFileSync(join(ROOT, file), 'utf8'), true, true)
        .importedFiles.some((f) => moduleOf(file, f.fileName) === PC_IDENTITY_MODULE)
    )
    expect(importers).toEqual(['src/main/startup/data-folder.ts'])
  })
})
