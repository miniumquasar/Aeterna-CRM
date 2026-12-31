/**
 * Adding a message to the review list by hand: state and actions for
 * AddMessageDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the messages domain.
 *
 * The channels:
 *  - `messages.chooseFiles`: the main process shows the file dialog, and
 *    answers with each file's name, size and a token, never where it lies;
 *  - `messages.add`: the message, held encrypted like any other. It is then
 *    opened, so that what to do with it can be decided at once.
 *
 *   <AddMessageDialogView {...useAddMessageDialog({ added, onClose })} />
 */
import { useState } from 'react'
import type { ChosenMessageFile } from '@shared/contracts/messages'
import type { CivilDate } from '@shared/domain/dates'
import type { MessageChannel } from '@shared/domain/messages'
import { useApiMutation } from '@renderer/lib/api'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { localInstant, localParts } from '@renderer/screens/comms/localTime'
import { toast } from '@renderer/stores/toast'
import { MESSAGE_QUERIES } from './messagesKit'

export interface AddMessageDialogProps {
  /** It is on the list: shows it. */
  added: (id: number) => void
  onClose: () => void
}

/** The boxes, as typed. */
export interface AddMessageForm {
  channel: MessageChannel
  senderName: string
  senderAddress: string
  subject: string
  body: string
  date: CivilDate | null
  time: string
}

export interface AddMessageDialogState {
  form: AddMessageForm
  change: <K extends keyof AddMessageForm>(box: K, value: AddMessageForm[K]) => void
  /** The latest day it can have been sent on. */
  today: CivilDate
  files: ChosenMessageFile[]
  chooseFiles: () => void
  choosing: boolean
  leaveOut: (file: ChosenMessageFile) => void
  /** What to say under a box, or null. */
  error: (box: 'senderName' | 'senderAddress' | 'subject' | 'body' | 'sentAt') => string | null
  problem: string | null
  saving: boolean
  save: () => void
  onClose: () => void
}

/** The box in the form that a refusal by the main process is said under. */
const refusedAt = (box: keyof AddMessageForm): string => (box === 'date' || box === 'time' ? 'sentAt' : box)
const filled = (text: string): string | null => text.trim() || null

export function useAddMessageDialog({ added, onClose }: AddMessageDialogProps): AddMessageDialogState {
  const [now] = useState(() => localParts(new Date().toISOString()))
  const [form, setForm] = useState<AddMessageForm>({ channel: 'email', senderName: '', senderAddress: '', subject: '', body: '', date: now.date, time: now.time })
  const [files, setFiles] = useState<ChosenMessageFile[]>([])
  const [local, setLocal] = useState<Record<string, string>>({})
  const refusals = useFormErrors()
  const choose = useApiMutation('messages.chooseFiles')
  const add = useApiMutation('messages.add', { invalidates: MESSAGE_QUERIES })

  const change = <K extends keyof AddMessageForm>(box: K, value: AddMessageForm[K]): void => {
    setForm((f) => ({ ...f, [box]: value }))
    // The address box asks for something else on the other channel, so what was said under it goes too.
    for (const said of box === 'channel' ? ['senderAddress'] : [refusedAt(box)]) {
      setLocal(({ [said]: _gone, ...rest }) => rest)
      refusals.clear(said)
    }
  }

  const save = (): void => {
    const sentAt = localInstant(form.date, form.time)
    const wrong: Record<string, string> = {}
    if (!form.senderAddress.trim()) wrong.senderAddress = form.channel === 'email' ? 'Enter the email address.' : 'Enter the number.'
    if (!form.body.trim()) wrong.body = 'Paste or write what it says.'
    if (!sentAt) wrong.sentAt = 'Say when it was sent.'
    setLocal(wrong)
    if (Object.keys(wrong).length > 0) return
    refusals.reset()
    add.mutate(
      {
        channel: form.channel,
        senderName: filled(form.senderName),
        senderAddress: form.senderAddress.trim(),
        subject: form.channel === 'email' ? filled(form.subject) : null,
        body: form.body.trim(),
        // A time nobody touched is now, to the second.
        sentAt: form.date === now.date && form.time === now.time ? null : sentAt,
        files: files.map((file) => file.token)
      },
      {
        onSuccess: ({ id, skipped }) => {
          toast.success('The message is on the review list')
          for (const file of skipped) toast.warning(`${file.name} wasn’t kept`, { description: file.reason })
          onClose()
          added(id)
        },
        onError: refusals.fail
      }
    )
  }

  return {
    form,
    change,
    today: now.date,
    files,
    chooseFiles: () =>
      choose.mutate(undefined, {
        onSuccess: (chosen) => {
          if (chosen) setFiles((before) => [...before, ...chosen])
        },
        onError: (err) => toast.error('The files couldn’t be chosen', { description: err.message })
      }),
    choosing: choose.isPending,
    leaveOut: (file) => setFiles((before) => before.filter((f) => f.token !== file.token)),
    error: (box) => local[box] ?? refusals.errors[box] ?? null,
    // What is wrong with the files names a box that has no line of its own.
    problem: refusals.problem ?? refusals.errors.files ?? null,
    saving: add.isPending,
    save,
    onClose
  }
}
