/**
 * The main window's Mac settings (P9.71a; OD-142, the catalogue's M-141,
 * M-142, M-056 and M-096):
 *
 *  - rubber-band scrolling: a list scrolled past its end bounces back, as
 *    everywhere else on a Mac (webPreferences.scrollBounce);
 *  - the compiled code of each screen is kept from the first time it runs,
 *    not only once it has run several times, so a screen opened again starts
 *    sooner (webPreferences.v8CacheOptions 'bypassHeatCheck'; the app's own
 *    scheme already lets Chromium keep it, codeCache: true in index.ts).
 *    P9.69's start-up line says whether it stays;
 *  - pinch to zoom on the trackpad, from the page's own size up to three
 *    times it (webContents.setVisualZoomLevelLimits(1, 3)), set again each
 *    time the page loads, since a load sets the limits back; ⌘0 (View →
 *    Actual size) is unchanged. P9.69 says whether pinch stays;
 *  - the Mac's sheets (a save dialog, a message box) drop from below the
 *    app's own title bar rather than from the window's top edge
 *    (win.setSheetOffset), since the window draws its own title bar.
 *
 * The title bar's height is given by the caller (window.ts's
 * TITLE_BAR_HEIGHT): this file never imports ./window, statically or lazily,
 * because window.ts imports this one (P9.71aa) and the import-cycle rule
 * (tools/lint/import-cycles.mjs) counts a dynamic import() as well.
 *
 * Off a Mac nothing here does anything: macWebPreferences gives no setting
 * and applyMacWindow makes no call, so Windows opens exactly as before.
 */
import type { WebPreferences } from 'electron'
import type { Logger } from './logger'

/** How far a pinch may zoom the page in: three times its own size. */
export const MAX_PINCH_ZOOM = 3

/** The webPreferences a Mac's main window adds to the others; none off a Mac. */
export function macWebPreferences(platform: string): Pick<WebPreferences, 'scrollBounce' | 'v8CacheOptions'> {
  return platform === 'darwin' ? { scrollBounce: true, v8CacheOptions: 'bypassHeatCheck' } : {}
}

/** What applyMacWindow needs of the main window: a BrowserWindow, or a test's stand-in. */
export interface MacWindow {
  setSheetOffset(offsetY: number): void
  webContents: {
    on(event: 'did-finish-load', listener: () => void): unknown
    setVisualZoomLevelLimits(minimumLevel: number, maximumLevel: number): Promise<void>
  }
}

/**
 * On a Mac, drops the window's sheets `sheetOffset` points down, below the
 * app's own title bar, and lets a pinch zoom the page up to three times its
 * size, set again each time the page finishes loading. A limit that can't be
 * set is logged, and the page keeps its own size. Off a Mac it does nothing.
 */
export function applyMacWindow(win: MacWindow, platform: string, sheetOffset: number, log?: Pick<Logger, 'warn'>): void {
  if (platform !== 'darwin') return
  win.setSheetOffset(sheetOffset)
  win.webContents.on('did-finish-load', () => {
    win.webContents.setVisualZoomLevelLimits(1, MAX_PINCH_ZOOM).catch((err: unknown) => log?.warn('Pinch to zoom couldn’t be turned on for the page.', err))
  })
}
