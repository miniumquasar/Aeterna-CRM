/**
 * Reports: state and actions for ReportsScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the analytics
 * domain.
 *
 * The channels: `reports.practice`, the practice report (clients,
 * deadlines, money owed, open work and compliance, real figures only, the
 * same ones Home, Deadlines, Billing and AML show; staff see their own
 * clients), and `reports.exportPdf`, which saves the report naming the
 * licensed firm on every page, with the same toasts. Saving changes nothing
 * the app reads, so nothing is read again after it.
 *
 * It also holds the header's line; whether Export PDF is offered and busy;
 * the charts' figures (deadlines by kind of work, money owed by days past
 * due) with their colours from the theme; the longest bar in Clients by
 * status and in Clients by type; the points an AML check missing counts
 * towards a client's risk score; and where every tile, card and client
 * goes, so the view never reaches the router. The words and tones stay
 * here and in the view: Reports re-derives no rule that @shared/domain
 * holds.
 *
 *   const reports = useReportsScreen()
 *   <ReportsScreenView {...reports} />
 */
import { RISK_POINTS, type PracticeReport } from '@shared/contracts/analytics'
import { heatFill, type ColumnDatum, type StackedSeries } from '@renderer/components/charts'
import { toast } from '@renderer/components/ui'
import { errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useTheme } from '@renderer/theme'

/** A kind of work's bar in the deadlines chart: overdue, and due in the next 90 days. */
export interface ReportKindBar {
  [series: string]: string | number
  key: string
  label: string
  overdue: number
  due: number
}

/** The report: being worked out, the problem with Try again (only while there is no report to show), or as read. */
export type ReportsRead =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  | {
      state: 'ready'
      report: PracticeReport
      /** The open deadlines by kind of work, for the stacked bars. */
      kinds: ReportKindBar[]
      /** What clients owe, by days past due, for the columns. */
      aged: ColumnDatum[]
      /** The largest count in Clients by status, which the other bars are drawn against (at least 1). */
      largestStatus: number
      /** The largest count in Clients by type (at least 1). */
      largestType: number
    }

/** Export PDF: offered once the report is read, busy while it saves. */
export interface ReportsExport {
  run: () => void
  busy: boolean
  disabled: boolean
}

/** The charts' colours, from the theme. */
export interface ReportsCharts {
  /** Overdue (the danger token) beside due in 90 days (the theme's second chart colour). */
  deadlineSeries: StackedSeries[]
  /** Each days-past-due column wears the sequential ramp, oldest darkest; the first chart colour if the ramp is short. */
  agedFill: (index: number) => string
}

/** Where each tile, card and client goes. */
export interface ReportsLinks {
  /** The Clients tile and Clients by type's Open Clients. */
  clients: () => void
  /** The Deadlines overdue tile: Deadlines showing the overdue. */
  overdueDeadlines: () => void
  /** The deadlines card's Open Deadlines. */
  deadlines: () => void
  /** The Owed to the practice tile and the money card's Open Billing: Billing's Owed tab. */
  owed: () => void
  /** The Tasks overdue tile. */
  tasks: () => void
  /** The compliance card's Open AML. */
  aml: () => void
  /** One of the clients owing the most: their file's Work tab. */
  client: (clientId: number) => void
}

export interface ReportsScreenState {
  /** The line under the title: whose clients, on which day, and the firm the licence is issued to (or a free trial copy). */
  subtitle: string
  exportPdf: ReportsExport
  read: ReportsRead
  charts: ReportsCharts
  /** The points an AML check missing counts towards a client's risk score, named under Compliance. */
  amlMissingPoints: number
  links: ReportsLinks
}

function subtitleFor(r: PracticeReport | undefined): string {
  if (!r) return 'The practice report, ready to export'
  return `${r.scope === 'own' ? 'The clients assigned to you' : 'The whole practice'} on ${formatDate(r.today, 'long')} · ${r.licensedTo ? `licensed to ${r.licensedTo}` : 'free trial copy'}`
}

export function useReportsScreen(): ReportsScreenState {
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

  const read: ReportsRead = r
    ? {
        state: 'ready',
        report: r,
        kinds: r.deadlines.byKind.map((d) => ({ key: d.kind, label: d.label, overdue: d.overdue, due: d.within90 })),
        aged: r.money.aged.map((b) => ({ key: b.key, label: b.label, value: b.pence })),
        largestStatus: Math.max(1, ...r.clients.byStatus.map((s) => s.count)),
        largestType: Math.max(1, ...r.clients.byType.map((s) => s.count))
      }
    : report.isError
      ? { state: 'error', error: report.error, retry: () => void report.refetch(), retrying: report.isFetching }
      : { state: 'loading' }

  return {
    subtitle: subtitleFor(r),
    exportPdf: { run: save, busy: exportPdf.isPending, disabled: !r },
    read,
    charts: {
      deadlineSeries: [
        { key: 'overdue', label: 'Overdue', colour: tokens.danger },
        { key: 'due', label: 'Due in 90 days', colour: tokens.chart[1] }
      ],
      agedFill: (i) => heatFill(i + 1, tokens.chartSequential, mode) ?? tokens.chart[0]
    },
    amlMissingPoints: RISK_POINTS.amlMissing,
    links: {
      clients: () => navigate('clients'),
      overdueDeadlines: () => navigate('deadlines', { due: 'overdue' }),
      deadlines: () => navigate('deadlines'),
      owed: () => navigate('billing', { tab: 'owed' }),
      tasks: () => navigate('tasks'),
      aml: () => navigate('aml'),
      client: (clientId) => navigate('clientFile', { clientId, tab: 'work' })
    }
  }
}
