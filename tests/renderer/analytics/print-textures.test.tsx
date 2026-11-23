// @vitest-environment jsdom
/**
 * The chart kit's print textures (P3.48, GAP-UI-12): each series of a stacked
 * chart gets its own pattern in its own colour, named by a CSS variable on the
 * figure, and its bars carry the class the print sheet (styles/print.css,
 * under @media print only) fills from it.
 * Made-up data only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
import { StackedBars, StackedColumns, type StackedSeries } from '@renderer/components/charts'
import { renderWithApp } from '../clients/kit'

window.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof window.ResizeObserver

afterEach(() => cleanup())

const SERIES: StackedSeries[] = [
  { key: 'overdue', label: 'Overdue', colour: '#aa0000' },
  { key: 'due', label: 'Due', colour: '#00aa00' },
  { key: 'later', label: 'Later', colour: '#0000aa' }
]
const DATA = [{ key: 'vat', label: 'VAT returns', overdue: 2, due: 3, later: 1 }]

function textures(figure: HTMLElement): SVGPatternElement[] {
  return [...figure.querySelectorAll('[data-chart-textures] pattern')] as SVGPatternElement[]
}

describe('print textures', () => {
  it.each([
    ['StackedBars', <StackedBars key="b" data={DATA} series={SERIES} format={String} label="By kind" testId="chart" />],
    ['StackedColumns', <StackedColumns key="c" data={DATA} series={SERIES} format={String} label="By month" testId="chart" />]
  ])('%s gives every series its own texture in its own colour', (_name, chart) => {
    renderWithApp(chart)
    const figure = screen.getByTestId('chart')
    const patterns = textures(figure)
    expect(patterns.map((p) => p.getAttribute('data-series'))).toEqual(['overdue', 'due', 'later'])
    expect(patterns.map((p) => p.querySelector('rect')?.getAttribute('fill'))).toEqual(['#aa0000', '#00aa00', '#0000aa'])
    // Distinct textures: no two series share their angle and marks.
    const shapes = patterns.map((p) => `${p.getAttribute('patternTransform')}|${[...p.querySelectorAll('.chart-texture-mark')].map((m) => m.outerHTML).join('')}`)
    expect(new Set(shapes).size).toBe(SERIES.length)
    expect(new Set(patterns.map((p) => p.id)).size).toBe(SERIES.length)
    expect(figure.hasAttribute('data-chart-textured')).toBe(true)
    patterns.forEach((p, i) => expect(figure.style.getPropertyValue(`--chart-texture-${i}`)).toBe(`url("#${p.id}")`))
  })

  it('keeps two charts’ textures apart', () => {
    renderWithApp(
      <>
        <StackedBars data={DATA} series={SERIES} format={String} label="One" testId="one" />
        <StackedBars data={DATA} series={SERIES} format={String} label="Two" testId="two" />
      </>
    )
    const one = textures(screen.getByTestId('one')).map((p) => p.id)
    const two = textures(screen.getByTestId('two')).map((p) => p.id)
    expect(one.filter((id) => two.includes(id))).toEqual([])
  })
})
