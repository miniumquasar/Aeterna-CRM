import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Key,
  Wifi,
  Bell,
  Shield,
  RefreshCw,
  CheckCircle,
  XCircle,
  Eye,
  EyeOff,
  Brain,
  ExternalLink,
  Radio,
  Sun,
  Moon,
  Monitor,
  LayoutGrid,
  Shapes,
  Box,
  Layers,
  Zap,
  FlaskConical,
  Database,
  AlertTriangle,
  Building2,
  MessageSquare,
  BookOpen,
  Save
} from 'lucide-react'
import { useUiStore } from '../../stores/ui'
import { HardwareToggle } from '../../components/ui/HardwareToggle'
import { useAuthStore } from '../../stores/crm/auth'
import { cn } from '../../lib/utils'
import type { ApiSettings, CHStreamStatus, CHStreamEndpoint, FirmData } from '@shared/types'
import { BackupsSection } from './settings/BackupsSection'
import { EmailSection } from './settings/EmailSection'
import { aiStateText, useAiStatus } from '../../components/assistant/ai-status'
import { confirmAction } from '@renderer/components/ui/Confirm'
import { Loading, LoadProblem } from '@renderer/components/ui/LoadState'
import { DEBUG_SUPPORT_EMAIL, SUPPORT_EMAIL, SUPPORT_PHONE } from '@shared/product'
import { reportProblem } from '@renderer/components/problems/ProblemReport'

const ALL_ENDPOINTS: { path: CHStreamEndpoint; label: string; note: string }[] = [
  { path: '/filings', label: 'Filing History', note: 'Accounts, CT returns, confirmation statements filed' },
  { path: '/companies', label: 'Company Information', note: 'Status changes, address updates, company type' },
  { path: '/officers', label: 'Officers', note: 'Director appointments and resignations' },
  { path: '/persons-with-significant-control', label: 'PSC (Beneficial Owners)', note: 'Ownership changes — critical for AML/KYC' },
  { path: '/charges', label: 'Charges', note: 'New mortgages and charges registered' },
  { path: '/insolvency-cases', label: 'Insolvency Cases', note: 'Liquidations, administrations — client risk alert' },
  { path: '/disqualified-officers', label: 'Disqualified Officers', note: 'Director disqualifications — compliance risk' },
  { path: '/company-exemptions', label: 'Company Exemptions', note: 'Audit and reporting exemption changes' },
  { path: '/persons-with-significant-control-statements', label: 'PSC Statements', note: 'PSC statement filings and withdrawals' },
]

const DEFAULT_ENDPOINT_PATHS: CHStreamEndpoint[] = [
  '/filings', '/companies', '/officers', '/persons-with-significant-control',
  '/charges', '/insolvency-cases', '/disqualified-officers',
  '/company-exemptions', '/persons-with-significant-control-statements',
]

