// @vitest-environment jsdom
/**
 * The shortcut key on each platform (block 9G, OD-132): on a Mac it is ⌘ and
 * a chord with Ctrl matches no binding, since Ctrl+K, Ctrl+N and Ctrl+/ are
 * the Mac's own keys; on Windows and Linux, and wherever the platform has not
 * been set, Ctrl (and the Meta key) work as they did before the Mac build —
 * and the platform helper's answers for labels (lib/platform.ts), which are
 * read each time they are asked, never once at import.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useHotkey } from '@renderer/lib/hooks'
import { ariaShortcut, isMac, osName, shortcutKeys, shortcutText } from '@renderer/lib/platform'

type Platform = 'darwin' | 'win32' | 'linux' | undefined

/** What main.tsx does with appInfo().platform; undefined is a page it has not run on. */
function onPlatform(platform: Platform): void {
  if (platform) document.documentElement.dataset.platform = platform
  else delete document.documentElement.dataset.platform
}

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.platform
})

/** The app's kinds of binding: Go to… (mod+K), the screens' bare keys ('n' and '/'), and Back (Alt+←). */
function Bindings({ fired }: { fired: string[] }): JSX.Element {
  useHotkey('k', () => fired.push('mod+k'), { mod: true })
  useHotkey('n', () => fired.push('n'))
  useHotkey('/', () => fired.push('/'))
  useHotkey('ArrowLeft', () => fired.push('alt+left'), { alt: true })
  return <input aria-label="A field" />
}

function mount(): string[] {
  const fired: string[] = []
  render(<Bindings fired={fired} />)
  return fired
}

const press = (init: KeyboardEventInit, target: Window | Element = window): boolean => fireEvent.keyDown(target, init)

describe('shortcuts on a Mac', () => {
  it('opens Go to… with ⌘K, and leaves Ctrl+K to the Mac', () => {
    onPlatform('darwin')
    const fired = mount()
    press({ key: 'k', ctrlKey: true })
    press({ key: 'k', ctrlKey: true, metaKey: true })
    expect(fired).toEqual([])
    press({ key: 'k', metaKey: true })
    expect(fired).toEqual(['mod+k'])
    press({ key: 'K', metaKey: true }) // Caps Lock on
    expect(fired).toEqual(['mod+k', 'mod+k'])
  })

  it('doesn’t take Ctrl+N or Ctrl+/ for the bare n and / keys', () => {
    onPlatform('darwin')
    const fired = mount()
    press({ key: 'n', ctrlKey: true })
    press({ key: '/', ctrlKey: true })
    press({ key: 'n', metaKey: true })
    press({ key: '/', metaKey: true })
    expect(fired).toEqual([])
    press({ key: 'n' })
    press({ key: '/' })
    expect(fired).toEqual(['n', '/'])
  })

  it('goes back with ⌥←, but not with Ctrl held as well', () => {
    onPlatform('darwin')
    const fired = mount()
    press({ key: 'ArrowLeft', altKey: true, ctrlKey: true })
    expect(fired).toEqual([])
    press({ key: 'ArrowLeft', altKey: true })
    expect(fired).toEqual(['alt+left'])
  })

  it('keeps the field rules: ⌘K works while typing, the bare keys and Ctrl+K don’t', () => {
    onPlatform('darwin')
    const fired = mount()
    const field = screen.getByLabelText('A field')
    press({ key: 'n' }, field)
    press({ key: '/' }, field)
    press({ key: 'k', ctrlKey: true }, field) // the Mac's "delete to the end of the line"
    expect(fired).toEqual([])
    press({ key: 'k', metaKey: true }, field)
    expect(fired).toEqual(['mod+k'])
  })
})

