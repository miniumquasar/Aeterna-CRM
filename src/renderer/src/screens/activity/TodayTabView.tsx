/**
 * Activity → Today, drawn: how things stand (this PC, the licence, and for
 * partners and managers the backups), the most pressing notifications, what
 * Companies House noticed in the last day, and the day's changes from the
 * audit log — the time, what was done, the client and who did it, with chips
 * for each kind of change. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from useTodayTab().
 * Owned by the insights domain.
 */
import { Bell, CalendarClock, Landmark, Database, HardDrive, KeyRound, Radar, type LucideIcon } from 'lucide-react'
import { ACTIVITY_KIND_LABELS, type ActivityItem, type HealthTone } from '@shared/contracts/insights'
import { formatInstant } from '@shared/domain/dates'
import { NotificationItem } from '@renderer/components/notifications/NotificationItem'
import { Banner } from '@renderer/components/system/Banner'
import { DateInput, EmptyState, GlassButton, GlassPanel, LoadProblem, Loading, Segmented, Skeleton } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatDateTime, plural } from '@renderer/lib/format'
import { Chip } from '@renderer/screens/compliance/kit'
import { ChangesList } from '@renderer/screens/companies-house/kit'
import type { TodayAttention, TodayCompaniesHouse, TodayDayChanges, TodayHealth, TodayTabState } from './useTodayTab'

const TONE_DOT: Record<HealthTone, string> = { ok: 'bg-success', attention: 'bg-warning', problem: 'bg-danger', off: 'bg-fg-subtle' }
const TONE_WORDS: Record<HealthTone, string> = { ok: 'Working', attention: 'Needs a look', problem: 'Needs attention now', off: 'Not known' }

export function TodayTabView({ manager, health, attention, companiesHouse, dayChanges }: TodayTabState): JSX.Element {
  return (
    <div className="flex flex-col gap-[var(--gap-section)]" data-testid="today-tab">
      <Health manager={manager} health={health} />
      <NeedsAttention {...attention} />
      <CompaniesHouseChanges {...companiesHouse} />
      <DayChanges {...dayChanges} />
    </div>
  )
}

function HealthTile({ icon: Icon, title, tone, text, action, testId }: { icon: LucideIcon; title: string; tone: HealthTone; text: string; action?: JSX.Element; testId: string }): JSX.Element {
  return (
    <GlassPanel as="article" padding="sm" className="flex min-h-[7.5rem] flex-col" aria-label={`${title}: ${TONE_WORDS[tone]}`} data-testid={testId}>
      <div className="flex items-center gap-2 text-[13px] font-medium text-fg-muted">
        <Icon size={15} aria-hidden className="text-fg-subtle" />
        {title}
        <span className="ml-auto flex items-center gap-1.5 text-xs text-fg-subtle">
          <span className={cx('h-2 w-2 rounded-full', TONE_DOT[tone])} aria-hidden />
          {TONE_WORDS[tone]}
        </span>
      </div>
      <p className="mt-2 flex-1 text-sm leading-5 text-fg">{text}</p>
      {action && <div className="mt-2 -ml-2">{action}</div>}
    </GlassPanel>
  )
}

function Health({ manager, health }: { manager: boolean; health: TodayHealth }): JSX.Element {
  if (health.state === 'error') return <LoadProblem size="sm" title="How things stand couldn’t be read" error={health.error} onRetry={health.retry} retrying={health.retrying} />
  if (health.state === 'loading') {
    return (
      <div className={cx('grid gap-3 sm:grid-cols-2', manager ? 'xl:grid-cols-3' : '')} aria-busy="true">
        {Array.from({ length: manager ? 3 : 2 }, (_, i) => (
          <GlassPanel key={i} padding="sm" className="min-h-[7.5rem]">
            <Skeleton lines={3} />
          </GlassPanel>
        ))}
      </div>
    )
  }
  const { health: h, nextBackup: next } = health
  return (
    <section aria-label="How things stand" className="flex flex-col gap-3">
      {h.notices.map((n) => (
        <Banner key={n.id} tone={n.level === 'warning' ? 'warning' : 'info'} icon={Database} title={n.message} body={`Noted at ${formatDateTime(n.at)}.`} label="Start-up notice" />
      ))}
      <div className={cx('grid gap-3 sm:grid-cols-2', manager && 'xl:grid-cols-3')}>
        <HealthTile testId="health-database" icon={Database} title="This PC" tone={h.database.tone} text={h.database.text} />
        <HealthTile
          testId="health-licence"
          icon={KeyRound}
          title="Licence"
          tone={h.licence.tone}
          text={h.licence.text}
          action={
            <GlassButton size="sm" variant="ghost" onClick={health.openLicence}>
              Licence
            </GlassButton>
          }
        />
        {h.backups && (
          <HealthTile
            testId="health-backups"
            icon={HardDrive}
            title="Backups"
            tone={h.backups.tone}
            text={`${h.backups.text}${next ? ` ${next}` : ''}`}
            action={
              <GlassButton size="sm" variant="ghost" onClick={health.openBackups}>
                Backups in Settings
              </GlassButton>
            }
          />
        )}
      </div>
    </section>
  )
}

