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
import type { EnquiryMatch } from '@shared/contracts/intake'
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
  /** `gone`: somebody dealt with it on another PC, or its days ran out. Never said while this PC is dealing with it. */
  problem: { kind: 'gone' } | { kind: 'other'; error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** Whoever it may be from, namesakes and all; and, of them, whoever it is likely to be from. */
  candidates: MessageCandidate[]
  mayBe: MessageCandidate[]
  today: CivilDate
  openFile: (file: HeldFileSummary) => void
  block: () => void
  dismiss: () => void
  busy: boolean
  /** The dialog that is open, and the message it was opened for. */
  asked: 'enquiry' | 'attach' | null
  about: HeldMessageDetail | null
  ask: (dialog: 'enquiry' | 'attach') => void
  /** Attaching, with somebody chosen already: a new enquiry turned out to be one of them. */
  attachTo: (match: EnquiryMatch) => void
  chosen: EnquiryMatch | null
  /** The message was attached, or made into an enquiry. */
  done: () => void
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
  const [chosen, setChosen] = useState<EnquiryMatch | null>(null)
  // That a message was dealt with is heard before the answer to the call that did it comes, and the message is then no
  // longer there to be read. So a dialog holds the message it was opened for, or it would go before it could say how it went.
  const [about, setAbout] = useState<HeldMessageDetail | null>(null)
  const message = read.data ?? null
  const actions = useReviewActions(message, dealtWith)
  const dealing = actions.busy || asked !== null

  return {
    message,
    problem: !read.isError || (dealing && message) ? null : read.error.code === 'not_found' ? { kind: 'gone' } : { kind: 'other', error: read.error, retry: () => void read.refetch(), retrying: read.isFetching },
    candidates: candidates.data ?? [],
    mayBe: candidates.data?.filter(likely) ?? [],
    today: todayInLondon(new Date()),
    openFile: (file) => open.mutate({ id: file.id }, { onError: (err) => toast.error(`${file.fileName} couldn’t be opened`, { description: err.message }) }),
    ...actions,
    asked,
    about,
    ask: (dialog) => {
      setChosen(null)
      setAbout(message)
      setAsked(dialog)
    },
    attachTo: (match) => {
      setChosen(match)
      setAsked('attach')
    },
    chosen,
    done: () => {
      setAsked(null)
      dealtWith('message')
    },
    closeDialog: () => setAsked(null)
  }
}
