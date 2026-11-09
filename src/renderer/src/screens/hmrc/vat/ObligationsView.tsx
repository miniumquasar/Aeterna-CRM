/**
 * The client file's VAT obligations timeline, drawn (07 §30.2; C9.13): open
 * and filed periods with their start, end and due dates, *Received by HMRC
 * {date}*, *Late*, and *Projected* for the periods beyond the latest one HMRC
 * holds. A period is named by its dates only: a period key is never shown.
 * Visual only (CLAUDE.md, State Separation): everything comes from
 * useClientVat().
 */
import { CalendarClock } from 'lucide-react'
import { EmptyState, GlassBadge, GlassCard, Loading, LoadProblem } from '@renderer/components/ui'
import { formatDate, formatDateTime } from '@renderer/lib/format'
import type { ClientVatState, VatPeriodRow } from './useClientVat'

export function ObligationsView(props: ClientVatState): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading the client’s VAT periods…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="The client’s VAT periods couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  const subtitle = props.asAt ? `HMRC as at ${formatDateTime(props.asAt)}` : 'Not read from HMRC yet'
  return (
    <GlassCard title="VAT periods" subtitle={subtitle} data-testid="client-vat-obligations">
      {props.vatNumberProblem && <p className="mb-3 text-[13px] text-fg-muted">{props.vatNumberProblem}</p>}
      {props.periods.length === 0 ? (
        <EmptyState size="sm" icon={CalendarClock} title="No VAT periods yet" body="HMRC’s VAT periods for this client appear here once they have been read from HMRC." />
      ) : (
        <ol className="flex flex-col divide-y divide-line/10">
          {props.periods.map((row) => (
            <li key={row.key}>
              <PeriodRow row={row} />
            </li>
          ))}
        </ol>
      )}
    </GlassCard>
  )
}

function PeriodRow({ row }: { row: VatPeriodRow }): JSX.Element {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`client-vat-period-${row.periodEnd}`}>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium text-fg">
          {row.periodStart ? `${formatDate(row.periodStart)} to ${formatDate(row.periodEnd)}` : `Period ending ${formatDate(row.periodEnd)}`}
        </span>
        <p className="text-[13px] text-fg-muted">
          Due {formatDate(row.dueDate)}
          {row.filed && row.receivedOn ? ` · Received by HMRC ${formatDate(row.receivedOn)}` : ''}
        </p>
        {row.goneSince && <p className="text-[13px] text-fg-muted">HMRC has stopped returning this period since {formatDateTime(row.goneSince)}.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <PeriodBadge row={row} />
        {row.late && (
          <GlassBadge size="sm" tone="danger" dot>
            Late
          </GlassBadge>
        )}
      </div>
    </div>
  )
}

function PeriodBadge({ row }: { row: VatPeriodRow }): JSX.Element {
  if (row.source === 'projected') {
    return (
      <GlassBadge size="sm" tone="neutral" dot>
        Projected
      </GlassBadge>
    )
  }
  if (row.filed) {
    return (
      <GlassBadge size="sm" tone="success" dot>
        Filed
      </GlassBadge>
    )
  }
  return (
    <GlassBadge size="sm" tone={row.ended ? 'warning' : 'info'} dot>
      {row.ended ? 'Open, return due' : 'Open, period in progress'}
    </GlassBadge>
  )
}
