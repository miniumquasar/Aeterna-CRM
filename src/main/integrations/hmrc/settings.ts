/**
 * Settings → HMRC, as stored (07 §26.5, §26.6; C7.1): which environment the
 * practice works in, and each environment's application credentials, the
 * client id in the clear and the client secret sealed with field-crypto in
 * an `*_enc` key (recorded in the audit log only as a fingerprint). All in
 * the settings table under the 'hmrc' group, in the pattern of the Companies
 * House settings (src/main/integrations/companies-house/settings.ts).
 *
 * No read returns a sealed value: `readSettings` says whether a secret is
 * saved and, in a development build only, its last four characters
 * (§26.6). The opened secret is for the main process's token calls only
 * (`clientSecret`). Under OD-32 (a) the production secret will arrive with
 * the licence (P8.1a); until then both are entered here by a partner.
 */
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { changedFields, recordChange } from '../../access/audit'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { invalid } from '../../ipc/errors'
import { decryptField, encryptField } from '../../security/field-crypto'
import { HMRC_ENVIRONMENTS, isHmrcEnvironment, type HmrcEnvironment } from './config'

export const GROUP = 'hmrc'

/** The field-crypto context each environment's client secret is sealed with. */
export const SEALED_CLIENT_SECRET: Readonly<Record<HmrcEnvironment, string>> = {
  sandbox: 'hmrc.sandbox.client_secret',
  production: 'hmrc.production.client_secret'
}

export const KEYS = {
  environment: 'environment',
  sandboxClientId: 'sandbox_client_id',
  sandboxClientSecret: 'sandbox_client_secret_enc',
  productionClientId: 'production_client_id',
  productionClientSecret: 'production_client_secret_enc'
} as const

const idKey = (env: HmrcEnvironment): string => (env === 'sandbox' ? KEYS.sandboxClientId : KEYS.productionClientId)
const secretKey = (env: HmrcEnvironment): string => (env === 'sandbox' ? KEYS.sandboxClientSecret : KEYS.productionClientSecret)

export interface HmrcCredentialsView {
  clientId: string | null
  clientSecret: { set: boolean; hint: string | null }
}

export interface HmrcSettings {
  environment: HmrcEnvironment
  sandbox: HmrcCredentialsView
  production: HmrcCredentialsView
  /** Only a partner changes the HMRC settings. */
  canChange: boolean
}

export interface HmrcSettingsInput {
  environment?: HmrcEnvironment
  sandboxClientId?: string | null
  sandboxClientSecret?: string | null
  productionClientId?: string | null
  productionClientSecret?: string | null
}

export interface ReadOptions {
  /** A development build shows a saved secret's last four characters; a packaged one never does. */
  development?: boolean
}

/** The environment in use; the sandbox until a partner chooses production. */
export function currentEnvironment(db: Db): HmrcEnvironment {
  const v = getSetting<unknown>(db, GROUP, KEYS.environment)
  return isHmrcEnvironment(v) ? v : 'sandbox'
}

const text = (db: Db, key: string): string | null => {
  const v = getSetting<string | null>(db, GROUP, key)
  return typeof v === 'string' && v ? v : null
}

/** The environment's client id, or null. */
export const clientId = (db: Db, env: HmrcEnvironment): string | null => text(db, idKey(env))

/** The environment's client secret, opened, for the main process's token calls only; null when none is saved or it won't open. */
export function clientSecret(db: Db, env: HmrcEnvironment): string | null {
  const stored = text(db, secretKey(env))
  if (!stored) return null
  try {
    return decryptField(stored, SEALED_CLIENT_SECRET[env])
  } catch {
    // Sealed under another database key (a restore from another PC): as good as no secret.
    return null
  }
}

function view(db: Db, env: HmrcEnvironment, development: boolean): HmrcCredentialsView {
  const secret = clientSecret(db, env)
  const hint = development && secret ? (secret.length >= 8 ? `…${secret.slice(-4)}` : '…') : null
  return { clientId: clientId(db, env), clientSecret: { set: secret !== null, hint } }
}

