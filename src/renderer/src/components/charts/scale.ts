/**
 * The numbers behind the analytics charts: plain functions, no React, so
 * they are tested on their own (tests/renderer/analytics/scale.test.ts).
 * Colours come from the theme (useTheme().tokens), never from here.
 */

/** Which of the five heat steps a count takes, 0 being none at all. Steps are even fifths of the largest count. */
export function heatStep(count: number, max: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (!(count > 0) || !(max > 0)) return 0
  const step = Math.ceil((Math.min(count, max) / max) * 5)
  return Math.max(1, Math.min(5, step)) as 1 | 2 | 3 | 4 | 5
}

/**
 * The fill for a heat step from the theme's sequential ramp. The ramp runs
 * light to dark in Day (low values at index 0) and dark to light in Night
 * (low values at index 4), so a small count always recedes towards the surface.
 */
export function heatFill(step: number, ramp: readonly string[], mode: 'day' | 'night'): string | null {
  if (step < 1 || step > 5 || ramp.length < 5) return null
  return mode === 'day' ? ramp[step - 1] : ramp[5 - step]
}

/** Relative luminance of a '#rrggbb' colour (0 dark to 1 light); null when it isn't one. */
export function luminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const channel = (i: number): number => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
}

/** WCAG contrast ratio of two '#rrggbb' colours (1 to 21); null when either isn't one. */
export function contrastRatio(a: string, b: string): number | null {
  const la = luminance(a)
  const lb = luminance(b)
  if (la === null || lb === null) return null
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/**
 * The text colour inside a coloured fill: whichever of the theme's two inks
 * reads better on it. Charts pass `[tokens.text, tokens.window]`, the body
 * text and the window behind the page, which are dark and light in Day and
 * light and dark in Night, so there is always one of each and no colour is
 * written here. A fill that isn't '#rrggbb' gets the first ink.
 */
export function inkOn(fill: string, inks: readonly [string, string]): string {
  const [first, second] = inks
  const a = contrastRatio(fill, first)
  const b = contrastRatio(fill, second)
  if (a === null) return b === null ? first : second
  return b !== null && b > a ? second : first
}

/**
 * 950 → "950", 1200 → "1.2K", 1250 → "1.25K", 2000000 → "2M": axis ticks from
 * a thousand up. Two decimals at most, so a tick at 1,250 never reads "1.3K".
 */
export function compactNumber(n: number): string {
  const abs = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  const short = (v: number, unit: string): string => `${sign}${Number(v.toFixed(2))}${unit}`
  if (abs >= 1_000_000) return short(Math.round(abs / 10_000) / 100, 'M')
  if (abs >= 1_000) return short(Math.round(abs / 10) / 100, 'K')
  return `${sign}${Math.round(abs)}`
}

/**
 * Pence as a short axis label: 120000 → "£1.2K", 9900 → "£99", and 50 →
 * "£0.50" when a small scale steps in pence, so two ticks never share a label.
 */
export function compactPounds(pence: number): string {
  const sign = pence < 0 ? '-' : ''
  const pounds = Math.abs(pence) / 100
  if (pounds < 1_000 && !Number.isInteger(pounds)) return `${sign}£${pounds.toFixed(2)}`
  return `${sign}£${compactNumber(Math.round(pounds))}`
}

/** "Oct", with the year on January and on the first month shown: "Oct 2026", "Nov", … "Jan 2027". */
export function monthTick(label: string, index: number): string {
  const [month, year] = label.split(' ')
  return index === 0 || month === 'Jan' ? `${month} ${year}` : month
}

/** The index of the largest value, or -1 when every value is 0. Ties go to the first. */
export function peakIndex(values: readonly number[]): number {
  let best = -1
  values.forEach((v, i) => {
    if (v > 0 && (best < 0 || v > values[best])) best = i
  })
  return best
}

/**
 * An axis for whole numbers (counts, pence) from 0 to `max`: the finest round
 * step — 1, 2, 2.5 or 5 times a power of ten, and a whole number — that
 * reaches `max` in no more than `most` steps, and the ticks at each. Every
 * tick is evenly spaced, so the labels read 0 / 20 / 40 / 60 / 80, never
 * 0 / 650 / 1.3K / 2.5K, and the top sits just above the tallest value.
 */
export function niceScale(max: number, most = 5): { top: number; step: number; ticks: number[] } {
  if (!(max > 0)) return { top: 1, step: 1, ticks: [0, 1] }
  for (let e = Math.floor(Math.log10(max / most)); ; e++) {
    for (const m of [1, 2, 2.5, 5]) {
      const step = m * 10 ** e
      if (step < 1 || !Number.isInteger(step)) continue
      const n = Math.ceil(max / step)
      if (n > most) continue
      const ticks = Array.from({ length: n + 1 }, (_, i) => i * step)
      return { top: n * step, step, ticks }
    }
  }
}
