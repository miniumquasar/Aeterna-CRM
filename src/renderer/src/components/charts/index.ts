/**
 * The one chart kit (GAP-UI-01): the charts every analytics screen shares
 * (`Charts.tsx`) and the arithmetic behind them (`scale.ts`). Screens and
 * tests import from here, `@renderer/components/charts`, and nowhere else.
 */
export { ColumnChart, FiguresTable, FiguresToggle, HeatTable, StackedBars, StackedColumns } from './Charts'
export type { ColumnDatum, HeatRow, StackedSeries } from './Charts'
export { compactNumber, compactPounds, contrastRatio, heatFill, heatStep, inkOn, luminance, monthTick, niceScale, peakIndex } from './scale'
