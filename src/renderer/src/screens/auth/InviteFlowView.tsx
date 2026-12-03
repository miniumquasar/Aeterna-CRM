/**
 * Joining the practice with an invitation code, drawn: the code step (the
 * code a partner gave, Check the code, and Back to the sign-in page) or, once
 * the code is checked, who invited the person, to which practice, in which
 * role and until when, with the name, username and password they will sign
 * in with (Create my account, and Use a different code). Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useInviteFlow(). Owned by the auth domain.
 */
import { ArrowLeft, ArrowRight, CalendarClock, CircleAlert, UserPlus } from 'lucide-react'
import { MIN_PASSWORD_LENGTH } from '@shared/domain/auth'
import { instantToLondonDate } from '@shared/domain/dates'
import { ROLE_LABELS, type Role } from '@shared/domain/roles'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, GlassBadge, GlassButton, TextInput } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'
import { AuthCard } from './AuthLayout'
import type { InviteCodeStep, InviteDetailsStep, InviteFlowState } from './useInviteFlow'

/** What the role means, said to the person joining. */
const FOR_YOU: Record<Role, string> = {
  partner: 'You can do everything, including people, the vault and the licence.',
  manager: 'You see every client and the practice’s work, and assign clients.',
  staff: 'You see the clients assigned to you, and their records.'
}

export function InviteFlowView({ codeStep, details }: InviteFlowState): JSX.Element {
  return details ? <InviteDetailsView {...details} /> : <InviteCodeView {...codeStep} />
}

function InviteCodeView({ code, setCode, error, submit, checking, back }: InviteCodeStep): JSX.Element {
  return (
    <AuthCard
      id="invite-title"
      eyebrow="Joining the practice"
      title="Enter your invitation code"
      subtitle="The partner who invited you has it. Codes work once, on this PC."
      links={
        <GlassButton variant="ghost" size="sm" icon={ArrowLeft} onClick={back}>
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
        <Field label="Invitation code" hint="12 letters and numbers. Dashes, spaces and capitals don’t matter." error={error}>
          <TextInput
            value={code}
            onChange={(e) => setCode(e.target.value)}
            data-autofocus
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={24}
            className="font-mono tracking-[0.18em]"
            data-testid="invite-code"
          />
        </Field>
        <GlassButton type="submit" variant="primary" size="lg" icon={ArrowRight} iconPosition="end" loading={checking} fullWidth>
          Check the code
        </GlassButton>
      </form>
    </AuthCard>
  )
}

function InviteDetailsView({ preview, errors, submit, creating, back, ...s }: InviteDetailsStep): JSX.Element {
  const who = preview.invitedBy ?? 'A partner'
  const where = preview.firmName ?? 'the practice'
  return (
    <AuthCard
      id="invite-details-title"
      eyebrow={where}
      title={`Welcome, ${preview.name.split(/\s+/)[0]}`}
      subtitle="Choose how you’ll sign in."
      links={
        <GlassButton variant="ghost" size="sm" icon={ArrowLeft} onClick={back}>
          Use a different code
        </GlassButton>
      }
    >
      <div className="mb-5 rounded-xl bg-fg/[0.04] px-4 py-3">
        <p className="text-[13px] leading-5 text-fg">
          {who} invited you to join {where}.
        </p>
        <p className="mt-2 flex items-start gap-2 text-xs text-fg-muted">
          <GlassBadge tone="accent" size="sm" className="shrink-0">
            {ROLE_LABELS[preview.role]}
          </GlassBadge>
          <span className="pt-0.5">{FOR_YOU[preview.role]}</span>
        </p>
        <p className="mt-2 flex items-center gap-1.5 text-xs text-fg-subtle">
          <CalendarClock size={13} aria-hidden />
          The invitation expires on {formatDate(instantToLondonDate(preview.expiresAt))}.
        </p>
      </div>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Field label="Your name" error={errors.name}>
          <TextInput value={s.name} onChange={(e) => s.setName(e.target.value)} autoComplete="name" />
        </Field>
        <Field label="Username" hint="What you’ll type to sign in." error={errors.username}>
          <TextInput
            value={s.username}
            onChange={(e) => s.setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="off"
            spellCheck={false}
            data-testid="invite-username"
          />
        </Field>
        <PasswordField
          label="Password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
          value={s.password}
          onChange={s.setPassword}
          autoComplete="new-password"
          firstFocus
          strength={{ username: s.username, name: s.name }}
          error={errors.password}
          testId="invite-password"
        />
        <PasswordField label="Password again" value={s.again} onChange={s.setAgain} autoComplete="new-password" error={errors.again} testId="invite-password-again" />
        {errors.form && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-danger/10 px-3 py-2.5 text-[13px] leading-5 text-danger">
            <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
            <span>{errors.form}</span>
          </p>
        )}
        <GlassButton type="submit" variant="primary" size="lg" icon={UserPlus} loading={creating} fullWidth className="mt-1">
          Create my account
        </GlassButton>
      </form>
    </AuthCard>
  )
}
