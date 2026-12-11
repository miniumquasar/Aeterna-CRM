// @vitest-environment jsdom
/**
 * P9.74k (M-031): presenting mode's state and its offer on a Mac, and the styles that blur other clients while it is
 * on. Off a Mac nothing changes: the attribute is never set and no display listener is added.
 */
import { act, renderHook } from '@testing-library/react'
import postcss, { type AtRule, type Rule } from 'postcss'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PRESENTING_OFFER, isPresenting, setPresenting, togglePresenting, usePresenting, watchDisplays } from '@renderer/lib/presenting'
import { useToasts } from '@renderer/stores/toast'

const root = document.documentElement

/** A display set as Chromium reports it: window.screen, an event target that says whether the desktop spans displays. */
class Displays extends EventTarget {
  constructor(public isExtended?: boolean) {
    super()
  }
  /** Plugs a display in or takes it out, as macOS does, and tells the page. */
  change(isExtended: boolean): void {
    this.isExtended = isExtended
    this.dispatchEvent(new Event('change'))
  }
}

let displays: Displays
let added: ReturnType<typeof vi.spyOn>
let removed: ReturnType<typeof vi.spyOn>

function useDisplays(next: Displays): void {
  displays = next
  added = vi.spyOn(displays, 'addEventListener')
  removed = vi.spyOn(displays, 'removeEventListener')
  Object.defineProperty(window, 'screen', { value: displays, configurable: true })
}

/** The toasts on show now. */
function toasts(): ReturnType<typeof useToasts> {
  const { result, unmount } = renderHook(() => useToasts())
  const items = result.current
  unmount()
  return items
}

beforeEach(() => useDisplays(new Displays(false)))

afterEach(() => {
  // Back to off for the next test, on a Mac so the attribute goes too.
  root.dataset.platform = 'darwin'
  setPresenting(false)
  delete root.dataset.platform
  Reflect.deleteProperty(window, 'screen')
})

describe('presenting mode off a Mac (P9.74k)', () => {
  it.each([['win32'], ['linux'], [undefined]])('never sets the attribute or turns on, and adds no display listener (%s)', (platform) => {
    if (platform) root.dataset.platform = platform
    setPresenting(true)
    togglePresenting()
    expect(root.hasAttribute('data-presenting')).toBe(false)
    expect(isPresenting()).toBe(false)
    const stop = watchDisplays()
    const { result, unmount } = renderHook(() => usePresenting())
    expect(result.current).toBe(false)
    displays.change(true)
    unmount()
    stop()
    expect(added).not.toHaveBeenCalled()
    expect(removed).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
    expect(root.hasAttribute('data-presenting')).toBe(false)
  })
})

describe('presenting mode on a Mac (P9.74k)', () => {
  beforeEach(() => {
    root.dataset.platform = 'darwin'
  })

  it('sets html[data-presenting] while it is on, for this session only', async () => {
    expect(isPresenting()).toBe(false)
    setPresenting(true)
    expect(root.getAttribute('data-presenting')).toBe('')
    expect(isPresenting()).toBe(true)
    togglePresenting()
    expect(root.hasAttribute('data-presenting')).toBe(false)
    expect(isPresenting()).toBe(false)
    togglePresenting()
    expect(root.hasAttribute('data-presenting')).toBe(true)
    // Never saved: nothing in the page's storage, and a fresh start is off.
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
    vi.resetModules()
    const fresh = await import('@renderer/lib/presenting')
    expect(fresh.isPresenting()).toBe(false)
  })

  it('offers presenting mode when a display is plugged in, and turns it on from the offer', () => {
    const stop = watchDisplays()
    expect(added).toHaveBeenCalledWith('change', expect.any(Function))
    displays.change(true)
    const [offer, ...more] = toasts()
    expect(more).toEqual([])
    expect(offer).toMatchObject({ tone: 'info', message: PRESENTING_OFFER, action: { label: 'Turn on' } })
    expect(PRESENTING_OFFER).toBe('Hide other clients while presenting')
    // It says what it does and what it doesn't.
    expect(offer.description).toMatch(/blurred on screen/)
    expect(offer.description).toMatch(/It hides them; it doesn’t protect them\./)
    act(() => offer.action?.onClick())
    expect(isPresenting()).toBe(true)
    expect(root.hasAttribute('data-presenting')).toBe(true)
    // The offer goes once it is taken up.
    expect(toasts()).toEqual([])
    stop()
  })

  it('offers it only when the desktop goes from one display to more, and not while it is on', () => {
    useDisplays(new Displays(true))
    const stop = watchDisplays()
    // Already on two displays at the start, still on two, or down to one: no offer.
    displays.change(true)
    displays.change(false)
    expect(toasts()).toEqual([])
    displays.change(true)
    expect(toasts().map((t) => t.message)).toEqual([PRESENTING_OFFER])
    // Unplugged and plugged in again: the newer offer takes the older one's place.
    displays.change(false)
    displays.change(true)
    expect(toasts().map((t) => t.message)).toEqual([PRESENTING_OFFER])
    // Turned on by hand: the offer goes, and none comes while it is on.
    setPresenting(true)
    expect(toasts()).toEqual([])
    displays.change(false)
    displays.change(true)
    expect(toasts()).toEqual([])
    stop()
  })

  it('stops watching when asked', () => {
    const stop = watchDisplays()
    stop()
    expect(removed).toHaveBeenCalledWith('change', added.mock.calls[0][1])
    displays.change(true)
    expect(toasts()).toEqual([])
  })

  it('adds no listener where the browser can’t tell whether there is a second display', () => {
    useDisplays(new Displays(undefined))
    const stop = watchDisplays()
    displays.change(true)
    stop()
    expect(added).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
  })

  it('watches while a view uses it, and follows the state', () => {
    const first = renderHook(() => usePresenting())
    const second = renderHook(() => usePresenting())
    expect(added).toHaveBeenCalledTimes(1)
    expect(first.result.current).toBe(false)
    act(() => setPresenting(true))
    expect(first.result.current).toBe(true)
    expect(second.result.current).toBe(true)
    first.unmount()
    expect(removed).not.toHaveBeenCalled()
    second.unmount()
    expect(removed).toHaveBeenCalledTimes(1)
  })
})

