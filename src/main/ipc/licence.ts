/** IPC: licensing. Exempt from the read-only gate, so an expired install can always be re-activated. */
import { ipcMain } from 'electron'
import type { IpcResult, LicenceActivation, LicenceStatus } from '@shared/types'
import { broadcastLicence, getLicence } from '../licence'
import { LicenceError } from '../licence/service'

export function registerLicenceHandlers(): void {
  ipcMain.handle('licence:status', (): LicenceStatus => getLicence().status())

  ipcMain.handle('licence:machine-code', (): string => getLicence().machineCode)

  ipcMain.handle('licence:activate', (_e, key: unknown): IpcResult<LicenceActivation> => {
    try {
      // A key is about 170–330 characters, depending on the firm's name; allow for spaces and line breaks.
      if (typeof key !== 'string' || key.length > 1000) {
        throw new LicenceError('format', 'That is not a complete licence key.')
      }
      const result = getLicence().activate(key)
      broadcastLicence('licence:changed', result.status)
      return { ok: true, data: result }
    } catch (err) {
      if (!(err instanceof LicenceError)) console.error('[licence] activation failed', err)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
}
