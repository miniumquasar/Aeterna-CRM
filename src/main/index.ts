/**
 * AETERNA CRM — main process entry.
 *
 * Start-up runs in one fixed order (startup/run-startup.ts logs every step to
 * <data folder>/logs/startup.log, and a step that fails is shown on screen):
 *
 *   1. single-instance lock and Windows app ID
 *   2. data folder, bringing in data left by earlier builds
 *   3. database: restore if one was asked for, key, open, migrations
 *   4. field encryption, and the one-time conversion of old encrypted values
 *   5. licence (installs the write gate before any handler registers)
 *   6. every handler group
 *   7. wiring report: any preload channel without a handler
 *   8. main window, locked down
 *   9. background jobs: notifications, Companies House checks and the stream,
 *      scheduled backups, licence reminders, signing out after a time without use
 */
import { app, BrowserWindow, dialog, session, shell } from 'electron'
import { appendFileSync, mkdirSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { closeLedger, currentDatabaseKey, getLedger, initializeLedger } from './database'
import { getDb, logAction } from './db/schema'
import { getLicence, initLicensing, reportIpcWiring, startLicenceReminders } from './licence'
import { alertWindow } from './records/notifications'
import { FieldCipher, setFieldCipher } from './services/encryption'
import { convertLegacySecrets } from './security/convert-legacy'
import { legacySources } from './security/legacy-sources'
import { startCompaniesHouseWatch, stopCompaniesHouseWatch } from './services/ch-watch'
import { setStreamBase } from './services/ch-streaming'
import { setCompaniesHouseBase } from './services/companies-house'
import { startNotifier, stopNotifier } from './services/notifier'
import { startAuditSealer } from './services/audit-sealer'
import { bringDataFromEarlierBuilds } from './startup/data-folder'
import { bringDocumentsIn } from './startup/documents-folder'
import { runStartup, type StartupStep } from './startup/run-startup'
import { saveCrashReport } from './system/crash-reports'
import { setMainWindow } from './window-events'
import { installAppMenu } from './app-menu'
import { registerIpcHandlers } from './ipc-handlers'
import { registerActivityHandlers } from './ipc/activity'
import { registerAiChatHandlers, stopAiDownloads } from './ipc/ai-chat'
import { registerArHandlers } from './ipc/ar'
import { getCurrentUser, registerAuthHandlers, startIdleWatch } from './ipc/auth'
import { backupService, registerBackupHandlers, startBackupScheduler, stopBackupScheduler } from './ipc/backup'
import { registerClientHandlers } from './ipc/clients'
import { registerCommunicationsHandlers } from './ipc/communications'
import { registerCompanyHandlers } from './ipc/companies'
import { registerComplianceHandlers } from './ipc/compliance'
import { registerDataHandlers } from './ipc/data'
import { registerDocumentHandlers } from './ipc/documents'
import { registerEmailHandlers } from './ipc/email'
import { registerEmailTemplateHandlers } from './ipc/email-templates'
import { registerFortressHandlers } from './ipc/fortress'
import { registerImportHandlers } from './ipc/import'
import { registerLicenceHandlers } from './ipc/licence'
import { registerOnboardingHandlers } from './ipc/onboarding'
import { registerOracleHandlers } from './ipc/oracle'
import { registerPulseHandlers } from './ipc/pulse'
import { registerRecoveryHandlers } from './ipc/recovery'
import { registerReferenceHandlers } from './ipc/references'
import { registerReportHandlers } from './ipc/reports'
import { registerRegisterHandlers } from './ipc/registers'
import { getApiKey, getSelectedEndpoints, getSetting, getStreamKey, registerSettingsHandlers, setSetting } from './ipc/settings'
import { registerSetupHandlers } from './ipc/setup'
import { registerSystemHandlers } from './ipc/system'

export const APP_ID = 'uk.co.bitopi.aeternacrm'

// Packaging check (scripts/asar-tamper-check.mjs): show that the app's own code ran,
// then stop at once — before any data folder, database or window is touched.
if (process.env.AETERNA_CHECK_APP_STARTS === '1') {
  writeSync(1, 'AETERNA-APP-CODE-RAN\n')
  process.exit(0)
}

// British English, whatever language the computer is set to: date boxes read
// day/month/year, as the practice writes dates. (Many UK computers run in US English.)
app.commandLine.appendSwitch('lang', 'en-GB')

/** Folders earlier builds may have used; data is copied from the first that has a database. */
const EARLIER_FOLDERS = ['companies-house-crm', 'AETERNA', 'aeterna', 'Companies House CRM']

let mainWindow: BrowserWindow | null = null
let stopReminders: (() => void) | null = null
let stopIdleWatch: (() => void) | null = null
let stopSealer: (() => void) | null = null

const logDir = (): string => join(app.getPath('userData'), 'logs')
function log(line: string): void {
  const stamped = `${new Date().toISOString()} ${line}`
  console.log(stamped)
  try {
    mkdirSync(logDir(), { recursive: true })
    appendFileSync(join(logDir(), 'startup.log'), stamped + '\n')
  } catch {
    /* logging must never stop start-up */
  }
}

// Any https or mailto link opens outside the app; nothing else is followed.
const isExternalLink = (url: string): boolean => /^(https:|mailto:)/i.test(url)

function createWindow(): BrowserWindow {
  // CommonJS preload (see electron.vite.config.ts): required by the sandboxed window.
  const preload = join(import.meta.dirname, '../preload/index.cjs')
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#05070c',
    title: 'AETERNA CRM',
    // Windows and Linux: the app's menu stays out of sight until Alt is pressed (the window has its own title bar).
    autoHideMenuBar: true,
    // Windows and macOS take the icon from the installed app; Linux needs it on the window.
    ...(process.platform === 'linux' ? { icon: join(app.getAppPath(), 'resources', 'icon.png') } : {}),
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
      // The developer tools are for development builds only.
      devTools: !app.isPackaged
    }
  })
  win.once('ready-to-show', () => win.show())

  // No pop-up windows: links that should leave the app open in the browser or mail app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalLink(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // The window never navigates away from the app.
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) {
      event.preventDefault()
      if (isExternalLink(url)) void shell.openExternal(url)
    }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  return win
}

