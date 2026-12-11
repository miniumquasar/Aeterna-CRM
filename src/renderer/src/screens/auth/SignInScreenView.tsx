/**
 * Signing in, drawn: the sign-in card (username and password on a calm glass
 * card with the firm's name; clear answers when something stops it, a Caps
 * Lock note and Show password from PasswordField; why the person was signed
 * out; Forgotten your password? and I have an invitation code; and the line
 * while the practice's data is closed, 07 §53.10; on a Mac after the idle
 * sign-out, Use Touch ID beside Sign in when the hook offers it, OD-133 (b)),
 * or the step the mode
 * names: the code from the authenticator app, a password of their own, or
 * joining with an invitation code. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from useSignInScreen().
 * Owned by the auth domain.
 */
import { CircleAlert, Clock3, FingerprintPattern, Info, KeyRound, LockKeyhole, LogIn, MailOpen, ShieldOff, TriangleAlert, UserX } from 'lucide-react'
import type { PracticeDataStatus } from '@shared/contracts/auth'
import { idleLabel, PRACTICE_DATA_CLOSED } from '@shared/domain/auth'
import { formatInstant } from '@shared/domain/dates'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, GlassButton, TextInput } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatDateTime } from '@renderer/lib/format'
import { AuthCard, AuthLayout, AuthNotice } from './AuthLayout'
import { InviteFlow } from './InviteFlow'
import { NewPasswordForm } from './NewPasswordForm'
import { SecondFactorCard } from './SecondFactorCard'
import type { SignInCardState, SignInScreenState, SignOutNotice } from './useSignInScreen'

export function SignInScreenView({ mode, back, firmName, card }: SignInScreenState): JSX.Element {
  return (
    <AuthLayout>
      {mode.kind === 'signIn' && <SignInCardView firmName={firmName} {...card} />}
      {mode.kind === 'secondFactor' && <SecondFactorCard person={mode.person} password={mode.password} onBack={back} />}
      {mode.kind === 'newPassword' && <NewPasswordForm person={mode.person} currentPassword={mode.currentPassword} onBack={back} />}
      {mode.kind === 'invite' && <InviteFlow onBack={back} />}
    </AuthLayout>
  )
}

function noticeFor(notice: SignOutNotice): { icon: typeof Clock3; tone: 'info' | 'warning'; text: string } {
  switch (notice.kind) {
    case 'idle':
      return {
        icon: Clock3,
        tone: 'info',
        text: notice.minutes ? `You were signed out after ${idleLabel(notice.minutes)} without use. Sign in to carry on.` : 'You were signed out after a while without use. Sign in to carry on.'
      }
    case 'locked':
      return { icon: LockKeyhole, tone: 'warning', text: 'You were signed out after too many wrong passwords, and the account is locked. A partner can unlock it in Settings → People.' }
    case 'access_removed':
      return { icon: UserX, tone: 'warning', text: 'You were signed out because your access was turned off.' }
    case 'expired':
      return { icon: Clock3, tone: 'info', text: 'Your session ended. Sign in again to carry on.' }
  }
}

/** The line while the practice's data is closed (07 §53.10), worded from what the main process sent: information, or a warning once the automatic backup is over a day late. */
function practiceDataLine(data: PracticeDataStatus): { icon: typeof Clock3; tone: 'info' | 'warning'; text: string } {
  const last = data.lastAutomaticBackupAt
  if (data.automaticBackup === 'overdue') {
    return {
      icon: TriangleAlert,
      tone: 'warning',
      text: `The automatic backup is overdue: ${last ? `the last one was made on ${formatInstant(last, { time: false })}` : 'none has been made yet'}. Sign in and look at Settings → Backups.`
    }
  }
  return {
    icon: Info,
    tone: 'info',
    text: data.automaticBackup === 'on' && last ? `${PRACTICE_DATA_CLOSED} Last automatic backup: ${formatDateTime(last)}.` : PRACTICE_DATA_CLOSED
  }
}

function SignInCardView({ firmName, usernameRef, passwordRef, ...s }: SignInCardState & { firmName: string | null }): JSX.Element {
  const shownNotice = s.notice ? noticeFor(s.notice) : null
  const dataLine = s.practiceData ? practiceDataLine(s.practiceData) : null
  const blocked = s.blocked

  return (
    <AuthCard
      id="sign-in-title"
      eyebrow={firmName ? 'AETERNA CRM' : undefined}
      title={firmName ?? 'Sign in'}
      subtitle={firmName ? 'Sign in to carry on.' : 'Welcome to AETERNA CRM.'}
      links={
        <>
          <GlassButton variant="ghost" size="sm" icon={KeyRound} aria-expanded={s.helpOpen} aria-controls="forgotten-help" onClick={s.toggleHelp}>
            Forgotten your password?
          </GlassButton>
          <GlassButton variant="ghost" size="sm" icon={MailOpen} onClick={s.openInvite} data-testid="sign-in-invite">
            I have an invitation code
          </GlassButton>
        </>
      }
    >
      {shownNotice && (
        <AuthNotice tone={shownNotice.tone} icon={shownNotice.icon}>
          {shownNotice.text}
        </AuthNotice>
      )}
      {blocked && (
        <AuthNotice alert tone={blocked.code === 'locked' ? 'warning' : 'danger'} icon={blocked.code === 'locked' ? LockKeyhole : ShieldOff} strong>
          {blocked.message}
        </AuthNotice>
      )}
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          s.submit()
        }}
      >
        <Field label="Username" error={s.usernameError}>
          <TextInput
            ref={usernameRef}
            value={s.username}
            onChange={(e) => s.setUsername(e.target.value)}
            data-autofocus={!s.username}
            autoComplete="username"
            autoCapitalize="off"
            spellCheck={false}
            data-testid="sign-in-username"
          />
        </Field>
        <PasswordField
          label="Password"
          value={s.password}
          onChange={s.setPassword}
          autoComplete="current-password"
          firstFocus={!!s.username}
          inputRef={passwordRef}
          error={s.passwordError}
          testId="sign-in-password"
        />
        {s.formError && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-danger/10 px-3 py-2.5 text-[13px] leading-5 text-danger">
            <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
            <span>{s.formError}</span>
          </p>
        )}
        {s.helpOpen && (
          <p id="forgotten-help" className="rounded-xl bg-fg/[0.04] px-3 py-2.5 text-[13px] leading-5 text-fg-muted">
            Ask a partner at your practice to set a temporary password for you in Settings → People. You’ll choose your own as soon as you sign in with it.
          </p>
        )}
        <GlassButton type="submit" variant="primary" size="lg" icon={LogIn} loading={s.submitting} disabled={s.touchId?.pending} fullWidth className="mt-1">
          Sign in
        </GlassButton>
        {s.touchId && (
          <GlassButton size="lg" icon={FingerprintPattern} loading={s.touchId.pending} disabled={s.submitting} fullWidth onClick={s.touchId.use} data-testid="sign-in-touch-id">
            Use Touch ID
          </GlassButton>
        )}
      </form>
      {dataLine && (
        <p
          role="note"
          data-testid="sign-in-practice-data"
          className={cx('mt-4 flex items-start gap-2 rounded-xl px-3 py-2.5 text-[13px] leading-5', dataLine.tone === 'warning' ? 'border border-warning/25 bg-warning-soft text-fg' : 'bg-fg/[0.04] text-fg-muted')}
        >
          <dataLine.icon size={16} aria-hidden className={cx('mt-0.5 shrink-0', dataLine.tone === 'warning' ? 'text-warning' : 'text-info')} />
          <span>{dataLine.text}</span>
        </p>
      )}
    </AuthCard>
  )
}
