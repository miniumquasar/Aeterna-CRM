/**
 * The application menu, owned by the release domain. Puts the app's own menu
 * (src/main/release/menu-template.ts) in place of Electron's: installed
 * builds have no Reload or developer tools; macOS keeps the menus its keyboard
 * shortcuts (copy, paste, quit) need. On Windows and Linux the menu bar stays
 * out of sight until Alt is pressed — the window draws its own title bar —
 * and its keys work either way.
 *
 * Start-up calls this just before it chooses the spelling language (step 8),
 * so it is also where the release domain makes the spelling checker work
 * offline: the bundled en-GB dictionary goes into the profile and downloads
 * are pointed at this computer (src/main/release/spellcheck.ts).
 */
import { BrowserWindow, Menu } from 'electron'
import { log } from './logger'
import { isAppUrl, openExternalIfAllowed } from './window'
import { emit as emitEvent } from '../events'
import { menuTemplate } from '../release/menu-template'

/** The app's page in the main window, if it is open. */
function appWindow(): BrowserWindow | null {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null
  return win && !win.isDestroyed() && isAppUrl(win.webContents.getURL()) ? win : null
}

/**
 * The menu's actions reach the screens as typed events (src/shared/ipc/events.ts,
 * menu.goTo and menu.openGoTo); the shell opens the screen or Go to… (D-08).
 * The Mac's File → Print… prints the main window's screen through the
 * system's print dialog (P9.71c); a print that fails, rather than one the
 * person cancels, is logged.
 */
export function installAppMenu(isPackaged: boolean): void {
  const template = menuTemplate(process.platform, isPackaged, {
    goTo: (route) => {
      const win = appWindow()
      if (!win) return
      win.show()
      emitEvent('menu.goTo', { route })
    },
    openGoTo: () => {
      const win = appWindow()
      if (!win) return
      win.show()
      win.webContents.focus()
      emitEvent('menu.openGoTo', { at: new Date().toISOString() })
    },
    openExternal: (url) => openExternalIfAllowed(url, log()),
    print: () => {
      const win = appWindow()
      if (!win) return
      win.webContents.print({ silent: false, printBackground: true }, (printed, reason) => {
        if (!printed && !/cancel/i.test(reason)) log().warn(`The screen couldn’t be printed: ${reason}.`)
      })
    }
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
