/**
 * P9.67: the Mac window's size, minimum and place from the display it opens on, the log line for
 * each display, and the minimum following the display the window is on (src/main/app/displays.ts).
 * P9.67f: the displays sold since 3 March 2026 (the 27-inch 5K Studio Display and Studio Display XDR,
 * at each of their scalings and upright), a 13-inch panel, ultrawide and 2560-wide work areas, a
 * 120 Hz external display, the display's name and its colour range as Chromium gives it in the log
 * line, a window refitted to its display after a display change, and fitWindow and macWindowAt for
 * the smaller windows.
 * P9.71b: a metrics change that names no geometry metric (a brightness or HDR headroom change) is
 * neither logged nor fitted; one that names one, or names none at all, is as before.
 *
 * The last block opens the main window itself, with Electron mocked, on Windows, Linux and a Mac:
 * on Windows and Linux the window is asked for exactly as it was before P9.67, and Electron's
 * `screen` is never touched. P9.71aa: on a Mac its webPreferences add rubber-band scrolling and
 * the code cache from first use, and its sheets drop 40 points, below the app's own title bar;
 * on Windows and Linux neither happens.
 */
import { EventEmitter } from 'node:events'
import type { BrowserWindowConstructorOptions, Display, Rectangle } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changesGeometry, colourRange, displayLine, fitWindow, followDisplays, GEOMETRY_METRICS, macWindowAt, windowGeometry, type DisplayScreen, type DisplayWindow, type PointerScreen } from '@main/app/displays'
import { createMemoryLogger } from '@main/app/logger'
import { createMainWindow, type MainWindowOptions } from '@main/app/window'

/** A display as Electron reports it, with the fields the app reads; sizes are in points. */
function display(d: { internal?: boolean; size: [number, number]; workArea: [number, number, number, number]; scale?: number; hz?: number; colorSpace?: string; depth?: number; label?: string }): Display {
  const [x, y, width, height] = d.workArea
  return {
    id: d.size[0] * 10_000 + d.size[1],
    label: d.label ?? '',
    internal: d.internal ?? false,
    bounds: { x: x, y: 0, width: d.size[0], height: d.size[1] },
    size: { width: d.size[0], height: d.size[1] },
    workArea: { x, y, width, height },
    workAreaSize: { width, height },
    scaleFactor: d.scale ?? 2,
    displayFrequency: d.hz ?? 60,
    colorSpace: d.colorSpace ?? '{primaries:P3, transfer:SRGB_HDR, matrix:RGB, range:FULL}',
    colorDepth: d.depth ?? 30,
    depthPerComponent: (d.depth ?? 30) / 3,
    rotation: 0,
    monochrome: false,
    detected: true,
    accelerometerSupport: 'unknown',
    touchSupport: 'unknown',
    maximumCursorSize: { width: 0, height: 0 },
    nativeOrigin: { x: 0, y: 0 }
  }
}

// Work areas with the Dock showing: the menu bar is about 37 points on the notched panels and 25 on
// an external display, and the Dock about 70.
const MENU_BAR = 37
/** The MacBook Pro's 14-inch panel at Default (1512 × 982 points). */
const MBP14 = display({ internal: true, size: [1512, 982], workArea: [0, MENU_BAR, 1512, 875], hz: 120 })
/** The same panel at Larger Text (1024 × 665 points): the work area is shorter than the 680 minimum. */
const MBP14_LARGER_TEXT = display({ internal: true, size: [1024, 665], workArea: [0, MENU_BAR, 1024, 558], hz: 120 })
/** A Pro Display XDR at its default (6016 × 3384 pixels drawn as 3008 × 1692 points), to the right of the MacBook. */
const XDR = display({ size: [3008, 1692], workArea: [1512, 25, 3008, 1597], hz: 60 })

const wa = (width: number, height: number, x = 0, y = MENU_BAR): Rectangle => ({ x, y, width, height })

