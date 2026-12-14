/**
 * The vendor's licence tool: the signing key sealed with a passphrase, the
 * hash-chained issue register, and the whole round — init, issue, renew,
 * replace, revoke, show, list, trust-file — with the app accepting its keys
 * and honouring the withdrawals; the HMRC block issued with a licence
 * (OD-32 (a)), with a made-up secret; and the development key, which only a
 * copy run from source accepts.
 */
import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEVELOPMENT_KEY_ID, DEVELOPMENT_PUBLIC_KEY } from '@main/licence/dev-key'
import { fromBase64Url, publicKeyFromRaw, rawPublicKey, toBase64Url } from '@main/licence/ed25519'
import { openHmrcBlock } from '@main/licence/format'
import { REVOKED, TRUSTED_KEYS } from '@main/licence/public-keys'
import { DEVELOPMENT_KEY_FILE, TRUST_FILE, ToolError, runLicenceTool, trustFileText } from '../../../tools/licence-generator/commands'
import { appendKey, appendRevocation, nextSerial, readRegister, revocations } from '../../../tools/licence-generator/register'
import { createVault, openVault } from '../../../tools/licence-generator/vault'
import { actorFor } from '../../helpers/db'
import { clock, codeOf, makeService } from './helpers'

const ROOT = resolve(__dirname, '../../..')
const CHEAP = { N: 2 ** 10, r: 8, p: 1 }
const partner = actorFor('partner')

/** The tool, run in this process against a fresh folder. */
function tool(env: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'licence-tool-'))
  const output: string[] = []
  let today = new Date('2026-10-02T10:00:00Z')
  const run = async (...argv: string[]): Promise<string> => {
    output.length = 0
    await runLicenceTool(argv, { env: { LICENCE_HOME: home, LICENCE_PASSPHRASE: 'integration test passphrase', ...env }, out: (t) => void output.push(t), now: () => today, repoRoot: ROOT })
    return output.join('\n')
  }
  const fails = async (...argv: string[]): Promise<string> => {
    try {
      await run(...argv)
    } catch (err) {
      if (err instanceof ToolError) return err.message
      throw err
    }
    throw new Error(`${argv.join(' ')} didn’t fail`)
  }
  return { home, run, fails, setToday: (iso: string) => void (today = new Date(`${iso}T10:00:00Z`)) }
}

const blockIn = (out: string): string => /\nHMRC block:\n(\S+)\n/.exec(out)?.[1] ?? ''

/** Every file under a folder, as text: the tool's whole footprint. */
function everything(dir: string): string {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => readFileSync(join(e.parentPath, e.name), 'utf8'))
    .join('\n')
}

const keyIn = (out: string): string => /\n([0-9A-Z]{8}(?:-[0-9A-Z]{1,8})+)\n/.exec(out)?.[1] ?? ''

describe('the signing key file', () => {
  it('opens with the right passphrase only, and notices an edited header', () => {
    const v = createVault(0, 'correct horse battery staple', CHEAP)
    expect(openVault(v, 'correct horse battery staple').asymmetricKeyType).toBe('ed25519')
    expect(() => openVault(v, 'not the passphrase')).toThrow(/Wrong passphrase/)
    expect(() => openVault({ ...v, keyId: 1 }, 'correct horse battery staple')).toThrow(/Wrong passphrase|altered/)
    expect(() => openVault({ ...v, publicKey: DEVELOPMENT_PUBLIC_KEY }, 'correct horse battery staple')).toThrow()
    expect(() => createVault(0, 'too short', CHEAP)).toThrow(/at least 12/)
  })

  it('refuses a key file whose tag is not 16 bytes, cut short or made longer', () => {
    const v = createVault(0, 'correct horse battery staple', CHEAP)
    const tag = Buffer.from(v.cipher.tag, 'base64')
    expect(tag).toHaveLength(16)
    // Node takes a GCM tag of 4, 8 or 12 to 16 bytes and checks only that many, unless the length is fixed.
    for (const length of [4, 8, 12, 15, 17]) {
      const changed = length < tag.length ? tag.subarray(0, length) : Buffer.concat([tag, Buffer.alloc(length - tag.length)])
      const edited = { ...v, cipher: { ...v.cipher, tag: changed.toString('base64') } }
      expect(() => openVault(edited, 'correct horse battery staple'), `a ${length}-byte tag`).toThrow('Wrong passphrase, or the key file has been altered')
    }
    expect(openVault(v, 'correct horse battery staple').asymmetricKeyType).toBe('ed25519')
  })
})

