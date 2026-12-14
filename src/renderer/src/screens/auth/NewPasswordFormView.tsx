/**
 * Choosing a password of one's own, drawn: after signing in with a temporary
 * password (a partner reset it), the new password with its strength guide,
 * the same again, the code from the authenticator app when the person's
 * second factor is on, a problem about none of the boxes above Save my
 * password, and Back to the sign-in page. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useNewPasswordForm(). Owned by the auth domain.
 */
import { ArrowLeft, KeyRound } from 'lucide-react'
import type { PasswordChangeNeeded } from '@shared/contracts/auth'
import { MIN_PASSWORD_LENGTH, TOTP_DIGITS } from '@shared/domain/auth'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, GlassButton, TextInput } from '@renderer/components/ui'
import { AuthCard, AuthNotice } from './AuthLayout'
import type { NewPasswordFormState } from './useNewPasswordForm'

export interface NewPasswordFormViewProps extends NewPasswordFormState {
  person: PasswordChangeNeeded
  onBack: () => void
}

export function NewPasswordFormView({
  person,
  onBack,
  password,
  setPassword,
  again,
  setAgain,
  code,
  setCode,
  strength,
  errors,
  submit,
  submitting
}: NewPasswordFormViewProps): JSX.Element {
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
          firstFocus
          strength={strength}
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
        <GlassButton type="submit" variant="primary" size="lg" icon={KeyRound} loading={submitting} fullWidth className="mt-1">
          Save my password
        </GlassButton>
      </form>
    </AuthCard>
  )
}