describe('the window’s size, minimum and place (windowGeometry)', () => {
  it.each([
    ['the 14-inch panel at Default', wa(1512, 875), 1360, 860],
    ['the 16-inch panel at Default', wa(1728, 1010), 1382, 869],
    ['the 14-inch panel at More Space', wa(1800, 1062), 1440, 913],
    ['the 16-inch panel at More Space', wa(2056, 1222), 1645, 1051],
    ['a Pro Display XDR at its default', wa(3008, 1597, 0, 25), 1920, 1240],
    ['a Pro Display XDR drawn at 2560 × 1440', wa(2560, 1345, 0, 25), 1920, 1157],
    ['a Pro Display XDR at one point a pixel (6016 × 3384)', wa(6016, 3289, 0, 25), 1920, 1240],
    ['a 1920 × 1080 external display', wa(1920, 985, 0, 25), 1536, 860],
    ['an external display on its side (1080 × 1920)', wa(1080, 1825, 0, 25), 1080, 1240],
    // P9.67f: the 27-inch 5K displays Apple sells since 3 March 2026 (Studio Display and Studio Display XDR,
    // 5120 × 2880 pixels, 2560 × 1440 points at their default by the double-density rule), at each scaling.
    ['a 27-inch 5K display at its default (2560 × 1440)', wa(2560, 1345, 0, 25), 1920, 1157],
    ['a 27-inch 5K display at Larger Text (1600 × 900)', wa(1600, 805, 0, 25), 1360, 805],
    ['a 27-inch 5K display at 2048 × 1152', wa(2048, 1057, 0, 25), 1638, 909],
    ['a 27-inch 5K display at 2880 × 1620', wa(2880, 1525, 0, 25), 1920, 1240],
    ['a 27-inch 5K display at More Space (3200 × 1800)', wa(3200, 1705, 0, 25), 1920, 1240],
    ['a 27-inch 5K display upright on its VESA mount (1440 × 2560)', wa(1440, 2465, 0, 25), 1360, 1240],
    // Wide work areas: an ultrawide display (or Mac Virtual Display's Ultrawide), its Wide size, and a 2560-wide one.
    ['an ultrawide work area (5120 × 1440)', wa(5120, 1345, 0, 25), 1920, 1157],
    ['a wide work area (3360 × 1440)', wa(3360, 1345, 0, 25), 1920, 1157],
    ['any 2560 × 1440 display (a 27-inch 5K at its default, or Mac Virtual Display Standard)', wa(2560, 1345, 1512, 25), 1920, 1157]
  ])('on a Mac, %s opens the window at the size for its work area', (_name, workArea, width, height) => {
    const g = windowGeometry('darwin', workArea)
    expect([g.width, g.height]).toEqual([width, height])
    // 03_UI_Spec §6.1's minimum, wherever the work area has room for it.
    expect([g.minWidth, g.minHeight]).toEqual([Math.min(1024, workArea.width), 680])
    // In the middle of the work area, and wholly inside it.
    expect(g.x).toBe(workArea.x + Math.round((workArea.width - width) / 2))
    expect(g.y).toBe(workArea.y + Math.round((workArea.height - height) / 2))
    expect(g.x).toBeGreaterThanOrEqual(workArea.x)
    expect(g.y).toBeGreaterThanOrEqual(workArea.y)
    expect((g.x ?? 0) + g.width).toBeLessThanOrEqual(workArea.x + workArea.width)
    expect((g.y ?? 0) + g.height).toBeLessThanOrEqual(workArea.y + workArea.height)
  })

  it('never opens under the default size where the work area has room, nor over 1920 × 1240', () => {
    for (let width = 1360; width <= 6100; width += 37) {
      for (let height = 860; height <= 3400; height += 53) {
        const g = windowGeometry('darwin', wa(width, height))
        expect(g.width).toBeGreaterThanOrEqual(1360)
        expect(g.width).toBeLessThanOrEqual(1920)
        expect(g.height).toBeGreaterThanOrEqual(860)
        expect(g.height).toBeLessThanOrEqual(1240)
        expect([g.minWidth, g.minHeight]).toEqual([1024, 680])
      }
    }
  })

  it('centres the window on an ultrawide work area: 1600 points either side of a 1920-point window', () => {
    expect(windowGeometry('darwin', wa(5120, 1345, 0, 25))).toEqual({ width: 1920, height: 1157, minWidth: 1024, minHeight: 680, x: 1600, y: 25 + 94 })
  })

  it('on a 13-inch panel at double density (1204 × 753 points) opens the whole window on screen, with the smaller minimum (OD-132 (7))', () => {
    // A 13.0-inch panel of 2408 × 1506 pixels (Apple's figures for the MacBook Neo) at two pixels a point is 1204 × 753 points.
    // Apple gives no default scaling for it, so this is a calculation: with a 25-point menu bar and a 70-point Dock the
    // work area is 1204 × 658, under 680 tall at an ordinary setting, not only at Larger Text.
    expect(windowGeometry('darwin', wa(1204, 658, 0, 25))).toEqual({ width: 1204, height: 658, minWidth: 1024, minHeight: 658, x: 0, y: 25 })
  })

  it('centres the window on a Pro Display XDR, wherever that display sits beside the MacBook', () => {
    expect(windowGeometry('darwin', XDR.workArea)).toEqual({ width: 1920, height: 1240, minWidth: 1024, minHeight: 680, x: 1512 + 544, y: 25 + 179 })
    // To the left of the MacBook, and above it: the place is in that display's own points, which are negative.
    expect(windowGeometry('darwin', { x: -3008, y: -1667, width: 3008, height: 1597 })).toMatchObject({ x: -3008 + 544, y: -1667 + 179 })
  })

  it('on the 14-inch panel at Larger Text, opens the whole window on screen and shrinks the minimum to the work area (OD-132 (7))', () => {
    expect(windowGeometry('darwin', MBP14_LARGER_TEXT.workArea)).toEqual({ width: 1024, height: 558, minWidth: 1024, minHeight: 558, x: 0, y: MENU_BAR })
    // With the Dock hidden the work area is taller, and still under 680.
    expect(windowGeometry('darwin', wa(1024, 628))).toEqual({ width: 1024, height: 628, minWidth: 1024, minHeight: 628, x: 0, y: MENU_BAR })
    // The 14-inch panel's next scaling up (1147 × 745 points): the work area is under 680 tall and wider than 1024.
    expect(windowGeometry('darwin', wa(1147, 638))).toEqual({ width: 1147, height: 638, minWidth: 1024, minHeight: 638, x: 0, y: MENU_BAR })
    // A work area narrower than 1024 shrinks the minimum width the same way.
    expect(windowGeometry('darwin', wa(900, 1400))).toMatchObject({ width: 900, height: 1204, minWidth: 900, minHeight: 680 })
  })

  it.each(['win32', 'linux', 'freebsd', ''])('off a Mac (%j) is the fixed window, with no place given, whatever the work area', (platform) => {
    const fixed = { width: 1360, height: 860, minWidth: 1024, minHeight: 680 }
    for (const workArea of [MBP14.workArea, MBP14_LARGER_TEXT.workArea, XDR.workArea, wa(1920, 1040, 0, 0), wa(800, 600, 0, 0), wa(0, 0, 0, 0)]) {
      const g = windowGeometry(platform, workArea)
      expect(g).toStrictEqual(fixed)
      expect('x' in g || 'y' in g).toBe(false)
    }
  })

  it('on a Mac, falls back to the fixed window for a work area that isn’t a real size', () => {
    const fixed = { width: 1360, height: 860, minWidth: 1024, minHeight: 680 }
    for (const workArea of [wa(0, 0), wa(1512, 0), wa(0, 875), wa(-1512, 875), wa(Number.NaN, 875), wa(1512, Number.POSITIVE_INFINITY), { x: Number.NaN, y: 0, width: 1512, height: 875 }]) {
      expect(windowGeometry('darwin', workArea)).toStrictEqual(fixed)
    }
  })
})

