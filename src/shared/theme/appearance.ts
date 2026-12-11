/**
 * Appearance preferences: what Settings → Appearance saves for the person
 * using this PC. Shared, so the main process (window colours) and the
 * renderer (CSS variables) read them the same way.
 */
import type { Platform } from '../ipc/bridge'
import { DEFAULT_PALETTE, isPaletteId, type PaletteId, type ResolvedMode } from './palettes'

export const THEME_MODES = ['day', 'night', 'auto'] as const
/** Day, Night, or Auto (follows Windows). */
export type ThemeMode = (typeof THEME_MODES)[number]

export const EFFECTS_LEVELS = ['full', 'balanced', 'lite'] as const
/** Full glass (deeper blur, grain, the pointer highlight); Balanced (the default); Lite (little blur, for modest PCs and remote sessions). */
export type EffectsLevel = (typeof EFFECTS_LEVELS)[number]

export const DENSITY_LEVELS = ['comfortable', 'compact'] as const
/** Comfortable (44px table rows) or Compact (32px rows and a third less card padding, for big ledgers). */
export type Density = (typeof DENSITY_LEVELS)[number]

export const TEXT_SIZES = ['smaller', 'default', 'larger', 'largest'] as const
/** How large the page's text is drawn on a Mac (P9.74g, M-158): the window's zoom, saved with the rest. */
export type TextSize = (typeof TEXT_SIZES)[number]

export interface AppearancePrefs {
  mode: ThemeMode
  palette: PaletteId
  effects: EffectsLevel
  density: Density
  reduceMotion: boolean
  reduceTransparency: boolean
  /**
   * A Mac's text size (P9.74g). Only a Mac offers or applies it; it is absent until chosen, so
   * the preferences saved and answered on Windows are as they were, with no textSize key.
   */
  textSize?: TextSize
}

/** Burgundy & Slate, Auto and Balanced: the palette study's defaults. */
export const DEFAULT_APPEARANCE: Readonly<AppearancePrefs> = Object.freeze({
  mode: 'auto',
  palette: DEFAULT_PALETTE,
  effects: 'balanced',
  density: 'comfortable',
  reduceMotion: false,
  reduceTransparency: false
})

export const MODE_LABELS: Record<ThemeMode, string> = { day: 'Day', night: 'Night', auto: 'Auto' }
/** The line under each mode on its card, as in the brief. */
export const MODE_TAGLINES: Record<ThemeMode, string> = { day: 'Bright and crisp', night: 'Easy on the eyes', auto: 'Follows Windows' }
const MAC_MODE_TAGLINES: Record<ThemeMode, string> = { ...MODE_TAGLINES, auto: 'Follows macOS' }

/**
 * The line under each mode on a platform (block 9G, OD-132): on a Mac, Auto
 * follows macOS; every other platform gets MODE_TAGLINES itself, unchanged.
 */
export function modeTaglines(platform: Platform): Record<ThemeMode, string> {
  return platform === 'darwin' ? MAC_MODE_TAGLINES : MODE_TAGLINES
}

/** The sentences of Settings → Appearance that name the computer or its operating system. */
export interface OsAppearanceWords {
  /** Under the heading: where the choices are saved. */
  savedNote: string
  /** Reduce motion, while the operating system's own setting already asks for it. */
  stillNote: string
  /** Reduce transparency, while the operating system's own setting already asks for it. */
  solidNote: string
  /** Reduce transparency, otherwise. */
  solidPlain: string
}

/** As Settings → Appearance had them before the Mac build; every platform but a Mac keeps them word for word. */
const WINDOWS_APPEARANCE_WORDS: OsAppearanceWords = {
  savedNote: 'Saved for you on this PC, and used on the sign-in screen too. Changes show at once.',
  stillNote: 'Windows already asks for less movement, so the app keeps still whatever this says.',
  solidNote: 'Windows already has transparency effects off, so surfaces are solid whatever this says.',
  solidPlain: 'Solid surfaces instead of glass, with stronger edges. Easier on older PCs too.'
}

