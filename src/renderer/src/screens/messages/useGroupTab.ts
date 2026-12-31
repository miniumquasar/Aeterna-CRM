/**
 * Group reminders: state and actions for GroupTabView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the messages domain.
 *
 * The channel: `groupMessages.list`, the group reminders sent and being sent,
 * the newest first, with the pace and what keeps emails from being sent; read
 * again whenever one goes on by an email or is changed on this PC.
 *
 * Which one is open lives in a store here, so coming back from a client finds
 * it open; until one is chosen the newest is.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import type { GroupMessage } from '@shared/contracts/group-messages'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

interface GroupListState {
  openId: number | null
  set(openId: number | null): void
}

/** The one left open, kept while the app is open (tests put it back with `set(null)`). */
export const useGroupList = create<GroupListState>((set) => ({ openId: null, set: (openId) => set({ openId }) }))

export interface GroupTabState {
  /** Undefined while they are being read. */
  messages: GroupMessage[] | undefined
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** Seconds from one email to the next. */
  seconds: number
  /** Why no email can be sent from the app at present, in words. */
  cantSend: string | null
  openId: number | null
  open: (message: GroupMessage) => void
  starting: boolean
  start: () => void
  closeStarting: () => void
  /** One was started: opens it. */
  started: (id: number) => void
  openEmailSettings: () => void
}

export function useGroupTab(): GroupTabState {
  const { openId, set } = useGroupList()
  const [starting, setStarting] = useState(false)
  const found = useApiQuery('groupMessages.list', undefined)
  const queryClient = useQueryClient()
  useApiEvent('groupMessages.changed', () => void queryClient.invalidateQueries({ queryKey: ['groupMessages.list'] }))
  const messages = found.data?.messages

  return {
    messages,
    problem: found.isError && !found.data ? { error: found.error, retry: () => void found.refetch(), retrying: found.isFetching } : null,
    seconds: found.data?.seconds ?? 0,
    cantSend: found.data?.problem ?? null,
    openId: messages?.some((m) => m.id === openId) ? openId : (messages?.[0]?.id ?? null),
    open: (message) => set(message.id),
    starting,
    start: () => setStarting(true),
    closeStarting: () => setStarting(false),
    started: (id) => {
      setStarting(false)
      set(id)
    },
    openEmailSettings: () => navigate('settings', { section: 'email' })
  }
}