describe('a display as a line for the log (displayLine)', () => {
  it('describes the MacBook Pro’s own panel: internal, 120 Hz, P3, 30-bit', () => {
    expect(displayLine(MBP14)).toBe('display: internal 1512x982 @2x 120Hz P3 30-bit, work area 1512x875')
  })

  it('describes an external P3 display at 60 Hz, such as a Pro Display XDR', () => {
    expect(displayLine(XDR)).toBe('display: external 3008x1692 @2x 60Hz P3 30-bit, work area 3008x1597')
    // The colour space's name in any letter case, and a refresh rate that isn't a whole number.
    expect(displayLine(display({ size: [2560, 1440], workArea: [0, 25, 2560, 1345], hz: 59.94, colorSpace: 'Display-p3', depth: 24 }))).toBe(
      'display: external 2560x1440 @2x 60Hz P3 24-bit, work area 2560x1345'
    )
  })

  it('gives any other colour space as Chromium writes it, never as sRGB (P9.67f)', () => {
    // An sRGB display: Chromium names its primaries BT709, and the line says so rather than guessing.
    expect(displayLine(display({ size: [1920, 1080], workArea: [0, 25, 1920, 985], scale: 1, colorSpace: '{primaries:BT709, transfer:SRGB, matrix:RGB, range:FULL}', depth: 24 }))).toBe(
      'display: external 1920x1080 @1x 60Hz colour space {primaries:BT709, transfer:SRGB, matrix:RGB, range:FULL} 24-bit, work area 1920x985'
    )
    // A display wider than P3 (an Adobe RGB mode), or one whose primaries Chromium gives as numbers, is not called sRGB.
    const adobe = '{primaries:ADOBE_RGB, transfer:SRGB, matrix:RGB, range:FULL}'
    expect(colourRange(adobe)).toBe(`colour space ${adobe}`)
    const numbers = '{primaries:[[0.6800,0.3200],[0.2650,0.6900],[0.1500,0.0600],[0.3127,0.3290]], transfer:SRGB, matrix:RGB, range:FULL}'
    expect(colourRange(numbers)).toBe(`colour space ${numbers}`)
    for (const said of [adobe, numbers]) expect(colourRange(said)).not.toMatch(/\bsRGB\b/)
    // Nothing reported.
    expect(displayLine(display({ size: [1920, 1080], workArea: [0, 25, 1920, 985], scale: 1, colorSpace: '', depth: 24 }))).toBe(
      'display: external 1920x1080 @1x 60Hz colour space not reported 24-bit, work area 1920x985'
    )
    expect(colourRange('   ')).toBe('colour space not reported')
  })

  it('names each display when Electron gives a name, so several external displays can be told apart (P9.67f)', () => {
    const builtIn = display({ internal: true, size: [1512, 982], workArea: [0, MENU_BAR, 1512, 875], hz: 120, label: 'Built-in Liquid Retina XDR Display' })
    expect(displayLine(builtIn)).toBe('display: internal "Built-in Liquid Retina XDR Display" 1512x982 @2x 120Hz P3 30-bit, work area 1512x875')
    // A Studio Display XDR driven at 120 Hz, and a Studio Display at 60 Hz, both P3, each 2560 × 1440 points at its default.
    const xdr2026 = display({ size: [2560, 1440], workArea: [1512, 25, 2560, 1345], hz: 120, label: 'Studio Display XDR' })
    const studio = display({ size: [2560, 1440], workArea: [4072, 25, 2560, 1345], hz: 60, label: 'Studio Display' })
    expect(displayLine(xdr2026)).toBe('display: external "Studio Display XDR" 2560x1440 @2x 120Hz P3 30-bit, work area 2560x1345')
    expect(displayLine(studio, 'display added')).toBe('display added: external "Studio Display" 2560x1440 @2x 60Hz P3 30-bit, work area 2560x1345')
    // A name with quotation marks in it stays one quoted name.
    expect(displayLine(display({ size: [1920, 1080], workArea: [0, 25, 1920, 985], label: 'Desk "left"' }))).toContain(' external "Desk \\"left\\"" 1920x1080 ')
  })

  it('describes an external display at 120 Hz, as a Studio Display XDR driven by an M4 Max reports', () => {
    expect(displayLine(display({ size: [2560, 1440], workArea: [0, 25, 2560, 1345], hz: 120 }))).toBe('display: external 2560x1440 @2x 120Hz P3 30-bit, work area 2560x1345')
  })

  it('starts the line with what happened to the display when told', () => {
    expect(displayLine(XDR, 'display added')).toBe('display added: external 3008x1692 @2x 60Hz P3 30-bit, work area 3008x1597')
  })
})

