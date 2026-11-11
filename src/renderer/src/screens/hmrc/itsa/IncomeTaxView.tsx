/**
 * The client file's Income Tax section, drawn (07 §30.2 *Income Tax*, R2;
 * C11.13): the status for this tax year and, when HMRC has set it, the
 * next; the businesses, with "Reporting annually until {date}" where HMRC
 * lets one report annually and, under each, HMRC's year-to-date income,
 * expenses and profit or loss with "HMRC as at {time}" and HMRC's in-year
 * wording, for a supporting agent too (OD-73 (a)), or "No figures from HMRC
 * yet"; the quarterly updates and the tax return
 * obligation; and, for a main agent, the in-year estimate with HMRC's
 * disclaimer, the Self Assessment account with the payments on account, the
 * payments, and the penalties. A *Supporting agent* chip where it applies.
 * HMRC's Income Tax wording only (KB §F13). Until a manager or partner has
 * confirmed the person HMRC returns (OD-74 (b); 07 §27.1), the section opens
 * with the confirmation: HMRC's businesses beside the record's income
 * sources, main's warning and recommended action, and **This is the
 * client**; anyone else sees why they can't. Once confirmed, the status card
 * says "Confirmed on {date}". Visual only (CLAUDE.md, State Separation):
 * everything comes from useIncomeTax().
 */
import { ArrowUpRight, BadgeCheck, Building2, CalendarClock, Calculator, TriangleAlert, Users } from 'lucide-react'
import type { CivilDate } from '@shared/domain/dates'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Amount, EmptyState, GlassBadge, GlassCard, Loading, LoadProblem } from '@renderer/components/ui'
import { formatDate, formatDateTime, plural } from '@renderer/lib/format'
import type { IncomeTaxReady, IncomeTaxState, ItsaIdentityReady, ItsaIdentityState, ItsaObligationRow, ItsaYearToDateRow } from './useIncomeTax'

export function IncomeTaxView(props: IncomeTaxState): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading the client’s Income Tax…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="The client’s Income Tax couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  return (
    <section className="flex flex-col gap-4" aria-label="Income Tax" data-testid="client-itsa">
      {props.identity && !confirmedIdentity(props.identity) && <Identity i={props.identity} />}
      <Status s={props} />
      <Businesses s={props} />
      <Obligations s={props} />
      {props.mainAgent && (
        <>
          <Estimate s={props} />
          <Account s={props} />
          <Penalties s={props} />
        </>
      )}
    </section>
  )
}

/** The confirmation once made; null while it is being read, couldn't be, or is still asked. */
const confirmedIdentity = (i: ItsaIdentityState): ItsaIdentityReady | null => (i.state === 'ready' && i.identity.confirmed ? i : null)

