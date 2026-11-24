/**
 * After signing in with a temporary password (a partner reset it): the
 * person chooses their own before anything else, then is signed in. When
 * their second factor is on, the authenticator app's code goes with it.
 * Owned by the auth domain.
 */
import { useState } from 'react'
import { ArrowLeft, KeyRound } from 'lucide-react'
import type { PasswordChangeNeeded } from '@shared/contracts/auth'
import { MIN_PASSWORD_LENGTH, normaliseTotpCode, passwordProblem, TOTP_DIGITS } from '@shared/domain/auth'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, GlassButton, TextInput } from '@renderer/components/ui'
import { useApiMutation } from '@renderer/lib/api'
import { rememberUsername, setSignOutNotice } from '@renderer/stores/session'
import { AuthCard, AuthNotice } from './AuthLayout'

export function NewPasswordForm({ person, currentPassword, onBack }: { person: PasswordChangeNeeded; currentPassword: string; onBack: () => void }): JSX.Element {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [code, setCode] = useState('')
  const [errors, setErrors] = useState<{ password?: string; again?: string; code?: string; form?: string }>({})
  const context = { username: person.username, name: person.name }
  const change = useApiMutation('auth.completePasswordChange', {
    invalidates: ['auth.status'],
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
    const found: typeof errors = {}
    const problem = passwordProblem(password, context)
    if (problem) found.password = problem
    else if (password !== again) found.again = 'The two passwords don’t match.'
    const typed = person.secondFactor ? normaliseTotpCode(code) : null
    if (person.secondFactor && !typed) found.code = `Enter the ${TOTP_DIGITS}-digit code your authenticator app shows.`
    setErrors(found)
    if (Object.keys(found).length === 0) change.mutate({ username: person.username, currentPassword, newPassword: password, ...(typed ? { code: typed } : {}) })
  }

  return (
    <AuthCard
      id="new-password-title"
      eyebrow={person.name}
      title="Choose your own password"
      subtitle="A partner set a temporary password for you. Choose one only you know to carry on."
      links={
        <GlassButton variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack}>
          Back to the sign-in page
        </GlassButton>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <PasswordField
          label="New password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters. A few words that mean something to you work well.`}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          autoFocus
          strength={context}
          error={errors.password}
          testId="new-password"
        />
        <PasswordField label="New password again" value={again} onChange={setAgain} autoComplete="new-password" error={errors.again} testId="new-password-again" />
        {person.secondFactor && (
          <Field label="Code from your authenticator app" hint={`Your second factor is on: the ${TOTP_DIGITS}-digit code it shows for AETERNA CRM.`} error={errors.code}>
            <TextInput value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={TOTP_DIGITS + 2} data-testid="new-password-code" />
          </Field>
        )}
        {errors.form && (
          <AuthNotice alert tone="danger" icon={KeyRound}>
            {errors.form}
          </AuthNotice>
        )}
        <GlassButton type="submit" variant="primary" size="lg" icon={KeyRound} loading={change.isPending} fullWidth className="mt-1">
          Save my password
        </GlassButton>
      </form>
    </AuthCard>
  )
}
