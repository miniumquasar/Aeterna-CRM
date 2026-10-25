import { ipcMain } from 'electron'
import { fieldCipher } from '../services/encryption'
import { getDb } from '../db/schema'
import { seedSampleData } from '../db/seed-data'
import { initCHClient, testConnection } from '../services/companies-house'
import { CH_STREAM_ENDPOINTS, DEFAULT_STREAMS, streamStatusList, type CHStreamEndpoint } from '../services/ch-streaming'
import { apiKeyChanged, restartStream } from '../services/ch-watch'
import type { ApiSettings, CHStreamStatus } from '@shared/types'
import { auditChanges, writeAudit, type Row } from '../access/audit'
import { canManage, requireManager, requirePartner, UserFacingError } from '../access/policy'
import { firmDetails, saveFirm } from '../records/firm'
import { actor, reply } from './session'

/** Settings anyone may change for themselves; everything else is the practice's, for partners and managers. */
const PERSONAL_SETTINGS = new Set<string>(['appTheme', 'uiStyle'])
/** Settings that hold secrets: recorded in the audit log by name only. */
const SECRET_SETTINGS = new Set<string>(['apiKey', 'chStreamKey', 'hmrcClientId', 'hmrcClientSecret', 'twilioAccountSid', 'twilioAuthToken', 'xeroClientId', 'xeroClientSecret'])

// Secrets are field-encrypted with the practice key (services/encryption.ts); never the OS keychain
const ENCRYPTED_KEYS = {
  ch:              'ch_api_key_enc',
  // The Companies House stream needs its own key: REST and streaming keys aren't interchangeable.
  chStream:        'ch_stream_key_enc',
  hmrcClientId:    'hmrc_client_id_enc',
  hmrcClientSecret:'hmrc_client_secret_enc',
  twilioSid:       'twilio_account_sid_enc',
  twilioToken:     'twilio_auth_token_enc',
  xeroClientId:    'xero_client_id_enc',
  xeroClientSecret:'xero_client_secret_enc',
} as const
const ENCRYPTED_KEY = ENCRYPTED_KEYS.ch  // legacy alias

export function getSetting(key: string): string | null {
  const db = getDb()
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value ?? null
}

export function setSetting(key: string, value: string): void {
  getDb().prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(key, value)
}

// ── Generic encrypted get/set ────────────────────────────────────────────────

function getEncrypted(storageKey: string): string | null {
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(storageKey) as { value: string } | undefined
  if (!row?.value) return null
  try {
    return fieldCipher().decrypt(row.value, `app_settings:${storageKey}`)
  } catch {
    return null
  }
}

function setEncrypted(storageKey: string, value: string): void {
  const stored = fieldCipher().encrypt(value, `app_settings:${storageKey}`)
  getDb().prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(storageKey, stored)
}

function getApiKey(): string | null { return getEncrypted(ENCRYPTED_KEYS.ch) }
function getStreamKey(): string | null { return getEncrypted(ENCRYPTED_KEYS.chStream) }
function saveApiKey(key: string): void { setEncrypted(ENCRYPTED_KEYS.ch, key) }

// Mask a value for display (show only first 4 + asterisks)
function mask(v: string | null): string | null {
  if (!v) return null
  if (v.length <= 4) return '••••'
  return v.slice(0, 4) + '••••••••'
}

/** One of Companies House's streams (its own key, not one an object inherits). */
const isStreamEndpoint = (ep: unknown): ep is CHStreamEndpoint => typeof ep === 'string' && Object.hasOwn(CH_STREAM_ENDPOINTS, ep)

function getSelectedEndpoints(): CHStreamEndpoint[] {
  const saved = getSetting('stream_endpoints')
  if (!saved) return DEFAULT_STREAMS
  try {
    const parsed: unknown = JSON.parse(saved)
    // Only streams Companies House has, each once.
    if (Array.isArray(parsed)) return [...new Set(parsed.filter(isStreamEndpoint))]
  } catch (err) {
    const error = err as Error
    console.warn('[Settings] Failed to parse stream endpoints:', error.message)
  }
  return DEFAULT_STREAMS
}

