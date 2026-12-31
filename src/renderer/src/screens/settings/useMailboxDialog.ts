/**
 * Adding a mailbox, or changing one: state and actions for
 * MailboxDialogView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the messages domain.
 *
 * The channels:
 *  - `mailboxes.try`: signs in with what is typed and says what is there,
 *    without saving anything;
 *  - `mailboxes.save`: adds it, or changes it. A password that isn't typed
 *    stays as it is, which the main process allows only while the server and
 *    the user name stay the same;
 *  - `mailboxes.remove`: stops reading it. What came from it stays.
 *
 *   <MailboxDialogView {...useMailboxDialog({ mailbox, onClose })} />
 */
import { useState } from 'react'
import type { Mailbox, MailboxInput } from '@shared/contracts/mailboxes'
import { MAIL_PORTS, type MailSecurity, type ReadBackDays } from '@shared/domain/mailboxes'
import { useApiMutation } from '@renderer/lib/api'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'

export interface MailboxDialogProps {
  /** The one to change, or null for a new one. */
  mailbox: Mailbox | null
  onClose: () => void
}

/** The boxes, as typed. */
export interface MailboxForm {
  name: string
  address: string
  host: string
  port: string
  security: MailSecurity
  username: string
  password: string
  readsSent: boolean
  readBack: `${ReadBackDays}`
  paused: boolean
}

export interface MailboxDialogState {
  isNew: boolean
  form: MailboxForm
  change: <K extends keyof MailboxForm>(box: K, value: MailboxForm[K]) => void
  error: (box: keyof MailboxForm) => string | null
  problem: string | null
  /** What trying it found; gone once something that matters to it is typed. */
  tried: { ok: boolean; words: string } | null
  tryIt: () => void
  trying: boolean
  save: () => void
  saving: boolean
  /** Null for one that isn't there yet. */
  remove: (() => void) | null
  removing: boolean
  onClose: () => void
}

const QUERIES = ['mailboxes.list', 'mailboxes.status'] as const
/** What signing in goes by. */
const SIGN_IN: ReadonlyArray<keyof MailboxForm> = ['host', 'port', 'security', 'username', 'password']
const NEW: MailboxForm = { name: '', address: '', host: '', port: String(MAIL_PORTS.tls), security: 'tls', username: '', password: '', readsSent: true, readBack: '0', paused: false }

const formOf = (m: Mailbox): MailboxForm => ({ ...NEW, name: m.name, address: m.address, host: m.host, port: String(m.port), security: m.security, username: m.username, readsSent: m.readsSent, paused: m.paused })
const valuesOf = (form: MailboxForm, isNew: boolean): MailboxInput => ({
  name: form.name.trim(),
  address: form.address.trim(),
  host: form.host.trim(),
  // What isn't a number is refused by the main process, in words, under the box.
  port: Number(form.port.trim() || NaN),
  security: form.security,
  username: form.username.trim(),
  password: form.password === '' ? null : form.password,
  readsSent: form.readsSent,
  ...(isNew ? { readBack: Number(form.readBack) as ReadBackDays } : { paused: form.paused })
})

export function useMailboxDialog({ mailbox, onClose }: MailboxDialogProps): MailboxDialogState {
  const isNew = mailbox === null
  const [form, setForm] = useState<MailboxForm>(() => (mailbox ? formOf(mailbox) : NEW))
  const [tried, setTried] = useState<MailboxDialogState['tried']>(null)
  const refusals = useFormErrors()
  const confirm = useConfirm()
  const trying = useApiMutation('mailboxes.try')
  const saving = useApiMutation('mailboxes.save', { invalidates: QUERIES })
  const removing = useApiMutation('mailboxes.remove', { invalidates: QUERIES })
  const request = { ...(mailbox ? { id: mailbox.id } : {}), values: valuesOf(form, isNew) }

  const change = <K extends keyof MailboxForm>(box: K, value: MailboxForm[K]): void => {
    setForm((f) => {
      const next = { ...f, [box]: value }
      // The user name is the address for nearly everybody, and the port is the security's own, until either is typed.
      if (box === 'address' && f.username === f.address) next.username = value as string
      if (box === 'security' && f.port === String(MAIL_PORTS[f.security])) next.port = String(MAIL_PORTS[value as MailSecurity])
      return next
    })
    if (SIGN_IN.includes(box) || box === 'address') setTried(null)
    refusals.clear(box)
  }

  const remove = async (name: string, id: number): Promise<void> => {
    const body = 'Its password is forgotten. What came from it stays on the records and on the review list, and nothing changes in the mailbox itself.'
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
    isNew,
    form,
    change,
    error: (box) => refusals.errors[box] ?? null,
    problem: refusals.problem,
    tried,
    tryIt: () => {
      refusals.reset()
      setTried(null)
      trying.mutate(request, {
        onSuccess: ({ inbox, sent }) => {
          const there = `Signed in. The Inbox has ${inbox.toLocaleString('en-GB')} ${inbox === 1 ? 'message' : 'messages'}`
          setTried({ ok: true, words: sent === null ? `${there}. The server doesn’t say where sent mail is kept, so only the Inbox is read.` : `${there}, and what is sent is kept in ${sent}.` })
        },
        onError: (err) => (err.code === 'unavailable' ? setTried({ ok: false, words: err.message }) : refusals.fail(err))
      })
    },
    trying: trying.isPending,
    save: () => {
      refusals.reset()
      saving.mutate(request, {
        onSuccess: (saved) => {
          toast.success(isNew ? `${saved.name} was added` : 'Saved', isNew ? { description: 'It is read at the next check, or choose Check now.' } : undefined)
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
