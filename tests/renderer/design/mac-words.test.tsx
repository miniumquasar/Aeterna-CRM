// @vitest-environment jsdom
/**
 * The words that name the computer or its operating system, where a Mac
 * needs its own (block 9G, OD-132): Settings → Appearance says "this Mac",
 * "Follows macOS" and names macOS's Reduce motion and Reduce transparency.
 * On Windows and Linux, and wherever the platform has not been set, every
 * sentence is the one the app showed before the Mac build; each is written
 * out here in full, so a change to what a Windows user reads fails a test.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AeternaBridge } from '@shared/ipc/bridge'
import { DEFAULT_APPEARANCE, MODE_TAGLINES, modeTaglines, osAppearanceWords } from '@shared/theme/appearance'
import AppearanceSection from '@renderer/screens/settings/AppearanceSection'
import { ThemeProvider } from '@renderer/theme'

type Platform = 'darwin' | 'win32' | 'linux' | undefined

/** The media queries this test's "computer" answers yes to: its own reduced-motion and reduced-transparency settings. */
const computerAsks = new Set<string>()
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
const REDUCED_TRANSPARENCY = '(prefers-reduced-transparency: reduce)'

window.matchMedia = ((query: string) => ({
  matches: computerAsks.has(query),
  media: query,
  onchange: null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  dispatchEvent: () => false
})) as unknown as typeof window.matchMedia

/** A bridge that holds the default appearance (Auto, nothing reduced by the person) and answers nothing else. */
function bridge(): AeternaBridge {
  return {
    invoke: (async (channel: string) => {
      if (channel === 'appearance.get') return { ok: true, data: { ...DEFAULT_APPEARANCE } }
      return { ok: false, error: { code: 'unavailable', message: 'Not in this test.' } }
    }) as AeternaBridge['invoke'],
    on: (() => () => undefined) as AeternaBridge['on'],
    info: { platform: 'win32', versions: { app: '1.4.2', electron: '41' } }
  }
}

/** Draws `ui` inside the theme, on a platform set before the first draw, as main.tsx sets it; undefined is a page it has not run on. */
function draw(ui: JSX.Element, platform: Platform): HTMLElement {
  if (platform) document.documentElement.dataset.platform = platform
  window.aeterna = bridge()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>{ui}</ThemeProvider>
    </QueryClientProvider>
  ).container
}

beforeEach(() => {
  window.localStorage.clear()
  computerAsks.clear()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  const root = document.documentElement
  for (const key of Object.keys(root.dataset)) delete root.dataset[key]
  root.removeAttribute('style')
  document.getElementById('aeterna-print-theme')?.remove()
})

/** Settings → Appearance's four sentences and Auto's line, as they were before the Mac build (src at 28392e8). */
const WINDOWS = {
  savedNote: 'Saved for you on this PC, and used on the sign-in screen too. Changes show at once.',
  stillNote: 'Windows already asks for less movement, so the app keeps still whatever this says.',
  solidNote: 'Windows already has transparency effects off, so surfaces are solid whatever this says.',
  solidPlain: 'Solid surfaces instead of glass, with stronger edges. Easier on older PCs too.'
}
const MAC = {
  savedNote: 'Saved for you on this Mac, and used on the sign-in screen too. Changes show at once.',
  stillNote: 'macOS already has Reduce motion on, so the app keeps still whatever this says.',
  solidNote: 'macOS already has Reduce transparency on, so surfaces are solid whatever this says.',
  solidPlain: 'Solid surfaces instead of glass, with stronger edges. Easier on older Macs too.'
}

describe('the appearance words for a platform', () => {
  it('are the Windows sentences, word for word, on every platform but a Mac', () => {
    expect(osAppearanceWords('win32')).toEqual(WINDOWS)
    expect(osAppearanceWords('linux')).toEqual(WINDOWS)
    expect(osAppearanceWords('freebsd')).toEqual(WINDOWS)
    expect(modeTaglines('win32')).toBe(MODE_TAGLINES)
    expect(modeTaglines('linux')).toBe(MODE_TAGLINES)
    expect(MODE_TAGLINES).toEqual({ day: 'Bright and crisp', night: 'Easy on the eyes', auto: 'Follows Windows' })
  })

  it('name the Mac and macOS on a Mac, and change nothing else', () => {
    expect(osAppearanceWords('darwin')).toEqual(MAC)
    expect(modeTaglines('darwin')).toEqual({ day: 'Bright and crisp', night: 'Easy on the eyes', auto: 'Follows macOS' })
    expect(MODE_TAGLINES.auto).toBe('Follows Windows') // the Mac's table is its own; the shared one is not touched
  })
})

describe.each<[string, Platform]>([
  ['Windows', 'win32'],
  ['Linux', 'linux'],
  ['a page whose platform has not been set', undefined]
])('Settings → Appearance on %s, as before the Mac build', (_name, platform) => {
  it('says this PC and Follows Windows', async () => {
    const section = draw(<AppearanceSection />, platform)
    await screen.findByText(WINDOWS.savedNote)
    expect(screen.getByText('Follows Windows (now Day)')).toBeTruthy()
    expect(screen.getByText('Bright and crisp')).toBeTruthy()
    expect(screen.getByText('Easy on the eyes')).toBeTruthy()
    expect(screen.getByText('No count-ups, cross-fades or sliding: changes simply appear.')).toBeTruthy()
    expect(screen.getByText(WINDOWS.solidPlain)).toBeTruthy()
    expect(section.textContent).not.toMatch(/macOS|\bMacs?\b/)
  })

  it('names Windows when the computer already asks for less movement and no transparency', async () => {
    computerAsks.add(REDUCED_MOTION).add(REDUCED_TRANSPARENCY)
    const section = draw(<AppearanceSection />, platform)
    await screen.findByText(WINDOWS.stillNote)
    expect(screen.getByText(WINDOWS.solidNote)).toBeTruthy()
    expect(screen.queryByText(WINDOWS.solidPlain)).toBeNull()
    expect(section.textContent).not.toMatch(/macOS|\bMacs?\b/)
  })
})

describe('Settings → Appearance on a Mac', () => {
  it('says this Mac and Follows macOS', async () => {
    const section = draw(<AppearanceSection />, 'darwin')
    await screen.findByText(MAC.savedNote)
    expect(screen.getByText('Follows macOS (now Day)')).toBeTruthy()
    expect(screen.getByText('Bright and crisp')).toBeTruthy()
    expect(screen.getByText('Easy on the eyes')).toBeTruthy()
    expect(screen.getByText('No count-ups, cross-fades or sliding: changes simply appear.')).toBeTruthy()
    expect(screen.getByText(MAC.solidPlain)).toBeTruthy()
    expect(section.textContent).not.toMatch(/Windows|this PC/)
    for (const sentence of Object.values(WINDOWS)) expect(screen.queryByText(sentence)).toBeNull()
  })

  it('names macOS’s Reduce motion and Reduce transparency when they are on', async () => {
    computerAsks.add(REDUCED_MOTION).add(REDUCED_TRANSPARENCY)
    const section = draw(<AppearanceSection />, 'darwin')
    await screen.findByText(MAC.stillNote)
    expect(screen.getByText(MAC.solidNote)).toBeTruthy()
    expect(screen.queryByText(MAC.solidPlain)).toBeNull()
    expect(section.textContent).not.toMatch(/Windows|this PC/)
  })

  it('follows the Mac’s dark appearance in Auto’s line', async () => {
    computerAsks.add('(prefers-color-scheme: dark)')
    draw(<AppearanceSection />, 'darwin')
    await screen.findByText('Follows macOS (now Night)')
  })
})
