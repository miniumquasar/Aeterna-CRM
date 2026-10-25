/**
 * One-time conversion of values encrypted under the old keychain scheme into
 * the new field encryption. Runs at start-up (step 4), once: a marker in
 * app_settings records that it has run. Before anything changes, the original
 * stored values are written to a rollback file; values that can't be read are
 * left exactly as they were and listed, never dropped.
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import { FieldCipher } from '../services/encryption'
import { readLegacySetting, type LegacySources } from './legacy-keychain'

/** Every settings key that holds a secret. The settings code uses the same list. */
export const SECRET_SETTING_KEYS = [
  'ch_api_key_enc',
  'hmrc_client_id_enc',
  'hmrc_client_secret_enc',
  'resend_api_key_enc',
  'twilio_account_sid_enc',
  'twilio_auth_token_enc',
  'xero_client_id_enc',
  'xero_client_secret_enc'
] as const

export const CONVERSION_MARKER = 'legacy_secrets_converted'

export interface ConversionResult {
  ran: boolean
  converted: string[]
  unreadable: string[]
  rollbackFile: string | null
}

export interface ConversionDeps {
  db: Database
  cipher: FieldCipher
  /** Loaded lazily: the keychain is touched only if old values exist. */
  legacy: () => Promise<LegacySources>
  writeRollback: (contents: string) => string
  audit: (action: string, detail: Record<string, unknown>) => void
  now?: () => Date
}

export async function convertLegacySecrets(deps: ConversionDeps): Promise<ConversionResult> {
  const { db, cipher } = deps
  const done = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(CONVERSION_MARKER) as { value: string } | undefined
  if (done) return { ran: false, converted: [], unreadable: [], rollbackFile: null }

  const rows = (db
    .prepare(`SELECT key, value FROM app_settings WHERE key IN (${SECRET_SETTING_KEYS.map(() => '?').join(', ')})`)
    .all(...SECRET_SETTING_KEYS) as Array<{ key: string; value: string }>).filter((r) => r.value && !FieldCipher.isEncrypted(r.value))

  const now = (deps.now ?? (() => new Date()))()
  if (rows.length === 0) {
    db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(CONVERSION_MARKER, JSON.stringify({ at: now.toISOString(), converted: 0 }))
    return { ran: true, converted: [], unreadable: [], rollbackFile: null }
  }

  const rollbackFile = deps.writeRollback(JSON.stringify({ createdAt: now.toISOString(), note: 'Original stored values before conversion, still in their old form.', values: Object.fromEntries(rows.map((r) => [r.key, r.value])) }, null, 2))
  const legacy = await deps.legacy()
  const converted: string[] = []
  const unreadable: string[] = []
  db.transaction(() => {
    for (const r of rows) {
      const old = readLegacySetting(r.value, legacy)
      if (old.value === null) {
        unreadable.push(r.key)
        continue
      }
      db.prepare('UPDATE app_settings SET value = ? WHERE key = ?').run(cipher.encrypt(old.value, `app_settings:${r.key}`), r.key)
      converted.push(r.key)
    }
    db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(
      CONVERSION_MARKER,
      JSON.stringify({ at: now.toISOString(), converted: converted.length, unreadable })
    )
  })()
  deps.audit('Converted stored secrets to the new encryption', { converted, unreadable, rollback_file: rollbackFile })
  return { ran: true, converted, unreadable, rollbackFile }
}
