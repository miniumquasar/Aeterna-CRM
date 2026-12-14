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
 * (`clientSecret`).
 *
 * Under OD-32 (a) the production secret arrives with the licence, as an HMRC
 * block (`04_TRD.md` §9.13; src/main/licence/format.ts): a partner enters it
 * (`enterLicenceSecret`), it is opened against the current licence key and
 * the trusted signing keys, and its secret is sealed here with its
 * generation, so a later block replaces it, the same one leaves it and an
 * older one is refused. A partner types the production secret only in a
 * development build; the sandbox's is always typed.
 *
 * The feed setting `hmrc.feedsDeadlines` (OD-47; 07 §27.1, §28; P8.63a) is
 * kept here too, with the basis it was set on and the time it last went
 * back to `off`; sync/facts.ts reads it, moves it on (with the sign-off) and
 * keeps the pilot list. A switch of environment returns it to `off` here, in
 * the same audited change (§28 *Sandbox and production mixed up*).
 */
import type { KeyObject } from 'node:crypto'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { changedFields, recordChange } from '../../access/audit'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { invalid } from '../../ipc/errors'
import { trustedKeysFor } from '../../licence/boot'
import { fromBase64Url, publicKeyFromRaw } from '../../licence/ed25519'
import { hmrcSecretChange, openHmrcBlock, type HmrcBlockProblem } from '../../licence/format'
import { regenerateAllDeadlines } from '../../records/compliance'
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
  productionClientSecret: 'production_client_secret_enc',
  /** The generation of the HMRC block the production secret came in; null when it was typed (a development build) or none came. */
  productionSecretGeneration: 'production_secret_generation',
  /** When an HMRC block last replaced the production secret (an ISO instant); null when it was typed (a development build) or none came. */
  productionSecretChangedAt: 'production_secret_changed_at',
  /** `hmrc.feedsDeadlines`: 'off', 'pilot' or 'all' (OD-47). */
  feedsDeadlines: 'feeds_deadlines',
  /** What the feed setting was moved on under (environment, ARNs, parser and rules versions); null while it is off. */
  feedBasis: 'feeds_deadlines_basis',
  /** When the feed setting last went back to `off` by a reset; a sign-off before it no longer counts. */
  feedResetAt: 'feeds_deadlines_reset_at'
} as const

/** `hmrc.feedsDeadlines` (OD-47): who HMRC's obligations feed. */
export const FEED_MODES = ['off', 'pilot', 'all'] as const
export type FeedMode = (typeof FEED_MODES)[number]

export const isFeedMode = (v: unknown): v is FeedMode => typeof v === 'string' && (FEED_MODES as readonly string[]).includes(v)

/** The feed setting as stored, before any reset is checked (sync/facts.ts's feedsDeadlines() checks them); `off` when nothing valid is saved. */
export function storedFeedMode(db: Db): FeedMode {
  const v = getSetting<unknown>(db, GROUP, KEYS.feedsDeadlines)
  return isFeedMode(v) ? v : 'off'
}

/** When the feed setting last went back to `off` by a reset, or null. */
export function feedResetAt(db: Db): string | null {
  const v = getSetting<unknown>(db, GROUP, KEYS.feedResetAt)
  return typeof v === 'string' && v ? v : null
}

const idKey = (env: HmrcEnvironment): string => (env === 'sandbox' ? KEYS.sandboxClientId : KEYS.productionClientId)
const secretKey = (env: HmrcEnvironment): string => (env === 'sandbox' ? KEYS.sandboxClientSecret : KEYS.productionClientSecret)

export interface HmrcCredentialsView {
  clientId: string | null
  clientSecret: { set: boolean; hint: string | null }
  /** When the licence last supplied the secret (07 §30.1); null before the first, and always for the sandbox, whose secret is typed. */
  changedAt: string | null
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
  /**
   * A development build shows a saved secret's last four characters, and
   * takes a typed production secret; a packaged one does neither (the
   * production secret comes with the licence, `enterLicenceSecret`).
   */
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
  return { clientId: clientId(db, env), clientSecret: { set: secret !== null, hint }, changedAt: env === 'production' ? storedChangedAt(db) : null }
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
  production_client_secret_enc: 'the production client secret',
  production_secret_generation: 'the production secret’s generation',
  production_secret_changed_at: 'when the licence last supplied the production secret',
  feeds_deadlines: 'who HMRC feeds the deadlines of',
  feeds_deadlines_basis: 'what the feed was turned on under',
  feeds_deadlines_reset_at: 'when the feed last went back to off'
}

