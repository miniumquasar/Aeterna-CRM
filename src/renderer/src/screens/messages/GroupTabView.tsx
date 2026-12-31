/**
 * Group reminders, drawn: those sent and being sent, each with how far it has
 * come; New group reminder, or why none can be sent; and beside the list, or
 * under it on a narrow window, the one that is open. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useGroupTab(). Owned by the messages domain.
 */
import type { ReactNode } from 'react'
import { Plus, Send, Settings } from 'lucide-react'
import type { GroupMessage } from '@shared/contracts/group-messages'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassButton, GlassPanel, LoadProblem, Loading } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatRelative, plural } from '@renderer/lib/format'
import { GroupStateBadge, progressWords } from './groupKit'
import type { GroupTabState } from './useGroupTab'

export interface GroupTabViewProps extends GroupTabState {
  /** The one that is open, drawn. */
  reminder?: ReactNode
  /** New group reminder, while it is open. */
  dialog?: ReactNode
}

const WHAT = 'Choose a group of clients, such as everyone you do VAT returns for, and write one message. Each gets an email of their own, filled in from their record, and it is in their conversation.'

export function GroupTabView({ reminder, dialog, ...s }: GroupTabViewProps): JSX.Element {
  const newButton = (
    <div className="flex flex-col items-start gap-2">
      <WriteButton icon={Plus} size="sm" variant="primary" disabled={s.cantSend !== null} onClick={s.start} data-testid="group-new">
        New group reminder
      </WriteButton>
      {s.cantSend && (
        <div className="flex flex-col items-start gap-1" data-testid="group-cant-send">
          <p className="text-left text-[13px] text-warning">{s.cantSend}</p>
          <GlassButton size="sm" variant="ghost" icon={Settings} onClick={s.openEmailSettings}>
            Open Settings → Email
          </GlassButton>
        </div>
      )}
    </div>
  )

  const content = s.problem ? (
    <LoadProblem title="The group reminders couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
  ) : !s.messages ? (
    <Loading label="Loading the group reminders…" />
  ) : s.messages.length === 0 ? (
    <EmptyState icon={Send} title="No group reminders yet" body={WHAT} action={newButton} />
  ) : (
    <div className="grid grid-cols-1 items-start gap-[var(--gap-section)] xl:grid-cols-[23rem_minmax(0,1fr)]">
      <GlassPanel as="aside" padding="sm" aria-label="Group reminders" className="flex flex-col gap-3 xl:sticky xl:top-0 xl:max-h-[calc(100vh-13rem)]">
        {newButton}
        <div className="max-h-80 min-h-0 flex-1 overflow-y-auto xl:max-h-none">
          <GroupList messages={s.messages} openId={s.openId} open={s.open} />
        </div>
        <p className="text-xs text-fg-muted">One email goes every {plural(s.seconds, 'second')}. Settings → Email changes that.</p>
      </GlassPanel>
      <section className="min-w-0" aria-label="Group reminder">
        {reminder}
      </section>
    </div>
  )

  return (
    <>
      {content}
      {dialog}
    </>
  )
}

function GroupList({ messages, openId, open }: { messages: readonly GroupMessage[]; openId: number | null; open: (message: GroupMessage) => void }): JSX.Element {
  return (
    <ul className="flex flex-col gap-1" aria-label="Sent and being sent" data-testid="group-list">
      {messages.map((m) => (
        <li key={m.id}>
          <button
            type="button"
            aria-current={m.id === openId ? 'true' : undefined}
            onClick={() => open(m)}
            className={cx(
              'flex w-full flex-col gap-1 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus',
              m.id === openId ? 'bg-accent-soft' : 'hover:bg-fg/[0.05]'
            )}
            data-testid="group-row"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium text-fg">{m.name}</span>
              <span className="shrink-0 whitespace-nowrap text-xs text-fg-muted">{formatRelative(m.startedAt)}</span>
            </span>
            <span className="flex items-center justify-between gap-2 text-xs text-fg-muted">
              <span className="tabular">
                {progressWords(m)}
                {m.cameBack > 0 && `, ${m.cameBack} came back`}
              </span>
              <GroupStateBadge state={m.state} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
