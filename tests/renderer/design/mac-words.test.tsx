// @vitest-environment jsdom
/**
 * The words that name the computer or its operating system, where a Mac
 * needs its own (block 9G, OD-132): Settings → Appearance says "this Mac",
 * "Follows macOS" and names macOS's Reduce motion and Reduce transparency,
 * and the mode switch offers "Auto (follows macOS)".
 * On Windows and Linux, and wherever the platform has not been set, every
 * sentence is the one the app showed before the Mac build; each is written
 * out here in full, so a change to what a Windows user reads fails a test.
 *
 * A Mac also has Settings → Appearance → Text size (P9.74h); off a Mac the
 * section has no such choice, its headings exactly the five it had.
 *
 * The modules below are imported before any platform is set, as in the app,
 * where main.tsx sets it after its imports have run: words read at import
 * would be the Windows ones on a Mac, and the Mac's cases here would fail.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AeternaBridge } from '@shared/ipc/bridge'
import { DEFAULT_APPEARANCE, MODE_TAGLINES, modeTaglines, normaliseAppearance, osAppearanceWords, type AppearancePrefs } from '@shared/theme/appearance'
import { ModeSwitch } from '@renderer/components/layout/ModeSwitch'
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

/** Every request the page sends, in order. */
const sent: Array<{ channel: string; req: unknown }> = []

/** A bridge that holds an appearance (the default: Auto, nothing reduced by the person), saves to it, and answers nothing else. */
function bridge(saved: AppearancePrefs = DEFAULT_APPEARANCE): AeternaBridge {
  let stored: AppearancePrefs = { ...saved }
  return {
    invoke: (async (channel: string, req: unknown) => {
      sent.push({ channel, req })
      if (channel === 'appearance.get') return { ok: true, data: { ...stored } }
      if (channel === 'appearance.set') {
        stored = normaliseAppearance({ ...stored, ...(req as Partial<AppearancePrefs>) })
        return { ok: true, data: { ...stored } }
      }
      return { ok: false, error: { code: 'unavailable', message: 'Not in this test.' } }
    }) as AeternaBridge['invoke'],
    on: (() => () => undefined) as AeternaBridge['on'],
    info: { platform: 'win32', versions: { app: '1.4.2', electron: '41' } }
  }
}

