/**
 * One conversation, drawn, newest first: the emails and WhatsApp messages
 * sent, and the calls, meetings, notes and messages received that were
 * logged. Each item shows what it was, when, who with, what happened to it
 * and where its follow-up stands, and the files that came or went with it,
 * each to be opened; a follow-up can be marked done (with Undo), an email a
 * client sent answered, a logged item changed, and any item removed. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from the timeline's props and useTimeline(). Owned by the comms
 * domain.
 */
import { Check, Mail, Paperclip, Pencil, Reply, RotateCcw, Trash2 } from 'lucide-react'
import type { CommunicationFile } from '@shared/contracts/comms'
import { NO_REASON_GIVEN } from '@shared/domain/comms'
import { formatBytes } from '@renderer/components/system/format'
import { GlassButton, GlassPanel, Reference } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { cx } from '@renderer/lib/cx'
import { ChannelIcon, FollowUpBadge, StatusBadge, happenedWords, itemTitle, kindWords } from './kit'
import type { TimelineProps, TimelineState } from './useTimeline'

export type TimelineViewProps = TimelineProps & TimelineState

export function TimelineView({ items, showClient = false, onOpenClient, onEdit, onReply, compact = false, label = 'Conversation', isExpanded, toggleExpanded, followUpPending, completeFollowUp, remove, openFile }: TimelineViewProps): JSX.Element {
  return (
    <ol className={cx('flex flex-col', compact ? 'gap-1.5' : 'gap-2.5')} aria-label={label} data-testid="timeline">
      {items.map((item) => {
        const open = isExpanded(item)
        const long = item.body.length > 320 || item.body.split('\n').length > 5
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
                {item.cameBack && (
                  <p className="mt-1 text-xs text-danger" role="status">
                    It didn’t reach {item.cameBack.address ?? 'them'}. {item.cameBack.reason ? `The mail server said: ${item.cameBack.reason}` : NO_REASON_GIVEN}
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
                  <GlassButton size="sm" variant="ghost" className="-ml-2 mt-0.5" onClick={() => toggleExpanded(item)} aria-expanded={open}>
                    {open ? 'Show less' : 'Show the whole message'}
                  </GlassButton>
                )}
                {!compact && item.files && <Files files={item.files} openFile={openFile} />}
                <div className="mt-1.5 flex flex-wrap items-center gap-1" data-print="hide">
                  {onReply && item.channel === 'email' && item.direction === 'incoming' && (
                    <WriteButton size="sm" icon={Reply} onClick={() => onReply(item)} data-testid="timeline-reply">
                      Reply
                    </WriteButton>
                  )}
                  {(item.followUpState === 'due' || item.followUpState === 'overdue') && (
                    <WriteButton size="sm" icon={Check} loading={followUpPending} onClick={() => completeFollowUp(item, true)} data-testid="follow-up-done">
                      Follow-up done
                    </WriteButton>
                  )}
                  {item.followUpState === 'done' && (
                    <WriteButton size="sm" variant="ghost" icon={RotateCcw} onClick={() => completeFollowUp(item, false)}>
                      Reopen the follow-up
                    </WriteButton>
                  )}
                  <GlassButton size="sm" variant="ghost" icon={Pencil} onClick={() => onEdit(item)} data-testid="timeline-edit">
                    {item.can.change ? 'Change' : 'Follow-up'}
                  </GlassButton>
                  {item.can.delete && (
                    <WriteButton size="sm" variant="ghost" icon={Trash2} className="text-fg-muted" onClick={() => remove(item)} aria-label={`Remove: ${title}`}>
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

/** The files that came or went with a message, and the email itself where it is kept. One the client has no such file of is only named. */
function Files({ files, openFile }: { files: readonly CommunicationFile[]; openFile: TimelineState['openFile'] }): JSX.Element {
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Files with it">
      {files.map((file, i) => {
        const Icon = file.part === 'email' ? Mail : Paperclip
        const name = file.part === 'email' ? 'The email itself' : file.name
        return (
          <li key={i} className="min-w-0 max-w-full">
            {openFile && file.fileId !== null ? (
              <GlassButton size="sm" variant="ghost" icon={Icon} title={`${file.name} (${formatBytes(file.sizeBytes)})`} aria-label={`Open ${file.name}`} onClick={() => openFile(file)}>
                <span className="block max-w-[18rem] truncate">{name}</span>
              </GlassButton>
            ) : (
              <span className="flex items-center gap-1.5 px-2 py-1 text-xs text-fg-muted">
                <Icon size={13} aria-hidden className="shrink-0" />
                <span className="truncate">{name}</span>
                {file.fileId === null && <span className="shrink-0">· not among the client’s files</span>}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