function steps(): StartupStep[] {
  return [
    {
      name: 'Data folder',
      critical: false,
      run: () => {
        const moved = bringDataFromEarlierBuilds(
          app.getPath('userData'),
          EARLIER_FOLDERS.map((f) => join(app.getPath('appData'), f))
        )
        if (moved.from) log(`Brought data across from ${moved.from}`)
      }
    },
    {
      name: 'Database',
      critical: true,
      run: () => {
        const ledger = initializeLedger()
        if (ledger.notice) log(`Database notice: ${ledger.notice}`)
      }
    },
    {
      name: 'Encryption and conversion of older values',
      critical: false,
      run: async () => {
        const key = currentDatabaseKey()
        if (typeof key !== 'string') {
          setFieldCipher(null)
          return
        }
        const cipher = FieldCipher.fromDatabaseKey(key)
        setFieldCipher(cipher)
        const conversionDir = join(app.getPath('userData'), 'conversion')
        const result = await convertLegacySecrets({
          db: getLedger().db,
          cipher,
          legacy: async () => legacySources(),
          writeRollback: (contents) => {
            mkdirSync(conversionDir, { recursive: true })
            const file = join(conversionDir, `legacy-settings-${Date.now()}.json`)
            writeFileSync(file, contents, { mode: 0o600 })
            return file
          },
          audit: (action, detail) => logAction(null, 'system', action, 'app_settings', undefined, undefined, detail)
        })
        if (result.ran && (result.converted.length || result.unreadable.length)) {
          log(`Converted ${result.converted.length} stored secret(s); ${result.unreadable.length} could not be read and need re-entering.`)
        }
      }
    },
    {
      name: 'Documents folder',
      critical: false,
      run: () => {
        const r = bringDocumentsIn(
          getLedger().db,
          join(app.getPath('userData'), 'documents'),
          EARLIER_FOLDERS.map((f) => join(app.getPath('appData'), f))
        )
        if (r.relinked || r.missing) log(`Documents from an earlier folder: ${r.relinked} brought in (${r.copied} copied), ${r.missing} not found.`)
      }
    },
    { name: 'Licence', critical: true, run: () => void initLicensing(getLedger().db) },
    {
      name: 'Handlers',
      critical: true,
      run: () => {
        registerIpcHandlers()
        registerAuthHandlers()
        registerSystemHandlers()
        registerBackupHandlers()
        registerRecoveryHandlers()
        registerLicenceHandlers()
        registerSettingsHandlers()
        registerSetupHandlers()
        registerClientHandlers()
        registerCompanyHandlers()
        registerComplianceHandlers()
        registerArHandlers()
        registerActivityHandlers()
        registerCommunicationsHandlers()
        registerEmailHandlers()
        registerEmailTemplateHandlers()
        registerDocumentHandlers()
        registerAiChatHandlers()
        registerImportHandlers()
        registerRegisterHandlers()
        registerOnboardingHandlers()
        registerReferenceHandlers()
        registerDataHandlers()
        registerReportHandlers()
        registerPulseHandlers()
        registerOracleHandlers()
        registerFortressHandlers()
      }
    },
    {
      name: 'Wiring report',
      critical: false,
      run: () => {
        const report = reportIpcWiring()
        if (report.missing.length) log(`Channels without a handler: ${report.missing.join(', ')}`)
      }
    },
    {
      name: 'Main window',
      critical: true,
      run: () => {
        installAppMenu()
        mainWindow = createWindow()
        setMainWindow(mainWindow)
        mainWindow.on('closed', () => {
          mainWindow = null
          setMainWindow(null)
        })
      }
    },
    {
      name: 'Background jobs',
      critical: false,
      run: () => {
        // A stand-in Companies House on this computer, for checking the app: development builds only.
        if (!app.isPackaged) {
          if (process.env.AETERNA_CH_BASE) setCompaniesHouseBase(process.env.AETERNA_CH_BASE)
          if (process.env.AETERNA_CH_STREAM_BASE) setStreamBase(process.env.AETERNA_CH_STREAM_BASE)
        }
        const signedIn = (): { id: number; name: string; role: 'partner' | 'manager' | 'staff' } | null => {
          const u = getCurrentUser()
          return u ? { id: u.id, name: u.name, role: u.role } : null
        }
        // Companies House: the daily check of each client company, and the stream when a streaming key is saved.
        startCompaniesHouseWatch({ apiKey: getApiKey, streamKey: getStreamKey, endpoints: getSelectedEndpoints, setting: getSetting, saveSetting: setSetting, whoIsSignedIn: signedIn })
        // Notifications for whoever is signed in, and nothing while nobody is.
        startNotifier({
          whoIsSignedIn: signedIn,
          facts: () => {
            const b = backupService().status()
            return {
              licence: getLicence().status(),
              backup: { lastBackupAt: b.lastBackup?.at ?? null, lastError: b.lastError, schedule: b.settings.schedule, folderProblem: b.folderProblem }
            }
          },
          settings: () => ({ alertDays: alertWindow(getSetting('deadline_alert_days') || 30), desktop: getSetting('notifications_enabled') !== 'false' })
        })
        stopReminders = startLicenceReminders()
        // Scheduled backups: the first check soon after start (a backup missed while the PC was off is made then).
        startBackupScheduler()
        // Signing out after the chosen time without use (Settings → People).
        stopIdleWatch = startIdleWatch()
        // Seals on the audit log: a minute after start, every hour, and as the app closes.
        stopSealer = startAuditSealer({ db: getDb, log: (message, err) => log(`${message}: ${err instanceof Error ? err.message : String(err)}`) })
      }
    }
  ]
}

