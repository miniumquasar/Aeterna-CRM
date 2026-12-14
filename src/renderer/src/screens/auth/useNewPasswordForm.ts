/**
 * Choosing a password of one's own in place of a temporary one: state and
 * actions for NewPasswordFormView.tsx, which draws what this returns
 * (03_UI_Spec §7.1, OD-2 strict). Owned by the auth domain.
 *
 * It holds the new password, the same again and, when the person's second
 * factor is on, the code from their authenticator app, and checks them
 * before sending: the password's own rules (passwordProblem(), leaving out
 * their username and name), the two matching, and a code of the right
 * length. The mutation:
 *  - `auth.completePasswordChange`: the temporary password, the new one and
 *    the code, invalidating through NEW_PASSWORD_QUERIES. It remembers the
 *    username on this PC and clears why the person was last signed out; a
 *    refusal goes under the box it is about (the new password, or the code,
 *    which empties) or above Save my password.
 *
 *   <NewPasswordFormView person={person} onBack={onBack} {...useNewPasswordForm(person, currentPassword)} />
 */
import { useState } from 'react'
import type { PasswordChangeNeeded, PasswordContext } from '@shared/contracts/auth'
import { normaliseTotpCode, passwordProblem, TOTP_DIGITS } from '@shared/domain/auth'
import type { Channel } from '@shared/ipc/contract'
import { useApiMutation } from '@renderer/lib/api'
import { rememberUsername, setSignOutNotice } from '@renderer/stores/session'

/** What choosing the new password makes stale: whether the person is signed in. */
export const NEW_PASSWORD_QUERIES: readonly Channel[] = ['auth.status']

/** Why the password was not saved, each under its own box or above Save my password. */
export interface NewPasswordErrors {
  password?: string
  again?: string
  code?: string
  form?: string
}

export interface NewPasswordFormState {
  password: string
  setPassword: (value: string) => void
  again: string
  setAgain: (value: string) => void
  /** The authenticator app's code, as typed; asked for only when the second factor is on. */
  code: string
  setCode: (value: string) => void
  /** The person's username and name, which the strength guide leaves out. */
  strength: PasswordContext
  errors: NewPasswordErrors
  /** Checks the boxes and, when nothing stops it, saves the password. */
  submit: () => void
  submitting: boolean
}

export function useNewPasswordForm(person: PasswordChangeNeeded, currentPassword: string): NewPasswordFormState {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [code, setCode] = useState('')
  const [errors, setErrors] = useState<NewPasswordErrors>({})
  const strength = { username: person.username, name: person.name }
  const change = useApiMutation('auth.completePasswordChange', {
    invalidates: NEW_PASSWORD_QUERIES,
    onSuccess: () => {
      rememberUsername(person.username)
      setSignOutNotice(null)
    },
    onError: (err) => {
      if (err.field === 'code') setCode('')
      setErrors(err.field === 'newPassword' ? { password: err.message } : err.field === 'code' ? { code: err.message } : { form: err.message })
    }
  })

  const submit = (): void => {
    const found: NewPasswordErrors = {}
    const problem = passwordProblem(password, strength)
    if (problem) found.password = problem
    else if (password !== again) found.again = 'The two passwords don’t match.'
    const typed = person.secondFactor ? normaliseTotpCode(code) : null
    if (person.secondFactor && !typed) found.code = `Enter the ${TOTP_DIGITS}-digit code your authenticator app shows.`
    setErrors(found)
    if (Object.keys(found).length === 0) change.mutate({ username: person.username, currentPassword, newPassword: password, ...(typed ? { code: typed } : {}) })
  }

  return { password, setPassword, again, setAgain, code, setCode, strength, errors, submit, submitting: change.isPending }
}
