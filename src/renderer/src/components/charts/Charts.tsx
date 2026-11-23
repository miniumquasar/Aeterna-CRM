/**
 * The charts the analytics screens share, drawn the same way everywhere and
 * in the theme's own colours (useTheme().tokens): thin columns with rounded
 * tops on one baseline, hairline gridlines, muted axis text, one label on
 * the tallest column only, and a tooltip that leads with the value. Every
 * chart has its figures as a table too (FiguresToggle), so nothing is only
 * in a picture or behind a hover. A series meaning good or bad wears the
 * success or danger token; a single series wears the first chart colour;
 * ordered buckets wear the sequential ramp. On paper each series of a
 * stacked chart also wears its own texture (45°, 135°, crosshatch, dots;
 * PALETTES.md §8.9), so a pack printed on a mono laser still tells them
 * apart; on screen the textures are never used.
 */
import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useReducedMotion, useTheme } from '@renderer/theme'
import { cx } from '@renderer/lib/cx'
import { compactNumber, heatFill, heatStep, inkOn, monthTick, niceScale, peakIndex } from './scale'

export interface ColumnDatum {
  key: string
  /** "Nov 2026" */
  label: string
  value: number
}

interface TipProps {
  active?: boolean
  payload?: Array<{ payload?: ColumnDatum & Record<string, unknown>; dataKey?: string | number; value?: number; name?: string; color?: string }>
  format: (value: number) => string
  unit?: (value: number) => string
  /** For a stacked chart: the series to list, in order. */
  series?: ReadonlyArray<{ key: string; label: string; colour: string }>
}

