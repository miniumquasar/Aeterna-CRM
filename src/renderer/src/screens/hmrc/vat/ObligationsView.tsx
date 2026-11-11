/**
 * The client file's VAT obligations timeline, drawn (07 §30.2; C9.13): open
 * and filed periods with their start, end and due dates, *Received by HMRC
 * {date}*, *Late*, and *Projected* for the periods beyond the latest one HMRC
 * holds. A period is named by its dates only: a period key is never shown.
 * **Prepare VAT return…** opens the VAT return dialog (07 §30.3) for an
 * open HMRC period that has ended, or, on the card, with the period chosen
 * in the dialog. *HMRC, stale* (the feed stopped) says why and since when;
 * a missing VAT number offers **Open the client's record** (07 §30.2
 * *States*, P8.59h). Visual only (CLAUDE.md, State Separation): everything comes from
 * useClientVat().
 */
import { CalendarClock, FileText, TriangleAlert, UserRound } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem } from '@renderer/components/ui'
import { formatDate, formatDateTime } from '@renderer/lib/format'
import type { ClientVatReady, ClientVatState, VatPeriodRow } from './useClientVat'

export function ObligationsView(props: ClientVatState): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading the client’s VAT periods…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="The client’s VAT periods couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  const subtitle = props.asAt ? `HMRC as at ${formatDateTime(props.asAt)}` : 'Not read from HMRC yet'
  return (
    <GlassCard
      title="VAT periods"
      subtitle={subtitle}
      actions={
        props.canPrepare ? (
          <WriteButton size="sm" variant="secondary" icon={FileText} onClick={() => props.prepareReturn(null)} data-print="hide" data-testid="client-vat-prepare-return">
            Prepare VAT return…
          </WriteButton>
        ) : undefined
      }
      data-testid="client-vat-obligations"
    >
      {props.stale && (
        <div className="mb-3 flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2" role="status" data-testid="client-vat-stale">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[13px] font-medium text-fg">
              HMRC, stale{props.stale.since ? ` since ${formatDate(props.stale.since)}` : ''}
            </span>
            <p className="text-[13px] text-fg-muted">{props.stale.why} The periods below are HMRC’s record as at its last good sync and are no longer updated.</p>
          </div>
        </div>
      )}
      {props.vatNumberProblem && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2" data-testid="client-vat-no-number">
          <p className="text-[13px] text-fg-muted">{props.vatNumberProblem}</p>
          <GlassButton size="sm" variant="secondary" icon={UserRound} onClick={props.openRecord} data-print="hide">
            Open the client’s record
          </GlassButton>
        </div>
      )}
      {props.periods.length === 0 ? (
        <EmptyState size="sm" icon={CalendarClock} title="No VAT periods yet" body="HMRC’s VAT periods for this client appear here once they have been read from HMRC." />
      ) : (
        <ol className="flex flex-col divide-y divide-line/10">
          {props.periods.map((row) => (
            <li key={row.key}>
              <PeriodRow row={row} s={props} />
            </li>
          ))}
        </ol>
      )}
    </GlassCard>
  )
}

function PeriodRow({ row, s }: { row: VatPeriodRow; s: ClientVatReady }): JSX.Element {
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
        {row.canPrepare && row.obligationId !== null && (
          <WriteButton size="sm" variant="primary" icon={FileText} onClick={() => s.prepareReturn(row.obligationId)} data-print="hide" data-testid={`client-vat-prepare-${row.periodEnd}`}>
            Prepare VAT return…
          </WriteButton>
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