describe('the issue register', () => {
  it('catches an edited line, and keeps lines from the first version readable', () => {
    const p = join(mkdtempSync(join(tmpdir(), 'register-')), 'register.jsonl')
    const old = {
      seq: 1,
      keyId: 0,
      serial: 1,
      type: 'term',
      term: '12 months',
      issuedOn: '2026-10-02',
      machineCode: null,
      customer: 'Old Firm Ltd',
      reference: null,
      key: 'K',
      createdAt: '2026-10-02T10:00:00Z',
      prevHash: '0'.repeat(64)
    }
    const fields = ['seq', 'keyId', 'serial', 'type', 'term', 'issuedOn', 'machineCode', 'customer', 'reference', 'key', 'createdAt', 'prevHash'] as const
    const oldHash = createHash('sha256').update(JSON.stringify(fields.map((f) => old[f]))).digest('hex')
    writeFileSync(p, `${JSON.stringify({ ...old, hash: oldHash })}\n`)
    for (let i = 2; i <= 4; i += 1) {
      appendKey(p, {
        keyId: 0,
        serial: i,
        type: 'term',
        term: { unit: 'months', amount: 12 },
        issuedOn: '2026-10-02',
        startsOn: '2026-10-02',
        validUntil: '2027-10-01',
        machineCode: null,
        firm: 'Test Firm Ltd',
        account: '0:1',
        replaces: null,
        reference: null,
        key: `KEY-${i}`,
        createdAt: '2026-10-02T10:00:00Z'
      })
    }
    appendRevocation(p, { keyId: 0, serial: 2, reason: 'refund', createdAt: '2026-10-03T10:00:00Z' })
    expect(readRegister(p).map((r) => r.seq)).toEqual([1, 2, 3, 4, 5])
    expect(nextSerial(readRegister(p), 0)).toBe(5)
    expect([...revocations(readRegister(p))]).toEqual([['0:2', 'refund']])
    const text = readFileSync(p, 'utf8')
    writeFileSync(p, text.replace('"serial":3', '"serial":9'))
    expect(() => readRegister(p)).toThrow(/line 3 fails its integrity check/)
    // A line taken out is caught too.
    writeFileSync(p, text.split('\n').filter((_, i) => i !== 1).join('\n'))
    expect(() => readRegister(p)).toThrow(/line 2/)
  })
})

