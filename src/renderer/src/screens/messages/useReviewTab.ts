/**
 * The review list: state and actions for ReviewTabView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the messages domain.
 *
 * The channel: `messages.held`, one page of fifty of the messages that wait,
 * the newest first, of one channel or both, with how many wait on each. The
 * page shown stays while the next is read, and is read again when a message
 * comes or is dealt with, on any screen of this PC.
 *
 * Which message is open, the filter and the page live in a store here, so
 * coming back from a client finds the list as it was. Once a message has been
 * dealt with the one after it is opened, or the one before when it was last,
 * so the list can be worked through without choosing each.
 *
 *   const t = useReviewTab()
 *   <ReviewTabView {...t} message={…the open one…} dialog={…Add a message while open…} />
 */
import { useEffect, useState } from 'react'
import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import type { HeldMessage, HeldMessagesQuery } from '@shared/contracts/messages'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { senderKey, type MessageChannel } from '@shared/domain/messages'
import { readsMailboxes } from '@shared/files-and-messages'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { currentSwitches } from '@renderer/lib/switches'
import { useCheckMail, type MailNow } from './useCheckMail'

/** Where the review list was left. */
interface ReviewListState {
  /** Null: both channels. */
  channel: MessageChannel | null
  page: number
  /** The message that is open. */
  openId: number | null
  set(patch: Partial<Omit<ReviewListState, 'set' | 'reset'>>): void
  reset(): void
}

const START = { channel: null, page: 1, openId: null }

/** The list as it was left, kept while the app is open (tests put it back with `reset()`). */
export const useReviewList = create<ReviewListState>((set) => ({ ...START, set: (patch) => set(patch), reset: () => set({ ...START }) }))

/** What went when a message was dealt with: that one, or every one of its sender's. */
export type DealtWith = 'message' | 'sender'

export interface ReviewTabState {
  channel: MessageChannel | null
  setChannel: (channel: MessageChannel | null) => void
  /** How many wait, once the list has come. */
  counts: Record<MessageChannel, number> | undefined
  rows: HeldMessage[]
  total: number
  loading: boolean
  /** Nothing waits on either channel. */
  nothingWaits: boolean
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  pagination: { page: number; pages: number } | null
  previousPage: () => void
  nextPage: () => void
  today: CivilDate
  openId: number | null
  open: (row: HeldMessage) => void
  /** The open message has been dealt with: opens the next. (Somebody who has opened another by then stays with that one.) */
  dealtWith: (id: number, what: DealtWith) => void

  adding: boolean
  add: () => void
  closeAdding: () => void
  /** A message was added by hand: opens it, on the list of both channels. */
  added: (id: number) => void
  /** Where the mail stands, while mailboxes are read. */
  mail: MailNow | null
}

/** The message to open once one is gone: the first after it that isn't gone too, or the nearest before it. */
export function nextToOpen(rows: readonly HeldMessage[], id: number, what: DealtWith): number | null {
  const at = rows.findIndex((row) => row.id === id)
  if (at < 0) return null
  const sender = senderKey(rows[at].channel, rows[at].senderAddress)
  const stays = (row: HeldMessage): boolean => row.id !== id && (what === 'message' || senderKey(row.channel, row.senderAddress) !== sender)
  return (rows.slice(at + 1).find(stays) ?? rows.slice(0, at).reverse().find(stays))?.id ?? null
}

/** The first page of both channels, as asked for here and for the number on the tab, so that they are one read. */
export const FIRST_PAGE: HeldMessagesQuery = { channel: null, page: 1 }

export function useReviewTab(): ReviewTabState {
  const { channel, page, openId, set } = useReviewList()
  const reads = readsMailboxes(currentSwitches())
  const mail = useCheckMail(reads)
  const [adding, setAdding] = useState(false)
  const found = useApiQuery('messages.held', channel === null && page === 1 ? FIRST_PAGE : { channel, page }, { placeholderData: keepPreviousData })
  const queryClient = useQueryClient()
  useApiEvent('messages.changed', () => void queryClient.invalidateQueries({ queryKey: ['messages.held'] }))

  const data = found.data
  const rows = data?.rows ?? []
  // The main process answers the last page when asked for one past it: the page kept is then the page answered.
  const answeredPage = found.isPlaceholderData ? undefined : data?.page
  useEffect(() => {
    if (answeredPage !== undefined && answeredPage !== page) set({ page: answeredPage })
  }, [answeredPage, page, set])

  return {
    channel,
    setChannel: (next) => set({ channel: next, page: 1, openId: null }),
    counts: data?.counts,
    rows,
    total: data?.total ?? 0,
    loading: found.isLoading,
    nothingWaits: data !== undefined && data.counts.email + data.counts.whatsapp === 0,
    problem: found.isError && !data ? { error: found.error, retry: () => void found.refetch(), retrying: found.isFetching } : null,
    pagination: data && data.pages > 1 ? { page: data.page, pages: data.pages } : null,
    previousPage: () => set({ page: Math.max(1, page - 1), openId: null }),
    nextPage: () => set({ page: Math.min(data?.pages ?? 1, page + 1), openId: null }),
    today: todayInLondon(new Date()),
    openId,
    open: (row) => set({ openId: row.id }),
    dealtWith: (id, what) => set({ openId: nextToOpen(rows, id, what) }),
    adding,
    add: () => setAdding(true),
    closeAdding: () => setAdding(false),
    added: (id) => set({ channel: null, page: 1, openId: id }),
    mail: reads ? mail : null
  }
}
