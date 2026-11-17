/**
 * Signing in: username and password, on a calm glass card with the firm's
 * name. Clear answers when something stops it (wrong password, the lock
 * nearing, a locked account, access turned off), a Caps Lock note and a
 * Show password button; why the person was signed out, if they didn't ask
 * to be; the code from their authenticator app when their second factor is
 * on (useSecondFactorSignIn sends it); choosing their own password in place
 * of a temporary one; and joining the practice with an invitation code.
 * While the practice's data is closed after the last sign-out, one quiet line
 * under the form says so, worded from `status.practiceData` (07 §53.10).
 * Owned by the auth domain.
 */
import { useRef, useState } from 'react'
import { ArrowLeft, CircleAlert, Clock3, Info, KeyRound, LockKeyhole, LogIn, MailOpen, ShieldOff, Smartphone, TriangleAlert, UserX } from 'lucide-react'
import { idleLabel, TOTP_DIGITS, type AuthStatus, type PasswordChangeNeeded, type PracticeDataStatus, type SecondFactorNeeded } from '@shared/contracts/auth'
import { formatInstant } from '@shared/domain/dates'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, GlassButton, TextInput } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatDateTime } from '@renderer/lib/format'
import { useSecondFactorSignIn } from '@renderer/screens/security/useTotpSetup'
import { lastUsername, rememberUsername, setSignOutNotice, useSignOutNotice, type SignOutNotice } from '@renderer/stores/session'
import { AuthCard, AuthLayout, AuthNotice } from './AuthLayout'
import { InviteFlow } from './InviteFlow'
import { NewPasswordForm } from './NewPasswordForm'

type Mode =
  | { kind: 'signIn' }
  | { kind: 'secondFactor'; person: SecondFactorNeeded; password: string }
  | { kind: 'newPassword'; person: PasswordChangeNeeded; currentPassword: string }
  | { kind: 'invite' }

