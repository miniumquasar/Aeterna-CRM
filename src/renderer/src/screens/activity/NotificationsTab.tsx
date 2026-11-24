/**
 * Activity → Notifications: everything this person has been told — their
 * own, and what is sent to partners and managers — to work through. Open
 * goes where it points; Done takes it off the list; Mark all done clears
 * them. The app marks a notification done itself when what it was about is
 * dealt with (a deadline filed, a task completed). Done ones stay under
 * Done for 90 days and can be put back.
 */
import { useEffect, useMemo, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { BellOff, CheckCheck, Settings } from 'lucide-react'
import { NOTIFICATION_GROUPS, type AppNotification, type NotificationGroup } from '@shared/contracts/insights'
import { notificationGroup } from '@shared/domain/notifications'
import { NotificationItem } from '@renderer/components/notifications/NotificationItem'
import { NOTIFICATION_QUERIES, groupLabel, groupNotifications, openNotification } from '@renderer/components/notifications/kit'
import { EmptyState, GlassButton, LoadProblem, Loading, Segmented, toast, useConfirm } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { Chip } from '@renderer/screens/compliance/kit'

type View = 'open' | 'done'

/** "No … notifications need attention." for each kind. */
const NONE_OF: Record<NotificationGroup, string> = { deadlines: 'deadline', tasks: 'task', followUps: 'follow-up', aml: 'AML', practice: 'backup or licence', people: 'people', other: 'other' }

export default function NotificationsTab(): JSX.Element {
  const [view, setView] = useState<View>('open')
  const [group, setGroup] = useState<NotificationGroup | null>(null)
  const confirm = useConfirm()
  const list = useApiQuery('notifications.list', { view, limit: 500 }, { placeholderData: keepPreviousData, staleTime: 15_000 })
  const counts = useApiQuery('notifications.count', undefined, { staleTime: 15_000 })
  const refresh = useApiMutation('notifications.refresh', { invalidates: NOTIFICATION_QUERIES })
  const markRead = useApiMutation('notifications.markRead', { invalidates: ['notifications.count', 'notifications.list'] })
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

  const open = (n: AppNotification): void => {
    if (!openNotification(n)) toast.info('This notification doesn’t open a screen', { description: n.title })
  }

  const c = counts.data
  return (
    <div className="flex flex-col gap-4" data-testid="notifications-tab">
      <div className="flex flex-wrap items-center justify-between gap-3" data-print="hide">
        <Segmented
          label="Which notifications"
          value={view}
          onChange={(v) => {
            setView(v)
          }}
          options={[
            { value: 'open', label: c?.open ? `Needs attention · ${formatCount(c.open)}` : 'Needs attention' },
            { value: 'done', label: 'Done' }
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          {view === 'open' && shown.length > 0 && (
            <GlassButton size="sm" icon={CheckCheck} loading={done.isPending} onClick={() => void allDone()} data-testid="notifications-all-done">
              Mark {chosen === null ? 'all' : 'these'} done
            </GlassButton>
          )}
          <GlassButton size="sm" variant="ghost" icon={Settings} onClick={() => navigate('settings', { section: 'notifications' })}>
            Notification settings
          </GlassButton>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Kind" data-print="hide">
        <Chip label="Everything" count={items?.length} on={chosen === null} onToggle={() => setGroup(null)} />
        {NOTIFICATION_GROUPS.filter((g) => (groupCounts.get(g) ?? 0) > 0).map((g) => (
          <Chip key={g} label={groupLabel(g)} count={groupCounts.get(g)} on={chosen === g} onToggle={() => setGroup(chosen === g ? null : g)} />
        ))}
      </div>
      {view === 'open' && c && c.urgent > 0 && (
        <p className="text-sm text-fg-muted">
          <span className="font-medium text-danger">{plural(c.urgent, 'urgent notification')}</span>: something overdue, or something wrong with the backups or the licence.
        </p>
      )}
      {list.isError && !items ? (
        <LoadProblem title="Your notifications couldn’t be read" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
      ) : !items ? (
        <Loading label="Reading your notifications…" />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={BellOff}
          tone="success"
          title={view === 'open' ? (chosen === null ? 'Nothing needs your attention' : `No ${NONE_OF[chosen]} notifications need attention`) : 'Nothing marked done in the last 90 days'}
          body={
            view === 'open'
              ? 'Deadlines, tasks, follow-ups, AML reviews and the practice’s own notices appear here as they come up, with a count on the bell. The app takes one off the list itself once what it was about is dealt with.'
              : 'Notifications you mark done, and those the app marks done, stay here for 90 days.'
          }
        />
      ) : (
        <div className="flex flex-col gap-5" aria-busy={list.isPlaceholderData}>
          {groups.map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-fg-muted">{g.label}</h2>
              <ul className="flex flex-col gap-2">
                {g.items.map((n) => (
                  <NotificationItem key={n.id} n={n} onOpen={open} onDone={(x) => done.mutate({ ids: [x.id] })} onReopen={(x) => reopen.mutate({ id: x.id })} busy={done.isPending || reopen.isPending} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