describe('a smaller window on a Mac (fitWindow, macWindowAt; P9.67f)', () => {
  const UNLOCK = { width: 820, height: 760, minWidth: 640, minHeight: 620 }
  const IN_USE = { width: 720, height: 600, minWidth: 560, minHeight: 520 }

  it('cuts the unlock and in-use windows to the 14-inch panel at Larger Text, whole on screen and centred', () => {
    expect(fitWindow('darwin', UNLOCK, MBP14_LARGER_TEXT.workArea)).toEqual({ width: 820, height: 558, minWidth: 640, minHeight: 558, x: 102, y: MENU_BAR })
    expect(fitWindow('darwin', IN_USE, MBP14_LARGER_TEXT.workArea)).toEqual({ width: 720, height: 558, minWidth: 560, minHeight: 520, x: 152, y: MENU_BAR })
  })

  it('keeps the size asked for where the work area has room, centred in it, and never makes a window larger', () => {
    expect(fitWindow('darwin', UNLOCK, MBP14.workArea)).toEqual({ ...UNLOCK, x: 346, y: MENU_BAR + 58 })
    expect(fitWindow('darwin', UNLOCK, { x: 1512, y: 25, width: 2560, height: 1345 })).toEqual({ ...UNLOCK, x: 1512 + 870, y: 25 + 293 })
  })

  it.each(['win32', 'linux', ''])('off a Mac (%j) is the size asked for, with no place given', (platform) => {
    for (const area of [MBP14_LARGER_TEXT.workArea, wa(0, 0)]) {
      const g = fitWindow(platform, UNLOCK, area)
      expect(g).toStrictEqual(UNLOCK)
      expect('x' in g || 'y' in g).toBe(false)
    }
  })

  it('on a Mac, gives the size asked for and no place for a work area that isn’t a real size', () => {
    for (const area of [wa(0, 0), wa(-1, 558), wa(Number.NaN, 558)]) expect(fitWindow('darwin', IN_USE, area)).toStrictEqual(IN_USE)
  })

  it('reads the display under the pointer on a Mac only, and gives null when that fails', () => {
    const calls: string[] = []
    const screen: PointerScreen = {
      getCursorScreenPoint: () => (calls.push('pointer'), { x: 2000, y: 400 }),
      getDisplayNearestPoint: (p) => (calls.push(`nearest ${p.x},${p.y}`), MBP14_LARGER_TEXT)
    }
    expect(macWindowAt('win32', UNLOCK, screen)).toBeNull()
    expect(macWindowAt('linux', UNLOCK, screen)).toBeNull()
    expect(calls).toEqual([])
    expect(macWindowAt('darwin', UNLOCK, screen)).toEqual(fitWindow('darwin', UNLOCK, MBP14_LARGER_TEXT.workArea))
    expect(calls).toEqual(['pointer', 'nearest 2000,400'])
    const broken: PointerScreen = {
      getCursorScreenPoint: () => {
        throw new Error('no screen')
      },
      getDisplayNearestPoint: () => MBP14
    }
    expect(macWindowAt('darwin', UNLOCK, broken)).toBeNull()
  })
})

