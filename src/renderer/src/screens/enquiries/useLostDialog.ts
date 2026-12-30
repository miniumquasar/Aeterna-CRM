/**
 * Marking an enquiry as lost: state and actions for LostDialogView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the intake
 * domain.
 *
 * The channel:
 *  - `enquiries.setStatus`: the enquiry, `lost`, with why and a note. The day
 *    it is erased is counted from today by the time the practice keeps lost
 *    enquiries, which the enquiry brings with it.
 *
 *   <LostDialogView {...useLostDialog({ enquiry, onClose })} />
 */
import { useState } from 'react'
import type { Enquiry } from '@shared/contracts/intake'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { enquiryEraseDate, type LostReason } from '@shared/domain/intake'
import { useApiMutation } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { toast } from '@renderer/stores/toast'
import { ENQUIRY_QUERIES } from './enquiriesKit'

export interface LostDialogProps {
  enquiry: Enquiry
  onClose: () => void
}

export interface LostDialogState {
  name: string
  reason: LostReason | null
  setReason: (reason: LostReason | null) => void
  note: string
  setNote: (note: string) => void
  /** The day it is erased, if it is marked as lost today. */
  eraseOn: CivilDate
  reasonError: string | null
  noteError: string | null
  problem: string | null
  saving: boolean
  save: () => void
  onClose: () => void
}

export function useLostDialog({ enquiry, onClose }: LostDialogProps): LostDialogState {
  const [reason, setReason] = useState<LostReason | null>(null)
  const [note, setNote] = useState('')
  const [unsaid, setUnsaid] = useState(false)
  const refusals = useFormErrors()
  const lose = useApiMutation('enquiries.setStatus', { invalidates: ENQUIRY_QUERIES })
  return {
    name: enquiry.name,
    reason,
    setReason: (next) => {
      setReason(next)
      setUnsaid(false)
      refusals.clear('reason')
    },
    note,
    setNote: (next) => {
      setNote(next)
      refusals.clear('note')
    },
    eraseOn: enquiryEraseDate(todayInLondon(new Date()), enquiry.lostDays),
    reasonError: unsaid ? 'Choose why it was lost.' : (refusals.errors.reason ?? null),
    noteError: refusals.errors.note ?? null,
    problem: refusals.problem,
    saving: lose.isPending,
    save: () => {
      setUnsaid(reason === null)
      if (reason === null) return
      refusals.reset()
      lose.mutate(
        { id: enquiry.id, status: 'lost', reason, note: note.trim() || null },
        {
          onSuccess: (saved) => {
            toast.success(`${saved.name} marked as lost`, { description: saved.lost ? `Erased on ${formatDate(saved.lost.eraseOn)}, unless it is opened again.` : undefined })
            onClose()
          },
          onError: refusals.fail
        }
      )
    },
    onClose
  }
}
