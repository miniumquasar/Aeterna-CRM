/**
 * Settings → Notifications: state and actions for NotificationsSectionView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * insights domain.
 *
 * What it holds:
 *  - `notifications.settings`: your own choices (toasts, desktop
 *    notifications, deadlines, tasks), the practice's (how far ahead deadlines
 *    are announced, how many new notices come as one summary, desktop
 *    notifications on the practice's PCs) and whether this person may change
 *    the practice's (a partner or manager);
 *  - `notifications.saveSettings` for every change, as it is made, with its
 *    toasts; it invalidates through NOTIFICATION_SETTINGS_QUERIES;
 *  - the choice shown in each list (the saved one, or the default when the
 *    saved one isn't a choice on the list);
 *  - the operating system's name, for the line that says who shows a desktop
 *    notification: Windows, or macOS on a Mac (lib/platform.ts, asked each
 *    time the hook runs);
 *  - the way to Activity → Notifications.
 *
 *   const n = useNotificationsSection()
 *   if (n.state === 'ready') <NotificationsSectionView {...n} />
 */
import type { Channel } from '@shared/ipc/contract'
import { DEADLINE_DAYS_CHOICES, DEFAULT_NOTIFICATION_SETTINGS, type NotificationSettings, type NotificationSettingsInput } from '@shared/contracts/insights'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { osName } from '@renderer/lib/platform'
import { navigate } from '@renderer/stores/router'

/** What a saved change makes stale: the section's own read. */
export const NOTIFICATION_SETTINGS_QUERIES: readonly Channel[] = ['notifications.settings']

/** Announce deadlines: how far ahead. */
export const DEADLINE_OPTIONS: readonly SelectOption<string>[] = DEADLINE_DAYS_CHOICES.map((c) => ({ value: String(c.value), label: c.label }))

/** One summary for many: how many new notices at once become one summary. */
export const SUMMARY_OPTIONS: readonly SelectOption<string>[] = [3, 5, 10, 20].map((n) => ({ value: String(n), label: `More than ${n} at once` }))

/** Your own choices, by name. */
export type PersonalChoice = keyof NotificationSettings['personal']

export interface NotificationsSectionReady {
  state: 'ready'
  /** Your own choices as saved. */
  personal: NotificationSettings['personal']
  /** Whether desktop notifications are on for the practice's PCs; off, nobody's own choice can turn them on. */
  practiceDesktop: boolean
  /** Whether this person may change the practice's choices (a partner or manager). */
  canChangePractice: boolean
  /** Announce deadlines: the choice shown. */
  deadlineDays: string
  deadlineOptions: readonly SelectOption<string>[]
  /** One summary for many: the choice shown. */
  summariseAbove: string
  summaryOptions: readonly SelectOption<string>[]
  /** Whether a change is being saved; the choices wait until it is. */
  busy: boolean
  /** The operating system that shows a desktop notification, by name: 'Windows', or 'macOS' on a Mac. */
  osName: 'macOS' | 'Windows'
  setPersonal: (choice: PersonalChoice, on: boolean) => void
  setDeadlineDays: (value: string) => void
  setSummariseAbove: (value: string) => void
  setPracticeDesktop: (on: boolean) => void
  openNotifications: () => void
}

export type NotificationsSectionState =
  | { state: 'loading' }
  | { state: 'error'; title: string; error: unknown; retry: () => void; retrying: boolean }
  | NotificationsSectionReady

export function useNotificationsSection(): NotificationsSectionState {
  const settings = useApiQuery('notifications.settings', undefined)
  const save = useApiMutation('notifications.saveSettings', {
    invalidates: NOTIFICATION_SETTINGS_QUERIES,
    onSuccess: () => toast.success('Notification settings saved'),
    onError: (e) => toast.error('The settings couldn’t be saved', { description: e.message })
  })

  if (settings.isPending) return { state: 'loading' }
  if (settings.isError) return { state: 'error', title: 'The notification settings couldn’t be read', error: settings.error, retry: () => void settings.refetch(), retrying: settings.isFetching }

  const s: NotificationSettings = settings.data
  const change = (patch: NotificationSettingsInput): void => save.mutate(patch)
  const fallback = DEFAULT_NOTIFICATION_SETTINGS.practice
  const deadlineDays = String(s.practice.deadlineDays)
  const summariseAbove = String(s.practice.summariseAbove)

  return {
    state: 'ready',
    personal: s.personal,
    practiceDesktop: s.practice.desktop,
    canChangePractice: s.canChangePractice,
    deadlineDays: DEADLINE_OPTIONS.some((c) => c.value === deadlineDays) ? deadlineDays : String(fallback.deadlineDays),
    deadlineOptions: DEADLINE_OPTIONS,
    summariseAbove: SUMMARY_OPTIONS.some((c) => c.value === summariseAbove) ? summariseAbove : String(fallback.summariseAbove),
    summaryOptions: SUMMARY_OPTIONS,
    busy: save.isPending,
    osName: osName(),
    setPersonal: (choice, on) => change({ personal: { [choice]: on } }),
    setDeadlineDays: (value) => change({ practice: { deadlineDays: Number(value) } }),
    setSummariseAbove: (value) => change({ practice: { summariseAbove: Number(value) } }),
    setPracticeDesktop: (on) => change({ practice: { desktop: on } }),
    openNotifications: () => navigate('activity', { tab: 'notifications' })
  }
}
