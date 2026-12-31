/**
 * The files kept encrypted with an enquiry: state and actions for
 * KeptFilesView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the messages domain.
 *
 * The channels are `messages.kept`, read again when a message is dealt with,
 * and `messages.openFile`, a read-only copy in the file's own program.
 *
 *   <KeptFilesView {...useKeptFiles(enquiryId)} />
 */
import { useQueryClient } from '@tanstack/react-query'
import type { KeptFile } from '@shared/contracts/messages'
import { useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { toast } from '@renderer/stores/toast'

export interface KeptFilesState {
  /** Empty too while they are being read: a card that comes and goes would only distract. */
  files: KeptFile[]
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  open: (file: KeptFile) => void
}

export function useKeptFiles(enquiryId: number): KeptFilesState {
  const read = useApiQuery('messages.kept', { enquiryId })
  const queryClient = useQueryClient()
  useApiEvent('messages.changed', () => void queryClient.invalidateQueries({ queryKey: ['messages.kept'] }))
  const open = useApiMutation('messages.openFile')
  return {
    files: read.data ?? [],
    problem: read.isError ? { error: read.error, retry: () => void read.refetch(), retrying: read.isFetching } : null,
    open: (file) => open.mutate({ id: file.id }, { onError: (err) => toast.error(`${file.fileName} couldn’t be opened`, { description: err.message }) })
  }
}
