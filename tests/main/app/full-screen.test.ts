/**
 * P9.67b: the page learns when a Mac's window enters or leaves full screen, and learns it again
 * after any reload (crash recovery loads the page afresh, and so does a reload when run from
 * source), so the title bar can give back the room it leaves for the traffic lights. Off a Mac
 * nothing is listened to, so 'window.fullScreenChanged' is never sent there (OD-132 (5)).
 *
 * followFullScreen is driven here with stand-ins for the window and its page (two EventEmitters),
 * and createMainWindow with Electron mocked, on each platform.
 *
 * P9.71la (OD-142, M-145): on a Mac the window createMainWindow opens also tells its page, at
 * each load, whether "Swipe between pages" is on ('window.macInput'), read afresh from the
 * mocked systemPreferences each time; off a Mac it is never read nor sent.
 */
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { createMainWindow, followFullScreen, type MainWindowOptions } from '@main/app/window'
import { tapEvents } from '@main/events'
import { EVENTS } from '@shared/ipc/events'

const WINDOW_EVENTS = ['enter-full-screen', 'leave-full-screen'] as const
const PAGE_EVENT = 'did-finish-load'

/** A window as followFullScreen sees it: its events, its page's events, and whether it fills the screen. */
class FakeWindow extends EventEmitter {
  readonly webContents = new EventEmitter()
  fullScreen = false
  isFullScreen(): boolean {
    return this.fullScreen
  }
  /** What macOS does when the green button is pressed, or the full-screen space is left. */
  setFullScreen(on: boolean): void {
    this.fullScreen = on
    this.emit(on ? 'enter-full-screen' : 'leave-full-screen')
  }
  /** The page finishing a load: the first one, a reload, or the page loaded again after a crash. */
  pageLoaded(): void {
    this.webContents.emit(PAGE_EVENT)
  }
  listeners_(): number {
    return WINDOW_EVENTS.reduce((n, event) => n + this.listenerCount(event), 0) + this.webContents.listenerCount(PAGE_EVENT)
  }
}