/** The window and the screen as followDisplays uses them, with the events Electron sends. */
function desk(displays: Display[], bounds: Rectangle, minimum: [number, number] = [1024, 680]) {
  const state = { displays, bounds, minimum, destroyed: false, fullScreen: false, set: [] as [number, number][], placed: [] as Rectangle[] }
  const screen = Object.assign(new EventEmitter(), {
    /** The display with the most of `rect` on it, or the first when none has any (as Electron answers). */
    getDisplayMatching(rect: Rectangle): Display {
      const overlap = (d: Display): number =>
        Math.max(0, Math.min(rect.x + rect.width, d.bounds.x + d.bounds.width) - Math.max(rect.x, d.bounds.x)) *
        Math.max(0, Math.min(rect.y + rect.height, d.bounds.y + d.bounds.height) - Math.max(rect.y, d.bounds.y))
      return [...state.displays].sort((a, b) => overlap(b) - overlap(a))[0]
    }
  })
  const win = Object.assign(new EventEmitter(), {
    getBounds: () => state.bounds,
    setBounds: (b: Rectangle) => {
      state.bounds = b
      state.placed.push(b)
    },
    isFullScreen: () => state.fullScreen,
    getMinimumSize: () => [...state.minimum],
    setMinimumSize: (width: number, height: number) => {
      state.minimum = [width, height]
      state.set.push([width, height])
    },
    isDestroyed: () => state.destroyed
  })
  const log = createMemoryLogger()
  const logged = (): string[] => log.lines.map((line) => line.replace(/^\S+ /, ''))
  followDisplays(win satisfies DisplayWindow, screen satisfies DisplayScreen, log)
  return { state, screen, win, logged }
}

const LISTENED = ['display-added', 'display-removed', 'display-metrics-changed'] as const
const xdrAt = (x: number): Display => ({ ...XDR, bounds: { ...XDR.bounds, x }, workArea: { ...XDR.workArea, x } })

