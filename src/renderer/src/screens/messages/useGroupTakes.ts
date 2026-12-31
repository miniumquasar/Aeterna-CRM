/**
 * Whether a client takes group reminders: `groupMessages.takes`, and
 * `groupMessages.setTakes` for the switch in their conversation, which
 * anybody who sees the client may change. Owned by the messages domain.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { toast } from '@renderer/stores/toast'

export interface GroupTakesState {
  /** Undefined until it has been read. */
  takes: boolean | undefined
  setTakes: (takes: boolean) => void
  busy: boolean
}

export function useGroupTakes(clientId: number): GroupTakesState {
  const read = useApiQuery('groupMessages.takes', { clientId })
  const queryClient = useQueryClient()
  const set = useApiMutation('groupMessages.setTakes')
  return {
    takes: read.data?.takes,
    setTakes: (takes) =>
      set.mutate(
        { clientId, takes },
        {
          onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['groupMessages.takes'] }),
          onError: (err) => toast.error('That wasn’t saved', { description: err.message })
        }
      ),
    busy: set.isPending
  }
}