function currentSettings(): ApiSettings {
  return {
    // Companies House
    apiKey:              getApiKey() ? '••••••••' : null,
    chStreamKey:         getStreamKey() ? '••••••••' : null,
    chDailyCheck:        getSetting('ch_daily_check') !== 'false',
    apiMode:             (getSetting('api_mode') as 'rest' | 'streaming') || 'rest',
    streamingEnabled:    getSetting('streaming_enabled') === 'true',
    streamEndpoints:     getSelectedEndpoints(),
    // App
    notificationsEnabled: getSetting('notifications_enabled') !== 'false',
    deadlineAlertDays:   parseInt(getSetting('deadline_alert_days') || '30', 10),
    sentryDsn:           (getSetting('sentry_dsn') ?? null) as any,
    appTheme:            (getSetting('app_theme') as 'light' | 'dark' | 'system') || 'system',
    aiModel:             getSetting('ai_model') || 'llama3.1:8b',
    uiStyle:             (getSetting('ui_style') as any) || 'glass',
    // Firm Settings
    firm_name:           getSetting('firm_name') ?? undefined,
    brand_voice:         (getSetting('brand_voice') as any) || 'Corporate',
    preferred_currency:  getSetting('preferred_currency') || 'GBP',
    legal_disclaimer_active: getSetting('legal_disclaimer_active') === 'true',
    disclaimer_text:     getSetting('disclaimer_text') ?? undefined,
    email_signature:     getSetting('email_signature') || '--\\nSystem Generated',
    reporting_preferences: (() => {
      try { return JSON.parse(getSetting('reporting_preferences') || 'null') || { internal_format: 'concise', external_format: 'detailed' } }
      catch { return { internal_format: 'concise', external_format: 'detailed' } }
    })(),
    // HMRC
    hmrcClientId:        mask(getEncrypted(ENCRYPTED_KEYS.hmrcClientId)),
    hmrcClientSecret:    mask(getEncrypted(ENCRYPTED_KEYS.hmrcClientSecret)),
    hmrcSandbox:         getSetting('hmrc_sandbox') === 'true',
    // Twilio
    twilioAccountSid:    mask(getEncrypted(ENCRYPTED_KEYS.twilioSid)),
    twilioAuthToken:     mask(getEncrypted(ENCRYPTED_KEYS.twilioToken)),
    twilioFromNumber:    getSetting('twilio_from_number'),
    // Xero
    xeroClientId:        mask(getEncrypted(ENCRYPTED_KEYS.xeroClientId)),
    xeroClientSecret:    mask(getEncrypted(ENCRYPTED_KEYS.xeroClientSecret)),
  }
}

const THEMES = new Set(['light', 'dark', 'system'])
const STYLES = new Set(['glass', 'bento', 'neumorphic', 'clay', 'skeuo', 'neo'])

/** Values a screen can't be trusted to have checked. */
function checkValues(s: Partial<ApiSettings>): void {
  if (s.appTheme !== undefined && !THEMES.has(String(s.appTheme))) throw new UserFacingError('Unknown theme.')
  if (s.uiStyle !== undefined && !STYLES.has(String(s.uiStyle))) throw new UserFacingError('Unknown style.')
  if (s.apiMode !== undefined && s.apiMode !== 'rest' && s.apiMode !== 'streaming') throw new UserFacingError('Unknown Companies House mode.')
  if (s.deadlineAlertDays !== undefined && !(Number.isInteger(s.deadlineAlertDays) && s.deadlineAlertDays >= 1 && s.deadlineAlertDays <= 365)) {
    throw new UserFacingError('Deadline alerts are for 1 to 365 days ahead.')
  }
  if (s.streamEndpoints !== undefined && !(Array.isArray(s.streamEndpoints) && s.streamEndpoints.every(isStreamEndpoint))) {
    throw new UserFacingError('Unknown Companies House stream.')
  }
  for (const k of ['streamingEnabled', 'chDailyCheck', 'notificationsEnabled'] as const) {
    if (s[k] !== undefined && typeof s[k] !== 'boolean') throw new UserFacingError('Choose on or off.')
  }
}

/** A secret field carries a new value (not empty, not the masked one shown on screen). */
const newSecret = (v: unknown): boolean => typeof v === 'string' && v !== '' && !v.includes('••')

