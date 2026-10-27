/**
 * Reports: the practice report — clients, deadlines, money owed, open work
 * and compliance, real figures only, the same ones Home, Deadlines, Billing
 * and HMRC & AML show — and Export PDF, which saves the report naming the
 * licensed firm on every page. Staff see their own clients. Owned by the
 * analytics domain.
 */
import { CalendarClock, ChartColumn, FileDown, Landmark, ShieldCheck, Users, Wallet } from 'lucide-react'
import { RISK_POINTS } from '@shared/contracts/analytics'
import { formatPence } from '@shared/domain/money'
import { Amount, EmptyState, GlassBadge, GlassButton, GlassCard, LoadProblem, PageHeader, Reference, StatTile, toast } from '@renderer/components/ui'
import { errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useTheme } from '@renderer/theme'
import { ColumnChart, FiguresTable, FiguresToggle, StackedBars } from '@renderer/screens/forecast/charts/Charts'
import { compactPounds, heatFill } from '@renderer/screens/forecast/charts/scale'

/** A heading-and-figure line in a card. */
function Line({ label, children, tone = 'neutral' }: { label: string; children: React.ReactNode; tone?: 'neutral' | 'danger' }): JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-line/60 py-1.5 text-sm first:border-t-0">
      <dt className="text-fg-muted">{label}</dt>
      <dd className={cx('tabular', tone === 'danger' ? 'font-medium text-danger' : 'text-fg')}>{children}</dd>
    </div>
  )
}