describe('the vendor round', () => {
  it('init → issue → renew → replace → revoke → trust file, and the app accepts the keys and honours the withdrawals', async () => {
    const t = tool()
    expect(await t.run('init')).toMatch(/Signing key 0 created/)
    expect(await t.fails('init')).toMatch(/already exists/)
    expect(await t.fails('init', '--key-id', String(DEVELOPMENT_KEY_ID))).toMatch(/kept for the development key/)

    const first = await t.run('issue', '--firm', '  Test   Firm Ltd ', '--term', '1y', '--reference', 'INV-1')
    expect(first).toMatch(/Licence 000001 for Test Firm Ltd · 12 months · covers 2 October 2026 – 1 October 2027 · any computer/)
    expect(first).toMatch(/Use the same key on every PC in your firm/)
    expect(first).toMatch(/Settings → Licence/)
    const k1 = keyIn(first)
    expect(await t.run('verify', k1)).toMatch(/Valid licence 000001 for Test Firm Ltd · 12 months · covers 2 October 2026 – 1 October 2027/)
    expect(await t.fails('issue', '--firm', 'TEST FIRM LTD')).toMatch(/already has licence 000001.*renew --serial 1/s)
    expect(await t.fails('issue', '--frim', 'Typo Ltd')).toMatch(/doesn’t take --frim/)

    // Renewing early: the new year starts the day after the current one ends.
    t.setToday('2027-08-01')
    const k2 = keyIn(await t.run('renew', '--serial', '1', '--reference', 'INV-2'))
    expect(await t.run('verify', k2)).toMatch(/covers 2 October 2027 – 1 October 2028/)
    // The firm changes its name: same dates, the new name, the old key withdrawn.
    t.setToday('2027-09-01')
    const replaced = await t.run('replace', '--serial', '2', '--firm', 'Renamed Firm LLP')
    expect(replaced).toMatch(/Licence 000003 for Renamed Firm LLP · 12 months · covers 2 October 2027 – 1 October 2028/)
    expect(replaced).toMatch(/Replaces licence 000002/)
    const k3 = keyIn(replaced)
    expect(await t.run('revoke', '--serial', '1', '--reason', 'refund requested')).toMatch(/Withdrew Licence 000001/)
    expect(await t.fails('revoke', '--serial', '1', '--reason', 'again')).toMatch(/already withdrawn/)
    expect(await t.run('show', '--serial', '3')).toContain(k3)
    expect(await t.run('show', '--serial', '2')).toMatch(/WITHDRAWN: replaced by 000003/)
    const list = await t.run('list')
    expect(list).toMatch(/000001 .* \[withdrawn: refund requested\]/)
    expect(list).toMatch(/000002 .* \[withdrawn: replaced by 000003\]/)
    expect(list).toMatch(/5 register lines · integrity verified/)

    const trustPath = join(t.home, 'public-keys.ts')
    await t.run('trust-file', '--write', trustPath)
    const trust = readFileSync(trustPath, 'utf8')
    const publicKey = /\n {2}0: '([A-Za-z0-9_-]{43})'\n/.exec(trust)?.[1] ?? ''
    expect(publicKey).toHaveLength(43)
    expect(trust).toContain("'0:1', // refund requested")
    expect(trust).toContain("'0:2' // replaced by 000003")

    // The app, built with that trust file.
    const at = (date: string, revoked = new Set<string>()) => makeService({ trusted: { 0: publicKey }, revoked, clock: clock(date) }).service
    const before = at('2027-09-02')
    before.activate(k1, partner)
    before.activate(k2, partner)
    expect(before.activate(k3, partner)).toMatchObject({ licensedTo: 'Renamed Firm LLP', newValidUntil: '2028-10-01' })
    const released = at('2027-09-02', new Set(['0:1', '0:2']))
    expect(codeOf(() => released.check(k2))).toBe('revoked')
    expect(released.activate(k3, partner).status).toMatchObject({ state: 'trial', pendingFrom: '2027-10-02', licensedTo: 'Renamed Firm LLP' })
  }, 120_000)

  it('starts a renewal paid after a lapse on the day it is issued, so the firm gets a full year', async () => {
    const t = tool()
    await t.run('init')
    await t.run('issue', '--firm', 'Late Payers Ltd')
    t.setToday('2028-01-15')
    const out = await t.run('renew', '--serial', '1')
    expect(out).toMatch(/licence ended on 1 October 2027 .* the new year starts on the issue date/)
    expect(out).toMatch(/covers 15 January 2028 – 14 January 2029/)
    expect(await t.run('renew', '--serial', '1', '--starts', '2027-10-02')).toMatch(/covers 2 October 2027 – 1 October 2028/)
  }, 60_000)

  it('makes clock reset keys for one PC only, and refuses what it can’t do', async () => {
    const t = tool()
    await t.run('init')
    await t.run('issue', '--firm', 'Clocks Ltd')
    expect(await t.fails('clock-reset', '--serial', '1')).toMatch(/add --machine/)
    expect(await t.fails('clock-reset', '--machine', 'ABCDE-FGHJK-MNPQ')).toMatch(/machine code isn’t valid/)
    expect(await t.fails('renew', '--serial', '9')).toMatch(/no licence 9/)
    expect(await t.fails('issue', '--firm', 'X')).toMatch(/--firm is required/)
    expect(await t.fails('issue', '--firm', 'Dates Ltd', '--issued', '2026-02-30')).toMatch(/YYYY-MM-DD/)
    expect(await t.fails('nonsense')).toMatch(/no "nonsense" command/)
    expect(await t.run('help')).toMatch(/trust-file/)
  }, 60_000)

  it('refuses to issue anything from a register edited by hand', async () => {
    const t = tool()
    await t.run('init')
    await t.run('issue', '--firm', 'Tidy Ltd')
    const p = join(t.home, 'register.jsonl')
    writeFileSync(p, readFileSync(p, 'utf8').replace('Tidy Ltd', 'Tidier Ltd'))
    expect(await t.fails('issue', '--firm', 'Another Ltd')).toMatch(/line 1 fails its integrity check/)
  }, 60_000)

  it('runs from the command line', () => {
    const out = execFileSync(process.execPath, [join(ROOT, 'node_modules/tsx/dist/cli.mjs'), join(ROOT, 'tools/licence-generator/cli.ts'), 'help'], {
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    })
    expect(out).toMatch(/AETERNA CRM licence tool/)
  }, 60_000)
})