/** Draws `ui` inside the theme, on a platform set before the first draw, as main.tsx sets it; undefined is a page it has not run on. */
function draw(ui: JSX.Element, platform: Platform, saved?: AppearancePrefs): HTMLElement {
  if (platform) document.documentElement.dataset.platform = platform
  window.aeterna = bridge(saved)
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
  sent.length = 0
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

/** Settings → Appearance's headings before the Mac build, in order, and its three choice groups (each named by its heading's id). */
const HEADINGS = ['Mode', 'Colour theme', 'Glass effects', 'Density', 'Comfort']
const GROUPS = ['appearance-mode', 'appearance-theme', 'Glass effects', 'Density']
const TEXT_SIZE_NOTE = 'Draws the app’s text and controls smaller or larger in its window on this Mac. Default is the size the app is designed at.'

function headings(section: HTMLElement): string[] {
  return [...section.querySelectorAll('h3')].map((h) => h.textContent ?? '')
}

/** The Text size choice's names, in order, and the one checked. */
function textSizes(): { names: string[]; checked: string | undefined } {
  const radios = within(screen.getByRole('radiogroup', { name: 'Text size' })).getAllByRole('radio')
  return { names: radios.map((r) => r.textContent ?? ''), checked: radios.find((r) => r.getAttribute('aria-checked') === 'true')?.textContent ?? undefined }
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

  it('has no Text size choice: the five headings it had, and the same choices under them', async () => {
    const section = draw(<AppearanceSection />, platform, { ...DEFAULT_APPEARANCE, textSize: 'largest' })
    await screen.findByText(WINDOWS.savedNote)
    expect(headings(section)).toEqual(HEADINGS)
    expect(screen.queryByRole('radiogroup', { name: 'Text size' })).toBeNull()
    expect(section.textContent).not.toMatch(/Text size|Smaller|Largest/)
    expect(section.querySelector('#appearance-text-size')).toBeNull()
    expect(screen.getAllByRole('radiogroup').map((group) => group.getAttribute('aria-label') ?? group.getAttribute('aria-labelledby'))).toEqual(GROUPS)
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

  it('offers Text size after Density, four choices, Default until one is chosen', async () => {
    const section = draw(<AppearanceSection />, 'darwin')
    await screen.findByText(MAC.savedNote)
    expect(headings(section)).toEqual(['Mode', 'Colour theme', 'Glass effects', 'Density', 'Text size', 'Comfort'])
    expect(textSizes()).toEqual({ names: ['Smaller', 'Default', 'Larger', 'Largest'], checked: 'Default' })
    expect(screen.getByText(TEXT_SIZE_NOTE)).toBeTruthy()
    // The other choices are the ones every platform has.
    expect(screen.getAllByRole('radiogroup').map((group) => group.getAttribute('aria-label') ?? group.getAttribute('aria-labelledby'))).toEqual([...GROUPS, 'Text size'])
  })

  it('shows the size saved', async () => {
    draw(<AppearanceSection />, 'darwin', { ...DEFAULT_APPEARANCE, textSize: 'largest' })
    await screen.findByRole('radio', { name: 'Largest', checked: true })
    expect(textSizes().checked).toBe('Largest')
  })

  it('saves a choice through setPrefs, as the section’s other choices do: only the size is sent', async () => {
    draw(<AppearanceSection />, 'darwin')
    await screen.findByRole('radio', { name: 'Default', checked: true })
    fireEvent.click(screen.getByRole('radio', { name: 'Larger' }))
    await screen.findByRole('radio', { name: 'Larger', checked: true })
    expect(sent.filter((call) => call.channel === 'appearance.set')).toEqual([{ channel: 'appearance.set', req: { textSize: 'larger' } }])
    // The keyboard moves along the four, as in every Segmented.
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Larger' }), { key: 'ArrowRight' })
    await screen.findByRole('radio', { name: 'Largest', checked: true })
    expect(sent.filter((call) => call.channel === 'appearance.set').map((call) => call.req)).toEqual([{ textSize: 'larger' }, { textSize: 'largest' }])
  })
})

/** The mode switch's choices, in the order drawn. */
function radios(): HTMLElement[] {
  return within(screen.getByRole('radiogroup', { name: 'Theme mode' })).getAllByRole('radio')
}

/** Each choice's name: the one read out where the switch shows icons only, the text shown where it doesn't. */
function names(): string[] {
  return radios().map((radio) => radio.getAttribute('aria-label') ?? radio.textContent ?? '')
}

/** Each icon-only choice's hint, which shows when the choice takes focus. */
function hints(): string[] {
  const shown = radios().map((radio) => {
    fireEvent.focus(radio)
    const hint = screen.getByRole('tooltip').textContent ?? ''
    fireEvent.blur(radio)
    return hint
  })
  expect(screen.queryByRole('tooltip')).toBeNull()
  return shown
}

/** The mode switch's three choices before the Mac build (ModeSwitch.tsx's OPTIONS at 28392e8), in order. */
const WINDOWS_MODES = {
  names: ['Day', 'Night', 'Auto (follows Windows)'],
  hints: ['Day: bright and crisp', 'Night: easy on the eyes', 'Auto: follows Windows']
}
const MAC_MODES = {
  names: ['Day', 'Night', 'Auto (follows macOS)'],
  hints: ['Day: bright and crisp', 'Night: easy on the eyes', 'Auto: follows macOS']
}

describe.each<[string, Platform]>([
  ['Windows', 'win32'],
  ['Linux', 'linux'],
  ['a page whose platform has not been set', undefined]
])('the mode switch on %s, as before the Mac build', (_name, platform) => {
  it('offers Day, Night and Auto (follows Windows), with the hints it has always had', async () => {
    draw(<ModeSwitch />, platform)
    await screen.findByRole('radio', { name: 'Auto (follows Windows)', checked: true })
    expect({ names: names(), hints: hints() }).toEqual(WINDOWS_MODES)
  })

  it('shows the same names as text where it is not icons only', async () => {
    const drawn = draw(<ModeSwitch compact={false} />, platform)
    await screen.findByRole('radio', { name: 'Auto (follows Windows)', checked: true })
    expect(names()).toEqual(WINDOWS_MODES.names)
    expect(screen.queryAllByRole('radio').every((radio) => radio.getAttribute('aria-label') === null)).toBe(true)
    expect(drawn.textContent).toBe('DayNightAuto (follows Windows)')
  })
})

describe('the mode switch on a Mac', () => {
  it('offers Auto (follows macOS), and the same Day and Night', async () => {
    draw(<ModeSwitch />, 'darwin')
    await screen.findByRole('radio', { name: 'Auto (follows macOS)', checked: true })
    expect({ names: names(), hints: hints() }).toEqual(MAC_MODES)
    expect(screen.queryByRole('radio', { name: 'Auto (follows Windows)' })).toBeNull()
  })

  it('shows the same names as text where it is not icons only', async () => {
    const drawn = draw(<ModeSwitch compact={false} />, 'darwin')
    await screen.findByRole('radio', { name: 'Auto (follows macOS)', checked: true })
    expect(names()).toEqual(MAC_MODES.names)
    expect(drawn.textContent).toBe('DayNightAuto (follows macOS)')
  })

  it('asks which platform it is on at each draw, not once when its module loads', async () => {
    // One module, loaded once at the top of this file with no platform set: the same switch names Windows, then macOS.
    draw(<ModeSwitch />, 'win32')
    await screen.findByRole('radio', { name: 'Auto (follows Windows)', checked: true })
    cleanup()
    draw(<ModeSwitch />, 'darwin')
    await screen.findByRole('radio', { name: 'Auto (follows macOS)', checked: true })
    expect({ names: names(), hints: hints() }).toEqual(MAC_MODES)
  })
})
