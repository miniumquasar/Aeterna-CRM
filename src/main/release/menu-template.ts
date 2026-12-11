/**
 * The app's menu, as a template (plain data, so it can be tested without
 * Electron). Electron's own menu — with Reload and Toggle Developer Tools —
 * never ships: a packaged build has File, Edit, View (zoom, full screen) and
 * Help; a build run from source adds Reload and the developer tools.
 *
 * On a Mac (P9.71c, OD-142's M-088) the app's own menu comes first, then File
 * with Print… (⌘P: the screen, through the Mac's print dialog, which can also
 * save it as a PDF), and Edit adds Substitutions (smart quotes and dashes, text
 * replacement). Nothing on a Mac's menu hands the selected client text to
 * another program (OD-137 (a)): no Services, Look Up, Share or Speech
 * (Speech waits for OD-143, M-143). Start Dictation and Emoji & Symbols are
 * left to macOS, which may add them to Edit by itself; P9.69 line (32)
 * records whether it does. A Go menu (P9.71d) opens the main screens with
 * ⌘1 to ⌘6; the shell still applies its sign-in and role rules to each.
 * Windows' menu is unchanged.
 *
 * Items that belong to the screens (About and help, Settings, Go to…) are
 * handed to the window through the hooks. Go to… shows Ctrl K beside it but
 * leaves the key itself to the screens, which already answer it.
 */
import type { MenuItemConstructorOptions } from 'electron'
import type { ApiEvents } from '@shared/ipc/events'
import { DOWNLOAD_PAGE, PRODUCT_NAME, SUPPORT_EMAIL } from '@shared/product'

/**
 * A screen the menu opens, by its route id (src/renderer/src/navigation/routes.ts): the route
 * 'menu.goTo' carries (P9.71d), so the two can't drift apart.
 */
export type MenuRoute = ApiEvents['menu.goTo']['route']

/** The Mac's Go menu (P9.71d): the main screens, in this order, on ⌘1 to ⌘6. */
export const GO_MENU: readonly { label: string; route: MenuRoute }[] = [
  { label: 'Home', route: 'home' },
  { label: 'Clients', route: 'clients' },
  { label: 'Deadlines', route: 'deadlines' },
  { label: 'Calendar', route: 'calendar' },
  { label: 'Tasks', route: 'tasks' },
  { label: 'Activity', route: 'activity' }
]

export interface MenuHooks {
  /** Opens a screen in the main window. */
  goTo: (route: MenuRoute) => void
  /** Opens Go to… (the command palette) in the main window. */
  openGoTo: () => void
  /** Opens a link in the browser or mail app (only the allow-listed places). */
  openExternal: (url: string) => void
  /** Prints the screen in the main window through the system's print dialog (the Mac's File → Print…). */
  print: () => void
}

export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`${PRODUCT_NAME} support`)}`

export function menuTemplate(platform: NodeJS.Platform, packaged: boolean, hooks: MenuHooks): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin'
  const sep: MenuItemConstructorOptions = { type: 'separator' }

  const appMenu: MenuItemConstructorOptions = {
    label: PRODUCT_NAME,
    submenu: [
      { label: `About ${PRODUCT_NAME}`, click: () => hooks.goTo('about') },
      sep,
      { label: 'Settings…', accelerator: 'Cmd+,', click: () => hooks.goTo('settings') },
      sep,
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      sep,
      { role: 'quit' }
    ]
  }

  const file: MenuItemConstructorOptions = {
    label: '&File',
    submenu: [{ label: 'Settings', accelerator: 'Ctrl+,', click: () => hooks.goTo('settings') }, sep, { role: 'quit', label: 'E&xit' }]
  }

  // The Mac's File menu: Print… alone (Settings and Quit are in the app's own menu, and the one window has no Close item).
  const macFile: MenuItemConstructorOptions = {
    label: 'File',
    submenu: [{ label: 'Print…', accelerator: 'Cmd+P', click: () => hooks.print() }]
  }

  // Edit → Substitutions on a Mac: the system's own switches for the text box being typed in.
  const substitutions: MenuItemConstructorOptions = {
    label: 'Substitutions',
    submenu: [{ role: 'showSubstitutions' }, sep, { role: 'toggleSmartQuotes' }, { role: 'toggleSmartDashes' }, { role: 'toggleTextReplacement' }]
  }

  const edit: MenuItemConstructorOptions = {
    label: mac ? 'Edit' : '&Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      sep,
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      ...(mac ? ([{ role: 'pasteAndMatchStyle' }] as MenuItemConstructorOptions[]) : []),
      { role: 'delete' },
      sep,
      { role: 'selectAll' },
      ...(mac ? [sep, substitutions] : [])
    ]
  }

  const view: MenuItemConstructorOptions = {
    label: mac ? 'View' : '&View',
    submenu: [
      { label: 'Go to…', accelerator: 'CmdOrCtrl+K', registerAccelerator: false, click: () => hooks.openGoTo() },
      sep,
      { role: 'resetZoom', label: 'Actual size' },
      { role: 'zoomIn', label: 'Zoom in' },
      { role: 'zoomOut', label: 'Zoom out' },
      sep,
      { role: 'togglefullscreen', label: 'Full screen' },
      ...(packaged ? [] : ([sep, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
    ]
  }

  // The Mac's Go menu, between View and Window (P9.71d).
  const go: MenuItemConstructorOptions = {
    label: 'Go',
    submenu: GO_MENU.map(({ label, route }, i) => ({ label, accelerator: `Cmd+${i + 1}`, click: () => hooks.goTo(route) }))
  }

  const windowMenu: MenuItemConstructorOptions = { role: 'windowMenu' }

  const help: MenuItemConstructorOptions = {
    role: 'help',
    label: mac ? 'Help' : '&Help',
    submenu: [
      { label: 'Guides and help', click: () => hooks.goTo('about') },
      { label: 'Contact support…', click: () => hooks.openExternal(SUPPORT_MAILTO) },
      { label: 'Download page', click: () => hooks.openExternal(DOWNLOAD_PAGE) },
      ...(mac ? [] : ([sep, { label: `About ${PRODUCT_NAME}`, click: () => hooks.goTo('about') }] as MenuItemConstructorOptions[]))
    ]
  }

  return mac ? [appMenu, macFile, edit, view, go, windowMenu, help] : [file, edit, view, help]
}