/** The hovered column: its value first, then what it is; every series at once on a stacked chart. */
function TooltipBox({ active, payload, format, unit, series }: TipProps): JSX.Element | null {
  const d = active ? payload?.[0]?.payload : undefined
  if (!d) return null
  if (series) {
    return (
      <div className="glass-raised rounded-lg px-3 py-2 text-sm" role="presentation">
        <p className="text-xs text-fg-muted">{d.label}</p>
        <ul className="mt-1 space-y-0.5">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-2">
              <span className="inline-block h-0.5 w-3 rounded-full" style={{ backgroundColor: s.colour }} aria-hidden />
              <span className="font-medium text-fg tabular">{format(Number(d[s.key] ?? 0))}</span>
              <span className="text-fg-muted">{s.label}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  return (
    <div className="glass-raised rounded-lg px-3 py-2 text-sm" role="presentation">
      <p className="font-medium text-fg">
        {format(d.value)}
        {unit ? <span className="font-normal text-fg-muted"> {unit(d.value)}</span> : null}
      </p>
      <p className="text-xs text-fg-muted">{d.label}</p>
    </div>
  )
}

interface PeakLabelProps {
  x?: number | string
  y?: number | string
  width?: number | string
  value?: number | string
  index?: number
}

/** The theme's colours for chart chrome. */
function useChartInk(): { grid: string; baseline: string; muted: string; ink: string; series: string; hover: string } {
  const { tokens } = useTheme()
  return { grid: tokens.border, baseline: tokens.borderStrong, muted: tokens.textMuted, ink: tokens.text, series: tokens.chart[0], hover: tokens.accent2 }
}

/** The four print textures, in series order: 45° stripes, 135° stripes, crosshatch and dots; a fifth series starts again. */
const TEXTURES = [
  { rotate: 45, marks: ['M0,0V6'] },
  { rotate: 135, marks: ['M0,0V6'] },
  { rotate: 45, marks: ['M0,0V6', 'M0,0H6'] },
  { rotate: 45, marks: [] }
] as const

/** A pattern id prefix safe in an SVG id and in a CSS url(). */
function useTextureId(): string {
  return `chart-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
}

/** Each series' texture as the CSS variable the print sheet fills its bars and legend swatch with. */
function textureVars(id: string, count: number): CSSProperties {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`--chart-texture-${i}`, `url("#${id}-texture-${i}")`])) as CSSProperties
}

/**
 * The series' print textures: each the series' own colour, crossed by marks
 * that the print sheet draws in the paper colour. Kept out of the chart's
 * own SVG so they exist even before the chart has a size.
 */
function SeriesTextures({ id, series }: { id: string; series: readonly StackedSeries[] }): JSX.Element {
  return (
    <svg width={0} height={0} className="absolute" aria-hidden focusable="false" data-chart-textures>
      <defs>
        {series.map((s, i) => {
          const t = TEXTURES[i % TEXTURES.length]
          return (
            <pattern key={s.key} id={`${id}-texture-${i}`} data-series={s.key} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform={`rotate(${t.rotate})`}>
              <rect width={6} height={6} fill={s.colour} />
              {t.marks.map((d) => (
                <path key={d} d={d} className="chart-texture-mark" strokeWidth={2} />
              ))}
              {t.marks.length === 0 && <circle cx={3} cy={3} r={1.25} className="chart-texture-mark" />}
            </pattern>
          )
        })}
      </defs>
    </svg>
  )
}

/**
 * Columns over a run of months (or any ordered categories), single series.
 * `max` is the largest value the scale must hold (small multiples that must
 * compare pass the same one); otherwise the tallest column. `fill` colours
 * each column (an ordered bucket wears the sequential ramp); otherwise every
 * column wears the first chart colour.
 */
export function ColumnChart({
  data,
  format,
  unit,
  axisFormat = compactNumber,
  label,
  height = 220,
  max,
  fill,
  months = true,
  compact = false,
  testId
}: {
  data: readonly ColumnDatum[]
  format: (value: number) => string
  unit?: (value: number) => string
  axisFormat?: (value: number) => string
  /** What the chart shows, for screen readers. */
  label: string
  height?: number
  max?: number
  fill?: (index: number) => string
  /** Labels are "Oct 2026"-style months: the year shows on the first and on January. */
  months?: boolean
  /** A half-width chart: every other month is labelled, and only the first carries its year. */
  compact?: boolean
  testId?: string
}): JSX.Element {
  const reduced = useReducedMotion()
  const ink = useChartInk()
  const peak = peakIndex(data.map((d) => d.value))
  const scale = niceScale(max ?? Math.max(0, ...data.map((d) => d.value)))
  const rows = data.map((d, i) => ({ ...d, tick: months ? (compact ? (i === 0 ? monthTick(d.label, 0) : d.label.split(' ')[0]) : monthTick(d.label, i)) : d.label }))
  const interval = compact && data.length > 6 ? 1 : 0
  return (
    <figure className="m-0" data-testid={testId}>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 24, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
            <CartesianGrid vertical={false} stroke={ink.grid} />
            <XAxis dataKey="tick" interval={interval} tick={{ fill: ink.muted, fontSize: 11 }} tickLine={false} axisLine={{ stroke: ink.baseline }} />
            <YAxis domain={[0, scale.top]} ticks={scale.ticks} interval={0} allowDecimals={false} tickFormatter={(v: number) => axisFormat(v)} tick={{ fill: ink.muted, fontSize: 11 }} tickLine={false} axisLine={false} width={52} />
            <Tooltip cursor={{ fill: ink.grid }} content={<TooltipBox format={format} unit={unit} />} isAnimationActive={false} wrapperStyle={{ outline: 'none' }} />
            <Bar dataKey="value" fill={ink.series} activeBar={{ fill: ink.hover }} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={!reduced} animationDuration={450}>
              {fill && rows.map((r, i) => <Cell key={r.key} fill={fill(i)} />)}
              {peak >= 0 && (
                <LabelList
                  dataKey="value"
                  content={(p: PeakLabelProps) =>
                    p.index === peak ? (
                      <text x={Number(p.x) + Number(p.width) / 2} y={Number(p.y) - 8} textAnchor="middle" fill={ink.ink} fontSize={12}>
                        {format(Number(p.value))}
                      </text>
                    ) : null
                  }
                />
              )}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">{label}</figcaption>
    </figure>
  )
}

export interface StackedSeries {
  key: string
  label: string
  colour: string
}

/**
 * Horizontal bars, one per category, stacked from up to three series (a
 * legend names them). For "deadlines by kind of work: overdue and due".
 */
export function StackedBars({
  data,
  series,
  format,
  label,
  testId
}: {
  data: ReadonlyArray<{ key: string; label: string } & Record<string, string | number>>
  series: readonly StackedSeries[]
  format: (value: number) => string
  label: string
  testId?: string
}): JSX.Element {
  const reduced = useReducedMotion()
  const ink = useChartInk()
  const max = Math.max(0, ...data.map((d) => series.reduce((s, x) => s + Number(d[x.key] ?? 0), 0)))
  const scale = niceScale(max)
  const height = 48 + data.length * 30
  const textureId = useTextureId()
  return (
    <figure className="relative m-0" style={textureVars(textureId, series.length)} data-chart-textured data-testid={testId}>
      <SeriesTextures id={textureId} series={series} />
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={[...data]} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 0 }} barCategoryGap={8} accessibilityLayer>
            <CartesianGrid horizontal={false} stroke={ink.grid} />
            <XAxis type="number" domain={[0, scale.top]} ticks={scale.ticks} tickFormatter={(v: number) => compactNumber(v)} tick={{ fill: ink.muted, fontSize: 11 }} tickLine={false} axisLine={{ stroke: ink.baseline }} allowDecimals={false} />
            <YAxis type="category" dataKey="label" width={150} tick={{ fill: ink.ink, fontSize: 12 }} tickLine={false} axisLine={false} interval={0} />
            <Tooltip cursor={{ fill: ink.grid }} content={<TooltipBox format={format} series={series} />} isAnimationActive={false} wrapperStyle={{ outline: 'none' }} />
            {/* The swatch carries the identity; the words stay in the text colour, as every label does. */}
            <Legend verticalAlign="top" align="left" iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} formatter={(value: string) => <span style={{ color: ink.muted }}>{value}</span>} />
            {series.map((s, i) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.colour} className={`chart-series-${i}`} maxBarSize={18} radius={i === series.length - 1 ? [0, 4, 4, 0] : 0} isAnimationActive={!reduced} animationDuration={450} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">{label}</figcaption>
    </figure>
  )
}

/**
 * Columns over a run of months, stacked from up to three series (the first
 * series sits on the baseline; a legend names them). For Home's "open
 * deadlines by month: overdue under due". `onSelect` is called with the
 * chosen column's key, so a month can open its own screen.
 */
export function StackedColumns({
  data,
  series,
  format,
  label,
  height = 220,
  onSelect,
  testId
}: {
  data: ReadonlyArray<{ key: string; label: string } & Record<string, string | number>>
  series: readonly StackedSeries[]
  format: (value: number) => string
  /** What the chart shows, for screen readers. */
  label: string
  height?: number
  onSelect?: (key: string) => void
  testId?: string
}): JSX.Element {
  const reduced = useReducedMotion()
  const ink = useChartInk()
  const max = Math.max(0, ...data.map((d) => series.reduce((s, x) => s + Number(d[x.key] ?? 0), 0)))
  const scale = niceScale(max)
  const textureId = useTextureId()
  return (
    <figure className="relative m-0" style={textureVars(textureId, series.length)} data-chart-textured data-testid={testId}>
      <SeriesTextures id={textureId} series={series} />
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={[...data]}
            margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
            barCategoryGap="30%"
            accessibilityLayer
            onClick={(state) => {
              const key = (state?.activePayload?.[0]?.payload as { key?: string } | undefined)?.key
              if (onSelect && key) onSelect(key)
            }}
          >
            <CartesianGrid vertical={false} stroke={ink.grid} />
            <XAxis dataKey="label" interval={0} tick={{ fill: ink.muted, fontSize: 11 }} tickLine={false} axisLine={{ stroke: ink.baseline }} />
            <YAxis domain={[0, scale.top]} ticks={scale.ticks} interval={0} allowDecimals={false} tickFormatter={(v: number) => compactNumber(v)} tick={{ fill: ink.muted, fontSize: 11 }} tickLine={false} axisLine={false} width={40} />
            <Tooltip cursor={{ fill: ink.grid }} content={<TooltipBox format={format} series={[...series].reverse()} />} isAnimationActive={false} wrapperStyle={{ outline: 'none' }} />
            <Legend verticalAlign="top" align="left" iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} formatter={(value: string) => <span style={{ color: ink.muted }}>{value}</span>} />
            {series.map((s, i) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.colour} maxBarSize={22} radius={i === series.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={!reduced} animationDuration={450} className={cx(`chart-series-${i}`, onSelect && 'cursor-pointer')} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">{label}</figcaption>
    </figure>
  )
}

/** "Show the figures": the chart's numbers as a table, under it. */
export function FiguresToggle({ children, label = 'figures' }: { children: ReactNode; label?: string }): JSX.Element {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="mt-2" data-print="hide">
      <button type="button" className="rounded text-xs text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {open ? `Hide the ${label}` : `Show the ${label}`}
      </button>
      <div id={id} hidden={!open} className="mt-2">
        {open && children}
      </div>
    </div>
  )
}

/** A plain table of a chart's figures: a label column and one or more figure columns. */
export function FiguresTable({ head, rows }: { head: readonly string[]; rows: ReadonlyArray<readonly string[]> }): JSX.Element {
  return (
    <table className="w-full max-w-lg text-xs">
      <thead className="text-fg-muted">
        <tr>
          {head.map((h, i) => (
            <th key={h} scope="col" className={cx('py-1 font-medium', i === 0 ? 'text-left' : 'text-right')}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r[0]} className="border-t border-line/60">
            <th scope="row" className="py-1 text-left font-normal text-fg-muted">
              {r[0]}
            </th>
            {r.slice(1).map((c, i) => (
              <td key={i} className="py-1 text-right tabular text-fg">
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export interface HeatRow {
  key: string
  label: string
  overdue: number
  byMonth: readonly number[]
  total: number
}

/** The five heat steps, few to many. */
function HeatScale(): JSX.Element {
  const { tokens, mode } = useTheme()
  return (
    <div className="flex items-center gap-1.5 text-[11px] text-fg-muted" aria-hidden>
      <span>Fewer</span>
      {[1, 2, 3, 4, 5].map((step) => (
        <span key={step} className="h-2.5 w-5 rounded-[3px]" style={{ backgroundColor: heatFill(step, tokens.chartSequential, mode) ?? undefined }} />
      ))}
      <span>More</span>
    </div>
  )
}

/**
 * A table whose month cells are shaded by how many fall due (one hue, light
 * to dark). Overdue ones sit in their own column with a warning sign, never
 * on the same scale as the months.
 */
export function HeatTable({ rows, months, rowHeader, caption, testId }: { rows: readonly HeatRow[]; months: ReadonlyArray<{ key: string; label: string }>; rowHeader: string; caption: string; testId?: string }): JSX.Element {
  const { tokens, mode } = useTheme()
  const max = Math.max(0, ...rows.flatMap((r) => r.byMonth))
  return (
    <div className="space-y-2" data-testid={testId}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] table-fixed border-separate border-spacing-[2px] text-xs">
          <caption className="sr-only">{caption}</caption>
          <colgroup>
            <col className="w-52" />
            <col className="w-20" />
            {months.map((m) => (
              <col key={m.key} />
            ))}
            <col className="w-14" />
          </colgroup>
          <thead>
            <tr className="text-fg-muted">
              <th scope="col" className="px-2 py-1 text-left align-bottom font-medium">
                {rowHeader}
              </th>
              <th scope="col" className="px-2 py-1 text-right align-bottom font-medium">
                Overdue
              </th>
              {months.map((m, i) => {
                // The month on one line, and the year under the first month and each January, so narrow columns never cut it off.
                const [month, year] = m.label.split(' ')
                return (
                  <th key={m.key} scope="col" className="px-1 py-1 text-center align-bottom font-medium" title={m.label}>
                    {(i === 0 || month === 'Jan') && <span className="block text-[10px] font-normal text-fg-subtle">{year}</span>}
                    {month}
                  </th>
                )
              })}
              <th scope="col" className="px-2 py-1 text-right align-bottom font-medium">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row" className="truncate px-2 py-1 text-left font-normal text-fg" title={r.label}>
                  {r.label}
                </th>
                <td className="px-2 py-1 text-right tabular">
                  {r.overdue ? (
                    <span className="inline-flex items-center gap-1 font-medium text-danger">
                      <TriangleAlert size={11} aria-hidden />
                      {r.overdue}
                    </span>
                  ) : (
                    <span className="text-fg-subtle">0</span>
                  )}
                </td>
                {r.byMonth.map((n, i) => {
                  const fill = heatFill(heatStep(n, max), tokens.chartSequential, mode)
                  return (
                    <td key={months[i]?.key ?? i} className={cx('h-8 rounded-[4px] px-1 text-center tabular', !fill && 'bg-surface-sunken/60 text-fg-subtle')} style={fill ? { backgroundColor: fill, color: inkOn(fill, [tokens.text, tokens.window]) } : undefined} title={`${r.label}, ${months[i]?.label ?? ''}: ${n}`}>
                      {n || ''}
                    </td>
                  )
                })}
                <td className="px-2 py-1 text-right tabular text-fg">{r.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <HeatScale />
    </div>
  )
}
