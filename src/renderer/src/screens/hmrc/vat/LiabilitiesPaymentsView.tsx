/**
 * The client file's VAT liabilities and payments, drawn (07 §30.2; C9.13):
 * what HMRC says the client owes, charge by charge, with **Pay now** ("Open
 * HMRC's payment page (you will be paying)") where something is owed; the
 * payments HMRC holds; and the Pay now journeys started from here, with
 * HMRC's status. No money, card or bank data is handled here: Pay now opens
 * HMRC's own page in the system browser. Visual only (CLAUDE.md, State
 * Separation): everything comes from useClientVat().
 */
import { CreditCard, Receipt } from 'lucide-react'
import type { HmrcPaymentStatus } from '@shared/contracts/hmrc'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Amount, EmptyState, GlassBadge, GlassCard, Loading, LoadProblem, type Tone } from '@renderer/components/ui'
import { formatDate, formatDateTime } from '@renderer/lib/format'
import type { ClientVatReady, ClientVatState, VatLiabilityRow } from './useClientVat'

const JOURNEY_LABEL: Record<HmrcPaymentStatus, string> = { InProgress: 'In progress at HMRC', Completed: 'Paid', Failed: 'Didn’t go through' }
const JOURNEY_TONE: Record<HmrcPaymentStatus, Tone> = { InProgress: 'info', Completed: 'success', Failed: 'danger' }

export function LiabilitiesPaymentsView(props: ClientVatState): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading the client’s VAT account…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="The client’s VAT account couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  return (
    <div className="flex flex-col gap-4">
      <Liabilities s={props} />
      <Payments s={props} />
    </div>
  )
}

function PayNowButton({ s, row }: { s: ClientVatReady; row: VatLiabilityRow | null }): JSX.Element {
  return (
    <WriteButton
      size="sm"
      variant={row ? 'primary' : 'secondary'}
      icon={CreditCard}
      loading={s.payingFor === (row?.liability.id ?? 0)}
      onClick={() => s.payNow(row)}
      aria-label={`Pay now: ${s.payNowLabel}`}
      title={s.payNowLabel}
      data-print="hide"
    >
      Pay now
    </WriteButton>
  )
}

function Liabilities({ s }: { s: ClientVatReady }): JSX.Element {
  const subtitle = s.asAt ? `What HMRC says is owed · HMRC as at ${formatDateTime(s.asAt)}` : 'What HMRC says is owed'
  return (
    <GlassCard title="VAT owed" subtitle={subtitle} actions={s.canPay ? <PayNowButton s={s} row={null} /> : undefined} data-testid="client-vat-liabilities">
      <div className="flex flex-col gap-3">
        {s.liabilities.length === 0 ? (
          <EmptyState size="sm" icon={Receipt} title="Nothing owed on record" body="HMRC’s VAT charges for this client appear here once they have been read from HMRC." />
        ) : (
          <ul className="flex flex-col divide-y divide-line/10">
            {s.liabilities.map((row) => (
              <li key={row.liability.id}>
                <LiabilityRow row={row} s={s} />
              </li>
            ))}
          </ul>
        )}
        {s.canPay && <p className="text-[13px] text-fg-muted">Pay now: {s.payNowLabel}.</p>}
        {s.vatNumberProblem && <p className="text-[13px] text-fg-muted">{s.vatNumberProblem}</p>}
      </div>
    </GlassCard>
  )
}

function LiabilityRow({ row, s }: { row: VatLiabilityRow; s: ClientVatReady }): JSX.Element {
  const l = row.liability
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`client-vat-liability-${l.id}`}>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-fg">{l.chargeType}</span>
          {row.overdue ? (
            <GlassBadge size="sm" tone="danger" dot>
              Overdue
            </GlassBadge>
          ) : row.owed ? (
            <GlassBadge size="sm" tone="warning" dot>
              Owed
            </GlassBadge>
          ) : (
            <GlassBadge size="sm" tone="success" dot>
              Paid
            </GlassBadge>
          )}
        </div>
        <p className="text-[13px] text-fg-muted">
          {l.periodStart && l.periodEnd ? `${formatDate(l.periodStart)} to ${formatDate(l.periodEnd)}` : l.periodEnd ? `Period ending ${formatDate(l.periodEnd)}` : 'No period given'}
          {l.dueDate ? ` · due ${formatDate(l.dueDate)}` : ''}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-col items-end text-[13px]">
          <span className="text-fg">
            <Amount pence={l.outstandingPence} fallback="Not given" /> outstanding
          </span>
          <span className="text-fg-muted">
            of <Amount pence={l.originalPence} />
          </span>
        </div>
        {row.payable && <PayNowButton s={s} row={row} />}
      </div>
    </div>
  )
}

function Payments({ s }: { s: ClientVatReady }): JSX.Element {
  return (
    <GlassCard title="Payments" subtitle="Payments HMRC holds, and the payments started here with Pay now" data-testid="client-vat-payments">
      <div className="flex flex-col gap-4">
        {s.payments.length === 0 ? (
          <p className="text-[13px] text-fg-muted">HMRC holds no VAT payments for this client yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line/10">
            {s.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px]">
                <span className="text-fg-muted">{p.receivedOn ? `Received by HMRC ${formatDate(p.receivedOn)}` : 'Date not given'}</span>
                <Amount pence={p.amountPence} className="text-fg" />
              </li>
            ))}
          </ul>
        )}
        {s.journeys.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-[13px] font-medium text-fg">Started with Pay now</span>
            <ul className="flex flex-col divide-y divide-line/10">
              {s.journeys.map((j) => (
                <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px]" data-testid={`client-vat-journey-${j.id}`}>
                  <span className="text-fg-muted">
                    {formatDateTime(j.startedAt)}
                    {j.startedBy ? ` by ${j.startedBy.name}` : ''}
                    {j.statusCheckedAt ? ` · checked ${formatDateTime(j.statusCheckedAt)}` : ''}
                    {s.followingJourneyId === j.id ? ' · checking with HMRC…' : ''}
                  </span>
                  <span className="flex items-center gap-2">
                    {j.amountPence > 0 ? <Amount pence={j.amountPence} className="text-fg" /> : <span className="text-fg-muted">Amount entered at HMRC</span>}
                    <GlassBadge size="sm" tone={JOURNEY_TONE[j.status]} dot>
                      {JOURNEY_LABEL[j.status]}
                    </GlassBadge>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </GlassCard>
  )
}
