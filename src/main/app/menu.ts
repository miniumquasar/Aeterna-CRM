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
import type { Actor } from '@shared/domain/roles'

/** The app's page in the main window, if it is open. */
function appWindow(): BrowserWindow | null {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null
  return win && !win.isDestroyed() && isAppUrl(win.webContents.getURL()) ? win : null
}

/**
 * A screen the system's print dialog printed: the window's page, by its sender id, the page's address and the
 * person signed in on it, each taken when Print… was chosen (P9.71t). The print sheet may stay open past the
 * practice's idle time, which ends the session, so the person is not looked up again when the print finishes.
 */
export interface PrintedScreen {
  senderId: number
  url: string
  actor: Actor | null
}

/**
 * How File → Print… reaches the audit log (P9.71t): whoPrints is asked once, when Print… is chosen, for the
 * person signed in on the window; printed is told of a screen that printed, never of a cancelled or failed print.
 */
export interface ScreenPrintAudit {
  whoPrints(senderId: number): Actor | null
  printed(printed: PrintedScreen): void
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

/** What printerOf and recordScreenPrint use, so a test can stand in for the database. */
export interface ScreenPrintDeps {
  resolveActor: typeof resolveActor
  recordChange: typeof recordChange
}

const screenPrintDeps: ScreenPrintDeps = { resolveActor, recordChange }

/** The person signed in on the window, asked when Print… is chosen (P9.71t); null when no one is. */
export function printerOf(db: Db, senderId: number, now: Date, deps: Pick<ScreenPrintDeps, 'resolveActor'> = screenPrintDeps): Actor | null {
  return deps.resolveActor(db, senderId, now)
}

/**
 * Records a printed screen as the person who chose Print… (P9.71n, P9.71t), as every other print or PDF of
 * client data is recorded (invoices.print, reports.exportPdf, recovery.print). The person was taken when
 * Print… was chosen, so a session that ended while the print sheet was open is still recorded; with no one
 * signed in then, nothing is recorded. True when an entry was written.
 */
export function recordScreenPrint(db: Db, printed: PrintedScreen, now: Date, deps: Pick<ScreenPrintDeps, 'recordChange'> = screenPrintDeps): boolean {
  if (!printed.actor) return false
  deps.recordChange(db, printed.actor, screenPrintChange(printed.url), now)
  return true
}

/**
 * The menu's actions reach the screens as typed events (src/shared/ipc/events.ts,
 * menu.goTo and menu.openGoTo); the shell opens the screen or Go to… (D-08).
 * The Mac's File → Print… prints the main window's screen through the
 * system's print dialog (P9.71c); a print that fails, rather than one the
 * person cancels, is logged. When Print… is chosen the audit is asked who is
 * signed in on the window (P9.71t); a screen that printed is then handed to
 * its `printed` with that person (start-up records it in the audit log,
 * P9.71n); a cancelled or failed print is not, and a fault in either is
 * logged and never reaches the print.
 */
export function installAppMenu(isPackaged: boolean, audit?: ScreenPrintAudit): void {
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
      // The screen and the person as they were when Print… was chosen: the page may move on, and the session
      // may end at the idle time, while the dialog is open (P9.71t).
      const senderId = win.webContents.id
      let actor: Actor | null = null
      try {
        actor = audit?.whoPrints(senderId) ?? null
      } catch (err) {
        log().warn('Who chose Print… couldn’t be read for the audit log.', err)
      }
      const screen: PrintedScreen = { senderId, url: win.webContents.getURL(), actor }
      win.webContents.print({ silent: false, printBackground: true }, (printed, reason) => {
        if (!printed) {
          if (!/cancel/i.test(reason)) log().warn(`The screen couldn’t be printed: ${reason}.`)
          return
        }
        try {
          audit?.printed(screen)
        } catch (err) {
          log().warn('The printed screen couldn’t be recorded in the audit log.', err)
        }
      })
    }
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
