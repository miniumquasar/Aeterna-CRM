/**
 * recovery.ts — the encryption key's recovery sheet: status, save as PDF,
 * print. Partners only, with the password typed again. The key is put into a
 * hidden page with no scripts and no network, and never into a log.
 */
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RecoveryStatus } from '@shared/types'
import { currentDatabaseKey } from '../database'
import { getDb, logAction } from '../db/schema'
import { keyFingerprint, recoverySheetHtml } from '../security/recovery-sheet'
import { getAuth } from './auth'

const SETTING = 'recovery_sheet'

function keyHex(): string | null {
  const k = currentDatabaseKey()
  return typeof k === 'string' && /^[0-9a-f]{64}$/i.test(k) ? k.toLowerCase() : null
}

export function recoveryStatus(): RecoveryStatus {
  const key = keyHex()
  if (!key) return { available: false, fingerprint: null, done: false, last: null, reason: 'This installation isn’t using its own encryption key yet.' }
  const fingerprint = keyFingerprint(key)
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTING) as { value: string } | undefined
  let last: RecoveryStatus['last'] = null
  try {
    last = row ? (JSON.parse(row.value) as RecoveryStatus['last']) : null
  } catch {
    last = null
  }
  return { available: true, fingerprint, done: last?.fingerprint === fingerprint, last }
}

function authorise(password: string): { id: number; name: string } {
  const me = getAuth().requireRole(['partner'])
  if (!getAuth().confirmPassword(password)) throw new Error('That password isn’t right.')
  return me
}

async function sheetWindow(key: string, who: string): Promise<BrowserWindow> {
  const firm = (getDb().prepare('SELECT name FROM firm_data LIMIT 1').get() as { name: string } | undefined)?.name || 'Your practice'
  const html = recoverySheetHtml({ hexKey: key, firm, productName: 'AETERNA CRM', createdFor: who, date: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) })
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } })
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  return win
}

function record(me: { id: number; name: string }, fingerprint: string, how: 'pdf' | 'print'): void {
  const state = { fingerprint, savedAt: new Date().toISOString(), savedBy: me.name, how }
  getDb().prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(SETTING, JSON.stringify(state))
  logAction(me.id, me.name, how === 'pdf' ? 'Saved the recovery sheet as a PDF' : 'Printed the recovery sheet', 'app_settings', SETTING, undefined, { fingerprint })
}

export function registerRecoveryHandlers(): void {
  ipcMain.handle('recovery:status', () => recoveryStatus())

  ipcMain.handle('recovery:pdf', async (_e, password: string) => {
    let win: BrowserWindow | null = null
    try {
      const me = authorise(password)
      const key = keyHex()
      if (!key) return { success: false, error: recoveryStatus().reason }
      const fingerprint = keyFingerprint(key)
      const target = await dialog.showSaveDialog({
        title: 'Save the recovery sheet',
        defaultPath: join(app.getPath('documents'), `AETERNA-CRM-recovery-sheet-${fingerprint}.pdf`),
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (target.canceled || !target.filePath) return { success: false, error: 'Not saved.' }
      win = await sheetWindow(key, me.name)
      const pdf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true })
      writeFileSync(target.filePath, pdf)
      record(me, fingerprint, 'pdf')
      return { success: true, path: target.filePath }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    } finally {
      win?.destroy()
    }
  })

  ipcMain.handle('recovery:print', async (_e, password: string) => {
    let win: BrowserWindow | null = null
    try {
      const me = authorise(password)
      const key = keyHex()
      if (!key) return { success: false, error: recoveryStatus().reason }
      win = await sheetWindow(key, me.name)
      const printed = await new Promise<{ ok: boolean; why: string }>((resolve) =>
        win!.webContents.print({ silent: false, printBackground: true }, (ok, why) => resolve({ ok, why }))
      )
      if (!printed.ok) return { success: false, error: printed.why === 'cancelled' ? 'Not printed.' : `Printing failed: ${printed.why}` }
      record(me, keyFingerprint(key), 'print')
      return { success: true }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    } finally {
      win?.destroy()
    }
  })
}