export function readSettings(db: Db, actor: Actor | null, options: ReadOptions = {}): HmrcSettings {
  const development = options.development === true
  return {
    environment: currentEnvironment(db),
    sandbox: view(db, 'sandbox', development),
    production: view(db, 'production', development),
    canChange: !!actor && roleAtLeast(actor.role, 'partner')
  }
}

const ID_SHAPE = /^[A-Za-z0-9_-]{8,100}$/
const SECRET_SHAPE = /^[A-Za-z0-9_\-+/=.]{8,200}$/

function cleanValue(value: unknown, field: string, what: string, shape: RegExp): string {
  if (typeof value !== 'string' || !value.trim()) throw invalid(`Enter ${what}.`, field)
  const v = value.trim()
  if (!shape.test(v)) throw invalid(`That doesn’t look like ${what}: letters, digits and a few symbols, with no spaces.`, field)
  return v
}

const FIELD_WORDS: Record<string, string> = {
  environment: 'the environment',
  sandbox_client_id: 'the sandbox client ID',
  sandbox_client_secret_enc: 'the sandbox client secret',
  production_client_id: 'the production client ID',
  production_client_secret_enc: 'the production client secret'
}

function snapshot(db: Db): Record<string, unknown> {
  return {
    environment: currentEnvironment(db),
    sandbox_client_id: text(db, KEYS.sandboxClientId),
    sandbox_client_secret_enc: text(db, KEYS.sandboxClientSecret),
    production_client_id: text(db, KEYS.productionClientId),
    production_client_secret_enc: text(db, KEYS.productionClientSecret)
  }
}

/**
 * Saves what the screen sent (left out: kept; null or '' clears), recording
 * the change with the secrets only as fingerprints. Partners only; the
 * re-entered password for a switch of environment is the handler's (P8.6).
 */
export function saveSettings(db: Db, actor: Actor, input: HmrcSettingsInput | undefined, now: Date, options: ReadOptions = {}): HmrcSettings {
  if (!roleAtLeast(actor.role, 'partner')) throw invalid('Only a partner can change the HMRC settings.')
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const before = snapshot(db)
  const after = { ...before }
  if ('environment' in body) {
    if (!isHmrcEnvironment(body.environment)) throw invalid('Choose the sandbox or production.', 'environment')
    after.environment = body.environment
  }
  for (const env of HMRC_ENVIRONMENTS) {
    const idField = `${env}ClientId`
    const secretField = `${env}ClientSecret`
    const label = env === 'sandbox' ? 'the sandbox' : 'the production'
    if (idField in body) {
      const v = body[idField]
      after[idKey(env)] = v === null || v === '' ? null : cleanValue(v, idField, `${label} client ID`, ID_SHAPE)
    }
    if (secretField in body) {
      const v = body[secretField]
      after[secretKey(env)] = v === null || v === '' ? null : encryptField(cleanValue(v, secretField, `${label} client secret`, SECRET_SHAPE), SEALED_CLIENT_SECRET[env])
    }
  }
  const diff = changedFields(before, after)
  const changed = Object.keys(diff)
  if (changed.length) {
    db.transaction(() => {
      for (const k of changed) setSetting(db, GROUP, k, after[k], actor.id)
      recordChange(
        db,
        actor,
        {
          action: 'hmrc.settings',
          entity: 'settings',
          entityId: GROUP,
          summary: `Changed HMRC settings: ${changed.map((k) => FIELD_WORDS[k] ?? k).join(', ')}`,
          before: Object.fromEntries(changed.map((k) => [k, before[k]])),
          after: Object.fromEntries(changed.map((k) => [k, after[k]]))
        },
        now
      )
    })()
  }
  return readSettings(db, actor, options)
}
