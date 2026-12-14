/**
 * The client file's VAT penalties, drawn (07 §30.2; C9.14): the
 * late-submission penalty points in the form "2 of 4 points; a £200 penalty
 * at 4", the late-submission and late-payment penalties HMRC has charged or
 * is still building up, and HMRC's prompts (KB §E6): a return due with
 * points at stake, a payment 3, 15 and 30 days late. Visual only (CLAUDE.md,
 * State Separation): the summary and the prompts come worked out from the
 * pure rules in `@shared/domain/hmrc/hints` (`vatPenaltiesSummary`,
 * `vatPrompts`) through the section's hook; nothing is read or decided here.
 * A penalty never changes a deadline's status (07 §27.3).
 */
import { AlertTriangle, Gauge } from 'lucide-react'
import type { VatPenaltiesSummary, VatPrompt } from '@shared/domain/hmrc/hints'
import { Amount, EmptyState, GlassBadge, GlassCard, Loading, LoadProblem } from '@renderer/components/ui'
import { formatDateTime } from '@renderer/lib/format'

export interface PenaltiesReady {
  state: 'ready'
  /** Null when HMRC has returned no penalties document for the client. */
  summary: VatPenaltiesSummary | null
  /** The most pressing first. */
  prompts: VatPrompt[]
  /** When HMRC's penalties were last read; null when they haven't been. */
  asAt: string | null
}

export type PenaltiesViewProps = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | PenaltiesReady

export function PenaltiesView(props: PenaltiesViewProps): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading the client’s VAT penalties…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="The client’s VAT penalties couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  const subtitle = props.asAt ? `HMRC as at ${formatDateTime(props.asAt)}` : 'Not read from HMRC yet'
  return (
    <GlassCard title="Penalties" subtitle={subtitle} data-testid="client-vat-penalties">
      <div className="flex flex-col gap-4">
        {props.prompts.length > 0 && <Prompts prompts={props.prompts} />}
        {props.summary === null ? (
          <EmptyState size="sm" icon={Gauge} title="No penalties on record" body="HMRC’s penalty points and late-payment penalties for this client appear here once they have been read from HMRC." />
        ) : (
          <Summary summary={props.summary} />
        )}
      </div>
    </GlassCard>
  )
}

function Prompts({ prompts }: { prompts: VatPrompt[] }): JSX.Element {
  return (
    <ul className="flex flex-col gap-2" aria-label="HMRC’s prompts" data-testid="client-vat-prompts">
      {prompts.map((p) => (
        <li key={p.key} className="flex items-start gap-3 rounded-xl border border-line/10 px-3 py-2.5" data-testid={`client-vat-prompt-${p.key}`}>
          <AlertTriangle size={16} strokeWidth={1.8} className={p.tone === 'danger' ? 'mt-0.5 shrink-0 text-danger' : 'mt-0.5 shrink-0 text-warning'} aria-hidden />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-fg">{p.title}</span>
              <GlassBadge size="sm" tone={p.tone} dot>
                {p.subject.kind === 'obligation' ? 'Return' : 'Payment'}
              </GlassBadge>
            </span>
            <p className="text-[13px] text-fg-muted">{p.body}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

function Summary({ summary: s }: { summary: VatPenaltiesSummary }): JSX.Element {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
      <div className="flex flex-col gap-1">
        <dt className="text-fg-muted">Late-submission points</dt>
        <dd className="flex flex-wrap items-center gap-2 text-fg" data-testid="client-vat-points">
          <span>{s.pointsLine}</span>
          {s.atThreshold ? (
            <GlassBadge size="sm" tone="danger" dot>
              At the threshold
            </GlassBadge>
          ) : s.atOrNearThreshold ? (
            <GlassBadge size="sm" tone="warning" dot>
              Near the threshold
            </GlassBadge>
          ) : null}
        </dd>
        {s.inactivePoints > 0 && <dd className="text-fg-muted">{s.inactivePoints === 1 ? '1 inactive point' : `${s.inactivePoints} inactive points`}</dd>}
      </div>
      <div className="flex flex-col gap-1">
        <dt className="text-fg-muted">Late-submission penalties</dt>
        <dd className="text-fg">{s.lateSubmissionChargesPence > 0 ? <Amount pence={s.lateSubmissionChargesPence} /> : 'None charged'}</dd>
      </div>
      <div className="flex flex-col gap-1 sm:col-span-2">
        <dt className="text-fg-muted">Late-payment penalties</dt>
        <dd className="flex flex-wrap items-center gap-2 text-fg" data-testid="client-vat-late-payment">
          <span>{s.latePaymentLine ?? 'None charged or building up'}</span>
          {s.latePaymentAccruing && (
            <GlassBadge size="sm" tone="warning" dot>
              Building up
            </GlassBadge>
          )}
        </dd>
      </div>
    </dl>
  )
}
