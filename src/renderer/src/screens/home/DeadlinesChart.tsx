/**
 * Open deadlines by month: the next twelve months as thin stacked columns —
 * due (the theme's first chart colour) over overdue (the danger token,
 * counted against this month). A legend names the two series, a tooltip
 * gives each month's figures, and a table twin holds the same numbers for
 * anyone who prefers them written down. Colours come from the theme's
 * validated chart tokens, so both modes read.
 */
import { useId, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from 'recharts'
import { Table2, ChartColumn } from 'lucide-react'
import type { MonthBucket } from '@shared/contracts/insights'
import { GlassButton } from '@renderer/components/ui'
import { formatCount, plural } from '@renderer/lib/format'
import { useReducedMotion, useTheme } from '@renderer/theme'

export interface DeadlinesChartProps {
  months: MonthBucket[]
  onOpenMonth?: (bucket: MonthBucket) => void
}

function Tip({ active, payload }: TooltipProps<number, string>): JSX.Element | null {
  const b = payload?.[0]?.payload as MonthBucket | undefined
  if (!active || !b) return null
  const total = b.due + b.overdue
  return (
    <div className="glass-raised rounded-xl px-3 py-2 text-[13px] shadow-lg" role="status">
      <p className="font-semibold text-fg">{b.label}</p>
      <p className="text-fg-muted">{total ? `${plural(total, 'deadline')}${b.overdue ? `, ${formatCount(b.overdue)} overdue` : ''}${b.mine ? ` · ${formatCount(b.mine)} yours` : ''}` : 'Nothing open'}</p>
    </div>
  )
}

/** The axis shows the month alone ('Jan'); the year is in the tooltip and the table. */
export const axisLabel = (label: string): string => label.split(' ')[0]

export function DeadlinesChart({ months, onOpenMonth }: DeadlinesChartProps): JSX.Element {
  const { tokens, mode } = useTheme()
  const reduced = useReducedMotion()
  const [asTable, setAsTable] = useState(false)
  const id = useId()
  const due = tokens.chart[0]
  const overdue = tokens.danger
  const grid = mode === 'night' ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.08)'
  const peak = Math.max(1, ...months.map((m) => m.due + m.overdue))
  const hasOverdue = months.some((m) => m.overdue > 0)
  const title = `Open deadlines by month: ${months.map((m) => `${m.label} ${m.due + m.overdue}`).join(', ')}`

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <ul className="flex flex-wrap items-center gap-4 text-xs text-fg-muted" aria-label="Series">
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: due }} aria-hidden />
            Due in the month
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: overdue }} aria-hidden />
            Overdue (counted against this month)
          </li>
        </ul>
        <GlassButton size="sm" variant="ghost" icon={asTable ? ChartColumn : Table2} onClick={() => setAsTable((v) => !v)} aria-pressed={asTable} data-print="hide">
          {asTable ? 'Show the chart' : 'Show as a table'}
        </GlassButton>
      </div>
      {asTable ? (
        <table className="w-full text-[13px]" aria-label="Open deadlines by month">
          <thead>
            <tr className="text-left text-xs text-fg-muted">
              <th scope="col" className="py-1 font-medium">
                Month
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Due
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Overdue
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Yours
              </th>
            </tr>
          </thead>
          <tbody className="tabular">
            {months.map((m) => (
              <tr key={m.month} className="hairline border-t">
                <th scope="row" className="py-1 text-left font-normal text-fg">
                  {m.label}
                </th>
                <td className="py-1 text-right text-fg">{formatCount(m.due)}</td>
                <td className="py-1 text-right text-fg">{formatCount(m.overdue)}</td>
                <td className="py-1 text-right text-fg">{formatCount(m.mine)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <figure aria-labelledby={`${id}-title`} className="h-[220px] w-full">
          <figcaption id={`${id}-title`} className="sr-only">
            {title}
          </figcaption>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={months} margin={{ top: 8, right: 4, bottom: 0, left: -18 }} barCategoryGap="30%" onClick={(s) => onOpenMonth && s?.activePayload?.[0] && onOpenMonth(s.activePayload[0].payload as MonthBucket)}>
              <CartesianGrid vertical={false} stroke={grid} strokeWidth={1} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: tokens.textMuted }} axisLine={{ stroke: grid }} tickLine={false} interval={0} tickFormatter={axisLabel} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: tokens.textMuted }} axisLine={false} tickLine={false} domain={[0, peak < 4 ? 4 : 'auto']} width={40} />
              <Tooltip content={<Tip />} cursor={{ fill: grid }} isAnimationActive={false} />
              <Bar dataKey="overdue" name="Overdue" stackId="a" fill={overdue} maxBarSize={22} isAnimationActive={!reduced} radius={hasOverdue ? [0, 0, 0, 0] : [4, 4, 0, 0]} />
              <Bar dataKey="due" name="Due in the month" stackId="a" fill={due} maxBarSize={22} isAnimationActive={!reduced} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </figure>
      )}
    </div>
  )
}
