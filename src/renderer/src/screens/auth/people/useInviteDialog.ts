/**
 * Inviting someone to the practice: state and actions for
 * InviteDialogView.tsx, which draws what these return (03_UI_Spec §7.1, OD-2
 * strict). Owned by the auth domain.
 *
 * The channel:
 *  - `people.invite`: Create invitation, once the form's checks find nothing,
 *    invalidating through INVITE_QUERIES; the invitation it makes, with its
 *    code, is kept to be shown once, and a refusal shows on the box it names,
 *    or as the form's alert line when it names none.
 *
 * useInviteForm() holds the form: their name, their email if wanted, the role
 * (staff to start with) and how long the invitation lasts (DEFAULT_INVITE_DAYS
 * to start with), and the checks found (their name; an email, if given, that
 * looks like one, by the shared looksLikeEmail()). The form is mounted only
 * while the dialog is open, so it starts afresh each time.
 *
 * useInviteCode() holds a code once made, or renewed from the list of
 * invitations: the date it works until, the invitation to pass on in words,
 * and the ways to pass it on (Copy code, Copy the invitation, and Email it
 * when the invitation has an email address). It changes no record.
 *
 *   const form = useInviteForm()
 *   form.created ? <InviteCode created={form.created} … /> : <InviteFormView {...form} onCancel={onClose} />
 *   <InviteCodeView {...useInviteCode(created, firmName)} onDone={onDone} />
 */
import { useState } from 'react'
import type { InviteCreated } from '@shared/contracts/auth'
import { DEFAULT_INVITE_DAYS, looksLikeEmail } from '@shared/domain/auth'
import { instantToLondonDate } from '@shared/domain/dates'
import type { Role } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { PRODUCT_NAME } from '@shared/product'
import { useApiMutation } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { copyText, roleNoun } from './people-ui'

/** What an invitation makes stale: the people list (its invitations waiting). */
export const INVITE_QUERIES: readonly Channel[] = ['people.list']

export interface InviteFormState {
  /** Their name, as typed. */
  name: string
  setName: (name: string) => void
  /** Their email, as typed; it may stay empty. */
  email: string
  setEmail: (email: string) => void
  /** The role the invitation gives. */
  role: Role
  setRole: (role: Role) => void
  /** How long the invitation lasts, in days, as the list of choices holds it. */
  days: string
  setDays: (days: string) => void
  /** What the checks or a refusal found: on the box it names (`name`, `email`), or the form's alert line (`form`). */
  errors: Readonly<Record<string, string>>
  /** The invitation is being made. */
  saving: boolean
  /** The invitation made, with its code, to be shown once; null until then. */
  created: InviteCreated | null
  /** Create invitation: checks their name and email, and makes it if nothing stops it. */
  submit: () => void
}

export function useInviteForm(): InviteFormState {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('staff')
  const [days, setDays] = useState(String(DEFAULT_INVITE_DAYS))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [created, setCreated] = useState<InviteCreated | null>(null)
  const invite = useApiMutation('people.invite', {
    invalidates: INVITE_QUERIES,
    onSuccess: (data) => setCreated(data),
    onError: (err) => setErrors(err.field ? { [err.field]: err.message } : { form: err.message })
  })

  const submit = (): void => {
    const found: Record<string, string> = {}
    if (!name.trim()) found.name = 'Enter their name.'
    if (email.trim() && !looksLikeEmail(email)) found.email = 'Enter an email address like name@example.co.uk, or leave it empty.'
    setErrors(found)
    if (Object.keys(found).length === 0) invite.mutate({ name: name.trim(), email: email.trim() || null, role, expiresInDays: Number(days) })
  }

  return { name, setName, email, setEmail, role, setRole, days, setDays, errors, saving: invite.isPending, created, submit }
}

export interface InviteCodeState {
  /** The invitation, with its code, shown once. */
  created: InviteCreated
  /** The day the code stops working, in words. */
  until: string
  /** Copy code: the code alone, onto the clipboard, saying so. */
  copyCode: () => void
  /** Copy the invitation: what to do and the code, in words, onto the clipboard, saying so. */
  copyInvitation: () => void
  /** Email it: the invitation in a new email from the mail app; null when the invitation has no email address. */
  emailIt: (() => void) | null
}

/** The invitation to pass on, in words: where to enter the code, the code, and until when it works. */
function invitationText(created: InviteCreated, firmName: string | null, until: string): string {
  return [
    `Hello ${created.invite.name.split(/\s+/)[0]},`,
    '',
    `You’re invited to join ${firmName ?? 'the practice'} on ${PRODUCT_NAME} as ${roleNoun(created.invite.role)}.`,
    '',
    `On the practice PC, open ${PRODUCT_NAME}, choose “I have an invitation code” on the sign-in page, and enter this code:`,
    '',
    `    ${created.code}`,
    '',
    `You’ll then choose your own username and password. The code works once, until ${until}.`
  ].join('\n')
}

export function useInviteCode(created: InviteCreated, firmName: string | null): InviteCodeState {
  const until = formatDate(instantToLondonDate(created.invite.expiresAt), 'long')
  const email = created.invite.email
  const message = invitationText(created, firmName, until)
  return {
    created,
    until,
    copyCode: () => void copyText(created.code, 'Code'),
    copyInvitation: () => void copyText(message, 'Invitation'),
    emailIt: email
      ? () => {
          window.open(`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Your invitation to ${firmName ?? PRODUCT_NAME}`)}&body=${encodeURIComponent(message)}`)
        }
      : null
  }
}
