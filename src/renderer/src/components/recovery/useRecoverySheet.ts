/**
 * The recovery sheet, for any screen: whether it is needed, and saving or
 * printing it. Both ask for the partner's password again when it wasn't
 * confirmed in the last few minutes (withReauth), and say how it went.
 *
 *   const sheet = useRecoverySheet()
 *   sheet.status.data?.needed
 *   <GlassButton onClick={sheet.savePdf} loading={sheet.saving}>Save as PDF…</GlassButton>
 */
import { useQueryClient } from '@tanstack/react-query'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery } from '../../lib/api'
import { ReauthCancelled, withReauth } from '../session/reauth'
import { toast } from '@renderer/stores/toast'

export function useRecoverySheet(options: { enabled?: boolean } = {}) {
  const queryClient = useQueryClient()
  const status = useApiQuery('recovery.status', undefined, { staleTime: 60_000, enabled: options.enabled ?? true })
  useApiEvent('recovery.changed', () => void queryClient.invalidateQueries({ queryKey: ['recovery.status'] }))
  const invalidates = ['recovery.status', 'setup.status'] as const
  const save = useApiMutation('recovery.savePdf', { invalidates })
  const print = useApiMutation('recovery.print', { invalidates })

  const run = async (which: 'pdf' | 'print'): Promise<boolean> => {
    const action = which === 'pdf' ? save : print
    try {
      const r = await withReauth(() => action.mutateAsync(undefined), { action: 'print the recovery sheet' })
      if (r.done) {
        toast.success(which === 'pdf' ? 'Recovery sheet saved' : 'Recovery sheet printed', {
          description: 'Keep it sealed and locked away, apart from this computer and its backups.'
        })
      }
      return r.done
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error(which === 'pdf' ? 'The recovery sheet wasn’t saved' : 'The recovery sheet wasn’t printed', { description: errorMessage(err) })
      return false
    }
  }

  return {
    status,
    savePdf: () => run('pdf'),
    print: () => run('print'),
    saving: save.isPending,
    printing: print.isPending
  }
}
