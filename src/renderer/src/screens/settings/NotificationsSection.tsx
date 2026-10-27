/**
 * Settings → Notifications. Your own: toasts when a notification arrives,
 * desktop notifications when AETERNA CRM isn't in front, and whether
 * deadlines and tasks are announced to you. The practice's (partners and
 * managers): how far ahead deadlines are announced, how many new notices
 * come as one summary, and desktop notifications on the practice's PCs.
 * Owned by the insights domain.
 */
import type { ReactNode } from 'react'
import { Bell, Building, UserRound } from 'lucide-react'
import { DEADLINE_DAYS_CHOICES, type NotificationSettings, type NotificationSettingsInput } from '@shared/contracts/insights'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { Field, GlassBadge, GlassButton, Loading, LoadProblem, Select, Toggle, toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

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

const SUMMARY_CHOICES = [3, 5, 10, 20].map((n) => ({ value: String(n), label: `More than ${n} at once` }))

export default function NotificationsSection(): JSX.Element {
  const settings = useApiQuery('notifications.settings', undefined)
  const save = useApiMutation('notifications.saveSettings', {
    invalidates: ['notifications.settings'],
    onSuccess: () => toast.success('Notification settings saved'),
    onError: (e) => toast.error('The settings couldn’t be saved', { description: e.message })
  })
  if (settings.isPending) return <Loading label="Reading your notification settings…" />
  if (settings.isError) return <LoadProblem size="sm" title="The notification settings couldn’t be read" error={settings.error} onRetry={() => void settings.refetch()} retrying={settings.isFetching} />
  const s: NotificationSettings = settings.data
  const change = (patch: NotificationSettingsInput): void => save.mutate(patch)
  const busy = save.isPending

  return (
    <div className="flex flex-col gap-6" data-testid="notifications-section">
      <ReadOnlyNote what="change notification settings" />
      <Block id="notifications-you" title="Your notifications" icon={UserRound} description="Deadlines, tasks, follow-ups, AML reviews and the practice’s own notices reach you on the bell and under Activity → Notifications. These choices are yours alone.">
        <div className="flex max-w-2xl flex-col gap-4">
          <Toggle checked={s.personal.toasts} disabled={busy} onChange={(v) => change({ personal: { toasts: v } })} label="Show a toast when a notification arrives" description="A note in the corner for a few seconds. The notification stays on the bell either way." />
          <Toggle
            checked={s.personal.desktop}
            disabled={busy || !s.practice.desktop}
            onChange={(v) => change({ personal: { desktop: v } })}
            label="Desktop notifications when AETERNA CRM isn’t in front"
            description={s.practice.desktop ? 'Shown by Windows; clicking one brings the app forward on your notifications.' : 'Turned off for the whole practice by a partner or manager.'}
          />
          <Toggle checked={s.personal.deadlines} disabled={busy} onChange={(v) => change({ personal: { deadlines: v } })} label="Tell me about deadlines" description="Your deadlines and your clients’ as they come near, and again when they are overdue. Deadlines with nobody always reach partners and managers." />
          <Toggle checked={s.personal.tasks} disabled={busy} onChange={(v) => change({ personal: { tasks: v } })} label="Tell me about tasks" description="Tasks assigned to you, on the day they are due." />
        </div>
      </Block>
      <Block id="notifications-practice" title="The practice" icon={Building} description="How deadlines are announced to everyone. Partners and managers change these.">
        {!s.canChangePractice && (
          <p className="mb-4 text-[13px] text-fg-muted">
            <GlassBadge tone="neutral" size="sm">
              Partners and managers
            </GlassBadge>{' '}
            change these settings.
          </p>
        )}
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
          <Field label="Announce deadlines" hint="How far ahead a deadline is announced. Shortening this never takes a notice away.">
            <Select
              value={String(DEADLINE_DAYS_CHOICES.some((c) => c.value === s.practice.deadlineDays) ? s.practice.deadlineDays : 30)}
              onChange={(v) => change({ practice: { deadlineDays: Number(v) } })}
              options={DEADLINE_DAYS_CHOICES.map((c) => ({ value: String(c.value), label: c.label }))}
              disabled={!s.canChangePractice || busy}
            />
          </Field>
          <Field label="One summary for many" hint="After an import, or on the first day, many deadlines come near at once: more than this arrive as one summary.">
            <Select
              value={SUMMARY_CHOICES.some((c) => c.value === String(s.practice.summariseAbove)) ? String(s.practice.summariseAbove) : '5'}
              onChange={(v) => change({ practice: { summariseAbove: Number(v) } })}
              options={SUMMARY_CHOICES}
              disabled={!s.canChangePractice || busy}
            />
          </Field>
        </div>
        <div className="mt-4 max-w-2xl">
          <Toggle checked={s.practice.desktop} disabled={!s.canChangePractice || busy} onChange={(v) => change({ practice: { desktop: v } })} label="Desktop notifications on the practice’s PCs" description="Off, nobody sees them, whatever their own choice. The licence keeps its own daily reminder in its last 30 days." />
        </div>
      </Block>
      <div className="flex flex-wrap items-center gap-2">
        <GlassButton variant="ghost" icon={Bell} onClick={() => navigate('activity', { tab: 'notifications' })}>
          Open your notifications
        </GlassButton>
      </div>
    </div>
  )
}