/**
 * The settings this save would change. Screens send the whole settings object,
 * so unchanged values (and masked secrets) are not changes.
 */
function changesIn(s: Record<string, unknown>, before: ApiSettings): string[] {
  const current = before as unknown as Record<string, unknown>
  const norm = (v: unknown): string => JSON.stringify(v === '' || v === undefined ? null : v)
  return Object.keys(s).filter((k) => (SECRET_SETTINGS.has(k) ? newSecret(s[k]) : s[k] !== undefined && norm(s[k]) !== norm(current[k])))
}

export function registerSettingsHandlers(): void {
  ipcMain.handle('settings:get', (): ApiSettings => currentSettings())

  // Partners and managers change the practice's settings; anyone may change their own look (theme, style).
  // Every value and its audit entry are saved together, or not at all; connections to Companies House
  // are started or stopped only once the save has gone through.
  ipcMain.handle('settings:save', (_e, s: Partial<ApiSettings> & { apiKey?: string; chStreamKey?: string }) => {
    try {
      const me = actor()
      const before = currentSettings()
      const changing = changesIn((s ?? {}) as Record<string, unknown>, before)
      if (changing.length === 0) return { success: true }
      if (!canManage(me) && changing.some((k) => !PERSONAL_SETTINGS.has(k))) {
        throw new UserFacingError('Only partners and managers can change the practice’s settings. You can change the theme and style.')
      }
      checkValues(s)
      const db = getDb()
      let newChKey: string | null = null
      let newStreamKey = false
      db.transaction(() => {
        // ── Companies House ─────────────────────────────────────────────────
        if (s.apiKey && !s.apiKey.includes('••')) {
          saveApiKey(s.apiKey)
          newChKey = s.apiKey
        }
        if (s.chStreamKey && !s.chStreamKey.includes('••')) {
          setEncrypted(ENCRYPTED_KEYS.chStream, s.chStreamKey.trim())
          newStreamKey = true
        }
        if (s.chDailyCheck !== undefined) setSetting('ch_daily_check', String(!!s.chDailyCheck))
        if (s.apiMode) setSetting('api_mode', s.apiMode)
        if (s.streamingEnabled !== undefined) setSetting('streaming_enabled', String(s.streamingEnabled))
        if (s.streamEndpoints) setSetting('stream_endpoints', JSON.stringify(s.streamEndpoints))
        // ── App ─────────────────────────────────────────────────────────────
        if (s.notificationsEnabled !== undefined) setSetting('notifications_enabled', String(s.notificationsEnabled))
        if (s.deadlineAlertDays    !== undefined) setSetting('deadline_alert_days', String(s.deadlineAlertDays))
        if (s.sentryDsn            !== undefined) setSetting('sentry_dsn', s.sentryDsn || '')
        if (s.appTheme             !== undefined) setSetting('app_theme', s.appTheme)
        if (s.aiModel              !== undefined) setSetting('ai_model', s.aiModel)
        if (s.uiStyle              !== undefined) setSetting('ui_style', s.uiStyle)
        // ── Firm Profile ────────────────────────────────────────────────────
        if (s.firm_name            !== undefined) setSetting('firm_name', s.firm_name || '')
        if (s.brand_voice          !== undefined) setSetting('brand_voice', s.brand_voice || 'Corporate')
        if (s.preferred_currency   !== undefined) setSetting('preferred_currency', s.preferred_currency || 'GBP')
        if (s.legal_disclaimer_active !== undefined) setSetting('legal_disclaimer_active', String(s.legal_disclaimer_active))
        if (s.disclaimer_text      !== undefined) setSetting('disclaimer_text', s.disclaimer_text || '')
        if (s.email_signature      !== undefined) setSetting('email_signature', s.email_signature || '')
        if (s.reporting_preferences !== undefined) setSetting('reporting_preferences', JSON.stringify(s.reporting_preferences))
        // ── HMRC ────────────────────────────────────────────────────────────
        if (s.hmrcClientId     && !s.hmrcClientId.includes('••'))     setEncrypted(ENCRYPTED_KEYS.hmrcClientId, s.hmrcClientId)
        if (s.hmrcClientSecret && !s.hmrcClientSecret.includes('••')) setEncrypted(ENCRYPTED_KEYS.hmrcClientSecret, s.hmrcClientSecret)
        if (s.hmrcSandbox      !== undefined) setSetting('hmrc_sandbox', String(s.hmrcSandbox))
        // ── Twilio ──────────────────────────────────────────────────────────
        if (s.twilioAccountSid && !s.twilioAccountSid.includes('••')) setEncrypted(ENCRYPTED_KEYS.twilioSid, s.twilioAccountSid)
        if (s.twilioAuthToken  && !s.twilioAuthToken.includes('••'))  setEncrypted(ENCRYPTED_KEYS.twilioToken, s.twilioAuthToken)
        if (s.twilioFromNumber !== undefined) setSetting('twilio_from_number', s.twilioFromNumber || '')
        // ── Xero ────────────────────────────────────────────────────────────
        if (s.xeroClientId     && !s.xeroClientId.includes('••'))     setEncrypted(ENCRYPTED_KEYS.xeroClientId, s.xeroClientId)
        if (s.xeroClientSecret && !s.xeroClientSecret.includes('••')) setEncrypted(ENCRYPTED_KEYS.xeroClientSecret, s.xeroClientSecret)

        // Who changed which settings, with previous values; secrets by name only.
        const after = currentSettings()
        const plain = changing.filter((k) => !SECRET_SETTINGS.has(k))
        const pick = (o: ApiSettings): Row => Object.fromEntries(plain.map((k) => [k, (o as unknown as Row)[k] ?? null]))
        const diff = auditChanges('app_settings', pick(before), pick(after), [])
        const secrets = changing.filter((k) => SECRET_SETTINGS.has(k))
        writeAudit(db, me, 'Changed settings', 'app_settings', null, diff?.before ?? null, { ...(diff?.after ?? {}), ...(secrets.length ? { secrets_replaced: secrets } : {}) })
      })()

      // Saved: now bring the Companies House connection in line with it.
      if (newChKey) {
        initCHClient(newChKey)
        apiKeyChanged()
      }
      if (s.streamingEnabled !== undefined || s.streamEndpoints || newStreamKey) restartStream()
      return { success: true }
    } catch (err) {
      if (err instanceof UserFacingError) return { success: false, error: err.message }
      console.error('[settings]', err)
      return { success: false, error: 'The settings couldn’t be saved.' }
    }
  })

  ipcMain.handle('settings:get-firm-data', () => firmDetails(getDb()))

  // The firm's details: partners and managers, recorded with their previous values.
  ipcMain.handle('settings:save-firm-data', (_e, input: unknown) => {
    try {
      saveFirm(getDb(), actor(), input)
      return { success: true }
    } catch (err) {
      if (err instanceof UserFacingError) return { success: false, error: err.message }
      console.error('[settings]', err)
      return { success: false, error: 'The firm’s details couldn’t be saved.' }
    }
  })

  ipcMain.handle('settings:test-connection', async () => {
    const key = getApiKey()
    if (!key) return { success: false, message: 'No API key configured. Add your key in Settings.' }
    const ok = await testConnection(key)
    return ok
      ? { success: true, message: 'Connected to Companies House API' }
      : { success: false, message: 'Connection failed — check your API key' }
  })

  ipcMain.handle('stream:get-status', (): CHStreamStatus[] => streamStatusList())

  ipcMain.handle('stream:set-endpoints', (_e, endpoints: CHStreamEndpoint[]) => {
    try {
      const me = actor()
      requireManager(me, 'change which Companies House changes are followed')
      if (!Array.isArray(endpoints) || !endpoints.every(isStreamEndpoint)) throw new UserFacingError('Unknown Companies House stream.')
      endpoints = [...new Set(endpoints)]
      const before = getSetting('stream_endpoints')
      getDb().transaction(() => {
        setSetting('stream_endpoints', JSON.stringify(endpoints))
        writeAudit(getDb(), me, 'Changed the Companies House changes followed', 'app_settings', 'stream_endpoints', { stream_endpoints: before }, { stream_endpoints: JSON.stringify(endpoints) })
      })()
      restartStream()
      return { success: true }
    } catch (err) {
      if (err instanceof UserFacingError) return { success: false, error: err.message }
      console.error('[settings]', err)
      return { success: false, error: 'The streams couldn’t be changed.' }
    }
  })

  // ── HMRC test connection ─────────────────────────────────────────────────
  ipcMain.handle('settings:test-hmrc', async () => {
    const clientId     = getEncrypted(ENCRYPTED_KEYS.hmrcClientId)
    const clientSecret = getEncrypted(ENCRYPTED_KEYS.hmrcClientSecret)
    if (!clientId || !clientSecret) {
      return { success: false, message: 'HMRC Client ID and Secret are required.' }
    }
    const sandbox = getSetting('hmrc_sandbox') === 'true'
    const base    = sandbox
      ? 'https://test-api.service.hmrc.gov.uk'
      : 'https://api.service.hmrc.gov.uk'
    try {
      // HMRC public hello endpoint — no auth required, just tests connectivity
      const https = await import('https')
      const http  = await import('http')
      const result = await new Promise<{ ok: boolean; status: number }>((resolve) => {
        const req = (base.startsWith('https') ? https : http).get(
          `${base}/hello/world`,
          { headers: { Accept: 'application/vnd.hmrc.1.0+json' } },
          (res) => { resolve({ ok: res.statusCode === 200, status: res.statusCode ?? 0 }) }
        )
        req.on('error', () => resolve({ ok: false, status: 0 }))
        req.setTimeout(8000, () => { req.destroy(); resolve({ ok: false, status: 0 }) })
      })
      if (result.ok) {
        return { success: true, message: `Connected to HMRC ${sandbox ? 'Sandbox' : 'Production'} API` }
      }
      return { success: false, message: `HMRC API returned HTTP ${result.status}` }
    } catch (err) {
      return { success: false, message: `Connection failed: ${String(err)}` }
    }
  })

  // ── Twilio test connection ───────────────────────────────────────────────
  ipcMain.handle('settings:test-twilio', async () => {
    const sid   = getEncrypted(ENCRYPTED_KEYS.twilioSid)
    const token = getEncrypted(ENCRYPTED_KEYS.twilioToken)
    if (!sid || !token) return { success: false, message: 'Twilio Account SID and Auth Token are required.' }
    try {
      const https = await import('https')
      const result = await new Promise<{ ok: boolean; message: string }>((resolve) => {
        const auth = Buffer.from(`${sid}:${token}`).toString('base64')
        const req  = https.get(
          `https://api.twilio.com/2010-04-01/Accounts/${sid}.json`,
          { headers: { Authorization: `Basic ${auth}` } },
          (res) => {
            if (res.statusCode === 200) resolve({ ok: true, message: 'Connected to Twilio API' })
            else if (res.statusCode === 401) resolve({ ok: false, message: 'Invalid Twilio credentials' })
            else resolve({ ok: false, message: `Twilio API returned HTTP ${res.statusCode}` })
          }
        )
        req.on('error', (e: Error) => resolve({ ok: false, message: `Connection failed: ${e.message}` }))
        req.setTimeout(8000, () => { req.destroy(); resolve({ ok: false, message: 'Connection timed out' }) })
      })
      return { success: result.ok, message: result.message }
    } catch (err) {
      return { success: false, message: `Connection failed: ${String(err)}` }
    }
  })

  // Sample clients for trying the app: a partner, and only while the practice has no clients of its own.
  ipcMain.handle('settings:seed-data', async () =>
    reply('settings', () => {
      const me = actor()
      requirePartner(me, 'add sample data')
      const db = getDb()
      const clients = (db.prepare('SELECT COUNT(*) AS n FROM clients').get() as { n: number }).n
      if (clients > 0) throw new UserFacingError('Sample data can only be added to a practice with no clients yet.')
      const result = db.transaction(() => {
        const r = seedSampleData(db)
        writeAudit(db, me, 'Added sample data', 'clients', null, null, { count: r.count })
        return r
      })()
      return { count: result.count }
    })
  )
}

export { getApiKey, getStreamKey, getSelectedEndpoints }
