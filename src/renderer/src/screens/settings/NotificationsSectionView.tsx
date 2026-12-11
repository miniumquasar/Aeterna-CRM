/**
 * Settings → Notifications, drawn. Your own: toasts when a notification
 * arrives, desktop notifications when AETERNA CRM isn't in front, and whether
 * deadlines and tasks are announced to you. The practice's (partners and
 * managers): how far ahead deadlines are announced, how many new notices
 * come as one summary, and desktop notifications on the practice's PCs.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useNotificationsSection(). Owned by the insights
 * domain.
 */
import type { ReactNode } from 'react'
import { Bell, Building, UserRound } from 'lucide-react'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { Field, GlassBadge, GlassButton, Select, Toggle } from '@renderer/components/ui'
import type { NotificationsSectionReady } from './useNotificationsSection'

export type NotificationsSectionViewProps = Omit<NotificationsSectionReady, 'state'>

function Block({ id, title, description, icon: Icon, children }: { id: string; title: string; description?: string; icon: typeof Bell; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className="hairline border-t pt-6 first:border-t-0 first:pt-0">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text" aria-hidden>
          <Icon size={17} strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <h3 id={id} className="font-display text-[15px] font-semibold text-fg">
            {title}
          </h3>
          {description && <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">{description}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

export function NotificationsSectionView(props: NotificationsSectionViewProps): JSX.Element {
  const { openNotifications } = props
  return (
    <div className="flex flex-col gap-6" data-testid="notifications-section">
      <ReadOnlyNote what="change notification settings" />
      <YourBlock {...props} />
      <PracticeBlock {...props} />
      <div className="flex flex-wrap items-center gap-2">
        <GlassButton variant="ghost" icon={Bell} onClick={openNotifications}>
          Open your notifications
        </GlassButton>
      </div>
    </div>
  )
}

function YourBlock({ personal, practiceDesktop, busy, osName, setPersonal }: NotificationsSectionViewProps): JSX.Element {
  return (
    <Block id="notifications-you" title="Your notifications" icon={UserRound} description="Deadlines, tasks, follow-ups, AML reviews and the practice’s own notices reach you on the bell and under Activity → Notifications. These choices are yours alone.">
      <div className="flex max-w-2xl flex-col gap-4">
        <Toggle checked={personal.toasts} disabled={busy} onChange={(v) => setPersonal('toasts', v)} label="Show a toast when a notification arrives" description="A note in the corner for a few seconds. The notification stays on the bell either way." />
        <Toggle
          checked={personal.desktop}
          disabled={busy || !practiceDesktop}
          onChange={(v) => setPersonal('desktop', v)}
          label="Desktop notifications when AETERNA CRM isn’t in front"
          description={practiceDesktop ? `Shown by ${osName}; clicking one brings the app forward on your notifications.` : 'Turned off for the whole practice by a partner or manager.'}
        />
        <Toggle checked={personal.deadlines} disabled={busy} onChange={(v) => setPersonal('deadlines', v)} label="Tell me about deadlines" description="Your deadlines and your clients’ as they come near, and again when they are overdue. Deadlines with nobody always reach partners and managers." />
        <Toggle checked={personal.tasks} disabled={busy} onChange={(v) => setPersonal('tasks', v)} label="Tell me about tasks" description="Tasks assigned to you, on the day they are due." />
      </div>
    </Block>
  )
}

function PracticeBlock({ practiceDesktop, canChangePractice, deadlineDays, deadlineOptions, summariseAbove, summaryOptions, busy, setDeadlineDays, setSummariseAbove, setPracticeDesktop }: NotificationsSectionViewProps): JSX.Element {
  const locked = !canChangePractice || busy
  return (
    <Block id="notifications-practice" title="The practice" icon={Building} description="How deadlines are announced to everyone. Partners and managers change these.">
      {!canChangePractice && (
        <p className="mb-4 text-[13px] text-fg-muted">
          <GlassBadge tone="neutral" size="sm">
            Partners and managers
          </GlassBadge>{' '}
          change these settings.
        </p>
      )}
      <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
        <Field label="Announce deadlines" hint="How far ahead a deadline is announced. Shortening this never takes a notice away.">
          <Select value={deadlineDays} onChange={setDeadlineDays} options={deadlineOptions} disabled={locked} />
        </Field>
        <Field label="One summary for many" hint="After an import, or on the first day, many deadlines come near at once: more than this arrive as one summary.">
          <Select value={summariseAbove} onChange={setSummariseAbove} options={summaryOptions} disabled={locked} />
        </Field>
      </div>
      <div className="mt-4 max-w-2xl">
        <Toggle checked={practiceDesktop} disabled={locked} onChange={setPracticeDesktop} label="Desktop notifications on the practice’s PCs" description="Off, nobody sees them, whatever their own choice. The licence keeps its own daily reminder in its last 30 days." />
      </div>
    </Block>
  )
}
