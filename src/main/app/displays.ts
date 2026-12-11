/**
 * The Mac's displays, read at run time through Electron's `screen` (OD-132 (6)):
 * what each display reports (built in or external, its size in points, its
 * scale, refresh rate, colour space, colour depth and work area), never a table
 * of models. So the MacBook Pro's own panel, a Pro Display XDR and any other
 * display are each met as what they say they are.
 *
 *  - windowGeometry: the size, the minimum and the place the main window opens
 *    with. Off a Mac it is the fixed window of 03_UI_Spec §6.1, which window.ts
 *    also holds as literals; on a Mac it is sized for the work area it is given
 *    and centred in it, and the minimum shrinks to a work area smaller than
 *    1024 × 680 so the whole window stays on screen (OD-132 (7)).
 *  - displayLine: one display as a line for the log.
 *  - followDisplays: while the window is open, the minimum follows the display
 *    the window is on, and a display that is added, removed or changed is
 *    logged. window.ts calls it on a Mac only.
 *
 * Nothing here imports Electron at run time, so it is tested under plain Node.
 */
import type { Display, Rectangle } from 'electron'
import type { Logger } from './logger'

export interface WindowGeometry {
  width: number
  height: number
  minWidth: number
  minHeight: number
  /** Given on a Mac only: where the window's left and top edges go, in the screen's points. */
  x?: number
  y?: number
}

/** The window as it opens everywhere but on a Mac (03_UI_Spec §6.1; the same four are literals in window.ts). */
const DEFAULT_WIDTH = 1360
const DEFAULT_HEIGHT = 860
const MIN_WIDTH = 1024
const MIN_HEIGHT = 680
/** On a Mac the window takes this share of the work area, between the default size and these caps. */
const WIDTH_SHARE = 0.8
const HEIGHT_SHARE = 0.86
const MAX_OPENING_WIDTH = 1920
const MAX_OPENING_HEIGHT = 1240

/**
 * The main window's opening size, minimum and place for `workArea` (a display
 * less its menu bar and Dock, in points).
 *
 * Off a Mac, and for a work area that isn't a real size, it is the fixed
 * window with no place given, so the system centres it as it always has. On a
 * Mac the window is 80% of the work area wide and 86% tall, never under
 * 1360 × 860 nor over 1920 × 1240, and never larger than the work area; the
 * minimum is 1024 × 680 or the work area, whichever is smaller; and the window
 * sits in the middle of the work area.
 */
export function windowGeometry(platform: string, workArea: Rectangle): WindowGeometry {
  const fixed: WindowGeometry = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT }
  if (platform !== 'darwin') return fixed
  const { x, y, width: w, height: h } = workArea
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return fixed
  const width = Math.min(w, Math.max(DEFAULT_WIDTH, Math.min(MAX_OPENING_WIDTH, Math.round(WIDTH_SHARE * w))))
  const height = Math.min(h, Math.max(DEFAULT_HEIGHT, Math.min(MAX_OPENING_HEIGHT, Math.round(HEIGHT_SHARE * h))))
  return {
    width,
    height,
    minWidth: Math.min(MIN_WIDTH, w),
    minHeight: Math.min(MIN_HEIGHT, h),
    x: x + Math.round((w - width) / 2),
    y: y + Math.round((h - height) / 2)
  }
}

/**
 * One display as a line for the log, for example
 * `display: internal 1512x982 @2x 120Hz P3 30-bit, work area 1512x875`.
 * The gamut is P3 when the display's colour space names it, otherwise sRGB.
 * `what` starts the line: a display that came, went or changed says so.
 */
export function displayLine(d: Display, what = 'display'): string {
  const place = d.internal ? 'internal' : 'external'
  const gamut = /p3/i.test(d.colorSpace) ? 'P3' : 'sRGB'
  return `${what}: ${place} ${d.size.width}x${d.size.height} @${d.scaleFactor}x ${Math.round(d.displayFrequency)}Hz ${gamut} ${d.colorDepth}-bit, work area ${d.workArea.width}x${d.workArea.height}`
}

type DisplayEvent = 'display-added' | 'display-removed' | 'display-metrics-changed'
type DisplayListener = (event: unknown, display: Display, changedMetrics?: string[]) => void

/** As much of Electron's `screen` as followDisplays uses. */
export interface DisplayScreen {
  getDisplayMatching(rect: Rectangle): Display
  on(event: DisplayEvent, listener: DisplayListener): unknown
  removeListener(event: DisplayEvent, listener: DisplayListener): unknown
}

/** As much of the main window as followDisplays uses. */
export interface DisplayWindow {
  getBounds(): Rectangle
  getMinimumSize(): number[]
  setMinimumSize(width: number, height: number): void
  isDestroyed(): boolean
  on(event: 'moved' | 'closed', listener: () => void): unknown
}

/**
 * Keeps the Mac window's minimum right for the display the window is on, for
 * as long as the window is open (OD-132 (7)): 1024 × 680, or that display's
 * work area where it is smaller. The minimum is looked at again when the
 * window has moved (dragged to another display, or moved there by macOS when
 * its own display is unplugged) and when a display is added, removed or
 * changed (another scaling chosen in System Settings, the Dock moved). Only the
 * minimum changes: the window's size and place stay the person's and macOS's.
 * Each display change is also a line in the log. When the window closes, the
 * screen's listeners are taken off again.
 */
export function followDisplays(win: DisplayWindow, screen: DisplayScreen, log: Pick<Logger, 'info' | 'warn'>): void {
  const fit = (): void => {
    try {
      if (win.isDestroyed()) return
      const { minWidth, minHeight } = windowGeometry('darwin', screen.getDisplayMatching(win.getBounds()).workArea)
      const [width, height] = win.getMinimumSize()
      if (width !== minWidth || height !== minHeight) win.setMinimumSize(minWidth, minHeight)
    } catch (err) {
      // A display change must never stop the app; the window keeps the minimum it had.
      log.warn('The window’s minimum size couldn’t be fitted to its display.', err)
    }
  }
  const added: DisplayListener = (_event, d) => {
    log.info(displayLine(d, 'display added'))
    fit()
  }
  const removed: DisplayListener = (_event, d) => {
    log.info(displayLine(d, 'display removed'))
    fit()
  }
  const changed: DisplayListener = (_event, d, metrics) => {
    log.info(displayLine(d, `display changed (${(metrics ?? []).join(', ') || 'metrics'})`))
    fit()
  }
  screen.on('display-added', added)
  screen.on('display-removed', removed)
  screen.on('display-metrics-changed', changed)
  win.on('moved', fit)
  win.on('closed', () => {
    screen.removeListener('display-added', added)
    screen.removeListener('display-removed', removed)
    screen.removeListener('display-metrics-changed', changed)
  })
}
