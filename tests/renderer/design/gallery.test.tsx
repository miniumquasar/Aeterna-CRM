// @vitest-environment jsdom
/**
 * The design gallery (screens/system/DesignGallery.tsx): every section draws
 * in Day and in Night with nothing written to the console, the sections that
 * show both modes side by side draw both halves, axe finds no serious or
 * critical violation in it in either mode, drawn or with its dialog open
 * (GAP-UI-11, P4.13c), and the screen stays a development-only route that no
 * build for a practice lists or opens (R-13).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import axe from 'axe-core'
import type { AeternaBridge } from '@shared/ipc/bridge'
import { DEFAULT_APPEARANCE, normaliseAppearance, type AppearancePrefs } from '@shared/theme/appearance'
import { ROUTES } from '@renderer/navigation/routes'
import { canOpen, navFor } from '@renderer/navigation/nav'
import { ThemeProvider } from '@renderer/theme'
import DesignGallery from '@renderer/screens/system/DesignGallery'

// jsdom has no matchMedia or ResizeObserver; Electron has both (the chart kit needs the second).
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  dispatchEvent: () => false
})) as unknown as typeof window.matchMedia
window.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof window.ResizeObserver

/** Every section of the gallery, in the order it draws them (each card's heading). */
const SECTIONS = [
  'Tokens',
  'Type',
  'Surfaces',
  'Buttons',
  'Badges and status',
  'Form controls',
  'Choices',
  'Figures',
  'Loading, empty and problems',
  'Dialogs, questions, messages and hints',
  'Table',
  'Chart colours',
  'Form parts, Day and Night',
  'Sealed values, Day and Night',
  'Chart kit, Day and Night',
  'Every colour theme, Day and Night'
]

/** The sections that draw their sample twice, in the theme's Night and its Day, whatever the app's mode. */
const SIDE_BY_SIDE = ['Form parts, Day and Night', 'Sealed values, Day and Night', 'Chart kit, Day and Night']

/**
 * jsdom lays nothing out, so every box measures 0 × 0 and the chart kit's
 * containers would draw no chart (and say so on the console). In the app they
 * have a size; this gives them one, and leaves every other box as jsdom has it.
 */
function layOutCharts(): void {
  const measure = Element.prototype.getBoundingClientRect
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (!this.classList.contains('recharts-responsive-container')) return measure.call(this)
    return { x: 0, y: 0, top: 0, left: 0, right: 640, bottom: 240, width: 640, height: 240, toJSON: () => ({}) } as DOMRect
  })
}

/** A bridge that answers the theme's appearance.get with the saved preferences; nothing else is reached. */
function bridge(prefs: AppearancePrefs): AeternaBridge & { channels: string[] } {
  const channels: string[] = []
  return {
    channels,
    invoke: (async (channel: string) => {
      channels.push(channel)
      if (channel === 'appearance.get') return { ok: true, data: prefs }
      return { ok: false, error: { code: 'unavailable', message: 'Not in this test.' } }
    }) as AeternaBridge['invoke'],
    on: (() => () => undefined) as AeternaBridge['on'],
    info: { platform: 'win32', versions: { app: '5.1.0', electron: '42' } }
  }
}

/** The gallery's sections: each a card (a <section>) whose own heading is its first h2; an empty state's h2 inside one is not a section. */
function sectionTitles(): string[] {
  return screen
    .getAllByRole('heading', { level: 2 })
    .filter((h) => h.closest('section')?.querySelector('h2') === h)
    .map((h) => h.textContent?.trim() ?? '')
}

/** The smoke test's tags (e2e/smoke.mjs, P4.13): WCAG 2.0, 2.1 and 2.2 at A and AA. */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']

/**
 * What an axe scan of the page finds, a line for each rule (P4.13c): a violation of impact serious or
 * critical, as the smoke test fails on, and anything axe couldn't decide but colour contrast. jsdom lays
 * nothing out, so contrast is always undecided here (§2.9's validator and tests hold it) and target size
 * can't be judged; what this scan checks is names, roles, ARIA and structure. It scans the body, as
 * jsdom's bare page has no lang and no <title>, which the app's index.html gives it.
 */
async function axeFindings(): Promise<string[]> {
  const results = await axe.run(document.body, { runOnly: { type: 'tag', values: WCAG_TAGS } })
  const nodes = (r: axe.Result): string => r.nodes.map((n) => n.target.join(' ')).join(', ')
  return [
    ...results.violations.filter((r) => r.impact === 'serious' || r.impact === 'critical').map((r) => `${r.id} (${r.impact}): ${nodes(r)}`),
    ...results.incomplete.filter((r) => r.id !== 'color-contrast').map((r) => `${r.id} (undecided): ${nodes(r)}`)
  ]
}