function snapshot(db: Db): Record<string, unknown> {
  return {
    environment: currentEnvironment(db),
    sandbox_client_id: text(db, KEYS.sandboxClientId),
    sandbox_client_secret_enc: text(db, KEYS.sandboxClientSecret),
    production_client_id: text(db, KEYS.productionClientId),
    production_client_secret_enc: text(db, KEYS.productionClientSecret),
    production_secret_generation: storedGeneration(db),
    production_secret_changed_at: storedChangedAt(db),
    feeds_deadlines: storedFeedMode(db),
    feeds_deadlines_basis: getSetting<unknown>(db, GROUP, KEYS.feedBasis) ?? null,
    feeds_deadlines_reset_at: feedResetAt(db)
  }
}

/** When an HMRC block last replaced the production secret, or null. */
export function storedChangedAt(db: Db): string | null {
  return text(db, KEYS.productionSecretChangedAt)
}

/** The generation of the block the production secret came in, or null. */
export function storedGeneration(db: Db): number | null {
  const v = getSetting<unknown>(db, GROUP, KEYS.productionSecretGeneration)
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : null
}

function writeChange(db: Db, actor: Actor, before: Record<string, unknown>, after: Record<string, unknown>, action: string, summary: string, now: Date): void {
  const changed = Object.keys(changedFields(before, after))
  if (!changed.length) return
  db.transaction(() => {
    for (const k of changed) setSetting(db, GROUP, k, after[k], actor.id)
    recordChange(
      db,
      actor,
      {
        action,
        entity: 'settings',
        entityId: GROUP,
        summary: `${summary}: ${changed.map((k) => FIELD_WORDS[k] ?? k).join(', ')}`,
        before: Object.fromEntries(changed.map((k) => [k, before[k]])),
        after: Object.fromEntries(changed.map((k) => [k, after[k]]))
      },
      now
    )
  })()
}

/**
 * Saves what the screen sent (left out: kept; null or '' clears), recording
 * the change with the secrets only as fingerprints. Partners only; the
 * re-entered password for a switch of environment is the handler's (P8.6).
 * A typed production secret is taken in a development build only.
 */
export function saveSettings(db: Db, actor: Actor, input: HmrcSettingsInput | undefined, now: Date, options: ReadOptions = {}): HmrcSettings {
  if (!roleAtLeast(actor.role, 'partner')) throw invalid('Only a partner can change the HMRC settings.')
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const before = snapshot(db)
  const after = { ...before }
  if ('environment' in body) {
    if (!isHmrcEnvironment(body.environment)) throw invalid('Choose the sandbox or production.', 'environment')
    after.environment = body.environment
    if (after.environment !== before.environment) {
      // An environment switch returns the feed to off until the next sign-off (07 §28, OD-47).
      after[KEYS.feedsDeadlines] = 'off'
      after[KEYS.feedBasis] = null
      after[KEYS.feedResetAt] = now.toISOString()
    }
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
      if (v === null || v === '') after[secretKey(env)] = null
      else {
        if (env === 'production' && options.development !== true)
          throw invalid('The production client secret comes with your licence: enter the HMRC block Bitopi sent with your licence key.', secretField)
        after[secretKey(env)] = encryptField(cleanValue(v, secretField, `${label} client secret`, SECRET_SHAPE), SEALED_CLIENT_SECRET[env])
        // A typed secret didn't come in a block, so any block replaces it, and the licence didn't supply it.
        if (env === 'production') {
          after[KEYS.productionSecretGeneration] = null
          after[KEYS.productionSecretChangedAt] = null
        }
      }
    }
  }
  writeChange(db, actor, before, after, 'hmrc.settings', 'Changed HMRC settings', now)
  if (after.environment !== before.environment) {
    // The rules run again at once for every client HMRC knows in either environment, recorded under the switch (07 §27.1).
    const ids = new Set((db.prepare('SELECT DISTINCT client_id FROM hmrc_relationships').all() as { client_id: number }[]).map((r) => r.client_id))
    if (ids.size > 0) regenerateAllDeadlines(db, { actor, now, trigger: 'environment_switch' }, (row) => ids.has(row.id))
  }
  return readSettings(db, actor, options)
}

// ── The production secret delivered with the licence (OD-32 (a), C7.1a) ─────

