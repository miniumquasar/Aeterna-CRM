/**
 * Settings → Email → Group reminders: state and actions for
 * GroupPaceView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the messages domain.
 *
 * The channels: `groupMessages.list`, which has the pace, and
 * `groupMessages.savePace` (managers and partners). It holds for the next
 * email of one that is being sent.
 */
import { useState } from 'react'
import { GROUP_SECONDS } from '@shared/domain/group-messages'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { toast } from '@renderer/stores/toast'

export interface GroupPaceState {
  /** The box, as typed. */
  seconds: string
  setSeconds: (text: string) => void
  error: string | null
  changed: boolean
  saving: boolean
  save: () => void
}

/** Null until the pace has been read, and when it can't be. */
export function useGroupPace(): GroupPaceState | null {
  const read = useApiQuery('groupMessages.list', undefined)
  const saving = useApiMutation('groupMessages.savePace', { invalidates: ['groupMessages.list'] })
  const [typed, setTyped] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!read.data) return null
  const saved = String(read.data.seconds)
  const seconds = typed ?? saved
  return {
    seconds,
    setSeconds: (text) => {
      setTyped(text)
      setError(null)
    },
    error,
    changed: seconds.trim() !== saved,
    saving: saving.isPending,
    save: () => {
      const n = /^\d{1,4}$/.test(seconds.trim()) ? Number(seconds) : NaN
      if (!(n >= GROUP_SECONDS.min && n <= GROUP_SECONDS.max)) return setError(`Enter a number of seconds from ${GROUP_SECONDS.min} to ${GROUP_SECONDS.max}.`)
      saving.mutate(
        { seconds: n },
        {
          onSuccess: () => {
            setTyped(null)
            toast.success('Saved')
          },
          onError: (err) => setError(refusedField(err).message)
        }
      )
    }
  }
}
