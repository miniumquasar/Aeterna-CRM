/**
 * The chart arithmetic behind Forecast and Reports (screens/forecast/charts/scale.ts,
 * imported through the kit's entry point, components/charts):
 * heat steps and their fills, short axis numbers and money, month ticks, the
 * peak, and a scale whose ticks are always round and evenly spaced.
 */
import { describe, expect, it } from 'vitest'
import { compactNumber, compactPounds, contrastRatio, heatFill, heatStep, inkOn, luminance, monthTick, niceScale, peakIndex } from '@renderer/components/charts'
import { PALETTE_IDS, tokensFor } from '@shared/theme/palettes'

const RAMP = ['#f5e1e8', '#e2a7bb', '#c9668b', '#9e2f5c', '#6a0f29']

describe('chart arithmetic', () => {
  it('shades a count by fifths of the largest, none for nothing', () => {
    expect([0, 1, 2, 5, 6, 10, 11].map((n) => heatStep(n, 10))).toEqual([0, 1, 1, 3, 3, 5, 5])
    expect(heatStep(3, 0)).toBe(0)
    expect(heatStep(-1, 10)).toBe(0)
  })

  it('takes the fill from the theme’s ramp, light to dark in Day and dark to light in Night', () => {
    expect(heatFill(0, RAMP, 'day')).toBeNull()
    expect(heatFill(1, RAMP, 'day')).toBe('#f5e1e8')
    expect(heatFill(5, RAMP, 'day')).toBe('#6a0f29')
    expect(heatFill(1, RAMP, 'night')).toBe('#6a0f29')
    expect(heatFill(5, RAMP, 'night')).toBe('#f5e1e8')
    expect(heatFill(3, ['#000'], 'day')).toBeNull()
  })

  it('puts the dark ink on a light fill and the light one on a dark fill, whichever order they come in', () => {
    expect(luminance('#ffffff')).toBeCloseTo(1, 5)
    expect(luminance('#000000')).toBe(0)
    expect(luminance('not a colour')).toBeNull()
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5)
    expect(contrastRatio('#ffffff', 'nonsense')).toBeNull()
    const dark = '#120f1a'
    const light = '#eceff7'
    expect(inkOn('#f5e1e8', [dark, light])).toBe(dark)
    expect(inkOn('#f5e1e8', [light, dark])).toBe(dark)
    expect(inkOn('#6a0f29', [dark, light])).toBe(light)
    expect(inkOn('#6a0f29', [light, dark])).toBe(light)
    expect(inkOn('nonsense', [dark, light])).toBe(dark)
  })

  it('takes heat-cell ink from the theme’s tokens, readable at 4.5:1 on every step of every palette in both modes', () => {
    for (const id of PALETTE_IDS) {
      for (const mode of ['day', 'night'] as const) {
        const t = tokensFor(id, mode)
        for (let step = 1; step <= 5; step++) {
          const fill = heatFill(step, t.chartSequential, mode)
          expect(fill).not.toBeNull()
          const ink = inkOn(fill as string, [t.text, t.window])
          expect([t.text, t.window]).toContain(ink)
          expect(contrastRatio(fill as string, ink), `${id} ${mode} step ${step}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('writes axis numbers short, from a thousand up, and money in pounds', () => {
    expect([0, 950, 1000, 1200, 1250, 12_900, 2_000_000, 2_500_000, -1500].map(compactNumber)).toEqual(['0', '950', '1K', '1.2K', '1.25K', '12.9K', '2M', '2.5M', '-1.5K'])
    expect(compactPounds(120_000)).toBe('£1.2K')
    expect(compactPounds(125_000)).toBe('£1.25K')
    expect(compactPounds(9_900)).toBe('£99')
    expect(compactPounds(-150_000)).toBe('-£1.5K')
    // A small scale that steps in pence: every tick keeps its own label.
    const small = niceScale(150).ticks.map(compactPounds)
    expect(small).toEqual(['£0', '£0.50', '£1', '£1.50'])
    expect(new Set(small).size).toBe(small.length)
    // Every tick of a money scale reads back as its own value: no "£1.3K" on a tick at £1,250.
    for (const max of [120_000, 333_333, 9_999_999]) {
      const labels = niceScale(max).ticks.map(compactPounds)
      expect(new Set(labels).size).toBe(labels.length)
    }
  })

  it('labels months with the year on the first and on January, finds the peak, and rounds the top of a scale', () => {
    expect(['Oct 2026', 'Nov 2026', 'Dec 2026', 'Jan 2027', 'Feb 2027'].map(monthTick)).toEqual(['Oct 2026', 'Nov', 'Dec', 'Jan 2027', 'Feb'])
    expect(peakIndex([2, 7, 7, 1])).toBe(1)
    expect(peakIndex([0, 0])).toBe(-1)
    expect([0, 1, 2, 7, 78, 100, 1234].map((n) => niceScale(n).top)).toEqual([1, 1, 2, 8, 80, 100, 1250])
    expect(niceScale(2).ticks).toEqual([0, 1, 2])
    expect(niceScale(78).ticks).toEqual([0, 20, 40, 60, 80])
    // £2,100 in pence: steps of £500, never £650 or £1.3K.
    expect(niceScale(210_000).ticks).toEqual([0, 50_000, 100_000, 150_000, 200_000, 250_000])
    for (const max of [3, 9, 11, 49, 333, 99_999, 7_777_777]) {
      const { top, step, ticks } = niceScale(max)
      expect(top).toBeGreaterThanOrEqual(max)
      expect(ticks.every((t, i) => Number.isInteger(t) && t === i * step)).toBe(true)
      expect(ticks.length).toBeLessThanOrEqual(7)
    }
  })
})