/** The one-time confirmation of the person HMRC returns, before HMRC's record feeds the Income Tax deadlines. */
function Identity({ i }: { i: ItsaIdentityState }): JSX.Element {
  if (i.state === 'loading') return <Loading label="Reading the person HMRC returns…" />
  if (i.state === 'error') return <LoadProblem size="sm" title="The person HMRC returns couldn’t be read" error={i.error} onRetry={i.retry} retrying={i.retrying} />
  const id = i.identity
  const businesses = id.itsa?.businesses ?? []
  const sources = id.itsa?.incomeSources ?? []
  const matches = id.possibleMatches ?? []
  const others = id.otherPossibleMatches ?? 0
  return (
    <GlassCard title="Confirm the person HMRC returns" subtitle="Once, before HMRC’s record updates the client’s Income Tax deadlines" data-testid="client-itsa-identity">
      <div className="flex flex-col gap-4">
        <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
          <div className="flex flex-col gap-1" data-testid="client-itsa-identity-record">
            <dt className="text-fg-muted">This client’s record</dt>
            <dd className="font-medium text-fg">{id.clientName}</dd>
            {sources.length === 0 ? (
              <dd className="text-fg-muted">No income sources on the record</dd>
            ) : (
              sources.map((source, n) => (
                <dd key={n} className="text-fg">
                  {source.label}
                  {source.detail ? <span className="text-fg-muted"> · {source.detail}</span> : null}
                </dd>
              ))
            )}
          </div>
          <div className="flex flex-col gap-1" data-testid="client-itsa-identity-hmrc">
            <dt className="text-fg-muted">HMRC’s businesses</dt>
            {businesses.length === 0 ? (
              <dd className="text-fg-muted">No businesses from HMRC yet</dd>
            ) : (
              businesses.map((b, n) => (
                <dd key={n} className="text-fg">
                  {b.tradingName ?? b.typeLabel}
                  <span className="text-fg-muted">
                    {b.tradingName ? ` · ${b.typeLabel}` : ''}
                    {b.startedOn ? ` · started ${formatDate(b.startedOn as CivilDate)}` : ''}
                    {b.ceasedOn ? ` · ceased ${formatDate(b.ceasedOn as CivilDate)}` : ''}
                  </span>
                </dd>
              ))
            )}
          </div>
        </dl>
        {id.warning && (
          <div className="flex items-start gap-2 rounded-xl border border-warning/25 bg-warning-soft px-4 py-3" role="note" data-testid="client-itsa-identity-warning">
            <TriangleAlert size={16} strokeWidth={1.8} className="mt-0.5 shrink-0 text-warning" aria-hidden />
            <p className="text-[13px] leading-5 text-fg">{id.warning}</p>
          </div>
        )}
        {(matches.length > 0 || others > 0) && (
          <div className="flex flex-col gap-1" data-testid="client-itsa-identity-matches">
            <p className="text-[13px] text-fg-muted">Other clients that may be the same person</p>
            <ul className="flex flex-col divide-y divide-line/10" aria-label="Other clients that may be the same person">
              {matches.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-[13px]" data-testid={`client-itsa-identity-match-${m.id}`}>
                  <Users size={14} strokeWidth={1.8} className="shrink-0 text-fg-muted" aria-hidden />
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded text-accent-text underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    onClick={() => i.onOpenClient(m.id)}
                    aria-label={`Open ${m.name}`}
                  >
                    {m.name}
                    <ArrowUpRight size={13} strokeWidth={1.8} aria-hidden />
                  </button>
                  <span className="text-fg-muted">{m.sharesText}</span>
                </li>
              ))}
              {others > 0 && (
                <li className="py-2 text-[13px] text-fg-muted">
                  {matches.length > 0 ? 'And ' : ''}
                  {plural(others, 'other client')} that {others === 1 ? 'isn’t' : 'aren’t'} yours to open. A manager or partner can look.
                </li>
              )}
            </ul>
          </div>
        )}
        {id.recommended && (
          <p className="text-[13px] text-fg" data-testid="client-itsa-identity-recommended">
            <span className="text-fg-muted">Recommended: </span>
            {id.recommended.sentence}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-fg-muted" data-testid="client-itsa-identity-waits">
            {id.itsa?.feedWaits ?? `HMRC’s record doesn’t update ${id.clientName}’s Income Tax deadlines until a manager or partner confirms this person is the client.`}
          </p>
          {id.canConfirm ? (
            <div>
              <WriteButton size="sm" variant="primary" icon={BadgeCheck} loading={i.confirming} onClick={i.onConfirm} data-print="hide">
                This is the client
              </WriteButton>
            </div>
          ) : (
            id.reason && (
              <p className="text-[13px] text-fg-muted" data-testid="client-itsa-identity-reason">
                {id.reason}
              </p>
            )
          )}
          <ReadOnlyNote what="confirm the person HMRC returns" />
        </div>
      </div>
    </GlassCard>
  )
}

