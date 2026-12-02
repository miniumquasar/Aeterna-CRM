/**
 * The Accounting periods card, drawn (07 §36.7, *The screens*; 02_AppFlow
 * §13.10; 03_UI_Spec §9a.2 *Assumed shortened*): on the client file's
 * Deadlines tab, each period of account and each recorded Corporation Tax
 * period with its dates and its source, *Recorded* (with how it changed),
 * *From a filing* and *Worked out* as plain muted text, *Assumed shortened*
 * as a warning badge. For a manager or partner, *Change the accounting
 * period…* in the card's header; on an assumed-shortened period, *Confirm
 * as shortened* and *It was extended*; on a recorded one, *Change…* and
 * *Remove*. Above the periods, Companies House's notes where its period or
 * accounts due date differs, each with its action for a manager or
 * partner: *Record Companies House's period* (the Change dialog,
 * prefilled) or *Use Companies House's date* (an override, asked first);
 * nothing is applied without a person (C15.32d). The Change dialog
 * (ChangePeriodView) opens over it. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useAccountingPeriods(). Owned by the compliance domain.
 */
import { CalendarCheck, CalendarRange, Check, Landmark, Pencil, Trash2, TrendingUp } from 'lucide-react'
import type { AccountingPeriodChange, ListedPeriod } from '@shared/contracts/compliance'
import { formatYearEnd } from '@shared/domain/clients'
import { GlassBadge, GlassCard, GlassTable, Loading, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate, plural } from '@renderer/lib/format'
import { ClientProblem, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { ChangePeriodView } from './ChangePeriodView'
import type { AccountingPeriodsState, ChNoteState } from './useAccountingPeriods'

/** How a recorded period changed, after its source: 'Recorded · shortened'. */
const CHANGE_WORDS: Record<AccountingPeriodChange, string> = {
  shortened: 'shortened',
  extended: 'extended',
  one_off: 'a one-off',
  first: 'the first period',
  final: 'the final period',
  correction: 'a correction'
}

export function AccountingPeriodsView(s: AccountingPeriodsState): JSX.Element | null {
  if (!s.available) return null
  const d = s.problem ? undefined : s.data
  const assumed = d?.periods.some((p) => p.source === 'assumed_shortened') ?? false
  const subtitle = d
    ? [d.yearEnd ? `Year end ${formatYearEnd(d.yearEnd, true)}` : 'No year end on the record', d.periods.length ? plural(d.periods.length, 'period') : null].filter(Boolean).join(' · ')
    : undefined

  return (
    <>
      <GlassCard
        title="Accounting periods"
        subtitle={subtitle}
        padding="sm"
        data-testid="accounting-periods"
        actions={
          s.canChange && d ? (
            <WriteButton size="sm" icon={CalendarRange} onClick={s.startChange} data-print="hide" data-testid="period-change">
              Change the accounting period…
            </WriteButton>
          ) : undefined
        }
      >
        {s.problem ? (
          <ClientProblem error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} size="sm" what="The accounting periods" />
        ) : !d ? (
          <Loading label="Loading the accounting periods…" />
        ) : d.periods.length === 0 ? (
          <div className="flex flex-col gap-3">
            <CompaniesHouseNotes notes={s.companiesHouse} />
            <div className="px-2 py-2">
              <QuietEmpty
                icon={CalendarRange}
                title="No periods yet"
                body="Periods are worked out from the client’s year end and incorporation date. Add the year end on the record, or record a period with Change the accounting period…."
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <CompaniesHouseNotes notes={s.companiesHouse} />
            {assumed && (
              <p role="note" className="mx-2 rounded-xl border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] leading-5 text-fg">
                The year end changed, so a period that ends sooner was taken as shortened. Confirm it, or record that it was extended: its deadlines follow what is recorded.
              </p>
            )}
            <GlassTable caption="Accounting periods" columns={columns(s)} rows={d.periods} rowKey={rowKey} stickyHeader={false} dense />
          </div>
        )}
      </GlassCard>
      {s.dialog.open && <ChangePeriodView {...s.dialog} />}
    </>
  )
}

