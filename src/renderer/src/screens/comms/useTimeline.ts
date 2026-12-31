/**
 * One conversation: state and actions for TimelineView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the comms domain.
 *
 * The channels, both invalidating through COMMS_QUERIES:
 *  - `comms.completeFollowUp` (through useFollowUpActions()): marks a
 *    follow-up done, with a toast that offers Undo, or reopens it;
 *  - `comms.delete`: removes one item from the conversation, after asking
 *    first (a message already sent isn't recalled: only its record goes),
 *    with its own toasts.
 *
 * And `files.open`: opens a file that came or went with a message, while the
 * client folders are switched on (block 11D).
 *
 * Also here: which long messages are shown whole.
 *
 *   const t = useTimeline()
 *   <TimelineView {...props} {...t} />
 */
import { useState } from 'react'
import type { Communication, CommunicationFile } from '@shared/contracts/comms'
import type { CivilDate } from '@shared/domain/dates'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation } from '@renderer/lib/api'
import { currentSwitches } from '@renderer/lib/switches'
import { COMMS_QUERIES, itemTitle, kindWords } from './kit'

export interface TimelineProps {
  items: readonly Communication[]
  today: CivilDate
  /** Names the client on each item (the practice-wide view). */
  showClient?: boolean
  onOpenClient?: (clientId: number) => void
  /** Opens the item to change it (logged items only). */
  onEdit: (item: Communication) => void
  /** Writes an answer to an email a client sent; without it none is offered. */
  onReply?: (item: Communication) => void
  /** Only the open follow-ups' rows (the follow-ups list): tighter, no body. */
  compact?: boolean
  label?: string
}

export interface TimelineState {
  /** Whether a long message is shown whole. */
  isExpanded: (item: Communication) => boolean
  /** Shows a long message whole, or folds it again. */
  toggleExpanded: (item: Communication) => void
  /** A follow-up is being marked done or reopened. */
  followUpPending: boolean
  /** Marks a follow-up done (with Undo) or reopens it. */
  completeFollowUp: (item: Communication, done: boolean) => void
  /** Asks first, then removes the item from the conversation. */
  remove: (item: Communication) => void
  /** Opens a file of a message; null where a file can only be named. */
  openFile: ((file: CommunicationFile) => void) | null
}

/** Marks a follow-up done (with Undo) or reopens it. */
export function useFollowUpActions(): { complete: (item: Communication, done: boolean, quiet?: boolean) => void; pending: boolean } {
  const mutation = useApiMutation('comms.completeFollowUp', { invalidates: COMMS_QUERIES })
  const complete = (item: Communication, done: boolean, quiet = false): void => {
    mutation.mutate(
      { id: item.id, done },
      {
        onSuccess: () => {
          if (quiet) return
          if (done) toast.success('Followed up', { description: `${itemTitle(item)} · ${item.client.name}`, action: { label: 'Undo', onClick: () => complete(item, false, true) } })
          else toast.info('Follow-up reopened', { description: `${itemTitle(item)} · ${item.client.name}` })
        },
        onError: (err) => toast.error(done ? 'The follow-up couldn’t be marked done' : 'The follow-up couldn’t be reopened', { description: err.message })
      }
    )
  }
  return { complete, pending: mutation.isPending }
}

export function useTimeline(): TimelineState {
  const confirm = useConfirm()
  const followUp = useFollowUpActions()
  const removal = useApiMutation('comms.delete', { invalidates: COMMS_QUERIES })
  const opening = useApiMutation('files.open')
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set())

  const remove = async (item: Communication): Promise<void> => {
    const sent = item.status !== 'logged'
    const ok = await confirm({
      title: sent ? 'Remove this message from the conversation?' : `Remove this ${kindWords(item).toLowerCase()}?`,
      body: sent ? 'The message itself isn’t recalled: it has already gone. Only the record of it goes.' : 'It goes from the client’s conversation. This can’t be undone.',
      confirmLabel: sent ? 'Remove the record' : 'Remove',
      tone: 'danger'
    })
    if (!ok) return
    removal.mutate(
      { id: item.id },
      {
        onSuccess: () => toast.success('Removed', { description: `${itemTitle(item)} · ${item.client.name}` }),
        onError: (err) => toast.error('It couldn’t be removed', { description: err.message })
      }
    )
  }

  return {
    isExpanded: (item) => expanded.has(item.id),
    toggleExpanded: (item) =>
      setExpanded((s) => {
        const next = new Set(s)
        if (next.has(item.id)) next.delete(item.id)
        else next.add(item.id)
        return next
      }),
    followUpPending: followUp.pending,
    completeFollowUp: (item, done) => followUp.complete(item, done),
    remove: (item) => void remove(item),
    openFile: currentSwitches().clientFolders ? (file) => file.fileId !== null && opening.mutate({ id: file.fileId }, { onError: (err) => toast.error(`${file.name} couldn’t be opened`, { description: err.message }) }) : null
  }
}
