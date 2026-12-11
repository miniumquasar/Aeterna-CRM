/**
 * P9.71a: the main window's Mac settings (OD-142, M-141, M-142, M-056 and M-096): rubber-band
 * scrolling and the code cache in its webPreferences, pinch to zoom set at each page load, and
 * sheets dropped below the app's own title bar. The window is a stand-in that records each call;
 * off a Mac nothing is given and nothing is called, so Windows opens exactly as before.
 *
 * P9.71l (OD-142, M-145): at each page load on a Mac the page is sent 'window.macInput' with
 * whether "Swipe between pages" is on, when the caller gives where it comes from (window.ts gives
 * the system's, P9.71la); a stand-in gives the setting and records each send. Off a Mac it is never
 * sent.
 */
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { applyMacWindow, MAX_PINCH_ZOOM, macWebPreferences, sendMacInput, systemMacInput, type MacInputSource, type MacWindow } from '@main/app/mac-window'
import { tapEvents } from '@main/events'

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

/** The trackpad setting, as the test sets it, and every payload sent to the page. */
function fakeInput(o: { swipe?: boolean | (() => boolean); sendFails?: boolean } = {}): MacInputSource & { sent: unknown[]; reads: number } {
  const input = {
    sent: [] as unknown[],
    reads: 0,
    swipeNavigates: () => {
      input.reads += 1
      return typeof o.swipe === 'function' ? o.swipe() : (o.swipe ?? true)
    },
    send: (payload: { swipeNavigates: boolean }) => {
      if (o.sendFails) throw new Error('no page')
      input.sent.push(payload)
    }
  }
  return input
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

describe('telling the page whether swipes go back and forward (P9.71l)', () => {
  it('on a Mac sends the setting at each page load, read afresh each time, from the one listener', () => {
    const win = fakeWindow()
    let on = true
    const input = fakeInput({ swipe: () => on })
    applyMacWindow(win, 'darwin', 40, undefined, input)
    expect(input.sent).toEqual([])
    win.page.emit('did-finish-load')
    on = false
    win.page.emit('did-finish-load')
    expect(input.reads).toBe(2)
    expect(input.sent).toEqual([{ swipeNavigates: true }, { swipeNavigates: false }])
    expect(win.page.listenerCount('did-finish-load')).toBe(1)
  })

  it('sends swipes as off, and logs it, when the setting can’t be read', () => {
    const log = createMemoryLogger()
    const input = fakeInput({
      swipe: () => {
        throw new Error('no preferences')
      }
    })
    sendMacInput(input, log)
    expect(input.sent).toEqual([{ swipeNavigates: false }])
    expect(log.lines).toHaveLength(1)
    expect(log.lines[0]).toMatch(/ WARN Whether a two-finger swipe goes back and forward couldn’t be read, so the page keeps swipes off\. Error: no preferences/)
  })

  it('logs a send that fails, and never throws out of the page’s load', () => {
    const win = fakeWindow()
    const log = createMemoryLogger()
    applyMacWindow(win, 'darwin', 40, log, fakeInput({ sendFails: true }))
    expect(() => win.page.emit('did-finish-load')).not.toThrow()
    expect(log.lines.some((l) => / WARN The page couldn’t be told whether a two-finger swipe goes back and forward\. Error: no page/.test(l))).toBe(true)
  })

  it('on a Mac sends nothing when no source is given, so a window opened without one is as before', () => {
    const win = fakeWindow()
    const seen: string[] = []
    const stop = tapEvents((event) => void seen.push(event))
    try {
      applyMacWindow(win, 'darwin', 40)
      win.page.emit('did-finish-load')
    } finally {
      stop()
    }
    expect(seen).toEqual([])
    expect(win.page.listenerCount('did-finish-load')).toBe(1)
  })

  it('the system’s source sends it to the page as the declared event', () => {
    const seen: Array<[string, unknown]> = []
    const stop = tapEvents((event, payload) => void seen.push([event, payload]))
    try {
      systemMacInput.send({ swipeNavigates: true })
    } finally {
      stop()
    }
    expect(seen).toEqual([['window.macInput', { swipeNavigates: true }]])
  })

  it.each(['win32', 'linux'] as const)('on %s never reads the setting nor sends it', (platform) => {
    const win = fakeWindow()
    const input = fakeInput()
    applyMacWindow(win, platform, 40, undefined, input)
    win.page.emit('did-finish-load')
    expect(input.reads).toBe(0)
    expect(input.sent).toEqual([])
  })
})