export function Settings(): React.JSX.Element {
  const { theme, setTheme: setUiTheme, hardwareTier, chooseHardwareTier } = useUiStore()
  const { user } = useAuthStore()
  const isAdmin = user?.role === 'partner'
  const [settings, setSettings] = useState<ApiSettings | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [streamKeyInput, setStreamKeyInput] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; message?: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [applying, setApplying] = useState(false)
  // What the last save or change did — including a refusal, which the screen must never hide.
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const tell = (ok: boolean, text: string, keep = false): void => {
    setFeedback({ ok, text })
    if (ok && !keep) setTimeout(() => setFeedback((f) => (f?.text === text ? null : f)), 4000)
  }

  // Per-API key input buffers (separate from settings so masked values aren't overwritten)
  const [hmrcClientIdInput,     setHmrcClientIdInput]     = useState('')
  const [hmrcClientSecretInput, setHmrcClientSecretInput] = useState('')
  const [twilioSidInput,        setTwilioSidInput]        = useState('')
  const [twilioTokenInput,      setTwilioTokenInput]      = useState('')
  const [xeroClientIdInput,     setXeroClientIdInput]     = useState('')
  const [xeroClientSecretInput, setXeroClientSecretInput] = useState('')

  // Show/hide toggles per sensitive field
  const [showFields, setShowFields] = useState<Record<string, boolean>>({})
  const toggleShow = (k: string) => setShowFields(p => ({ ...p, [k]: !p[k] }))

  // Per-service test results
  const [hmrcTestResult,   setHmrcTestResult]   = useState<{ success: boolean; message?: string } | null>(null)
  const [twilioTestResult, setTwilioTestResult] = useState<{ success: boolean; message?: string } | null>(null)
  const [testingHmrc,   setTestingHmrc]   = useState(false)
  const [testingTwilio, setTestingTwilio] = useState(false)
  const [streamStatuses, setStreamStatuses] = useState<CHStreamStatus[]>([])
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [firmData, setFirmData] = useState<FirmData | null>(null)
  const [savingFirmData, setSavingFirmData] = useState(false)

  // Local state for buffered appearance changes
  const [pendingTheme, setPendingTheme] = useState<string>('')
  const [pendingStyle, setPendingStyle] = useState<string>('')

  const fetchModels = async () => {
    setModelsLoading(true)
    try {
      const res = await window.api.getOllamaModels()
      if (res.success && res.models) setAvailableModels(res.models)
    } catch {
      // The assistant isn't running: the list stays as it was and the status line says why.
    } finally {
      setModelsLoading(false)
    }
  }

  const [loadFailed, setLoadFailed] = useState(false)
  const loadSettings = (): void => {
    setLoadFailed(false)
    window.api.getApiSettings().then(fresh => {
      setSettings(fresh)
      setPendingTheme(fresh.appTheme || 'system')
      setPendingStyle(fresh.uiStyle || 'glass')
    }).catch(() => setLoadFailed(true))
  }
  useEffect(() => {
    loadSettings()
    window.api.getStreamStatus().then(setStreamStatuses).catch(() => undefined)
    fetchModels()
    if (isAdmin) {
      window.api.getFirmData().then(data => {
        setFirmData(data || {
          id: -1, name: '', registration_number: '', address_line1: '', address_line2: '',
          city: '', postcode: '', country: '', email: '', phone: '',
          time_zone: 'Europe/London', locale: 'en-GB', logo_path: '', is_active: 1, created_at: '', updated_at: ''
        })
      })
    }
    const unsub = window.api.onCHStreamStatus(setStreamStatuses)
    return unsub
  }, [])

  const handleSaveFirmData = async () => {
    if (!firmData) return
    setSavingFirmData(true)
    const res = await window.api.saveFirmData(firmData)
    if (res.success) {
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
      tell(true, 'The firm’s details are saved.')
      window.api.getFirmData().then(data => data && setFirmData(data)) // Reload
    } else {
      tell(false, res.error || 'The firm’s details couldn’t be saved.')
    }
    setSavingFirmData(false)
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const payload: Partial<ApiSettings> = { ...settings }
      if (apiKeyInput)             payload.apiKey             = apiKeyInput
      if (streamKeyInput)          payload.chStreamKey        = streamKeyInput
      if (hmrcClientIdInput)       payload.hmrcClientId       = hmrcClientIdInput
      if (hmrcClientSecretInput)   payload.hmrcClientSecret   = hmrcClientSecretInput
      if (twilioSidInput)          payload.twilioAccountSid   = twilioSidInput
      if (twilioTokenInput)        payload.twilioAuthToken    = twilioTokenInput
      if (xeroClientIdInput)       payload.xeroClientId       = xeroClientIdInput
      if (xeroClientSecretInput)   payload.xeroClientSecret   = xeroClientSecretInput
      const res = await window.api.saveApiSettings(payload)
      if (!res?.success) {
        tell(false, res?.error || 'The settings couldn’t be saved.')
        return
      }
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
      tell(true, 'Settings saved.')
      // Clear all input buffers after save
      setApiKeyInput('')
      setStreamKeyInput('')
      setHmrcClientIdInput(''); setHmrcClientSecretInput('')
      setTwilioSidInput(''); setTwilioTokenInput('')
      setXeroClientIdInput(''); setXeroClientSecretInput('')
      const fresh = await window.api.getApiSettings()
      setSettings(fresh)
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setTestResult(null)
    const result = await window.api.testApiConnection()
    setTestResult(result)
    setTesting(false)
  }

  const handleApplyAppearance = async () => {
    setApplying(true)
    try {
      const appTheme = pendingTheme as 'light' | 'dark' | 'system'
      const uiStyle = pendingStyle as 'glass' | 'bento' | 'neumorphic' | 'clay' | 'skeuo' | 'neo'
      // Only the look is sent: it is the one thing everyone may change for themselves.
      const res = await window.api.saveApiSettings({ appTheme, uiStyle })
      if (!res?.success) {
        tell(false, res?.error || 'The appearance couldn’t be saved.')
        return
      }
      setUiTheme(appTheme)
      useUiStore.getState().setUiStyle(uiStyle)
      setSettings(s => (s ? { ...s, appTheme, uiStyle } : s))

      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } finally {
      setApplying(false)
    }
  }

  const hasAppearanceChanges = settings && (
    pendingTheme !== (settings.appTheme || 'system') ||
    pendingStyle !== (settings.uiStyle || 'glass')
  )

  if (!settings) return loadFailed ? <LoadProblem what="the settings" onRetry={loadSettings} /> : <Loading>Reading the settings…</Loading>

  return (
    <div className="p-6 max-w-2xl space-y-6 overflow-y-auto h-full">
      <div>
        <h2 className="text-lg font-bold">Settings</h2>
        <p className="text-sm text-muted-foreground">Configure your CRM, API connections and notifications.</p>
      </div>

      {feedback && (
        <div
          role={feedback.ok ? 'status' : 'alert'}
          className={cn(
            'sticky top-0 z-10 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs backdrop-blur',
            feedback.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600' : 'border-red-500/30 bg-red-500/10 text-red-400'
          )}
        >
          {feedback.ok ? <CheckCircle aria-hidden size={14} className="mt-px shrink-0" /> : <XCircle aria-hidden size={14} className="mt-px shrink-0" />}
          <span className="flex-1 whitespace-pre-line">{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-[10px] underline opacity-70 hover:opacity-100">Dismiss</button>
        </div>
      )}

      {/* Companies House API */}
      <Section icon={<Key aria-hidden size={16} />} title="Companies House API">
        <div className="space-y-4">
          <div>
            <label htmlFor="settings-api-key" className="text-xs font-medium text-muted-foreground block mb-1.5">API Key</label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input id="settings-api-key"
                  type={showKey ? 'text' : 'password'}
                  value={apiKeyInput || (settings.apiKey ?? '')}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={settings.apiKey ? 'Enter new key to update…' : 'Paste your API key…'}
                  className="w-full h-9 px-3 pr-9 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  data-selectable
                />
                <button type="button" onClick={() => setShowKey(v => !v)} className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground" aria-label={showKey ? 'Hide the key' : 'Show the key'} aria-pressed={showKey}>
                  {showKey ? <EyeOff aria-hidden size={14} /> : <Eye aria-hidden size={14} />}
                </button>
              </div>
              <button
                onClick={handleTest}
                disabled={testing || (!apiKeyInput && !settings.apiKey)}
                className="flex items-center gap-1.5 px-3 h-9 rounded-lg border border-input text-sm hover:bg-accent disabled:opacity-50 transition-colors"
              >
                <RefreshCw aria-hidden size={13} className={cn(testing && 'animate-spin')} />
                Test
              </button>
            </div>
            {testResult && (
              <motion.p
                initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }}
                className={cn('text-xs mt-1.5 flex items-center gap-1',
                  testResult.success ? 'text-emerald-600' : 'text-red-500')}
              >
                {testResult.success ? <CheckCircle aria-hidden size={12} /> : <XCircle aria-hidden size={12} />}
                {testResult.message}
              </motion.p>
            )}
            <div className="mt-2 p-3 rounded-lg bg-primary/5 border border-primary/20 text-xs space-y-1">
              <p className="font-semibold text-foreground">How to get a Companies House API key:</p>
              <ol className="text-muted-foreground space-y-0.5 list-decimal list-inside">
                <li>Go to <a href="https://developer.company-information.service.gov.uk" target="_blank" rel="noreferrer" className="text-primary hover:underline inline-flex items-center gap-0.5">developer.company-information.service.gov.uk <ExternalLink aria-hidden size={10} /></a></li>
                <li>Register or sign in to your developer account</li>
                <li>Click <strong>Create a new application</strong></li>
                <li>Select <strong>Live environment</strong> (not sandbox)</li>
                <li>Name your app and click Create</li>
                <li>Copy the generated <strong>API key</strong> and paste above</li>
                <li>The live stream (optional) needs a separate <strong>streaming key</strong>: the REST key doesn’t work for it</li>
              </ol>
              <p className="text-muted-foreground">Stored encrypted (AES-256-GCM) in this practice's database, never as plain text.</p>
            </div>
          </div>

          <div className="space-y-1">
            <Toggle
              label="Check each client’s company at Companies House once a day"
              checked={settings.chDailyCheck !== false}
              onChange={(v) => setSettings(s => s ? { ...s, chDailyCheck: v } : s)}
            />
            <p className="text-xs text-muted-foreground">
              Strike-off notices, status, accounts and confirmation statements overdue there, new filings and a new registered office, for every client with a company number. About one company a second, in the background; the accounts and confirmation statement due dates on the client record are kept up to date. Changes appear under Activity.
            </p>
          </div>

          <div>
            <label className="text-xs font-medium text-muted-foreground block mb-1.5">API Mode</label>
            <div className="flex gap-2">
              {(['rest', 'streaming'] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setSettings(s => s ? { ...s, apiMode: mode, streamingEnabled: mode === 'streaming' } : s)}
                  className={cn(
                    'flex items-center gap-2 px-4 py-2 rounded-lg border text-sm transition-all',
                    settings.apiMode === mode
                      ? 'border-primary bg-primary/10 text-primary font-medium'
                      : 'border-input hover:bg-accent'
                  )}
                >
                  {mode === 'rest' ? <Wifi aria-hidden size={14} /> : <Radio aria-hidden size={14} />}
                  {mode === 'rest' ? 'REST Only' : 'REST + Streaming'}
                </button>
              ))}
            </div>
          </div>

          {settings.apiMode === 'streaming' && (
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1.5" htmlFor="ch-stream-key">Streaming key</label>
              <input
                id="ch-stream-key"
                type="password"
                value={streamKeyInput || (settings.chStreamKey ?? '')}
                onChange={(e) => setStreamKeyInput(e.target.value)}
                placeholder={settings.chStreamKey ? 'Enter a new streaming key to replace it…' : 'Paste the streaming key…'}
                className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                data-selectable
                data-testid="ch-stream-key"
              />
              <p className="text-xs text-muted-foreground mt-1.5 mb-3">
                Companies House issues streaming keys separately from REST API keys, and the two aren’t interchangeable. Every change on the register arrives; the app keeps only those about your clients.
              </p>
              <label className="text-xs font-medium text-muted-foreground block mb-2">
                Active Streams
                <span className="ml-2 text-[10px] text-muted-foreground/60 normal-case font-normal">Select which CH streams to subscribe to</span>
              </label>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] text-muted-foreground">All 9 streams are recommended for a full accounting practice</span>
                <button
                  type="button"
                  onClick={() => {
                    // Saved at once, like each stream's own box.
                    const next = [...DEFAULT_ENDPOINT_PATHS]
                    void window.api.setStreamEndpoints(next).then((r) => {
                      if (r.success) setSettings(s => s ? { ...s, streamEndpoints: next } : s)
                      else tell(false, r.error || 'The streams couldn’t be changed.')
                    })
                  }}
                  className="text-[10px] text-primary hover:underline font-medium"
                >
                  Select all
                </button>
              </div>
              <div className="space-y-1">
                {ALL_ENDPOINTS.map(({ path, label, note }) => {
                  const status = streamStatuses.find(s => s.endpoint === path)
                  const isSelected = (settings.streamEndpoints ?? DEFAULT_ENDPOINT_PATHS).includes(path)
                  return (
                    <label key={path} className={cn(
                      'flex items-center justify-between p-2.5 rounded-lg border cursor-pointer transition-colors',
                      isSelected ? 'border-primary/30 bg-primary/5' : 'border-border hover:bg-accent/30'
                    )}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={e => {
                            const current = settings.streamEndpoints ?? DEFAULT_ENDPOINT_PATHS
                            const next = (e.target.checked
                              ? [...current, path]
                              : current.filter(ep => ep !== path)) as CHStreamEndpoint[]
                            // Saved at once, and the stream follows the new choice.
                            void window.api.setStreamEndpoints(next).then((r) => {
                              if (r.success) setSettings(s => s ? { ...s, streamEndpoints: next } : s)
                              else tell(false, r.error || 'The streams couldn’t be changed.')
                            })
                          }}
                          className="w-4 h-4 accent-primary flex-shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-medium">{label}</span>
                          </div>
                          <p className="text-[10px] text-muted-foreground truncate">{note}</p>
                          <p className="text-[9px] text-muted-foreground/50 font-mono">{path}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0 ml-2">
                        {isSelected && status ? (
                          <>
                            <span className={cn('w-2 h-2 rounded-full flex-shrink-0', {
                              'bg-emerald-500 shadow-[0_0_6px_#10b981] animate-pulse': status.status === 'connected',
                              'bg-amber-400': status.status === 'connecting' || status.status === 'reconnecting',
                              'bg-red-500': status.status === 'error',
                              'bg-muted-foreground/30': status.status === 'idle' || status.status === 'stopped'
                            })} />
                            <span className="text-[10px] text-muted-foreground capitalize w-20 text-right">
                              {status.status === 'connected' && status.eventCount > 0
                                ? `${status.eventCount.toLocaleString()} events`
                                : status.status}
                            </span>
                          </>
                        ) : (
                          <span className="text-[10px] text-muted-foreground/40 w-20 text-right">inactive</span>
                        )}
                      </div>
                    </label>
                  )
                })}
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                Each stream maintains a persistent connection with automatic reconnect and event resumption from last timepoint.
              </p>
            </div>
          )}
        </div>
      </Section>

      {/* ── HMRC API ──────────────────────────────────────────────────────── */}
      <Section icon={<Building2 aria-hidden size={16} />} title="HMRC API">
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Used for VAT obligations, Self Assessment filings, and Making Tax Digital (MTD) integration.
            Credentials are stored encrypted in this practice's database.
          </p>

          <ApiKeyField
            label="Client ID"
            storageKey="hmrcClientId"
            currentValue={settings.hmrcClientId}
            inputValue={hmrcClientIdInput}
            onInputChange={setHmrcClientIdInput}
            show={!!showFields['hmrcClientId']}
            onToggleShow={() => toggleShow('hmrcClientId')}
            placeholder={settings.hmrcClientId ? 'Enter new Client ID to update…' : 'Your HMRC OAuth Client ID…'}
          />

          <ApiKeyField
            label="Client Secret"
            storageKey="hmrcClientSecret"
            currentValue={settings.hmrcClientSecret}
            inputValue={hmrcClientSecretInput}
            onInputChange={setHmrcClientSecretInput}
            show={!!showFields['hmrcClientSecret']}
            onToggleShow={() => toggleShow('hmrcClientSecret')}
            placeholder={settings.hmrcClientSecret ? 'Enter new Client Secret to update…' : 'Your HMRC OAuth Client Secret…'}
          />

          <div className="space-y-1">
            <Toggle
              label="Use HMRC’s test service (sandbox), not the live one"
              checked={settings.hmrcSandbox ?? false}
              onChange={(v) => setSettings(s => s ? { ...s, hmrcSandbox: v } : s)}
            />
            <p className="text-[11px] text-muted-foreground">For trying the connection: test.api.service.hmrc.gov.uk instead of api.service.hmrc.gov.uk.</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                setTestingHmrc(true); setHmrcTestResult(null)
                setHmrcTestResult(await window.api.testHmrcConnection())
                setTestingHmrc(false)
              }}
              disabled={testingHmrc || (!settings.hmrcClientId && !hmrcClientIdInput)}
              className="flex items-center gap-1.5 px-3 h-8 rounded-lg border border-input text-xs hover:bg-accent disabled:opacity-50 transition-colors"
            >
              <RefreshCw aria-hidden size={11} className={cn(testingHmrc && 'animate-spin')} />
              Test Connection
            </button>
            {hmrcTestResult && (
              <motion.span
                initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }}
                className={cn('text-xs flex items-center gap-1',
                  hmrcTestResult.success ? 'text-emerald-500' : 'text-red-500')}
              >
                {hmrcTestResult.success ? <CheckCircle aria-hidden size={11} /> : <XCircle aria-hidden size={11} />}
                {hmrcTestResult.message}
              </motion.span>
            )}
          </div>

          <div className="p-3 rounded-lg bg-primary/5 border border-primary/20 text-xs space-y-1">
            <p className="font-semibold text-foreground">How to get HMRC API credentials:</p>
            <ol className="text-muted-foreground space-y-0.5 list-decimal list-inside">
              <li>Go to <a href="https://developer.service.hmrc.gov.uk" target="_blank" rel="noreferrer" className="text-primary hover:underline inline-flex items-center gap-0.5">developer.service.hmrc.gov.uk <ExternalLink aria-hidden size={9} /></a></li>
              <li>Sign in with your HMRC developer account</li>
              <li>Create an application and select the <strong>VAT (MTD)</strong> and <strong>Self Assessment (MTD)</strong> APIs</li>
              <li>Copy the <strong>Client ID</strong> and <strong>Client Secret</strong> above</li>
              <li>Set the redirect URI to <code className="bg-muted px-1 rounded">http://localhost:8080/hmrc/callback</code></li>
            </ol>
          </div>
        </div>
      </Section>

      {/* ── Email (partners and managers) ────────────────────────────────────── */}
      <EmailSection role={user?.role} myEmail={user?.email ?? null} />

      {/* ── Twilio SMS ──────────────────────────────────────────────────────── */}
      <Section icon={<MessageSquare aria-hidden size={16} />} title="SMS Notifications (Twilio)">
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Twilio sends SMS deadline reminders to clients who prefer text messages over email.
          </p>

          <ApiKeyField
            label="Account SID"
            storageKey="twilioSid"
            currentValue={settings.twilioAccountSid}
            inputValue={twilioSidInput}
            onInputChange={setTwilioSidInput}
            show={!!showFields['twilioSid']}
            onToggleShow={() => toggleShow('twilioSid')}
            placeholder={settings.twilioAccountSid ? 'Enter new Account SID to update…' : 'ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'}
          />

          <ApiKeyField
            label="Auth Token"
            storageKey="twilioToken"
            currentValue={settings.twilioAuthToken}
            inputValue={twilioTokenInput}
            onInputChange={setTwilioTokenInput}
            show={!!showFields['twilioToken']}
            onToggleShow={() => toggleShow('twilioToken')}
            placeholder={settings.twilioAuthToken ? 'Enter new Auth Token to update…' : '32-character auth token…'}
          />

          <div>
            <label htmlFor="settings-from-number" className="text-xs font-medium text-muted-foreground block mb-1.5">From Number</label>
            <input id="settings-from-number"
              type="text"
              value={settings.twilioFromNumber ?? ''}
              onChange={(e) => setSettings(s => s ? { ...s, twilioFromNumber: e.target.value } : s)}
              placeholder="+441234567890"
              className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              data-selectable
            />
            <p className="text-[10px] text-muted-foreground mt-1">E.164 format. Must be a Twilio-purchased number.</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                setTestingTwilio(true); setTwilioTestResult(null)
                setTwilioTestResult(await window.api.testTwilioConnection())
                setTestingTwilio(false)
              }}
              disabled={testingTwilio || (!settings.twilioAccountSid && !twilioSidInput)}
              className="flex items-center gap-1.5 px-3 h-8 rounded-lg border border-input text-xs hover:bg-accent disabled:opacity-50 transition-colors"
            >
              <RefreshCw aria-hidden size={11} className={cn(testingTwilio && 'animate-spin')} />
              Test Connection
            </button>
            {twilioTestResult && (
              <motion.span
                initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }}
                className={cn('text-xs flex items-center gap-1',
                  twilioTestResult.success ? 'text-emerald-500' : 'text-red-500')}
              >
                {twilioTestResult.success ? <CheckCircle aria-hidden size={11} /> : <XCircle aria-hidden size={11} />}
                {twilioTestResult.message}
              </motion.span>
            )}
          </div>
        </div>
      </Section>

      {/* ── Xero ────────────────────────────────────────────────────────────── */}
      <Section icon={<BookOpen aria-hidden size={16} />} title="Xero (Accounting Integration)">
        <div className="space-y-4">
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/8 border border-amber-500/15">
            <AlertTriangle aria-hidden size={12} className="text-amber-500 flex-shrink-0" />
            <p className="text-[10px] text-amber-400/80">
              Xero integration is available but not yet active. Configure your credentials now and enable the sync when ready.
            </p>
          </div>

          <p className="text-xs text-muted-foreground leading-relaxed">
            Once active, Xero will sync client invoices and fee data directly into the Payments and AR screens.
          </p>

          <ApiKeyField
            label="Client ID"
            storageKey="xeroClientId"
            currentValue={settings.xeroClientId}
            inputValue={xeroClientIdInput}
            onInputChange={setXeroClientIdInput}
            show={!!showFields['xeroClientId']}
            onToggleShow={() => toggleShow('xeroClientId')}
            placeholder={settings.xeroClientId ? 'Enter new Client ID to update…' : 'Xero OAuth 2.0 Client ID…'}
          />

          <ApiKeyField
            label="Client Secret"
            storageKey="xeroClientSecret"
            currentValue={settings.xeroClientSecret}
            inputValue={xeroClientSecretInput}
            onInputChange={setXeroClientSecretInput}
            show={!!showFields['xeroClientSecret']}
            onToggleShow={() => toggleShow('xeroClientSecret')}
            placeholder={settings.xeroClientSecret ? 'Enter new Client Secret to update…' : 'Xero OAuth 2.0 Client Secret…'}
          />

          <div className="p-3 rounded-lg bg-muted/30 border border-border text-xs space-y-1">
            <p className="font-semibold text-foreground">Setup:</p>
            <ol className="text-muted-foreground space-y-0.5 list-decimal list-inside">
              <li>Go to <a href="https://developer.xero.com" target="_blank" rel="noreferrer" className="text-primary hover:underline inline-flex items-center gap-0.5">developer.xero.com <ExternalLink aria-hidden size={9} /></a> and create an app</li>
              <li>Set OAuth 2.0 redirect URI to <code className="bg-muted px-1 rounded">http://localhost:8080/xero/callback</code></li>
              <li>Copy the Client ID and Client Secret above</li>
              <li>Enable the Xero sync in a future Settings update</li>
            </ol>
          </div>
        </div>
      </Section>

      {/* Appearance */}
      <Section icon={<Sun aria-hidden size={16} />} title="Appearance">
        <div className="space-y-4">
          <div className="space-y-2">
            <HardwareToggle value={hardwareTier} onChange={chooseHardwareTier} />
            <p className="text-xs text-muted-foreground">
              Lite turns off the background glow and every moving effect, for older or low-power computers.
              The choice applies straight away and is kept for this computer.
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            Choose how AETERNA CRM looks on this computer. "System" follows your Windows or macOS setting.
          </p>
          <div className="flex gap-3">
            {[
              { id: 'light', label: 'Light', icon: Sun },
              { id: 'dark', label: 'Dark', icon: Moon },
              { id: 'system', label: 'System', icon: Monitor },
            ].map((opt) => (
              <button
                key={opt.id}
                onClick={() => setPendingTheme(opt.id)}
                className={cn(
                  'flex-1 flex flex-col items-center gap-2 p-4 rounded-xl border transition-all hover:bg-accent outline-none',
                  pendingTheme === opt.id
                    ? 'border-primary bg-primary/5 text-primary ring-2 ring-primary/20'
                    : 'border-border bg-card'
                )}
              >
                <opt.icon size={20} />
                <span className="text-xs font-semibold">{opt.label}</span>
              </button>
            ))}
          </div>
        </div>
      </Section>

      {/* Design System */}
      <Section icon={<Shapes aria-hidden size={16} />} title="Design System">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Choose a distinct visual identity for your CRM. These affect shadows, borders, and materials.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { id: 'glass', label: 'Glass Morphism', icon: Layers, desc: 'Original frosted glass' },
              { id: 'bento', label: 'Bento Grid', icon: LayoutGrid, desc: 'Sharp, organized cards' },
              { id: 'neumorphic', label: 'Neumorphism', icon: Box, desc: 'Soft extruded surfaces' },
              { id: 'clay', label: 'Claymorphism', icon: Shapes, desc: 'Soft 3D clay look' },
              { id: 'skeuo', label: 'Skeuomorphism', icon: Layers, desc: 'Realistic materials' },
              { id: 'neo', label: 'Neo-Brutalism', icon: Zap, desc: 'Bold borders & vibrance' },
            ].map((opt) => (
              <button
                key={opt.id}
                onClick={() => setPendingStyle(opt.id as any)}
                className={cn(
                  'flex flex-col items-start gap-2 p-3 rounded-xl border transition-all hover:bg-accent text-left outline-none',
                  pendingStyle === opt.id
                    ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                    : 'border-border bg-card'
                )}
              >
                <div className={cn(
                  'w-8 h-8 rounded-lg flex items-center justify-center',
                  pendingStyle === opt.id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                )}>
                  <opt.icon size={18} />
                </div>
                <div>
                  <p className="text-xs font-bold">{opt.label}</p>
                  <p className="text-[10px] text-muted-foreground">{opt.desc}</p>
                </div>
              </button>
            ))}
          </div>

          {/* Apply Button specifically for Appearance */}
          <div className="pt-2">
            <button
              onClick={handleApplyAppearance}
              disabled={applying || !hasAppearanceChanges}
              className={cn(
                'flex items-center gap-2 px-6 py-2 rounded-lg text-xs font-bold transition-all shadow-sm',
                hasAppearanceChanges
                  ? 'bg-primary text-primary-foreground hover:opacity-90 active:scale-[0.98]'
                  : 'bg-muted text-muted-foreground cursor-not-allowed grayscale'
              )}
            >
              {applying ? <RefreshCw aria-hidden size={12} className="animate-spin" /> : <Zap aria-hidden size={12} />}
              Apply Appearance Changes
            </button>
          </div>
        </div>
      </Section>

      {/* Sample data: partners only, and only for a practice with no clients */}
      {isAdmin && (
      <Section icon={<FlaskConical aria-hidden size={16} />} title="Sample Data">
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Sample clients for trying the app out. They can only be added while the practice has no clients of its own, and nothing is deleted.
          </p>
          <button
            onClick={async () => {
              if (await confirmAction({ title: 'Add sample clients to try the app?', body: 'This only works while the practice has no clients yet. Nothing is deleted.', confirm: 'Add sample clients' })) {
                const res = await window.api.seedSampleData()
                if (res.success) tell(true, `Added ${res.count} sample clients.`)
                else tell(false, res.error || 'The sample clients couldn’t be added.')
              }
            }}
            className="flex items-center gap-2 px-4 py-2 rounded-lg border border-input hover:bg-accent transition-colors text-sm font-medium"
          >
            <Database aria-hidden size={14} />
            Add Sample Clients
          </button>
        </div>
      </Section>
      )}

      {/* Notifications */}
      <Section icon={<Bell aria-hidden size={16} />} title="Notifications">
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Deadlines, Companies House changes, follow-ups, tasks, backups and the licence are listed under Activity → Notifications and on the bell, for each person.
          </p>
          <Toggle
            label="Also show desktop notifications when the app isn’t in front"
            checked={settings.notificationsEnabled}
            onChange={(v) => setSettings(s => s ? { ...s, notificationsEnabled: v } : s)}
          />
          <div>
            <label htmlFor="settings-deadline-days" className="text-xs font-medium text-muted-foreground block mb-1.5">
              Tell people about deadlines this many days ahead
            </label>
            <input id="settings-deadline-days"
              type="number"
              min={1} max={365}
              value={settings.deadlineAlertDays}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10)
                setSettings(s => s ? { ...s, deadlineAlertDays: Number.isFinite(n) ? Math.min(Math.max(n, 1), 365) : 30 } : s)
              }}
              className="w-24 h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              data-selectable
            />
          </div>
        </div>
      </Section>

      {/* The assistant (Ollama, on this computer) */}
      <Section icon={<Brain aria-hidden size={16} />} title="The assistant">
        <div className="space-y-3">
          <AssistantStatusLine />
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="settings-model" className="text-xs font-medium text-muted-foreground block">Model</label>
              <button
                onClick={fetchModels}
                disabled={modelsLoading}
                className="text-[10px] text-primary hover:underline flex items-center gap-1"
              >
                <RefreshCw aria-hidden size={10} className={cn(modelsLoading && 'animate-spin')} />
                Refresh list
              </button>
            </div>
            <div className="flex gap-2">
              <select
                id="settings-model"
                value={availableModels.includes(settings.aiModel || 'llama3.1:8b') ? (settings.aiModel || 'llama3.1:8b') : 'custom'}
                onChange={(e) => {
                  const val = e.target.value
                  if (val !== 'custom') {
                    setSettings(s => s ? { ...s, aiModel: val } : s)
                  }
                }}
                className="flex-1 h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {availableModels.map(m => (
                  <option key={m} value={m}>{m}</option>
                ))}
                {!availableModels.includes(settings.aiModel || 'llama3.1:8b') && (
                   <option value={settings.aiModel || 'llama3.1:8b'}>{settings.aiModel || 'llama3.1:8b'} (custom)</option>
                )}
                <option value="custom">Another model, by name…</option>
              </select>
            </div>
            {( !availableModels.includes(settings.aiModel || 'llama3.1:8b') || settings.aiModel === 'custom' ) && (
              <input
                type="text"
                value={settings.aiModel === 'custom' ? '' : (settings.aiModel || 'llama3.1:8b')}
                aria-label="The model’s name"
                onChange={(e) => setSettings(s => s ? { ...s, aiModel: e.target.value } : s)}
                placeholder="The model’s name, for example mistral:7b"
                className="w-full mt-2 h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            )}
          </div>
          <div className="p-3 rounded-lg bg-muted/30 border border-border text-xs space-y-1">
            <p className="font-semibold text-foreground">Setting it up (once, free)</p>
            <ol className="text-muted-foreground space-y-0.5 list-decimal list-inside">
              <li>Download Ollama from ollama.com/download and install it. It runs on this computer.</li>
              <li>Open AI assistant, at the top of the window. A partner or manager can download the model from there, or run <code className="bg-muted px-1.5 py-0.5 rounded font-mono">ollama pull llama3.1:8b</code> in a terminal.</li>
              <li>The model downloads once (several gigabytes) and then works without the internet. Nothing you ask it leaves this computer.</li>
            </ol>
          </div>
          <p className="text-xs text-muted-foreground">Suggested: <code className="bg-muted px-1 rounded">llama3.1:8b</code> or <code className="bg-muted px-1 rounded">mistral:7b</code>. Both need about 8 GB of free memory; a smaller model answers faster on an older computer.</p>
        </div>
      </Section>

      {/* Problem reports */}
      <Section icon={<Shield aria-hidden size={16} />} title="Problem reports">
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            When something goes wrong, the details are saved on this computer only. Nothing is sent without you.
          </p>
          <p className="text-sm text-muted-foreground">
            Report a problem makes a detailed report, with the likely cause, for <strong>{DEBUG_SUPPORT_EMAIL}</strong>. For anything else, email <strong>{SUPPORT_EMAIL}</strong> or call <strong>{SUPPORT_PHONE}</strong>.
          </p>
          <button
            type="button"
            onClick={() => reportProblem({ kind: 'request', where: 'Settings' })}
            className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted/40 focus:outline-none focus:ring-2 focus:ring-ring"
            data-testid="settings-report-problem"
          >
            Report a problem
          </button>
        </div>
      </Section>

      {/* ── Firm Profile Settings ─────────────────────────────────────── */}
      {isAdmin && (
        <Section icon={<Building2 aria-hidden size={16} />} title="Firm Profile & Branding">
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Standardized configurations impacting your app reports and external AI communications.</p>

            <div>
              <label htmlFor="settings-registered-firm-name" className="text-xs font-medium text-muted-foreground block mb-1.5">Registered Firm Name</label>
              <input id="settings-registered-firm-name"
                type="text"
                value={settings.firm_name ?? ''}
                onChange={(e) => setSettings(s => s ? { ...s, firm_name: e.target.value } : s)}
                placeholder="e.g. Acme Accountancy Ltd"
                className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="settings-brand-tone-for-ai" className="text-xs font-medium text-muted-foreground block mb-1.5">Brand Tone (For AI)</label>
                <select id="settings-brand-tone-for-ai"
                  value={settings.brand_voice ?? 'Corporate'}
                  onChange={(e) => setSettings(s => s ? { ...s, brand_voice: e.target.value as any } : s)}
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {['Corporate', 'Casual', 'Technical', 'Friendly', 'Direct'].map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="settings-preferred-currency" className="text-xs font-medium text-muted-foreground block mb-1.5">Preferred Currency</label>
                <input id="settings-preferred-currency"
                  type="text"
                  value={settings.preferred_currency ?? 'GBP'}
                  onChange={(e) => setSettings(s => s ? { ...s, preferred_currency: e.target.value } : s)}
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="settings-internal-reporting-format" className="text-xs font-medium text-muted-foreground block mb-1.5">Internal Reporting Format</label>
                <select id="settings-internal-reporting-format"
                  value={settings.reporting_preferences?.internal_format ?? 'concise'}
                  onChange={(e) => setSettings(s => s ? { ...s, reporting_preferences: { ...(s.reporting_preferences || { internal_format: 'concise', external_format: 'concise' }), internal_format: e.target.value as 'concise' | 'detailed' } } : s)}
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="concise">Concise</option>
                  <option value="detailed">Detailed</option>
                </select>
              </div>
              <div>
                <label htmlFor="settings-external-reporting-format" className="text-xs font-medium text-muted-foreground block mb-1.5">External Reporting Format</label>
                <select id="settings-external-reporting-format"
                  value={settings.reporting_preferences?.external_format ?? 'detailed'}
                  onChange={(e) => setSettings(s => s ? { ...s, reporting_preferences: { ...(s.reporting_preferences || { internal_format: 'concise', external_format: 'concise' }), external_format: e.target.value as 'concise' | 'detailed' } } : s)}
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="concise">Concise</option>
                  <option value="detailed">Detailed</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="settings-global-email-signature" className="text-xs font-medium text-muted-foreground block mb-1.5">Global Email Signature</label>
              <textarea id="settings-global-email-signature"
                value={settings.email_signature ?? '--\\nSystem Generated'}
                onChange={(e) => setSettings(s => s ? { ...s, email_signature: e.target.value } : s)}
                placeholder="--\nAcme Accounting\n123 Street"
                className="w-full h-20 p-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1.5">Legal Disclaimer</label>
              <Toggle label="Append confidentiality disclaimers" checked={settings.legal_disclaimer_active ?? false} onChange={v => setSettings(s => s ? {...s, legal_disclaimer_active: v} : s)} />
              {settings.legal_disclaimer_active && (
                <textarea
                  aria-label="Disclaimer text"
                  value={settings.disclaimer_text ?? 'This email is confidential and intended solely for the use of the individual to whom it is addressed...'}
                  onChange={e => setSettings(s => s ? {...s, disclaimer_text: e.target.value} : s)}
                  className="mt-2 w-full h-20 p-2 text-[10px] rounded border bg-background"
                />
              )}
            </div>
          </div>
        </Section>
      )}

      {/* ── Firm Entity Data (Admin Only) ─────────────────────────────── */}
      {isAdmin && firmData && (
        <Section icon={<Building2 aria-hidden size={16} />} title="Firm Entity Details">
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Detailed firm registry data used for invoicing, statements, and official communications.</p>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="settings-legal-name" className="text-xs font-medium text-muted-foreground block mb-1.5">Legal Name *</label>
                <input id="settings-legal-name"
                  type="text"
                  value={firmData.name}
                  onChange={e => setFirmData(f => f ? {...f, name: e.target.value} : f)}
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div>
                <label htmlFor="settings-registration-number" className="text-xs font-medium text-muted-foreground block mb-1.5">Registration Number</label>
                <input id="settings-registration-number"
                  type="text"
                  value={firmData.registration_number ?? ''}
                  onChange={e => setFirmData(f => f ? {...f, registration_number: e.target.value} : f)}
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="settings-email" className="text-xs font-medium text-muted-foreground block mb-1.5">Email *</label>
                <input id="settings-email"
                  type="email"
                  value={firmData.email ?? ''}
                  onChange={e => setFirmData(f => f ? {...f, email: e.target.value} : f)}
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div>
                <label htmlFor="settings-phone" className="text-xs font-medium text-muted-foreground block mb-1.5">Phone</label>
                <input id="settings-phone"
                  type="text"
                  value={firmData.phone ?? ''}
                  onChange={e => setFirmData(f => f ? {...f, phone: e.target.value} : f)}
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            </div>

            <div role="group" aria-labelledby="settings-address" className="space-y-2">
              <p id="settings-address" className="text-xs font-medium text-muted-foreground block">Address</p>
              <input aria-label="Address line 1" type="text" placeholder="Line 1" value={firmData.address_line1 ?? ''} onChange={e => setFirmData(f => f ? {...f, address_line1: e.target.value} : f)} className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"/>
              <input aria-label="Address line 2" type="text" placeholder="Line 2" value={firmData.address_line2 ?? ''} onChange={e => setFirmData(f => f ? {...f, address_line2: e.target.value} : f)} className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"/>
              <div className="grid grid-cols-3 gap-2">
                <input aria-label="Town or city" type="text" placeholder="Town or city" value={firmData.city ?? ''} onChange={e => setFirmData(f => f ? {...f, city: e.target.value} : f)} className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"/>
                <input aria-label="Postcode" type="text" placeholder="Postcode" value={firmData.postcode ?? ''} onChange={e => setFirmData(f => f ? {...f, postcode: e.target.value} : f)} className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"/>
                <input aria-label="Country" type="text" placeholder="Country" value={firmData.country ?? ''} onChange={e => setFirmData(f => f ? {...f, country: e.target.value} : f)} className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"/>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="settings-time-zone" className="text-xs font-medium text-muted-foreground block mb-1.5">Time Zone</label>
                <input id="settings-time-zone"
                  type="text"
                  value={firmData.time_zone ?? ''}
                  onChange={e => setFirmData(f => f ? {...f, time_zone: e.target.value} : f)}
                  placeholder="Europe/London"
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div>
                <label htmlFor="settings-locale" className="text-xs font-medium text-muted-foreground block mb-1.5">Locale</label>
                <input id="settings-locale"
                  type="text"
                  value={firmData.locale ?? ''}
                  onChange={e => setFirmData(f => f ? {...f, locale: e.target.value} : f)}
                  placeholder="en-GB"
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            </div>

            <div>
              <label htmlFor="settings-logo-path-url" className="text-xs font-medium text-muted-foreground block mb-1.5">Logo Path / URL</label>
              <input id="settings-logo-path-url"
                type="text"
                value={firmData.logo_path ?? ''}
                onChange={e => setFirmData(f => f ? {...f, logo_path: e.target.value} : f)}
                className="w-full h-9 px-3 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={handleSaveFirmData}
                disabled={savingFirmData || !firmData.name || !firmData.email}
                className={cn(
                  'flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium transition-all text-white',
                  saved ? 'bg-emerald-500' : 'bg-primary hover:opacity-90',
                  (savingFirmData || !firmData.name || !firmData.email) && 'opacity-50 grayscale'
                )}
              >
                {savingFirmData ? <RefreshCw aria-hidden size={12} className="animate-spin" /> : saved ? <CheckCircle aria-hidden size={12} /> : <Save aria-hidden size={12} />}
                {saved ? 'Saved!' : savingFirmData ? 'Saving...' : 'Save Firm Data'}
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* ── Backups (partners and managers) ─────────────────────────────────── */}
      <BackupsSection role={user?.role} />

      {/* Save */}
      <button
        onClick={handleSave}
        disabled={saving}
        className={cn(
          'flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-medium transition-all',
          saved
            ? 'bg-emerald-500 text-white'
            : 'bg-primary text-primary-foreground hover:opacity-90',
          saving && 'opacity-70'
        )}
      >
        {saving ? <RefreshCw aria-hidden size={14} className="animate-spin" /> : saved ? <CheckCircle aria-hidden size={14} /> : null}
        {saved ? 'Saved!' : saving ? 'Saving…' : 'Save Settings'}
      </button>
    </div>
  )
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="bg-card border border-border rounded-xl p-5">
      <div className="flex items-center gap-2 mb-4">
        <span className="text-primary">{icon}</span>
        <h3 className="font-semibold text-sm">{title}</h3>
      </div>
      {children}
    </div>
  )
}

function ApiKeyField({
  label, storageKey, currentValue, inputValue, onInputChange, show, onToggleShow, placeholder,
}: {
  label: string
  storageKey: string
  currentValue: string | null | undefined
  inputValue: string
  onInputChange: (v: string) => void
  show: boolean
  onToggleShow: () => void
  placeholder: string
}) {
  return (
    <div>
      <label htmlFor={`key-${storageKey}`} className="text-xs font-medium text-muted-foreground block mb-1.5">{label}</label>
      <div className="relative">
        <input
          id={`key-${storageKey}`}
          type={show ? 'text' : 'password'}
          value={inputValue || (currentValue ?? '')}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder={placeholder}
          className="w-full h-9 px-3 pr-9 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          data-selectable
        />
        <button
          type="button"
          onClick={onToggleShow}
          className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
          aria-label={show ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()}`}
          aria-pressed={show}
        >
          {show ? <EyeOff aria-hidden size={14} /> : <Eye aria-hidden size={14} />}
        </button>
      </div>
      {currentValue && !inputValue && (
        <p className="text-[10px] text-emerald-500 mt-0.5 flex items-center gap-1">
          <CheckCircle aria-hidden size={9} /> Saved · enter new value to update
        </p>
      )}
    </div>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between cursor-pointer group">
      <span className="text-sm text-foreground/80">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cn(
          'w-10 h-5 shrink-0 rounded-full transition-colors relative focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aether',
          checked ? 'bg-primary' : 'bg-muted'
        )}
      >
        <span className={cn(
          // left-0: a button centres its content, which would otherwise start the knob mid-track.
          'absolute left-0 top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-[22px]' : 'translate-x-0.5'
        )} />
      </button>
    </label>
  )
}

/** The assistant's state on this computer, with a way to it. */
function AssistantStatusLine(): JSX.Element {
  const { status, error, checking, refresh } = useAiStatus()
  const navigateTo = useUiStore((s) => s.navigateTo)
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border px-3 py-2 text-xs" data-testid="settings-ai-status">
      <span className={status?.state === 'ready' ? 'text-emerald-300/90' : 'text-muted-foreground'}>
        {error ? error : status ? aiStateText(status) : 'Checking…'}
      </span>
      <button type="button" onClick={() => void refresh()} disabled={checking} className="text-primary hover:underline disabled:opacity-50">
        Check again
      </button>
      <button type="button" onClick={() => navigateTo('ai')} className="text-primary hover:underline">
        Open the assistant
      </button>
    </div>
  )
}
