/**
 * The client file's Deadlines tab, drawn: the client's open deadlines with
 * the basis for each, in two headed groups (Due within 12 months, and
 * Later: periods under way, 07 §36.3), what can't be worked out yet (and
 * where to put it right), the periods kept as history (07 §6), and the
 * filed and not-needed ones; for a winding-down client with no day the
 * business ceased, the banner "Add the date it stopped (Stop deadlines…)",
 * and for a former client, how many open deadlines are hidden (07 §36.5;
 * 03_UI_Spec §9a.2). Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useClientDeadlinesTab().
 * Owned by the compliance domain.
 */
import { CalendarCheck2, CalendarClock, CalendarX2, CircleHelp, ListPlus, RefreshCw } from 'lucide-react'
import { EmptyState, GlassButton, GlassCard, Loading } from '@renderer/components/ui'
import { Banner } from '@renderer/components/system/Banner'
import { plural } from '@renderer/lib/format'
import { ClientProblem, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { DeadlineDialog } from './DeadlineDialog'
import { DeadlineTable } from './DeadlineTable'
import type { ClientDeadlinesTabState } from './useClientDeadlinesTab'

export function ClientDeadlinesTabView(s: ClientDeadlinesTabState): JSX.Element {
  if (s.problem) return <ClientProblem error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} what="The deadlines" />
  if (!s.data) return <Loading label="Loading the deadlines…" />
  const d = s.data

  const dialog = s.open && <DeadlineDialog deadline={s.open.deadline} mode={s.open.mode} onClose={s.closeDeadline} />
  // Open with no known outcome, kept as history (07 §6): shown whether or not the practice still acts for the client.
  const historicCard = d.historic.length > 0 && (
    <GlassCard title="Historic periods" subtitle="Periods the master workbook listed with no outcome. They are not on the worklist." padding="sm">
      <DeadlineTable caption="Historic periods" rows={d.historic} today={d.today} showClient={false} onOpen={s.openDeadline} keepOrder />
    </GlassCard>
  )

  if (d.noLonger) {
    return (
      <div className="flex flex-col gap-[var(--gap-section)]">
        <EmptyState
          icon={CalendarClock}
          title={`No deadlines: ${d.client.noLonger?.toLowerCase() ?? 'no longer a client'}`}
          body={
            <>
              <p>Deadlines are worked out only for clients the practice acts for now. Any closed ones are kept below.</p>
              {s.hiddenOpen && (
                <p className="mt-2" data-testid="deadlines-hidden-open">
                  {`${plural(s.hiddenOpen.count, 'open deadline')} ${s.hiddenOpen.count === 1 ? 'is' : 'are'} hidden because ${s.hiddenOpen.client} is a former client`}
                </p>
              )}
            </>
          }
        />
        {historicCard}
        {d.done.length > 0 && (
          <GlassCard title="Filed and not needed" subtitle={plural(d.done.length, 'deadline')} padding="sm">
            <DeadlineTable caption="Filed and not needed" rows={d.done} today={d.today} showClient={false} onOpen={s.openDeadline} keepOrder />
          </GlassCard>
        )}
        {dialog}
      </div>
    )
  }

  const recheckButton = (
    <GlassButton size="sm" variant="ghost" icon={RefreshCw} loading={s.rechecking} data-print="hide" onClick={s.recheck}>
      Work out again
    </GlassButton>
  )

  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      {s.stopDateMissing && (
        <Banner
          tone="warning"
          icon={CalendarX2}
          label="The date it stopped"
          testId="deadlines-add-stop-date"
          title="Add the date it stopped (Stop deadlines…)"
          body={`${s.stopDateMissing.client} is ${s.stopDateMissing.status.toLowerCase()}, but the day the business ceased isn’t recorded. Until it is, no new deadline opening after today is worked out.`}
        />
      )}

      {d.cannotWorkOut.length > 0 && (
        <GlassCard tone="warning" title="Can’t be worked out yet" subtitle="Each of these services needs one more fact before its deadlines can be worked out.">
          <ul className="flex flex-col gap-3">
            {d.cannotWorkOut.map((n) => (
              <li key={`${n.service}:${n.kind}`} className="flex flex-wrap items-start justify-between gap-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-fg">{n.serviceLabel}</span>
                  <span className="block text-[13px] leading-5 text-fg-muted">{n.need}</span>
                </span>
                <GlassButton size="sm" onClick={() => s.openFix(n.fix)} data-print="hide">
                  {n.fix === 'record' ? 'Open the record' : n.fix === 'registers' ? 'Open Registers' : 'Open the services'}
                </GlassButton>
              </li>
            ))}
          </ul>
        </GlassCard>
      )}

      <GlassCard title="Open deadlines" subtitle={d.open.length ? plural(d.open.length, 'deadline') : undefined} actions={recheckButton} padding="sm">
        {s.openGroups.length === 0 ? (
          <div className="px-2 py-2">
            {d.hasDeadlineServices ? (
              <QuietEmpty icon={CalendarCheck2} title="Nothing open" body="Every deadline worked out from this client’s services is filed or not needed." />
            ) : (
              <QuietEmpty
                icon={CircleHelp}
                title="No services that give deadlines"
                body="Add the client’s services (accounts, Corporation Tax, VAT, payroll, Self Assessment…) and their deadlines are worked out from the year end, VAT periods and registers."
                action={
                  <GlassButton size="sm" icon={ListPlus} onClick={s.openServices}>
                    Add services
                  </GlassButton>
                }
              />
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {s.openGroups.map((g) => (
              <section key={g.key} aria-label={g.label} className="flex flex-col gap-1" data-testid={`deadline-group-${g.key}`}>
                <h3 className="px-2 pt-1 text-[13px] font-medium text-fg">
                  {g.label} ({g.count})
                </h3>
                <DeadlineTable caption={g.label} rows={g.rows} today={d.today} showClient={false} onOpen={s.openDeadline} />
              </section>
            ))}
          </div>
        )}
      </GlassCard>

      {historicCard}

      {d.done.length > 0 && (
        <GlassCard title="Filed and not needed" subtitle={`${plural(d.done.length, 'deadline')}, newest first`} padding="sm">
          <DeadlineTable caption="Filed and not needed" rows={d.done} today={d.today} showClient={false} onOpen={s.openDeadline} keepOrder />
        </GlassCard>
      )}
      {dialog}
    </div>
  )
}
