/**
 * Emailing a letter with its PDF: state and actions for
 * SendLetterDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the intake domain.
 *
 * The channels:
 *  - `letters.get` and `letters.email`: the letter, and the email it goes
 *    with, from the practice's own wording, to be looked at;
 *  - `letters.send`: sends it, or opens it in the mail app with the PDF shown.
 *    One that was sent is marked as sent by the main process.
 */
import { useState } from 'react'
import type { LetterEmail, SendLetterInput } from '@shared/contracts/letters'
import { unfilled } from '@shared/domain/comms'
import { LETTER_KIND_LABELS } from '@shared/domain/letters'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { toast } from '@renderer/stores/toast'
import { LETTER_QUERIES } from './lettersKit'

export interface SendLetterDialogProps {
  id: number
  onClose: () => void
}

type Form = Required<Omit<SendLetterInput, 'id'>>

export interface SendLetterState {
  /** What is being sent, for the title; '' while it is read. */
  what: string
  name: string
  /** The PDF's name. */
  fileName: string
  /** Null until it has been read. */
  form: Form | null
  how: LetterEmail['how']
  readProblem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The fields and blanks still in the subject or the message. */
  blanks: string[]
  change: (field: keyof Form, value: string) => void
  errors: Readonly<Record<string, string>>
  problem: string | null
  sending: boolean
  send: () => void
  onClose: () => void
}

export function useSendLetter({ id, onClose }: SendLetterDialogProps): SendLetterState {
  const letter = useApiQuery('letters.get', { id })
  const email = useApiQuery('letters.email', { id }, { staleTime: 0 })
  const sending = useApiMutation('letters.send', { invalidates: [...LETTER_QUERIES, 'comms.timeline', 'comms.conversations', 'enquiries.timeline'] })
  const refusals = useFormErrors()
  const [edited, setEdited] = useState<Form | null>(null)
  /** Why it wasn't sent, as the mail server or service put it. */
  const [notSent, setNotSent] = useState<string | null>(null)
  const failed = letter.isError ? letter : email.isError ? email : null
  const form = edited ?? (email.data && !email.isFetching ? { to: email.data.to, cc: '', subject: email.data.subject, body: email.data.body } : null)
  const what = letter.data ? LETTER_KIND_LABELS[letter.data.kind] : ''

  return {
    what,
    name: letter.data?.party.name ?? '',
    fileName: letter.data?.file?.name ?? 'The PDF',
    form,
    how: email.data?.how ?? 'attached',
    readProblem: failed?.error && !form ? { error: failed.error, retry: () => void failed.refetch(), retrying: failed.isFetching } : null,
    blanks: form ? unfilled(`${form.subject}\n${form.body}`) : [],
    change: (field, value) => {
      if (form) setEdited({ ...form, [field]: value })
      refusals.clear(field)
    },
    errors: refusals.errors,
    problem: notSent ?? refusals.problem,
    sending: sending.isPending,
    send: () => {
      if (!form) return
      refusals.reset()
      setNotSent(null)
      sending.mutate(
        { id, ...form },
        {
          onSuccess: (sent) => {
            if (sent.outcome === 'failed') return setNotSent(sent.error ?? 'It wasn’t sent.')
            if (sent.outcome === 'sent') toast.success(`${what} sent to ${form.to}`)
            else {
              const pasted = sent.onClipboard ? 'The message was too long for the link, so it is on the clipboard: paste it in. ' : ''
              toast.info('The email is open in your mail app', { description: `${pasted}Drag the PDF into it from the window that opened. Once you have sent it, mark the letter as sent here.` })
            }
            onClose()
          },
          onError: refusals.fail
        }
      )
    },
    onClose
  }
}
