/**
 * The Mac's Dock icon brings the main window back (P9.63c, OD-132), and its
 * menu opens the main screens (P9.71e; OD-142, the catalogue's M-095).
 *
 * Electron answers macOS's "reopen" with whether a window is visible, so
 * with the main window minimised a click on the Dock icon did nothing: the
 * app had no `activate` handler. The app quits when its main window closes
 * (index.ts, `window-all-closed`), so there is never a missing window to
 * make: this only shows the one there is.
 *
 * The Dock icon's menu (a right-click on the icon; P9.69 line (37)) has
 * Home, Clients, Deadlines and Calendar. Each brings the main window back as
 * a click on the icon does and then asks the shell for that screen through
 * the menu's own event, 'menu.goTo', so the router's sign-in and role rules
 * apply: signed out, the sign-in stays.
 *
 * Off a Mac nothing is added: Windows never emits `activate`, the
 * second-instance handler in index.ts stays the way back there, and Electron's
 * `app.dock`, which Windows doesn't have, is never read.
 */
import { Menu, type MenuItemConstructorOptions } from 'electron'
import type { MenuRoute } from '../release/menu-template'
import { log } from './logger'

/** The part of Electron's app this needs. */
export interface DockApp {
  on(event: 'activate', listener: () => void): unknown
}

/** The part of the main window this needs. */
export interface DockWindow {
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
  webContents: { isLoading(): boolean }
}

/**
 * On a Mac, a click on the Dock icon restores the main window if it is
 * minimised, then shows and focuses it. It does nothing when there is no
 * main window yet, when it has been destroyed, or while its page is still
 * loading: start-up shows the window itself on `ready-to-show`, and showing
 * it earlier would flash an empty window. It never creates a window.
 */
export function reopenFromDock(app: DockApp, getWindow: () => DockWindow | null, platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'darwin') return
  app.on('activate', () => void bringBack(getWindow()))
}

/**
 * Restores the main window if it is minimised, then shows and focuses it;
 * false, doing nothing, when there is none, it has gone, or its page is still
 * loading (as reopenFromDock).
 */
function bringBack(win: DockWindow | null): boolean {
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return false
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  return true
}

/** The screens the Dock icon's menu opens, in its order. */
export const DOCK_SCREENS = [
  { label: 'Home', route: 'home' },
  { label: 'Clients', route: 'clients' },
  { label: 'Deadlines', route: 'deadlines' },
  { label: 'Calendar', route: 'calendar' }
] as const satisfies ReadonlyArray<{ label: string; route: MenuRoute }>

/** A screen the Dock icon's menu opens. */
export type DockRoute = (typeof DOCK_SCREENS)[number]['route']

/** The Dock icon's menu, as plain data: one item for each screen, which asks `goTo` for it. */
export function dockMenuTemplate(goTo: (route: DockRoute) => void): MenuItemConstructorOptions[] {
  return DOCK_SCREENS.map(({ label, route }) => ({ label, click: () => goTo(route) }))
}

/**
 * What a Dock menu item does: brings the main window back (as a click on the
 * icon does) and then sends the screen it names; nothing while there is no
 * window to show it in.
 */
export function goToFromDock(getWindow: () => DockWindow | null, send: (route: DockRoute) => void): (route: DockRoute) => void {
  return (route) => {
    if (bringBack(getWindow())) send(route)
  }
}

/** The part of Electron's app the Dock menu needs; `dock` is there on a Mac only. */
export interface DockMenuApp {
  whenReady(): Promise<unknown>
  readonly dock: { setMenu(menu: Menu): void } | undefined
}

/**
 * On a Mac, gives the Dock icon its menu once the app is ready: start-up's
 * step 1, which calls this, runs before the app is ready (index.ts), so the
 * menu is set once it is. Off a Mac it does nothing at
 * all: `app.dock` is never read and the app's readiness never waited on.
 */
export function installDockMenu(
  app: DockMenuApp,
  goTo: (route: DockRoute) => void,
  platform: NodeJS.Platform = process.platform,
  build: (template: MenuItemConstructorOptions[]) => Menu = (template) => Menu.buildFromTemplate(template)
): void {
  if (platform !== 'darwin') return
  app
    .whenReady()
    .then(() => app.dock?.setMenu(build(dockMenuTemplate(goTo))))
    .catch((err: unknown) => log().warn('The Dock icon’s menu couldn’t be set.', err))
}
