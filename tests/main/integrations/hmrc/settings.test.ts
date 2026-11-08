/**
 * HMRC's configuration and its settings group (P8.1; 07 §25.3, §26.5,
 * §26.6): the two environments as separate profiles, the pinned versions,
 * the scopes asked for up front, and the client secrets sealed in `*_enc`
 * keys that no read returns. Made-up credentials; nothing reaches the network.
 */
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
import { clientId, clientSecret, currentEnvironment, GROUP, KEYS, readSettings, saveSettings, SEALED_CLIENT_SECRET } from '@main/integrations/hmrc/settings'
import { getSetting, setSetting, settingsInGroup } from '@main/db/settings'
import { isEncryptedValue } from '@main/security/field-crypto'
import { actorFor, createTestDb } from '../../../helpers/db'

const NOW = new Date('2026-11-08T10:00:00Z')
const SANDBOX_SECRET = 'made-up-sandbox-secret-0123456789'
const PRODUCTION_SECRET = 'made-up-production-secret-9876543210'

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
      sandbox: { clientId: null, clientSecret: { set: false, hint: null } },
      production: { clientId: null, clientSecret: { set: false, hint: null } },
      canChange: true
    })
    expect(readSettings(db, actorFor('manager')).canChange).toBe(false)
  })

  it('seals each secret in an *_enc key, under its own environment’s context', () => {
    const { db } = createTestDb()
    saveSettings(db, actorFor('partner'), { sandboxClientId: 'sandboxClientId01', sandboxClientSecret: SANDBOX_SECRET, productionClientId: 'productionClientId01', productionClientSecret: PRODUCTION_SECRET }, NOW)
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
    saveSettings(db, actorFor('partner'), { sandboxClientSecret: SANDBOX_SECRET, productionClientSecret: PRODUCTION_SECRET }, NOW)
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
    saveSettings(db, actorFor('partner'), { productionClientSecret: PRODUCTION_SECRET }, NOW)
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
