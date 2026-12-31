/**
 * One held message: state and actions for HeldMessageView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the messages
 * domain.
 *
 * The channels:
 *  - `messages.get`: the message whole, read again when any message changes;
 *  - `messages.candidates`: the clients and open enquiries it may be from.
 *    When one is more than a namesake, attaching is what is offered first;
 *  - `messages.openFile`: a read-only copy of a file, in its own program;
 *  - `messages.block` and `.dismiss`, through useReviewActions().
 *
 *   const m = useHeldMessage(id, dealtWith)
 *   <HeldMessageView {...m} dialog={…New enquiry or Attach while open…} />
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { HeldFileSummary, HeldMessageDetail, MessageCandidate } from '@shared/contracts/messages'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { toast } from '@renderer/stores/toast'
import { likely } from './messagesKit'
import { useReviewActions } from './useReviewActions'
import type { DealtWith } from './useReviewTab'

export interface HeldMessageState {
  /** Null while it is being read. */
  message: HeldMessageDetail | null
  /** `gone`: somebody dealt with it on another PC, or its days ran out. */
  problem: { kind: 'gone' } | { kind: 'other'; error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** Whoever it is likely to be from. */
  mayBe: MessageCandidate[]
  today: CivilDate
  openFile: (file: HeldFileSummary) => void
  block: () => void
  dismiss: () => void
  busy: boolean
  /** The dialog that is open. */
  asked: 'enquiry' | 'attach' | null
  ask: (dialog: 'enquiry' | 'attach') => void
  closeDialog: () => void
}

export function useHeldMessage(id: number, dealtWith: (what: DealtWith) => void): HeldMessageState {
  const read = useApiQuery('messages.get', { id })
  const candidates = useApiQuery('messages.candidates', { id }, { retry: false })
  const queryClient = useQueryClient()
  useApiEvent('messages.changed', () => {
    for (const channel of ['messages.get', 'messages.candidates']) void queryClient.invalidateQueries({ queryKey: [channel] })
  })
  const open = useApiMutation('messages.openFile')
  const [asked, setAsked] = useState<HeldMessageState['asked']>(null)
  const message = read.isError ? null : (read.data ?? null)
  const actions = useReviewActions(message, dealtWith)

  return {
    message,
    problem: !read.isError ? null : read.error.code === 'not_found' ? { kind: 'gone' } : { kind: 'other', error: read.error, retry: () => void read.refetch(), retrying: read.isFetching },
    mayBe: candidates.data?.filter(likely) ?? [],
    today: todayInLondon(new Date()),
    openFile: (file) => open.mutate({ id: file.id }, { onError: (err) => toast.error(`${file.fileName} couldn’t be opened`, { description: err.message }) }),
    ...actions,
    asked,
    ask: setAsked,
    closeDialog: () => setAsked(null)
  }
}
