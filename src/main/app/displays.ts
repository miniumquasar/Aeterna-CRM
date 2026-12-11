/**
 * The Mac's displays, read at run time through Electron's `screen` (OD-132 (6)):
 * what each display reports (built in or external, its size in points, its
 * scale, refresh rate, colour space, colour depth and work area), never a table
 * of models. So the MacBook Pro's own panel, a 27-inch 5K display (Studio
 * Display or Studio Display XDR), an older Pro Display XDR, a 13-inch panel,
 * an ultrawide or upright display, and any other display are each met as what
 * they say they are.
 *
 *  - windowGeometry: the size, the minimum and the place the main window opens
 *    with. Off a Mac it is the fixed window of 03_UI_Spec §6.1, which window.ts
 *    also holds as literals; on a Mac it is sized for the work area it is given
 *    and centred in it, and the minimum shrinks to a work area smaller than
 *    1024 × 680 so the whole window stays on screen (OD-132 (7)).
 *  - fitWindow and macWindowAt: a smaller window (the unlock and in-use
 *    windows) cut to the work area of the display under the pointer on a Mac,
 *    and left as asked for everywhere else.
 *  - displayLine: one display as a line for the log, with its name.
 *  - followDisplays: while the window is open, the minimum follows the display
 *    the window is on, a window left larger than its display's work area after
 *    a display change is fitted back onto it, and a display that is added,
 *    removed or changed is logged. window.ts calls it on a Mac only.
 *
 * Nothing here imports Electron at run time, so it is tested under plain Node.
 */
import type { Display, Point, Rectangle } from 'electron'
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

/** A window's opening size and minimum, as its BrowserWindow options give them. */
export type WindowSize = Pick<WindowGeometry, 'width' | 'height' | 'minWidth' | 'minHeight'>

/** Whether a work area is a real size: finite, and wider and taller than nothing. */
function realArea({ x, y, width, height }: Rectangle): boolean {
  return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0
}

/**
 * A smaller window's size, minimum and place for `workArea` (the unlock and
 * in-use windows, which open before the main window).
 *
 * Off a Mac, and for a work area that isn't a real size, it is `size` as
 * asked for, with no place given. On a Mac each of the four is cut to the work
 * area where the work area is smaller (on the 14-inch panel at Larger Text the
 * work area is about 1024 × 558 points, under the unlock window's 620-point
 * minimum), and the window sits in the middle of the work area. It is never
 * made larger than asked for.
 */
export function fitWindow(platform: string, size: WindowSize, workArea: Rectangle): WindowGeometry {
  const asked: WindowGeometry = { width: size.width, height: size.height, minWidth: size.minWidth, minHeight: size.minHeight }
  if (platform !== 'darwin' || !realArea(workArea)) return asked
  const { x, y, width: w, height: h } = workArea
  const width = Math.min(size.width, w)
  const height = Math.min(size.height, h)
  return {
    width,
    height,
    minWidth: Math.min(size.minWidth, w),
    minHeight: Math.min(size.minHeight, h),
    x: x + Math.round((w - width) / 2),
    y: y + Math.round((h - height) / 2)
  }
}

/** As much of Electron's `screen` as macWindowAt uses. */
export interface PointerScreen {
  getCursorScreenPoint(): Point
  getDisplayNearestPoint(point: Point): Display
}

/**
 * On a Mac, fitWindow for the display under the pointer, as the main window
 * opens there (P9.67); null anywhere else, where `screen` isn't read at all,
 * and null when the screen can't be read, so the window opens as asked for.
 */
export function macWindowAt(platform: string, size: WindowSize, screen: PointerScreen): WindowGeometry | null {
  if (platform !== 'darwin') return null
  try {
    return fitWindow('darwin', size, screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea)
  } catch {
    return null
  }
}

/**
 * What a display's colour space says of its colour range: `P3` when Chromium's
 * text names P3, and otherwise that text itself, since Chromium names the
 * primaries P3 only when the display's profile matches P3 closely, and gives a
 * wider display (an Adobe RGB mode, a calibrated wide-gamut monitor) another
 * name or numbers, which must not be read as sRGB.
 */
export function colourRange(colorSpace: string): string {
  if (/p3/i.test(colorSpace)) return 'P3'
  const said = colorSpace.trim()
  return said ? `colour space ${said}` : 'colour space not reported'
}

/**
 * One display as a line for the log, for example
 * `display: internal "Built-in Liquid Retina XDR Display" 1512x982 @2x 120Hz P3 30-bit, work area 1512x875`.
 * The display's name (Electron's `label`) is given when Electron has one, so
 * several external displays can be told apart; the colour range is
 * colourRange's. `what` starts the line: a display that came, went or changed
 * says so.
 */
