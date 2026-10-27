/**
 * One conversation, newest first: the emails and WhatsApp messages sent,
 * and the calls, meetings, notes and messages received that were logged.
 * Each item shows what it was, when, who with, what happened to it and
 * where its follow-up stands; a follow-up can be marked done (with Undo),
 * a logged item changed, and any item removed. Used by the Communications
 * screen and the client file. Owned by the comms domain.
 */
import { useState } from 'react'
import { Check, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import type { Communication } from '@shared/contracts/comms'
import type { CivilDate } from '@shared/domain/dates'
import { GlassButton, GlassPanel, Reference, toast, useConfirm } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { COMMS_QUERIES, ChannelIcon, FollowUpBadge, StatusBadge, happenedWords, itemTitle, kindWords } from './kit'

export interface TimelineProps {
  items: readonly Communication[]
  today: CivilDate
  /** Names the client on each item (the practice-wide view). */
  showClient?: boolean
  onOpenClient?: (clientId: number) => void
  /** Opens the item to change it (logged items only). */
  onEdit: (item: Communication) => void
  /** Only the open follow-ups' rows (the follow-ups list): tighter, no body. */
  compact?: boolean
  label?: string
}

/** Marks a follow-up done (with Undo) or reopens it. */
export function useFollowUpActions(): { complete: (item: Communication, done: boolean, quiet?: boolean) => void; pending: boolean } {
  const mutation = useApiMutation('comms.completeFollowUp', { invalidates: COMMS_QUERIES })
  const complete = (item: Communication, done: boolean, quiet = false): void => {
    mutation.mutate(
      { id: item.id, done },
      {
        onSuccess: () => {
          if (quiet) return
          if (done) toast.success('Followed up', { description: `${itemTitle(item)} · ${item.client.name}`, action: { label: 'Undo', onClick: () => complete(item, false, true) } })
          else toast.info('Follow-up reopened', { description: `${itemTitle(item)} · ${item.client.name}` })
        },
        onError: (err) => toast.error(done ? 'The follow-up couldn’t be marked done' : 'The follow-up couldn’t be reopened', { description: err.message })
      }
    )
  }
  return { complete, pending: mutation.isPending }
}

export function Timeline({ items, today, showClient = false, onOpenClient, onEdit, compact = false, label = 'Conversation' }: TimelineProps): JSX.Element {
  void today
  const confirm = useConfirm()
  const followUp = useFollowUpActions()
  const remove = useApiMutation('comms.delete', { invalidates: COMMS_QUERIES })
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set())

  const del = async (item: Communication): Promise<void> => {
    const sent = item.status !== 'logged'
    const ok = await confirm({
      title: sent ? 'Remove this message from the conversation?' : `Remove this ${kindWords(item).toLowerCase()}?`,
      body: sent ? 'The message itself isn’t recalled: it has already gone. Only the record of it goes.' : 'It goes from the client’s conversation. This can’t be undone.',
      confirmLabel: sent ? 'Remove the record' : 'Remove',
      tone: 'danger'
    })
    if (!ok) return
    remove.mutate(
      { id: item.id },
      {
        onSuccess: () => toast.success('Removed', { description: `${itemTitle(item)} · ${item.client.name}` }),
        onError: (err) => toast.error('It couldn’t be removed', { description: err.message })
      }
    )
  }

  return (
    <ol className={cx('flex flex-col', compact ? 'gap-1.5' : 'gap-2.5')} aria-label={label} data-testid="timeline">
      {items.map((item) => {
        const open = expanded.has(item.id)
        const long = item.body.length > 320 || item.body.split('\n').length > 5
        const toggle = (): void =>
          setExpanded((s) => {
            const next = new Set(s)
            if (next.has(item.id)) next.delete(item.id)
            else next.add(item.id)
            return next
          })
        const title = itemTitle(item)
        return (
          <li key={item.id}>
            <GlassPanel as="article" padding="sm" className={cx('flex gap-3', item.followUpState === 'overdue' && 'ring-1 ring-danger/30')} aria-label={`${kindWords(item)}: ${title}`} data-testid="timeline-item">
              <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl', item.direction === 'incoming' ? 'bg-accent-soft text-accent-text' : 'bg-info-soft text-info')} aria-hidden>
                <ChannelIcon channel={item.channel} size={15} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {showClient && (
                    <button type="button" className="min-w-0 truncate text-sm font-medium text-accent-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus" onClick={() => onOpenClient?.(item.client.id)}>
                      {item.client.name}
                    </button>
                  )}
                  <span className="min-w-0 truncate text-sm font-medium text-fg">{title}</span>
                  <StatusBadge item={item} />
                  <FollowUpBadge item={item} />
                </div>
                <p className="mt-0.5 text-xs text-fg-muted">
                  {item.subject ? `${kindWords(item)} · ` : ''}
                  {happenedWords(item)}
                  {item.author ? ` · ${item.author.name}` : ''}
                  {item.templateKey ? ` · template ${item.templateKey.replace(/_/g, ' ')}` : ''}
                </p>
                {item.recipients && (
                  <p className="mt-0.5 truncate text-xs text-fg-muted">
                    To <Reference className="text-fg-muted">{item.recipients}</Reference>
                  </p>
                )}
                {item.error && (
                  <p className="mt-1 text-xs text-danger" role="status">
                    {item.error}
                  </p>
                )}
                {!compact && (
                  <p className={cx('mt-1.5 whitespace-pre-line text-[13px] leading-5 text-fg', !open && long && 'line-clamp-3')}>{item.body}</p>
                )}
                {!compact && long && (
                  <GlassButton size="sm" variant="ghost" className="-ml-2 mt-0.5" onClick={toggle} aria-expanded={open}>
                    {open ? 'Show less' : 'Show the whole message'}
                  </GlassButton>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-1" data-print="hide">
                  {(item.followUpState === 'due' || item.followUpState === 'overdue') && (
                    <WriteButton size="sm" icon={Check} loading={followUp.pending} onClick={() => followUp.complete(item, true)} data-testid="follow-up-done">
                      Follow-up done
                    </WriteButton>
                  )}
                  {item.followUpState === 'done' && (
                    <WriteButton size="sm" variant="ghost" icon={RotateCcw} onClick={() => followUp.complete(item, false)}>
                      Reopen the follow-up
                    </WriteButton>
                  )}
                  <GlassButton size="sm" variant="ghost" icon={Pencil} onClick={() => onEdit(item)} data-testid="timeline-edit">
                    {item.can.change ? 'Change' : 'Follow-up'}
                  </GlassButton>
                  {item.can.delete && (
                    <WriteButton size="sm" variant="ghost" icon={Trash2} className="text-fg-muted" onClick={() => void del(item)} aria-label={`Remove: ${title}`}>
                      Remove
                    </WriteButton>
                  )}
                </div>
              </div>
            </GlassPanel>
          </li>
        )
      })}
    </ol>
  )
}
