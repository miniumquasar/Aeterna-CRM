/**
 * An enquiry's timeline, drawn: Add a note, Log a call and Log a meeting while
 * it is open; then each entry, the newest first, as a client's conversation
 * draws its own, with Change and Remove where this person may; and the
 * enquiry's own steps as quiet lines between them. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useEnquiryTimeline(). Owned by the intake domain.
 */
import type { ReactNode } from 'react'
import { MessagesSquare, Pencil, Phone, StickyNote, Trash2, Users } from 'lucide-react'
import type { EnquiryEntry } from '@shared/contracts/intake'
import { COMM_CHANNEL_LABELS, type CommChannel } from '@shared/domain/comms'
import { ENQUIRY_STATUS_LABELS } from '@shared/domain/intake'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassCard, GlassPanel, Loading, LoadProblem } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatDateTime } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { ChannelIcon, happenedWords } from '@renderer/screens/comms/kit'
import type { EnquiryTimelineState } from './useEnquiryTimeline'

export interface EnquiryTimelineViewProps extends EnquiryTimelineState {
  /** The dialog to log or change an entry, while it is open. */
  dialog?: ReactNode
}

type Said = EnquiryEntry & { kind: CommChannel }
const isSaid = (entry: EnquiryEntry): entry is Said => entry.kind !== 'step'

/** What an entry is: 'Call from them', 'Email to them', 'Meeting', 'Note'. */
const kindWords = (entry: Said): string => (entry.direction ? `${COMM_CHANNEL_LABELS[entry.kind]} ${entry.direction === 'incoming' ? 'from' : 'to'} them` : COMM_CHANNEL_LABELS[entry.kind])

/** A step, in words: 'Marked as lost', 'Moved to Contacted', 'Became a client'. */
function stepWords(entry: EnquiryEntry): string {
  if (entry.movedTo === 'won') return 'Became a client'
  if (entry.movedTo === 'lost') return 'Marked as lost'
  return `Moved to ${entry.movedTo ? ENQUIRY_STATUS_LABELS[entry.movedTo] : 'another step'}`
}

export function EnquiryTimelineView({ entries, problem, canAdd, log, dialog, ...s }: EnquiryTimelineViewProps): JSX.Element {
  return (
    <GlassCard
      title="Timeline"
      subtitle="Everything there has been with them, newest first"
      padding="sm"
      actions={
        canAdd && (
          <>
            <WriteButton size="sm" icon={StickyNote} onClick={() => log('note')} data-testid="enquiry-note">
              Add a note
            </WriteButton>
            <WriteButton size="sm" icon={Phone} onClick={() => log('call')} data-testid="enquiry-call">
              Log a call
            </WriteButton>
            <WriteButton size="sm" icon={Users} onClick={() => log('meeting')} data-testid="enquiry-meeting">
              Log a meeting
            </WriteButton>
          </>
        )
      }
    >
      {problem ? (
        <LoadProblem size="sm" title="The timeline couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
      ) : entries === null ? (
        <Loading size="sm" label="Loading the timeline…" />
      ) : entries.length === 0 ? (
        <QuietEmpty icon={MessagesSquare} title="Nothing yet" body={canAdd ? 'Log the first call, or note what they asked for. It goes with them when they become a client.' : 'Nothing was logged.'} />
      ) : (
        <ol className="flex flex-col gap-2.5" aria-label="Timeline" data-testid="enquiry-timeline">
          {entries.map((entry) => (isSaid(entry) ? <SaidItem key={entry.id} entry={entry} {...s} /> : <StepItem key={entry.id} entry={entry} />))}
        </ol>
      )}
      {dialog}
    </GlassCard>
  )
}

function StepItem({ entry }: { entry: EnquiryEntry }): JSX.Element {
  return (
    <li className="px-3 text-xs text-fg-muted">
      {stepWords(entry)} · {formatDateTime(entry.happenedAt)}
      {entry.author ? ` · ${entry.author.name}` : ''}
    </li>
  )
}

function SaidItem({ entry, change, remove, isWhole, toggleWhole }: { entry: Said } & Pick<EnquiryTimelineState, 'change' | 'remove' | 'isWhole' | 'toggleWhole'>): JSX.Element {
  const title = entry.subject?.trim() || kindWords(entry)
  const whole = isWhole(entry)
  const long = entry.body.length > 320 || entry.body.split('\n').length > 5
  return (
    <li>
      <GlassPanel as="article" padding="sm" className="flex gap-3" aria-label={title}>
        <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl', entry.direction === 'incoming' ? 'bg-accent-soft text-accent-text' : 'bg-info-soft text-info')} aria-hidden>
          <ChannelIcon channel={entry.kind} size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fg">{title}</p>
          <p className="mt-0.5 text-xs text-fg-muted">
            {entry.subject ? `${kindWords(entry)} · ` : ''}
            {happenedWords({ ...entry, withWhom: null })}
            {entry.author ? ` · ${entry.author.name}` : ''}
          </p>
          <p className={cx('mt-1.5 whitespace-pre-line text-[13px] leading-5 text-fg', !whole && long && 'line-clamp-3')}>{entry.body}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1" data-print="hide">
            {long && (
              <GlassButton size="sm" variant="ghost" className="-ml-2" onClick={() => toggleWhole(entry)} aria-expanded={whole}>
                {whole ? 'Show less' : 'Show the whole of it'}
              </GlassButton>
            )}
            {entry.mayChange && (
              <>
                <WriteButton size="sm" variant="ghost" icon={Pencil} className={cx(!long && '-ml-2')} onClick={() => change(entry)} aria-label={`Change: ${title}`}>
                  Change
                </WriteButton>
                <WriteButton size="sm" variant="ghost" icon={Trash2} className="text-fg-muted" onClick={() => remove(entry)} aria-label={`Remove: ${title}`}>
                  Remove
                </WriteButton>
              </>
            )}
          </div>
        </div>
      </GlassPanel>
    </li>
  )
}
