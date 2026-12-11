/**
 * The Display P3 table for the status tones (src/shared/theme/wide-gamut.ts,
 * P9.68), recomputed here so no solver ships in the app.
 *
 * A tone lifts when its OKLCH chroma C is at least 95% of the largest sRGB
 * chroma at the same relative luminance Y and hue. It then takes the same
 * share of Display P3's largest chroma there, never more than 1.25 C, with Y
 * and hue held (L is found by bisection for each C). Holding Y holds every
 * WCAG contrast ratio, and this file computes them anyway.
 */
import { describe, expect, it } from 'vitest'
import { luminance, oklch, over, type Rgba } from '@shared/theme/colour'
import { PALETTE_STUDY, tokensFor } from '@shared/theme/palettes'
import { WIDE_P3, WIDE_TONES, wideVariables } from '@shared/theme/wide-gamut'
import { EFFECTS, layers } from './palette-checks'

type V3 = [number, number, number]
type M3 = readonly [V3, V3, V3]
const mul = (m: M3, v: V3): V3 => [0, 1, 2].map((r) => m[r][0] * v[0] + m[r][1] * v[1] + m[r][2] * v[2]) as V3
function inverse(m: M3): M3 {
  const [[a, b, c], [d, e, f], [g, h, i]] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det]
  ]
}

/** Linear sRGB → XYZ (D65), and linear Display P3 → XYZ (D65). */
const SRGB_TO_XYZ: M3 = [
  [0.4123908, 0.3575843, 0.1804808],
  [0.212639, 0.7151687, 0.0721923],
  [0.0193308, 0.1191948, 0.9505322]
]
const P3_TO_XYZ: M3 = [
  [0.4865709, 0.2656677, 0.1982173],
  [0.2289746, 0.6917385, 0.0792869],
  [0, 0.0451134, 1.0439444]
]
const SRGB_TO_P3 = ((): M3 => {
  const x2p = inverse(P3_TO_XYZ)
  return [0, 1, 2].map((r) => [0, 1, 2].map((c) => x2p[r][0] * SRGB_TO_XYZ[0][c] + x2p[r][1] * SRGB_TO_XYZ[1][c] + x2p[r][2] * SRGB_TO_XYZ[2][c])) as unknown as M3
})()
const P3_TO_SRGB = inverse(SRGB_TO_P3)

/** OKLab → LMS′ and LMS → linear sRGB (Ottosson), the inverses of colour.ts's forward matrices. */
const LAB_TO_LMS: M3 = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548]
]
const LMS_TO_SRGB: M3 = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701]
]

const fromOklch = (L: number, C: number, h: number): V3 => {
  const r = (h * Math.PI) / 180
  return mul(LMS_TO_SRGB, mul(LAB_TO_LMS, [L, C * Math.cos(r), C * Math.sin(r)]).map((x) => x ** 3) as V3)
}
/** Relative luminance of linear sRGB, with colour.ts's coefficients (what contrast() uses). */
const lumOf = (rgb: V3): number => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
const inGamut = (v: V3): boolean => v.every((x) => x >= -1e-6 && x <= 1 + 1e-6)
const encode = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
const decode = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)

/** Linear sRGB with OKLCH chroma C and hue h whose luminance is Y. */
function atLuminance(C: number, h: number, Y: number): V3 {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 60; i++) {
    const L = (lo + hi) / 2
    if (lumOf(fromOklch(L, C, h)) < Y) lo = L
    else hi = L
  }
  return fromOklch((lo + hi) / 2, C, h)
}

function maxChroma(space: 'srgb' | 'p3', h: number, Y: number): number {
  let lo = 0
  let hi = 0.5
  for (let i = 0; i < 50; i++) {
    const C = (lo + hi) / 2
    const rgb = atLuminance(C, h, Y)
    if (inGamut(space === 'p3' ? mul(SRGB_TO_P3, rgb) : rgb)) lo = C
    else hi = C
  }
  return lo
}

/** The solver: a tone's Display P3 channels, or null where it doesn't lift. */
function lift(hex: string): V3 | null {
  const [, C, h] = oklch(hex)
  const Y = luminance(hex)
  const share = C / maxChroma('srgb', h, Y)
  if (share < 0.95) return null
  const lifted = Math.min(share * maxChroma('p3', h, Y), 1.25 * C)
  return mul(SRGB_TO_P3, atLuminance(lifted, h, Y)).map((v) => encode(Math.max(0, Math.min(1, v)))) as V3
}

const P3 = /^color\(display-p3 (\d\.\d{4}) (\d\.\d{4}) (\d\.\d{4})\)$/
function channelsOf(value: string): V3 {
  const m = P3.exec(value)
  if (!m) throw new Error(`“${value}” isn’t color(display-p3 r g b) to four places`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}
/** A table value as linear sRGB (outside sRGB's 0 to 1 where it is wider). */
const linearOf = (value: string): V3 => mul(P3_TO_SRGB, channelsOf(value).map(decode) as V3)
/** OKLCH of linear sRGB, the same forward maths as colour.ts's oklch(). */
function oklchOf(rgb: V3): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * rgb[0] + 0.5363325363 * rgb[1] + 0.0514459929 * rgb[2])
  const m = Math.cbrt(0.2119034982 * rgb[0] + 0.6806995451 * rgb[1] + 0.1073969566 * rgb[2])
  const s = Math.cbrt(0.0883024619 * rgb[0] + 0.2817188376 * rgb[1] + 0.6299787005 * rgb[2])
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]
}
const ratio = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
const hueGap = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180)

