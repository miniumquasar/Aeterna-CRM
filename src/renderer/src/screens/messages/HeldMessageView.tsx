/**
 * One held message, drawn: who it is from and when; why it waits, and what it
 * answers; whoever it is likely to be from; its text, as plain text; its
 * files; and the four things to do with it, always in the same order. One the
 * practice sent is only attached or dismissed: whom it went to is known, and
 * is nobody to block. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from useHeldMessage().
 * Owned by the messages domain.
 */
import { Ban, ExternalLink, Inbox, Link2, MailX, Paperclip } from 'lucide-react'
import { MESSAGE_CHANNEL_LABELS } from '@shared/domain/messages'
import type { HeldFileSummary } from '@shared/contracts/messages'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatBytes } from '@renderer/components/system/format'
import { EmptyState, GlassBadge, GlassButton, GlassCard, LoadProblem, Loading } from '@renderer/components/ui'
import { formatDateTime } from '@renderer/lib/format'
import { answersWords, deletedWords, fromWords, NotKept, offeredWords, WAITS_WORDS } from './messagesKit'
import type { HeldMessageState } from './useHeldMessage'

export function HeldMessageView({ message, problem, mayBe, today, openFile, block, dismiss, busy, ask }: HeldMessageState): JSX.Element {
  if (problem?.kind === 'gone') return <EmptyState icon={MailX} title="This message is no longer here" body="Somebody has dealt with it, or its days ran out. Choose another." />
  if (problem) return <LoadProblem title="The message couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
  if (!message) return <Loading label="Opening the message…" />
  const known = mayBe.length > 0
  return (
    <GlassCard
      title={message.subject ?? `A ${MESSAGE_CHANNEL_LABELS[message.channel]} message`}
      subtitle={
        <>
          {message.sent ? 'Sent to' : 'From'} <span className="font-medium text-fg">{fromWords(message)}</span>, {formatDateTime(message.sentAt)}
        </>
      }
      padding="md"
      actions={
        <GlassBadge tone="neutral" size="sm">
          {MESSAGE_CHANNEL_LABELS[message.channel]}
        </GlassBadge>
      }
      footer={<p className="text-xs text-fg-muted">{deletedWords(message.deleteOn, today)}. It is kept encrypted, and only managers and partners can read it.</p>}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="What to do with it">
          {!message.sent && (
            <WriteButton size="sm" variant={known ? 'secondary' : 'primary'} icon={Inbox} disabled={busy} onClick={() => ask('enquiry')} data-testid="message-enquiry">
              New enquiry…
            </WriteButton>
          )}
          <WriteButton size="sm" variant={known || message.sent ? 'primary' : 'secondary'} icon={Link2} disabled={busy} onClick={() => ask('attach')} data-testid="message-attach">
            Attach…
          </WriteButton>
          {!message.sent && (
            <WriteButton size="sm" variant="ghost" icon={Ban} disabled={busy} onClick={block} data-testid="message-block">
              Block the sender…
            </WriteButton>
          )}
          <WriteButton size="sm" variant="ghost" icon={MailX} disabled={busy} onClick={dismiss} data-testid="message-dismiss">
            Dismiss…
          </WriteButton>
        </div>
        {(message.waitsFor || message.answers) && (
          <p className="text-[13px] text-fg-muted" data-testid="message-waits">
            {[message.waitsFor && WAITS_WORDS[message.waitsFor], message.answers && answersWords(message.answers)].filter(Boolean).join(' ')}
          </p>
        )}
        {known && (
          <ul className="flex flex-col gap-0.5 rounded-xl bg-info-soft px-3 py-2 text-[13px] text-fg" aria-label="Who it may be from">
            {mayBe.map((c) => (
              <li key={`${c.kind}-${c.id}`}>
                {message.sent ? 'May be with' : c.remembered ? 'From' : 'May be from'} {c.name}
                {c.code ? ` (${c.code})` : c.kind === 'enquiry' ? ', an open enquiry' : ''}: {offeredWords(c)}.
              </li>
            ))}
          </ul>
        )}
        <p className="max-h-[60vh] select-text overflow-y-auto whitespace-pre-wrap break-words text-sm leading-6 text-fg" data-testid="message-body">
          {message.body}
        </p>
        {message.files.length > 0 && <Files files={message.files} openFile={openFile} />}
      </div>
    </GlassCard>
  )
}

function Files({ files, openFile }: { files: readonly HeldFileSummary[]; openFile: (file: HeldFileSummary) => void }): JSX.Element {
  return (
    <div>
      <p className="mb-1 flex items-center gap-1.5 text-sm font-medium text-fg">
        <Paperclip size={14} aria-hidden /> {files.length === 1 ? 'The file with it' : `The ${files.length} files with it`}
      </p>
      <ul className="hairline flex flex-col divide-y">
        {files.map((file) => (
          <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-fg">{file.fileName}</span>
              <span className="text-xs text-fg-muted">{formatBytes(file.sizeBytes)}</span>
            </span>
            {file.can === 'refused' ? (
              <NotKept />
            ) : file.can === 'opens' ? (
              <GlassButton size="sm" variant="ghost" icon={ExternalLink} aria-label={`Open a copy of ${file.fileName}`} onClick={() => openFile(file)}>
                Open a copy
              </GlassButton>
            ) : (
              <span className="text-xs text-fg-muted">Not opened from here</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
