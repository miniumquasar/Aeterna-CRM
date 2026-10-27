/**
 * The window start-up opens when the database key can't be used: the app's
 * own page at #/unlock (App.tsx shows components/recovery/UnlockApp.tsx),
 * with the app's own bridge. The IPC registry isn't installed yet, so this
 * answers the page's calls itself on INVOKE_CHANNEL — only the unlock
 * channels, only from this window — and removes the handler before it
 * resolves. Closing the window, or choosing Quit, resolves null: start-up
 * then stops with its plain explanation.
 */
import { fail, ok, type Result } from '@shared/ipc/result'
import { INVOKE_CHANNEL } from '@shared/ipc/transport'
import { PRODUCT_NAME } from '@shared/product'
import type { UnlockStatus } from '@shared/contracts/backup'
import type { KeyRecovery } from './startup'
import { UnlockRefused, unlockWithSheet } from './unlock'

export async function openUnlockWindow(ctx: KeyRecovery): Promise<string | null> {
  const { BrowserWindow, ipcMain, app } = await import('electron')
  return new Promise<string | null>((resolve) => {
    let settled = false
    const win = new BrowserWindow({
      title: `${PRODUCT_NAME}: unlock the practice database`,
      width: 820,
      height: 760,
      minWidth: 640,
      minHeight: 620,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#f4f1ee',
      webPreferences: {
        preload: ctx.window.preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        spellcheck: false,
        devTools: !app.isPackaged
      }
    })
    const wc = win.webContents

    const finish = (key: string | null): void => {
      if (settled) return
      settled = true
      ipcMain.removeHandler(INVOKE_CHANNEL)
      resolve(key)
      // Unlocked: the page says so for a moment while the app opens behind it.
      setTimeout(() => {
        if (!win.isDestroyed()) win.destroy()
      }, key ? 1500 : 0)
    }

    ipcMain.handle(INVOKE_CHANNEL, (event, channel: unknown, req: unknown): Result<unknown> => {
      if (event.sender !== wc) return fail('forbidden', 'That request didn’t come from AETERNA CRM itself, so it was refused.')
      switch (channel) {
        case 'unlock.status': {
          const status: UnlockStatus = { active: true, problem: ctx.problem, dataFolder: ctx.paths.root }
          return ok(status)
        }
        case 'unlock.submit': {
          const typed = req && typeof req === 'object' ? (req as { recoveryKey?: unknown }).recoveryKey : undefined
          try {
            const r = unlockWithSheet({ database: ctx.paths.database, keyFile: ctx.paths.keyFile }, typed, ctx.problem, new Date())
            ctx.log.info(`The database was unlocked with its recovery sheet (key fingerprint ${r.fingerprint}); the key file was written.`)
            setTimeout(() => finish(r.key), 0)
            return ok({ unlocked: true, fingerprint: r.fingerprint })
          } catch (err) {
            if (err instanceof UnlockRefused) return fail('invalid', err.message, err.group ? `group${err.group}` : 'recoveryKey')
            ctx.log.error('Unlocking with the recovery sheet failed.', err instanceof Error ? err.name : 'unknown')
            return fail('internal', 'The key file couldn’t be written, so the database is still locked. Check the data folder can be written to, then try again.')
          }
        }
        case 'unlock.quit':
          setTimeout(() => finish(null), 0)
          return ok({ closing: true })
        default:
          return fail('unavailable', 'AETERNA CRM is waiting for the practice database to be unlocked.')
      }
    })

    win.on('closed', () => finish(null))
    win.once('ready-to-show', () => win.show())
    const load = ctx.window.devServerUrl ? win.loadURL(`${ctx.window.devServerUrl}#/unlock`) : win.loadFile(ctx.window.rendererFile, { hash: '/unlock' })
    load.catch(() => {
      ctx.log.error('The unlock window couldn’t open the app’s page.')
      finish(null)
    })
  })
}