export default function ReportsScreen(): JSX.Element {
  const { tokens, mode } = useTheme()
  const report = useApiQuery('reports.practice', undefined)
  const exportPdf = useApiMutation('reports.exportPdf')
  const r = report.data

  const save = (): void =>
    exportPdf.mutate(undefined, {
      onSuccess: (x) => {
        if (x.saved) toast.success('Practice report saved as a PDF', { description: x.path ?? undefined, durationMs: 9000 })
      },
      onError: (e) => toast.error('The report couldn’t be saved', { description: errorMessage(e) })
    })

  const header = (
    <PageHeader
      title="Reports"
      icon={ChartColumn}
      subtitle={r ? `${r.scope === 'own' ? 'The clients assigned to you' : 'The whole practice'} on ${formatDate(r.today, 'long')} · ${r.licensedTo ? `licensed to ${r.licensedTo}` : 'free trial copy'}` : 'The practice report, ready to export'}
      actions={
        <GlassButton variant="primary" icon={FileDown} loading={exportPdf.isPending} disabled={!r} onClick={save} data-print="hide">
          Export PDF…
        </GlassButton>
      }
    />
  )

  if (report.isError && !r) {
    return (
      <>
        {header}
        <LoadProblem title="The report couldn’t be worked out" error={report.error} onRetry={() => void report.refetch()} retrying={report.isFetching} />
      </>
    )
  }

  const tiles = (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <StatTile label="Clients" value={formatCount(r?.clients.live ?? 0, '0')} hint={r && r.clients.noLonger ? `and ${plural(r.clients.noLonger, 'client')} the practice no longer acts for` : 'the practice acts for now'} icon={Users} loading={!r} onClick={() => navigate('clients')} />
      <StatTile label="Deadlines overdue" value={formatCount(r?.deadlines.overdue ?? 0, '0')} hint={r ? `${formatCount(r.deadlines.within30)} due in the next 30 days` : undefined} icon={CalendarClock} tone={(r?.deadlines.overdue ?? 0) > 0 ? 'danger' : 'success'} loading={!r} onClick={() => navigate('deadlines', { due: 'overdue' })} />
      <StatTile label="Owed to the practice" value={r ? formatPence(r.money.owedPence) : ''} hint={r ? (r.money.overduePence ? `${formatPence(r.money.overduePence)} overdue` : 'Nothing overdue') : undefined} icon={Wallet} tone={(r?.money.overduePence ?? 0) > 0 ? 'warning' : 'neutral'} loading={!r} onClick={() => navigate('billing', { tab: 'owed' })} />
      <StatTile label="Tasks overdue" value={formatCount(r?.work.overdueTasks ?? 0, '0')} hint={r ? `${formatCount(r.work.openTasks)} open · ${plural(r.work.unbilledEntries, 'entry', 'entries')} of unbilled work` : undefined} icon={ChartColumn} tone={(r?.work.overdueTasks ?? 0) > 0 ? 'danger' : 'neutral'} loading={!r} onClick={() => navigate('tasks')} />
    </div>
  )

  if (!r) {
    return (
      <>
        {header}
        {tiles}
      </>
    )
  }

  const kinds = r.deadlines.byKind.map((d) => ({ key: d.kind, label: d.label, overdue: d.overdue, due: d.within90 }))
  const aged = r.money.aged.map((b) => ({ key: b.key, label: b.label, value: b.pence }))
  const largestStatus = Math.max(1, ...r.clients.byStatus.map((s) => s.count))
  const largestType = Math.max(1, ...r.clients.byType.map((s) => s.count))

  return (
    <>
      {header}
      <div className="flex flex-col gap-[var(--gap-section)]">
        {tiles}
        <div className="grid gap-[var(--gap-section)] xl:grid-cols-2">
          <GlassCard as="section" title="Deadlines: overdue and the next 90 days" subtitle="The open deadlines Home and Deadlines count, by kind of work." actions={<GlassButton size="sm" variant="ghost" onClick={() => navigate('deadlines')}>Open Deadlines</GlassButton>}>
            {kinds.length ? (
              <>
                <StackedBars
                  data={kinds}
                  series={[
                    { key: 'overdue', label: 'Overdue', colour: tokens.danger },
                    { key: 'due', label: 'Due in 90 days', colour: tokens.chart[1] }
                  ]}
                  format={(v) => v.toLocaleString('en-GB')}
                  label="Deadlines overdue and due in the next 90 days, by kind of work"
                  testId="reports-deadlines-chart"
                />
                <FiguresToggle>
                  <FiguresTable head={['Kind of work', 'Overdue', '30 days', '90 days']} rows={r.deadlines.byKind.map((d) => [d.label, formatCount(d.overdue), formatCount(d.within30), formatCount(d.within90)])} />
                </FiguresToggle>
              </>
            ) : (
              <EmptyState size="sm" tone="success" icon={CalendarClock} title="Nothing overdue or due in 90 days" body="Deadlines are worked out from each client’s services and dates." />
            )}
          </GlassCard>

          <GlassCard as="section" title="What clients owe, by days past due" subtitle="Worked out as in Billing: paid counts as settled, credit notes and receipts come off the oldest invoices first." actions={<GlassButton size="sm" variant="ghost" onClick={() => navigate('billing', { tab: 'owed' })}>Open Billing</GlassButton>}>
            {r.money.owedPence > 0 ? (
              <>
                <ColumnChart data={aged} months={false} format={(v) => formatPence(v)} axisFormat={compactPounds} fill={(i) => heatFill(i + 1, tokens.chartSequential, mode) ?? tokens.chart[0]} label="Money owed by how many days past due" height={200} testId="reports-aged-chart" />
                <FiguresToggle>
                  <FiguresTable head={['Days past due', 'Owed']} rows={r.money.aged.map((b) => [b.label, formatPence(b.pence)])} />
                </FiguresToggle>
              </>
            ) : (
              <EmptyState size="sm" tone="success" icon={Wallet} title="No client owes anything" body="Invoices and money received are recorded in Billing." />
            )}
            <dl className="mt-4">
              <Line label="Invoiced">
                <Amount pence={r.money.invoicedPence} />
              </Line>
              <Line label="Received">
                <Amount pence={r.money.receivedPence} />
              </Line>
              <Line label="Owed">
                <Amount pence={r.money.owedPence} />
              </Line>
              <Line label="Of which overdue" tone={r.money.overduePence > 0 ? 'danger' : 'neutral'}>
                <Amount pence={r.money.overduePence} />
              </Line>
              <Line label="Held as credit">
                <Amount pence={r.money.creditPence} />
              </Line>
              <Line label="Work not yet billed">
                <Amount pence={r.money.unbilledWipPence} />
              </Line>
            </dl>
          </GlassCard>

          <GlassCard as="section" title="Clients owing the most" subtitle={`${plural(r.money.clientsOwing, 'client')} ${r.money.clientsOwing === 1 ? 'owes' : 'owe'} the practice money.`}>
            {r.money.topOwing.length ? (
              <table className="w-full text-sm">
                <caption className="sr-only">Clients owing the most</caption>
                <thead className="text-xs text-fg-muted">
                  <tr>
                    <th scope="col" className="py-1 text-left font-medium">
                      Client
                    </th>
                    <th scope="col" className="py-1 text-right font-medium">
                      Owed
                    </th>
                    <th scope="col" className="py-1 text-right font-medium">
                      Overdue
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {r.money.topOwing.map((o) => (
                    <tr key={o.client.id} className="border-t border-line/60">
                      <td className="py-1.5">
                        <button type="button" className="rounded text-left text-fg hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" onClick={() => navigate('clientFile', { clientId: o.client.id, tab: 'work' })}>
                          {o.client.name} <Reference className="ml-1 text-xs text-fg-muted">{o.client.code}</Reference>
                        </button>
                      </td>
                      <td className="py-1.5 text-right">
                        <Amount pence={o.owedPence} />
                      </td>
                      <td className={cx('py-1.5 text-right', o.overduePence > 0 && 'font-medium text-danger')}>
                        <Amount pence={o.overduePence} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-fg-muted">No client owes anything.</p>
            )}
          </GlassCard>

          <GlassCard as="section" title="Compliance" subtitle="AML, data issues and onboarding gaps, as HMRC & AML, Issues and Onboarding gaps count them." actions={<GlassButton size="sm" variant="ghost" icon={ShieldCheck} onClick={() => navigate('hmrcAml', { tab: 'aml' })}>Open HMRC & AML</GlassButton>}>
            <dl>
              <Line label="Clients with no AML check" tone={r.compliance.amlNoCheck > 0 ? 'danger' : 'neutral'}>
                {formatCount(r.compliance.amlNoCheck)}
              </Line>
              <Line label="AML reviews overdue" tone={r.compliance.amlReviewOverdue > 0 ? 'danger' : 'neutral'}>
                {formatCount(r.compliance.amlReviewOverdue)}
              </Line>
              <Line label="Clients rated high risk">{formatCount(r.compliance.amlHighRisk)}</Line>
              <Line label="Data issues open" tone={r.compliance.issuesNeedFixing > 0 ? 'danger' : 'neutral'}>
                {formatCount(r.compliance.openIssues)}
                {r.compliance.issuesNeedFixing ? ` (${formatCount(r.compliance.issuesNeedFixing)} marked error)` : ''}
              </Line>
              <Line label="Onboarding gaps">{r.compliance.onboardingGaps ? `${formatCount(r.compliance.onboardingGaps)} across ${plural(r.compliance.clientsWithGaps, 'client')}` : 'None'}</Line>
            </dl>
            <p className="mt-3 text-xs text-fg-muted">
              Each client’s risk score weighs these together (an AML check missing counts {RISK_POINTS.amlMissing} points, for instance): see Risk.
            </p>
          </GlassCard>

          <GlassCard as="section" title="Clients by status" subtitle="Everyone on the books, current and no longer.">
            {r.clients.byStatus.length ? (
              <ul className="space-y-2">
                {r.clients.byStatus.map((s) => (
                  <li key={s.key} className="text-sm">
                    <div className="flex justify-between gap-3">
                      <span className="text-fg">{s.label}</span>
                      <span className="tabular font-medium text-fg">{formatCount(s.count)}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-surface-sunken" aria-hidden>
                      <div className="h-1.5 rounded-full bg-chart-1" style={{ width: `${(s.count / largestStatus) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-fg-muted">No clients yet.</p>
            )}
          </GlassCard>

          <GlassCard as="section" title="Clients by type" subtitle="Companies, LLPs, partnerships, sole traders, individuals, trusts and charities." actions={<GlassButton size="sm" variant="ghost" icon={Landmark} onClick={() => navigate('clients')}>Open Clients</GlassButton>}>
            {r.clients.byType.length ? (
              <ul className="space-y-2">
                {r.clients.byType.map((s) => (
                  <li key={s.key} className="text-sm">
                    <div className="flex justify-between gap-3">
                      <span className="text-fg">{s.label}</span>
                      <span className="tabular font-medium text-fg">{formatCount(s.count)}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-surface-sunken" aria-hidden>
                      <div className="h-1.5 rounded-full bg-chart-1" style={{ width: `${(s.count / largestType) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-fg-muted">No clients yet.</p>
            )}
          </GlassCard>
        </div>
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-fg-muted">
          <GlassBadge tone="neutral" size="sm">
            PDF
          </GlassBadge>
          Export PDF saves these figures as an A4 report. Every page names the firm the licence is issued to{r.licensedTo ? ` (${r.licensedTo})` : ' (a free trial copy says so)'}, and the file is named after it.
        </p>
      </div>
    </>
  )
}