export function displayLine(d: Display, what = 'display'): string {
  const place = d.internal ? 'internal' : 'external'
  const name = d.label ? ` ${JSON.stringify(d.label)}` : ''
  return `${what}: ${place}${name} ${d.size.width}x${d.size.height} @${d.scaleFactor}x ${Math.round(d.displayFrequency)}Hz ${colourRange(d.colorSpace)} ${d.colorDepth}-bit, work area ${d.workArea.width}x${d.workArea.height}`
}

type DisplayEvent = 'display-added' | 'display-removed' | 'display-metrics-changed'

/** The metrics Electron names when a display's size, place, scaling or turn changes (its changedMetrics). */
export const GEOMETRY_METRICS: readonly string[] = ['bounds', 'workArea', 'scaleFactor', 'rotation']

/**
 * True when a 'display-metrics-changed' moves or resizes something: its list
 * names a geometry metric, or there is no list at all (then the change is
 * treated as one, as before). An empty list, or one naming only other
 * metrics, moves and resizes nothing; an HDR headroom change is expected to
 * arrive with an empty list (P9.71b's row), which P9.69 checks.
 */
export function changesGeometry(metrics: readonly string[] | undefined): boolean {
  return metrics === undefined || metrics.some((m) => GEOMETRY_METRICS.includes(m))
}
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
  setBounds(bounds: Rectangle): void
  getMinimumSize(): number[]
  setMinimumSize(width: number, height: number): void
  isFullScreen(): boolean
  isDestroyed(): boolean
  on(event: 'moved' | 'closed', listener: () => void): unknown
}

/**
 * Keeps the Mac window's minimum right for the display the window is on, for
 * as long as the window is open (OD-132 (7)): 1024 × 680, or that display's
 * work area where it is smaller. The minimum is looked at again when the
 * window has moved (dragged to another display, or moved there by macOS when
 * its own display is unplugged) and when a display is added, removed or
 * changed (another scaling chosen in System Settings, the Dock moved).
 *
 * After a display change, and only then, a window larger than the work area
 * of the display it is on is made to fit it: no wider and no taller than the
 * work area, and moved inside it. macOS trims a window's height to the screen
 * it is moved to but not its width, so without this a 1920-point window left
 * on the 14-inch panel when an external display is unplugged would run off
 * the screen's edge. A window that fits is left as it is, a window in full
 * screen is never resized, and a move alone (a drag across displays) changes
 * only the minimum: the size and place are the person's.
 *
 * Each display change is also a line in the log. A change that moves or
 * resizes nothing (P9.71b, OD-142's M-008) is neither logged nor fitted: an
 * HDR headroom change is expected to arrive as a metrics change that names
 * none of the geometry metrics (P9.71b's row); P9.69 checks it on the
 * owner's XDR panel. When the window
 * closes, the screen's listeners are taken off again.
 */
export function followDisplays(win: DisplayWindow, screen: DisplayScreen, log: Pick<Logger, 'info' | 'warn'>): void {
  const fit = (refit: boolean): void => {
    try {
      if (win.isDestroyed()) return
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      const { minWidth, minHeight } = windowGeometry('darwin', area)
      const [width, height] = win.getMinimumSize()
      if (width !== minWidth || height !== minHeight) win.setMinimumSize(minWidth, minHeight)
      if (!refit || !realArea(area) || win.isFullScreen()) return
      const b = win.getBounds()
      if (b.width <= area.width && b.height <= area.height) return
      const w = Math.min(b.width, area.width)
      const h = Math.min(b.height, area.height)
      const inside = (at: number, from: number, room: number, size: number): number => Math.min(Math.max(at, from), from + room - size)
      win.setBounds({ x: inside(b.x, area.x, area.width, w), y: inside(b.y, area.y, area.height, h), width: w, height: h })
    } catch (err) {
      // A display change must never stop the app; the window keeps the minimum it had.
      log.warn('The window’s minimum size couldn’t be fitted to its display.', err)
    }
  }
  const added: DisplayListener = (_event, d) => {
    log.info(displayLine(d, 'display added'))
    fit(true)
  }
  const removed: DisplayListener = (_event, d) => {
    log.info(displayLine(d, 'display removed'))
    fit(true)
  }
  const changed: DisplayListener = (_event, d, metrics) => {
    if (!changesGeometry(metrics)) return
    log.info(displayLine(d, `display changed (${(metrics ?? []).join(', ') || 'metrics'})`))
    fit(true)
  }
  screen.on('display-added', added)
  screen.on('display-removed', removed)
  screen.on('display-metrics-changed', changed)
  win.on('moved', () => fit(false))
  win.on('closed', () => {
    screen.removeListener('display-added', added)
    screen.removeListener('display-removed', removed)
    screen.removeListener('display-metrics-changed', changed)
  })
}