function NeedsAttention({ summary, items, problem, openAll, open, markDone, busy }: TodayAttention): JSX.Element {
  // Whether anything shows under the header: with nothing, the header keeps no room below it, as a GlassCard's.
  const body = problem !== null || items.length > 0
  return (
    <GlassPanel as="section" aria-labelledby="needs-attention">
      {/* As a GlassCard's header: one row, the text wrapping beside the button while it keeps 16rem; narrower
          (a zoomed window), the button goes below, its 16px row gap less its 4px lift keeping it 12px down. */}
      <div className={cx('flex flex-wrap items-start justify-between gap-x-3 gap-y-4', body && 'mb-3')}>
        <div className="min-w-[16rem] flex-1">
          <h2 id="needs-attention" className="font-display text-[15px] font-semibold leading-6 text-fg">
            Needs attention
          </h2>
          <p className="mt-0.5 text-[13px] text-fg-muted">{summary}</p>
        </div>
        {/* Lifted 4px, so the 32px button is centred on the title's 24px line, as a GlassCard's actions are. */}
        <GlassButton size="sm" icon={Bell} className="-mt-1 shrink-0" onClick={openAll} data-testid="today-open-notifications">
          All notifications
        </GlassButton>
      </div>
      {problem ? (
        <LoadProblem size="sm" title="Your notifications couldn’t be read" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
      ) : items.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {items.map((n) => (
            <NotificationItem key={n.id} n={n} compact onOpen={open} onDone={markDone} busy={busy} />
          ))}
        </ul>
      ) : null}
    </GlassPanel>
  )
}

/**
 * What the Companies House check and stream noticed in the last day, red
 * flags first, each line naming the client; a manager can run the check
 * from here, and open the watch screen with See every change. Says plainly
 * when the check isn't set up.
 */
