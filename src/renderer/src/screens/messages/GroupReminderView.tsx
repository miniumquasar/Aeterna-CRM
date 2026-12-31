/**
 * One group reminder, drawn: what it is called and who started it, how far it
 * has come, why it is paused, Pause, Go on, Try again and Stop; the message as
 * it was written; and each client, with where theirs went and what became of
 * it. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything
 * it shows and does comes from useGroupReminder(). Owned by the messages
 * domain.
 */
import { ChevronDown, ChevronRight, Pause, Play, RotateCcw, Square } from 'lucide-react'
import type { GroupMessageClient, GroupMessageDetail } from '@shared/contracts/group-messages'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassCard, GlassPanel, GlassTable, LoadProblem, Loading, Reference, Segmented, type Column } from '@renderer/components/ui'
import { formatCount, formatDateTime, plural } from '@renderer/lib/format'
import { GroupItemBadge, GroupStateBadge, PAUSED_WORDS, groupSize, leftOutWords, progressWords, timeWords } from './groupKit'
import type { GroupReminderState, GroupShow } from './useGroupReminder'

export interface GroupReminderViewProps extends GroupReminderState {
  /** Seconds from one email to the next. */
  seconds: number
}

const SHOWS: ReadonlyArray<{ value: GroupShow; label: string }> = [
  { value: 'all', label: 'Everyone' },
  { value: 'wrong', label: 'Went wrong' },
  { value: 'leftOut', label: 'Left out' }
]

/** Why a client's email went wrong or was never sent, under what became of it. */
const underWords = (c: GroupMessageClient): string | null =>
  c.cameBack ?? (c.state === 'unsure' ? 'The app was closed while it was being sent, so it isn’t sent again. Ask them, or look in the mail account.' : (c.problem ?? (c.leftOutFor && leftOutWords(c.leftOutFor))))

/** Where the order of the list has what became of an email: what somebody should look at comes first. */
const ORDER: Record<GroupMessageClient['state'], number> = { failed: 1, unsure: 2, sending: 3, waiting: 4, sent: 5, left_out: 6 }

const COLUMNS: ReadonlyArray<Column<GroupMessageClient>> = [
  {
    id: 'client',
    header: 'Client',
    sortValue: (c) => c.client.name,
    cell: (c) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium text-fg">{c.client.name}</span>
        <Reference className="text-xs text-fg-muted">{c.client.code}</Reference>
      </span>
    )
  },
  { id: 'to', header: 'To', hideBelow: 'xl', sortValue: (c) => c.to, cell: (c) => <span className="block truncate text-fg-muted">{c.to ?? '—'}</span> },
  {
    id: 'became',
    header: 'What became of it',
    width: '45%',
    sortValue: (c) => (c.cameBack === undefined ? ORDER[c.state] : 0),
    cell: (c) => {
      const under = underWords(c)
      return (
        <span className="flex flex-col items-start gap-0.5">
          <GroupItemBadge state={c.state} cameBack={c.cameBack !== undefined} />
          {under && <span className="text-xs leading-5 text-fg-muted">{under}</span>}
        </span>
      )
    }
  }
]

