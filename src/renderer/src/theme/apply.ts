/**
 * Writes a theme onto <html>: the palette's tokens as CSS variables (at the
 * chosen glass level), and data attributes the styles key off —
 * data-mode (day | night), data-palette, data-scheme (light | dark),
 * data-effects (full | balanced | lite), data-density (comfortable |
 * compact), data-motion (full | reduce), data-transparency (full | reduce)
 * and data-theme once a theme is on (the page's own background waits for it,
 * so the window's colour shows until then and nothing flashes).
 *
 * Paper always gets the Day tokens with opaque surfaces: a print-only style
 * element carries them, marked important so they win over the screen's.
 *
 * On a Mac (html[data-platform='darwin']) the root also gets the status
 * tones' Display P3 colours, --success-p3 … --info-p3 (wide-gamut.ts, P9.68a);
 * the styles use them only on a wide-gamut display. Off a Mac nothing more is
 * set: the variables are exactly themeVariables'.
 *
 * Also on a Mac only, data-differentiate="true" while the Mac's Accessibility
 * setting Differentiate without colour is on (appearance.get's mac block,
 * P9.74d and P9.74e); mac.css keys the status shapes off it. Off a Mac the
 * attribute is never set or removed: the root's attributes are as before.
 */
import { resolveMode, type AppearancePrefs } from '@shared/theme/appearance'
import { tokensFor, type ResolvedMode } from '@shared/theme/palettes'
import { declarations, printVariables, themeVariables } from '@shared/theme/variables'
import { wideVariables } from '@shared/theme/wide-gamut'
import { isMac } from '../lib/platform'

const PRINT_STYLE_ID = 'aeterna-print-theme'

/** Whether the page carries the Display P3 status colours: on a Mac only (main.tsx sets data-platform from appInfo()). */
export function wideColours(root: HTMLElement | null = typeof document === 'undefined' ? null : document.documentElement): boolean {
  return root?.dataset.platform === 'darwin'
}

export function applyTheme(
  root: HTMLElement,
  prefs: AppearancePrefs,
  mode: ResolvedMode,
  systemReducedMotion = false,
  systemReducedTransparency = false,
  differentiateWithoutColor = false
): void {
  const tokens = tokensFor(prefs.palette, mode)
  const reduceTransparency = prefs.reduceTransparency || systemReducedTransparency
  for (const [name, value] of Object.entries(themeVariables(tokens, { effects: prefs.effects, reduceTransparency }))) root.style.setProperty(name, value)
  if (wideColours(root)) for (const [name, value] of Object.entries(wideVariables(tokens))) root.style.setProperty(name, value)
  root.dataset.mode = mode
  root.dataset.palette = prefs.palette
  root.dataset.scheme = tokens.scheme
  root.dataset.effects = prefs.effects
  root.dataset.density = prefs.density
  root.dataset.motion = prefs.reduceMotion || systemReducedMotion ? 'reduce' : 'full'
  root.dataset.transparency = reduceTransparency ? 'reduce' : 'full'
  root.dataset.theme = 'on'
  if (isMac(root)) {
    if (differentiateWithoutColor) root.dataset.differentiate = 'true'
    else delete root.dataset.differentiate
  }
  root.style.colorScheme = tokens.scheme
  applyPrintTheme(root.ownerDocument, prefs)
}

function applyPrintTheme(doc: Document | null, prefs: AppearancePrefs): void {
  if (!doc?.head) return
  let style = doc.getElementById(PRINT_STYLE_ID)
  if (!style) {
    style = doc.createElement('style')
    style.id = PRINT_STYLE_ID
    style.setAttribute('media', 'print')
    doc.head.appendChild(style)
  }
  const css = `:root { ${declarations(printVariables(tokensFor(prefs.palette, 'day')), true)} color-scheme: light !important; }`
  if (style.textContent !== css) style.textContent = css
}

/** The mode for the first paint, before React runs. */
export function initialMode(prefs: AppearancePrefs): ResolvedMode {
  const dark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
  return resolveMode(prefs.mode, !!dark)
}

/** Whether the computer asks for less movement or less transparency (read once, for the first paint). */
export function systemPreference(query: 'motion' | 'transparency'): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(query === 'motion' ? '(prefers-reduced-motion: reduce)' : '(prefers-reduced-transparency: reduce)').matches
}

interface ViewTransitionDocument {
  startViewTransition?: (update: () => void) => { finished: Promise<void> }
}

/**
 * Runs `update` (which must change the DOM synchronously) inside a view
 * transition, so a change of colour theme or mode cross-fades over 240 ms
 * instead of jumping. Skipped under reduced motion, and where the browser
 * has no view transitions.
 */
export function morph(update: () => void, reducedMotion: boolean): void {
  const doc = typeof document === 'undefined' ? null : (document as unknown as ViewTransitionDocument)
  if (reducedMotion || !doc?.startViewTransition) {
    update()
    return
  }
  try {
    doc.startViewTransition(update).finished.catch(() => undefined)
  } catch {
    update()
  }
}
