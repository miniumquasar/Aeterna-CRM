/**
 * The Mac's Dock icon brings the main window back (P9.63c, OD-132).
 *
 * Electron answers macOS's "reopen" with whether a window is visible, so
 * with the main window minimised a click on the Dock icon did nothing: the
 * app had no `activate` handler. The app quits when its main window closes
 * (index.ts, `window-all-closed`), so there is never a missing window to
 * make: this only shows the one there is.
 *
 * Off a Mac nothing is added: Windows never emits `activate`, and the
 * second-instance handler in index.ts stays the way back there.
 */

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
  app.on('activate', () => {
    const win = getWindow()
    if (!win || win.isDestroyed() || win.webContents.isLoading()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}
