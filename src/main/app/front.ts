/**
 * Bringing the main window to the front (P9.71g; OD-142, the catalogue's
 * M-089).
 *
 * On a Mac, app.focus makes the app the active one, and only with `steal`
 * even while another app is active (FocusOptions.steal, a macOS-only option;
 * electron.d.ts:1094-1102, 21674-21680). So on a Mac the app asks to be made
 * active first (app.focus with `steal`), then shows and focuses the window.
 * Electron asks for `steal` to be used sparingly; it is used here only right
 * after the person's own action: a second launch of the app, and the browser
 * handing back a sign-in they have just made (P9.71h).
 *
 * On a Mac a second launch reaches 'second-instance' only when the second
 * copy is started from the command line: for a launch from Finder macOS keeps
 * one copy itself and sends 'activate' (electron.d.ts:1558-1562, 98-101),
 * which dock.ts's reopenFromDock handles (P9.63c).
 *
 * Off a Mac a minimised window is restored and focused, exactly as the
 * second-instance handler in index.ts did before.
 *
 * bringMainToFront is for code that can't be handed the window: it imports
 * Electron's app and the main window lazily, as backup/platform.ts does.
 * window.ts never imports this file, so that lazy import of ./window closes no
 * import cycle (tools/lint/import-cycles.mjs counts a dynamic import too).
 */

/** The part of the main window this needs: a BrowserWindow, or a test's stand-in. */
export interface FrontWindow {
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
}

/** The part of Electron's app this needs. */
export interface FrontApp {
  focus(options?: { steal: boolean }): void
}

/**
 * Restores the window if it is minimised; then, on a Mac, makes the app the
 * active one even with another app in front and shows the window; then
 * focuses it. Off a Mac: restore (if minimised) and focus only.
 */
export function bringToFront(win: FrontWindow, app: FrontApp, platform: string = process.platform): void {
  if (win.isMinimized()) win.restore()
  if (platform === 'darwin') {
    app.focus({ steal: true })
    win.show()
  }
  win.focus()
}

/** What bringMainToFront loads when it runs: Electron's app and the main window. */
export interface FrontParts {
  app: FrontApp
  getMainWindow: () => FrontWindow | null
}

/** Electron's app and window.ts's getMainWindow, imported only when asked for. */
async function loadFrontParts(): Promise<FrontParts> {
  const [{ app }, { getMainWindow }] = await Promise.all([import('electron'), import('./window')])
  return { app, getMainWindow }
}

/**
 * On a Mac, brings the main window to the front (bringToFront); true when
 * there was one. Off a Mac it does nothing and imports nothing.
 */
export async function bringMainToFront(platform: string = process.platform, load: () => Promise<FrontParts> = loadFrontParts): Promise<boolean> {
  if (platform !== 'darwin') return false
  const { app, getMainWindow } = await load()
  const win = getMainWindow()
  if (!win) return false
  bringToFront(win, app, platform)
  return true
}
