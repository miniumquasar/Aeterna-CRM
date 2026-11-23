/**
 * Forecast: where the work falls in the months ahead, and the money with it —
 * deadlines by month, by kind of work and by person; tasks and work in
 * progress; the billing the recorded fees add up to; money received and
 * falling due; and the assistant's briefing when it is available. One row
 * of choices at the top (whose work, how many months) scopes everything
 * below it. Owned by the analytics domain.
 */
import { useState, type ReactNode } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { CalendarRange, ChartColumn, ClipboardList, Coins, Hourglass, Landmark, TrendingUp, TriangleAlert, Users } from 'lucide-react'
import { FORECAST_MONTH_CHOICES, type ForecastMonths, type ForecastWhose } from '@shared/contracts/analytics'
import { Amount, EmptyState, GlassButton, GlassCard, LoadProblem, PageHeader, Segmented, Select, StatTile } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatAmountText, formatCount, formatDate, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { AssistantBriefing } from '@renderer/screens/assistant/AssistantBriefing'
import { ColumnChart, compactPounds, FiguresTable, FiguresToggle, HeatTable } from '@renderer/components/charts'
import { headline, kindRows, personRows, sum, whoseOptions } from './words'

const MONTH_OPTIONS = FORECAST_MONTH_CHOICES.map((m) => ({ value: String(m) as `${ForecastMonths}`, label: `${m} months` }))

function Figure({ label, value, tone = 'neutral' }: { label: string; value: ReactNode; tone?: 'neutral' | 'danger' }): JSX.Element {
  return (
    <div>
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className={cx('text-lg font-medium', tone === 'danger' ? 'text-danger' : 'text-fg')}>{value}</dd>
    </div>
  )
}

/** A gap in the records, with the way to fill it. */
function Gap({ text, action, onClick }: { text: string; action: string; onClick: () => void }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-sunken/60 px-4 py-3">
      <p className="max-w-prose flex-1 text-sm text-fg-muted">{text}</p>
      <GlassButton size="sm" onClick={onClick}>
        {action}
      </GlassButton>
    </div>
  )
}

