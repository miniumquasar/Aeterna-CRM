/**
 * The title bar's bell: state and actions for NotificationBellView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * insights domain.
 *
 * Its channels:
 *  - `notifications.count` and `notifications.settings` while someone is
 *    signed in (the count again every five minutes), and the newest open
 *    `notifications.list` while the panel is open;
 *  - opening the panel runs `notifications.refresh` and then
 *    `notifications.markRead`, so the list is up to date and everything
 *    counts as seen; Done and Mark all done run `notifications.markDone`;
 *    each invalidates through NOTIFICATION_QUERIES;
 *  - what the main process pushes: `notifications.changed` and
 *    `notifications.raised` read the notifications again through
 *    NOTIFICATION_QUERIES, the raised one with the new counts and a toast for
 *    each new notification (unless the person has turned toasts off, or the
 *    panel is open), and `notifications.openRequested` (a desktop
 *    notification clicked) goes to Activity → Notifications.
 *
 * The counts and whether the panel is open live in the bell's store (kit.ts).
 * The panel sits just below the bell, takes the focus when it opens (the
 * panel itself, not a button in it, so pressing Enter straight away can't
 * mark everything done) and gives it back to the bell when it closes; Escape
 * closes it.
 *
 *   const bell = useNotificationBell()
 *   <NotificationBellView {...bell} />
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AppNotification } from '@shared/contracts/insights'
import { toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { NOTIFICATION_QUERIES, countWords, openNotification, useBellStore } from './kit'

/** How many of the newest open notifications the panel shows. */
export const BELL_SHOWN = 8

/** The panel's list: being read, couldn't be read (with Try again), or read (empty when all caught up). */
export type BellList =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  | { state: 'ready'; items: readonly AppNotification[] }

export interface NotificationBellState {
  /** The bell button: measured to place the panel, and given the focus back when the panel closes. */
  buttonRef: RefObject<HTMLButtonElement>
  /** The panel, focused when it opens. */
  panelRef: RefObject<HTMLElement>
  /** 'Nothing needs your attention' / '3 need attention, 1 urgent': the tooltip and the panel's subtitle. */
  summary: string
  /** What a screen reader hears for the bell. */
  label: string
  /** The count on the bell ('99+' above 99), red when one is urgent; null when nothing is open. */
  badge: { text: string; urgent: boolean } | null
  panelOpen: boolean
  toggle: () => void
  close: () => void
  /** Where the panel's top edge goes, in pixels: just below the bell. */
  top: number
  list: BellList
  /** Mark every open notification done; null when nothing is open. */
  markAllDone: { run: () => void; busy: boolean } | null
  /** Go where a notification points (or say it points nowhere), closing the panel. */
  open: (n: AppNotification) => void
  markDone: (n: AppNotification) => void
  /** A notification is being marked done. */
  busy: boolean
  /** 'See all notifications', with the count when there are more than the panel shows. */
  seeAllLabel: string
  seeAll: () => void
}

export function useNotificationBell(): NotificationBellState {
  const actor = useActor()
  const queryClient = useQueryClient()
  const { counts, panelOpen, setCounts, setPanelOpen } = useBellStore()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const [top, setTop] = useState(48)

  const count = useApiQuery('notifications.count', undefined, { enabled: !!actor, staleTime: 60_000, refetchInterval: 5 * 60_000 })
  const settings = useApiQuery('notifications.settings', undefined, { enabled: !!actor, staleTime: 5 * 60_000 })
  const list = useApiQuery('notifications.list', { view: 'open', limit: BELL_SHOWN }, { enabled: panelOpen && !!actor })

  const invalidate = useCallback((): void => {
    for (const c of NOTIFICATION_QUERIES) void queryClient.invalidateQueries({ queryKey: [c] })
  }, [queryClient])

  const seeAll = (): void => {
    setPanelOpen(false)
    navigate('activity', { tab: 'notifications' })
  }

  useEffect(() => {
    if (count.data) setCounts(count.data)
  }, [count.data, setCounts])

  useApiEvent('notifications.changed', () => invalidate())
  useApiEvent('notifications.raised', (payload) => {
    setCounts({ open: payload.open, unread: payload.unread, urgent: payload.urgent })
    invalidate()
    if (settings.data?.personal.toasts === false || useBellStore.getState().panelOpen) return
    for (const n of payload.items) {
      const show = n.severity === 'danger' ? toast.error : n.severity === 'warning' ? toast.warning : n.severity === 'success' ? toast.success : toast.info
      show(n.title, { description: n.body ?? undefined, durationMs: 8_000, action: n.route ? { label: 'Open', onClick: () => void openNotification(n) } : undefined })
    }
  })
  useApiEvent('notifications.openRequested', seeAll)

  const refresh = useApiMutation('notifications.refresh', { invalidates: NOTIFICATION_QUERIES })
  const markRead = useApiMutation('notifications.markRead', { invalidates: NOTIFICATION_QUERIES })
  const markDone = useApiMutation('notifications.markDone', { invalidates: NOTIFICATION_QUERIES })

  // Just below the bell, wherever the title bar is; measured before the panel is drawn.
  useLayoutEffect(() => {
    if (!panelOpen) return
    const place = (): void => {
      const r = buttonRef.current?.getBoundingClientRect()
      if (r) setTop(Math.round(r.bottom + 8))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [panelOpen])

  // Opening the panel brings the list up to date and counts everything as seen. Focus goes to the panel
  // itself, not a button in it, so pressing Enter straight away can't mark everything done.
  const refreshNow = refresh.mutate
  const markReadNow = markRead.mutate
  useEffect(() => {
    if (!panelOpen) return
    requestAnimationFrame(() => panelRef.current?.focus())
    refreshNow(undefined, { onSettled: () => markReadNow(undefined) })
  }, [panelOpen, refreshNow, markReadNow])

  const close = useCallback((): void => {
    setPanelOpen(false)
    buttonRef.current?.focus()
  }, [setPanelOpen])

  useEffect(() => {
    if (!panelOpen) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panelOpen, close])

  const openCount = counts?.open ?? 0
  const urgent = counts?.urgent ?? 0
  const items = list.data
  const summary = countWords(counts)

  return {
    buttonRef,
    panelRef,
    summary,
    label: `Notifications: ${summary.toLowerCase()}`,
    badge: openCount > 0 ? { text: openCount > 99 ? '99+' : String(openCount), urgent: urgent > 0 } : null,
    panelOpen,
    toggle: () => setPanelOpen(!panelOpen),
    close,
    top,
    list: list.isError && !items ? { state: 'error', error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : !items ? { state: 'loading' } : { state: 'ready', items },
    markAllDone: openCount > 0 ? { run: () => markDone.mutate({ ids: 'all' }), busy: markDone.isPending } : null,
    open: (n) => {
      setPanelOpen(false)
      if (!openNotification(n)) toast.info('This notification doesn’t open a screen', { description: n.title })
    },
    markDone: (n) => markDone.mutate({ ids: [n.id] }),
    busy: markDone.isPending,
    seeAllLabel: `See all notifications${openCount > BELL_SHOWN ? ` (${openCount})` : ''}`,
    seeAll
  }
}