/** Companies House's notes, each with its action when it is offered. */
function CompaniesHouseNotes({ notes }: { notes: readonly ChNoteState[] }): JSX.Element | null {
  if (notes.length === 0) return null
  return (
    <section aria-label="Companies House" className="mx-2 flex flex-col gap-2" data-testid="period-ch-notes">
      {notes.map((n) => (
        <div key={n.key} role="note" data-ch-note={n.code} className="flex flex-wrap items-center gap-3 rounded-xl border border-info/25 bg-info-soft px-3 py-2">
          <Landmark size={15} className="shrink-0 text-info" aria-hidden />
          <p className="min-w-0 flex-1 text-[13px] leading-5 text-fg">{n.message}</p>
          {n.offered && (
            <WriteButton
              size="sm"
              icon={n.code === 'ch_period_differs' ? CalendarRange : CalendarCheck}
              onClick={n.act}
              loading={n.acting}
              disabled={n.disabled}
              data-print="hide"
              data-testid={n.code === 'ch_period_differs' ? 'period-ch-record' : 'period-ch-use-date'}
            >
              {n.actionLabel}
            </WriteButton>
          )}
        </div>
      ))}
    </section>
  )
}

const rowKey = (p: ListedPeriod): string => `${p.scope}:${p.id ?? 'derived'}:${p.startsOn}:${p.endsOn}`

function columns(s: AccountingPeriodsState): Column<ListedPeriod>[] {
  const cols: Column<ListedPeriod>[] = [
    {
      id: 'period',
      header: 'Period',
      cell: (p) => (
        <span className="flex min-w-0 flex-col">
          <span className="text-[13px] text-fg">
            {formatDate(p.startsOn)} to {formatDate(p.endsOn)}
          </span>
          {p.first && <span className="text-[12px] text-fg-muted">The first period, from incorporation</span>}
        </span>
      )
    },
    {
      id: 'kind',
      header: 'Kind',
      cell: (p) => <span className="text-[13px] text-fg-muted">{p.scope === 'ct' ? 'Corporation Tax period' : 'Period of account'}</span>,
      hideBelow: 'md'
    },
    {
      id: 'source',
      header: 'Source',
      cell: (p) => <Source period={p} />
    }
  ]
  if (s.canChange) cols.push({ id: 'actions', header: <span className="sr-only">Actions</span>, align: 'end', cell: (p) => <Actions s={s} period={p} /> })
  return cols
}

function Source({ period: p }: { period: ListedPeriod }): JSX.Element {
  if (p.source === 'assumed_shortened') {
    return (
      <GlassBadge size="sm" tone="warning" dot>
        {p.sourceLabel}
      </GlassBadge>
    )
  }
  return (
    <span className="flex min-w-0 flex-col text-[13px] text-fg-muted">
      <span>{p.source === 'recorded' && p.change ? `${p.sourceLabel} · ${CHANGE_WORDS[p.change]}` : p.sourceLabel}</span>
      {p.source === 'recorded' && p.origin === 'companies_house' && <span className="text-[12px]">Companies House’s period</span>}
      {p.source === 'recorded' && p.origin === 'stop' && <span className="text-[12px]">From the stop</span>}
    </span>
  )
}

function Actions({ s, period: p }: { s: AccountingPeriodsState; period: ListedPeriod }): JSX.Element | null {
  if (p.source === 'assumed_shortened') {
    return (
      <span className="flex flex-wrap justify-end gap-2" data-print="hide">
        <WriteButton size="sm" icon={Check} onClick={() => s.confirmShortened(p)} data-testid="period-confirm-shortened">
          Confirm as shortened
        </WriteButton>
        <WriteButton size="sm" variant="ghost" icon={TrendingUp} onClick={() => s.itWasExtended(p)} data-testid="period-was-extended">
          It was extended
        </WriteButton>
      </span>
    )
  }
  if (!s.editable(p)) return null
  return (
    <span className="flex flex-wrap justify-end gap-2" data-print="hide">
      <WriteButton size="sm" variant="ghost" icon={Pencil} onClick={() => s.changeRecorded(p)} aria-label={`Change the period ${formatDate(p.startsOn)} to ${formatDate(p.endsOn)}`}>
        Change…
      </WriteButton>
      <WriteButton
        size="sm"
        variant="ghost"
        icon={Trash2}
        onClick={() => s.removeRecorded(p)}
        loading={s.removing === p.id}
        disabled={s.removing !== null && s.removing !== p.id}
        aria-label={`Remove the period ${formatDate(p.startsOn)} to ${formatDate(p.endsOn)}`}
      >
        Remove
      </WriteButton>
    </span>
  )
}