/** On a Mac the settings behind them are macOS's own: Reduce motion and Reduce transparency. */
const MAC_APPEARANCE_WORDS: OsAppearanceWords = {
  savedNote: 'Saved for you on this Mac, and used on the sign-in screen too. Changes show at once.',
  stillNote: 'macOS already has Reduce motion on, so the app keeps still whatever this says.',
  solidNote: 'macOS already has Reduce transparency on, so surfaces are solid whatever this says.',
  solidPlain: 'Solid surfaces instead of glass, with stronger edges. Easier on older Macs too.'
}

/** Those sentences for a platform: a Mac's own, or the Windows ones for every other platform. */
export function osAppearanceWords(platform: Platform): OsAppearanceWords {
  return platform === 'darwin' ? MAC_APPEARANCE_WORDS : WINDOWS_APPEARANCE_WORDS
}
export const EFFECTS_LABELS: Record<EffectsLevel, string> = { full: 'Full', balanced: 'Balanced', lite: 'Lite' }
export const EFFECTS_TAGLINES: Record<EffectsLevel, string> = {
  full: 'Deeper glass, fine grain and a soft highlight that follows the pointer',
  balanced: 'Glass with a lighter blur, right for most PCs',
  lite: 'Little blur and no grain, for older PCs and remote desktops'
}
export const DENSITY_LABELS: Record<Density, string> = { comfortable: 'Comfortable', compact: 'Compact' }
export const TEXT_SIZE_LABELS: Record<TextSize, string> = { smaller: 'Smaller', default: 'Default', larger: 'Larger', largest: 'Largest' }
/** The zoom factor each text size gives the window on a Mac (webContents.setZoomFactor). */
export const TEXT_SIZE_ZOOM: Readonly<Record<TextSize, number>> = Object.freeze({ smaller: 0.9, default: 1, larger: 1.15, largest: 1.3 })
export const DENSITY_TAGLINES: Record<Density, string> = {
  comfortable: 'Roomy rows that are easy to scan',
  compact: 'More rows on screen, for big ledgers and time sheets'
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value)
}

export function isEffectsLevel(value: unknown): value is EffectsLevel {
  return typeof value === 'string' && (EFFECTS_LEVELS as readonly string[]).includes(value)
}

export function isDensity(value: unknown): value is Density {
  return typeof value === 'string' && (DENSITY_LEVELS as readonly string[]).includes(value)
}

export function isTextSize(value: unknown): value is TextSize {
  return typeof value === 'string' && (TEXT_SIZES as readonly string[]).includes(value)
}

/**
 * A complete, valid preference set from anything stored or sent: known
 * fields are kept, anything missing or unrecognised falls back to `base`.
 * The optional text size is kept only when it is valid (or `base` has one),
 * and is otherwise absent, never undefined: what has none comes back with
 * exactly the six keys it always had (P9.74g).
 */
export function normaliseAppearance(input: unknown, base: AppearancePrefs = DEFAULT_APPEARANCE): AppearancePrefs {
  const v = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const prefs: AppearancePrefs = {
    mode: isThemeMode(v.mode) ? v.mode : base.mode,
    palette: isPaletteId(v.palette) ? v.palette : base.palette,
    effects: isEffectsLevel(v.effects) ? v.effects : base.effects,
    density: isDensity(v.density) ? v.density : base.density,
    reduceMotion: typeof v.reduceMotion === 'boolean' ? v.reduceMotion : base.reduceMotion,
    reduceTransparency: typeof v.reduceTransparency === 'boolean' ? v.reduceTransparency : base.reduceTransparency
  }
  const textSize = isTextSize(v.textSize) ? v.textSize : isTextSize(base.textSize) ? base.textSize : undefined
  return textSize === undefined ? prefs : { ...prefs, textSize }
}

/** Day or Night: Auto follows the operating system. */
export function resolveMode(mode: ThemeMode, osPrefersDark: boolean): ResolvedMode {
  if (mode === 'auto') return osPrefersDark ? 'night' : 'day'
  return mode
}
