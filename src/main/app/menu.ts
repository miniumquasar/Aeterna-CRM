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
import { app, BrowserWindow, Menu, session } from 'electron'
import { log } from './logger'
import { isAppUrl, openExternalIfAllowed } from './window'
import { menuTemplate, type MenuRoute } from '../release/menu-template'
import { installOfflineSpellCheck } from '../release/spellcheck'

/** The app's page in the main window, if it is open. */
function appWindow(): BrowserWindow | null {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null
  return win && !win.isDestroyed() && isAppUrl(win.webContents.getURL()) ? win : null
}

/** The routes a menu item may open, by the address the router mirrors (#/about). */
const ROUTE_HASH: Record<MenuRoute, string> = { about: '#/about', settings: '#/settings' }

export function installAppMenu(isPackaged: boolean): void {
  installOfflineSpellCheck(
    { platform: process.platform, packaged: isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath(), userData: app.getPath('userData') },
    session.defaultSession,
    (message) => log().warn(message)
  )
  const template = menuTemplate(process.platform, isPackaged, {
    goTo: (route) => {
      const win = appWindow()
      if (!win) return
      win.show()
      // The router keeps the route in the address's #hash and follows changes to it.
      void win.webContents.executeJavaScript(`window.location.hash = ${JSON.stringify(ROUTE_HASH[route])}`, true).catch((err: unknown) => log().warn('Couldn’t open the screen from the menu.', err))
    },
    openGoTo: () => {
      const win = appWindow()
      if (!win) return
      win.show()
      win.webContents.focus()
      // The same key the screens answer (Ctrl K, ⌘K on a Mac), as if pressed.
      const modifiers: Array<'control' | 'meta'> = process.platform === 'darwin' ? ['meta'] : ['control']
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'k', modifiers })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'k', modifiers })
    },
    openExternal: (url) => openExternalIfAllowed(url, log())
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
