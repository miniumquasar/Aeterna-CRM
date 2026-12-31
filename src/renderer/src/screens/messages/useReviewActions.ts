/**
 * Blocking a message's sender, and dismissing a message (block 11C, 08 §6;
 * 02_AppFlow §13.13), for the review list's reading pane. Each asks first,
 * since what it deletes can't be had back. Owned by the messages domain.
 *
 *   const { block, dismiss, busy } = useReviewActions(message, dealtWith)
 */
import type { HeldMessageDetail } from '@shared/contracts/messages'
import { useApiMutation } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { MESSAGE_QUERIES } from './messagesKit'
import type { DealtWith } from './useReviewTab'

/** What blocking a sender does, in words. */
export function blockWords(waiting: number): string {
  const these = waiting === 1 ? 'This message and its files are deleted.' : `This message and ${plural(waiting - 1, 'other')} of theirs that ${waiting === 2 ? 'waits' : 'wait'} are deleted, with their files.`
  return `${these} Later ones are not kept: only how many came is counted. You can unblock them in Settings.`
}

export interface ReviewActions {
  block: () => void
  dismiss: () => void
  /** One of them is on its way. */
  busy: boolean
}

export function useReviewActions(message: HeldMessageDetail | null, dealtWith: (what: DealtWith) => void): ReviewActions {
  const confirm = useConfirm()
  const blocking = useApiMutation('messages.block', { invalidates: MESSAGE_QUERIES })
  const dismissing = useApiMutation('messages.dismiss', { invalidates: MESSAGE_QUERIES })

  const block = async (of: HeldMessageDetail): Promise<void> => {
    if (!(await confirm({ title: `Block ${of.senderAddress}?`, body: blockWords(of.fromSender), confirmLabel: 'Block the sender', tone: 'danger' }))) return
    blocking.mutate(
      { id: of.id },
      {
        onSuccess: ({ deleted }) => {
          toast.success(`${of.senderAddress} is blocked`, { description: `${plural(deleted, 'message')} deleted.` })
          dealtWith('sender')
        },
        onError: (err) => toast.error('The sender wasn’t blocked', { description: err.message })
      }
    )
  }

  const dismiss = async (of: HeldMessageDetail): Promise<void> => {
    const what = of.files.length > 0 ? 'The message and its files are deleted.' : 'The message is deleted.'
    if (!(await confirm({ title: 'Dismiss this message?', body: `${what} This can’t be undone.`, confirmLabel: 'Dismiss', tone: 'danger' }))) return
    dismissing.mutate(
      { id: of.id },
      {
        onSuccess: () => {
          toast.success('The message is dismissed')
          dealtWith('message')
        },
        onError: (err) => toast.error('The message wasn’t dismissed', { description: err.message })
      }
    )
  }

  return {
    block: () => message && void block(message),
    dismiss: () => message && void dismiss(message),
    busy: blocking.isPending || dismissing.isPending
  }
}