const cases = PALETTE_STUDY.flatMap((p) => (['day', 'night'] as const).flatMap((mode) => WIDE_TONES.map((tone) => [p.id, mode, tone, p[mode][tone].toLowerCase()] as const)))

describe('the Display P3 table for the status tones', () => {
  it('is frozen, keyed by lowercase #rrggbb, and holds 28 colours', () => {
    expect(Object.isFrozen(WIDE_P3)).toBe(true)
    expect(Object.keys(WIDE_P3)).toHaveLength(28)
    for (const [hex, value] of Object.entries(WIDE_P3)) {
      expect(hex).toMatch(/^#[0-9a-f]{6}$/)
      expect(value).toMatch(P3)
    }
  })

  it.each(cases)('%s %s %s (%s): the solver agrees with the table', (_id, _mode, _tone, hex) => {
    const solved = lift(hex)
    const entry = WIDE_P3[hex]
    if (solved === null) {
      expect(entry).toBeUndefined()
      return
    }
    expect(entry).toBeDefined()
    channelsOf(entry).forEach((v, i) => expect(Math.abs(v - solved[i])).toBeLessThan(0.0005))
  })

  it('has no key that is not a status tone of some palette', () => {
    const tones = new Set(cases.map(([, , , hex]) => hex))
    for (const hex of Object.keys(WIDE_P3)) expect(tones.has(hex)).toBe(true)
  })

  it.each(Object.entries(WIDE_P3))('%s keeps its luminance and hue, lies inside P3, and gains at most a quarter in chroma', (hex, value) => {
    const p3 = channelsOf(value)
    for (const v of p3) expect(v >= 0 && v <= 1).toBe(true)
    const rgb = linearOf(value)
    expect(Math.abs(lumOf(rgb) - luminance(hex))).toBeLessThan(1e-4)
    const [, C, h] = oklch(hex)
    const [, C2, h2] = oklchOf(rgb)
    expect(hueGap(h, h2)).toBeLessThan(0.5)
    expect(C2).toBeGreaterThan(C)
    expect(C2).toBeLessThanOrEqual(1.25 * C + 1e-3)
    // Wider than sRGB: the colour is one sRGB can't show.
    expect(inGamut(rgb)).toBe(false)
  })

  it('gives Onyx and Petrol Day danger no entry', () => {
    expect(WIDE_P3[tokensFor('onyx', 'day').danger.toLowerCase()]).toBeUndefined()
    expect(WIDE_P3[tokensFor('petrol', 'day').danger.toLowerCase()]).toBeUndefined()
  })

  it.each(PALETTE_STUDY.flatMap((p) => (['day', 'night'] as const).map((mode) => [p.id, mode] as const)))(
    '%s %s: each P3 colour holds WCAG AA as text where its sRGB colour is checked',
    (id, mode) => {
      const t = PALETTE_STUDY.find((p) => p.id === id)![mode]
      for (const tone of WIDE_TONES) {
        const value = WIDE_P3[t[tone].toLowerCase()]
        if (!value) continue
        const Y = lumOf(linearOf(value))
        // On the surface, a raised card and its own soft tint, at every glass level (palette-checks.ts).
        for (const [effect] of EFFECTS) {
          const L = layers(t, effect)
          const base: Rgba[] = [...L.surface, ...L.raised].map(([, c]) => c)
          for (const bg of [...base, ...base.map((b) => over(t[`${tone}Soft`], b))]) expect(ratio(Y, luminance(bg))).toBeGreaterThanOrEqual(4.5)
        }
        // The danger button in Day: white on the solid danger fill (P9.68c).
        if (tone === 'danger' && mode === 'day') expect(ratio(1, Y)).toBeGreaterThanOrEqual(4.5)
      }
    }
  )

  it.each(PALETTE_STUDY.flatMap((p) => (['day', 'night'] as const).map((mode) => [p.id, mode] as const)))('%s %s: wideVariables gives the table value or initial', (id, mode) => {
    const t = tokensFor(id, mode)
    const vars = wideVariables(t)
    expect(Object.keys(vars).sort()).toEqual(['--danger-p3', '--info-p3', '--success-p3', '--warning-p3'])
    for (const tone of WIDE_TONES) expect(vars[`--${tone}-p3`]).toBe(WIDE_P3[t[tone].toLowerCase()] ?? 'initial')
  })

  it('gives initial for a tone with no entry', () => {
    const vars = wideVariables(tokensFor('onyx', 'day'))
    expect(vars['--danger-p3']).toBe('initial')
    expect(vars['--info-p3']).toBe('initial')
    expect(vars['--warning-p3']).toBe(WIDE_P3['#904d07'])
  })
})
