/**
 * Activity → Notifications, drawn: Needs attention or Done, Mark all (or
 * these) done and Notification settings, the chips for each kind, the urgent
 * line, and the notifications grouped by day, each with Open and Done (or
 * Open again, once done). Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from
 * useNotificationsTab(). Owned by the insights domain.
 */
import { BellOff, CheckCheck, Settings } from 'lucide-react'
import { NotificationItem } from '@renderer/components/notifications/NotificationItem'
import { EmptyState, GlassButton, LoadProblem, Loading, Segmented } from '@renderer/components/ui'
import { Chip } from '@renderer/screens/compliance/kit'
import type { NotificationsTabState } from './useNotificationsTab'

export function NotificationsTabView({ view, setView, openLabel, markAllDone, openSettings, kinds, urgent, list, open, markDone, reopen, busy }: NotificationsTabState): JSX.Element {
  return (
    <div className="flex flex-col gap-4" data-testid="notifications-tab">
      <div className="flex flex-wrap items-center justify-between gap-3" data-print="hide">
        <Segmented
          label="Which notifications"
          value={view}
          onChange={setView}
          options={[
            { value: 'open', label: openLabel },
            { value: 'done', label: 'Done' }
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          {markAllDone && (
            <GlassButton size="sm" icon={CheckCheck} loading={markAllDone.busy} onClick={markAllDone.run} data-testid="notifications-all-done">
              {markAllDone.label}
            </GlassButton>
          )}
          <GlassButton size="sm" variant="ghost" icon={Settings} onClick={openSettings}>
            Notification settings
          </GlassButton>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Kind" data-print="hide">
        {kinds.map((k) => (
          <Chip key={k.group ?? 'everything'} label={k.label} count={k.count} on={k.on} onToggle={k.toggle} />
        ))}
      </div>
      {urgent && (
        <p className="text-sm text-fg-muted">
          <span className="font-medium text-danger">{urgent}</span>: something overdue, or something wrong with the backups or the licence.
        </p>
      )}
      <NotificationList list={list} open={open} markDone={markDone} reopen={reopen} busy={busy} />
    </div>
  )
}

function NotificationList({ list, open, markDone, reopen, busy }: Pick<NotificationsTabState, 'list' | 'open' | 'markDone' | 'reopen' | 'busy'>): JSX.Element {
  if (list.state === 'error') return <LoadProblem title="Your notifications couldn’t be read" error={list.error} onRetry={list.retry} retrying={list.retrying} />
  if (list.state === 'loading') return <Loading label="Reading your notifications…" />
  if (list.state === 'empty') return <EmptyState icon={BellOff} tone="success" title={list.title} body={list.body} />
  return (
    <div className="flex flex-col gap-5" aria-busy={list.busy}>
      {list.groups.map((g) => (
        <section key={g.label} aria-label={g.label}>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-fg-muted">{g.label}</h2>
          <ul className="flex flex-col gap-2">
            {g.items.map((n) => (
              <NotificationItem key={n.id} n={n} onOpen={open} onDone={markDone} onReopen={reopen} busy={busy} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
