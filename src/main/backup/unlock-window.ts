/**
 * The window start-up opens when the database key can't be used: the app's
 * own page at #/unlock (App.tsx shows components/recovery/UnlockApp.tsx),
 * with the app's own bridge, loaded from the app scheme as the main window is
 * (aeterna://app/index.html, never file://; GAP-TRD-12). Start-up reaches
 * here before the main window's scheme handler is installed, so this window
 * answers the scheme itself, with files from the renderer folder only
 * (answerAppScheme, with the CSP header), and removes that handler when it closes. The IPC registry isn't installed yet, so this
 * answers the page's calls itself on INVOKE_CHANNEL — only the unlock
 * channels, only from this window — and removes the handler before it
 * resolves. Closing the window, or choosing Quit, resolves null: start-up
 * then stops with its plain explanation.
 *
 * On a Mac only (P9.67g, OD-132 (7)) the window opens on the display under
 * the pointer, as the main window does, and its size and minimum are cut to
 * that display's work area where it is smaller (macWindowAt): on the 14-inch
 * panel at Larger Text the work area is about 558 points tall, under the
 * 620-point minimum. Off a Mac `screen` isn't read and the window is asked for
 * exactly as before.
 */
import { dirname } from 'node:path'
import { fail, ok, type Result } from '@shared/ipc/result'
import { INVOKE_CHANNEL } from '@shared/ipc/transport'
import { PRODUCT_NAME } from '@shared/product'
import type { UnlockStatus } from '@shared/contracts/backup'
import { macWindowAt } from '../app/displays'
import { installedCopy } from '../app/runtime'
import { answerAppScheme, APP_PAGE_URL, APP_SCHEME, fetchPageFile } from '../app/window'
import type { KeyRecovery } from './startup'
import { UnlockRefused, unlockWithSheet } from './unlock'

export async function openUnlockWindow(ctx: KeyRecovery): Promise<string | null> {
  const { BrowserWindow, ipcMain, app, protocol } = await import('electron')
  // On a Mac only: the display under the pointer, and no larger than its work area (displays.ts). Off a Mac
  // Electron's `screen` isn't even looked up.
  const placed = process.platform === 'darwin' ? macWindowAt('darwin', { width: 820, height: 760, minWidth: 640, minHeight: 620 }, (await import('electron')).screen) : null
  return new Promise<string | null>((resolve) => {
    let settled = false
    // The built page comes from the app scheme; the dev server serves itself.
    const servesScheme = !ctx.window.devServerUrl && !protocol.isProtocolHandled(APP_SCHEME)
    if (servesScheme) {
      const rendererDir = dirname(ctx.window.rendererFile)
      // Each answer carries the page's CSP header, as the main window's handler does (P2.43).
      protocol.handle(APP_SCHEME, (request) =>
        answerAppScheme(rendererDir, request.url, fetchPageFile, (url) => {
          ctx.log.warn(`Refused a request for ${url}: it isn’t a file of the app’s own page.`)
        })
      )
    }
    const win = new BrowserWindow({
      title: `${PRODUCT_NAME}: unlock the practice database`,
      width: 820,
      height: 760,
      minWidth: 640,
      minHeight: 620,
      ...(placed ?? {}),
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
        // Not in an installed copy, even one whose program file was renamed (04_TRD.md §9.13).
        devTools: !installedCopy(app)
      }
    })
    const wc = win.webContents

    const finish = (key: string | null): void => {
      if (settled) return
      settled = true
      ipcMain.removeHandler(INVOKE_CHANNEL)
      // Removed now, not when the window goes: the main window installs its own handler next.
      if (servesScheme) protocol.unhandle(APP_SCHEME)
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
    const load = ctx.window.devServerUrl ? win.loadURL(`${ctx.window.devServerUrl}#/unlock`) : win.loadURL(`${APP_PAGE_URL}#/unlock`)
    load.catch(() => {
      ctx.log.error('The unlock window couldn’t open the app’s page.')
      finish(null)
    })
  })
}
