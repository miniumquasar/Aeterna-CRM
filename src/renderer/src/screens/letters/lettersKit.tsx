/**
 * Small pieces the screens of proposals and letters share: the pill for how
 * far one has got, the line under it, and what a change makes stale. Visual
 * only (03_UI_Spec §7.1). Owned by the intake domain.
 */
import type { LetterRow } from '@shared/contracts/letters'
import { LETTER_KIND_LABELS, letterStateLabel, type LetterKind, type LetterState } from '@shared/domain/letters'
import type { Channel } from '@shared/ipc/contract'
import { GlassBadge, type BadgeTone } from '@renderer/components/ui'
import { formatDate, formatMoney } from '@renderer/lib/format'

/** What a change to a letter makes stale: the lists, the letter, and what it can be written from next. */
export const LETTER_QUERIES: readonly Channel[] = ['letters.list', 'letters.get', 'letters.start']

const TONES: Record<LetterState, BadgeTone> = { draft: 'neutral', ready: 'info', sent: 'warning', accepted: 'success', declined: 'danger', withdrawn: 'neutral' }

/** How far a letter has got. A proposal nobody has answered by its day says so instead. */
export function LetterStateBadge({ letter }: { letter: Pick<LetterRow, 'kind' | 'state' | 'past'> }): JSX.Element {
  return (
    <GlassBadge tone={letter.past ? 'danger' : TONES[letter.state]} dot size="sm">
      {letter.past ? 'Past its day' : letterStateLabel(letter.kind, letter.state)}
    </GlassBadge>
  )
}

/** The line under a letter: when it went and what came of it, or that it is being written. */
export function letterWords(letter: Pick<LetterRow, 'kind' | 'state' | 'validUntil' | 'sentOn' | 'closedOn' | 'yearlyPence' | 'updatedAt'>): string {
  const { kind, state, sentOn, closedOn, validUntil } = letter
  const words: string[] = []
  if (state === 'draft') words.push(`Last changed ${formatDate(letter.updatedAt.slice(0, 10))}`)
  if (sentOn) words.push(`Sent ${formatDate(sentOn)}`)
  if (closedOn) words.push(`${sentOn ? letterStateLabel(kind, state).toLowerCase() : letterStateLabel(kind, state)} ${formatDate(closedOn)}`)
  else if (validUntil && state !== 'draft') words.push(`${sentOn ? 'open' : 'Open'} until ${formatDate(validUntil)}`)
  if (letter.yearlyPence !== null && letter.yearlyPence > 0) words.push(`${formatMoney(letter.yearlyPence)} in a year`)
  return words.join(', ')
}

/** 'a proposal', 'an engagement letter', as it reads in a sentence. */
export const aLetter = (kind: LetterKind): string => `${kind === 'engagement' ? 'an' : 'a'} ${LETTER_KIND_LABELS[kind].toLowerCase()}`