describe('the minimum following the display the window is on (followDisplays)', () => {
  it('lowers the minimum when the window is dragged from a Pro Display XDR to the panel at Larger Text, and raises it on the way back', () => {
    const d = desk([MBP14_LARGER_TEXT, xdrAt(1024)], { x: 1024 + 544, y: 204, width: 1920, height: 1240 })
    d.win.emit('moved')
    expect(d.state.set).toEqual([]) // still on the XDR: the minimum is already right, and isn't set again
    // Dragged left until most of what is on a screen is on the MacBook's own panel (the window is wider than that panel).
    d.state.bounds = { x: -1000, y: MENU_BAR, width: 1920, height: 1240 }
    d.win.emit('moved')
    expect(d.state.minimum).toEqual([1024, 558])
    d.win.emit('moved')
    d.win.emit('moved')
    expect(d.state.set).toEqual([[1024, 558]]) // once, however many times the window says it moved
    d.state.bounds = { x: 1024 + 544, y: 204, width: 1024, height: 558 }
    d.win.emit('moved')
    expect(d.state.minimum).toEqual([1024, 680])
    expect(d.state.bounds).toEqual({ x: 1024 + 544, y: 204, width: 1024, height: 558 }) // the window's size and place are never changed
    expect(d.logged()).toEqual([]) // a move alone is not logged
  })

  it('logs a display that is unplugged, and fits the minimum and the window to the display the window is left on', () => {
    const d = desk([MBP14_LARGER_TEXT, xdrAt(1024)], { x: 1024 + 544, y: 204, width: 1920, height: 1240 })
    // The XDR goes; macOS has moved the window to the MacBook's own panel, still taller than its work area.
    d.state.displays = [MBP14_LARGER_TEXT]
    d.state.bounds = { x: 0, y: MENU_BAR, width: 1024, height: 680 }
    d.screen.emit('display-removed', {}, xdrAt(1024))
    expect(d.logged()).toEqual(['INFO display removed: external 3008x1692 @2x 60Hz P3 30-bit, work area 3008x1597'])
    expect(d.state.minimum).toEqual([1024, 558])
    // P9.67f: and the window is made to fit the work area, whole on screen.
    expect(d.state.bounds).toEqual({ x: 0, y: MENU_BAR, width: 1024, height: 558 })
  })

  it('after a display change, fits a window wider than its display back onto it, as macOS trims only the height (P9.67f)', () => {
    // A 1920-point window on a 27-inch 5K display; the display is unplugged and macOS leaves the window on the
    // 14-inch panel at its full width, its height trimmed to the work area.
    const studio = display({ size: [2560, 1440], workArea: [1512, 25, 2560, 1345], hz: 60 })
    const d = desk([MBP14, studio], { x: 1512 + 320, y: 119, width: 1920, height: 1157 })
    d.state.displays = [MBP14]
    d.state.bounds = { x: 300, y: MENU_BAR, width: 1920, height: 875 }
    d.screen.emit('display-removed', {}, studio)
    expect(d.state.bounds).toEqual({ x: 0, y: MENU_BAR, width: 1512, height: 875 })
    expect(d.state.minimum).toEqual([1024, 680])
    // Larger Text chosen next: the window is cut again, to 1024 × 558, inside the work area.
    d.state.displays = [MBP14_LARGER_TEXT]
    d.screen.emit('display-metrics-changed', {}, MBP14_LARGER_TEXT, ['workArea'])
    expect(d.state.bounds).toEqual({ x: 0, y: MENU_BAR, width: 1024, height: 558 })
    expect(d.state.placed).toHaveLength(2)
  })

  it('leaves a window that fits, a window in full screen and a dragged window at their size and place (P9.67f)', () => {
    // Fits: a display added changes nothing.
    const fits = desk([MBP14], { x: 76, y: 45, width: 1360, height: 860 })
    fits.state.displays = [MBP14, XDR]
    fits.screen.emit('display-added', {}, XDR)
    expect(fits.state.placed).toEqual([])
    // Full screen: the window covers the whole display, larger than its work area, and is never resized.
    const full = desk([MBP14], { x: 0, y: 0, width: 1512, height: 982 })
    full.state.fullScreen = true
    full.screen.emit('display-metrics-changed', {}, MBP14, ['workArea'])
    expect(full.state.placed).toEqual([])
    // A drag onto a smaller display: only the minimum follows.
    const dragged = desk([MBP14_LARGER_TEXT, xdrAt(1024)], { x: -1000, y: MENU_BAR, width: 1920, height: 1240 })
    dragged.win.emit('moved')
    expect(dragged.state.minimum).toEqual([1024, 558])
    expect(dragged.state.placed).toEqual([])
    // A work area that isn't a real size: nothing is placed. (P9.71b: the change names workArea, so it is looked at;
    // with no metric named it would be passed over before the work area is read. Was: an empty list.)
    const none = desk([display({ size: [0, 0], workArea: [0, 0, 0, 0] })], { x: 0, y: 0, width: 1360, height: 860 })
    none.screen.emit('display-metrics-changed', {}, MBP14, ['workArea'])
    expect(none.state.placed).toEqual([])
  })

  it('logs a display that is plugged in, and leaves the minimum alone while the window stays where it is', () => {
    const d = desk([MBP14], { x: 76, y: 44, width: 1360, height: 860 })
    d.state.displays = [MBP14, XDR]
    d.screen.emit('display-added', {}, XDR)
    expect(d.logged()).toEqual(['INFO display added: external 3008x1692 @2x 60Hz P3 30-bit, work area 3008x1597'])
    expect(d.state.set).toEqual([])
  })

  it('logs a display whose scaling changed, and fits the minimum to its new work area', () => {
    const d = desk([MBP14], { x: 76, y: 44, width: 1360, height: 860 })
    // Larger Text chosen in System Settings while the app is open.
    d.state.displays = [MBP14_LARGER_TEXT]
    d.screen.emit('display-metrics-changed', {}, MBP14_LARGER_TEXT, ['bounds', 'workArea'])
    expect(d.logged()).toEqual(['INFO display changed (bounds, workArea): internal 1024x665 @2x 120Hz P3 30-bit, work area 1024x558'])
    expect(d.state.minimum).toEqual([1024, 558])
    // And back to Default. (P9.71b: with the metrics macOS names for it; was an empty list, which is now a brightness change.)
    d.state.displays = [MBP14]
    d.screen.emit('display-metrics-changed', {}, MBP14, ['bounds', 'workArea'])
    expect(d.logged()[1]).toBe('INFO display changed (bounds, workArea): internal 1512x982 @2x 120Hz P3 30-bit, work area 1512x875')
    expect(d.state.minimum).toEqual([1024, 680])
  })

  it('keeps quiet, and leaves the window alone, when only a display’s brightness or HDR headroom changes (P9.71b)', () => {
    // A window too big for the panel at Larger Text: a geometry change would set the minimum and fit the window.
    const d = desk([MBP14_LARGER_TEXT], { x: 0, y: MENU_BAR, width: 1512, height: 875 })
    for (let i = 0; i < 20; i++) d.screen.emit('display-metrics-changed', {}, MBP14_LARGER_TEXT, [])
    expect(d.logged()).toEqual([])
    expect(d.state.set).toEqual([])
    expect(d.state.placed).toEqual([])
    // A geometry change still logs its line and fits, as before.
    d.screen.emit('display-metrics-changed', {}, MBP14_LARGER_TEXT, ['scaleFactor'])
    expect(d.logged()).toEqual(['INFO display changed (scaleFactor): internal 1024x665 @2x 120Hz P3 30-bit, work area 1024x558'])
    expect(d.state.minimum).toEqual([1024, 558])
    expect(d.state.bounds).toEqual({ x: 0, y: MENU_BAR, width: 1024, height: 558 })
  })

  it('treats a change with no list of metrics as one that may move or resize, as before (P9.71b)', () => {
    const d = desk([MBP14_LARGER_TEXT], { x: 0, y: MENU_BAR, width: 1512, height: 875 })
    d.screen.emit('display-metrics-changed', {}, MBP14_LARGER_TEXT)
    expect(d.logged()).toEqual(['INFO display changed (metrics): internal 1024x665 @2x 120Hz P3 30-bit, work area 1024x558'])
    expect(d.state.minimum).toEqual([1024, 558])
    expect(d.state.placed).toHaveLength(1)
  })

  it('counts bounds, workArea, scaleFactor and rotation as geometry, and nothing else (changesGeometry, P9.71b)', () => {
    expect(GEOMETRY_METRICS).toEqual(['bounds', 'workArea', 'scaleFactor', 'rotation'])
    for (const metric of GEOMETRY_METRICS) expect(changesGeometry([metric]), metric).toBe(true)
    expect(changesGeometry(['bounds', 'workArea'])).toBe(true)
    expect(changesGeometry(undefined)).toBe(true)
    expect(changesGeometry([])).toBe(false)
    expect(changesGeometry(['colorSpace'])).toBe(false)
  })

  it('stops listening to the screen when the window closes, and never touches a window that has gone', () => {
    const d = desk([MBP14_LARGER_TEXT, xdrAt(1024)], { x: 1024 + 544, y: 204, width: 1920, height: 1240 })
    for (const event of LISTENED) expect(d.screen.listenerCount(event)).toBe(1)
    d.state.destroyed = true
    d.state.bounds = { x: 0, y: MENU_BAR, width: 1024, height: 680 }
    d.win.emit('moved')
    d.screen.emit('display-removed', {}, xdrAt(1024))
    expect(d.state.set).toEqual([])
    d.win.emit('closed')
    for (const event of LISTENED) expect(d.screen.listenerCount(event)).toBe(0)
  })

  it('logs a warning and carries on when the screen can’t be read', () => {
    const d = desk([MBP14], { x: 76, y: 44, width: 1360, height: 860 })
    d.screen.getDisplayMatching = () => {
      throw new Error('no screen')
    }
    expect(() => d.win.emit('moved')).not.toThrow()
    expect(d.logged()).toHaveLength(1)
    expect(d.logged()[0]).toMatch(/^WARN The window’s minimum size couldn’t be fitted to its display\. Error: no screen/)
    expect(d.state.set).toEqual([])
  })
})