describe('telling the page about a Mac’s full screen (followFullScreen)', () => {
  it('on a Mac sends true on entering full screen and false on leaving it', () => {
    const win = new FakeWindow()
    const sent: boolean[] = []
    followFullScreen(win, 'darwin', (on) => sent.push(on))
    expect(sent).toEqual([])
    win.setFullScreen(true)
    expect(sent).toEqual([true])
    win.setFullScreen(false)
    expect(sent).toEqual([true, false])
    win.setFullScreen(true)
    expect(sent).toEqual([true, false, true])
  })

  it('on a Mac sends the state again each time the page finishes loading, so a reload in full screen learns it', () => {
    const win = new FakeWindow()
    const sent: boolean[] = []
    followFullScreen(win, 'darwin', (on) => sent.push(on))
    // The first load, in a window of the ordinary kind.
    win.pageLoaded()
    expect(sent).toEqual([false])
    win.setFullScreen(true)
    // The page stops and is loaded again (render-process-gone → loadPage): the new page starts with no mark.
    win.pageLoaded()
    win.pageLoaded()
    expect(sent).toEqual([false, true, true, true])
    win.setFullScreen(false)
    win.pageLoaded()
    expect(sent).toEqual([false, true, true, true, false, false])
  })

  it('on a Mac listens once to each of the two window events and to the page’s load', () => {
    const win = new FakeWindow()
    followFullScreen(win, 'darwin', () => undefined)
    expect(WINDOW_EVENTS.map((event) => win.listenerCount(event))).toEqual([1, 1])
    expect(win.webContents.listenerCount(PAGE_EVENT)).toBe(1)
    expect(win.eventNames().sort()).toEqual([...WINDOW_EVENTS])
    expect(win.webContents.eventNames()).toEqual([PAGE_EVENT])
  })

  it.each(['win32', 'linux', 'freebsd', ''])('on “%s” adds no listener and never sends', (platform) => {
    const win = new FakeWindow()
    const send = vi.fn()
    followFullScreen(win, platform, send)
    expect(win.eventNames()).toEqual([])
    expect(win.webContents.eventNames()).toEqual([])
    // Even if such a window were told it had gone full screen, nobody is listening.
    win.setFullScreen(true)
    win.pageLoaded()
    win.setFullScreen(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('sends the declared event to the page when no sender is given', () => {
    expect(EVENTS.filter((name) => name === 'window.fullScreenChanged')).toHaveLength(1)
    const seen: [string, unknown][] = []
    const stop = tapEvents((event, payload) => seen.push([event, payload]))
    try {
      const win = new FakeWindow()
      followFullScreen(win, 'darwin')
      win.setFullScreen(true)
      win.pageLoaded()
      win.setFullScreen(false)
      expect(seen).toEqual([
        ['window.fullScreenChanged', { on: true }],
        ['window.fullScreenChanged', { on: true }],
        ['window.fullScreenChanged', { on: false }]
      ])
    } finally {
      stop()
    }
  })

  it('goes by the machine’s own platform when none is given', () => {
    const send = vi.fn()
    const windows = onPlatform('win32', () => {
      const win = new FakeWindow()
      followFullScreen(win, undefined, send)
      return win
    })
    expect(windows.listeners_()).toBe(0)
    const mac = onPlatform('darwin', () => {
      const win = new FakeWindow()
      followFullScreen(win, undefined, send)
      return win
    })
    expect(mac.listeners_()).toBe(3)
  })
})

// ── The window the app opens, with Electron mocked ─────────────────────────────────────────────

const electron = vi.hoisted(() => ({
  made: [] as unknown[],
  /** System Settings → Trackpad → "Swipe between pages", as the test sets it (P9.71la). */
  swipe: true,
  /** How many times the main process read it. */
  swipeReads: 0
}))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  class WebContents extends Emitter {
    readonly id = 7
    /** The pinch-zoom limits set on the page (P9.71aa), one pair per page load. */
    readonly zoomLimits: number[][] = []
    setVisualZoomLevelLimits(min: number, max: number): Promise<void> {
      this.zoomLimits.push([min, max])
      return Promise.resolve()
    }
    setWindowOpenHandler(): void {}
    isDestroyed(): boolean {
      return false
    }
  }
  class BrowserWindow extends Emitter {
    readonly webContents = new WebContents()
    fullScreen = false
    constructor() {
      super()
      electron.made.push(this)
    }
    loadURL(): Promise<void> {
      return Promise.resolve()
    }
    isDestroyed(): boolean {
      return false
    }
    isFullScreen(): boolean {
      return this.fullScreen
    }
    getBounds(): unknown {
      return { x: 0, y: 0, width: 1360, height: 860 }
    }
    getMinimumSize(): number[] {
      return [1024, 680]
    }
    setMinimumSize(): void {}
    setSheetOffset(): void {}
  }
  const panel = { internal: true, size: { width: 1512, height: 982 }, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 37, width: 1512, height: 875 } }
  const shown = { ...panel, scaleFactor: 2, displayFrequency: 120, colorSpace: '{primaries:P3}', colorDepth: 30 }
  const screen = {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => shown,
    getDisplayMatching: () => shown,
    getAllDisplays: () => [shown],
    on: () => undefined,
    removeListener: () => undefined
  }
  const systemPreferences = {
    isSwipeTrackingFromScrollEventsEnabled: (): boolean => {
      electron.swipeReads += 1
      return electron.swipe
    }
  }
  return { BrowserWindow, screen, systemPreferences, dialog: {}, net: {}, shell: {}, app: {} }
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

/** The mocked window createMainWindow opened on `platform`, as the stand-in above. */
function openWindow(platform: NodeJS.Platform): FakeWindow {
  const options: MainWindowOptions = {
    preloadPath: '/app/out/preload/index.js',
    devServerUrl: null,
    rendererFile: '/app/out/renderer/index.html',
    colours: { background: '#f4efe9', symbol: '#2a2622' },
    isPackaged: true,
    log: createMemoryLogger()
  }
  onPlatform(platform, () => createMainWindow(options))
  return electron.made[electron.made.length - 1] as FakeWindow
}

describe('the main window (createMainWindow)', () => {
  const seen: [string, unknown][] = []
  let stop: (() => void) | null = null
  const watch = (): void => {
    stop = tapEvents((event, payload) => seen.push([event, payload]))
  }
  afterEach(() => {
    stop?.()
    stop = null
    seen.length = 0
    electron.made.length = 0
    electron.swipe = true
    electron.swipeReads = 0
  })

  it('on a Mac tells the page when it enters and leaves full screen, and again after the page loads', () => {
    const win = openWindow('darwin')
    watch()
    win.fullScreen = true
    win.emit('enter-full-screen')
    win.webContents.emit(PAGE_EVENT)
    win.fullScreen = false
    win.emit('leave-full-screen')
    electron.swipe = false
    win.webContents.emit(PAGE_EVENT)
    // P9.71la: each load also tells the page whether a two-finger swipe goes back and forward,
    // read afresh, so turning it off in System Settings is learnt at the next load.
    expect(seen).toEqual([
      ['window.fullScreenChanged', { on: true }],
      ['window.fullScreenChanged', { on: true }],
      ['window.macInput', { swipeNavigates: true }],
      ['window.fullScreenChanged', { on: false }],
      ['window.fullScreenChanged', { on: false }],
      ['window.macInput', { swipeNavigates: false }]
    ])
    expect(electron.swipeReads).toBe(2)
    // P9.71aa: and each load sets the page's pinch-zoom limits again.
    expect((win.webContents as unknown as { zoomLimits: number[][] }).zoomLimits).toEqual([
      [1, 3],
      [1, 3]
    ])
  })

  it.each(['win32', 'linux'] as const)('on %s listens for neither and sends nothing', (platform) => {
    const win = openWindow(platform)
    watch()
    expect(WINDOW_EVENTS.map((event) => win.listenerCount(event))).toEqual([0, 0])
    expect(win.webContents.listenerCount(PAGE_EVENT)).toBe(0)
    win.fullScreen = true
    win.emit('enter-full-screen')
    win.webContents.emit(PAGE_EVENT)
    win.emit('leave-full-screen')
    expect(seen).toEqual([])
    // P9.71aa: and the page's pinch-zoom limits are never set.
    expect((win.webContents as unknown as { zoomLimits: number[][] }).zoomLimits).toEqual([])
    // P9.71la: nor the trackpad's swipe setting read, so 'window.macInput' is never sent.
    expect(electron.swipeReads).toBe(0)
  })
})
