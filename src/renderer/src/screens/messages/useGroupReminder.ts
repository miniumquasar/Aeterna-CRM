/**
 * One group reminder: state and actions for GroupReminderView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * messages domain.
 *
 * The channels: `groupMessages.get`, read again whenever one goes on; and
 * `groupMessages.pause`, `.resume`, `.tryAgain` and `.stop`, the last after
 * asking, since whoever hasn't had theirs then gets none.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { GroupMessageClient, GroupMessageDetail } from '@shared/contracts/group-messages'
import type { Channel } from '@shared/ipc/contract'
import { useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'

export const GROUP_QUERIES: readonly Channel[] = ['groupMessages.list', 'groupMessages.get']

/** Which of its clients are shown: all, those whose email went wrong, or those who get none. */
export type GroupShow = 'all' | 'wrong' | 'leftOut'

/** Not sent, perhaps not sent, or back again: somebody should look at it. */
export const wentWrong = (c: GroupMessageClient): boolean => c.state === 'failed' || c.state === 'unsure' || c.cameBack !== undefined

export interface GroupReminderState {
  reminder: GroupMessageDetail | null
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  show: GroupShow
  setShow: (show: GroupShow) => void
  /** How many each of them has. */
  shown: Record<GroupShow, number>
  clients: GroupMessageClient[]
  openClient: (row: GroupMessageClient) => void
  /** The message as it was written, shown or not. */
  textOpen: boolean
  toggleText: () => void
  pause: () => void
  resume: () => void
  tryAgain: () => void
  stop: () => void
  busy: boolean
}

export function useGroupReminder(id: number): GroupReminderState {
  const read = useApiQuery('groupMessages.get', { id })
  const queryClient = useQueryClient()
  useApiEvent('groupMessages.changed', () => void queryClient.invalidateQueries({ queryKey: ['groupMessages.get'] }))
  const confirm = useConfirm()
  const pause = useApiMutation('groupMessages.pause', { invalidates: GROUP_QUERIES })
  const resume = useApiMutation('groupMessages.resume', { invalidates: GROUP_QUERIES })
  const tryAgain = useApiMutation('groupMessages.tryAgain', { invalidates: GROUP_QUERIES })
  const stop = useApiMutation('groupMessages.stop', { invalidates: GROUP_QUERIES })
  const [show, setShow] = useState<GroupShow>('all')
  const [textOpen, setTextOpen] = useState(false)

  const reminder = read.data ?? null
  const all = reminder?.clients ?? []
  const of: Record<GroupShow, GroupMessageClient[]> = { all, wrong: all.filter(wentWrong), leftOut: all.filter((c) => c.state === 'left_out') }
  const failed = (title: string) => (err: ApiCallError): void => void toast.error(title, { description: err.message })

  return {
    reminder,
    problem: read.isError && !reminder ? { error: read.error, retry: () => void read.refetch(), retrying: read.isFetching } : null,
    // Its last one may have gone since it was chosen.
    show: of[show].length > 0 ? show : 'all',
    setShow,
    shown: { all: of.all.length, wrong: of.wrong.length, leftOut: of.leftOut.length },
    clients: of[show].length > 0 ? of[show] : of.all,
    openClient: (row) => navigate('communications', { clientId: row.client.id }),
    textOpen,
    toggleText: () => setTextOpen((open) => !open),
    pause: () => pause.mutate({ id }, { onError: failed('It wasn’t paused') }),
    resume: () => resume.mutate({ id }, { onError: failed('It doesn’t go on') }),
    tryAgain: () => tryAgain.mutate({ id }, { onError: failed('They weren’t tried again') }),
    stop: () => {
      if (!reminder) return
      const left = reminder.counts.waiting
      void confirm({
        title: 'Stop this group reminder?',
        body: `${left === 1 ? 'The client who hasn’t' : `The ${plural(left, 'client')} who haven’t`} had theirs get none. What has gone can’t be called back.`,
        confirmLabel: 'Stop it',
        cancelLabel: 'Leave it',
        tone: 'danger'
      }).then((yes) => yes && stop.mutate({ id }, { onError: failed('It wasn’t stopped') }))
    },
    busy: pause.isPending || resume.isPending || tryAgain.isPending || stop.isPending
  }
}
