/**
 * The title bar's bell, drawn: how many notifications need attention (red
 * when one is urgent), and a panel with the newest of them — Open, Done, Mark
 * all done — and a way to the full list (Activity → Notifications). A click
 * outside closes it. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useNotificationBell().
 * Owned by the insights domain.
 *
 * The panel is drawn at the top of the page (a portal), not inside the title
 * bar, so the bar's glass never holds it and "outside" means the whole page.
 *
 * On a Mac the panel's subtitle and its list carry data-private, so presenting
 * mode blurs them (P9.74z, M-031): the portal puts them outside the title
 * bar's data-private span. Off a Mac nothing is marked.
 */
import { createPortal } from 'react-dom'
import { Bell, CheckCheck, X } from 'lucide-react'
import { GlassButton, GlassPanel, LoadProblem, Loading, Tooltip } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { isMac } from '@renderer/lib/platform'
import { NotificationItem } from './NotificationItem'
import type { BellList, NotificationBellState } from './useNotificationBell'

export function NotificationBellView({ buttonRef, panelRef, summary, label, badge, panelOpen, toggle, close, top, list, markAllDone, open, markDone, busy, seeAllLabel, seeAll }: NotificationBellState): JSX.Element {
  // Presenting mode blurs what is marked private on a Mac (P9.74z); off a Mac nothing is marked.
  const priv = isMac() ? { 'data-private': '' } : {}
  const layer = panelOpen && (
    <>
      <button type="button" aria-label="Close notifications" tabIndex={-1} className="fixed inset-0 z-40 cursor-default" onClick={close} />
      <GlassPanel
        ref={panelRef}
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
            <p className="text-xs text-fg-muted" {...priv}>
              {summary}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {markAllDone && (
              <GlassButton size="sm" variant="ghost" icon={CheckCheck} loading={markAllDone.busy} onClick={markAllDone.run} data-testid="notification-all-done">
                Mark all done
              </GlassButton>
            )}
            <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label="Close" onClick={close} />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3" {...priv}>
          <PanelList list={list} open={open} markDone={markDone} busy={busy} />
        </div>
        <div className="hairline border-t px-4 py-2.5">
          <GlassButton size="sm" variant="ghost" onClick={seeAll} data-testid="notification-see-all">
            {seeAllLabel}
          </GlassButton>
        </div>
      </GlassPanel>
    </>
  )

  return (
    <>
      <span className="relative inline-flex">
        <Tooltip content={summary} describe={false} disabled={panelOpen}>
          <GlassButton
            ref={buttonRef}
            variant="ghost"
            size="sm"
            iconOnly
            icon={Bell}
            aria-label={label}
            aria-haspopup="dialog"
            aria-expanded={panelOpen}
            onClick={toggle}
            data-testid="notification-bell"
          />
        </Tooltip>
        {badge && (
          <span
            className={cx(
              'pointer-events-none absolute -right-1 -top-1 min-w-[1.1rem] rounded-full px-1 text-center text-[10px] font-semibold tabular-nums leading-[1.1rem]',
              badge.urgent ? 'bg-danger text-white' : 'bg-accent text-accent-fg'
            )}
            aria-hidden
            data-testid="notification-count"
          >
            {badge.text}
          </span>
        )}
      </span>
      {typeof document !== 'undefined' && createPortal(layer, document.body)}
    </>
  )
}

function PanelList({ list, open, markDone, busy }: { list: BellList } & Pick<NotificationBellState, 'open' | 'markDone' | 'busy'>): JSX.Element {
  if (list.state === 'error') return <LoadProblem size="sm" title="The notifications couldn’t be read" error={list.error} onRetry={list.retry} retrying={list.retrying} />
  if (list.state === 'loading') return <Loading label="Reading your notifications…" size="sm" className="py-6" />
  if (list.items.length === 0) return <p className="px-2 py-8 text-center text-sm text-fg-muted">You’re all caught up.</p>
  return (
    <ul className="flex flex-col gap-2">
      {list.items.map((n) => (
        <NotificationItem key={n.id} n={n} compact onOpen={open} onDone={markDone} busy={busy} />
      ))}
    </ul>
  )
}