// ── The main window itself, with Electron mocked ────────────────────────────

const electron = vi.hoisted(() => {
  /** What the app asked Electron for: each window's options, and every use of `screen`. */
  const made: { options: Record<string, unknown>; events: string[]; minimum: number[]; sheets: number[] }[] = []
  const screenCalls: string[] = []
  const screenState = { displays: [] as unknown[], pointer: { x: 0, y: 0 }, listeners: [] as string[] }
  return { made, screenCalls, screenState }
})

vi.mock('electron', () => {
  class BrowserWindow {
    readonly record: (typeof electron.made)[number]
    readonly webContents = { id: 7, setWindowOpenHandler: () => undefined, on: () => undefined, isDestroyed: () => false, setVisualZoomLevelLimits: () => Promise.resolve() }
    constructor(options: Record<string, unknown>) {
      this.record = { options, events: [], minimum: [Number(options.minWidth), Number(options.minHeight)], sheets: [] }
      electron.made.push(this.record)
    }
    on(event: string): this {
      this.record.events.push(event)
      return this
    }
    once(event: string): this {
      this.record.events.push(event)
      return this
    }
    loadURL(): Promise<void> {
      return Promise.resolve()
    }
    isDestroyed(): boolean {
      return false
    }
    getBounds(): unknown {
      return { x: this.record.options.x, y: this.record.options.y, width: this.record.options.width, height: this.record.options.height }
    }
    getMinimumSize(): number[] {
      return this.record.minimum
    }
    setMinimumSize(width: number, height: number): void {
      this.record.minimum = [width, height]
    }
    setSheetOffset(offset: number): void {
      this.record.sheets.push(offset)
    }
  }
  type Shown = { bounds: { x: number; y: number; width: number; height: number } }
  const nearest = (p: { x: number; y: number }): unknown =>
    (electron.screenState.displays as Shown[]).find((d) => p.x >= d.bounds.x && p.x < d.bounds.x + d.bounds.width) ?? electron.screenState.displays[0]
  const screen = {
    getCursorScreenPoint: () => (electron.screenCalls.push('getCursorScreenPoint'), electron.screenState.pointer),
    getDisplayNearestPoint: (p: { x: number; y: number }) => (electron.screenCalls.push('getDisplayNearestPoint'), nearest(p)),
    getDisplayMatching: (r: { x: number; y: number }) => (electron.screenCalls.push('getDisplayMatching'), nearest(r)),
    getAllDisplays: () => (electron.screenCalls.push('getAllDisplays'), electron.screenState.displays),
    on: (event: string) => (electron.screenCalls.push('on'), electron.screenState.listeners.push(event)),
    removeListener: () => electron.screenCalls.push('removeListener')
  }
  return { BrowserWindow, screen, dialog: {}, net: {}, shell: {}, app: {} }
})