export function SignInScreen({ status }: { status: AuthStatus }): JSX.Element {
  const [mode, setMode] = useState<Mode>({ kind: 'signIn' })
  return (
    <AuthLayout>
      {mode.kind === 'signIn' && (
        <SignInCard
          firmName={status.firmName}
          practiceData={status.practiceData}
          onPasswordChange={(person, currentPassword) => setMode({ kind: 'newPassword', person, currentPassword })}
          onSecondFactor={(person, password) => setMode({ kind: 'secondFactor', person, password })}
          onInvite={() => setMode({ kind: 'invite' })}
        />
      )}
      {mode.kind === 'secondFactor' && <SecondFactorCard person={mode.person} password={mode.password} onBack={() => setMode({ kind: 'signIn' })} />}
      {mode.kind === 'newPassword' && <NewPasswordForm person={mode.person} currentPassword={mode.currentPassword} onBack={() => setMode({ kind: 'signIn' })} />}
      {mode.kind === 'invite' && <InviteFlow onBack={() => setMode({ kind: 'signIn' })} />}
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
  const closed = 'The practice’s data is closed on this PC. It opens when someone signs in.'
  return { icon: Info, tone: 'info', text: data.automaticBackup === 'on' && last ? `${closed} Last automatic backup: ${formatDateTime(last)}.` : closed }
}

interface Problem {
  code: string
  message: string
  field?: string
}

function SignInCard({
  firmName,
  practiceData,
  onPasswordChange,
  onSecondFactor,
  onInvite
}: {
  firmName: string | null
  /** Only while the practice's data is closed; without it the card is today's. */
  practiceData?: PracticeDataStatus
  onPasswordChange: (person: PasswordChangeNeeded, currentPassword: string) => void
  onSecondFactor: (person: SecondFactorNeeded, password: string) => void
  onInvite: () => void
}): JSX.Element {
  const remembered = useState(() => lastUsername())[0]
  const dev = useApiQuery('dev.firstUser', undefined, { enabled: import.meta.env.DEV && !remembered, staleTime: Infinity, retry: false })
  // null until the person types: until then the box offers the username last used here.
  const [typed, setTyped] = useState<string | null>(null)
  const username = typed ?? (remembered || dev.data?.username || '')
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<Problem | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const notice = useSignOutNotice((s) => s.notice)
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const signIn = useApiMutation('auth.signIn', {
    invalidates: ['auth.status'],
    onSuccess: (data, req) => {
      if (data.passwordChange) {
        onPasswordChange(data.passwordChange, req.password)
        return
      }
      if (data.secondFactor) {
        onSecondFactor(data.secondFactor, req.password)
        return
      }
      rememberUsername(req.username)
      setSignOutNotice(null)
    },
    onError: (err) => {
      setProblem({ code: err.code, message: err.message, field: err.field })
      setPassword('')
      if (err.field === 'username') usernameRef.current?.focus()
      else passwordRef.current?.focus()
    }
  })

  const submit = (): void => {
    const name = username.trim()
    if (!name || !password) {
      setProblem({ code: 'invalid', message: 'Enter your username and password.', field: name ? 'password' : 'username' })
      ;(name ? passwordRef : usernameRef).current?.focus()
      return
    }
    setProblem(null)
    signIn.mutate({ username: name, password })
  }

  const blocked = problem && (problem.code === 'locked' || problem.code === 'forbidden')
  const shownNotice = notice && !problem ? noticeFor(notice) : null
  const dataLine = practiceData ? practiceDataLine(practiceData) : null

  return (
    <AuthCard
      id="sign-in-title"
      eyebrow={firmName ? 'AETERNA CRM' : undefined}
      title={firmName ?? 'Sign in'}
      subtitle={firmName ? 'Sign in to carry on.' : 'Welcome to AETERNA CRM.'}
      links={
        <>
          <GlassButton variant="ghost" size="sm" icon={KeyRound} aria-expanded={helpOpen} aria-controls="forgotten-help" onClick={() => setHelpOpen((o) => !o)}>
            Forgotten your password?
          </GlassButton>
          <GlassButton variant="ghost" size="sm" icon={MailOpen} onClick={onInvite} data-testid="sign-in-invite">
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
        <AuthNotice alert tone={problem.code === 'locked' ? 'warning' : 'danger'} icon={problem.code === 'locked' ? LockKeyhole : ShieldOff} strong>
          {problem.message}
        </AuthNotice>
      )}
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Field label="Username" error={problem?.field === 'username' ? problem.message : null}>
          <TextInput
            ref={usernameRef}
            value={username}
            onChange={(e) => {
              setTyped(e.target.value)
              if (problem) setProblem(null)
            }}
            autoFocus={!username}
            autoComplete="username"
            autoCapitalize="off"
            spellCheck={false}
            data-testid="sign-in-username"
          />
        </Field>
        <PasswordField
          label="Password"
          value={password}
          onChange={(v) => {
            setPassword(v)
            if (problem && problem.code === 'invalid' && problem.field) setProblem(null)
          }}
          autoComplete="current-password"
          autoFocus={!!username}
          inputRef={passwordRef}
          error={problem?.field === 'password' ? problem.message : null}
          testId="sign-in-password"
        />
        {problem && !blocked && !problem.field && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-danger/10 px-3 py-2.5 text-[13px] leading-5 text-danger">
            <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
            <span>{problem.message}</span>
          </p>
        )}
        {helpOpen && (
          <p id="forgotten-help" className="rounded-xl bg-fg/[0.04] px-3 py-2.5 text-[13px] leading-5 text-fg-muted">
            Ask a partner at your practice to set a temporary password for you in Settings → People. You’ll choose your own as soon as you sign in with it.
          </p>
        )}
        <GlassButton type="submit" variant="primary" size="lg" icon={LogIn} loading={signIn.isPending} fullWidth className="mt-1">
          Sign in
        </GlassButton>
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

/** After the right password, when the person's second factor is on: the code from their authenticator app. */
function SecondFactorCard({ person, password, onBack }: { person: SecondFactorNeeded; password: string; onBack: () => void }): JSX.Element {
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
            autoFocus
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
