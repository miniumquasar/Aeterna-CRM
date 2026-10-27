/**
 * The clients with a conversation, those needing a look first: each with
 * its newest item, how long ago, and its open follow-ups. Owned by the
 * comms domain.
 */
import { CalendarClock } from 'lucide-react'
import type { ConversationRow } from '@shared/contracts/comms'
import { GlassBadge, Reference } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatRelative } from '@renderer/lib/format'
import { ChannelIcon } from './kit'

export function ConversationList({ rows, selectedId, onSelect }: { rows: readonly ConversationRow[]; selectedId: number | null; onSelect: (clientId: number) => void }): JSX.Element {
  return (
    <ul className="flex flex-col gap-1" aria-label="Conversations" data-testid="conversation-list">
      {rows.map((r) => {
        const selected = r.client.id === selectedId
        return (
          <li key={r.client.id}>
            <button
              type="button"
              aria-current={selected ? 'true' : undefined}
              onClick={() => onSelect(r.client.id)}
              className={cx('flex w-full flex-col gap-1 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus', selected ? 'bg-accent-soft' : 'hover:bg-fg/[0.05]')}
              data-testid="conversation-row"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  {r.attention && <span className="h-2 w-2 shrink-0 rounded-full bg-danger" aria-hidden />}
                  <span className="truncate text-sm font-medium text-fg">{r.client.name}</span>
                  {r.client.noLonger && (
                    <GlassBadge tone="neutral" size="sm">
                      {r.client.noLonger}
                    </GlassBadge>
                  )}
                </span>
                <span className="shrink-0 whitespace-nowrap text-xs text-fg-muted">{formatRelative(r.lastAt)}</span>
              </span>
              <span className="flex items-center gap-1.5 text-xs text-fg-muted">
                <ChannelIcon channel={r.lastChannel} size={12} className="shrink-0" />
                <span className="truncate">{r.lastSummary}</span>
              </span>
              <span className="flex items-center justify-between gap-2 text-xs">
                <Reference className="text-fg-subtle">{r.client.code}</Reference>
                {r.openFollowUps > 0 && (
                  <GlassBadge tone={r.overdueFollowUps > 0 ? 'danger' : r.attention ? 'warning' : 'info'} size="sm" icon={CalendarClock}>
                    {r.overdueFollowUps > 0 ? `${r.overdueFollowUps} overdue` : r.openFollowUps === 1 ? '1 follow-up' : `${r.openFollowUps} follow-ups`}
                  </GlassBadge>
                )}
              </span>
              {r.attention && <span className="sr-only">Needs a look: a follow-up is due.</span>}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
