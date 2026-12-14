/**
 * After the right password, when the person's second factor is on: the code
 * from their authenticator app, sent by useSecondFactorSignIn with the
 * password. Its own component, as NewPasswordForm and InviteFlow are, so the
 * step starts afresh each time it is shown. Owned by the auth domain.
 */
import { ArrowLeft, CircleAlert, LockKeyhole, ShieldOff, Smartphone } from 'lucide-react'
import type { SecondFactorNeeded } from '@shared/contracts/auth'
import { TOTP_DIGITS } from '@shared/domain/auth'
import { Field, GlassButton, TextInput } from '@renderer/components/ui'
import { useSecondFactorSignIn } from '@renderer/screens/security/useTotpSetup'
import { AuthCard, AuthNotice } from './AuthLayout'

export function SecondFactorCard({ person, password, onBack }: { person: SecondFactorNeeded; password: string; onBack: () => void }): JSX.Element {
  const step = useSecondFactorSignIn(person, password)
  return (
    <AuthCard
      id="second-factor-title"
      eyebrow={person.name}
      title="Enter your code"
      subtitle={`Open the authenticator app on your phone and enter the ${TOTP_DIGITS}-digit code it shows for AETERNA CRM.`}
      links={
        <GlassButton variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack} data-testid="second-factor-back">
          Back to the sign-in page
        </GlassButton>
      }
    >
      {step.blocked && (
        <AuthNotice alert tone={step.blocked.locked ? 'warning' : 'danger'} icon={step.blocked.locked ? LockKeyhole : ShieldOff} strong>
          {step.blocked.message}
        </AuthNotice>
      )}
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          step.submit()
        }}
      >
        <Field label="Code" hint="Lost your phone? A partner can turn your second factor off in Settings → People." error={step.codeError}>
          <TextInput
            value={step.code}
            onChange={(e) => step.setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            data-autofocus
            maxLength={TOTP_DIGITS + 2}
            disabled={!!step.blocked}
            data-testid="sign-in-code"
          />
        </Field>
        {step.error && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-danger/10 px-3 py-2.5 text-[13px] leading-5 text-danger">
            <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
            <span>{step.error}</span>
          </p>
        )}
        <GlassButton type="submit" variant="primary" size="lg" icon={Smartphone} loading={step.submitting} disabled={!!step.blocked} fullWidth className="mt-1">
          Sign in
        </GlassButton>
      </form>
    </AuthCard>
  )
}