export interface LicenceContext {
  /** The licence key that applies now, as the licence service holds it; null on the trial before a key is entered. */
  licenceKey: string | null
  /** An installed copy, which trusts only the published signing keys; a copy run from source trusts the development key too. */
  packaged: boolean
  /** The published signing keys (public-keys.ts); tests give their own. */
  trustedKeys?: Readonly<Record<number, string>>
}

export interface LicenceSecretResult {
  /** 'replaced': the block's secret is now the one saved; 'same': it already was, so nothing changed. */
  outcome: 'replaced' | 'same'
  generation: number
  settings: HmrcSettings
}

const BLOCK_PROBLEMS: Record<HmrcBlockProblem, string> = {
  not_a_block: 'That isn’t an HMRC block. Paste the whole block that came with your licence key, from its first group to its last.',
  unsupported_version: 'That HMRC block is for a newer version of AETERNA CRM. Install the latest version, then enter it again.',
  wrong_product: 'That block isn’t for AETERNA CRM. Paste the HMRC block that came with your licence key.',
  unknown_kind: 'That block isn’t an HMRC block. Paste the HMRC block that came with your licence key.',
  other_licence: 'That HMRC block goes with another licence key. Enter the block that came with the licence key this practice uses, or ask Bitopi to send it again.',
  not_bitopi: 'That HMRC block wasn’t issued by Bitopi, or it has been changed since. Check it was copied exactly, or ask Bitopi to send it again.',
  will_not_open: 'That HMRC block won’t open. Check it was copied exactly, or ask Bitopi to send it again.'
}

/** Signing-key id → public key, for the keys this copy trusts. */
function trustedSigners(licence: LicenceContext): (id: number) => KeyObject | null {
  const signers = new Map<number, KeyObject>()
  for (const [id, key] of Object.entries(trustedKeysFor(licence.packaged, licence.trustedKeys))) {
    try {
      signers.set(Number(id), publicKeyFromRaw(fromBase64Url(key)))
    } catch {
      // Not a valid public key: it trusts nothing.
    }
  }
  return (id) => signers.get(id) ?? null
}

/**
 * Takes in the HMRC block a partner entered: opens it against the current
 * licence key and the trusted signing keys, and, by its generation, replaces
 * the saved production secret, leaves it (the same generation, as a renewal
 * re-delivers it), or refuses a stale block with a plain sentence. The
 * change is audited with the secret only as a fingerprint; nothing returned
 * carries the secret or the block. The screen's box is Settings → HMRC's.
 */
export function enterLicenceSecret(db: Db, actor: Actor, block: unknown, licence: LicenceContext, now: Date, options: ReadOptions = {}): LicenceSecretResult {
  if (!roleAtLeast(actor.role, 'partner')) throw invalid('Only a partner can change the HMRC settings.')
  if (typeof block !== 'string' || !block.trim()) throw invalid('Paste the HMRC block that came with your licence key.', 'block')
  if (!licence.licenceKey) throw invalid('Enter your licence key in Settings → Licence first, then the HMRC block that came with it.', 'block')
  const opened = openHmrcBlock(block, licence.licenceKey, trustedSigners(licence))
  if ('problem' in opened) throw invalid(BLOCK_PROBLEMS[opened.problem], 'block')
  const { generation, secret } = opened.block
  const stored = storedGeneration(db)
  let change = hmrcSecretChange(stored === null ? null : { generation: stored }, { generation })
  if (change === 'stale')
    throw invalid(
      `That HMRC block is an older one (generation ${generation}); this practice already has generation ${stored}. Enter the newest block Bitopi sent, or ask Bitopi to send it again.`,
      'block'
    )
  // The same generation with no secret that opens here (cleared, or a restore from another PC) puts it back.
  if (change === 'same' && clientSecret(db, 'production') === null) change = 'replace'
  if (change === 'replace') {
    const before = snapshot(db)
    const after = {
      ...before,
      [KEYS.productionClientSecret]: encryptField(secret, SEALED_CLIENT_SECRET.production),
      [KEYS.productionSecretGeneration]: generation,
      [KEYS.productionSecretChangedAt]: now.toISOString()
    }
    writeChange(db, actor, before, after, 'hmrc.licence_secret', `Took in the HMRC secret delivered with the licence (generation ${generation})`, now)
  }
  return { outcome: change === 'replace' ? 'replaced' : 'same', generation, settings: readSettings(db, actor, options) }
}