// ── 1. One running copy, and the Windows app ID ──────────────────────────────
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID)

  process.on('uncaughtException', (err) => {
    log(`Uncaught error: ${err.stack ?? err.message}`)
    try {
      saveCrashReport(join(app.getPath('userData'), 'crash-reports'), { message: err.message, stack: err.stack, includeSystemInfo: true, appVersion: app.getVersion() }, { platform: process.platform, arch: process.arch })
    } catch {
      /* nothing more to do */
    }
  })

  void app.whenReady().then(async () => {
    // Deny every permission a page might ask for, except writing to the clipboard (Copy buttons).
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'clipboard-sanitized-write'))
    log(`AETERNA CRM ${app.getVersion()} starting`)
    const report = await runStartup(steps(), log)
    if (!report.ok && report.failed) {
      dialog.showErrorBox(
        'AETERNA CRM couldn’t start',
        `${report.failed.step}: ${report.failed.error}\n\nThe start-up log is in ${join(logDir(), 'startup.log')}. Nothing has been changed.`
      )
      app.exit(1)
      return
    }
    for (const w of report.warnings) log(`Started with a warning in "${w.step}": ${w.error}`)
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && report().ready) {
      mainWindow = createWindow()
      setMainWindow(mainWindow)
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    stopBackupScheduler()
    stopNotifier()
    stopCompaniesHouseWatch()
    stopReminders?.()
    stopIdleWatch?.()
    stopAiDownloads()
    stopSealer?.()
    closeLedger()
  })
}

/** Whether start-up got as far as the window (used when macOS reopens the app). */
function report(): { ready: boolean } {
  try {
    getLedger()
    return { ready: true }
  } catch {
    return { ready: false }
  }
}

