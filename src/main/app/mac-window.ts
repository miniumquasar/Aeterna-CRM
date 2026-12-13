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
 *    time the page finishes loading, in case a new page starts with
 *    Electron's default (no pinch zoom); P9.69 checks it. ⌘0 (View → Actual
 *    size) is unchanged: it resets the page zoom, not a pinch. P9.69 says
 *    whether pinch stays;
 *  - the Mac's sheets (a save dialog, a message box) drop from below the
 *    app's own title bar rather than from the window's top edge
 *    (win.setSheetOffset), since the window draws its own title bar;
 *  - the page is told, each time it finishes loading, whether System
 *    Settings → Trackpad → "Swipe between pages" is on
 *    (systemPreferences.isSwipeTrackingFromScrollEventsEnabled), as
 *    'window.macInput', so a two-finger swipe goes back and forward only
 *    when the person has it on (P9.71l; OD-142, the catalogue's M-145; the
 *    page's part is P9.71m). Sent at each load, as window.ts's
 *    followFullScreen does, so a page loaded afresh learns it too, and only
 *    when the caller gives where it comes from: window.ts gives
 *    systemMacInput (P9.71la). While swipes are on, it also says when
 *    System Settings → Trackpad → "Natural scrolling" is off
 *    (naturalScrolling: false), since the wheel's sideways sign, from which
 *    the page reads a swipe's direction, follows that setting (P9.71u; the
 *    page's part is P9.71v). The setting is the global default
 *    com.apple.swipescrolldirection, read as text and taken as off only
 *    when that read gives '0'. That a text read gives '0' with Natural
 *    scrolling off, and something else ('' or '1') with it on or never
 *    changed, is an assumption: electron.d.ts's getUserDefault gives only
 *    the signature, and no source here says what this key reads as. P9.69
 *    line (41) checks it on a Mac (P9.72s).
 *
 * The title bar's height is given by the caller (window.ts's
 * TITLE_BAR_HEIGHT): this file never imports ./window, statically or lazily,
 * because window.ts imports this one (P9.71aa) and the import-cycle rule
 * (tools/lint/import-cycles.mjs) counts a dynamic import() as well.
 *
 * Off a Mac nothing here does anything: macWebPreferences gives no setting
 * and applyMacWindow makes no call, so Windows opens exactly as before and
 * 'window.macInput' is never sent.
 */
import { systemPreferences, type WebPreferences } from 'electron'
import type { ApiEvents } from '@shared/ipc/events'
import { emit } from '../events'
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

/** Where the page's trackpad facts come from and go to: the system and the page (systemMacInput), or a test's stand-ins. */
export interface MacInputSource {
  /** systemPreferences.isSwipeTrackingFromScrollEventsEnabled(): "Swipe between pages" is on in System Settings → Trackpad. */
  swipeNavigates(): boolean
  /** False when "Natural scrolling" is off in System Settings → Trackpad (P9.71u); not given, it is taken as on. */
  naturalScrolling?(): boolean
  /** Sends 'window.macInput' to the page. */
  send(payload: ApiEvents['window.macInput']): void
}

/** The global default behind System Settings → Trackpad → "Natural scrolling"; read as text, '0' is taken to mean off (an assumption, P9.72s). */
export const NATURAL_SCROLLING_KEY = 'com.apple.swipescrolldirection'

/** The system's own settings, sent to the main window's page. */
export const systemMacInput: MacInputSource = {
  swipeNavigates: () => systemPreferences.isSwipeTrackingFromScrollEventsEnabled(),
  // Read as text, and taken as off only for '0': assumed, not documented; P9.69 line (41) checks it on a Mac (P9.72s).
  naturalScrolling: () => systemPreferences.getUserDefault(NATURAL_SCROLLING_KEY, 'string') !== '0',
  send: (payload) => emit('window.macInput', payload)
}

/**
 * Tells the page whether a two-finger swipe goes back and forward, and, while
 * it does, whether Natural scrolling is off (P9.71u). A swipe setting that
 * can't be read is logged and sent as off, so the page keeps swipes off; a
 * scrolling setting that can't be read is logged and left out, so the page
 * keeps macOS's default; a send that fails is logged.
 */
export function sendMacInput(input: MacInputSource, log?: Pick<Logger, 'warn'>): void {
  let swipeNavigates = false
  try {
    swipeNavigates = input.swipeNavigates() === true
  } catch (err) {
    log?.warn('Whether a two-finger swipe goes back and forward couldn’t be read, so the page keeps swipes off.', err)
  }
  const payload: ApiEvents['window.macInput'] = { swipeNavigates }
  if (swipeNavigates && input.naturalScrolling) {
    try {
      if (input.naturalScrolling() === false) payload.naturalScrolling = false
    } catch (err) {
      log?.warn('Whether Natural scrolling is on couldn’t be read, so the page reads swipes as macOS does by default.', err)
    }
  }
  try {
    input.send(payload)
  } catch (err) {
    log?.warn('The page couldn’t be told whether a two-finger swipe goes back and forward.', err)
  }
}

/**
 * On a Mac, drops the window's sheets `sheetOffset` points down, below the
 * app's own title bar, and, each time the page finishes loading, lets a pinch
 * zoom it up to three times its size and, when `input` is given, tells it
 * whether a two-finger swipe goes back and forward (window.ts gives
 * systemMacInput, P9.71la). A limit that can't be set is logged, and the page
 * keeps its own size. Off a Mac it does nothing.
 */
export function applyMacWindow(win: MacWindow, platform: string, sheetOffset: number, log?: Pick<Logger, 'warn'>, input?: MacInputSource): void {
  if (platform !== 'darwin') return
  win.setSheetOffset(sheetOffset)
  win.webContents.on('did-finish-load', () => {
    win.webContents.setVisualZoomLevelLimits(1, MAX_PINCH_ZOOM).catch((err: unknown) => log?.warn('Pinch to zoom couldn’t be turned on for the page.', err))
    if (input) sendMacInput(input, log)
  })
}
