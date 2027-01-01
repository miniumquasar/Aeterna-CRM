/**
 * Saying what became of a letter: state and actions for
 * MoveLetterDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the intake domain.
 *
 * The channels:
 *  - `files.list`, or `enquiryFiles.list`: their files, one of which can be
 *    the signed copy or the answer. The letter's own PDF isn't offered;
 *  - `letters.move`: stores it, and what follows from it.
 */
import { useState } from 'react'
import type { LetterRow, MoveLetterInput } from '@shared/contracts/letters'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { LETTER_KIND_LABELS, letterStateLabel } from '@shared/domain/letters'
import type { SelectOption } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { toast } from '@renderer/stores/toast'
import { LETTER_QUERIES } from './lettersKit'
import type { LettersProps } from './useLetters'

export interface MoveLetterDialogProps {
  party: LettersProps['party']
  letter: LetterRow
  to: MoveLetterInput['to']
  onClose: () => void
}

export interface MoveLetterState {
  letter: LetterRow
  name: string
  to: MoveLetterInput['to']
  /** What it will say: 'Accepted', 'Signed'. */
  label: string
  on: CivilDate | null
  setOn: (on: CivilDate | null) => void
  today: CivilDate
  /** Whether a file can be named: for an answer. */
  withFile: boolean
  files: readonly SelectOption<string>[]
  fileId: string
  setFileId: (id: string) => void
  note: string
  setNote: (note: string) => void
  /** Whether its services can go on the client's record. */
  canPut: boolean
  putServices: boolean
  setPutServices: (put: boolean) => void
  errors: Readonly<Record<string, string>>
  problem: string | null
  saving: boolean
  save: () => void
  onClose: () => void
}

export function useMoveLetter({ party, letter, to, onClose }: MoveLetterDialogProps): MoveLetterState {
  const today = todayInLondon(new Date())
  const withFile = to === 'accepted' || to === 'declined'
  const clientFiles = useApiQuery('files.list', { clientId: party.id }, { enabled: withFile && party.kind === 'client' })
  const enquiryFiles = useApiQuery('enquiryFiles.list', { enquiryId: party.id }, { enabled: withFile && party.kind === 'enquiry' })
  // What can follow is on the client's record, their checklist and the enquiry, so those are read again as well.
  const moving = useApiMutation('letters.move', { invalidates: [...LETTER_QUERIES, 'clients.get', 'clients.services', 'clientOnboarding.get', 'enquiries.get', 'enquiries.list', 'enquiries.timeline'] })
  const refusals = useFormErrors()
  const [on, setOn] = useState<CivilDate | null>(today)
  const [fileId, setFileId] = useState('')
  const [note, setNote] = useState('')
  const canPut = to === 'accepted' && letter.kind === 'proposal' && party.kind === 'client'
  const [putServices, setPutServices] = useState(true)
  const files = (party.kind === 'client' ? clientFiles.data?.files : enquiryFiles.data?.files) ?? []

  return {
    letter,
    name: party.name,
    to,
    label: letterStateLabel(letter.kind, to),
    on,
    setOn: (next) => {
      setOn(next)
      refusals.clear('on')
    },
    today,
    withFile,
    files: files
      .filter((f) => f.state !== 'missing' && f.id !== letter.fileId)
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
      .map((f) => ({ value: String(f.id), label: `${f.fileName}, added ${formatDate(f.addedAt.slice(0, 10))}` })),
    fileId,
    setFileId: (id) => {
      setFileId(id)
      refusals.clear('fileId')
    },
    note,
    setNote: (next) => {
      setNote(next)
      refusals.reset()
    },
    canPut,
    putServices,
    setPutServices,
    errors: refusals.errors,
    problem: refusals.problem,
    saving: moving.isPending,
    save: () => {
      refusals.reset()
      moving.mutate(
        { id: letter.id, to, on, fileId: fileId === '' ? null : Number(fileId), note: note.trim() || null, ...(canPut ? { putServices } : {}) },
        {
          onSuccess: (moved) => {
            toast.success(`${LETTER_KIND_LABELS[moved.kind]}: ${letterStateLabel(moved.kind, moved.state).toLowerCase()}`)
            onClose()
          },
          onError: refusals.fail
        }
      )
    },
    onClose
  }
}
