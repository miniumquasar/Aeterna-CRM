/**
 * Signing in: state and actions for SignInScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the auth domain.
 *
 * Which step is shown (the sign-in card, the code from the authenticator app,
 * a password of their own in place of a temporary one, or joining with an
 * invitation code), and the sign-in card's own state:
 *  - `dev.firstUser`: in a development build only, and only when no username
 *    was used here before, the username the box offers;
 *  - `auth.signIn`: the username and password, invalidating `auth.status`;
 *    a temporary password or a second factor moves on to its step, a refusal
 *    empties the password and focuses the box it is about.
 *
 * On a Mac only (isMac(), asked in the body), after the idle sign-out (the
 * `idle` notice): `touchId.offer` says whether this window's person may be
 * signed back in with Touch ID, and `touchId.signIn` asks macOS for it
 * (OD-133 (b), P9.68l). A refusal (cancelled, failed, no longer offered)
 * shows as the form's problem and focuses the password, which always works.
 * Never on the first sign-in, and off a Mac neither channel is called.
 *
 * Also here: the username last used on this PC, why the person was signed
 * out (shown until a problem replaces it), the Forgotten your password? help
 * and the line while the practice's data is closed (07 §53.10). Coming back
 * to the sign-in card starts it afresh, as it did when it was its own
 * component.
 *
 *   const s = useSignInScreen(status)
 *   <SignInScreenView {...s} />
 */
import { useRef, useState, type RefObject } from 'react'
import type { AuthStatus, PasswordChangeNeeded, PracticeDataStatus, SecondFactorNeeded } from '@shared/contracts/auth'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { isMac } from '@renderer/lib/platform'
import { lastUsername, rememberUsername, setSignOutNotice, useSignOutNotice, type SignOutNotice } from '@renderer/stores/session'

/** Why the person was signed out, for the presenter (which imports no store). */
export type { SignOutNotice }

/** The step shown. */
export type SignInMode =
  | { kind: 'signIn' }
  | { kind: 'secondFactor'; person: SecondFactorNeeded; password: string }
  | { kind: 'newPassword'; person: PasswordChangeNeeded; currentPassword: string }
  | { kind: 'invite' }

/** Why signing in stopped: the main process's refusal, or the card's own check. */
export interface SignInProblem {
  code: string
  message: string
  field?: string
}

/** The sign-in card, drawn while the mode is `signIn`. */
export interface SignInCardState {
  username: string
  setUsername: (value: string) => void
  password: string
  setPassword: (value: string) => void
  /** Under the Username box. */
  usernameError: string | null
  /** Under the Password box. */
  passwordError: string | null
  /** A problem about neither box, shown above Sign in. */
  formError: string | null
  /** A locked account or access turned off: its own note at the top. */
  blocked: SignInProblem | null
  /** Why the person was signed out, while no problem is shown. */
  notice: SignOutNotice | null
  /** Only while the practice's data is closed. */
  practiceData: PracticeDataStatus | undefined
  /** Use Touch ID beside the password: only on a Mac, after the idle sign-out, for a person who turned it on; null everywhere else. */
  touchId: { use: () => void; pending: boolean } | null
  helpOpen: boolean
  toggleHelp: () => void
  submit: () => void
  submitting: boolean
  openInvite: () => void
  usernameRef: RefObject<HTMLInputElement>
  passwordRef: RefObject<HTMLInputElement>
}

export interface SignInScreenState {
  mode: SignInMode
  /** Back to the sign-in card, started afresh. */
  back: () => void
  firmName: string | null
  card: SignInCardState
}

export function useSignInScreen(status: AuthStatus): SignInScreenState {
  const [mode, setMode] = useState<SignInMode>({ kind: 'signIn' })
  const [remembered, setRemembered] = useState(() => lastUsername())
  const dev = useApiQuery('dev.firstUser', undefined, { enabled: import.meta.env.DEV && !remembered, staleTime: Infinity, retry: false })
  // null until the person types: until then the box offers the username last used here.
  const [typed, setTyped] = useState<string | null>(null)
  const username = typed ?? (remembered || dev.data?.username || '')
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<SignInProblem | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const notice = useSignOutNotice((s) => s.notice)
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const signIn = useApiMutation('auth.signIn', {
    invalidates: ['auth.status'],
    onSuccess: (data, req) => {
      if (data.passwordChange) {
        setMode({ kind: 'newPassword', person: data.passwordChange, currentPassword: req.password })
        return
      }
      if (data.secondFactor) {
        setMode({ kind: 'secondFactor', person: data.secondFactor, password: req.password })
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

  // Touch ID after the idle sign-out, on a Mac only (OD-133 (b)).
  const touchIdAsked = isMac() && notice?.kind === 'idle' && mode.kind === 'signIn'
  const touchOffer = useApiQuery('touchId.offer', undefined, { enabled: touchIdAsked, staleTime: 0, retry: false })
  const touch = useApiMutation('touchId.signIn', {
    invalidates: ['auth.status'],
    onSuccess: (data) => {
      if (data.actor) rememberUsername(data.actor.username)
      setSignOutNotice(null)
    },
    onError: (err) => {
      setProblem({ code: err.code, message: err.message, field: err.field })
      passwordRef.current?.focus()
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

  const back = (): void => {
    setRemembered(lastUsername())
    setTyped(null)
    setPassword('')
    setProblem(null)
    setHelpOpen(false)
    setMode({ kind: 'signIn' })
  }

  const blocked = problem && (problem.code === 'locked' || problem.code === 'forbidden') ? problem : null

  return {
    mode,
    back,
    firmName: status.firmName,
    card: {
      username,
      setUsername: (value) => {
        setTyped(value)
        if (problem) setProblem(null)
      },
      password,
      setPassword: (value) => {
        setPassword(value)
        if (problem && problem.code === 'invalid' && problem.field) setProblem(null)
      },
      usernameError: problem?.field === 'username' ? problem.message : null,
      passwordError: problem?.field === 'password' ? problem.message : null,
      formError: problem && !blocked && !problem.field ? problem.message : null,
      blocked,
      notice: notice && !problem ? notice : null,
      practiceData: status.practiceData,
      touchId:
        touchIdAsked && touchOffer.data?.offer
          ? {
              use: () => {
                setProblem(null)
                touch.mutate(undefined)
              },
              pending: touch.isPending
            }
          : null,
      helpOpen,
      toggleHelp: () => setHelpOpen((o) => !o),
      submit,
      submitting: signIn.isPending,
      openInvite: () => setMode({ kind: 'invite' }),
      usernameRef,
      passwordRef
    }
  }
}
