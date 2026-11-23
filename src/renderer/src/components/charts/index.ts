/**
 * The one chart kit (GAP-UI-01): the charts every analytics screen shares
 * and the arithmetic behind them. Screens and tests import from here,
 * `@renderer/components/charts`, and nowhere else, so the kit can move
 * into this folder (P3.47) without touching its callers again.
 */
export { ColumnChart, FiguresTable, FiguresToggle, HeatTable, StackedBars, StackedColumns } from '@renderer/screens/forecast/charts/Charts'
export type { ColumnDatum, HeatRow, StackedSeries } from '@renderer/screens/forecast/charts/Charts'
export { compactNumber, compactPounds, contrastRatio, heatFill, heatStep, inkOn, luminance, monthTick, niceScale, peakIndex } from '@renderer/screens/forecast/charts/scale'
