/**
 * Adding a mailbox at Microsoft 365, or changing one: state and actions for
 * MicrosoftMailboxDialogView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the messages domain.
 *
 * The channels:
 *  - `mailboxes.signIn`: opens Microsoft's sign-in in the PC's browser and
 *    waits for it, at most five minutes; then the mailbox is added, or one
 *    that is there is signed in to again. The app never sees the password;
 *  - `mailboxes.save`: changes the name, whether what is sent is read, and
 *    whether it is paused;
 *  - `mailboxes.remove`: stops reading it. What came from it stays.
 */
import { useState } from 'react'
import type { Mailbox } from '@shared/contracts/mailboxes'
import type { ReadBackDays } from '@shared/domain/mailboxes'
import { useApiMutation } from '@renderer/lib/api'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'

export interface MicrosoftMailboxDialogProps {
  /** The one to change, or null for a new one. */
  mailbox: Mailbox | null
  onClose: () => void
}

/** The boxes, as typed. */
export interface MicrosoftMailboxForm {
  name: string
  /** A shared mailbox's; empty for the one of whoever signs in. */
  address: string
  readsSent: boolean
  readBack: `${ReadBackDays}`
  paused: boolean
}

export interface MicrosoftMailboxDialogState {
  mailbox: Mailbox | null
  form: MicrosoftMailboxForm
  change: <K extends keyof MicrosoftMailboxForm>(box: K, value: MicrosoftMailboxForm[K]) => void
  error: (box: keyof MicrosoftMailboxForm) => string | null
  problem: string | null
  /** Signs in: to a new one, which adds it, or again to the one there is. */
  signIn: () => void
  /** The browser is open, or Microsoft is being asked. */
  signingIn: boolean
  /** Saves what was changed of one that is there. */
  save: () => void
  saving: boolean
  /** Null for one that isn't there yet. */
  remove: (() => void) | null
  removing: boolean
  onClose: () => void
}

const QUERIES = ['mailboxes.list', 'mailboxes.status'] as const

export function useMicrosoftMailboxDialog({ mailbox, onClose }: MicrosoftMailboxDialogProps): MicrosoftMailboxDialogState {
  const [form, setForm] = useState<MicrosoftMailboxForm>(() => ({ name: mailbox?.name ?? '', address: mailbox?.address ?? '', readsSent: mailbox?.readsSent ?? true, readBack: '0', paused: mailbox?.paused ?? false }))
  const refusals = useFormErrors()
  const confirm = useConfirm()
  const signing = useApiMutation('mailboxes.signIn', { invalidates: QUERIES })
  const saving = useApiMutation('mailboxes.save', { invalidates: QUERIES })
  const removing = useApiMutation('mailboxes.remove', { invalidates: QUERIES })

  const remove = async (name: string, id: number): Promise<void> => {
    const body = 'The app forgets its sign-in. What came from it stays on the records and on the review list, and nothing changes in the mailbox itself.'
    if (!(await confirm({ title: `Stop reading ${name}?`, body, confirmLabel: 'Stop reading it', tone: 'danger' }))) return
    removing.mutate(
      { id },
      {
        onSuccess: () => {
          toast.success(`${name} is no longer read`)
          onClose()
        },
        onError: refusals.fail
      }
    )
  }

  return {
    mailbox,
    form,
    change: (box, value) => {
      setForm((now) => ({ ...now, [box]: value }))
      refusals.clear(box)
    },
    error: (box) => refusals.errors[box] ?? null,
    problem: refusals.problem,
    signIn: () => {
      refusals.reset()
      const { name, address, readsSent, readBack } = form
      signing.mutate(mailbox ? { id: mailbox.id } : { values: { name: name.trim(), address: address.trim(), readsSent, readBack: Number(readBack) as ReadBackDays } }, {
        onSuccess: (read) => {
          toast.success(mailbox ? `Signed in again to ${read.name}` : `${read.name} was added`, { description: 'It is read at the next check, or choose Check now.' })
          onClose()
        },
        onError: refusals.fail
      })
    },
    signingIn: signing.isPending,
    save: () => {
      if (!mailbox) return
      refusals.reset()
      const { address, host, port, security, username } = mailbox
      saving.mutate({ id: mailbox.id, values: { name: form.name.trim(), address, host, port, security, username, readsSent: form.readsSent, paused: form.paused } }, {
        onSuccess: () => {
          toast.success('Saved')
          onClose()
        },
        onError: refusals.fail
      })
    },
    saving: saving.isPending,
    remove: mailbox ? () => void remove(mailbox.name, mailbox.id) : null,
    removing: removing.isPending,
    onClose
  }
}
