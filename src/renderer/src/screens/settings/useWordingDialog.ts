/**
 * The practice's wording for one kind of letter: state and actions for
 * WordingDialogView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the intake domain. What is typed is held here until Save,
 * and a refusal is shown at the box it names.
 */
import { useState } from 'react'
import { STARTING_WORDING, blanksIn, type LetterKind, type LetterWording } from '@shared/domain/letters'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { useLetterText, type LetterText } from '@renderer/screens/letters/useLetterText'

export interface WordingDialogProps {
  kind: LetterKind
  wording: LetterWording
  /** Saves it. Throws the refusal. */
  save: (wording: LetterWording) => Promise<void>
  saving: boolean
  onClose: () => void
}

export interface WordingDialogState {
  kind: LetterKind
  title: string
  setTitle: (title: string) => void
  text: LetterText
  email: string
  setEmail: (email: string) => void
  /** How many blanks are left in the title and the text. */
  blanks: number
  /** Puts the headings the app comes with back in the text; null while they are what it has. */
  startAgain: (() => void) | null
  errors: Readonly<Record<string, string>>
  problem: string | null
  save: () => void
  saving: boolean
  onClose: () => void
}

export function useWordingDialog({ kind, wording, save, saving, onClose }: WordingDialogProps): WordingDialogState {
  const [form, setForm] = useState<LetterWording>(wording)
  const refusals = useFormErrors()
  const set = (field: keyof LetterWording) => (value: string): void => {
    setForm((now) => ({ ...now, [field]: value }))
    refusals.clear(field)
  }
  const text = useLetterText(kind, form.body, set('body'))
  const start = STARTING_WORDING[kind].body
  return {
    kind,
    title: form.title,
    setTitle: set('title'),
    text,
    email: form.email,
    setEmail: set('email'),
    blanks: blanksIn(`${form.title}\n${form.body}`),
    startAgain: form.body === start ? null : () => set('body')(start),
    errors: refusals.errors,
    problem: refusals.problem,
    save: () => {
      refusals.reset()
      save(form).catch(refusals.fail)
    },
    saving,
    onClose
  }
}