export default function ForecastScreen(): JSX.Element {
  const actor = useActor()
  const [whose, setWhose] = useState<ForecastWhose>('everyone')
  const [months, setMonths] = useState<ForecastMonths>(12)
  const query = useApiQuery('forecast.get', { whose, months }, { placeholderData: keepPreviousData })
  const f = query.data

  const header = (
    <PageHeader title="Forecast" subtitle={f?.scope === 'own' ? 'Your clients’ months ahead: deadlines, tasks and money owed' : 'Deadlines, work and money in the months ahead, from the records in the app'} icon={TrendingUp}>
      <div className="flex flex-wrap items-end gap-3" data-print="hide">
        <Select aria-label="Whose work" value={whose} onChange={setWhose} options={whoseOptions(actor?.role, actor ? { id: actor.id, name: actor.name } : null, f?.people ?? [])} className="w-60" />
        <Segmented label="Months ahead" value={String(months) as `${ForecastMonths}`} onChange={(v) => setMonths(Number(v) as ForecastMonths)} options={MONTH_OPTIONS} size="sm" />
      </div>
    </PageHeader>
  )

  if (query.isError && !f) {
    return (
      <>
        {header}
        <LoadProblem title="The forecast couldn’t be worked out" error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </>
    )
  }
  if (!f) {
    return (
      <>
        {header}
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {['Overdue now', 'Due ahead', 'Busiest month', 'Owed to the practice'].map((label) => (
            <StatTile key={label} label={label} value="" loading />
          ))}
        </div>
      </>
    )
  }

  const w = f.workload
  const named = w.byPerson.some((p) => p.person !== null)
  const tasksAhead = sum(w.tasks.byMonth)
  const feesAhead = sum(f.fees.byMonth)
  const received = f.cash.received.map((r) => ({ key: r.key, label: r.label, value: r.pence }))
  const due = f.months.map((m, i) => ({ key: m.key, label: m.label, value: f.cash.expectedByMonth[i] ?? 0 }))
  // The two money charts are read side by side, so they share one scale.
  const cashTop = Math.max(100, ...received.map((r) => r.value), ...due.map((d) => d.value))
  const note = (code: string): string | null => f.notes.find((n) => n.code === code)?.text ?? null
  const monthData = (values: readonly number[]): Array<{ key: string; label: string; value: number }> => f.months.map((m, i) => ({ key: m.key, label: m.label, value: values[i] ?? 0 }))

  return (
    <>
      {header}
      {/* While new figures load, the old ones stay, dimmed: no jump, no flash. */}
      <div className={cx('flex flex-col gap-[var(--gap-section)] transition-opacity duration-200', query.isFetching && query.isPlaceholderData ? 'opacity-60' : 'opacity-100')} aria-busy={query.isFetching && query.isPlaceholderData}>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="forecast-headline">
          {headline(f).map((t) => (
            <StatTile key={t.key} label={t.label} value={t.pence !== undefined ? <Amount pence={t.pence} whole /> : t.value} hint={t.detail} tone={t.tone} icon={t.key === 'overdue' ? TriangleAlert : t.key === 'ahead' ? CalendarRange : t.key === 'busiest' ? ChartColumn : Coins} />
          ))}
        </div>

        <AssistantBriefing subject={{ kind: 'forecast' }} />

        <GlassCard as="section" title="Deadlines falling due, by month" subtitle="Open deadlines in the month they fall due. Those already overdue are counted above, not here." data-testid="forecast-deadlines">
          {sum(w.byMonth) ? (
            <>
              <ColumnChart data={monthData(w.byMonth)} format={(v) => v.toLocaleString('en-GB')} unit={(v) => (v === 1 ? 'deadline' : 'deadlines')} label={`Deadlines falling due in each of the next ${f.months.length} months`} testId="forecast-deadlines-chart" />
              <FiguresToggle>
                <FiguresTable head={['Month', 'Deadlines']} rows={f.months.map((m, i) => [m.label, w.byMonth[i].toLocaleString('en-GB')])} />
              </FiguresToggle>
            </>
          ) : (
            <EmptyState size="sm" tone="success" icon={CalendarRange} title="Nothing falls due in these months" body={w.overdue ? 'Only the overdue deadlines counted above remain.' : 'Deadlines are worked out from each client’s services and dates; add services on a client’s file and they appear here.'} action={<GlassButton size="sm" onClick={() => navigate('deadlines')}>Open Deadlines</GlassButton>} />
          )}
        </GlassCard>

        {w.byKind.length > 0 && (
          <GlassCard as="section" title="What falls due, by kind of work" subtitle="Each cell is how many fall due that month: the darker the cell, the more. Overdue ones sit in their own column." data-testid="forecast-kinds">
            <HeatTable rows={kindRows(f)} months={f.months} rowHeader="Kind of work" caption="Deadlines by kind of work and month" testId="forecast-kinds-table" />
          </GlassCard>
        )}

        {f.scope === 'practice' && (
          <GlassCard as="section" title="Who has what, by month" subtitle="Deadlines by the person they are with." data-testid="forecast-people">
            {named ? (
              <HeatTable rows={personRows(f)} months={f.months} rowHeader="Person" caption="Deadlines by person and month" testId="forecast-people-table" />
            ) : w.byPerson.length ? (
              <Gap text={note('unassigned') ?? 'None of these deadlines is assigned to anyone yet.'} action="Open Clients" onClick={() => navigate('clients')} />
            ) : (
              <p className="text-sm text-fg-muted">No deadlines in view for this choice.</p>
            )}
          </GlassCard>
        )}

        <div className="grid gap-[var(--gap-section)] xl:grid-cols-2">
          <GlassCard as="section" title="Tasks" subtitle={f.scope === 'own' ? 'Open tasks for your clients, and tasks given to you.' : 'Open tasks, by when they are due.'} actions={<GlassButton size="sm" variant="ghost" icon={ClipboardList} onClick={() => navigate('tasks')}>Open Tasks</GlassButton>} data-testid="forecast-tasks">
            {w.tasks.open ? (
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                <Figure label="Overdue" value={formatCount(w.tasks.overdue)} tone={w.tasks.overdue > 0 ? 'danger' : 'neutral'} />
                <Figure label="Due this month" value={formatCount(w.tasks.byMonth[0] ?? 0)} />
                <Figure label="Due later" value={formatCount(tasksAhead - (w.tasks.byMonth[0] ?? 0))} />
                <Figure label="No due date" value={formatCount(w.tasks.undated)} />
              </dl>
            ) : (
              <p className="text-sm text-fg-muted">No open tasks.</p>
            )}
          </GlassCard>

          <GlassCard as="section" title="Work in progress" subtitle="Billable work not yet on an invoice, by the person who did it." actions={<GlassButton size="sm" variant="ghost" icon={Hourglass} onClick={() => navigate('wip')}>Open Work in progress</GlassButton>} data-testid="forecast-wip">
            {w.wip.entries ? (
              <div className="space-y-3">
                <p className="text-sm text-fg">
                  <Amount pence={w.wip.unbilledPence} /> <span className="text-fg-muted">across {plural(w.wip.entries, 'entry', 'entries')} for {plural(w.wip.clients, 'client')}{w.wip.oldest ? `, the oldest from ${formatDate(w.wip.oldest)}` : ''}.</span>
                </p>
                <table className="w-full text-sm">
                  <caption className="sr-only">Unbilled work by person</caption>
                  <thead className="text-xs text-fg-muted">
                    <tr>
                      <th scope="col" className="py-1 text-left font-medium">
                        Person
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        Entries
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        Value
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        Oldest
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {w.wip.byPerson.map((j) => (
                      <tr key={j.person?.id ?? 'nobody'} className="hairline border-t">
                        <th scope="row" className="py-1.5 text-left font-normal text-fg">
                          {j.person?.name ?? 'Nobody yet'}
                        </th>
                        <td className="py-1.5 text-right tabular text-fg">{formatCount(j.entries)}</td>
                        <td className="py-1.5 text-right">
                          <Amount pence={j.pence} />
                        </td>
                        <td className="py-1.5 text-right tabular text-fg-muted">{formatDate(j.oldest)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-fg-muted">Nothing is waiting to be billed.</p>
            )}
          </GlassCard>
        </div>

        <GlassCard as="section" title="Billing expected, by month" subtitle="What the fees recorded on clients’ services add up to in each month, by how often each is billed." data-testid="forecast-fees">
          {f.fees.clientsWithFees === 0 ? (
            <Gap text={note('no_fees') ?? 'No fees are recorded yet.'} action="Open Clients" onClick={() => navigate('clients')} />
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-fg">
                Recurring fees come to {formatAmountText(f.fees.annualPence, { whole: true })} a year. <span className="text-fg-muted">{plural(f.fees.clientsWithFees, 'client')} {f.fees.clientsWithFees === 1 ? 'has' : 'have'} a fee recorded{f.fees.clientsWithout ? `; ${plural(f.fees.clientsWithout, 'live client')} ${f.fees.clientsWithout === 1 ? 'has' : 'have'} none` : ''}.{f.fees.oneOffPence ? ` One-off fees in these months: ${formatAmountText(f.fees.oneOffPence, { whole: true })}.` : ''}</span>
              </p>
              {feesAhead > 0 && (
                <>
                  <ColumnChart data={monthData(f.fees.byMonth)} format={(v) => formatAmountText(v, { whole: true })} axisFormat={compactPounds} label="Billing expected in each month" testId="forecast-fees-chart" />
                  <FiguresToggle>
                    <FiguresTable head={['Month', 'Expected']} rows={f.months.map((m, i) => [m.label, formatAmountText(f.fees.byMonth[i])])} />
                  </FiguresToggle>
                </>
              )}
              {f.fees.spreadEvenly > 0 && (
                <p className="text-xs text-fg-muted">
                  {plural(f.fees.spreadEvenly, 'fee')} {f.fees.spreadEvenly === 1 ? 'has' : 'have'} no start date, so {f.fees.spreadEvenly === 1 ? 'it is' : 'they are'} spread evenly over the year.
                </p>
              )}
              {note('unscheduled_fees') && <p className="text-xs text-fg-muted">{note('unscheduled_fees')}</p>}
            </div>
          )}
        </GlassCard>

        <GlassCard as="section" title="Money in" subtitle="What was received in each month so far, and what invoices still owe by the month they fall due. Both charts use the same scale, worked out as in Billing." actions={<GlassButton size="sm" variant="ghost" icon={Landmark} onClick={() => navigate('billing', { tab: 'owed' })}>Open Billing</GlassButton>} data-testid="forecast-cash">
          {f.cash.invoices === 0 ? (
            <Gap text={note('no_invoices') ?? 'No invoices yet.'} action="Open Billing" onClick={() => navigate('billing')} />
          ) : (
            <div className="space-y-5">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                <Figure label="Owed now" value={<Amount pence={f.cash.owedPence} />} />
                <Figure label="Of it overdue" value={<Amount pence={f.cash.overduePence} />} tone={f.cash.overduePence > 0 ? 'danger' : 'neutral'} />
                <Figure label="Held as credit" value={<Amount pence={f.cash.creditPence} />} />
                <Figure label="Owed with no due date" value={<Amount pence={f.cash.undatedPence} />} />
              </dl>
              <div className="grid gap-6 lg:grid-cols-2">
                <div>
                  <h3 className="text-xs font-medium text-fg-muted">Received, by month</h3>
                  <ColumnChart data={received} format={(v) => formatAmountText(v, { whole: true })} axisFormat={compactPounds} max={cashTop} label="Money received in each of the past months" height={200} compact testId="forecast-received-chart" />
                  <FiguresToggle>
                    <FiguresTable head={['Month', 'Received']} rows={received.map((r) => [r.label, formatAmountText(r.value)])} />
                  </FiguresToggle>
                </div>
                <div>
                  <h3 className="text-xs font-medium text-fg-muted">Falling due, by month</h3>
                  <ColumnChart data={due} format={(v) => formatAmountText(v, { whole: true })} axisFormat={compactPounds} max={cashTop} label="Money owed on invoices, by the month it falls due" height={200} compact testId="forecast-due-chart" />
                  <FiguresToggle>
                    <FiguresTable head={['Month', 'Falling due']} rows={due.map((d) => [d.label, formatAmountText(d.value)])} />
                  </FiguresToggle>
                </div>
              </div>
            </div>
          )}
        </GlassCard>

        {f.scope === 'practice' && f.people.length === 0 && (
          <p className="flex items-center gap-2 text-[13px] text-fg-muted">
            <Users size={14} aria-hidden /> Add people in Settings → People to see who is busy when.
          </p>
        )}
      </div>
    </>
  )
}