/** Runs `fn` with process.platform reading as `platform`. */
function onPlatform<T>(platform: NodeJS.Platform, fn: () => T): T {
  const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
  Object.defineProperty(process, 'platform', { ...real, value: platform })
  try {
    return fn()
  } finally {
    Object.defineProperty(process, 'platform', real)
  }
}

function openWindow(platform: NodeJS.Platform, isPackaged = true) {
  const log = createMemoryLogger()
  const options: MainWindowOptions = {
    preloadPath: '/app/out/preload/index.js',
    devServerUrl: null,
    rendererFile: '/app/out/renderer/index.html',
    colours: { background: '#f4efe9', symbol: '#2a2622' },
    isPackaged,
    log
  }
  onPlatform(platform, () => createMainWindow(options))
  const record = electron.made[electron.made.length - 1]
  return { options: record.options as BrowserWindowConstructorOptions, record, logged: log.lines.map((line) => line.replace(/^\S+ /, '')) }
}

describe('the main window’s size and place when it opens (createMainWindow)', () => {
  afterEach(() => {
    electron.made.length = 0
    electron.screenCalls.length = 0
    electron.screenState.listeners.length = 0
    electron.screenState.displays = []
    electron.screenState.pointer = { x: 0, y: 0 }
  })

  /** Every option the window was opened with before P9.67, apart from the title bar's, which differ by platform. */
  const AS_BEFORE = {
    title: 'AETERNA CRM',
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#f4efe9',
    autoHideMenuBar: true,
    webPreferences: {
      preload: '/app/out/preload/index.js',
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: true,
      devTools: false
    }
  }

  it.each(['win32', 'linux'] as const)('on %s opens exactly as before: 1360 × 860, at least 1024 × 680, no place given, and the screen never read', (platform) => {
    // Even with a Mac's displays there to be read, and the pointer on the second of them.
    electron.screenState.displays = [MBP14_LARGER_TEXT, xdrAt(1024)]
    electron.screenState.pointer = { x: 2000, y: 500 }
    const { options, record, logged } = openWindow(platform)
    expect(options).toStrictEqual({
      ...AS_BEFORE,
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#2a2622', height: 40 }
    })
    expect(Object.keys(options)).not.toContain('x')
    expect(Object.keys(options)).not.toContain('y')
    expect(electron.screenCalls).toEqual([])
    expect(record.events).not.toContain('moved')
    expect(logged).toEqual([])
    // P9.71aa: no sheet offset either.
    expect(record.sheets).toEqual([])
  })

  it('on a Mac opens on the display under the pointer, sized for it and centred, and logs each display', () => {
    electron.screenState.displays = [MBP14, xdrAt(1512)]
    electron.screenState.pointer = { x: 1512 + 900, y: 400 } // on the XDR
    const { options, record, logged } = openWindow('darwin')
    expect(options).toStrictEqual({
      ...AS_BEFORE,
      width: 1920,
      height: 1240,
      x: 1512 + 544,
      y: 25 + 179,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 14, y: 12 },
      // P9.71aa: rubber-band scrolling and the code cache from a screen's first run, after the others.
      webPreferences: { ...AS_BEFORE.webPreferences, scrollBounce: true, v8CacheOptions: 'bypassHeatCheck' }
    })
    expect(Object.keys(options.webPreferences ?? {}).slice(-2)).toEqual(['scrollBounce', 'v8CacheOptions'])
    // P9.71aa: sheets drop below the app's own title bar.
    expect(record.sheets).toEqual([40])
    expect(logged).toEqual([
      'INFO display: internal 1512x982 @2x 120Hz P3 30-bit, work area 1512x875',
      'INFO display: external 3008x1692 @2x 60Hz P3 30-bit, work area 3008x1597'
    ])
    // The minimum follows the display from here on: the screen's three events and the window's own move.
    expect(electron.screenState.listeners).toEqual([...LISTENED])
    expect(record.events).toContain('moved')
  })

  it('on a Mac whose panel is at Larger Text opens the whole window on screen, with the smaller minimum', () => {
    electron.screenState.displays = [MBP14_LARGER_TEXT]
    const { options } = openWindow('darwin', false)
    expect(options).toMatchObject({ width: 1024, height: 558, minWidth: 1024, minHeight: 558, x: 0, y: MENU_BAR, titleBarStyle: 'hiddenInset' })
    expect(options.webPreferences?.devTools).toBe(true)
  })

  it('on a Mac with the MacBook’s own panel at Default opens at the default size, centred', () => {
    electron.screenState.displays = [MBP14]
    const { options } = openWindow('darwin')
    expect(options).toMatchObject({ width: 1360, height: 860, minWidth: 1024, minHeight: 680, x: 76, y: MENU_BAR + 8 })
  })
})
