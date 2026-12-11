// @vitest-environment jsdom
/**
 * The Display P3 status colours reach the page on a Mac only (P9.68a):
 * applyTheme adds --success-p3 … --info-p3 to <html> when it carries
 * data-platform='darwin', and a ThemeScope adds its own palette's, so a
 * preview never inherits the page's. Off a Mac, html's inline style and a
 * scope's are exactly what they were: themeVariables' properties, no more.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { DEFAULT_APPEARANCE, type AppearancePrefs } from '@shared/theme/appearance'
import { paletteFor, tokensFor, type PaletteId, type ResolvedMode } from '@shared/theme/palettes'
import { themeVariables } from '@shared/theme/variables'
import { WIDE_P3, wideVariables } from '@shared/theme/wide-gamut'
import { applyTheme, ThemeScope } from '@renderer/theme'
import { wideColours } from '@renderer/theme/apply'
import { ThemeContext, type ThemeContextValue } from '@renderer/theme/context'

const P3_NAMES = ['--success-p3', '--warning-p3', '--danger-p3', '--info-p3']

function prefsFor(palette: PaletteId): AppearancePrefs {
  return { ...DEFAULT_APPEARANCE, palette }
}

function contextFor(palette: PaletteId, mode: ResolvedMode): ThemeContextValue {
  const p = paletteFor(palette)
  return { prefs: prefsFor(palette), mode, palette: p, tokens: p[mode], reducedMotion: false, reducedTransparency: false, osDark: mode === 'night', setPrefs: () => undefined }
}

/** The names of the properties set inline on an element. */
function inlineNames(el: HTMLElement): string[] {
  return Array.from({ length: el.style.length }, (_, i) => el.style.item(i)).sort()
}

function scope(palette: PaletteId, mode: ResolvedMode): HTMLElement {
  const { container } = render(
    <ThemeContext.Provider value={contextFor('burgundy', 'night')}>
      <ThemeScope palette={palette} mode={mode}>
        <p>preview</p>
      </ThemeScope>
    </ThemeContext.Provider>
  )
  const el = container.querySelector<HTMLElement>('[data-theme-scope]')
  if (!el) throw new Error('no scope drawn')
  return el
}

afterEach(() => {
  cleanup()
  const root = document.documentElement
  for (const key of Object.keys(root.dataset)) delete root.dataset[key]
  root.removeAttribute('style')
  document.getElementById('aeterna-print-theme')?.remove()
})

describe('the Display P3 status colours on the page', () => {
  it('on a Mac: Burgundy Night sets its P3 danger, and Onyx Day sets initial', () => {
    const root = document.documentElement
    root.dataset.platform = 'darwin'
    expect(wideColours(root)).toBe(true)
    expect(wideColours()).toBe(true)

    applyTheme(root, prefsFor('burgundy'), 'night')
    expect(root.style.getPropertyValue('--danger-p3')).toBe(WIDE_P3['#ff8f79'])
    for (const [name, value] of Object.entries(wideVariables(tokensFor('burgundy', 'night')))) expect(root.style.getPropertyValue(name)).toBe(value)
    // Burgundy Night's success, warning and info don't lift.
    expect(root.style.getPropertyValue('--success-p3')).toBe('initial')

    applyTheme(root, prefsFor('onyx'), 'day')
    expect(root.style.getPropertyValue('--danger-p3')).toBe('initial')
    expect(root.style.getPropertyValue('--warning-p3')).toBe(WIDE_P3['#904d07'])
  })

  it('on a Mac: a ThemeScope carries its own palette’s values, not the page’s', () => {
    const root = document.documentElement
    root.dataset.platform = 'darwin'
    applyTheme(root, prefsFor('burgundy'), 'night')

    const sapphireDay = scope('sapphire', 'day')
    for (const [name, value] of Object.entries(wideVariables(tokensFor('sapphire', 'day')))) expect(sapphireDay.style.getPropertyValue(name)).toBe(value)
    expect(sapphireDay.style.getPropertyValue('--info-p3')).toBe(WIDE_P3['#01646d'])
    cleanup()

    // Onyx Day's danger doesn't lift: initial, so Burgundy Night's P3 red on html isn't inherited.
    const onyxDay = scope('onyx', 'day')
    expect(onyxDay.style.getPropertyValue('--danger-p3')).toBe('initial')
  })

  it.each([['win32'], ['linux'], [null]] as const)('off a Mac (%s): html and a scope carry exactly themeVariables’ properties', (platform) => {
    const root = document.documentElement
    if (platform) root.dataset.platform = platform
    expect(wideColours(root)).toBe(false)

    applyTheme(root, prefsFor('burgundy'), 'night')
    const expected = [...Object.keys(themeVariables(tokensFor('burgundy', 'night'))), 'color-scheme'].sort()
    expect(inlineNames(root)).toEqual(expected)
    for (const name of P3_NAMES) expect(root.style.getPropertyValue(name)).toBe('')

    const el = scope('sapphire', 'day')
    expect(inlineNames(el)).toEqual([...Object.keys(themeVariables(tokensFor('sapphire', 'day'))), 'color-scheme'].sort())
    expect(inlineNames(el).filter((n) => n.endsWith('-p3'))).toEqual([])
  })
})
