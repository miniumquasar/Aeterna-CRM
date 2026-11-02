/**
 * One notification: what it is, when, the client it is about, and Open
 * (where it points) with Done — or Open again, once done. `compact` for
 * the bell's panel and Home.
 */
import { ArrowUpRight, Check, RotateCcw } from 'lucide-react'
import type { AppNotification } from '@shared/contracts/insights'
import { cx } from '../../lib/cx'
import { formatRelative } from '../../lib/format'
import { GlassButton, Tooltip } from '../ui'
import { GROUP_ICONS, SEVERITY_BAR, SEVERITY_WORDS, groupLabel } from './kit'

export interface NotificationItemProps {
  n: AppNotification
  compact?: boolean
  onOpen: (n: AppNotification) => void
  onDone?: (n: AppNotification) => void
  onReopen?: (n: AppNotification) => void
  busy?: boolean
}

export function NotificationItem({ n, compact = false, onOpen, onDone, onReopen, busy = false }: NotificationItemProps): JSX.Element {
  const Icon = GROUP_ICONS[n.group]
  const done = n.doneAt !== null
  const unread = !done && n.readAt === null
  return (
    <li className={cx('relative flex gap-3 overflow-hidden rounded-xl glass-sunken', compact ? 'px-3 py-2.5' : 'px-4 py-3', done && 'opacity-80')} data-testid="notification" data-unread={unread ? 'true' : undefined}>
      {/* A done notification's bar is the strong hairline: still there, muted beside the severity colours. */}
      <span className={cx('absolute inset-y-0 left-0 w-[3px]', done ? 'bg-[color:var(--hairline-strong)]' : SEVERITY_BAR[n.severity])} aria-hidden />
      <span className={cx('mt-0.5 flex shrink-0 items-center justify-center rounded-lg bg-fg/[0.05] text-fg-muted', compact ? 'h-7 w-7' : 'h-8 w-8')} aria-hidden>
        <Icon size={compact ? 14 : 16} strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cx(compact ? 'text-[13px]' : 'text-sm', 'leading-5 text-fg', unread && 'font-semibold')}>
          <span className="sr-only">{done ? '' : SEVERITY_WORDS[n.severity]}</span>
          {n.title}
        </p>
        {n.body && <p className={cx('mt-0.5 text-[13px] leading-5 text-fg-muted', compact && 'line-clamp-2')}>{n.body}</p>}
        <p className="mt-1 text-xs leading-5 text-fg-subtle">
          {groupLabel(n.group)} · {formatRelative(done ? n.doneAt : n.createdAt)}
          {n.client ? ` · ${n.client.name}` : ''}
          {done && n.doneReason === 'dealt_with' ? ' · Dealt with' : done && n.doneReason === 'expired' ? ' · Replaced by a newer notice' : ''}
        </p>
      </div>
      {compact ? (
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          {n.route && (
            <Tooltip content="Open" describe={false}>
              <GlassButton size="sm" variant="ghost" iconOnly icon={ArrowUpRight} onClick={() => onOpen(n)} aria-label={`Open: ${n.title}`} data-testid="notification-open" />
            </Tooltip>
          )}
          {!done && onDone && (
            <Tooltip content="Done" describe={false}>
              <GlassButton size="sm" variant="ghost" iconOnly icon={Check} onClick={() => onDone(n)} disabled={busy} aria-label={`Mark done: ${n.title}`} data-testid="notification-done" />
            </Tooltip>
          )}
          {done && onReopen && (
            <Tooltip content="Open again" describe={false}>
              <GlassButton size="sm" variant="ghost" iconOnly icon={RotateCcw} onClick={() => onReopen(n)} disabled={busy} aria-label={`Open again: ${n.title}`} />
            </Tooltip>
          )}
        </div>
      ) : (
        <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-start">
          {n.route && (
            <GlassButton size="sm" variant="ghost" onClick={() => onOpen(n)} aria-label={`Open: ${n.title}`} data-testid="notification-open">
              Open
            </GlassButton>
          )}
          {!done && onDone && (
            <GlassButton size="sm" variant="ghost" onClick={() => onDone(n)} disabled={busy} aria-label={`Mark done: ${n.title}`} data-testid="notification-done">
              Done
            </GlassButton>
          )}
          {done && onReopen && (
            <GlassButton size="sm" variant="ghost" onClick={() => onReopen(n)} disabled={busy} aria-label={`Open again: ${n.title}`}>
              Open again
            </GlassButton>
          )}
        </div>
      )}
    </li>
  )
}