function CompaniesHouseChanges({ summary, check, openSetup, changes, emptyText, openWatch }: TodayCompaniesHouse): JSX.Element {
  return (
    <GlassPanel as="section" aria-labelledby="today-companies-house" data-testid="today-companies-house">
      {/* As Needs attention's header: one row while the text keeps 16rem, the buttons below it when narrower. */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-4">
        <div className="min-w-[16rem] flex-1">
          <h2 id="today-companies-house" className="font-display text-[15px] font-semibold leading-6 text-fg">
            Companies House today
          </h2>
          <p className="mt-0.5 text-[13px] text-fg-muted">{summary}</p>
        </div>
        {/* Lifted 4px, so a row of 32px buttons is centred on the title's 24px line. */}
        <div className="-mt-1 flex shrink-0 flex-wrap gap-2">
          {check ? (
            <GlassButton size="sm" icon={Landmark} onClick={check.run} disabled={check.disabled} data-testid="today-ch-check">
              {check.label}
            </GlassButton>
          ) : null}
          {openSetup ? (
            <GlassButton size="sm" onClick={openSetup}>
              Set up Companies House
            </GlassButton>
          ) : null}
        </div>
      </div>
      {changes.state === 'error' ? (
        <LoadProblem size="sm" title="The Companies House changes couldn’t be read" error={changes.error} onRetry={changes.retry} retrying={changes.retrying} />
      ) : changes.state === 'loading' ? (
        <Skeleton className="h-16" />
      ) : changes.items.length ? (
        <ChangesList changes={changes.items} showClient limit={12} />
      ) : (
        <p className="text-[13px] text-fg-muted">{emptyText}</p>
      )}
      {/* The footer: the watch screen holds every change, not only the last day's (managers and partners, as its route). */}
      {openWatch && (
        <div className="mt-3 flex justify-end" data-print="hide">
          <GlassButton size="sm" variant="ghost" icon={Radar} onClick={openWatch} data-testid="today-ch-see-every-change">
            See every change
          </GlassButton>
        </div>
      )}
    </GlassPanel>
  )
}

/** '09:41' for an instant, in UK time. */
const clock = (iso: string): string => formatInstant(iso).split(', ')[1] ?? ''

function DayChanges(d: TodayDayChanges): JSX.Element {
  const { data, kind, today } = d
  return (
    <GlassPanel as="section" aria-labelledby="day-changes">
      {/* The toolbar is too wide to sit beside the title in a narrow window, so this row wraps; its 18px row gap
          less the toolbar's 6px lift keeps the wrapped toolbar 12px below the text, as before. */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-[18px]">
        <div>
          <h2 id="day-changes" className="font-display text-[15px] font-semibold leading-6 text-fg">
            {d.title}
          </h2>
          <p className="mt-0.5 text-[13px] text-fg-muted">{d.subtitle}</p>
        </div>
        {/* Lifted 6px, so the first row of 36px controls is centred on the title's 24px line. */}
        <div className="-mt-1.5 flex flex-wrap items-center gap-2" data-print="hide">
          <Segmented
            size="sm"
            label="Which day"
            value={d.dayChoice}
            onChange={d.chooseDay}
            options={[
              { value: 'today', label: 'Today' },
              { value: 'yesterday', label: 'Yesterday' },
              { value: 'other', label: 'A date' }
            ]}
          />
          <DateInput aria-label="Day" value={d.day} max={today} onChange={(v) => v && d.setDay(v)} className="w-40" />
          {d.who && (
            <Segmented
              size="sm"
              label="Whose changes"
              value={d.who.value}
              onChange={d.who.set}
              options={[
                { value: 'everyone', label: 'Everyone’s' },
                { value: 'me', label: 'Mine' }
              ]}
            />
          )}
        </div>
      </div>
      {data && d.kinds.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Kind of change">
          <Chip label="Every kind" count={data.total} on={kind === null} onToggle={() => d.setKind(null)} />
          {d.kinds.map(([k, n]) => (
            <Chip key={k} label={ACTIVITY_KIND_LABELS[k]} count={n} on={kind === k} onToggle={() => d.setKind(kind === k ? null : k)} />
          ))}
        </div>
      )}
      {d.problem ? (
        <LoadProblem size="sm" title="The day’s changes couldn’t be read" error={d.problem.error} onRetry={d.problem.retry} retrying={d.problem.retrying} />
      ) : !data ? (
        <Loading label="Reading the day’s changes…" />
      ) : d.items.length === 0 ? (
        <EmptyState size="sm" icon={CalendarClock} title={d.emptyTitle} body={d.emptyBody} />
      ) : (
        <ol className="hairline divide-y" data-testid="day-changes" aria-busy={d.busy}>
          {d.items.map((i) => (
            <ChangeRow key={i.id} item={i} openClient={d.openClient} />
          ))}
        </ol>
      )}
      {data?.truncated && (
        <p className="mt-3 text-xs text-fg-muted">
          The latest {formatCount(d.items.length)} of {plural(data.total, 'change')} are listed. Security → Audit log holds them all.
        </p>
      )}
    </GlassPanel>
  )
}

function ChangeRow({ item, openClient }: { item: ActivityItem; openClient: (clientId: number) => void }): JSX.Element {
  return (
    <li className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-sm">
      <span className="w-12 shrink-0 text-xs tabular-nums text-fg-muted">{clock(item.at)}</span>
      <span className="min-w-0 flex-1 text-fg">{item.summary}</span>
      {item.client && (
        <button type="button" className="max-w-[16rem] truncate text-xs text-accent-text underline-offset-2 hover:underline focus-visible:underline" onClick={() => openClient(item.client!.id)}>
          {item.client.name}
        </button>
      )}
      <span className="w-36 truncate text-right text-xs text-fg-muted">{item.byApp ? 'The app' : item.who}</span>
    </li>
  )
}
