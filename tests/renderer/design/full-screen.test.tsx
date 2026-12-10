// @vitest-environment jsdom
/**
 * P9.67c: the page marks a Mac's full screen on <html> (data-fullscreen="true") while the main
 * process says the window is in it, so the styles can give back the room the title bar leaves for
 * the traffic lights. Off a Mac it listens for nothing, so the attribute can never appear there
 * (OD-132 (5)).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AeternaBridge } from '@shared/ipc/bridge'
import { markFullScreen, type FullScreenSubscribe } from '@renderer/theme/full-screen'

type Listener = (payload: { on: boolean }) => void

/** A page's <html> with its platform on it, as main.tsx leaves it, and a stand-in for lib/api's onEvent. */
function page(platform: string | null) {
  const root = document.createElement('html')
  if (platform !== null) root.dataset.platform = platform
  const listeners: Listener[] = []
  const stop = vi.fn()
  const subscribe = vi.fn<FullScreenSubscribe>((_event, listener) => {
    listeners.push(listener)
    return stop
  })
  /** The main process saying the window is, or is no longer, in full screen. */
  const say = (on: boolean): void => {
    for (const listener of listeners) listener({ on })
  }
  return { root, subscribe, stop, say }
}

describe('marking a Mac’s full screen on the page (markFullScreen)', () => {
  it('on a Mac sets data-fullscreen="true" when the window enters full screen and takes it off when it leaves', () => {
    const { root, subscribe, say } = page('darwin')
    markFullScreen(root, subscribe)
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(subscribe.mock.calls[0][0]).toBe('window.fullScreenChanged')
    expect(root.hasAttribute('data-fullscreen')).toBe(false)
    say(true)
    expect(root.getAttribute('data-fullscreen')).toBe('true')
    say(false)
    expect(root.hasAttribute('data-fullscreen')).toBe(false)
    say(true)
    say(true)
    expect(root.getAttribute('data-fullscreen')).toBe('true')
    say(false)
    say(false)
    expect(root.hasAttribute('data-fullscreen')).toBe(false)
    // Nothing else on <html> is touched.
    expect(root.getAttributeNames()).toEqual(['data-platform'])
  })

  it('on a Mac a page loaded afresh in full screen is marked again when the main process sends the state', () => {
    const first = page('darwin')
    markFullScreen(first.root, first.subscribe)
    first.say(true)
    expect(first.root.getAttribute('data-fullscreen')).toBe('true')
    // The page is loaded again (a crash, or a reload when run from source): a new <html> with no mark, and a new call.
    const reloaded = page('darwin')
    markFullScreen(reloaded.root, reloaded.subscribe)
    expect(reloaded.root.hasAttribute('data-fullscreen')).toBe(false)
    reloaded.say(true)
    expect(reloaded.root.getAttribute('data-fullscreen')).toBe('true')
  })

  it('on a Mac gives back what stops the listening', () => {
    const { root, subscribe, stop } = page('darwin')
    const off = markFullScreen(root, subscribe)
    expect(stop).not.toHaveBeenCalled()
    off()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it.each(['win32', 'linux', '', 'Darwin', null])('with data-platform %j listens for nothing, so the mark can’t appear', (platform) => {
    const { root, subscribe, say } = page(platform)
    const before = root.getAttributeNames()
    const off = markFullScreen(root, subscribe)
    expect(subscribe).not.toHaveBeenCalled()
    say(true)
    expect(root.hasAttribute('data-fullscreen')).toBe(false)
    expect(root.getAttributeNames()).toEqual(before)
    expect(off()).toBeUndefined()
  })
})

describe('as main.tsx calls it: this page’s <html> and the bridge', () => {
  const html = document.documentElement
  afterEach(() => {
    delete window.aeterna
    delete html.dataset.platform
    delete html.dataset.fullscreen
  })

  /** A bridge that keeps what the page listens for. */
  function bridge() {
    const listening = new Map<string, Listener[]>()
    const fake = {
      invoke: () => Promise.reject(new Error('not used here')),
      on: (event: string, listener: Listener) => {
        listening.set(event, [...(listening.get(event) ?? []), listener])
        return () => undefined
      },
      info: { platform: 'darwin', versions: { app: '0', electron: '0' } }
    } as unknown as AeternaBridge
    return { fake, listening }
  }

  it('on a Mac listens on the bridge for window.fullScreenChanged and marks <html>', () => {
    const { fake, listening } = bridge()
    window.aeterna = fake
    html.dataset.platform = 'darwin'
    markFullScreen()
    expect([...listening.keys()]).toEqual(['window.fullScreenChanged'])
    for (const listener of listening.get('window.fullScreenChanged') ?? []) listener({ on: true })
    expect(html.dataset.fullscreen).toBe('true')
    for (const listener of listening.get('window.fullScreenChanged') ?? []) listener({ on: false })
    expect(html.dataset.fullscreen).toBeUndefined()
  })

  it('is called by main.tsx on the line after the page’s platform is set, which it reads', () => {
    const source = Object.values(import.meta.glob<string>('/src/renderer/src/main.tsx', { query: '?raw', import: 'default', eager: true }))[0]
    const lines = source.split('\n')
    const platformLine = lines.indexOf('document.documentElement.dataset.platform = appInfo().platform')
    expect(platformLine).toBeGreaterThan(-1)
    expect(lines[platformLine + 1]).toBe('markFullScreen()')
    expect(lines.filter((line) => line.includes('markFullScreen'))).toEqual(["import { markFullScreen } from './theme/full-screen'", 'markFullScreen()'])
  })

  it.each(['win32', 'linux'])('on %s asks the bridge for nothing', (platform) => {
    const { fake, listening } = bridge()
    window.aeterna = fake
    html.dataset.platform = platform
    markFullScreen()
    expect(listening.size).toBe(0)
    expect(html.hasAttribute('data-fullscreen')).toBe(false)
  })
})
