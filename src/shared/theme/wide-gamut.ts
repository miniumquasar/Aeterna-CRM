/**
 * Display P3 versions of the four status tones (success, warning, danger,
 * info), for a Mac's wide-gamut display: the M4 Max's Liquid Retina XDR panel,
 * and a Pro Display XDR in a P3 reference mode (in an sRGB reference mode
 * color-gamut: p3 may not match and the sRGB colours are used; P9.69 checks
 * it, 03 §2.7). A tone that sRGB's edge held back gets
 * more chroma at the same relative luminance and OKLCH hue, so every
 * contrast ratio the palette study validated stays exactly as it is (03 §2.9).
 *
 * The values are a checked static table, not a solver: nothing is worked out
 * at run time, and tests/shared/design/wide-gamut.test.ts holds the solver
 * that recomputes every entry (and the colours that must have none). The
 * accent, focus ring, charts and tints stay sRGB. variables.ts never reads
 * this file; the renderer adds these variables on a Mac only (theme/apply.ts,
 * ThemeScope).
 */
import type { ModeTokens } from './palettes'

/** A status tone's sRGB '#rrggbb' → its Display P3 colour, for each tone that lifts (28 colours in the eight palettes). */
export const WIDE_P3: Readonly<Record<string, string>> = Object.freeze({
  '#016933': 'color(display-p3 0.0895 0.4149 0.1833)',
  '#7d5302': 'color(display-p3 0.4819 0.3265 0.0074)',
  '#b01c00': 'color(display-p3 0.6661 0.1157 0.0000)',
  '#ff8f79': 'color(display-p3 0.9998 0.5482 0.4450)',
  '#02683f': 'color(display-p3 0.0874 0.4108 0.2358)',
  '#7e5107': 'color(display-p3 0.4851 0.3187 0.0259)',
  '#b00c1e': 'color(display-p3 0.6676 0.0484 0.1101)',
  '#01646d': 'color(display-p3 0.0663 0.3922 0.4384)',
  '#ff958d': 'color(display-p3 0.9986 0.5730 0.5318)',
  '#36680b': 'color(display-p3 0.2408 0.4084 0.0401)',
  '#864f07': 'color(display-p3 0.5144 0.3109 0.0259)',
  '#b31120': 'color(display-p3 0.6790 0.0682 0.1181)',
  '#ff9991': 'color(display-p3 0.9984 0.5896 0.5484)',
  '#745a03': 'color(display-p3 0.4504 0.3539 0.0110)',
  '#b5122b': 'color(display-p3 0.6865 0.0721 0.1615)',
  '#fea09c': 'color(display-p3 0.9938 0.6185 0.5951)',
  '#066642': 'color(display-p3 0.0922 0.4029 0.2494)',
  '#7a5105': 'color(display-p3 0.4703 0.3186 0.0184)',
  '#af0820': 'color(display-p3 0.6638 0.0323 0.1180)',
  '#03617b': 'color(display-p3 0.0633 0.3781 0.5022)',
  '#fe9791': 'color(display-p3 0.9944 0.5814 0.5491)',
  '#904d07': 'color(display-p3 0.5514 0.3032 0.0260)',
  '#fe928b': 'color(display-p3 0.9948 0.5606 0.5240)',
  '#06673a': 'color(display-p3 0.0953 0.4070 0.2144)',
  '#7b5207': 'color(display-p3 0.4742 0.3226 0.0258)',
  '#fe8f87': 'color(display-p3 0.9950 0.5481 0.5071)',
  '#7e5404': 'color(display-p3 0.4858 0.3304 0.0147)',
  '#ff9387': 'color(display-p3 0.9990 0.5648 0.5059)'
})

export const WIDE_TONES = ['success', 'warning', 'danger', 'info'] as const

/**
 * --success-p3, --warning-p3, --danger-p3 and --info-p3 for a mode's tokens:
 * the table's colour, or 'initial' where the tone doesn't lift, so var()
 * falls back to the sRGB colour and a ThemeScope never inherits another
 * palette's value.
 */
export function wideVariables(t: ModeTokens): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const tone of WIDE_TONES) vars[`--${tone}-p3`] = WIDE_P3[t[tone].toLowerCase()] ?? 'initial'
  return vars
}
