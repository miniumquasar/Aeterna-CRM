/**
 * Activity → Notifications: state and actions for NotificationsTabView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * insights domain.
 *
 * Its channels:
 *  - `notifications.list` for the view chosen (Needs attention or Done, up to
 *    500, the last list kept while another is read) and `notifications.count`
 *    for the Needs attention count and the urgent line;
 *  - opening the tab runs `notifications.refresh` and then
 *    `notifications.markRead`, so the list is up to date and everything
 *    counts as seen;
 *  - Done, and Mark all (or these) done after an ask, run
 *    `notifications.markDone`; Open again runs `notifications.reopen`; each
 *    with its toast.
 * Every mutation invalidates through NOTIFICATION_QUERIES.
 *
 * The kind chosen filters the list; a kind with nothing left in it
 * (everything marked done) falls back to the whole list.
 *
 *   const tab = useNotificationsTab()
 *   <NotificationsTabView {...tab} />
 */
import { useEffect, useMemo, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { NOTIFICATION_GROUPS, type AppNotification, type NotificationGroup } from '@shared/contracts/insights'
import { notificationGroup } from '@shared/domain/notifications'
import { NOTIFICATION_QUERIES, groupLabel, groupNotifications, openNotification } from '@renderer/components/notifications/kit'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'

/** Which notifications: those needing attention, or those done in the last 90 days. */
export type NotificationsView = 'open' | 'done'

/** "No … notifications need attention." for each kind. */
const NONE_OF: Record<NotificationGroup, string> = { deadlines: 'deadline', tasks: 'task', followUps: 'follow-up', aml: 'AML', practice: 'backup or licence', people: 'people', other: 'other' }

/** One chip of the kind filter: Everything (group null), then each kind with something in it. */
export interface NotificationKindChip {
  group: NotificationGroup | null
  label: string
  /** How many are in it; undefined while the list is being read. */
  count: number | undefined
  on: boolean
  toggle: () => void
}

/** The list: being read, couldn't be read (with Try again), nothing to show (and why), or the day groups. */
export type NotificationsList =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  | { state: 'empty'; title: string; body: string }
  | {
      state: 'ready'
      groups: ReadonlyArray<{ label: string; items: readonly AppNotification[] }>
      /** Another view's list is being read while the last one shows. */
      busy: boolean
    }

export interface NotificationsTabState {
  view: NotificationsView
  setView: (view: NotificationsView) => void
  /** 'Needs attention · 3', or 'Needs attention' when nothing is open. */
  openLabel: string
  /** Mark all done (or these, with a kind chosen), on Needs attention while something shows; null otherwise. */
  markAllDone: { label: string; busy: boolean; run: () => void } | null
  openSettings: () => void
  kinds: readonly NotificationKindChip[]
  /** '2 urgent notifications', on Needs attention while one is urgent; null otherwise. */
  urgent: string | null
  list: NotificationsList
  /** Goes where the notification points, or says it opens no screen. */
  open: (n: AppNotification) => void
  markDone: (n: AppNotification) => void
  reopen: (n: AppNotification) => void
  /** A notification is being marked done or put back. */
  busy: boolean
}

export function useNotificationsTab(): NotificationsTabState {
  const [view, setView] = useState<NotificationsView>('open')
  const [group, setGroup] = useState<NotificationGroup | null>(null)
  const confirm = useConfirm()
  const list = useApiQuery('notifications.list', { view, limit: 500 }, { placeholderData: keepPreviousData, staleTime: 15_000 })
  const counts = useApiQuery('notifications.count', undefined, { staleTime: 15_000 })
  const refresh = useApiMutation('notifications.refresh', { invalidates: NOTIFICATION_QUERIES })
  const markRead = useApiMutation('notifications.markRead', { invalidates: NOTIFICATION_QUERIES })
  const done = useApiMutation('notifications.markDone', {
    invalidates: NOTIFICATION_QUERIES,
    onSuccess: (r) => toast.success(r.done === 1 ? 'Marked done' : `${formatCount(r.done)} marked done`),
    onError: (e) => toast.error('That couldn’t be marked done', { description: e.message })
  })
  const reopen = useApiMutation('notifications.reopen', {
    invalidates: NOTIFICATION_QUERIES,
    onSuccess: (n) => toast.success('Back on your list', { description: n.title }),
    onError: (e) => toast.error('That couldn’t be put back', { description: e.message })
  })

  // Up to date when the screen opens, and everything counts as seen.
  const refreshNow = refresh.mutate
  const markReadNow = markRead.mutate
  useEffect(() => {
    refreshNow(undefined, { onSettled: () => markReadNow(undefined) })
  }, [refreshNow, markReadNow])

  const items = list.data
  const groupCounts = useMemo(() => {
    const out = new Map<NotificationGroup, number>()
    for (const n of items ?? []) out.set(n.group, (out.get(n.group) ?? 0) + 1)
    return out
  }, [items])
  // A kind with nothing left in it (everything marked done) falls back to the whole list.
  const chosen = group !== null && items && (groupCounts.get(group) ?? 0) > 0 ? group : null
  const shown = useMemo(() => (items ?? []).filter((n) => chosen === null || notificationGroup(n.kind) === chosen), [items, chosen])
  const groups = useMemo(() => groupNotifications(shown, view), [shown, view])

  const allDone = async (): Promise<void> => {
    const ids = shown.map((n) => n.id)
    if (!ids.length) return
    const all = chosen === null
    const yes = await confirm({
      title: all ? `Mark all ${plural(ids.length, 'notification')} done?` : `Mark these ${plural(ids.length, 'notification')} done?`,
      body: 'They move to Done, where they stay for 90 days and can be put back. Nothing else changes.',
      confirmLabel: 'Mark them done'
    })
    if (yes) done.mutate({ ids: all ? 'all' : ids })
  }

  const c = counts.data
  const kinds: NotificationKindChip[] = [
    { group: null, label: 'Everything', count: items?.length, on: chosen === null, toggle: () => setGroup(null) },
    ...NOTIFICATION_GROUPS.filter((g) => (groupCounts.get(g) ?? 0) > 0).map((g) => ({
      group: g,
      label: groupLabel(g),
      count: groupCounts.get(g),
      on: chosen === g,
      toggle: () => setGroup(chosen === g ? null : g)
    }))
  ]

  const shownList: NotificationsList =
    list.isError && !items
      ? { state: 'error', error: list.error, retry: () => void list.refetch(), retrying: list.isFetching }
      : !items
        ? { state: 'loading' }
        : shown.length === 0
          ? {
              state: 'empty',
              title: view === 'open' ? (chosen === null ? 'Nothing needs your attention' : `No ${NONE_OF[chosen]} notifications need attention`) : 'Nothing marked done in the last 90 days',
              body:
                view === 'open'
                  ? 'Deadlines, tasks, follow-ups, AML reviews and the practice’s own notices appear here as they come up, with a count on the bell. The app takes one off the list itself once what it was about is dealt with.'
                  : 'Notifications you mark done, and those the app marks done, stay here for 90 days.'
            }
          : { state: 'ready', groups, busy: list.isPlaceholderData }

  return {
    view,
    setView,
    openLabel: c?.open ? `Needs attention · ${formatCount(c.open)}` : 'Needs attention',
    markAllDone: view === 'open' && shown.length > 0 ? { label: chosen === null ? 'Mark all done' : 'Mark these done', busy: done.isPending, run: () => void allDone() } : null,
    openSettings: () => navigate('settings', { section: 'notifications' }),
    kinds,
    urgent: view === 'open' && c && c.urgent > 0 ? plural(c.urgent, 'urgent notification') : null,
    list: shownList,
    open: (n) => {
      if (!openNotification(n)) toast.info('This notification doesn’t open a screen', { description: n.title })
    },
    markDone: (n) => done.mutate({ ids: [n.id] }),
    reopen: (n) => reopen.mutate({ id: n.id }),
    busy: done.isPending || reopen.isPending
  }
}
