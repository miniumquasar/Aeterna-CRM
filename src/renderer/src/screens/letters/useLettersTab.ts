/**
 * Every proposal and letter this person may see: state and actions for
 * LettersTabView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the intake domain.
 *
 * The channel: `letters.list`, the open ones, or all of them, read again when
 * a letter changes on this PC. The switch above the list narrows it here: all
 * that are open, those still to be sent, those sent and not answered, and
 * proposals that have passed their day.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { LetterRow } from '@shared/contracts/letters'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

export const LETTER_VIEWS = ['open', 'toSend', 'waiting', 'past', 'closed'] as const
export type LettersTabView = (typeof LETTER_VIEWS)[number]

const OPEN = new Set<LetterRow['state']>(['draft', 'ready', 'sent'])
const IN_VIEW: Record<LettersTabView, (row: LetterRow) => boolean> = {
  open: (r) => OPEN.has(r.state),
  toSend: (r) => r.state === 'draft' || r.state === 'ready',
  waiting: (r) => r.state === 'sent',
  past: (r) => r.past,
  closed: (r) => !OPEN.has(r.state)
}

export interface LettersTabState {
  /** Undefined while they are being read. */
  rows: LetterRow[] | undefined
  /** How many there are at all. */
  total: number
  view: LettersTabView
  setView: (view: LettersTabView) => void
  counts: Record<LettersTabView, number>
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  open: (row: LetterRow) => void
}

export function useLettersTab(): LettersTabState {
  const [view, setView] = useState<LettersTabView>('open')
  const found = useApiQuery('letters.list', { state: 'all' })
  const queryClient = useQueryClient()
  useApiEvent('letters.changed', () => void queryClient.invalidateQueries({ queryKey: ['letters.list'] }))
  const all = found.data ?? []
  return {
    rows: found.data && all.filter(IN_VIEW[view]),
    total: all.length,
    view,
    setView,
    counts: Object.fromEntries(LETTER_VIEWS.map((v) => [v, all.filter(IN_VIEW[v]).length])) as Record<LettersTabView, number>,
    problem: found.isError && !found.data ? { error: found.error, retry: () => void found.refetch(), retrying: found.isFetching } : null,
    open: ({ party }) => (party.kind === 'client' ? navigate('clientFile', { clientId: party.id, tab: 'letters' }) : navigate('enquiry', { enquiryId: party.id }))
  }
}
