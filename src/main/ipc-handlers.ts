import { ipcMain } from 'electron'
import type { SystemStatus } from '@shared/types'
import { getLedger } from './database'

/**
 * IPC handlers (Layer B — autonomous services).
 *
 * Design rule: every handler returns a small, bounded payload.
 *   - Queries that could return large rowsets use LIMIT/OFFSET ("chunked IPC")
 *     so the renderer thread never stutters from a giant JSON deserialize.
 *   - Every handler sanitizes inputs and wraps in try/catch so a single
 *     bad call can never bring down the main process.
 */

const MAX_LIMIT = 200

type ClientRow = {
  id: number
  name: string
  status: string
  risk_level: string
  last_sync_at: number
}

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

function clampLimit(n: unknown): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.floor(n) : 50
  return Math.max(1, Math.min(MAX_LIMIT, v))
}

function clampOffset(n: unknown): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.floor(n) : 0
  return Math.max(0, v)
}

export function registerIpcHandlers(): void {
  // ---- System status ----
  // ---- System status (Core only) ----
  ipcMain.handle('system:status', async (): Promise<IpcResult<SystemStatus>> => {
    try {
      const { db, mode, path, keySource, notice, restore } = getLedger()
      const schema = db.pragma('user_version', { simple: true }) as number
      return { ok: true, data: { mode, path, schema, keySource, notice, restore: restore?.notice ? { restored: restore.restored, message: restore.notice } : null } }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  // ---- Note: Standard CRM handlers (clients:list, clients:get, metrics:summary)
  // are now managed by the modular IPC suite in src/main/ipc/ ----
}
