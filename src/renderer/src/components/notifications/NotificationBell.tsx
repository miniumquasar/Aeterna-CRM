/**
 * The title bar's bell: how many notifications need attention (red when one
 * is urgent), and a panel with the newest of them — Open, Done, Mark all
 * done — and a way to the full list (Activity → Notifications). Opening it
 * brings the list up to date and counts everything as seen. Escape or a
 * click outside closes it.
 *
 * It also carries what the main process pushes: the count whenever the
 * person's notifications change, a toast for each new one (unless the
 * person has turned toasts off), and the list when a desktop notification
 * is clicked.
 *
 * The panel is drawn at the top of the page (a portal), not inside the title
 * bar, so the bar's glass never holds it and "outside" means the whole page.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Bell, CheckCheck, X } from 'lucide-react'
import type { AppNotification } from '@shared/contracts/insights'
import { useApiEvent, useApiMutation, useApiQuery } from '../../lib/api'
import { cx } from '../../lib/cx'
import { navigate } from '../../stores/router'
import { useActor } from '../../stores/session'
import { GlassButton, GlassPanel, LoadProblem, Loading, Tooltip, toast } from '../ui'
import { NotificationItem } from './NotificationItem'
import { NOTIFICATION_QUERIES, countWords, openNotification, useBellStore } from './kit'

const SHOWN = 8

export function NotificationBell(): JSX.Element {
  const actor = useActor()
  const queryClient = useQueryClient()
  const { counts, panelOpen, setCounts, setPanelOpen } = useBellStore()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const [top, setTop] = useState(48)

  const count = useApiQuery('notifications.count', undefined, { enabled: !!actor, staleTime: 60_000, refetchInterval: 5 * 60_000 })
  const settings = useApiQuery('notifications.settings', undefined, { enabled: !!actor, staleTime: 5 * 60_000 })
  const list = useApiQuery('notifications.list', { view: 'open', limit: SHOWN }, { enabled: panelOpen && !!actor })

  const invalidate = useCallback((): void => {
    for (const c of NOTIFICATION_QUERIES) void queryClient.invalidateQueries({ queryKey: [c] })
  }, [queryClient])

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
  useApiEvent('notifications.openRequested', () => {
    setPanelOpen(false)
    navigate('activity', { tab: 'notifications' })
  })

  const refresh = useApiMutation('notifications.refresh', { invalidates: NOTIFICATION_QUERIES })
  const markRead = useApiMutation('notifications.markRead', { invalidates: ['notifications.count', 'notifications.list'] })
  const markDone = useApiMutation('notifications.markDone', { invalidates: NOTIFICATION_QUERIES })

  // Just below the bell, wherever the title bar is; measured before the panel is drawn.
  useLayoutEffect(() => {
    if (!panelOpen) return
    const place = (): void => {
      const r = button.current?.getBoundingClientRect()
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
    requestAnimationFrame(() => panel.current?.focus())
    refreshNow(undefined, { onSettled: () => markReadNow(undefined) })
  }, [panelOpen, refreshNow, markReadNow])

  const close = useCallback((): void => {
    setPanelOpen(false)
    button.current?.focus()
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

  const go = (n: AppNotification): void => {
    setPanelOpen(false)
    if (!openNotification(n)) toast.info('This notification doesn’t open a screen', { description: n.title })
  }

  const open = counts?.open ?? 0
  const urgent = counts?.urgent ?? 0
  const items = list.data

  const layer = panelOpen && (
    <>
      <button type="button" aria-label="Close notifications" tabIndex={-1} className="fixed inset-0 z-40 cursor-default" onClick={close} />
      <GlassPanel
        ref={panel}
        as="section"
        tone="raised"
        padding="none"
        role="dialog"
        aria-label="Notifications"
        tabIndex={-1}
        style={{ top }}
        className="fixed right-4 z-50 flex max-h-[min(70vh,40rem)] w-[min(26rem,calc(100vw-2rem))] flex-col shadow-2xl outline-none"
        data-testid="notification-panel"
      >
        <div className="hairline flex items-center justify-between gap-2 border-b px-4 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-fg">Notifications</h2>
            <p className="text-xs text-fg-muted">{countWords(counts)}</p>
          </div>
          <div className="flex items-center gap-1">
            {open > 0 && (
              <GlassButton size="sm" variant="ghost" icon={CheckCheck} loading={markDone.isPending} onClick={() => markDone.mutate({ ids: 'all' })} data-testid="notification-all-done">
                Mark all done
              </GlassButton>
            )}
            <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label="Close" onClick={close} />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {list.isError && !items ? (
            <LoadProblem size="sm" title="The notifications couldn’t be read" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
          ) : !items ? (
            <Loading label="Reading your notifications…" size="sm" className="py-6" />
          ) : items.length === 0 ? (
            <p className="px-2 py-8 text-center text-sm text-fg-muted">You’re all caught up.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {items.map((n) => (
                <NotificationItem key={n.id} n={n} compact onOpen={go} onDone={(x) => markDone.mutate({ ids: [x.id] })} busy={markDone.isPending} />
              ))}
            </ul>
          )}
        </div>
        <div className="hairline border-t px-4 py-2.5">
          <GlassButton
            size="sm"
            variant="ghost"
            onClick={() => {
              setPanelOpen(false)
              navigate('activity', { tab: 'notifications' })
            }}
            data-testid="notification-see-all"
          >
            See all notifications{open > SHOWN ? ` (${open})` : ''}
          </GlassButton>
        </div>
      </GlassPanel>
    </>
  )

  return (
    <>
      <span className="relative inline-flex">
        <Tooltip content={countWords(counts)} describe={false} disabled={panelOpen}>
          <GlassButton
            ref={button}
            variant="ghost"
            size="sm"
            iconOnly
            icon={Bell}
            aria-label={`Notifications: ${countWords(counts).toLowerCase()}`}
            aria-haspopup="dialog"
            aria-expanded={panelOpen}
            onClick={() => setPanelOpen(!panelOpen)}
            data-testid="notification-bell"
          />
        </Tooltip>
        {open > 0 && (
          <span
            className={cx(
              'pointer-events-none absolute -right-1 -top-1 min-w-[1.1rem] rounded-full px-1 text-center text-[10px] font-semibold tabular-nums leading-[1.1rem]',
              urgent ? 'bg-danger text-white' : 'bg-accent text-accent-fg'
            )}
            aria-hidden
            data-testid="notification-count"
          >
            {open > 99 ? '99+' : open}
          </span>
        )}
      </span>
      {typeof document !== 'undefined' && createPortal(layer, document.body)}
    </>
  )
}