describe('the presenting styles (P9.74k)', () => {
  const RAW = import.meta.glob<string>('/src/renderer/src/styles/mac.css', { query: '?raw', import: 'default', eager: true })
  const mac = postcss.parse(Object.values(RAW)[0] ?? '', { from: 'mac.css' })
  const presenting: Rule[] = []
  mac.walkRules((rule) => {
    if (/data-presenting|data-private/.test(rule.selector)) presenting.push(rule)
  })
  const decls = (rule: Rule): Record<string, string> =>
    Object.fromEntries(rule.nodes.flatMap((node) => (node.type === 'decl' ? [[node.prop, node.value]] : [])))
  const around = (rule: Rule): string[] => {
    const found: string[] = []
    for (let p = rule.parent; p && p.type !== 'root'; p = p.parent as typeof p) if (p.type === 'atrule') found.push(`@${(p as AtRule).name} ${(p as AtRule).params}`)
    return found
  }

  it('blur data-private on a Mac’s screen while presenting, and leave what is presented readable', () => {
    expect(presenting.map((rule) => rule.selectors)).toEqual([
      ["html[data-platform='darwin'][data-presenting] [data-private]"],
      [
        "html[data-platform='darwin'][data-presenting] [data-presenting-show] [data-private]",
        "html[data-platform='darwin'][data-presenting] [data-private][data-presenting-show]"
      ]
    ])
    expect(decls(presenting[0])).toEqual({ filter: 'blur(8px)', 'user-select': 'none' })
    expect(decls(presenting[1])).toEqual({ filter: 'none', 'user-select': 'auto' })
    // On screen only: a page printed while presenting prints as it is.
    for (const rule of presenting) expect(around(rule)).toEqual(['@media screen'])
  })

  it('match nothing off a Mac or while not presenting, and change no colour, so every contrast stays as it was', () => {
    for (const rule of presenting) {
      for (const selector of rule.selectors) expect(selector.startsWith("html[data-platform='darwin'][data-presenting] ")).toBe(true)
      // A blur and whether the words can be selected: no colour, no opacity, no movement (the reduced-motion guard's count is unchanged).
      for (const prop of Object.keys(decls(rule))) expect(['filter', 'user-select']).toContain(prop)
    }
    // The presented client's rule wins over the blur: it comes after it and its selectors are more specific.
    const attributes = (selector: string): number => (selector.match(/\[/g) ?? []).length
    for (const selector of presenting[1].selectors) expect(attributes(selector)).toBeGreaterThan(attributes(presenting[0].selectors[0]))
    expect(presenting[1].source?.start?.line ?? 0).toBeGreaterThan(presenting[0].source?.start?.line ?? 0)
  })
})
