/**
 * The review list, drawn: the channel switch with how many wait on each, and
 * Add a message; the messages, each with who it is from, its subject or first
 * line, its files and when; and beside them, or under them on a narrow
 * window, the one that is open. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from useReviewTab().
 * Owned by the messages domain.
 */
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, MailQuestion, Paperclip, Plus, RefreshCw } from 'lucide-react'
import { daysBetween, type CivilDate } from '@shared/domain/dates'
import { MESSAGE_CHANNELS, MESSAGE_CHANNEL_LABELS, type MessageChannel } from '@shared/domain/messages'
import type { HeldMessage } from '@shared/contracts/messages'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassButton, GlassPanel, LoadProblem, Loading, Segmented } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatRelative, plural } from '@renderer/lib/format'
import { ChannelIcon } from '@renderer/screens/comms/kit'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { deletedWords } from './messagesKit'
import type { MailNow } from './useCheckMail'
import type { ReviewTabState } from './useReviewTab'

export interface ReviewTabViewProps extends ReviewTabState {
  /** The message that is open, drawn. */
  message?: ReactNode
  /** Add a message, while it is open. */
  dialog?: ReactNode
}

const NOTHING = 'A message from someone the practice doesn’t know yet waits here, encrypted, until you make an enquiry of it, attach it to a client, block its sender or dismiss it.'
/** A row says when its message goes only once that is this near (days); the open message always says it. */
const SOON = 14

export function ReviewTabView({ message, dialog, ...s }: ReviewTabViewProps): JSX.Element {
  const addButton = (
    <WriteButton icon={Plus} size="sm" onClick={s.add} data-testid="message-add">
      Add a message
    </WriteButton>
  )
  const options = [
    { value: 'all', label: s.counts ? `Both · ${formatCount(s.counts.email + s.counts.whatsapp)}` : 'Both' },
    ...MESSAGE_CHANNELS.map((channel) => ({ value: channel, label: s.counts ? `${MESSAGE_CHANNEL_LABELS[channel]} · ${formatCount(s.counts[channel])}` : MESSAGE_CHANNEL_LABELS[channel] }))
  ]

  const list = s.problem ? (
    <LoadProblem title="The review list couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
  ) : s.nothingWaits && s.openId === null ? (
    <EmptyState
      icon={MailQuestion}
      title="Nothing to review"
      body={`${NOTHING} ${s.mail?.status?.mailboxes ? 'What comes from a client’s own address goes on their record by itself.' : 'Nothing reaches the practice’s records by itself.'}`}
      action={
        <div className="flex flex-col items-center gap-3">
          {addButton}
          {s.mail && <MailLine {...s.mail} />}
        </div>
      }
    />
  ) : (
    <div className="grid grid-cols-1 items-start gap-[var(--gap-section)] xl:grid-cols-[23rem_minmax(0,1fr)]">
      <GlassPanel as="aside" padding="sm" aria-label="Messages to review" className="flex flex-col gap-3 xl:sticky xl:top-0 xl:max-h-[calc(100vh-13rem)]">
        <Segmented size="sm" fullWidth label="Which messages" value={s.channel ?? 'all'} onChange={(v) => s.setChannel(v === 'all' ? null : (v as MessageChannel))} options={options} />
        <div className="max-h-80 min-h-0 flex-1 overflow-y-auto xl:max-h-none">
          {s.loading ? (
            <Loading size="sm" label="Loading the review list…" />
          ) : s.rows.length === 0 ? (
            <QuietEmpty icon={MailQuestion} title={s.channel ? `Nothing by ${MESSAGE_CHANNEL_LABELS[s.channel]}` : 'Nothing to review'} body={s.nothingWaits ? 'Nobody the practice doesn’t know has written.' : 'The other list has messages.'} />
          ) : (
            <MessageList rows={s.rows} openId={s.openId} open={s.open} today={s.today} />
          )}
        </div>
        {s.pagination && (
          <nav aria-label="Pages of messages" className="flex items-center justify-between gap-2 text-[13px] text-fg-muted">
            <GlassButton size="sm" variant="ghost" icon={ChevronLeft} disabled={s.pagination.page <= 1} onClick={s.previousPage}>
              Previous
            </GlassButton>
            <span className="tabular">
              Page {formatCount(s.pagination.page)} of {formatCount(s.pagination.pages)}
            </span>
            <GlassButton size="sm" variant="ghost" icon={ChevronRight} iconPosition="end" disabled={s.pagination.page >= s.pagination.pages} onClick={s.nextPage}>
              Next
            </GlassButton>
          </nav>
        )}
        <div className="flex">{addButton}</div>
        {s.mail && <MailLine {...s.mail} />}
      </GlassPanel>
      <section className="min-w-0" aria-label="Message">
        {s.openId === null ? <EmptyState icon={MailQuestion} title="Choose a message to read it" body="Then make an enquiry of it, attach it to a client or an enquiry, block its sender, or dismiss it." /> : message}
      </section>
    </div>
  )

  return (
    <>
      {list}
      {dialog}
    </>
  )
}

/** When the mailboxes were last checked, what stands in the way, and Check now. */
function MailLine({ status, checking, checkNow }: MailNow): JSX.Element | null {
  if (!status || status.mailboxes === 0) return null
  const problem = status.stopped ?? (status.problems.length > 0 ? `${status.problems.map((p) => p.mailbox).join(' and ')} couldn’t be read to the end. Settings → Mailboxes says why.` : null)
  return (
    <div className="flex w-full flex-col gap-1 text-xs text-fg-muted" data-testid="review-mail">
      <div className="flex items-center justify-between gap-2">
        <span role="status">{checking ? 'Checking the mailboxes…' : status.lastCheckedAt ? `Mail checked ${formatRelative(status.lastCheckedAt)}` : 'Mail not checked yet'}</span>
        <WriteButton size="sm" variant="ghost" icon={RefreshCw} loading={checking} disabled={status.stopped !== null} onClick={checkNow}>
          Check now
        </WriteButton>
      </div>
      {problem && <p className="text-warning">{problem}</p>}
    </div>
  )
}

function MessageList({ rows, openId, open, today }: { rows: readonly HeldMessage[]; openId: number | null; open: (row: HeldMessage) => void; today: CivilDate }): JSX.Element {
  return (
    <ul className="flex flex-col gap-1" aria-label="Messages" data-testid="review-list">
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            aria-current={row.id === openId ? 'true' : undefined}
            onClick={() => open(row)}
            className={cx(
              'flex w-full flex-col gap-1 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus',
              row.id === openId ? 'bg-accent-soft' : 'hover:bg-fg/[0.05]'
            )}
            data-testid="review-row"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium text-fg">
                {row.sent ? 'To ' : ''}
                {row.senderName ?? row.senderAddress}
              </span>
              <span className="shrink-0 whitespace-nowrap text-xs text-fg-muted">{formatRelative(row.sentAt)}</span>
            </span>
            {row.senderName && <span className="truncate text-xs text-fg-muted">{row.senderAddress}</span>}
            <span className="flex items-center gap-1.5 text-xs text-fg-muted">
              <ChannelIcon channel={row.channel} size={12} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{row.subject ?? row.preview}</span>
              {row.files > 0 && (
                <span className="flex shrink-0 items-center gap-0.5">
                  <Paperclip size={12} aria-hidden />
                  <span aria-hidden>{row.files}</span>
                  <span className="sr-only">{plural(row.files, 'file')}</span>
                </span>
              )}
            </span>
            {daysBetween(today, row.deleteOn) <= SOON && <span className="text-xs text-warning">{deletedWords(row.deleteOn, today)}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}