describe.each<[string, Platform]>([
  ['Windows', 'win32'],
  ['Linux', 'linux'],
  ['a page whose platform has not been set', undefined]
])('shortcuts on %s, as before the Mac build', (_name, platform) => {
  it('opens Go to… with Ctrl+K, and with the Meta key', () => {
    onPlatform(platform)
    const fired = mount()
    press({ key: 'k', ctrlKey: true })
    expect(fired).toEqual(['mod+k'])
    press({ key: 'k', metaKey: true })
    expect(fired).toEqual(['mod+k', 'mod+k'])
    press({ key: 'k', ctrlKey: true, metaKey: true })
    expect(fired).toEqual(['mod+k', 'mod+k', 'mod+k'])
    press({ key: 'k' })
    press({ key: 'k', ctrlKey: true, shiftKey: true })
    press({ key: 'k', ctrlKey: true, altKey: true })
    expect(fired).toHaveLength(3)
  })

  it('doesn’t take Ctrl+N or Ctrl+/ for the bare n and / keys', () => {
    onPlatform(platform)
    const fired = mount()
    press({ key: 'n', ctrlKey: true })
    press({ key: '/', ctrlKey: true })
    press({ key: 'n', metaKey: true })
    expect(fired).toEqual([])
    press({ key: 'n' })
    press({ key: '/' })
    expect(fired).toEqual(['n', '/'])
  })

  it('goes back with Alt+←, but not with Ctrl held as well', () => {
    onPlatform(platform)
    const fired = mount()
    press({ key: 'ArrowLeft', altKey: true, ctrlKey: true })
    press({ key: 'ArrowLeft' })
    expect(fired).toEqual([])
    press({ key: 'ArrowLeft', altKey: true })
    expect(fired).toEqual(['alt+left'])
  })

  it('keeps the field rules: Ctrl+K works while typing, the bare keys don’t', () => {
    onPlatform(platform)
    const fired = mount()
    const field = screen.getByLabelText('A field')
    press({ key: 'n' }, field)
    press({ key: '/' }, field)
    press({ key: 'ArrowLeft', altKey: true }, field)
    expect(fired).toEqual([])
    press({ key: 'k', ctrlKey: true }, field)
    expect(fired).toEqual(['mod+k'])
  })
})

describe('the platform, read at each key press', () => {
  it('follows data-platform when it is set after the bindings are in place, as main.tsx sets it after the imports', () => {
    const fired = mount() // no platform yet: Ctrl is the key
    press({ key: 'k', ctrlKey: true })
    expect(fired).toEqual(['mod+k'])

    onPlatform('darwin')
    press({ key: 'k', ctrlKey: true })
    expect(fired).toEqual(['mod+k'])
    press({ key: 'k', metaKey: true })
    expect(fired).toEqual(['mod+k', 'mod+k'])

    onPlatform('win32')
    press({ key: 'k', ctrlKey: true })
    expect(fired).toEqual(['mod+k', 'mod+k', 'mod+k'])
  })
})

describe('the platform helper', () => {
  it('gives the Mac’s key and name on a Mac', () => {
    onPlatform('darwin')
    expect(isMac()).toBe(true)
    expect(osName()).toBe('macOS')
    expect(shortcutKeys('K')).toEqual(['⌘', 'K'])
    expect(shortcutText('K')).toBe('⌘K')
    expect(ariaShortcut('K')).toBe('Meta+K')
    expect(shortcutKeys('[')).toEqual(['⌘', '['])
    expect(shortcutText(']')).toBe('⌘]')
  })

  it.each<[string, Platform]>([
    ['Windows', 'win32'],
    ['Linux', 'linux'],
    ['a page whose platform has not been set', undefined]
  ])('gives today’s Ctrl and Windows on %s', (_name, platform) => {
    onPlatform(platform)
    expect(isMac()).toBe(false)
    expect(osName()).toBe('Windows')
    expect(shortcutKeys('K')).toEqual(['Ctrl', 'K'])
    expect(shortcutText('K')).toBe('Ctrl+K')
    expect(ariaShortcut('K')).toBe('Control+K')
  })

  it('answers afresh each time, and for the element it is given', () => {
    expect(isMac()).toBe(false)
    onPlatform('darwin')
    expect(isMac()).toBe(true)
    expect(shortcutText('K')).toBe('⌘K')
    onPlatform('win32')
    expect(isMac()).toBe(false)
    expect(shortcutText('K')).toBe('Ctrl+K')

    const other = document.createElement('html')
    expect(isMac(other)).toBe(false)
    other.dataset.platform = 'darwin'
    expect(isMac(other)).toBe(true)
    expect(isMac()).toBe(false)
  })
})