function sectionCard(title: string): HTMLElement {
  const heading = screen.getAllByRole('heading', { level: 2, name: title }).find((h) => h.closest('section')?.querySelector('h2') === h)
  const card = heading?.closest('section')
  if (!card) throw new Error(`The section “${title}” has no card around its heading`)
  return card
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  const root = document.documentElement
  for (const key of Object.keys(root.dataset)) delete root.dataset[key]
  root.removeAttribute('style')
  document.getElementById('aeterna-print-theme')?.remove()
})

describe('the design gallery', () => {
  it.each([
    ['day', 'Day'],
    ['night', 'Night']
  ] as const)('draws every section in %s with no console error or warning', async (mode, label) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    layOutCharts()
    const fake = bridge(normaliseAppearance({ ...DEFAULT_APPEARANCE, mode }))
    window.aeterna = fake
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <DesignGallery />
        </ThemeProvider>
      </QueryClientProvider>
    )

    // The saved mode reaches the screen and <html>.
    await screen.findByText(new RegExp(`^Every component, in .+ · ${label}$`))
    await waitFor(() => expect(document.documentElement.dataset.mode).toBe(mode))
    expect(screen.getByRole('heading', { level: 1, name: 'Design gallery' })).toBeTruthy()

    // Every section, in order, and no other.
    expect(sectionTitles()).toEqual(SECTIONS)
    for (const title of SECTIONS) expect(sectionCard(title).textContent?.trim().length ?? 0, title).toBeGreaterThan(SECTIONS.length)

    // The side-by-side sections draw the theme's Night and its Day whichever mode the app is in.
    for (const title of SIDE_BY_SIDE) {
      const card = within(sectionCard(title))
      expect(card.getAllByText('Night', { selector: 'p' }).length, title).toBeGreaterThanOrEqual(1)
      expect(card.getAllByText('Day', { selector: 'p' }).length, title).toBeGreaterThanOrEqual(1)
    }

    // The chart kit draws its charts in both halves, each with its figures as a table.
    const kit = sectionCard('Chart kit, Day and Night')
    expect(kit.querySelectorAll('svg.recharts-surface').length).toBeGreaterThanOrEqual(2)
    expect(within(kit).getAllByRole('table').length).toBeGreaterThanOrEqual(2)

    // Every colour theme is offered, each drawn in both modes.
    const palettes = within(sectionCard('Every colour theme, Day and Night')).getAllByRole('button')
    expect(palettes.length).toBeGreaterThan(1)
    expect(palettes.filter((b) => b.getAttribute('aria-pressed') === 'true')).toHaveLength(1)
    for (const button of palettes) expect(button.querySelectorAll('[data-mode="night"], [data-mode="day"]').length).toBeGreaterThanOrEqual(2)

    // Drawing the gallery reads only the appearance; it writes nothing.
    expect(new Set(fake.channels)).toEqual(new Set(['appearance.get']))
    expect(errors).not.toHaveBeenCalled()
    expect(warnings).not.toHaveBeenCalled()
  })

  it.each([
    ['day', 'Day'],
    ['night', 'Night']
  ] as const)('passes an axe scan in %s, drawn and with its dialog open', async (mode, label) => {
    layOutCharts()
    // jsdom has no canvas: its getContext gives null, as here, but also prints a notice each time axe's contrast rule asks.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null)
    window.aeterna = bridge(normaliseAppearance({ ...DEFAULT_APPEARANCE, mode }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <DesignGallery />
        </ThemeProvider>
      </QueryClientProvider>
    )
    await screen.findByText(new RegExp(`^Every component, in .+ · ${label}$`))
    expect(await axeFindings()).toEqual([])

    // With the dialog open the rest of the page is inert, so the second scan is the dialog's.
    fireEvent.click(screen.getByRole('button', { name: 'Edit a contact' }))
    await screen.findByRole('dialog', { name: 'Edit contact' })
    expect(await axeFindings()).toEqual([])
  })

  it('stays a development-only screen: no build for a practice lists it or opens it, for any role', () => {
    const design = ROUTES.find((r) => r.id === 'design')
    expect(design?.devOnly).toBe(true)
    if (!design) return
    for (const role of ['staff', 'manager', 'partner'] as const) {
      expect(canOpen(design, role, false), role).toBe(false)
      expect(navFor(role, false).flatMap((g) => g.routes.map((r) => r.id)), role).not.toContain('design')
    }
    // In development it opens for anyone signed in, as the gallery is how the system is reviewed.
    expect(canOpen(design, 'staff', true)).toBe(true)
    // It is the only development-only route.
    expect(ROUTES.filter((r) => r.devOnly).map((r) => r.id)).toEqual(['design'])
  })
})
