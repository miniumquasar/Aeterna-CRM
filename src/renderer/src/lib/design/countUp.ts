/**
 * The figures on stat tiles count up once per session (600 ms, easing out):
 * the one orchestrated moment the palette study allows. A figure already
 * formatted for people ('£12,400.00', '1,250', '42%') is read apart into
 * its prefix, number and suffix, and counted in the same format.
 *
 * useCountUp holds the tile's count (docs/03_UI_Spec.md §7.1: a
 * design-system primitive's ephemeral state and effects live in its hook
 * under lib/design/, and the primitive calls it as its own container).
 * `components/ui/StatTile.tsx` draws the figure from what it returns.
 */
import { useEffect, useMemo, useState } from 'react'
import { useReducedMotion } from '../../theme/motion'

export interface Figure {
  prefix: string
  value: number
  decimals: number
  grouped: boolean
  suffix: string
}

const FIGURE = /^(\D*?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(\D*)$/

/** '£12,400.00' → { prefix '£', value 12400, decimals 2, grouped, suffix '' }; null when it isn't one figure. */
export function readFigure(text: string): Figure | null {
  const m = FIGURE.exec(text.trim())
  if (!m) return null
  const whole = m[2].replace(/,/g, '')
  const decimals = m[3]?.length ?? 0
  const value = Number(decimals ? `${whole}.${m[3]}` : whole)
  if (!Number.isFinite(value)) return null
  return { prefix: m[1], value, decimals, grouped: m[2].includes(',') || value >= 10_000, suffix: m[4] }
}

export function writeFigure(f: Figure, value: number): string {
  const n = new Intl.NumberFormat('en-GB', { minimumFractionDigits: f.decimals, maximumFractionDigits: f.decimals, useGrouping: f.grouped }).format(value)
  return `${f.prefix}${n}${f.suffix}`
}

/** The figure eased out from 0 at `t` (0 to 1) of the way through. */
export function figureAt(f: Figure, t: number): string {
  const eased = 1 - (1 - Math.max(0, Math.min(1, t))) ** 3
  return writeFigure(f, f.value * eased)
}

/** Tiles whose figure has counted up already in this session. */
const counted = new Set<string>()

export function hasCounted(key: string): boolean {
  return counted.has(key)
}

export function markCounted(key: string): void {
  counted.add(key)
}

/** For tests. */
export function resetCounted(): void {
  counted.clear()
}

/**
 * The figure to show while `text` counts up, or null when the real figure
 * shows. It counts from nought the first time a tile (`id`, its label) shows
 * a figure above nought in the session, never under reduced motion; the real
 * figure lands after 600 ms, or after 750 ms when no animation frame comes.
 */
export function useCountUp(text: string, id: string): string | null {
  const figure = useMemo(() => readFigure(text), [text])
  const reduced = useReducedMotion()
  const [shown, setShown] = useState<string | null>(() => (figure && figure.value > 0 && !reduced && !hasCounted(id) ? figureAt(figure, 0) : null))
  const animating = shown !== null

  useEffect(() => {
    if (!animating || !figure) return
    markCounted(id)
    const start = performance.now()
    let frame = 0
    const finish = (): void => {
      cancelAnimationFrame(frame)
      clearTimeout(land)
      setShown(null)
    }
    const tick = (): void => {
      // The clock is read here, not taken from the frame, so every environment agrees.
      const t = (performance.now() - start) / 600
      if (t >= 1) {
        finish()
        return
      }
      setShown(figureAt(figure, t))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    // A hidden or minimised window gets no animation frames: the real figure always lands.
    const land = setTimeout(finish, 750)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(land)
    }
  }, [animating, figure, id])

  return shown
}
