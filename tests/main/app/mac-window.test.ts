/**
 * P9.71a: the main window's Mac settings (OD-142, M-141, M-142, M-056 and M-096): rubber-band
 * scrolling and the code cache in its webPreferences, pinch to zoom set at each page load, and
 * sheets dropped below the app's own title bar. The window is a stand-in that records each call;
 * off a Mac nothing is given and nothing is called, so Windows opens exactly as before.
 */
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { applyMacWindow, MAX_PINCH_ZOOM, macWebPreferences, type MacWindow } from '@main/app/mac-window'

/** A main window that records every call made on it and on its page. */
function fakeWindow(o: { zoomFails?: boolean } = {}): MacWindow & { calls: string[]; page: EventEmitter } {
  const calls: string[] = []
  const page = new EventEmitter()
  return {
    calls,
    page,
    setSheetOffset: (offset: number) => void calls.push(`setSheetOffset ${offset}`),
    webContents: {
      on: (event: 'did-finish-load', listener: () => void) => {
        calls.push(`on ${event}`)
        return page.on(event, listener)
      },
      setVisualZoomLevelLimits: (min: number, max: number) => {
        calls.push(`setVisualZoomLevelLimits ${min} ${max}`)
        return o.zoomFails ? Promise.reject(new Error('no page')) : Promise.resolve()
      }
    }
  }
}

describe('the Mac window’s webPreferences (macWebPreferences)', () => {
  it('on a Mac adds rubber-band scrolling and keeps compiled code from the first run', () => {
    expect(macWebPreferences('darwin')).toStrictEqual({ scrollBounce: true, v8CacheOptions: 'bypassHeatCheck' })
  })

  it.each(['win32', 'linux', ''])('on “%s” adds nothing', (platform) => {
    expect(macWebPreferences(platform)).toStrictEqual({})
  })
})

describe('the Mac window’s sheets and pinch zoom (applyMacWindow)', () => {
  it('on a Mac drops sheets by the offset it is given, and sets pinch zoom at each page load', async () => {
    const win = fakeWindow()
    applyMacWindow(win, 'darwin', 40)
    expect(win.calls).toEqual(['setSheetOffset 40', 'on did-finish-load'])
    expect(MAX_PINCH_ZOOM).toBe(3)
    // The first load, then a reload (or the page loaded again after a crash), which sets the limits back.
    win.page.emit('did-finish-load')
    win.page.emit('did-finish-load')
    await Promise.resolve()
    expect(win.calls.slice(2)).toEqual(['setVisualZoomLevelLimits 1 3', 'setVisualZoomLevelLimits 1 3'])
    expect(win.page.listenerCount('did-finish-load')).toBe(1)
  })

  it('on a Mac logs a pinch limit that can’t be set, and carries on', async () => {
    const win = fakeWindow({ zoomFails: true })
    const log = createMemoryLogger()
    applyMacWindow(win, 'darwin', 40, log)
    expect(() => win.page.emit('did-finish-load')).not.toThrow()
    await new Promise((done) => setTimeout(done, 0))
    expect(log.lines).toHaveLength(1)
    expect(log.lines[0]).toMatch(/ WARN Pinch to zoom couldn’t be turned on for the page\. Error: no page/)
  })

  it.each(['win32', 'linux'] as const)('on %s makes no call on the window or its page', (platform) => {
    const win = fakeWindow()
    applyMacWindow(win, platform, 40)
    win.page.emit('did-finish-load')
    expect(win.calls).toEqual([])
    expect(win.page.eventNames()).toEqual([])
  })

  it('never imports ./window, so window.ts can import it without an import cycle', () => {
    const source = readFileSync(resolve('src/main/app/mac-window.ts'), 'utf8')
    expect(source).not.toMatch(/from '\.\/window'|import\('\.\/window'\)/)
  })
})
