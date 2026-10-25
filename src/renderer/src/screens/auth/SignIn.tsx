import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { reportProblem } from '@renderer/components/problems/ProblemReport'
import type { AuthResult, SessionUserInfo, SignedOutNotice, SystemStatus } from '@shared/types'
import { spokenDuration } from '@shared/time'
import { RestorePanel, UnlockPanel } from '@renderer/components/backup/RestorePanel'

type Mode = 'signin' | 'invite' | 'change'

const input =
  'w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white/90 placeholder:text-white/50 focus:border-aether/50 focus:outline-none'

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): JSX.Element {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs text-white/60">{label}</span>
      {children}
      {hint && <span className="text-xs text-white/60">{hint}</span>}
    </label>
  )
}

/**
 * Sign-in: username and password; an invite code for someone joining; and a
 * forced password change after a partner resets one. When the database can't
 * be opened (its key file lost), the key from the recovery sheet unlocks it,
 * or a backup is restored. (A new installation starts in the setup wizard,
 * which makes the first partner account.)
 */
export function SignIn({ onSignedIn, signedOut = null }: { onSignedIn: (user: SessionUserInfo) => void; signedOut?: SignedOutNotice | null }): JSX.Element {
  const [mode, setMode] = useState<Mode>('signin')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [nextPassword, setNextPassword] = useState('')
  const [pending, setPending] = useState<SessionUserInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [system, setSystem] = useState<SystemStatus | null>(null)
  const [lockedRestore, setLockedRestore] = useState(false)

  useEffect(() => {
    void window.api
      .getSystemStatus()
      .then((r) => {
        if (r.ok) setSystem(r.data)
      })
      .catch(() => undefined)
  }, [])

  const go = (m: Mode): void => {
    setMode(m)
    setError(null)
    setPassword('')
    setConfirm('')
  }

  const finish = (r: AuthResult): void => {
    if (!r.success) {
      setError(r.error)
      return
    }
    if (r.mustChangePassword) {
      setPending(r.user)
      go('change')
      return
    }
    onSignedIn(r.user)
  }

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    if (mode === 'invite' && password !== confirm) {
      setError('The two passwords don’t match.')
      return
    }
    setBusy(true)
    try {
      if (mode === 'invite') finish(await window.api.auth.acceptInvite(code, { name, username, email, password }))
      else if (mode === 'signin') {
        const r = await window.api.auth.login(username, password)
        if (r.success && r.mustChangePassword) {
          setPending(r.user)
          setMode('change')
          setError(null)
        } else finish(r)
      } else if (mode === 'change' && pending) {
        if (nextPassword !== confirm) {
          setError('The two passwords don’t match.')
          return
        }
        const r = await window.api.auth.changePassword(password, nextPassword)
        if (!r.success) setError(r.error ?? 'That didn’t work.')
        else onSignedIn(pending)
      }
    } finally {
      setBusy(false)
    }
  }

  const titles: Record<Mode, [string, string]> = {
    signin: ['Sign in', 'Use the username and password your practice gave you.'],
    invite: ['Join your practice', 'Enter the invite code a partner gave you, then choose your username and password.'],
    change: ['Choose a new password', 'A partner reset your password. Choose your own before you carry on.']
  }

  const restored = system?.restore
  const restoreNotice = restored && (
    <p role="status" className={`rounded-xl border px-3 py-2 text-sm ${restored.restored ? 'border-emerald-300/30 bg-emerald-400/10 text-emerald-50' : 'border-amber-300/30 bg-amber-400/10 text-amber-50'}`} data-testid="restore-notice">
      {restored.message}
    </p>
  )

  // The database can't be opened: nothing entered now would be saved, so no forms — unlock it, or restore.
  if (system?.mode === 'locked') {
    return (
      <main className="flex h-screen w-screen flex-col overflow-y-auto bg-void px-6 py-10 text-white">
        <div className="m-auto w-full max-w-md space-y-5 rounded-3xl border border-white/10 bg-white/[0.03] p-8 shadow-2xl backdrop-blur" role="region" aria-labelledby="locked-title">
          <div>
            <p className="text-xs text-aether/80">AETERNA CRM</p>
            <h1 id="locked-title" className="mt-1 text-2xl font-light text-white/95">
              {lockedRestore ? 'Restore from a backup' : 'The practice database is locked'}
            </h1>
            {!lockedRestore && (
              <p className="mt-1.5 text-sm text-white/55">
                The database is on this computer, but its key file is missing or damaged, so it can’t be opened. Nothing has been changed. Type the key from the recovery sheet to open it again.
              </p>
            )}
          </div>
          {restoreNotice}
          {lockedRestore ? <RestorePanel mode="setup" onCancel={() => setLockedRestore(false)} /> : <UnlockPanel />}
          {!lockedRestore && (
            <p className="text-center text-sm text-white/50">
              No recovery sheet, but a backup made with it?{' '}
              <button type="button" className="text-aether/90 hover:underline" onClick={() => setLockedRestore(true)}>
                Restore from a backup
              </button>
            </p>
          )}
          <ReportLink where="The locked-database screen" />
        </div>
      </main>
    )
  }

  return (
    <main className="flex h-screen w-screen flex-col overflow-y-auto bg-void px-6 py-10 text-white">
      <form onSubmit={(e) => void submit(e)} className="m-auto w-full max-w-md space-y-5 rounded-3xl border border-white/10 bg-white/[0.03] p-8 shadow-2xl backdrop-blur" aria-labelledby="signin-title">
        <div>
          <p className="text-xs text-aether/80">AETERNA CRM</p>
          <h1 id="signin-title" className="mt-1 text-2xl font-light text-white/95">
            {titles[mode][0]}
          </h1>
          <p className="mt-1.5 text-sm text-white/55">{titles[mode][1]}</p>
        </div>
        {restoreNotice}
        {signedOut && mode === 'signin' && (
          <p role="status" className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-white/75" data-testid="signed-out-notice">
            You were signed out after {spokenDuration(signedOut.afterSeconds)} without use, to keep clients’ details safe. Sign in again to carry on.
          </p>
        )}
        {system?.notice && system.mode !== 'in-memory-fallback' && (
          <p role="alert" className="rounded-xl border border-amber-300/30 bg-amber-400/10 px-3 py-2 text-sm text-amber-50" data-testid="start-notice">
            {system.notice}
          </p>
        )}
        {system?.mode === 'in-memory-fallback' && (
          <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
            The app data folder can’t be written to, so nothing entered now will be saved. Check there is free disk space and that your account can write to the app’s folder, then restart.
          </p>
        )}

        {mode === 'invite' && (
          <Field label="Invite code">
            <input className={`${input} font-mono uppercase`} value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="off" />
          </Field>
        )}
        {mode === 'invite' && (
          <>
            <Field label="Your name" hint="As it should appear on work you're assigned.">
              <input className={input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </Field>
            <Field label="Email (optional)">
              <input type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </Field>
          </>
        )}
        {mode !== 'change' && (
          <Field label="Username" hint={mode === 'signin' ? undefined : '3 to 60 letters, digits, dots, dashes or underscores.'}>
            <input className={input} value={username} onChange={(e) => setUsername(e.target.value)} autoFocus={mode === 'signin'} autoComplete="username" />
          </Field>
        )}
        <Field label={mode === 'change' ? 'Temporary password' : 'Password'} hint={mode === 'invite' ? 'At least 10 characters. A short phrase is easier to remember.' : undefined}>
          <input type="password" className={input} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'signin' || mode === 'change' ? 'current-password' : 'new-password'} />
        </Field>
        {mode === 'change' && (
          <Field label="New password" hint="At least 10 characters.">
            <input type="password" className={input} value={nextPassword} onChange={(e) => setNextPassword(e.target.value)} autoComplete="new-password" />
          </Field>
        )}
        {(mode === 'invite' || mode === 'change') && (
          <Field label="Type the new password again">
            <input type="password" className={input} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
          </Field>
        )}

        {error && (
          <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
            {error}
          </p>
        )}

        <button type="submit" disabled={busy} className="w-full rounded-xl bg-aether/90 px-4 py-2.5 text-sm font-medium text-black hover:bg-aether disabled:opacity-50">
          {busy ? 'One moment…' : mode === 'invite' ? 'Join' : mode === 'change' ? 'Save and continue' : 'Sign in'}
        </button>

        {mode === 'signin' && (
          <p className="text-center text-sm text-white/50">
            Joining the practice?{' '}
            <button type="button" className="text-aether/90 hover:underline" onClick={() => go('invite')}>
              Use an invite code
            </button>
          </p>
        )}
        {mode === 'invite' && (
          <p className="text-center text-sm text-white/50">
            <button type="button" className="text-aether/90 hover:underline" onClick={() => go('signin')}>
              Back to sign in
            </button>
          </p>
        )}
        {mode === 'signin' && <p className="text-center text-xs text-white/60">Forgotten your password? A partner can reset it in Settings → People.</p>}
        <ReportLink where="The sign-in screen" />
      </form>
    </main>
  )
}

/** For a fault before anyone can sign in: a detailed report for Bitopi's debug support. */
function ReportLink({ where }: { where: string }): JSX.Element {
  return (
    <p className="text-center text-xs text-white/50">
      Something not working?{' '}
      <button type="button" className="text-aether/90 hover:underline" onClick={() => reportProblem({ kind: 'request', where })} data-testid="signin-report-problem">
        Report a problem
      </button>
    </p>
  )
}