function Status({ s }: { s: IncomeTaxReady }): JSX.Element {
  const confirmed = s.identity ? confirmedIdentity(s.identity) : null
  const subtitle = s.asAt ? `Making Tax Digital for Income Tax · HMRC as at ${formatDateTime(s.asAt)}` : 'Making Tax Digital for Income Tax · not read from HMRC yet'
  return (
    <GlassCard
      title="Income Tax"
      subtitle={subtitle}
      actions={
        s.agentChip ? (
          <GlassBadge size="sm" tone="info" dot data-testid="client-itsa-agent-chip">
            {s.agentChip.label}
          </GlassBadge>
        ) : undefined
      }
      data-testid="client-itsa-status"
    >
      <div className="flex flex-col gap-3">
        {!s.available && <p className="text-[13px] text-fg-muted">HMRC’s Income Tax service isn’t open to this copy yet, so nothing here has been read from HMRC.</p>}
        {s.available && !s.hasNino && <p className="text-[13px] text-fg-muted">The client’s record has no National Insurance number, which HMRC needs for Income Tax.</p>}
        {s.available && s.hasNino && !s.authorised && <p className="text-[13px] text-fg-muted">The practice isn’t authorised for Making Tax Digital for Income Tax for this client yet. Request authorisation above.</p>}
        {s.agentChip && <p className="text-[13px] text-fg-muted">{s.agentChip.note}</p>}
        {confirmed && (
          <p className="flex items-center gap-2 text-[13px] text-success" data-testid="client-itsa-identity-confirmed">
            <BadgeCheck size={16} strokeWidth={1.8} aria-hidden />
            {confirmed.identity.confirmedAt ? `Confirmed on ${formatDateTime(confirmed.identity.confirmedAt)}` : 'Confirmed as this client'}
          </p>
        )}
        <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
          {s.statuses.map((row) => (
            <div key={row.label} className="flex flex-col gap-1" data-testid={`client-itsa-year-${row.taxYear}`}>
              <dt className="text-fg-muted">
                {row.label} ({row.taxYear})
              </dt>
              <dd className="flex flex-wrap items-center gap-2 text-fg">
                <GlassBadge size="sm" tone={row.tone} dot>
                  {row.statusLabel}
                </GlassBadge>
              </dd>
              {row.status?.statusReason && <dd className="text-fg-muted">{row.status.statusReason}</dd>}
            </div>
          ))}
        </dl>
      </div>
    </GlassCard>
  )
}

