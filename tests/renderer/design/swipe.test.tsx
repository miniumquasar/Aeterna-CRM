// @vitest-environment jsdom
/**
 * P9.71m: a two-finger swipe goes back and forward on a Mac, as ⌘[ and ⌘] do, when the Mac's own
 * 'Swipe between pages' setting is on (sent as 'window.macInput' each time the page loads, P9.71l).
 * The store listens from the moment its module loads, because the preload keeps no buffer and the
 * event arrives before anyone signs in and the shell mounts. Off a Mac the module subscribes to
 * nothing and the hook adds no wheel listener, so Windows scrolling is unchanged.
 *
 * P9.71v: the fingers moving right go back whichever way the Mac scrolls; with Natural scrolling
 * off (sent as naturalScrolling: false, P9.71u) the wheel's sideways sign is read the other way round.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { AeternaBridge } from '@shared/ipc/bridge'
import type * as DialogModule from '@renderer/lib/design/dialog'

type Listener = (payload: unknown) => void

/** Whether a dialog is open, as the shell's dialogOpen() answers it in these tests. */
const dialog = vi.hoisted(() => ({ open: false }))

/** A stand-in bridge on the given platform, recording what is subscribed to. */
function bridge(platform: 'darwin' | 'win32' | 'linux') {
  const listeners = new Map<string, Listener[]>()
  const on = vi.fn((event: string, listener: Listener) => {
    listeners.set(event, [...(listeners.get(event) ?? []), listener])
    return () => listeners.set(event, (listeners.get(event) ?? []).filter((l) => l !== listener))
  })
  const fake = {
    invoke: vi.fn(async () => ({ ok: false, error: { code: 'NOT_FOUND', message: 'not in this test' } })),
    on,
    info: { platform, versions: { app: '0.0.0-test', electron: '0' } }
  } as unknown as AeternaBridge
  const send = (event: string, payload: unknown): void => {
    for (const l of listeners.get(event) ?? []) l(payload)
  }
  return { fake, on, send }
}

/** Loads the hook's modules afresh with `platform`'s bridge in place, as the app does at start-up. */
async function load(platform: 'darwin' | 'win32' | 'linux') {
  vi.resetModules()
  vi.doMock('@renderer/lib/design/dialog', async (real) => ({
    ...(await real<typeof DialogModule>()),
    dialogOpen: () => dialog.open
  }))
  const b = bridge(platform)
  ;(window as unknown as { aeterna?: AeternaBridge }).aeterna = b.fake
  document.documentElement.dataset.platform = platform
  const swipe = await import('@renderer/components/layout/useSwipeNavigation')
  const shell = await import('@renderer/components/layout/useAppShell')
  const { useRouter } = await import('@renderer/stores/router')
  return { ...b, swipe, shell, useRouter }
}

let clock = 10_000
/** One wheel event on `target`, `gapMs` after the last. */
function wheel(target: EventTarget, deltaX: number, deltaY = 0, gapMs = 16, extra: WheelEventInit = {}): void {
  clock += gapMs
  const e = new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, ...extra })
  Object.defineProperty(e, 'timeStamp', { value: clock })
  target.dispatchEvent(e)
}

/** A gesture: `steps` sideways wheel events of `each` px, then a pause that ends it. */
function swipe(target: EventTarget, each: number, steps = 5): void {
  for (let i = 0; i < steps; i++) wheel(target, each, 0, i === 0 ? 1000 : 16)
}

const actor = { id: 7, username: 'pat', name: 'Pat Partner', role: 'partner' as const }

afterEach(() => {
  cleanup()
  delete (window as unknown as { aeterna?: AeternaBridge }).aeterna
  delete document.documentElement.dataset.platform
  document.body.replaceChildren()
  dialog.open = false
  window.location.hash = ''
  vi.restoreAllMocks()
})