describe('the HMRC block', () => {
  const SECRET = 'made-up-client-secret_0123456789abcdef'
  const asPublic = (raw: string) => publicKeyFromRaw(fromBase64Url(raw))

  it('is issued for a licence with its own signing key, opens with that key only, and never leaves the secret behind', async () => {
    const t = tool({ HMRC_PRODUCTION_SECRET: SECRET })
    await t.run('init')
    const k1 = keyIn(await t.run('issue', '--firm', 'Test Firm Ltd'))
    const publicKey = /'([A-Za-z0-9_-]{43})'/.exec(await t.run('public-key'))?.[1] ?? ''
    const trusted = (id: number) => (id === 0 ? asPublic(publicKey) : null)

    const out = await t.run('hmrc-secret', '--serial', '1', '--generation', '1')
    expect(out).toMatch(/^HMRC block, generation 1, for licence 000001 \(Test Firm Ltd\) · issued 2026-10-02/)
    expect(out).toMatch(/Settings → HMRC/)
    expect(out).toContain(`Licence key:\n${k1}\n`)
    expect(out).not.toContain(SECRET)
    const b1 = blockIn(out)
    expect(openHmrcBlock(b1, k1, trusted)).toMatchObject({ block: { serial: 1, generation: 1, secret: SECRET } })

    // verify names the licence and the generation, never the secret; an altered block fails.
    const verified = await t.run('verify', b1)
    expect(verified).toMatch(/Valid HMRC block, generation 1, for licence 000001 \(Test Firm Ltd\) · issued 2026-10-02/)
    expect(verified).not.toContain(SECRET)
    const at = b1.length - 3
    const altered = b1.slice(0, at) + (b1[at] === '0' ? '1' : '0') + b1.slice(at + 1)
    expect(await t.run('verify', altered)).toMatch(/^INVALID: this HMRC block/)

    // A renewal carries the same generation, bound to the new key; a new secret raises it; an older one is refused.
    t.setToday('2027-08-01')
    const k2 = keyIn(await t.run('renew', '--serial', '1'))
    const again = await t.run('hmrc-secret', '--serial', '2', '--generation', '1')
    expect(again).toMatch(/Generation 1 again: the same secret/)
    expect(openHmrcBlock(blockIn(again), k1, trusted)).toEqual({ problem: 'other_licence' })
    expect(openHmrcBlock(blockIn(again), k2, trusted)).toMatchObject({ block: { serial: 2, generation: 1, secret: SECRET } })
    const rotated = await t.run('hmrc-secret', '--serial', '2', '--generation', '2')
    expect(rotated).toMatch(/Generation 2 replaces generation 1/)
    expect(await t.fails('hmrc-secret', '--serial', '2', '--generation', '1')).toMatch(/already has an HMRC block of generation 2/)
    expect(await t.fails('hmrc-secret', '--serial', '2')).toMatch(/--generation is required/)
    expect(await t.fails('hmrc-secret', '--serial', '2', '--generation', '0')).toMatch(/--generation is required/)

    // A withdrawn licence gets no block.
    await t.run('revoke', '--serial', '1', '--reason', 'superseded')
    expect(await t.fails('hmrc-secret', '--serial', '1', '--generation', '2')).toMatch(/has been withdrawn \(superseded\)/)
    expect(await t.run('verify', b1)).toMatch(/Its licence is WITHDRAWN in the register: superseded/)

    const list = await t.run('list')
    expect(list).toMatch(/000002 {5}HMRC block generation 2, issued 2027-08-01 {2}Test Firm Ltd/)
    expect(readRegister(join(t.home, 'register.jsonl')).filter((r) => (r as { kind?: string }).kind === 'hmrc-secret')).toHaveLength(3)
    expect(nextSerial(readRegister(join(t.home, 'register.jsonl')), 0)).toBe(3)
    // Nothing the tool wrote holds the secret.
    expect(everything(t.home)).not.toContain(SECRET)
  }, 120_000)

  it('asks for the secret without echoing it, twice, and refuses what it can’t seal', async () => {
    const t = tool()
    await t.run('init')
    await t.run('issue', '--firm', 'Asked Ltd')
    expect(await t.fails('hmrc-secret', '--serial', '1', '--generation', '1')).toMatch(/no terminal to ask for the HMRC client secret/)
    const home = t.home
    const asked: string[] = []
    const answers = [SECRET, SECRET]
    const output: string[] = []
    const io = (replies: string[]) => ({
      env: { LICENCE_HOME: home, LICENCE_PASSPHRASE: 'integration test passphrase' },
      out: (text: string) => void output.push(text),
      ask: async (q: string) => {
        asked.push(q)
        return replies.shift() ?? ''
      },
      now: () => new Date('2026-10-02T10:00:00Z'),
      repoRoot: ROOT
    })
    expect(await runLicenceTool(['hmrc-secret', '--serial', '1', '--generation', '1'], io(answers))).toBe(0)
    expect(asked).toEqual(['Production client secret, from the HMRC Developer Hub (not shown): ', 'The same secret again: '])
    expect(output.join('\n')).not.toContain(SECRET)
    await expect(runLicenceTool(['hmrc-secret', '--serial', '1', '--generation', '1'], io([SECRET, 'something-else-entirely']))).rejects.toThrow(/didn’t match/)
    await expect(runLicenceTool(['hmrc-secret', '--serial', '1', '--generation', '1'], io(['has spaces in it', 'has spaces in it']))).rejects.toThrow(/no spaces.*Nothing was issued/)
    expect(await t.fails('hmrc-secret', '--serial', '9', '--generation', '1')).toMatch(/no licence 9/)
  }, 120_000)

  it('signs with the development key under --dev, which a copy run from source trusts', async () => {
    const t = tool({ LICENCE_PASSPHRASE: '', HMRC_PRODUCTION_SECRET: SECRET })
    const key = keyIn(await t.run('issue', '--dev', '--firm', 'Made Up Accountants Ltd'))
    const out = await t.run('hmrc-secret', '--dev', '--serial', '1', '--generation', '1')
    expect(out).toMatch(/^DEVELOPMENT KEY[\s\S]*HMRC block, generation 1, for licence 15\/000001 \(Made Up Accountants Ltd\)/)
    const block = blockIn(out)
    expect(openHmrcBlock(block, key, (id) => (id === DEVELOPMENT_KEY_ID ? asPublic(DEVELOPMENT_PUBLIC_KEY) : null))).toMatchObject({ block: { generation: 1, secret: SECRET } })
    expect(await t.run('verify', block)).toMatch(/DEVELOPMENT KEY[\s\S]*Valid HMRC block, generation 1, for licence 15\/000001/)
    expect(await t.fails('hmrc-secret', '--serial', '1', '--generation', '1')).toMatch(/no licence 1 in the register/)
    expect(everything(t.home)).not.toContain(SECRET)
  }, 60_000)
})

