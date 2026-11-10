/**
 * HMRC's configuration and its settings group (P8.1; 07 §25.3, §26.5,
 * §26.6): the two environments as separate profiles, the pinned versions,
 * the scopes asked for up front, and the client secrets sealed in `*_enc`
 * keys that no read returns. Made-up credentials; nothing reaches the network.
 */
import { createPrivateKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  acceptHeader,
  AGENT_AUTHORISATION_SCOPES,
  apiAvailableIn,
  FALLBACK_REDIRECT_URIS,
  HMRC_APIS,
  HMRC_PROFILES,
  PRODUCTION_SUBSCRIBED_TO_INCOME_TAX,
  REDIRECT_URI,
  scopesFor
} from '@main/integrations/hmrc/config'
import {
  clientId,
  clientSecret,
  currentEnvironment,
  enterLicenceSecret,
  GROUP,
  KEYS,
  readSettings,
  saveSettings,
  SEALED_CLIENT_SECRET,
  storedGeneration,
  type LicenceContext
} from '@main/integrations/hmrc/settings'
import { getSetting, setSetting, settingsInGroup } from '@main/db/settings'
import { DEVELOPMENT_KEY_ID, DEVELOPMENT_PUBLIC_KEY } from '@main/licence/dev-key'
import { isEncryptedValue } from '@main/security/field-crypto'
import { DEVELOPMENT_KEY_FILE } from '../../../../tools/licence-generator/commands'
import { issueHmrcSecret, issueKey } from '../../../../tools/licence-generator/issue'
import { actorFor, createTestDb } from '../../../helpers/db'
import { vendor } from '../../licence/helpers'

const NOW = new Date('2026-11-08T10:00:00Z')
const SANDBOX_SECRET = 'made-up-sandbox-secret-0123456789'
const PRODUCTION_SECRET = 'made-up-production-secret-9876543210'
/** A development build, the only one that takes a typed production secret. */
const DEV = { development: true }

describe('the two environments', () => {
  it('are separate profiles, each on its own hosts', () => {
    expect(HMRC_PROFILES.sandbox).toMatchObject({
      environment: 'sandbox',
      apiBase: 'https://test-api.service.hmrc.gov.uk',
      authorizeUrl: 'https://test-www.tax.service.gov.uk/oauth/authorize',
      tokenUrl: 'https://test-api.service.hmrc.gov.uk/oauth/token'
    })
    expect(HMRC_PROFILES.production).toMatchObject({
      environment: 'production',
      apiBase: 'https://api.service.hmrc.gov.uk',
      authorizeUrl: 'https://www.tax.service.gov.uk/oauth/authorize',
      tokenUrl: 'https://api.service.hmrc.gov.uk/oauth/token'
    })
    const hosts = (p: (typeof HMRC_PROFILES)['sandbox']): string[] => [p.apiBase, p.authorizeUrl, p.tokenUrl].map((u) => new URL(u).host)
    for (const h of hosts(HMRC_PROFILES.production)) expect(hosts(HMRC_PROFILES.sandbox)).not.toContain(h)
  })

  it('redirect to the registered 8095 only, until the fallbacks are registered (A3)', () => {
    expect(REDIRECT_URI).toBe('http://localhost:8095/hmrc-callback')
    for (const p of Object.values(HMRC_PROFILES)) expect(p.redirectUris).toEqual([REDIRECT_URI])
    expect(FALLBACK_REDIRECT_URIS.map((u) => new URL(u).port)).toEqual(['8096', '8097', '8098', '8099'])
  })

  it('pin one version per API in the Accept header', () => {
    expect(acceptHeader('agent-authorisation')).toBe('application/vnd.hmrc.2.0+json')
    expect(acceptHeader('vat')).toBe('application/vnd.hmrc.1.0+json')
    expect(acceptHeader('check-vat-number')).toBe('application/vnd.hmrc.2.0+json')
    expect(acceptHeader('obligations')).toBe('application/vnd.hmrc.3.0+json')
    expect(acceptHeader('individual-calculations')).toBe('application/vnd.hmrc.8.0+json')
    for (const spec of Object.values(HMRC_APIS)) expect(spec.version).toMatch(/^\d+\.\d+$/)
  })

  it('keep the test APIs to the sandbox, but Hello World in both', () => {
    expect(apiAvailableIn('test-fraud-prevention-headers', 'production')).toBe(false)
    expect(apiAvailableIn('create-test-user', 'production')).toBe(false)
    expect(apiAvailableIn('test-fraud-prevention-headers', 'sandbox')).toBe(true)
    expect(apiAvailableIn('hello', 'production')).toBe(true)
    expect(apiAvailableIn('vat', 'production')).toBe(true)
  })
})