export function GroupReminderView({ reminder, problem, seconds, ...s }: GroupReminderViewProps): JSX.Element {
  if (problem) return <LoadProblem title="The group reminder couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
  if (!reminder) return <Loading label="Opening the group reminder…" />
  const { state, counts } = reminder
  const open = state === 'sending' || state === 'paused'
  const againTitle = `To the address each client has now${state === 'paused' ? '. Those still waiting get theirs after them.' : ''}`
  return (
    <GlassCard
      title={reminder.name}
      subtitle={
        <>
          Started {formatDateTime(reminder.startedAt)}
          {reminder.startedBy && ` by ${reminder.startedBy}`}
          {reminder.finishedAt && `, ended ${formatDateTime(reminder.finishedAt)}`}
        </>
      }
      padding="md"
      actions={<GroupStateBadge state={state} />}
    >
      <div className="flex flex-col gap-4">
        <Progress reminder={reminder} seconds={seconds} />
        {reminder.pausedFor && (
          <p className="rounded-xl bg-warning-soft px-3 py-2 text-[13px] text-fg" role="status" data-testid="group-paused">
            {PAUSED_WORDS[reminder.pausedFor]}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="What to do with it" data-print="hide">
          {state === 'sending' && (
            <WriteButton size="sm" icon={Pause} disabled={s.busy} onClick={s.pause} data-testid="group-pause">
              Pause
            </WriteButton>
          )}
          {state === 'paused' && (
            <WriteButton size="sm" variant="primary" icon={Play} disabled={s.busy} onClick={s.resume} data-testid="group-resume">
              Go on
            </WriteButton>
          )}
          {counts.failed > 0 && (state === 'paused' || state === 'done') && (
            <WriteButton size="sm" icon={RotateCcw} disabled={s.busy} onClick={s.tryAgain} title={againTitle} data-testid="group-again">
              {counts.failed === 1 ? 'Try the one not sent again' : `Try the ${formatCount(counts.failed)} not sent again`}
            </WriteButton>
          )}
          {open && (
            <WriteButton size="sm" variant="ghost" icon={Square} disabled={s.busy} onClick={s.stop} data-testid="group-stop">
              Stop…
            </WriteButton>
          )}
          <GlassButton size="sm" variant="ghost" icon={s.textOpen ? ChevronDown : ChevronRight} onClick={s.toggleText} aria-expanded={s.textOpen}>
            What it says
          </GlassButton>
        </div>
        {s.textOpen && (
          <GlassPanel tone="sunken" padding="sm" aria-label="What it says">
            <p className="text-sm font-medium text-fg">{reminder.subject}</p>
            <p className="mt-2 max-h-[40vh] select-text overflow-y-auto whitespace-pre-wrap break-words text-sm leading-6 text-fg">{reminder.body}</p>
          </GlassPanel>
        )}
        {(s.shown.wrong > 0 || s.shown.leftOut > 0) && (
          <Segmented size="sm" label="Which clients" value={s.show} onChange={s.setShow} options={SHOWS.filter(({ value }) => s.shown[value] > 0).map(({ value, label }) => ({ value, label: `${label} · ${formatCount(s.shown[value])}` }))} />
        )}
        <GlassTable
          caption="The clients it is for"
          columns={COLUMNS}
          rows={s.clients}
          rowKey={(c) => c.client.id}
          onRowClick={s.openClient}
          rowLabel={(c) => `Open the conversation with ${c.client.name}`}
          initialSort={{ columnId: 'became', direction: 'asc' }}
          maxHeight="32rem"
          dense
        />
      </div>
    </GlassCard>
  )
}

/** How many have theirs, in words and as a bar, and how long the rest take. */
function Progress({ reminder, seconds }: { reminder: GroupMessageDetail; seconds: number }): JSX.Element {
  const { counts, state, cameBack } = reminder
  const size = groupSize(reminder)
  const parts = [
    counts.failed > 0 ? `${formatCount(counts.failed)} not sent` : null,
    counts.unsure > 0 ? `${formatCount(counts.unsure)} may have gone` : null,
    cameBack > 0 ? `${formatCount(cameBack)} came back` : null,
    counts.left_out > 0 ? `${plural(counts.left_out, 'client')} left out` : null
  ].filter(Boolean)
  const words = [progressWords(reminder), ...parts].join(', ')
  return (
    <div className="flex flex-col gap-1.5" data-testid="group-progress">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="tabular font-medium text-fg">{words}</span>
        {state === 'sending' && <span className="text-xs text-fg-muted">The rest take {timeWords(counts.waiting + counts.sending + 1, seconds)}</span>}
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-accent-soft" role="progressbar" aria-label="Sent" aria-valuemin={0} aria-valuemax={size} aria-valuenow={counts.sent}>
        <div className="h-full rounded-full bg-accent-text" style={{ width: `${size === 0 ? 0 : (counts.sent / size) * 100}%` }} />
      </div>
    </div>
  )
}
