/**
 * P9.67g: the unlock window (src/main/backup/unlock-window.ts) and the in-use window
 * (src/main/startup/in-use-window.ts) on a Mac open on the display under the pointer, cut to its
 * work area where it is smaller (macWindowAt, src/main/app/displays.ts); on Windows and Linux they
 * are asked for exactly as before P9.67g, and Electron's `screen` is never read.
 *
 * Each window is opened with Electron mocked; what is held is the options it was asked for.
 */
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dataPathsFor } from '@main/app/paths'
import { createMemoryLogger } from '@main/app/logger'

/** A display as macWindowAt reads it: only its work area, in points. */
const workArea = (x: number, y: number, width: number, height: number) => ({ workArea: { x, y, width, height } })
/** The 14-inch MacBook Pro panel at Larger Text: a work area of about 1024 × 558 points, under the menu bar. */
const LARGER_TEXT = workArea(0, 37, 1024, 558)
/** A 27-inch 5K display at its default, to the right of the 14-inch panel. */
const STUDIO = workArea(1512, 25, 2560, 1345)

function fakeElectron(display: { workArea: { x: number; y: number; width: number; height: number } }) {
  const made: Record<string, unknown>[] = []
  const screenCalls: string[] = []
  const BrowserWindow = class {
    webContents = { on: () => undefined }
    constructor(options: Record<string, unknown>) {
      made.push(options)
    }
    on(): void {}
    once(): void {}
    show(): void {}
    destroy(): void {}
    isDestroyed(): boolean {
      return false
    }
    loadURL(): Promise<void> {
      return Promise.resolve()
    }
  }
  const electron = {
    app: { isPackaged: true },
    ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
    net: { fetch: vi.fn() },
    protocol: { isProtocolHandled: () => true, handle: vi.fn(), unhandle: vi.fn() },
    screen: {
      getCursorScreenPoint: () => (screenCalls.push('getCursorScreenPoint'), { x: 2000, y: 400 }),
      getDisplayNearestPoint: () => (screenCalls.push('getDisplayNearestPoint'), display)
    },
    BrowserWindow,
    dialog: {},
    shell: {}
  }
  return { electron, made, screenCalls }
}

/** Sets process.platform to `platform` until the returned function is called. */
function pretendPlatform(platform: NodeJS.Platform): () => void {
  const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
  Object.defineProperty(process, 'platform', { ...real, value: platform })
  return () => Object.defineProperty(process, 'platform', real)
}

const files = { preloadPath: '/app/out/preload/index.js', rendererFile: resolve('/app/out/renderer/index.html'), devServerUrl: null }

/** Opens the unlock window on `platform` and gives the options it was asked for and the uses of `screen`. */
async function openUnlock(platform: NodeJS.Platform, display = LARGER_TEXT) {
  const fake = fakeElectron(display)
  vi.resetModules()
  vi.doMock('electron', () => ({ ...fake.electron, default: fake.electron }))
  const restore = pretendPlatform(platform)
  try {
    const { openUnlockWindow } = await import('@main/backup/unlock-window')
    void openUnlockWindow({
      paths: dataPathsFor(resolve('/data')),
      log: createMemoryLogger(),
      now: new Date(),
      problem: 'missing_key',
      message: 'The key file is missing.',
      window: files
    })
    await vi.waitFor(() => expect(fake.made).toHaveLength(1))
  } finally {
    restore()
  }
  return { options: fake.made[0], screenCalls: fake.screenCalls }
}

/** Opens the in-use window on `platform` and gives the options it was asked for and the uses of `screen`. */
async function openInUse(platform: NodeJS.Platform, display = LARGER_TEXT) {
  const fake = fakeElectron(display)
  vi.resetModules()
  vi.doMock('electron', () => ({ ...fake.electron, default: fake.electron }))
  const restore = pretendPlatform(platform)
  try {
    const { electronInUsePage } = await import('@main/startup/in-use-window')
    const open = electronInUsePage(files, createMemoryLogger())
    const view = { state: 'fresh' as const, pc: 'PC-2', user: 'someone', since: '2026-12-11T09:00:00.000Z', heartbeat: null, checked: '2026-12-11T09:01:00.000Z' }
    await open(view, { choose: () => undefined, closed: () => undefined, failed: () => undefined })
  } finally {
    restore()
  }
  return { options: fake.made[0], screenCalls: fake.screenCalls }
}

/** The four size options a window was asked for, and its place if any. */
const sizeOf = (o: Record<string, unknown>) => ({ width: o.width, height: o.height, minWidth: o.minWidth, minHeight: o.minHeight, x: o.x, y: o.y })

afterEach(() => {
  vi.doUnmock('electron')
  vi.resetModules()
})

describe('the unlock and in-use windows’ size and place (P9.67g)', () => {
  it.each(['win32', 'linux'] as const)('on %s are asked for exactly as before, with no place, and the screen never read', async (platform) => {
    const unlock = await openUnlock(platform)
    expect(sizeOf(unlock.options)).toStrictEqual({ width: 820, height: 760, minWidth: 640, minHeight: 620, x: undefined, y: undefined })
    expect(Object.keys(unlock.options)).not.toContain('x')
    expect(unlock.screenCalls).toEqual([])
    const inUse = await openInUse(platform)
    expect(sizeOf(inUse.options)).toStrictEqual({ width: 720, height: 600, minWidth: 560, minHeight: 520, x: undefined, y: undefined })
    expect(Object.keys(inUse.options)).not.toContain('y')
    expect(inUse.screenCalls).toEqual([])
  })

  it('on a Mac at Larger Text, cut to the work area of the display under the pointer and whole on screen', async () => {
    const unlock = await openUnlock('darwin')
    // 620 points of minimum would not fit 558: both the height and the minimum height are the work area's.
    expect(sizeOf(unlock.options)).toStrictEqual({ width: 820, height: 558, minWidth: 640, minHeight: 558, x: 102, y: 37 })
    expect(unlock.screenCalls).toEqual(['getCursorScreenPoint', 'getDisplayNearestPoint'])
    const inUse = await openInUse('darwin')
    expect(sizeOf(inUse.options)).toStrictEqual({ width: 720, height: 558, minWidth: 560, minHeight: 520, x: 152, y: 37 })
    expect(inUse.screenCalls).toEqual(['getCursorScreenPoint', 'getDisplayNearestPoint'])
  })

  it('on a Mac with room, at the size asked for, centred on the display under the pointer', async () => {
    const unlock = await openUnlock('darwin', STUDIO)
    expect(sizeOf(unlock.options)).toStrictEqual({ width: 820, height: 760, minWidth: 640, minHeight: 620, x: 1512 + 870, y: 25 + 293 })
    const inUse = await openInUse('darwin', STUDIO)
    expect(sizeOf(inUse.options)).toStrictEqual({ width: 720, height: 600, minWidth: 560, minHeight: 520, x: 1512 + 920, y: 25 + 373 })
  })

  it('keeps every other option of both windows on a Mac as on Windows', async () => {
    const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([key]) => !['width', 'height', 'minWidth', 'minHeight', 'x', 'y'].includes(key)))
    expect(strip((await openUnlock('darwin')).options)).toStrictEqual(strip((await openUnlock('win32')).options))
    expect(strip((await openInUse('darwin')).options)).toStrictEqual(strip((await openInUse('win32')).options))
  })
})
