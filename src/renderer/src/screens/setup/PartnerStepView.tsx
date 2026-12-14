/**
 * The first-run wizard's First partner step, drawn: who will be the first
 * partner, your name and the username you'll type, your email if wanted, a
 * password only you know (twice), a note that nobody can recover it, the
 * step's alert line, Back and Create partner account. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes
 * from usePartnerStep(). Owned by the auth domain.
 */
import { ArrowLeft, UserRoundCheck } from 'lucide-react'
import { MIN_PASSWORD_LENGTH } from '@shared/domain/auth'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, GlassButton, TextInput } from '@renderer/components/ui'
import { focusMarked } from '@renderer/lib/focus'
import type { PartnerStepState } from './usePartnerStep'

export function PartnerStepView(v: PartnerStepState): JSX.Element {
  // Each step replaces the one before it, so its form takes the focus to its marked field.
  return (
    <form
      ref={focusMarked}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        v.submit()
      }}
      className="flex flex-col gap-4"
    >
      <p className="text-sm text-fg-muted">
        {v.firmName ? (
          <>
            You will be the first partner at <strong className="font-semibold text-fg">{v.firmName}</strong>.
          </>
        ) : (
          'You will be the first partner.'
        )}{' '}
        Partners can do everything, including inviting the rest of the practice once setup is done.
      </p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="Your name" hint="As the practice should show it." error={v.errors.name} required>
          <TextInput value={v.name} onChange={(e) => v.change('name', e.target.value)} data-autofocus autoComplete="name" data-testid="setup-partner-name" />
        </Field>
        <Field label="Username" hint="What you will type to sign in." error={v.errors.username} required>
          <TextInput
            value={v.username}
            onChange={(e) => v.change('username', e.target.value)}
            autoComplete="username"
            autoCapitalize="off"
            spellCheck={false}
            data-testid="setup-partner-username"
          />
        </Field>
      </div>
      <Field label="Email" optional error={v.errors.email}>
        <TextInput type="email" value={v.email} onChange={(e) => v.change('email', e.target.value)} autoComplete="email" spellCheck={false} />
      </Field>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <PasswordField
          label="Password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
          value={v.password}
          onChange={(value) => v.change('password', value)}
          autoComplete="new-password"
          strength={{ username: v.username, name: v.name }}
          error={v.errors.password}
          required
          testId="setup-partner-password"
        />
        <PasswordField
          label="Password again"
          hint="To be sure it’s what you meant."
          value={v.confirm}
          onChange={(value) => v.change('confirm', value)}
          autoComplete="new-password"
          error={v.errors.confirm}
          required
          testId="setup-partner-confirm"
        />
      </div>
      <p className="text-xs text-fg-subtle">Nobody can see or recover this password, so choose one you’ll remember. Another partner can set you a temporary one if it is ever forgotten.</p>
      {v.errors.form && (
        <p role="alert" className="text-sm text-danger">
          {v.errors.form}
        </p>
      )}
      <div className="mt-2 flex justify-between gap-2">
        <GlassButton variant="ghost" icon={ArrowLeft} onClick={v.back}>
          Back
        </GlassButton>
        <GlassButton type="submit" variant="primary" icon={UserRoundCheck} loading={v.saving}>
          Create partner account
        </GlassButton>
      </div>
    </form>
  )
}
