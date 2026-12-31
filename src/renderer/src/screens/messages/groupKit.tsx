/**
 * Small pieces the group reminders' screens share: the words and the pill for
 * where one stands and for what became of a client's email, why a client gets
 * none, why one is paused, and how long the rest takes. Visual only
 * (03_UI_Spec §7.1). Owned by the messages domain.
 */
import type { GroupMessage } from '@shared/contracts/group-messages'
import { FAILURES_IN_A_ROW, GROUP_NOT_READY, type GroupItemState, type GroupState, type LeftOutFor, type PausedFor } from '@shared/domain/group-messages'
import { GlassBadge, type BadgeTone } from '@renderer/components/ui'
import { formatCount, plural } from '@renderer/lib/format'

const STATES: Record<GroupState, { words: string; tone: BadgeTone }> = {
  sending: { words: 'Being sent', tone: 'info' },
  paused: { words: 'Paused', tone: 'warning' },
  done: { words: 'Sent', tone: 'success' },
  stopped: { words: 'Stopped', tone: 'neutral' }
}

export function GroupStateBadge({ state }: { state: GroupState }): JSX.Element {
  return (
    <GlassBadge tone={STATES[state].tone} dot size="sm">
      {STATES[state].words}
    </GlassBadge>
  )
}

/** Why one is paused, and what to do about it. */
export const PAUSED_WORDS: Record<PausedFor, string> = {
  person: 'Paused by hand. The rest wait until somebody goes on with it.',
  closed: 'AETERNA CRM was closed, or nobody was signed in, before everyone had theirs. Go on with it if it is still right to send, or stop it.',
  failing: `The last ${FAILURES_IN_A_ROW} emails couldn’t be sent, so the rest wait. See why below, then go on with it or stop it.`,
  not_ready: GROUP_NOT_READY,
  sender: 'Whoever started it can no longer send emails for the practice. Go on with it for the rest to come from you.'
}

const ITEMS: Record<GroupItemState, { words: string; tone: BadgeTone }> = {
  waiting: { words: 'Waiting', tone: 'neutral' },
  sending: { words: 'Being sent', tone: 'info' },
  sent: { words: 'Sent', tone: 'success' },
  failed: { words: 'Not sent', tone: 'danger' },
  unsure: { words: 'May have gone', tone: 'warning' },
  left_out: { words: 'Left out', tone: 'neutral' }
}

/** What became of one client's email. One that came back was sent, and didn't arrive. */
export function GroupItemBadge({ state, cameBack }: { state: GroupItemState; cameBack: boolean }): JSX.Element {
  const { words, tone } = cameBack ? { words: 'Came back', tone: 'danger' as const } : ITEMS[state]
  return (
    <GlassBadge tone={tone} dot size="sm">
      {words}
    </GlassBadge>
  )
}

/** Why a client gets none. `blanks`: what their record can't fill in. */
export function leftOutWords(why: LeftOutFor, blanks: readonly string[] = []): string {
  switch (why) {
    case 'by_hand':
      return 'Left out by hand'
    case 'takes_none':
      return 'Takes no group reminders'
    case 'no_address':
      return 'No email address on their record'
    case 'not_filled':
      return blanks.length > 0 ? `Their record can’t fill in ${blanks.join(', ')}` : 'Their record can’t fill in every blank'
    case 'not_current':
      return 'No longer a client'
    case 'stopped':
      return 'It was stopped before their turn'
  }
}

/** How many it is for, once those left out are taken away. */
export const groupSize = ({ counts }: Pick<GroupMessage, 'counts'>): number => counts.waiting + counts.sending + counts.sent + counts.failed + counts.unsure

/** How far one has come: '12 of 38 sent'. */
export const progressWords = (message: Pick<GroupMessage, 'counts'>): string => `${formatCount(message.counts.sent)} of ${formatCount(groupSize(message))} sent`

/** How long so many emails take, roughly: 'about 13 minutes'. The first goes at once. */
export function timeWords(emails: number, seconds: number): string {
  const minutes = Math.round((Math.max(0, emails - 1) * seconds) / 60)
  if (minutes < 1) return 'less than a minute'
  if (minutes < 90) return `about ${plural(minutes, 'minute')}`
  const hours = Math.round(minutes / 30) / 2
  return `about ${hours} hours`
}