describe('the scopes asked for up front', () => {
  const R1 = ['read:vat', 'write:vat', 'read:sent-invitations', 'write:sent-invitations', 'write:cancel-invitations', 'read:check-relationship', 'write:relationships', 'hello']

  it('are VAT, the five Agent Authorisation scopes and hello', () => {
    expect(AGENT_AUTHORISATION_SCOPES).toHaveLength(5)
    expect(HMRC_PROFILES.production.scopes).toEqual(R1)
  })

  it('add Income Tax in the sandbox, and in production only once the application is subscribed', () => {
    expect(HMRC_PROFILES.sandbox.scopes).toEqual([...R1, 'read:self-assessment'])
    expect(PRODUCTION_SUBSCRIBED_TO_INCOME_TAX).toBe(false)
    expect(scopesFor('production')).not.toContain('read:self-assessment')
    expect(scopesFor('production', true)).toEqual([...R1, 'read:self-assessment'])
    for (const p of Object.values(HMRC_PROFILES)) expect(new Set(p.scopes).size).toBe(p.scopes.length)
  })
})

describe('the HMRC settings group', () => {
  it('starts in the sandbox with nothing saved', () => {
    const { db } = createTestDb()
    expect(currentEnvironment(db)).toBe('sandbox')
    expect(readSettings(db, actorFor('partner'))).toEqual({
      environment: 'sandbox',
      sandbox: { clientId: null, clientSecret: { set: false, hint: null }, changedAt: null },
      production: { clientId: null, clientSecret: { set: false, hint: null }, changedAt: null },
      canChange: true
    })
    expect(readSettings(db, actorFor('manager')).canChange).toBe(false)
  })

  it('seals each secret in an *_enc key, under its own environment’s context', () => {
    const { db } = createTestDb()
    saveSettings(db, actorFor('partner'), { sandboxClientId: 'sandboxClientId01', sandboxClientSecret: SANDBOX_SECRET, productionClientId: 'productionClientId01', productionClientSecret: PRODUCTION_SECRET }, NOW, DEV)
    const stored = settingsInGroup(db, GROUP)
    for (const key of [KEYS.sandboxClientSecret, KEYS.productionClientSecret]) {
      expect(key.endsWith('_enc')).toBe(true)
      expect(isEncryptedValue(stored[key])).toBe(true)
    }
    expect(JSON.stringify(stored)).not.toContain(SANDBOX_SECRET)
    expect(JSON.stringify(stored)).not.toContain(PRODUCTION_SECRET)
    expect(SEALED_CLIENT_SECRET.sandbox).not.toBe(SEALED_CLIENT_SECRET.production)
    expect(clientSecret(db, 'sandbox')).toBe(SANDBOX_SECRET)
    expect(clientSecret(db, 'production')).toBe(PRODUCTION_SECRET)
    expect(clientId(db, 'production')).toBe('productionClientId01')
    // A sealed value copied into the other environment's key doesn't open there.
    setSetting(db, GROUP, KEYS.productionClientSecret, stored[KEYS.sandboxClientSecret])
    expect(clientSecret(db, 'production')).toBeNull()
  })

  it('never returns a sealed value or a secret from a read', () => {
    const { db } = createTestDb()
    saveSettings(db, actorFor('partner'), { sandboxClientSecret: SANDBOX_SECRET, productionClientSecret: PRODUCTION_SECRET }, NOW, DEV)
    const sealed = [getSetting<string>(db, GROUP, KEYS.sandboxClientSecret), getSetting<string>(db, GROUP, KEYS.productionClientSecret)]
    for (const read of [readSettings(db, actorFor('partner')), readSettings(db, actorFor('partner'), { development: true })]) {
      const json = JSON.stringify(read)
      expect(json).not.toContain(SANDBOX_SECRET)
      expect(json).not.toContain(PRODUCTION_SECRET)
      for (const s of sealed) expect(json).not.toContain(s)
      expect(json).not.toMatch(/v\d+:/)
    }
    expect(readSettings(db, actorFor('partner')).sandbox.clientSecret).toEqual({ set: true, hint: null })
    expect(readSettings(db, actorFor('partner'), { development: true }).sandbox.clientSecret).toEqual({ set: true, hint: '…6789' })
  })

  it('records the change with the secrets only as fingerprints', () => {
    const { db } = createTestDb()
    saveSettings(db, actorFor('partner'), { sandboxClientSecret: SANDBOX_SECRET }, NOW)
    const rows = db.prepare("SELECT * FROM audit_log WHERE action = 'hmrc.settings'").all() as Array<Record<string, unknown>>
    expect(rows).toHaveLength(1)
    const json = JSON.stringify(rows)
    expect(json).not.toContain(SANDBOX_SECRET)
    expect(json).not.toContain(String(getSetting<string>(db, GROUP, KEYS.sandboxClientSecret)))
    expect(json).toContain('[sealed ')
    // A save that sends nothing records nothing.
    saveSettings(db, actorFor('partner'), {}, NOW)
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'hmrc.settings'").get()).toEqual({ n: 1 })
  })

  it('switches environment and clears a secret, for partners only', () => {
    const { db } = createTestDb()
    saveSettings(db, actorFor('partner'), { productionClientSecret: PRODUCTION_SECRET }, NOW, DEV)
    expect(saveSettings(db, actorFor('partner'), { environment: 'production' }, NOW).environment).toBe('production')
    expect(currentEnvironment(db)).toBe('production')
    expect(saveSettings(db, actorFor('partner'), { productionClientSecret: null }, NOW).production.clientSecret.set).toBe(false)
    expect(() => saveSettings(db, actorFor('manager'), { environment: 'sandbox' }, NOW)).toThrow(/partner/)
    expect(() => saveSettings(db, actorFor('staff'), { sandboxClientSecret: SANDBOX_SECRET }, NOW)).toThrow(/partner/)
    expect(currentEnvironment(db)).toBe('production')
  })

  it('refuses an environment or a value that cannot be one', () => {
    const { db } = createTestDb()
    expect(() => saveSettings(db, actorFor('partner'), { environment: 'staging' as never }, NOW)).toThrow(/sandbox or production/)
    expect(() => saveSettings(db, actorFor('partner'), { sandboxClientSecret: 'has spaces in it' }, NOW)).toThrow(/doesn’t look like/)
    expect(() => saveSettings(db, actorFor('partner'), { sandboxClientId: 'x' }, NOW)).toThrow(/doesn’t look like/)
    expect(settingsInGroup(db, GROUP)).toEqual({})
  })
})

