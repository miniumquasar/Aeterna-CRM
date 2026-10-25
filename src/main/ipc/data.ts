/**
 * data.ts — read-only access to every register, for the Data and Client file
 * screens. The rules (what may be seen, by whom, and how) live in
 * ../data/registers.ts and src/shared/data-model.ts.
 */
import { ipcMain } from 'electron'
import { getDb } from '../db/schema'
import type { IpcResult, RegisterCatalogue, UserRole } from '@shared/types'
import { catalogue, clientFile, readRegister } from '../data/registers'
import { UserFacingError, type Actor } from '../references/service'
import { getCurrentUser } from './auth'

function currentActor(): Actor {
  const user = getCurrentUser() as { id?: number | null; name?: string | null; role?: UserRole } | null
  if (!user?.role) throw new UserFacingError('Sign in first.')
  return { id: user.id ?? null, name: user.name ?? null, role: user.role }
}

function result<T>(fn: () => T): IpcResult<T> {
  try {
    return { ok: true, data: fn() }
  } catch (err) {
    if (err instanceof UserFacingError) return { ok: false, error: err.message }
    console.error('[data]', err)
    return { ok: false, error: 'That couldn’t be read. Nothing was changed.' }
  }
}

export function registerDataHandlers(): void {
  ipcMain.handle('data:catalogue', (): RegisterCatalogue => {
    try {
      return catalogue(getDb(), currentActor())
    } catch {
      return { domains: [] }
    }
  })
  ipcMain.handle('data:rows', (_e, query) => result(() => readRegister(getDb(), currentActor(), query)))
  ipcMain.handle('data:client-file', (_e, clientRef: string) => result(() => clientFile(getDb(), currentActor(), clientRef)))
}