describe('two-finger swipe on a Mac (P9.71m)', () => {
  it('listens from start-up, so the setting sent before the shell mounts turns swipes on; a swipe goes back and forward once each', async () => {
    const m = await load('darwin')
    // The module subscribed as it loaded, before any shell mounted.
    expect(m.on.mock.calls.map((c) => c[0])).toContain('window.macInput')
    // The page finished loading: the main process says swipes navigate, long before sign-in.
    m.send('window.macInput', { swipeNavigates: true })
    expect(m.swipe.macInput.swipeNavigates()).toBe(true)

    renderHook(() => m.shell.useAppShell(actor))
    act(() => {
      m.useRouter.getState().reset({ id: 'home', params: {} })
      m.useRouter.getState().navigate('clients')
      m.useRouter.getState().navigate('settings')
    })
    // Fingers to the right (deltaX below zero): back, once for the whole gesture.
    act(() => swipe(document.body, -40, 8))
    expect(m.useRouter.getState().location.id).toBe('clients')
    // A second gesture goes back again.
    act(() => swipe(document.body, -40, 8))
    expect(m.useRouter.getState().location.id).toBe('home')
    // Fingers to the left: forward.
    act(() => swipe(document.body, 40))
    expect(m.useRouter.getState().location.id).toBe('clients')
  })

  it('does nothing for a short or mostly up-and-down gesture, a pinch, in a text box, in a sideways scroller or under a dialog', async () => {
    const m = await load('darwin')
    m.send('window.macInput', { swipeNavigates: true })
    renderHook(() => m.shell.useAppShell(actor))
    act(() => {
      m.useRouter.getState().reset({ id: 'home', params: {} })
      m.useRouter.getState().navigate('clients')
    })
    const at = (): string => m.useRouter.getState().location.id

    // 100 px in all: under the 120 px a swipe needs.
    act(() => swipe(document.body, -20, 5))
    expect(at()).toBe('clients')
    // Mostly up and down: |deltaX| not more than 3·|deltaY|.
    act(() => {
      for (let i = 0; i < 8; i++) wheel(document.body, -40, 20, i === 0 ? 1000 : 16)
    })
    expect(at()).toBe('clients')
    // A pinch arrives as wheel events with ctrlKey.
    act(() => {
      for (let i = 0; i < 8; i++) wheel(document.body, -40, 0, i === 0 ? 1000 : 16, { ctrlKey: true })
    })
    expect(at()).toBe('clients')
    // In a text box.
    const input = document.createElement('input')
    document.body.appendChild(input)
    act(() => swipe(input, -40, 8))
    expect(at()).toBe('clients')
    // Inside something that scrolls sideways (a wide table).
    const scroller = document.createElement('div')
    scroller.style.overflowX = 'auto'
    Object.defineProperty(scroller, 'scrollWidth', { value: 900 })
    Object.defineProperty(scroller, 'clientWidth', { value: 300 })
    const cell = document.createElement('span')
    scroller.appendChild(cell)
    document.body.appendChild(scroller)
    act(() => swipe(cell, -40, 8))
    expect(at()).toBe('clients')
    // Under an open dialog.
    dialog.open = true
    act(() => swipe(document.body, -40, 8))
    expect(at()).toBe('clients')
    dialog.open = false
    // And with none of those, the same gesture goes back.
    act(() => swipe(document.body, -40, 8))
    expect(at()).toBe('home')
  })

  it('with Natural scrolling off reads the sign the other way round, so the fingers moving right still go back (P9.71v)', async () => {
    const m = await load('darwin')
    m.send('window.macInput', { swipeNavigates: true, naturalScrolling: false })
    expect(m.swipe.macInput.naturalScrolling()).toBe(false)
    renderHook(() => m.shell.useAppShell(actor))
    act(() => {
      m.useRouter.getState().reset({ id: 'home', params: {} })
      m.useRouter.getState().navigate('clients')
      m.useRouter.getState().navigate('settings')
    })
    const at = (): string => m.useRouter.getState().location.id
    // Fingers to the right, which with Natural scrolling off arrive as deltaX above zero: back.
    act(() => swipe(document.body, 40, 8))
    expect(at()).toBe('clients')
    // Fingers to the left (deltaX below zero): forward.
    act(() => swipe(document.body, -40, 8))
    expect(at()).toBe('settings')
    // Natural scrolling turned back on, learnt at the next load: deltaX below zero goes back again.
    act(() => m.send('window.macInput', { swipeNavigates: true }))
    expect(m.swipe.macInput.naturalScrolling()).toBe(true)
    act(() => swipe(document.body, -40, 8))
    expect(at()).toBe('clients')
  })

  it("does nothing with the Mac's 'Swipe between pages' off, and stops when it is turned off", async () => {
    const m = await load('darwin')
    const add = vi.spyOn(window, 'addEventListener')
    renderHook(() => m.shell.useAppShell(actor))
    act(() => {
      m.useRouter.getState().reset({ id: 'home', params: {} })
      m.useRouter.getState().navigate('clients')
    })
    // Nothing sent yet: swipes are off and no wheel listener is added.
    expect(add.mock.calls.filter((c) => c[0] === 'wheel')).toHaveLength(0)
    act(() => swipe(document.body, -40, 8))
    expect(m.useRouter.getState().location.id).toBe('clients')
    // Turned on, then off again at the next page load.
    act(() => m.send('window.macInput', { swipeNavigates: true }))
    expect(add.mock.calls.filter((c) => c[0] === 'wheel')).toHaveLength(1)
    act(() => m.send('window.macInput', { swipeNavigates: false }))
    act(() => swipe(document.body, -40, 8))
    expect(m.useRouter.getState().location.id).toBe('clients')
  })

  it.each(['win32', 'linux'] as const)('on %s the module subscribes to nothing and the hook adds no wheel listener (Windows unchanged)', async (platform) => {
    const m = await load(platform)
    expect(m.on.mock.calls.map((c) => c[0])).not.toContain('window.macInput')
    const add = vi.spyOn(window, 'addEventListener')
    renderHook(() => m.shell.useAppShell(actor))
    // Even if such an event arrived, nothing listens for it.
    m.send('window.macInput', { swipeNavigates: true, naturalScrolling: false })
    expect(m.swipe.macInput.swipeNavigates()).toBe(false)
    expect(m.swipe.macInput.naturalScrolling()).toBe(true)
    expect(add.mock.calls.filter((c) => c[0] === 'wheel')).toHaveLength(0)
    act(() => {
      m.useRouter.getState().reset({ id: 'home', params: {} })
      m.useRouter.getState().navigate('clients')
    })
    act(() => swipe(document.body, -40, 8))
    expect(m.useRouter.getState().location.id).toBe('clients')
  })
})