describe('the production secret delivered with the licence', () => {
  const FIRST = 'made-up-licence-secret-generation-one'
  const SECOND = 'made-up-licence-secret-generation-two'
  const v = vendor(0)
  const licenceKey = v.key({ serial: 7001, issuedOn: '2026-11-08' })
  const packaged: LicenceContext = { licenceKey, packaged: true, trustedKeys: { 0: v.publicKey } }
  const block = (generation: number, secret: string, key = licenceKey, privateKey = v.privateKey): string =>
    issueHmrcSecret({ privateKey, licenceKey: key, generation, issuedOn: '2026-11-08', secret })
  const audits = (db: ReturnType<typeof createTestDb>['db']): Array<Record<string, unknown>> =>
    db.prepare("SELECT * FROM audit_log WHERE action = 'hmrc.licence_secret' ORDER BY id").all() as Array<Record<string, unknown>>

  it('replaces the saved secret with a newer generation, sealed, and audits it as a fingerprint', () => {
    const { db } = createTestDb()
    const first = enterLicenceSecret(db, actorFor('partner'), block(1, FIRST), packaged, NOW)
    expect(first.outcome).toBe('replaced')
    expect(first.generation).toBe(1)
    expect(clientSecret(db, 'production')).toBe(FIRST)
    expect(storedGeneration(db)).toBe(1)
    expect(first.settings.production.changedAt).toBe(NOW.toISOString())
    expect(isEncryptedValue(getSetting(db, GROUP, KEYS.productionClientSecret))).toBe(true)
    // A rotation at the Developer Hub: the next generation, delivered with the same key, retyped.
    const text = block(2, SECOND)
    const later = new Date('2027-02-01T09:30:00Z')
    const second = enterLicenceSecret(db, actorFor('partner'), `  ${text.toLowerCase().replace(/-/g, ' ')}\n`, packaged, later)
    expect(second).toMatchObject({ outcome: 'replaced', generation: 2 })
    // The card's "last changed" is the rotation's instant; the sandbox's is never set.
    expect(getSetting(db, GROUP, KEYS.productionSecretChangedAt)).toBe(later.toISOString())
    expect(readSettings(db, actorFor('manager')).production.changedAt).toBe(later.toISOString())
    expect(second.settings.sandbox.changedAt).toBeNull()
    expect(clientSecret(db, 'production')).toBe(SECOND)
    expect(getSetting(db, GROUP, KEYS.productionSecretGeneration)).toBe(2)
    const rows = audits(db)
    expect(rows).toHaveLength(2)
    const json = JSON.stringify(rows)
    for (const s of [FIRST, SECOND, text, String(getSetting(db, GROUP, KEYS.productionClientSecret))]) expect(json).not.toContain(s)
    expect(json).toContain('[sealed ')
    // The sandbox's credentials are left alone.
    expect(clientSecret(db, 'sandbox')).toBeNull()
  })

  it('leaves the secret as it is for the same generation, as a renewal delivers it again', () => {
    const { db } = createTestDb()
    enterLicenceSecret(db, actorFor('partner'), block(3, FIRST), packaged, NOW)
    const sealed = getSetting(db, GROUP, KEYS.productionClientSecret)
    // The renewal's key, a new licence, carries the same generation bound to it.
    const renewal = v.key({ serial: 7002, issuedOn: '2027-11-01' })
    const same = enterLicenceSecret(db, actorFor('partner'), block(3, FIRST, renewal), { ...packaged, licenceKey: renewal }, new Date('2027-11-01T09:00:00Z'))
    expect(same.outcome).toBe('same')
    // Nothing changed, so neither did the instant.
    expect(same.settings.production.changedAt).toBe(NOW.toISOString())
    expect(getSetting(db, GROUP, KEYS.productionClientSecret)).toBe(sealed)
    expect(audits(db)).toHaveLength(1)
    // Cleared since, the same generation puts it back.
    saveSettings(db, actorFor('partner'), { productionClientSecret: null }, NOW)
    expect(enterLicenceSecret(db, actorFor('partner'), block(3, FIRST), packaged, NOW).outcome).toBe('replaced')
    expect(clientSecret(db, 'production')).toBe(FIRST)
  })

  it('refuses a stale block, and leaves the newer secret in place', () => {
    const { db } = createTestDb()
    enterLicenceSecret(db, actorFor('partner'), block(5, SECOND), packaged, NOW)
    expect(() => enterLicenceSecret(db, actorFor('partner'), block(4, FIRST), packaged, NOW)).toThrow(
      'That HMRC block is an older one (generation 4); this practice already has generation 5. Enter the newest block Bitopi sent, or ask Bitopi to send it again.'
    )
    // Clearing the secret doesn't let an older one back in.
    saveSettings(db, actorFor('partner'), { productionClientSecret: null }, NOW)
    expect(() => enterLicenceSecret(db, actorFor('partner'), block(4, FIRST), packaged, NOW)).toThrow(/older one/)
    expect(storedGeneration(db)).toBe(5)
    expect(audits(db)).toHaveLength(1)
  })

  it('refuses another licence’s block, a forged one, and one with no licence key to open it', () => {
    const { db } = createTestDb()
    const other = v.key({ serial: 7099, issuedOn: '2026-11-08' })
    expect(() => enterLicenceSecret(db, actorFor('partner'), block(1, FIRST, other), packaged, NOW)).toThrow(/goes with another licence key/)
    // Signed by a stranger for this very key.
    const stranger = vendor(0)
    expect(() => enterLicenceSecret(db, actorFor('partner'), block(1, FIRST, licenceKey, stranger.privateKey), packaged, NOW)).toThrow(/wasn’t issued by Bitopi/)
    // Changed after signing.
    const text = block(1, FIRST).replace(/-/g, '')
    const changed = text.slice(0, 20) + (text[20] === 'A' ? 'B' : 'A') + text.slice(21)
    expect(() => enterLicenceSecret(db, actorFor('partner'), changed, packaged, NOW)).toThrow(/wasn’t issued by Bitopi|won’t open/)
    expect(() => enterLicenceSecret(db, actorFor('partner'), 'not a block at all', packaged, NOW)).toThrow(/isn’t an HMRC block/)
    expect(() => enterLicenceSecret(db, actorFor('partner'), '', packaged, NOW)).toThrow(/Paste the HMRC block/)
    expect(() => enterLicenceSecret(db, actorFor('partner'), block(1, FIRST), { ...packaged, licenceKey: null }, NOW)).toThrow(/Enter your licence key/)
    expect(() => enterLicenceSecret(db, actorFor('manager'), block(1, FIRST), packaged, NOW)).toThrow(/partner/)
    expect(clientSecret(db, 'production')).toBeNull()
    expect(audits(db)).toHaveLength(0)
  })

  it('trusts the development key only in a copy run from source', () => {
    const { db } = createTestDb()
    const file = JSON.parse(readFileSync(join(process.cwd(), DEVELOPMENT_KEY_FILE), 'utf8')) as { privateKeyPkcs8: string }
    const devPrivate = createPrivateKey({ key: Buffer.from(file.privateKeyPkcs8, 'base64'), format: 'der', type: 'pkcs8' })
    const issue = { type: 'term', term: { unit: 'months', amount: 12 }, issuedOn: '2026-11-08', machine: null, firm: 'Made Up Accountants Ltd' } as const
    const devKey = issueKey({ ...issue, privateKey: devPrivate, keyId: DEVELOPMENT_KEY_ID, serial: 31 })
    const devBlock = block(1, FIRST, devKey, devPrivate)
    // An installed copy never trusts id 15, even if a published list named it.
    const listed = { 0: v.publicKey, [DEVELOPMENT_KEY_ID]: DEVELOPMENT_PUBLIC_KEY }
    expect(() => enterLicenceSecret(db, actorFor('partner'), devBlock, { licenceKey: devKey, packaged: true, trustedKeys: listed }, NOW)).toThrow(/wasn’t issued by Bitopi/)
    expect(clientSecret(db, 'production')).toBeNull()
    // A copy run from source does.
    expect(enterLicenceSecret(db, actorFor('partner'), devBlock, { licenceKey: devKey, packaged: false, trustedKeys: { 0: v.publicKey } }, NOW).outcome).toBe('replaced')
    expect(clientSecret(db, 'production')).toBe(FIRST)
    // A throwaway key claiming id 15 is still refused there.
    const pretender = vendor(DEVELOPMENT_KEY_ID)
    const pretenderKey = pretender.key({ serial: 32, issuedOn: '2026-11-08' })
    expect(() =>
      enterLicenceSecret(db, actorFor('partner'), block(2, SECOND, pretenderKey, pretender.privateKey), { licenceKey: pretenderKey, packaged: false, trustedKeys: {} }, NOW)
    ).toThrow(/wasn’t issued by Bitopi/)
  })

  it('returns neither the secret nor the block', () => {
    const { db } = createTestDb()
    const text = block(1, FIRST)
    const result = enterLicenceSecret(db, actorFor('partner'), text, packaged, NOW, DEV)
    const sealed = String(getSetting(db, GROUP, KEYS.productionClientSecret))
    for (const read of [result, readSettings(db, actorFor('partner')), readSettings(db, actorFor('partner'), DEV)]) {
      const json = JSON.stringify(read)
      for (const s of [FIRST, text, text.replace(/-/g, ''), sealed]) expect(json).not.toContain(s)
    }
    expect(result.settings.production.clientSecret).toEqual({ set: true, hint: '…-one' })
  })

  it('takes a typed production secret in a development build only', () => {
    const { db } = createTestDb()
    expect(() => saveSettings(db, actorFor('partner'), { productionClientSecret: PRODUCTION_SECRET }, NOW)).toThrow(/comes with your licence/)
    expect(() => saveSettings(db, actorFor('partner'), { productionClientSecret: PRODUCTION_SECRET }, NOW, { development: false })).toThrow(/comes with your licence/)
    expect(clientSecret(db, 'production')).toBeNull()
    // The sandbox's is typed in any build.
    saveSettings(db, actorFor('partner'), { sandboxClientSecret: SANDBOX_SECRET }, NOW)
    expect(clientSecret(db, 'sandbox')).toBe(SANDBOX_SECRET)
    // In a development build a typed secret replaces a block's, and any block replaces it in turn.
    enterLicenceSecret(db, actorFor('partner'), block(2, FIRST), packaged, NOW)
    saveSettings(db, actorFor('partner'), { productionClientSecret: PRODUCTION_SECRET }, NOW, DEV)
    expect(clientSecret(db, 'production')).toBe(PRODUCTION_SECRET)
    expect(storedGeneration(db)).toBeNull()
    // The licence didn't supply a typed secret, so the card has no date to give.
    expect(readSettings(db, actorFor('partner')).production.changedAt).toBeNull()
    expect(enterLicenceSecret(db, actorFor('partner'), block(1, SECOND), packaged, NOW).outcome).toBe('replaced')
    expect(clientSecret(db, 'production')).toBe(SECOND)
  })
})
