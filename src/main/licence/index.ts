/**
 * Licensing — Electron wiring.
 *
 * Startup order matters (see docs/LICENSING.md):
 *   initializeLedger() → initLicensing(db) → register*Handlers() → reportIpcWiring() → startLicenceReminders()
 * The gate only sees handlers registered after initLicensing().
 */
import { app, BrowserWindow, ipcMain, Notification } from 'electron'
import { join } from 'node:path'
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { LicenceStatus } from '@shared/types'
import { PRELOAD_INVOKE_CHANNELS } from '@shared/ipc-channels'
import { getLedger } from '../database'
import { installIpcGate, READ_ONLY_CODE, STORAGE_READ_ONLY_CODE, wiringReport, type IpcGate, type IpcLike, type WriteGuard } from './gate'
import { readMachineId } from './machine'
import { REVOKED, TRUSTED_KEYS } from './public-keys'
import { LicenceService } from './service'
import { dbSink, fileSink, outsideCopy } from './store'

let service: LicenceService | null = null
let gate: IpcGate | null = null
let guards: WriteGuard[] = []

export function initLicensing(db: Database): LicenceService {
  const identity = readMachineId()
  if (identity.source === 'fallback') console.warn('[licence] OS machine id unavailable; using a hardware-based fallback')
  service = new LicenceService({
    sinks: [
      fileSink(join(app.getPath('userData'), 'licence.json'), 'licence file'),
      dbSink(db),
      // Beside the app's own folder, so deleting that folder does not restart the trial.
      fileSink(join(app.getPath('appData'), '.aeterna-licence'), 'shadow file'),
      // Outside every app folder: the registry (Windows), Library (macOS), the state folder (Linux).
      outsideCopy(process.platform, app.getPath('home'), process.env)
    ],
    machineId: identity.id,
    trustedKeys: TRUSTED_KEYS,
    revoked: REVOKED
  })
  guards = [
    {
      // Never accept work that would silently vanish: locked or in-memory databases are not saved.
      code: STORAGE_READ_ONLY_CODE,
      allows: () => !['locked', 'in-memory-fallback'].includes(getLedger().mode),
      reason: () => getLedger().notice ?? 'The practice database is not being saved, so changes are refused.'
    },
    {
      code: READ_ONLY_CODE,
      allows: () => getLicence().isActive(),
      reason: () => getLicence().status().state === 'trial_expired'
        ? 'Your free trial has ended, so the app is read-only. Enter a licence key to make changes.'
        : 'Your licence has expired, so the app is read-only. Enter a licence key to make changes.'
    }
  ]
  gate = installIpcGate(ipcMain as unknown as IpcLike, { guards })
  return service
}

/**
 * Why changes are refused right now, or null. For work that changes data
 * outside a write channel — the assistant's tools run inside 'ai:chat'.
 */
export function writeRefusal(): string | null {
  const refused = guards.find((g) => !g.allows())
  return refused ? refused.reason() : null
}

/**
 * Why a change would not be saved right now (the database is locked, or held
 * in memory), or null. For security housekeeping that must still work when
 * the licence has run out — changing the vault passphrase — but must never
 * look done when it would vanish at the next start.
 */
export function storageRefusal(): string | null {
  const storage = guards.find((g) => g.code === STORAGE_READ_ONLY_CODE)
  return storage && !storage.allows() ? storage.reason() : null
}

export function getLicence(): LicenceService {
  if (!service) throw new Error('Licensing has not been initialised')
  return service
}

export function broadcastLicence(channel: 'licence:changed' | 'licence:reminder', status: LicenceStatus): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, status)
}

const longDate = (iso: string | null): string =>
  iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : ''

function notify(s: LicenceStatus): void {
  if (!Notification.isSupported()) return
  const days = s.daysRemaining === 1 ? '1 day' : `${s.daysRemaining} days`
  if (s.state === 'grace') {
    new Notification({
      title: `Your licence ended on ${longDate(s.validUntil)}`,
      body: `Everything keeps working for ${days} more. After ${longDate(s.graceEndsOn)} the app is read-only until a new licence key is entered.`
    }).show()
    return
  }
  const what = s.state === 'trial' ? 'Your free trial' : 'Your licence'
  new Notification({
    title: `${what} ends in ${days}`,
    body: s.state === 'trial'
      ? `The trial continues until ${longDate(s.validUntil)}. Enter a licence key at any time.`
      : `Access continues until ${longDate(s.validUntil)}. A renewal key adds a full year from that date.`
  }).show()
}

/** Daily reminder while 30 days or fewer remain, and an event the moment access changes. */
export function startLicenceReminders(): () => void {
  let lastActive = getLicence().status().active
  const tick = (): void => {
    try {
      const reminder = getLicence().takeReminder()
      if (reminder) {
        notify(reminder)
        broadcastLicence('licence:reminder', reminder)
      }
      const s = getLicence().status()
      if (s.active !== lastActive) {
        lastActive = s.active
        broadcastLicence('licence:changed', s)
      }
    } catch (err) {
      console.error('[licence] reminder check failed', err)
    }
  }
  const first = setTimeout(tick, 15_000)
  const every = setInterval(tick, 6 * 3_600_000)
  return () => {
    clearTimeout(first)
    clearInterval(every)
  }
}

/** Logs preload channels with no main-process handler. Call after every register*Handlers(). */
export function reportIpcWiring(): { missing: string[]; unexposed: string[] } {
  if (!gate) return { missing: [], unexposed: [] }
  const report = wiringReport(gate.registered, PRELOAD_INVOKE_CHANNELS)
  if (report.missing.length) {
    console.warn(`[ipc] ${report.missing.length} preload channel(s) have no handler: ${report.missing.join(', ')}`)
  }
  return report
}
