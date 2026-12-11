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
import { recordChange, type ChangeRecord } from '../access/audit'
import { resolveActor } from '../ipc/context'
import type { Db } from '../db/connection'

/** The app's page in the main window, if it is open. */
function appWindow(): BrowserWindow | null {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null
  return win && !win.isDestroyed() && isAppUrl(win.webContents.getURL()) ? win : null
}

/** A screen the system's print dialog printed: the window's page, by its sender id, and the page's address when Print… was chosen. */
export interface PrintedScreen {
  senderId: number
  url: string
}

/**
 * The screen a page address shows, by its route id: `app://aeterna/index.html#/clientFile?clientId=5`
 * is 'clientFile' (the hash as src/renderer/src/stores/router.ts writes it). Null when it names none.
 */
export function screenOfUrl(url: string): string | null {
  const at = url.indexOf('#')
  if (at < 0) return null
  const m = /^#\/([A-Za-z]+)(?:\?|$)/.exec(url.slice(at))
  return m ? m[1] : null
}

/**
 * The audit entry for a screen printed with File → Print… (P9.71n): it names the screen, never what
 * the screen showed, so no client's name, number or search goes into the log.
 */
export function screenPrintChange(url: string): ChangeRecord {
  const screen = screenOfUrl(url)
  return {
    action: 'screen.print',
    entity: 'screen',
    entityId: screen,
    summary: screen ? `Printed the ${screen} screen with File → Print…` : 'Printed a screen with File → Print…'
  }
}

/** What recordScreenPrint uses, so a test can stand in for the database. */
export interface ScreenPrintDeps {
  resolveActor: typeof resolveActor
  recordChange: typeof recordChange
}

/**
 * Records a printed screen as the person signed in on the window it came from (P9.71n), as every
 * other print or PDF of client data is recorded (invoices.print, reports.exportPdf, recovery.print).
 * With no one signed in on that window, nothing is recorded. True when an entry was written.
 */
export function recordScreenPrint(db: Db, printed: PrintedScreen, now: Date, deps: ScreenPrintDeps = { resolveActor, recordChange }): boolean {
  const actor = deps.resolveActor(db, printed.senderId, now)
  if (!actor) return false
  deps.recordChange(db, actor, screenPrintChange(printed.url), now)
  return true
}

/**
 * The menu's actions reach the screens as typed events (src/shared/ipc/events.ts,
 * menu.goTo and menu.openGoTo); the shell opens the screen or Go to… (D-08).
 * The Mac's File → Print… prints the main window's screen through the
 * system's print dialog (P9.71c); a print that fails, rather than one the
 * person cancels, is logged. A screen that printed is handed to `onPrinted`
 * (start-up records it in the audit log, P9.71n); a cancelled or failed print
 * is not, and a fault in `onPrinted` is logged and never reaches the print.
 */
export function installAppMenu(isPackaged: boolean, onPrinted?: (printed: PrintedScreen) => void): void {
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
      // The screen as it was when Print… was chosen: the page may move on while the dialog is open.
      const screen: PrintedScreen = { senderId: win.webContents.id, url: win.webContents.getURL() }
      win.webContents.print({ silent: false, printBackground: true }, (printed, reason) => {
        if (!printed) {
          if (!/cancel/i.test(reason)) log().warn(`The screen couldn’t be printed: ${reason}.`)
          return
        }
        try {
          onPrinted?.(screen)
        } catch (err) {
          log().warn('The printed screen couldn’t be recorded in the audit log.', err)
        }
      })
    }
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
