/** system.ts — health check, version and local crash reports. */
import { app, ipcMain } from 'electron'
import type { AboutInfo } from '@shared/types'
import { release } from 'node:os'
import { join } from 'node:path'
import { saveCrashReport, type CrashReport } from '../system/crash-reports'

export function registerSystemHandlers(): void {
  ipcMain.handle('system:ping', () => ({ ok: true as const, ts: Date.now() }))
  ipcMain.handle('system:get-app-version', () => app.getVersion())
  ipcMain.handle('system:about', (): AboutInfo => ({
    product: 'AETERNA CRM', version: app.getVersion(), electron: process.versions.electron ?? '', chrome: process.versions.chrome ?? '',
    node: process.versions.node, platform: process.platform, arch: process.arch
  }))
  // Saved on this PC only. Nothing is sent anywhere.
  ipcMain.handle('crash:send', (_e, report: CrashReport) => {
    try {
      saveCrashReport(join(app.getPath('userData'), 'crash-reports'), report, {
        platform: process.platform,
        arch: process.arch,
        os: release(),
        electron: process.versions.electron ?? '',
        app: app.getVersion()
      })
    } catch (err) {
      console.error('[crash] Could not save the crash report:', err)
    }
  })
}
