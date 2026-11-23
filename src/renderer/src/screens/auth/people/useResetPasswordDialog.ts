/**
 * Setting a temporary password for someone who has forgotten theirs (or is
 * locked out): state and actions for ResetPasswordDialogView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the auth domain.
 *
 * The channel:
 *  - `people.resetPassword`: sets the temporary password, asking for the
 *    partner's own password first if it hasn't been confirmed in the last few
 *    minutes (withReauth), with its toast, invalidating through
 *    RESET_PASSWORD_QUERIES.
 *
 * Also here: the password as typed or suggested, the check it must pass
 * before it is sent (passwordProblem, with the person's username and name),
 * the refusal shown under the box, whether it is being set, and whether it is
 * set (then it is shown, with Copy and Done). The form is mounted only while
 * the dialog is open, so it starts afresh each time it is opened.
 *
 *   const s = useResetPasswordDialog({ person, onClose })
 *   <ResetPasswordFormView {...s} />
 */
import { useState } from 'react'
import type { Person } from '@shared/contracts/auth'
import { passwordProblem } from '@shared/domain/auth'
import type { Channel } from '@shared/ipc/contract'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { toast } from '@renderer/components/ui'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { copyText, suggestTemporaryPassword } from './people-ui'

/** What a temporary password makes stale: the people list (the person's badges, their lock and their sessions). */
export const RESET_PASSWORD_QUERIES: readonly Channel[] = ['people.list']

export interface ResetPasswordFormProps {
  /** The person who gets the temporary password. */
  person: Person
  /** Closes the dialog: Cancel, or Done once the password is set. */
  onClose: () => void
}

export interface ResetPasswordFormState {
  person: Person
  /** The temporary password as typed or suggested. */
  password: string
  /** Changes the password and clears the problem shown under it. */
  setPassword: (password: string) => void
  /** Puts an easy-to-read-out password in the box and clears the problem. */
  suggest: () => void
  /** Why the password can't be used, or why it couldn't be set. */
  error: string | null
  /** The password is being set. */
  busy: boolean
  /** The password is set: it is shown, with Copy and Done. */
  done: boolean
  /** Checks the password, then sets it (asking for the partner's own password first if need be). */
  submit: () => void
  /** Copies the password, saying so. */
  copy: () => void
  close: () => void
}

export function useResetPasswordDialog({ person, onClose }: ResetPasswordFormProps): ResetPasswordFormState {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const reset = useApiMutation('people.resetPassword', { invalidates: RESET_PASSWORD_QUERIES })

  const submit = async (): Promise<void> => {
    const problem = passwordProblem(password, { username: person.username, name: person.name })
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    try {
      await withReauth(() => reset.mutateAsync({ id: person.id, temporaryPassword: password }), { action: 'set a temporary password' })
      setDone(true)
      toast.success(`Temporary password set for ${person.name}`)
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return {
    person,
    password,
    setPassword: (next) => {
      setPassword(next)
      setError(null)
    },
    suggest: () => {
      setPassword(suggestTemporaryPassword())
      setError(null)
    },
    error,
    busy,
    done,
    submit: () => void submit(),
    copy: () => void copyText(password, 'Password'),
    close: onClose
  }
}