describe('the development key', () => {
  it('is committed with a matching public key, and never written into the trust file', async () => {
    const file = JSON.parse(readFileSync(join(ROOT, DEVELOPMENT_KEY_FILE), 'utf8')) as { keyId: number; privateKeyPkcs8: string; publicKey: string }
    const priv = createPrivateKey({ key: Buffer.from(file.privateKeyPkcs8, 'base64'), format: 'der', type: 'pkcs8' })
    expect(toBase64Url(rawPublicKey(priv))).toBe(DEVELOPMENT_PUBLIC_KEY)
    expect(file).toMatchObject({ keyId: DEVELOPMENT_KEY_ID, publicKey: DEVELOPMENT_PUBLIC_KEY })
    expect(existsSync(join(ROOT, DEVELOPMENT_KEY_FILE.replace('development-signing-key.json', 'README.md')))).toBe(true)
    const t = tool()
    await t.run('init')
    expect(await t.run('trust-file')).not.toContain(DEVELOPMENT_PUBLIC_KEY)
    expect(await t.fails('trust-file', '--dev')).toMatch(/doesn’t take --dev/)
  }, 60_000)

  it('signs test keys with --dev, in a register of their own, that only a copy run from source accepts', async () => {
    const t = tool({ LICENCE_PASSPHRASE: '' })
    const out = await t.run('issue', '--dev', '--firm', 'Made Up Accountants Ltd')
    expect(out).toMatch(/^DEVELOPMENT KEY: accepted only by copies of AETERNA CRM run from source/)
    expect(out).toMatch(/Licence 15\/000001 for Made Up Accountants Ltd/)
    expect(existsSync(join(t.home, 'development', 'register.jsonl'))).toBe(true)
    expect(existsSync(join(t.home, 'register.jsonl'))).toBe(false)
    const key = keyIn(out)
    expect(await t.run('verify', key)).toMatch(/DEVELOPMENT KEY[\s\S]*Valid licence 15\/000001/)
    expect(await t.fails('issue', '--dev', '--key-id', '0', '--firm', 'X Ltd')).toMatch(/leave out --key-id/)
    const developmentKey = { id: DEVELOPMENT_KEY_ID, publicKey: DEVELOPMENT_PUBLIC_KEY }
    const installed = makeService({ trusted: {}, developmentKey, development: false }).service
    expect(codeOf(() => installed.check(key))).toBe('development_key')
    const fromSource = makeService({ trusted: { [DEVELOPMENT_KEY_ID]: DEVELOPMENT_PUBLIC_KEY }, developmentKey, development: true }).service
    expect(fromSource.activate(key, partner).status).toMatchObject({ state: 'licensed', licensedTo: 'Made Up Accountants Ltd' })
  })
})

describe('public-keys.ts', () => {
  it('is exactly what trust-file writes, holds only public keys, and never the development key', () => {
    const trusted = Object.entries(TRUSTED_KEYS).map(([keyId, publicKey]) => ({ keyId: Number(keyId), publicKey }))
    expect(trusted.length).toBeGreaterThan(0) // the vendor ran init on 27 October 2026 (signing key 0)
    for (const k of trusted) {
      expect(k.publicKey).toMatch(/^[A-Za-z0-9_-]{43}$/) // a 32-byte Ed25519 public key, base64url
      expect(k.keyId).not.toBe(DEVELOPMENT_KEY_ID)
      expect(k.publicKey).not.toBe(DEVELOPMENT_PUBLIC_KEY)
    }
    expect(readFileSync(join(ROOT, TRUST_FILE), 'utf8')).toBe(trustFileText(trusted, new Map([...REVOKED].map((id) => [id, readFileSync(join(ROOT, TRUST_FILE), 'utf8').match(new RegExp(`'${id}',? // (.*)`))?.[1] ?? '']))))
  })
})