function Businesses({ s }: { s: IncomeTaxReady }): JSX.Element {
  return (
    <GlassCard title="Businesses" subtitle="Self-employment and property businesses HMRC holds" data-testid="client-itsa-businesses">
      {s.businesses.length === 0 ? (
        <EmptyState size="sm" icon={Building2} title="No businesses on record" body="The client’s self-employment and property businesses appear here once they have been read from HMRC." />
      ) : (
        <ul className="flex flex-col divide-y divide-line/10">
          {s.businesses.map((row) => (
            <li key={row.business.id} className="flex flex-col gap-3 py-3" data-testid={`client-itsa-business-${row.business.businessId}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="font-medium text-fg">{row.name}</span>
                  <p className="text-[13px] text-fg-muted">
                    {row.typeLabel}
                    {row.business.commencementDate ? ` · started ${formatDate(row.business.commencementDate)}` : ''}
                    {row.business.cessationDate ? ` · ceased ${formatDate(row.business.cessationDate)}` : ''}
                    {row.business.accountingType ? ` · ${row.business.accountingType === 'cash' ? 'cash basis' : 'accruals basis'}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {row.reportingAnnuallyUntil ? (
                    <GlassBadge size="sm" tone="neutral" dot>
                      Reporting annually until {formatDate(row.reportingAnnuallyUntil)}
                    </GlassBadge>
                  ) : row.business.quarterlyPeriodType ? (
                    <GlassBadge size="sm" tone="info" dot>
                      {row.business.quarterlyPeriodType === 'calendar' ? 'Quarterly, calendar quarters' : 'Quarterly, standard quarters'}
                    </GlassBadge>
                  ) : null}
                  {row.ceased && (
                    <GlassBadge size="sm" tone="neutral">
                      Ceased
                    </GlassBadge>
                  )}
                </div>
              </div>
              <YearToDate y={row.yearToDate} />
            </li>
          ))}
        </ul>
      )}
    </GlassCard>
  )
}

/** HMRC's figures for the tax year so far, from the quarterly updates it has received; a loss is drawn as a loss, never a negative profit. */
function YearToDate({ y }: { y: ItsaYearToDateRow | null }): JSX.Element {
  if (!y) {
    return (
      <p className="text-[13px] text-fg-muted" data-testid="client-itsa-year-to-date-none">
        No figures from HMRC yet
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2" data-testid="client-itsa-year-to-date">
      <p className="text-[13px] text-fg-muted">
        Year to date ({y.taxYear}) · HMRC as at {formatDateTime(y.asAt)}
      </p>
      <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
        <Money label="Income" pence={y.incomePence} />
        <Money label="Expenses" pence={y.expensesPence} />
        <Money label={y.resultLabel} pence={y.resultPence} testId="client-itsa-year-to-date-result" />
        <Money label={y.taxableLabel} pence={y.taxablePence} />
      </dl>
      <p className="text-[13px] text-fg-muted" data-testid="client-itsa-year-to-date-disclaimer">
        {y.disclaimer}
      </p>
    </div>
  )
}

function Obligations({ s }: { s: IncomeTaxReady }): JSX.Element {
  const none = s.quarterlyUpdates.length === 0 && s.taxReturns.length === 0
  return (
    <GlassCard title="Quarterly updates and tax return" data-testid="client-itsa-obligations">
      {none ? (
        <EmptyState size="sm" icon={CalendarClock} title="No quarterly updates or tax return yet" body="HMRC’s Income Tax obligations for this client appear here once they have been read from HMRC." />
      ) : (
        <ol className="flex flex-col divide-y divide-line/10">
          {[...s.taxReturns, ...s.quarterlyUpdates].map((row) => (
            <li key={row.obligation.id}>
              <ObligationRow row={row} />
            </li>
          ))}
        </ol>
      )}
    </GlassCard>
  )
}

function ObligationRow({ row }: { row: ItsaObligationRow }): JSX.Element {
  const o = row.obligation
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`client-itsa-obligation-${o.id}`}>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium text-fg">
          {row.kindLabel}
          {row.businessName ? ` · ${row.businessName}` : ` · ${o.taxYear}`}
        </span>
        <p className="text-[13px] text-fg-muted">
          {formatDate(o.periodStart)} to {formatDate(o.periodEnd)} · due {formatDate(o.dueDate)}
          {row.filed && o.receivedOn ? ` · Received by HMRC ${formatDate(o.receivedOn)}` : ''}
        </p>
        {o.goneSince && <p className="text-[13px] text-fg-muted">HMRC has stopped returning this since {formatDateTime(o.goneSince)}.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <GlassBadge size="sm" tone={row.filed ? 'success' : 'info'} dot>
          {row.filed ? 'Received' : 'Open'}
        </GlassBadge>
        {o.late && (
          <GlassBadge size="sm" tone="danger" dot>
            Late
          </GlassBadge>
        )}
      </div>
    </div>
  )
}

function Estimate({ s }: { s: IncomeTaxReady }): JSX.Element {
  const e = s.estimate
  return (
    <GlassCard title="In-year estimate" subtitle={e ? `Tax year ${e.taxYear} · calculated by HMRC ${formatDateTime(e.calculatedAt)}` : undefined} data-testid="client-itsa-estimate">
      {!e ? (
        <EmptyState size="sm" icon={Calculator} title="No estimate yet" body="HMRC’s in-year estimate of Income Tax and National Insurance appears here once HMRC has calculated one." />
      ) : (
        <div className="flex flex-col gap-3">
          {e.outcome === 'error' && <p className="text-[13px] text-fg-muted">HMRC couldn’t complete this calculation.</p>}
          {e.amounts ? (
            <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
              <Money label="Total income received" pence={e.amounts.totalIncomeReceivedPence} />
              <Money label="Total taxable income" pence={e.amounts.totalTaxableIncomePence} />
              <Money label="Income Tax charged" pence={e.amounts.incomeTaxChargedPence} />
              <Money label="National Insurance contributions" pence={e.amounts.totalNicsPence} />
              <Money label="Tax already deducted" pence={e.amounts.totalTaxDeductedPence} />
              <Money label="Income Tax and National Insurance due" pence={e.amounts.totalIncomeTaxAndNicsDuePence} testId="client-itsa-estimate-due" />
            </dl>
          ) : (
            <p className="text-[13px] text-fg-muted">The amounts haven’t been read from HMRC yet.</p>
          )}
          <p className="rounded-xl border border-line/10 px-3 py-2.5 text-[13px] text-fg-muted" data-testid="client-itsa-disclaimer">
            {e.disclaimer}
          </p>
        </div>
      )}
    </GlassCard>
  )
}

function Account({ s }: { s: IncomeTaxReady }): JSX.Element {
  const b = s.balance
  const p = s.payments
  return (
    <GlassCard title="Self Assessment account" subtitle={b ? `HMRC as at ${formatDateTime(b.retrievedAt)}` : 'Not read from HMRC yet'} data-testid="client-itsa-account">
      <div className="flex flex-col gap-4">
        {b ? (
          <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
            <Money label="Total balance" pence={b.totalBalancePence} testId="client-itsa-balance" />
            <Money label={b.overdueSince ? `Overdue since ${formatDate(b.overdueSince)}` : 'Overdue'} pence={b.overduePence} />
            <Money label={b.payableDueOn ? `Payable by ${formatDate(b.payableDueOn)}` : 'Payable now'} pence={b.payableNowPence} />
            <Money label={b.pendingDueOn ? `Pending, due ${formatDate(b.pendingDueOn)}` : 'Pending'} pence={b.pendingPence} />
            {b.codedOutPence !== null && b.codedOutPence !== 0 && <Money label="Collected through the tax code" pence={b.codedOutPence} />}
            {b.availableCreditPence !== null && b.availableCreditPence !== 0 && <Money label="Credit available" pence={b.availableCreditPence} />}
          </dl>
        ) : (
          <p className="text-[13px] text-fg-muted">The client’s Self Assessment balance appears here once it has been read from HMRC.</p>
        )}
        {b && (
          <div className="flex flex-col gap-1" data-testid="client-itsa-payments-on-account">
            <span className="text-[13px] font-medium text-fg">Payments on account</span>
            {b.paymentsOnAccount.length === 0 ? (
              <p className="text-[13px] text-fg-muted">No payments on account outstanding.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line/10">
                {b.paymentsOnAccount.map((poa) => (
                  <li key={`${poa.dueOn}:${poa.description ?? ''}`} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px]">
                    <span className="text-fg-muted">
                      {poa.description ?? 'Payment on account'}
                      {poa.taxYear ? ` (${poa.taxYear})` : ''} · due {formatDate(poa.dueOn)}
                    </span>
                    <Amount pence={poa.outstandingPence} className="text-fg" />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {p && (
          <div className="flex flex-col gap-1" data-testid="client-itsa-payments">
            <span className="text-[13px] font-medium text-fg">
              Payments HMRC holds · <Amount pence={p.totalPaidPence} /> in {p.count === 1 ? '1 payment' : `${p.count} payments`}
              {p.unallocatedPence > 0 && (
                <>
                  {' '}
                  (<Amount pence={p.unallocatedPence} /> not yet allocated)
                </>
              )}
            </span>
            {p.payments.length > 0 && (
              <ul className="flex flex-col divide-y divide-line/10">
                {p.payments.map((x, i) => (
                  <li key={`${x.receivedOn ?? ''}:${i}`} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px]">
                    <span className="text-fg-muted">
                      {x.receivedOn ? `Received by HMRC ${formatDate(x.receivedOn)}` : 'Date not given'}
                      {x.method ? ` · ${x.method}` : ''}
                    </span>
                    <Amount pence={x.amountPence} className="text-fg" />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </GlassCard>
  )
}

function Penalties({ s }: { s: IncomeTaxReady }): JSX.Element {
  const p = s.penalties
  return (
    <GlassCard title="Income Tax penalties" subtitle={p ? `HMRC as at ${formatDateTime(p.lastSeenAt)}` : 'Not read from HMRC yet'} data-testid="client-itsa-penalties">
      {!p ? (
        <p className="text-[13px] text-fg-muted">HMRC’s penalty points and late-payment penalties for Income Tax appear here once they have been read from HMRC.</p>
      ) : (
        <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <dt className="text-fg-muted">Late-submission points</dt>
            <dd className="text-fg" data-testid="client-itsa-points">
              {s.pointsLine}
            </dd>
            {p.inactivePoints > 0 && <dd className="text-fg-muted">{p.inactivePoints === 1 ? '1 inactive point' : `${p.inactivePoints} inactive points`}</dd>}
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-fg-muted">Late-submission penalties</dt>
            <dd className="text-fg">{p.chargesPence > 0 ? <Amount pence={p.chargesPence} /> : 'None charged'}</dd>
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <dt className="text-fg-muted">Late-payment penalties</dt>
            <dd className="text-fg">
              {p.lppPostedPence === 0 && p.lppEstimatedPence === 0 ? (
                'None charged or building up'
              ) : (
                <>
                  <Amount pence={p.lppPostedPence} /> charged
                  {p.lppEstimatedPence > 0 && (
                    <>
                      , <Amount pence={p.lppEstimatedPence} /> building up
                    </>
                  )}
                </>
              )}
            </dd>
          </div>
        </dl>
      )}
    </GlassCard>
  )
}

function Money({ label, pence, testId }: { label: string; pence: number | null; testId?: string }): JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="text-fg" data-testid={testId}>
        <Amount pence={pence} fallback="Not given" />
      </dd>
    </div>
  )
}
